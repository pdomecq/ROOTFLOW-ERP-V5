// V142 · Pruebas de src/prospeccion.js (importar el listado, duplicados, geocodificar, zonas, rutas, leads).
//   node scripts/probar-prospeccion.mjs            → pruebas con datos fijos (sin red)
//   node scripts/probar-prospeccion.mjs --en-vivo  → además pregunta a CartoCiudad (IGN) por unas direcciones públicas
import assert from 'node:assert/strict';
import {
  partesDireccion, palabrasVia, claveLocal, detectarColumnas, leerHoja, filaALocal, prepararImportacion,
  parecidoCalle, elegirCandidato, geocodificarLocal, resumenZonas, masCercanos, rutaGoogleMaps, emparejarConCRM,
  tipoClienteDeLocal, cpValido, telefonoLimpio, distanciaKm, textoDistancia, direccionDeInversa, nucleoNombre,
  estadoDe, esVisitado, fechaDentroDe, ordenarRuta, estadoDesdeLead,
} from '../src/prospeccion.js';

let pruebas = 0;
const prueba = (nombre, fn) => { fn(); pruebas++; console.log('  ✓', nombre); };
const pruebaAsync = async (nombre, fn) => { await fn(); pruebas++; console.log('  ✓', nombre); };

console.log('Direcciones');
prueba('calle con coma y número', () => assert.deepEqual(partesDireccion('C. Moreras, 42'), { limpia: 'Calle Moreras 42', via: 'Calle Moreras', numero: '42' }));
prueba('piso, puerta y paréntesis fuera', () => assert.equal(partesDireccion('C/ Ponzano, 12, 1º izq (esq. Ríos Rosas)').limpia, 'Calle Ponzano 12'));
prueba('«bajo» y «local» fuera', () => {
  assert.equal(partesDireccion('Calle de Fuencarral 45 bajo').limpia, 'Calle de Fuencarral 45');
  assert.equal(partesDireccion('Calle Mayor 5, local 3').limpia, 'Calle Mayor 5');
});
prueba('«Puerta del Sol» y «Calle del Mercado» no se cortan', () => {
  assert.equal(partesDireccion('Plaza de la Puerta del Sol 7').limpia, 'Plaza de la Puerta del Sol 7');
  assert.equal(partesDireccion('Calle del Mercado 3').limpia, 'Calle del Mercado 3');
});
prueba('CP y municipio dentro de la dirección', () => assert.equal(partesDireccion('Calle de Ponzano, 12, Chamberí, 28010 Madrid').limpia, 'Calle de Ponzano 12'));
prueba('nº y letra', () => {
  assert.equal(partesDireccion('Av. de Europa nº 28').numero, '28');
  assert.equal(partesDireccion('Calle Cava Baja 24b').numero, '24B');
});
prueba('s/n sin número', () => assert.deepEqual(partesDireccion('Calle Ponzano s/n'), { limpia: 'Calle Ponzano', via: 'Calle Ponzano', numero: '' }));
prueba('centro comercial delante de la calle', () => {
  assert.equal(partesDireccion('C.C. Monteclaro, Av. de Monteclaro, s/n').limpia, 'Avenida de Monteclaro');
  assert.equal(partesDireccion('Centro Colón, C. Carmen Laforet, 25').limpia, 'Calle Carmen Laforet 25');
  assert.equal(partesDireccion('CC Monte del Pilar, C. Veneros, s/n, Local 4').limpia, 'Calle Veneros');
  assert.equal(partesDireccion('Carr. de Boadilla, 2').limpia, 'Carretera de Boadilla 2');
});
prueba('palabras de la calle sin tipo de vía ni vacías', () => {
  assert.deepEqual(palabrasVia('Calle de las Moreras'), ['moreras']);
  assert.deepEqual(palabrasVia('Pº de la Castellana'), ['castellana']);
  assert.deepEqual(palabrasVia('C. Gral. Ricardos'), ['general', 'ricardos']);
  assert.deepEqual(palabrasVia('Avda. de América'), ['america']);
});

