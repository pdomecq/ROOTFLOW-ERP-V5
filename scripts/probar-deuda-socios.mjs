// V144 · Pruebas de src/deudaSocios.js (lo que la empresa debe a cada socio = saldo de la 551 por socio).
//   node scripts/probar-deuda-socios.mjs
// Los casos copian la forma de los apuntes reales (gastos repartidos entre los tres, aportaciones, fianza,
// devoluciones desde el banco y el acta que pasa 4.190 € por socio a la 118), con importes inventados.
import assert from 'node:assert/strict';
import {
  deudaSocios, sociosEnTexto, repartirImporte, repartoGasto, tipoApunte, lineasReembolso, asientoDeUnReembolso,
} from '../src/deudaSocios.js';
import { planContabilizarBanco } from '../src/tesoreria.js';

let pruebas = 0;
const prueba = (nombre, fn) => { fn(); pruebas++; console.log('  ✓', nombre); };
const socio = (r, clave) => r.socios.find(s => s.clave === clave);

console.log('Quién es quién');
prueba('nombres en los conceptos', () => {
  assert.deepEqual(sociosEnTexto('C/C con socios - Nico'), ['socio_nico']);
  assert.deepEqual(sociosEnTexto('C/C con socios - Guzman'), ['socio_guzman']);
  assert.deepEqual(sociosEnTexto('C/C con socios - Guzmán (fianza)'), ['socio_guzman']);
  assert.deepEqual(sociosEnTexto('Banco: ABONO DE NOMINA POR TRANSFERENCIA | NICOLAS BUSTAMANTE'), ['socio_nico']);
  assert.deepEqual(sociosEnTexto('C/C con socios - Peri, Nico y Guzmán a partes iguales'), ['socio_nico', 'socio_peri', 'socio_guzman']);
  assert.deepEqual(sociosEnTexto('Cuenta corriente con socios y administradores'), []);
  assert.deepEqual(sociosEnTexto('Nicotina y periódicos'), []); // «nico» y «peri» tienen que ir solos
});

console.log('Repartos');
prueba('100 € entre tres, al céntimo', () => {
  const p = repartirImporte(100, [{ clave: 'socio_peri', peso: 1 }, { clave: 'socio_nico', peso: 1 }, { clave: 'socio_guzman', peso: 1 }]);
  assert.equal(p.reduce((t, x) => t + Math.round(x.importe * 100), 0), 10000);
  assert.deepEqual(p.map(x => x.importe).sort(), [33.33, 33.33, 33.34]);
});
prueba('reparto del gasto con céntimos desiguales (como el alquiler de mayo)', () => {
  const g = { importe: 547.61, forma_pago: 'socio_peri', reparto_socios: [{ socio: 'socio_peri', importe: 182.53 }, { socio: 'socio_nico', importe: 182.53 }, { socio: 'socio_guzman', importe: 182.55 }] };
  assert.deepEqual(repartoGasto(g), [{ clave: 'socio_peri', importe: 182.53 }, { clave: 'socio_nico', importe: 182.53 }, { clave: 'socio_guzman', importe: 182.55 }]);
  assert.deepEqual(repartoGasto({ importe: 20, forma_pago: 'socio_nico' }), [{ clave: 'socio_nico', importe: 20 }]);
  assert.deepEqual(repartoGasto({ importe: 20, forma_pago: 'banco' }), []);
});
prueba('tipos de apunte', () => {
  assert.equal(tipoApunte('GAS-1', 10), 'gastos');
  assert.equal(tipoApunte('APO-3', 10), 'aportaciones');
  assert.equal(tipoApunte('FIANZA-LOCAL', 10), 'aportaciones');
  assert.equal(tipoApunte('ACTA-2026-12-12', -4190), 'capitalizado');
  assert.equal(tipoApunte('BAN-125', -21), 'devuelto');
  assert.equal(tipoApunte('BAN-105', 48.19), 'aportaciones');
  assert.equal(tipoApunte('REE-7', -300), 'devuelto');
  assert.equal(tipoApunte('AJ-2026-1', 5), 'otros');
});
prueba('asiento del reembolso: banco o caja', () => {
  assert.deepEqual(lineasReembolso(300, 'socio_nico', 'transferencia'), [
    { cuenta: '551', concepto: 'C/C con socios - Nico (reembolso)', debe: 300, haber: 0 },
    { cuenta: '572', concepto: 'Bancos c/c vista, euros', debe: 0, haber: 300 },
  ]);
  assert.equal(lineasReembolso(50, 'socio_peri', 'bizum')[1].cuenta, '572');
  assert.equal(lineasReembolso(50, 'socio_peri', 'efectivo')[1].cuenta, '570');
});

