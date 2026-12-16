// V144: agenda comercial de Nico («Hoy»): junta en una sola lista lo que toca hacer con locales de prospección,
// leads y clientes, sin repetir a nadie. Lógica pura (sin React ni Supabase). Pruebas: node scripts/probar-agenda-comercial.mjs
//
// Cómo se enlaza todo (una persona = una tarjeta):
// · Un cliente sale una vez, con su salud (saludClientes) y, si tiene local en el mapa, con su punto y su teléfono.
// · Un lead sale una vez; si tiene local, la tarjeta lleva el punto del local. Su próximo paso es el más reciente de los
//   apuntados: la última gestión del lead (lead_actividades) o la última visita del local (prospección), la que sea posterior.
// · Un local sin lead ni cliente sale por su próximo paso (proxima_accion).
// Cubos: «hoy» (vencido u hoy), «semana» (próximos 7 días), «sinFecha» (abiertos sin próximo paso: interesados, leads
// vivos sin fecha) y «nuevos» (leads sin ninguna gestión).

const iso = (v) => (typeof v === 'string' ? v.slice(0, 10) : v instanceof Date && !isNaN(v) ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : '');
const DIA = 86400000;
const ms = (f) => Date.parse(iso(f) + 'T00:00:00Z');
const masDias = (f, n) => new Date(ms(f) + n * DIA).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((ms(b) - ms(a)) / DIA);
const ts = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0; };

export const LEAD_CERRADO = new Set(['ganado', 'perdido']);
const LOCAL_ABIERTO = new Set(['pendiente', 'visitado', 'volver', 'interesado']);

// Estado de un local (el de la tabla o, si es cliente, «cliente»)
const estadoLocal = (l) => (l.cliente_id ? 'cliente' : l.estado || 'pendiente');

// Último seguimiento de un lead: actividad más reciente (sin contar los cambios de estado) con o sin próxima fecha
export function seguimientoLead(lead, actividades = [], local = null) {
  const acts = actividades.filter(a => a && a.tipo !== 'cambio_estado').sort((a, b) => ts(b.fecha) - ts(a.fecha) || (b.id || 0) - (a.id || 0));
  const ultima = acts[0] || null;
  let fecha = null, paso = '', desde = 'nada', cuando = 0;
  if (ultima) { fecha = ultima.proxima_fecha ? iso(ultima.proxima_fecha) : null; paso = ultima.proximo_paso || ''; desde = 'lead'; cuando = ts(ultima.fecha); }
  else if (lead.proximo_seguimiento) { fecha = iso(lead.proximo_seguimiento); desde = 'lead'; cuando = ts(lead.ultima_actividad); }
  // La visita del local manda si es posterior a la última gestión apuntada en el lead
  if (local && local.ultima_visita && ts(local.ultima_visita) > cuando) {
    fecha = local.proxima_accion ? iso(local.proxima_accion) : null;
    paso = local.proxima_accion_nota || (fecha ? 'Volver a pasar' : '');
    desde = 'local'; cuando = ts(local.ultima_visita);
  }
  const ultimoContacto = Math.max(cuando, ts(lead.ultima_actividad)) || null;
  return { fecha, paso, desde, ultimoContacto: ultimoContacto ? new Date(ultimoContacto).toISOString() : null, ultima, gestiones: acts.length };
}

const cubo = (fecha, h) => (!fecha ? null : fecha <= h ? 'hoy' : fecha <= masDias(h, 7) ? 'semana' : 'mas');

