/**
 * Modo práctica de la vista Día (docs/specs/2026-12-17-dia-camiones-practica.md).
 *
 * Arma en memoria un `DatosDia` con un día de ejemplo para tocar todo sin guardar nada: el día inventado (5.1) y un
 * día real anonimizado (lib/practica/dia-real.json, 5.2), más el cuadro «Lo que pasó ese día» (5.3). Puro: no lee ni
 * escribe la base ni llama a ninguna API. Ids propios `practica-…` (no son uuid: si algo intentara escribir, la base lo
 * rechaza).
 *
 * Día inventado (17/12): con los números originales de la tabla 5.1 la prueba 10.1 no daba (la sugerencia movía un
 * camión de Hudson a Canning al arrancar, sin traslado de día, y el cartel proponía mover Obra Norte). Se ajustó solo
 * Obra Norte: 12 m³ (antes 24) y 10 min de ida (antes 25). Así Hudson termina el pavimento 09:48, dos camiones pasan a
 * Canning para los dos pedidos de las 10:30, dos de Canning pasan a Hudson para la tarde, y el cartel propone mover
 * Galpón del Oeste a las 11:15 (ningún pedido se perjudica).
 */
import { limitesDia, isoDelDia, type DatosDia, type MixerDia, type PedidoDia, type VistaDia } from "@/lib/reparto-dia"
import { aMin, aHora } from "@/lib/planificador"
import type { TiemposGps } from "@/lib/gps-viajes"

export type EscenarioPractica = "inventado" | "real"
export const TEXTO_PRACTICA = "Es una práctica: no se guarda"
export const ESCENARIOS_PRACTICA: Record<EscenarioPractica, { nombre: string; cartel: string }> = {
  inventado: { nombre: "Día inventado (para aprender)", cartel: "PRÁCTICA — día inventado. Nada de lo que toques se guarda." },
  real: { nombre: "Un día real de Canning", cartel: "PRÁCTICA — un día real (clientes y patentes cambiados)" },
}
/** El cartel de arriba; el del día real lleva la etiqueta del archivo */
export function cartelPractica(e: EscenarioPractica, etiqueta?: string | null): string {
  return e === "real" ? `${ESCENARIOS_PRACTICA.real.cartel}${etiqueta ? `: ${etiqueta}` : ""}. Nada de lo que toques se guarda.` : ESCENARIOS_PRACTICA.inventado.cartel
}

type Plant = { id: string; name: string }
type PlantaClave = "canning" | "hudson"

/** Las dos plantas de la vista: la que dice «canning» y la que dice «hudson» en el nombre. Si falta alguna, null. */
export function plantasPractica(plants: Plant[]): { canning: string; hudson: string } | null {
  const buscar = (s: string) => plants.find((p) => String(p.name || "").toLowerCase().includes(s))?.id
  const canning = buscar("canning"), hudson = buscar("hudson")
  return canning && hudson && canning !== hudson ? { canning, hudson } : null
}

// ---------------------------------------------------------------------------
// Armado común
// ---------------------------------------------------------------------------
type TiemposPlanta = { carga_min: number; descarga_directa_min: number; descarga_bomba_min: number; tolerancia_min: number; bocas_carga: number }
type CamionPractica = { id: string; patente: string; capacidad_m3: number; amanece: PlantaClave | null; en_taller: boolean }
type PedidoPractica = {
  id: string; obra: string; cliente: string; planta: PlantaClave; hora: string; m3: number; m3_por_viaje: number; metodo: "bomba" | "directo"
  formula: string | null; ida_min: number; ida_otra_planta_min: number | null; descarga_min_por_viaje: number | null; espaciado_min: number | null
  ultimo_ingreso: string | null
}
type Escenario = { traslado_min: number; plantas: Record<PlantaClave, TiemposPlanta>; camiones: CamionPractica[]; pedidos: PedidoPractica[] }

const SIN_GUARDADO = { disponible: false, reparto: null, origen: null, actualizadoPor: null, actualizado: null }
/** «Santa Rita» → "practica-o-santa-rita": la misma obra (aunque tenga dos pedidos) comparte id y último ingreso */
const idObra = (p: PedidoPractica) =>
  `practica-o-${p.obra.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`

