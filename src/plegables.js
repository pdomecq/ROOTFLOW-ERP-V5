// V133: bloques plegables en TODO el ERP, sin tocar cada pantalla (igual que tablasInteractivas.js).
// Cada recuadro de una sección (Card o caja redondeada con borde) cuyo primer elemento es un título (h2/h3/h4, solo o
// en una fila con botones) se pliega y despliega pulsando el título; la flechita (▾ / ▸) la pinta el CSS.
//  - Por defecto: abierto el primer bloque de lo que se pinta de una vez (la sección o la pestaña que abres), los avisos
//    (rojo/ámbar o ⚠️/❌…), los que van dentro de otro bloque y los que llevan data-rf-abierto; el resto, plegado (se ve
//    limpio y el detalle, a un toque). Se decide la primera vez que aparece cada bloque y no cambia mientras cargan datos.
//  - Lo que abre o pliega cada uno se recuerda en este navegador (localStorage rf_plegables_v133, por sección + título).
//  - No se pliegan: fichas de una lista (dentro de un elemento con key de React), ventanas (.fixed), tablas,
//    cabecera/menú, recuadros clicables (cursor-pointer) ni los que ya tienen su propio plegado (icono chevron).
//  - Para excluir algo: data-rf-no en el recuadro o en un contenedor. Para que empiece abierto: data-rf-abierto.
// Solo actúa dentro del contenedor con data-rf-seccion (el contenido de la sección abierta; su valor separa las claves).
// Solo pone atributos data-rf-* (React no los toca) y el CSS oculta los hermanos del título: no mueve nodos.

const PREFS = 'rf_plegables_v133';
const leerPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch { return {}; } };
const guardarPrefs = (p) => { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* sin almacenamiento */ } };

const CSS = `
@media screen{
[data-rf-plegado]>[data-rf-cab]~*{display:none!important}
[data-rf-plegado]>[data-rf-cab],[data-rf-plegado]>[data-rf-cab] [data-rf-pt]{margin-bottom:0!important}
}
[data-rf-cab]{cursor:pointer;-webkit-tap-highlight-color:transparent}
[data-rf-cerrado]{align-self:start}
[data-rf-pt]{cursor:pointer;user-select:none}
[data-rf-pt]:focus-visible{outline:2px solid #fb923c;outline-offset:2px;border-radius:6px}
[data-rf-pt]::after{content:"";display:inline-block;flex:0 0 auto;width:.45em;height:.45em;margin-left:.6em;border-right:2px solid currentColor;border-bottom:2px solid currentColor;opacity:.4;transform:translateY(-.2em) rotate(45deg);transition:transform .15s,opacity .15s;vertical-align:middle}
[data-rf-cab]:hover [data-rf-pt]::after,[data-rf-pt]:hover::after{opacity:.85}
[data-rf-plegado]>[data-rf-cab] [data-rf-pt]::after,[data-rf-plegado]>[data-rf-pt]::after{transform:translateY(-.05em) rotate(-45deg)}
@media print{[data-rf-pt]::after{display:none}}
`;

const RE_REDONDO = /(^|\s)rounded-(2xl|xl)(\s|$)/;
const RE_BORDE = /(^|\s)(border(-[0-4])?|shadow(-sm|-md|-lg)?)(\s|$)/;
const SEL_CANDIDATAS = '[class*="rounded-2xl"],[class*="rounded-xl"]';
const SEL_TITULO = 'h2,h3,h4';
const FUERA = '[data-rf-no],header,nav,aside,table,button,a,label,.fixed,[role="dialog"]';
const RE_AVISO_CAJA = /(^|\s)(bg|border)-(red|amber|orange|rose|yellow)-(50|100|200|300)(\/\d+)?(\s|$)/;
const RE_AVISO_TITULO = /(^|\s)text-(red|rose)-\d00(\s|$)/;
const SUELTOS = /^(button|svg|span|a|input|select|img|label|br|i|b|strong|small|em)$/i;
const RE_AVISO_TEXTO = /^\s*(⚠|❌|⛔|🔴|🚨|❗|🛑)/u;

