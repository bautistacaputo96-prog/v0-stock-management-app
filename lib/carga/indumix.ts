/**
 * Puente de lectura de Indumix · etapa A (docs/specs/2026-12-17-puente-lectura-pestana.md).
 *
 * Lo que comparten el servidor (rutas /api/carga/puente/*) y las pantallas: listas de variables que se LEEN (las baja
 * la configuración del puente), cuándo sube el contador, el mapa del reporte, rótulos vacíos, validación de los cuerpos
 * que manda el puente, el reporte de Indumix pasado a nuestra forma y la señal del puente.
 *
 * Puro: sin React, sin Supabase, sin crypto y sin imports en tiempo de ejecución (se prueba con `node --test`).
 * El script que corre en la PC de la planta es `public/puente/indumix.js` (no importa este archivo: tiene sus propias
 * funciones, y estas listas le llegan por `GET /api/carga/puente/config`).
 */
import { INFO_SALIDA, SALIDAS, type EstadoPlanta, type Grupo, type RecetaPlanta, type Salida } from "@/lib/carga/tipos"

/**
 * Versión del script publicado (`public/puente/indumix-v4.js`; ver `rutaScript`). Tiene que coincidir con la del archivo
 * (lo controla una prueba). El v3 no se instaló nunca (spec 2026-12-23, decisión 7); el v2 queda de respaldo.
 */
export const VERSION_SCRIPT = 4
/** Versiones que se pueden elegir en «Copiar el marcador» (spec 2026-12-23, 10.5): la 4 recomendada, la 2 para volver atrás. */
export const VERSIONES_MARCADOR = [4, 3, 2] as const

/**
 * Dónde se publica cada versión del script. Desde la v3 cada versión tiene su propio archivo (`/puente/indumix-v3.js`)
 * y `/puente/indumix.js` queda CONGELADO en la v2: un marcador fija el script con su huella (SRI), así que si se pisa el
 * archivo un marcador viejo deja de cargar al recargar la pestaña. Así el marcador v2 de la planta sigue andando hasta
 * que se actualice. No borrar ni editar los archivos viejos.
 */
export function rutaScript(version: number): string {
  return version >= 3 ? `/puente/indumix-v${Math.floor(version)}.js` : "/puente/indumix.js"
}

/** Orígenes de la pestaña de Indumix que pueden hablar con /api/carga/puente/* (variable PUENTE_ORIGENES, separada por comas). */
export const ORIGENES_INDUMIX = ["http://192.168.0.10"]
export function origenesPermitidos(env: string | null | undefined): string[] {
  const l = String(env ?? "").split(",").map((x) => x.trim().replace(/\/+$/, "")).filter((x) => /^https?:\/\/[A-Za-z0-9.\-:\[\]]+$/.test(x))
  return l.length ? l : ORIGENES_INDUMIX
}

/** Cada cuánto lee Indumix el puente en reposo (ms): de la configuración, entre 2 y 5 s. */
export const INTERVALO_MS = 3000
export const INTERVALO_MIN_MS = 2000
export const INTERVALO_MAX_MS = 5000
/** Desde el script v3: mientras la planta carga, lee y manda cada 1 s (entre 1 y 5 s). Un script v2 no lo usa. */
export const INTERVALO_CARGA_MS = 1000
export const INTERVALO_CARGA_MIN_MS = 1000
export const INTERVALO_CARGA_MAX_MS = 5000
/** Desde el script v3: en reposo, sin cambios ni eventos, el puente manda un latido cada 60 s (v2: cada 15 s). */
export const LATIDO_MS = 60_000

/** Nombres de variables que el puente puede LEER (6.1). Nunca se usa para escribir. */
export const RE_VARIABLE = /^(@GV|Receta)\.[A-Za-z0-9_.\[\]]{1,60}$/

/** 7.2 · Variables del estado. Sumar una variable es cambiar esta lista y publicar: no cambia el script ni el marcador. */
export const VARIABLES_ESTADO = [
  "@GV.nReceta", "@GV.Registro.m3Carga", "@GV.Cliente", "@GV.Camion", "@GV.Observacion", "@GV.Registro.NCiclo",
  "@GV.Registro.NaCiclo", "@GV.Registro.m3Ciclo", "Receta.Proceso", "@GV.PB_INICIO", "@GV.PB_PARADA",
  "@GV.PB_SUSPENCION", "@GV.Cont_Ciclo",
] as const

/** Qué variable es cada dato (la usa el script para detectar y las pantallas para mostrar). */
export const VAR = {
  contador: "@GV.Cont_Ciclo",
  receta: "@GV.nReceta",
  m3: "@GV.Registro.m3Carga",
  ciclos: "@GV.Registro.NCiclo",
  ciclo: "@GV.Registro.NaCiclo",
  m3_ciclo: "@GV.Registro.m3Ciclo",
  proceso: "Receta.Proceso",
  cliente: "@GV.Cliente",
  camion: "@GV.Camion",
  observacion: "@GV.Observacion",
  pb_inicio: "@GV.PB_INICIO",
  pb_parada: "@GV.PB_PARADA",
  pb_suspension: "@GV.PB_SUSPENCION",
} as const

/**
 * La variable de «TIEMPO DE CARGA» (7.4): todavía no se sabe cuál es. Cuando se descubra con el diagnóstico, va acá
 * (y en VARIABLES_ESTADO) y el script la usa como señal de fin (8.2.1).
 */
export const VARIABLE_TIEMPO_CARGA: string | null = null

/** Pesos en vivo por salida (real/objetivo): todavía no se conocen sus variables. Vacío = la pantalla lo dice. */
export const VARIABLES_PESOS: Partial<Record<Salida, { real: string; objetivo: string }>> = {}

/**
 * 8.1 · `Cont_Ciclo` sube al ARRANCAR la carga: CONFIRMADO en la planta el 17/12 (carga de 6 m³ en 4 ciclos: a las
 * 11:17:40 el contador pasó de 33 a 34 junto con NaCiclo → 1 y Proceso «Fin» → «Cargando Agua ANTICIPADA»). El fin
 * real es Proceso → «Fin» con NaCiclo → 0 (11:37:24). Si cambiara, se cambia acá, sin tocar el marcador.
 */
export const CONTADOR_SUBE_AL: "inicio" | "fin" = "inicio"

/** 7.3 · El reporte de Indumix. */
export const PREFIJO_REPORTE = "Receta.Reporte_WEB."
export const VAR_NE_REPORTE = "Receta.neReporte"
export const CAMPOS_REPORTE = ["HoraIni", "HoraFin", "Cliente", "Camion", "Observacion", "Receta", "RecetaT", "M3", "NCiclos", "NCarga", "CAguaExt"] as const

/**
 * El mapa del reporte por salida (spec 2026-12-23, 9.3). La captura del 04/11 dice R = receta por m³, T = teórico y
 * C = REAL (antes se suponía R = real: con eso, confirmar el mapa sin mirar guardaba el real como receta). El índice de
 * cada salida (R1 = Tolva 1, …) es una SUPOSICIÓN hasta P4 (un reporte leído por el puente igual, campo por campo, a la
 * pantalla REPORTE). Mientras `confirmado` sea false, el reporte se sube SIN materiales.
 */
export type MapaReporte = { confirmado: boolean; salidas: Partial<Record<Salida, { receta: string; teorico: string; real: string }>> }
const salidasMapa = () => Object.fromEntries(SALIDAS.map((s, i) => [s, { receta: `R${i + 1}`, teorico: `T${i + 1}`, real: `C${i + 1}` }])) as Record<Salida, { receta: string; teorico: string; real: string }>
export const MAPA_REPORTE: MapaReporte = { confirmado: false, salidas: salidasMapa() }
/** El mismo mapa, confirmado: solo para el puente falso (instancia «falso…») y las pruebas. */
export const MAPA_REPORTE_PRUEBA: MapaReporte = { confirmado: true, salidas: salidasMapa() }
/**
 * P5 (spec 2026-12-23, 9.3): ¿el reporte guarda el camión y el remito que había AL TERMINAR? Hasta confirmarlo en la
 * planta, el reporte no desune nada (el corrimiento se arregla solo con el puente falso).
 */
export const REPORTE_TEXTOS_CONFIRMADO = false
/**
 * Decisión 5 de Bautista (23/12, a explicarle mejor): cuando el reporte contradice una unión AUTOMÁTICA por texto, se
 * desune y se re-une solo si hay un único despacho con ese remito ("desunir"); "avisar" deja la unión y solo muestra la
 * bandera «El reporte de Indumix dice otro remito».
 */
export const CORRIMIENTO_REPORTE: "desunir" | "avisar" = "desunir"

/** Las variables del reporte que se leen (campos fijos + R/T/C del mapa). */
export function variablesReporte(mapa: MapaReporte = MAPA_REPORTE): string[] {
  const r = new Set<string>(CAMPOS_REPORTE.map((c) => PREFIJO_REPORTE + c))
  for (const s of SALIDAS) {
    const m = mapa.salidas[s]
    if (m) for (const n of [m.receta, m.teorico, m.real]) r.add(PREFIJO_REPORTE + n)
  }
  return [...r]
}

// ───────────────────────────── Recetas editadas en la pantalla RECETAS de Indumix (solo mirar) ─────────────────────────────

/**
 * Lo que se vio en la captura del 04/11 (pantalla RECETAS, «guardar-receta»):
 * - la receta abierta en el editor es `Receta.neReceta` (1 a 20). La ESCRIBE la pantalla de Indumix al elegir una
 *   receta para editar; el puente solo la lee. Nada que ver con `@GV.nReceta`, que es la receta elegida para CARGAR;
 * - sus valores, en `Receta.Receta_Editar.*` (por m³; el aditivo en gramos);
 * - GUARDAR: la pantalla escribe el campo y enseguida `Receta.beReceta` 1 y 0 (todo en ~0,1 s, un guardado por campo).
 *   El puente lee cada ~3 s: casi nunca llega a ver ese pulso, por eso un cambio sin pulso visto queda «sin confirmar».
 * - `CopiaReceta`, `PegaReceta`, `ModifReceta`, `CancelReceta`: banderas de la pantalla (siempre 0 en la captura);
 *   se anotan si se ven en 1, para aprender.
 */