// Agenda del día. Devuelve { hoy, semana, sinFecha, nuevos, cuenta, porLocal } (porLocal: id del local → tarjeta)
export function agendaComercial({ locales = [], leads = [], leadActividades = [], salud = null, clientes = [], hoy } = {}) {
  const h = iso(hoy || new Date());
  const locPorLead = {}, locPorCliente = {};
  for (const l of locales) {
    if (l.lead_id != null && !locPorLead[l.lead_id]) locPorLead[l.lead_id] = l;
    if (l.cliente_id != null && !locPorCliente[l.cliente_id]) locPorCliente[l.cliente_id] = l;
  }
  const actsPorLead = {};
  for (const a of leadActividades) if (a && a.lead_id != null) (actsPorLead[a.lead_id] = actsPorLead[a.lead_id] || []).push(a);
  const cliPorId = {};
  for (const c of clientes) cliPorId[c.id] = c;
  const leadDeCliente = {};
  for (const x of leads) if (x.convertido_cliente_id != null) leadDeCliente[x.convertido_cliente_id] = x;

  const items = [];
  const vistos = { local: new Set(), lead: new Set(), cliente: new Set() };
  const punto = (l) => (l && l.lat != null && l.lng != null ? { lat: Number(l.lat), lng: Number(l.lng) } : null);

  // 1) Clientes con aviso (en riesgo o seguimiento que toca) o con seguimiento esta semana
  for (const s of salud?.lista || []) {
    const c = cliPorId[s.cliente_id] || { id: s.cliente_id, nombre: s.nombre };
    const loc = locPorCliente[s.cliente_id] || null;
    const lead = leadDeCliente[s.cliente_id] || null;
    vistos.cliente.add(s.cliente_id);
    if (loc) vistos.local.add(loc.id);
    if (lead) vistos.lead.add(lead.id);
    let b = null, fecha = null, urgencia = 9;
    if (s.aviso) { b = 'hoy'; fecha = s.accionFecha || h; urgencia = s.porQue === 'riesgo' ? 0 : 1; }
    else if (s.seguimiento && cubo(s.seguimiento.fecha, h) === 'semana') { b = 'semana'; fecha = s.seguimiento.fecha; urgencia = 5; }
    else if (s.estado === 'vigilar' && !s.pospuesto && !s.contactoReciente) { b = 'semana'; fecha = null; urgencia = 4; }
    if (!b) continue;
    items.push({
      k: `c${s.cliente_id}`, origen: 'cliente', cubo: b, urgencia, fecha, nombre: c.nombre || s.nombre,
      motivo: s.motivo, accion: s.accion, estado: s.estado, telefono: c.telefono || loc?.telefono || lead?.telefono || null,
      direccion: c.direccion || loc?.direccion || null, codigo_postal: c.codigo_postal || loc?.codigo_postal || null,
      punto: punto(loc), cliente_id: s.cliente_id, lead_id: lead?.id ?? null, local_id: loc?.id ?? null, prioridad: 3,
      ultimoContacto: s.ultimoContacto || null,
    });
  }

  // 2) Leads vivos (con su local si lo tienen)
  for (const lead of leads) {
    if (vistos.lead.has(lead.id) || LEAD_CERRADO.has(lead.estado) || lead.convertido_cliente_id != null) continue;
    vistos.lead.add(lead.id);
    const loc = locPorLead[lead.id] || null;
    if (loc) vistos.local.add(loc.id);
    if (loc && ['no_interesa', 'descartado', 'cliente'].includes(estadoLocal(loc)) && !(actsPorLead[lead.id] || []).length) continue;
    const seg = seguimientoLead(lead, actsPorLead[lead.id] || [], loc);
    let b = cubo(seg.fecha, h);
    if (b === 'mas') continue;
    const nuevo = !b && seg.gestiones === 0 && !loc?.ultima_visita;
    if (!b) b = nuevo ? 'nuevos' : 'sinFecha';
    const atraso = seg.fecha && seg.fecha < h ? diasEntre(seg.fecha, h) : 0;
    items.push({
      k: `l${lead.id}`, origen: 'lead', cubo: b, urgencia: b === 'hoy' ? (lead.estado === 'negociando' || lead.estado === 'interesado' ? 1 : 2) : b === 'semana' ? 5 : 7,
      fecha: seg.fecha, atraso, nombre: lead.nombre || lead.empresa || 'Lead', estado: lead.estado,
      motivo: seg.fecha ? (atraso ? `Seguimiento atrasado ${atraso} ${atraso === 1 ? 'día' : 'días'}` : b === 'hoy' ? 'Seguimiento para hoy' : 'Seguimiento esta semana') : nuevo ? 'Lead sin ninguna gestión todavía' : 'Lead abierto sin próximo paso',
      accion: seg.paso || (nuevo ? 'Primer contacto: llamar o pasar a verle' : seg.fecha ? 'Seguimiento' : 'Poner fecha al próximo paso'),
      telefono: lead.telefono || loc?.telefono || null, direccion: lead.direccion || loc?.direccion || null,
      codigo_postal: lead.codigo_postal || loc?.codigo_postal || null, punto: punto(loc), lead_id: lead.id, local_id: loc?.id ?? null,
      cliente_id: null, prioridad: Math.max(loc?.prioridad || 0, lead.estado === 'negociando' ? 3 : lead.estado === 'interesado' ? 2 : 0),
      valor: Number(lead.valor_estimado) || 0, ultimoContacto: seg.ultimoContacto,
    });
  }

  // 3) Locales sin lead ni cliente con próximo paso (o interesados sin fecha)
  for (const l of locales) {
    if (vistos.local.has(l.id) || l.lead_id != null || l.cliente_id != null) continue;
    const e = estadoLocal(l);
    if (!LOCAL_ABIERTO.has(e)) continue;
    const f = l.proxima_accion ? iso(l.proxima_accion) : null;
    let b = cubo(f, h);
    if (b === 'mas') continue;
    if (!b) { if (!['interesado', 'volver'].includes(e)) continue; b = 'sinFecha'; }
    const atraso = f && f < h ? diasEntre(f, h) : 0;
    items.push({
      k: `p${l.id}`, origen: 'local', cubo: b, urgencia: b === 'hoy' ? (e === 'interesado' ? 1 : 3) : b === 'semana' ? 6 : 8, fecha: f, atraso,
      nombre: l.nombre, estado: e, motivo: f ? (atraso ? `Volver: atrasado ${atraso} ${atraso === 1 ? 'día' : 'días'}` : b === 'hoy' ? 'Volver hoy' : 'Volver esta semana') : 'Interesado sin próximo paso',
      accion: l.proxima_accion_nota || (e === 'interesado' ? 'Cerrar: muestra, tarifa o primer pedido' : 'Volver a pasar'),
      telefono: l.telefono || null, direccion: l.direccion || null, codigo_postal: l.codigo_postal || null, punto: punto(l),
      local_id: l.id, lead_id: null, cliente_id: null, prioridad: l.prioridad || 0, ultimoContacto: l.ultima_visita || null,
    });
  }

  const orden = (a, b) => a.urgencia - b.urgencia || (b.atraso || 0) - (a.atraso || 0) || (b.prioridad || 0) - (a.prioridad || 0)
    || String(a.fecha || '9999').localeCompare(String(b.fecha || '9999')) || String(a.nombre).localeCompare(String(b.nombre), 'es');
  const de = (k) => items.filter(i => i.cubo === k).sort(orden);
  const res = { hoy: de('hoy'), semana: de('semana'), sinFecha: de('sinFecha'), nuevos: de('nuevos') };
  res.cuenta = { hoy: res.hoy.length, semana: res.semana.length, sinFecha: res.sinFecha.length, nuevos: res.nuevos.length };
  res.porLocal = {};
  for (const i of items) if (i.local_id != null) res.porLocal[i.local_id] = i;
  return res;
}

