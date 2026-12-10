/**
 * NP sin programar (08/12/2026, docs/specs/2026-12-08-np-sin-programar.md). Funciones PURAS (sin base ni red): validar
 * lo que manda el diálogo, la precarga del pedido al usarla, los días que lleva sin programarse, cuándo se conserva el
 * saldo al terminar un pedido (D11) y los textos.
 *
 * La NP vive en `zomatik_np` como cualquier otra (sin pedido, marca «Sistema Rebucret - NP sin programar …», np.ts);
 * los datos del pedido, en `zomatik_np_sin_programar` (solo el servidor). El precio nunca está en estos tipos públicos.
 * Sin aviso a los 7 días (decisión del dueño del 08/12).
 */
import { errorFibraKgM3, fibraKgM3 } from "@/lib/fibra"
import { BOMBA_MAX_UNIDADES, BOMBA_MAX_UNIDADES_NP, MSJ_FALTA_TIPO_BOMBA, errorBombaM3, errorBombaUnidades, numeroBomba, textoNum, type TipoBomba } from "@/lib/bombeo"

const UUID = /^[0-9a-f-]{36}$/i
const TOL = 0.001
const DIA_MS = 86_400_000

/** Tope de m³ de una NP sin programar (un pedido grande de varios días, no más). */
export const MAX_M3_SIN_PROGRAMAR = 200
/** Largo máximo de las observaciones (como el CHECK de la tabla). */
export const MAX_OBS_SIN_PROGRAMAR = 500
/**
 * Al terminar un pedido que usó una NP sin programar, su saldo se conserva (D11, decisión del dueño del 08/12) salvo que
 * lo que quede libre sea menos que esto: entonces se ajusta y se cierra como cualquier NP (decisión 16).
 */
export const MIN_SALDO_CONSERVA = 1

/** Los datos del pedido que se guardan con la NP (sin precio: el precio solo vive en el servidor). */
export type DatosSinProgramar = {
  plant_id: string
  client_id: string
  construction_site_id: string | null
  formula_id: string
  m3: number
  remito_tipo: "R" | "X"
  tipo: "nueva" | "proyecto"
  proyecto_codigo: number | null
  fiber_kg_per_m3: number | null
  metodo_descarga: "bomba" | "directo" | null
  bomba_la_pone: "rebucret" | "cliente" | null
  bomba_empresa_id: string | null
  /**
   * Bombeo en la NP (spec 2026-12-09, 7.1), solo con bomba + «Rebucret la contrata»: tipo, bombas a cobrar (tope 10) y
   * m³ bombeados (con el número aunque sean todos los de la NP). Null sin eso o sin la migración de esas columnas.
   */
  bomba_tipo: TipoBomba | null
  bomba_unidades: number | null
  bomba_m3: number | null
  observations: string | null
  /** aaaa-mm-dd: la fecha de entrega que va a Zomatik (tentativa). Null = hoy. */
  fecha_tentativa: string | null
}

/** Lo que ve el navegador de una NP sin programar (sin precio). */
export type DatosSinProgramarPublico = DatosSinProgramar & { created_by: string; created_at: string; descarte_motivo: string | null }

const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "")
const uuidO = (v: unknown): string | null | "mal" => {
  const t = texto(v)
  if (!t) return null
  return UUID.test(t) ? t : "mal"
}

/**
 * Valida lo que manda el diálogo. `formulaPlanta`: la planta de la fórmula (la lee el servidor; null = no está). `hoy` en
 * aaaa-mm-dd (Argentina). `conBombeo`: la base tiene las columnas del bombeo de la NP sin programar (sin ellas, el
 * bombeo va en null y no se pide nada). Devuelve los datos normalizados o el error (en castellano).
 */
