// V143: dónde va cada bandeja (racks, baldas y huecos). Lógica pura, sin React ni Supabase: la usan la pantalla
// Producción → Órdenes, el formulario del lote y scripts/probar-ordenes-produccion.mjs.
//
// Un hueco se escribe RACK-BALDA-HUECO: «B-2-3» = rack B, balda 2 (contando desde abajo), hueco 3 (desde la izquierda).
// En un hueco va un solo lote; caben racks_config.bandejas_por_hueco bandejas apiladas (1 por defecto).
// Los racks de germinación (oscuridad) son los de tipo «germinacion»; los de luz, «crecimiento»; «mixto» vale para los dos.

export const FASES_LOTE = {
  germinacion: { label: 'Germinación', corto: 'G', emoji: '🌑', color: '#F59E0B', texto: 'en oscuridad' },
  crecimiento: { label: 'Luz', corto: 'L', emoji: '☀️', color: '#22C55E', texto: 'en luz' },
  cosechado: { label: 'Cosechado', corto: 'C', emoji: '✂️', color: '#3B82F6', texto: 'cosechado' },
  descartado: { label: 'Descartado', corto: 'D', emoji: '🗑️', color: '#EF4444', texto: 'descartado' },
};

// Fase de un lote aunque venga de antes de la V143 (fase «siembra» o vacía): manda el estado.
export function faseDeLote(l) {
  if (!l) return null;
  if (l.estado === 'cosechado' || ['cosechado', 'granel', 'nevera'].includes(l.fase)) return 'cosechado';
  if (l.estado === 'descartado' || l.fase === 'descartado') return 'descartado';
  if (l.fase === 'crecimiento' || l.estado === 'creciendo') return 'crecimiento';
  return 'germinacion';
}
export const loteActivo = l => !!l && !['cosechado', 'descartado'].includes(l.estado);
export const refLote = l => (l ? (l.codigo || `L-${l.id}`) : '');

export const codigoHueco = (rackCodigo, balda, posicion) => `${rackCodigo}-${balda}-${posicion}`;
export const claveHueco = (rackId, balda, posicion) => `${rackId}-${balda}-${posicion}`;
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export const TIPOS_RACK = {
  germinacion: { label: 'Germinación', emoji: '🌑' },
  crecimiento: { label: 'Luz', emoji: '☀️' },
  mixto: { label: 'Mixto', emoji: '🔄' },
  nevera: { label: 'Nevera', emoji: '❄️' },
};
// Qué tipos de rack valen para cada fase
export const TIPOS_RACK_FASE = { germinacion: ['germinacion', 'mixto'], crecimiento: ['crecimiento', 'mixto'] };
export const rackConLuz = r => ['crecimiento', 'mixto'].includes(r?.tipo || 'crecimiento');

export function racksActivos(racks) {
  return (racks || []).filter(r => r && r.activo !== false)
    .sort((a, b) => (a.orden ?? 999) - (b.orden ?? 999) || String(a.codigo).localeCompare(String(b.codigo)));
}
export function racksParaFase(racks, fase) {
  const tipos = TIPOS_RACK_FASE[fase] || TIPOS_RACK_FASE.crecimiento;
  return racksActivos(racks).filter(r => tipos.includes(r.tipo || 'crecimiento'));
}
export const capacidadHueco = rack => Math.max(1, parseInt(rack?.bandejas_por_hueco, 10) || 1);
export const huecosParaBandejas = (bandejas, rack) => Math.ceil(Math.max(0, Number(bandejas) || 0) / capacidadHueco(rack));
export const totalHuecos = rack => (parseInt(rack?.num_baldas, 10) || 0) * (parseInt(rack?.bandejas_por_balda, 10) || 0);

// Rack por su código («b», «GA») o su nombre
export function buscarRack(texto, racks) {
  const t = norm(texto).replace(/^rack\s+/, '');
  if (!t) return null;
  const activos = racksActivos(racks);
  return activos.find(r => norm(r.codigo) === t) || activos.find(r => norm(r.nombre) === t) || null;
}

