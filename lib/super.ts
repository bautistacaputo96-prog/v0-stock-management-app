/**
 * Superfluidificante ("super"): constantes y cuentas puras, para las dos fases de la spec
 * docs/specs/2026-12-28-consumo-aditivos.md. Sin imports: lo usan los informes de consumo, el Historial y (fase 2) el
 * pedido y la Entrega.
 *
 * Decisiones de Bautista (28/12/2026):
 *   - El super es el Sikament 33S. "Superfluidificante (obra)" es el mismo producto cargado en litros. En los informes
 *     van juntos como "Super (33S)", en litros (lo que está en kg se divide por 1,18 kg/L).
 *   - El Sikament 90E NO es super: es el reductor de agua de todas las cargas, un material más.
 *   - El 33S estuvo en las fórmulas hasta el 03/11/2026 y se descontó en todos esos despachos, se pidiera o no: ese
 *     consumo es TEÓRICO y se muestra aparte, nunca sumado con el real.
 */

/** Densidad del super (fichas Sika AR): 1,18 kg por litro. La misma constante está en la función SQL consumo_materiales. */
export const DENSIDAD_SUPER_KG_L = 1.18
/** Unidad en la que se muestra el super (decisión A1, recomendada: litros). */
export const UNIDAD_SUPER = "L"
/** Nombre con el que los informes muestran el super (33S + de obra). Es el que devuelve consumo_materiales. */
export const NOMBRE_SUPER = "Super (33S)"
/** Desde este día (argentino) el 33S ya no estaba en ninguna fórmula: lo de antes es teórico. */
export const CORTE_33S_TEORICO = "2026-11-04"

/** Nombre de material que es super: Sikament 33… o Superfluidificante… (el 90E no). */
const NOMBRE_ES_SUPER = /^\s*(sikament\s*33|superfluidificante)/i
/** Nombre del 33S (el único que pudo venir de la fórmula). */
const NOMBRE_33S = /^\s*sikament\s*33/i

type MaterialLike = { name?: string | null; es_super?: boolean | null } | string | null | undefined

const nombreDe = (m: MaterialLike) => (typeof m === "string" ? m : m?.name) || ""

/** ¿Es super? Por la marca es_super (fase 2) o, sin ella, por el nombre. El Sikament 90E no lo es. */
export function esSuper(m: MaterialLike): boolean {
  if (m && typeof m === "object" && m.es_super === true) return true
  return NOMBRE_ES_SUPER.test(nombreDe(m))
}

/** ¿La unidad es de litros? ("L", "lts", "litros"…) */
export function esLitros(unidad: string | null | undefined): boolean {
  return /^\s*l/i.test(unidad || "")
}

/** Cantidad de super pasada a la unidad del super (litros): lo que está en kg se divide por 1,18. */
export function aUnidadSuper(cantidad: number | string | null | undefined, unidad: string | null | undefined): number {
  const n = Number(cantidad)
  if (!Number.isFinite(n)) return 0
  return esLitros(unidad) ? n : n / DENSIDAD_SUPER_KG_L
}

/**
 * Clase de una fila de super de un despacho: "super_teorico" si es Sikament 33S de un despacho anterior al 04/11/2026
 * sin super real cargado en el camión (venía de la fórmula); "super_real" en todo lo demás.
 *   `dia`: día argentino del despacho, "yyyy-mm-dd". `superReal`: dispatches.super_real (fase 2; null sin ella).
 */
export function claseSuper(nombre: string | null | undefined, dia: string, superReal?: number | null): "super_real" | "super_teorico" {
  return dia < CORTE_33S_TEORICO && NOMBRE_33S.test(nombre || "") && (superReal == null) ? "super_teorico" : "super_real"
}

/** Sugerencia de super para un camión o un pedido: dosis sugerida por m³ × m³. Sin dosis (o 0), null. */
export function sugerenciaSuper(dosisM3: number | string | null | undefined, m3: number | string | null | undefined): number | null {
  const d = Number(dosisM3)
  const v = Number(m3)
  if (dosisM3 == null || dosisM3 === "" || !Number.isFinite(d) || d <= 0) return null
  if (!Number.isFinite(v) || v <= 0) return 0
  return Math.round(d * v * 1000) / 1000
}

/** Día argentino ("yyyy-mm-dd") de un instante ISO. Argentina está en UTC−3 todo el año. */
export function diaAR(iso: string | number | Date): string {
  const t = new Date(iso).getTime()
  return new Date(t - 3 * 3600 * 1000).toISOString().slice(0, 10)
}

/**
 * Super de los materiales de un despacho, en litros, separado en real y teórico (nunca sumados).
 * `materiales`: filas de dispatch_materials con materials(name, unit).
 */
export function superDeMateriales(
  materiales: { quantity?: number | string | null; materials?: { name?: string | null; unit?: string | null; es_super?: boolean | null } | null }[] | null | undefined,
  dia: string,
  superReal?: number | null,
): { real: number; teorico: number } {
  let real = 0
  let teorico = 0
  for (const m of materiales || []) {
    if (!esSuper(m.materials)) continue
    const l = aUnidadSuper(m.quantity, m.materials?.unit)
    if (claseSuper(m.materials?.name, dia, superReal) === "super_teorico") teorico += l
    else real += l
  }
  return { real: Math.round(real * 1000) / 1000, teorico: Math.round(teorico * 1000) / 1000 }
}
