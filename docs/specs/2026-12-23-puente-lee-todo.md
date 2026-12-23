# Puente v4 «lee todo» · humedad, 20 recetas, reportes, pesos, alarmas y totales (23/12/2026)

Rama `feat/puente-lee-todo` (sale de `main`). Spec del arquitecto. **Estado: propuesta, falta el OK de Bautista en las
decisiones abiertas (sección 18).** Las fases 4a (sin escrituras) se pueden programar ya; las escrituras de índices
quedan apagadas por llave hasta la prueba con planta parada (sección 12).

**Repo PÚBLICO**: en código, pruebas y este documento, solo datos inventados (patente `AA303CC`, remito `886`, «Fórmula
F», «Cliente A»). Los nombres de variables de Indumix no son secretos (ya están en el repo).

Leer antes: `docs/migracion-loop/carga-planta.md` (3.2, 6 control de recetas, 6.6 humedad, 6.7 compensación, 9, 10, 11 y
«Hecho»), `docs/specs/2026-12-17-puente-lectura-pestana.md` (D1–D18, 6 seguridad, 7 protocolo, 8 detección, 11 sin
internet) y la spec del modo sombra `2026-12-23-carga-sombra.md` (rama `feat/carga-sombra`; esta spec es la «rama
aparte» de su decisión 12.3).

Pedido de Bautista (23/12): «El puente debería poder leer el dato de humedad y las recetas cargadas. Debería poder leer
todo.» «No podemos fallar.» **Sin involucrar a Egacom** (proveedor de Indumix).

---

## 0. Qué hay hoy (relevado en el código)

| Pieza | Hoy | Dónde |
|---|---|---|
| Puente instalado en la PC | **v2** (`/puente/indumix.js`, congelado por la huella SRI del marcador), en **Edge**, modo `about:blank`. Lee 13 variables cada 3 s, mira el editor de RECETAS (solo lee) | `public/puente/indumix.js` |
| v3 | Publicada, **no instalada**: ritmo 1 s cargando, latido 60 s. Su encabezado dice «el puente NUNCA escribe `Receta.neReceta`» | `public/puente/indumix-v3.js` |
| Única escritura posible | `Receta.neReporte` 1..10 detrás de la llave `lee_reportes` (**apagada**; D6 del 17/12 pedía «DevTools en la planta **y** OK de Egacom») | `escribirNeReporte`, `pasadaDeReportes` |
| Llaves | JSON en `integraciones` (`carga_puente:<puesto>`): `{hash, …, lee_reportes}` | `lib/carga/puente-credencial.ts`, `/api/carga/puente/credencial` |
| Config del puente | `variables_estado` (las 13), `variables_reporte`, `candidatas`, intervalos, `lee_reportes` | `configPuente()` en `lib/carga/indumix.ts` |
| Reporte | `procesarReporte` completa la carga por `NCarga`; `cargas_materiales` **solo si `MAPA_REPORTE.confirmado`** (hoy `false`) | `lib/carga/emparejar-servidor.ts` |
| Recetas leídas | Ruta `/api/carga/recetas` (solo simulador, con sesión): versiona `recetas_planta` por huella, alertas `receta_cambiada`/`receta_nueva`, `sincronizarAlertasReceta`, `recalcularBloqueos` | `app/api/carga/recetas/route.ts` |
| Humedad | `/carga` compara la Arena Fina del acopio (`daily_stockpile_humidity`) con la del **simulador**; para la planta real no hay nada | `components/carga/pantalla-carga.tsx` ~l.100 |
| Humedad del acopio | Una lectura por día y material (solo **Arena Fina**), con la muestra | `components/despacho/humedad-acopio.tsx` |
| Pesos en vivo | `VARIABLES_PESOS = {}`: no se conocen | `lib/carga/indumix.ts` |

### 0.1 Hallazgos que cambian el diseño

1. **`MAPA_REPORTE` supone R = real, T = teórico, C = corregido. La captura del 04/11 dice R = receta por m³, T =
   teórico, C = real.** Con el mapa de hoy, si alguien lo «confirma» sin mirar, el real se guardaría como receta. Se
   corrige acá (9.3) y se confirma contra la pantalla REPORTE (P4).
2. **Sumar variables a `VARIABLES_ESTADO` puede tumbar el v2 instalado**: el v2 lee esa lista en un solo pedido; si
   Indumix rechaza el pedido entero por una variable que no existe, el v2 queda «Indumix no responde». Lo nuevo va en
   una lista aparte que solo lee el v4 (D3).
3. **`recalcularBloqueos` rompería la «Próxima carga»** del puesto real: pasa a `bloqueada` las filas `pendiente`, y
   `proximaVigente` solo busca `pendiente`. Con el puesto real en etapa `lectura` no se llama (D9).
4. **El riesgo real de mover `neReceta` no está en el PLC sino en la persona**: `neReceta` es una variable del
   controlador, compartida por toda pantalla de Indumix abierta. Si el plantista tiene RECETAS abierta en la receta 13 y
   el puente la mueve a la 7, su pantalla pasa a mostrar la 7; si en ese momento aprieta GUARDAR, **el cambio se guarda
   en la 7**. Eso es lo que hay que impedir (6.3). `neReporte` tiene el mismo mecanismo pero sin GUARDAR: el peor caso
   es que el REPORTE de la pantalla salte de lugar unos segundos.
5. **Leer sin escribir puede alcanzar**, y hay que probarlo primero: (a) el editor de RECETAS ya muestra entera la
   receta abierta (`Receta_Editar.*`): cada vez que alguien abre una receta, el puente puede guardarla completa sin
   escribir nada («lectura pasiva»); (b) puede existir una tabla de recetas o de reportes leíble por número sin pasar por
   el índice (5.2). La escritura de índices es el último recurso, no el primero.
6. Las alarmas capturadas el 04/11 (`balanza.Falla_Celda`, `Main.Falla_BAC`…) **no pasan `RE_VARIABLE`**
   (`^(@GV|Receta)\.`). Hay que confirmar el nombre completo antes de sumarlas.
7. Según lo anotado el 18/12, las 20 recetas de Indumix se cargaron **a mano por SQL** en `recetas_planta` del puesto
   real; la spec del sombra dice que están vacías. **El obrero lo verifica con una consulta de solo lectura** antes de
   programar 9.2 (cambia cuántos avisos da la primera lectura).

## 1. Objetivo

Que el sistema tenga, sin depender de lo que tipea nadie: la humedad que usa Indumix (y cada cambio), el contenido de
las 20 recetas (y cada cambio), el real de cada carga por material (agua real, agua extra, A/C) y las alarmas. Con eso:
control de receta contra la fórmula, aviso de humedad, y el remito/camión verdadero de cada carga (arregla el
corrimiento del 23/12).

## 2. Decisiones de esta spec

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| V1 | **Script nuevo `public/puente/indumix-v4.js`**. v2 y v3 no se tocan (una prueba controla su huella) | El marcador fija la huella (SRI): pisar un archivo deja la planta sin puente | Editar v3 |
| V2 | **Primero leer sin escribir** (fase 4a): humedad, pesos, alarmas, totales, lectura pasiva de recetas y búsqueda de tablas directas. Las escrituras de índices (fase 4c) solo si 4a no alcanza | «No podemos fallar»: lo que no escribe no puede romper nada | Arrancar por el barrido |
| V3 | Las variables nuevas van en **`variables_extra`** (lista aparte, por grupo, con `confirmado`), que **solo lee el v4**, en pedidos separados del núcleo. Una variable que falla queda en cuarentena y no frena el núcleo | Hallazgo 0.1.2 | Sumarlas a `VARIABLES_ESTADO` |
| V4 | **Lista blanca de escrituras en el script**: solo `Receta.neReceta` (1..20) y `Receta.neReporte` (1..10), en **una sola función** (`escribirIndice`). Nada más, nunca `beReceta`, `Receta_Editar.*`, `@GV.*` | Son los índices que la propia pantalla de Indumix escribe al tocar «< >» (captura del 04/11): el controlador los recibe todo el día | Lista que baje de la configuración |
| V5 | **Cada escritura: solo en «reposo seguro» (6.2), sin nadie en esa pantalla (6.3), restaurando y verificando** el valor anterior; topes por pasada y por hora; sin configuración fresca o con dos puentes vivos, **no escribe** | Hallazgo 0.1.4 | Escribir cuando la planta «parece» quieta |
| V6 | **Llave nueva `lee_recetas`** (apagada), igual que `lee_reportes`, en el mismo JSON de `integraciones`. Las dos se apagan desde `/carga` y el puente deja de escribir en ≤ 60 s | Interruptor sin instalar nada | Constante en el script |
| V7 | **Sin Egacom** (Bautista, 23/12). Reemplaza la condición de D6 («OK de Egacom») por: evidencia de la captura del 04/11 (la pantalla escribe esos mismos índices) **+ prueba con planta parada con Bautista (P1–P8) + una semana de barrido solo a mano** | Decisión del dueño; se compensa con pruebas y topes | Esperar a Egacom |
| V8 | **El reporte es la verdad de cada carga**: camión, remito, horas del PLC, real por material y agua extra. Lo tipeado en vivo queda como respaldo | Arregla el corrimiento sin adivinar | Seguir uniendo con el último texto en vivo |
| V9 | Con el puesto real en `lectura`, las recetas leídas abren/cierran alertas (`sincronizarAlertasReceta`) pero **no** se llama a `recalcularBloqueos` | Hallazgo 0.1.3 | Llamarlo igual que el simulador |
| V10 | **Sin migración**: todo entra en tablas y columnas que existen (sección 8) | Menos pasos a mano; nada que deshacer | Tablas nuevas para humedad o lecturas |

