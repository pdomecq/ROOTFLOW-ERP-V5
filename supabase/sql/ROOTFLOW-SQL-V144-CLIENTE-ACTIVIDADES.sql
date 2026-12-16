-- ROOTFLOW-SQL-V144-CLIENTE-ACTIVIDADES.sql
-- V144: seguimiento de clientes (llamadas, visitas, WhatsApp… con su próximo paso), igual que lead_actividades
-- para los leads. Lo usan la salud de clientes (src/saludClientes.js) y la agenda «Hoy» de Prospección
-- (src/agendaComercial.js). Idempotente: se puede ejecutar más de una vez.

CREATE TABLE IF NOT EXISTS public.cliente_actividades (
  id BIGSERIAL PRIMARY KEY,
  cliente_id BIGINT NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'llamada',            -- llamada · whatsapp · email · visita · reunion · muestra · presupuesto · nota
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resumen TEXT,
  resultado TEXT,                                  -- positivo · neutro · negativo · sin_respuesta
  proximo_paso TEXT,
  proxima_fecha DATE,
  socio_id INT,
  hecho_por TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cliente_actividades_cliente_idx ON public.cliente_actividades (cliente_id, fecha DESC);

ALTER TABLE public.cliente_actividades ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Usuarios activos cliente_actividades" ON public.cliente_actividades;
CREATE POLICY "Usuarios activos cliente_actividades" ON public.cliente_actividades FOR ALL TO authenticated
  USING ((SELECT public.usuario_activo())) WITH CHECK ((SELECT public.usuario_activo()));

-- Historial (Ajustes → Historial): cambios y borrados
DROP TRIGGER IF EXISTS trg_auditar ON public.cliente_actividades;
CREATE TRIGGER trg_auditar AFTER UPDATE OR DELETE ON public.cliente_actividades FOR EACH ROW EXECUTE FUNCTION public.auditar_cambios();

-- Tiempo real
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'cliente_actividades') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cliente_actividades;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- Cuenta de solo lectura (V141): datos de negocio sin credenciales, igual que lead_actividades
DO $$ BEGIN
  IF to_regprocedure('public.lector_habilitar(text,text[])') IS NOT NULL THEN
    PERFORM public.lector_habilitar('cliente_actividades');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

SELECT 'V144 OK — Seguimiento de clientes (cliente_actividades)' AS resultado;
