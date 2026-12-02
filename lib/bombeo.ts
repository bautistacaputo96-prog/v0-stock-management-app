/**
 * Bombeo (bomba de arrastre de Rebucret) en la NP y el remito de Zomatik (docs/specs/2026-12-02-bombeo-en-np.md). Sin
 * imports: lo usan el pedido (Programación), el robot de la NP, el ajuste, la edición y el remito.
 *
 * El pedido dice el tipo de bomba (`bomba_tipo`), cuántas bombas de arrastre se cobran (`bomba_unidades`) y cuántos m³
 * van bombeados (`bomba_m3`). Solo va a Zomatik con bomba + "Rebucret la contrata" + arrastre (D3, S1). La pluma se
 * guarda pero no va a la NP (fuera de alcance).
 *
 * Reglas (D4, D5): "los primeros m³ van bombeados" (lo bombeado = mín(m³ bombeados del pedido, m³ despachados)) y las
 * bombas van enteras en el primer remito del pedido.
 */

/** Tope de bombas de arrastre por pedido (un pedido es de un día, S4). 0 vale: la cobra otro pedido de la misma obra. */
export const BOMBA_MAX_UNIDADES = 3

/** Las dos cosas que el bombeo agrega a la NP (y el paso del robot que las agrega). */
export type ClaveServicio = "bombeo_m3" | "bomba_arrastre"
export const CLAVES_SERVICIO: ClaveServicio[] = ["bombeo_m3", "bomba_arrastre"]

export type TipoBomba = "arrastre" | "pluma"

/** Lo que hace falta del pedido (scheduled_dispatches). */
export type PedidoBombeo = {
  metodo_descarga?: string | null
  bomba_la_pone?: string | null
  bomba_tipo?: string | null
  bomba_unidades?: number | string | null
  bomba_m3?: number | string | null
  quantity_m3?: number | string | null
}

/** m³ bombeados y bombas de arrastre (0 = sin ese renglón). */
export type Bombeo = { m3: number; unidades: number }

const r3 = (n: number) => Math.round(Number(n) * 1000) / 1000
const r2 = (n: number) => Math.round(Number(n) * 100) / 100
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null)

/** ¿Lleva bomba de arrastre de Rebucret? (lo único que va a la NP, D3). */
export function llevaBombeo(p: PedidoBombeo | null | undefined): boolean {
  return !!p && p.metodo_descarga === "bomba" && p.bomba_la_pone === "rebucret" && p.bomba_tipo === "arrastre"
}

/**
 * El bombeo del pedido (6.2): null si no es bomba + Rebucret + arrastre. `m3` = mín(m³ bombeados, m³ del pedido) (sin
 * m³ bombeados cargados, los del pedido); `unidades` = las bombas a cobrar (sin dato, 1).
 */
export function bombeoDelPedido(p: PedidoBombeo | null | undefined): Bombeo | null {
  if (!llevaBombeo(p)) return null
  const q = Math.max(0, num(p!.quantity_m3) ?? 0)
  const b = num(p!.bomba_m3)
  const u = num(p!.bomba_unidades)
  return { m3: r3(Math.max(0, Math.min(b === null ? q : b, q))), unidades: r2(Math.max(0, u === null ? 1 : u)) }
}

const suma = (xs: (Partial<Bombeo> | null | undefined)[], k: keyof Bombeo) => xs.reduce((t, x) => t + Math.max(0, Number(x?.[k]) || 0), 0)

/**
 * Cuánto bombeo lleva una NP que se genera (6.2): m³ = mín(m³ de esta NP, m³ bombeados del pedido − lo que ya tienen
 * las otras NP del pedido); bombas = las del pedido − las de las otras NP. 0 = sin ese renglón. Con una sola NP (el
 * caso normal) da los del pedido.
 */
export function bombeoParaNp(o: { pedido: Bombeo | null; m3Np: number; otras?: (Partial<Bombeo> | null)[] }): Bombeo {
  if (!o.pedido) return { m3: 0, unidades: 0 }
  const otras = o.otras || []
  return {
    m3: r3(Math.max(0, Math.min(Math.max(0, Number(o.m3Np) || 0), o.pedido.m3 - suma(otras, "m3")))),
    unidades: r2(Math.max(0, o.pedido.unidades - suma(otras, "unidades"))),
  }
}

