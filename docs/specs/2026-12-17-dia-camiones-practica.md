# Programación · Día: modo práctica con un día de ejemplo (17/12/2026)

Spec del arquitecto. Rama `feat/programacion-dia-camiones` (sigue sobre lo de
[2026-12-16-programacion-dia-camiones.md](2026-12-16-programacion-dia-camiones.md)). Pedido del dueño: «¿Cómo hago para
mostrarles a los operarios cómo funciona? ¿No me podés cargar un escenario ficticio para probarlo en el sistema?».
Ampliado y aprobado el 17/12: **dos escenarios** a elegir, un día inventado y un día real anonimizado.

**Regla de oro:** la práctica **no escribe nada** en la base ni llama a ninguna API (Zomatik, WhatsApp, mail, mapa,
Actividad). Todo vive en memoria. **Sin cambios de schema. Sin dependencias nuevas.**
**Repo público:** ni en código, ni en pruebas, ni en el archivo del día real van obras, clientes, patentes, choferes,
teléfonos, coordenadas ni montos reales.

## 0. Qué hay hoy (relevado en la rama)

| Pieza | Qué hace | Dónde |
|---|---|---|
| Hook del día | `useRepartoDia({ dia, plants, activo })`: `cargar()` → `leerDatosDia(createClient(), …)`; efecto que llama `/api/geo/ruta`; `guardar()` (reparto) y `guardarTrasladoForm()` escriben. Todo lo demás (ajustes, edición del reparto, perfil, prioridades, cortes, Alquilado, `ordenarDia`, `descartar`) es estado en memoria que pasa por `armarVistaDia` | `components/reparto-camiones.tsx` 63–261 |
| Bloque del día | `RepartoCamiones`: escriben `guardarSoloReparto`, `guardarMisFilas`, `guardarYConfirmar` (horas, métodos, reparto, último ingreso, viajes, `logActivity`, 👍), `alternarConfirmado` (👍); llama `/api/programacion/armado-dia` en `llamarMail`; lee `cargarEmpresasBombeo`; «Armar viajes» abre el gerenciador vía `onArmarViajes` | `components/reparto-camiones.tsx` 287–985 |
| Armado puro | `armarVistaDia(d: DatosDia, opts)`: no toca la base. Con `leidoAt` vacío no aplica «desde ahora» | `lib/reparto-dia.ts` 227–332 |
| Vista Día con el interruptor | Selector Canning · Hudson · Ambas, flechas de día, «Tiempos y camiones» (lee y **guarda** tiempos de planta y traslado), `RepartoCamiones` y `GerenciadorViajes`. Su propio `cargar()` (pedidos de una planta) y la tabla vieja con `guardarHora`/`guardarMetodo` **solo se ven sin el interruptor** | `components/programacion-dia.tsx` 115–790 |
| Datos de prueba | `datos()`, `pedidoDia()`, `fila()` arman un `DatosDia` sin base | `lib/__tests__/reparto-por-viaje.test.mjs` 373–384 |

Conclusión: el armado ya es puro. Alcanza con darle al hook un `DatosDia` armado en memoria y cortar los cuatro lugares
que tocan la red (carga, ruta, guardados, mail). No hace falta tocar el motor, `armarVistaDia`, el gráfico ni el cartel.

## 1. Objetivo

Que Bautista (y cualquier operario con la vista nueva) pueda abrir la vista «Día · ordenar camiones» con un día de
ejemplo, tocar todo y ver cómo reacciona el sistema, sin riesgo de cambiar nada real. Con el día real, además, comparar
lo que pasó ese día con lo que propone el sistema.

## 2. Alcance

1. Botón **«Practicar»** en la vista Día (con el interruptor), con dos escenarios: **«Día inventado (para aprender)»** y
   **«Un día real con las dos plantas»**.
2. Mientras se practica: cartel ámbar bien visible arriba, selector de escenario y **«Salir de la práctica»**.
3. Escenario 1: `DatosDia` inventado en `lib/reparto-practica.ts` (sección 5.1).
4. Escenario 2: `DatosDia` armado desde `lib/practica/dia-real.json` (forma en 5.2), con el cuadro **«Lo que pasó ese
   día»** (5.3).
5. En la práctica funcionan, en memoria: selector Canning · Hudson · Ambas, hora y método de cada pedido, prioridad
   normal/fuerte, último ingreso, tiempos del plan, reparto por camión (arranca, traslados, termina), «Volver a la
   sugerencia», Alquilado, cartel de opciones con Usar/Deshacer, gráfico por camión, desplegable por pedido,
   «Ordenar el día» y «Descartar cambios».
