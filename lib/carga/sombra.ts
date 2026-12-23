/**
 * Modo sombra de la etapa B (docs/specs/2026-12-23-carga-sombra.md). Puro: sin React ni Supabase (se prueba con
 * `node --test`).
 *
 * El sistema NO escribe nada en Indumix. Al arrancar cada carga se saca una «foto» de lo que la etapa B hubiera escrito
 * por cada orden posible (4.1) y, al vuelo, se compara campo por campo lo que el sistema hubiera escrito (S), lo que
 * tenía Indumix (I) y la verdad (V: el remito con el que quedó unida la carga, con evidencia independiente) (4.4).
 *
 * Decisiones de Bautista (23/12): B toma la orden solo de la «Próxima carga» elegida en /carga (12.1); exige el remito
 * (12.2); el contenido de la receta se controla solo cuando haya recetas leídas (12.3); Observación = solo el número
 * del remito (12.4); Cliente = el cliente cortado a 20 (12.5); la segunda tanda no se escribe sola (12.7); la Tolva 1
 * solo avisa (12.9).
 */
import { mismaPatente } from "@/lib/carga/auditoria"
import { diaAR, textoPlanta } from "@/lib/carga/indumix"
import { controlReceta, recetaFresca, recetaPorContenido, type AsignacionReceta, type RecetaPorContenido } from "@/lib/carga/receta"
import { digitos, normalizarPatente, patenteParaPlanta, type FormulaSistema, type MaterialSistema, type RecetaPlanta, type SalidaMapa, type Tolerancias } from "@/lib/carga/tipos"

const MIN = 60_000
const HORA = 60 * MIN

/** Versión de las reglas de la foto (2: controles como código). Las de una versión anterior cuentan «sin datos». */
export const VERSION_SOMBRA = 2
/** m³: diferencia que todavía es «igual» */
export const TOL_M3 = 0.05
/** Segundos mínimos entre «se puede escribir» y el arranque */
export const VENTANA_MIN_S = 20
/** Una foto calculada más de 60 s después del arranque (cola sin internet) no cuenta */
export const TARDIA_S = 60
/** Segunda tanda: arranca hasta 15 min después del fin de la anterior */
export const PARTIDA_MIN = 15
/** Largos máximos de los textos de Indumix (provisorios: a confirmar en la prueba con planta parada) */
export const LARGOS_INDUMIX = { cliente: 20, camion: 12, observacion: 20 } as const
export const MAX_COLA = 40
/** Tope de la foto guardada (con las órdenes compactas entran las 40 de la cola con holgura) */
export const MAX_FOTO_BYTES = 32 * 1024
/** Capacidad del camión cuando no hay dato */
export const CAPACIDAD_DEFECTO = 8
/** Despachos de la cola: creados hasta 3 h antes del arranque */
export const COLA_ANTES_MS = 3 * HORA
/** Lo programado de la cola: con hora hasta 2 h después del arranque */
export const PROGRAMADO_HASTA_MS = 2 * HORA
/** Una receta editada en Indumix en las últimas 24 h frena */
export const EDITADA_MS = 24 * HORA
/** Criterio para la prueba con planta parada (4.5) */
export const CRITERIO = { dias: 5, medidasDia: 10, sinDatosMax: 0.05, medidasRacha: 60 } as const

// ───────────────────────────── Textos para Indumix ─────────────────────────────

/**
 * Un texto como iría a Indumix: mayúsculas, sin tildes, «ñ» → «N», solo `[A-Z0-9 .,/-]`, espacios simples, cortado a
 * `max`. `perdio`: se sacó algún carácter que no era una tilde; `corto`: se cortó.
 */
