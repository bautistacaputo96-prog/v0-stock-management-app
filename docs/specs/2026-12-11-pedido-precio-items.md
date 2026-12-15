# Pedido de Programación: precio a mano por renglón (11/12/2026)

> **15/12: D3 cambia** por `2026-12-15-np-agregar-bombeo` (D5): el bloqueo es por renglón; el bombeo y la bomba se
> pueden cambiar mientras ninguna NP del pedido tenga ese renglón del sistema. La fibra, como acá.

Fase 2 de `2026-12-09-np-sp-precio-items.md` (publicada). Spec del arquitecto. Rama nueva desde **`origin/main`**
(`9be1618`): el `main` local de este checkout está atrasado y no tiene la fase 1 (`preciosItemsDeNp` no existe acá).
Sin montos, clientes ni CUIT en código, fixtures ni pruebas (repo público). Migración nueva **sin aplicar** (sección 8).

Pedido del dueño (11/12): en el pedido normal de Programación poner el precio de cada renglón de la NP (hormigón, m³
bombeados, bomba, fibra), con el mismo permiso (`precios_np.editar`), y que la NP nueva salga con esos precios.
Caso que lo motiva (10/12): pedido con bomba pluma de Rebucret; la pluma y los m³ bombeados tienen precio pactado y sus
artículos no están en la lista de Zomatik → hoy la NP sale en error («no tiene precio en la lista»).

## 0. Qué hay hoy (relevado en `origin/main`)

| Pieza | Estado | Dónde |
|---|---|---|
| Precio del hormigón en el pedido | Hecho: `LineaPrecio` → `precioParaEnviar` → `avisarNp(precio_m3)` → `precioAlSincronizar` → `zomatik_np_precio_guardar` (bloquea si la NP nueva de esa fórmula salió) → robot `precioDeNp` → `conCosto`; `congelarPrecio` después de la primera NP | `np-bloque.tsx` 737/834, `dispatch-scheduling.tsx` 341/998/1279, `np-servidor.ts` 1405, `precio-servidor.ts` |
| Fibra y bombeo en el pedido | Solo lectura a precio de lista (`LineaFibra`, `LineaBombeo`); sin precio en la lista → la NP no sale | `np-bloque.tsx` 740–750 |
| Robot con precio por renglón | **Ya genérico** (fase 1, D2): `precioManual` en `FibraNp`/`ServicioNp`; con manual no hace falta lista; `controlarPrecio` controla todo renglón manual; `deProyecto` lo ignora | `np-robot.ts` 416, 566, 716, 724 |
| Lectura para el robot | `preciosItemsDeNp` → `conPreciosManuales`, **solo NP sin programar** (`sp &&` y `!np.scheduled_dispatch_id`) | `np-servidor.ts` 1761, `precio-servidor.ts` 304 |
| Bloque «Precios de la NP (sin IVA)» | Existe, pero **dentro** de `np-sin-programar.tsx` (filas 161–170, render 374–401) | — |
| Parseo del cuerpo | `preciosItemsDelCuerpo` distingue ausente / `null` / número | `np.ts` 634 |
| Permiso | `puedeVerPrecioNp(u, pedido)`; el texto de la casilla ya dice «al programar y en la NP sin programar» | `permisos.ts` 133, 372 |
| Única ruta con precios | `GET /api/zomatik/np/precio` (403 sin permiso) | `app/api/zomatik/np/precio/route.ts` |

**Conclusión:** el robot no se toca. Falta: dónde guardar los tres precios del pedido, la rama del pedido en
`preciosItemsDeNp`, el viaje por «sincronizar» y la pantalla. Sin tabla nueva ni ruta nueva.

## 1. Objetivo

Que quien tiene «Precio en la NP» ponga en el pedido el precio neto de cada renglón que va a la NP nueva (hormigón, m³
bombeados, bomba, fibra), viendo el de lista al lado, y que la NP (y sus adicionales) salga en Zomatik con esos precios,
aunque el artículo no esté en la lista.

## 2. Alcance

1. Bloque «Precios de la NP (sin IVA)» en el pedido, en lugar de `LineaPrecio` + `LineaFibra` + `LineaBombeo` cuando la
   NP es nueva (o el resto de un proyecto con tope) y se puede editar. Componente compartido con la NP sin programar.
