// =====================================================================
// V142 · Prospección de restaurantes: el mapa de Nico.
//
// Funciones puras (sin React ni Supabase) para:
//   · leer el listado largo de locales (Excel o CSV de cualquier origen): encontrar la fila de cabecera,
//     reconocer las columnas por su nombre y limpiar cada fila (CP, teléfono, valoración…);
//   · la clave que evita duplicados al importar dos veces el mismo listado (nombre + calle + número + CP);
//   · situar cada local en el mapa con CartoCiudad (geocodificador del IGN: gratis, sin clave y con CORS
//     abierto). Se comprueba que el nombre de la calle que devuelve coincide con el pedido: si el CP del
//     Excel está mal, el filtro por CP llevaba «C. Moreras 42» a «C. Moreno Torroba 42»;
//   · cobertura por código postal, distancias, «los más cercanos sin visitar» y la ruta a pie en Google Maps;
//   · enlazar los locales con los leads y clientes que ya hay (mismo nombre y mismo CP).
// Lo usa renderProspeccion() de App.jsx. Pruebas: node scripts/probar-prospeccion.mjs
// =====================================================================

// ---------- Estados de un local ----------
// «pendiente» = está en el listado y nadie ha ido. Todos los demás cuentan como visitados (el switch del mapa).
export const ESTADOS_PROSPECCION = {
  pendiente:   { label: 'Sin visitar',    emoji: '⚪', color: '#64748b', badge: 'bg-neutral-100 text-neutral-600' }, // gris pizarra: el gris claro no se veía sobre las ciudades del mapa
  visitado:    { label: 'Visitado',       emoji: '👋', color: '#3b82f6', badge: 'bg-blue-100 text-blue-700' },
  volver:      { label: 'Volver',         emoji: '🔁', color: '#eab308', badge: 'bg-yellow-100 text-yellow-800' },
  interesado:  { label: 'Interesado',     emoji: '🔥', color: '#f97316', badge: 'bg-orange-100 text-orange-700' },
  no_interesa: { label: 'No le interesa', emoji: '✋', color: '#ef4444', badge: 'bg-red-100 text-red-700' },
  cliente:     { label: 'Cliente',        emoji: '🤝', color: '#16a34a', badge: 'bg-green-100 text-green-700' },
  descartado:  { label: 'Descartado',     emoji: '🚫', color: '#1f2937', badge: 'bg-neutral-200 text-neutral-700' },
};
export const estadoDe = (l) => (ESTADOS_PROSPECCION[l?.estado] ? l.estado : 'pendiente');
export const esVisitado = (l) => estadoDe(l) !== 'pendiente';
// Con algo por hacer (para «Hoy toca» y la campana)
export const ESTADOS_ABIERTOS = ['pendiente', 'visitado', 'volver', 'interesado'];

// ---------- Texto ----------
export const sinAcentos = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const normalizar = (s) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ponerMayusculas = (s) => String(s ?? '').toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñü])/g, (m, a, b) => a + b.toUpperCase());

// Tipos de vía (para quitarlos al comparar calles) y abreviaturas de los nombres
const VIAS = {
  c: 'calle', cl: 'calle', cll: 'calle', calle: 'calle', cal: 'calle',
  av: 'avenida', avd: 'avenida', avda: 'avenida', avenida: 'avenida', avinguda: 'avenida',
  pl: 'plaza', pza: 'plaza', plz: 'plaza', plaza: 'plaza', placa: 'plaza',
  p: 'paseo', ps: 'paseo', pso: 'paseo', po: 'paseo', paseo: 'paseo',
  ctra: 'carretera', cra: 'carretera', carr: 'carretera', crta: 'carretera', carretera: 'carretera',
  gta: 'glorieta', glorieta: 'glorieta', rda: 'ronda', ronda: 'ronda', trav: 'travesia', travesia: 'travesia',
  cjon: 'callejon', callejon: 'callejon', cno: 'camino', camino: 'camino', cuesta: 'cuesta', cta: 'cuesta',
  pje: 'pasaje', pasaje: 'pasaje', costanilla: 'costanilla', via: 'via', bulevar: 'bulevar', blvr: 'bulevar',
  urb: 'urbanizacion', urbanizacion: 'urbanizacion', poligono: 'poligono', pol: 'poligono', sector: 'sector', parque: 'parque',
};
const ABREVIATURAS = {
  gral: 'general', grl: 'general', sta: 'santa', sto: 'santo', sn: 'san', ntra: 'nuestra', ntro: 'nuestro', sra: 'senora',
  sr: 'senor', dr: 'doctor', dra: 'doctora', pdte: 'presidente', hnos: 'hermanos', mq: 'marques', mqs: 'marques',
  cde: 'conde', cdsa: 'condesa', ing: 'ingeniero', prof: 'profesor', arq: 'arquitecto', cap: 'capitan', cmdte: 'comandante',
  ma: 'maria', fco: 'francisco', jm: 'jose maria',
};
const VACIAS = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'en', 'a', 'al', 'd', 'l', 'n', 'no', 'num', 'numero', 's']);

