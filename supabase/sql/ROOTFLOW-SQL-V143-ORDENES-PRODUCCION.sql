-- =====================================================================
-- ROOTFLOW ERP · V143 · ÓRDENES DE PRODUCCIÓN (Guzmán y Muse)
--
-- · Cada lote sabe en qué fase está: germinación (oscuridad) → crecimiento (luz) → cosechado o descartado.
--   El trigger lotes_estado_fase mantiene «fase» y «estado» de acuerdo venga el cambio de donde venga
--   (pantalla de órdenes, botones antiguos, formulario del lote o Muse) y pone las fechas (inicio de la
--   germinación, paso a luz, cosecha). Hasta ahora todos los lotes se quedaban en la fase «siembra» y la
--   pestaña Fases no los veía.
-- · Al cosechar o descartar un lote se liberan sus huecos del rack (antes se quedaban ocupados para siempre)
--   y se apunta en lote_movimientos de dónde salió: la trazabilidad no se pierde.
-- · lote_movimientos = historial de cada lote: siembra, paso a luz, cambios de sitio, cosecha (con gramos),
--   mermas y descartes, con quién lo hizo (usuario_id) y desde dónde (origen: ordenes, formulario, auto…).
-- · racks_config.bandejas_por_hueco: cuántas bandejas caben apiladas en un hueco (1 por defecto).
-- · lotes.gramos_cosechados: lo que pesó de verdad la cosecha (para comparar con lo estimado por bandeja).
-- · produccion_ejecutar(p_orden): apunta de una vez (todo o nada) las órdenes de Producción → Órdenes:
--   sembrar, pasar a luz, mover, cosechar, merma y descartar. Si un hueco ya está ocupado no apunta nada.
--   SECURITY INVOKER: pasa por las mismas políticas que el resto (la cuenta de solo lectura no puede).
-- · Arreglo de datos (una vez): fase de los lotes que ya había y huecos de los lotes ya cosechados.
--
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================

-- 1) Columnas nuevas
ALTER TABLE public.lotes ADD COLUMN IF NOT EXISTS gramos_cosechados INTEGER;
ALTER TABLE public.lotes ALTER COLUMN fase SET DEFAULT 'germinacion';

ALTER TABLE public.racks_config ADD COLUMN IF NOT EXISTS bandejas_por_hueco INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.racks_config DROP CONSTRAINT IF EXISTS racks_config_bandejas_por_hueco_check;
ALTER TABLE public.racks_config ADD CONSTRAINT racks_config_bandejas_por_hueco_check CHECK (bandejas_por_hueco BETWEEN 1 AND 50);

ALTER TABLE public.lote_movimientos ADD COLUMN IF NOT EXISTS usuario_id UUID DEFAULT auth.uid();
ALTER TABLE public.lote_movimientos ADD COLUMN IF NOT EXISTS origen TEXT;      -- ordenes | formulario | fases | auto | v143
ALTER TABLE public.lote_movimientos ADD COLUMN IF NOT EXISTS gramos INTEGER;   -- en las cosechas, lo que pesó
ALTER TABLE public.lote_movimientos DROP CONSTRAINT IF EXISTS lote_movimientos_tipo_check;
ALTER TABLE public.lote_movimientos ADD CONSTRAINT lote_movimientos_tipo_check
  CHECK (tipo IN ('siembra', 'luz', 'reubicacion', 'cosecha', 'merma', 'descarte', 'cambio_fase', 'nota'));
CREATE INDEX IF NOT EXISTS lote_movimientos_fecha_idx ON public.lote_movimientos (fecha DESC);

-- 2) Arreglo de datos (una vez): la fase según el estado (todos los lotes estaban en «siembra»)
UPDATE public.lotes SET fase = CASE estado
    WHEN 'creciendo' THEN 'crecimiento'
    WHEN 'cosechado' THEN 'cosechado'
    WHEN 'descartado' THEN 'descartado'
    ELSE 'germinacion' END,
    fecha_germinacion_inicio = COALESCE(fecha_germinacion_inicio, fecha_siembra)
 WHERE fase IS NULL OR fase NOT IN ('germinacion', 'crecimiento', 'cosechado', 'descartado', 'granel', 'nevera');
