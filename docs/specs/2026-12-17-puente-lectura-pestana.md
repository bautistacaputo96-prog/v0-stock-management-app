# Puente de lectura en la pestaña de Indumix · etapa A (17/12/2026)

Rama `feat/puente-lectura` (sale de `main`). Spec del arquitecto. **Estado: respuestas de Bautista del 17/12 incorporadas
(sección 20, manda sobre lo anterior). Lista para el obrero**, salvo la pregunta 19.1, que no frena la programación.

**Repo PÚBLICO**: sin tokens, sin nombres de clientes, remitos ni patentes reales en código, fixtures o pruebas (la IP
`192.168.0.10` es privada y ya está en el repo; no es un secreto).

Leer antes: `docs/migracion-loop/carga-planta.md` (3.2 reglas de seguridad, 4 etapas, 8–9 interfaz del puente, 10 reloj,
18–21 respuestas de Bautista, "Hecho"). Esta spec **cambia cómo corre el puente en la etapa A** (ver D1); no cambia las
reglas de 3.2 ni las etapas B y C.

Pedido de Bautista (17/12, aprobado): etapa **A · solo lectura**, con el puente corriendo en el navegador de la PC de la
planta, en el origen de Indumix, **sin instalar nada**. Lee Indumix, sube a `https://www.produccionrebucret.com` el estado
en vivo (cada 2–5 s) y cada carga terminada con su reporte. `/carga` se ve en vivo desde cualquier equipo con datos
reales, y las cargas reales entran por el emparejador que ya existe.

---

## 0. Qué hay hoy (relevado en el código, no en la documentación)

| Pieza | Hoy | Dónde |
|---|---|---|
| Puente | Solo el simulador, que corre en el navegador de "la PC de la planta". `crearPuente("indumix")` tira error a propósito | `lib/carga/puente.ts`, `components/carga/usar-puente-simulado.ts`, `lib/carga/simulador.ts` |
| Tipos | `EstadoPlanta`, `ReportePlanta`, `contador_carga` = "número de la última carga que arrancó" | `lib/carga/tipos.ts` |
| Reloj PLC | `segundosPlc`, `seReinicio`, `horaEstimada` (puros, probados) | `lib/carga/reloj.ts` |
| Emparejador | `emparejar()`: por remito en Observación o por patente + hora (−30/+120 min). La ruta `/api/carga/indumix` crea la carga `origen='indumix'`, `estado='leida'`, `cargas_materiales`, agua extra, evento y alerta. **Pide la sesión de una persona** (`carga.cargar`) | `lib/carga/auditoria.ts`, `app/api/carga/indumix/route.ts` |
| Idempotencia | `cargas_eventos.pedido` con índice único + `yaProcesado()` | `lib/carga/servidor.ts` |
| Puestos | Uno solo: **"Canning · simulador"**, `sistema='simulador'`, en etapa C, 20 recetas simuladas. `UNIQUE (plant_id, sistema)`. **No hay** columnas de latido, credencial, versión ni deriva (quedaron "para el puente real") | `supabase/migrations/202610211800_carga_planta.sql` (aplicada 21/10) |
| Elección del puesto | `cargarPuesto(plant)` = el primero activo por `created_at`. Lo usan `/carga`, la auditoría, Fórmulas, la Entrega del despacho y `/api/carga/enviar` | `lib/carga/datos.ts` |
| Vista remota | Cola, estado de cada carga y alertas cada 5 s. **Sin pesos en vivo**: "se ven en la PC de la planta" | `components/carga/pantalla-carga.tsx` |
| Unión a mano carga ↔ remito | **No existe** (la doc la menciona) | — |
| Quién ve `/carga` | `carga.ver` **y** el interruptor `ve_funciones_nuevas` (hoy Bautista y Juan), en la pantalla y en todas las rutas (`exigirCarga`) | `components/carga/pantalla-carga.tsx`, `lib/carga/servidor.ts` |
| Credenciales del servidor | `integraciones` (clave/valor, **solo servidor**, clase C en la migración de RLS) | `app/api/gps/conectar/route.ts` |
| CORS | Ninguna ruta lo tiene | — |
| Lectura real de Indumix | Script pegado en la consola de la pestaña de Indumix el 17/12: lee el estado cada 1,5 s sin problemas | (fuera del repo) |

### 0.1 Lo que se vio en la planta el 17/12 (10:39, captura del script)

- `@GV.Cont_Ciclo` = **33** y la pantalla de Indumix dice «**CONTADOR CARGA 33**» → `Cont_Ciclo` es, casi seguro, el
  **contador de cargas** (sube 1 por carga, no por ciclo). Falta confirmar **cuándo sube** (al arrancar o al terminar) y
  si se reinicia (por día o al apagar): se confirma con la próxima carga en modo diagnóstico (7.4).
- En reposo, después de 2 cargas de 8 m³ en 4 ciclos de 2 m³: receta 1, `m3Carga` 8, `NaCiclo` 4 de `NCiclo` 4, `m3Ciclo`
  2, `Receta.Proceso` = «Fin», `PB_INICIO` 0, `PB_PARADA` 0, y el indicador «EN CICLO» de la pantalla **sigue verde**.
  «TIEMPO DE CARGA 9:31 MM:ss» quedó fijo desde la carga anterior (variable desconocida).
  → En reposo **todo queda congelado con los valores de la última carga**. Ni `Proceso`, ni «EN CICLO», ni `NaCiclo =
  NCiclo` dicen si la planta terminó.
- ~~Los operarios no completan Cliente, Camión ni Observación~~ **Corregido con la carga real de las 11:17 (0.2):** en
  reposo Indumix devuelve los rótulos «Cliente», «Camion», «Observacion», pero **durante la carga el plantista sí escribe
  el camión y el remito** («AA - 303», «1141») y **se borran al terminar**. Bautista (17/12): no se les pide escribir en
  Indumix; lo dicen **en nuestro sistema** (D17, 9.6). Lo que escriban igual se aprovecha (0.2).

### 0.2 Una carga real capturada (17/12, 11:17 a 11:37, 6 m³ en 4 ciclos)

Variables: ciclo = `@GV.Registro.NaCiclo`, cont = `@GV.Cont_Ciclo`, proceso = `Receta.Proceso`, camion = `@GV.Camion`,
remito = `@GV.Observacion`.

```
11:17:40 · ciclo 4 → 1 · cont 33 → 34 · proceso Fin → Cargando Agua ANTICIPADA
11:17:43 · camion Camion → AA - 303
11:18:06 · proceso → Cargando Arido 2 ; 11:18:09 → Carga ; 11:18:35 → Cargando Agua
11:19:25 · remito Observacion → 1141
11:19:38 · ciclo 1 → 2 · proceso → Cargando Agua ANTICIPADA ; 11:20:04 → Cargando Arido 2 ; 11:20:09 → Carga ; 11:22:07 → Cargando Agua
11:23:11 · ciclo 2 → 3 · proceso → Cargando Agua ANTICIPADA ; 11:23:36 → Cargando Arido 2 ; 11:23:42 → Carga
11:24:21 · proceso Carga → SUSPENCION ; 11:28:34 → Marcha ; 11:28:53 → Cargando Agua
11:29:58 · ciclo 3 → 4 · proceso → Cargando Agua ANTICIPADA ; 11:30:24 → Cargando Arido 2 ; 11:30:25 → SUSPENCION ; 11:30:28 → Carga
11:37:24 · camion AA - 303 → Camion · remito 1141 → Observacion · ciclo 4 → 0 · proceso Carga → Fin
```

Conclusiones (mandan sobre 0.1, D10, D11, 8.1 y 8.2):
1. **El contador sube al ARRANCAR** (`CONTADOR_SUBE_AL = "inicio"`, confirmado), junto con NaCiclo → 1 y Proceso «Fin» →
   «Cargando Agua ANTICIPADA».
2. **Fin de la carga = Proceso → «Fin» con NaCiclo → 0** (y Camión/Observación vuelven a los rótulos). Es el fin REAL
   (hora de la PC, `fin_estimado: false`); la estimación por ciclos queda solo si no se puede leer el Proceso.
3. **Camión y remito**: el puente guarda el último valor que no es rótulo visto durante la carga, avisa apenas cambia
   (evento `datos_carga`) y lo manda con el fin. Con eso se une por remito («1141») o por patente: se acepta el principio
   de la patente con al menos 5 caracteres y 3 números («AA - 303» = AA303CC).
4. **Suspensiones**: «SUSPENCION» … «Marcha» (o el estado que siga). Se suman por carga (acá 4 min 13 s + 3 s = 256 s) y
   van con el fin (`suspendido_s`, `suspensiones`) y en eventos `suspendida` / `reanudada`. Sin alerta.
5. **Tiempo de cada ciclo** (de un NaCiclo al siguiente, el último hasta el fin): c1 1:58, c2 3:33, c3 6:47 (con la
   suspensión), c4 7:26; total 19:44. Van con el fin (`ciclos_s` = "118,213,407,446", `total_s` = 1184).

---

## 1. Objetivo

Ver la planta de Canning en vivo desde cualquier equipo y registrar cada carga real (con su reporte de Indumix) unida a
su despacho, **sin tocar la operación de la planta** y sin instalar nada en la PC.