// Clave del título: sin contadores entre paréntesis «(12)» ni importes «1.234,56 €» / «35 %» / «12 kg», que cambian
// con los datos; los demás números se quedan («Modelo 303» y «Modelo 111» son bloques distintos)
const normal = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\([^()]*\d[^()]*\)/g, ' ').replace(/[-+−]?\d[\d.,]*\s*(€|%|kg|g|uds?\.?)(?![a-z])/g, '#')
  .replace(/\s+/g, ' ').trim().slice(0, 90);

let raizActual = null;
const ZONA = '[data-rf-seccion]';
const zonaActual = () => (raizActual ? raizActual.querySelector(ZONA) : null);
let prefs = {};
const porDefecto = new globalThis.Map(); // clave → plegado (decidido la primera vez que se ve, en esta sesión)
let avisar = null;
let ultimoAviso = '';
// En cada tanda de cambios (abrir una sección o una pestaña, llegar datos) el primer bloque nuevo de primer nivel queda
// abierto. Lo que llega en el primer segundo y medio tras abrir una sección (datos que cargan) cuenta como la misma tanda,
// salvo que el usuario haya tocado algo entretanto (p. ej. cambiar de pestaña enseguida: esa es una tanda nueva).
const TANDA_MS = 1500;
let lote = { primero: false, sec: null, t: 0 };
function nuevaTanda() {
  const sec = zonaActual()?.getAttribute('data-rf-seccion') || '';
  const ahora = Date.now();
  if (sec === lote.sec && ahora - lote.t < TANDA_MS) return;
  lote = { primero: false, sec, t: ahora };
}

// ¿Elemento de una lista pintada con .map? React guarda la key en su fibra: si el recuadro o algo por encima de él (hasta
// la sección) lleva key, es una ficha de una lista (clientes, lotes, usuarios…) y no se pliega. Sin fibra (no debería
// pasar con React 18): 3 o más hermanos idénticos, también con el mismo título, se toman por lista.
function fibra(el) {
  const k = Object.keys(el).find(n => n.startsWith('__reactFiber$'));
  return k ? el[k] : null;
}
function esLista(caja) {
  const f0 = fibra(caja);
  if (f0) {
    const zona = caja.closest(ZONA);
    for (let f = f0; f; f = f.return) {
      if (f.stateNode === zona || f.tag === 3) break;
      if (f.key != null) return true;
    }
    return false;
  }
  const padre = caja.parentElement;
  if (!padre) return false;
  const firma = (n) => `${n.tagName}|${n.className}|${n.querySelector(SEL_TITULO)?.textContent || ''}`;
  const f = firma(caja);
  let iguales = 0;
  for (const h of padre.children) if (firma(h) === f && ++iguales >= 3) return true;
  return false;
}

