# Saldo del cliente en Zomatik: traerlo entero, usarlo antes de hacer NP nueva y usar el renglón de la otra planta (04/12/2026)

Estado: **propuesta, falta el OK del dueño** (preguntas en la sección 13). Rama `feat/saldo-cliente`, desde
`feat/np-varios-articulos` (56cc8c9, sin publicar: hermanas, freno B, migración `202612031200_np_descarte_saldo.sql`).
Se publica **después** de esa rama. Va como sección siguiente libre de `docs/migracion-loop/zomatik.md` (texto en la
sección 14).

Fases:
- **Fase 1** (esta rama, sin migración): ver el saldo del cliente, traer las que sirven, usar **todas** las del mismo
  artículo y planta antes de la NP nueva.
- **Fase E** (otra rama, con migración, después de `feat/bombeo-np`): hormigones **equivalentes** entre plantas
  (CAN ↔ HUD): el renglón de la otra planta cuenta como saldo y Z1 lo remite.
- **Fase 1b** (otra rama, migración chica): NP con remitos previos.
- **Fase 2** (otra rama): despacho atrasado colgado de un pedido.

---

## 0. El caso (03/12) y qué hay hoy

Cliente A, todo H30-620-10 C. Ayer salieron **24 m³ desde Hudson**. Saldo del cliente en Zomatik («PEND ENT DET»):

| NP | Fecha | Pendiente | ¿En el sistema? |
|---|---|---|---|
| X1 | abril | 15 m³ H30-620-10 C (HUD) | No |
| X2 | agosto | 2 m³ H30-620-10 C (CAN) | No |
| Y | noviembre | 1 m³ H30-620-10 C (HUD) | Sí (traída) |
| Z | — | solo bombeo: 88 m³ bombeados + 1 bomba | No |

Quien programó vio solo la Y (1 m³). Con la fase 1: X1 15 + Y 1 = 16 y NP nueva por **8**. Con la fase E (X2 equivalente):
X1 15 + Y 1 + X2 2 = 18 y NP nueva por **6**.

Relevado en el código:

| Pieza | Dónde | Qué hace hoy |
|---|---|---|
| Traer por número | `traerNp` (`np-traer-servidor.ts`), `leerNpParaTraer` (`np-robot.ts`) | Una NP por vez. Controla cliente, artículo (de una fórmula **de la planta**), depósito = planta, R/X, autorización, **remitos (`con_remitos` = no se trae)**. `m3` = cantidad del renglón. Sin montos |
| Pendientes de Zomatik | `zomatik_np_pendientes` (copia nocturna), `np-pendientes-servidor.ts`, `np-aviso-saldo.tsx` | Por razón social. Sin artículo ni m³. «Usar esta NP» = traer por número |
| Fila de la NP | `zomatik_np` | El artículo **sale de la fórmula** (`formula_id` → `formulas.zomatik_articulo_codigo`). No hay columna de artículo |
| Elección del pedido | `zomatik_np_pedido` (`tipo`, **un** `np_id`) | «Usar NP con saldo» = **una** NP |
| Plan de NP | `planificarNp` (np.ts 948) | (a) crece lo que ya usa; (b) **la** NP con saldo elegida; (c) el resto en NP nueva/adicional |
| Remito Z1 | `planificarRemitos` (z1.ts 121) | **Ya** reparte los despachos entre todas las NP del pedido, en el orden de sus usos, y parte un camión entre NP. Frena por R/X, fórmula o planta distinta |
| Artículo de la OF y del remito | `datos()` (z1-servidor 483) | El de la **fórmula** del remito |
| OF › «Composicion» | `descontarMpOf` (z1-robot 412) | Manda las filas de MP que precarga Zomatik (la composición del artículo); con la llave de la arena, las filas de arena van con lo que descontó nuestro stock (`arenaDelSistema`) |
| Remito ajeno en la NP | `remitoAManoEnNp` (z1-robot 610) | Cualquier remito que no hizo el sistema → "revisar" |
| Freno B | `frenoPorSaldo` (np-servidor 1100) | Frena «NP nueva» si hay saldo del mismo hormigón. Con «Usar esta NP» usa **una** y el resto va en adicional aunque haya otra (3.8 de la spec del 03/12: "conocido") |
| Despacho atrasado | `entrega-dialog.tsx` / `armarPayloadDespacho` | Despacho de un pedido: **solo la hora** se corrige, el día es hoy. «Carga despacho manual» (`add-dispatch-dialog.tsx`) deja elegir la fecha pero **sin pedido**: Z1 hace solo la OF (26.9), el remito va a mano |
| `registrar_despacho` (SQL) | migraciones | Acepta `dispatch_date` pasado junto con `scheduled_dispatch_id` |

**Conclusión:** el remito ya reparte entre varias NP. Faltan: **ver** el saldo entero (con artículo y m³), **traer** las
que sirven de una vez, que el plan **use todas**, y (fase E) que un renglón de la otra planta del mismo hormigón cuente.

## 1. Objetivo

Que quien programa vea todo lo pendiente del cliente en Zomatik y que el pedido use primero el saldo de **todas** las NP
que sirven (mismo hormigón o su equivalente de la otra planta, mismo R/X), y haga NP nueva solo por el resto, sin
desparejar el stock de Zomatik.