UPDATE public.lotes SET estado = 'sembrado' WHERE estado IS NULL;

ALTER TABLE public.lotes DROP CONSTRAINT IF EXISTS lotes_fase_check;
ALTER TABLE public.lotes ADD CONSTRAINT lotes_fase_check
  CHECK (fase IN ('germinacion', 'crecimiento', 'cosechado', 'descartado', 'granel', 'nevera'));
ALTER TABLE public.lotes DROP CONSTRAINT IF EXISTS lotes_estado_check;
ALTER TABLE public.lotes ADD CONSTRAINT lotes_estado_check
  CHECK (estado IN ('sembrado', 'creciendo', 'cosechado', 'descartado'));
ALTER TABLE public.lotes DROP CONSTRAINT IF EXISTS lotes_bandejas_check;
ALTER TABLE public.lotes ADD CONSTRAINT lotes_bandejas_check CHECK (bandejas IS NULL OR bandejas >= 0);

-- 3) Arreglo de datos (una vez): los lotes ya cosechados o descartados seguían ocupando huecos.
--    Se apunta de dónde salieron y se liberan.
INSERT INTO public.lote_movimientos (lote_id, tipo, fecha, rack_origen_id, ubicaciones_origen, bandejas_afectadas,
                                     fase_anterior, fase_nueva, notas, origen, usuario_id)
SELECT l.id, CASE WHEN l.estado = 'descartado' THEN 'descarte' ELSE 'cosecha' END,
       COALESCE(l.fecha_cosecha_real::timestamptz, now()), min(b.rack_id),
       array_agg(b.codigo_ubicacion ORDER BY b.rack_id, b.balda, b.posicion), l.bandejas, l.fase, l.fase,
       'V143: huecos liberados (el lote ya estaba ' || l.estado || ' pero seguía ocupando el rack)', 'v143', NULL
  FROM public.lotes l JOIN public.lote_bandejas b ON b.lote_id = l.id
 WHERE l.estado IN ('cosechado', 'descartado')
 GROUP BY l.id;
DELETE FROM public.lote_bandejas b USING public.lotes l
 WHERE b.lote_id = l.id AND l.estado IN ('cosechado', 'descartado');

-- 4a) «Hoy» en Madrid (la base de datos va en UTC: a las 00:30 de Madrid CURRENT_DATE aún es ayer)
CREATE OR REPLACE FUNCTION public.hoy_madrid()
RETURNS date LANGUAGE sql STABLE SET search_path = public AS $$ SELECT (now() AT TIME ZONE 'Europe/Madrid')::date $$;

-- 4) Fase y estado siempre de acuerdo, y sus fechas.
--    sembrado ↔ germinacion · creciendo ↔ crecimiento · cosechado ↔ cosechado (o granel/nevera) · descartado ↔ descartado
CREATE OR REPLACE FUNCTION public.lotes_estado_fase()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_fase_ant text;
  v_estado_ant text;
