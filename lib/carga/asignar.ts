/**
 * Asignar el despacho de una carga de la planta real desde /carga (spec 2026-12-17, D17 y 9.6). Puro: sin React ni
 * Supabase (se prueba con `node --test`).
 *
 * El plantista dice en NUESTRO sistema a qué despacho corresponde la carga ("Próxima carga" antes, "¿Qué camión es?"
 * durante o después). Nunca se escribe nada en Indumix.
 */
import { diaAR } from "@/lib/carga/indumix"
import type { Accion } from "@/lib/permisos"

const MIN = 60_000
const HORA = 60 * MIN

/** "Próxima carga" vence a las 2 h sin carga. */
export const VENCE_PROXIMA_MS = 2 * HORA
export const proximaVencida = (createdAt: string | null | undefined, ahora: number) => {
  const t = createdAt ? Date.parse(createdAt) : NaN
  return !Number.isFinite(t) || ahora - t > VENCE_PROXIMA_MS
}

/** Cómo quedó unida una carga (cargas.union_remito). */
export const UNION = {
  planta: "elegido en la planta",
  mano: "a mano",
  hora: "por hora y m³",
  sinDespacho: "sin despacho",
  /** Lo programado que eligió el plantista, unido solo al remito del mismo pedido cuando se cargó (17/12) */
  programado: "por el programado",
} as const

/**
 * Desde cuándo van los despachos de la lista (9.6): las 00:00 de hoy en Argentina; antes de las 06:00, también los de la
 * noche anterior (desde las 18:00 de ayer).
 */
export function desdeListaDia(ahora: number): number {
  const dia = diaAR(ahora)
  const cero = Date.parse(`${dia}T00:00:00-03:00`)
  const hora = (ahora - cero) / HORA
  return hora < 6 ? cero - 6 * HORA : cero
}

/** El día de la lista (9.6) en ms: desde `desdeListaDia` hasta las 00:00 de mañana en Argentina. */
export function rangoDiaAR(ahora: number): { desde: number; hasta: number } {
  return { desde: desdeListaDia(ahora), hasta: Date.parse(`${diaAR(ahora)}T00:00:00-03:00`) + 24 * HORA }
}

/** ¿La carga es de hoy (en Argentina)? La hora que cuenta: fin, inicio o cuando se creó. */
export function esDeHoy(c: { fin_at?: string | null; inicio_at?: string | null; created_at?: string | null }, ahora: number): boolean {
  const t = c.fin_at || c.inicio_at || c.created_at
  return !!t && diaAR(t) === diaAR(ahora)
}

/** Unir, desunir o "no es de un despacho": `carga.cargar` para las de hoy, `carga.editar` para las de días anteriores. */
export function accionParaUnir(c: { fin_at?: string | null; inicio_at?: string | null; created_at?: string | null }, ahora: number): Accion {
  return esDeHoy(c, ahora) ? "cargar" : "editar"
}

export type DespachoLista = {
  id: string
  plant_id: string
  created_at: string
  remito: string | null
  remito_tipo: string | null
  patente: string | null
  obra: string | null
  cliente: string | null
  formula: string | null
  m3: number | null
  is_test_dispatch?: boolean
}

/**
 * La lista de despachos para unir (9.6): de la planta, no de prueba, sin carga viva, más nuevos arriba; los posibles
 * del emparejador primero, con la marca. `desde`/`hasta` en ms.
 */
export function despachosParaUnir(
  despachos: DespachoLista[],
  o: { plantId: string; conCarga: Set<string>; posibles?: string[]; desde: number; hasta?: number | null },
): (DespachoLista & { posible: boolean })[] {
  const pos = o.posibles || []
  return despachos
    .filter((d) => d.plant_id === o.plantId && !d.is_test_dispatch && !o.conCarga.has(d.id))
    .filter((d) => { const t = Date.parse(d.created_at); return t >= o.desde && (o.hasta == null || t <= o.hasta) })
    .map((d) => ({ ...d, posible: pos.includes(d.id) }))
    .sort((a, b) => (a.posible !== b.posible ? (a.posible ? -1 : 1) : a.posible ? pos.indexOf(a.id) - pos.indexOf(b.id) : b.created_at.localeCompare(a.created_at)))
}

const hhmmAR = (t: string) => new Date(t).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false })
const m3txt = (x: number | null) => (x == null ? "—" : Number(x).toLocaleString("es-AR", { maximumFractionDigits: 1 }))

