// V107: TESORERÍA — cálculo puro (sin React ni Supabase) para poder probarlo en Node con datos reales.
//  · reconstruirSaldos(): saldo de cada día a partir de los movimientos del BBVA. El extracto trae el saldo tras cada
//    apunte (no siempre en orden dentro del día) y Enable Banking a veces no lo trae: se encadenan los importes desde el
//    último saldo conocido y se avisa si un día no cuadra (= faltan movimientos).
//  · clasificarMovimiento(): cobros de clientes, aportaciones de socios, proveedores, impuestos, comisiones…
//  · resumenMensual(): entradas y salidas por mes y por tipo.
//  · pagosRecurrentes(): cargos que se repiten cada mes (alquiler, luz, software…) para preverlos.
//  · prevision(): saldo previsto día a día con los cobros y pagos esperados; punto más bajo.
//  · diasCobro(): días que tarda en pagar cada cliente (desde la fecha de la factura).

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const dia = (f) => String(f || '').slice(0, 10);
export const sumarDias = (iso, n) => { const d = new Date(`${dia(iso)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const diasEntre = (a, b) => Math.round((Date.parse(`${dia(a)}T12:00:00Z`) - Date.parse(`${dia(b)}T12:00:00Z`)) / 86400000);
const sumarMes = (iso, n = 1) => { const d = new Date(`${dia(iso)}T12:00:00Z`); const dd = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(dd, fin)); return d.toISOString().slice(0, 10); };
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// V137: fechas e importes de los avisos en formato español (como el resto del ERP)
const fd = (iso) => { const d = dia(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : ''; };
const fe = (n) => `${(Number(n) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

// ---------- saldos ----------
// Saldo al final de un día con varios apuntes: el del apunte que no es «anterior» de ningún otro del mismo día
function saldoFinalDelDia(movs) {
  const conSaldo = movs.filter(m => m.saldo !== null && m.saldo !== undefined && m.saldo !== '');
  if (!conSaldo.length) return null;
  const finales = conSaldo.filter(m => !conSaldo.some(n => n !== m && Math.abs(r2(Number(n.saldo) - Number(n.importe)) - r2(m.saldo)) < 0.011));
  return r2((finales[0] || conSaldo[0]).saldo);
}

/**
 * movs: [{ fecha, importe, saldo? }] (cualquier orden). Devuelve { diario: [{ fecha, saldo, entradas, salidas, estimado }],
 * saldoHoy, fechaUltimo, avisos: [{ fecha, esperado, banco, diferencia }] }.
 */
export function reconstruirSaldos(movs, hasta = null) {
  const porDia = new Map();
  for (const m of movs || []) { const f = dia(m.fecha); if (!f) continue; if (!porDia.has(f)) porDia.set(f, []); porDia.get(f).push(m); }
  const dias = [...porDia.keys()].sort();
  if (!dias.length) return { diario: [], saldoHoy: null, fechaUltimo: null, avisos: [] };
  const diario = [];
  const avisos = [];
  let saldo = null;
  // Saldo al empezar: el final del primer día con saldo, menos lo de los días anteriores y lo de ese día
  for (const f of dias) {
    const ms = porDia.get(f);
    const neto = r2(ms.reduce((t, m) => t + Number(m.importe || 0), 0));
    const entradas = r2(ms.filter(m => Number(m.importe) > 0).reduce((t, m) => t + Number(m.importe), 0));
    const salidas = r2(ms.filter(m => Number(m.importe) < 0).reduce((t, m) => t - Number(m.importe), 0));
    const banco = saldoFinalDelDia(ms);
    if (saldo === null) {
      if (banco === null) { diario.push({ fecha: f, saldo: null, entradas, salidas, estimado: true, neto }); continue; }
      // rellenar hacia atrás los días sin saldo del principio
      let s = r2(banco - neto);
      for (let i = diario.length - 1; i >= 0; i--) { diario[i].saldo = s; s = r2(s - diario[i].neto); }
      saldo = banco;
      diario.push({ fecha: f, saldo, entradas, salidas, estimado: false, neto });
      continue;
    }
    const esperado = r2(saldo + neto);
    if (banco !== null && Math.abs(banco - esperado) > 0.011) avisos.push({ fecha: f, esperado, banco, diferencia: r2(banco - esperado) });
    saldo = banco !== null ? banco : esperado;
    diario.push({ fecha: f, saldo, entradas, salidas, estimado: banco === null, neto });
  }
  // rellenar días sin movimientos hasta «hasta» (para la gráfica)
  const completo = [];
  const fin = hasta && hasta > dias[dias.length - 1] ? hasta : dias[dias.length - 1];
  let i = 0, ultimo = null;
  for (let f = dias[0]; f <= fin; f = sumarDias(f, 1)) {
    if (diario[i] && diario[i].fecha === f) { ultimo = diario[i]; completo.push(diario[i]); i++; }
    else completo.push({ fecha: f, saldo: ultimo ? ultimo.saldo : null, entradas: 0, salidas: 0, estimado: ultimo ? ultimo.estimado : true, neto: 0 });
  }
  const ult = diario[diario.length - 1];
  return { diario: completo, saldoHoy: ult.saldo, fechaUltimo: ult.fecha, saldoEstimado: ult.estimado, avisos };
}

// ---------- clasificación ----------
export const TIPOS_MOVIMIENTO = {
  cobro: { label: 'Cobros de clientes', signo: 1, color: '#16a34a' },
  stripe: { label: 'Transferencias de Stripe', signo: 1, color: '#635BFF' },
  socios: { label: 'Aportaciones de socios', signo: 1, color: '#0ea5e9' },
  otros_ingresos: { label: 'Otros ingresos', signo: 1, color: '#84cc16' },
  proveedores: { label: 'Proveedores y gastos', signo: -1, color: '#f97316' },
  suministros: { label: 'Luz, agua, teléfono y software', signo: -1, color: '#eab308' },
  impuestos: { label: 'Impuestos y Seguridad Social', signo: -1, color: '#dc2626' },
  comisiones: { label: 'Comisiones del banco', signo: -1, color: '#a3a3a3' },
  socios_salida: { label: 'Pagos a socios', signo: -1, color: '#0284c7' },
  tarjeta_entrada: { label: 'Dinero pasado desde la tarjeta de crédito', signo: 1, color: '#c084fc' },
  tarjeta_salida: { label: 'Pagos de la tarjeta de crédito', signo: -1, color: '#9333ea' },
  otros_gastos: { label: 'Otros pagos', signo: -1, color: '#78716c' },
};
// V137: traspasos entre la cuenta y la tarjeta de crédito. Enable Banking no trae el número de la tarjeta
// («TRASPASO // TRASPASO A CUENTA // 0182NNNN NNN»); el extracto sí («TRASPASO ************NNNN 0182NNNN NNN»).
export const esTarjetaTexto = (t) => /traspaso desde tarj|abo por traspaso|deuda vencida de tarjeta|adeudo mensual de tarjeta|recibo tarjeta credito|^traspaso\b|traspaso a cuenta|traspaso \d{4}/.test(t);
/** m: movimiento; socios: lista de textos (apellidos/nombres) que identifican a los socios en el banco */
export function clasificarMovimiento(m, socios = []) {
  const t = norm(`${m.concepto || ''} ${m.contraparte || ''}`);
  const imp = Number(m.importe) || 0;
  const esSocio = socios.some(s => s && t.includes(norm(s)));
  if (/traspaso desde tarj|abo por traspaso/.test(t)) return 'tarjeta_entrada';
  if (!esSocio && esTarjetaTexto(t)) return imp >= 0 ? 'tarjeta_entrada' : 'tarjeta_salida'; // V137
  if (imp >= 0) {
    if (/stripe/.test(t)) return 'stripe';
    if (['ya_cobrada', 'cobrado', 'conciliado', 'sugerido'].includes(m.estado) || (Array.isArray(m.factura_ids) && m.factura_ids.length)) return 'cobro';
    if (esSocio || /aportacion|ap socio/.test(t)) return 'socios';
    if (/remesa de comercios|tpv|liquidacion remesa/.test(t)) return 'cobro';
    return 'otros_ingresos';
  }
  if (/aeat|agencia tributaria|hacienda|tgss|seg social|seguridad social|impuesto|tributos nrc|modelo \d{3}/.test(t)) return 'impuestos';
  if (/comision|mantenimiento|retencion promocion|cuota tarjeta/.test(t)) return 'comisiones';
  if (esSocio) return 'socios_salida';
  if (/iberdrola|curenergia|endesa|naturgy|canal de isabel|agua|movistar|vodafone|orange|digi|google|microsoft|anthropic|claude|adobe|apple|openai|shopify|wix|holded|stripe/.test(t)) return 'suministros';
  return 'proveedores';
}

export function resumenMensual(movs, socios = []) {
  const out = {};
  for (const m of movs || []) {
    const mes = dia(m.fecha).slice(0, 7);
    if (!mes) continue;
    const tipo = clasificarMovimiento(m, socios);
    out[mes] = out[mes] || { mes, entradas: 0, salidas: 0, porTipo: {} };
    const imp = Number(m.importe) || 0;
    if (imp >= 0) out[mes].entradas = r2(out[mes].entradas + imp); else out[mes].salidas = r2(out[mes].salidas - imp);
    out[mes].porTipo[tipo] = r2((out[mes].porTipo[tipo] || 0) + Math.abs(imp));
  }
  return Object.values(out).sort((a, b) => a.mes.localeCompare(b.mes));
}

// ---------- pagos que se repiten cada mes ----------
const claveCargo = (m) => {
  const base = norm(m.contraparte) || norm(String(m.concepto || '').replace(/^(adeudo a su cargo|adeudo de|transferencias|recibo|compra tarjeta)\s*[|/]*/i, ''));
  return base.split(' ').filter(w => w.length > 2 && !/^\d+$/.test(w)).slice(0, 2).join(' ');
};
/**
 * Pagos que se repiten: mismo destinatario en al menos 2 meses de los últimos 4, el último hace menos de 2 meses y
 * el total de cada mes parecido (±40 %; p. ej. el alquiler en varios pagos). Devuelve [{ clave, concepto, importe
 * (negativo, media de los 2 últimos meses), ultima, meses, tipo }]. No incluye socios, impuestos ni la tarjeta.
 */
export function pagosRecurrentes(movs, hoy, socios = []) {
  const desde = sumarMes(hoy, -4);
  const grupos = new Map();
  for (const m of movs || []) {
    if (!(Number(m.importe) < 0) || dia(m.fecha) < desde) continue;
    const tipo = clasificarMovimiento(m, socios);
    if (['socios_salida', 'impuestos', 'tarjeta_salida', 'comisiones'].includes(tipo)) continue;
    const k = claveCargo(m);
    if (!k) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(m);
  }
  const out = [];
  for (const [clave, ms] of grupos) {
    const porMes = {};
    ms.forEach(m => { const mes = dia(m.fecha).slice(0, 7); porMes[mes] = r2((porMes[mes] || 0) + Math.abs(Number(m.importe))); });
    const meses = Object.keys(porMes).sort();
    if (meses.length < 2) continue;
    const ultima = ms.map(m => dia(m.fecha)).sort().pop();
    if (diasEntre(hoy, ultima) > 62) continue; // ya no se paga
    const totales = meses.map(k => porMes[k]);
    const med = totales.slice().sort((a, b) => a - b)[Math.floor(totales.length / 2)];
    if (totales.some(x => Math.abs(x - med) > med * 0.4)) continue; // importes muy distintos: no es un pago fijo
    const dos = totales.slice(-2);
    const ult = ms.slice().sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha))).pop();
    out.push({ clave, concepto: ult.contraparte || ult.concepto, importe: -r2(dos.reduce((t, x) => t + x, 0) / dos.length), ultima, meses: meses.length, tipo: clasificarMovimiento(ult, socios) });
  }
  return out.sort((a, b) => a.importe - b.importe);
}

// ---------- previsión ----------
/**
 * saldoHoy, hoy, dias (horizonte), eventos: [{ fecha, importe (+ cobro / − pago), concepto, tipo, dudoso? }].
 * Los eventos con fecha pasada se mueven a «hoy + atraso» (las facturas vencidas: cuando se cobren).
 * recurrentes: de pagosRecurrentes() → se repiten cada mes en el horizonte desde su último cargo.
 * Devuelve { serie: [{ fecha, saldo, cobros, pagos }], minimo, fechaMinimo, final, eventos (ordenados con saldo después) }.
 */
export function prevision({ saldoHoy, hoy, dias = 90, eventos = [], recurrentes = [], atrasoVencidas = 7 }) {
  const fin = sumarDias(hoy, dias);
  const todos = [];
  for (const e of eventos) {
    let f = dia(e.fecha) || hoy;
    if (f < hoy) f = sumarDias(hoy, e.importe > 0 ? atrasoVencidas : 0);
    if (f > fin) continue;
    todos.push({ ...e, fecha: f, importe: r2(e.importe) });
  }
  for (const r of recurrentes) {
    let f = sumarMes(r.ultima, 1);
    while (f <= hoy) f = sumarMes(f, 1);
    while (f <= fin) { todos.push({ fecha: f, importe: r.importe, concepto: r.concepto, tipo: 'recurrente' }); f = sumarMes(f, 1); }
  }
  todos.sort((a, b) => a.fecha.localeCompare(b.fecha) || b.importe - a.importe);
  const serie = [];
  let saldo = r2(saldoHoy || 0), j = 0, minimo = saldo, fechaMinimo = hoy;
  for (let f = hoy; f <= fin; f = sumarDias(f, 1)) {
    let cobros = 0, pagos = 0;
    while (j < todos.length && todos[j].fecha === f) {
      const e = todos[j];
      if (e.importe >= 0) cobros = r2(cobros + e.importe); else pagos = r2(pagos - e.importe);
      saldo = r2(saldo + e.importe);
      e.saldoDespues = saldo;
      j++;
    }
    if (saldo < minimo) { minimo = saldo; fechaMinimo = f; }
    serie.push({ fecha: f, saldo, cobros, pagos });
  }
  return { serie, minimo, fechaMinimo, final: saldo, eventos: todos };
}
export const saldoEn = (prev, n) => prev.serie[Math.min(n, prev.serie.length - 1)]?.saldo ?? null;

// ---------- días de cobro por cliente ----------
export function diasCobro(facturas) {
  const out = {};
  for (const f of facturas || []) {
    if (f.estado !== 'pagada' || !f.fecha_cobro || !f.fecha || f.tipo === 'anulada' || /^R-/.test(String(f.id))) continue;
    const d = diasEntre(f.fecha_cobro, f.fecha);
    if (d < 0) continue;
    const c = out[f.cliente_id] = out[f.cliente_id] || { cliente_id: f.cliente_id, n: 0, suma: 0, total: 0 };
    c.n++; c.suma += d; c.total = r2(c.total + Number(f.total || 0));
  }
  return Object.values(out).map(c => ({ ...c, media: Math.round(c.suma / c.n) })).sort((a, b) => b.media - a.media);
}

// ==================== V108: CONTABILIZAR LOS MOVIMIENTOS DEL BANCO ====================
// Cada movimiento del BBVA tiene que estar en la 572 una sola vez:
//  · cobro de factura (conciliado / ya_cobrada)          → ya tiene su asiento COB-<factura>
//  · pago de un gasto registrado (forma de pago banco)  → ya tiene su asiento GAS-<gasto>
//  · aportación de socio registrada                     → asiento APO-<aportación> (572 / 551)
//  · transferencia de Stripe                             → asiento STR-… (572 / 5721)
//  · asiento hecho desde aquí                            → BAN-<movimiento> (y BAN-<movimiento>-D si se ajustó una diferencia)
//  · cargo y «anulación de adeudo» del mismo importe     → se compensan, no hace falta asiento
// El resto se propone con su contrapartida (editable) para contabilizarlo con un clic.
// V137: + abonos de proveedor (gastos en negativo), reglas recordadas, pagos de deudas con Hacienda, duplicados (BAN- y además
// su gasto, cobro o aportación), apuntes de la 572 sin movimiento en el banco, cuadre exacto BBVA ↔ 572, pagos sin factura
// y conciliación mes a mes.
export const CONTRAPARTIDAS_BANCO = {
  '5201': 'Tarjeta de crédito (deuda con el banco)',
  '551': 'Cuenta corriente con socios',
  '570': 'Caja (efectivo ingresado o sacado del banco)',
  '626': 'Comisiones y servicios bancarios',
  '769': 'Otros ingresos financieros (cashback, intereses)',
  '4750': 'Pago de IVA (modelo 303)',
  '4751': 'Pago de retenciones (modelos 111 / 115)',
  '4752': 'Pago del Impuesto sobre Sociedades (200 / 202)',
  '476': 'Seguridad Social',
  '631': 'Otros tributos (IAE, tasas…)',
  '473': 'Retenciones que nos han practicado',
  '628': 'Suministros (devolución o pago sin factura)',
  '629': 'Otros servicios (pago sin factura)',
  '701': 'Venta sin factura (ticket) con IVA 4 %',
  '759': 'Ingresos por servicios diversos',
  '430': 'Clientes (cobro a cuenta)',
  '400': 'Proveedores (pago a cuenta de una factura que falta)',
  '260': 'Fianzas entregadas (alquiler)',
  '555': 'Partidas pendientes de aplicación (no sé qué es)',
};
// V137: grupos del desplegable de contrapartidas
export const GRUPOS_CONTRAPARTIDA = [
  ['Tarjeta, socios y caja', ['5201', '551', '570']],
  ['Hacienda y Seguridad Social', ['4750', '4751', '4752', '476', '631', '473']],
  ['Banco', ['626', '769']],
  ['Gastos sin factura (IVA no deducible)', ['628', '629']],
  ['Ingresos', ['701', '759']],
  ['Clientes, proveedores y otros', ['430', '400', '260', '555']],
];
const SOCIO_DE_TEXTO = [['socio_peri', /domecq|pedro/], ['socio_guzman', /greus|guzman/], ['socio_nico', /bustamante|nicolas|nico\b/]];
export const socioDeMovimiento = (m) => { const t = norm(`${m.concepto || ''} ${m.contraparte || ''}`); return (SOCIO_DE_TEXTO.find(([, re]) => re.test(t)) || [null])[0]; };
const esTpvTexto = (t) => /remesa de comercios|liquidacion remesa|tpv/.test(t);

/** Contrapartida que se propone para un movimiento sin asiento: { cuenta, nota, faltaGasto? } */
export function contrapartidaSugerida(m, tipo) {
  const t = norm(`${m.concepto || ''} ${m.contraparte || ''}`);
  const imp = Number(m.importe) || 0;
  if (tipo === 'tarjeta_entrada' || tipo === 'tarjeta_salida') return { cuenta: '5201', nota: imp > 0 ? 'Dinero pasado de la tarjeta de crédito a la cuenta' : 'Pago o traspaso a la tarjeta de crédito' };
  if (tipo === 'socios' || tipo === 'socios_salida') return { cuenta: '551', nota: imp > 0 ? 'Aportación de socio sin apuntar' : 'Pago / reembolso a socio' };
  if (tipo === 'stripe') return { cuenta: '5721', nota: 'Transferencia de Stripe' };
  // V137: la fianza no es ni gasto ni ingreso: se entrega (260 al debe) y se recupera (260 al haber)
  if (/fianza/.test(t)) return { cuenta: '260', nota: imp > 0 ? 'Devolución de la fianza: no es un ingreso, salda la fianza entregada' : 'Fianza entregada: se recupera al acabar el contrato' };
  if (/retencion promocion|retencion/.test(t) && imp < 0) return { cuenta: '473', nota: 'Retención sobre la bonificación (se descuenta en el Impuesto sobre Sociedades)' };
  if (/cashback|bonif|promocion comercial/.test(t)) return { cuenta: '769', nota: 'Bonificación del banco' };
  if (imp > 0 && /retrocesion|devolucion comision|abono comision/.test(t)) return { cuenta: '626', nota: 'Devolución de una comisión del banco' }; // V137
  if (tipo === 'comisiones') return { cuenta: '626', nota: 'Comisión bancaria (el extracto sirve de justificante)' };
  if (tipo === 'impuestos') {
    if (/seg social|tgss|seguridad social/.test(t)) return { cuenta: '476', nota: 'Seguridad Social' };
    if (/modelo 1(11|15)|mod 1(11|15)/.test(t)) return { cuenta: '4751', nota: 'Pago de retenciones (111 / 115)' };
    if (/modelo 20[02]|mod 20[02]|sociedades/.test(t)) return { cuenta: '4752', nota: 'Pago del Impuesto sobre Sociedades' };
    return { cuenta: '4750', nota: 'Pago a Hacienda: elige el modelo (303 IVA → 4750, 111/115 → 4751, Sociedades → 4752)' };
  }
  if (imp > 0 && esTpvTexto(t)) return { cuenta: '701', nota: 'Venta con tarjeta sin factura (ticket): base + IVA 4 %' };
  if (imp > 0 && /ingreso en efectivo|ingreso efectivo|deposito en efectivo/.test(t)) return { cuenta: '570', nota: 'Efectivo de la caja ingresado en el banco' }; // V137
  if (imp > 0 && /intereses/.test(t)) return { cuenta: '769', nota: 'Intereses a favor' }; // V137
  // V137: devolución de un proveedor («ABONO A26150»): lo correcto es registrar su factura de abono (gasto en negativo)
  if (imp > 0 && /devoluc|\babono [a-z]{0,4}\d|rectificativa/.test(t)) return { cuenta: '628', nota: 'Devolución de un proveedor: si tienes su factura de abono, regístrala como gasto en negativo (corrige el IVA)', faltaGasto: !!m.contraparte };
  if (imp > 0) return { cuenta: '759', nota: 'Otro ingreso (si es el cobro de una factura, concílialo en Banco y cobros)' };
  const falta = 'Falta el gasto: regístralo con su factura (o contabilízalo sin factura: el IVA no se deduce)';
  if (tipo === 'suministros') return { cuenta: '628', nota: falta, faltaGasto: true };
  return { cuenta: '629', nota: falta, faltaGasto: true };
}

/** Líneas del asiento BAN-<id> (572 contra la contrapartida; la venta sin factura separa el IVA del 4 %) */
export function lineasAsientoBanco(m, cuenta, nombreCuenta = '') {
  const imp = r2(Math.abs(Number(m.importe) || 0));
  const entra = Number(m.importe) > 0;
  const banco = { cuenta: '572', concepto: 'Bancos c/c vista, euros', debe: entra ? imp : 0, haber: entra ? 0 : imp };
  if (cuenta === '701' && entra) {
    const base = r2(imp / 1.04);
    return [banco, { cuenta: '701', concepto: 'Ventas de productos terminados (ticket)', debe: 0, haber: base }, { cuenta: '477', concepto: 'H.P. IVA repercutido (4%)', debe: 0, haber: r2(imp - base) }];
  }
  return [banco, { cuenta, concepto: nombreCuenta || CONTRAPARTIDAS_BANCO[cuenta] || cuenta, debe: entra ? 0 : imp, haber: entra ? imp : 0 }];
}

// ---------- V137: reglas recordadas ----------
/** Regla que se aplica a un movimiento: [{ id, texto, cuenta, signo: 1 | -1 | 0 }] → la primera cuyas palabras salen todas en el movimiento */
export function reglaDeMovimiento(m, reglas = []) {
  const t = norm(`${m.concepto || ''} ${m.contraparte || ''}`);
  const s = Math.sign(Number(m.importe) || 0);
  const encaja = (texto) => { const ws = norm(texto).split(' ').filter(Boolean); return ws.join('').length >= 3 && ws.every(w => t.includes(w)); };
  return (reglas || []).find(r => r && r.cuenta && encaja(r.texto) && (!r.signo || Number(r.signo) === s)) || null;
}
const GENERICOS_BBVA = /^(adeudo a su cargo|pago de adeudo directo sepa|transferencias?|transferencia (recibida|realizada)|otros|recibo|compra tarjeta|adeudo de|abono por transferencia a su favor recibida en euros)$/;
/** Texto que se propone para una regla nueva: el ordenante o las palabras que identifican el movimiento */
export function textoReglaSugerido(m) {
  const palabras = (txt) => [...new Set(norm(txt).split(' ').filter(w => w.length > 2 && !/\d{3,}/.test(w) && !/^(slu|sll|scp|del|las|los|por|and|the|para|con)$/.test(w)))].slice(0, 2).join(' ');
  if (m.contraparte && palabras(m.contraparte)) return palabras(m.contraparte);
  const partes = String(m.concepto || '').split(/\/\/|\|/).map(x => norm(x)).filter(Boolean);
  const utiles = partes.filter(p => !GENERICOS_BBVA.test(p));
  for (const p of [...utiles].reverse()) { const w = palabras(p); if (w) return w; }
  return palabras(partes[0] || '');
}

// ---------- V137: deudas con Hacienda apuntadas (para reconocer su pago en el banco) ----------
/**
 * Liquidaciones del 303 (asiento LIQ-303-… → 4750 al haber), Impuesto sobre Sociedades (IS-… → 4752) y retenciones de
 * las facturas de gasto por trimestre (4751: las del alquiler, cuenta 621, van al 115; el resto al 111).
 * Devuelve [{ cuenta, importe, desde, etiqueta }]: el pago se espera desde «desde» (fin del trimestre o fecha del asiento).
 */
export function deudasHacienda(asientos = [], lineas = []) {
  const porAsiento = new Map();
  for (const l of lineas) { if (!porAsiento.has(l.asiento_id)) porAsiento.set(l.asiento_id, []); porAsiento.get(l.asiento_id).push(l); }
  const out = [];
  const ret = {};
  for (const a of asientos) {
    const ref = String(a.referencia || '');
    const f = dia(a.fecha);
    if (!f || /^BAN-/.test(ref)) continue;
    const ls = porAsiento.get(a.id) || [];
    const haber = (c) => r2(ls.filter(l => String(l.cuenta) === c).reduce((t, l) => t + r2(l.haber) - r2(l.debe), 0));
    if (/^LIQ-303-/.test(ref) && haber('4750') > 0) out.push({ cuenta: '4750', importe: haber('4750'), desde: f, etiqueta: `modelo 303 (IVA) ${ref.slice(8)}` });
    if (/^IS-/.test(ref) && haber('4752') > 0) out.push({ cuenta: '4752', importe: haber('4752'), desde: f, etiqueta: `Impuesto sobre Sociedades ${ref.slice(3)}` });
    const r = haber('4751');
    if (r > 0 && /^GAS-/.test(ref)) {
      const q = Math.floor((Number(f.slice(5, 7)) - 1) / 3) + 1;
      const modelo = ls.some(l => String(l.cuenta).startsWith('621')) ? '115' : '111';
      const k = `${modelo}|${f.slice(0, 4)}|${q}`;
      ret[k] = r2((ret[k] || 0) + r);
    }
  }
  const porTrimestre = {};
  for (const [k, imp] of Object.entries(ret)) {
    const [modelo, y, q] = k.split('|');
    const finQ = new Date(Date.UTC(Number(y), Number(q) * 3, 0)).toISOString().slice(0, 10);
    out.push({ cuenta: '4751', importe: imp, desde: finQ, etiqueta: `modelo ${modelo} (${modelo === '115' ? 'retenciones del alquiler' : 'retenciones de profesionales'}) del ${q}T ${y}` });
    (porTrimestre[`${y}|${q}`] = porTrimestre[`${y}|${q}`] || []).push({ modelo, imp, finQ });
  }
  // 111 y 115 del mismo trimestre pagados en un solo cargo
  for (const [k, xs] of Object.entries(porTrimestre)) {
    if (xs.length < 2) continue;
    const [y, q] = k.split('|');
    out.push({ cuenta: '4751', importe: r2(xs.reduce((t, x) => t + x.imp, 0)), desde: xs[0].finQ, etiqueta: `modelo 111 + 115 (retenciones) del ${q}T ${y}` });
  }
  return out;
}

// V137: por qué un apunte de la 572 no tiene movimiento en el banco (desglose del cuadre)
export const MOTIVOS_APUNTE = {
  gasto_borrado: 'Asientos de gastos que ya no existen',
  gasto_descuadrado: 'Asientos que no cuadran con su gasto',
  cobro_sin_ingreso: 'Cobros que no han entrado en el BBVA',
  duplicado: 'Contabilizados dos veces (con su gasto, cobro o aportación)',
  gasto_no_en_banco: 'Gastos «pagados por banco» que no salen en el BBVA',
  en_camino: 'Pagos de los últimos días que aún no han llegado al banco',
  ban_huerfano: 'Asientos de movimientos del banco que ya no existen',
  aportacion_sin_ingreso: 'Aportaciones que no salen en el BBVA',
  reembolso_sin_salida: 'Reembolsos a socios que no salen en el BBVA', // V144
  ignorado: 'Avisos descartados',
  otros: 'Otros apuntes sin movimiento en el banco',
};
// V137: concepto para la pantalla: el ordenante o las partes del concepto del BBVA que no son genéricas
// («ADEUDO A SU CARGO // PAGO DE ADEUDO DIRECTO SEPA // N ****NNNN FINETWORK» → «FINETWORK»)
const GENERICOS_PANTALLA = /^(traspaso|otros|transferencias?|transferencia (recibida|realizada)|pago de adeudo directo sepa|adeudo a su cargo|abono por transferencia a su favor recibida en euros|recibo tarjeta credito)$/;
// El BBVA repite el nombre del acreedor («AMAZON PAYMENTS EUROPE S.C.A. AMAZON PAYMENTS EUROPE S.C.A N ****NNNN AMAZON…»): se deja una vez
const sinRepetir = (txt) => {
  const ws = txt.split(' ');
  for (let k = 1; k < ws.length; k++) {
    const n = Math.min(3, k);
    const ini = norm(ws.slice(0, n).join(' '));
    if (ini && k + n <= ws.length && norm(ws.slice(k, k + n).join(' ')) === ini) return ws.slice(0, k).join(' ');
  }
  return txt;
};
const partesConcepto = (m) => {
  const partes = String(m.concepto || '').split(/\s*(?:\/\/|\|)\s*/)
    .map(x => sinRepetir(x.replace(/\*{4,}\d*/g, ' ').replace(/(^|\s)N(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim())).filter(Boolean);
  const utiles = partes.filter(p => !GENERICOS_PANTALLA.test(norm(p)));
  return utiles.length ? utiles : partes;
};
export function conceptoLegible(m) {
  if (m.contraparte && String(m.contraparte).trim()) return String(m.contraparte).replace(/\s+/g, ' ').trim();
  return partesConcepto(m).join(' · ') || String(m.concepto || '').trim();
}
/** V137: lo que dice el concepto además del ordenante («Cuota alquiler local Junio…»); vacío si no hay ordenante */
export function detalleConcepto(m) {
  const cp = String(m.contraparte || '').replace(/\s+/g, ' ').trim();
  if (!cp) return '';
  return partesConcepto(m).map(p => (p.toLowerCase().startsWith(cp.toLowerCase()) ? p.slice(cp.length).trim() : p)).filter(p => p && norm(p) !== norm(cp)).join(' · ');
}

// Cuentas de gasto que no necesitan factura (el extracto o el recibo oficial sirven de justificante)
const SIN_FACTURA_OK = ['626', '630', '6300', '631', '662', '669', '678'];
const cercaDe = (m) => (a, b) => Math.abs(diasEntre(a.fecha, m.fecha)) - Math.abs(diasEntre(b.fecha, m.fecha));

/**
 * movs: movimientos_banco · gastos · aportaciones: aportaciones_socios · asientos: asientos_contables · lineas: asiento_lineas
 * reglas (V137): [{ id, texto, cuenta, signo }] · ignorar (V137): claves de avisos descartados ('dup-<movimiento>', 'apunte-<asiento>')
 * Devuelve { filas: [{ mov, tipo, estado, detalle, asientos, neto572, gasto?, gastos?, aportacion?, facturas?, cuenta?, nota?,
 *            faltaGasto?, regla?, socio?, ban?, cuentas?, duplicado? }], pendientes, aportacionesSinAsiento, gastosSinMovimiento,
 *            revisar, enCamino, sinFactura, cuadre, regularizacion: { fecha, saldoBanco, saldoContable, diferencia } | null, inicio, fin }
 */
export function planContabilizarBanco({ movs = [], gastos = [], aportaciones = [], reembolsos = [], asientos = [], lineas = [], socios = [], reglas = [], ignorar = [] }) {
  const ordenados = [...movs].sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha)) || (a.id || 0) - (b.id || 0));
  const inicio = ordenados.length ? dia(ordenados[0].fecha) : null;
  const fin = ordenados.length ? dia(ordenados[ordenados.length - 1].fecha) : null;
  const refs = new Set(asientos.map(a => String(a.referencia || '')));
  const asientoPorId = new Map(asientos.map(a => [a.id, a]));
  const porRef = new Map();
  for (const a of asientos) { const k = String(a.referencia || ''); if (!porRef.has(k)) porRef.set(k, []); porRef.get(k).push(a); }
  const deRef = (ref) => porRef.get(ref) || [];
  const lineasDe = new Map();
  for (const l of lineas) { if (!lineasDe.has(l.asiento_id)) lineasDe.set(l.asiento_id, []); lineasDe.get(l.asiento_id).push(l); }
  const neto572 = (a) => r2((lineasDe.get(a.id) || []).filter(l => String(l.cuenta) === '572').reduce((t, l) => t + r2(l.debe) - r2(l.haber), 0));
  const ignora = new Set(ignorar || []);
  // Aportaciones por transferencia: se casan con el ingreso del socio (mismo importe, ±6 días)
  const aportBanco = aportaciones.filter(a => !/efectivo|caja|metalico/i.test(String(a.metodo || '')));
  const aportUsadas = new Set();
  // V144: reembolsos a socios con su asiento REE- (551 al debe contra el banco): se casan con el pago al socio (mismo importe, ±6 días)
  const reembBanco = reembolsos.filter(r => !/efectivo|caja|metalico/i.test(String(r.metodo || '')) && refs.has(`REE-${r.id}`) && r2(r.importe) > 0);
  const reembUsados = new Set();
  const aliasSocio = (k) => ({ socio_nico: 'Nico', socio_peri: 'Peri', socio_guzman: 'Guzmán' }[k] || String(k || '').replace('socio_', ''));
  const reembolsoDe = (m, conPista) => {
    const socioM = socioDeMovimiento(m);
    if (conPista && !socioM && clasificarMovimiento(m, socios) !== 'socios_salida') return null;
    return reembBanco.filter(x => !reembUsados.has(x.id) && Math.abs(r2(x.importe) + r2(m.importe)) < 0.011 && Math.abs(diasEntre(x.fecha, m.fecha)) <= 6 && (!socioM || x.socio_clave === socioM))
      .sort((a, b) => Math.abs(diasEntre(a.fecha, m.fecha)) - Math.abs(diasEntre(b.fecha, m.fecha)))[0] || null;
  };
  const filaReembolso = (fila, r) => { reembUsados.add(r.id); casados.add(`REE-${r.id}`); return { ...fila, estado: 'reembolso', reembolso: r, asientos: deRef(`REE-${r.id}`), detalle: `Reembolso a ${aliasSocio(r.socio_clave)} (asiento ${deRef(`REE-${r.id}`).map(a => a.numero).filter(Boolean).join(', ') || `REE-${r.id}`})` }; };
  const gastoUsado = new Set();
  const porBanco = (g) => ['banco', 'transferencia'].includes(g.forma_pago || 'banco');
  const gastosBanco = gastos.filter(g => porBanco(g) && r2(g.importe) > 0);
  const abonosBanco = gastos.filter(g => porBanco(g) && r2(g.importe) < 0); // V137: facturas de abono de proveedores
  // Ingresos de Stripe ya contabilizados (asientos STR-…: debe en la 572)
  const strLineas = lineas.filter(l => String(l.cuenta) === '572' && r2(l.debe) > 0 && /^STR-/.test(String(asientoPorId.get(l.asiento_id)?.referencia || '')))
    .map(l => ({ importe: r2(l.debe), fecha: dia(asientoPorId.get(l.asiento_id)?.fecha), asiento: asientoPorId.get(l.asiento_id), usado: false }));
  const deudas = deudasHacienda(asientos, lineas); // V137
  const filas = [];
  const anulaciones = ordenados.filter(m => Number(m.importe) > 0 && /anulacion adeudo/.test(norm(m.concepto)));
  const compensados = new Set();
  const casados = new Set(); // referencias de asientos que corresponden a un movimiento del banco (para el saldo inicial)
  for (const a of anulaciones) {
    const cargo = ordenados.find(m => Number(m.importe) < 0 && !compensados.has(m.id) && Math.abs(r2(m.importe) + r2(a.importe)) < 0.011 && Math.abs(diasEntre(m.fecha, a.fecha)) <= 15);
    if (cargo) { compensados.add(cargo.id); compensados.add(a.id); }
  }
  for (const m of ordenados) {
    const tipo = clasificarMovimiento(m, socios);
    const imp = r2(m.importe);
    const ajuste = deRef(`BAN-${m.id}-D`); // V137: diferencia de importe ya contabilizada (cobro por más o por menos)
    const fila = { mov: m, tipo };
    const ban = deRef(`BAN-${m.id}`);
    if (ban.length) {
      const cuentas = [...new Set(ban.flatMap(a => (lineasDe.get(a.id) || []).map(l => String(l.cuenta))).filter(c => c !== '572'))];
      const f = { ...fila, estado: 'asiento', ban: true, cuentas, asientos: [...ban, ...ajuste], detalle: `Asiento ${ban.map(a => a.numero).filter(Boolean).join(', ') || `BAN-${m.id}`} · ${cuentas.join(' + ')}` };
      // V137: pago a Hacienda ya contabilizado: si su importe es el de una deuda apuntada en otra cuenta (p. ej. retenciones
      // 111/115 → 4751 contabilizadas como IVA → 4750), se avisa para corregir la cuenta
      const deHacienda = cuentas.find(c => ['4750', '4751', '4752'].includes(c));
      if (deHacienda && imp < 0) {
        const d = deudas.find(x => !x.usada && Math.abs(x.importe + imp) < 0.02 && dia(m.fecha) >= x.desde && diasEntre(m.fecha, x.desde) <= 80);
        if (d) { d.usada = true; if (d.cuenta !== deHacienda) f.hacienda = { de: deHacienda, a: d.cuenta, etiqueta: d.etiqueta }; }
      }
      filas.push(f);
      continue;
    }
    if (['conciliado', 'ya_cobrada'].includes(m.estado) && (m.factura_ids || []).length) {
      m.factura_ids.forEach(id => casados.add(`COB-${id}`));
      filas.push({ ...fila, estado: 'cobro', facturas: m.factura_ids, asientos: [...m.factura_ids.flatMap(id => deRef(`COB-${id}`)), ...ajuste], detalle: `Cobro de ${(m.factura_ids || []).join(', ')}` });
      continue;
    }
    if (compensados.has(m.id)) { filas.push({ ...fila, estado: 'compensado', asientos: [], detalle: imp > 0 ? 'Devolución de un adeudo: se anula con su cargo' : 'Adeudo devuelto: se anula con su devolución' }); continue; }
    // V124: la transferencia de Stripe llega ya sin la comisión y el BBVA no siempre pone «Stripe» en el concepto
    // («ABONO POR TRANSFERENCIA A SU FAVOR RECIBIDA EN EUROS»): se casa con el asiento STR por importe y fecha, sea cual sea el tipo.
    if (imp > 0) {
      const s = strLineas.find(x => !x.usado && Math.abs(x.importe - imp) < 0.011 && Math.abs(diasEntre(x.fecha, m.fecha)) <= 6);
      if (s) { s.usado = true; casados.add(String(s.asiento?.referencia || '')); filas.push({ ...fila, estado: 'asiento', stripe: true, asientos: s.asiento ? [s.asiento] : [], detalle: `Transferencia de Stripe (asiento ${s.asiento?.numero || 'STR'})` }); continue; }
      // V137: devolución de un proveedor registrada como gasto en negativo (su factura de abono)
      const ab = abonosBanco.filter(g => !gastoUsado.has(g.id) && Math.abs(r2(g.importe) + imp) < 0.011 && Math.abs(diasEntre(g.fecha, m.fecha)) <= 20).sort(cercaDe(m))[0];
      if (ab) { gastoUsado.add(ab.id); casados.add(`GAS-${ab.id}`); filas.push({ ...fila, estado: 'gasto', gasto: ab, gastos: [ab], asientos: deRef(`GAS-${ab.id}`), detalle: `Abono «${ab.concepto || ab.proveedor || ab.id}»` }); continue; }
    }
    if (imp > 0 && (tipo === 'socios' || socioDeMovimiento(m))) {
      const socio = socioDeMovimiento(m);
      const cands = aportBanco.filter(a => !aportUsadas.has(a.id) && Math.abs(r2(a.importe) - imp) < 0.011 && Math.abs(diasEntre(a.fecha, m.fecha_valor || m.fecha)) <= 6 && (!socio || !a.socio_clave || a.socio_clave === socio))
        .sort((a, b) => Math.abs(diasEntre(a.fecha, m.fecha)) - Math.abs(diasEntre(b.fecha, m.fecha)));
      if (cands.length) { aportUsadas.add(cands[0].id); casados.add(`APO-${cands[0].id}`); filas.push({ ...fila, estado: 'aportacion', aportacion: cands[0], asientos: deRef(`APO-${cands[0].id}`), detalle: `Aportación registrada (${cands[0].socio_clave?.replace('socio_', '')})` }); continue; }
      filas.push({ ...fila, estado: 'proponer', socio, asientos: [], cuenta: '551', nota: 'Aportación de socio sin apuntar: se apunta también en Socios' });
      continue;
    }
    if (imp < 0) {
      // V144: pago a un socio que es un reembolso apuntado en Socios (con su asiento REE-)
      const ree = reembolsoDe(m, true);
      if (ree) { filas.push(filaReembolso(fila, ree)); continue; }
      const cands = gastosBanco.filter(g => !gastoUsado.has(g.id) && Math.abs(r2(g.importe) + imp) < 0.011 && Math.abs(diasEntre(g.fecha, m.fecha)) <= 20).sort(cercaDe(m));
      if (cands.length) { gastoUsado.add(cands[0].id); casados.add(`GAS-${cands[0].id}`); filas.push({ ...fila, estado: 'gasto', gasto: cands[0], gastos: [cands[0]], asientos: deRef(`GAS-${cands[0].id}`), detalle: `Gasto «${cands[0].concepto || cands[0].proveedor || cands[0].id}»` }); continue; }
      // Una transferencia que paga varias facturas a la vez (alquiler + agua + luz): 2 a 4 gastos que suman el cargo
      const cerca = gastosBanco.filter(g => !gastoUsado.has(g.id) && r2(g.importe) < -imp && Math.abs(diasEntre(g.fecha, m.fecha)) <= 20).slice(0, 14);
      let combo = null;
      for (let mask = 1; mask < 1 << cerca.length && !combo; mask++) {
        const sel = cerca.filter((_, i) => mask & (1 << i));
        if (sel.length >= 2 && sel.length <= 4 && Math.abs(r2(sel.reduce((t, g) => t + r2(g.importe), 0)) + imp) < 0.011) combo = sel;
      }
      if (combo) { combo.forEach(g => { gastoUsado.add(g.id); casados.add(`GAS-${g.id}`); }); filas.push({ ...fila, estado: 'gasto', gasto: combo[0], gastos: combo, asientos: combo.flatMap(g => deRef(`GAS-${g.id}`)), detalle: `Gastos ${combo.map(g => `«${g.concepto || g.id}»`).join(' + ')}` }); continue; }
      // V144: el BBVA no siempre pone el nombre del socio (un Bizum): si no es ningún gasto, se casa por importe y fecha
      const reeSinPista = reembolsoDe(m, false);
      if (reeSinPista && !['impuestos', 'comisiones', 'tarjeta_salida'].includes(tipo)) { filas.push(filaReembolso(fila, reeSinPista)); continue; }
    }
    let sug = contrapartidaSugerida(m, tipo);
    // V137: regla recordada («Recordar para los parecidos»)
    const regla = reglaDeMovimiento(m, reglas);
    if (regla) sug = { cuenta: regla.cuenta, nota: `Regla «${regla.texto}» → ${regla.cuenta}`, regla: regla.id || regla.texto };
    // V137: pago de una deuda con Hacienda apuntada (303 liquidado, retenciones del trimestre, Sociedades): manda el importe exacto
    if (tipo === 'impuestos' && imp < 0) {
      const d = deudas.find(x => !x.usada && Math.abs(x.importe + imp) < 0.02 && dia(m.fecha) >= x.desde && diasEntre(m.fecha, x.desde) <= 80);
      if (d) { d.usada = true; sug = { cuenta: d.cuenta, nota: `Pago del ${d.etiqueta}` }; }
    }
    filas.push({ ...fila, estado: 'proponer', asientos: [], cuenta: sug.cuenta, nota: sug.nota, regla: sug.regla || null, faltaGasto: !!sug.faltaGasto });
  }
  // Cuánto mueve en la 572 cada movimiento con sus asientos (para ver si el importe cuadra)
  for (const f of filas) f.neto572 = r2((f.asientos || []).reduce((t, a) => t + neto572(a), 0));

  // Apuntes de la 572 que no deberían estar: asientos de gastos borrados, asientos que ya no cuadran con su gasto
  // y cobros (COB) de facturas cuyo dinero no ha entrado en el banco
  const gastoPorId = new Map(gastos.map(g => [String(g.id), g]));
  const cobradasEnBanco = new Set(ordenados.filter(m => ['conciliado', 'ya_cobrada'].includes(m.estado)).flatMap(m => m.factura_ids || []));
  const revisar = [];
  for (const a of asientos) {
    const ref = String(a.referencia || '');
    const ls = (lineasDe.get(a.id) || []).filter(l => String(l.cuenta) === '572');
    const neto = r2(ls.reduce((t, l) => t + r2(l.debe) - r2(l.haber), 0));
    if (!ls.length) continue;
    const mg = ref.match(/^GAS-(\d+)$/);
    if (mg) {
      const g = gastoPorId.get(mg[1]);
      if (!g) { if (Math.abs(neto) > 0.009) revisar.push({ tipo: 'gasto_borrado', asiento: a, importe: neto, texto: `Asiento ${a.numero || ''} de un gasto que ya no existe (${ref})` }); continue; }
      const esperado = porBanco(g) ? -r2(g.importe) : 0;
      if (Math.abs(neto - esperado) > 0.011) revisar.push({ tipo: 'gasto_descuadrado', asiento: a, gasto: g, importe: r2(neto - esperado), texto: `«${g.concepto || ref}»: el asiento mueve ${fe(Math.abs(neto))} en el banco y el gasto es de ${porBanco(g) ? fe(g.importe) : `0 € (pagado con ${g.forma_pago})`}` });
      continue;
    }
    const mc = ref.match(/^COB-(.+)$/);
    if (mc && inicio && dia(a.fecha) >= inicio && neto > 0 && !cobradasEnBanco.has(mc[1])) {
      revisar.push({ tipo: 'cobro_sin_ingreso', asiento: a, facturaId: mc[1], importe: neto, texto: `Cobro de ${mc[1]} (${fe(neto)}, ${fd(a.fecha)}) que no ha entrado en el BBVA` });
    }
  }
  const yaEnRevisar = new Set(revisar.map(x => x.asiento?.id).filter(Boolean));
  const tipoEnRevisar = new Map(revisar.filter(x => x.asiento).map(x => [x.asiento.id, x.tipo])); // V137

  // V137: movimientos contabilizados aquí (BAN-) que además tienen su documento con asiento propio: el dinero está dos veces en la 572
  const docDuplicado = new Set();
  for (const f of filas) {
    if (!f.ban || ignora.has(`dup-${f.mov.id}`)) continue;
    const m = f.mov, imp = r2(m.importe);
    let doble = null;
    const cob = ['conciliado', 'ya_cobrada'].includes(m.estado) ? (m.factura_ids || []).filter(id => refs.has(`COB-${id}`)) : [];
    if (cob.length) doble = { texto: `el cobro de ${cob.join(', ')}`, refs: cob.map(id => `COB-${id}`) };
    else if ((f.cuentas || []).some(c => /^[67]/.test(c))) {
      const g = (imp < 0 ? gastosBanco : abonosBanco).filter(x => !gastoUsado.has(x.id) && refs.has(`GAS-${x.id}`) && Math.abs(r2(x.importe) + imp) < 0.011 && Math.abs(diasEntre(x.fecha, m.fecha)) <= 20).sort(cercaDe(m))[0];
      if (g) { gastoUsado.add(g.id); doble = { texto: `el ${r2(g.importe) < 0 ? 'abono' : 'gasto'} «${g.concepto || g.id}»`, refs: [`GAS-${g.id}`], gasto: g }; }
    } else if (imp > 0 && (f.cuentas || []).includes('551')) {
      const a = aportBanco.filter(x => !aportUsadas.has(x.id) && refs.has(`APO-${x.id}`) && Math.abs(r2(x.importe) - imp) < 0.011 && Math.abs(diasEntre(x.fecha, m.fecha)) <= 6)[0];
      if (a) { aportUsadas.add(a.id); doble = { texto: `la aportación de ${String(a.socio_clave || '').replace('socio_', '')} del ${fd(a.fecha)}`, refs: [`APO-${a.id}`] }; }
    } else if (imp < 0 && (f.cuentas || []).includes('551')) {
      // V144: el pago al socio contabilizado aquí y además con el asiento de su reembolso (REE-)
      const r = reembolsoDe(m, false);
      if (r) { reembUsados.add(r.id); doble = { texto: `el reembolso a ${aliasSocio(r.socio_clave)} del ${fd(r.fecha)}`, refs: [`REE-${r.id}`] }; }
    }
    if (!doble) continue;
    f.duplicado = doble;
    doble.refs.forEach(r => deRef(r).forEach(a => docDuplicado.add(a.id)));
    revisar.push({ tipo: 'duplicado', mov: m, asiento: f.asientos[0], importe: f.neto572, refs: doble.refs, gasto: doble.gasto, texto: `${fd(m.fecha)} · ${fe(imp)}: contabilizado dos veces, con su asiento ${f.asientos[0]?.numero || `BAN-${m.id}`} y con ${doble.texto}` });
  }

  // V137: cobros cuyo asiento no mueve en la 572 lo mismo que entró en el banco (el cliente pagó de más o de menos, o falta el COB-)
  for (const f of filas) {
    if (f.estado !== 'cobro' || ignora.has(`dif-${f.mov.id}`)) continue;
    const dif = r2(r2(f.mov.importe) - f.neto572);
    if (Math.abs(dif) < 0.01) continue;
    const sinAsiento = !(f.asientos || []).some(a => /^COB-/.test(String(a.referencia || '')));
    revisar.push({ tipo: sinAsiento ? 'cobro_sin_asiento' : 'cobro_importe', mov: f.mov, facturas: f.facturas, importe: -dif, diferencia: dif,
      texto: sinAsiento ? `El cobro de ${f.facturas.join(', ')} (${fe(f.mov.importe)}, ${fd(f.mov.fecha)}) no tiene su asiento de cobro`
        : `El ingreso de ${fe(f.mov.importe)} del ${fd(f.mov.fecha)} cobra ${f.facturas.join(', ')} por ${fe(f.neto572)}: ${dif > 0 ? 'el cliente pagó' : 'llegaron'} ${fe(Math.abs(dif))} ${dif > 0 ? 'de más' : 'de menos'}` });
  }

  // V137: pagos a Hacienda contabilizados en una cuenta que no es la de su deuda
  for (const f of filas) {
    if (!f.hacienda || ignora.has(`hac-${f.mov.id}`)) continue;
    revisar.push({ tipo: 'hacienda_cuenta', mov: f.mov, asiento: f.asientos[0], importe: 0, de: f.hacienda.de, a: f.hacienda.a,
      texto: `El pago a Hacienda del ${fd(f.mov.fecha)} (${fe(Math.abs(r2(f.mov.importe)))}) coincide con el ${f.hacienda.etiqueta}, pero está contabilizado en la ${f.hacienda.de} en vez de en la ${f.hacienda.a}` });
  }

  // Aportaciones sin asiento APO (también las de antes de tener el banco cargado: el dinero entró en la cuenta)
  const aportacionesSinAsiento = aportBanco.filter(a => !refs.has(`APO-${a.id}`));
  // Gastos «pagados por banco» en el periodo del banco que no aparecen en él (¿con tarjeta? ¿los pagó un socio?)
  const gastosSinMovimiento = inicio ? [...gastosBanco, ...abonosBanco].filter(g => !gastoUsado.has(g.id) && dia(g.fecha) >= sumarDias(inicio, 5) && dia(g.fecha) <= sumarDias(fin, -5)).sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha))) : [];
  const gastoSinMovRef = new Set(gastosSinMovimiento.map(g => `GAS-${g.id}`));

  // V137: el resto de apuntes de la 572 sin movimiento en el banco (desde el primer movimiento; lo anterior es el saldo inicial)
  const vinculados = new Set(filas.flatMap(f => (f.asientos || []).map(a => a.id)));
  const movIds = new Set(movs.map(m => String(m.id)));
  const apuntes = [];
  const enCamino = [];
  for (const a of asientos) {
    const ref = String(a.referencia || '');
    if (vinculados.has(a.id) || ref === 'BAN-INICIO' || !inicio || dia(a.fecha) < inicio) continue;
    const n = neto572(a);
    if (Math.abs(n) < 0.009) continue;
    const x = { asiento: a, ref, importe: n, fecha: dia(a.fecha) };
    apuntes.push(x);
    // ya avisado (duplicado, gasto borrado o cambiado, cobro que no entró, gasto «por banco» que no está en el BBVA)
    if (docDuplicado.has(a.id)) { x.motivo = 'duplicado'; continue; }
    if (yaEnRevisar.has(a.id)) { x.motivo = tipoEnRevisar.get(a.id); continue; }
    if (gastoSinMovRef.has(ref)) { x.motivo = 'gasto_no_en_banco'; continue; }
    if (dia(a.fecha) > sumarDias(fin, -6)) { x.motivo = 'en_camino'; enCamino.push(x); continue; } // aún puede llegar al banco
    if (ignora.has(`apunte-${a.id}`)) { x.motivo = 'ignorado'; continue; }
    const mb = ref.match(/^BAN-(\d+)(-D)?$/);
    if (mb && !movIds.has(mb[1])) { x.motivo = 'ban_huerfano'; revisar.push({ tipo: 'ban_huerfano', ...x, texto: `Asiento ${a.numero || ref} de un movimiento del banco que ya no existe` }); continue; }
    if (/^APO-/.test(ref)) { x.motivo = 'aportacion_sin_ingreso'; revisar.push({ tipo: 'aportacion_sin_ingreso', ...x, texto: `Aportación ${a.numero || ref} (${fe(n)}, ${fd(a.fecha)}) que no aparece en el BBVA` }); continue; }
    if (/^REE-/.test(ref)) { x.motivo = 'reembolso_sin_salida'; revisar.push({ tipo: 'reembolso_sin_salida', ...x, texto: `Reembolso a socio ${a.numero || ref} (${fe(Math.abs(n))}, ${fd(a.fecha)}) que no sale en el BBVA` }); continue; } // V144
    x.motivo = 'otros';
    if (/^GAS-/.test(ref)) continue; // gastos cerca del principio o del final del extracto: pueden ser de otro mes
    revisar.push({ tipo: 'apunte_sin_movimiento', ...x, texto: `Asiento ${a.numero || ref} (${a.concepto || ref}) mueve ${fe(n)} en la 572 y no hay movimiento del banco` });
  }

  // V137: pagos contabilizados desde el banco contra gastos sin factura: el IVA no se deduce y, sin justificante,
  // Hacienda puede no admitir el gasto (comisiones, tributos e intereses no llevan factura)
  const sinFactura = filas.filter(f => f.ban && !f.duplicado && Number(f.mov.importe) < 0 && (f.cuentas || []).some(c => /^6/.test(c) && !SIN_FACTURA_OK.includes(c)));

  // Saldo inicial: el banco antes del primer movimiento contra la 572 de la contabilidad hasta ese día (+ aportaciones por contabilizar).
  // Lo que en el banco pasa después (gastos, cobros o aportaciones casados con un movimiento) no cuenta aunque su asiento sea anterior.
  let regularizacion = null;
  const saldos = reconstruirSaldos(movs);
  if (inicio) {
    const d0 = saldos.diario.find(d => d.fecha === inicio);
    if (d0 && d0.saldo !== null) {
      const saldoBanco = r2(d0.saldo - d0.neto);
      const fechaAntes = sumarDias(inicio, -1);
      const antes = (l) => { const a = asientoPorId.get(l.asiento_id); return a && dia(a.fecha) && dia(a.fecha) <= fechaAntes && !casados.has(String(a.referencia || '')) && String(a.referencia || '') !== 'BAN-INICIO'; };
      const contable = r2(lineas.filter(l => String(l.cuenta) === '572' && antes(l)).reduce((t, l) => t + r2(l.debe) - r2(l.haber), 0)
        + aportacionesSinAsiento.filter(a => dia(a.fecha) <= fechaAntes && !aportUsadas.has(a.id)).reduce((t, a) => t + r2(a.importe), 0));
      const ini = asientos.find(a => a.referencia === 'BAN-INICIO');
      const yaRegularizado = !!ini;
      const hecho = ini ? r2((lineasDe.get(ini.id) || []).filter(l => String(l.cuenta) === '572').reduce((t, l) => t + r2(l.debe) - r2(l.haber), 0)) : 0;
      regularizacion = { fecha: fechaAntes, saldoBanco, saldoContable: contable, diferencia: r2(saldoBanco - contable - hecho), previo: hecho, hecho: yaRegularizado && Math.abs(saldoBanco - contable - hecho) < 0.01 };
    }
  }
  const pendientes = filas.filter(f => f.estado === 'proponer');

  // V137: cuadre BBVA ↔ 572 (estado de conciliación bancaria): la diferencia se explica con los movimientos sin asiento,
  // los apuntes de la 572 que no están en el banco, el saldo de antes del primer movimiento y las diferencias de importe
  let cuadre = null;
  if (inicio && saldos.saldoHoy !== null) {
    const saldo572 = r2(lineas.filter(l => String(l.cuenta) === '572').reduce((t, l) => t + r2(l.debe) - r2(l.haber), 0));
    const bancoInicial = regularizacion ? regularizacion.saldoBanco : 0;
    const previo572 = r2(asientos.filter(a => !vinculados.has(a.id) && (a.referencia === 'BAN-INICIO' || dia(a.fecha) < inicio)).reduce((t, a) => t + neto572(a), 0));
    const sinAsiento = r2(pendientes.reduce((t, f) => t + r2(f.mov.importe), 0));
    const enContaSinBanco = r2(apuntes.reduce((t, x) => t + x.importe, 0));
    const diferencia = r2(saldos.saldoHoy - saldo572);
    const inicial = r2(previo572 - bancoInicial);
    // movimientos con asiento cuyo asiento mueve en la 572 otro importe (cobros por más o por menos)
    const importes = r2(filas.filter(f => !['proponer', 'compensado'].includes(f.estado)).reduce((t, f) => t + r2(f.mov.importe) - f.neto572, 0));
    const porMotivo = {};
    for (const x of apuntes) { const k = x.motivo || 'otros'; porMotivo[k] = porMotivo[k] || { motivo: k, label: MOTIVOS_APUNTE[k] || MOTIVOS_APUNTE.otros, importe: 0, n: 0 }; porMotivo[k].importe = r2(porMotivo[k].importe + x.importe); porMotivo[k].n++; }
    const desglose = Object.values(porMotivo).filter(d => Math.abs(d.importe) >= 0.01).sort((a, b) => Math.abs(b.importe) - Math.abs(a.importe));
    cuadre = { saldoBanco: saldos.saldoHoy, fecha: saldos.fechaUltimo, saldo572, diferencia, sinAsiento, enContaSinBanco, desglose, inicial, importes,
      sinExplicar: r2(diferencia - sinAsiento + enContaSinBanco + inicial - importes), cuadra: Math.abs(diferencia) < 0.01 };
  }
  return { filas, pendientes, aportacionesSinAsiento, gastosSinMovimiento, revisar, enCamino, apuntes, sinFactura, cuadre, regularizacion, inicio, fin };
}