BEGIN
  IF TG_OP = 'UPDATE' THEN v_fase_ant := OLD.fase; v_estado_ant := OLD.estado; END IF;
  IF NEW.fase = 'siembra' THEN NEW.fase := NULL; END IF; -- valor por defecto antiguo
  IF TG_OP = 'INSERT' THEN
    NEW.estado := COALESCE(NEW.estado, 'sembrado');
    IF NEW.fase IS NULL THEN
      NEW.fase := CASE NEW.estado WHEN 'creciendo' THEN 'crecimiento' WHEN 'cosechado' THEN 'cosechado'
                                  WHEN 'descartado' THEN 'descartado' ELSE 'germinacion' END;
    END IF;
    IF NEW.fase = 'crecimiento' AND NEW.estado = 'sembrado' THEN NEW.estado := 'creciendo'; END IF;
  ELSE
    NEW.fase := COALESCE(NEW.fase, v_fase_ant);
    NEW.estado := COALESCE(NEW.estado, v_estado_ant);
    IF NEW.estado IS DISTINCT FROM v_estado_ant AND NEW.fase IS NOT DISTINCT FROM v_fase_ant THEN
      NEW.fase := CASE NEW.estado
        WHEN 'sembrado' THEN 'germinacion'
        WHEN 'creciendo' THEN 'crecimiento'
        WHEN 'cosechado' THEN CASE WHEN v_fase_ant IN ('granel', 'nevera') THEN v_fase_ant ELSE 'cosechado' END
        WHEN 'descartado' THEN 'descartado'
        ELSE NEW.fase END;
    ELSIF NEW.fase IS DISTINCT FROM v_fase_ant AND NEW.estado IS NOT DISTINCT FROM v_estado_ant THEN
      NEW.estado := CASE NEW.fase
        WHEN 'germinacion' THEN 'sembrado'
        WHEN 'crecimiento' THEN 'creciendo'
        WHEN 'descartado' THEN 'descartado'
        WHEN 'cosechado' THEN 'cosechado'
        WHEN 'granel' THEN 'cosechado'
        WHEN 'nevera' THEN 'cosechado'
        ELSE NEW.estado END;
    END IF;
  END IF;
  IF NEW.fase = 'germinacion' AND NEW.fecha_germinacion_inicio IS NULL THEN
    NEW.fecha_germinacion_inicio := COALESCE(NEW.fecha_siembra, public.hoy_madrid());
  END IF;
  IF NEW.fase = 'crecimiento' AND v_fase_ant IS DISTINCT FROM 'crecimiento' AND NEW.fecha_traslado_crecimiento IS NULL THEN
    NEW.fecha_traslado_crecimiento := public.hoy_madrid();
  END IF;
  IF NEW.estado = 'cosechado' AND v_estado_ant IS DISTINCT FROM 'cosechado' AND NEW.fecha_cosecha_real IS NULL THEN
    NEW.fecha_cosecha_real := public.hoy_madrid();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_lotes_estado_fase ON public.lotes;
CREATE TRIGGER trg_lotes_estado_fase BEFORE INSERT OR UPDATE ON public.lotes
  FOR EACH ROW EXECUTE FUNCTION public.lotes_estado_fase();

-- 5) Un lote que se cosecha o se descarta (por cualquier camino) deja libres sus huecos,
--    y se apunta de dónde salió. La pantalla de órdenes ya los libera antes: entonces no hace nada.
CREATE OR REPLACE FUNCTION public.lotes_liberar_huecos()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_huecos text[];
  v_rack integer;
BEGIN
  IF NEW.estado IN ('cosechado', 'descartado') THEN
    SELECT array_agg(b.codigo_ubicacion ORDER BY b.rack_id, b.balda, b.posicion), min(b.rack_id)
      INTO v_huecos, v_rack FROM public.lote_bandejas b WHERE b.lote_id = NEW.id;
    IF v_huecos IS NOT NULL THEN
      DELETE FROM public.lote_bandejas WHERE lote_id = NEW.id;
      INSERT INTO public.lote_movimientos (lote_id, tipo, rack_origen_id, ubicaciones_origen, bandejas_afectadas,
                                           fase_anterior, fase_nueva, gramos, notas, origen)
      VALUES (NEW.id, CASE WHEN NEW.estado = 'descartado' THEN 'descarte' ELSE 'cosecha' END, v_rack, v_huecos, NEW.bandejas,
              OLD.fase, NEW.fase, NEW.gramos_cosechados, 'Huecos liberados al marcar el lote como ' || NEW.estado, 'auto');
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_lotes_liberar_huecos ON public.lotes;
CREATE TRIGGER trg_lotes_liberar_huecos AFTER UPDATE ON public.lotes
  FOR EACH ROW WHEN (OLD.estado IS DISTINCT FROM NEW.estado) EXECUTE FUNCTION public.lotes_liberar_huecos();

-- 6) Ayudantes de la pantalla de órdenes
--    Coloca un lote en los huecos [{rack_id, balda, posicion}] (comprueba que existen y que están libres).
CREATE OR REPLACE FUNCTION public.produccion_colocar(p_lote integer, p_huecos jsonb)
RETURNS text[] LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  h jsonb;
  r public.racks_config%ROWTYPE;
  v_balda integer;
  v_pos integer;
  v_codigo text;
  v_otro integer;
  v_codigos text[] := '{}';