/**
 * Lo que tiene que quedar en una NP al editarla o ajustarla (6.2): m³ = máx(lo remitido contra la NP, mín(m³ objetivo
 * de la NP, m³ bombeados del pedido − otras NP)); bombas = máx(lo remitido, las del pedido − otras NP). Antes de
 * despachar da lo mismo que al generar; al finalizar, mín(bombeados, despachado). Si el pedido dejó de llevar bombeo:
 * lo remitido (0 si nada).
 */
export function objetivoBombeo(o: { pedido: Bombeo | null; m3Objetivo: number; otras?: (Partial<Bombeo> | null)[]; remitido?: Partial<Bombeo> | null }): Bombeo {
  const rem = { m3: Math.max(0, Number(o.remitido?.m3) || 0), unidades: Math.max(0, Number(o.remitido?.unidades) || 0) }
  const quiere = bombeoParaNp({ pedido: o.pedido, m3Np: o.m3Objetivo, otras: o.otras })
  return { m3: r3(Math.max(rem.m3, quiere.m3)), unidades: r2(Math.max(rem.unidades, quiere.unidades)) }
}

/**
 * Cuánto bombeo va en un remito (6.2, D4 y D5), sin el tope del pendiente de la NP (eso lo mira el robot): m³ =
 * mín(m³ del remito, m³ bombeados del pedido − lo ya remitido del pedido); bombas = las del pedido − las ya remitidas
 * (van todas en el primer remito). Pedido sin bombeo: 0 y 0.
 */
export function bombeoDelRemito(o: { pedido: Bombeo | null; m3Remito: number; yaRemitido?: Partial<Bombeo> | null }): Bombeo {
  if (!o.pedido) return { m3: 0, unidades: 0 }
  const ya = { m3: Math.max(0, Number(o.yaRemitido?.m3) || 0), unidades: Math.max(0, Number(o.yaRemitido?.unidades) || 0) }
  return {
    m3: r3(Math.max(0, Math.min(Math.max(0, Number(o.m3Remito) || 0), o.pedido.m3 - ya.m3))),
    unidades: r2(Math.max(0, o.pedido.unidades - ya.unidades)),
  }
}

/** ¿Cambia el bombeo? (con la tolerancia de las cantidades de Zomatik). */
export function bombeoDistinto(a: Partial<Bombeo> | null | undefined, b: Partial<Bombeo> | null | undefined, tol = 0.001): boolean {
  return Math.abs((Number(a?.m3) || 0) - (Number(b?.m3) || 0)) > tol || Math.abs((Number(a?.unidades) || 0) - (Number(b?.unidades) || 0)) > tol
}

// ── El formulario del pedido (6.1) ──

/** Un número escrito entero, con coma o punto: "1,5", "1.5", "3" (no "1e1", "-1" ni "1,5abc"). */
const NUMERO = /^\d+(?:[.,]\d+)?$/
function numeroEscrito(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  const t = String(v ?? "").trim()
  return NUMERO.test(t) ? Number(t.replace(",", ".")) : null
}

/** "1,5" → 1.5 (null si está vacío o no se entiende). */
export function numeroBomba(v: unknown): number | null {
  return numeroEscrito(v)
}

export const MSJ_FALTA_TIPO_BOMBA = "Falta el tipo de bomba. Elegí si es de arrastre o pluma."
export const MSJ_BOMBA_UNIDADES = `Las bombas a cobrar van de 0 a ${BOMBA_MAX_UNIDADES} por pedido (1 = un día; 1,5 = arma y desarma en el día).`
export const AYUDA_BOMBA_UNIDADES = "1 por día. 1,5 si arma y desarma en el día. 0 si ya la cobra otro pedido de la misma obra ese día."

/** Las bombas a cobrar: de 0 a 3, hasta 2 decimales, escrito entero. Vacío no vale. null = está bien. */
export function errorBombaUnidades(v: unknown): string | null {
  const t = typeof v === "number" ? String(v) : String(v ?? "").trim()
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(t)) return MSJ_BOMBA_UNIDADES
  const x = Number(t.replace(",", "."))
  return x >= 0 && x <= BOMBA_MAX_UNIDADES ? null : MSJ_BOMBA_UNIDADES
}

