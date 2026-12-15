/**
 * Zomatik · Z2 · Nota de pedido: el lado del servidor (SOLO rutas de app/api). Spec: zomatik.md, secciones 22 a 24.
 *
 *   sincronizarPedido  mira el pedido y sus NP, decide con `planificarNp` (np.ts) qué crear, vaciar o anular y lo deja
 *                      en `zomatik_np` como "pendiente" / "vaciar". No habla con Zomatik.
 *   procesarNp         toma el turno del robot (una sola sesión a la vez) y trabaja las NP pendientes con
 *                      `np-robot.ts`, guardando cada paso. Lo llaman "Programar y generar NP" (después de responder),
 *                      "Generar NP ahora" y la pasada cada 10 min.
 *
 * LLAVE: con `zomatik_np_config.activo` apagado (por defecto) no se crea ninguna NP ni se llama a Zomatik para
 * escribir: `llaveDe()` es el único lugar que arma la llave que pide `navegadorNp()`. La llave, el modo y la elección
 * del pedido (`zomatik_np_pedido`) viven en tablas que solo escribe el servidor (la clave anon no las toca).
 *
 * Tiempo: cada función de Vercel tiene 60 s. `procesarNp` mide desde que empezó el request (`inicio`) y no arranca una
 * NP si quedan menos de 30 s; el turno del robot se renueva en cada paso. Cada guardado del robot pide que la NP siga
 * "generando"/"vaciando" (si otro la cambió en el medio, no se pisa y se avisa).
 */
import { sbServicio } from "@/lib/auth/servidor"
import { CLAVE_BLOQUEO_LOGIN, discoverForm, fetchExport, navegadorLectura, navegadorNp, obtenerSesion, mensajeZomatik } from "@/lib/zomatik/cliente"
import { renglonesRemitos } from "@/lib/zomatik/parseo"
import { errorInterno } from "@/lib/zomatik/z1-robot"
import { autorizarNp, buscarNpEnZomatik, generarNp, totalesDeAjuste, vaciarNp, type DatosNp, type LecturaNp, type LlaveAjuste, type LlaveNp, type NavegadorNp, type ResultadoAutorizar, type ResultadoNp, type ServicioAjuste, type ServicioNp } from "@/lib/zomatik/np-robot"
import { MSJ_SIN_ARTICULO, MSJ_SIN_CLIENTE, SUCURSAL_REBUCRET, esFaltaDeVinculo, quedaTiempo, trabajoPendiente } from "@/lib/zomatik/np"
import { otraPlantaDelArticulo, sugerenciasArticulo, type ArticuloSug } from "@/lib/zomatik/vinculos"
import {
  MIN_REINTENTO, PASOS_GRABADA, VIGENTES, comprobanteDe, puedeEstarGrabada, comprobanteDeNumero, diaAR, esSerieRebucret, hoyAR, marcaNp, modoNp, numeroNormalizado,
  pedidoConNp, planificarNp, saldoProyectoEnUso, controlDespacho, npConSaldo, saldoNp, esNpTraida, esNpSinProgramar, msjTraidaDevolver, MSJ_TRAER, msjHaySaldo, type EstadoNp, type FilaNp, type ModoNp, type PlantaNp, type SaldoNp, type TipoNp, type UsoPlan, type UsoSaldo,
} from "@/lib/zomatik/np"
import {
  AJUSTE_EN_CURSO, EDICION_ABIERTA, MIN_JUNTAR_EDICION, MSJ_EDICION_CANCELADO, MSJ_EDICION_YA_NO_HACE_FALTA, MSJ_NP_AJUSTANDOSE, ORIGEN_FINALIZAR, ORIGEN_PEDIDO, TOL_AJUSTE,
  edicionFija, esSinUso, marcaEdicion, msjEdicionPendiente, npEditable, objetivoEdicion, type EntradaEdicion, type UsoAjuste,
} from "@/lib/zomatik/ajuste"
import { MSJ_PRECIO_BLOQUEADO, MSJ_SIN_MIGRACION_ITEMS_PEDIDO, algunaNpSalio, msjPreciosItemsNoGuardados, precioBloqueado, precioValido, textoPrecio } from "@/lib/zomatik/np"
import { MAX_ESPERA_AUTORIZAR, MSJ_NI_AUTORIZAR_NI_REMITO, intentosAutorizar, msjNiAutorizarNiRemito } from "@/lib/zomatik/np"
import { msjResumenSaldo, msjUsaEquivalente, npsParaUsar } from "@/lib/zomatik/np"
import { equivalentesDe, formulasEquivalentes, type FormulaEquiv } from "@/lib/zomatik/saldo-cliente"
import { puedeVerPrecioNp, type UsuarioPermisos } from "@/lib/permisos"
import { congelarPrecio, faltaMigracionPrecio, filaPrecio, guardarPrecio, guardarPreciosItems, guardarPrecioProyecto, hayItemsEnFila, hayPreciosItemsPedido, limpiarPrecioOtraFormula, nombreLista, precioDeNp, preciosArticulo, preciosItemsDeNp, type ArticulosItems } from "@/lib/zomatik/precio-servidor"
import { kgDeFibra, kgFibraDeMateriales, objetivoFibra, textoKg } from "@/lib/fibra"
import { candidatosAvisoNp, motivoDescarteValido, npsQueFrenan } from "@/lib/zomatik/np-aviso-saldo"
import { disponibleCon, msjActividadNuevo, msjActividadViejo, msjNoSePudoPasar, pedidoViejoSinDespachar, reservaViejaDe, type PedidoViejo, type ReservaVieja } from "@/lib/zomatik/np-reservada"
import { MSJ_SIN_PROGRAMAR, fechaParaZomatik, type DatosSinProgramarPublico } from "@/lib/zomatik/sin-programar"
import { datosParaRobotSinProgramar, datosSinProgramar, haySinProgramar, refSinProgramar, rehacerSinProgramar } from "@/lib/zomatik/sin-programar-servidor"
import { bombeoAgregable, bombeoDelPedido, bombeoParaNp, conPreciosManuales, llevaBombeo, objetivoBombeo, textoBombas, textoNum, type Agregable, type Bombeo, type ClaveServicio, type EstadoAgregar, type PedidoBombeo, type PreciosItems, type TipoBomba } from "@/lib/bombeo"

type SB = ReturnType<typeof sbServicio>

export type FilaNpDB = FilaNp & {
  scheduled_dispatch_id: string | null
  marca: string
  es_adicional: boolean
  paso: string | null
  mensaje: string | null
  numero: string | null
  zomatik_codigo: number | null
  sucursal: string | null
  disponible_m3: number | null
  intentos: number
  proximo_intento: string | null
  en_curso_desde: string | null
  created_at: string
  updated_at: string
  saldo_decision?: string | null
  saldo_mensaje?: string | null
  saldo_desde?: string | null
  fecha_zomatik?: string | null
  vendedor_usuario_id?: string | null
}

export const COLUMNAS_NP =
  "id, scheduled_dispatch_id, n, marca, tipo, es_adicional, proyecto_codigo, plant_id, client_id, formula_id, fecha, m3, estado, paso, mensaje, numero, zomatik_codigo, sucursal, disponible_m3, intentos, proximo_intento, en_curso_desde, created_at, updated_at, saldo_decision, saldo_mensaje, saldo_desde, fecha_zomatik, vendedor_usuario_id"

const COLUMNAS_PEDIDO =
  "id, status, quantity_m3, plant_id, client_id, construction_site_id, formula_id, scheduled_arrival_time, created_at, created_by, dispatched_m3"

/** `editar_activo`: llave de la edición de la NP cuando el pedido cambia de m³ (spec 2026-11-18). Sin la migración, apagada.
 *  `fibra_activo` / `fibra_articulo`: la fibra del pedido va a la NP (spec 2026-11-25). Sin la migración, apagada.
 *  `bombeo_activo` / `bombeo_m3_articulo` / `bomba_arrastre_articulo`: el bombeo del pedido va a la NP (spec 2026-12-02).
 *  Sin la migración, apagada. `bomba_pluma_articulo` (spec 2026-12-09): sin la migración, null (la pluma no va a la NP). */
export type PlantaNpDB = PlantaNp & {
  id: string; name: string; zomatik_deposito: number | null; editar_activo?: boolean; fibra_activo?: boolean; fibra_articulo?: number | null
  bombeo_activo?: boolean; bombeo_m3_articulo?: number | null; bomba_arrastre_articulo?: number | null; bomba_pluma_articulo?: number | null
}

/** ¿Falta la migración de Z2? (las rutas responden "apagado" en vez de romper). */
export const faltaMigracion = (e: unknown) => /\b(zomatik_np(_config|_pedido|_excepciones)?|zomatik_np_tomar|zomatik_robot_tomar|zomatik_robot_soltar|zomatik_np_uso|zomatik_vendedores|saldo_decision|saldo_mensaje|saldo_desde|fecha_zomatik|vendedor_usuario_id|despachado_fijo|zomatik_np_reservar|zomatik_np_devolver|zomatik_np_desvincular|codigo_sistema|disponible_m3|disponible_articulo|disponible_at|zomatik_proyecto_codigo)\b/i.test(String((e as { message?: string })?.message || ""))

// ---------------------------------------------------------------------------
// Plantas y llave
// ---------------------------------------------------------------------------

type ConfigDB = {
  plant_id: string; activo: boolean; desde: string | null; deposito: number | null; exigir_np: string | null; aviso_hasta: string | null; editar_activo?: boolean | null; fibra_activo?: boolean | null; fibra_articulo?: number | null
  bombeo_activo?: boolean | null; bombeo_m3_articulo?: number | null; bomba_arrastre_articulo?: number | null; bomba_pluma_articulo?: number | null
}

const COLUMNAS_CONFIG = "plant_id, activo, desde, deposito, exigir_np, aviso_hasta"

/**
 * Plantas con su llave (de `zomatik_np_config`; sin fila = apagada). Sin la migración: vacío (todo apagado). Sin la de
 * la edición (no existe `editar_activo`, 42703): lo de siempre, con la edición apagada.
 */
export async function plantasNp(sb: SB = sbServicio()): Promise<Record<string, PlantaNpDB>> {
  // De la más nueva a la más vieja: sin la migración de la pluma (o del bombeo, o de la fibra, o de la edición) la
  // columna no existe (42703) y se lee sin ella: esa llave queda apagada (sin la pluma, la pluma no va a la NP)
  const fibra = "editar_activo, fibra_activo, fibra_articulo"
  const bombeo = "bombeo_activo, bombeo_m3_articulo, bomba_arrastre_articulo"
  let [pl, cfg] = await Promise.all([sb.from("plants").select("id, name"), sb.from("zomatik_np_config").select(`${COLUMNAS_CONFIG}, ${fibra}, ${bombeo}, bomba_pluma_articulo`)])
  if (cfg.error && (cfg.error as { code?: string }).code === "42703") cfg = await sb.from("zomatik_np_config").select(`${COLUMNAS_CONFIG}, ${fibra}, ${bombeo}`)
  if (cfg.error && (cfg.error as { code?: string }).code === "42703") cfg = await sb.from("zomatik_np_config").select(`${COLUMNAS_CONFIG}, ${fibra}`)
  if (cfg.error && (cfg.error as { code?: string }).code === "42703") cfg = await sb.from("zomatik_np_config").select(`${COLUMNAS_CONFIG}, editar_activo`)
  if (cfg.error && (cfg.error as { code?: string }).code === "42703") cfg = await sb.from("zomatik_np_config").select(COLUMNAS_CONFIG)
  if (cfg.error) {
    if (faltaMigracion(cfg.error)) return {}
    throw cfg.error
  }
  if (pl.error) throw pl.error
  const porPlanta = new Map(((cfg.data as ConfigDB[]) || []).map((c) => [c.plant_id, c]))
  return Object.fromEntries(
    ((pl.data as { id: string; name: string }[]) || []).map((p) => {
      const c = porPlanta.get(p.id)
      return [p.id, { id: p.id, name: p.name, zomatik_np_activo: c?.activo === true, zomatik_np_desde: c?.desde ?? null, zomatik_deposito: c?.deposito ?? null, exigir_np: c?.exigir_np ?? "aviso", aviso_hasta: c?.aviso_hasta ?? null, editar_activo: c?.editar_activo === true, fibra_activo: c?.fibra_activo === true, fibra_articulo: c?.fibra_articulo ?? null,
        bombeo_activo: c?.bombeo_activo === true, bombeo_m3_articulo: c?.bombeo_m3_articulo ?? null, bomba_arrastre_articulo: c?.bomba_arrastre_articulo ?? null, bomba_pluma_articulo: c?.bomba_pluma_articulo ?? null }]
    }),
  )
}

/** El ÚNICO lugar que arma la llave para escribir en Zomatik: solo con la llave de la planta prendida en la base. */
export function llaveDe(planta: PlantaNpDB | undefined): LlaveNp | null {
  return planta?.zomatik_np_activo === true ? { activo: true, plantId: planta.id } : null
}

/**
 * El ÚNICO lugar que arma la llave del navegador del ajuste (`navegadorAjuste`) para EDITAR la NP cuando el pedido
 * cambia: la NP y la edición (`editar_activo`) prendidas en la planta. No requiere remitir ni el ajuste al finalizar.
 */
export function llaveEdicion(planta: PlantaNpDB | undefined): LlaveAjuste | null {
  return planta?.zomatik_np_activo === true && planta.editar_activo === true ? { ajustar: true, plantId: planta.id } : null
}

/** El artículo de la fibra si la llave de la fibra está prendida en la planta (con la de la NP); si no, null. */
export function fibraDe(planta: PlantaNpDB | undefined): { articulo: number } | null {
  return planta?.zomatik_np_activo === true && planta.fibra_activo === true && Number(planta.fibra_articulo) > 0 ? { articulo: Number(planta.fibra_articulo) } : null
}

/**
 * Los artículos del bombeo si la llave del bombeo está prendida en la planta (con la de la NP); si no, null. La pluma
 * (spec 2026-12-09, misma llave): null sin la migración (`bomba_pluma_articulo`): entonces un pedido con pluma no lleva
 * bombeo a la NP (D12).
 */
export function bombeoDe(planta: PlantaNpDB | undefined): { m3Articulo: number; arrastreArticulo: number; plumaArticulo: number | null } | null {
  if (planta?.zomatik_np_activo !== true || planta.bombeo_activo !== true) return null
  const m3 = Number(planta.bombeo_m3_articulo), arr = Number(planta.bomba_arrastre_articulo), plu = Number(planta.bomba_pluma_articulo)
  return m3 > 0 && arr > 0 ? { m3Articulo: m3, arrastreArticulo: arr, plumaArticulo: plu > 0 ? plu : null } : null
}

export function modoDe(planta: PlantaNpDB | undefined): ModoNp {
  return modoNp(planta, hoyAR())
}

// ---------------------------------------------------------------------------
// Actividad y avisos
// ---------------------------------------------------------------------------

/**
 * La referencia de una NP en Actividad y en los mails: «Pedido abcd1234», o «NP sin programar abcd1234» (sin pedido,
 * 08/12). Las demás sin pedido (traídas), como siempre.
 */
export const refNp = (np: { id: string; scheduled_dispatch_id: string | null; marca?: string | null }) =>
  !np.scheduled_dispatch_id && esNpSinProgramar(np.marca) ? refSinProgramar(np.id) : `Pedido ${(np.scheduled_dispatch_id || "").slice(0, 8)}`

export async function actividadNp(sb: SB, o: { usuario: string; action?: "crear" | "editar" | "borrar"; pedidoId: string | null; plantId?: string | null; referencia: string; detalle: Record<string, unknown> }) {
  try {
    const { error } = await sb.from("activity_log").insert({
      user_name: o.usuario, action: o.action || "editar", entity: "zomatik_np", entity_id: o.pedidoId, reference: o.referencia, plant_id: o.plantId ?? null, details: o.detalle,
    })
    if (error) console.error("[zomatik-np] actividad:", error.message)
  } catch (e) {
    console.error("[zomatik-np] actividad:", e)
  }
}

/** Los que autorizan y revisan (20.1.2): reciben el aviso por mail cuando una NP queda "revisar". */
export const GERENCIALES_NP = ["Bautista Caputo", "Juan Oreguy", "Fernando Maldonado"]
const FROM = process.env.REPORTE_CALIDAD_FROM || "reportes@produccionrebucret.com"
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

/** Aviso en el momento a los gerenciales (mail por Resend, como las alertas). Nunca corta la operación. */
export async function avisarGerenciales(sb: SB, titulo: string, lineas: string[]): Promise<{ enviado: boolean; motivo?: string }> {
  return mandarAviso(sb, GERENCIALES_NP, "los gerenciales no tienen mail cargado", titulo, lineas)
}

/** Quien recibe los errores del robot de Zomatik (NP, OF o remito que no salieron) para resolverlos (04/11). */
export const AVISO_ERRORES_ZOMATIK = ["Bautista Caputo"]

/**
 * Aviso de un error del robot de Zomatik, solo a Bautista (mismo mail y From que `avisarGerenciales`). El pedido ya
 * quedó guardado: el mail es para que lo resuelva. Nunca corta la operación.
 */
export async function avisarErrorZomatik(sb: SB, titulo: string, lineas: string[]): Promise<{ enviado: boolean; motivo?: string }> {
  return mandarAviso(sb, AVISO_ERRORES_ZOMATIK, "Bautista no tiene mail cargado", titulo, lineas)
}

/**
 * Quien recibe el aviso de una NP con factura al finalizar el pedido (hay que hacer la devolución a mano y ver si va
 * una nota de crédito). Decisión de Bautista del 06/11: solo Juan (sumar a alguien es una línea).
 */
export const AVISO_AJUSTE_NP = ["Juan Oreguy"]

/** Aviso a Juan de una NP con factura (docs/specs/2026-11-06-ajustar-np-al-finalizar.md, 6 y 15.6). Nunca corta la operación. */
export async function avisarAjusteNp(sb: SB, titulo: string, lineas: string[]): Promise<{ enviado: boolean; motivo?: string }> {
  return mandarAviso(sb, AVISO_AJUSTE_NP, "sin mail", titulo, lineas)
}

/** Quien recibe el aviso de una OF cuya materia prima no se pudo descontar en Zomatik (spec 2026-11-19, 3.1): Bautista y Juan. */
export const AVISO_MP_OF = ["Bautista Caputo", "Juan Oreguy"]

/** Aviso de la materia prima de una OF sin descontar (el remito del cliente no se frena). Nunca corta la operación. */
export async function avisarMpOf(sb: SB, titulo: string, lineas: string[]): Promise<{ enviado: boolean; motivo?: string }> {
  return mandarAviso(sb, AVISO_MP_OF, "sin mail", titulo, lineas)
}