// ---------- Contabilidad de ejemplo ----------
let n = 0;
const asientos = [];
const lineas = [];
const asiento = (fecha, referencia, concepto, ls) => {
  const id = `a${++n}`;
  asientos.push({ id, fecha, numero: `A${n}`, concepto, referencia });
  ls.forEach(([cuenta, conc, debe, haber]) => lineas.push({ asiento_id: id, cuenta, concepto: conc, debe, haber }));
};
const gastos = [
  { id: 1, fecha: '2026-04-20', importe: 600, forma_pago: 'socio_peri', reparto_socios: [{ socio: 'socio_peri', importe: 200 }, { socio: 'socio_nico', importe: 200 }, { socio: 'socio_guzman', importe: 200 }] },
  { id: 2, fecha: '2026-04-21', importe: 90, forma_pago: 'socio_nico', reparto_socios: [] },
  { id: 3, fecha: '2026-06-09', importe: 30, forma_pago: 'socio_peri', reparto_socios: null },
  { id: 4, fecha: '2026-05-02', importe: 50, forma_pago: 'banco' },
  { id: 5, fecha: '2026-12-14', importe: 40, forma_pago: 'socio_guzman' }, // sin asiento todavía
];
const aportaciones = [
  { id: 10, socio_clave: 'socio_peri', fecha: '2026-05-12', importe: 500, metodo: 'transferencia' },
  { id: 11, socio_clave: 'socio_nico', fecha: '2026-03-19', importe: 350, metodo: 'efectivo' }, // su tercio de la fianza
  { id: 12, socio_clave: 'socio_guzman', fecha: '2026-12-13', importe: 100, metodo: 'transferencia' }, // sin asiento todavía
];
const reembolsos = [
  { id: 20, socio_clave: 'socio_nico', fecha: '2026-05-11', importe: 21, metodo: 'transferencia' }, // contabilizado desde el banco
  { id: 21, socio_clave: 'socio_peri', fecha: '2026-12-15', importe: 100, metodo: 'transferencia' }, // con su asiento REE-
  { id: 22, socio_clave: 'socio_nico', fecha: '2026-12-15', importe: 30, metodo: 'bizum' }, // sin asiento todavía
];
asiento('2026-04-20', 'GAS-1', 'Alquiler - Arrendador', [['629', 'Alquiler', 600, 0], ['551', 'C/C con socios - Peri', 0, 600]]);
asiento('2026-04-21', 'GAS-2', 'Bandejas - Leroy', [['629', 'Material', 90, 0], ['551', 'C/C con socios - Nico', 0, 90]]);
asiento('2026-06-09', 'GAS-3', 'Clemas - Ferretería', [['602', 'Material', 30, 0], ['551', 'C/C con socios - Peri, Nico y Guzmán a partes iguales (10 € cada uno)', 0, 30]]);
asiento('2026-05-02', 'GAS-4', 'Luz - Iberdrola', [['628', 'Luz', 50, 0], ['572', 'Bancos', 0, 50]]);
asiento('2026-03-19', 'FIANZA-LOCAL', 'Fianza del local pagada por los socios', [['260', 'Fianza', 1050, 0], ['551', 'C/C con socios - Peri (fianza)', 0, 350], ['551', 'C/C con socios - Nico (fianza)', 0, 350], ['551', 'C/C con socios - Guzmán (fianza)', 0, 350]]);
asiento('2026-05-12', 'APO-10', 'Aportación de Peri a la sociedad', [['572', 'Bancos', 500, 0], ['551', 'C/C con socios - Peri', 0, 500]]);
asiento('2026-05-11', 'BAN-125', 'Banco: ABONO DE NOMINA POR TRANSFERENCIA | NICOLAS BUSTAMANTE', [['551', 'Cuenta corriente con socios y administradores', 21, 0], ['572', 'Bancos', 0, 21]]);
asiento('2026-12-12', 'ACTA-2026-12-12', 'Acta de la junta universal', [['551', 'C/C con socios - Peri (pasa a la 118)', 400, 0], ['551', 'C/C con socios - Nico (pasa a la 118)', 400, 0], ['551', 'C/C con socios - Guzmán (pasa a la 118)', 400, 0], ['118', 'Aportaciones de socios', 0, 1200]]);
asiento('2026-12-15', 'REE-21', 'Reembolso a Peri', lineasReembolso(100, 'socio_peri', 'transferencia').map(l => [l.cuenta, l.concepto, l.debe, l.haber]));
asiento('2026-12-31', 'CIE-2026', 'Cierre del ejercicio', [['551', 'Cuenta corriente con socios y administradores', 999, 0], ['129', 'Resultado', 0, 999]]);
asiento('2027-01-01', 'APE-2027', 'Apertura del ejercicio', [['551', 'Cuenta corriente con socios y administradores', 0, 999], ['129', 'Resultado', 999, 0]]);

