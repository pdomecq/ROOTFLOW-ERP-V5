-- =====================================================================
-- ROOTFLOW ERP · SQL V141 · Cuenta de SOLO LECTURA (Instinct)
-- Guía (alta, baja y sesiones): docs/INSTINCT-CUENTA-LECTURA.md
--
-- Orden de despliegue: 1) este SQL · 2) Edge Functions V141 · 3) web V141 (Vercel) · 4) crear la cuenta.
--
-- 1) Rol de base de datos `lector_erp`: sin login, no hereda de nadie (tampoco de anon ni authenticated).
--    Una cuenta es de solo lectura cuando su perfil tiene rol 'lector' (Ajustes → Usuarios). Un trigger pone
--    entonces auth.users.role = 'lector_erp' y su sesión entra en la base de datos, en Storage y en Realtime
--    con ese rol (campo `role` del token, el mismo mecanismo que distingue anon/authenticated).
-- 2) `lector_erp` solo tiene SELECT en las tablas de negocio de la lista de abajo. Cada una lleva la política
--    «lector_leer», que exige que la cuenta siga ACTIVA (lector_activo()): al desactivarla deja de ver nada
--    al instante, aunque su sesión siga abierta. Ningún INSERT, UPDATE ni DELETE en ninguna tabla.
--    Las tablas nuevas NO le dan acceso solas: Supabase solo concede permisos a anon/authenticated/service_role.
--    Para abrir una tabla nueva:  SELECT lector_habilitar('tabla');   ·  para cerrarla: lector_deshabilitar('tabla').
-- 3) Nunca ve: credenciales (config_privada, webhooks de Slack), el historial (audit_log), los logs de envíos,
--    los tokens del área de cliente ni los identificadores de Stripe. Tampoco, salvo que se habilite,
--    el IBAN de clientes y remesas ni el DNI de las compras a particulares (ver la guía).
--    De ajustes_sistema solo las claves de la lista; de user_profiles solo su propio perfil.
-- 4) Archivos: puede listar y descargar con su sesión (no subir, cambiar, borrar ni crear enlaces firmados) en
--    documentos-corporativos y facturas-gastos.
-- 5) usuario_activo() devuelve false para un perfil 'lector': si su sesión llegara como `authenticated`
--    (p. ej. antes de que se renueve el token), no ve ni toca nada. Las demás cuentas no cambian.
-- 6) Tareas programadas (pg_cron): llaman a las Edge Functions con la cabecera x-rootflow-cron y un secreto
--    que se genera aquí (config_privada.cron_secret; no se imprime ni se guarda en el texto de los cron).
--    Desde la V141 las acciones automáticas (enviar facturas, recordatorios, cobros de Stripe, banco…) exigen
--    esa cabecera o una sesión del ERP: antes cualquiera con la dirección de la función podía lanzarlas.
-- Idempotente: se puede ejecutar varias veces.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Rol lector_erp
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lector_erp') THEN
    CREATE ROLE lector_erp NOLOGIN NOINHERIT;
  END IF;
END $$;
-- La API (PostgREST), Storage y Realtime entran con `authenticator` y cambian al rol del token
GRANT lector_erp TO authenticator;
-- Consultas y exportaciones grandes: como mucho 20 s (authenticated tiene 8 s)
ALTER ROLE lector_erp SET statement_timeout = '20s';

-- ---------------------------------------------------------------------
-- 2) Funciones de apoyo
-- ---------------------------------------------------------------------
-- ¿La sesión es una cuenta de solo lectura ACTIVA? (la miran todas las políticas de lector_erp)
-- Y su sesión sigue abierta: al revocar las sesiones (o al cerrar sesión) el token ya emitido deja de valer
-- al momento en la base de datos, Storage y Realtime, sin esperar a que caduque (Auth y las funciones ya lo rechazan).
CREATE OR REPLACE FUNCTION public.lector_activo()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT p.activo FROM public.user_profiles p WHERE p.id = auth.uid() AND p.rol = 'lector'), false)
     AND EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid AND s.user_id = auth.uid())
$$;
REVOKE ALL ON FUNCTION public.lector_activo() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lector_activo() TO lector_erp, service_role;

-- Id del usuario de la sesión (lector_erp no tiene acceso al esquema auth)
CREATE OR REPLACE FUNCTION public.lector_uid()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$ SELECT auth.uid() $$;
REVOKE ALL ON FUNCTION public.lector_uid() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lector_uid() TO lector_erp, service_role;

