/**
 * Zomatik · Z1 · "Finalizar pedido" → OF + remito: el lado del servidor (SOLO rutas de app/api). Spec zomatik.md 26.
 *
 *   prepararRemitos  arma los remitos de un pedido en un día (uno por NP usada, 17.1) con los despachos que todavía no
 *                    se remitieron y los deja "pendiente" (zomatik_remito_crear: remito + despachos juntos, sin duplicar).
 *   prepararOfSueltas  los despachos manuales sin pedido (sin NP): solo la OF, el remito queda a mano (26.9).
 *   procesarZ1       con el turno del robot (el mismo que la NP y la lectura): por cada remito, primero la OF y después
 *                    el remito (16.3 A), guardando cada paso solo si la fila sigue "generando". La foto de las OF y el
 *                    número del remito se guardan ANTES de grabar: un corte nunca se repite a ciegas.
 *   pasadaZ1         la pasada de la noche: remite lo del día que quedó sin remitir (16.3).
 *
 * Número del remito (Bautista 29/10, "del anterior"): el más alto del talonario + 1, validado justo antes de grabar.
 * Talonario terminado: "revisar", aviso "Cargar talonario nuevo de RM/RM2 en Zomatik" y se reintenta con "Remitir".
 *
 * Remito hecho a mano (10/11): antes de la OF y justo antes de grabar el remito se leen los comprobantes de la NP en
 * Zomatik. Si tiene un remito que no grabó el sistema, la fila no se toca: "ok" con el remito "a_mano" y el número leído.
 * Si no se pueden leer, queda "pendiente" y se reintenta (nunca se sigue a ciegas).
 *
 * Materia prima de la OF (19/11, docs/specs/2026-11-19-of-descuenta-materia-prima.md): entre la OF y remitirla, el robot
 * pasa la pantalla "Composicion" (`descontarMpOf`), que crea el remito interno que descuenta el stock. Estado aparte,
 * `of_mp_estado` (migración 202611191200; sin ella el paso no corre y todo sigue como antes). La marca `of_mp_at` se
 * pone ANTES de mandar, en una sola sentencia: con la marca puesta nunca se manda otra vez. Si queda "revisar", el
 * remito del cliente sale igual y va un mail a Bautista y Juan. Las OF viejas marcadas `pendiente` las toma la pasada.
 *
 * LLAVE PROPIA: `zomatik_np_config.remitir_activo` (apagada por defecto), y además la de la NP. `llaveZ1()` es el único
 * lugar que arma la llave que pide `navegadorZ1()`.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { navegadorZ1, mensajeZomatik } from "@/lib/zomatik/cliente"
import {
  PASO_AUTORIZADA, actividadNp, avisarCaidaFila, avisarErrorZomatik, avisarFallaAcceso, avisarGerenciales, avisarMpOf, avisarPendienteLargo, avisarZomatikVolvio, esFallaDeAcceso,
  registrarAutorizacion, tipoDeFalla,
} from "@/lib/zomatik/np-servidor"
import { autorizarNp } from "@/lib/zomatik/np-robot"
import { comprobanteDeNumero, diaAR, hoyAR, quedaTiempo } from "@/lib/zomatik/np"
import { PASO_MP, descontarMpOf, elegirNumeroRemito, errorInterno, generarOf, generarRemito, remitirOf, remitoAManoEnNp, type LlaveZ1, type ResultadoZ1 } from "@/lib/zomatik/z1-robot"
import {
  MAX_SIN_STOCK, MSJ_MP_ENVIO_CORTADO, cambiosDespachos, entregaRemito, marcaOfSuelta, marcaZ1, msjDosRemitos, msjMpCambioDespachos, msjMpRemitoAMano, msjRemitoAMano, observacionesRemito, planificarRemitos, textoCambio, textoMateriales, ultimosDias,
  type DespachoZ1, type MaterialMp, type NpZ1, type RemitoNuestro, consumoArena, type ConsumoArena,
} from "@/lib/zomatik/z1"
import type { NavegadorNp } from "@/lib/zomatik/np-robot"
import { PASO_SIN_AUTORIZAR, avisarFibraNp, deLasHermanas, fibraDe, hermanas, plantasNp, type PlantaNpDB } from "@/lib/zomatik/np-servidor"
import { kgFibraDeMateriales } from "@/lib/fibra"
import { MAX_ESPERA_AUTORIZAR, MSJ_NI_AUTORIZAR_NI_REMITO, msjNiAutorizarNiRemito } from "@/lib/zomatik/np"
import { MSJ_YA_REAUTORIZADA, PASO_REAUTORIZAR_NP, msjReautorizarNp, sinPendientesDeNp } from "@/lib/zomatik/z1"
import { PASO_REMITO_EQUIVALENTE, msjRemitoEquivalente, msjRemitoEquivalenteHecho, msjRemitoEquivalenteNoCoincide } from "@/lib/zomatik/z1"
import { faltaPrevios, formulasEquivalentes, pendienteDeRenglon, type FormulaEquiv } from "@/lib/zomatik/saldo-cliente"
import { leerPendDet } from "@/lib/zomatik/saldo-cliente-servidor"
import { DEPENDENCIAS_AJUSTE, ajustesATrabajar, gateAjuste, llaveAjuste, prepararAjustesSeguro, trabajarAjustes, type DependenciasAjuste, type Gate } from "@/lib/zomatik/ajuste-servidor"
import { EDICION_ABIERTA, ORIGEN_PEDIDO, PASO_ESPERANDO_AJUSTE, m3Texto } from "@/lib/zomatik/ajuste"

type SB = ReturnType<typeof sbServicio>

export type ConfigZ1 = {
  plant_id: string; activo: boolean; remitir_activo: boolean; remitir_desde: string | null; deposito: number | null
  /** Llave del ajuste de la NP al finalizar (docs/specs/2026-11-06-ajustar-np-al-finalizar.md). Sin la migración, apagada. */
  ajustar_activo?: boolean; ajustar_desde?: string | null
  /** Llave de la edición de la NP cuando el pedido cambia (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md). Sin la migración, apagada. */
  editar_activo?: boolean; editar_desde?: string | null
}

/**
 * Config por planta. Sin la migración de Z1 (no existe remitir_activo): vacío (todo apagado). Sin la del ajuste (no
 * existe ajustar_activo) o la de la edición (no existe editar_activo): lo de antes como siempre, con eso apagado.
 */
export async function configZ1(sb: SB): Promise<Record<string, ConfigZ1>> {
  const base = "plant_id, activo, remitir_activo, remitir_desde, deposito"
  let { data, error } = await sb.from("zomatik_np_config").select(`${base}, ajustar_activo, ajustar_desde, editar_activo, editar_desde`)
  // Solo si falta una columna (42703, una migración sin aplicar): primero sin la edición, después sin el ajuste. Cualquier
  // otro error, como siempre
  if (error && (error as { code?: string }).code === "42703") ({ data, error } = await sb.from("zomatik_np_config").select(`${base}, ajustar_activo, ajustar_desde`))
  if (error && (error as { code?: string }).code === "42703") ({ data, error } = await sb.from("zomatik_np_config").select(base))
  if (error) return {}
  return Object.fromEntries(((data as ConfigZ1[]) || []).map((c) => [c.plant_id, c]))
}

/** El ÚNICO lugar que arma la llave para OF + remito: la NP prendida Y la de remitir prendida. */
export function llaveZ1(c: ConfigZ1 | undefined): LlaveZ1 | null {
  return c?.activo === true && c.remitir_activo === true ? { remitir: true, plantId: c.plant_id } : null
}

const COLUMNAS_REMITO =
  "id, tipo, scheduled_dispatch_id, np_id, fecha, plant_id, marca, comprobante, m3, formula_id, patente, patentes, remitos_papel, estado, of_estado, of_numero, of_codigo, of_foto, of_foto_dia, sin_stock, cambio_avisado, remito_estado, remito_numero, remito_codigo, paso, mensaje, intentos, proximo_intento, en_curso_desde, created_at"

/**
 * Materia prima de la OF (migración 202611191200_zomatik_of_mp.sql). Se piden aparte: sin la migración no existen
 * (`hayMigracionMp`) y todo lo demás sigue como antes.
 */
const COLUMNAS_MP = "of_mp_estado, of_mp_at"

/** ¿Está la migración de la materia prima de la OF? Sin ella (42703) el paso no corre. Otro error de la base, como siempre. */
export async function hayMigracionMp(sb: SB): Promise<boolean> {
  const { error } = await sb.from("zomatik_remitos").select("id, of_mp_estado").limit(1)
  if (!error) return true
  if ((error as { code?: string }).code === "42703") return false
  throw error
}

export type RemitoDB = {
  id: string; tipo: "pedido" | "suelto"; scheduled_dispatch_id: string | null; np_id: string | null; fecha: string; plant_id: string; marca: string; comprobante: "7" | "19" | null; m3: number
  formula_id: string | null; patente: string | null; patentes: string | null; remitos_papel: string | null; estado: string; of_estado: string
  of_numero: string | null; of_codigo: number | null; of_foto: string[] | null; of_foto_dia: string | null; sin_stock: number | null; cambio_avisado: string | null; remito_estado: string; remito_numero: string | null; remito_codigo: number | null
  paso: string | null; mensaje: string | null; intentos: number; proximo_intento: string | null; en_curso_desde: string | null; created_at: string
  /** Materia prima de la OF: null = fila vieja (no se toca sola) · pendiente · ok · revisar · no. Sin la migración, no viene. */
  of_mp_estado?: "pendiente" | "ok" | "revisar" | "no" | null
  /** La marca: cuándo se mandó (o pudo mandarse) la materia prima. Con la marca puesta nunca se manda otra vez. */
  of_mp_at?: string | null
}

const despuesDe = (min: number) => new Date(Date.now() + min * 60_000).toISOString()
/** 00:00 del día en Argentina, en UTC */
const inicioDia = (dia: string) => new Date(`${dia}T03:00:00.000Z`).toISOString()

// ---------------------------------------------------------------------------
// Preparar los remitos de un pedido en un día
// ---------------------------------------------------------------------------

export type ResultadoPreparar = { activo: false; motivo: string } | { activo: true; creados: number; problemas: string[] }

/** Cuántos días para atrás se miran los despachos sin remitir de un pedido. */
const DIAS_SIN_REMITIR = 7

/**
 * Los remitos de un pedido: TODOS sus despachos que todavía no están en un remito (desde que se prendió la llave y de
 * los últimos 7 días), agrupados por el DÍA REAL del despacho en Argentina (no el día programado: un pedido del 04/11
 * despachado el 03/11 se remite con fecha 03/11). Un remito por día y por NP, con la marca de ese día.
 * `diaPantalla`: el día que mostraba la pantalla; ya no filtra (solo para el mensaje).
 */
