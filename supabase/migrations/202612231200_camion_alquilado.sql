-- Camión alquilado en el Despacho diario · 23/12/2026 · SIN APLICAR (la corre Bautista a mano).
-- Se puede correr dos veces (IF NOT EXISTS). Para probarla: cambiar el COMMIT del final por ROLLBACK.
--
-- Qué hace:
--   1. `mixers.alquilado` (sí/no, por defecto no): el camión no es de la flota, se alquiló por unos días.
--   2. `mixers.empresa` (texto, opcional): de quién es el camión alquilado.
--   El Despacho diario los agrega con «+ Alquilado» (patente y empresa) y los saca con «Devolver» (queda inactivo,
--   con su historia de despachos). Si se vuelve a alquilar la misma patente, se reactiva la misma fila.
--
-- Datos ya cargados: no cambia ninguna fila. Los 5 camiones de hoy quedan con alquilado = no y sin empresa.
-- Sin esta migración el resto del sistema anda igual; solo «+ Alquilado» avisa que falta correrla.
--
-- Deshacer:
--   ALTER TABLE public.mixers DROP COLUMN IF EXISTS empresa, DROP COLUMN IF EXISTS alquilado;
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

ALTER TABLE public.mixers ADD COLUMN IF NOT EXISTS alquilado boolean NOT NULL DEFAULT false;
ALTER TABLE public.mixers ADD COLUMN IF NOT EXISTS empresa text;

COMMENT ON COLUMN public.mixers.alquilado IS 'Camión alquilado (no es de la flota). Se agrega y se devuelve desde el Despacho diario.';
COMMENT ON COLUMN public.mixers.empresa IS 'Empresa dueña del camión alquilado (opcional).';

COMMIT;
