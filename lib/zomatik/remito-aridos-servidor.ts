/**
 * Zomatik · NP de áridos, fase 2: el remito en Zomatik de cada salida (docs/specs/2026-12-03-np-aridos.md, 9.3). SOLO
 * servidor (rutas de app/api y la pasada).
 *
 *   procesarRemitosAridos  con el turno del robot (el mismo que la NP, Z1 y la lectura): toma las salidas 'pendiente'
 *                          (las vencidas, o una sola con «Remitir ahora») y hace su remito (`generarRemitoArido`). Cada
 *                          paso se guarda solo si la salida sigue 'generando'; el número del remito se guarda ANTES de
 *                          grabar. Un corte después de Grabar: el próximo intento busca por número y marca.
 *   remitirAhora           «Remitir ahora» de una salida: la que frenó ANTES de grabar (o en error) vuelve a 'pendiente'.
 *
 * LLAVE PROPIA: `zomatik_np_config.remitir_aridos_activo` (APAGADA por defecto) y además `aridos_activo`.
 * `llaveRemitoArido()` es el único lugar que arma la llave que pide `navegadorZ1()` para estos remitos.
 * Sin la migración 202612041800 (no existe `remito_estado`): no hace nada.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { navegadorZ1, mensajeZomatik } from "@/lib/zomatik/cliente"
import { actividadNp, avisarErrorZomatik, avisarGerenciales, esFallaDeAcceso } from "@/lib/zomatik/np-servidor"
import { hoyAR, quedaTiempo } from "@/lib/zomatik/np"
import { MAX_SIN_STOCK, type RemitoNuestro } from "@/lib/zomatik/z1"
import { elegirNumeroRemito, errorInterno, type LlaveZ1, type ResultadoZ1 } from "@/lib/zomatik/z1-robot"
import type { NavegadorNp } from "@/lib/zomatik/np-robot"
import { generarRemitoArido, type ResultadoRemitoArido } from "@/lib/zomatik/remito-aridos-robot"
import { MSJ_REMITO_ARIDOS, PASOS_ANTES_DE_GRABAR, PASOS_REMITO_GRABADO, controlPrecio, observacionesArido, type ControlPrecio } from "@/lib/zomatik/remito-aridos"
import { tTxt } from "@/lib/zomatik/np-aridos"

type SB = ReturnType<typeof sbServicio>

export type ConfigRemitoArido = { plant_id: string; deposito: number | null; aridos_activo: boolean; remitir_aridos_activo: boolean }

/** Config por planta. Sin la columna (42703) u otro error: vacío (todo apagado). */
export async function configRemitoArido(sb: SB): Promise<Record<string, ConfigRemitoArido>> {
  const { data, error } = await sb.from("zomatik_np_config").select("plant_id, deposito, aridos_activo, remitir_aridos_activo")
  if (error) return {}
  return Object.fromEntries(((data as ConfigRemitoArido[]) || []).map((c) => [c.plant_id, c]))
}

/** El ÚNICO lugar que arma la llave del remito de áridos: las dos llaves de la planta prendidas y su depósito. */
export function llaveRemitoArido(c: ConfigRemitoArido | undefined): LlaveZ1 | null {
  return c?.aridos_activo === true && c.remitir_aridos_activo === true && Number(c.deposito) > 0 ? { remitir: true, plantId: c.plant_id } : null
}

export type SalidaRemitoDB = {
  id: string; np_id: string; plant_id: string; fecha: string; patente: string | null; marca: string | null; comprobante: "7" | "19" | null
  remito_estado: string; remito_numero: string | null; remito_codigo: number | null; paso: string | null; mensaje: string | null
  intentos: number; proximo_intento: string | null; en_curso_desde: string | null; sin_stock: number | null; created_at: string; anulada_at: string | null
}
const COLUMNAS_SALIDA =
  "id, np_id, plant_id, fecha, patente, marca, comprobante, remito_estado, remito_numero, remito_codigo, paso, mensaje, intentos, proximo_intento, en_curso_desde, sin_stock, created_at, anulada_at"

export type DependenciasRemitoArido = {
  navegador: (llave: LlaveZ1) => Promise<NavegadorNp>
  robot: { generarRemitoArido: typeof generarRemitoArido; elegirNumeroRemito: typeof elegirNumeroRemito }
  avisar: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
  avisarError: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
}
export const DEPENDENCIAS_REMITO_ARIDO: DependenciasRemitoArido = {
  navegador: navegadorZ1, robot: { generarRemitoArido, elegirNumeroRemito }, avisar: avisarGerenciales, avisarError: avisarErrorZomatik,
}

