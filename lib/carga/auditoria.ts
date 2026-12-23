/**
 * Auditoría de carga (carga-planta.md 11, con 19.5 agua extra y 19.6 tiempos), y el emparejador (el "broker" de Loop)
 * que une con su remito las cargas que nacen en Indumix sin orden nuestra.
 */
import { TOLERANCIAS_BASE, digitos, normalizarPatente, type Grupo, type Salida } from "@/lib/carga/tipos"
import { textoPlanta } from "@/lib/carga/indumix"

export type MaterialAuditoria = {
  salida: Salida
  material_id: string | null
  nombre: string
  grupo: Grupo
  unidad: string
  receta_por_m3: number | null
  formula_por_m3: number | null
  teorico: number | null
  humedad_pct: number | null
  teorico_corregido: number | null
  real: number | null
}

export type CargaAuditoria = {
  id: string
  origen: "sistema" | "indumix" | "prueba"
  simulada: boolean
  estado: string
  contador: number | null
  inicio_at: string | null
  fin_at: string | null
  m3: number | null
  m3_cargados: number | null
  ciclos: number | null
  receta_numero: number | null
  /** la receta coincidía con la fórmula (sin contar el agua) cuando se cargó */
  receta_ok: boolean
  agua_distinta: boolean
  autorizada: boolean
  /** cómo terminó una parada: sale / completar / tirada */
  parada: string | null
  completa_carga_id: string | null
  materiales: MaterialAuditoria[]
  plantista: string | null
  patente_planta: string | null
  observacion_planta: string | null
  revisada: boolean
  /** "No es de un despacho" (prueba o descarte), marcada en /carga (spec 2026-12-17, 9.6.b) */
  sin_despacho?: boolean
  /** Lo programado elegido en /carga, esperando el remito del pedido (17/12) */
  programado?: boolean
  /** cuándo se creó (para saber si es de hoy cuando no tiene hora) */
  created_at?: string | null
  /** Intervención manual o corte durante la carga (lib/carga/manual.ts; Bautista, 23/12): el detalle en una línea */
  intervencion?: string | null
  /** El remito que dice el reporte de Indumix (Observación), si se leyó (spec 2026-12-23, 9.3) */
  remito_reporte?: string | null
}

export type DespachoAuditoria = {
  id: string
  remito: string | null
  remito_tipo: string | null
  patente: string | null
  /** hora en que se grabó (created_at) */
  despachado_at: string | null
  /** "Salió a las" (dispatch_date) */
  salio_at: string | null
  cliente: string
  obra: string
  formula: string
  m3: number
  anulado?: boolean
}

export type FilaAuditoria = {
  despacho: DespachoAuditoria | null
  cargas: CargaAuditoria[]
  extras: { litros: number; at: string; despues_de_terminar: boolean; usuario: string | null; origen?: string | null; carga_id?: string | null }[]
  salida_gps: string | null
  union: "por id" | "por remito (Observación)" | "por camión y hora" | "por hora y m³" | "elegido en la planta" | "por el programado" | "programado, espera remito" | "por reporte de Indumix" | "a mano" | "sin despacho" | null
}

export type Bandera = "sinRemito" | "sinCarga" | "difVol" | "desv" | "receta" | "aguaDist" | "aguaExtra" | "indumix" | "parada" | "simulada" | "noDespacho" | "esperaRemito" | "manual" | "reporteOtro"

export const NOMBRE_BANDERA: Record<Bandera, string> = {
  sinRemito: "Sin remito", sinCarga: "Sin carga", difVol: "Dif. volumen", desv: "Desviación", receta: "Receta distinta",
  aguaDist: "Agua distinta", aguaExtra: "Agua extra", indumix: "Desde Indumix", parada: "Parada", simulada: "Simulada",
  noDespacho: "No es de un despacho", esperaRemito: "Programado, espera remito",
  manual: "Intervención manual", reporteOtro: "Reporte: otro remito",
}

