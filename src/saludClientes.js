// V144: salud de cada cliente (gestión de cuentas, «ARM»): cada cuánto pide, cuánto lleva sin pedir, si compra
// menos que antes y qué toca hacer con él. Lógica pura (sin React ni Supabase): la usan la pantalla de Clientes,
// el Dashboard («Necesita atención») y la campana. Pruebas: node scripts/probar-salud-clientes.mjs
//
// Reglas (todas por cliente, con sus propios pedidos no cancelados; la fecha es la de entrega o, si no hay, la del pedido):
// · «Suele pedir cada N días» = mediana de los últimos 8 huecos entre pedidos (hace falta un mínimo de 3 pedidos).
// · Vigilar  → lleva más de max(1,5 × N, N + 3) días sin pedir, o compra un 40 % menos en 8 semanas que en las 8 anteriores.
// · En riesgo → lleva más de max(2 × N, su hueco más largo reciente + 2, N + 7) días sin pedir.
// · Dormido   → más de max(60, 6 × N) días sin pedir.
// · Con 1 o 2 pedidos no hay frecuencia: se mira el último (21 días vigilar, 30 en riesgo, 90 dormido), salvo que sea
//   nuevo (primer pedido hace menos de 45 días).
// · Un pedido ya programado para después de hoy lo deja «sano» (ya ha pedido).
// · Lo que apunta el comercial manda: un seguimiento con fecha futura pospone el aviso hasta ese día; uno con fecha de
//   hoy o pasada avisa («toca hoy»); cualquier contacto de los últimos 7 días calla el aviso de riesgo.

