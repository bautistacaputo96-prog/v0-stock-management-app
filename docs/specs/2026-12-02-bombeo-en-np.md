# Bombeo en la NP de Zomatik (02/12/2026)

> **09/12: sin 6.6** (lo remite «Remitir bombeo», D4 de `2026-12-08-remitir-bombeo`). **La pluma va a la NP**: ver
> `2026-12-09-np-sp-bombeo`.
> **15/12: 6.7 cambia** por `2026-12-15-np-agregar-bombeo`: a la NP propia que salió sin el bombeo se le agrega (edición
> de siempre, con el precio a mano del pedido); el aviso «agregalo a mano» queda para las demás.

Rama `feat/bombeo-np` (sale de `origin/main` 421e9d9). Migración `supabase/migrations/202612021200_bombeo_np.sql`
**sin aplicar** (sección 9). Todo lo del robot queda detrás de una llave **apagada** (`zomatik_np_config.bombeo_activo`).
Mismo camino que la fibra (`docs/specs/2026-11-25-fibra-en-np.md`): leela antes de arrancar.

## 1. Objetivo

Que el pedido diga si va con **bomba de arrastre de Rebucret**, cuántas **unidades de bomba** y cuántos **m³ bombeados**, y
que el robot lleve eso a la NP y al remito de Zomatik (artículos de bombeo con precio de lista), sin que el vendedor
tenga que agregarlo a mano.

## 2. Lo que pidió Bautista

- *"Programar si la programación va con bomba de arrastre y cuántos m³ son bombeados, y poder programarlo desde mi
  sistema."*
- Bomba de arrastre: se cobra **por unidad**, a precio de lista. Normalmente 1 por día; **1,5** si arman y desarman el
  mismo día. Cantidad decimal editable, **1 por defecto**.
- m³ bombeados: casi siempre = m³ del pedido; a veces una parte va por canaleta. Editable, **por defecto = m³ del
  pedido**, nunca más que eso.
- Bomba pluma: no se sabe cómo se cobra → **fuera de alcance** (sección 12).

Artículos en Zomatik (sucursal REBUCRET): **10099003 «m3 BOMBEADOS»**, **10099004 «BOMBA DE ARRASTRE»**, 10099001
«BOMBA PLUMA» (no se usa acá). Una NP real cargada a mano tenía: dos hormigones, m³ BOMBEADOS = suma de los m³ y BOMBA DE
ARRASTRE 3, con precios de lista por m³ bombeado y por unidad.

## 3. Cómo funciona hoy (lo que se toca)