export function textoParaIndumix(t: string | null | undefined, max: number): { texto: string; perdio: boolean; corto: boolean } {
  const base = String(t ?? "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  const limpio = base.replace(/[^A-Z0-9 .,/-]/g, "")
  const perdio = limpio.length !== base.length
  const junto = limpio.replace(/\s+/g, " ").trim()
  const corto = junto.length > max
  return { texto: corto ? junto.slice(0, max).trim() : junto, perdio, corto }
}

// ───────────────────────────── Tipos de la foto ─────────────────────────────

export type ResControl = "ok" | "freno" | "aviso" | "no_evaluable"
export type Control = { r: ResControl; t?: string }
/**
 * Un control como se GUARDA en la foto: «f» (freno), «a» (aviso) o «n» (no evaluable), y «:texto» solo cuando el texto
 * no se puede rearmar con la orden (lleva números o nombres). El texto se arma al mostrar (`controlesDe`).
 */
export type CodigoControl = string
export type ClaveOrden = "remito" | "receta_mapa" | "receta_editada" | "receta_huella" | "tolva_1" | "m3_rango" | "m3_pedido" | "camion" | "textos" | "gps"
export type ClavePlanta = "planta_libre" | "ventana"
export type ClaveControl = ClaveOrden | ClavePlanta

export const NOMBRE_CONTROL: Record<ClaveControl, string> = {
  remito: "Remito", receta_mapa: "Número de receta", receta_editada: "Receta sin editar", receta_huella: "Contenido de la receta", tolva_1: "Tolva 1",
  m3_rango: "m³ del camión", m3_pedido: "m³ del pedido", camion: "Camión", textos: "Textos", gps: "GPS en la planta",
  planta_libre: "Planta libre", ventana: "Tiempo para escribir",
}
export const ORDEN_CONTROLES: ClaveControl[] = ["remito", "receta_mapa", "receta_editada", "receta_huella", "tolva_1", "m3_rango", "m3_pedido", "camion", "textos", "gps", "planta_libre", "ventana"]

/** Lo que B escribiría en Indumix */
export type Escribe = { receta: number | null; m3: number | null; cliente: string; camion: string; observacion: string }

export type OrdenSombra = {
  /** clave: "d:<despacho>", "v:<viaje>" o "p:<pedido>" (en la foto guardada el id no se repite: ver `compactarFoto`) */
  k: string
  tipo: "despacho" | "viaje" | "pedido"
  dispatch_id?: string | null
  viaje_id?: string | null
  pedido_id?: string | null
  remito?: string | null
  remito_tipo?: string | null
  /** alta del despacho (o la hora de lo programado) */
  at: string | null
  formula_id: string | null
  formula?: string | null
  /** la fórmula no estaba en el mapa y el número salió «por contenido igual» a esta (código de la fórmula del mapa) */
  igual?: string | null
  mixer_id: string | null
  escribe: Escribe
  /** controles de la orden que NO dieron ok, como código (los que faltan, ok o iguales para toda la foto) */
  c: Partial<Record<ClaveOrden, CodigoControl>>
}

export type FotoSombra = {
  v: number
  inicio_at: string
  calculada_at: string
  tardia: boolean
  contador: number | null
  /** la selección del carga_nueva (sin rótulos) */
  indumix: { receta: number | null; m3: number | null; cliente: string | null; camion: string | null; observacion: string | null }
  /** la «Próxima carga» vigente al arrancar */
  elegida: { carga_id: string; dispatch_id: string | null; pedido_id: string | null; viaje_id: string | null; at: string; por: string | null } | null
  cola: OrdenSombra[]
  /** clave de la primera de la cola */
  fifo: string | null
  planta: { anterior: { carga_id: string; contador: number | null; fin_at: string | null; por: string | null } | null; libre_desde: string | null; ventana_s: number | null }
  /** números con `receta_editada` en las 24 h antes del arranque */
  recetas_editadas: number[]
  /** ¿había alguna receta de la planta leída? (sin eso, el contenido no se controla: 12.3) */
  recetas_leidas: boolean
  /** ¿había mapa de la Tolva 1 (una salida con alternativas)? Sin eso, `tolva_1` no se evalúa en ninguna orden */
  tolva_mapa?: boolean
  /** órdenes que no entraron en la foto (más de 40 o más de 32 KB) */
  recortada?: number
}

/** Una foto calculada más de 60 s después del arranque: no se calcula, solo queda anotada (cuenta como «sin datos»). */
export type FotoTardia = { v: number; inicio_at: string; calculada_at: string; tardia: true; contador: number | null }
export type FotoGuardada = FotoSombra | FotoTardia

// ───────────────────────────── Órdenes y sus controles (4.1 y 4.3) ─────────────────────────────

/** Lo que hace falta para controlar una orden (lo arma el servidor al sacar la foto). */
export type ContextoOrden = {
  inicio: number
  /** fórmula → número de receta de la planta (puesto_recetas) */
  mapa: Map<string, number>
  /**
   * Las filas de puesto_recetas con su tipo: para la fórmula que no está en el mapa se busca una receta fija con el
   * mismo contenido (`recetaPorContenido`). Sin esto, no se busca.
   */
  asignaciones?: AsignacionReceta[]
  /** recetas editadas en Indumix: número y hora */
  editadas: { receta: number; at: string }[]
  /** recetas leídas de la planta (vacío con el puente v2) */
  recetas: (Pick<RecetaPlanta, "numero" | "salidas"> & { nombre?: string | null; primera_lectura_at?: string; ultima_lectura_at?: string })[]
  formulas: Map<string, FormulaSistema>
  salidas: SalidaMapa[]
  materiales: MaterialSistema[]
  tolerancias?: Tolerancias
}

export type DespachoOrden = {
  id: string
  remito: string | null
  remito_tipo?: string | null
  created_at: string
  quantity_m3: number | null
  mixer_id: string | null
  formula_id: string | null
  scheduled_dispatch_id?: string | null
  patente: string | null
  capacidad: number | null
  cliente: string | null
  /** m³ del pedido (para `m3_pedido`) */
  m3_pedido: number | null
}

export type ProgramadoOrden = {
  tipo: "viaje" | "pedido"
  viaje_id: string | null
  pedido_id: string
  hora: string | null
  /** m³ del viaje; del pedido, null (se calcula con el pendiente) */
  m3: number | null
  pendiente: number | null
  m3_por_viaje?: number | null
  mixer_id: string | null
  patente: string | null
  capacidad: number | null
  formula_id: string | null
  cliente: string | null
}

const r2 = (x: number) => Math.round(x * 100) / 100

function escribeDe(o: { formula_id: string | null; m3: number | null; cliente: string | null; patente: string | null; remito: string | null }, ctx: ContextoOrden) {
  const cli = textoParaIndumix(o.cliente, LARGOS_INDUMIX.cliente)
  const cam = textoParaIndumix(o.patente ? patenteParaPlanta(o.patente) : "", LARGOS_INDUMIX.camion)
  const obs = textoParaIndumix(o.remito ?? "", LARGOS_INDUMIX.observacion)
  const delMapa = o.formula_id ? ctx.mapa.get(o.formula_id) ?? null : null
  const rc = o.formula_id && delMapa == null ? porContenido(o.formula_id, ctx) : null
  const escribe: Escribe = {
    receta: delMapa ?? rc?.numero ?? null,
    m3: o.m3, cliente: cli.texto, camion: cam.texto, observacion: o.remito ? obs.texto : "",
  }
  return { escribe, cli, cam, obs, rc }
}

/** Fórmula fuera del mapa: la receta fija con el mismo contenido (null si no hay con qué buscar). */
function porContenido(formulaId: string, ctx: ContextoOrden): RecetaPorContenido | null {
  if (!ctx.asignaciones?.length || !ctx.recetas.length) return null
  return recetaPorContenido({
    formula: ctx.formulas.get(formulaId) || null, asignaciones: ctx.asignaciones, recetas: ctx.recetas, formulaDe: (id) => ctx.formulas.get(id),
    salidas: ctx.salidas, materiales: ctx.materiales, tolerancias: ctx.tolerancias,
  })
}

const COD: Record<ResControl, string> = { freno: "f", aviso: "a", no_evaluable: "n", ok: "" }
const RES: Record<string, ResControl> = { f: "freno", a: "aviso", n: "no_evaluable" }
/** El código de un control: «f», «a» o «n», con «:texto» si hace falta */
const cod = (r: ResControl, t?: string): CodigoControl => `${COD[r]}${t ? `:${t}` : ""}`

/**
 * Controles de una orden (4.3), como código. Devuelve solo los que no dieron ok. No guarda lo que se rearma con la
 * foto: receta sin número, recetas sin leer (12.3) y Tolva 1 sin mapa (ver `controlesDe`).
 */
export function controlesOrden(o: {
  tipo: OrdenSombra["tipo"]; remito: string | null; formula_id: string | null; patente: string | null; capacidad: number | null; m3: number | null; limiteM3: number | null; cliente: string | null
}, escribe: Escribe, ctx: ContextoOrden, rc?: RecetaPorContenido | null): Partial<Record<ClaveOrden, CodigoControl>> {
  const c: Partial<Record<ClaveOrden, CodigoControl>> = {}
  // remito: B exige el despacho (12.2)
  if (o.tipo !== "despacho" || !o.remito) c.remito = "f"
  // número de receta
  const n = escribe.receta
  // (sin número: la fórmula no está en el mapa y no hay UNA receta fija igual; con más de una, el texto lo dice)
  if (n == null) c.receta_mapa = rc?.motivo === "varias" ? cod("freno", `Más de una receta igual (${rc.candidatos.join(", ")}): asignala a mano`) : "f"
  // receta editada en las últimas 24 h (sin número: se rearma)
  if (n != null && ctx.editadas.some((e) => e.receta === n && Date.parse(e.at) <= ctx.inicio && ctx.inicio - Date.parse(e.at) <= EDITADA_MS)) c.receta_editada = "f"
  // contenido de la receta: solo con recetas leídas (12.3). Sin ninguna leída o sin número: se rearma
  const formula = o.formula_id ? ctx.formulas.get(o.formula_id) || null : null
  if (ctx.recetas.length && n != null) {
    const receta = ctx.recetas.find((r) => r.numero === n) || null
    const vieja = receta ? noFresca(receta, n, ctx) : null
    // El número salió de «contenido igual» con una lectura que no está fresca: tampoco se puede afirmar que es igual (I7)
    if (vieja && rc?.numero === n && rc.igual_a) c.receta_mapa = cod("no_evaluable", `Receta ${n} igual a ${rc.igual_a.code}, pero ${vieja.charAt(0).toLowerCase()}${vieja.slice(1)}`)
    if (!receta) c.receta_huella = "n"
    else if (vieja) c.receta_huella = cod("no_evaluable", vieja)
    else if (!formula) c.receta_huella = cod("no_evaluable", "No se encontró la fórmula")
    else {
      const ctl = controlReceta({ numero: n, receta, formula, salidas: ctx.salidas, materiales: ctx.materiales, tolerancias: ctx.tolerancias })
      if (ctl.frenaReceta) c.receta_huella = cod("freno", ctl.items.find((i) => i.clave === "receta")?.texto || undefined)
      else if (ctl.aguaDistinta) c.receta_huella = "a"
    }
  }
  // Tolva 1: solo aviso (12.9). Sin mapa: se rearma con la foto
  if (hayMapaTolva(ctx.salidas)) {
    const t1 = controlTolva(formula, ctx.salidas, ctx.materiales)
    if (t1.r !== "ok") c.tolva_1 = cod(t1.r, t1.r === "aviso" ? t1.t : undefined)
  }
  // m³
  const cap = o.capacidad && o.capacidad > 0 ? o.capacidad : CAPACIDAD_DEFECTO
  if (o.m3 == null || !(o.m3 > 0)) c.m3_rango = "f"
  else if (o.m3 > cap + 1e-9) c.m3_rango = cod("freno", `${m3t(o.m3)} m³ en un camión de ${m3t(cap)}`)
  if (o.limiteM3 == null) c.m3_pedido = "n"
  else if (o.m3 != null && o.m3 > o.limiteM3 + 1e-6) c.m3_pedido = cod("freno", o.tipo === "despacho" ? `${m3t(o.m3)} m³, más que el pedido (${m3t(o.limiteM3)})` : `${m3t(o.m3)} m³, más que lo pendiente (${m3t(o.limiteM3)})`)
  // camión
  if (!normalizarPatente(o.patente)) c.camion = "f"
  // textos (el cliente acortado solo avisa y se rearma con lo que se escribiría)
  const t = controlTextos({ remito: o.remito, patente: o.patente, cliente: o.cliente })
  if (t.r === "freno") c.textos = cod("freno", t.t)
  else if (t.r === "aviso") c.textos = "a"
  // GPS: se evalúa al vuelo con los viajes del GPS (veredicto)
  return c
}

/**
 * Puente v4 (spec 2026-12-23, 16): la receta leída cuenta para `receta_huella` (y para el número «por contenido igual»)
 * solo si está fresca a la hora del arranque (`recetaFresca`: leída ≤ 60 min antes y sin editar después). Si no, el
 * motivo («no evaluable»). Sin horas de lectura no se sabe cuándo se leyó: «no evaluable» (I7).
 */
function noFresca(receta: ContextoOrden["recetas"][number], n: number, ctx: ContextoOrden): string | null {
  if (!receta.primera_lectura_at || !receta.ultima_lectura_at) return "No se sabe cuándo se leyó la receta"
  const r = recetaFresca([{ numero: n, primera_lectura_at: receta.primera_lectura_at, ultima_lectura_at: receta.ultima_lectura_at }], ctx.editadas.map((e) => ({ numero: e.receta, at: e.at })), n, new Date(ctx.inicio).toISOString())
  return r.fresca ? null : r.motivo || "Receta sin leer hace poco"
}

const m3t = (x: number) => String(r2(x)).replace(".", ",")
const hayMapaTolva = (salidas: SalidaMapa[]) => salidas.some((s) => s.alternativas?.length)

/** Texto de un control guardado sin texto (se arma al mostrar) */
const TEXTO_CONTROL: Record<ClaveOrden, Partial<Record<ResControl, (o: OrdenSombra) => string>>> = {
  remito: { freno: () => "Sin remito: primero se despacha" },
  receta_mapa: { freno: () => "Fórmula sin receta en la planta" },
  receta_editada: { freno: (o) => `La receta ${o.escribe.receta} se editó en Indumix en las últimas 24 h` },
  receta_huella: { no_evaluable: (o) => `La receta ${o.escribe.receta} no está entre las leídas`, freno: () => "La receta no coincide con la fórmula", aviso: () => "Agua de la receta distinta (no frena)" },
  tolva_1: { no_evaluable: () => "No se encontró la fórmula", aviso: () => "La Tolva 1 no tiene la piedra que pide la fórmula" },
  m3_rango: { freno: (o) => (o.escribe.m3 == null ? "Sin m³" : "Más m³ que la capacidad del camión") },
  m3_pedido: { no_evaluable: () => "Sin el pedido", freno: () => "Más m³ que el pedido" },
  camion: { freno: () => "La orden no tiene camión" },
  textos: { aviso: (o) => `El cliente se acorta («${o.escribe.cliente}»)`, freno: () => "Un texto no entra igual en Indumix" },
  gps: {},
}

/**
 * Los controles de una orden con su texto, para mostrar y para «B habría…». Rearma los que no se guardan: receta sin
 * número, recetas sin leer (12.3) y Tolva 1 sin mapa.
 */
export function controlesDe(o: OrdenSombra, foto?: Pick<FotoSombra, "recetas_leidas" | "tolva_mapa"> | null): Partial<Record<ClaveOrden, Control>> {
  const out: Partial<Record<ClaveOrden, Control>> = {}
  for (const [k, v] of Object.entries(o.c || {}) as [ClaveOrden, CodigoControl][]) {
    if (!v) continue
    const r = RES[v[0]]
    if (!r) continue
    const t = v.length > 2 && v[1] === ":" ? v.slice(2) : TEXTO_CONTROL[k]?.[r]?.(o)
    out[k] = t ? { r, t } : { r }
  }
  const sinNumero = o.escribe.receta == null
  // Número «por contenido igual»: ok, con la constancia de a qué fórmula del mapa es igual
  if (!out.receta_mapa && !sinNumero && o.igual) out.receta_mapa = { r: "ok", t: `Receta ${o.escribe.receta} · igual a ${o.igual}` }
  if (sinNumero && !out.receta_editada) out.receta_editada = { r: "no_evaluable", t: "Sin número de receta" }
  if (!out.receta_huella && (!foto?.recetas_leidas || sinNumero)) out.receta_huella = { r: "no_evaluable", t: !foto?.recetas_leidas ? "El puente no lee las recetas todavía" : "Sin número de receta" }
  if (!out.tolva_1 && !foto?.tolva_mapa) out.tolva_1 = { r: "no_evaluable", t: "Sin mapa de la Tolva 1" }
  return out
}

/** ¿Los textos entran en Indumix sin perder datos? Freno si se pierde algo del remito o de la patente; aviso si se acorta el cliente. */
export function controlTextos(o: { remito: string | null; patente: string | null; cliente: string | null }): Control {
  const motivos: string[] = []
  let freno = false
  if (o.remito) {
    const x = textoParaIndumix(o.remito, LARGOS_INDUMIX.observacion)
    if (x.perdio || x.corto || digitos(x.texto) !== digitos(o.remito)) { freno = true; motivos.push(`el remito «${o.remito}» no entra igual («${x.texto}»)`) }
  }
  if (o.patente) {
    const x = textoParaIndumix(patenteParaPlanta(o.patente), LARGOS_INDUMIX.camion)
    if (normalizarPatente(x.texto) !== normalizarPatente(o.patente)) { freno = true; motivos.push(`la patente no entra igual («${x.texto}»)`) }
  }
  let aviso = false
  if (o.cliente) {
    const x = textoParaIndumix(o.cliente, LARGOS_INDUMIX.cliente)
    if (x.perdio || x.corto) { aviso = true; motivos.push(`el cliente se acorta («${x.texto}»)`) }
  }
  if (freno) return { r: "freno", t: motivos.join(" · ") }
  if (aviso) return { r: "aviso", t: motivos.join(" · ") }
  return { r: "ok" }
}

/** Tolva 1 (o cualquier salida con alternativas): ¿tiene la piedra que pide la fórmula? */
export function controlTolva(formula: FormulaSistema | null, salidas: SalidaMapa[], materiales: MaterialSistema[]): Control {
  if (!formula) return { r: "no_evaluable", t: "No se encontró la fórmula" }
  const conAlt = salidas.filter((s) => s.alternativas?.length)
  if (!conAlt.length) return { r: "no_evaluable", t: "Sin mapa de la Tolva 1" }
  const pide = new Set(formula.materiales.filter((m) => m.cantidad > 0).map((m) => m.material_id))
  const nombre = (id: string | null) => (id ? materiales.find((m) => m.id === id)?.name || "?" : "vacía")
  for (const s of conAlt) {
    const quiere = s.alternativas!.find((a) => pide.has(a))
    if (quiere && quiere !== s.material_id) return { r: "aviso", t: `La fórmula pide ${nombre(quiere)} y la tolva tiene ${nombre(s.material_id)}` }
  }
  return { r: "ok" }
}

/** La orden de un despacho (4.1): receta del mapa, m³ del despacho, patente, remito como Observación. */
export function ordenDesdeDespacho(d: DespachoOrden, ctx: ContextoOrden): OrdenSombra {
  const m3 = d.quantity_m3 != null && Number(d.quantity_m3) > 0 ? Number(d.quantity_m3) : null
  const { escribe, rc } = escribeDe({ formula_id: d.formula_id, m3, cliente: d.cliente, patente: d.patente, remito: d.remito }, ctx)
  const c = controlesOrden({ tipo: "despacho", remito: d.remito, formula_id: d.formula_id, patente: d.patente, capacidad: d.capacidad, m3, limiteM3: d.m3_pedido, cliente: d.cliente }, escribe, ctx, rc)
  return limpiar({
    k: `d:${d.id}`, tipo: "despacho", dispatch_id: d.id, pedido_id: d.scheduled_dispatch_id ?? null, remito: d.remito, remito_tipo: d.remito_tipo ?? null,
    at: d.created_at, formula_id: d.formula_id, formula: ctx.formulas.get(d.formula_id || "")?.code ?? null, igual: rc?.igual_a?.code ?? null, mixer_id: d.mixer_id, escribe, c,
  })
}

/** La orden de lo programado (4.1): viaje con sus m³; pedido con min(pendiente, m³ por viaje u 8). Sin remito. */
export function ordenDesdeProgramado(p: ProgramadoOrden, ctx: ContextoOrden): OrdenSombra {
  const m3Pedido = p.pendiente != null ? Math.min(p.pendiente, Number(p.m3_por_viaje) || 8) : null
  const m3raw = p.tipo === "viaje" ? p.m3 : m3Pedido
  const m3 = m3raw != null && m3raw > 0 ? r2(m3raw) : null
  const { escribe, rc } = escribeDe({ formula_id: p.formula_id, m3, cliente: p.cliente, patente: p.patente, remito: null }, ctx)
  const c = controlesOrden({ tipo: p.tipo, remito: null, formula_id: p.formula_id, patente: p.patente, capacidad: p.capacidad, m3, limiteM3: p.pendiente, cliente: p.cliente }, escribe, ctx, rc)
  return limpiar({
    k: p.tipo === "viaje" ? `v:${p.viaje_id}` : `p:${p.pedido_id}`, tipo: p.tipo, viaje_id: p.viaje_id, pedido_id: p.pedido_id,
    at: p.hora, formula_id: p.formula_id, formula: ctx.formulas.get(p.formula_id || "")?.code ?? null, igual: rc?.igual_a?.code ?? null, mixer_id: p.mixer_id, escribe, c,
  })
}

/** Saca las claves nulas (la foto tiene que entrar en 32 KB). */
function limpiar(o: OrdenSombra): OrdenSombra {
  for (const k of Object.keys(o) as (keyof OrdenSombra)[]) if (o[k] == null) delete o[k]
  return o
}

/** ¿La «Próxima carga» elegida es esta orden? */
export function esLaElegida(e: FotoSombra["elegida"], o: Pick<OrdenSombra, "tipo" | "dispatch_id" | "viaje_id" | "pedido_id"> | null | undefined): boolean {
  if (!e || !o) return false
  if (e.dispatch_id) return o.tipo === "despacho" && o.dispatch_id === e.dispatch_id
  if (e.viaje_id) return o.tipo === "viaje" && o.viaje_id === e.viaje_id
  return !!e.pedido_id && o.tipo === "pedido" && o.pedido_id === e.pedido_id
}

/**
 * Controles de la planta (4.3), para una orden: `planta_libre` (la anterior terminó con «Fin» y 0 ciclos) y `ventana`
 * (segundos entre «se puede escribir» — lo último de: fin de la anterior, la elección, el alta del despacho — y el
 * arranque).
 */
export function controlesPlanta(foto: Pick<FotoSombra, "inicio_at" | "planta" | "elegida">, orden: OrdenSombra | null): Partial<Record<ClavePlanta, Control>> {
  const c: Partial<Record<ClavePlanta, Control>> = {}
  const ant = foto.planta.anterior
  if (!ant) c.planta_libre = { r: "ok", t: "Primera carga: planta libre" }
  else if (ant.por === "proceso_fin" && ant.fin_at && Date.parse(ant.fin_at) <= Date.parse(foto.inicio_at)) c.planta_libre = { r: "ok", t: `La N° ${ant.contador ?? "?"} terminó con «Fin»` }
  else c.planta_libre = { r: "freno", t: !ant.fin_at ? `No se vio el fin de la N° ${ant.contador ?? "?"}` : `La N° ${ant.contador ?? "?"} no terminó con «Fin» (${textoPor(ant.por)})` }
  const v = ventanaS(foto, orden)
  if (v == null) c.ventana = { r: "no_evaluable", t: "Sin hora para escribir" }
  else if (v < VENTANA_MIN_S) c.ventana = { r: "aviso", t: `${Math.max(0, Math.round(v))} s para escribir: B hubiera demorado el arranque` }
  else c.ventana = { r: "ok", t: `${Math.round(v)} s para escribir` }
  return c
}

export function textoPor(por: string | null | undefined): string {
  return por === "arranco_otra" ? "la cerró la carga siguiente" : por === "ciclos" ? "fin estimado por los ciclos" : por === "tiempo_de_carga" ? "fin por el tiempo de carga" : por || "sin dato"
}

/** Segundos entre «se puede escribir» y el arranque, para una orden. */
export function ventanaS(foto: Pick<FotoSombra, "inicio_at" | "planta" | "elegida">, orden: OrdenSombra | null): number | null {
  const ts: number[] = []
  if (foto.planta.libre_desde) ts.push(Date.parse(foto.planta.libre_desde))
  if (orden && esLaElegida(foto.elegida, orden) && foto.elegida?.at) ts.push(Date.parse(foto.elegida.at))
  if (orden?.tipo === "despacho" && orden.at) ts.push(Date.parse(orden.at))
  const ok = ts.filter(Number.isFinite)
  if (!ok.length) return null
  return (Date.parse(foto.inicio_at) - Math.max(...ok)) / 1000
}

/** La orden como se guarda: sin el id que ya está en la clave `k`. */
export function compactarOrden(o: OrdenSombra): OrdenSombra {
  const x = { ...o }
  if (x.tipo === "despacho") delete x.dispatch_id
  else if (x.tipo === "viaje") delete x.viaje_id
  else delete x.pedido_id
  return x
}

/** La orden leída de la base: con el id de su clave. */
export function expandirOrden(o: OrdenSombra): OrdenSombra {
  const id = o.k.slice(2)
  return o.tipo === "despacho" ? { ...o, dispatch_id: id } : o.tipo === "viaje" ? { ...o, viaje_id: id } : { ...o, pedido_id: id }
}

export const compactarFoto = (f: FotoSombra): FotoSombra => ({ ...f, cola: f.cola.map(compactarOrden) })
export const expandirFoto = (f: FotoSombra): FotoSombra => ({ ...f, cola: (f.cola || []).map(expandirOrden) })
/**
 * ¿La foto guardada se puede leer con estas reglas? Versión 2 o más y todos los controles como código (texto). Una
 * foto vieja (controles como objeto) daría «B escribe» sin sus frenos: cuenta «sin datos».
 */
export function fotoVigente(f: FotoSombra): boolean {
  if (!(Number(f?.v) >= VERSION_SOMBRA)) return false
  return (f.cola || []).every((o) => Object.values(o?.c || {}).every((x) => typeof x === "string"))
}

export const largoFoto = (f: FotoSombra) => new TextEncoder().encode(JSON.stringify(compactarFoto(f))).length

/**
 * Recorta la cola hasta que la foto (compacta) entre en `max` bytes, desde el final (nunca saca la elegida ni la
 * primera). Las que se sacan suman en `recortada`: una carga cuya orden no entró queda «sin datos», no «Sin orden».
 */
export function recortarFoto(f: FotoSombra, max = MAX_FOTO_BYTES): FotoSombra {
  let out = { ...f, cola: [...f.cola] }
  let quitadas = 0
  while (largoFoto(out) > max && out.cola.length > 1) {
    let i = out.cola.length - 1
    while (i > 0 && (esLaElegida(out.elegida, out.cola[i]) || out.cola[i].k === out.fifo)) i--
    if (i <= 0) break
    out.cola.splice(i, 1)
    quitadas++
    out = { ...out, recortada: (f.recortada || 0) + quitadas }
  }
  return out
}

// ───────────────────────────── Lo que tenía Indumix (4.2) ─────────────────────────────

export type ValorTipeado = { valor: string | null | undefined; at: string | null }
export type TextosEfectivos = {
  /** el último valor que no es corrido (null: «no se escribió») */
  valor: string | null
  valores: { valor: string; at: string | null; corrido: boolean }[]
  /** cuántas veces se corrigió (valores no corridos − 1) */
  correcciones: number
}

const igualTexto = (tipo: "patente" | "remito", a: string, b: string) =>
  tipo === "patente" ? mismaPatente(a, b) || mismaPatente(b, a) : !!digitos(a) && digitos(a) === digitos(b)

/**
 * Camión o remito que tenía Indumix para la carga N: la secuencia de valores (carga_nueva, cada datos_carga y el fin),
 * sin rótulos ni repetidos seguidos (sin mirar espacios ni guiones). Un valor igual al PRIMERO de la carga N+1 (y distinto del primero de N) es de N+1
 * (corrimiento): se tacha. Vale el último no corrido.
 */
export function textosEfectivos(secuencia: ValorTipeado[], primeroSiguiente: string | null | undefined, tipo: "patente" | "remito"): TextosEfectivos {
  const vals: { valor: string; at: string | null }[] = []
  for (const x of secuencia) {
    const v = textoPlanta(x.valor)
    if (!v) continue
    const ult = vals[vals.length - 1]
    // repetido seguido: comparado sin espacios ni guiones («AA-303» = «AA303»)
    if (ult && normalizarPatente(ult.valor) === normalizarPatente(v)) continue
    vals.push({ valor: v, at: x.at })
  }
  const sig = textoPlanta(primeroSiguiente)
  const primero = vals[0]?.valor ?? null
  const valores = vals.map((x) => ({ ...x, corrido: !!sig && !!primero && igualTexto(tipo, x.valor, sig) && !igualTexto(tipo, x.valor, primero) }))
  const buenos = valores.filter((x) => !x.corrido)
  return { valor: buenos.length ? buenos[buenos.length - 1].valor : null, valores, correcciones: Math.max(0, buenos.length - 1) }
}

/** El primer valor de una carga (el de su carga_nueva o, si no, el de su primer datos_carga). */
export function primerValor(secuencia: ValorTipeado[]): string | null {
  for (const x of secuencia) { const v = textoPlanta(x.valor); if (v) return v }
  return null
}

// ───────────────────────────── Segunda tanda (Partida) ─────────────────────────────

/**
 * ¿La carga N es la 2ª tanda de la N−1? Sí si una persona la unió como «completar» la N−1 (`completa_de`). Si no: N
 * sin despacho, misma receta, arranca hasta 15 min después del fin de N−1 y m³(N−1) + m³(N) = m³ del despacho de N−1
 * (± 0,1). Los m³ son los de la selección de Indumix.
 */
export function esSegundaTanda(
  ant: { id?: string | null; receta: number | null; fin_at: string | null; m3: number | null } | null,
  n: { receta: number | null; inicio_at: string | null; m3: number | null; dispatch_id: string | null; completa_de?: string | null },
  m3DespachoAnt: number | null,
): boolean {
  if (ant && n.completa_de) return !!ant.id && n.completa_de === ant.id
  if (!ant || n.dispatch_id || ant.receta == null || ant.receta !== n.receta || !ant.fin_at || !n.inicio_at || m3DespachoAnt == null) return false
  const dif = Date.parse(n.inicio_at) - Date.parse(ant.fin_at)
  if (!(dif >= -MIN && dif <= PARTIDA_MIN * MIN)) return false
  if (ant.m3 == null || n.m3 == null) return false
  return Math.abs(ant.m3 + n.m3 - m3DespachoAnt) <= 0.1 + 1e-9
}

// ───────────────────────────── El veredicto (4.4) ─────────────────────────────

export type ResCampo = "ok" | "planta" | "sistema" | "proceso" | "duda" | "a_explicar" | "otro"
export type Campo = "receta" | "m3" | "camion" | "remito" | "cliente"
export const CAMPOS: Campo[] = ["receta", "m3", "camion", "remito", "cliente"]
export type CausaExplicada = "planta" | "sistema" | "proceso" | "otro"
export const CAUSAS: CausaExplicada[] = ["planta", "sistema", "proceso", "otro"]
export type Explicacion = { campo: Campo; causa: CausaExplicada; nota: string | null; usuario: string | null; at: string }

export type Verdad = {
  dispatch_id: string
  remito: string | null
  remito_tipo?: string | null
  m3: number | null
  mixer_id: string | null
  patente: string | null
  formula_id: string | null
  formula?: string | null
  pedido_id: string | null
  /** el viaje que terminó en este despacho */
  viaje_id: string | null
  cliente: string | null
  /** alta del despacho: si es anterior al arranque y no estaba en la foto, es «a explicar» (no «Sin orden») */
  created_at?: string | null
}

export type ViajeGps = { mixer_id: string; llegada_previa: string | null; salida: string | null }

export type EntradaVeredicto = {
  carga: {
    id: string; contador: number | null; inicio_at: string | null; fin_at: string | null; m3: number | null; receta: number | null
    dispatch_id: string | null; sin_despacho: boolean; revisada: boolean; viaje_id?: string | null; created_at?: string | null
  }
  foto: FotoSombra | null
  /** la foto llegó más de 60 s después del arranque (no se calculó) */
  fotoTardia?: boolean
  /** la foto es de una versión anterior (no se puede leer con estas reglas) */
  fotoVieja?: boolean
  /** sin hora (visto_tarde) */
  vistaTarde?: boolean
  camion: TextosEfectivos
  remito: TextosEfectivos
  verdad: Verdad | null
  /** una persona unió la carga a ESTE despacho después del arranque (la última unión «unir» a este despacho) */
  personaUnio: boolean
  /** la carga es la 2ª tanda de la anterior */
  partida?: boolean
  /** la carga tiene una 2ª tanda: m³ que se compara (la suma de las selecciones de Indumix) */
  m3ConTanda?: number | null
  explicaciones: Explicacion[]
  /** viajes del GPS de la planta ese día (null: todavía no se armaron) */
  gps: ViajeGps[] | null
  /** camiones con GPS */
  conGps: Set<string>
}

export type ResultadoCampo = {
  r: ResCampo; s: string | null; i: string | null; v: string | null; nota?: string; explicada?: Explicacion
  /** fuera del % (y de «del sistema»), con el motivo: el m³ de una carga con corte, PARAR o balanza fuera de ciclo */
  fuera?: string
}
export type ResultadoB = { r: "escribe" | "frena" | "otra" | "sin_orden"; motivos: string[]; orden: string | null; controles: Partial<Record<ClaveControl, Control>> }
export type Grupo = "sin_datos" | "no_despacho" | "partida" | "sin_verdad" | "sin_orden" | "medida"
export type EtiquetaOrden = "elegida" | "elegida_otra" | "cola" | "programado" | "sin_orden"

export type FilaSombra = {
  carga_id: string
  contador: number | null
  inicio_at: string | null
  dia: string | null
  grupo: Grupo
  motivo: string | null
  orden: EtiquetaOrden | null
  /** la orden de referencia (la de la cola que terminó siendo el remito) */
  s: OrdenSombra | null
  i: { receta: number | null; m3: number | null; cliente: string | null; camion: string | null; remito: string | null }
  v: Verdad | null
  verificada: boolean
  evidencias: string[]
  campos: Partial<Record<Campo, ResultadoCampo>>
  b: ResultadoB | null
  /** lo mismo con la primera de la cola (12.1 b) */
  bFifo: ResultadoB | null
  seleccion: { elegida: boolean | null; fifo: boolean | null }
  delSistema: boolean
  aExplicar: boolean
  planta: boolean
  textos: { camion: TextosEfectivos; remito: TextosEfectivos }
  foto: FotoSombra | null
  /** el detalle de las intervenciones manuales y cortes (etiqueta «manual»; la carga sigue en su grupo) */
  manual?: string | null
}

const m3s = (x: number | null | undefined) => (x == null ? null : String(Math.round(x * 100) / 100).replace(".", ","))
const igualM3 = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) <= TOL_M3 + 1e-9