2. Cuatro columnas nuevas en `zomatik_np_precio` + RPC de guardado (solo `service_role`).
3. «Sincronizar» acepta `precios_items`; se guardan antes de planificar y crear la NP.
4. Robot: `preciosItemsDeNp` suma la rama del pedido; `datosParaRobot` la usa en toda NP nueva.
5. Actividad con lista → puesto, como el hormigón.

## 3. Fuera de alcance

- Robot (`np-robot.ts`): sin cambios.
- NP de proyecto: sale con los precios del proyecto (sin cambio). «Usar NP con saldo»: sin inputs (precio de esa NP).
- Congelar el precio **de lista** de bombeo y fibra para las adicionales (D4).
- Cambiar precios de una NP ya generada (se hace en Zomatik). Ajuste al finalizar, edición de la NP y Z1: siguen con
  el costo que está en Zomatik.
- Prender la llave `bombeo_activo` o configurar el artículo de la pluma (dato, pregunta P1).
- NP sin programar: solo se le cambia de dónde sale el bloque (mismo comportamiento).

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Columnas nuevas en `zomatik_np_precio`**: `precio_bombeo_m3`, `precio_bomba`, `precio_bomba_tipo` (`arrastre`/`pluma`), `precio_fibra_kg`. NULL = lista | La tabla ya es del pedido, solo servidor, con bloqueo y Actividad. Mismos nombres que la fase 1 | Tabla aparte (otra fila por pedido, otro bloqueo). JSONB (sin CHECK) |
| D2 | **`precio_bomba_tipo`** guarda para qué bomba es el precio. Si el pedido cambia de arrastre a pluma (o al revés), ese precio no se aplica (sale la lista) y el input aparece vacío | En la NP sin programar no hacía falta (no cambia); el pedido sí cambia | Limpiarlo en cada sincronizar (depende de que pase por ahí) |
| D3 | **Bloqueo de los renglones por pedido, no por fórmula**: se bloquean si **cualquier** NP nueva del pedido salió o pudo salir (misma regla de estado/paso que `precioBloqueado`). El hormigón sigue por fórmula | La bomba y el bombeo ya quedaron en la primera NP; no dependen del hormigón | Por fórmula (dejaría cambiar la bomba después de que salió) |
| D4 | **NP adicional del mismo pedido: sí toma los precios a mano** (viven en el pedido; el robot los lee en cada NP nueva). **No** se congela el precio de lista de bombeo/fibra: sin precio a mano, la adicional sale con la lista del día (como hoy) | Lo pactado es del pedido. Congelar la lista exige un origen por renglón (3 columnas más) para un caso raro (cambia la lista + se agranda el pedido + sin precio a mano) | Congelar como el hormigón (si pasa, se suma después) |
| D5 | **Cambio de fórmula: los precios de los renglones se mantienen** (solo el del hormigón vuelve a la lista, como hoy) | El precio de la bomba o la fibra no depende del hormigón; perderlo sería silencioso | Limpiar todo |
| D6 | **«Usar NP con saldo» o proyecto sin tope**: los precios a mano de los renglones se borran (pase quien pase, si no está bloqueado), igual que hoy el del hormigón | Misma regla que `precioAlSincronizar`: el resto que vaya a una NP nueva sale con la lista | Dejarlos |
| D7 | **Solo se guarda lo que va a la NP** (D8 de fase 1), calculado en el servidor con el pedido guardado: bombeo si `llevaBombeo` + `bombeoDe(planta)` (+ artículo de pluma si es pluma); fibra si `fiber_kg_per_m3 > 0` + `fibraDe(planta)`. Si no va → NULL aunque venga | Que la fila no diga un precio que la NP no lleva | Confiar en la pantalla |
| D8 | **Igual a la lista = vacío** (D7 de fase 1). Se reusa la lógica de `preciosSinProgramar` extrayéndola a `preciosItemsContraLista` (una sola función para los dos) | No duplicar | Copiarla |
| D9 | **Guardado en una RPC propia** `zomatik_np_precio_items_guardar`, llamada en `precioAlSincronizar` justo después de `zomatik_np_precio_guardar` y **antes** de planificar/crear la NP | La NP del pedido se crea después en el mismo pedido HTTP: no hay ventana en la que el robot la tome a lista. Si ya salió → `bloqueado` + `MSJ_PRECIO_BLOQUEADO` (no silencioso) | Cambiar la firma de `zomatik_np_precio_guardar` (deja una sobrecarga vieja) |
| D10 | **Sin migración**: la pantalla no muestra los inputs de renglón (`preciosItems: false` en el GET, como en fase 1) y el servidor, si igual llegan, no crea nada distinto y devuelve el aviso «Falta la migración de precios por renglón: la NP sale con la lista» | No se puede frenar la NP desde sincronizar; con la pantalla apagada no llegan | 503 (el pedido ya se guardó con la clave anon) |
| D11 | **Aviso, no freno**: ámbar si se aparta más de 25 % de la lista (P1 de fase 1). Pura `lejosDeLista(p, lista)` en `np.ts`, la usan los dos bloques | Ya acordado | — |

