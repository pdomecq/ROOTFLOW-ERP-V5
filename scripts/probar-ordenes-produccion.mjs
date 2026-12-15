// V143: pruebas de src/ubicaciones.js y src/ordenesProduccion.js con los racks, variedades y lotes de producción (15/12/2026).
// Ejecutar: node scripts/probar-ordenes-produccion.mjs
import {
  codigoHueco, leerHueco, proponerHuecos, huecosQueSobran, textoPosiciones, agruparHuecos, resumenHuecos, celdasRack,
  faseDeLote, ocupacionRacks, repartirBandejas,
} from '../src/ubicaciones.js';
import {
  buscarVariedad, planificarOrden, textoResultado, agendaProduccion, partirOrdenes, palabrasANumeros, variedadesActivas,
  codigosCompactos, sumarDias, huecosDelPlan,
} from '../src/ordenesProduccion.js';

let ok = 0, mal = 0;
const prueba = (nombre, cond, extra = '') => { if (cond) { ok++; } else { mal++; console.log('❌', nombre, extra); } };
const igual = (nombre, a, b) => prueba(nombre, JSON.stringify(a) === JSON.stringify(b), `\n   esperado ${JSON.stringify(b)}\n   obtenido ${JSON.stringify(a)}`);

// ── Datos de producción ──
const racks = [
  { id: 1, codigo: 'A', nombre: null, tipo: 'crecimiento', num_baldas: 4, bandejas_por_balda: 8, orden: 1, activo: true },
  { id: 2, codigo: 'B', nombre: null, tipo: 'crecimiento', num_baldas: 4, bandejas_por_balda: 4, orden: 2, activo: true },
  { id: 3, codigo: 'C', nombre: null, tipo: 'crecimiento', num_baldas: 4, bandejas_por_balda: 4, orden: 3, activo: true },
  { id: 4, codigo: 'GA', nombre: 'RACK MADERA', tipo: 'germinacion', num_baldas: 3, bandejas_por_balda: 3, orden: 4, activo: true },
  { id: 5, codigo: 'GB', nombre: 'RACK METAL PEQUEÑO', tipo: 'germinacion', num_baldas: 4, bandejas_por_balda: 2, orden: 5, activo: true },
  { id: 6, codigo: 'GC', nombre: 'RACK METAL GRANDE', tipo: 'crecimiento', num_baldas: 5, bandejas_por_balda: 3, orden: 6, activo: true },
];
const V = (id, nombre, g, l, c, gb) => ({ id, nombre, dias_germinacion: g, dias_luz: l, dias_crecimiento: c, gramos_por_bandeja: gb, gramos_produccion_por_tray: gb });
const variedades = [
  V(1, 'Rabano verde', 3, 3, 6, 190), V(2, 'Mostaza', 3, 3, 7, 200), V(3, 'Guisante', 3, 10, 10, 100), V(4, 'Albahaca', 6, 12, 18, 100),
  V(8, 'Cilantro', 6, 9, 15, 135), V(9, 'Albahaca Morada', 6, 9, 18, 100), V(10, 'Rabano Pink', 3, 2, 5, 200), V(11, 'Rabano Red', 3, 10, 6, 245),
  V(12, 'Remolacha Amarilla', 3, 10, 13, 125), V(13, 'Remolacha Roja', 3, 10, 13, 125), V(14, 'Amaranto Rojo', 3, 10, 13, 145),
  V(15, 'Cebolla Barbra', 3, 10, 10, 220), V(17, 'Tatsoi', 3, 10, 10, 180), V(18, 'Rucula', 3, 10, 9, 160), V(19, 'Brocoli', 3, 10, 7, 190),
  V(20, 'Rábano Daikon', 3, 10, 7, 245), V(21, 'Nasturtium', 3, 10, 10, 100), V(22, 'Rabano', 3, 10, 10, 100), V(23, 'Transporte', 1, 1, 1, 1),
  V(24, 'Micromezclum Standard', 3, 6, 10, 100), V(25, 'Cebollino ', 3, 5, 11, 80), V(26, 'Kale', 3, 10, 8, 100), V(27, 'Acedera', 3, 10, 10, 25),
];
const productos = variedades.filter(v => v.id !== 23).map(v => ({ id: 100 + v.id, nombre: `${v.nombre.trim()} 30g`, variedad_id: v.id, estado_inventario: 'empaquetado' }));
const L = (id, variedad_id, bandejas, fecha_siembra, fecha_cosecha_prevista, extra = {}) => ({ id, variedad_id, bandejas, fecha_siembra, fecha_cosecha_prevista, estado: 'sembrado', fase: 'germinacion', fecha_germinacion_inicio: fecha_siembra, dias_germinacion: 3, dias_crecimiento: 7, gramos_estimados: bandejas * (variedades.find(v => v.id === variedad_id).gramos_por_bandeja), codigo: null, ...extra });
const lotes = [
  L(56, 4, 10, '2026-08-13', '2026-08-31', { estado: 'cosechado', fase: 'cosechado', fecha_cosecha_real: '2026-08-31' }),
  L(57, 8, 15, '2026-08-17', '2026-09-01', { estado: 'cosechado', fase: 'cosechado' }),
  L(58, 4, 10, '2026-08-17', '2026-09-04', { estado: 'cosechado', fase: 'cosechado' }),
  L(103, 8, 145, '2026-11-22', '2026-12-07', { estado: 'cosechado', fase: 'cosechado' }),
  L(104, 21, 1, '2026-11-29', '2026-12-09', { estado: 'cosechado', fase: 'cosechado' }),
  L(105, 27, 1, '2026-11-29', '2026-12-09', { estado: 'cosechado', fase: 'cosechado' }),
  L(106, 3, 1, '2026-12-14', '2026-12-24'), L(107, 14, 1, '2026-12-15', '2026-12-28'), L(108, 4, 1, '2026-12-15', '2027-01-02'),
  L(109, 13, 1, '2026-12-15', '2026-12-28'), L(110, 26, 1, '2026-12-15', '2026-12-23'), L(111, 2, 1, '2026-12-15', '2026-12-22'),
  L(112, 19, 1, '2026-12-15', '2026-12-22'), L(113, 11, 6, '2026-12-15', '2026-12-21'), L(114, 1, 6, '2026-12-15', '2026-12-21'),
  L(90, 22, 4, '2026-11-01', '2026-11-11', { estado: 'cosechado', fase: 'cosechado' }), L(91, 20, 2, '2026-09-08', '2026-09-15', { estado: 'cosechado', fase: 'cosechado' }),
];
const B = (lote_id, rack, balda, posicion) => { const r = racks.find(x => x.codigo === rack); return { lote_id, rack_id: r.id, rack_codigo: rack, balda, posicion, codigo_ubicacion: codigoHueco(rack, balda, posicion) }; };
const loteBandejas = [
  B(106, 'B', 1, 1), B(107, 'B', 1, 2), B(108, 'B', 1, 3), B(109, 'B', 1, 4), B(110, 'B', 2, 1), B(111, 'B', 2, 2), B(112, 'B', 2, 3),
  B(113, 'B', 2, 4), B(113, 'B', 3, 1), B(113, 'B', 3, 2), B(113, 'B', 3, 3), B(113, 'B', 3, 4), B(113, 'B', 4, 1),
  B(114, 'C', 1, 1), B(114, 'C', 1, 2), B(114, 'C', 1, 3), B(114, 'C', 1, 4), B(114, 'C', 2, 1), B(114, 'C', 2, 2),
];
const HOY = '2026-12-15';
const ctx = (extra = {}) => ({ hoy: HOY, racks, variedades, productos, lotes, loteBandejas, ...extra });
const cods = hs => hs.map(h => h.codigo);