## 2. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | El puente de lectura es **un JS servido por nuestro sistema**, que se arranca con **un marcador** (bookmarklet) y corre en una **pestaña propia con el origen de Indumix** (`http://192.168.0.10`), no en la pestaña que usa el plantista. **Confirmado por Bautista** | Mismo origen = lee Indumix sin CORS. Pestaña propia: no depende de que la pantalla de Indumix recargue o cambie de página (`file_name: inicio.html` sugiere varias páginas), no tapa botones de Indumix, y un F5 en Indumix no lo mata. Un clic, sin consola | **Consola**: frágil, pide DevTools (queda solo para diagnóstico de Bautista). **Extensión / Tampermonkey**: es instalar. **Servicio de Windows en 127.0.0.1** (diseño 3.3): es instalar. **Misma pestaña del plantista**: queda como **modo de respaldo** del mismo script |
| D2 | El ritmo lo marca un **Worker "metrónomo"** (solo manda un tic cada N s); el trabajo lo hace la página | Chrome frena los temporizadores de pestañas en segundo plano (a 1 por minuto después de 5 min). Los Worker no tienen ese freno. **A verificar en planta** (criterio P7) | `setInterval` en la página |
| D3 | El marcador **fija el script con su huella** (SRI, `integrity="sha384-…"`); `/carga` arma el marcador con la huella del script publicado. **Confirmado por Bautista** | El script corre con los poderes del origen de Indumix, que **acepta escrituras por GET sin clave**. Con la huella fijada, un deploy no puede cambiar el código que corre en la planta sin que Bautista actualice el marcador | Script sin fijar |
| D4 | **Credencial del puesto**: token aleatorio de 256 bits, guardado como **sha256 en `integraciones`** (tabla solo del servidor), uno por puesto, se muestra **una sola vez**, revocable desde `/carga` con `carga.editar`. El script lo guarda en `localStorage` del origen de Indumix | Las cookies de sesión no viajan en un `fetch` desde `http://192.168.0.10`. `puestos_carga` la lee el navegador: no puede tener el hash. **Sin tabla nueva** | Columna en `puestos_carga`; tabla nueva; scrypt |
| D5 | CORS **solo** para `http://192.168.0.10`, **solo** en `/api/carga/puente/*` y en `/puente/indumix.js`; sin cookies | Lo mínimo para que la pestaña lea las respuestas | CORS abierto o en otras rutas |
| D6 | **La única escritura en Indumix es `Receta.neReporte` (1 a 10)**, para leer reportes; detrás de la llave **`lee_reportes`, apagada** hasta confirmar con DevTools en la planta que REPORTE hace lo mismo **y** el OK de Egacom (**decidido por Bautista**); solo con la planta quieta; se **vuelve a dejar el valor que tenía**. Nada más se escribe | Sin reportes no hay real por material. La llave permite arrancar sin escribir nada | Leer reportes sin llave |
| D7 | Estado en vivo en **2 columnas nuevas de `puestos_carga`**: `vivo jsonb` y `vivo_at timestamptz`. **Aprobado** | `/carga` ya lee `puestos_carga`. Una fila que se pisa | Tabla de lecturas, Realtime |
| D8 | Puesto nuevo **"Canning · Indumix"** (`sistema='indumix'`, etapa `lectura`). **El simulador pasa a `apagado` en la misma migración** (Bautista). `cargarPuesto()` **no cambia**; `/carga` y la auditoría eligen el puesto con una función nueva | No romper la Entrega, `/api/carga/enviar` ni Fórmulas | Convertir el simulador en real |
| D9 | La **identidad de una carga** es `(puesto, contador de Indumix)` = `Cont_Ciclo` en vivo = `NCarga` del reporte. La carga **nace cuando el puente ve subir el contador** y el reporte la **completa** | Con el contador en vivo (0.1) cada carga tiene número desde el primer momento, aun con `lee_reportes` apagada | Crear la carga solo desde el reporte |
| D10 | **Señal principal de carga nueva: el contador** (`Cont_Ciclo`, sube al arrancar). **Fin: Proceso → «Fin» con NaCiclo → 0** (0.2, 17/12). «EN CICLO» y `NaCiclo = NCiclo` **no deciden nada** | Es la única variable conocida que cambia una vez por carga | Detectar por `Proceso = "Fin"` |
| D11 | **Unir una carga a su despacho**, en este orden: (1) lo que eligió el plantista en `/carga` (D17); (2) remito o patente escritos en Indumix durante la carga (0.2: se guardan antes de que se borren); (3) **planta + hora + m³** como respaldo automático. Los rótulos «Cliente», «Camion», «Observacion» son **vacíos**. Lo dudoso queda para "¿Qué camión es?" y "Unir a mano" | Los operarios no completan esos campos (0.1) y no se les pide (Bautista) | Pedir que escriban en Indumix |
| D12 | **Horas** = hora de la PC **corregida con la diferencia PC ↔ servidor medida en el mismo envío**. La hora de Indumix se guarda cruda. `dia_planta` lo calcula el servidor | La hora de la PC puede estar corrida; el servidor sí está en hora. El reloj de Indumix vuelve a 1970 | Confiar en la hora de la PC o del PLC |
| D13 | El emparejador se **saca a una función compartida** que usan la ruta actual (simulador, con sesión) y la del puente (con credencial) | Un solo lugar para la regla de unión | Copiar la ruta |
| D14 | Migración en `supabase/migrations/202612171200_carga_puente_lectura.sql`, que Bautista corre a mano | Convención de **este** repo (README §3) | `scripts/AAAA-MM-DD-*.sql` (convención de Concretus) |
| D15 | Con el puesto real en etapa A **no hay CARGAR, PARAR, Suspender ni Extra agua en ninguna pantalla** | El sistema no puede mover la planta en A: un PARAR que no hace nada es peligroso | PARAR deshabilitado a la vista |
| D16 | **B y C no se hacen con este modelo sin una decisión aparte** (ver 18: el camino a evaluar es `postMessage` entre la página del sistema y la pestaña del puente en la misma PC) | Un código servido por la nube que aprieta CARGAR choca con la regla 3.2.2 | — |
| D17 | **El plantista dice en `/carga` a qué despacho corresponde la carga**: "Próxima carga" (antes) y "¿Qué camión es?" (durante/después), 1–2 toques, con `carga.cargar`. **Escribe solo en nuestra base (`cargas`), nunca en Indumix.** Es el anticipo de la etapa B (donde el sistema escribirá esos datos en Indumix) | Pedido de Bautista: «tendrían que poder ponerlo en mi sistema directamente». La "próxima carga" es una fila `pendiente` de `cargas`, igual que la cola de la etapa B: no se arma nada paralelo | Tipear en Indumix; tabla aparte para la asignación |
| D18 | Prueba del puente **en producción, en solo lectura** (puesto en A, `lee_reportes` apagada); las pantallas antes en el preview con `scripts/puente-falso.mjs`. **Aceptado por Bautista** | Desde la PC de la planta no se puede hablar con un preview protegido; en A el puente solo lee Indumix y solo escribe en el puesto nuevo | Apagar la protección de los previews |

## 3. Alcance

1. **Script del puente** (`public/puente/indumix.js`): marcador, pestaña propia, código del puesto, metrónomo, lectura
   del estado, detección por contador, lectura de reportes (con la llave), cola sin internet, cuadro de estado, modo
   diagnóstico.
2. **Rutas del puente** (`/api/carga/puente/*`), con credencial, CORS y límites.
3. **Credencial y marcador** en `/carga › Recetas de la planta › Puente de la planta` (`carga.editar`).
4. **Emparejador compartido** con el orden de D11 y los ajustes de 9.5.
5. **Asignar despacho desde `/carga`** (D17, 9.6): "Próxima carga", "¿Qué camión es?", "No es de un despacho", "Cambiar".
   Y **"Unir a mano"** en la Auditoría para lo que haya quedado suelto.
6. **`/carga` con el puesto real**: planta en vivo con datos reales desde cualquier equipo, señal, cargas de hoy.
7. **Migración**: 2 columnas + el puesto real + su mapa de salidas + simulador apagado.
8. Pruebas puras y "puente falso" para probar las pantallas en el preview.

## 4. Fuera de alcance

- **Cualquier escritura en Indumix que no sea `Receta.neReporte`**: arrancar, parar, suspender, bocina, extra agua,
  selección (receta, m³, cliente, camión, observación), recetas, parámetros, reloj, `@GV.Simulacion`. **La asignación de
  D17 no escribe en Indumix.**
- **Leer las 20 recetas** de Indumix y el control de receta del puesto real (próximo paso de A). Hasta entonces el puesto
  real no frena nada y no tiene recetas asociadas.
- **Stock con kilos reales**: `usa_kilos_reales` queda en `false`; no se llama a `ajustar_stock_carga`.
- Alerta o mail de "puente caído" (solo se muestra en pantalla).
- Hudson.
- Cambios en la Entrega del despacho, en `/api/carga/enviar`, en Fórmulas y en `cargarPuesto()`.
- Etapas B y C (sección 18).

## 5. Cómo corre el puente

### 5.1 Arranque (lo que hace el plantista)

1. En la PC de la planta, con Indumix abierto en Chrome, toca el marcador **«Puente Rebucret»** de la barra de marcadores.
2. Se abre (o se enfoca, si ya estaba) una **pestaña propia** del puente, con el origen de Indumix:
   - se abre en una dirección de Indumix que **no carga la pantalla de Indumix** (por ejemplo, una página inexistente,
     `http://192.168.0.10/puente-rebucret`, que devuelve 404), y el marcador reemplaza su contenido por el del puente.
     Así no corre el JS de Indumix dos veces y las reglas de Chrome para ese sitio la cubren. **Alternativa** si el
     servidor de Indumix no devuelve un documento: `about:blank` abierta desde la pestaña de Indumix (hereda su origen).
     El obrero deja las dos y se elige en la planta (criterio P1);
   - el marcador inyecta `<script src="https://www.produccionrebucret.com/puente/indumix.js?v=N" integrity="sha384-…"
     crossorigin="anonymous">` (D3);
   - antes de inyectar, controla que el origen sea `http://192.168.0.10` (lista fija en el marcador y en el script).
3. **Solo la primera vez** pide **"Pegá el código del puesto"** (lo genera Bautista en `/carga`, 5.3). Queda en
   `localStorage` del origen de Indumix.
