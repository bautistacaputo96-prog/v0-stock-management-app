/**
 * Zomatik · eliminar la NP del sistema que quedó sin uso: el lado del servidor (SOLO rutas de app/api).
 * Spec: docs/specs/2026-11-30-np-sin-abiertas.md, sección 5.
 *
 *   eliminarNp            el único camino que manda el GET: base → Zomatik (todo leído) → bloqueo y paso guardado en un solo
 *                         update con CAS → relee la base → Actividad → el GET, UNA vez → verifica (solo lectura).
 *   recuperarEliminaciones  una NP que quedó en `eliminar_enviado` (corte, timeout o lectura que no se entendió): solo LEE y
 *                         la resuelve. Nunca vuelve a mandar nada. Corre también con la llave apagada.
 *   eliminarSinUso        el automático, al final de la pasada: una NP por pasada, solo en las plantas con la llave.
 *   pedirEliminar         el botón «Eliminar en Zomatik» de un gerencial, para UNA NP (no necesita la llave de la planta).
 *
 * LLAVE: `integraciones.np_eliminar_sin_uso:<plant_id>` = 'si'. Sin fila, otro valor o si no se puede leer: APAGADA. La arma
 * solo `llaveEliminar`, para una NP; el navegador exige esa NP y deja salir el GET una sola vez.
 *
 * Import circular con np-servidor.ts (trabajarVaciar usa `eliminarNp`): solo a nivel función, nada de él en constantes.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { tipoDe, type UsuarioPermisos } from "@/lib/permisos"
import { mensajeZomatik, navegadorEliminarNp, navegadorLecturaNp } from "@/lib/zomatik/cliente"
import { leerParaEliminar, mandarEliminar, verificarEliminada, type DatosEliminarNp, type LlaveEliminar, type NavegadorNp, type VerificacionEliminada } from "@/lib/zomatik/np-robot"
import { comprobanteDeNumero, hoyAR, quedaTiempo, type UsoSaldo } from "@/lib/zomatik/np"
import { ORIGEN_FINALIZAR, PASO_NP_SIN_USO, PASO_NP_SIN_USO_FALLO, esSinUso } from "@/lib/zomatik/ajuste"
import {
  MAX_LECTURAS_ELIMINAR, MINIMO_ELIMINAR_MS, MIN_RECUPERAR_ELIMINAR, MSJ_ELIMINANDO, MSJ_ELIMINAR_DUDOSA, PASO_ELIMINADA, PASO_ELIMINAR_DUDOSA, PASO_ELIMINAR_ENVIADO,
  mismoNumero, motivoEliminar, msjEliminada, msjNoLaElimino, puedeEliminarse, type DatosEliminar, type DesdeEliminar,
} from "@/lib/zomatik/eliminar"
import { COLUMNAS_NP, PASO_AUTORIZADA, actividadNp, avisarErrorZomatik, desvincularDeAnulada, fibraDeLaNp, plantasNp, usosDe, type AvisarFn, type FilaNpDB } from "@/lib/zomatik/np-servidor"

type SB = ReturnType<typeof sbServicio>

/** Lo que hace falta de afuera (en las pruebas se reemplaza). */
export type DependenciasEliminar = {
  /** El navegador que puede eliminar: atado a la NP de la llave, una sola vez */
  navegador: (llave: LlaveEliminar, codigoNp: number) => Promise<NavegadorNp>
  /** Solo lectura, para confirmar (nunca el de borrar) */
  navegadorLectura: (codigoNp: number) => Promise<NavegadorNp>
  /** Mail a Bautista (sin esto, `avisarErrorZomatik`) */
  avisarError?: AvisarFn
}
export const DEPENDENCIAS_ELIMINAR: DependenciasEliminar = { navegador: navegadorEliminarNp, navegadorLectura: (c) => navegadorLecturaNp(c) }

export type ResultadoEliminar = {
  estado: "eliminada" | "no_cumple" | "ilegible" | "sin_tiempo" | "cambio" | "sigue" | "dudosa"
  /** El `no_cumple` lo dijo la base (no se abrió Zomatik, o se desbloqueó sin mandar) */
  enBase?: boolean
  /** ¿Se llegó a mandar el GET? Si sí, no se hace nada más con esa NP en Zomatik */
  mandado: boolean
  mensaje: string
}

/** "Qué pasó" de la Actividad que queda justo antes del GET. */
const QUE_SE_MANDA = "Se manda a eliminar en Zomatik"

const r3 = (n: number) => Math.round(Number(n) * 1000) / 1000
const refDe = (pedidoId: string | null | undefined) => `Pedido ${(pedidoId || "").slice(0, 8)}`

