/**
 * Informes de consumo de materiales (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1): cuentas puras sobre las
 * filas que devuelve la función SQL consumo_materiales (ya agrupadas por período, cliente, obra o fórmula).
 * Sin React ni Supabase, para probarlas con `node --test` (lib/__tests__/consumo.test.mjs).
 *
 * Reglas que mandan:
 *   - Lo que se ve es lo que DESCONTÓ el sistema (fórmula × m³ y lo cargado a mano), no la balanza.
 *   - Super = Sikament 33S + "Superfluidificante (obra)", en litros. El real y el teórico (33S en la fórmula hasta el
 *     03/11/2026) van siempre separados: nunca se suman.
 *   - El 90E y los demás materiales van por nombre + unidad: nunca se suman kg con litros.
 *   - Por m³ del super: sobre los m³ de los camiones con super. Por m³ del resto: sobre todos los m³ del grupo, en seco
 *     (como la fórmula: en la arena fina el total descontado es húmedo).
 */
import { NOMBRE_SUPER, UNIDAD_SUPER, DENSIDAD_SUPER_KG_L, esSuper, superDeMateriales, diaAR } from "@/lib/super"

export type Agrupar = "dia" | "semana" | "mes" | "despacho" | "cliente" | "obra" | "formula" | "total"
export type Clase = "material" | "super_real" | "super_teorico"

/** Una fila de consumo_materiales (grupo × material × clase; material null = el grupo no tiene ese material). */
export type FilaConsumo = {
  grupo: string
  etiqueta: string
  periodo: string | null
  m3: number
  despachos: number
  agua_extra_l: number
  material: string | null
  unidad: string | null
  clase: Clase | null
  cantidad: number
  cantidad_seca: number
  m3_con: number
  despachos_con: number
  referencia: number | null
  /**
   * Sugerido contra real (spec 2026-12-28-super-programacion 2.6), de los camiones del grupo con super real cargado y
   * fórmula con dosis sugerida: Σ dosis × m³, Σ litros reales y cuántos camiones son. Sin dosis cargadas: null / 0.
   */
  super_sugerido: number | null
  super_real: number | null
  despachos_con_real: number
  /** Camiones del grupo cuyo pedido va con super, y de esos los que todavía no tienen el super cargado */
  despachos_pedido_con_super: number
  despachos_super_sin_cargar: number
}

/** Textos de las pantallas de consumo. */
export const MSJ_CONSUMO = {
  falta: "Falta activar el informe en la base. Avisale a Bautista.",
  error: "No se pudo cargar el consumo. Probá de nuevo en un rato.",
  vacio: "No hay despachos en ese período.",
  ayuda: `Lo que descontó el sistema (fórmula × m³ y lo cargado a mano), no la balanza. El agua es la de la fórmula (no descuenta stock). Super = 33S + de obra, en litros (kg ÷ ${String(DENSIDAD_SUPER_KG_L).replace(".", ",")}). Sin pruebas ni por árido.`,
  teorico: "El 33S estaba en la fórmula hasta el 03/11/2026 y se descontaba en todos los despachos, se pidiera o no. Es teórico: no es lo que se usó.",
  porM3: "Super: sobre los m³ de los camiones con super. Resto: sobre todos los m³, en seco (como la fórmula).",
  referencia: "Dosis de hoy de la fórmula de cada despacho, por los m³ de cada uno.",
  sugerido: "Super sugerido de la fórmula × m³, en los camiones con super cargado cuya fórmula tiene dosis sugerida (se compara con lo cargado en esos mismos camiones).",
  sinCargar: "Camiones cuyo pedido va con super y todavía no tienen cargado en el Historial cuánto se agregó en obra (ni «No se le agregó»).",
  agua: "Agua de la fórmula × m³ (el agua no descuenta stock). El agua extra en planta va aparte.",
} as const

