/**
 * Zomatik · NP de áridos, fase 2: el remito de cada salida (docs/specs/2026-12-03-np-aridos.md, sección 9) — funciones
 * puras (sin red ni base). Lo usan el robot, el servidor y la pantalla. Sin montos en ningún texto.
 *
 * Verificado el 03/12 en MOVIMIENTOS STOCK: las ventas de áridos son remitos (RM / RM2) que restan directo el stock del
 * artículo en Zomatik, SIN OF ni «Composicion». Un remito por salida, contra la NP de áridos, con las t de cada renglón.
 */
import { numeroZomatik } from "@/lib/zomatik/np"
import { tTxt } from "@/lib/zomatik/np-aridos"

export const ESTADOS_REMITO_ARIDO = ["pendiente", "generando", "ok", "revisar", "error", "a_mano", "no_va"] as const
export type EstadoRemitoArido = (typeof ESTADOS_REMITO_ARIDO)[number]

/** Pasos después de un Grabar (o de buscar uno): un corte ahí nunca se repite a ciegas (se busca por número y marca). */
export const PASOS_REMITO_GRABADO = ["grabar_remito", "verificar_remito", "buscar_remito"]
/** Pasos que frenan ANTES de grabar: «Remitir ahora» los vuelve a intentar. */
export const PASOS_ANTES_DE_GRABAR = ["elegir_numero", "formulario_remito", "continuar_remito", "numero_remito", "comprobantes_np", "inicio"]

/** "Sistema Rebucret - arido 1a2b3c4d - NP 0001-00001195" (ASCII; la misma que arma registrar_salida_arido en la base). */
export function marcaArido(salidaId: string, numeroNp: string): string {
  return `Sistema Rebucret - arido ${String(salidaId).replace(/-/g, "").slice(0, 8)} - ${numeroNp}`
}

/**
 * Observaciones del remito: la marca PRIMERO (si Zomatik recorta, no se pierde), la patente y la NP. Las impresas: la
 * patente (como el remito de planta de los áridos, que hoy se hace a mano con la patente del camión).
 */
export function observacionesArido(marca: string, o: { patente: string | null; cliente: string | null }): { observaciones: string; observacionesimp: string } {
  const pat = (o.patente || "").trim()
  return { observaciones: [marca, pat ? `Patente: ${pat}` : ""].filter(Boolean).join(" - "), observacionesimp: pat ? `Patente ${pat}` : "" }
}

/**
 * El costo de cada renglón de «Continuar» (manage_remitos.php): la columna «Costo» (4.ª celda, la que sigue al
 * artículo), por el id del renglón (`hcantidad<id>`). Es el precio de la NP por unidad, neto. null si no se lee.
 */