// Devuelve { cont, cab, titulo } si el recuadro se puede plegar
function analizar(caja) {
  if (!(caja instanceof HTMLElement) || !/^(DIV|SECTION|FORM)$/.test(caja.tagName)) return null;
  const cls = caja.className;
  if (typeof cls !== 'string' || !RE_REDONDO.test(cls) || !RE_BORDE.test(cls)) return null;
  // clicables y mensajes centrados de «No hay…» (con su botón de crear): no se pliegan
  if (/(^|\s)(cursor-pointer|text-center)(\s|$)/.test(cls)) return null;
  if (!caja.closest(ZONA) || caja.closest(FUERA)) return null;
  let cont = caja;
  for (let i = 0; i < 2 && cont.childElementCount === 1 && !cont.firstElementChild.matches(SEL_TITULO); i++) cont = cont.firstElementChild;
  if (cont.childElementCount < 2) return null;
  // bajar a un envoltorio de relleno (p-6, space-y…) sí; a la propia fila del título (flex con h3 + botones/icono), no
  if (cont !== caja && /(^|\s)(flex|inline-flex)(\s|$)/.test(cont.className) && !/(^|\s)flex-col(\s|$)/.test(cont.className)) return null;
  const cab = cont.firstElementChild;
  const titulo = cab.matches(SEL_TITULO) ? cab : cab.querySelector(SEL_TITULO);
  if (!titulo || cab.matches('table,ul,ol,form') || cab.querySelector('table,canvas,svg.recharts-surface,ul,ol')) return null;
  const textoCab = (cab.textContent || '').replace(/\s+/g, ' ').trim();
  if (textoCab.length > 240 || !(titulo.textContent || '').trim()) return null;
  // ya tiene su propio plegado o es un título clicable
  if (cab.querySelector('svg[class*="lucide-chevron"]') || cont.querySelector(':scope>svg[class*="lucide-chevron"]')) return null;
  if (/(^|\s)cursor-pointer(\s|$)/.test(`${cab.className} ${titulo.className}`) || cont.closest('.cursor-pointer')) return null;
  if (cab.querySelector('details,summary') || cont.matches('details')) return null;
  // tiene que haber algo que plegar debajo del título (no solo botones, iconos o etiquetas sueltas)
  let hayCuerpo = false;
  for (let n = cab.nextElementSibling; n && !hayCuerpo; n = n.nextElementSibling) if (!SUELTOS.test(n.tagName)) hayCuerpo = true;
  if (!hayCuerpo) return null;
  if (esLista(caja)) return null;
  return { cont, cab, titulo };
}

function clave(titulo) {
  const sec = titulo.closest(ZONA)?.getAttribute('data-rf-seccion') || '';
  return `${sec}|${normal(titulo.textContent)}`;
}

function decidirDefecto(caja, info) {
  if (caja.hasAttribute('data-rf-abierto') || caja.closest('[data-rf-abierto]')) return false;
  if (RE_AVISO_CAJA.test(caja.className) || RE_AVISO_TITULO.test(info.titulo.className) || RE_AVISO_TEXTO.test(info.titulo.textContent || '')) return false;
  // dentro de otro bloque plegable: abierto (al abrir el de fuera se ve todo)
  if (caja.parentElement && caja.parentElement.closest('[data-rf-plegable]')) return false;
  // el primero de la tanda (lo principal de la sección o pestaña que se acaba de abrir), abierto
  if (!lote.primero) { lote.primero = true; return false; }
  return true;
}

function aplicar(caja, info) {
  const { cont, cab, titulo } = info;
  if (!caja.hasAttribute('data-rf-plegable')) caja.setAttribute('data-rf-plegable', '');
  if (cont !== caja && !cont.hasAttribute('data-rf-cuerpo-de')) cont.setAttribute('data-rf-cuerpo-de', '');
  if (!cab.hasAttribute('data-rf-cab')) cab.setAttribute('data-rf-cab', '');
  // si React ha cambiado el título o la fila de cabecera, quita las marcas viejas
  for (const v of cont.querySelectorAll(':scope>[data-rf-cab]')) if (v !== cab) v.removeAttribute('data-rf-cab');
  for (const v of cab.querySelectorAll('[data-rf-pt]')) if (v !== titulo) { v.removeAttribute('data-rf-pt'); v.removeAttribute('role'); v.removeAttribute('tabindex'); v.removeAttribute('aria-expanded'); }
  if (!titulo.hasAttribute('data-rf-pt')) {
    titulo.setAttribute('data-rf-pt', '');
    titulo.setAttribute('role', 'button');
    titulo.setAttribute('tabindex', '0');
  }
  const k = clave(titulo);
  const anterior = caja.getAttribute('data-rf-clave');
  if (anterior !== k) caja.setAttribute('data-rf-clave', k);
  // si React reutiliza el recuadro con otro título (pestaña, dato que cambia), sigue como estaba: sin saltos
  if (!porDefecto.has(k)) porDefecto.set(k, anterior ? cont.hasAttribute('data-rf-plegado') : decidirDefecto(caja, info));
  const plegado = k in prefs ? prefs[k] === 1 : porDefecto.get(k);
  if (plegado !== cont.hasAttribute('data-rf-plegado')) {
    if (plegado) cont.setAttribute('data-rf-plegado', ''); else cont.removeAttribute('data-rf-plegado');
  }
  if (plegado !== caja.hasAttribute('data-rf-cerrado')) { if (plegado) caja.setAttribute('data-rf-cerrado', ''); else caja.removeAttribute('data-rf-cerrado'); }
  const exp = plegado ? 'false' : 'true';
  if (titulo.getAttribute('aria-expanded') !== exp) titulo.setAttribute('aria-expanded', exp);
  const ayuda = plegado ? 'Pulsa para ver el detalle' : 'Pulsa para plegar';
  if (titulo.title !== ayuda) titulo.title = ayuda;
}