export const CLAVE_SUPER = "super"

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const numONull = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** Filas crudas de la base (números que pueden venir como texto) → FilaConsumo. */
export function normalizarFilas(raw: any[] | null | undefined): FilaConsumo[] {
  return (raw || []).map((r) => ({
    grupo: String(r.grupo ?? ""),
    etiqueta: String(r.etiqueta ?? r.grupo ?? ""),
    periodo: r.periodo ? String(r.periodo).slice(0, 10) : null,
    m3: num(r.m3),
    despachos: num(r.despachos),
    agua_extra_l: num(r.agua_extra_l),
    material: r.material == null ? null : String(r.material),
    unidad: r.unidad == null ? null : String(r.unidad),
    clase: r.clase == null ? null : (String(r.clase) as Clase),
    cantidad: num(r.cantidad),
    cantidad_seca: r.cantidad_seca == null ? num(r.cantidad) : num(r.cantidad_seca),
    m3_con: num(r.m3_con),
    despachos_con: num(r.despachos_con),
    referencia: numONull(r.referencia),
    super_sugerido: numONull(r.super_sugerido),
    super_real: numONull(r.super_real),
    despachos_con_real: num(r.despachos_con_real),
    despachos_pedido_con_super: num(r.despachos_pedido_con_super),
    despachos_super_sin_cargar: num(r.despachos_super_sin_cargar),
  }))
}

// ---------------------------------------------------------------------------
// Materiales
// ---------------------------------------------------------------------------

/** Clave de un material: el super es uno solo; el resto, nombre + unidad (nunca se juntan kg con litros). */
export function claveMaterial(material: string | null | undefined, unidad: string | null | undefined, clase?: Clase | null): string {
  if (clase === "super_real" || clase === "super_teorico" || material === NOMBRE_SUPER) return CLAVE_SUPER
  return `${(material || "").trim().toLowerCase()}|${(unidad || "").trim().toLowerCase()}`
}

export type TipoMaterial = "super" | "aditivo" | "cemento" | "arido" | "agua" | "fibra" | "otro"
const ORDEN_TIPO: TipoMaterial[] = ["super", "aditivo", "cemento", "arido", "agua", "fibra", "otro"]
export const NOMBRE_TIPO: Record<TipoMaterial, string> = {
  super: "Super",
  aditivo: "Aditivos",
  cemento: "Cemento",
  arido: "Áridos",
  agua: "Agua",
  fibra: "Fibra",
  otro: "Otros",
}

/** Tipo por el nombre, con las mismas reglas que clasificar_material de la base (el informe no trae el tipo). */
export function tipoPorNombre(nombre: string | null | undefined): TipoMaterial {
  const n = (nombre || "").trim().toLowerCase()
  if (n === NOMBRE_SUPER.toLowerCase() || esSuper(n)) return "super"
  if (n.startsWith("arena") || n.startsWith("piedra")) return "arido"
  if (n.startsWith("cpc") || n.startsWith("cemento")) return "cemento"
  if (n === "agua" || n.startsWith("agua ")) return "agua"
  if (n.startsWith("sikament") || n.startsWith("aditivo")) return "aditivo"
  if (n.startsWith("fibra")) return "fibra"
  return "otro"
}

export type MaterialDisponible = { clave: string; nombre: string; unidad: string; tipo: TipoMaterial; esSuper: boolean }

/** Materiales que aparecen en las filas, ordenados por tipo y nombre. El super va siempre primero (aunque no haya). */
export function materialesDisponibles(filas: FilaConsumo[], incluirSuper = true): MaterialDisponible[] {
  const vistos = new Map<string, MaterialDisponible>()
  if (incluirSuper) vistos.set(CLAVE_SUPER, { clave: CLAVE_SUPER, nombre: NOMBRE_SUPER, unidad: UNIDAD_SUPER, tipo: "super", esSuper: true })
  for (const f of filas) {
    if (f.material == null || f.clase == null) continue
    const clave = claveMaterial(f.material, f.unidad, f.clase)
    if (vistos.has(clave)) continue
    const esSup = clave === CLAVE_SUPER
    vistos.set(clave, {
      clave,
      nombre: esSup ? NOMBRE_SUPER : f.material,
      unidad: esSup ? UNIDAD_SUPER : f.unidad || "",
      tipo: esSup ? "super" : tipoPorNombre(f.material),
      esSuper: esSup,
    })
  }
  return [...vistos.values()].sort(
    (a, b) => ORDEN_TIPO.indexOf(a.tipo) - ORDEN_TIPO.indexOf(b.tipo) || a.nombre.localeCompare(b.nombre, "es") || a.unidad.localeCompare(b.unidad),
  )
}

/** Cantidad por m³ (null si no hay m³: no se divide por cero). */
export function porM3(cantidad: number | null | undefined, m3: number | null | undefined): number | null {
  const c = Number(cantidad)
  const v = Number(m3)
  if (!Number.isFinite(c) || !Number.isFinite(v) || v <= 0) return null
  return c / v
}

