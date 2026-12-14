# Remitir bombeo en Zomatik (08/12/2026)

Rama `feat/remitir-bombeo` (sale de `origin/main` dc3f7ea). Migración `supabase/migrations/202612081300_remito_servicios.sql`
**sin aplicar** (sección 8). Todo detrás de una llave por planta **apagada** (`zomatik_np_config.remitir_servicios_activo`).
Depende de `feat/np-aridos` (sección 3, D2). Leer antes: `docs/specs/2026-12-03-np-aridos.md` (sección 9, el remito sin OF)
y `docs/specs/2026-12-02-bombeo-en-np.md` (rama `feat/bombeo-np`).

## 1. Objetivo

Que el bombeo (m³ BOMBEADOS, BOMBA DE ARRASTRE, BOMBA PLUMA) que el vendedor cargó en la NP se remita en Zomatik desde el
sistema, con una persona que confirma las cantidades, en vez de quedar pendiente para siempre en la NP.

## 2. Pedido del dueño y casos reales

*«Al final del día, si la NP tiene bombeo o bombas, a la hora de remitir en Zomatik aparece la opción de ingresar m³
bombeados y remitir también la bomba de arrastre o bomba pluma.»*

- Hoy Z1 (`lib/zomatik/z1-robot.ts › generarRemito`) remite el hormigón (con OF) y pone **en 0** todo renglón que no sea
  hormigón o fibra. Las NP del vendedor traen renglones de servicio: **10099003 m3 BOMBEADOS**, **10099004 BOMBA DE
  ARRASTRE**, **10099001 BOMBA PLUMA** (a veces **10099015 SUPERFLUIDIFICANTE**, ver P2).
- Tres NP reales con el pedido terminado, el hormigón remitido y el bombeo sin remitir: 12 m³ + 1 arrastre; 174 m³ + 3
  arrastre (varios días); 88 m³ + 1 arrastre.
- Bombeo y bomba son **servicios**: el remito no lleva OF ni «Composicion» y no mueve stock.

## 3. Qué hay hoy (lo que se reusa)

