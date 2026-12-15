/**
 * Bombeo (bomba de Rebucret, de arrastre o pluma) en la NP de Zomatik (docs/specs/2026-12-02-bombeo-en-np.md, sin su
 * 6.6, y 2026-12-09-np-sp-bombeo.md). Sin imports: lo usan el pedido (Programación), la NP sin programar, el robot de la
 * NP, el ajuste y la edición. El remito de Z1 no lleva el bombeo (sus renglones van en 0): lo remite «Remitir bombeo»,
 * en un remito aparte (D4 de 2026-12-08-remitir-bombeo).
 *
 * El pedido dice el tipo de bomba (`bomba_tipo`), cuántas bombas se cobran (`bomba_unidades`, del tipo del pedido) y
 * cuántos m³ van bombeados (`bomba_m3`). Solo va a Zomatik con bomba + "Rebucret la contrata" + tipo (D3, S1): m³
 * BOMBEADOS + BOMBA DE ARRASTRE, o m³ BOMBEADOS + BOMBA PLUMA (nunca las dos, D3 de 2026-12-09).
 *
 * Regla (D4): "los primeros m³ van bombeados" (lo bombeado = mín(m³ bombeados del pedido, m³ despachados)).
 */

/** Tope de bombas por pedido (un pedido es de un día, S4). 0 vale: la cobra otro pedido de la misma obra. */
export const BOMBA_MAX_UNIDADES = 3
/** Tope de bombas en una NP sin programar (puede ser de varios días, D9 de 2026-12-09). */
export const BOMBA_MAX_UNIDADES_NP = 10

/** Las tres cosas que el bombeo agrega a la NP (y el paso del robot que las agrega). */
export type ClaveServicio = "bombeo_m3" | "bomba_arrastre" | "bomba_pluma"
export const CLAVES_SERVICIO: ClaveServicio[] = ["bombeo_m3", "bomba_arrastre", "bomba_pluma"]

export type TipoBomba = "arrastre" | "pluma"

/** Lo que hace falta del pedido (scheduled_dispatches) o de la NP sin programar. */
export type PedidoBombeo = {
  metodo_descarga?: string | null
  bomba_la_pone?: string | null
  bomba_tipo?: string | null
  bomba_unidades?: number | string | null
  bomba_m3?: number | string | null
  quantity_m3?: number | string | null
}

/** m³ bombeados, bombas de arrastre (`unidades`, como la columna `bomba_unidades`) y bombas pluma (0 = sin ese renglón). */
export type Bombeo = { m3: number; unidades: number; pluma: number }

const r3 = (n: number) => Math.round(Number(n) * 1000) / 1000
const r2 = (n: number) => Math.round(Number(n) * 100) / 100
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const esTipo = (t: unknown): t is TipoBomba => t === "arrastre" || t === "pluma"

/** ¿Lleva bomba de Rebucret con tipo (arrastre o pluma)? (lo único que va a la NP, D3). */
export function llevaBombeo(p: PedidoBombeo | null | undefined): boolean {
  return !!p && p.metodo_descarga === "bomba" && p.bomba_la_pone === "rebucret" && esTipo(p.bomba_tipo)
}

/**
 * El bombeo del pedido (6.2): null si no es bomba + Rebucret + tipo. `m3` = mín(m³ bombeados, m³ del pedido) (sin m³
 * bombeados cargados, los del pedido); las bombas a cobrar (sin dato, 1) van en `unidades` (arrastre) o `pluma`.
 */
export function bombeoDelPedido(p: PedidoBombeo | null | undefined): Bombeo | null {
  if (!llevaBombeo(p)) return null
  const q = Math.max(0, num(p!.quantity_m3) ?? 0)
  const b = num(p!.bomba_m3)
  const u = num(p!.bomba_unidades)
  const m3 = r3(Math.max(0, Math.min(b === null ? q : b, q)))
  const bombas = r2(Math.max(0, u === null ? 1 : u))
  return p!.bomba_tipo === "pluma" ? { m3, unidades: 0, pluma: bombas } : { m3, unidades: bombas, pluma: 0 }
}