console.log('Datos de las filas');
prueba('CP como número, texto o con 4 cifras', () => {
  assert.equal(cpValido(28004), '28004'); assert.equal(cpValido('CP 28010'), '28010'); assert.equal(cpValido('8004'), '08004');
  assert.equal(cpValido('abc'), ''); assert.equal(cpValido(99999), '');
});
prueba('teléfono sin «.0» y con +34', () => {
  assert.equal(telefonoLimpio(34910000001), '+34910000001'); assert.equal(telefonoLimpio('910000001.0'), '910000001'); assert.equal(telefonoLimpio('+34 91 000 00 01'), '+34 91 000 00 01');
});
prueba('misma clave aunque cambie la forma de escribir la calle', () => {
  const a = claveLocal({ nombre: 'Taberna de Elia', direccion: 'Vía de las Dos Castillas, 23', codigo_postal: '28224' });
  const b = claveLocal({ nombre: 'TABERNA DE ELIA', direccion: 'Via Dos Castillas 23', codigo_postal: 28224 });
  assert.equal(a, b);
  assert.notEqual(a, claveLocal({ nombre: 'Taberna de Elia', direccion: 'Vía de las Dos Castillas, 25', codigo_postal: '28224' }));
});
prueba('clave por posición cuando no hay dirección', () => assert.equal(claveLocal({ nombre: 'Bar Pepe', lat: 40.41234567, lng: -3.70111 }), 'bar pepe|@40.4123,-3.7011'));

console.log('Columnas del Excel');
const cabeceraSabi = ['Restaurante', 'Municipio', 'Dirección', 'CP', 'Teléfono', 'Tipo', 'Precio aprox.', 'Rating', 'Nº reseñas', 'Google Maps', 'Revisado', 'Seleccionado', 'Contactado', 'Resultado', 'Notas', 'Fuente'];
prueba('reconoce las columnas de un listado tipo SABI', () => {
  const m = detectarColumnas(cabeceraSabi);
  assert.deepEqual(m, { nombre: 0, municipio: 1, direccion: 2, codigo_postal: 3, telefono: 4, tipo: 5, precio: 6, rating: 7, num_resenas: 8, google_maps_url: 9, notas: 14 });
});
prueba('reconoce cabeceras en inglés y con coordenadas', () => {
  const m = detectarColumnas(['Name', 'Address', 'Postal code', 'City', 'Phone', 'Latitude', 'Longitude', 'Category']);
  assert.deepEqual(m, { nombre: 0, direccion: 1, codigo_postal: 2, municipio: 3, telefono: 4, tipo: 7, lat: 5, lng: 6 });
});
prueba('encuentra la cabecera aunque haya un título encima', () => {
  const hoja = [['Listado de bares y restaurantes de Madrid'], [], ['Nombre', 'Dirección', 'Código Postal'], ['Casa Lucio', 'Cava Baja 35', 28005]];
  const r = leerHoja(hoja);
  assert.equal(r.filaCabecera, 2); assert.equal(r.filas.length, 1); assert.equal(r.mapa.codigo_postal, 2);
});
prueba('limpia una fila (valoración, reseñas, municipio por el CP)', () => {
  const l = filaALocal(['Restaurante Uno', '', 'C. Moreras, 42', 28222, 34910000001, 'Parrilla', '€40-80', '4.6', '2183.0', 'https://www.google.com/maps/search/?api=1&query=x'], detectarColumnas(cabeceraSabi));
  assert.equal(l.codigo_postal, '28222'); assert.equal(l.telefono, '+34910000001'); assert.equal(l.rating, 4.6); assert.equal(l.num_resenas, 2183);
  assert.equal(l.municipio, ''); // 28222 no es Madrid capital: no se inventa el municipio
  const l2 = filaALocal(['Bar Dos', null, 'Calle Mayor 5', '28013'], detectarColumnas(cabeceraSabi));
  assert.equal(l2.municipio, 'Madrid');
});
prueba('coordenadas del Excel (y al revés si vienen cambiadas)', () => {
  const m = detectarColumnas(['Nombre', 'Lat', 'Lng']);
  assert.equal(filaALocal(['Bar A', 40.41, -3.70], m).lat, 40.41);
  const b = filaALocal(['Bar B', -3.70, 40.41], m); assert.equal(b.lat, 40.41); assert.equal(b.lng, -3.70);
  assert.equal(filaALocal(['Bar C', 0, 0], m).lat, null);
  assert.equal(filaALocal(['X', 40.41, -3.70], m), null); // nombres de una letra: basura
});
prueba('importación: duplicados del archivo y los que ya están en el ERP', () => {
  const m = { nombre: 0, direccion: 1, codigo_postal: 2 };
  const filas = [['Bar A', 'Calle Mayor 1', '28013'], ['BAR A', 'C/ Mayor, 1', 28013], ['Bar B', 'Calle Mayor 2', '28013'], ['', 'sin nombre', ''], [null, null, null], ['Bar C', 'Calle Mayor 3', '28013']];
  const yaEstan = new Set([claveLocal({ nombre: 'Bar C', direccion: 'Calle Mayor 3', codigo_postal: '28013' })]);
  const r = prepararImportacion(filas, m, yaEstan);
  assert.equal(r.nuevos.length, 2); assert.equal(r.repetidosArchivo, 1); assert.equal(r.yaEstaban, 1); assert.equal(r.sinNombre, 1);
});