// Palabras significativas del nombre de una calle: sin tipo de vía, sin números ni palabras vacías
export function palabrasVia(texto) {
  const toks = normalizar(texto).split(' ').filter(Boolean);
  if (toks.length > 1 && VIAS[toks[0]]) toks.shift();
  return toks
    .map(t => ABREVIATURAS[t] || t)
    .filter(t => t.length > 1 && !/^\d+[a-z]?$/.test(t) && !VACIAS.has(t) && !VIAS[t]);
}

// Partes de una dirección: lo que se manda al geocodificador (sin piso, local, «bajo», paréntesis…), el nombre
// de la calle y el número. «C/ Ponzano, 12 bajo (esq. Ríos Rosas)» → { limpia: 'C/ Ponzano 12', via: 'C/ Ponzano', numero: '12' }
export function partesDireccion(direccion) {
  let t = String(direccion ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return { limpia: '', via: '', numero: '' };
  // Si la dirección trae el CP y el municipio («…, 28004 Madrid»), se cortan
  t = t.replace(/,?\s*\b(28|19|45|40|05|06|16)\d{3}\b.*$/, '').trim();
  // Piso, local, esquina… (todo lo que va detrás). «Puerta», «mercado», «portal»… solo detrás de una coma,
  // porque también son nombres de calle («Plaza de la Puerta del Sol», «Calle del Mercado»).
  t = t.replace(/[,\s]+\d+\s*[ºª°]\s*[a-zA-Z]?(?![\wÀ-ÿ]).*$/u, '')
       .replace(/[,\s]+(bajo|bajos|bj|piso|planta|esc|escalera|izq|izda|izquierda|dcha|drcha|derecha|esq|esquina|entreplanta|entresuelo|semis[oó]tano|s[oó]tano)(?![\wÀ-ÿ]).*$/iu, '')
       .replace(/,\s*(local|locales|loc|puerta|pta|portal|edificio|edif|nave|bloque|blq|centro comercial|c\.\s?c\.|cc|galer[ií]a|mercado)(?![\wÀ-ÿ]).*$/iu, '')
       .trim();
  // Delante de la calle a veces va el centro comercial («C.C. Monteclaro, Av. de Monteclaro, s/n»): se empieza
  // por el primer trozo que es una calle
  const trozos = t.split(',').map(x => x.trim()).filter(Boolean);
  const esCalle = (x) => !/^(c\.\s?c\.|cc\b|centro comercial|c\. comercial|galer[ií]a|mercado|edificio|edif\.)/i.test(x) && !!VIAS[normalizar(x).split(' ')[0]];
  const k = trozos.findIndex(esCalle);
  if (k > 0) t = trozos.slice(k).join(', ');
  const sn = /\b(s\/n|s\.n\.|sin n[uú]mero|sn)\b/i.test(t);
  t = t.replace(/\b(s\/n|s\.n\.|sin n[uú]mero)\b/ig, '').replace(/[,\s]+$/, '').trim();
  // Número: el primero que aparece después del nombre de la calle («Calle X, 42», «Calle X nº 42», «Calle X 42 B»)
  const m = t.match(/^(.*?[a-zA-ZÀ-ÿ.ºª/].*?)[\s,]+(?:n[ºo°.]?\s*)?(\d{1,4})\s*([a-zA-Z])?\b/u);
  let via = t, numero = '';
  if (m && !sn) { via = m[1].replace(/[,\s]+$/, '').trim(); numero = m[2] + (m[3] && m[3].length === 1 ? m[3].toUpperCase() : ''); }
  else if (m && sn) { via = m[1].replace(/[,\s]+$/, '').trim(); }
  via = via.replace(/[,\s]+$/, '');
  // Para el geocodificador, el tipo de vía escrito entero («Carr.» → «Carretera»; «C.» y «Av.» ya los entiende)
  const primera = via.match(/^([^\s]+)\s+(.*)$/);
  const tipoVia = primera && VIAS[normalizar(primera[1])];
  if (tipoVia && normalizar(primera[1]) !== tipoVia) via = `${tipoVia[0].toUpperCase()}${tipoVia.slice(1)} ${primera[2]}`;
  return { limpia: numero ? `${via} ${numero}` : via, via, numero };
}

// ---------- Datos de cada fila ----------
export const cpValido = (v) => {
  if (v === null || v === undefined || v === '') return '';
  let cp = '';
  if (typeof v === 'number' && isFinite(v)) cp = String(Math.round(v)).padStart(5, '0');
  else {
    const m = String(v).match(/\b(\d{5})\b/) || String(v).match(/^\s*(\d{4})\s*$/);
    if (m) cp = m[1].padStart(5, '0');
  }
  if (!/^\d{5}$/.test(cp)) return '';
  const provincia = Number(cp.slice(0, 2)); // 01 Álava … 52 Melilla
  return provincia >= 1 && provincia <= 52 ? cp : '';
};
// CP dentro de la dirección («Calle X 12, 28004 Madrid»)
export const cpEnTexto = (t) => (String(t ?? '').match(/\b(28\d{3})\b/) || [])[1] || '';

const numero = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v).trim().replace(/\s/g, '');
  // «1.234,5» (es) o «1,234.5» (en) o «4,5»
  const n = /,\d{1,2}$/.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(/,/g, ''));
  return isFinite(n) ? n : null;
};
export const telefonoLimpio = (v) => {
  if (v === null || v === undefined || v === '') return '';
  let s = typeof v === 'number' ? String(Math.round(v)) : String(v).trim();
  s = s.replace(/\.0+$/, '');
  if (/^34\d{9}$/.test(s)) s = '+' + s; // 34916027419 (el Excel le quita el +)
  return s;
};
const texto = (v) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
const urlLimpia = (v) => { const s = texto(v); return /^https?:\/\//i.test(s) ? s : (s && /^[\w-]+(\.[\w-]+)+/.test(s) ? 'https://' + s : ''); };

// ---------- Columnas del Excel ----------
// Campo de la tabla → nombres de columna que se reconocen (normalizados: minúsculas, sin acentos ni signos)
export const CAMPOS_IMPORTACION = [
  { campo: 'nombre', label: 'Nombre del local', alias: ['nombre', 'restaurante', 'local', 'establecimiento', 'negocio', 'nombre comercial', 'razon social', 'name', 'bar', 'nombre del local', 'nombre local', 'titulo', 'title', 'empresa'] },
  { campo: 'direccion', label: 'Dirección', alias: ['direccion', 'domicilio', 'calle', 'address', 'direccion completa', 'via', 'ubicacion', 'localizacion', 'street', 'direccion postal'] },
  { campo: 'codigo_postal', label: 'Código postal', alias: ['cp', 'c p', 'codigo postal', 'cod postal', 'postal', 'zip', 'postal code', 'codpostal', 'cod post'] },
  { campo: 'municipio', label: 'Municipio', alias: ['municipio', 'ciudad', 'localidad', 'poblacion', 'city', 'town'] },
  { campo: 'barrio', label: 'Barrio / distrito', alias: ['barrio', 'distrito', 'zona', 'neighborhood', 'district', 'area'] },
  { campo: 'telefono', label: 'Teléfono', alias: ['telefono', 'tel', 'tlf', 'tfno', 'movil', 'phone', 'telefono 1', 'telefono fijo', 'telefono contacto'] },
  { campo: 'email', label: 'Email', alias: ['email', 'e mail', 'correo', 'mail', 'correo electronico'] },
  { campo: 'web', label: 'Web', alias: ['web', 'pagina web', 'website', 'url', 'sitio web', 'pagina'] },
  { campo: 'tipo', label: 'Tipo de local', alias: ['tipo', 'categoria', 'actividad', 'type', 'tipo de local', 'tipologia', 'category', 'tipo local'] },
  { campo: 'cocina', label: 'Cocina / especialidad', alias: ['cocina', 'especialidad', 'tipo de cocina', 'cuisine', 'tipo cocina'] },
  { campo: 'precio', label: 'Precio', alias: ['precio', 'precio aprox', 'precio medio', 'rango de precio', 'rango precio', 'price', 'ticket medio', 'precio aproximado'] },
  { campo: 'rating', label: 'Valoración', alias: ['rating', 'valoracion', 'puntuacion', 'nota google', 'estrellas', 'stars', 'valoracion google', 'rating google'] },
  { campo: 'num_resenas', label: 'Nº de reseñas', alias: ['n resenas', 'no resenas', 'num resenas', 'numero de resenas', 'resenas', 'reviews', 'opiniones', 'n opiniones', 'numero resenas', 'n de resenas'] },
  { campo: 'google_maps_url', label: 'Enlace de Google Maps', alias: ['google maps', 'maps', 'enlace google maps', 'url google maps', 'link maps', 'enlace maps', 'google maps url', 'link google maps', 'url maps'] },
  { campo: 'lat', label: 'Latitud', alias: ['lat', 'latitud', 'latitude', 'y'] },
  { campo: 'lng', label: 'Longitud', alias: ['lng', 'lon', 'long', 'longitud', 'longitude', 'x'] },
  { campo: 'notas', label: 'Notas', alias: ['notas', 'observaciones', 'comentarios', 'comentario', 'notes', 'nota'] },
];

// Índice de columna de cada campo a partir de la fila de cabecera
export function detectarColumnas(cabeceras) {
  const norm = (cabeceras || []).map(c => normalizar(c));
  const mapa = {};
  const usadas = new Set();
  // 1) coincidencia exacta; 2) la cabecera empieza por el alias («precio aprox por persona»)
  for (const pasada of [0, 1]) {
    for (const { campo, alias } of CAMPOS_IMPORTACION) {
      if (mapa[campo] !== undefined) continue;
      const i = norm.findIndex((h, idx) => !usadas.has(idx) && h && alias.some(a => pasada === 0 ? h === a : (a.length >= 4 && h.startsWith(a + ' '))));
      if (i >= 0) { mapa[campo] = i; usadas.add(i); }
    }
  }
  return mapa;
}

// Busca la fila de cabecera en las primeras 25 filas (la que más campos reconoce y tiene el nombre del local)
export function leerHoja(matriz) {
  const filas = (matriz || []).filter(f => Array.isArray(f));
  let mejor = { indice: -1, mapa: {}, puntos: 0 };
  for (let i = 0; i < Math.min(25, filas.length); i++) {
    const mapa = detectarColumnas(filas[i]);
    const puntos = Object.keys(mapa).length;
    if (mapa.nombre !== undefined && puntos > mejor.puntos) mejor = { indice: i, mapa, puntos };
  }
  if (mejor.indice < 0) return { cabeceras: [], mapa: {}, filas: [], filaCabecera: -1 };
  return { cabeceras: filas[mejor.indice].map(c => texto(c)), mapa: mejor.mapa, filas: filas.slice(mejor.indice + 1), filaCabecera: mejor.indice };
}

// Una fila del Excel → local listo para guardar (o null si no tiene nombre)
export function filaALocal(fila, mapa) {
  const v = (campo) => (mapa[campo] === undefined ? null : fila[mapa[campo]]);
  const nombre = texto(v('nombre'));
  if (!nombre || nombre.length < 2) return null;
  const direccion = texto(v('direccion'));
  const codigo_postal = cpValido(v('codigo_postal')) || cpEnTexto(direccion);
  let municipio = texto(v('municipio'));
  if (!municipio && codigo_postal.startsWith('280')) municipio = 'Madrid';
  let lat = numero(v('lat')), lng = numero(v('lng'));
  if (lat !== null && lng !== null && Math.abs(lat) < 10 && Math.abs(lng) > 30) [lat, lng] = [lng, lat]; // columnas al revés
  if (!(lat > 27 && lat < 44.5 && lng > -19 && lng < 5)) { lat = null; lng = null; }
  const rating = numero(v('rating'));
  const resenas = numero(v('num_resenas'));
  const local = {
    nombre, direccion, codigo_postal, municipio,
    barrio: texto(v('barrio')), telefono: telefonoLimpio(v('telefono')), email: texto(v('email')).toLowerCase(),
    web: urlLimpia(v('web')), tipo: texto(v('tipo')), cocina: texto(v('cocina')), precio: texto(v('precio')),
    rating: rating !== null && rating >= 0 && rating <= 5 ? Math.round(rating * 10) / 10 : null,
    num_resenas: resenas !== null && resenas >= 0 ? Math.round(resenas) : null,
    google_maps_url: urlLimpia(v('google_maps_url')), notas: texto(v('notas')),
    lat, lng, geo_precision: lat !== null ? 'excel' : null,
  };
  local.clave = claveLocal(local);
  return local;
}

// Clave para no repetir un local (índice único en la tabla): nombre + calle + número + CP
export function claveLocal({ nombre, direccion, codigo_postal, lat, lng }) {
  const n = normalizar(nombre).replace(/\s+/g, ' ');
  const p = partesDireccion(direccion);
  const calle = [...palabrasVia(p.via), p.numero.toLowerCase()].filter(Boolean).join(' ');
  if (calle) return `${n}|${calle}|${cpValido(codigo_postal)}`;
  if (lat !== null && lat !== undefined && lng !== null && lng !== undefined && isFinite(lat) && isFinite(lng)) return `${n}|@${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
  return `${n}||${cpValido(codigo_postal)}`;
}

// Prepara la importación: locales limpios, duplicados dentro del archivo y los que ya están en el ERP
export function prepararImportacion(matriz, mapa, clavesExistentes = new Set()) {
  const vistos = new Set();
  const nuevos = [];
  let sinNombre = 0, repetidosArchivo = 0, yaEstaban = 0;
  for (const fila of matriz) {
    if (!Array.isArray(fila) || fila.every(c => c === null || c === undefined || String(c).trim() === '')) continue;
    const local = filaALocal(fila, mapa);
    if (!local) { sinNombre++; continue; }
    if (vistos.has(local.clave)) { repetidosArchivo++; continue; }
    vistos.add(local.clave);
    if (clavesExistentes.has(local.clave)) { yaEstaban++; continue; }
    nuevos.push(local);
  }
  return { nuevos, sinNombre, repetidosArchivo, yaEstaban, conCoordenadas: nuevos.filter(l => l.lat !== null).length, conCP: nuevos.filter(l => l.codigo_postal).length };
}

// ---------- CartoCiudad (IGN) ----------
export const CARTOCIUDAD = 'https://www.cartociudad.es/geocoder/api/geocoder';
export const urlCandidatos = (q, cp = '') => `${CARTOCIUDAD}/candidates?q=${encodeURIComponent(q)}&limit=5${cp ? `&cod_postal_filter=${cp}` : ''}`;
export const urlCodigoPostal = (cp) => `${CARTOCIUDAD}/find?q=${encodeURIComponent(cp)}`;
export const urlBuscar = (q) => `${CARTOCIUDAD}/find?q=${encodeURIComponent(q)}`;
export const urlInversa = (lat, lng) => `${CARTOCIUDAD}/reverseGeocode?lon=${lng}&lat=${lat}`;

// Parecido entre la calle pedida y la que devuelve el geocodificador (0 a 1, sobre las palabras pedidas)
export function parecidoCalle(viaPedida, direccionResultado) {
  const pedidas = palabrasVia(viaPedida);
  if (!pedidas.length) return 0;
  const res = new Set(palabrasVia(String(direccionResultado ?? '').split(',')[0]));
  const comunes = pedidas.filter(p => res.has(p) || [...res].some(r => r.length >= 5 && p.length >= 5 && (r.startsWith(p) || p.startsWith(r))));
  if (!comunes.some(p => p.length >= 3)) return 0;
  return comunes.length / pedidas.length;
}

// Sin CP, solo se aceptan sitios de la provincia de Madrid (el listado es de Madrid)
export const PROVINCIA_POR_DEFECTO = '28';
// Mejor candidato de CartoCiudad para una dirección (o null): calle parecida, con coordenadas y en la zona del CP
export function elegirCandidato(candidatos, partes, cp = '', municipio = '') {
  const lista = Array.isArray(candidatos) ? candidatos : (candidatos && typeof candidatos === 'object' ? [candidatos] : []);
  const buenos = lista
    .filter(c => c && Number(c.lat) && Number(c.lng) && Math.abs(Number(c.lat)) > 1 && ['portal', 'callejero', 'carretera'].includes(c.type))
    .map(c => {
      const parecido = parecidoCalle(partes.via, c.address);
      const cpRes = String(c.postalCode || '').split(/\s+/)[0];
      // Misma zona: mismo CP, CP vecino (mismas 3 primeras cifras) o el municipio que dice el Excel
      const mismoMunicipio = !!municipio && [c.muni, c.poblacion].some(m => m && normalizar(m) === normalizar(municipio));
      const mismaZona = !cp || !cpRes || cpRes === cp || cpRes.slice(0, 3) === cp.slice(0, 3) || mismoMunicipio;
      const difNumero = partes.numero && c.portalNumber ? Math.abs(parseInt(partes.numero, 10) - Number(c.portalNumber)) : 0;
      // Provincia: la del CP (o Madrid si no hay CP), salvo que coincida el municipio del Excel
      const provincia = String(c.provinceCode || '') === (cp ? cp.slice(0, 2) : PROVINCIA_POR_DEFECTO) || mismoMunicipio;
      return { c, parecido, mismoCP: !!cp && cpRes === cp, mismoMunicipio, mismaZona, provincia, difNumero };
    })
    .filter(x => x.parecido >= 0.5 && x.mismaZona && x.provincia)
    .sort((a, b) => (b.parecido - a.parecido) || (b.mismoCP - a.mismoCP) || (b.mismoMunicipio - a.mismoMunicipio)
      || ((a.c.type === 'portal' ? 0 : 1) - (b.c.type === 'portal' ? 0 : 1)) || (a.difNumero - b.difNumero));
  return buenos[0]?.c || null;
}

// Pequeño desplazamiento fijo (según el id) para que los locales situados solo por su CP no caigan uno encima de otro
export const desplazamiento = (id, radio = 0.0018) => {
  const h1 = ((Number(id) || 0) * 9301 + 49297) % 233280 / 233280;
  const h2 = ((Number(id) || 0) * 4271 + 7919) % 104729 / 104729;
  const ang = h1 * 2 * Math.PI, r = Math.sqrt(h2) * radio;
  return { dLat: r * Math.cos(ang), dLng: r * Math.sin(ang) * 1.3 };
};

// Sitúa un local: 1) calle + número con el filtro de su CP; 2) calle + número + municipio (por si el CP del
// Excel está mal: se acepta si el CP real es de la misma zona o del municipio del Excel); 3) la calle sin número
// (un punto de la calle); 4) el centro de su CP (aproximado). Si nada encaja, queda «no encontrado».
// `pedir(url)` devuelve el JSON o null (la app lo hace con fetch; las pruebas, con datos fijos).
export async function geocodificarLocal(local, { pedir, cacheCP } = {}) {
  const cp = cpValido(local.codigo_postal);
  const partes = partesDireccion(local.direccion);
  const municipioExcel = texto(local.municipio);
  const municipio = municipioExcel || (!cp || cp.startsWith('280') ? 'Madrid' : '');
  const conDatos = (c, precision) => ({
    lat: Number(c.lat), lng: Number(c.lng), geo_precision: precision,
    codigo_postal: cp || String(c.postalCode || '').split(/\s+/)[0] || null,
  });
  if (partes.via && palabrasVia(partes.via).length) {
    if (partes.numero) {
      if (cp) {
        const c = elegirCandidato(await pedir(urlCandidatos(partes.limpia, cp)), partes, cp, municipioExcel);
        if (c) return conDatos(c, c.type === 'portal' ? 'portal' : 'calle');
      }
      const c2 = elegirCandidato(await pedir(urlCandidatos(municipio ? `${partes.limpia}, ${municipio}` : partes.limpia)), partes, cp, municipioExcel);
      if (c2) return conDatos(c2, c2.type === 'portal' ? 'portal' : 'calle');
    }
    const c3 = elegirCandidato(await pedir(urlBuscar(municipio ? `${partes.via}, ${municipio}` : partes.via)), partes, cp, municipioExcel);
    if (c3) return conDatos(c3, 'calle');
  }
  if (cp) {
    let centro = cacheCP?.get(cp);
    if (centro === undefined) {
      const r = await pedir(urlCodigoPostal(cp));
      centro = r && Number(r.lat) && Number(r.lng) && String(r.postalCode || cp) === cp ? { lat: Number(r.lat), lng: Number(r.lng) } : null;
      cacheCP?.set(cp, centro);
    }
    if (centro) {
      const { dLat, dLng } = desplazamiento(local.id);
      return { lat: centro.lat + dLat, lng: centro.lng + dLng, geo_precision: 'cp', codigo_postal: cp };
    }
  }
  return { lat: null, lng: null, geo_precision: 'no_encontrado', codigo_postal: cp || null };
}

// Dirección legible de la respuesta de reverseGeocode (para «Añadir un local aquí»)
export function direccionDeInversa(r) {
  if (!r || !r.address) return null;
  const via = r.tip_via ? ponerMayusculas(r.tip_via) + ' ' : '';
  return {
    direccion: `${via}${ponerMayusculas(r.address)}${r.portalNumber ? ' ' + r.portalNumber : ''}`.trim(),
    codigo_postal: cpValido(r.postalCode),
    municipio: r.muni || '',
  };
}

// ---------- Mapa, zonas y rutas ----------
export function distanciaKm(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return Infinity;
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const textoDistancia = (km) => (!isFinite(km) ? '' : km < 1 ? `${Math.round(km * 1000 / 10) * 10} m` : `${km.toFixed(km < 10 ? 1 : 0).replace('.', ',')} km`);

// Cobertura por código postal: cuántos hay, cuántos visitados, interesados y clientes
export function resumenZonas(locales) {
  const zonas = {};
  for (const l of locales || []) {
    const cp = cpValido(l.codigo_postal) || 'sin CP';
    const z = zonas[cp] || (zonas[cp] = { cp, total: 0, pendientes: 0, visitados: 0, interesados: 0, clientes: 0, noInteresa: 0, sumLat: 0, sumLng: 0, conPunto: 0, municipios: {}, barrios: {}, ultimaVisita: null });
    const e = estadoDe(l);
    z.total++;
    if (e === 'pendiente') z.pendientes++; else z.visitados++;
    if (e === 'interesado') z.interesados++;
    if (e === 'cliente') z.clientes++;
    if (e === 'no_interesa') z.noInteresa++;
    if (l.lat != null && l.lng != null) { z.sumLat += Number(l.lat); z.sumLng += Number(l.lng); z.conPunto++; }
    if (l.municipio) z.municipios[l.municipio] = (z.municipios[l.municipio] || 0) + 1;
    if (l.barrio) z.barrios[l.barrio] = (z.barrios[l.barrio] || 0) + 1;
    if (l.ultima_visita && (!z.ultimaVisita || l.ultima_visita > z.ultimaVisita)) z.ultimaVisita = l.ultima_visita;
  }
  const masComun = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return Object.values(zonas).map(z => ({
    cp: z.cp, total: z.total, pendientes: z.pendientes, visitados: z.visitados, interesados: z.interesados,
    clientes: z.clientes, noInteresa: z.noInteresa, cobertura: z.total ? z.visitados / z.total : 0,
    centro: z.conPunto ? { lat: z.sumLat / z.conPunto, lng: z.sumLng / z.conPunto } : null,
    municipio: masComun(z.municipios), barrio: masComun(z.barrios), ultimaVisita: z.ultimaVisita,
  })).sort((a, b) => b.pendientes - a.pendientes || a.cp.localeCompare(b.cp));
}

// Los n más cercanos a una posición (con punto en el mapa)
export function masCercanos(locales, pos, n = 20) {
  if (!pos) return [];
  return (locales || [])
    .filter(l => l.lat != null && l.lng != null)
    .map(l => ({ local: l, km: distanciaKm(pos, { lat: Number(l.lat), lng: Number(l.lng) }) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, n);
}

// Orden de visita: desde donde estoy, siempre al más cercano de los que quedan (no da la vuelta al barrio)
export function ordenarRuta(origen, paradas) {
  const quedan = (paradas || []).filter(p => p && p.lat != null && p.lng != null);
  const ruta = [];
  let aqui = origen && origen.lat != null ? origen : quedan[0];
  while (quedan.length) {
    let k = 0, mejor = Infinity;
    quedan.forEach((p, i) => { const d = distanciaKm(aqui, { lat: Number(p.lat), lng: Number(p.lng) }); if (d < mejor) { mejor = d; k = i; } });
    aqui = quedan[k];
    ruta.push(quedan.splice(k, 1)[0]);
  }
  return ruta;
}

// Ruta a pie en Google Maps por varias paradas (Google admite como mucho 9 puntos intermedios en el enlace)
export function rutaGoogleMaps(origen, paradas, modo = 'walking') {
  const pts = (paradas || []).filter(p => p && p.lat != null).slice(0, 10).map(p => `${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`);
  if (!pts.length) return '';
  const destino = pts[pts.length - 1];
  const intermedios = pts.slice(0, -1);
  let url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}&travelmode=${modo}`;
  if (origen && origen.lat != null) url += `&origin=${encodeURIComponent(`${Number(origen.lat).toFixed(6)},${Number(origen.lng).toFixed(6)}`)}`;
  if (intermedios.length) url += `&waypoints=${encodeURIComponent(intermedios.join('|'))}`;
  return url;
}
// Cómo llegar a un local (con su dirección si no tiene punto)
export const comoLlegar = (l) => (l?.lat != null
  ? `https://www.google.com/maps/dir/?api=1&destination=${Number(l.lat).toFixed(6)},${Number(l.lng).toFixed(6)}`
  : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([l?.direccion, l?.codigo_postal, l?.municipio || 'Madrid'].filter(Boolean).join(', '))}`);
export const verEnGoogleMaps = (l) => l?.google_maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([l?.nombre, l?.direccion, l?.codigo_postal, l?.municipio || 'Madrid'].filter(Boolean).join(', '))}`;

// ---------- Leads y clientes ----------
// Nombre sin las palabras genéricas («Restaurante», «Bar», «Taberna»…) para emparejar con leads y clientes
const GENERICAS = new Set(['restaurante', 'rest', 'bar', 'cafeteria', 'cafe', 'taberna', 'asador', 'meson', 'cerveceria', 'tasca', 'bodega', 'gastrobar', 'braseria', 'marisqueria', 'pizzeria', 'trattoria', 'sidreria', 'vinoteca', 'hotel', 'catering', 'el', 'la', 'los', 'las', 'de', 'del', 'y', 'sl', 's l', 'sa', 'slu', 'cb']);
export const nucleoNombre = (s) => normalizar(s).split(' ').filter(t => t && !GENERICAS.has(t)).join(' ');

// Estado del local según su lead: «nuevo» = apuntado pero sin contactar; «contactado» = ya se fue; en el embudo = interesado
export const ESTADO_LOCAL_DE_LEAD = { nuevo: 'pendiente', contactado: 'visitado', interesado: 'interesado', negociando: 'interesado', ganado: 'cliente', perdido: 'no_interesa' };
export const estadoDesdeLead = (lead) => ESTADO_LOCAL_DE_LEAD[lead?.estado] || 'interesado';

// Enlaces propuestos: locales sin lead ni cliente que se llaman igual que un lead o cliente (y mismo CP si ambos lo tienen)
export function emparejarConCRM(locales, leads = [], clientes = []) {
  const indice = (lista) => {
    const m = {};
    for (const x of lista) { const k = nucleoNombre(x.nombre || x.empresa); if (k.length >= 4) (m[k] = m[k] || []).push(x); }
    return m;
  };
  const porLead = indice(leads), porCliente = indice(clientes);
  const mismoSitio = (l, x) => { const a = cpValido(l.codigo_postal), b = cpValido(x.codigo_postal); return !a || !b || a === b; };
  const cambios = [];
  for (const l of locales || []) {
    if (l.lead_id || l.cliente_id) continue;
    const k = nucleoNombre(l.nombre);
    if (k.length < 4) continue;
    const cli = (porCliente[k] || []).filter(c => mismoSitio(l, c));
    const led = (porLead[k] || []).filter(x => mismoSitio(l, x));
    if (cli.length === 1) cambios.push({ id: l.id, cliente_id: cli[0].id, lead_id: led.length === 1 ? led[0].id : null, estado: 'cliente' });
    else if (led.length === 1) cambios.push({ id: l.id, lead_id: led[0].id, cliente_id: led[0].convertido_cliente_id || null, estado: led[0].convertido_cliente_id ? 'cliente' : estadoDesdeLead(led[0]) });
  }
  return cambios;
}

// Tipo de cliente del ERP para un local («Parrilla», «Cafetería», «Hotel boutique»…)
export function tipoClienteDeLocal(tipo) {
  const t = normalizar(tipo);
  if (/hotel|hostal/.test(t)) return 'hotel';
  if (/catering/.test(t)) return 'catering';
  if (/tienda|fruter|mercado|supermerc|ultramarinos|delicatessen|gourmet|colmado/.test(t)) return 'tienda';
  return 'restaurante';
}

// Próxima fecha a partir de hoy (yyyy-mm-dd, hora local)
export const fechaDentroDe = (dias, desde = new Date()) => {
  const d = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Días que se proponen para volver según el resultado de la visita
export const DIAS_SEGUIMIENTO = { volver: 7, interesado: 3, visitado: 30 };