export function costosItemsRemito(html: string): Map<string, number | null> {
  const out = new Map<string, number | null>()
  const celda = (s: string) => s.replace(/<input\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim()
  for (const tr of String(html ?? "").replace(/<!--[\s\S]*?-->/g, "").match(/<tr\b(?:(?!<tr\b)[\s\S])*?<\/tr>/gi) ?? []) {
    const id = tr.match(/name\s*=\s*["']?hcantidad(\d+)/i)?.[1]
    if (!id) continue
    const celdas = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => celda(m[1]))
    const i = celdas.findIndex((c) => /^\d{3,}\s+-\s+.+$/.test(c))
    const t = i >= 0 ? celdas[i + 1] : undefined
    out.set(id, t !== undefined && /^-?[\d.,]+$/.test(t) ? numeroZomatik(t) : null)
  }
  return out
}

export type ControlPrecio = "ok" | "distinto" | "sin_control"

/**
 * El precio del remito contra el guardado al traer la NP (9.4 paso 3). El remito sale igual con el de Zomatik; si
 * difiere, 'distinto' y aviso a los gerenciales. Sin precio guardado o sin leer el costo: 'sin_control'.
 */
export function controlPrecio(renglones: { precio_t: number | null; costo: number | null }[]): ControlPrecio {
  if (!renglones.length || renglones.some((r) => r.precio_t === null || r.costo === null)) return "sin_control"
  return renglones.every((r) => Math.abs(Number(r.precio_t) - Number(r.costo)) <= 0.01) ? "ok" : "distinto"
}

export const MSJ_REMITO_ARIDOS = {
  sin_pendiente: (articulo: string) => `La NP ya no tiene pendiente de ${articulo} en Zomatik: ampliá la NP (o hacé una adicional) y tocá «Remitir ahora». No se grabó nada.`,
  renglon_doble: (articulo: string) => `Los pendientes de la NP traen ${articulo} más de una vez: remití a mano en Zomatik. No se grabó nada.`,
  supera: (articulo: string, pendiente: number | null, t: number) =>
    `La salida supera lo pendiente de la NP (${articulo}: quedan ${pendiente === null ? "?" : tTxt(pendiente)} t y salieron ${tTxt(t)} t): ampliá la NP en Zomatik y tocá «Remitir ahora». No se grabó nada.`,
  sin_stock: (articulo: string, stock: number | null) => `No hay stock de ${articulo} en el depósito de Zomatik (${stock === null ? "?" : tTxt(stock)} t). Se reintenta.`,
  sin_stock_tope: (base: string, n: number) => `${base} Después de ${n} intentos (1 hora) sigue sin stock en Zomatik: revisá el depósito y tocá «Remitir ahora».`,
  sin_pendientes_np: "Zomatik no trajo los pendientes de la NP (¿está sin autorizar o ya remitida?): revisala y tocá «Remitir ahora». No se grabó nada.",
  sin_entrega: (falta: string) => `Falta ${falta} de entrega para el remito (la NP no lo trae y el cliente no lo tiene en Zomatik): completalo en el cliente de Zomatik y tocá «Remitir ahora», o remitilo a mano. No se grabó nada.`,
  a_mano: (numeros: string[]) => `La NP tiene remitos que no hizo el sistema (${numeros.join(", ")}): el robot no remite esta salida. Si no está remitida, remitila a mano en Zomatik.`,
  ok_sin_guardar: (numero: string) => `Se hizo el remito ${numero} en Zomatik, pero la salida cambió mientras tanto (¿la anularon?): revisala y, si hace falta, anulá el remito en Zomatik.`,
  /** El remito pudo quedar en Zomatik (se cortó o falló al grabar): solo un gerencial, después de revisar Zomatik. */
  confirmar_sin_remito: (numero: string) => `Ya revisé en Zomatik: el remito ${numero} no existe.`,
  precio_distinto: (articulos: string[]) => `El precio de ${articulos.join(", ")} en Zomatik no es el que tenía la NP al traerla: el remito salió igual; revisá la NP en Zomatik.`,
  /** Estado del remito, para la lista de salidas (sin montos). */
  estado: (e: { remito_estado?: string | null; remito_numero?: string | null; mensaje?: string | null }): string | null => {
    switch (e.remito_estado) {
      case "ok": return `Remito ${e.remito_numero || ""}`.trim()
      case "pendiente": return "Remito pendiente"
      case "generando": return "Remitiendo…"
      // Sin número: el robot vio un remito ajeno en la NP y no sabe si es de esta salida (no "Remitida": puede faltar)
      case "a_mano": return e.remito_numero ? `Remitida a mano en Zomatik (${e.remito_numero})` : `Revisar: ${e.mensaje || "la NP tiene remitos que no hizo el sistema"}`
      case "revisar":
      case "error": return `Revisar: ${e.mensaje || "el remito no salió"}`
      default: return null
    }
  },
} as const

/** ¿La salida pudo quedar remitida en Zomatik (un Grabar cortado o rechazado con el número guardado)? Así no se anula ni
 *  se reintenta sola: un gerencial confirma que el remito no existe (y la anula) o que está hecho a mano (con el número). */
export function remitoEnDuda(s: { remito_estado?: string | null; remito_numero?: string | null; paso?: string | null; anulada_at?: string | null }): boolean {
  return !s.anulada_at && !!s.remito_numero && ["error", "revisar"].includes(String(s.remito_estado)) && PASOS_REMITO_GRABADO.includes(s.paso || "")
}

/** ¿Un gerencial puede cargar «Ya está remitido a mano» (con el número)? Además del remito en duda: la salida que el robot
 *  dejó 'a_mano' sin número (remito ajeno en la NP) y la que quedó 'revisar' / 'error' pidiendo remitirla a mano. Sin esto,
 *  el remito ajeno nunca pasaba a "conocido" y cada salida siguiente de la NP quedaba 'a_mano' (auditoría 10/12). */
export function puedeConfirmarAMano(s: { remito_estado?: string | null; remito_numero?: string | null; paso?: string | null; anulada_at?: string | null }): boolean {
  if (s.anulada_at) return false
  if (remitoEnDuda(s)) return true
  return (s.remito_estado === "a_mano" && !s.remito_numero) || s.remito_estado === "revisar" || s.remito_estado === "error"
}

/** "RM2 0099-00002761" / "0099-2761" → "RM2 0099-00002761" (el prefijo, del punto de venta si no vino). null si no se entiende. */
export function numeroRemitoTipeado(s: unknown): string | null {
  const t = String(s ?? "").trim().toUpperCase().replace(/\s+/g, " ")
  const m = t.match(/^(RM2?\s+)?(\d{1,4})\s*-\s*(\d{1,8})$/)
  if (!m) return null
  const punto = m[2].padStart(4, "0")
  const pref = m[1] ? m[1].trim() : punto === "0099" ? "RM2" : punto === "0001" ? "RM" : null
  if (!pref || (pref === "RM2" && punto !== "0099") || (pref === "RM" && punto !== "0001")) return null
  return `${pref} ${punto}-${m[3].padStart(8, "0")}`
}