| Parte | Hoy | Archivo |
|---|---|---|
| Pedido | `metodo_descarga` (bomba/directo), `bomba_la_pone` (rebucret/cliente), `bomba_empresa_id`, `bomba_hora`. Nada de tipo, unidades ni m³ bombeados | `components/dispatch-scheduling.tsx` (recuadro celeste "¿Quién pone la bomba?") |
| Pasar a directo desde Día / reparto | Limpia las columnas de bomba | `lib/programacion-acciones.ts › guardarMetodoPedido` |
| NP nueva | Hormigón + (con la llave) MACRO FIBRA. El detalle tiene que traer exactamente esos renglones | `lib/zomatik/np-robot.ts › nueva` |
| NP de proyecto | Se queda el hormigón (+ la fibra del proyecto); **los demás renglones se borran**: hoy el bombeo de un proyecto nunca llega a la NP del día | `np-robot.ts › deProyecto` |
| Edición / ajuste al finalizar | Acepta hormigón + un renglón de fibra. Cualquier otro renglón → **"revisar"** (lo hace una persona) | `np-robot.ts › leerNpParaAjuste`, `ajuste-servidor.ts`, `edicion-servidor.ts` |
| Remito | Hormigón con los m³, fibra con lo cargado, **todo lo demás en 0**. Una NP traída con bombeo deja el bombeo pendiente para siempre | `lib/zomatik/z1-robot.ts`, `z1-servidor.ts` |
| Llaves por planta | `zomatik_np_config`: `activo`, `editar_activo`, `fibra_activo` (+ `fibra_articulo`), leídas una vez por `plantasNp` | `lib/zomatik/np-servidor.ts` |
| Control cruzado | `esHormigon` ya descarta artículos con "BOMB": el bombeo no se suma como hormigón | `lib/zomatik/parseo.ts` |

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | Campo nuevo `bomba_tipo` (`arrastre` / `pluma`), además de unidades y m³ bombeados | Deja lugar a la pluma sin otra migración; el tipo es dato del pedido aunque la pluma no vaya a la NP | Un booleano "arrastre": obliga a migrar de nuevo para la pluma |
| D2 | Llave en **`zomatik_np_config.bombeo_activo`** (por planta) + los dos códigos de artículo en la misma tabla | Hay migración igual (el pedido necesita columnas); las llaves de la NP por planta viven todas ahí y las lee `plantasNp`. Los códigos, como `fibra_articulo` | `integraciones` con `np_bombeo:<plant_id>`: anda, pero sería un segundo mecanismo de llaves. Además `np_eliminar_sin_uso:<plant_id>` **no existe en este main**: lo único parecido es `np_control_eliminadas`, que es global (prendido = existe la fila) |
| D3 | Se cobra solo si `metodo_descarga = 'bomba'`, `bomba_la_pone = 'rebucret'` y `bomba_tipo = 'arrastre'` | Supuesto S1 | — |
| D4 | **"Los primeros m³ van bombeados"**: lo bombeado de un pedido = mín(m³ bombeados del pedido, m³ despachados). Rige para el remito, el reparto entre NP y el ajuste | Es lo que propuso Bautista; con bombeados = m³ del pedido (el caso normal) da exacto | Proporcional (cada camión lleva m³ × bombeados/m³ del pedido): solo cambia cuando se bombea una parte y el pedido termina corto. Supuesto S2 |
| D5 | Las **unidades de bomba van enteras en el primer remito** del pedido | Es un cargo del día, no de cada camión; si el pedido se corta, igual quedó cobrado | En el último remito: si el pedido queda colgado, no se cobra. Supuesto S3 |
| D6 | Precio del bombeo: **siempre el de la lista** con que sale la NP (en la NP de proyecto, el del proyecto). Sin precio a mano | Lo pidió así; el precio a mano por m³ es solo del hormigón | — |
| D7 | NP nueva sin precio o sin artículo en la copia → la NP queda en **error** (antes de pedir número), como la fibra. NP de proyecto sin los renglones de bombeo (o con menos saldo) → **error**, como la fibra | Que la NP no salga sin el bombeo sin que nadie se entere; no se toca Zomatik | Salir sin bombeo con un aviso: el bombeo se pierde fácil |
| D8 | En el **ajuste, la edición y el remito, el bombeo nunca frena el hormigón** (como la fibra) | Si no se puede poner, el hormigón sigue y va un aviso, una vez por NP | — |
| D9 | Se generaliza el "renglón extra" de la fibra (agregar, mantener, ajustar, remitir) para fibra + 2 de bombeo, en vez de copiar el bloque entero | Mejorar lo que existe; un solo camino para los renglones que no son hormigón | Copiar el código de la fibra dos veces más |

## 5. Supuestos a confirmar con Bautista

- **S1.** Con bomba que trae el cliente (`bomba_la_pone = 'cliente'`), o con pluma, **no** va bombeo a la NP. "Rebucret la
  contrata" (aunque la bomba sea de un tercero) **sí** se cobra.
- **S2.** Regla D4 ("los primeros m³ van bombeados") vs. proporcional.
- **S3.** Las unidades de bomba van en el primer remito (D5).
- **S4.** Tope de unidades por pedido: **3** (un pedido es de un día). **0** vale: para dos pedidos de la misma obra el
  mismo día con la misma bomba (p. ej. dos fórmulas), la bomba se cobra en uno solo.

## 6. Alcance

### 6.1 El pedido (Programación) — siempre, sin llave

En el recuadro celeste de la bomba que ya existe (`dispatch-scheduling.tsx`, `form.metodo_descarga === "bomba"`), una
segunda fila **solo con "Rebucret la contrata"**:

| Campo | Control | Por defecto | Validación (no deja guardar) |
|---|---|---|---|
| **Tipo de bomba** * | Dos botones como "¿Quién pone la bomba?": «De arrastre» · «Pluma» | vacío (hay que elegir) | Obligatorio con "Rebucret la contrata": *"Falta el tipo de bomba. Elegí si es de arrastre o pluma."* |
| **Bombas a cobrar** (solo arrastre) | Número, paso 0,5, con (?) *"1 por día. 1,5 si arma y desarma en el día. 0 si ya la cobra otro pedido de la misma obra ese día."* | 1 al elegir «De arrastre» | 0 a 3, hasta 2 decimales, escrito entero ("1,5" o "1.5"): *"Las bombas a cobrar van de 0 a 3 por pedido (1 = un día; 1,5 = arma y desarma en el día)."* |
| **m³ bombeados** (arrastre y pluma) | Número, paso 0,5, con texto chico *"Si una parte va por canaleta, poné solo lo bombeado."* | Los m³ del pedido | Mayor a 0 y ≤ m³ del pedido: *"Los m³ bombeados no pueden ser más que los m³ del pedido (40)."* |