4. Queda andando. **No hay que tener la consola abierta.** Si se cierra o se recarga la pestaña del puente, se vuelve a
   tocar el marcador (la pestaña lo dice en el título, y `/carga` muestra "Sin señal de la planta").

**Modo de respaldo "misma pestaña"** (D1): el mismo marcador con `?modo=pestana` corre el puente dentro de la pestaña de
Indumix con un cuadro flotante chico (abajo a la derecha, minimizable). Solo sirve si la pantalla de Indumix no recarga
al cambiar de pestaña interna. No se usa salvo que falle la pestaña propia.

### 5.2 Dentro de la pestaña

- **Metrónomo** (D2): un Worker creado desde un `Blob` que solo hace `postMessage("tic")` cada `intervalo_ms` (de la
  configuración, 3.000 ms, entre 2.000 y 5.000). Cada tic, la página: lee Indumix → detecta → sube.
- **Un solo puente por PC**: `BroadcastChannel("puente-rebucret")`. Si al arrancar responde otro puente, el nuevo dice
  «Ya hay otro puente abierto en esta PC» y no hace nada. Además, el servidor deduplica (sección 9).
- **Contexto no seguro** (la página es `http`): **no hay** `crypto.subtle`, `crypto.randomUUID`, `navigator.locks` ni
  `navigator.clipboard`. **Sí hay** `fetch`, `localStorage`, `Worker`, `BroadcastChannel` y `crypto.getRandomValues`.
  El script no usa nada de lo primero (ids con `getRandomValues`; las huellas las calcula el servidor).
- **Sin dependencias**, JS plano (ES2017), un solo archivo, todo el texto con `textContent` (nunca `innerHTML` con datos
  de Indumix).
- Las funciones puras (parser del XML, detección, cola, validación de la escritura) quedan expuestas para las pruebas sin
  correr nada cuando no hay `window` (16.1).

### 5.3 Alta del puesto y marcador (en `/carga`, `carga.editar`)

Sección nueva **"Puente de la planta"** en `Recetas de la planta`, solo para un puesto `sistema='indumix'`:

- **"Generar código del puesto"**: crea el token, guarda el hash y lo muestra **una sola vez** con "Copiar". Generar otro
  **reemplaza** al anterior. **"Revocar"** lo borra. Ambos van a Actividad (`registrarActividad`, entidad `carga`) sin el
  token. El código se le da a la planta en persona o por un canal privado, **no** por un grupo.
- **"Copiar el marcador"**: arma el `javascript:` con la URL base y la huella sha384 del script publicado (la calcula el
  navegador de `/carga` bajando `/puente/indumix.js` con `crypto.subtle`, que en `https` está). Instrucción en una línea:
  "En la PC de la planta: barra de marcadores › Agregar página › pegá esto en URL".
  - URL base: en producción **siempre** `https://www.produccionrebucret.com` (el dominio sin `www` redirige, y un
    redirect rompe el CORS de los envíos); en un preview, el origen del preview.
- **Llave "Leer reportes de Indumix"** (`lee_reportes`, apagada al crear). Al lado, el recordatorio: «Prender solo después
  de confirmar con DevTools en la planta y con el OK de Egacom».
- Estado: última señal, versión del script, "Indumix responde / no responde", diferencia de hora de la PC, último
  diagnóstico recibido (7.4) y "por subir" que informa el puente.
- Si el script publicado tiene una versión mayor que la del marcador, aviso "Hay una versión nueva del puente: actualizá
  el marcador en la PC de la planta".

### 5.4 Chrome de la PC de la planta (checklist de puesta en marcha, no es instalar)

- Permitir ventanas emergentes para `192.168.0.10`.
- Ahorro de memoria (Memory Saver): agregar `192.168.0.10` a "Mantener siempre activos estos sitios".
- La PC no se suspende en horario de planta.
- Revisar que la pantalla de Indumix **no mande `Content-Security-Policy`** (DevTools › Network › `inicio.html` ›
  encabezados). La prueba de consola del 17/12 no lo prueba (la consola saltea CSP). Si lo manda, el marcador no puede
  cargar un script externo: se vuelve a decidir.
- `/carga` abierta en esa misma PC (otra pestaña), con un usuario que tenga `carga.cargar` (9.6 y pregunta 19.1).

## 6. Seguridad

### 6.1 Escrituras en Indumix (D6)

- El script tiene **una sola función que arma `writeVal.exe`**: `escribirNeReporte(n)`. Acepta solo enteros 1 a 10;
  cualquier otra cosa tira error **antes** de armar la URL. Es la única aparición de `writeVal` en el archivo (lo controla
  una prueba y el revisor).
- Se usa solo si la configuración trae `lee_reportes: true`, la planta está **quieta** (sin cambios en las variables
  vigiladas hace ≥ 30 s) y no está abierto el diagnóstico.
- Siempre: lee `Receta.neReporte` antes, y al terminar (o al cortar por error) **lo vuelve a dejar** como estaba.
- Como máximo una "pasada de reportes" por minuto y 11 escrituras por pasada (10 + la que restaura).
- La configuración que baja del servidor **solo** trae listas de variables **para leer** (validadas con
  `^(@GV|Receta)\.[A-Za-z0-9_.\[\]]{1,60}$`), intervalos y la llave. **Nunca** trae qué escribir.
- Fuera de esto, el script no escribe nada. Ni `PB_*`, ni selección, ni recetas.
- La asignación de despacho (9.6) es de **nuestra** pantalla y **nuestra** base: el puente no se entera ni la escribe en
  Indumix.

### 6.2 Credencial del puesto (D4)

- Formato: `rbp1.<id del puesto>.<43 caracteres base64url>` (32 bytes de `randomBytes`). El servidor valida el formato
  con una expresión estricta, busca `integraciones.clave = 'carga_puente:<id del puesto>'`, compara
  `sha256(secreto)` con `timingSafeEqual`.
- `integraciones.valor` (JSON): `{hash, creado_at, creado_por, ultimos4, lee_reportes}`. Nunca el token.
- La credencial solo sirve para las rutas `/api/carga/puente/*` de **su** puesto, y solo si el puesto es
  `sistema='indumix'`, está activo y su etapa no es `apagado` (si no: 409 "El puesto está apagado en el sistema").
- Con la credencial **no se puede**: leer otros datos, tocar cargas que no sean del puesto, asignar despachos, cambiar
  etapa ni configuración, ni nada del despacho o del stock.
- Si se filtra: alguien podría subir estados o cargas falsas de Canning (sin efecto en stock, con límite de frecuencia).
  Se revoca y se genera otra.

### 6.3 CORS, mixed content y red privada

- Rutas `/api/carga/puente/*`: `OPTIONS` responde `Access-Control-Allow-Origin: http://192.168.0.10`,
  `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: Authorization, Content-Type`,
  `Access-Control-Max-Age: 600`, `Vary: Origin`. Sin `Allow-Credentials`.
- Origen permitido: variable `PUENTE_ORIGENES` (por defecto `http://192.168.0.10`). Un pedido con otro `Origin`, o sin
  `Origin`, se rechaza con 403. **Ojo:** esto frena navegadores, no es la seguridad; la seguridad es la credencial.
- `/puente/indumix.js`: encabezados con `headers()` de `next.config.mjs` (ACAO para el mismo origen, para SRI con
  `crossorigin`), `Content-Type: application/javascript`, `Cache-Control: no-cache`.
- **Mixed content:** una página `http` puede pedir `https`; lo que Chrome bloquea es al revés. No aplica.
- **Private / Local Network Access:** controla pedidos de un sitio más público hacia uno más privado (internet → red local
  o `127.0.0.1`). Acá los pedidos a Indumix son del **mismo origen** y los pedidos a nuestro sistema van de la red local a
  internet. **No aplica.** (Sí aplicaría a una página `https` hablando con `127.0.0.1`.)

### 6.4 Límites y validación (todas las rutas del puente)

| Ruta | Tamaño máx. | Frecuencia | Validación |
|---|---|---|---|
| `estado` | 8 KB (`content-length` y largo real) | 1 cada 1,5 s por puesto (update condicional; si no actualiza, 429 con `Retry-After`) | hasta 60 variables, nombres de la lista vigente (7.2), valores string ≤ 80; `eventos` ≤ 10; `pc_at` ISO |
| `reporte` | 16 KB | 30 por hora por puesto (cuenta `cargas_eventos` tipo `reporte`) | nombres de la lista de reporte, valores ≤ 80, `NCarga` entero > 0 |
| `diagnostico` | 64 KB | 1 cada 30 s | nombres con la expresión de 6.1, valores ≤ 200 |
| `config` | — | — | — |

- Todo cuerpo se lee como texto, se corta en el límite y se parsea; claves que no están en el esquema → 400. Números con
  coma o punto (`parseNumero` tolerante).
- Horas del cuerpo: se corrigen con la diferencia `ahora_servidor − pc_at` del mismo envío (D12). Se aceptan hasta 7 días
  atrás (cola sin internet) y 2 min adelante (después de corregir).

## 7. Indumix: protocolo y variables

### 7.1 Leer y escribir

- **Leer:** `POST /cgi-bin/ILRReadValues.exe` con el XML
  `<body><version>1.2</version><client>hmi.js</client><client_ver>1.6.40.150.09</client_ver><file_name>inicio.html</file_name><action>Read</action><item_list_size>N</item_list_size><item_list><i><n>VAR</n></i>…</item_list></body>`.
  Se copian los mismos valores de cliente que usa la pantalla (funcionó el 17/12). Respuesta: `<i><n>VAR</n><v>valor</v></i>`.
  - Una sola lectura por tic con todas las variables (≤ 40 por pedido). Tiempo de espera 2,5 s.
  - **Parser con expresiones regulares** (no `DOMParser`, para probarlo en Node): decodifica `&lt; &gt; &amp; &quot;
    &apos; &#NN;`, acepta `<v/>` vacío, ignora `<i>` sin `<n>`, y si la respuesta no tiene ningún `<i>` es error.
  - Los nombres se escapan al armar el XML.
