// =====================================================================
// V142 · Mapa de prospección (Comercial → Prospección). Leaflet con los puntos pintados en canvas (miles sin
// atascarse). Este archivo y Leaflet se descargan solo al abrir la sección (React.lazy en App.jsx).
//
// Props:
//   locales        [{ id, lat, lng, estado, nombre, prioridad }] (solo los que se ven; los que no tienen punto se ignoran)
//   colores        { estado: '#hex' }
//   seleccionado   id del local abierto (se pinta más grande y con borde negro)
//   onSeleccionar  (id) => …
//   posicion       { lat, lng, precision } mi posición (punto azul)
//   modo           null | 'nuevo' | 'mover': el siguiente toque en el mapa elige un punto (onElegirPunto)
//   vista          { lat, lng, zoom, t } o { limites: [[lat,lng],…], t }: al cambiar `t`, el mapa va allí
// La vista y la capa elegidas se recuerdan en este dispositivo (localStorage).
// =====================================================================
import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const IGN = (capa, layer, formato) => `https://www.ign.es/wmts/${capa}?layer=${layer}&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=${formato}&TileMatrix={z}&TileCol={x}&TileRow={y}`;
const CAPAS = [
  ['Callejero', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 20, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }],
  ['IGN', IGN('ign-base', 'IGNBaseTodo', 'image/jpeg'), { maxNativeZoom: 19, maxZoom: 20, attribution: '© Instituto Geográfico Nacional' }],
  ['Satélite', IGN('pnoa-ma', 'OI.OrthoimageCoverage', 'image/jpeg'), { maxNativeZoom: 19, maxZoom: 20, attribution: 'PNOA © Instituto Geográfico Nacional' }],
];
const MADRID = { lat: 40.4168, lng: -3.7038, zoom: 13 };
const leer = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const radioPorZoom = (z) => (z <= 11 ? 3.5 : z <= 12 ? 4.5 : z <= 13 ? 5 : z <= 14 ? 6 : z <= 15 ? 7 : z <= 16 ? 8 : 9);
const ETIQUETAS_DESDE_ZOOM = 17;
const MAX_ETIQUETAS = 120;
const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Leaflet 1.9.4: un repintado inmediato del lienzo (al encuadrar) deja sin cancelar el que ya estaba pedido para el
// siguiente fotograma; si el mapa se quita en ese mismo fotograma (React StrictMode en desarrollo, o salir del mapa
// nada más abrirlo), ese repintado llegaba sin lienzo: «Cannot read properties of undefined (reading 'save')».
if (!L.Canvas.prototype._rfSinLienzoSeguro) {
  const redibujar = L.Canvas.prototype._redraw;
  L.Canvas.prototype._redraw = function () {
    if (!this._ctx) { this._redrawRequest = null; return; }
    return redibujar.call(this);
  };
  L.Canvas.prototype._rfSinLienzoSeguro = true;
}