// ---------------------------------------------------------------------------
// Tendencia (regresión lineal simple)
// ---------------------------------------------------------------------------

export type Tendencia = {
  /** Cambio por día */
  pendiente: number
  ordenada: number
  n: number
  promedio: number
  /** Cambio cada 30 días */
  porMes: number
  sentido: "sube" | "baja" | "estable"
  texto: string
}

/** Días desde 1970 de un "yyyy-mm-dd" (para la x de la tendencia). */
export function diaNumero(fecha: string): number {
  const [a, m, d] = fecha.slice(0, 10).split("-").map(Number)
  return Math.round(Date.UTC(a, (m || 1) - 1, d || 1) / 86400000)
}

/**
 * Mínimos cuadrados sobre los puntos (x en días). Menos de 3 puntos (o todos el mismo día): null, sin línea.
 * "sube/baja X por mes" si |pendiente × 30| supera el 2 % del promedio; si no, "estable".
 */
export function tendencia(puntos: { x: number; y: number | null | undefined }[], unidad = "", decimales = 2): Tendencia | null {
  const ps = puntos.filter((p) => Number.isFinite(p.x) && p.y != null && Number.isFinite(Number(p.y))).map((p) => ({ x: p.x, y: Number(p.y) }))
  const n = ps.length
  if (n < 3) return null
  const mx = ps.reduce((s, p) => s + p.x, 0) / n
  const my = ps.reduce((s, p) => s + p.y, 0) / n
  let sxy = 0
  let sxx = 0
  for (const p of ps) {
    sxy += (p.x - mx) * (p.y - my)
    sxx += (p.x - mx) * (p.x - mx)
  }
  if (sxx === 0) return null
  const pendiente = sxy / sxx
  const ordenada = my - pendiente * mx
  const porMes = pendiente * 30
  const sentido: Tendencia["sentido"] = Math.abs(porMes) > Math.abs(my) * 0.02 && Math.abs(porMes) > 1e-9 ? (porMes > 0 ? "sube" : "baja") : "estable"
  const u = unidad ? ` ${unidad}` : ""
  const texto = sentido === "estable" ? "estable" : `${sentido} ${nf(Math.abs(porMes), decimales)}${u} por mes`
  return { pendiente, ordenada, n, promedio: my, porMes, sentido, texto }
}

/** Valor de la recta de tendencia en x. */
export function valorTendencia(t: Tendencia, x: number): number {
  return t.ordenada + t.pendiente * x
}

// ---------------------------------------------------------------------------
// Tabla por grupo (período, cliente, obra, fórmula)
// ---------------------------------------------------------------------------

export type FilaTabla = {
  grupo: string
  etiqueta: string
  periodo: string | null
  m3: number
  despachos: number
  aguaExtraL: number
  /** Material: lo descontado. Super: el REAL (lo cargado), en litros. */
  cantidad: number
  cantidadSeca: number
  /** Material: seco ÷ m³ del grupo. Super: real ÷ m³ de los camiones con super. */
  porM3: number | null
  /** Camiones y m³ que llevaron el material (en el super, el real) */
  despachosCon: number
  m3Con: number
  /** Dosis de la fórmula de hoy, por m³ (solo materiales) */
  referencia: number | null
  /** Super: lo teórico (33S en la fórmula hasta el 03/11), en litros. Aparte, nunca sumado. */
  teorico: number
  despachosConTeorico: number
  /** Super: Σ sugerido y Σ real de los camiones con super cargado y dosis sugerida; diferencia real/sugerido − 1 */
  sugerido: number | null
  realCargado: number | null
  despachosConReal: number
  realVsSugerido: number | null
  /** Super: camiones cuyo pedido va con super y, de esos, los que no tienen el super cargado */
  pedidoConSuper: number
  sinCargar: number
}

type Grupo = {
  grupo: string; etiqueta: string; periodo: string | null; m3: number; despachos: number; aguaExtraL: number
  sugerido: number | null; realCargado: number | null; despachosConReal: number; pedidoConSuper: number; sinCargar: number
}