| Parte | Hoy | Archivo |
|---|---|---|
| Remito del hormigón | Uno por pedido, día y NP; marca, número guardado antes de Grabar, busca si se cortó, remitos ajenos frenan (`remitoAManoEnNp`) | `lib/zomatik/z1-robot.ts`, `z1-servidor.ts`, `z1.ts` |
| Remitos "conocidos" de una NP | `remitosNuestros` (filas de `zomatik_remitos` ok o grabadas, a mano ya anotados, `remitos_previos`, hermanas) | `z1-servidor.ts:489` |
| Remitos del sistema al traer una NP | `remitosDelGrupo` | `np-traer-servidor.ts:602` |
| Remito sin OF, varios renglones, tope en lo pendiente | `generarRemitoArido` (**sin publicar**, rama `feat/np-aridos`) | `rebucret-np-aridos/lib/zomatik/remito-aridos-robot.ts`, `remito-aridos-servidor.ts` |
| Pendiente de cada renglón de una NP | PEND ENT DET por cliente: renglones (cantidad, entregado, pendiente) **y los remitos que ya tiene la NP** | `lib/zomatik/saldo-cliente.ts › parsearPendDet`, `saldo-cliente-servidor.ts › leerPendDet` (turno de 15 s, solo lectura) |
| Bombeo en el pedido | `bomba_tipo`, `bomba_unidades`, `bomba_m3` (columnas **ya aplicadas en producción**, código sin publicar) y bombeo automático dentro del remito de Z1 (6.6 de esa spec) | rama `feat/bombeo-np`, `lib/bombeo.ts` |
| Botón de remitir | «📄 Remitir en Zomatik» en el ⋮ del pedido (Despacho), con `permisos.despachar`; Despacho navega días (‹ ›) | `components/despacho/columna-pedidos.tsx:121`, `despacho-tablero.tsx` |
| Permiso del remito | `exigirSesion` + `puedeCon(u, "despacho"|"programacion", "cargar")`; gerencial con `tipoDe(u)` | `app/api/zomatik/remito/route.ts` |

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Remito aparte, solo de servicios**, contra la misma NP, **uno por pedido y día de bombeo** (marca `Sistema Rebucret - bombeo <pedido8> - <día> [- 2] - NP <n>`) | Sirve para los casos viejos (el hormigón ya está remitido); no toca el remito del hormigón (OF, stock, ajuste, control cruzado), que es lo delicado; la bomba se cobra por día y el remito por día coincide con la marca de Z1; la persona confirma sin frenar a Z1 | **En el mismo remito que el hormigón** (agregar renglones a Z1): obliga a que Z1 espere la confirmación (el hormigón sale solo al finalizar y en la pasada de la noche), no sirve para lo ya remitido y mete más casos en el robot más cargado. Queda como P1 por si administración lo necesita junto |
| D2 | **Un solo robot de remito sin OF**: `generarRemitoArido` se generaliza a `generarRemitoSinOf` (renglones por artículo + cantidad, lugar de entrega opcional, textos por tipo); `generarRemitoArido` queda como envoltorio **sin cambiar sus pruebas** | Mismas protecciones ya revisadas (número antes de Grabar, buscar si se cortó, validar número, ajenos frenan, tope en lo pendiente de «Continuar», sin stock) | Copiar el robot (dos caminos iguales que divergen); usar el paso remito de Z1 (exige OF y despachos) |
| D3 | **Orden de publicación**: `feat/np-aridos` → esta rama (rebase sobre `main`) → `feat/bombeo-np` **sin su 6.6** | Esta rama necesita el robot de áridos; los casos pendientes son NP de vendedor, no NP que genera el sistema | Publicar `feat/bombeo-np` primero: no resuelve los casos y su 6.6 choca con esto (D4) |
| D4 | **El bombeo se remite solo por este camino.** A `feat/bombeo-np` se le saca el 6.6 (bombeo en el remito de Z1: los renglones de servicio siguen en 0 como hoy) antes de publicarla. Sus campos del pedido quedan y **son la propuesta** del diálogo | Dos caminos que remiten lo mismo = doble cobro. El tope en lo pendiente no alcanza en una NP de varios días | Dejar los dos (riesgo de doble remito); sacar los campos del pedido (se pierde la propuesta) |
| D5 | **Propuesta por día** (editable): m³ bombeados = m³ despachados ese día si `metodo_descarga = 'bomba'` (con `bomba_m3` cargado: mín(`bomba_m3`, despachado), solo pedido de un día); bombas = `bomba_unidades` ?? 1 en el renglón de `bomba_tipo` (sin tipo: en el único renglón de bomba que tenga la NP; si tiene los dos, 0 y elige la persona); con `bomba_la_pone = 'cliente'`, todo en 0. Menos lo ya remitido por este pedido ese día. **Tope**: lo pendiente del renglón leído en Zomatik | Es lo que pidió el dueño; con las columnas de `feat/bombeo-np` ya en la base se usan si tienen dato y, si no, la regla simple | Propuesta fija sin leer el pedido |
| D6 | **Antes de grabar**, `nuestros` = remitos conocidos de la NP (`remitosNuestros` de Z1) + remitos de servicio del sistema + **la foto de los remitos que la NP tenía cuando la persona confirmó** (`remitos_vistos`, del encabezado de PEND ENT DET). Un remito nuevo que no está en ninguno → `a_mano`, no se graba | La persona confirmó viendo lo pendiente con esos remitos; uno nuevo (alguien remitió a mano en el medio) podría ser el mismo bombeo. El pendiente solo no protege una NP de 174 m³ | Que los ajenos frenen siempre (las NP de vendedor casi siempre tienen remitos a mano del hormigón: nunca saldría) |
| D7 | Z1 y «Traer NP» cuentan los remitos de servicio como **del sistema** (`remitosNuestros`, `remitosDelGrupo`) | Si no, el remito de bombeo de hoy frena el hormigón de mañana en la misma NP | — |
| D8 | Tabla nueva `zomatik_remito_servicio` (una fila por remito), no filas en `zomatik_remitos` | `zomatik_remitos` la recorren Z1, OF, materia prima, ajuste, cruce y sumas de m³; una fila sin OF ni m³ de hormigón rompe supuestos en muchos lugares | Columna `tipo = 'servicio'` en `zomatik_remitos` |
| D9 | **Quién confirma**: los que hoy pueden «Remitir en Zomatik» (`despacho` o `programacion` con `cargar`). **Solo gerencial**: «Ya está remitido a mano» y destrabar un remito en duda (se cortó al grabar) | Las cantidades y precios los puso el vendedor en la NP; el sistema nunca pasa lo pendiente. Lo irreversible lo decide un gerencial, como en áridos | Solo gerencial para todo (frena el cierre del día). Ver P3 |
| D10 | Artículos que el diálogo muestra: lista en `zomatik_np_config.servicios_articulos` (por defecto 10099003, 10099004, 10099001) | Sumar el superfluidificante u otro es un dato, no código | Lista fija en el código |
| D11 | Llave por planta `remitir_servicios_activo` (+ `remitir_servicios_desde`), aparte de la de Z1; exige `activo` (NP) y `deposito` | Se prueba en una planta sin tocar Z1. Sirve aunque el hormigón se haya remitido a mano | Colgar de `remitir_activo` |
| D12 | Fecha del remito = el día del bombeo; la persona puede cambiarla a una fecha entre ese día y hoy | Igual que Z1 (día real del despacho). Para los casos viejos, si Zomatik no acepta una fecha vieja, se elige hoy | Siempre hoy (descuadra el día del bombeo) |

