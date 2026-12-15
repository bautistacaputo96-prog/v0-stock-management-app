/**
 * Zomatik · Z2 · Robot de la nota de pedido. Hace en Zomatik lo mismo que hizo Bautista en la prueba del 22/10
 * (spec 23), paso por paso, con un navegador que le pasan de afuera: en producción el de `cliente.ts` (con la llave
 * de la planta prendida) y en las pruebas uno simulado con las respuestas de `lib/__fixtures__/zomatik-np`.
 *
 * Sin base de datos ni imports en tiempo de ejecución salvo `np.ts` (funciones puras). Quien lo llama guarda el
 * estado (np-servidor.ts) y le avisa cada paso por `alPaso`, para que un corte en "Grabar" quede registrado ANTES
 * de mandar el formulario: un "Grabar" cortado nunca se repite a ciegas, primero se busca la marca (spec 10).
 *
 * NP nueva (23.1):  sucursal 18 → alta vacía → datos del cliente → lista activa → Continuar → artículo → cantidad →
 *                   sucursal 18 → número (serie de REBUCRET) → sucursal 18 → Grabar → listado por número → marca.
 * NP de proyecto (23.2): sucursal 18 → MATERIAL → depósito → Continuar (trae lo disponible) → cantidad del día →
 *                   sucursal 18 → número (el del comprobante del MATERIAL, serie de REBUCRET; el campo trae el del
 *                   proyecto) → sucursal 18 → Grabar → buscar por marca entre las NP del depósito.
 * Vaciar (23.4):    abrir la NP → controlar la marca → borrar cada renglón → Grabar → abrir de nuevo: sin renglones.
 * Ajustar (al finalizar el pedido, docs/specs/2026-11-06-ajustar-np-al-finalizar.md): el mismo esqueleto que vaciar,
 *                   pero con la cantidad en vez del tacho: abrir → marca → un renglón → ¿factura? → cantidad → Grabar →
 *                   abrir de nuevo: un renglón con la cantidad nueva y el total del listado en proporción.
 * Si no aparece en REBUCRET, se busca por la marca en RUTA 25 (23.3 c): si está ahí, queda "revisar".
 */
import {
  SUCURSAL_REBUCRET, SUCURSAL_RUTA25, alertasDe, camposFormulario, conCantidad, conValores, datosSecundarios,
  esSerieRebucret, faltanCampos, fparamDe, listaActiva, listasDeListado, multipartLatin1, numeroCompleto, numeroNormalizado,
  numeroZomatik, hayPaginado, paginasDeListado, camposSueltosDetalle, esDetalle, esRenglonDe, recorte, totalDetalle, pedidosDeListado, queryLatin1, renglonesDetalle, respuestaInvalida, tieneMarca, cantidadTexto,
  autorizacionEnListado, tieneFormAutorizar, bloqueNp, noPasaValidar, comprobanteDeNumero, MSJ_SIN_CLIENTE, MSJ_SIN_ARTICULO, type CampoForm, type FilaPedido, type Renglon,
  conCosto, precioValido, MSJ_PRECIO_DISTINTO, MSJ_PRECIO_SIN_CONTROL, esLaNpTraida, textoOpcionElegida, tieneMarcaDelSistema, type NpLeidaTraer,
} from "@/lib/zomatik/np"
import { MSJ_NI_AUTORIZAR_NI_REMITO, diaSiguiente, msjSinPrecio } from "@/lib/zomatik/np"
import { msjFibraFueraDeTope, msjFibraSinArticulo, msjProyectoPocaFibra, msjProyectoSinFibra, msjSinPrecioFibra, subtotalRenglones } from "@/lib/zomatik/np"
import { esNpSinProgramar, msjProyectoPocoBombeo, msjProyectoSinBombeo, msjServicioSinArticulo } from "@/lib/zomatik/np"
import { FIBRA_MAX_KG_M3, fibraValida } from "@/lib/fibra"
import { msjAgregadoDistinto, msjNoSePudoAgregar, msjYaCargadoAMano, unidadServicio, type ClaveServicio } from "@/lib/bombeo"
import { RUTA_AUTORIZAR_NP } from "@/lib/zomatik/web"
import { MSJ_FACTURA_NO_SE_SABE, TOL_AJUSTE, comprobantesDeNp, facturaDeNp, m3Texto, msjFacturaContradice, msjNpCambio, msjZomatikNoDejo, rechazoPorFactura, totalProporcional, type Comprobantes } from "@/lib/zomatik/ajuste"

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

/** Solo la arma np-servidor.ts después de leer `zomatik_np_config.activo = true`. */
export type LlaveNp = { readonly activo: true; readonly plantId: string }

/** Solo la arma ajuste-servidor.ts después de leer `zomatik_np_config.ajustar_activo = true` (y la NP y la de remitir). */
export type LlaveAjuste = { readonly ajustar: true; readonly plantId: string }

export type RespuestaNav = { status: number; location: string | null; html: string }

export type NavegadorNp = {
  /** `ofARemitir` (solo el navegador de Z1): la OF que ESTA llamada puede remitir (remitir_ordenfabricacion.php?codigo=N).
   *  `ofMp` (solo el navegador de Z1): la OF cuya pantalla "Composicion" (materia prima) puede abrir o mandar ESTA llamada. */
  get(ruta: string, opciones?: { ofARemitir?: number | null; ofMp?: number | null }): Promise<RespuestaNav>
  post(ruta: string, cuerpo: Uint8Array, contentType: string, opciones?: { ofMp?: number | null }): Promise<RespuestaNav>
  /** Cambia la sucursal de la sesión. false si la sesión ya no sirve. */
  sucursal(id: string): Promise<boolean>
}

export type DatosNp = {
  /** Marca única de esta NP ("Sistema Rebucret · pedido … · NP 1"). */
  marca: string
  tipo: "nueva" | "proyecto"
  /** 15 NP / 16 NP2 (NP nueva; en la de proyecto lo pone el proyecto). */
  comprobante: "15" | "16" | null
  clienteCodigo: number | null
  clienteNombre: string
  deposito: number | null
  /** aaaa-mm-dd */
  fecha: string
  m3: number
  articuloCodigoSistema: number | null
  /** Código visible del artículo (`zomatik_articulos.codigo`, 10090020): así se reconoce su renglón en el detalle. */
  articuloCodigo?: number | null
  articuloNombre: string
  proyectoCodigo: number | null
  /** Obra y dirección para "observaciones de entrega". */
  entrega: string
  /** Un corte anterior en "Grabar" (o después): antes de nada se busca la marca. */
  buscarAntes: boolean
  /** Día en que se creó la NP en nuestro sistema (aaaa-mm-dd): la marca se busca desde ese día hasta hoy. */
  creadaEl?: string | null
  /** Vendedor de Zomatik de quien programó el pedido (respuesta 4 del 23/10). Sin él, el del cliente (o del proyecto). */
  vendedorId?: number | null
  vendedorNombre?: string | null
  /** Precio NETO por m³ para el renglón de la NP nueva (puesto a mano o el congelado de la primera NP). Sin él, el de
   *  la lista (el Grabar es el de siempre). En la NP de proyecto no se usa nunca. */
  precioM3?: number | null
  /**
   * Fibra del pedido (docs/specs/2026-11-25-fibra-en-np.md). Solo con la llave `fibra_activo` y un pedido con fibra.
   * Sin esto, la NP lleva solo el hormigón (como siempre). `kgM3` es la del pedido; `kg` = kgM3 × m³ de ESTA NP.
   * `precios`: el precio NETO por kg de la copia de las listas (zomatik_lista_precios), por código de lista: el robot
   * usa el de la lista con que sale la NP. En la NP de proyecto manda el precio del proyecto.
   */
  fibra?: FibraNp | null
  /**
   * Bombeo del pedido (docs/specs/2026-12-02-bombeo-en-np.md y 2026-12-09): los renglones de m3 BOMBEADOS y BOMBA DE
   * ARRASTRE o BOMBA PLUMA que van en ESTA NP (solo con la llave `bombeo_activo` y un pedido con bomba de Rebucret;
   * cantidad 0 = sin ese renglón). Van después del hormigón y de la fibra, con el precio de la copia de la lista con que sale la NP (en la de
   * proyecto, el del proyecto). Sin esto, la NP como siempre.
   */
  servicios?: ServicioNp[] | null
}

/** La fibra que va en la NP: el artículo (código visible y el de sistema para agregarlo) y los kg. */
export type FibraNp = { codigo: number; codigoSistema: number | null; nombre: string; kgM3: number; kg: number; precios: Record<string, number>; precioManual?: number | null }

/**
 * Un renglón de servicio (bombeo) que va en la NP: el artículo, la cantidad y sus precios por lista (neto).
 * `precioManual` (también en la fibra, spec 2026-12-09-np-sp-precio-items D2): el precio NETO puesto a mano; en la NP
 * nueva manda sobre el de la lista (y entonces no hace falta que esté en la lista). En la de proyecto no se usa.
 */
export type ServicioNp = { clave: ClaveServicio; codigo: number; codigoSistema: number | null; nombre: string; cantidad: number; precios: Record<string, number>; precioManual?: number | null }

/** Sin vendedor de quien programa ni del cliente/proyecto: no se genera. */
const SIN_VENDEDOR = "La NP no tiene vendedor: cargale el vendedor de Zomatik a quien programa (Vínculos con Zomatik) o al cliente en Zomatik."

export type ResultadoNp = {
  estado: "ok" | "revisar" | "error" | "pendiente"
  mensaje: string | null
  numero?: string | null
  codigo?: number | null
  /** Sucursal donde quedó grabada (18 = REBUCRET). */
  sucursal?: string | null
  /** m³ disponibles del renglón del proyecto, como los trae "Continuar" del MATERIAL. */
  disponible?: number | null
  /** "error": ¿vale la pena reintentar solo? (no, si es un dato que falta). */
  reintentar?: boolean
  /** Hasta dónde llegó (para el registro). */
  paso: string
  /** Si quedó registrado que se mandó "Grabar" (el estado lo guarda quien llama). */
  grabado?: boolean
  /** Recorte de la respuesta de Zomatik que no se entendió (~2 KB), para Actividad. */
  recorte?: string
  /** NP nueva: el costo por m³ que se mandó en el renglón (el de la lista si no había precio). */
  precio?: number | null
  /** NP nueva: la lista con que se grabó. */
  lista?: { codigo: number; nombre: string } | null
  /** Control del precio después de grabar (solo si se mandó uno): ok, distinto (con lo que quedó) o sin_control. */
  precioControl?: "ok" | "distinto" | "sin_control"
  precioGrabado?: number | null
  /** El control de los renglones extra con precio puesto a mano (D9): lo mandado y lo que quedó (null = no se leyó). */
  controlExtras?: { paso: string; mandado: number; grabado: number | null }[]
  /** NP de proyecto: el costo que trajo el renglón del MATERIAL (solo para mostrar). */
  precioProyecto?: number | null
  /** kg de fibra que lleva la NP grabada (null = sin renglón de fibra). */
  fibraKg?: number | null
  /** Precio por kg de la fibra con que salió (de la lista o del proyecto), para Actividad. */
  fibraPrecio?: number | null
  /** Los renglones de bombeo de la NP grabada (cantidad null = no se pudo leer) y el precio con que salieron. Solo si el
   *  pedido llevaba bombeo. */
  servicios?: { clave: ClaveServicio; cantidad: number | null; precio: number | null }[]
}

export type DatosVaciar = { codigo: number; numero: string | null; marca: string }
/** `totalAntes` / `totalDespues`: el total del listado (montos) para Actividad y el mail; NUNCA van en `mensaje`. */
export type ResultadoVaciar = { estado: "vaciada" | "revisar" | "error" | "vaciar"; mensaje: string | null; paso: string; recorte?: string; totalAntes?: number | null; totalDespues?: number | null }

export type OpcionesRobot = {
  /** Se llama antes de cada paso. Con "grabar" quien llama tiene que dejarlo guardado ANTES de que se mande. */
  alPaso?: (paso: string) => Promise<void> | void
  /** Para el `rnd` de las URL (fijo en las pruebas). */
  azar?: () => number
  /** Separador del multipart (fijo en las pruebas). */
  boundary?: string
  /** Hoy en Argentina (aaaa-mm-dd), para buscar por la marca entre las NP del día. */
  hoy: string
}

/** Error de Zomatik con lo que hay que hacer. */
class Corte extends Error {
  estado: ResultadoNp["estado"]
  reintentar: boolean
  /** Recorte de la respuesta de Zomatik (~2 KB) para diagnosticar desde Actividad. */
  recorte?: string
  constructor(estado: ResultadoNp["estado"], mensaje: string, reintentar = false, recorteHtml?: string) {
    super(mensaje)
    this.estado = estado
    this.reintentar = reintentar
    if (recorteHtml) this.recorte = recorte(recorteHtml)
  }
}

/** `html`: la respuesta que no se entendió (queda un recorte en Actividad). */
const formato = (m: string, html?: string) => new Corte("error", `Zomatik cambió el formulario de la nota de pedido (${m}). No se mandó nada.`, false, html)
const dato = (m: string) => new Corte("error", m, false)

/** ¿Es una falla de red / sesión (se reintenta en 10 min) y no un "no" de Zomatik? */
function esDeRed(e: unknown): boolean {
  const c = (e as { codigo?: string })?.codigo
  return ["sin_respuesta", "sesion_caida", "login_bloqueado", "sin_credenciales"].includes(String(c || "")) || (e as Error)?.name === "AbortError"
}

const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e || "Error de Zomatik"))

// ---------------------------------------------------------------------------
// Pasos comunes
// ---------------------------------------------------------------------------

async function aRebucret(nav: NavegadorNp) {
  if (!(await nav.sucursal(SUCURSAL_REBUCRET))) throw Object.assign(new Error("La sesión de Zomatik se cerró al elegir la sucursal"), { codigo: "sesion_caida" })
}

/** Lo que GetDatosOperacion() agrega a cada manage_pedidos.php. */
function operacion(c: Record<string, string>, proyecto: number | null): [string, string][] {
  return [
    ["pedidos", c.pedidos || "0"],
    ["fcomprobante", c.comprobante || ""],
    ["fcuit", c.cuit || ""],
    ["pedidos_unico", c.pedidos_unico || ""],
    ["fdeposito", c.deposito || ""],
    ["fproyecto", String(proyecto || 0)],
  ]
}

/** El detalle que devuelve manage_pedidos.php: los renglones y la página (para los campos sueltos y el recorte). */
type Detalle = { renglones: Renglon[]; html: string }