async function leer<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await q
  if (error) throw error
  return (data as T[]) || []
}

// ---------------------------------------------------------------------------
// Llave
// ---------------------------------------------------------------------------

/** La llave por planta en `integraciones` (solo la lee y escribe el service role). */
export const claveEliminar = (plantId: string) => `np_eliminar_sin_uso:${plantId}`

/** ¿Está prendida en la planta? Sin fila, otro valor o un error al leer: apagada. */
export async function llavePrendida(sb: SB, plantId: string | null | undefined): Promise<boolean> {
  if (!plantId) return false
  try {
    const { data, error } = await sb.from("integraciones").select("clave, valor").eq("clave", claveEliminar(plantId)).maybeSingle()
    return !error && (data as { valor?: string } | null)?.valor === "si"
  } catch {
    return false
  }
}

/**
 * El ÚNICO lugar que arma la llave para eliminar una NP: la NP automática de la planta prendida y, en modo "llave", la de
 * eliminar. En modo "manual" la pidió un gerencial para esa NP, con motivo y el número (`pedirEliminar`).
 */
export async function llaveEliminar(sb: SB, np: { plant_id?: string | null; zomatik_codigo: number | null }, modo: "llave" | "manual"): Promise<LlaveEliminar | null> {
  if (!np.plant_id || !np.zomatik_codigo || !(Number(np.zomatik_codigo) > 0)) return null
  if ((await plantasNp(sb))[np.plant_id]?.zomatik_np_activo !== true) return null
  if (modo === "llave" && !(await llavePrendida(sb, np.plant_id))) return null
  return { eliminar: true, plantId: np.plant_id, npCodigo: Number(np.zomatik_codigo), modo }
}

// ---------------------------------------------------------------------------
// Lo que dice la base
// ---------------------------------------------------------------------------

type Base = { np: FilaNpDB; datos: DatosEliminar; robot: Omit<DatosEliminarNp, "motivo"> | null }

/** Todo lo de la base que hace falta para decidir (5.2). Un error de la base se tira: no se decide nada. */
async function leerBase(sb: SB, npId: string): Promise<Base | null> {
  const [np] = await leer<FilaNpDB>(sb.from("zomatik_np").select(COLUMNAS_NP).eq("id", npId))
  if (!np) return null
  const deNp = await usosDe(sb, "np_id", [np.id])
  const pedIds = [...new Set([np.scheduled_dispatch_id, ...deNp.map((u) => u.scheduled_dispatch_id)].filter((x): x is string => !!x))]
  const [dePedidos, peds, remitos, ajustes, elecciones, clientes, formulas, plantas, fibra] = await Promise.all([
    usosDe(sb, "scheduled_dispatch_id", pedIds),
    pedIds.length ? leer<{ id: string; status: string; dispatched_m3: number | null }>(sb.from("scheduled_dispatches").select("id, status, dispatched_m3").in("id", pedIds)) : Promise.resolve([]),
    leer<{ id: string }>(sb.from("zomatik_remitos").select("id").eq("np_id", np.id)),
    leer<{ id: string; estado: string; paso: string | null; con_factura: boolean | null }>(sb.from("zomatik_np_ajustes").select("id, estado, paso, con_factura").eq("np_id", np.id)),
    leer<{ scheduled_dispatch_id: string }>(sb.from("zomatik_np_pedido").select("scheduled_dispatch_id, np_id").eq("np_id", np.id)),
    np.client_id ? leer<{ zomatik_codigo: number | null }>(sb.from("clients").select("id, zomatik_codigo").eq("id", np.client_id)) : Promise.resolve([]),
    np.formula_id ? leer<{ zomatik_articulo_codigo: number | null; zomatik_articulo_nombre: string | null }>(sb.from("formulas").select("id, zomatik_articulo_codigo, zomatik_articulo_nombre").eq("id", np.formula_id)) : Promise.resolve([]),
    plantasNp(sb),
    fibraDeLaNp(sb, np),
  ])
  const porId = new Map(peds.map((p) => [p.id, p]))
  const usos: UsoSaldo[] = [...new Map([...deNp, ...dePedidos].map((u) => [u.id, u])).values()].map((u) => ({
    id: u.id, np_id: u.np_id, m3: Number(u.m3), activo: u.activo, created_at: u.created_at,
    despachado_fijo: u.despachado_fijo === null || u.despachado_fijo === undefined ? null : Number(u.despachado_fijo),
    pedido: u.scheduled_dispatch_id ? porId.get(u.scheduled_dispatch_id) || null : null,
  }))
  // ¿Un pedido activo la tiene elegida? (aunque todavía no la use)
  const otros = elecciones.map((e) => e.scheduled_dispatch_id).filter((id) => !porId.has(id))
  const deOtros = otros.length ? await leer<{ id: string; status: string }>(sb.from("scheduled_dispatches").select("id, status").in("id", otros)) : []
  const estado = new Map([...peds, ...deOtros].map((p) => [p.id, p.status]))
  const elegida = elecciones.some((e) => !["completed", "cancelled"].includes(estado.get(e.scheduled_dispatch_id) ?? "cancelled"))
  const articuloCodigo = Number(formulas[0]?.zomatik_articulo_codigo) || null
  const articulos = articuloCodigo ? await leer<{ nombre: string }>(sb.from("zomatik_articulos").select("codigo, nombre").eq("codigo", articuloCodigo)) : []
  const clienteCodigo = Number(clientes[0]?.zomatik_codigo) || null
  const comprobante = comprobanteDeNumero(np.numero)
  return {
    np,
    datos: {
      np, pedido: np.scheduled_dispatch_id ? porId.get(np.scheduled_dispatch_id) ?? null : null, usos, remitos: remitos.length, ajustes, elegida, clienteCodigo, articuloCodigo,
      todoRemitido: await todoRemitido(sb, np.scheduled_dispatch_id),
    },
    robot: np.zomatik_codigo && np.numero && comprobante && clienteCodigo && articuloCodigo
      ? {
          codigo: Number(np.zomatik_codigo), numero: np.numero, comprobante, marca: np.marca, clienteCodigo,
          articulo: { codigo: articuloCodigo, nombre: articulos[0]?.nombre || formulas[0]?.zomatik_articulo_nombre || "" }, m3: r3(Number(np.m3)),
          fibra: fibra?.kgNp ? { codigo: fibra.codigo, nombre: fibra.nombre, kg: fibra.kgNp } : null, deposito: plantas[np.plant_id || ""]?.zomatik_deposito ?? null,
        }
      : null,
  }
}

