/**
 * Zomatik · Traer NP de Zomatik (docs/specs/2026-11-17-traer-np-de-zomatik.md, sección 6). SOLO servidor.
 *
 * Quien programa escribe el número de una NP que ya está en Zomatik (cargada a mano, por ejemplo para facturarla antes)
 * y el sistema la registra en `zomatik_np` como una fila más, sin pedido: desde ahí se usa como "NP con saldo"
 * (`sincronizar` → `validarSaldo` → `zomatik_np_reservar`), se remite y se ajusta como cualquier otra.
 *
 *   1. El número (sin red): `numeroNpTipeado` y la serie de REBUCRET.
 *   2. La planta y su llave (apagada: "NP: se carga a mano"). Traer NP primero (docs/specs/2026-12-02-traer-np-primero.md):
 *      la planta se manda solo si ya hay fórmula. Sin planta, sale de la fórmula (si vino) o queda sin decidir hasta leer
 *      la NP: la de la fila del sistema (paso 4) o la del depósito de la NP (`zomatik_np_config.deposito`, paso 6).
 *   3. El cliente y la fórmula del pedido, si vinieron (vinculados con Zomatik; la fórmula, de la planta).
 *   4. ¿Ya está en el sistema? Se usa esa, sin leer Zomatik.
 *   5. El turno del robot (una sola sesión en Zomatik a la vez): hasta 15 s; si no, "ocupado".
 *   6. Leer en Zomatik, SOLO LECTURA: el listado por número y la NP abierta (`rutaLecturaNp`, atado a esa NP). Con el
 *      código leído se vuelve a mirar la base: si la NP ya está (una del sistema, por su código o su número), se usa esa.
 *   7. Los controles (`evaluarNpTraida`). En el alta, el cliente y la fórmula salen de la NP.
 *   8. Registrar: un insert en `zomatik_np` (marca "Traida de Zomatik - NP …", estado ok, paso autorizada).
 *
 * NP con varios hormigones (03/12, docs/specs/2026-12-03-np-varios-articulos.md): una fila por hormigón ("hermanas":
 * mismo número y código, la marca con el código del artículo). Al traer se registran todas las que pasan los controles
 * (no solo la elegida). Si la NP ya está en el sistema con otros hormigones (traída antes) y se busca con una fórmula de
 * otro, se lee Zomatik y se agrega esa hermana (los remitos que hizo el sistema contra las otras no cuentan). Sin
 * fórmula y con varias hermanas con saldo, se elige desde las filas (sin leer Zomatik).
 *
 * Sin montos en ningún lado: ni en la respuesta, ni en la base, ni en Actividad (tampoco recortes del HTML). El robot no
 * escribe nada en Zomatik.
 *
 * Tiempo: todo dentro de ~50 s (la función de Vercel tiene 60): cada request a Zomatik corta a los 12 s, no se empieza uno
 * si quedan menos de 15 s y la lectura entera tiene un tope. Así el turno siempre se suelta.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { navegadorLectura, navegadorLecturaNp } from "@/lib/zomatik/cliente"
import { buscarNpPorNumero, leerNpParaTraer, type FilaTraer, type NavegadorNp } from "@/lib/zomatik/np-robot"
import {
  COLUMNAS_NP, PASO_AUTORIZADA, actividadNp, esFallaDeAcceso, llaveDe, npUsable, npUsableParaPedido, npsConSaldo, plantasNp, saldosDe, type FilaNpDB, type NpSaldo, type PlantaNpDB,
} from "@/lib/zomatik/np-servidor"
import {
  MSJ_TRAER, SUCURSAL_REBUCRET, comprobanteDeNumero, esSerieRebucret, evaluarNpTraida, marcaTraida, numeroCompleto, numeroNpTipeado,
  candidatasDeNp, msjElegirFormula, msjOtroDepositoPlanta, plantaDelDepositoNp, type CandidataFormula, type EvaluacionTraida, type MotivoTraer, type NpLeidaTraer, type PedidoTraer,
  agruparPorArticulo, esNpTraida, hermanaDelArticulo, msjRenglonDobleHermana, msjConRemitosHermana, msjRenglonSinFormula, msjVariosHormigones, textoHormigones,
} from "@/lib/zomatik/np"
import { MSJ_NP_AJUSTANDOSE } from "@/lib/zomatik/ajuste"
import { avisoNpDeAridos } from "@/lib/zomatik/np-aridos-aviso"
import { claveRemito } from "@/lib/zomatik/z1"
import { serviciosConocidos } from "@/lib/zomatik/z1-servidor"
import { hayPrevios, leerPendDet } from "@/lib/zomatik/saldo-cliente-servidor"
import { equivalentesDe, formulasEquivalentes, type FormulaEquiv } from "@/lib/zomatik/saldo-cliente"
import { numeroNormalizado } from "@/lib/zomatik/np"

type SB = ReturnType<typeof sbServicio>

/** Lo que `traerNp` necesita de afuera (en las pruebas se reemplaza). */
export type DependenciasTraer = {
  navegadorLectura: () => Promise<NavegadorNp>
  navegadorLecturaNp: (codigoNp: number) => Promise<NavegadorNp>
  robot: { buscarNpPorNumero: typeof buscarNpPorNumero; leerNpParaTraer: typeof leerNpParaTraer }
  /** Fase 1b (04/12): PEND ENT DET del cliente, para traer una NP con remitos de antes. Sin esto, "con_remitos" como antes. */
  leerPendDet?: typeof leerPendDet
  /** Reloj y espera del turno (simulados en las pruebas). */
  ahora?: () => number
  esperar?: (ms: number) => Promise<void>
}

/** Tiempo total de "Buscar" (la función tiene 60 s), lo mínimo que tiene que quedar para empezar un request y el corte de
 *  cada request a Zomatik en este flujo. */
export const PRESUPUESTO_TRAER_MS = 50_000
export const MARGEN_REQUEST_MS = 15_000
export const TIMEOUT_REQUEST_TRAER_MS = 12_000

export const DEPENDENCIAS_TRAER: DependenciasTraer = {
  navegadorLectura: () => navegadorLectura({ timeoutMs: TIMEOUT_REQUEST_TRAER_MS }),
  navegadorLecturaNp: (codigo) => navegadorLecturaNp(codigo, { timeoutMs: TIMEOUT_REQUEST_TRAER_MS }),
  robot: { buscarNpPorNumero, leerNpParaTraer },
  leerPendDet,
}

/** Sin tiempo para seguir leyendo Zomatik: cuenta como "Zomatik no responde" (no se registra nada). */
const sinTiempo = () => Object.assign(new Error("Zomatik tardó demasiado: no queda tiempo para seguir leyendo"), { codigo: "sin_respuesta" })