export function validarSinProgramar(input: unknown, o: { hoy: string; formulaPlanta: string | null | undefined; conBombeo?: boolean }): { ok: true; datos: DatosSinProgramar } | { ok: false; error: string } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  const mal = (error: string) => ({ ok: false as const, error })
  const plant = uuidO(b.plant_id)
  const client = uuidO(b.client_id)
  const formula = uuidO(b.formula_id)
  const site = uuidO(b.construction_site_id)
  const empresa = uuidO(b.bomba_empresa_id)
  if (!plant || plant === "mal") return mal("Elegí la planta.")
  if (!client || client === "mal") return mal("Elegí el cliente.")
  if (!formula || formula === "mal") return mal("Elegí el hormigón.")
  if (site === "mal" || empresa === "mal") return mal("Faltan datos")
  if (o.formulaPlanta !== plant) return mal("Ese hormigón no es de la planta elegida.")
  const m3 = typeof b.m3 === "number" ? b.m3 : Number(String(b.m3 ?? "").trim().replace(",", "."))
  if (!Number.isFinite(m3) || m3 <= TOL) return mal("Poné los m³ (más de 0).")
  if (m3 > MAX_M3_SIN_PROGRAMAR) return mal(`Como mucho ${MAX_M3_SIN_PROGRAMAR} m³ en una NP sin programar.`)
  const remito = b.remito_tipo === "R" || b.remito_tipo === "X" ? b.remito_tipo : null
  if (!remito) return mal("Elegí el remito: R o X.")
  const tipo = b.tipo === "proyecto" ? "proyecto" : b.tipo === "nueva" || b.tipo === undefined || b.tipo === null ? "nueva" : null
  if (!tipo) return mal("Faltan datos")
  const proy = tipo === "proyecto" ? Number(b.proyecto_codigo) : null
  if (tipo === "proyecto" && !(Number.isInteger(proy) && Number(proy) > 0)) return mal("Elegí el proyecto.")
  const errFibra = errorFibraKgM3(b.fiber_kg_per_m3)
  if (errFibra) return mal(errFibra)
  const fibra = fibraKgM3(b.fiber_kg_per_m3)
  const descarga = b.metodo_descarga === "bomba" || b.metodo_descarga === "directo" ? b.metodo_descarga : null
  if (b.metodo_descarga && !descarga) return mal("Faltan datos")
  const laPone = descarga === "bomba" && (b.bomba_la_pone === "rebucret" || b.bomba_la_pone === "cliente") ? b.bomba_la_pone : null
  // Bombeo en la NP (spec 2026-12-09, 7.1): con bomba + «Rebucret la contrata», el tipo es obligatorio; las bombas, de 0
  // a 10 (vacío = 1); los m³ bombeados, de más de 0 a los m³ de la NP (vacío = los m³ de la NP)
  let bomba: { bomba_tipo: TipoBomba | null; bomba_unidades: number | null; bomba_m3: number | null } = { bomba_tipo: null, bomba_unidades: null, bomba_m3: null }
  if (o.conBombeo && descarga === "bomba" && laPone === "rebucret") {
    const t = b.bomba_tipo === "arrastre" || b.bomba_tipo === "pluma" ? b.bomba_tipo : null
    if (!t) return mal(MSJ_FALTA_TIPO_BOMBA)
    const vacio = (v: unknown) => v === null || v === undefined || String(v).trim() === ""
    const errU = vacio(b.bomba_unidades) ? null : errorBombaUnidades(b.bomba_unidades, BOMBA_MAX_UNIDADES_NP)
    if (errU) return mal(errU)
    const errM = vacio(b.bomba_m3) ? null : errorBombaM3(b.bomba_m3, m3, "de la NP")
    if (errM) return mal(errM)
    bomba = {
      bomba_tipo: t,
      bomba_unidades: vacio(b.bomba_unidades) ? 1 : Math.round(numeroBomba(b.bomba_unidades)! * 100) / 100,
      bomba_m3: vacio(b.bomba_m3) ? Math.round(m3 * 1000) / 1000 : Math.round(numeroBomba(b.bomba_m3)! * 1000) / 1000,
    }
  }
  const obs = texto(b.observations)
  if (obs.length > MAX_OBS_SIN_PROGRAMAR) return mal(`Las observaciones son muy largas (como mucho ${MAX_OBS_SIN_PROGRAMAR} letras).`)
  const fecha = texto(b.fecha_tentativa)
  if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return mal("La fecha de entrega no se entiende.")
  if (fecha && fecha < o.hoy) return mal("La fecha de entrega no puede ser de un día que ya pasó.")
  return {
    ok: true,
    datos: {
      plant_id: plant, client_id: client, construction_site_id: site, formula_id: formula, m3: Math.round(m3 * 1000) / 1000, remito_tipo: remito, tipo,
      proyecto_codigo: tipo === "proyecto" ? Number(proy) : null, fiber_kg_per_m3: fibra > 0 ? fibra : null, metodo_descarga: descarga, bomba_la_pone: laPone,
      bomba_empresa_id: laPone === "rebucret" ? empresa : null, ...bomba, observations: obs || null, fecha_tentativa: fecha || null,
    },
  }
}

/** La fecha de entrega que va a Zomatik: la tentativa si no pasó; si no, hoy (D5). */
export function fechaParaZomatik(tentativa: string | null | undefined, hoy: string): string {
  return tentativa && tentativa >= hoy ? tentativa : hoy
}