## 5. Pantalla (`NpBloque`, sección «Nota de pedido (Zomatik)»)

Mismo lugar que hoy la línea «Precio por m³» (después de las opciones de NP, antes de «Crear proyecto…»). Con permiso,
llave de la planta prendida, `preciosItems: true`, `valor.tipo` = nueva (o proyecto con tope) y el bloque editable:

```
Precios de la NP (sin IVA) · vacío = el de la lista                          [Actualizar lista]
Hormigón H30       40 m³      lista $ …/m³     $ [__________]
m³ bombeados       40 m³      lista $ …/m³     $ [__________]   ← pedido con bomba de Rebucret + llave del bombeo
Bomba pluma        1          no está en la lista: poné uno o la NP no sale   $ [______]
Macro fibra        120 kg     lista $ …/kg     $ [__________]   ← pedido con fibra + llave de la fibra
                                               −11 % de la lista  (ámbar si > 25 %)
```

- Componente nuevo `BloquePreciosNp` (sacado de `np-sin-programar.tsx` 374–401, sin cambiar su aspecto) y pura
  `filasPreciosNp({ info, bombeo, bombaTipo, kgFibra, m3, formula })` que arma las filas (la usan los dos).
- Cantidades: m³ del pedido; `bombeoParaNp` sobre `bombeoDelPedido(bombeo)` (lo que va a la NP nueva, sin otras NP);
  `kgDeFibra(fibraKgM3, m3)`.
- Valor inicial de cada input: el guardado (`info.items`), salvo la bomba si `info.items.bomba_tipo` ≠ tipo del pedido
  en el formulario (D2). Placeholder = el de lista.
- **Bloqueado** (D3): una línea gris «Precios en la NP: m³ bombeados $ … · bomba pluma $ … · ya están en la NP (para
  cambiarlos, en Zomatik)». El hormigón sigue con su texto de hoy.
- Proyecto sin tope / saldo / sin vínculo / sin lista: como hoy (`LineaPrecio`, `LineaFibra`, `LineaBombeo`).
- Sin `preciosItems` (falta la migración): exactamente lo de hoy.
- Inputs `w-28`, `inputMode="decimal"`, `precioDeTexto`. «El precio no se entiende.» en rojo si no se entiende.
- Guardar: `dispatch-scheduling.tsx` suma `npPreciosItems: PreciosItemsForm` (`{ bombeo_m3, bomba, fibra_kg }`, cada uno
  `PrecioNpForm`); `itemsParaEnviar` aplica `precioParaEnviar` a cada uno y manda **solo los tocados**
  (`precios_items: { bomba: 123, bomba_tipo: "pluma" }`; vacío → `null`). Error → toast «Revisá los precios de la NP».
  Se resetea donde hoy se resetea `npPrecio` (848, 911).

## 6. Servidor y robot

- `GET /api/zomatik/np/precio` → `precioParaPedido` suma `preciosItems: boolean` (sondeo `select("precio_bomba").limit(0)`
  sobre `zomatik_np_precio`) y, con pedido, `items: { bombeo_m3, bomba, bomba_tipo, fibra_kg, bloqueado }`. Sigue siendo
  la única respuesta con precios.
- `POST /api/zomatik/np {accion:"sincronizar"}`: `preciosItemsDelCuerpo(body, puedeCon(u,"precios_np","editar"))` (400 si
  error) + `bomba_tipo` del cuerpo solo como control (el que vale es el del pedido guardado). Pasa `preciosItems` en
  `opciones` aunque no venga `precio_m3`, con `remito`.
- `precioAlSincronizar`: después del hormigón, si vinieron items y `puedeVerPrecioNp(u, ped)` y la NP es nueva (o proyecto
  con tope): `guardarPreciosItems(sb, { pedidoId, items, remito, usuario }, log)` → lee bombeo/fibra del pedido
  (`pedidoBombeoDe`, `fiber_kg_per_m3`) y la planta, aplica D7 y D8, llama a la RPC. `bloqueado` → `MSJ_PRECIO_BLOQUEADO`.
  Caso D6: limpia los items (RPC con los tres en `null`).