async function mandarAviso(sb: SB, nombres: string[], sinMail: string, titulo: string, lineas: string[]): Promise<{ enviado: boolean; motivo?: string }> {
  try {
    if (!process.env.RESEND_API_KEY) return { enviado: false, motivo: "falta RESEND_API_KEY" }
    const { data } = await sb.from("app_users").select("name, email").eq("active", true).not("email", "is", null)
    const a = ((data || []) as { name: string; email: string }[]).filter((u) => nombres.some((n) => n.toLowerCase() === u.name.trim().toLowerCase())).map((u) => u.email)
    if (!a.length) return { enviado: false, motivo: sinMail }
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a">
      <div style="background:#b45309;color:#fff;padding:12px 16px;border-radius:8px 8px 0 0;font-weight:700">${esc(titulo)}</div>
      <div style="border:1px solid #e2e8f0;border-top:none;padding:12px 16px;border-radius:0 0 8px 8px;font-size:13px">
      ${lineas.map((l) => `<p style="margin:0 0 6px">${esc(l)}</p>`).join("")}
      <p style="font-size:11px;color:#94a3b8;margin-top:12px">Programación › NP · produccionrebucret.com</p></div></div>`
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `Rebucret - Zomatik <${FROM}>`, to: a, subject: `Rebucret · ${titulo}`, html }),
      // Que un Resend lento no se coma el tiempo del robot (la función tiene 60 s)
      signal: AbortSignal.timeout(8000),
    })
    return r.ok ? { enviado: true } : { enviado: false, motivo: `Resend respondió ${r.status}` }
  } catch (e) {
    return { enviado: false, motivo: (e as Error)?.message || "no se pudo mandar" }
  }
}

export type AvisarFn = (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>

/** Códigos de `ZomatikError` que son "no se puede entrar o hablar con Zomatik": un solo problema para todo el robot. */
const CODIGOS_ACCESO = ["sin_credenciales", "login_rechazado", "login_bloqueado", "sesion_caida", "sin_respuesta"]
export const esFallaDeAcceso = (e: unknown) => CODIGOS_ACCESO.includes(String((e as { codigo?: unknown } | null)?.codigo ?? ""))
/** ¿La excepción es de Zomatik (trae el `codigo` de `ZomatikError`) o nuestra (base, código)? */
export const esDeZomatik = (e: unknown) => typeof (e as { codigo?: unknown } | null)?.codigo === "string"
/** Tipo de una excepción, para comparar episodios: el código de `ZomatikError` o "interno" (no el texto, que cambia). */
export const tipoDeFalla = (e: unknown) => {
  const c = (e as { codigo?: unknown } | null)?.codigo
  return typeof c === "string" ? c : "interno"
}

/**
 * Clave de `integraciones`: el robot no puede entrar a Zomatik y ya se le avisó a Bautista. `valor` = desde cuándo;
 * `actualizado` = el último mail (el primero o el recordatorio de cada 24 h).
 */
export const CLAVE_AVISO_ENTRADA = "zomatik_aviso_entrada"
/** Cada cuánto se recuerda que Zomatik sigue sin dejar entrar (así la clave no queda pegada para siempre). */
export const RECORDATORIO_ENTRADA_MS = 24 * 60 * 60_000
const horaAR = (iso: string) => new Date(iso).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" })

/**
 * ¿Hay un bloqueo de login por una entrada que falló de verdad? (`zomatik_login_bloqueado`, lo graba `login()` en
 * cliente.ts). Si no está, un `login_bloqueado` es solo la espera de 10 min entre entradas del proceso: la última entrada
 * anduvo y no es una falla de entrada.
 */
async function hayBloqueoDeLogin(sb: SB): Promise<boolean> {
  const { data } = await sb.from("integraciones").select("valor").eq("clave", CLAVE_BLOQUEO_LOGIN).maybeSingle()
  const hasta = Date.parse((data as { valor?: string } | null)?.valor || "")
  return Number.isFinite(hasta) && hasta > Date.now()
}

/**
 * El robot no puede entrar a Zomatik (usuario, sesión, red): UN aviso para todo el robot (NP y Z1 juntos), no uno por
 * fila. La marca queda en `integraciones` y se borra cuando vuelve a entrar (`avisarZomatikVolvio`); si sigue más de
 * 24 h, un recordatorio y se renueva. Devuelve "enviado" (mail de ahora), "ya" (ya se había avisado) o "no" (no salió
 * el mail, o no era una falla de entrada: se vuelve a mirar en la próxima).
 */
export async function avisarFallaAcceso(sb: SB, avisar: AvisarFn, o: { que: string; mensaje: string; codigo?: string }): Promise<"enviado" | "ya" | "no"> {
  try {
    const { data } = await sb.from("integraciones").select("valor, actualizado").eq("clave", CLAVE_AVISO_ENTRADA).maybeSingle()
    const ya = data as { valor: string; actualizado: string | null } | null
    if (ya) {
      // Sigue caída: nada más, salvo el recordatorio cada 24 h (lo manda un solo proceso: el que renueva la fecha)
      const ultimo = ya.actualizado || ya.valor
      if (Date.now() - Date.parse(ultimo) <= RECORDATORIO_ENTRADA_MS) return "ya"
      const ahora = new Date().toISOString()
      const q = sb.from("integraciones").update({ actualizado: ahora } as never).eq("clave", CLAVE_AVISO_ENTRADA)
      const { data: renovada } = await (ya.actualizado ? q.eq("actualizado", ya.actualizado) : q).select("clave")
      if (!((renovada as unknown[] | null) || []).length) return "ya"
      const r = await avisar(sb, `Zomatik sigue sin dejar entrar (desde ${horaAR(ya.valor)})`, [
        `El robot no puede entrar a Zomatik desde ${horaAR(ya.valor)}.`,
        `Último intento: ${o.que}`,
        `Mensaje: ${o.mensaje}`,
        "Las NP, OF y remitos siguen pendientes. Este recordatorio llega cada 24 horas mientras siga.",
        "Si habla de usuario o clave: revisar ZOMATIK_USER / ZOMATIK_PASS en Vercel.",
      ])
      if (r.enviado) return "enviado"
      console.error("[zomatik] recordatorio de entrada:", r.motivo)
      await sb.from("integraciones").update({ actualizado: ultimo } as never).eq("clave", CLAVE_AVISO_ENTRADA).eq("actualizado", ahora) // se vuelve a probar
      return "ya"
    }
    // "Ya se intentó entrar hace menos de 10 min": si la última entrada anduvo, no es una falla (sin falso "volvió")
    if (o.codigo === "login_bloqueado" && !(await hayBloqueoDeLogin(sb))) return "no"
    const ahora = new Date().toISOString()
    // La clave es única: si otro proceso la grabó recién (23505), este no manda otro mail. Otro error: el mail va igual
    const { error } = await sb.from("integraciones").insert({ clave: CLAVE_AVISO_ENTRADA, valor: ahora, actualizado: ahora, conectado_por: "sistema" } as never)
    if (error && (error as { code?: string }).code === "23505") return "ya"
    if (error) console.error("[zomatik] no se pudo grabar la marca de entrada:", error.message)
    const r = await avisar(sb, "Zomatik: el robot no puede entrar", [
      `Desde: ${horaAR(ahora)}`,
      `Qué se estaba haciendo: ${o.que}`,
      `Mensaje: ${o.mensaje}`,
      "Las NP, OF y remitos quedan pendientes y se retoman en la próxima pasada cuando Zomatik vuelva a andar.",
      "No llegan más mails de esto mientras siga (salvo un recordatorio cada 24 horas). Cuando vuelva a entrar, llega uno corto.",
      "Si habla de usuario o clave: revisar ZOMATIK_USER / ZOMATIK_PASS en Vercel.",
    ])
    if (r.enviado) return "enviado"
    console.error("[zomatik] aviso de entrada:", r.motivo)
    if (!error) await sb.from("integraciones").delete().eq("clave", CLAVE_AVISO_ENTRADA)
    return "no"
  } catch (e) {
    console.error("[zomatik] aviso de entrada:", (e as Error)?.message)
    return "no"
  }
}

/** El robot volvió a entrar a Zomatik: si se había avisado la falla, se borra la marca y llega un mail corto. */
export async function avisarZomatikVolvio(sb: SB, avisar: AvisarFn): Promise<void> {
  try {
    const { data } = await sb.from("integraciones").delete().eq("clave", CLAVE_AVISO_ENTRADA).select("valor")
    const fila = ((data as { valor: string }[] | null) || [])[0]
    if (!fila) return
    const r = await avisar(sb, "Zomatik volvió a andar", [`El robot volvió a entrar a Zomatik (no podía desde ${horaAR(fila.valor)}).`, "Lo que quedó pendiente se retoma en la próxima pasada."])
    if (!r.enviado) console.error("[zomatik] aviso de que volvió:", r.motivo)
  } catch (e) {
    console.error("[zomatik] aviso de que volvió:", (e as Error)?.message)
  }
}

/**
 * Una falla inesperada de un botón o del robot que corre después de responder (rutas de NP y remito). Si es de entrada a
 * Zomatik, va el aviso único del robot (uno solo mientras siga). Devuelve si Bautista ya está avisado (el mail salió
 * ahora o ya se había avisado la caída). Nunca tira.
 */
export async function avisarFallaInesperada(e: unknown, titulo: string, lineas: (mensaje: string) => string[], sb?: SB): Promise<boolean> {
  try {
    const m = errorInterno(e) ?? mensajeZomatik(e)
    const s = sb ?? sbServicio()
    if (esFallaDeAcceso(e)) return (await avisarFallaAcceso(s, avisarErrorZomatik, { que: titulo, mensaje: m, codigo: tipoDeFalla(e) })) !== "no"
    const r = await avisarErrorZomatik(s, titulo, lineas(m))
    if (!r.enviado) console.error("[zomatik] aviso de la falla:", r.motivo)
    return r.enviado
  } catch (err) {
    console.error("[zomatik] aviso de la falla", (err as Error)?.message)
    return false
  }
}

/**
 * Actividad de una fila del robot (NP o remito), lo más nuevo primero. Se filtra por la marca en la base
 * (`details->>Marca`), así una marca vieja no queda afuera por otras entradas del mismo pedido.
 */
async function actividadDeFila(sb: SB, ref: string, marca: string): Promise<Record<string, unknown>[]> {
  const { data } = await sb.from("activity_log").select("details, created_at").eq("entity", "zomatik_np").eq("reference", ref).eq("details->>Marca", marca).order("created_at", { ascending: false }).limit(50)
  return ((data as { details: Record<string, unknown> | null }[] | null) || []).map((x) => x.details || {}).filter((d) => d.Marca === marca)
}

/** Lo que queda en Actividad cuando se mandó (o no) un aviso: "no" no cuenta como avisado y se vuelve a probar. */
const avisado = (r: { enviado: boolean }) => (r.enviado ? "sí" : "no")

/** "Qué pasó" de la Actividad cuando el robot se cae con una excepción (la fila vuelve a "pendiente"). */
export const QUE_CAIDA = "El robot se cayó"
/** "Qué pasó" de la Actividad cuando una fila lleva más de 1 hora pendiente (una vez por fila). */
export const QUE_PENDIENTE_LARGO = "Pendiente hace más de 1 hora"

type FilaAviso = { usuario: string; pedidoId: string | null; plantId?: string | null; ref: string; marca: string; titulo: string; lineas: string[] }

/**
 * El robot se cayó con una excepción en una fila (que no es de entrada a Zomatik): aviso a Bautista, uno por episodio.
 * `firma` = tipo de falla + paso. Si lo último de la fila en Actividad ya es esta misma caída, no se repite.
 */
export async function avisarCaidaFila(sb: SB, avisar: AvisarFn, o: FilaAviso & { firma: string; mensaje: string; paso: string | null; quePaso?: string }): Promise<boolean> {
  try {
    // Solo las caídas llevan Firma: si lo último de la fila es esta misma caída, es el mismo episodio
    // (si el mail de esa caída no salió, "Avisado: no", se vuelve a probar)
    const ultimo = (await actividadDeFila(sb, o.ref, o.marca))[0]
    if (ultimo?.Firma === o.firma && ultimo.Avisado !== "no") return false
    const r = await avisar(sb, o.titulo, o.lineas)
    if (!r.enviado) console.error("[zomatik] aviso de la caída:", r.motivo)
    await actividadNp(sb, { usuario: o.usuario, pedidoId: o.pedidoId, plantId: o.plantId, referencia: o.ref, detalle: { "Qué pasó": o.quePaso || QUE_CAIDA, Mensaje: o.mensaje, Paso: o.paso, Marca: o.marca, Firma: o.firma, Avisado: avisado(r) } })
    return r.enviado
  } catch (e) {
    console.error("[zomatik] aviso de la caída:", (e as Error)?.message)
    return false
  }
}

/** Intentos y antigüedad para avisar una fila que sigue pendiente (sin cambios de base: created_at e intentos). */
export const PENDIENTE_LARGO_MS = 60 * 60_000
export const PENDIENTE_LARGO_INTENTOS = 2

/**
 * Una NP o un remito que sigue "pendiente" por red o sesión hace más de 1 hora (desde que se creó la fila, con al menos
 * un reintento): aviso a Bautista, UNA vez por fila (la marca queda en Actividad). Con la entrada a Zomatik caída ya
 * llegó el aviso general: no se manda uno por fila.
 */
export async function avisarPendienteLargo(sb: SB, avisar: AvisarFn, o: FilaAviso & { creada: string; intentos: number }): Promise<boolean> {
  try {
    if (o.intentos < PENDIENTE_LARGO_INTENTOS || !(Date.now() - Date.parse(o.creada) > PENDIENTE_LARGO_MS)) return false
    const { data: caida } = await sb.from("integraciones").select("valor").eq("clave", CLAVE_AVISO_ENTRADA).maybeSingle()
    if (caida) return false
    // Una vez por fila: solo cuenta el aviso que salió ("Avisado: no" se vuelve a probar en el próximo intento)
    if ((await actividadDeFila(sb, o.ref, o.marca)).some((d) => d["Qué pasó"] === QUE_PENDIENTE_LARGO && d.Avisado !== "no")) return false
    const r = await avisar(sb, o.titulo, o.lineas)
    if (!r.enviado) console.error("[zomatik] aviso de pendiente:", r.motivo)
    await actividadNp(sb, { usuario: o.usuario, pedidoId: o.pedidoId, plantId: o.plantId, referencia: o.ref, detalle: { "Qué pasó": QUE_PENDIENTE_LARGO, Intentos: o.intentos, Marca: o.marca, Avisado: avisado(r) } })
    return r.enviado
  } catch (e) {
    console.error("[zomatik] aviso de pendiente:", (e as Error)?.message)
    return false
  }
}

// ---------------------------------------------------------------------------
// Usos y saldo de las NP (Z2b: una NP puede servir a varios pedidos)
// ---------------------------------------------------------------------------

export type UsoDB = { id: string; np_id: string; scheduled_dispatch_id: string | null; m3: number; activo: boolean; motivo: string | null; created_at: string; despachado_fijo: number | null }
const COLUMNAS_USO = "id, np_id, scheduled_dispatch_id, m3, activo, motivo, created_at, despachado_fijo"

/** RPC que tiene que andar (si falla, se corta: nunca se escribe una reserva a medias). */
async function rpc(sb: SB, nombre: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await sb.rpc(nombre, args)
  if (error) throw error
  return data
}

async function usosDe(sb: SB, campo: "np_id" | "scheduled_dispatch_id", ids: string[]): Promise<UsoDB[]> {
  if (!ids.length) return []
  const { data, error } = await sb.from("zomatik_np_uso").select(COLUMNAS_USO).in(campo, ids)
  if (error) throw error
  return (data as unknown as UsoDB[]) || []
}

/** Pasos del remito en los que pudo quedar grabado en Zomatik (un corte en Grabar): cuentan como remitidos. */
const PASOS_REMITO_GRABADO = ["grabar_remito", "verificar_remito", "buscar_remito"]

/**
 * Lo que el sistema REALMENTE remitió contra una NP para un pedido: la suma de `zomatik_remitos` de esa NP y ese pedido
 * (no anulados) con el remito grabado (`remito_estado = 'ok'`) o cortado en Grabar (puede estar en Zomatik: se cuenta,
 * para no inventar saldo). No cuenta los que no llegaron a Grabar (pendiente, error, "revisar" antes de grabar) ni los
 * de remito a mano. No usa el reparto de lo despachado (`despachadoPorUso`).
 */
async function remitidoContra(sb: SB, npId: string, pedidoId: string | null): Promise<number> {
  let q = sb.from("zomatik_remitos").select("m3, estado, remito_estado, paso").eq("np_id", npId).neq("estado", "anulado")
  q = pedidoId ? q.eq("scheduled_dispatch_id", pedidoId) : q.is("scheduled_dispatch_id", null)
  const { data, error } = await q
  if (error) throw error
  const filas = (data as { m3: number; estado: string | null; remito_estado: string | null; paso: string | null }[]) || []
  // Un remito cortado al grabar puede estar en Zomatik; uno que Zomatik rechazó (estado "error") no.
  const total = filas.filter((r) => r.remito_estado === "ok" || (r.estado !== "error" && PASOS_REMITO_GRABADO.includes(r.paso || ""))).reduce((s, r) => s + (Number(r.m3) || 0), 0)
  return Math.round(total * 1000) / 1000
}

/**
 * Desactiva los usos (activos) de una NP anulada. La foto (`despachado_fijo`) es lo que se remitió de verdad contra ella:
 *   - sin número nunca llegó a Zomatik: 0. Lo despachado del pedido (en modo aviso se despacha con la NP pendiente)
 *     sigue siendo de su NP nueva (si no, la NP nueva ve menos despachado, muestra un saldo falso y el remito sale corto);
 *   - con número: lo remitido por el sistema contra esa NP en ese pedido (`remitidoContra`), no el reparto.
 * Un update directo por uso, solo si sigue activo (sin migración).
 */
async function desvincularDeAnulada(sb: SB, np: { id: string; numero: string | null | undefined }, usos: { id: string; scheduled_dispatch_id: string | null }[], motivo: string): Promise<void> {
  for (const u of usos) {
    const fijo = np.numero ? await remitidoContra(sb, np.id, u.scheduled_dispatch_id) : 0
    const { error } = await sb.from("zomatik_np_uso").update({ activo: false, despachado_fijo: fijo, motivo, updated_at: new Date().toISOString() } as never).eq("id", u.id).eq("np_id", np.id).eq("activo", true)
    if (error) throw error
  }
}

/** Saldo de cada NP: reparte lo despachado de cada pedido entre sus NP (np.ts, `saldoNp`). */
export async function saldosDe(sb: SB, nps: { id: string; m3: number }[]): Promise<Map<string, SaldoNp>> {
  const out = new Map<string, SaldoNp>()
  if (!nps.length) return out
  const deNps = await usosDe(sb, "np_id", nps.map((x) => x.id))
  const pedidoIds = [...new Set(deNps.map((u) => u.scheduled_dispatch_id).filter(Boolean) as string[])]
  const dePedidos = await usosDe(sb, "scheduled_dispatch_id", pedidoIds)
  const todos = [...new Map([...deNps, ...dePedidos].map((u) => [u.id, u])).values()]
  const { data: peds, error } = pedidoIds.length ? await sb.from("scheduled_dispatches").select("id, status, dispatched_m3").in("id", pedidoIds) : { data: [], error: null }
  if (error) throw error
  const porId = new Map(((peds as { id: string; status: string; dispatched_m3: number | null }[]) || []).map((p) => [p.id, p]))
  const usos: UsoSaldo[] = todos.map((u) => ({ id: u.id, np_id: u.np_id, m3: Number(u.m3), activo: u.activo, created_at: u.created_at, despachado_fijo: u.despachado_fijo === null || u.despachado_fijo === undefined ? null : Number(u.despachado_fijo), pedido: u.scheduled_dispatch_id ? porId.get(u.scheduled_dispatch_id) || null : null }))
  for (const np of nps) out.set(np.id, saldoNp({ id: np.id, m3: Number(np.m3) }, usos))
  return out
}

// ---------------------------------------------------------------------------
// Sincronizar un pedido (sin Zomatik)
// ---------------------------------------------------------------------------

export type Eleccion = { tipo: TipoNp | "saldo"; proyecto_codigo?: number | null; tope_m3?: number | null; np_id?: string | null }

export type ResultadoSync =
  | { activo: false; motivo: string }
  | {
      activo: true; fuera?: boolean; error?: string; creadas: number; usadas: number; desvinculadas: number; anuladas: number; avisos: string[]; nps: FilaNpDB[]
      /** Ediciones de la NP que se crearon o cambiaron (spec 2026-11-18) y la última: "NP: pasa a 9 m³". */
      editadas?: number; edicion?: { numero: string | null; m3: number } | null
      /** Alguna de esas ediciones agrega el bombeo a la NP (2026-12-15-np-agregar-bombeo): «NP: se agrega el bombeo». */
      agregaBombeo?: boolean
    }

type PedidoDB = {
  id: string; status: string; quantity_m3: number; plant_id: string; client_id: string; construction_site_id: string | null; formula_id: string
  scheduled_arrival_time: string; created_at: string; created_by: string | null; dispatched_m3?: number | null
}

export type EleccionDB = { tipo: TipoNp | "saldo"; proyecto_codigo: number | null; tope_m3: number | null; np_id: string | null }

export async function eleccionesDe(sb: SB, ids: string[]): Promise<Record<string, EleccionDB>> {
  if (!ids.length) return {}
  const { data, error } = await sb.from("zomatik_np_pedido").select("scheduled_dispatch_id, tipo, proyecto_codigo, tope_m3, np_id").in("scheduled_dispatch_id", ids)
  if (error) throw error
  return Object.fromEntries(
    ((data as (EleccionDB & { scheduled_dispatch_id: string })[]) || []).map((e) => [
      e.scheduled_dispatch_id,
      { tipo: e.tipo, proyecto_codigo: e.proyecto_codigo ?? null, tope_m3: e.tope_m3 === null || e.tope_m3 === undefined ? null : Number(e.tope_m3), np_id: e.np_id ?? null },
    ]),
  )
}

/** El proyecto tiene que estar abierto y ser del cliente (no se confía en lo que manda el navegador). */
export async function validarProyecto(sb: SB, clientId: string, codigo: number): Promise<string | null> {
  const [{ data: c, error: ec }, { data: p, error: ep }] = await Promise.all([
    sb.from("clients").select("zomatik_codigo").eq("id", clientId).maybeSingle(),
    sb.from("zomatik_proyectos").select("codigo, cliente_codigo, estado").eq("codigo", codigo).maybeSingle(),
  ])
  // Un error de base no es "proyecto cerrado": falla y se reintenta como cualquier otro
  if (ec) throw ec
  if (ep) throw ep
  const zc = (c as { zomatik_codigo?: number | null } | null)?.zomatik_codigo
  const pr = p as { cliente_codigo: number | null; estado: string } | null
  if (!pr) return "Ese proyecto no está en la copia de Zomatik."
  if (pr.estado !== "abierto") return "Ese proyecto ya no está abierto en Zomatik."
  if (!zc || pr.cliente_codigo !== zc) return "Ese proyecto es de otro cliente en Zomatik."
  return null
}

/** Artículo de Zomatik de una fórmula (para comparar NP con saldo: mismo cliente y artículo). */
async function articuloDe(sb: SB, formulaIds: string[]): Promise<Map<string, number | null>> {
  const ids = [...new Set(formulaIds.filter(Boolean))]
  if (!ids.length) return new Map()
  const { data } = await sb.from("formulas").select("id, zomatik_articulo_codigo").in("id", ids)
  return new Map(((data as { id: string; zomatik_articulo_codigo: number | null }[]) || []).map((f) => [f.id, f.zomatik_articulo_codigo ?? null]))
}

/**
 * NP con un ajuste a lo despachado en marcha (decisión 16, 13/11): pendiente, generando o revisar. Mientras tanto no van
 * a "NP con saldo" y no se devuelven ni se reservan (el ajuste va a bajar su libre). La NP que quedó sin uso (15.5,
 * `np_sin_uso`) no cuenta: el robot no la toca y la decide una persona desde "NP con saldo". Sin la migración: ninguna.
 */
export async function npsAjustandose(sb: SB, ids: string[], o: { soloEnMarcha?: boolean } = {}): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const { data, error } = await sb.from("zomatik_np_ajustes").select("np_id, estado, paso, mensaje").in("np_id", ids).in("estado", AJUSTE_EN_CURSO)
  if (error) {
    if (/zomatik_np_ajustes|does not exist|schema cache/i.test(String((error as { message?: string }).message || ""))) return new Set()
    throw error
  }
  // `soloEnMarcha` (03/12, spec 2026-12-03 "Desvíos"): SOLO el "revisar" de la NP con varios renglones (paso leer_np, «La
  // NP tiene N renglones»: no se tocó Zomatik; así quedan las de varios hormigones hasta la fase 2, E2) no cuenta: su saldo
  // es lo que no se despachó y se puede usar. Al reintentarlo, el plan se arma de nuevo con lo que comprometen los otros
  // pedidos. Cualquier otro "revisar" (devol_a_mano, adicional_a_mano, un Grabar cortado…) sigue bloqueando: su objetivo ya
  // está decidido y se aplicaría encima de una reserva nueva
  const filas = ((data as { np_id: string; estado: string; paso: string | null; mensaje?: string | null }[]) || []).filter((x) => !esSinUso(x.paso))
  return new Set(filas.filter((x) => !o.soloEnMarcha || !esRevisarVariosRenglones(x)).map((x) => x.np_id))
}

/** El "revisar" del ajuste de una NP con varios renglones (E2): paso leer_np y «La NP tiene N renglones…». */
export const esRevisarVariosRenglones = (a: { estado: string; paso: string | null; mensaje?: string | null }) =>
  a.estado === "revisar" && a.paso === "leer_np" && /^La NP tiene \d+ renglones\b/.test(String(a.mensaje ?? ""))

// ---------------------------------------------------------------------------
// Editar la NP cuando el pedido cambia de m³ (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md)
// ---------------------------------------------------------------------------

/** Una fila de `zomatik_np_ajustes` con lo que hace falta para la edición (de cualquier origen). */
export type FilaEdicionDB = {
  id: string; np_id: string; scheduled_dispatch_id: string | null; plant_id: string; marca: string; origen: string | null; estado: string; tipo: string | null
  con_factura: boolean | null; paso: string | null; mensaje: string | null; aplicado_at: string | null; m3_np: number | null; m3_objetivo: number | null
  m3_uso_objetivo: number | null; m3_despachado: number | null; intentos: number; proximo_intento: string | null; en_curso_desde: string | null
  aviso_juan_at: string | null; created_at: string; updated_at: string
}
export const COLUMNAS_EDICION =
  "id, np_id, scheduled_dispatch_id, plant_id, marca, origen, estado, tipo, con_factura, paso, mensaje, aplicado_at, m3_np, m3_objetivo, m3_uso_objetivo, m3_despachado, intentos, proximo_intento, en_curso_desde, aviso_juan_at, created_at, updated_at"

/** ¿Falta la migración de la edición (sin `origen`) o la del ajuste (sin la tabla)? Entonces no hay edición. */
export const faltaMigracionEdicion = (e: unknown) =>
  ["42703", "42P01", "PGRST204"].includes(String((e as { code?: string } | null)?.code ?? "")) ||
  /\b(zomatik_np_ajustes\.origen|zomatik_np_ajustes\.m3_uso_objetivo|zomatik_np_config\.editar_activo|zomatik_np_edicion_aplicar)\b/i.test(String((e as { message?: string })?.message || ""))

const esEdicion = (a: { origen?: string | null }) => (a.origen ?? ORIGEN_FINALIZAR) === ORIGEN_PEDIDO
/** La edición abierta (pendiente, generando, revisar o error) de esa NP y ese pedido. */
export const edicionAbierta = (filas: FilaEdicionDB[], npId: string, pedidoId: string) =>
  filas.find((a) => a.np_id === npId && a.scheduled_dispatch_id === pedidoId && esEdicion(a) && EDICION_ABIERTA.includes(a.estado as never)) || null

/**
 * Lo que hace falta para saber si las NP se pueden editar: sus filas de `zomatik_np_ajustes` y los pedidos ACTIVOS que
 * usan cada una. `ajustes` null = falta la migración (sin edición).
 */
export async function contextoEdicion(sb: SB, npIds: string[], o: { soloEdiciones?: boolean } = {}): Promise<{ ajustes: FilaEdicionDB[] | null; activos: Map<string, Set<string>> }> {
  const activos = new Map<string, Set<string>>()
  if (!npIds.length) return { ajustes: [], activos }
  // `soloEdiciones`: sin ninguna planta con la llave, solo hacen falta las ediciones (para mostrarlas): una consulta
  if (o.soloEdiciones) {
    const { data, error } = await sb.from("zomatik_np_ajustes").select(COLUMNAS_EDICION).in("np_id", npIds).eq("origen", ORIGEN_PEDIDO)
    if (error) {
      if (faltaMigracionEdicion(error)) return { ajustes: null, activos }
      throw error
    }
    return { ajustes: (data as unknown as FilaEdicionDB[]) || [], activos }
  }
  const [{ data, error }, todosUsos] = await Promise.all([sb.from("zomatik_np_ajustes").select(COLUMNAS_EDICION).in("np_id", npIds), usosDe(sb, "np_id", npIds)])
  if (error) {
    if (faltaMigracionEdicion(error)) return { ajustes: null, activos }
    throw error
  }
  const usos = todosUsos.filter((u) => u.activo && u.scheduled_dispatch_id)
  const pedIds = [...new Set(usos.map((u) => u.scheduled_dispatch_id!))]
  const { data: peds, error: ep } = pedIds.length ? await sb.from("scheduled_dispatches").select("id, status").in("id", pedIds) : { data: [], error: null }
  if (ep) throw ep
  const vivo = new Set(((peds as { id: string; status: string }[]) || []).filter((p) => p.status !== "completed" && p.status !== "cancelled").map((p) => p.id))
  for (const u of usos) if (vivo.has(u.scheduled_dispatch_id!)) activos.set(u.np_id, new Set([...(activos.get(u.np_id) || []), u.scheduled_dispatch_id!]))
  return { ajustes: (data as unknown as FilaEdicionDB[]) || [], activos }
}

/** ¿Se puede editar esta NP para este pedido? (`npEditable` con lo leído de la base). */
export function editableDe(planta: PlantaNpDB | undefined, np: FilaNpDB, pedidoId: string, ctx: { ajustes: FilaEdicionDB[] | null; activos: Map<string, Set<string>> }) {
  return npEditable({
    llave: !!llaveEdicion(planta) && ctx.ajustes !== null,
    np: { tipo: np.tipo, marca: np.marca, estado: np.estado, zomatik_codigo: np.zomatik_codigo, sucursal: np.sucursal, paso: np.paso, saldo_decision: np.saldo_decision ?? null },
    otroPedidoActivo: [...(ctx.activos.get(np.id) || [])].some((id) => id !== pedidoId),
    ajustes: (ctx.ajustes || []).filter((a) => a.np_id === np.id),
  })
}

/** Lo remitido contra una NP por TODOS los pedidos (remito ok o cortado en Grabar, como `remitidoContra`). */
async function remitidoNp(sb: SB, npId: string): Promise<number> {
  const { data, error } = await sb.from("zomatik_remitos").select("m3, estado, remito_estado, paso").eq("np_id", npId).neq("estado", "anulado")
  if (error) throw error
  const filas = (data as { m3: number; estado: string | null; remito_estado: string | null; paso: string | null }[]) || []
  return Math.round(filas.filter((r) => r.remito_estado === "ok" || (r.estado !== "error" && PASOS_REMITO_GRABADO.includes(r.paso || ""))).reduce((s, r) => s + (Number(r.m3) || 0), 0) * 1000) / 1000
}

/** Lo que pide `objetivoEdicion` (ajuste.ts) para una NP y un pedido, con la base de ahora (menos la reserva nueva). */
export async function datosObjetivo(sb: SB, npId: string, pedidoId: string): Promise<Omit<EntradaEdicion, "m3Uso">> {
  const [delPedido, deNp, remitido] = await Promise.all([usosDe(sb, "scheduled_dispatch_id", [pedidoId]), usosDe(sb, "np_id", [npId]), remitidoNp(sb, npId)])
  const pedIds = [...new Set([pedidoId, ...deNp.map((u) => u.scheduled_dispatch_id).filter(Boolean) as string[]])]
  const [dePedidos, { data: peds, error }] = await Promise.all([
    usosDe(sb, "scheduled_dispatch_id", pedIds.filter((id) => id !== pedidoId)),
    sb.from("scheduled_dispatches").select("id, status, dispatched_m3").in("id", pedIds),
  ])
  if (error) throw error
  const porId = new Map(((peds as { id: string; status: string; dispatched_m3: number | null }[]) || []).map((p) => [p.id, p]))
  const todos = [...new Map([...deNp, ...dePedidos].map((u) => [u.id, u])).values()].filter((u) => u.scheduled_dispatch_id !== pedidoId)
  const fijo = (u: UsoDB) => (u.despachado_fijo === null || u.despachado_fijo === undefined ? null : Number(u.despachado_fijo))
  return {
    npId, pedidoId,
    despachado: Number(porId.get(pedidoId)?.dispatched_m3) || 0,
    usosDelPedido: delPedido.map((u): UsoAjuste => ({ id: u.id, np_id: u.np_id, m3: Number(u.m3), activo: u.activo, created_at: u.created_at, despachado_fijo: fijo(u) })),
    usosSaldo: todos.map((u) => ({ id: u.id, np_id: u.np_id, m3: Number(u.m3), activo: u.activo, created_at: u.created_at, despachado_fijo: fijo(u), pedido: u.scheduled_dispatch_id ? porId.get(u.scheduled_dispatch_id) || null : null })),
    remitido,
  }
}

const distinto = (a: number | null | undefined, b: number | null | undefined) => a === null || a === undefined || b === null || b === undefined || Math.abs(Number(a) - Number(b)) > TOL_AJUSTE

/**
 * Aplica el `plan.editar` de un pedido (5.1, sin Zomatik): por cada NP, la cantidad que tiene que quedar (3.2). Una
 * edición abierta y no fija se actualiza (y espera 2 min más) solo si cambió algo; una fija no se toca; si no hay, se
 * crea "pendiente" (2 min). 23505 = otro proceso la creó: se relee. Devuelve cuántas creó o cambió.
 */
async function aplicarEdiciones(
  sb: SB, ped: PedidoDB, editar: { uso_id: string; np_id: string; m3_uso: number; porFibra?: boolean }[], usoPlan: UsoPlan[], ajustes: FilaEdicionDB[], usuario: string,
  log: (d: Record<string, unknown>, action?: "crear" | "editar") => Promise<void>,
): Promise<{ editadas: number; ultima: { numero: string | null; m3: number } | null }> {
  let editadas = 0
  let ultima: { numero: string | null; m3: number } | null = null
  for (const e of editar) {
    const u = usoPlan.find((x) => x.uso_id === e.uso_id)
    if (!u) continue
    const np = u.np as FilaNpDB
    const o = objetivoEdicion({ ...(await datosObjetivo(sb, np.id, ped.id)), m3Uso: e.m3_uso })
    const cambios = { m3_np: Number(np.m3), m3_objetivo: o.m3_objetivo, m3_uso_objetivo: e.m3_uso, m3_despachado: o.ok ? o.m3_despachado : null }
    const proximo = new Date(Date.now() + MIN_JUNTAR_EDICION * 60_000).toISOString()
    let filas = ajustes.filter((a) => a.np_id === np.id)
    for (let vuelta = 0; vuelta < 2; vuelta++) {
      const abierta = edicionAbierta(filas, np.id, ped.id)
      if (abierta) {
        if (edicionFija(abierta)) break
        if (!distinto(abierta.m3_objetivo, o.m3_objetivo) && !distinto(abierta.m3_uso_objetivo, e.m3_uso) && !distinto(abierta.m3_np, np.m3)) break
        // Solo si sigue pendiente (el robot pudo tomarla recién): la espera de 2 min vuelve a empezar
        const { data, error } = await sb.from("zomatik_np_ajustes").update({ ...cambios, proximo_intento: proximo, mensaje: null, updated_at: new Date().toISOString() } as never).eq("id", abierta.id).eq("estado", "pendiente").select("id")
        if (error) throw error
        if (((data as unknown[]) || []).length) {
          editadas++
          ultima = { numero: np.numero, m3: o.m3_objetivo }
          await log({ "Qué pasó": msjEdicionPendiente(np.numero, o.m3_objetivo), Marca: abierta.marca })
        }
        break
      }
      if (!distinto(o.m3_objetivo, np.m3) && !distinto(e.m3_uso, u.m3) && !e.porFibra) break
      const k = filas.filter((a) => a.scheduled_dispatch_id === ped.id && esEdicion(a)).length + 1
      const marca = marcaEdicion(ped.id, np, k)
      const { error } = await sb.from("zomatik_np_ajustes").insert({
        ...cambios, np_id: np.id, scheduled_dispatch_id: ped.id, plant_id: ped.plant_id, marca, origen: ORIGEN_PEDIDO, tipo: "editar", estado: "pendiente", proximo_intento: proximo, created_by: usuario,
      } as never)
      if (error && (error as { code?: string }).code === "23505") {
        // Otro proceso la creó recién (una sola abierta por NP): se relee y se actualiza esa
        const { data, error: er } = await sb.from("zomatik_np_ajustes").select(COLUMNAS_EDICION).eq("np_id", np.id)
        if (er) throw er
        filas = (data as unknown as FilaEdicionDB[]) || []
        continue
      }
      if (error) throw error
      editadas++
      ultima = { numero: np.numero, m3: o.m3_objetivo }
      await log({ "Qué pasó": msjEdicionPendiente(np.numero, o.m3_objetivo), Marca: marca }, "crear")
      break
    }
  }
  return { editadas, ultima }
}

/**
 * Las NP del pedido a editar SOLO por la fibra (spec 2026-11-25) o por el bombeo (spec 2026-12-02, 6.5): las que tienen
 * fibra (`fibra_kg`) o bombeo nuestro (`bombeo_m3` / `bomba_unidades`), se pueden editar, no tienen ya una edición por m³
 * y cuya fibra o bombeo objetivo no es el que tienen. También la NP «agregable» (2026-12-15-np-agregar-bombeo, D1): la
 * NP propia, sin el bombeo del pedido, con el precio puesto (`agrega`). Nunca corta.
 */
async function edicionesPorFibra(sb: SB, ped: PedidoDB, usoPlan: UsoPlan[], yaEditar: { np_id: string }[], conBombeo: boolean): Promise<{ uso_id: string; np_id: string; m3_uso: number; porFibra: true; agrega?: boolean }[]> {
  const out: { uso_id: string; np_id: string; m3_uso: number; porFibra: true; agrega?: boolean }[] = []
  // ¿El pedido lleva bombeo? (sin eso no hay nada para agregar: no se calcula nada más)
  let lleva: boolean | null = null
  const llevaBombeoPedido = async () => (lleva ??= conBombeo && llevaBombeo(await pedidoBombeoDe(sb, ped.id)))
  for (const u of usoPlan) {
    if (!u.editable || u.edicion?.fija || u.np.estado !== "ok" || yaEditar.some((e) => e.np_id === u.np.id)) continue
    try {
      const f0 = await fibraDeLaNp(sb, u.np as FilaNpDB)
      // Con la llave del bombeo apagada en la planta, el bombeo no arma ediciones (ni se consulta)
      const b0 = conBombeo ? await bombeoDeLaNp(sb, u.np as FilaNpDB) : null
      // sin fibra ni bombeo nuestro: no se le cambian; sí se le agrega el bombeo si es «agregable» (2026-12-15)
      const agregable = !!b0 && !b0.nuestro && (await llevaBombeoPedido())
      if (!f0?.kgNp && !b0?.nuestro && !agregable) continue
      const o = objetivoEdicion({ ...(await datosObjetivo(sb, u.np.id, ped.id)), m3Uso: u.m3 })
      if (!o.ok) continue
      const cambiaFibra = !!f0?.kgNp && fibraCambia(await fibraParaAjuste(sb, u.np as FilaNpDB, { pedidoId: ped.id, m3Objetivo: o.m3_objetivo, m3Despachado: o.m3_despachado }))
      // Con bombeo nuestro, como siempre; si además falta un renglón que el pedido pide, se mira si se puede agregar
      let sv: ServicioAjuste[] | null = null
      if (!cambiaFibra && b0?.nuestro) {
        sv = await bombeoParaAjuste(sb, u.np as FilaNpDB, { pedidoId: ped.id, m3Objetivo: o.m3_objetivo })
        if ((sv || []).some((x) => x.cantNp === null && !x.sinArticulo && x.objetivo !== null && x.objetivo > TOL_AJUSTE)) sv = await bombeoParaAjuste(sb, u.np as FilaNpDB, { pedidoId: ped.id, m3Objetivo: o.m3_objetivo, agregar: true })
      } else if (!cambiaFibra && agregable) sv = await bombeoParaAjuste(sb, u.np as FilaNpDB, { pedidoId: ped.id, m3Objetivo: o.m3_objetivo, agregar: true })
      const agrega = bombeoAgrega(sv)
      const cambiaBombeo = !cambiaFibra && ((!!b0?.nuestro && bombeoCambia(sv)) || agrega)
      if (cambiaFibra || cambiaBombeo) out.push({ uso_id: u.uso_id, np_id: u.np.id, m3_uso: r3m(u.m3), porFibra: true, ...(agrega ? { agrega: true } : {}) })
    } catch (e) {
      console.error("[zomatik-np] edición por la fibra o el bombeo", ped.id, (e as Error)?.message)
    }
  }
  return out
}
const r3m = (n: number) => Math.round(Number(n) * 1000) / 1000

/**
 * Las ediciones abiertas del pedido que el plan ya no pide (volvió a los m³ de antes, se canceló, se desvinculó la NP
 * por fecha, fórmula, cliente o planta, o se apagó la llave) se anulan, salvo las fijas. Sin la migración, nada.
 */
async function anularEdicionesSobrantes(sb: SB, ped: PedidoDB, pedidas: Set<string>, log: (d: Record<string, unknown>) => Promise<void>): Promise<number> {
  const { data, error } = await sb.from("zomatik_np_ajustes").select(COLUMNAS_EDICION).eq("scheduled_dispatch_id", ped.id).eq("origen", ORIGEN_PEDIDO).eq("estado", "pendiente")
  if (error) {
    if (faltaMigracionEdicion(error)) return 0
    throw error
  }
  let n = 0
  for (const a of (data as unknown as FilaEdicionDB[]) || []) {
    if (edicionFija(a) || pedidas.has(a.np_id)) continue
    const mensaje = ped.status === "cancelled" ? MSJ_EDICION_CANCELADO : MSJ_EDICION_YA_NO_HACE_FALTA
    const { data: an, error: ea } = await sb.from("zomatik_np_ajustes").update({ estado: "anulado", mensaje, proximo_intento: null, updated_at: new Date().toISOString() } as never).eq("id", a.id).eq("estado", "pendiente").select("id")
    if (ea) throw ea
    if (!((an as unknown[]) || []).length) continue
    n++
    await log({ "Qué pasó": "Cambio de la NP anulado", Mensaje: mensaje, Marca: a.marca })
  }
  return n
}

/**
 * ¿Una NP con saldo sirve para este pedido? (también la usa "Traer NP de Zomatik"): está en Zomatik ("ok"), no se cerró
 * ni se manda a devolver, no se está ajustando, es del mismo cliente, de la misma fórmula o el mismo artículo y, si la NP
 * tiene planta, de la misma planta. Devuelve el error (con su motivo) o el saldo.
 */
export async function npUsable(sb: SB, np: FilaNpDB, ped: { id?: string | null; client_id: string; formula_id: string; plant_id: string }): Promise<{ error: string; motivo: string } | { libre: number; comprometido: number; conPedidoActivo: boolean }> {
  if (np.estado !== "ok") return { error: "Esa NP no está en Zomatik.", motivo: "revisar" }
  if (np.saldo_decision === "cerrada" || np.saldo_decision === "devolver") return { error: "Esa NP ya se cerró o se está devolviendo.", motivo: "cerrada" }
  if ((await npsAjustandose(sb, [np.id], { soloEnMarcha: true })).has(np.id)) return { error: MSJ_NP_AJUSTANDOSE, motivo: "ajustandose" }
  if (np.client_id !== ped.client_id) return { error: "Esa NP es de otro cliente.", motivo: "otro_cliente" }
  const art = await articuloDe(sb, [np.formula_id || "", ped.formula_id])
  const a1 = art.get(np.formula_id || ""), a2 = art.get(ped.formula_id)
  if (np.formula_id !== ped.formula_id && (!a1 || a1 !== a2)) return { error: "Esa NP es de otro artículo (fórmula).", motivo: "otro_articulo" }
  if (np.plant_id && np.plant_id !== ped.plant_id) return { error: "Esa NP es de otra planta.", motivo: "otra_planta" }
  // Otra fórmula del mismo artículo (03/12, D4): la NP toma la del pedido al usarla, salvo que otro pedido activo (o un
  // remito) ya la use con la suya
  const usada = np.formula_id && np.formula_id !== ped.formula_id ? await usadaConSuFormula(sb, np.id, ped.id ?? null) : null
  if (usada) {
    const { data: f } = await sb.from("formulas").select("code").eq("id", np.formula_id!).maybeSingle()
    return { error: MSJ_TRAER.otra_formula((f as { code?: string } | null)?.code || "otra", usada === "remito"), motivo: "otra_formula" }
  }
  const s = (await saldosDe(sb, [np])).get(np.id)
  return { libre: s?.libre ?? 0, comprometido: s?.comprometido ?? 0, conPedidoActivo: s?.conPedidoActivo ?? false }
}

/**
 * ¿La NP ya la usa con su fórmula otro pedido activo (ni completo ni cancelado), o tiene remitos (no anulados)? Entonces
 * no puede tomar la fórmula de otro pedido (03/12, D4).
 */
async function usadaConSuFormula(sb: SB, npId: string, pedidoId: string | null): Promise<"pedido" | "remito" | null> {
  const otros = (await usosDe(sb, "np_id", [npId])).filter((u) => u.activo && u.scheduled_dispatch_id && u.scheduled_dispatch_id !== pedidoId)
  const ids = [...new Set(otros.map((u) => u.scheduled_dispatch_id!))]
  if (ids.length) {
    const { data, error } = await sb.from("scheduled_dispatches").select("id, status").in("id", ids)
    if (error) throw error
    if (((data as { id: string; status: string }[] | null) || []).some((p) => p.status !== "completed" && p.status !== "cancelled")) return "pedido"
  }
  const { data: rs, error: er } = await sb.from("zomatik_remitos").select("id").eq("np_id", npId).neq("estado", "anulado").limit(1)
  if (er) throw er
  return ((rs as unknown[] | null) || []).length > 0 ? "remito" : null
}

/**
 * Las hermanas de una NP (03/12, NP de Zomatik con varios hormigones): las filas con el mismo código de Zomatik, sin las
 * anuladas. Sin código, solo ella. Siempre la incluye.
 */
export async function hermanas(sb: SB, np: { id: string; zomatik_codigo?: number | null }): Promise<FilaNpDB[]> {
  if (!np.zomatik_codigo) return npsPorId(sb, [np.id])
  const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("zomatik_codigo", np.zomatik_codigo)
  if (error) throw error
  const filas = ((data as unknown as FilaNpDB[]) || []).filter((x) => x.estado !== "anulada" || x.id === np.id)
  return filas.some((x) => x.id === np.id) ? filas : [...filas, ...(await npsPorId(sb, [np.id]))]
}

/** Un update sobre la NP y sus hermanas (la autorización es de la NP entera): por el código de Zomatik; sin código, por id. */
export function deLasHermanas<Q>(q: Q, np: { id: string; zomatik_codigo?: number | null }): Q {
  const x = q as unknown as { eq: (c: string, v: unknown) => Q }
  return np.zomatik_codigo ? x.eq("zomatik_codigo", np.zomatik_codigo) : x.eq("id", np.id)
}

/** Una NP con saldo sirve para el pedido si `npUsableParaPedido` (mismo cliente y artículo, o el mismo hormigón de la
 *  otra planta; sin cerrar ni devolver). */
async function validarSaldo(sb: SB, ped: PedidoDB, npId: string): Promise<{ error: string } | { libre: number; equivalente: boolean }> {
  const { data } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("id", npId).maybeSingle()
  const np = data as unknown as FilaNpDB | null
  if (!np) return { error: "Esa NP no está en Zomatik." }
  const u = await npUsableParaPedido(sb, np, ped)
  return "error" in u ? { error: u.error } : { libre: u.libre, equivalente: u.equivalente }
}

/** Las fórmulas (con lo que hace falta para el equivalente), por id. */
async function formulasEquiv(sb: SB, ids: string[]): Promise<Map<string, FormulaEquiv>> {
  const xs = [...new Set(ids.filter(Boolean))]
  if (!xs.length) return new Map()
  const { data, error } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").in("id", xs)
  if (error) throw error
  return new Map(((data as FormulaEquiv[] | null) || []).map((f) => [f.id, f]))
}

/**
 * `npUsable`, y si la NP es del MISMO hormigón de la otra planta (04/12, decisión del dueño: mismo código de fórmula salvo
 * «(CAN)»/«(HUD)», `formulasEquivalentes`), se controla como si el pedido fuera de esa fórmula y planta (cliente, estado,
 * ajuste, libre) y vuelve con `equivalente: true`.
 */
export async function npUsableParaPedido(sb: SB, np: FilaNpDB, ped: { id?: string | null; client_id: string; formula_id: string; plant_id: string }): Promise<{ error: string; motivo: string } | { libre: number; comprometido: number; conPedidoActivo: boolean; equivalente: boolean }> {
  const u = await npUsable(sb, np, ped)
  if (!("error" in u)) return { ...u, equivalente: false }
  // (la planta de la fila puede ser la del pedido: una NP de depósito Hudson con el renglón del artículo de Canning, REAL 04/12)
  if ((u.motivo !== "otro_articulo" && u.motivo !== "otra_planta") || !np.formula_id) return u
  const fs = await formulasEquiv(sb, [np.formula_id, ped.formula_id])
  if (!formulasEquivalentes(fs.get(ped.formula_id), fs.get(np.formula_id))) return u
  const v = await npUsable(sb, np, { ...ped, formula_id: np.formula_id, plant_id: np.plant_id || ped.plant_id })
  return "error" in v ? v : { ...v, equivalente: true }
}

/**
 * Las NP con saldo del cliente que sirven para el pedido (04/12): las del mismo artículo y planta (`npsConSaldo`) y las
 * del mismo hormigón de la otra planta (`equivalente: true`, con el nombre de esa planta). Sin repetir.
 */
export async function saldosParaPedido(sbIn: SB | undefined, o: { clientId: string; formulaId: string; plantId: string; soloEquivalentes?: boolean }): Promise<(NpSaldo & { equivalente?: boolean; planta?: string | null })[]> {
  const sb = sbIn ?? sbServicio()
  const mismos = o.soloEquivalentes ? [] : await npsConSaldo({ sb, clientId: o.clientId, formulaId: o.formulaId, plantId: o.plantId })
  const { data: f, error: ef } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").eq("id", o.formulaId).maybeSingle()
  if (ef) throw ef
  if (!f) return mismos
  const { data: otras, error: eo } = await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").neq("plant_id", o.plantId)
  if (eo) throw eo
  const eqs = equivalentesDe(f as FormulaEquiv, (otras as FormulaEquiv[] | null) || [])
  if (!eqs.length) return mismos
  const plantas = await plantasNp(sb)
  const out: (NpSaldo & { equivalente?: boolean; planta?: string | null })[] = [...mismos]
  const ya = new Set(mismos.map((x) => x.id))
  for (const e of eqs) {
    // En la planta de esa fórmula y también en la del pedido (una NP de depósito Hudson con el renglón de Canning, REAL 04/12)
    const deLasDos = [...(await npsConSaldo({ sb, clientId: o.clientId, formulaId: e.id, plantId: e.plant_id })), ...(await npsConSaldo({ sb, clientId: o.clientId, formulaId: e.id, plantId: o.plantId }))]
    for (const x of deLasDos) {
      if (ya.has(x.id) || !x.plant_id) continue
      ya.add(x.id)
      out.push({ ...x, equivalente: true, planta: plantas[e.plant_id!]?.name ?? null })
    }
  }
  return out
}

export async function npsDePedidos(sb: SB, ids: string[]): Promise<FilaNpDB[]> {
  if (!ids.length) return []
  const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).in("scheduled_dispatch_id", ids).order("n")
  if (error) throw error
  return (data as unknown as FilaNpDB[]) || []
}

async function npsPorId(sb: SB, ids: string[]): Promise<FilaNpDB[]> {
  if (!ids.length) return []
  const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).in("id", ids)
  if (error) throw error
  return (data as unknown as FilaNpDB[]) || []
}

const vacio = (nps: FilaNpDB[], extra: Partial<Extract<ResultadoSync, { activo: true }>> = {}): ResultadoSync => ({ activo: true, creadas: 0, usadas: 0, desvinculadas: 0, anuladas: 0, avisos: [], nps, ...extra })

/**
 * `opciones.precio` (precio por m³ de la NP nueva, docs/specs/2026-11-16-precio-en-programacion.md): número o null
 * (= el de la lista); ausente = no se toca. Solo cuenta si `opciones.usuario` tiene precios_np.editar y puede ajustar
 * el pedido; si no, se ignora (el pedido se sincroniza igual). Se guarda ANTES de planificar y crear NP.
 * `opciones.preciosItems` (spec 2026-12-11-pedido-precio-items): los precios por renglón (m³ bombeados, bomba, fibra),
 * con la misma regla; las claves ausentes no se tocan.
 */
export async function sincronizarPedido(pedidoId: string, usuario: string, eleccion?: Eleccion | null, sb: SB = sbServicio(), opciones: { mover_fecha?: boolean | null; usuarioId?: string | null; precio?: number | null; preciosItems?: PreciosItems | null; usuario?: UsuarioPermisos; remito?: "R" | "X" | null; descarteSaldo?: DescarteSaldo | null } = {}): Promise<ResultadoSync> {
  const { data: p, error } = await sb.from("scheduled_dispatches").select(COLUMNAS_PEDIDO).eq("id", pedidoId).maybeSingle()
  if (error) throw error
  if (!p) return { activo: false, motivo: "El pedido no existe" }
  const ped = p as unknown as PedidoDB
  const plantas = await plantasNp(sb)
  const planta = plantas[ped.plant_id]
  if (!planta?.zomatik_np_activo) return { activo: false, motivo: "NP: se carga a mano en Zomatik" }
  let usos = (await usosDe(sb, "scheduled_dispatch_id", [ped.id])).filter((u) => u.activo)
  // Autocorrección: un uso activo de una NP anulada (un paso cortado a la mitad, o de antes de este arreglo) se suelta
  // con lo que se remitió de verdad contra ella (sin número, 0), para que no se lleve lo despachado del pedido
  const colgadas = (await npsPorId(sb, [...new Set(usos.map((u) => u.np_id))])).filter((x) => x.estado === "anulada")
  for (const x of colgadas) {
    await desvincularDeAnulada(sb, x, usos.filter((u) => u.np_id === x.id), "NP anulada")
    await actividadNp(sb, { usuario, pedidoId: ped.id, plantId: ped.plant_id, referencia: `Pedido ${ped.id.slice(0, 8)}`, detalle: { "Qué pasó": `${x.numero || `La NP ${x.n}`} estaba anulada y el pedido la seguía usando: se soltó`, Marca: x.marca } })
  }
  if (colgadas.length) usos = (await usosDe(sb, "scheduled_dispatch_id", [ped.id])).filter((u) => u.activo)
  const propias = await npsDePedidos(sb, [ped.id])
  // Resguardo: una NP propia viva sin ningún uso (un alta a medias de antes) cuenta como usada por el pedido. Se le
  // repone el uso (con la NP bloqueada) en vez de generar una segunda NP.
  const conUso = new Set((await usosDe(sb, "np_id", propias.map((x) => x.id))).map((u) => u.np_id))
  const huerfanas = propias.filter((x) => VIGENTES.includes(x.estado) && !conUso.has(x.id))
  for (const x of huerfanas) {
    await rpc(sb, "zomatik_np_reservar", { p_np: x.id, p_pedido: ped.id, p_m3: Number(x.m3), p_usuario: usuario })
    await actividadNp(sb, { usuario, pedidoId: ped.id, plantId: ped.plant_id, referencia: `Pedido ${ped.id.slice(0, 8)}`, detalle: { "Qué pasó": `La NP ${x.n} no tenía uso: se le repuso (no se genera otra)`, Marca: x.marca } })
  }
  if (huerfanas.length) usos = (await usosDe(sb, "scheduled_dispatch_id", [ped.id])).filter((u) => u.activo)
  // Un pedido de antes de prender la llave no tiene NP automática (salvo que ya tenga alguna del sistema)
  if (!pedidoConNp(planta, ped.created_at) && !usos.length && !propias.length) return vacio([], { fuera: true })

  // Elección del formulario (NP nueva, de un proyecto o una NP con saldo): se valida y se guarda (solo el servidor)
  let el: EleccionDB = (await eleccionesDe(sb, [ped.id]))[ped.id] || { tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null }
  if (eleccion && (eleccion.tipo === "nueva" || eleccion.tipo === "proyecto" || eleccion.tipo === "saldo")) {
    const proy = eleccion.tipo === "proyecto" && Number(eleccion.proyecto_codigo) > 0 ? Number(eleccion.proyecto_codigo) : null
    const npSaldo = eleccion.tipo === "saldo" && typeof eleccion.np_id === "string" && eleccion.np_id.length > 0 && eleccion.np_id.length <= 64 ? eleccion.np_id : null
    const tipo: EleccionDB["tipo"] = proy ? "proyecto" : npSaldo ? "saldo" : "nueva"
    const tope = proy && eleccion.tope_m3 !== null && eleccion.tope_m3 !== undefined && Number(eleccion.tope_m3) >= 0 ? Number(eleccion.tope_m3) : null
    if (eleccion.tipo === "proyecto" && !proy) return vacio(propias, { error: "Elegí el proyecto." })
    if (eleccion.tipo === "saldo" && !npSaldo) return vacio(propias, { error: "Elegí la NP con saldo." })
    const invalido = proy ? await validarProyecto(sb, ped.client_id, proy) : null
    if (invalido) return vacio(propias, { error: invalido })
    if (npSaldo && !usos.some((u) => u.np_id === npSaldo)) {
      const v = await validarSaldo(sb, ped, npSaldo)
      if ("error" in v) return vacio(propias, { error: v.error })
    }
    if (tipo !== el.tipo || proy !== el.proyecto_codigo || tope !== el.tope_m3 || npSaldo !== el.np_id) {
      const { error: e1 } = await sb.from("zomatik_np_pedido").upsert({ scheduled_dispatch_id: ped.id, tipo, proyecto_codigo: proy, tope_m3: tope, np_id: npSaldo, updated_by: usuario, updated_at: new Date().toISOString() } as never, { onConflict: "scheduled_dispatch_id" })
      if (e1) throw e1
      el = { tipo, proyecto_codigo: proy, tope_m3: tope, np_id: npSaldo }
    }
    if (proy && ped.construction_site_id) await sb.from("construction_sites").update({ zomatik_proyecto_codigo: proy } as never).eq("id", ped.construction_site_id)
  }

  // B (03/12, docs/specs/2026-12-03-np-varios-articulos.md 3.7): la primera NP del pedido no sale nueva si el cliente tiene
  // en la planta una NP con saldo del mismo hormigón, salvo «No sirve» con motivo. La pasada da el mismo error
  const freno = await frenoPorSaldo(sb, ped, el, { propias, usos, usuario, descarte: opciones.descarteSaldo ?? null })
  if (freno) return vacio(propias, { error: freno })

  // «No usar esta» del saldo del cliente (04/12): el descarte se guarda también con «saldo» y esas NP no se usan
  let descartadas: string[] = []
  if (el.tipo === "saldo") {
    const logD = (detalle: Record<string, unknown>) => actividadNp(sb, { usuario, pedidoId: ped.id, plantId: ped.plant_id, referencia: `Pedido ${ped.id.slice(0, 8)}`, detalle })
    const g = await guardarDescarte(sb, ped, el, {
      descarte: opciones.descarteSaldo ?? null, usuario,
      enActividad: async (d, extra = {}) => {
        const de = await npsPorId(sb, d.np_ids)
        await logD({ "Qué pasó": "No usar estas NP con saldo", NP: de.map((x) => x.numero || "NP").join(", ") || "-", Motivo: d.motivo, ...extra })
      },
    })
    descartadas = g === "sin_migracion" ? (opciones.descarteSaldo?.np_ids ?? []) : g
  }

  // Precio por m³ de la NP nueva (zomatik_np_precio, solo servidor): antes de planificar, así el robot ya lo encuentra
  const avisosPrecio = await precioAlSincronizar(sb, ped, el, propias, usuario, opciones, planta)

  // Lo que usa el pedido, con lo libre de cada NP
  const npsUso = await npsPorId(sb, usos.map((u) => u.np_id))
  const saldoElegida0 = el.tipo === "saldo" && el.np_id && !usos.some((u) => u.np_id === el.np_id) ? await validarSaldo(sb, ped, el.np_id) : null
  // NP reservada por un pedido viejo que no se despachó (08/12, D5): la elegida suma lo que le reservan esos pedidos (sin
  // este). Al usarla, la base suelta esos usos (`zomatik_np_pasar_de_pedido_viejo`). Solo con la función en la base: sin
  // ella la elegida vale lo libre de verdad y el resto se reparte como siempre (si no, saldrían NP de más)
  const reservaElegida = saldoElegida0 && "libre" in saldoElegida0 && el.np_id && (await hayPasarVieja(sb)) ? (await reservasViejas(sb, [el.np_id], ped.id)).get(el.np_id) ?? null : null
  const saldoElegida = saldoElegida0 && "libre" in saldoElegida0 && reservaElegida ? { ...saldoElegida0, libre: disponibleCon(saldoElegida0.libre, reservaElegida) } : saldoElegida0
  // NP con saldo de un proyecto (02/12, docs/specs/2026-12-02-aviso-np-proyecto.md): lo que no alcance va contra el mismo
  // proyecto, si sigue abierto y es del cliente; si no, como antes (NP nueva)
  let saldoProyecto: number | null = null
  let saldoProyectoCerrado: number | null = null
  if (el.tipo === "saldo" && el.np_id) {
    const npEl = npsUso.find((x) => x.id === el.np_id) ?? (await npsPorId(sb, [el.np_id]))[0]
    const cod = npEl?.proyecto_codigo ? Number(npEl.proyecto_codigo) : null
    if (cod) {
      if (await validarProyecto(sb, ped.client_id, cod)) saldoProyectoCerrado = cod
      else saldoProyecto = cod
    }
  }
  // Saldo del cliente (04/12, S4): con «saldo», después de la elegida, las demás NP con saldo del cliente que sirven (mismo
  // artículo y planta, y al final el mismo hormigón de la otra planta), de la más vieja a la más nueva, sin las
  // descartadas y del mismo R/X. Cada una revalidada. Recién después, NP nueva / adicional
  let saldoNps: { id: string; libre: number; equivalente: boolean }[] | null = null
  // (en la pasada, con el pedido ya cubierto por lo que usa, no se arma: no hace falta)
  const cubiertoUsos = usos.reduce((t, u) => t + (Number(u.m3) || 0), 0)
  if (el.tipo === "saldo" && ped.formula_id && ped.status !== "cancelled" && ped.status !== "completed" && Number(ped.quantity_m3) > cubiertoUsos + 0.001) {
    const lista: { id: string; libre: number; equivalente: boolean }[] = []
    if (saldoElegida && "libre" in saldoElegida && el.np_id) lista.push({ id: el.np_id, libre: saldoElegida.libre, equivalente: saldoElegida.equivalente })
    let remitoPed: "R" | "X" | null = opciones.remito ?? null
    if (!remitoPed) {
      try {
        const t = ((await sb.rpc("remito_tipo_para", { p_pedido_id: ped.id })).data as { tipo?: string } | null)?.tipo
        remitoPed = t === "R" || t === "X" ? t : null
      } catch {
        remitoPed = null
      }
    }
    if (!remitoPed && el.np_id) {
      const [npEl] = await npsPorId(sb, [el.np_id])
      const c = comprobanteDeNumero(npEl?.numero)
      remitoPed = c === "16" ? "X" : c === "15" ? "R" : null
    }
    const candidatas = await saldosParaPedido(sb, { clientId: ped.client_id, formulaId: ped.formula_id, plantId: ped.plant_id })
    for (const x of npsParaUsar({ saldos: candidatas, descartadas, remito: remitoPed, yaUsadas: [...usos.map((u) => u.np_id), ...(el.np_id ? [el.np_id] : [])] })) {
      const [fila] = await npsPorId(sb, [x.id])
      if (!fila) continue
      const u = await npUsableParaPedido(sb, fila, ped)
      if ("error" in u || u.libre <= 0.001) continue
      lista.push({ id: x.id, libre: u.libre, equivalente: u.equivalente })
    }
    saldoNps = lista
  }
  const saldos = await saldosDe(sb, npsUso)
  // Las NP que el pedido ya usa y son del mismo hormigón de la otra planta (04/12): no se desvinculan por fórmula y planta
  const fsUso = await formulasEquiv(sb, [ped.formula_id, ...npsUso.map((x) => x.formula_id || "")])
  // Solo una NP de saldo (no propia del pedido): un pedido con NP propia que cambia de planta sigue como siempre (se
  // desvincula y va NP de la planta nueva)
  const esEquivalente = (np: FilaNpDB) => np.scheduled_dispatch_id !== ped.id && formulasEquivalentes(fsUso.get(ped.formula_id), fsUso.get(np.formula_id || ""))
  // La edición de la NP (spec 2026-11-18): con la llave de la planta y la migración, cada NP dice si se puede editar y
  // si ya tiene una edición abierta de este pedido
  const ctxEd = llaveEdicion(planta) ? await contextoEdicion(sb, npsUso.map((x) => x.id)) : { ajustes: null, activos: new Map<string, Set<string>>() }
  const conEdicion = ctxEd.ajustes !== null
  const usoPlan: UsoPlan[] = usos
    .map((u) => ({ u, np: npsUso.find((x) => x.id === u.np_id) }))
    .filter((x) => !!x.np)
    .sort((a, b) => a.u.created_at.localeCompare(b.u.created_at))
    .map(({ u, np }) => {
      const base = { uso_id: u.id, m3: Number(u.m3), np: np!, libre: Math.max(0, saldos.get(np!.id)?.libre ?? 0), ...(esEquivalente(np!) ? { equivalente: true } : {}) }
      if (!conEdicion) return base
      const ab = edicionAbierta(ctxEd.ajustes!, np!.id, ped.id)
      return {
        ...base,
        editable: editableDe(planta, np!, ped.id, ctxEd).editable,
        edicion: ab ? { id: ab.id, estado: ab.estado, m3_uso_objetivo: ab.m3_uso_objetivo === null ? null : Number(ab.m3_uso_objetivo), fija: edicionFija(ab) } : null,
      }
    })
  const fecha = diaAR(ped.scheduled_arrival_time)
  const plan = planificarNp(
    {
      id: ped.id, status: ped.status, quantity_m3: Number(ped.quantity_m3), plant_id: ped.plant_id, client_id: ped.client_id, formula_id: ped.formula_id, fecha,
      np_tipo: el.tipo, proyecto_codigo: el.proyecto_codigo, proyecto_tope_m3: el.tope_m3,
      saldo_np: saldoElegida && "libre" in saldoElegida && el.np_id ? { id: el.np_id, libre: saldoElegida.libre } : null,
      saldo_nps: saldoNps,
      saldo_proyecto: saldoProyecto && el.np_id ? { np_id: el.np_id, codigo: saldoProyecto } : null,
      mover_fecha: opciones.mover_fecha ?? null,
    },
    usoPlan,
    propias.reduce((m, x) => Math.max(m, x.n || 0), 0),
  )
  const ahora = new Date().toISOString()
  const ref = `Pedido ${ped.id.slice(0, 8)}`
  const log = (detalle: Record<string, unknown>, action: "crear" | "editar" = "editar") => actividadNp(sb, { usuario, action, pedidoId: ped.id, plantId: ped.plant_id, referencia: ref, detalle })

  // Anular lo que no llegó a Zomatik. Si el robot tomó alguna en el medio (ya no está pendiente/error), se anulan
  // menos de las planeadas: entonces NO se crea ni se usa nada; la próxima sincronización vuelve a planear.
  let anuladas = 0
  if (plan.anular.length) {
    const { data: an, error: ea } = await sb.from("zomatik_np").update({ estado: "anulada", mensaje: ped.status === "cancelled" ? "El pedido se canceló antes de generarla" : "Se rehízo con los datos nuevos del pedido", proximo_intento: null, updated_at: ahora } as never).in("id", plan.anular).in("estado", ["pendiente", "error"])
      // Como el trigger zomatik_np_no_borrar_pedido: una NP cortada en Grabar puede estar en Zomatik y no se anula (se
      // vuelve a planear: con el pedido cancelado va a "revisar")
      .or(`paso.is.null,paso.not.in.(${PASOS_GRABADA.join(",")})`).select("id")
    if (ea) throw ea
    const ids = ((an as { id: string }[]) || []).map((x) => x.id)
    anuladas = ids.length
    // El uso se desactiva. En modo aviso se pudo despachar con la NP pendiente, pero contra ella no se remitió nada (nunca
    // llegó a Zomatik): la foto queda en 0 y lo despachado lo toma la NP que la reemplaza.
    for (const id of ids) await desvincularDeAnulada(sb, { id, numero: npsUso.find((x) => x.id === id)?.numero }, usos.filter((x) => x.np_id === id), "NP anulada")
  }
  const incompleto = anuladas < plan.anular.length
  if (incompleto) plan.avisos.push("Una NP se estaba generando mientras se cambiaba el pedido: se vuelve a mirar en la próxima pasada.")
  if (plan.revisar.length) {
    const msg = "El pedido se canceló y esta NP se cortó al grabar: puede estar en Zomatik. Buscala por la marca y decidí qué hacer con el saldo."
    await sb.from("zomatik_np").update({ estado: "revisar", mensaje: msg, proximo_intento: null, updated_at: ahora } as never).in("id", plan.revisar).in("estado", ["pendiente", "error"])
    await avisarGerenciales(sb, "NP para revisar (pedido cancelado)", [msg, ...npsUso.filter((x) => plan.revisar.includes(x.id)).map((x) => `Marca: ${x.marca}`)])
  }
  for (const d of plan.desvincular) {
    // Desactiva el uso guardando la foto de lo despachado contra esa NP hasta ahora (no le toca lo que venga después)
    await rpc(sb, "zomatik_np_desvincular", { p_uso: d.uso_id, p_motivo: d.motivo })
    const np = usoPlan.find((x) => x.uso_id === d.uso_id)?.np
    if (np) await sb.from("zomatik_np").update({ saldo_mensaje: `Sin pedido: ${d.motivo}`, updated_at: ahora } as never).eq("id", np.id)
    await log({ "Qué pasó": `${np?.numero || "La NP"} queda pendiente con su saldo (${d.motivo})` })
  }
  for (const id of plan.mover_fecha) {
    const np = npsUso.find((x) => x.id === id)
    await sb.from("zomatik_np").update({ fecha, updated_at: ahora } as never).eq("id", id) // solo en nuestro sistema: en Zomatik no hace falta (25.5)
    await log({ "Qué pasó": `${np?.numero || "La NP"} se movió a la nueva fecha del pedido (${fecha}), en el sistema` })
  }
  // Reservas (agrandar/achicar lo que usa de sus NP, y usar una NP con saldo): en la base, con la NP bloqueada. Si otro
  // tomó el saldo en el medio, se reserva menos y lo que falte va en una NP nueva.
  let falta = 0
  /** Lo que falta porque no está la función para pasar la NP del pedido viejo (va en NP nueva con su aviso). */
  let faltaSinFuncion = 0
  let usadas = 0
  /** Lo que se tomó de cada NP con saldo (para el resumen en Actividad si fueron varias). */
  const resumen: { numero: string; m3: number }[] = []
  if (!incompleto) {
    for (const a of plan.ajustar) {
      const u = usoPlan.find((x) => x.uso_id === a.uso_id)
      if (!u) continue
      const dado = Number(await rpc(sb, "zomatik_np_reservar", { p_np: u.np.id, p_pedido: ped.id, p_m3: a.m3, p_usuario: usuario })) || 0
      if (a.m3 > u.m3) falta += Math.max(0, a.m3 - dado)
    }
    if (plan.ajustar.length) await log({ "Qué pasó": "Cambió lo que el pedido usa de sus NP", Detalle: plan.ajustar.map((a) => `${a.m3} m³`).join(", ") })
    for (const u of plan.usar) {
      // La NP elegida reservada por pedidos viejos: en la base, con la NP bloqueada, se sueltan sus usos y se reserva acá
      const pasa = await usarNpConSaldo(sb, { np_id: u.np_id, m3: u.m3, pedidoId: ped.id, usuario, pasarVieja: !!reservaElegida && u.np_id === el.np_id })
      const dado = pasa.dado
      falta += Math.max(0, u.m3 - dado)
      if (pasa.sinFuncion) faltaSinFuncion += Math.max(0, u.m3 - dado)
      if (pasa.liberados.length) await logPaso(sb, { ped, fecha, usuario, npId: u.np_id, dado, liberados: pasa.liberados, reserva: reservaElegida, log })
      if (dado > 0) {
        usadas++
        const [usada] = await npsPorId(sb, [u.np_id])
        const traida = !!usada && esNpTraida(usada.marca)
        const sinProgramar = !!usada && !usada.scheduled_dispatch_id && esNpSinProgramar(usada.marca)
        // Otra fórmula del mismo artículo (03/12, D4): la NP toma la del pedido si nadie más la usa ni tiene remitos (si no,
        // el remito no la encuentra y la próxima sincronización la desvincula)
        if (usada && usada.formula_id && ped.formula_id && usada.formula_id !== ped.formula_id) await tomarFormula(sb, usada, ped, log)
        // NP traída de Zomatik o sin programar (08/12, D10): toma la fecha del pedido (solo en el sistema, como "mover la
        // NP" de 25.5), si nadie más la usa
        if ((traida || sinProgramar) && String(usada.fecha) !== fecha) {
          const otros = (await usosDe(sb, "np_id", [usada.id])).filter((x) => x.activo && x.scheduled_dispatch_id !== ped.id)
          if (!otros.length) await sb.from("zomatik_np").update({ fecha, updated_at: ahora } as never).eq("id", usada.id)
        }
        const equiv = !!usada && !!usada.plant_id && usada.plant_id !== ped.plant_id
        if (equiv) plan.avisos.push(msjUsaEquivalente(usada.numero, plantas[usada.plant_id!]?.name || "otra planta"))
        resumen.push({ numero: usada?.numero || "NP", m3: dado })
        // (pasada de pedidos viejos: la línea ya la dejó `logPaso`)
        if (!pasa.liberados.length) await log({ "Qué pasó": sinProgramar ? MSJ_SIN_PROGRAMAR.act_usada(dado, usada.numero) : traida ? `El pedido usa ${dado} m³ de la NP traída de Zomatik${equiv ? ` (renglón de ${plantas[usada.plant_id!]?.name || "otra planta"}, mismo hormigón: el remito va a mano)` : ""}` : `El pedido usa ${dado} m³ de una NP con saldo (reprogramado)`, NP: usada?.numero || npsUso.find((x) => x.id === u.np_id)?.numero || u.np_id }, "crear")
      }
    }
  }
  const crear = incompleto ? [] : [...plan.crear]
  // El proyecto de la NP con saldo vale solo si el pedido la sigue usando (no se desvinculó al cambiar fórmula o fecha)
  const desvinculados = new Set(plan.desvincular.map((d) => d.uso_id))
  const sigueSaldo = (cod: number | null) =>
    cod && el.np_id ? saldoProyectoEnUso({ np_id: el.np_id, codigo: cod }, usoPlan.filter((u) => !desvinculados.has(u.uso_id)).map((u) => u.np.id), plan.usar.map((u) => u.np_id)) : null
  const proyResto = sigueSaldo(saldoProyecto)
  if (falta > 0.001) {
    const n = Math.max(0, ...crear.map((c) => c.n), ...propias.map((x) => x.n || 0))
    // NP con saldo de un proyecto: el resto, contra el mismo proyecto (02/12)
    crear.push({ n: n + 1, tipo: proyResto ? "proyecto" : "nueva", m3: Math.round(falta * 1000) / 1000, proyecto_codigo: proyResto, es_adicional: true })
    // Sin la función para pasar la NP del pedido viejo (08/12): ese pedazo con su aviso; el resto, la carrera de siempre
    const sinFuncion = Math.round(Math.min(falta, faltaSinFuncion) * 1000) / 1000
    const carrera = Math.round((falta - sinFuncion) * 1000) / 1000
    if (sinFuncion > 0.001) plan.avisos.push(msjNoSePudoPasar(sinFuncion, proyResto))
    if (carrera > 0.001) plan.avisos.push(`Otro pedido tomó parte del saldo en el mismo momento: ${carrera} m³ van en una NP ${proyResto ? `contra el proyecto ${proyResto}` : "nueva"}.`)
  }
  if (sigueSaldo(saldoProyectoCerrado) && crear.some((c) => c.tipo === "nueva"))
    plan.avisos.push(`La NP es del proyecto ${saldoProyectoCerrado}, que ya no está abierto (o es de otro cliente): lo que falta va en una NP nueva, a precio de lista.`)
  let creadas = 0
  for (const c of crear) {
    const fila = {
      scheduled_dispatch_id: ped.id, n: c.n, marca: marcaNp(ped.id, c.n), tipo: c.tipo, es_adicional: c.es_adicional, proyecto_codigo: c.proyecto_codigo,
      plant_id: ped.plant_id, client_id: ped.client_id, formula_id: ped.formula_id, fecha, m3: c.m3, estado: "pendiente", proximo_intento: ahora, created_by: usuario,
      // El vendedor de la NP: el de quien guarda el pedido ahora (sesión del servidor), no el que lo cargó primero
      vendedor_usuario_id: opciones.usuarioId ?? null,
    }
    // La NP y su uso juntos, en una sola transacción de la base (nunca una NP sin uso)
    const npId = await rpc(sb, "zomatik_np_crear_con_uso", { p: fila })
    if (!npId) continue // otro proceso la creó recién (marca o número repetidos)
    creadas++
    await log({ "Qué pasó": c.es_adicional ? `NP adicional${c.tipo === "proyecto" ? ` contra el proyecto ${c.proyecto_codigo}` : ""} por ${c.m3} m³ (el pedido se agrandó)` : `NP ${c.tipo === "proyecto" ? `contra el proyecto ${c.proyecto_codigo}` : "nueva"} por ${c.m3} m³: pendiente de generar`, Marca: fila.marca }, "crear")
  }
  // Saldo del cliente (04/12): si el pedido tomó el saldo de más de una NP, un resumen en Actividad
  if (resumen.length > 1) await log({ "Qué pasó": msjResumenSaldo(resumen, crear.reduce((t, c) => t + Number(c.m3 || 0), 0)) })
  // Editar la NP en Zomatik en vez de una NP adicional o de dejar saldo (spec 2026-11-18): queda "pendiente" 2 min
  let editadas = 0
  let edicion: { numero: string | null; m3: number } | null = null
  // Cambió solo la fibra del pedido (Bautista 25/11, spec 2026-11-25 3.5) o su bombeo (spec 2026-12-02, 6.5): la NP con
  // fibra o con bombeo nuestro también se edita, con la misma llave y el mismo camino que un cambio de m³
  const editarFibra = conEdicion && !incompleto && ped.status !== "cancelled" ? await edicionesPorFibra(sb, ped, usoPlan, plan.editar, !!bombeoDe(planta)) : []
  const aEditar = [...plan.editar, ...editarFibra]
  if (conEdicion && !incompleto && aEditar.length) ({ editadas, ultima: edicion } = await aplicarEdiciones(sb, ped, aEditar, usoPlan, ctxEd.ajustes!, usuario, log))
  // La edición agrega el bombeo a la NP (2026-12-15): para el aviso de la pantalla
  const agregaBombeo = editadas > 0 && editarFibra.some((e) => e.agrega)
  // Las ediciones abiertas que el plan ya no pide se anulan (salvo las fijas). Un pedido completo no: lo resuelve el robot
  // (con el ajuste al finalizar prendido se anula; si no, termina igual)
  if (!incompleto && ped.status !== "completed") {
    try {
      await anularEdicionesSobrantes(sb, ped, new Set(conEdicion ? aEditar.map((e) => e.np_id) : []), log)
    } catch (e) {
      // No rompe el guardado del pedido: la próxima sincronización lo vuelve a intentar
      console.error("[zomatik-np] anular ediciones", ped.id, (e as Error)?.message)
    }
  }
  // Los avisos no se repiten: si el último aviso de este pedido dice lo mismo, no se vuelve a grabar
  if (plan.avisos.length) {
    const texto = plan.avisos.join(" · ")
    const { data: ult } = await sb.from("activity_log").select("details").eq("entity", "zomatik_np").eq("entity_id", ped.id).eq("reference", ref).order("created_at", { ascending: false }).limit(20)
    const yaEsta = ((ult as { details: { Aviso?: string } | null }[]) || []).some((x) => x.details?.Aviso === texto)
    if (!yaEsta) await log({ "Qué pasó": "Aviso de la NP", Aviso: texto })
  }
  await marcarPendientes(sb, [...new Set([...(await usosDe(sb, "scheduled_dispatch_id", [ped.id])).map((u) => u.np_id), ...propias.map((x) => x.id)])], ahora)
  usos = (await usosDe(sb, "scheduled_dispatch_id", [ped.id])).filter((u) => u.activo)
  const nps = await npsPorId(sb, usos.map((u) => u.np_id))
  return { activo: true, creadas, usadas, desvinculadas: plan.desvincular.length, anuladas, avisos: [...plan.avisos, ...avisosPrecio], nps, editadas, edicion, ...(agregaBombeo ? { agregaBombeo } : {}) }
}

/**
 * Reserva una NP con saldo para el pedido. Con `pasarVieja` (la NP elegida, reservada por pedidos viejos sin despachar,
 * 08/12): `zomatik_np_pasar_de_pedido_viejo` suelta esos usos y reserva, todo con la NP bloqueada (D6). Sin la función en la
 * base: `zomatik_np_reservar` (solo lo libre) y `sinFuncion` (lo que falte va en NP nueva con su aviso).
 */
async function usarNpConSaldo(sb: SB, o: { np_id: string; m3: number; pedidoId: string; usuario: string; pasarVieja: boolean }): Promise<{ dado: number; liberados: LiberadoViejo[]; sinFuncion: boolean }> {
  const args = { p_np: o.np_id, p_pedido: o.pedidoId, p_m3: o.m3, p_usuario: o.usuario }
  if (o.pasarVieja) {
    const { data, error } = await sb.rpc("zomatik_np_pasar_de_pedido_viejo", args)
    if (!error) {
      const r = (data ?? {}) as { m3?: number | string; liberados?: LiberadoViejo[] | null }
      const liberados = (Array.isArray(r.liberados) ? r.liberados : []).filter((l) => l && typeof l.pedido_id === "string").map((l) => ({ pedido_id: l.pedido_id, m3: Number(l.m3) || 0, dia: String(l.dia ?? "").slice(0, 10) }))
      return { dado: Number(r.m3) || 0, liberados, sinFuncion: false }
    }
    if (!faltaFuncion(error)) throw error
    memoriaPasar = { valor: false, hasta: Date.now() + MEMORIA_PASAR_MS }
    return { dado: Number(await rpc(sb, "zomatik_np_reservar", args)) || 0, liberados: [], sinFuncion: true }
  }
  return { dado: Number(await rpc(sb, "zomatik_np_reservar", args)) || 0, liberados: [], sinFuncion: false }
}

/** Un uso de un pedido viejo que la base soltó al pasar la NP (lo devuelve `zomatik_np_pasar_de_pedido_viejo`). */
type LiberadoViejo = { pedido_id: string; m3: number; dia: string }

/** Actividad de la NP que pasó de pedidos viejos al pedido nuevo: en el nuevo y en cada viejo (7 de la spec del 08/12). */
async function logPaso(sb: SB, o: { ped: PedidoDB; fecha: string; usuario: string; npId: string; dado: number; liberados: LiberadoViejo[]; reserva: ReservaVieja | null; log: (d: Record<string, unknown>, action?: "crear" | "editar") => Promise<void> }): Promise<void> {
  const [np] = await npsPorId(sb, [o.npId])
  const numero = np?.numero || "la NP"
  const r: ReservaVieja = {
    m3: Math.round(o.liberados.reduce((t, l) => t + l.m3, 0) * 1000) / 1000,
    pedidos: o.liberados.map((l) => ({ id: l.pedido_id, dia: l.dia, m3: l.m3, suspendido: !!o.reserva?.pedidos.find((p) => p.id === l.pedido_id)?.suspendido })),
  }
  if (o.dado > 0) await o.log({ "Qué pasó": msjActividadNuevo(o.dado, numero, r), NP: numero, "Pedido viejo": o.liberados.map((l) => l.pedido_id.slice(0, 8)).join(", ") }, "crear")
  const { data: ps } = await sb.from("scheduled_dispatches").select("id, plant_id").in("id", o.liberados.map((l) => l.pedido_id))
  const planta = new Map(((ps as { id: string; plant_id: string | null }[] | null) || []).map((p) => [p.id, p.plant_id]))
  for (const l of o.liberados) {
    await actividadNp(sb, {
      usuario: o.usuario, pedidoId: l.pedido_id, plantId: planta.get(l.pedido_id) ?? o.ped.plant_id, referencia: `Pedido ${l.pedido_id.slice(0, 8)}`,
      detalle: { "Qué pasó": msjActividadViejo(numero, o.ped.id, o.fecha), NP: numero, "Pedido nuevo": o.ped.id.slice(0, 8), "m³": l.m3 },
    })
  }
}

/** «No sirve» del aviso de NP con saldo (03/12, 3.7): por qué el pedido va con NP nueva y qué NP se descartaron. */
export type DescarteSaldo = { motivo: string; np_ids: string[] }

/** Faltan las columnas del descarte (la migración 202612031200_np_descarte_saldo.sql sin correr). */
const faltaDescarte = (e: unknown) => {
  const x = (e ?? {}) as { code?: string; message?: string }
  return x.code === "42703" || x.code === "PGRST204" || /descarte_/i.test(String(x.message || ""))
}

/** El descarte guardado del pedido; "sin_migracion" si faltan las columnas. */
async function descarteGuardado(sb: SB, pedidoId: string): Promise<DescarteSaldo | null | "sin_migracion"> {
  const { data, error } = await sb.from("zomatik_np_pedido").select("descarte_motivo, descarte_np_ids").eq("scheduled_dispatch_id", pedidoId).maybeSingle()
  if (error) {
    if (faltaDescarte(error)) return "sin_migracion"
    throw error
  }
  const d = data as { descarte_motivo?: string | null; descarte_np_ids?: string[] | null } | null
  return d?.descarte_motivo ? { motivo: d.descarte_motivo, np_ids: d.descarte_np_ids || [] } : null
}

const m3Libre = (n: number) => `${String(Math.round(Number(n) * 1000) / 1000).replace(".", ",")} m³`

/**
 * Control B del servidor (3.7): pedido activo, «NP nueva» o «NP de un proyecto», sin NP propia viva ni usos y con
 * fórmula. Las NP que frenan son las de `npsConSaldo` (mismo cliente, artículo y planta, con libre; con proyecto, solo las
 * de ese proyecto) que no están en el descarte. Guarda el descarte que vino (si cambió). Devuelve el error o null. Sin la
 * migración no corre (queda el control de la pantalla) y el motivo va igual a Actividad.
 */
async function frenoPorSaldo(sb: SB, ped: PedidoDB, el: EleccionDB, o: { propias: FilaNpDB[]; usos: UsoDB[]; usuario: string; descarte: DescarteSaldo | null }): Promise<string | null> {
  if (el.tipo !== "nueva" && el.tipo !== "proyecto") return null
  if (ped.status === "cancelled" || ped.status === "completed" || !ped.formula_id) return null
  if (o.usos.length) return null
  // Una NP propia vigente cuenta como «ya tiene NP» salvo que la use activa OTRO pedido (08/12, D7: la NP del pedido viejo
  // que pasó a un pedido nuevo sigue siendo «propia» del viejo; al reprogramarlo, el freno tiene que correr)
  const vigentes = o.propias.filter((x) => VIGENTES.includes(x.estado))
  if (vigentes.length) {
    const deOtros = new Set((await usosDe(sb, "np_id", vigentes.map((x) => x.id))).filter((u) => u.activo && u.scheduled_dispatch_id && u.scheduled_dispatch_id !== ped.id).map((u) => u.np_id))
    if (vigentes.some((x) => !deOtros.has(x.id))) return null
  }
  const ref = `Pedido ${ped.id.slice(0, 8)}`
  const log = (detalle: Record<string, unknown>) => actividadNp(sb, { usuario: o.usuario, pedidoId: ped.id, plantId: ped.plant_id, referencia: ref, detalle })
  // NP reservada por un pedido viejo (08/12): solo frena con la función de la base (sin ella no se puede usar, D9)
  const pasarVieja = await hayPasarVieja(sb)
  const nps = await npsConSaldo({ sb, clientId: ped.client_id, formulaId: ped.formula_id, plantId: ped.plant_id, conReservadaVieja: pasarVieja, excluirPedido: ped.id })
  const enActividad = (d: DescarteSaldo, extra: Record<string, unknown> = {}) => {
    const de = nps.filter((x) => d.np_ids.includes(x.id))
    return log({ "Qué pasó": "NP nueva aunque había NP con saldo", NP: de.map((x) => x.numero || "NP").join(", ") || "-", Libres: de.map((x) => m3Libre(disponibleCon(x.libre, x.reservada_vieja))).join(", ") || "-", Motivo: d.motivo, ...extra })
  }
  const g = await guardarDescarte(sb, ped, el, { descarte: o.descarte, usuario: o.usuario, enActividad })
  if (g === "sin_migracion") return null
  const descartadas = g
  const { lista } = candidatosAvisoNp({ sistema: nps, zomatik: [], formulaId: ped.formula_id, proyectoCodigo: el.tipo === "proyecto" ? el.proyecto_codigo : null, max: 1000, pasarVieja })
  const frenan = npsQueFrenan(lista, { descartadas })
  if (!frenan.length) return null
  const texto = msjHaySaldo(frenan.map((x) => x.numero))
  // Actividad una vez por pedido y por conjunto de NP (el texto lleva los números)
  const { data: ult } = await sb.from("activity_log").select("details").eq("entity", "zomatik_np").eq("entity_id", ped.id).eq("reference", ref).order("created_at", { ascending: false }).limit(20)
  if (!((ult as { details: { Aviso?: string } | null }[]) || []).some((x) => x.details?.Aviso === texto)) {
    await log({ "Qué pasó": "No se generó la NP: hay NP con saldo de este hormigón", Aviso: texto, NP: frenan.map((x) => x.numero).join(", "), Libres: frenan.map((x) => m3Libre(x.libre ?? 0)).join(", ") })
  }
  return texto
}

/**
 * Guarda «No sirve» / «No usar esta» del pedido (el motivo y las NP descartadas), si vino y cambió, y devuelve las NP
 * descartadas (las que vinieron o las guardadas). Lo usan el freno B («NP nueva») y el saldo del cliente («saldo», 04/12).
 * Sin la migración del descarte: "sin_migracion" (el motivo va igual a Actividad, sin guardarse).
 */
async function guardarDescarte(sb: SB, ped: PedidoDB, el: EleccionDB, o: { descarte: DescarteSaldo | null; usuario: string; enActividad: (d: DescarteSaldo, extra?: Record<string, unknown>) => Promise<void> }): Promise<string[] | "sin_migracion"> {
  const descarte = o.descarte && motivoDescarteValido(o.descarte.motivo) ? { motivo: o.descarte.motivo.trim(), np_ids: [...new Set(o.descarte.np_ids)].sort() } : null
  const guardado = await descarteGuardado(sb, ped.id)
  if (guardado === "sin_migracion") {
    if (descarte) await o.enActividad(descarte, { Guardado: "no (falta la migración)" })
    return "sin_migracion"
  }
  if (!descarte) return guardado?.np_ids ?? []
  const igual = guardado && guardado.motivo === descarte.motivo && [...guardado.np_ids].sort().join(",") === descarte.np_ids.join(",")
  if (!igual) {
    const ahora = new Date().toISOString()
    const { error } = await sb.from("zomatik_np_pedido").upsert({
      scheduled_dispatch_id: ped.id, tipo: el.tipo, proyecto_codigo: el.proyecto_codigo, tope_m3: el.tope_m3, np_id: el.np_id, updated_by: o.usuario, updated_at: ahora,
      descarte_motivo: descarte.motivo, descarte_np_ids: descarte.np_ids, descarte_por: o.usuario, descarte_at: ahora,
    } as never, { onConflict: "scheduled_dispatch_id" })
    if (error) {
      if (!faltaDescarte(error)) throw error
      await o.enActividad(descarte, { Guardado: "no (falta la migración)" })
      return "sin_migracion"
    }
    await o.enActividad(descarte)
  }
  return descarte.np_ids
}

/**
 * La NP que usa el pedido tiene otra fórmula del mismo artículo (03/12, D4): toma la del pedido si nadie más la usa (activo)
 * ni tiene remitos. Vale para cualquier NP. Queda en Actividad.
 */
async function tomarFormula(sb: SB, np: FilaNpDB, ped: PedidoDB, log: (d: Record<string, unknown>) => Promise<void>): Promise<void> {
  const art = await articuloDe(sb, [np.formula_id || "", ped.formula_id])
  const a1 = art.get(np.formula_id || ""), a2 = art.get(ped.formula_id)
  if (!a1 || a1 !== a2) return
  if (await usadaConSuFormula(sb, np.id, ped.id)) return
  const { data: hecho, error } = await sb.from("zomatik_np").update({ formula_id: ped.formula_id, updated_at: new Date().toISOString() } as never).eq("id", np.id).eq("formula_id", np.formula_id!).select("id")
  if (error) throw error
  if (!((hecho as unknown[] | null) || []).length) return
  const { data: fs } = await sb.from("formulas").select("id, code").in("id", [np.formula_id!, ped.formula_id])
  const code = new Map(((fs as { id: string; code: string }[] | null) || []).map((f) => [f.id, f.code]))
  await log({ "Qué pasó": `La NP toma la fórmula del pedido (${code.get(np.formula_id!) || "?"} → ${code.get(ped.formula_id) || "?"}, mismo artículo)`, NP: np.numero || np.id })
}

/**
 * El precio al sincronizar: si el pedido cambió de fórmula, el precio de la otra vuelve a la lista (pase quien pase);
 * si vino un precio y la persona puede (precios_np.editar y ajustar el pedido) y la NP es nueva (o el resto de un
 * proyecto con tope), se guarda. Devuelve los avisos (sin montos). Sin la migración, nada.
 * Precios por renglón (spec 2026-12-11-pedido-precio-items): con la misma regla, después del hormigón y antes de
 * planificar (D9). Al cambiar de fórmula se mantienen (D5); con «Usar NP con saldo» o proyecto sin tope se borran (D6).
 * Sin sus columnas, si llegan, no se guardan y se avisa (D10).
 */
async function precioAlSincronizar(sb: SB, ped: PedidoDB, el: EleccionDB, propias: FilaNpDB[], usuario: string, o: { precio?: number | null; preciosItems?: PreciosItems | null; usuario?: UsuarioPermisos; remito?: "R" | "X" | null }, planta?: PlantaNpDB): Promise<string[]> {
  const ref = `Pedido ${ped.id.slice(0, 8)}`
  const log = (detalle: Record<string, unknown>) => actividadNp(sb, { usuario, pedidoId: ped.id, plantId: ped.plant_id, referencia: ref, detalle })
  // R/X: el mismo que usó la línea del precio en pantalla (viene con el precio); si no vino, el del pedido (como el robot)
  let rx: string | null | undefined
  const remito = async () => (rx !== undefined ? rx : (rx = o.remito || ((await sb.rpc("remito_tipo_para", { p_pedido_id: ped.id })).data as { tipo?: string } | null)?.tipo || null))
  try {
    if (ped.formula_id && (await limpiarPrecioOtraFormula(sb, ped.id, ped.formula_id))) await log({ "Qué pasó": "El pedido cambió de fórmula: el precio vuelve a la lista" })
    if (!ped.formula_id) return []
    if (!(el.tipo === "nueva" || (el.tipo === "proyecto" && el.tope_m3 !== null))) {
      // "Usar NP con saldo" o proyecto sin tope (punto 9): el precio puesto a mano se borra, así el resto que vaya en una
      // NP nueva sale con la lista. Pase quien pase (como el cambio de fórmula); si la NP ya salió, no se toca.
      const f = await filaPrecio(sb, ped.id)
      if (f?.origen === "manual" && f.formula_id === ped.formula_id && !precioBloqueado(propias, ped.formula_id))
        await guardarPrecio(sb, { pedidoId: ped.id, precio: null, formulaId: ped.formula_id, remito: await remito(), usuario }, log)
      // Los de los renglones también (D6), si ninguna NP nueva del pedido salió
      if (hayItemsEnFila(f) && !algunaNpSalio(propias))
        await guardarPreciosItems(sb, { pedidoId: ped.id, items: { bombeo_m3: null, bomba: null, fibra_kg: null }, remito: null, usuario, bombaTipo: null }, log)
      return []
    }
    const avisos: string[] = []
    const puede = puedeVerPrecioNp(o.usuario, ped)
    if (o.precio !== undefined && puede && (o.precio === null || precioValido(o.precio))) {
      const g = await guardarPrecio(sb, { pedidoId: ped.id, precio: o.precio, formulaId: ped.formula_id, remito: await remito(), usuario }, log)
      if (g.bloqueado) avisos.push(MSJ_PRECIO_BLOQUEADO)
    }
    const items = o.preciosItems
    const conItems = !!items && (["bombeo_m3", "bomba", "fibra_kg"] as const).some((k) => items[k] !== undefined)
    if (conItems && puede) {
      const g = (await hayPreciosItemsPedido(sb))
        ? await guardarPreciosItems(sb, { pedidoId: ped.id, items: items!, remito: await remito(), usuario, ...(await itemsQueVanDelPedido(sb, ped, planta)) }, log)
        : { ok: false, sinMigracion: true, bloqueado: false, error: undefined }
      if (g.sinMigracion) avisos.push(MSJ_SIN_MIGRACION_ITEMS_PEDIDO)
      // La base no los guardó (un valor fuera de rango, falta el tipo de la bomba): se avisa, el pedido sigue
      else if (!g.ok) avisos.push(msjPreciosItemsNoGuardados(g.error))
      if (g.bloqueado && !avisos.includes(MSJ_PRECIO_BLOQUEADO)) avisos.push(MSJ_PRECIO_BLOQUEADO)
    }
    return avisos
  } catch (e) {
    if (faltaMigracionPrecio(e)) return []
    throw e
  }
}

/**
 * Qué renglones del pedido GUARDADO van a la NP (D7 de 2026-12-11-pedido-precio-items) y sus artículos: m³ bombeados y
 * bomba con bomba de Rebucret, la llave del bombeo de la planta y (pluma) el artículo de la pluma; la fibra con fibra en
 * el pedido y la llave de la fibra. `bombaTipo`: el del pedido (D2).
 */
async function itemsQueVanDelPedido(sb: SB, ped: PedidoDB, planta: PlantaNpDB | undefined): Promise<ArticulosItems & { bombaTipo: TipoBomba | null }> {
  const bo = bombeoDe(planta)
  const fib = fibraDe(planta)
  const crudo = bo ? await pedidoBombeoDe(sb, ped.id) : null
  const bom = bombeoDelPedido(crudo)
  const pluma = crudo?.bomba_tipo === "pluma"
  const conPluma = !pluma || !!bo?.plumaArticulo
  let kgM3 = 0
  if (fib) {
    const { data, error } = await sb.from("scheduled_dispatches").select("fiber_kg_per_m3").eq("id", ped.id).maybeSingle()
    if (error) throw error
    kgM3 = Number((data as { fiber_kg_per_m3?: number | string | null } | null)?.fiber_kg_per_m3) || 0
  }
  return {
    bombaTipo: bom ? (pluma ? "pluma" : "arrastre") : null,
    va: {
      bombeo_m3: !!bo && !!bom && bom.m3 > 0 && conPluma,
      bomba: !!bo && !!bom && conPluma && (pluma ? bom.pluma : bom.unidades) > 0,
      fibra_kg: !!fib && kgM3 > 0,
    },
    fibraArticulo: fib?.articulo ?? null,
    bombeoArticulos: bo ? { m3: bo.m3Articulo, bomba: pluma ? bo.plumaArticulo : bo.arrastreArticulo } : null,
  }
}

/**
 * "NP con saldo: pendiente" desde cuándo (precisión del 23/10): una NP en Zomatik con saldo y sin pedido activo queda
 * pendiente desde que pasó (sin preguntar ni vencer); si vuelve a tener un pedido activo, deja de estarlo.
 */
async function marcarPendientes(sb: SB, npIds: string[], ahora: string) {
  const nps = (await npsPorId(sb, npIds)).filter((x) => x.estado === "ok")
  if (!nps.length) return
  const saldos = await saldosDe(sb, nps)
  for (const x of nps) {
    const pendiente = npConSaldo(x, saldos.get(x.id)!)
    if (pendiente && !x.saldo_desde) await sb.from("zomatik_np").update({ saldo_desde: ahora } as never).eq("id", x.id).is("saldo_desde", null)
    if (!pendiente && x.saldo_desde && x.saldo_decision !== "devolver" && x.saldo_decision !== "cerrada") await sb.from("zomatik_np").update({ saldo_desde: null } as never).eq("id", x.id)
  }
}

// ---------------------------------------------------------------------------
// NP con saldo (Programación) y qué hacer con el saldo
// ---------------------------------------------------------------------------

export type NpSaldo = {
  id: string; numero: string | null; zomatik_codigo: number | null; m3: number; libre: number; comprometido: number; fecha: string; fecha_zomatik: string | null
  saldo_decision: string | null; saldo_mensaje: string | null; pendiente_desde: string | null; plant_id: string | null; client_id: string | null; cliente: string | null
  formula_id: string | null; formula: string | null; construction_site_id: string | null; obra: string | null; con_pedido_activo: boolean
  /** El proyecto de Zomatik de la NP (null = NP de lista). */
  proyecto_codigo: number | null
  /** Traída de Zomatik (no la generó el sistema): no se vacía sola. */
  traida: boolean
  /** R si es NP, X si es NP2 (null si no se sabe). */
  remito: "R" | "X" | null
  /** Con `formulaId`: es de otra fórmula del mismo artículo y ya la usa otro pedido (o tiene remitos) con la suya. */
  formula_fija?: boolean
  /** Con `conReservadaVieja` (08/12): lo que le tienen reservado pedidos de días pasados que no se despacharon (o null).
   *  `libre` sigue siendo el libre de verdad. */
  reservada_vieja?: ReservaVieja | null
  /** NP sin programar (08/12): los datos para precargar el pedido (sin precio). null si no lo es. Solo con cliente. */
  sin_programar?: DatosSinProgramarPublico | null
}

/**
 * NP del sistema en Zomatik con saldo. `lista`: las que van a "NP con saldo" (sin pedido activo, sin cerrar).
 * Con `clientId` y `formulaId`: las que sirven para "Traer NP de Zomatik" (mismo cliente y artículo, con algo libre).
 * Con `plantId`: solo las de esa planta (o sin planta).
 */
export async function npsConSaldo(o: { clientId?: string | null; formulaId?: string | null; plantId?: string | null; sb?: SB; conReservadaVieja?: boolean; excluirPedido?: string | null } = {}): Promise<NpSaldo[]> {
  const sb = o.sb ?? sbServicio()
  let q = sb.from("zomatik_np").select(COLUMNAS_NP).eq("estado", "ok").order("fecha", { ascending: false }).limit(300)
  if (o.clientId) q = q.eq("client_id", o.clientId)
  if (o.plantId) q = q.or(`plant_id.is.null,plant_id.eq.${o.plantId}`)
  const { data, error } = await q
  if (error) throw error
  const vivas = ((data as unknown as FilaNpDB[]) || []).filter((x) => x.saldo_decision !== "cerrada")
  // Con el ajuste a lo despachado en marcha no se muestran (decisión 16): su libre está por bajar. Las que ya están
  // "para devolver" sí (el ajuste las deja en revisar y falta «Ya la devolví»)
  const ajustandose = await npsAjustandose(sb, vivas.map((x) => x.id), { soloEnMarcha: true })
  const nps = vivas.filter((x) => x.saldo_decision === "devolver" || !ajustandose.has(x.id))
  const saldos = await saldosDe(sb, nps)
  // NP reservada por un pedido viejo que no se despachó (08/12): con cliente y la opción, también entran las que tienen
  // algo reservado por esos pedidos (sin el pedido que se guarda)
  const viejas = o.clientId && o.conReservadaVieja ? await reservasViejas(sb, nps.map((x) => x.id), o.excluirPedido ?? null) : new Map<string, ReservaVieja>()
  let elegidas = nps.filter((x) => {
    const sd = saldos.get(x.id)
    if (!sd) return false
    return o.clientId ? sd.libre + (viejas.get(x.id)?.m3 ?? 0) > 0.001 && x.saldo_decision !== "devolver" : npConSaldo(x, sd)
  })
  // NP sin programar (08/12, D12): la lista general no las trae (van a su sección), salvo sin la migración (como hoy)
  if (!o.clientId && elegidas.some((x) => esNpSinProgramar(x.marca)) && (await haySinProgramar(sb))) elegidas = elegidas.filter((x) => !esNpSinProgramar(x.marca))
  if (o.clientId && o.formulaId) {
    const art = await articuloDe(sb, [o.formulaId, ...elegidas.map((x) => x.formula_id || "")])
    const quiere = art.get(o.formulaId)
    elegidas = elegidas.filter((x) => x.formula_id === o.formulaId || (!!quiere && art.get(x.formula_id || "") === quiere))
  }
  // Otra fórmula del mismo artículo que ya usa otro pedido o tiene remitos: no puede tomar la del pedido (`npUsable`)
  const fija = new Set<string>()
  if (o.clientId && o.formulaId) {
    const otras = elegidas.filter((x) => x.formula_id && x.formula_id !== o.formulaId)
    const usadas = await Promise.all(otras.map((x) => usadaConSuFormula(sb, x.id, null)))
    otras.forEach((x, i) => usadas[i] && fija.add(x.id))
  }
  if (!elegidas.length) return []
  const pedIds = [...new Set(elegidas.map((x) => x.scheduled_dispatch_id).filter(Boolean) as string[])]
  const [{ data: cli }, { data: frm }, { data: peds }] = await Promise.all([
    sb.from("clients").select("id, name").in("id", [...new Set(elegidas.map((x) => x.client_id).filter(Boolean) as string[])]),
    sb.from("formulas").select("id, code").in("id", [...new Set(elegidas.map((x) => x.formula_id).filter(Boolean) as string[])]),
    pedIds.length ? sb.from("scheduled_dispatches").select("id, construction_site_id, construction_sites(name)").in("id", pedIds) : Promise.resolve({ data: [] }),
  ])
  const nombre = new Map(((cli as { id: string; name: string }[]) || []).map((c) => [c.id, c.name]))
  const codigo = new Map(((frm as { id: string; code: string }[]) || []).map((f) => [f.id, f.code]))
  const obra = new Map(((peds as { id: string; construction_site_id: string | null; construction_sites?: { name?: string } | null }[]) || []).map((p) => [p.id, p]))
  // NP sin programar con cliente (aviso, caja, traer): sus datos para precargar, sin precio (08/12)
  const sinProg = o.clientId ? await datosSinProgramar(sb, elegidas.filter((x) => esNpSinProgramar(x.marca)).map((x) => x.id)) : new Map<string, DatosSinProgramarPublico>()
  const obrasSp = [...new Set([...sinProg.values()].map((d) => d.construction_site_id).filter(Boolean) as string[])]
  const { data: obrasSinProg } = obrasSp.length ? await sb.from("construction_sites").select("id, name").in("id", obrasSp) : { data: [] }
  const nombreObraSp = new Map(((obrasSinProg as { id: string; name: string }[] | null) || []).map((x) => [x.id, x.name]))
  return elegidas.map((x) => {
    const sd = saldos.get(x.id)!
    const sp = sinProg.get(x.id) ?? null
    const o2 = x.scheduled_dispatch_id ? obra.get(x.scheduled_dispatch_id) : sp?.construction_site_id ? { construction_site_id: sp.construction_site_id, construction_sites: { name: nombreObraSp.get(sp.construction_site_id) } } : undefined
    return {
      id: x.id, numero: x.numero, zomatik_codigo: x.zomatik_codigo, m3: Number(x.m3), libre: sd.libre, comprometido: sd.comprometido, fecha: String(x.fecha), fecha_zomatik: x.fecha_zomatik ?? null,
      saldo_decision: x.saldo_decision ?? null, saldo_mensaje: x.saldo_mensaje ?? null, pendiente_desde: x.saldo_desde ?? x.updated_at ?? null, plant_id: x.plant_id ?? null, client_id: x.client_id ?? null, cliente: nombre.get(x.client_id || "") || null,
      formula_id: x.formula_id ?? null, formula: codigo.get(x.formula_id || "") || null, construction_site_id: o2?.construction_site_id ?? null, obra: o2?.construction_sites?.name ?? null,
      con_pedido_activo: sd.conPedidoActivo,
      proyecto_codigo: x.proyecto_codigo ?? null,
      traida: esNpTraida(x.marca),
      remito: comprobanteDeNumero(x.numero) === "16" ? "X" : comprobanteDeNumero(x.numero) === "15" ? "R" : null,
      formula_fija: fija.has(x.id),
      ...(o.conReservadaVieja ? { reservada_vieja: viejas.get(x.id) ?? null } : {}),
      ...(o.clientId && esNpSinProgramar(x.marca) ? { sin_programar: sp } : {}),
    }
  })
}

/**
 * Lo que tienen reservado de cada NP los pedidos viejos sin despachar (`pedidoViejoSinDespachar`, el criterio de
 * «Pendientes de días anteriores»), sin `excluirPedido`. Solo las NP con alguna reserva.
 */
export async function reservasViejas(sb: SB, npIds: string[], excluirPedido: string | null, ahora: number = Date.now()): Promise<Map<string, ReservaVieja>> {
  const out = new Map<string, ReservaVieja>()
  if (!npIds.length) return out
  const usos = (await usosDe(sb, "np_id", npIds)).filter((u) => u.activo && u.scheduled_dispatch_id && u.scheduled_dispatch_id !== excluirPedido)
  const ids = [...new Set(usos.map((u) => u.scheduled_dispatch_id!))]
  if (!ids.length) return out
  const { data, error } = await sb.from("scheduled_dispatches").select("id, status, dispatched_m3, scheduled_departure_time, suspendido_at, created_at").in("id", ids)
  if (error) throw error
  const peds = (data as unknown as PedidoViejo[]) || []
  for (const id of npIds) {
    const r = reservaViejaDe({ id }, usos, peds, { excluirPedido, ahora })
    if (r) out.set(id, r)
  }
  return out
}

/** ¿Está la función `zomatik_np_pasar_de_pedido_viejo` (migración 202612081200)? Se prueba con argumentos nulos (no hace
 *  nada) y se recuerda 5 min. Sin ella, la NP reservada vieja es solo información (D9). */
const MEMORIA_PASAR_MS = 5 * 60_000
let memoriaPasar: { valor: boolean; hasta: number } | null = null
/** Para las pruebas: olvida lo que se sabía de la función. */
export const olvidarPasarVieja = () => {
  memoriaPasar = null
}
const faltaFuncion = (e: unknown) => {
  const x = (e ?? {}) as { code?: string; message?: string }
  return x.code === "PGRST202" || x.code === "42883" || /zomatik_np_pasar_de_pedido_viejo/i.test(String(x.message || ""))
}
export async function hayPasarVieja(sb: SB): Promise<boolean> {
  if (memoriaPasar && memoriaPasar.hasta > Date.now()) return memoriaPasar.valor
  const { error } = await sb.rpc("zomatik_np_pasar_de_pedido_viejo", { p_np: null, p_pedido: null, p_m3: null, p_usuario: null })
  if (error && !faltaFuncion(error)) {
    // Otro error (red, base): no se recuerda; por ahora, solo información
    console.error("[zomatik-np] probar zomatik_np_pasar_de_pedido_viejo", (error as { message?: string })?.message)
    return false
  }
  memoriaPasar = { valor: !error, hasta: Date.now() + MEMORIA_PASAR_MS }
  return !error
}

/**
 * Qué hacer con el saldo de una NP pendiente (respuesta 2 y precisión del 23/10: queda pendiente hasta Reprogramar o
 * Devolver; Reprogramar es abrir un pedido nuevo con "Usar NP con saldo"):
 *   devolver  "Devolver el saldo": si no tuvo despachos, se vacía (23.4, el robot controla que no tenga remitos). Si tuvo,
 *             hace falta una devolución de pedido (DEVOL) por el saldo: TODAVÍA NO la hace el sistema (falta probarla
 *             con Bautista, 20.6.1): queda "devolver" con el aviso de hacerla a mano. Una NP traída de Zomatik nunca se
 *             vacía: queda "devolver" con el aviso de hacerlo a mano (traer NP, 9.4).
 *   cerrada   "Ya la devolví": se hizo a mano en Zomatik.
 */
export async function decidirSaldo(npId: string, decision: "devolver" | "cerrada", usuario: string, sb: SB = sbServicio(), motivo?: string | null): Promise<{ ok: boolean; error?: string; mensaje?: string }> {
  const { data } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("id", npId).maybeSingle()
  const np = data as unknown as FilaNpDB | null
  if (!np) return { ok: false, error: "La NP no existe." }
  const ahora = new Date().toISOString()
  const ref = `NP ${np.numero || np.id.slice(0, 8)}`
  let mensaje: string
  if (decision === "cerrada") {
    // "Ya la devolví" (DEVOL a mano): solo un gerencial y con motivo (lo controla la ruta); queda en Actividad
    if (np.estado !== "ok" || np.saldo_decision !== "devolver") return { ok: false, error: "La NP no está esperando la devolución. Actualizá la pantalla." }
    const { data: hecho } = await sb.from("zomatik_np").update({ saldo_decision: "cerrada", saldo_decision_por: usuario, saldo_decision_at: ahora, saldo_mensaje: `Devuelta a mano por ${usuario}: ${motivo || ""}`.trim(), updated_at: ahora } as never).eq("id", np.id).eq("estado", "ok").eq("saldo_decision", "devolver").select("id")
    if (!((hecho as unknown[]) || []).length) return { ok: false, error: "La NP cambió. Actualizá la pantalla." }
    mensaje = "Marcada como devuelta"
  } else {
    // Con el ajuste a lo despachado en marcha, no (decisión 16): el ajuste va a bajar el libre
    if ((await npsAjustandose(sb, [np.id])).has(np.id)) return { ok: false, error: MSJ_NP_AJUSTANDOSE }
    if (esNpTraida(np.marca)) {
      // NP traída de Zomatik: el sistema no la vacía nunca (no tiene su marca). Queda "Devolver" con el aviso de hacerlo a mano
      const t = await devolverTraida(sb, np, usuario, ahora)
      if ("error" in t) return { ok: false, error: t.error }
      mensaje = t.mensaje
    } else {
      // En la base, con la NP bloqueada: no se pisa con una reprogramación al mismo tiempo
      const r = (await rpc(sb, "zomatik_np_devolver", { p_np: np.id, p_usuario: usuario })) as { error?: string; mensaje?: string; libre?: number } | null
      if (!r || r.error) return { ok: false, error: r?.error || "No se pudo." }
      mensaje = r.mensaje || "Listo"
    }
  }
  await actividadNp(sb, { usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": decision === "cerrada" ? "NP con saldo: ya devuelta a mano (DEVOL)" : "NP con saldo: devolver el saldo", Mensaje: mensaje, ...(motivo ? { Motivo: motivo } : {}) } })
  return { ok: true, mensaje }
}

/** El saldo de una NP como lo calcula la base (`zomatik_np_saldo`). */
async function saldoEnBase(sb: SB, npId: string): Promise<{ libre: number; comprometido: number; con_pedido_activo: boolean } | null> {
  const d = (await rpc(sb, "zomatik_np_saldo", { p_np: npId })) as { libre: number; comprometido: number; con_pedido_activo: boolean }[] | { libre: number; comprometido: number; con_pedido_activo: boolean } | null
  const x = Array.isArray(d) ? d[0] : d
  return x ? { libre: Number(x.libre) || 0, comprometido: Number(x.comprometido) || 0, con_pedido_activo: !!x.con_pedido_activo } : null
}

/**
 * "Devolver el saldo" de una NP traída (9.4): nunca `zomatik_np_devolver` (que la mandaría a vaciar). Sin pedido activo
 * y con saldo, queda `devolver` con el aviso de hacerlo a mano en Zomatik. Si un pedido la tomó en el medio, se deshace.
 */
async function devolverTraida(sb: SB, np: FilaNpDB, usuario: string, ahora: string): Promise<{ error: string } | { mensaje: string }> {
  if (np.estado !== "ok") return { error: "La NP ya no está en Zomatik o se está trabajando. Actualizá la pantalla." }
  const s = await saldoEnBase(sb, np.id)
  if (!s) return { error: "La NP no existe." }
  if (s.con_pedido_activo) return { error: "La NP la está usando un pedido activo." }
  if (s.libre <= 0.001) return { error: "La NP no tiene saldo." }
  // Con varios hormigones (hermanas, 03/12): devolver SOLO el renglón de esta fila
  const otras = await hermanas(sb, np)
  let articulo = "este hormigón"
  if (otras.length > 1 && np.formula_id) {
    const { data: f } = await sb.from("formulas").select("code, zomatik_articulo_nombre").eq("id", np.formula_id).maybeSingle()
    const x = f as { code?: string; zomatik_articulo_nombre?: string | null } | null
    articulo = x?.zomatik_articulo_nombre || x?.code || articulo
  }
  const mensaje = msjTraidaDevolver(articulo, s.libre, otras.length)
  const { data: hecho, error } = await sb.from("zomatik_np").update({ saldo_decision: "devolver", saldo_decision_por: usuario, saldo_decision_at: ahora, saldo_mensaje: mensaje, updated_at: ahora } as never).eq("id", np.id).eq("estado", "ok").is("saldo_decision", null).select("id")
  if (error) throw error
  if (!((hecho as unknown[]) || []).length) return { error: "La NP cambió. Actualizá la pantalla." }
  const despues = await saldoEnBase(sb, np.id)
  if (despues?.con_pedido_activo) {
    await sb.from("zomatik_np").update({ saldo_decision: null, saldo_mensaje: null, updated_at: new Date().toISOString() } as never).eq("id", np.id).eq("saldo_decision", "devolver")
    return { error: "Un pedido la tomó recién. Actualizá la pantalla." }
  }
  return { mensaje }
}

/** Vendedor de Zomatik de quien programó el pedido (respuesta 4); null si no tiene. */
async function vendedorDe(sb: SB, appUserId: string | null | undefined): Promise<{ id: number; nombre: string } | null> {
  if (!appUserId) return null
  const { data: v, error } = await sb.from("zomatik_vendedores").select("vendedor_id, vendedor_nombre").eq("app_user_id", appUserId).maybeSingle()
  if (error || !v) return null
  return { id: Number((v as { vendedor_id: number }).vendedor_id), nombre: (v as { vendedor_nombre: string | null }).vendedor_nombre || "" }
}

// ---------------------------------------------------------------------------
// Procesar con el robot
// ---------------------------------------------------------------------------

export type ResultadoProceso = { ocupado?: boolean; sinTiempo?: boolean; hechas: { id: string; estado: string; mensaje: string | null; numero?: string | null }[]; quedan: number; error?: string }

/** Más de estas veces colgada en "generando"/"vaciando" = trabada: queda "revisar". */
const MAX_INTENTOS_TRABADA = 3

const despuesDe = (min: number) => new Date(Date.now() + min * 60_000).toISOString()

/** NP para trabajar ahora (ver `trabajoPendiente`, np.ts). Con `pedidoId` (o `npId`, una NP sin programar, 08/12),
 *  también las de error (el botón). */
async function aTrabajar(sb: SB, pedidoId?: string | null, npId?: string | null): Promise<FilaNpDB[]> {
  const manual = !!pedidoId || !!npId
  let q = sb.from("zomatik_np").select(COLUMNAS_NP).in("estado", ["pendiente", "generando", "vaciar", "vaciando", ...(manual ? ["error"] : [])]).order("created_at").limit(30)
  if (pedidoId) q = q.eq("scheduled_dispatch_id", pedidoId)
  if (npId) q = q.eq("id", npId)
  const { data, error } = await q
  if (error) throw error
  const ahora = Date.now()
  return ((data as unknown as FilaNpDB[]) || []).filter((x) => trabajoPendiente(x, ahora, manual))
}

/** Lo que el robot necesita de afuera (en las pruebas se reemplaza). */
export type Dependencias = {
  navegador: (llave: LlaveNp) => Promise<NavegadorNp>
  remitos: (numero: string | null, desde: string) => Promise<boolean | null>
  avisar: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
  /** Autorizar la NP en Zomatik (en las pruebas, uno simulado) */
  autorizar?: typeof autorizarNp
  /** Aviso a Bautista cuando una NP queda en "error" (sin esto, `avisarErrorZomatik`) */
  avisarError?: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
}

type Contexto = {
  plantas: Record<string, PlantaNpDB>
  nav: NavegadorNp | null
  usuario: string
  dep: Dependencias
  /** Renueva el turno del robot (como mucho cada 10 s). */
  renovar: () => Promise<void>
  /** Abre el navegador del robot; si entró y se había avisado que no podía, avisa que volvió. */
  abrir: (llave: LlaveNp) => Promise<NavegadorNp>
  /** El último paso que arrancó la NP en curso (para el aviso si se cae). */
  paso: string | null
}

/** Datos del pedido que necesita el robot (cliente, fórmula, depósito, R/X y obra). */
async function datosParaRobot(sb: SB, np: FilaNpDB, planta: PlantaNpDB | undefined, buscarAntes: boolean): Promise<DatosNp & { precioInfo: Awaited<ReturnType<typeof precioDeNp>> }> {
  const pedidoId = np.scheduled_dispatch_id
  // NP sin programar (08/12, D5): obra, fibra y R/X de su fila de datos (no hay pedido)
  const sp = !pedidoId && esNpSinProgramar(np.marca) ? await datosParaRobotSinProgramar(sb, np.id) : null
  const [{ data: ped0 }, { data: cli }, { data: form }] = await Promise.all([
    pedidoId ? sb.from("scheduled_dispatches").select("id, created_by, construction_site_id, fiber_kg_per_m3, construction_sites(name, address, localidad)").eq("id", pedidoId).maybeSingle() : Promise.resolve({ data: null }),
    np.client_id ? sb.from("clients").select("id, name, zomatik_codigo").eq("id", np.client_id).maybeSingle() : Promise.resolve({ data: null }),
    np.formula_id ? sb.from("formulas").select("id, code, zomatik_articulo_codigo, zomatik_articulo_nombre").eq("id", np.formula_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  let articulo: { codigo_sistema: number | null; nombre: string } | null = null
  const codArt = (form as { zomatik_articulo_codigo?: number | null } | null)?.zomatik_articulo_codigo
  if (codArt) {
    const { data: a } = await sb.from("zomatik_articulos").select("codigo, nombre, codigo_sistema").eq("codigo", codArt).maybeSingle()
    articulo = a ? { codigo_sistema: (a as { codigo_sistema: number | null }).codigo_sistema ?? null, nombre: (a as { nombre: string }).nombre } : null
  }
  const ped = sp ? { fiber_kg_per_m3: sp.datos.fiber_kg_per_m3, construction_sites: sp.obra } : ped0
  let comprobante: "15" | "16" | null = null
  if (np.tipo === "nueva" && pedidoId) {
    const { data: rt } = await sb.rpc("remito_tipo_para", { p_pedido_id: pedidoId })
    comprobante = comprobanteDe((rt as { tipo?: string } | null)?.tipo || null)
  } else if (np.tipo === "nueva" && sp) comprobante = comprobanteDe(sp.datos.remito_tipo)
  // Vendedor: el de quien guardó el pedido cuando se creó esta NP (usuario de la sesión del servidor, respuesta 4 del
  // 23/10); si no tiene, el robot usa el del cliente
  const vendedor = await vendedorDe(sb, np.vendedor_usuario_id)
  // El precio se lee con la NP ya "generando" (zomatik_np_tomar): guardar queda bloqueado, no hay carrera
  const precioInfo = await precioDeNp(sb, np)
  const obra = (ped as { construction_sites?: { name?: string; address?: string | null; localidad?: string | null } | null } | null)?.construction_sites
  const entrega = obra ? [`Obra: ${obra.name || ""}`, obra.address, obra.localidad].filter(Boolean).join(" · ") : ""
  // Fibra (spec 2026-11-25): con la llave de la fibra y un pedido con fibra, un renglón de fibra = kg/m³ × m³ de esta NP
  const fibra = await fibraParaNp(sb, planta, Number((ped as { fiber_kg_per_m3?: number | null } | null)?.fiber_kg_per_m3) || 0, Number(np.m3))
  // Bombeo (spec 2026-12-02 y 2026-12-09): con la llave del bombeo y un pedido con bomba de Rebucret, los renglones de
  // m3 BOMBEADOS y BOMBA DE ARRASTRE o BOMBA PLUMA de esta NP. Sin programar (D6): el bombeo de su fila de datos
  const servicios = await serviciosBombeoParaNp(sb, planta, np, sp ? {
    metodo_descarga: sp.datos.metodo_descarga, bomba_la_pone: sp.datos.bomba_la_pone, bomba_tipo: sp.datos.bomba_tipo, bomba_unidades: sp.datos.bomba_unidades,
    bomba_m3: sp.datos.bomba_m3, quantity_m3: sp.datos.m3,
  } : undefined)
  // Precios por renglón puestos a mano (spec 2026-12-09-np-sp-precio-items, D2/D3, y 2026-12-11-pedido-precio-items, D4):
  // en toda NP nueva (sin programar, la primera del pedido y las adicionales), sobre la fibra y el bombeo (sin ellos, la
  // lista como siempre). La bomba, solo si el precio es para la bomba que lleva (D2)
  const items = np.tipo === "nueva" && (fibra || servicios) ? await preciosItemsDeNp(sb, np) : null
  const conManual = items ? conPreciosManuales(servicios, fibra, items) : { servicios, fibra }
  return {
    marca: np.marca,
    tipo: np.tipo,
    comprobante,
    clienteCodigo: (cli as { zomatik_codigo?: number | null } | null)?.zomatik_codigo ?? null,
    clienteNombre: (cli as { name?: string } | null)?.name || "",
    deposito: planta?.zomatik_deposito ?? null,
    // Sin programar: la entrega tentativa si no pasó; si no, hoy (D5)
    fecha: sp ? fechaParaZomatik(String(np.fecha).slice(0, 10), hoyAR()) : String(np.fecha),
    m3: Number(np.m3),
    articuloCodigoSistema: articulo?.codigo_sistema ?? null,
    articuloCodigo: codArt ?? null,
    articuloNombre: articulo?.nombre || (form as { zomatik_articulo_nombre?: string } | null)?.zomatik_articulo_nombre || (form as { code?: string } | null)?.code || "",
    proyectoCodigo: np.proyecto_codigo ?? null,
    entrega,
    buscarAntes,
    creadaEl: np.created_at ? diaAR(np.created_at) : null,
    vendedorId: vendedor?.id ?? null,
    vendedorNombre: vendedor?.nombre ?? null,
    precioM3: precioInfo?.precio ?? null,
    fibra: conManual.fibra,
    ...(conManual.servicios ? { servicios: conManual.servicios } : {}),
    precioInfo,
  }
}

/**
 * La fibra que va en una NP (o null): solo con la llave de la fibra prendida en la planta y un pedido que lleva fibra.
 * El artículo sale de la copia (`zomatik_articulos`: el código de sistema para agregarlo) y los precios por kg de la copia
 * de las listas (`zomatik_lista_precios`), de TODAS las listas: el robot usa el de la lista con que sale la NP. Una
 * dosificación fuera del tope igual se pasa: el robot la frena con el motivo.
 */
export async function fibraParaNp(sb: SB, planta: PlantaNpDB | undefined, kgM3: number, m3: number): Promise<DatosNp["fibra"]> {
  const cfg = fibraDe(planta)
  if (!cfg || !(kgM3 > 0)) return null
  const [{ data: art }, precios] = await Promise.all([
    sb.from("zomatik_articulos").select("codigo, nombre, codigo_sistema").eq("codigo", cfg.articulo).maybeSingle(),
    preciosArticulo(sb, cfg.articulo),
  ])
  const a = art as { nombre?: string; codigo_sistema?: number | null } | null
  return { codigo: cfg.articulo, codigoSistema: a?.codigo_sistema ?? null, nombre: a?.nombre || "MACRO FIBRA", kgM3, kg: kgDeFibra(kgM3, m3), precios }
}

// ---------------------------------------------------------------------------
// Bombeo (docs/specs/2026-12-02-bombeo-en-np.md)
// ---------------------------------------------------------------------------

/** Las columnas del pedido que hacen falta para el bombeo (solo existen con la migración del bombeo). */
const COLUMNAS_BOMBEO_PEDIDO = "metodo_descarga, bomba_la_pone, bomba_tipo, bomba_unidades, bomba_m3, quantity_m3"

/** Las columnas del pedido para el bombeo, leídas de la base (null si no hay pedido). */
async function pedidoBombeoDe(sb: SB, pedidoId: string | null): Promise<PedidoBombeo | null> {
  if (!pedidoId) return null
  const { data, error } = await sb.from("scheduled_dispatches").select(COLUMNAS_BOMBEO_PEDIDO).eq("id", pedidoId).maybeSingle()
  if (error) throw error
  return (data as PedidoBombeo | null) ?? null
}

/** El bombeo del pedido (`bombeoDelPedido`), leído de la base. null si no lleva o no se pudo leer. */
async function bombeoDePedido(sb: SB, pedidoId: string | null): Promise<Bombeo | null> {
  return bombeoDelPedido(await pedidoBombeoDe(sb, pedidoId))
}

type BombeoNpDB = { id: string; estado: string; marca?: string | null; bombeo_m3: number | string | null; bomba_unidades: number | string | null; bomba_pluma_unidades?: number | string | null }

/**
 * Las columnas del bombeo de `zomatik_np` (con `bomba_pluma_unidades` si la base la tiene: sin la migración de la pluma,
 * 42703, se lee sin ella y la pluma es 0).
 */
async function leerBombeoNps(sb: SB, campo: "id" | "scheduled_dispatch_id", valores: string[]): Promise<BombeoNpDB[]> {
  if (!valores.length) return []
  const cols = "id, estado, marca, bombeo_m3, bomba_unidades"
  let r: { data: unknown; error: unknown } = await sb.from("zomatik_np").select(`${cols}, bomba_pluma_unidades`).in(campo, valores)
  if (r.error && (r.error as { code?: string }).code === "42703") r = await sb.from("zomatik_np").select(cols).in(campo, valores)
  if (r.error) throw r.error
  return (r.data as BombeoNpDB[]) || []
}

const bombeoDeFila = (x: BombeoNpDB): Bombeo => ({ m3: Number(x.bombeo_m3) || 0, unidades: Number(x.bomba_unidades) || 0, pluma: Number(x.bomba_pluma_unidades) || 0 })

/**
 * Lo que ya tienen las OTRAS NP del pedido (`zomatik_np.bombeo_m3` / `bomba_unidades` / `bomba_pluma_unidades`), sin las
 * anuladas ni vaciadas. Más (D8 de 2026-12-09) las NP sin programar que el pedido usa y tienen bombeo del sistema: cada
 * una cuenta con mín(m³ que el pedido toma de ella, sus m³ bombeados) y sus bombas (así la NP adicional no cobra otra
 * bomba). Las NP con saldo de otros pedidos o traídas no cuentan (su bombeo era de otro pedido o no se conoce).
 */
async function bombeoOtrasNp(sb: SB, pedidoId: string, npId: string): Promise<Bombeo[]> {
  const vigente = (x: BombeoNpDB) => x.id !== npId && !["anulada", "vaciada"].includes(x.estado)
  const propias = (await leerBombeoNps(sb, "scheduled_dispatch_id", [pedidoId])).filter(vigente).map(bombeoDeFila)
  const usos = (await usosDe(sb, "scheduled_dispatch_id", [pedidoId])).filter((u) => u.activo && u.np_id !== npId)
  const sp = (await leerBombeoNps(sb, "id", [...new Set(usos.map((u) => u.np_id))])).filter((x) => vigente(x) && esNpSinProgramar(x.marca || ""))
  const deSinProgramar = sp.map((x) => {
    const b = bombeoDeFila(x)
    const toma = usos.filter((u) => u.np_id === x.id).reduce((t, u) => t + (Number(u.m3) || 0), 0)
    return { m3: Math.round(Math.min(toma, b.m3) * 1000) / 1000, unidades: b.unidades, pluma: b.pluma }
  }).filter((b) => b.m3 > 0 || b.unidades > 0 || b.pluma > 0)
  return [...propias, ...deSinProgramar]
}

type ArticuloBombeo = { codigo: number; nombre: string; codigoSistema: number | null }

/** Los artículos del bombeo (código visible, nombre y código de sistema de la copia). La pluma, solo si está configurada. */
async function articulosBombeo(sb: SB, cfg: { m3Articulo: number; arrastreArticulo: number; plumaArticulo?: number | null }): Promise<{ bombeo_m3: ArticuloBombeo; bomba_arrastre: ArticuloBombeo; bomba_pluma: ArticuloBombeo | null }> {
  const plu = Number(cfg.plumaArticulo) > 0 ? Number(cfg.plumaArticulo) : null
  const { data } = await sb.from("zomatik_articulos").select("codigo, nombre, codigo_sistema").in("codigo", [cfg.m3Articulo, cfg.arrastreArticulo, ...(plu ? [plu] : [])])
  const filas = (data as { codigo: number; nombre?: string; codigo_sistema?: number | null }[]) || []
  const uno = (codigo: number, porDefecto: string) => {
    const a = filas.find((x) => Number(x.codigo) === codigo)
    return { codigo, nombre: a?.nombre || porDefecto, codigoSistema: a?.codigo_sistema ?? null }
  }
  return { bombeo_m3: uno(cfg.m3Articulo, "m3 BOMBEADOS"), bomba_arrastre: uno(cfg.arrastreArticulo, "BOMBA DE ARRASTRE"), bomba_pluma: plu ? uno(plu, "BOMBA PLUMA") : null }
}

/**
 * Los renglones de bombeo que van en una NP que se genera (6.3): solo con la llave del bombeo de la planta y un pedido
 * con bomba de Rebucret (arrastre o pluma): m³ BOMBEADOS + BOMBA DE ARRASTRE, o m³ BOMBEADOS + BOMBA PLUMA (nunca las
 * dos). Cantidades con `bombeoParaNp` de lib/bombeo (lo del pedido menos lo que ya tienen las otras NP del pedido); los
 * precios, de la copia de TODAS las listas (el robot usa el de la lista con que sale la NP). null = la NP sin bombeo
 * (como siempre; también un pedido con pluma sin la migración de la pluma, D12). Si no se puede leer el pedido, tira (la
 * NP se reintenta: no sale sin el bombeo).
 * `sinProgramar` (D6 de 2026-12-09): el bombeo de la fila de datos de la NP sin programar, sin «otras NP».
 */
export async function serviciosBombeoParaNp(sb: SB, planta: PlantaNpDB | undefined, np: { id: string; scheduled_dispatch_id: string | null; m3: number }, sinProgramar?: PedidoBombeo | null): Promise<ServicioNp[] | null> {
  const cfg = bombeoDe(planta)
  if (!cfg) return null
  let crudo: PedidoBombeo | null
  let otras: Bombeo[] = []
  if (sinProgramar !== undefined) crudo = sinProgramar
  else {
    if (!np.scheduled_dispatch_id) return null
    crudo = await pedidoBombeoDe(sb, np.scheduled_dispatch_id)
  }
  const pedido = bombeoDelPedido(crudo)
  if (!pedido) return null
  const pluma = crudo?.bomba_tipo === "pluma"
  if (pluma && !cfg.plumaArticulo) return null
  if (sinProgramar === undefined) otras = await bombeoOtrasNp(sb, np.scheduled_dispatch_id!, np.id)
  const b = bombeoParaNp({ pedido, m3Np: Number(np.m3), otras })
  if (!(b.m3 > 0) && !(b.unidades > 0) && !(b.pluma > 0)) return null
  const artBomba = pluma ? cfg.plumaArticulo! : cfg.arrastreArticulo
  const [arts, pm3, pbomba] = await Promise.all([articulosBombeo(sb, cfg), preciosArticulo(sb, cfg.m3Articulo), preciosArticulo(sb, artBomba)])
  return [
    { clave: "bombeo_m3", ...arts.bombeo_m3, cantidad: b.m3, precios: pm3 },
    pluma ? { clave: "bomba_pluma", ...arts.bomba_pluma!, cantidad: b.pluma, precios: pbomba } : { clave: "bomba_arrastre", ...arts.bomba_arrastre, cantidad: b.unidades, precios: pbomba },
  ]
}

type ArtNp = { codigo: number; nombre: string }

/**
 * El bombeo de una NP ya grabada, para el ajuste y la edición (6.5): los artículos de la planta (aunque la llave se haya
 * apagado después) y lo que el sistema cree que tiene (`bombeo_m3` / `bomba_unidades` / `bomba_pluma_unidades`, null =
 * no lo puso el sistema). La pluma solo con su artículo configurado. `sinProgramar`: es una NP sin programar (D7).
 * null si no van (llave apagada y la NP sin bombeo nuestro, o sin la migración): la NP sigue como siempre.
 */
export async function bombeoDeLaNp(sb: SB, np: { id: string; plant_id?: string | null }): Promise<{ arts: { bombeo_m3: ArtNp; bomba_arrastre: ArtNp; bomba_pluma: ArtNp | null }; m3Np: number | null; unidadesNp: number | null; plumaNp: number | null; nuestro: boolean; sinProgramar: boolean } | null> {
  try {
    if (!np.plant_id) return null
    const cfgCols = "activo, bombeo_activo, bombeo_m3_articulo, bomba_arrastre_articulo"
    const leerCfg = async () => {
      let r = await sb.from("zomatik_np_config").select(`${cfgCols}, bomba_pluma_articulo`).eq("plant_id", np.plant_id!).maybeSingle()
      if (r.error && (r.error as { code?: string }).code === "42703") r = await sb.from("zomatik_np_config").select(cfgCols).eq("plant_id", np.plant_id!).maybeSingle()
      return r
    }
    const [filas, { data: c, error: ec }] = await Promise.all([leerBombeoNps(sb, "id", [np.id]), leerCfg()])
    if (ec || !c) return null
    const cf = c as { activo?: boolean; bombeo_activo?: boolean; bombeo_m3_articulo?: number | null; bomba_arrastre_articulo?: number | null; bomba_pluma_articulo?: number | null }
    const f = filas[0]
    const pos = (v: unknown) => (Number(v) > 0 ? Number(v) : null)
    const m3Np = pos(f?.bombeo_m3), unidadesNp = pos(f?.bomba_unidades), plumaNp = pos(f?.bomba_pluma_unidades)
    const nuestro = m3Np !== null || unidadesNp !== null || plumaNp !== null
    const llave = cf.activo === true && cf.bombeo_activo === true
    const m3Art = Number(cf.bombeo_m3_articulo) || 0, arrArt = Number(cf.bomba_arrastre_articulo) || 0, pluArt = Number(cf.bomba_pluma_articulo) || 0
    if (!(llave || nuestro) || !m3Art || !arrArt) return null
    const arts = await articulosBombeo(sb, { m3Articulo: m3Art, arrastreArticulo: arrArt, plumaArticulo: pluArt || null })
    const art = (x: ArticuloBombeo) => ({ codigo: x.codigo, nombre: x.nombre })
    return {
      arts: { bombeo_m3: art(arts.bombeo_m3), bomba_arrastre: art(arts.bomba_arrastre), bomba_pluma: arts.bomba_pluma ? art(arts.bomba_pluma) : null },
      m3Np, unidadesNp, plumaNp, nuestro, sinProgramar: esNpSinProgramar(f?.marca || ""),
    }
  } catch {
    return null
  }
}

/**
 * El bombeo para el robot del ajuste / la edición (`DatosAjuste.servicios`, 6.5). Con bombeo nuestro en la NP, el
 * objetivo (`objetivoBombeo`: lo del pedido para esta NP; lo remitido es 0, D11 de 2026-12-09); con renglones que el
 * sistema no puso (NP traída o de antes), objetivo null: el bombeo no se toca. Si no se puede calcular, no se toca.
 * D5 de 2026-12-09: un renglón que el sistema no puso (cantidad en la NP nula) solo se toca si el pedido pide algo de
 * ese artículo; el que sí puso va al objetivo (0 si el pedido dejó de llevarlo).
 * D7: una NP sin programar nunca: su bombeo es de toda la venta (varios días), no de un pedido.
 * `agregar` (SOLO la edición, docs/specs/2026-12-15-np-agregar-bombeo.md 7.1): con la NP «agregable» (`agregableDe`),
 * el objetivo (`objetivoBombeo`) y, en cada renglón que el sistema no puso y el pedido pide, `agregar` con el código de
 * sistema y el precio puesto a mano. Sin `agregar` (el ajuste al finalizar): exactamente como antes.
 */
export async function bombeoParaAjuste(sb: SB, np: { id: string; plant_id?: string | null }, o: { pedidoId: string | null; m3Objetivo: number; agregar?: boolean }): Promise<ServicioAjuste[] | null> {
  const b = await bombeoDeLaNp(sb, np)
  if (!b) return null
  const sin = (objetivo: Bombeo | null): ServicioAjuste[] => {
    const xs: { clave: ClaveServicio; art: ArtNp; cantNp: number | null; q: number }[] = [
      { clave: "bombeo_m3", art: b.arts.bombeo_m3, cantNp: b.m3Np, q: objetivo?.m3 ?? 0 },
      { clave: "bomba_arrastre", art: b.arts.bomba_arrastre, cantNp: b.unidadesNp, q: objetivo?.unidades ?? 0 },
      ...(b.arts.bomba_pluma ? [{ clave: "bomba_pluma" as const, art: b.arts.bomba_pluma, cantNp: b.plumaNp, q: objetivo?.pluma ?? 0 }] : []),
    ]
    const out: ServicioAjuste[] = xs.map((x) => ({ clave: x.clave, ...x.art, cantNp: x.cantNp, objetivo: !objetivo || (x.cantNp === null && !(x.q > 0)) ? null : x.q }))
    // El pedido pasó a pluma y la planta no tiene el artículo de la pluma (sin la migración): la pluma no se pone, pero
    // sale el aviso de que la NP no la tiene (la de arrastre del sistema igual va a lo que pide el pedido)
    if (!b.arts.bomba_pluma && objetivo && objetivo.pluma > 0) out.push({ clave: "bomba_pluma", codigo: 0, nombre: "BOMBA PLUMA", cantNp: null, objetivo: objetivo.pluma, sinArticulo: true })
    return out
  }
  // Agregar el bombeo que falta (solo la edición): con la NP «agregable», los renglones a agregar llevan `agregar`
  let ag: Agregable | null = null
  if (o.agregar && o.pedidoId && !b.sinProgramar) {
    try {
      ag = await agregableDe(sb, np.id, o.pedidoId, { m3Objetivo: o.m3Objetivo })
    } catch (e) {
      console.error("[zomatik-np] bombeo para agregar", np.id, (e as Error)?.message)
    }
  }
  const conAgregar = (xs: ServicioAjuste[]): ServicioAjuste[] => {
    if (ag?.estado !== "listo") return xs
    const lista = ag.agregar
    return xs.map((x) => {
      const a = lista.find((y) => y.clave === x.clave)
      return a && x.cantNp === null && !x.sinArticulo && x.objetivo !== null && x.objetivo > TOL_AJUSTE ? { ...x, agregar: { codigoSistema: a.codigoSistema, precio: a.precio } } : x
    })
  }
  if (!b.nuestro && ag?.estado === "listo") return conAgregar(sin(ag.objetivo))
  if (!b.nuestro || !o.pedidoId || b.sinProgramar) return sin(null)
  try {
    // Lo remitido del bombeo = 0 (D11 de 2026-12-09): el remito de Z1 no lleva bombeo; lo remite «Remitir bombeo»
    const [pedido, otras] = await Promise.all([bombeoDePedido(sb, o.pedidoId), bombeoOtrasNp(sb, o.pedidoId, np.id)])
    return conAgregar(sin(objetivoBombeo({ pedido, m3Objetivo: o.m3Objetivo, otras })))
  } catch (e) {
    console.error("[zomatik-np] bombeo para ajustar", np.id, (e as Error)?.message)
    return sin(null)
  }
}

/** ¿La edición agrega algún renglón de bombeo? (2026-12-15-np-agregar-bombeo, 7.1) */
export const bombeoAgrega = (s: ServicioAjuste[] | null | undefined) => (s || []).some((x) => !!x.agregar && x.objetivo !== null && x.objetivo > TOL_AJUSTE)

/**
 * ¿A esta NP se le agrega el bombeo del pedido? (2026-12-15-np-agregar-bombeo, sección 4): lee de la base lo que pide
 * `bombeoAgregable` (lib/bombeo.ts). `m3Objetivo`: los m³ que tienen que quedar en la NP (sin él, los de la NP).
 * `alFinalizar` (D7): no mira si el pedido terminó. Si falta algo de la base (una migración), no se agrega.
 */
export async function agregableDe(sb: SB, npId: string, pedidoId: string, o: { m3Objetivo?: number; alFinalizar?: boolean; planta?: PlantaNpDB; ctx?: { ajustes: FilaEdicionDB[] | null; activos: Map<string, Set<string>> } } = {}): Promise<Agregable> {
  const [np] = await npsPorId(sb, [npId])
  if (!np) return { estado: "no", motivo: "sin NP" }
  const planta = o.planta ?? (await plantasNp(sb))[np.plant_id || ""]
  const cfg = bombeoDe(planta)
  if (!cfg || !llaveEdicion(planta)) return { estado: "no", motivo: "llaves" }
  const [{ data: pd, error: ep }, bomb, { data: av, error: ea }] = await Promise.all([
    sb.from("scheduled_dispatches").select(`id, status, ${COLUMNAS_BOMBEO_PEDIDO}`).eq("id", pedidoId).maybeSingle(),
    leerBombeoNps(sb, "id", [npId]),
    sb.from("zomatik_np").select("bombeo_aviso_at").eq("id", npId).maybeSingle(),
  ])
  if (ep || ea) return { estado: "no", motivo: "sin migración" }
  const pedido = pd as (PedidoBombeo & { id: string; status: string }) | null
  if (!pedido || !llevaBombeo(pedido)) return { estado: "no", motivo: "sin bombeo" }
  const ctx = o.ctx ?? (await contextoEdicion(sb, [npId]))
  const ed = editableDe(planta, np, pedidoId, ctx)
  // D3: ningún otro uso activo del pedido ni otra NP propia vigente
  const [usos, propias] = await Promise.all([usosDe(sb, "scheduled_dispatch_id", [pedidoId]), npsDePedidos(sb, [pedidoId])])
  const otras = new Set([...usos.filter((u) => u.activo && u.np_id !== npId).map((u) => u.np_id), ...propias.filter((x) => x.id !== npId && VIGENTES.includes(x.estado)).map((x) => x.id)]).size
  const [precios, arts] = await Promise.all([preciosItemsDeNp(sb, np), articulosBombeo(sb, cfg)])
  const f = bomb[0]
  return bombeoAgregable({
    llaves: { np: true, editar: true, bombeo: true, pluma: !!cfg.plumaArticulo },
    pedido, alFinalizar: o.alFinalizar,
    np: {
      scheduled_dispatch_id: np.scheduled_dispatch_id, tipo: np.tipo, editable: ed.editable && !ed.espera,
      bombeo_m3: f?.bombeo_m3 ?? null, bomba_unidades: f?.bomba_unidades ?? null, bomba_pluma_unidades: f?.bomba_pluma_unidades ?? null,
      bombeo_aviso_at: (av as { bombeo_aviso_at?: string | null } | null)?.bombeo_aviso_at ?? null,
    },
    m3Objetivo: o.m3Objetivo ?? Number(np.m3),
    otras,
    precios,
    articulos: {
      bombeo_m3: { codigo: arts.bombeo_m3.codigo, codigoSistema: arts.bombeo_m3.codigoSistema },
      bomba_arrastre: { codigo: arts.bomba_arrastre.codigo, codigoSistema: arts.bomba_arrastre.codigoSistema },
      bomba_pluma: arts.bomba_pluma ? { codigo: arts.bomba_pluma.codigo, codigoSistema: arts.bomba_pluma.codigoSistema } : null,
    },
  })
}

/**
 * Los códigos de sistema de los artículos del bombeo de la planta (m³, arrastre y pluma si está): la ÚNICA lista de lo
 * que la edición puede agregar a la NP (`navegadorAjuste(..., { agregar })`, 6.3). El ajuste al finalizar no la pasa.
 */
export async function articulosParaAgregar(sb: SB, planta: PlantaNpDB | undefined): Promise<number[]> {
  const cfg = bombeoDe(planta)
  if (!cfg) return []
  const a = await articulosBombeo(sb, cfg)
  return [a.bombeo_m3, a.bomba_arrastre, a.bomba_pluma].map((x) => Number(x?.codigoSistema) || 0).filter((x) => x > 0)
}

/**
 * ¿Hay que cambiar el bombeo de la NP? Solo cuentan los renglones que el sistema puso (`cantNp` no nulo): uno que la NP
 * no tiene (o sin artículo) no se puede agregar y, si contara, pediría una edición en cada vuelta. Si hay otro cambio
 * real (p. ej. la arrastre de 1 a 0 al pasar a pluma), ese viaja en la misma edición y sale el aviso de que falta.
 */
export const bombeoCambia = (s: ServicioAjuste[] | null | undefined) =>
  (s || []).some((x) => x.objetivo !== null && x.cantNp !== null && !x.sinArticulo && Math.abs(x.objetivo - x.cantNp) > TOL_AJUSTE)

/**
 * Guarda el bombeo que quedó en la NP (`zomatik_np.bombeo_m3` / `bomba_unidades` / `bomba_pluma_unidades`; 0 = sin
 * renglón = nulo). `bomba_pluma_unidades` solo se manda si viene `pluma` (sin la migración de la pluma, 42703 o
 * PGRST204: se vuelve a guardar sin esa columna). Nunca corta.
 */
export async function guardarBombeoNp(sb: SB, npId: string, b: { m3?: number | null; unidades?: number | null; pluma?: number | null }): Promise<void> {
  const v = (x: number | null | undefined, d: number) => (x !== null && x !== undefined && x > 0 ? Math.round(x * 10 ** d) / 10 ** d : null)
  // Solo las claves que vienen (2026-12-15, 7.1: un renglón del vendedor no se manda y no pasa a «nuestro»)
  const base = { ...(b.m3 !== undefined ? { bombeo_m3: v(b.m3, 3) } : {}), ...(b.unidades !== undefined ? { bomba_unidades: v(b.unidades, 2) } : {}) }
  if (!Object.keys(base).length && b.pluma === undefined) return
  try {
    let { error } = await sb.from("zomatik_np").update({ ...base, ...(b.pluma !== undefined ? { bomba_pluma_unidades: v(b.pluma, 2) } : {}) } as never).eq("id", npId)
    if (error && b.pluma !== undefined && Object.keys(base).length && ["42703", "PGRST204"].includes(String((error as { code?: string }).code))) ({ error } = await sb.from("zomatik_np").update(base as never).eq("id", npId))
    if (error) console.error("[zomatik-np] bombeo de la NP:", error.message)
  } catch (e) {
    console.error("[zomatik-np] bombeo de la NP:", (e as Error)?.message)
  }
}

/**
 * Lo que el robot dice que quedó en los renglones del bombeo → { m3, unidades, pluma } para `guardarBombeoNp` (`pluma`,
 * solo si vino ese renglón). `solo` (el ajuste y la edición, 2026-12-15 7.1): solo esas claves (las que el sistema puso o
 * agregó); las demás no van (un renglón del vendedor no pasa a «nuestro»).
 */
export function bombeoDeServicios(xs: { clave: ClaveServicio; cantidad: number | null }[] | null | undefined, solo?: readonly ClaveServicio[]): { m3?: number | null; unidades?: number | null; pluma?: number | null } {
  const c = (k: ClaveServicio) => xs?.find((x) => x.clave === k)?.cantidad ?? null
  if (solo) {
    const va = (k: ClaveServicio) => solo.includes(k) && !!xs?.some((x) => x.clave === k)
    return { ...(va("bombeo_m3") ? { m3: c("bombeo_m3") } : {}), ...(va("bomba_arrastre") ? { unidades: c("bomba_arrastre") } : {}), ...(va("bomba_pluma") ? { pluma: c("bomba_pluma") } : {}) }
  }
  return { m3: c("bombeo_m3"), unidades: c("bomba_arrastre"), ...(xs?.some((x) => x.clave === "bomba_pluma") ? { pluma: c("bomba_pluma") } : {}) }
}

/**
 * Las claves del bombeo que el sistema pone o agregó en esta edición o ajuste (2026-12-15, 7.1): las de objetivo no nulo,
 * salvo un renglón para agregar que no quedó agregado (lo tenía el vendedor, D8, o no salió).
 */
export function clavesDelSistema(bombeo: ServicioAjuste[] | null | undefined, agregados?: readonly ClaveServicio[] | null): ClaveServicio[] {
  return (bombeo || []).filter((x) => x.objetivo !== null && (!x.agregar || !!agregados?.includes(x.clave))).map((x) => x.clave)
}

/** El bombeo en la Actividad de "NP generada" (con los precios: Actividad es de gerenciales). */
function detalleBombeo(r: ResultadoNp, np: { tipo: string }, sv?: ServicioNp[] | null): Record<string, unknown> {
  const xs = (r.servicios || []).filter((x) => (x.cantidad ?? 0) > 0)
  if (!xs.length) return {}
  const de = np.tipo === "proyecto" ? "del proyecto" : "de la lista"
  // Con algún precio puesto a mano (spec 2026-12-09-np-sp-precio-items): de dónde salió cada uno
  const manual = (clave: ClaveServicio) => np.tipo !== "proyecto" && precioValido(sv?.find((x) => x.clave === clave)?.precioManual)
  const porRenglon = xs.some((x) => manual(x.clave))
  const pr = (p: number | null, clave: ClaveServicio, por: string) =>
    precioValido(p) ? ` ($ ${textoPrecio(p)}${por}${porRenglon ? `, ${manual(clave) ? "puesto a mano" : de}` : ""})` : ""
  const partes = xs.map((x) =>
    x.clave === "bombeo_m3" ? `${textoNum(x.cantidad!)} m³ bombeados${pr(x.precio, x.clave, "/m³")}` : `${textoBombas(x.cantidad!, x.clave === "bomba_pluma" ? "pluma" : "arrastre")}${pr(x.precio, x.clave, "")}`)
  return { Bombeo: porRenglon ? partes.join(" + ") : `${partes.join(" + ")}, ${de}` }
}

/** ¿La NP tiene remitos? (reporte de remitos de venta, solo lectura). Si no se puede leer, null. */
async function tieneRemitos(numero: string | null, desde: string): Promise<boolean | null> {
  if (!numero) return false
  try {
    const s = await obtenerSesion()
    const f = await discoverForm(s, "reporte_remitosventa.php")
    const rs = renglonesRemitos(await fetchExport(s, "reporte_remitosventa.php", f, { desde, hasta: hoyAR() }))
    const n = numeroNormalizado(numero)
    const comp = comprobanteDeNumero(numero)
    return rs.some((r) => numeroNormalizado(r.pedido) === n && (!comp || comprobanteDeNumero(r.pedido) === comp))
  } catch {
    return null
  }
}

export const DEPENDENCIAS: Dependencias = { navegador: navegadorNp, remitos: tieneRemitos, avisar: avisarGerenciales, autorizar: autorizarNp, avisarError: avisarErrorZomatik }

/** `zomatik_np.paso` de una NP "ok" sin autorizar en Zomatik: se reintenta en la pasada; la ve el chip. */
export const PASO_SIN_AUTORIZAR = "sin_autorizar"
/** NP "ok" sin nuestra marca en Zomatik: no se autoriza sola, no se reintenta (la mira una persona). */
export const PASO_AUTORIZAR_REVISAR = "autorizar_revisar"
export const PASO_AUTORIZADA = "autorizada"

/**
 * Guarda el resultado de autorizar una NP "ok" (03/11). Autorizada: Actividad "NP autorizada en Zomatik". Sin
 * autorizar: queda "ok" con el aviso "NP sin autorizar en Zomatik" (paso sin_autorizar, se reintenta). Sin la marca:
 * aviso a gerenciales, no se reintenta.
 * Tope (20/11, NP 0001-00001200 y NP2 0001-00002127 en $0): una NP que no muestra ni Autorizar ni REMITO no se arregla
 * sola. Con `contar` (la pasada de cada 10 min) se cuenta cada intento seguido así; la cuenta va en el mensaje
 * ("(intento 3 de 6)": `zomatik_np` no tiene otro contador libre). A los MAX_ESPERA_AUTORIZAR pasa a autorizar_revisar
 * con el aviso a gerenciales y no se reintenta más. Sin `contar` (Z1, el botón) la cuenta se conserva.
 */
export async function registrarAutorizacion(
  sb: SB,
  np: { id: string; numero: string | null; marca: string; paso: string | null; mensaje?: string | null; scheduled_dispatch_id: string | null; plant_id?: string | null; zomatik_codigo?: number | null },
  a0: ResultadoAutorizar,
  o: { usuario: string; avisar: Dependencias["avisar"]; contar?: boolean },
): Promise<void> {
  const ref = refNp(np)
  const ahora = new Date().toISOString()
  let a = a0
  let cuenta = ""
  if (a0.estado === "sin_autorizar" && a0.mensaje === MSJ_NI_AUTORIZAR_NI_REMITO) {
    if (np.paso === PASO_AUTORIZAR_REVISAR) return // ya se avisó: la mira una persona
    const n = (np.paso === PASO_SIN_AUTORIZAR ? intentosAutorizar(np.mensaje) : 0) + (o.contar ? 1 : 0)
    if (n >= MAX_ESPERA_AUTORIZAR) a = { estado: "revisar", mensaje: msjNiAutorizarNiRemito(np.numero), ...(a0.recorte ? { recorte: a0.recorte } : {}) }
    else if (n > 0) cuenta = ` (intento ${n} de ${MAX_ESPERA_AUTORIZAR})`
  }
  if (a.estado === "autorizada" || a.estado === "ya") {
    if (np.paso === PASO_AUTORIZADA) return
    // La autorización es de la NP entera: vale para sus hermanas (03/12)
    await deLasHermanas(sb.from("zomatik_np").update({ paso: PASO_AUTORIZADA, ...(np.paso === PASO_SIN_AUTORIZAR || np.paso === PASO_AUTORIZAR_REVISAR ? { mensaje: null } : {}), updated_at: ahora } as never), np).eq("estado", "ok")
    if (a.estado === "autorizada") await actividadNp(sb, { usuario: o.usuario, action: "editar", pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": "NP autorizada en Zomatik", NP: np.numero } })
    return
  }
  const paso = a.estado === "revisar" ? PASO_AUTORIZAR_REVISAR : PASO_SIN_AUTORIZAR
  const mensaje = a.estado === "revisar" ? a.mensaje : `NP sin autorizar en Zomatik: ${a.mensaje || "no se pudo"}. Se reintenta.${cuenta}`
  await deLasHermanas(sb.from("zomatik_np").update({ paso, mensaje, updated_at: ahora } as never), np).eq("estado", "ok")
  if (np.paso === paso) return // ya avisado
  await actividadNp(sb, { usuario: o.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": "NP sin autorizar en Zomatik", Mensaje: a.mensaje, NP: np.numero, ...(a.recorte ? { "Respuesta de Zomatik (recorte)": a.recorte } : {}) } })
  if (a.estado === "revisar") await o.avisar(sb, `NP sin autorizar: ${np.numero || "NP"}`, [a.mensaje || "", `Marca: ${np.marca}`])
}

/**
 * Guarda SOLO si la NP sigue en `esperado` ("generando" / "vaciando"): si otro proceso o un gerencial la cambió en el
 * medio (anulada, revisada), no se pisa. Devuelve si se guardó.
 */
async function guardarSi(sb: SB, id: string, esperado: EstadoNp, cambios: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await sb.from("zomatik_np").update({ ...cambios, updated_at: new Date().toISOString() } as never).eq("id", id).eq("estado", esperado).select("id")
  if (error) throw error
  return ((data as unknown[]) || []).length > 0
}

/** Error para cortar el robot ANTES de grabar si la NP cambió mientras trabajaba. */
class NpCambio extends Error {}

/** Si el robot terminó pero la NP ya no estaba "generando"/"vaciando": no se pisa, queda en Actividad y se avisa. */
async function noSePudoGuardar(sb: SB, np: FilaNpDB, ctx: Contexto, que: string) {
  const detalle = `La NP ${np.n} cambió mientras el robot trabajaba (${que}). No se pisó: revisala en Zomatik.`
  await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: refNp(np), detalle: { "Qué pasó": detalle, Marca: np.marca } })
  await ctx.dep.avisar(sb, "NP para revisar (cambió mientras se generaba)", [detalle, `Marca: ${np.marca}`])
}

/** Una NP que sigue pendiente por red o sesión hace más de 1 hora: un aviso a Bautista, una vez por NP. */
async function avisarPendienteNp(sb: SB, np: FilaNpDB, ctx: Contexto, mensaje: string | null, cliente: string | null) {
  const ref = refNp(np)
  const intentos = Number(np.intentos || 0) + 1 // el de ahora ya se contó al tomarla
  await avisarPendienteLargo(sb, ctx.dep.avisarError ?? avisarErrorZomatik, {
    usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, ref, marca: np.marca, creada: np.created_at, intentos,
    titulo: `NP pendiente hace más de 1 hora · ${ref}`,
    lineas: [
      `${ref}${cliente ? ` · ${cliente}` : ""} · ${np.m3} m³ · ${np.fecha}${ctx.plantas[np.plant_id || ""]?.name ? ` · ${ctx.plantas[np.plant_id || ""].name}` : ""}`,
      `Lleva más de 1 hora sin poder generarse (${intentos} intentos), por red o sesión de Zomatik.`,
      `Último mensaje: ${mensaje || "(sin mensaje)"}`,
      `Marca en observaciones: ${np.marca}`,
      "Se sigue reintentando en la próxima pasada (cada 10 minutos). Este aviso llega una sola vez por NP.",
    ],
  })
}

/** Campos de precio para la Actividad de "NP generada en Zomatik" (con montos: Actividad es de gerenciales). */
async function detallePrecio(sb: SB, np: FilaNpDB, r: ResultadoNp, info: Awaited<ReturnType<typeof precioDeNp>>): Promise<Record<string, unknown>> {
  if (np.tipo === "proyecto") return precioValido(r.precioProyecto) ? { Precio: `$ ${textoPrecio(r.precioProyecto)}/m³, del proyecto` } : {}
  if (!precioValido(r.precio)) return {}
  const como = info?.origen === "manual" ? "puesto a mano" : info?.origen === "np" ? "el de la primera NP" : "de la lista"
  const out: Record<string, unknown> = { Precio: `$ ${textoPrecio(r.precio)}/m³, ${como}` }
  if (r.lista) {
    const antes = info?.origen === "manual" && info.lista_codigo && info.lista_codigo !== r.lista.codigo ? await nombreLista(sb, info.lista_codigo) : null
    out.Lista = antes ? `${r.lista.nombre} (antes ${antes})` : r.lista.nombre
  }
  return out
}

/** La fibra en la Actividad de "NP generada" (con el precio por kg: Actividad es de gerenciales). */
function detalleFibra(r: ResultadoNp, f: DatosNp["fibra"]): Record<string, unknown> {
  if (!f || r.fibraKg === undefined || r.fibraKg === null) return {}
  const de = r.precioProyecto !== undefined ? ", del proyecto" : precioValido(f.precioManual) ? ", puesto a mano" : ", de la lista"
  const precio = precioValido(r.fibraPrecio) ? ` · $ ${textoPrecio(r.fibraPrecio)}/kg${de}` : ""
  return { Fibra: `${textoKg(r.fibraKg)} kg de ${f.nombre} (${textoKg(f.kgM3)} kg/m³)${precio}` }
}

/**
 * La fibra de una NP ya grabada, para el ajuste y la edición: el artículo (el de la planta, aunque la llave de la fibra
 * se haya apagado después) y los kg que el sistema cree que tiene (`kgNp`, null = sin fibra). null si no se sabe el
 * artículo. Se lee aparte: sin la migración no existe `fibra_kg` y la NP sigue como siempre.
 */
export async function fibraDeLaNp(sb: SB, np: { id: string; plant_id?: string | null }): Promise<{ codigo: number; nombre: string; kgNp: number | null } | null> {
  const { data, error } = await sb.from("zomatik_np").select("fibra_kg").eq("id", np.id).maybeSingle()
  if (error) return null
  const kg = Number((data as { fibra_kg?: number | string | null } | null)?.fibra_kg)
  const { data: c, error: ec } = np.plant_id ? await sb.from("zomatik_np_config").select("fibra_articulo").eq("plant_id", np.plant_id).maybeSingle() : { data: null, error: null }
  const codigo = ec ? 0 : Number((c as { fibra_articulo?: number | null } | null)?.fibra_articulo) || 0
  if (!codigo) return null
  const { data: a } = await sb.from("zomatik_articulos").select("nombre").eq("codigo", codigo).maybeSingle()
  return { codigo, nombre: (a as { nombre?: string } | null)?.nombre || "MACRO FIBRA", kgNp: kg > 0 ? kg : null }
}

/** La fibra para el robot del ajuste / la edición (`DatosAjuste.fibra`). `kgObjetivo` null = la fibra no se toca. */
export type FibraAjuste = { codigo: number; nombre: string; kgNp: number | null; kgObjetivo: number | null }

/**
 * La fibra que tiene que quedar en una NP que se ajusta o se edita (spec 2026-11-25, 3.5, `objetivoFibra`): la cargada
 * de verdad en los camiones del pedido (dispatch_materials, material tipo fibra) que le tocan a la NP, más la
 * dosificación de ahora por los m³ que faltan, nunca menos de lo ya remitido. Solo si la NP tiene fibra (`fibra_kg`):
 * a una NP sin fibra no se le agrega (eso lo avisa el despacho). Si no se puede calcular, la fibra no se toca.
 */
export async function fibraParaAjuste(sb: SB, np: { id: string; plant_id?: string | null }, o: { pedidoId: string | null; m3Objetivo: number; m3Despachado: number }): Promise<FibraAjuste | null> {
  const f = await fibraDeLaNp(sb, np)
  if (!f) return null
  if (f.kgNp === null || !o.pedidoId) return { ...f, kgObjetivo: null }
  try {
    const [{ data: ped, error: e1 }, { data: ds, error: e2 }, { data: rms, error: e3 }] = await Promise.all([
      sb.from("scheduled_dispatches").select("fiber_kg_per_m3").eq("id", o.pedidoId).maybeSingle(),
      sb.from("dispatches").select("quantity_m3, is_test_dispatch, dispatch_materials(quantity, materials(tipo))").eq("scheduled_dispatch_id", o.pedidoId),
      sb.from("zomatik_remitos").select("fibra_kg").eq("np_id", np.id).eq("remito_estado", "ok"),
    ])
    if (e1 || e2 || e3) throw e1 || e2 || e3
    type D = { quantity_m3: number | string | null; is_test_dispatch?: boolean | null; dispatch_materials?: { quantity?: number | string | null; materials?: { tipo?: string | null } | null }[] | null }
    const vivos = ((ds as D[]) || []).filter((d) => !d.is_test_dispatch)
    return {
      ...f,
      kgObjetivo: objetivoFibra({
        kgM3: Number((ped as { fiber_kg_per_m3?: number | null } | null)?.fiber_kg_per_m3) || 0,
        m3Objetivo: o.m3Objetivo,
        m3Despachado: o.m3Despachado,
        fibraPedido: vivos.reduce((t, d) => t + kgFibraDeMateriales(d.dispatch_materials), 0),
        m3Pedido: vivos.reduce((t, d) => t + (Number(d.quantity_m3) || 0), 0),
        fibraRemitida: ((rms as { fibra_kg?: number | string | null }[]) || []).reduce((t, r) => t + (Number(r.fibra_kg) || 0), 0),
      }),
    }
  } catch (e) {
    console.error("[zomatik-np] fibra para ajustar", np.id, (e as Error)?.message)
    return { ...f, kgObjetivo: null }
  }
}

/** ¿Hay que cambiar la fibra de la NP? */
export const fibraCambia = (f: FibraAjuste | null | undefined) => !!f && f.kgObjetivo !== null && Math.abs(f.kgObjetivo - (f.kgNp ?? 0)) > TOL_AJUSTE

/** Guarda los kg de fibra que quedaron en la NP (zomatik_np.fibra_kg; 0 = sin fibra = nulo). Nunca corta. */
export async function guardarFibraNp(sb: SB, npId: string, kg: number | null): Promise<void> {
  try {
    const { error } = await sb.from("zomatik_np").update({ fibra_kg: kg !== null && kg > 0 ? Math.round(kg * 1000) / 1000 : null } as never).eq("id", npId)
    if (error) console.error("[zomatik-np] fibra de la NP:", error.message)
  } catch (e) {
    console.error("[zomatik-np] fibra de la NP:", (e as Error)?.message)
  }
}

type AvisoNp = { npId: string; numero: string | null; marca: string; usuario: string; pedidoId: string | null; plantId: string | null; titulo: string; mensaje: string; lineas?: string[] }

/**
 * Un problema con la fibra de una NP (spec 2026-11-25): Actividad y mail a Bautista UNA sola vez por NP
 * (`zomatik_np.fibra_aviso_at`, se marca antes de avisar). Nunca corta.
 */
export async function avisarFibraNp(sb: SB, avisar: AvisarFn, o: AvisoNp): Promise<boolean> {
  return avisarUnaVezNp(sb, avisar, o, "fibra_aviso_at", "fibra")
}

/** Lo mismo para el bombeo (spec 2026-12-02): una sola vez por NP, con `zomatik_np.bombeo_aviso_at`. Nunca corta. */
export async function avisarBombeoNp(sb: SB, avisar: AvisarFn, o: AvisoNp): Promise<boolean> {
  return avisarUnaVezNp(sb, avisar, o, "bombeo_aviso_at", "bombeo")
}

/** Actividad y mail a Bautista UNA sola vez por NP: se marca `columna` (si estaba vacía) antes de avisar. Nunca corta. */
async function avisarUnaVezNp(sb: SB, avisar: AvisarFn, o: AvisoNp, columna: "fibra_aviso_at" | "bombeo_aviso_at", que: string): Promise<boolean> {
  try {
    const { data, error } = await sb.from("zomatik_np").update({ [columna]: new Date().toISOString() } as never).eq("id", o.npId).is(columna, null).select("id")
    if (error || !((data as unknown[]) || []).length) return false
    const ref = `Pedido ${(o.pedidoId || "").slice(0, 8)}`
    await actividadNp(sb, { usuario: o.usuario, pedidoId: o.pedidoId, plantId: o.plantId, referencia: ref, detalle: { "Qué pasó": o.titulo, Mensaje: o.mensaje, NP: o.numero, Marca: o.marca } })
    const r = await avisar(sb, `${o.titulo} · ${o.numero || ref}`, [ref, o.mensaje, ...(o.lineas || []), `NP: ${o.numero || "?"}`, `Marca: ${o.marca}`, "Este aviso llega una sola vez por NP."])
    if (!r.enviado) console.error(`[zomatik-np] aviso de${que === "fibra" ? " la fibra" : "l bombeo"}:`, r.motivo)
    return true
  } catch (e) {
    console.error(`[zomatik-np] aviso de${que === "fibra" ? " la fibra" : "l bombeo"}`, o.npId, (e as Error)?.message)
    return false
  }
}

/**
 * Después de una NP "ok": la primera NP nueva congela su precio (las adicionales salen con el mismo, decisión 3); si el
 * control del precio dio distinto o no se pudo hacer, Actividad con los dos montos y aviso a Bautista; la de proyecto
 * guarda el costo que trajo el MATERIAL (para mostrarlo). Nunca corta.
 */
async function precioDespuesDeOk(sb: SB, np: FilaNpDB, r: ResultadoNp, ctx: Contexto, ref: string) {
  try {
    if (np.tipo === "proyecto") return await guardarPrecioProyecto(sb, np.scheduled_dispatch_id, r.precioProyecto)
    await congelarPrecio(sb, np, r.precio, ctx.usuario)
    if (r.precioControl !== "distinto" && r.precioControl !== "sin_control") return
    const mandado = precioValido(r.precio) ? `$ ${textoPrecio(r.precio)}` : "sin dato"
    const quedo = precioValido(r.precioGrabado) ? `$ ${textoPrecio(r.precioGrabado)}` : "no se pudo leer"
    const que = r.precioControl === "distinto" ? "La NP quedó con otro precio en Zomatik" : "No se pudo controlar el precio de la NP en Zomatik"
    // Los renglones extra con precio puesto a mano (spec 2026-12-09-np-sp-precio-items, D9): lo mandado y lo que quedó
    const nombreExtra: Record<string, string> = { fibra: "Fibra (por kg)", bombeo_m3: "m³ bombeados (por m³)", bomba_arrastre: "Bomba de arrastre (c/u)", bomba_pluma: "Bomba pluma (c/u)" }
    const extras = (r.controlExtras || []).map((e) => `${nombreExtra[e.paso] || e.paso}: mandado $ ${textoPrecio(e.mandado)} · en Zomatik ${precioValido(e.grabado) ? `$ ${textoPrecio(e.grabado)}` : "no se pudo leer"}`)
    await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": que, NP: r.numero, Mandado: `${mandado}/m³`, "En Zomatik": quedo, ...(extras.length ? { Renglones: extras.join(" · ") } : {}), Marca: np.marca } })
    const aviso = await (ctx.dep.avisarError ?? avisarErrorZomatik)(sb, `${que} · ${r.numero || ref}`, [
      `${ref} · ${np.m3} m³ · ${np.fecha}`,
      `Hormigón: ${mandado} por m³ (sin IVA) · En Zomatik: ${quedo}`,
      ...extras,
      "La NP quedó generada y autorizada: revisá el precio en Zomatik.",
      `Marca en observaciones: ${np.marca}`,
    ])
    if (!aviso.enviado) console.error("[zomatik-np] aviso del precio:", aviso.motivo)
  } catch (e) {
    console.error("[zomatik-np] precio después de la NP:", (e as Error)?.message)
  }
}

/** El paso de una NP frenada antes de entrar a Zomatik porque falta vincular el cliente o la fórmula (spec 2026-12-10). */
export const PASO_VINCULO = "vinculo"

/** El mismo texto que el robot (`generarNp`) cuando falta el cliente o el artículo con código de sistema; null si no falta. */
export function msjFaltaVinculo(d: Pick<DatosNp, "clienteCodigo" | "articuloCodigoSistema" | "articuloNombre">): string | null {
  if (!d.clienteCodigo) return `${MSJ_SIN_CLIENTE} (Vínculos con Zomatik).`
  if (!d.articuloCodigoSistema) return `${MSJ_SIN_ARTICULO}${d.articuloNombre ? ` (${d.articuloNombre})` : ""}.`
  return null
}

/**
 * Título y líneas del mail «NP esperando vínculo» a los gerenciales (spec 2026-12-10, 8): pedido, m³, fecha, fórmula y,
 * si falta el artículo, la primera sugerencia que se puede usar en la NP (puede ser la de la otra planta). Sin montos.
 */
export async function avisoEsperandoVinculo(sb: SB, np: FilaNpDB, datos: Pick<DatosNp, "clienteNombre" | "clienteCodigo">, plantaNombre: string, mensaje: string): Promise<[string, string[]]> {
  const ref = refNp(np)
  const fecha = String(np.fecha || "").slice(0, 10)
  const titulo = ["NP esperando vínculo", plantaNombre, ddmm(fecha), datos.clienteNombre].filter(Boolean).join(" · ")
  let formula = ""
  let sugerido: string | null = null
  // La fórmula tiene artículo, pero ese artículo no tiene código de sistema: no se arregla eligiendo, lo corrige un gerencial
  let sinCodigoSistema = false
  try {
    const { data: f0 } = np.formula_id ? await sb.from("formulas").select("id, name, code, plant_id, zomatik_articulo_codigo").eq("id", np.formula_id).maybeSingle() : { data: null }
    const f = f0 as { id: string; name: string; code: string | null; plant_id: string | null; zomatik_articulo_codigo?: number | null } | null
    formula = f ? f.code || f.name : ""
    sinCodigoSistema = !!f && f.zomatik_articulo_codigo != null && !!datos.clienteCodigo && mensaje.startsWith(MSJ_SIN_ARTICULO)
    if (f && !sinCodigoSistema && datos.clienteCodigo && mensaje.startsWith(MSJ_SIN_ARTICULO)) {
      const arts: ArticuloSug[] = []
      for (let desde = 0; ; desde += 1000) {
        const { data, error } = await sb.from("zomatik_articulos").select("codigo, nombre, linea, codigo_sistema").range(desde, desde + 999)
        if (error) break
        arts.push(...((data as ArticuloSug[]) || []))
        if (!data || data.length < 1000) break
      }
      const s = sugerenciasArticulo({ id: f.id, name: f.name, code: f.code, planta: plantaNombre }, plantaNombre, arts).find((x) => !x.sin_codigo_sistema)
      const otra = s ? otraPlantaDelArticulo(s.nombre, plantaNombre) : null
      if (s) sugerido = `Sugerido: ${s.codigo} ${s.nombre}${otra ? ` (de ${otra})` : ""}`
    }
  } catch (e) {
    console.error("[zomatik-np] sugerencia para el aviso:", e)
  }
  const porCliente = mensaje.startsWith(MSJ_SIN_CLIENTE)
  const dondeVincular = sinCodigoSistema
    ? "La fórmula está vinculada con un artículo sin código de sistema: lo corrige un gerencial en Vínculos con Zomatik y la NP sale sola en 10 minutos."
    : !np.scheduled_dispatch_id
    ? "Vinculalo (Fórmulas o Vínculos con Zomatik) y tocá «Generar ahora» en NP sin programar."
    : porCliente
    ? "Vinculalo en Programación › NP esperando vínculo o en el pedido (⋯): la NP sale sola en 10 minutos."
    : "Vinculalo en Programación › NP esperando vínculo, en el pedido (⋯) o en Fórmulas: la NP sale sola en 10 minutos."
  const lineas = [
    `${ref}${datos.clienteNombre ? ` · ${datos.clienteNombre}` : ""} · ${np.m3} m³ · ${fecha}${plantaNombre ? ` · ${plantaNombre}` : ""}`,
    ...(formula ? [`Fórmula: ${formula}`] : []),
    `Falta: ${mensaje}`,
    ...(sugerido ? [sugerido] : []),
    dondeVincular,
    ...(np.scheduled_dispatch_id ? ["El pedido está guardado."] : []),
  ]
  return [titulo, lineas]
}

async function trabajarGenerar(sb: SB, np: FilaNpDB, ctx: Contexto, previo: { estado: string; paso: string | null }) {
  const G: EstadoNp = "generando"
  const planta = ctx.plantas[np.plant_id || ""]
  const llave = llaveDe(planta)
  if (!llave) {
    await guardarSi(sb, np.id, G, { estado: "pendiente", en_curso_desde: null, mensaje: "La NP automática está apagada para esta planta: cargala a mano en Zomatik.", proximo_intento: null })
    return { estado: "pendiente", mensaje: "llave apagada" }
  }
  const buscarAntes = previo.estado === "generando" || puedeEstarGrabada({ paso: previo.paso })
  // El pedido se canceló (o se borró) entre que se creó la NP y ahora: no se genera. Una NP sin programar (08/12, D5) no
  // tiene pedido a propósito: no se mira
  const sinProgramar = !np.scheduled_dispatch_id && esNpSinProgramar(np.marca)
  const { data: est } = np.scheduled_dispatch_id ? await sb.from("scheduled_dispatches").select("status").eq("id", np.scheduled_dispatch_id).maybeSingle() : { data: null }
  const status = sinProgramar ? "sin_programar" : (est as { status?: string } | null)?.status
  if (!status || status === "cancelled") {
    if (buscarAntes) {
      await guardarSi(sb, np.id, G, { estado: "revisar", en_curso_desde: null, mensaje: "El pedido se canceló y esta NP se cortó al grabar: puede estar en Zomatik. Buscala por la marca y vaciala.", proximo_intento: null })
      return { estado: "revisar", mensaje: null }
    }
    if (await guardarSi(sb, np.id, G, { estado: "anulada", en_curso_desde: null, mensaje: "El pedido se canceló antes de generarla", proximo_intento: null }))
      await desvincularDeAnulada(sb, np, (await usosDe(sb, "np_id", [np.id])).filter((u) => u.activo), "NP anulada")
    return { estado: "anulada", mensaje: null }
  }
  const datos = await datosParaRobot(sb, np, planta, buscarAntes)
  // Falta vincular el cliente o la fórmula (spec 2026-12-10, decisión 4): se frena antes de entrar a Zomatik, con el mismo
  // texto que el robot y `paso = "vinculo"`. Con `buscarAntes` (un corte al grabar) se entra igual: primero se busca la marca
  const faltaVinculo = buscarAntes ? null : msjFaltaVinculo(datos)
  let r: ResultadoNp
  // El navegador abierto (null = no se entró a Zomatik: solo con falta de vínculo, y ahí no hay NP para autorizar)
  let nav: NavegadorNp | null = null
  if (faltaVinculo) r = { estado: "error", mensaje: faltaVinculo, paso: PASO_VINCULO, reintentar: false, grabado: false }
  else {
    if (!ctx.nav) ctx.nav = await ctx.abrir(llave)
    nav = ctx.nav
    r = await generarNp(nav, datos, {
      hoy: hoyAR(),
      alPaso: async (paso) => {
        ctx.paso = paso
        await ctx.renovar()
        // Antes de cada paso (y sobre todo antes de "grabar") la NP tiene que seguir siendo nuestra
        if (!(await guardarSi(sb, np.id, G, { paso }))) throw new NpCambio("La NP cambió mientras se generaba")
      },
    })
  }
  const ahora = new Date().toISOString()
  const comunes = { en_curso_desde: null, mensaje: r.mensaje, disponible_m3: r.disponible ?? np.disponible_m3 ?? null }
  const ref = refNp(np)
  let guardo = true
  if (r.estado === "ok") {
    guardo = await guardarSi(sb, np.id, G, { ...comunes, estado: "ok", numero: r.numero, zomatik_codigo: r.codigo, sucursal: r.sucursal, paso: "ok", ok_at: ahora, proximo_intento: null, fecha_zomatik: datos.fecha })
    if (guardo) {
      if (np.scheduled_dispatch_id) await sb.from("zomatik_np_excepciones").update({ regularizado_at: ahora } as never).eq("scheduled_dispatch_id", np.scheduled_dispatch_id).is("regularizado_at", null)
      if (r.fibraKg !== undefined && r.fibraKg !== null) await guardarFibraNp(sb, np.id, r.fibraKg)
      // El bombeo que quedó en la NP (spec 2026-12-02, 6.3): nunca 0 (sin renglón = nulo)
      if (r.servicios?.length) await guardarBombeoNp(sb, np.id, bombeoDeServicios(r.servicios))
      await actividadNp(sb, { usuario: ctx.usuario, action: "crear", pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": `NP generada en Zomatik: ${r.numero}`, "m³": np.m3, Tipo: np.tipo === "proyecto" ? `Proyecto ${np.proyecto_codigo}` : "NP nueva", ...(await detallePrecio(sb, np, r, datos.precioInfo)), ...detalleFibra(r, datos.fibra), ...detalleBombeo(r, np, datos.servicios) } })
      await precioDespuesDeOk(sb, np, r, ctx, ref)
      // Generada y verificada con la marca: se autoriza en el momento (03/11), si no el remito no la ve
      if (r.codigo && r.sucursal === SUCURSAL_REBUCRET && nav) {
        const a = await (ctx.dep.autorizar ?? autorizarNp)(nav, { codigo: r.codigo, numero: r.numero ?? null, marca: np.marca }, { latir: ctx.renovar })
        await registrarAutorizacion(sb, { ...np, numero: r.numero ?? np.numero, paso: "ok" }, a, { usuario: ctx.usuario, avisar: ctx.dep.avisar })
      }
    }
  } else if (r.estado === "revisar") {
    guardo = await guardarSi(sb, np.id, G, { ...comunes, estado: "revisar", numero: r.numero ?? null, zomatik_codigo: r.codigo ?? null, sucursal: r.sucursal ?? null, paso: r.paso, proximo_intento: null })
    if (guardo) {
      await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": "NP para revisar", Mensaje: r.mensaje, Paso: r.paso, Marca: np.marca, ...(r.recorte ? { "Respuesta de Zomatik (recorte)": r.recorte } : {}) } })
      const aviso = await ctx.dep.avisar(sb, `NP para revisar${r.numero ? `: ${r.numero}` : ""}`, [r.mensaje || "", `${refNp(np)} · ${np.m3} m³ · ${np.fecha}`, `Marca en observaciones: ${np.marca}`])
      if (!aviso.enviado) console.error("[zomatik-np] aviso a gerenciales:", aviso.motivo)
    }
  } else if (r.estado === "pendiente") {
    guardo = await guardarSi(sb, np.id, G, { ...comunes, estado: "pendiente", paso: r.grabado ? "grabar_cortado" : r.paso, proximo_intento: despuesDe(MIN_REINTENTO) })
    // Pendiente por red o sesión: si ya lleva más de 1 hora, un aviso a Bautista (una vez por NP)
    if (guardo) await avisarPendienteNp(sb, np, ctx, r.mensaje, datos.clienteNombre)
  } else {
    guardo = await guardarSi(sb, np.id, G, { ...comunes, estado: "error", paso: r.paso, proximo_intento: r.reintentar ? despuesDe(MIN_REINTENTO) : null })
    // Con un recorte de lo que respondió Zomatik (~2 KB), para diagnosticar sin capturarlo a mano
    const porVinculo = esFaltaDeVinculo(r.mensaje)
    if (guardo) await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": porVinculo ? "NP esperando vínculo con Zomatik" : "Zomatik no generó la NP", Mensaje: r.mensaje, Paso: r.paso, Marca: np.marca, ...(r.recorte ? { "Respuesta de Zomatik (recorte)": r.recorte } : {}) } })
    // Falta vincular (spec 2026-12-10, decisión 6): un mail a los gerenciales con la sugerencia de artículo, uno por
    // episodio (si ya estaba en "error", no se repite). Los demás errores siguen yendo solo a Bautista
    if (guardo && porVinculo && previo.estado !== "error") {
      const aviso = await ctx.dep.avisar(sb, ...(await avisoEsperandoVinculo(sb, np, datos, planta?.name || "", r.mensaje || "")))
      if (!aviso.enviado) console.error("[zomatik-np] aviso de NP esperando vínculo:", aviso.motivo)
    } else if (guardo && previo.estado !== "error") {
      const aviso = await (ctx.dep.avisarError ?? avisarErrorZomatik)(sb, `Zomatik no generó la NP · ${ref}`, [
        `${ref}${datos.clienteNombre ? ` · ${datos.clienteNombre}` : ""} · ${np.m3} m³ · ${np.fecha}${planta?.name ? ` · ${planta.name}` : ""}`,
        `Mensaje: ${r.mensaje || "(sin mensaje)"}`,
        `Paso: ${r.paso || "?"}`,
        `Marca en observaciones: ${np.marca}`,
        // Una NP en "error" no la vuelve a tomar la pasada (solo el botón): el mail dice la verdad
        "No se reintenta sola: corregilo y tocá \"Generar NP ahora\" en el pedido.",
        "El pedido está guardado.",
        ...(r.recorte ? [`Respuesta de Zomatik (recorte): ${r.recorte}`] : []),
      ])
      if (!aviso.enviado) console.error("[zomatik-np] aviso de error:", aviso.motivo)
    }
  }
  if (!guardo && (r.estado === "ok" || r.estado === "revisar" || r.grabado)) await noSePudoGuardar(sb, np, ctx, r.numero ? `quedó ${r.numero}` : r.mensaje || r.estado)
  if (np.tipo === "proyecto" && np.proyecto_codigo && r.disponible !== undefined && r.disponible !== null)
    await sb.from("zomatik_proyectos").update({ disponible_m3: r.disponible, disponible_articulo: datos.articuloNombre || null, disponible_at: ahora } as never).eq("codigo", np.proyecto_codigo)
  return { estado: guardo ? r.estado : "cambió", mensaje: r.mensaje, numero: r.numero }
}

async function trabajarVaciar(sb: SB, np: FilaNpDB, ctx: Contexto) {
  const V: EstadoNp = "vaciando"
  const planta = ctx.plantas[np.plant_id || ""]
  const llave = llaveDe(planta)
  const ref = refNp(np)
  if (!llave) {
    await guardarSi(sb, np.id, V, { estado: "vaciar", en_curso_desde: null, mensaje: `La NP automática está apagada: vaciá la ${np.numero || "NP"} a mano en Zomatik.`, proximo_intento: null })
    return { estado: "vaciar", mensaje: "llave apagada" }
  }
  if (!np.zomatik_codigo) {
    await guardarSi(sb, np.id, V, { estado: "revisar", en_curso_desde: null, mensaje: "No se sabe el código de la NP en Zomatik: vaciala a mano.", proximo_intento: null })
    return { estado: "revisar", mensaje: null }
  }
  // Con remitos no se toca (23.4 / decisión 22/10): se avisa
  const conRemitos = await ctx.dep.remitos(np.numero, String(np.fecha))
  if (conRemitos === null) {
    await guardarSi(sb, np.id, V, { estado: "vaciar", en_curso_desde: null, mensaje: "No se pudo leer si la NP tiene remitos: se reintenta en 10 min.", proximo_intento: despuesDe(MIN_REINTENTO) })
    return { estado: "vaciar", mensaje: null }
  }
  if (conRemitos) {
    // Con remitos no se vacía: hace falta una devolución de pedido (DEVOL), que todavía no hace el sistema
    const msg = `La ${np.numero} tiene remitos en Zomatik: no se vació. Hace falta una devolución de pedido (DEVOL) por el saldo: hacela a mano y tocá "Ya la devolví".`
    if (await guardarSi(sb, np.id, V, { estado: "ok", en_curso_desde: null, mensaje: null, saldo_decision: "devolver", saldo_mensaje: msg, proximo_intento: null })) {
      await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": "Devolver el saldo: la NP tiene remitos, falta la DEVOL a mano", NP: np.numero } })
    }
    return { estado: "ok", mensaje: msg }
  }
  if (!ctx.nav) ctx.nav = await ctx.abrir(llave)
  const r = await vaciarNp(ctx.nav, { codigo: np.zomatik_codigo, numero: np.numero, marca: np.marca }, {
    hoy: hoyAR(),
    alPaso: async (paso) => {
      ctx.paso = paso
      await ctx.renovar()
      if (!(await guardarSi(sb, np.id, V, { paso }))) throw new NpCambio("La NP cambió mientras se vaciaba")
    },
  })
  const ahora = new Date().toISOString()
  let guardo: boolean
  if (r.estado === "vaciada") {
    guardo = await guardarSi(sb, np.id, V, { estado: "vaciada", en_curso_desde: null, mensaje: null, vaciada_at: ahora, proximo_intento: null, paso: "vaciada", saldo_decision: "cerrada", saldo_mensaje: "Vaciada en Zomatik" })
    if (guardo) await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": `NP vaciada en Zomatik (devolver el saldo): ${np.numero}` } })
  } else if (r.estado === "vaciar") {
    guardo = await guardarSi(sb, np.id, V, { estado: "vaciar", en_curso_desde: null, mensaje: r.mensaje, proximo_intento: despuesDe(MIN_REINTENTO) })
  } else {
    guardo = await guardarSi(sb, np.id, V, { estado: "revisar", en_curso_desde: null, mensaje: r.mensaje, proximo_intento: null })
    if (guardo) {
      // Los totales (montos) solo en Actividad y en el mail, nunca en zomatik_np.mensaje (lo ve la pantalla)
      const totales = totalesDeAjuste(r) || {}
      await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: ref, detalle: { "Qué pasó": "No se pudo vaciar la NP", Mensaje: r.mensaje, NP: np.numero, ...totales, ...(r.recorte ? { "Respuesta de Zomatik (recorte)": r.recorte } : {}) } })
      await ctx.dep.avisar(sb, `No se pudo vaciar la ${np.numero || "NP"}`, [r.mensaje || "", ...Object.entries(totales).map(([k, v]) => `${k}: ${v}`), refNp(np)])
    }
  }
  if (!guardo) await noSePudoGuardar(sb, np, ctx, r.estado)
  return { estado: guardo ? r.estado : "cambió", mensaje: r.mensaje }
}

/**
 * Trabaja las NP que esperan, con una sola sesión del robot a la vez (23.3 e). `inicio` = cuándo empezó el request:
 * no se arranca una NP si quedan menos de 30 s de los 55 s útiles de la función. El turno dura 60 s y se renueva en
 * cada paso. Cada NP se "toma" en la base antes de tocar Zomatik: dos procesos nunca trabajan la misma.
 */
export async function procesarNp(o: { usuario: string; pedidoId?: string | null; npId?: string | null; inicio: number; totalMs?: number; minimoMs?: number; sb?: SB; dep?: Dependencias }): Promise<ResultadoProceso> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS
  const avisarError = dep.avisarError ?? avisarErrorZomatik
  const total = o.totalMs ?? 55_000
  const minimo = o.minimoMs ?? 30_000
  if (!quedaTiempo(o.inicio, Date.now(), total, minimo)) return { sinTiempo: true, hechas: [], quedan: 0 }
  // Sin ninguna llave prendida o sin NP para trabajar, no se toma el turno (no tapa la lectura diaria de Zomatik)
  const plantas = await plantasNp(sb)
  if (!Object.values(plantas).some((p) => p.zomatik_np_activo)) return { hechas: [], quedan: 0 }
  const lista = await aTrabajar(sb, o.pedidoId, o.npId)
  const porAutorizar = await sinAutorizar(sb, plantas, o.pedidoId, o.npId)
  if (!lista.length && !porAutorizar.length) return { hechas: [], quedan: 0 }
  const quien = `${o.usuario}·${o.inicio.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
  const { data: turno, error: et } = await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  if (et) throw et
  if (turno !== true) return { ocupado: true, hechas: [], quedan: 0 }
  let ultimaRenovacion = Date.now()
  const ctx: Contexto = {
    plantas, nav: null, usuario: o.usuario, dep, paso: null,
    abrir: async (llave) => {
      const nav = await dep.navegador(llave)
      await avisarZomatikVolvio(sb, avisarError)
      return nav
    },
    renovar: async () => {
      if (Date.now() - ultimaRenovacion < 10_000) return
      ultimaRenovacion = Date.now()
      await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
    },
  }
  const hechas: ResultadoProceso["hechas"] = []
  let quedan = 0
  try {
    for (let i = 0; i < lista.length; i++) {
      if (!quedaTiempo(o.inicio, Date.now(), total, minimo)) {
        quedan = lista.length - i
        break
      }
      const np = lista[i]
      ctx.paso = null
      const vaciando = np.estado === "vaciar" || np.estado === "vaciando"
      const a: EstadoNp = vaciando ? "vaciando" : "generando"
      const { data: tom, error: e1 } = await sb.rpc("zomatik_np_tomar", { p_id: np.id, p_desde: vaciando ? ["vaciar"] : ["pendiente", ...(o.pedidoId || o.npId ? ["error"] : [])], p_a: a })
      if (e1) throw e1
      const t = (tom as { np_id: string; estado_anterior: string; paso_anterior: string | null }[] | null)?.[0]
      if (!t) continue
      // Trabada: quedó colgada en "generando"/"vaciando" más de 3 veces → la mira un gerencial (no se insiste)
      if (["generando", "vaciando"].includes(t.estado_anterior) && Number(np.intentos || 0) + 1 > MAX_INTENTOS_TRABADA) {
        const msg = `Se cortó ${Number(np.intentos || 0) + 1} veces en el medio (último paso: ${t.paso_anterior || "?"}). No se reintenta: revisala en Zomatik buscando la marca.`
        if (await guardarSi(sb, np.id, a, { estado: "revisar", en_curso_desde: null, mensaje: msg, proximo_intento: null })) {
          await actividadNp(sb, { usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: refNp(np), detalle: { "Qué pasó": "NP trabada: para revisar", Mensaje: msg, Marca: np.marca } })
          await dep.avisar(sb, "NP trabada: para revisar", [msg, `Marca: ${np.marca}`])
        }
        hechas.push({ id: np.id, estado: "revisar", mensaje: msg })
        continue
      }
      try {
        const r = vaciando ? await trabajarVaciar(sb, np, ctx) : await trabajarGenerar(sb, np, ctx, { estado: t.estado_anterior, paso: t.paso_anterior })
        hechas.push({ id: np.id, ...r })
      } catch (e) {
        if (e instanceof NpCambio) {
          await noSePudoGuardar(sb, np, ctx, e.message)
          hechas.push({ id: np.id, estado: "cambió", mensaje: e.message })
          continue
        }
        // Falla de nuestro lado o de la sesión (antes de que el robot devuelva): se deja para el reintento. Lo que no es de
        // Zomatik no se tapa con "Error leyendo Zomatik": va el error interno real (como en Z1)
        const m = errorInterno(e) ?? (mensajeZomatik(e) || "Error")
        const volvio = await guardarSi(sb, np.id, a, { estado: vaciando ? "vaciar" : "pendiente", en_curso_desde: null, mensaje: m, proximo_intento: despuesDe(MIN_REINTENTO) })
        hechas.push({ id: np.id, estado: vaciando ? "vaciar" : "pendiente", mensaje: m })
        if (volvio) {
          const ref = refNp(np)
          const que = vaciando ? `vaciar la ${np.numero || "NP"}` : "generar la NP"
          if (esFallaDeAcceso(e)) {
            // No se puede entrar a Zomatik: un solo aviso para todo el robot, no uno por NP
            await avisarFallaAcceso(sb, avisarError, { que: `${que} (${ref})`, mensaje: m, codigo: tipoDeFalla(e) })
          } else {
            await avisarCaidaFila(sb, avisarError, {
              usuario: ctx.usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, ref, marca: np.marca,
              firma: `${tipoDeFalla(e)}|${ctx.paso || "inicio"}`, mensaje: m, paso: ctx.paso,
              titulo: `El robot de Zomatik se cayó ${vaciando ? "vaciando" : "generando"} la NP · ${ref}`,
              lineas: [
                `${ref} · ${np.m3} m³ · ${np.fecha}${plantas[np.plant_id || ""]?.name ? ` · ${plantas[np.plant_id || ""]!.name}` : ""}`,
                `Qué se estaba haciendo: ${que}${ctx.paso ? ` · paso ${ctx.paso}` : ""}`,
                `Mensaje: ${m}`,
                `Marca en observaciones: ${np.marca}`,
                `La NP queda ${vaciando ? "para vaciar" : "pendiente"}: se reintenta en la próxima pasada (cada 10 minutos). Mientras se caiga igual, no llega otro mail.`,
              ],
            })
          }
          if (!vaciando) await avisarPendienteNp(sb, np, ctx, m, null)
        }
        if (esFallaDeAcceso(e) || /sesi[oó]n|entrar a Zomatik|login|ZOMATIK_USER/i.test(m)) break // no se insiste con la sesión caída
      }
    }
    // NP "ok" que quedaron sin autorizar en Zomatik: se reintenta (con el tiempo que quede)
    for (const np of porAutorizar) {
      if (!quedaTiempo(o.inicio, Date.now(), total, minimo)) break
      const llave = llaveDe(plantas[np.plant_id || ""])
      if (!llave || !np.zomatik_codigo) continue
      try {
        if (!ctx.nav) ctx.nav = await ctx.abrir(llave)
        const a = await (dep.autorizar ?? autorizarNp)(ctx.nav, { codigo: np.zomatik_codigo, numero: np.numero, marca: np.marca }, { latir: ctx.renovar })
        // La pasada cuenta los intentos (el botón, no): a los 6 seguidos sin Autorizar ni REMITO deja de reintentar
        await registrarAutorizacion(sb, np, a, { usuario: ctx.usuario, avisar: dep.avisar, contar: !o.pedidoId && !o.npId })
        hechas.push({ id: np.id, estado: a.estado, mensaje: a.mensaje })
      } catch (e) {
        console.error("[zomatik-np] autorizar", (e as Error)?.message)
      }
    }
  } finally {
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien })
  }
  return { hechas, quedan }
}