-- V141: un perfil 'lector' nunca cuenta como usuario activo con el rol authenticated (todas las políticas
-- de las demás cuentas usan esta función; para ellas no cambia nada: activo AND rol <> 'lector')
CREATE OR REPLACE FUNCTION public.usuario_activo()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT activo AND rol IS DISTINCT FROM 'lector' FROM public.user_profiles WHERE id = auth.uid()), false)
$function$;

-- V141: además de lo de la V105, una cuenta de solo lectura no cambia nada de su perfil
CREATE OR REPLACE FUNCTION public.proteger_perfil()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.es_admin() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.rol := 'usuario'; NEW.activo := false; NEW.permisos := NULL; NEW.socio := NULL;
    RETURN NEW;
  END IF;
  IF OLD.rol = 'lector' THEN
    RAISE EXCEPTION 'Cuenta de solo lectura: no puede cambiar su perfil';
  END IF;
  IF NEW.rol IS DISTINCT FROM OLD.rol OR NEW.activo IS DISTINCT FROM OLD.activo
     OR NEW.permisos IS DISTINCT FROM OLD.permisos OR NEW.socio IS DISTINCT FROM OLD.socio THEN
    RAISE EXCEPTION 'Solo un administrador puede cambiar roles, permisos o activar usuarios';
  END IF;
  RETURN NEW;
END $function$;

-- Perfil con rol 'lector' ⇒ su sesión usa el rol lector_erp (auth.users.role). Si deja de ser 'lector',
-- vuelve a 'authenticated'. Solo toca la cuenta cuyo rol cambia a 'lector' o deja de serlo.
CREATE OR REPLACE FUNCTION public.sincronizar_rol_lector()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.rol = 'lector' THEN
    UPDATE auth.users SET role = 'lector_erp' WHERE id = NEW.id AND role IS DISTINCT FROM 'lector_erp';
  ELSIF TG_OP = 'UPDATE' AND OLD.rol = 'lector' THEN
    UPDATE auth.users SET role = 'authenticated' WHERE id = NEW.id AND role = 'lector_erp';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sincronizar_rol_lector() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_sincronizar_rol_lector ON public.user_profiles;
CREATE TRIGGER trg_sincronizar_rol_lector AFTER INSERT OR UPDATE OF rol ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sincronizar_rol_lector();

-- Abre una tabla a la cuenta de solo lectura (SELECT + política «lector_leer»).
-- p_sin_columnas: columnas que NO verá (se concede el resto columna a columna; las columnas que se añadan
-- después a esa tabla tampoco las verá hasta volver a ejecutarla). Sin p_sin_columnas: toda la tabla.
CREATE OR REPLACE FUNCTION public.lector_habilitar(p_tabla text, p_sin_columnas text[] DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_rel regclass := to_regclass('public.' || quote_ident(p_tabla));
  v_cols text;
BEGIN
  IF v_rel IS NULL THEN RAISE EXCEPTION 'No existe la tabla public.%', p_tabla; END IF;
  IF p_tabla = ANY (ARRAY['config_privada', 'config_slack', 'notificaciones_config', 'audit_log', 'user_profiles', 'usuarios']) THEN
    RAISE EXCEPTION 'La tabla % tiene credenciales o datos de administración: no se abre a la cuenta de solo lectura', p_tabla;
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = v_rel) THEN
    RAISE EXCEPTION 'La tabla % no tiene RLS activado: actívalo (y sus políticas) antes de abrirla', p_tabla;
  END IF;
  EXECUTE format('REVOKE ALL ON %s FROM lector_erp', v_rel);
  IF p_sin_columnas IS NULL OR cardinality(p_sin_columnas) = 0 THEN
    EXECUTE format('GRANT SELECT ON %s TO lector_erp', v_rel);
  ELSE
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_rel AND a.attnum > 0 AND NOT a.attisdropped AND NOT (a.attname = ANY (p_sin_columnas));
    EXECUTE format('GRANT SELECT (%s) ON %s TO lector_erp', v_cols, v_rel);
  END IF;
  EXECUTE format('DROP POLICY IF EXISTS lector_leer ON %s', v_rel);
  EXECUTE format('CREATE POLICY lector_leer ON %s FOR SELECT TO lector_erp USING ((SELECT public.lector_activo()))', v_rel);
  RETURN 'Solo lectura: abierta ' || p_tabla || COALESCE(' sin ' || array_to_string(p_sin_columnas, ', '), '');
