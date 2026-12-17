# Programación · Día: camiones compartidos por viaje y traslados entre plantas (16/12/2026)

Spec del arquitecto, **con las respuestas del dueño del 16/12 ya incorporadas** (sección 14). Rama
`feat/programacion-dia-camiones` (desde `origin/main`). Pasa al sistema el boceto «Camiones por pedido» aprobado el
16/12, más el selector **Canning · Hudson · Ambas**, los **traslados entre plantas por camión** y la **prioridad fuerte**.
**Repo público:** ni en código, ni en pruebas, ni acá van clientes, obras, patentes, choferes ni montos reales
(ejemplos: «obra A», «camión 1», «8 m³ por viaje»).

**Sin cambios de schema** (sección 9). Solo con el interruptor de funciones nuevas (`ve`), como toda la vista Día.
Sin el interruptor no cambia nada. **Plazo:** el dueño lo prueba en el preview el 17/12; qué entra ese día y qué al
siguiente, en la sección 12.

## 0. Qué hay hoy (relevado en `origin/main`)

| Pieza | Qué hace | Dónde |
|---|---|---|
| Pestaña «Día · ordenar camiones» | `ProgramacionTabs` → `ProgramacionDia` | `components/programacion-tabs.tsx` 36–39 |
| Vista Día con `ve` | Solo `RepartoCamiones` (las **dos plantas juntas**) + gerenciador. El selector de planta de arriba **se oculta** con `ve` (`{!ve && <Select>}`, l. 408); hay **otro** dentro de «Tiempos y camiones», solo para los tiempos (l. 447) | `components/programacion-dia.tsx` |
| Bloque del día | Tabla por pedido, hora y método editables, escenarios «+1/+2», **editor del reparto** (por camión: Sale hoy · Arranca en · Pasa a la otra planta a las HH:MM · Duerme en, l. 690–746), línea de traslados (`lineaTraslados`), línea de la noche (`textoNoche`: «A la noche quedan los 3 en Canning»), diagrama, Guardar y confirmar, 👍, mail | `components/reparto-camiones.tsx` |
| Reparto entre plantas (ya guardable) | `reparto_camiones`: por fecha y camión, `sale`, `tramos` `[{plant_id, desde "HH:MM" = llegada}]` (el primero sin hora = **arranca**; cada otro = **traslado**), `duerme_plant_id` (**termina**), `origen` sugerido/a_mano. Se escribe solo con `guardar_reparto_dia` (todo o nada, valida, Actividad). Traslado A↔B en `traslados_plantas` (min, km, L). Migración `202611041900_reparto_camiones.sql` (+ `202611051200`) | `lib/reparto.ts` 1266–1351 |
| Sugerencia de traslados y noche | `tramosDe` deduce arranque y traslados de los viajes; `dondeDuermen` (se queda donde termina, salvo que mañana a una planta le falten); `ventanasCamion` hace respetar los tramos de un reparto guardado o editado | `lib/reparto.ts` |
| Carga y armado del día | `leerDatosDia` + `armarVistaDia` (puro). **Los usan la pantalla, el mail del armado y el JSON para el WhatsApp de Concretus** | `lib/reparto-dia.ts`, `lib/armado-dia*.ts` |
| Motor del día | `armarDia`: paso 1 camiones mínimos, paso 2 **pedido por pedido** con `planificar()`, **paso 3 la bomba no espera** (le saca camiones a un directo que se superpone, nunca lo deja en 0; costo del día = minutos de atraso con la bomba ×2, después traslados), paso 4 tramos/traslados, paso 5 dónde duermen | `lib/reparto.ts` 461–507 |
| Tiempos | Ida: pedido > GPS de la obra desde esa planta > obra > 30. Descarga: pedido > GPS obra > planta. Carga + espera en planta. **Vuelta = ida.** Sin márgenes | `lib/viajes.ts`, `lib/gps-viajes.ts` |
| Guardar y confirmar | Horas → `scheduled_arrival_time`; métodos; **reparto → `reparto_camiones`**; **viajes con su camión → `viajes` (origen `plan_dia`)**; 👍 | `lib/programacion-acciones.ts` |
| Camiones del día | `mixers` activos sin `status` `maintenance`/`unavailable` (taller) | `lib/reparto-dia.ts` 223 |
| Despacho (plantista) | Lee los `viajes` guardados; no usa el motor del día | `components/despacho/despacho-tablero.tsx` |
| Gerenciador | Un pedido con los camiones elegidos (`planificar()`) | `components/gerenciador-viajes.tsx` |

**Lo que cambia de fondo:** hoy el día se arma **pedido por pedido**; el boceto arma **viaje por viaje** (en cada paso
sale el viaje del pedido que tiene que salir antes de planta). Es un motor nuevo **dentro de `armarDia`**, no una
pantalla aparte. Los traslados, el arranque y la noche **ya existen**: se reutilizan y se hacen visibles.

## 1. Objetivo

Que la vista Día reparta los camiones de las dos plantas **viaje por viaje**, sugiera **dónde arranca cada camión,
cuándo se traslada y dónde termina** para cumplir mejor los horarios, y muestre por pedido si llega a horario, cuánto
espera la obra y a qué hora conviene mover un pedido. Lo que se toque a mano manda.

## 2. Alcance

1. **Motor por viaje** en `lib/reparto.ts`, reemplazando el paso 2 de `armarDia` (mismas entradas y salidas: lo usan
   la pantalla, el mail, el JSON de Concretus y «dónde duermen»). **Un solo armado para las dos plantas.**
