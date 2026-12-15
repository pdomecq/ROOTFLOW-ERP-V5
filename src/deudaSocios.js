// V144: lo que la empresa debe de verdad a cada socio = el saldo de la cuenta 551 (cuenta corriente con socios)
// repartido por socio. Lo que se pasó a fondos propios con el acta (551 → 118, asiento ACTA-…) ya está restado.
//
// La 551 es una sola cuenta: el socio de cada apunte sale, por este orden, de
//   1. el reparto del gasto (GAS-<id> con reparto_socios: lo pagó uno y se lo repartieron entre los tres),
//   2. el concepto de la línea («C/C con socios - Nico»; si nombra a varios, a partes iguales),
//   3. quién pagó el gasto (forma_pago socio_*), la aportación (APO-<id>) o el reembolso (REE-<id>),
//   4. el concepto del asiento («Banco: … NICOLAS BUSTAMANTE …»).
// Lo que no se puede atribuir va a `sinAsignar` (se avisa en pantalla). El cierre y la apertura del ejercicio
// (CIE-/APE-) no se cuentan: se anulan entre sí y no dicen de qué socio es cada parte.
//
// Además, lo apuntado en Socios que aún no tiene asiento (gastos pagados por un socio, aportaciones y reembolsos)
// se suma o se resta aparte para que «Pagar» proponga lo que de verdad se debe hoy.
// Puro (sin React ni Supabase); se prueba en Node: scripts/probar-deuda-socios.mjs

export const CLAVES_SOCIO = ['socio_nico', 'socio_peri', 'socio_guzman'];
export const ALIAS_SOCIO = { socio_nico: 'Nico', socio_peri: 'Peri', socio_guzman: 'Guzmán' };

export const TIPOS_551 = {
  gastos: 'Gastos pagados de su bolsillo',
  aportaciones: 'Dinero puesto en la empresa',
  otros: 'Otros apuntes',
  capitalizado: 'Pasado a fondos propios (acta)',
  devuelto: 'Devuelto por la empresa',
};

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cent = (n) => Math.round((Number(n) || 0) * 100);
const dia = (f) => String(f || '').slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.parse(`${dia(a)}T12:00:00Z`) - Date.parse(`${dia(b)}T12:00:00Z`)) / 86400000);
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const PATRONES = [['socio_nico', /\bnico\b|nicolas|bustamante/], ['socio_peri', /\bperi\b|domecq/], ['socio_guzman', /guzman|greus/]];
const esCaja = (metodo) => /efectivo|caja|metalico/i.test(String(metodo || ''));

/** Socios que nombra un texto (en el orden de CLAVES_SOCIO). */
export const sociosEnTexto = (texto) => { const t = norm(texto); return PATRONES.filter(([, re]) => re.test(t)).map(([k]) => k); };

/** Reparte un importe en partes proporcionales a los pesos, al céntimo (el redondeo va a la parte mayor). */
export function repartirImporte(importe, partes) {
  const validas = (partes || []).filter(p => p && CLAVES_SOCIO.includes(p.clave) && Number(p.peso) > 0);
  if (!validas.length) return [];
  const total = cent(importe);
  const pesoTotal = validas.reduce((t, p) => t + Number(p.peso), 0);
  const out = validas.map(p => ({ clave: p.clave, c: Math.round(total * Number(p.peso) / pesoTotal) }));
  const dif = total - out.reduce((t, p) => t + p.c, 0);
  if (dif) { let i = 0; validas.forEach((p, j) => { if (Number(p.peso) > Number(validas[i].peso)) i = j; }); out[i].c += dif; }
  // dos líneas del mismo socio en el reparto se juntan
  const junto = {};
  out.forEach(p => { junto[p.clave] = (junto[p.clave] || 0) + p.c; });
  return Object.entries(junto).map(([clave, c]) => ({ clave, importe: c / 100 }));
}

/** Reparto de un gasto entre socios: [{ clave, importe }] (vacío si lo pagó la empresa). */
export function repartoGasto(g) {
  const rep = (Array.isArray(g?.reparto_socios) ? g.reparto_socios : []).filter(r => r && CLAVES_SOCIO.includes(r.socio) && Number(r.importe) > 0);
  if (rep.length) return repartirImporte(g.importe, rep.map(r => ({ clave: r.socio, peso: Number(r.importe) })));
  if (CLAVES_SOCIO.includes(g?.forma_pago)) return [{ clave: g.forma_pago, importe: r2(g.importe) }];
  return [];
}

/** De qué tipo es un apunte de la 551 (importe > 0 = la empresa debe más al socio). */
export function tipoApunte(referencia, importe) {
  const ref = String(referencia || '');
  if (/^GAS-/.test(ref)) return 'gastos';
  if (/^ACTA-/.test(ref)) return 'capitalizado';
  if (/^REE-/.test(ref)) return 'devuelto';
  if (/^(APO-|FIANZA)/.test(ref)) return 'aportaciones';
  if (/^BAN-/.test(ref)) return importe < 0 ? 'devuelto' : 'aportaciones';
  return 'otros';
}