console.log('Geocodificación');
// Respuestas reales de CartoCiudad (15-dic-2026), recortadas
const MORENO = { type: 'portal', address: 'CALLE MORENO TORROBA 42, Majadahonda', postalCode: '28222', provinceCode: '28', lat: 40.44681, lng: -3.87537, portalNumber: 42 };
const MORERAS = { type: 'portal', address: 'CALLE MORERAS 42, Majadahonda', postalCode: '28221', provinceCode: '28', lat: 40.45872, lng: -3.86144, portalNumber: 42 };
prueba('parecido de calles', () => {
  assert.equal(parecidoCalle('C. Moreras', MORENO.address), 0);
  assert.equal(parecidoCalle('C. Moreras', MORERAS.address), 1);
  assert.equal(parecidoCalle('C. Gral. Ricardos', 'CALLE GENERAL RICARDOS 10, Madrid'), 1);
});
prueba('no acepta otra calle aunque coincida el CP del Excel', () => assert.equal(elegirCandidato([MORENO], partesDireccion('C. Moreras, 42'), '28222'), null));
prueba('acepta la calle buena con un CP vecino (28221 frente a 28222)', () => assert.equal(elegirCandidato([MORENO, MORERAS], partesDireccion('C. Moreras, 42'), '28222'), MORERAS));
prueba('descarta resultados sin coordenadas (calle sin número)', () => assert.equal(elegirCandidato([{ type: 'callejero', address: 'CALLE PONZANO, Madrid', postalCode: '28003 28010', provinceCode: '28', lat: 0, lng: 0 }], partesDireccion('Calle Ponzano'), '28010'), null));
prueba('CP del Excel de otro municipio: vale si coincide el municipio del Excel', () => {
  const europa = { type: 'portal', address: 'AVENIDA EUROPA 26, Pozuelo de Alarcón', postalCode: '28224', provinceCode: '28', muni: 'Pozuelo de Alarcón', lat: 40.4408, lng: -3.787, portalNumber: 26 };
  assert.equal(elegirCandidato([europa], partesDireccion('Av. de Europa, 26'), '28023'), null);
  assert.equal(elegirCandidato([europa], partesDireccion('Av. de Europa, 26'), '28023', 'Pozuelo de Alarcón'), europa);
});
prueba('«Carr.» es carretera', () => assert.deepEqual(palabrasVia('Carr. de Boadilla'), ['boadilla']));
prueba('sin CP solo vale la provincia de Madrid', () => {
  const sevilla = { type: 'portal', address: 'CALLE ALCALA DEL VALLE 20', postalCode: '41500', provinceCode: '41', lat: 37.33, lng: -5.83 };
  assert.equal(elegirCandidato([sevilla], partesDireccion('Calle Alcalá del Valle 20'), ''), null);
});