- **Escribir** (solo 6.1): `GET /cgi-bin/writeVal.exe?Receta.neReporte+N`.

### 7.2 Variables del estado (lista inicial, en `lib/carga/indumix.ts` → la baja `config`)

`@GV.nReceta`, `@GV.Registro.m3Carga`, `@GV.Cliente`, `@GV.Camion`, `@GV.Observacion`, `@GV.Registro.NCiclo`,
`@GV.Registro.NaCiclo`, `@GV.Registro.m3Ciclo`, `Receta.Proceso`, `@GV.PB_INICIO`, `@GV.PB_PARADA`,
`@GV.PB_SUSPENCION`, `@GV.Cont_Ciclo`.

Se suman cuando se descubran (7.4): «TIEMPO DE CARGA», «EN CICLO», el reloj del PLC, los pesos real/objetivo por salida y
las humedades. Sumarlas es cambiar la lista en `lib/carga/indumix.ts` y publicar: **no** cambia el script ni el marcador.

**Rótulos vacíos (D11):** `Cliente`, `Camion`/`Camión`, `Observacion`/`Observación` (sin importar mayúsculas, tildes ni
espacios) y el texto vacío se guardan como `null`. Función pura `textoPlanta()`.

### 7.3 Reporte (`Receta.Reporte_WEB.*`)

Campos: `HoraIni`, `HoraFin`, `Cliente`, `Camion`, `Observacion`, `Receta`, `RecetaT`, `M3`, `NCiclos`, `NCarga`, `R*`,
`T*`, `C*`, `CAguaExt`.

- `reporteDesdeIndumix(crudo, mapa)` (servidor, puro) arma un `ReportePlanta` (`lib/carga/tipos.ts`): `numero = NCarga`,
  `inicio_plc/fin_plc` crudos, textos con `textoPlanta()`, `receta`, `receta_nombre = RecetaT`, `m3`, `ciclos`.
- **`R*`, `T*`, `C*` → salidas:** se supone R = real, T = teórico, C = teórico corregido por humedad, y un índice por
  salida. **Los nombres exactos y el orden de las salidas no se conocen**: van en una tabla `MAPA_REPORTE`
  (`Salida → {real, teorico, corregido}`) con `confirmado: false`. Mientras no esté confirmada, el reporte se sube
  **sin `cargas_materiales`** (la carga queda con su cabecera, contador, horas y m³). Se confirma con el diagnóstico.
- `CAguaExt` > 0 → una fila de `cargas_agua_extra` (`origen='indumix_reporte'`, litros ≤ 500, `at` = fin o lectura).
- Un reporte con `NCarga` vacío o 0, o sin `HoraFin`, se descarta (lugar vacío).
- **Huella** (servidor): `sha256(puesto | NCarga | HoraIni | HoraFin | M3)`. Es el `pedido` del evento `reporte`.

### 7.4 Modo diagnóstico (para descubrir lo que falta)

Botón **"Diagnóstico"** en la pestaña del puente (solo lectura, cualquiera lo puede abrir):

1. **Leer una lista**: cuadro de texto con variables (trae las de 7.2 y las de reporte, más candidatas). Las lee **de a
   una por pedido** (una que no exista no rompe las demás), cada 2 s, y muestra nombre, valor, y **hace cuánto cambió**.
   Botón **"Grabar 15 min"**: guarda la secuencia de cambios con hora.
2. **"Enviar al sistema"**: sube la tabla o la grabación a `POST /api/carga/puente/diagnostico` → `cargas_eventos`
   (`tipo='diagnostico'`, `carga_id` nulo). Se ve en `/carga › Puente de la planta › Último diagnóstico`.
3. **Escuchar a Indumix** (segundo marcador, «Puente · escuchar», se toca **en la pestaña de Indumix**): durante 2 minutos
   envuelve `XMLHttpRequest`/`fetch` de esa página **sin cambiar nada** y anota qué variables pide la pantalla de Indumix
   en cada `item_list`. Así aparecen los nombres de «TIEMPO DE CARGA», «EN CICLO», el reloj, los pesos y los de
   `Reporte_WEB` sin adivinar. Al terminar los manda a `diagnostico` y deja la página como estaba.

**Qué hay que confirmar en la primera carga con diagnóstico:**
- `Cont_Ciclo`: ¿sube **al arrancar** o **al terminar**? ¿se reinicia por día o al apagar? ¿`NCarga` del reporte es el
  mismo número?
- La variable de «TIEMPO DE CARGA» (9:31 congelado): si corre durante la carga y se congela al terminar, es **la señal de
  fin** (8.2).
- «EN CICLO»: qué variable es y por qué sigue verde en reposo.
- El reloj del PLC (el texto «4:57 - 1/1/1970»).
- `Reporte_WEB`: nombres de `R*/T*/C*`, orden de las salidas, y **si el lugar 1 es el último reporte**.
- Si la pantalla de Indumix escribe `Receta.neReporte` al pasar reportes en REPORTE (condición de D6).

Candidatas para probar en la lista (son **suposiciones**: la que no existe vuelve vacía): `@GV.Registro.NCarga`,
`@GV.TiempoCarga`, `@GV.Registro.TiempoCarga`, `@GV.EnCiclo`, `@GV.EN_CICLO`, `@GV.Hora`, `@GV.Fecha`,
`@GV.Simulacion` (solo leer). Lo seguro sale de "Escuchar a Indumix".

## 8. Detección de carga nueva y de fin (en el script, puro)

`detectar(memo, lectura, ahoraMs) → { memo, eventos }`. Solo cuenta lecturas buenas: si Indumix no responde, los relojes
de "quieto" no avanzan, y con más de 60 s sin datos el estado pasa a `desconocido` hasta la próxima lectura buena.

### 8.1 Regla principal: el contador (D10)

- **Primera lectura** (o recarga del puente): se anota `Cont_Ciclo` como "visto". **No** se inventa una carga.
- **`Cont_Ciclo` sube** de `k` a `k+1`:
  - si sube **al arrancar** (lo más probable: el simulador modela así `contador_carga`): evento `carga_nueva`
    (`contador = k+1`, `inicio_pc` = ahora, selección de ese momento) y, si la carga `k` estaba abierta, `fin_sospechado`
    de `k`;
  - si sube **al terminar**: evento `carga_terminada` (`contador = k+1`, `fin_pc` = ahora).
  - Cuál de las dos: constante `CONTADOR_SUBE_AL = "inicio" | "fin"` en `lib/carga/indumix.ts`, que baja por `config`.
    **Confirmado `"inicio"` con la carga real del 17/12 (0.2).**
- **Sube más de 1** (el puente estuvo cerrado): un evento por cada número salteado, marcado `visto_tarde: true` (sin
  horas); el reporte las completa.
- **Baja** (`k+1 < k`): reinicio del contador → evento `contador_reinicio` y se sigue desde el nuevo valor. No se cierra ni
  se crea nada por eso.

### 8.2 Fin de la última carga (cuando el contador sube al arrancar)

La última carga del día no tiene "la siguiente" que la cierre. En orden:
0. **Proceso → «Fin» con NaCiclo → 0 (0.2): fin real**, con el último camión y remito, el tiempo suspendido y el de cada
   ciclo. Mientras se pueda leer el Proceso, no se estima nada (una suspensión larga haría que la estimación cierre la
   carga antes de tiempo).
1. Si se descubre la variable de «TIEMPO DE CARGA»: **fin = cuando deja de cambiar** durante ≥ 10 s.
2. Si no (sin poder leer el Proceso): con la carga abierta, cuando `NaCiclo` llega a `NCiclo` se anota esa hora; **fin estimado = esa hora + la
   duración de un ciclo** de esa misma carga (la diferencia entre los cambios de `NaCiclo`; si fue de un ciclo solo, 110 s).
   Evento `fin_sospechado` con `fin_estimado: true`, después de 30 s más sin cambios.
3. El **reporte** (si `lee_reportes`) confirma: `HoraFin` pasada a hora real manda sobre la estimación (10).

Fuera de 0 (el «Fin» con NaCiclo 0 de una carga abierta) y de las suspensiones, `Proceso`, «EN CICLO», `PB_INICIO` y
`PB_PARADA` **no deciden**: sus cambios se mandan como eventos (`proceso`,
`pb_parada`) para aprender. Ejemplo del 17/12: `Proceso = "Fin"` con «EN CICLO» verde y `NaCiclo 4/4` en reposo **no**
genera ningún fin.

### 8.3 Cuándo leer reportes (solo con `lee_reportes`)

- Después de cada `fin_sospechado` / `carga_terminada` / `carga_nueva` (que cierra la anterior), con la planta quieta
  ≥ 30 s.
- Al arrancar el puente: los 10 (puesta al día después de un corte).
- Con la planta quieta, cada 10 min: el lugar 1 (por si se escapó algo).
- Lee hasta encontrar el reporte de los contadores pendientes (o los 10). El script recuerda los últimos 30 reportes
  aceptados (por `NCarga|HoraIni|HoraFin`) para no volver a subirlos; igual el servidor deduplica.
- Cada lugar: escribe `neReporte = n`, espera 700 ms, lee `Receta.neReporte` + `Reporte_WEB.*` **en el mismo pedido**;
  si `neReporte ≠ n` o dos lecturas seguidas no coinciden, reintenta 2 veces; si sigue, corta (alguien está usando
  REPORTE), restaura y vuelve a probar en 5 min.

## 9. Cargas, asignación y emparejador

### 9.1 Función compartida (D13)