2. **Tiempos** del boceto y **perfiles** Medios / Recomendados / Seguros.
3. **Prioridad por pedido: normal (desempata) o fuerte (no cede camiones).**
4. **La bomba no espera**, adaptada al motor por viaje (D3).
5. **Reparto entre plantas sugerido** (arranque, traslados con hora, dónde termina) buscando el mejor cumplimiento de
   horarios de las dos plantas; editable y forzable por camión.
6. **Selector Canning · Hudson · Ambas** arriba de la vista Día (reemplaza los dos selectores de planta).
7. **Pantalla del boceto** + **resumen y edición por camión** en Ambas + **traslado como tramo propio** en el gráfico.
8. **Guardar y confirmar** el de hoy (con el reparto de cada camión) + último ingreso en la obra; prioridad y perfil
   solo en la Actividad.

## 3. Fuera de alcance

- Escenarios de días reales, perfil «Los de ese día (GPS)», tabla «Plan contra lo que pasó» (fase 2).
- Vuelta medida por obra con el GPS y «en planta» medido por planta (fase 2; la tabla 15/22/25 vale para las dos).
- `generarViajes` / `regenerarViajesPedido`, el gerenciador y el tablero de Despacho siguen con `planificar()` (riesgo R2).
- Escenarios «+1/+2» en la pantalla (los reemplaza «Alquilado»); el mail los sigue usando (`escenarioConMas`).
- La vista Día sin el interruptor. `reception_hours_start`. `construction_sites.unload_time_minutes` (sigue sin usarse).
- Más de dos plantas a la vez (el traslado es uno: `traslados_plantas` entre las dos).

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Se reemplaza el paso 2 de `armarDia`** por el armado por viaje; el paso 3 se reescribe (D3); pasos 1, 4 y 5 quedan. `planificar()` no se toca | Un solo motor para pantalla, mail y WhatsApp | Motor nuevo al lado (dos motores, números distintos) |
| D2 | **Un solo armado para las dos plantas**; Canning / Hudson / Ambas son **vistas**. Cada planta carga de a uno (sus `bocas_carga`); los camiones se comparten con el traslado | Un camión que hace un pedido en una planta, carga en la otra y vuelve tarde solo se representa bien si las dos comparten el armado | Un plan por planta |
| D3 | **La bomba no espera (se mantiene).** El mecanismo de hoy (topes de camiones por pedido) no existe en el armado por viaje; queda así: (a) la clave del viaje de un pedido con bomba se adelanta `bonusBomba` = 20 min (le gana el camión a un directo que lo necesita casi a la vez); (b) en el costo del día (sugerencia, 5.6) y en el cartel (5.5) el atraso de un pedido con bomba pesa ×2, como hoy; (c) se mantiene el aviso «La bomba de X va a esperar»; (d) un pedido nunca queda en 0 camiones si hay alguno (el armado por viaje no saca camiones) | Pedido del dueño: no sacarla | Sacarla (el boceto); topes por pedido (no encajan en el armado por viaje) |
| D4 | m³ por viaje con `repartirM3` (9 = 5 + 4) y descarga proporcional (`descargaDe`, mín. 5) | Reglas del 18/11 y 08/10 | Las del boceto |
| D5 | «A horario» = hasta `tolerancia_puntualidad_min` de la planta (hoy 15) | Campo existente | Constante |
| D6 | Primera carga **06:00 fija** | Pedido del dueño | `jornada_inicio` |
| D7 | **Corte = `construction_sites.reception_hours_end`** («Recibe hasta»); null = sin corte. El ±15 se guarda en la obra con Guardar y confirmar | Es un dato de la obra; sin schema | Columna por pedido |
| D8 | **Prioridad por pedido: ninguna / normal / fuerte**, varias a la vez; ninguna por defecto. **Normal** desempata (−10 en la clave). **Fuerte** = no cede camiones: los pedidos fuertes se arman **primero, entre ellos**, con todos los camiones; sus viajes quedan fijos y el resto se arma alrededor (5.3). No se guarda: va en la Actividad | Pedido del dueño («hacelo todo») | Una sola prioridad (boceto) |
| D9 | Perfil por defecto Recomendados; no se guarda (Actividad) | Lo que se guarda es el plan | Guardarlo |
| D10 | «Alquilado» = camión ficticio (prefijo `escenario-`, 8 m³, desde 06:00, en la planta de la vista; en Ambas, la que el reparto sugiera). **Con Alquilado prendido no se guarda** (`TEXTO_ESCENARIO`: «Cargá el camión alquilado en Camiones, con su patente, para guardar») | Misma regla que los escenarios de hoy | Guardar viajes sin camión |
| D11 | **Lo guardado manda:** los viajes pendientes `plan_dia` y el reparto guardado se usan tal cual al abrir el día y en el mail; un toque en la pantalla rearma en vivo | Prioridad, perfil y Alquilado no se guardan: si el mail rearmara, diría otra cosa | Rearmar siempre |
| D12 | **Un solo selector** (Canning · Hudson · Ambas) arriba; «Tiempos y camiones» toma esa planta; en Ambas dice «Elegí Canning o Hudson arriba para ver o cambiar sus tiempos» | No tener dos selectores | Dejar el interno |
| D13 | **Reparto entre plantas en `reparto_camiones` (lo que existe)**: arranca = primer tramo, traslado = cada tramo siguiente con su hora de llegada (la pantalla muestra la de salida = llegada − traslado), termina = `duerme_plant_id`. `origen` pasa a ser **por camión** (`a_mano` si ese camión se tocó) | Ya está, con validación y Actividad; sin schema | Tabla nueva |
| D14 | **Sugerencia del reparto = la mejor de un conjunto de candidatos** (5.6), con costo [atraso total con la bomba ×2 + esperas + cortes, después cantidad de traslados]. No es el óptimo matemático; nunca es peor que «cada camión donde amaneció, sin traslados» | Pedido del dueño: «lo óptimo en tiempos» para las dos plantas, con un cálculo que tarde < 1 s | Óptimo exacto (inviable en el navegador) |

