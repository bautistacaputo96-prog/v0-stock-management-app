# Programación · Día: aviso sin tiempos del GPS y el día de hoy desde el GPS en vivo (17/12/2026)

Spec del arquitecto. Rama `feat/programacion-dia-camiones` (sigue sobre
[2026-12-16-programacion-dia-camiones.md](2026-12-16-programacion-dia-camiones.md) y
[2026-12-17-dia-camiones-practica.md](2026-12-17-dia-camiones-practica.md)). Incorpora las dos correcciones de Bautista
del 17/12 (sección 13).

**Sin cambios de schema. Sin dependencias nuevas. Nada se escribe en la base** (ni `viajes_gps`, ni `mixers.gps_unit_id`,
ni `viajes`, ni la causa de una demora). **Repo público:** ni acá, ni en código, ni en pruebas van obras, clientes,
patentes, choferes ni coordenadas reales (camiones `AA9xxAA`, «obra A», coordenadas inventadas).

**Coordinación:** otro obrero está cambiando `sugerirReparto` (poda de traslados) en `lib/reparto.ts`. Esta spec no
depende de eso y en ese archivo toca **una sola cosa**, en `armarCon` (D12). Se unifica después de la poda.

## 0. El caso que lo motiva (17/12, anonimizado)

Pedido de pavimento en Canning, 48 m³ directo, pedido para las 08:00, 2 camiones, **sin remitos cargados** a media mañana.

| Camión | Sale de planta | En la zona de la obra | Vuelve a planta | Lo que pasó |
|---|---|---|---|---|
| 1 | 08:04 | 08:18–09:28 (70 min) | 09:44 (sale otra vez 10:11) | Esperó al cliente: no había gente en la obra |
| 2 | 08:45 | 09:03–09:49 (46 min) | 10:03 | Esperó a que se fuera el 1 (09:28) y **descargó 09:28–09:49 = 21 min** ≈ lo normal (18) |

El plan usa ida 22 (GPS, 149 viajes), descarga 18 (mediana de 37), vuelta ~19: **los tiempos estaban bien**. Lo que
estaba mal: (1) sin remitos, el plan arma el día **como si no hubiera salido nada** (primera carga «ahora», 6 viajes por
hacer); (2) no sabe que el camión 1 está volviendo a la obra ni cuándo queda libre cada camión. Además, el 17 los
tiempos del GPS a veces no llegan a tiempo (`cargarTiemposGps` corta a los 3 s) y el plan usa en silencio los 30 min
cargados a mano en la obra.

## 1. Qué hay hoy (relevado en la rama)

| Pieza | Qué hace | Dónde |
|---|---|---|
| `cargarTiemposGps(sb)` | Lee `viajes_gps` (90 días + ida de 365), corre una carrera contra `TIEMPOS_GPS.esperaLecturaMs` (3000). Si pierde, devuelve `null`, **tira la lectura** (sigue corriendo pero su resultado no se guarda) y borra la caché. Caché de módulo 10 min | `lib/gps-viajes.ts` 1138–1180 |
| Paginado | `todasLasFilasEnParalelo` pide **siempre** `count: "exact"` en la primera página, aunque haya menos de 1000 filas (hoy ~500 y ~900) | `lib/gps-viajes.ts` 1309 |
| Quién lo usa | `leerDatosDia` (pantalla, mail, JSON de Concretus), `programacion-dia.tsx`, gerenciador, Despacho, `regenerarViajesPedido`. Comparten la caché del navegador | |
| Sin tiempos | `parametrosConGps`/`conTiemposGps` con `null` → ida = `viaje_min` del pedido > `travel_time_minutes` de la obra (30 por defecto) > 30; descarga de la planta. **No se avisa en ningún lado** | `lib/viajes.ts` 566–592 |
| Hook del día | `useRepartoDia`: `cargar()` → `leerDatosDia`; `armarVistaDia(datos, opcionesVista)` en un `useMemo` | `components/reparto-camiones.tsx` 66–302 |
| Hechos | `conHechos`: los despachos (remitos) del pedido con hora real de `viajes_gps` (que **se arma a la noche**: hoy está vacío) o estimada; un despacho sin viaje se suma como `despachado` | `lib/reparto-dia.ts` 142–167 |
| «Desde ahora» | Hoy, nada nuevo carga antes de `leidoAt` (hora de la carga), fijo hasta recargar | `lib/reparto-dia.ts` 283–284, `lib/reparto.ts` 332, 538 |
| Siguiente viaje con hechos | `entradaPedido`: pendiente = total − entregado; la llegada del próximo = hora pedida + Σ espaciado de los hechos. **No mira cuándo terminó de verdad el último hecho** | `lib/viajes.ts` 137–143; `lib/reparto.ts` 610–613 |
| GPS en vivo | `posiciones()` (última posición, caché 8 s), `abrirSesion`/`unidades`/`mensajesIntervalo`/`cerrarSesion` (historial, sesión propia) | `lib/wialon.ts` |
| Reconstrucción | `reconstruirViajes` (puro: salida de planta → parada principal → vuelta; deja afuera lo que no paró ≥ 5 min), `cruzarConDespachos`, `emparejarUnidades`, `mensajesDesdeWialon` | `lib/gps-viajes.ts` |
| Ruta con sesión | `/api/gps/posiciones`: `exigirSesion`, `sbAdmin()`; `leerPosicionesCamiones` **escribe** `gps_unit_id` si no es modo local: no se usa acá | `app/api/gps/posiciones/route.ts`, `lib/gps-camiones.ts` |
| Guardar | `planGuardarYConfirmar` / `guardarPlanDia` guardan `[...no planificados de datos.viajes, ...filas nuevas]`: lo que no está en `datos.viajes` nunca va a la base | `lib/programacion-acciones.ts` 100–117, 183–215; `reparto-camiones.tsx` 484 |