## 3. Alcance y fuera de alcance

**Entra:** script v4; listas de lectura nuevas; descubrimiento de variables sin riesgo; lectura pasiva y barrido de las
20 recetas; reportes con el mapa corregido; humedad por árido y sus cambios; pesos y alarmas en vivo si se identifican;
totales de consumo; rutas y validación; bloque de humedad en `/carga`; agua real y A/C por carga; recetas leídas en
«Recetas de la planta»; corrimiento corregido con el reporte; selector de versión del marcador (vuelta atrás); pruebas.

**Fuera:**
- Escribir cualquier otra cosa en Indumix: selección, recetas, `beReceta`, `PB_*`, agua extra, reloj, `@GV.Simulacion`.
- El mapa fórmula ↔ número de receta (`puesto_recetas`) y su pantalla: **los hace el modo sombra** (no se duplica).
- Etapas B y C, permiso de arranque.
- Stock con kilos reales: `usa_kilos_reales` sigue en `false`; no se llama a `ajustar_stock_carga`.
- Pesos por ciclo en `cargas_materiales` (ciclo ≥ 1): el reporte da el total por carga, alcanza.
- Mails o WhatsApp nuevos (los avisos van a pantalla y campanita).
- Hudson.

## 4. Inventario de lo que se lee

| Dato | Variables | ¿Confirmado? | Cada cuánto | Escribe | Dónde queda |
|---|---|---|---|---|---|
| Núcleo (hoy) | las 13 de `VARIABLES_ESTADO` | sí | 1 s cargando / 3 s reposo | no | `puestos_carga.vivo` + eventos |
| **Humedad por árido** | `Receta.Parametros.Humedad*` (y `Parcial*`, a identificar) | nombres no | 5 s | no | `vivo.humedad`; evento `humedad` en cada cambio |
| **Pesos en vivo** | `Receta.PD_O*` (a identificar real/objetivo por salida) | no | 1 s cargando / no en reposo | no | `vivo.pesos` (no se guarda historia) |
| **Alarmas** | `@GV.I1_PE`, `I8_QF`, `I6_SP`, `I7_OKAD`, falla de celda/analógica, `Falla_BAC`/`Falla_TAC` (nombre completo a confirmar, 0.1.6) | no | 5 s | no | `vivo.alarmas`; eventos `alarma`/`alarma_fin` |
| **Totales de consumo** | `Receta.ConsumoT.*` / `ConsumoP.*` | no | en cada fin de carga y cada 10 min en reposo | no | evento `consumos` |
| **Receta abierta en el editor** (lectura pasiva) | `Receta.neReceta` + `Receta.Receta_Editar.*` (ya los lee el v2) | sí | 3 s | no | `recetas_planta` (origen `editor`) |
| **Las 20 recetas** (barrido) | escribir `Receta.neReceta` 1..20, leer `Receta_Editar.*` | sí (04/11) | al arrancar el puente + cada 60 min en reposo + «Leer ahora» en la pestaña | **índice** | `recetas_planta` (origen `barrido`) |
| **Reportes** (últimos 10) | escribir `Receta.neReporte` 1..10, leer `Receta.Reporte_WEB.*` | campos sí; R/T/C por salida no | después de cada fin, quieto ≥ 30 s (como v3) | **índice** | `cargas` + `cargas_materiales` + `cargas_agua_extra` |
| Recetas/reportes directos (si existen) | p. ej. `Receta.<tabla>[n].<campo>` | a descubrir (5.2) | igual que arriba | no | igual |

**Humedad como evento:** el v4 compara cada lectura con la anterior; un cambio que se mantiene **dos lecturas seguidas**
genera un evento `humedad` con `{arido_1..4: valor}` y `de` → `a` del que cambió (no se manda un parpadeo). Además, el
`carga_nueva` del v4 lleva la humedad de ese momento (`h_arido_1..4`): así cada carga sabe con qué humedad pesó Indumix.

**Si una variable no existe:** el v4 nunca mezcla en un pedido el núcleo con lo nuevo. Si un pedido de extras falla 3
veces seguidas, lo parte en dos y repite hasta aislar la variable culpable (como mucho `log2(n)` pasos), que queda en
**cuarentena** (no se lee más hasta recargar) y se informa en el estado (`vivo.cuarentena`). El núcleo sigue igual que
en el v2.

## 5. Descubrir lo que falta sin riesgo (antes de programar las listas)

### 5.1 Fuentes, en este orden

1. **La captura del 04/11** (HAR en el Drive de Bautista, `inicio-quieto`, `reporte`, `recetas`, `alarma`): Bautista le
   pasa al obrero **solo la lista de nombres** de variables de cada pantalla y **un reporte de ejemplo con los números
   cambiados** (para pruebas). Sin cookies ni el HAR entero (repo público).
2. **«Descubrir» en el diagnóstico del v4** (botón nuevo, solo lectura): baja con `GET` los archivos de la propia
   pantalla de Indumix (los `.html`/`.htm`/`.js` que enlazan las páginas, del mismo origen) y saca los nombres
   `@GV.…`/`Receta.…`/otros prefijos con una expresión regular. **Nunca** pide una dirección con `cgi-bin` ni con `?`
   (lo controla una función pura y una prueba: `writeVal.exe` es un GET). Sube la lista a `/api/carga/puente/diagnostico`
   (`modo: "descubrir"`).
3. **«Puente · escuchar»** (ya existe): 2 min en cada pantalla (INICIO, RECETAS, REPORTE, ESTADÍSTICA, ALARMA,
   PARÁMETROS), sin tocar nada.
4. **«Leer una lista»** del diagnóstico (ya existe, una variable por pedido): confirma valor y si cambia.

### 5.2 Tablas directas (para no escribir índices)

Con la lista de 5.1, el obrero arma candidatas de tablas de recetas y reportes (p. ej. `Receta.<nombre>[1].Arido1`,
`Receta.<nombre>[3].HoraFin`) y se prueban en «Leer una lista». Si alguna devuelve los mismos valores que muestra
RECETAS o REPORTE para ese número, se carga en la configuración como **plantilla de lectura** (`recetas_directas`,
`reportes_directos`, validada con `RE_VARIABLE` después de reemplazar `{n}` y `{campo}`) y el v4 lee las 20 recetas y
los 10 reportes **sin escribir nada**. Las llaves `lee_recetas`/`lee_reportes` quedan entonces sin uso. Si no aparece
ninguna, se sigue con 6.

## 6. Seguridad de las escrituras de índices

### 6.1 Lista blanca (en el script, no en la configuración)

```js
var ESCRITURAS = Object.freeze({ "Receta.neReceta": [1, 20], "Receta.neReporte": [1, 10] })
function escribirIndice(variable, n, pedir, origen) // única función con "writeVal" en el archivo
```

- Variable fuera de `ESCRITURAS`, `n` que no es entero o fuera de rango → error **antes** de armar la URL.
- Una sola aparición de `writeVal` en el archivo; ninguna de `beReceta` ni `Receta_Editar` en un camino de escritura
  (pruebas 14.1).
- Topes: **barrido de recetas ≤ 26 escrituras** (20 + 2 reintentos + restaurar + margen); **pasada de reportes ≤ 11**
  (como v3); **≤ 150 por hora en total**. Pasado un tope, el puente **deja de escribir hasta recargar la pestaña**,
  manda el evento `indices` con `tope: true` y lo muestra en rojo.

### 6.2 «Reposo seguro» (función pura `reposoSeguro`, se evalúa antes de **cada** escritura)