/** Los totales de cada grupo (vienen repetidos en cada fila del grupo: se toman una vez). */
export function gruposDe(filas: FilaConsumo[]): Grupo[] {
  const out = new Map<string, Grupo>()
  for (const f of filas) {
    if (out.has(f.grupo)) continue
    out.set(f.grupo, {
      grupo: f.grupo,
      etiqueta: f.etiqueta,
      periodo: f.periodo,
      m3: f.m3,
      despachos: f.despachos,
      aguaExtraL: f.agua_extra_l,
      sugerido: f.super_sugerido,
      realCargado: f.super_real,
      despachosConReal: f.despachos_con_real,
      pedidoConSuper: f.despachos_pedido_con_super,
      sinCargar: f.despachos_super_sin_cargar,
    })
  }
  return [...out.values()]
}

const sumaONull = (xs: (number | null)[]) => (xs.some((x) => x != null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null)

function armarFila(g: Grupo, filasMat: FilaConsumo[], esSup: boolean): FilaTabla {
  const real = filasMat.filter((f) => (esSup ? f.clase === "super_real" : f.clase === "material"))
  const teo = esSup ? filasMat.filter((f) => f.clase === "super_teorico") : []
  const cantidad = real.reduce((s, f) => s + f.cantidad, 0)
  const cantidadSeca = real.reduce((s, f) => s + f.cantidad_seca, 0)
  const m3Con = real.reduce((s, f) => s + f.m3_con, 0)
  const refs = real.map((f) => f.referencia).filter((x): x is number => x != null)
  const realVsSugerido = esSup && g.sugerido != null && g.sugerido > 0 && g.realCargado != null ? g.realCargado / g.sugerido - 1 : null
  return {
    grupo: g.grupo,
    etiqueta: g.etiqueta,
    periodo: g.periodo,
    m3: g.m3,
    despachos: g.despachos,
    aguaExtraL: g.aguaExtraL,
    cantidad: r3(cantidad),
    cantidadSeca: r3(cantidadSeca),
    porM3: esSup ? porM3(cantidad, m3Con) : porM3(cantidadSeca, g.m3),
    despachosCon: real.reduce((s, f) => s + f.despachos_con, 0),
    m3Con: r3(m3Con),
    referencia: esSup || refs.length === 0 ? null : refs.reduce((s, x) => s + x, 0),
    teorico: r3(teo.reduce((s, f) => s + f.cantidad, 0)),
    despachosConTeorico: teo.reduce((s, f) => s + f.despachos_con, 0),
    sugerido: esSup ? g.sugerido : null,
    realCargado: esSup ? g.realCargado : null,
    despachosConReal: esSup ? g.despachosConReal : 0,
    realVsSugerido,
    pedidoConSuper: esSup ? g.pedidoConSuper : 0,
    sinCargar: esSup ? g.sinCargar : 0,
  }
}

/**
 * Una fila por grupo para el material elegido (clave de claveMaterial), y el total. Los grupos sin ese material salen
 * igual (en 0), así Σ m³ de las filas = m³ del total.
 */
export function tablaPorGrupo(filas: FilaConsumo[], clave: string): { filas: FilaTabla[]; total: FilaTabla } {
  const esSup = clave === CLAVE_SUPER
  const porGrupo = new Map<string, FilaConsumo[]>()
  for (const f of filas) {
    if (f.material == null || claveMaterial(f.material, f.unidad, f.clase) !== clave) continue
    const l = porGrupo.get(f.grupo) || []
    l.push(f)
    porGrupo.set(f.grupo, l)
  }
  const grupos = gruposDe(filas)
  const out = grupos.map((g) => armarFila(g, porGrupo.get(g.grupo) || [], esSup))
  // Total: sumas; los "por m³" se recalculan con los totales (no es el promedio de los promedios)
  const m3 = out.reduce((s, f) => s + f.m3, 0)
  const cantidad = out.reduce((s, f) => s + f.cantidad, 0)
  const cantidadSeca = out.reduce((s, f) => s + f.cantidadSeca, 0)
  const m3Con = out.reduce((s, f) => s + f.m3Con, 0)
  const conRef = out.filter((f) => f.referencia != null)
  const sugerido = sumaONull(grupos.map((g) => g.sugerido))
  const realCargado = sumaONull(grupos.map((g) => g.realCargado))
  const total: FilaTabla = {
    grupo: "total",
    etiqueta: "Total",
    periodo: null,
    m3: r3(m3),
    despachos: out.reduce((s, f) => s + f.despachos, 0),
    aguaExtraL: r3(out.reduce((s, f) => s + f.aguaExtraL, 0)),
    cantidad: r3(cantidad),
    cantidadSeca: r3(cantidadSeca),
    porM3: esSup ? porM3(cantidad, m3Con) : porM3(cantidadSeca, m3),
    despachosCon: out.reduce((s, f) => s + f.despachosCon, 0),
    m3Con: r3(m3Con),
    referencia: esSup || conRef.length === 0 || m3 <= 0 ? null : conRef.reduce((s, f) => s + (f.referencia as number) * f.m3, 0) / m3,
    teorico: r3(out.reduce((s, f) => s + f.teorico, 0)),
    despachosConTeorico: out.reduce((s, f) => s + f.despachosConTeorico, 0),
    sugerido: esSup ? sugerido : null,
    realCargado: esSup ? realCargado : null,
    despachosConReal: esSup ? out.reduce((s, f) => s + f.despachosConReal, 0) : 0,
    realVsSugerido: esSup && sugerido != null && sugerido > 0 && realCargado != null ? realCargado / sugerido - 1 : null,
    pedidoConSuper: esSup ? out.reduce((s, f) => s + f.pedidoConSuper, 0) : 0,
    sinCargar: esSup ? out.reduce((s, f) => s + f.sinCargar, 0) : 0,
  }
  return { filas: out, total }
}

/** Orden de una tabla por columna (los nulos al final). */
export function ordenarTabla<T extends Record<string, any>>(filas: T[], columna: keyof T, asc: boolean): T[] {
  return [...filas].sort((a, b) => {
    const x = a[columna]
    const y = b[columna]
    if (x == null && y == null) return 0
    if (x == null) return 1
    if (y == null) return -1
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "es")
    return asc ? c : -c
  })
}