/** ¿Todo lo despachado del pedido (no de prueba) está en un remito, y esos remitos (no anulados) salieron? */
async function todoRemitido(sb: SB, pedidoId: string | null): Promise<boolean> {
  if (!pedidoId) return false
  const ds = (await leer<{ id: string; quantity_m3: number | null; is_test_dispatch: boolean | null }>(sb.from("dispatches").select("id, quantity_m3, is_test_dispatch").eq("scheduled_dispatch_id", pedidoId).limit(1000)))
    .filter((d) => !d.is_test_dispatch && Number(d.quantity_m3) > 0)
  if (!ds.length) return true
  const links = await leer<{ remito_id: string; dispatch_id: string }>(sb.from("zomatik_remito_despachos").select("remito_id, dispatch_id").in("dispatch_id", ds.map((d) => d.id)))
  const enRemito = new Set(links.map((l) => l.dispatch_id))
  if (!ds.every((d) => enRemito.has(d.id))) return false
  const rs = await leer<{ estado: string }>(sb.from("zomatik_remitos").select("id, estado").in("id", [...new Set(links.map((l) => l.remito_id))]).neq("estado", "anulado"))
  return rs.length > 0 && rs.every((r) => r.estado === "ok")
}

// ---------------------------------------------------------------------------
// Eliminar UNA NP
// ---------------------------------------------------------------------------

export type OpcionesEliminar = {
  desde: DesdeEliminar; modo: "llave" | "manual"
  /** El ajuste "sin uso" por el que se elimina (obligatorio con "sin_uso"): tiene que seguir en revisar hasta mandar */
  ajusteId?: string | null
  /** El automático: además, todo remitido (condición 10) */
  auto: boolean
  usuario: string
  /** Lo que escribió el gerencial: queda en Actividad y en el ajuste, no va a Zomatik */
  motivo?: string | null
  inicio: number
  renovar: () => Promise<void>
  dep?: DependenciasEliminar
}

/**
 * Elimina UNA NP en Zomatik. El turno del robot lo tiene quien llama. Antes de mandar, cualquier cosa que no coincida, no se
 * entienda o falle: no se manda nada (y si ya estaba bloqueada, se desbloquea). Desde que se manda, nada se reintenta: si no
 * se puede confirmar queda `eliminar_enviado` y la resuelve `recuperarEliminaciones`, que solo lee.
 */