## 2. Decisiones

### 2.1 Fase 1

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| S1 | **El saldo del cliente se lee del reporte «PEND ENT DET»** (`reporte_pendientesentregadetallado.php`, POST con `idcliente`): una lectura, sesión del servidor, solo lectura, turno del robot. Ruta exacta + cuerpo controlado en la lista cerrada, como el reporte de producción | Trae todas las NP con renglones y pendientes en una lectura. La copia nocturna no tiene artículo ni m³ | Abrir cada NP (3–4 requests por NP: no entra en 50 s con más de 3); ampliar la copia nocturna (dato de ayer) |
| S2 | **El reporte solo muestra.** Para usar una NP se trae como hoy (`traerNp` por número, con todos sus controles). «Usar todo el saldo» trae de a una las que sirven (una llamada por NP) | Los controles (autorización, depósito, R/X, remitos, hermanas, carrera por marca) ya están en `traerNp`. El reporte no dice depósito ni autorización | Registrar desde el reporte (saltea controles) |
| S3 | **Una NP sirve** (fase 1) si: tiene renglón del **mismo artículo** que la fórmula del pedido (fórmula de la planta del pedido), pendiente > 0, sin entregas previas, y si el pedido tiene R/X, mismo comprobante (R ↔ NP, X ↔ NP2) | Es lo que `traerNp` acepta hoy y lo que Z1 sabe remitir | — (el equivalente de la otra planta es la fase E) |
| S4 | **El plan usa todas las NP con saldo que sirven**, no solo la elegida: con elección «saldo», primero la elegida, después las demás del cliente (mismo artículo, planta y R/X, sin descartar), **de la más vieja a la más nueva**; recién después NP nueva/adicional. Lo calcula el servidor en cada sincronización (también la pasada) | Sin guardar una lista: sin migración, la pasada hace lo mismo que la pantalla y nunca genera NP nueva habiendo saldo. Es la regla del freno B llevada al resto del pedido | Columna `np_ids uuid[]` en `zomatik_np_pedido` (otra fuente de verdad que se desincroniza con los usos); repartir en la pantalla (la pasada no lo sabe) |
| S5 | **«No usar esta»** pide motivo y va al **descarte** que ya existe (`descarte_motivo` / `descarte_np_ids`). Sin esa migración, el botón no aparece | Misma regla que «No sirve» del freno B | Columna nueva; sacar sin motivo |
| S6 | **Orden:** la elegida primero (la que tocó quien programa, o la más vieja con «Usar todo»), el resto por fecha. Z1 remite en el orden de los usos (= orden de reserva) | Es la regla que ya usa Z1 | Ordenar a mano cada NP |
| S7 | **NP con entregas previas**: fase 1 **no** las usa (se ven como «Tiene remitos de antes»). Fase 1b (sección 9) | `traerNp` las rechaza y Z1 frena cualquier remito ajeno: usarlas pide guardar qué remitos son previos | Tolerar remitos ajenos por fecha (un remito a mano de hoy pasaría como previo: doble remito) |
| S8 | **NP solo de bombeo** (Z): se muestra, no se trae ni se usa | No es hormigón. El remito del bombeo de traídas es la fase 2 de la spec del 03/12 | Traerla como fila sin fórmula |
| S9 | **Precio:** solo con `precios_np.editar`, solo si el reporte trae precio unitario (se confirma en la captura). **No se guarda** ni va a Actividad. Si no lo trae: «Precio: en Zomatik»; el precio por NP se suma después con `conPrecio` de `leerNpParaTraer` (lo agrega `feat/np-aridos`) | No tocar `np-robot.ts` (lo tocan `feat/bombeo-np` y `feat/np-aridos`) | Abrir cada NP solo por el precio; guardar precios de traídas |
| S10 | **Despacho atrasado:** fase 2 aparte. Fase 1 sí deja programar el pedido con fecha de ayer usando el saldo | Toca `add-dispatch-dialog.tsx` (lo toca `feat/np-aridos`), el estado del camión y la cola de carga | Meterlo acá |