const suma = (xs: (Partial<Bombeo> | null | undefined)[], k: keyof Bombeo) => xs.reduce((t, x) => t + Math.max(0, Number(x?.[k]) || 0), 0)

/**
 * Cuánto bombeo lleva una NP que se genera (6.2): m³ = mín(m³ de esta NP, m³ bombeados del pedido − lo que ya tienen
 * las otras NP del pedido); bombas (de cada tipo) = las del pedido − las de las otras NP. 0 = sin ese renglón. Con una
 * sola NP (el caso normal) da los del pedido.
 */
export function bombeoParaNp(o: { pedido: Bombeo | null; m3Np: number; otras?: (Partial<Bombeo> | null)[] }): Bombeo {
  if (!o.pedido) return { m3: 0, unidades: 0, pluma: 0 }
  const otras = o.otras || []
  return {
    m3: r3(Math.max(0, Math.min(Math.max(0, Number(o.m3Np) || 0), o.pedido.m3 - suma(otras, "m3")))),
    unidades: r2(Math.max(0, o.pedido.unidades - suma(otras, "unidades"))),
    pluma: r2(Math.max(0, (Number(o.pedido.pluma) || 0) - suma(otras, "pluma"))),
  }
}

/**
 * Lo que tiene que quedar en una NP al editarla o ajustarla (6.2): m³ = máx(lo remitido contra la NP, mín(m³ objetivo
 * de la NP, m³ bombeados del pedido − otras NP)); bombas (de cada tipo) = máx(lo remitido, las del pedido − otras NP).
 * Antes de despachar da lo mismo que al generar; al finalizar, mín(bombeados, despachado). Si el pedido dejó de llevar
 * bombeo: lo remitido (0 si nada).
 */
export function objetivoBombeo(o: { pedido: Bombeo | null; m3Objetivo: number; otras?: (Partial<Bombeo> | null)[]; remitido?: Partial<Bombeo> | null }): Bombeo {
  const rem = { m3: Math.max(0, Number(o.remitido?.m3) || 0), unidades: Math.max(0, Number(o.remitido?.unidades) || 0), pluma: Math.max(0, Number(o.remitido?.pluma) || 0) }
  const quiere = bombeoParaNp({ pedido: o.pedido, m3Np: o.m3Objetivo, otras: o.otras })
  return { m3: r3(Math.max(rem.m3, quiere.m3)), unidades: r2(Math.max(rem.unidades, quiere.unidades)), pluma: r2(Math.max(rem.pluma, quiere.pluma)) }
}

/**
 * Lo que va a la NP ADICIONAL de un pedido que usa una NP que ya existe (con saldo o sin programar), para la línea «Va
 * a la NP» del pedido: el pedido toma mín(libre, m³ del pedido) de esa NP y el resto va a una NP nueva. null si no hay
 * NP adicional (el pedido solo usa la NP que ya existe: a esa no se le agrega el bombeo). `deLaNp`: el bombeo propio de
 * una NP sin programar (D8 de 2026-12-09: cuenta como «otra NP», hasta lo que el pedido toma de ella).
 */
export function bombeoAdicional(o: { pedido: Bombeo | null; m3Pedido: number; libre: number; deLaNp?: Bombeo | null }): Bombeo | null {
  if (!o.pedido) return null
  const tomado = Math.max(0, Math.min(Number(o.libre) || 0, Number(o.m3Pedido) || 0))
  const resto = r3((Number(o.m3Pedido) || 0) - tomado)
  if (!(resto > 0.001)) return null
  const otras = o.deLaNp ? [{ m3: Math.min(tomado, o.deLaNp.m3), unidades: o.deLaNp.unidades, pluma: o.deLaNp.pluma }] : []
  return bombeoParaNp({ pedido: o.pedido, m3Np: resto, otras })
}

/**
 * Precios NETOS puestos a mano por renglón en la NP (spec 2026-12-09-np-sp-precio-items): por m³ bombeado, por bomba
 * (la del tipo del pedido) y por kg de fibra. null o ausente = el de la lista.
 * `bomba_tipo` (pedido de Programación, D2 de 2026-12-11-pedido-precio-items): para qué bomba es el precio de `bomba`.
 * El pedido puede cambiar de arrastre a pluma: entonces ese precio no se aplica (sale la lista).
 */