## 5. Motor (`lib/reparto.ts`)

### 5.1 Reglas (en `REGLAS_REPARTO`, un solo lugar)

```
primeraCarga: "06:00"
enPlanta: [{ hastaM3: 4, min: 15 }, { hastaM3: 7, min: 22 }, { hastaM3: Infinity, min: 25 }]   // las dos plantas
cargaMinima: 5
vueltaFactor: 0.87
bonusPrimerViaje: 60, bonusPrioridad: 10, bonusBomba: 20
esperaAmbar: 8                 // espera promedio por camión: < 1 verde, < 8 ámbar, ≥ 8 rojo
pesoBomba: 2
maxCambios: 3                  // traslados por camión en el día (ya existe)
perfiles: {
  med: { nombre: "Medios",       planta: 0, viajeF: 1,    primero: 0,  obra: 0, intervaloF: 1 },
  rec: { nombre: "Recomendados", planta: 0, viajeF: 1,    primero: 10, obra: 0, intervaloF: 1.1 },
  seg: { nombre: "Seguros",      planta: 7, viajeF: 1.15, primero: 15, obra: 5, intervaloF: 1.1 },
}
```

`REGLAS_REPARTO.bomba/directo` (corteMax/demoraMax) quedan para el gerenciador (`alcanza`).

### 5.2 Tiempos de un viaje (`tiemposViaje`, pura)

| Tiempo | De dónde sale (en orden) |
|---|---|
| **En planta** (de que empieza a cargar a que sale) | tabla por m³ del viaje + `perfil.planta` |
| **Carga** (boca ocupada) | `round(t_carga_min × m³ / 8)`, mín. 5, nunca más que «en planta» |
| **Ida** | `viajeMinDe(p)` (pedido > GPS obra desde la planta de carga > obra > 30) × `viajeF`; viaje 1 sin despachados: + `perfil.primero` |
| **Ubicarse en obra** | `perfil.obra` |
| **Descarga** | `descargaDe(p, m3, prm)` |
| **Vuelta** | `round(ida sin margen × 0,87 × viajeF)` a la planta de carga; si su próxima carga es en la otra planta: `round(ida GPS de la obra desde esa planta × 0,87)` si existe, si no vuelta + traslado |
| **Intervalo al siguiente** | `espaciado_min` del pedido; si no, `round(descarga × intervaloF)` |
| **Corte** | `reception_hours_end` (o el cambiado en pantalla); null = sin corte |

No se usan en el día: espera en planta (la reemplaza la tabla), lavado (0), `jornada_inicio`. Sigue el aviso «termina
después del fin de jornada» (`jornada_fin`).

### 5.3 Armado por viaje (`armarPorViaje`, puro; port de `armar()` del boceto)

Entrada: `EntradaDia` + `perfil`, `prioridades` (pedido → `normal`|`fuerte`), `cortes`, `llegadas` opcionales y
`cruzar` (sí/no, 5.6). Por pedido pendiente: `entradaPedido` y `repartirM3`. Estado por pedido: `need` (= llegada),
`hechos`, `fin`, `esperaTotal`, `primer`, `tardeCorte`.

**Pasada 1 (solo si hay fuertes):** se arman solo los pedidos fuertes, con el mismo procedimiento y todos los
camiones. Entre los camiones que pueden empezar a la hora justa, se elige **el ya usado** (menos camiones tomados).
Sus viajes quedan fijos. **Pasada 2:** el resto, con los fijos como ocupados.

En cada pasada, mientras quede algún viaje y algún camión:
1. **Próximo viaje:** el de menor clave `need − enPlanta − ida(n) − obra − (primer viaje sin despachados ? 60) − (prioridad normal ? 10) − (bomba ? 20)`.
2. **Camión:** de los que pueden cargar en la planta del pedido (5.6), el que puede **empezar antes**:
   `inicio = primer momento ≥ max(libre en esa planta, need − (enPlanta + ida + obra))` sin pisar sus ventanas
   (`ventanasCamion` + `primerLibre`: tramos, fijos, traslado, «hoy desde ahora», ficticio). Empate: el que se liberó
   antes (boceto); después, el que ya está en esa planta; después, patente. Capacidad ≥ m³ (o la mayor).
3. **Carga:** `cargaIni = max(inicio, boca libre de esa planta)` (con `bocas_carga`; se recontrola el camión).
4. `sale = cargaIni + enPlanta`; `llega = sale + ida`; `desIni = max(llega + obra, need)`; `fin = desIni + descarga`;
   primer viaje que llega después del corte → `tardeCorte`.
5. Viaje 1: `primer = desIni`; si no, `esperaTotal += max(0, desIni − need)`.
6. `need = desIni + intervalo`; el camión queda libre en `fin + vuelta` en la planta que corresponda.
7. Sin camión posible antes de las 36 h: los viajes que faltan quedan sin armar («sin camiones»), sin colgarse.