- `preciosItemsDeNp(sb, np)`: rama nueva **con** `scheduled_dispatch_id` y `tipo = "nueva"`: lee las cuatro columnas de
  `zomatik_np_precio`; devuelve `{ bombeo_m3, bomba, bomba_tipo, fibra_kg }` o null. Mismos códigos de «falta migración».
- `PreciosItems` suma `bomba_tipo?`; `conPreciosManuales` aplica `bomba` solo a la clave de ese tipo si viene (sin
  `bomba_tipo`, como hoy: la NP sin programar no cambia).
- `datosParaRobot` (1761): la condición pasa de `sp && np.tipo === "nueva"` a `np.tipo === "nueva"`. Vale para la
  primera NP y las adicionales (D4). Proyecto: nada (ya lo ignora el robot).
- `precioDespuesDeOk`, `detalleBombeo`, `detalleFibra`, `controlarPrecio`: sin cambios (ya leen `precioManual`).
- Actividad del guardado: «Precios de la NP: m³ bombeados $ X/m³ (lista $ Y) · bomba pluma $ Z c/u (no está en la
  lista) · fibra vuelve a la lista». **`zomatik_np.mensaje` y `GET /api/zomatik/np` siguen sin montos.**

## 7. Archivos

| Archivo | Cambio |
|---|---|
| `supabase/migrations/202612111200_np_precio_items_pedido.sql` **(nuevo, SIN APLICAR)** | Sección 8 |
| `lib/bombeo.ts` | `PreciosItems.bomba_tipo?`; `conPreciosManuales` respeta el tipo (D2) |
| `lib/zomatik/np.ts` | `lejosDeLista`; `PreciosItemsForm`, `PRECIOS_ITEMS_VACIOS`, `itemsParaEnviar`; `filasPreciosNp` (pura) |
| `lib/zomatik/precio-servidor.ts` | `preciosItemsContraLista` (sale de `preciosSinProgramar`, que la llama); `guardarPreciosItems`; `hayPreciosItemsPedido`; `precioParaPedido` + `items`/`preciosItems`; rama del pedido en `preciosItemsDeNp` |
| `lib/zomatik/np-servidor.ts` | `opciones.preciosItems` en `sincronizarPedido`; `precioAlSincronizar` (guardar y D6); `datosParaRobot` 1761 |
| `app/api/zomatik/np/route.ts` | `precios_items` en sincronizar |
| `lib/zomatik/np-cliente.ts` | `avisarNp(…, preciosItems?)`; tipo `PrecioNp` + `items`, `preciosItems` |
| `components/zomatik/precios-np.tsx` **(nuevo)** | `BloquePreciosNp` (patrón: `np-sin-programar.tsx` 374–401) |
| `components/zomatik/np-sin-programar.tsx` | Usa `BloquePreciosNp` y `filasPreciosNp` (mismo resultado) |
| `components/zomatik/np-bloque.tsx` | Props `preciosItems`/`onPreciosItems`; muestra el bloque (sección 5) |
| `components/dispatch-scheduling.tsx` | Estado, validación, envío y reset de los items |
| `docs/migracion-loop/zomatik.md` | Nota en 27/38: precios por renglón en el pedido (D3, D4) |
| Pruebas | Sección 9 |

## 8. Base de datos — `202612111200_np_precio_items_pedido.sql` (SIN APLICAR)

Va después de `202611161600_zomatik_precio_np.sql` (aplicada). No depende de `202612091600`. Una transacción, un
`COMMIT`, se puede correr dos veces, sin funciones `rebucret_*`/`_rebucret_*`. Para probarla: `ROLLBACK` en vez de `COMMIT`.