export const VAR_RECETA_ABIERTA = "Receta.neReceta"
export const VAR_RECETA_GUARDAR = "Receta.beReceta"
export const PREFIJO_RECETA = "Receta.Receta_Editar."
export const MARCAS_RECETA = ["Receta.CopiaReceta", "Receta.PegaReceta", "Receta.ModifReceta", "Receta.CancelReceta"] as const

export type CampoReceta =
  | "Nombre" | "Arido1" | "Arido2" | "Arido3" | "Arido4" | "Cemento1" | "Cemento2" | "Agua1" | "Aditivo1" | "Aditivo2"
  | "SecArido1" | "SecArido2" | "SecArido3" | "SecArido4" | "Habilitado"

/**
 * Los campos del editor (lista cerrada): a qué salida corresponden, la unidad de Indumix y el máximo que se acepta
 * (por m³; generoso, para no rechazar un valor real: en la captura el mayor árido fue 1.100 kg y el aditivo 3.400 g).
 */
export const CAMPOS_RECETA: Record<CampoReceta, { nombre: string; salida: Salida | null; unidad: string; max: number | null }> = {
  Nombre: { nombre: "Nombre", salida: null, unidad: "", max: null },
  Arido1: { nombre: "Tolva 1", salida: "arido_1", unidad: "kg", max: 5000 },
  Arido2: { nombre: "Tolva 2", salida: "arido_2", unidad: "kg", max: 5000 },
  Arido3: { nombre: "Tolva 3", salida: "arido_3", unidad: "kg", max: 5000 },
  Arido4: { nombre: "Tolva 4", salida: "arido_4", unidad: "kg", max: 5000 },
  Cemento1: { nombre: "Rosca 1", salida: "cemento_1", unidad: "kg", max: 2000 },
  Cemento2: { nombre: "Rosca 2", salida: "cemento_2", unidad: "kg", max: 2000 },
  Agua1: { nombre: "Agua", salida: "agua", unidad: "L", max: 1000 },
  Aditivo1: { nombre: "Aditivo 1", salida: "aditivo_1", unidad: "g", max: 100000 },
  Aditivo2: { nombre: "Aditivo 2", salida: "aditivo_2", unidad: "g", max: 100000 },
  SecArido1: { nombre: "Orden Tolva 1", salida: null, unidad: "", max: 99 },
  SecArido2: { nombre: "Orden Tolva 2", salida: null, unidad: "", max: 99 },
  SecArido3: { nombre: "Orden Tolva 3", salida: null, unidad: "", max: 99 },
  SecArido4: { nombre: "Orden Tolva 4", salida: null, unidad: "", max: 99 },
  Habilitado: { nombre: "Habilitada", salida: null, unidad: "", max: 1 },
}
export const LISTA_CAMPOS_RECETA = Object.keys(CAMPOS_RECETA) as CampoReceta[]

/** Lo que el puente lee para mirar el editor de recetas (una segunda lectura por tic, aparte del estado). */
export const VARIABLES_RECETA = [VAR_RECETA_ABIERTA, VAR_RECETA_GUARDAR, ...MARCAS_RECETA, ...LISTA_CAMPOS_RECETA.map((c) => PREFIJO_RECETA + c)]

/** «guardada» = el puente vio el pulso de GUARDAR; «sin_confirmar» = cambió pero el pulso no se llegó a ver. */
export const ESTADOS_RECETA = ["guardada", "sin_confirmar"] as const
export type EstadoReceta = (typeof ESTADOS_RECETA)[number]
export type CambioReceta = { campo: CampoReceta; antes: string | number | null; despues: string | number | null }

/** «Rosca 1 (CP 40): 350 → 365 kg» para la pantalla. `nombrePlanta` = lo que dice Indumix de esa salida, si se sabe. */
export function textoCambioReceta(c: { campo: string; antes: unknown; despues: unknown }, nombrePlanta?: string | null): string {
  const info = (CAMPOS_RECETA as Record<string, (typeof CAMPOS_RECETA)[CampoReceta] | undefined>)[c.campo]
  const v = (x: unknown) => (x == null || x === "" ? "—" : typeof x === "number" ? x.toLocaleString("es-AR") : String(x))
  if (!info) return `${c.campo}: ${v(c.antes)} → ${v(c.despues)}`
  if (c.campo === "Nombre") return `Nombre: «${v(c.antes)}» → «${v(c.despues)}»`
  if (c.campo === "Habilitado") return `Habilitada: ${c.antes === 1 ? "sí" : c.antes === 0 ? "no" : v(c.antes)} → ${c.despues === 1 ? "sí" : c.despues === 0 ? "no" : v(c.despues)}`
  return `${info.nombre}${nombrePlanta ? ` (${nombrePlanta})` : ""}: ${v(c.antes)} → ${v(c.despues)}${info.unidad ? ` ${info.unidad}` : ""}`
}

/** Candidatas para el diagnóstico (7.4): SUPOSICIONES; la que no existe vuelve vacía. */
export const CANDIDATAS_DIAGNOSTICO = [
  "@GV.Registro.NCarga", "@GV.TiempoCarga", "@GV.Registro.TiempoCarga", "@GV.EnCiclo", "@GV.EN_CICLO", "@GV.Hora", "@GV.Fecha", "@GV.Simulacion",
  // v4 (spec 2026-12-23): lo que se lee aparte, para confirmarlo una por una con «Leer»
  "@GV.Caudal_Agua_Extra", "Receta.Parametros.Humedad1", "@GV.I1_PE",
]

// ───────────────────────────── Lo que lee además el v4 (spec 2026-12-23, 4 y «Intervenciones manuales») ─────────────────────────────

/**
 * Variables que lee SOLO el script v4, en pedidos aparte del núcleo (V3): si Indumix rechaza un pedido por una variable
 * que no existe, el núcleo (VARIABLES_ESTADO, que lee también el v2 instalado) sigue igual y la culpable queda en
 * cuarentena. Un grupo sin `confirmado` se lee y se guarda, pero NO se muestra en pantalla ni avisa.
 * Los nombres salen de la captura del 04/11 y son SUPOSICIONES hasta confirmarlos con «Descubrir» y «Leer una lista»
 * del diagnóstico (5.1). Sumar o corregir una variable es cambiar esta lista y publicar: no cambia el script.
 * - humedad: H% de cada tolva que usa Indumix para pesar (Receta.Parametros.Humedad*; el sufijo, a confirmar).
 * - pesos: real/objetivo por salida (Receta.PD_O*): todavía no se sabe cuál es cuál; la lista queda vacía hasta saberlo.
 * - alarmas: las entradas del PLC vistas en la pantalla ALARMA. `balanza.Falla_Celda`, `Main.Falla_BAC`… no pasan
 *   RE_VARIABLE (0.1.6): se suman cuando se conozca el nombre completo. Qué valor es «alarma», a confirmar.
 * - consumos: totales de Indumix (Receta.ConsumoT.* / ConsumoP.*): nombres sin identificar, lista vacía.
 * - manual: lo que delata una carga a mano (Bautista, 23/12): el agua extra; las compuertas, roscas y válvulas se suman
 *   cuando aparezcan en «Descubrir» o «Puente · escuchar».
 */
export type VariablesExtra = {
  humedad: { confirmado: boolean; salidas: Partial<Record<Salida, string>> }
  pesos: { confirmado: boolean; salidas: Partial<Record<Salida, { real: string; objetivo: string }>>; lista: string[] }
  alarmas: { confirmado: boolean; lista: { variable: string; texto: string; activa: string }[] }
  consumos: { confirmado: boolean; lista: string[] }
  manual: { confirmado: boolean; lista: { variable: string; texto: string }[] }
}
export const GRUPOS_EXTRA = ["humedad", "pesos", "alarmas", "consumos", "manual"] as const
export type GrupoExtra = (typeof GRUPOS_EXTRA)[number]

export const VARIABLES_EXTRA: VariablesExtra = {
  humedad: {
    confirmado: false,
    salidas: { arido_1: "Receta.Parametros.Humedad1", arido_2: "Receta.Parametros.Humedad2", arido_3: "Receta.Parametros.Humedad3", arido_4: "Receta.Parametros.Humedad4" },
  },
  pesos: { confirmado: false, salidas: {}, lista: [] },
  alarmas: {
    confirmado: false,
    lista: [
      { variable: "@GV.I1_PE", texto: "Entrada I1_PE", activa: "1" },
      { variable: "@GV.I8_QF", texto: "Entrada I8_QF", activa: "1" },
      { variable: "@GV.I6_SP", texto: "Entrada I6_SP", activa: "1" },
      { variable: "@GV.I7_OKAD", texto: "Entrada I7_OKAD", activa: "1" },
    ],
  },
  consumos: { confirmado: false, lista: [] },
  manual: { confirmado: false, lista: [{ variable: "@GV.Caudal_Agua_Extra", texto: "Agua extra" }] },
}

/** Todas las variables extra (sin repetir, con RE_VARIABLE, como mucho 60): la lista que valida el estado v2. */
export function listaExtras(x: VariablesExtra = VARIABLES_EXTRA): string[] {
  const out = new Set<string>()
  for (const v of Object.values(x.humedad.salidas)) if (v) out.add(v)
  for (const v of Object.values(x.pesos.salidas)) if (v) { out.add(v.real); out.add(v.objetivo) }
  for (const v of x.pesos.lista) out.add(v)
  for (const a of x.alarmas.lista) out.add(a.variable)
  for (const v of x.consumos.lista) out.add(v)
  for (const m of x.manual.lista) out.add(m.variable)
  return [...out].filter((v) => RE_VARIABLE.test(v)).slice(0, 60)
}