/** NP "ok" de REBUCRET que quedaron sin autorizar (paso sin_autorizar), de plantas con la llave prendida. */
async function sinAutorizar(sb: SB, plantas: Record<string, PlantaNpDB>, pedidoId?: string | null, npId?: string | null): Promise<FilaNpDB[]> {
  let q = sb.from("zomatik_np").select(COLUMNAS_NP).eq("estado", "ok").eq("paso", PASO_SIN_AUTORIZAR).order("updated_at").limit(5)
  if (pedidoId) q = q.eq("scheduled_dispatch_id", pedidoId)
  if (npId) q = q.eq("id", npId)
  const { data, error } = await q
  if (error) throw error
  return ((data as unknown as FilaNpDB[]) || []).filter((x) => x.zomatik_codigo && (!x.sucursal || x.sucursal === SUCURSAL_REBUCRET) && llaveDe(plantas[x.plant_id || ""]))
}

// ---------------------------------------------------------------------------
// La pasada (cron cada 10 min, botón y Programación abierta): solo la base, sin Zomatik
// ---------------------------------------------------------------------------

/**
 * Sincroniza los pedidos de hoy en adelante de las plantas con la llave prendida y los que tienen NP vivas. Para si se
 * le termina el tiempo (`hastaMs` desde `inicio`), así el robot todavía tiene lugar.
 */