export const ESTADOS_SALUD = {
  riesgo: { label: 'En riesgo', emoji: '🔴', orden: 0, color: 'bg-red-100 text-red-700 border-red-200' },
  vigilar: { label: 'Vigilar', emoji: '🟠', orden: 1, color: 'bg-amber-100 text-amber-800 border-amber-200' },
  perdido: { label: 'Dormido', emoji: '⚫', orden: 2, color: 'bg-neutral-200 text-neutral-700 border-neutral-300' },
  nuevo: { label: 'Nuevo', emoji: '🆕', orden: 3, color: 'bg-sky-100 text-sky-700 border-sky-200' },
  sin_pedidos: { label: 'Sin pedidos', emoji: '⚪', orden: 4, color: 'bg-violet-100 text-violet-700 border-violet-200' },
  sano: { label: 'Sano', emoji: '🟢', orden: 5, color: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  inactivo: { label: 'Inactivo', emoji: '⏸️', orden: 6, color: 'bg-neutral-100 text-neutral-500 border-neutral-200' },
};

export const ACCION_SUGERIDA = {
  riesgo: 'Llamar hoy y preguntar si ha cambiado algo (calidad, precio, servicio, carta)',
  vigilar: 'Escribirle esta semana para ver si necesita algo',
  perdido: 'Intentar recuperarlo: visita con muestra o una oferta',
  nuevo: 'Llamar para saber qué tal el primer pedido y cerrar el siguiente',
  sin_pedidos: 'Cerrar su primer pedido',
  sano: '',
  inactivo: '',
};

const DIA = 86400000;
const iso = (v) => (typeof v === 'string' ? v.slice(0, 10) : v instanceof Date && !isNaN(v) ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : '');
const ms = (f) => Date.parse(iso(f) + 'T00:00:00Z');
export const diasEntre = (desde, hasta) => Math.round((ms(hasta) - ms(desde)) / DIA);
export const fechaCorta = (f) => { const s = iso(f); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : ''; };
const masDias = (f, n) => new Date(ms(f) + n * DIA).toISOString().slice(0, 10);
const redondea = (x) => Math.round(x * 100) / 100;

export function mediana(nums) {
  const v = (nums || []).filter(n => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const CANCELADOS = new Set(['cancelado', 'anulado']);
export const fechaPedido = (p) => iso(p?.fecha_entrega || p?.fecha || '');

// Pedidos válidos de cada cliente, ya ordenados por fecha
export function pedidosPorCliente(pedidos = []) {
  const m = {};
  for (const p of pedidos) {
    if (!p || p.cliente_id == null || CANCELADOS.has(String(p.estado || '').toLowerCase())) continue;
    const f = fechaPedido(p);
    if (!f) continue;
    (m[p.cliente_id] = m[p.cliente_id] || []).push({ id: p.id, fecha: f, total: Number(p.total) || 0, estado: p.estado, recurrente: p.recurrente_id != null });
  }
  for (const k of Object.keys(m)) m[k].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  return m;
}

// Seguimiento apuntado: lo manda la última actividad (si trae próxima fecha); y el último contacto
export function seguimientoDe(actividades = [], hoy) {
  const ord = [...actividades].filter(a => a && a.fecha).sort((a, b) => (Date.parse(b.fecha) - Date.parse(a.fecha)) || ((b.id || 0) - (a.id || 0)));
  const ultima = ord[0] || null;
  const seguimiento = ultima && ultima.proxima_fecha
    ? { fecha: iso(ultima.proxima_fecha), paso: ultima.proximo_paso || '', vencido: iso(ultima.proxima_fecha) <= iso(hoy), actividad_id: ultima.id }
    : null;
  return { ultimaActividad: ultima, ultimoContacto: ultima ? iso(new Date(Date.parse(ultima.fecha))) : null, seguimiento };
}

// Salud de un cliente
export function saludCliente(cliente, pedidosCli = [], actividadesCli = [], hoy) {
  const h = iso(hoy);
  const pasados = pedidosCli.filter(p => p.fecha <= h);
  const futuros = pedidosCli.filter(p => p.fecha > h);
  const n = pasados.length;
  const primero = n ? pasados[0].fecha : null;
  const ultimo = n ? pasados[n - 1].fecha : null;
  const diasSinPedir = ultimo ? diasEntre(ultimo, h) : null;
  const proximo = futuros.length ? futuros[0].fecha : null;
  // Frecuencia: huecos entre días de pedido distintos (dos pedidos el mismo día cuentan como uno)
  const dias = [...new Set(pasados.map(p => p.fecha))];
  const huecos = [];
  for (let i = 1; i < dias.length; i++) huecos.push(diasEntre(dias[i - 1], dias[i]));
  const recientes = huecos.slice(-8);
  const cada = dias.length >= 3 ? mediana(recientes) : null;
  const huecoMax = recientes.length ? Math.max(...recientes) : null;
  // Importes
  const suma = (desde, hasta) => pasados.filter(p => p.fecha > desde && p.fecha <= hasta).reduce((t, p) => t + p.total, 0);
  const ventas90 = redondea(suma(masDias(h, -90), h));
  const ventas8 = redondea(suma(masDias(h, -56), h));
  const ventas8ant = redondea(suma(masDias(h, -112), masDias(h, -56)));
  const historiaCompleta = primero && primero <= masDias(h, -112);
  const tendencia = historiaCompleta && ventas8ant > 0 ? redondea((ventas8 - ventas8ant) / ventas8ant) : null;
  const ultimos = pasados.slice(-5);
  const ticketMedio = ultimos.length ? redondea(ultimos.reduce((t, p) => t + p.total, 0) / ultimos.length) : 0;

  const base = {
    cliente_id: cliente.id, nombre: cliente.nombre || '', pedidos: n, primero, ultimo, diasSinPedir, proximo,
    cada: cada == null ? null : Math.round(cada * 10) / 10, huecoMax, ventas90, ventas8, ventas8ant, tendencia, ticketMedio,
    recurrente: pedidosCli.some(p => p.recurrente && p.fecha >= masDias(h, -21)),
    limiteVigilar: null, limiteRiesgo: null, limitePerdido: null,
  };
  let estado, motivo;
  const s = (k, t1, t2) => (k === 1 ? t1 : t2);
  if (cliente.activo === false) { estado = 'inactivo'; motivo = 'Marcado como inactivo en su ficha'; }
  else if (!n && proximo) { estado = 'nuevo'; motivo = `Su primer pedido es el ${fechaCorta(proximo)}`; }
  else if (!n) { estado = 'sin_pedidos'; motivo = 'Dado de alta, pero todavía no ha hecho ningún pedido'; }
  else if (proximo) { estado = 'sano'; motivo = `Ya tiene pedido para el ${fechaCorta(proximo)}${cada ? ` · suele pedir cada ${fmtDias(cada)}` : ''}`; }
  else if (cada == null) {
    // 1 o 2 pedidos: sin frecuencia propia
    const nuevo = diasEntre(primero, h) <= 45;
    base.limiteVigilar = 21; base.limiteRiesgo = 30; base.limitePerdido = 90;
    if (diasSinPedir > 90) { estado = 'perdido'; motivo = `${s(n, 'Solo hizo 1 pedido, hace', `Solo hizo ${n} pedidos; el último, hace`)} ${diasSinPedir} días (${fechaCorta(ultimo)})`; }
    else if (diasSinPedir > 30) { estado = 'riesgo'; motivo = `Solo ${s(n, 'ha hecho 1 pedido', `ha hecho ${n} pedidos`)} y lleva ${diasSinPedir} días sin repetir`; }
    else if (nuevo) { estado = 'nuevo'; motivo = `Primer pedido el ${fechaCorta(primero)}${n > 1 ? ` · ya lleva ${n}` : ''}`; }
    else if (diasSinPedir > 21) { estado = 'vigilar'; motivo = `Lleva ${diasSinPedir} días sin pedir (${n} pedidos en total)`; }
    else { estado = 'sano'; motivo = `Último pedido hace ${diasSinPedir} días`; }
  } else {
    const limV = Math.max(cada * 1.5, cada + 3);
    const limR = Math.max(cada * 2, huecoMax + 2, cada + 7);
    const limP = Math.max(60, cada * 6);
    Object.assign(base, { limiteVigilar: Math.round(limV), limiteRiesgo: Math.round(limR), limitePerdido: Math.round(limP) });
    if (diasSinPedir > limP) { estado = 'perdido'; motivo = `Último pedido hace ${diasSinPedir} días (${fechaCorta(ultimo)}); pedía cada ${fmtDias(cada)}`; }
    else if (diasSinPedir > limR) { estado = 'riesgo'; motivo = `Lleva ${diasSinPedir} días sin pedir y suele pedir cada ${fmtDias(cada)}`; }
    else if (diasSinPedir > limV) { estado = 'vigilar'; motivo = `Lleva ${diasSinPedir} días sin pedir (suele pedir cada ${fmtDias(cada)})`; }
    else if (tendencia != null && tendencia <= -0.4 && ventas8ant >= 60) { estado = 'vigilar'; motivo = `Ha pedido un ${Math.round(-tendencia * 100)} % menos en las últimas 8 semanas que en las 8 anteriores`; }
    else { estado = 'sano'; motivo = `Pide cada ${fmtDias(cada)}; el último, hace ${diasSinPedir} ${diasSinPedir === 1 ? 'día' : 'días'}`; }
  }
  // Lo apuntado por el comercial
  const { ultimaActividad, ultimoContacto, seguimiento } = seguimientoDe(actividadesCli, h);
  const contactoReciente = ultimoContacto != null && diasEntre(ultimoContacto, h) <= 7;
  let aviso = false, pospuesto = false, porQue = null;
  if (estado !== 'inactivo') {
    if (seguimiento && seguimiento.vencido) { aviso = true; porQue = 'seguimiento'; }
    else if (seguimiento) pospuesto = ['riesgo', 'vigilar', 'perdido'].includes(estado);
    else if (estado === 'riesgo' && !contactoReciente) { aviso = true; porQue = 'riesgo'; }
  }
  const accion = seguimiento ? (seguimiento.paso || 'Seguimiento apuntado') : ACCION_SUGERIDA[estado];
  const accionFecha = seguimiento ? seguimiento.fecha : (['riesgo'].includes(estado) ? h : null);
  return {
    ...base, estado, motivo, accion, accionFecha, accionApuntada: !!seguimiento, aviso, porQue, pospuesto,
    contactoReciente, ultimoContacto, ultimaActividad, seguimiento,
  };
}

export const fmtDias = (d) => {
  const r = Math.round(Number(d) * 10) / 10;
  const t = Number.isInteger(r) ? String(r) : String(r).replace('.', ',');
  return `${t} ${r === 1 ? 'día' : 'días'}`;
};

// Salud de todos los clientes. Devuelve { lista (por urgencia), porId, resumen, avisos }
export function saludClientes({ clientes = [], pedidos = [], actividades = [], hoy } = {}) {
  const h = iso(hoy || new Date());
  const porCli = pedidosPorCliente(pedidos);
  const actPorCli = {};
  for (const a of actividades || []) if (a && a.cliente_id != null) (actPorCli[a.cliente_id] = actPorCli[a.cliente_id] || []).push(a);
  const lista = (clientes || []).filter(c => c && c.id != null).map(c => saludCliente(c, porCli[c.id] || [], actPorCli[c.id] || [], h));
  lista.sort((a, b) => (Number(b.aviso) - Number(a.aviso))
    || (ESTADOS_SALUD[a.estado].orden - ESTADOS_SALUD[b.estado].orden)
    || (b.ventas90 - a.ventas90) || a.nombre.localeCompare(b.nombre, 'es'));
  const porId = {};
  const resumen = Object.fromEntries(Object.keys(ESTADOS_SALUD).map(k => [k, 0]));
  for (const s of lista) { porId[s.cliente_id] = s; resumen[s.estado]++; }
  const avisos = lista.filter(s => s.aviso);
  return {
    lista, porId, resumen, avisos,
    riesgo: avisos.filter(s => s.porQue === 'riesgo'),
    seguimientos: avisos.filter(s => s.porQue === 'seguimiento'),
    ventasEnRiesgo: redondea(lista.filter(s => s.estado === 'riesgo').reduce((t, s) => t + (s.ventas8ant + s.ventas8), 0) / 4), // €/mes aprox. (16 semanas ≈ 4 meses)
  };
}