const despuesDe = (min: number) => new Date(Date.now() + min * 60_000).toISOString()
const faltaColumna = (e: unknown) => ["42703", "42P01", "PGRST204", "PGRST205"].includes(String((e as { code?: string } | null)?.code || ""))

class Cambio extends Error {
  name = "Cambio"
}

/** Guarda solo si la salida sigue 'generando' (si otro proceso la cambió, no se pisa). */
async function guardarSi(sb: SB, id: string, cambios: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await sb.from("zomatik_np_arido_salida").update({ ...cambios, updated_at: new Date().toISOString() } as never).eq("id", id).eq("remito_estado", "generando").select("id")
  if (error) throw error
  return ((data as unknown[]) || []).length > 0
}

/**
 * Los remitos de la NP que no son "a mano": los que grabó el sistema para OTRAS salidas de la misma NP (ok, o con el
 * número guardado en un paso de Grabar) y los que la NP ya tenía cuando se trajo (`remitos_previos`).
 */
async function remitosNuestros(sb: SB, npId: string, salidaId: string, previos: string[] | null): Promise<RemitoNuestro[]> {
  const { data, error } = await sb.from("zomatik_np_arido_salida").select("id, remito_estado, remito_numero, remito_codigo, comprobante, paso").eq("np_id", npId)
  if (error) throw error
  const filas = ((data as { id: string; remito_estado: string; remito_numero: string | null; remito_codigo: number | null; comprobante: "7" | "19" | null; paso: string | null }[]) || [])
    .filter((x) => x.id !== salidaId && x.remito_numero && (x.remito_estado === "ok" || x.remito_estado === "a_mano" || PASOS_REMITO_GRABADO.includes(x.paso || "")))
  return [
    // Los «a mano» confirmados por un gerencial (`remito_arido_a_mano`) también son conocidos (pueden ser varios, con coma)
    ...filas.flatMap((x) => String(x.remito_numero).split(",").map((n) => n.trim()).filter(Boolean).map((numero) => ({ numero, codigo: x.remito_estado === "a_mano" ? null : x.remito_codigo, comprobante: x.comprobante }))),
    ...(previos || []).map((numero) => ({ numero, codigo: null })),
  ]
}

export type ResultadoRemitosAridos = { ocupado?: boolean; sinTiempo?: boolean; hechas: { id: string; estado: string; mensaje: string | null }[] }