Todo tiene que dar verdadero:
1. Indumix respondió hace < 5 s y la configuración se bajó hace **< 2 min** (revisión M3), con la llave que corresponde
   prendida. Las edades se miden con reloj monotónico (`performance.now()`, revisión M2): una hora de la PC corrida no
   las acorta; una edad negativa o sin dato cuenta como vieja.
2. `Receta.Proceso` = «Fin», `@GV.PB_INICIO` = 0, el detector en `libre` (sin carga abierta).
3. **Contador y núcleo quietos ≥ 3 min** y el último fin hace ≥ 3 min (no se cuenta el texto de Camión/Observación,
   que el plantista tipea para el próximo).
4. Diagnóstico cerrado; un solo puente vivo (el servidor responde `instancias: n` en el estado; con > 1 en 2 min, no
   escribe).
5. Nadie en esa pantalla (6.3). **Lista blanca de pantallas** (revisión I2): escribe solo con la pestaña de Indumix en
   `inicio` o `cerrada`; `recetas`, `reporte`, `otra`, `desconocida` o sin dato → no escribe.

`Receta.Proceso` y `@GV.PB_INICIO` se vuelven a leer **dentro del mismo turno de la escritura** (revisión M1), justo
antes del `writeVal`. Con la planta arrancando, la **única** escritura posible es restaurar el valor original (6.4.3):
dejar el índice como lo tenía la persona es más seguro que dejarlo movido. Por eso al restaurar no se relee nada
(segunda revisión, M-1).

Entre receta y receta se vuelve a leer, **en el mismo pedido que `Receta_Editar.*`**, el núcleo (`Cont_Ciclo`, `Proceso`,
`NaCiclo`, `PB_INICIO`, `@GV.nReceta`). Si algo cambió → **corta, restaura y espera 30 min**.

### 6.3 No interferir con el plantista (detectar y esperar)

| Señal | Cómo se ve | Qué hace |
|---|---|---|
| La pestaña de Indumix está en RECETAS (para `neReceta`) o en REPORTE (para `neReporte`) | El puente se abrió desde la pestaña de Indumix (`window.opener`, mismo origen): lee su página **sin tocarla** (`pantallaIndumix()` → `inicio` / `recetas` / `reporte` / `otra` / `desconocida`). Cómo se distingue cada pantalla (dirección o título) se confirma en P1 | No escribe; «Recetas: esperando (RECETAS abierta en Indumix)». Reintenta en 5 min |
| `desconocida`, `otra` o sin dato | `opener` inaccesible o una pantalla que no es INICIO | No escribe (lista blanca: solo `inicio` o `cerrada`) |
| Pestaña de Indumix cerrada | `opener.closed` | Puede escribir (en esta PC nadie mira Indumix); ver pregunta 18.3 por otros equipos |
| Alguien movió el índice | `neReceta`/`neReporte` distinto del último valor que dejó o vio el puente, en los últimos 10 min | No escribe por 30 min |
| Alguien edita recetas | `Receta_Editar.*` cambió o `beReceta` = 1, en los últimos 10 min (lo ve el detector del v2) | No escribe por 30 min |
| Cambian el índice **en medio** del barrido | Después de un paso, `neReceta` no es ni lo que escribió el puente ni el valor de antes | **Corta sin restaurar** (el valor nuevo es de la persona), evento `barrido_cortado`. Si todavía muestra el valor de antes, es «no se aplicó» (`no_aplicada`): reintenta y, si sigue, corta **y restaura** |
| Entran a RECETAS en medio del barrido | `pantallaIndumix()` cambia | Corta y **restaura ya** (la persona ve la receta que tenía) |

Riesgo que queda (se acepta en 18.1): alguien con RECETAS abierta **en otro equipo** y mirando sin tocar no se puede
detectar. Por eso la pregunta 18.3.

### 6.4 Protocolo de un barrido de recetas

1. Leer `neReceta` (original `o`) y `Receta_Editar.*` (foto `S0`). Si `o` no es entero 1..20 → **no escribe nada**.
2. Para `n` = 1..20 (empezando por `o+1` y dando la vuelta, para terminar cerca de `o`): `reposoSeguro` → escribir `n`
   → esperar 700 ms → leer `neReceta` + `Receta_Editar.*` + núcleo **dos veces** (300 ms entre las dos). Vale solo si
   `neReceta = n` y las dos lecturas son iguales; si no, hasta 2 reintentos y después corta. Pausa de 1 s antes de la
   siguiente.
3. Siempre (también al cortar o por error) que se haya **intentado** escribir (revisión B2: cuenta la escritura que
   salió aunque después falle o se corte por tiempo; solo no cuenta la que el limitador no dejó salir): leer el índice;
   si es un índice **válido** (entero 1..máx) que no es `o` ni uno que escribió el puente, es de una persona y no se
   toca. Un valor vacío (`<v></v>`), no numérico o una variable que no vino es una **lectura fallida, no una persona**
   (segunda revisión, I-A): se relee (hasta 3 veces) y, si sigue, se restaura igual; lo mismo en medio del recorrido
   (corta con `lectura` y restaura). Si no, escribir `o`,
   esperar 700 ms y **verificar con dos lecturas** (300 ms entre las dos, hasta 2 reintentos, y una segunda escritura
   de `o` si no quedó) **`neReceta = o` y `Receta_Editar.*` = `S0`**. Si `restaurado` o `verificado` dan falso
   (revisión B3) → evento `indices`, aviso en la campanita a los de **Carga · editar** (revisión M10: por permiso, no
   por nombre; si nadie lo tiene o falla la lectura, a los gerenciales activos, M-3) y el puente deja de escribir hasta
   recargar. Con `restaurado: null` (lo movió una persona o no se pudo confirmar) también hay campanita, con otro texto.
   - Antes de cada escritura se guarda `{variable, original, escrito}` en `localStorage`
     (`rebucret_puente_indice_movido`; revisión M4) y se borra al restaurar bien. Si el puente se cierra o se corta la
     luz con el índice movido, al volver a abrir lo muestra («Quedó la receta N en pantalla…») y lo restaura en reposo,
     **aunque la llave esté apagada** (segunda revisión, M-2: restaurar deja la pantalla como estaba; la configuración
     se sigue bajando cada 30 s mientras haya un pendiente) y manda el evento `indices`.
   - Cada escritura y cada GET de «Descubrir» se cortan a los **2,5 s** (`AbortController`, revisión I1); una escritura
     cortada pudo aplicarse → se restaura como cualquier otra.
4. Sube las recetas leídas (aunque sea un barrido cortado: las que se leyeron bien) a `/api/carga/puente/recetas` y un
   evento `indices` con `{variable, original, escritas, restaurado, verificado, cortado_por, duracion_s}`.
5. Duración máxima **90 s** (revisión B1: con la latencia medida en la prueba, 20 recetas tardan 63–80 s); si se pasa,
   corta y restaura.
6. **Fuera del tic** (revisión B1): el barrido y la pasada de reportes corren entre lecturas del núcleo, por el turnero
   (prioridad 3–4); el núcleo se sigue leyendo con prioridad 0 cada tic, el estado se sigue mandando y un corte o un
   arranque se detecta durante el recorrido. Las lecturas del recorrido también cuentan como respuesta de Indumix.

**Reportes:** el mismo protocolo que el v3 (`pasadaDeReportes`), más 6.2, 6.3 y la verificación al restaurar.

**Lectura pasiva** (sin escribir, siempre prendida): cuando `neReceta` = `n` y `Receta_Editar.*` no cambió durante
≥ 6 s (dos lecturas iguales) y nadie la está editando, esa es la receta `n` completa: se sube con origen `editor` (una
vez por huella). Cubre toda receta que el plantista abra, sin barrido. **Solo lo guardado** (revisión I4): se sube si
los valores son los mismos que cuando se abrió esa receta (nadie tocó nada) o si se vio GUARDAR (`beReceta` = 1) con
esos valores. Lo que el plantista está editando y todavía no guardó no se sube. Al arrancar el puente no se sabe con qué
valores se abrió la receta: hasta ver un GUARDAR, no sube nada del editor.

**«Leer las 20 recetas ahora»** (revisión I3): el pedido se prueba al tocar el botón; si la planta no está en reposo
queda pendiente con **un solo reintento** y **vence a los 10 min**. No queda encolado para siempre (no se vuelve
automático, decisión 1).

**Descubrir** (revisión M5): solo baja `.htm`, `.html` y `.js` del propio Indumix, con el mismo corte de 2,5 s.

### 6.5 Por qué mover estos dos índices es aceptable (y qué no se sabe)