```sql
-- Zomatik · Pedido: precio a mano por renglón (bombeo y fibra) — SIN APLICAR.
-- Spec: docs/specs/2026-12-11-pedido-precio-items.md. Va DESPUÉS de 202611161600_zomatik_precio_np.sql.
-- Datos ya cargados: no se cambia ninguna fila. Las cuatro columnas quedan NULL (= lista) en todos los pedidos: las NP
--   ya generadas no se tocan y las que salgan sin precio a mano salen como hoy.
-- Tabla solo servidor (sin GRANT a anon/authenticated): el navegador no puede leer los precios.
-- Deshacer: DROP FUNCTION zomatik_np_precio_items_guardar(uuid, jsonb, text); DROP CONSTRAINT de las cinco; DROP COLUMN de las cuatro.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_bombeo_m3 numeric(14,2);
ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_bomba numeric(14,2);
ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_bomba_tipo text;
ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_fibra_kg numeric(14,2);

DO $$
BEGIN
  -- (con el patrón IF NOT EXISTS … pg_constraint de 202612091600)
  -- zomatik_np_precio_precio_bombeo_m3_check: precio_bombeo_m3 IS NULL OR (precio_bombeo_m3 > 0 AND precio_bombeo_m3 < 100000000)
  -- zomatik_np_precio_precio_bomba_check:     precio_bomba IS NULL OR (precio_bomba > 0 AND precio_bomba < 100000000)
  -- zomatik_np_precio_precio_fibra_kg_check:  precio_fibra_kg IS NULL OR (precio_fibra_kg > 0 AND precio_fibra_kg < 100000000)
  -- zomatik_np_precio_bomba_tipo_check:       precio_bomba_tipo IS NULL OR precio_bomba_tipo IN ('arrastre', 'pluma')
  -- zomatik_np_precio_bomba_con_tipo_check:   (precio_bomba IS NULL) = (precio_bomba_tipo IS NULL)
END;
$$;
-- COMMENT ON COLUMN de las cuatro (NULL = lista, solo servidor, spec).

-- Guardar los precios de los renglones del pedido. p_items: claves presentes = se cambian (null = vuelve a la lista),
-- ausentes = no se tocan; bomba con bomba_tipo. Bloquea las NP del pedido: si CUALQUIER NP nueva salió o pudo salir
-- (estado NOT IN pendiente/error/anulada, o paso IN grabar/verificar/grabar_cortado/buscar_marca), no cambia nada.
-- Nunca toca precio_m3, origen ni formula_id. Devuelve {ok, bloqueado, cambio, antes:{bombeo_m3,bomba,bomba_tipo,fibra_kg}}
-- o {ok:false, error} si un valor no es > 0 y < 100.000.000 o falta el tipo de la bomba.
CREATE OR REPLACE FUNCTION public.zomatik_np_precio_items_guardar(p_pedido uuid, p_items jsonb, p_usuario text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$ … $$;
-- Cuerpo: PERFORM … zomatik_np WHERE scheduled_dispatch_id = p_pedido FOR UPDATE; SELECT … zomatik_np_precio FOR UPDATE
-- (mismo orden que zomatik_np_precio_guardar: sin deadlock); calcula los nuevos con `p_items ? 'clave'`; sin cambio →
-- cambio false; si no, INSERT (scheduled_dispatch_id, precio_bombeo_m3, precio_bomba, precio_bomba_tipo, precio_fibra_kg,
-- updated_by, updated_at) ON CONFLICT (scheduled_dispatch_id) DO UPDATE SET solo esas columnas.
REVOKE ALL ON FUNCTION public.zomatik_np_precio_items_guardar(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_precio_items_guardar(uuid, jsonb, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
```

- Fila nueva solo con renglones: `precio_m3`/`origen` NULL (cumple el CHECK de origen), `formula_id` NULL. `congelarPrecio`,
  `limpiarPrecioOtraFormula` y `guardarPrecioProyecto` no tocan las columnas nuevas (revisado).
- `ADD COLUMN` sin default: solo metadatos; el candado sobre `zomatik_np_precio` (tabla chica, solo servidor) es corto.
- Plantas por `plant_id` uuid; no hay textos de planta. Después: regenerar `types/database.ts`; mientras, `as never`.
- Orden de publicación: el código puede ir antes que la migración (D10); los inputs aparecen recién con la migración.

## 9. Pruebas

Puras (`zomatik-bombeo.test.mjs`, `zomatik-np.test.mjs`):
1. `conPreciosManuales` con `bomba_tipo: "pluma"` → solo la pluma toma `bomba`; con `"arrastre"` y pedido pluma → sin manual; sin `bomba_tipo` → como hoy.
2. `itemsParaEnviar`: no tocado → ausente; vacío → null; igual a la lista → null; 0/texto → error.
3. `filasPreciosNp`: sin bombeo de Rebucret / llave apagada / fibra 0 → sin esas filas; pluma sin artículo → sin bombeo.
4. `lejosDeLista`: 24 % no, 26 % sí, sin lista no.