/** Lo pesado fuera de la tolerancia de pesaje contra el teórico corregido (cemento 1 %, áridos 2 %, agua y aditivos 3 %). */
export function desvio(m: Pick<MaterialAuditoria, "grupo" | "teorico_corregido" | "real">, tol: Record<Grupo, number> = TOLERANCIAS_BASE.pesaje): boolean {
  const tc = Number(m.teorico_corregido || 0)
  if (!(tc > 0) || m.real == null) return false
  return Math.abs(Number(m.real) - tc) > tol[m.grupo] * tc + 1e-9
}

const m3DeCargas = (cs: CargaAuditoria[]) => cs.reduce((s, c) => s + Number(c.m3_cargados ?? c.m3 ?? 0), 0)
const MIN = 60_000

/**
 * Banderas de una fila. `ahora` sirve para "sin remito": la carga terminada hace más de 30 min sin despacho unido.
 * Las de "sin carga" las pone quien arma las filas solo para los días con el puente conectado.
 */
export function banderas(f: FilaAuditoria, ahora: number, tol?: Record<Grupo, number>): Bandera[] {
  const b: Bandera[] = []
  const cs = f.cargas
  const principal = cs[0] || null
  if (!f.despacho && principal?.sin_despacho) b.push("noDespacho")
  // Lo programado elegido en la planta que espera el remito del pedido: su propia etiqueta, no «Sin remito»
  else if (!f.despacho && principal?.programado) b.push("esperaRemito")
  else if (!f.despacho && principal && principal.origen !== "prueba") {
    const fin = principal.fin_at ? new Date(principal.fin_at).getTime() : null
    if (fin == null || ahora - fin > 30 * MIN) b.push("sinRemito")
  }
  if (f.despacho && !f.despacho.anulado && !cs.length) b.push("sinCarga")
  const termino = cs.filter((c) => c.estado === "terminada" || c.estado === "parada" || c.estado === "leida" || c.estado === "ya_cargada_indumix")
  if (f.despacho && termino.length && !cs.some((c) => c.parada === "completar" && !cs.some((x) => x.completa_carga_id === c.id && x.estado === "terminada"))) {
    if (Math.abs(m3DeCargas(termino) - f.despacho.m3) > 0.1) b.push("difVol")
  }
  if (cs.some((c) => !c.parada && c.materiales.some((m) => desvio(m, tol)))) b.push("desv")
  if (cs.some((c) => !c.receta_ok || c.autorizada)) b.push("receta")
  if (cs.some((c) => c.agua_distinta)) b.push("aguaDist")
  if (f.extras.length) b.push("aguaExtra")
  if (cs.some((c) => c.origen === "indumix")) b.push("indumix")
  if (cs.some((c) => c.parada)) b.push("parada")
  if (cs.some((c) => c.simulada)) b.push("simulada")
  if (cs.some((c) => c.intervencion)) b.push("manual")
  // El reporte de Indumix dice otro remito que el despacho unido (spec 2026-12-23, 9.3)
  if (f.despacho && cs.some((c) => c.remito_reporte && digitos(c.remito_reporte) && digitos(c.remito_reporte) !== digitos(f.despacho!.remito))) b.push("reporteOtro")
  return b
}

type AguaExtraFila = { litros: number; origen?: string | null; carga_id?: string | null; despues_de_terminar?: boolean | null }

/**
 * El agua extra sin contarla dos veces (revisión del puente v4, M7): la misma agua puede estar anotada por el sistema
 * (origen «sistema», la pulsada de /carga) y por el reporte de Indumix (`CAguaExt`, origen «indumix_reporte»). Si una
 * carga tiene la del reporte, vale esa (la pesó Indumix) y de las otras solo queda la de después de terminar (el reporte
 * se lee al terminar la carga). Sin `carga_id` se toma como una sola carga.
 */
export function aguaExtraSinDoble<T extends AguaExtraFila>(extras: T[]): T[] {
  const conReporte = new Set(extras.filter((x) => x.origen === "indumix_reporte").map((x) => x.carga_id ?? ""))
  return extras.filter((x) => x.origen === "indumix_reporte" || !conReporte.has(x.carga_id ?? "") || !!x.despues_de_terminar)
}

