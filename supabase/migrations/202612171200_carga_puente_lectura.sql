-- Carga de planta · puente de lectura de Indumix (etapa A, solo lectura) — SIN APLICAR (la corre Bautista a mano).
-- Spec: docs/specs/2026-12-17-puente-lectura-pestana.md (D7, D8, D14 y sección 13). Va DESPUÉS de
--   202610211800_carga_planta.sql (usa puestos_carga y puesto_salidas). Antes de correrla:
--     SELECT 1 FROM information_schema.tables WHERE table_name = 'puestos_carga';      -- tiene que dar 1
--   Se puede correr dos veces (IF NOT EXISTS, ON CONFLICT, WHERE NOT EXISTS). Para probarla: cambiar el COMMIT del final
--   por ROLLBACK.
--
-- Qué hace:
--   1. puestos_carga suma dos columnas: `vivo` (jsonb, el último estado que mandó el puente: receta, m³, contador,
--      ciclo, textos de Indumix, deriva del reloj de la PC, "por subir") y `vivo_at` (hora del SERVIDOR al recibirlo).
--   2. Crea el puesto "Canning · Indumix" (sistema 'indumix', etapa 'lectura' = A · solo lectura, sin kilos reales).
--   3. Le copia el mapa de salidas VIGENTE del simulador (qué material hay en cada tolva, rosca, aditivo y agua).
--   4. Apaga el simulador (etapa 'apagado'), solo si no estaba apagado.
--   5. Avisa a la API (PostgREST) que recargue el esquema.
--
-- Datos ya cargados:
--   - Las dos columnas nuevas quedan nulas en el simulador. No se toca ninguna carga, alerta, receta ni despacho.
--   - Con el simulador apagado, Despachar deja de mandar órdenes a la cola simulada y deja de salir el mail
--     «[PLANTA SIMULADA]». Las cargas simuladas que estén en su cola quedan como están (se ven eligiendo «Simulador» en
--     /carga); no se borran ni se cancelan. Se puede volver a prender desde Recetas de la planta.
--   - La credencial del puente va en `integraciones` (una fila nueva cuando se genera, sin cambio de esquema). La
--     "Próxima carga" y las uniones van en `cargas` con columnas que ya existen. No hay tabla nueva: la migración de
--     RLS pendiente (202611241900) no necesita cambios.
--
-- Deshacer (si hiciera falta):
--   El simulador hoy (17/12) está en 'arranque' (C · Cargar desde el sistema). Para volverlo a como estaba:
--   UPDATE public.puestos_carga SET etapa = 'arranque' WHERE sistema = 'simulador';
--   (antes de correr la migración, conviene anotar la etapa real: SELECT nombre, etapa FROM public.puestos_carga;)
--   UPDATE public.puestos_carga SET activo = false WHERE sistema = 'indumix';
--   (las columnas vivo/vivo_at pueden quedar: nadie más las usa)
SET lock_timeout = '2s';
SET statement_timeout = '60s';
BEGIN;

-- 1. Estado en vivo del puente (una fila que se pisa)
ALTER TABLE public.puestos_carga
  ADD COLUMN IF NOT EXISTS vivo jsonb,
  ADD COLUMN IF NOT EXISTS vivo_at timestamptz;
COMMENT ON COLUMN public.puestos_carga.vivo IS 'Último estado que mandó el puente de lectura (spec 2026-12-17). Lo escribe solo el servidor.';
COMMENT ON COLUMN public.puestos_carga.vivo_at IS 'Hora del servidor al recibir `vivo`. Más de 60 s sin cambiar = «Sin señal de la planta».';

-- 2. El puesto real de Canning, en A · solo lectura
INSERT INTO public.puestos_carga (plant_id, nombre, sistema, etapa, usa_kilos_reales)
SELECT p.id, 'Canning · Indumix', 'indumix', 'lectura', false
  FROM public.plants p WHERE p.name = 'Canning'
ON CONFLICT (plant_id, sistema) DO NOTHING;

-- 3. El mapa de salidas vigente del simulador, copiado al puesto real
INSERT INTO public.puesto_salidas (puesto_id, salida, nombre_planta, material_id, unidad_planta, factor_a_unidad_sistema, alternativas, cambiado_por)
SELECT real.id, s.salida, s.nombre_planta, s.material_id, s.unidad_planta, s.factor_a_unidad_sistema, s.alternativas, 'Copia del simulador (17/12)'
  FROM public.puestos_carga sim
  JOIN public.puestos_carga real ON real.plant_id = sim.plant_id AND real.sistema = 'indumix'
  JOIN public.puesto_salidas s ON s.puesto_id = sim.id AND s.vigente_hasta IS NULL
  JOIN public.plants p ON p.id = sim.plant_id AND p.name = 'Canning'
 WHERE sim.sistema = 'simulador'
   AND NOT EXISTS (SELECT 1 FROM public.puesto_salidas x WHERE x.puesto_id = real.id AND x.salida = s.salida AND x.vigente_hasta IS NULL);

-- 4. El simulador, apagado (Despachar no le manda más órdenes)
UPDATE public.puestos_carga sim
   SET etapa = 'apagado'
  FROM public.plants p
 WHERE p.id = sim.plant_id AND p.name = 'Canning' AND sim.sistema = 'simulador' AND sim.etapa <> 'apagado';

-- 5. Que la API vea las columnas nuevas sin esperar
NOTIFY pgrst, 'reload schema';

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