6. Lo que escribe o llama afuera queda **deshabilitado u oculto** (sección 7), con guarda en el código además del botón.
7. Pruebas automáticas (sección 10).

## 3. Fuera de alcance

- Simular guardados en memoria (Guardar y confirmar, 👍, Guardar reparto): se ven deshabilitados (D5).
- Gerenciador de viajes, mail del armado, «Tiempos y camiones» (tiempos de planta y traslado) en la práctica.
- Link directo `?vista=dia&practica=1` (tocaría `programacion-tabs.tsx`; se suma después si hace falta).
- Práctica sin el interruptor de funciones nuevas (D3).
- Vuelta real por obra en el motor: la vuelta sigue siendo ida × 0,87 (fase 2 de la spec del 16/12). En el día real,
  la vuelta medida solo se muestra en el cuadro.
- Más escenarios, un editor de escenarios o elegir otro día real desde la pantalla.
- Cambios en `lib/reparto.ts`, `armarVistaDia`, `reparto-grafico.tsx`, `reparto-opciones.tsx`.

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Una segunda instancia del hook** para la práctica: `useRepartoDia({ dia: mañana, plants, activo: ve && !!practica, practica })`, al lado del real. Se renderiza `RepartoCamiones` con una u otra | El día real y sus cambios sin guardar quedan intactos: salir de la práctica vuelve exactamente a como estaba. La práctica no puede tocar el estado real | Flag sobre el mismo hook (mezcla estados; al salir se pierde lo editado); ruta aparte `/programacion/practica` (pantalla paralela) |
| D2 | Entrada por **botón «Practicar»** en la fila de controles de la vista Día, con menú de dos escenarios. Sin parámetro en la URL | Es lo que Bautista usa para mostrar en planta; no toca `programacion-tabs.tsx` | `?practica=1` (se puede sumar después) |
| D3 | **Solo con el interruptor (`ve`)** y con las dos plantas encontradas (5.4). Adentro, **todo editable para cualquiera**: se ignoran `editaReparto`, `editaTodo` y `ajustaPedido` (nada se escribe) | La práctica enseña la vista nueva, que solo existe con el interruptor. Bautista lo prende a quien quiera entrenar | Abrirla sin `ve` (mostraría una pantalla que el operario no usa en real) |
| D4 | **Datos 100 % en memoria.** No se llama `leerDatosDia` ni se leen pedidos, camiones, tiempos ni repartos. De la base solo se usa el `plants` (id y nombre) que la vista ya tiene, para que el selector y los colores anden. Ids propios `practica-…` (no son uuid: si algo intentara escribir, la base lo rechaza; no empiezan con `escenario-`, que es el Alquilado) | Restricción del pedido; nada real mezclado | Leer camiones o tiempos reales (mezcla datos y depende de la base) |
| D5 | **Lo que escribe se ve deshabilitado** con `title` «Es una práctica: no se guarda» (Guardar y confirmar, Guardar, Guardar reparto, 👍); lo que llama afuera **no se muestra** (mail, Armar viajes, Tiempos y camiones). Además, cada función que escribe arranca con una guarda `if (rep.practica) return` | Una sola regla, fácil de revisar y de probar; el operario ve dónde está el botón. Simular guardados obliga a fingir «lo guardado manda» y el día guardado: más código y más lugares donde divergir | Guardar en memoria (más superficie, confunde «¿se guardó?») |
| D6 | **Fecha de la práctica = mañana**; `leidoAt` vacío | La vista no lo trata como día pasado ni corta por «desde ahora»; armado determinístico | Fecha fija (quedaría pasada) |
| D7 | Día real en **`lib/practica/dia-real.json`** (no en `lib/__fixtures__/`), cargado con **import dinámico** solo al elegir ese escenario, y validado por `validarDiaReal` (lista cerrada de campos y formatos, 5.2) en la app y en las pruebas. Si no valida, el escenario se ve deshabilitado con el motivo | `__fixtures__` es de pruebas; este archivo lo usa la app y va al navegador. La validación cerrada es lo que impide que se cuele un dato real | Import estático (lo bajarían todos); sin validar |
| D8 | Los tiempos reales del día real entran **como datos del pedido** (ida, descarga por viaje, ida desde la otra planta). La vuelta la calcula el motor como siempre | El motor no se toca | Sumar vuelta por pedido al motor |
| D9 | **«Lo que pasó ese día»** es un cuadro aparte con cifras del archivo (no se recalculan), contra el resultado vivo del sistema; la tardanza se mide contra la **hora pedida original** en las dos columnas | Comparar lo mismo con lo mismo aunque se muevan horas en la práctica | Rearmar lo real con el motor |