- Si los m³ bombeados eran iguales a los m³ del pedido y cambian los m³ del pedido, **siguen** al cambio (como
  `bomba_hora` sigue a la llegada). Si eran menos, quedan; si quedan por encima, el error de arriba.
- Con la llave del bombeo de la planta prendida, debajo de la fila: *"Va a la NP: 40 m³ bombeados + 1 bomba de
  arrastre."*; con «Pluma»: *"La bomba pluma todavía no va a la NP: cargala a mano en Zomatik."*
- Guardar (`datosFase1`): `bomba_tipo` solo con bomba + rebucret; `bomba_unidades` solo con arrastre; `bomba_m3` solo
  con bomba + rebucret + tipo. Con descarga directa o "La trae el cliente", las tres en null.
  **Las tres columnas se mandan solo si cambiaron** contra el pedido de antes (como `datosFase3`): sin la migración el
  pedido se sigue guardando.
- Actividad: `logCambio` suma la etiqueta "Bomba" con `textoBombeo` (p. ej. "arrastre · 1 bomba · 40 m³"); el alta
  suma "Bomba" si lleva.
- "Repetir el último pedido de esta obra": copia `bomba_tipo` y `bomba_unidades`; los m³ bombeados arrancan en los m³ del
  pedido nuevo.
- `guardarMetodoPedido` (pasar a directo desde Día / reparto): limpia también las tres columnas nuevas.
- `textoBomba` (`lib/maestros.ts`): "BOMBA arrastre · Empresa · 08:30" cuando hay tipo (lo usan Día y reparto).
- Los pedidos de bomba + Rebucret ya cargados no tienen tipo: al abrirlos y guardar, piden elegirlo. Los cambios desde
  Día, reparto o despacho no lo piden.

### 6.2 Cuánto bombeo lleva una NP (lógica pura, `lib/bombeo.ts` nuevo, sin imports, como `lib/fibra.ts`)

- `bombeoDelPedido(p)` → `{ m3, unidades } | null`: null si no es bomba + rebucret + arrastre. `m3` = mín(`bomba_m3`,
  `quantity_m3`) (si `bomba_m3` es null con arrastre: `quantity_m3`); `unidades` = `bomba_unidades ?? 1`.
- **NP que se genera** (`bombeoParaNp`): m³ bombeados = mín(m³ de esta NP, m³ bombeados del pedido − lo que ya tienen las
  otras NP del pedido (`zomatik_np.bombeo_m3` de las no anuladas)); unidades = unidades del pedido − las de las otras NP.
  0 = sin ese renglón. Con una sola NP (el caso normal) da los del pedido.
- **Objetivo al editar / ajustar** (`objetivoBombeo`): m³ = máx(remitido contra la NP, mín(m³ objetivo de la NP, m³
  bombeados del pedido − otras NP)); unidades = máx(remitidas contra la NP, unidades del pedido − otras NP). Antes de
  despachar da lo de arriba; al finalizar da mín(bombeados, despachado). Si el pedido dejó de llevar bombeo: lo remitido
  (0 si nada).
- **Remito** (`bombeoDelRemito`): m³ = mín(m³ del remito, m³ bombeados del pedido − bombeado ya remitido del pedido,
  pendiente del renglón); unidades = mín(unidades del pedido − ya remitidas del pedido, pendiente del renglón). "Ya
  remitido" = suma de `zomatik_remitos.bombeo_m3` / `bomba_unidades` de los remitos grabados del pedido, con el mismo
  criterio que `remitidoNp` (`remito_estado = 'ok'` o paso de remito grabado).
- Validaciones de la pantalla: `errorBombaUnidades`, `errorBombaM3`, `BOMBA_MAX_UNIDADES = 3`. Redondeo: m³ a 3
  decimales, unidades a 2.
- `textoBombeo`, `npSinBombeo(estado, pedido)` (como `npSinFibra`).

### 6.3 NP nueva — con la llave

- `datosParaRobot` lee del pedido `metodo_descarga, bomba_la_pone, bomba_tipo, bomba_unidades, bomba_m3, quantity_m3` y
  arma, con `bombeoParaNp`, los renglones de servicio: **m³ BOMBEADOS** (cantidad = m³ bombeados de esta NP) y **BOMBA DE
  ARRASTRE** (cantidad = unidades), cada uno con su código visible, su código de sistema (`zomatik_articulos`) y sus
  precios por lista (`preciosFibra` → renombrar a `preciosArticulo`, ya es genérico).
