// V143: órdenes de producción en lenguaje natural → operaciones del ERP.
// Guzmán le dice a Muse por audio «sembrar 6 bandejas de rábano verde», «pasar a luz el 113»,
// «cosechado el 113, 1.350 gramos»… Muse lo escribe en Producción → Órdenes (o abre ?orden=…),
// el ERP propone dónde va cada bandeja y, al confirmar, lo apunta todo de una vez con la RPC
// produccion_ejecutar. Lógica pura (sin React ni Supabase): la prueba scripts/probar-ordenes-produccion.mjs.
import {
  faseDeLote, loteActivo, refLote, racksActivos, rackConLuz, proponerHuecos, agruparHuecos, ordenarHuecos,
  huecosQueSobran, leerHueco, buscarRack, ocupacionRacks, TIPOS_RACK, FASES_LOTE, codigoHueco, celdasRack,
} from './ubicaciones.js';

// ───────────────────────── utilidades de texto, números y fechas ─────────────────────────
const quitarAcentos = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const normalizar = s => quitarAcentos(s).toLowerCase()
  .replace(/[¿¡!"“”«»]/g, ' ').replace(/\bn(?:º|°|o\.|um\.?|umero)\s*/g, '').replace(/[ \t]+/g, ' ').trim();

const UNIDADES = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const DECENAS = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const CENTENAS = { cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400,
  cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700,
  ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900 };
const esPalabraNumero = w => w in UNIDADES || w in DECENAS || w in CENTENAS || w === 'mil';

// «mil trescientos cincuenta» → 1350 · «treinta y dos» → 32 · «media docena» → 6 (sobre texto normalizado)
const UNIDAD_DETRAS = /^(?:bandejas?|trays?|kilos?|kg|gramos?|g|gr|dias?|huecos?|lotes? nuevos?)$/;
export function palabrasANumeros(t) {
  return String(t).split('\n').map(palabrasANumerosLinea).join('\n');
}
function palabrasANumerosLinea(t) {
  t = t.replace(/\bmedia docena\b/g, '6').replace(/\b(?:una )?docena\b/g, '12');
  const w = t.split(' ');
  const palabra = x => (x || '').replace(/[,.;:]+$/, '');
  const signos = x => (x || '').slice(palabra(x).length);
  const out = [];
  for (let i = 0; i < w.length;) {
    // «un»/«una» solo es un número delante de una unidad («una bandeja»); si no, es un artículo («un lote de…»)
    const articulo = (palabra(w[i]) === 'un' || palabra(w[i]) === 'una') && (signos(w[i]) || !UNIDAD_DETRAS.test(palabra(w[i + 1])));
    if (!esPalabraNumero(palabra(w[i])) || articulo) { out.push(w[i]); i++; continue; }
    let total = 0, actual = 0, j = i, cola = '';
    while (j < w.length) {
      const p = palabra(w[j]);
      if (p in UNIDADES) actual += UNIDADES[p];
      else if (p in DECENAS) actual += DECENAS[p];
      else if (p in CENTENAS) actual += CENTENAS[p];
      else if (p === 'mil') { total += (actual || 1) * 1000; actual = 0; }
      else if (p === 'y' && !signos(w[j]) && j + 1 < w.length && (palabra(w[j + 1]) in UNIDADES) && j > i && (palabra(w[j - 1]) in DECENAS)) { j++; continue; }
      else break;
      cola = signos(w[j]);
      j++;
      if (cola) break; // «ciento seis, …»: la coma cierra el número
    }
    out.push(String(total + actual) + cola);
    i = j;
  }
  return out.join(' ');
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const aFecha = iso => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
export const sumarDias = (iso, n) => { const d = aFecha(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const diasEntre = (desde, hasta) => Math.round((aFecha(hasta) - aFecha(desde)) / 86400000);
const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
export const fechaCorta = iso => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}` : '—');
export const fechaConDia = iso => (iso ? `${DIAS_SEMANA[aFecha(iso).getUTCDay()]} ${fechaCorta(iso)}` : '—');
export const gramosTexto = g => `${String(Math.round(Number(g) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} g`;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const bandejasTexto = n => plural(n, 'bandeja', 'bandejas');
const nombreVar = v => String(v?.nombre || 'Sin variedad').trim();
const mayus = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ───────────────────────── variedades ─────────────────────────
const SINONIMOS = { red: 'rojo', pink: 'rosa', green: 'verde', purple: 'morado', yellow: 'amarillo', capuchina: 'nasturtium',
  rabanito: 'rabano', brecol: 'brocoli', rucola: 'rucula', roqueta: 'rucula', mezcla: 'micromezclum', mix: 'micromezclum', coriandro: 'cilantro' };
const NO_SON_VARIEDADES = /^transporte/;
const raiz = t => { let s = SINONIMOS[t] || t; s = SINONIMOS[s] || s; if (s.length > 3 && s.endsWith('s')) s = s.slice(0, -1); s = SINONIMOS[s] || s; if (s.length > 3 && /[aeo]$/.test(s)) s = s.slice(0, -1); return s; };
const raices = texto => normalizar(texto).split(/[^a-z0-9]+/).filter(Boolean).map(raiz);
function distancia(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const casi = (a, b) => a.length >= 5 && b.length >= 5 && distancia(a, b) <= (Math.max(a.length, b.length) >= 8 ? 2 : 1);

/**
 * Busca una variedad por lo que dice Guzmán. Devuelve { variedad } o { opciones } (hay que preguntar) o {} (no existe).
 * activas = Set de ids con lotes recientes: si de varias que encajan solo una está activa, se elige esa.
 */
export function buscarVariedad(texto, variedades, { activas } = {}) {
  const t = normalizar(texto).replace(/^(?:de|del|la|las|el|los)\s+/, '');
  const lista = (variedades || []).filter(v => v && !NO_SON_VARIEDADES.test(normalizar(v.nombre)));
  const id = t.match(/^#\s*(\d+)$/);
  if (id) { const v = (variedades || []).find(x => x.id === Number(id[1])); return v ? { variedad: v } : {}; }
  const q = raices(t).filter(w => !/^\d+$/.test(w));
  if (!q.length) return {};
  const nombres = lista.map(v => ({ v, r: raices(v.nombre) }));
  const nivel = cmp => nombres.filter(({ r }) => q.every(w => r.some(x => cmp(w, x))));
  let cand = nivel((a, b) => a === b);
  if (!cand.length) cand = nivel((a, b) => a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a)));
  if (!cand.length) cand = nivel(casi);
  if (!cand.length) return {};
  if (cand.length === 1) return { variedad: cand[0].v };
  const exactas = cand.filter(c => c.r.length === q.length);
  const act = activas ? cand.filter(c => activas.has(c.v.id)) : [];
  if (act.length === 1) return { variedad: act[0].v, otras: cand.filter(c => c !== act[0]).map(c => c.v) };
  if (!activas && exactas.length === 1) return { variedad: exactas[0].v, otras: cand.filter(c => c !== exactas[0]).map(c => c.v) };
  const orden = [...cand].sort((a, b) => (activas ? (activas.has(b.v.id) ? 1 : 0) - (activas.has(a.v.id) ? 1 : 0) : 0) || a.v.id - b.v.id);
  return { opciones: orden.map(c => c.v) };
}

// Variedades con algún lote sembrado en los últimos 120 días
export function variedadesActivas(lotes, hoy) {
  const desde = sumarDias(hoy, -120);
  return new Set((lotes || []).filter(l => l.variedad_id && String(l.fecha_siembra || '') >= desde).map(l => l.variedad_id));
}

// Días de germinación y ciclo: manda la variedad (los lotes antiguos llevan los 3/7 por defecto de la base de datos)
export const diasGerminacion = (lote, variedad) => Number(variedad?.dias_germinacion) || Number(lote?.dias_germinacion) || 3;
export const diasCiclo = variedad => Number(variedad?.dias_crecimiento) || 10;
export const gramosPorBandeja = variedad => Number(variedad?.gramos_por_bandeja) || 100;
export const inicioGerminacion = l => l?.fecha_germinacion_inicio || l?.fecha_siembra;
export const fechaLuzPrevista = (l, v) => (inicioGerminacion(l) ? sumarDias(inicioGerminacion(l), diasGerminacion(l, v)) : null);
export const fechaCosechaPrevista = (l, v) => l?.fecha_cosecha_prevista || (l?.fecha_siembra ? sumarDias(l.fecha_siembra, diasCiclo(v)) : null);

// ───────────────────────── contexto ─────────────────────────
function prepararContexto(ctx) {
  const hoy = ctx.hoy && ISO.test(ctx.hoy) ? ctx.hoy : new Date().toISOString().slice(0, 10);
  const racks = racksActivos(ctx.racks);
  const variedades = ctx.variedades || [];
  const lotes = ctx.lotes || [];
  return {
    ...ctx, hoy, racks, variedades, lotes,
    productos: ctx.productos || [],
    rackPorId: new globalThis.Map(racks.map(r => [r.id, r])),
    variedadPorId: new globalThis.Map(variedades.map(v => [v.id, v])),
    lotePorId: new globalThis.Map(lotes.map(l => [Number(l.id), l])),
    activas: variedadesActivas(lotes, hoy),
    bandejas: (ctx.loteBandejas || []).map(b => ({ ...b, lote_id: Number(b.lote_id) })), // copia que se va actualizando al planificar
    tmp: 0,
  };
}
const variedadDe = (c, l) => c.variedadPorId.get(l?.variedad_id);
const huecosDe = (c, loteId) => ordenarHuecos(c.bandejas.filter(b => b.lote_id === Number(loteId)), c.racks)
  .map(b => ({ ...b, codigo: b.codigo_ubicacion || codigoHueco(b.rack_codigo, b.balda, b.posicion) }));
const quitarHuecos = (c, loteId, codigos = null) => {
  c.bandejas = c.bandejas.filter(b => !(b.lote_id === Number(loteId) && (!codigos || codigos.includes(b.codigo_ubicacion || codigoHueco(b.rack_codigo, b.balda, b.posicion)))));
};
const ponerHuecos = (c, loteId, huecos) => {
  for (const h of huecos) c.bandejas.push({ lote_id: Number(loteId), rack_id: h.rack_id, rack_codigo: h.rack_codigo, balda: h.balda, posicion: h.posicion, codigo_ubicacion: h.codigo });
};
const productoDeVariedad = (c, variedadId) => c.productos.find(p => p.variedad_id === variedadId) || null; // como el formulario del lote

// «B-2-4 · B-3-1 a 4 · B-4-1»: huecos que se dejan libres o de los que se sacan las bandejas
export function codigosCompactos(huecos, racks) {
  return agruparHuecos(huecos, racks).map(g => {
    const p = [...g.posiciones].sort((a, b) => a - b);
    const seguido = p.every((x, i) => i === 0 || x === p[i - 1] + 1);
    const pos = p.length === 1 ? `${p[0]}` : seguido ? `${p[0]} a ${p[p.length - 1]}` : p.join(', ');
    return `${g.rack_codigo}-${g.balda}-${pos}`;
  }).join(' · ');
}
const lineasHuecos = (huecos, racks) => agruparHuecos(huecos, racks).map(g => `📍 ${g.texto}`);
const describirLote = (c, l) => `${refLote(l)} · ${nombreVar(variedadDe(c, l))} · ${bandejasTexto(l.bandejas || 0)}`;

// ───────────────────────── partir el mensaje en órdenes ─────────────────────────
const VERBOS = [
  ['ayuda', /^(?:ayuda|help|comandos|instrucciones|que (?:puedo|se puede|le puedo) (?:decir|hacer|pedir)|como funciona)\b/],
  ['hoy', /\b(?:que (?:toca|hay que hacer|tengo que hacer|hay para hoy)|tareas(?: de hoy)?|agenda|plan(?: de)? hoy|resumen de(?:l dia| hoy)|pendientes? de hoy)\b|^hoy$/],
  ['donde', /\bdonde (?:esta|estan|tengo|tenemos|he puesto|hemos puesto|va|van|lo pongo|las pongo)\b|\bubicacion del?\b|\blocaliza\b/],
  ['huecos', /\b(?:huecos|hueco libre|sitios? libres?|hay sitio|cuanto sitio|espacio libre|ocupacion)\b/],
  ['rack', /\b(?:que hay en|que tengo en|contenido del?|como esta|ver|ensename|mapa del?) (?:el )?rack\b|^rack [a-z0-9]+$/],
  ['lote', /^(?:lote|ficha(?: del lote)?|info(?:rmacion)?(?: del lote)?|historial(?: del lote)?|historia del lote|traza(?:bilidad)?(?: del lote)?)\s*(?:l-?)?\d+$|^l-?\d+$/],
  ['ambiente', /\b(?:temperatura|humedad|co2|grados|ambiente)\b/],
  ['luz', /\b(?:pasar|pasa|pasad[oa]s?|paso|pasamos|poner|pon|pongo|ponemos|puesto|meter|mete|metemos|metido|subir|sube|subido|llevar|lleva|llevado|sacar|saca|mandar|manda|trasladar|traslada|trasladado)\b[^.;]{0,40}?\b(?:a|en|para|bajo) (?:la )?(?:luz|crecimiento)\b|^(?:a )?(?:la )?luz\b/],
  ['cosechar', /\b(?:cosech\w*|recog(?:er|ido|ida|idos|idas|emos|e)|cort(?:ar|ado|ada|ados|adas|amos|o|e))\b/],
  ['descartar', /\b(?:descart\w*|a la basura|tirar el lote|tira el lote|tirado el lote|lote entero perdido|perdido el lote entero)\b/],
  ['merma', /\b(?:merma\w*|perdid[oa]s?|se (?:ha|han) (?:perdido|estropeado|podrido|muerto|secado|caido)|estropead[oa]s?|podrid[oa]s?|tirar|tira|tirad[oa]s?)\b/],
  ['mover', /\b(?:mover|mueve|movid[oa]s?|muevo|movemos|cambiar? de sitio|reubic\w*|recoloc\w*|traslad\w*|cambia(?:r)? (?:al|a) rack|coloc(?:ar|a|o|amos|ad[oa]s?)|ubic(?:ar|a|o|amos|ad[oa]s?)|asigna(?:r)? (?:hueco|huecos|sitio))\b/],
  ['sembrar', /\b(?:sembr\w*|siembr\w*|plant(?:ar|ado|ada|ados|adas|amos|o|e)|nuevo lote|lote nuevo|crear (?:un |1 )?lote|alta de(?:l)? lote|poner a germinar|a germinar)\b/],
];
const PRIORIDAD = Object.fromEntries(VERBOS.map(([t], i) => [t, i]));
// Para partir una frase con dos órdenes («pasar a luz el 106 y cosechar el 113»): solo verbos, detrás de «y», «,», «luego»…
const CORTE = /(?:,|\by\b|\be\b|\bluego\b|\bdespues\b|\btambien\b|\bademas\b|\bo sea\b)\s+(?=(?:pasar|pasa|poner|pon|meter|mete|subir|sube|cosech|recog|cortar|corta|descart|merma|mover|mueve|sembr|siembr|plantar|planta|tirar|tira|donde|que hay|cuantos? huecos)\w*\b)/g;

function detectarVerbo(f) {
  let mejor = null;
  for (const [tipo, re] of VERBOS) {
    const m = f.match(re);
    if (m && (!mejor || m.index < mejor.index || (m.index === mejor.index && PRIORIDAD[tipo] < PRIORIDAD[mejor.tipo]))) mejor = { tipo, index: m.index, texto: m[0] };
  }
  // «pasar a luz 4 de mostaza» empieza por «pasar»: luz manda sobre mover/sembrar si aparece en la misma frase
  return mejor;
}

export function partirOrdenes(texto) {
  const t = palabrasANumeros(normalizar(texto));
  return t.split(/\n|;|\.(?=\s|$)/).map(s => s.trim()).filter(Boolean)
    .flatMap(f => f.replace(CORTE, '\u0001').split('\u0001')).map(s => s.replace(/^(?:y|e|luego|despues|tambien|ademas)\s+/, '').trim())
    .filter(s => s.replace(/[^a-z0-9]/g, '').length > 0);
}

// ───────────────────────── modificadores ─────────────────────────
const MOTIVOS = [
  ['hongos', /\b(?:hongos?|moho|podrid\w*|pudri\w*|pudricion)\b/],
  ['plagas', /\b(?:plagas?|bichos?|moscas?|mosquitos?|pulgon\w*|insectos?|trips)\b/],
  ['riego', /\b(?:riego|regad\w*|agua|seca[sd]?|secos?|sequia|encharcad\w*|inundad\w*)\b/],
  ['temperatura', /\b(?:temperatura|calor|frio|helad[oa]s?|congelad\w*)\b/],
  ['germinacion', /\b(?:no (?:ha|han) (?:salido|nacido|brotado|germinado)|germin\w*|no nacio|no salio|no brot\w*)\b/],
  ['manipulacion', /\b(?:caid[oa]s?|se (?:ha|han) caido|golpe\w*|rot[oa]s?|manipul\w*|aplastad\w*)\b/],
  ['caducidad', /\b(?:caducad\w*|caduc\w*|pasad[oa]s? de tiempo|demasiado tarde)\b/],
];
export const MOTIVOS_MERMA = { plagas: 'plagas', hongos: 'hongos', riego: 'riego', temperatura: 'temperatura', germinacion: 'no germinó', manipulacion: 'manipulación', caducidad: 'caducidad', otros: 'otros' };
const leerMotivo = f => (MOTIVOS.find(([, re]) => re.test(f)) || ['otros'])[0];

// Fechas: «ayer», «anteayer», «hace 3 días», «el 12/12», «el 12 de diciembre». Con guion no: «B-3-1» es un hueco.
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const FECHA_NUM = /(?:^|[^a-z0-9-])(?:el (?:dia )?)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/;
const FECHA_MES = /\b(?:el (?:dia )?)?(\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/;
function leerFecha(f, hoy) {
  let m;
  if (/\banteayer\b|\bantes de ayer\b/.test(f)) return sumarDias(hoy, -2);
  if (/\bayer\b/.test(f)) return sumarDias(hoy, -1);
  if ((m = f.match(/\bhace (\d+) dias?\b/))) return sumarDias(hoy, -Number(m[1]));
  let dia = null, mes = null, anio = null;
  if ((m = f.match(FECHA_NUM))) { dia = Number(m[1]); mes = Number(m[2]); anio = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null; }
  else if ((m = f.match(FECHA_MES))) { dia = Number(m[1]); mes = MESES[m[2]]; }
  if (dia && mes && dia <= 31 && mes <= 12) {
    let a = anio || Number(hoy.slice(0, 4));
    const iso = y => `${y}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
    if (!anio && iso(a) > sumarDias(hoy, 31)) a -= 1; // «el 28/12» dicho el 3 de enero es del año pasado
    return iso(a) > hoy ? 'futuro' : iso(a);
  }
  if (/\bmanana\b/.test(f)) return 'futuro';
  return null;
}
const QUITAR_FECHA = new RegExp(`\\b(?:anteayer|antes de ayer|ayer|hoy|manana|hace \\d+ dias?)\\b|${FECHA_NUM.source}|${FECHA_MES.source}`, 'g');

// Destino: «al rack C», «en el rack ga», «en GA», «a C-1-1», «desde el hueco b-2-1»
function leerDestino(f, racks) {
  let m = f.match(/\b(?:en|al|a|hacia|desde|a partir del?|empezando (?:en|por)) (?:el )?(?:hueco )?([a-z]{1,4}\d{0,2}[ -]\d{1,2}[ -]\d{1,2})\b/);
  if (m) { const h = leerHueco(m[1], racks); if (h) return { desde: h, quitar: m[0] }; }
  m = f.match(/\b(?:en|al|a|para|hacia) (?:el )?rack ([a-z0-9]{1,6})\b/) || f.match(/\brack ([a-z0-9]{1,6})\b/);
  if (m) { const r = buscarRack(m[1], racks); return r ? { rack: r, quitar: m[0] } : { error: `No hay ningún rack «${m[1].toUpperCase()}» (activos: ${racks.map(x => x.codigo).join(', ')})`, quitar: m[0] }; }
  for (const r of racks) {
    const re = new RegExp(`\\b(?:en|al|a|para) (?:el )?${normalizar(r.codigo)}\\b`);
    const mm = f.match(re);
    if (mm && normalizar(r.codigo).length >= 2) return { rack: r, quitar: mm[0] };
  }
  return null;
}

const RELLENO = /\b(?:de|del|la|las|el|los|lote|lotes|con|bandejas?|band|trays?|tray|un|una|unas?|unos?|nuevos?|nuevas?|para|que|es|son|todo|toda|todos|todas|mas|ya|hoy|ahora|por favor|porfa|por|me|lo|le|les|se|ha|han|he|hemos|pues|vale|ok|oye|bueno|entonces|tambien|registra|registrame|apunta|apuntame|pon|ponme|quiero|queria|al|a|en|y|e|entero|entera|enteros|enteras|completo|no|si|ni|otra|otro|vez)\b/g;
const limpiarResto = s => s.replace(RELLENO, ' ').replace(/[^a-z0-9# ]/g, ' ').replace(/\s+/g, ' ').trim();
const tienePalabras = s => /[a-z]{3,}/.test(s);

const GRAMOS_RE = /(\d+(?:[.,]\d+)?)\s*(kg|kgs|kilos?|kilogramos?|g|gr|grs|gramos?)\b/;
function leerGramos(s) {
  const m = s.match(GRAMOS_RE);
  if (!m) return null;
  let n = m[1];
  const kilos = /^k/.test(m[2]);
  if (kilos) n = Number(n.replace(',', '.')) * 1000;
  else n = /^\d{1,3}\.\d{3}$/.test(n) ? Number(n.replace('.', '')) : Number(n.replace(',', '.'));
  return { gramos: Math.round(n), texto: m[0] };
}
const ES_TODO = /\b(?:todo lo que toca|lo que toca|lo de hoy|los de hoy|los que tocan|todos los listos|lo que este listo|todo lo listo|los listos|todos|todas|todo)\b/;

// Partes de una lista: «el 106, 107 y 108» · «6 de rábano verde y 4 de mostaza».
// Una parte que solo trae una cantidad («1350 gramos», «2 bandejas») se junta con la anterior:
// «cosechado el 113, 1350 gramos» · «sembrar mostaza, 6 bandejas» · «merma del 114, 2 bandejas».
const SOLO_CANTIDAD = /\b\d+(?:[.,]\d+)?\s*(?:kg|kgs|kilos?|kilogramos?|g|gr|grs|gramos?|bandejas?|trays?|b)\b/g;
function partirLista(s, { numerosSonLotes = true } = {}) {
  const partes = s.split(/,(?!\d)|\s+y\s+|\s+e\s+|\s*\+\s*|\s+mas\s+/).map(x => x.trim()).filter(Boolean);
  const sinSujeto = p => {
    const r = p.replace(SOLO_CANTIDAD, ' ');
    if (numerosSonLotes && /\b(?:l-?)?\d+\b/.test(r)) return false;
    return !tienePalabras(limpiarResto(r.replace(/\b\d+\b/g, ' '))) && /\d/.test(p);
  };
  const out = [];
  for (const p of partes) {
    if (sinSujeto(p) && out.length) out[out.length - 1] += ` ${p}`;
    else out.push(p);
  }
  // Si la primera era solo una cantidad («sembrar 6, mostaza»), va con la siguiente
  if (out.length > 1 && sinSujeto(out[0])) { out[1] = `${out[0]} ${out[1]}`; out.shift(); }
  return out;
}

// Lote por referencia: «L-113», «lote 113», «el 113», «113» o el código del lote
function leerRefLote(s, c) {
  const out = [];
  const re = /(^|[^#\d])\b(?:l-?|lote\s*)?(\d{1,6})\b/g; // sin «#»: «#22» es una variedad (y sin lookbehind: Safari antiguo)
  let m;
  while ((m = re.exec(s))) out.push({ id: Number(m[2]), texto: m[0].slice(m[1].length) });
  if (!out.length) {
    const t = limpiarResto(s);
    const porCodigo = t && c.lotes.find(l => l.codigo && normalizar(l.codigo) === t);
    if (porCodigo) out.push({ id: Number(porCodigo.id), texto: t });
  }
  return out;
}

// ───────────────────────── planificar ─────────────────────────
function nuevoPlan(texto) {
  return { texto: String(texto || ''), pasos: [], operaciones: [], ambiente: null, consultas: [], avisos: [], errores: [], preguntas: [], sugerencias: [], puedeConfirmar: false, resumen: '' };
}

/**
 * Interpreta el mensaje y propone lo que se va a apuntar.
 * ctx = { hoy, racks, loteBandejas, lotes, variedades, productos, pedidos?, movimientos?, siembraHoy? }
 */
export function planificarOrden(texto, ctx) {
  const c = prepararContexto(ctx || {});
  const plan = nuevoPlan(texto);
  const frases = partirOrdenes(texto);
  if (!frases.length) { plan.errores.push('No has escrito ninguna orden. Escribe «ayuda» para ver ejemplos.'); return cerrar(plan, c); }
  for (const f of frases) {
    const v = detectarVerbo(f);
    if (!v) { plan.errores.push(`No entiendo «${f}». Empieza por lo que quieres hacer: sembrar, pasar a luz, cosechar, merma, mover, dónde está… (escribe «ayuda»).`); continue; }
    const resto = (f.slice(0, v.index) + ' ' + f.slice(v.index + v.texto.length)).trim();
    const accion = ACCIONES[v.tipo];
    accion(plan, c, resto, f);
  }
  return cerrar(plan, c);
}

function cerrar(plan, c) {
  plan.puedeConfirmar = (plan.operaciones.length > 0 || !!plan.ambiente) && !plan.errores.length && !plan.preguntas.length;
  plan.resumen = textoPlan(plan, c);
  plan.hoy = c.hoy;
  return plan;
}

function paso(plan, datos, operacion) {
  if (operacion) { plan.operaciones.push(operacion); datos.op = plan.operaciones.length - 1; }
  plan.pasos.push(datos);
  return datos;
}

// Lotes de una parte de la orden: por número o por variedad (filtro = qué lotes valen para esa orden)
function lotesDeParte(parte, c, plan, { filtro, queHacer }) {
  const porId = parte.match(/#\s*(\d+)/);
  if (porId) {
    const v = c.variedadPorId.get(Number(porId[1]));
    if (!v) { plan.errores.push(`No hay ninguna variedad #${porId[1]}.`); return { lotes: [] }; }
    const lotes = c.lotes.filter(l => l.variedad_id === v.id && filtro(l));
    return { lotes, variedad: v, porVariedad: true, sinLotes: !lotes.length, queHacer };
  }
  const refs = leerRefLote(parte.replace(GRAMOS_RE, ' ').replace(/\b\d+\s*(?:bandejas?|trays?)\b/g, ' '), c);
  if (refs.length) {
    const out = [];
    for (const r of refs) {
      const l = c.lotePorId.get(r.id);
      if (!l) plan.errores.push(`No existe el lote L-${r.id}.`);
      else out.push(l);
    }
    return { lotes: out };
  }
  const texto = limpiarResto(parte.replace(GRAMOS_RE, ' ').replace(/\b\d+\s*(?:bandejas?|trays?)?\b/g, ' '));
  if (!texto || !tienePalabras(texto)) return { lotes: [] };
  const r = buscarVariedad(texto, c.variedades, { activas: c.activas });
  if (r.opciones) { plan.preguntas.push(preguntaVariedad(texto, r.opciones)); return { lotes: [] }; }
  if (!r.variedad) { plan.errores.push(`No encuentro la variedad ni el lote «${texto}».`); return { lotes: [] }; }
  const lotes = c.lotes.filter(l => l.variedad_id === r.variedad.id && filtro(l));
  return { lotes, variedad: r.variedad, porVariedad: true, sinLotes: !lotes.length, queHacer };
}

const preguntaVariedad = (texto, opciones) =>
  `❓ ¿Qué «${texto}»? ${opciones.slice(0, 8).map(v => `${nombreVar(v)} (#${v.id})`).join(' · ')}. Dímelo con el nombre completo (p. ej. «${nombreVar(opciones[0]).toLowerCase()}») o con el número: «#${opciones[0].id}».`;

// ── sembrar ──
function accionSembrar(plan, c, resto, frase, opciones = {}) {
  let f = resto;
  const fecha = leerFecha(f, c.hoy);
  f = f.replace(QUITAR_FECHA, ' ');
  if (fecha === 'futuro') { plan.errores.push('Solo apunto siembras de hoy o de días pasados (no de mañana).'); return; }
  if (fecha && diasEntre(fecha, c.hoy) > 45) { plan.errores.push(`La fecha de siembra ${fechaCorta(fecha)}/${fecha.slice(0, 4)} es de hace ${diasEntre(fecha, c.hoy)} días: revísala (dila como «el 12/12»).`); return; }
  const enLuz = opciones.fase === 'crecimiento' || /\b(?:directamente |ya )?(?:en|a|bajo) (?:la )?luz\b|\bya germinad[oa]s?\b|\bya en luz\b/.test(f);
  f = f.replace(/\b(?:directamente |ya )?(?:en|a|bajo) (?:la )?luz\b|\bya germinad[oa]s?\b|\bdirectamente\b/g, ' ');
  let pedido = null, m;
  if ((m = f.match(/\bpara (?:el )?pedido #?(\d+)\b/))) { pedido = Number(m[1]); f = f.replace(m[0], ' '); }
  const dest = leerDestino(f, c.racks);
  if (dest?.error) { plan.errores.push(dest.error); return; }
  if (dest) f = f.replace(dest.quitar, ' ');
  const partes = partirLista(f, { numerosSonLotes: false });
  if (!partes.length) { plan.preguntas.push('❓ ¿Qué siembro? Por ejemplo: «sembrar 6 bandejas de mostaza».'); return; }
  let ultimaCantidad = null;
  for (const parte of partes) {
    const g = leerGramos(parte);
    let p = g ? parte.replace(g.texto, ' ') : parte;
    const nb = p.match(/\b(\d+)\s*(?:bandejas?|trays?|band\.?|b)\b/) || p.match(/\b(\d+)\b/);
    let bandejas = nb ? Number(nb[1]) : null;
    if (nb) p = p.replace(nb[0], ' ');
    const textoVar = limpiarResto(p);
    if (!textoVar) { if (bandejas) ultimaCantidad = bandejas; continue; } // «sembrar 6 bandejas de…» partido raro
    const r = buscarVariedad(textoVar, c.variedades, { activas: c.activas });
    if (r.opciones) { plan.preguntas.push(preguntaVariedad(textoVar, r.opciones)); continue; }
    if (!r.variedad) { plan.errores.push(`No encuentro la variedad «${textoVar}». Mira los nombres en Producción → Variedades.`); continue; }
    const v = r.variedad;
    if (!bandejas && g) bandejas = Math.ceil(g.gramos / gramosPorBandeja(v));
    if (!bandejas && ultimaCantidad) bandejas = ultimaCantidad;
    if (!bandejas) { plan.preguntas.push(`❓ ¿Cuántas bandejas de ${nombreVar(v)}? Por ejemplo: «sembrar 4 bandejas de ${nombreVar(v).toLowerCase()}».`); continue; }
    if (bandejas > 500) { plan.errores.push(`${bandejas} bandejas de ${nombreVar(v)} son demasiadas: revisa el número.`); continue; }
    if (r.otras?.length) plan.avisos.push(`ℹ️ «${textoVar}» lo entiendo como ${nombreVar(v)} (#${v.id}). Si era otra: ${r.otras.map(o => `${nombreVar(o)} (#${o.id})`).join(', ')}.`);
    sembrarUno(plan, c, { v, bandejas, enLuz, fecha, dest, pedido, gramosPedidos: g && !nb ? g.gramos : null, frase, aviso: opciones.aviso });
  }
}

function sembrarUno(plan, c, { v, bandejas, enLuz, fecha, dest, pedido, gramosPedidos, aviso }) {
  const fase = enLuz ? 'crecimiento' : 'germinacion';
  const dG = diasGerminacion(null, v);
  const fechaSiembra = fecha || (enLuz ? sumarDias(c.hoy, -dG) : c.hoy);
  const fechaCosecha = sumarDias(fechaSiembra, diasCiclo(v));
  const { huecos, faltan, avisos } = proponerHuecos({ racks: c.racks, loteBandejas: c.bandejas, bandejas, fase, rack: dest?.rack || null, desde: dest?.desde || null });
  const tmp = --c.tmp;
  ponerHuecos(c, tmp, huecos);
  const producto = productoDeVariedad(c, v.id);
  const gramos = bandejas * gramosPorBandeja(v);
  if (aviso) plan.avisos.push(aviso);
  avisos.forEach(a => plan.avisos.push(a.startsWith('⚠️') ? a.replace('⚠️', `⚠️ ${nombreVar(v)}:`) : `ℹ️ ${nombreVar(v)}: ${a}`));
  if (gramosPedidos) plan.avisos.push(`ℹ️ ${gramosTexto(gramosPedidos)} de ${nombreVar(v)} son ${bandejasTexto(bandejas)} (a ${gramosTexto(gramosPorBandeja(v))} por bandeja).`);
  if (fechaCosecha < c.hoy) plan.avisos.push(`⚠️ ${nombreVar(v)} sembrada el ${fechaCorta(fechaSiembra)} ya tendría que estar cosechada (${fechaCorta(fechaCosecha)}): revisa la fecha.`);
  paso(plan, { tipo: 'sembrar', variedad: v, bandejas, fase, fechaSiembra, fechaLuz: fase === 'germinacion' ? sumarDias(fechaSiembra, dG) : null, fechaCosecha, huecos, faltan, tmp, gramos },
    { tipo: 'sembrar', variedad_id: v.id, producto_id: producto?.id ?? null, bandejas, fecha_siembra: fechaSiembra, fecha_cosecha_prevista: fechaCosecha, fase,
      dias_germinacion: dG, dias_crecimiento: diasCiclo(v), gramos_estimados: gramos, pedido_id: pedido, huecos: huecos.map(h => ({ rack_id: h.rack_id, balda: h.balda, posicion: h.posicion })) });
}

// ── pasar a luz ──
function accionLuz(plan, c, resto, frase) {
  let f = resto.replace(/^(?:a|en|para|bajo) (?:la )?(?:luz|crecimiento)\b/, ' ').replace(/\b(?:a|en|para|bajo) (?:la )?(?:luz|crecimiento)\b/g, ' ');
  const dest = leerDestino(f, c.racks);
  if (dest?.error) { plan.errores.push(dest.error); return; }
  if (dest) f = f.replace(dest.quitar, ' ');
  const enGerm = l => loteActivo(l) && faseDeLote(l) === 'germinacion';
  if (ES_TODO.test(f) && !leerRefLote(f, c).length && !limpiarResto(f.replace(ES_TODO, ' '))) {
    const listos = agendaProduccion({ ...c, loteBandejas: c.bandejas }).luz.map(x => x.lote);
    if (!listos.length) { plan.avisos.push('ℹ️ Hoy no hay ningún lote listo para pasar a luz.'); return; }
    listos.forEach(l => luzUno(plan, c, l, dest));
    return;
  }
  for (const parte of partirLista(f)) {
    const nb = parte.match(/\b(\d+)\s*(?:bandejas?|trays?)\b/);
    const r = lotesDeParte(parte, c, plan, { filtro: enGerm, queHacer: 'luz' });
    if (r.porVariedad && r.sinLotes) {
      // No había lote germinando de esa variedad: se da de alta ya en luz (como pide Peri: «quiero que me lo registres»)
      const yaEnLuz = c.lotes.filter(l => l.variedad_id === r.variedad.id && loteActivo(l) && faseDeLote(l) === 'crecimiento');
      if (!nb) {
        plan.preguntas.push(`❓ No hay ningún lote de ${nombreVar(r.variedad)} germinando${yaEnLuz.length ? ` (en luz ya están ${yaEnLuz.map(refLote).join(', ')})` : ''}. Si es uno nuevo, dime cuántas bandejas: «pasar a luz 4 bandejas de ${nombreVar(r.variedad).toLowerCase()}».`);
        continue;
      }
      sembrarUno(plan, c, { v: r.variedad, bandejas: Number(nb[1]), enLuz: true, fecha: null, dest, pedido: null,
        aviso: `ℹ️ No había ningún lote de ${nombreVar(r.variedad)} germinando: lo doy de alta ya en luz, sembrado hace ${diasGerminacion(null, r.variedad)} días (${fechaCorta(sumarDias(c.hoy, -diasGerminacion(null, r.variedad)))}).` });
      continue;
    }
    for (const l of r.lotes) {
      if (nb && r.porVariedad && Number(nb[1]) !== Number(l.bandejas)) plan.avisos.push(`⚠️ ${refLote(l)} tiene ${bandejasTexto(l.bandejas)} y dices ${nb[1]}: paso el lote entero. Si se ha perdido alguna, dime «merma N bandejas del ${refLote(l)}».`);
      luzUno(plan, c, l, dest);
    }
  }
}

function luzUno(plan, c, l, dest) {
  const v = variedadDe(c, l);
  if (!loteActivo(l)) { plan.errores.push(`${refLote(l)} ya está ${l.estado}.`); return; }
  if (plan.pasos.some(p => p.lote?.id === l.id)) return;
  if (faseDeLote(l) === 'crecimiento') {
    plan.avisos.push(`ℹ️ ${refLote(l)} (${nombreVar(v)}) ya está en luz${l.fecha_traslado_crecimiento ? ` desde el ${fechaCorta(l.fecha_traslado_crecimiento)}` : ''}${dest ? `: para cambiarlo de sitio di «mover ${refLote(l)}${dest.rack ? ` al rack ${dest.rack.codigo}` : ''}»` : ''}.`);
    return;
  }
  const mios = huecosDe(c, l.id);
  let huecos, faltan = 0, enSitio = false;
  if (!dest && mios.length && mios.every(h => rackConLuz(c.rackPorId.get(h.rack_id)))) {
    huecos = mios; enSitio = true;
  } else {
    const p = proponerHuecos({ racks: c.racks, loteBandejas: c.bandejas, bandejas: l.bandejas || 0, fase: 'crecimiento', rack: dest?.rack || null, desde: dest?.desde || null, ignorarLotes: [l.id] });
    huecos = p.huecos; faltan = p.faltan;
    p.avisos.forEach(a => plan.avisos.push(a.startsWith('⚠️') ? a.replace('⚠️', `⚠️ ${refLote(l)}:`) : `ℹ️ ${refLote(l)}: ${a}`));
  }
  const dias = inicioGerminacion(l) ? diasEntre(inicioGerminacion(l), c.hoy) : null;
  const dG = diasGerminacion(l, v);
  if (dias !== null && dias < dG) plan.avisos.push(`⚠️ ${refLote(l)} (${nombreVar(v)}) lleva ${plural(dias, 'día', 'días')} germinando y suele necesitar ${dG}.`);
  quitarHuecos(c, l.id);
  ponerHuecos(c, l.id, huecos);
  paso(plan, { tipo: 'luz', lote: l, variedad: v, bandejas: l.bandejas, huecos, desde: mios, enSitio, faltan, fechaCosecha: fechaCosechaPrevista(l, v) },
    { tipo: 'luz', lote_id: l.id, huecos: huecos.map(h => ({ rack_id: h.rack_id, balda: h.balda, posicion: h.posicion })) });
}

// ── mover ──
function accionMover(plan, c, resto) {
  let f = resto;
  const dest = leerDestino(f, c.racks);
  if (dest?.error) { plan.errores.push(dest.error); return; }
  if (dest) f = f.replace(dest.quitar, ' ');
  const partes = partirLista(f);
  for (const parte of partes) {
    const r = lotesDeParte(parte, c, plan, { filtro: loteActivo, queHacer: 'mover' });
    if (r.porVariedad && r.lotes.length > 1) { plan.preguntas.push(`❓ Hay ${r.lotes.length} lotes de ${nombreVar(r.variedad)}: ${r.lotes.map(l => `${refLote(l)} (${l.ubicacion_resumen || 'sin ubicar'})`).join(', ')}. ¿Cuál muevo?`); continue; }
    if (r.porVariedad && r.sinLotes) { plan.errores.push(`No hay ningún lote activo de ${nombreVar(r.variedad)}.`); continue; }
    for (const l of r.lotes) {
      if (!loteActivo(l)) { plan.errores.push(`${refLote(l)} ya está ${l.estado}: no se puede mover.`); continue; }
      const mios = huecosDe(c, l.id);
      // Sin destino: un lote que ya tiene huecos pregunta a dónde; uno sin hueco («colocar L-113») se coloca solo en los racks de su fase
      if (!dest && mios.length) { plan.preguntas.push(`❓ ¿A dónde muevo ${refLote(l)}? Di «mover ${refLote(l)} al rack C» o «mover ${refLote(l)} a C-1-1».`); continue; }
      const v = variedadDe(c, l);
      const fase = faseDeLote(l);
      const p = proponerHuecos({ racks: c.racks, loteBandejas: c.bandejas, bandejas: l.bandejas || 0, fase, rack: dest?.rack || null, desde: dest?.desde || null, ignorarLotes: [l.id] });
      p.avisos.forEach(a => plan.avisos.push(a.startsWith('⚠️') ? a.replace('⚠️', `⚠️ ${refLote(l)}:`) : `ℹ️ ${refLote(l)}: ${a}`));
      quitarHuecos(c, l.id);
      ponerHuecos(c, l.id, p.huecos);
      paso(plan, { tipo: 'mover', lote: l, variedad: v, bandejas: l.bandejas, huecos: p.huecos, desde: mios, faltan: p.faltan },
        { tipo: 'mover', lote_id: l.id, huecos: p.huecos.map(h => ({ rack_id: h.rack_id, balda: h.balda, posicion: h.posicion })) });
    }
  }
}

// ── cosechar ──
function accionCosechar(plan, c, resto) {
  const f = resto;
  const activo = l => loteActivo(l);
  if (ES_TODO.test(f) && !leerRefLote(f.replace(GRAMOS_RE, ' '), c).length && !limpiarResto(f.replace(ES_TODO, ' '))) {
    const toca = agendaProduccion({ ...c, loteBandejas: c.bandejas }).cosechar.map(x => x.lote);
    if (!toca.length) { plan.avisos.push('ℹ️ Hoy no toca cosechar ningún lote.'); return; }
    toca.forEach(l => cosecharUno(plan, c, l, null));
    return;
  }
  for (const parte of partirLista(f)) {
    const g = leerGramos(parte);
    const r = lotesDeParte(parte, c, plan, { filtro: activo, queHacer: 'cosechar' });
    if (r.porVariedad && r.sinLotes) { plan.errores.push(`No hay ningún lote de ${nombreVar(r.variedad)} sin cosechar.`); continue; }
    let lotes = r.lotes;
    if (r.porVariedad && lotes.length > 1) {
      const vencidos = lotes.filter(l => (fechaCosechaPrevista(l, r.variedad) || '9999') <= c.hoy);
      if (vencidos.length === 1 || (vencidos.length > 1 && !g)) lotes = vencidos;
      else { plan.preguntas.push(`❓ Hay ${lotes.length} lotes de ${nombreVar(r.variedad)}: ${lotes.map(l => `${refLote(l)} (cosecha ${fechaCorta(fechaCosechaPrevista(l, r.variedad))})`).join(', ')}. ¿Cuál cosecho? Dímelo con el número.`); continue; }
    }
    if (g && lotes.length > 1) { plan.preguntas.push(`❓ ¿De qué lote son los ${gramosTexto(g.gramos)}? Dilo uno a uno: «cosechar ${refLote(lotes[0])} ${g.gramos} g y ${refLote(lotes[1])} … g».`); continue; }
    lotes.forEach(l => cosecharUno(plan, c, l, g?.gramos ?? null));
  }
}

function cosecharUno(plan, c, l, gramos) {
  const v = variedadDe(c, l);
  if (!loteActivo(l)) { plan.errores.push(`${refLote(l)} ya está ${l.estado}.`); return; }
  if (plan.pasos.some(p => p.lote?.id === l.id && p.tipo === 'cosechar')) return;
  const prevista = fechaCosechaPrevista(l, v);
  if (prevista && diasEntre(c.hoy, prevista) > 1) plan.avisos.push(`⚠️ ${refLote(l)} (${nombreVar(v)}) estaba previsto para el ${fechaCorta(prevista)} (faltan ${diasEntre(c.hoy, prevista)} días).`);
  if (faseDeLote(l) === 'germinacion') plan.avisos.push(`⚠️ ${refLote(l)} figura aún en germinación (no se pasó a luz en el ERP).`);
  const estimados = (l.bandejas || 0) * gramosPorBandeja(v);
  if (gramos !== null && estimados && (gramos > estimados * 3 || gramos < estimados / 10)) plan.avisos.push(`⚠️ ${refLote(l)}: ${gramosTexto(gramos)} es muy distinto de lo esperado (${gramosTexto(estimados)}). ¿Son gramos?`);
  const mios = huecosDe(c, l.id);
  quitarHuecos(c, l.id);
  paso(plan, { tipo: 'cosechar', lote: l, variedad: v, bandejas: l.bandejas, gramos, estimados, desde: mios, fechaPrevista: prevista },
    { tipo: 'cosechar', lote_id: l.id, gramos, gramos_estimados: estimados || null });
}

// ── merma y descartar ──
function accionMerma(plan, c, resto, frase, { descartar = false } = {}) {
  const motivo = leerMotivo(frase);
  let f = resto.replace(/\b(?:por|de|del|con) (?:culpa de )?(?:hongos?|moho|plagas?|bichos?|riego|agua|calor|frio|temperatura)\b/g, ' ');
  MOTIVOS.forEach(([, re]) => { f = f.replace(new RegExp(re.source, 'g'), ' '); });
  const entero = descartar || /\b(?:entero|entera|enteros|enteras|todo el lote|todas las bandejas|el lote completo|completo)\b/.test(f);
  for (const parte of partirLista(f)) {
    const nb = parte.match(/\b(\d+)\s*(?:bandejas?|trays?)\b/);
    const r = lotesDeParte(parte, c, plan, { filtro: loteActivo, queHacer: 'merma' });
    if (r.porVariedad && r.sinLotes) { plan.errores.push(`No hay ningún lote activo de ${nombreVar(r.variedad)}.`); continue; }
    if (r.porVariedad && r.lotes.length > 1) { plan.preguntas.push(`❓ Hay ${r.lotes.length} lotes de ${nombreVar(r.variedad)}: ${r.lotes.map(l => `${refLote(l)} (${bandejasTexto(l.bandejas)})`).join(', ')}. ¿De cuál?`); continue; }
    for (const l of r.lotes) {
      if (!loteActivo(l)) { plan.errores.push(`${refLote(l)} ya está ${l.estado}.`); continue; }
      const total = Number(l.bandejas) || 0;
      const n = nb ? Number(nb[1]) : (entero ? total : null);
      if (n === null) { plan.preguntas.push(`❓ ¿Cuántas bandejas del ${refLote(l)} (tiene ${total}) se han perdido? Si es todo el lote: «descartar ${refLote(l)}».`); continue; }
      if (n <= 0) { plan.errores.push(`Di cuántas bandejas del ${refLote(l)} se pierden.`); continue; }
      mermaUno(plan, c, l, Math.min(n, total), motivo, n > total);
    }
  }
}

function mermaUno(plan, c, l, n, motivo, pasado) {
  const v = variedadDe(c, l);
  const total = Number(l.bandejas) || 0;
  if (pasado) plan.avisos.push(`⚠️ ${refLote(l)} solo tiene ${bandejasTexto(total)}: lo descarto entero.`);
  if (n >= total) {
    const mios = huecosDe(c, l.id);
    quitarHuecos(c, l.id);
    paso(plan, { tipo: 'descartar', lote: l, variedad: v, bandejas: total, motivo, desde: mios }, { tipo: 'descartar', lote_id: l.id, motivo });
    return;
  }
  const liberar = huecosQueSobran(l, c.bandejas, c.racks, n);
  const desde = huecosDe(c, l.id).filter(h => liberar.includes(h.codigo));
  quitarHuecos(c, l.id, liberar);
  paso(plan, { tipo: 'merma', lote: l, variedad: v, bandejas: n, total, motivo, desde }, { tipo: 'merma', lote_id: l.id, bandejas: n, motivo, liberar });
}

// ── consultas ──
function accionDonde(plan, c, resto) {
  const f = resto.replace(/\b(?:esta|estan|tengo|tenemos|he puesto|hemos puesto|va|van)\b/g, ' ');
  const lineas = [];
  for (const parte of partirLista(f)) {
    const r = lotesDeParte(parte, c, plan, { filtro: loteActivo, queHacer: 'donde' });
    if (r.porVariedad && r.sinLotes) { lineas.push(`${nombreVar(r.variedad)}: no hay ningún lote activo.`); continue; }
    for (const l of r.lotes) lineas.push(textoDondeLote(c, l));
  }
  if (lineas.length) plan.consultas.push({ titulo: '📍 Dónde está', texto: lineas.join('\n\n') });
}

export function textoDondeLote(ctx, l) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const v = variedadDe(c, l);
  const fase = faseDeLote(l);
  const cab = `${describirLote(c, l)} · ${FASES_LOTE[fase]?.emoji || ''} ${FASES_LOTE[fase]?.texto || fase}`;
  if (!loteActivo(l)) return `${cab}${l.fecha_cosecha_real ? ` el ${fechaCorta(l.fecha_cosecha_real)}` : ''} (ya no ocupa ningún hueco)`;
  const huecos = huecosDe(c, l.id);
  const extra = fase === 'germinacion'
    ? `☀️ A luz: ${fechaConDia(fechaLuzPrevista(l, v))} · ✂️ Cosecha: ${fechaConDia(fechaCosechaPrevista(l, v))}`
    : `✂️ Cosecha: ${fechaConDia(fechaCosechaPrevista(l, v))}`;
  return [cab, ...(huecos.length ? lineasHuecos(huecos, c.racks) : ['📍 Sin ubicar en ningún rack']), extra].join('\n');
}

function accionRack(plan, c, resto, frase) {
  const m = frase.match(/\brack ([a-z0-9]{1,6})\b/);
  const r = m && buscarRack(m[1], c.racks);
  if (!r) { plan.errores.push(`¿Qué rack? Hay: ${c.racks.map(x => x.codigo).join(', ')}.`); return; }
  plan.consultas.push({ titulo: `🗄️ Rack ${r.codigo}`, texto: textoRack(c, r), rack: r });
}

export function textoRack(ctx, r) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const filas = celdasRack(r, c.bandejas, c.lotePorId);
  const libres = filas.reduce((s, f) => s + f.celdas.filter(x => !x.lote_id).length, 0);
  const total = filas.reduce((s, f) => s + f.celdas.length, 0);
  const lineas = [`Rack ${r.codigo}${r.nombre ? ` (${r.nombre})` : ''} · ${TIPOS_RACK[r.tipo]?.emoji || ''} ${TIPOS_RACK[r.tipo]?.label || r.tipo} · ${libres} de ${total} huecos libres`];
  for (const f of filas) {
    const trozos = [];
    let i = 0;
    while (i < f.celdas.length) {
      let j = i;
      while (j + 1 < f.celdas.length && f.celdas[j + 1].lote_id === f.celdas[i].lote_id) j++;
      const pos = i === j ? `${f.celdas[i].posicion}` : `${f.celdas[i].posicion}-${f.celdas[j].posicion}`;
      const l = f.celdas[i].lote;
      trozos.push(f.celdas[i].lote_id ? `${pos} ${l ? `${refLote(l)} ${nombreVar(variedadDe(c, l))}` : `L-${f.celdas[i].lote_id}`}` : `${pos} libre${i === j ? '' : 's'}`);
      i = j + 1;
    }
    lineas.push(`Balda ${f.balda}${f.balda === 1 ? ' (abajo)' : ''}: ${trozos.join(' · ')}`);
  }
  return lineas.join('\n');
}

function accionHuecos(plan, c) {
  plan.consultas.push({ titulo: '🧺 Huecos libres', texto: textoHuecos(c) });
}

export function textoHuecos(ctx) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const oc = ocupacionRacks(c.racks, c.bandejas);
  const grupo = (titulo, tipos) => {
    const rs = oc.filter(o => tipos.includes(o.rack.tipo || 'crecimiento'));
    if (!rs.length) return null;
    const libres = rs.reduce((s, o) => s + o.libres, 0);
    return `${titulo}: ${libres} libres · ${rs.map(o => `${o.rack.codigo} ${o.libres}/${o.total}`).join(' · ')}`;
  };
  return [grupo('🌑 Germinación', ['germinacion']), grupo('☀️ Luz', ['crecimiento']), grupo('🔄 Mixtos', ['mixto']), grupo('❄️ Nevera', ['nevera'])].filter(Boolean).join('\n')
    || 'No hay racks configurados (Producción → Racks).';
}

function accionLote(plan, c, resto, frase) {
  const refs = leerRefLote(frase, c);
  const l = refs.length && c.lotePorId.get(refs[0].id);
  if (!l) { plan.errores.push(refs.length ? `No existe el lote L-${refs[0].id}.` : 'Dime el número de lote: «lote 113».'); return; }
  plan.consultas.push({ titulo: `🧾 ${refLote(l)}`, texto: textoFichaLote(c, l) });
}

export function textoFichaLote(ctx, l) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const v = variedadDe(c, l);
  const lineas = [textoDondeLote(c, l), `🌱 Sembrado el ${fechaCorta(l.fecha_siembra)}${l.fecha_traslado_crecimiento ? ` · ☀️ a luz el ${fechaCorta(l.fecha_traslado_crecimiento)}` : ''}${l.fecha_cosecha_real ? ` · ✂️ cosechado el ${fechaCorta(l.fecha_cosecha_real)}` : ''}`];
  const est = l.gramos_estimados || (l.bandejas || 0) * gramosPorBandeja(v);
  lineas.push(`⚖️ Estimado ${gramosTexto(est)}${l.gramos_cosechados ? ` · cosechado ${gramosTexto(l.gramos_cosechados)} (${Math.round(l.gramos_cosechados * 100 / Math.max(1, est))} %)` : ''}`);
  const movs = (c.movimientos || []).filter(m => Number(m.lote_id) === Number(l.id)).sort((a, b) => String(a.fecha || a.created_at).localeCompare(String(b.fecha || b.created_at)));
  if (movs.length) {
    lineas.push('Historial:');
    for (const m of movs.slice(-8)) lineas.push(`· ${fechaCorta(String(m.fecha || m.created_at).slice(0, 10))} ${NOMBRE_MOVIMIENTO[m.tipo] || m.tipo}${m.ubicaciones_destino?.length ? ` → ${m.ubicaciones_destino.length > 3 ? `${m.ubicaciones_destino[0]} … (${m.ubicaciones_destino.length})` : m.ubicaciones_destino.join(', ')}` : ''}${m.gramos ? ` · ${gramosTexto(m.gramos)}` : ''}${m.tipo === 'merma' || m.tipo === 'descarte' ? ` · ${bandejasTexto(m.bandejas_afectadas || 0)}` : ''}`);
  }
  return lineas.join('\n');
}
export const NOMBRE_MOVIMIENTO = { siembra: '🌱 siembra', luz: '☀️ a luz', reubicacion: '🔀 cambio de sitio', cosecha: '✂️ cosecha', merma: '🥀 merma', descarte: '🗑️ descarte', cambio_fase: '🔄 cambio de fase', nota: '📝 nota' };

// ── ambiente ──
function accionAmbiente(plan, c, resto, frase) {
  const f = frase.replace(/,(\d)/g, '.$1');
  const num = re => { const m = f.match(re); return m ? Number(m[1]) : null; };
  const temperatura = num(/\btemperatura (?:de |a |es |esta a )?(-?\d+(?:\.\d+)?)/) ?? num(/(-?\d+(?:\.\d+)?)\s*(?:grados|º|°|ºc|°c)\b/);
  const humedad = num(/\bhumedad (?:de |del |al |es |esta al )?(\d+(?:\.\d+)?)/) ?? num(/(\d+(?:\.\d+)?)\s*%\s*(?:de )?humedad/) ?? num(/(\d+(?:\.\d+)?)\s*(?:por ciento|%) de humedad/);
  const co2 = num(/\bco2 (?:de |a |es )?(\d+)/);
  if (temperatura === null && humedad === null && co2 === null) { plan.preguntas.push('❓ ¿Qué temperatura o humedad apunto? Por ejemplo: «temperatura 21, humedad 65».'); return; }
  if (temperatura !== null && (temperatura < -5 || temperatura > 50)) { plan.errores.push(`${temperatura} °C no parece una temperatura de la nave.`); return; }
  if (humedad !== null && (humedad < 0 || humedad > 100)) { plan.errores.push(`La humedad va de 0 a 100 % (has dicho ${humedad}).`); return; }
  plan.ambiente = { temperatura, humedad: humedad === null ? null : Math.round(humedad), co2 };
  paso(plan, { tipo: 'ambiente', ...plan.ambiente });
}

function accionHoy(plan, c) {
  const ag = agendaProduccion({ ...c, loteBandejas: c.bandejas });
  plan.consultas.push({ titulo: `📋 Hoy ${fechaConDia(c.hoy)}`, texto: textoAgenda(ag, c) });
  plan.sugerencias.push(...ag.sugerencias);
}

function accionAyuda(plan) {
  plan.consultas.push({ titulo: '💡 Qué puedes decirle a Muse', texto: textoAyuda() });
}

const ACCIONES = {
  sembrar: accionSembrar, luz: accionLuz, mover: accionMover, cosechar: accionCosechar,
  merma: (p, c, r, f) => accionMerma(p, c, r, f), descartar: (p, c, r, f) => accionMerma(p, c, r, f, { descartar: true }),
  donde: accionDonde, rack: accionRack, huecos: accionHuecos, lote: accionLote, ambiente: accionAmbiente, hoy: accionHoy, ayuda: accionAyuda,
};

// ───────────────────────── agenda del día ─────────────────────────
/**
 * Qué toca hoy: lotes listos para pasar a luz, cosechas de hoy (y atrasadas), las de mañana y lo que hay que sembrar
 * para los pedidos (ctx.siembraHoy = calcularSiembraHoy().lista del ERP).
 */
export function agendaProduccion(ctx) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const activos = c.lotes.filter(loteActivo);
  const luz = activos.filter(l => faseDeLote(l) === 'germinacion').map(l => {
    const v = variedadDe(c, l);
    const fecha = fechaLuzPrevista(l, v);
    return { lote: l, variedad: v, fecha, dias: fecha ? diasEntre(fecha, c.hoy) : 0 };
  }).filter(x => x.fecha && x.fecha <= c.hoy).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.lote.id - b.lote.id);
  const conCosecha = activos.map(l => { const v = variedadDe(c, l); return { lote: l, variedad: v, fecha: fechaCosechaPrevista(l, v) }; }).filter(x => x.fecha);
  const cosechar = conCosecha.filter(x => x.fecha <= c.hoy).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.lote.id - b.lote.id);
  const manana = conCosecha.filter(x => x.fecha === sumarDias(c.hoy, 1)).sort((a, b) => a.lote.id - b.lote.id);
  const sembrar = (c.siembraHoy || []).map(x => {
    const v = x.variedad;
    const porBandeja = Number(v?.gramos_produccion_por_tray) || gramosPorBandeja(v);
    return { variedad: v, gramos: Math.round(x.gramos), bandejas: Math.max(1, Math.ceil(x.gramos / porBandeja)), detalles: x.detalles || [] };
  });
  const sugerencias = [];
  if (luz.length) sugerencias.push({ etiqueta: `☀️ Pasar a luz ${luz.length === 1 ? refLote(luz[0].lote) : `los ${luz.length} listos`}`, orden: `pasar a luz ${luz.map(x => `L-${x.lote.id}`).join(', ')}` }); // V143: siempre L-<id> (un código con números se leería como otro lote)
  if (cosechar.length) sugerencias.push({ etiqueta: `✂️ Cosechar ${cosechar.length === 1 ? refLote(cosechar[0].lote) : `los ${cosechar.length} de hoy`}`, orden: `cosechar ${cosechar.map(x => `L-${x.lote.id}`).join(', ')}` });
  for (const s of sembrar) sugerencias.push({ etiqueta: `🌱 Sembrar ${bandejasTexto(s.bandejas)} de ${nombreVar(s.variedad)}`, orden: `sembrar ${s.bandejas} bandejas de ${nombreVar(s.variedad).toLowerCase()}` });
  return { hoy: c.hoy, luz, cosechar, manana, sembrar, sugerencias };
}

export function textoAgenda(ag, ctx) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const donde = l => { const h = huecosDe(c, l.id); return h.length ? ` (${codigosCompactos(h, c.racks)})` : ''; };
  const lineas = [];
  if (ag.luz.length) {
    lineas.push(`☀️ Pasar a luz (${ag.luz.length}):`);
    ag.luz.forEach(x => lineas.push(`· ${describirLote(c, x.lote)}${donde(x.lote)}${x.dias > 0 ? ` · listo desde el ${fechaCorta(x.fecha)}` : ''}`));
  }
  if (ag.cosechar.length) {
    lineas.push(`✂️ Cosechar (${ag.cosechar.length}):`);
    ag.cosechar.forEach(x => lineas.push(`· ${describirLote(c, x.lote)}${donde(x.lote)}${x.fecha < ag.hoy ? ` · ⚠️ era el ${fechaCorta(x.fecha)}` : ''}`));
  }
  if (ag.sembrar.length) {
    lineas.push(`🌱 Sembrar para pedidos (${ag.sembrar.length}):`);
    ag.sembrar.forEach(s => lineas.push(`· ${bandejasTexto(s.bandejas)} de ${nombreVar(s.variedad)} (${gramosTexto(s.gramos)}${s.detalles.length ? ` → ${[...new Set(s.detalles.map(d => d.cliente))].slice(0, 3).join(', ')}` : ''})`));
  }
  if (ag.manana.length) lineas.push(`🔜 Mañana se cosechan: ${ag.manana.map(x => `${refLote(x.lote)} ${nombreVar(x.variedad)}`).join(', ')}`);
  return lineas.length ? lineas.join('\n') : '✅ Hoy no hay nada pendiente en producción.';
}

export function textoAyuda() {
  return [
    '🌱 «sembrar 6 bandejas de rábano verde y 4 de mostaza» → te digo en qué rack, balda y hueco va cada bandeja',
    '   · «sembrar 6 mostaza en el rack GB» · «… ayer» · «… para el pedido 123» · «sembrar 500 g de kale»',
    '☀️ «pasar a luz el 113» · «pasar a luz la mostaza y el guisante» · «pasar a luz todo lo que toca»',
    '   · si no estaba apuntado: «pasar a luz 4 bandejas de kale» lo da de alta ya en luz',
    '✂️ «cosechado el 113, 1.350 gramos» · «cosechar 113 y 114» · «cosechar todo lo que toca»',
    '🥀 «merma 2 bandejas del 114 por hongos» · «descartar el 112, no ha germinado»',
    '🔀 «mover el 113 al rack C» · «mover el 113 a C-1-1»',
    '📍 «dónde está el 113» · «dónde está la albahaca» · «qué hay en el rack B» · «huecos libres»',
    '📋 «qué toca hoy» · «lote 113» (ficha e historial)',
    '🌡️ «temperatura 21, humedad 65»',
    'Los huecos se dicen RACK-BALDA-HUECO: B-2-3 = rack B, balda 2 (contando desde abajo), hueco 3 (desde la izquierda).',
  ].join('\n');
}

// ───────────────────────── textos para WhatsApp ─────────────────────────
function lineasPaso(p, c, { final = false, resultado = null } = {}) {
  const ref = p.lote ? refLote(p.lote) : (resultado?.lote_id ? `L-${resultado.lote_id}` : 'Lote nuevo');
  const nom = nombreVar(p.variedad);
  switch (p.tipo) {
    case 'sembrar': {
      const out = [`🌱 ${ref} · ${nom} · ${bandejasTexto(p.bandejas)}${p.fase === 'crecimiento' ? ' · ya en luz' : ' · a germinar'}${p.fechaSiembra !== c.hoy ? ` · sembrado el ${fechaCorta(p.fechaSiembra)}` : ''}`];
      out.push(...lineasHuecos(p.huecos, c.racks));
      if (p.faltan) out.push(`⚠️ ${bandejasTexto(p.faltan)} sin hueco: búscales sitio y dime «mover ${final ? ref : 'L-…'} a …»`);
      out.push(p.fase === 'germinacion' ? `☀️ A luz: ${fechaConDia(p.fechaLuz)} · ✂️ Cosecha: ${fechaConDia(p.fechaCosecha)}` : `✂️ Cosecha: ${fechaConDia(p.fechaCosecha)}`);
      return out;
    }
    case 'luz': {
      const out = [`☀️ ${ref} · ${nom} · ${bandejasTexto(p.bandejas || 0)} → a luz`];
      if (p.enSitio) out.push(`📍 Se queda donde está (${codigosCompactos(p.huecos, c.racks)}): ya es un rack de luz`);
      else {
        if (p.desde.length) out.push(`↩️ Sácalas de ${codigosCompactos(p.desde, c.racks)}`);
        out.push(...lineasHuecos(p.huecos, c.racks));
        if (p.faltan) out.push(`⚠️ ${bandejasTexto(p.faltan)} sin hueco de luz libre`);
      }
      if (p.fechaCosecha) out.push(`✂️ Cosecha: ${fechaConDia(p.fechaCosecha)}`);
      return out;
    }
    case 'mover': {
      const out = [`🔀 ${ref} · ${nom} · ${bandejasTexto(p.bandejas || 0)} → cambio de sitio`];
      if (p.desde.length) out.push(`↩️ Sácalas de ${codigosCompactos(p.desde, c.racks)}`);
      out.push(...lineasHuecos(p.huecos, c.racks));
      if (p.faltan) out.push(`⚠️ ${bandejasTexto(p.faltan)} sin hueco`);
      return out;
    }
    case 'cosechar': {
      const out = [`✂️ ${ref} · ${nom} · ${bandejasTexto(p.bandejas || 0)} → cosechado`];
      out.push(p.gramos !== null && p.gramos !== undefined
        ? `⚖️ ${gramosTexto(p.gramos)} pesados${p.estimados ? ` (estimado ${gramosTexto(p.estimados)})` : ''}`
        : `⚖️ Sin pesar: cuento ${gramosTexto(p.estimados)} estimados (si lo pesas: «cosechado ${ref} 1.200 g»)`);
      if (p.desde.length) out.push(`🧺 Quedan libres: ${codigosCompactos(p.desde, c.racks)}`);
      return out;
    }
    case 'merma': {
      const out = [`🥀 ${ref} · ${nom} · ${p.bandejas} de ${p.total} bandejas perdidas (${MOTIVOS_MERMA[p.motivo] || p.motivo}) · quedan ${p.total - p.bandejas}`];
      if (p.desde.length) out.push(`🧺 Retira las de ${codigosCompactos(p.desde, c.racks)}`);
      return out;
    }
    case 'descartar': {
      const out = [`🗑️ ${ref} · ${nom} · lote entero descartado (${MOTIVOS_MERMA[p.motivo] || p.motivo}, ${bandejasTexto(p.bandejas || 0)})`];
      if (p.desde.length) out.push(`🧺 Quedan libres: ${codigosCompactos(p.desde, c.racks)}`);
      return out;
    }
    case 'ambiente':
      return [`🌡️ Ambiente: ${[p.temperatura !== null ? `${String(p.temperatura).replace('.', ',')} °C` : null, p.humedad !== null ? `${p.humedad} % humedad` : null, p.co2 !== null ? `CO₂ ${p.co2} ppm` : null].filter(Boolean).join(' · ')}`];
    default: return [];
  }
}

function textoPlan(plan, c) {
  const bloques = [];
  if (plan.pasos.length) bloques.push(['📝 Voy a apuntar en el ERP:', ...plan.pasos.flatMap(p => ['', ...lineasPaso(p, c)])].join('\n'));
  for (const q of plan.consultas) bloques.push(`${q.titulo}\n${q.texto}`);
  if (plan.avisos.length) bloques.push(plan.avisos.join('\n'));
  if (plan.preguntas.length) bloques.push(plan.preguntas.join('\n'));
  if (plan.errores.length) bloques.push(plan.errores.map(e => (e.startsWith('❌') ? e : `❌ ${e}`)).join('\n'));
  if (plan.pasos.length && plan.puedeConfirmar) bloques.push('👉 Falta confirmar: pulsa «Confirmar y apuntar».');
  else if (plan.pasos.length && (plan.errores.length || plan.preguntas.length)) bloques.push('⛔ No apunto nada hasta que se aclare lo de arriba.');
  return bloques.join('\n\n');
}

/** Texto final para Muse/WhatsApp después de apuntar (respuesta = lo que devuelve produccion_ejecutar). */
export function textoResultado(plan, respuesta, ctx, { ahora } = {}) {
  const c = ctx.rackPorId ? ctx : prepararContexto(ctx);
  const res = respuesta?.resultados || [];
  const hora = ahora ? ` · ${ahora}` : '';
  const lineas = [`✅ Apuntado en el ERP${hora}`];
  for (const p of plan.pasos) {
    const r = p.op !== undefined ? res[p.op] : null;
    lineas.push('', ...lineasPaso(p, c, { final: true, resultado: r }));
  }
  const avisos = plan.avisos.filter(a => a.startsWith('⚠️'));
  if (avisos.length) lineas.push('', ...avisos);
  return lineas.join('\n');
}

// Para la pantalla: huecos que hay que resaltar en el mapa (destino en verde, origen en gris)
export function huecosDelPlan(plan) {
  const destino = new Set(), origen = new Set();
  for (const p of plan.pasos) {
    for (const h of p.huecos || []) destino.add(`${h.rack_id}-${h.balda}-${h.posicion}`);
    for (const h of p.desde || []) origen.add(`${h.rack_id}-${h.balda}-${h.posicion}`);
  }
  return { destino, origen };
}