async function manage(nav: NavegadorNp, c: Record<string, string>, extra: [string, string][], proyecto: number | null, azar: () => number): Promise<Detalle> {
  const q = queryLatin1([...operacion(c, proyecto), ...extra, ["rnd", String(azar())]])
  const r = await nav.get(`manage_pedidos.php?${q}`)
  if (r.status !== 200 || respuestaInvalida(r.html)) throw formato("el detalle no respondió", r.html)
  return { renglones: renglonesDetalle(r.html), html: r.html }
}

/** Como mucho, cuántas NP se abren para buscar la marca. Si hay más, la búsqueda no es concluyente. */
const MAX_ABRIR = 25

/** Resultado de buscar la marca: está, seguro que no está, o no se puede asegurar (entonces NO se genera otra). */
type Busqueda = { estado: "esta"; sucursal: string; codigo: number; numero: string } | { estado: "no_esta" } | { estado: "dudosa"; motivo: string }

/**
 * Listado de pedidos con los filtros del buscador (descubre los campos como Z0). Devuelve también la sucursal que
 * muestra la página (si otro sistema la cambió en el medio, se nota) y cuántas páginas tiene. Con `limpio`, todos los
 * `bus_*` que trae el buscador van en blanco salvo los de `filtros` y la sucursal (lista blanca, como `listarOf`).
 */
async function listado(nav: NavegadorNp, filtros: Record<string, string>, sucursal: string, limpio = false) {
  const pag = await nav.get("listado_pedidos.php")
  const f = camposFormulario(pag.html, /listado_pedidos\.php\?enviado=1|name="formulario"/i)
  if (!f) throw formato("buscador de pedidos")
  const base = limpio ? Object.fromEntries(Object.entries(f.campos).map(([k, v]) => [k, /^bus_/i.test(k) ? "" : v])) : f.campos
  // En REBUCRET se filtra la sucursal 18 (el select trae 18, 20 y 22); en RUTA 25 se deja vacío
  const campos = { ...base, exportar: "0", bus_sucursal: sucursal === SUCURSAL_REBUCRET ? SUCURSAL_REBUCRET : "", ...filtros }
  const r = await nav.post("listado_pedidos.php?enviado=1", bytes(queryLatin1(Object.entries(campos))), "application/x-www-form-urlencoded")
  return {
    html: r.html,
    filas: pedidosDeListado(r.html),
    paginas: paginasDeListado(r.html),
    paginado: hayPaginado(r.html),
    sucursalPagina: camposFormulario(r.html, /frm_selsuc/i)?.campos.selsuc ?? null,
  }
}

/** Busca una NP por su número en el listado de REBUCRET. */
async function porNumero(nav: NavegadorNp, numero: string): Promise<{ codigo: number; numero: string } | null> {
  const l = await listado(nav, { bus_numero: numero }, SUCURSAL_REBUCRET)
  if (l.sucursalPagina !== SUCURSAL_REBUCRET) return null
  const n = numeroNormalizado(numero)
  const f = l.filas.find((x) => numeroNormalizado(x.numero) === n)
  return f ? { codigo: f.codigo, numero: f.numero } : null
}

const bytes = (ascii: string) => {
  const out = new Uint8Array(ascii.length)
  for (let i = 0; i < ascii.length; i++) out[i] = ascii.charCodeAt(i) & 255
  return out
}

/** Abre una NP (sin importar la sucursal activa, 23.3). */
async function abrir(nav: NavegadorNp, codigo: number) {
  const r = await nav.get(`modificar_pedidos.php?codigo=${codigo}`)
  const f = camposFormulario(r.html, /frm_pedido|grabar_pedidos/i)
  return { html: r.html, form: f, renglones: renglonesDetalle(r.html) }
}

/**
 * Busca la marca en una sucursal: todas las NP del depósito con que se grabó la nuestra (`d.deposito`, el que va en el
 * Grabar, no el que trae el formulario), desde el día en que se creó hasta hoy, sin filtrar por nombre (la NP se graba
 * con la razón social de Zomatik, no con nuestro nombre). Si la fecha de entrega cae fuera de ese rango (una NP para
 * mañana), el rango la incluye: así aparece filtre el listado por la fecha de la NP o por la de entrega. Se abre cada una.
 * `bus_fechah` NO incluye ese día (Zomatik lo toma a las 00:00, visto el 20/11): se pide hasta el día SIGUIENTE al último
 * del rango. Con hoy..hoy no venía ninguna NP y la de proyecto con entrega hoy quedaba "revisar" (NP 1196, 1199 y 1204).
 * No es concluyente si la página muestra otra sucursal, si el listado tiene más de una página, si hay demasiadas o si
 * alguna no se puede abrir.
 */
async function porMarca(nav: NavegadorNp, d: DatosNp, hoy: string, sucursal: string, latir: () => Promise<void>): Promise<Busqueda> {
  const dias = [hoy, ...(d.creadaEl && d.creadaEl < hoy ? [d.creadaEl] : []), ...(/^\d{4}-\d{2}-\d{2}$/.test(d.fecha || "") ? [d.fecha] : [])].sort()
  const desde = dias[0]
  const hasta = diaSiguiente(dias[dias.length - 1])
  const l = await listado(nav, { bus_fechad: desde, bus_fechah: hasta, bus_deposito: d.deposito ? String(d.deposito) : "" }, sucursal)
  const nombre = sucursal === SUCURSAL_REBUCRET ? "REBUCRET" : "RUTA 25"
  if (l.sucursalPagina !== sucursal) return { estado: "dudosa", motivo: `el listado de ${nombre} vino de otra sucursal (otro sistema la cambió)` }
  if ((l.paginas ?? 1) > 1) return { estado: "dudosa", motivo: `el listado de ${nombre} tiene ${l.paginas} páginas` }
  if (l.paginado) return { estado: "dudosa", motivo: `el listado de ${nombre} parece tener más páginas` }
  if (l.filas.length > MAX_ABRIR) return { estado: "dudosa", motivo: `hay ${l.filas.length} NP en ${nombre} para revisar` }
  for (const c of [...l.filas].sort((a, b) => b.codigo - a.codigo)) {
    await latir() // renueva el turno y confirma que la NP sigue siendo nuestra
    const a = await abrir(nav, c.codigo)
    if (!a.form) return { estado: "dudosa", motivo: `no se pudo abrir la ${c.numero}` }
    if (tieneMarca(a.form.campos.observaciones, d.marca)) return { estado: "esta", sucursal, codigo: c.codigo, numero: c.numero }
  }
  return { estado: "no_esta" }
}

/** Dónde quedó la NP con esta marca: primero REBUCRET; si no está, RUTA 25 (y se vuelve a REBUCRET). */
async function dondeQuedo(nav: NavegadorNp, d: DatosNp, hoy: string, latir: () => Promise<void>): Promise<Busqueda> {
  await aRebucret(nav)
  const r = await porMarca(nav, d, hoy, SUCURSAL_REBUCRET, latir)
  if (r.estado !== "no_esta") return r
  try {
    if (!(await nav.sucursal(SUCURSAL_RUTA25))) return { estado: "dudosa", motivo: "no se pudo pasar a RUTA 25" }
    return await porMarca(nav, d, hoy, SUCURSAL_RUTA25, latir)
  } finally {
    await nav.sucursal(SUCURSAL_REBUCRET)
  }
}

/** Búsqueda no concluyente: queda "revisar" y no se vuelve a generar (podría duplicar). */
function dudosa(b: { motivo: string }, paso: string, disponible?: number | null): ResultadoNp {
  return { estado: "revisar", mensaje: `No se pudo confirmar si la NP quedó grabada (${b.motivo}). No se genera otra: buscala en Zomatik por la marca.`, paso, disponible, grabado: true }
}

/** Resultado al encontrar la NP con la marca. */
function encontrada(x: { sucursal: string; codigo: number; numero: string }, paso: string, disponible?: number | null): ResultadoNp {
  if (x.sucursal === SUCURSAL_REBUCRET && esSerieRebucret(x.numero))
    return { estado: "ok", mensaje: null, numero: x.numero, codigo: x.codigo, sucursal: x.sucursal, paso, disponible, grabado: true }
  const donde = x.sucursal === SUCURSAL_REBUCRET ? "REBUCRET, pero con un número que no es de su serie" : "RUTA 25 - CONCRETUS"
  return {
    estado: "revisar",
    mensaje: `La NP se grabó en ${donde} (${x.numero}). Hay que vaciarla a mano en Zomatik y generar otra.`,
    numero: x.numero, codigo: x.codigo, sucursal: x.sucursal, paso, disponible, grabado: true,
  }
}

/** Campos de renglón (y sueltos del detalle) que trae la página: se reemplazan por los del detalle de ahora. */
const CAMPO_DETALLE = /^(codigo|peso|hcosto|costo|apallet|palletcant|cantidad|coeficiente|observacionesdetalle)\d+$|^(credito|compraactual|compraactualsib|totalacopio)$/i

/**
 * Arma el multipart del Grabar: los campos del formulario + los del detalle de ahora (todos los de cada renglón y los
 * sueltos: credito, compraactual…) + fparam, como lo manda el navegador.
 */
function cuerpoGrabar(orden: CampoForm[], valores: Record<string, string>, detalle: Detalle | null, renglones: Renglon[], boundary: string) {
  const sueltos = detalle ? camposSueltosDetalle(detalle.html) : []
  const base = conValores(orden.filter((c) => !CAMPO_DETALLE.test(c.nombre)), { ...valores, fparam: fparamDe(renglones) })
  return multipartLatin1([...base, ...renglones.flatMap((r) => r.campos), ...sueltos], boundary)
}

/** Después de Grabar: ¿Zomatik dijo que no? */
function rechazo(r: RespuestaNav): string | null {
  if (r.status >= 300 && r.status < 400) return null
  const a = alertasDe(r.html)
  return a.length ? a.join(" · ") : null
}

/** Grabar "anduvo" como en el navegador: Zomatik redirige al listado de pedidos. */
const fueAlListado = (r: RespuestaNav) => r.status >= 300 && r.status < 400 && /listado_pedidos/i.test(r.location || "")

/**
 * Lo que respondió Zomatik al Grabar, para Actividad (~2 KB): el estado HTTP, a dónde redirigió y TODOS los alert()
 * (también los de adentro de una función, que `rechazo` no toma como rechazo), más el texto de la página.
 */