// ---------------------------------------------------------------------------
// En el tiempo
// ---------------------------------------------------------------------------

export type PuntoSerie = {
  grupo: string
  periodo: string
  etiqueta: string
  x: number
  m3: number
  /** Material: lo descontado. Super: el real. */
  cantidad: number
  /** Super: el teórico (aparte) */
  teorico: number
  porM3: number | null
  referencia: number | null
  sugeridoM3: number | null
  tendencia: number | null
}

/**
 * Puntos por período (filas agrupadas por día, semana, mes o despacho) del material elegido, en orden de fecha, con la
 * recta de tendencia del "por m³" (null si hay menos de 3 puntos).
 */
export function seriesEnElTiempo(filas: FilaConsumo[], clave: string, agrupar: Agrupar, unidad = ""): { puntos: PuntoSerie[]; tendencia: Tendencia | null } {
  const { filas: tabla } = tablaPorGrupo(filas.filter((f) => f.periodo), clave)
  const puntos: PuntoSerie[] = tabla
    .filter((f) => f.periodo)
    .sort((a, b) => String(a.periodo).localeCompare(String(b.periodo)) || a.grupo.localeCompare(b.grupo))
    .map((f) => ({
      grupo: f.grupo,
      periodo: f.periodo as string,
      etiqueta: etiquetaGrupo({ grupo: f.grupo, etiqueta: f.etiqueta, periodo: f.periodo }, agrupar),
      x: diaNumero(f.periodo as string),
      m3: f.m3,
      cantidad: f.cantidad,
      teorico: f.teorico,
      porM3: f.porM3,
      referencia: f.referencia,
      sugeridoM3: clave === CLAVE_SUPER && f.sugerido != null ? porM3(f.sugerido, f.m3Con) : null,
      tendencia: null,
    }))
  const t = tendencia(puntos.map((p) => ({ x: p.x, y: p.porM3 })), unidad ? `${unidad}/m³` : "")
  if (t) for (const p of puntos) p.tendencia = p.porM3 == null ? null : valorTendencia(t, p.x)
  return { puntos, tendencia: t }
}

export type ResumenMaterial = MaterialDisponible & {
  cantidad: number
  porM3: number | null
  referencia: number | null
  /** Agua: litros de agua extra por m³ */
  aguaExtraM3: number | null
  teorico: number
  despachosCon: number
  tendencia: Tendencia | null
}