`lib/carga/emparejar-servidor.ts › registrarCargaIndumix(sb, puesto, entrada, usuario)`. La ruta actual
`/api/carga/indumix` (simulador, sesión) pasa a llamarla **sin cambiar su comportamiento con el simulador**; la del
puente también.

### 9.2 Carga nueva (desde el estado)

Evento `carga_nueva` / `carga_terminada` / `visto_tarde`:
1. **Si el puesto tiene una "Próxima carga" pendiente vigente** (9.6.a): esa fila se convierte en la carga — se le pone
   `contador_planta`, `estado='leida'`, horas y datos de Indumix, y queda `union_remito='elegido en la planta'`. Se
   consume la **primera** carga que el servidor registra después de elegirla. Con `visto_tarde` (varias de golpe), se
   usa la de **menor** contador y se avisa en la pantalla.
2. Si no, se crea `cargas` con `puesto_id` real, `origen='indumix'`, `estado='leida'`, `contador_planta`,
   `receta_numero`, `m3` (= `m3Carga`), `ciclos`, `m3_ciclo`, textos con `textoPlanta()`, `inicio_at`/`fin_at` según el
   evento, `dia_planta` (fecha AR de inicio o fin; si no hay hora, la de recepción). `simulada` queda en `false` por el
   trigger (puesto `indumix`).
- **Ya existe** una carga del puesto con ese `contador_planta` y hora a ±12 h → se actualiza (no se duplica).
- `fin_sospechado` → actualiza `fin_at` (con `hora_estimada = true` si es estimado) y, **si la carga todavía no tiene
  despacho**, corre el emparejador automático (9.4).

### 9.3 Reporte

Se busca la carga del puesto con `contador_planta = NCarga` (±12 h). Si está, se **completa**: `inicio_plc`, `fin_plc`,
`fin_at` desde `HoraFin` (10), `m3_cargados`, `cargas_materiales` (si el mapa está confirmado), agua extra. **No cambia
el despacho que tenga.** Si no está (el puente no la vio), se **crea** igual que 9.2 con `hora_estimada`. Idempotencia:
`pedido = 'rep:' + huella` (7.3) en el evento `reporte` + el índice que ya existe.

### 9.4 Emparejador automático (respaldo)

Corre **solo** sobre cargas sin despacho y sin la marca "no es de un despacho", al tener hora de fin. Candidatos: los
despachos de **la misma planta**, no de prueba, sin carga viva (ver 9.5), creados entre `fin − 120 min` y `fin + 60 min` (la carga termina entre 60 min antes y 2 h después del despacho;
corregido en la revisión del 17/12).
1. **Remito en Observación** (si no es rótulo): como hoy.
2. **Patente en Camión** (si no es rótulo) + hora: como hoy.
3. **Planta + hora + m³** (nuevo, `emparejarPorHora()` puro en `lib/carga/auditoria.ts`):
   - candidatos con `|m³ despacho − m³ carga| ≤ 0,1` (si la carga tiene m³);
   - si hay **receta asociada a fórmula** en el puesto (cuando se lean las recetas), se prefiere el de esa fórmula;
   - se elige el más cercano en hora **solo si** es el único candidato, o si su distancia es menor que **la mitad** de la
     del segundo. Si no, **no se une**: la carga queda en "¿Qué camión es?" (9.6.b) con los posibles marcados.
   - Unión marcada `union_remito = 'por hora y m³'`.
4. Sin hora de fin: solo 1 y 2.

**Ventana:** hoy el plantista despacha en la tablet y carga en Indumix sin orden fija entre las dos; por eso es más ancha
hacia atrás (−60 min). Se revisa con la primera semana.

### 9.5 Ajustes al emparejador actual

1. Los despachos "ya usados" **no cuentan cargas simuladas** (`simulada = false` en la consulta). **Cambiado en la revisión del 17/12
   (M2):** una carga simulada viva sí ocupa el despacho (el índice `cargas_despacho_principal_key` no deja unir otra),
   igual que en la lista a mano; el choque de 9.5.2 queda para las carreras.
2. Si el insert choca con `cargas_despacho_principal_key` (el despacho tiene una carga simulada viva), **se graba la carga
   sin despacho** y se avisa en la alerta. Hoy ese choque se devuelve como `duplicado` y **la carga real se perdería**.
3. `fin_at` puede ser nulo (hora desconocida): no se reemplaza por "ahora".
4. **Etapa `lectura`**: si se une, **no** se crea alerta. Si no se une: alerta `carga_desde_indumix` con título «Carga de
   Indumix sin despacho (N° 34)» y los posibles en `detalle`; se cierra sola (`cerrada_sola`) cuando alguien la asigna
   (9.6) o la marca "no es de un despacho".

### 9.6 Asignar el despacho desde `/carga` (D17)

En `/carga` con el puesto real, para quien tiene **`carga.cargar`** (es lo que usa el plantista en la PC de la planta;
desde otro equipo con el mismo permiso anda igual, porque no mueve la planta). **Escribe solo en `cargas` (y en la
alerta). Nunca en Indumix.**

**Lista de despachos** (la misma en a, b y c): despachos de la planta **del día** (desde las 00:00 AR; si es antes de las
06:00, también los de la noche anterior), no de prueba, **sin carga viva**, más nuevos arriba. Cada renglón, una línea:
`hora · R 886 · AA303CC · obra · 8 m³`. Los posibles del emparejador (9.4) van primero con la etiqueta «posible». Buscador
arriba (como `components/despacho/buscador`).

**a) Antes: "Próxima carga"** (botón en la columna izquierda, siempre a la vista):
- Toque 1: abre la lista. Toque 2: elige el despacho. Queda arriba un renglón fijo: «**Próxima carga: R 886 · AA303CC ·
  8 m³** · ✕».
- En la base: una fila `cargas` del puesto real con `estado='pendiente'`, `origen='indumix'`, `dispatch_id`, `remito`,
  `remito_tipo`, `mixer_id`, `formula_id`, `pedido_id`, `m3` del despacho, `created_by`. Es la misma forma que la cola
  de la etapa B: **no hay tabla nueva**.
- **Una sola por puesto**: elegir otra cancela la anterior (`estado='cancelada'`, `resolucion` con motivo
  «reemplazada»). ✕ la cancela.
- **Vence a las 2 h** sin carga: se cancela sola («venció») la próxima vez que se lee o llega un evento.
- Al llegar la carga (9.2.1) el renglón desaparece y la carga aparece en "Cargas de hoy" con su remito.
- Si los m³ de la carga difieren en más de 0,1 de los del despacho, la carga se une igual (lo eligió una persona) y
  queda la bandera «Dif. volumen» de la auditoría, que ya existe.
- Como la fila tiene `dispatch_id` y estado de cola, la tarjeta del camión en Despacho muestra el indicador que ya existe
  («En cola de carga»). No se cambia nada del despacho.

**b) Durante / después: "¿Qué camión es?"**
- Toda carga **de hoy** del puesto real sin despacho y sin la marca "no es de un despacho" (la que está cargando ahora
  incluida, apenas el puente ve subir el contador) muestra un **cartel ámbar bien visible arriba de la planta en vivo**:
  «**Carga N° 34 · 12:41 · 8 m³ · receta 1 — ¿Qué camión es?**», con la lista abajo (posibles primero) y el botón
  **«No es de un despacho (prueba o descarte)»**.
- Un toque en un renglón la une: `dispatch_id`, `remito`, `remito_tipo`, `mixer_id`, `formula_id`, `pedido_id`,
  `union_remito='elegido en la planta'`, y cierra la alerta. Aviso con **«Deshacer»** durante 10 s.
- «No es de un despacho»: pide un motivo corto opcional (atajos «Prueba», «Descarte», «Otro») y deja `resolucion =
  {modo: 'sin_despacho', motivo, por, at}` y `union_remito='sin despacho'`. Sale de "Sin remito" en la auditoría y queda
  con su propia etiqueta.
- Si hay varias sin despacho, se muestra la más vieja primero, con «1 de 3».
- Si el emparejador automático la une antes, el cartel no aparece; en "Cargas de hoy" queda «unida por hora y m³ ·
  **Cambiar**» (abre la misma lista).

**c) Auditoría: "Unir a mano"** (para lo que quedó suelto de días anteriores): en el detalle de una carga sin despacho,
«Unir con un despacho» con la misma lista pero de ±3 h de su hora, y «Deshacer unión». Hoy pide `carga.cargar` para las
cargas de hoy y `carga.editar` para las de días anteriores.

**Reglas comunes** (en el servidor, no solo en la pantalla):
- Solo cargas del puesto `sistema='indumix'`, no simuladas.
- El despacho tiene que ser de la misma planta, no de prueba y no tener otra carga viva (lo garantiza también
  `cargas_despacho_principal_key`: si choca, «Ese despacho ya tiene una carga»).
- Toda unión, cambio, deshacer o "no es de un despacho" va a `cargas_eventos` (`tipo='union'`, con quién, de qué a qué) y
  a Actividad.
- No cambia nada del despacho (`dispatches`), del stock ni de Indumix.

## 10. Reloj

- Toda hora que se guarda sale de la **PC**, corregida con la diferencia PC ↔ servidor del mismo envío (D12). La
  diferencia se guarda en `vivo.deriva_s`; si pasa 120 s, `/carga` avisa "La hora de la PC de la planta está corrida N
  min" (solo aviso: las horas ya salen corregidas).
- La hora de Indumix (`HoraIni`, `HoraFin`, reloj) se guarda **cruda** (`inicio_plc`, `fin_plc`).
- `HoraFin` → hora real con `horaEstimada()` de `lib/carga/reloj.ts`, con la referencia del mismo día de Indumix:
  1. el reloj del PLC leído en vivo junto con la hora del envío (cuando se descubra la variable);
  2. si no, el par (`fin_pc` visto en vivo, `HoraFin`) de la carga anterior del mismo día de Indumix.
  Si no hay referencia o el formato no se entiende, `fin_at` queda con la estimación de 8.2 o nulo, y `hora_estimada`.