console.log('Saldo de la 551 por socio');
const r = deudaSocios({ asientos, lineas, gastos, aportaciones, reembolsos });
prueba('el gasto repartido va a los tres aunque la línea diga «Peri»', () => {
  assert.equal(socio(r, 'socio_peri').desglose.gastos, 210); // 200 del alquiler + 10 de las clemas
  assert.equal(socio(r, 'socio_nico').desglose.gastos, 300); // 200 + 90 + 10
  assert.equal(socio(r, 'socio_guzman').desglose.gastos, 210);
});
prueba('aportaciones, fianza, acta y devoluciones', () => {
  assert.deepEqual(socio(r, 'socio_peri').desglose, { gastos: 210, aportaciones: 850, otros: 0, capitalizado: -400, devuelto: -100 });
  assert.deepEqual(socio(r, 'socio_nico').desglose, { gastos: 300, aportaciones: 350, otros: 0, capitalizado: -400, devuelto: -21 });
  assert.deepEqual(socio(r, 'socio_guzman').desglose, { gastos: 210, aportaciones: 350, otros: 0, capitalizado: -400, devuelto: 0 });
});
prueba('saldos = la 551 (el cierre y la apertura no cuentan)', () => {
  assert.equal(socio(r, 'socio_peri').saldo551, 560);
  assert.equal(socio(r, 'socio_nico').saldo551, 229);
  assert.equal(socio(r, 'socio_guzman').saldo551, 160);
  const saldoCuenta = lineas.filter(l => l.cuenta === '551').reduce((t, l) => t + l.haber - l.debe, 0);
  assert.equal(r.total551, Math.round(saldoCuenta * 100) / 100);
  assert.equal(r.sinAsignar.length, 0);
});
prueba('lo apuntado en Socios sin asiento se suma o se resta aparte', () => {
  assert.deepEqual(r.gastosSinAsiento.map(g => g.id), [5]);
  assert.deepEqual(r.aportacionesSinAsiento.map(a => a.id), [12]); // la 11 es la fianza, ya en su asiento
  assert.deepEqual(r.reembolsosSinAsiento.map(x => x.id), [22]);
  assert.deepEqual(r.asientoDeReembolso, { 20: 'BAN-125', 21: 'REE-21' });
  assert.equal(socio(r, 'socio_guzman').pendiente, 300); // 160 + 40 del gasto + 100 de la aportación
  assert.equal(socio(r, 'socio_nico').pendiente, 199); // 229 − 30 del bizum
  assert.equal(socio(r, 'socio_peri').pendiente, 560);
  assert.equal(r.totalPendiente, 1059);
});
prueba('apuntes por socio, con el reparto marcado', () => {
  const a = socio(r, 'socio_nico').apuntes;
  assert.equal(a[0].referencia, 'FIANZA-LOCAL');
  const alquiler = a.find(x => x.referencia === 'GAS-1');
  assert.equal(alquiler.importe, 200);
  assert.equal(alquiler.parcial, true);
  assert.equal(alquiler.total, 600);
  assert.equal(alquiler.origen, 'reparto');
  assert.equal(a.find(x => x.referencia === 'BAN-125').origen, 'asiento');
});
prueba('un apunte de la 551 sin socio se avisa aparte', () => {
  const r2 = deudaSocios({ asientos: [...asientos, { id: 'x', fecha: '2026-07-01', numero: 'A99', concepto: 'Ajuste', referencia: 'AJ-1' }], lineas: [...lineas, { asiento_id: 'x', cuenta: '551', concepto: 'Cuenta corriente con socios y administradores', debe: 0, haber: 12 }], gastos, aportaciones, reembolsos });
  assert.equal(r2.sinAsignar.length, 1);
  assert.equal(r2.sinAsignar[0].importe, 12);
  assert.equal(r2.total551, r.total551 + 12);
});
prueba('¿ya tiene asiento este reembolso?', () => {
  const datos = { asientos, lineas, gastos, aportaciones, reembolsos };
  assert.equal(asientoDeUnReembolso({ id: 99, socio_clave: 'socio_nico', fecha: '2026-05-13', importe: 21 }, { ...datos, reembolsos: [] }), 'BAN-125');
  assert.equal(asientoDeUnReembolso({ id: 99, socio_clave: 'socio_nico', fecha: '2026-05-13', importe: 21 }, datos), null); // ese pago ya es del reembolso 20
  assert.equal(asientoDeUnReembolso({ id: 99, socio_clave: 'socio_peri', fecha: '2026-05-11', importe: 21 }, { ...datos, reembolsos: [] }), null); // otro socio
  assert.equal(asientoDeUnReembolso({ id: 99, socio_clave: 'socio_nico', fecha: '2026-06-30', importe: 21 }, { ...datos, reembolsos: [] }), null); // más de 6 días
});
prueba('sin datos no falla', () => {
  const v = deudaSocios();
  assert.equal(v.total551, 0);
  assert.equal(v.socios.length, 3);
});