export async function procesarRemitosAridos(o: { usuario: string; inicio: number; salidaId?: string | null; sb?: SB; dep?: DependenciasRemitoArido }): Promise<ResultadoRemitosAridos> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_REMITO_ARIDO
  if (!quedaTiempo(o.inicio, Date.now())) return { sinTiempo: true, hechas: [] }
  const cfg = await configRemitoArido(sb)
  const plantas = Object.values(cfg).filter((c) => llaveRemitoArido(c)).map((c) => c.plant_id)
  if (!plantas.length) return { hechas: [] }

  // Las salidas a remitir: las vencidas (y las 'generando' colgadas), o una sola con «Remitir ahora»
  const ahora = new Date().toISOString()
  const base = () => sb.from("zomatik_np_arido_salida").select(COLUMNAS_SALIDA).in("plant_id", plantas).is("anulada_at", null).order("created_at").limit(20)
  const partes = await Promise.all(
    o.salidaId
      ? [base().eq("id", o.salidaId).in("remito_estado", ["pendiente", "generando"])]
      : [base().eq("remito_estado", "pendiente").lte("proximo_intento", ahora), base().eq("remito_estado", "generando")],
  )
  const porId = new Map<string, SalidaRemitoDB>()
  for (const p of partes) {
    if (p.error) {
      if (faltaColumna(p.error)) return { hechas: [] }
      throw p.error
    }
    for (const s of (p.data as unknown as SalidaRemitoDB[]) || []) porId.set(s.id, s)
  }
  const lista = [...porId.values()]
    .filter((s) => (s.remito_estado === "generando" ? !!s.en_curso_desde && Date.now() - Date.parse(s.en_curso_desde) > 3 * 60_000 : true))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  if (!lista.length) return { hechas: [] }

  const quien = `aridos-remito·${o.usuario}·${o.inicio.toString(36)}`
  const { data: turno, error: et } = await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  if (et) throw et
  if (turno !== true) return { ocupado: true, hechas: [] }
  let ultima = Date.now()
  const renovar = async () => {
    if (Date.now() - ultima < 10_000) return
    ultima = Date.now()
    await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  }
  const hechas: ResultadoRemitosAridos["hechas"] = []
  const navs = new Map<string, NavegadorNp>()
  try {
    for (const s of lista) {
      if (!quedaTiempo(o.inicio, Date.now())) break
      const c = cfg[s.plant_id]
      const llave = llaveRemitoArido(c)
      if (!llave || !c?.deposito) continue
      const { data: tom, error: e1 } = await sb.rpc("zomatik_arido_remito_tomar", { p_id: s.id, p_desde: ["pendiente"] })
      if (e1) throw e1
      const t = (tom as { salida_id: string; estado_anterior: string; paso_anterior: string | null }[] | null)?.[0]
      if (!t) continue
      const cortado = PASOS_REMITO_GRABADO.includes(t.paso_anterior || "") || (t.estado_anterior === "generando" && !!s.remito_numero)

      // La NP y los renglones de la salida
      const { data: npData, error: eN } = await sb.from("zomatik_np_arido").select("id, numero, zomatik_codigo, cliente_nombre, remitos_previos").eq("id", s.np_id).maybeSingle()
      if (eN) throw eN
      const np = npData as { id: string; numero: string; zomatik_codigo: number; cliente_nombre: string | null; remitos_previos: string[] | null } | null
      const { data: srData, error: eS } = await sb.from("zomatik_np_arido_salida_renglon").select("renglon_id, kg, precio_t").eq("salida_id", s.id)
      if (eS) throw eS
      const sr = (srData as { renglon_id: string; kg: number | string; precio_t: number | string | null }[]) || []
      const { data: rgData, error: eR } = sr.length
        ? await sb.from("zomatik_np_arido_renglon").select("id, articulo_codigo, articulo_nombre").in("id", sr.map((x) => x.renglon_id))
        : { data: [], error: null }
      if (eR) throw eR
      const rg = new Map(((rgData as { id: string; articulo_codigo: number; articulo_nombre: string }[]) || []).map((x) => [x.id, x]))
      const renglones = sr.map((x) => ({ articuloCodigo: Number(rg.get(x.renglon_id)?.articulo_codigo), articuloNombre: rg.get(x.renglon_id)?.articulo_nombre || "", toneladas: Math.round(Number(x.kg)) / 1000, precio_t: x.precio_t === null ? null : Number(x.precio_t) }))
      const ref = np?.numero || "NP de áridos"
      const detalle = renglones.map((x) => `${x.articuloNombre} ${tTxt(x.toneladas)} t`).join(" · ")
      const lineas = (m: string | null) => [`${ref}${np?.cliente_nombre ? ` · ${np.cliente_nombre}` : ""} · salida del ${s.fecha}${s.patente ? ` · ${s.patente}` : ""}`, `Materiales: ${detalle}`, `Mensaje: ${m || "(sin mensaje)"}`, `Marca: ${s.marca || "?"}`]
      const act = (detalleAct: Record<string, unknown>, action: "crear" | "editar" = "editar") =>
        actividadNp(sb, { usuario: o.usuario, action, pedidoId: null, plantId: s.plant_id, referencia: ref, detalle: { ...detalleAct, Materiales: detalle, Marca: s.marca } })

      const alPaso = async (paso: string, extra?: Record<string, unknown>) => {
        await renovar()
        const cambios: Record<string, unknown> = { paso }
        if (extra?.numero) cambios.remito_numero = extra.numero
        if (!(await guardarSi(sb, s.id, cambios))) throw new Cambio("La salida cambió mientras se remitía")
      }
      const terminar = async (res0: ResultadoZ1) => {
        const sinStock = res0.sinStock ? (Number(s.sin_stock) || 0) + 1 : 0
        const res: ResultadoZ1 = res0.sinStock && sinStock >= MAX_SIN_STOCK
          ? { ...res0, estado: "revisar", reintentar: false, aviso: "Remito de áridos sin stock en Zomatik", mensaje: MSJ_REMITO_ARIDOS.sin_stock_tope((res0.mensaje || "").replace(/\s*Se reintenta\.\s*$/, ""), sinStock) }
          : res0
        const guardo = await guardarSi(sb, s.id, {
          remito_estado: res.estado, en_curso_desde: null, mensaje: res.mensaje, paso: res.paso, sin_stock: sinStock,
          proximo_intento: res.estado === "pendiente" || res.reintentar ? despuesDe(10) : null,
          ...(res.olvidarNumero ? { remito_numero: null } : {}),
        })
        await act({ "Qué pasó": "Remito de áridos: no salió en Zomatik", Mensaje: res.mensaje, Paso: res.paso, ...(res.recorte ? { "Respuesta de Zomatik (recorte)": res.recorte } : {}) })
        if (guardo && res.estado === "revisar") await dep.avisar(sb, res.aviso || `Remito de áridos para revisar · ${ref}`, lineas(res.mensaje))
        if (guardo && res.estado === "error" && t.estado_anterior !== "error")
          await dep.avisarError(sb, `Zomatik: no salió el remito de áridos · ${ref}`, [...lineas(res.mensaje), `Paso: ${res.paso}`, ...(res.recorte ? [`Respuesta de Zomatik (recorte): ${res.recorte}`] : [])])
        hechas.push({ id: s.id, estado: res.estado, mensaje: res.mensaje })
      }

      try {
        if (!np?.zomatik_codigo || !s.marca || !s.comprobante || !renglones.length || renglones.some((x) => !x.articuloCodigo)) {
          await terminar({ estado: "error", mensaje: "A la salida le faltan datos para el remito (NP, marca o materiales). No se grabó nada.", paso: "inicio" })
          continue
        }
        let nav = navs.get(s.plant_id)
        if (!nav) {
          nav = await dep.navegador(llave)
          navs.set(s.plant_id, nav)
        }
        // El número: el que ya se eligió (y se guardó) o el más alto del talonario + 1
        let numero = s.remito_numero ? s.remito_numero.replace(/^RM2?\s+/i, "") : null
        if (!numero) {
          const el = await dep.robot.elegirNumeroRemito(nav, s.comprobante, { hoy: hoyAR(), alPaso })
          if (el.estado !== "ok" || !el.numero) {
            await terminar(el)
            continue
          }
          numero = el.numero
          await alPaso("numero_elegido", { numero })
        }
        const obs = observacionesArido(s.marca, { patente: s.patente, cliente: np.cliente_nombre })
        const rm: ResultadoRemitoArido = await dep.robot.generarRemitoArido(nav, {
          marca: s.marca, npCodigo: np.zomatik_codigo, comprobante: s.comprobante, deposito: Number(c.deposito), fecha: String(s.fecha),
          renglones: renglones.map(({ articuloCodigo, articuloNombre, toneladas }) => ({ articuloCodigo, articuloNombre, toneladas })),
          patente: s.patente, observaciones: obs.observaciones, observacionesimp: obs.observacionesimp, numero, lote: np.cliente_nombre,
          buscarAntes: cortado, nuestros: await remitosNuestros(sb, np.id, s.id, np.remitos_previos),
        }, { hoy: hoyAR(), alPaso })

        if (rm.aMano?.length) {
          const m = MSJ_REMITO_ARIDOS.a_mano(rm.aMano)
          if (!(await guardarSi(sb, s.id, { remito_estado: "a_mano", remito_numero: null, en_curso_desde: null, mensaje: m, paso: "remito_a_mano", proximo_intento: null })))
            throw new Cambio("La salida cambió mientras se remitía")
          await act({ "Qué pasó": "Remito de áridos: la NP tiene remitos a mano", Mensaje: m })
          await dep.avisar(sb, `Remito de áridos a mano · ${ref}`, lineas(m))
          hechas.push({ id: s.id, estado: "a_mano", mensaje: m })
          continue
        }
        if (rm.estado !== "ok") {
          await terminar(rm)
          continue
        }
        // Control de precio (9.4 paso 3): el remito ya salió; si difiere, aviso a los gerenciales (sin montos)
        const control: ControlPrecio = rm.costos ? controlPrecio(renglones.map((x) => ({ precio_t: x.precio_t, costo: rm.costos![x.articuloCodigo] ?? null }))) : "sin_control"
        const guardoOk = await guardarSi(sb, s.id, { remito_estado: "ok", remito_numero: rm.numero, remito_codigo: rm.codigo, en_curso_desde: null, mensaje: null, paso: "ok", ok_at: new Date().toISOString(), proximo_intento: null, sin_stock: 0, precio_control: control })
        if (!guardoOk) {
          // El remito YA está en Zomatik pero la salida cambió mientras tanto (anulada, tomada por otro): no se pierde
          // el número. Queda en Actividad y en el log para revisarla a mano.
          const m = MSJ_REMITO_ARIDOS.ok_sin_guardar(rm.numero || "?")
          console.error("[zomatik-np-aridos] remito hecho sin poder guardarlo", s.id, rm.numero)
          await act({ "Qué pasó": "Remito de áridos hecho en Zomatik, pero la salida cambió: revisala", Remito: rm.numero, Mensaje: m })
          hechas.push({ id: s.id, estado: "cambió", mensaje: m })
          continue
        }
        await act({ "Qué pasó": `Remito de áridos en Zomatik: ${rm.numero}`, NP: ref, ...(s.patente ? { Patente: s.patente } : {}), "Control de precio": control === "ok" ? "Igual a la NP" : control === "distinto" ? "Distinto (aviso a gerenciales)" : "Sin control" }, "crear")
        if (control === "distinto") {
          const distintos = renglones.filter((x) => x.precio_t !== null && rm.costos![x.articuloCodigo] !== null && Math.abs(Number(x.precio_t) - Number(rm.costos![x.articuloCodigo])) > 0.01).map((x) => x.articuloNombre)
          await dep.avisar(sb, `Precio distinto en la NP de áridos · ${ref}`, lineas(MSJ_REMITO_ARIDOS.precio_distinto(distintos)))
        }
        hechas.push({ id: s.id, estado: "ok", mensaje: rm.numero ?? null })
      } catch (e) {
        if (e instanceof Cambio) {
          hechas.push({ id: s.id, estado: "cambió", mensaje: e.message })
          continue
        }
        const m = errorInterno(e) ?? mensajeZomatik(e)
        await guardarSi(sb, s.id, { remito_estado: "pendiente", en_curso_desde: null, mensaje: m, proximo_intento: despuesDe(10) }).catch(() => false)
        hechas.push({ id: s.id, estado: "pendiente", mensaje: m })
        if (esFallaDeAcceso(e) || /sesi[oó]n|entrar a Zomatik|login|ZOMATIK_USER/i.test(m)) break
      }
    }
  } finally {
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien })
  }
  return { hechas }
}