## 5. Escenarios (`lib/reparto-practica.ts`, nuevo, puro)

Exporta (nombres orientativos; la forma la decide el obrero):

```ts
export type EscenarioPractica = "inventado" | "real"
export const TEXTO_PRACTICA = "Es una práctica: no se guarda"
export const ESCENARIOS_PRACTICA: Record<EscenarioPractica, { nombre: string; cartel: string }>
export function plantasPractica(plants: { id: string; name: string }[]): { canning: string; hudson: string } | null
export function datosInventado(fecha: string, plants: { id: string; name: string }[]): DatosDia
export function validarDiaReal(x: unknown): { ok: true; dia: DiaReal } | { ok: false; error: string }
export function datosDiaReal(dia: DiaReal, fecha: string, plants: { id: string; name: string }[]): DatosDia
export function filasLoQuePaso(dia: DiaReal, vista: VistaDia): { filas: FilaLoQuePaso[]; resumen: string[] }
```

Solo importa de `@/lib/reparto-dia` (`limitesDia`, `isoDelDia`, tipos), `@/lib/reparto` y `@/lib/planificador` (`aMin`,
`aHora`), y tipos de `@/lib/gps-viajes`. **Nada** de Supabase, `fetch`, `programacion-acciones`, `activity-log`,
`zomatik`, `whatsapp`, `mailer`.

`DatosDia` de los dos escenarios (lo común):

| Campo | Valor |
|---|---|
| `fecha`, `base` | la que recibe, `limitesDia(fecha).base` |
| `plants` | las dos de `plantasPractica` (ids y nombres reales de la vista) |
| `plantRows` | armadas en memoria: `t_carga_min`, `t_descarga_directa_min`, `t_descarga_bomba_min`, `tolerancia_puntualidad_min`, `bocas_carga`, `jornada_inicio` 07:00, `jornada_fin` 18:00, `t_lavado_min` 0 |
| `mixers` | `practica-<id>`, patente ficticia, 8 m³, `active: true`, `status: "available"` (o `"maintenance"` si `en_taller`) |
| `pedidosHoy` | `practica-<id>`, `status: "scheduled"`, `dispatched_m3: 0`, `scheduled_arrival_time = isoDelDia(fecha, hora)`, `viaje_min`, `m3_por_viaje`, `espaciado_min`, `descarga_min` (si viene), `clients.name`, `formulas.code`, `construction_sites` `{ id: "practica-o-<n>", name, travel_time_minutes: ida, gps_lat: -34, requires_pump, reception_hours_end: "HH:MM:00" o null }`, `created_by: "Práctica"`, `confirmado_at: null` |
| `pedidosManana`, `viajes`, `despachos`, `gpsDespachos` | vacíos |
| `amanecer` | una fila por camión: `{ mixer_id, plant_id, fuente: "practica", texto: "práctica", tomado_at: base }` |
| `guardado`, `ayer` | `{ disponible: false, reparto: null, origen: null, actualizadoPor: null, actualizado: null }` |
| `traslado` | `{ disponible: false, fila: { plant_a, plant_b, minutos: 50 (o el del archivo), km: null, litros: null } }` |
| `tiempos` | `null` (salvo 5.2) |
| `armadoMail`, `leidoAt` | `null`, sin definir |

### 5.1 Escenario 1: día inventado

Plantas (las dos iguales): carga 12 min, descarga directa 25 min y con bomba 20 min por 8 m³, tolerancia 15, una boca.
Traslado 50 min. Camiones de 8 m³:

| Camión | Patente | Amanece |
|---|---|---|
| c1 | AA901AA | Canning |
| c2 | AA902AA | Canning |
| c3 | AA903AA | Hudson |
| c4 | AA904AA | Hudson |
| c5 | AA905AA | Hudson |

Pedidos (la idea de cada uno, entre paréntesis):

