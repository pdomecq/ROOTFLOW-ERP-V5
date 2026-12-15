-- =====================================================================
-- ROOTFLOW ERP · V142 · PROSPECCIÓN DE RESTAURANTES (el mapa de Nico)
--
-- · prospeccion_locales: el listado largo de bares y restaurantes («identificados») con su punto en el mapa
--   y cómo va cada uno (sin visitar, visitado, volver, interesado, no le interesa, cliente, descartado).
--   El listado se importa desde el ERP (Comercial → Prospección → Importar listado): los datos no van al
--   repositorio. `clave` (nombre + calle + número + CP) impide meter dos veces el mismo local.
-- · prospeccion_visitas: cada visita o llamada a un local (con quién habló, notas, si dejó muestra, cuándo
--   volver). Al apuntar una, el local se pone al día solo (estado, nº de visitas, última visita, próxima acción).
--   Un local con visitas no se puede borrar (se descarta): así no se pierde lo que se habló.
-- · prospeccion_guardar_coordenadas(datos): guarda de una vez los puntos que encuentra el geocodificador.
-- · La cuenta de solo lectura (Instinct) puede consultarlas, como el resto de datos de negocio.
-- · Quien ya ve Leads con una lista de secciones propia (Nico y Guzmán) pasa a ver también «Prospección».
--
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================