/** Los m³ bombeados: mayores a 0 y no más que los m³ del pedido. null = está bien. */
export function errorBombaM3(v: unknown, m3Pedido: number): string | null {
  const x = numeroEscrito(v)
  if (x === null || !(x > 0)) return "Los m³ bombeados tienen que ser un número mayor a 0 (si una parte va por canaleta, poné solo lo bombeado)."
  if (Number(m3Pedido) > 0 && x > Number(m3Pedido) + 0.0005) return `Los m³ bombeados no pueden ser más que los m³ del pedido (${textoNum(m3Pedido)}).`
  return null
}

/**
 * Cuando cambian los m³ del pedido (6.1): si los m³ bombeados eran los del pedido, siguen al cambio; si eran menos,
 * quedan (si quedan por encima, lo frena la validación).
 */
export function m3BombeadosAlCambiar(bombaM3: string, m3Antes: string, m3Nuevo: string): string {
  const b = numeroEscrito(bombaM3)
  const a = numeroEscrito(m3Antes)
  if (!String(bombaM3 ?? "").trim() || (b !== null && a !== null && Math.abs(b - a) < 0.0005)) return m3Nuevo
  return bombaM3
}

/** 1.5 → "1,5" */
export function textoNum(x: number | string | null | undefined): string {
  return (Math.round(Number(x) * 1000) / 1000).toLocaleString("es-AR", { maximumFractionDigits: 3 })
}

/** "1 bomba de arrastre" · "1,5 bombas de arrastre" */
export function textoBombas(u: number): string {
  return `${textoNum(u)} ${Number(u) === 1 ? "bomba" : "bombas"} de arrastre`
}

/** Para Actividad del pedido: "arrastre · 1 bomba · 40 m³", "pluma · 40 m³" o "" (sin bomba de Rebucret con tipo). */
export function textoBombeo(p: PedidoBombeo | null | undefined): string {
  if (!p || p.metodo_descarga !== "bomba" || p.bomba_la_pone !== "rebucret" || !p.bomba_tipo) return ""
  const u = num(p.bomba_unidades)
  const m = num(p.bomba_m3)
  return [p.bomba_tipo, p.bomba_tipo === "arrastre" && u !== null ? `${textoNum(u)} ${u === 1 ? "bomba" : "bombas"}` : null, m !== null ? `${textoNum(m)} m³` : null].filter(Boolean).join(" · ")
}

/** Lo que va a la NP, en una línea: "40 m³ bombeados + 1 bomba de arrastre" (sin bombas: solo los m³). */
export function textoBombeoNp(b: Bombeo): string {
  return [b.m3 > 0 ? `${textoNum(b.m3)} m³ bombeados` : null, b.unidades > 0 ? textoBombas(b.unidades) : null].filter(Boolean).join(" + ")
}

/** Para los avisos del remito: "8 m³ bombeados" / "1 bomba de arrastre". */
export function textoServicio(clave: ClaveServicio, cantidad: number): string {
  return clave === "bombeo_m3" ? `${textoNum(cantidad)} m³ bombeados` : textoBombas(cantidad)
}

/** Unidad corta del renglón ("m³" o "bombas"), para los avisos con cantidades. */
export const unidadServicio = (clave: ClaveServicio) => (clave === "bombeo_m3" ? "m³" : "bombas")

// ── El aviso de la NP sin el bombeo (6.7) ──

export const MSJ_NP_SIN_BOMBEO = "La NP de este pedido no tiene el bombeo: agregalo a mano en Zomatik o avisale a quien hace las NP."

/**
 * ¿Mostrar el aviso de la NP sin bombeo? Con la llave del bombeo de la planta, un pedido que lleva bombeo y NP suyas ya
 * en Zomatik sin ningún renglón de bombeo del sistema (NP con saldo, de antes de prender la llave o que no se pudo
 * editar). Si alguna NP del pedido tiene bombeo (el pedido repartido en dos NP), no avisa: lo controla el remito.
 */
export function npSinBombeo(estado: { bombeo?: boolean; nps?: { estado: string; bombeo_m3?: number | null; bomba_unidades?: number | null }[] } | null | undefined, pedido: PedidoBombeo | null | undefined): boolean {
  const b = bombeoDelPedido(pedido)
  if (!estado?.bombeo || !b || !(b.m3 > 0 || b.unidades > 0)) return false
  const ok = (estado.nps || []).filter((x) => x.estado === "ok")
  return ok.length > 0 && !ok.some((x) => Number(x.bombeo_m3) > 0 || Number(x.bomba_unidades) > 0)
}