## 5. Preguntas al dueño (no frenan la fase 1 salvo P1)

- **P1.** ¿Sirve que el bombeo salga en un **remito aparte** (mismo día, misma NP, otro número RM/RM2) o administración
  necesita que vaya en el mismo remito que el hormigón? (recomendado: aparte, D1)
- **P2.** ¿El **SUPERFLUIDIFICANTE** (10099015) se remite en este mismo diálogo (por m³ del día)? Si sí, se agrega a
  `servicios_articulos` sin código nuevo. ¿La **bomba pluma** se cobra igual que la de arrastre (1 por día, 1,5 si arma y
  desarma)?
- **P3.** ¿Confirma el bombeo quien despacha/programa (recomendado) o solo un gerencial?

Para confirmar en Zomatik (con una NP de prueba, antes de prender la llave): que 10099003/4/1 tengan
`novalidarstock = 1` en «Continuar» (si controlan stock, el robot frena "sin stock" fuera del depósito 99); que BOMBA DE
ARRASTRE acepte 1,5; que un remito con fecha de hace más de 7 días se acepte.

### Decisiones del dueño 08/12

- **P1.** Remito aparte, está bien («es lo mismo»). Queda D1.
- **P2.** El SUPERFLUIDIFICANTE (10099015) va en el mismo diálogo, propuesto por los m³ del día. La BOMBA PLUMA (10099001) se
  cobra igual que la de arrastre (10099004): 1 por día, editable (1,5 si arma y desarma). `servicios_articulos` arranca con
  los 4 artículos.
- **P3.** El bombeo lo programa en general un gerencial (en el pedido); **remitir** lo puede hacer quien despacha o programa
  (por ejemplo, el usuario de planta que despacha): permiso `despacho.cargar` o `programacion.cargar`. «Ya está remitido a
  mano» y anular siguen siendo de un gerencial (D9).

## 6. Alcance por fases

### Fase 0 — prerequisitos (no es código de esta rama)

1. Publicar `feat/np-aridos`; rebase de esta rama sobre `main`.
2. En `feat/bombeo-np`: sacar el 6.6 (remito de Z1 con bombeo) antes de publicarla (D4). No bloquea esta rama.

### Fase 1 — diálogo, registro y robot (resuelve los casos viejos)

**1.a Lectura para el diálogo** — `GET /api/zomatik/servicios?pedido=<id>`

- Permiso: `exigirSesion` + `puedeCon(u, "despacho"|"programacion", "cargar")`.
- Del pedido: planta (llave D11), NP que usa (`zomatik_np_uso` activos → `zomatik_np` ok con número y código; hermanas
  juntas por `zomatik_codigo`), días con despachos (día AR, sin pruebas) y m³ de cada día, `metodo_descarga`,
  `bomba_la_pone`, `bomba_tipo`, `bomba_unidades`, `bomba_m3` (si la columna no existe, 42703: sin esos datos).
- Lee PEND ENT DET del cliente de la NP (`leerPendDet`, mismo turno y tope que `saldoDelCliente`). Por cada NP del pedido:
  los renglones cuyo código está en `servicios_articulos`, con su pendiente, y los remitos del encabezado (foto).
- Devuelve por NP: renglones de servicio (código, nombre, pendiente), propuesta por día (D5), lo ya remitido por el
  pedido (filas de `zomatik_remito_servicio`), `remitos_vistos`. No escribe nada.
- NP sin renglones de servicio pendientes (o que no figura en el reporte): lo dice y ofrece «No hay bombeo para remitir».

**1.b Diálogo «Remitir bombeo»** — `components/despacho/remitir-bombeo.tsx` (nuevo)

- Entrada: ⋮ del pedido en Despacho, «🛻 Remitir bombeo», con `permisos.despachar`, la llave de la planta, NP en
  Zomatik, despachado > 0 y (`metodo_descarga = 'bomba'` o el pedido ya tiene una fila de servicio). Vale para pedidos
  de cualquier día (Despacho navega días): así se hacen los tres casos viejos.
- Campos: NP (select solo si hay más de una con servicios), **Día del bombeo** (select solo si el pedido tiene más de un
  día; por defecto el primero sin remito de servicio), **Fecha del remito** (D12) y un renglón por artículo de servicio de
  la NP con la cantidad propuesta y "queda X" al lado. Número con coma o punto, hasta 3 decimales en m³ y 2 en bombas.