END $$;
REVOKE ALL ON FUNCTION public.lector_habilitar(text, text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lector_deshabilitar(p_tabla text)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_rel regclass := to_regclass('public.' || quote_ident(p_tabla));
BEGIN
  IF v_rel IS NULL THEN RAISE EXCEPTION 'No existe la tabla public.%', p_tabla; END IF;
  EXECUTE format('REVOKE ALL ON %s FROM lector_erp', v_rel);
  EXECUTE format('DROP POLICY IF EXISTS lector_leer ON %s', v_rel);
  RETURN 'Solo lectura: cerrada ' || p_tabla;
END $$;
REVOKE ALL ON FUNCTION public.lector_deshabilitar(text) FROM PUBLIC, anon, authenticated, service_role;

-- Qué puede leer la cuenta de solo lectura: tablas y columnas (la usan la web y la API de Instinct).
-- Columnas restringidas ⇒ todas = false y hay que pedir esas columnas (select=* da error 42501).
CREATE OR REPLACE FUNCTION public.lector_columnas(p_tabla text DEFAULT NULL)
RETURNS TABLE (tabla text, columnas text[], todas boolean)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT c.relname::text,
         array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE has_column_privilege('lector_erp', c.oid, a.attnum, 'SELECT')),
         bool_and(has_column_privilege('lector_erp', c.oid, a.attnum, 'SELECT'))
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p')
     AND (p_tabla IS NULL OR c.relname = p_tabla)
     AND (SELECT public.lector_activo())
   GROUP BY c.relname
  HAVING bool_or(has_column_privilege('lector_erp', c.oid, a.attnum, 'SELECT'))
   ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.lector_columnas(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lector_columnas(text) TO lector_erp;

-- ---------------------------------------------------------------------
-- 3) Tablas que puede leer
-- ---------------------------------------------------------------------
DO $$
DECLARE
  t text;
  -- Tablas de negocio completas (todos los módulos). NO están: config_privada, config_slack, configuracion,
  -- notificaciones_config, audit_log, email_log, slack_log, stripe_eventos, usuarios (credenciales, historial y logs).
  completas text[] := ARRAY[
    'albaran_pedidos', 'albaranes', 'alertas', 'alias_banco_cliente', 'aportaciones_socios', 'asiento_lineas',
    'asientos_contables', 'ausencias_socios', 'cliente_contactos', 'compras_material', 'condiciones_ambientales',
    'contactos_desarrollo', 'documentos_corporativos', 'etiquetas_generadas', 'eventos_calendario',
    'extractos_bancarios', 'facturas', 'facturas_recibidas', 'facturas_semanales', 'gastos', 'historico_precios',
    'insumo_movimientos', 'insumos', 'interacciones_desarrollo', 'lead_actividades', 'leads', 'lote_bandejas',
    'lote_movimientos', 'lotes', 'mandatos_sepa', 'mapeo_categorias_coste', 'materiales', 'mermas', 'mezclas',
    'movimientos_banco', 'movimientos_stock', 'muestra_items', 'muestras', 'notas_kilometraje', 'pagos_proveedor',
    'pedido_items', 'pedidos', 'pedidos_recurrentes', 'pedidos_recurrentes_items', 'planes_produccion',
    'plantillas_turnos', 'presupuesto_items', 'presupuestos', 'productos', 'proveedores', 'racks_config',
    'recetas_produccion', 'recibos_tpv', 'recordatorios_cobro', 'recuentos_material', 'reembolsos_socios',
    'remesas_sepa', 'sii_envios', 'socios', 'solicitudes_cliente', 'tareas', 'tareas_calendario', 'tarifas_cliente',
    'turnos', 'variedades'];