/**
 * Barrido automático de las 20 recetas (decisión 2 de Bautista, 23/12): 0 = solo a mano («Leer las 20 recetas ahora»
 * en la pestaña del puente), la primera semana después de la prueba con planta parada. Después, 60 (al abrir el puente
 * y cada 60 min en reposo). Es un cambio de esta constante y un deploy: el script lo baja de la configuración.
 */
export const BARRIDO_CADA_MIN = 0

/**
 * Presupuesto de pedidos a Indumix (7). El script tiene estos mismos topes fijos y solo acepta de la configuración
 * valores MÁS conservadores (nunca más pedidos).
 */
export const PRESUPUESTO = { min_entre_ms: 250, max_por_ventana: 20, ventana_ms: 10_000, max_vars: 60, freno_mediana_ms: 600, freno_min: 5 } as const

/** Configuración que baja el puente (GET /api/carga/puente/config): solo listas PARA LEER, intervalos y las llaves. */
export function configPuente(o: { puesto: { id: string; nombre: string; etapa: string }; lee_reportes: boolean; lee_recetas?: boolean }) {
  const base = {
    intervalo_ms: INTERVALO_MS,
    intervalo_carga_ms: INTERVALO_CARGA_MS,
    variables_estado: [...VARIABLES_ESTADO],
    variables_reporte: variablesReporte(),
    variable_tiempo_carga: VARIABLE_TIEMPO_CARGA,
    candidatas: CANDIDATAS_DIAGNOSTICO,
    contador_sube_al: CONTADOR_SUBE_AL,
    lee_reportes: o.lee_reportes === true,
    version_script: VERSION_SCRIPT,
    // Desde el v4 (los v2/v3 no las usan)
    variables_extra: VARIABLES_EXTRA,
    lee_recetas: o.lee_recetas === true,
    recetas_directas: null as string | null,
    reportes_directos: null as string | null,
    barrido_cada_min: BARRIDO_CADA_MIN,
    presupuesto: PRESUPUESTO,
  }
  return { puesto: o.puesto, ...base, config_v: huellaTexto(JSON.stringify(base)) }
}

/** FNV-1a de 32 bits (como huellaReceta): para saber si cambió la configuración. */
export function huellaTexto(t: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

// ───────────────────────────── Textos y números de Indumix ─────────────────────────────

const sinTildes = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "")
const ROTULOS = new Set(["cliente", "camion", "observacion"])

/** Rótulos por defecto de Indumix («Cliente», «Camion», «Observación»…) y el texto vacío → null (D11). */
export function textoPlanta(t: unknown): string | null {
  if (t == null) return null
  const s = String(t).trim()
  if (!s) return null
  if (ROTULOS.has(sinTildes(s).toLowerCase().replace(/\s+/g, ""))) return null
  return s
}

/** Número con coma o punto ("8", "1,5", "1.5", "1.234,5"). null si no es un número. */
export function parseNumero(x: unknown): number | null {
  if (typeof x === "number") return Number.isFinite(x) ? x : null
  if (typeof x !== "string") return null
  let s = x.trim()
  if (!s || !/^-?[\d.,]+$/.test(s)) return null
  const c = s.lastIndexOf(","), p = s.lastIndexOf(".")
  if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")
  else if (c >= 0) s = s.replace(",", ".")
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const entero = (x: unknown) => { const n = parseNumero(x); return n != null && Number.isInteger(n) ? n : null }

// ───────────────────────────── Horas (D12) ─────────────────────────────

/** Diferencia servidor − PC (ms) de un envío. null si `pc_at` no es una hora ISO. */
export function derivaMs(pcAt: unknown, ahoraServidor: number): number | null {
  if (typeof pcAt !== "string" || !RE_ISO.test(pcAt)) return null
  const t = Date.parse(pcAt)
  return Number.isFinite(t) ? ahoraServidor - t : null
}
const RE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/

/**
 * Una hora de la PC pasada a hora del servidor con la deriva del mismo envío. null si no es una hora, si queda más de
 * 7 días atrás (cola sin internet) o más de 2 min adelante.
 */
export function horaCorregida(pc: unknown, deriva: number, ahoraServidor: number): string | null {
  if (typeof pc !== "string" || !RE_ISO.test(pc)) return null
  const t = Date.parse(pc)
  if (!Number.isFinite(t)) return null
  const c = t + deriva
  if (c < ahoraServidor - 7 * 86400_000 || c > ahoraServidor + 2 * 60_000) return null
  return new Date(c).toISOString()
}

/** "2026-12-17" en Argentina. */
export function diaAR(ms: number | string | Date): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
}

// ───────────────────────────── Validación de los cuerpos (6.4) ─────────────────────────────

export const LIMITE_ESTADO = 8 * 1024
export const LIMITE_REPORTE = 16 * 1024
export const LIMITE_DIAGNOSTICO = 64 * 1024

type Malo = { ok: false; error: string; status: number }
const malo = (error: string, status = 400): Malo => ({ ok: false, error, status })
const esObjeto = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x)
const clavesExtra = (o: Record<string, unknown>, permitidas: string[]) => Object.keys(o).filter((k) => !permitidas.includes(k))
const RE_ID = /^[a-f0-9]{32}$/
const RE_INSTANCIA = /^[A-Za-z0-9_-]{6,40}$/

/** Valores leídos de Indumix: nombres de la lista vigente, textos de hasta `largo`. */
function valoresValidos(x: unknown, permitidas: Set<string> | null, largo: number, max: number): { ok: true; valores: Record<string, string> } | Malo {
  if (!esObjeto(x)) return malo("Faltan los valores leídos.")
  const out: Record<string, string> = {}
  const ks = Object.keys(x)
  if (ks.length > max) return malo(`Demasiadas variables (máximo ${max}).`)
  for (const k of ks) {
    if (!RE_VARIABLE.test(k)) return malo(`Variable inválida: ${k.slice(0, 70)}`)
    if (permitidas && !permitidas.has(k)) return malo(`Variable fuera de la lista: ${k}`)
    const v = x[k]
    if (v != null && typeof v !== "string" && typeof v !== "number") return malo(`Valor inválido en ${k}`)
    const s = v == null ? "" : String(v)
    if (s.length > largo) return malo(`Valor demasiado largo en ${k}`)
    out[k] = s
  }
  return { ok: true, valores: out }
}

export const TIPOS_EVENTO = [
  "carga_nueva", "carga_terminada", "visto_tarde", "fin_sospechado", "contador_reinicio", "proceso", "pb_inicio", "pb_parada",
  "reloj_reinicio", "puente_arranco", "contador_salto", "datos_carga", "suspendida", "reanudada", "receta_editada",
  // v4 (spec 2026-12-23): sin carga propia; validación cerrada en validarDatosV4
  "humedad", "alarma", "alarma_fin", "consumos", "indices", "barrido_cortado", "manual", "indumix_corte", "indumix_vuelve",
] as const
export type TipoEvento = (typeof TIPOS_EVENTO)[number]
export const EVENTOS_DE_CARGA: TipoEvento[] = ["carga_nueva", "carga_terminada", "visto_tarde", "fin_sospechado", "datos_carga"]
/** Los que crean una carga (cuentan para el tope por hora) */
export const EVENTOS_QUE_CREAN: TipoEvento[] = ["carga_nueva", "carga_terminada", "visto_tarde"]
/**
 * Lo que hace el operario a mano o lo que corta la carga (Bautista, 23/12): con contador, el servidor los une a la carga
 * de ese contador (cargas_eventos.carga_id). Ver lib/carga/manual.ts.
 */
export const EVENTOS_INTERVENCION: TipoEvento[] = ["suspendida", "reanudada", "pb_parada", "manual", "indumix_corte", "indumix_vuelve", "alarma", "alarma_fin"]
/** Las únicas escrituras que puede hacer el script v4 en Indumix (6.1), con su rango. Igual que ESCRITURAS del script. */
export const ESCRITURAS_INDUMIX: Readonly<Record<string, readonly [number, number]>> = Object.freeze({ "Receta.neReceta": [1, 20] as const, "Receta.neReporte": [1, 10] as const })
const V4_SIN_CONTADOR: TipoEvento[] = ["humedad", "indices", "barrido_cortado"]

export type EventoPuente = {
  id: string
  tipo: TipoEvento
  /** hora de la PC (sin corregir); null = sin hora (visto_tarde) */
  at_pc: string | null
  contador: number | null
  fin_estimado: boolean
  /** primitivos; solo `receta_editada` trae además `cambios` (validados aparte, con lista cerrada) */
  datos: Record<string, string | number | boolean | null | CambioReceta[]>
}

/**
 * Datos de un `receta_editada` (validación estricta): receta 1 a 20, nombre ≤ 40, estado, cómo se cerró, banderas
 * vistas y de 1 a 15 cambios, cada uno de un campo de la lista cerrada (sin repetir), con números entre 0 y el máximo
 * del campo (o null si Indumix no dio un número) y el nombre como texto ≤ 40.
 */