/** Una fila por material (todos los de las filas), con su por m³ del período, la referencia y la tendencia en el tiempo. */
export function resumenMateriales(filas: FilaConsumo[], agrupar: Agrupar): ResumenMaterial[] {
  return materialesDisponibles(filas, false).map((m) => {
    const { total } = tablaPorGrupo(filas, m.clave)
    const serie = seriesEnElTiempo(filas, m.clave, agrupar, m.unidad)
    return {
      ...m,
      cantidad: total.cantidad,
      porM3: total.porM3,
      referencia: m.esSuper ? (total.sugerido != null ? porM3(total.sugerido, total.m3Con) : null) : total.referencia,
      aguaExtraM3: m.tipo === "agua" ? porM3(total.aguaExtraL, total.m3) : null,
      teorico: total.teorico,
      despachosCon: total.despachosCon,
      tendencia: serie.tendencia,
    }
  })
}

// ---------------------------------------------------------------------------
// Etiquetas, períodos y formato
// ---------------------------------------------------------------------------

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]

/** Etiqueta para mostrar un grupo: "sep/26", "sem. 07/09", "07/09/26", o el nombre (cliente, obra, fórmula, remito). */
export function etiquetaGrupo(f: { grupo: string; etiqueta: string; periodo: string | null }, agrupar: Agrupar): string {
  const p = f.periodo
  if (p && (agrupar === "mes" || agrupar === "semana" || agrupar === "dia")) {
    const [a, m, d] = p.split("-")
    if (agrupar === "mes") return `${MESES[Number(m) - 1]}/${a.slice(2)}`
    if (agrupar === "semana") return `sem. ${d}/${m}`
    return `${d}/${m}/${a.slice(2)}`
  }
  if (p && agrupar === "despacho") {
    const [, m, d] = p.split("-")
    return `${d}/${m} · ${f.etiqueta}`
  }
  return f.etiqueta
}

export type OpcionPeriodo = "30" | "90" | "anio" | "junio" | "elegir"
export const OPCIONES_PERIODO: [OpcionPeriodo, string][] = [
  ["30", "Últimos 30 días"],
  ["90", "Últimos 90 días"],
  ["anio", "Este año"],
  ["junio", "Desde junio 2026"],
  ["elegir", "Elegir fechas"],
]
/** Desde cuándo hay datos de despachos en el sistema nuevo. */
export const INICIO_DATOS = "2026-06-01"

/** Desde y hasta ("yyyy-mm-dd") de la opción de período, contando hoy. "elegir" usa las fechas elegidas. */
export function rangoPeriodo(opcion: OpcionPeriodo, hoy: string, elegido?: { desde?: string; hasta?: string }): { desde: string; hasta: string } {
  const [a, m, d] = hoy.split("-").map(Number)
  const menos = (dias: number) => new Date(Date.UTC(a, m - 1, d) - dias * 86400000).toISOString().slice(0, 10)
  switch (opcion) {
    case "30":
      return { desde: menos(29), hasta: hoy }
    case "90":
      return { desde: menos(89), hasta: hoy }
    case "anio":
      return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy }
    case "elegir": {
      const d = elegido?.desde || INICIO_DATOS
      const h = elegido?.hasta || hoy
      return d <= h ? { desde: d, hasta: h } : { desde: h, hasta: d }
    }
    default:
      return { desde: INICIO_DATOS, hasta: hoy }
  }
}

/** Número en castellano ("1.234,5"); null o no finito, "—". */
export function nf(n: number | null | undefined, decimales = 1): string {
  if (n == null || !Number.isFinite(n)) return "—"
  return n.toLocaleString("es-AR", { minimumFractionDigits: 0, maximumFractionDigits: decimales })
}

/** Decimales para mostrar un "por m³" según el tamaño (cemento 330; 90E 2,1; super 0,73). */
export function decimalesPorM3(n: number | null | undefined): number {
  const a = Math.abs(Number(n) || 0)
  return a >= 100 ? 0 : a >= 10 ? 1 : 2
}

