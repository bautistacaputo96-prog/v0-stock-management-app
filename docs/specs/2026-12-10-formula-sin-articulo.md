# Fórmula sin artículo de Zomatik: elegir, o programar y vincular después (10/12/2026)

Repo Rebucret. Arquitecto → obrero → revisor. Rama sugerida: `feat/formula-sin-articulo` (desde `main`).
Continúa [`2026-11-04-vincular-al-programar.md`](2026-11-04-vincular-al-programar.md): **no se hace nada nuevo en
paralelo**, se corrigen los dos huecos que dejó esa spec.

## 1. Qué pasó el 09/12 y por qué

Pedido de Hudson con «H30-612-10 C (HUD)», sin `formulas.zomatik_articulo_codigo`. En Zomatik no hay artículo «(HUD)»
para esa fórmula; Bautista decidió usar el de Canning, 10090029 «H30-612-10 C (CAN)», y se cargó por script.

Lo que ya existe (spec 04/11, en `main`):

| Pieza | Dónde | Qué hace |
| --- | --- | --- |
| Aviso en el bloque NP | `components/zomatik/np-bloque.tsx` (`avisoVinculo`) | "Falta vincular con Zomatik: … Sin eso la NP no sale." + botón Vincular |
| Cartel al Guardar | `dispatch-scheduling.tsx` `debeVincularAntes()` → `VincularCartel` | Sugerencias + buscador + "Guardar sin vincular" |
| Sugerencias de artículo | `lib/zomatik/vinculos.ts` `sugerenciasArticulo` | Misma resistencia; la otra planta va al final |
| Regla del cartel | `controlVinculoPedido` (decisión 6 del 04/11) | **Un artículo de otra planta no se puede elegir**: "Es un artículo de Hudson: desde el pedido no se vincula." |
| Vínculo | `vincular-servidor.ts` `aplicarDesdePedido` | Solo completa lo vacío; Actividad en la fórmula y en el pedido |
| Error del robot | `np-robot.ts` 395-397 (`MSJ_SIN_ARTICULO`) | NP en `error`, `proximo_intento = null`: la pasada no la vuelve a tomar |
| Aviso | `np-servidor.ts` 1588-1602 `avisarErrorZomatik` | **Un mail solo a Bautista** |
| Vínculos (gerencial) | `/zomatik`, `pantalla-vinculos.tsx`, `aplicar` | Permite cualquier artículo, también de otra planta. No reintenta la NP |
| Fórmulas | `components/formulas/panel-formula.tsx` | Muestra "Zomatik: Sin vincular", sin acción |

**Diagnóstico (probable; confirmarlo en Actividad del pedido del 09/12):** el cartel salió, la única sugerencia útil
era la de Canning y estaba bloqueada; se tocó "Guardar sin vincular". La NP quedó en `error`, el mail le llegó solo a
Bautista y en Programación el chip decía "NP con error" igual que cualquier otra falla. Si quien programó no tenía
`programacion.cargar/editar`, el cartel ni siquiera salta (`debeVincularAntes` devuelve false): solo el aviso amarillo.

Los dos huecos: (1) la regla bloquea justo la decisión que tomó el dueño; (2) "después" no existe: nadie ve la lista de
NP que esperan un vínculo, y vincular más tarde (Vínculos, script) no reintenta la NP.

## 2. Objetivo

Que al programar con una fórmula sin artículo se pueda elegir el artículo (incluido el par de la otra planta, con
confirmación), y que si nadie lo elige el pedido se guarde, la NP quede **esperando vínculo** a la vista de todos, avise
a quien puede resolverlo y salga sola cuando alguien vincule, desde cualquier lado.

## 3. Fuente de artículos