export function validarDatosReceta(d: unknown): { ok: true; datos: EventoPuente["datos"] } | Malo {
  if (!esObjeto(d)) return malo("Datos de la receta inválidos.")
  const extra = clavesExtra(d, ["receta", "nombre", "estado", "por", "marcas", "cambios"])
  if (extra.length) return malo(`Dato desconocido en la receta: ${extra[0].slice(0, 30)}`)
  const n = entero(d.receta)
  if (n == null || n < 1 || n > 20) return malo("Número de receta inválido (1 a 20).")
  if (d.nombre != null && (typeof d.nombre !== "string" || d.nombre.length > 40)) return malo("Nombre de receta inválido.")
  if (!ESTADOS_RECETA.includes(d.estado as EstadoReceta)) return malo("Estado de la receta inválido.")
  if (d.por != null && !["cambio_de_receta", "quieto"].includes(String(d.por))) return malo("Cierre de la receta inválido.")
  if (d.marcas != null && (typeof d.marcas !== "string" || !/^[A-Za-z,]{0,80}$/.test(d.marcas))) return malo("Marcas de la receta inválidas.")
  if (!Array.isArray(d.cambios) || !d.cambios.length || d.cambios.length > LISTA_CAMPOS_RECETA.length) return malo("Cambios de la receta inválidos.")
  const vistos = new Set<string>()
  const cambios: CambioReceta[] = []
  for (const c of d.cambios) {
    if (!esObjeto(c) || clavesExtra(c, ["campo", "antes", "despues"]).length) return malo("Cambio de receta inválido.")
    const campo = c.campo as CampoReceta
    if (typeof campo !== "string" || !Object.prototype.hasOwnProperty.call(CAMPOS_RECETA, campo)) return malo("Campo de receta desconocido.")
    if (vistos.has(campo)) return malo("Campo de receta repetido.")
    vistos.add(campo)
    const info = CAMPOS_RECETA[campo]
    const valor = (v: unknown): { ok: boolean; v: string | number | null } => {
      if (v == null) return { ok: true, v: null }
      if (info.max == null) return typeof v === "string" && v.length <= 40 ? { ok: true, v } : { ok: false, v: null }
      return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= info.max ? { ok: true, v } : { ok: false, v: null }
    }
    const a = valor(c.antes), b = valor(c.despues)
    if (!a.ok || !b.ok) return malo(`Valor inválido en ${campo}.`)
    if (a.v === b.v) return malo(`Cambio sin cambio en ${campo}.`)
    cambios.push({ campo, antes: a.v, despues: b.v })
  }
  const datos: EventoPuente["datos"] = { receta: n, nombre: (d.nombre as string | null) ?? null, estado: d.estado as EstadoReceta, cambios }
  if (d.por != null) datos.por = String(d.por)
  if (d.marcas) datos.marcas = d.marcas as string
  return { ok: true, datos }
}

const numEn = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
const textoCorto = (v: unknown, max = 80) => typeof v === "string" && v.length <= max

/**
 * Datos de los eventos nuevos del v4 (spec 2026-12-23, 9.1): claves conocidas y números en rango. Devuelve el mensaje
 * del error o null si está bien.
 */
export function validarDatosV4(tipo: TipoEvento, d: Record<string, unknown>): string | null {
  const ks = Object.keys(d)
  const solo = (permitidas: string[]) => { const e = ks.find((k) => !permitidas.includes(k)); return e ? `Dato desconocido en ${tipo}: ${e.slice(0, 30)}` : null }
  if (tipo === "humedad") {
    const e = solo(["arido_1", "arido_2", "arido_3", "arido_4", "salida", "de", "a"])
    if (e) return e
    for (const k of ["arido_1", "arido_2", "arido_3", "arido_4", "de", "a"]) if (d[k] != null && !numEn(d[k], 0, 100)) return `Humedad fuera de rango: ${k}`
    if (d.salida != null && !["arido_1", "arido_2", "arido_3", "arido_4"].includes(String(d.salida))) return "Salida de la humedad inválida."
    return null
  }
  if (tipo === "alarma" || tipo === "alarma_fin") {
    const e = solo(["variable", "texto", "valor"])
    if (e) return e
    if (typeof d.variable !== "string" || !RE_VARIABLE.test(d.variable)) return "Variable de la alarma inválida."
    if (d.texto != null && !textoCorto(d.texto)) return "Texto de la alarma inválido."
    if (d.valor != null && !textoCorto(d.valor)) return "Valor de la alarma inválido."
    return null
  }
  if (tipo === "consumos") {
    for (const k of ks) {
      if (k === "por") { if (!["fin", "reposo"].includes(String(d.por))) return "Origen de los consumos inválido."; continue }
      if (!/^[a-z_0-9]{1,30}$/.test(k) || (d[k] != null && !numEn(d[k], -1e9, 1e9))) return `Consumo inválido: ${k.slice(0, 30)}`
    }
    return null
  }
  if (tipo === "indices") {
    const e = solo(["variable", "original", "escritas", "restaurado", "verificado", "cortado_por", "duracion_s", "tope", "leidas", "a_mano"])
    if (e) return e
    if (!Object.prototype.hasOwnProperty.call(ESCRITURAS_INDUMIX, String(d.variable))) return "Variable de la escritura inválida."
    if (d.original != null && !numEn(d.original, 0, 100)) return "Original inválido."
    if (!numEn(d.escritas, 0, 200)) return "Escrituras inválidas."
    for (const k of ["restaurado", "verificado", "tope", "a_mano"]) if (d[k] != null && typeof d[k] !== "boolean") return `Dato inválido: ${k}`
    if (d.cortado_por != null && !textoCorto(d.cortado_por, 40)) return "Motivo del corte inválido."
    if (d.duracion_s != null && !numEn(d.duracion_s, 0, 3600)) return "Duración inválida."
    if (d.leidas != null && !numEn(d.leidas, 0, 20)) return "Leídas inválidas."
    return null
  }
  if (tipo === "barrido_cortado") {
    const e = solo(["variable", "motivo", "en"])
    if (e) return e
    if (!Object.prototype.hasOwnProperty.call(ESCRITURAS_INDUMIX, String(d.variable))) return "Variable del barrido inválida."
    if (!textoCorto(d.motivo, 40)) return "Motivo del barrido inválido."
    if (d.en != null && !numEn(d.en, 0, 100)) return "Número del barrido inválido."
    return null
  }
  if (tipo === "manual") {
    const e = solo(["variable", "texto", "de", "a", "momento"])
    if (e) return e
    if (typeof d.variable !== "string" || !RE_VARIABLE.test(d.variable)) return "Variable del cambio manual inválida."
    if (d.texto != null && !textoCorto(d.texto)) return "Texto del cambio manual inválido."
    for (const k of ["de", "a"]) if (d[k] != null && !numEn(d[k], -1e9, 1e9)) return `Valor del cambio manual inválido: ${k}`
    if (!["cargando", "suspendida", "libre", "desconocido"].includes(String(d.momento))) return "Momento del cambio manual inválido."
    return null
  }
  if (tipo === "indumix_corte" || tipo === "indumix_vuelve") {
    const e = solo(["duracion_s", "error"])
    if (e) return e
    if (d.duracion_s != null && !numEn(d.duracion_s, 0, 7 * 86400)) return "Duración del corte inválida."
    if (d.error != null && !textoCorto(d.error)) return "Error del corte inválido."
    return null
  }
  return null
}

export function validarEvento(x: unknown): { ok: true; evento: EventoPuente } | Malo {
  if (!esObjeto(x)) return malo("Evento inválido.")
  const extra = clavesExtra(x, ["id", "tipo", "at_pc", "contador", "fin_estimado", "datos"])
  if (extra.length) return malo(`Clave desconocida en el evento: ${extra[0]}`)
  if (typeof x.id !== "string" || !RE_ID.test(x.id)) return malo("Evento sin id.")
  if (!TIPOS_EVENTO.includes(x.tipo as TipoEvento)) return malo("Tipo de evento desconocido.")
  if (x.at_pc != null && (typeof x.at_pc !== "string" || !RE_ISO.test(x.at_pc))) return malo("Hora del evento inválida.")
  const contador = x.contador == null ? null : entero(x.contador)
  if (x.contador != null && (contador == null || contador < 0 || contador > 1e9)) return malo("Contador inválido.")
  if (EVENTOS_DE_CARGA.includes(x.tipo as TipoEvento) && !(contador != null && contador > 0)) return malo("Falta el contador de la carga.")
  if (x.tipo === "receta_editada") {
    // No es de una carga: sin contador, con su hora y sus datos de receta (lista cerrada)
    if (contador != null) return malo("Una receta editada no lleva contador.")
    if (x.at_pc == null) return malo("Falta la hora de la receta editada.")
    const r = validarDatosReceta(x.datos)
    if (!r.ok) return r
    return { ok: true, evento: { id: x.id, tipo: "receta_editada", at_pc: x.at_pc as string, contador: null, fin_estimado: false, datos: r.datos } }
  }
  if (V4_SIN_CONTADOR.includes(x.tipo as TipoEvento) && contador != null) return malo("Ese evento no lleva contador.")
  const datos: EventoPuente["datos"] = {}
  if (x.datos != null) {
    if (!esObjeto(x.datos)) return malo("Datos del evento inválidos.")
    const ks = Object.keys(x.datos)
    if (ks.length > 20) return malo("Demasiados datos en el evento.")
    for (const k of ks) {
      if (!/^[a-z_0-9]{1,30}$/.test(k)) return malo("Dato del evento inválido.")
      const v = x.datos[k]
      if (v == null || typeof v === "boolean") datos[k] = v ?? null
      else if (typeof v === "number" && Number.isFinite(v)) datos[k] = v
      else if (typeof v === "string" && v.length <= 80) datos[k] = v
      else return malo(`Dato del evento inválido: ${k}`)
    }
  }
  const e4 = validarDatosV4(x.tipo as TipoEvento, datos)
  if (e4) return malo(e4)
  return { ok: true, evento: { id: x.id, tipo: x.tipo as TipoEvento, at_pc: (x.at_pc as string) ?? null, contador, fin_estimado: x.fin_estimado === true, datos } }
}

/** Estado de las lecturas de recetas que manda el v4 (para «Puente de la planta» y la pestaña del puente). */
export type EstadoRecetasPuente = {
  ultimo_barrido_pc: string | null
  resultado: string | null
  proximo_pc: string | null
  esperando: string | null
  bloqueado: string | null
  escritas_hora: number
}

export type CuerpoEstado = {
  v: number
  version: number
  instancia: string
  pc_at: string
  indumix_ok: boolean
  indumix_error: string | null
  valores: Record<string, string>
  actividad: "cargando" | "libre" | "desconocido"
  carga_abierta: number | null
  por_subir: number
  eventos: EventoPuente[]
  config_v: string | null
  /** v2 (script v4): lo leído aparte del núcleo, la demora de Indumix, la cuarentena y el estado de las recetas */
  extras?: Record<string, string>
  latencia_ms?: { mediana: number; maxima: number } | null
  cuarentena?: string[]
  recetas?: EstadoRecetasPuente | null
}