-- 1) Locales
CREATE TABLE IF NOT EXISTS public.prospeccion_locales (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  direccion TEXT,
  codigo_postal TEXT,
  municipio TEXT,
  barrio TEXT,
  telefono TEXT,
  email TEXT,
  web TEXT,
  tipo TEXT,
  cocina TEXT,
  precio TEXT,
  rating NUMERIC(2,1),
  num_resenas INTEGER,
  google_maps_url TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  geo_precision TEXT,                 -- portal | calle | cp | excel | manual | gps | no_encontrado
  geo_intentado_at TIMESTAMPTZ,       -- ya se buscó en el geocodificador (para no repetir los que no salen)
  estado TEXT NOT NULL DEFAULT 'pendiente',
  prioridad SMALLINT NOT NULL DEFAULT 0, -- 0 normal · 1 a 3 estrellas
  visitas INTEGER NOT NULL DEFAULT 0,
  ultima_visita TIMESTAMPTZ,
  proxima_accion DATE,
  proxima_accion_nota TEXT,
  contacto TEXT,                      -- con quién se habla (encargado, chef…)
  notas TEXT,
  lead_id INTEGER REFERENCES public.leads(id) ON DELETE SET NULL,
  cliente_id INTEGER REFERENCES public.clientes(id) ON DELETE SET NULL,
  origen TEXT NOT NULL DEFAULT 'importado', -- importado | manual | gps | crm
  importacion TEXT,                   -- archivo y fecha de la importación (para deshacerla)
  clave TEXT NOT NULL,
  creado_por TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.prospeccion_locales DROP CONSTRAINT IF EXISTS prospeccion_locales_estado_check;
ALTER TABLE public.prospeccion_locales ADD CONSTRAINT prospeccion_locales_estado_check
  CHECK (estado IN ('pendiente', 'visitado', 'volver', 'interesado', 'no_interesa', 'cliente', 'descartado'));
ALTER TABLE public.prospeccion_locales DROP CONSTRAINT IF EXISTS prospeccion_locales_geo_check;
ALTER TABLE public.prospeccion_locales ADD CONSTRAINT prospeccion_locales_geo_check
  CHECK (geo_precision IS NULL OR geo_precision IN ('portal', 'calle', 'cp', 'excel', 'manual', 'gps', 'no_encontrado'));
ALTER TABLE public.prospeccion_locales DROP CONSTRAINT IF EXISTS prospeccion_locales_punto_check;
ALTER TABLE public.prospeccion_locales ADD CONSTRAINT prospeccion_locales_punto_check
  CHECK ((lat IS NULL AND lng IS NULL) OR (lat BETWEEN 27 AND 44.5 AND lng BETWEEN -19 AND 5));
ALTER TABLE public.prospeccion_locales DROP CONSTRAINT IF EXISTS prospeccion_locales_prioridad_check;
ALTER TABLE public.prospeccion_locales ADD CONSTRAINT prospeccion_locales_prioridad_check CHECK (prioridad BETWEEN 0 AND 3);

CREATE UNIQUE INDEX IF NOT EXISTS prospeccion_locales_clave_unica ON public.prospeccion_locales (clave);
CREATE INDEX IF NOT EXISTS prospeccion_locales_estado_idx ON public.prospeccion_locales (estado);
CREATE INDEX IF NOT EXISTS prospeccion_locales_cp_idx ON public.prospeccion_locales (codigo_postal);
CREATE INDEX IF NOT EXISTS prospeccion_locales_proxima_idx ON public.prospeccion_locales (proxima_accion) WHERE proxima_accion IS NOT NULL;
CREATE INDEX IF NOT EXISTS prospeccion_locales_lead_idx ON public.prospeccion_locales (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prospeccion_locales_cliente_idx ON public.prospeccion_locales (cliente_id) WHERE cliente_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prospeccion_locales_sin_punto_idx ON public.prospeccion_locales (id) WHERE lat IS NULL AND geo_intentado_at IS NULL;

CREATE OR REPLACE FUNCTION public.prospeccion_tocar()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_prospeccion_tocar ON public.prospeccion_locales;
CREATE TRIGGER trg_prospeccion_tocar BEFORE UPDATE ON public.prospeccion_locales
  FOR EACH ROW EXECUTE FUNCTION public.prospeccion_tocar();

-- 2) Visitas
CREATE TABLE IF NOT EXISTS public.prospeccion_visitas (
  id SERIAL PRIMARY KEY,
  local_id INTEGER NOT NULL REFERENCES public.prospeccion_locales(id) ON DELETE RESTRICT,
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resultado TEXT NOT NULL,            -- visitado | volver | interesado | no_interesa | cliente | descartado | nota
  contacto TEXT,
  notas TEXT,
  muestra BOOLEAN NOT NULL DEFAULT false,
  proxima_fecha DATE,
  lat DOUBLE PRECISION,               -- dónde estaba el comercial al apuntarla (si dio permiso de ubicación)
  lng DOUBLE PRECISION,
  hecho_por TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.prospeccion_visitas DROP CONSTRAINT IF EXISTS prospeccion_visitas_resultado_check;
ALTER TABLE public.prospeccion_visitas ADD CONSTRAINT prospeccion_visitas_resultado_check
  CHECK (resultado IN ('visitado', 'volver', 'interesado', 'no_interesa', 'cliente', 'descartado', 'nota'));
CREATE INDEX IF NOT EXISTS prospeccion_visitas_local_idx ON public.prospeccion_visitas (local_id, fecha DESC);
CREATE INDEX IF NOT EXISTS prospeccion_visitas_fecha_idx ON public.prospeccion_visitas (fecha DESC);

-- Al apuntar (o borrar) una visita, el local se pone al día: estado, nº de visitas, última visita y próxima acción.
-- SECURITY INVOKER: quien apunta la visita tiene que poder cambiar el local (las mismas políticas).
CREATE OR REPLACE FUNCTION public.prospeccion_tras_visita()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_local integer := COALESCE(NEW.local_id, OLD.local_id);
  ultima record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.prospeccion_locales p SET
      visitas = (SELECT count(*) FROM public.prospeccion_visitas v WHERE v.local_id = p.id AND v.resultado <> 'nota'),
      ultima_visita = (SELECT max(v.fecha) FROM public.prospeccion_visitas v WHERE v.local_id = p.id AND v.resultado <> 'nota'),
      estado = CASE WHEN NEW.resultado <> 'nota' THEN NEW.resultado ELSE p.estado END,
      proxima_accion = CASE WHEN NEW.resultado = 'nota' THEN COALESCE(NEW.proxima_fecha, p.proxima_accion) ELSE NEW.proxima_fecha END,
      proxima_accion_nota = CASE WHEN NEW.proxima_fecha IS NOT NULL THEN NULLIF(left(NEW.notas, 200), '')
                                 WHEN NEW.resultado = 'nota' THEN p.proxima_accion_nota ELSE NULL END,
      contacto = COALESCE(NULLIF(NEW.contacto, ''), p.contacto)
    WHERE p.id = NEW.local_id;
    RETURN NEW;
  END IF;
  -- DELETE: vuelve al resultado de la última visita que quede (o a «sin visitar» / «cliente»)
  SELECT v.resultado, v.proxima_fecha INTO ultima FROM public.prospeccion_visitas v
    WHERE v.local_id = v_local AND v.resultado <> 'nota' ORDER BY v.fecha DESC, v.id DESC LIMIT 1;
  UPDATE public.prospeccion_locales p SET
    visitas = (SELECT count(*) FROM public.prospeccion_visitas v WHERE v.local_id = p.id AND v.resultado <> 'nota'),
    ultima_visita = (SELECT max(v.fecha) FROM public.prospeccion_visitas v WHERE v.local_id = p.id AND v.resultado <> 'nota'),
    estado = COALESCE(ultima.resultado, CASE WHEN p.cliente_id IS NOT NULL THEN 'cliente' ELSE 'pendiente' END),
    proxima_accion = ultima.proxima_fecha
  WHERE p.id = v_local;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_prospeccion_tras_visita ON public.prospeccion_visitas;
CREATE TRIGGER trg_prospeccion_tras_visita AFTER INSERT OR DELETE ON public.prospeccion_visitas
  FOR EACH ROW EXECUTE FUNCTION public.prospeccion_tras_visita();

-- 3) Guardar de una vez los puntos del geocodificador: [{id, lat, lng, geo_precision, codigo_postal}]
--    SECURITY INVOKER: pasa por las mismas políticas que un UPDATE normal (la cuenta de solo lectura no puede).
CREATE OR REPLACE FUNCTION public.prospeccion_guardar_coordenadas(datos jsonb)
RETURNS integer LANGUAGE sql SET search_path = public AS $$
  WITH d AS (
    SELECT * FROM jsonb_to_recordset(COALESCE(datos, '[]'::jsonb))
      AS x(id integer, lat double precision, lng double precision, geo_precision text, codigo_postal text)
  ), u AS (
    UPDATE public.prospeccion_locales p SET
      lat = d.lat, lng = d.lng, geo_precision = d.geo_precision, geo_intentado_at = now(),
      codigo_postal = COALESCE(NULLIF(p.codigo_postal, ''), NULLIF(d.codigo_postal, ''))
    FROM d
    WHERE p.id = d.id AND p.geo_precision IS DISTINCT FROM 'manual' AND p.geo_precision IS DISTINCT FROM 'gps'
    RETURNING 1
  )
  SELECT count(*)::integer FROM u;
$$;
REVOKE ALL ON FUNCTION public.prospeccion_guardar_coordenadas(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prospeccion_guardar_coordenadas(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.prospeccion_guardar_coordenadas(jsonb) TO authenticated;

-- 4) Seguridad: solo usuarios activos del ERP (sin anon; las cuentas desactivadas y la de solo lectura, no)
ALTER TABLE public.prospeccion_locales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prospeccion_visitas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Usuarios activos prospeccion_locales" ON public.prospeccion_locales;
CREATE POLICY "Usuarios activos prospeccion_locales" ON public.prospeccion_locales FOR ALL TO authenticated
  USING ((SELECT public.usuario_activo())) WITH CHECK ((SELECT public.usuario_activo()));
DROP POLICY IF EXISTS "Usuarios activos prospeccion_visitas" ON public.prospeccion_visitas;
CREATE POLICY "Usuarios activos prospeccion_visitas" ON public.prospeccion_visitas FOR ALL TO authenticated
  USING ((SELECT public.usuario_activo())) WITH CHECK ((SELECT public.usuario_activo()));

-- 5) Historial (Ajustes → Historial): borrados de locales y cambios o borrados de visitas.
--    Las altas y los puntos del mapa no se apuntan (una importación son miles de filas).
DROP TRIGGER IF EXISTS trg_auditar ON public.prospeccion_locales;
CREATE TRIGGER trg_auditar AFTER DELETE ON public.prospeccion_locales FOR EACH ROW EXECUTE FUNCTION public.auditar_cambios();
DROP TRIGGER IF EXISTS trg_auditar ON public.prospeccion_visitas;
CREATE TRIGGER trg_auditar AFTER UPDATE OR DELETE ON public.prospeccion_visitas FOR EACH ROW EXECUTE FUNCTION public.auditar_cambios();

-- 6) Tiempo real
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'prospeccion_locales') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.prospeccion_locales;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'prospeccion_visitas') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.prospeccion_visitas;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- 7) Cuenta de solo lectura (V141): puede consultarlas (datos de negocio sin credenciales).
--    Para cerrárselas: SELECT lector_deshabilitar('prospeccion_locales'); SELECT lector_deshabilitar('prospeccion_visitas');
DO $$ BEGIN
  IF to_regprocedure('public.lector_habilitar(text,text[])') IS NOT NULL THEN
    PERFORM public.lector_habilitar('prospeccion_locales');
    PERFORM public.lector_habilitar('prospeccion_visitas');
  END IF;
END $$;

-- 8) La sección nueva para quien ya ve Leads con una lista de secciones propia (Nico y Guzmán tienen permisos
--    a medida: sin esto no verían «Prospección» en el menú). Los roles sin lista propia la ven por su rol.
UPDATE public.user_profiles SET permisos = permisos || '["prospeccion"]'::jsonb
 WHERE jsonb_typeof(permisos) = 'array' AND permisos ? 'leads' AND NOT permisos ? 'prospeccion';

NOTIFY pgrst, 'reload schema';

SELECT 'V142 OK — Prospección: listado de locales, visitas y mapa de Nico' AS resultado;