function respuestaGrabar(r: RespuestaNav): string {
  const alertas = [...String(r.html ?? "").matchAll(/alert\(\s*(["'])((?:\\.|(?!\1).)*)\1\s*\)/g)].map((a) => a[2].replace(/\\n/g, " ").trim()).filter(Boolean)
  const cab = [`HTTP ${r.status}`, r.location ? `va a ${r.location}` : "sin redirigir", ...(alertas.length ? [`alert: ${alertas.join(" · ")}`] : [])].join(" · ")
  return recorte(`${cab} · ${r.html || "(vacía)"}`)
}

/**
 * El número de la NP, como GetNumeroFactura() del formulario: `_getnumerofactura.php?fcomprobante=15|16`, con la
 * sucursal REBUCRET justo antes, y tiene que ser de su serie (23.3 a y b). Si viene de otra serie se pide una vez más.
 */
async function numeroRebucret(nav: NavegadorNp, comp: "15" | "16", azar: () => number): Promise<string> {
  for (let intento = 0; intento < 2; intento++) {
    await aRebucret(nav)
    const n = numeroNormalizado((await nav.get(`_getnumerofactura.php?fcomprobante=${comp}&rnd=${azar()}`)).html)
    if (n && esSerieRebucret(n)) return n
    if (!n) throw new Corte("pendiente", "Zomatik no dio el número de la NP (¿no quedan comprobantes?). Se reintenta en 10 min.", true)
    if (intento === 1) throw new Corte("pendiente", `El número vino de otra sucursal (${n}): otro sistema cambió la sucursal. No se grabó; se reintenta en 10 min.`, true)
  }
  throw new Corte("pendiente", "Zomatik no dio el número de la NP. Se reintenta en 10 min.", true)
}

// ---------------------------------------------------------------------------
// Renglones que no son el hormigón (fibra y bombeo, D9 de docs/specs/2026-12-02-bombeo-en-np.md)
// ---------------------------------------------------------------------------

/**
 * Un renglón de lista que va en la NP además del hormigón: la fibra (spec 2026-11-25) o un servicio de bombeo. Un solo
 * camino para agregarlo en la NP nueva, mantenerlo del proyecto y leerlo después de un corte; cada uno con sus textos.
 */
type ExtraNp = {
  /** El paso del robot ("fibra", "bombeo_m3", "bomba_arrastre", "bomba_pluma"). */
  paso: string
  art: { codigo: number; nombre: string }
  codigoSistema: number | null
  cantidad: number
  precios: Record<string, number>
  /** Precio NETO puesto a mano (null = el de la lista). */
  precioManual: number | null
  sinPrecio: (lista: string) => string
  sinArticulo: () => string
  proyectoSin: () => string
  proyectoPoco: (queda: number) => string
}

/**
 * Los renglones de un artículo del bombeo en la NP (revisión del 09/12, O1): primero por el código configurado; solo si
 * la NP no tiene ninguno con ese código, por el nombre (un proyecto puede tener otro artículo que se llama igual).
 */
export function renglonesDeServicio(rs: Renglon[], art: { codigo: number; nombre: string }): Renglon[] {
  const porCodigo = art.codigo ? rs.filter((r) => esRenglonDe(r, { codigo: art.codigo })) : []
  return porCodigo.length ? porCodigo : rs.filter((r) => esRenglonDe(r, art))
}

/** Los renglones de un renglón extra: la fibra como siempre (código o nombre); el bombeo, con `renglonesDeServicio`. */
const renglonesDeExtra = (rs: Renglon[], x: ExtraNp) => (x.paso === "fibra" ? rs.filter((r) => esRenglonDe(r, x.art)) : renglonesDeServicio(rs, x.art))

/** Los renglones extra de la NP, en orden: la fibra y después el bombeo (solo los que llevan cantidad). */
function extrasDe(d: DatosNp): ExtraNp[] {
  const f = d.fibra
  const fibra: ExtraNp[] = f
    ? [{
        paso: "fibra", art: { codigo: f.codigo, nombre: f.nombre }, codigoSistema: f.codigoSistema, cantidad: f.kg, precios: f.precios, precioManual: precioValido(f.precioManual) ? f.precioManual : null,
        sinPrecio: (l) => msjSinPrecioFibra(f.nombre, l), sinArticulo: () => msjFibraSinArticulo(f.codigo),
        proyectoSin: () => msjProyectoSinFibra(f.nombre), proyectoPoco: (q) => msjProyectoPocaFibra(f.nombre, q, f.kg),
      }]
    : []
  // El tipo de bomba del pedido: pluma si la NP lleva el renglón de la pluma (nunca van las dos, D3 de 2026-12-09)
  const tipo = (d.servicios || []).some((x) => x.clave === "bomba_pluma") ? "pluma" : "arrastre"
  const sinProgramar = esNpSinProgramar(d.marca)
  const servicios: ExtraNp[] = (d.servicios || []).filter((x) => x.cantidad > 0).map((x) => ({
    paso: x.clave, art: { codigo: x.codigo, nombre: x.nombre }, codigoSistema: x.codigoSistema, cantidad: x.cantidad, precios: x.precios, precioManual: precioValido(x.precioManual) ? x.precioManual : null,
    sinPrecio: (l) => msjSinPrecioFibra(x.nombre, l), sinArticulo: () => msjServicioSinArticulo(x.codigo),
    proyectoSin: () => msjProyectoSinBombeo(x.nombre, tipo, sinProgramar), proyectoPoco: (q) => msjProyectoPocoBombeo(x.nombre, q, x.cantidad, unidadServicio(x.clave)),
  }))
  return [...fibra, ...servicios]
}

/** Lo que el resultado dice de la fibra y del bombeo, a partir de lo que quedó en cada renglón extra. */
function resultadoExtras(d: DatosNp, cant: (x: ExtraNp) => number | null, precio: (x: ExtraNp) => number | null): Partial<ResultadoNp> {
  const xs = extrasDe(d)
  const f = xs.find((x) => x.paso === "fibra")
  const out: Partial<ResultadoNp> = { fibraKg: f ? cant(f) : null, ...(f ? { fibraPrecio: precio(f) } : {}) }
  const sv = (d.servicios || []).filter((x) => x.cantidad > 0)
  if (sv.length) out.servicios = sv.map((s) => {
    const x = xs.find((e) => e.paso === s.clave)!
    return { clave: s.clave, cantidad: cant(x), precio: precio(x) }
  })
  return out
}

// ---------------------------------------------------------------------------
// Generar
// ---------------------------------------------------------------------------

export async function generarNp(nav: NavegadorNp, d: DatosNp, o: OpcionesRobot): Promise<ResultadoNp> {
  const azar = o.azar || (() => Math.floor(Math.random() * 345343))
  const boundary = o.boundary || `----rebucret${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`
  let paso = "inicio"
  let grabado = false
  const marcar = async (p: string) => {
    paso = p
    await o.alPaso?.(p)
  }
  /** Durante la búsqueda: el mismo paso otra vez (renueva el turno del robot). */
  const latir = async () => {
    await o.alPaso?.(paso)
  }
  try {
    // Un corte anterior: primero se busca la marca (spec 10). Si está, listo; si no, se genera de nuevo.
    if (d.buscarAntes) {
      await marcar("buscar_marca")
      const x = await dondeQuedo(nav, d, o.hoy, latir)
      if (x.estado === "esta") {
        // La fibra y el bombeo: lo que tienen de verdad sus renglones en Zomatik (el corte pudo ser con otros datos del
        // pedido). null = sin ese renglón (fibra) o no se pudo leer
        const r0 = encontrada(x, paso)
        const extras = extrasDe(d)
        const grabadas = extras.length && r0.estado === "ok" && r0.codigo ? await cantidadesGrabadas(nav, r0.codigo, extras.map((e) => e.art), azar) : null
        const leida = (e: ExtraNp) => grabadas?.[extras.findIndex((x) => x.paso === e.paso)] ?? null
        const rx = resultadoExtras(d, leida, () => null)
        const r: ResultadoNp = { ...r0, fibraKg: rx.fibraKg ?? null, ...(rx.servicios ? { servicios: rx.servicios } : {}) }
        if (d.tipo !== "nueva" || r.estado !== "ok" || !r.codigo) return r
        // Con precio (del hormigón o de un renglón extra, D9): se controla. Sin precio: se lee el costo grabado (para
        // congelarlo y para Actividad)
        if (hayPrecioManual(d)) return await controlarPrecio(nav, { ...r, precio: precioValido(d.precioM3) ? d.precioM3 : null }, d, azar)
        const c = await costoGrabado(nav, r.codigo, d, azar)
        return { ...r, precio: c.leido && precioValido(c.costo) ? c.costo : null }
      }
      if (x.estado === "dudosa") return dudosa(x, paso)
    }
    // Controles antes de tocar Zomatik
    if (!d.clienteCodigo) throw dato(`${MSJ_SIN_CLIENTE} (Vínculos con Zomatik).`)
    if (!d.deposito) throw dato("La planta no tiene depósito de Zomatik.")
    if (!d.articuloCodigoSistema) throw dato(`${MSJ_SIN_ARTICULO}${d.articuloNombre ? ` (${d.articuloNombre})` : ""}.`)
    if (!(d.m3 > 0)) throw dato("El pedido no tiene m³.")
    if (d.tipo === "nueva" && !d.comprobante) throw dato("Falta el tipo de remito (R o X): define si es NP o NP2.")
    if (d.tipo === "proyecto" && !d.proyectoCodigo) throw dato("Falta elegir el proyecto.")
    // La fibra nunca sale fuera del tope (Bautista 25/11: había pedidos con 800 kg/m³)
    if (d.fibra && (!fibraValida(d.fibra.kgM3) || !(d.fibra.kg > 0))) throw dato(msjFibraFueraDeTope(d.fibra.kgM3, FIBRA_MAX_KG_M3))

    const r = d.tipo === "nueva" ? await nueva(nav, d, o, azar, boundary, marcar, () => (grabado = true), latir) : await deProyecto(nav, d, o, azar, boundary, marcar, () => (grabado = true), latir)
    return d.tipo === "nueva" && hayPrecioManual(d) && r.estado === "ok" && r.codigo ? await controlarPrecio(nav, r, d, azar) : r
  } catch (e) {
    if (e instanceof Corte) return { estado: e.estado, mensaje: e.message, paso, reintentar: e.reintentar, grabado, recorte: e.recorte }
    // Red o sesión. Antes de Grabar: se reintenta en 10 min. Durante o después: queda para buscar la marca primero.
    const m = mensajeDe(e)
    if (grabado || paso === "grabar") return { estado: "pendiente", mensaje: `Se cortó al grabar (${m}). Antes de reintentar se busca la NP por la marca.`, paso, grabado: true, reintentar: true }
    return { estado: esDeRed(e) ? "pendiente" : "error", mensaje: m, paso, reintentar: esDeRed(e), grabado }
  }
}

async function nueva(nav: NavegadorNp, d: DatosNp, o: OpcionesRobot, azar: () => number, boundary: string, marcar: (p: string) => Promise<void>, alGrabar: () => void, latir: () => Promise<void>): Promise<ResultadoNp> {
  const comp = d.comprobante as "15" | "16"
  await marcar("formulario")
  await aRebucret(nav)
  const alta = await nav.get("modificar_pedidos.php")
  const f = camposFormulario(alta.html, /frm_pedido|grabar_pedidos/i)
  if (!f) throw formato("no se abrió el alta")
  const falta = faltanCampos(f.campos)
  if (falta.length) throw formato(`faltan ${falta.join(", ")}`)
  if (!/^grabar_pedidos\.php\?codigo=0$/i.test(f.action || "")) throw formato("el alta graba en otro lado")

  await marcar("cliente")
  const sec = await nav.get(`traerdatossecundarios.php?fcliente=${d.clienteCodigo}&rnd=${azar()}`)
  const cli = datosSecundarios(sec.html)
  if (!cli) throw formato("los datos del cliente no vinieron")
  // Vendedor: el de quien programa; si no tiene, el del cliente; si tampoco, no se genera
  const vend = d.vendedorId ? { id: String(d.vendedorId), nombre: d.vendedorNombre || "", manual: "1" } : cli.idvendedor ? { id: cli.idvendedor, nombre: cli.vendedor, manual: "0" } : null
  if (!vend) throw dato(SIN_VENDEDOR)

  await marcar("lista")
  const ll = listaActiva(listasDeListado((await nav.get("listado_listas.php")).html), comp)
  if ("error" in ll) throw dato(ll.error)

  const valores: Record<string, string> = {
    idcliente: String(d.clienteCodigo), cliente: cli.razon_social || d.clienteNombre, razon_social: cli.razon_social || d.clienteNombre,
    direccion: cli.direccion, localidad: cli.localidad, provincia: cli.provincia, cp: cli.cp, tipo_iva: cli.tipo_iva, cuit: cli.cuit,
    email: cli.email, condicion_pago: cli.condicion_pago, idobra: "0", obra: "", entregaren: "", deposito: String(d.deposito),
    fecha_entrega: d.fecha, observaciones_entrega: d.entrega, observaciones: d.marca, comprobante: comp, origen: "1",
    idlista: String(ll.lista.codigo), lista: ll.lista.nombre, vendedor_manual: vend.manual, idvendedor: vend.id, vendedor: vend.nombre,
    fletemonto: "0", estado: "1", proyecto: "0", tipo: "0",
  }
  const c = { ...f.campos, ...valores }

  // Continuar + agregar el artículo (el resto lo completa Zomatik)
  await marcar("continuar")
  const base: [string, string][] = [["fcliente", String(d.clienteCodigo)], ["facopio", ""], ["forigen", "1"]]
  await manage(nav, c, [...base, ["flista", c.idlista]], null, azar)
  await marcar("articulo")
  let det = await manage(nav, c, [...base, ["fparam", ""], ["farticulo", String(d.articuloCodigoSistema)], ["flista", c.idlista]], null, azar)
  // El renglón del artículo se reconoce por el código visible (o el nombre), no por codigo<id> (id del renglón)
  const delPedido = { codigo: d.articuloCodigo, nombre: d.articuloNombre }
  const art = det.renglones.filter((r) => esRenglonDe(r, delPedido))
  if (art.length !== 1 || det.renglones.length !== 1) throw formato(det.renglones.length ? "el detalle trajo otros renglones" : "no se agregó el artículo", det.html)
  // Con precio (puesto a mano o el de la primera NP): el renglón con ese costo. Sin precio: el Grabar de siempre
  const hormigon = (r: Renglon) => (precioValido(d.precioM3) ? conCosto(conCantidad(r, d.m3), d.precioM3) : conCantidad(r, d.m3))
  let rs = [hormigon(art[0])]
  // Sin precio: la lista no lo tiene (costo 0 o vacío) y el pedido no trae uno puesto a mano. No se pide número ni se graba
  if (!((numeroZomatik(rs[0].costo) ?? 0) > 0)) throw dato(msjSinPrecio(d.articuloNombre || art[0].nombreArticulo))

  // Fibra (spec 2026-11-25) y bombeo (spec 2026-12-02): un renglón más por cada uno, con la cantidad y el precio de la
  // copia de la lista con que sale la NP. Se agrega como "agregar artículo" del navegador, con los renglones anteriores
  // ya cargados en fparam; después se vuelven a poner cantidad y costo en todos (por si Zomatik rearma el borrador con lo
  // que trae por defecto). El detalle tiene que traer exactamente esos renglones; si no, no se graba
  const extras = extrasDe(d)
  // Sin precio en la copia de la lista o sin código de sistema: error antes de agregar nada (D7)
  // Con precio puesto a mano (spec 2026-12-09-np-sp-precio-items, D2) manda ese y no hace falta que esté en la lista
  const precioDeExtra = (x: ExtraNp) => x.precioManual ?? x.precios[String(ll.lista.codigo)]
  for (const x of extras) {
    if (!precioValido(precioDeExtra(x))) throw dato(x.sinPrecio(ll.lista.nombre))
    if (!x.codigoSistema) throw dato(x.sinArticulo())
  }
  const agregados: { x: ExtraNp; precio: number }[] = []
  for (const x of extras) {
    const precioX = precioDeExtra(x)
    await marcar(x.paso)
    det = await manage(nav, c, [...base, ["fparam", fparamDe(rs)], ["farticulo", String(x.codigoSistema)], ["flista", c.idlista]], null, azar)
    agregados.push({ x, precio: precioX })
    const esperados = [delPedido, ...agregados.map((a) => a.x.art)]
    if (det.renglones.length !== esperados.length || esperados.some((a) => det.renglones.filter((r) => esRenglonDe(r, a)).length !== 1))
      throw formato(`al agregar ${x.art.nombre} el detalle trajo ${det.renglones.length} renglones`, det.html)
    rs = det.renglones.map((r) => {
      if (esRenglonDe(r, delPedido)) return hormigon(r)
      const a = agregados.find((e) => esRenglonDe(r, e.x.art))!
      return conCosto(conCantidad(r, a.x.cantidad), a.precio)
    })
    const hh = rs.find((r) => esRenglonDe(r, delPedido))!
    if (!((numeroZomatik(hh.costo) ?? 0) > 0)) throw dato(msjSinPrecio(d.articuloNombre || hh.nombreArticulo))
  }
  const delHormigon = rs.find((r) => esRenglonDe(r, delPedido))!
  const precioDe = (x: ExtraNp) => agregados.find((a) => a.x.paso === x.paso)?.precio ?? null
  const extra = { precio: numeroZomatik(delHormigon.costo), lista: { codigo: ll.lista.codigo, nombre: ll.lista.nombre }, ...resultadoExtras(d, (x) => x.cantidad, precioDe) }

  // Número: sucursal REBUCRET justo antes, y tiene que ser de su serie (23.3 a y b)
  await marcar("numero")
  const numero = await numeroRebucret(nav, comp, azar)

  // Grabar: sucursal REBUCRET de nuevo, con lo mínimo entre medio
  await marcar("grabar")
  alGrabar()
  await aRebucret(nav)
  const { cuerpo, tipo } = cuerpoGrabar(f.orden, { ...valores, numero, pedidos_unico: c.pedidos_unico, pedidos: c.pedidos || "0" }, det, rs, boundary)
  const g = await nav.post("grabar_pedidos.php?codigo=0", cuerpo, tipo)
  const no = rechazo(g)

  // Confirmar en el listado de REBUCRET por número y la marca (23.3 c)
  await marcar("verificar")
  await aRebucret(nav)
  const x = await porNumero(nav, numero)
  if (x) {
    const a = await abrir(nav, x.codigo)
    if (a.form && tieneMarca(a.form.campos.observaciones, d.marca)) return { estado: "ok", mensaje: null, numero: numeroCompleto(comp, numero), codigo: x.codigo, sucursal: SUCURSAL_REBUCRET, paso: "verificar", grabado: true, ...extra }
  }
  const otra = await dondeQuedo(nav, d, o.hoy, latir)
  if (otra.estado === "esta") return { ...encontrada(otra, "verificar"), ...extra }
  if (otra.estado === "dudosa") return dudosa(otra, "verificar")
  if (no) return { estado: "error", mensaje: `Zomatik no aceptó la NP: ${no}`, paso: "grabar", reintentar: false, grabado: false, recorte: respuestaGrabar(g) }
  return { estado: "revisar", mensaje: `Zomatik grabó pero la NP ${numeroCompleto(comp, numero)} no aparece con la marca. Revisala en Zomatik.`, paso: "verificar", grabado: true, recorte: respuestaGrabar(g) }
}

async function deProyecto(nav: NavegadorNp, d: DatosNp, o: OpcionesRobot, azar: () => number, boundary: string, marcar: (p: string) => Promise<void>, alGrabar: () => void, latir: () => Promise<void>): Promise<ResultadoNp> {
  await marcar("material")
  await aRebucret(nav)
  const mat = await nav.get(`modificar_pedidos.php?proyecto=${d.proyectoCodigo}&tipo=1`)
  const f = camposFormulario(mat.html, /frm_pedido|grabar_pedidos/i)
  if (!f) throw formato("no se abrió el MATERIAL del proyecto")
  const falta = faltanCampos(f.campos, ["pedidos_unico", "idcliente", "idvendedor", "deposito", "fecha_entrega", "observaciones", "comprobante"])
  if (falta.length) throw formato(`faltan ${falta.join(", ")}`)
  if (!/^grabar_pedidos\.php\?codigo=0$/i.test(f.action || "")) throw formato("el MATERIAL graba en otro lado")
  if (String(f.campos.idcliente) !== String(d.clienteCodigo)) throw dato("El proyecto es de otro cliente en Zomatik: elegí otro proyecto.")
  // Vendedor: el de quien programa; si no tiene, el que trae el proyecto
  if (!d.vendedorId && (!f.campos.idvendedor || f.campos.idvendedor === "0")) throw dato(SIN_VENDEDOR)

  const obsProyecto = (f.campos.observaciones || "").trim()
  // Como el MATERIAL del navegador (16/11, NP 0001-00001192): proyecto y tipo=1 (ocultos) y origen 3 (Proyecto). Se
  // ponen igual por si la página los trae vacíos o marcados por JavaScript. El comprobante queda el del formulario; el
  // número NO (trae el del proyecto): se pide antes de grabar, como GetNumeroFactura() al cargar la página.
  const valores: Record<string, string> = {
    proyecto: String(d.proyectoCodigo), tipo: "1", origen: "3",
    deposito: String(d.deposito), fecha_entrega: d.fecha, observaciones_entrega: d.entrega,
    observaciones: obsProyecto ? `${obsProyecto} - ${d.marca}` : d.marca,
    ...(d.vendedorId ? { idvendedor: String(d.vendedorId), vendedor: d.vendedorNombre || "", vendedor_manual: "1" } : {}),
  }
  const c = { ...f.campos, ...valores }
  const base: [string, string][] = [["fcliente", c.idcliente], ["facopio", ""], ["forigen", "3"], ["flista", c.idlista || "0"]]

  // Continuar: trae el renglón del proyecto con lo disponible (23.2)
  await marcar("continuar")
  let det = await manage(nav, c, base, d.proyectoCodigo, azar)
  let rs = det.renglones
  const delPedido = { codigo: d.articuloCodigo, nombre: d.articuloNombre }
  const mio = rs.filter((r) => esRenglonDe(r, delPedido))
  if (mio.length !== 1) {
    const hay = rs.map((r) => r.articulo).filter(Boolean).join(", ")
    throw dato(`El proyecto no tiene la fórmula del pedido${d.articuloNombre ? ` (${d.articuloNombre})` : ""}${hay ? `; tiene: ${hay}` : ""}.`)
  }
  const disponible = numeroZomatik(mio[0].cantidad)
  if (disponible !== null && d.m3 > disponible + 0.001)
    return { estado: "error", mensaje: `Al proyecto le quedan ${cantidadTexto(disponible).replace(".", ",")} m³ y el pedido es de ${cantidadTexto(d.m3).replace(".", ",")} m³. Bajá los m³ o mandá el resto a una NP nueva.`, paso: "continuar", disponible, reintentar: false }
  // Fibra (spec 2026-11-25) y bombeo (spec 2026-12-02): van los renglones DEL PROYECTO, con su precio. Si el proyecto
  // no tiene alguno, no se agrega de la lista (a confirmar si Zomatik lo deja en una NP de proyecto): la NP queda en
  // error con el motivo. Si le queda menos que lo del pedido, también
  const extras = extrasDe(d)
  for (const x of extras) {
    const del = renglonesDeExtra(rs, x)
    if (del.length !== 1) throw dato(x.proyectoSin())
    const queda = numeroZomatik(del[0].cantidad)
    if (queda !== null && x.cantidad > queda + 0.001) return { estado: "error", mensaje: x.proyectoPoco(queda), paso: "continuar", disponible, reintentar: false }
  }
  const extraDe = (r: Renglon) => extras.find((x) => renglonesDeExtra(rs, x).includes(r)) ?? null
  const seQueda = (r: Renglon) => esRenglonDe(r, delPedido) || !!extraDe(r)

  // Los otros renglones del proyecto no van en la NP del día
  for (const otro of rs.filter((r) => !seQueda(r))) {
    if (!otro.borrar) throw formato("un renglón del proyecto no se puede sacar")
    await marcar("sacar_renglon")
    det = await manage(nav, c, [...base.slice(0, 3), ["fparam", fparamDe(rs)], ["fborrar", otro.borrar]], d.proyectoCodigo, azar)
    rs = det.renglones
  }
  const elegido = rs.filter((r) => esRenglonDe(r, delPedido))
  if (elegido.length !== 1 || extras.some((x) => renglonesDeExtra(rs, x).length !== 1) || rs.length !== 1 + extras.length) throw formato("el detalle del proyecto quedó raro", det.html)
  // El precio lo pone el proyecto: el renglón no se toca (solo se anota para mostrarlo)
  rs = rs.map((r) => (r === elegido[0] ? conCantidad(r, d.m3) : conCantidad(r, extraDe(r)!.cantidad)))
  const precioProyecto = numeroZomatik(elegido[0].costo)
  const fibraProy = resultadoExtras(d, (x) => x.cantidad, (x) => numeroZomatik(renglonesDeExtra(rs, x)[0]?.costo ?? ""))

  // El número: el campo trae el del PROYECTO (0001-00000030); el navegador lo pisa al cargar la página con
  // GetNumeroFactura() (_getnumerofactura.php con el comprobante del formulario). Grabado con el del proyecto, Zomatik
  // lo descartaba sin avisar (12 al 16/11, proyecto 576). Igual que en la NP nueva: REBUCRET justo antes y de su serie.
  const comp = c.comprobante
  if (comp !== "15" && comp !== "16") throw formato(`el MATERIAL trae el comprobante "${comp ?? ""}"`, mat.html)
  await marcar("numero")
  const numero = await numeroRebucret(nav, comp, azar)

  // Lo que controla validar() del navegador: si no pasa, el navegador no grabaría (no se manda nada)
  const noPasa = noPasaValidar({ ...c, numero })
  if (noPasa.length) throw formato(`el MATERIAL no pasa la validación de Zomatik: ${noPasa.join(", ")}`, mat.html)

  await marcar("grabar")
  alGrabar()
  await aRebucret(nav)
  const { cuerpo, tipo } = cuerpoGrabar(f.orden, { ...valores, numero }, det, rs, boundary)
  const g = await nav.post("grabar_pedidos.php?codigo=0", cuerpo, tipo)
  const no = rechazo(g)

  // El número lo asigna Zomatik al grabar: se busca por la marca entre las NP de hoy del cliente
  await marcar("verificar")
  const x = await dondeQuedo(nav, d, o.hoy, latir)
  if (x.estado === "esta") return { ...encontrada(x, "verificar", disponible), precioProyecto, ...fibraProy }
  if (x.estado === "dudosa") return dudosa(x, "verificar", disponible)
  if (no) return { estado: "error", mensaje: `Zomatik no aceptó la NP: ${no}`, paso: "grabar", disponible, reintentar: false, grabado: false, recorte: respuestaGrabar(g) }
  // Zomatik no dijo que no, pero la NP no está: lo que respondió queda en Actividad para saber qué pasó
  const como = fueAlListado(g) ? "" : ` Zomatik respondió HTTP ${g.status}${g.location ? ` (a ${g.location})` : ""} en vez de ir al listado; la respuesta quedó en Actividad.`
  return { estado: "revisar", mensaje: `Se mandó Grabar pero la NP del proyecto no aparece con la marca.${como} Revisala en Zomatik.`, paso: "verificar", disponible, grabado: true, recorte: respuestaGrabar(g) }
}

/** ¿La NP nueva lleva algún precio puesto a mano? (el del hormigón o el de un renglón extra, D9) */
const hayPrecioManual = (d: DatosNp) => precioValido(d.precioM3) || extrasDe(d).some((x) => x.precioManual !== null)

/**
 * Después de una NP nueva "ok" con precio puesto (del hormigón o de un renglón extra, D9 de
 * 2026-12-09-np-sp-precio-items): se abre la NP UNA vez y se mira el costo de cada renglón grabado (como `vaciarNp`, con
 * `detalleGrabado`). Si alguno no es el que se mandó, o no se puede leer, la NP queda "ok" igual (está en Zomatik y se
 * autoriza) con un mensaje SIN montos; los montos van en `precioGrabado` y `controlExtras` (Actividad y el aviso).
 */
async function controlarPrecio(nav: NavegadorNp, r: ResultadoNp, d: DatosNp, azar: () => number): Promise<ResultadoNp> {
  const conH = precioValido(d.precioM3)
  const manuales = extrasDe(d).filter((x) => x.precioManual !== null)
  const c = await costosGrabados(nav, r.codigo as number, d, manuales, azar)
  const controlExtras = manuales.map((x, i) => ({ paso: x.paso, mandado: x.precioManual as number, grabado: c.leido ? c.extras[i] : null }))
  const conExtras = manuales.length ? { controlExtras } : {}
  if (!c.leido) return { ...r, mensaje: MSJ_PRECIO_SIN_CONTROL, precioControl: "sin_control", precioGrabado: null, ...conExtras }
  const igual = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 0.005
  const distinto = (conH && !igual(c.hormigon, d.precioM3 as number)) || controlExtras.some((e) => !igual(e.grabado, e.mandado))
  // Sin precio puesto en el hormigón (solo extras): el del hormigón es el que quedó (el de la lista), para congelarlo
  const precio = r.precio ?? c.hormigon
  return { ...r, precio, ...(distinto ? { mensaje: MSJ_PRECIO_DISTINTO } : {}), precioControl: distinto ? "distinto" : "ok", precioGrabado: c.hormigon, ...conExtras }
}

/**
 * La cantidad de cada renglón extra (fibra, bombeo) en la NP grabada, en el orden de `arts`: 0 si no lo tiene; null si
 * no se pudo leer (o está repetido). Se abre la NP una sola vez. Nunca tira.
 */
async function cantidadesGrabadas(nav: NavegadorNp, codigo: number, arts: { codigo: number; nombre: string }[], azar: () => number): Promise<(number | null)[]> {
  try {
    const a = await abrir(nav, codigo)
    if (!a.form) return arts.map(() => null)
    const c = a.form.campos
    const base: [string, string][] = [["fcliente", c.idcliente || "0"], ["facopio", c.acopio ?? ""], ["forigen", (c.origen as string) || "1"]]
    const leido = await detalleGrabado(nav, a, base, Number(c.proyecto || 0) || null, azar)
    if (!leido.valido) return arts.map(() => null)
    return arts.map((art) => {
      const fs = leido.renglones.filter((x) => esRenglonDe(x, art))
      if (fs.length > 1) return null
      return fs.length ? numeroZomatik(fs[0].cantidad) : 0
    })
  } catch {
    return arts.map(() => null)
  }
}

/**
 * El costo grabado del hormigón y de esos renglones extra, abriendo la NP una sola vez (D9). `leido` false si no se pudo
 * leer el detalle o el hormigón no está una sola vez; un extra que no está (o está repetido) da null.
 */
async function costosGrabados(nav: NavegadorNp, codigo: number, d: DatosNp, extras: ExtraNp[], azar: () => number): Promise<{ leido: boolean; hormigon: number | null; extras: (number | null)[] }> {
  const nada = { leido: false, hormigon: null, extras: extras.map(() => null) }
  try {
    const a = await abrir(nav, codigo)
    if (!a.form) return nada
    const c = a.form.campos
    const base: [string, string][] = [["fcliente", c.idcliente || "0"], ["facopio", c.acopio ?? ""], ["forigen", (c.origen as string) || "1"]]
    const leido = await detalleGrabado(nav, a, base, null, azar)
    const mios = leido.renglones.filter((x) => esRenglonDe(x, { codigo: d.articuloCodigo, nombre: d.articuloNombre }))
    if (!leido.valido || mios.length !== 1) return nada
    return {
      leido: true,
      hormigon: numeroZomatik(mios[0].costo),
      extras: extras.map((x) => {
        const rs = renglonesDeExtra(leido.renglones.filter((r) => r !== mios[0]), x)
        return rs.length === 1 ? numeroZomatik(rs[0].costo) : null
      }),
    }
  } catch {
    return nada
  }
}

/** El costo grabado del renglón del hormigón (sin precio puesto: el de la lista, para congelarlo y para Actividad). */
async function costoGrabado(nav: NavegadorNp, codigo: number, d: DatosNp, azar: () => number): Promise<{ leido: boolean; costo: number | null }> {
  const c = await costosGrabados(nav, codigo, d, [], azar)
  return { leido: c.leido, costo: c.hormigon }
}

// ---------------------------------------------------------------------------
// Vaciar (pedido cancelado, 23.4)
// ---------------------------------------------------------------------------

/** Los renglones GRABADOS de una NP abierta: los de la página o, si la página no los trae (los carga por JS), los que
 *  devuelve manage_pedidos.php con los datos de esa página (pedidos=N y su pedidos_unico), como hace el navegador. */
async function detalleGrabado(nav: NavegadorNp, pag: { html: string; form: ReturnType<typeof camposFormulario>; renglones: Renglon[] }, base: [string, string][], proyecto: number | null, azar: () => number): Promise<{ renglones: Renglon[]; det: Detalle | null; valido: boolean; total: number | null }> {
  if (pag.renglones.length || !pag.form) return { renglones: pag.renglones, det: null, valido: pag.renglones.length > 0, total: null }
  const det = await manage(nav, pag.form.campos, [...base, ["flista", pag.form.campos.idlista || "0"]], proyecto, azar)
  // "Cargó bien" = es la tabla del detalle (cabecera y #totalcosto): solo así "sin renglones" quiere decir algo
  return { renglones: det.renglones, det, valido: esDetalle(det.html), total: totalDetalle(det.html) }
}

/**
 * Vaciar una NP ya grabada (23.4). La página de la NP abierta NO trae los renglones en el HTML (el navegador los carga
 * después, con manage_pedidos.php): por eso, el 28/10, el robot vio "sin renglones" y dio por vaciada la NP2
 * 0001-00002086 sin borrar ni grabar nada. Ahora:
 *   1. Lo que vale es lo GRABADO en Zomatik: el total de la NP en el listado (y los renglones de la página o del detalle).
 *   2. El detalle se carga como lo hace la página (manage_pedidos.php con los datos de la NP abierta: pedidos=N y su
 *      pedidos_unico), se borra cada renglón con el tacho (fborrar) y se graba con fparam vacío, sin campos de renglón.
 *   3. Después de grabar se vuelve a abrir la NP y a mirar el listado: vaciada SOLO si no hay renglones y el total es 0.
 *      Si no, "revisar" con un recorte de la respuesta (lo avisa quien llama a los gerenciales).
 */
export async function vaciarNp(nav: NavegadorNp, d: DatosVaciar, o: OpcionesRobot): Promise<ResultadoVaciar> {
  const azar = o.azar || (() => Math.floor(Math.random() * 345343))
  const boundary = o.boundary || `----rebucret${Date.now().toString(36)}`
  let paso = "abrir"
  const marcar = async (p: string) => {
    paso = p
    await o.alPaso?.(p)
  }
  /** Total grabado de la NP según el listado de REBUCRET (null si no aparece o no trae el total). */
  const totalGrabado = async (): Promise<number | null> => {
    if (!d.numero) return null
    await aRebucret(nav)
    const l = await listado(nav, { bus_numero: numeroNormalizado(d.numero) || d.numero }, SUCURSAL_REBUCRET)
    if (l.sucursalPagina !== SUCURSAL_REBUCRET) return null
    const f = l.filas.find((x) => x.codigo === d.codigo)
    return f ? f.total : null
  }
  try {
    if (!Number.isInteger(d.codigo) || d.codigo <= 0) return { estado: "revisar", mensaje: "No se sabe el código de la NP en Zomatik: vaciala a mano.", paso }
    if (!d.numero) return { estado: "revisar", mensaje: "No se sabe el número de la NP: vaciala a mano.", paso }
    await marcar("abrir")
    const a = await abrir(nav, d.codigo)
    if (!a.form) throw formato("no se abrió la NP", a.html)
    if (!tieneMarca(a.form.campos.observaciones, d.marca)) return { estado: "revisar", mensaje: "La NP no tiene la marca del sistema: no se toca. Revisala en Zomatik.", paso }
    const accion = a.form.action || ""
    // Tiene que grabar sobre ESTA NP (nunca codigo=0, que sería una NP nueva)
    if (accion.toLowerCase() !== `grabar_pedidos.php?codigo=${d.codigo}`) throw formato("la NP graba en otro lado", a.html)
    await marcar("total")
    const antes = await totalGrabado()
    const c = a.form.campos
    // La página tiene que ser de ESTA NP (hidden "pedidos" = su código): si no, el detalle y el tacho irían a otra
    if (String(c.pedidos || "") !== String(d.codigo)) throw formato("la página abierta no es de esta NP", a.html)
    const proyecto = Number(c.proyecto || 0) || null
    const base: [string, string][] = [["fcliente", c.idcliente || "0"], ["facopio", c.acopio ?? ""], ["forigen", (c.origen as string) || "1"]]
    // El detalle: el de la página, o el que la página carga por JS (manage_pedidos.php con pedidos=N y su pedidos_unico)
    await marcar("detalle")
    const leido = await detalleGrabado(nav, a, base, proyecto, azar)
    let det: Detalle | null = leido.det
    let rs = leido.renglones
    // Sin montos en el mensaje (llega a zomatik_np.mensaje y a la pantalla): el total va aparte
    if (!leido.valido && !rs.length) return { estado: "revisar", mensaje: "No se pudo leer el detalle de la NP. No se tocó: vaciala a mano.", paso, recorte: recorte(det?.html || a.html), totalAntes: antes }
    // ¿Ya está vacía en Zomatik? (un grabar anterior llegó): el detalle cargó bien, sin renglones, y el listado da 0
    if (!rs.length && antes === 0 && (leido.total === null || leido.total === 0)) return { estado: "vaciada", mensaje: null, paso }
    if (!rs.length) return { estado: "revisar", mensaje: `El detalle de la NP no tiene renglones pero en Zomatik ${antes === null ? "no se pudo leer el total" : "el total no es 0"}. No se tocó: revisala a mano.`, paso, recorte: recorte(det?.html || a.html), totalAntes: antes }
    for (const r of [...rs]) {
      if (String(c.pedidos || "") !== String(d.codigo)) throw formato("la página abierta no es de esta NP", a.html)
      if (!r.borrar) throw formato("un renglón no tiene el tacho", det?.html || a.html)
      await marcar("borrar_renglon")
      det = await manage(nav, c, [...base, ["fparam", fparamDe(rs)], ["fborrar", r.borrar]], proyecto, azar)
      rs = det.renglones
    }
    if (rs.length) throw formato("quedaron renglones después de borrar", det?.html)
    await marcar("grabar")
    await aRebucret(nav)
    // fparam vacío y SIN los campos del renglón viejo (si se mandan, el renglón revive)
    const { cuerpo, tipo } = cuerpoGrabar(a.form.orden, {}, det, [], boundary)
    const g = await nav.post(accion, cuerpo, tipo)
    const no = rechazo(g)
    // Comprobar en Zomatik: se vuelve a abrir la NP (página nueva, su propio pedidos_unico), se cargan sus renglones como
    // lo hace la página y se mira el total del listado. Vaciada SOLO sin renglones y con total 0.
    await marcar("verificar")
    const v = await abrir(nav, d.codigo)
    const esLaMisma = !!v.form && String(v.form.campos.pedidos || "") === String(d.codigo)
    const quedan = esLaMisma ? await detalleGrabado(nav, v, [["fcliente", v.form!.campos.idcliente || "0"], ["facopio", v.form!.campos.acopio ?? ""], ["forigen", (v.form!.campos.origen as string) || "1"]], proyecto, azar) : null
    const despues = await totalGrabado()
    // Vaciada SOLO si el detalle cargó bien y no tiene renglones; el total 0 (listado y #totalcosto) es una confirmación más
    if (quedan && quedan.valido && !quedan.renglones.length && despues === 0 && (quedan.total === null || quedan.total === 0)) return { estado: "vaciada", mensaje: null, paso }
    if (no) return { estado: "error", mensaje: `Zomatik no dejó vaciar la NP: ${no}`, paso, recorte: recorte(g.html) }
    return {
      estado: "revisar",
      mensaje: `Se grabó pero la NP no quedó vacía en Zomatik (${quedan ? `${quedan.renglones.length} renglón(es)` : "no se pudo abrir"}). Revisala en Zomatik.`,
      paso,
      totalAntes: antes,
      totalDespues: despues,
      recorte: recorte(quedan?.det?.html || v.html),
    }
  } catch (e) {
    if (e instanceof Corte) return { estado: e.estado === "pendiente" ? "vaciar" : e.estado === "ok" ? "vaciada" : (e.estado as "revisar" | "error"), mensaje: e.message, paso, recorte: e.recorte }
    // Corte de red: queda para vaciar; la próxima vez se abre de nuevo y se mira (vaciar es idempotente)
    return { estado: "vaciar", mensaje: `${mensajeDe(e)}. Se reintenta en 10 min.`, paso }
  }
}

// ---------------------------------------------------------------------------
// Autorizar la NP del sistema (03/11, Bautista: "se autoriza sola en el momento")
// ---------------------------------------------------------------------------

export type ResultadoAutorizar = {
  /** autorizada = la autorizó el robot; ya = ya estaba autorizada; sin_autorizar = no se pudo (se reintenta);
   *  revisar = no tiene nuestra marca (nunca se autoriza: lo mira una persona) */
  estado: "autorizada" | "ya" | "sin_autorizar" | "revisar"
  mensaje: string | null
  recorte?: string
}

/**
 * Autoriza una NP en Zomatik si está "pendiente de autorización" (fila en rojo con el ícono `Autorizar(<codigo>)`, sin
 * REMITO). Sin autorizar no aparece el remito ni sus pendientes. Solo una NP con NUESTRA marca: se abre y se mira antes.
 *   sucursal 18 → listado por número → (ya autorizada: fin) → abrir la NP y ver la marca → el form frm_autorizar del
 *   listado tiene que ser el leído → POST _autorizarpedido.php con autorizar=<codigo> → listado otra vez: sin
 *   "Autorizar(" y con el link REMITO.
 * Nunca tira: lo que no se pueda vuelve como "sin_autorizar" (la NP sigue "ok"; se reintenta en la pasada).
 */
export async function autorizarNp(nav: NavegadorNp, d: { codigo: number; numero: string | null; marca: string }, o: { latir?: () => Promise<void> } = {}): Promise<ResultadoAutorizar> {
  const sin = (m: string, html?: string): ResultadoAutorizar => ({ estado: "sin_autorizar", mensaje: m, ...(html ? { recorte: recorte(html) } : {}) })
  try {
    if (!Number.isInteger(d.codigo) || d.codigo <= 0 || !d.numero) return sin("la NP no tiene código o número de Zomatik")
    const fila = async () => {
      await o.latir?.()
      await aRebucret(nav)
      const l = await listado(nav, { bus_numero: numeroNormalizado(d.numero) || d.numero! }, SUCURSAL_REBUCRET)
      if (l.sucursalPagina !== SUCURSAL_REBUCRET) return { l, a: null, otraSucursal: true }
      return { l, a: autorizacionEnListado(l.html, d.codigo), otraSucursal: false }
    }
    const antes = await fila()
    if (antes.otraSucursal) return sin("el listado de pedidos vino de otra sucursal")
    if (!antes.a) return sin(`no se encontró la ${d.numero} en el listado de pedidos`, antes.l.html)
    if (antes.a.otroAutorizar) return sin("la fila trae el ícono de autorizar de otro código", antes.l.html)
    if (!antes.a.porAutorizar) return antes.a.conRemito ? { estado: "ya", mensaje: null } : sin(MSJ_NI_AUTORIZAR_NI_REMITO, antes.l.html)
    // Solo una NP con nuestra marca
    const np = await abrir(nav, d.codigo)
    if (!np.form) return sin(`no se pudo abrir la ${d.numero}`, np.html)
    if (!tieneMarca(np.form.campos.observaciones, d.marca)) return { estado: "revisar", mensaje: `La ${d.numero} no tiene la marca del sistema: no se autoriza sola. Autorizala a mano si corresponde.` }
    if (!tieneFormAutorizar(antes.l.html)) return sin("Zomatik cambió el formulario de autorizar", antes.l.html)
    await o.latir?.()
    await aRebucret(nav)
    const r = await nav.post(RUTA_AUTORIZAR_NP, bytes(`autorizar=${d.codigo}`), "application/x-www-form-urlencoded")
    const despues = await fila()
    if (!despues.otraSucursal && despues.a && !despues.a.porAutorizar && !despues.a.otroAutorizar && despues.a.conRemito) return { estado: "autorizada", mensaje: null }
    return sin(`Zomatik no la autorizó${rechazo(r) ? ` (${rechazo(r)})` : ""}`, despues.l.html || r.html)
  } catch (e) {
    return sin(mensajeDe(e))
  }
}

// ---------------------------------------------------------------------------
// Ajustar la cantidad de la NP a lo despachado (al finalizar el pedido, antes de la OF y el remito)
// ---------------------------------------------------------------------------

export type DatosAjuste = {
  /** Código de la NP en Zomatik (modificar_pedidos.php?codigo=N) */
  codigo: number
  numero: string | null
  /** La marca de la NP (la que se grabó al generarla): sin ella no se toca */
  marca: string
  articuloCodigo?: number | null
  articuloNombre?: string | null
  /** Lo que el sistema cree que tiene la NP (zomatik_np.m3): Zomatik tiene que decir lo mismo */
  m3Np: number
  /** La cantidad que tiene que quedar */
  objetivo: number
  /** Hubo un Grabar que pudo llegar (corte en grabar_np / verificar_np): primero se relee la NP */
  cortado: boolean
  /** NP traída de Zomatik (sin nuestra marca): se reconoce por su número y su cliente (esLaNpTraida) */
  traida?: { clienteCodigo: number; numero: string; comprobante: "15" | "16" }
  /**
   * El artículo de la fibra (spec 2026-11-25): con esto el robot acepta, además del hormigón, UN renglón de fibra.
   * `kgNp`: lo que el sistema cree que tiene (`zomatik_np.fibra_kg`; null = sin fibra). `kgObjetivo`: lo que tiene que
   * quedar (null = la fibra no se toca). Si la fibra no se puede poner (no está el renglón, cambió en Zomatik o queda
   * fuera del tope), el hormigón se ajusta igual y vuelve `fibraAviso`. Sin esto, UN renglón (como siempre).
   */
  fibra?: { codigo: number; nombre: string; kgNp: number | null; kgObjetivo: number | null } | null
  /**
   * Los artículos del bombeo (spec 2026-12-02, 6.5): con esto el robot acepta, además, UN renglón de cada uno. `cantNp`:
   * lo que el sistema cree que tiene (`zomatik_np.bombeo_m3` / `bomba_unidades` / `bomba_pluma_unidades`; null = el
   * sistema no lo puso).
   * `objetivo`: lo que tiene que quedar (null = no se toca: NP traída o de antes, o el bombeo no es nuestro). Si no se
   * puede poner, el hormigón se ajusta igual y vuelve `serviciosAviso`.
   */
  servicios?: ServicioAjuste[] | null
  /**
   * Agregar el bombeo (2026-12-15): el intento anterior se cortó mientras agregaba (paso `agregar_*` o `releer_np`, el GET
   * con farticulo). Un renglón para agregar que ya aparece en la NP no se puede saber de quién es: «revisar» sin grabar.
   */
  agregarCortado?: boolean
}

/**
 * Un renglón de bombeo de la NP para el ajuste / la edición. `sinArticulo` (spec 2026-12-09): el pedido lo pide pero la
 * planta no tiene ese artículo configurado (la pluma sin la migración): no se busca en la NP, solo sale el aviso de que
 * la NP no lo tiene.
 * `agregar` (docs/specs/2026-12-15-np-agregar-bombeo.md, 6.1): solo en la edición, en un renglón que el sistema no puso
 * (`cantNp` null) con objetivo > 0 de una NP «agregable»: el código de sistema del artículo y el precio puesto a mano
 * (neto). Si la NP no tiene ese renglón, el robot lo agrega (`farticulo`) en el mismo Grabar.
 */
export type ServicioAjuste = { clave: ClaveServicio; codigo: number; nombre: string; cantNp: number | null; objetivo: number | null; sinArticulo?: boolean; agregar?: { codigoSistema: number; precio: number } | null }

export type ResultadoAjusteNp = {
  /** con_factura = Zomatik no deja editar la NP (no se tocó o no aceptó el Grabar por la factura) */
  estado: "ok" | "con_factura" | "revisar" | "error" | "pendiente"
  mensaje: string | null
  paso: string
  /** La cantidad del renglón que se leyó en Zomatik al empezar */
  leido?: number | null
  totalAntes?: number | null
  totalDespues?: number | null
  /** Por qué se dice que tiene factura (o lo que contestó Zomatik) */
  facturaTexto?: string | null
  /** El número de la factura de la NP, si se leyó en sus comprobantes ("F2 0001-00002455") */
  facturaNumero?: string | null
  /** Zomatik ya tenía la cantidad nueva: no se grabó nada */
  yaEstaba?: boolean
  grabado?: boolean
  recorte?: string
  /** Con "ok" y fibra: los kg de fibra que quedaron en la NP según Zomatik (0 = sin fibra). */
  fibraKg?: number | null
  /** Con "ok": la fibra no se pudo poner como se quería (el hormigón sí quedó). Sin montos. */
  fibraAviso?: string | null
  /** Con "ok" y bombeo: lo que quedó en cada renglón de bombeo según Zomatik (0 = sin el renglón). */
  servicios?: { clave: ClaveServicio; cantidad: number }[]
  /** Con "ok": el bombeo no se pudo poner como se quería (el hormigón sí quedó). Sin montos. */
  serviciosAviso?: string | null
  /** Con "ok" y renglones para agregar: los que quedaron agregados en la NP (2026-12-15-np-agregar-bombeo, 6.2). */
  agregados?: ClaveServicio[]
  /**
   * Con "ok": la fila de la NP en el listado (la que se leyó al verificar) tiene el ícono Autorizar (solo lectura,
   * `autorizacionEnListado`). null = no se pudo saber. La autoriza la pasada de siempre (spec 2026-11-18, 5.2 paso 5).
   */
  porAutorizar?: boolean | null
}

/** El total del listado no quedó en proporción después de grabar (SIN montos: el mensaje llega a la pantalla). */
export const msjTotalNoCerro = (m3: number) => `Zomatik grabó la NP en ${m3Texto(m3)} m³ pero el total no cerró: revisala.`

/**
 * Los totales del listado leídos en un ajuste o una edición, para Actividad y el mail a Bautista (los ven solo los
 * gerenciales). Nunca van al `mensaje` de la fila. null si no se leyó ninguno.
 */
export function totalesDeAjuste(r: { totalAntes?: number | null; totalDespues?: number | null }): Record<string, string> | null {
  const t = (n: number | null | undefined) => (n === null || n === undefined ? "sin dato" : `$ ${Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 })}`)
  if ((r.totalAntes ?? null) === null && (r.totalDespues ?? null) === null) return null
  return { "Total antes": t(r.totalAntes), "Total después": t(r.totalDespues) }
}

export type LecturaAjuste = {
  pagina: Awaited<ReturnType<typeof abrir>>
  form: NonNullable<ReturnType<typeof camposFormulario>>
  accion: string
  renglon: Renglon
  /** Todos los renglones (el del hormigón y, si la NP lleva fibra, el de la fibra), en el orden de la página. */
  renglones: Renglon[]
  /** El renglón de la fibra (null si la NP no lleva) y su cantidad en kg. */
  fibraRenglon: Renglon | null
  fibraCantidad: number | null
  /** Los renglones del bombeo (los de `servicios`, en ese orden): null si la NP no lo tiene; la cantidad (0 sin él). */
  servicios: { clave: ClaveServicio; renglon: Renglon | null; cantidad: number }[]
  det: Detalle | null
  cantidad: number
  fila: { total: number | null; estado: string; porAutorizar: boolean | null } | null
}

/** La fila de la NP en el listado de REBUCRET (null si no aparece o el listado vino de otra sucursal). */
async function filaNp(nav: NavegadorNp, d: { codigo: number; numero: string | null }) {
  if (!d.numero) return null
  await aRebucret(nav)
  const l = await listado(nav, { bus_numero: numeroNormalizado(d.numero) || d.numero }, SUCURSAL_REBUCRET)
  if (l.sucursalPagina !== SUCURSAL_REBUCRET) return null
  const f = l.filas.find((x) => x.codigo === d.codigo)
  return f ? { total: f.total, estado: f.estado, porAutorizar: autorizacionEnListado(l.html, d.codigo)?.porAutorizar ?? null } : null
}

/**
 * Abre la NP para el ajuste (paso `leer_np`): tiene que tener nuestra marca, grabar sobre ESTA NP (nunca codigo=0), ser
 * la página de esta NP (hidden `pedidos` = N) y tener UN renglón, del artículo de la NP, con la cantidad legible. El
 * detalle se carga como la página (manage_pedidos.php con pedidos=N y su pedidos_unico). Lo que no se reconoce: "revisar"
 * (o "error" si la página cambió de forma), sin grabar nada.
 */
export async function leerNpParaAjuste(nav: NavegadorNp, d: Pick<DatosAjuste, "codigo" | "numero" | "marca" | "articuloCodigo" | "articuloNombre" | "traida" | "fibra" | "servicios">, o: { azar?: () => number } = {}): Promise<LecturaAjuste> {
  const azar = o.azar || (() => Math.floor(Math.random() * 345343))
  if (!Number.isInteger(d.codigo) || d.codigo <= 0) throw new Corte("revisar", "No se sabe el código de la NP en Zomatik: ajustala a mano.")
  if (!d.numero) throw new Corte("revisar", "No se sabe el número de la NP: ajustala a mano.")
  await aRebucret(nav)
  const a = await abrir(nav, d.codigo)
  if (!a.form) throw formato("no se abrió la NP", a.html)
  // La NP traída de Zomatik no tiene nuestra marca: se reconoce por su número y su cliente (traer NP, 7.2)
  if (!tieneMarca(a.form.campos.observaciones, d.marca) && !(d.traida && esLaNpTraida(a.form.campos, d.traida))) throw new Corte("revisar", "La NP no tiene la marca del sistema: no se toca. Revisala en Zomatik.")
  const accion = a.form.action || ""
  if (accion.toLowerCase() !== `grabar_pedidos.php?codigo=${d.codigo}`) throw formato("la NP graba en otro lado", a.html)
  const c = a.form.campos
  if (String(c.pedidos || "") !== String(d.codigo)) throw formato("la página abierta no es de esta NP", a.html)
  const proyecto = Number(c.proyecto || 0) || null
  const base: [string, string][] = [["fcliente", c.idcliente || "0"], ["facopio", c.acopio ?? ""], ["forigen", (c.origen as string) || "1"]]
  // El detalle SIEMPRE como lo carga la página (manage_pedidos.php): el botón Grabar (señal de factura) solo viene ahí
  const det = await manage(nav, c, [...base, ["flista", c.idlista || "0"]], proyecto, azar)
  const leido = { det, renglones: det.renglones, valido: esDetalle(det.html) }
  const html = det.html
  if (!leido.valido) throw new Corte("revisar", "No se pudo leer el detalle de la NP. No se tocó: revisala.", false, html)
  // Con fibra (spec 2026-11-25): el del hormigón y el de la fibra; con bombeo (spec 2026-12-02), además uno de cada
  // artículo del bombeo; sin nada de eso, uno solo (como siempre)
  const artF = d.fibra ? { codigo: d.fibra.codigo, nombre: d.fibra.nombre } : null
  const fibras = artF ? leido.renglones.filter((x) => esRenglonDe(x, artF)) : []
  const sv = (d.servicios || []).map((x) => ({ clave: x.clave, nombre: x.nombre, rs: x.sinArticulo ? [] : renglonesDeServicio(leido.renglones.filter((r) => !fibras.includes(r)), x) }))
  const extras = [...fibras, ...sv.flatMap((x) => x.rs)]
  if (fibras.length > 1 || sv.some((x) => x.rs.length > 1) || leido.renglones.length !== 1 + extras.length) throw new Corte("revisar", `La NP tiene ${leido.renglones.length} renglones: no se toca. Revisala en Zomatik.`, false, html)
  const r = leido.renglones.find((x) => !extras.includes(x))!
  const art = { codigo: d.articuloCodigo, nombre: d.articuloNombre }
  if ((art.codigo || art.nombre) && !esRenglonDe(r, art)) throw new Corte("revisar", `El renglón de la NP no es ${d.articuloNombre || "el artículo del pedido"}: no se toca. Revisala en Zomatik.`, false, html)
  const cantidad = numeroZomatik(r.cantidad)
  if (cantidad === null || !(cantidad > 0)) throw new Corte("revisar", "No se pudo leer la cantidad de la NP. No se tocó: revisala.", false, html)
  const fibraRenglon = fibras[0] ?? null
  const fibraCantidad = fibraRenglon ? numeroZomatik(fibraRenglon.cantidad) : artF ? 0 : null
  if (fibraRenglon && (fibraCantidad === null || fibraCantidad < 0)) throw new Corte("revisar", `No se pudo leer la cantidad de ${d.fibra!.nombre} de la NP. No se tocó: revisala.`, false, html)
  const servicios = sv.map((x) => {
    const q = x.rs[0] ? numeroZomatik(x.rs[0].cantidad) : 0
    if (q === null || q < 0) throw new Corte("revisar", `No se pudo leer la cantidad de ${x.nombre} de la NP. No se tocó: revisala.`, false, html)
    return { clave: x.clave, renglon: x.rs[0] ?? null, cantidad: q }
  })
  return { pagina: a, form: a.form, accion, renglon: r, renglones: leido.renglones, fibraRenglon, fibraCantidad, servicios, det: leido.det, cantidad, fila: await filaNp(nav, d) }
}

/** Los comprobantes de la NP (señal B, solo lectura). null si no se pudieron leer: entonces decide solo el detalle. */
async function comprobantesNp(nav: NavegadorNp, codigo: number, azar: () => number): Promise<Comprobantes | null> {
  try {
    const r = await nav.get(`_comprobantes.php?ftarget=pedidos&ftargetid=${codigo}&rnd=${azar()}`)
    return r.status === 200 ? comprobantesDeNp(r.html) : null
  } catch (e) {
    if (esDeRed(e)) throw e // red o sesión: se reintenta todo el ajuste
    return null
  }
}

/**
 * Qué se hace con un renglón extra (fibra o bombeo) al ajustar / editar la NP (spec 2026-11-25 3.5 y 2026-12-02 6.5):
 * la cantidad a poner, o null y el aviso de por qué no (el hormigón se ajusta igual). Con objetivo null no se toca.
 */
function decidirExtra(o: { objetivo: number | null; cantNp: number | null; tiene: number; hayRenglon: boolean; fueraDeTope?: string | null; noEsta: string; cambio: string }): { poner: number | null; aviso: string | null } {
  if (o.objetivo === null) return { poner: null, aviso: null }
  const q = Math.max(0, o.objetivo)
  const igual = (a: number, b: number) => Math.abs(a - b) <= TOL_AJUSTE
  if (q > 0 && o.fueraDeTope) return { poner: null, aviso: o.fueraDeTope }
  if (!o.hayRenglon) return { poner: null, aviso: q > 0 ? o.noEsta : null }
  if (o.cantNp !== null && !igual(o.tiene, o.cantNp) && !igual(o.tiene, q)) return { poner: null, aviso: o.cambio }
  return { poner: q, aviso: null }
}

/**
 * Pone la cantidad de la NP en `objetivo` (achicar o agrandar). Editar es ABSOLUTO (se pone la cantidad, no "restar
 * 20"): reintentar después de un corte es seguro, pero primero se relee (4.3).
 *   leer_np       → la NP con la marca, un renglón; la cantidad tiene que ser la del sistema (si no, "revisar").
 *                   Cortado antes: ya en `objetivo` → ok sin grabar; en la de antes → se vuelve a editar; otra → revisar.
 *   leer_factura  → 15.1: si Zomatik no deja editarla, "con_factura" y no se toca. Si no se puede saber, "revisar".
 *   editar_detalle, grabar_np (quien llama lo guarda ANTES de mandar) → Grabar sobre esta NP con el renglón y fparam.
 *   verificar_np  → abrir otra vez: un renglón en `objetivo`, la marca, y el total del listado en proporción.
 */
export async function ajustarCantidadNp(nav: NavegadorNp, d: DatosAjuste, o: OpcionesRobot): Promise<ResultadoAjusteNp> {
  const azar = o.azar || (() => Math.floor(Math.random() * 345343))
  const boundary = o.boundary || `----rebucret${Date.now().toString(36)}`
  let paso = "leer_np"
  let grabado = false
  const marcar = async (p: string) => {
    paso = p
    await o.alPaso?.(p)
  }
  const igual = (a: number, b: number) => Math.abs(a - b) <= TOL_AJUSTE
  const fb = d.fibra ?? null
  const svs = d.servicios ?? []
  /** Los kg que se ponen en el renglón de la fibra (null = la fibra no se toca). Se decide al leer la NP. */
  let kgPoner: number | null = null
  /** Por qué la fibra no se puso como se quería (el hormigón se ajusta igual). */
  let fibraAviso: string | null = null
  /** Lo mismo para cada renglón del bombeo (spec 2026-12-02, 6.5): la cantidad a poner (null = no se toca) y los avisos. */
  const svPoner = new Map<string, number>()
  const svAvisos: string[] = []
  /** Los renglones del bombeo que la NP no tiene y se agregan (2026-12-15-np-agregar-bombeo, 6.2) y los que ya estaban
   *  cargados a mano (D8: no se agregan ni se tocan). */
  const aAgregar: ServicioAjuste[] = []
  const aMano = new Set<string>()
  const cantSv = (x: { servicios?: LecturaAjuste["servicios"] }, clave: string) => x.servicios?.find((s) => s.clave === clave)?.cantidad ?? 0
  /** ¿La lectura ya está en el objetivo? (el hormigón y, si se pone, la fibra y el bombeo; sin renglón = 0; nada por agregar) */
  const enObjetivo = (x: { cantidad: number; fibraCantidad: number | null; servicios?: LecturaAjuste["servicios"] }) =>
    !aAgregar.length && igual(x.cantidad, d.objetivo) && (kgPoner === null || igual(x.fibraCantidad ?? 0, kgPoner)) && [...svPoner].every(([k, q]) => igual(cantSv(x, k), q))
  const conAgregar = svs.some((s) => !!s.agregar)
  /** Lo agregado que se leyó (para guardarlo aunque la verificación termine en «revisar», 2026-12-15). */
  const deAgregados = (x: { servicios?: LecturaAjuste["servicios"] } | null) =>
    x && conAgregar ? { servicios: svs.map((s) => ({ clave: s.clave, cantidad: cantSv(x, s.clave) })), agregados: svs.filter((s) => !!s.agregar && !aMano.has(s.clave) && cantSv(x, s.clave) > TOL_AJUSTE).map((s) => s.clave) } : {}
  const conFibraRes = (x: { fibraCantidad: number | null; servicios?: LecturaAjuste["servicios"] }) => ({
    ...(fb ? { fibraKg: x.fibraCantidad ?? 0, fibraAviso } : {}),
    ...(svs.length ? { servicios: svs.map((s) => ({ clave: s.clave, cantidad: cantSv(x, s.clave) })), serviciosAviso: svAvisos.length ? svAvisos.join(" ") : null } : {}),
    // Los agregados: los renglones para agregar que la NP tiene ahora (salvo los que ya estaban cargados a mano)
    ...(conAgregar ? { agregados: svs.filter((s) => !!s.agregar && !aMano.has(s.clave) && cantSv(x, s.clave) > TOL_AJUSTE).map((s) => s.clave) } : {}),
  })
  let leidoAntes: number | null = null
  try {
    if (!(d.objetivo > 0)) return { estado: "revisar", mensaje: "La NP quedaría en 0 m³: no se toca (la decide una persona).", paso }
    await marcar("leer_np")
    const l = await leerNpParaAjuste(nav, d, { azar })
    leidoAntes = l.cantidad
    // La fibra (spec 2026-11-25, 3.5): si no se puede poner, no frena el hormigón; queda el aviso
    if (fb && fb.kgObjetivo !== null) {
      const kg = Math.max(0, fb.kgObjetivo)
      const tiene = l.fibraCantidad ?? 0
      const dx = decidirExtra({
        objetivo: kg, cantNp: fb.kgNp, tiene, hayRenglon: !!l.fibraRenglon,
        fueraDeTope: !fibraValida(kg / d.objetivo) ? `${msjFibraFueraDeTope(kg / d.objetivo, FIBRA_MAX_KG_M3)} La fibra de la NP no se tocó.` : null,
        noEsta: `La ${d.numero || "NP"} no tiene el renglón de ${fb.nombre}: la fibra no se tocó (agregala a mano en Zomatik si corresponde).`,
        cambio: `La fibra de la ${d.numero || "NP"} cambió en Zomatik (tiene ${m3Texto(tiene)} kg y el sistema esperaba ${m3Texto(fb.kgNp ?? 0)}): la fibra no se tocó.`,
      })
      kgPoner = dx.poner
      fibraAviso = dx.aviso
    }
    // El bombeo (spec 2026-12-02, 6.5): lo mismo, renglón por renglón (nunca frena el hormigón, D8)
    for (const s of svs) {
      const ls = l.servicios.find((x) => x.clave === s.clave)
      // Agregar el que falta (2026-12-15, 6.2). Ya está y no hubo corte: lo cargó una persona (D8), no se toca. Con corte
      // en el Grabar, el que está es el nuestro que llegó: va al objetivo como siempre
      if (s.agregar && !s.sinArticulo && s.cantNp === null && s.objetivo !== null && s.objetivo > TOL_AJUSTE) {
        if (!ls?.renglon) {
          aAgregar.push(s)
          continue
        }
        if (!d.cortado) {
          // El intento anterior se cortó agregando (C2: el agregar pudo quedar escrito): no es «a mano», no se sabe
          if (d.agregarCortado) throw new Corte("revisar", `Un intento anterior de agregar el bombeo se cortó y la ${d.numero || "NP"} ya tiene ${s.nombre}. No se grabó nada: revisala en Zomatik.`, false, l.det?.html || "")
          aMano.add(s.clave)
          svAvisos.push(msjYaCargadoAMano(d.numero, s.nombre))
          continue
        }
      }
      const tiene = ls?.cantidad ?? 0
      const unidad = unidadServicio(s.clave)
      const dx = decidirExtra({
        objetivo: s.objetivo, cantNp: s.cantNp, tiene, hayRenglon: !!ls?.renglon,
        noEsta: `La ${d.numero || "NP"} no tiene el renglón de ${s.nombre}: el bombeo no se tocó (agregalo a mano en Zomatik si corresponde).`,
        cambio: `${s.nombre} de la ${d.numero || "NP"} cambió en Zomatik (tiene ${m3Texto(tiene)} ${unidad} y el sistema esperaba ${m3Texto(s.cantNp ?? 0)}): el bombeo no se tocó.`,
      })
      if (dx.poner !== null) svPoner.set(s.clave, dx.poner)
      if (dx.aviso) svAvisos.push(dx.aviso)
    }
    // Un corte anterior en el Grabar: lo que dice Zomatik ahora manda
    if (d.cortado && enObjetivo(l)) return { estado: "ok", mensaje: null, paso, leido: l.cantidad, totalDespues: l.fila?.total ?? null, yaEstaba: true, porAutorizar: l.fila?.porAutorizar ?? null, ...conFibraRes(l) }
    if (!igual(l.cantidad, d.m3Np)) return { estado: "revisar", mensaje: msjNpCambio(l.cantidad, d.m3Np), paso, leido: l.cantidad }
    await marcar("leer_factura")
    const f = facturaDeNp({ detalleHtml: l.det?.html ?? null, renglon: l.renglon, filaEstado: l.fila?.estado ?? null, comprobantes: await comprobantesNp(nav, d.codigo, azar) })
    if (f.estado === "con") return { estado: "con_factura", mensaje: null, paso, leido: l.cantidad, facturaTexto: f.motivo, facturaNumero: f.numero ?? null }
    if (f.estado === "contradice") return { estado: "revisar", mensaje: msjFacturaContradice(f.numero || "?"), paso, leido: l.cantidad, facturaTexto: f.motivo, facturaNumero: f.numero ?? null, recorte: recorte(l.det?.html || "") }
    if (f.estado === "no_se_sabe") return { estado: "revisar", mensaje: MSJ_FACTURA_NO_SE_SABE, paso, leido: l.cantidad, facturaTexto: f.motivo, recorte: recorte(l.det?.html || l.pagina.html) }
    // El total grabado de antes (para ver que quedó en proporción): sin la fila del listado no se sigue
    if (!l.fila || l.fila.total === null) return { estado: "revisar", mensaje: `No se encontró la ${d.numero} en el listado de pedidos de REBUCRET. No se tocó: revisala.`, paso, leido: l.cantidad }
    const totalAntes = l.fila.total
    if (enObjetivo(l)) return { estado: "ok", mensaje: null, paso, leido: l.cantidad, totalAntes, totalDespues: totalAntes, yaEstaba: true, porAutorizar: l.fila.porAutorizar, ...conFibraRes(l) }

    await marcar("decidir")
    // Agregar el bombeo que falta (2026-12-15-np-agregar-bombeo, 6.2, captura C1): como "agregar artículo" del navegador,
    // `manage_pedidos.php` de ESTA NP (pedidos=N y su pedidos_unico) con los renglones de antes en fparam y el código de
    // sistema en `farticulo`. Cada detalle tiene que traer los de antes y UNO nuevo de ese artículo; al nuevo se le pone
    // la cantidad y el precio a mano, y a todos se les vuelve a poner lo que tenían (por si Zomatik rearma el borrador).
    // `lect` es la lectura que se graba (la de recién o, si el agregar no salió, la relectura)
    let lect = l
    let det: Detalle | null = l.det
    let filas: Renglon[] = l.renglones
    /** El renglón nuevo (id del renglón en Zomatik) → el servicio que se agregó y su cantidad. */
    const nuevos = new Map<string, { s: ServicioAjuste; q: number }>()
    if (aAgregar.length) {
      const c = l.form.campos
      const proyecto = Number(c.proyecto || 0) || null
      const baseQ: [string, string][] = [["fcliente", c.idcliente || "0"], ["facopio", c.acopio ?? ""], ["forigen", (c.origen as string) || "1"]]
      /** Lo que tenía cada renglón (cantidad y costo, en el renglón y en sus campos), tal cual. */
      const comoEn = (r: Renglon, de: Renglon): Renglon => {
        const val = new Map(de.campos.filter((x) => /^(costo|cantidad)\d+$/i.test(x.nombre)).map((x) => [x.nombre.toLowerCase(), x.valor]))
        return { ...r, costo: de.costo, cantidad: de.cantidad, campos: r.campos.map((x) => (val.has(x.nombre.toLowerCase()) ? { ...x, valor: val.get(x.nombre.toLowerCase())! } : x)) }
      }
      let bien = true
      for (const s of aAgregar) {
        await marcar(`agregar_${s.clave}`)
        let nuevo: Detalle
        try {
          nuevo = await manage(nav, c, [...baseQ, ["fparam", fparamDe(filas)], ["farticulo", String(s.agregar!.codigoSistema)], ["flista", c.idlista || "0"]], proyecto, azar)
        } catch (e) {
          if (!(e instanceof Corte)) throw e // red o sesión: se reintenta todo (antes de Grabar)
          bien = false
          break
        }
        const ids = new Set(filas.map((r) => r.codigo))
        const sumados = nuevo.renglones.filter((r) => !ids.has(r.codigo))
        if (!esDetalle(nuevo.html) || nuevo.renglones.length !== filas.length + 1 || filas.some((r) => !nuevo.renglones.some((x) => x.codigo === r.codigo)) || sumados.length !== 1 || renglonesDeServicio(sumados, s).length !== 1) {
          bien = false
          break
        }
        nuevos.set(sumados[0].codigo, { s, q: Math.max(0, s.objetivo as number) })
        det = nuevo
        filas = nuevo.renglones.map((r) => {
          const antes = filas.find((x) => x.codigo === r.codigo)
          if (antes) return comoEn(r, antes)
          const n = nuevos.get(r.codigo)!
          return conCosto(conCantidad(r, n.q), n.s.agregar!.precio)
        })
      }
      if (!bien) {
        // No se graba ese detalle: se relee la NP (página nueva). Con renglones de más, el agregar escribió directo en la
        // NP (C2): "revisar" sin grabar. Si no, sigue solo con lo que la NP ya tenía, con el aviso (nunca frena el hormigón)
        await marcar("releer_np")
        let r2: LecturaAjuste
        try {
          r2 = await leerNpParaAjuste(nav, d, { azar })
        } catch (e) {
          if (e instanceof Corte) return { estado: "revisar", mensaje: `No se pudo agregar el bombeo y la NP quedó distinta: ${e.message}`, paso, leido: l.cantidad, recorte: e.recorte }
          throw e
        }
        if (r2.renglones.length !== l.renglones.length) return { estado: "revisar", mensaje: `Al agregar el bombeo la ${d.numero || "NP"} quedó con renglones de más sin grabar. No se grabó nada: revisala en Zomatik.`, paso, leido: l.cantidad, recorte: recorte(r2.det?.html || "") }
        if (!igual(r2.cantidad, l.cantidad)) return { estado: "revisar", mensaje: msjNpCambio(r2.cantidad, d.m3Np), paso, leido: r2.cantidad }
        for (const s of aAgregar) svAvisos.push(msjNoSePudoAgregar(d.numero, s.nombre))
        aAgregar.length = 0
        nuevos.clear()
        lect = r2
        det = r2.det
        filas = r2.renglones
        if (enObjetivo(lect)) return { estado: "ok", mensaje: null, paso, leido: l.cantidad, totalAntes, totalDespues: totalAntes, yaEstaba: true, porAutorizar: l.fila.porAutorizar, ...conFibraRes(lect) }
      }
    }
    await marcar("editar_detalle")
    // El hormigón en el objetivo y, si lleva, la fibra y el bombeo en sus cantidades (los demás campos como están)
    const svDe = (r: Renglon) => lect.servicios.find((x) => !!x.renglon && x.renglon.codigo === r.codigo)
    const rs = filas.map((r) => {
      if (r.codigo === lect.renglon.codigo) return conCantidad(r, d.objetivo)
      if (lect.fibraRenglon && r.codigo === lect.fibraRenglon.codigo && kgPoner !== null) return conCantidad(r, kgPoner)
      const sv = svDe(r)
      return sv && svPoner.has(sv.clave) ? conCantidad(r, svPoner.get(sv.clave)!) : r
    })
    // Para ver que el total quedó en proporción: con un renglón, las cantidades (como siempre); con fibra o bombeo (antes
    // o después de agregar), los subtotales. Sin un costo legible no se puede controlar: no se graba
    const varios = l.renglones.length > 1 || rs.length > 1
    const subAntes = varios ? subtotalRenglones(l.renglones) : l.cantidad
    if (subAntes === null || subtotalRenglones(rs) === null) return { estado: "revisar", mensaje: `No se pudo leer el costo de los renglones de la NP (con ${l.fibraRenglon ? "fibra" : "bombeo"}). No se tocó: revisala.`, paso, leido: l.cantidad, recorte: recorte(det?.html || "") }
    await marcar("grabar_np")
    grabado = true
    await aRebucret(nav)
    const { cuerpo, tipo } = cuerpoGrabar(lect.form.orden, {}, det, rs, boundary)
    const g = await nav.post(lect.accion, cuerpo, tipo)
    const no = rechazo(g)

    // Comprobar en Zomatik: la NP abierta de nuevo (página nueva) con UN renglón en el objetivo y el total en proporción
    await marcar("verificar_np")
    let v: LecturaAjuste | null = null
    try {
      v = await leerNpParaAjuste(nav, d, { azar })
    } catch (e) {
      if (!(e instanceof Corte)) throw e
    }
    // Se agregaba el bombeo y Zomatik dijo que no: no quedó ninguno de los agregados ni cambió el hormigón (si solo se
    // agregaba, el hormigón ya estaba en el objetivo): es el rechazo de siempre (2026-12-15)
    if (v && no && nuevos.size && igual(v.cantidad, l.cantidad) && ![...nuevos.values()].some((n) => cantSv(v!, n.s.clave) > TOL_AJUSTE)) {
      if (rechazoPorFactura(no)) return { estado: "con_factura", mensaje: null, paso: "grabar_np", leido: l.cantidad, facturaTexto: `Zomatik contestó: ${no}`, recorte: recorte(g.html) }
      return { estado: "error", mensaje: msjZomatikNoDejo(no), paso: "grabar_np", leido: l.cantidad, recorte: recorte(g.html) }
    }
    // El hormigón en el objetivo manda; la fibra que no quedó es un aviso (el total se compara con lo que quedó de verdad)
    if (v && igual(v.cantidad, d.objetivo)) {
      if (kgPoner !== null && !igual(v.fibraCantidad ?? 0, kgPoner)) fibraAviso = `Zomatik dejó la fibra de la ${d.numero || "NP"} en ${m3Texto(v.fibraCantidad ?? 0)} kg (se mandaron ${m3Texto(kgPoner)}): revisala.`
      for (const [k, q] of svPoner) {
        const s = svs.find((x) => x.clave === k)!
        if (!igual(cantSv(v, k), q)) svAvisos.push(`Zomatik dejó ${s.nombre} de la ${d.numero || "NP"} en ${m3Texto(cantSv(v, k))} ${unidadServicio(s.clave)} (se mandaron ${m3Texto(q)}): revisala.`)
      }
      // Lo agregado: la cantidad y el costo mandados (sin montos en el aviso; los montos van a Actividad)
      for (const n of nuevos.values()) {
        const sv = v.servicios.find((x) => x.clave === n.s.clave)
        const costo = sv?.renglon ? numeroZomatik(sv.renglon.costo) : null
        if (!sv?.renglon || !igual(sv.cantidad, n.q) || costo === null || Math.abs(costo - n.s.agregar!.precio) > 0.005) svAvisos.push(msjAgregadoDistinto(d.numero, n.s.nombre))
      }
      const despues = v.fila?.total ?? null
      const subDespues = varios ? subtotalRenglones(v.renglones) : d.objetivo
      if (despues !== null && subDespues !== null && totalProporcional(totalAntes, subAntes, despues, subDespues))
        return { estado: "ok", mensaje: null, paso, leido: l.cantidad, totalAntes, totalDespues: despues, grabado: true, porAutorizar: v.fila?.porAutorizar ?? null, ...conFibraRes(v) }
      // Sin montos en el mensaje (lo ve Programación y Despacho): los totales van en totalAntes / totalDespues (Actividad y mail)
      return { estado: "revisar", mensaje: msjTotalNoCerro(d.objetivo), paso, leido: l.cantidad, totalAntes, totalDespues: despues, grabado: true, recorte: recorte(g.html), ...deAgregados(v) }
    }
    if (v && igual(v.cantidad, l.cantidad)) {
      if (no && rechazoPorFactura(no)) return { estado: "con_factura", mensaje: null, paso: "grabar_np", leido: l.cantidad, facturaTexto: `Zomatik contestó: ${no}`, recorte: recorte(g.html) }
      if (no) return { estado: "error", mensaje: msjZomatikNoDejo(no), paso: "grabar_np", leido: l.cantidad, recorte: recorte(g.html) }
      return { estado: "revisar", mensaje: `Se grabó pero la NP sigue en ${m3Texto(l.cantidad)} m³. Revisala en Zomatik.`, paso, leido: l.cantidad, grabado: true, recorte: recorte(g.html), ...deAgregados(v) }
    }
    return {
      estado: "revisar",
      mensaje: `Después de grabar, la NP ${v ? `tiene ${m3Texto(v.cantidad)} m³ (se esperaban ${m3Texto(d.objetivo)})` : "no se pudo leer"}${no ? ` · Zomatik dijo: ${no}` : ""}. Revisala en Zomatik.`,
      paso, leido: l.cantidad, grabado: true, recorte: recorte(g.html), ...deAgregados(v),
    }
  } catch (e) {
    if (e instanceof Corte) return { estado: e.estado === "ok" ? "revisar" : e.estado, mensaje: e.message, paso, leido: leidoAntes, recorte: e.recorte, grabado }
    const m = mensajeDe(e)
    // Red o sesión: antes de Grabar se reintenta; durante o después, el próximo intento relee la NP primero
    if (grabado) return { estado: "pendiente", mensaje: `Se cortó al grabar la NP (${m}). Antes de reintentar se relee en Zomatik.`, paso, grabado: true, leido: leidoAntes }
    return { estado: esDeRed(e) ? "pendiente" : "error", mensaje: m, paso, leido: leidoAntes }
  }
}

// ---------------------------------------------------------------------------
// Control de NP eliminadas a mano en Zomatik (SOLO LECTURA: listado de pedidos de REBUCRET)
// ---------------------------------------------------------------------------

/**
 * Lo que dice una lectura: la NP está, no está (con el listado leído bien y trayendo NP de su serie) o no se pudo saber.
 * Con "ilegible" no se concluye nada.
 */
export type LecturaNp = { estado: "esta" } | { estado: "no_esta" } | { estado: "ilegible"; motivo: string }

export type NpAControlar = { id: string; numero: string; codigo: number | null }

/** ¿La fila del listado es esta NP? Por el código de Zomatik o por el número y el comprobante (NP / NP2). */
function esLaNp(f: FilaPedido, np: NpAControlar): boolean {
  if (np.codigo && f.codigo === np.codigo) return true
  return numeroNormalizado(f.numero) === numeroNormalizado(np.numero) && comprobanteDeNumero(f.numero) === comprobanteDeNumero(np.numero)
}

/**
 * Busca cada NP en el listado de pedidos de REBUCRET, sin escribir nada. Todos los `bus_*` del buscador van en blanco
 * salvo el número y la sucursal (lista blanca). Por cada bloque de 100 números ("0001-000020") se lee el listado con
 * ese número: tiene que venir de REBUCRET, en una sola página, con TODAS las filas de ese bloque y alguna NP de la misma
 * serie y comprobante (si no, "ilegible": también así se nota si `bus_numero` se ignora o filtra distinto). Si la NP no
 * aparece en el bloque, se confirma con su número exacto (todas las filas con ese número): recién si tampoco aparece,
 * "no_esta". Una falla de red o de sesión deja todo lo que falta "ilegible".
 * `seguir`: si devuelve false, no se lee nada más (lo que quede, sin lectura).
 */
export async function buscarNpEnZomatik(nav: NavegadorNp, nps: NpAControlar[], o: { latir?: () => Promise<void>; seguir?: () => boolean } = {}): Promise<Map<string, LecturaNp>> {
  const out = new Map<string, LecturaNp>()
  const bloques = new Map<string, NpAControlar[]>()
  for (const np of nps) {
    const b = bloqueNp(np.numero)
    if (!b || !esSerieRebucret(np.numero)) {
      out.set(np.id, { estado: "ilegible", motivo: "el número no es de la serie de REBUCRET" })
      continue
    }
    bloques.set(b, [...(bloques.get(b) || []), np])
  }
  const ilegibles = (lista: NpAControlar[], motivo: string) => lista.forEach((np) => out.set(np.id, { estado: "ilegible", motivo }))
  /** El listado de REBUCRET con ese número (o "ilegible" con el motivo). */
  const leer = async (numero: string, esDeLaBusqueda: (f: FilaPedido) => boolean): Promise<{ filas: FilaPedido[] } | { motivo: string }> => {
    await o.latir?.()
    await aRebucret(nav)
    const l = await listado(nav, { bus_numero: numero }, SUCURSAL_REBUCRET, true)
    if (l.sucursalPagina !== SUCURSAL_REBUCRET) return { motivo: "el listado de pedidos vino de otra sucursal" }
    if ((l.paginas ?? 1) > 1 || l.paginado) return { motivo: "el listado de pedidos tiene más de una página" }
    if (l.filas.some((f) => !esDeLaBusqueda(f))) return { motivo: `la búsqueda por ${numero} trajo NP de otros números (el filtro no anduvo como se espera)` }
    return { filas: l.filas }
  }
  const lista = [...bloques.entries()]
  for (let i = 0; i < lista.length; i++) {
    const [bloque, deBloque] = lista[i]
    if (o.seguir && !o.seguir()) break
    try {
      const l = await leer(bloque, (f) => bloqueNp(f.numero) === bloque)
      if ("motivo" in l) {
        ilegibles(deBloque, l.motivo)
        continue
      }
      for (const np of deBloque) {
        if (l.filas.some((f) => esLaNp(f, np))) {
          out.set(np.id, { estado: "esta" })
          continue
        }
        // La búsqueda tiene que traer otras NP de la misma serie y comprobante: si no trae ninguna, no se sabe si anduvo
        const comp = comprobanteDeNumero(np.numero)
        const deSerie = l.filas.filter((f) => esSerieRebucret(f.numero) && bloqueNp(f.numero) === bloque && comprobanteDeNumero(f.numero) === comp)
        if (!deSerie.length) {
          out.set(np.id, { estado: "ilegible", motivo: "la búsqueda no trajo NP de esa serie" })
          continue
        }
        // Segunda mirada, por el número exacto
        if (o.seguir && !o.seguir()) {
          out.set(np.id, { estado: "ilegible", motivo: "sin tiempo para la segunda mirada" })
          continue
        }
        const n = numeroNormalizado(np.numero) || np.numero
        const exacta = await leer(n, (f) => numeroNormalizado(f.numero) === n)
        if ("motivo" in exacta) out.set(np.id, { estado: "ilegible", motivo: exacta.motivo })
        else out.set(np.id, exacta.filas.some((f) => esLaNp(f, np)) ? { estado: "esta" } : { estado: "no_esta" })
      }
    } catch (e) {
      const sinLeer = deBloque.filter((np) => !out.has(np.id))
      ilegibles(sinLeer, mensajeDe(e))
      if (esDeRed(e)) {
        // Sin sesión o sin red no se insiste: lo que falta queda sin lectura
        for (const [, resto] of lista.slice(i + 1)) ilegibles(resto, mensajeDe(e))
        break
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Traer una NP de Zomatik (docs/specs/2026-11-17-traer-np-de-zomatik.md, 7.2): SOLO LECTURA
// ---------------------------------------------------------------------------

/**
 * Lo que Zomatik mostró y no se entiende (lo clasifica `traerNp` como "no_se_entiende"). Solo lleva el paso y el largo de
 * la respuesta: nunca un recorte del HTML (la NP y el listado tienen montos).
 */
function noSeEntiende(paso: string, m: string, html?: string | null): Error {
  return Object.assign(new Error(`Zomatik mostró la NP de una forma que no se entiende (${m}).`), { codigo: "formato", paso, ...(typeof html === "string" ? { largo: html.length } : {}) })
}

/** Una fila del listado de pedidos para traer la NP. Sin el total (no se leen montos). */
export type FilaTraer = { codigo: number; numero: string; cliente: string; estado: string; autorizacion: { porAutorizar: boolean; conRemito: boolean } | null }

/**
 * Busca la NP por su número en el listado de pedidos de REBUCRET (navegador de solo lectura). Todos los `bus_*` en blanco
 * salvo el número y la sucursal. El listado tiene que venir de la 18 y en una sola página. Devuelve las filas con ese
 * número (y ese comprobante, si vino): ninguna, una, o dos (NP y NP2). No devuelve el total.
 */
export async function buscarNpPorNumero(nav: NavegadorNp, d: { numero: string; comprobante: "15" | "16" | null }): Promise<{ filas: FilaTraer[] }> {
  await aRebucret(nav)
  let l: Awaited<ReturnType<typeof listado>>
  try {
    l = await listado(nav, { bus_numero: d.numero }, SUCURSAL_REBUCRET, true)
  } catch (e) {
    // Sin el buscador (Zomatik cambió la página): no se entiende, no es una falla nuestra
    if (e instanceof Corte) throw noSeEntiende("listado", "no se encontró el buscador de pedidos")
    throw e
  }
  if (l.sucursalPagina !== SUCURSAL_REBUCRET) throw noSeEntiende("listado", "el listado vino de otra sucursal", l.html)
  if ((l.paginas ?? 1) > 1 || l.paginado) throw noSeEntiende("listado", "el listado tiene más de una página", l.html)
  const filas = l.filas.filter((f) => numeroNormalizado(f.numero) === d.numero && (!d.comprobante || comprobanteDeNumero(f.numero) === d.comprobante))
  return {
    filas: filas.map((f) => {
      const a = autorizacionEnListado(l.html, f.codigo)
      return { codigo: f.codigo, numero: f.numero, cliente: f.cliente, estado: f.estado, autorizacion: a ? { porAutorizar: a.porAutorizar || a.otroAutorizar, conRemito: a.conRemito } : null }
    }),
  }
}

/**
 * Lee la NP abierta para traerla (navegador de solo lectura atado a esta NP, `navegadorLecturaNp`): el formulario
 * (cliente, depósito, comprobante, estado, fecha de entrega, proyecto), el detalle como lo carga la página
 * (`manage_pedidos.php` con pedidos=N y su pedidos_unico) y los comprobantes. No sigue ningún link de acción, no
 * escribe nada y no cambia de sucursal salvo a la 18. Sin costo ni total. Lo que no se entiende tira "formato".
 */
export async function leerNpParaTraer(nav: NavegadorNp, d: { codigo: number; numero: string; comprobante: "15" | "16" | null }, o: { azar?: () => number; conPrecio?: boolean } = {}): Promise<Omit<NpLeidaTraer, "fila">> {
  const azar = o.azar || (() => Math.floor(Math.random() * 345343))
  if (!Number.isInteger(d.codigo) || d.codigo <= 0) throw noSeEntiende("listado", "la fila no trae el código de la NP")
  await aRebucret(nav)
  const a = await abrir(nav, d.codigo)
  if (!a.form) throw noSeEntiende("abrir_np", "no se abrió la NP", a.html)
  const c = a.form.campos
  if (String(c.pedidos || "") !== String(d.codigo)) throw noSeEntiende("abrir_np", "la página abierta no es de esta NP", a.html)
  if (numeroNormalizado(c.numero) !== numeroNormalizado(d.numero)) throw noSeEntiende("abrir_np", "la NP abierta tiene otro número", a.html)
  const proyecto = Number(c.proyecto || 0) || null
  const base: [string, string][] = [["fcliente", c.idcliente || "0"], ["facopio", c.acopio ?? ""], ["forigen", (c.origen as string) || "1"]]
  let det: Detalle
  try {
    det = await manage(nav, c, [...base, ["flista", c.idlista || "0"]], proyecto, azar)
  } catch (e) {
    if (e instanceof Corte) throw noSeEntiende("detalle", "el detalle no respondió")
    throw e
  }
  if (!esDetalle(det.html)) throw noSeEntiende("detalle", "no se pudo leer el detalle", det.html)
  const comprobantes = await comprobantesNp(nav, d.codigo, azar)
  const fecha = String(c.fecha_entrega || "").trim().slice(0, 10)
  return {
    campos: {
      idcliente: String(c.idcliente || "").trim(),
      numero: numeroNormalizado(c.numero) || String(c.numero || ""),
      comprobante: String(c.comprobante || "").trim(),
      deposito: String(c.deposito || "").trim(),
      depositoNombre: textoOpcionElegida(a.html, "deposito"),
      fecha_entrega: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : "",
      estado: String(c.estado ?? "").trim(),
      proyecto: proyecto ?? 0,
      // Una NP del sistema (con su marca en las observaciones) no se trae
      marcaSistema: tieneMarcaDelSistema(c.observaciones),
    },
    // Con `conPrecio` (NP de áridos, docs/specs/2026-12-03-np-aridos.md): el `costo` del renglón, neto por unidad
    renglones: det.renglones.map((r) => ({ codigoArticulo: r.codigoArticulo, nombreArticulo: r.nombreArticulo, cantidad: numeroZomatik(r.cantidad), ...(o.conPrecio ? { precio: numeroZomatik(r.costo) } : {}) })),
    comprobantes: comprobantes ? { remitos: comprobantes.remitos.map((x) => ({ numero: x.numero })), facturas: comprobantes.facturas.map((x) => ({ numero: x.numero })) } : null,
  }
}
