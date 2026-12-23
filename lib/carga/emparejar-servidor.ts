/**
 * Cargas de Indumix y su despacho · SOLO servidor (spec 2026-12-17, D9 a D13, D17 y sección 9).
 *
 * - `registrarCargaIndumix`: el emparejador que usaba /api/carga/indumix (simulador, con sesión), sacado a una función
 *   compartida (D13). Con el simulador hace lo mismo que antes.
 * - `procesarEventoCarga` / `procesarReporte`: lo que sube el puente de lectura (con la credencial del puesto). La
 *   identidad de una carga es (puesto, contador de Indumix).
 * - "Próxima carga", unir, desunir y "No es de un despacho": lo que elige el plantista en /carga. Escribe SOLO en
 *   nuestra base (cargas, eventos y alertas); nunca en Indumix, ni en el despacho, ni en el stock.
 * - Lo programado (17/12): el plantista puede elegir un viaje o pedido de hoy que todavía no tiene remito; la carga
 *   queda con `pedido_id`/`viaje_id` y se une sola al remito de ese pedido cuando se carga (`unirProgramados`).
 *
 * Recibe el cliente de Supabase por parámetro (las rutas le pasan el de la clave de servicio): se prueba sin la base.
 */
import { desvio, emparejar, emparejarPorHora, type Candidato } from "@/lib/carga/auditoria"
import { PEDIDO_ANTES_MS, UNION, avisoProgramado, camposDeDespacho, esDeHoy, m3Pendiente, programadoElegible, programadosParaElegir, proximaVencida, rangoDiaAR, SIN_DESPACHO, unirPorPedido, type ProgramadoLista } from "@/lib/carga/asignar"
import {
  CAMPOS_RECETA, CORRIMIENTO_REPORTE, EVENTOS_DE_CARGA, EVENTOS_INTERVENCION, EVENTOS_QUE_CREAN, MAPA_REPORTE, REPORTE_TEXTOS_CONFIRMADO, VARIABLES_EXTRA, diaAR, horaCorregida,
  reporteDesdeIndumix, teoricoCorregido, textoCambioReceta, textoPlanta, type CambioReceta, type CuerpoReporte, type EventoPuente, type MapaReporte,
} from "@/lib/carga/indumix"
import { notificar, type ResultadoNotificar } from "@/lib/avisos-servidor"
import { puedeCon, type UsuarioPermisos } from "@/lib/permisos"
import { horaEstimada, segundosPlc } from "@/lib/carga/reloj"
import { ARIDOS, SALIDAS, digitos, grupoDeSalida, normalizarPatente, type ReportePlanta, type Salida } from "@/lib/carga/tipos"
import { guardarSombra, pedidoSombra, sacarFoto } from "@/lib/carga/sombra-servidor"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = any

export type PuestoMin = { id: string; plant_id: string; nombre?: string; sistema: string; etapa: string; tolerancias?: { pesaje?: Record<string, number> } | unknown }

const MIN = 60_000
const HORA = 60 * MIN
/** Quien "crea" lo que sube el puente (no hay una persona) */
export const USUARIO_PUENTE = "Puente Indumix"
/** Lo que sube scripts/puente-falso.mjs (instancia "falso…"): queda marcado para poder borrarlo con `--limpiar` */
export const USUARIO_FALSO = "Puente falso"
export const NOTA_FALSO = "Puente falso (scripts/puente-falso.mjs): prueba, se borra con --limpiar"
export const PREFIJO_FALSO = "falso-"
/**
 * ¿La carga la creó el puente falso? (I5: con el falso contra el puesto real, «solo avisar»). Una carga del falso nunca
 * se une a un despacho real: se anota «habría unido a …»; para probar uniones de verdad, solo con despachos de prueba
 * (`is_test_dispatch = true`).
 */
export const esDelFalso = (c: { created_by?: string | null; nota?: string | null } | null | undefined) => !!c && (c.created_by === USUARIO_FALSO || c.nota === NOTA_FALSO)
/** Tope de cargas nuevas por hora y puesto (M5): más que eso no es una planta de verdad */
export const TOPE_CARGAS_HORA = 30
/** A quién le llega el aviso en el sistema (campanita) cuando alguien cambia una receta en Indumix (17/12). */
export const AVISO_RECETA_EDITADA = ["Juan Oreguy", "Felipe Calvo"]
/**
 * Quiénes reciben las campanitas del puente v4 (humedad distinta de la medida y un índice de Indumix que no quedó como
 * estaba): las personas ACTIVAS con permiso Carga · editar (las que configuran el puesto y las recetas de la planta).
 * Sale de los permisos de /usuarios, no de nombres en el código. Respaldo (M-3): si la lectura falla o nadie tiene ese
 * permiso, los usuarios ACTIVOS de tipo gerencial (un aviso del puente nunca se pierde en silencio). Nunca tira.
 */
export const AVISO_PUENTE_PERMISO = { seccion: "carga", accion: "editar" } as const
export async function destinatariosPuente(sb: SB): Promise<string[]> {
  const gerenciales = async () => {
    try {
      const { data, error } = await sb.from("app_users").select("name, tipo").eq("active", true)
      if (error) return []
      return ((data || []) as { name: string; tipo?: string }[]).filter((u) => u?.name && u.tipo === "gerencial").map((u) => u.name)
    } catch {
      return []
    }
  }
  try {
    const { data, error } = await sb.from("app_users").select("name, tipo, permisos").eq("active", true)
    if (error) return await gerenciales()
    const con = ((data || []) as (UsuarioPermisos & { name: string })[])
      .filter((u) => u?.name && puedeCon(u, AVISO_PUENTE_PERMISO.seccion, AVISO_PUENTE_PERMISO.accion))
      .map((u) => u.name)
    return con.length ? con : await gerenciales()
  } catch {
    return await gerenciales()
  }
}
/** Diferencia de humedad (puntos) desde la que se avisa (carga-planta.md 6.6). */
export const HUMEDAD_AVISO_PUNTOS = 1.5
const NO_VIVAS = ["cancelada", "anulada"]
const esChoqueDespacho = (e: { code?: string; message?: string } | null | undefined) => !!e && e.code === "23505" && /cargas_despacho_principal_key/.test(e.message || "")
const esDuplicado = (e: { code?: string } | null | undefined) => !!e && e.code === "23505"
const hhmmAR = (t: string | number) => new Date(t).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false })
const num = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x))

/** Graba un evento. Con `pedido` repetido devuelve false y no graba (como `registrarEvento` de servidor.ts). */
export async function registrarEventoSb(sb: SB, e: { carga_id: string | null; puesto_id: string; tipo: string; at?: string; detalle?: Record<string, unknown> | null; usuario?: string | null; pedido?: string | null }): Promise<boolean> {
  const { error } = await sb.from("cargas_eventos").insert({
    carga_id: e.carga_id, puesto_id: e.puesto_id, tipo: e.tipo, at: e.at || new Date().toISOString(), detalle: e.detalle ?? null, usuario: e.usuario ?? null, pedido: e.pedido ?? null,
  })
  if (error) {
    if (esDuplicado(error)) return false
    throw error
  }
  return true
}

export async function yaProcesadoSb(sb: SB, pedido: string | null | undefined): Promise<boolean> {
  if (!pedido) return false
  const { data } = await sb.from("cargas_eventos").select("id").eq("pedido", pedido).limit(1)
  return !!data?.length
}

// ───────────────────────────── 9.1 · El emparejador de la ruta vieja (simulador) ─────────────────────────────

export type EntradaIndumix = {
  pedido: string | null
  reporte: ReportePlanta
  materiales: { salida: Salida; material_id: string | null; receta_por_m3?: number; teorico?: number; humedad_pct?: number; teorico_corregido?: number; real?: number; extra?: number; unidad?: string }[]
  /** ISO ya validadas por la ruta; fin null = hora desconocida (9.5.3) */
  inicio_at: string | null
  fin_at: string | null
  dia_planta: string | null
  hora_estimada: boolean
}

/**
 * Una carga que el puente vio en la planta SIN una orden nuestra (carga-planta.md 5.7 y 19.8):
 *  1. con una orden de la cola, por el remito en "Observación" o por camión y hora → "Ya cargada en Indumix";
 *  2. si no, con un despacho de la planta de las últimas 12 h sin carga viva, igual;
 *  3. si no, queda como carga "desde Indumix" sin remito, con su alerta.
 * Ajustes de la spec 2026-12-17 (9.5): en la planta real, los despachos con una carga SIMULADA siguen siendo
 * candidatos; si el despacho elegido ya tiene una carga viva (choque del índice), la carga se graba igual SIN despacho
 * (antes se perdía como "duplicado"); con la planta en A y la carga unida, no hay alerta.
 */