const CLAVES_V1 = ["v", "version", "instancia", "pc_at", "indumix_ok", "indumix_error", "valores", "actividad", "carga_abierta", "por_subir", "eventos", "config_v"]
const CLAVES_V2 = [...CLAVES_V1, "extras", "latencia_ms", "cuarentena", "recetas"]

/**
 * POST /api/carga/puente/estado (6.4). `texto` ya viene cortado en el límite. `v: 1` (scripts v2 y v3) exactamente como
 * antes; `v: 2` (v4) suma `extras` (validadas contra `variables_extra`), `latencia_ms`, `cuarentena` y `recetas`.
 */
export function validarEstado(texto: string, variables: readonly string[] = VARIABLES_ESTADO, extras: readonly string[] = listaExtras()): { ok: true; cuerpo: CuerpoEstado } | Malo {
  if (texto.length > LIMITE_ESTADO) return malo("El envío es demasiado grande.", 413)
  let x: unknown
  try { x = JSON.parse(texto) } catch { return malo("El envío no es JSON.") }
  if (!esObjeto(x)) return malo("El envío no es un objeto.")
  if (x.v !== 1 && x.v !== 2) return malo("Versión del envío desconocida.")
  const extra = clavesExtra(x, x.v === 2 ? CLAVES_V2 : CLAVES_V1)
  if (extra.length) return malo(`Clave desconocida: ${extra[0].slice(0, 40)}`)
  const version = entero(x.version)
  if (version == null || version < 1 || version > 1000) return malo("Versión del script inválida.")
  if (typeof x.instancia !== "string" || !RE_INSTANCIA.test(x.instancia)) return malo("Instancia inválida.")
  if (typeof x.pc_at !== "string" || !RE_ISO.test(x.pc_at) || !Number.isFinite(Date.parse(x.pc_at))) return malo("Hora de la PC inválida.")
  if (typeof x.indumix_ok !== "boolean") return malo("Falta indumix_ok.")
  if (x.indumix_error != null && (typeof x.indumix_error !== "string" || x.indumix_error.length > 200)) return malo("indumix_error inválido.")
  const vv = valoresValidos(x.valores ?? {}, new Set(variables), 80, 60)
  if (!vv.ok) return vv
  if (!["cargando", "libre", "desconocido"].includes(String(x.actividad))) return malo("Actividad inválida.")
  const abierta = x.carga_abierta == null ? null : entero(x.carga_abierta)
  if (x.carga_abierta != null && (abierta == null || abierta < 0)) return malo("carga_abierta inválida.")
  const porSubir = entero(x.por_subir ?? 0)
  if (porSubir == null || porSubir < 0 || porSubir > 100000) return malo("por_subir inválido.")
  const eventos: EventoPuente[] = []
  if (x.eventos != null) {
    if (!Array.isArray(x.eventos)) return malo("eventos inválidos.")
    if (x.eventos.length > 10) return malo("Demasiados eventos (máximo 10 por envío).")
    for (const e of x.eventos) {
      const r = validarEvento(e)
      if (!r.ok) return r
      eventos.push(r.evento)
    }
  }
  if (x.config_v != null && (typeof x.config_v !== "string" || !/^[a-f0-9]{8}$/.test(x.config_v))) return malo("config_v inválido.")
  const cuerpo: CuerpoEstado = {
    v: x.v as number, version, instancia: x.instancia, pc_at: x.pc_at, indumix_ok: x.indumix_ok, indumix_error: (x.indumix_error as string) ?? null,
    valores: vv.valores, actividad: x.actividad as CuerpoEstado["actividad"], carga_abierta: abierta, por_subir: porSubir, eventos, config_v: (x.config_v as string) ?? null,
  }
  if (x.v === 2) {
    const ex = valoresValidos(x.extras ?? {}, new Set(extras), 80, 60)
    if (!ex.ok) return ex
    cuerpo.extras = ex.valores
    if (x.latencia_ms != null) {
      const l = x.latencia_ms
      if (!esObjeto(l) || clavesExtra(l, ["mediana", "maxima"]).length || !numEn(l.mediana, 0, 60000) || !numEn(l.maxima, 0, 60000)) return malo("latencia_ms inválida.")
      cuerpo.latencia_ms = { mediana: Math.round(l.mediana as number), maxima: Math.round(l.maxima as number) }
    } else cuerpo.latencia_ms = null
    if (x.cuarentena != null) {
      if (!Array.isArray(x.cuarentena) || x.cuarentena.length > 60 || x.cuarentena.some((v) => typeof v !== "string" || !RE_VARIABLE.test(v))) return malo("cuarentena inválida.")
      cuerpo.cuarentena = x.cuarentena as string[]
    } else cuerpo.cuarentena = []
    if (x.recetas != null) {
      const r = x.recetas
      if (!esObjeto(r) || clavesExtra(r, ["ultimo_barrido_pc", "resultado", "proximo_pc", "esperando", "bloqueado", "escritas_hora"]).length) return malo("recetas inválido.")
      for (const k of ["ultimo_barrido_pc", "proximo_pc"] as const) if (r[k] != null && (typeof r[k] !== "string" || !RE_ISO.test(r[k] as string))) return malo(`Hora inválida: recetas.${k}`)
      for (const k of ["resultado", "esperando", "bloqueado"] as const) if (r[k] != null && !textoCorto(r[k], 80)) return malo(`Texto inválido: recetas.${k}`)
      if (!numEn(r.escritas_hora ?? 0, 0, 1000)) return malo("recetas.escritas_hora inválido.")
      cuerpo.recetas = {
        ultimo_barrido_pc: (r.ultimo_barrido_pc as string) ?? null, resultado: (r.resultado as string) ?? null, proximo_pc: (r.proximo_pc as string) ?? null,
        esperando: (r.esperando as string) ?? null, bloqueado: (r.bloqueado as string) ?? null, escritas_hora: Number(r.escritas_hora ?? 0),
      }
    } else cuerpo.recetas = null
  }
  return { ok: true, cuerpo }
}

export type CuerpoReporte = {
  v: number
  instancia: string
  pc_at: string
  leido_pc_at: string
  crudo: Record<string, string>
  vivo: { inicio_pc: string | null; fin_pc: string | null } | null
  reloj_ref: { plc: string; pc_at: string } | null
}

/** POST /api/carga/puente/reporte (6.4). */
export function validarReporte(texto: string, variables: readonly string[] = variablesReporte()): { ok: true; cuerpo: CuerpoReporte } | Malo {
  if (texto.length > LIMITE_REPORTE) return malo("El envío es demasiado grande.", 413)
  let x: unknown
  try { x = JSON.parse(texto) } catch { return malo("El envío no es JSON.") }
  if (!esObjeto(x)) return malo("El envío no es un objeto.")
  const extra = clavesExtra(x, ["v", "instancia", "pc_at", "leido_pc_at", "crudo", "vivo", "reloj_ref"])
  if (extra.length) return malo(`Clave desconocida: ${extra[0].slice(0, 40)}`)
  if (x.v !== 1) return malo("Versión del envío desconocida.")
  if (typeof x.instancia !== "string" || !RE_INSTANCIA.test(x.instancia)) return malo("Instancia inválida.")
  for (const k of ["pc_at", "leido_pc_at"] as const) if (typeof x[k] !== "string" || !RE_ISO.test(x[k] as string)) return malo(`Hora inválida: ${k}`)
  const vv = valoresValidos(x.crudo, new Set([...variables, VAR_NE_REPORTE]), 80, 60)
  if (!vv.ok) return vv
  const n = entero(vv.valores[PREFIJO_REPORTE + "NCarga"])
  if (n == null || n <= 0) return malo("El reporte no tiene NCarga.", 422)
  let vivo: CuerpoReporte["vivo"] = null
  if (x.vivo != null) {
    if (!esObjeto(x.vivo) || clavesExtra(x.vivo, ["inicio_pc", "fin_pc"]).length) return malo("vivo inválido.")
    for (const k of ["inicio_pc", "fin_pc"] as const) if (x.vivo[k] != null && (typeof x.vivo[k] !== "string" || !RE_ISO.test(x.vivo[k] as string))) return malo(`Hora inválida: vivo.${k}`)
    vivo = { inicio_pc: (x.vivo.inicio_pc as string) ?? null, fin_pc: (x.vivo.fin_pc as string) ?? null }
  }
  let reloj: CuerpoReporte["reloj_ref"] = null
  if (x.reloj_ref != null) {
    if (!esObjeto(x.reloj_ref) || typeof x.reloj_ref.plc !== "string" || x.reloj_ref.plc.length > 40 || typeof x.reloj_ref.pc_at !== "string" || !RE_ISO.test(x.reloj_ref.pc_at)) return malo("reloj_ref inválido.")
    reloj = { plc: x.reloj_ref.plc, pc_at: x.reloj_ref.pc_at }
  }
  return { ok: true, cuerpo: { v: 1, instancia: x.instancia, pc_at: x.pc_at as string, leido_pc_at: x.leido_pc_at as string, crudo: vv.valores, vivo, reloj_ref: reloj } }
}

export type CuerpoDiagnostico = {
  v: number
  instancia: string
  pc_at: string
  modo: "lista" | "grabacion" | "escuchar" | "descubrir"
  filas: { n: string; v: string; cambio_hace_s: number | null }[]
  cambios: { at_pc: string; n: string; v: string }[]
  pedidas: string[]
  nota: string | null
  /** «Descubrir» (v4): nombres con otros prefijos, los archivos leídos y los que parecen de modo manual o de salidas */
  otras?: string[]
  archivos?: string[]
  manuales?: string[]
}

