// =====================================================================
// V141 · Quién llama a una Edge Function del ERP y qué puede hacer.
// Copia IDÉNTICA en cada función (supabase/functions/<función>/acceso.js); el original es este archivo.
// Después de cambiarlo: node scripts/comprobar-acceso-funciones.cjs --copiar  (copia y comprueba).
//
// quienLlama(req, supabase) → { tipo, email, id, motivo }   (supabase = cliente con la service role)
//   'cron'    tarea programada (pg_cron) con la cabecera x-rootflow-cron = config_privada.cron_secret
//   'lector'  cuenta de SOLO LECTURA activa (Instinct): perfil con rol 'lector' o token con role 'lector_erp'
//   'erp'     usuario del ERP: sesión con email confirmado @rootflow.es (como hasta la V140)
//   'anonimo' todo lo demás: sin sesión, la clave pública anon, sesión caducada, cuenta de solo lectura
//             desactivada o perfil que no se ha podido comprobar
//
// permitido(quien, accion, reglas)   reglas = { cron: [...] | true, erp: [...] | true, lector: [...] }
//   Lo que no está en las reglas NO se permite. La cuenta de solo lectura solo puede usar las acciones de su
//   lista, que tienen que ser de consulta: nada que escriba, envíe a terceros, cobre o pague.
//   Una acción nueva no se abre sola a la cuenta de solo lectura: hay que añadirla a su lista a propósito.
// =====================================================================

export const CABECERA_CRON = "x-rootflow-cron";
const DOMINIO_ERP = "@rootflow.es";
const CACHE_SECRETO_MS = 5 * 60 * 1000;
let secreto = { valor: null, leido: 0 };

// Comparación en tiempo constante (no da pistas del secreto por lo que tarda)
const iguales = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || !a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

async function secretoCron(supabase) {
  if (secreto.valor && Date.now() - secreto.leido < CACHE_SECRETO_MS) return secreto.valor;
  const { data, error } = await supabase.from("config_privada").select("valor").eq("clave", "cron_secret").maybeSingle();
  if (error) return null;
  secreto = { valor: data?.valor || null, leido: Date.now() };
  return secreto.valor;
}

export async function quienLlama(req, supabase) {
  const cabecera = req.headers.get(CABECERA_CRON);
  if (cabecera) {
    if (iguales(cabecera, await secretoCron(supabase))) return { tipo: "cron", email: "automatico" };
    return { tipo: "anonimo", motivo: "cabecera de tarea programada no válida" };
  }
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return { tipo: "anonimo", motivo: "sin sesión" };
  let u = null;
  try {
    const { data, error } = await supabase.auth.getUser(jwt);
    if (!error) u = data?.user || null;
  } catch (_) {
    u = null;
  }
  if (!u?.id) return { tipo: "anonimo", motivo: "sin sesión válida" };
  const { data: perfil, error: errPerfil } = await supabase.from("user_profiles").select("rol, activo").eq("id", u.id).maybeSingle();
  if (errPerfil) return { tipo: "anonimo", motivo: "no se ha podido comprobar el perfil" };
  if (u.role === "lector_erp" || perfil?.rol === "lector") {
    if (perfil?.rol === "lector" && perfil.activo === true) return { tipo: "lector", email: u.email || "", id: u.id };
    return { tipo: "anonimo", motivo: "cuenta de solo lectura desactivada" };
  }
  const email = String(u.email || "").toLowerCase();
  if (email.endsWith(DOMINIO_ERP) && u.email_confirmed_at) return { tipo: "erp", email: u.email, id: u.id };
  return { tipo: "anonimo", motivo: "no es un usuario del ERP" };
}

export function permitido(quien, accion, reglas) {
  const r = reglas ? reglas[quien?.tipo] : null;
  return r === true || (Array.isArray(r) && r.includes(accion));
}

// Respuesta de rechazo: 403 a la cuenta de solo lectura, 401 al resto
export function rechazo(quien, cors = {}) {
  const lector = quien?.tipo === "lector";
  const cuerpo = lector
    ? { error: "Cuenta de solo lectura: esta acción no está permitida", solo_lectura: true }
    : { error: "Solo para usuarios del ERP" };
  return new Response(JSON.stringify(cuerpo), { status: lector ? 403 : 401, headers: { ...cors, "Content-Type": "application/json" } });
}