- El robot los agrega **después del hormigón y de la fibra**, de a uno, como agrega la fibra (`farticulo` con los
  renglones anteriores en `fparam`). Pasos nuevos: `bombeo_m3`, `bomba_arrastre`. El detalle tiene que traer exactamente
  hormigón + fibra (si va) + los de bombeo que van; si no, error con recorte, no se graba. Después se vuelven a poner
  cantidad y costo en todos.
- **Precio** = el de la copia de la lista con que sale la NP (la que el robot lee en vivo), en `costo<id>` y `fparam`.
- Errores antes de pedir número (D7), con el mail de error de siempre:
  - sin precio: *"Falta el precio de {artículo} en la lista {lista}. En Zomatik, en la ficha de {artículo}, poné «Exportar
    en Lista de Precios: Sí» (y que tenga precio en la lista); después tocá «Actualizar» en el precio del pedido y
    «Generar NP ahora»."*
  - sin código de sistema: *"Falta {código} en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos."*
- Se guarda en `zomatik_np.bombeo_m3` y `zomatik_np.bomba_unidades` (nunca 0: sin renglón = null).
- Reintento después de un corte en Grabar (la NP aparece por la marca): se guarda lo que tienen **de verdad** los
  renglones de bombeo en Zomatik (generalizar `fibraGrabada` a cualquier artículo); si no se puede leer, null.
- Actividad "NP generada": *"Bombeo: 40 m³ bombeados ($ X/m³) + 1 bomba de arrastre ($ Y), de la lista"*.

### 6.4 NP de proyecto — con la llave

- Si el pedido lleva bombeo: se **quedan** los renglones de m³ BOMBEADOS y BOMBA DE ARRASTRE **del proyecto** (con su
  precio, que no se toca), con las cantidades del pedido; el resto se sigue sacando como hoy.
- El proyecto no tiene alguno de los dos → error: *"El proyecto no tiene {artículo} y el pedido lleva bomba de arrastre de
  Rebucret. Agregalo al proyecto en Zomatik (o cambiá el pedido a «La trae el cliente»)."*
- Al proyecto le queda menos que lo del pedido → error con las cantidades (como la fibra).
- Pedido sin bombeo: los renglones de bombeo del proyecto se sacan, como hoy.

### 6.5 Edición y ajuste al finalizar — NP con bombeo

- `leerNpParaAjuste` / `ajustarCantidadNp` aceptan, además del hormigón y la fibra, **un** renglón de cada artículo de
  bombeo. Se reconocen por los códigos de `zomatik_np_config` (aunque la llave se haya apagado después), **solo si la
  llave está prendida o la NP tiene `bombeo_m3`/`bomba_unidades`**. Con la llave apagada y una NP sin bombeo nuestro, todo
  como hoy (más renglones = "revisar").
- NP con bombeo nuestro (`bombeo_m3` o `bomba_unidades` no null): esos renglones van al `objetivoBombeo`, en el mismo
  Grabar que el hormigón. El total se controla con los **subtotales** (como la fibra); costo ilegible → "revisar" antes de
  grabar.
- NP con renglones de bombeo que el sistema no puso (traída, o de proyecto de antes): se ajusta el hormigón y el bombeo
  **no se toca**.
- Si un renglón de bombeo no se puede poner (no está, cambió a mano en Zomatik, Zomatik no lo tomó): el hormigón se
  ajusta igual, los campos de la NP pasan a lo que dice Zomatik y va un aviso (Actividad y mail, una vez por NP con
  `zomatik_np.bombeo_aviso_at`).
- **Cambia solo el bombeo del pedido** (unidades, m³ bombeados, tipo, quién la pone) sin cambiar los m³: se arma la
  edición igual que con la fibra (`edicionesPorFibra` pasa a cubrir fibra **o** bombeo).
- A una NP sin renglones de bombeo **no se le agregan** (el robot del ajuste no agrega artículos): ver 6.7.

### ~~6.6 Remito — con la llave~~ (se saca el 09/12)

- ~~Con un pedido que lleva bombeo: en los pendientes de la NP, el renglón de m³ BOMBEADOS va con los m³ de
  `bombeoDelRemito` y el de BOMBA DE ARRASTRE con las unidades; el hormigón y la fibra como hoy; lo demás en 0. Se guarda
  en `zomatik_remitos.bombeo_m3` / `bomba_unidades` (0 si no fue).~~
- ~~Vale para **cualquier NP** que tenga esos renglones: nueva, de proyecto o **traída de Zomatik** (la NP de un vendedor
  para varios días: cada pedido remite lo suyo, hasta el pendiente).~~