/** POST /api/carga/puente/diagnostico (6.4): nombres con la expresión de 6.1, valores ≤ 200. */
export function validarDiagnostico(texto: string): { ok: true; cuerpo: CuerpoDiagnostico } | Malo {
  if (texto.length > LIMITE_DIAGNOSTICO) return malo("El envío es demasiado grande.", 413)
  let x: unknown
  try { x = JSON.parse(texto) } catch { return malo("El envío no es JSON.") }
  if (!esObjeto(x)) return malo("El envío no es un objeto.")
  const extra = clavesExtra(x, ["v", "instancia", "pc_at", "modo", "filas", "cambios", "pedidas", "nota", ...(x.modo === "descubrir" ? ["otras", "archivos", "manuales"] : [])])
  if (extra.length) return malo(`Clave desconocida: ${extra[0].slice(0, 40)}`)
  if (x.v !== 1) return malo("Versión del envío desconocida.")
  if (typeof x.instancia !== "string" || !RE_INSTANCIA.test(x.instancia)) return malo("Instancia inválida.")
  if (typeof x.pc_at !== "string" || !RE_ISO.test(x.pc_at)) return malo("Hora inválida.")
  if (!["lista", "grabacion", "escuchar", "descubrir"].includes(String(x.modo))) return malo("Modo inválido.")
  const filas: CuerpoDiagnostico["filas"] = []
  for (const f of Array.isArray(x.filas) ? x.filas.slice(0, 300) : []) {
    if (!esObjeto(f) || typeof f.n !== "string" || !RE_VARIABLE.test(f.n)) return malo("Fila inválida.")
    const v = f.v == null ? "" : String(f.v)
    if (v.length > 200) return malo(`Valor demasiado largo en ${f.n}`)
    const h = f.cambio_hace_s == null ? null : parseNumero(f.cambio_hace_s)
    filas.push({ n: f.n, v, cambio_hace_s: h })
  }
  const cambios: CuerpoDiagnostico["cambios"] = []
  for (const c of Array.isArray(x.cambios) ? x.cambios.slice(0, 3000) : []) {
    if (!esObjeto(c) || typeof c.n !== "string" || !RE_VARIABLE.test(c.n) || typeof c.at_pc !== "string" || !RE_ISO.test(c.at_pc)) return malo("Cambio inválido.")
    const v = c.v == null ? "" : String(c.v)
    if (v.length > 200) return malo(`Valor demasiado largo en ${c.n}`)
    cambios.push({ at_pc: c.at_pc, n: c.n, v })
  }
  const pedidas: string[] = []
  for (const p of Array.isArray(x.pedidas) ? x.pedidas.slice(0, 500) : []) {
    if (typeof p !== "string" || !RE_VARIABLE.test(p)) return malo("Variable pedida inválida.")
    pedidas.push(p)
  }
  const nota = typeof x.nota === "string" ? x.nota.slice(0, 500) : null
  const cuerpo: CuerpoDiagnostico = { v: 1, instancia: x.instancia, pc_at: x.pc_at, modo: x.modo as CuerpoDiagnostico["modo"], filas, cambios, pedidas, nota }
  if (x.modo === "descubrir") {
    const lista = (v: unknown, max: number, re: RegExp, que: string): string[] | Malo => {
      if (v == null) return []
      if (!Array.isArray(v) || v.length > max || v.some((n) => typeof n !== "string" || !re.test(n))) return malo(`${que} inválidos.`)
      return v as string[]
    }
    const otras = lista(x.otras, 300, /^[A-Za-z_@][A-Za-z0-9_.\[\]]{1,80}$/, "Nombres")
    if (!Array.isArray(otras)) return otras
    const archivos = lista(x.archivos, 100, /^\/[A-Za-z0-9_.\-\/]{1,120}$/, "Archivos")
    if (!Array.isArray(archivos)) return archivos
    const manuales = lista(x.manuales, 300, /^[A-Za-z_@][A-Za-z0-9_.\[\]]{1,80}$/, "Nombres manuales")
    if (!Array.isArray(manuales)) return manuales
    Object.assign(cuerpo, { otras, archivos, manuales })
  }
  return { ok: true, cuerpo }
}

// ───────────────────────────── Recetas leídas por el puente v4 (spec 2026-12-23, 9.2) ─────────────────────────────

export const LIMITE_RECETAS = 16 * 1024
export const ORIGENES_RECETA = ["barrido", "editor", "directa"] as const
export type OrigenReceta = (typeof ORIGENES_RECETA)[number]

export type CuerpoRecetas = {
  v: number
  instancia: string
  pc_at: string
  origen: OrigenReceta
  /** las 20 leídas en un mismo barrido (no un barrido cortado) */
  completo: boolean
  /** sin validar campo por campo: eso lo hace recetaDesdeCampos (una receta mala se aparta, no tumba las demás) */
  recetas: { numero: number; campos: Record<string, unknown> }[]
}

/** POST /api/carga/puente/recetas: la forma del envío (≤ 20 recetas, números 1..20 sin repetir, 16 KB). */
export function validarRecetas(texto: string): { ok: true; cuerpo: CuerpoRecetas } | Malo {
  if (texto.length > LIMITE_RECETAS) return malo("El envío es demasiado grande.", 413)
  let x: unknown
  try { x = JSON.parse(texto) } catch { return malo("El envío no es JSON.") }
  if (!esObjeto(x)) return malo("El envío no es un objeto.")
  const extra = clavesExtra(x, ["v", "instancia", "pc_at", "origen", "completo", "recetas"])
  if (extra.length) return malo(`Clave desconocida: ${extra[0].slice(0, 40)}`)
  if (x.v !== 1) return malo("Versión del envío desconocida.")
  if (typeof x.instancia !== "string" || !RE_INSTANCIA.test(x.instancia)) return malo("Instancia inválida.")
  if (typeof x.pc_at !== "string" || !RE_ISO.test(x.pc_at)) return malo("Hora inválida.")
  if (!ORIGENES_RECETA.includes(x.origen as OrigenReceta)) return malo("Origen de las recetas inválido.")
  if (!Array.isArray(x.recetas) || !x.recetas.length || x.recetas.length > 20) return malo("Recetas inválidas (de 1 a 20).")
  const vistos = new Set<number>()
  const recetas: CuerpoRecetas["recetas"] = []
  for (const r of x.recetas) {
    if (!esObjeto(r) || clavesExtra(r, ["numero", "campos"]).length || !esObjeto(r.campos)) return malo("Receta inválida.")
    const n = entero(r.numero)
    if (n == null || n < 1 || n > 20 || vistos.has(n)) return malo("Número de receta inválido o repetido.")
    vistos.add(n)
    recetas.push({ numero: n, campos: r.campos })
  }
  return { ok: true, cuerpo: { v: 1, instancia: x.instancia, pc_at: x.pc_at, origen: x.origen as OrigenReceta, completo: x.completo === true, recetas } }
}

/**
 * Los campos del editor de RECETAS (`Receta_Editar.*`, sin el prefijo) → nuestra receta: una salida por campo con
 * salida (valor por m³ en la unidad de Indumix), el orden de los áridos de `SecArido1..4` y `habilitada` de
 * `Habilitado`. Lista cerrada: un campo desconocido, un valor que no es número o fuera del máximo → la receta se aparta.
 * `nombres` = lo que dice Indumix de cada salida («CP 40»), si se sabe.
 */
export function recetaDesdeCampos(numero: number, campos: Record<string, unknown>, nombres: Partial<Record<Salida, string>> = {}): { ok: true; receta: RecetaPlanta } | { ok: false; motivo: string } {
  if (!Number.isInteger(numero) || numero < 1 || numero > 20) return { ok: false, motivo: "Número fuera de 1 a 20." }
  const desconocido = Object.keys(campos).find((k) => !Object.prototype.hasOwnProperty.call(CAMPOS_RECETA, k))
  if (desconocido) return { ok: false, motivo: `Campo desconocido: ${desconocido.slice(0, 30)}` }
  const val: Partial<Record<CampoReceta, number>> = {}
  for (const c of LISTA_CAMPOS_RECETA) {
    const info = CAMPOS_RECETA[c]
    const crudo = campos[c]
    if (info.max == null || crudo == null || crudo === "") continue
    const t = String(crudo).trim().toLowerCase()
    const n = t === "true" ? 1 : t === "false" ? 0 : parseNumero(crudo)
    if (n == null || n < 0 || n > info.max) return { ok: false, motivo: `Valor fuera de rango en ${c}.` }
    val[c] = n
  }
  const nombre = campos.Nombre == null ? "" : String(campos.Nombre).trim()
  if (nombre.length > 40) return { ok: false, motivo: "Nombre de más de 40 letras." }
  const salidas: RecetaPlanta["salidas"] = []
  for (const c of LISTA_CAMPOS_RECETA) {
    const sal = CAMPOS_RECETA[c].salida
    if (!sal) continue
    const orden = INFO_SALIDA[sal].grupo === "arido" ? val[(`SecArido${sal.slice(-1)}`) as CampoReceta] : undefined
    salidas.push({ salida: sal, nombre_planta: String(nombres[sal] || INFO_SALIDA[sal].nombre).slice(0, 30), valor: val[c] ?? 0, unidad: INFO_SALIDA[sal].unidad, ...(orden != null ? { orden } : {}) })
  }
  return { ok: true, receta: { numero, nombre, habilitada: val.Habilitado !== 0, salidas } }
}

// ───────────────────────────── Lo que se guarda en puestos_carga.vivo ─────────────────────────────

export type Vivo = {
  version: number
  instancia: string
  indumix_ok: boolean
  indumix_error: string | null
  actividad: "cargando" | "libre" | "desconocido"
  carga_abierta: number | null
  por_subir: number
  /** segundos que la hora de la PC está corrida (servidor − PC) */
  deriva_s: number
  pc_at: string
  recibido_at: string
  contador: number | null
  receta: number | null
  m3: number | null
  ciclo: number | null
  ciclos: number | null
  m3_ciclo: number | null
  proceso: string | null
  cliente: string | null
  camion: string | null
  observacion: string | null
  valores: Record<string, string>
  // ── Desde el script v4 (spec 2026-12-23, 8). Un puente v2/v3 no las manda. ──
  /** lo leído aparte del núcleo, tal cual */
  extras?: Record<string, string>
  /** H% de cada árido que usa Indumix (de `extras`, con el mapa de VARIABLES_EXTRA) */
  humedad?: Partial<Record<Salida, number>> | null
  pesos?: { salida: Salida; real: number; objetivo: number }[] | null
  alarmas?: { variable: string; texto: string }[]
  /** grupos confirmados (los que se muestran en pantalla); con el puente falso, todos (prueba) */
  confirmados?: Partial<Record<GrupoExtra, boolean>>
  cuarentena?: string[]
  latencia_ms?: { mediana: number; maxima: number } | null
  recetas?: EstadoRecetasPuente | null
  /** instancias distintas del puente vistas en los últimos 2 min (con > 1, el v4 no escribe) */
  instancias?: { id: string; at: string }[]
}