| # | Planta | Obra | Cliente | Fórmula | m³ | m³/viaje | Método | Llega | Ida | Último ingreso | Otros |
|---|---|---|---|---|---|---|---|---|---|---|---|
| p1 | Canning | Obra Norte | Cliente A | H25 | 12 | 3 | bomba | 07:30 | 10 | 18:00 | `espaciado_min` 20 (losa con bomba, viajes chicos; ajustado por el obrero el 17/12, ver abajo) |
| p2 | Hudson | Barrio Los Álamos | Cliente B | H30 | 48 | 8 | directo | 07:00 | 20 | 18:00 | (pavimento temprano: ocupa Hudson hasta media mañana) |
| p3 | Canning | Edificio Mirador | Cliente C | H21 | 16 | 8 | directo | 10:30 | 30 | 18:00 | (se superpone con p4) |
| p4 | Canning | Galpón del Oeste | Cliente D | H21 | 16 | 8 | directo | 10:30 | 20 | 18:00 | (se superpone con p3: el cartel propone mover uno) |
| p5 | Hudson | Casa Lote 14 | Cliente E | H21 | 6 | 6 | directo | 12:30 | 55 | 17:00 | (chico y lejos) |
| p6 | Hudson | Plaza Central | Cliente F | H25 | 12 | 8 | directo | 15:30 | 25 | 16:00 | (de tarde, pegado al último ingreso) |

La intención: Hudson se libera del pavimento a media mañana y la sugerencia manda camiones a Canning (traslado) para
la bomba y los dos de las 10:30, y vuelven a Hudson para la tarde. **Si con estos números la prueba 10.1 no da** (sin
traslado, sin opción en el cartel o con choques), el obrero ajusta horas, idas o m³ **del escenario** (nunca el motor
ni los umbrales de la prueba), actualiza esta tabla y lo anota en el encabezado de `lib/reparto-practica.ts`.

**Ajuste del obrero (17/12):** con los números originales (Obra Norte 24 m³ y 25 min de ida) la prueba 10.1 no daba:
la sugerencia mandaba un camión de Hudson a Canning al arrancar (sin traslado de día) y el cartel proponía mover Obra
Norte. Con Obra Norte en 12 m³ y 10 min de ida: Hudson termina el pavimento 09:48, AA903AA y AA905AA pasan a Canning
(09:09 y 10:05) para los dos pedidos de las 10:30, AA901AA y AA902AA pasan a Hudson para la tarde, y el cartel propone
mover Galpón del Oeste a las 11:15 («ningún pedido se perjudica»).

### 5.2 Escenario 2: un día real de Canning

> 17/12, Bautista: el día real de dos plantas no se entendía; se reemplazó por un día real **solo de Canning** con **los nombres de las obras** (Bautista aprobó publicarlos; clientes y patentes siguen cambiados). `obra` acepta el nombre de la obra (letras, números, espacios, «·», «.», «-»; hasta 40).

Lo prepara el coordinador, ya anonimizado, en **`lib/practica/dia-real.json`** (D7; si lo dejó en
`lib/__fixtures__/practica-dia-real.json`, el obrero lo mueve). Si al programar todavía no está, el obrero arma uno
de relleno con la misma forma y `"nota": "RELLENO"`, y lo avisa: el revisor no aprueba con el relleno.

Forma (todas las claves; **ninguna otra**):

```json
{
  "version": 1,
  "nota": "De dónde sale y qué se cambió (texto libre, sin fecha exacta ni nombres)",
  "etiqueta": "Un jueves de noviembre",
  "traslado_min": 50,
  "plantas": {
    "canning": { "carga_min": 12, "descarga_directa_min": 25, "descarga_bomba_min": 20, "tolerancia_min": 15, "bocas_carga": 1 },
    "hudson":  { "carga_min": 10, "descarga_directa_min": 30, "descarga_bomba_min": 22, "tolerancia_min": 15, "bocas_carga": 1 }
  },
  "camiones": [
    { "id": "c1", "patente": "AA901AA", "capacidad_m3": 8, "amanece": "canning", "en_taller": false }
  ],
  "pedidos": [
    { "id": "p1", "obra": "Obra 1", "cliente": "Cliente A", "planta": "canning", "hora": "07:30", "m3": 24,
      "m3_por_viaje": 3, "metodo": "bomba", "formula": "H25", "ida_min": 25, "ida_otra_planta_min": 40,
      "descarga_min_por_viaje": 18, "espaciado_min": null, "ultimo_ingreso": "18:00" }
  ],
  "real": {
    "pedidos": [ { "id": "p1", "primera_llegada": "07:48", "fin": "11:05", "viajes": 8, "camiones": 3, "vuelta_min": 24 } ],
    "traslados": [ { "camion": "c3", "de": "hudson", "a": "canning", "sale": "09:40" } ],
    "noche": [ { "camion": "c3", "duerme": "canning" } ]
  }
}
```