// ── ubicaciones.js ──
igual('código de hueco', codigoHueco('B', 2, 3), 'B-2-3');
igual('leer hueco «b-2-3»', leerHueco('b-2-3', racks)?.codigo, 'B-2-3');
igual('leer hueco «GA 1 2»', leerHueco('GA 1 2', racks)?.codigo, 'GA-1-2');
igual('leer hueco que no existe (balda 4 de GA)', leerHueco('ga-4-1', racks), null);
igual('leer hueco de un rack que no existe', leerHueco('z-1-1', racks), null);
igual('posiciones seguidas', textoPosiciones([1, 2, 3, 5]), '1 a 3 y 5');
igual('posiciones sueltas', textoPosiciones([1, 3]), '1 y 3');
igual('dos seguidas', textoPosiciones([1, 2]), '1, 2');
igual('agrupar huecos', agruparHuecos(loteBandejas.filter(b => b.lote_id === 113), racks).map(g => g.texto),
  ['Rack B · balda 2 · hueco 4', 'Rack B · balda 3 · huecos 1 a 4', 'Rack B · balda 4 · hueco 1']);
igual('resumen como el formulario', resumenHuecos(loteBandejas.filter(b => b.lote_id === 113), racks), 'B-2-4 … B-4-1 (6)');
igual('compactos', codigosCompactos(loteBandejas.filter(b => b.lote_id === 113), racks), 'B-2-4 · B-3-1 a 4 · B-4-1');
let p = proponerHuecos({ racks, loteBandejas, bandejas: 2, fase: 'germinacion' });
igual('2 bandejas a germinar → primer tramo de GA', cods(p.huecos), ['GA-1-1', 'GA-1-2']);
p = proponerHuecos({ racks, loteBandejas, bandejas: 6, fase: 'germinacion' });
igual('6 bandejas a germinar → GA entero por baldas', cods(p.huecos), ['GA-1-1', 'GA-1-2', 'GA-1-3', 'GA-2-1', 'GA-2-2', 'GA-2-3']);
p = proponerHuecos({ racks, loteBandejas, bandejas: 20, fase: 'germinacion' });
prueba('20 bandejas no caben en germinación (17 huecos)', p.huecos.length === 17 && p.faltan === 3 && p.avisos.some(a => a.startsWith('⚠️')), JSON.stringify(p));
p = proponerHuecos({ racks, loteBandejas, bandejas: 6, fase: 'crecimiento' });
igual('6 bandejas a luz → tramo de A balda 1', cods(p.huecos), ['A-1-1', 'A-1-2', 'A-1-3', 'A-1-4', 'A-1-5', 'A-1-6']);
p = proponerHuecos({ racks, loteBandejas, bandejas: 3, fase: 'crecimiento', rack: racks[1] });
igual('rack B pedido: los 3 libres de arriba', cods(p.huecos), ['B-4-2', 'B-4-3', 'B-4-4']);
p = proponerHuecos({ racks, loteBandejas, bandejas: 2, fase: 'germinacion', rack: racks[2] });
prueba('germinar en un rack de luz avisa', p.avisos.length === 1 && cods(p.huecos).join() === 'C-2-3,C-2-4', JSON.stringify(p));
p = proponerHuecos({ racks, loteBandejas, bandejas: 3, fase: 'crecimiento', desde: leerHueco('c-3-3', racks) });
igual('empezar en C-3-3', cods(p.huecos), ['C-3-3', 'C-3-4', 'C-4-1']);
p = proponerHuecos({ racks, loteBandejas, bandejas: 6, fase: 'crecimiento', rack: racks[1], ignorarLotes: [113] });
igual('mover el 113 dentro de B: sus huecos cuentan como libres', cods(p.huecos), ['B-2-4', 'B-3-1', 'B-3-2', 'B-3-3', 'B-3-4', 'B-4-1']);
const racksApilados = racks.map(r => (r.codigo === 'GA' ? { ...r, bandejas_por_hueco: 5 } : r));
p = proponerHuecos({ racks: racksApilados, loteBandejas, bandejas: 12, fase: 'germinacion' });
igual('apiladas de 5 en 5: 12 bandejas en 3 huecos', cods(p.huecos), ['GA-1-1', 'GA-1-2', 'GA-1-3']);
igual('reparto de bandejas apiladas', repartirBandejas(p.huecos, 12).map(h => h.bandejas), [5, 5, 2]);
igual('merma de 2 en el 114: se liberan los 2 últimos', huecosQueSobran(lotes.find(l => l.id === 114), loteBandejas, racks, 2), ['C-2-1', 'C-2-2']);
const filasB = celdasRack(racks[1], loteBandejas);
prueba('mapa del rack: balda de arriba primero', filasB[0].balda === 4 && filasB[3].balda === 1 && filasB[0].celdas[0].lote_id === 113 && filasB[0].celdas[1].lote_id === null);
igual('ocupación', ocupacionRacks(racks, loteBandejas).map(o => `${o.rack.codigo}:${o.libres}/${o.total}`), ['A:32/32', 'B:3/16', 'C:10/16', 'GA:9/9', 'GB:8/8', 'GC:15/15']);
igual('fase de lotes antiguos', [faseDeLote({ estado: 'sembrado', fase: 'siembra' }), faseDeLote({ estado: 'creciendo', fase: 'siembra' }), faseDeLote({ estado: 'cosechado', fase: 'siembra' }), faseDeLote({ estado: 'sembrado', fase: 'crecimiento' })],
  ['germinacion', 'crecimiento', 'cosechado', 'crecimiento']);