const respuestas = (mapa) => async (url) => { for (const [trozo, r] of Object.entries(mapa)) if (url.includes(trozo)) return r; return []; };
await pruebaAsync('1.º intento: calle + número con el filtro del CP', async () => {
  const r = await geocodificarLocal({ id: 1, direccion: 'Calle de Ponzano 12', codigo_postal: '28010' }, {
    pedir: respuestas({ 'cod_postal_filter=28010': [{ type: 'portal', address: 'CALLE PONZANO 12, Madrid', postalCode: '28010', provinceCode: '28', lat: 40.43754, lng: -3.6993, portalNumber: 12 }] }),
  });
  assert.deepEqual(r, { lat: 40.43754, lng: -3.6993, geo_precision: 'portal', codigo_postal: '28010' });
});
await pruebaAsync('2.º intento: CP del Excel equivocado → calle + municipio', async () => {
  const r = await geocodificarLocal({ id: 2, direccion: 'C. Moreras, 42', codigo_postal: '28222', municipio: 'Majadahonda' }, {
    pedir: respuestas({ 'cod_postal_filter=28222': [MORENO], 'Majadahonda': [MORERAS] }),
  });
  assert.equal(r.lat, MORERAS.lat); assert.equal(r.geo_precision, 'portal');
});
await pruebaAsync('3.er intento: calle sin número → un punto de la calle', async () => {
  const goya = { type: 'callejero', address: 'GOYA', tip_via: 'CALLE', postalCode: '28222', provinceCode: '28', muni: 'Majadahonda', lat: 40.4514, lng: -3.8650 };
  const r = await geocodificarLocal({ id: 4, direccion: 'C. Goya', codigo_postal: '28222', municipio: 'Majadahonda' }, {
    pedir: respuestas({ '/find?q=Calle%20Goya%2C%20Majadahonda': goya }),
  });
  assert.deepEqual(r, { lat: 40.4514, lng: -3.865, geo_precision: 'calle', codigo_postal: '28222' });
});
await pruebaAsync('4.º intento: el centro del CP (aproximado, con desplazamiento) y se recuerda', async () => {
  const cache = new globalThis.Map();
  let llamadasCP = 0;
  const pedir = async (url) => { if (url.includes('/find?q=28004')) { llamadasCP++; return { type: 'Codpost', postalCode: '28004', lat: 40.42416, lng: -3.69959 }; } return []; };
  const a = await geocodificarLocal({ id: 10, direccion: 'Calle Inventada 1', codigo_postal: '28004' }, { pedir, cacheCP: cache });
  const b = await geocodificarLocal({ id: 11, direccion: '', codigo_postal: '28004' }, { pedir, cacheCP: cache });
  assert.equal(a.geo_precision, 'cp'); assert.equal(b.geo_precision, 'cp'); assert.equal(llamadasCP, 1);
  assert.ok(distanciaKm(a, { lat: 40.42416, lng: -3.69959 }) < 0.3); assert.notEqual(a.lat, b.lat);
});
await pruebaAsync('sin nada que buscar → no encontrado', async () => {
  const r = await geocodificarLocal({ id: 3, direccion: '', codigo_postal: '' }, { pedir: async () => [] });
  assert.deepEqual(r, { lat: null, lng: null, geo_precision: 'no_encontrado', codigo_postal: null });
});
prueba('dirección desde la posición (reverseGeocode)', () => assert.deepEqual(
  direccionDeInversa({ tip_via: 'CALLE', address: 'PONZANO', portalNumber: 12, postalCode: '28010', muni: 'Madrid' }),
  { direccion: 'Calle Ponzano 12', codigo_postal: '28010', municipio: 'Madrid' }));