/** Un renglón: «12:41 · R 886 · AA303CC · obra · 8 m³». */
export function renglonDespacho(d: Pick<DespachoLista, "created_at" | "remito" | "remito_tipo" | "patente" | "obra" | "m3">): string {
  return [hhmmAR(d.created_at), `${d.remito_tipo || "R"} ${d.remito || "s/n"}`, d.patente || "sin camión", d.obra || "—", `${m3txt(d.m3)} m³`].join(" · ")
}

/**
 * Las cargas que esperan "¿Qué camión es?": de hoy, de la planta real, con hora (las vistas tarde, sin hora, no: H3),
 * sin despacho, sin lo programado elegido (esas esperan su remito) y sin la marca. La más vieja primero.
 */
export function cargasSinDespacho<T extends { origen: string; simulada: boolean; estado: string; dispatch_id: string | null; pedido_id?: string | null; resolucion?: { modo?: string } | null; contador_planta: number | null; created_at: string; fin_at?: string | null; inicio_at?: string | null }>(cargas: T[], ahora: number): T[] {
  return cargas
    .filter((c) => c.origen === "indumix" && !c.simulada && c.estado === "leida" && !c.dispatch_id && !c.pedido_id && c.resolucion?.modo !== "sin_despacho" && !!(c.inicio_at || c.fin_at) && esDeHoy(c, ahora))
    .sort((a, b) => (a.inicio_at || a.fin_at || a.created_at).localeCompare(b.inicio_at || b.fin_at || b.created_at))
}

/** Los campos del despacho que se copian a la carga al unir. */
export function camposDeDespacho(d: { id: string; remito: string | null; remito_tipo: string | null; mixer_id: string | null; formula_id: string | null; scheduled_dispatch_id: string | null }) {
  return { dispatch_id: d.id, remito: d.remito, remito_tipo: d.remito_tipo === "X" || d.remito_tipo === "R" ? d.remito_tipo : null, mixer_id: d.mixer_id, formula_id: d.formula_id, pedido_id: d.scheduled_dispatch_id }
}

/** Al desunir: todo a nulo (también lo programado que se había elegido). */
export const SIN_DESPACHO = { dispatch_id: null, remito: null, remito_tipo: null, mixer_id: null, formula_id: null, pedido_id: null, viaje_id: null }

/** «Deshacer» de una unión (M7): si antes tenía otro despacho («Cambiar»), vuelve a ese; si no, la deja sin despacho. */
export function deshacerUnion(anterior: string | null | undefined): { accion: "unir"; dispatch_id: string } | { accion: "desunir" } {
  return anterior ? { accion: "unir", dispatch_id: anterior } : { accion: "desunir" }
}

// ───────────── Lo programado que falta despachar (17/12: en Canning el remito se carga DESPUÉS de cargar el camión) ─────────────

/** Un renglón de «Programado para hoy»: un viaje planificado o, si el pedido no tiene viajes planificados, el pedido. */
export type ProgramadoLista = {
  tipo: "viaje" | "pedido"
  viaje_id: string | null
  pedido_id: string
  /** número del viaje en el pedido */
  n: number | null
  /** hora de carga del viaje; del pedido, la hora de llegada a la obra */
  hora: string | null
  obra: string | null
  cliente: string | null
  /** m³ del viaje; del pedido, los que faltan despachar */
  m3: number | null
  patente: string | null
  mixer_id: string | null
}

export type ViajeFila = { id: string; pedido_id: string; plant_id: string | null; n: number; m3: number | null; hora_carga: string; mixer_id: string | null; estado: string; dispatch_id: string | null; patente: string | null; obra: string | null; cliente: string | null }
export type PedidoFila = { id: string; plant_id: string; status: string | null; quantity_m3: number | null; dispatched_m3: number | null; scheduled_arrival_time: string | null; obra: string | null; cliente: string | null }

const PEDIDO_CERRADO = ["cancelled", "completed", "delivered"]
/** m³ que faltan despachar de un pedido (nunca negativo). */
export const m3Pendiente = (p: { quantity_m3: number | null; dispatched_m3: number | null }) => Math.max(0, (Number(p.quantity_m3) || 0) - (Number(p.dispatched_m3) || 0))

/**
 * «Programado para hoy»: los viajes planificados de la planta sin despachar (ni cancelados) que no tienen ya una carga
 * viva (`ocupados`), por hora de carga; después los pedidos de la planta con m³ pendientes que no tienen ningún viaje
 * planificado, por hora de llegada.
 */