Servidor (`zomatik-np-servidor.test.mjs`, base falsa):
5. Sincronizar con permiso e items → la RPC recibe solo lo que va (D7); igual a la lista → null; Actividad lista → puesto.
6. Sin permiso (Titan) con items en el cuerpo → la RPC no se llama.
7. NP nueva del pedido `ok` (de otra fórmula también) → `bloqueado`, sin cambio, aviso sin montos (D3).
8. NP en `error` sin grabar → se guardan y el reintento los usa.
9. Cambio de fórmula → hormigón a la lista, renglones quedan (D5). «Usar NP con saldo» → renglones a null (D6).
10. `datosParaRobot` de la primera NP y de una adicional (n = 2) del pedido → `precioManual` en servicios y fibra; NP de
    proyecto → sin; bomba guardada para arrastre y pedido ahora pluma → la pluma sin manual.
11. Sin columnas (42703) → `preciosItems: false`, items ignorados con el aviso, el pedido se sincroniza igual.
12. `GET /api/zomatik/np`, `zomatik_np.mensaje` y `estadoPedidos`: ningún monto. `GET …/np/precio` → 403 sin permiso.
13. NP sin programar: los tests de la fase 1 pasan sin cambios (mismo bloque, mismo envío).

Robot: los de la fase 1 cubren pedido igual (el robot no distingue). Se suma uno: NP nueva **con pedido**, pluma y m³
bombeados manuales sin precio de lista → graba y controla.

Pasan sin cambios: `test:zomatik-np`, `test:zomatik-bombeo`, `test:zomatik-z1`, `test:zomatik-ajuste`,
`test:zomatik-edicion`, `test:zomatik-np-traer`, `test:programacion`, `test:seguridad`, `sesion-permisos`. `tsc` sin
errores nuevos en lo tocado; borrar `.next` y `next build --webpack`.

## 10. Criterios de aceptación (preview; migración aplicada; llaves de bombeo, pluma y fibra prendidas en la planta de prueba)

Pedido de prueba de OBRA PROPIA REBUCRET, 1 m³, que después se vacía a mano (como la prueba del 16/11).

1. Felipe (con la casilla) programa un pedido con bomba pluma de Rebucret y fibra: ve cuatro filas con lista (o «no está
   en la lista») y el input vacío. Pone la pluma y los m³ bombeados: en Zomatik esos renglones salen con esos costos
   netos, el hormigón y la fibra con la lista; la NP no queda en error aunque esos artículos no estén en la lista.
2. Sin poner precio en un renglón que no está en la lista: cartel ámbar y la NP sale en error como hoy.
3. Un precio con un cero de menos: «−90 % de la lista» en ámbar; guarda igual.
4. Vuelve a abrir el pedido antes de que salga la NP: ve lo que puso. Después: «ya están en la NP», sin inputs.
5. Agranda el pedido y va una NP adicional: los renglones que llevan precio a mano salen con ese precio.
6. Cambia de pluma a arrastre antes de generar: el input de la bomba aparece vacío y la NP sale con la lista de arrastre.
7. Titan abre el mismo pedido: no ve el bloque; en la pestaña Red ninguna respuesta trae precios; si fuerza
   `precios_items`, no cambia nada.
8. NP de proyecto (sin tope) y «Usar NP con saldo»: se ve como hoy.
9. Sin la migración: se ve y genera como hoy.
10. NP sin programar: igual que antes de este cambio.
11. Actividad: el cambio de precios con su lista; «NP generada» dice «puesto a mano» o «de la lista» por renglón.
12. Ningún texto, fixture ni prueba con nombres de clientes, CUIT ni montos reales.

## 11. Preguntas abiertas

1. **(P1) ¿Está prendida `bombeo_activo` en la planta del caso del 10/12 y configurado `bomba_pluma_articulo` (con su
   código de sistema en la copia)?** Si la llave está apagada, la NP del pedido no lleva bombeo (no da error) y esta
   spec no cambia nada para ese caso hasta prenderla (P4 de np-sp-bombeo: junto con «Remitir bombeo»). Si está prendida,
   el error del 10/12 se arregla con esto. **No lo pude ver: no toco la base.**
2. **(P2) Congelar la lista de bombeo y fibra para las adicionales (D4).** (A, recomendado) No: solo los puestos a mano
   pasan a las adicionales. (B) Sí, con un origen por renglón (3 columnas más).
3. **(P3) Pedido del 10/12, mientras tanto:** si su NP está en error sin grabar, después de publicar alcanza con poner los
   precios y «Generar NP ahora». Si alguien ya la hizo a mano en Zomatik, no reintentar (quedaría duplicada).