console.log('Zonas, distancias y rutas');
const locales = [
  { id: 1, nombre: 'A', codigo_postal: '28010', estado: 'pendiente', lat: 40.4375, lng: -3.6993, municipio: 'Madrid' },
  { id: 2, nombre: 'B', codigo_postal: '28010', estado: 'interesado', lat: 40.4380, lng: -3.7000, municipio: 'Madrid', ultima_visita: '2026-12-10T10:00:00Z' },
  { id: 3, nombre: 'C', codigo_postal: '28010', estado: 'cliente', lat: 40.4390, lng: -3.7010, municipio: 'Madrid' },
  { id: 4, nombre: 'D', codigo_postal: '28004', estado: null, lat: 40.4242, lng: -3.6996 },
  { id: 5, nombre: 'E', codigo_postal: '', estado: 'pendiente', lat: null, lng: null },
];
prueba('estado por defecto y visitados', () => { assert.equal(estadoDe(locales[3]), 'pendiente'); assert.equal(esVisitado(locales[1]), true); assert.equal(esVisitado(locales[0]), false); });
prueba('cobertura por CP', () => {
  const z = resumenZonas(locales);
  const z10 = z.find(x => x.cp === '28010');
  assert.equal(z10.total, 3); assert.equal(z10.pendientes, 1); assert.equal(z10.visitados, 2); assert.equal(z10.interesados, 1); assert.equal(z10.clientes, 1);
  assert.equal(Math.round(z10.cobertura * 100), 67); assert.equal(z10.municipio, 'Madrid'); assert.equal(z10.ultimaVisita, '2026-12-10T10:00:00Z');
  assert.ok(z.find(x => x.cp === 'sin CP'));
});
prueba('distancia y texto', () => {
  const km = distanciaKm({ lat: 40.4168, lng: -3.7038 }, { lat: 40.4153, lng: -3.6845 }); // Sol → Retiro (puerta de Alcalá aprox.)
  assert.ok(km > 1.5 && km < 1.8, km); assert.equal(textoDistancia(0.234), '230 m'); assert.equal(textoDistancia(1.56), '1,6 km');
});
prueba('los más cercanos', () => {
  const c = masCercanos(locales, { lat: 40.4376, lng: -3.6994 }, 2);
  assert.deepEqual(c.map(x => x.local.id), [1, 2]);
});
prueba('ruta a pie con paradas', () => {
  const url = rutaGoogleMaps({ lat: 40.4, lng: -3.7 }, locales.slice(0, 3));
  assert.ok(url.startsWith('https://www.google.com/maps/dir/?api=1&destination=40.439000%2C-3.701000&travelmode=walking&origin='));
  assert.ok(url.includes('&waypoints=40.437500%2C-3.699300%7C40.438000%2C-3.700000'));
  assert.equal(rutaGoogleMaps(null, []), '');
});
prueba('orden de la ruta: siempre al más cercano de los que quedan', () => {
  const p = [{ id: 'lejos', lat: 40.45, lng: -3.70 }, { id: 'cerca', lat: 40.401, lng: -3.70 }, { id: 'medio', lat: 40.42, lng: -3.70 }, { id: 'sin', lat: null, lng: null }];
  assert.deepEqual(ordenarRuta({ lat: 40.4, lng: -3.7 }, p).map(x => x.id), ['cerca', 'medio', 'lejos']);
  assert.deepEqual(ordenarRuta(null, p).map(x => x.id), ['lejos', 'medio', 'cerca']); // sin posición: empieza por el primero
  assert.deepEqual(ordenarRuta({ lat: 40.4, lng: -3.7 }, []), []);
});