`zomatik_articulos` (copia de Zomatik con `codigo_sistema`, la llena `/api/zomatik/leer` de noche; "¿No está?
Actualizar desde Zomatik" la trae en el momento, `actualizarCopiaZomatik("articulos")`). Es la que ya usan el cartel,
Vínculos y el robot. **No se usa** `zomatik_lista_precios` (es de precios, cruzada por nombre y solo de listas
activas) ni `CODIGOS_ARTICULO` (`lib/control-ingresos/cruce.ts`, son materias primas). La rama `feat/np-aridos`
(`materials.zomatik_articulo_codigo`, `components/aridos/articulo-zomatik.tsx`) no está en `main`; de ahí se toma solo
el patrón "Sugerido: X · Usar" y el motivo obligatorio al cambiar, no código.

## 4. Decisiones

1. **Se puede elegir un artículo de la otra planta desde el pedido, con confirmación.** Cambia la decisión 6 del
   04/11 (solo para fórmulas; clientes sigue igual). Lo puede hacer quien tiene `programacion.editar` o es gerencial.
   Con solo `programacion.cargar`, el artículo de la otra planta se ve pero no se elige ("Lo elige quien corrige
   pedidos o un gerencial").
   - *Descartado: dejarlo abierto a `cargar`.* El artículo define precio de lista y composición de la OF (abajo).
   - *Descartado: crear el artículo (HUD) en Zomatik desde el sistema.* Es alta de artículo con composición; fuera.
2. **Qué implica usar el artículo de otra planta** (va en la confirmación y en la Actividad):
   - la NP sale con ese artículo y su **precio de lista** (`precio-servidor.ts` lee el artículo de la fórmula);
   - la **OF** (Z1) descuenta la **composición de ese artículo** (spec 19/11). Si las dosificaciones o materiales de
     Canning y Hudson difieren, el stock de MP de Hudson en Zomatik queda corrido. Lo tiene que saber quien elige.
   - el vínculo queda **en la fórmula**: los pedidos siguientes salen con el mismo artículo.
3. **"Esperando vínculo" no es un estado nuevo de la base.** Es la NP en `error` cuyo mensaje cumple
   `esFaltaDeVinculo()` (ya existe y está probado). Se muestra distinto (ámbar, "NP: falta vincular") y tiene su lista.
   - *Descartado: estado `esperando_vinculo` en `zomatik_np`.* Hay que cambiar el CHECK, `ESTADOS_NP`, `VIGENTES`,
     `SIN_GRABAR`, `zomatik_np_trabajo_idx`, los `.in("estado", …)` de `np-servidor.ts` (878, 893, 1190, 1818), el
     chip, el trigger del despacho y los tests. Mucho riesgo para un nombre.
4. **El robot controla el vínculo antes de entrar a Zomatik.** Hoy `trabajarGenerar` abre la sesión (`ctx.abrir`) y
   recién después `generarNp` ve que falta el artículo (hallazgo del 04/11). Si falta cliente o artículo con
   `codigo_sistema` (y no es `buscarAntes`), la NP pasa a `error` con el mismo texto de siempre y `paso = "vinculo"`,
   sin login.
5. **Vincular reencola las NP que esperaban.** Al vincular una fórmula o un cliente, desde cualquier lado (cartel,
   Fórmulas, Vínculos), las NP en espera de ese vínculo pasan a `pendiente` con `proximo_intento = now()` y salen en la
   próxima pasada (≤ 10 min). Solo si: la NP está en `error` por vínculo, su `formula_id`/`client_id` es el vinculado,
   el pedido no está `cancelled` ni `completed`, y `fecha >= hoyAR()`. Las de fecha pasada no se tocan solas (podrían
   tener la NP hecha a mano): quedan en la lista con "Generar NP ahora".
   - *Descartado: que la pasada de 10 min revise todas las NP en error.* Lee más y mezcla errores de dato.
6. **Aviso.** Cuando una NP entra en espera: Actividad del pedido (ya existe) + **un mail a los gerenciales**
   (`avisarGerenciales`, `GERENCIALES_NP`: Bautista, Juan, Fernando) en lugar del mail solo a Bautista, con la
   sugerencia de artículo. Un mail por episodio (la regla `previo.estado !== "error"` se mantiene). Recordatorio: una
   línea en el mail del armado de las 17:00 (`MAIL_ARMADO_A`, Fernando) si algún pedido de mañana sigue esperando.

## 5. Alcance

### A. Sugerencia y elección en el cartel

1. **`lib/zomatik/vinculos.ts`**
   - `sugerenciasArticulo`: el nombre igual **con el sufijo de la otra planta** (`(HUD)`↔`(CAN)`, con las mismas
     reglas de `variantesFormula`: 6/12→612, GUN, PELQUE) va justo después del nombre igual de la misma planta, con
     motivo "mismo hormigón, artículo de Canning". Clave de orden: `[0, 1, …]` (hoy cae en `[1, 1, …]`).
   - `controlVinculoPedido`: recibe `permitirOtraPlanta: boolean`. Con `true`, el artículo de otra planta pasa; los
     servicios y los sin `codigo_sistema` siguen bloqueados.
2. **`lib/permisos.ts`**: `puedeVincularOtraPlanta(u)` = gerencial o `programacion.editar`. `puedeVincularFormula(u)`
   = `puedeVincularDesdePedido(u)` o `formulas.editar` (para Fórmulas).
3. **`lib/zomatik/vincular-servidor.ts`**
   - `aplicarDesdePedido`: ítem con `otraPlanta: true` (confirmación explícita). Se acepta solo si el usuario
     `puedeVincularOtraPlanta`; si no, el error de hoy. Actividad de la fórmula suma
     `"Artículo de otra planta": "Canning — confirmó {usuario}"`.
   - Nueva `reencolarEsperandoVinculo(sb, {formulaId? , clientId?}, usuario)` (decisión 5). Devuelve cuántas. Deja
     Actividad en cada pedido ("Se vinculó la fórmula: la NP sale en la próxima pasada"). La llaman `aplicarDesdePedido`
     (ok) y `aplicar` (gerencial, `accion: "vincular"`).
   - Nueva `npEsperandoVinculo(sb, {plantId?})`: NP en `error` + `esFaltaDeVinculo`, con pedido no cancelado; devuelve
     pedido, fecha, planta, cliente, fórmula, qué falta (`cliente`/`formula`/`articulo_sin_codigo_sistema`) y si la
     fecha ya pasó. Sin montos.
4. **`app/api/zomatik/vincular/route.ts`**
   - `POST {desde: "pedido" | "formulas", items}`: `"formulas"` exige `puedeVincularFormula` y registra
     `Desde: "Fórmulas"` (el parámetro `desde` de `aplicarDesdePedido` ya existe). Le pasa `permitirOtraPlanta`.
   - `GET ?esperando=1&plant_id=` → `npEsperandoVinculo` (con `programacion.ver`).
5. **`components/zomatik/vincular-cartel.tsx`**
   - Prop `puedeOtraPlanta`. La fila de otra planta: con permiso, botón **Usar este** → confirmación en línea (texto
     abajo) → **Sí, usar el de Canning**. Sin permiso: como hoy, con el texto nuevo.
   - Modo solo fórmula (`clientId = null`), para Fórmulas: título "Artículo de Zomatik", sin pie de Guardar.
6. **`components/dispatch-scheduling.tsx`**: pasa `puedeOtraPlanta`. Texto de ayuda de "Guardar sin vincular"
   (abajo). El resto del flujo del cartel no cambia.

### B. Esperando vínculo

1. **`lib/zomatik/np-servidor.ts`**
   - `trabajarGenerar`: control previo (decisión 4) entre `datosParaRobot` y `ctx.abrir`. Usa `MSJ_SIN_CLIENTE` /
     `MSJ_SIN_ARTICULO` igual que el robot (los tests comparan el texto).
   - Rama `error` con `esFaltaDeVinculo`: `avisarGerenciales` (inyectable como hoy, `ctx.dep.avisar`) con título "NP
     esperando vínculo · {Planta} · {dd/mm} · {cliente}" y la primera sugerencia válida de `sugerenciasArticulo`. Los
     demás errores siguen yendo solo a Bautista.
2. **`lib/zomatik/np.ts`**: `esperandoVinculo(np)` = `estado === "error" && esFaltaDeVinculo(mensaje)`.
3. **`lib/zomatik/np-cliente.ts`**: `chipNp` → si la peor es "esperando vínculo": texto "NP: falta vincular", clase
   `aviso`. Fetch `cargarNpEsperando(plantId)`.
4. **`components/zomatik/np-esperando.tsx`** (nuevo; patrón **`np-saldos.tsx`**): franja "NP esperando vínculo con
   Zomatik (N)" en Programación, arriba de la lista de pedidos, filtrada por la planta elegida. Por fila: fecha, planta,
   cliente, fórmula, qué falta y botón **Vincular** (abre `VincularCartel` con `alTerminar: "generar"`, como el menú ⋯).
   Si ya está vinculado (por ejemplo, por script): **Generar NP ahora**. Fecha pasada: etiqueta "fecha pasada" y solo
   Generar NP ahora. Se recarga con `npSaldosVersion`. Sin filas, no se muestra.
5. **`components/zomatik/np-bloque.tsx`**: si la NP del pedido está esperando, "La NP espera que se vincule la
   fórmula «…». Sale sola cuando se vincule." + botón Vincular (ya existe `errorPorVinculo`).
6. **Recordatorio** (`lib/armado-dia-servidor.ts`): en el mail de las 17:00, si hay pedidos de mañana esperando
   vínculo, una línea "Sin NP (falta vincular): Pedido … · fórmula …".

### C. Fórmulas

1. **`app/formulas/page.tsx`**: chip de filtro **"Sin artículo Zomatik (N)"** (cuenta de la planta elegida, con
   `zomatik_articulo_codigo` nulo; el select ya trae `*`). Se suma a `filtrar`.
2. **`components/formulas/panel-formula.tsx`**, sección Zomatik:
   - sin artículo: "Sin vincular" + **Vincular** (si `puedeVincularFormula`), abre `VincularCartel` en modo fórmula;
     al terminar, recarga y toast "Vinculada. N pedidos que esperaban salen en los próximos 10 minutos." (N de
     `reencolarEsperandoVinculo`);
   - con artículo de otra planta: etiqueta "artículo de Canning".
   - Cambiar o quitar un vínculo hecho sigue siendo de Vínculos (gerencial).

## 6. Fuera de alcance

- Estado nuevo en `zomatik_np` (decisión 3).
- Crear artículos en Zomatik o editar su composición.
- Vincular las 11 fórmulas de Hudson de una vez ("usar el par de Canning para todas"). Se puede hacer de a una en
  Fórmulas o con "Elegir" en Vínculos. Si Bautista lo quiere en lote, va aparte (pregunta 3).
- Clientes de otra sucursal; obras y proyectos.
- Despacho manual sin pedido y OF suelta (Z1).
- Cambiar quién recibe los demás errores del robot.

## 7. Base de datos

**Sin migración.** No hay tablas, columnas, CHECK, índices ni funciones nuevas (tampoco `rebucret_*`).
- Se escribe en columnas que ya existen: `formulas.zomatik_articulo_codigo/_nombre/_vinculo ('manual')/_vinculado_por/_at`
  y `zomatik_np.estado/paso/mensaje/proximo_intento`. Más filas en `activity_log`.
- `paso = 'vinculo'` es texto libre (la columna no tiene CHECK).
- **Datos ya cargados:**
  - Las fórmulas sin artículo siguen igual hasta que alguien las vincule. La «H30-612-10 C (HUD)» → 10090029 (del
    script del 09/12) no se toca: aparece en Fórmulas con la etiqueta "artículo de Canning".
  - Las NP que hoy están en `error` por vínculo pasan a verse como "NP: falta vincular" y entran en la franja (es
    lectura, no cambia la fila). **No se reencolan solas** al publicar: solo cuando se vincule su fórmula o cliente, y
    solo las de fecha de hoy en adelante con pedido activo.
  - Antes de publicar, Bautista mira cuántas hay (solo lectura):
    `select z.id, z.fecha, z.plant_id, z.mensaje, s.status from zomatik_np z join scheduled_dispatches s on s.id = z.scheduled_dispatch_id where z.estado = 'error' and (z.mensaje like 'La fórmula no está vinculada%' or z.mensaje like 'El cliente no está vinculado%') order by z.fecha;`
    Si alguna de fecha futura tiene la NP hecha a mano en Zomatik, se cancela o se resuelve antes (si no, al vincular
    se generaría otra).

## 8. Textos de pantalla

- **Cartel, fila de otra planta (con permiso):** "H30-612-10 C (CAN) · 10090029 · mismo hormigón, artículo de Canning"
  · botón **Usar este**.
- **Confirmación:** "Hudson va a usar el artículo de Canning. La NP sale con su precio de lista y la OF descuenta su
  composición. Queda para los próximos pedidos con esta fórmula." · **Sí, usar el de Canning** · **No**.
- **Sin permiso:** "es de Canning: lo elige quien corrige pedidos o un gerencial".
- **Guardar sin vincular (ayuda):** "Se guarda; la NP queda esperando y sale sola cuando alguien vincule la fórmula."
- **Bloque NP (esperando):** "La NP espera que se vincule la fórmula «H30-612-10 C (HUD)». Sale sola cuando se vincule."
- **Chip:** "NP: falta vincular" (ámbar).
- **Franja:** título "NP esperando vínculo con Zomatik (2)"; fila "10/12 · Hudson · CLIENTE · H30-612-10 C (HUD) · falta el
  artículo" · **Vincular**.
- **Fórmulas:** chip "Sin artículo Zomatik (11)"; panel "Sin vincular" · **Vincular**; etiqueta "artículo de Canning".
- **Mail:** asunto "Rebucret · NP esperando vínculo · Hudson · 10/12 · CLIENTE". Cuerpo: pedido, m³, fecha, fórmula, "Sugerido:
  10090029 H30-612-10 C (CAN) (de Canning)", "Vinculalo en Programación › NP esperando vínculo, en el pedido (⋯) o en
  Fórmulas: la NP sale sola en 10 minutos.", "El pedido está guardado."

## 9. Criterios de aceptación

1. **Sugerencia.** Fórmula «H30-612-10 C (HUD)» sin artículo y la copia con 10090029 «H30-612-10 C (CAN)» y sin un
   (HUD): la primera sugerencia es 10090029 con "artículo de Canning". Si existiera «H30-612-10 C (HUD)», va primero
   esa y la de Canning segunda.
2. **Elegir otra planta con permiso.** Con `programacion.editar`: Usar este → confirmación → la fórmula queda con
   10090029, `zomatik_vinculo = 'manual'`, `vinculado_por` = usuario; Actividad de la fórmula con "Artículo de otra
   planta"; Guardar genera la NP.
3. **Sin permiso.** Con solo `programacion.cargar`: la fila se ve deshabilitada con el texto; un POST con
   `otraPlanta: true` da error y la base no cambia.
4. **Sigue bloqueado:** servicio y artículo sin `codigo_sistema`, con cualquier permiso.
5. **Guardar sin vincular.** El pedido se guarda; la NP queda `error` con `paso = 'vinculo'` y el mensaje de siempre;
   **el robot no entra a Zomatik** (no se llama a `ctx.abrir`); llega **un** mail a los gerenciales con la sugerencia;
   el chip dice "NP: falta vincular"; el pedido aparece en la franja.
6. **Vincular después, desde la franja.** Vincular → la NP se genera en el momento (como el menú ⋯) y el pedido sale de
   la franja.
7. **Vincular después, desde Fórmulas.** La NP pasa a `pendiente` con `proximo_intento` ≤ ahora y la pasada la genera;
   toast con "1 pedido". Una NP de la misma fórmula con fecha de ayer, o de un pedido cancelado, **no** cambia.
8. **Vincular después, desde Vínculos (gerencial).** Mismo reencolado que 7.
9. **Vinculado por script.** La franja muestra "Generar NP ahora" en vez de Vincular.
10. **Otros errores no cambian.** Una NP en `error` por otra causa (por ejemplo, R/X o depósito) sigue roja "NP con
    error", con mail solo a Bautista, y no la reencola ningún vínculo.
11. **Fórmulas.** El chip cuenta las fórmulas sin artículo de la planta elegida; Vincular solo con `puedeVincularFormula`.
12. **Recordatorio.** Con un pedido de mañana esperando, el mail de las 17:00 trae la línea; sin ninguno, no.
13. **Nada más se mueve.** Canning y pedidos con fórmula vinculada: igual que hoy. Guardar tarda lo mismo. El trigger
    del despacho y el modo aviso/duro no cambian.
14. **Tests y tipos.** Pasan `test:zomatik`, `test:zomatik-np`, `test:zomatik-z1`, `test:sesion`, `test:formulas`,
    `test:armado` y `test:programacion`; `tsc` sin errores nuevos en los archivos tocados.

## 10. Pruebas automáticas

- **`test:zomatik`** (`zomatik.test.mjs`): `sugerenciasArticulo` HUD→CAN mismo nombre (con y sin el HUD en la copia;
  con 6/12 y PELQUE); `controlVinculoPedido` con `permitirOtraPlanta` true/false, servicio y sin `codigo_sistema`.
- **`test:sesion`**: `puedeVincularOtraPlanta` (gerencial, `editar`, solo `cargar`, solo `ver`) y
  `puedeVincularFormula`.
- **`test:zomatik-np`** (sb falsa que ya existe):
  - control previo: fórmula sin artículo → `error`, `paso 'vinculo'`, `ctx.abrir` no se llama, un mail por
    `dep.avisar`; segundo intento manual no manda otro;
  - `reencolarEsperandoVinculo`: reencola la de hoy y la de mañana; no toca fecha pasada, pedido cancelado/completo,
    otro error ni otra fórmula; Actividad por pedido;
  - `aplicarDesdePedido` con `otraPlanta` permitido / no permitido;
  - `chipNp`: esperando vínculo → "NP: falta vincular" `aviso`; otro error → "NP con error" `mal`;
  - `npEsperandoVinculo`: filtra por planta y marca fecha pasada.
- **`test:armado`**: la línea del recordatorio aparece solo con pedidos de mañana esperando.

## 11. Prueba manual (preview = base de producción)

- Con la llave prendida un pedido genera una NP real. Probar el camino completo solo con un pedido real de Hudson con
  fórmula sin artículo, con Bautista.
- Lo demás (sugerencias, confirmación, permisos, franja, Fórmulas) se prueba sin grabar: en Fórmulas con una fórmula
  sin artículo, cerrando el cartel antes de "Sí, usar…", y con el GET de la ruta.

## 12. Preguntas para Bautista (el obrero arranca con el defecto)

1. **¿Quién puede elegir el artículo de la otra planta?** (a) **[defecto]** `programacion.editar` o gerencial;
   (b) cualquiera que programa (`cargar`); (c) solo gerencial.
2. **¿A quién le llega el mail de "esperando vínculo"?** (a) **[defecto]** Bautista, Juan y Fernando; (b) solo
   Bautista (como hoy); (c) también quien programó el pedido.
3. **Las otras 10–11 fórmulas de Hudson sin artículo:** (a) **[defecto]** se vinculan de a una cuando aparezcan (o en
   Fórmulas); (b) una acción "usar el par de Canning" para todas juntas, después de revisar la composición; (c) se
   crean los artículos (HUD) en Zomatik con su composición.
4. **Composición:** ¿la composición de los artículos (CAN) sirve para descontar MP de Hudson en la OF? Si no, conviene
   (c) de la pregunta 3 para las de uso frecuente.
