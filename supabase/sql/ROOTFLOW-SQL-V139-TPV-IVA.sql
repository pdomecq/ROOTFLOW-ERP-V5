-- ============================================================================
-- ROOTFLOW ERP · SQL V139 — RECIBOS TPV AL 4 % CON LA CLAVE 'superreducido'
-- ============================================================================
-- El formulario de recibos TPV guardaba las ventas al 4 % con iva_tipo = 'reducido' (y los importes al 4 %),
-- pero en TIPOS_IVA y en src/fiscal.js 'reducido' es el 10 %: el libro de facturas expedidas y el 303
-- ponían esas bases en la casilla del 10 % con una cuota del 4 %. Desde la V139 el formulario guarda
-- 'superreducido'. Este SQL corrige los recibos antiguos (solo los que tienen el IVA al 4 %) y el valor por
-- defecto de la columna.
--
-- ✅ Ya aplicado el 12-dic-2026 con el MCP de Supabase: no hace falta ejecutarlo (es idempotente).
-- ============================================================================

ALTER TABLE recibos_tpv ALTER COLUMN iva_tipo SET DEFAULT 'superreducido';

UPDATE recibos_tpv SET iva_tipo = 'superreducido'
WHERE iva_tipo = 'reducido'
  AND base_imponible > 0
  AND abs(iva_importe / base_imponible - 0.04) <= 0.005;

NOTIFY pgrst, 'reload schema';

SELECT 'V139 OK — recibos TPV al 4 % con iva_tipo superreducido (' ||
       (SELECT count(*) FROM recibos_tpv WHERE iva_tipo = 'superreducido') || ' recibos)' AS resultado;