/** El navegador, pero sin empezar un request si quedan menos de 15 s del presupuesto. */
function conPresupuesto(nav: NavegadorNp, quedan: () => number): NavegadorNp {
  const antes = () => {
    if (quedan() < MARGEN_REQUEST_MS) throw sinTiempo()
  }
  return {
    get: async (ruta, op) => (antes(), nav.get(ruta, op)),
    post: async (ruta, cuerpo, tipo) => (antes(), nav.post(ruta, cuerpo, tipo)),
    sucursal: async (id) => (antes(), nav.sucursal(id)),
  }
}

/** Tope duro: si la lectura no terminó a tiempo, se sigue sin ella (lo que llegue después se descarta). */
export async function conLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  const corte = new Promise<never>((_, rechazar) => {
    t = setTimeout(() => rechazar(sinTiempo()), Math.max(0, ms))
  })
  p.catch(() => {})
  try {
    return await Promise.race([p, corte])
  } finally {
    if (t) clearTimeout(t)
  }
}

export type ResultadoTraer =
  | { ok: true; yaEstaba: boolean; np: NpSaldo; remito: "R" | "X"; avisos: string[] }
  /** `datos`: lo que mandó la pantalla no sirve (400). `elegirFormula`: más de una fórmula de la planta con un renglón en
   *  la NP (alta, `elegir_formula`), o la fórmula elegida no está en la NP pero otras de la planta sí (`otro_articulo`).
   *  Cada una con el artículo y los m³ de su renglón. */
  | { ok: false; motivo: MotivoTraer | "datos"; error: string; elegirFormula?: CandidataFormula[] }

/** Cuánto se espera el turno del robot antes de decir "ocupado" (el botón espera la respuesta). */
const ESPERA_TURNO_MS = 15_000
const ENTRE_INTENTOS_MS = 3_000
const RENOVAR_MS = 10_000

type ClienteDB = { id: string; name: string; zomatik_codigo: number | null }
type FormulaDB = { id: string; code: string; plant_id: string | null; zomatik_articulo_codigo: number | null; zomatik_articulo_nombre: string | null }

const no = (motivo: MotivoTraer | "datos", error: string, extra: { elegirFormula?: CandidataFormula[] } = {}): ResultadoTraer => ({ ok: false, motivo, error, ...extra })

/** La planta del pedido como la usa la lectura: id, nombre y depósito de Zomatik. */
type PlantaTraer = { id: string; name: string; deposito: number | null }
const plantaTraer = (p: PlantaNpDB): PlantaTraer => ({ id: p.id, name: p.name, deposito: p.zomatik_deposito ?? null })

export async function traerNp(o: {
  numero: string
  /** Solo si ya hay fórmula (la fórmula es de una planta). Sin planta: la de la fórmula o la del depósito de la NP. */
  plantId?: string | null
  clientId?: string | null
  formulaId?: string | null
  remito?: "R" | "X" | null
  usuario: string
  sb?: SB
  dep?: DependenciasTraer
}): Promise<ResultadoTraer> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_TRAER
  const ahora = dep.ahora ?? Date.now
  const esperar = dep.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const limite = ahora() + PRESUPUESTO_TRAER_MS

  // 1. El número (sin red)
  const t = numeroNpTipeado(o.numero)
  if (!t) return no("formato", MSJ_TRAER.formato)
  if (!esSerieRebucret(t.numero)) return no("otra_serie", MSJ_TRAER.otra_serie)

  // 2. La planta y su llave. Sin planta: la de la fórmula (si vino); si tampoco, queda sin decidir hasta leer la NP
  const plantas = await plantasNp(sb)
  const leerFormula = async (id: string) => {
    const { data } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo, zomatik_articulo_nombre").eq("id", id).maybeSingle()
    return (data as FormulaDB | null) ?? null
  }
  let formula: FormulaDB | null = null
  let planta: PlantaNpDB | null = null
  if (o.plantId) {
    planta = plantas[o.plantId] ?? null
    if (!planta) return no("datos", "La planta no existe.")
    if (!llaveDe(planta)) return no("apagada", MSJ_TRAER.apagada)
  } else if (o.formulaId) {
    formula = await leerFormula(o.formulaId)
    if (!formula || !formula.plant_id) return no("datos", "La fórmula no existe o no tiene planta.")
    planta = plantas[formula.plant_id] ?? null
    if (!planta) return no("datos", "La planta no existe.")
    if (!llaveDe(planta)) return no("apagada", MSJ_TRAER.apagada)
  } else if (!Object.values(plantas).some((p) => llaveDe(p))) {
    return no("apagada", MSJ_TRAER.apagada)
  }

  // 3. El cliente y la fórmula del pedido (si vinieron)
  let cliente: ClienteDB | null = null
  if (o.clientId) {
    const { data } = await sb.from("clients").select("id, name, zomatik_codigo").eq("id", o.clientId).maybeSingle()
    cliente = (data as ClienteDB | null) ?? null
    if (!cliente) return no("datos", "El cliente no existe.")
    if (!cliente.zomatik_codigo) return no("cliente_sin_vinculo", MSJ_TRAER.cliente_sin_vinculo)
  }
  if (o.formulaId) {
    formula = formula ?? (await leerFormula(o.formulaId))
    if (!formula || !planta || formula.plant_id !== planta.id) return no("datos", "La fórmula no es de esa planta.")
    if (!formula.zomatik_articulo_codigo) return no("formula_sin_vinculo", MSJ_TRAER.formula_sin_vinculo)
  }

  // 4. ¿Ya está en el sistema? (sin Zomatik)
  const numeros = t.comprobante ? [numeroCompleto(t.comprobante, t.numero)] : [numeroCompleto("15", t.numero), numeroCompleto("16", t.numero)]
  const { data: ya, error: eYa } = await sb.from("zomatik_np").select(COLUMNAS_NP).in("numero", numeros)
  if (eYa) throw eYa
  const enSistema = (ya as unknown as FilaNpDB[] | null) || []
  if (new Set(enSistema.map((x) => x.numero)).size > 1) return no("ambigua", MSJ_TRAER.ambigua)
  if (enSistema.length) {
    const fila = enSistema.find((x) => x.estado === "ok") || enSistema[0]
    // Planta sin decidir: la de la fila
    let plantaFila = planta
    if (!plantaFila) {
      plantaFila = fila.plant_id ? plantas[fila.plant_id] ?? null : null
      if (!plantaFila) return no("revisar", MSJ_TRAER.revisar)
      if (!llaveDe(plantaFila)) return no("apagada", MSJ_TRAER.apagada_planta(plantaFila.name))
    }
    // Las hermanas (NP con varios hormigones): la del artículo de la fórmula, o elegir desde las filas. Si la fórmula es
    // de otro hormigón y todas son traídas, se lee Zomatik para agregar esa hermana (3.1.1)
    const r = await desdeElSistema(sb, enSistema, { cliente, formula, planta: plantaFila, remito: o.remito ?? null })
    if (r !== "agregar") return r
    planta = plantaFila
  }

  // Fase 1b: ¿está la migración de las NP con remitos de antes? (sin ella, una NP con remitos no se trae)
  const conPrevios = dep.leerPendDet ? await hayPrevios(sb) : false

  // 5. El turno del robot (el mismo que la lectura nocturna y el robot de las NP)
  const t0 = ahora()
  const quien = `traer·${o.usuario}·${t0.toString(36)}`
  const tomar = () => sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  let { data: turno, error: eT } = await tomar()
  if (eT) throw eT
  while (turno !== true && ahora() - t0 < ESPERA_TURNO_MS) {
    await esperar(ENTRE_INTENTOS_MS)
    ;({ data: turno, error: eT } = await tomar())
    if (eT) throw eT
  }
  if (turno !== true) return no("ocupado", MSJ_TRAER.ocupado)
  const latido = setInterval(() => {
    tomar().then(() => {}, () => {})
  }, RENOVAR_MS)
  ;(latido as { unref?: () => void }).unref?.()
  try {
    return await leerYRegistrar(sb, dep, { usuario: o.usuario, remito: o.remito, t, plantas, planta: planta ? plantaTraer(planta) : null, cliente, formula, conPrevios, quedan: () => limite - ahora() })
  } finally {
    clearInterval(latido)
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien }).then(() => {}, () => {})
  }
}

