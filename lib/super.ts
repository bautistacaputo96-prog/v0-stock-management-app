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

/**
 * Nombre de material que es super: Sikament 33… o Superfluidificante… (el 90E no). Sin importar mayúsculas. La misma
 * expresión está en consumo_materiales (c_re_super) y en el prellenado de la migración 202612281300.
 */
export const NOMBRE_ES_SUPER = /^\s*(sikament\s*33|superfluidificante)/i
/** Nombre del 33S (el único que pudo venir de la fórmula). En SQL: c_re_33s. */
export const NOMBRE_33S = /^\s*sikament\s*33/i

type MaterialLike = { name?: string | null; es_super?: boolean | null } | string | null | undefined

const nombreDe = (m: MaterialLike) => (typeof m === "string" ? m : m?.name) || ""

/** ¿Es super? Por la marca es_super (si algún día existe) o por el nombre. El Sikament 90E no lo es. */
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
 * (venía de la fórmula); "super_real" en todo lo demás (lo agregado en obra, cargado en el Historial).
 *   `dia`: día argentino del despacho, "yyyy-mm-dd".
 */
export function claseSuper(nombre: string | null | undefined, dia: string): "super_real" | "super_teorico" {
  return dia < CORTE_33S_TEORICO && NOMBRE_33S.test(nombre || "") ? "super_teorico" : "super_real"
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
 * `materiales`: filas de dispatch_materials con materials(name, unit). Las filas de replanteo (es_replanteo) no
 * cuentan, como en consumo_materiales.
 */
export function superDeMateriales(
  materiales: { quantity?: number | string | null; es_replanteo?: boolean | null; materials?: { name?: string | null; unit?: string | null; es_super?: boolean | null } | null }[] | null | undefined,
  dia: string,
): { real: number; teorico: number } {
  let real = 0
  let teorico = 0
  for (const m of materiales || []) {
    if (m.es_replanteo === true || !esSuper(m.materials)) continue
    const l = aUnidadSuper(m.quantity, m.materials?.unit)
    if (claseSuper(m.materials?.name, dia) === "super_teorico") teorico += l
    else real += l
  }
  return { real: Math.round(real * 1000) / 1000, teorico: Math.round(teorico * 1000) / 1000 }
}

// ---------------------------------------------------------------------------
// Fase 2 simplificada (spec docs/specs/2026-12-28-super-programacion.md): el pedido dice si va con super, la fórmula
// sugiere la dosis (formulas.super_sugerido_m3, L por m³) y el Historial carga lo que se agregó en obra de verdad
// (material "Superfluidificante (obra)", en litros, con ajustar_material_despacho). La sugerencia NUNCA descuenta stock.
// ---------------------------------------------------------------------------

/** Más de esto por m³ frena: es un error de carga (D5, Bautista 28/12). Lo cargado hasta hoy va de 0,13 a 1,25 L/m³. */
export const SUPER_TOPE_L_M3 = 3
/** Lo habitual (para el mensaje del tope). */
export const SUPER_HABITUAL_L_M3 = 1.5
/** Si lo cargado se aparta más que esto de lo sugerido (50 %), se avisa y se deja guardar (D5). */
export const SUPER_AVISO_DIF = 0.5
/** Paso del prellenado de la dosis sugerida (la migración redondea a 0,05 L/m³). */
export const SUPER_PASO_DOSIS = 0.05

const r1 = (x: number) => Math.round(x * 10) / 10
/** Número a texto argentino: 6.4 → "6,4"; `min`/`max` decimales. */
function txt(x: number, max = 1, min = 0): string {
  return x.toLocaleString("es-AR", { minimumFractionDigits: min, maximumFractionDigits: max })
}
/** Litros: "6,4", "5" */
export const textoLitros = (x: number) => txt(r1(x), 1)
/** Dosis: "0,80" */
export const textoDosis = (x: number) => txt(x, 2, 2)
/** m³: "8", "7,5" */
const textoM3 = (x: number) => txt(x, 1)

/** Una dosis válida (> 0) o null. Acepta número o texto ("0,8"). */
export function dosisSuper(v: unknown): number | null {
  if (v == null || v === "") return null
  const x = typeof v === "number" ? v : Number(String(v).trim().replace(",", "."))
  return Number.isFinite(x) && x > 0 ? x : null
}

/** Litros sugeridos: dosis (L/m³) × m³, redondeado a 0,1 L. Sin dosis → null; sin m³ → 0. */
export function sugeridoL(dosisM3: unknown, m3: unknown): number | null {
  const d = dosisSuper(dosisM3)
  if (d == null) return null
  const v = Number(m3)
  if (!Number.isFinite(v) || v <= 0) return 0
  return r1(d * v)
}

export type EstadoSuper = "cargado" | "falta" | "sin_super" | "no_va"

/**
 * Estado del super de un camión:
 *   - "cargado": tiene litros cargados (vaya o no el pedido con super);
 *   - "sin_super": se marcó "No se le agregó" en el Historial;
 *   - "falta": el pedido va con super y todavía no se cargó nada;
 *   - "no_va": el pedido no va con super y no tiene litros.
 */
export function estadoSuper(x: { conSuper?: boolean | null; litros?: number | string | null; sinSuper?: boolean | null }): EstadoSuper {
  if (Number(x.litros) > 0) return "cargado"
  if (x.sinSuper === true) return "sin_super"
  if (x.conSuper === true) return "falta"
  return "no_va"
}

/** Litros escritos: "6,4" / "6.4" / 6.4 → número; vacío o lo que no se entiende → NaN (vacío NO es 0). */
export function leerLitros(v: unknown): number {
  if (typeof v === "number") return v
  const t = String(v ?? "").trim()
  if (!t) return NaN
  return /^\d+(?:[.,]\d+)?$/.test(t) ? Number(t.replace(",", ".")) : NaN
}

/**
 * Revisión de los litros cargados en obra (D5):
 *   - `frena`: no deja guardar (vacío, número inválido, o más de 3 L/m³);
 *   - `aviso`: "¿Seguro?" en ámbar si se aparta más de 50 % de lo sugerido; deja guardar.
 * Solo un 0 escrito quita lo cargado (no frena ni avisa). Sin sugerido, no avisa.
 */
export function validarLitros(litros: unknown, m3: unknown, sugerido?: number | null): { frena?: string; aviso?: string } {
  if (litros == null || (typeof litros === "string" && litros.trim() === "")) return { frena: MSJ_SUPER.litrosVacios }
  const l = leerLitros(litros)
  if (!Number.isFinite(l) || l < 0) return { frena: MSJ_SUPER.litrosInvalidos }
  if (l === 0) return {}
  const v = Number(m3)
  if (Number.isFinite(v) && v > 0 && l / v > SUPER_TOPE_L_M3 + 1e-9) return { frena: MSJ_SUPER.tope(l / v) }
  const s = Number(sugerido)
  if (sugerido != null && Number.isFinite(s) && s > 0 && Math.abs(l - s) / s > SUPER_AVISO_DIF + 1e-9) return { aviso: MSJ_SUPER.aviso(l, s) }
  return {}
}

/** "Sugerido: 0,80 L/m³ × 24 m³ = 19,2 L · por camión de 8 m³: 6,4 L" (Programación). Sin dosis → null. */
export function textoSugeridoPedido(dosisM3: unknown, m3Pedido: unknown, m3Camion?: unknown): string | null {
  const d = dosisSuper(dosisM3)
  if (d == null) return null
  const m3 = Number(m3Pedido) || 0
  const cam = Number(m3Camion) || 0
  let t = `Sugerido: ${textoDosis(d)} L/m³`
  if (m3 > 0) t += ` × ${textoM3(m3)} m³ = ${textoLitros(sugeridoL(d, m3) || 0)} L`
  if (cam > 0) t += ` · por camión de ${textoM3(cam)} m³: ${textoLitros(sugeridoL(d, cam) || 0)} L`
  return t
}

/** "sugerido 6,4 L (0,80 L/m³ × 8 m³)" (Entrega, viajes, Historial). Sin dosis → null. */
export function textoSugeridoCamion(dosisM3: unknown, m3: unknown): string | null {
  const d = dosisSuper(dosisM3)
  if (d == null) return null
  const v = Number(m3) || 0
  return `sugerido ${textoLitros(sugeridoL(d, v) || 0)} L (${textoDosis(d)} L/m³ × ${textoM3(v)} m³)`
}

/** Textos del super (Programación, Despacho, Fórmulas e Historial). */
export const MSJ_SUPER = {
  casilla: "Va con super (se agrega en obra)",
  ayudaCasilla: "Super (Sikament 33S) que se agrega en obra. No se descuenta al despachar: lo que se agregó de verdad se carga después en el Historial.",
  sinDosis: (codigo?: string | null) => `La fórmula ${codigo || "elegida"} no tiene super sugerido. Se carga lo agregado en el historial.`,
  campoFormula: "Super sugerido (L por m³)",
  ayudaFormula: "Solo sugerencia para los pedidos que van con super. No se descuenta solo.",
  errorDosis: `El super sugerido va de 0 a ${SUPER_TOPE_L_M3} L por m³ (por ejemplo 0,8). Vacío si no tiene.`,
  marcar: "Marcar: va con super",
  quitar: "Quitar: va con super",
  falta: "Falta cargar el super",
  sinSuper: "Sin super",
  noSeAgrego: "No se le agregó",
  tituloDialogo: "Super agregado en obra",
  litrosInvalidos: "Ingresá los litros agregados en obra (por ejemplo 5 o 6,4).",
  litrosVacios: "Poné los litros; 0 si no se le agregó.",
  tope: (lM3: number) => `Revisá: son ${textoDosis(lM3)} L/m³. Lo habitual es menos de ${txt(SUPER_HABITUAL_L_M3, 1)}.`,
  aviso: (l: number, sug: number) => `¿Seguro? Son ${textoLitros(l)} L y lo sugerido es ${textoLitros(sug)} L (${l > sug ? "+" : "−"}${Math.round((Math.abs(l - sug) / sug) * 100)} %).`,
} as const

/** Lo que dice el filtro "Super" del Historial. "Con super" = pedido con super o con litros cargados. */
export type FiltroSuper = "todos" | "con" | "falta"
export function pasaFiltroSuper(filtro: FiltroSuper, x: { conSuper?: boolean | null; litros?: number | string | null; sinSuper?: boolean | null }): boolean {
  if (filtro === "todos") return true
  const e = estadoSuper(x)
  if (filtro === "falta") return e === "falta"
  return x.conSuper === true || e === "cargado"
}

/**
 * Las tres columnas del Excel del Historial: "Va con super" (Sí/No; vacío sin la columna con_super), "Super sugerido (L)" (solo si va con super y la
 * fórmula tiene dosis) y "Super cargado (L)" (los litros; vacío si falta o no va; 0 si "No se le agregó").
 */
export function columnasExcelSuper(x: { conSuper?: boolean | null | undefined; litros?: number | string | null; sinSuper?: boolean | null; sugerido?: number | null }): Record<string, string | number> {
  const e = estadoSuper(x)
  return {
    // Sin la migración 202612281300 no se sabe: vacío (no "No")
    "Va con super": x.conSuper === true ? "Sí" : x.conSuper === false ? "No" : "",
    "Super sugerido (L)": x.conSuper === true && x.sugerido != null ? x.sugerido : "",
    "Super cargado (L)": e === "cargado" ? Number(x.litros) : e === "sin_super" ? 0 : "",
  }
}

/** ¿El error es que falta la columna con_super o sin_super (migración 202612281300 sin aplicar)? */
export function faltaColumnaSuper(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null
  if (!x || (x.code !== "42703" && x.code !== "PGRST204")) return false
  return /con_super|sin_super|super_sugerido_m3/.test(String(x.message || ""))
}

/** La fila sin las columnas del super (para volver a guardar sin la migración). */
export function sinColumnaSuper<T extends Record<string, unknown>>(fila: T): T {
  const out = { ...fila }
  for (const k of ["con_super", "sin_super", "super_sugerido_m3"]) delete (out as Record<string, unknown>)[k]
  return out
}

/**
 * Prellenado de la dosis sugerida (D6), igual que la migración: litros de 33S por m³ de los despachos con 33S hasta
 * el 03/11/2026, redondeado a 0,05 L/m³. Fuera de (0, 3] → null (la migración no toca esa fórmula).
 */
export function dosisPrellenada(litrosM3: number | null | undefined): number | null {
  const l = Number(litrosM3)
  if (litrosM3 == null || !Number.isFinite(l) || l <= 0) return null
  const d = Math.round(Math.round(l / SUPER_PASO_DOSIS) * SUPER_PASO_DOSIS * 100) / 100
  return d > 0 && d <= SUPER_TOPE_L_M3 ? d : null
}