/** ¿El GPS vio al camión en la planta? Llegó antes del inicio + 5 min y salió entre fin − 5 min y fin + 90 min. */
export function gpsEnPlanta(viajes: ViajeGps[], mixerId: string | null, inicio: string | null, fin: string | null): boolean {
  if (!mixerId || !inicio || !fin) return false
  const ini = Date.parse(inicio), f = Date.parse(fin)
  return viajes.some((x) => x.mixer_id === mixerId && x.llegada_previa && x.salida && Date.parse(x.llegada_previa) <= ini + 5 * MIN
    && Date.parse(x.salida) >= f - 5 * MIN && Date.parse(x.salida) <= f + 90 * MIN)
}

/** El control `gps` de una orden (aviso), con los viajes del GPS del día. */
export function controlGps(e: Pick<EntradaVeredicto, "gps" | "conGps" | "carga">, mixerId: string | null): Control {
  if (!mixerId) return { r: "no_evaluable", t: "Sin camión" }
  if (!e.conGps.has(mixerId)) return { r: "no_evaluable", t: "El camión no tiene GPS" }
  if (!e.gps) return { r: "no_evaluable", t: "Todavía sin los viajes del GPS (se arman a la mañana siguiente)" }
  return gpsEnPlanta(e.gps, mixerId, e.carga.inicio_at, e.carga.fin_at) ? { r: "ok" } : { r: "aviso", t: "El GPS no lo vio en la planta" }
}