function armarDatos(e: Escenario, fecha: string, plants: Plant[]): DatosDia {
  const pl = plantasPractica(plants)
  if (!pl) throw new Error("Para practicar hacen falta las plantas Canning y Hudson")
  const nombre = (id: string) => plants.find((p) => p.id === id)!.name
  const base = limitesDia(fecha).base
  const plantRows = (["canning", "hudson"] as const).map((k) => {
    const t = e.plantas[k]
    return {
      id: pl[k], name: nombre(pl[k]), t_carga_min: t.carga_min, t_descarga_directa_min: t.descarga_directa_min, t_descarga_bomba_min: t.descarga_bomba_min,
      tolerancia_puntualidad_min: t.tolerancia_min, bocas_carga: t.bocas_carga, jornada_inicio: "07:00", jornada_fin: "18:00", t_lavado_min: 0,
    }
  })
  const mixers: MixerDia[] = e.camiones.map((c) => ({ id: `practica-${c.id}`, license_plate: c.patente, capacity_m3: c.capacidad_m3, active: true, status: c.en_taller ? "maintenance" : "available" }))
  const pedidosHoy: PedidoDia[] = e.pedidos.map((p) => {
    const obra = idObra(p)
    return {
      id: `practica-${p.id}`, plant_id: pl[p.planta], construction_site_id: obra, quantity_m3: p.m3, dispatched_m3: 0, status: "scheduled",
      scheduled_arrival_time: isoDelDia(fecha, p.hora), metodo_descarga: p.metodo, m3_por_viaje: p.m3_por_viaje, espaciado_min: p.espaciado_min,
      viaje_min: p.ida_min, descarga_min: p.descarga_min_por_viaje != null ? Math.round((p.descarga_min_por_viaje * 8) / p.m3_por_viaje) : null,
      clients: { name: p.cliente }, formulas: { code: p.formula },
      construction_sites: { id: obra, name: p.obra, travel_time_minutes: p.ida_min, gps_lat: -34, requires_pump: p.metodo === "bomba", reception_hours_end: p.ultimo_ingreso ? `${p.ultimo_ingreso}:00` : null },
      created_by: "Práctica", confirmado_at: null,
    }
  })
  // Ida desde la otra planta: un TiemposGps mínimo, así el motor usa la vuelta directa a la otra planta
  const otra = (k: PlantaClave): PlantaClave => (k === "canning" ? "hudson" : "canning")
  const conOtra = e.pedidos.map((p) => ({ p, obra: idObra(p) })).filter((x) => x.p.ida_otra_planta_min != null)
  const tiempos: TiemposGps | null = conOtra.length
    ? {
      desde: fecha, plantas: {},
      obras: Object.fromEntries(conOtra.map(({ p, obra }) => [obra, {
        ida: { [pl[p.planta]]: { min: p.ida_min, viajes: 1 }, [pl[otra(p.planta)]]: { min: p.ida_otra_planta_min!, viajes: 1 } }, obra: null, m3: null,
      }])),
    }
    : null
  const tomado = new Date(base).toISOString()
  return {
    fecha, base, plants: [{ id: pl.canning, name: nombre(pl.canning) }, { id: pl.hudson, name: nombre(pl.hudson) }], plantRows, mixers, pedidosHoy,
    pedidosManana: [], viajes: {}, tiempos, guardado: { ...SIN_GUARDADO }, ayer: { ...SIN_GUARDADO },
    traslado: { disponible: false, fila: { plant_a: pl.canning, plant_b: pl.hudson, minutos: e.traslado_min, km: null, litros: null } },
    amanecer: e.camiones.map((c) => ({ mixer_id: `practica-${c.id}`, plant_id: c.amanece ? pl[c.amanece] : null, fuente: "practica", texto: "práctica", tomado_at: tomado })),
    armadoMail: null, despachos: [], gpsDespachos: [],
  }
}

