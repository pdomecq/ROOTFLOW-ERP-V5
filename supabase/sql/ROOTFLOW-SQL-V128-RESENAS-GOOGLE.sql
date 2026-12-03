-- V128: petición de reseña de Google en el email con el que se envían las facturas (portal-cliente).
--  · clientes.no_pedir_resena: casilla «No pedir reseña» de la ficha del cliente (si está marcada, no sale el bloque).
--  · clientes.resena_pedida_at: último email de factura que llevó el bloque (como mucho uno cada 90 días por cliente).
--    Solo lo escribe la función portal-cliente al enviar; el ERP no lo toca al guardar la ficha.
--  · clientes.idioma: 'es' (por defecto) o 'en'. De momento solo cambia el idioma del bloque de la reseña.
--  · Ajuste GOOGLE_REVIEW_URL: el único sitio donde está el enlace (el email lo lee de aquí). Sin parámetros del cliente.

ALTER TABLE public.clientes ADD COLUMN IF NOT EXISTS no_pedir_resena BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.clientes ADD COLUMN IF NOT EXISTS resena_pedida_at TIMESTAMPTZ;
ALTER TABLE public.clientes ADD COLUMN IF NOT EXISTS idioma TEXT NOT NULL DEFAULT 'es';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clientes_idioma_check') THEN
    ALTER TABLE public.clientes ADD CONSTRAINT clientes_idioma_check CHECK (idioma IN ('es', 'en'));
  END IF;
END $$;

INSERT INTO public.ajustes_sistema (clave, valor, tipo, descripcion)
SELECT 'GOOGLE_REVIEW_URL', 'https://g.page/r/Cf3S79LsI8hJEBM/review', 'text',
       'V128: enlace a las reseñas de RootFlow en Google (botón del email de facturas)'
WHERE NOT EXISTS (SELECT 1 FROM public.ajustes_sistema WHERE clave = 'GOOGLE_REVIEW_URL');

NOTIFY pgrst, 'reload schema';
SELECT 'V128 OK — reseñas de Google: columnas no_pedir_resena, resena_pedida_at e idioma en clientes y ajuste GOOGLE_REVIEW_URL' AS resultado;