## 2. Objetivo

1. Que nadie arme el día con los tiempos a mano sin saberlo, y que los del GPS lleguen aunque la lectura tarde.
2. Que el plan de **hoy** arranque del estado real que ve el GPS (viajes hechos con su hora, aunque no haya remito; dónde
   está cada camión y cuándo queda libre) y programe lo que falta desde ahí. Cambiar el tiempo de descarga del resto
   **solo si la obra lo repite**.

## 3. Alcance

**Parte 1 — tiempos del GPS (vale para todos los días)**
1. `cargarTiemposGps` no tira la lectura lenta: sigue en segundo plano y, si llega, queda en caché (D1).
2. `esperarTiemposGps(sb, { maxMs })` (nuevo): espera la lectura en curso (o una nueva) hasta 25 s.
3. Consulta más liviana: la primera página sin `count: "exact"` (D2).
4. El mail/JSON (servidor) espera hasta 10 s (D2).
5. Aviso en la vista Día y reintento en segundo plano (D3).

**Parte 2 — el día de hoy desde el GPS en vivo (solo hoy, solo con el interruptor, nunca en la práctica)**
6. Ruta `GET /api/gps/hoy` (servidor, sesión, solo lectura, caché 60 s) con los viajes de hoy por camión, asociados a
   pedido (D4–D8).
7. `armarVistaDia` con `gpsHoy`: viajes hechos con hora real, camiones ocupados hasta su vuelta real o estimada, lo que
   falta programado desde ahí (D8, D11, D12).
8. Descarga de hoy medida como **descarga** (sin esperas) y usada solo si se repite (D9, D10); aviso informativo cuando el
   1.er camión estuvo mucho en la obra (D10).
9. Pantalla: línea «GPS de hoy», marcas por pedido, refresco (D13, sección 6).
10. Pruebas puras (sección 9).

## 4. Fuera de alcance

- Guardar la causa de una demora («no había gente») o cualquier dato del GPS de hoy: otro cambio, con schema.
- Vuelta medida por obra y «en planta» medido (siguen: vuelta = ida × 0,87; tabla 15/22/25).
- Que el mail, el JSON de Concretus, el gerenciador o Despacho usen el GPS de hoy (el mail es del día siguiente).
- Escribir `viajes_gps` de hoy o correr `/api/gps/reconstruir` durante el día.
- Avisar por WhatsApp o mail lo que ve el GPS de hoy.
- Corregir `entradaPedido`/`conHechos` para días **sin** `gpsHoy` (que el próximo viaje respete el fin real del último
  hecho también con remitos): queda anotado como pendiente (sección 12, R9); cambiaría los números del mail.

