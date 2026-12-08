/**
 * Saldo del cliente en Zomatik (docs/specs/2026-12-04-saldo-cliente.md, 3.2). SOLO servidor.
 *
 *   leerPendDet      con un navegador de SOLO LECTURA: sucursal REBUCRET y el POST exacto de PEND ENT DET para un cliente
 *                    (`cuerpoPendDet`, controlado por la lista cerrada). Devuelve las NP del reporte (`parsearPendDet`).
 *                    Lo usan «Ver todo el saldo del cliente» y, en la fase 1b, «Traer NP» de una NP con remitos de antes.
 *   saldoDelCliente  cliente vinculado → alguna planta con la llave → turno del robot (15 s, latido, se suelta siempre) →
 *                    el reporte → cruce con `zomatik_np` (lo libre de las que ya están) → `clasificarSaldo`. No escribe en
 *                    la base, salvo Actividad si el reporte no se entiende (paso y largo; nunca el HTML).
 *   hayPrevios       ¿está la migración de la fase 1b (`zomatik_np.remitos_previos`)?
 */
import { sbServicio } from "@/lib/auth/servidor"
import { navegadorLectura, sucursalDePagina } from "@/lib/zomatik/cliente"
import type { NavegadorNp } from "@/lib/zomatik/np-robot"
import { SUCURSAL_REBUCRET, bytesLatin1, esSerieRebucret } from "@/lib/zomatik/np"
import { actividadNp, esFallaDeAcceso, hayPasarVieja, llaveDe, plantasNp, reservasViejas, saldosDe, type FilaNpDB } from "@/lib/zomatik/np-servidor"
import { REPORTE_PEND_DET_BUSCAR } from "@/lib/zomatik/web"
import { MSJ_SALDO, clasificarSaldo, esSucursalRebucret, faltaPrevios, cuerpoPendDet, parsearPendDet, type FormulaEquiv, type NpPendDet, type NpSaldoCliente } from "@/lib/zomatik/saldo-cliente"

type SB = ReturnType<typeof sbServicio>

const formato = (m: string, largo = 0) => Object.assign(new Error(`PEND ENT DET: ${m}`), { codigo: "formato", paso: "pend_det", largo })

/**
 * PEND ENT DET de un cliente (solo lectura). Elige la sucursal REBUCRET, hace el POST exacto (`bus_sucursal=18`) y, si la
 * página muestra la sucursal, exige que sea la 18. Las NP de otra serie o con otra «Sucursal:» en el encabezado se descartan.
 */
export async function leerPendDet(nav: NavegadorNp, o: { idcliente: number; cliente: string }): Promise<NpPendDet[]> {
  if (!(await nav.sucursal(SUCURSAL_REBUCRET))) throw Object.assign(new Error("La sesión de Zomatik se cerró"), { codigo: "sesion_caida" })
  const r = await nav.post(REPORTE_PEND_DET_BUSCAR, bytesLatin1(cuerpoPendDet(o)), "application/x-www-form-urlencoded")
  if (r.status !== 200) throw formato(`respondió ${r.status}`, r.html?.length ?? 0)
  const suc = sucursalDePagina(r.html)
  if (suc !== null && suc !== SUCURSAL_REBUCRET) throw formato(`la página vino de otra sucursal (${suc})`, r.html.length)
  // Solo las NP de la sucursal REBUCRET (el encabezado dice «Sucursal: …»; la 20 «REBUCRET-Planta Canning» es otra) y de su serie
  return parsearPendDet(r.html).nps.filter((x) => esSerieRebucret(x.numero) && esSucursalRebucret(x.sucursal))
}


/** ¿Está la migración de la fase 1b? Sin ella, las NP con remitos de antes no se usan (con aviso). */
export async function hayPrevios(sb: SB): Promise<boolean> {
  const { error } = await sb.from("zomatik_np").select("id, remitos_previos, m3_entregado_previo").limit(1)
  if (!error) return true
  if (faltaPrevios(error)) return false
  throw error
}

export type ResultadoSaldoCliente =
  | { ok: true; cliente: string; leido: string; nps: NpSaldoCliente[]; conPrevios: boolean }
  | { ok: false; motivo: "datos" | "cliente_sin_vinculo" | "apagada" | "ocupado" | "zomatik" | "no_se_entiende"; error: string }