export type PreciosItems = { bombeo_m3?: number | null; bomba?: number | null; bomba_tipo?: TipoBomba | null; fibra_kg?: number | null }

const precioOk = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0

/**
 * Los renglones extra de la NP con su precio puesto a mano (D2 de 2026-12-09-np-sp-precio-items): m³ BOMBEADOS →
 * `bombeo_m3`; BOMBA DE ARRASTRE y BOMBA PLUMA → `bomba`; la fibra → `fibra_kg`. Sin precio puesto, el renglón queda
 * como venía (sin `precioManual`: sale con la lista). Con `bomba_tipo` (el pedido, D2 de 2026-12-11), `bomba` vale solo
 * para la bomba de ese tipo; sin él (la NP sin programar), para la que haya.
 */
export function conPreciosManuales<S extends { clave: ClaveServicio }, F extends object>(
  servicios: S[] | null | undefined, fibra: F | null | undefined, items: PreciosItems | null | undefined,
): { servicios: (S & { precioManual?: number })[] | null; fibra: (F & { precioManual?: number }) | null } {
  const tipo = items?.bomba_tipo
  const bombaDe = (clave: ClaveServicio) => (!tipo || clave === (tipo === "pluma" ? "bomba_pluma" : "bomba_arrastre") ? items?.bomba : null)
  const de = (clave: ClaveServicio) => (clave === "bombeo_m3" ? items?.bombeo_m3 : bombaDe(clave))
  return {
    servicios: servicios ? servicios.map((s) => (precioOk(de(s.clave)) ? { ...s, precioManual: de(s.clave) as number } : s)) : null,
    fibra: fibra ? (precioOk(items?.fibra_kg) ? { ...fibra, precioManual: items!.fibra_kg as number } : fibra) : null,
  }
}