/**
 * Los campos del formulario del pedido que precarga una NP sin programar (los mismos nombres que el formulario). Los
 * números del bombeo, con punto (los inputs son `type="number"`).
 */
export type FormPrecargaNp = {
  plant_id: string; client_id: string; construction_site_id: string; formula_id: string; quantity_m3: string; remito_tipo: "" | "R" | "X"
  fiber_kg_per_m3: string; metodo_descarga: "" | "bomba" | "directo"; bomba_la_pone: "" | "rebucret" | "cliente"; bomba_empresa_id: string
  bomba_tipo: "" | TipoBomba; bomba_unidades: string; bomba_m3: string; observations: string
}
export type CampoPrecargaNp = keyof FormPrecargaNp

const NOMBRES: Record<CampoPrecargaNp, string> = {
  plant_id: "planta", client_id: "cliente", construction_site_id: "obra", formula_id: "hormigón", quantity_m3: "m³", remito_tipo: "R/X",
  fiber_kg_per_m3: "fibra", metodo_descarga: "descarga", bomba_la_pone: "bomba", bomba_empresa_id: "empresa de bomba",
  bomba_tipo: "tipo de bomba", bomba_unidades: "bombas", bomba_m3: "m³ bombeados", observations: "observaciones",
}
/** Los campos del bombeo en la NP: solo si la bomba queda «Rebucret la contrata». */
const DE_BOMBEO: CampoPrecargaNp[] = ["bomba_tipo", "bomba_unidades", "bomba_m3"]
/** Al usarla desde el aviso, la caja o «Traer NP»: el pedido ya eligió planta, cliente, hormigón y m³ (no se tocan). */
const SOLO_PROGRAMAR: CampoPrecargaNp[] = ["plant_id", "client_id", "formula_id", "quantity_m3"]

const m3Form = (n: number) => String(Math.round(Number(n) * 1000) / 1000)

/**
 * La precarga del pedido con los datos de una NP sin programar (D9). `desde: "programar"` (el botón de la lista): todos
 * los campos, con m³ = lo libre. `desde: "usar"` (aviso, caja, traer): solo obra, R/X, fibra, descarga, bomba y
 * observaciones, y solo los que están vacíos y nadie tocó (`tocados`). Devuelve los cambios y los nombres de los campos.
 * El bombeo (spec 2026-12-09, D10), si la NP lo tiene: el tipo de la NP; las bombas de la NP si el pedido la toma toda
 * (si toma una parte, 1, o 0 si la NP no tiene), nunca más de 3 (el tope de un pedido); m³ bombeados: si la NP va toda
 * bombeada, los m³ del pedido («todos»: lo libre al programar, los del formulario al usarla); si no, mín(los de la NP,
 * m³ del pedido).
 */
export function precargaDeNp(o: {
  datos: DatosSinProgramar
  libre: number
  actual: Partial<FormPrecargaNp>
  tocados?: Partial<Record<string, boolean>> | null
  desde: "programar" | "usar"
}): { cambios: Partial<FormPrecargaNp>; campos: string[] } {
  const d = o.datos
  const valores: FormPrecargaNp = {
    plant_id: d.plant_id, client_id: d.client_id, construction_site_id: d.construction_site_id || "", formula_id: d.formula_id,
    quantity_m3: m3Form(Math.max(0, Number(o.libre) || 0)), remito_tipo: d.remito_tipo,
    // Con punto: el campo del pedido es type="number" y con coma ("0,8") el navegador lo muestra vacío (auditoría 10/12)
    fiber_kg_per_m3: d.fiber_kg_per_m3 ? String(d.fiber_kg_per_m3) : "", metodo_descarga: d.metodo_descarga || "",
    bomba_la_pone: d.metodo_descarga === "bomba" ? d.bomba_la_pone || "" : "", bomba_empresa_id: d.metodo_descarga === "bomba" && d.bomba_la_pone === "rebucret" ? d.bomba_empresa_id || "" : "",
    ...bombeoPrecarga(d, Math.max(0, Number(o.libre) || 0), o.desde === "programar" ? null : o.actual.quantity_m3),
    observations: d.observations || "",
  }
  const cambios: Partial<FormPrecargaNp> = {}
  const campos: string[] = []
  for (const k of Object.keys(valores) as CampoPrecargaNp[]) {
    const v = valores[k]
    if (o.desde === "usar") {
      if (SOLO_PROGRAMAR.includes(k) || !v || o.tocados?.[k] || String(o.actual[k] ?? "").trim()) continue
      // Quién pone la bomba y la empresa: solo si la descarga es (o queda) con bomba
      const metodo = cambios.metodo_descarga ?? o.actual.metodo_descarga
      if ((k === "bomba_la_pone" || k === "bomba_empresa_id") && metodo !== "bomba") continue
      // El bombeo: solo si la bomba queda «Rebucret la contrata»
      if (DE_BOMBEO.includes(k) && (metodo !== "bomba" || (cambios.bomba_la_pone ?? o.actual.bomba_la_pone) !== "rebucret")) continue
    } else if (String(o.actual[k] ?? "") === v) {
      if (v) campos.push(NOMBRES[k])
      continue
    }
    ;(cambios as Record<string, string>)[k] = v
    if (v) campos.push(NOMBRES[k])
  }
  return { cambios, campos }
}

