/**
 * Pedido distinto de lo habitual (docs/specs/2026-12-03-aviso-remito-rx.md, sección 14): la misma lógica del aviso del
 * R/X (lib/remito-aviso.ts) para otros datos del pedido.
 *   - Descarga (con bomba / directo) y quién pone la bomba: avisa al elegir (caja ámbar junto al campo) y, al guardar,
 *     pide motivo si sigue distinto (queda en Actividad).
 *   - Obra: aviso suave si el cliente viene pidiendo casi siempre para otra obra (sin motivo).
 *   - Precarga: al elegir la obra (alta), descarga, quién pone la bomba y R/X: lo habitual y, si no hay predominio, el
 *     último pedido de esa obra (solo los campos que nadie tocó).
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

export type CampoPrecarga = keyof DatosPrecarga
/** De dónde salió cada valor precargado: lo habitual (mismo criterio del aviso) o el último pedido de la obra. */
export type OrigenPrecarga = "habitual" | "ultimo"

/**
 * Qué se precarga al elegir la obra (alta). Por campo, solo si nadie lo tocó (`tocados`: botones, NP elegida…):
 *   lo habitual (`habitual`, la misma regla del aviso: así nunca se precarga algo que avisa) y, si no hay predominio, el
 *   último pedido de la obra. Sin nada, el campo queda vacío (también si traía lo precargado de otra obra).
 *   Quién pone la bomba, solo si la descarga queda con bomba.
 *   R/X: con la obra o el cliente marcados «siempre» (`rxMarca`) no se usa el último pedido; lo habitual (D1) solo si
 *   es distinto de la marca. `rxNo`: no tocar el R/X (la NP elegida lo define).
 */
export function precargaPedido(o: {
  ultimo: PedidoHabitual | null
  habitual: Partial<Record<CampoPrecarga, string | null | undefined>>
  actual: DatosPrecarga
  tocados?: Partial<Record<CampoPrecarga, boolean>> | null
  rxMarca?: "R" | "X" | null
  rxNo?: boolean
}): { cambios: Partial<DatosPrecarga>; tomados: Partial<Record<CampoPrecarga, OrigenPrecarga>> } {
  const cambios: Record<string, string> = {}
  const tomados: Partial<Record<CampoPrecarga, OrigenPrecarga>> = {}
  const valido = (k: CampoPrecarga, v: unknown) => (VALIDOS[k].includes(String(v ?? "")) ? String(v) : "")
  const valores: Partial<Record<CampoPrecarga, string>> = {}
  for (const k of Object.keys(VALIDOS) as CampoPrecarga[]) {
    if (o.tocados?.[k]) continue
    if (k === "remito_tipo" && o.rxNo) continue
    const h = valido(k, o.habitual[k])
    let v = ""
    let origen: OrigenPrecarga | null = null
    if (k === "remito_tipo" && o.rxMarca) {
      if (h && h !== o.rxMarca) { v = h; origen = "habitual" }
    } else if (h) { v = h; origen = "habitual" }
    else {
      v = valido(k, o.ultimo?.[k])
      if (v) origen = "ultimo"
    }
    valores[k] = v
    if (origen) tomados[k] = origen
  }
  // Quién pone la bomba: solo con bomba
  const metodo = valores.metodo_descarga ?? o.actual.metodo_descarga
  if (valores.bomba_la_pone !== undefined && metodo !== "bomba") {
    valores.bomba_la_pone = ""
    delete tomados.bomba_la_pone
  }
  for (const [k, v] of Object.entries(valores)) if (v !== o.actual[k as CampoPrecarga]) cambios[k] = v
  return { cambios: cambios as Partial<DatosPrecarga>, tomados }
}

const NOMBRE_CAMPO: Record<CampoPrecarga, string> = { metodo_descarga: "descarga", bomba_la_pone: "bomba", remito_tipo: "R/X" }
const lista = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`)

/** «Propuesto según los últimos pedidos: descarga y R/X. Tomado del último pedido de esta obra (05/11): bomba.» */
export function textoPrecarga(tomados: Partial<Record<CampoPrecarga, OrigenPrecarga>>, llegada: string | null | undefined): string | null {
  const campos = (origen: OrigenPrecarga) => (Object.keys(NOMBRE_CAMPO) as CampoPrecarga[]).filter((k) => tomados[k] === origen).map((k) => NOMBRE_CAMPO[k])
  const habitual = campos("habitual")
  const ultimo = campos("ultimo")
  if (!habitual.length && !ultimo.length) return null
  const t = Date.parse(String(llegada ?? ""))
  // dd/mm en hora argentina (UTC−3 fijo, sin horario de verano); a mano para que no dependa del ICU del navegador
  const ar = Number.isFinite(t) ? new Date(t - 3 * 60 * 60_000) : null
  const dia = ar ? `${String(ar.getUTCDate()).padStart(2, "0")}/${String(ar.getUTCMonth() + 1).padStart(2, "0")}` : null
  return [
    habitual.length ? `Propuesto según los últimos pedidos: ${lista(habitual)}.` : "",
    ultimo.length ? `Tomado del último pedido de esta obra${dia ? ` (${dia})` : ""}: ${lista(ultimo)}.` : "",
  ].filter(Boolean).join(" ")
}