- **Es lo mismo que hace la pantalla de Indumix** al tocar «< >» en RECETAS o REPORTE (captura del 04/11): no es una
  orden a la planta, es elegir qué se muestra. El controlador lo recibe varias veces por día de la propia pantalla.
- No toca `@GV.nReceta` (la receta elegida para **cargar**): son variables distintas. **Se verifica en P2** (que
  `@GV.nReceta`, `m3Carga` y lo demás del núcleo no cambien durante un barrido).
- **No se sabe** si mover `neReceta` en medio de una carga cambia algo de esa carga. Por eso nunca se hace con carga
  (6.2) y se corta y restaura apenas sube el contador. No se prueba con una carga real.

## 7. Carga de red sobre Indumix (presupuesto)

Referencia: la pantalla INICIO de Indumix pide ~102 variables ~1,6 veces por segundo. **El puente no puede pesar más
que una segunda pantalla de Indumix abierta.**

- **Un solo «turnero»** en el v4: todos los pedidos a Indumix (núcleo, extras, editor, barrido, reportes, totales,
  diagnóstico) pasan por una cola con prioridad (núcleo > extras > editor > reportes > barrido > totales > diagnóstico).
  **Nunca dos en paralelo**, ≥ 250 ms entre el arranque de dos pedidos, **≤ 2 pedidos/s en promedio de 10 s**, **≤ 60
  variables por pedido**.
- Ritmo:

| Situación | Pedidos/s aprox. | Variables/s aprox. |
|---|---|---|
| Reposo (núcleo + extras cada 3–5 s, editor cada 3 s) | ~0,8 | ~25 |
| Cargando (núcleo + pesos cada 1 s, humedad/alarmas cada 5 s, editor cada 3 s) | ~1,5 | ~50 |
| Barrido de recetas (solo en reposo, ≤ 90 s) | ≤ 2 | ≤ 70 |

- **Freno por demora:** si la mediana de los últimos 10 pedidos pasa 600 ms o hay 2 tiempos de espera seguidos, se
  pausan barrido, reportes, totales y diagnóstico 5 min y el reposo pasa a 5 s. La demora (mediana y máxima) va en el
  estado (`vivo.latencia_ms`) y se ve en «Puente de la planta».

## 8. Dónde se guarda · **sin migración**

| Dato | Tabla y columnas (existentes) |
|---|---|
| Humedad, pesos, alarmas en vivo | `puestos_carga.vivo` (jsonb): claves nuevas `humedad`, `pesos`, `alarmas`, `cuarentena`, `latencia_ms`, `extras` |
| Cambio de humedad | `cargas_eventos` `tipo='humedad'`, `carga_id` nulo, `detalle` `{arido_1..4, cambio: {salida, de, a}}` |
| Humedad de cada carga | `detalle` del evento `carga_nueva` (`h_arido_1..4`) y, con el reporte, `cargas_materiales.humedad_pct` de cada árido |
| Recetas | `recetas_planta` (una versión por huella; **nunca se pisa**), vista `recetas_planta_actual`. `valores` = `[{salida, nombre_planta, valor, unidad, orden}]` como el simulador; `orden` sale de `SecArido1..4`, `habilitada` de `Habilitado` |
| Resumen de cada lectura | `cargas_eventos` `tipo='recetas_leidas'` `{origen: barrido \| editor \| directa, numeros, nuevas, cambiadas}` |
| Auditoría de escrituras | `cargas_eventos` `tipo='indices'` (6.4) y `barrido_cortado` |
| Reporte | `cargas` (horas PLC, textos, `m3_cargados`), `cargas_materiales` (`receta_por_m3` = R, `teorico` = T, `real` = C, `humedad_pct`, `teorico_corregido` calculado, `unidad`), `cargas_agua_extra` (`origen='indumix_reporte'`) |
| Alarmas | `cargas_eventos` `alarma` / `alarma_fin` (`carga_id` = la abierta si la hay) |
| Totales de consumo | `cargas_eventos` `tipo='consumos'` |
| Llave `lee_recetas` | `integraciones.valor` (JSON de la credencial), junto a `lee_reportes` |

**Qué pasa con los datos ya cargados:**
- Nada se borra ni se pisa. `cargas_eventos.tipo` es texto libre; `vivo` se pisa como hoy.
- **Recetas:** si ya hay versiones cargadas a mano (0.1.7), la primera lectura del puente agrega versiones nuevas solo
  si la huella cambia; las anteriores quedan como historia. Para no llenar de avisos (9.2): si los **números** son
  iguales y solo cambia nombre u orden, la alerta nace `cerrada_sola` («primera lectura del puente»); si cambia un
  número, `receta_cambiada` abierta.
- **Cargas anteriores:** al prender `lee_reportes`, la primera pasada lee los 10 reportes que guarde Indumix y completa
  esas cargas (por `NCarga` + `HoraFin`, sin duplicar). Las más viejas quedan sin materiales.
- **Stock:** no cambia (`usa_kilos_reales = false`).
- **Filtro por planta:** todo por `puesto_id` (el puesto lleva el `plant_id` de Canning). La humedad del acopio se busca
  con `plant_id = puesto.plant_id`, `material_id` de la salida y `reading_date` = **día de Argentina** (hoy `/carga` usa
  el día del navegador y no filtra planta: se corrige). No aplica `villa-rosa`/`villa_rosa` (eso es de Concretus).
- **Exposición:** el navegador ya lee `cargas_eventos`, `recetas_planta` y `puestos_carga` (política de octubre). Las
  recetas y la humedad no son más sensibles que lo que ya está.

## 9. Servidor

### 9.1 Configuración y estado

- `configPuente()` suma: `variables_extra` (grupos `humedad`, `pesos`, `alarmas`, `consumos`, cada uno con su lista y
  `confirmado`; un grupo sin confirmar se lee pero **no se muestra** en pantalla), `lee_recetas`, `recetas_directas`,
  `reportes_directos` (nulos hasta 5.2), `barrido_cada_min` (60), `presupuesto` (7). **`variables_estado` no cambia.**
- `POST /estado` acepta el cuerpo `v: 1` exactamente como hoy (v2/v3) y `v: 2` (v4) con la clave extra `extras`
  (validada contra `variables_extra`, ≤ 60, valores ≤ 80) y `latencia_ms`. Responde además `instancias` (instancias
  distintas vistas en 2 min).
- `TIPOS_EVENTO` suma `humedad`, `alarma`, `alarma_fin`, `consumos`, `recetas_leidas`, `indices`, `barrido_cortado`, con
  validación de `datos` cerrada (claves conocidas, números en rango).

### 9.2 Recetas

- **Ruta nueva `POST /api/carga/puente/recetas`** (credencial del puesto, CORS como las otras): `{v: 1, instancia, pc_at,
  origen: "barrido" | "editor" | "directa", completo, recetas: [{numero, campos: {Nombre, Arido1…Habilitado}}]}`; ≤ 20
  recetas, 16 KB, ≤ 30 envíos por hora y ≤ 1 `completo` cada 10 min. Cada receta se valida con `CAMPOS_RECETA` (lista
  cerrada y máximos); una receta mala se aparta, no tumba las demás.
- **Función compartida `guardarRecetasLeidas(sb, puesto, recetas, leida, {origen})`** en `lib/carga/recetas-servidor.ts`,
  sacada del cuerpo de `app/api/carga/recetas/route.ts` (que la pasa a usar **sin cambiar nada con el simulador**):
  versión nueva por huella, alertas `receta_cambiada`/`receta_nueva` (regla de «primera lectura» de 8), y después
  `sincronizarAlertasReceta`. **Con `sistema='indumix'` y etapa `lectura`, no llama a `recalcularBloqueos`** (V9).
- Una receta que cambió también dispara la campanita a `AVISO_RECETA_EDITADA` (como `receta_editada`), una sola vez
  por versión.
- **Frescura** (para el sombra y el control de receta): función pura `recetaFresca(recetas, editadas, numero, at)` en
  `lib/carga/receta.ts`: la versión vigente al momento `at`, **fresca** si se leyó ≤ 60 min antes y no hubo
  `receta_editada` de ese número después. Si no, «no evaluable».

### 9.3 Reportes (`procesarReporte`)

- **`MAPA_REPORTE` corregido**: R = receta por m³, T = teórico, C = real, con el índice de cada salida **a confirmar**
  (P4) y `confirmado: false` hasta entonces.