### 2.2 Fase E — Hormigón equivalente de la otra planta

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| E1 | **Equivalencia explícita y editable**: tabla nueva `zomatik_articulo_grupo (codigo, grupo)`: dos artículos con el mismo `grupo` son el mismo hormigón en plantas distintas. La pantalla **sugiere** pares por nombre (mismo nombre sin el sufijo «(CAN)»/«(HUD)», normalizado) y alguien los **confirma** en «Vínculos con Zomatik». Solo cuenta lo confirmado | El nombre alcanza para sugerir, no para decidir: si un vendedor escribe distinto, o dos recetas comparten nombre y no son la misma, un par automático remite el hormigón que no es. Grupo (y no pares) sirve si mañana hay una tercera planta | Solo por nombre (una errata empareja mal y nadie lo ve); columna en `zomatik_articulos` (la pisa la copia nocturna); pares (no escala a 3 plantas y obliga a controlar ciclos) |
| E2 | **La fila sabe su renglón**: columna nueva `zomatik_np.articulo_codigo` = el artículo del renglón de la NP **cuando es distinto** del de la fórmula (equivalente). NULL = el de la fórmula (todas las filas de hoy) | Hoy el artículo sale de la fórmula. Con el equivalente, la fila tiene la fórmula de **esta** planta (Z1 compara por fórmula y planta) y el renglón de la otra | Poner en la fila la fórmula de la otra planta (Z1 frena por planta; la OF saldría con la receta de la otra planta) |
| E3 | **OF y remito con el artículo del renglón de la NP** (el CAN), en el **depósito de Hudson** | La OF fabrica el artículo en el depósito y el remito descuenta ese artículo de ese depósito: así el stock del producto en Zomatik queda parejo (CAN +X −X en Hudson). OF del HUD + remito del CAN deja HUD +X y CAN −X | OF del HUD y remito del CAN (stock desparejo, el que señaló el coordinador); pedir al vendedor que cambie el renglón (no escala) |
| E4 | **La materia prima de esa OF es la del sistema** (lo que descontó nuestro stock de Hudson en esos despachos), **todas las filas**, no solo la arena: la «Composicion» que precarga Zomatik es la receta del CAN. Cada fila de la pantalla va con lo consumido de ese artículo de MP; fila sin consumo → 0; un material consumido sin fila en la pantalla → **"revisar" sin mandar** (no se puede agregar filas a ciegas). Generaliza `consumoArena`/`arenaDelSistema` y va aunque la llave de la arena esté apagada | Con la receta del CAN descontada en el depósito de Hudson, el stock de MP de Hudson queda mal (y si el CAN usa un árido que Hudson no tiene, queda negativo en Zomatik). Lo consumido de verdad ya está en el sistema | Dejar la composición de Zomatik (stock MP de Hudson mal por la diferencia de recetas); OF del HUD (E3) |
| E5 | **Primero el mismo artículo, después el equivalente** (cada grupo por fecha). En el caso: X1, Y, X2 | Cada remito con equivalente es un remito "especial" (E4): se usa solo cuando hace falta | Solo por fecha (gastaría la X2 aunque alcance con las HUD) |
| E6 | **Antes de prender, una prueba real en Zomatik** (con Bautista, como la del 22/10): OF del artículo CAN en el depósito de Hudson, «Composicion» con las filas cambiadas, y remito desde el depósito de Hudson contra una NP cuyo depósito es Canning. Si Zomatik no deja alguno de los tres pasos, la fase E no va | El robot nunca hizo nada de eso; `evaluarNpTraida` hoy exige depósito de la NP = planta | Prenderlo sin probar |
| E7 | **Llave propia** `zomatik_np_config.equivalentes_activo` por planta (apagada) | Como `fibra_activo` y `remitir_activo`: se prende de a una planta después de E6 | Usar la de la NP |

## 3. Fase 1 — alcance

### 3.1 Antes de programar: la captura del reporte (obligatoria)

Bautista (o quien tenga sesión) guarda **una** página real de «PEND ENT DET» de un cliente con varias NP (una con
bombeo) y el formulario vacío. Se anonimiza (razón social, CUIT, precios → valores inventados) y va a
`lib/__fixtures__/zomatik-saldo-cliente/`. **Repo público:** nada real en los fixtures. Con eso se fija:
- el cuerpo exacto del POST (`enviado=1`, `idcliente`, ¿fechas?, ¿sucursal?), y si pagina;
- la forma: cada fila **«NP 0001-…, Fecha: …» es el encabezado** y las filas de artículo que **siguen** son suyas, hasta
  el próximo encabezado. Columnas por renglón: código, descripción, cantidad, entregados, diferencia (pendiente);
- si trae precio unitario y si distingue NP de NP2;
- si muestra NP de otras sucursales (vale solo la serie de REBUCRET, `esSerieRebucret`).

### 3.2 Leer el saldo del cliente (servidor)

- `lib/zomatik/web.ts`: `REPORTE_PEND_DET` y `cuerpoPendDetValido(cuerpo)` (regex exacta con `idcliente=<entero>`, como
  `cuerpoReporteProduccionValido`); `rutaPermitida` acepta la ruta exacta (GET y el POST de la captura). `cliente.ts`: el
  control del cuerpo, igual que el del reporte de producción. Sin export.
- `lib/zomatik/saldo-cliente.ts` (nuevo, **puro**):
  - `parsearPendDet(html)` → `{ nps: { numero, comprobante: "15"|"16"|null, fecha, renglones: { codigo, nombre, cantidad,
    entregado, pendiente, precio: number|null }[] }[] }`, o tira `formato` (renglón antes del primer encabezado,
    encabezado sin renglones, números ilegibles, paginado).
  - `clasificarSaldo({ nps, formulas, articulosServicio, grupos, pedido: { plantId, formulaId, remito }, enSistema })` →
    cada NP con `estado`: `sirve` · `en_sistema` (se muestra lo libre del sistema) · `equivalente` (fase E: solo con
    `grupos` y la llave; en fase 1 nunca) · `otro_hormigon` · `otra_planta` · `solo_bombeo` (renglones de servicio:
    `zomatik_articulos.linea` Servicios o los códigos de bombeo de `zomatik_np_config`) · `con_remitos` (entregado > 0)
    · `otro_remito` · `sin_pendiente`; con `pendiente` del renglón que sirve y `texto`.
  - Orden: `sirve` / `en_sistema` usables por fecha, después `equivalente` por fecha, después el resto.