export default function MapaProspeccion({ locales = [], colores = {}, seleccionado = null, onSeleccionar, posicion = null, modo = null, onElegirPunto, vista = null }) {
  const contRef = useRef(null);
  const mapaRef = useRef(null);
  const capaPuntos = useRef(null);
  const capaEtiquetas = useRef(null);
  const capaYo = useRef(null);
  const pintor = useRef(null);
  const marcadores = useRef(new globalThis.Map()); // id → circleMarker
  const encuadrado = useRef(false);
  const anteriores = useRef(new Set()); // ids pintados la vez anterior (para notar un cambio de filtro)
  const actual = useRef({});
  actual.current = { onSeleccionar, onElegirPunto, modo, seleccionado, colores };

  const estiloDe = (estado, prioridad, sel, r) => ({
    radius: sel ? r + 4 : r,
    fillColor: colores[estado] || '#64748b',
    fillOpacity: 0.92,
    color: sel ? '#111827' : (prioridad >= 2 ? '#f59e0b' : '#ffffff'),
    weight: sel ? 3 : (prioridad >= 2 ? 2 : 1.5),
  });

  const pintarEtiquetas = () => {
    const mapa = mapaRef.current;
    if (!mapa || !capaEtiquetas.current) return;
    capaEtiquetas.current.clearLayers();
    if (mapa.getZoom() < ETIQUETAS_DESDE_ZOOM) return;
    const b = mapa.getBounds();
    let n = 0;
    for (const m of marcadores.current.values()) {
      if (n >= MAX_ETIQUETAS) break;
      const ll = m.getLatLng();
      if (!b.contains(ll)) continue;
      n++;
      L.tooltip({ permanent: true, direction: 'right', offset: [8, 0], className: 'rf-etiqueta-local', interactive: false })
        .setLatLng(ll).setContent(escapar(m._rf?.nombre)).addTo(capaEtiquetas.current);
    }
  };

  // Crear el mapa una sola vez
  useEffect(() => {
    const v = leer('rf_prosp_vista') || MADRID;
    const mapa = L.map(contRef.current, { center: [v.lat, v.lng], zoom: v.zoom || 13, preferCanvas: true, zoomControl: true, attributionControl: true });
    pintor.current = L.canvas({ padding: 0.5, tolerance: 8 }); // tolerancia: tocar un punto con el dedo es fácil
    const capas = Object.fromEntries(CAPAS.map(([nombre, url, op]) => [nombre, L.tileLayer(url, op)]));
    const capaGuardada = leer('rf_prosp_capa');
    (capas[capaGuardada] || capas.Callejero).addTo(mapa);
    L.control.layers(capas, null, { position: 'topright' }).addTo(mapa);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(mapa);
    capaPuntos.current = L.layerGroup().addTo(mapa);
    capaEtiquetas.current = L.layerGroup().addTo(mapa);
    capaYo.current = L.layerGroup().addTo(mapa);
    mapa.on('baselayerchange', (e) => guardar('rf_prosp_capa', e.name));
    mapa.on('click', (e) => { const a = actual.current; if (a.modo && a.onElegirPunto) a.onElegirPunto({ lat: e.latlng.lat, lng: e.latlng.lng }); });
    mapa.on('zoomend', () => {
      const r = radioPorZoom(mapa.getZoom());
      for (const [id, m] of marcadores.current) m.setRadius(id === actual.current.seleccionado ? r + 4 : r);
    });
    mapa.on('moveend', () => {
      const c = mapa.getCenter();
      guardar('rf_prosp_vista', { lat: c.lat, lng: c.lng, zoom: mapa.getZoom() });
      pintarEtiquetas();
    });
    mapaRef.current = mapa;
    encuadrado.current = !!leer('rf_prosp_vista'); // ya tenía una vista guardada: no se reencuadra
    // El mapa cambia de tamaño con la ventana o al abrir el panel del local
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => mapa.invalidateSize()) : null;
    ro?.observe(contRef.current);
    return () => { ro?.disconnect(); mapa.remove(); mapa.off(); mapaRef.current = null; marcadores.current.clear(); anteriores.current = new Set(); };
  }, []);

  // Puntos: se añaden, cambian o quitan solo los que han cambiado
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa) return;
    const r = radioPorZoom(mapa.getZoom());
    const vistos = new Set();
    for (const l of locales) {
      if (l.lat == null || l.lng == null) continue;
      const lat = Number(l.lat), lng = Number(l.lng);
      if (!isFinite(lat) || !isFinite(lng)) continue;
      vistos.add(l.id);
      const sel = l.id === seleccionado;
      const firma = `${lat},${lng},${l.estado},${l.prioridad || 0},${sel},${colores[l.estado] || ''}`;
      let m = marcadores.current.get(l.id);
      if (!m) {
        m = L.circleMarker([lat, lng], { renderer: pintor.current, ...estiloDe(l.estado, l.prioridad || 0, sel, r) });
        const id = l.id;
        m.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          const a = actual.current;
          if (a.modo && a.onElegirPunto) a.onElegirPunto({ lat: ev.latlng.lat, lng: ev.latlng.lng });
          else a.onSeleccionar?.(id);
        });
        m.bindTooltip('', { direction: 'top', offset: [0, -6] });
        m.addTo(capaPuntos.current);
        marcadores.current.set(l.id, m);
      } else if (m._rf?.firma !== firma) {
        const ll = m.getLatLng();
        if (ll.lat !== lat || ll.lng !== lng) m.setLatLng([lat, lng]);
        m.setStyle(estiloDe(l.estado, l.prioridad || 0, sel, r));
        m.setRadius(sel ? r + 4 : r);
      }
      if (m._rf?.nombre !== l.nombre) m.setTooltipContent(escapar(l.nombre));
      m._rf = { firma, nombre: l.nombre };
      if (sel) m.bringToFront();
    }
    for (const [id, m] of marcadores.current) {
      if (!vistos.has(id)) { capaPuntos.current.removeLayer(m); marcadores.current.delete(id); }
    }
    // La primera vez sin vista guardada, se encuadran todos los puntos. Después, si cambia lo que se ve (switch,
    // búsqueda, filtros; no un punto suelto que llega en tiempo real) y no queda ninguno a la vista, también.
    const previos = anteriores.current;
    let comunes = 0;
    for (const id of vistos) if (previos.has(id)) comunes++;
    const diferencia = (vistos.size - comunes) + (previos.size - comunes);
    const cambioDeFiltro = diferencia > 3 || (diferencia > 0 && vistos.size <= 3);
    anteriores.current = vistos;
    const limites = mapa.getBounds();
    const ningunoALaVista = vistos.size > 0 && ![...vistos].some(id => limites.contains(marcadores.current.get(id).getLatLng()));
    if (vistos.size && (!encuadrado.current || (cambioDeFiltro && ningunoALaVista))) {
      encuadrado.current = true;
      const pts = [...vistos].map(id => marcadores.current.get(id).getLatLng());
      mapa.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
    }
    pintarEtiquetas();
  }, [locales, seleccionado, colores]);

  // Mi posición (punto azul y círculo de precisión)
  useEffect(() => {
    const capa = capaYo.current;
    if (!capa) return;
    capa.clearLayers();
    if (!posicion || posicion.lat == null) return;
    if (posicion.precision && posicion.precision < 2000) {
      L.circle([posicion.lat, posicion.lng], { radius: posicion.precision, color: '#2563eb', weight: 1, fillColor: '#3b82f6', fillOpacity: 0.12, interactive: false }).addTo(capa);
    }
    L.circleMarker([posicion.lat, posicion.lng], { radius: 8, color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(capa);
  }, [posicion?.lat, posicion?.lng, posicion?.precision]);

  // Ir a un sitio (zona, local, mi posición)
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa || !vista?.t) return;
    if (Array.isArray(vista.limites) && vista.limites.length) {
      encuadrado.current = true;
      mapa.fitBounds(vista.limites, { padding: [30, 30], maxZoom: vista.zoomMax || 17 });
    } else if (vista.lat != null) {
      encuadrado.current = true;
      mapa.setView([vista.lat, vista.lng], vista.zoom || Math.max(mapa.getZoom(), 16), { animate: true });
    }
  }, [vista?.t]);

  // Cursor en cruz mientras se elige un punto
  useEffect(() => {
    if (contRef.current) contRef.current.style.cursor = modo ? 'crosshair' : '';
  }, [modo]);

  return <div ref={contRef} className="w-full h-full rounded-2xl overflow-hidden border border-neutral-200 z-0 isolate" style={{ minHeight: 260 }} data-rf-no />;
}
