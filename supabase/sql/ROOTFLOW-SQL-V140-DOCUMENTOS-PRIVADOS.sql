-- =====================================================================
-- ROOTFLOW ERP · SQL V140 · Documentos corporativos privados
-- ⚠️ Ejecútalo cuando la V140 ya esté en producción. La versión anterior del ERP abre los documentos con el
--    enlace público y, con el bucket privado, dejaría de poder abrirlos.
--
-- 1) Bucket «documentos-corporativos» (escrituras, DNI, contratos…) PRIVADO. Hasta ahora era público:
--    sin sesión no se podía listar, pero cualquiera con el enlace descargaba el archivo y el enlace no caducaba.
--    Desde la V140 el ERP los abre con un enlace firmado que caduca en 1 h (abrirDocumentoCorp en App.jsx).
-- 2) Sus permisos: solo usuarios con sesión y ACTIVOS (usuario_activo(), como las tablas desde la V105).
-- 3) Bucket «facturas-gastos» (facturas de proveedor, extractos, justificantes): sigue público porque muchos
--    enlaces del ERP y la función leer-factura los abren por URL (pasarlo a privado está en PENDIENTES), pero
--    ya NO se puede listar su contenido sin sesión. Antes la política «facturas_read» (rol public) dejaba ver
--    la lista completa de archivos a cualquiera con la clave anon, que va en el JavaScript de la web.
-- Idempotente.
-- =====================================================================

-- 1) Bucket privado
UPDATE storage.buckets SET public = false WHERE id = 'documentos-corporativos';

-- 2) documentos-corporativos: solo usuarios con sesión y activos
DROP POLICY IF EXISTS "documentos_sesion_select" ON storage.objects;
DROP POLICY IF EXISTS "documentos_sesion_insert" ON storage.objects;
DROP POLICY IF EXISTS "documentos_sesion_update" ON storage.objects;
DROP POLICY IF EXISTS "documentos_sesion_delete" ON storage.objects;
CREATE POLICY "documentos_sesion_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'documentos-corporativos' AND (SELECT public.usuario_activo()));
CREATE POLICY "documentos_sesion_insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'documentos-corporativos' AND (SELECT public.usuario_activo()));
CREATE POLICY "documentos_sesion_update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'documentos-corporativos' AND (SELECT public.usuario_activo()))
  WITH CHECK (bucket_id = 'documentos-corporativos' AND (SELECT public.usuario_activo()));
CREATE POLICY "documentos_sesion_delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'documentos-corporativos' AND (SELECT public.usuario_activo()));

-- 3) facturas-gastos: sin listado anónimo; subir, cambiar y borrar solo usuarios activos
DROP POLICY IF EXISTS "facturas_read" ON storage.objects;
DROP POLICY IF EXISTS "facturas_upload" ON storage.objects;
DROP POLICY IF EXISTS "facturas_update" ON storage.objects;
DROP POLICY IF EXISTS "facturas_delete" ON storage.objects;
DROP POLICY IF EXISTS "facturas_sesion_select" ON storage.objects;
CREATE POLICY "facturas_sesion_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'facturas-gastos' AND (SELECT public.usuario_activo()));
CREATE POLICY "facturas_upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'facturas-gastos' AND (SELECT public.usuario_activo()));
CREATE POLICY "facturas_update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'facturas-gastos' AND (SELECT public.usuario_activo()))
  WITH CHECK (bucket_id = 'facturas-gastos' AND (SELECT public.usuario_activo()));
CREATE POLICY "facturas_delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'facturas-gastos' AND (SELECT public.usuario_activo()));

NOTIFY pgrst, 'reload schema';
SELECT 'V140 OK — documentos corporativos: '
  || (SELECT CASE WHEN public THEN '⚠️ SIGUE PÚBLICO' ELSE 'bucket privado' END FROM storage.buckets WHERE id = 'documentos-corporativos')
  || ' · políticas de Storage para anon/public: '
  || (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND roles && ARRAY['anon', 'public']::name[])
  || ' (debe ser 0)' AS resultado;
