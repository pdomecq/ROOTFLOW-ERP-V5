// =====================================================================
// V141 · La web con la cuenta de SOLO LECTURA (Instinct).
//
// Quien impide escribir es el servidor: la base de datos (rol lector_erp, SQL V141), las Edge Functions
// (acceso.js) y el almacenamiento. Esto solo hace que la web funcione bien con esa cuenta:
//   · lecturas: pide únicamente las columnas que puede leer (en `clientes` un select=* daría error por sus
//     columnas cerradas: tokens, Stripe, IBAN) y quita de cada consulta las columnas cerradas;
//   · escrituras, RPC, Edge Functions y subidas de archivos que no estén en las listas de abajo: ni se intentan;
//     devuelven el error RF_SOLO_LECTURA («Cuenta de solo lectura…»), que la web enseña como cualquier error;
//   · archivos: listar y descargar con su sesión; enlaces firmados no (abrirDocumentoCorp descarga el archivo).
// Va en el `fetch` del cliente de Supabase (createClient … { global: { fetch } }), así que cubre todo el ERP sin
// tocar cada pantalla, y solo actúa con un token cuyo role es 'lector_erp': para el resto de cuentas no cambia nada.
//
// Una consulta nueva de una Edge Function NO se abre sola: añádela a FUNCIONES_LECTOR (y a REGLAS.lector de la
// función, con node scripts/comprobar-acceso-funciones.cjs). Una tabla nueva: SELECT lector_habilitar('tabla').
// =====================================================================

export const ROL_LECTOR_BD = 'lector_erp';
export const MENSAJE_SOLO_LECTURA = 'Cuenta de solo lectura: puede consultar, descargar y exportar, pero no crear, cambiar, borrar ni enviar nada.';

// Consultas de las Edge Functions que puede usar (las mismas que REGLAS.lector en cada función)
export const FUNCIONES_LECTOR = {
  'portal-cliente': ['admin_pdf', 'admin_estado_envios', 'admin_estado_recordatorios'],
  banco: ['admin_estado'],
  stripe: ['admin_estado'],
  'leer-factura': ['estado'],
};
// Funciones de la base de datos (RPC) que puede llamar
export const RPC_LECTOR = ['lector_columnas'];

// Datos del token (sin comprobar la firma: eso lo hace el servidor; aquí solo se decide cómo comportarse)
let ultimoToken = { token: null, datos: null };
export function datosToken(token) {
  if (!token) return null;
  if (ultimoToken.token === token) return ultimoToken.datos;
  let datos = null;
  try {
    const parte = token.split('.')[1] || '';
    const b64 = parte.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(parte.length / 4) * 4, '=');
    const texto = typeof atob === 'function' ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, 'base64').toString('utf8');
    datos = JSON.parse(texto);
  } catch (e) {
    datos = null;
  }
  ultimoToken = { token, datos };
  return datos;
}
// ¿Es un token de la cuenta de solo lectura?
export const esTokenLector = (token) => datosToken(token)?.role === ROL_LECTOR_BD;

// Lista de un select de PostgREST partida por las comas de primer nivel (no las de dentro de los paréntesis)
export function partirSelect(s) {
  const partes = [];
  let nivel = 0, actual = '';
  for (const c of String(s ?? '')) {
    if (c === '(') nivel++;
    if (c === ')') nivel = Math.max(0, nivel - 1);
    if (c === ',' && nivel === 0) { partes.push(actual); actual = ''; continue; }
    actual += c;
  }
  partes.push(actual);
  return partes.map(p => p.trim()).filter(Boolean);
}

// Embebido: [...][alias:]tabla[!pista…](columnas)
const RE_EMBEBIDO = /^(\.\.\.)?(?:([A-Za-z_]\w*):)?([A-Za-z_]\w*)((?:![A-Za-z_]\w*)*)\(([\s\S]*)\)$/;

// permisos: Map tabla → { todas: bool, columnas: [..], set: Set }  (de la RPC lector_columnas)
// '*' en una tabla con columnas cerradas → sus columnas permitidas; una columna cerrada pedida a mano → se quita.
// Si no quedara ninguna columna, se deja como estaba (la base de datos dirá que no tiene permiso).
export function reescribirSelect(select, tabla, permisos) {
  const p = permisos?.get?.(tabla);
  const salida = [];
  for (const item of partirSelect(select || '*')) {
    const m = item.match(RE_EMBEBIDO);
    if (m) {
      const [, spread = '', alias, nombre, pistas, dentro] = m;
      salida.push(permisos?.has?.(nombre) ? `${spread}${alias ? alias + ':' : ''}${nombre}${pistas}(${reescribirSelect(dentro, nombre, permisos)})` : item);
      continue;
    }
    if (!p || p.todas) { salida.push(item); continue; }
    if (item === '*') { salida.push(...p.columnas); continue; }
    const columna = item.replace(/^[A-Za-z_]\w*:(?!:)/, '').match(/^[A-Za-z_]\w*/)?.[0];
    if (columna && !p.set.has(columna)) continue;
    salida.push(item);
  }
  return salida.length ? salida.join(',') : String(select || '*');
}