- Si el reloj del PLC se lee en vivo, el script manda `reloj_reinicio` cuando vuelve para atrás (`seReinicio()`), y el
  servidor anota "Indumix arrancó a las hh:mm" en `vivo`.

## 11. Sin internet

- **Estados**: no se encolan (son de un momento). Al volver, va el último.
- **Eventos y reportes**: cola en `localStorage` (`rebucret_puente_cola`) del origen de Indumix, en orden.
  - **Tope**: 300 registros o 1 MB. Lleno: se descartan primero los eventos `proceso`/`pb_*` más viejos; los
    `carga_*` y reportes, nunca (Indumix guarda solo 10 reportes: con más de 10 cargas sin internet y sin puente, esas se
    pierden también allá; se avisa "N cargas sin reporte").
  - **Reenvío**: uno por vez, el más viejo primero, al volver la conexión y cada 10 s; con error de red o 5xx, espera
    creciente hasta 60 s.
  - **Sin duplicar**: cada evento lleva `id` (`getRandomValues`, 16 bytes) → `cargas_eventos.pedido`; los reportes, la
    huella del servidor. Lo ya subido responde `duplicado` y sale de la cola.
  - **Respuestas**: 2xx o `duplicado` → sale; 401/403 de credencial → frena todo y muestra "Código del puesto rechazado";
    409 (puesto apagado) → pausa; 413/400/422 → pasa a `rebucret_puente_rechazados` (máx. 50) y sigue (mismo patrón que
    `usar-puente-simulado.ts`); 429 → espera `Retry-After`.
- La pestaña muestra "N por subir" y lo manda en el estado (`vivo.por_subir`).
- **Asignación sin internet**: "Próxima carga" y "¿Qué camión es?" necesitan internet en la PC (son de `/carga`). Si no
  hay, se asigna después: el cartel queda hasta que se resuelva.

## 12. Rutas

| Ruta | Auth | Qué hace |
|---|---|---|
| `GET /puente/indumix.js` | — (archivo público) | El script. CORS para el origen de Indumix |
| `OPTIONS /api/carga/puente/*` | — | Preflight (6.3) |
| `GET /api/carga/puente/config` | credencial | `{puesto: {id, nombre, etapa}, intervalo_ms, variables_estado, variables_reporte, contador_sube_al, lee_reportes, version_script}` |
| `POST /api/carga/puente/estado` | credencial | `{v, version, instancia, pc_at, indumix_ok, indumix_error?, valores, actividad, carga_abierta?, por_subir, eventos?}` → `puestos_carga.vivo/vivo_at`; eventos → `cargas_eventos` (y 9.2 si son `carga_*`/`fin_sospechado`). Responde `{ok, config_cambio?}` |
| `POST /api/carga/puente/reporte` | credencial | `{v, instancia, pc_at, leido_pc_at, crudo, vivo?: {inicio_pc, fin_pc}, reloj_ref?}` → 9.3 y 9.4. Responde `{ok, duplicado?, carga_id, union}` |
| `POST /api/carga/puente/diagnostico` | credencial | 7.4 |
| `POST /api/carga/puente/credencial` | sesión, `carga.editar` | `{puesto_id, accion: "generar" \| "revocar" \| "lee_reportes", valor?}`. `generar` devuelve el token una vez |
| `GET /api/carga/puente/credencial?puesto_id=` | sesión, `carga.editar` | `{existe, creado_at, creado_por, ultimos4, lee_reportes, ultimo_diagnostico}` |
| `POST /api/carga/proxima` (nueva) | sesión, `carga.cargar` | `{puesto_id, dispatch_id}` crea o reemplaza la "Próxima carga"; `{puesto_id, cancelar: true}` la cancela (9.6.a) |
| `GET /api/carga/despachos-para-unir?puesto_id=&carga_id=` (nueva) | sesión, `carga.ver` | La lista de 9.6 con los «posibles» marcados |
| `POST /api/carga/[id]` `accion: "unir" \| "desunir" \| "sin_despacho"` | sesión, `carga.cargar` (hoy) / `carga.editar` (días anteriores) | 9.6.b y c |
| `POST /api/carga/puesto` | (existe) | **Cambio:** con `sistema='indumix'` solo acepta `apagado` y `lectura` ("Las etapas B y C de la planta real no están habilitadas") |

## 13. Base de datos

Migración `supabase/migrations/202612171200_carga_puente_lectura.sql` (D14, **aprobada por Bautista**), que corre él a
mano, probada antes en `BEGIN … ROLLBACK` con `lock_timeout` 2 s:

1. `ALTER TABLE public.puestos_carga ADD COLUMN IF NOT EXISTS vivo jsonb, ADD COLUMN IF NOT EXISTS vivo_at timestamptz;`
   (`vivo_at` = hora del servidor al recibir).
2. `INSERT` del puesto **"Canning · Indumix"** (`sistema='indumix'`, `etapa='lectura'`, `usa_kilos_reales=false`) con
   `ON CONFLICT (plant_id, sistema) DO NOTHING`.
3. Copia del **mapa de salidas vigente** del simulador al puesto nuevo (`puesto_salidas`, `cambiado_por = 'Copia del
   simulador (17/12)'`), con `WHERE NOT EXISTS`.
4. **Simulador a `etapa='apagado'`** (Bautista, 17/12), solo si hoy no está apagado.
5. `NOTIFY pgrst, 'reload schema';`

**Qué pasa con los datos ya cargados:**
- Las dos columnas nuevas quedan nulas en el puesto simulador. No se toca ninguna carga, alerta, receta ni despacho.
- **Con el simulador apagado**, Despachar deja de mandar órdenes a la cola simulada y deja de salir el mail «[PLANTA
  SIMULADA]» a Juan. Las cargas simuladas que estén en su cola quedan ahí como están (se ven eligiendo «Simulador» en
  `/carga`); no se borran ni se cancelan. Se puede volver a prender desde Recetas de la planta.
- Se puede correr dos veces.
- La credencial va en `integraciones` (fila nueva, sin cambio de esquema). La "Próxima carga" y las uniones van en
  `cargas` con columnas que ya existen. **No hay tabla nueva**, así que la migración de RLS pendiente (`202611241900`)
  no necesita cambios.
- El contenido de `vivo` (receta, m³, textos de Indumix) tiene el mismo nivel de exposición que `cargas`, que ya se lee
  igual.

**Filtro por planta:** todo va por `puesto_id`, y el puesto lleva `plant_id` de Canning. El emparejador y la lista de
despachos filtran `dispatches.plant_id = puesto.plant_id`.

**Volumen:** una fila que se pisa cada 3 s cargando y cada 15 s en reposo (heartbeat). Eventos: unos 3–6 por carga.

## 14. Pantallas

### 14.1 `/carga` con el puesto real

- **Qué puesto se ve:** función nueva `cargarPuestos(sb, plantId)` (todos los activos y los apagados). `/carga` y
  `/carga/auditoria` muestran **el de `sistema='indumix'` si existe**, con un selector chico "Planta real · Simulador".
  La elección se recuerda en el equipo. `cargarPuesto()` no cambia (D8).
- **Cartel** (en lugar de "PLANTA SIMULADA"): «PLANTA REAL · SOLO LECTURA — el sistema no mueve la planta».
- **Señal** (arriba, función pura `estadoSenal(vivo_at, ahora)`):
  - ≤ 20 s: punto verde «Planta en vivo · última señal hace N s»;
  - 20–60 s: ámbar «Señal demorada · hace N s»;
  - > 60 s o sin datos: rojo «**Sin señal de la planta** desde hh:mm» + «En la PC de la planta: tocá el marcador
    “Puente Rebucret”»;
  - con señal pero `vivo.indumix_ok = false`: rojo «El puente está abierto pero **Indumix no responde** (red local)».
- **Sin** "Esta es la PC de la planta / Otro equipo", **sin** controles del simulador, **sin** CARGAR, PARAR, Suspender,
  Bocina ni Extra agua (D15). En su lugar, fijo abajo a la derecha y chico: «Para parar: PARAR de Indumix o parada de
  emergencia».
- **Cartel "¿Qué camión es?"** (9.6.b) arriba de la planta en vivo, solo con `carga.cargar`. Sin ese permiso se ve el
  texto «Carga N° 34 sin despacho» sin botones.
- **Planta en vivo, igual en todos los equipos**, leída de `puestos_carga.vivo` cada 2 s mientras la pestaña está a la
  vista (consulta liviana: solo `vivo, vivo_at`):
  - línea de estado: «Cargando · carga N° 34 · ciclo 2/4 · 2 m³ por ciclo» / «Libre · última carga N° 33 terminó 10:31» /
    «Desconocido»;
  - receta N, m³ de la carga, y el despacho elegido si lo tiene («R 886 · AA303CC · obra»); los textos de Indumix solo si
    no son rótulos;
  - `Proceso` tal cual, en gris (dato, no decide);
  - `PlantaVivo` con un adaptador `estadoPlantaDesdeVivo()`: muestra el mapa de salidas; **pesos solo si se descubren
    sus variables**; si no, un renglón «Pesos en vivo: falta identificar sus variables (Diagnóstico)».
- **Columna de la izquierda** (en lugar de la cola):
  - arriba, **«Próxima carga»** (9.6.a): el botón o el renglón fijo con ✕;
  - abajo, **«Cargas de hoy»** del puesto real: hora de fin, N°, m³, receta, y el despacho con cómo se unió («elegido en
    la planta», «por hora y m³», …) y «Cambiar», o «Sin despacho» (ámbar) o «No es de un despacho» (gris). Al tocar una,
    el detalle de la auditoría (con materiales si los hay).