// «b-2-3», «B 2 3», «b2-3», «GA-1-2» → el hueco, si existe en la configuración
export function leerHueco(texto, racks) {
  const m = norm(texto).match(/^([a-z]{1,4}\d{0,2}?)[\s-]*(\d{1,2})[\s-]+(\d{1,2})$/);
  if (!m) return null;
  const rack = buscarRack(m[1], racks);
  const balda = parseInt(m[2], 10), posicion = parseInt(m[3], 10);
  if (!rack || balda < 1 || balda > (rack.num_baldas || 0) || posicion < 1 || posicion > (rack.bandejas_por_balda || 0)) return null;
  return { rack_id: rack.id, rack_codigo: rack.codigo, balda, posicion, codigo: codigoHueco(rack.codigo, balda, posicion), capacidad: capacidadHueco(rack) };
}

// Ocupación actual: clave rack-balda-posición → lote_id (sin los lotes de ignorarLotes)
export function mapaOcupacion(loteBandejas, { ignorarLotes = [] } = {}) {
  const ignorar = new Set((ignorarLotes || []).map(Number));
  const mapa = new globalThis.Map();
  for (const b of loteBandejas || []) {
    if (!b || ignorar.has(Number(b.lote_id))) continue;
    mapa.set(claveHueco(b.rack_id, b.balda, b.posicion), Number(b.lote_id));
  }
  return mapa;
}

// Todos los huecos de un rack en el orden en que se llenan: balda 1 → arriba; dentro de la balda, de izquierda a derecha
export function huecosDelRack(rack) {
  const out = [];
  const baldas = parseInt(rack?.num_baldas, 10) || 0, porBalda = parseInt(rack?.bandejas_por_balda, 10) || 0;
  for (let balda = 1; balda <= baldas; balda++) {
    for (let posicion = 1; posicion <= porBalda; posicion++) {
      out.push({ rack_id: rack.id, rack_codigo: rack.codigo, balda, posicion, codigo: codigoHueco(rack.codigo, balda, posicion), capacidad: capacidadHueco(rack) });
    }
  }
  return out;
}

export function huecosLibresRack(rack, ocupacion, reservados = new Set()) {
  return huecosDelRack(rack).filter(h => {
    const k = claveHueco(h.rack_id, h.balda, h.posicion);
    return !ocupacion.has(k) && !reservados.has(k);
  });
}

// Tramos de huecos libres seguidos dentro de cada balda
function tramosLibres(libres) {
  const tramos = [];
  let actual = null;
  for (const h of libres) {
    if (actual && actual.balda === h.balda && h.posicion === actual.huecos[actual.huecos.length - 1].posicion + 1) actual.huecos.push(h);
    else { actual = { balda: h.balda, huecos: [h] }; tramos.push(actual); }
  }
  return tramos;
}

/**
 * Propone dónde poner un lote.
 *  - Primero, un tramo seguido de una sola balda donde quepa entero (el más justo, para no romper tramos grandes),
 *    en el primer rack de la fase que lo tenga.
 *  - Si no, entero en un mismo rack (varias baldas, en orden).
 *  - Si no, repartido entre los racks de la fase. Lo que no quepa queda en «faltan» (bandejas sin hueco).
 * Opciones: fase ('germinacion' | 'crecimiento'), rack (objeto: solo ese rack), desde (hueco: empezar ahí),
 * ignorarLotes (sus huecos cuentan como libres: para mover un lote), reservados (claves ya prometidas a otras órdenes).
 */
