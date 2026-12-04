/**
 * Pedido distinto de lo habitual (docs/specs/2026-12-03-aviso-remito-rx.md, sección 14): la misma lógica del aviso del
 * R/X (lib/remito-aviso.ts) para otros datos del pedido.
 *   - Descarga (con bomba / directo) y quién pone la bomba: avisa al elegir (caja ámbar junto al campo) y, al guardar,
 *     pide motivo si sigue distinto (queda en Actividad).
 *   - Obra: aviso suave si el cliente viene pidiendo casi siempre para otra obra (sin motivo).
 *   - Precarga: al elegir la obra (alta), descarga, quién pone la bomba y R/X del último pedido de esa obra.
 * Historial: últimos 10 pedidos con el dato cargado (sin cancelados, sin el que se edita, las dos plantas); predomina
 * un valor con al menos 4 pedidos y el 80 %. Obra primero; con menos de 4 en la obra, el cliente; obra con 4 o más sin
 * predominio → no se avisa. Sin base ni red: las consultas las hace la pantalla y, si fallan, no hay aviso.
 */
import { REMITO_AVISO_MINIMO, REMITO_AVISO_PROPORCION, REMITO_AVISO_ULTIMOS } from "@/lib/remito-aviso"

/** Cuántos pedidos se leen de la obra y del cliente (de ahí salen los últimos 10 con cada dato). */
export const HABITUAL_LEER = 50

export type PedidoHabitual = {
  id: string
  status?: string | null
  construction_site_id?: string | null
  metodo_descarga?: string | null
  bomba_la_pone?: string | null
  remito_tipo?: string | null
  scheduled_arrival_time?: string | null
  created_at?: string | null
}
export type CampoHabitual = "metodo_descarga" | "bomba_la_pone" | "construction_site_id"
export type DatoHabitual = "descarga" | "bomba"

export type Habitual = { valor: string; n: number; total: number; fuente: "obra" | "cliente" }
export type AvisoHabitual = { dato: DatoHabitual; texto: string; corto: string; sugerido: string }

const CANCELADOS = ["cancelled", "canceled", "cancelado"]
const fecha = (v: string | null | undefined) => {
  const t = Date.parse(String(v ?? ""))
  return Number.isFinite(t) ? t : -Infinity
}
const vigente = (p: PedidoHabitual | null | undefined, excluirId?: string | null): p is PedidoHabitual =>
  !!p && p.id !== excluirId && !CANCELADOS.includes(String(p.status || "").toLowerCase())
const ordenar = (a: PedidoHabitual, b: PedidoHabitual) => fecha(b.scheduled_arrival_time) - fecha(a.scheduled_arrival_time) || fecha(b.created_at) - fecha(a.created_at)

/** Valor que predomina en los últimos 10 pedidos con ese dato cargado, o null (con cuántos se miraron). */
export function valorPredominante(
  previos: PedidoHabitual[] | null | undefined,
  campo: CampoHabitual,
  excluirId?: string | null,
): { valor: string; n: number; total: number } | { valor: null; total: number } {
  const ultimos = (previos || [])
    .filter((p) => vigente(p, excluirId) && String(p[campo] ?? "").trim() !== "")
    .sort(ordenar)
    .slice(0, REMITO_AVISO_ULTIMOS)
  const total = ultimos.length
  if (total < REMITO_AVISO_MINIMO) return { valor: null, total }
  const cuenta = new Map<string, number>()
  for (const p of ultimos) cuenta.set(String(p[campo]), (cuenta.get(String(p[campo])) || 0) + 1)
  for (const [valor, n] of cuenta) if (n >= REMITO_AVISO_PROPORCION * total - 1e-9) return { valor, n, total }
  return { valor: null, total }
}

/** Lo habitual de un dato: la obra primero; con menos de 4 en la obra, el cliente. Obra mixta → null. */
export function valorHabitual(o: {
  /** null = la consulta falló (esa fuente no cuenta). */
  pedidosObra: PedidoHabitual[] | null | undefined
  pedidosCliente: PedidoHabitual[] | null | undefined
  campo: CampoHabitual
  excluirId?: string | null
}): Habitual | null {
  if (o.pedidosObra) {
    const h = valorPredominante(o.pedidosObra, o.campo, o.excluirId)
    if (h.valor !== null) return { ...h, fuente: "obra" }
    if (h.total >= REMITO_AVISO_MINIMO) return null
  }
  if (o.pedidosCliente) {
    const h = valorPredominante(o.pedidosCliente, o.campo, o.excluirId)
    if (h.valor !== null) return { ...h, fuente: "cliente" }
  }
  return null
}

/** «con bomba» / «directo / canaleta» */
export const textoDescarga = (v: string) => (v === "bomba" ? "con bomba" : v === "directo" ? "directo / canaleta" : v)
/** Lo mismo que dicen los botones del formulario */
export const textoBombaLaPone = (v: string) => (v === "rebucret" ? "Rebucret la contrata" : v === "cliente" ? "La trae el cliente" : v)