/** Tipo, bombas y m³ bombeados que precarga la NP (D10 de 2026-12-09). Vacíos si la NP no lleva bombeo. */
function bombeoPrecarga(d: DatosSinProgramar, libre: number, m3Form: string | null | undefined): Pick<FormPrecargaNp, "bomba_tipo" | "bomba_unidades" | "bomba_m3"> {
  const tipo = d.metodo_descarga === "bomba" && d.bomba_la_pone === "rebucret" && (d.bomba_tipo === "arrastre" || d.bomba_tipo === "pluma") ? d.bomba_tipo : null
  if (!tipo) return { bomba_tipo: "", bomba_unidades: "", bomba_m3: "" }
  const m3Pedido = m3Form === null || m3Form === undefined ? libre : numeroBomba(m3Form)
  // ¿El pedido toma toda la NP? (nadie la usó todavía y el pedido es de todo lo libre o más)
  const toda = libre >= Number(d.m3) - TOL && (m3Pedido === null || m3Pedido >= libre - TOL)
  const u = d.bomba_unidades ?? 1
  // Nunca más que el tope de un pedido (3): la precarga no puede dejar el pedido sin poder guardarse
  const bombas = Math.min(BOMBA_MAX_UNIDADES, toda ? u : Math.min(1, u))
  // Toda la NP bombeada: los m³ bombeados son «todos» los del pedido (iguales a sus m³: siguen al pedido y se guardan
  // nulos, así una NP adicional lleva sus m³ bombeados). Una parte por canaleta: mín(los de la NP, m³ del pedido)
  const todoBombeado = d.bomba_m3 === null || d.bomba_m3 === undefined || d.bomba_m3 >= Number(d.m3) - TOL
  const conPedido = m3Pedido !== null && m3Pedido > 0
  // Sin m³ en el formulario todavía: los m³ bombeados de la NP (los de la NP si va toda bombeada)
  const bombeados = todoBombeado ? m3Form0(conPedido ? m3Pedido! : d.bomba_m3 ?? Number(d.m3)) : m3Form0(conPedido ? Math.min(d.bomba_m3!, m3Pedido!) : d.bomba_m3!)
  return { bomba_tipo: tipo, bomba_unidades: String(Math.round(bombas * 100) / 100), bomba_m3: bombeados }
}
const m3Form0 = (n: number) => String(Math.round(Number(n) * 1000) / 1000)

/** El bombeo de la NP en la lista «NP sin programar» (sin precio): «bomba pluma (1) · 40 m³ bombeados» o "". */
export function textoBombeoLista(d: Pick<DatosSinProgramar, "metodo_descarga" | "bomba_la_pone" | "bomba_tipo" | "bomba_unidades" | "bomba_m3"> | null | undefined): string {
  if (!d || d.metodo_descarga !== "bomba" || d.bomba_la_pone !== "rebucret" || !d.bomba_tipo) return ""
  return [
    `bomba ${d.bomba_tipo === "pluma" ? "pluma" : "de arrastre"} (${textoNum(d.bomba_unidades ?? 1)})`,
    d.bomba_m3 !== null && d.bomba_m3 !== undefined ? `${textoNum(d.bomba_m3)} m³ bombeados` : null,
  ].filter(Boolean).join(" · ")
}

/** El último movimiento de una NP sin programar: la creación o el último uso por un pedido (lo más nuevo). */
export function ultimoMovimiento(creada: string, usos: { created_at: string }[]): string {
  return usos.reduce((m, u) => (u.created_at > m ? u.created_at : m), creada)
}

/** Días de calendario argentino desde `desde` hasta `ahora` (0 = hoy). Por día y no por horas (auditoría 10/12): una NP
 *  del 09/12 a las 23 h vista el 10/12 a las 10 h decía «desde el 09/12 (hoy)». */