export async function registrarCargaIndumix(sb: SB, puesto: PuestoMin, e: EntradaIndumix, usuario: string) {
  const real = puesto.sistema === "indumix"
  if (await yaProcesadoSb(sb, e.pedido)) return { ok: true, duplicado: true as const }
  const rep = e.reporte
  const fin = e.fin_at
  const ini = e.inicio_at || e.fin_at
  const finMs = fin ? new Date(fin).getTime() : null
  const ref = finMs ?? Date.now()
  const desde = new Date(ref - 12 * HORA).toISOString()

  // 1. Órdenes de la cola
  const { data: cola } = await sb.from("cargas").select("id, remito, remito_tipo, patente_planta, created_at, dispatch_id, m3").eq("puesto_id", puesto.id).in("estado", ["pendiente", "bloqueada", "lista"]).gte("created_at", desde)
  const candCola: Candidato[] = ((cola || []) as Fila[]).map((c) => ({ id: c.id, remito: c.remito, tipo: c.remito_tipo, patente: c.patente_planta, at: new Date(c.created_at).getTime() }))
  const enCola = emparejar({ observacion: rep.observacion, patente: rep.camion, fin: finMs }, candCola)
  // 2. Despachos de la planta sin carga
  let enDesp: ReturnType<typeof emparejar> = null
  let desp: Fila = null
  if (!enCola) {
    const { data: ds } = await sb.from("dispatches").select("id, remito, remito_tipo, created_at, mixer_id, formula_id, scheduled_dispatch_id, quantity_m3, mixers(license_plate)").eq("plant_id", puesto.plant_id).gte("created_at", desde).eq("is_test_dispatch", false)
    const ids = ((ds || []) as Fila[]).map((d) => d.id)
    const { data: conCarga } = ids.length ? await sb.from("cargas").select("dispatch_id, simulada, estado").in("dispatch_id", ids) : { data: [] }
    // En la planta real no cuentan las canceladas; una simulada viva sí ocupa el despacho (lo frena el índice de la
    // base, como en la lista a mano). Con el simulador, como antes (cuenta cualquiera)
    const usados = new Set(((conCarga || []) as Fila[]).filter((x) => !real || !NO_VIVAS.includes(x.estado)).map((x) => x.dispatch_id))
    const libres = ((ds || []) as Fila[]).filter((d) => !usados.has(d.id))
    enDesp = emparejar({ observacion: rep.observacion, patente: rep.camion, fin: finMs }, libres.map((d) => ({ id: d.id, remito: d.remito, tipo: d.remito_tipo, patente: d.mixers?.license_plate || null, at: new Date(d.created_at).getTime() })))
    desp = enDesp ? libres.find((d) => d.id === enDesp!.id) : null
  }

  const datosCarga = {
    contador_planta: Number(rep.numero), inicio_plc: String(rep.inicio_plc || "").slice(0, 40), fin_plc: String(rep.fin_plc || "").slice(0, 40), dia_planta: e.dia_planta || null,
    inicio_at: ini, fin_at: fin, m3_cargados: Number(rep.m3_cargados) || Number(rep.m3) || null, ciclos: Number(rep.ciclos) || null, receta_numero: Number(rep.receta) || null,
    patente_planta: String(rep.camion || "").slice(0, 20), cliente_planta: String(rep.cliente || "").slice(0, 20), observacion_planta: String(rep.observacion || "").slice(0, 30),
    hora_estimada: e.hora_estimada === true,
  }
  let cargaId: string
  let titulo: string
  let choque = false
  if (enCola) {
    cargaId = enCola.id
    await sb.from("cargas").update({ ...datosCarga, estado: "ya_cargada_indumix", union_remito: enCola.union }).eq("id", cargaId)
    titulo = `La orden del remito ${((cola || []) as Fila[]).find((c) => c.id === cargaId)?.remito || ""} ya se cargó en Indumix (N° ${rep.numero}): no se vuelve a cargar`
  } else {
    const base = { ...datosCarga, puesto_id: puesto.id, plant_id: puesto.plant_id, estado: "leida", origen: "indumix", m3: Number(rep.m3) || null, created_by: usuario }
    const conDesp = {
      dispatch_id: desp?.id ?? null, pedido_id: desp?.scheduled_dispatch_id ?? null, remito: desp?.remito ?? null, remito_tipo: desp?.remito_tipo ?? null,
      mixer_id: desp?.mixer_id ?? null, formula_id: desp?.formula_id ?? null, union_remito: enDesp?.union ?? null,
    }
    let ins = await sb.from("cargas").insert({ ...base, ...conDesp }).select("id").single()
    if (ins.error && desp && esChoqueDespacho(ins.error)) {
      // 9.5.2: el despacho ya tiene una carga viva → se graba SIN despacho (no se pierde la carga real)
      choque = true
      desp = null
      enDesp = null
      ins = await sb.from("cargas").insert({ ...base, ...SIN_DESPACHO, union_remito: null }).select("id").single()
    }
    if (ins.error) {
      if (esDuplicado(ins.error)) return { ok: true, duplicado: true as const }
      throw ins.error
    }
    cargaId = ins.data.id
    titulo = desp
      ? `Carga hecha desde Indumix (N° ${rep.numero}) unida al remito ${desp.remito || ""} ${enDesp!.union}`
      : real ? `Carga de Indumix sin despacho (N° ${rep.numero})` : `Carga hecha desde Indumix, sin pasar por el sistema (N° ${rep.numero})`
  }
  const filas = (e.materiales || []).filter((m) => SALIDAS.includes(m.salida)).map((m) => ({
    carga_id: cargaId, ciclo: 0, salida: m.salida, material_id: m.material_id || null, receta_por_m3: m.receta_por_m3 ?? null, teorico: m.teorico ?? null,
    humedad_pct: m.humedad_pct ?? null, teorico_corregido: m.teorico_corregido ?? null, real: m.real ?? null, extra: m.extra ?? 0, unidad: m.unidad || null,
  }))
  if (filas.length) await sb.from("cargas_materiales").upsert(filas, { onConflict: "carga_id,ciclo,salida" })
  const tol = (puesto.tolerancias as { pesaje?: Record<string, number> } | undefined)?.pesaje
  const conDesvio = filas.some((f) => desvio({ grupo: grupoDeSalida(f.salida), teorico_corregido: f.teorico_corregido, real: f.real }, tol as never))
  await sb.from("cargas").update({ estado_auditoria: conDesvio ? "con_desvios" : "ok" }).eq("id", cargaId)
  for (const x of rep.extras || []) {
    if (Number(x.litros) > 0) await sb.from("cargas_agua_extra").insert({ carga_id: cargaId, dispatch_id: desp?.id ?? null, at: fin || new Date().toISOString(), litros: Number(x.litros), despues_de_terminar: !!x.despues_de_terminar, origen: "indumix_reporte" })
  }
  const union = enCola?.union || enDesp?.union || null
  await registrarEventoSb(sb, { carga_id: cargaId, puesto_id: puesto.id, tipo: "reporte", at: fin || new Date().toISOString(), detalle: { numero: rep.numero, camion: rep.camion, observacion: rep.observacion, union, choque_despacho: choque || undefined }, usuario, pedido: e.pedido })
  const unida = !!(enCola || desp)
  // 9.5.4: con la planta real en A, si se unió no hay alerta
  if (!(real && puesto.etapa === "lectura" && unida)) {
    await sb.from("alertas_carga").insert({
      puesto_id: puesto.id, tipo: "carga_desde_indumix", carga_id: cargaId, receta_numero: Number(rep.receta) || null, titulo,
      detalle: {
        camion: rep.camion, patente: normalizarPatente(rep.camion), observacion: rep.observacion, m3: rep.m3, hora: fin ? hhmmAR(fin) : null, simulada: puesto.sistema === "simulador",
        ...(choque ? { nota: "El despacho que correspondía ya tenía otra carga: esta quedó sin despacho." } : {}),
      },
      estado: unida ? "cerrada_sola" : "abierta",
    })
  }
  return { ok: true, carga_id: cargaId, union, ya_cargada: !!enCola, choque }
}

// ───────────────────────────── 9.2 · Cargas desde el estado (contador) ─────────────────────────────

/** Cuándo se registró el último reinicio del contador del puesto (o null). */
export async function ultimoReinicio(sb: SB, puestoId: string): Promise<string | null> {
  const { data } = await sb.from("cargas_eventos").select("created_at").eq("puesto_id", puestoId).eq("tipo", "contador_reinicio").order("created_at", { ascending: false }).limit(1)
  return data?.[0]?.created_at || null
}

/**
 * La carga del puesto con ese contador (H2): creada en las últimas `ventanaH` horas (12) y DESPUÉS del último
 * `contador_reinicio` del puesto; con `cerca` (la hora del evento), además a menos de 3 h de la hora de la carga
 * (inicio, fin o creación). Así un número que se repite después de un reinicio, o al día siguiente, es otra carga.
 */
export async function cargaPorContador(sb: SB, puestoId: string, contador: number, ahora: number, o: { cerca?: string | null; ventanaH?: number } = {}): Promise<Fila | null> {
  const desde = new Date(ahora - (o.ventanaH ?? 12) * HORA).toISOString()
  const reinicio = await ultimoReinicio(sb, puestoId)
  const { data } = await sb.from("cargas").select("*").eq("puesto_id", puestoId).eq("contador_planta", contador)
    .gte("created_at", reinicio && reinicio > desde ? reinicio : desde).order("created_at", { ascending: false }).limit(20)
  let filas = (data || []) as Fila[]
  if (reinicio) filas = filas.filter((c) => c.created_at > reinicio)
  if (o.cerca) {
    const t = Date.parse(o.cerca)
    filas = filas.filter((c) => Math.abs(Date.parse(c.inicio_at || c.fin_at || c.created_at) - t) < 3 * HORA)
  }
  return filas[0] || null
}

/** "Próxima carga" vencidas (2 h) → canceladas «venció». Devuelve la vigente (la más nueva) o null. */
export async function proximaVigente(sb: SB, puestoId: string, ahora: number, usuario = USUARIO_PUENTE): Promise<Fila | null> {
  const { data } = await sb.from("cargas").select("*").eq("puesto_id", puestoId).eq("origen", "indumix").eq("estado", "pendiente").order("created_at", { ascending: false })
  let vigente: Fila | null = null
  for (const c of (data || []) as Fila[]) {
    if (!vigente && !proximaVencida(c.created_at, ahora)) { vigente = c; continue }
    const motivo = proximaVencida(c.created_at, ahora) ? "venció" : "reemplazada"
    await sb.from("cargas").update({ estado: "cancelada", resolucion: { modo: "cancelada", motivo, por: usuario, at: new Date(ahora).toISOString() } }).eq("id", c.id).eq("estado", "pendiente")
  }
  return vigente
}

/** Los datos de Indumix que trae un evento (selección del momento). */
function datosDeEvento(ev: EventoPuente) {
  const d = ev.datos || {}
  const m3 = num(d.m3)
  return {
    receta_numero: num(d.receta) != null ? Math.round(Number(d.receta)) : null,
    m3: m3 != null && m3 > 0 ? m3 : null,
    ciclos: num(d.ciclos) != null ? Math.round(Number(d.ciclos)) : null,
    m3_ciclo: num(d.m3_ciclo),
    patente_planta: textoPlanta(d.camion)?.slice(0, 20) ?? null,
    cliente_planta: textoPlanta(d.cliente)?.slice(0, 20) ?? null,
    observacion_planta: textoPlanta(d.observacion)?.slice(0, 30) ?? null,
  }
}

/** Quita nulos (para no pisar con null lo que ya está). */
const sinNulos = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null))

/**
 * Un evento de carga del puente (9.2). `at` = hora del evento ya corregida (D12), o null (visto_tarde).
 * Devuelve qué hizo, para la respuesta y las pruebas.
 */
export async function procesarEventoCarga(sb: SB, puesto: PuestoMin, ev: EventoPuente, at: string | null, ahora: number, o: { falso?: boolean } = {}): Promise<{ carga_id: string | null; accion: string; union?: string | null; habria?: string }> {
  const n = ev.contador!
  const datos = datosDeEvento(ev)
  const marca = o.falso ? { nota: NOTA_FALSO } : {}

  // Camión y remito que el plantista escribió en Indumix durante la carga (se borran al terminar: el puente manda el
  // último valor que no es rótulo). Con ellos se une por remito o patente (17/12)
  const textos = sinNulos({ patente_planta: datos.patente_planta, cliente_planta: datos.cliente_planta, observacion_planta: datos.observacion_planta })

  if (ev.tipo === "fin_sospechado" || ev.tipo === "datos_carga") {
    const c = await cargaPorContador(sb, puesto.id, n, ahora, { cerca: at })
    if (!c) return { carga_id: null, accion: "sin_carga" }
    if (o.falso && !esDelFalso(c)) return { carga_id: null, accion: "no_toca_real" } // el falso no toca cargas reales
    const cambios: Record<string, unknown> = { ...textos }
    if (ev.tipo === "fin_sospechado" && at && (!c.fin_at || c.hora_estimada)) Object.assign(cambios, { fin_at: at, hora_estimada: ev.fin_estimado === true, dia_planta: c.dia_planta || diaAR(at) })
    if (Object.keys(cambios).length) await sb.from("cargas").update(cambios).eq("id", c.id)
    const actual = { ...c, ...cambios }
    const r = await emparejarAuto(sb, puesto, actual, ahora, { conAlerta: ev.tipo === "fin_sospechado" })
    return { carga_id: c.id, accion: ev.tipo === "fin_sospechado" ? "fin" : "datos", union: r.union, ...(r.habria ? { habria: r.habria } : {}) }
  }

  const horas = ev.tipo === "carga_nueva" ? { inicio_at: at } : ev.tipo === "carga_terminada" ? { fin_at: at } : {}
  // visto_tarde (sin hora): la misma carga solo por número; las otras, además con la hora cerca (H2)
  const ya = await cargaPorContador(sb, puesto.id, n, ahora, { cerca: ev.tipo === "visto_tarde" ? null : at })
  if (ya && o.falso && !esDelFalso(ya)) return { carga_id: null, accion: "no_toca_real" }
  if (ya) {
    const cambios: Record<string, unknown> = {}
    if (ev.tipo === "carga_nueva" && at && !ya.inicio_at) cambios.inicio_at = at
    if (ev.tipo === "carga_terminada" && at && !ya.fin_at) cambios.fin_at = at
    if (Object.keys(cambios).length) await sb.from("cargas").update(cambios).eq("id", ya.id)
    return { carga_id: ya.id, accion: "ya_estaba" }
  }

  // Sin hora (visto_tarde) no se sabe de qué día es: sin dia_planta (H3)
  const comun = { contador_planta: n, estado: "leida", ...sinNulos(datos), ...horas, dia_planta: at ? diaAR(at) : null, hora_estimada: false, ...marca }

  // 9.2.1: la "Próxima carga" elegida en /carga se convierte en esta carga. Una vista tarde (sin hora) no la consume:
  // no se sabe si es la que eligió el plantista (H3). El puente falso NUNCA la consume (es de la planta real): solo se
  // anota cuál habría usado (I5)
  let habria: string | null = null
  if (o.falso && ev.tipo !== "visto_tarde") {
    const { data: px } = await sb.from("cargas").select("id, remito, created_at").eq("puesto_id", puesto.id).eq("origen", "indumix").eq("estado", "pendiente").order("created_at", { ascending: false }).limit(5)
    const vig = ((px || []) as Fila[]).find((c) => !proximaVencida(c.created_at, ahora))
    if (vig) habria = `habría usado la «Próxima carga» ${vig.remito ? `del remito ${vig.remito}` : vig.id}`
  }
  const prox = ev.tipo === "visto_tarde" || o.falso ? null : await proximaVigente(sb, puesto.id, ahora)
  if (prox) {
    const programada = !prox.dispatch_id && !!prox.pedido_id
    const { data: act } = await sb.from("cargas").update({ ...comun, union_remito: programada ? UNION.esperaRemito : UNION.planta }).eq("id", prox.id).eq("estado", "pendiente").select("id")
    if (act?.length) {
      await registrarEventoSb(sb, { carga_id: prox.id, puesto_id: puesto.id, tipo: "union", at: at || new Date(ahora).toISOString(), detalle: { modo: "proxima", contador: n, a: prox.dispatch_id, remito: prox.remito, pedido_id: prox.pedido_id ?? null, viaje_id: prox.viaje_id ?? null }, usuario: USUARIO_PUENTE })
      await cerrarAlertas(sb, prox.id, "Elegida en la planta («Próxima carga»)")
      // Lo programado (sin remito todavía): si el remito del pedido ya está, se une ahora; si no, en el reintento
      if (programada) {
        const unidas = await unirProgramados(sb, puesto, ahora)
        return { carga_id: prox.id, accion: "proxima", union: unidas.includes(prox.id) ? UNION.programado : UNION.esperaRemito }
      }
      return { carga_id: prox.id, accion: "proxima", union: UNION.planta }
    }
  }

  // 9.2.2: carga nueva sin despacho
  const { data: ins, error } = await sb.from("cargas").insert({
    ...comun, puesto_id: puesto.id, plant_id: puesto.plant_id, origen: "indumix", created_by: o.falso ? USUARIO_FALSO : USUARIO_PUENTE,
  }).select("*").single()
  if (error) throw error
  const r = await emparejarAuto(sb, puesto, ins, ahora, { conAlerta: ev.tipo === "carga_terminada" })
  return { carga_id: ins.id, accion: "creada", union: r.union, ...(habria || r.habria ? { habria: [habria, r.habria].filter(Boolean).join(" · ") } : {}) }
}