## 5. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **La lectura lenta no se tira.** `cargarTiemposGps` guarda la lectura en curso en una variable de módulo (`enVuelo`); otra llamada mientras corre la reutiliza (salvo `refrescar`). Si la lectura termina con datos, **se guarda en la caché aunque la carrera ya haya devuelto null**. La carrera de 3 s queda para la primera pintada | Hoy el resultado se pierde y cada reintento empieza de cero (y compite con el anterior). Con esto la pantalla pinta en ≤ 3 s y los tiempos llegan cuando estén | Subir el corte del navegador a 10 s (pantalla en blanco más tiempo); guardar en `sessionStorage` (cientos de kB, se desactualiza) |
| D2 | **Consulta:** la primera página de cada consulta sin `count`; si vuelve llena (1000), recién ahí se pide el resto (con la cuenta, como hoy). Resultado idéntico. **Servidor** (`armado-dia-servidor`): `leerDatosDia(sb, fecha, plants, { esperaTiemposMs: 10_000 })`; la ruta tiene `maxDuration` 60. El obrero **mide** antes y después (3 corridas, navegador del preview y node, contra producción, solo lectura) y anota los ms en el registro | El `count: "exact"` es un segundo recorrido de la tabla (con RLS, más caro) que no sirve con < 1000 filas. El mail lo arma un cron: nadie espera, y sin tiempos dice números distintos que la pantalla | Filtrar la consulta por las obras del día (la caché es compartida: las otras pantallas recibirían tiempos incompletos); tabla o vista de tiempos (schema) |
| D3 | **Aviso.** Con `datos.tiempos === null` (fuera de la práctica): línea ámbar arriba del bloque, **«Sin los tiempos del GPS: el plan usa los tiempos cargados a mano. [Reintentar]»**; mientras se busca en segundo plano, «(buscando…)». Al cargar con `null`, el hook llama una vez `esperarTiemposGps` (25 s) **sin bloquear**; si llegan, `setDatos({ ...prev, tiempos })` (misma fecha y misma carga) y la vista se rearma sola (ajustes y edición quedan). Si no, queda el aviso con Reintentar (`refrescar: true`). **Por pedido**, solo si `tiempos` llegó: chip gris chico **«viaje a mano (30 min)»** si la ida sale de la obra, o **«viaje sin dato (30 min)»** si es la de referencia; con `viaje_min` del pedido o GPS, nada | Pedido de Bautista; con `tiempos` null todos los pedidos estarían «a mano» y el chip sería ruido | Toast (se pierde); bloquear la pantalla hasta que lleguen |
| D4 | **Ruta nueva `GET /api/gps/hoy`** (servidor): `exigirSesion`; lee con `sbAdmin()`; Wialon con **sesión propia** (`abrirSesion` → `unidades` → `mensajesIntervalo` por camión, de a uno → `cerrarSesion`); solo el día de hoy (hora argentina), mensajes desde las 04:00; `emparejarUnidades` (no guarda nada). Caché de módulo 60 s + una sola consulta en vuelo. Corte interno 15 s; `maxDuration` 30. La respuesta **no lleva coordenadas** ni patentes: ids, horas y estados | El token no va al navegador; la ruta de posiciones escribe `gps_unit_id`; la sesión propia no mezcla la capa de mensajes con la de En vivo (regla de `lib/wialon.ts`) | `/api/gps/reconstruir?simular=1` (solo gerencial, freno 429, ~12 s, devuelve todo); escribir `viajes_gps` de hoy |
| D5 | **Detección.** Por camión: `reconstruirViajes` (la misma de la noche) corta los viajes completos e incompletos; **más el tramo en curso** que no tiene parada todavía («salió y no volvió»). La **estadía en la obra** no se toma de la parada de 0,2 km sino de la **zona de la obra** (D6) | Reusar lo probado. La obra de pavimento ocupa varias cuadras: con 400 m se perdía la estadía; con 2,5 km funcionó | Detector nuevo desde cero |
| D6 | **Zona de la obra:** radio = `min(2,5 km, 0,4 × distancia obra–planta de salida)`, mínimo 0,4 km. **Detención** = mensajes seguidos a ≤ 3 km/h dentro de la zona y fuera de toda planta (0,4 km) durante ≥ 2 min. **Estadía** = del inicio de la primera detención al fin de la última, en la misma visita (si sale de la zona más de 10 min, son dos visitas: vale la más larga); total detenido ≥ 5 min. Obra a < 0,8 km de una planta: **sin zona** (solo por remito) | La zona escala con la distancia y nunca llega a la planta; un semáforo dura < 2 min; «parado» es el umbral de siempre (`velParadoKmh`) | Radio fijo de 2,5 km (obras cerca de planta); radio de 400 m (pierde pavimentos) |
| D7 | **Camión ↔ pedido.** (1) **Remito:** `cruzarConDespachos` con **todos** los despachos de hoy del camión (también los de árido, para que su viaje quede consumido y después se descarte); pedido = `scheduled_dispatch_id`. (2) **Sin remito:** pedidos de hoy no cancelados ni completos, **de la planta de la que salió**, con obra ubicada, donde: el viaje tiene estadía en la zona (D6); lo detenido en la zona ≥ lo detenido fuera de ella (sin plantas); llega a la zona desde la hora pedida − 120 min; el pedido no tiene ya todos sus viajes. Si califica más de una obra: la de detención más cercana al punto de la obra; si dos quedan a menos de 300 m de diferencia, **no se asocia**. (3) Lo demás: «sin pedido» (solo se cuenta) | El remito manda; sin remito, la obra donde paró de verdad, con frenos contra falsos positivos | Asociar por cercanía sin mirar planta ni hora; asociar a la fuerza al único pedido del día |
| D8 | **Viajes hechos, en memoria.** Cada viaje del GPS es como mucho **una** fila `despachado` del pedido (nunca entra en `datos.viajes` ni a la base): con remito leído → completa `gpsDespachos` (lo usa `conHechos`); con remito que la pantalla todavía no leyó → fila con ese `dispatch_id` y los m³ del remito; sin remito → consume el viaje **planificado del mismo camión** del pedido con la salida más cercana (± 60 min) o se suma con número libre, m³ = los del planificado o `m3_por_viaje` (tope: lo que falta). Marcada `gpsHoy: true` (campo solo en memoria). **Horas:** las reales; las que faltan (viaje en curso) se estiman: yendo → llega `max(salida + ida, ahora + minutos estimados por la distancia que le falta)`; en obra → termina `max(inicio de su descarga + descarga normal, ahora + 5)`; volviendo → llega a planta `max(salida de obra + vuelta, ahora + minutos por la distancia)`. La distancia la calcula el servidor (`minutosEstimados` de `lib/geo`) y la manda como `faltanMin` | Pedido de Bautista: lo principal es rearmar desde el estado real. Una fila por viaje evita el doble conteo cuando aparece el remito | Escribir los hechos en `viajes`; contar los del GPS aparte del remito |
| D9 | **Descarga medida = descarga, no estadía.** Por obra, en el orden de llegada: inicio de la descarga = `max(llegada, salida de la obra del camión anterior)`; descarga = salida − inicio. Solo estadías completas medidas por zona y ≥ 5 min. Lo que va de la llegada al inicio es **espera** | El 17/12: el camión 2 estuvo 46 min pero descargó 21 (esperó al 1) | Usar la estadía (contaba la espera como descarga) |
| D10 | **Cambiar la descarga del resto solo si se repite:** ≥ **2 descargas** medidas hoy en esa obra **sin contar la del 1.er camión del pedido**, y \|mediana − normal\| ≥ **max(10 min, 35 % de lo normal)**. Normal = lo que el motor usa para un camión de sus m³ (`descargaDe` sin lo de hoy). Un 1.er camión demorado **nunca** la cambia. Si el 1.er camión estuvo en obra ≥ normal + max(10, 35 %): aviso **informativo**, sin tocar tiempos: «El 1.er camión estuvo 70 min en la obra (lo normal 18).». **Ida:** ≥ 2 idas medidas hoy (todas cuentan) y \|mediana − normal\| ≥ max(8 min, 35 %); la vuelta la sigue (× 0,87) | Corrección de Bautista: el 1.er camión espera al cliente, armar la bomba o la gente; eso no dice cómo descarga la obra. Con max() una obra de 18 min necesita ≥ 28 y una de 60 necesita ≥ 81 o ≤ 39 | «≥ 1 viaje y > 50 % o > 15 min» (con «o», una obra de 18 cambiaba con 9 min de diferencia en un solo camión) |
| D11 | **Cómo entra al motor:** por obra, a los pedidos **pendientes de hoy** de esa obra: `descarga_min` (por 8 m³: `round((descarga − lavado) × 8 / m³ del viaje)`, mín. 5) y/o `viaje_min`, **en memoria** sobre el pedido que va al motor (ganan a todo, como lo cargado en el pedido). Los viajes hechos no cambian. Por obra, **«Usar lo normal» / «Usar el de hoy»** (en memoria, no se guarda). Con «lo guardado manda» (D11 del 16/12) los hechos se marcan igual; los tiempos de hoy se aplican cuando se rearma (primer toque u «Ordenar el día») | Reusa lo que el motor ya acepta (spec del pedido) | Parámetro nuevo de tiempos en el motor |
| D12 | **Único cambio en el motor:** `PedidoReparto.libreDesde?: number` (minutos del día). En `armarCon`, al armar cada pedido pendiente: `llegada = max(llegada, libreDesde)` si viene. `armarVistaDia` lo pone **solo con `gpsHoy` aplicado** = el fin de descarga más tardío de los hechos del pedido (real o estimado). Sin el campo, nada cambia | Sin esto, el próximo viaje se programa para «hora pedida + espaciados» aunque un camión siga descargando (el motor no mira el fin real de los hechos) | Tocar `entradaPedido` para todos (cambia mail y JSON: fuera de alcance, R9); usar `ent.llegadas` (lo pisa el cartel de opciones) |
| D13 | **Refresco:** al abrir el día de hoy, **cada 3 min con la pestaña visible**, con «Actualizar» y con «Ordenar el día». `armarVistaDia` recibe `ahora` = hora de la última respuesta del GPS (así «desde ahora» avanza). Si Wialon no responde: se sigue con la última respuesta buena si tiene < 15 min (la línea dice «del GPS de las 10:32, no se pudo actualizar»); si no, el plan como siempre y «Sin el GPS de hoy: el plan sigue con lo cargado. [Reintentar]» | 3 min alcanza para un viaje de 20; ~13 llamadas a Wialon por consulta, caché 60 s | Cada 15 s como En vivo (no hace falta para planificar) |
| D14 | **Solo hoy, solo con el interruptor, nunca en la práctica.** En la práctica no se llama la ruta ni se muestra nada de esto (ni el aviso de D3: su `tiempos` es null a propósito). Se puede apagar para la sesión: «No usar el GPS de hoy» (en memoria) | Pedido; si la detección se equivoca, el plan vuelve a lo de siempre en un toque | |
| D15 | **Guardar y confirmar** sigue igual (guarda solo planificados de los pendientes). El texto del cartel suma «Se toman como hechos N viajes que vio el GPS sin remito.» y la Actividad «Tiempos de hoy (GPS): obra A ~45 min en obra (lo normal 18)» si hay alguno aplicado | Que quien guarda sepa de dónde salen los números | Bloquear el guardado con GPS de hoy |