// ── texto ──
igual('números en letra', palabrasANumeros('pasar a luz el ciento seis, mil trescientos cincuenta gramos, treinta y dos bandejas, media docena'), 'pasar a luz el 106, 1350 gramos, 32 bandejas, 6');
igual('«un lote» no es un número', palabrasANumeros('un lote de mostaza con una bandeja'), 'un lote de mostaza con 1 bandeja');
igual('partir órdenes', partirOrdenes('Sembrar 6 de mostaza y pasar a luz el 106; cosechar el 113\ndónde está el 114'),
  ['sembrar 6 de mostaza', 'pasar a luz el 106', 'cosechar el 113', 'donde esta el 114']);

// ── variedades ──
const activas = variedadesActivas(lotes, HOY);
const bv = t => buscarVariedad(t, variedades, { activas });
prueba('«rábano» es ambiguo: pregunta', bv('rábano').opciones?.length === 5 && bv('rábano').opciones.slice(0, 4).map(v => v.id).sort((a, b) => a - b).join() === '1,11,20,22', JSON.stringify(bv('rábano')));
igual('«rábano verde»', bv('rábano verde').variedad?.id, 1);
igual('«rábanos rojos» = Rabano Red', bv('rábanos rojos').variedad?.id, 11);
igual('«albahaca» = la que se siembra (no la morada)', [bv('albahaca').variedad?.id, bv('albahaca').otras?.map(v => v.id)], [4, [9]]);
igual('«albahaca morada»', bv('albahaca morada').variedad?.id, 9);
igual('«remolacha» = la roja (la amarilla no se siembra)', bv('remolacha').variedad?.id, 13);
igual('«cebolla» no es cebollino', bv('cebolla').variedad?.id, 15);
igual('«cebollino» (con espacio al final en la BD)', bv('cebollino').variedad?.id, 25);
igual('«guisantes»', bv('guisantes').variedad?.id, 3);
igual('«mostasa» (mal escrito)', bv('mostasa').variedad?.id, 2);
igual('«capuchina» = Nasturtium', bv('capuchina').variedad?.id, 21);
igual('«brócolis»', bv('brócolis').variedad?.id, 19);
igual('«#22»', bv('#22').variedad?.id, 22);
igual('«transporte» no es una variedad', bv('transporte').variedad, undefined);
igual('«zanahoria» no existe', bv('zanahoria'), {});