/** Cierra las alertas abiertas de "carga sin despacho" de una carga. */
async function cerrarAlertas(sb: SB, cargaId: string, motivo: string, por: string | null = null) {
  await sb.from("alertas_carga").update({ estado: "cerrada_sola", resuelta_at: new Date().toISOString(), resuelta_por: por, motivo, updated_at: new Date().toISOString() })
    .eq("carga_id", cargaId).eq("tipo", "carga_desde_indumix").in("estado", ["abierta", "esperando_planta"])
}

// ───────────────────────────── 9.4 · Emparejador automático (respaldo) ─────────────────────────────

/**
 * Despachos candidatos de la planta (no de prueba, sin carga viva) en la ventana. Una carga simulada viva también
 * ocupa el despacho (M2): el índice de la base no deja unir otra, igual que en la lista a mano.
 */
async function candidatos(sb: SB, puesto: PuestoMin, desde: number, hasta: number, cargaId: string | null, prueba = false) {
  const { data: ds } = await sb.from("dispatches").select("id, remito, remito_tipo, created_at, mixer_id, formula_id, scheduled_dispatch_id, quantity_m3, mixers(license_plate)")
    .eq("plant_id", puesto.plant_id).eq("is_test_dispatch", prueba).gte("created_at", new Date(desde).toISOString()).lte("created_at", new Date(hasta).toISOString())
  const lista = (ds || []) as Fila[]
  const ids = lista.map((d) => d.id)
  const { data: cs } = ids.length ? await sb.from("cargas").select("id, dispatch_id, simulada, estado, completa_carga_id").in("dispatch_id", ids) : { data: [] }
  const vivas = new Set(((cs || []) as Fila[]).filter((c) => c.id !== cargaId && !c.completa_carga_id && !NO_VIVAS.includes(c.estado)).map((c) => c.dispatch_id))
  return lista.filter((d) => !vivas.has(d.id))
}

/**
 * 9.4: corre solo sobre cargas sin despacho y sin la marca "no es de un despacho". Con fin: remito, patente y
 * después planta + hora + m³. Sin fin: solo remito y patente. Si no une y `conAlerta`, deja (o actualiza) la alerta
 * «Carga de Indumix sin despacho (N° …)» con los posibles; si une con la planta en A, sin alerta (9.5.4).
 */
export async function emparejarAuto(sb: SB, puesto: PuestoMin, carga: Fila, ahora: number, o: { conAlerta: boolean }): Promise<{ union: string | null; posibles: string[]; choque?: boolean; habria?: string }> {
  if (!carga || carga.dispatch_id || carga.simulada || carga.resolucion?.modo === "sin_despacho") return { union: null, posibles: [] }
  // Puente falso (I5): se une de verdad solo a despachos de prueba; con los reales, solo se anota «habría unido a …»
  if (esDelFalso(carga)) return emparejarFalso(sb, puesto, carga, ahora, o)
  // Con lo programado elegido (pedido, sin remito) solo se une al remito de ESE pedido (nunca por hora y m³)
  if (carga.pedido_id) {
    const unidas = await unirProgramados(sb, puesto, ahora)
    return { union: unidas.includes(carga.id) ? UNION.programado : null, posibles: [] }
  }
  // H4: si una persona ya unió o deshizo la unión de esta carga, el automático no la toca más
  if (await tocadaPorPersona(sb, carga.id)) return { union: null, posibles: [] }
  const fin = carga.fin_at ? new Date(carga.fin_at).getTime() : null
  const base = new Date(carga.created_at || ahora).getTime()
  const desde = fin != null ? fin - 2 * HORA : base - 12 * HORA
  const hasta = fin != null ? fin + 60 * MIN : ahora
  const libres = await candidatos(sb, puesto, desde, hasta, carga.id)
  const porTexto = emparejar(
    { observacion: carga.observacion_planta, patente: carga.patente_planta, fin },
    libres.map((d) => ({ id: d.id, remito: d.remito, tipo: d.remito_tipo, patente: d.mixers?.license_plate || null, at: new Date(d.created_at).getTime() })),
  )
  const porHora = !porTexto && fin != null
    ? emparejarPorHora({ fin, m3: num(carga.m3) }, libres.map((d) => ({ id: d.id, at: new Date(d.created_at).getTime(), m3: num(d.quantity_m3), formula_id: d.formula_id })))
    : { id: null, union: null, posibles: [] as string[] }
  const id = porTexto?.id || porHora.id
  const union = porTexto?.union || porHora.union
  let choque = false
  if (id && union) {
    const d = libres.find((x) => x.id === id)!
    const { data: act, error } = await sb.from("cargas").update({ ...camposDeDespacho(d), union_remito: union }).eq("id", carga.id).is("dispatch_id", null).select("id")
    if (error && !esChoqueDespacho(error)) throw error
    if (error) choque = true
    else if (act?.length) {
      await registrarEventoSb(sb, { carga_id: carga.id, puesto_id: puesto.id, tipo: "union", at: new Date(ahora).toISOString(), detalle: { modo: "automatico", union, a: d.id, remito: d.remito }, usuario: USUARIO_PUENTE })
      await cerrarAlertas(sb, carga.id, `Unida ${union}`)
      return { union, posibles: porHora.posibles }
    }
  }
  if (o.conAlerta) {
    const posibles = porHora.posibles.slice(0, 5).map((pid) => { const d = libres.find((x) => x.id === pid)!; return { id: pid, remito: `${d.remito_tipo || ""} ${d.remito || ""}`.trim(), patente: d.mixers?.license_plate || null, hora: hhmmAR(d.created_at), m3: num(d.quantity_m3) } })
    const detalle = { m3: num(carga.m3), hora: carga.fin_at ? hhmmAR(carga.fin_at) : null, receta: carga.receta_numero ?? null, posibles, ...(choque ? { nota: "El despacho que correspondía ya tenía otra carga." } : {}) }
    const { data: ab } = await sb.from("alertas_carga").select("id").eq("carga_id", carga.id).eq("tipo", "carga_desde_indumix").in("estado", ["abierta", "esperando_planta"]).limit(1)
    const { data: ab2 } = ab?.length ? await sb.from("alertas_carga").select("detalle").eq("id", ab[0].id).maybeSingle() : { data: null }
    // Solo si cambió (M1 lo vuelve a correr en cada estado)
    if (ab?.length) { if (JSON.stringify(ab2?.detalle ?? null) !== JSON.stringify(detalle)) await sb.from("alertas_carga").update({ detalle, updated_at: new Date().toISOString() }).eq("id", ab[0].id) }
    else await sb.from("alertas_carga").insert({ puesto_id: puesto.id, tipo: "carga_desde_indumix", carga_id: carga.id, receta_numero: carga.receta_numero ?? null, titulo: `Carga de Indumix sin despacho (N° ${carga.contador_planta ?? "?"})`, detalle })
  }
  return { union: null, posibles: porHora.posibles, choque }
}

/** Dónde se uniría una carga (texto + hora y m³) contra una lista de despachos. */
function buscarUnion(carga: Fila, libres: Fila[]) {
  const fin = carga.fin_at ? new Date(carga.fin_at).getTime() : null
  const porTexto = emparejar(
    { observacion: carga.observacion_planta, patente: carga.patente_planta, fin },
    libres.map((d) => ({ id: d.id, remito: d.remito, tipo: d.remito_tipo, patente: d.mixers?.license_plate || null, at: new Date(d.created_at).getTime() })),
  )
  const porHora = !porTexto && fin != null
    ? emparejarPorHora({ fin, m3: num(carga.m3) }, libres.map((d) => ({ id: d.id, at: new Date(d.created_at).getTime(), m3: num(d.quantity_m3), formula_id: d.formula_id })))
    : { id: null, union: null, posibles: [] as string[] }
  return { id: porTexto?.id || porHora.id || null, union: porTexto?.union || porHora.union || null, posibles: porHora.posibles }
}

/**
 * El emparejador para una carga del puente falso (I5): primero con los despachos DE PRUEBA (se une de verdad, para
 * probar uniones); si no, con los reales en modo «solo avisar»: no escribe `dispatch_id`, deja un evento `union` con
 * `modo: "solo_aviso"` y «habría unido a …» (uno por carga y despacho). Con `conAlerta`, la alerta «sin despacho»
 * queda marcada del falso y SIN posibles (nadie la puede unir a mano a un despacho real desde la alerta).
 */
async function emparejarFalso(sb: SB, puesto: PuestoMin, carga: Fila, ahora: number, o: { conAlerta: boolean }): Promise<{ union: string | null; posibles: string[]; habria?: string }> {
  const fin = carga.fin_at ? new Date(carga.fin_at).getTime() : null
  const base = new Date(carga.created_at || ahora).getTime()
  const desde = fin != null ? fin - 2 * HORA : base - 12 * HORA
  const hasta = fin != null ? fin + 60 * MIN : ahora
  const dePrueba = await candidatos(sb, puesto, desde, hasta, carga.id, true)
  const p = buscarUnion(carga, dePrueba)
  if (p.id && p.union) {
    const d = dePrueba.find((x) => x.id === p.id)!
    const { data: act, error } = await sb.from("cargas").update({ ...camposDeDespacho(d), union_remito: p.union }).eq("id", carga.id).is("dispatch_id", null).select("id")
    if (error && !esChoqueDespacho(error)) throw error
    if (!error && act?.length) {
      await registrarEventoSb(sb, { carga_id: carga.id, puesto_id: puesto.id, tipo: "union", at: new Date(ahora).toISOString(), detalle: { modo: "automatico", union: p.union, a: d.id, remito: d.remito, prueba: true }, usuario: USUARIO_FALSO })
      return { union: p.union, posibles: p.posibles }
    }
  }
  const reales = await candidatos(sb, puesto, desde, hasta, carga.id, false)
  const r = buscarUnion(carga, reales)
  let habria: string | undefined
  if (r.id && r.union) {
    const d = reales.find((x) => x.id === r.id)!
    habria = `habría unido al remito ${`${d.remito_tipo || ""} ${d.remito || ""}`.trim() || d.id} (${r.union})`
    await registrarEventoSb(sb, {
      carga_id: carga.id, puesto_id: puesto.id, tipo: "union", at: new Date(ahora).toISOString(), usuario: USUARIO_FALSO, pedido: `${PREFIJO_FALSO}habria:${carga.id}:${d.id}`,
      detalle: { modo: "solo_aviso", union: r.union, habria: d.id, remito: d.remito ?? null, texto: habria },
    })
  }
  if (o.conAlerta) {
    const detalle = { m3: num(carga.m3), hora: carga.fin_at ? hhmmAR(carga.fin_at) : null, receta: carga.receta_numero ?? null, posibles: [], falso: true, nota: `Puente falso (prueba): ${habria || "sin despacho de prueba"}. No se une a despachos reales.` }
    const { data: ab } = await sb.from("alertas_carga").select("id").eq("carga_id", carga.id).eq("tipo", "carga_desde_indumix").in("estado", ["abierta", "esperando_planta"]).limit(1)
    if (!ab?.length) await sb.from("alertas_carga").insert({ puesto_id: puesto.id, tipo: "carga_desde_indumix", carga_id: carga.id, receta_numero: carga.receta_numero ?? null, titulo: `Puente falso · carga sin despacho (N° ${carga.contador_planta ?? "?"})`, detalle })
  }
  return { union: null, posibles: [], ...(habria ? { habria } : {}) }
}