/** «B habría…» para una orden: escribe si ningún control frena. */
function bDeOrden(foto: FotoSombra, o: OrdenSombra, e: EntradaVeredicto): ResultadoB {
  const controles: Partial<Record<ClaveControl, Control>> = { ...controlesDe(o, foto), gps: controlGps(e, o.mixer_id ?? null), ...controlesPlanta(foto, o) }
  const motivos = ORDEN_CONTROLES.filter((k) => controles[k]?.r === "freno").map((k) => controles[k]!.t || NOMBRE_CONTROL[k])
  return { r: motivos.length ? "frena" : "escribe", motivos, orden: o.k, controles }
}

/** La orden de la cola que corresponde a la verdad: por despacho; si no, el viaje que terminó en él; si no, el pedido. */
export function ordenDeReferencia(cola: OrdenSombra[], v: Verdad | null, viajeCarga?: string | null): OrdenSombra | null {
  if (!v) return null
  return cola.find((o) => o.tipo === "despacho" && o.dispatch_id === v.dispatch_id)
    || cola.find((o) => o.tipo === "viaje" && !!o.viaje_id && (o.viaje_id === v.viaje_id || o.viaje_id === viajeCarga))
    || cola.find((o) => o.tipo === "pedido" && !!v.pedido_id && o.pedido_id === v.pedido_id)
    || null
}