- ~~Pedido **sin** bombeo: los renglones de bombeo van en 0, como hoy (sin aviso).~~
- ~~Nunca frena el remito del hormigón (D8). Sale sin el bombeo, con aviso una vez por NP, si: la NP no tiene el renglón
  (o lo tiene repetido), el artículo controla stock y no hay (`deposito ≠ 99`, como la fibra), o lo cargado supera lo
  pendiente (va lo pendiente: *"faltan X m³ bombeados por remitir (NP adicional a mano)"*).~~
- ~~El remito impreso (PDF) y la OF **no cambian**: el bombeo es un servicio, no se fabrica.~~

### 6.7 Pedido con bombeo y NP sin bombeo — con la llave

Pasa con una NP con saldo, una NP de antes de prender la llave o una que no se pudo editar.

- En Programación (bloque de la NP, `np-bloque.tsx`), como `FibraNpAviso`: *"La NP de este pedido no tiene el bombeo:
  agregalo a mano en Zomatik o avisale a quien hace las NP."* No va al plantista ni a Despacho (es de facturación).
- Actividad y mail una vez por NP, cuando sale el primer remito del pedido sin bombeo contra esa NP (6.6).

### 6.8 Precio en Programación — con la llave y el permiso de precios

Debajo del precio por m³, como `LineaFibra`: *"Bombeo en la NP: 40 m³ bombeados · $ X/m³ + 1 bomba de arrastre · $ Y
(lista, sin IVA)"*. Si falta un precio en la copia: el aviso en ámbar con qué hacer y «Actualizar» (sin eso la NP no
sale). En NP de proyecto: *"con el precio del proyecto (el proyecto tiene que tenerlo)"*. El route
`app/api/zomatik/np/precio` devuelve `bombeo` con artículo, nombre y precio de cada uno.

## 7. Fuera de alcance

- ~~**Bomba pluma** en la NP (no se sabe cómo se cobra): el tipo se guarda, nada más.~~ (09/12: va a la NP)
- Bomba que trae el cliente: nada a la NP (S1).
- Precio del bombeo a mano en el pedido.
- Agregar renglones de bombeo a una NP que ya existe sin ellos (NP con saldo, traída): solo el aviso (6.7).
- Editar la NP desde Día / reparto al cambiar el método de descarga: lo corrige el ajuste al finalizar.
- Avisar cuando una NP tiene bombeo y el pedido no.
- Remito impreso, OF, plantista, carga, historial de despachos.
- Aviso de "otro pedido de la misma obra ese día ya cobra la bomba": por ahora solo el texto del (?) (S4).

## 8. Archivos

| Archivo | Qué |
|---|---|
| `supabase/migrations/202612021200_bombeo_np.sql` (nuevo) | Sección 9, tal cual |
| `lib/bombeo.ts` (nuevo) | 6.2 (sin imports, como `lib/fibra.ts`) |
| `components/dispatch-scheduling.tsx` | 6.1: campos, validación, guardar solo si cambió, Actividad, repetir |
| `lib/programacion-acciones.ts`, `lib/maestros.ts` | Limpiar al pasar a directo; `textoBomba` con tipo |
| `lib/zomatik/np-servidor.ts` | `plantasNp` (una vuelta más de 42703 sin las columnas del bombeo), `bombeoDe(planta)` (como `fibraDe`), `bombeoParaNp`, `bombeoDeLaNp`, `bombeoParaAjuste`, `guardarBombeoNp`, `avisarBombeoNp` (o generalizar `avisarFibraNp` con la columna de aviso), edición por bombeo, `estadoPedidos` con `bombeo` por planta y por NP, Actividad |
| `lib/zomatik/np-robot.ts` | Renglones de servicio en NP nueva y de proyecto; ajuste con hasta 3 renglones extra; `cantidadGrabada` genérico |
| `lib/zomatik/np.ts` | Mensajes del bombeo |
| `lib/zomatik/ajuste-servidor.ts`, `lib/zomatik/edicion-servidor.ts`, `lib/zomatik/ajuste.ts` | Objetivo del bombeo, guardar y avisar |
| `lib/zomatik/z1-robot.ts`, `lib/zomatik/z1-servidor.ts` | Bombeo en el remito (`bombeoParaRemito`, generalizar `fibraDelRemito` a una cantidad por artículo) |
| `lib/zomatik/precio-servidor.ts`, `app/api/zomatik/np/precio/route.ts` | `preciosArticulo`, precios del bombeo |
| `components/zomatik/np-bloque.tsx`, `lib/zomatik/np-cliente.ts`, `components/despacho/fibra-np-aviso.tsx` (o uno hermano) | Línea de precio y aviso 6.7 |
| `lib/__tests__/zomatik-bombeo.test.mjs` (nuevo, sumarlo a `test:zomatik-np`) + casos en `zomatik-ajuste`, `zomatik-edicion`, `zomatik-z1` | Sección 10 |

