// Pruebas de src/agendaComercial.js (V144): node scripts/probar-agenda-comercial.mjs
import assert from 'node:assert/strict';
import { agendaComercial, seguimientoLead, enlaceWhatsApp, enlaceIr, rutaMoto } from '../src/agendaComercial.js';
import { saludClientes } from '../src/saludClientes.js';

let ok = 0;
const prueba = (nombre, fn) => { fn(); ok++; console.log('✓', nombre); };
const HOY = '2026-12-16';

prueba('un lead con local sale una sola vez, con el punto del local', () => {
  const a = agendaComercial({
    hoy: HOY,
    leads: [{ id: 1, nombre: 'Sumo', estado: 'interesado' }],
    leadActividades: [{ id: 10, lead_id: 1, tipo: 'llamada', fecha: '2026-12-10T10:00:00Z', proxima_fecha: '2026-12-15', proximo_paso: 'Llevar muestra' }],
    locales: [{ id: 5, nombre: 'Sumo', lead_id: 1, lat: 40.4, lng: -3.7, estado: 'interesado' }],
  });
  assert.equal(a.hoy.length, 1);
  assert.equal(a.hoy[0].origen, 'lead');
  assert.equal(a.hoy[0].local_id, 5);
  assert.deepEqual(a.hoy[0].punto, { lat: 40.4, lng: -3.7 });
  assert.equal(a.hoy[0].accion, 'Llevar muestra');
  assert.equal(a.hoy[0].atraso, 1);
  assert.equal(a.porLocal[5].k, 'l1');
});

prueba('la visita del local posterior a la última gestión del lead manda', () => {
  const s = seguimientoLead({ id: 1 }, [{ id: 1, lead_id: 1, tipo: 'llamada', fecha: '2026-12-01T10:00:00Z', proxima_fecha: '2026-12-05' }],
    { ultima_visita: '2026-12-12T11:00:00Z', proxima_accion: '2026-12-20', proxima_accion_nota: 'Hablar con el chef' });
  assert.equal(s.fecha, '2026-12-20');
  assert.equal(s.desde, 'local');
  assert.equal(s.paso, 'Hablar con el chef');
});

prueba('los cambios de estado no cuentan como gestión', () => {
  const s = seguimientoLead({ id: 1 }, [
    { id: 2, lead_id: 1, tipo: 'cambio_estado', fecha: '2026-12-14T10:00:00Z' },
    { id: 1, lead_id: 1, tipo: 'visita', fecha: '2026-12-10T10:00:00Z', proxima_fecha: '2026-12-18' },
  ]);
  assert.equal(s.fecha, '2026-12-18');
  assert.equal(s.gestiones, 1);
});

prueba('cubos: hoy, semana, sin fecha, nuevos y lejanos fuera', () => {
  const a = agendaComercial({
    hoy: HOY,
    leads: [
      { id: 1, nombre: 'A', estado: 'contactado', proximo_seguimiento: '2026-12-16' },
      { id: 2, nombre: 'B', estado: 'contactado', proximo_seguimiento: '2026-12-20' },
      { id: 3, nombre: 'C', estado: 'interesado' },
      { id: 4, nombre: 'D', estado: 'nuevo' },
      { id: 5, nombre: 'E', estado: 'contactado', proximo_seguimiento: '2027-02-01' },
      { id: 6, nombre: 'F', estado: 'perdido', proximo_seguimiento: '2026-12-01' },
    ],
    leadActividades: [{ id: 1, lead_id: 3, tipo: 'llamada', fecha: '2026-12-01T10:00:00Z' }],
  });
  assert.deepEqual(a.hoy.map(i => i.nombre), ['A']);
  assert.deepEqual(a.semana.map(i => i.nombre), ['B']);
  assert.deepEqual(a.sinFecha.map(i => i.nombre), ['C']);
  assert.deepEqual(a.nuevos.map(i => i.nombre), ['D']);
});

prueba('locales sueltos: volver hoy, interesado sin fecha, pendientes y descartados fuera', () => {
  const a = agendaComercial({
    hoy: HOY,
    locales: [
      { id: 1, nombre: 'Uno', estado: 'volver', proxima_accion: '2026-12-14', lat: 40, lng: -3 },
      { id: 2, nombre: 'Dos', estado: 'interesado' },
      { id: 3, nombre: 'Tres', estado: 'pendiente' },
      { id: 4, nombre: 'Cuatro', estado: 'no_interesa', proxima_accion: '2026-12-10' },
      { id: 5, nombre: 'Cinco', estado: 'visitado', proxima_accion: '2026-12-19' },
    ],
  });
  assert.deepEqual(a.hoy.map(i => i.nombre), ['Uno']);
  assert.equal(a.hoy[0].atraso, 2);
  assert.deepEqual(a.sinFecha.map(i => i.nombre), ['Dos']);
  assert.deepEqual(a.semana.map(i => i.nombre), ['Cinco']);
});

prueba('cliente en riesgo arriba del todo, con su local y sin repetir su lead', () => {
  const pedidos = [];
  for (let i = 0; i < 6; i++) pedidos.push({ id: i, cliente_id: 9, fecha: `2026-10-${String(1 + i * 4).padStart(2, '0')}`, estado: 'entregado', total: 50 });
  const clientes = [{ id: 9, nombre: 'La Huerta', telefono: '600111222' }];
  const salud = saludClientes({ clientes, pedidos, actividades: [], hoy: HOY });
  const a = agendaComercial({
    hoy: HOY, salud, clientes,
    leads: [{ id: 7, nombre: 'La Huerta', estado: 'ganado', convertido_cliente_id: 9 }, { id: 8, nombre: 'Otro', estado: 'contactado', proximo_seguimiento: '2026-12-15' }],
    locales: [{ id: 3, nombre: 'La Huerta', cliente_id: 9, lead_id: 7, lat: 40.1, lng: -3.6 }],
  });
  assert.equal(a.hoy[0].origen, 'cliente');
  assert.equal(a.hoy[0].estado, 'riesgo');
  assert.equal(a.hoy[0].local_id, 3);
  assert.equal(a.hoy[0].telefono, '600111222');
  assert.equal(a.hoy.filter(i => i.nombre === 'La Huerta').length, 1);
  assert.equal(a.hoy[1].nombre, 'Otro');
});

prueba('enlaces: WhatsApp solo para móviles, ir y ruta en moto', () => {
  assert.equal(enlaceWhatsApp('+34 600 11 22 33'), 'https://wa.me/34600112233');
  assert.equal(enlaceWhatsApp('91 555 55 55'), null);
  assert.match(enlaceIr({ punto: { lat: 40.4, lng: -3.7 } }), /destination=40\.4%2C-3\.7&travelmode=driving/);
  assert.match(enlaceIr({ direccion: 'Calle Mayor, 1', codigo_postal: '28013' }), /Calle%20Mayor/);
  const r = rutaMoto({ lat: 40, lng: -3 }, [{ punto: { lat: 1, lng: 2 } }, { punto: null }, { punto: { lat: 3, lng: 4 } }]);
  assert.match(r, /origin=40,-3&destination=3,4&waypoints=1%2C2&travelmode=driving/);
});

console.log(`\n${ok} pruebas OK`);