/** Veredicto de una carga (4.4), al vuelo. */
export function veredictoSombra(e: EntradaVeredicto): FilaSombra {
  const c = e.carga
  const foto = e.foto
  const inicio = c.inicio_at || foto?.inicio_at || null
  const base: FilaSombra = {
    carga_id: c.id, contador: c.contador, inicio_at: inicio, dia: inicio ? diaAR(inicio) : c.created_at ? diaAR(c.created_at) : null,
    grupo: "sin_datos", motivo: null, orden: null, s: null,
    i: { receta: foto?.indumix.receta ?? c.receta, m3: foto?.indumix.m3 ?? c.m3, cliente: foto?.indumix.cliente ?? null, camion: e.camion.valor, remito: e.remito.valor },
    v: e.verdad, verificada: false, evidencias: [], campos: {}, b: null, bFifo: null, seleccion: { elegida: null, fifo: null },
    delSistema: false, aExplicar: false, planta: false, textos: { camion: e.camion, remito: e.remito }, foto,
  }
  // Verdad verificada: evidencia independiente de la «Próxima carga»
  const v = e.verdad
  // Lo tipeado en Indumix (sin los corridos) que contradice la verdad. El GPS solo ve que el camión estaba en la
  // planta (puede ser el que esperaba en el playón): contra lo tipeado, el GPS solo no verifica (queda «a explicar»).
  const contra = { camion: false, remito: false }
  if (v) {
    const remOk = !!e.remito.valor && !!v.remito && !!digitos(e.remito.valor) && digitos(e.remito.valor) === digitos(v.remito)
    const patOk = !!e.camion.valor && !!v.patente && mismaPatente(e.camion.valor, v.patente)
    contra.remito = !!e.remito.valor && !!v.remito && !!digitos(e.remito.valor) && !remOk
    contra.camion = !!e.camion.valor && !!v.patente && !patOk && !mismaPatente(v.patente, e.camion.valor)
    const gpsVio = !!e.gps && gpsEnPlanta(e.gps, v.mixer_id, inicio, c.fin_at)
    const otras = remOk || patOk || e.personaUnio || c.revisada
    if (remOk) base.evidencias.push("remito tipeado en Indumix")
    if (patOk) base.evidencias.push("patente tipeada en Indumix")
    if (gpsVio && (otras || (!contra.camion && !contra.remito))) base.evidencias.push("GPS en la planta")
    if (e.personaUnio) base.evidencias.push("una persona unió la carga")
    if (c.revisada) base.evidencias.push("revisada en la auditoría")
    base.verificada = base.evidencias.length > 0
    if (base.verificada || !gpsVio) { contra.camion = false; contra.remito = false }
  }
  /** «?» (sin verificar), salvo que lo tipeado contradiga y solo el GPS confirme: «a explicar» */
  const sinVerificar = (k: "camion" | "remito", x: Omit<ResultadoCampo, "r" | "nota">): ResultadoCampo =>
    contra[k] ? { ...x, r: "a_explicar", nota: `Indumix dice otro ${k === "camion" ? "camión" : "remito"} y solo el GPS confirma el despacho` } : { ...x, r: "duda", nota: "Verdad sin verificar" }

  if (e.vistaTarde) return { ...base, motivo: "vista tarde (sin hora)" }
  if (e.fotoTardia) return { ...base, motivo: "foto tardía (llegó más de 60 s después del arranque)" }
  if (e.fotoVieja) return { ...base, motivo: "foto de una versión anterior del modo sombra" }
  if (!foto) return { ...base, motivo: "sin foto (antes del modo sombra o el puente no la sacó)" }
  if (foto.tardia) return { ...base, motivo: "foto tardía (llegó más de 60 s después del arranque)" }
  if (c.sin_despacho) return { ...base, grupo: "no_despacho", motivo: "No es de un despacho" }
  if (e.partida) return { ...base, grupo: "partida", motivo: "2ª tanda de la carga anterior" }

  // B y la primera de la cola: se calculan aunque no haya verdad todavía
  const elegidaOrden = foto.elegida ? foto.cola.find((o) => esLaElegida(foto.elegida, o)) || null : null
  const fifoOrden = foto.fifo ? foto.cola.find((o) => o.k === foto.fifo) || null : null
  base.bFifo = fifoOrden ? bDeOrden(foto, fifoOrden, e) : null
  if (!v) {
    base.b = bElegida(foto, elegidaOrden, null, false, e)
    return { ...base, grupo: "sin_verdad", motivo: "Sin despacho unido todavía" }
  }
  const S = ordenDeReferencia(foto.cola, v, c.viaje_id)
  base.s = S
  base.b = bElegida(foto, elegidaOrden, S, base.verificada, e)
  if (!S) {
    // Ante la duda, en contra (S5): «Sin orden» (fuera del %) solo si el despacho se creó DESPUÉS de arrancar
    if (foto.recortada) return { ...base, grupo: "sin_datos", motivo: `foto recortada (${foto.recortada} órdenes no entraron)` }
    const creado = v.created_at ? Date.parse(v.created_at) : NaN
    if (Number.isFinite(creado) && creado > Date.parse(foto.inicio_at)) return { ...base, grupo: "sin_orden", orden: "sin_orden", motivo: "El remito se cargó después de arrancar" }
    const nota = Number.isFinite(creado) ? "El despacho existía al arrancar y no estaba en la foto" : "No se sabe cuándo se creó el despacho y no estaba en la foto"
    const remito = aplicarExplicacion("remito", { r: "a_explicar", s: null, i: e.remito.valor, v: v.remito, nota }, e.explicaciones)
    const rs = remito.r
    return { ...base, grupo: "medida", orden: "sin_orden", motivo: nota, campos: { remito }, delSistema: rs === "sistema" || rs === "a_explicar", aExplicar: rs === "a_explicar", planta: rs === "planta" }
  }

  base.grupo = "medida"
  base.orden = foto.elegida ? (esLaElegida(foto.elegida, S) ? "elegida" : "elegida_otra") : S.tipo === "despacho" ? "cola" : "programado"
  if (base.verificada) {
    base.seleccion = { elegida: foto.elegida ? esLaElegida(foto.elegida, S) : null, fifo: foto.fifo ? foto.fifo === S.k : null }
  }
  const s = S.escribe
  const camposRes: Partial<Record<Campo, ResultadoCampo>> = {}

  // Receta
  const iRec = foto.indumix.receta
  camposRes.receta = s.receta == null ? { r: "duda", s: null, i: iRec != null ? String(iRec) : null, v: v.formula ?? null, nota: "Sin número en el mapa: B frenaba" }
    : iRec == null ? { r: "duda", s: String(s.receta), i: null, v: v.formula ?? null, nota: "Indumix no dio la receta" }
    : s.receta === iRec ? { r: "ok", s: String(s.receta), i: String(iRec), v: v.formula ?? null, ...(S.igual ? { nota: `igual a ${S.igual}` } : {}) }
    : { r: "a_explicar", s: String(s.receta), i: String(iRec), v: v.formula ?? null, nota: "No se sabe cuál es la buena sin leer las recetas" }

  // m³ (con la 2ª tanda, la suma)
  const iM3 = e.m3ConTanda ?? foto.indumix.m3
  const vM3 = v.m3
  camposRes.m3 = s.m3 == null ? { r: "duda", s: null, i: m3s(iM3), v: m3s(vM3), nota: "La orden no tenía m³" }
    : igualM3(s.m3, iM3) ? { r: "ok", s: m3s(s.m3), i: m3s(iM3), v: m3s(vM3), ...(e.m3ConTanda != null ? { nota: "en dos tandas" } : {}) }
    : !igualM3(s.m3, vM3) && igualM3(iM3, vM3) ? { r: "proceso", s: m3s(s.m3), i: m3s(iM3), v: m3s(vM3), nota: S.tipo === "despacho" ? "Despacho corregido después del arranque" : "El remito salió con otros m³ que lo programado" }
    : base.verificada && igualM3(s.m3, vM3) ? { r: "planta", s: m3s(s.m3), i: m3s(iM3), v: m3s(vM3), nota: "Indumix tenía otros m³: B lo corregía" }
    : { r: "a_explicar", s: m3s(s.m3), i: m3s(iM3), v: m3s(vM3) }

  // Camión
  const vPat = v.patente ? patenteParaPlanta(v.patente) : null
  const iCam = e.camion.valor
  camposRes.camion = S.mixer_id && v.mixer_id && S.mixer_id === v.mixer_id && normalizarPatente(s.camion) !== normalizarPatente(v.patente)
    ? { r: "sistema", s: s.camion || null, i: iCam, v: vPat, nota: "Patente mal derivada del despacho" }
    : !s.camion ? { r: "proceso", s: null, i: iCam, v: vPat, nota: "La orden no tenía camión" }
    : (S.mixer_id ?? null) !== (v.mixer_id ?? null) ? { r: "proceso", s: s.camion, i: iCam, v: vPat, nota: S.tipo === "despacho" ? "Camión cambiado en el despacho después del arranque" : "El remito salió con otro camión que el programado" }
    : !base.verificada ? sinVerificar("camion", { s: s.camion, i: iCam, v: vPat })
    : !iCam || mismaPatente(iCam, v.patente) ? { r: "ok", s: s.camion, i: iCam, v: vPat }
    : { r: "planta", s: s.camion, i: iCam, v: vPat, nota: "Indumix tenía otro camión: B lo corregía" }

  // Remito
  const iRem = e.remito.valor
  camposRes.remito = S.tipo !== "despacho" ? { r: "proceso", s: null, i: iRem, v: v.remito, nota: "Sin remito al arrancar" }
    : digitos(s.observacion) !== digitos(S.remito) ? { r: "sistema", s: s.observacion, i: iRem, v: v.remito, nota: "El texto cortó el número" }
    : !base.verificada ? sinVerificar("remito", { s: s.observacion, i: iRem, v: v.remito })
    : iRem && digitos(iRem) === digitos(s.observacion) ? { r: "ok", s: s.observacion, i: iRem, v: v.remito }
    : { r: "planta", s: s.observacion, i: iRem, v: v.remito, nota: iRem ? "Indumix tenía otro remito: B lo corregía" : "No se escribió en Indumix: B lo escribía" }

  // Cliente: se muestra, no se compara con Indumix y nunca frena solo. Con su propio texto: ¿se acorta?
  const vCli = textoParaIndumix(v.cliente, LARGOS_INDUMIX.cliente)
  const acorta = vCli.corto || vCli.perdio ? `Se acorta a «${vCli.texto}»` : undefined
  camposRes.cliente = !s.cliente ? { r: "duda", s: null, i: foto.indumix.cliente, v: v.cliente, nota: "La orden no tenía cliente" }
    : v.cliente && s.cliente !== vCli.texto ? { r: "proceso", s: s.cliente, i: foto.indumix.cliente, v: v.cliente, nota: "Cliente cambiado después del arranque" }
    : { r: "ok", s: s.cliente, i: foto.indumix.cliente, v: v.cliente, ...(acorta ? { nota: acorta } : {}) }

  // Explicaciones de una persona (solo para lo que está «a explicar»): la última de cada campo
  for (const k of CAMPOS) {
    const x = camposRes[k]
    if (x) camposRes[k] = aplicarExplicacion(k, x, e.explicaciones)
  }
  base.campos = camposRes
  const rs = Object.values(camposRes).map((x) => x!.r)
  base.delSistema = rs.some((r) => r === "sistema" || r === "a_explicar")
  base.aExplicar = rs.includes("a_explicar")
  base.planta = rs.includes("planta")
  return base
}

