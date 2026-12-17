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

/** Un renglón: «12:41 · R 886 · AG083GT · obra · 8 m³». */
export function renglonDespacho(d: Pick<DespachoLista, "created_at" | "remito" | "remito_tipo" | "patente" | "obra" | "m3">): string {
  return [hhmmAR(d.created_at), `${d.remito_tipo || "R"} ${d.remito || "s/n"}`, d.patente || "sin camión", d.obra || "—", `${m3txt(d.m3)} m³`].join(" · ")
}

/**
 * Las cargas que esperan "¿Qué camión es?": de hoy, de la planta real, con hora (las vistas tarde, sin hora, no: H3),
 * sin despacho y sin la marca. La más vieja primero.
 */
export function cargasSinDespacho<T extends { origen: string; simulada: boolean; estado: string; dispatch_id: string | null; resolucion?: { modo?: string } | null; contador_planta: number | null; created_at: string; fin_at?: string | null; inicio_at?: string | null }>(cargas: T[], ahora: number): T[] {
  return cargas
    .filter((c) => c.origen === "indumix" && !c.simulada && c.estado === "leida" && !c.dispatch_id && c.resolucion?.modo !== "sin_despacho" && !!(c.inicio_at || c.fin_at) && esDeHoy(c, ahora))
    .sort((a, b) => (a.inicio_at || a.fin_at || a.created_at).localeCompare(b.inicio_at || b.fin_at || b.created_at))
}

/** Los campos del despacho que se copian a la carga al unir. */
export function camposDeDespacho(d: { id: string; remito: string | null; remito_tipo: string | null; mixer_id: string | null; formula_id: string | null; scheduled_dispatch_id: string | null }) {
  return { dispatch_id: d.id, remito: d.remito, remito_tipo: d.remito_tipo === "X" || d.remito_tipo === "R" ? d.remito_tipo : null, mixer_id: d.mixer_id, formula_id: d.formula_id, pedido_id: d.scheduled_dispatch_id }
}

/** Al desunir: todo a nulo. */
export const SIN_DESPACHO = { dispatch_id: null, remito: null, remito_tipo: null, mixer_id: null, formula_id: null, pedido_id: null }

/** «Deshacer» de una unión (M7): si antes tenía otro despacho («Cambiar»), vuelve a ese; si no, la deja sin despacho. */
export function deshacerUnion(anterior: string | null | undefined): { accion: "unir"; dispatch_id: string } | { accion: "desunir" } {
  return anterior ? { accion: "unir", dispatch_id: anterior } : { accion: "desunir" }
}