/** Una falla al leer Zomatik: de entrada, red o sin tiempo → "zomatik"; lo que no se entiende → "no_se_entiende" (en
 *  Actividad, solo el paso y el largo de la respuesta: nunca el HTML, que tiene montos). Lo demás (por ejemplo, una ruta
 *  fuera de la lista cerrada) es nuestro: se tira (500). */
async function fallaZomatik(sb: SB, e: unknown, o: { usuario: string; plantId: string | null; ref: string }): Promise<ResultadoTraer> {
  const x = (e ?? {}) as { codigo?: unknown; paso?: unknown; largo?: unknown; message?: string; name?: string }
  if (esFallaDeAcceso(e) || x.name === "AbortError") return no("zomatik", MSJ_TRAER.zomatik)
  if (x.codigo === "formato") {
    await actividadNp(sb, {
      usuario: o.usuario, pedidoId: null, plantId: o.plantId, referencia: o.ref,
      detalle: { "Qué pasó": "Traer NP de Zomatik: no se entendió la NP", Paso: typeof x.paso === "string" ? x.paso : "?", Mensaje: x.message || "", ...(typeof x.largo === "number" ? { "Largo de la respuesta": x.largo } : {}) },
    })
    return no("no_se_entiende", MSJ_TRAER.no_se_entiende)
  }
  throw e
}

const formatoEn = (paso: string, m: string) => Object.assign(new Error(m), { codigo: "formato", paso })