export async function prepararRemitos(pedidoId: string, diaPantalla: string | null, usuario: string, sb: SB = sbServicio()): Promise<ResultadoPreparar> {
  void diaPantalla
  const { data: p } = await sb.from("scheduled_dispatches").select("id, plant_id, construction_site_id").eq("id", pedidoId).maybeSingle()
  if (!p) return { activo: false, motivo: "El pedido no existe" }
  const ped = p as { id: string; plant_id: string }
  const cfg = (await configZ1(sb))[ped.plant_id]
  if (!llaveZ1(cfg)) return { activo: false, motivo: "OF y remito: se cargan a mano en Zomatik" }
  const dias = ultimosDias(hoyAR(), DIAS_SIN_REMITIR)
  let q = sb.from("dispatches").select("id, quantity_m3, remito, remito_tipo, formula_id, plant_id, created_at, dispatch_date, is_test_dispatch, mixers(license_plate)").eq("scheduled_dispatch_id", ped.id).gte("dispatch_date", inicioDia(dias[dias.length - 1]))
  if (cfg!.remitir_desde) q = q.gte("created_at", cfg!.remitir_desde)
  const { data: ds, error: ed } = await q
  if (ed) throw ed
  const todos = ((ds as any[]) || []).filter((d) => !d.is_test_dispatch && d.dispatch_date)
  if (!todos.length) return { activo: true, creados: 0, problemas: [] }
  const { data: ya } = await sb.from("zomatik_remito_despachos").select("dispatch_id").in("dispatch_id", todos.map((d) => d.id))
  const yaRemitidos = new Set(((ya as { dispatch_id: string }[]) || []).map((x) => x.dispatch_id))
  // Por el día real del despacho (Argentina)
  const porDia = new Map<string, DespachoZ1[]>()
  for (const d of todos) {
    if (yaRemitidos.has(d.id)) continue
    const dia = diaAR(d.dispatch_date)
    porDia.set(dia, [...(porDia.get(dia) || []), { id: d.id, m3: Number(d.quantity_m3) || 0, remito: d.remito ?? null, remito_tipo: d.remito_tipo ?? null, patente: d.mixers?.license_plate ?? null, formula_id: d.formula_id ?? null, plant_id: d.plant_id ?? null, created_at: d.created_at }])
  }
  if (!porDia.size) return { activo: true, creados: 0, problemas: [] }
  // Las NP que usa el pedido (en el orden de sus usos)
  const { data: us } = await sb.from("zomatik_np_uso").select("np_id, m3, created_at").eq("scheduled_dispatch_id", ped.id).eq("activo", true).order("created_at")
  const usos = (us as { np_id: string; m3: number; created_at: string }[]) || []
  const { data: ns } = usos.length ? await sb.from("zomatik_np").select("id, n, estado, numero, zomatik_codigo, formula_id, plant_id, scheduled_dispatch_id").in("id", usos.map((u) => u.np_id)) : { data: [] }
  const porId = new Map(((ns as any[]) || []).map((n) => [n.id, n]))
  // NP de saldo (no propia del pedido) del mismo hormigón de la otra planta (04/12): las fórmulas de despacho para las
  // que es la equivalente. Su remito va a mano
  const fDesp = [...new Set([...porDia.values()].flat().map((d) => d.formula_id).filter((x): x is string => !!x))]
  const fs = await formulasZ1(sb, [...fDesp, ...((ns as { formula_id: string | null }[]) || []).map((n) => n.formula_id || "")])
  const nps: NpZ1[] = usos.filter((u) => porId.has(u.np_id)).map((u) => {
    const n = porId.get(u.np_id)
    const deSaldo = n.scheduled_dispatch_id !== ped.id
    const equivalentes = deSaldo ? fDesp.filter((f) => formulasEquivalentes(fs.get(f), fs.get(n.formula_id || ""))) : []
    return { np_id: n.id, n: n.n, estado: n.estado, numero: n.numero, zomatik_codigo: n.zomatik_codigo, formula_id: n.formula_id, plant_id: n.plant_id, m3_uso: Number(u.m3), ...(equivalentes.length ? { equivalentes } : {}) }
  })
  // Lo ya remitido contra cada NP por este pedido (otros días o un remito anterior del mismo día)
  const { data: prev } = await sb.from("zomatik_remitos").select("np_id, m3").eq("scheduled_dispatch_id", ped.id).neq("estado", "anulado")
  const remitidoPorNp = new Map<string, number>()
  for (const x of (prev as { np_id: string; m3: number }[]) || []) remitidoPorNp.set(x.np_id, (remitidoPorNp.get(x.np_id) || 0) + Number(x.m3))
  // Las marcas que ya tiene el pedido: un segundo remito del mismo día y NP lleva " - 2" (la marca no se repite)
  const { data: mm } = await sb.from("zomatik_remitos").select("marca").eq("scheduled_dispatch_id", ped.id)
  const marcas = new Set(((mm as { marca: string }[]) || []).map((x) => x.marca))
  let creados = 0
  const problemas: string[] = []
  // Una edición de la NP abierta (spec 2026-11-18, 6.2): el despacho que no entra espera a que la NP crezca en Zomatik.
  // Con la llave de la edición apagada nadie la va a hacer: el texto de siempre
  const edicion = cfg!.editar_activo === true ? await edicionAbiertaDelPedido(sb, ped.id) : null
  const conEdicion = (x: string) => (edicion ? x.replace(/supera lo que le queda a la NP: generá una NP adicional antes de remitir\.$/, `supera lo que le queda a la NP. ${msjEsperandoEdicion(edicion.m3_objetivo)}`) : x)
  for (const dia of [...porDia.keys()].sort()) {
    const despachos = porDia.get(dia)!
    const plan = planificarRemitos(despachos, nps, yaRemitidos, remitidoPorNp)
    problemas.push(...plan.problemas.map((x) => `${dia}: ${conEdicion(x)}`))
    const filas = plan.remitos.map((r) => {
      let marca = marcaZ1(ped.id, dia, r.np_n)
      for (let k = 2; marcas.has(marca) && k < 50; k++) marca = marcaZ1(ped.id, dia, r.np_n, k)
      marcas.add(marca)
      return {
        r,
        p: {
          tipo: "pedido", scheduled_dispatch_id: ped.id, np_id: r.np_id, fecha: dia, plant_id: ped.plant_id, marca, comprobante: r.comprobante, m3: r.m3,
          formula_id: despachos.find((d) => d.id === r.despachos[0].id)?.formula_id ?? "", patente: r.patente, patentes: r.patentes, remitos_papel: r.remitos_papel,
          despachos: r.despachos, created_by: usuario,
        },
      }
    })
    /** Después de cada remito (`id` null: ya existía la marca o algún despacho ya estaba en otro remito: no se creó). */
    const despues = async (r: (typeof filas)[number]["r"], id: string | null) => {
      // Lo de este día cuenta para el lugar que le queda a la NP en el día siguiente
      remitidoPorNp.set(r.np_id, (remitidoPorNp.get(r.np_id) || 0) + r.m3)
      if (id) {
        creados++
        await actividadNp(sb, { usuario, action: "crear", pedidoId: ped.id, plantId: ped.plant_id, referencia: `Pedido ${ped.id.slice(0, 8)}`, detalle: { "Qué pasó": `OF + remito pendientes por ${r.m3} m³ (despachado el ${dia})`, Despachos: r.remitos_papel || r.despachos.length } })
      }
    }
    if (!plan.partidos.length) {
      for (const f of filas) {
        const { data: id, error } = await sb.rpc("zomatik_remito_crear", { p: f.p })
        if (error) throw error
        await despues(f.r, (id as string | null) ?? null)
      }
      continue
    }
    // Un despacho partido entre NP (16/11): los remitos del día se crean juntos (todos o ninguno), así nunca queda una
    // parte sola. Sin la migración 202611161200 (no existe la función) no se arma nada de ese día y queda el problema.
    const { data, error } = await sb.rpc("zomatik_remitos_crear_juntos", { p: { remitos: filas.map((f) => f.p) } })
    if (error && (error as { code?: string }).code === "PGRST202") {
      const papel = despachos.filter((d) => plan.partidos.includes(d.id)).map((d) => d.remito || d.id.slice(0, 8)).join(", ")
      problemas.push(`${dia}: El despacho ${papel} hay que partirlo entre dos NP y falta la migración de la base para hacerlo: no se armó ningún remito de ese día.`)
      continue
    }
    if (error) throw error
    const creadas = Array.isArray(data) ? (data as string[]) : []
    for (const [i, f] of filas.entries()) await despues(f.r, creadas[i] ?? null)
  }
  if (problemas.length) await actividadNp(sb, { usuario, pedidoId: ped.id, plantId: ped.plant_id, referencia: `Pedido ${ped.id.slice(0, 8)}`, detalle: { "Qué pasó": "No se puede remitir todo", Aviso: problemas.join(" · ") } })
  return { activo: true, creados, problemas }
}

/** Las fórmulas (con lo que hace falta para el equivalente de la otra planta), por id. */
async function formulasZ1(sb: SB, ids: string[]): Promise<Map<string, FormulaEquiv>> {
  const xs = [...new Set(ids.filter(Boolean))]
  if (!xs.length) return new Map()
  const { data, error } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").in("id", xs)
  if (error) throw error
  return new Map(((data as FormulaEquiv[] | null) || []).map((f) => [f.id, f]))
}

/** "Esperando que la NP pase a 9 m³ en Zomatik." (el problema del remito con una edición de la NP abierta). */
export const msjEsperandoEdicion = (m3: number | null) => `Esperando que la NP pase a ${m3Texto(m3)} m³ en Zomatik.`

/** La edición de la NP abierta de un pedido (la de más m³), o null. Sin la migración de la edición, null. */
async function edicionAbiertaDelPedido(sb: SB, pedidoId: string): Promise<{ m3_objetivo: number | null } | null> {
  const { data, error } = await sb.from("zomatik_np_ajustes").select("np_id, m3_objetivo, estado, origen").eq("scheduled_dispatch_id", pedidoId).eq("origen", ORIGEN_PEDIDO).in("estado", EDICION_ABIERTA)
  if (error) return null // sin la migración (o una falla al leer): el texto de siempre
  const filas = ((data as { m3_objetivo: number | null }[]) || []).sort((a, b) => Number(b.m3_objetivo) - Number(a.m3_objetivo))
  return filas[0] ? { m3_objetivo: filas[0].m3_objetivo === null ? null : Number(filas[0].m3_objetivo) } : null
}

/**
 * Despachos manuales sin pedido (sin NP) del día, de las plantas con la llave: una OF por despacho para que haya stock
 * (Bautista 29/10); el remito queda a mano (`remito_estado = 'a_mano'`). Va en la pasada de cada 10 min y en la de la
 * noche, sobre los últimos 3 días.
 */
export async function prepararOfSueltas(dias: string[], usuario: string, sb: SB = sbServicio()): Promise<number> {
  const cfg = await configZ1(sb)
  const plantas = Object.values(cfg).filter((c) => llaveZ1(c))
  if (!plantas.length || !dias.length) return 0
  const orden = [...dias].sort()
  const fin = new Date(Date.parse(inicioDia(orden[orden.length - 1])) + 86400_000).toISOString()
  let creados = 0
  for (const c of plantas) {
    let q = sb.from("dispatches").select("id, quantity_m3, remito, formula_id, plant_id, created_at, dispatch_date, is_test_dispatch, mixers(license_plate)").eq("plant_id", c.plant_id).is("scheduled_dispatch_id", null).gte("dispatch_date", inicioDia(orden[0])).lt("dispatch_date", fin).limit(500)
    if (c.remitir_desde) q = q.gte("created_at", c.remitir_desde)
    const { data: ds, error } = await q
    if (error) throw error
    const sueltos = ((ds as any[]) || []).filter((d) => !d.is_test_dispatch && Number(d.quantity_m3) > 0)
    if (!sueltos.length) continue
    const { data: ya } = await sb.from("zomatik_remito_despachos").select("dispatch_id").in("dispatch_id", sueltos.map((d) => d.id))
    const hechos = new Set(((ya as { dispatch_id: string }[]) || []).map((x) => x.dispatch_id))
    for (const d of sueltos) {
      if (hechos.has(d.id)) continue
      const dia = diaAR(d.dispatch_date)
      const m3 = Math.round(Number(d.quantity_m3) * 1000) / 1000
      const { data: id, error: e } = await sb.rpc("zomatik_remito_crear", {
        p: {
          tipo: "suelto", scheduled_dispatch_id: "", np_id: "", comprobante: "", fecha: dia, plant_id: c.plant_id, marca: marcaOfSuelta(d.id, dia), m3,
          formula_id: d.formula_id ?? "", patente: d.mixers?.license_plate ?? null, patentes: d.mixers?.license_plate ?? "", remitos_papel: d.remito ?? "",
          despachos: [{ id: d.id, m3 }], created_by: usuario,
        },
      })
      if (e) throw e
      if (id) {
        creados++
        await actividadNp(sb, { usuario, action: "crear", pedidoId: null, plantId: c.plant_id, referencia: `Despacho ${d.remito || d.id.slice(0, 8)}`, detalle: { "Qué pasó": `OF pendiente por ${m3} m³ (despacho sin pedido; el remito, a mano)` } })
      }
    }
  }
  return creados
}

// ---------------------------------------------------------------------------
// Procesar con el robot: OF y después remito
// ---------------------------------------------------------------------------

export type DependenciasZ1 = {
  navegador: (llave: LlaveZ1) => Promise<NavegadorNp>
  avisar: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
  /** El robot (en las pruebas del servidor, uno simulado) */
  robot: { generarOf: typeof generarOf; descontarMpOf: typeof descontarMpOf; remitirOf: typeof remitirOf; generarRemito: typeof generarRemito; elegirNumeroRemito: typeof elegirNumeroRemito; autorizarNp: typeof autorizarNp; remitoAManoEnNp: typeof remitoAManoEnNp }
  /** Aviso a Bautista cuando la OF o el remito quedan en "error" (sin esto, `avisarErrorZomatik`) */
  avisarError?: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
  /** El ajuste de la NP al finalizar (navegador atado a una NP, robot y avisos). Sin esto, los de producción: los arma
   *  `procesarZ1` al correr (no acá, por el import circular con ajuste-servidor.ts). */
  ajuste?: Partial<DependenciasAjuste>
  /** PEND ENT DET (solo lectura): los m³ del remito a mano de la NP del mismo hormigón de la otra planta (sin esto, `leerPendDet`) */
  leerPendDet?: typeof leerPendDet
  /** Aviso a Bautista y Juan cuando la materia prima de una OF queda sin descontar (sin esto, `avisarMpOf`) */
  avisarMp?: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
  /** Arena del sistema en la materia prima de la OF (spec 2026-11-23). Sin esto, `llaveArenaSistema()` (variable de entorno). */
  arenaSistema?: boolean
}

/**
 * Llave de la arena del sistema (spec 2026-11-23): `ZOMATIK_OF_ARENA_SISTEMA=1` en Vercel. APAGADA por defecto: sin la
 * variable (o con otro valor) la materia prima de la OF manda lo que propone Zomatik, como antes.
 */
export const llaveArenaSistema = (): boolean => process.env.ZOMATIK_OF_ARENA_SISTEMA === "1"

/**
 * Lo que descontó nuestro stock de cada arena en los despachos de un remito (`consumoArena`): los vínculos
 * `zomatik_remito_despachos` (con sus m³, por si el despacho se partió), los m³ de cada despacho y sus
 * `dispatch_materials`. Solo lectura, sin joins. Si la base falla: null (va lo de Zomatik) y queda en el log.
 */
export async function consumoArenaDeRemito(sb: SB, remitoId: string): Promise<ConsumoArena | null> {
  try {
    const { data: links, error: e1 } = await sb.from("zomatik_remito_despachos").select("dispatch_id, m3").eq("remito_id", remitoId)
    if (e1) throw e1
    const ls = (links as { dispatch_id: string; m3: number | null }[]) || []
    const ids = [...new Set(ls.map((l) => l.dispatch_id))]
    if (!ids.length) return null
    const { data: ds, error: e2 } = await sb.from("dispatches").select("id, quantity_m3").in("id", ids)
    if (e2) throw e2
    const { data: dm, error: e3 } = await sb.from("dispatch_materials").select("dispatch_id, material_id, quantity").in("dispatch_id", ids)
    if (e3) throw e3
    const filas = (dm as { dispatch_id: string; material_id: string; quantity: number | null }[]) || []
    const mids = [...new Set(filas.map((f) => f.material_id))]
    const { data: mats, error: e4 } = mids.length ? await sb.from("materials").select("id, name").in("id", mids) : { data: [], error: null }
    if (e4) throw e4
    const nombre = new Map(((mats as { id: string; name: string }[]) || []).map((m) => [m.id, m.name]))
    return consumoArena({
      links: ls,
      despachos: (ds as { id: string; quantity_m3: number | null }[]) || [],
      consumos: filas.map((f) => ({ dispatch_id: f.dispatch_id, nombre: nombre.get(f.material_id) || "", kg: f.quantity })),
    })
  } catch (e) {
    console.error("[zomatik-z1] consumo de arena:", (e as Error)?.message)
    return null
  }
}
export const DEPENDENCIAS_Z1: DependenciasZ1 = { navegador: navegadorZ1, avisar: avisarGerenciales, robot: { generarOf, descontarMpOf, remitirOf, generarRemito, elegirNumeroRemito, autorizarNp, remitoAManoEnNp }, avisarError: avisarErrorZomatik, avisarMp: avisarMpOf }