- `lib/zomatik/saldo-cliente-servidor.ts` (nuevo): `saldoDelCliente({ clientId, plantId?, formulaId?, remito?, usuario,
  conPrecio })`: cliente vinculado → llave de alguna planta → turno del robot (patrón `traerNp`: 15 s, latido,
  `conPresupuesto`, `conLimite`, soltar en `finally`) → `navegadorLectura()` → sucursal 18 → POST → `parsearPendDet` →
  serie REBUCRET → cruce con `zomatik_np` por número (hermanas: `en_sistema` con su libre de `npsConSaldo`) →
  `clasificarSaldo`. Sin `conPrecio`, borra `precio`. No escribe en la base, salvo Actividad si falla el formato (paso y
  largo; nunca el HTML).
- `app/api/zomatik/np/saldo-cliente/route.ts` (nuevo, patrón `np/traer/route.ts`): `POST { client_id, plant_id?,
  formula_id?, remito? }`, permiso `programacion.cargar`; `conPrecio = puedeCon(u, "precios_np", "editar")`. 200 / 422 /
  503 / 409. `maxDuration = 60`.

### 3.3 Usar todas las que sirven (servidor)

- `lib/zomatik/np.ts`:
  - `PedidoNp.saldo_np` → `saldo_nps: { id; libre }[]` (en orden). `planificarNp` (b) recorre la lista tomando
    `min(falta, libre)` → `plan.usar`. Con una, idéntico a hoy.
  - `npsParaUsar({ saldos, elegida, descartadas, remito, formulaId, yaUsadas })` (pura, la usan pantalla y servidor):
    saca `formula_fija`, `devolver`/`cerrada`, libre ≤ 0,001, descartadas, ya usadas y otro comprobante; orden: elegida,
    después por `fecha_zomatik || fecha` y número (en fase E: mismo artículo antes que equivalente, E5).
- `lib/zomatik/np-servidor.ts`, `sincronizarPedido`, con `el.tipo === "saldo"`: `saldo_nps` = la elegida (si
  `validarSaldo` da ok y no está en los usos) + `npsParaUsar` sobre `npsConSaldo({ clientId, formulaId, plantId })`,
  cada una revalidada con `npUsable`. Descartadas = `descarteGuardado`. R/X = `remito_tipo_para` del pedido. El bucle de
  `plan.usar` ya hace reserva, fórmula (D4), fecha de la traída y Actividad; se suma una entrada de resumen si se usó más
  de una: «El pedido usa el saldo de 2 NP: X1 15 m³ · Y 1 m³. Resto en NP nueva: 8 m³.». `saldo_proyecto` sigue mirando
  solo la elegida. El guardado del descarte se separa de `frenoPorSaldo` (`guardarDescarte`) para que corra también con
  «saldo».
- `app/api/zomatik/np/route.ts`, `lib/zomatik/np-cliente.ts`: `descarte_saldo` también con elección «saldo»;
  `cargarSaldoCliente()`.

### 3.4 Pantalla

`components/zomatik/np-bloque.tsx`, opción «Traer NP de Zomatik»: debajo de «N.º de NP … Buscar», botón **«Ver todo el
saldo del cliente»** (con cliente; sin fórmula solo muestra). Abre el panel (nuevo `components/zomatik/np-saldo-cliente.tsx`,
patrón `np-aviso-saldo.tsx`, renglones de ancho fijo):

```
Saldo en Zomatik de Cliente A                                   leído 10:42
✔ NP X1 · 12/04 · H30-620-10 C (HUD) · 15 m³ pendientes          [$ … /m³]
✔ NP Y  · 18/11 · H30-620-10 C (HUD) · 1 m³ libre (ya en el sistema)
– NP X2 · 20/08 · H30-620-10 C (CAN) · 2 m³ · Es de Canning: no sirve para Hudson.
– NP Z  · Solo bombeo (88 m³ bombeados, 1 bomba): no es hormigón.
[Usar todo el saldo (16 m³)]
Toma 16 m³ de 2 NP y 8 m³ van en una NP nueva.
```

- `✔` = sirve, con «No usar esta» (motivo; sin la migración del descarte no aparece). Precio solo con permiso.
- «Usar todo el saldo»: trae **de a una** las `sirve` que no están en el sistema (`traerNpDeZomatik` con número, fórmula
  y planta del pedido; «Trayendo NP X1 (1 de 1)…»). Si una falla, su línea muestra el error y sigue. Al terminar:
  `onCambio({ tipo: "saldo", np_id: <la más vieja> })` y recarga la lista con saldo. Sin R/X en el pedido, el de la
  primera.
- Tocar una línea `✔` = «Usar esta primero».
- La línea de abajo de la lista con saldo cuenta **todas** (`npsParaUsar`): «Toma 16 m³ de 2 NP (X1 15, Y 1) y 8 m³ van
  en una NP nueva.» / «Alcanza con el saldo: no se hace NP nueva.». Con una sola NP, el texto de hoy.
- `np-aviso-saldo.tsx`: link «Ver todo el saldo en Zomatik» que abre el panel. «Usar esta NP» queda igual (el servidor
  suma las demás).