/** ¿Cambia el bombeo? (con la tolerancia de las cantidades de Zomatik). */
export function bombeoDistinto(a: Partial<Bombeo> | null | undefined, b: Partial<Bombeo> | null | undefined, tol = 0.001): boolean {
  return (["m3", "unidades", "pluma"] as const).some((k) => Math.abs((Number(a?.[k]) || 0) - (Number(b?.[k]) || 0)) > tol)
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
/** El tope de bombas en la NP sin programar (D9 de 2026-12-09). */
export const msjBombaUnidadesNp = (max: number = BOMBA_MAX_UNIDADES_NP) => `Las bombas a cobrar van de 0 a ${max} en la NP (1 por día; 1,5 si arma y desarma).`
export const AYUDA_BOMBA_UNIDADES = "1 por día. 1,5 si arma y desarma en el día. 0 si ya la cobra otro pedido de la misma obra ese día."

/** Las columnas del bombeo en `scheduled_dispatches` (no existen hasta aplicar la migración 202612021200). */
export const COLUMNAS_BOMBEO_PEDIDO = ["bomba_tipo", "bomba_unidades", "bomba_m3"] as const

/**
 * ¿El error de guardar el pedido es porque la base todavía no tiene las columnas del bombeo? (42703 "column does not
 * exist" o PGRST204 "Could not find the '…' column" de PostgREST, nombrando alguna de las tres). Entonces se vuelve a
 * guardar sin ellas: el pedido nunca deja de guardarse por el bombeo.
 */
export function faltanColumnasBombeo(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null
  if (!x || (x.code !== "42703" && x.code !== "PGRST204")) return false
  return /bomba_(tipo|unidades|m3)/.test(String(x.message || ""))
}

/** La fila del pedido sin las columnas del bombeo (para volver a guardar sin la migración). */
export function sinColumnasBombeo<T extends Record<string, unknown>>(fila: T): T {
  const out = { ...fila }
  for (const k of COLUMNAS_BOMBEO_PEDIDO) delete (out as Record<string, unknown>)[k]
  return out
}

/**
 * Los m³ bombeados que se guardan en el pedido. Iguales a los m³ del pedido = null ("todos": así siguen al pedido si
 * Despacho o el plantista le cambian los m³). Más que el pedido: si ya estaban guardados así (un pedido viejo al que le
 * bajaron los m³), no frena: quedan todos los del pedido, con un aviso; si los escribió la persona, error.
 */
export function revisarBombaM3(texto: unknown, m3Pedido: number, guardado?: number | string | null): { error: string } | { valor: number | null; aviso: string | null } {
  const x = numeroEscrito(texto)
  const m3 = Number(m3Pedido) || 0
  if (x === null || !(x > 0)) return { error: errorBombaM3(texto, m3)! }
  if (m3 > 0 && x > m3 + 0.0005) {
    const g = guardado === null || guardado === undefined || guardado === "" ? null : Number(guardado)
    if (g !== null && Math.abs(g - x) < 0.0005) return { valor: null, aviso: `Los m³ bombeados guardados (${textoNum(x)}) eran más que los m³ del pedido (${textoNum(m3)}): quedan todos los m³ del pedido.` }
    return { error: errorBombaM3(texto, m3)! }
  }
  if (m3 > 0 && x >= m3 - 0.0005) return { valor: null, aviso: null }
  return { valor: r3(x), aviso: null }
}

/** Lo del formulario del pedido que hace falta para el bombeo (los números, como texto). */
export type FormBombeo = { metodo_descarga: string; bomba_la_pone: string; bomba_tipo: string; bomba_unidades: string; bomba_m3: string }

/**
 * Qué se guarda del bombeo al guardar el pedido en Programación (6.1):
 *   - `hayColumnas` false (la base no tiene la migración): nada, y no se pide el tipo (el pedido se guarda como siempre);
 *   - con bomba + "Rebucret la contrata": el tipo es obligatorio; las bombas (0 a 3, de arrastre o pluma); los m³ bombeados con
 *     `revisarBombaM3` (null = todos los del pedido);
 *   - con descarga directa o "La trae el cliente": las tres en null.
 * `datos`: solo las columnas que cambiaron contra `antes` (el pedido guardado; en el alta, las que tienen valor).
 * `valores`: las tres como quedan (para Actividad).
 */
export function bombeoParaGuardar(f: FormBombeo, m3Pedido: number, antes: Record<string, unknown> | null, hayColumnas: boolean):
  { error: string } | { datos: Record<string, unknown>; valores: { bomba_tipo: string | null; bomba_unidades: number | null; bomba_m3: number | null }; aviso: string | null } {
  const nada = { bomba_tipo: null, bomba_unidades: null, bomba_m3: null }
  if (!hayColumnas) return { datos: {}, valores: nada, aviso: null }
  let valores: { bomba_tipo: string | null; bomba_unidades: number | null; bomba_m3: number | null } = nada
  let aviso: string | null = null
  if (f.metodo_descarga === "bomba" && f.bomba_la_pone === "rebucret") {
    if (f.bomba_tipo !== "arrastre" && f.bomba_tipo !== "pluma") return { error: MSJ_FALTA_TIPO_BOMBA }
    // Las bombas a cobrar, con los dos tipos (2026-12-09, 6.1)
    const eu = errorBombaUnidades(f.bomba_unidades)
    if (eu) return { error: eu }
    const m = revisarBombaM3(f.bomba_m3, m3Pedido, (antes?.bomba_m3 as number | string | null | undefined) ?? null)
    if ("error" in m) return m
    aviso = m.aviso
    valores = { bomba_tipo: f.bomba_tipo, bomba_unidades: numeroEscrito(f.bomba_unidades), bomba_m3: m.valor }
  }
  const mismo = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || (a !== null && a !== undefined && b !== null && typeof b === "number" && Math.abs(Number(a) - b) < 0.0005)
  const datos = Object.fromEntries(Object.entries(valores).filter(([k, v]) => (antes ? !mismo(antes[k], v) : v !== null)))
  return { datos, valores, aviso }
}

/**
 * Las bombas a cobrar: de 0 a `max` (3 por pedido; 10 en una NP sin programar, D9), hasta 2 decimales, escrito entero.
 * Vacío no vale. null = está bien.
 */
export function errorBombaUnidades(v: unknown, max: number = BOMBA_MAX_UNIDADES): string | null {
  const msj = max === BOMBA_MAX_UNIDADES ? MSJ_BOMBA_UNIDADES : msjBombaUnidadesNp(max)
  const t = typeof v === "number" ? String(v) : String(v ?? "").trim()
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(t)) return msj
  const x = Number(t.replace(",", "."))
  return x >= 0 && x <= max ? null : msj
}