// ── sembrar ──
let plan = planificarOrden('Sembrar 6 bandejas de rábano verde y 4 de mostaza', ctx());
prueba('sembrar dos variedades: se puede confirmar', plan.puedeConfirmar && plan.operaciones.length === 2, plan.resumen);
igual('rábano verde → GA', plan.operaciones[0].huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`), ['4-1-1', '4-1-2', '4-1-3', '4-2-1', '4-2-2', '4-2-3']);
igual('mostaza → GB (GA ya no tiene 4 seguidos… ni 4 libres en un rack)', plan.operaciones[1].huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`), ['5-1-1', '5-1-2', '5-2-1', '5-2-2']);
igual('datos del lote nuevo', (({ variedad_id, producto_id, bandejas, fecha_siembra, fecha_cosecha_prevista, fase, dias_germinacion, gramos_estimados }) => ({ variedad_id, producto_id, bandejas, fecha_siembra, fecha_cosecha_prevista, fase, dias_germinacion, gramos_estimados }))(plan.operaciones[0]),
  { variedad_id: 1, producto_id: 101, bandejas: 6, fecha_siembra: HOY, fecha_cosecha_prevista: '2026-12-21', fase: 'germinacion', dias_germinacion: 3, gramos_estimados: 1140 });
prueba('texto: dónde va cada bandeja', plan.resumen.includes('📍 Rack GA · balda 1 · huecos 1 a 3') && plan.resumen.includes('📍 Rack GB · balda 2 · huecos 1, 2') && plan.resumen.includes('☀️ A luz: vie 18/12'), plan.resumen);
let txt = textoResultado(plan, { ok: true, resultados: [{ tipo: 'sembrar', lote_id: 115 }, { tipo: 'sembrar', lote_id: 116 }] }, ctx(), { ahora: '15/12 13:40' });
prueba('respuesta final con el número de lote', txt.startsWith('✅ Apuntado en el ERP · 15/12 13:40') && txt.includes('🌱 L-115 · Rabano verde · 6 bandejas') && txt.includes('🌱 L-116 · Mostaza · 4 bandejas'), txt);
igual('mapa del plan', [...huecosDelPlan(plan).destino].slice(0, 2), ['4-1-1', '4-1-2']);