async function leerYRegistrar(
  sb: SB,
  dep: DependenciasTraer,
  o: {
    usuario: string; remito?: "R" | "X" | null; t: { numero: string; comprobante: "15" | "16" | null }
    /** Todas las plantas con su llave y su depósito (`plantasNp`). */
    plantas: Record<string, PlantaNpDB>
    /** null = sin decidir (sin planta ni fórmula): sale del depósito de la NP, recién leída */
    planta: PlantaTraer | null
    cliente: ClienteDB | null; formula: FormulaDB | null
    /** Está la migración de la fase 1b (NP con remitos de antes). */
    conPrevios?: boolean
    /** ms que quedan del presupuesto */
    quedan: () => number
  },
): Promise<ResultadoTraer> {
  const ref = `NP ${o.t.numero}`
  // 6. Leer en Zomatik (solo lectura), dentro del presupuesto
  const antes = () => {
    if (o.quedan() < MARGEN_REQUEST_MS) throw sinTiempo()
  }
  type Previos = Record<string, { pendiente: number; entregado: number }>
  const leer = async (): Promise<ResultadoTraer | { filaZ: FilaTraer; leida: Omit<NpLeidaTraer, "fila">; previos: Previos | null }> => {
    antes()
    const filas = (await dep.robot.buscarNpPorNumero(conPresupuesto(await dep.navegadorLectura(), o.quedan), o.t)).filas
    if (!filas.length) return no("no_existe", MSJ_TRAER.no_existe)
    if (filas.length > 1) {
      if (new Set(filas.map((f) => comprobanteDeNumero(f.numero))).size > 1) return no("ambigua", MSJ_TRAER.ambigua)
      throw formatoEn("listado", `el listado trae ${filas.length} NP con el número ${o.t.numero}`)
    }
    const filaZ = filas[0]
    antes()
    const leida = await dep.robot.leerNpParaTraer(conPresupuesto(await dep.navegadorLecturaNp(filaZ.codigo), o.quedan), { codigo: filaZ.codigo, numero: filaZ.numero, comprobante: comprobanteDeNumero(filaZ.numero) })
    // Fase 1b (04/12): la NP ya tiene remitos en Zomatik. Con la migración, lo pendiente de cada renglón sale de PEND ENT
    // DET del cliente (una lectura más, en el mismo turno). Si el reporte no se entiende, sigue como siempre (con_remitos)
    let previos: Previos | null = null
    const idcliente = Number(leida.campos.idcliente)
    const comp = comprobanteDeNumero(filaZ.numero)
    if (dep.leerPendDet && o.conPrevios && leida.comprobantes?.remitos.length && idcliente > 0 && comp) {
      antes()
      try {
        const nps = await dep.leerPendDet(conPresupuesto(await dep.navegadorLectura(), o.quedan), { idcliente, cliente: filaZ.cliente || "" })
        const np = nps.find((x) => x.comprobante === comp && numeroNormalizado(x.numero) === numeroNormalizado(filaZ.numero))
        if (np) {
          const veces = new Map<string, number>()
          for (const r of np.renglones) veces.set(r.codigo, (veces.get(r.codigo) || 0) + 1)
          previos = Object.fromEntries(np.renglones.filter((r) => veces.get(r.codigo) === 1).map((r) => [r.codigo, { pendiente: r.pendiente, entregado: r.entregado }]))
        }
      } catch (e) {
        if ((e as { codigo?: unknown } | null)?.codigo !== "formato") throw e
      }
    }
    return { filaZ, leida, previos }
  }
  let filaZ: FilaTraer
  let leida: Omit<NpLeidaTraer, "fila">
  let previos: Previos | null = null
  try {
    const r = await conLimite(leer(), o.quedan() - 2_000)
    if ("ok" in r) return r
    ;({ filaZ, leida, previos } = r)
  } catch (e) {
    return fallaZomatik(sb, e, { usuario: o.usuario, plantId: o.planta?.id ?? null, ref })
  }
  // Recién leída la NP, si la planta está sin decidir: la del depósito de la NP
  const listaPlantas = Object.values(o.plantas)
  let planta: PlantaTraer
  if (o.planta) planta = o.planta
  else {
    const p = plantaDelDepositoNp(listaPlantas, leida.campos.deposito)
    if (!p) return no("deposito_sin_planta", MSJ_TRAER.deposito_sin_planta(leida.campos.depositoNombre || leida.campos.deposito || "sin depósito"))
    if (!llaveDe(p)) return no("apagada", MSJ_TRAER.apagada_planta(p.name))
    planta = plantaTraer(p)
  }
  const comprobante = comprobanteDeNumero(filaZ.numero)
  if (!comprobante) return fallaZomatik(sb, formatoEn("listado", "la fila del listado no dice NP ni NP2"), { usuario: o.usuario, plantId: planta.id, ref })

  // ¿Ya está en el sistema, por su código de Zomatik o por su número? (una NP del sistema, o una traída en el medio)
  const numeroNp = numeroCompleto(comprobante, o.t.numero)
  const [porCodigo, porNumero] = await Promise.all([
    sb.from("zomatik_np").select(COLUMNAS_NP).eq("zomatik_codigo", filaZ.codigo),
    sb.from("zomatik_np").select(COLUMNAS_NP).eq("numero", numeroNp),
  ])
  if (porCodigo.error) throw porCodigo.error
  if (porNumero.error) throw porNumero.error
  const yaEstan = [...new Map([...((porCodigo.data as unknown as FilaNpDB[] | null) || []), ...((porNumero.data as unknown as FilaNpDB[] | null) || [])].map((x) => [x.id, x])).values()]
  // Las hermanas ya registradas (si se agrega una, 3.1.1): sus artículos no se vuelven a insertar y sus remitos son nuestros
  let grupo: FilaNpDB[] = []
  if (yaEstan.length) {
    const r = await desdeElSistema(sb, yaEstan, { cliente: o.cliente, formula: o.formula, planta: { id: planta.id, name: planta.name }, remito: o.remito ?? null, enLectura: true })
    if (r !== "agregar") return r
    grupo = yaEstan.filter((x) => !CERRADAS.includes(x.estado))
  }
  const remitosPropios = yaEstan.length ? await remitosDelGrupo(sb, grupo.map((x) => x.id), filaZ.codigo) : []
  const evaluar = (cliente: ClienteDB | null, articulo: PedidoTraer["articulo"]) => evaluarNpTraida({ fila: filaZ, ...leida, pedido: pedido(cliente, articulo), remitosPropios, previos })

  // 7. Los controles. En el alta (sin cliente o sin fórmula) se controla primero lo que no depende de ellos
  const articuloDe = async (f: FormulaDB) => {
    const { data: a } = await sb.from("zomatik_articulos").select("codigo, nombre").eq("codigo", f.zomatik_articulo_codigo).maybeSingle()
    return { codigo: f.zomatik_articulo_codigo, nombre: (a as { nombre?: string } | null)?.nombre || f.zomatik_articulo_nombre || f.code }
  }
  const pedido = (cliente: ClienteDB | null, articulo: PedidoTraer["articulo"]): PedidoTraer => ({
    clienteCodigo: cliente ? Number(cliente.zomatik_codigo) : null, articulo, depositoPlanta: planta.deposito, nombrePlanta: planta.name, remito: o.remito ?? null,
  })
  // Otro depósito que es de otra planta: se dice cuál es la planta de la NP, o que ahí las NP van a mano si esa planta
  // tiene la llave apagada (el texto de siempre si no es de ninguna)
  // Las fórmulas de la planta con un renglón en la NP leída (con el artículo y los m³ de ese renglón)
  let formulasPlanta: FormulaDB[] | null = null
  const deLaPlanta = async () => {
    if (!formulasPlanta) {
      const { data } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo, zomatik_articulo_nombre").eq("plant_id", planta.id)
      formulasPlanta = (data as FormulaDB[] | null) || []
    }
    return formulasPlanta
  }
  const rechazoDe = (ev: Extract<EvaluacionTraida, { ok: false }>): ResultadoTraer => {
    if (ev.motivo === "otro_deposito") {
      const deLaNp = plantaDelDepositoNp(listaPlantas, leida.campos.deposito)
      const texto = msjOtroDepositoPlanta(deLaNp ? { id: deLaNp.id, name: deLaNp.name, activo: !!llaveDe(deLaNp) } : null, planta)
      if (texto) return no("otro_deposito", texto)
    }
    return no(ev.motivo, ev.error)
  }
  /** Solo las candidatas que pasarían los controles con su artículo (depósito, R/X, remitos, m³, renglón doble): un botón
   *  nunca cambia la fórmula para nada. Si ninguna pasa, el error real de la NP (el de la primera). */
  const quePasan = async (c: CandidataFormula[], cli: ClienteDB | null): Promise<{ pasan: CandidataFormula[]; error: ResultadoTraer | null }> => {
    const todas = await deLaPlanta()
    const pasan: CandidataFormula[] = []
    let error: ResultadoTraer | null = null
    for (const x of c) {
      const f = todas.find((y) => y.id === x.id)
      if (!f) continue
      const e = evaluar(cli, await articuloDe(f))
      if (e.ok) pasan.push(x)
      else error ??= rechazoDe(e)
    }
    return { pasan, error }
  }
  const rechazo = async (ev: Extract<EvaluacionTraida, { ok: false }>, cli: ClienteDB | null): Promise<ResultadoTraer> => {
    // La fórmula elegida no está en la NP: si la NP tiene renglones de otras fórmulas de la planta que sirven, se ofrecen
    // (quien programa elige; nada se registra hasta buscar con la fórmula final). Si hay pero ninguna sirve, el error
    // real de la NP; si no hay, el texto de siempre
    if (ev.motivo === "otro_articulo" && o.formula) {
      const c = candidatasDeNp(await deLaPlanta(), leida.renglones, o.formula.id)
      if (c.length) {
        const { pasan, error } = await quePasan(c, cli)
        if (pasan.length) return no("otro_articulo", MSJ_TRAER.no_tiene_formula(o.formula.code), { elegirFormula: pasan })
        if (error) return error
      }
    }
    return rechazoDe(ev)
  }
  let cliente = o.cliente
  let formula = o.formula
  let articulo = formula ? await articuloDe(formula) : null
  let ev = evaluar(cliente, articulo)
  if (!ev.ok && ev.motivo === "otro_articulo" && o.formula && cliente) {
    // Saldo del cliente (04/12): el renglón es del MISMO hormigón de la otra planta (fórmula equivalente)
    const eq = await porEquivalente(sb, { ...o, cliente, formula: o.formula, filaZ, leida, previos, remitosPropios, grupo, listaPlantas, planta })
    if (eq) return eq
  }
  if (!ev.ok) return rechazo(ev, cliente)
  if (!cliente) {
    const { data } = await sb.from("clients").select("id, name, zomatik_codigo").eq("zomatik_codigo", Number(leida.campos.idcliente) || -1).maybeSingle()
    cliente = (data as ClienteDB | null) ?? null
    if (!cliente) return no("cliente_no_esta", MSJ_TRAER.cliente_no_esta(filaZ.cliente || `código ${leida.campos.idcliente}`))
  }
  if (!formula) {
    const todas = await deLaPlanta()
    const todasLasCandidatas = candidatasDeNp(todas, leida.renglones)
    if (!todasLasCandidatas.length) return (await avisoNpDeAridos(sb, planta.id, leida.renglones)) ?? no("sin_formula", MSJ_TRAER.sin_formula(planta.name, leida.renglones.map((r) => r.nombreArticulo || r.codigoArticulo).join(", ") || "el artículo de la NP"))
    // Solo las que pasan los controles con su artículo; ninguna → el error real de la NP
    const { pasan: candidatas, error } = await quePasan(todasLasCandidatas, cliente)
    if (!candidatas.length) return error ?? no("otro_articulo", MSJ_TRAER.otro_articulo(todasLasCandidatas[0].articulo))
    // Más de una (del mismo artículo o de varios hormigones de la NP): elige quien programa, con los m³ de cada renglón
    if (candidatas.length > 1) return no("elegir_formula", msjElegirFormula(candidatas), { elegirFormula: candidatas })
    formula = todas.find((f) => f.id === candidatas[0].id)!
    articulo = await articuloDe(formula)
  }
  ev = evaluar(cliente, articulo)
  if (!ev.ok) return rechazo(ev, cliente)
  const m3 = ev.m3
  const fecha = leida.campos.fecha_entrega
  if (m3 === null || !fecha) return fallaZomatik(sb, formatoEn(m3 === null ? "detalle" : "abrir_np", m3 === null ? "no se leyó la cantidad" : "no se leyó la fecha de entrega"), { usuario: o.usuario, plantId: planta.id, ref })

  // 8. Registrar: una fila por hormigón de la NP (D2), una por una. La elegida primero; las otras, con la primera fórmula
  //    por código de su artículo (D4) y los m³ de su renglón. Si otro la trajo en el mismo momento, choca con la marca:
  //    la elegida usa esa; una hermana que ya estaba se saltea
  const numero = numeroNp
  const todas = await deLaPlanta()
  const yaArticulos = new Set((await articulosDe(sb, grupo.map((x) => x.formula_id || ""))).values())
  const principalCodigo = Number(formula.zomatik_articulo_codigo)
  type Previo = { remitos: string[]; entregado: number } | null | undefined
  const hermanas: { formula: FormulaDB; articulo: { codigo: number | null; nombre: string }; m3: number; previos?: Previo }[] = []
  const avisosHermanas: string[] = []
  for (const g of agruparPorArticulo(candidatasDeNp(todas, leida.renglones))) {
    const cod = Number(g.codigo)
    if (cod === principalCodigo || yaArticulos.has(cod)) continue
    const f = todas.find((y) => y.id === g.formulas[0].id)
    if (!f) continue
    const art = await articuloDe(f)
    const e = evaluar(cliente, art)
    if (e.ok && e.m3 !== null) hermanas.push({ formula: f, articulo: { codigo: art.codigo, nombre: art.nombre }, m3: e.m3, previos: e.previos })
    else if (!e.ok && e.motivo === "renglon_doble") avisosHermanas.push(msjRenglonDobleHermana(art.nombre))
    else if (!e.ok && e.motivo === "con_remitos") avisosHermanas.push(msjConRemitosHermana(art.nombre || String(art.codigo)))
  }
  // Los renglones de hormigón sin fórmula de la planta (por la línea del artículo en la copia de Zomatik): no se registran
  const conFormula = new Set(candidatasDeNp(todas, leida.renglones).map((c) => c.articuloCodigo))
  const sinFormula = leida.renglones.filter((r) => r.codigoArticulo && !conFormula.has(String(r.codigoArticulo).trim()))
  if (sinFormula.length) {
    const { data: arts } = await sb.from("zomatik_articulos").select("codigo, linea").in("codigo", sinFormula.map((r) => Number(r.codigoArticulo)).filter((n) => n > 0))
    const hormigon = new Set(((arts as { codigo: number; linea: string | null }[] | null) || []).filter((a) => /^hormig/i.test(String(a.linea ?? "").trim())).map((a) => Number(a.codigo)))
    for (const r of sinFormula) if (hormigon.has(Number(r.codigoArticulo))) avisosHermanas.push(msjRenglonSinFormula(r.nombreArticulo || r.codigoArticulo, planta.name))
  }
  const varias = grupo.length > 0 || hermanas.length > 0
  const marca = varias ? marcaTraida(comprobante, o.t.numero, formula.zomatik_articulo_codigo) : marcaTraida(comprobante, o.t.numero)
  const ahora = new Date().toISOString()
  const filaDe = (f: FormulaDB, m3: number, marcaFila: string, prev?: Previo) => ({
    // Fase 1b: los remitos que ya tenía y lo entregado del renglón (solo si los hay: sin la migración nunca se llega acá)
    ...(prev ? { remitos_previos: prev.remitos, m3_entregado_previo: prev.entregado } : {}),
    scheduled_dispatch_id: null, n: 1, marca: marcaFila, tipo: ev.proyecto ? "proyecto" : "nueva", proyecto_codigo: ev.proyecto ?? null, es_adicional: false,
    plant_id: planta.id, client_id: cliente!.id, formula_id: f.id, fecha, fecha_zomatik: fecha, m3,
    estado: "ok", paso: PASO_AUTORIZADA, numero, zomatik_codigo: filaZ.codigo, sucursal: SUCURSAL_REBUCRET, ok_at: ahora, saldo_desde: ahora,
    created_by: o.usuario, intentos: 0, proximo_intento: null, mensaje: null, vendedor_usuario_id: null,
  })
  const { data: alta, error: eA } = await sb.from("zomatik_np").insert(filaDe(formula, m3, marca, ev.previos) as never).select("id")
  if (eA) {
    if ((eA as { code?: string }).code !== "23505") throw eA
    const { data: otra } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("marca", marca).maybeSingle()
    if (!otra) throw eA
    return usarExistente(sb, otra as unknown as FilaNpDB, { cliente, formula, plantId: planta.id, remito: o.remito ?? null })
  }
  const id = ((alta as { id: string }[] | null) || [])[0]?.id
  if (!id) throw new Error("No se pudo registrar la NP traída")
  const registradas = [{ articulo: articulo?.nombre || formula.code, m3 }]
  for (const h of hermanas) {
    const { error: eH } = await sb.from("zomatik_np").insert(filaDe(h.formula, h.m3, marcaTraida(comprobante, o.t.numero, h.articulo.codigo), h.previos) as never).select("id")
    if (eH && (eH as { code?: string }).code !== "23505") throw eH
    if (!eH) registradas.push({ articulo: h.articulo.nombre, m3: h.m3 })
  }
  await actividadNp(sb, {
    usuario: o.usuario, action: "crear", pedidoId: null, plantId: planta.id, referencia: numero,
    detalle: {
      "Qué pasó": "NP traída de Zomatik", NP: numero, Cliente: cliente.name, Hormigón: articulo?.nombre || formula.code, "m³": m3, Entrega: fecha, Planta: planta.name, Marca: marca,
      ...(ev.previos ? { "Remitos de antes": ev.previos.remitos.join(", "), "Entregado antes (m³)": ev.previos.entregado } : {}),
      ...(registradas.length > 1 ? { Hormigones: textoHormigones(registradas) } : {}),
      ...(grupo.length ? { "Ya estaban": grupo.map((x) => x.marca).join(" · ") } : {}),
    },
  })
  const np = await comoNpSaldo(sb, id, cliente.id)
  // El aviso de varios hormigones: los que quedaron para programar (los que ya estaban, con sus m³)
  const delGrupo = grupo.length ? await hormigonesDe(sb, grupo) : []
  const programables = [...delGrupo, ...registradas]
  const avisos = [...ev.avisos, ...(programables.length > 1 ? [msjVariosHormigones(programables)] : []), ...avisosHermanas]
  return { ok: true, yaEstaba: false, np, remito: ev.remito, avisos }
}