function quitar(caja) {
  caja.removeAttribute('data-rf-plegable');
  caja.removeAttribute('data-rf-clave');
  caja.removeAttribute('data-rf-cerrado');
  for (const el of [caja, ...caja.querySelectorAll('[data-rf-plegado],[data-rf-cab],[data-rf-pt],[data-rf-cuerpo-de]')]) {
    if (el !== caja && el.closest('[data-rf-plegable]') !== caja) continue;
    el.removeAttribute('data-rf-plegado'); el.removeAttribute('data-rf-cab'); el.removeAttribute('data-rf-cuerpo-de');
    if (el.hasAttribute('data-rf-pt')) { el.removeAttribute('data-rf-pt'); el.removeAttribute('role'); el.removeAttribute('tabindex'); el.removeAttribute('aria-expanded'); el.removeAttribute('title'); }
  }
}

function revisar(caja) {
  const info = analizar(caja);
  if (info) aplicar(caja, info);
  else if (caja.hasAttribute('data-rf-plegable')) quitar(caja);
}

function contar() {
  if (!avisar) return;
  const zona = zonaActual();
  let total = 0, plegados = 0;
  for (const c of (zona ? zona.querySelectorAll('[data-rf-plegable]') : [])) {
    if (c.parentElement && c.parentElement.closest('[data-rf-plegable]')) continue; // solo los de primer nivel
    total++;
    if (contenedorDe(c).hasAttribute('data-rf-plegado')) plegados++;
  }
  const firma = `${total}|${plegados}`;
  if (firma !== ultimoAviso) { ultimoAviso = firma; avisar({ total, plegados }); }
}

function contenedorDe(caja) {
  // el elemento que lleva data-rf-plegado: el que tiene la cabecera como hijo
  const cab = caja.querySelector('[data-rf-cab]');
  return cab ? cab.parentElement : caja;
}

function alternar(caja, plegar) {
  const cont = contenedorDe(caja);
  const k = caja.getAttribute('data-rf-clave');
  const nuevo = typeof plegar === 'boolean' ? plegar : !cont.hasAttribute('data-rf-plegado');
  if (k) prefs[k] = nuevo ? 1 : 0;
  if (nuevo) cont.setAttribute('data-rf-plegado', ''); else cont.removeAttribute('data-rf-plegado');
  if (nuevo) caja.setAttribute('data-rf-cerrado', ''); else caja.removeAttribute('data-rf-cerrado'); // en una rejilla no se estira
  const t = cont.querySelector(':scope>[data-rf-cab] [data-rf-pt], :scope>[data-rf-pt]');
  if (t) { t.setAttribute('aria-expanded', nuevo ? 'false' : 'true'); t.title = nuevo ? 'Pulsa para ver el detalle' : 'Pulsa para plegar'; }
}

