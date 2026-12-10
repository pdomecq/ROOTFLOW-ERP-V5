-- ============================================================================
-- ROOTFLOW ERP · SQL V134 — TIEMPO REAL EN LAS 30 TABLAS QUE FALTABAN
-- ============================================================================
-- El ERP lee 69 tablas con useRealtime, pero 30 no estaban en la publicación supabase_realtime: lo que
-- guardaba un socio no le aparecía a los demás hasta recargar (pedidos, facturas, gastos, clientes,
-- productos, lotes, asientos, usuarios…). Este SQL las añade.
--
-- ⚠️ Ejecútalo con la V134 ya en producción: desde la V134 el ERP agrupa las recargas (una sola lectura por
-- tabla aunque lleguen muchos avisos seguidos), no relee con la pestaña oculta ni repinta si no cambió nada,
-- y la corrección automática de facturas espera a que todo esté quieto. Con el ERP anterior, cada aviso
-- relee la tabla entera al momento.
--
-- Todas tienen clave primaria (identidad de réplica por defecto): sus UPDATE/DELETE siguen funcionando.
-- No toca datos ni permisos (RLS igual). Idempotente: se puede ejecutar varias veces.
-- `sii_envios` la añade el SQL V127 al crearla.
-- ============================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ajustes_sistema', 'asiento_lineas', 'asientos_contables', 'clientes', 'condiciones_ambientales',
    'facturas', 'gastos', 'historico_precios', 'leads', 'lotes', 'mermas', 'movimientos_stock', 'muestras',
    'notificaciones_config', 'pagos_proveedor', 'pedido_items', 'pedidos', 'pedidos_recurrentes',
    'pedidos_recurrentes_items', 'plantillas_turnos', 'presupuestos', 'productos', 'proveedores',
    'recetas_produccion', 'socios', 'tareas', 'tarifas_cliente', 'turnos', 'user_profiles', 'variedades'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE 'V134: la tabla % no existe, se salta', t;
    ELSIF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

SELECT 'V134 OK — ' || count(p.tablename) || ' de 30 tablas en tiempo real'
       || COALESCE(' · faltan: ' || string_agg(x.t, ', ') FILTER (WHERE p.tablename IS NULL), '') AS resultado
FROM unnest(ARRAY[
    'ajustes_sistema', 'asiento_lineas', 'asientos_contables', 'clientes', 'condiciones_ambientales',
    'facturas', 'gastos', 'historico_precios', 'leads', 'lotes', 'mermas', 'movimientos_stock', 'muestras',
    'notificaciones_config', 'pagos_proveedor', 'pedido_items', 'pedidos', 'pedidos_recurrentes',
    'pedidos_recurrentes_items', 'plantillas_turnos', 'presupuestos', 'productos', 'proveedores',
    'recetas_produccion', 'socios', 'tareas', 'tarifas_cliente', 'turnos', 'user_profiles', 'variedades'
  ]) AS x(t)
LEFT JOIN pg_publication_tables p
  ON p.pubname = 'supabase_realtime' AND p.schemaname = 'public' AND p.tablename = x.t;