### 3.5 Fuera de alcance (fase 1)

Equivalentes (fase E); NP con remitos previos (1b); despacho atrasado (2); bombeo de traídas; guardar precios; saldo de
otro cliente (fideicomiso vs. obra).

## 4. Fase E — alcance (otra rama, después de publicar `feat/bombeo-np` y la fase 1)

1. **Prueba real E6** con Bautista. Sin eso no se programa.
2. **Vínculos con Zomatik** (`lib/zomatik/vinculos.ts`, `vincular-servidor.ts` y su pantalla): sección «Hormigones
   iguales en otra planta». Lista los pares sugeridos (`sugerirEquivalentes(articulos, formulas)`, pura: nombre sin
   «(CAN)»/«(HUD)» al final, sin espacios dobles ni mayúsculas, y cada uno vinculado a fórmulas de plantas distintas) con
   «Son el mismo» / «No son iguales», y un alta a mano (dos artículos). Permiso: el de vincular (gerencial). Actividad
   «Hormigones equivalentes: A = B». Deshacer: «Separar» (si ninguna fila viva usa el equivalente).
3. **Traer** (`np-traer-servidor.ts`, `np.ts`): `candidatasDeNp` acepta también renglones cuyo artículo es del mismo
   grupo que una fórmula de la planta; la fila se registra con la fórmula de **esta** planta y `articulo_codigo` = el
   del renglón. `evaluarNpTraida` recibe `equivalentes: number[]`: el renglón equivalente cuenta como "del artículo"; el
   control de depósito acepta el depósito de la otra planta **solo** para un renglón equivalente con la llave E7
   prendida. Hermanas: la marca lleva el código del renglón (D3 de la spec del 03/12), así H30 HUD y H30 CAN de la misma
   NP son dos filas distintas.
4. **Usar** (`np-servidor.ts`): `articuloDe` compara por **grupo** (`npUsable`, `npsConSaldo`, freno B, `tomarFormula`).
   `tomarFormula` puede pasar la fila a la fórmula de la otra planta del mismo grupo (y su `plant_id`) si nadie más la
   usa ni tiene remitos; así X2 sirve también para un pedido de Canning. `npsParaUsar` con E5.
5. **Z1** (`z1-servidor.ts`): `datos()` usa `np.articulo_codigo ?? formula.zomatik_articulo_codigo` para la OF
   (`codigo_sistema`) y el remito. Con `articulo_codigo` presente, la «Composicion» va con **la MP del sistema** (E4):
   `consumoMp` (generaliza `consumoArena`: por despacho del remito, `dispatch_materials` → artículo de MP por el vínculo
   material ↔ artículo; usa `materials.zomatik_articulo_codigo` si ya está publicada `feat/np-aridos`, si no
   `CODIGOS_ARTICULO`) y `mpDelSistema` en `z1-robot.ts` (generaliza `arenaDelSistema`). Material sin vínculo o sin fila
   → "revisar" sin mandar, con el texto de E4. Como hoy, si la MP queda en "revisar" el remito del cliente sale igual y
   va el mail de la MP.
6. **Ajuste al finalizar** (`ajuste-servidor.ts`): el artículo del renglón para `leerNpParaAjuste` es el de la fila
   (`articulo_codigo ?? fórmula`). Sin otro cambio.

### 4.1 Base de datos (fase E)

`supabase/migrations/AAAAMMDDHHMM_articulos_equivalentes.sql` (SIN APLICAR; correr con el OK del dueño):

```sql
-- Hormigones equivalentes entre plantas (spec docs/specs/2026-12-04-saldo-cliente.md, fase E). Se puede correr dos veces.
-- Datos ya cargados: la tabla nace vacía (nada es equivalente hasta que alguien lo confirme); zomatik_np.articulo_codigo
-- queda NULL en todas las filas (= el artículo de la fórmula, como hoy); la llave nace apagada.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;
CREATE TABLE IF NOT EXISTS public.zomatik_articulo_grupo (
  codigo      integer PRIMARY KEY,          -- artículo de Zomatik (zomatik_articulos.codigo)
  grupo       uuid NOT NULL,                -- mismo grupo = mismo hormigón en otra planta
  creado_por  text NOT NULL,
  creado_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zomatik_articulo_grupo_grupo_idx ON public.zomatik_articulo_grupo (grupo);
COMMENT ON TABLE public.zomatik_articulo_grupo IS 'Hormigones equivalentes entre plantas (CAN = HUD), confirmados por una persona. Solo el servidor.';
REVOKE ALL ON TABLE public.zomatik_articulo_grupo FROM anon, authenticated;
GRANT ALL ON TABLE public.zomatik_articulo_grupo TO service_role;
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS articulo_codigo integer;
COMMENT ON COLUMN public.zomatik_np.articulo_codigo IS 'Artículo del renglón de la NP cuando es el equivalente de otra planta. NULL = el de la fórmula.';
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS equivalentes_activo boolean NOT NULL DEFAULT false;
COMMIT;
RESET lock_timeout;
RESET statement_timeout;
```

Sin la migración, todo como la fase 1 (`faltaMigracion` suma `articulo_codigo` y `zomatik_articulo_grupo`).

### 4.2 Riesgos de la fase E