Viajes fijos (despachados, gerenciador, `plan_dia` si manda lo guardado, fuertes de la pasada 1): ocupan camión y boca
(desde `hora_carga`, la carga con sus m³, nunca más que `hora_salida`).

Salida: `ResultadoDia` de siempre. `ViajeDia` suma `finCarga`, `inicioDescarga`, `margen`, `esperaPlanta`,
`esperaObra`, `otraPlanta`. `ResultadoPedido` suma `primeraLlegada`, `esperaProm`, `tardeCorte`, `corte`, `prioridad`;
`necesarios` = `ceil(ciclo / intervalo)`; `filas` como hoy (`hora_carga` = inicio de «en planta»). `tramos` y
`traslados` con `tramosDe` (o los del reparto vigente, `tramosDeReparto`), como hoy.

### 5.4 Estado del pedido (`estadoPedido`; lo usan pantalla, mail y JSON)

En orden: sin viajes → rojo «sin camiones»; `tardeCorte` → rojo «el viaje N llega HH:MM, después del corte de la obra
(HH:MM)»; 1.er camión más de `tolerancia` tarde → rojo «1.er camión HH:MM (X min tarde)» (+ «· espera ~N min por
camión»); espera promedio < 1 → verde «sin esperas»; < 8 → ámbar «la obra espera ~N min por camión»; si no, rojo.
Pedido con despachados: sin el control del 1.er camión. Con bomba y no verde: además el aviso de hoy «La bomba de X va a esperar».

### 5.5 Opciones (`opcionesHora`, pura; port del bloque «propuesta»)

- `solo[i]`: el pedido solo, mismos camiones. `mal(i)`: espera > solo + 1, o tarde > max(tolerancia, solo + 5), o corte que solo no tiene.
- Candidatos a mover: los de la **vista**, **sin prioridad (ni normal ni fuerte)**, mal, del más perjudicado
  (`peso` = 1000 si corte + tarde de más + espera de más × viajes; **×2 con bomba**). Si solo están mal pedidos con
  prioridad: los otros, del más tarde al más temprano.
- Mejor hora: cuartos de hora desde la pedida + 15 hasta su corte con todo bien; si no hay, la de menor peso total
  (pedida − 3 h … corte) que mejore al menos 1.
- Devuelve `{ otro, filas, niSolo, porPrio, bien }`. Se evalúa sobre todos los pedidos del día; se ofrecen los de la vista.

### 5.6 Reparto entre plantas: sugerencia y lo que se fuerza

- **Dónde está un camión:** planta de su último viaje; si no, donde arranca (tramo 1 del reparto vigente); si no,
  donde amanece (`amanecer_camiones` / reparto de ayer); null = cualquiera, sin traslado.
- **Con reparto editado o guardado:** cada camión carga solo dentro de sus tramos (`ventanasCamion`, como hoy). Si se
  tocó un camión, los demás quedan con su tramo sugerido (se edita sobre lo vigente, como hoy).
- **Sugerencia** (`sugerirReparto(entrada)`, pura): se arma el día con cada candidato y se queda el de menor costo
  [Σ peso de 5.5 con la bomba ×2, cantidad de traslados]:
  1. cada camión donde amanece, **sin cruces** (la base: la sugerencia nunca es peor que esto);
  2. lo mismo **con cruces**: en el paso 2 de 5.3 entran también los camiones de la otra planta, libres en esta a
     «vuelta + traslado» (o directo desde la obra), y se elige el que empieza antes, con empate al que ya está;
  3. **(fase del 18/12)** búsqueda local sobre el arranque: para cada camión, probar que arranque en la otra planta
     (con el traslado de las 06:00), con y sin cruces; se acepta si baja el costo; hasta que ninguno mejore (tope 30
     vueltas, < 1 s con 7 camiones y 10 pedidos). Como máximo `maxCambios` traslados por camión.
  Los tramos del candidato ganador salen de sus viajes (`tramosDe`) y la noche de `dondeDuermen` (como hoy): eso es el
  **reparto sugerido** (arranca · traslados con hora · termina).
- **El caso real** (un camión hace un pedido de su planta, carga en la otra para otro pedido y vuelve a su planta tarde):
  son viajes del mismo camión en plantas distintas, con un tramo de traslado; el boceto lo simulaba con `liberaCam`.
  Si la sugerencia no lo arma así, se fuerza a mano (6.2): «pasa a Hudson a las 10:30», y el motor respeta ese tramo.

### 5.7 Resumen por camión (`textoCamionDia`, pura; la usan la pantalla y, si se quiere, el mail)

«Camión 1: arranca Canning → 10:30 pasa a Hudson → termina en Hudson». Variantes: «… → 14:10 vuelve a Canning → termina
en Canning»; si duerme en otra planta que la del último tramo: «… → a la noche pasa a Canning»; «Camión 2: no sale»;
«Camión 3: en taller»; sin dato de dónde amaneció: «arranca: a confirmar». La hora es la de **salida** del traslado.
Marca «(a mano)» si ese camión se tocó. Debajo de todos, las líneas de hoy: `lineaTraslados` y `textoNoche`.

## 6. Pantalla

### 6.1 Selector de plan (`programacion-dia.tsx`, arriba de todo, con `ve`)