/** ¿Alguna persona (no el puente) unió, deshizo o marcó esta carga? (H4) */
export async function tocadaPorPersona(sb: SB, cargaId: string): Promise<boolean> {
  const { data } = await sb.from("cargas_eventos").select("usuario").eq("carga_id", cargaId).eq("tipo", "union").limit(20)
  return ((data || []) as Fila[]).some((e) => e.usuario && e.usuario !== USUARIO_PUENTE && e.usuario !== USUARIO_FALSO)
}

/**
 * M1: vuelve a correr el automático sobre las cargas de la planta real sin despacho de las últimas 2 h que ya tienen
 * hora de fin (un despacho que se grabó después de la carga). Respeta H4 (no toca lo que tocó una persona).
 * Primero las que tienen lo programado elegido (su remito es suyo: se unen antes que el respaldo por hora y m³).
 */
export async function reintentarAuto(sb: SB, puesto: PuestoMin, ahora: number): Promise<number> {
  let n = (await unirProgramados(sb, puesto, ahora)).length
  const { data } = await sb.from("cargas").select("*").eq("puesto_id", puesto.id).eq("origen", "indumix").eq("estado", "leida").is("dispatch_id", null)
    .not("fin_at", "is", null).gte("created_at", new Date(ahora - 2 * HORA).toISOString()).limit(10)
  for (const c of (data || []) as Fila[]) {
    if (c.simulada || c.resolucion?.modo === "sin_despacho" || c.pedido_id) continue
    const r = await emparejarAuto(sb, puesto, c, ahora, { conAlerta: true })
    if (r.union) n++
  }
  return n
}

/**
 * H4 para lo programado: elegir lo programado ES pedir que se una solo al remito del pedido. Si la última vez que una
 * persona tocó la unión fue otra cosa (unir, cambiar, deshacer, "no es de un despacho"), el automático no la toca.
 * Una sola consulta para todas las cargas.
 */
export async function programadasBloqueadas(sb: SB, cargaIds: string[]): Promise<Set<string>> {
  if (!cargaIds.length) return new Set()
  const { data } = await sb.from("cargas_eventos").select("carga_id, usuario, detalle, created_at").in("carga_id", cargaIds).eq("tipo", "union").order("created_at", { ascending: false }).limit(500)
  const ultima = new Map<string, Fila>()
  for (const e of (data || []) as Fila[]) {
    if (!e.usuario || e.usuario === USUARIO_PUENTE || e.usuario === USUARIO_FALSO || ultima.has(e.carga_id)) continue
    ultima.set(e.carga_id, e)
  }
  return new Set([...ultima].filter(([, e]) => e.detalle?.modo !== "programado").map(([id]) => id))
}
export const programadoBloqueado = async (sb: SB, cargaId: string) => (await programadasBloqueadas(sb, [cargaId])).has(cargaId)

/** Desde cuándo se buscan cargas programadas sin remito: las 00:00 de AYER (Argentina), para avisar las del día que terminó. */
const desdeAyerAR = (ahora: number) => Date.parse(`${diaAR(ahora)}T00:00:00-03:00`) - 24 * HORA

/**
 * Une las cargas que tienen lo programado elegido (pedido, sin despacho) con el remito de su pedido cuando aparece
 * (`unirPorPedido`: misma planta, mismo pedido, de 1 h antes del inicio al fin del día, por camión o patente escrita
 * en Indumix, sin llevarse el remito del camión de otra carga, desempate por m³, en orden de hora). Nunca pisa un
 * despacho ya puesto (`is dispatch_id null`), respeta H4 y no toca el despacho.
 * Las que no se pueden unir con seguridad (remitos dudosos), las de un día que terminó sin remito y las que a las 4 h
 * del fin no tienen ningún remito posible vuelven a «¿Qué camión es?»: se abre (o reabre) su alerta. Devuelve las
 * cargas que unió.
 */
export async function unirProgramados(sb: SB, puesto: PuestoMin, ahora: number): Promise<string[]> {
  if (puesto.sistema !== "indumix") return []
  const desdeAyer = new Date(desdeAyerAR(ahora)).toISOString()
  const { data } = await sb.from("cargas").select("*").eq("puesto_id", puesto.id).eq("origen", "indumix").eq("estado", "leida").is("dispatch_id", null)
    .not("pedido_id", "is", null).gte("created_at", desdeAyer).limit(60)
  const todas = ((data || []) as Fila[]).filter((c) => !c.simulada && !esDelFalso(c) && c.resolucion?.modo !== "sin_despacho" && c.pedido_id)
  const bloqueadas = await programadasBloqueadas(sb, todas.map((c) => c.id))
  const esperan = todas.filter((c) => !bloqueadas.has(c.id))
  if (!esperan.length) return []
  // Las otras cargas sin despacho con la patente escrita en Indumix: el remito de ese camión es de ellas
  const { data: ot } = await sb.from("cargas").select("id, mixer_id, patente_planta, resolucion").eq("puesto_id", puesto.id).eq("origen", "indumix").eq("estado", "leida").is("dispatch_id", null)
    .is("pedido_id", null).not("patente_planta", "is", null).gte("created_at", desdeAyer).limit(100)
  const otras = ((ot || []) as Fila[]).filter((c) => c.resolucion?.modo !== "sin_despacho")
  const pedidos = [...new Set(esperan.map((c) => c.pedido_id as string))]
  const desde = Math.min(...esperan.map((c) => Date.parse(c.inicio_at || c.fin_at || c.created_at))) - PEDIDO_ANTES_MS
  const { data: ds } = await sb.from("dispatches").select("id, remito, remito_tipo, created_at, mixer_id, formula_id, scheduled_dispatch_id, quantity_m3, mixers(license_plate)")
    .eq("plant_id", puesto.plant_id).eq("is_test_dispatch", false).in("scheduled_dispatch_id", pedidos).gte("created_at", new Date(desde).toISOString())
  const lista = (ds || []) as Fila[]
  const ids = lista.map((d) => d.id)
  const { data: cs } = ids.length ? await sb.from("cargas").select("id, dispatch_id, estado, completa_carga_id").in("dispatch_id", ids) : { data: [] }
  const vivas = new Set(((cs || []) as Fila[]).filter((c) => !c.completa_carga_id && !NO_VIVAS.includes(c.estado)).map((c) => c.dispatch_id))
  const libres = lista.filter((d) => !vivas.has(d.id))
  const r = unirPorPedido(
    esperan.map((c) => ({ id: c.id, pedido_id: c.pedido_id, mixer_id: c.mixer_id ?? null, patente_planta: c.patente_planta ?? null, m3: num(c.m3), inicio_at: c.inicio_at, fin_at: c.fin_at, created_at: c.created_at })),
    libres.map((d) => ({ id: d.id, scheduled_dispatch_id: d.scheduled_dispatch_id, mixer_id: d.mixer_id ?? null, patente: d.mixers?.license_plate || null, m3: num(d.quantity_m3), created_at: d.created_at })),
    otras.map((c) => ({ id: c.id, mixer_id: c.mixer_id ?? null, patente_planta: c.patente_planta })),
  )
  const unidas: string[] = []
  for (const par of r.unidas) {
    const d = libres.find((x) => x.id === par.dispatch_id)!
    const { data: act, error } = await sb.from("cargas").update({ ...camposDeDespacho(d), union_remito: UNION.programado })
      .eq("id", par.carga_id).is("dispatch_id", null).eq("pedido_id", d.scheduled_dispatch_id).select("id")
    if (error) { if (esChoqueDespacho(error)) continue; throw error }
    if (!act?.length) continue
    await registrarEventoSb(sb, { carga_id: par.carga_id, puesto_id: puesto.id, tipo: "union", at: new Date(ahora).toISOString(), detalle: { modo: "por_pedido", union: UNION.programado, a: d.id, remito: d.remito, pedido_id: d.scheduled_dispatch_id }, usuario: USUARIO_PUENTE })
    await cerrarAlertas(sb, par.carga_id, `Unida ${UNION.programado} (remito ${d.remito || "s/n"})`)
    unidas.push(par.carga_id)
  }
  // Las que no se unieron: ¿vuelven a «¿Qué camión es?»?
  for (const c of esperan) {
    if (unidas.includes(c.id) || r.unidas.some((x) => x.carga_id === c.id)) continue
    const dudosa = r.dudosas.find((x) => x.carga_id === c.id)
    const motivo = avisoProgramado(c, ahora, { dudosa: !!dudosa, contra: !!dudosa?.contra, sinRemito: r.sinRemito.includes(c.id) })
    if (!motivo) continue
    const posibles = (dudosa?.posibles || []).slice(0, 5).map((pid) => { const d = libres.find((x) => x.id === pid)!; return { id: pid, remito: `${d.remito_tipo || ""} ${d.remito || ""}`.trim(), patente: d.mixers?.license_plate || null, hora: hhmmAR(d.created_at), m3: num(d.quantity_m3) } })
    await abrirAlertaProgramada(sb, puesto, c, { motivo, posibles })
  }
  return unidas
}

/**
 * La alerta «Carga programada sin remito»: si hay una abierta, se actualiza (solo si cambió); si la última se cerró sola
 * (al elegir lo programado), se reabre; si no hay ninguna, se crea. Una resuelta por una persona no se reabre.
 */
async function abrirAlertaProgramada(sb: SB, puesto: PuestoMin, c: Fila, o: { motivo: string; posibles: { id: string; remito: string; patente: string | null; hora: string; m3: number | null }[] }) {
  const detalle = { programado: true, pedido_id: c.pedido_id, viaje_id: c.viaje_id ?? null, nota: o.motivo, m3: num(c.m3), hora: c.fin_at ? hhmmAR(c.fin_at) : null, receta: c.receta_numero ?? null, posibles: o.posibles }
  const { data: al } = await sb.from("alertas_carga").select("id, estado, detalle").eq("carga_id", c.id).eq("tipo", "carga_desde_indumix").order("created_at", { ascending: false }).limit(1)
  const a = (al || [])[0] as Fila | undefined
  const ahoraIso = new Date().toISOString()
  if (a && ["abierta", "esperando_planta"].includes(a.estado)) {
    if (JSON.stringify(a.detalle ?? null) !== JSON.stringify(detalle)) await sb.from("alertas_carga").update({ detalle, updated_at: ahoraIso }).eq("id", a.id)
    return
  }
  if (a && a.estado === "cerrada_sola") {
    await sb.from("alertas_carga").update({ estado: "abierta", resuelta_at: null, resuelta_por: null, motivo: null, detalle, updated_at: ahoraIso }).eq("id", a.id)
    return
  }
  if (a) return
  await sb.from("alertas_carga").insert({ puesto_id: puesto.id, tipo: "carga_desde_indumix", carga_id: c.id, receta_numero: c.receta_numero ?? null, titulo: `Carga programada sin remito (N° ${c.contador_planta ?? "?"})`, detalle })
}

/**
 * Los eventos de un estado del puente, en orden (M4 y M5). Cada uno: se graba PRIMERO con su `pedido` (el mismo id
 * dos veces no se procesa dos veces) y después, si es de carga, se procesa (9.2); si el proceso falla, se borra el
 * evento para que el puente lo reintente. Más de TOPE_CARGAS_HORA cargas nuevas por hora: se anota y no se crea nada.
 * Lo del puente falso (instancia "falso…") queda con el pedido "falso-…" y la carga marcada (H5).
 * Modo sombra (spec 2026-12-23): por cada `carga_nueva` del puesto real en A, una foto de lo que la etapa B hubiera
 * escrito (`lib/carga/sombra-servidor.ts`), como evento `sombra`. Se saca ANTES de grabar el evento del puente (si la
 * función muere en esos 2 s, el reintento no queda «duplicado» y la carga no se pierde). Nunca frena ni cambia lo de
 * arriba.
 */