- **Recetas de la planta** con el puesto real: sin "Armar las 20 recetas del simulador"; etapas solo Apagado / A; un
  renglón «Las recetas de Indumix todavía no se leen (próximo paso)»; la sección **Puente de la planta** (5.3).
- Igual que hoy: la pantalla la ven quienes tienen `carga.ver` y las funciones nuevas (ver pregunta 19.1).

### 14.2 La pestaña del puente

- **Título de la pestaña** (se ve en la barra aunque no esté al frente): «● Puente OK 12:41» / «▲ Puente sin internet
  (3)» / «✕ Puente: Indumix no responde» / «✕ Puente: falta el código».
- **Renglón grande**, según el caso:
  - verde: «Conectado al sistema · último envío 12:41:05»;
  - ámbar: «Sin internet · se guarda en esta PC · 3 por subir · último envío 12:30:10»;
  - rojo: «Indumix no responde desde 12:40:50 (red local)»;
  - rojo: «El sistema rechazó el código del puesto: pedile uno nuevo a Bautista»;
  - rojo: «Ya hay otro puente abierto en esta PC: cerrá esta pestaña»;
  - gris: «El puesto está apagado en el sistema: no se envía nada».
- Segundo renglón: «Indumix: Libre · contador 33» / «Cargando N° 34 · ciclo 2/4».
- Pie: «Solo lectura: este puente no maneja la planta. No cierres esta pestaña. El camión se elige en el sistema
  (Carga). Versión 1.» + [Diagnóstico] [Cambiar código].
- En modo "misma pestaña" (5.1), lo mismo en un cuadro de 280 px, minimizable.

## 15. Archivos

| Archivo | Qué | Patrón a copiar |
|---|---|---|
| `public/puente/indumix.js` (nuevo) | El script (5, 7, 8, 11, 14.2) | La cola y sus respuestas de `components/carga/usar-puente-simulado.ts` (`vaciarCola`) |
| `next.config.mjs` | `headers()` para `/puente/:path*` (6.3) | — |
| `lib/carga/indumix.ts` (nuevo, puro) | Listas de variables, `CONTADOR_SUBE_AL`, `MAPA_REPORTE`, `textoPlanta`, `parseNumero`, `normalizarEstado`, `reporteDesdeIndumix`, `huellaReporte`, `estadoSenal`, validación de cuerpos | `lib/carga/reloj.ts` (puro, sin imports de ejecución) |
| `lib/carga/puente-credencial.ts` (nuevo) | Formato, generar, hash, verificar (`timingSafeEqual`) | `lib/auth/clave.ts` |
| `lib/carga/puente-servidor.ts` (nuevo) | CORS, `opciones()`, `exigirPuente(req)` (credencial + puesto + etapa), lectura con límite, update condicional de `vivo` | `lib/carga/servidor.ts` (`exigirCarga`, `error`) |
| `lib/carga/emparejar-servidor.ts` (nuevo) | `registrarCargaIndumix()` (9.1–9.5), consumo de la "Próxima carga" | cuerpo actual de `app/api/carga/indumix/route.ts` |
| `lib/carga/asignar.ts` (nuevo, puro) | Lista de despachos para unir (filtros y orden de 9.6), vencimiento de la próxima, reglas de quién puede unir qué | `lib/carga/cierre.ts` |
| `lib/carga/auditoria.ts` | `emparejarPorHora()`, rótulos vacíos en `emparejar()`, etiqueta "no es de un despacho" en `banderas()` | `emparejar()` |
| `lib/carga/datos.ts` | `cargarPuestos()`; `Puesto` suma `vivo`/`vivo_at` | `cargarPuesto()` |
| `app/api/carga/indumix/route.ts` | Llama a la función compartida (sin cambio con el simulador) | — |
| `app/api/carga/puente/{config,estado,reporte,diagnostico,credencial}/route.ts` (nuevos) | Sección 12 | `app/api/gps/conectar/route.ts` (secreto en `integraciones`) |
| `app/api/carga/proxima/route.ts`, `app/api/carga/despachos-para-unir/route.ts` (nuevos) | 9.6 | `app/api/carga/enviar/route.ts` |
| `app/api/carga/[id]/route.ts` | `unir` / `desunir` / `sin_despacho` | casos existentes |
| `app/api/carga/puesto/route.ts` | Etapas permitidas por sistema | — |
| `components/carga/usar-datos-carga.ts` | Puesto elegido + consulta liviana de `vivo` | — |
| `components/carga/pantalla-carga.tsx` | Rama del puesto real (14.1) | — |
| `components/carga/asignar-despacho.tsx` (nuevo) | Lista de despachos, "Próxima carga", cartel "¿Qué camión es?", "No es de un despacho", Deshacer | `components/despacho/buscador`, tarjetas de `components/carga/*` (12 px, sin negritas, punto 26 de carga-planta.md) |
| `components/carga/recetas-planta.tsx` | Sección Puente de la planta; sin "Armar" ni B/C para el real | — |
| `components/carga/comun.tsx` | `CartelLectura`, `Senal` | `CartelSimulada` |
| `components/carga/auditoria-carga.tsx` | Elección de puesto; "Unir con un despacho" / "Deshacer unión" | — |
| `scripts/puente-falso.mjs` (nuevo) | Manda estados, eventos y reportes inventados a un preview con una credencial de prueba | — |
| `lib/__tests__/carga-puente.test.mjs` (nuevo) + `package.json` (`test:carga` lo suma) | Sección 16 | `lib/__tests__/carga.test.mjs` |
| `supabase/migrations/202612171200_carga_puente_lectura.sql` (nueva) | Sección 13 | `202610211800_carga_planta.sql` |
| `lib/carga/puente.ts` | Solo el comentario: el puente de lectura de la etapa A es `public/puente/indumix.js` | — |
| `docs/migracion-loop/carga-planta.md` | "Hecho" al terminar | — |

**No se tocan:** `cargarPuesto()`, `components/despacho/*`, `app/api/carga/enviar`, `app/formulas`, `ajustar_stock_carga`,
el simulador (salvo su etapa, en la migración).

## 16. Pruebas puras (`npm run test:carga`)

### 16.1 Script (se carga con `vm` en un contexto sin `window`: solo define funciones)

1. **Parser XML**: respuesta normal; `<v/>` vacío; entidades; variable que falta; respuesta sin `<i>` → error; basura → error.
2. **Armado del pedido**: `item_list_size` igual a la cantidad; nombres escapados.
3. **Escritura**: `escribirNeReporte` acepta 1..10 y rechaza 0, 11, "1", 1.5, `"1+@GV.PB_INICIO"`; el texto del archivo
   tiene **una sola** aparición de `writeVal`.
4. **Detección** con secuencias inventadas (lecturas cada 3 s):
   - contador 33 → 34 con `CONTADOR_SUBE_AL="inicio"` → `carga_nueva` 34 y `fin_sospechado` 33;
   - igual con `"fin"` → `carga_terminada` 34;
   - **reposo del 17/12** (receta 1, 8 m³, NaCiclo 4/4, Proceso «Fin», contador 33 fijo durante 10 min) → **ningún evento**;
   - primera lectura con contador 33 → nada (no inventa carga);
   - salto 33 → 36 (puente cerrado) → tres eventos `visto_tarde`;
   - contador baja 40 → 1 → `contador_reinicio`, sin carga;
   - Indumix no responde 2 min en medio de una carga → no hay `fin_sospechado` por esos 2 min;
   - última carga del día: NaCiclo 1 → 2 → 3 → 4 cada 110 s y después quieto → `fin_sospechado` con
     `fin_estimado` ≈ hora del 4 + 110 s;
   - `Proceso` pasa a «Fin» con NaCiclo 2/4 → solo evento `proceso`.
5. **Rótulos**: «Cliente», «Camion», «Camión», « observacion », «» → vacíos; «AA 303 CC» queda.
6. **Cola**: tope y orden de descarte; 2xx/duplicado sale; 401 frena; 409 pausa; 400 a rechazados; 5xx reintenta; un
   evento con el mismo `id` no se encola dos veces.

### 16.2 Servidor

7. **Credencial**: formato válido; puesto distinto al del token → rechazo; hash distinto → rechazo; revocada → rechazo;
   el token nunca aparece en lo guardado.
8. **CORS**: `OPTIONS` con `Origin: http://192.168.0.10` → encabezados de 6.3; otro origen → 403 sin ACAO; sin `Origin` → 403.
9. **Cuerpos**: variable fuera de la lista → 400; más de 8 KB → 413; `pc_at` raro → 400; valores largos → 400.
10. **Deriva**: PC 5 min atrasada → las horas guardadas salen en hora del servidor.
11. **`reporteDesdeIndumix`**: con el mapa sin confirmar no arma materiales; con mapa de prueba sí; `CAguaExt` 0 → sin
    agua extra; `NCarga` 0 → descartado; misma entrada → misma huella.
12. **Emparejador** (con `baseFalsa`, como las pruebas actuales):
    - rótulos + un solo despacho con mismos m³ a 10 min → `por hora y m³`;
    - dos despachos con mismos m³ a 10 y 15 min → **no une**, alerta con 2 posibles;
    - a 5 y 40 min → une el de 5;
    - m³ distintos → no une;
    - carga que ya tiene despacho (elegido en la planta) → el emparejador no la toca;
    - carga marcada "no es de un despacho" → no la toca;
    - despacho con carga **simulada** → sigue siendo candidato;
    - choque con `cargas_despacho_principal_key` → carga grabada sin despacho (no `duplicado`);
    - etapa `lectura` y unida → sin alerta;
    - el simulador por la ruta vieja → mismo resultado que hoy.
13. **Carga por contador**: `carga_nueva` 34 dos veces → una carga; reporte con `NCarga` 34 → completa esa misma sin
    cambiar su despacho.