/**
 * Las filas de `cargas_agua_extra` de unas cargas, como las usa la Auditoría (con `origen` y `carga_id`, para que
 * `aguaExtraSinDoble` pueda descartar la del sistema cuando está la del reporte; I-B de la revisión).
 */
export function extrasDeCargas(filas: { carga_id?: string | null; litros: unknown; at: string; despues_de_terminar?: boolean | null; usuario?: string | null; origen?: string | null }[], cargaIds: string[]): FilaAuditoria["extras"] {
  return (filas || []).filter((x) => !!x.carga_id && cargaIds.includes(x.carga_id)).map((x) => ({
    litros: Number(x.litros), at: x.at, despues_de_terminar: !!x.despues_de_terminar, usuario: x.usuario ?? null, origen: x.origen ?? null, carga_id: x.carga_id ?? null,
  }))
}

/** Litros de agua extra de una lista, sin contar dos veces la del sistema y la del reporte (`aguaExtraSinDoble`). */
export const litrosAguaExtra = (extras: AguaExtraFila[]): number => aguaExtraSinDoble(extras).reduce((s, x) => s + Math.max(0, Number(x.litros) || 0), 0)

/**
 * Agua real y A/C de una carga con los materiales del reporte (spec 2026-12-23, 9.4):
 * - agua dosificada = C del agua + agua extra (`CAguaExt` del reporte o la cargada a mano, en `cargas_agua_extra`; sin
 *   contarla dos veces: `aguaExtraSinDoble`);
 * - agua de los áridos según Indumix = Σ C_árido × H/(100 + H), con la humedad de Indumix de cada árido;
 * - cemento real = C de las roscas;
 * - A/C de planta = (agua dosificada + agua de los áridos) / cemento real;
 * - A/C con la humedad medida (`medida`, la del acopio del día): igual con la humedad medida, solo si todos los áridos
 *   pesados tienen medición. Es estimado (humedad medida una vez por día, sin absorción).
 * null si no hay agua pesada (sin reporte o mapa sin confirmar).
 */
export function aguaDeCarga(
  materiales: Pick<MaterialAuditoria, "salida" | "grupo" | "real" | "humedad_pct">[],
  extras: AguaExtraFila[],
  medida?: Partial<Record<Salida, number | null>> | null,
): { agua: number; extra: number; dosificada: number; aridos: number | null; cemento: number; ac_planta: number | null; ac_medida: number | null } | null {
  const ag = materiales.filter((m) => m.grupo === "agua" && m.real != null)
  if (!ag.length) return null
  const agua = ag.reduce((s, m) => s + Number(m.real), 0)
  const extra = litrosAguaExtra(extras)
  const dosificada = agua + extra
  const cemento = materiales.filter((m) => m.grupo === "cemento" && m.real != null).reduce((s, m) => s + Number(m.real), 0)
  const ar = materiales.filter((m) => m.grupo === "arido" && Number(m.real) > 0)
  const deAridos = (h: (m: (typeof ar)[number]) => number | null | undefined): number | null => {
    let t = 0
    for (const m of ar) { const x = h(m); if (x == null || !Number.isFinite(Number(x))) return null; t += Number(m.real) * Number(x) / (100 + Number(x)) }
    return t
  }
  const aridos = deAridos((m) => m.humedad_pct)
  const r2 = (x: number) => Math.round(x * 100) / 100
  const ac = (h: number | null) => (cemento > 0 && h != null ? r2((dosificada + h) / cemento) : null)
  const aridosMedida = medida && ar.length ? deAridos((m) => medida[m.salida]) : null
  return { agua, extra, dosificada, aridos: aridos == null ? null : Math.round(aridos * 10) / 10, cemento, ac_planta: ac(aridos ?? (ar.length ? null : 0)), ac_medida: aridosMedida == null ? null : ac(aridosMedida) }
}

/**
 * Tiempos de planta con la secuencia A (19.6 y 21/10 · 5), en minutos:
 * - espera en cola: del despacho (la hora fija del remito, created_at) al inicio de la carga;
 * - tiempo de carga: inicio → fin (si se completó con otra carga, hasta el fin de la última);
 * - espera hasta salir: fin de la carga → salida de la planta por GPS.
 */
