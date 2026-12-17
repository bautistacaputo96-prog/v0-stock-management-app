-- Avisos dentro del sistema (la campanita del encabezado) · 17/12/2026 · SIN APLICAR (la corre Bautista a mano).
-- Se puede correr dos veces (IF NOT EXISTS). Para probarla: cambiar el COMMIT del final por ROLLBACK.
--
-- Qué hace:
--   1. Crea `avisos_usuario`: un aviso por persona (app_users), con tipo, título, texto, link opcional, cuándo se creó,
--      cuándo se leyó y datos extra (jsonb). El primero que la usa: «cambio en una receta de Indumix» para Juan y Felipe
--      (lib/carga/emparejar-servidor.ts, AVISO_RECETA_EDITADA).
--   2. Índice por (usuario_id, leido_at): la campanita pide los no leídos de una persona.
--   3. Solo el servidor (clave de servicio): RLS prendida, sin reglas, y nada para anon/authenticated. El navegador lee y
--      marca como leído por /api/avisos, que filtra por el usuario de la sesión.
--
-- Datos ya cargados: no cambia ninguna fila. La tabla nace vacía. Si se borra una persona de app_users, se borran sus
-- avisos (ON DELETE CASCADE).
-- Sin esta migración el código anda igual que hoy: la campanita no aparece y el aviso de recetas no graba nada.
--
-- Deshacer:
--   DROP TABLE IF EXISTS public.avisos_usuario;
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

CREATE TABLE IF NOT EXISTS public.avisos_usuario (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  tipo        text NOT NULL,
  titulo      text NOT NULL,
  texto       text NOT NULL,
  link        text,
  creado_at   timestamptz NOT NULL DEFAULT now(),
  leido_at    timestamptz,
  datos       jsonb
);
COMMENT ON TABLE public.avisos_usuario IS 'Avisos dentro del sistema (campanita, 17/12/2026). Los escribe y lee solo el servidor; el navegador va por /api/avisos.';

CREATE INDEX IF NOT EXISTS avisos_usuario_usuario_leido_idx ON public.avisos_usuario (usuario_id, leido_at);

ALTER TABLE public.avisos_usuario ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.avisos_usuario FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.avisos_usuario TO service_role;

-- Que la API vea la tabla nueva sin esperar
NOTIFY pgrst, 'reload schema';

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