export async function procesarEventosEstado(sb: SB, puesto: PuestoMin, eventos: EventoPuente[], o: { deriva: number; ahora: number; instancia: string }): Promise<Record<string, "ok" | "duplicado" | "rechazado">> {
  const falso = o.instancia.startsWith("falso")
  const usuario = falso ? USUARIO_FALSO : USUARIO_PUENTE
  const resultado: Record<string, "ok" | "duplicado" | "rechazado"> = {}
  // vence las "Próxima carga" de más de 2 h (el falso no: son de la planta real, I5)
  if (eventos.length && !falso) await proximaVigente(sb, puesto.id, o.ahora)
  for (const ev of eventos) {
    const pedido = `${falso ? PREFIJO_FALSO : "pte:"}${ev.id}`
    if (await yaProcesadoSb(sb, pedido)) { resultado[ev.id] = "duplicado"; continue }
    const at = ev.at_pc ? horaCorregida(ev.at_pc, o.deriva, o.ahora) : null
    if (ev.at_pc && !at) { resultado[ev.id] = "rechazado"; continue }
    const deCarga = EVENTOS_DE_CARGA.includes(ev.tipo)
    const detalle: Record<string, unknown> = { ...ev.datos, contador: ev.contador, fin_estimado: ev.fin_estimado || undefined, instancia: o.instancia }
    if (EVENTOS_QUE_CREAN.includes(ev.tipo)) {
      const { data: ult } = await sb.from("cargas_eventos").select("id").eq("puesto_id", puesto.id).in("tipo", ["carga_nueva", "carga_terminada", "visto_tarde"])
        .gte("created_at", new Date(o.ahora - HORA).toISOString()).limit(TOPE_CARGAS_HORA + 1)
      if ((ult || []).length >= TOPE_CARGAS_HORA) {
        await registrarEventoSb(sb, { carga_id: null, puesto_id: puesto.id, tipo: "tope_cargas", at: at || new Date(o.ahora).toISOString(), detalle: { ...detalle, tipo_original: ev.tipo }, usuario, pedido })
        resultado[ev.id] = "rechazado"
        continue
      }
    }
    // Modo sombra: la foto, antes de grabar el evento y de procesar (antes de que se consuma la «Próxima carga»). Solo
    // lee, corta a los 2 s y nunca tira error (si falla, la carga se procesa igual y queda «sin datos»)
    const foto = ev.tipo === "carga_nueva" && at && puesto.sistema === "indumix" && puesto.etapa === "lectura" ? await sacarFoto(sb, puesto, ev, at, o.ahora) : null
    const nuevo = await registrarEventoSb(sb, { carga_id: null, puesto_id: puesto.id, tipo: ev.tipo, at: at || new Date(o.ahora).toISOString(), detalle, usuario, pedido })
    if (!nuevo) { resultado[ev.id] = "duplicado"; continue }
    if (ev.tipo === "receta_editada" && !falso) await avisarRecetaEditada(sb, puesto, ev, at || new Date(o.ahora).toISOString())
    if (!deCarga) await despuesDeEventoV4(sb, puesto, ev, pedido, at, { ahora: o.ahora, falso })
    if (deCarga) {
      let r: Awaited<ReturnType<typeof procesarEventoCarga>>
      try {
        r = await procesarEventoCarga(sb, puesto, ev, at, o.ahora, { falso })
        await sb.from("cargas_eventos").update({ carga_id: r.carga_id, detalle: { ...detalle, accion: r.accion, union: r.union ?? undefined, habria: r.habria ?? undefined } }).eq("pedido", pedido)
      } catch (e) {
        await sb.from("cargas_eventos").delete().eq("pedido", pedido)
        throw e
      }
      if (foto) {
        try { await guardarSombra(sb, puesto, foto, r.carga_id, pedidoSombra(ev.id, falso), usuario) } catch (e) { console.warn("[carga] modo sombra: no se pudo guardar la foto:", (e as Error)?.message || e) }
      }
    }
    resultado[ev.id] = "ok"
  }
  return resultado
}

/**
 * Aviso en el sistema (campanita) por una receta cambiada en Indumix: a AVISO_RECETA_EDITADA. Nunca frena el puente:
 * si falla (o falta la tabla de avisos), se anota en el log y sigue.
 */
export async function avisarRecetaEditada(sb: SB, puesto: PuestoMin, ev: EventoPuente, at: string): Promise<ResultadoNotificar | null> {
  try {
    const d = ev.datos || {}
    const cambios = (Array.isArray(d.cambios) ? d.cambios : []) as CambioReceta[]
    // Lo que dice Indumix de cada salida («CP 40»), del mapa vigente del puesto; si no se puede leer, sin eso
    const nombres: Record<string, string> = {}
    try {
      const { data } = await sb.from("puesto_salidas").select("salida, nombre_planta").eq("puesto_id", puesto.id).is("vigente_hasta", null)
      for (const s of (data || []) as { salida: string; nombre_planta: string | null }[]) if (s.nombre_planta) nombres[s.salida] = s.nombre_planta
    } catch { /* sin nombres de la planta */ }
    const nombrePlanta = (campo: string) => {
      const sal = (CAMPOS_RECETA as Record<string, { salida: string | null } | undefined>)[campo]?.salida
      return sal ? nombres[sal] || null : null
    }
    const receta = d.receta ?? "?"
    const nombre = typeof d.nombre === "string" && d.nombre.trim() ? ` «${d.nombre.trim()}»` : ""
    const partes = cambios.map((c) => textoCambioReceta(c, nombrePlanta(c.campo)))
    partes.push(hhmmAR(at), "en la PC de la planta")
    return await notificar(sb, AVISO_RECETA_EDITADA, {
      tipo: "receta_editada",
      titulo: `Cambio en la receta ${receta}${nombre} de Indumix`,
      texto: partes.join(" · "),
      link: "/carga?pestana=recetas",
      datos: { puesto_id: puesto.id, receta: d.receta ?? null, estado: d.estado ?? null, evento: ev.id, at },
    })
  } catch (e) {
    console.warn("[carga] no se pudo avisar la receta editada:", (e as Error)?.message || e)
    return null
  }
}

// ───────────────────────────── Eventos del v4 (spec 2026-12-23) ─────────────────────────────

/**
 * Lo que se hace con un evento del v4 que no es de carga, después de grabarlo (nunca frena el estado: si falla, se
 * anota en el log y sigue):
 * - intervenciones (suspendida, reanudada, PARAR, manual, corte de Indumix, alarmas) con contador → se unen a la carga
 *   de ese contador (`carga_id`), para marcarla «con intervención manual» (lib/carga/manual.ts);
 * - `indices` con `restaurado` o `verificado` que no es `true` (falso, o null: lo movió una persona o no se pudo
 *   confirmar; I-A) → campanita a los de Carga · editar (6.4.3, `destinatariosPuente`).
 */
export async function despuesDeEventoV4(sb: SB, puesto: PuestoMin, ev: EventoPuente, pedido: string, at: string | null, o: { ahora: number; falso: boolean }) {
  try {
    if (EVENTOS_INTERVENCION.includes(ev.tipo) && ev.contador != null && ev.contador > 0) {
      const c = await cargaPorContador(sb, puesto.id, ev.contador, o.ahora, { cerca: at })
      // Lo del puente falso solo se une a cargas del falso (nunca marca una carga real «con intervención manual»)
      if (c && (!o.falso || esDelFalso(c))) await sb.from("cargas_eventos").update({ carga_id: c.id }).eq("pedido", pedido)
    }
    // No quedó como estaba, no se pudo verificar (B3) o no se sabe cómo quedó (null: una persona o sin confirmar; I-A):
    // todo lo que no es «restaurado y verificado» avisa. Falso y no verificado además frenan el puente (en el script)
    if (ev.tipo === "indices" && ev.datos && (ev.datos.restaurado !== true || ev.datos.verificado !== true) && !o.falso) {
      const d = ev.datos
      const que = d.variable === "Receta.neReceta" ? "la receta abierta en RECETAS" : "el lugar del REPORTE"
      const como = d.restaurado === false ? `no pudo volver al ${d.original ?? "?"}. Dejó de escribir hasta que recarguen la pestaña del puente`
        : d.restaurado === true ? `volvió al ${d.original ?? "?"} pero no pudo verificar que la pantalla quedó igual. Dejó de escribir hasta que recarguen la pestaña del puente`
        : d.cortado_por === "persona" ? `alguien lo cambió en Indumix mientras tanto: se dejó lo que puso la persona (el ${d.original ?? "?"} era el de antes)`
        : `no pudo confirmar cómo quedó (era el ${d.original ?? "?"})`
      await notificar(sb, await destinatariosPuente(sb), {
        tipo: "puente_indice",
        titulo: d.restaurado == null ? "Revisá la pantalla de Indumix" : "El puente no pudo dejar Indumix como estaba",
        texto: `Movió ${que} (${String(d.variable)}) y ${como}. Mirá la pantalla de Indumix en la PC de la planta.`,
        link: "/carga?pestana=recetas",
        datos: { puesto_id: puesto.id, evento: ev.id, at },
      })
    }
  } catch (e) {
    console.warn("[carga] evento del puente v4:", (e as Error)?.message || e)
  }
}

/**
 * Humedad de Indumix contra la medida del acopio del día (spec 2026-12-23, 10.1; decisión 4): por cada árido con
 * material, si difiere más de 1,5 puntos, UNA alerta `humedad` por día y material (con la campanita a los de Carga · editar). No frena
 * nada. La marca de «ya avisado» es un evento con pedido único (`hum:<puesto>:<día>:<material>`), sin tabla nueva.
 * Nunca tira error. Devuelve cuántas alertas abrió.
 */
export async function revisarHumedad(sb: SB, puesto: PuestoMin, humedad: Partial<Record<Salida, number>>, ahora: number, o: { falso?: boolean } = {}): Promise<number> {
  try {
    const dia = diaAR(ahora)
    const { data: sal } = await sb.from("puesto_salidas").select("salida, material_id").eq("puesto_id", puesto.id).is("vigente_hasta", null)
    const aridos = ((sal || []) as Fila[]).filter((x) => ARIDOS.includes(x.salida) && x.material_id && humedad[x.salida as Salida] != null)
    if (!aridos.length) return 0
    const ids = [...new Set(aridos.map((x) => x.material_id as string))]
    const [{ data: med }, { data: mats }] = await Promise.all([
      sb.from("daily_stockpile_humidity").select("material_id, humidity_percent, created_at").eq("plant_id", puesto.plant_id).eq("reading_date", dia).in("material_id", ids),
      sb.from("materials").select("id, name").in("id", ids),
    ])
    let n = 0
    for (const a of aridos) {
      const m = ((med || []) as Fila[]).find((x) => x.material_id === a.material_id)
      const medida = m ? num(m.humidity_percent) : null
      const ind = humedad[a.salida as Salida]!
      if (medida == null || Math.abs(ind - medida) <= HUMEDAD_AVISO_PUNTOS + 1e-9) continue
      const nombre = ((mats || []) as Fila[]).find((x) => x.id === a.material_id)?.name || "Árido"
      const pedido = `${o.falso ? PREFIJO_FALSO : ""}hum:${puesto.id}:${dia}:${a.material_id}`
      const detalle = { salida: a.salida, material_id: a.material_id, indumix: ind, medida, medida_at: m.created_at ?? null, dia, ...(o.falso ? { falso: true } : {}) }
      const nuevo = await registrarEventoSb(sb, { carga_id: null, puesto_id: puesto.id, tipo: "humedad_aviso", at: new Date(ahora).toISOString(), detalle, usuario: o.falso ? USUARIO_FALSO : USUARIO_PUENTE, pedido })
      if (!nuevo) continue
      const fmt = (x: number) => x.toLocaleString("es-AR", { maximumFractionDigits: 1 })
      const titulo = `${o.falso ? "Puente falso (prueba) · " : ""}Humedad ${nombre}: Indumix ${fmt(ind)} % · medida hoy ${fmt(medida)} %${m.created_at ? ` (${hhmmAR(m.created_at)})` : ""}`
      await sb.from("alertas_carga").insert({ puesto_id: puesto.id, tipo: "humedad", titulo, detalle: { ...detalle, motivo: `Difiere ${fmt(Math.abs(ind - medida))} puntos. No frena: Indumix pesa con la humedad que tipea el plantista.` } })
      if (!o.falso) await notificar(sb, await destinatariosPuente(sb), { tipo: "humedad", titulo, texto: `Difiere ${fmt(Math.abs(ind - medida))} puntos. Revisá la humedad cargada en Indumix. No frena la carga.`, link: "/carga", datos: { puesto_id: puesto.id, ...detalle } })
      n++
    }
    return n
  } catch (e) {
    console.warn("[carga] no se pudo revisar la humedad:", (e as Error)?.message || e)
    return 0
  }
}

