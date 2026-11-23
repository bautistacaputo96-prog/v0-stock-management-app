# La materia prima de la OF descuenta en arena lo mismo que nuestro sistema (23/11/2026)

> Pedido de Bautista. Queda en stand-by: la llave arranca APAGADA. Se suma a `2026-11-19-of-descuenta-materia-prima.md`.
> Reemplaza la primera versión de esta rama (Zomatik × (1 + humedad)), descartada en la revisión del 23/11.

## 1. El problema

La arena entra al stock de Zomatik con el peso del remito del proveedor (húmeda), pero lo que descuenta la OF sale de
la composición del artículo en Zomatik, que no es nuestra dosificación ni en seco ni en húmedo. Ejemplo (Pavimento):
Zomatik 705 kg/m³ de arena fina contra 572 seca / ~597 húmeda en nuestra fórmula; arena 0/6, 235 contra 308. El stock
de arena en Zomatik se desvía (el 18/11 hubo un ajuste de −174 t "diferencia de humedad" en Canning). Corregir la
composición × (1 + humedad) no alcanza: Bautista quiere que Zomatik descuente **exactamente** lo que descontó nuestro stock.

## 2. Qué se hace

En el paso "materia prima de la OF" (`descontarMpOf`), **solo en las filas de arena** de la pantalla "Composicion":

    valor a mandar = Σ dispatch_materials.quantity de esa arena en los despachos del remito / 1000   (toneladas, 3 decimales)

Arenas de Zomatik (`ARENAS_ZOMATIK`, del mapa `CODIGOS_ARTICULO` de `lib/control-ingresos/cruce.ts`, el que usa el
control de stock): `10000004` CCTS ARENA ESPECIAL → arena fina, `10000001` CCTS PIEDRA 06 → arena 0/6. Nuestros
materiales se reconocen por el nombre (`claveMaterial`: "Arena Fina", "Arena Trituración 0/6"). Cemento, piedras y
aditivos: lo que precarga Zomatik. Los nombres y el orden de los campos, `ordenfabricacion` y `fparam` no cambian.

### 2.1 De dónde sale (`consumoArena`, puro; `consumoArenaDeRemito`, lectura)

- Despachos del remito: `zomatik_remito_despachos` (`dispatch_id`, `m3`) de esa fila.
- `dispatch_materials.quantity` (kg): es lo que restó el despacho de nuestro stock (húmedo; `_consumo_formula` graba
  ahí `kg_humedo`, y una edición lo actualiza).
- **Despacho partido entre remitos** (16/11: un despacho repartido entre dos NP): se toma la parte de este remito,
  kg × (m³ del vínculo / `dispatches.quantity_m3`), con tope 1. El `m3` del vínculo es el mismo que usa el control de
  cambios de despachos (`cambiosDespachos`) para la parte de cada remito.
- Cuatro lecturas simples (vínculos, despachos, consumos, nombres de materiales), sin joins. Solo lectura.

### 2.2 Cuándo va lo de Zomatik (y queda anotado en `of_mp_mensaje`)

| Caso | Por qué |
| --- | --- |
| No se pudo leer el consumo (error de base, remito sin vínculos, un despacho que ya no está o sin m³) | no se sabe cuánto fue |
| Nuestros despachos no descontaron esa arena (la fórmula no la lleva) pero Zomatik la propone | no se puede mandar 0: Zomatik y `cuerpoMpValido` piden > 0 |
| Lo nuestro está fuera de la mitad al doble de lo de Zomatik | red de seguridad contra un error de unidades o un despacho mal vinculado |

El mensaje es "Arena: <nota> · <nota>. En esas va lo que propone Zomatik.". También se anota (sin cambiar nada) la arena
que nuestro sistema descontó y la composición de Zomatik no trae: no se puede agregar una fila a la pantalla. En
todos los casos el paso queda `ok` y el remito sigue.

### 2.3 Lo que queda guardado

`of_mp_detalle` (jsonb, sin cambio de schema): por material `{codigo, nombre, toneladas}`, con `toneladas` = lo que se
MANDÓ (como antes: el control de producción lo lee como lo que descontó Zomatik). Con la llave prendida, las filas de
arena suman `propuesto` (lo que precargó Zomatik) y `fuente`: `"sistema"` o `"zomatik"`. En Actividad: "CCTS ARENA
ESPECIAL (10000004): 23,88 t (del sistema; Zomatik proponía 28,2 t)" o "(lo de Zomatik)".

### 2.4 Protecciones

Las del paso MP siguen igual: se cuentan los RMI antes y después, la marca `of_mp_at` va antes del POST, nunca hay dos
envíos (con la marca puesta solo se cuenta y no se lee el consumo), lista cerrada y `cuerpoMpValido` (valores > 0).
El consumo se lee antes de abrir la pantalla; la corrección es una función pura (`arenaDelSistema`).

## 3. Llave

Variable de entorno `ZOMATIK_OF_ARENA_SISTEMA=1` en Vercel (`llaveArenaSistema()` en `z1-servidor.ts`). **Apagada
por defecto**: sin la variable (o con otro valor) no se lee nada nuevo y se manda lo de Zomatik, igual que hoy. Para
prenderla: cargar la variable en Vercel (Production) y volver a publicar. Para apagarla: sacarla y volver a publicar.

## 4. Archivos

- `lib/zomatik/z1.ts`: `ARENAS_ZOMATIK`, `ConsumoArena`, `ARENA_COCIENTE_MIN/MAX`, `consumoArena`, `arenaDelSistema`,
  `msjArenaZomatik`; `formularioMpOf` devuelve además `camposMaterial`; `textoMateriales` muestra la fuente.
- `lib/zomatik/z1-robot.ts`: `DatosMpOf.arenaSistema` (opcional; solo con la llave; null = no se pudo leer) →
  `arenaDelSistema` antes de la marca y del POST.
- `lib/zomatik/z1-servidor.ts`: `llaveArenaSistema`, `consumoArenaDeRemito`, `DependenciasZ1.arenaSistema` (pruebas).
- `lib/__tests__/zomatik-z1.test.mjs`: 7 pruebas nuevas.

Sin cambios de base ni de la lista cerrada (`web.ts`).

## 5. A tener en cuenta al prenderla

- Solo corrige las OF que se descuenten desde ese momento (también las viejas marcadas `pendiente` para regularizar,
  con los consumos que tengan sus despachos hoy). Lo ya descontado no se toca.
- El control de producción compara lo de Zomatik con nuestro consumo: en arena, la diferencia de las OF nuevas
  debería ir a ~0.

## 6. Criterios de aceptación

1. Pavimento, 40 m³: Zomatik propone 28,2 t de arena fina, nuestro stock descontó 23,88 t → se manda 23,880.
2. Un despacho partido entre remitos cuenta solo su parte.
3. Sin consumo, sin esa arena en nuestra fórmula, fuera de rango o con error de base: lo de Zomatik y la nota.
4. Con la llave apagada: idéntico a hoy (mismos campos, mismo detalle, sin lecturas nuevas).
5. Las protecciones del paso MP siguen pasando; tests de zomatik, despacho y sesion OK; `tsc` sin errores nuevos.