export function proponerHuecos({ racks, loteBandejas, bandejas, fase = 'germinacion', rack = null, desde = null, ignorarLotes = [], reservados = new Set() }) {
  const avisos = [];
  const n = Math.max(0, parseInt(bandejas, 10) || 0);
  if (!n) return { huecos: [], faltan: 0, avisos };
  const ocupacion = mapaOcupacion(loteBandejas, { ignorarLotes });
  let candidatos;
  if (desde) {
    rack = racksActivos(racks).find(r => r.id === desde.rack_id) || rack;
  }
  if (rack) {
    candidatos = [rack];
    const tipos = TIPOS_RACK_FASE[fase] || [];
    if (rack.tipo && !tipos.includes(rack.tipo)) {
      avisos.push(fase === 'crecimiento'
        ? `El rack ${rack.codigo} es de ${TIPOS_RACK[rack.tipo]?.label?.toLowerCase() || rack.tipo}: lo pongo ahí porque lo has pedido.`
        : `El rack ${rack.codigo} es de ${TIPOS_RACK[rack.tipo]?.label?.toLowerCase() || rack.tipo}: lo pongo ahí porque lo has pedido.`);
    }
  } else {
    candidatos = racksParaFase(racks, fase);
    if (!candidatos.length) {
      candidatos = racksActivos(racks).filter(r => r.tipo !== 'nevera' && (fase === 'germinacion' || rackConLuz(r)));
      if (candidatos.length) avisos.push(`No hay racks de ${fase === 'crecimiento' ? 'luz' : 'germinación'} configurados: uso los demás.`);
    }
  }
  const libresDe = r => {
    let libres = huecosLibresRack(r, ocupacion, reservados);
    if (desde && r.id === desde.rack_id) {
      const inicio = (desde.balda - 1) * (r.bandejas_por_balda || 0) + desde.posicion;
      libres = libres.filter(h => (h.balda - 1) * (r.bandejas_por_balda || 0) + h.posicion >= inicio);
    }
    return libres;
  };

  // 1) Un tramo seguido de una sola balda
  if (!desde) {
    for (const r of candidatos) {
      const necesarios = huecosParaBandejas(n, r);
      const caben = tramosLibres(libresDe(r)).filter(t => t.huecos.length >= necesarios)
        .sort((a, b) => a.huecos.length - b.huecos.length || a.balda - b.balda || a.huecos[0].posicion - b.huecos[0].posicion);
      if (caben.length) return { huecos: caben[0].huecos.slice(0, necesarios), faltan: 0, avisos };
    }
  }
  // 2) Entero en un mismo rack (varias baldas)
  for (const r of candidatos) {
    const necesarios = huecosParaBandejas(n, r);
    const libres = libresDe(r);
    if (libres.length >= necesarios) {
      const huecos = libres.slice(0, necesarios);
      return { huecos, faltan: 0, avisos };
    }
    if (desde) break; // con un hueco de inicio no se salta a otro rack sin avisar
  }
  // 3) Repartido entre racks
  const huecos = [];
  let quedan = n;
  for (const r of candidatos) {
    for (const h of libresDe(r)) {
      if (quedan <= 0) break;
      huecos.push(h);
      quedan -= capacidadHueco(r);
    }
    if (quedan <= 0) break;
  }
  const faltan = Math.max(0, quedan);
  if (huecos.length && faltan === 0) avisos.push('No cabe entero en un rack: va repartido.');
  if (faltan > 0) {
    avisos.push(huecos.length
      ? `⚠️ Solo hay sitio para ${n - faltan} de ${n} bandejas en los racks de ${fase === 'crecimiento' ? 'luz' : 'germinación'}: ${faltan} se quedan sin hueco.`
      : `⚠️ No queda ningún hueco libre en los racks de ${fase === 'crecimiento' ? 'luz' : 'germinación'}${rack ? ` (${rack.codigo})` : ''}: las ${n} bandejas se quedan sin hueco.`);
  }
  return { huecos, faltan, avisos };
}

// Cuántas bandejas van en cada hueco (para lotes apilados): [{...hueco, bandejas}]
export function repartirBandejas(huecos, bandejas) {
  let quedan = Math.max(0, Number(bandejas) || 0);
  return (huecos || []).map(h => {
    const aqui = Math.min(quedan, h.capacidad || 1);
    quedan -= aqui;
    return { ...h, bandejas: aqui };
  });
}

// Huecos que se liberan si un lote pierde «n» bandejas: los últimos que ya no hacen falta
export function huecosQueSobran(lote, loteBandejas, racks, n) {
  const mios = ordenarHuecos((loteBandejas || []).filter(b => Number(b.lote_id) === Number(lote?.id)), racks);
  const quedan = Math.max(0, (lote?.bandejas || 0) - n);
  const porRack = new globalThis.Map(racksActivos(racks).map(r => [r.id, r]));
  // Se quedan los primeros huecos hasta que quepan las bandejas que quedan
  let cabe = 0, seQuedan = 0;
  for (const h of mios) {
    if (cabe >= quedan) break;
    cabe += capacidadHueco(porRack.get(h.rack_id));
    seQuedan++;
  }
  return mios.slice(seQuedan).map(h => h.codigo_ubicacion || codigoHueco(h.rack_codigo, h.balda, h.posicion));
}