// Enlace de WhatsApp para un teléfono español (móvil 6xx/7xx), o null
export function enlaceWhatsApp(tel, texto = '') {
  const t = String(tel || '').replace(/[^\d+]/g, '').replace(/^(\+34|0034)/, '');
  if (!/^[67]\d{8}$/.test(t)) return null;
  return `https://wa.me/34${t}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
}

// Ir en moto/coche (Google Maps): al punto si lo hay; si no, a la dirección
export function enlaceIr(item) {
  const destino = item.punto ? `${item.punto.lat},${item.punto.lng}` : [item.direccion, item.codigo_postal, 'Madrid'].filter(Boolean).join(', ');
  if (!destino) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}&travelmode=driving`;
}

// Ruta en moto por varias paradas (máx. 9 intermedias + destino), en el orden dado
export function rutaMoto(origen, paradas) {
  const p = paradas.filter(x => x.punto).slice(0, 10);
  if (!p.length) return null;
  const c = (x) => `${x.punto.lat},${x.punto.lng}`;
  const dest = p[p.length - 1];
  const medio = p.slice(0, -1).map(c).join('|');
  return `https://www.google.com/maps/dir/?api=1${origen ? `&origin=${origen.lat},${origen.lng}` : ''}&destination=${c(dest)}${medio ? `&waypoints=${encodeURIComponent(medio)}` : ''}&travelmode=driving`;
}
