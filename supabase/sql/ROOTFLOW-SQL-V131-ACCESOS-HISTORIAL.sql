-- =====================================================
-- ROOTFLOW ERP V131 — Último acceso, historial limpio y errores de carga
-- Ejecutar en Supabase → SQL Editor. Se puede ejecutar varias veces.
-- =====================================================

-- 1. ajustes_sistema no tenía created_at: useRealtime ordena por esa columna y cada carga del ERP daba el
--    error «column ajustes_sistema.created_at does not exist» (~25 al día) antes de reintentar sin ordenar.
ALTER TABLE public.ajustes_sistema ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

-- 2. El historial ya no apunta los cambios de user_profiles.last_login (el «último acceso»): eran el 60 % del
--    historial (1.859 de 3.099 filas) y no explican nada. Resto de la función igual que en la V105.
CREATE OR REPLACE FUNCTION public.auditar_cambios()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old jsonb; v_new jsonb; ant jsonb; nue jsonb; k text;
  uid uuid := auth.uid(); mail text; nom text;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' THEN
    ant := '{}'::jsonb; nue := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(v_new) LOOP
      IF k NOT IN ('updated_at', 'last_login') AND (v_new -> k) IS DISTINCT FROM (v_old -> k) THEN
        ant := ant || jsonb_build_object(k, v_old -> k);
        nue := nue || jsonb_build_object(k, v_new -> k);
      END IF;
    END LOOP;
    IF nue = '{}'::jsonb THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'INSERT' THEN nue := v_new;
  ELSE ant := v_old;
  END IF;
  IF uid IS NOT NULL THEN SELECT email, nombre INTO mail, nom FROM public.user_profiles WHERE id = uid; END IF;
  INSERT INTO public.audit_log (usuario_id, usuario_email, usuario_nombre, accion, tabla, registro_id, datos_anteriores, datos_nuevos)
  VALUES (uid, COALESCE(mail, CASE WHEN uid IS NULL THEN 'automático' END), COALESCE(nom, CASE WHEN uid IS NULL THEN 'Automático' END),
          CASE TG_OP WHEN 'INSERT' THEN 'CREAR' WHEN 'UPDATE' THEN 'ACTUALIZAR' ELSE 'ELIMINAR' END,
          TG_TABLE_NAME, COALESCE(v_new ->> 'id', v_old ->> 'id'), ant, nue);
  RETURN COALESCE(NEW, OLD);
END $function$;

-- 3. Se quitan del historial las filas que solo apuntaban el último acceso (no tocan ningún otro campo).
DELETE FROM public.audit_log a
WHERE a.tabla = 'user_profiles' AND a.accion = 'ACTUALIZAR' AND a.descripcion IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_object_keys(COALESCE(a.datos_nuevos, '{}'::jsonb)) k
    WHERE k NOT IN ('last_login', 'updated_at')
  );

-- 4. Contactos adicionales de los clientes (chef, compras…): la tabla de la V19 no existe en esta base de datos,
--    así que la ficha del cliente los perdía sin avisar y cada carga del ERP daba un error.
CREATE TABLE IF NOT EXISTS public.cliente_contactos (
  id SERIAL PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  cargo TEXT,
  email TEXT,
  telefono TEXT,
  notas TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cliente_contactos_cliente ON public.cliente_contactos(cliente_id);

ALTER TABLE public.cliente_contactos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Acceso completo cliente_contactos" ON public.cliente_contactos;
DROP POLICY IF EXISTS "Solo con sesión cliente_contactos" ON public.cliente_contactos;
-- Como el resto de tablas desde la V105: solo usuarios con sesión y activados
CREATE POLICY "Solo con sesión cliente_contactos" ON public.cliente_contactos
  FOR ALL TO authenticated USING ((SELECT public.usuario_activo())) WITH CHECK ((SELECT public.usuario_activo()));

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'cliente_contactos') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cliente_contactos;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';

SELECT 'V131 OK — ajustes_sistema.created_at, historial sin «último acceso» ('
       || (SELECT count(*) FROM public.audit_log) || ' filas en el historial) y tabla cliente_contactos' AS resultado;