// ---------------------------------------------------------------------------
// 5.1 Día inventado
// ---------------------------------------------------------------------------
const PLANTA_INVENTADA: TiemposPlanta = { carga_min: 12, descarga_directa_min: 25, descarga_bomba_min: 20, tolerancia_min: 15, bocas_carga: 1 }
const ped = (id: string, planta: PlantaClave, obra: string, cliente: string, formula: string, m3: number, m3PorViaje: number, metodo: "bomba" | "directo", hora: string, ida: number, ultimo: string, espaciado: number | null = null): PedidoPractica => ({
  id, obra, cliente, planta, hora, m3, m3_por_viaje: m3PorViaje, metodo, formula, ida_min: ida, ida_otra_planta_min: null, descarga_min_por_viaje: null, espaciado_min: espaciado, ultimo_ingreso: ultimo,
})
export const ESCENARIO_INVENTADO: Escenario = {
  traslado_min: 50,
  plantas: { canning: PLANTA_INVENTADA, hudson: PLANTA_INVENTADA },
  camiones: [
    { id: "c1", patente: "AA901AA", capacidad_m3: 8, amanece: "canning", en_taller: false },
    { id: "c2", patente: "AA902AA", capacidad_m3: 8, amanece: "canning", en_taller: false },
    { id: "c3", patente: "AA903AA", capacidad_m3: 8, amanece: "hudson", en_taller: false },
    { id: "c4", patente: "AA904AA", capacidad_m3: 8, amanece: "hudson", en_taller: false },
    { id: "c5", patente: "AA905AA", capacidad_m3: 8, amanece: "hudson", en_taller: false },
  ],
  pedidos: [
    ped("p1", "canning", "Obra Norte", "Cliente A", "H25", 12, 3, "bomba", "07:30", 10, "18:00", 20),
    ped("p2", "hudson", "Barrio Los Álamos", "Cliente B", "H30", 48, 8, "directo", "07:00", 20, "18:00"),
    ped("p3", "canning", "Edificio Mirador", "Cliente C", "H21", 16, 8, "directo", "10:30", 30, "18:00"),
    ped("p4", "canning", "Galpón del Oeste", "Cliente D", "H21", 16, 8, "directo", "10:30", 20, "18:00"),
    ped("p5", "hudson", "Casa Lote 14", "Cliente E", "H21", 6, 6, "directo", "12:30", 55, "17:00"),
    ped("p6", "hudson", "Plaza Central", "Cliente F", "H25", 12, 8, "directo", "15:30", 25, "16:00"),
  ],
}

/** El día inventado (5.1) para la fecha dada, con las dos plantas de la vista */
export function datosInventado(fecha: string, plants: Plant[]): DatosDia {
  return armarDatos(ESCENARIO_INVENTADO, fecha, plants)
}

// ---------------------------------------------------------------------------
// 5.2 Día real (lib/practica/dia-real.json), con validación cerrada
// ---------------------------------------------------------------------------
export type DiaReal = Escenario & {
  version: 1
  nota: string
  etiqueta: string
  real: {
    pedidos: { id: string; primera_llegada: string; fin: string; viajes: number; camiones: number; vuelta_min: number | null }[]
    traslados: { camion: string; de: PlantaClave; a: PlantaClave; sale: string }[]
    noche: { camion: string; duerme: PlantaClave | null }[]
  }
}

const CLAVES = {
  raiz: ["version", "nota", "etiqueta", "traslado_min", "plantas", "camiones", "pedidos", "real"],
  plantas: ["canning", "hudson"],
  planta: ["carga_min", "descarga_directa_min", "descarga_bomba_min", "tolerancia_min", "bocas_carga"],
  camion: ["id", "patente", "capacidad_m3", "amanece", "en_taller"],
  pedido: ["id", "obra", "cliente", "planta", "hora", "m3", "m3_por_viaje", "metodo", "formula", "ida_min", "ida_otra_planta_min", "descarga_min_por_viaje", "espaciado_min", "ultimo_ingreso"],
  real: ["pedidos", "traslados", "noche"],
  realPedido: ["id", "primera_llegada", "fin", "viajes", "camiones", "vuelta_min"],
  realTraslado: ["camion", "de", "a", "sale"],
  realNoche: ["camion", "duerme"],
} as const