/**
 * La humedad de Indumix con la que pesó una carga (9.3): la del `carga_nueva` del v4 (`h_arido_1..4`); si no está, la
 * del último evento `humedad` antes del inicio. `cambio` = hubo un evento `humedad` durante la carga.
 */
export async function humedadDeCarga(sb: SB, puestoId: string, carga: Fila): Promise<{ hum: Partial<Record<Salida, number>>; cambio: boolean }> {
  const hum: Partial<Record<Salida, number>> = {}
  const tomar = (d: Fila, pref: string) => { for (const s of ARIDOS) { const v = num(d?.[`${pref}${s}`]); if (v != null && v >= 0 && v <= 100) hum[s] = v } }
  const { data: cn } = await sb.from("cargas_eventos").select("detalle").eq("carga_id", carga.id).eq("tipo", "carga_nueva").limit(1)
  if (cn?.[0]?.detalle) tomar(cn[0].detalle, "h_")
  const ini = carga.inicio_at || null
  if (!Object.keys(hum).length && ini) {
    const { data: h } = await sb.from("cargas_eventos").select("detalle, at").eq("puesto_id", puestoId).eq("tipo", "humedad").lte("at", ini).order("at", { ascending: false }).limit(1)
    if (h?.[0]?.detalle) tomar(h[0].detalle, "")
  }
  let cambio = false
  if (ini && carga.fin_at) {
    const { data: d } = await sb.from("cargas_eventos").select("id").eq("puesto_id", puestoId).eq("tipo", "humedad").gte("at", ini).lte("at", carga.fin_at).limit(1)
    cambio = !!d?.length
  }
  return { hum, cambio }
}

/**
 * Corrimiento (9.3, V8; decisión 5): la carga quedó unida AUTOMÁTICAMENTE por texto («por remito (Observación)» o «por
 * camión y hora») y el remito del reporte tiene otros dígitos. Con CORRIMIENTO_REPORTE "desunir": se desune (evento
 * `union` por: reporte) y se re-une solo si hay UN único despacho libre con ese remito («por reporte de Indumix»); si
 * no, queda sin despacho con su alerta («¿Qué camión es?»). Lo que unió una persona o la «Próxima carga» no se toca
 * (la auditoría muestra la bandera). null = no hizo nada.
 */
export async function corregirUnionConReporte(sb: SB, puesto: PuestoMin, carga: Fila, rep: { numero: number; observacion: string | null }, ahora: number, modo: "desunir" | "avisar" = CORRIMIENTO_REPORTE): Promise<{ accion: "reunida" | "desunida" | "avisar"; union: string | null } | null> {
  const obs = digitos(textoPlanta(rep.observacion))
  if (!obs || !carga?.dispatch_id || digitos(carga.remito) === obs) return null
  if (!["por remito (Observación)", "por camión y hora"].includes(String(carga.union_remito || ""))) return null
  if (await tocadaPorPersona(sb, carga.id)) return null
  if (modo === "avisar") return { accion: "avisar", union: carga.union_remito }
  const fin = carga.fin_at ? Date.parse(carga.fin_at) : Date.parse(carga.created_at || new Date(ahora).toISOString())
  // Una carga del falso solo puede estar unida a despachos de prueba: se corrige entre esos (I5)
  const libres = await candidatos(sb, puesto, fin - 2 * HORA, fin + 60 * MIN, carga.id, esDelFalso(carga))
  const con = libres.filter((d) => d.id !== carga.dispatch_id && digitos(d.remito) === obs)
  const at = new Date(ahora).toISOString()
  await sb.from("cargas").update({ ...SIN_DESPACHO, union_remito: null }).eq("id", carga.id)
  await registrarEventoSb(sb, { carga_id: carga.id, puesto_id: puesto.id, tipo: "union", at, detalle: { modo: "desunir", por: "reporte", de: carga.dispatch_id, remito_antes: carga.remito ?? null, remito_reporte: obs }, usuario: USUARIO_PUENTE })
  if (con.length === 1) {
    const d = con[0]
    const { data: act, error } = await sb.from("cargas").update({ ...camposDeDespacho(d), union_remito: UNION.reporte }).eq("id", carga.id).is("dispatch_id", null).select("id")
    if (error && !esChoqueDespacho(error)) throw error
    if (!error && act?.length) {
      await registrarEventoSb(sb, { carga_id: carga.id, puesto_id: puesto.id, tipo: "union", at, detalle: { modo: "automatico", union: UNION.reporte, a: d.id, remito: d.remito }, usuario: USUARIO_PUENTE })
      await cerrarAlertas(sb, carga.id, `Unida ${UNION.reporte}`)
      return { accion: "reunida", union: UNION.reporte }
    }
  }
  const posibles = con.slice(0, 5).map((d) => ({ id: d.id, remito: `${d.remito_tipo || ""} ${d.remito || ""}`.trim(), patente: d.mixers?.license_plate || null, hora: hhmmAR(d.created_at), m3: num(d.quantity_m3) }))
  const detalle = { m3: num(carga.m3), hora: carga.fin_at ? hhmmAR(carga.fin_at) : null, receta: carga.receta_numero ?? null, posibles, nota: `El reporte de Indumix dice el remito ${obs} y estaba unida al ${carga.remito || "?"}: se deshizo la unión.` }
  const { data: ab } = await sb.from("alertas_carga").select("id").eq("carga_id", carga.id).eq("tipo", "carga_desde_indumix").order("created_at", { ascending: false }).limit(1)
  if (ab?.length) await sb.from("alertas_carga").update({ estado: "abierta", resuelta_at: null, resuelta_por: null, motivo: null, detalle, updated_at: at }).eq("id", ab[0].id)
  else await sb.from("alertas_carga").insert({ puesto_id: puesto.id, tipo: "carga_desde_indumix", carga_id: carga.id, receta_numero: carga.receta_numero ?? null, titulo: `Carga de Indumix sin despacho (N° ${carga.contador_planta ?? rep.numero})`, detalle })
  return { accion: "desunida", union: null }
}

// ───────────────────────────── 9.3 · Reporte ─────────────────────────────

/**
 * Un reporte de Indumix (con la llave `lee_reportes`). Completa la carga del mismo contador (sin cambiar su despacho)
 * o la crea con la hora estimada. Idempotente por `pedido = 'rep:' + huella`.
 * Desde el v4 (spec 2026-12-23, 9.3): con el mapa confirmado, por salida R = receta por m³, T = teórico, C = real, la
 * humedad de Indumix al arrancar (áridos) y el teórico corregido CALCULADO; los textos del reporte quedan en el evento
 * `reporte`; y el corrimiento de una unión automática se corrige con el remito del reporte (P5 confirmado).
 * `mapa`, `humedadConfirmada` y `textosConfirmados`: para el puente falso y las pruebas (por defecto, los de la planta).
 */
export async function procesarReporte(sb: SB, puesto: PuestoMin, cuerpo: CuerpoReporte, o: {
  huella: string; deriva: number; ahora: number; corregir: (pc: string | null) => string | null
  mapa?: MapaReporte; humedadConfirmada?: boolean; textosConfirmados?: boolean
  /** puente falso: queda marcado (se borra con --limpiar) y nunca toca una carga que no sea del falso */
  falso?: boolean
}) {
  const pedido = `${o.falso ? PREFIJO_FALSO : ""}rep:${o.huella}`
  if (await yaProcesadoSb(sb, pedido)) return { ok: true, duplicado: true }
  const r = reporteDesdeIndumix(cuerpo.crudo, o.mapa ?? MAPA_REPORTE)
  if (!r.ok) return { ok: true, descartado: r.motivo }
  const rep = r.reporte
  // Horas: lo visto en vivo (corregido) manda; si no, HoraFin pasada a hora real con una referencia del mismo día
  let inicio = o.corregir(cuerpo.vivo?.inicio_pc ?? null)
  let fin = o.corregir(cuerpo.vivo?.fin_pc ?? null)
  let estimada = false
  if (!fin) {
    let ref: { plcSeg: number; puenteMs: number } | null = null
    const relojPc = cuerpo.reloj_ref ? o.corregir(cuerpo.reloj_ref.pc_at) : null
    const relojSeg = cuerpo.reloj_ref ? segundosPlc(cuerpo.reloj_ref.plc) : null
    if (relojPc && relojSeg != null) ref = { plcSeg: relojSeg, puenteMs: Date.parse(relojPc) }
    else {
      const { data: ant } = await sb.from("cargas").select("fin_plc, fin_at").eq("puesto_id", puesto.id).eq("hora_estimada", false).not("fin_at", "is", null)
        .gte("fin_at", new Date(o.ahora - 24 * HORA).toISOString()).order("fin_at", { ascending: false }).limit(5)
      const a = ((ant || []) as Fila[]).find((x) => segundosPlc(x.fin_plc) != null)
      if (a) ref = { plcSeg: segundosPlc(a.fin_plc)!, puenteMs: Date.parse(a.fin_at) }
    }
    const ms = ref ? horaEstimada(rep.fin_plc, ref) : null
    if (ms != null && ms <= o.ahora + 2 * MIN && ms >= o.ahora - 7 * 86400_000) { fin = new Date(ms).toISOString(); estimada = true }
  }
  const datos = {
    inicio_plc: rep.inicio_plc, fin_plc: rep.fin_plc, m3_cargados: rep.m3, ciclos: rep.ciclos, receta_numero: rep.receta,
    patente_planta: rep.camion?.slice(0, 20) ?? null, cliente_planta: rep.cliente?.slice(0, 20) ?? null, observacion_planta: rep.observacion?.slice(0, 30) ?? null,
  }
  // H2: la del mismo número (12 h, después del último reinicio), si no tiene otro HoraFin; si no (reporte atrasado o de
  // antes de un reinicio), la del mismo número con el mismo HoraIni y HoraFin de los últimos 7 días
  let carga = await cargaPorContador(sb, puesto.id, rep.numero, o.ahora)
  if (carga && carga.fin_plc && carga.fin_plc !== rep.fin_plc) carga = null
  if (!carga && rep.fin_plc) {
    const { data: viejas } = await sb.from("cargas").select("*").eq("puesto_id", puesto.id).eq("contador_planta", rep.numero).eq("fin_plc", rep.fin_plc)
      .gte("created_at", new Date(o.ahora - 7 * 24 * HORA).toISOString()).order("created_at", { ascending: false }).limit(5)
    carga = ((viejas || []) as Fila[]).find((c) => !c.inicio_plc || c.inicio_plc === rep.inicio_plc) || null
  }
  if (o.falso && carga && carga.created_by !== USUARIO_FALSO && carga.nota !== NOTA_FALSO) return { ok: true, descartado: "El puente falso no toca cargas reales." }
  if (carga) {
    const cambios: Record<string, unknown> = { ...sinNulos(datos) }
    if (fin && (!carga.fin_at || carga.hora_estimada)) { cambios.fin_at = fin; cambios.hora_estimada = estimada }
    if (inicio && !carga.inicio_at) cambios.inicio_at = inicio
    if (!carga.m3 && rep.m3) cambios.m3 = rep.m3
    await sb.from("cargas").update(cambios).eq("id", carga.id)
    carga = { ...carga, ...cambios }
  } else {
    const { data: ins, error } = await sb.from("cargas").insert({
      ...sinNulos(datos), contador_planta: rep.numero, puesto_id: puesto.id, plant_id: puesto.plant_id, estado: "leida", origen: "indumix", m3: rep.m3,
      inicio_at: inicio, fin_at: fin, hora_estimada: !inicio || estimada || !fin, dia_planta: fin || inicio ? diaAR((fin || inicio)!) : null, created_by: o.falso ? USUARIO_FALSO : USUARIO_PUENTE,
      ...(o.falso ? { nota: NOTA_FALSO } : {}),
    }).select("*").single()
    if (error) throw error
    carga = ins
  }
  // Materiales (solo con el mapa confirmado) y agua extra
  let humedadCambio = false
  if (rep.lineas.length) {
    const { data: sal } = await sb.from("puesto_salidas").select("salida, material_id, unidad_planta").eq("puesto_id", puesto.id).is("vigente_hasta", null)
    // La humedad de Indumix al arrancar (solo con el grupo humedad confirmado: si no, sin humedad ni corrección)
    const h = (o.humedadConfirmada ?? VARIABLES_EXTRA.humedad.confirmado) ? await humedadDeCarga(sb, puesto.id, carga) : { hum: {}, cambio: false }
    humedadCambio = h.cambio
    const filas = rep.lineas.map((l) => {
      const s = ((sal || []) as Fila[]).find((x) => x.salida === l.salida)
      return {
        carga_id: carga.id, ciclo: 0, salida: l.salida, material_id: s?.material_id ?? null, receta_por_m3: l.receta_por_m3, teorico: l.teorico,
        humedad_pct: grupoDeSalida(l.salida) === "arido" ? h.hum[l.salida] ?? null : null, teorico_corregido: teoricoCorregido(l.salida, rep.lineas, h.hum), real: l.real, extra: 0,
        unidad: s?.unidad_planta ?? null,
      }
    })
    await sb.from("cargas_materiales").upsert(filas, { onConflict: "carga_id,ciclo,salida" })
    const tol = (puesto.tolerancias as { pesaje?: Record<string, number> } | undefined)?.pesaje
    const conDesvio = filas.some((f) => desvio({ grupo: grupoDeSalida(f.salida), teorico_corregido: f.teorico_corregido, real: f.real }, tol as never))
    await sb.from("cargas").update({ estado_auditoria: conDesvio ? "con_desvios" : "ok" }).eq("id", carga.id)
  }
  if (rep.agua_extra) {
    const { error } = await sb.from("cargas_agua_extra").insert({ carga_id: carga.id, dispatch_id: carga.dispatch_id ?? null, at: fin || new Date(o.ahora).toISOString(), litros: rep.agua_extra, despues_de_terminar: false, origen: "indumix_reporte", pedido: `${o.falso ? PREFIJO_FALSO : ""}rep-agua:${o.huella}` })
    if (error && !esDuplicado(error)) throw error
  }
  // Corrimiento (9.3): con P5 confirmado, el remito del reporte corrige una unión automática equivocada
  const corr = (o.textosConfirmados ?? REPORTE_TEXTOS_CONFIRMADO) ? await corregirUnionConReporte(sb, puesto, carga, rep, o.ahora) : null
  const em = corr && corr.accion !== "avisar" ? { union: corr.union } : await emparejarAuto(sb, puesto, carga, o.ahora, { conAlerta: true })
  await registrarEventoSb(sb, {
    carga_id: carga.id, puesto_id: puesto.id, tipo: "reporte", at: fin || new Date(o.ahora).toISOString(),
    detalle: {
      numero: rep.numero, receta: rep.receta, m3: rep.m3, materiales: rep.lineas.length, hora_estimada: estimada, camion: rep.camion, observacion: rep.observacion,
      ...(humedadCambio ? { humedad_cambio: true } : {}), ...(corr ? { corrimiento: corr.accion } : {}),
    },
    usuario: o.falso ? USUARIO_FALSO : USUARIO_PUENTE, pedido,
  })
  const union = corr && corr.accion !== "avisar" ? corr.union : carga.union_remito || em.union || null
  return { ok: true, carga_id: carga.id, union }
}