- **Stock de MP en Zomatik:** si E4 no puede mandar la MP (material sin vínculo o sin fila), la OF queda con la MP sin
  descontar y "revisar" + mail (hoy pasa igual con cualquier OF que no pasa «Composicion»). Lo que nunca pasa: mandar la
  receta del CAN en Hudson.
- **Costo en Zomatik:** el m³ sale como artículo CAN con la MP de Hudson. El costo por artículo en Zomatik mezcla plantas
  por esos m³ (pocos). Se acepta: el costo real del sistema sigue por planta.
- **Un par mal confirmado** remite un hormigón por otro: por eso E1 exige confirmar, con Actividad y «Separar».
- **Choques:** `z1-robot.ts` / `z1-servidor.ts` / `ajuste-servidor.ts` con `feat/bombeo-np` (por eso va después);
  `np-traer-servidor.ts` / `np.ts` con `feat/np-aridos`; los vínculos de MP con `feat/np-aridos` (si se publica antes,
  E4 usa su columna).

## 5. Archivos (fase 1)

| Archivo | Qué |
|---|---|
| `lib/__fixtures__/zomatik-saldo-cliente/` | **Nuevo**: captura anonimizada (3.1) |
| `lib/zomatik/web.ts`, `lib/zomatik/cliente.ts` | Ruta exacta del reporte y control del cuerpo (patrón `REPORTE_PRODUCCION`) |
| `lib/zomatik/saldo-cliente.ts` | **Nuevo**, puro: `parsearPendDet`, `clasificarSaldo`, `MSJ_SALDO` |
| `lib/zomatik/saldo-cliente-servidor.ts` | **Nuevo**: `saldoDelCliente` (patrón `traerNp`) |
| `app/api/zomatik/np/saldo-cliente/route.ts` | **Nuevo** (patrón `np/traer/route.ts`) |
| `lib/zomatik/np.ts` | `saldo_nps` en `PedidoNp` / `planificarNp`; `npsParaUsar` |
| `lib/zomatik/np-servidor.ts` | `sincronizarPedido` (lista, resumen); `guardarDescarte` |
| `lib/zomatik/np-cliente.ts`, `app/api/zomatik/np/route.ts` | `cargarSaldoCliente()`; descarte con «saldo» |
| `components/zomatik/np-saldo-cliente.tsx` | **Nuevo**: el panel |
| `components/zomatik/np-bloque.tsx`, `components/zomatik/np-aviso-saldo.tsx` | Botón, panel, línea «Toma … de N NP»; link |
| `lib/__tests__/zomatik-saldo-cliente.test.mjs` (nuevo), `zomatik-np.test.mjs`, `zomatik-np-servidor.test.mjs` | Sección 11. Script `test:zomatik-saldo-cliente` |

**No se toca en fase 1:** `np-robot.ts`, `z1*`, `ajuste*`, `edicion-servidor.ts`, `dispatch-scheduling.tsx`,
`add-dispatch-dialog.tsx`, `entrega-dialog.tsx`, migraciones. Sin dependencias nuevas.

## 6. Base de datos (fase 1)

**Sin migración.** Usa la de `feat/np-varios-articulos` (`descarte_*`) para «No usar esta»; sin ella el botón no
aparece y lo demás anda.
- Lee `zomatik_np`, `zomatik_np_uso`, `zomatik_np_pedido`, `formulas`, `zomatik_articulos`, `zomatik_np_config`,
  `clients`. Escribe lo mismo que hoy al traer y sincronizar.
- Planta: `plant_id` uuid de `plants`; la planta de un artículo, por `formulas.plant_id` de sus fórmulas vinculadas.
- **Datos ya cargados:** nada cambia en la base. Cambia el **comportamiento** de pedidos activos con «Usar NP con saldo»:
  si se agrandan (o la pasada ve que les falta), toman primero el saldo de las otras NP del cliente que sirven, antes de
  la NP adicional. Las adicionales ya generadas no cambian.

## 7. Textos (`MSJ_SALDO`; sin montos salvo el precio con permiso)

| Clave | Texto |
|---|---|
| boton | Ver todo el saldo del cliente |
| buscando | Buscando en Zomatik… |
| titulo | Saldo en Zomatik de {cliente} |
| vacio | El cliente no tiene NP pendientes en Zomatik. |
| sirve | {pendiente} m³ pendientes |
| en_sistema | {libre} m³ libres (ya en el sistema) |
| equivalente (fase E) | {pendiente} m³ de {planta}: es el mismo hormigón, sale de {planta del pedido}. |
| otro_hormigon | Es de otro hormigón: {artículo}. |
| otra_planta | Es de {planta}: no sirve para {planta del pedido}. |
| solo_bombeo | Solo bombeo ({m3} m³ bombeados, {n} bomba): no es hormigón. |
| con_remitos | Tiene remitos de antes: por ahora se usa a mano. |
| otro_remito | Es NP2 (remito X) y el pedido es R. (y al revés) |
| usar_todo | Usar todo el saldo ({m3} m³) |
| trayendo | Trayendo {numero} ({i} de {n})… |
| alcanza | Alcanza con el saldo: no se hace NP nueva. |
| resto | Toma {m3} m³ de {n} NP ({lista}) y {resto} m³ van en una NP nueva. |
| no_usar | No usar esta · Motivo: por qué no se usa esta NP |
| sin_formula | Elegí la fórmula del pedido para usar el saldo. |
| precio | $ {precio} /m³ (sin IVA) · sin precio: «Precio: en Zomatik» |
| no_se_entiende | Zomatik mostró el saldo de una forma que no se entiende. Avisale a Bautista. |
| mp_equivalente (fase E) | La OF es de {artículo} en {planta}: la materia prima va con lo que descontó el sistema. Falta vincular {material}: no se mandó. |
| vinculos (fase E) | Hormigones iguales en otra planta · Son el mismo · No son iguales · Separar |