// Ordena huecos (de lote_bandejas o propuestos) por rack, balda y posición
export function ordenarHuecos(huecos, racks) {
  const orden = new globalThis.Map(racksActivos(racks).map((r, i) => [r.id, i]));
  return [...(huecos || [])].sort((a, b) =>
    (orden.get(a.rack_id) ?? 999) - (orden.get(b.rack_id) ?? 999) || a.balda - b.balda || a.posicion - b.posicion);
}

// «1, 2, 3, 5» → «1 a 3 y 5»
export function textoPosiciones(posiciones) {
  const p = [...new Set(posiciones)].sort((a, b) => a - b);
  const trozos = [];
  for (let i = 0; i < p.length;) {
    let j = i;
    while (j + 1 < p.length && p[j + 1] === p[j] + 1) j++;
    trozos.push(j - i >= 2 ? `${p[i]} a ${p[j]}` : j > i ? `${p[i]}, ${p[j]}` : `${p[i]}`);
    i = j + 1;
  }
  if (trozos.length <= 1) return trozos[0] || '';
  return `${trozos.slice(0, -1).join(', ')} y ${trozos[trozos.length - 1]}`;
}

// Agrupa huecos por rack y balda: [{ rack_codigo, balda, posiciones, codigos, texto }]
export function agruparHuecos(huecos, racks) {
  const grupos = [];
  for (const h of ordenarHuecos(huecos, racks)) {
    const rc = h.rack_codigo;
    let g = grupos[grupos.length - 1];
    if (!g || g.rack_codigo !== rc || g.balda !== h.balda) {
      g = { rack_codigo: rc, rack_id: h.rack_id, balda: h.balda, posiciones: [], codigos: [] };
      grupos.push(g);
    }
    g.posiciones.push(h.posicion);
    g.codigos.push(h.codigo || h.codigo_ubicacion || codigoHueco(rc, h.balda, h.posicion));
  }
  for (const g of grupos) {
    const varios = g.posiciones.length > 1;
    g.texto = `Rack ${g.rack_codigo} · balda ${g.balda} · hueco${varios ? 's' : ''} ${textoPosiciones(g.posiciones)}`;
  }
  return grupos;
}

// «B-2-4, B-3-1 … B-4-1 (6)» corto, como ubicacion_resumen
export function resumenHuecos(huecos, racks) {
  const cods = ordenarHuecos(huecos, racks).map(h => h.codigo || h.codigo_ubicacion || codigoHueco(h.rack_codigo, h.balda, h.posicion));
  if (!cods.length) return '';
  if (cods.length <= 3) return cods.join(', ');
  return `${cods[0]} … ${cods[cods.length - 1]} (${cods.length})`;
}

// Celdas de un rack para pintarlo (barquitos): baldas de arriba abajo, huecos de izquierda a derecha
export function celdasRack(rack, loteBandejas, lotesPorId = new globalThis.Map()) {
  const ocup = new globalThis.Map();
  for (const b of loteBandejas || []) if (b.rack_id === rack.id) ocup.set(`${b.balda}-${b.posicion}`, b);
  const filas = [];
  for (let balda = rack.num_baldas || 0; balda >= 1; balda--) {
    const fila = { balda, celdas: [] };
    for (let posicion = 1; posicion <= (rack.bandejas_por_balda || 0); posicion++) {
      const b = ocup.get(`${balda}-${posicion}`);
      fila.celdas.push({ balda, posicion, codigo: codigoHueco(rack.codigo, balda, posicion), lote_id: b ? Number(b.lote_id) : null, lote: b ? lotesPorId.get(Number(b.lote_id)) || null : null });
    }
    filas.push(fila);
  }
  return filas;
}

// Ocupación de cada rack: { rack, total, ocupados, libres }
export function ocupacionRacks(racks, loteBandejas) {
  const ocupacion = mapaOcupacion(loteBandejas);
  return racksActivos(racks).map(r => {
    const total = totalHuecos(r);
    const libres = huecosLibresRack(r, ocupacion).length;
    return { rack: r, total, ocupados: total - libres, libres };
  });
}