/**
 * «Remitir ahora» de una salida: si frenó ANTES de grabar ('revisar' en un paso previo a Grabar, o 'error'), vuelve a
 * 'pendiente' ya. Una 'pendiente' adelanta su próximo intento. Las demás no se tocan (ok, a_mano, no_va, generando, o
 * 'revisar' después de un Grabar: eso se mira en Zomatik).
 */
export async function remitirAhora(o: { salidaId: string; usuario: string; sb?: SB }): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.from("zomatik_np_arido_salida").select(COLUMNAS_SALIDA).eq("id", o.salidaId).maybeSingle()
  if (error) {
    if (faltaColumna(error)) return { ok: false, error: "Falta la migración del remito de áridos: avisale a Bautista.", status: 409 }
    throw error
  }
  const s = data as unknown as SalidaRemitoDB | null
  if (!s || s.anulada_at) return { ok: false, error: "La salida no existe o está anulada.", status: 404 }
  const cfg = await configRemitoArido(sb)
  if (!llaveRemitoArido(cfg[s.plant_id])) return { ok: false, error: "El remito automático de áridos está apagado en esta planta.", status: 409 }
  const vuelve = s.remito_estado === "error" || (s.remito_estado === "revisar" && PASOS_ANTES_DE_GRABAR.includes(s.paso || "inicio")) || s.remito_estado === "pendiente"
  if (!vuelve) return { ok: false, error: s.remito_estado === "revisar" ? "Se cortó al grabar el remito: revisalo en Zomatik antes de reintentar." : "Esta salida no está para remitir.", status: 409 }
  const { data: tocadas, error: eU } = await sb
    .from("zomatik_np_arido_salida")
    .update({ remito_estado: "pendiente", proximo_intento: new Date().toISOString(), sin_stock: 0, updated_at: new Date().toISOString() } as never)
    .eq("id", s.id)
    .eq("remito_estado", s.remito_estado)
    .select("id")
  if (eU) throw eU
  if (!((tocadas as unknown[]) || []).length) return { ok: false, error: "La salida cambió: actualizá la pantalla.", status: 409 }
  if (s.remito_estado !== "pendiente")
    await actividadNp(sb, { usuario: o.usuario, pedidoId: null, plantId: s.plant_id, referencia: s.marca || "Remito de áridos", detalle: { "Qué pasó": "Remito de áridos: Remitir ahora", Antes: s.remito_estado, Mensaje: s.mensaje } })
  return { ok: true }
}