- Validación (no deja confirmar): cada cantidad ≥ 0 y ≤ lo que queda; al menos una > 0.
- «Remitir en Zomatik» → `POST {accion: "crear"}`. «No hay bombeo para remitir» → `POST {accion: "no_va", motivo}`.

**1.c Registro** — RPC `zomatik_servicio_remito_crear` (solo `service_role`, la llama la ruta con `usuario`)

- Revisa: pedido y NP existen y son de la planta; llave prendida; el día es de un despacho del pedido; códigos en la
  lista; cantidades > 0 (o 0, que no se manda) y ≤ `pendiente` leído + 0,001; **ninguna otra fila del pedido en curso**
  (`pendiente`/`generando`/`revisar`/`error`: índice único parcial, "nunca dos envíos").
- Crea la fila `pendiente` con la marca (única), `comprobante` según NP/NP2, renglones, `remitos_vistos`, `fecha`,
  `proximo_intento = now()`. Actividad: «Bombeo a remitir: 12 m³ bombeados + 1 bomba de arrastre · NP … · día …».
- La ruta dispara el robot con `after()`.

**1.d Robot** — `procesarRemitosServicios` (`lib/zomatik/remito-servicios-servidor.ts`, copia de la estructura de
`procesarRemitosAridos`)

- Toma filas `pendiente` vencidas o una sola (la recién creada), con `zomatik_servicio_remito_tomar` (atómica) y el turno
  del robot (`zomatik_robot_tomar`).
- `generarRemitoSinOf` con: NP (`np_codigo`), comprobante, depósito de la planta, fecha, renglones, marca, observaciones
  (marca primero, obra, «Bombeo del día dd/mm»), `observacionesimp` vacío, patente vacía, **lugar de entrega de la obra
  del pedido** (`entregaRemito`, como Z1; si falta, el del alta y después el del cliente), número
  (`elegirNumeroRemito`), `buscarAntes` si el paso guardado es de Grabar, `nuestros` según D6.