// ¿Puede hacer esta petición? → { permitir, reescribir: tabla|null, motivo }
export function decidir(metodo, url, cuerpo) {
  const m = String(metodo || 'GET').toUpperCase();
  let ruta = '';
  try { ruta = new URL(url).pathname; } catch (e) { return { permitir: false, motivo: 'dirección no válida' }; }
  if (ruta.startsWith('/auth/v1/')) return { permitir: true }; // entrar, salir y renovar la sesión
  if (ruta.startsWith('/realtime/v1/')) return { permitir: true }; // avisos en vivo y presencia (no son datos)
  if (ruta.startsWith('/rest/v1/rpc/')) {
    const fn = decodeURIComponent(ruta.slice('/rest/v1/rpc/'.length).split('/')[0]);
    return RPC_LECTOR.includes(fn) ? { permitir: true } : { permitir: false, motivo: `función ${fn}` };
  }
  if (ruta.startsWith('/rest/v1/')) {
    const tabla = decodeURIComponent(ruta.slice('/rest/v1/'.length).split('/')[0]);
    if (m === 'GET' || m === 'HEAD') return { permitir: true, reescribir: tabla };
    return { permitir: false, motivo: `${m} ${tabla}` };
  }
  if (ruta.startsWith('/storage/v1/')) {
    if (m === 'GET' || m === 'HEAD') return { permitir: true }; // descargar
    if (m === 'POST' && /^\/storage\/v1\/object\/list(-v2)?\//.test(ruta)) return { permitir: true }; // listar
    // Enlaces firmados no: se descargan sin sesión y valen hasta que caducan (también lo impide Storage, SQL V141)
    if (m === 'POST' && /^\/storage\/v1\/object\/sign\//.test(ruta)) return { permitir: false, motivo: 'archivos: enlace firmado' };
    if (m === 'POST' && /^\/storage\/v1\/bucket\/?$/.test(ruta)) return { permitir: false, motivo: 'crear un bucket' };
    return { permitir: false, motivo: `archivos: ${m} ${ruta.replace('/storage/v1/', '')}` };
  }
  if (ruta.startsWith('/functions/v1/')) {
    const fn = ruta.split('/')[3] || '';
    let accion = null;
    if (typeof cuerpo === 'string') { try { accion = JSON.parse(cuerpo)?.accion ?? null; } catch (e) { accion = null; } }
    return FUNCIONES_LECTOR[fn]?.includes(accion) ? { permitir: true } : { permitir: false, motivo: `${fn} ${accion || ''}`.trim() };
  }
  return { permitir: false, motivo: `ruta ${ruta}` };
}

const respuestaBloqueada = (motivo) => new Response(JSON.stringify({
  code: 'RF_SOLO_LECTURA', message: MENSAJE_SOLO_LECTURA, error: MENSAJE_SOLO_LECTURA, details: motivo, hint: null, solo_lectura: true,
}), { status: 403, headers: { 'Content-Type': 'application/json' } });

// Columnas que puede leer, una vez por usuario y carga de la página (si falla, se reintenta en la siguiente lectura)
let permisos = { sub: null, promesa: null };
function cargarPermisos(fetchBase, base, cabeceras, sub) {
  if (permisos.sub === sub && permisos.promesa) return permisos.promesa;
  const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
  for (const k of ['apikey', 'authorization']) if (cabeceras.get(k)) h[k] = cabeceras.get(k);
  const promesa = fetchBase(`${base}/rest/v1/rpc/lector_columnas`, { method: 'POST', headers: h, body: '{}' })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(filas => new Map((filas || []).map(f => [f.tabla, { todas: !!f.todas, columnas: f.columnas || [], set: new Set(f.columnas || []) }])))
    .catch((e) => { console.warn('[solo lectura] no se han podido leer los permisos de columnas:', e.message); permisos = { sub: null, promesa: null }; return new Map(); });
  permisos = { sub, promesa };
  return promesa;
}

// fetch del cliente de Supabase. fetchBase = el fetch normal (inyectable para las pruebas).
export function crearFetchSoloLectura(fetchBase = (...a) => fetch(...a)) {
  return async (input, init = {}) => {
    const esRequest = typeof Request !== 'undefined' && input instanceof Request;
    const cabeceras = new Headers(init.headers || (esRequest ? input.headers : undefined));
    const token = (cabeceras.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const datos = datosToken(token);
    if (datos?.role !== ROL_LECTOR_BD) return fetchBase(input, init);

    const url = esRequest ? input.url : String(input);
    const metodo = init.method || (esRequest ? input.method : 'GET');
    const d = decidir(metodo, url, init.body);
    if (!d.permitir) {
      console.info(`[solo lectura] bloqueado: ${d.motivo}`);
      return respuestaBloqueada(d.motivo);
    }
    if (!d.reescribir || esRequest) return fetchBase(input, init); // supabase-js siempre pasa la dirección como texto
    const u = new URL(url);
    const mapa = await cargarPermisos(fetchBase, u.origin, cabeceras, datos.sub || token);
    if (!mapa.size) return fetchBase(input, init);
    const antes = u.searchParams.get('select') || '*';
    const despues = reescribirSelect(antes, d.reescribir, mapa);
    if (despues === antes) return fetchBase(input, init);
    u.searchParams.set('select', despues);
    return fetchBase(u.toString(), init);
  };
}