BEGIN
  FOREACH t IN ARRAY completas LOOP
    IF to_regclass('public.' || quote_ident(t)) IS NULL THEN
      RAISE NOTICE 'V141: no existe la tabla %, se salta', t;
      CONTINUE;
    END IF;
    PERFORM public.lector_habilitar(t);
  END LOOP;
  -- Con columnas fuera: token del área de cliente e identificadores de Stripe (credenciales: nunca),
  -- IBAN y DNI de terceros (datos sensibles: se pueden abrir, ver la guía)
  PERFORM public.lector_habilitar('clientes', ARRAY['portal_token', 'stripe_customer_id', 'stripe_payment_method_id', 'stripe_mandate_id', 'iban', 'sepa_iban']);
  PERFORM public.lector_habilitar('compras_particulares', ARRAY['vendedor_dni', 'firmante_dni']);
  PERFORM public.lector_habilitar('remesas_sepa_items', ARRAY['iban_deudor']);
END $$;

-- Ajustes: solo estas claves (si algún día se guarda una clave secreta en ajustes_sistema, no la verá)
GRANT SELECT ON public.ajustes_sistema TO lector_erp;
DROP POLICY IF EXISTS lector_leer ON public.ajustes_sistema;
CREATE POLICY lector_leer ON public.ajustes_sistema FOR SELECT TO lector_erp
  USING ((SELECT public.lector_activo()) AND clave = ANY (ARRAY[
    'aviso_cobros_email', 'banco_al_dia', 'banco_ignorar', 'banco_reglas', 'cobros_recordatorios_auto',
    'cobros_recordatorios_dias', 'facturas_envio_auto', 'facturas_envio_copia', 'facturas_envio_desde',
    'facturas_envio_ultima', 'fiscal_presentados', 'GOOGLE_REVIEW_URL', 'is_tipo', 'iva_mensual_desde',
    'litros_sustrato_por_bandeja', 'recurrentes_auto', 'stripe_cobro_momento', 'tesoreria_excluir',
    'tesoreria_saldo_minimo']));

-- Su propio perfil (la web lo necesita para saber que es de solo lectura), aunque esté desactivada
GRANT SELECT ON public.user_profiles TO lector_erp;
DROP POLICY IF EXISTS lector_leer ON public.user_profiles;
CREATE POLICY lector_leer ON public.user_profiles FOR SELECT TO lector_erp
  USING (id = (SELECT public.lector_uid()));

-- ---------------------------------------------------------------------
-- 4) Archivos: listar y descargar en los dos buckets del ERP (nada de subir, mover ni borrar)
--    Siempre con su sesión: no puede crear enlaces firmados, porque un enlace firmado se descarga sin sesión y
--    sigue valiendo hasta que caduca aunque la cuenta se desactive (la web le abre los documentos descargándolos).
-- ---------------------------------------------------------------------
GRANT USAGE ON SCHEMA storage TO lector_erp;
GRANT SELECT ON storage.objects TO lector_erp;
GRANT SELECT ON storage.buckets TO lector_erp;
DROP POLICY IF EXISTS lector_leer_archivos ON storage.objects;
CREATE POLICY lector_leer_archivos ON storage.objects FOR SELECT TO lector_erp
  USING (bucket_id = ANY (ARRAY['documentos-corporativos', 'facturas-gastos']) AND (SELECT public.lector_activo())
         AND COALESCE(current_setting('storage.operation', true), '') NOT IN ('storage.object.sign', 'storage.object.sign_many'));
DROP POLICY IF EXISTS lector_ver_buckets ON storage.buckets;
CREATE POLICY lector_ver_buckets ON storage.buckets FOR SELECT TO lector_erp
  USING (id = ANY (ARRAY['documentos-corporativos', 'facturas-gastos']) AND (SELECT public.lector_activo()));