async function guardarSi(sb: SB, id: string, cambios: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await sb.from("zomatik_remitos").update({ ...cambios, updated_at: new Date().toISOString() } as never).eq("id", id).eq("estado", "generando").select("id")
  if (error) throw error
  return ((data as unknown[]) || []).length > 0
}

class Cambio extends Error {
  name = "Cambio"
}

/**
 * La fila sale del flujo SIN remito del robot (el remito ya estaba hecho a mano, o cambiaron los despachos después de la
 * OF) y su OF ya está en Zomatik. Esa OF puede sobrar, así que su materia prima NO se descuenta sola:
 *   'pendiente' → 'revisar' con el mensaje (va en el MISMO guardado que cierra la fila: la regularización no la toma);
 *   'ok' (ya descontó) → no se toca, pero el mail nombra la OF (quedó una OF del robot descontada).
 * `lineas`: lo que se suma al mail (siempre nombra la OF si existe). Sin OF hecha, nada.
 */
function mpAlSalirDelFlujo(r: RemitoDB, motivo: "a_mano" | "cambio"): { cambios: Record<string, unknown>; lineas: string[]; mensaje: string | null } {
  if (r.of_estado !== "ok" || !r.of_numero) return { cambios: {}, lineas: [], mensaje: null }
  const lineas = [`OF del robot: ${r.of_numero}`]
  if (r.of_mp_estado === "pendiente") {
    const mensaje = `${motivo === "a_mano" ? msjMpRemitoAMano(r.of_numero) : msjMpCambioDespachos(r.of_numero)}${r.of_mp_at ? MSJ_MP_ENVIO_CORTADO : ""}`
    return { cambios: { of_mp_estado: "revisar", of_mp_mensaje: mensaje }, lineas: [...lineas, `Materia prima SIN descontar. ${mensaje}. El robot no la descuenta sola.`], mensaje }
  }
  if (r.of_mp_estado === "ok")
    lineas.push(motivo === "a_mano"
      ? "Esa OF del robot YA descontó la materia prima en Zomatik y puede haber quedado sin remitir: si el remito a mano se hizo con otra OF, la del robot sobra. Revisala."
      : "Esa OF del robot YA descontó la materia prima en Zomatik: tenelo en cuenta al corregirla.")
  else if (r.of_mp_estado === "revisar") lineas.push("La materia prima de esa OF quedó sin descontar (ya se avisó).")
  return { cambios: {}, lineas, mensaje: null }
}

/**
 * Los despachos del remito, como están hoy (anular_despacho los borra; editar_despacho cambia los m³). `enOtros(id)`: lo
 * que tienen esos despachos en OTROS remitos (16/11: un despacho partido entre dos NP está en dos remitos).
 */
async function despachosActuales(sb: SB, ids: string[]) {
  type Link = { remito_id: string; dispatch_id: string; m3: number }
  const { data: links, error } = await sb.from("zomatik_remito_despachos").select("remito_id, dispatch_id, m3").in("remito_id", ids)
  if (error) throw error
  const ls = (links as Link[]) || []
  const dids = [...new Set(ls.map((x) => x.dispatch_id))]
  const { data: ds, error: e2 } = ls.length ? await sb.from("dispatches").select("id, quantity_m3, formula_id, remito, mixers(license_plate)").in("id", dids) : { data: [], error: null }
  if (e2) throw e2
  const { data: todos, error: e3 } = ls.length ? await sb.from("zomatik_remito_despachos").select("remito_id, dispatch_id, m3").in("dispatch_id", dids) : { data: [], error: null }
  if (e3) throw e3
  const enOtros = (remitoId: string) => {
    const m = new Map<string, number>()
    for (const x of (todos as Link[]) || []) if (x.remito_id !== remitoId) m.set(x.dispatch_id, (m.get(x.dispatch_id) || 0) + Number(x.m3))
    return m
  }
  return { links: ls, actuales: (ds as { id: string; quantity_m3: number | null; formula_id: string | null; remito: string | null; mixers?: { license_plate?: string | null } | null }[]) || [], enOtros }
}

/**
 * Antes de la OF y del remito, contra los despachos que existen hoy (I2):
 *   - nada en Zomatik todavía (sin OF): el remito toma los m³ actuales y saca los anulados; si no queda nada, "anulado";
 *   - la OF ya está en Zomatik y el remito no: "revisar" y aviso a gerenciales (hay que corregir la OF a mano);
 *   - sin cambios: sigue.
 * Devuelve el remito actualizado, o null si no hay que seguir.
 */
async function alDiaConDespachos(sb: SB, r: RemitoDB, o: { usuario: string; avisar: DependenciasZ1["avisar"]; ref: string }): Promise<RemitoDB | null> {
  const { links, actuales, enOtros } = await despachosActuales(sb, [r.id])
  const c = cambiosDespachos(links, actuales, r.formula_id, enOtros(r.id))
  if (!c.firma) return r
  const que = textoCambio(c)
  // Cortado en grabar_of / verificar_of / buscar_of: la OF pudo quedar grabada. Se trata como OF hecha (no se ajusta)
  const ofPudoGrabarse = r.of_estado === "ok" || /^(grabar_of|verificar_of|buscar_of)$/.test(r.paso || "")
  if (!ofPudoGrabarse) {
    // Un despacho partido (16/11) que se achicó tanto que a este remito ya no le toca nada sale como un anulado
    const sinParte = c.editados.filter((e) => e.parte !== undefined && e.parte <= 0.001).map((e) => e.id)
    if (c.anulados.length || sinParte.length) await sb.from("zomatik_remito_despachos").delete().eq("remito_id", r.id).in("dispatch_id", [...c.anulados, ...sinParte])
    for (const e of c.editados) if (!sinParte.includes(e.id)) await sb.from("zomatik_remito_despachos").update({ m3: e.parte ?? e.ahora } as never).eq("remito_id", r.id).eq("dispatch_id", e.id)
    const vivos = actuales.filter((d) => links.some((l) => l.dispatch_id === d.id) && !sinParte.includes(d.id))
    const patentes = [...new Set(vivos.map((d) => (d.mixers?.license_plate || "").trim()).filter(Boolean))]
    const cambios = c.m3 > 0
      ? { m3: c.m3, patente: patentes[0] || null, patentes: patentes.join(", "), remitos_papel: vivos.map((d) => d.remito).filter(Boolean).join(", ") }
      : { estado: "anulado", en_curso_desde: null, mensaje: `Se anularon los despachos: no hay nada que fabricar ni remitir.`, proximo_intento: null }
    if (!(await guardarSi(sb, r.id, cambios))) throw new Cambio("El remito cambió mientras se generaba")
    await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: o.ref, detalle: { "Qué pasó": `Antes de la OF ${que}: ${c.m3 > 0 ? `ahora son ${c.m3} m³` : "no queda nada"}` } })
    return c.m3 > 0 ? { ...r, ...(cambios as Partial<RemitoDB>) } : null
  }
  const m = r.of_estado === "ok"
    ? `Después de la ${r.of_numero || "OF"} ${que}. No se hizo el remito: corregí la OF en Zomatik y cargá el remito a mano.`
    : `Se cortó al grabar la OF y después ${que}. La OF puede estar en Zomatik (marca "${r.marca}"): revisala, corregila y cargá el remito a mano.`
  // La OF hay que corregirla a mano: su materia prima, si todavía no se descontó, no se descuenta sola
  const mp = mpAlSalirDelFlujo(r, "cambio")
  await guardarSi(sb, r.id, { estado: "revisar", remito_estado: "revisar", en_curso_desde: null, mensaje: m, paso: "cambio_despachos", cambio_avisado: c.firma, proximo_intento: null, ...mp.cambios })
  await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: o.ref, detalle: { "Qué pasó": m, ...(mp.mensaje ? { "Materia prima": mp.mensaje } : {}) } })
  await o.avisar(sb, "Despacho anulado o editado después de la OF", [m, ...mp.lineas, `Marca: ${r.marca}`])
  return null
}

/**
 * Control de la pasada (I2): las OF y remitos que ya están en Zomatik de los últimos días, contra los despachos de hoy.
 * Si alguien anuló o editó un despacho, aviso a gerenciales (una vez por cambio). No toca anular_despacho ni
 * editar_despacho.
 */
export async function controlarCambiosZ1(usuario: string, o: { dias?: string[]; sb?: SB; avisar?: DependenciasZ1["avisar"] } = {}): Promise<number> {
  const sb = o.sb ?? sbServicio()
  const avisar = o.avisar ?? avisarGerenciales
  const dias = o.dias ?? ultimosDias(hoyAR(), 3)
  const { data, error } = await sb.from("zomatik_remitos").select(COLUMNAS_REMITO).in("fecha", dias).eq("of_estado", "ok").neq("estado", "anulado").limit(500)
  if (error) throw error
  const rs = (data as unknown as RemitoDB[]) || []
  if (!rs.length) return 0
  const { links, actuales, enOtros } = await despachosActuales(sb, rs.map((r) => r.id))
  let avisos = 0
  for (const r of rs) {
    const c = cambiosDespachos(links.filter((l) => l.remito_id === r.id), actuales, r.formula_id, enOtros(r.id))
    if (!c.firma || c.firma === r.cambio_avisado) continue
    const { data: ok } = await sb.from("zomatik_remitos").update({ cambio_avisado: c.firma, updated_at: new Date().toISOString() } as never).eq("id", r.id).neq("estado", "generando").select("id")
    if (!((ok as unknown[]) || []).length) continue
    const hecho = [r.of_numero, r.remito_estado === "ok" ? r.remito_numero : null].filter(Boolean).join(" y ")
    const m = `Después de ${hecho || "la OF"} ${textoCambio(c)}: corregilo en Zomatik.`
    await actividadNp(sb, { usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: r.tipo === "suelto" ? `Despacho ${r.remitos_papel || ""}` : `Pedido ${(r.scheduled_dispatch_id || "").slice(0, 8)}`, detalle: { "Qué pasó": m } })
    await avisar(sb, "Despacho anulado o editado después de la OF o el remito", [m, `Marca: ${r.marca}`])
    avisos++
  }
  return avisos
}

/** Pasos de un remito en los que el Grabar pudo llegar a Zomatik (el número guardado puede ser un remito del robot). */
const PASOS_REMITO_GRABADO = ["grabar_remito", "verificar_remito", "buscar_remito"]

/**
 * Los remitos que el sistema ya CONOCE de la NP: los que grabó (los "ok"), los de OTRAS filas con un número que quedaron
 * después de Grabar (`PASOS_REMITO_GRABADO`, p. ej. un "revisar" de verificar_remito), los remitos a mano que ya cerraron
 * otras filas (`remito_estado = 'a_mano'` con su número; a veces una lista "RM a, RM b": se parte) y los que la NP tenía al
 * traerla (`remitos_previos`, 1b). Solo esos no cuentan como hechos a mano: un remito que no está en ninguno sigue
 * frenando (regla del 10/11). (04/12, caso real: un remito a mano ya anotado en una fila cerraba como «a mano» todas las
 * filas siguientes de esa NP, sin OF ni remito.) Un error de la base corta (la fila vuelve a "pendiente"): nunca se sigue sin saberlo.
 * NP con varios hormigones (03/12): los de TODAS sus hermanas (mismo código de Zomatik): el remito del H21 no frena el
 * del H30.
 * Remito de servicios (08/12, docs/specs/2026-12-08-remitir-bombeo.md, D7): los remitos del bombeo que hizo el sistema
 * contra la NP (`serviciosConocidos`) también son nuestros: el bombeo de hoy no frena el hormigón de mañana.
 * `filaId` (opcional): la fila de Z1 que se está remitiendo (no cuenta); `excluirServicio`: la fila de servicio que se
 * está remitiendo (la usa el robot del bombeo).
 */
export async function remitosNuestros(sb: SB, npId: string, filaId: string | null, o: { excluirServicio?: string | null } = {}): Promise<RemitoNuestro[]> {
  type Fila = { remito_numero: string | null; remito_codigo: number | null; comprobante: "7" | "19" | null }
  const { data: np, error: en } = await sb.from("zomatik_np").select("id, zomatik_codigo").eq("id", npId).maybeSingle()
  if (en) throw en
  const ids = [...new Set([npId, ...(await hermanas(sb, { id: npId, zomatik_codigo: (np as { zomatik_codigo?: number | null } | null)?.zomatik_codigo ?? null })).map((x) => x.id)])]
  const { data, error } = await sb.from("zomatik_remitos").select("remito_numero, remito_codigo, comprobante").in("np_id", ids).eq("estado", "ok").eq("remito_estado", "ok")
  if (error) throw error
  let qg = sb.from("zomatik_remitos").select("remito_numero, remito_codigo, comprobante").in("np_id", ids).in("paso", PASOS_REMITO_GRABADO).not("remito_numero", "is", null).neq("estado", "anulado")
  if (filaId) qg = qg.neq("id", filaId)
  const { data: g, error: e2 } = await qg
  if (e2) throw e2
  // Fase 1b (04/12): los remitos que la NP ya tenía en Zomatik cuando se trajo tampoco son "a mano". Sin la migración, ninguno
  const previos: string[] = []
  const { data: pv, error: e3 } = await sb.from("zomatik_np").select("id, remitos_previos").in("id", ids)
  if (e3 && !faltaPrevios(e3)) throw e3
  if (!e3) for (const x of (pv as { remitos_previos?: string[] | null }[] | null) || []) previos.push(...(x.remitos_previos || []))
  // Los remitos a mano que ya cerraron OTRAS filas de la NP (y sus hermanas): cada uno ya cubrió sus m³, no son nuevos
  const aMano: string[] = []
  let qa = sb.from("zomatik_remitos").select("remito_numero").in("np_id", ids).eq("remito_estado", "a_mano").not("remito_numero", "is", null).neq("estado", "anulado")
  if (filaId) qa = qa.neq("id", filaId)
  const { data: am, error: e4 } = await qa
  if (e4) throw e4
  for (const x of (am as { remito_numero: string | null }[] | null) || []) aMano.push(...String(x.remito_numero || "").split(",").map((t) => t.trim()).filter(Boolean))
  const codigo = (np as { zomatik_codigo?: number | null } | null)?.zomatik_codigo ?? null
  return [
    ...[...((data as Fila[]) || []), ...((g as Fila[]) || [])].map((x) => ({ numero: x.remito_numero, codigo: x.remito_codigo, comprobante: x.comprobante })),
    ...[...new Set([...previos, ...aMano])].map((numero) => ({ numero, codigo: null })),
    ...(codigo ? await serviciosConocidos(sb, codigo, o.excluirServicio ?? null) : []),
  ]
}