console.log('Leads y clientes');
prueba('núcleo del nombre sin palabras genéricas', () => { assert.equal(nucleoNombre('Restaurante De María'), 'maria'); assert.equal(nucleoNombre('Taberna La Sota'), 'sota'); });
prueba('enlaza con cliente y con lead (mismo CP)', () => {
  const locs = [
    { id: 1, nombre: 'Restaurante La Sota', codigo_postal: '28010' },
    { id: 2, nombre: 'Asador Molinero', codigo_postal: '28224' },
    { id: 3, nombre: 'Bar Pepe', codigo_postal: '28001' }, // núcleo «pepe»: 4 letras, sí
    { id: 4, nombre: 'Casa Lucio', codigo_postal: '28005', lead_id: 9 }, // ya enlazado
  ];
  const leads = [{ id: 7, nombre: 'Asador Molinero', estado: 'negociando', codigo_postal: '' }, { id: 8, nombre: 'Pepe', estado: 'perdido', codigo_postal: '28002' }];
  const clientes = [{ id: 5, nombre: 'LA SOTA', codigo_postal: '28010' }];
  assert.deepEqual(emparejarConCRM(locs, leads, clientes), [
    { id: 1, cliente_id: 5, lead_id: null, estado: 'cliente' },
    { id: 2, lead_id: 7, cliente_id: null, estado: 'interesado' },
  ]);
});
prueba('estado del local según su lead', () => {
  assert.equal(estadoDesdeLead({ estado: 'nuevo' }), 'pendiente'); assert.equal(estadoDesdeLead({ estado: 'contactado' }), 'visitado');
  assert.equal(estadoDesdeLead({ estado: 'negociando' }), 'interesado'); assert.equal(estadoDesdeLead({ estado: 'ganado' }), 'cliente');
  assert.equal(estadoDesdeLead({ estado: 'perdido' }), 'no_interesa'); assert.equal(estadoDesdeLead({}), 'interesado');
});
prueba('tipo de cliente del ERP', () => {
  assert.equal(tipoClienteDeLocal('Parrilla'), 'restaurante'); assert.equal(tipoClienteDeLocal('Hotel boutique'), 'hotel');
  assert.equal(tipoClienteDeLocal('Catering eventos'), 'catering'); assert.equal(tipoClienteDeLocal('Frutería'), 'tienda');
});
prueba('fecha dentro de n días (local)', () => assert.equal(fechaDentroDe(7, new Date(2026, 11, 28)), '2027-01-04'));

if (process.argv.includes('--en-vivo')) {
  console.log('En vivo contra CartoCiudad (IGN)');
  const pedir = async (url) => { try { const r = await fetch(url); return r.ok ? JSON.parse(await r.text() || 'null') : null; } catch { return null; } };
  const cacheCP = new globalThis.Map();
  const casos = [
    ['Plaza Mayor, 3', '28012', 40.415, -3.7073, 'portal'],
    ['Paseo de la Castellana 120', '28046', 40.4486, -3.6904, 'portal'],
    ['Calle Cava Baja, 24', '28005', 40.4126, -3.7091, 'portal'],
    ['C/ Ponzano, 12, bajo', '28010', 40.4375, -3.6993, 'portal'],
    ['Calle Inventadísima 3', '28004', 40.4242, -3.6996, 'cp'],
  ];
  for (const [dir, cp, lat, lng, prec] of casos) {
    await pruebaAsync(`${dir} (${cp}) → ${prec}`, async () => {
      const r = await geocodificarLocal({ id: 99, direccion: dir, codigo_postal: cp }, { pedir, cacheCP });
      assert.equal(r.geo_precision, prec);
      assert.ok(distanciaKm(r, { lat, lng }) < 0.35, `${dir}: ${r.lat},${r.lng} está a ${distanciaKm(r, { lat, lng }).toFixed(2)} km`);
    });
  }
}

console.log(`\n✅ ${pruebas} pruebas superadas`);