export function tiempos(f: Pick<FilaAuditoria, "cargas" | "salida_gps"> & { despacho?: Pick<DespachoAuditoria, "despachado_at"> | null }): { colaMin: number | null; cargaMin: number | null; esperaSalidaMin: number | null } {
  const c = f.cargas.find((x) => x.inicio_at && x.fin_at) || f.cargas.find((x) => x.inicio_at) || null
  const ini = c?.inicio_at ? new Date(c.inicio_at).getTime() : null
  const fin = f.cargas.reduce<number | null>((m, x) => (x.fin_at ? Math.max(m ?? 0, new Date(x.fin_at).getTime()) : m), null)
  const sal = f.salida_gps ? new Date(f.salida_gps).getTime() : null
  const desp = f.despacho?.despachado_at ? new Date(f.despacho.despachado_at).getTime() : null
  return {
    colaMin: desp != null && ini != null && ini >= desp - MIN ? (ini - desp) / MIN : null,
    cargaMin: ini != null && fin != null ? (fin - ini) / MIN : null,
    esperaSalidaMin: fin != null && sal != null && sal >= fin - MIN ? (sal - fin) / MIN : null,
  }
}

export type Candidato = { id: string; remito: string | null; patente: string | null; at: number; tipo?: string | null }

/** "R 886", "X0886", "886" → tipo R/X si lo dice (null si no). */
export function tipoDeObservacion(t: string | null | undefined): "R" | "X" | null {
  const m = String(t ?? "").toUpperCase().match(/(?:^|[^A-Z])([RX])\s*-?\s*\d/)
  return m ? (m[1] as "R" | "X") : null
}

/**
 * Emparejador: une una carga hecha en Indumix (sin orden nuestra) con un despacho o una orden de la cola.
 * 1. por el remito escrito en "Observación" (solo dígitos: "0886" = "886"). Si hay más de uno con esos dígitos (la
 *    serie R y la X se pisan), prefiere el del mismo tipo (si la Observación dice "R" o "X"), después el del mismo
 *    camión y después el más cercano en la hora;
 * 2. si no, por camión (patente normalizada, "AA 303 CC" = "AA303CC") y hora: la carga terminó entre 30 min antes y
 *    2 h después del despacho (con la secuencia A el despacho va primero). Se queda con el más cercano.
 */
export function emparejar(
  carga: { observacion: string | null; patente: string | null; fin: number | null },
  candidatos: Candidato[],
): { id: string; union: "por remito (Observación)" | "por camión y hora" } | null {
  // Los rótulos por defecto de Indumix («Observacion», «Camion») son vacíos (spec 2026-12-17, D11)
  const obs = digitos(textoPlanta(carga.observacion))
  const pat = normalizarPatente(textoPlanta(carga.patente))
  if (obs) {
    const tipo = tipoDeObservacion(carga.observacion)
    const cand = candidatos.filter((x) => x.remito && digitos(x.remito) === obs)
    const puntos = (x: Candidato) => (tipo && (x.tipo || tipoDeObservacion(x.remito)) === tipo ? 2 : 0) + (pat && mismaPatente(pat, x.patente) ? 1 : 0)
    const dist = (x: Candidato) => (carga.fin != null ? Math.abs(carga.fin - x.at) : 0)
    const c = [...cand].sort((a, b) => puntos(b) - puntos(a) || dist(a) - dist(b))[0]
    if (c) return { id: c.id, union: "por remito (Observación)" }
  }
  if (pat && carga.fin != null) {
    const enVentana = candidatos
      .filter((x) => mismaPatente(pat, x.patente) && carga.fin! >= x.at - 30 * MIN && carga.fin! <= x.at + 120 * MIN)
      .sort((a, b) => Math.abs(carga.fin! - a.at) - Math.abs(carga.fin! - b.at))
    if (enVentana[0]) return { id: enVentana[0].id, union: "por camión y hora" }
  }
  return null
}