export async function eliminarNp(sb: SB, npId: string, o: OpcionesEliminar): Promise<ResultadoEliminar> {
  const dep = o.dep ?? DEPENDENCIAS_ELIMINAR
  const enBase = (mensaje: string): ResultadoEliminar => ({ estado: "no_cumple", enBase: true, mandado: false, mensaje })
  // 1. Llave y base
  const b = await leerBase(sb, npId)
  if (!b) return enBase("la NP no existe")
  const llave = await llaveEliminar(sb, b.np, o.modo)
  if (!llave) return enBase("eliminar está apagado en la planta")
  const p = puedeEliminarse(b.datos, { desde: o.desde, auto: o.auto, ajusteId: o.ajusteId })
  if (!p.ok) return enBase(p.motivo)
  const descripcion = motivoEliminar(b.np, b.datos.pedido!.status)
  if (!b.robot || !descripcion) return enBase("faltan datos de la NP")
  const np = b.np
  const datos: DatosEliminarNp = { ...b.robot, motivo: descripcion }
  // 2. Zomatik: todo, en esta misma ejecución
  let nav: NavegadorNp
  try {
    nav = await dep.navegador(llave, datos.codigo)
  } catch (e) {
    return { estado: "ilegible", mandado: false, mensaje: mensajeZomatik(e) }
  }
  const l = await leerParaEliminar(nav, datos, { latir: o.renovar })
  if (l.estado !== "cumple") return { estado: l.estado, mandado: false, mensaje: l.motivo }
  // 3. Tiempo para mandar y confirmar
  if (!quedaTiempo(o.inicio, Date.now(), 55_000, MINIMO_ELIMINAR_MS)) return { estado: "sin_tiempo", mandado: false, mensaje: "no alcanza el tiempo" }
  // 4. Bloqueo y paso guardado, en una sola sentencia
  const ahora = new Date().toISOString()
  let q = sb.from("zomatik_np").update({ estado: "revisar", paso: PASO_ELIMINAR_ENVIADO, saldo_decision: "devolver", saldo_decision_por: o.usuario, saldo_decision_at: ahora, en_curso_desde: ahora, intentos: 0, proximo_intento: null, mensaje: MSJ_ELIMINANDO, updated_at: ahora } as never).eq("id", np.id)
  q = o.desde === "sin_uso" ? q.eq("estado", "ok").eq("paso", PASO_AUTORIZADA).is("saldo_decision", null) : q.eq("estado", "vaciando").eq("saldo_decision", "devolver")
  const { data: tomada, error: et } = await q.select("id")
  if (et) throw et
  if (!((tomada as unknown[]) || []).length) return { estado: "cambio", mandado: false, mensaje: "la NP cambió" }
  const ref = refDe(np.scheduled_dispatch_id)
  const que = `${np.numero}`
  // 5 y 6. Relee la base con la NP ya bloqueada, y deja en Actividad que se manda. Si algo cambió o falla: se desbloquea
  try {
    const b2 = await leerBase(sb, np.id)
    const p2 = b2 ? puedeEliminarse(b2.datos, { desde: o.desde, auto: o.auto, ajusteId: o.ajusteId, bloqueada: true }) : { ok: false as const, motivo: "la NP no existe" }
    const misma = !!b2?.robot && JSON.stringify(b2.robot) === JSON.stringify(b.robot) && b2.datos.pedido?.status === b.datos.pedido?.status
    const motivo2 = !p2.ok ? p2.motivo : !misma ? "la NP cambió" : !(await llaveEliminar(sb, np, o.modo)) ? "eliminar está apagado en la planta" : null
    if (motivo2) {
      await desbloquear(sb, np, o.desde)
      return enBase(motivo2)
    }
    const { error: ea } = await sb.from("activity_log").insert({
      user_name: o.usuario, action: "editar", entity: "zomatik_np", entity_id: np.scheduled_dispatch_id, reference: ref, plant_id: np.plant_id ?? null,
      details: { "Qué pasó": `${QUE_SE_MANDA}: ${que}`, ...(o.motivo ? { Motivo: o.motivo } : {}), Descripción: descripcion, Modo: o.modo === "manual" ? "botón" : o.auto ? "automático" : "pedido cancelado", Marca: np.marca },
    } as never)
    if (ea) throw ea
  } catch (e) {
    await desbloquear(sb, np, o.desde)
    throw e
  }
  // 7. El GET, UNA vez. Pase lo que pase (también un timeout), de acá en más solo se lee
  let alerta: string | null = null
  let recorte: string | null = null
  try {
    const m = await mandarEliminar(nav, datos)
    alerta = m.alerta
    recorte = m.recorte
  } catch (e) {
    recorte = `Se cortó: ${mensajeZomatik(e)}`
  }
  // 8. Confirmar, con un navegador de solo lectura. Un error de acá (de la base o de Zomatik) deja la NP como está
  try {
    const v = await verificar(dep, datos, o.renovar)
    const r = await resolver(sb, np, v, { usuario: o.usuario, motivo: o.motivo ?? null, alerta, recorte, avisar: dep.avisarError ?? avisarErrorZomatik })
    return { estado: r, mandado: true, mensaje: r === "eliminada" ? `${que} eliminada en Zomatik.` : r === "sigue" ? msjNoLaElimino(alerta) : "Se mandó pero falta confirmar: en unos minutos aparece." }
  } catch (e) {
    console.error("[zomatik-eliminar] confirmar", np.id, (e as Error)?.message)
    return { estado: "dudosa", mandado: true, mensaje: "Se mandó pero falta confirmar: en unos minutos aparece." }
  }
}