| Campo | Regla de `validarDiaReal` |
|---|---|
| Claves | exactamente las de arriba en cada nivel (una clave de más o de menos = inválido) |
| `version` | 1 |
| `nota`, `etiqueta` | texto ≤ 200 caracteres, sin `$`, sin `@`, sin 6 o más dígitos seguidos, sin fecha `dd/mm` |
| `id` | camión `^c\d{1,2}$`, pedido `^p\d{1,2}$`, únicos; las referencias de `real` existen |
| `patente` | `^AA9\d\dAA$` (serie ficticia 9xx, la misma del escenario 1) |
| `obra` / `cliente` | nombre de la obra (`^[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñü0-9 ·.-]{1,39}$`) / `^Cliente [A-Z]{1,2}$` |
| `formula` | null o `^H[\w\s\-/.,]{1,14}$` |
| `planta`, `amanece`, `de`, `a`, `duerme` | `canning` o `hudson` (`amanece` y `duerme` también null) |
| `metodo` | `bomba` o `directo` |
| Horas (`hora`, `ultimo_ingreso`, `primera_llegada`, `fin`, `sale`) | `HH:MM`; `ultimo_ingreso` puede ser null (sin corte) |
| Números | `m3` 0–200; `m3_por_viaje` 1–10; `capacidad_m3` 1–12; minutos 1–240; `bocas_carga` 1–3; opcionales en null |
| En todo el archivo | ningún uuid, ningún mail, ninguna coordenada |

Cómo se arma el `DatosDia` (`datosDiaReal`): igual que la tabla común. `plantRows` desde `plantas` (`carga_min` →
`t_carga_min`, etc.). `viaje_min` y `travel_time_minutes` = `ida_min`. `descarga_min` (por 8 m³, lo que espera el
motor) = `round(descarga_min_por_viaje × 8 / m3_por_viaje)`; null si no viene. Si algún pedido trae
`ida_otra_planta_min`, `tiempos` es un `TiemposGps` mínimo con solo
`obras["practica-o-<n>"].ida = { [su planta]: { min: ida_min, viajes: 1 }, [la otra]: { min: ida_otra_planta_min, viajes: 1 } }`,
`obra: null`, `m3: null`, `plantas: {}` (así el motor usa la vuelta directa a la otra planta, como en un día de
verdad); si ninguno lo trae, `tiempos: null`. `real` **no entra al armado**: es solo para 5.3.

### 5.3 «Lo que pasó ese día» (solo escenario 2)

`filasLoQuePaso(dia, vista)`, pura. Una fila por pedido, en el orden de la hora pedida:

| Obra | Planta | Pidió | Ese día: 1.er camión | Ese día: terminó | Con el sistema: 1.er camión | Con el sistema: termina |
|---|---|---|---|---|---|---|
| Obra 1 | Canning | 07:30 | 07:48 (18 min tarde) | 11:05 | 07:30 (a horario) | 10:20 |

- «a horario» si llega hasta la tolerancia de la planta; si no, «N min tarde». Las dos columnas contra la **hora pedida
  del archivo** (D9). La columna del sistema sale de `vista.resultado` (lo que se ve ahora, con los cambios de la práctica).
- Si trae `vuelta_min`, en la celda de la obra, chico: «vuelta real ~N min».
- `resumen`: «Ese día: 3 pedidos tarde (85 min en total) · 2 traslados (AA903AA pasó de Hudson a Canning 09:40; …)» y
  «Con el sistema: 1 pedido tarde (15 min) · 1 traslado».

### 5.4 Plantas

`plantasPractica` busca en `plants` la que tiene «canning» y la que tiene «hudson» en el nombre (sin importar
mayúsculas). Si falta alguna, devuelve null y el botón «Practicar» no aparece.

## 6. Pantalla

### 6.1 `components/programacion-dia.tsx`

- Estado `practica: EscenarioPractica | null` y `diaPractica = mañana` (memo).
- `repPractica = useRepartoDia({ dia: diaPractica, plants, activo: ve && !!practica, practica })` (D1).
- Fila de controles, con `ve` y `plantasPractica(plants)`: botón **«Practicar»** (ícono `GraduationCap` de lucide) con
  menú: «Día inventado (para aprender)» y «Un día real con las dos plantas».