- Con el mapa confirmado, por salida: `receta_por_m3` = R, `teorico` = T, `real` = C, `humedad_pct` = la humedad de
  Indumix de ese árido al arrancar la carga (evento `carga_nueva` del v4; si no está, la del último evento `humedad`
  anterior al inicio; si cambió durante la carga, se marca), `teorico_corregido` **calculado**: áridos T × (1 + H/100);
  agua T − Σ T_árido × H/100 (la regla de 6.6 de carga-planta, que da 268 L en el ejemplo de la foto).
- Los textos del reporte (Camión, Observación) se guardan en el `detalle` del evento `reporte` además de en `cargas`.
- **Corrimiento (V8):**
  - Si la carga **no** tiene despacho: se une con los textos **del reporte** (emparejador de siempre).
  - Si se unió **automáticamente por texto** (`por remito (Observación)` o `por camión y hora`) y el remito del reporte
    tiene otros dígitos: se **desune** (evento `union`, `por: reporte`) y se vuelve a correr el emparejador con los
    textos del reporte. Si une a un solo despacho, queda `union_remito = 'por reporte de Indumix'`; si no, queda sin
    despacho y aparece «¿Qué camión es?».
  - Si la unió **una persona o la «Próxima carga»**: **no se toca**; la auditoría muestra la bandera «El reporte de
    Indumix dice otro remito» (se calcula al vuelo con el evento `reporte`).
  - Fin de carga: si la carga cerró `por: arranco_otra` o estimado, `HoraFin` pasada a hora real (como hoy) manda.
  - Requisito: P5 confirma que el reporte guarda el camión y el remito que había **al terminar** (no los borrados).

### 9.4 Agua real y A/C (función pura `aguaDeCarga`, en `lib/carga/auditoria.ts`)

Con los materiales del reporte:
- Agua dosificada = C agua + agua extra (`CAguaExt` y `cargas_agua_extra`). **Sin doble conteo** (revisión M7,
  `aguaExtraSinDoble`): si la carga tiene el `CAguaExt` del reporte, vale ese (lo pesó Indumix) y del agua cargada desde
  el sistema solo se suma la de después de terminar. Las filas viejas sin origen se suman como antes.
- Agua de los áridos según Indumix = Σ C_árido × H/(100 + H).
- Cemento real = C rosca 1 + C rosca 2.
- **A/C de planta** = (agua dosificada + agua de los áridos) / cemento real.
- **A/C con la humedad medida** (solo si hay humedad del acopio del día para ese árido): igual, con la humedad medida
  en lugar de la de Indumix. Se marca «estimado: humedad medida una vez por día; sin absorción».

## 10. Usos inmediatos (pantallas)

1. **`/carga` (planta real) · bloque «Humedad»** chico, arriba de la planta en vivo (12 px, criterio del punto 26):
   por cada árido con material, «Arena Fina · Indumix 3,0 % · medida hoy 6,1 % (07:30) · **difiere 3,1 puntos**»
   (ámbar si |diferencia| > 1,5 puntos, regla 6.6; no frena). Sin medición del día: «sin medir hoy». Debajo, en gris,
   los cambios de hoy: «07:42 Arena 3 → 5 %». Desde cualquier equipo. Una alerta `humedad` por día y material la
   primera vez que difiere (campanita, sin mail; pregunta 18.4).
2. **Detalle de cada carga y Auditoría:** tabla por material (receta, teórico, humedad, teórico corregido, real,
   diferencia) y la línea de agua: «Agua 268 L + extra 20 L · áridos 62 L · A/C planta 0,52 · con humedad medida 0,58».
   En la Auditoría, columna A/C y la bandera del corrimiento (9.3).
3. **Recetas de la planta (real):** las 20 leídas (número, nombre, valores por salida, habilitada), «Última lectura
   completa 10:05 (barrido) · receta 13 leída 11:20 (editor)», cambios con su historia (lo que ya existe para el
   simulador), y la comparación con la fórmula **solo** para los números que tengan fórmula en el mapa del sombra. Llave
   **«Leer las 20 recetas (escribe el índice de RECETAS)»** con confirmación. El texto de la llave de reportes deja de
   decir «OK de Egacom» y pasa a «Prendé solo después de la prueba con planta parada».
4. **Planta en vivo:** pesos reales/objetivo cuando el grupo `pesos` esté confirmado (`pesosDesdeVivo` ya lo prevé);
   alarmas activas en rojo cuando el grupo `alarmas` esté confirmado.
5. **Puente de la planta:** versión que corre, llaves, demora de Indumix, cuarentena, último barrido y su resultado,
   escrituras de hoy y **selector de versión del marcador** (4 recomendada · 3 · 2 «volver atrás»; `armarMarcador` ya
   acepta la versión).
6. **Pestaña del puente:** renglón «Recetas: 20 leídas 10:05 · próxima 11:05» o «esperando (RECETAS abierta)», y botón
   **«Leer las 20 recetas ahora»** (solo con la llave prendida; respeta 6.2 y 6.3 igual).

## 11. Instalación en la PC de la planta (para Juan o Felipe)

**Antes (Bautista, desde cualquier equipo):** el deploy publicado; en `/carga › Recetas de la planta › Puente de la
planta` las dos llaves **apagadas**.

**En la PC de la planta, entre cargas** (no hace falta parar la planta):
1. En Chrome, abrir `produccionrebucret.com › Carga › Recetas de la planta › Puente de la planta` y tocar **«Copiar el
   marcador»** con la versión **4**.
2. En **Edge**, en la barra de favoritos: clic derecho en el favorito «Puente Rebucret» › **Editar** › cambiarle el
   nombre a **«Puente v2 (respaldo)»**. **No borrarlo.**
3. Clic derecho en la barra › **Agregar favorito** › Nombre: **«Puente v4»** › URL: pegar (Ctrl+V) › Guardar.
4. Cerrar la pestaña «Puente Rebucret» que está abierta.
5. Ir a la pestaña de **Indumix (INICIO)** y tocar **«Puente v4»**.
6. Se abre la pestaña del puente. Tiene que decir **«Conectado al sistema · Versión 4»** sin pedir el código (si lo
   pide: avisar a Bautista, no inventar).
7. En Edge › Configuración › Sistema y rendimiento › Pestañas suspendidas: agregar `192.168.0.10` a «Nunca suspender
   estos sitios» (si ya está, nada).
8. Desde el celular, en `/carga`: «Versión del puente 4» y la señal en verde. Mandar foto de la pestaña del puente a
   Bautista.

**Vuelta atrás (en 1 minuto, sin internet del lado del sistema):** cerrar la pestaña del puente v4 → en la pestaña de
Indumix tocar **«Puente v2 (respaldo)»**. Además, Bautista apaga las dos llaves en `/carga` (el v4, si sigue abierto, deja
de escribir en ≤ 60 s). El código del puesto y la cola sin internet se comparten (mismo `localStorage`): no hay que
volver a pegar nada. Nunca dos puentes a la vez: el segundo dice «Ya hay otro puente abierto».

**Regla del archivo:** `indumix-v4.js` no se edita después de instalado (la huella lo fija). Un arreglo es `v5`.

## 12. Puesta en marcha por fases

| Fase | Qué | Escribe en Indumix | Condición para pasar |
|---|---|---|---|
| **4a** | v4 instalado, **llaves apagadas**: humedad, pesos, alarmas, totales, lectura pasiva, descubrir (5) | **nada** | 3 días sin errores de lectura del núcleo, cuarentena vacía o explicada, demora mediana < 300 ms |
| **4b** | **Prueba con planta parada, Bautista presente** (paso 2 del plan del sombra o antes, p. ej. antes de arrancar el día): P1–P8 | solo índices, a mano | Todas dan bien |
| **4c** | `lee_reportes` prendida. `lee_recetas` prendida **con barrido solo a mano** («Leer ahora» en la pestaña) una semana; después automático | índices | Una semana sin `restaurado: false`, sin `barrido_cortado` sin explicar, y el plantista no notó nada |

## 13. Archivos