/** «Es del mismo hormigón de Canning: la OF la hace el sistema y el remito de esos m³ va a mano.» (traer por equivalente) */
export const msjTraidaEquivalente = (planta: string) => `Es del mismo hormigón de ${planta}: la OF la hace el sistema y el remito de esos m³ va a mano.`

/**
 * Traer una NP cuyo renglón es del MISMO hormigón de la otra planta (04/12, docs/specs/2026-12-04-saldo-cliente.md): la
 * fórmula del pedido no está en la NP, pero sí la equivalente de otra planta (`formulasEquivalentes`). Se registra UNA fila
 * con la fórmula equivalente (la del artículo del renglón) y la planta del DEPÓSITO de la NP (REAL 04/12: una NP de
 * depósito Hudson con el renglón del artículo de Canning), si esa planta es la del pedido o la de la fórmula y tiene la
 * llave. Los controles de siempre con ese artículo y ese depósito. null si no hay equivalente en la NP (sigue el rechazo
 * de siempre); el rechazo real de la NP si no pasa.
 */
async function porEquivalente(
  sb: SB,
  o: {
    usuario: string; remito?: "R" | "X" | null; t: { numero: string; comprobante: "15" | "16" | null }; cliente: ClienteDB; formula: FormulaDB
    filaZ: FilaTraer; leida: Omit<NpLeidaTraer, "fila">; previos: Record<string, { pendiente: number; entregado: number }> | null; remitosPropios: string[]; grupo: FilaNpDB[]
    listaPlantas: PlantaNpDB[]; planta: PlantaTraer
  },
): Promise<ResultadoTraer | null> {
  const { data: otras, error: eo } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo, zomatik_articulo_nombre").neq("plant_id", o.formula.plant_id || "")
  if (eo) throw eo
  const eqs = equivalentesDe(o.formula as FormulaEquiv, (otras as FormulaDB[] | null) || []) as FormulaDB[]
  const enNp = eqs.filter((e) => o.leida.renglones.some((r) => String(r.codigoArticulo ?? "").trim() === String(e.zomatik_articulo_codigo)))
  if (!enNp.length) return null
  const eq = enNp.sort((a, b) => a.code.localeCompare(b.code))[0]
  // La planta del depósito de la NP: la del pedido o la de la fórmula equivalente, con la llave prendida
  const deLaNp = plantaDelDepositoNp(o.listaPlantas, o.leida.campos.deposito)
  if (!deLaNp || (deLaNp.id !== o.planta.id && deLaNp.id !== eq.plant_id)) return null
  if (!llaveDe(deLaNp)) return no("apagada", MSJ_TRAER.apagada_planta(deLaNp.name))
  const { data: a } = await sb.from("zomatik_articulos").select("codigo, nombre").eq("codigo", eq.zomatik_articulo_codigo).maybeSingle()
  const art = { codigo: eq.zomatik_articulo_codigo, nombre: (a as { nombre?: string } | null)?.nombre || eq.zomatik_articulo_nombre || eq.code }
  const ev = evaluarNpTraida({
    fila: o.filaZ, ...o.leida, remitosPropios: o.remitosPropios, previos: o.previos,
    pedido: { clienteCodigo: Number(o.cliente.zomatik_codigo), articulo: art, depositoPlanta: deLaNp.zomatik_deposito ?? null, nombrePlanta: deLaNp.name, remito: o.remito ?? null },
  })
  if (!ev.ok) return no(ev.motivo, ev.error)
  const comprobante = comprobanteDeNumero(o.filaZ.numero)
  const fecha = o.leida.campos.fecha_entrega
  if (!comprobante || ev.m3 === null || !fecha) return no("no_se_entiende", MSJ_TRAER.no_se_entiende)
  const numero = numeroCompleto(comprobante, o.t.numero)
  const marca = o.grupo.length || o.leida.renglones.length > 1 ? marcaTraida(comprobante, o.t.numero, eq.zomatik_articulo_codigo) : marcaTraida(comprobante, o.t.numero)
  const ahora = new Date().toISOString()
  const plantaEq = o.listaPlantas.find((p) => p.id === eq.plant_id)?.name || "otra planta"
  const { data: alta, error: eA } = await sb.from("zomatik_np").insert({
    ...(ev.previos ? { remitos_previos: ev.previos.remitos, m3_entregado_previo: ev.previos.entregado } : {}),
    scheduled_dispatch_id: null, n: 1, marca, tipo: ev.proyecto ? "proyecto" : "nueva", proyecto_codigo: ev.proyecto ?? null, es_adicional: false,
    plant_id: deLaNp.id, client_id: o.cliente.id, formula_id: eq.id, fecha, fecha_zomatik: fecha, m3: ev.m3,
    estado: "ok", paso: PASO_AUTORIZADA, numero, zomatik_codigo: o.filaZ.codigo, sucursal: SUCURSAL_REBUCRET, ok_at: ahora, saldo_desde: ahora,
    created_by: o.usuario, intentos: 0, proximo_intento: null, mensaje: null, vendedor_usuario_id: null,
  } as never).select("id")
  let id: string | null = ((alta as { id: string }[] | null) || [])[0]?.id ?? null
  if (eA) {
    if ((eA as { code?: string }).code !== "23505") throw eA
    const { data: otra } = await sb.from("zomatik_np").select("id").eq("marca", marca).maybeSingle()
    id = (otra as { id: string } | null)?.id ?? null
    if (!id) throw eA
    return { ok: true, yaEstaba: true, np: await comoNpSaldo(sb, id, o.cliente.id), remito: ev.remito, avisos: [msjTraidaEquivalente(plantaEq)] }
  }
  if (!id) throw new Error("No se pudo registrar la NP traída")
  await actividadNp(sb, {
    usuario: o.usuario, action: "crear", pedidoId: null, plantId: deLaNp.id, referencia: numero,
    detalle: { "Qué pasó": "NP traída de Zomatik (mismo hormigón de la otra planta)", NP: numero, Cliente: o.cliente.name, Hormigón: art.nombre, Fórmula: eq.code, "m³": ev.m3, Entrega: fecha, Planta: deLaNp.name, Marca: marca },
  })
  return { ok: true, yaEstaba: false, np: await comoNpSaldo(sb, id, o.cliente.id), remito: ev.remito, avisos: [...ev.avisos, msjTraidaEquivalente(plantaEq)] }
}