/** Los m³ bombeados: mayores a 0 y no más que los m³ del pedido (o «de la NP»). null = está bien. */
export function errorBombaM3(v: unknown, m3Pedido: number, de: string = "del pedido"): string | null {
  const x = numeroEscrito(v)
  if (x === null || !(x > 0)) return "Los m³ bombeados tienen que ser un número mayor a 0 (si una parte va por canaleta, poné solo lo bombeado)."
  if (Number(m3Pedido) > 0 && x > Number(m3Pedido) + 0.0005) return `Los m³ bombeados no pueden ser más que los m³ ${de} (${textoNum(m3Pedido)}).`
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

/** "1 bomba de arrastre" · "1,5 bombas de arrastre" · "1 bomba pluma" · "2 bombas pluma" */
export function textoBombas(u: number, tipo: TipoBomba = "arrastre"): string {
  return `${textoNum(u)} ${Number(u) === 1 ? "bomba" : "bombas"} ${tipo === "pluma" ? "pluma" : "de arrastre"}`
}

/** Para Actividad del pedido: "arrastre · 1 bomba · 40 m³", "pluma · 1 bomba · 40 m³" o "" (sin bomba de Rebucret con tipo). */
export function textoBombeo(p: PedidoBombeo | null | undefined): string {
  if (!p || p.metodo_descarga !== "bomba" || p.bomba_la_pone !== "rebucret" || !p.bomba_tipo) return ""
  const u = num(p.bomba_unidades)
  const m = num(p.bomba_m3) ?? num(p.quantity_m3) // null = todos los m³ del pedido
  return [p.bomba_tipo, u !== null ? `${textoNum(u)} ${u === 1 ? "bomba" : "bombas"}` : null, m !== null ? `${textoNum(m)} m³` : null].filter(Boolean).join(" · ")
}

/** Lo que va a la NP, en una línea: "40 m³ bombeados + 1 bomba de arrastre" / "+ 1 bomba pluma" (sin bombas: solo los m³). */
export function textoBombeoNp(b: Partial<Bombeo>): string {
  return [
    Number(b.m3) > 0 ? `${textoNum(b.m3)} m³ bombeados` : null,
    Number(b.unidades) > 0 ? textoBombas(Number(b.unidades)) : null,
    Number(b.pluma) > 0 ? textoBombas(Number(b.pluma), "pluma") : null,
  ].filter(Boolean).join(" + ")
}

/** Unidad corta del renglón ("m³" o "bombas"), para los avisos con cantidades. */
export const unidadServicio = (clave: ClaveServicio) => (clave === "bombeo_m3" ? "m³" : "bombas")

// ── El aviso de la NP sin el bombeo (6.7) ──

export const MSJ_NP_SIN_BOMBEO = "La NP de este pedido no tiene el bombeo: agregalo a mano en Zomatik o avisale a quien hace las NP."

// ── Agregar el bombeo a la NP que salió sin él (docs/specs/2026-12-15-np-agregar-bombeo.md) ──

/** Un renglón de bombeo que se agrega a la NP: el artículo (código de sistema), cuánto y el precio puesto a mano (neto). */
export type AgregarBombeo = { clave: ClaveServicio; cantidad: number; precio: number; codigoSistema: number }

/** Lo que lee el servidor para saber si a la NP se le agrega el bombeo (sección 4). */
export type EntradaAgregable = {
  /** Las llaves de la planta: la NP, la edición (`editar_activo`), el bombeo y si tiene el artículo de la pluma. */
  llaves: { np: boolean; editar: boolean; bombeo: boolean; pluma: boolean }
  pedido: (PedidoBombeo & { id: string; status?: string | null }) | null
  /** Al finalizar (D7): no mira si el pedido terminó (es para saber si había algo para agregar y avisar). */
  alFinalizar?: boolean
  np: {
    scheduled_dispatch_id: string | null; tipo: string
    /** Con la marca del sistema (ni traída ni sin programar) y `editableDe` (en Zomatik, sin factura conocida, sin decisión de saldo, sin otro pedido activo). */
    editable: boolean
    bombeo_m3?: number | string | null; bomba_unidades?: number | string | null; bomba_pluma_unidades?: number | string | null
    bombeo_aviso_at?: string | null
  }
  /** Los m³ que tiene que quedar la NP (los de la NP, o el objetivo de la edición). */
  m3Objetivo: number
  /** Cuántas NP vigentes usa o tiene el pedido además de esta (D3: tiene que ser 0). */
  otras: number
  /** Los precios puestos a mano en el pedido (null = ninguno). */
  precios: PreciosItems | null
  /** El código visible y el de sistema (de la copia de artículos) de cada artículo del bombeo de la planta. */
  articulos: Partial<Record<ClaveServicio, { codigo: number; codigoSistema: number | null } | null>>
}

export type Agregable =
  | { estado: "no"; motivo: string }
  | { estado: "falta_precio"; claves: ClaveServicio[] }
  | { estado: "falta_articulo"; codigo: number }
  | { estado: "listo"; objetivo: Bombeo; agregar: AgregarBombeo[] }

const positivo = (v: unknown) => Number(v) > 0

/**
 * ¿A esta NP se le agrega el bombeo del pedido? (sección 4, sin imports): llaves; el pedido lleva bombeo y sigue vivo;
 * la NP es propia, nueva, del sistema y editable; es la única del pedido (D3); sin aviso anterior (D6); y por cada
 * renglón que el sistema no puso (su columna null) y el pedido pide (> 0): el precio a mano (D4) y el código de sistema.
 * Cantidades: `objetivoBombeo` con los m³ objetivo de la NP y sin otras NP.
 */
export function bombeoAgregable(e: EntradaAgregable): Agregable {
  const no = (motivo: string): Agregable => ({ estado: "no", motivo })
  if (!e.llaves.np || !e.llaves.editar || !e.llaves.bombeo) return no("llaves")
  const ped = e.pedido
  if (!ped || !llevaBombeo(ped)) return no("sin bombeo")
  const pluma = ped.bomba_tipo === "pluma"
  if (pluma && !e.llaves.pluma) return no("sin pluma")
  if (!e.alFinalizar && (ped.status === "cancelled" || ped.status === "completed")) return no("pedido cerrado")
  if (e.np.scheduled_dispatch_id !== ped.id || e.np.tipo !== "nueva" || !e.np.editable) return no("NP no editable")
  if (e.otras > 0) return no("otras NP")
  if (e.np.bombeo_aviso_at) return no("ya avisado")
  const objetivo = objetivoBombeo({ pedido: bombeoDelPedido(ped), m3Objetivo: e.m3Objetivo, otras: [] })
  const columna: Record<ClaveServicio, unknown> = { bombeo_m3: e.np.bombeo_m3, bomba_arrastre: e.np.bomba_unidades, bomba_pluma: e.np.bomba_pluma_unidades }
  const cuanto: Record<ClaveServicio, number> = { bombeo_m3: objetivo.m3, bomba_arrastre: objetivo.unidades, bomba_pluma: objetivo.pluma }
  // Solo los renglones que el sistema no puso y el pedido pide (un renglón con 0 no se agrega)
  const claves = CLAVES_SERVICIO.filter((k) => cuanto[k] > 0 && !positivo(columna[k]))
  if (!claves.length) return no("nada para agregar")
  const precioDe = (k: ClaveServicio) => (k === "bombeo_m3" ? e.precios?.bombeo_m3 : e.precios?.bomba_tipo === ped.bomba_tipo ? e.precios?.bomba : null)
  const sinPrecio = claves.filter((k) => !precioOk(precioDe(k)))
  if (sinPrecio.length) return { estado: "falta_precio", claves: sinPrecio }
  for (const k of claves) {
    const a = e.articulos[k]
    if (!a || !a.codigoSistema) return { estado: "falta_articulo", codigo: a?.codigo ?? 0 }
  }
  return { estado: "listo", objetivo, agregar: claves.map((k) => ({ clave: k, cantidad: cuanto[k], precio: precioDe(k) as number, codigoSistema: e.articulos[k]!.codigoSistema as number })) }
}

/** Lo que ve Programación de la NP a la que se le agrega el bombeo (sin montos). null = no se agrega (el aviso de hoy). */
export type EstadoAgregar = "listo" | "falta_precio" | "falta_articulo" | "en_curso"

export const msjFaltaArticuloCopia = (codigo: number | string | null | undefined) => `Falta ${codigo || "el artículo"} en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos.`
export const MSJ_AGREGAR_SIN_PERMISO = "La NP no tiene el bombeo. Se agrega solo cuando alguien con permiso de precios ponga el precio."
export const MSJ_AGREGAR_EN_MINUTOS = "Se agrega a la NP en unos minutos."
export const MSJ_AGREGAR_PONE_PRECIO = "Poné el precio: no está en la lista."
export const CHIP_AGREGANDO_BOMBEO = "NP: agregando bombeo"
export const tituloAgregarBombeo = (numero: string | null | undefined) => `Bombeo para agregar a la ${numero || "NP"} (sin IVA)`
/** D7: el pedido terminó con la edición de agregar pendiente. */
export const MSJ_AGREGAR_FINALIZO = "El pedido terminó antes de agregar el bombeo a la NP: cargalo a mano en Zomatik y remitilo con «Remitir bombeo»."
export const MSJ_AGREGAR_FACTURA = "La NP tiene factura: el bombeo no se pudo agregar. Cargalo a mano en Zomatik."
export const msjAgregarRechazo = (texto: string | null | undefined) => `Zomatik no dejó agregar el bombeo: ${String(texto || "sin motivo").replace(/\.$/, "")}.`
export const MSJ_AGREGAR_PRECIO_CAMBIO = "El precio del bombeo cambió mientras se agregaba: revisalo en Zomatik."
/** Lo que dice el robot de un renglón que no agregó (sin montos). */
export const msjYaCargadoAMano = (np: string | null | undefined, articulo: string) => `La ${np || "NP"} ya tiene ${articulo} cargado a mano: el sistema no lo agregó ni lo tocó.`
export const msjNoSePudoAgregar = (np: string | null | undefined, articulo: string) => `No se pudo agregar ${articulo} a la ${np || "NP"}: cargalo a mano en Zomatik.`
export const msjAgregadoDistinto = (np: string | null | undefined, articulo: string) => `Zomatik dejó ${articulo} de la ${np || "NP"} con otra cantidad o precio: revisala.`

/**
 * ¿Mostrar el aviso de la NP sin bombeo? Con la llave del bombeo de la planta, un pedido que lleva bombeo y NP suyas ya
 * en Zomatik sin ningún renglón de bombeo del sistema (NP con saldo, de antes de prender la llave o que no se pudo
 * editar). Si alguna NP del pedido tiene bombeo (el pedido repartido en dos NP), no avisa. Las NP
 * traídas de Zomatik no cuentan (sus renglones no se conocen).
 */
export function npSinBombeo(estado: { bombeo?: boolean; nps?: { estado: string; traida?: boolean; bombeo_m3?: number | null; bomba_unidades?: number | null; bomba_pluma_unidades?: number | null }[] } | null | undefined, pedido: PedidoBombeo | null | undefined): boolean {
  const b = bombeoDelPedido(pedido)
  if (!estado?.bombeo || !b || !(b.m3 > 0 || b.unidades > 0 || b.pluma > 0)) return false
  // Una NP traída de Zomatik puede tener el bombeo que cargó el vendedor (el sistema no lo sabe): no se avisa por ella;
  // si le falta, se ve al remitir el bombeo
  const ok = (estado.nps || []).filter((x) => x.estado === "ok" && !x.traida)
  return ok.length > 0 && !ok.some((x) => Number(x.bombeo_m3) > 0 || Number(x.bomba_unidades) > 0 || Number(x.bomba_pluma_unidades) > 0)
}