/**
 * Los remitos de servicios (bombeo) que el sistema hizo contra la NP de ese código de Zomatik (cubre las hermanas): los
 * 'ok', los que tienen el número guardado en un paso de Grabar (pudieron quedar) y los «Ya está remitido a mano» de un
 * gerencial (con número). Sin la tabla (migración 202612081300 sin aplicar): ninguno. Otro error de la base corta.
 */
export async function serviciosConocidos(sb: SB, npCodigo: number, excluir: string | null = null): Promise<RemitoNuestro[]> {
  const { data, error } = await sb.from("zomatik_remito_servicio").select("id, estado, paso, remito_numero, remito_codigo, comprobante").eq("np_codigo", npCodigo)
  if (error) {
    if (["42P01", "PGRST205", "42703"].includes(String((error as { code?: string }).code || ""))) return []
    throw error
  }
  type F = { id: string; estado: string; paso: string | null; remito_numero: string | null; remito_codigo: number | null; comprobante: "7" | "19" | null }
  return ((data as unknown as F[] | null) || [])
    .filter((x) => x.id !== excluir && x.remito_numero && x.estado !== "no_va" && (x.estado === "ok" || x.estado === "a_mano" || PASOS_REMITO_GRABADO.includes(x.paso || "")))
    .map((x) => ({ numero: x.remito_numero, codigo: x.estado === "ok" ? x.remito_codigo : null, comprobante: x.comprobante }))
}

/**
 * ¿La fila es de un uso del mismo hormigón de la otra planta? (04/12) La NP es de saldo (no la generó este pedido), de otra
 * planta y su fórmula es la equivalente de la del despacho (`formulasEquivalentes`).
 */
async function esUsoEquivalente(sb: SB, r: RemitoDB, np: { scheduled_dispatch_id: string | null; plant_id: string | null; formula_id?: string | null } | null): Promise<boolean> {
  if (r.tipo !== "pedido" || !np || np.scheduled_dispatch_id === r.scheduled_dispatch_id || !np.formula_id || !r.formula_id || np.formula_id === r.formula_id) return false
  const fs = await formulasZ1(sb, [np.formula_id, r.formula_id])
  return formulasEquivalentes(fs.get(r.formula_id), fs.get(np.formula_id))
}

/**
 * Lo remitido a mano del renglón de la NP equivalente, ¿da justo los m³ de esta fila? (04/12) Lee PEND ENT DET del cliente
 * (solo lectura) y compara lo entregado del renglón con: lo entregado antes de traerla (1b) + lo de las otras filas ya
 * cerradas de esta NP + los m³ de esta fila. Si el renglón ya no está en el reporte (no le queda nada pendiente), lo
 * entregado es todo el renglón. "coincide", o lo remitido para esta fila (de más o de menos), o null si no se pudo leer.
 * Una falla de red o sesión sube (la fila queda pendiente y se reintenta).
 */
async function m3RemitidoAMano(sb: SB, nav: NavegadorNp, np: { id: string; numero: string | null; formula_id?: string | null; client_id?: string | null; m3?: number | null }, r: RemitoDB, leer: typeof leerPendDet): Promise<"coincide" | number | null> {
  const [{ data: cli }, fs, { data: otras, error: eo }] = await Promise.all([
    np.client_id ? sb.from("clients").select("name, zomatik_codigo").eq("id", np.client_id).maybeSingle() : Promise.resolve({ data: null }),
    formulasZ1(sb, [np.formula_id || ""]),
    sb.from("zomatik_remitos").select("id, m3").eq("np_id", np.id).eq("estado", "ok").in("remito_estado", ["ok", "a_mano"]).neq("id", r.id),
  ])
  if (eo) throw eo
  const c = cli as { name?: string | null; zomatik_codigo?: number | null } | null
  const articulo = fs.get(np.formula_id || "")?.zomatik_articulo_codigo ?? null
  const comp = comprobanteDeNumero(np.numero)
  if (!c?.zomatik_codigo || !articulo || !np.numero || !comp) return null
  let previo = 0
  const { data: pv, error: ep } = await sb.from("zomatik_np").select("id, m3_entregado_previo").eq("id", np.id).maybeSingle()
  if (ep && !faltaPrevios(ep)) throw ep
  if (!ep) previo = Number((pv as { m3_entregado_previo?: number | null } | null)?.m3_entregado_previo) || 0
  let nps
  try {
    nps = await leer(nav, { idcliente: Number(c.zomatik_codigo), cliente: c.name || "" })
  } catch (e) {
    if ((e as { codigo?: unknown } | null)?.codigo === "formato") return null
    throw e
  }
  // El reporte es de PENDIENTES: si el renglón ya no está (se remitió todo), lo entregado es todo el renglón (lo que tenía
  // la fila al traerla más lo entregado antes)
  const ren = pendienteDeRenglon(nps, np.numero, comp, articulo)
  const entregado = ren ? ren.entregado : np.m3 === null || np.m3 === undefined ? null : Number(np.m3) + previo
  if (entregado === null) return null
  const esperado = previo + ((otras as { m3: number }[] | null) || []).reduce((t, x) => t + Number(x.m3), 0) + Number(r.m3)
  // PEND ENT DET muestra los m³ redondeados a entero (09/12): si lo entregado viene del reporte y es entero, se acepta
  // medio m³ de diferencia (7,5 m³ remitidos se ven como 8); con decimales tiene que cerrar exacto
  const tol = ren && Number.isInteger(ren.entregado) ? 0.501 : 0.01
  return Math.abs(entregado - esperado) <= tol ? "coincide" : Math.round((entregado - esperado + Number(r.m3)) * 1000) / 1000
}

/** Pasos del remito anteriores a Grabar: un "revisar" en ellos no grabó nada (se puede reintentar con "Remitir").
 *  "remitir_of": después de revisar la OF en Zomatik, el botón la vuelve a mirar (FIN → sigue; si no, frena otra vez). */
const PASOS_ANTES_DE_GRABAR = ["remitir_of", "elegir_numero", "formulario_remito", "continuar_remito", "numero_remito", PASO_REMITO_EQUIVALENTE]