class Invalido extends Error {}
const no = (msg: string): never => { throw new Invalido(msg) }
const esObjeto = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x)
function objeto(x: unknown, claves: readonly string[], donde: string): Record<string, unknown> {
  if (!esObjeto(x)) no(`${donde}: tiene que ser un objeto`)
  const o = x as Record<string, unknown>
  const sobran = Object.keys(o).filter((k) => !claves.includes(k))
  const faltan = claves.filter((k) => !(k in o))
  if (sobran.length) no(`${donde}: sobra ${sobran.join(", ")}`)
  if (faltan.length) no(`${donde}: falta ${faltan.join(", ")}`)
  return o
}
function lista(x: unknown, donde: string): unknown[] {
  if (!Array.isArray(x)) no(`${donde}: tiene que ser una lista`)
  return x as unknown[]
}
function numero(x: unknown, min: number, max: number, donde: string, opcional = false, entero = false): number | null {
  if (x === null && opcional) return null
  if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max || (entero && !Number.isInteger(x))) no(`${donde}: número de ${min} a ${max}${opcional ? " o null" : ""}`)
  return x as number
}
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/
function hora(x: unknown, donde: string, opcional = false): string | null {
  if (x === null && opcional) return null
  if (typeof x !== "string" || !RE_HORA.test(x)) no(`${donde}: hora HH:MM${opcional ? " o null" : ""}`)
  return x as string
}
function texto(x: unknown, re: RegExp, donde: string, regla: string): string {
  if (typeof x !== "string" || !re.test(x)) no(`${donde}: ${regla}`)
  return x as string
}
function planta(x: unknown, donde: string, opcional = false): PlantaClave | null {
  if (x === null && opcional) return null
  if (x !== "canning" && x !== "hudson") no(`${donde}: canning o hudson${opcional ? " (o null)" : ""}`)
  return x as PlantaClave
}
function libre(x: unknown, donde: string): string {
  if (typeof x !== "string" || x.length > 200) no(`${donde}: texto de hasta 200 caracteres`)
  const s = x as string
  if (/[$@]/.test(s)) no(`${donde}: sin $ ni @`)
  if (/\d{6,}/.test(s)) no(`${donde}: sin números de 6 cifras o más`)
  if (/\b\d{1,2}\/\d{1,2}\b/.test(s)) no(`${donde}: sin fechas (dd/mm)`)
  return s
}
const RE_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const RE_MAIL = /[^\s"@]+@[^\s"@]+\.[^\s"@]+/
const RE_COORD = /-?\d{1,3}\.\d{4,}/

/**
 * Valida el archivo del día real con una lista cerrada de campos y formatos (5.2): una clave de más o de menos, una
 * patente fuera de la serie ficticia AA9xxAA, un cliente con nombre, una obra con algo más que su nombre (números de 6
 * cifras o más, símbolos), un uuid, un mail o una coordenada lo hacen inválido. Las obras van con su nombre (17/12). Es
 * lo que impide que se cuele un dato real en el repo público.
 */
export function validarDiaReal(x: unknown): { ok: true; dia: DiaReal } | { ok: false; error: string } {
  try {
    const todo = JSON.stringify(x) ?? ""
    if (RE_UUID.test(todo)) no("el archivo tiene un uuid")
    if (RE_MAIL.test(todo)) no("el archivo tiene un mail")
    if (RE_COORD.test(todo)) no("el archivo tiene una coordenada")
    const r = objeto(x, CLAVES.raiz, "archivo")
    if (r.version !== 1) no("version: tiene que ser 1")
    libre(r.nota, "nota")
    libre(r.etiqueta, "etiqueta")
    numero(r.traslado_min, 1, 240, "traslado_min")
    const pls = objeto(r.plantas, CLAVES.plantas, "plantas")
    for (const k of CLAVES.plantas) {
      const t = objeto(pls[k], CLAVES.planta, `plantas.${k}`)
      for (const c of ["carga_min", "descarga_directa_min", "descarga_bomba_min", "tolerancia_min"] as const) numero(t[c], 1, 240, `plantas.${k}.${c}`)
      numero(t.bocas_carga, 1, 3, `plantas.${k}.bocas_carga`, false, true)
    }
    const camiones = lista(r.camiones, "camiones").map((c, i) => {
      const d = `camiones[${i}]`
      const o = objeto(c, CLAVES.camion, d)
      texto(o.id, /^c\d{1,2}$/, `${d}.id`, "tiene que ser c y un número (c1)")
      texto(o.patente, /^AA9\d\dAA$/, `${d}.patente`, "tiene que ser de la serie ficticia AA9xxAA")
      numero(o.capacidad_m3, 1, 12, `${d}.capacidad_m3`)
      planta(o.amanece, `${d}.amanece`, true)
      if (typeof o.en_taller !== "boolean") no(`${d}.en_taller: true o false`)
      return o
    })
    if (!camiones.length) no("camiones: hace falta al menos uno")
    const idsCam = camiones.map((c) => c.id as string)
    if (new Set(idsCam).size !== idsCam.length) no("camiones: hay ids repetidos")
    const pedidos = lista(r.pedidos, "pedidos").map((p, i) => {
      const d = `pedidos[${i}]`
      const o = objeto(p, CLAVES.pedido, d)
      texto(o.id, /^p\d{1,2}$/, `${d}.id`, "tiene que ser p y un número (p1)")
      // El nombre de la obra va tal cual (17/12, Bautista: «con nombres de obras»); sin datos del cliente ni números largos
      texto(o.obra, /^[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñü0-9 ·.-]{1,39}$/, `${d}.obra`, "tiene que ser el nombre de la obra, sin otros datos")
      libre(o.obra, `${d}.obra`)
      texto(o.cliente, /^Cliente [A-Z]{1,2}$/, `${d}.cliente`, "tiene que ser «Cliente X»")
      planta(o.planta, `${d}.planta`)
      hora(o.hora, `${d}.hora`)
      numero(o.m3, 0, 200, `${d}.m3`)
      numero(o.m3_por_viaje, 1, 10, `${d}.m3_por_viaje`)
      if (o.metodo !== "bomba" && o.metodo !== "directo") no(`${d}.metodo: bomba o directo`)
      if (o.formula !== null) texto(o.formula, /^H[\w\s\-/.,]{1,14}$/, `${d}.formula`, "tiene que empezar con H (o null)")
      numero(o.ida_min, 1, 240, `${d}.ida_min`)
      for (const c of ["ida_otra_planta_min", "descarga_min_por_viaje", "espaciado_min"] as const) numero(o[c], 1, 240, `${d}.${c}`, true)
      hora(o.ultimo_ingreso, `${d}.ultimo_ingreso`, true)
      return o
    })
    if (!pedidos.length) no("pedidos: hace falta al menos uno")
    const idsPed = pedidos.map((p) => p.id as string)
    if (new Set(idsPed).size !== idsPed.length) no("pedidos: hay ids repetidos")
    const real = objeto(r.real, CLAVES.real, "real")
    const vistos = new Set<string>()
    lista(real.pedidos, "real.pedidos").forEach((p, i) => {
      const d = `real.pedidos[${i}]`
      const o = objeto(p, CLAVES.realPedido, d)
      if (typeof o.id !== "string" || !idsPed.includes(o.id)) no(`${d}.id: el pedido ${String(o.id)} no existe`)
      if (vistos.has(o.id as string)) no(`${d}.id: repetido`)
      vistos.add(o.id as string)
      hora(o.primera_llegada, `${d}.primera_llegada`)
      hora(o.fin, `${d}.fin`)
      numero(o.viajes, 1, 50, `${d}.viajes`, false, true)
      numero(o.camiones, 1, 20, `${d}.camiones`, false, true)
      numero(o.vuelta_min, 1, 240, `${d}.vuelta_min`, true)
    })
    lista(real.traslados, "real.traslados").forEach((t, i) => {
      const d = `real.traslados[${i}]`
      const o = objeto(t, CLAVES.realTraslado, d)
      if (typeof o.camion !== "string" || !idsCam.includes(o.camion)) no(`${d}.camion: el camión ${String(o.camion)} no existe`)
      planta(o.de, `${d}.de`)
      planta(o.a, `${d}.a`)
      hora(o.sale, `${d}.sale`)
    })
    lista(real.noche, "real.noche").forEach((n, i) => {
      const d = `real.noche[${i}]`
      const o = objeto(n, CLAVES.realNoche, d)
      if (typeof o.camion !== "string" || !idsCam.includes(o.camion)) no(`${d}.camion: el camión ${String(o.camion)} no existe`)
      planta(o.duerme, `${d}.duerme`, true)
    })
    return { ok: true, dia: x as DiaReal }
  } catch (e) {
    if (e instanceof Invalido) return { ok: false, error: e.message }
    throw e
  }
}

/** El día real (5.2) para la fecha dada. `real` no entra al armado: es solo para «Lo que pasó ese día». */
export function datosDiaReal(dia: DiaReal, fecha: string, plants: Plant[]): DatosDia {
  return armarDatos(dia, fecha, plants)
}

// ---------------------------------------------------------------------------
// 5.3 «Lo que pasó ese día»
// ---------------------------------------------------------------------------
/** hora = «07:48»; tarde = minutos después de la hora pedida si pasa la tolerancia (0 = a horario); texto = «07:48 (18 min tarde)» */
export type LlegadaLoQuePaso = { hora: string | null; tarde: number; texto: string }
export type FilaLoQuePaso = {
  id: string; obra: string; planta: string; pidio: string
  /** Vuelta real de la obra (minutos), si el archivo la trae */
  vueltaReal: number | null
  real: { llegada: LlegadaLoQuePaso; fin: string | null }
  sistema: { llegada: LlegadaLoQuePaso; fin: string | null }
}

const NOMBRE_PLANTA: Record<PlantaClave, string> = { canning: "Canning", hudson: "Hudson" }
const hhm = (m: number) => aHora(((Math.round(m) % 1440) + 1440) % 1440)
function llegada(min: number | null, pidio: number, tolerancia: number): LlegadaLoQuePaso {
  if (min == null) return { hora: null, tarde: 0, texto: "sin camiones" }
  const tarde = Math.round(min - pidio) > tolerancia ? Math.round(min - pidio) : 0
  return { hora: hhm(min), tarde, texto: `${hhm(min)} (${tarde ? `${tarde} min tarde` : "a horario"})` }
}
const pedidosTxt = (n: number) => `${n} ${n === 1 ? "pedido" : "pedidos"}`
const trasladosTxt = (n: number) => `${n} ${n === 1 ? "traslado" : "traslados"}`
function tardeTxt(fs: LlegadaLoQuePaso[]) {
  const t = fs.filter((x) => x.tarde > 0)
  if (!t.length) return "ningún pedido tarde"
  const total = t.reduce((s, x) => s + x.tarde, 0)
  return `${pedidosTxt(t.length)} tarde (${total} min${t.length > 1 ? " en total" : ""})`
}

/**
 * Una fila por pedido (en el orden de la hora pedida): lo que pasó ese día (cifras del archivo, no se recalculan) al
 * lado de lo que propone el sistema ahora (`vista.resultado`, con los cambios de la práctica). La tardanza de las dos
 * columnas se mide contra la hora pedida del archivo (D9), con la tolerancia de la planta.
 */
export function filasLoQuePaso(dia: DiaReal, vista: VistaDia | null): { filas: FilaLoQuePaso[]; resumen: string[] } {
  const orden = [...dia.pedidos].sort((a, b) => aMin(a.hora) - aMin(b.hora))
  const filas: FilaLoQuePaso[] = orden.map((p) => {
    const pidio = aMin(p.hora)
    const tol = dia.plantas[p.planta].tolerancia_min
    const r = dia.real.pedidos.find((x) => x.id === p.id)
    const s = vista?.resultado.pedidos.find((x) => x.id === `practica-${p.id}`)
    const armado = !!s && s.viajes.length > 0
    return {
      id: p.id, obra: p.obra, planta: NOMBRE_PLANTA[p.planta], pidio: p.hora, vueltaReal: r?.vuelta_min ?? null,
      real: r ? { llegada: llegada(aMin(r.primera_llegada), pidio, tol), fin: r.fin } : { llegada: { hora: null, tarde: 0, texto: "—" }, fin: null },
      // Sin vista (armando): «—»; armado sin viajes: «sin camiones»
      sistema: !vista
        ? { llegada: { hora: null, tarde: 0, texto: "—" }, fin: null }
        : armado
          ? { llegada: llegada(s!.primeraLlegada ?? Math.min(...s!.viajes.map((v) => v.inicioDescarga ?? v.llegada)), pidio, tol), fin: hhm(s!.medida.fin) }
          : { llegada: llegada(null, pidio, tol), fin: null },
    }
  })
  const nombrePl = (k: PlantaClave) => NOMBRE_PLANTA[k]
  const patente = (c: string) => dia.camiones.find((x) => x.id === c)?.patente || c
  const tr = dia.real.traslados
  const detalle = tr.map((t) => `${patente(t.camion)} pasó de ${nombrePl(t.de)} a ${nombrePl(t.a)} ${t.sale}`).join("; ")
  const resumen = [`Ese día: ${tardeTxt(filas.map((f) => f.real.llegada))} · ${tr.length ? `${trasladosTxt(tr.length)} (${detalle})` : "sin traslados"}`]
  if (vista) {
    const res = vista.resultado
    const arranques = res.arranquesMovidos.length
    const nTr = res.traslados.length
    resumen.push(`Con el sistema: ${tardeTxt(filas.map((f) => f.sistema.llegada))} · ${nTr ? trasladosTxt(nTr) : "sin traslados"}${arranques ? ` (y ${arranques} ${arranques === 1 ? "camión arranca" : "camiones arrancan"} en la otra planta)` : ""}`)
  }
  return { filas, resumen }
}