/** Lo que se calcula de `extras` con el mapa de VARIABLES_EXTRA (humedad, pesos y alarmas activas). */
export function derivadosDeExtras(extras: Record<string, string> | null | undefined, x: VariablesExtra = VARIABLES_EXTRA) {
  const e = extras || {}
  const humedad: Partial<Record<Salida, number>> = {}
  for (const [s, v] of Object.entries(x.humedad.salidas) as [Salida, string][]) {
    const n = parseNumero(e[v])
    if (n != null && n >= 0 && n <= 100) humedad[s] = n
  }
  const pesos: { salida: Salida; real: number; objetivo: number }[] = []
  for (const s of SALIDAS) {
    const m = x.pesos.salidas[s]
    if (!m) continue
    const real = parseNumero(e[m.real]), objetivo = parseNumero(e[m.objetivo])
    if (real != null || objetivo != null) pesos.push({ salida: s, real: real ?? 0, objetivo: objetivo ?? 0 })
  }
  const alarmas = x.alarmas.lista.filter((a) => e[a.variable] != null && String(e[a.variable]).trim() === a.activa).map((a) => ({ variable: a.variable, texto: a.texto }))
  return { humedad: Object.keys(humedad).length ? humedad : null, pesos: pesos.length ? pesos : null, alarmas }
}

export function normalizarVivo(c: CuerpoEstado, deriva: number, ahoraServidor: number, o: { prueba?: boolean; extra?: VariablesExtra; instancias?: { id: string; at: string }[] } = {}): Vivo {
  const v = c.valores
  const base: Vivo = {
    version: c.version, instancia: c.instancia, indumix_ok: c.indumix_ok, indumix_error: c.indumix_error, actividad: c.actividad,
    carga_abierta: c.carga_abierta, por_subir: c.por_subir, deriva_s: Math.round(deriva / 1000), pc_at: c.pc_at, recibido_at: new Date(ahoraServidor).toISOString(),
    contador: entero(v[VAR.contador]), receta: entero(v[VAR.receta]), m3: parseNumero(v[VAR.m3]), ciclo: entero(v[VAR.ciclo]), ciclos: entero(v[VAR.ciclos]),
    m3_ciclo: parseNumero(v[VAR.m3_ciclo]), proceso: v[VAR.proceso] ? v[VAR.proceso].slice(0, 40) : null,
    cliente: textoPlanta(v[VAR.cliente]), camion: textoPlanta(v[VAR.camion]), observacion: textoPlanta(v[VAR.observacion]),
    valores: v,
  }
  if (o.instancias) base.instancias = o.instancias
  if (c.v !== 2) return base
  const x = o.extra || VARIABLES_EXTRA
  const d = derivadosDeExtras(c.extras, x)
  const confirmados = Object.fromEntries(GRUPOS_EXTRA.map((g) => [g, o.prueba === true || x[g].confirmado === true])) as Record<GrupoExtra, boolean>
  return { ...base, extras: c.extras || {}, ...d, confirmados, cuarentena: c.cuarentena || [], latencia_ms: c.latencia_ms ?? null, recetas: c.recetas ?? null }
}

/** Instancias del puente vistas en los últimos 2 min (la anterior del vivo + la de ahora). Como mucho 5. */
export function instanciasRecientes(previas: unknown, actual: string, ahora: number): { id: string; at: string }[] {
  const l = Array.isArray(previas) ? (previas as { id?: unknown; at?: unknown }[]) : []
  const out = new Map<string, string>()
  for (const p of l) {
    if (typeof p?.id !== "string" || typeof p?.at !== "string") continue
    const t = Date.parse(p.at)
    if (Number.isFinite(t) && ahora - t <= 120_000 && p.id !== actual) out.set(p.id, p.at)
  }
  out.set(actual, new Date(ahora).toISOString())
  return [...out].slice(-5).map(([id, at]) => ({ id, at }))
}

/** H% de Indumix por árido para la pantalla: solo con el grupo `humedad` confirmado (o el puente falso). */
export function humedadDesdeVivo(vivo: Pick<Vivo, "humedad" | "confirmados"> | null | undefined): Partial<Record<Salida, number>> | null {
  if (!vivo || !vivo.confirmados?.humedad) return null
  return vivo.humedad && Object.keys(vivo.humedad).length ? vivo.humedad : null
}

/** Alarmas activas de Indumix para la pantalla: solo con el grupo `alarmas` confirmado. */
export function alarmasDesdeVivo(vivo: Pick<Vivo, "alarmas" | "confirmados"> | null | undefined): { variable: string; texto: string }[] {
  if (!vivo || !vivo.confirmados?.alarmas) return []
  return vivo.alarmas || []
}

// ───────────────────────────── Reporte de Indumix → nuestra forma (7.3) ─────────────────────────────

export type ReporteLeido = {
  numero: number
  inicio_plc: string
  fin_plc: string
  cliente: string | null
  camion: string | null
  observacion: string | null
  receta: number | null
  receta_nombre: string
  m3: number | null
  ciclos: number | null
  /** solo con el mapa confirmado: R = receta por m³, T = teórico, C = real (9.3) */
  lineas: { salida: Salida; receta_por_m3: number | null; teorico: number | null; real: number | null }[]
  /** litros de agua extra (CAguaExt > 0, hasta 500) */
  agua_extra: number | null
}

export function reporteDesdeIndumix(crudo: Record<string, string>, mapa: MapaReporte = MAPA_REPORTE): { ok: true; reporte: ReporteLeido } | { ok: false; motivo: string } {
  const g = (k: string) => crudo[PREFIJO_REPORTE + k] ?? ""
  const numero = entero(g("NCarga"))
  if (numero == null || numero <= 0) return { ok: false, motivo: "Lugar vacío (sin NCarga)." }
  if (!String(g("HoraFin")).trim()) return { ok: false, motivo: "Lugar vacío (sin HoraFin)." }
  const lineas: ReporteLeido["lineas"] = []
  if (mapa.confirmado) {
    for (const s of SALIDAS) {
      const m = mapa.salidas[s]
      if (!m) continue
      const receta = parseNumero(g(m.receta)), teorico = parseNumero(g(m.teorico)), real = parseNumero(g(m.real))
      if (real == null && teorico == null && receta == null) continue
      lineas.push({ salida: s, receta_por_m3: receta, teorico, real })
    }
  }
  const agua = parseNumero(g("CAguaExt"))
  const m3 = parseNumero(g("M3"))
  return {
    ok: true,
    reporte: {
      numero, inicio_plc: String(g("HoraIni")).slice(0, 40), fin_plc: String(g("HoraFin")).slice(0, 40),
      cliente: textoPlanta(g("Cliente")), camion: textoPlanta(g("Camion")), observacion: textoPlanta(g("Observacion")),
      receta: entero(g("Receta")), receta_nombre: String(g("RecetaT")).slice(0, 40), m3: m3 != null && m3 > 0 ? m3 : null, ciclos: entero(g("NCiclos")),
      lineas, agua_extra: agua != null && agua > 0 ? Math.min(500, agua) : null,
    },
  }
}

/** Texto de la huella de un reporte (7.3): puesto | NCarga | HoraIni | HoraFin | M3. El sha256 lo hace el servidor. */
export function textoHuellaReporte(puestoId: string, crudo: Record<string, string>): string {
  const g = (k: string) => String(crudo[PREFIJO_REPORTE + k] ?? "").trim()
  return [puestoId, g("NCarga"), g("HoraIni"), g("HoraFin"), g("M3")].join("|")
}

/**
 * Teórico corregido por la humedad de Indumix (carga-planta.md 6.6; spec 2026-12-23, 9.3): áridos T × (1 + H/100); agua
 * T − Σ T_árido × H/100 (en la foto: 330 − 2.082 × 3 % = 268 L); lo demás, T. `hum` = H% de cada árido (null = sin dato:
 * ese árido no corrige ni descuenta).
 */
export function teoricoCorregido(salida: Salida, lineas: { salida: Salida; teorico: number | null }[], hum: Partial<Record<Salida, number | null>>): number | null {
  const l = lineas.find((x) => x.salida === salida)
  if (!l || l.teorico == null) return null
  const g = INFO_SALIDA[salida].grupo
  if (g === "arido") { const h = hum[salida]; return h == null ? l.teorico : Math.round(l.teorico * (1 + h / 100) * 1000) / 1000 }
  if (g === "agua") {
    let menos = 0
    for (const x of lineas) { const h = hum[x.salida]; if (INFO_SALIDA[x.salida].grupo === "arido" && x.teorico != null && h != null) menos += x.teorico * h / 100 }
    return Math.round((l.teorico - menos) * 1000) / 1000
  }
  return l.teorico
}

// ───────────────────────────── Señal del puente (14.1) ─────────────────────────────

export type Senal = { nivel: "ok" | "demorada" | "sin_senal" | "indumix"; segundos: number | null }

/** En reposo (último estado no «cargando») el puente v3 manda solo un latido cada 60 s: la señal se juzga con ese margen. */
export const SENAL_REPOSO_OK_S = 75
export const SENAL_REPOSO_MAX_S = 90

/**
 * Cargando (o sin saber): ≤ 20 s verde; 20–60 s ámbar; > 60 s o sin datos rojo. En reposo (`enReposo`, el puente solo
 * manda el latido de 60 s): ≤ 75 s verde; 75–90 s ámbar; > 90 s rojo. Con señal pero Indumix sin responder, rojo aparte.
 */