export function diasSinProgramar(desde: string, ahora: number = Date.now()): number {
  const t = Date.parse(desde)
  if (!Number.isFinite(t)) return 0
  const dia = (x: number) => Math.floor((x - 3 * 3600_000) / DIA_MS) // Argentina, UTC−3 sin horario de verano (como ddmm)
  return Math.max(0, dia(ahora) - dia(t))
}

/** ¿Se conserva el saldo de la NP sin programar al terminar un pedido? (D11): sí, si lo que queda libre es ≥ 1 m³. */
export function conservaSaldo(libreQueda: number): boolean {
  return Number(libreQueda) >= MIN_SALDO_CONSERVA - TOL
}

/**
 * ¿Va a la sección «NP sin programar»? (D12) Hasta que se use toda o se devuelva: no anulada, vaciada ni cerrada, y con
 * algo libre o todavía sin salir en Zomatik (pendiente, generando, error o revisar). Aunque un pedido activo use una parte.
 */
export function entraEnSinProgramar(np: { estado: string; saldo_decision?: string | null }, libre: number): boolean {
  if (["anulada", "vaciada", "vaciar", "vaciando"].includes(np.estado)) return false
  if (np.saldo_decision === "cerrada") return false
  if (np.estado !== "ok") return true
  return Number(libre) > TOL
}

/** ¿Se puede anular sin tocar Zomatik? (D14): pendiente o con error, y sin un Grabar que pudo llegar a Zomatik. */
export function anulableSinProgramar(np: { estado: string; paso?: string | null }, pasosGrabada: readonly string[]): boolean {
  return (np.estado === "pendiente" || np.estado === "error") && !pasosGrabada.includes(np.paso || "")
}

const ddmm = (iso: string) => {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ""
  const d = new Date(t - 3 * 3600_000)
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

/** Textos (§7). Sin montos. */
export const MSJ_SIN_PROGRAMAR = {
  boton: "NP sin programar",
  titulo: "Generar NP sin programar",
  bajada: "Queda en Zomatik y en Programación hasta que alguien la programe.",
  fecha_ayuda: "Si no sabés, dejá hoy: al programar vale la fecha del pedido.",
  sin_obra: "Sin obra todavía",
  freno: (lista: string) => `Este cliente ya tiene NP con saldo de este hormigón: ${lista}. ¿Generar otra igual?`,
  freno_motivo: "Motivo (por qué hace falta otra)",
  listo: "Listo: la NP se está generando en Zomatik. Queda en «NP sin programar».",
  seccion: (n: number) => `NP sin programar · ${n} esperando programarse`,
  generando: "Generando en Zomatik…",
  con_error: (mensaje: string | null | undefined) => `Con error: ${mensaje || "sin mensaje"}`,
  parte: "usada en parte",
  dias: (desde: string, ahora: number = Date.now()) => {
    const n = diasSinProgramar(desde, ahora)
    return `desde el ${ddmm(desde)} (${n === 0 ? "hoy" : n === 1 ? "hace 1 día" : `hace ${n} días`})`
  },
  programar: "Programar",
  anular: "Anular",
  anular_confirmar: "¿Anular la NP? Todavía no está en Zomatik.",
  se_genera_ya: "Se está generando: esperá un minuto.",
  precarga: (campos: string[]) => `Datos de la NP sin programar: ${campos.join(", ")}.`,
  no_editable: "Es una NP sin programar: su saldo queda para otro pedido.",
  act_creada: (m3: number, hormigon: string) => `NP sin programar: ${String(m3).replace(".", ",")} m³ de ${hormigon} (pendiente de generar)`,
  act_igual: (motivo: string) => `Generada igual con saldo del cliente. Motivo: ${motivo}`,
  act_usada: (m3: number, numero: string | null | undefined) => `El pedido usa ${String(m3).replace(".", ",")} m³ de la NP sin programar ${numero || ""}`.trim(),
  sin_migracion: "Falta la migración de la NP sin programar.",
  sin_permiso: "La NP sin programar la generan los gerenciales o quien tiene «Precio en la NP».",
  apagada: "La NP automática está apagada en esa planta.",
  no_anulable: "Ya no se puede anular: puede estar en Zomatik. Si salió, devolvé el saldo.",
  /** El bombeo en la NP (spec 2026-12-09, 7.1) */
  bomba_lista: (texto: string) => `Va a la NP: ${texto}.`,
  bomba_ayuda: "Si la obra lleva varios días de bomba, poné una por día (1,5 si arma y desarma).",
}
