/**
 * Intervenciones manuales y cortes de una carga (spec 2026-12-23, «Intervenciones manuales y cortes»; Bautista, 23/12).
 *
 * Cuando se corta la luz o se interrumpe un ciclo, los operarios cargan a mano: suspenden, paran, abren compuertas,
 * agregan agua extra. El sistema NUNCA lo impide ni lo demora (el puente solo lee); acá solo se junta lo que el puente
 * vio de cada carga para marcarla «con intervención manual», con el detalle.
 *
 * Se calcula al vuelo con los eventos de la carga (`cargas_eventos` con su `carga_id`) y el agua extra
 * (`cargas_agua_extra`): sin columnas nuevas.
 *
 * Punto de enganche para el modo sombra (otra rama): `intervencionesDeCarga(eventos, agua).manual` — una carga con
 * intervención manual no se cuenta como error del sistema.
 *
 * Puro: sin React, sin Supabase (se prueba con `node --test`).
 */
import { nf } from "@/lib/carga/tipos"

/** Los tipos de evento que cuentan como intervención (los que el servidor une a la carga). */
export const TIPOS_INTERVENCION = ["suspendida", "reanudada", "pb_parada", "manual", "indumix_corte", "indumix_vuelve"] as const

export type EventoIntervencion = { tipo: string; at: string; detalle?: Record<string, unknown> | null }
export type AguaExtraCarga = { litros: number; at: string; despues_de_terminar?: boolean }

export type Intervencion = {
  que: "suspension" | "parar" | "corte" | "manual" | "agua_extra"
  at: string
  texto: string
  /** kg o L, si se sabe */
  cantidad: number | null
}

const hhmm = (t: string) => new Date(t).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false })
const n = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x))

/**
 * Lo manual de una carga, en orden de hora. `manual` = hubo al menos una intervención. No cuenta como intervención
 * apretar CARGAR (pb_inicio) ni los cambios de «Proceso».
 */
export function intervencionesDeCarga(eventos: EventoIntervencion[], agua: AguaExtraCarga[] = []): { manual: boolean; items: Intervencion[]; texto: string } {
  const items: Intervencion[] = []
  for (const e of [...eventos].sort((a, b) => a.at.localeCompare(b.at))) {
    const d = e.detalle || {}
    if (e.tipo === "suspendida") items.push({ que: "suspension", at: e.at, texto: `Suspendida ${hhmm(e.at)}`, cantidad: null })
    else if (e.tipo === "reanudada") {
      const s = n(d.duracion_s)
      items.push({ que: "suspension", at: e.at, texto: `Reanudada ${hhmm(e.at)}${s != null ? ` (${Math.round(s / 60)} min)` : ""}`, cantidad: null })
    } else if (e.tipo === "pb_parada") {
      // Solo cuando se aprieta (pasa a 1): soltarlo no es otra intervención
      if (String(d.a ?? "").trim() === "1" || String(d.a ?? "").trim().toLowerCase() === "true") items.push({ que: "parar", at: e.at, texto: `PARAR ${hhmm(e.at)}`, cantidad: null })
    } else if (e.tipo === "indumix_corte") items.push({ que: "corte", at: e.at, texto: `Indumix sin responder ${hhmm(e.at)} (corte de luz o de red)`, cantidad: null })
    else if (e.tipo === "indumix_vuelve") {
      const s = n(d.duracion_s)
      items.push({ que: "corte", at: e.at, texto: `Indumix volvió ${hhmm(e.at)}${s != null ? ` tras ${s < 120 ? `${s} s` : `${Math.round(s / 60)} min`}` : ""}`, cantidad: null })
    } else if (e.tipo === "manual") {
      const de = n(d.de), a = n(d.a)
      const dif = de != null && a != null ? a - de : null
      const que = String(d.texto || d.variable || "cambio")
      const momento = d.momento === "suspendida" ? " con la carga suspendida" : d.momento === "libre" ? " fuera de un ciclo" : ""
      items.push({ que: "manual", at: e.at, texto: `${que}${momento} ${hhmm(e.at)}${de != null && a != null ? `: ${nf(de, de % 1 ? 1 : 0)} → ${nf(a, a % 1 ? 1 : 0)}` : ""}`, cantidad: dif })
    }
  }
  for (const x of agua) {
    const l = Number(x.litros) || 0
    if (l > 0) items.push({ que: "agua_extra", at: x.at, texto: `Agua extra ${nf(l)} L ${hhmm(x.at)}${x.despues_de_terminar ? " (después de terminar)" : ""}`, cantidad: l })
  }
  items.sort((a, b) => a.at.localeCompare(b.at))
  return { manual: items.length > 0, items, texto: items.map((i) => i.texto).join(" · ") }
}