/** Sin haber mandado nada: la NP vuelve a como estaba (solo si sigue bloqueada por nosotros). */
async function desbloquear(sb: SB, np: FilaNpDB, desde: DesdeEliminar): Promise<void> {
  const ahora = new Date().toISOString()
  const cambios = desde === "sin_uso"
    ? { estado: "ok", paso: PASO_AUTORIZADA, saldo_decision: null, en_curso_desde: null, mensaje: np.mensaje ?? null }
    : { estado: "vaciando", paso: np.paso ?? null, saldo_decision: "devolver", en_curso_desde: ahora, mensaje: np.mensaje ?? null }
  const { error } = await sb.from("zomatik_np").update({ ...cambios, updated_at: ahora } as never).eq("id", np.id).eq("estado", "revisar").eq("paso", PASO_ELIMINAR_ENVIADO).select("id")
  if (error) throw error // si no se pudo, queda en eliminar_enviado: la recuperación la lee y la devuelve
}

async function verificar(dep: DependenciasEliminar, d: { codigo: number; numero: string; marca: string }, latir: () => Promise<void>): Promise<VerificacionEliminada> {
  try {
    return await verificarEliminada(await dep.navegadorLectura(d.codigo), d, { latir })
  } catch (e) {
    return { estado: "dudosa", motivo: mensajeZomatik(e) }
  }
}