| Archivo | Qué | Patrón a copiar |
|---|---|---|
| `public/puente/indumix-v4.js` (nuevo) | Copia de v3 + turnero (7), extras con cuarentena (4), humedad/alarmas como eventos, lectura pasiva y barrido (6.4), `escribirIndice` (6.1), `reposoSeguro`, `pantallaIndumix`, freno por demora, descubrir (5.1.2), «Leer ahora», cuerpo `v: 2`. `VERSION = 4` | `indumix-v3.js` |
| `public/puente/indumix.js`, `indumix-v3.js` | **No se tocan** | — |
| `lib/carga/indumix.ts` | `VERSION_SCRIPT = 4`; `VARIABLES_EXTRA` por grupo; `MAPA_REPORTE` corregido; `configPuente` (9.1); `validarEstado` v1/v2; `validarRecetas` y `recetaDesdeCampos`; tipos de evento nuevos; `Vivo` con `humedad/pesos/alarmas/extras`; `humedadDesdeVivo`; `pesosDesdeVivo` con extras | lo que ya hay en el archivo |
| `lib/carga/puente-credencial.ts` | `lee_recetas` en `CredencialGuardada`/`leerGuardado`/`generarCredencial` (false) | `lee_reportes` |
| `app/api/carga/puente/credencial/route.ts` | `accion: "lee_recetas"` (sin perder `lee_reportes`) | `accion: "lee_reportes"` |
| `app/api/carga/puente/config/route.ts` | Pasa `lee_recetas` | — |
| `app/api/carga/puente/estado/route.ts` | Cuerpo v2, `instancias` | — |
| `app/api/carga/puente/recetas/route.ts` (nuevo) | 9.2 | `app/api/carga/puente/reporte/route.ts` |
| `app/api/carga/puente/diagnostico/route.ts` + `validarDiagnostico` | `modo: "descubrir"` | — |
| `lib/carga/recetas-servidor.ts` (nuevo) | `guardarRecetasLeidas` | cuerpo de `app/api/carga/recetas/route.ts` |
| `app/api/carga/recetas/route.ts` | Usa la función compartida (sin cambio con el simulador) | — |
| `lib/carga/receta.ts` | `recetaFresca` | `huellaReceta` |
| `lib/carga/emparejar-servidor.ts` | `procesarReporte` (9.3) y textos en el evento `reporte` | — |
| `lib/carga/auditoria.ts` | `aguaDeCarga`, bandera «reporte dice otro remito» en `banderas()` | `desvio` |
| `components/carga/humedad-planta.tsx` (nuevo) + `pantalla-carga.tsx` | Bloque 10.1; la consulta de humedad corregida (día AR, planta) | `components/carga/comun.tsx` |
| `components/carga/recetas-planta.tsx` | 10.3 y 10.5 (llave, textos, selector de versión) | sección «Puente de la planta» actual |
| `components/carga/auditoria-carga.tsx` y el diálogo del reporte | 10.2 | — |
| `scripts/puente-falso.mjs` | `--humedad`, `--recetas`, `--reporte-materiales`, `--alarma` | opciones actuales |
| `lib/__tests__/carga-puente-v4.test.mjs` (nuevo) + `package.json` (`test:carga` lo suma) | 14 | `lib/__tests__/carga-puente.test.mjs` (el de v3 queda) |
| `docs/migracion-loop/carga-planta.md` | «Hecho» al terminar | — |

**No se tocan:** `cargarPuesto()`, el despacho, el stock (`ajustar_stock_carga`), `procesarEventoCarga`, `emparejarAuto`
(salvo que `procesarReporte` lo llama con los textos del reporte), el simulador.

## 14. Pruebas (`npm run test:carga`)

### 14.1 Script v4 (con `vm`, sin `window`, y un **Indumix falso en memoria** que guarda variables y anota cada URL)

1. **Lista blanca:** `escribirIndice` acepta `neReceta` 1..20 y `neReporte` 1..10; rechaza `Receta.beReceta`,
   `Receta.Receta_Editar.Cemento1`, `@GV.nReceta`, `@GV.PB_INICIO`, 0, 21, 11, `"1"`, 1.5, NaN, `"1+@GV.PB_INICIO"`.
   El archivo tiene **una** aparición de `writeVal`. `ESCRITURAS` congelado con esas dos claves exactas.
2. **Barrido normal:** 20 recetas leídas, URLs = 20 escrituras + 1 restauración, ninguna otra; `neReceta` final = `o`;
   `Receta_Editar` final = `S0`; `@GV.nReceta` y el núcleo sin cambios.
3. **Arranca una carga en la receta 7** (sube el contador): corta, restaura, ≤ 9 escrituras, evento `barrido_cortado`.
4. **El plantista mueve `neReceta` en medio:** corta **sin** restaurar encima.
5. **La pestaña de Indumix pasa a RECETAS en medio:** corta y restaura enseguida. **Arranca con RECETAS abierta:** cero
   escrituras.
6. **Dos lecturas distintas** tres veces → corta y restaura. **Indumix no responde** → corta, intenta restaurar,
   `restaurado: false` y deja de escribir.
7. **Original desconocido** (0 o 25) → cero escrituras. **Configuración vieja** (> 2 min) o **llave apagada** → cero.
   **`instancias: 2`** → cero.
8. **Topes:** forzar más de 26 escrituras en un barrido → se frena y no escribe más hasta recargar.
9. **Lectura pasiva:** editor quieto 6 s en la receta 4 → una receta subida, origen `editor`; editando (valores que
   cambian) → nada hasta que se quede quieto; misma huella dos veces → una sola subida.
10. **Reportes:** igual que v3 + no escribe con REPORTE abierta + verificación al restaurar.
11. **Cuarentena:** una variable extra que hace fallar el pedido → el núcleo se sigue leyendo en todas las vueltas; la
    culpable queda aislada en ≤ 4 pasos con 10 extras.
12. **Humedad:** 3 → 5 dos lecturas seguidas → un evento; un parpadeo de una lectura → ninguno; `carga_nueva` lleva
    `h_arido_1..4`.
13. **Presupuesto:** 10 min simulados (reposo, carga y un barrido) → nunca dos pedidos a la vez, ≤ 2/s en promedio de
    10 s, ≤ 60 variables por pedido.
14. **Descubrir:** saca nombres de un HTML/JS de ejemplo; rechaza toda URL con `cgi-bin` o `?`.
15. **v2 y v3 intactos:** sha256 de `indumix.js` e `indumix-v3.js` igual a la constante guardada.

### 14.2 Servidor

16. `validarEstado`: un cuerpo v1 del v2/v3 pasa igual que hoy; v2 con `extras` pasa; una variable fuera de
    `variables_extra` → 400.
17. `validarRecetas`/`recetaDesdeCampos`: campos → salidas, orden de `SecArido`, `Habilitado`; valor fuera de máximo →
    esa receta apartada, las otras guardadas.
18. `guardarRecetasLeidas`: misma huella → solo `ultima_lectura_at`; número distinto → versión nueva + `receta_cambiada`
    abierta; solo nombre/orden distintos en la primera lectura → `cerrada_sola`; **puesto real en `lectura` con una
    «Próxima carga» pendiente → sigue `pendiente`** (no se llamó a `recalcularBloqueos`); simulador → igual que hoy.
19. `procesarReporte` con un mapa de prueba: R/T/C a `receta_por_m3`/`teorico`/`real`; humedad del `carga_nueva`;
    `teorico_corregido` del agua da 268 L con los números de la foto de 6.6.
20. **Corrimiento:** unida automáticamente al 887 y el reporte dice 886 (un solo despacho) → queda en el 886 «por
    reporte de Indumix»; dos posibles → sin despacho; unida por una persona → no cambia y aparece la bandera.
21. `aguaDeCarga`: un ejemplo inventado con números redondos da el A/C esperado; sin humedad medida → solo A/C de planta.
22. Credencial: prender `lee_recetas` no apaga `lee_reportes` y viceversa; la config refleja las dos.
23. `recetaFresca`: leída hace 30 min → fresca; 90 min → no; editada después → no.

`tsc` sin errores nuevos en los archivos tocados y `next build --webpack` bien.

## 15. Criterios de aceptación

### 15.1 Preview (con `scripts/puente-falso.mjs`, sin la planta)

1. `--humedad`: el bloque de humedad de `/carga` muestra Indumix contra la medida del día con el aviso ámbar si
   difieren más de 1,5 puntos, y la línea de cambios con su hora.
2. `--recetas`: «Recetas de la planta» muestra las 20 con «Última lectura completa»; cambiar un valor en la siguiente
   tanda deja la versión vieja en la historia y abre «La receta N cambió». Una «Próxima carga» elegida antes sigue
   elegida.
3. `--reporte-materiales` (con el mapa de prueba): el detalle de la carga muestra la tabla por material, agua real, agua
   extra y los dos A/C.
4. Corrimiento: dos cargas falsas con el remito de la segunda tipeado al final de la primera → con el reporte, cada una
   queda con su remito.
5. Despacho, «Próxima carga», «¿Qué camión es?» y la auditoría funcionan igual que en `main` con un puente v2/v3
   (`--version 2`).

### 15.2 Planta parada, con Bautista (fase 4b)

- **P1.** Pestaña del puente v4 abierta; Indumix en INICIO: «Recetas: lista». Indumix en RECETAS: «esperando». Igual
  con REPORTE. Se anota cómo distingue cada pantalla.