- Con `practica`:
  - Arriba de todo, cartel ámbar de ancho completo, letra grande: **«PRÁCTICA — día inventado. Nada de lo que toques se
    guarda.»** o **«PRÁCTICA — un día real (nombres y patentes cambiados): {etiqueta}. Nada de lo que toques se
    guarda.»**. Adentro: botonera «Día inventado · Día real» (cambiar = empezar de cero ese escenario) y botón
    **«Salir de la práctica»**. Si el día real no valida: la opción deshabilitada con el motivo.
  - Se ocultan las flechas de día, «Hoy», «Mañana» y «Tiempos y camiones» (y su panel se cierra). El título del día
    dice «Día de práctica».
  - Sigue el selector Canning · Hudson · Ambas (el mismo `planVista`).
  - Escenario real: debajo del cartel, `PracticaLoQuePaso` (6.3), plegable, abierto al entrar.
  - `<RepartoCamiones key={"practica-" + practica} rep={repPractica} dia={diaPractica} vista={…} />` **sin**
    `onArmarViajes` ni `onGuardado`. El `RepartoCamiones` real no se renderiza.
- `cambiarDia` y el gerenciador siguen con el `rep` real (en la práctica no se ven).

### 6.2 `components/reparto-camiones.tsx`

Hook `useRepartoDia({ dia, plants, activo, practica = null })`:

- `cargar`: con `practica`, `datos = practica === "inventado" ? datosInventado(fechaDia, plants) : datosDiaReal(...)`
  (el JSON con `await import("@/lib/practica/dia-real.json")` + `validarDiaReal`; si falla, `errorPractica` con el
  motivo). **Nunca** `createClient` ni `leerDatosDia` en esa rama.
- Efecto de la ruta del mapa: no corre con `practica`.
- `guardar` y `guardarTrasladoForm`: con `practica`, devuelven `TEXTO_PRACTICA` sin hacer nada.
- Devuelve `practica` y `errorPractica`. El resto del hook, igual.

`RepartoCamiones`, con `rep.practica`:

- Permisos (D3): `editaReparto = true`; `ajusta(p) = true`.
- Título: «Camiones del día · PRÁCTICA · {día}».
- «Guardar y confirmar» visible para todos, **deshabilitado**, `title` = `TEXTO_PRACTICA`; no se muestran «Guardar»
  (mis filas) ni «Guardar reparto». 👍 deshabilitado con el mismo `title`.
- Menú ⋯: «Ordenar el día» y «Descartar cambios» sí; «Ver el mail» no.
- No se renderiza el bloque del mail (estado, Ver el mail, Enviar ahora). No se llama `cargarEmpresasBombeo`.
- Aviso de cambios: «Cambios de la práctica ({…}): no se guardan.» en lugar de «Cambios sin guardar».
- Ayuda (?): primera línea «Es una práctica con un día de ejemplo: lo que toques no se guarda.».
- Guardas (D5): `guardarSoloReparto`, `abrirGuardarYConfirmar`, `guardarMisFilas`, `guardarYConfirmar`, `llamarMail`
  y `alternarConfirmado` empiezan con `if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }`.

### 6.3 `components/practica-lo-que-paso.tsx` (nuevo, chico)

Recibe `dia: DiaReal` y `vista: VistaDia | null`; muestra la tabla y el resumen de `filasLoQuePaso`. Tabla compacta
con `overflow-x-auto`, clases `dark:`. Título «Lo que pasó ese día» con (?) que dice: «Son los horarios reales de ese
día. La columna “Con el sistema” cambia cuando tocás algo abajo.». Sin lecturas ni escrituras.

## 7. Qué pasa con cada acción en la práctica

| Acción | Modo real | En la práctica |
|---|---|---|
| Selector de planta, hora ±5, método, prioridad, último ingreso ±15, tiempos del plan, reparto por camión, Volver a la sugerencia, Alquilado, cartel Usar/Deshacer, desplegable, gráfico, Ordenar el día, Descartar | memoria (hasta guardar) | igual, en memoria |
| Guardar y confirmar | escribe horas, métodos, reparto, último ingreso, viajes, Actividad, 👍 | visible y deshabilitado + guarda |
| Guardar (mis filas), Guardar reparto | escriben | no se muestran + guarda |
| 👍 | escribe | deshabilitado + guarda |
| Armar viajes / gerenciador | escribe viajes | no aparece |
| Ver el mail / Enviar ahora / estado del mail | `/api/programacion/armado-dia` | no aparece + guarda |
| Tiempos y camiones (tiempos de planta, traslado) | escribe `plants`, `traslados_plantas` | no aparece; `guardarTrasladoForm` con guarda |
| Ruta del mapa | `/api/geo/ruta` | no se llama |
| Empresas de bombeo | lee | no se lee |
| Pedidos, camiones, repartos, GPS del día | lee | no se leen |

