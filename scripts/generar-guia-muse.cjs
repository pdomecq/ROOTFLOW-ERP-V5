// V143: genera public/guia-muse-produccion.pdf a partir de docs/GUIA-MUSE-PRODUCCION.md.
// Ejecutar: node scripts/generar-guia-muse.cjs   (necesita Playwright con Chromium y la fuente Noto Color Emoji)
// Edita siempre el .md y vuelve a generar el PDF: el PDF no se toca a mano.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const ORIGEN = path.join(RAIZ, 'docs', 'GUIA-MUSE-PRODUCCION.md');
const DESTINO = path.join(RAIZ, 'public', 'guia-muse-produccion.pdf');

// ── Markdown → HTML (solo lo que usa la guía: títulos, párrafos, listas anidadas, citas, bloques de código, **negrita**, `código`) ──
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const enLinea = s => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/«([^»]+)»/g, '<span class="frase">«$1»</span>');
const ES_ITEM = /^\s*(?:- |\d+\. )/;
const sangria = s => s.match(/^\s*/)[0].length;

function lista(lineas) {
  const base = sangria(lineas[0]);
  const ordenada = /^\s*\d+\. /.test(lineas[0]);
  const items = [];
  for (const l of lineas) {
    if (sangria(l) === base && ES_ITEM.test(l)) items.push({ texto: l.replace(ES_ITEM, ''), hijos: [] });
    else items[items.length - 1].hijos.push(l);
  }
  const html = items.map(it => {
    let hijos = '';
    if (it.hijos.length) {
      const quitar = Math.min(...it.hijos.filter(h => h.trim()).map(sangria));
      hijos = bloques(it.hijos.map(h => h.slice(quitar)));
    }
    return `<li>${enLinea(it.texto)}${hijos}</li>`;
  }).join('');
  return ordenada ? `<ol>${html}</ol>` : `<ul>${html}</ul>`;
}

function bloques(lineas) {
  let html = '';
  let i = 0;
  while (i < lineas.length) {
    const l = lineas[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) {
      let fin = i + 1;
      while (fin < lineas.length && !lineas[fin].startsWith('```')) fin++;
      html += `<pre>${esc(lineas.slice(i + 1, fin).join('\n'))}</pre>`;
      i = fin + 1;
      continue;
    }
    const t = l.match(/^(#{1,3}) (.*)$/);
    if (t) {
      const n = t[1].length;
      const num = (t[2].match(/^(\d+)\./) || [])[1] || '';
      html += `<h${n}${num ? ` data-n="${num}"` : ''}>${enLinea(t[2])}</h${n}>`;
      i++;
      continue;
    }
    if (l.startsWith('>')) {
      const grupo = [];
      while (i < lineas.length && lineas[i].startsWith('>')) grupo.push(lineas[i++].replace(/^> ?/, ''));
      html += `<blockquote>${bloques(grupo)}</blockquote>`;
      continue;
    }
    if (ES_ITEM.test(l)) {
      const grupo = [];
      while (i < lineas.length && (ES_ITEM.test(lineas[i]) || (lineas[i].trim() && sangria(lineas[i]) > sangria(l)))) grupo.push(lineas[i++]);
      html += lista(grupo);
      continue;
    }
    const grupo = [];
    while (i < lineas.length && lineas[i].trim() && !/^(?:#{1,3} |>|```)/.test(lineas[i]) && !ES_ITEM.test(lineas[i])) grupo.push(lineas[i++].trim());
    html += `<p>${enLinea(grupo.join(' '))}</p>`;
  }
  return html;
}

const CSS = `
  @page { size: A5; margin: 13mm 12mm 15mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Liberation Sans', 'DejaVu Sans', Arial, 'Noto Color Emoji', sans-serif; font-size: 10.2pt; line-height: 1.42; color: #1f2a24; margin: 0; }
  h1 { font-size: 19pt; line-height: 1.15; color: #14532d; margin: 0 0 8pt; }
  h2 { font-size: 13.5pt; color: #14532d; margin: 16pt 0 6pt; padding-bottom: 3pt; border-bottom: 2px solid #bbf7d0; break-after: avoid; }
  h2[data-n="7"] { break-before: page; margin-top: 0; } /* las instrucciones para Muse, en su propia página */
  h3 { font-size: 11pt; color: #166534; margin: 11pt 0 3pt; break-after: avoid; }
  p { margin: 0 0 6pt; }
  ul, ol { margin: 0 0 6pt; padding-left: 15pt; }
  li { margin: 0 0 2.5pt; break-inside: avoid; }
  li > ul, li > ol { margin: 2pt 0 0; }
  strong { color: #0f3d22; }
  .frase { color: #065f46; font-weight: bold; }
  code { font-family: 'DejaVu Sans Mono', 'Liberation Mono', monospace; font-size: 8.6pt; background: #f1f5f2; border-radius: 3px; padding: 0 2px; }
  pre { font-family: 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Color Emoji', monospace; font-size: 8.2pt; line-height: 1.45; background: #f6f8f6; border: 1px solid #dfe7e1; border-radius: 6px; padding: 7pt 8pt; white-space: pre-wrap; break-inside: avoid; margin: 0 0 8pt; }
  blockquote { margin: 0 0 8pt; padding: 7pt 9pt; background: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #16a34a; border-radius: 6px; }
  blockquote p:last-child, blockquote ul:last-child, blockquote ol:last-child { margin-bottom: 0; }
  h1 + blockquote { background: #ecfdf5; font-size: 10.6pt; }
`;

async function main() {
  const md = fs.readFileSync(ORIGEN, 'utf8');
  const titulo = (md.match(/^# (.*)$/m) || [])[1] || 'Producción con Muse';
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${CSS}</style></head>
<body>${bloques(md.replace(/\r/g, '').split('\n'))}</body></html>`;
  let chromium;
  try { ({ chromium } = require('playwright')); } catch {
    console.error('❌ Falta Playwright. Instálalo (npm i -D playwright && npx playwright install chromium) o genera el PDF desde una sesión de Claude Code.');
    process.exit(1);
  }
  const navegador = await chromium.launch();
  try {
    const pagina = await navegador.newPage();
    await pagina.setContent(html, { waitUntil: 'load' });
    await pagina.pdf({
      path: DESTINO,
      format: 'A5',
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;font:7pt Liberation Sans,Arial,sans-serif;color:#6b7c72;padding:0 12mm;display:flex;justify-content:space-between"><span>Rootflow · Producción con Muse</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
    });
  } finally {
    await navegador.close();
  }
  console.log(`✅ ${path.relative(RAIZ, DESTINO)} (${Math.round(fs.statSync(DESTINO).size / 1024)} KB)`);
}

main().catch(e => { console.error('❌', e); process.exit(1); });