/** Lleva a la base lo que se leyó en Zomatik (5.7, punto 8). Solo toca la NP si sigue en `eliminar_enviado`. */
async function resolver(sb: SB, np: FilaNpDB, v: VerificacionEliminada, o: { usuario: string; motivo: string | null; alerta: string | null; recorte: string | null; avisar: AvisarFn }): Promise<"eliminada" | "sigue" | "dudosa"> {
  if (v.estado === "dudosa") return "dudosa"
  const ahora = new Date().toISOString()
  const ref = refDe(np.scheduled_dispatch_id)
  const ajustes = (await leer<{ id: string; estado: string; paso: string | null; scheduled_dispatch_id: string | null }>(sb.from("zomatik_np_ajustes").select("id, estado, paso, scheduled_dispatch_id").eq("np_id", np.id).eq("estado", "revisar"))).filter((a) => esSinUso(a.paso))
  const npEn = (cambios: Record<string, unknown>) => sb.from("zomatik_np").update({ ...cambios, en_curso_desde: null, proximo_intento: null, updated_at: ahora } as never).eq("id", np.id).eq("estado", "revisar").eq("paso", PASO_ELIMINAR_ENVIADO).select("id")
  if (v.estado === "eliminada") {
    // Primero los usos (foto 0: no tuvo remitos) y el ajuste; la NP, al final: un corte en el medio lo retoma la recuperación
    await desvincularDeAnulada(sb, np, (await usosDe(sb, "np_id", [np.id])).filter((u) => u.activo), "NP eliminada en Zomatik")
    const mensaje = msjEliminada(hoyAR())
    for (const a of ajustes) {
      const { error } = await sb.from("zomatik_np_ajustes").update({ estado: "nada", paso: PASO_ELIMINADA, mensaje, resuelto_por: o.usuario, resuelto_motivo: o.motivo, ok_at: ahora, proximo_intento: null, en_curso_desde: null, updated_at: ahora } as never).eq("id", a.id).eq("estado", "revisar")
      if (error) throw error
    }
    const { error } = await npEn({ estado: "anulada", paso: PASO_ELIMINADA, saldo_decision: "cerrada", saldo_mensaje: mensaje, mensaje })
    if (error) throw error
    await actividadNp(sb, { usuario: o.usuario, action: "borrar", pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": `NP eliminada en Zomatik: ${np.numero}`, ...(o.motivo ? { Motivo: o.motivo } : {}), "Cómo se confirmó": v.motivo, Marca: np.marca, ...(o.recorte ? { "Respuesta de Zomatik (recorte)": o.recorte } : {}) } })
    return "eliminada"
  }
  // Sigue en Zomatik: vuelve a estar como una NP "ok" (la de un cancelado queda en "NP con saldo"; no se vacía sola)
  const mensaje = msjNoLaElimino(o.alerta)
  const { data, error } = await npEn({ estado: "ok", paso: PASO_AUTORIZADA, saldo_decision: null, mensaje: null })
  if (error) throw error
  if (!((data as unknown[]) || []).length) return "dudosa"
  for (const a of ajustes) await sb.from("zomatik_np_ajustes").update({ paso: PASO_NP_SIN_USO_FALLO, mensaje, updated_at: ahora } as never).eq("id", a.id).eq("estado", "revisar")
  await actividadNp(sb, { usuario: o.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": `Zomatik no eliminó la ${np.numero}`, Mensaje: mensaje, "Cómo se confirmó": v.motivo, Marca: np.marca, ...(o.recorte ? { "Respuesta de Zomatik (recorte)": o.recorte } : {}) } })
  const r = await o.avisar(sb, `Zomatik no eliminó la ${np.numero} · ${ref}`, [ref, mensaje, "No se vuelve a probar sola.", `Marca: ${np.marca}`, ...(o.recorte ? [`Respuesta de Zomatik (recorte): ${o.recorte}`] : [])])
  if (!r.enviado) console.error("[zomatik-eliminar] aviso:", r.motivo)
  return "sigue"
}

// ---------------------------------------------------------------------------
// El turno del robot
// ---------------------------------------------------------------------------

/** Corre `f` con el turno del robot (una sola sesión a la vez). null si está ocupado. */
async function conTurno<T>(sb: SB, usuario: string, inicio: number, f: (renovar: () => Promise<void>) => Promise<T>): Promise<T | null> {
  const quien = `eliminar·${usuario}·${inicio.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
  const { data: turno, error } = await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  if (error) throw error
  if (turno !== true) return null
  let ultima = Date.now()
  try {
    return await f(async () => {
      if (Date.now() - ultima < 10_000) return
      ultima = Date.now()
      await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
    })
  } finally {
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien })
  }
}

// ---------------------------------------------------------------------------
// Recuperación: después de un corte, solo leer
// ---------------------------------------------------------------------------

/** Quién la mandó a eliminar (quedó en la NP al bloquearla) y el motivo que escribió (en Actividad). Nunca tira. */
async function quienMando(sb: SB, np: FilaNpDB): Promise<{ usuario: string | null; motivo: string | null }> {
  try {
    const [x] = await leer<{ saldo_decision_por: string | null }>(sb.from("zomatik_np").select("id, saldo_decision_por").eq("id", np.id))
    const act = await leer<{ details: Record<string, unknown> | null; created_at: string }>(sb.from("activity_log").select("details, created_at").eq("entity", "zomatik_np").eq("details->>Marca", np.marca).order("created_at", { ascending: false }).limit(20))
    const mandada = act.filter((a) => String(a.details?.["Qué pasó"] ?? "").startsWith(QUE_SE_MANDA)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]
    return { usuario: x?.saldo_decision_por ?? null, motivo: typeof mandada?.details?.Motivo === "string" ? mandada.details.Motivo : null }
  } catch (e) {
    console.error("[zomatik-eliminar] quién la mandó", np.id, (e as Error)?.message)
    return { usuario: null, motivo: null }
  }
}

/**
 * Las NP que quedaron en `eliminar_enviado` hace más de 3 min: se lee en Zomatik y se resuelve. NUNCA manda nada (usa solo
 * el navegador de lectura) y corre aunque la llave esté apagada. A las 6 lecturas que no se entienden, la mira una persona.
 */
export async function recuperarEliminaciones(o: { usuario: string; inicio: number; sb?: SB; dep?: DependenciasEliminar }): Promise<{ id: string; estado: string }[]> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_ELIMINAR
  const avisar = dep.avisarError ?? avisarErrorZomatik
  const limite = Date.now() - MIN_RECUPERAR_ELIMINAR * 60_000
  const nps = (await leer<FilaNpDB>(sb.from("zomatik_np").select(COLUMNAS_NP).eq("estado", "revisar").eq("paso", PASO_ELIMINAR_ENVIADO).order("updated_at").limit(5)))
    .filter((x) => x.zomatik_codigo && x.numero && (!x.en_curso_desde || Date.parse(x.en_curso_desde) <= limite))
  if (!nps.length) return []
  const hechas = await conTurno(sb, o.usuario, o.inicio, async (renovar) => {
    const out: { id: string; estado: string }[] = []
    for (const np of nps) {
      if (!quedaTiempo(o.inicio, Date.now())) break
      const v = await verificar(dep, { codigo: Number(np.zomatik_codigo), numero: np.numero!, marca: np.marca }, renovar)
      const quien = await quienMando(sb, np)
      const estado = await resolver(sb, np, v, { usuario: quien.usuario ?? o.usuario, motivo: quien.motivo, alerta: null, recorte: null, avisar })
      if (estado === "dudosa") {
        const n = Number(np.intentos || 0) + 1
        const fin = n >= MAX_LECTURAS_ELIMINAR
        const { data } = await sb.from("zomatik_np").update({ intentos: n, updated_at: new Date().toISOString(), ...(fin ? { paso: PASO_ELIMINAR_DUDOSA, en_curso_desde: null, mensaje: MSJ_ELIMINAR_DUDOSA } : { en_curso_desde: new Date().toISOString() }) } as never).eq("id", np.id).eq("estado", "revisar").eq("paso", PASO_ELIMINAR_ENVIADO).select("id")
        if (fin && ((data as unknown[]) || []).length) {
          const r = await avisar(sb, `NP para revisar: ${np.numero} (eliminar)`, [refDe(np.scheduled_dispatch_id), MSJ_ELIMINAR_DUDOSA, `Última lectura: ${v.motivo}`, "Si sigue en Zomatik, en Vínculos (NP automática) tocá «Está bien así».", `Marca: ${np.marca}`])
          if (!r.enviado) console.error("[zomatik-eliminar] aviso:", r.motivo)
          await actividadNp(sb, { usuario: o.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: refDe(np.scheduled_dispatch_id), detalle: { "Qué pasó": MSJ_ELIMINAR_DUDOSA, NP: np.numero, "Última lectura": v.motivo, Marca: np.marca } })
        }
      }
      out.push({ id: np.id, estado })
    }
    return out
  })
  return hechas ?? []
}

// ---------------------------------------------------------------------------
// Automático: una NP por pasada, con la llave de la planta
// ---------------------------------------------------------------------------

type AjusteSinUso = { id: string; np_id: string; plant_id: string; scheduled_dispatch_id: string | null; intentos: number | null; estado: string; paso: string | null; created_at: string }

/**
 * Elimina UNA NP sin uso (la más vieja que se puede según la base). Con la llave apagada no abre Zomatik. Lo que no cumple
 * en la base se deja igual y se vuelve a mirar; lo que Zomatik dice que no, a `_FALLO` (no vuelve a probar sola).
 */
export async function eliminarSinUso(o: { usuario: string; inicio: number; sb?: SB; dep?: DependenciasEliminar }): Promise<{ id: string; estado: string; mensaje: string } | null> {
  const sb = o.sb ?? sbServicio()
  if (!quedaTiempo(o.inicio, Date.now())) return null
  const plantas: string[] = []
  for (const p of Object.values(await plantasNp(sb))) if (p.zomatik_np_activo && (await llavePrendida(sb, p.id))) plantas.push(p.id)
  if (!plantas.length) return null
  // Las que hace más tiempo que no se miran (`updated_at`): cada una se marca como mirada, así 20 que no pasan nunca (o
  // que nunca llegan a mandarse) no tapan a las demás
  const pedir = (conOrigen: boolean) => {
    const q = sb.from("zomatik_np_ajustes").select("id, np_id, plant_id, scheduled_dispatch_id, intentos, estado, paso, created_at").in("plant_id", plantas).eq("estado", "revisar").eq("paso", PASO_NP_SIN_USO)
    return (conOrigen ? q.eq("origen", ORIGEN_FINALIZAR) : q).order("updated_at").limit(20)
  }
  let { data, error } = await pedir(true)
  if (error && (error as { code?: string }).code === "42703") ({ data, error } = await pedir(false))
  if (error) throw error
  let elegido: AjusteSinUso | null = null
  const filas = ((data as unknown as AjusteSinUso[]) || []).sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)))
  for (const a of filas) {
    if (!quedaTiempo(o.inicio, Date.now())) return null
    // Mirada ANTES de nada: aunque el robot esté ocupado, no alcance el tiempo, cambie o falle, la próxima empieza por otra
    const { error: et } = await sb.from("zomatik_np_ajustes").update({ updated_at: new Date().toISOString() } as never).eq("id", a.id).eq("estado", "revisar").eq("paso", PASO_NP_SIN_USO)
    if (et) throw et
    const b = await leerBase(sb, a.np_id)
    if (b && puedeEliminarse(b.datos, { desde: "sin_uso", auto: true, ajusteId: a.id }).ok) {
      elegido = a
      break
    }
  }
  if (!elegido) return null
  const a = elegido
  const r = await conTurno(sb, o.usuario, o.inicio, (renovar) => eliminarNp(sb, a.np_id, { desde: "sin_uso", modo: "llave", auto: true, ajusteId: a.id, usuario: o.usuario, inicio: o.inicio, renovar, dep: o.dep }))
  if (!r) return null
  const ahora = new Date().toISOString()
  const guardar = (cambios: Record<string, unknown>) => sb.from("zomatik_np_ajustes").update({ ...cambios, updated_at: ahora } as never).eq("id", a.id).eq("estado", "revisar").eq("paso", PASO_NP_SIN_USO)
  if (r.estado === "no_cumple" && !r.enBase) await guardar({ paso: PASO_NP_SIN_USO_FALLO, mensaje: `No se eliminó en Zomatik: ${r.mensaje}. Revisala.` })
  if (r.estado === "ilegible") {
    const n = Number(a.intentos || 0) + 1
    await guardar({ intentos: n, ...(n >= MAX_LECTURAS_ELIMINAR ? { paso: PASO_NP_SIN_USO_FALLO, mensaje: `No se pudo leer en Zomatik para eliminarla (${r.mensaje}). Revisala.` } : {}) })
  }
  return { id: a.np_id, estado: r.estado, mensaje: r.mensaje }
}

// ---------------------------------------------------------------------------
// El botón de un gerencial
// ---------------------------------------------------------------------------

const uuid = (s: unknown) => (typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s) ? s : null)

/**
 * POST /api/zomatik/np {accion: "eliminar", np_id, ajuste_id, motivo, numero}: un gerencial elimina UNA NP sin uso, con el
 * número repetido. Corre dentro del request y no se reintenta nada después. Nada de lo que escribe va a Zomatik.
 */
export async function pedirEliminar(u: UsuarioPermisos, body: Record<string, unknown> | null | undefined, o: { inicio: number; sb?: SB; dep?: DependenciasEliminar }): Promise<{ status: number; json: Record<string, unknown> }> {
  const mal = (status: number, error: string) => ({ status, json: { error } })
  if (tipoDe(u) !== "gerencial") return mal(403, "Lo elimina un gerencial.")
  const npId = uuid(body?.np_id)
  const ajusteId = uuid(body?.ajuste_id)
  const motivo = String(body?.motivo ?? "").trim().slice(0, 300)
  if (!npId || !ajusteId) return mal(400, "Faltan datos")
  if (motivo.replace(/\s/g, "").length < 5) return mal(400, "Contá por qué se elimina.")
  const sb = o.sb ?? sbServicio()
  const [np] = await leer<{ id: string; numero: string | null }>(sb.from("zomatik_np").select("id, numero").eq("id", npId))
  if (!np || !mismoNumero(body?.numero, np.numero)) return mal(400, "El número no es el de la NP.")
  const [a] = await leer<{ id: string; np_id: string; estado: string; paso: string | null }>(sb.from("zomatik_np_ajustes").select("id, np_id, estado, paso").eq("id", ajusteId))
  if (!a || a.np_id !== npId || a.estado !== "revisar" || !esSinUso(a.paso)) return mal(409, "La NP ya no está sin uso para revisar. Actualizá la pantalla.")
  const usuario = u?.name || "gerencial"
  const r = await conTurno(sb, usuario, o.inicio, (renovar) => eliminarNp(sb, npId, { desde: "sin_uso", modo: "manual", auto: false, ajusteId, usuario, motivo, inicio: o.inicio, renovar, dep: o.dep }))
  if (!r) return mal(503, "Zomatik está ocupado. Probá en un minuto.")
  if (r.estado === "eliminada") return { status: 200, json: { ok: true, estado: r.estado, mensaje: `${np.numero} eliminada en Zomatik.` } }
  if (r.estado === "dudosa") return { status: 202, json: { ok: false, estado: r.estado, mensaje: "Se mandó pero falta confirmar: en unos minutos aparece." } }
  if (r.estado === "sigue") return mal(409, r.mensaje)
  if (r.estado === "ilegible" || r.estado === "sin_tiempo") return mal(503, "No se pudo leer en Zomatik. No se tocó.")
  return mal(409, `No se eliminó: ${r.mensaje}.`)
}