## 8. Archivos

| Archivo | Cambio | Patrón |
|---|---|---|
| `lib/reparto-practica.ts` **(nuevo)** | Sección 5 | `datos()`/`pedidoDia()`/`fila()` de `reparto-por-viaje.test.mjs` |
| `lib/practica/dia-real.json` **(nuevo, del coordinador)** | Sección 5.2 | — |
| `components/reparto-camiones.tsx` | Hook con `practica` (6.2); `RepartoCamiones` con las ramas de práctica y las guardas | — |
| `components/programacion-dia.tsx` | Botón, cartel, segunda instancia del hook, ocultar flechas y Tiempos (6.1) | Botonera de `planVista` |
| `components/practica-lo-que-paso.tsx` **(nuevo)** | Sección 6.3 | Tablas de `RepartoOpciones` |
| `lib/__tests__/reparto-practica.test.mjs` **(nuevo)** | Sección 10; se suma a `test:reparto` en `package.json` | `reparto-por-viaje.test.mjs`, `control-stock.test.mjs` (lee el JSON con `readFileSync`) |
| `docs/migracion-loop/README.md` | Fila del registro (17/12): modo práctica, D1, D4, D5, D7 | Fila del 16/12 |

**No se tocan:** `lib/reparto.ts`, `lib/reparto-dia.ts`, `lib/programacion-acciones.ts`, `components/reparto-grafico.tsx`,
`components/reparto-opciones.tsx`, `components/gerenciador-viajes.tsx`, `components/programacion-tabs.tsx`, `lib/armado-dia*.ts`.

## 9. Base de datos

**Ninguna.** Sin schema, sin migraciones, sin escrituras ni lecturas nuevas. Los datos cargados no cambian. La práctica
no filtra por planta contra la base: usa solo el id y el nombre de las dos plantas que la vista ya tiene.

## 10. Pruebas (`lib/__tests__/reparto-practica.test.mjs`, sin base ni red)

Plantas de prueba `[{ id: "can", name: "Canning" }, { id: "hud", name: "Hudson" }]`, `FECHA = "2026-12-18"`.

1. **Escenario inventado:** `v = armarVistaDia(datosInventado(FECHA, plants))` →
   - 6 pedidos (3 por planta) y 5 camiones (2 amanecen en `can`, 3 en `hud`); todos los pedidos con viajes y m³ completos.
   - `v.resultado.traslados.length ≥ 1` (un traslado de día, no solo el arranque).
   - **Sin choques:** por camión, ordenados por `inicioCarga`, cada viaje empieza después de la `vuelta` del anterior
     (más el traslado si cambia de planta sin `otraPlanta`); por planta, las cargas `[inicioCarga, finCarga)` no se
     pisan (controles 1 y 2 de `reparto-por-viaje.test.mjs`, copiados).
   - `opcionesHora(v.entrada, v.resultado, null).filas.length > 0` y el pedido a mover es p3 o p4.
   - p1 con bomba; p2 en 6 viajes de 8 m³; p6 con corte 16:00.
   - Determinístico: dos llamadas dan el mismo `resultado.viajes`.
   - Sin datos reales: obras en la lista de 5.1, clientes `^Cliente [A-F]$`, patentes `^AA9\d\dAA$`, ids `^practica-`.
   - Nada para guardar: `guardado.disponible === false`, `viajes` y `despachos` vacíos, `armadoMail === null`.
2. **Día real:** el JSON (`readFileSync`) pasa `validarDiaReal`; `armarVistaDia(datosDiaReal(...))` da tantos pedidos
   como el archivo, sin choques (mismos controles); `filasLoQuePaso` da una fila por pedido con la tardanza real =
   `primera_llegada − hora` (o «a horario»).
3. **`validarDiaReal` rechaza:** una clave de más (por ejemplo `"telefono"`), una patente fuera de `AA9xxAA`, «Obra
   Los Pinos», un uuid en `nota`, una hora `7:30`, un pedido de `real` que no existe.