Botonera **Canning · Hudson · Ambas** (nombres de `plants`). Reemplaza al `<Select>` oculto (l. 408) y al de «Tiempos
y camiones» (D12). Se recuerda en `localStorage` (`programacion-dia-plan`); la primera vez, Ambas.

| | Canning / Hudson | Ambas |
|---|---|---|
| Pedidos | los de esa planta | todos, con pastilla de planta |
| Camiones | botones tocables (6.2) de los que pasan por esa planta | **resumen y edición por camión** (6.2) |
| Gráfico | carriles de esos camiones; lo que hacen en la otra planta, en gris «en Hudson»; traslados como tramo | todos los carriles; planta de cada viaje marcada; traslados como tramo |
| Cartel de opciones | mueve pedidos de esa planta | mueve cualquiera |
| Traslados, noche, mail, avisos | las líneas de hoy | igual |

### 6.2 Encabezado y camiones (`reparto-camiones.tsx`)

- Fila: «Guardar y confirmar» (lo de hoy) y «⋯» (Ordenar el día, Ver el mail, Descartar). El editor de hoy deja de estar
  escondido: pasa a ser el resumen por camión de Ambas.
- «Tiempos del plan»: Medios · **Recomendados** · Seguros, con la frase del boceto.
- **Canning / Hudson:** «Camiones del día (tocá para sumar o sacar)»: un botón por camión con patente y, debajo, la
  línea de 5.7 abreviada («10:30 → Hudson») o «en taller» (deshabilitado). Tocar uno que trabaja acá → no sale; uno que
  no sale o es de la otra planta → trabaja acá todo el día (`moverTodoElDia`). Al final, «Alquilado · a confirmar».
- **Ambas:** una fila por camión: tilde «Sale» · texto de 5.7 · controles **Arranca en** [Canning|Hudson] · por cada
  traslado «pasa a X a las [Hora24]» con [×] · «+ traslado» · **Termina en** [Canning|Hudson|a confirmar] · marca
  «sugerido» o «a mano» · «Volver a la sugerencia» (solo si es a mano). Son las acciones que ya existen
  (`setSale`, `setArranca`, `agregarCambio`, `setCambio`, `quitarCambio`, `setDuerme`) + `volverASugerencia(id)` (nueva:
  copia los tramos y la noche de ese camión desde `sugerido`). Cada cambio recalcula todo en el momento. Los avisos de
  edición de hoy (`avisosEdicion`: «pasa a Hudson a las 10:30 pero vuelve de obra A 11:05») van debajo de la fila.
  Al final, «Alquilado».
- Permiso: `editaReparto` (como hoy el editor). Sin permiso: solo lectura.

### 6.3 Pedidos (un bloque por pedido, como el boceto)

- Línea 1: punto de color, **obra**, botón de prioridad que rota **«dar prioridad» → «prioridad» → «prioridad fuerte» →
  sin prioridad** (chips de distinto tono; `title`: «desempata» / «no cede camiones»); a la derecha, chico, «último
  ingreso − HH:MM +» (±15; sin corte: «sin corte» con «+» que arranca en 18:00).
- Línea 2 (gris): cliente · m³ · fórmula · bomba/directo · m³ por viaje; en Ambas, pastilla de planta.
- Línea 3: «llega a obra − HH:MM +» (±5; se puede tipear: `Hora24`), «N viajes · termina **HH:MM**», estado (5.4).
  Sin `ajustaPedido`: sin ±. Controles de hoy, chicos: método, «Armar viajes / Viajes (N)», 👍.
- Desplegable **«Tiempos de este pedido»**: tabla de tramos (en planta, viaje con «el primer camión sale N min antes por
  las dudas», ubicarse, descarga de X m³, vuelta, **vuelta completa**, «para que la obra no espere: K camiones (uno cada
  N min)»), las líneas del `Detalle` de hoy y el gráfico del pedido solo. **Sigue abierto al recalcular.**

### 6.4 Cartel de opciones (`components/reparto-opciones.tsx`, nuevo)

Como el boceto: sin camiones → aviso; todo bien → verde; si no, ámbar con tabla Opción / Cómo queda cada pedido / botón:
«la hora pedida (así está)» y la mejor hora con **«Usar HH:MM»** → «Moviste **X** de HH:MM a HH:MM · Deshacer», sin abrir
opciones nuevas. Sin «a mitad de camino» ni «sumar camión» («para probar con un camión más, tocá Alquilado arriba»).
`niSolo` aparte.

### 6.5 Gráfico por camión (`components/reparto-grafico.tsx`, nuevo; reemplaza el diagrama de la pantalla)

- Un carril por camión (etiqueta: patente + planta donde arranca). Cada viaje: barra de la carga a la vuelta, **rayado =
  carga**, **oscuro = descarga** con el color del pedido, número de viaje.
- **Traslado = tramo propio** en el carril: bloque gris con borde punteado «→ Hudson» de la salida a la llegada (y el de
  las 06:00 si arranca en otra planta que donde amaneció). Detalle: «sale de Canning 10:30 · llega a Hudson 11:20 ·
  sugerido / a mano».
- **Planta de cada viaje:** borde izquierdo con el color de la planta (`ESTILOS_PLANTA`, teal / violeta) y su inicial
  antes del número; leyenda con plantas y pedidos. En Canning/Hudson, lo de la otra planta va en gris «en Hudson».