export async function pasadaNp(usuario: string, o: { inicio: number; hastaMs?: number; sb?: SB } = { inicio: Date.now() }): Promise<{ pedidos: number; sincronizados: number }> {
  const sb = o.sb ?? sbServicio()
  const hasta = o.hastaMs ?? 20_000
  const plantas = Object.values(await plantasNp(sb)).filter((p) => p.zomatik_np_activo)
  const ids = new Set<string>()
  if (plantas.length) {
    const desdeDia = new Date(`${hoyAR()}T03:00:00.000Z`).toISOString() // 00:00 de Argentina
    const { data } = await sb.from("scheduled_dispatches").select("id, plant_id, created_at").in("plant_id", plantas.map((p) => p.id)).gte("scheduled_arrival_time", desdeDia).not("status", "in", "(completed,cancelled)").limit(500)
    for (const p of (data as { id: string; plant_id: string; created_at: string }[]) || []) if (pedidoConNp(plantas.find((x) => x.id === p.plant_id), p.created_at)) ids.add(p.id)
  }
  // Los pedidos ACTIVOS que usan NP vivas (cambios y NP adicionales). Los cancelados y completos no se miran más
  // (se sincronizan al cancelar o finalizar; el robot no genera NP de un pedido cancelado) ni las NP cerradas.
  const { data: vivas } = await sb.from("zomatik_np").select("id, saldo_decision").in("estado", ["ok", "pendiente", "error"] as EstadoNp[]).limit(1000)
  const usosVivos = await usosDe(sb, "np_id", ((vivas as { id: string; saldo_decision: string | null }[]) || []).filter((x) => x.saldo_decision !== "cerrada").map((x) => x.id))
  const candidatos = [...new Set(usosVivos.filter((u) => u.activo && u.scheduled_dispatch_id).map((u) => u.scheduled_dispatch_id!))].filter((id) => !ids.has(id))
  if (candidatos.length) {
    const { data: act } = await sb.from("scheduled_dispatches").select("id, status, dispatched_m3, scheduled_departure_time").in("id", candidatos).not("status", "in", "(completed,cancelled)")
    // Los pedidos viejos sin despachar no (auditoría 10/12): si otro pedido les pasó una NP (`zomatik_np_pasar_de_pedido_viejo`)
    // y les queda el uso de otra, la pasada veía que «falta» y le armaba una NP nueva (con fecha vieja) a un pedido que
    // nunca salió. Si se reprograma para hoy o más adelante, entra por la primera consulta
    for (const p of (act as { id: string; status: string; dispatched_m3: number | null; scheduled_departure_time: string | null }[]) || []) if (!pedidoViejoSinDespachar(p)) ids.add(p.id)
  }
  let sincronizados = 0
  for (const id of ids) {
    if (Date.now() - o.inicio > hasta) break
    try {
      await sincronizarPedido(id, usuario, null, sb)
      sincronizados++
    } catch (e) {
      console.error("[zomatik-np] sincronizar", id, (e as Error)?.message)
    }
  }
  // Las NP de pedidos borrados ya no se vacían solas: quedan en "NP con saldo" para decidir (respuesta 2 del 23/10)
  return { pedidos: ids.size, sincronizados }
}