-- ---------------------------------------------------------------------
-- 5) Revisión: qué puede tocar la cuenta de solo lectura (SELECT * FROM lector_revision();)
--    Las filas «ALERTA» no deberían existir nunca.
--    La cuenta no puede conectarse a la base de datos: solo llega a ella a través de la API (esquemas public y
--    graphql_public), Storage (storage) y Realtime (realtime). Los permisos que Supabase da a PUBLIC en esquemas
--    internos (net, cron…) los tiene cualquier rol, también anon, y salen como «info»: no los puede usar.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lector_revision()
RETURNS TABLE (tipo text, objeto text, detalle text)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH esquemas AS (
    SELECT n.oid, n.nspname, n.nspname IN ('public', 'graphql_public', 'storage', 'realtime') AS api
      FROM pg_catalog.pg_namespace n
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'
       AND has_schema_privilege('lector_erp', n.oid, 'USAGE')
  ), tablas AS (
    SELECT e.nspname, e.api, c.relname, c.relkind, c.relrowsecurity,
           CASE WHEN c.relkind = 'S' THEN has_sequence_privilege('lector_erp', c.oid, 'USAGE') OR has_sequence_privilege('lector_erp', c.oid, 'UPDATE')
                ELSE has_table_privilege('lector_erp', c.oid, 'INSERT') OR has_table_privilege('lector_erp', c.oid, 'UPDATE')
                  OR has_table_privilege('lector_erp', c.oid, 'DELETE') OR has_table_privilege('lector_erp', c.oid, 'TRUNCATE')
                  OR has_any_column_privilege('lector_erp', c.oid, 'INSERT') OR has_any_column_privilege('lector_erp', c.oid, 'UPDATE') END AS escribe,
           CASE WHEN c.relkind = 'S' THEN has_sequence_privilege('lector_erp', c.oid, 'SELECT')
                ELSE has_any_column_privilege('lector_erp', c.oid, 'SELECT') END AS lee,
           EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid AND 'lector_erp'::regrole = ANY (p.polroles)) AS con_politica
      FROM pg_catalog.pg_class c JOIN esquemas e ON e.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  )
  -- Escrituras en tablas (o secuencias) de los esquemas a los que llega
  SELECT 'ALERTA', nspname || '.' || relname, 'puede escribir (INSERT/UPDATE/DELETE/TRUNCATE o nextval)' FROM tablas WHERE api AND escribe
  UNION ALL
  -- Lectura sin RLS o sin la política que comprueba que la cuenta sigue activa
  SELECT 'ALERTA', nspname || '.' || relname,
         CASE WHEN relkind = 'S' THEN 'puede leer la secuencia' WHEN NOT relrowsecurity THEN 'la puede leer y no tiene RLS' ELSE 'la puede leer sin política de lector' END
    FROM tablas WHERE api AND lee AND (relkind = 'S' OR NOT relrowsecurity OR NOT con_politica)
  UNION ALL
  SELECT 'info', nspname || '.' || relname, 'permiso de PUBLIC (lo tiene cualquier rol, también anon) en un esquema interno que la API no publica'
    FROM tablas WHERE NOT api AND (lee OR escribe)
  UNION ALL
  -- Crear objetos en algún esquema (funciones, tablas…)
  SELECT 'ALERTA', 'esquema ' || n.nspname, 'puede crear objetos'
    FROM pg_catalog.pg_namespace n WHERE has_schema_privilege('lector_erp', n.oid, 'CREATE')
  UNION ALL
  -- El rol en sí: sin login, sin saltarse RLS, sin crear roles ni bases de datos
  SELECT 'ALERTA', r.rolname, 'el rol puede iniciar sesión, saltarse RLS o crear roles/bases de datos'
    FROM pg_catalog.pg_roles r
   WHERE r.rolname = 'lector_erp' AND (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
  UNION ALL
  -- Tablas con credenciales o de administración
  SELECT 'ALERTA', 'public.' || t, 'tabla de credenciales o administración legible'
    FROM unnest(ARRAY['config_privada', 'config_slack', 'notificaciones_config', 'audit_log', 'usuarios', 'email_log', 'slack_log', 'stripe_eventos']) t
   WHERE to_regclass('public.' || t) IS NOT NULL AND has_any_column_privilege('lector_erp', to_regclass('public.' || t), 'SELECT')
  UNION ALL
  SELECT 'ALERTA', 'public.clientes.' || col, 'columna con credenciales legible'
    FROM unnest(ARRAY['portal_token', 'stripe_customer_id', 'stripe_payment_method_id', 'stripe_mandate_id']) col
   WHERE to_regclass('public.clientes') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'public.clientes'::regclass AND a.attname = col AND NOT a.attisdropped)
     AND has_column_privilege('lector_erp', 'public.clientes'::regclass, col, 'SELECT')
  UNION ALL
  -- Funciones SECURITY DEFINER que puede ejecutar (aparte de las suyas) en los esquemas a los que llega
  SELECT 'ALERTA', n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')',
         'función SECURITY DEFINER ejecutable por la cuenta de solo lectura'
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname IN ('public', 'graphql_public', 'storage', 'realtime') AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
     AND p.proname NOT IN ('lector_activo', 'lector_uid')
     AND has_function_privilege('lector_erp', p.oid, 'EXECUTE')
     AND has_schema_privilege('lector_erp', n.oid, 'USAGE')
  UNION ALL
  -- Roles de los que hereda (no debería haber ninguno)
  SELECT 'ALERTA', r.rolname, 'lector_erp es miembro de este rol'
    FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid = m.roleid
   WHERE m.member = 'lector_erp'::regrole
  UNION ALL
  -- Lo que sí puede leer (informativo)
  SELECT 'lee', c.relname::text, CASE WHEN has_table_privilege('lector_erp', c.oid, 'SELECT') THEN 'toda la tabla' ELSE 'sin las columnas ' || (
           SELECT string_agg(a.attname::text, ', ' ORDER BY a.attnum) FROM pg_catalog.pg_attribute a
            WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND NOT has_column_privilege('lector_erp', c.oid, a.attnum, 'SELECT')) END
    FROM pg_catalog.pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
     AND has_any_column_privilege('lector_erp', c.oid, 'SELECT')
  UNION ALL
  SELECT 'archivos', p.polname::text, pg_catalog.pg_get_expr(p.polqual, p.polrelid)
    FROM pg_catalog.pg_policy p WHERE p.polrelid = 'storage.objects'::regclass AND 'lector_erp'::regrole = ANY (p.polroles)
  UNION ALL
  SELECT 'cuenta', u.email::text, 'rol en la sesión: ' || u.role || ' · perfil ' || COALESCE(pr.rol, '—') || CASE WHEN pr.activo THEN ' (activa)' ELSE ' (DESACTIVADA)' END
    FROM auth.users u LEFT JOIN public.user_profiles pr ON pr.id = u.id
   WHERE u.role = 'lector_erp' OR pr.rol = 'lector'
  ORDER BY 1, 2