/** La NP con su saldo, como la lista de "NP con saldo" (sin montos). */
async function comoNpSaldo(sb: SB, id: string, clientId: string | null): Promise<NpSaldo> {
  const x = (await npsConSaldo({ sb, clientId: clientId || undefined })).find((n) => n.id === id)
  if (!x) throw new Error("La NP traída no aparece con saldo")
  return x
}

/** Estados de una fila que ya no cuenta como hermana (anulada o vaciada). */
const CERRADAS = ["anulada", "vaciada", "vaciar", "vaciando"]

/** Las fórmulas (para el equivalente), por id. */
async function formulasPorId(sb: SB, ids: string[]): Promise<Map<string, FormulaEquiv>> {
  const xs = [...new Set(ids.filter(Boolean))]
  if (!xs.length) return new Map()
  const { data, error } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").in("id", xs)
  if (error) throw error
  return new Map(((data as FormulaEquiv[] | null) || []).map((f) => [f.id, f]))
}

/** Fórmula → código del artículo de Zomatik. */
async function articulosDe(sb: SB, formulaIds: string[]): Promise<Map<string, number | null>> {
  const ids = [...new Set(formulaIds.filter(Boolean))]
  if (!ids.length) return new Map()
  const { data, error } = await sb.from("formulas").select("id, zomatik_articulo_codigo").in("id", ids)
  if (error) throw error
  return new Map(((data as { id: string; zomatik_articulo_codigo: number | null }[] | null) || []).map((f) => [f.id, f.zomatik_articulo_codigo ?? null]))
}