Patrón a copiar: todo lo de la fibra (spec 2026-11-25, sección 8). Para D9: helpers comunes (agregar un artículo de
lista en la NP nueva, mantener un renglón del proyecto, ajustar renglones extra, cantidad en el remito) que usen fibra y
bombeo. Si pasar la fibra a los helpers complica algún punto, dejá la fibra como está en ese punto y usá el helper solo
para el bombeo; **no dupliques bloques enteros** y **no cambies ninguna prueba de la fibra**.

## 9. Base de datos

`supabase/migrations/202612021200_bombeo_np.sql` (convención del repo: `supabase/migrations/README.md`; no `scripts/`).
Se puede correr dos veces. Correrla **antes** de publicar el código, con el OK de Bautista. Después, regenerar
`types/database.ts` (`scripts/generar-tipos.mjs`); mientras tanto, `as any` / `as never` como en el resto.

```sql
-- Zomatik · bombeo en la NP (m³ BOMBEADOS y BOMBA DE ARRASTRE) — SIN APLICAR. Va DESPUÉS de
-- 202611251200_zomatik_fibra_np.sql. Se puede correr dos veces. Spec: docs/specs/2026-12-02-bombeo-en-np.md.
-- Para probarla antes: cambiar el COMMIT del final por ROLLBACK.
--
-- Qué pasa con los datos ya cargados (se agrega; no se borra ni se cambia ningún dato):
--   scheduled_dispatches: bomba_tipo, bomba_unidades y bomba_m3 quedan NULL en todos los pedidos. Un pedido viejo con
--     bomba no lleva bombeo a la NP hasta que alguien lo abre, elige el tipo y guarda.
--   zomatik_np_config: bombeo_activo = false en Canning y Hudson (nada cambia con la llave apagada).
--   zomatik_np: bombeo_m3, bomba_unidades y bombeo_aviso_at NULL en todas: se siguen tratando como hoy.
--   zomatik_remitos: bombeo_m3 y bomba_unidades NULL en todos.

SET lock_timeout = '3s';
SET statement_timeout = '60s';

BEGIN;

-- Pedido
ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS bomba_tipo text;
ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS bomba_unidades numeric(4,2);
ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS bomba_m3 numeric(10,3);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_dispatches_bomba_tipo_check' AND conrelid = 'public.scheduled_dispatches'::regclass) THEN
    ALTER TABLE public.scheduled_dispatches ADD CONSTRAINT scheduled_dispatches_bomba_tipo_check CHECK (bomba_tipo IS NULL OR bomba_tipo IN ('arrastre', 'pluma'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_dispatches_bomba_unidades_check' AND conrelid = 'public.scheduled_dispatches'::regclass) THEN
    ALTER TABLE public.scheduled_dispatches ADD CONSTRAINT scheduled_dispatches_bomba_unidades_check CHECK (bomba_unidades IS NULL OR bomba_unidades >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_dispatches_bomba_m3_check' AND conrelid = 'public.scheduled_dispatches'::regclass) THEN
    ALTER TABLE public.scheduled_dispatches ADD CONSTRAINT scheduled_dispatches_bomba_m3_check CHECK (bomba_m3 IS NULL OR bomba_m3 > 0);
  END IF;
END;
$$;
COMMENT ON COLUMN public.scheduled_dispatches.bomba_tipo IS 'Tipo de bomba cuando la contrata Rebucret: arrastre o pluma (spec 2026-12-02).';
COMMENT ON COLUMN public.scheduled_dispatches.bomba_unidades IS 'Bombas de arrastre a cobrar en este pedido (1 por día; 1,5 si arma y desarma en el día; 0 si la cobra otro pedido).';
COMMENT ON COLUMN public.scheduled_dispatches.bomba_m3 IS 'm³ bombeados del pedido (por defecto, todos). Se usa mín(bomba_m3, quantity_m3).';

-- Llave y artículos, por planta
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bombeo_activo boolean NOT NULL DEFAULT false;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bombeo_desde timestamptz;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bombeo_m3_articulo integer NOT NULL DEFAULT 10099003;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bomba_arrastre_articulo integer NOT NULL DEFAULT 10099004;
COMMENT ON COLUMN public.zomatik_np_config.bombeo_activo IS 'Zomatik: llave del bombeo en la NP y el remito (spec 2026-12-02). false = como antes. Requiere activo.';
COMMENT ON COLUMN public.zomatik_np_config.bombeo_m3_articulo IS 'Zomatik: código visible de m3 BOMBEADOS.';
COMMENT ON COLUMN public.zomatik_np_config.bomba_arrastre_articulo IS 'Zomatik: código visible de BOMBA DE ARRASTRE.';

-- Lo que el sistema grabó en la NP (nunca 0: sin renglón = NULL)
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bombeo_m3 numeric(12,3);
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bomba_unidades numeric(6,2);
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bombeo_aviso_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_bombeo_m3_check' AND conrelid = 'public.zomatik_np'::regclass) THEN
    ALTER TABLE public.zomatik_np ADD CONSTRAINT zomatik_np_bombeo_m3_check CHECK (bombeo_m3 IS NULL OR bombeo_m3 > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_bomba_unidades_check' AND conrelid = 'public.zomatik_np'::regclass) THEN
    ALTER TABLE public.zomatik_np ADD CONSTRAINT zomatik_np_bomba_unidades_check CHECK (bomba_unidades IS NULL OR bomba_unidades > 0);
  END IF;
END;
$$;

-- Lo que llevó cada remito
ALTER TABLE public.zomatik_remitos ADD COLUMN IF NOT EXISTS bombeo_m3 numeric(12,3);
ALTER TABLE public.zomatik_remitos ADD COLUMN IF NOT EXISTS bomba_unidades numeric(6,2);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_remitos_bombeo_m3_check' AND conrelid = 'public.zomatik_remitos'::regclass) THEN
    ALTER TABLE public.zomatik_remitos ADD CONSTRAINT zomatik_remitos_bombeo_m3_check CHECK (bombeo_m3 IS NULL OR bombeo_m3 >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_remitos_bomba_unidades_check' AND conrelid = 'public.zomatik_remitos'::regclass) THEN
    ALTER TABLE public.zomatik_remitos ADD CONSTRAINT zomatik_remitos_bomba_unidades_check CHECK (bomba_unidades IS NULL OR bomba_unidades >= 0);
  END IF;
END;
$$;

COMMIT;
```