// ───────────────────────────── 9.6 · Lo que elige el plantista ─────────────────────────────

type Resultado = { ok: true; carga_id?: string } | { ok: false; error: string; status: number }

async function despachoValido(sb: SB, puesto: PuestoMin, dispatchId: string): Promise<{ d: Fila } | { error: string; status: number }> {
  if (!/^[0-9A-Za-z-]{1,64}$/.test(dispatchId)) return { error: "Falta el despacho.", status: 400 }
  const { data: d } = await sb.from("dispatches").select("id, plant_id, remito, remito_tipo, quantity_m3, mixer_id, formula_id, scheduled_dispatch_id, is_test_dispatch, created_at, mixers(license_plate)").eq("id", dispatchId).maybeSingle()
  if (!d) return { error: "El despacho no existe (¿se anuló?).", status: 404 }
  if (d.plant_id !== puesto.plant_id) return { error: "Ese despacho es de otra planta.", status: 400 }
  if (d.is_test_dispatch) return { error: "Es un despacho de prueba.", status: 400 }
  return { d }
}

/** ¿El despacho tiene otra carga viva (sin contar `excepto`)? */
async function tieneCargaViva(sb: SB, dispatchId: string, excepto: string | null): Promise<boolean> {
  const { data } = await sb.from("cargas").select("id, estado, completa_carga_id").eq("dispatch_id", dispatchId)
  return ((data || []) as Fila[]).some((c) => c.id !== excepto && !c.completa_carga_id && !NO_VIVAS.includes(c.estado))
}

/**
 * «Programado para hoy» (17/12) para la lista de /carga: los viajes planificados de hoy de la planta sin despachar y
 * sin carga viva (la propia `exceptoCarga` no cuenta) y, si un pedido de hoy no tiene viajes planificados, el pedido
 * con sus m³ pendientes. Solo lee.
 */
export async function programadosDeHoy(sb: SB, puesto: PuestoMin, ahora: number, exceptoCarga: string | null = null, o: { conProxima?: boolean } = {}): Promise<ProgramadoLista[]> {
  const { desde, hasta } = rangoDiaAR(ahora)
  const [vs, ps] = await Promise.all([
    sb.from("viajes").select("id, pedido_id, plant_id, n, m3, hora_carga, mixer_id, estado, dispatch_id, mixers(license_plate), scheduled_dispatches(status, suspendido_at, clients(name), construction_sites(name))")
      .eq("plant_id", puesto.plant_id).eq("estado", "planificado").gte("hora_carga", new Date(desde).toISOString()).lt("hora_carga", new Date(hasta).toISOString()).order("hora_carga").limit(300),
    sb.from("scheduled_dispatches").select("id, plant_id, status, suspendido_at, quantity_m3, dispatched_m3, scheduled_arrival_time, clients(name), construction_sites(name)")
      .eq("plant_id", puesto.plant_id).gte("scheduled_arrival_time", new Date(desde).toISOString()).lt("scheduled_arrival_time", new Date(hasta).toISOString()).limit(300),
  ])
  if (vs.error) throw vs.error
  if (ps.error) throw ps.error
  const viajes = ((vs.data || []) as Fila[]).map((v) => ({
    id: v.id, pedido_id: v.pedido_id, plant_id: v.plant_id, n: Number(v.n), m3: num(v.m3), hora_carga: v.hora_carga, mixer_id: v.mixer_id ?? null, estado: v.estado, dispatch_id: v.dispatch_id ?? null,
    patente: v.mixers?.license_plate || null, obra: v.scheduled_dispatches?.construction_sites?.name || null, cliente: v.scheduled_dispatches?.clients?.name || null,
    suspendido: !!v.scheduled_dispatches?.suspendido_at || ["cancelled", "completed", "delivered"].includes(String(v.scheduled_dispatches?.status || "")),
  }))
  const ids = viajes.map((v) => v.id)
  const { data: cs } = ids.length ? await sb.from("cargas").select("id, viaje_id, estado").in("viaje_id", ids) : { data: [] }
  // «Por cargar» (17/12): el viaje elegido como «Próxima carga» (carga `pendiente`) sigue en la lista, marcado
  const ocupados = new Set(((cs || []) as Fila[]).filter((c) => c.id !== exceptoCarga && !NO_VIVAS.includes(c.estado) && !(o.conProxima && c.estado === "pendiente")).map((c) => c.viaje_id))
  const pedidos = ((ps.data || []) as Fila[]).map((p) => ({
    id: p.id, plant_id: p.plant_id, status: p.status ?? null, quantity_m3: num(p.quantity_m3), dispatched_m3: num(p.dispatched_m3), scheduled_arrival_time: p.scheduled_arrival_time ?? null,
    obra: p.construction_sites?.name || null, cliente: p.clients?.name || null, suspendido_at: p.suspendido_at ?? null,
  }))
  return programadosParaElegir({ viajes, pedidos, plantId: puesto.plant_id, ocupados })
}

/**
 * Lo programado que se puede elegir: un viaje planificado de HOY de la planta, sin carga, o un pedido de HOY abierto con
 * m³ pendientes; en los dos casos, del pedido no suspendido ni cerrado.
 */
async function programadoValido(sb: SB, puesto: PuestoMin, o: { viajeId?: string | null; pedidoId?: string | null }, excepto: string | null, ahora: number):
  Promise<{ p: { pedido_id: string; viaje_id: string | null; mixer_id: string | null; m3: number | null; n: number | null } } | { error: string; status: number }> {
  const idOk = (x: string) => /^[0-9A-Za-z-]{1,64}$/.test(x)
  if (o.viajeId) {
    if (!idOk(o.viajeId)) return { error: "Falta el viaje.", status: 400 }
    const { data: v } = await sb.from("viajes").select("id, pedido_id, plant_id, n, m3, mixer_id, estado, dispatch_id, hora_carga, scheduled_dispatches(status, suspendido_at)").eq("id", o.viajeId).maybeSingle()
    if (!v) return { error: "El viaje no existe (¿lo sacaron de la programación?).", status: 404 }
    if (v.plant_id !== puesto.plant_id) return { error: "Ese viaje es de otra planta.", status: 400 }
    if (v.estado !== "planificado" || v.dispatch_id) return { error: "Ese viaje ya se despachó o se canceló.", status: 409 }
    const malV = programadoElegible({ hora: v.hora_carga, status: v.scheduled_dispatches?.status, suspendido_at: v.scheduled_dispatches?.suspendido_at }, ahora)
    if (malV) return { error: malV, status: 409 }
    const { data: cs } = await sb.from("cargas").select("id, estado").eq("viaje_id", v.id)
    if (((cs || []) as Fila[]).some((c) => c.id !== excepto && !NO_VIVAS.includes(c.estado))) return { error: "Ese viaje ya tiene una carga.", status: 409 }
    const m3 = num(v.m3)
    return { p: { pedido_id: v.pedido_id, viaje_id: v.id, mixer_id: v.mixer_id ?? null, m3: m3 && m3 > 0 ? m3 : null, n: num(v.n) } }
  }
  if (!o.pedidoId || !idOk(o.pedidoId)) return { error: "Falta el despacho o lo programado.", status: 400 }
  const { data: p } = await sb.from("scheduled_dispatches").select("id, plant_id, status, suspendido_at, scheduled_arrival_time, quantity_m3, dispatched_m3, m3_por_viaje").eq("id", o.pedidoId).maybeSingle()
  if (!p) return { error: "El pedido no existe.", status: 404 }
  if (p.plant_id !== puesto.plant_id) return { error: "Ese pedido es de otra planta.", status: 400 }
  const pend = m3Pendiente(p)
  if (["cancelled", "completed", "delivered"].includes(String(p.status || "")) || pend <= 0.05) return { error: "Ese pedido ya está completo o cancelado.", status: 409 }
  const malP = programadoElegible({ hora: p.scheduled_arrival_time, status: p.status, suspendido_at: p.suspendido_at }, ahora)
  if (malP) return { error: malP, status: 409 }
  const m3 = Math.min(pend, num(p.m3_por_viaje) || 8)
  return { p: { pedido_id: p.id, viaje_id: null, mixer_id: null, m3: m3 > 0 ? Math.round(m3 * 100) / 100 : null, n: null } }
}

/**
 * 9.6.a con lo programado (17/12): la «Próxima carga» es un viaje (o pedido) de hoy que todavía no tiene remito. Queda
 * la fila `pendiente` con `pedido_id`, `viaje_id` y el camión planificado, SIN despacho; al llegar la carga se une sola
 * al remito del pedido (`unirProgramados`). Una sola por puesto, como con un despacho.
 */