14. **Próxima carga**:
    - elegida y después `carga_nueva` 34 → la fila pendiente pasa a `leida` con contador 34 y `elegido en la planta`;
    - elegir otra antes → la primera queda `cancelada` «reemplazada»; hay una sola pendiente;
    - elegida hace 2 h 1 min → vencida, la carga 34 se crea sin despacho;
    - `visto_tarde` 35 y 36 con una pendiente → se usa en la 35;
    - un despacho de otra planta, de prueba o con carga viva → rechazado.
15. **Unir / desunir / sin despacho**: sin `carga.cargar` → 403; carga de ayer con `carga.cargar` y sin `carga.editar` →
    403; carga simulada → 400; unir cierra la alerta; deshacer vuelve todo a nulo; cada uno deja su evento.
16. **`estadoSenal`**: 10 s ok; 30 s demorada; 90 s sin señal; nulo sin señal.

`tsc` sin errores nuevos sobre los archivos tocados y `next build --webpack` bien.

## 17. Criterios de aceptación

### 17.1 En el preview (Bautista, sin la planta, con `scripts/puente-falso.mjs`)

1. El obrero prueba la migración en `BEGIN … ROLLBACK`: aparece "Canning · Indumix" en etapa A con el mapa de salidas
   copiado, y el simulador queda `apagado`.
2. `/carga` muestra la planta real con el cartel de solo lectura, «Sin señal de la planta», **sin** CARGAR ni PARAR, y
   el selector para volver al simulador.
3. Puente de la planta: genera el código (se ve una vez), lo revoca, copia el marcador; Actividad registra las dos cosas
   sin el código.
4. Con el puente falso: la planta en vivo cambia cada ~3 s en otro equipo (celular); la señal pasa a ámbar y a rojo al
   cortarlo.
   **No hay "despacho de prueba"** (revisión del 17/12, H5): la lista para unir no muestra despachos de prueba. Se prueba
   **fuera de horario** con despachos reales del día, sabiendo que la carga del puente falso queda unida a uno de verdad
   hasta que se borra con `scripts/puente-falso.mjs --limpiar` (todo lo del puente falso queda marcado: `created_by`
   «Puente falso», la nota y los eventos con pedido `falso-…`). Por defecto el puente falso manda 0,7 m³, que no coincide
   con ningún despacho, para que el automático no lo una solo.
5. **Próxima carga**: se elige un despacho real del día en 2 toques; la carga que manda el puente falso aparece en "Cargas
   de hoy" con ese remito, «elegido en la planta». Después, «Cambiar» o «Deshacer» y `--limpiar`.
6. **¿Qué camión es?**: una carga del puente falso sin próxima elegida muestra el cartel; un toque la une; «Deshacer» la
   vuelve atrás (si fue un «Cambiar», al despacho de antes); «No es de un despacho» la saca de "Sin remito".
7. Con `--m3` igual al de un único despacho del día, la carga se une sola «por hora y m³» y se puede «Cambiar» (y después
   `--limpiar`).
8. La Entrega del despacho, Fórmulas y `/api/carga/enviar` se comportan igual que en `main` (con el simulador apagado,
   Despachar no manda órdenes a ninguna cola).

### 17.2 En la planta (en producción, solo lectura, Bautista presente; D18)

Antes: Bautista corre la migración y se publica con el puesto en A y `lee_reportes` apagada.

- **P1.** El marcador abre la pestaña del puente con el origen de Indumix (404 o `about:blank`, la que ande), pide el código
  una vez y queda «Conectado al sistema».
- **P2.** Durante 30 min, en la red **solo** hay pedidos a `ILRReadValues.exe` (DevTools › Network de la pestaña del
  puente). Con `lee_reportes` apagada, **ningún** `writeVal.exe`.
- **P3.** El plantista elige «Próxima carga» en `/carga` (en la misma PC), carga en Indumix como siempre, y en `/carga`
  desde el celular se ve el contador subir y la carga con su N° y su remito en menos de 10 s. **Probar la «Próxima carga»
  con la planta recién después de P5** (revisión del 17/12, M10): hasta confirmar si el contador sube al arrancar o al
  terminar, la «Próxima carga» se puede consumir en la carga equivocada.
- **P4.** Una carga sin elegir antes: aparece «¿Qué camión es?» y el plantista la resuelve en 1–2 toques.
- **P5.** Diagnóstico de una carga enviado al sistema: queda resuelto `CONTADOR_SUBE_AL`, la variable de «TIEMPO DE
  CARGA», «EN CICLO», el reloj, los nombres de `Reporte_WEB`, el orden de los lugares y si REPORTE escribe
  `neReporte`. El obrero ajusta las constantes (sin cambiar el marcador).
- **P6.** Solo después de P5 **y** del OK de Egacom, con `lee_reportes` prendida: después de una carga, en Network aparecen
  solo `writeVal.exe?Receta.neReporte+N` con N entre 1 y 10 y al final el valor que tenía; la pantalla REPORTE de Indumix
  queda donde estaba; la carga se completa con `HoraFin` y, con el mapa confirmado, con sus materiales.
- **P7.** Pestaña del puente en segundo plano (Indumix al frente) durante 30 min: `/carga` mantiene la señal verde
  (≤ 20 s). Si falla: puente en una ventana aparte visible, o modo "misma pestaña".
- **P8.** Internet cortado 5 min: la pestaña dice «Sin internet… N por subir»; al volver se sube todo y no hay cargas
  repetidas.
- **P9.** Recargar la pestaña del puente: `/carga` pasa a «Sin señal» antes de 70 s; tocar el marcador lo vuelve a andar
  sin pedir el código. Dos veces el marcador: el segundo dice «Ya hay otro puente abierto».
- **P10.** Durante toda la prueba Indumix funciona como siempre (el plantista no nota nada).

## 18. Etapas siguientes (solo enunciadas, NO se especifican acá)

- **B · Orden preparada:** el sistema escribe en Indumix la selección (receta, m³, cliente, camión y remito en
  Observación) y la lee de vuelta; el plantista aprieta CARGAR **en Indumix**. La "Próxima carga" de esta spec es su
  anticipo: la misma elección, que en B además se escribe en Indumix.
- **C · Cargar desde el sistema:** CARGAR con permiso firmado de un solo uso (60 s), confirmación de "camión abajo",
  PARAR siempre visible.
- Las dos, **siempre desde la PC de la planta, nunca remoto**, con todas las reglas de 3.2.
- **Camino a evaluar (pedido de Bautista: abrir su sistema en la PC de la planta y accionar la planta desde ahí; decisión
  aparte):** la página `/carga` y la pestaña del puente en la **misma PC**, hablando por `window.postMessage` entre
  ventanas. La página del sistema abre la del puente con `window.open`; el puente acepta mensajes **solo** de ese
  `opener` y **solo** del origen `https://www.produccionrebucret.com`, y exige el **permiso firmado de un solo uso**
  de 3.2.3 para arrancar. Así la orden nunca viaja de la nube a la planta (regla 3.2.2): sale de la página abierta en la PC
  de la planta. A resolver en esa spec: cómo verifica el puente el permiso sin un secreto expuesto en la pestaña, el
  script fijado con huella (D3) como condición, y si sigue siendo preferible al servicio local de 3.3.
- Antes de B o C: **consultar a Egacom** (P2, P3, P4, P13 y P14 de la sección 14 del diseño) y probar todo con
  `@GV.Simulacion` (cómo se prende y qué hace, también a confirmar con Egacom).

## 19. Preguntas que quedan (con recomendación)

1. **¿Quién usa `/carga` en la PC de la planta?** La pantalla y sus rutas piden, además de `carga.ver`/`carga.cargar`, el
   interruptor de funciones nuevas, que hoy tienen solo Bautista y Juan. Sin resolverlo, **el plantista no puede usar
   "Próxima carga" ni "¿Qué camión es?"**. Opciones: (a) prender las funciones nuevas a Titan y David desde Usuarios: no
   hay código, pero también ven las otras pantallas en prueba; (b) que la sección Carga deje de pedir el interruptor y
   la controle solo su permiso (un cambio chico en `PantallaCarga` y `exigirCarga`), pero los operarios hoy tienen
   `carga.ver`, así que la verían todos. **Recomiendo (b)** y sacar `carga.ver` a quien no la necesite desde Usuarios.
   No frena la programación: el obrero deja el interruptor como está hasta la respuesta.

## 20. Respuestas de Bautista (17/12/2026) — mandan sobre lo anterior

1. **Schema: sí**, la migración chica (13).
2. **Simulador: sí, apagarlo** (`apagado`) en la misma migración (13.4).
3. **Cliente, Camión y Observación: no se les pide escribir en Indumix.** «Tendrían que poder ponerlo en mi sistema
   directamente» → D17 y 9.6: "Próxima carga" (antes), "¿Qué camión es?" y "No es de un despacho" (durante/después), en
   1–2 toques con `carga.cargar`; el emparejamiento por hora + planta + m³ queda de respaldo y lo dudoso va a ese cartel
   y a "Unir a mano". Escribe solo en `cargas`, nunca en Indumix. Es el anticipo de la etapa B.
4. **Prueba: sí, el puente en producción en solo lectura** (puesto en A, `lee_reportes` apagada); las pantallas antes en el
   preview con `scripts/puente-falso.mjs` (D18, 17).
5. **Marcador con huella: sí. Pestaña propia: sí. `neReporte`: llave apagada** hasta confirmarlo con DevTools en la planta
   y el OK de Egacom (D1, D3, D6, P5–P6).
6. **B y C:** queda anotado como camino a evaluar el `postMessage` entre la página del sistema y la pestaña del puente en
   la misma PC, con el permiso firmado de 3.2.3 (18). Decisión aparte.