/**
 * Los remitos que grabó (o pudo grabar) el sistema contra las filas del grupo, como "RM 0001-00002250" (3.1.1), y los
 * remitos de servicios (bombeo) de la NP de ese código (08/12, D7; sin la migración 202612081300, ninguno).
 */
async function remitosDelGrupo(sb: SB, npIds: string[], npCodigo: number | null = null): Promise<string[]> {
  const out: string[] = []
  if (npIds.length) {
    const { data, error } = await sb.from("zomatik_remitos").select("remito_numero, comprobante, remito_estado, paso, estado").in("np_id", npIds).neq("estado", "anulado")
    if (error) throw error
    type Fila = { remito_numero: string | null; comprobante: "7" | "19" | null; remito_estado: string | null; paso: string | null; estado: string | null }
    const grabado = (r: Fila) => r.remito_estado === "ok" || ["grabar_remito", "verificar_remito", "buscar_remito"].includes(r.paso || "")
    out.push(...((data as Fila[] | null) || []).filter((r) => r.remito_numero && grabado(r)).map((r) => claveRemito(r.remito_numero, r.comprobante)).filter((x): x is string => !!x))
  }
  if (npCodigo) out.push(...(await serviciosConocidos(sb, npCodigo)).map((r) => claveRemito(r.numero, r.comprobante)).filter((x): x is string => !!x))
  return out
}

/** Los hormigones de las filas del grupo con sus m³ (para el aviso de varios hormigones). */
async function hormigonesDe(sb: SB, grupo: FilaNpDB[]): Promise<{ articulo: string; m3: number }[]> {
  const ids = [...new Set(grupo.map((x) => x.formula_id).filter(Boolean) as string[])]
  const { data } = ids.length ? await sb.from("formulas").select("id, code, zomatik_articulo_nombre").in("id", ids) : { data: [] }
  const f = new Map(((data as { id: string; code: string; zomatik_articulo_nombre: string | null }[] | null) || []).map((x) => [x.id, x.zomatik_articulo_nombre || x.code]))
  return grupo.map((x) => ({ articulo: f.get(x.formula_id || "") || "otro hormigón", m3: Number(x.m3) }))
}

/**
 * La NP ya está en `zomatik_np` (paso 4, o al releer la base en el paso 6): `filas` son las del mismo número o código
 * ("hermanas" si la NP tiene varios hormigones). Con fórmula: la hermana de su artículo; si ninguna es de ese artículo y
 * todas son traídas, "agregar" (se lee Zomatik para registrar esa hermana, 3.1.1); una NP del sistema tiene un solo
 * hormigón (otro_articulo, como siempre); una fila traída sin fórmula tampoco agrega. Sin fórmula: con varias hermanas con saldo, «¿cuál programás?» desde las
 * filas (los m³ = lo libre de cada una), sin leer Zomatik; con una, esa. `enLectura`: una fila sin terminar del sistema
 * es "revisar" del sistema (como antes en el paso 6).
 */