export async function elegirProximaProgramada(sb: SB, puesto: PuestoMin, o: { viajeId?: string | null; pedidoId?: string | null }, usuario: string, ahora: number): Promise<Resultado> {
  if (puesto.sistema !== "indumix") return { ok: false, error: "La «Próxima carga» es solo para la planta real.", status: 400 }
  if (puesto.etapa === "apagado") return { ok: false, error: "El puesto está apagado en el sistema.", status: 409 }
  const actual = await proximaVigente(sb, puesto.id, ahora, usuario)
  const v = await programadoValido(sb, puesto, o, actual?.id ?? null, ahora)
  if ("error" in v) return { ok: false, error: v.error, status: v.status }
  const p = v.p
  if (actual && !actual.dispatch_id && actual.pedido_id === p.pedido_id && (actual.viaje_id ?? null) === p.viaje_id) return { ok: true, carga_id: actual.id }
  if (actual) await sb.from("cargas").update({ estado: "cancelada", resolucion: { modo: "cancelada", motivo: "reemplazada", por: usuario, at: new Date(ahora).toISOString() } }).eq("id", actual.id).eq("estado", "pendiente")
  const { data: ins, error } = await sb.from("cargas").insert({
    puesto_id: puesto.id, plant_id: puesto.plant_id, estado: "pendiente", origen: "indumix", dispatch_id: null, pedido_id: p.pedido_id, viaje_id: p.viaje_id,
    mixer_id: p.mixer_id, m3: p.m3, union_remito: UNION.esperaRemito, created_by: usuario,
  }).select("id").single()
  if (error) throw error
  await registrarEventoSb(sb, { carga_id: ins.id, puesto_id: puesto.id, tipo: "proxima", at: new Date(ahora).toISOString(), detalle: { pedido_id: p.pedido_id, viaje_id: p.viaje_id, viaje: p.n, reemplaza: actual?.id ?? null }, usuario })
  return { ok: true, carga_id: ins.id }
}

/** 9.6.a · "Próxima carga": una sola por puesto; elegir otra cancela la anterior («reemplazada»). */
export async function elegirProxima(sb: SB, puesto: PuestoMin, dispatchId: string, usuario: string, ahora: number): Promise<Resultado> {
  if (puesto.sistema !== "indumix") return { ok: false, error: "La «Próxima carga» es solo para la planta real.", status: 400 }
  if (puesto.etapa === "apagado") return { ok: false, error: "El puesto está apagado en el sistema.", status: 409 }
  const v = await despachoValido(sb, puesto, dispatchId)
  if ("error" in v) return { ok: false, error: v.error, status: v.status }
  const d = v.d
  const actual = await proximaVigente(sb, puesto.id, ahora, usuario)
  if (actual?.dispatch_id === d.id) return { ok: true, carga_id: actual.id }
  if (await tieneCargaViva(sb, d.id, null)) return { ok: false, error: "Ese despacho ya tiene una carga.", status: 409 }
  if (actual) await sb.from("cargas").update({ estado: "cancelada", resolucion: { modo: "cancelada", motivo: "reemplazada", por: usuario, at: new Date(ahora).toISOString() } }).eq("id", actual.id).eq("estado", "pendiente")
  const m3 = num(d.quantity_m3)
  const { data: ins, error } = await sb.from("cargas").insert({
    puesto_id: puesto.id, plant_id: puesto.plant_id, estado: "pendiente", origen: "indumix", ...camposDeDespacho(d), m3: m3 && m3 > 0 ? m3 : null,
    patente_planta: d.mixers?.license_plate ? String(d.mixers.license_plate).slice(0, 20) : null, union_remito: UNION.planta, created_by: usuario,
  }).select("id").single()
  if (error) {
    if (esDuplicado(error)) return { ok: false, error: "Ese despacho ya tiene una carga.", status: 409 }
    throw error
  }
  await registrarEventoSb(sb, { carga_id: ins.id, puesto_id: puesto.id, tipo: "proxima", at: new Date(ahora).toISOString(), detalle: { dispatch_id: d.id, remito: d.remito, reemplaza: actual?.id ?? null }, usuario })
  return { ok: true, carga_id: ins.id }
}

export async function cancelarProxima(sb: SB, puesto: PuestoMin, usuario: string, ahora: number): Promise<Resultado> {
  const actual = await proximaVigente(sb, puesto.id, ahora, usuario)
  if (!actual) return { ok: true }
  await sb.from("cargas").update({ estado: "cancelada", resolucion: { modo: "cancelada", motivo: "la sacaron en la planta", por: usuario, at: new Date(ahora).toISOString() } }).eq("id", actual.id).eq("estado", "pendiente")
  await registrarEventoSb(sb, { carga_id: actual.id, puesto_id: puesto.id, tipo: "proxima_cancelada", at: new Date(ahora).toISOString(), detalle: { dispatch_id: actual.dispatch_id, remito: actual.remito }, usuario })
  return { ok: true, carga_id: actual.id }
}

/** Reglas comunes de 9.6: solo cargas de la planta real, no simuladas, ya leídas de Indumix. */
function cargaUnible(puesto: PuestoMin, carga: Fila): { error: string; status: number } | null {
  if (puesto.sistema !== "indumix" || carga.simulada) return { error: "Solo las cargas de la planta real se unen con un despacho.", status: 400 }
  if (carga.origen !== "indumix" || carga.estado !== "leida") return { error: "Esa carga no es una carga leída de Indumix.", status: 400 }
  return null
}

/** 9.6.b/c · Unir (o cambiar) el despacho de una carga. */
export async function unirCarga(sb: SB, o: { puesto: PuestoMin; carga: Fila; dispatchId: string; usuario: string; union: string; ahora: number }): Promise<Resultado> {
  const mal = cargaUnible(o.puesto, o.carga)
  if (mal) return { ok: false, ...mal }
  const v = await despachoValido(sb, o.puesto, o.dispatchId)
  if ("error" in v) return { ok: false, error: v.error, status: v.status }
  if (o.carga.dispatch_id === v.d.id) return { ok: true, carga_id: o.carga.id }
  if (await tieneCargaViva(sb, v.d.id, o.carga.id)) return { ok: false, error: "Ese despacho ya tiene una carga.", status: 409 }
  const resol = o.carga.resolucion?.modo === "sin_despacho" ? { resolucion: null } : {}
  // El viaje programado que se había elegido queda solo si el despacho es del mismo pedido
  const viaje = o.carga.viaje_id && o.carga.pedido_id !== v.d.scheduled_dispatch_id ? { viaje_id: null } : {}
  const { error } = await sb.from("cargas").update({ ...camposDeDespacho(v.d), union_remito: o.union, ...resol, ...viaje }).eq("id", o.carga.id)
  if (error) {
    if (esDuplicado(error)) return { ok: false, error: "Ese despacho ya tiene una carga.", status: 409 }
    throw error
  }
  await cerrarAlertas(sb, o.carga.id, `Unida al remito ${v.d.remito || "s/n"} (${o.union}) por ${o.usuario}`, o.usuario)
  await registrarEventoSb(sb, { carga_id: o.carga.id, puesto_id: o.puesto.id, tipo: "union", at: new Date(o.ahora).toISOString(), detalle: { modo: "unir", de: o.carga.dispatch_id ?? null, a: v.d.id, remito: v.d.remito, union: o.union }, usuario: o.usuario })
  return { ok: true, carga_id: o.carga.id }
}

/** Deshacer la unión: todo a nulo (y la marca "no es de un despacho", si la tenía). Reabre la alerta. */
export async function desunirCarga(sb: SB, o: { puesto: PuestoMin; carga: Fila; usuario: string; ahora: number }): Promise<Resultado> {
  const mal = cargaUnible(o.puesto, o.carga)
  if (mal) return { ok: false, ...mal }
  await sb.from("cargas").update({ ...SIN_DESPACHO, union_remito: null, resolucion: null }).eq("id", o.carga.id)
  const { data: al } = await sb.from("alertas_carga").select("id").eq("carga_id", o.carga.id).eq("tipo", "carga_desde_indumix").order("created_at", { ascending: false }).limit(1)
  if (al?.length) await sb.from("alertas_carga").update({ estado: "abierta", resuelta_at: null, resuelta_por: null, motivo: null, updated_at: new Date().toISOString() }).eq("id", al[0].id)
  await registrarEventoSb(sb, { carga_id: o.carga.id, puesto_id: o.puesto.id, tipo: "union", at: new Date(o.ahora).toISOString(), detalle: { modo: "desunir", de: o.carga.dispatch_id ?? null, a: null, remito_antes: o.carga.remito ?? null, pedido_antes: o.carga.pedido_id ?? null, viaje_antes: o.carga.viaje_id ?? null, sin_despacho_antes: o.carga.resolucion?.modo === "sin_despacho" || undefined }, usuario: o.usuario })
  return { ok: true, carga_id: o.carga.id }
}

/**
 * 9.6.b con lo programado (17/12): «¿Qué camión es?» → un viaje (o pedido) de hoy sin remito todavía. La carga queda
 * con `pedido_id`, `viaje_id` y el camión del viaje, sin despacho, y sale del cartel; se une sola al remito del pedido
 * cuando aparece. Una carga ya unida a un despacho primero se desune.
 */
export async function asignarProgramado(sb: SB, o: { puesto: PuestoMin; carga: Fila; viajeId?: string | null; pedidoId?: string | null; usuario: string; ahora: number }): Promise<Resultado> {
  const mal = cargaUnible(o.puesto, o.carga)
  if (mal) return { ok: false, ...mal }
  if (o.carga.dispatch_id) return { ok: false, error: "La carga está unida a un despacho: primero deshacé la unión.", status: 409 }
  if (!esDeHoy(o.carga, o.ahora)) return { ok: false, error: "Lo programado se elige solo para las cargas de hoy.", status: 400 }
  const v = await programadoValido(sb, o.puesto, { viajeId: o.viajeId, pedidoId: o.pedidoId }, o.carga.id, o.ahora)
  if ("error" in v) return { ok: false, error: v.error, status: v.status }
  const p = v.p
  if (o.carga.pedido_id === p.pedido_id && (o.carga.viaje_id ?? null) === p.viaje_id) return { ok: true, carga_id: o.carga.id }
  const resol = o.carga.resolucion?.modo === "sin_despacho" ? { resolucion: null } : {}
  const { data: act, error } = await sb.from("cargas").update({ pedido_id: p.pedido_id, viaje_id: p.viaje_id, mixer_id: p.mixer_id, union_remito: UNION.esperaRemito, ...resol })
    .eq("id", o.carga.id).is("dispatch_id", null).select("id")
  if (error) throw error
  if (!act?.length) return { ok: false, error: "La carga se unió a un despacho mientras tanto.", status: 409 }
  await cerrarAlertas(sb, o.carga.id, `Programado elegido en la planta por ${o.usuario}: espera el remito`, o.usuario)
  await registrarEventoSb(sb, { carga_id: o.carga.id, puesto_id: o.puesto.id, tipo: "union", at: new Date(o.ahora).toISOString(), detalle: { modo: "programado", de_pedido: o.carga.pedido_id ?? null, pedido_id: p.pedido_id, viaje_id: p.viaje_id, viaje: p.n }, usuario: o.usuario })
  await unirProgramados(sb, o.puesto, o.ahora)
  return { ok: true, carga_id: o.carga.id }
}

/** «No es de un despacho» (prueba o descarte): sale de "Sin remito" con su propia etiqueta. */
export async function marcarSinDespacho(sb: SB, o: { puesto: PuestoMin; carga: Fila; motivo: string; usuario: string; ahora: number }): Promise<Resultado> {
  const mal = cargaUnible(o.puesto, o.carga)
  if (mal) return { ok: false, ...mal }
  if (o.carga.dispatch_id) return { ok: false, error: "La carga está unida a un despacho: primero deshacé la unión.", status: 409 }
  const at = new Date(o.ahora).toISOString()
  const motivo = String(o.motivo || "").trim().slice(0, 120) || null
  // Si tenía lo programado elegido, deja de esperar ese remito
  await sb.from("cargas").update({ resolucion: { modo: "sin_despacho", motivo, por: o.usuario, at }, union_remito: UNION.sinDespacho, pedido_id: null, viaje_id: null, mixer_id: null }).eq("id", o.carga.id)
  await cerrarAlertas(sb, o.carga.id, `No es de un despacho${motivo ? ` (${motivo})` : ""} · ${o.usuario}`, o.usuario)
  await registrarEventoSb(sb, { carga_id: o.carga.id, puesto_id: o.puesto.id, tipo: "union", at, detalle: { modo: "sin_despacho", motivo }, usuario: o.usuario })
  return { ok: true, carga_id: o.carga.id }
}