export function programadosParaElegir(o: { viajes: ViajeFila[]; pedidos: PedidoFila[]; plantId: string; ocupados: Set<string> }): ProgramadoLista[] {
  const viajes = o.viajes.filter((v) => v.plant_id === o.plantId && v.estado === "planificado" && !v.dispatch_id)
  const conViajes = new Set(viajes.map((v) => v.pedido_id))
  const deViajes: ProgramadoLista[] = viajes.filter((v) => !o.ocupados.has(v.id))
    .sort((a, b) => a.hora_carga.localeCompare(b.hora_carga) || a.n - b.n)
    .map((v) => ({ tipo: "viaje", viaje_id: v.id, pedido_id: v.pedido_id, n: v.n, hora: v.hora_carga, obra: v.obra, cliente: v.cliente, m3: v.m3 == null ? null : Number(v.m3), patente: v.patente, mixer_id: v.mixer_id }))
  const dePedidos: ProgramadoLista[] = o.pedidos
    .filter((p) => p.plant_id === o.plantId && !PEDIDO_CERRADO.includes(String(p.status || "")) && !conViajes.has(p.id) && m3Pendiente(p) > 0.05)
    .sort((a, b) => String(a.scheduled_arrival_time || "").localeCompare(String(b.scheduled_arrival_time || "")))
    .map((p) => ({ tipo: "pedido", viaje_id: null, pedido_id: p.id, n: null, hora: p.scheduled_arrival_time, obra: p.obra, cliente: p.cliente, m3: m3Pendiente(p), patente: null, mixer_id: null }))
  return [...deViajes, ...dePedidos]
}

/** «Obra X · viaje 3 · 8 m³ · AA901AA» (lo que queda en el renglón fijo de la «Próxima carga»). */
export function textoProgramado(p: { obra: string | null; n: number | null; m3: number | null; patente: string | null }): string {
  return [p.obra || "Obra sin nombre", p.n != null ? `viaje ${p.n}` : null, `${m3txt(p.m3)} m³`, p.patente].filter(Boolean).join(" · ")
}

/**
 * Remito cargado ANTES de la carga: hasta 1 h antes de que arranque (si existía al elegir, se elegía el despacho).
 * Remito cargado DESPUÉS: hasta 4 h después de que termina (hoy en Canning se cargan juntos al mediodía).
 */
export const PEDIDO_ANTES_MS = HORA
export const PEDIDO_DESPUES_MS = 4 * HORA

type CargaPedido = { id: string; pedido_id: string | null; mixer_id: string | null; inicio_at?: string | null; fin_at?: string | null; created_at: string }
type DespachoPedido = { id: string; scheduled_dispatch_id: string | null; mixer_id: string | null; created_at: string }

/**
 * Une cada carga que tiene lo programado elegido (pedido, sin despacho) con un remito del MISMO pedido: creado entre 1 h
 * antes de que arranque y 4 h después de que termina, del mismo camión si los dos lo tienen. Con varias cargas del
 * pedido, en orden de hora: la primera carga con el primer despacho. Los despachos tienen que venir ya sin carga viva.
 */
export function unirPorPedido(cargas: CargaPedido[], despachos: DespachoPedido[]): { carga_id: string; dispatch_id: string }[] {
  const t = (x: string | null | undefined) => (x ? Date.parse(x) : NaN)
  const ord = [...cargas].filter((c) => c.pedido_id)
    .sort((a, b) => (t(a.inicio_at || a.fin_at || a.created_at) - t(b.inicio_at || b.fin_at || b.created_at)) || a.id.localeCompare(b.id))
  const ds = [...despachos].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  const usados = new Set<string>()
  const out: { carga_id: string; dispatch_id: string }[] = []
  for (const c of ord) {
    const ini = t(c.inicio_at || c.fin_at || c.created_at)
    const fin = t(c.fin_at || c.inicio_at || c.created_at)
    const d = ds.find((x) => !usados.has(x.id) && x.scheduled_dispatch_id === c.pedido_id
      && t(x.created_at) >= ini - PEDIDO_ANTES_MS && t(x.created_at) <= fin + PEDIDO_DESPUES_MS
      && (!c.mixer_id || !x.mixer_id || c.mixer_id === x.mixer_id))
    if (!d) continue
    usados.add(d.id)
    out.push({ carga_id: c.id, dispatch_id: d.id })
  }
  return out
}