BEGIN
  FOR h IN SELECT value FROM jsonb_array_elements(COALESCE(p_huecos, '[]'::jsonb)) LOOP
    SELECT * INTO r FROM public.racks_config WHERE id = (h->>'rack_id')::integer;
    IF NOT FOUND OR r.activo IS FALSE THEN
      RAISE EXCEPTION 'El rack % no existe o no está activo', COALESCE(h->>'rack_id', '?');
    END IF;
    v_balda := (h->>'balda')::integer;
    v_pos := (h->>'posicion')::integer;
    v_codigo := r.codigo || '-' || v_balda || '-' || v_pos;
    IF v_balda IS NULL OR v_pos IS NULL OR v_balda < 1 OR v_balda > COALESCE(r.num_baldas, 0)
       OR v_pos < 1 OR v_pos > COALESCE(r.bandejas_por_balda, 0) THEN
      RAISE EXCEPTION 'El hueco % no existe en el rack %', v_codigo, r.codigo;
    END IF;
    SELECT b.lote_id INTO v_otro FROM public.lote_bandejas b
     WHERE b.rack_id = r.id AND b.balda = v_balda AND b.posicion = v_pos;
    IF FOUND THEN
      IF v_otro = p_lote THEN CONTINUE; END IF;
      RAISE EXCEPTION 'El hueco % ya está ocupado por el lote L-%', v_codigo, v_otro USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.lote_bandejas (lote_id, rack_id, rack_codigo, balda, posicion, codigo_ubicacion)
    VALUES (p_lote, r.id, r.codigo, v_balda, v_pos, v_codigo);
    v_codigos := v_codigos || v_codigo;
  END LOOP;
  RETURN v_codigos;
END $$;

--    Quita un lote de sus huecos (todos, o solo los códigos dados) y dice cuáles eran.
CREATE OR REPLACE FUNCTION public.produccion_liberar(p_lote integer, p_codigos text[] DEFAULT NULL,
                                                     OUT o_codigos text[], OUT o_rack integer)
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  WITH borradas AS (
    DELETE FROM public.lote_bandejas b
     WHERE b.lote_id = p_lote AND (p_codigos IS NULL OR b.codigo_ubicacion = ANY (p_codigos))
    RETURNING b.codigo_ubicacion, b.rack_id AS rk, b.balda AS bl, b.posicion AS ps
  )
  SELECT array_agg(codigo_ubicacion ORDER BY rk, bl, ps), min(rk) INTO o_codigos, o_rack FROM borradas;
END $$;

--    Resumen corto de dónde está un lote («B-2-4 … B-4-1 (6)»), como el del formulario del lote.
CREATE OR REPLACE FUNCTION public.produccion_resumen_lote(p_lote integer)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  WITH h AS (
    SELECT b.codigo_ubicacion AS codigo, COALESCE(rc.orden, 999) AS o, b.rack_id AS rk, b.balda AS bl, b.posicion AS ps
      FROM public.lote_bandejas b LEFT JOIN public.racks_config rc ON rc.id = b.rack_id
     WHERE b.lote_id = p_lote
  )
  SELECT CASE WHEN count(*) = 0 THEN NULL
              WHEN count(*) <= 3 THEN string_agg(codigo, ', ' ORDER BY o, rk, bl, ps)
              ELSE (array_agg(codigo ORDER BY o, rk, bl, ps))[1] || ' … '
                   || (array_agg(codigo ORDER BY o DESC, rk DESC, bl DESC, ps DESC))[1] || ' (' || count(*) || ')'
         END FROM h;
$$;

--    El mismo resumen a partir de una lista de huecos [{rack_id, balda, posicion}] (antes de guardarlos).
CREATE OR REPLACE FUNCTION public.produccion_resumen_de(p_huecos jsonb)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  WITH h AS (
    SELECT rc.codigo || '-' || x.balda || '-' || x.posicion AS codigo, COALESCE(rc.orden, 999) AS o,
           x.rack_id AS rk, x.balda AS bl, x.posicion AS ps
      FROM jsonb_to_recordset(COALESCE(p_huecos, '[]'::jsonb)) AS x(rack_id integer, balda integer, posicion integer)
      JOIN public.racks_config rc ON rc.id = x.rack_id
  )
  SELECT CASE WHEN count(*) = 0 THEN NULL
              WHEN count(*) <= 3 THEN string_agg(codigo, ', ' ORDER BY o, rk, bl, ps)
              ELSE (array_agg(codigo ORDER BY o, rk, bl, ps))[1] || ' … '
                   || (array_agg(codigo ORDER BY o DESC, rk DESC, bl DESC, ps DESC))[1] || ' (' || count(*) || ')'
         END FROM h;