- Pendiente releído en «Continuar» menor que lo pedido → `revisar` sin grabar ("En Zomatik queda X de …: alguien lo
  remitió. Revisalo y volvé a confirmar."). Renglón que no está o repetido → `revisar`. Sin stock → `pendiente` con
  `sin_stock` (hasta `MAX_SIN_STOCK`, después `revisar`).
- Resultado: `ok` (número y código), `a_mano` (números), `revisar`/`error` con mensaje; mail a gerenciales una vez por
  fila (`aviso_at`). Actividad en cada cierre.

**1.e Z1 y Traer NP ven los remitos de servicio** (D7)

- `z1-servidor.ts › remitosNuestros`: sumar las filas de `zomatik_remito_servicio` de la NP (por `np_codigo`, que cubre
  hermanas) `ok`, con número en un paso de Grabar, o `a_mano` con número. Sin la tabla (42P01/PGRST205): sin ellas.
- `np-traer-servidor.ts › remitosDelGrupo`: igual.
- Exportar `remitosNuestros` para que lo use el robot de servicios (con `filaId` opcional).

**1.f Acciones de gerencial** — `POST {accion: "a_mano", fila_id, numero, motivo}` y `{accion: "anular", fila_id, motivo,
confirmado_sin_remito}`, como `remito_arido_a_mano` y `anular_salida_arido` (solo `revisar`/`error`; con el número en un
paso de Grabar, exige `confirmado_sin_remito`). «Reintentar» (cualquiera con permiso): `revisar`/`error` antes de
Grabar → `pendiente`.

**1.g Pasada** — `app/api/zomatik/np/procesar/route.ts`: después de Z1 y áridos, `procesarRemitosServicios` si queda
tiempo (`quedaTiempo`).

### Fase 2 — aparece solo al final del día

- Después de «✓ Finalizar con lo enviado» y de «📄 Remitir en Zomatik» de un pedido con `metodo_descarga = 'bomba'` y
  `bomba_la_pone ≠ 'cliente'`, con la llave: se abre «Remitir bombeo» (se puede cerrar).
- Chip en la tarjeta del pedido completo (junto al de `chipRemito`): «🛻 Bombeo sin remitir» (ámbar, abre el diálogo) si
  el pedido es de bomba no del cliente, tiene despachos desde `remitir_servicios_desde` y no tiene fila `ok`/`a_mano`/
  `no_va`; «🛻 Bombeo RM …» (verde) con el remito; «🛻 Bombeo: remitiendo…»; «🛻 Bombeo: revisar» (rojo, con el mensaje
  en el título). El estado viene en el `GET /api/zomatik/remito` existente (`servicios` por pedido), sin leer Zomatik.

### Fuera de alcance

- Agregar renglones de servicio a una NP que no los tiene (eso es `feat/bombeo-np`).
- Remitir servicios sin NP o con una NP que no está en el sistema.
- Precios: el remito toma los de la NP; el sistema no los lee ni los muestra.
- Remito impreso, OF, stock, plantista, control cruzado (sigue sin sumar bombeo: `esHormigon`).
- Lista de pendientes de bombeo de todos los días (se ve día por día en Despacho).
- Aviso de bomba cobrada dos veces en la misma obra el mismo día.

## 7. Archivos

| Archivo | Qué | Patrón |
|---|---|---|
| `supabase/migrations/202612081300_remito_servicios.sql` (nuevo) | Sección 8 | `202612041800_remito_aridos.sql` |
| `lib/zomatik/remito-aridos-robot.ts` | `generarRemitoSinOf` genérico; `generarRemitoArido` envoltorio | — |
| `lib/zomatik/remito-servicios.ts` (nuevo, puro) | `propuestaServicios` (D5), `validarServicios`, `marcaServicio`, `observacionesServicio`, `MSJ_SERVICIOS`, `chipServicio` | `remito-aridos.ts`, `z1.ts` |
| `lib/zomatik/remito-servicios-servidor.ts` (nuevo) | `configServicios`, `llaveServicios`, `leerServiciosPedido` (1.a), `procesarRemitosServicios`, `reintentar`, `estadoServicios` | `remito-aridos-servidor.ts`, `saldo-cliente-servidor.ts` |
| `app/api/zomatik/servicios/route.ts` (nuevo) | GET 1.a; POST `crear` / `no_va` / `a_mano` / `anular` / `reintentar` | `app/api/zomatik/remito/route.ts` |
| `lib/zomatik/z1-servidor.ts` | `remitosNuestros` con servicios (exportado); `estadoRemitos` suma `servicios` | — |
| `lib/zomatik/np-traer-servidor.ts` | `remitosDelGrupo` con servicios | — |
| `app/api/zomatik/np/procesar/route.ts` | Pasada 1.g | cómo llama a áridos |
| `components/despacho/remitir-bombeo.tsx` (nuevo) | Diálogo 1.b | diálogos de `despacho-tablero.tsx` |
| `components/despacho/columna-pedidos.tsx`, `despacho-tablero.tsx` | Ítem del ⋮, chip, abrir al finalizar (fase 2) | `onRemitir`, `chipRemito` |
| `lib/zomatik/z1-cliente.ts` | Tipo del estado de servicios | — |
| `lib/__tests__/zomatik-servicios.test.mjs` (nuevo, en `test:zomatik-z1`) + casos en `zomatik-z1` y en las pruebas de áridos | Sección 10 | `zomatik-aridos*` |

`tsc` sobre los archivos tocados; todas las pruebas existentes en verde sin cambios (`test:zomatik-z1`,
`test:zomatik-np`, `test:zomatik-ajuste`, las de áridos, `test:seguridad`).

## 8. Base de datos

`supabase/migrations/202612081300_remito_servicios.sql`, **sin aplicar**, se puede correr dos veces, en una transacción
(para probarla: `ROLLBACK`). **No usa ninguna función `rebucret_*` ni `_rebucret_*`** (no existen en producción).

```sql
-- Zomatik · remito de servicios (bombeo) contra la NP — SIN APLICAR. Va DESPUÉS de 202612041800_remito_aridos.sql.
-- Spec: docs/specs/2026-12-08-remitir-bombeo.md.
-- Qué pasa con los datos ya cargados: nada se borra ni se cambia.
--   zomatik_remito_servicio: tabla nueva, vacía.
--   zomatik_np_config: remitir_servicios_activo = false en Canning y Hudson; servicios_articulos con los 3 de bombeo.
--   Pedidos, NP y remitos del hormigón: sin cambios. El bombeo ya pendiente en Zomatik se remite solo si alguien lo confirma.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS remitir_servicios_activo boolean NOT NULL DEFAULT false;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS remitir_servicios_desde timestamptz;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS servicios_articulos integer[] NOT NULL DEFAULT '{10099003,10099004,10099001}';

CREATE TABLE IF NOT EXISTS public.zomatik_remito_servicio (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheduled_dispatch_id uuid REFERENCES public.scheduled_dispatches(id) ON DELETE SET NULL,
  np_id                 uuid REFERENCES public.zomatik_np(id) ON DELETE SET NULL,
  np_codigo             integer NOT NULL,          -- código de la NP en Zomatik (cubre hermanas)
  np_numero             text NOT NULL,
  plant_id              uuid NOT NULL,
  dia                   date,                      -- día del bombeo (null en un 'no_va' de todo el pedido)
  fecha                 date,                      -- fecha del remito
  comprobante           text CHECK (comprobante IS NULL OR comprobante IN ('7', '19')),
  marca                 text,
  renglones             jsonb NOT NULL DEFAULT '[]', -- [{codigo, nombre, cantidad, pendiente_leido}]
  remitos_vistos        text[],                    -- foto de los remitos de la NP al confirmar (D6)
  estado                text NOT NULL CHECK (estado IN ('pendiente','generando','ok','revisar','error','a_mano','no_va')),
  paso text, mensaje text, motivo text,
  remito_numero text, remito_codigo integer,
  intentos integer NOT NULL DEFAULT 0, proximo_intento timestamptz, en_curso_desde timestamptz,
  sin_stock integer NOT NULL DEFAULT 0, ok_at timestamptz, aviso_at timestamptz,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS zomatik_remito_servicio_marca_key ON public.zomatik_remito_servicio (marca) WHERE marca IS NOT NULL;
-- Nunca dos en curso del mismo pedido
CREATE UNIQUE INDEX IF NOT EXISTS zomatik_remito_servicio_en_curso_key ON public.zomatik_remito_servicio (scheduled_dispatch_id)
  WHERE estado IN ('pendiente', 'generando', 'revisar', 'error');
CREATE INDEX IF NOT EXISTS zomatik_remito_servicio_cola_idx ON public.zomatik_remito_servicio (estado, proximo_intento);
CREATE INDEX IF NOT EXISTS zomatik_remito_servicio_np_idx ON public.zomatik_remito_servicio (np_codigo);
CREATE INDEX IF NOT EXISTS zomatik_remito_servicio_pedido_idx ON public.zomatik_remito_servicio (scheduled_dispatch_id);

ALTER TABLE public.zomatik_remito_servicio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zomatik_remito_servicio FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.zomatik_remito_servicio TO service_role;

-- Funciones (cuerpo a escribir siguiendo 202612041800_remito_aridos.sql). Todas: SET search_path = public, pg_temp;
-- REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role. El usuario y si es gerencial los
-- manda la ruta (sesión); la función no los deduce.
--   zomatik_servicio_remito_crear(p jsonb)  1.c; activity_log
--   zomatik_servicio_remito_tomar(p_id uuid, p_desde text[])  como zomatik_arido_remito_tomar
--   zomatik_servicio_no_va(p jsonb)          motivo ≥ 5 letras; fila 'no_va' (sin marca); activity_log
--   zomatik_servicio_a_mano(p jsonb)         solo gerencial; como remito_arido_a_mano
--   zomatik_servicio_anular(p jsonb)         solo gerencial; 'revisar'/'error' → 'no_va'; en duda exige confirmado_sin_remito

COMMIT;
```

Prender (después de probar con una NP real y el OK del dueño):
`UPDATE zomatik_np_config SET remitir_servicios_activo = true, remitir_servicios_desde = now() WHERE plant_id = '<id>';`

## 9. Textos

| Dónde | Texto |
|---|---|
| ⋮ del pedido | «🛻 Remitir bombeo» |
| Título del diálogo | «Remitir bombeo · Pedido {n}» + (?) «Se remite aparte del hormigón, contra la NP. No lleva OF.» |
| Leyendo | «Leyendo la NP en Zomatik…» |
| Renglón | «m³ bombeados [12] queda 12» · «Bomba de arrastre [1] queda 1» con (?) «1 por día. 1,5 si arma y desarma en el día.» |
| Error de cantidad | «No puede ser más de lo que queda en la NP ({x}).» · «Poné al menos una cantidad.» |
| NP sin bombeo | «La NP no tiene bombeo pendiente en Zomatik.» + «No hay bombeo para remitir» |
| Zomatik ocupado | «Zomatik está ocupado con otro trabajo. Probá en un minuto.» |
| Confirmado | «Remitiendo el bombeo en Zomatik…» |
| Revisar (pendiente cambió) | «En Zomatik queda {x} de {artículo}: alguien lo remitió. Revisalo y volvé a confirmar.» |
| A mano | «La NP tiene un remito nuevo que no hizo el sistema ({números}): no se remitió el bombeo para no duplicarlo.» |
| Chips | «🛻 Bombeo sin remitir» · «🛻 Bombeo RM 0001-…» · «🛻 Bombeo: remitiendo…» · «🛻 Bombeo: revisar» |

## 10. Casos de prueba (`zomatik-servicios.test.mjs`)

- Propuesta (D5): bomba, un día 12 m³ → 12 y 1 arrastre; `bomba_m3` 30 de 40 despachados → 30; `bomba_unidades` 1,5 →
  1,5; tipo pluma → la bomba en el renglón pluma; sin tipo y la NP solo con arrastre → arrastre; con los dos renglones →
  bombas 0; `bomba_la_pone = 'cliente'` → todo 0; directo → todo 0; ya remitido ese día → resta; dos días → uno por día.
  Sin las columnas de `feat/bombeo-np` → la regla simple.
- Validación: "1,5" y "1.5" ok; más que lo pendiente, negativo, "1e1", todo en 0 → error.
- Marca: `marcaServicio` no queda contenida en una de Z1 ni al revés; la segunda del mismo pedido y día lleva " - 2".
- Robot (navegador simulado, como áridos): remito con m³ BOMBEADOS 12 y ARRASTRE 1 y el hormigón (pendiente) en 0;
  pendiente releído menor → `revisar` sin grabar; renglón que falta o repetido → `revisar`; corte después de Grabar →
  busca por número y marca, no graba otro; número usado → el siguiente; remito ajeno nuevo (no está en `remitos_vistos`
  ni del sistema) → `a_mano`; ajeno que ya estaba en la foto → graba; controla stock y no hay → `pendiente` sin stock.
- Servidor: dos confirmaciones del mismo pedido → la segunda rechazada (índice); `tomar` atómica; llave apagada → no hace
  nada; sin la migración → no hace nada.
- Z1 (`zomatik-z1`): un remito de servicio `ok` de la NP no frena el remito del hormigón del día siguiente; sin la tabla,
  Z1 como hoy.
- Áridos: las pruebas existentes de `generarRemitoArido` pasan sin cambios.
- Seguridad: anon/authenticated no leen la tabla ni ejecutan las funciones.

## 11. Criterios de aceptación (preview, con la llave en una planta de prueba)

1. Pedido terminado con bomba y NP de vendedor con 12 m³ BOMBEADOS + 1 ARRASTRE pendientes: ⋮ → «Remitir bombeo» muestra
   12 y 1 con "queda 12" / "queda 1". Confirmo → un remito nuevo en Zomatik contra esa NP, sin OF, con esos dos renglones;
   el hormigón de la NP no cambia; el chip pasa a «🛻 Bombeo RM …»; Actividad con quién y cuánto.
2. Pongo 13 m³ → no deja confirmar con el mensaje.
3. NP de 174 m³ + 3 arrastre de varios días: cada pedido (o cada día) remite lo suyo; al final el pendiente de servicios
   de la NP en Zomatik queda en 0 y nunca pasa a negativo.
4. Confirmo dos veces rápido → un solo remito en Zomatik.
5. Corto la conexión después de Grabar (prueba con navegador simulado) → el próximo intento encuentra el remito y no hace
   otro.
6. Remito a mano de bombeo hecho en Zomatik después de abrir el diálogo → la fila queda «a mano», no se graba.
7. Al día siguiente, Z1 remite el hormigón de la misma NP sin frenar por el remito de bombeo.
8. «No hay bombeo para remitir» con motivo → el chip desaparece; queda en Actividad.
9. Llave apagada: no aparece el ítem ni el chip; Z1, áridos y «Traer NP» exactamente como hoy (pruebas en verde).
10. Un usuario sin `cargar` en despacho/programación recibe 403; «Ya está remitido a mano» con un no gerencial → 403.

## 12. Riesgos

| Riesgo | Qué se hace |
|---|---|
| Los artículos de servicio controlan stock | Se confirma en Zomatik antes de prender (sección 5); si controlan, frena "sin stock" y avisa, nunca graba de más |
| Zomatik rechaza la fecha vieja (casos viejos) | El remito queda `error` con el mensaje; se reintenta con fecha de hoy (D12) |
| PEND ENT DET paginado o cambiado | `parsearPendDet` falla cerrado: el diálogo dice que no se pudo leer; no se crea nada |
| Doble cobro con `feat/bombeo-np` | D4: se le saca el 6.6 antes de publicarla; el revisor de esa rama lo controla |
| Esta rama sale antes que áridos | No se puede (D3): el obrero rebasea sobre `main` con áridos publicado |
| Turno del robot ocupado (pasada de Z1) | La lectura espera 15 s y responde «ocupado»; la fila creada la toma la pasada |

## 13. Desvíos de la implementación (fase 1, obrero 08/12)

Rama: se unió `feat/np-aridos` (4e0ee5a) con `--no-ff` para tener el robot sin OF; el único conflicto fue `package.json`
(los dos scripts de prueba). Cuando áridos se publique, esta rama se rebasea sobre `main` (D3).

1. **Lo que se guarda al confirmar lo relee el servidor.** `crear` vuelve a leer PEND ENT DET (mismo turno y tope que la
   lectura): el pendiente de cada renglón y `remitos_vistos` son los de Zomatik en ese momento, no los que manda la
   pantalla. Si la NP tiene un remito que la pantalla no vio (alguien remitió entre que se abrió y se confirmó), 409
   «volvé a abrir» y no se crea nada. Confirmar tarda unos segundos más (o responde «Zomatik está ocupado»).
2. **«Volvé a confirmar».** El índice «nunca dos en curso» incluye `revisar`/`error`; para que la persona pueda volver a
   confirmar después de un «En Zomatik queda X…», `zomatik_servicio_remito_crear` pasa a `no_va` («Reemplazado») una fila
   `revisar`/`error` **del mismo día y NP que frenó antes de grabar**. Si es de otro día, o está en duda (número guardado
   en un paso de Grabar), o está `pendiente`/`generando`, rechaza.
3. **Marca:** `<n>` es el número de la NP en Zomatik («NP 0001-00004101»), como en áridos: «Sistema Rebucret - bombeo
   <pedido8> - <día> [- 2] - NP 0001-00004101».
4. **Propuesta del superfluidificante (P2):** m³ del día con descarga por bomba, sin importar quién pone la bomba (D5 dice
   «cliente → todo 0», escrito antes de P2); con descarga directa, 0 como todo lo demás.
5. **Lugar de entrega:** por campo, el de la obra del pedido (`entregaRemito`), si falta el del alta de la NP y si falta el
   del cliente (y su razón social como lote). Áridos no cambia (no manda obra).
6. **Estado para Despacho:** `estadoServicios` vive en `remito-servicios-servidor.ts` y lo suma la ruta
   `GET /api/zomatik/remito` (`servicios`, `serviciosActivo`), no `estadoRemitos`. Hace falta en la fase 1 porque el ítem
   del ⋮ depende de la llave de la planta y de si el pedido ya tiene un remito del bombeo. **Sin chip** (fase 2) y sin
   `chipServicio`.
7. **Acciones en el mismo diálogo:** abajo, «Remitos del bombeo de este pedido» con su estado, «Reintentar» (cualquiera con
   permiso; solo `revisar` antes de Grabar o `error` sin Grabar) y, para un gerencial, «Ya está remitido a mano» y
   «Anular» (solo `revisar`/`error`; en duda exige tildar «Ya revisé en Zomatik: el remito … no existe»).
8. **NP de la planta:** la NP tiene que ser de la planta del pedido (la del mismo hormigón de otra planta no se ofrece: su
   depósito es otro).
9. **Turno de la lectura:** copiado de `saldoDelCliente` (15 s de espera, latido, tope 40 s) en vez de refactorizar
   `saldo-cliente-servidor.ts`. La lectura no escribe nada (ni Actividad si el reporte no se entiende: lo dice en pantalla).
10. **Pruebas:** las de Z1 de la sección 10 están en `zomatik-servicios.test.mjs` (prueban `remitosNuestros` exportado con
    una base simulada), no dentro de `zomatik-z1.test.mjs`; el archivo nuevo se sumó al script `test:zomatik-z1`. Las de
    seguridad son controles del SQL (sin base). Fixture armado (`lib/__fixtures__/remito-servicios`), no capturado.
11. **Sin la migración:** el ítem no aparece (sin `remitir_servicios_activo` la llave queda apagada), la lectura responde
    «Falta la migración», Z1/«Traer NP»/áridos como hoy (pruebas en verde). Migración sin aplicar.

12. **Revisión del 08/12 (rebote de 5d454d0):**
    - Un «a mano» del robot **sin número** (vio en la NP un remito que no hizo el sistema, que puede ser este mismo bombeo)
      **bloquea ese día y NP**: `zomatik_servicio_remito_crear` y `zomatik_servicio_no_va` lo rechazan, la propuesta de
      ese día queda en 0 y el diálogo lo muestra bloqueado. Lo resuelve un gerencial con «Ya está remitido a mano» (con el
      número: cuenta como remitido) o «Anular» (`zomatik_servicio_a_mano` y `zomatik_servicio_anular` aceptan `a_mano`
      sin número).
    - `zomatik_servicio_a_mano` acepta solo `revisar`/`error`/`a_mano` sin número (ya no `pendiente`).
    - `zomatik_servicio_no_va` exige la NP `ok` y un día con despachos del pedido (el día es obligatorio).
    - La ruta toma `inicio` al entrar (la relectura de Zomatik de «crear» gasta tiempo de la función) y el GET frena en
      el modo prueba local.
    - Migración renombrada a `202612081300_remito_servicios.sql` (ya había otra `202612081200`).

Pendiente fuera de esta fase: fase 2 (chip, abrir al finalizar), las comprobaciones en Zomatik de la sección 5 y sacar el
6.6 de `feat/bombeo-np` (D4).