/** El aviso de un dato distinto de lo habitual (sin «¿Seguro?»: lo suma la caja). null = igual a lo habitual o sin historial. */
export function avisoHabitual(o: { dato: DatoHabitual; elegido: string | null | undefined; habitual: Habitual | null; clienteNombre?: string | null }): AvisoHabitual | null {
  const h = o.habitual
  if (!h || !o.elegido || o.elegido === h.valor) return null
  const cliente = (o.clienteNombre || "").trim() || "Este cliente"
  const cuantos = `(${h.n} de ${h.total})`
  if (o.dato === "descarga") {
    const quien = h.fuente === "obra" ? "Esta obra" : cliente
    return {
      dato: "descarga",
      texto: `${quien} suele ir ${textoDescarga(h.valor)} ${cuantos}. Elegiste ${textoDescarga(o.elegido)}.`,
      corto: `${h.fuente}: ${h.n} de ${h.total} ${textoDescarga(h.valor)}; se eligió ${textoDescarga(o.elegido)}`,
      sugerido: h.valor,
    }
  }
  const donde = h.fuente === "obra" ? "En esta obra" : `Con ${cliente}`
  return {
    dato: "bomba",
    texto: `${donde}, la bomba suele ser «${textoBombaLaPone(h.valor)}» ${cuantos}. Elegiste «${textoBombaLaPone(o.elegido)}».`,
    corto: `${h.fuente}: ${h.n} de ${h.total} «${textoBombaLaPone(h.valor)}»; se eligió «${textoBombaLaPone(o.elegido)}»`,
    sugerido: h.valor,
  }
}

/** Aviso suave de la obra: el cliente viene pidiendo casi siempre para otra obra. null = sin aviso. */
export function avisoObraHabitual(o: {
  obraElegida: string | null | undefined
  pedidosCliente: PedidoHabitual[] | null | undefined
  excluirId?: string | null
  nombreObra: (id: string) => string | null | undefined
  clienteNombre?: string | null
}): { texto: string; obraId: string } | null {
  if (!o.obraElegida) return null
  const h = valorPredominante(o.pedidosCliente, "construction_site_id", o.excluirId)
  if (h.valor === null || h.valor === o.obraElegida) return null
  const nombre = (o.nombreObra(h.valor) || "").trim() || "otra obra"
  const cliente = (o.clienteNombre || "").trim() || "Este cliente"
  return { texto: `${cliente} viene pidiendo para la obra «${nombre}» (${h.n} de sus últimos ${h.total} pedidos).`, obraId: h.valor }
}

/** El último pedido de la obra (sin cancelados ni el que se edita), o null. */
export function ultimoPedido(previos: PedidoHabitual[] | null | undefined, excluirId?: string | null): PedidoHabitual | null {
  return (previos || []).filter((p) => vigente(p, excluirId)).sort(ordenar)[0] || null
}

export type DatosPrecarga = { metodo_descarga: "" | "bomba" | "directo"; bomba_la_pone: "" | "rebucret" | "cliente"; remito_tipo: "" | "R" | "X" }
const VALIDOS: { [K in keyof DatosPrecarga]: string[] } = { metodo_descarga: ["bomba", "directo"], bomba_la_pone: ["rebucret", "cliente"], remito_tipo: ["R", "X"] }

/**
 * Qué se precarga del último pedido de la obra. Solo los campos vacíos o que todavía tienen lo precargado de la obra
 * anterior (`anterior`; si la nueva obra no lo tiene, se vacía). El R/X no se toca si la obra o el cliente están
 * marcados «siempre R/X» (`rxMarcado`). `tomados`: lo que se puso (para la línea «Tomado del último pedido…»).
 */
export function precargaDelUltimo(o: {
  ultimo: PedidoHabitual | null
  actual: DatosPrecarga
  anterior?: Partial<DatosPrecarga> | null
  rxMarcado?: boolean
}): { cambios: Partial<DatosPrecarga>; tomados: Partial<DatosPrecarga> } {
  const cambios: Partial<DatosPrecarga> = {}
  const tomados: Partial<DatosPrecarga> = {}
  for (const k of Object.keys(VALIDOS) as (keyof DatosPrecarga)[]) {
    if (k === "remito_tipo" && o.rxMarcado) continue
    const actual = o.actual[k]
    const precargado = o.anterior?.[k]
    const libre = actual === "" || (precargado !== undefined && precargado !== "" && actual === precargado)
    if (!libre) continue
    const v = String(o.ultimo?.[k] ?? "")
    const nuevo = (VALIDOS[k].includes(v) ? v : "") as never
    if (nuevo !== actual) (cambios as Record<string, string>)[k] = nuevo
    if (nuevo) (tomados as Record<string, string>)[k] = nuevo
  }
  // Sin bomba, quién la pone no se precarga
  const metodo = cambios.metodo_descarga ?? o.actual.metodo_descarga
  if (metodo !== "bomba" && tomados.bomba_la_pone) {
    delete tomados.bomba_la_pone
    if (cambios.bomba_la_pone) delete cambios.bomba_la_pone
  }
  return { cambios, tomados }
}

/** «Tomado del último pedido de esta obra (05/11): descarga, bomba y R/X.» */
export function textoPrecarga(tomados: Partial<DatosPrecarga>, llegada: string | null | undefined): string | null {
  const nombres = [tomados.metodo_descarga && "descarga", tomados.bomba_la_pone && "bomba", tomados.remito_tipo && "R/X"].filter(Boolean) as string[]
  if (!nombres.length) return null
  const lista = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`
  const t = Date.parse(String(llegada ?? ""))
  // dd/mm en hora argentina (UTC−3 fijo, sin horario de verano); a mano para que no dependa del ICU del navegador
  const ar = Number.isFinite(t) ? new Date(t - 3 * 60 * 60_000) : null
  const dia = ar ? `${String(ar.getUTCDate()).padStart(2, "0")}/${String(ar.getUTCMonth() + 1).padStart(2, "0")}` : null
  return `Tomado del último pedido de esta obra${dia ? ` (${dia})` : ""}: ${lista}.`
}