- **P2.** «Leer las 20 recetas ahora» con DevTools › Network de la pestaña del puente: solo `writeVal.exe?Receta.neReceta+N`
  con N de 1 a 20 y al final el original; antes y después, el diagnóstico de **todas** las variables conocidas
  (núcleo, `@GV.nReceta`, `m3Carga`, extras) da igual. La pantalla INICIO de Indumix no cambió.
- **P3.** Las 20 recetas del sistema coinciden con lo que muestra RECETAS en 3 recetas elegidas por Bautista (foto).
- **P4.** Un reporte leído por el puente coincide campo por campo con la pantalla REPORTE (foto): queda confirmado el
  índice de cada salida en R/T/C y `MAPA_REPORTE.confirmado = true` en un deploy aparte.
- **P5.** El reporte de la última carga del día tiene el camión y el remito que el plantista escribió en esa carga.
- **P6.** Con RECETAS abierta en la pestaña de Indumix, «Leer ahora» no escribe nada. Tocando «< >» en RECETAS mientras
  barre, el puente corta y no pisa lo que eligió la persona.
- **P7.** Apagar `lee_recetas` en `/carga` desde el celular: en ≤ 60 s no hay más `writeVal` en Network. Única
  excepción admitida (M-2): si había un índice pendiente, puede salir **una** escritura más que devuelve el número
  original, con reposo seguro. No es falla. Para frenar del todo, cerrar la pestaña del puente.
- **P8.** Volver al v2 con «Puente v2 (respaldo)» y después otra vez al v4: anda sin pedir el código.
- **P9.** En P2, mirar en el evento `indices` (Carga › diagnóstico o la base) el `duracion_s` del barrido: tiene que
  quedar holgado bajo los 90 s. Si pasa de 75 s, avisar antes de prender el barrido a mano en producción.
- **P10.** Agua extra **después de terminar** una carga de prueba: ver si el reporte de esa carga (`CAguaExt`) la
  incluye o no. Con eso se confirma la regla de `aguaExtraSinDoble` (hoy: la de después de terminar se suma aparte).

### 15.3 Producción

- **P9.** Fase 4a: 3 días con el núcleo sin cortes (igual que el v2), humedad y alarmas visibles si están confirmadas.
- **P10.** Fase 4c, primera semana: cero `restaurado: false`; cada `barrido_cortado` tiene motivo; el plantista no notó
  nada (se le pregunta).
- **P11.** Toda carga de la semana con reporte tiene materiales, agua real y A/C; el corrimiento no aparece en ninguna
  unión automática.

## 16. Coordinación con el modo sombra (no se duplica)

- **Intervenciones manuales** (reemplaza el punto 3 de «Intervenciones manuales y cortes»; revisión I6): ver ese punto.
- **Receta fresca** (revisión I7): sin horas de lectura la receta es «no evaluable» (no fresca por defecto), y
  `recetaFresca` se aplica también al número que sale de `recetaPorContenido` («igual a»).
- **Puente falso** (revisión I5): `fotoSombra` ignora las versiones de recetas que subió el falso (usa la real anterior).
- El **mapa fórmula ↔ número** (`puesto_recetas`) y su pantalla son del sombra. Esta spec solo **lee** ese mapa para la
  comparación de 10.3 y las alertas de `sincronizarAlertasReceta`.
- El control `receta_huella` del sombra pasa de «no evaluable» a evaluable usando `recetaFresca` (9.2) con la hora del
  arranque.
- El arreglo del emparejador (decisión 12.8 del sombra, `textosEfectivos`) sigue valiendo **cuando no hay reporte**;
  con reporte, manda 9.3.
- Orden de unión con `main`: **primero el sombra** (no toca el script), después esta rama rebasada. Las dos tocan
  `components/carga/recetas-planta.tsx` en secciones distintas.

## 17. Riesgos

| Riesgo | Cómo se cubre |
|---|---|
| GUARDAR del plantista cae en otra receta por el barrido | 6.3 (pantalla de Indumix, cambios ajenos, edición reciente), barrido corto, solo en reposo de ≥ 3 min, una semana a mano, pregunta 18.3 |
| Indumix rechaza un pedido por una variable nueva y el puente queda ciego | Núcleo en pedido aparte (V3), cuarentena, v2/v3 sin cambios |
| Saturar el controlador | Turnero, ≤ 2 pedidos/s, freno por demora (7) |
| No dejar el índice como estaba | Restaurar + verificar `Receta_Editar = S0`, aviso, deja de escribir |
| Sin soporte de Egacom si algo sale raro | Fases 4a→4c, llaves apagables en 60 s, vuelta al v2 en 1 min |
| Una actualización de Indumix cambia nombres | Original desconocido o variable vacía → no escribe; cuarentena; diagnóstico |
| Mapa del reporte mal confirmado (real como receta) | Mapa corregido (0.1.1) y P4 con foto antes de confirmar |
| Avisos de más en la primera lectura | Regla de «primera lectura» (8) |
| Romper la «Próxima carga» | V9 y prueba 18 |

## 18. Decisiones abiertas para Bautista (con recomendación)

1. **Sin Egacom: ¿aceptás el riesgo con estas condiciones** (prueba con planta parada P1–P8 con vos presente, una
   semana de barrido solo a mano, llaves apagables)? **Recomiendo sí.** El riesgo que queda es el de 6.3 en otro equipo
   (punto 3) y no tener a quién preguntar si el controlador hace algo raro.
2. **¿Cuándo barre las 20 recetas?** (a) Al abrir el puente + cada 60 min en reposo + lectura pasiva siempre; (b) solo
   al abrir el puente + a mano. **Recomiendo (a) después de la semana a mano.** La lectura pasiva ya cubre lo que el
   plantista abre.
3. **¿Indumix se abre en algún otro equipo** (otra PC, una tablet, un panel en el tablero)? Si **no**, el diseño cubre
   todo. Si **sí**, recomiendo que el barrido automático corra solo en una ventana fija sin gente en RECETAS (p. ej. al
   abrir el puente a la mañana) y el resto a mano. **Esta respuesta cambia 18.2.**
4. **Aviso de humedad:** (a) solo en la pantalla; (b) pantalla + campanita a Juan una vez por día y material cuando
   difiere más de 1,5 puntos. **Recomiendo (b)**: es lo que pediste el 04/11 (aviso si no se cargó la humedad).
5. **Corrimiento:** cuando el reporte contradice una unión automática, ¿re-unir solo (si hay un único despacho con ese
   remito) o solo avisar? **Recomiendo re-unir solo** en ese caso y avisar en los demás; lo que eligió una persona no se
   toca nunca.
6. **Orden de instalación:** **recomiendo fase 4a ya** (no escribe nada y trae humedad, alarmas y la lectura pasiva), y
   la prueba con planta parada **antes** de terminar las 2 semanas de sombra (un sábado o antes de arrancar el día), así
   el sombra mide la receta con datos reales.
7. **v3:** se saltea (el v4 la incluye) y el v2 queda como respaldo en la barra de Edge. **Recomiendo sí.**

## Decisiones de Bautista (23/12/2026)

Mandan sobre la sección 18 y sobre lo anterior.

1. **Sin Egacom: ACEPTADO.** La condición para escribir índices es la prueba con planta parada (P1–P8) con Bautista
   presente y una semana de barrido de recetas **solo a mano** («Leer las 20 recetas ahora»).
2. **Barrido automático: ACEPTADO, después de esa semana.** Al abrir el puente y cada 60 min en reposo; la lectura
   pasiva (sin escribir) va siempre. Hasta entonces la configuración baja `barrido_cada_min: 0` (solo a mano); pasar a
   60 es un cambio de una constante y un deploy, sin tocar el script ni el marcador.
3. **Indumix NO se abre en ningún otro equipo ni panel: solo en la PC de la planta.** El diseño de 6.3 cubre todo. La
   detección de la pantalla abierta (`pantallaIndumix`) queda igual, como defensa.
4. **Aviso de humedad: ACEPTADO (b).** Pantalla + campanita a Juan una vez por día y material cuando difiere más de 1,5
   puntos.
5. **Reporte que contradice una unión automática: recomendado (Bautista pidió que se lo expliquemos mejor; puede
   cambiar).** Se re-une solo si hay un único despacho con ese remito; si no, se avisa (queda sin despacho y aparece
   «¿Qué camión es?», como 9.3). Lo que unió una persona o la «Próxima carga» no se toca nunca. Queda detrás de una
   constante fácil de ajustar (re-unir / solo avisar).