/**
 * Intervenciones manuales y cortes de una carga (Bautista, 23/12; decisión de la revisión del puente v4, `efectoEnSombra`
 * de lib/carga/manual.ts): la carga queda en su grupo y en el %, con la etiqueta «manual». Si hubo corte, PARAR o una
 * balanza que se movió fuera de un ciclo, el campo m³ queda fuera del % y de «del sistema» (se sigue viendo, con el
 * motivo); los otros campos cuentan como siempre.
 */
export function conIntervencion(f: FilaSombra, e: { etiqueta: string | null; sacaM3: string | null } | null | undefined): FilaSombra {
  if (!e?.etiqueta) return f
  const out: FilaSombra = { ...f, manual: e.etiqueta }
  const m3 = f.campos.m3
  if (!e.sacaM3 || !m3) return out
  const campos = { ...f.campos, m3: { ...m3, fuera: e.sacaM3 } }
  const rs = Object.values(campos).filter((x) => !x!.fuera).map((x) => x!.r)
  return { ...out, campos, delSistema: rs.some((r) => r === "sistema" || r === "a_explicar"), aExplicar: rs.includes("a_explicar"), planta: rs.includes("planta") }
}

/** La última explicación de una persona para un campo «a explicar» (lo demás no se toca). */
function aplicarExplicacion(k: Campo, x: ResultadoCampo, explicaciones: Explicacion[]): ResultadoCampo {
  if (x.r !== "a_explicar") return x
  const ex = explicaciones.filter((y) => y.campo === k).sort((a, b) => b.at.localeCompare(a.at))[0]
  return ex ? { ...x, r: ex.causa, explicada: ex } : x
}