Los errores de `traerNp` se muestran tal cual en la línea de cada NP.

## 8. Casos

| Caso | Fase 1 | Fase E |
|---|---|---|
| Sección 0: H30 Hudson 24 m³, R | Usa X1 15, Y 1; NP nueva 8. X2 «Es de Canning», Z «Solo bombeo» | Usa X1 15, Y 1, X2 2; NP nueva 6. Remito de X2: OF del H30 (CAN) en Hudson con MP del sistema, remito del renglón CAN |
| Pedido de 10 m³ | Usa X1 10; Y queda con 1 | Igual (E5: no toca X2) |
| Quien programa toca Y primero | Y 1, X1 15, NP nueva 8 | Y, X1, X2; NP nueva 6 |
| «No usar esta» en X1 | Y 1; NP nueva 23 | Y 1, X2 2; NP nueva 21 |
| X1 es NP2 y el pedido R | X1 «Es NP2…»; Y 1; NP nueva 23 | Igual con X2 |
| Pedido de Canning del cliente | X2 ✔ 2; X1, Y «Es de Hudson» | X2 primero, después X1 y Y como equivalentes |
| Par CAN/HUD sin confirmar | — | X2 «Es de Canning» (como fase 1) |
| Material de Hudson sin vínculo | — | MP de la OF "revisar" sin mandar; remito sale; mail |
| NP con remitos previos | «Tiene remitos de antes» | Igual (1b) |
| Traer X1 falla (sin autorizar) | Su línea lo dice; Y se usa; resto NP nueva | Igual |
| Otro pedido toma saldo en el medio | Lo que falta va en NP adicional (hoy) | Igual |
| Usuario sin `precios_np` | Sin precio en pantalla ni en el JSON | Igual |
| Renglón antes del primer encabezado | `no_se_entiende` | Igual |

## 9. Fase 1b — NP con remitos previos (otra rama, migración chica)

- `zomatik_np.remitos_previos text[]` y `m3_entregado_previo numeric` (NULL en lo cargado = como hoy).
- `evaluarNpTraida`: con remitos, ok si el reporte da el pendiente del renglón; la fila va con `m3 = pendiente` y guarda
  los remitos leídos.
- Z1 `remitosNuestros` suma `remitos_previos`; `gateAjuste` ya cierra (m3 = pendiente).
- Ajuste al finalizar: con `m3_entregado_previo > 0`, "revisar" («La NP tenía remitos de antes de traerla: ajustala a
  mano.»). Va después de `feat/bombeo-np`.

## 10. Fase 2 — Despacho atrasado (otra rama, después de `feat/np-aridos`)

Hoy el camión de ayer se carga con «Carga despacho manual» (fecha de ayer, **sin pedido**): descuenta MP y Z1 hace solo
la OF; el remito va a mano. Propuesta: en ese diálogo, **«Pedido (opcional)»** (pedidos del cliente, obra, planta y
fórmula, fecha del despacho ±1 día, no cancelados) que manda `scheduled_dispatch_id`. Antes, leer `registrar_despacho`
de producción (`pg_get_functiondef`): qué hace con fecha pasada + pedido (viajes, camión "en ruta", pedido completo,
modo duro de la NP); sin `mixer_id` si marca el camión en ruta hoy; nunca a la cola de carga. Z1 sin cambios (la pasada
mira 3 días por `dispatch_date`: el remito sale con la fecha de ayer, contra las NP del pedido).

## 11. Pruebas (fase 1)

`zomatik-saldo-cliente.test.mjs`:
1. `parsearPendDet` con el fixture: cada renglón es de la NP del encabezado **anterior** (no de la siguiente); bombeo
   como renglones.
2. Renglón antes del primer encabezado, número ilegible, paginado → `formato`.
3. `clasificarSaldo` con el caso → X1 sirve 15, Y en_sistema 1, X2 otra_planta, Z solo_bombeo; orden X1, Y, X2, Z.
4. Entregado > 0 → `con_remitos`; NP2 con pedido R → `otro_remito`; otra serie → afuera.
5. `saldoDelCliente`: sin `conPrecio` no hay `precio` en ninguna parte; ocupado; sin vínculo; suelta el turno si falla.
6. `cuerpoPendDetValido`: solo el cuerpo exacto.

`zomatik-np.test.mjs`: 7. `planificarNp` con [X1 15, Y 1] y 24 → usar 15 y 1, crear 8 adicional; con una, igual que hoy.
8. `npsParaUsar`: elegida primero, por fecha; descartadas, formula_fija, devolver y R/X distinto afuera.