## 6. Pantalla (`components/reparto-camiones.tsx`)

Textos cortos (preferencia de Bautista). Todo dentro de `RepartoCamiones`, debajo del encabezado (l. ~791).

| Dónde | Qué se ve |
|---|---|
| Arriba, tiempos (D3) | Ámbar: «Sin los tiempos del GPS: el plan usa los tiempos cargados a mano.» + «(buscando…)» o botón **Reintentar** |
| Arriba, GPS de hoy (D13; solo hoy) | Gris, una línea: «GPS de hoy · 10:32 · 2 viajes sin remito tomados como hechos · **Actualizar** · No usarlo». Con error: ver D13. Apagado: «GPS de hoy apagado · Usarlo» |
| Pedido, línea 3 | «6 viajes (3 hechos, 2 según el GPS)» en vez de «(3 hechos)» cuando hay hechos del GPS sin remito |
| Pedido, debajo de la línea 3 | Chip ámbar si se aplica (D10/D11): **«Hoy cada camión está ~45 min descargando (lo normal 18): el plan lo usa para los que faltan · Usar lo normal»**; apagado, gris: «Hoy ~45 min descargando (lo normal 18) · Usar el de hoy». Ida: «Hoy el viaje tarda ~35 min (lo normal 22)…». Informativo (gris): «El 1.er camión estuvo 70 min en la obra (lo normal 18).» Chip D3: «viaje a mano (30 min)» |
| Desplegable «Tiempos de este pedido» | Los números que usa el motor (ya salen de `pr.p`, con lo de hoy si se aplica). En `Detalle`: «Hoy (GPS): descargas 21 y 22 min (sin contar el 1.er camión)» |
| Gráfico | Los hechos del GPS como hechos (ya los dibuja como fijos/hechos); sin cambios en `reparto-grafico.tsx` |