/** Líneas del asiento de un reembolso a un socio: 551 al debe contra el banco (572) o la caja (570). */
export function lineasReembolso(importe, socioClave, metodo) {
  const imp = r2(Math.abs(Number(importe) || 0));
  const caja = esCaja(metodo);
  return [
    { cuenta: '551', concepto: `C/C con socios - ${ALIAS_SOCIO[socioClave] || socioClave || ''} (reembolso)`, debe: imp, haber: 0 },
    { cuenta: caja ? '570' : '572', concepto: caja ? 'Caja, euros' : 'Bancos c/c vista, euros', debe: 0, haber: imp },
  ];
}

/**
 * asientos: asientos_contables · lineas: asiento_lineas · gastos · aportaciones: aportaciones_socios · reembolsos: reembolsos_socios
 * Devuelve {
 *   socios: [{ clave, alias, saldo551, desglose: { gastos, aportaciones, otros, capitalizado, devuelto },
 *              sinAsiento: { gastos, aportaciones, reembolsos }, pendiente, apuntes: [...] }],
 *   total551, totalPendiente, sinAsignar: [...], gastosSinAsiento, aportacionesSinAsiento, reembolsosSinAsiento,
 *   asientoDeReembolso: { [reembolsoId]: referencia }
 * }
 * pendiente = lo que la empresa le debe hoy (negativo: el socio debe a la empresa).
 */