`zomatik-np-servidor.test.mjs`: 9. «saldo» con dos NP → dos reservas en orden, NP nueva por el resto, resumen.
10. Descarte con «saldo» guardado y respetado; sin la migración no rompe. 11. Pasada con pedido agrandado → usa la otra NP
antes de la adicional.

Pasan `test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`, `test:zomatik-edicion`, `test:zomatik-np-traer`;
`tsc` sin errores nuevos en lo tocado; `next build --webpack` (borrar `.next`).

Fase E suma: `sugerirEquivalentes` (sufijos, espacios, plantas distintas, no empareja dos de la misma planta);
`candidatasDeNp` con grupo; `evaluarNpTraida` depósito de la otra planta solo con equivalente y llave; `datos()` con
`articulo_codigo`; `mpDelSistema` (filas cambiadas, fila sin consumo en 0, material sin fila → revisar sin POST);
`planificarRemitos` sin cambios con una fila equivalente.

## 12. Criterios de aceptación (preview)

Fase 1:
1. «Ver todo el saldo del cliente» muestra las 4 NP del caso con estado y m³, en menos de 30 s.
2. «Usar todo el saldo» en un pedido H30 Hudson de 24 m³: «Toma 16 m³ de 2 NP (X1 15, Y 1) y 8 m³ van en una NP nueva.»;
   al guardar sale una sola NP nueva de 8 m³.
3. X2 y Z no se traen ni se usan.
4. Sin `precios_np`, ningún precio en pantalla ni en la respuesta (mirar la red).
5. Al finalizar, los remitos salen contra X1, Y y la NP nueva, en ese orden.
6. Un pedido con una sola NP con saldo funciona igual que antes.
7. Ningún texto, Actividad ni fixture tiene montos reales, nombres de clientes ni CUIT.

Fase E (después de E6): el mismo pedido usa X1, Y, X2 y la NP nueva es de 6 m³; en Zomatik la OF de X2 es del H30 (CAN)
en el depósito de Hudson, su «Composicion» tiene lo que descontó el sistema, y el remito saca el renglón CAN de la NP;
el stock del artículo CAN en Hudson vuelve a 0.

## 13. Riesgos y preguntas

Riesgos (fase 1):
- **Formato del reporte desconocido** hasta la captura: si Zomatik lo cambia, «no se entiende» (nunca datos a medias).
- **Montos en el reporte:** se descartan en el servidor salvo con permiso; nunca a la base ni a Actividad.
- **Cambio de comportamiento (S4):** pedidos «saldo» activos consumen otras NP del cliente antes de la adicional. Una NP
  que alguien pensaba devolver puede usarse: «No usar esta» con motivo o «Devolver el saldo».
- **Tiempo:** cada traer es una sesión del robot (~10–20 s); se muestran de a una.
- **Choques:** con `feat/np-aridos` en `np.ts` (zonas distintas); fase 1 no toca `np-robot.ts` ni Z1;
  `feat/aviso-remito-rx` no comparte archivos con la fase 1.

Preguntas para el dueño:
1. ¿Las NP viejas como X1 suelen tener **remitos parciales**? Si sí, la fase 1b es necesaria para el caso real.
2. Equivalentes: ¿«mismo nombre salvo (CAN)/(HUD)» es siempre el mismo hormigón (para sugerir), y quién confirma los
   pares (recomiendo: solo gerencial)? ¿Agendamos la prueba E6 en Zomatik?
3. El resto (8 o 6 m³) sale **a precio de lista** (con «saldo» el precio manual se borra). ¿Lista, o poder poner el
   precio de la NP vieja (con `precios_np`)?

## 14. Texto para `docs/migracion-loop/zomatik.md` (sección siguiente libre)

```markdown
## NN. Saldo del cliente en Zomatik y hormigón equivalente de la otra planta (04/12/2026) — cambia 28 y 35

Spec: `docs/specs/2026-12-04-saldo-cliente.md`. Motivo: un pedido usó 1 m³ de la única NP registrada y el cliente tenía
17 m³ más en otras NP de Zomatik que nadie veía.

- «Ver todo el saldo del cliente»: el reporte PEND ENT DET (una lectura, solo lectura, turno del robot), cada NP con sus
  renglones y lo pendiente. Precio solo con precios_np, sin guardarlo.
- «Usar todo el saldo»: trae de a una las que sirven (el traer de siempre).
- Con «Usar NP con saldo», el plan usa la elegida y después las demás NP con saldo del cliente (mismo artículo, planta y
  R/X; la más vieja primero) antes de la NP nueva. «No usar esta» con motivo (el descarte de la 35).
- Fase E: hormigones equivalentes entre plantas confirmados por una persona (`zomatik_articulo_grupo`). La fila guarda
  el artículo del renglón (`zomatik_np.articulo_codigo`); la OF y el remito van con ese artículo en el depósito de la
  planta que despacha, y la materia prima de esa OF es la que descontó el sistema. Llave `equivalentes_activo`.
- Aparte: NP con remitos previos (1b) y despacho atrasado colgado de un pedido (2).
- Descartado: guardar la lista de NP del pedido; abrir cada NP para el saldo; equivalencia solo por nombre; OF del
  artículo propio con remito del equivalente (stock desparejo).
```