// Plegar (true) o desplegar (false) todos los bloques de primer nivel de la sección abierta
export function plegarTodos(plegar) {
  const zona = zonaActual();
  if (!zona) return;
  for (const c of zona.querySelectorAll('[data-rf-plegable]')) {
    if (c.parentElement && c.parentElement.closest('[data-rf-plegable]')) continue;
    alternar(c, plegar);
  }
  guardarPrefs(prefs);
  contar();
  window.dispatchEvent(new Event('resize')); // las tablas que estaban ocultas recalculan sus columnas (V102)
}

export function activarPlegables(raiz, { alCambiar } = {}) {
  if (!raiz || typeof document === 'undefined') return () => {};
  raizActual = raiz;
  prefs = leerPrefs();
  avisar = alCambiar || null;
  ultimoAviso = '';
  if (!document.getElementById('rf-estilos-plegables')) {
    const s = document.createElement('style'); s.id = 'rf-estilos-plegables'; s.textContent = CSS; document.head.appendChild(s);
  }
  const candidatas = (r) => {
    const out = [];
    if (r.matches && r.matches(SEL_CANDIDATAS)) out.push(r);
    if (r.querySelectorAll) out.push(...r.querySelectorAll(SEL_CANDIDATAS));
    return out;
  };
  let pendiente = null;
  const repasar = () => {
    pendiente = null;
    nuevaTanda();
    try { const z = zonaActual(); if (z) candidatas(z).forEach(revisar); contar(); } catch (e) { console.warn('plegables', e); }
  };
  // Lo nuevo se marca en el mismo instante (antes de pintarse: sin parpadeo); una pasada completa después repasa el resto
  const obs = new MutationObserver((ms) => {
    nuevaTanda();
    const zona = zonaActual();
    let enZona = false;
    try {
      const vistos = new Set();
      for (const m of ms) for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || !zona || !(zona.contains(n) || n.contains(zona))) continue;
        enZona = true;
        const padre = n.parentElement && n.parentElement.closest(SEL_CANDIDATAS);
        if (padre && !vistos.has(padre)) { vistos.add(padre); revisar(padre); }
        for (const c of candidatas(n)) if (!vistos.has(c)) { vistos.add(c); revisar(c); }
      }
      if (enZona) contar();
    } catch (e) { console.warn('plegables', e); }
    if (enZona && !pendiente) pendiente = setTimeout(repasar, 250);
  });
  obs.observe(raiz, { childList: true, subtree: true });
  repasar();
  const clic = (e) => {
    const cab = e.target.closest && e.target.closest('[data-rf-cab]');
    if (!cab || !raiz.contains(cab)) return;
    const inter = e.target.closest('button,a,input,select,textarea,label,summary,[data-rf-nota],[contenteditable="true"]');
    if (inter && cab.contains(inter)) return;
    const sel = window.getSelection && String(window.getSelection() || '');
    if (sel && sel.trim().length > 2) return; // está seleccionando texto para copiarlo
    const caja = cab.parentElement.closest('[data-rf-plegable]');
    if (!caja) return;
    alternar(caja);
    guardarPrefs(prefs);
    contar();
    window.dispatchEvent(new Event('resize'));
  };
  const tecla = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest && e.target.closest('[data-rf-pt]');
    if (!t || !raiz.contains(t)) return;
    e.preventDefault();
    t.click();
  };
  const interaccion = () => { lote.t = 0; }; // lo que se pinte después de tocar algo es una tanda nueva
  document.addEventListener('click', clic);
  document.addEventListener('keydown', tecla);
  document.addEventListener('pointerdown', interaccion, true);
  document.addEventListener('keydown', interaccion, true);
  return () => {
    document.removeEventListener('pointerdown', interaccion, true);
    document.removeEventListener('keydown', interaccion, true);
    obs.disconnect();
    if (pendiente) clearTimeout(pendiente);
    document.removeEventListener('click', clic);
    document.removeEventListener('keydown', tecla);
    if (raizActual === raiz) { raizActual = null; avisar = null; }
  };
}