export function estadoSenal(vivoAt: string | null | undefined, ahora: number, indumixOk?: boolean | null, enReposo = false): Senal {
  const t = vivoAt ? Date.parse(vivoAt) : NaN
  if (!Number.isFinite(t)) return { nivel: "sin_senal", segundos: null }
  const s = Math.max(0, Math.round((ahora - t) / 1000))
  const [ok, max] = enReposo ? [SENAL_REPOSO_OK_S, SENAL_REPOSO_MAX_S] : [20, 60]
  if (s > max) return { nivel: "sin_senal", segundos: s }
  if (indumixOk === false) return { nivel: "indumix", segundos: s }
  return { nivel: s <= ok ? "ok" : "demorada", segundos: s }
}

/** «hace N s» de la última señal: con menos de 5 s, «al instante» (llega cada 1 s mientras carga); desde 2 min, en minutos. */
export function textoUltimaSenal(segundos: number): string {
  if (segundos < 5) return "al instante"
  return segundos < 120 ? `hace ${segundos} s` : `hace ${Math.round(segundos / 60)} min`
}

/**
 * Adaptador para el dibujo de la planta. Con el v4 y el grupo `pesos` confirmado, los pesos real/objetivo que calcula
 * el servidor (`vivo.pesos`); si no, las variables de VARIABLES_PESOS (vacío hoy). Sin datos devuelve null y el dibujo
 * muestra solo el mapa de salidas.
 */
export function pesosDesdeVivo(vivo: (Pick<Vivo, "valores"> & Partial<Pick<Vivo, "pesos" | "confirmados">>) | null | undefined): { salida: Salida; real: number; objetivo: number }[] | null {
  if (!vivo) return null
  if (vivo.confirmados?.pesos && vivo.pesos?.length) return vivo.pesos
  const out: { salida: Salida; real: number; objetivo: number }[] = []
  for (const s of SALIDAS) {
    const v = VARIABLES_PESOS[s]
    if (!v) continue
    const real = parseNumero(vivo.valores?.[v.real]), objetivo = parseNumero(vivo.valores?.[v.objetivo])
    if (real != null || objetivo != null) out.push({ salida: s, real: real ?? 0, objetivo: objetivo ?? 0 })
  }
  return out.length ? out : null
}

/**
 * Qué está haciendo la planta según el texto de «Proceso» de Indumix (libre, p. ej. «Cargando Agua ANTICIPADA»):
 * solo para resaltar en el dibujo, nunca para decidir nada.
 */
export function grupoDeProceso(proceso: string | null | undefined): Grupo | "descarga" | null {
  const t = String(proceso || "").toLowerCase()
  if (!t || t.startsWith("fin") || t.startsWith("suspen")) return null
  if (t.includes("descarg") || t.includes("mezcl") || t.includes("cinta")) return "descarga"
  if (t.includes("agua")) return "agua"
  if (t.includes("arid") || t.includes("árid")) return "arido"
  if (t.includes("cement")) return "cemento"
  if (t.includes("aditiv")) return "aditivo"
  return null
}

/**
 * El dibujo de la planta (como la pantalla de Indumix) armado con lo que se lee HOY, sin pesos en vivo: el objetivo de
 * cada salida = receta de Indumix por m³ × m³ por ciclo; los ciclos ya hechos = m³ en el trompo; el «Proceso» marca
 * qué se está pesando. Los pesos reales, los niveles y las balanzas quedan en 0 (el dibujo los muestra «—»).
 */
export function estadoDibujoDesdeVivo(v: Vivo | null | undefined, receta: RecetaPlanta | null | undefined, conectado: boolean): EstadoPlanta | null {
  if (!v) return null
  const cargando = v.actividad === "cargando"
  const suspendida = cargando && String(v.proceso || "").trim().toUpperCase().startsWith("SUSPEN")
  const m3c = v.m3_ciclo ?? 0, m3 = v.m3 ?? 0
  const ciclo = v.ciclo ?? 0, ciclos = v.ciclos ?? 0
  const g = cargando && !suspendida ? grupoDeProceso(v.proceso) : null
  // «Cargando Arido 2» / «Cargando Cemento 1»: si el proceso dice el número, se marca solo esa salida
  const nro = g && g !== "descarga" && g !== "agua" ? Number(String(v.proceso || "").match(/(\d+)\s*$/)?.[1] || 0) : 0
  const salidas = SALIDAS.map((s) => {
    const porM3 = receta?.salidas.find((x) => x.salida === s)?.valor ?? 0
    const objetivo = cargando ? porM3 * m3c : 0
    return { salida: s, real: 0, objetivo, acumulado: 0, total: cargando ? porM3 * m3 : 0, nivel_pct: 0, pesando: g === INFO_SALIDA[s].grupo && objetivo > 0 && (!nro || s.endsWith(`_${nro}`)) }
  })
  const est = (grupo: Grupo) => (g === grupo ? "pesando" : g === "descarga" ? "descargando" : "vacia") as "pesando" | "descargando" | "vacia"
  return {
    en_linea: conectado, en_ciclo: cargando, suspendida, parada: false, ciclo, ciclos, m3_ciclo: m3c,
    tiempo_ciclo_s: 0, tiempo_total_s: 0, contador_carga: v.contador ?? 0, seleccion: null, salidas,
    balanzas: [
      { id: "aridos", valor: 0, unidad: "kg", estado: est("arido"), max: 0 },
      { id: "cemento", valor: 0, unidad: "kg", estado: est("cemento"), max: 0 },
      { id: "aditivo", valor: 0, unidad: "g", estado: est("aditivo"), max: 0 },
    ],
    agua: { real: 0, objetivo: cargando ? (receta?.salidas.find((x) => x.salida === "agua")?.valor ?? 0) * m3c : 0, extra: 0 },
    agua_extra_abierta: false, agua_extra_pulso: 0, agua_extras: [],
    m3_en_trompo: cargando ? Math.max(0, Math.min(m3, (Math.max(1, ciclo) - 1) * m3c + (g === "descarga" ? m3c : 0))) : 0,
    cinta_en_marcha: g === "descarga", bocina: false, alarmas: [], reloj_plc: "",
  } as EstadoPlanta
}

// ───────────────────────────── Marcador (5.1 y 5.3) ─────────────────────────────

export type ModoMarcador = "propia" | "propia-blank" | "pestana" | "escuchar"

/** URL base del sistema para el marcador: en producción siempre con www (un redirect rompe el CORS); en un preview, su origen. */
export function baseMarcador(origen: string): string {
  try {
    const u = new URL(origen)
    if (u.hostname === "produccionrebucret.com" || u.hostname.endsWith(".produccionrebucret.com")) return "https://www.produccionrebucret.com"
    return u.origin
  } catch {
    return "https://www.produccionrebucret.com"
  }
}

/**
 * El marcador (`javascript:` en una línea) que se pega en la barra de la PC de la planta. Controla el origen, abre (o
 * enfoca) la pestaña propia del puente con el origen de Indumix y le inyecta el script FIJADO con su huella (SRI).
 * - propia:        pestaña propia en una dirección inexistente de Indumix (`/puente-rebucret`, 404);
 * - propia-blank:  pestaña propia en about:blank abierta desde la de Indumix (si la 404 no anda);
 * - pestana:       respaldo: corre dentro de la pestaña de Indumix, en un cuadro chico;
 * - escuchar:      diagnóstico: 2 min anotando qué variables pide la pantalla de Indumix (sin cambiar nada).
 */
export function armarMarcador(o: { base: string; huella: string; version: number; modo: ModoMarcador; origenes?: string[] }): string {
  if (!/^sha384-[A-Za-z0-9+/=]{40,}$/.test(o.huella)) throw new Error("Huella inválida")
  const B = JSON.stringify(o.base.replace(/\/+$/, "")), H = JSON.stringify(o.huella), V = Math.floor(o.version), M = JSON.stringify(o.modo)
  const O = JSON.stringify(o.origenes?.length ? o.origenes : ORIGENES_INDUMIX)
  const js =
    `(function(){var B=${B},H=${H},V=${V},M=${M},O=${O};` +
    `var org=window.origin&&window.origin!=="null"?window.origin:location.origin;` +
    `if(O.indexOf(org)<0){alert("Puente Rebucret: tocá este marcador en la pestaña de Indumix ("+O[0]+").");return}` +
    `function iny(w,limpia){var d=w.document;if(limpia){d.open();d.write("<!doctype html><meta charset=utf-8><title>Puente Rebucret</title><body></body>");d.close()}` +
    `w.__PUENTE_CFG={base:B,modo:M,v:V};var s=d.createElement("script");s.src=B+${JSON.stringify(rutaScript(V))}+"?v="+V;s.integrity=H;s.crossOrigin="anonymous";` +
    `s.onerror=function(){w.alert("No se pudo cargar el puente. Si el sistema lo cambió, hay que actualizar el marcador (pedíselo a Bautista). Revisá también internet.")};` +
    `(d.head||d.body||d.documentElement).appendChild(s)}` +
    `if(M==="pestana"||M==="escuchar"){iny(window,false);return}` +
    `var w=window.open("","puente-rebucret");if(!w){alert("Chrome bloqueó la ventana del puente: permití ventanas emergentes para "+O[0]+".");return}` +
    `try{if(w.__puenteRebucret){w.focus();return}}catch(e){}` +
    `if(M==="propia-blank"){iny(w,true);w.focus();return}` +
    `w.location.href=org+"/puente-rebucret";var t=0,i=setInterval(function(){t++;try{if(w.location.pathname==="/puente-rebucret"&&w.document.readyState==="complete"){clearInterval(i);iny(w,true);w.focus();return}}catch(e){}` +
    `if(t>50){clearInterval(i);alert("No se pudo abrir la pestaña del puente en "+O[0]+"/puente-rebucret. Probá con el marcador «about:blank».")}},200)})()`
  return `javascript:${js}`
}