$$;
REVOKE ALL ON FUNCTION public.lector_revision() FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6) Tareas programadas con cabecera secreta
-- ---------------------------------------------------------------------
INSERT INTO public.config_privada (clave, valor)
SELECT 'cron_secret', encode(extensions.gen_random_bytes(32), 'hex')
WHERE NOT EXISTS (SELECT 1 FROM public.config_privada WHERE clave = 'cron_secret');

DO $$
DECLARE
  j record;
  v_url text;
  v_body text;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'V141: pg_cron no está instalado, no hay tareas que cambiar';
    RETURN;
  END IF;
  FOR j IN SELECT jobid, jobname, command FROM cron.job
            WHERE jobname LIKE 'rootflow-%' AND command ILIKE '%net.http_post%' AND command NOT ILIKE '%x-rootflow-cron%'
  LOOP
    v_url := substring(j.command FROM $re$url\s*:=\s*'([^']+)'$re$);
    v_body := substring(j.command FROM $re$body\s*:=\s*'([^']+)'::jsonb$re$);
    IF v_url IS NULL OR v_body IS NULL THEN
      RAISE NOTICE 'V141: no reconozco la tarea %, cámbiala a mano', j.jobname;
      CONTINUE;
    END IF;
    PERFORM cron.alter_job(j.jobid, command := format(
      $c$SELECT net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-rootflow-cron', (SELECT valor FROM public.config_privada WHERE clave = 'cron_secret')), body := %L::jsonb);$c$,
      v_url, v_body));
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

SELECT 'V141 OK — solo lectura: ' ||
  (SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND has_any_column_privilege('lector_erp', c.oid, 'SELECT')) || ' tablas legibles · alertas de lector_revision(): ' ||
  (SELECT count(*) FROM public.lector_revision() WHERE tipo = 'ALERTA') || ' (debe ser 0) · tareas programadas con cabecera: ' ||
  CASE WHEN to_regclass('cron.job') IS NULL THEN 'sin pg_cron' ELSE (xpath('/row/n/text()', query_to_xml(
    $q$SELECT count(*) FILTER (WHERE command ILIKE '%x-rootflow-cron%') || ' de ' || count(*) AS n FROM cron.job WHERE jobname LIKE 'rootflow-%'$q$,
    false, true, '')))[1]::text END ||
  ' · secreto de las tareas: ' || (SELECT CASE WHEN EXISTS (SELECT 1 FROM public.config_privada WHERE clave = 'cron_secret') THEN 'creado' ELSE 'FALTA' END)
  AS resultado;