Textos neutros: nunca «la obra descarga lento» ni causas; solo minutos.

## 7. Archivos

| Archivo | Cambio | Patrón |
|---|---|---|
| `lib/gps-viajes.ts` | D1: `enVuelo`, guardar en caché lo que llega tarde, `esperarTiemposGps`; D2: primera página sin `count` en `cargarTiemposGps` (no cambiar `todasLasFilasEnParalelo` para los demás) | lo existente |
| `lib/gps-hoy.ts` **(nuevo, puro)** | `GPS_HOY` (reglas de D6, D7, D10, D13 en un lugar), `radioZona`, `estadiaEnZona`, `viajesDelDia(ms, plantas, ahora)` (completos + en curso, con `estado: "yendo" \| "en_obra" \| "volviendo" \| "hecho"` y `sinSenal` si el último mensaje tiene > 15 min y no volvió), `asociarViajesHoy`, `descargasDeHoy` (D9), `tiempoDeHoy` (D10: devuelve `{ descarga, ida, primerCamion }` con valores y si se aplica). Tipos `ViajeHoy`, `GpsHoy` | `lib/gps-viajes.ts` (puro, importa de ahí) |
| `lib/gps-hoy-servidor.ts` **(nuevo)** | `leerGpsHoy(sb)`: Wialon (D4) + plantas, camiones, despachos de hoy, pedidos de hoy con obra (`gps_lat`, `gps_lng`) → `asociarViajesHoy`; calcula `faltanMin` con la última posición; caché 60 s | `lib/gps-reconstruir.ts` |
| `app/api/gps/hoy/route.ts` **(nuevo)** | GET con `exigirSesion`, `force-dynamic`, `maxDuration` 30; 502 con `{ conectado, error }` si falla | `app/api/gps/posiciones/route.ts` |
| `lib/reparto-dia.ts` | `leerDatosDia(..., opts?: { esperaTiemposMs })`; `conGpsHoy` (D8, puro); `armarVistaDia` opts `gpsHoy`, `tiemposHoyApagados: Set<obraId>` (D11), `libreDesde` (D12); `VistaDia.hoy` (por pedido: hechos del GPS, tiempos de hoy, aviso del 1.er camión) | `conHechos` |
| `lib/reparto.ts` | **Solo** D12: el campo en `PedidoReparto` y una línea en `armarCon` | — |
| `lib/viajes.ts` | `avisoViajePedido(td)` (D3, puro); `ViajeRow.gpsHoy?: boolean` (solo memoria) | `textoFuente` |
| `lib/armado-dia-servidor.ts` | Pasa `esperaTiemposMs: 10_000` | — |
| `lib/programacion-acciones.ts` | `planGuardarYConfirmar`: `hechosGps?: number` y `tiemposHoy?` → texto y Actividad (D15) | `textoPlanActividad` |
| `components/reparto-camiones.tsx` | Hook: estado de tiempos (D3), estado y efecto del GPS de hoy con `if (practica) return` primero, refresco, `actualizarGps`, `usarGpsHoy`, `alternarTiempoHoy`; render de la sección 6 | `useEffect` de `/api/geo/ruta` |
| `lib/__tests__/gps-hoy.test.mjs` **(nuevo)** | 9.2–9.4; se suma a `test:gps` | `gps-viajes.test.mjs` |
| `lib/__tests__/reparto-gps-hoy.test.mjs` **(nuevo)** | 9.5; se suma a `test:reparto` | `reparto-por-viaje.test.mjs` (`datos()`, `pedidoDia()`) |
| `lib/__tests__/tiempos-gps.test.mjs` | 9.1 | `sbFalso` |
| `lib/__tests__/reparto-practica.test.mjs` | Estática: el efecto del GPS de hoy corta con `practica`; el aviso de D3 no se muestra en práctica | sección 10.5 de la spec de práctica |
| `docs/migracion-loop/README.md` | Fila del registro (17/12): D1, D4, D9, D10, D12 | fila del 16/12 |