async function desdeElSistema(
  sb: SB,
  filas: FilaNpDB[],
  o: { cliente: ClienteDB | null; formula: FormulaDB | null; planta: { id: string; name: string }; remito: "R" | "X" | null; enLectura?: boolean },
): Promise<ResultadoTraer | "agregar"> {
  const vivas = filas.filter((x) => !CERRADAS.includes(x.estado))
  const usar = (fila: FilaNpDB) => {
    if (o.enLectura && fila.estado !== "ok" && !CERRADAS.includes(fila.estado)) return Promise.resolve(no("revisar", MSJ_TRAER.revisar_sistema))
    return usarExistente(sb, fila, { cliente: o.cliente, formula: o.formula, plantId: o.planta.id, remito: o.remito })
  }
  const primera = vivas.find((x) => x.estado === "ok") || filas.find((x) => x.estado === "ok") || vivas[0] || filas[0]
  if (o.formula) {
    const art = await articulosDe(sb, vivas.map((x) => x.formula_id || ""))
    const h = hermanaDelArticulo(vivas, art, o.formula.zomatik_articulo_codigo)
    if (h) return usar(h)
    // La fila del mismo hormigón de la otra planta (04/12): se usa esa
    const fs = await formulasPorId(sb, [o.formula.id, ...vivas.map((x) => x.formula_id || "")])
    const eqFila = vivas.find((x) => x.estado === "ok" && formulasEquivalentes(fs.get(o.formula!.id), fs.get(x.formula_id || "")))
    if (eqFila) return usar(eqFila)
    // Una fila sin fórmula (p. ej. corregida a mano con los m³ de varios hormigones) no se sabe de qué artículo es: no se
    // agrega otra (duplicaría el saldo); queda como siempre
    if (vivas.length && vivas.every((x) => esNpTraida(x.marca) && !!x.formula_id)) return "agregar"
    return usar(primera)
  }
  // Sin fórmula (alta): ¿cuántas hermanas tienen saldo libre?
  const abiertas = vivas.filter((x) => x.estado === "ok" && x.saldo_decision !== "cerrada" && x.saldo_decision !== "devolver")
  if (abiertas.length < 2) return usar(abiertas[0] || primera)
  const saldos = await saldosDe(sb, abiertas)
  const conLibre = abiertas.filter((x) => (saldos.get(x.id)?.libre ?? 0) > 0.001)
  if (conLibre.length < 2) return usar(conLibre[0] || abiertas[0])
  // De otro cliente o de otra planta: el rechazo de siempre (con la primera)
  if ((o.cliente && conLibre[0].client_id !== o.cliente.id) || (conLibre[0].plant_id && conLibre[0].plant_id !== o.planta.id)) return usar(conLibre[0])
  const art = await articulosDe(sb, conLibre.map((x) => x.formula_id || ""))
  const { data } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo, zomatik_articulo_nombre").eq("plant_id", o.planta.id)
  const formulas = (data as FormulaDB[] | null) || []
  const codigos = [...new Set(conLibre.map((x) => art.get(x.formula_id || "")).filter((c): c is number => !!c))]
  const { data: arts } = codigos.length ? await sb.from("zomatik_articulos").select("codigo, nombre").in("codigo", codigos) : { data: [] }
  const nombre = new Map(((arts as { codigo: number; nombre: string }[] | null) || []).map((a) => [Number(a.codigo), a.nombre]))
  const candidatas: CandidataFormula[] = []
  for (const x of conLibre) {
    const cod = art.get(x.formula_id || "")
    if (!cod) continue
    for (const f of formulas.filter((y) => Number(y.zomatik_articulo_codigo) === Number(cod))) {
      if (candidatas.some((c) => c.id === f.id)) continue
      candidatas.push({ id: f.id, code: f.code, articulo: nombre.get(Number(cod)) || f.zomatik_articulo_nombre || f.code, m3: Math.round((saldos.get(x.id)?.libre ?? 0) * 1000) / 1000, articuloCodigo: String(cod) })
    }
  }
  if (!candidatas.length) return usar(conLibre[0])
  candidatas.sort((a, b) => a.code.localeCompare(b.code))
  return no("elegir_formula", msjElegirFormula(candidatas), { elegirFormula: candidatas })
}

/**
 * Paso 4: la NP ya está en `zomatik_np` (traída antes o generada por el sistema). Se usa esa sin leer Zomatik, si sirve
 * para el pedido (`npUsable`) y le queda algo libre. En el alta, el cliente y la fórmula salen de la fila.
 */
async function usarExistente(
  sb: SB,
  fila: FilaNpDB,
  o: { cliente: ClienteDB | null; formula: FormulaDB | null; plantId: string; remito: "R" | "X" | null },
): Promise<ResultadoTraer> {
  if (["anulada", "vaciada", "vaciar", "vaciando"].includes(fila.estado)) return no("anulada_sistema", MSJ_TRAER.anulada_sistema)
  if (["revisar", "error", "pendiente", "generando"].includes(fila.estado)) return no("revisar", MSJ_TRAER.revisar)
  const ped = { client_id: o.cliente?.id ?? fila.client_id ?? "", formula_id: o.formula?.id ?? fila.formula_id ?? "", plant_id: o.plantId }
  const u = await npUsableParaPedido(sb, fila, ped)
  if ("error" in u) {
    switch (u.motivo) {
      case "otro_cliente": {
        const { data } = fila.client_id ? await sb.from("clients").select("name").eq("id", fila.client_id).maybeSingle() : { data: null }
        return no("otro_cliente", MSJ_TRAER.otro_cliente((data as { name?: string } | null)?.name || "otro"))
      }
      case "otro_articulo": {
        const { data } = fila.formula_id ? await sb.from("formulas").select("code, zomatik_articulo_nombre").eq("id", fila.formula_id).maybeSingle() : { data: null }
        const f = data as { code?: string; zomatik_articulo_nombre?: string | null } | null
        return no("otro_articulo", MSJ_TRAER.otro_articulo(f?.zomatik_articulo_nombre || f?.code || "otro"))
      }
      case "otra_planta": return no("otra_planta", MSJ_TRAER.otra_planta)
      case "cerrada": return no("cerrada", MSJ_TRAER.cerrada)
      case "ajustandose": return no("ajustandose", MSJ_NP_AJUSTANDOSE)
      case "otra_formula": return no("otra_formula", u.error)
      default: return no("revisar", MSJ_TRAER.revisar)
    }
  }
  const remito: "R" | "X" = comprobanteDeNumero(fila.numero) === "16" ? "X" : "R"
  if (o.remito && o.remito !== remito) return no("otro_remito", MSJ_TRAER.otro_remito(remito))
  if (u.libre <= 0.001) return no("usada", MSJ_TRAER.usada)
  const avisos = [
    ...(fila.tipo === "proyecto" ? ["Es de un proyecto."] : []),
    ...(u.conPedidoActivo && u.comprometido > 0.001 ? [`Otro pedido ya usa ${String(Math.round(u.comprometido * 1000) / 1000).replace(".", ",")} m³.`] : []),
  ]
  const np = await comoNpSaldo(sb, fila.id, fila.client_id ?? null)
  return { ok: true, yaEstaba: true, np, remito, avisos }
}
