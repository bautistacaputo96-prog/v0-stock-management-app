# La materia prima de la OF descuenta la arena húmeda (23/11/2026)

> Pedido de Bautista. Queda en stand-by: la llave arranca APAGADA. Se suma a `2026-11-19-of-descuenta-materia-prima.md`.

## 1. El problema

La arena entra al stock de Zomatik con el peso del remito del proveedor (húmeda), pero la composición del artículo
descuenta arena **seca**. El stock de arena en Zomatik crece de más: el 18/11 hubo que hacer un ajuste de −174 t
"diferencia de humedad" en Canning. Nuestro sistema ya descuenta húmedo en cada despacho.

## 2. Qué se hace

En el paso "materia prima de la OF" (`descontarMpOf`), **solo en las filas de arena** de la pantalla "Composicion":

    valor a mandar = valor que precarga Zomatik × (1 + humedad)

redondeado a kg (3 decimales, en toneladas). Arenas de Zomatik (`ARENAS_ZOMATIK`, del mapa `CODIGOS_ARTICULO` de
`lib/control-ingresos/cruce.ts`, el mismo que usa el control de stock): `10000004` CCTS ARENA ESPECIAL → arena fina,
`10000001` CCTS PIEDRA 06 → arena 0/6. Cemento, piedras y aditivos: lo que precarga Zomatik, sin cambios. Los nombres
y el orden de los campos, `ordenfabricacion` y `fparam` no cambian.

### 2.1 De dónde sale la humedad (decisión)

De los despachos del remito de la OF (`zomatik_remito_despachos` → `dispatch_materials`), por arena:

    humedad = Σ wet_quantity / Σ dry_quantity − 1     (ponderada por kg secos; redondeada a 0,01 %)

- Es exactamente el factor con el que el despacho descontó NUESTRO stock: `_consumo_formula` graba
  `kg_humedo = kg_seco × (1 + humedad_pct / 100)` en `quantity`/`wet_quantity` y `kg_seco` en `dry_quantity`. Así
  Zomatik descuenta lo mismo que nosotros (en proporción).
- Se prefirió el cociente a `humidity_at_dispatch` porque es lo que efectivamente se descontó y sale ponderado solo;
  por construcción coinciden (una edición de solo m³ escala los dos pesos por igual).
- El material de nuestro lado se reconoce por el nombre (`claveMaterial`: "Arena Fina", "Arena Trituración 0/6"); el
  de Zomatik, por el código del artículo. Sin `wet_quantity` se usa `quantity`; filas sin los dos pesos > 0 no cuentan.
- Tres lecturas simples (sin joins), solo lectura.

### 2.2 Sin humedad confiable

Si para esa arena no hay humedad (sin consumos, nula, 0 —material que no corrige humedad— o más de 20 %), o la base
falla al leerla: se manda **el valor de Zomatik**, como hoy, y `of_mp_mensaje` dice "Arena sin humedad confiable en
los despachos de la OF: se mandó lo que propone Zomatik (…)". El paso igual queda `ok` y el remito sigue.

### 2.3 Lo que queda guardado

`of_mp_detalle` (jsonb, sin cambio de schema): por material `{codigo, nombre, toneladas}` con `toneladas` = lo que se
MANDÓ (como antes: el control de producción lo usa como lo que descontó Zomatik). Las filas de arena, con la llave
prendida, suman `propuesto` (lo que precargó Zomatik) y `humedad_pct` (la usada; `null` = sin humedad). En Actividad:
"CCTS ARENA ESPECIAL (10000004): 0,986 t (Zomatik 0,93 t + 6 % de humedad)" o "(sin humedad: lo de Zomatik)".

### 2.4 Protecciones

Todas las del paso MP siguen igual: se cuentan los RMI antes y después, la marca `of_mp_at` antes del POST, nunca dos
envíos (con la marca puesta solo se cuenta y ni se lee la humedad), lista cerrada y `cuerpoMpValido` (valores > 0).
La humedad se lee antes de abrir la pantalla; la corrección es una función pura (`corregirArena`).

## 3. Llave

Variable de entorno `ZOMATIK_OF_ARENA_HUMEDA=1` en Vercel (`llaveArenaHumeda()` en `z1-servidor.ts`). **Apagada por
defecto**: sin la variable (o con otro valor) no se lee nada nuevo y se manda lo de Zomatik, igual que hoy. Para
prenderla: cargar la variable en Vercel (Production) y volver a publicar. Para apagarla: sacarla y volver a publicar.

## 4. Archivos

- `lib/zomatik/z1.ts`: `ARENAS_ZOMATIK`, `HUMEDAD_MAX`, `humedadDeConsumos`, `humedadValida`, `corregirArena`,
  `msjArenaSinHumedad`; `formularioMpOf` devuelve además `camposMaterial`; `textoMateriales` muestra la corrección.
- `lib/zomatik/z1-robot.ts`: `DatosMpOf.humedadArena` (opcional; solo con la llave) → `corregirArena` antes de la marca
  y del POST.
- `lib/zomatik/z1-servidor.ts`: `llaveArenaHumeda`, `humedadArenaDeRemito`, `DependenciasZ1.arenaHumeda` (pruebas).
- `lib/__tests__/zomatik-z1.test.mjs`: 7 pruebas nuevas.

Sin cambios de base ni de la lista cerrada (`web.ts`).

## 5. A tener en cuenta al prenderla

- Solo corrige las OF que se descuenten desde ese momento (también las viejas marcadas `pendiente` para regularizar).
  Lo ya descontado no se toca.
- El ingreso de arena en Zomatik sigue siendo húmedo; si algún día se carga en seco, hay que apagar la llave.

## 6. Criterios de aceptación

1. Con la llave prendida y humedad 6 %, la arena de 0,93 t sale como 0,986; cemento y piedra, igual.
2. Sin humedad confiable: lo de Zomatik y el aviso en el mensaje.
3. Con la llave apagada: idéntico a hoy (mismos campos, mismo detalle, sin lecturas nuevas).
4. Las protecciones del paso MP siguen pasando; tests de zomatik, despacho y sesion OK; `tsc` sin errores nuevos.