// ---------------------------------------------------------------------------
// Control de NP eliminadas a mano en Zomatik (pasada de la noche, solo lectura en Zomatik)
// ---------------------------------------------------------------------------

/** Cuántos días para atrás (por la fecha de la NP) se controlan las NP "ok". */
export const DIAS_CONTROL_ELIMINADAS = 60
/** La segunda lectura tiene que ser de otra pasada: al menos esto después de la primera. */
export const ENTRE_LECTURAS_MS = 6 * 60 * 60_000
/** `details.Control` de las entradas de Actividad del control (la marca de "sospechosa" vive ahí, sin cambiar la base). */
export const CONTROL_ELIMINADA = "np_eliminada"
/** Llave del control (`integraciones`): corre solo si existe esta fila. Sin la fila (como arranca), apagado. */
export const CLAVE_CONTROL_ELIMINADAS = "np_control_eliminadas"
/** Noches seguidas con todo ilegible (`integraciones`, valor `{"noches":[…],"avisado":bool}`): se borra al leer bien. */
export const CLAVE_CONTROL_ILEGIBLE = "np_control_eliminadas_ilegible"
/** Con tantas noches seguidas sin poder leer, un mail a Bautista (uno solo hasta que vuelva a leer bien). */
export const NOCHES_ILEGIBLE_AVISO = 3
/** Más de esto "no está" en una misma pasada = posible falla de lectura: no se marca ninguna. */
export const MAX_NO_ESTA = 2
/** Las lecturas en Zomatik paran con este margen antes del límite de la función. */
export const MARGEN_LECTURA_MS = 20_000
/** Antes de cada cambio en la base (o un mail) tiene que quedar al menos esto. */
const MARGEN_ESCRITURA_MS = 10_000
export const MSJ_ELIMINADA_REVISAR = "La NP fue eliminada en Zomatik: ¿la hicieron a mano? Revisá antes de generar otra"
export const msjEliminadaAnulada = (hoy: string) => `Eliminada en Zomatik (detectado el ${hoy.slice(8, 10)}/${hoy.slice(5, 7)})`
const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`

export type DependenciasControl = {
  /** Navegador de solo lectura (en las pruebas, uno simulado). */
  navegador: () => Promise<NavegadorNp>
  buscar?: typeof buscarNpEnZomatik
  avisarError?: AvisarFn
}
export const DEPENDENCIAS_CONTROL: DependenciasControl = { navegador: navegadorLectura, buscar: buscarNpEnZomatik, avisarError: avisarErrorZomatik }

export type ResultadoControl = {
  controladas: number; ilegibles: number; sospechosas: number; anuladas: number; revisar: number; avisos: number
  apagado?: boolean; ocupado?: boolean; sinTiempo?: boolean; freno?: boolean
}

type MarcaControl = { Lectura?: string; NpId?: string; Avisado?: string; creada: string }

/** Las entradas de Actividad del control (lo más nuevo primero). */
async function marcasControl(sb: SB): Promise<MarcaControl[]> {
  const desde = new Date(Date.now() - (DIAS_CONTROL_ELIMINADAS + 10) * 86_400_000).toISOString()
  const { data, error } = await sb.from("activity_log").select("details, created_at").eq("entity", "zomatik_np").eq("details->>Control", CONTROL_ELIMINADA).gte("created_at", desde).order("created_at", { ascending: false }).limit(2000)
  if (error) throw error
  return ((data as { details: Record<string, unknown> | null; created_at: string }[] | null) || []).map((x) => ({ ...(x.details || {}), creada: x.created_at }) as MarcaControl)
}

const logControl = (sb: SB, usuario: string, np: FilaNpDB, detalle: Record<string, unknown>) =>
  actividadNp(sb, { usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: refNp(np), detalle: { ...detalle, Control: CONTROL_ELIMINADA, NpId: np.id, NP: np.numero, Marca: np.marca } })

/** Los pedidos activos (ni completos ni cancelados) que usan la NP, y sus usos activos. */
async function usoActivoDe(sb: SB, npId: string): Promise<{ usos: UsoDB[]; activos: { id: string; status: string }[] }> {
  const usos = (await usosDe(sb, "np_id", [npId])).filter((u) => u.activo)
  const pedidoIds = [...new Set(usos.map((u) => u.scheduled_dispatch_id).filter(Boolean) as string[])]
  const { data: peds, error } = pedidoIds.length ? await sb.from("scheduled_dispatches").select("id, status").in("id", pedidoIds) : { data: [], error: null }
  if (error) throw error
  return { usos, activos: ((peds as { id: string; status: string }[]) || []).filter((p) => p.status !== "completed" && p.status !== "cancelled") }
}

/**
 * Las NP "ok" que usa (uso ACTIVO) un pedido abierto (ni completo ni cancelado) con llegada desde `desde`: también los
 * pedidos de días pasados que no se despacharon (auditoría 10/12: NP 0001-00001203 y NP2 0001-00002134, borradas en
 * Zomatik con el uso activo en un pedido viejo sin despachar, no se detectaron). Son las que importan (un pedido puede
 * despacharse contra una NP que ya no existe): el control las mira primero, fuera del tope de la ventana por fecha.
 * Por páginas (pedidos) y tandas (`.in`), sin el tope de 1000 filas.
 */
async function npsConUsoAbierto(sb: SB, desde: string): Promise<FilaNpDB[]> {
  const pedidos: string[] = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from("scheduled_dispatches").select("id").not("status", "in", "(completed,cancelled)").gte("scheduled_arrival_time", desde).order("id").range(i, i + 999)
    if (error) throw error
    const filas = (data as { id: string }[] | null) || []
    pedidos.push(...filas.map((x) => x.id))
    if (filas.length < 1000) break
  }
  const npIds = new Set<string>()
  for (let i = 0; i < pedidos.length; i += 100) for (const u of await usosDe(sb, "scheduled_dispatch_id", pedidos.slice(i, i + 100))) if (u.activo && u.np_id) npIds.add(u.np_id)
  const ids = [...npIds]
  const out: FilaNpDB[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).in("id", ids.slice(i, i + 100)).eq("estado", "ok").not("numero", "is", null)
    if (error) throw error
    out.push(...((data as unknown as FilaNpDB[]) || []))
  }
  // De la más vieja a la más nueva: las de pedidos viejos sin despachar, primero
  return out.sort((a, b) => String(a.fecha ?? "").localeCompare(String(b.fecha ?? "")))
}

/**
 * Con la llave (`integraciones.np_control_eliminadas`) prendida, busca en el listado de pedidos de Zomatik (REBUCRET,
 * solo lectura) las NP "ok" con número que usa un pedido abierto (primero; `npsConUsoAbierto`) y las de los últimos 60 días. Una NP que no aparece (con el listado leído bien) queda
 * SOSPECHOSA en Actividad; si en otra pasada (6 h después o más) sigue sin aparecer, se da por eliminada:
 *   - un pedido activo (no completo ni cancelado) la usa: "revisar" + un mail a Bautista (no se anula: si no,
 *     `sincronizarPedido` generaría otra y podría duplicar una que se hizo a mano). Si el mail no sale, se reintenta;
 *   - si no: "anulada", con los usos inactivos y lo remitido de verdad contra ella (`remitidoContra`), y Actividad.
 * Freno: si en una pasada faltan más de 2, no se marca ninguna (posible falla de lectura) y se avisa. Con el listado
 * ilegible no se concluye nada; 3 noches seguidas así, un mail. Si aparece después de una sospecha, se cierra.
 */
export async function controlarNpEliminadas(usuario: string, o: { inicio: number; hastaMs?: number; sb?: SB; dep?: DependenciasControl } = { inicio: Date.now() }): Promise<ResultadoControl> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_CONTROL
  const avisarError = dep.avisarError ?? avisarErrorZomatik
  const hasta = o.hastaMs ?? 55_000
  const quedan = () => hasta - (Date.now() - o.inicio)
  const res: ResultadoControl = { controladas: 0, ilegibles: 0, sospechosas: 0, anuladas: 0, revisar: 0, avisos: 0 }
  const { data: llave, error: el } = await sb.from("integraciones").select("clave").eq("clave", CLAVE_CONTROL_ELIMINADAS).maybeSingle()
  if (el) throw el
  if (!llave) return { ...res, apagado: true }
  if (quedan() < MARGEN_LECTURA_MS + 5_000) return { ...res, sinTiempo: true }
  const hoy = hoyAR()
  const desde = new Date(Date.parse(`${hoy}T12:00:00Z`) - DIAS_CONTROL_ELIMINADAS * 86_400_000).toISOString().slice(0, 10)
  const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("estado", "ok").not("numero", "is", null).gte("fecha", desde).order("fecha", { ascending: false }).limit(500)
  if (error) throw error
  // Primero las que usa un pedido abierto (también de días pasados sin despachar), después la ventana por fecha. El orden
  // es el de lectura: si no alcanza el tiempo (o la ventana pasa el tope de 500), las primeras son las que importan
  const conUso = await npsConUsoAbierto(sb, new Date(Date.parse(`${desde}T03:00:00Z`)).toISOString())
  const vistas = new Set(conUso.map((x) => x.id))
  const nps = [...conUso, ...((data as unknown as FilaNpDB[]) || []).filter((x) => !vistas.has(x.id))]
    .filter((x) => x.numero && esSerieRebucret(x.numero) && (!x.sucursal || x.sucursal === SUCURSAL_REBUCRET))
  res.controladas = nps.length
  // Las filas por NP de Zomatik (por su código; sin código, por el número)
  const grupos = new Map<string, FilaNpDB[]>()
  for (const x of nps) {
    const k = x.zomatik_codigo ? `c${x.zomatik_codigo}` : `n${x.numero}`
    grupos.set(k, [...(grupos.get(k) || []), x])
  }
  const claveDe = (x: FilaNpDB) => (x.zomatik_codigo ? `c${x.zomatik_codigo}` : `n${x.numero}`)

  if (nps.length) {
    // Lectura en Zomatik con el turno del robot (no se cruza con una NP que se está generando en otra sucursal)
    const quien = `control·${usuario}·${o.inicio.toString(36)}`
    const { data: turno, error: et } = await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
    if (et) throw et
    let lecturas = new Map<string, LecturaNp>()
    if (turno !== true) res.ocupado = true
    else {
      try {
        let ultima = Date.now()
        const latir = async () => {
          if (Date.now() - ultima < 10_000) return
          ultima = Date.now()
          await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
        }
        const nav = await dep.navegador()
        // Una lectura por NP de Zomatik (03/12): las hermanas de una NP con varios hormigones toman la de la primera
        const leidas = await (dep.buscar ?? buscarNpEnZomatik)(nav, [...grupos.values()].map((g) => ({ id: g[0].id, numero: g[0].numero!, codigo: g[0].zomatik_codigo })), { latir, seguir: () => quedan() > MARGEN_LECTURA_MS })
        for (const g of grupos.values()) {
          const l = leidas.get(g[0].id)
          if (l) for (const x of g) lecturas.set(x.id, l)
        }
      } catch (e) {
        // Sin sesión o sin red: no se concluye nada
        console.error("[zomatik-np] control de eliminadas:", errorInterno(e) ?? mensajeZomatik(e))
      } finally {
        await sb.rpc("zomatik_robot_soltar", { p_quien: quien })
      }
    }

    // Freno: muchas que faltan a la vez parece una falla de lectura, no NP borradas a mano
    // (cuenta NP distintas, no filas: las hermanas son una sola NP)
    const faltan = nps.filter((x) => lecturas.get(x.id)?.estado === "no_esta")
    const faltanNp = [...new Map(faltan.map((x) => [claveDe(x), x])).values()]
    if (faltanNp.length > MAX_NO_ESTA) {
      res.freno = true
      for (const x of faltan) lecturas.set(x.id, { estado: "ilegible", motivo: "posible falla de lectura" })
      const r = await avisarError(sb, "Control de NP eliminadas: posible falla de lectura", [
        `Esta noche ${faltanNp.length} NP no aparecieron en el listado de pedidos de Zomatik: ${faltanNp.map((x) => x.numero).join(", ")}.`,
        `Con más de ${MAX_NO_ESTA} a la vez no se marca ninguna: puede ser una falla de lectura. Fijate en Zomatik si de verdad las eliminaron.`,
      ])
      if (!r.enviado) console.error("[zomatik-np] aviso del freno:", r.motivo)
    }

    const marcas = await marcasControl(sb)
    const ahora = Date.now()
    const log = (np: FilaNpDB, d: Record<string, unknown>) => logControl(sb, usuario, np, d)
    for (const np of nps) {
      const l = lecturas.get(np.id)
      const ultima = marcas.find((m) => m.NpId === np.id)
      const sospechosa = ultima?.Lectura === "sospecha"
      try {
        if (!l || l.estado === "ilegible") {
          res.ilegibles++
          continue
        }
        if (quedan() < MARGEN_ESCRITURA_MS) continue // sin tiempo: lo que falte, en la próxima pasada
        if (l.estado === "esta") {
          if (sospechosa) await log(np, { "Qué pasó": `${np.numero} volvió a aparecer en Zomatik: no estaba eliminada`, Lectura: "aparece" })
          continue
        }
        // No está: la primera vez queda sospechosa; en otra pasada, eliminada
        if (!sospechosa) {
          await log(np, { "Qué pasó": `${np.numero} no aparece en el listado de Zomatik: se vuelve a mirar en la próxima pasada`, Lectura: "sospecha" })
          res.sospechosas++
          continue
        }
        if (ahora - Date.parse(ultima!.creada) < ENTRE_LECTURAS_MS) continue // misma pasada (o una repetida): se espera la próxima
        const r = await npEliminada(sb, np, { usuario, hoy, log })
        if (r === "anulada") res.anuladas++
        if (r === "revisar") res.revisar++
      } catch (e) {
        console.error("[zomatik-np] control de eliminadas", np.numero, (e as Error)?.message)
      }
    }
    // Noches seguidas sin poder leer nada (no cuenta si el robot estaba ocupado)
    if (!res.ocupado) {
      try {
        await registrarNoche(sb, hoy, !nps.some((x) => ["esta", "no_esta"].includes(lecturas.get(x.id)?.estado || "")), avisarError)
      } catch (e) {
        console.error("[zomatik-np] noches ilegibles", (e as Error)?.message)
      }
    }
  }
  // El mail de las que quedaron "revisar" (también el que no salió en una pasada anterior)
  res.avisos = await avisosEliminadas(sb, { usuario, avisarError, quedan })
  return res
}

/** Una NP confirmada como eliminada en Zomatik: "revisar" si la usa un pedido activo; si no, "anulada". */
async function npEliminada(sb: SB, np: FilaNpDB, o: { usuario: string; hoy: string; log: (np: FilaNpDB, d: Record<string, unknown>) => Promise<void> }): Promise<"anulada" | "revisar" | "cambió"> {
  const { usos, activos } = await usoActivoDe(sb, np.id)
  if (activos.length) {
    // El mail lo manda `avisosEliminadas` (y lo reintenta si no sale)
    if (!(await guardarSi(sb, np.id, "ok", { estado: "revisar", mensaje: MSJ_ELIMINADA_REVISAR, proximo_intento: null }))) return "cambió"
    await o.log(np, { "Qué pasó": `${np.numero} fue eliminada en Zomatik y la usa un pedido activo: para revisar`, Lectura: "revisar" })
    return "revisar"
  }
  // Primero los usos (inactivos, con lo remitido de verdad contra ella: suele ser 0) y después la NP. Si se corta en el
  // medio, la NP sigue "ok" con la sospecha y la próxima pasada la vuelve a confirmar y termina.
  await desvincularDeAnulada(sb, np, usos, "NP eliminada en Zomatik")
  if (!(await guardarSi(sb, np.id, "ok", { estado: "anulada", mensaje: msjEliminadaAnulada(o.hoy), proximo_intento: null }))) return "cambió"
  await o.log(np, { "Qué pasó": `${np.numero} fue eliminada en Zomatik: se anuló`, Lectura: "anulada" })
  return "anulada"
}

/**
 * Mail a Bautista de cada NP que el control dejó "revisar", uno solo por NP: lo que ya salió se ve en Actividad
 * (`Lectura: "aviso"`, `Avisado: "sí"`). Si no salió, se reintenta en la próxima pasada.
 */
async function avisosEliminadas(sb: SB, o: { usuario: string; avisarError: AvisarFn; quedan: () => number }): Promise<number> {
  const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("estado", "revisar").eq("mensaje", MSJ_ELIMINADA_REVISAR).limit(50)
  if (error) throw error
  const nps = (data as unknown as FilaNpDB[]) || []
  if (!nps.length) return 0
  const marcas = await marcasControl(sb)
  let enviados = 0
  for (const np of nps) {
    if (marcas.some((m) => m.NpId === np.id && m.Lectura === "aviso" && m.Avisado === "sí")) continue
    if (o.quedan() < MARGEN_ESCRITURA_MS) break
    try {
      const { activos } = await usoActivoDe(sb, np.id)
      const r = await o.avisarError(sb, `NP eliminada en Zomatik: ${np.numero}`, [
        `La ${np.numero} no aparece más en el listado de pedidos de Zomatik (dos controles en noches distintas).`,
        activos.length ? `La usa ${activos.length === 1 ? "un pedido activo" : `${activos.length} pedidos activos`}: ${activos.map((p) => `Pedido ${p.id.slice(0, 8)}`).join(", ")}.` : "",
        "No se anuló ni se genera otra sola: puede que la hayan rehecho a mano. Revisala en Programación (Revisar NP) antes de generar otra.",
        `Marca en observaciones: ${np.marca}`,
      ].filter(Boolean))
      if (!r.enviado) console.error("[zomatik-np] aviso de NP eliminada:", r.motivo)
      await logControl(sb, o.usuario, np, { "Qué pasó": r.enviado ? `Aviso a Bautista: ${np.numero} eliminada en Zomatik` : `No salió el aviso de ${np.numero} eliminada en Zomatik: se reintenta en la próxima pasada`, Lectura: "aviso", Avisado: r.enviado ? "sí" : "no" })
      if (r.enviado) enviados++
    } catch (e) {
      console.error("[zomatik-np] aviso de NP eliminada", np.numero, (e as Error)?.message)
    }
  }
  return enviados
}

/** Lleva la cuenta de noches seguidas con todo ilegible; a la 3.ª, un mail (uno solo hasta que vuelva a leer bien). */
async function registrarNoche(sb: SB, hoy: string, todoIlegible: boolean, avisar: AvisarFn): Promise<void> {
  if (!todoIlegible) {
    await sb.from("integraciones").delete().eq("clave", CLAVE_CONTROL_ILEGIBLE)
    return
  }
  const { data } = await sb.from("integraciones").select("valor").eq("clave", CLAVE_CONTROL_ILEGIBLE).maybeSingle()
  let antes: { noches?: unknown; avisado?: unknown } = {}
  try {
    antes = JSON.parse((data as { valor?: string } | null)?.valor || "{}")
  } catch {
    // mal escrita: se empieza de cero
  }
  const noches = [...new Set([...(Array.isArray(antes.noches) ? antes.noches.map(String) : []), hoy])].sort().slice(-10)
  let avisado = antes.avisado === true
  if (!avisado && noches.length >= NOCHES_ILEGIBLE_AVISO) {
    const r = await avisar(sb, "Control de NP eliminadas: no puede leer Zomatik", [
      `Hace ${noches.length} noches seguidas que el control no puede leer el listado de pedidos de Zomatik (${noches.map(ddmm).join(", ")}).`,
      "Mientras siga así no detecta las NP eliminadas a mano. Este aviso llega una sola vez hasta que vuelva a leer bien.",
    ])
    if (!r.enviado) console.error("[zomatik-np] aviso de noches ilegibles:", r.motivo)
    avisado = r.enviado
  }
  await sb.from("integraciones").upsert({ clave: CLAVE_CONTROL_ILEGIBLE, valor: JSON.stringify({ noches, avisado }), actualizado: new Date().toISOString(), conectado_por: "sistema" } as never, { onConflict: "clave" })
}

// ---------------------------------------------------------------------------
// Estado para las pantallas
// ---------------------------------------------------------------------------

export type EstadoPedidoNp = {
  activo: boolean
  /** La llave de la edición de la NP de la planta del pedido (spec 2026-11-18). */
  editar: boolean
  /** La llave de la fibra de la planta (spec 2026-11-25): con ella, el despacho avisa si la NP no tiene la fibra. */
  fibra?: boolean
  /** La llave del bombeo de la planta (spec 2026-12-02): con ella, Programación avisa si la NP no tiene el bombeo. */
  bombeo?: boolean
  modo: ModoNp
  /** El pedido entra en la NP automática (cargado después de prender la llave). */
  entra: boolean
  /**
   * Las NP que usa el pedido (con los m³ que reserva de cada una, lo libre de la NP y si es traída de Zomatik). Con la
   * llave de la edición: si se puede editar cuando el pedido cambia y su última edición (spec 2026-11-18).
   */
  nps: (FilaNpDB & {
    m3_uso: number; libre: number; traida: boolean; editable?: boolean; edicion?: EdicionNpEstado | null; fibra_kg?: number | null; bombeo_m3?: number | null; bomba_unidades?: number | null; bomba_pluma_unidades?: number | null
    /** Agregar el bombeo a la NP que salió sin él (2026-12-15-np-agregar-bombeo, 7.1; null = no se agrega). Sin montos. */
    bombeo_agregar?: EstadoAgregar | null
    /** Con `falta_articulo`: el código del artículo que falta en la copia. */
    bombeo_agregar_articulo?: number | null
  })[]
  /** El pedido está cancelado o completo: sus NP con saldo van a "NP con saldo". */
  cerrado: boolean
  excepcion: { autorizado_por: string; motivo_tipo: string; motivo: string | null } | null
  control: { bloquea: boolean; aviso: string | null }
  /** NP nueva o de un proyecto (null = todavía no se eligió). */
  eleccion: EleccionDB | null
}

/** La última edición de una NP de un pedido, para el chip y el menú (sin montos). */
export type EdicionNpEstado = {
  id: string; estado: string; tipo: string | null; paso: string | null; mensaje: string | null; con_factura: boolean | null
  m3_np: number | null; m3_objetivo: number | null; m3_uso_objetivo: number | null
}

export async function estadoPedidos(ids: string[], sb: SB = sbServicio()): Promise<{ porPedido: Record<string, EstadoPedidoNp>; plantas: Record<string, { activo: boolean; modo: ModoNp; aviso_hasta: string | null; editar: boolean; bombeo?: boolean; bombeo_pluma?: boolean }> }> {
  const plantas = await plantasNp(sb)
  // `bombeo` solo con la llave del bombeo (así, sin ella, la respuesta es la de siempre); `bombeo_pluma`, además con el
  // artículo de la pluma (sin la migración de la pluma, la pluma no va a la NP)
  const resumen = Object.fromEntries(Object.values(plantas).map((p) => [p.id, { activo: !!p.zomatik_np_activo, modo: modoDe(p), aviso_hasta: p.aviso_hasta ?? null, editar: !!llaveEdicion(p), ...(bombeoDe(p) ? { bombeo: true, ...(bombeoDe(p)!.plumaArticulo ? { bombeo_pluma: true } : {}) } : {}) }]))
  if (!ids.length || !Object.values(plantas).some((p) => p.zomatik_np_activo)) {
    return { porPedido: {}, plantas: resumen }
  }
  const [{ data: peds }, usos, { data: exc }, elecciones] = await Promise.all([
    sb.from("scheduled_dispatches").select("id, plant_id, created_at, status").in("id", ids),
    usosDe(sb, "scheduled_dispatch_id", ids),
    sb.from("zomatik_np_excepciones").select("scheduled_dispatch_id, autorizado_por, motivo_tipo, motivo").in("scheduled_dispatch_id", ids).eq("fecha", hoyAR()),
    eleccionesDe(sb, ids),
  ])
  const activos = usos.filter((u) => u.activo)
  const nps = await npsPorId(sb, [...new Set(activos.map((u) => u.np_id))])
  // La edición de la NP (spec 2026-11-18). La última edición se muestra aunque la llave esté apagada (una trabada la
  // resuelve un gerencial desde el menú); `editable`, solo con la llave (sin ninguna planta con la llave, solo se leen
  // las ediciones). Sin la migración o si falla, la pantalla sigue sin esos datos (nunca un 500)
  const algunaLlave = Object.values(plantas).some((p) => !!llaveEdicion(p))
  const [saldos, ctxEd] = await Promise.all([
    saldosDe(sb, nps.filter((x) => x.estado === "ok")),
    contextoEdicion(sb, nps.map((x) => x.id), { soloEdiciones: !algunaLlave }).catch((e) => {
      console.error("[zomatik-np] estado de la edición", (e as Error)?.message)
      return { ajustes: null, activos: new Map<string, Set<string>>() }
    }),
  ])
  // La fibra de cada NP (spec 2026-11-25): aparte, así sin la migración la pantalla sigue igual (sin el dato)
  const fibraKg = new Map<string, number | null>()
  if (nps.length && Object.values(plantas).some((p) => !!fibraDe(p))) {
    const { data: fk, error: efk } = await sb.from("zomatik_np").select("id, fibra_kg").in("id", nps.map((x) => x.id))
    if (!efk) for (const x of (fk as { id: string; fibra_kg: number | string | null }[]) || []) fibraKg.set(x.id, Number(x.fibra_kg) > 0 ? Number(x.fibra_kg) : null)
  }
  // El bombeo de cada NP (spec 2026-12-02): igual, aparte y solo con alguna planta con la llave del bombeo
  const bombeoNp = new Map<string, { bombeo_m3: number | null; bomba_unidades: number | null; bomba_pluma_unidades?: number | null }>()
  if (nps.length && Object.values(plantas).some((p) => !!bombeoDe(p))) {
    try {
      const pos = (v: unknown) => (Number(v) > 0 ? Number(v) : null)
      for (const x of await leerBombeoNps(sb, "id", nps.map((n) => n.id))) bombeoNp.set(x.id, { bombeo_m3: pos(x.bombeo_m3), bomba_unidades: pos(x.bomba_unidades), ...(x.bomba_pluma_unidades !== undefined ? { bomba_pluma_unidades: pos(x.bomba_pluma_unidades) } : {}) })
    } catch {
      // sin el dato: la pantalla sigue como siempre
    }
  }
  const num = (n: number | null) => (n === null || n === undefined ? null : Number(n))
  const ultimaEdicion = (npId: string, pedidoId: string): EdicionNpEstado | null => {
    const a = (ctxEd.ajustes || []).filter((x) => x.np_id === npId && x.scheduled_dispatch_id === pedidoId && esEdicion(x) && x.estado !== "anulado").sort((x, y) => y.created_at.localeCompare(x.created_at))[0]
    return a ? { id: a.id, estado: a.estado, tipo: a.tipo, paso: a.paso, mensaje: a.mensaje, con_factura: a.con_factura, m3_np: num(a.m3_np), m3_objetivo: num(a.m3_objetivo), m3_uso_objetivo: num(a.m3_uso_objetivo) } : null
  }
  // Agregar el bombeo (2026-12-15): el bombeo de cada pedido, solo con alguna planta con la edición y el bombeo (sin las
  // columnas del bombeo, nada)
  const bombeoPed = new Map<string, PedidoBombeo>()
  if (Object.values(plantas).some((p) => !!llaveEdicion(p) && !!bombeoDe(p))) {
    const { data: pb, error: epb } = await sb.from("scheduled_dispatches").select("id, metodo_descarga, bomba_la_pone, bomba_tipo").in("id", ids)
    if (!epb) for (const x of (pb as (PedidoBombeo & { id: string })[]) || []) bombeoPed.set(x.id, x)
  }
  const porPedido: Record<string, EstadoPedidoNp> = {}
  /** Las consultas del bombeo para agregar, en paralelo (cada una completa su NP en `porPedido`). */
  const agregar: Promise<void>[] = []
  for (const p of (peds as { id: string; plant_id: string; created_at: string; status: string }[]) || []) {
    const planta = plantas[p.plant_id]
    const modo = modoDe(planta)
    const suyas = activos
      .filter((u) => u.scheduled_dispatch_id === p.id)
      .map((u) => {
        const x = nps.find((n) => n.id === u.np_id)
        if (!x) return null
        const base = { ...x, m3_uso: Number(u.m3), libre: Math.max(0, saldos.get(x.id)?.libre ?? 0), traida: esNpTraida(x.marca), fibra_kg: fibraKg.get(x.id) ?? null, ...(bombeoNp.get(x.id) || {}) }
        if (ctxEd.ajustes === null) return base
        return { ...base, editable: !!llaveEdicion(planta) && editableDe(planta, x, p.id, ctxEd).editable, edicion: ultimaEdicion(x.id, p.id) }
      })
      .filter(Boolean) as EstadoPedidoNp["nps"]
    // Agregar el bombeo a la NP propia que salió sin él (2026-12-15, 7.1): solo la única NP vigente del pedido, nueva y del
    // sistema, sin el bombeo del sistema. Si algo falla, sin el dato (el aviso de siempre)
    const vigentesP = suyas.filter((x) => VIGENTES.includes(x.estado))
    const cand = vigentesP.length === 1 ? vigentesP[0] : null
    // (si la NP ya tiene los dos renglones del sistema, no hay nada para agregar: no se consulta nada más)
    const bn = cand ? bombeoNp.get(cand.id) : undefined
    const tipoPed = bombeoPed.get(p.id)?.bomba_tipo
    const completo = !!bn && Number(bn.bombeo_m3) > 0 && (tipoPed === "pluma" ? Number(bn.bomba_pluma_unidades) > 0 : Number(bn.bomba_unidades) > 0)
    if (cand && !completo && llaveEdicion(planta) && bombeoDe(planta) && p.status !== "cancelled" && p.status !== "completed" && llevaBombeo(bombeoPed.get(p.id)) && cand.scheduled_dispatch_id === p.id && cand.tipo === "nueva" && cand.estado === "ok" && !cand.traida) {
      agregar.push((async () => {
        try {
          const ag = await agregableDe(sb, cand.id, p.id, { planta, ...(ctxEd.ajustes !== null ? { ctx: ctxEd } : {}) })
          const abierta = (ctxEd.ajustes || []).some((a) => a.np_id === cand.id && a.scheduled_dispatch_id === p.id && esEdicion(a) && ["pendiente", "generando"].includes(a.estado))
          cand.bombeo_agregar = ag.estado === "listo" ? (abierta ? "en_curso" : "listo") : ag.estado === "no" ? null : ag.estado
          if (ag.estado === "falta_articulo") cand.bombeo_agregar_articulo = ag.codigo || null
        } catch (e) {
          console.error("[zomatik-np] estado del bombeo para agregar", p.id, (e as Error)?.message)
        }
      })())
    }
    const entra = pedidoConNp(planta, p.created_at) || suyas.length > 0
    const e = ((exc as { scheduled_dispatch_id: string; autorizado_por: string; motivo_tipo: string; motivo: string | null }[]) || []).find((x) => x.scheduled_dispatch_id === p.id) || null
    porPedido[p.id] = {
      activo: !!planta?.zomatik_np_activo,
      editar: !!llaveEdicion(planta),
      fibra: !!fibraDe(planta),
      ...(bombeoDe(planta) ? { bombeo: true } : {}),
      modo,
      entra,
      nps: suyas,
      cerrado: p.status === "cancelled" || p.status === "completed",
      excepcion: e ? { autorizado_por: e.autorizado_por, motivo_tipo: e.motivo_tipo, motivo: e.motivo } : null,
      control: controlDespacho({ modo, entra, nps: suyas.filter((x) => VIGENTES.includes(x.estado)), excepcion: !!e }),
      eleccion: elecciones[p.id] || null,
    }
  }
  await Promise.all(agregar)
  return { porPedido, plantas: resumen }
}

/** Revisión de un gerencial de una NP en "revisar": generar otra (la errónea ya se vació a mano) o dejar esta como buena. */
export async function revisarNp(npId: string, decision: "otra" | "buena", usuario: string, sb: SB = sbServicio(), usuarioId: string | null = null): Promise<{ ok: boolean; error?: string }> {
  const { data } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("id", npId).maybeSingle()
  const np = data as unknown as FilaNpDB | null
  if (!np) return { ok: false, error: "La NP no existe" }
  if (np.estado !== "revisar") return { ok: false, error: "La NP ya no está para revisar. Actualizá la pantalla." }
  if (decision === "buena") {
    if (!np.numero || !np.zomatik_codigo || np.sucursal !== "18" || !esSerieRebucret(np.numero)) return { ok: false, error: "Esta NP no es de REBUCRET: no se puede dejar como buena." }
    if (!(await guardarSi(sb, np.id, "revisar", { estado: "ok", mensaje: `Revisada por ${usuario}`, ok_at: new Date().toISOString() }))) return { ok: false, error: "La NP cambió. Actualizá la pantalla." }
  } else if (!np.scheduled_dispatch_id && esNpSinProgramar(np.marca)) {
    // NP sin programar (08/12, D15): anular y generar otra con lo libre van juntos en la base; después se sueltan sus usos
    const r = await rehacerSinProgramar(sb, np, usuario)
    if (!r.ok) return { ok: false, error: r.error }
    await desvincularDeAnulada(sb, np, (await usosDe(sb, "np_id", [np.id])).filter((u) => u.activo), "NP anulada (revisada: se genera otra)")
  } else {
    if (!(await guardarSi(sb, np.id, "revisar", { estado: "anulada", mensaje: `${np.mensaje || ""} · Revisada por ${usuario}: se genera otra`.replace(/^ · /, "") }))) return { ok: false, error: "La NP cambió. Actualizá la pantalla." }
    // Su uso queda siempre inactivo, con lo que se remitió de verdad contra ella (sin número, 0): no se lleva lo
    // despachado del pedido que va a ir en la NP nueva
    await desvincularDeAnulada(sb, np, (await usosDe(sb, "np_id", [np.id])).filter((u) => u.activo), "NP anulada (revisada: se genera otra)")
    if (np.scheduled_dispatch_id) await sincronizarPedido(np.scheduled_dispatch_id, usuario, null, sb, { usuarioId })
  }
  await actividadNp(sb, { usuario, pedidoId: np.scheduled_dispatch_id, plantId: np.plant_id, referencia: refNp(np), detalle: { "Qué pasó": decision === "buena" ? `NP revisada: queda ${np.numero}` : "NP revisada: se genera otra", NP: np.numero, Antes: np.mensaje } })
  return { ok: true }
}