4. **`plantasPractica`:** con «Planta A/B» da null; con «CANNING»/«hudson» las encuentra.
5. **Estáticas (leen el código como texto):**
   - `lib/reparto-practica.ts` no contiene `createClient`, `supabase`, `fetch(`, `programacion-acciones`,
     `activity-log`, `logActivity`, `zomatik`, `whatsapp`, `mailer`, `/api/`.
   - En `components/reparto-camiones.tsx`, cada una de `guardarSoloReparto`, `abrirGuardarYConfirmar`,
     `guardarMisFilas`, `guardarYConfirmar`, `llamarMail`, `alternarConfirmado`, `guardar` y `guardarTrasladoForm`
     tiene la guarda de práctica como primera instrucción del cuerpo; la rama de práctica de `cargar` está antes de
     `leerDatosDia(createClient()`; el efecto de `/api/geo/ruta` corta con `practica`. La prueba tiene que fallar si se
     saca cualquiera de esas guardas.
   - En `components/programacion-dia.tsx`, el `<RepartoCamiones` que recibe `repPractica` no tiene `onArmarViajes` ni
     `onGuardado`.
6. Siguen en verde `test:reparto`, `test:armado`, `test:programacion`, `test:seguridad`. `tsc` sin errores nuevos en los
   archivos tocados; borrar `.next` y `next build --webpack`.

## 11. Criterios de aceptación (preview, con el interruptor)

1. En la vista Día aparece «Practicar»; al tocarlo, el menú con los dos escenarios.
2. **Día inventado:** cartel ámbar «PRÁCTICA — día inventado. Nada de lo que toques se guarda.»; día de mañana; no se
   ven las flechas de día ni «Tiempos y camiones». En Ambas: 5 camiones (AA901AA–AA905AA, 2 arrancan en Canning y 3 en
   Hudson), 6 pedidos (Obra Norte con bomba, Barrio Los Álamos 48 m³, Edificio Mirador y Galpón del Oeste a las 10:30,
   Casa Lote 14, Plaza Central). La línea de traslados y el gráfico muestran al menos un traslado entre plantas (tramo
   gris «→ Canning» o «→ Hudson»). El cartel de opciones propone mover Edificio Mirador o Galpón del Oeste.
3. Todo lo de la fila 1 de la sección 7 responde al instante; «Usar HH:MM» y «Deshacer» andan; cambiar un camión lo
   marca «a mano» y «Volver a la sugerencia» lo deja como estaba.
4. «Guardar y confirmar» y 👍 se ven deshabilitados y al pasar el mouse dicen «Es una práctica: no se guarda». No
   aparecen «Armar viajes», el mail ni «Ver el mail».
5. Abrir la práctica con un usuario que en real no puede editar (solo ver o cargar): adentro puede tocar todo.
6. **Nada sale a la base:** con las herramientas del navegador (pestaña Red), entrar, tocar todo y salir no genera
   ningún POST/PATCH/DELETE/RPC a Supabase ni llamadas a `/api/`. En `/actividad` no aparece nada nuevo.
7. **Salir de la práctica:** vuelve al día real tal como estaba, incluidos los cambios sin guardar que hubiera antes.
8. **Día real:** cartel con la etiqueta del archivo; obras «Obra N», clientes «Cliente X», patentes AA9xxAA. El cuadro
   «Lo que pasó ese día» muestra por pedido el primer camión real (con minutos tarde) y a qué hora terminó, al lado de
   lo que propone el sistema; mover una hora en la práctica cambia la columna del sistema y no la real.
9. Cambiar de escenario empieza de cero ese escenario.
10. Celular (360 px) y modo oscuro usables. Sin el interruptor no aparece «Practicar» y todo sigue como antes.

## 12. Riesgos

- **R1:** que un cambio futuro en `RepartoCamiones` sume un botón que escribe sin la guarda. Lo frena la prueba
  estática solo para las funciones listadas; el revisor tiene que mirar cualquier `createClient`/`fetch` nuevo en ese
  archivo.
- **R2:** el día real es público una vez subido (va en el repo y en el navegador). La validación cerrada evita nombres y
  patentes; horas, m³ e idas de un día no identifican a nadie. Igual, que el coordinador lo revise antes de subir.
- **R3:** si el escenario inventado deja de mostrar un traslado cuando se ajuste el motor (por ejemplo, la búsqueda de
  arranques del 18/12), la prueba 10.1 lo avisa: se ajusta el escenario, no la prueba.
- **R4:** la práctica arma el día con los tiempos de la sección 5, no con los de la base: puede dar otros números que un
  día real con los mismos pedidos. Es a propósito (D4).

## 13. Preguntas abiertas

Ninguna que frene. Para confirmar con Bautista en el preview: si quiere que la práctica se pueda abrir también **sin**
el interruptor (D3) para entrenar a gente antes de prenderles la vista nueva.