- Al final del carril, chico, «duerme en Hudson».
- Detalle al pasar el mouse, enfocar o tocar (se cierra al tocar afuera o mover la pantalla): obra · viaje n de N · m³ ·
  camión; carga (+ «esperó N min la planta»); sale (N min desde que empieza a cargar); llega (+ «a más tardar: incluye N
  min de margen»); descarga; vuelve a planta (+ «pasa por la otra planta»); «llega N min después de la hora pedida» /
  «la obra esperó N min a este camión».
- El mismo componente dibuja el del desplegable. El mail sigue con `bloquesDiagrama`.
- Celular: `overflow-x-auto` con ancho mínimo, detalle dentro de la ventana. Oscuro: clases `dark:`.

## 7. Guardar y confirmar (el de hoy)

1. Lo que ya hace: horas, métodos, **reparto de cada camión** (arranca, traslados con hora, termina → `reparto_camiones`
   con `guardar_reparto_dia`), viajes con su camión (`viajes`, `plan_dia`), 👍. Mismo cartel y Actividad.
   `repartoAFilas` manda `origen` **por camión** (D13).
2. **Último ingreso cambiado** → `construction_sites.reception_hours_end`, con Actividad («Recibe hasta 18:00 → 15:00
   (desde Programación)»); el texto del cartel lo suma.
3. Actividad del guardado: «Tiempos: Recomendados · prioridad fuerte: obra A · prioridad: obra B».
4. Con Alquilado: botón deshabilitado (D10).
5. Lo guardado manda (D11): `armarVistaDia` usa el reparto guardado (ya lo hace) y trata como fijos los pendientes
   `plan_dia` salvo con `rearmarPlan: true`, que la pantalla pasa con el primer toque o «Ordenar el día».

## 8. Archivos

| Archivo | Cambio |
|---|---|
| `lib/reparto.ts` | 5.1–5.7: reglas, `tiemposViaje`, `armarPorViaje` (con pasada de fuertes y bomba), `sugerirReparto`, `estadoPedido`, `opcionesHora`, `textoCamionDia`, `volverASugerencia` (puro), `repartoAFilas` con origen por camión; campos nuevos de `ViajeDia`/`ResultadoPedido`/`EntradaDia`. `armarDia` usa todo esto |
| `lib/reparto-dia.ts` | `SELECT_PEDIDOS_DIA` + `reception_hours_end`; opts `perfil`, `prioridades`, `cortes`, `alquilado`, `rearmarPlan`; fijos `plan_dia` |
| `lib/programacion-acciones.ts` | `planGuardarYConfirmar`: cortes, Alquilado, texto, Actividad; `guardarCorteObra` |
| `components/programacion-dia.tsx` | Selector de plan, planta de «Tiempos y camiones» |
| `components/reparto-camiones.tsx` | Hook: vista, perfil, prioridades, cortes, alquilado, abiertos, `moverTodoElDia`, `volverASugerencia`. Render: 6.2 (botones / filas por camión), 6.3; salen los escenarios +1/+2 |
| `components/reparto-opciones.tsx` **(nuevo)** | 6.4 |
| `components/reparto-grafico.tsx` **(nuevo)** | 6.5 |
| `lib/__tests__/reparto-por-viaje.test.mjs` **(nuevo)** | Sección 10; se suma a `test:reparto` |
| `lib/__tests__/reparto.test.mjs`, `armado-dia.test.mjs` | Se rehacen los casos de `armarDia` con horarios del motor viejo; siguen los de `planificar`, `planDelDia`, traslados, reparto editado y noche |
| `docs/migracion-loop/README.md` | Registro: D1–D3, D8, D14 |

**No se tocan:** `lib/planificador.ts`, `lib/viajes.ts` (salvo exportar algo), `lib/gps-viajes.ts`, gerenciador,
`despacho/*`, `dispatch-scheduling.tsx`, `programacion-tabs.tsx`, `lib/armado-dia*.ts` (solo reciben números y textos
nuevos), la función `guardar_reparto_dia`.

## 9. Base de datos

**Sin schema.** Arranque, traslados y final del día ya se guardan por camión y fecha en `reparto_camiones` (tramos con
hora + `duerme_plant_id` + `origen`), con `guardar_reparto_dia`, que ya acepta `origen` por fila. La tabla está en
producción (figura en `202611241900_seguridad_rls.sql`); si no respondiera, la pantalla deja ver y no guardar el
reparto, como hoy. Se escriben columnas que existen: `scheduled_arrival_time`, `viajes`, `reparto_camiones`,
`confirmado_*` y `construction_sites.reception_hours_end` (la seguridad ya lo permite con `programacion.editar`, l. 514).

**Datos ya cargados:** ningún dato se modifica al publicar. Las 170 obras tienen corte 18:00 por defecto: casi nunca
marca nada hasta que alguien lo baje. Los repartos guardados antes siguen valiendo (mismo formato); los que tienen
`origen` igual para todos los camiones se leen igual. Un día guardado antes de publicar se ve como se guardó, hasta tocar algo.

Prioridad y perfil no se guardan (decisión del dueño): solo quedan en la Actividad.

## 10. Pruebas (`lib/__tests__/reparto-por-viaje.test.mjs`, datos genéricos)

