// V144: pruebas de src/saludClientes.js (node scripts/probar-salud-clientes.mjs)
import assert from 'node:assert/strict';
import { saludClientes, saludCliente, pedidosPorCliente, seguimientoDe, mediana, diasEntre, fechaCorta, fmtDias, ESTADOS_SALUD } from '../src/saludClientes.js';

let ok = 0;
const prueba = (nombre, fn) => { fn(); ok++; console.log('  ✓', nombre); };
const HOY = '2026-12-15';
const menos = (n) => new Date(Date.parse(HOY + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
const cada = (n, desde, veces, total = 50) => Array.from({ length: veces }, (_, i) => ({ fecha_entrega: menos(desde + n * i), total, estado: 'entregado' }));
const uno = (pedidos, extra = {}, actividades = []) => saludCliente({ id: 1, nombre: 'Bar Prueba', ...extra }, pedidosPorCliente(pedidos.map((p, i) => ({ id: i + 1, cliente_id: 1, ...p })))[1] || [], actividades, HOY);

console.log('Salud de clientes (V144)');
prueba('utilidades: mediana, días, fechas', () => {
  assert.equal(mediana([7, 3, 5]), 5);
  assert.equal(mediana([1, 2, 3, 10]), 2.5);
  assert.equal(mediana([]), null);
  assert.equal(diasEntre('2026-11-12', HOY), 33);
  assert.equal(diasEntre('2026-03-28', '2026-03-30'), 2); // cambio de hora
  assert.equal(fechaCorta('2026-12-03'), '03/12');
  assert.equal(fmtDias(7), '7 días');
  assert.equal(fmtDias(3.5), '3,5 días');
  assert.equal(fmtDias(1), '1 día');
});

prueba('semanal al día → sano', () => {
  const s = uno(cada(7, 5, 10));
  assert.equal(s.estado, 'sano');
  assert.equal(s.cada, 7);
  assert.equal(s.diasSinPedir, 5);
  assert.equal(s.aviso, false);
  assert.match(s.motivo, /Pide cada 7 días/);
});

prueba('semanal: 12 días sin pedir → vigilar; 20 → en riesgo (con aviso); 70 → dormido', () => {
  const v = uno(cada(7, 12, 10));
  assert.equal(v.estado, 'vigilar');
  const r = uno(cada(7, 20, 10));
  assert.equal(r.estado, 'riesgo');
  assert.equal(r.aviso, true);
  assert.equal(r.porQue, 'riesgo');
  assert.equal(r.accionFecha, HOY);
  assert.match(r.motivo, /20 días sin pedir y suele pedir cada 7 días/);
  const p = uno(cada(7, 70, 10));
  assert.equal(p.estado, 'perdido');
  assert.equal(p.aviso, false); // un dormido no avisa cada día
});

prueba('el hueco más largo reciente sube el listón del riesgo', () => {
  // cada 7 días pero con un hueco reciente de 20: a los 18 días no está en riesgo todavía
  const pedidos = [...cada(7, 18, 6), { fecha_entrega: menos(18 + 35 + 20), total: 50 }, ...cada(7, 18 + 35 + 20 + 7, 3)];
  const s = uno(pedidos);
  assert.ok(s.limiteRiesgo >= 22, 'límite ' + s.limiteRiesgo);
  assert.equal(s.estado, 'vigilar');
});

prueba('un pedido ya programado lo deja sano', () => {
  const s = uno([...cada(7, 40, 6), { fecha_entrega: menos(-2), total: 50, estado: 'pendiente' }]);
  assert.equal(s.estado, 'sano');
  assert.equal(s.proximo, menos(-2));
  assert.equal(s.aviso, false);
});

prueba('1 o 2 pedidos: nuevo, en riesgo, vigilar y dormido', () => {
  assert.equal(uno([{ fecha_entrega: menos(10), total: 30 }]).estado, 'nuevo');
  const r = uno([{ fecha_entrega: menos(70), total: 31 }]);
  assert.equal(r.estado, 'riesgo');
  assert.match(r.motivo, /Solo ha hecho 1 pedido y lleva 70 días sin repetir/);
  assert.equal(uno([{ fecha_entrega: menos(103), total: 48 }]).estado, 'perdido');
  assert.equal(uno([{ fecha_entrega: menos(60), total: 30 }, { fecha_entrega: menos(25), total: 30 }]).estado, 'vigilar');
  assert.equal(uno([{ fecha_entrega: menos(60), total: 30 }, { fecha_entrega: menos(5), total: 30 }]).estado, 'sano');
});

prueba('sin pedidos, primer pedido programado, inactivo y cancelados', () => {
  assert.equal(uno([]).estado, 'sin_pedidos');
  assert.equal(uno([{ fecha_entrega: menos(-3), total: 30, estado: 'pendiente' }]).estado, 'nuevo');
  const i = uno(cada(7, 40, 6), { activo: false });
  assert.equal(i.estado, 'inactivo');
  assert.equal(i.aviso, false);
  const c = uno([...cada(7, 30, 5), { fecha_entrega: menos(2), total: 99, estado: 'cancelado' }]);
  assert.equal(c.diasSinPedir, 30);
  assert.equal(c.estado, 'riesgo');
});

prueba('caída de compras de más del 40 % → vigilar', () => {
  const antes = cada(7, 60, 9, 100);   // 8 semanas a 100 € (+1 más antiguo: hay 16 semanas de historia)
  const ahora = cada(7, 3, 8, 40);     // últimas 8 semanas a 40 €
  const s = uno([...antes, ...ahora]);
  assert.equal(s.estado, 'vigilar');
  assert.equal(s.tendencia, -0.6);
  assert.match(s.motivo, /60 % menos/);
  // sin historia completa (menos de 16 semanas) no hay tendencia
  assert.equal(uno(cada(7, 3, 8, 40)).tendencia, null);
});

prueba('lo apuntado manda: seguimiento futuro pospone, vencido avisa, contacto reciente calla', () => {
  const pedidos = cada(7, 20, 10);
  const futuro = uno(pedidos, {}, [{ id: 1, cliente_id: 1, fecha: '2026-12-14T10:00:00Z', proximo_paso: 'Llamar al chef', proxima_fecha: '2026-12-18' }]);
  assert.equal(futuro.estado, 'riesgo');
  assert.equal(futuro.aviso, false);
  assert.equal(futuro.pospuesto, true);
  assert.equal(futuro.accion, 'Llamar al chef');
  assert.equal(futuro.accionFecha, '2026-12-18');
  const vencido = uno(cada(7, 3, 10), {}, [{ id: 1, cliente_id: 1, fecha: '2026-12-01T10:00:00Z', proximo_paso: 'Enviar tarifa 2027', proxima_fecha: '2026-12-15' }]);
  assert.equal(vencido.estado, 'sano');
  assert.equal(vencido.aviso, true);
  assert.equal(vencido.porQue, 'seguimiento');
  const reciente = uno(pedidos, {}, [{ id: 2, cliente_id: 1, fecha: '2026-12-12T10:00:00Z', resumen: 'Llamado: vuelve en enero' }]);
  assert.equal(reciente.aviso, false);
  assert.equal(reciente.contactoReciente, true);
  // la última actividad sin fecha borra un seguimiento anterior
  const seg = seguimientoDe([
    { id: 1, fecha: '2026-12-01T10:00:00Z', proxima_fecha: '2026-12-05', proximo_paso: 'x' },
    { id: 2, fecha: '2026-12-10T10:00:00Z', resumen: 'hecho' },
  ], HOY);
  assert.equal(seg.seguimiento, null);
  assert.equal(seg.ultimoContacto, '2026-12-10');
});

prueba('orden: primero los avisos, luego por estado y por lo que compran', () => {
  const r = saludClientes({
    hoy: HOY,
    clientes: [{ id: 1, nombre: 'A sano' }, { id: 2, nombre: 'B riesgo' }, { id: 3, nombre: 'C sin pedidos' }, { id: 4, nombre: 'D vigilar' }],
    pedidos: [
      ...cada(7, 2, 10).map(p => ({ ...p, cliente_id: 1 })),
      ...cada(7, 25, 10).map(p => ({ ...p, cliente_id: 2 })),
      ...cada(7, 12, 10).map(p => ({ ...p, cliente_id: 4 })),
    ],
  });
  assert.deepEqual(r.lista.map(s => s.cliente_id), [2, 4, 3, 1]);
  assert.equal(r.resumen.riesgo, 1);
  assert.equal(r.resumen.sano, 1);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.riesgo[0].cliente_id, 2);
  assert.equal(r.porId[3].estado, 'sin_pedidos');
});

// Datos reales de producción a 15-dic-2026 (fechas de entrega de sus pedidos no cancelados; importes repartidos)
prueba('pedidos reales a 15-dic: La Huerta y Félix en riesgo, Albahaca dormido, Tequendama sin repetir', () => {
  const reales = {
    8: ['09-03'], 9: '06-15 06-19 06-22 06-26 06-29 07-06 07-13 07-20 09-01 09-08 09-15 09-21 09-28 10-05 10-08 10-12 10-17 10-19 10-22 10-23 10-26 10-29 11-02 11-05 11-09 11-12'.split(' '),
    10: '09-05 09-10 09-16 09-24 10-08 10-13 10-20 10-29 11-03 11-11 11-25'.split(' '), 14: '10-01 10-29 11-11 11-24 12-10'.split(' '), 15: ['10-06'],
    17: '10-15 10-22 10-29 11-05 11-12 11-19 11-26 12-03 12-10 12-17'.split(' '), 19: '10-14 10-20 11-04 11-11 11-18 11-25 12-02 12-09 12-16'.split(' '),
  };
  const pedidos = [];
  for (const [cid, fechas] of Object.entries(reales)) fechas.forEach(f => pedidos.push({ cliente_id: Number(cid), fecha_entrega: '2026-' + f, total: 60, estado: '2026-' + f > HOY ? 'pendiente' : 'entregado' }));
  const clientes = [1, 8, 9, 10, 11, 12, 13, 14, 15, 17, 19].map(id => ({ id, nombre: 'C' + id }));
  const r = saludClientes({ clientes, pedidos, hoy: HOY });
  const e = Object.fromEntries(r.lista.map(s => [s.cliente_id, s.estado]));
  assert.deepEqual(e, { 1: 'sin_pedidos', 8: 'perdido', 9: 'riesgo', 10: 'riesgo', 11: 'sin_pedidos', 12: 'sin_pedidos', 13: 'sin_pedidos', 14: 'sano', 15: 'riesgo', 17: 'sano', 19: 'sano' });
  assert.equal(r.porId[9].diasSinPedir, 33);
  assert.equal(r.porId[9].cada, 3);
  assert.equal(r.porId[10].diasSinPedir, 20);
  assert.equal(r.porId[17].proximo, '2026-12-17');
  assert.deepEqual(r.riesgo.map(s => s.cliente_id).sort((a, b) => a - b), [9, 10, 15]);
  for (const s of r.lista) assert.ok(ESTADOS_SALUD[s.estado], s.estado);
  console.log('     ', r.lista.filter(s => s.estado !== 'sin_pedidos').map(s => `${s.nombre}: ${s.estado} (${s.motivo})`).join('\n       '));
});

prueba('datos vacíos o raros no rompen', () => {
  const r = saludClientes({ clientes: [{ id: 1 }, null, { nombre: 'sin id' }], pedidos: [null, { cliente_id: null }, { cliente_id: 1 }], actividades: [null, { cliente_id: 1 }], hoy: HOY });
  assert.equal(r.lista.length, 1);
  assert.equal(r.lista[0].estado, 'sin_pedidos');
  assert.equal(saludClientes().lista.length, 0);
});

console.log(`✅ ${ok} pruebas superadas`);