/** "+25 %" / "−10 %" (null → "—") */
export function textoPorcentaje(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "—"
  const p = Math.round(x * 100)
  return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)} %`
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const CLASE_EXCEL: Record<Clase, string> = { material: "", super_real: "real (cargado)", super_teorico: "teórico (fórmula hasta 03/11)" }

/**
 * Filas para el Excel, una por grupo y material (formato largo: cada número con su unidad al lado; el super real y el
 * teórico en filas distintas). `titulo`: nombre de la columna del grupo ("Mes", "Cliente", "Obra"…).
 */
export function filasExcel(filas: FilaConsumo[], titulo: string, agrupar: Agrupar): Record<string, string | number>[] {
  return filas.map((f) => {
    const esSup = f.clase === "super_real" || f.clase === "super_teorico"
    const base = esSup ? f.m3_con : f.m3
    const pm = porM3(esSup ? f.cantidad : f.cantidad_seca, base)
    return {
      [titulo]: etiquetaGrupo(f, agrupar),
      "Desde (fecha)": f.periodo ? f.periodo.split("-").reverse().join("/") : "",
      "m³ del grupo": r3(f.m3),
      Camiones: f.despachos,
      "Agua extra (L)": r3(f.agua_extra_l),
      Material: f.material ?? "",
      Unidad: f.unidad ?? "",
      Clase: f.clase ? CLASE_EXCEL[f.clase] : "",
      Cantidad: f.material == null ? "" : r3(f.cantidad),
      "Cantidad seca": f.material == null ? "" : r3(f.cantidad_seca),
      "Por m³": pm == null ? "" : Math.round(pm * 10000) / 10000,
      "Por m³ sobre": f.material == null ? "" : esSup ? "m³ con super" : "m³ del grupo (seco)",
      "Camiones con el material": f.material == null ? "" : f.despachos_con,
      "m³ con el material": f.material == null ? "" : r3(f.m3_con),
      "Fórmula hoy por m³": f.referencia ?? "",
      [`Super sugerido (${UNIDAD_SUPER})`]: f.super_sugerido ?? "",
      [`Super real cargado (${UNIDAD_SUPER})`]: f.super_real ?? "",
      "Camiones con sugerido": f.despachos_con_real || "",
      "Camiones con pedido con super": f.despachos_pedido_con_super,
      "Camiones con super sin cargar": f.despachos_super_sin_cargar,
    }
  })
}

// ---------------------------------------------------------------------------
// Historial: la línea de lo filtrado
// ---------------------------------------------------------------------------

export type DespachoFiltrado = {
  quantity_m3: number | string | null
  is_test_dispatch?: boolean | null
  /** Fecha del despacho (ISO) */
  fecha: string
  fiber_kg?: number | null
  materiales?: { quantity?: number | string | null; es_replanteo?: boolean | null; materials?: { name?: string | null; unit?: string | null; es_super?: boolean | null } | null }[] | null
}

export type SumaFiltrado = { camiones: number; m3: number; pruebas: number; sinM3: number; superL: number; camionesSuper: number; superTeoricoL: number; fibraKg: number }

/**
 * Totales de lo filtrado en el Historial, con las mismas reglas que el informe (consumo_materiales): sin pruebas ni
 * por árido, sin camiones de 0 m³ y sin filas de replanteo. El super teórico va aparte. `fiber_kg` tiene que venir ya
 * sin replanteo.
 */
export function sumarFiltrado(despachos: DespachoFiltrado[]): SumaFiltrado {
  let camiones = 0
  let m3 = 0
  let pruebas = 0
  let sinM3 = 0
  let superL = 0
  let camionesSuper = 0
  let superTeoricoL = 0
  let fibraKg = 0
  for (const d of despachos) {
    if (d.is_test_dispatch) {
      pruebas++
      continue
    }
    if (!(num(d.quantity_m3) > 0)) {
      sinM3++
      continue
    }
    camiones++
    m3 += num(d.quantity_m3)
    fibraKg += num(d.fiber_kg)
    const s = superDeMateriales(d.materiales, diaAR(d.fecha))
    superL += s.real
    superTeoricoL += s.teorico
    if (s.real > 0) camionesSuper++
  }
  return { camiones, m3: r3(m3), pruebas, sinM3, superL: r3(superL), camionesSuper, superTeoricoL: r3(superTeoricoL), fibraKg: r3(fibraKg) }
}

/** "Lo filtrado: 40 camiones · 320 m³ · Super 12 L en 3 camiones · Fibra 96 kg" */
export function textoFiltrado(s: SumaFiltrado): string {
  const partes = [`${s.camiones} ${s.camiones === 1 ? "camión" : "camiones"}`, `${nf(s.m3, 1)} m³`]
  partes.push(s.superL > 0 ? `Super ${nf(s.superL, 1)} L en ${s.camionesSuper} ${s.camionesSuper === 1 ? "camión" : "camiones"}` : "Sin super cargado")
  if (s.fibraKg > 0) partes.push(`Fibra ${nf(s.fibraKg, 1)} kg`)
  return `Lo filtrado: ${partes.join(" · ")}`
}