console.log('Contabilizar el banco con reembolsos (tesoreria.js)');
{
  const B = { asientos: [], lineas: [] };
  let k = 0;
  const asi = (fecha, referencia, ls) => { const id = `b${++k}`; B.asientos.push({ id, fecha, numero: `B${k}`, concepto: referencia, referencia }); ls.forEach(l => B.lineas.push({ asiento_id: id, ...l })); };
  const reem = [
    { id: 30, socio_clave: 'socio_nico', fecha: '2026-11-15', importe: 300, metodo: 'transferencia' },
    { id: 31, socio_clave: 'socio_peri', fecha: '2026-11-20', importe: 30, metodo: 'bizum' },
    { id: 32, socio_clave: 'socio_guzman', fecha: '2026-11-03', importe: 50, metodo: 'transferencia' },
    { id: 33, socio_clave: 'socio_nico', fecha: '2026-11-05', importe: 70, metodo: 'transferencia' }, // no sale en el banco
    { id: 34, socio_clave: 'socio_peri', fecha: '2026-11-06', importe: 20, metodo: 'efectivo' }, // en mano: no va al banco
  ];
  reem.forEach(r => asi(r.fecha, `REE-${r.id}`, lineasReembolso(r.importe, r.socio_clave, r.metodo)));
  // el pago de 50 € a Guzmán ya estaba contabilizado desde el banco (BAN-) → dos veces
  asi('2026-11-03', 'BAN-3', [{ cuenta: '551', concepto: 'C/C con socios - Guzmán', debe: 50, haber: 0 }, { cuenta: '572', concepto: 'Bancos', debe: 0, haber: 50 }]);
  const movs = [
    { id: 1, fecha: '2026-11-01', importe: 1000, concepto: 'TRANSFERENCIA RECIBIDA CLIENTE', saldo: 1000 },
    { id: 2, fecha: '2026-11-16', importe: -300, concepto: 'TRANSFERENCIAS // TRANSFERENCIA REALIZADA // NICOLAS BUSTAMANTE', saldo: 700 },
    { id: 3, fecha: '2026-11-03', importe: -50, concepto: 'TRANSFERENCIA REALIZADA // GUZMAN', saldo: 950 },
    { id: 4, fecha: '2026-11-21', importe: -30, concepto: 'BIZUM ENVIADO', saldo: 670 },
    { id: 5, fecha: '2026-11-21', importe: -45, concepto: 'BIZUM ENVIADO', saldo: 625 },
    { id: 6, fecha: '2026-12-10', importe: -9, concepto: 'COMISION MANTENIMIENTO', saldo: 616 },
  ].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const plan = planContabilizarBanco({ movs, gastos: [], aportaciones: [], reembolsos: reem, asientos: B.asientos, lineas: B.lineas, socios: ['bustamante', 'domecq', 'guzman'] });
  const fila = (id) => plan.filas.find(f => f.mov.id === id);
  prueba('la transferencia a Nico es su reembolso (no se propone otra vez)', () => {
    assert.equal(fila(2).estado, 'reembolso');
    assert.equal(fila(2).reembolso.id, 30);
    assert.equal(fila(2).neto572, -300);
  });
  prueba('un Bizum sin nombre se casa por importe y fecha', () => {
    assert.equal(fila(4).estado, 'reembolso');
    assert.equal(fila(4).reembolso.id, 31);
    assert.equal(fila(5).estado, 'proponer'); // 45 € no es ningún reembolso
  });
  prueba('pago contabilizado desde el banco y con su reembolso: aviso de duplicado', () => {
    assert.equal(fila(3).estado, 'asiento');
    assert.ok(fila(3).duplicado);
    assert.deepEqual(fila(3).duplicado.refs, ['REE-32']);
    assert.ok(plan.revisar.some(x => x.tipo === 'duplicado' && x.mov?.id === 3));
  });
  prueba('reembolso por banco que no sale en el BBVA (el de caja no)', () => {
    const r = plan.revisar.filter(x => x.tipo === 'reembolso_sin_salida');
    assert.deepEqual(r.map(x => x.ref), ['REE-33']);
  });
  prueba('sin reembolsos, el plan sigue como antes', () => {
    const antes = planContabilizarBanco({ movs, gastos: [], aportaciones: [], asientos: [], lineas: [], socios: ['bustamante', 'domecq', 'guzman'] });
    assert.equal(antes.filas.find(f => f.mov.id === 2).estado, 'proponer');
    assert.equal(antes.filas.find(f => f.mov.id === 2).cuenta, '551');
  });
}

console.log(`\n✅ ${pruebas} pruebas superadas`);
