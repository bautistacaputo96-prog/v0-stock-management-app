# Script del caso: partir la NP traída X en dos hermanas (H21 / H30)

Spec: `docs/specs/2026-12-03-np-varios-articulos.md`, sección 10 (C). **Sin correr.** Lo programa y lo corre el dueño,
**después** de publicar la fase 1. Solo lo describe en prosa. No necesita la migración `202612031200_np_descarte_saldo.sql`.
Sin nombres de clientes ni precios: la NP es "X", los pedidos "H21" y "H30".

## Cómo arranca (después del arreglo urgente del 03/12)

El dueño corrió a mano un arreglo que dejó:

| Qué | Estado |
|---|---|
| Fila **R** de `zomatik_np` (la NP X traída) | `formula_id = NULL`, `m3 = 174` (108 de H21 + 66 de H30), marca `Traida de Zomatik - NP 0001-0000XXXX` (sin sufijo), `estado = 'ok'` |
| Pedido **H21** | uso activo sobre R por 89 m³ |
| Pedido **H30** | uso activo sobre R por 66 m³ |
| NP duplicada **D** (la NP nueva de lista del H30) | mandada a vaciar (`zomatik_np_devolver`) |

Mientras dure así, el código nuevo no se rompe: una fila sin fórmula no desvincula a sus pedidos
(`planificarNp` solo compara la fórmula si la NP tiene una), el remito Z1 la acepta para cualquier fórmula, no aparece
en «NP con saldo» por artículo (no frena «NP nueva») y «Traer NP de Zomatik» no le agrega hermanas (no se sabe de qué
artículo es: duplicaría el saldo). El ajuste al finalizar queda "revisar" (la NP tiene varios renglones), como cualquier
traída con varios hormigones en la fase 1.

## Adónde tiene que llegar

| Fila | Fórmula | m³ | Marca | Usos activos |
|---|---|---|---|---|
| R (la misma fila) | la del pedido H21 | 108 | sin cambios | pedido H21 (89) |
| **H** (nueva hermana) | la del pedido H30 | 66 | `Traida de Zomatik - NP 0001-0000XXXX - 10090028` | pedido H30 (66) |

Mismo `numero`, `zomatik_codigo`, `sucursal`, `client_id`, `plant_id`, `tipo`, `proyecto_codigo`, `fecha_zomatik`,
`paso` en las dos (son la misma NP de Zomatik). R conserva su marca sin sufijo (D3: la fila vieja no se toca; la marca
sigue siendo única).

## Pasos

### 1. Controles (solo lectura; si alguno falla, frena sin escribir y dice cuál)

1. R existe, `estado = 'ok'`, `formula_id IS NULL`, `m3 = 174`, con `zomatik_codigo` y `numero`, sin `saldo_decision`.
2. No hay otra fila de `zomatik_np` con el mismo `zomatik_codigo` (no anulada) ni con la marca de H.
3. Usos activos de R (`zomatik_np_uso`): exactamente dos, del pedido H21 (89) y del pedido H30 (66). Los dos pedidos
   existen y no están cancelados.
4. Ninguna fila de `zomatik_np_ajustes` abierta sobre R (`estado` en pendiente / generando / revisar).
5. Ningún `zomatik_remitos` de R en `pendiente` o `generando` (si hay, esperar a que terminen o pararlos antes).
6. Las fórmulas de los dos pedidos son del artículo 10090021 (H21) y 10090028 (H30) en `formulas.zomatik_articulo_codigo`
   y de la planta de R.
7. A mano, en Zomatik: la NP X sigue con los renglones 10090021 por 108 y 10090028 por 66 (más el bombeo).
8. D: sin usos activos y en `vaciar` / `vaciando` / `vaciada` (lo de D lo hace la pasada; el script no la toca).

### 2. En una transacción (con R bloqueada: `SELECT … FOR UPDATE` sobre R y sus usos)

1. **Insertar H** copiando R (los campos de la tabla de arriba), con `formula_id` = fórmula del pedido H30, `m3 = 66`,
   `marca` = la de H, `scheduled_dispatch_id = NULL`, `n = 1`, `estado = 'ok'`, `es_adicional = false`,
   `saldo_desde = NULL` (tiene un pedido activo), `created_by` = quien corre el script, `intentos = 0`.
2. **Actualizar R**: `formula_id` = fórmula del pedido H21, `m3 = 108`, `updated_at = now()` (solo si sigue
   `formula_id IS NULL` y `m3 = 174`; si no actualiza 1 fila, ROLLBACK).
3. **Mover el uso del pedido H30** de R a H: `UPDATE zomatik_np_uso SET np_id = H, updated_at = now()` sobre ESE uso
   activo (no se desactiva ni se crea otro: así lo despachado del pedido sigue siendo del uso, sin foto en R que le comería
   saldo al H21). No hay triggers sobre `zomatik_np_uso` (controlarlo igual antes de correr).
4. **Remitos del pedido H30**: los `zomatik_remitos` no anulados con `np_id = R` y `scheduled_dispatch_id` = pedido H30
   pasan a `np_id = H` (los remitos en Zomatik son de la misma NP: es solo nuestra cuenta). Los del H21 quedan en R.
5. **Controles antes del COMMIT** (`zomatik_np_saldo`):
   - R: `libre` = 108 − lo que comprometen sus usos (89 o lo despachado si es más) ≥ 0;
   - H: `libre` ≥ 0 (66 − 66 = 0 si el pedido H30 no se agrandó);
   - si alguno da negativo, ROLLBACK y se resuelve a mano.
6. **Actividad** (`activity_log`, `entity = 'zomatik_np'`): una entrada con `entity_id` = pedido H30 («La NP X se partió
   en dos hermanas: H21 108 m³ y H30 66 m³; el pedido pasa a la fila del H30») y otra con `entity_id` = pedido H21
   («La NP X queda como H21 108 m³»), con las marcas de R y H y quién lo corrió. Sin montos.

### 3. Después

1. Una sincronización de cada pedido (o esperar la pasada de 10 min): no tiene que desvincular nada ni generar NP.
   Con R y H con la fórmula de su pedido, `planificarNp` y el remito Z1 encuentran cada una por fórmula.
2. El próximo remito del H30 sale contra H (el del H21 cuenta como nuestro por ser hermana: `remitosNuestros`), y el
   del H21 contra R.
3. En «NP con saldo» aparecen las dos líneas (H21 con su libre, H30 con 0 si se usó entero).
4. D: controlar que llegue a `vaciada`.
5. Bombeo (10099003 / 10099004): queda pendiente en Zomatik hasta la fase 2 (facturación lo remite a mano).

## Si no se quiere partir

Se puede dejar R como está (sin fórmula, 174) hasta la fase 2: funciona para los dos pedidos de hoy, pero la NP no sirve
para pedidos nuevos desde «NP con saldo» ni frena la «NP nueva» de esos hormigones, y el saldo libre no se sabe por
hormigón.