**No se tocan:** `sugerirReparto` y el resto de `lib/reparto.ts`, `lib/wialon.ts`, `lib/gps-camiones.ts`,
`lib/gps-reconstruir.ts`, `app/api/gps/posiciones`, `components/programacion-dia.tsx` (el gerenciador toma los tiempos
de la caché compartida cuando llegan), `reparto-grafico.tsx`, `reparto-opciones.tsx`, `lib/reparto-practica.ts`, Despacho.

## 8. Base de datos

**Ninguna.** Sin schema, sin migraciones, sin escrituras. Lecturas nuevas, todas desde el servidor con `sbAdmin()` (como
`/api/gps/posiciones`): `plants (id, gps_lat, gps_lng)`, `mixers (id, license_plate, gps_unit_id, active)`,
`dispatches` de hoy (`id, mixer_id, dispatch_date, created_at, remito, plant_id, construction_site_id,
scheduled_dispatch_id, quantity_m3, is_test_dispatch`), `scheduled_dispatches` de hoy (`id, plant_id,
construction_site_id, scheduled_arrival_time, quantity_m3, m3_por_viaje, status`) con `construction_sites(gps_lat,
gps_lng)`. Filtro por planta: el plan ya trae las dos (`plant_id` de `plants`; Rebucret no usa `villa-rosa`). Los datos
cargados no cambian. Los viajes hechos del GPS viven solo en memoria del navegador: si se guarda el plan, se guardan solo
los viajes que faltan (D15).

## 9. Pruebas (puras, sin base ni red; datos inventados)

Coordenadas inventadas (una planta y obras a 10–15 km), camiones `AA901AA`/`AA902AA`, mensajes cada 30 s en movimiento
y cada 60 s parados.

1. **Tiempos (`tiempos-gps.test.mjs`):** lectura lenta → la carrera da null a los `esperaMs` y, cuando la lectura
   termina, la siguiente llamada devuelve los tiempos **sin consultar de nuevo** (contar consultas del `sbFalso`); dos
   llamadas a la vez hacen una sola lectura; `esperarTiemposGps` devuelve los tiempos; con < 1000 filas no se pide
   `count`; con 1000 justas se pide el resto; mismo `TiemposGps` que antes.
2. **Zona y estadía (`gps-hoy.test.mjs`), el caso del 17/12:** obra extendida (las detenciones del camión 1 van de 0,6 a
   1,4 km del punto de la obra, avanzando de a 200 m). Con radio 0,4 km no hay estadía; con D6, camión 1: llega 08:18,
   sale 09:28 (±1 min); camión 2: llega 09:03, sale 09:49. Un semáforo de 1 min dentro de la zona no adelanta la llegada.
   Obra a 0,6 km de la planta → `radioZona` null. Obra a 3 km → radio 1,2.
3. **En curso:** el camión 1 sale 10:11 y a las 10:20 va en ruta → `yendo` con `faltanMin`; a las 10:40 detenido en la
   zona → `en_obra`; después, fuera de la zona → `volviendo`; sin mensajes desde hace 20 min → `sinSenal`.
4. **Asociación:** sin remitos, los 3 viajes van al pedido de la obra A (misma planta); un viaje con remito va a su
   pedido aunque pare en otra obra; un remito de árido consume su viaje y no aparece; un camión que para 20 min a 1,5 km
   de la obra A pero 46 min en la obra B → obra B; parada larga fuera de toda zona → sin pedido; dos obras a menos de
   300 m de diferencia → sin pedido; viaje que sale de la otra planta → no va a un pedido de esta; un pedido de 2 viajes
   no recibe un 3.º.
5. **Plan (`reparto-gps-hoy.test.mjs`)** con `armarVistaDia(datos, { gpsHoy, ahora })`:
   - **Caso del 17/12** (48 m³, 8 por viaje, 08:00, descarga normal 18, ida 22; a las 10:30): descargas medidas = la del
     1.er camión (70, no cuenta) y 21 → **la descarga del resto queda en 18**; aparece «El 1.er camión estuvo 70 min en
     la obra (lo normal 18).»; el pedido tiene **3 hechos** (2 completos + el que salió 10:11) y **3 por hacer** (no 6);
     ningún viaje por hacer carga antes de las 10:30; el camión 1 no carga hasta su vuelta estimada; la primera descarga
     por hacer empieza **después** del fin estimado del viaje en curso (D12).
   - **Se repite:** 4 camiones; el 1.º normal y después 3 descargas seguidas de 45 → **se usa 45** para los que faltan
     (chip «~45 min descargando»); los hechos conservan sus horas; con «Usar lo normal» vuelve a 18 y los hechos tampoco
     cambian.
   - **No alcanza:** 2 descargas sin el 1.º de 24 y 25 (normal 18) → no cambia (diferencia < 10).
   - **Ida:** 2 idas de 36 contra 22 → `viaje_min` 36 en los que faltan; 1 sola ida de 36 → no cambia.
   - **Sin `gpsHoy`:** `armarVistaDia` da exactamente lo mismo que antes (comparar `resultado.viajes` y `filas` con la
     misma entrada sin la opción). Con `libreDesde` ausente, `armarDia` igual que antes.
   - **Remito que llega después:** la misma salida con remito → una sola fila (sin doble conteo).
   - **Nada se guarda:** `planGuardarYConfirmar(...).viajes[].existentes` no tiene filas `gpsHoy`; `datos.viajes` no cambia.