export type DependenciasSaldo = {
  navegadorLectura: () => Promise<NavegadorNp>
  leer?: typeof leerPendDet
  ahora?: () => number
  esperar?: (ms: number) => Promise<void>
}
/** Cada request del reporte corta a los 20 s (el reporte puede tardar más que un listado). */
const TIMEOUT_REQUEST_MS = 20_000
export const DEPENDENCIAS_SALDO: DependenciasSaldo = { navegadorLectura: () => navegadorLectura({ timeoutMs: TIMEOUT_REQUEST_MS }) }

const ESPERA_TURNO_MS = 15_000
const ENTRE_INTENTOS_MS = 3_000
const RENOVAR_MS = 10_000
/** Tope de la lectura entera (la función tiene 60 s). */
const TOPE_LECTURA_MS = 40_000

const no = (motivo: Extract<ResultadoSaldoCliente, { ok: false }>["motivo"], error: string): ResultadoSaldoCliente => ({ ok: false, motivo, error })

/**
 * El saldo del cliente en Zomatik para el pedido (sin montos). `formulaId` / `plantId` / `remito`: los del pedido (sin
 * fórmula, solo se muestra). `pedidoId` (al editar): sus propias reservas no cuentan como «de un pedido viejo» (08/12).
 */
export async function saldoDelCliente(o: {
  clientId: string; plantId?: string | null; formulaId?: string | null; remito?: "R" | "X" | null; usuario: string; sb?: SB; dep?: DependenciasSaldo; pedidoId?: string | null
}): Promise<ResultadoSaldoCliente> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_SALDO
  const ahora = dep.ahora ?? Date.now
  const esperar = dep.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const leer = dep.leer ?? leerPendDet

  const { data: cli, error: ec } = await sb.from("clients").select("id, name, zomatik_codigo").eq("id", o.clientId).maybeSingle()
  if (ec) throw ec
  const cliente = cli as { id: string; name: string; zomatik_codigo: number | null } | null
  if (!cliente) return no("datos", "El cliente no existe.")
  if (!cliente.zomatik_codigo) return no("cliente_sin_vinculo", "El cliente no está vinculado con Zomatik.")
  const plantas = await plantasNp(sb)
  if (!Object.values(plantas).some((p) => llaveDe(p))) return no("apagada", "NP: se carga a mano en Zomatik.")
  let plantId = o.plantId ?? null
  if (o.formulaId) {
    const { data: f, error: ef } = await sb.from("formulas").select("id, plant_id").eq("id", o.formulaId).maybeSingle()
    if (ef) throw ef
    const pf = (f as { plant_id: string | null } | null)?.plant_id ?? null
    if (!f || !pf || (plantId && plantId !== pf)) return no("datos", "La fórmula no es de esa planta.")
    plantId = pf
  }
  const { data: zc } = await sb.from("zomatik_clientes").select("razon_social").eq("codigo", cliente.zomatik_codigo).maybeSingle()
  const razon = (zc as { razon_social?: string | null } | null)?.razon_social || cliente.name

  // El turno del robot (una sola sesión en Zomatik a la vez)
  const t0 = ahora()
  const quien = `saldo·${o.usuario}·${t0.toString(36)}`
  const tomar = () => sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  let { data: turno, error: eT } = await tomar()
  if (eT) throw eT
  while (turno !== true && ahora() - t0 < ESPERA_TURNO_MS) {
    await esperar(ENTRE_INTENTOS_MS)
    ;({ data: turno, error: eT } = await tomar())
    if (eT) throw eT
  }
  if (turno !== true) return no("ocupado", "Zomatik está ocupado con otra tarea. Probá en un minuto.")
  const latido = setInterval(() => {
    tomar().then(() => {}, () => {})
  }, RENOVAR_MS)
  ;(latido as { unref?: () => void }).unref?.()
  let nps: NpPendDet[]
  try {
    nps = await conTope((async () => leer(await dep.navegadorLectura(), { idcliente: Number(cliente.zomatik_codigo), cliente: razon }))(), TOPE_LECTURA_MS)
  } catch (e) {
    const x = (e ?? {}) as { codigo?: unknown; paso?: unknown; largo?: unknown; message?: string; name?: string }
    if (esFallaDeAcceso(e) || x.name === "AbortError") return no("zomatik", "Zomatik no responde ahora. Probá en unos minutos.")
    if (x.codigo === "formato") {
      await actividadNp(sb, {
        usuario: o.usuario, pedidoId: null, plantId, referencia: `Saldo de ${cliente.name}`,
        detalle: { "Qué pasó": "Saldo del cliente en Zomatik: no se entendió el reporte", Paso: typeof x.paso === "string" ? x.paso : "?", Mensaje: x.message || "", ...(typeof x.largo === "number" ? { "Largo de la respuesta": x.largo } : {}) },
      })
      return no("no_se_entiende", MSJ_SALDO.no_se_entiende)
    }
    throw e
  } finally {
    clearInterval(latido)
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien }).then(() => {}, () => {})
  }

  // El cruce con lo que ya está en el sistema y la clasificación
  const leido = new Date(ahora()).toISOString()
  const conPrevios = await hayPrevios(sb)
  if (!nps.length) return { ok: true, cliente: cliente.name, leido, nps: [], conPrevios }
  const { data: fs, error: ef } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").not("zomatik_articulo_codigo", "is", null)
  if (ef) throw ef
  const codigos = [...new Set(nps.flatMap((n) => n.renglones.map((r) => Number(r.codigo))).filter((n) => n > 0))]
  const { data: arts, error: ea } = codigos.length ? await sb.from("zomatik_articulos").select("codigo, linea").in("codigo", codigos) : { data: [], error: null }
  if (ea) throw ea
  const servicios = new Set(((arts as { codigo: number; linea: string | null }[] | null) || []).filter((a) => /servic/i.test(String(a.linea ?? ""))).map((a) => String(a.codigo)))
  const { data: ya, error: ey } = await sb.from("zomatik_np").select("id, numero, formula_id, plant_id, estado, m3, saldo_decision").in("numero", nps.map((n) => n.numero))
  if (ey) throw ey
  const filas = ((ya as unknown as Pick<FilaNpDB, "id" | "numero" | "formula_id" | "plant_id" | "estado" | "m3" | "saldo_decision">[] | null) || [])
  const saldos = await saldosDe(sb, filas.filter((x) => x.estado === "ok").map((x) => ({ id: x.id, m3: Number(x.m3) })))
  // NP reservada por un pedido viejo que no se despachó (08/12): lo reservado y si está la función para pasarla
  const viejas = await reservasViejas(sb, filas.filter((x) => x.estado === "ok").map((x) => x.id), o.pedidoId ?? null)
  const pasarVieja = viejas.size ? await hayPasarVieja(sb) : false
  const clasificadas = clasificarSaldo({
    nps,
    formulas: (fs as FormulaEquiv[] | null) || [],
    plantas: Object.fromEntries(Object.values(plantas).map((p) => [p.id, p.name])),
    servicios,
    pedido: { plantId, formulaId: o.formulaId ?? null, remito: o.remito ?? null },
    enSistema: filas.map((x) => ({ numero: x.numero || "", np_id: x.id, libre: saldos.get(x.id)?.libre ?? 0, formula_id: x.formula_id ?? null, plant_id: x.plant_id ?? null, estado: x.estado, saldo_decision: x.saldo_decision ?? null, reservada: viejas.get(x.id) ?? null, pasarVieja })),
    conPrevios,
  })
  return { ok: true, cliente: cliente.name, leido, nps: clasificadas, conPrevios }
}

/** Tope duro: si la lectura no terminó a tiempo, "sin respuesta" (lo que llegue después se descarta). */
async function conTope<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  const corte = new Promise<never>((_, rechazar) => {
    t = setTimeout(() => rechazar(Object.assign(new Error("Zomatik tardó demasiado"), { codigo: "sin_respuesta" })), ms)
  })
  p.catch(() => {})
  try {
    return await Promise.race([p, corte])
  } finally {
    if (t) clearTimeout(t)
  }
}