plan = planificarOrden('sembrar 6 rabano', ctx());
prueba('«sembrar 6 rabano» pregunta cuál y no deja confirmar', !plan.puedeConfirmar && plan.preguntas.length === 1 && plan.preguntas[0].includes('Rabano verde (#1)'), plan.resumen);
plan = planificarOrden('sembrar 6 #1', ctx());
igual('«sembrar 6 #1»', plan.operaciones[0]?.variedad_id, 1);
plan = planificarOrden('sembrar mostaza', ctx());
prueba('sin cantidad: pregunta', plan.preguntas.length === 1 && !plan.puedeConfirmar);
plan = planificarOrden('sembrar mostaza, 6 bandejas', ctx());
igual('«mostaza, 6 bandejas»', [plan.operaciones[0]?.variedad_id, plan.operaciones[0]?.bandejas], [2, 6]);
plan = planificarOrden('sembrar 500 g de kale', ctx());
prueba('500 g de kale = 5 bandejas', plan.operaciones[0]?.bandejas === 5 && plan.avisos.some(a => a.includes('500 g de Kale son 5 bandejas')), plan.resumen);
plan = planificarOrden('sembrar 4 mostaza en el rack B', ctx());
prueba('rack B pedido: 3 huecos y aviso de 1 sin hueco', plan.operaciones[0]?.huecos.length === 3 && plan.avisos.some(a => a.startsWith('⚠️')) && plan.puedeConfirmar, plan.resumen);
plan = planificarOrden('sembrar 2 mostaza en GB', ctx());
igual('«en GB»', plan.operaciones[0]?.huecos.map(h => h.rack_id), [5, 5]);
plan = planificarOrden('sembrar 2 mostaza a partir del hueco gb-3-1', ctx());
igual('desde GB-3-1', plan.operaciones[0]?.huecos.map(h => `${h.balda}-${h.posicion}`), ['3-1', '3-2']);
plan = planificarOrden('he sembrado 2 de mostaza ayer', ctx());
igual('ayer', plan.operaciones[0]?.fecha_siembra, '2026-12-14');
plan = planificarOrden('hoy he sembrado 2 de mostaza', ctx());
prueba('«hoy he sembrado…» es una siembra, no la agenda', plan.operaciones[0]?.tipo === 'sembrar', plan.resumen);
plan = planificarOrden('sembrar 2 mostaza el 12/12', ctx());
igual('fecha dd/mm', plan.operaciones[0]?.fecha_siembra, '2026-12-12');
plan = planificarOrden('sembrar 2 mostaza mañana', ctx());
prueba('mañana no', !plan.puedeConfirmar && plan.errores.length === 1);
plan = planificarOrden('sembrar 4 bandejas de mostaza directamente en luz', ctx());
igual('sembrar ya en luz', [plan.operaciones[0]?.fase, plan.operaciones[0]?.fecha_siembra, plan.operaciones[0]?.huecos[0].rack_id], ['crecimiento', '2026-12-12', 1]);
plan = planificarOrden('sembrar 9 bandejas de mostaza y 9 de guisante', ctx());
prueba('las órdenes de un mismo mensaje no se pisan los huecos', plan.operaciones[0].huecos.every(h => h.rack_id === 4) && plan.operaciones[1].huecos.length === 8 && plan.operaciones[1].huecos.every(h => h.rack_id === 5), plan.resumen);
plan = planificarOrden('sembrar 12 mostaza', ctx({ racks: racksApilados }));
igual('apiladas de 5: 12 bandejas en 3 huecos de GA', plan.operaciones[0]?.huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`), ['4-1-1', '4-1-2', '4-1-3']);
plan = planificarOrden('sembrar 4 mostaza para el pedido 321', ctx());
igual('pedido', plan.operaciones[0]?.pedido_id, 321);
plan = planificarOrden('crear un lote de mostaza con 3 bandejas', ctx());
igual('«crear un lote de mostaza con 3 bandejas»', [plan.operaciones[0]?.variedad_id, plan.operaciones[0]?.bandejas], [2, 3]);

// ── pasar a luz ──
plan = planificarOrden('pasar a luz el 113', ctx());
prueba('113 ya está en un rack de luz (B): se queda en su sitio', plan.puedeConfirmar && plan.pasos[0].enSitio && plan.operaciones[0].huecos.length === 6 && plan.operaciones[0].huecos.every(h => h.rack_id === 2), plan.resumen);
prueba('avisa de que lleva 0 días germinando', plan.avisos.some(a => a.includes('lleva 0 días germinando y suele necesitar 3')), plan.avisos.join('\n'));
plan = planificarOrden('pasar a luz el 113 al rack A', ctx());
igual('113 al rack A: tramo de 6 en la balda 1', plan.operaciones[0]?.huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`), ['1-1-1', '1-1-2', '1-1-3', '1-1-4', '1-1-5', '1-1-6']);
prueba('texto: de dónde sale', plan.resumen.includes('↩️ Sácalas de B-2-4 · B-3-1 a 4 · B-4-1') && plan.resumen.includes('📍 Rack A · balda 1 · huecos 1 a 6'), plan.resumen);
const conGerminando = ctx({ lotes: [...lotes, L(120, 2, 2, '2026-12-12', '2026-12-19')], loteBandejas: [...loteBandejas, B(120, 'GA', 1, 1), B(120, 'GA', 1, 2)] });
plan = planificarOrden('pasar a luz el 120', conGerminando);
prueba('lote en germinación (GA) → a luz en A', plan.puedeConfirmar && plan.operaciones[0].huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`).join() === '1-1-1,1-1-2' && plan.pasos[0].desde.length === 2 && plan.avisos.length === 0, plan.resumen);
plan = planificarOrden('pasar a luz la mostaza y el guisante', ctx());
igual('por variedad: sus lotes en germinación', plan.operaciones.map(o => o.lote_id), [111, 106]);
plan = planificarOrden('pasar a luz un lote de mostaza', ctx());
igual('«un lote de mostaza»', plan.operaciones.map(o => o.lote_id), [111]);
plan = planificarOrden('he puesto en luz el 107', ctx());
igual('«he puesto en luz el 107»', [plan.operaciones[0]?.tipo, plan.operaciones[0]?.lote_id], ['luz', 107]);
plan = planificarOrden('pasar a luz el 106, 107 y 108', ctx());
igual('lista de lotes', plan.operaciones.map(o => o.lote_id), [106, 107, 108]);
plan = planificarOrden('pasar a luz todo lo que toca', ctx({ hoy: '2026-12-18' }));
igual('todo lo que toca el 18/12 (la albahaca necesita 6 días)', plan.operaciones.map(o => o.lote_id).sort((a, b) => a - b), [106, 107, 109, 110, 111, 112, 113, 114]);
plan = planificarOrden('pasar a luz 4 bandejas de cilantro', ctx());
prueba('variedad sin lote germinando + bandejas → alta ya en luz', plan.operaciones[0]?.tipo === 'sembrar' && plan.operaciones[0].fase === 'crecimiento' && plan.operaciones[0].fecha_siembra === '2026-12-09' && plan.operaciones[0].huecos[0].rack_id === 1 && plan.avisos.some(a => a.includes('No había ningún lote de Cilantro')), plan.resumen);
plan = planificarOrden('pasar a luz el cilantro', ctx());
prueba('variedad sin lote germinando y sin bandejas → pregunta', plan.preguntas.length === 1 && !plan.puedeConfirmar, plan.resumen);
plan = planificarOrden('pasar a luz el 999', ctx());
prueba('lote que no existe', plan.errores.some(e => e.includes('L-999')) && !plan.puedeConfirmar);
const yaEnLuz = ctx({ lotes: lotes.map(l => (l.id === 113 ? { ...l, estado: 'creciendo', fase: 'crecimiento', fecha_traslado_crecimiento: '2026-12-15' } : l)) });
plan = planificarOrden('pasar a luz el 113', yaEnLuz);
prueba('ya en luz: aviso y nada que apuntar', plan.operaciones.length === 0 && plan.avisos.some(a => a.includes('ya está en luz')) && !plan.puedeConfirmar, plan.resumen);
plan = planificarOrden('pasar a luz 4 bandejas de mostaza', ctx());
prueba('la mostaza tiene 1 bandeja y dice 4: pasa el lote y avisa', plan.operaciones[0]?.lote_id === 111 && plan.avisos.some(a => a.includes('tiene 1 bandeja y dices 4')), plan.resumen);

// ── mover ──
plan = planificarOrden('mover el 113 al rack C', ctx());
igual('mover el 113 a C', plan.operaciones[0]?.huecos.map(h => `${h.balda}-${h.posicion}`), ['2-3', '2-4', '3-1', '3-2', '3-3', '3-4']);
plan = planificarOrden('trasladar el 113 a C-3-1', ctx());
igual('trasladar a C-3-1', [plan.operaciones[0]?.tipo, plan.operaciones[0]?.huecos.map(h => `${h.balda}-${h.posicion}`)], ['mover', ['3-1', '3-2', '3-3', '3-4', '4-1', '4-2']]);
plan = planificarOrden('mover el 113', ctx());
prueba('mover sin destino: pregunta', plan.preguntas.length === 1 && !plan.puedeConfirmar);
plan = planificarOrden('mover el 113 al rack Z', ctx());
prueba('rack que no existe', plan.errores.some(e => e.includes('«Z»')));
// V143: un lote sin hueco se coloca solo («colocar L-115») en los racks de su fase
const conSinHueco = ctx({ lotes: [...lotes, L(115, 2, 3, '2026-12-15', '2026-12-22')] });
plan = planificarOrden('colocar L-115', conSinHueco);
igual('colocar un lote sin hueco: va a germinación', [plan.operaciones[0]?.tipo, plan.operaciones[0]?.huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`)], ['mover', ['4-1-1', '4-1-2', '4-1-3']]);
prueba('colocar se puede confirmar', plan.puedeConfirmar, plan.resumen);
plan = planificarOrden('ubicar el 115 en el rack GB', conSinHueco);
igual('ubicar en un rack', plan.operaciones[0]?.huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`), ['5-1-1', '5-1-2', '5-2-1']);
plan = planificarOrden('colocar el 113', ctx());
prueba('colocar un lote que ya tiene hueco: pregunta a dónde', plan.preguntas.length === 1 && !plan.puedeConfirmar);
plan = planificarOrden('sembrar 2 bandejas de mostaza y colócalas en el rack GB', ctx());
prueba('«colócalas» dentro de una siembra no la parte', plan.operaciones.length === 1 && plan.operaciones[0]?.tipo === 'sembrar', plan.resumen);

// ── cosechar ──
plan = planificarOrden('Cosechado el 113, 1.350 gramos', ctx());
igual('cosechar con gramos', [plan.operaciones[0]?.tipo, plan.operaciones[0]?.lote_id, plan.operaciones[0]?.gramos, plan.operaciones[0]?.gramos_estimados], ['cosechar', 113, 1350, 1470]);
prueba('texto de la cosecha', plan.resumen.includes('⚖️ 1.350 g pesados (estimado 1.470 g)') && plan.resumen.includes('🧺 Quedan libres: B-2-4 · B-3-1 a 4 · B-4-1'), plan.resumen);
plan = planificarOrden('cosechar 113 1,35 kg y 114', ctx());
igual('kilos y un segundo lote sin pesar', plan.operaciones.map(o => [o.lote_id, o.gramos]), [[113, 1350], [114, null]]);
plan = planificarOrden('cosechar el 56', ctx());
prueba('lote ya cosechado: error', plan.errores.some(e => e.includes('L-56 ya está cosechado')) && !plan.puedeConfirmar, plan.resumen);
plan = planificarOrden('cosechar todo lo que toca', ctx({ hoy: '2026-12-21' }));
igual('cosechar todo lo que toca el 21/12', plan.operaciones.map(o => o.lote_id), [113, 114]);
plan = planificarOrden('cosechar el 110', ctx());
prueba('cosechar antes de tiempo avisa', plan.avisos.some(a => a.includes('estaba previsto para el 23/12')), plan.avisos.join('\n'));
plan = planificarOrden('cosechar el 113 300000 g', ctx());
prueba('gramos raros avisan', plan.avisos.some(a => a.includes('muy distinto')), plan.avisos.join('\n'));

// ── mermas ──
plan = planificarOrden('merma 2 bandejas del 114 por hongos', ctx());
igual('merma parcial', plan.operaciones[0], { tipo: 'merma', lote_id: 114, bandejas: 2, motivo: 'hongos', liberar: ['C-2-1', 'C-2-2'] });
plan = planificarOrden('merma del 114, 2 bandejas, plaga de mosca', ctx());
igual('«merma del 114, 2 bandejas, plaga»', [plan.operaciones[0]?.bandejas, plan.operaciones[0]?.motivo], [2, 'plagas']);
plan = planificarOrden('descartar el 112, no ha germinado', ctx());
igual('descartar', plan.operaciones[0], { tipo: 'descartar', lote_id: 112, motivo: 'germinacion' });
prueba('descartar sin errores', plan.puedeConfirmar, plan.resumen);
plan = planificarOrden('se han perdido 2 bandejas de mostaza', ctx());
prueba('pierde más de las que tiene → descartar entero y avisar', plan.operaciones[0]?.tipo === 'descartar' && plan.avisos.some(a => a.includes('solo tiene 1 bandeja')), plan.resumen);
plan = planificarOrden('merma en el 114', ctx());
prueba('merma sin cantidad: pregunta', plan.preguntas.length === 1);
plan = planificarOrden('tirar el lote 113 entero, se ha caído', ctx());
igual('tirar el lote entero', [plan.operaciones[0]?.tipo, plan.operaciones[0]?.motivo], ['descartar', 'manipulacion']);

// ── varias órdenes ──
plan = planificarOrden('pasar a luz el 106 y cosechar el 113\nsembrar 3 mostaza', ctx());
igual('tres órdenes en un mensaje', plan.operaciones.map(o => o.tipo), ['luz', 'cosechar', 'sembrar']);
plan = planificarOrden('cosechar el 113 y pasar a luz el 106 al rack B', ctx());
prueba('lo que se cosecha antes deja sitio para lo siguiente', plan.operaciones[1]?.huecos?.[0] && plan.operaciones[1].huecos.length === 1, plan.resumen);
plan = planificarOrden('regar el 113', ctx());
prueba('orden desconocida', plan.errores.length === 1 && !plan.puedeConfirmar);

// ── consultas ──
plan = planificarOrden('dónde está el 113', ctx());
prueba('dónde está el 113', plan.operaciones.length === 0 && plan.consultas[0].texto.includes('📍 Rack B · balda 3 · huecos 1 a 4') && plan.consultas[0].texto.includes('✂️ Cosecha: lun 21/12'), plan.resumen);
plan = planificarOrden('donde esta la albahaca', ctx());
prueba('dónde está la albahaca (por variedad)', plan.consultas[0]?.texto.includes('L-108 · Albahaca') && plan.consultas[0].texto.includes('Rack B · balda 1 · hueco 3'), plan.resumen);
plan = planificarOrden('qué hay en el rack B', ctx());
prueba('rack B', plan.consultas[0]?.texto.includes('Balda 4: 1 L-113 Rabano Red · 2-4 libres') && plan.consultas[0].texto.includes('3 de 16 huecos libres'), plan.consultas[0]?.texto);
plan = planificarOrden('huecos libres', ctx());
prueba('huecos libres', plan.consultas[0]?.texto.includes('🌑 Germinación: 17 libres · GA 9/9 · GB 8/8') && plan.consultas[0].texto.includes('☀️ Luz: 60 libres'), plan.consultas[0]?.texto);
plan = planificarOrden('qué toca hoy', ctx({ hoy: '2026-12-18', siembraHoy: [{ variedad: variedades[1], gramos: 450, detalles: [{ cliente: 'Cliente Prueba', gramos: 450, fecha_entrega: '2026-12-25' }] }] }));
prueba('agenda del 18/12', plan.consultas[0]?.texto.includes('☀️ Pasar a luz (8)') && plan.consultas[0].texto.includes('🌱 Sembrar para pedidos (1)') && plan.consultas[0].texto.includes('3 bandejas de Mostaza'), plan.consultas[0]?.texto);
prueba('sugerencias de la agenda', plan.sugerencias.some(s => s.orden.startsWith('pasar a luz L-106')) && plan.sugerencias.some(s => s.orden === 'sembrar 3 bandejas de mostaza'), JSON.stringify(plan.sugerencias));
const ag = agendaProduccion(ctx({ hoy: '2026-12-21' }));
igual('agenda del 21/12: cosechas', ag.cosechar.map(x => x.lote.id), [113, 114]);
igual('agenda del 21/12: mañana', ag.manana.map(x => x.lote.id), [111, 112]);
plan = planificarOrden('lote 113', ctx({ movimientos: [{ lote_id: 113, tipo: 'siembra', fecha: '2026-12-15T09:00:00Z', ubicaciones_destino: ['B-2-4', 'B-3-1', 'B-3-2', 'B-3-3', 'B-3-4', 'B-4-1'] }] }));
prueba('ficha del lote con historial', plan.consultas[0]?.texto.includes('Historial:') && plan.consultas[0].texto.includes('🌱 siembra → B-2-4 … (6)'), plan.consultas[0]?.texto);
plan = planificarOrden('temperatura 21,5, humedad 65', ctx());
prueba('ambiente', plan.puedeConfirmar && plan.ambiente?.temperatura === 21.5 && plan.ambiente.humedad === 65 && plan.resumen.includes('21,5 °C · 65 % humedad'), plan.resumen);
plan = planificarOrden('ayuda', ctx());
prueba('ayuda', plan.consultas[0]?.texto.includes('RACK-BALDA-HUECO'));
plan = planificarOrden('', ctx());
prueba('vacío', plan.errores.length === 1 && !plan.puedeConfirmar);
igual('sumar días cruza el año', sumarDias('2026-12-30', 3), '2027-01-02');

// ── Fechas: «el 12 de diciembre», «el 12/12», fechas futuras o muy antiguas, y los huecos con guion no son fechas ──
plan = planificarOrden('sembrar 2 mostaza el 12 de diciembre', ctx());
igual('«el 12 de diciembre»', plan.operaciones[0]?.fecha_siembra, '2026-12-12');
plan = planificarOrden('sembrar 2 mostaza el 12/12', ctx());
igual('«el 12/12»', plan.operaciones[0]?.fecha_siembra, '2026-12-12');
plan = planificarOrden('sembrar 2 mostaza el 20/12', ctx());
prueba('fecha futura: no', !plan.puedeConfirmar && plan.errores.length === 1, plan.resumen);
plan = planificarOrden('sembrar 2 mostaza el 3/1', ctx());
prueba('fecha de hace casi un año: no', !plan.puedeConfirmar && plan.errores[0]?.includes('hace 346 días'), plan.resumen);
plan = planificarOrden('sembrar 2 mostaza el 28/12', ctx({ hoy: '2027-01-03' }));
igual('«el 28/12» dicho el 3 de enero es del año pasado', plan.operaciones[0]?.fecha_siembra, '2026-12-28');
plan = planificarOrden('sembrar 2 mostaza en gb-3-1', ctx());
igual('«gb-3-1» es un hueco, no una fecha', plan.operaciones[0]?.huecos.map(h => `${h.rack_id}-${h.balda}-${h.posicion}`), ['5-3-1', '5-3-2']);
igual('y la siembra es de hoy', plan.operaciones[0]?.fecha_siembra, HOY);

console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