6. **Estáticas:** `lib/gps-hoy*.ts` y `app/api/gps/hoy/route.ts` no contienen `.insert(`, `.update(`, `.upsert(`,
   `.delete(`, `.rpc(`, `guardarViajesCamion`, `leerPosicionesCamiones`; la ruta llama `exigirSesion`. En
   `reparto-camiones.tsx`, el efecto que llama `/api/gps/hoy` empieza con `if (practica) return`.
7. Siguen en verde `test:reparto`, `test:armado`, `test:gps`, `test:despacho`, `test:programacion`, `test:pantallas`,
   `test:seguridad`. `tsc` sin errores nuevos; borrar `.next` y `next build --webpack`.

## 10. Criterios de aceptación (preview, con el interruptor)

1. Con los tiempos del GPS cortados a propósito (en la prueba, `esperaMs` 1): la vista pinta en ≤ 3 s con la línea ámbar
   «Sin los tiempos del GPS…»; cuando llegan, la línea desaparece y los números del pedido cambian solos, sin perder una
   hora movida sin guardar. Reintentar no traba la pantalla.
2. Con los tiempos: un pedido de una obra sin viajes del GPS muestra «viaje a mano (30 min)»; uno con GPS, nada.
3. En la práctica no aparece ninguna de las dos líneas y la pestaña Red no muestra `/api/gps/hoy`.
4. **Hoy** (con camiones en la calle): aparece «GPS de hoy · HH:MM»; un pedido con viajes ya salidos sin remito muestra
   «(N hechos, M según el GPS)», no arranca «de cero» y no programa cargas antes de ahora; en el gráfico los camiones que
   están afuera no tienen viajes nuevos hasta su vuelta.
5. Un día como el 17/12 (1.er camión esperando al cliente): **no** cambia la descarga del resto; aparece «El 1.er camión
   estuvo … min en la obra (lo normal …)».
6. «Actualizar» y el refresco cada 3 min mueven la hora de «desde ahora» y suman viajes nuevos; «No usarlo» vuelve al plan
   de siempre.
7. Con Wialon caído (o la ruta devolviendo 502): el plan sigue y se ve «Sin el GPS de hoy… Reintentar».
8. Otro día que no es hoy: nada de esto aparece ni se llama.
9. Guardar y confirmar con hechos del GPS: el cartel dice «Se toman como hechos N viajes que vio el GPS sin remito.» y en
   la base solo quedan los viajes que faltan (los hechos no se graban).
10. Sin el interruptor, todo igual que hoy. Celular (360 px) y modo oscuro usables.

## 11. Plazo

La parte 1 es independiente y chica: puede ir primero (18/12). La parte 2 necesita probarse con camiones en la calle (un
día hábil a la mañana): la prueba la hace Bautista en el preview.

## 12. Riesgos

- **R1 falso positivo:** camión parado en la zona por otra cosa (comida, gomería, esperando turno). Frenos: sale de una
  planta, misma planta que el pedido, ventana horaria, lo detenido en la zona tiene que ser lo principal del viaje, tope
  de viajes del pedido, «según el GPS» visible y «No usarlo». Con remito, manda el remito.
- **R2 obra cerca de la planta** (< 0,8 km): sin zona, solo por remito. Entre 0,8 y 6 km el radio se achica (0,4 × d).
- **R3 dos obras cerca** el mismo día: si no se distinguen (300 m), el viaje queda sin pedido (el plan no lo cuenta).
- **R4 m³ sin remito:** se asumen los m³ por viaje: con una carga parcial, lo que falta puede diferir en algunos m³
  hasta que aparezca el remito.
- **R5 estimación del viaje en curso:** por distancia en línea recta (`minutosEstimados`); puede errar unos minutos.
- **R6 la descarga en obra con dos camiones a la vez** (dos frentes): D9 supone uno por vez (como el motor) y la
  mediría más corta. Por eso hace falta que se repita (D10) y el «Usar lo normal».
- **R7 Wialon:** ~13 llamadas por consulta; con caché de 60 s y refresco de 3 min por pantalla abierta, bajo. Si la
  unidad está mal emparejada a un camión, se ve el viaje de otro (lo mismo que En vivo).
- **R8 conflicto en `lib/reparto.ts`** con la poda de traslados: el cambio de D12 es en otro lugar (`armarCon`), una
  línea + un campo; unificar después de la poda.
- **R9 pendiente:** con remitos y sin `gpsHoy`, el próximo viaje tampoco respeta el fin real del último hecho
  (`entradaPedido`). Extender D12 a todos los días cambia el mail y el JSON: decidir aparte.