/** Lo que necesita el robot de cada remito: NP, artículo, depósito y obra. */
async function datos(sb: SB, r: RemitoDB) {
  const [{ data: np, error: e1 }, { data: f, error: e2 }, { data: ped, error: e3 }] = await Promise.all([
    r.np_id ? sb.from("zomatik_np").select("id, n, numero, zomatik_codigo, estado, marca, paso, mensaje, scheduled_dispatch_id, plant_id, formula_id, client_id, m3").eq("id", r.np_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    r.formula_id ? sb.from("formulas").select("id, code, zomatik_articulo_codigo, zomatik_articulo_nombre").eq("id", r.formula_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    r.scheduled_dispatch_id ? sb.from("scheduled_dispatches").select("id, construction_sites(name, address, localidad)").eq("id", r.scheduled_dispatch_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  // Si falla la base, no se sigue con datos a medias: la fila vuelve a "pendiente" y se reintenta (no "error")
  if (e1 || e2 || e3) throw e1 || e2 || e3
  const codArt = (f as { zomatik_articulo_codigo?: number | null } | null)?.zomatik_articulo_codigo ?? null
  const { data: a, error: e4 } = codArt ? await sb.from("zomatik_articulos").select("codigo, nombre, codigo_sistema").eq("codigo", codArt).maybeSingle() : { data: null, error: null }
  if (e4) throw e4
  const obra = (ped as { construction_sites?: { name?: string | null; address?: string | null; localidad?: string | null } | null } | null)?.construction_sites ?? null
  return {
    np: np as { id: string; numero: string | null; zomatik_codigo: number | null; estado: string; marca: string; paso: string | null; mensaje?: string | null; scheduled_dispatch_id: string | null; plant_id: string | null; formula_id?: string | null; client_id?: string | null; m3?: number | null } | null,
    articuloCodigo: codArt,
    articuloCodigoSistema: (a as { codigo_sistema?: number | null } | null)?.codigo_sistema ?? null,
    articuloNombre: (a as { nombre?: string } | null)?.nombre || (f as { zomatik_articulo_nombre?: string } | null)?.zomatik_articulo_nombre || "",
    obra: obra?.name ?? null,
    // La obra no tiene columna de lote: va su nombre (como lo cargan hoy cuando no es barrio)
    entrega: entregaRemito(obra ? { nombre: obra.name, direccion: obra.address, localidad: obra.localidad } : null),
  }
}

/**
 * La fibra que se cargó de verdad en los camiones de un remito (spec 2026-11-25, 3.6): por cada despacho del remito, sus
 * kg de fibra (dispatch_materials, material tipo 'fibra', `kgFibraDeMateriales`, lo mismo que el historial) en proporción
 * a los m³ que van en este remito (un despacho partido entre dos NP va en dos remitos). Solo con la llave de la fibra de
 * la planta (`plantas`, leídas una vez por pasada); si no, null (el remito como siempre). `npKg`: la fibra de la NP
 * (`zomatik_np.fibra_kg`, null = sin fibra). Si algo no se puede leer, null y el remito sale como siempre.
 */
async function fibraParaRemito(sb: SB, r: { id: string; plant_id: string; np_id: string | null }, plantas: Record<string, PlantaNpDB>): Promise<{ codigo: number; nombre: string; kg: number; npKg: number | null } | null> {
  try {
    const cfg = fibraDe(plantas[r.plant_id])
    if (!cfg) return null
    const { data: links, error: e1 } = await sb.from("zomatik_remito_despachos").select("dispatch_id, m3").eq("remito_id", r.id)
    if (e1) throw e1
    const ls = (links as { dispatch_id: string; m3: number | string }[]) || []
    if (!ls.length) return null
    const ids = ls.map((l) => l.dispatch_id)
    const [{ data: ds, error: e2 }, { data: art }, { data: np, error: e3 }] = await Promise.all([
      sb.from("dispatches").select("id, quantity_m3, dispatch_materials(quantity, materials(tipo))").in("id", ids),
      sb.from("zomatik_articulos").select("nombre").eq("codigo", cfg.articulo).maybeSingle(),
      r.np_id ? sb.from("zomatik_np").select("fibra_kg").eq("id", r.np_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ])
    if (e2 || e3) throw e2 || e3
    type D = { id: string; quantity_m3: number | string | null; dispatch_materials?: { quantity?: number | string | null; materials?: { tipo?: string | null } | null }[] | null }
    const porId = new Map(((ds as D[]) || []).map((d) => [d.id, d]))
    let kg = 0
    for (const l of ls) {
      const d = porId.get(l.dispatch_id)
      const total = Number(d?.quantity_m3) || 0
      if (d && total > 0) kg += (kgFibraDeMateriales(d.dispatch_materials) * Number(l.m3)) / total
    }
    const npKg = Number((np as { fibra_kg?: number | string | null } | null)?.fibra_kg)
    return { codigo: cfg.articulo, nombre: (art as { nombre?: string } | null)?.nombre || "MACRO FIBRA", kg: Math.round(kg * 1000) / 1000, npKg: npKg > 0 ? npKg : null }
  } catch (e) {
    console.error("[zomatik-z1] fibra del remito", r.id, (e as Error)?.message)
    return null
  }
}

export type ResultadoProcesoZ1 = { ocupado?: boolean; sinTiempo?: boolean; hechas: { id: string; estado: string; mensaje: string | null }[] }

export async function procesarZ1(o: { usuario: string; inicio: number; pedidoId?: string | null; sb?: SB; dep?: DependenciasZ1 }): Promise<ResultadoProcesoZ1> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_Z1
  const avisarError = dep.avisarError ?? avisarErrorZomatik
  if (!quedaTiempo(o.inicio, Date.now())) return { sinTiempo: true, hechas: [] }
  const cfg = await configZ1(sb)
  if (!Object.values(cfg).some((c) => llaveZ1(c))) return { hechas: [] }
  // Materia prima de la OF (19/11): solo con su migración. Sin ella no se piden ni se escriben sus columnas
  const conMp = await hayMigracionMp(sb)
  // La fibra del remito (spec 2026-11-25): las llaves de las plantas, una sola vez por pasada
  let plantasFibra: Record<string, PlantaNpDB> | null = null
  const plantasDeFibra = async () => (plantasFibra ??= await plantasNp(sb).catch(() => ({})))
  const avisarMp = dep.avisarMp ?? avisarMpOf
  const arenaSistema = dep.arenaSistema ?? llaveArenaSistema()
  const columnas = conMp ? `${COLUMNAS_REMITO}, ${COLUMNAS_MP}` : COLUMNAS_REMITO
  /**
   * OF viejas para regularizar (spec 3.4): lo que marca el script. Filas que NO están en curso (ya cerradas, o frenadas
   * en "revisar" / "error") con la OF hecha y la materia prima 'pendiente'. Solo en la pasada (no con "Remitir en Zomatik"
   * de un pedido). Una fila que el flujo cierra "a mano" o por un cambio de despachos nunca queda acá: en el mismo
   * guardado su materia prima pasa a 'revisar' (`mpAlSalirDelFlujo`), porque la OF del robot puede sobrar.
   */
  const leerAtrasadas = async (): Promise<RemitoDB[]> => {
    if (!conMp || o.pedidoId) return []
    const { data, error } = await sb.from("zomatik_remitos").select(columnas).eq("of_mp_estado", "pendiente").eq("of_estado", "ok").in("estado", ["ok", "revisar", "error"]).order("created_at").limit(20)
    if (error) throw error
    return (data as unknown as RemitoDB[]) || []
  }
  /** Pedidos cuyos ajustes quedaron listos en esta pasada: sus remitos que esperaban salen ya. */
  const listos = new Set<string>()
  const plantasZ1 = Object.values(cfg).filter((c) => llaveZ1(c)).map((c) => c.plant_id)
  const leerRemitos = async (): Promise<RemitoDB[]> => {
    if (o.pedidoId) {
      const { data, error } = await sb.from("zomatik_remitos").select(columnas).in("estado", ["pendiente", "generando", "error", "revisar"]).eq("scheduled_dispatch_id", o.pedidoId).order("created_at").limit(20)
      if (error) throw error
      return (data as unknown as RemitoDB[]) || []
    }
    // La pasada: el tope de 20 va DESPUÉS de quedarse con lo que toca ahora (las vencidas de plantas con la llave, las
    // "generando" y las que quedaron listas en esta pasada). Cortando primero, 20 filas viejas que esperan (un ajuste sin
    // resolver, una planta sin la llave) tapaban para siempre a las nuevas, sin aviso.
    const ahora = new Date().toISOString()
    const base = () => sb.from("zomatik_remitos").select(columnas).in("plant_id", plantasZ1).order("created_at").limit(20)
    const partes = await Promise.all([
      base().eq("estado", "pendiente").lte("proximo_intento", ahora),
      base().eq("estado", "generando"),
      listos.size ? base().eq("estado", "pendiente").in("scheduled_dispatch_id", [...listos]) : Promise.resolve({ data: [], error: null }),
    ])
    const porId = new Map<string, RemitoDB>()
    for (const p of partes) {
      if (p.error) throw p.error
      for (const r of (p.data as unknown as RemitoDB[]) || []) porId.set(r.id, r)
    }
    return [...porId.values()].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  }
  let data = await leerRemitos()
  // "Remitir en Zomatik" después de corregir: el "revisar" que frenó ANTES de grabar el remito (talonario terminado,
  // obra sin localidad) vuelve a "error" para que se reintente. Ningún otro "revisar" se toca.
  for (const r of data) {
    if (r.estado !== "revisar" || !o.pedidoId || !PASOS_ANTES_DE_GRABAR.includes(r.paso || "")) continue
    const { data: ok } = await sb.from("zomatik_remitos").update({ estado: "error", sin_stock: 0, updated_at: new Date().toISOString() } as never).eq("id", r.id).eq("estado", "revisar").in("paso", PASOS_ANTES_DE_GRABAR).select("id")
    if (((ok as unknown[]) || []).length) r.estado = "error"
  }
  // Ajuste de la NP al finalizar (solo con su llave): los ajustes vencidos se trabajan ANTES que las OF y remitos
  const conAjuste = Object.values(cfg).some((c) => llaveAjuste(c))
  const depAjuste: DependenciasAjuste = { ...DEPENDENCIAS_AJUSTE, avisarError, ...(dep.ajuste || {}) }
  const ajustes = conAjuste ? await ajustesATrabajar(sb, cfg, o.pedidoId) : []
  const aTrabajar = (filas: RemitoDB[]) => {
    const ahora = Date.now()
    return filas.filter((r) => r.estado !== "revisar").filter((r) =>
      r.estado === "generando" ? !!r.en_curso_desde && ahora - Date.parse(r.en_curso_desde) > 3 * 60_000 : o.pedidoId ? true : (!!r.proximo_intento && Date.parse(r.proximo_intento) <= ahora) || (r.estado === "pendiente" && listos.has(r.scheduled_dispatch_id || "")),
    )
  }
  let lista = aTrabajar(data)
  if (!lista.length && !ajustes.length && !(await leerAtrasadas()).length) return { hechas: [] }
  const quien = `z1·${o.usuario}·${o.inicio.toString(36)}`
  const { data: turno, error: et } = await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  if (et) throw et
  if (turno !== true) return { ocupado: true, hechas: [] }
  let nav: NavegadorNp | null = null
  let ultima = Date.now()
  const renovar = async () => {
    if (Date.now() - ultima < 10_000) return
    ultima = Date.now()
    await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  }
  const hechas: ResultadoProcesoZ1["hechas"] = []
  /**
   * La materia prima de la OF de una fila (spec 2026-11-19, 3.1). `enFlujo`: la fila está tomada ("generando") y después
   * siguen remitir la OF y el remito; si no, es una OF vieja marcada 'pendiente' (3.4) y de la fila solo se tocan las
   * columnas de la materia prima y el contador `sin_stock`.
   *   "sigue"   quedó 'ok' o 'revisar' (con su mail a Bautista y Juan): el remito del cliente no se frena;
   *   "espera"  todavía no se pudo (listado ilegible, red, sesión): se reintenta en la próxima pasada, hasta MAX_SIN_STOCK;
   *   "cambio"  la marca ya estaba puesta o la fila cambió: no se mandó nada.
   * Todo guardado pide que la fila siga 'pendiente' de materia prima. La marca (`of_mp_at`) se pone ANTES de mandar y
   * solo si no estaba: con dos procesos a la vez, manda uno solo; con la marca puesta el robot nunca manda otra vez.
   */
  const pasoMp = async (r: RemitoDB, nav: NavegadorNp, x: { deposito: number; ref: string; articulo: () => Promise<string>; enFlujo: boolean; alPaso?: (paso: string) => void }): Promise<"sigue" | "espera" | "cambio"> => {
    const ahora = () => new Date().toISOString()
    const guardarMp = async (cambios: Record<string, unknown>, sinMarca = false): Promise<boolean> => {
      let q = sb.from("zomatik_remitos").update({ ...cambios, updated_at: ahora() } as never).eq("id", r.id).eq("of_mp_estado", "pendiente")
      if (x.enFlujo) q = q.eq("estado", "generando")
      if (sinMarca) q = q.is("of_mp_at", null)
      const { data, error } = await q.select("id")
      if (error) throw error
      return ((data as unknown[]) || []).length > 0
    }
    const cambio = (m: string): "cambio" => {
      if (x.enFlujo) throw new Cambio(m)
      hechas.push({ id: r.id, estado: "cambió", mensaje: m })
      return "cambio"
    }
    let marcaNegada = false
    let falloBase: unknown = null
    const alPasoMp = async (paso: string, extra?: Record<string, unknown>) => {
      x.alPaso?.(paso)
      await renovar()
      if (paso !== PASO_MP) return
      const marca = ahora()
      let puesta = false
      try {
        puesta = await guardarMp({ of_mp_at: marca, of_mp_detalle: (extra?.mp as MaterialMp[] | undefined) ?? null, ...(x.enFlujo ? { paso: PASO_MP } : {}) }, true)
      } catch (e) {
        // No se sabe si la marca quedó: no se manda (si quedó, el próximo intento solo cuenta)
        falloBase = e
        throw e
      }
      if (!puesta) {
        marcaNegada = true
        throw new Cambio("La materia prima de la OF ya tenía la marca de un envío, o la fila cambió: no se mandó nada")
      }
      r.of_mp_at = marca
    }
    const desde = [String(r.fecha), r.of_foto_dia].filter((y): y is string => !!y).sort()[0]
    // Arena del sistema (spec 2026-11-23): solo con la llave y si todavía no se mandó (con la marca puesta solo se cuenta)
    const conArena = arenaSistema && !r.of_mp_at
    const consumo = conArena ? await consumoArenaDeRemito(sb, r.id) : null
    const res0 = await dep.robot.descontarMpOf(nav, { codigo: r.of_codigo, numero: r.of_numero, deposito: x.deposito, desde, yaEnviado: !!r.of_mp_at, ...(conArena ? { arenaSistema: consumo } : {}) }, { hoy: hoyAR(), alPaso: alPasoMp })
    if (falloBase) throw falloBase
    if (marcaNegada) return cambio("La materia prima de la OF ya tenía la marca de un envío, o la fila cambió: no se mandó nada")
    const laOf = r.of_numero || "OF"
    // "pendiente" cuenta para el mismo tope que remitir la OF y la falta de stock (sin_stock, MAX_SIN_STOCK)
    const intentos = res0.estado === "pendiente" ? (Number(r.sin_stock) || 0) + 1 : 0
    const base0 = (res0.mensaje || "").replace(/\s*Se reintenta\.\s*$/, "")
    const res: ResultadoZ1 = res0.estado === "pendiente" && intentos >= MAX_SIN_STOCK
      ? { ...res0, estado: "revisar", reintentar: false, mensaje: `${base0} Después de ${intentos} intentos no se pudo descontar la materia prima de la ${laOf}: revisala en Zomatik.` }
      : res0.estado === "error" ? { ...res0, estado: "revisar" } : res0
    const act = (detalle: Record<string, unknown>, action?: "crear") => actividadNp(sb, { usuario: o.usuario, ...(action ? { action } : {}), pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: x.ref, detalle })
    if (res.estado === "ok") {
      if (!(await guardarMp({ of_mp_estado: "ok", of_mp_mensaje: res.mensaje ?? null, sin_stock: 0, ...(res.mp ? { of_mp_detalle: res.mp } : {}), ...(r.of_mp_at ? {} : { of_mp_at: ahora() }), ...(x.enFlujo ? { paso: "mp_ok" } : {}) })))
        return cambio(`El remito cambió mientras se descontaba la materia prima de la ${laOf}`)
      r.of_mp_estado = "ok"
      r.sin_stock = 0
      if (res.yaEstaba) await act({ "Qué pasó": "Materia prima de la OF: ya estaba descontada en Zomatik (no se mandó nada)", OF: laOf })
      else await act({ "Qué pasó": "Materia prima descontada en Zomatik", OF: laOf, "m³": r.m3, ...(res.mp ? { Materiales: textoMateriales(res.mp) } : { Detalle: "Se había mandado en un intento anterior que se cortó: el remito interno ya está en Zomatik" }) }, "crear")
      if (!x.enFlujo) hechas.push({ id: r.id, estado: "mp_ok", mensaje: res.mensaje ?? null })
      return "sigue"
    }
    if (res.estado === "revisar") {
      if (!(await guardarMp({ of_mp_estado: "revisar", of_mp_mensaje: res.mensaje, sin_stock: 0 }))) return cambio(`El remito cambió mientras se descontaba la materia prima de la ${laOf}`)
      r.of_mp_estado = "revisar"
      r.sin_stock = 0
      await act({ "Qué pasó": "Materia prima de la OF sin descontar en Zomatik", OF: laOf, Mensaje: res.mensaje, Marca: r.marca, ...(res.recorte ? { "Respuesta de Zomatik (recorte)": res.recorte } : {}) })
      // Un mail por fila: 'revisar' no se vuelve a tomar (solo si alguien la marca 'pendiente' otra vez)
      try {
        const articulo = await x.articulo().catch(() => "")
        const aviso = await avisarMp(sb, `Zomatik: materia prima sin descontar · ${laOf} · ${x.ref}`, [
          `${x.ref} · ${r.m3} m³ · ${r.fecha}`,
          `OF: ${laOf}`,
          `Artículo: ${articulo || "(sin artículo)"}`,
          `Motivo: ${res.mensaje || "(sin mensaje)"}`,
          x.enFlujo ? "El remito del cliente no se frenó: sigue su camino." : "Es una OF que ya estaba hecha, marcada para regularizar.",
          "El robot no la vuelve a intentar sola: revisá la materia prima de esa OF en Zomatik.",
          `Marca: ${r.marca}`,
          ...(res.recorte ? [`Respuesta de Zomatik (recorte): ${res.recorte}`] : []),
        ])
        if (!aviso.enviado) console.error("[zomatik-z1] aviso de materia prima:", aviso.motivo)
      } catch (e) {
        console.error("[zomatik-z1] aviso de materia prima:", (e as Error)?.message)
      }
      if (!x.enFlujo) hechas.push({ id: r.id, estado: "mp_revisar", mensaje: res.mensaje })
      return "sigue"
    }
    // Todavía no se pudo: la fila espera (en el flujo no se remite la OF sin haber intentado la materia prima)
    const guardo = x.enFlujo
      ? await guardarMp({ estado: "pendiente", en_curso_desde: null, mensaje: res.mensaje, paso: PASO_MP, proximo_intento: despuesDe(10), sin_stock: intentos })
      : await guardarMp({ of_mp_mensaje: res.mensaje, sin_stock: intentos })
    if (!guardo) return cambio(`El remito cambió mientras se descontaba la materia prima de la ${laOf}`)
    await act({ "Qué pasó": "Materia prima de la OF: todavía no se pudo descontar en Zomatik", OF: laOf, Mensaje: res.mensaje, Intento: `${intentos} de ${MAX_SIN_STOCK}`, ...(res.recorte ? { "Respuesta de Zomatik (recorte)": res.recorte } : {}) })
    hechas.push({ id: r.id, estado: "pendiente", mensaje: res.mensaje })
    return "espera"
  }
  /** No se puede entrar a Zomatik: no se sigue con nada más en esta pasada */
  let sinAcceso = false
  try {
    if (ajustes.length) {
      const ra = await trabajarAjustes(sb, ajustes, { usuario: o.usuario, cfg, inicio: o.inicio, manual: !!o.pedidoId, renovar, dep: depAjuste })
      hechas.push(...ra.hechas)
      for (const p of ra.listos) listos.add(p)
      if (ra.corte) return { hechas }
      // Lo que quedó listo (y un remito nuevo si se agrandó la NP) sale en esta misma pasada
      if (listos.size) lista = aTrabajar(await leerRemitos())
    }
    for (const r of lista) {
      if (!quedaTiempo(o.inicio, Date.now())) break
      const llave = llaveZ1(cfg[r.plant_id])
      if (!llave) continue
      // El remito (y su OF) de un pedido completo espera el ajuste de su NP (4.4). Sin la llave del ajuste, nada
      let gate: Gate = { espera: false, pendienteEsperado: null }
      if (conAjuste && llaveAjuste(cfg[r.plant_id])) {
        gate = await gateAjuste(sb, r, { usuario: o.usuario, cfg, avisar: avisarError })
        if (gate.espera) {
          if (r.estado !== "generando") {
            // Si la fila ya hizo algo en Zomatik (OF, número de remito, un Grabar), su paso no se pisa: lo necesita el reintento
            const progreso = r.of_estado === "ok" || !!r.of_foto || !!r.remito_numero || /^(grabar|verificar|buscar)_/.test(r.paso || "")
            await sb.from("zomatik_remitos").update({ mensaje: gate.mensaje, proximo_intento: despuesDe(10), ...(progreso ? {} : { paso: PASO_ESPERANDO_AJUSTE }), updated_at: new Date().toISOString() } as never).eq("id", r.id).eq("estado", r.estado)
          }
          hechas.push({ id: r.id, estado: "esperando_ajuste", mensaje: gate.mensaje })
          continue
        }
      }
      const { data: tom, error: e1 } = await sb.rpc("zomatik_remito_tomar", { p_id: r.id, p_desde: ["pendiente", ...(o.pedidoId ? ["error"] : [])] })
      if (e1) throw e1
      const t = (tom as { remito_id: string; estado_anterior: string; paso_anterior: string | null }[] | null)?.[0]
      if (!t) continue
      // Un corte en Grabar (o después): primero se busca en Zomatik lo que pudo haber quedado (OF por la foto, remito por el número)
      const pasoAnt = t.paso_anterior || ""
      // ¿Esta fila ya probó volver a autorizar la NP porque no venían sus pendientes? (una sola vez por fila)
      const yaReautorizada = pasoAnt === PASO_REAUTORIZAR_NP || (r.mensaje || "").includes(MSJ_YA_REAUTORIZADA)
      const cortadoOf = /^(grabar_of|verificar_of|buscar_of)$/.test(pasoAnt) || (t.estado_anterior === "generando" && r.of_estado !== "ok" && !!r.of_foto)
      const cortadoRemito = /^(grabar_remito|verificar_remito|buscar_remito)$/.test(pasoAnt) || (t.estado_anterior === "generando" && !!r.remito_numero)
      const ref = r.tipo === "suelto" ? `Despacho ${r.remitos_papel || r.marca.slice(-19)}` : `Pedido ${(r.scheduled_dispatch_id || "").slice(0, 8)}`
      // Cómo estaba la fila antes de este intento (para avisar un error una sola vez por episodio)
      const antes = { estado: t.estado_anterior, of: r.of_estado, remito: r.remito_estado }
      /** Sigue pendiente por red o sesión hace más de 1 hora: un aviso a Bautista, una vez por fila. */
      const pendienteLargo = async (mensaje: string | null) => {
        const intentos = Number(r.intentos || 0) + 1 // el de ahora ya se contó al tomarla
        await avisarPendienteLargo(sb, avisarError, {
          usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, ref, marca: r.marca, creada: r.created_at, intentos,
          titulo: `${r.of_estado === "ok" ? "Remito" : "OF"} pendiente hace más de 1 hora · ${ref}`,
          lineas: [
            `${ref} · ${r.m3} m³ · ${r.fecha}${r.patentes ? ` · ${r.patentes}` : ""}`,
            `${r.of_estado === "ok" ? `El remito (la ${r.of_numero || "OF"} ya está hecha)` : "La OF"} lleva más de 1 hora sin salir (${intentos} intentos), por red o sesión de Zomatik.`,
            `Último mensaje: ${mensaje || "(sin mensaje)"}`,
            `Marca: ${r.marca}`,
            "Se sigue reintentando en la próxima pasada (cada 10 minutos). Este aviso llega una sola vez por remito.",
          ],
        })
      }
      let ultimoPaso: string | null = null // el último paso que arrancó (para el aviso si se cae)
      const alPaso = async (paso: string, extra?: Record<string, unknown>) => {
        ultimoPaso = paso
        await renovar()
        const cambios: Record<string, unknown> = { paso }
        if (extra?.foto) cambios.of_foto = extra.foto
        if (extra?.fotoDia) cambios.of_foto_dia = extra.fotoDia
        if (extra?.numero) cambios.remito_numero = extra.numero
        if (!(await guardarSi(sb, r.id, cambios))) throw new Cambio("El remito cambió mientras se generaba")
      }
      const terminar = async (res0: ResultadoZ1, que: "OF" | "remito") => {
        // Sin stock (o la OF sin poder remitir: listado ilegible, red o sesión): se reintenta cada 10 min; a los
        // MAX_SIN_STOCK (1 hora), "revisar" con aviso
        const deRemitir = res0.paso === "remitir_of"
        const sinStock = res0.sinStock ? (Number(r.sin_stock) || 0) + 1 : 0
        const base0 = (res0.mensaje || "").replace(/\s*Se reintenta\.\s*$/, "")
        const laOf = r.of_numero || "OF"
        const res: ResultadoZ1 = res0.sinStock && sinStock >= MAX_SIN_STOCK
          ? deRemitir
            ? { ...res0, estado: "revisar", reintentar: false, aviso: "No se pudo remitir la OF", mensaje: `${base0} Después de ${sinStock} intentos (1 hora) no se pudo remitir la ${laOf}: revisala en Zomatik.` }
            : { ...res0, estado: "revisar", reintentar: false, aviso: "Ya se remitió la OF y sigue sin stock", mensaje: `${base0} Después de ${sinStock} intentos (1 hora): ya se remitió la ${laOf} y sigue sin stock. Revisá el depósito o la OF en Zomatik.` }
          : res0
        const est = res.estado === "pendiente" ? "pendiente" : res.estado
        const guardo = await guardarSi(sb, r.id, {
          estado: est, en_curso_desde: null, mensaje: res.mensaje, paso: res.paso, ...(res0.sinStock ? { sin_stock: sinStock } : {}),
          proximo_intento: res.estado === "pendiente" || res.reintentar ? despuesDe(10) : null,
          ...(res.olvidarNumero ? { remito_numero: null } : {}),
          ...(que === "OF" ? { of_estado: est === "pendiente" ? "pendiente" : est } : { remito_estado: est === "pendiente" ? "pendiente" : est }),
        })
        await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": `${que} no salió en Zomatik`, Mensaje: res.mensaje, Paso: res.paso, Marca: r.marca, ...(res.recorte ? { "Respuesta de Zomatik (recorte)": res.recorte } : {}) } })
        // Remitir la OF en "revisar": un mail a Bautista por episodio (no a gerenciales). Un reintento con el botón que
        // vuelve a frenar en el mismo paso (la fila venía de "error" en remitir_of) no repite el mail.
        if (res.estado === "revisar" && deRemitir) {
          if (guardo && !(antes.estado === "error" && pasoAnt === "remitir_of")) {
            const aviso = await avisarError(sb, `Zomatik: no se pudo remitir la OF · ${ref}`, [
              `${ref} · ${r.m3} m³ · ${r.fecha}${r.patentes ? ` · ${r.patentes}` : ""}`,
              `OF: ${laOf}`,
              `Mensaje: ${res.mensaje || "(sin mensaje)"}`,
              `Marca: ${r.marca}`,
              "No se reintenta sola: revisá la OF en Zomatik (columna \"Remitido\" del listado de OF) y tocá \"Remitir en Zomatik\" en el pedido.",
              ...(res.recorte ? [`Respuesta de Zomatik (recorte): ${res.recorte}`] : []),
            ])
            if (!aviso.enviado) console.error("[zomatik-z1] aviso de remitir la OF:", aviso.motivo)
          }
        } else if (res.estado === "revisar") await dep.avisar(sb, res.aviso || `${que} para revisar`, [res.mensaje || "", `Marca: ${r.marca}`])
        // "error": aviso a Bautista, un solo mail por episodio. No se repite si la fila ya estaba en "error" por esta
        // misma parte (reintento con el botón); sí, si antes había fallado la otra (falló la OF y ahora el remito).
        if (guardo && res.estado === "error" && (antes.estado !== "error" || (que === "OF" ? antes.of : antes.remito) !== "error")) {
          const aviso = await (dep.avisarError ?? avisarErrorZomatik)(sb, `Zomatik: no salió ${que === "OF" ? "la OF" : "el remito"} · ${ref}`, [
            `${ref} · ${r.m3} m³ · ${r.fecha}${r.patentes ? ` · ${r.patentes}` : ""}`,
            `Falló: ${que === "OF" ? "la OF (orden de fabricación)" : `el remito${r.of_numero ? ` (la ${r.of_numero} ya está hecha)` : ""}`}`,
            `Mensaje: ${res.mensaje || "(sin mensaje)"}`,
            `Paso: ${res.paso || "?"}`,
            `Marca: ${r.marca}`,
            // Una fila en "error" no la vuelve a tomar la pasada (solo el botón): el mail dice la verdad
            r.tipo === "suelto" ? "No se reintenta sola (despacho sin pedido): cargá la OF a mano en Zomatik." : "No se reintenta sola: corregilo y tocá \"Remitir en Zomatik\" en el pedido.",
            ...(res.recorte ? [`Respuesta de Zomatik (recorte): ${res.recorte}`] : []),
          ])
          if (!aviso.enviado) console.error("[zomatik-z1] aviso de error:", aviso.motivo)
        }
        // Pendiente por red o sesión (sin stock y remitir la OF tienen su tope a la hora; la NP sin autorizar, el suyo)
        if (guardo && est === "pendiente" && !res0.sinStock && res.paso !== "autorizar_np" && res.paso !== "remitir_of") await pendienteLargo(res.mensaje)
        hechas.push({ id: r.id, estado: est, mensaje: res.mensaje })
      }
      try {
        // Contra los despachos de hoy (anulados o editados después de armar el remito)
        const rr = await alDiaConDespachos(sb, r, { usuario: o.usuario, avisar: dep.avisar, ref })
        if (!rr) {
          hechas.push({ id: r.id, estado: "cambió", mensaje: "Cambiaron los despachos" })
          continue
        }
        Object.assign(r, rr)
        const d = await datos(sb, r)
        // La NP es del mismo hormigón de la otra planta (04/12): OF, materia prima y remitir la OF como siempre; el remito
        // de esos m³ queda a mano (hasta la fase E). `aManoEquiv`: el remito a mano ya está en la NP
        const equivalente = await esUsoEquivalente(sb, r, d.np)
        let aManoEquiv: string[] | null = null
        if (!nav) {
          nav = await dep.navegador(llave)
          await avisarZomatikVolvio(sb, avisarError)
        }
        const deposito = cfg[r.plant_id]?.deposito
        if (!deposito) {
          await terminar({ estado: "error", mensaje: "La planta no tiene depósito de Zomatik.", paso: "inicio" }, "OF")
          continue
        }
        /**
         * La NP ya tiene remitos hechos a mano: la fila se cierra sin tocar Zomatik (10/11) y va un mail a Bautista, uno
         * por fila: solo después de cerrarla (una fila cerrada no se vuelve a tomar), así nunca se repite.
         */
        // `propio`: se cortó al grabar el remito del robot y ese número está en la NP. No se pisa: los dos quedan nombrados
        const cerrarAMano = async (numeros: string[], propio: string | null = null) => {
          const m = propio ? `${msjRemitoAMano(numeros)}. ${msjDosRemitos(propio, numeros)}` : msjRemitoAMano(numeros)
          // La OF del robot (si ya está hecha) puede sobrar: su materia prima, si no se descontó, queda 'revisar' (no se
          // regulariza sola); si ya se descontó, el mail la nombra igual
          const mp = mpAlSalirDelFlujo(r, "a_mano")
          if (!(await guardarSi(sb, r.id, { estado: "ok", remito_estado: "a_mano", ...(propio ? {} : { remito_numero: numeros.join(", ") }), en_curso_desde: null, mensaje: m, paso: "remito_a_mano", ok_at: new Date().toISOString(), proximo_intento: null, ...mp.cambios })))
            throw new Cambio("El remito cambió mientras se generaba")
          if (mp.mensaje) r.of_mp_estado = "revisar"
          await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": m, NP: d.np?.numero ?? null, "m³": r.m3, Marca: r.marca, ...(propio ? { "Remito del robot": propio, "Remito a mano": numeros.join(", ") } : {}), ...(mp.lineas.length ? { OF: r.of_numero } : {}), ...(mp.mensaje ? { "Materia prima": mp.mensaje } : {}) } })
          hechas.push({ id: r.id, estado: "ok", mensaje: m })
          try {
            const { data: pc } = r.scheduled_dispatch_id ? await sb.from("scheduled_dispatches").select("clients(name)").eq("id", r.scheduled_dispatch_id).maybeSingle() : { data: null }
            const cliente = (pc as { clients?: { name?: string | null } | null } | null)?.clients?.name || "(sin cliente)"
            const aviso = await avisarError(sb, `Remito hecho a mano: el robot no lo repitió · ${ref}`, [
              `Cliente: ${cliente}`,
              `Fecha: ${r.fecha} · ${r.m3} m³ · NP: ${d.np?.numero || "?"}`,
              `Remito que ya estaba en Zomatik: ${numeros.join(", ")}`,
              "El robot no lo hizo para no duplicar: revisá que ese remito cubra estos m³.",
              ...(propio ? [msjDosRemitos(propio, numeros)] : []),
              ...mp.lineas,
              `Marca: ${r.marca}`,
            ])
            if (!aviso.enviado) console.error("[zomatik-z1] aviso de remito a mano:", aviso.motivo)
          } catch (e) {
            console.error("[zomatik-z1] aviso de remito a mano:", (e as Error)?.message)
          }
        }
        // 0) Antes de la OF: ¿la NP ya tiene un remito hecho a mano? (10/11) Solo lectura. El número que esta fila guardó
        //    antes de un Grabar cortado (`cortadoRemito`) cuenta como nuestro: lo resuelve la búsqueda del remito (por la
        //    marca). Si además hay otro, se cierra sin pisar ese número.
        if (r.tipo === "pedido") {
          if (!d.np?.zomatik_codigo) {
            await terminar({ estado: "error", mensaje: "La NP del remito no está en Zomatik.", paso: "inicio" }, r.of_estado === "ok" ? "remito" : "OF")
            continue
          }
          const propio: RemitoNuestro | null = cortadoRemito && r.remito_numero ? { numero: r.remito_numero, codigo: r.remito_codigo, comprobante: r.comprobante } : null
          const am = await dep.robot.remitoAManoEnNp(nav, { npCodigo: d.np.zomatik_codigo, nuestros: await remitosNuestros(sb, r.np_id!, r.id), propio })
          if (am.estado === "ilegible") {
            await terminar({ estado: "pendiente", mensaje: am.mensaje, paso: "comprobantes_np", reintentar: true }, r.of_estado === "ok" ? "remito" : "OF")
            continue
          }
          if (am.estado === "a_mano") {
            // Renglón de la otra planta: la OF se hace igual (stock y materia prima de lo despachado); después se cierra
            if (equivalente) aManoEquiv = am.numeros
            else {
              await cerrarAMano(am.numeros, am.propio ?? null)
              continue
            }
          }
        }
        // 1) La OF (si todavía no salió)
        if (r.of_estado !== "ok") {
          const of = await dep.robot.generarOf(nav, { marca: r.marca, deposito, fecha: String(r.fecha), m3: Number(r.m3), articuloCodigoSistema: d.articuloCodigoSistema, articuloNombre: d.articuloNombre, foto: r.of_foto, fotoDia: r.of_foto_dia, buscarAntes: cortadoOf }, { hoy: hoyAR(), alPaso })
          if (of.estado !== "ok") {
            await terminar(of, "OF")
            continue
          }
          // La OF nace con su materia prima 'pendiente' (en el mismo guardado; sin la migración, como antes)
          const naceMp = conMp && !r.of_mp_estado
          if (!(await guardarSi(sb, r.id, { of_estado: "ok", of_numero: of.numero, of_codigo: of.codigo, paso: "of_ok", ...(naceMp ? { of_mp_estado: "pendiente" } : {}) }))) throw new Cambio(`El remito cambió mientras se generaba (la ${of.numero} quedó en Zomatik)`)
          if (naceMp) r.of_mp_estado = "pendiente"
          r.of_estado = "ok"
          r.of_numero = of.numero ?? null
          r.of_codigo = of.codigo ?? null
          await actividadNp(sb, { usuario: o.usuario, action: "crear", pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": `OF en Zomatik: ${of.numero}`, "m³": r.m3 } })
        }
        // 1b) La materia prima de la OF (19/11), antes de remitirla: la pantalla "Composicion" que una persona pasa al dar
        //     de alta la OF. 'ok' o 'revisar' (con su mail): se sigue, el remito del cliente no se frena. Si todavía no se
        //     pudo, la fila espera y se reintenta. También para un despacho sin pedido (su OF descuenta igual).
        if (conMp && r.of_mp_estado === "pendiente") {
          const mp = await pasoMp(r, nav, { deposito, ref, articulo: async () => d.articuloNombre, enFlujo: true, alPaso: (p) => { ultimoPaso = p } })
          if (mp !== "sigue") continue
        }
        // 2) Despacho sin pedido (sin NP): el remito (y remitir la OF) queda a mano
        if (r.tipo === "suelto") {
          const m = "OF hecha. Despacho sin pedido: remití la OF (lapicito en el listado de OF) y cargá el remito a mano."
          await guardarSi(sb, r.id, { estado: "ok", remito_estado: "a_mano", en_curso_desde: null, mensaje: m, paso: "of_ok", ok_at: new Date().toISOString(), proximo_intento: null })
          hechas.push({ id: r.id, estado: "ok", mensaje: m })
          continue
        }
        if (!d.np?.zomatik_codigo || d.np.estado !== "ok" || !r.comprobante) {
          await terminar({ estado: "error", mensaje: "La NP del remito no está en Zomatik.", paso: "inicio" }, "remito")
          continue
        }
        // La NP tiene que estar autorizada en Zomatik (03/11): si no, no aparece el remito ni sus pendientes
        if (d.np.paso !== PASO_AUTORIZADA) {
          const a = await dep.robot.autorizarNp(nav, { codigo: d.np.zomatik_codigo, numero: d.np.numero, marca: d.np.marca }, { latir: renovar })
          await registrarAutorizacion(sb, d.np, a, { usuario: o.usuario, avisar: dep.avisar })
          if (a.estado === "sin_autorizar") {
            // Tope (20/11, NP 0001-00001200 y NP2 0001-00002127 en $0, 40 intentos mudos): una NP que no muestra ni
            // Autorizar ni REMITO no se arregla sola. Se cuentan los intentos SEGUIDOS así de la pasada (cada 10 min; el
            // botón no suma) en `sin_stock`, que en este paso no se usa: a los 6 (1 hora) queda "error" con su mail. El
            // botón sobre esa fila vuelve a mirar: si sigue igual, "error" otra vez sin esperar ni repetir el mail
            if (a.mensaje === MSJ_NI_AUTORIZAR_NI_REMITO) {
              const esperas = (pasoAnt === "autorizar_np" ? Number(r.sin_stock) || 0 : 0) + (o.pedidoId ? 0 : 1)
              if (!(await guardarSi(sb, r.id, { sin_stock: esperas }))) throw new Cambio("El remito cambió mientras se generaba")
              r.sin_stock = esperas
              if (esperas >= MAX_ESPERA_AUTORIZAR) {
                await terminar({ estado: "error", mensaje: msjNiAutorizarNiRemito(d.np.numero), paso: "autorizar_np", ...(a.recorte ? { recorte: a.recorte } : {}) }, "remito")
                continue
              }
            }
            await terminar({ estado: "pendiente", mensaje: `La ${d.np.numero || "NP"} no está autorizada en Zomatik (${a.mensaje}). Se reintenta.`, paso: "autorizar_np", reintentar: true }, "remito")
            continue
          }
          if (a.estado === "revisar") {
            // Ya se avisó a gerenciales al registrar la autorización: el remito queda en error (se reintenta con el botón)
            await terminar({ estado: "error", mensaje: a.mensaje, paso: "autorizar_np" }, "remito")
            continue
          }
        }
        // La NP ya está autorizada: la cuenta de la espera (arriba) vuelve a 0, así no se mezcla con la de "sin stock"
        if (pasoAnt === "autorizar_np" && Number(r.sin_stock) > 0) {
          if (!(await guardarSi(sb, r.id, { sin_stock: 0 }))) throw new Cambio("El remito cambió mientras se generaba")
          r.sin_stock = 0
        }
        // 3) Remitir la OF, justo antes del remito (REAL 13/11): una OF nueva queda PEN y sin stock hasta que se la
        //    remite. Cada intento mira el listado: si ya está FIN no se hace nada (así también pasan las filas viejas
        //    frenadas por "No hay stock"). El GET va atado al of_codigo de la fila (`ofARemitir` en esa llamada): con
        //    cualquier otro código la ruta se rechaza antes de salir. Con un Grabar del remito cortado no se toca (ya había
        //    stock) ni se pisa su paso. Recién remitida, la cuenta del tope empieza de nuevo (sin_stock = 0).
        if (!cortadoRemito) {
          const desdeOf = [String(r.fecha), r.of_foto_dia].filter((x): x is string => !!x).sort()[0]
          const ro = await dep.robot.remitirOf(nav, { codigo: r.of_codigo, numero: r.of_numero, deposito, desde: desdeOf }, { hoy: hoyAR(), alPaso })
          if (ro.estado !== "ok") {
            await terminar(ro, "remito")
            continue
          }
          if (!(await guardarSi(sb, r.id, { paso: "of_remitida", ...(ro.grabado ? { sin_stock: 0 } : {}) }))) throw new Cambio("El remito cambió mientras se generaba")
          if (ro.grabado) r.sin_stock = 0
          if (ro.grabado) await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": `OF remitida en Zomatik (pasó a FIN): ${r.of_numero || ""}`.trim(), "m³": r.m3 } })
        }
        // Renglón de la otra planta (04/12): la OF ya está hecha y remitida; el remito, a mano. Con el remito a mano ya en
        // la NP, la fila se cierra; si no, "revisar" (un solo mail por fila) y «Remitir en Zomatik» la vuelve a mirar
        if (equivalente) {
          // La planta del ARTÍCULO del renglón (la de la fórmula de la NP), no la del depósito
          const plantaFormula = (await formulasZ1(sb, [d.np.formula_id || ""])).get(d.np.formula_id || "")?.plant_id || d.np.plant_id
          const plantaNp = (await plantasDeFibra() as Record<string, PlantaNpDB>)[plantaFormula || ""]?.name || "otra planta"
          /** «revisar» con un mail por episodio (no se repite al volver a «revisar» con el mismo texto). */
          const revisarEquiv = async (m: string, titulo: string) => {
            if (!(await guardarSi(sb, r.id, { estado: "revisar", remito_estado: "revisar", en_curso_desde: null, mensaje: m, paso: PASO_REMITO_EQUIVALENTE, proximo_intento: null })))
              throw new Cambio("El remito cambió mientras se generaba")
            if (!(pasoAnt === PASO_REMITO_EQUIVALENTE && r.mensaje === m)) {
              await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": titulo, Mensaje: m, NP: d.np!.numero, "m³": r.m3, Marca: r.marca } })
              await dep.avisar(sb, `${titulo} · ${ref}`, [m, `${r.m3} m³ · ${r.fecha}${r.patentes ? ` · ${r.patentes}` : ""}`, `Marca: ${r.marca}`])
            }
            hechas.push({ id: r.id, estado: "revisar", mensaje: m })
          }
          if (aManoEquiv) {
            // Un remito a mano nuevo en la NP: la fila se cierra SOLO si lo remitido del renglón da justo estos m³
            const control = await m3RemitidoAMano(sb, nav, d.np, r, dep.leerPendDet ?? leerPendDet)
            if (control !== "coincide") {
              await revisarEquiv(msjRemitoEquivalenteNoCoincide(aManoEquiv, Number(r.m3), control), "Remito a mano en la NP de la otra planta: no coincide")
              continue
            }
            const m = msjRemitoEquivalenteHecho(aManoEquiv)
            if (!(await guardarSi(sb, r.id, { estado: "ok", remito_estado: "a_mano", remito_numero: aManoEquiv.join(", "), en_curso_desde: null, mensaje: m, paso: "remito_a_mano", ok_at: new Date().toISOString(), proximo_intento: null })))
              throw new Cambio("El remito cambió mientras se generaba")
            await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": m, NP: d.np.numero, "m³": r.m3, OF: r.of_numero, Marca: r.marca } })
            hechas.push({ id: r.id, estado: "ok", mensaje: m })
            // El mismo mail que un remito hecho a mano (cerrarAMano), una vez: la fila ya no se vuelve a tomar
            try {
              const { data: pc } = r.scheduled_dispatch_id ? await sb.from("scheduled_dispatches").select("clients(name)").eq("id", r.scheduled_dispatch_id).maybeSingle() : { data: null }
              const cliente = (pc as { clients?: { name?: string | null } | null } | null)?.clients?.name || "(sin cliente)"
              const aviso = await avisarError(sb, `Remito hecho a mano: el robot no lo repitió · ${ref}`, [
                `Cliente: ${cliente}`,
                `Fecha: ${r.fecha} · ${r.m3} m³ · NP: ${d.np.numero || "?"} (renglón de ${plantaNp}, mismo hormigón)`,
                `Remito que ya estaba en Zomatik: ${aManoEquiv.join(", ")}`,
                `Lo remitido del renglón coincide con estos m³. La OF del robot (${r.of_numero || "OF"}) es la de estos m³.`,
                `Marca: ${r.marca}`,
              ])
              if (!aviso.enviado) console.error("[zomatik-z1] aviso de remito a mano (equivalente):", aviso.motivo)
            } catch (e) {
              console.error("[zomatik-z1] aviso de remito a mano (equivalente):", (e as Error)?.message)
            }
            continue
          }
          await revisarEquiv(msjRemitoEquivalente(d.np.numero, plantaNp, r.of_numero), "Remito a mano: la NP es del mismo hormigón de la otra planta")
          continue
        }
        // El número es una entrada aparte: el que ya se eligió (y se guardó) o el más alto del talonario + 1
        let numero = r.remito_numero ? r.remito_numero.replace(/^RM2?\s+/i, "") : null
        if (!numero) {
          const el = await dep.robot.elegirNumeroRemito(nav, r.comprobante, { hoy: hoyAR(), alPaso })
          if (el.estado !== "ok" || !el.numero) {
            await terminar(el, "remito")
            continue
          }
          numero = el.numero
          await alPaso("numero_elegido", { numero })
        }
        // Si falla, la OF queda hecha y el remito se reintenta solo (no se repite la OF)
        const obs = observacionesRemito(r.marca, { patentes: r.patentes || "", remitos_papel: r.remitos_papel || "" }, d.obra)
        const fibraRm = await fibraParaRemito(sb, r, await plantasDeFibra())
        const rm = await dep.robot.generarRemito(nav, {
          marca: r.marca, npCodigo: d.np.zomatik_codigo, comprobante: r.comprobante, deposito, fecha: String(r.fecha), m3: Number(r.m3),
          // Patente vacía, como hoy (29/10): las patentes van en observaciones
          articuloCodigo: d.articuloCodigo, articuloNombre: d.articuloNombre, patente: null, observaciones: obs.observaciones, observacionesimp: obs.observacionesimp,
          numero, entrega: d.entrega, buscarAntes: cortadoRemito,
          // Con el ajuste de la NP hecho: el pendiente que tiene que traer Zomatik (si no, "revisar" sin grabar)
          pendienteEsperado: gate.espera ? null : gate.pendienteEsperado,
          // Justo antes de grabar se vuelven a leer los comprobantes de la NP: cualquier remito que no sea uno de estos frena
          nuestros: await remitosNuestros(sb, r.np_id!, r.id),
          // La fibra va solo si la NP tiene fibra: a una NP sin fibra no se le remite (el aviso va abajo, una vez por NP)
          fibra: fibraRm && fibraRm.npKg ? fibraRm : null,
        }, { hoy: hoyAR(), alPaso })
        // Red de seguridad (20/11, NP 0001-00001201): "Continuar" no trajo los pendientes y la NP figuraba autorizada (no
        // se miró en este intento). Zomatik la vuelve a "por autorizar" cuando se le cambia la cantidad: la NP pasa a
        // sin_autorizar y la fila queda pendiente; la pasada siguiente la autoriza y sigue. Una sola vez por fila: si ya
        // se probó (o se acaba de controlar la autorización), queda "error" como siempre, con su mail
        if (sinPendientesDeNp(rm)) {
          if (d.np.paso === PASO_AUTORIZADA && !yaReautorizada) {
            const m = msjReautorizarNp(d.np.numero)
            const { error: en } = await deLasHermanas(sb.from("zomatik_np").update({ paso: PASO_SIN_AUTORIZAR, mensaje: "NP sin autorizar en Zomatik (no vinieron sus pendientes al remitir). Se reintenta.", updated_at: new Date().toISOString() } as never), d.np).eq("estado", "ok").eq("paso", PASO_AUTORIZADA)
            if (en) {
              // No se pudo marcar la NP: la fila NO queda en reautorizar_np (la vuelta siguiente daría "error" sin haber
              // autorizado nada). Queda pendiente en el paso del remito y el próximo intento prueba la red otra vez
              await terminar({ estado: "pendiente", mensaje: `No se pudo marcar la ${d.np.numero || "NP"} para volver a autorizarla (${(en as { message?: string }).message || "falló la base"}). Se reintenta.`, paso: rm.paso, reintentar: true, ...(rm.recorte ? { recorte: rm.recorte } : {}) }, "remito")
              continue
            }
            if (!(await guardarSi(sb, r.id, { estado: "pendiente", remito_estado: "pendiente", en_curso_desde: null, mensaje: m, paso: PASO_REAUTORIZAR_NP, proximo_intento: despuesDe(10) }))) throw new Cambio("El remito cambió mientras se generaba")
            await actividadNp(sb, { usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": "El remito no trajo los pendientes de la NP: se autoriza de nuevo", Mensaje: m, NP: d.np.numero, Marca: r.marca, ...(rm.recorte ? { "Respuesta de Zomatik (recorte)": rm.recorte } : {}) } })
            hechas.push({ id: r.id, estado: "pendiente", mensaje: m })
            continue
          }
          await terminar({ ...rm, mensaje: `${rm.mensaje} ${MSJ_YA_REAUTORIZADA}` }, "remito")
          continue
        }
        if (rm.aMano?.length) {
          await cerrarAMano(rm.aMano)
          continue
        }
        if (rm.estado !== "ok") {
          await terminar(rm, "remito")
          continue
        }
        await guardarSi(sb, r.id, { estado: "ok", remito_estado: "ok", remito_numero: rm.numero, remito_codigo: rm.codigo, en_curso_desde: null, mensaje: null, paso: "ok", ok_at: new Date().toISOString(), proximo_intento: null })
        await actividadNp(sb, { usuario: o.usuario, action: "crear", pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, referencia: ref, detalle: { "Qué pasó": `Remito en Zomatik: ${rm.numero}`, "m³": r.m3, Camiones: r.patentes, ...(rm.fibraKg ? { Fibra: `${String(rm.fibraKg).replace(".", ",")} kg` } : {}) } })
        // La fibra del remito (spec 2026-11-25, 3.6): lo que llevó (para no bajar la NP de eso) y, si algo no entró o la NP
        // no tiene fibra, un aviso UNA sola vez por NP (Actividad y mail). El remito ya salió igual
        if (rm.fibraKg !== undefined && rm.fibraKg !== null) {
          const { error: ef } = await sb.from("zomatik_remitos").update({ fibra_kg: rm.fibraKg } as never).eq("id", r.id)
          if (ef) console.error("[zomatik-z1] fibra del remito", r.id, ef.message)
        }
        const avisoFibra = fibraRm && fibraRm.kg > 0 && !fibraRm.npKg
          ? `La ${d.np.numero || "NP"} no tiene la fibra y se cargaron ${String(fibraRm.kg).replace(".", ",")} kg en ${rm.numero || "el remito"}: está mal. Agregá ${fibraRm.nombre} a la NP (y al remito) a mano en Zomatik.`
          : rm.fibraAviso || null
        if (avisoFibra)
          await avisarFibraNp(sb, avisarError, { npId: d.np.id, numero: d.np.numero, marca: r.marca, usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, titulo: fibraRm && !fibraRm.npKg ? "La NP no tiene la fibra" : "Remito sin toda la fibra", mensaje: avisoFibra, lineas: [`${ref} · ${r.m3} m³ · ${r.fecha}${r.patentes ? ` · ${r.patentes}` : ""}`] })
        hechas.push({ id: r.id, estado: "ok", mensaje: rm.numero ?? null })
      } catch (e) {
        if (e instanceof Cambio) {
          hechas.push({ id: r.id, estado: "cambió", mensaje: e.message })
          continue
        }
        // Lo que no es de Zomatik no se tapa: "Error interno: …" en la fila y en Actividad (una vez), el stack en console.error
        const interno = errorInterno(e)
        const m = interno ?? mensajeZomatik(e)
        const volvio = await guardarSi(sb, r.id, { estado: "pendiente", en_curso_desde: null, mensaje: m, proximo_intento: despuesDe(10) })
        hechas.push({ id: r.id, estado: "pendiente", mensaje: m })
        if (volvio) {
          const parte = r.of_estado === "ok" ? `el remito (la ${r.of_numero || "OF"} ya está hecha)` : "la OF"
          if (esFallaDeAcceso(e)) {
            // No se puede entrar a Zomatik: un solo aviso para todo el robot, no uno por remito
            await avisarFallaAcceso(sb, avisarError, { que: `${parte} (${ref})`, mensaje: m, codigo: tipoDeFalla(e) })
          } else {
            // Un aviso por episodio (tipo de falla + paso). Va en Actividad; el interno, con su "Qué pasó" de siempre
            await avisarCaidaFila(sb, avisarError, {
              usuario: o.usuario, pedidoId: r.scheduled_dispatch_id, plantId: r.plant_id, ref, marca: r.marca,
              firma: `${tipoDeFalla(e)}|${ultimoPaso || "inicio"}`, mensaje: m, paso: ultimoPaso, quePaso: interno ? "OF o remito: error interno" : "OF o remito: el robot se cayó",
              titulo: `El robot de Zomatik se cayó con ${r.of_estado === "ok" ? "el remito" : "la OF"} · ${ref}`,
              lineas: [
                `${ref} · ${r.m3} m³ · ${r.fecha}${r.patentes ? ` · ${r.patentes}` : ""}`,
                `Qué se estaba haciendo: ${parte}${ultimoPaso ? ` · paso ${ultimoPaso}` : ""}`,
                `Mensaje: ${m || "(sin mensaje)"}`,
                `Marca: ${r.marca}`,
                "Queda pendiente: se reintenta en la próxima pasada (cada 10 minutos). Mientras se caiga igual, no llega otro mail.",
              ],
            })
          }
          await pendienteLargo(m)
        }
        if (esFallaDeAcceso(e) || /sesi[oó]n|entrar a Zomatik|login|ZOMATIK_USER/i.test(m)) {
          sinAcceso = true
          break
        }
      }
    }
    // Regularizar (spec 3.4): las OF viejas marcadas 'pendiente', de a una, con el tiempo que quede y este mismo turno.
    // Una FIN con un solo remito interno (el del hormigón) → falta la materia prima. De la fila no se toca nada más.
    for (const r of sinAcceso ? [] : await leerAtrasadas()) {
      if (!quedaTiempo(o.inicio, Date.now())) break
      const llave = llaveZ1(cfg[r.plant_id])
      const deposito = cfg[r.plant_id]?.deposito
      if (!llave || !deposito) continue
      const ref = r.tipo === "suelto" ? `Despacho ${r.remitos_papel || r.marca.slice(-19)}` : `Pedido ${(r.scheduled_dispatch_id || "").slice(0, 8)}`
      try {
        if (!nav) {
          nav = await dep.navegador(llave)
          await avisarZomatikVolvio(sb, avisarError)
        }
        await pasoMp(r, nav, { deposito, ref, articulo: async () => (await datos(sb, r)).articuloNombre, enFlujo: false })
      } catch (e) {
        // Red, sesión o base: la fila queda como estaba ('pendiente' de materia prima) y la toma la próxima pasada
        const m = errorInterno(e) ?? mensajeZomatik(e)
        console.error("[zomatik-z1] materia prima (regularizar)", r.id, m)
        hechas.push({ id: r.id, estado: "pendiente", mensaje: m })
        if (esFallaDeAcceso(e) || /sesi[oó]n|entrar a Zomatik|login|ZOMATIK_USER/i.test(m)) break
      }
    }
  } finally {
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien })
  }
  return { hechas }
}

// ---------------------------------------------------------------------------
// Pasada de la noche y estado para las pantallas
// ---------------------------------------------------------------------------

/**
 * Remite lo que quedó sin remitir (16.3) de los ÚLTIMOS 3 DÍAS (I3): pedidos finalizados o no y despachos sin pedido,
 * de las plantas con la llave prendida. Después, el control de despachos anulados o editados.
 */
export async function pasadaZ1(usuario: string, o: { dia?: string; sb?: SB; avisar?: DependenciasZ1["avisar"] } = {}): Promise<{ pedidos: number; creados: number; avisos: number }> {
  const sb = o.sb ?? sbServicio()
  const dias = ultimosDias(o.dia ?? hoyAR(), 3)
  const cfg = await configZ1(sb)
  const plantas = Object.values(cfg).filter((c) => llaveZ1(c)).map((c) => c.plant_id)
  if (!plantas.length) return { pedidos: 0, creados: 0, avisos: 0 }
  let creados = 0
  // Los pedidos con despachos de esos días; cada uno se prepara UNA vez, por el día real de cada despacho
  const desde = inicioDia([...dias].sort()[0])
  const { data } = await sb.from("dispatches").select("id, scheduled_dispatch_id").in("plant_id", plantas).gte("dispatch_date", desde).not("scheduled_dispatch_id", "is", null).limit(2000)
  const ids = [...new Set(((data as { scheduled_dispatch_id: string }[]) || []).map((d) => d.scheduled_dispatch_id))]
  const pedidos = ids.length
  for (const id of ids) {
    try {
      const r = await prepararRemitos(id, null, usuario, sb)
      if (r.activo) creados += r.creados
      // El ajuste de la NP de los pedidos completos (solo con su llave; si no aplica, no hace nada)
      if (r.activo && Object.values(cfg).some((c) => llaveAjuste(c))) await prepararAjustesSeguro(id, usuario, sb)
    } catch (e) {
      console.error("[zomatik-z1] preparar", id, (e as Error)?.message)
    }
  }
  try {
    creados += await prepararOfSueltas(dias, usuario, sb)
  } catch (e) {
    console.error("[zomatik-z1] OF sueltas", (e as Error)?.message)
  }
  let avisos = 0
  try {
    avisos = await controlarCambiosZ1(usuario, { dias, sb, avisar: o.avisar })
  } catch (e) {
    console.error("[zomatik-z1] control de cambios", (e as Error)?.message)
  }
  return { pedidos, creados, avisos }
}

type EstadoRemito = {
  id: string; estado: string; remito_estado: string; of_numero: string | null; remito_numero: string | null; mensaje: string | null; fecha: string; paso: string | null
  /** Materia prima de la OF (null sin la migración o en filas viejas); el motivo, solo si quedó 'revisar' */
  of_mp_estado: string | null; of_mp_mensaje: string | null
  /** m³ del remito (15/12: el menú del pedido sabe si queda algo sin remitir) */
  m3: number | null
}

export async function estadoRemitos(ids: string[], sb: SB = sbServicio()): Promise<Record<string, EstadoRemito[]>> {
  if (!ids.length) return {}
  const base = "id, scheduled_dispatch_id, estado, remito_estado, of_numero, remito_numero, mensaje, fecha, paso, m3"
  const leer = (columnas: string) => sb.from("zomatik_remitos").select(columnas).in("scheduled_dispatch_id", ids).neq("estado", "anulado")
  let { data, error } = await leer(`${base}, of_mp_estado, of_mp_mensaje`)
  // Sin la migración de la materia prima (42703): lo de siempre
  if (error && (error as { code?: string }).code === "42703") ({ data, error } = await leer(base))
  if (error) return {}
  const out: Record<string, EstadoRemito[]> = {}
  for (const r of (data as any[]) || [])
    (out[r.scheduled_dispatch_id] ||= []).push({
      id: r.id, estado: r.estado, remito_estado: r.remito_estado, of_numero: r.of_numero, remito_numero: r.remito_numero, mensaje: r.mensaje, fecha: r.fecha, paso: r.paso ?? null, m3: r.m3 === null || r.m3 === undefined ? null : Number(r.m3),
      of_mp_estado: r.of_mp_estado ?? null, of_mp_mensaje: r.of_mp_estado === "revisar" ? (r.of_mp_mensaje ?? null) : null,
    })
  return out
}

export { diaAR }