/**
 * B toma la orden solo de la «Próxima carga» elegida en /carga (12.1). Sin nada elegido, no escribe; si eligieron otra
 * orden y la verdad está verificada, B hubiera escrito OTRO camión («otra»).
 */
function bElegida(foto: FotoSombra, elegida: OrdenSombra | null, S: OrdenSombra | null, verificada: boolean, e: EntradaVeredicto): ResultadoB {
  if (!foto.elegida) {
    if (!foto.cola.length && !S) return { r: "sin_orden", motivos: [], orden: null, controles: {} }
    return { r: "frena", motivos: ["Nada elegido en /carga («Próxima carga»)"], orden: null, controles: {} }
  }
  if (!elegida) return { r: "frena", motivos: ["La «Próxima carga» no estaba en la cola"], orden: null, controles: {} }
  const b = bDeOrden(foto, elegida, e)
  if (b.r === "escribe" && S && verificada && S.k !== elegida.k) return { ...b, r: "otra", motivos: ["La «Próxima carga» era otra orden: B hubiera escrito otro camión"] }
  return b
}

// ───────────────────────────── Resumen del día y criterio (4.5) ─────────────────────────────

export type ResumenDia = {
  dia: string
  total: number
  medidas: number
  sinOrden: number
  sinDatos: number
  partidas: number
  sinVerdad: number
  noDespacho: number
  /** medidas con intervención manual o corte (siguen en el %, con la etiqueta) */
  manual: number
  /** de esas, con el m³ fuera del % (corte, PARAR o balanza fuera de ciclo) */
  sinM3: number
  acierto: Record<Campo, { ok: number; n: number; duda: number }>
  /** el acierto sin las cargas con intervención manual (para comparar) */
  aciertoSinManual: Record<Campo, { ok: number; n: number; duda: number }>
  delSistema: number
  aExplicar: number
  planta: number
  b: { escribe: number; frena: number; otra: number }
  seleccion: { ok: number; n: number }
  fifo: { ok: number; n: number }
  /** cargas con orden / (medidas + sin orden) */
  conOrdenPct: number | null
  /** recetas leídas en alguna foto del día (control de receta evaluable) */
  recetaEvaluable: boolean
  cuenta: boolean
}