6. **Orden de instalación: ACEPTADO.** Fase 4a ya (llaves apagadas) y la prueba con planta parada antes de que terminen
   las 2 semanas de sombra.
7. **v3: se saltea. ACEPTADO.** El v2 queda de respaldo en la barra de Edge.

**Para más adelante (NO entra en esta rama):** en la etapa B Bautista quiere que el sistema escriba las recetas en
Indumix en vez de mantener 20 fijas (Indumix guarda solo 20 y hay que ir borrando). Va en otra especificación. En esta
rama el puente **nunca** escribe `Receta_Editar.*` ni `beReceta`.

## Intervenciones manuales y cortes (Bautista, 23/12/2026)

Pedido: cuando se corta la luz o se interrumpe un ciclo, los operarios cargan a mano (abren compuertas para agregar
arena, cemento o agua extra, suspenden, paran). Tiene que quedar registrado por carga.

**Regla dura, para todas las etapas (A, B y C):** el sistema **nunca** puede impedir ni demorar que se accione un botón
o una compuerta de Indumix o del PLC. El puente solo lee (salvo los dos índices de pantalla de 6.1, y solo en reposo
seguro); no hay ninguna escritura, bloqueo ni confirmación que se interponga entre el operario y la planta. Si el puente
ve movimiento (cualquier variable del núcleo, una balanza, el agua extra), corta lo que esté haciendo y espera.

1. **Eventos, con hora y con la carga si la hay** (`cargas_eventos.carga_id` = la carga del contador):
   - ya existían (v2/v3) y se reusan: `suspendida`, `reanudada`, `pb_inicio`, `pb_parada`, `contador_reinicio`,
     `puente_arranco`. En el v4, `pb_*` lleva el contador de la carga abierta y el servidor une a su carga los
     `suspendida`, `reanudada`, `pb_parada`, `alarma*` y `manual` que traen contador;
   - nuevos: `indumix_corte` (Indumix no responde ≥ 10 s: corte de luz o de red) e `indumix_vuelve` (con la duración),
     los dos con la carga abierta si la había;
   - `manual`: cambio sostenido (dos lecturas) de una variable del grupo `manual` (hoy `@GV.Caudal_Agua_Extra`), o un
     cambio de una balanza (`pesos`, `Receta.PD_O*` cuando se identifiquen) **fuera de un ciclo o con la carga
     suspendida** (posible carga a mano). Lleva `variable`, `de`, `a` y `momento` (`cargando`, `suspendida`, `libre`).
     Una balanza que cambia menos de 5 unidades no cuenta (ruido); como mucho un evento por variable cada 30 s;
   - agua extra del reporte (`CAguaExt`) como hoy, en `cargas_agua_extra`.
2. **Carga «con intervención manual»**: se calcula al vuelo (sin migración) con `intervencionesDeCarga()` de
   `lib/carga/manual.ts` (suspensión, PARAR, corte de Indumix, cambio manual, agua extra), con el detalle (qué, cuándo,
   cuánto si se sabe). Se ve en Carga (etiqueta «Manual» en la tarjeta) y en la Auditoría (bandera «Intervención
   manual»).
3. **Modo sombra** (decisión de la revisión, reemplaza lo anterior: esta rama sí toca `lib/carga/sombra*.ts`):
   - suspender/reanudar y el agua extra son **solo una etiqueta** «manual»: la carga sigue en el % y en «del sistema»;
   - un **corte de Indumix, PARAR o una balanza que se movió a mano** sacan del % (y de «del sistema») **solo el campo
     m³** de esa carga (los m³ de Indumix pueden no ser los de la orden), no la carga entera; el resultado se sigue viendo;
   - el resumen del día muestra el acierto con todas y **sin las cargas con intervención**, para comparar;
   - `efectoEnSombra()` de `lib/carga/manual.ts` y `conIntervencion()` de `lib/carga/sombra.ts`.
   - **Efecto sobre las cargas ya medidas con el v2** (prueba en curso): el v2 no manda eventos de intervención, así que
     no cambian, salvo las que tienen agua extra (del reporte o del sistema): antes quedaban en un grupo «manual» fuera
     del %, ahora vuelven al % con la etiqueta. Puede bajar o subir el acierto de esos días; ninguna carga queda fuera.
   En la Auditoría y en el reporte de `/carga`, la bandera «Intervención manual» **no** incluye el agua extra (ya tiene
   su bandera «Agua extra»; revisión M7).
4. **Descubrir variables de modo manual o de salidas** (compuertas, roscas, válvula de agua), solo leyendo: «Descubrir»
   del diagnóstico marca aparte los nombres que parecen manuales (`manual`, `compuerta`, `valvula`, `rosca`, `caudal`,
   `extra`…) y «Puente · escuchar» se corre mientras el operario aprieta los botones manuales (en la prueba con planta
   parada, P1–P8). Lo que aparezca se suma al grupo `manual` de `VARIABLES_EXTRA` (cambio de configuración, sin tocar
   el script).
5. **Freno de escrituras:** `reposoSeguro` además exige todos los `PB_*` en 0 y ningún evento `manual` en los últimos
   30 min.

## Revisión del 23/12/2026 (antes de instalar el v4)

El v4 no se puede cambiar una vez instalado (huella): todo lo de la revisión entró antes. Resumen de lo que cambió
respecto de las secciones de arriba (el detalle está en cada sección):

| Hallazgo | Qué quedó |
|---|---|
| B1 | Barrido y reportes fuera del tic (6.4.6); tope del barrido 90 s |
| B2 / B3 | Restaurar siempre que se intentó escribir, «no se aplicó» ≠ persona, doble verificación; `verificado: false` frena y avisa (6.4.3) |
| I1 / M5 | Corte a 2,5 s de escrituras y GET de Descubrir; Descubrir solo `.htm`/`.html`/`.js` |
| I2 / M1 / M2 / M3 | Lista blanca de pantallas, `Proceso` y `PB_INICIO` releídos en el turno, reloj monotónico, configuración < 2 min (6.2) |
| I3 | «Leer las 20 ahora» vence a los 10 min con 1 reintento |
| I4 | Lectura pasiva solo de lo guardado |
| I5 | Puente falso en modo «solo avisar» contra el puesto real (abajo) |
| I6 / I7 | Sombra: intervenciones como etiqueta, m³ fuera solo con corte/PARAR/balanza; receta sin horas = no evaluable (16) |
| M4 | Índice movido guardado en `localStorage` y restaurado al volver a abrir |
| M6 | «Última lectura de recetas» y alertas de humedad del falso marcadas como del falso |
| M7 | Agua extra sin doble conteo (9.4) y sin bandera «Intervención manual» repetida |
| M9 | La ruta de recetas no recalcula bloqueos con el puesto en lectura |
| M10 | Avisos del puente (índice sin restaurar o sin verificar, humedad) a los usuarios con **Carga · editar** (`puedeCon`), no por nombre |
| 2ª · I-A | Vacío, no numérico o sin la variable = lectura fallida (nunca «persona»): relee, restaura; `restaurado: null` también avisa |
| 2ª · I-B | La Auditoría arma el agua extra con `origen` y `carga_id` (`extrasDeCargas`) y usa `litrosAguaExtra` en la columna y el Excel |
| 2ª · I-C | Recetas del falso contra un puesto real: solo avisar (sin versiones, alertas, avisos ni recomparar); sus envíos no cuentan para los topes ni la primera lectura del real |
| 2ª · M-1 / M-2 | Restaurar no relee Proceso/PB_INICIO; un pendiente se restaura aunque la llave esté apagada |
| 2ª · M-3 | Destinatarios del puente: respaldo a los gerenciales activos |
| 2ª · M-4 | Sombra, «Manual» de /carga y la lista de agua extra sin repetir la misma agua («no se suma») |

**Puente falso contra el puesto real (I5):** las cargas del falso no escriben `dispatch_id` en despachos reales: dejan
un evento `union` con `modo: "solo_aviso"` («habría unido a X»); solo se unen de verdad a despachos con
`is_test_dispatch = true`. El falso no usa ni consume la «Próxima carga» real (anota cuál habría usado), no corre
`sincronizarAlertasReceta` ni `recalcularBloqueos`, y sus alertas de carga sin despacho salen marcadas y sin posibles.
Sus recetas contra un puesto real tampoco se guardan: la ruta valida y responde `habria_guardado` (contra el simulador
se guardan como siempre).
`--limpiar` vuelve a comparar las recetas del puesto (`sincronizarAlertasReceta`) después de borrar las del falso; para
eso necesita el loader de alias y la clave de servicio (lo dice el encabezado del script).