- **R10 sesiones de Wialon en serverless** (revisión, M3): cada lectura de `/api/gps/hoy` abre su propia sesión y la
  cierra en un `finally`. La caché de 60 s y la consulta en vuelo son por instancia: con varias instancias de Vercel
  pueden abrirse sesiones en paralelo (una por instancia y por minuto). Si la lectura pasa el corte de 15 s, la ruta
  contesta igual y la lectura sigue en segundo plano; si la plataforma congela o mata la función antes del `finally`,
  la sesión queda abierta hasta que Wialon la vence sola (~5 min sin uso). Mirar en el preview que no se acumulen.

- **R11 remito con el camión equivocado** (revisión, M7): si el remito se carga con otro camión, el viaje real del camión
  correcto queda sin remito y puede asociarse por la zona (D7) además del remito: un hecho de más en el pedido. Se ve en
  la línea «N viajes sin remito tomados como hechos» y «No usarlo» lo apaga. Decidir con datos reales del preview.
- **R12 obra mal ubicada** (segunda revisión): si la ubicación cargada de la obra está más lejos que su radio del lugar
  real de descarga, con remito el viaje quedaba «yendo» todo el viaje (camión ocupado de más, `libreDesde` corrido).
  Regla: fuera de la zona, la parada principal de `reconstruirViajes` vale como estadía en obra si dura al menos
  max(10 min, 50 % de la descarga normal del pedido) —una parada de tránsito es corta— o si después el camión vuelve a la
  planta. Una parada corta en el camino sigue dando «yendo». Esa estadía no cuenta para medir (no es por zona).

## 13. Correcciones de Bautista (17/12)

| Dato | Cómo quedó |
|---|---|
| La demora fue del cliente (no había gente); no decir «la obra descarga en ~55 min» | Textos neutros, solo minutos (sección 6); nada se guarda sobre la causa (sección 4) |
| La obra no fue lenta: el 2.º camión descargó 21 min | Lo principal es rearmar desde el estado real (D8, D12); descarga = sin esperas (D9); cambia solo si se repite en ≥ 2 descargas sin el 1.er camión (D10); el 1.er camión demorado solo da un aviso informativo |
| Pruebas | 9.5: el caso del 17/12 no cambia la descarga; 3 descargas seguidas de 45 sí |

Sin preguntas abiertas que frenen. Para ver en el preview: si 3 min de refresco y el radio de 2,5 km andan bien en otras
obras (los dos están en `GPS_HOY`).

## 14. D7 bis (17/12): el camión que salió sin remito y todavía no llegó

Decidido por el coordinador después de la revisión. Con D7 solo, un camión que salió sin remito no se asociaba hasta
tener estadía en una zona, y mientras tanto el plan no lo contaba ocupado (podía darle un viaje nuevo). Regla
conservadora, **después de D7** (si D7 lo asocia, manda D7) y solo para viajes en curso sin remito:

1. **Contra el plan guardado:** si hay un viaje planificado guardado del mismo camión, de la misma planta, con la salida a
   ± 60 min → ese pedido (no completo ni cancelado, sin todos sus viajes). Si hay plan, no se mira la dirección.
2. **Por dirección de marcha**, solo si no hay plan: a más de 2 km de la planta de salida, la distancia a la obra bajó
   ≥ 1 km en los últimos ≥ 3 min, con los frenos de D7 (misma planta, ventana, tope de viajes) y **una sola** obra
   candidata acercándose (dos o más → no se asocia).
3. La asociación es **provisoria** (`ViajeHoy.provisorio`): cuenta como hecho y camión ocupado (D8, D12), pero no mide
   ida ni descarga (D9, D10). Si a `salida + 2 × ida` (la ida del pedido o de la obra; si no, por la distancia) no llegó a
   la zona, se descarta. Al llegar, manda D7.
4. Lo que queda sin asociar y sigue en la calle se cuenta aparte (`enCalleSinPedido`) y la línea «GPS de hoy» dice
   «N camiones en la calle sin pedido». No cuenta camiones sin señal hace más de 30 min ni los que están en una planta.

Ajustes de la segunda revisión: el provisorio por plan vale solo si el viaje va «yendo» y no si el camión se está
acercando a otra planta (traslado) en vez de a la obra; sin obra ubicada ni ida, el provisorio vence a las 2 h de la
salida; los viajes planificados se leen en la misma tanda de consultas que el resto.

El servidor lee además, solo lectura, los viajes planificados de hoy (`viajes`: `pedido_id, plant_id, mixer_id,
hora_salida`, `estado = planificado`) y la ida del pedido (`viaje_min`, `construction_sites.travel_time_minutes`).

**Otras correcciones de la revisión (17/12):** `libreDesde` sale solo de hechos con hora del GPS (viajes del GPS de hoy y
remitos con su viaje del GPS); un remito sin GPS se estima desde su hora de despacho y no corre el próximo viaje (B1). Con
zona de obra, una parada en el camino no es la obra: sin estadía en la zona el camión sigue «yendo»; la parada principal
vale solo sin zona o dentro de ella (B2). Una descarga se mide solo si dura ≥ 5 min (M1). Una lectura de tiempos en vuelo
de más de 60 s no se reutiliza (M2). Al volver a la pestaña se relee el GPS si la lectura tiene más de 3 min (M4).