- Sin tablas nuevas: no hay RLS ni GRANT nuevos (las reglas de `scheduled_dispatches` son por tabla). `test:seguridad`
  tiene que seguir pasando.
- No hay CHECK `bomba_m3 <= quantity_m3` a propósito: los m³ del pedido cambian en otros lados (finalizar, Despacho) y
  rompería esos updates. El código usa siempre mín(bomba_m3, quantity_m3).
- Las plantas son las de Rebucret (`plant_id` uuid): la llave es por planta en `zomatik_np_config`, sin textos de planta.

Prender (cuando esté lo de la sección 11 y se pruebe con un pedido real):

```sql
UPDATE zomatik_np_config SET bombeo_activo = true, bombeo_desde = now() WHERE plant_id = '<id de la planta>';
```

## 10. Pruebas a agregar

`lib/__tests__/zomatik-bombeo.test.mjs` (en `test:zomatik-np`):
- `bombeoDelPedido`: bomba + rebucret + arrastre → valores; cliente, pluma, directo o sin tipo → null; `bomba_m3` mayor
  que `quantity_m3` → se usa `quantity_m3`; sin unidades → 1; unidades 0 → sin renglón de bomba.
- Validaciones: "1,5" ok, "1.5" ok, "3" ok, "3,5" error, "-1" error, "1e1" error, vacío error; m³ bombeados 0 o más que
  el pedido → error.
- `bombeoParaNp`: una NP → los del pedido; dos NP (proyecto con tope 30 + nueva 10, bombeados 35) → 30 y 5; unidades
  solo en la primera.
- `objetivoBombeo`: antes de despachar; al finalizar con 32 de 40 y bombeados 40 → 32; bombeados 30 → 30; pedido pasa a
  directo → lo remitido; nunca menos de lo remitido.
- `bombeoDelRemito`: 5 camiones de 8, bombeados 40 → 8 cada uno; bombeados 30 → 8, 8, 8, 6, 0; unidades 1 → solo el
  primero; tope por pendiente con aviso.
- Robot NP nueva (navegador simulado, como `zomatik-fibra`): hormigón + 2 renglones de bombeo; hormigón + fibra + 2 → 4
  renglones; sin precio de uno → error antes del número; sin código de sistema → error; detalle con renglones de más →
  error sin grabar; llave apagada → igual que hoy.
- Robot NP de proyecto: se quedan los del proyecto con las cantidades del pedido; proyecto sin uno → error; con menos
  saldo → error; pedido sin bombeo → se sacan como hoy.