export function resumenDia(dia: string, filas: FilaSombra[]): ResumenDia {
  const fs = filas.filter((f) => f.dia === dia)
  const med = fs.filter((f) => f.grupo === "medida")
  const aciertoDe = (lista: FilaSombra[]) => Object.fromEntries(CAMPOS.map((k) => {
    const rs = lista.map((f) => (f.campos[k] && !f.campos[k]!.fuera ? f.campos[k]!.r : null)).filter(Boolean) as ResCampo[]
    const duda = rs.filter((r) => r === "duda").length
    return [k, { ok: rs.filter((r) => r !== "duda" && r !== "sistema" && r !== "a_explicar").length, n: rs.length - duda, duda }]
  })) as ResumenDia["acierto"]
  const acierto = aciertoDe(med)
  const sinDatos = fs.filter((f) => f.grupo === "sin_datos").length
  const sinOrden = fs.filter((f) => f.grupo === "sin_orden").length
  const conB = fs.filter((f) => f.b)
  const sel = med.filter((f) => f.seleccion.elegida != null)
  const fifo = med.filter((f) => f.seleccion.fifo != null)
  const r: ResumenDia = {
    dia, total: fs.length, medidas: med.length, sinOrden, sinDatos,
    partidas: fs.filter((f) => f.grupo === "partida").length, sinVerdad: fs.filter((f) => f.grupo === "sin_verdad").length, noDespacho: fs.filter((f) => f.grupo === "no_despacho").length,
    manual: med.filter((f) => f.manual).length, sinM3: med.filter((f) => f.campos.m3?.fuera).length,
    acierto, aciertoSinManual: aciertoDe(med.filter((f) => !f.manual)), delSistema: med.filter((f) => f.delSistema).length, aExplicar: med.filter((f) => f.aExplicar).length, planta: med.filter((f) => f.planta).length,
    b: { escribe: conB.filter((f) => f.b!.r === "escribe").length, frena: conB.filter((f) => f.b!.r === "frena").length, otra: conB.filter((f) => f.b!.r === "otra").length },
    seleccion: { ok: sel.filter((f) => f.seleccion.elegida).length, n: sel.length },
    fifo: { ok: fifo.filter((f) => f.seleccion.fifo).length, n: fifo.length },
    conOrdenPct: med.length + sinOrden ? med.filter((f) => f.s).length / (med.length + sinOrden) : null,
    recetaEvaluable: fs.some((f) => f.foto?.recetas_leidas),
    cuenta: false,
  }
  r.cuenta = diaCuenta(r)
  return r
}

/** Un día cuenta con ≥ 10 cargas medidas y ≤ 5 % «sin datos». */
export const diaCuenta = (r: Pick<ResumenDia, "medidas" | "sinDatos" | "total">) => r.medidas >= CRITERIO.medidasDia && (r.total ? r.sinDatos / r.total : 0) <= CRITERIO.sinDatosMax + 1e-9

/**
 * Criterio para la prueba con planta parada (4.5): 5 días que cuentan seguidos con 0 diferencias del sistema (ni ✕ ni
 * «a explicar») y ≥ 60 cargas medidas en esos días. Un día que no cuenta no corta la racha. Días en orden.
 */
export function criterioPrueba(dias: Pick<ResumenDia, "dia" | "medidas" | "sinDatos" | "total" | "delSistema">[]): { racha: number; medidas: number; pasa: boolean; diasRacha: string[] } {
  let racha = 0, medidas = 0
  let diasRacha: string[] = []
  for (const d of [...dias].sort((a, b) => a.dia.localeCompare(b.dia))) {
    if (!diaCuenta(d)) continue
    if (d.delSistema === 0) { racha++; medidas += d.medidas; diasRacha.push(d.dia) }
    else { racha = 0; medidas = 0; diasRacha = [] }
  }
  return { racha, medidas, pasa: racha >= CRITERIO.dias && medidas >= CRITERIO.medidasRacha, diasRacha }
}

// ───────────────────────────── Mapa de recetas (6.2) ─────────────────────────────

/**
 * Sugerencia del mapa: por cada número de receta, la fórmula más frecuente de los despachos unidos (últimos 30 días),
 * con cuántas cargas de cuántas. Solo sugiere: asignar es a mano.
 */
export function sugerirMapa(filas: { receta_numero: number | null; formula_id: string | null }[]): Record<number, { formula_id: string; n: number; total: number; empate: boolean }> {
  const por = new Map<number, Map<string, number>>()
  for (const f of filas) {
    if (f.receta_numero == null || !f.formula_id) continue
    const m = por.get(f.receta_numero) || new Map<string, number>()
    m.set(f.formula_id, (m.get(f.formula_id) || 0) + 1)
    por.set(f.receta_numero, m)
  }
  const out: Record<number, { formula_id: string; n: number; total: number; empate: boolean }> = {}
  for (const [num, m] of por) {
    const orden = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const total = orden.reduce((s, [, n]) => s + n, 0)
    out[num] = { formula_id: orden[0][0], n: orden[0][1], total, empate: orden.length > 1 && orden[1][1] === orden[0][1] }
  }
  return out
}
