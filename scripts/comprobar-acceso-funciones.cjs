#!/usr/bin/env node
// V141 · Comprueba el control de acceso de las Edge Functions (supabase/functions/*).
//   node scripts/comprobar-acceso-funciones.cjs            → solo comprueba (sale con error si algo falla)
//   node scripts/comprobar-acceso-funciones.cjs --copiar   → copia supabase/functions/_compartido/acceso.js
//                                                            a cada función y después comprueba
// Qué mira:
//   1) Toda función importa ./acceso.js y llama a quienLlama() y permitido(): ninguna queda abierta.
//   2) Cada copia de acceso.js es idéntica al original (_compartido/acceso.js).
//   3) Las acciones abiertas a la cuenta de solo lectura en cada función (REGLAS.lector) son exactamente las de
//      FUNCIONES_LECTOR en src/soloLectura.js (lo que deja pasar la web). Solo pueden ser CONSULTAS: nada que
//      escriba, envíe a terceros, cobre o pague. Para abrir una acción nueva hay que añadirla en los dos sitios a
//      propósito (después de comprobar que solo consulta); REGLAS.lector = true nunca.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', 'supabase', 'functions');
const ORIGINAL = path.join(RAIZ, '_compartido', 'acceso.js');
// FUNCIONES_LECTOR de src/soloLectura.js (se lee como texto: este script es CommonJS y aquel archivo, un módulo)
const textoFront = fs.readFileSync(path.join(__dirname, '..', 'src', 'soloLectura.js'), 'utf8');
const bloqueFront = textoFront.match(/export const FUNCIONES_LECTOR\s*=\s*\{([\s\S]*?)\n\};/);
if (!bloqueFront) { console.error('❌ No encuentro FUNCIONES_LECTOR en src/soloLectura.js'); process.exit(1); }
const CONSULTAS_REVISADAS = {};
for (const m of bloqueFront[1].matchAll(/['"]?([\w-]+)['"]?\s*:\s*\[([^\]]*)\]/g)) {
  CONSULTAS_REVISADAS[m[1]] = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
}

const copiar = process.argv.includes('--copiar');
const original = fs.readFileSync(ORIGINAL, 'utf8');
const errores = [];
const funciones = fs.readdirSync(RAIZ, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_') && fs.existsSync(path.join(RAIZ, d.name, 'index.ts')))
  .map((d) => d.name)
  .sort();

for (const fn of funciones) {
  const dir = path.join(RAIZ, fn);
  const index = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');
  const copia = path.join(dir, 'acceso.js');
  if (!/from\s+["']\.\/acceso\.js["']/.test(index)) errores.push(`${fn}: no importa ./acceso.js (función sin control de acceso)`);
  if (!/quienLlama\s*\(/.test(index) || !/permitido\s*\(/.test(index)) errores.push(`${fn}: no llama a quienLlama() y permitido()`);
  if (copiar) fs.writeFileSync(copia, original);
  if (!fs.existsSync(copia)) errores.push(`${fn}: falta acceso.js (node scripts/comprobar-acceso-funciones.cjs --copiar)`);
  else if (fs.readFileSync(copia, 'utf8') !== original) errores.push(`${fn}: acceso.js distinto del original (node scripts/comprobar-acceso-funciones.cjs --copiar)`);

  const m = index.match(/const\s+REGLAS\s*=\s*\{([\s\S]*?)\n?\};/);
  const lector = m && m[1].match(/lector\s*:\s*\[([^\]]*)\]/);
  const acciones = lector ? [...lector[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]) : [];
  if (m && /lector\s*:\s*true/.test(m[1])) errores.push(`${fn}: REGLAS.lector = true abriría TODAS las acciones a la cuenta de solo lectura`);
  const revisadas = CONSULTAS_REVISADAS[fn] || [];
  for (const a of acciones) {
    if (!revisadas.includes(a)) errores.push(`${fn}: la acción «${a}» está abierta a la cuenta de solo lectura en la función pero no en FUNCIONES_LECTOR (src/soloLectura.js): revisa que solo consulte y añádela allí`);
  }
  for (const a of revisadas) {
    if (!acciones.includes(a)) errores.push(`${fn}: FUNCIONES_LECTOR (src/soloLectura.js) deja pasar «${a}» pero la función no la tiene en REGLAS.lector`);
  }
  console.log(`${fn.padEnd(15)} control de acceso ✔ · solo lectura: ${acciones.length ? acciones.join(', ') : '— (ninguna)'}`);
}
for (const fn of Object.keys(CONSULTAS_REVISADAS)) {
  if (!funciones.includes(fn)) errores.push(`FUNCIONES_LECTOR (src/soloLectura.js) menciona «${fn}», que no es ninguna función de supabase/functions`);
}

if (errores.length) {
  console.error('\n❌ ' + errores.join('\n❌ '));
  process.exit(1);
}
console.log(`\n✅ ${funciones.length} funciones con control de acceso y acceso.js idéntico${copiar ? ' (copiado)' : ''}`);