export function deudaSocios({ asientos = [], lineas = [], gastos = [], aportaciones = [], reembolsos = [] } = {}) {
  const asientoPorId = new Map(asientos.map(a => [a.id, a]));
  const refs = new Set(asientos.map(a => String(a.referencia || '')));
  const gastoPorId = new Map(gastos.map(g => [String(g.id), g]));
  const aportPorId = new Map(aportaciones.map(a => [String(a.id), a]));
  const reembPorId = new Map(reembolsos.map(r => [String(r.id), r]));
  const porSocio = {};
  CLAVES_SOCIO.forEach(k => { porSocio[k] = { clave: k, alias: ALIAS_SOCIO[k], saldo551: 0, desglose: { gastos: 0, aportaciones: 0, otros: 0, capitalizado: 0, devuelto: 0 }, sinAsiento: { gastos: 0, aportaciones: 0, reembolsos: 0 }, apuntes: [] }; });
  const sinAsignar = [];
  const apuntesSueltos = []; // apuntes de un solo socio que no son gastos ni el acta (para casar aportaciones y reembolsos sin APO-/REE-)

  const atribuir = (l, a, ref, imp) => {
    const mg = ref.match(/^GAS-(\d+)$/);
    const g = mg ? gastoPorId.get(mg[1]) : null;
    if (g) {
      const rep = (Array.isArray(g.reparto_socios) ? g.reparto_socios : []).filter(r => r && CLAVES_SOCIO.includes(r.socio) && Number(r.importe) > 0);
      if (rep.length) return { partes: repartirImporte(imp, rep.map(r => ({ clave: r.socio, peso: Number(r.importe) }))), origen: 'reparto' };
    }
    const enLinea = sociosEnTexto(l.concepto);
    if (enLinea.length) return { partes: repartirImporte(imp, enLinea.map(k => ({ clave: k, peso: 1 }))), origen: 'linea' };
    if (g && CLAVES_SOCIO.includes(g.forma_pago)) return { partes: [{ clave: g.forma_pago, importe: imp }], origen: 'gasto' };
    const ma = ref.match(/^APO-(\d+)$/);
    const ap = ma ? aportPorId.get(ma[1]) : null;
    if (ap && CLAVES_SOCIO.includes(ap.socio_clave)) return { partes: [{ clave: ap.socio_clave, importe: imp }], origen: 'aportacion' };
    const mr = ref.match(/^REE-(\d+)$/);
    const re = mr ? reembPorId.get(mr[1]) : null;
    if (re && CLAVES_SOCIO.includes(re.socio_clave)) return { partes: [{ clave: re.socio_clave, importe: imp }], origen: 'reembolso' };
    const enAsiento = sociosEnTexto(a.concepto);
    if (enAsiento.length === 1) return { partes: [{ clave: enAsiento[0], importe: imp }], origen: 'asiento' };
    return null;
  };

  for (const l of lineas) {
    if (!String(l.cuenta || '').startsWith('551')) continue;
    const a = asientoPorId.get(l.asiento_id);
    if (!a) continue;
    const ref = String(a.referencia || '');
    if (/^(CIE|APE)-/.test(ref)) continue;
    const imp = r2(r2(l.haber) - r2(l.debe));
    if (!imp) continue;
    const tipo = tipoApunte(ref, imp);
    const base = { fecha: dia(a.fecha), numero: a.numero || '', referencia: ref, concepto: a.concepto || l.concepto || '', concepto_linea: l.concepto || '', tipo, asiento_id: a.id };
    const at = atribuir(l, a, ref, imp);
    if (!at || !at.partes.length) { sinAsignar.push({ ...base, importe: imp }); continue; }
    for (const p of at.partes) {
      const s = porSocio[p.clave];
      s.saldo551 += p.importe;
      s.desglose[tipo] += p.importe;
      s.apuntes.push({ ...base, importe: r2(p.importe), parcial: at.partes.length > 1, total: imp, origen: at.origen });
    }
    if (at.partes.length === 1 && !['gastos', 'capitalizado'].includes(tipo)) apuntesSueltos.push({ ...base, clave: at.partes[0].clave, importe: imp });
  }

  // Lo apuntado en Socios sin asiento todavía
  const usados = new Set();
  const casar = (x, signo) => {
    const c = apuntesSueltos.find(s => !usados.has(s) && s.clave === x.socio_clave && cent(s.importe) === signo * cent(x.importe) && Math.abs(diasEntre(s.fecha, x.fecha)) <= 6);
    if (c) usados.add(c);
    return c || null;
  };
  // Los que tienen su asiento por referencia se marcan primero (no se los queda otro)
  for (const s of apuntesSueltos) if (/^(APO|REE)-/.test(s.referencia)) usados.add(s);

  const gastosSinAsiento = gastos.filter(g => !refs.has(`GAS-${g.id}`) && repartoGasto(g).length);
  for (const g of gastosSinAsiento) for (const p of repartoGasto(g)) porSocio[p.clave].sinAsiento.gastos += p.importe;

  const aportacionesSinAsiento = [];
  for (const ap of aportaciones) {
    if (!CLAVES_SOCIO.includes(ap.socio_clave) || !(Number(ap.importe) > 0)) continue;
    if (refs.has(`APO-${ap.id}`)) continue;
    if (casar(ap, 1)) continue; // p. ej. la fianza o el sobrante de la notaría, apuntados con su propio asiento
    aportacionesSinAsiento.push(ap);
    porSocio[ap.socio_clave].sinAsiento.aportaciones += r2(ap.importe);
  }

  const asientoDeReembolso = {};
  const reembolsosSinAsiento = [];
  for (const r of reembolsos) {
    if (!CLAVES_SOCIO.includes(r.socio_clave) || !(Number(r.importe) > 0)) continue;
    if (refs.has(`REE-${r.id}`)) { asientoDeReembolso[r.id] = `REE-${r.id}`; continue; }
    const c = casar(r, -1); // el pago ya contabilizado desde el banco (BAN-…, 551 al debe)
    if (c) { asientoDeReembolso[r.id] = c.referencia; continue; }
    reembolsosSinAsiento.push(r);
    porSocio[r.socio_clave].sinAsiento.reembolsos += r2(r.importe);
  }

  const socios = CLAVES_SOCIO.map(k => {
    const s = porSocio[k];
    Object.keys(s.desglose).forEach(t => { s.desglose[t] = r2(s.desglose[t]); });
    Object.keys(s.sinAsiento).forEach(t => { s.sinAsiento[t] = r2(s.sinAsiento[t]); });
    s.saldo551 = r2(s.saldo551);
    s.pendiente = r2(s.saldo551 + s.sinAsiento.gastos + s.sinAsiento.aportaciones - s.sinAsiento.reembolsos);
    s.apuntes.sort((x, y) => x.fecha.localeCompare(y.fecha) || String(x.numero).localeCompare(String(y.numero), 'es', { numeric: true }));
    return s;
  });
  const total551 = r2(socios.reduce((t, s) => t + s.saldo551, 0) + sinAsignar.reduce((t, x) => t + x.importe, 0));
  return {
    socios,
    total551,
    totalPendiente: r2(socios.reduce((t, s) => t + Math.max(0, s.pendiente), 0)),
    sinAsignar: sinAsignar.sort((x, y) => x.fecha.localeCompare(y.fecha)),
    gastosSinAsiento,
    aportacionesSinAsiento,
    reembolsosSinAsiento,
    asientoDeReembolso,
  };
}

/** ¿Tiene ya asiento este reembolso (REE-, o el pago contabilizado desde el banco)? Devuelve su referencia o null. */
export function asientoDeUnReembolso(r, datos) {
  const d = deudaSocios({ ...datos, reembolsos: [...(datos.reembolsos || []).filter(x => x.id !== r.id), r] });
  return d.asientoDeReembolso[r.id] || null;
}