- `zomatik-ajuste` / `zomatik-edicion`: NP con hormigón + bombeo nuestro → un solo Grabar con los objetivos; NP traída con
  bombeo → se ajusta el hormigón, el bombeo intacto; llave apagada y NP sin bombeo nuestro → "revisar" como hoy; cambia
  solo `bomba_unidades` → se arma la edición; renglón que no queda → hormigón ajustado + aviso una sola vez.
- `zomatik-z1`: remito con bombeo en los renglones correctos y el resto en 0; NP sin el renglón → remito sale + aviso una
  vez por NP; pedido sin bombeo con NP que tiene bombeo → 0.
- Que "m3 BOMBEADOS" y "BOMBA DE ARRASTRE" no son hormigón (`esHormigon`).
- **Todas las pruebas existentes pasan sin cambios** (`test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`,
  `test:zomatik-edicion`, `test:programacion`, `test:seguridad`). `tsc` sobre los archivos tocados.

## 11. Para confirmar en Zomatik (con Bautista)

1. Que **BOMBA DE ARRASTRE acepte cantidad 1,5** (si la unidad es entera, S4 y el paso de 0,5 cambian).
2. Que 10099003 y 10099004 tengan **"Exportar en Lista de Precios: Sí"** y precio en las listas activas de NP y NP2 (a
   MACRO FIBRA le faltaba eso). Después, «Actualizar desde Zomatik» en Vínculos (para el código de sistema) y «Actualizar»
   en el precio del pedido.
3. Capturar el detalle real de una NP con los dos renglones de bombeo (código visible en la 1.ª celda) para el fixture;
   hasta entonces el test copia el renglón real de la fibra.
4. Si estos artículos controlan stock en el remito (lo más probable: no, son servicios).
5. Quién factura hoy el bombeo de las NP de proyecto y traídas: el robot hoy lo deja pendiente (proyecto: lo borra de la
   NP del día; remito: lo pone en 0).

## 12. Pendiente (para después)

- ~~**Bomba pluma**: cómo se cobra (por unidad, por hora, por m³) y si va a la NP con 10099001.~~ (08/12: por unidad, como la de arrastre; va a la NP)
- Aviso de bomba cobrada dos veces el mismo día en la misma obra.
- Avisar cuando la NP trae bombeo y el pedido no lo marca.

## 13. Criterios de aceptación (preview)

1. Programación, pedido con bomba + "Rebucret la contrata": aparece "Tipo de bomba"; sin elegir no guarda. Con «De
   arrastre»: "Bombas a cobrar" = 1 y "m³ bombeados" = m³ del pedido. Cambio los m³ de 40 a 32 → bombeados 32. Pongo
   bombeados 30 y m³ 40 → guarda; bombeados 45 → no guarda con el mensaje. Unidades 1,5 guarda; 4 no.
2. "La trae el cliente" o "Directo": no aparecen los campos y se guardan en null. Pasar a directo desde Día limpia los
   tres.
3. Actividad del pedido muestra "Bomba: arrastre · 1 bomba · 40 m³" antes → después.
4. Sin la migración: los pedidos se siguen guardando (las columnas no se mandan si no cambiaron) y la NP sale como hoy.
5. Con la migración y la llave **apagada**: NP, edición, ajuste y remito exactamente como hoy (pruebas existentes en
   verde).
6. Llave prendida en una planta de prueba, pedido 40 m³ arrastre 1: NP con hormigón 40, m³ BOMBEADOS 40 y BOMBA DE
   ARRASTRE 1, con el precio de la lista; `zomatik_np.bombeo_m3 = 40`, `bomba_unidades = 1`. Con fibra: 4 renglones.
7. Sin precio de un artículo de bombeo en la copia: la NP queda en error con el mensaje de "Exportar en Lista de
   Precios", sin tocar Zomatik; la línea de precio de Programación avisa lo mismo.
8. Remitos de 5 camiones de 8 con bombeados 40 y 1 unidad: cada remito lleva 8 m³ bombeados; el primero, además, 1 bomba.
   Con bombeados 30: 8, 8, 8, 6, 0.
9. Finalizar con 32 de 40 (bombeados 40): el ajuste deja hormigón 32 y m³ BOMBEADOS 32 en un solo Grabar.
10. Cambiar solo las unidades de 1 a 1,5 en un pedido con NP: se arma la edición y la NP queda en 1,5.
11. Pedido con bombeo que usa una NP con saldo: el aviso en el bloque de la NP de Programación; al primer remito, Actividad
    y un mail (uno solo por NP).
12. El control cruzado y los reportes de m³ no suman los m³ bombeados como hormigón.