// ---------- V137: conciliación mes a mes ----------
const siguienteMes = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const finDeMes = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/**
 * Saldo del BBVA y de la 572 al cierre de cada mes. La diferencia se separa en: movimientos aún sin asiento, desfase de
 * fechas (el asiento lleva la fecha de la factura y el banco la del pago: se arregla solo) y el resto, que es lo que hay
 * que revisar. «cambio» = cuánto cambia ese resto respecto al mes anterior (= en qué mes apareció el descuadre).
 * plan: el de planContabilizarBanco(). Devuelve [{ mes, corte, entradas, salidas, banco, conta, diferencia, sinAsiento,
 * nSinAsiento, desfase, porLlegar, resto, cambio, cerrado }].
 */
export function conciliacionMensual({ movs = [], asientos = [], lineas = [], plan = null, hoy = null }) {
  const saldos = reconstruirSaldos(movs);
  if (!saldos.diario.length || !plan) return [];
  const porId = new Map(asientos.map(a => [a.id, a]));
  const lineas572 = lineas.filter(l => String(l.cuenta) === '572');
  const l572 = lineas572.map(l => ({ f: dia(porId.get(l.asiento_id)?.fecha), n: r2(l.debe) - r2(l.haber) })).filter(x => x.f);
  const netoDe = {};
  for (const l of lineas572) netoDe[l.asiento_id] = r2((netoDe[l.asiento_id] || 0) + r2(l.debe) - r2(l.haber));
  // Movimientos con asiento: fecha e importe del banco y fecha y neto en la 572 de cada asiento suyo
  const vinc = plan.filas.filter(f => f.estado !== 'proponer').map(f => ({
    f: dia(f.mov.fecha), imp: r2(f.mov.importe), compensado: f.estado === 'compensado',
    as: (f.asientos || []).map(a => ({ f: dia(a.fecha), n: netoDe[a.id] || 0 })),
  }));
  const ultimo = hoy && hoy > saldos.fechaUltimo ? hoy : saldos.fechaUltimo;
  const out = [];
  let restoAnt = 0;
  for (let mes = saldos.diario[0].fecha.slice(0, 7); mes <= ultimo.slice(0, 7); mes = siguienteMes(mes)) {
    const fm = finDeMes(mes);
    const corte = fm < ultimo ? fm : ultimo;
    let banco = null;
    for (const d of saldos.diario) { if (d.fecha <= corte) banco = d.saldo; else break; }
    const conta = r2(l572.filter(x => x.f <= corte).reduce((t, x) => t + x.n, 0));
    const delMes = movs.filter(m => dia(m.fecha).slice(0, 7) === mes);
    const entradas = r2(delMes.filter(m => Number(m.importe) > 0).reduce((t, m) => t + Number(m.importe), 0));
    const salidas = r2(delMes.filter(m => Number(m.importe) < 0).reduce((t, m) => t - Number(m.importe), 0));
    const pend = plan.pendientes.filter(f => dia(f.mov.fecha) <= corte);
    const sinAsiento = r2(pend.reduce((t, f) => t + r2(f.mov.importe), 0));
    // desfase de fechas: asientos del lado contrario del corte que su movimiento (y cargos con su devolución en meses distintos)
    const desfase = r2(vinc.reduce((t, v) => t + (v.compensado ? (v.f <= corte ? v.imp : 0) : v.as.reduce((s, a) => s + a.n * ((v.f <= corte ? 1 : 0) - (a.f <= corte ? 1 : 0)), 0)), 0));
    // apuntes recientes que aún no han llegado al banco (gastos de los últimos días)
    const porLlegar = r2(-(plan.enCamino || []).filter(x => x.fecha <= corte).reduce((t, x) => t + x.importe, 0));
    const diferencia = banco === null ? null : r2(banco - conta);
    const resto = diferencia === null ? null : r2(diferencia - sinAsiento - desfase - porLlegar);
    out.push({ mes, corte, entradas, salidas, banco, conta, diferencia, sinAsiento, nSinAsiento: pend.filter(f => dia(f.mov.fecha).slice(0, 7) === mes).length, desfase, porLlegar, resto, cambio: resto === null ? null : r2(resto - restoAnt), cerrado: fm < ultimo });
    if (resto !== null) restoAnt = resto;
  }
  return out;
}