Barrido como `test-boceto.js` (perfiles × 1 a 4 camiones × sin/normal/fuerte × llegadas de 06:00 a 12:00 cada 45 min
para obra A y de 06:00 a 15:00 para obra B; un día de 4 pedidos con el último corrido −60/0/+60/+120; **y el mismo
barrido con los pedidos en dos plantas, traslado 50 min, con y sin cruces**). En cada escenario:
1. Por planta, las cargas no se pisan (`bocas_carga` = 1).
2. Ningún camión en dos cosas a la vez; entre viajes en plantas distintas, al menos el traslado (o la vuelta directa).
3. Por pedido: viajes de `repartirM3`; suma de m³ = pendiente; cada viaje en (0, m³ por viaje]; descargas en orden sin
   pisarse; la primera no antes de la hora pedida; `fin` = fin del último.
4. Por viaje: `sale = carga + enPlanta`; `llega = sale + ida` (margen solo en el 1); descarga ≥ llega + ubicarse;
   `fin = descarga + desc`; vuelta según 5.2.
5. Corte: se marca el **primer** viaje que llega después, y nada si ninguno.
6. Sin camiones no arma viajes y no se cuelga; un pedido sin camión posible queda «sin camiones» y los demás se arman.
7. **Fuerte:** los viajes de un pedido fuerte son iguales a los de ese pedido solo con los mismos camiones (horas).
   **Normal:** solo cambia algo cuando las claves empatan. **Bomba:** con un directo que necesita camión hasta 20 min
   antes, el camión va a la bomba.
8. Bonus del primer viaje; Medios ×1, Recomendados ×1,1; `espaciado_min` gana; Seguros +7 en planta y ×1,15.
9. **Reparto con traslado forzado** («pasa a B a las 10:30»): ningún viaje del camión carga en A después de las 10:30
   ni en B antes de 10:30 + traslado. **Sugerencia:** su costo ≤ el de «cada camión donde amaneció, sin cruces».
10. `textoCamionDia`: los cinco formatos de 5.7.
11. `opcionesHora`: todo bien → sin filas; mal → dos filas, la mejor en cuarto de hora y ≤ corte; no mueve pedidos con
    prioridad; `niSolo`.
12. Lo guardado manda: con `plan_dia` y sin `rearmarPlan`, `armarVistaDia` devuelve esos viajes; con, los rearma.
13. Siguen en verde `test:reparto` (lo que no es `armarDia`), `test:armado` (números nuevos), `test:gps`, `test:despacho`,
    `test:programacion`, `test:pantallas`. `tsc` sin errores nuevos; borrar `.next` y `next build --webpack`.

## 11. Criterios de aceptación (preview, con el interruptor)

1. **Número exacto** (prueba pura): planta con `t_carga_min` 12; obra A, 16 m³, 8 por viaje, ida 20 (vuelta 17),
   descarga 25, directo, llega 08:00, Recomendados, sin otros pedidos. **2 camiones:** viaje 1 carga 07:05, sale 07:30,
   llega 08:00, descarga hasta 08:25; viaje 2 carga 07:43, llega 08:28, termina **08:53**, «sin esperas». **1 camión:**
   viaje 2 carga 08:42, llega 09:27, termina **09:52**, rojo «la obra espera ~59 min por camión».
2. Un solo selector de planta (Canning · Hudson · Ambas) arriba de todo.
3. **Ambas:** cada camión tiene su fila «Camión N: arranca X → HH:MM pasa a Y → termina en Y» con la marca «sugerido».
   Cambiar dónde arranca, la hora del traslado o dónde termina recalcula en el momento y la fila pasa a «a mano»;
   «Volver a la sugerencia» la deja como estaba. Forzar «pasa a Hudson a las 10:30» hace que el camión no cargue en
   Canning después de esa hora.
4. En el gráfico el traslado se ve como un tramo propio (gris, «→ Hudson») en el carril del camión; cada viaje muestra
   la planta donde cargó; al final del carril, dónde duerme. En la vista de una planta, lo que el camión hace en la otra
   aparece en gris y ese rato no se usa.
5. Un día con un camión que hace un pedido de Canning, carga en Hudson otro pedido y vuelve a Canning: se puede armar
   (sugerido o forzado) y se ve en un solo carril con su traslado.
6. Prioridad: el botón rota normal → fuerte → sin; un pedido fuerte termina igual que si estuviera solo con esos
   camiones; el cartel nunca propone mover un pedido con prioridad.
7. Un pedido con bomba que compite con un directo a la misma hora se queda con el camión; si igual espera, aparece «La
   bomba de X va a esperar».
8. Tocar camiones (y Alquilado), ±5 en la hora, ±15 en el último ingreso y el perfil recalculan al instante; el
   desplegable abierto sigue abierto; los de taller no se tocan; con Alquilado no se puede guardar.
9. Cartel: «la hora pedida (así está)» + mejor hora en :00/:15/:30/:45 antes del corte; «Usar» y «Deshacer» funcionan.
10. Guardar y confirmar graba horas, reparto de cada camión (arranca, traslados, termina), viajes con camión, último
    ingreso y 👍; al volver a abrir se ve igual (mismas filas por camión y mismo gráfico); el mail dice los mismos
    viajes, finales, camiones y traslados.
11. Despacho muestra los viajes guardados con su camión y hora de carga, como hoy.
12. Celular (360 px) y modo oscuro usables. Sin el interruptor, la vista de siempre. Nada de datos reales en el repo.

## 12. Plazo: qué entra para probar el 17/12 y qué el 18/12

Se hace todo junto (1a + 1b, aprobado). Si no llega todo para el 17:

| Imprescindible para el preview del 17/12 | Puede venir el 18/12 (antes de unificar con `main`) |
|---|---|
| Motor por viaje con dos plantas, tiempos, perfiles, bomba (D3), prioridad normal y fuerte | Búsqueda local del arranque (5.6 paso 3): el 17 la sugerencia es la mejor entre «sin cruces» y «con cruces» |
| Selector Canning · Hudson · Ambas | Cartel de opciones (6.4) |
| Filas por camión en Ambas (arranca / traslado / termina, sugerido o a mano) y botones en Canning/Hudson | Último ingreso guardado en la obra (7.2): el 17 el ±15 funciona solo para probar |
| Pedidos (hora ±5, prioridad, estado, termina, desplegable) y gráfico con traslado como tramo | Lo guardado manda (7.5) — **imprescindible antes de unificar**, porque si no el mail puede decir otra cosa que lo guardado |
| Guardar y confirmar con el reparto | Barrido completo de pruebas (el 17: casos 1–7 y 9) |

**Fase 2** (aparte): días reales, perfil GPS del día, plan contra lo que pasó, vuelta y «en planta» medidos.
**Fase 3** (aparte): los mismos tiempos en `generarViajes`, gerenciador y Despacho.

## 13. Riesgos

- **R1:** cambian los números del mail y del JSON de Concretus para todos (el motor es uno). Comparar en el preview con
  un día real antes de unificar.
- **R2:** un pedido editado después del plan se rearma con el motor viejo (`regenerarViajesPedido`) hasta la fase 3.
- **R3:** `hora_carga` pasa a ser el inicio de «en planta» (hasta 25 min antes de salir), no el de la carga pura.
- **R4:** la tabla 15/22/25 se midió en una planta y se usa en las dos (decisión del dueño, hasta medir).
- **R5:** la sugerencia arma el día varias veces y el cartel decenas: < 1 s la sugerencia y < 200 ms un toque con 10
  pedidos y 7 camiones (medir el 17).
- **R6:** el bonus de la bomba (20 min) es un supuesto: si en los días reales la bomba sigue esperando, se sube en `REGLAS_REPARTO`.

## 14. Respuestas del dueño (16/12)

| Pregunta | Respuesta |
|---|---|
| Traslados entre plantas | En Ambas, por camión: dónde arranca, si se traslada y a qué hora (sugerido; se cambia o fuerza a mano) y dónde termina; visible en el gráfico y en un resumen por camión. Reusar lo que existe; schema solo con su OK → **no hace falta** |
| Prioridad | Normal y **fuerte** en esta etapa |
| Guardar el plan | Lo de hoy + último ingreso + reparto de cada camión; prioridad y perfil solo en la Actividad |
| Fases | 1a y 1b juntas |
| Camión a la otra planta | El sistema sugiere el reparto que mejor cumple los horarios de las dos plantas; lo tocado a mano manda. «En planta» 15/22/25 también para Hudson |
| La bomba no espera | Sin respuesta → **se mantiene**, adaptada (D3) |

Sin preguntas abiertas.

## 15. Poda de traslados innecesarios, 17/12

**Problema:** la búsqueda de 5.6 prueba «con cruces» para todos los camiones a la vez y dónde arranca cada uno, pero no
«este camión no cruza». Por eso la sugerencia a veces mandaba un camión a la otra planta sin que hiciera falta: en el día
inventado de la práctica, dejar a `practica-c1` o `practica-c2` todo el día donde durmieron daba 1 traslado menos sin
que ningún pedido empeorara (`impactoCamion`: `trasladosExtra: -1`, todo lo demás 0).

**Paso 4 de la sugerencia** (`sugerirReparto`, después de la búsqueda; puro y determinista):

- Mientras mejore: cada camión que en la sugerencia cambia de planta en el día (o arranca en otra planta que donde
  durmió) se prueba **todo el día donde durmió** y, si arrancaba movido, también **todo el día donde arranca**.
- Se expresa en la config: `ConfigDia.topes` = cambios de planta en el día como máximo por camión (sin tope,
  `maxCambios`); el camión probado arranca en esa planta con tope 0. Si con eso el armado le da el trabajo a otro camión
  que así cambia más de planta que antes (el que se libera antes, aunque esté en la otra planta), a ese se le pone de
  tope los cambios que tenía y se vuelve a armar.
- Queda la variante si cumple la regla de la bomba (`bombaOk`), los fuertes y el atraso ponderado no suben y los
  traslados bajan. Entre varias, la de menor [fuertes, atraso, traslados].
- La sugerencia sigue trayendo su `config` (ahora con `topes`): el cartel de opciones, `impactoCamion`, el mail y la
  pantalla la rearman igual. `EntradaDia.sinPoda` da la sugerencia de antes (para comparar en las pruebas).

**Resultado medido** (2.000 días al azar con dos plantas, 2 a 7 camiones y 2 a 8 pedidos): 8.363 → 7.118 traslados
(−1.245, en 494 días), ningún día peor; la sugerencia pasa de 2,9 a 4,3 ms promedio por día (máximo 47 ms). En el día
inventado: 4 → 3 traslados con el mismo atraso. En el ejemplo del 05/11 (`reparto.test.mjs`) AA101AA ya no pasa a
Canning para Pampero: con 4 camiones Pampero termina igual (18:13, sin esperas).

**Pruebas** (`reparto-por-viaje.test.mjs`): en el día inventado ningún camión tiene un traslado que se saque sin que
ningún pedido empeore; 600 días al azar: nunca peor que sin poda en [fuertes, atraso] ni en la regla de la bomba, nunca
más traslados, la config rearma el mismo día y sin choques.