/**
 * ¿La patente escrita en Indumix es la del camión? Igual, o el principio de la patente con al menos 5 caracteres y 3
 * números: en la planta escriben «AA - 303» para el AA303CC (17/12).
 */
export function mismaPatente(escrita: string | null | undefined, patente: string | null | undefined): boolean {
  const a = normalizarPatente(escrita), b = normalizarPatente(patente)
  if (!a || !b) return false
  if (a === b) return true
  return a.length >= 5 && (a.match(/\d/g) || []).length >= 3 && b.startsWith(a)
}

export type CandidatoHora = { id: string; at: number; m3: number | null; formula_id?: string | null }

/**
 * Respaldo automático (spec 2026-12-17, 9.4.3): planta + hora + m³, cuando Indumix no trae remito ni patente.
 * - Candidatos: la carga terminó entre 60 min antes y 2 h después del despacho (la misma convención que la ventana
 *   de patente de `emparejar`, que era −30 min; con la planta en A se ensancha "hacia atrás" a −60 min: el plantista
 *   despacha en la tablet y carga en Indumix sin orden fija). Es decir, despacho entre `fin − 2 h` y `fin + 60 min`.
 *   Si la carga tiene m³, solo los de
 *   |m³ despacho − m³ carga| ≤ 0,1.
 * - Si se conoce la fórmula de la receta, se prefieren los de esa fórmula.
 * - Se une con el más cercano en hora SOLO si es el único, o si su distancia es menor que la mitad de la del segundo.
 *   Si no, no se une y devuelve los posibles (para "¿Qué camión es?").
 */
export function emparejarPorHora(
  carga: { fin: number | null; m3: number | null; formula_id?: string | null },
  candidatos: CandidatoHora[],
): { id: string | null; union: "por hora y m³" | null; posibles: string[] } {
  if (carga.fin == null) return { id: null, union: null, posibles: [] }
  const fin = carga.fin
  let c = candidatos.filter((x) => x.at >= fin - 120 * MIN && x.at <= fin + 60 * MIN)
  if (carga.m3 != null) c = c.filter((x) => x.m3 != null && Math.abs(Number(x.m3) - Number(carga.m3)) <= 0.1 + 1e-9)
  if (carga.formula_id && c.some((x) => x.formula_id === carga.formula_id)) c = c.filter((x) => x.formula_id === carga.formula_id)
  const orden = [...c].sort((a, b) => Math.abs(fin - a.at) - Math.abs(fin - b.at))
  const posibles = orden.map((x) => x.id)
  if (!orden.length) return { id: null, union: null, posibles }
  if (orden.length === 1 || Math.abs(fin - orden[0].at) < Math.abs(fin - orden[1].at) / 2) return { id: orden[0].id, union: "por hora y m³", posibles }
  return { id: null, union: null, posibles }
}

/** Resumen del agua extra (19.5): total, camiones, después de terminar, y por fórmula, camión y plantista. */
export function resumenAguaExtra(filas: FilaAuditoria[]) {
  const con = filas.filter((f) => f.extras.length)
  const litros = (f: FilaAuditoria) => litrosAguaExtra(f.extras)
  const agrupar = (clave: (f: FilaAuditoria) => string) => {
    const m = new Map<string, number>()
    for (const f of con) m.set(clave(f), (m.get(clave(f)) || 0) + litros(f))
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }
  return {
    total: con.reduce((s, f) => s + litros(f), 0),
    camiones: new Set(con.map((f) => f.despacho?.patente || f.cargas[0]?.patente_planta || "?")).size,
    despues: con.reduce((s, f) => s + aguaExtraSinDoble(f.extras).filter((e) => e.despues_de_terminar).reduce((a, e) => a + Number(e.litros || 0), 0), 0),
    porFormula: agrupar((f) => f.despacho?.formula || "—"),
    porCamion: agrupar((f) => f.despacho?.patente || f.cargas[0]?.patente_planta || "—"),
    porPlantista: agrupar((f) => f.cargas[0]?.plantista || "—"),
  }
}