$$;

-- 7) Apuntar órdenes de producción de una vez (todo o nada).
--    p_orden = { texto, origen, operaciones: [
--      { tipo: 'sembrar', variedad_id, producto_id, bandejas, fecha_siembra, fecha_cosecha_prevista, fase (germinacion|crecimiento),
--        dias_germinacion, dias_crecimiento, gramos_estimados, pedido_id, notas_lote, huecos: [{rack_id, balda, posicion}] },
--      { tipo: 'luz' | 'mover', lote_id, huecos: [...] },
--      { tipo: 'cosechar', lote_id, gramos (lo que pesó, opcional), gramos_estimados },
--      { tipo: 'merma', lote_id, bandejas, motivo, liberar: ['B-4-1', …] },
--      { tipo: 'descartar', lote_id, motivo } ] }
--    Devuelve { ok, resultados: [{ tipo, lote_id, huecos, liberados }] }.
CREATE OR REPLACE FUNCTION public.produccion_ejecutar(p_orden jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  op jsonb;
  v_tipo text;
  v_lote public.lotes%ROWTYPE;
  v_id integer;
  v_origen text := COALESCE(NULLIF(p_orden->>'origen', ''), 'ordenes');
  v_texto text := NULLIF(left(p_orden->>'texto', 500), '');
  v_notas text;
  v_desde text[];
  v_rack_desde integer;
  v_hacia text[];
  v_rack_hacia integer;
  v_fase text;
  v_n integer;
  v_motivo text;
  v_gramos integer;
  v_resultados jsonb := '[]'::jsonb;
BEGIN
  IF NOT COALESCE(public.usuario_activo(), false) THEN
    RAISE EXCEPTION 'Tu usuario no puede apuntar órdenes de producción' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_orden->'operaciones') IS DISTINCT FROM 'array' OR jsonb_array_length(p_orden->'operaciones') = 0 THEN
    RAISE EXCEPTION 'La orden no trae nada que apuntar';
  END IF;

  FOR op IN SELECT value FROM jsonb_array_elements(p_orden->'operaciones') LOOP
    v_tipo := op->>'tipo';
    v_notas := COALESCE(NULLIF(left(op->>'notas', 500), ''), v_texto);
    v_desde := NULL; v_rack_desde := NULL; v_hacia := NULL; v_rack_hacia := NULL; v_id := NULL;

    IF v_tipo = 'sembrar' THEN
      IF NULLIF(op->>'variedad_id', '') IS NULL OR COALESCE((op->>'bandejas')::integer, 0) <= 0 THEN
        RAISE EXCEPTION 'Para sembrar hace falta la variedad y cuántas bandejas';
      END IF;
      v_fase := CASE WHEN op->>'fase' = 'crecimiento' THEN 'crecimiento' ELSE 'germinacion' END;
      INSERT INTO public.lotes (variedad_id, producto_id, fecha_siembra, fecha_cosecha_prevista, bandejas, estado, fase,
                                notas, gramos_estimados, pedido_id, dias_germinacion, dias_crecimiento, ubicacion_resumen)
      VALUES ((op->>'variedad_id')::integer, NULLIF(op->>'producto_id', '')::integer,
              COALESCE(NULLIF(op->>'fecha_siembra', '')::date, public.hoy_madrid()), NULLIF(op->>'fecha_cosecha_prevista', '')::date,
              (op->>'bandejas')::integer, CASE WHEN v_fase = 'crecimiento' THEN 'creciendo' ELSE 'sembrado' END, v_fase,
              NULLIF(op->>'notas_lote', ''), NULLIF(op->>'gramos_estimados', '')::numeric::integer,
              NULLIF(op->>'pedido_id', '')::integer,
              COALESCE(NULLIF(op->>'dias_germinacion', '')::integer, 3), COALESCE(NULLIF(op->>'dias_crecimiento', '')::integer, 7),
              public.produccion_resumen_de(op->'huecos'))
      RETURNING * INTO v_lote;
      v_id := v_lote.id;
      v_hacia := public.produccion_colocar(v_id, op->'huecos');
      SELECT min(b.rack_id) INTO v_rack_hacia FROM public.lote_bandejas b WHERE b.lote_id = v_id;
      INSERT INTO public.lote_movimientos (lote_id, tipo, rack_destino_id, ubicaciones_destino, bandejas_afectadas,
                                           fase_anterior, fase_nueva, notas, origen)
      VALUES (v_id, 'siembra', v_rack_hacia, NULLIF(v_hacia, '{}'), v_lote.bandejas, NULL, v_fase, v_notas, v_origen);

    ELSIF v_tipo IN ('luz', 'mover', 'cosechar', 'merma', 'descartar') THEN
      SELECT * INTO v_lote FROM public.lotes WHERE id = NULLIF(op->>'lote_id', '')::integer FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'No existe el lote L-%', COALESCE(op->>'lote_id', '?'); END IF;
      v_id := v_lote.id;
      IF v_lote.estado IN ('cosechado', 'descartado') THEN
        RAISE EXCEPTION 'El lote L-% ya está %', v_id, v_lote.estado;
      END IF;

      IF v_tipo IN ('luz', 'mover') THEN
        IF v_tipo = 'luz' AND v_lote.fase = 'crecimiento' THEN
          RAISE EXCEPTION 'El lote L-% ya está en luz (para cambiarlo de sitio: mover L-%)', v_id, v_id;
        END IF;
        SELECT l.o_codigos, l.o_rack INTO v_desde, v_rack_desde FROM public.produccion_liberar(v_id) l;
        v_hacia := public.produccion_colocar(v_id, op->'huecos');
        SELECT min(b.rack_id) INTO v_rack_hacia FROM public.lote_bandejas b WHERE b.lote_id = v_id;
        v_fase := CASE WHEN v_tipo = 'luz' THEN 'crecimiento' ELSE v_lote.fase END;
        UPDATE public.lotes SET
          fase = v_fase,
          estado = CASE WHEN v_tipo = 'luz' THEN 'creciendo' ELSE estado END,
          fecha_traslado_crecimiento = CASE WHEN v_tipo = 'luz' THEN public.hoy_madrid() ELSE fecha_traslado_crecimiento END,
          ubicacion_resumen = public.produccion_resumen_lote(v_id)
         WHERE id = v_id;
        INSERT INTO public.lote_movimientos (lote_id, tipo, rack_origen_id, rack_destino_id, ubicaciones_origen, ubicaciones_destino,
                                             bandejas_afectadas, fase_anterior, fase_nueva, notas, origen)
        VALUES (v_id, CASE WHEN v_tipo = 'luz' THEN 'luz' ELSE 'reubicacion' END, v_rack_desde, v_rack_hacia,
                v_desde, NULLIF(v_hacia, '{}'), v_lote.bandejas, v_lote.fase, v_fase, v_notas, v_origen);

      ELSIF v_tipo = 'cosechar' THEN
        v_gramos := NULLIF(op->>'gramos', '')::numeric::integer;
        IF v_gramos IS NOT NULL AND v_gramos < 0 THEN RAISE EXCEPTION 'Los gramos no pueden ser negativos'; END IF;
        SELECT l.o_codigos, l.o_rack INTO v_desde, v_rack_desde FROM public.produccion_liberar(v_id) l;
        INSERT INTO public.lote_movimientos (lote_id, tipo, rack_origen_id, ubicaciones_origen, bandejas_afectadas,
                                             fase_anterior, fase_nueva, gramos, notas, origen)
        VALUES (v_id, 'cosecha', v_rack_desde, v_desde, v_lote.bandejas, v_lote.fase, 'cosechado', v_gramos, v_notas, v_origen);
        UPDATE public.lotes SET
          estado = 'cosechado', fase = 'cosechado', fecha_cosecha_real = public.hoy_madrid(),
          gramos_cosechados = COALESCE(v_gramos, gramos_cosechados),
          gramos_estimados = COALESCE(NULLIF(op->>'gramos_estimados', '')::numeric::integer, gramos_estimados)
         WHERE id = v_id;

      ELSE -- merma o descartar
        v_motivo := COALESCE(NULLIF(op->>'motivo', ''), 'otros');
        v_n := CASE WHEN v_tipo = 'descartar' THEN COALESCE(v_lote.bandejas, 0)
                    ELSE LEAST(GREATEST(COALESCE(NULLIF(op->>'bandejas', '')::integer, 0), 0), COALESCE(v_lote.bandejas, 0)) END;
        IF v_tipo = 'merma' AND v_n <= 0 THEN
          RAISE EXCEPTION 'Di cuántas bandejas del lote L-% se pierden', v_id;
        END IF;
        IF v_tipo = 'descartar' OR v_n >= COALESCE(v_lote.bandejas, 0) THEN
          SELECT l.o_codigos, l.o_rack INTO v_desde, v_rack_desde FROM public.produccion_liberar(v_id) l;
          INSERT INTO public.mermas (lote_id, cantidad, motivo, fecha, notas)
          VALUES (v_id::text, v_n, v_motivo, public.hoy_madrid(), left('Lote entero descartado (' || v_n || ' bandejas)' || COALESCE(' · ' || v_notas, ''), 500));
          INSERT INTO public.lote_movimientos (lote_id, tipo, rack_origen_id, ubicaciones_origen, bandejas_afectadas,
                                               fase_anterior, fase_nueva, notas, origen)
          VALUES (v_id, 'descarte', v_rack_desde, v_desde, v_n, v_lote.fase, 'descartado',
                  left(v_motivo || COALESCE(' · ' || v_notas, ''), 500), v_origen);
          UPDATE public.lotes SET estado = 'descartado', fase = 'descartado' WHERE id = v_id;
          v_tipo := 'descartar';
        ELSE
          SELECT l.o_codigos, l.o_rack INTO v_desde, v_rack_desde
            FROM public.produccion_liberar(v_id, ARRAY(SELECT jsonb_array_elements_text(COALESCE(op->'liberar', '[]'::jsonb)))) l;
          INSERT INTO public.mermas (lote_id, cantidad, motivo, fecha, notas)
          VALUES (v_id::text, v_n, v_motivo, public.hoy_madrid(), left(v_n || ' bandeja(s) del lote' || COALESCE(' · ' || v_notas, ''), 500));
          INSERT INTO public.lote_movimientos (lote_id, tipo, rack_origen_id, ubicaciones_origen, bandejas_afectadas,
                                               fase_anterior, fase_nueva, notas, origen)
          VALUES (v_id, 'merma', v_rack_desde, v_desde, v_n, v_lote.fase, v_lote.fase,
                  left(v_motivo || COALESCE(' · ' || v_notas, ''), 500), v_origen);
          UPDATE public.lotes SET
            bandejas = bandejas - v_n,
            gramos_estimados = CASE WHEN bandejas > 0 AND gramos_estimados IS NOT NULL
                                    THEN round(gramos_estimados::numeric * (bandejas - v_n) / bandejas)::integer END,
            ubicacion_resumen = public.produccion_resumen_lote(v_id)
           WHERE id = v_id;
        END IF;
      END IF;
    ELSE
      RAISE EXCEPTION 'Orden desconocida: %', COALESCE(v_tipo, '(vacía)');
    END IF;

    v_resultados := v_resultados || jsonb_build_object(
      'tipo', v_tipo, 'lote_id', v_id,
      'huecos', COALESCE(to_jsonb(v_hacia), '[]'::jsonb),
      'liberados', COALESCE(to_jsonb(v_desde), '[]'::jsonb));
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'resultados', v_resultados);
END $$;

-- Solo usuarios con sesión (y activos: lo comprueba la función y las políticas de cada tabla)
REVOKE ALL ON FUNCTION public.produccion_ejecutar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.produccion_ejecutar(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.produccion_colocar(integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.produccion_colocar(integer, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.produccion_liberar(integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.produccion_liberar(integer, text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.produccion_resumen_lote(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.produccion_resumen_lote(integer) TO authenticated;
REVOKE ALL ON FUNCTION public.produccion_resumen_de(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.produccion_resumen_de(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT 'V143 OK — Órdenes de producción: fases, huecos que se liberan al cosechar, movimientos y produccion_ejecutar' AS resultado;
