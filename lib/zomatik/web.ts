/**
 * Zomatik · dirección y LISTA CERRADA de rutas (sin imports: la usan el navegador, el servidor y las pruebas).
 *
 * Dos grupos:
 *   1. Solo lectura (Z0): login, sucursal, los buscadores de 7 listados, la ficha del cliente, el XLS del acopio y las
 *      listas de precios (listado_listas.php y el export de una lista, para el precio por m³ al programar).
 *      El 6.º es ESTAD R.COMPRA (remitos de compra de materia prima), para el control de ingresos (docs/control-ingresos-mp.md).
 *      El 7.º es INVENTARIO › MOVIMIENTOS STOCK, para el control de stock de MP (docs/control-stock-mp.md).
 *      Aparte de los listados, FABRICA › REPORTE PRODUCCION (los m³ con OF por día), para el control del despacho contra
 *      Zomatik (docs/specs/2026-11-20-control-cruzado-despacho-zomatik.md): solo el GET y el POST exacto, sin export.
 *      Cualquier otra ruta (manage_*, grabar_*, generar_*, set_*, _get*…) se rechaza ANTES de salir.
 *   2. Nota de pedido (Z2, aparte): lo justo para generar y vaciar una NP como en la prueba del 22/10 (spec 23).
 *      Solo se habilita con la llave de la planta prendida (`zomatik_np_config.activo`): el cliente lo pide con
 *      `{ escrituraNp: true }`, que solo arma `lib/zomatik/np-servidor.ts` después de leer la llave en la base.
 */

/** Dirección de Zomatik para los links "Ver en Zomatik" (se abren con la sesión de cada uno en su navegador). */
export const ZOMATIK_WEB = "https://concretus.zomatik.com"

// ---------------------------------------------------------------------------
// 1. Solo lectura
// ---------------------------------------------------------------------------

const PROHIBIDO = /(^|\/)(manage_|grabar_|generar_|set_|_get|_validar|_traer|eliminar|borrar|anular|modificar_(?!clientes\.php\?codigo=\d+$))/i

/** Los únicos listados que se leen (buscador por GET y búsqueda/export por POST `?enviado=1`). */
export const LISTADOS = ["listado_clientes.php", "listado_articulos.php", "reporte_remitosventa.php", "listado_proyectos.php", "listado_pedidos.php", "reporte_remitoscompra.php", "reporte_movimientosdestock.php"] as const

/**
 * FABRICA › REPORTE PRODUCCION (solo lectura, REAL 20/11): el formulario real manda `enviado=1` en el CUERPO, a la ruta
 * sin parámetros. Se permite solo esa ruta exacta (GET y POST); el cuerpo del POST lo controla
 * `cuerpoReporteProduccionValido` antes de salir. No está en LISTADOS: no habilita `?enviado=1` ni el export
 * (`output/reporte_produccion.xlsx`).
 */
export const REPORTE_PRODUCCION = "reporte_produccion.php"
/** Lo único que se le puede mandar: buscar (no exportar) desde una fecha. Cualquier otro campo u orden: no sale. */
export function cuerpoReporteProduccionValido(cuerpo: string | null | undefined): boolean {
  return /^enviado=1&exportar=0&bus_fechad=\d{4}-\d{2}-\d{2}$/.test(String(cuerpo ?? ""))
}

/**
 * VENTAS › PEND ENT DET (reporte de pendientes de entrega detallado, solo lectura): todas las NP pendientes de un cliente
 * con sus renglones (cantidad, entregados y diferencia). Para el saldo del cliente al programar
 * (docs/specs/2026-12-04-saldo-cliente.md). Se permite solo el GET de la página y el POST de la búsqueda
 * (`?enviado=1`), con el cuerpo controlado por `cuerpoPendDetValido`. No está en LISTADOS: no habilita el export.
 */
export const REPORTE_PEND_DET = "reporte_pendientesentregadetallado.php"
export const REPORTE_PEND_DET_BUSCAR = `${REPORTE_PEND_DET}?enviado=1`
/**
 * Lo único que se le puede mandar: buscar (no exportar) las NP de UN cliente (`idcliente` entero), sin obra, artículo,
 * línea, depósito ni fechas, en la sucursal REBUCRET (18) o sin sucursal. `cliente` es el nombre (urlencoded, sin & ni =).
 * Cualquier otro campo, otro orden o exportar: no sale.
 */
export function cuerpoPendDetValido(cuerpo: string | null | undefined): boolean {
  return /^enviado=1&orden=&exportar=0&bus_deposito=&idcliente=[1-9]\d{0,8}&cliente=[A-Za-z0-9%+.*_!~'()-]{0,300}&idobra=0&obra=&bus_linea=&idarticulo=0&articulo=&bus_fechad=&bus_fechah=&bus_fechaentregad=&bus_fechaentregah=&bus_sucursal=(18)?&bus_pendauto=$/.test(String(cuerpo ?? ""))
}

/** ¿Se puede pedir esta ruta en solo lectura? `metodo` POST solo para login, sucursal y buscadores (`?enviado=1`). */
export function rutaPermitida(path: string, metodo: "GET" | "POST"): boolean {
  const p = path.replace(/^\/+/, "")
  if (PROHIBIDO.test(p)) return false
  // El reporte de producción: la ruta exacta, sin parámetros (GET la página, POST la búsqueda con el cuerpo controlado)
  if (p === REPORTE_PRODUCCION) return true
  // PEND ENT DET: el GET de la página y el POST de la búsqueda (el cuerpo lo controla `cuerpoPendDetValido`)
  if (p === REPORTE_PEND_DET) return metodo === "GET"
  if (p === REPORTE_PEND_DET_BUSCAR) return metodo === "POST"
  const listados = LISTADOS as readonly string[]
  if (metodo === "POST") {
    if (p === "index.php?a=1" || p === "home.php") return true
    const m = p.match(/^([a-z_]+\.php)\?enviado=1$/i)
    return !!m && listados.includes(m[1].toLowerCase())
  }
  if (p === "home.php") return true
  if (listados.includes(p.toLowerCase())) return true
  if (/^modificar_clientes\.php\?codigo=\d+$/i.test(p)) return true
  if (/^exportar_acopio\.php\?acopio=\d+$/i.test(p)) return true
  // Listas de precios (precio por m³ al programar, 16/11): el listado y el export de una lista, solo GET
  if (/^listado_listas\.php$/i.test(p)) return true
  if (/^exportar_lista\.php\?lista=\d+$/i.test(p)) return true
  // Los export redirigen al archivo generado (output/<listado>.xlsx): solo el de los listados de arriba
  const salida = p.match(/^output\/([a-z_]+)\.xlsx$/i)
  if (salida) return [...listados, "exportar_acopio.php", "exportar_lista.php"].includes(`${salida[1].toLowerCase()}.php`)
  return false
}

/** Pasa un `Location` de Zomatik a ruta relativa (o null si va a otro sitio). */
export function rutaDeLocation(location: string, desde: string): string | null {
  try {
    const u = new URL(location, `${ZOMATIK_WEB}/${desde.replace(/^\/+/, "")}`)
    if (u.origin !== new URL(ZOMATIK_WEB).origin) return null
    return `${u.pathname.replace(/^\/+/, "")}${u.search}`
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 2. Nota de pedido (Z2): grupo aparte, solo con la llave prendida
// ---------------------------------------------------------------------------

/**
 * Autorizar una NP del sistema (03/11, Bautista: "se autoriza sola en el momento"): el form `frm_autorizar` del listado.
 * Solo POST a esta ruta exacta y, en el cuerpo, solo `autorizar=<entero>` (lo controla `cuerpoAutorizarValido` en el
 * cliente antes de mandar). El robot autoriza solo NP con nuestra marca.
 */
export const RUTA_AUTORIZAR_NP = "_autorizarpedido.php?orden=fechaord%20desc,%20codigo%20desc&torden="
const esRutaAutorizar = (p: string, metodo: "GET" | "POST") => metodo === "POST" && p === RUTA_AUTORIZAR_NP
export function cuerpoAutorizarValido(cuerpo: string | null | undefined): boolean {
  return /^autorizar=\d{1,12}$/.test(String(cuerpo ?? ""))
}

/** Comprobantes de NP que puede pedir el robot: 15 Nota de Pedido, 16 Nota de Pedido 2 (spec 5.2). */
export const COMPROBANTES_NP = ["15", "16"] as const

/** Parámetros de `manage_pedidos.php` que el robot nunca manda (autorizar ítems, acciones en lote). */
const MANAGE_PROHIBIDO = /[?&](fautorizar|faccion|fitems)=/i

/**
 * Rutas de la NP (spec 4.2, 20.5 y 23). Cada una con su forma exacta:
 *   GET  modificar_pedidos.php                       alta vacía (trae `pedidos_unico`)
 *   GET  modificar_pedidos.php?proyecto=N&tipo=1     botón MATERIAL de un proyecto
 *   GET  modificar_pedidos.php?codigo=N              abrir una NP (verificar la marca, vaciarla)
 *   GET  traerdatossecundarios.php?fcliente=N…       datos del cliente que copia el formulario (vendedor, CUIT…)
 *   GET  _getnumerofactura.php?fcomprobante=15|16…   el próximo número (se valida que sea de la serie de REBUCRET)
 *   GET  listado_listas.php                          listas de precios (la activa "en 1" / "en 2")
 *   GET  manage_pedidos.php?pedidos_unico=…          Continuar, agregar artículo y borrar renglón (fborrar)
 *   POST grabar_pedidos.php?codigo=N                 Grabar (0 = nueva)
 *   POST _autorizarpedido.php?orden=…&torden=        autorizar la NP del sistema (solo autorizar=<entero>)
 */
export function rutaEscrituraNp(path: string, metodo: "GET" | "POST"): boolean {
  const p = path.replace(/^\/+/, "")
  if (esRutaAutorizar(p, metodo)) return true
  if (metodo === "POST") return /^grabar_pedidos\.php\?codigo=\d+$/i.test(p)
  if (/^modificar_pedidos\.php$/i.test(p)) return true
  if (/^modificar_pedidos\.php\?proyecto=\d+&tipo=1$/i.test(p)) return true
  if (/^modificar_pedidos\.php\?codigo=\d+$/i.test(p)) return true
  if (/^traerdatossecundarios\.php\?fcliente=\d+(&rnd=\d+)?$/i.test(p)) return true
  if (/^_getnumerofactura\.php\?fcomprobante=(15|16)(&rnd=\d+)?$/i.test(p)) return true
  if (/^listado_listas\.php$/i.test(p)) return true
  if (/^manage_pedidos\.php\?/i.test(p)) return /[?&]pedidos_unico=\d+/.test(p) && !MANAGE_PROHIBIDO.test(p)
  return false
}

/** Link "Ver en Zomatik" de una NP. */
export function linkNp(codigo: number | null | undefined): string | null {
  return codigo && codigo > 0 ? `${ZOMATIK_WEB}/modificar_pedidos.php?codigo=${codigo}` : null
}

// ---------------------------------------------------------------------------
// 3. OF + remito (Z1): otro grupo aparte, solo con la llave de remitir prendida (zomatik_np_config.remitir_activo)
// ---------------------------------------------------------------------------

/** Comprobantes de remito: 7 Remito (RM, con la NP) · 19 Remito 2 (RM2, con la NP2) (spec 5.2). */
export const COMPROBANTES_REMITO = ["7", "19"] as const

const Z1_PROHIBIDO = /[?&](fborrar|faccion|fitems|fautorizar|borrar)=/i

/** "Continuar" de la pantalla "Composicion" de una OF: sin parámetros en la ruta; la OF va en el cuerpo. */
export const RUTA_GRABAR_MP = "grabar_ordenfabricacioncompo.php"

/** Los campos de un cuerpo multipart/form-data o urlencoded, en orden. null si no se entiende entero (nunca a medias). */
function camposDeCuerpo(cuerpo: string): [string, string][] | null {
  const borde = cuerpo.match(/^(--[^\r\n]+)\r\n/)?.[1]
  if (borde) {
    const partes = cuerpo.split(borde)
    if (partes[0] !== "" || partes[partes.length - 1] !== "--\r\n") return null
    const out: [string, string][] = []
    for (const parte of partes.slice(1, -1)) {
      const m = parte.match(/^\r\nContent-Disposition: form-data; name="([^"\r\n]*)"\r\n\r\n([\s\S]*)\r\n$/)
      if (!m) return null
      out.push([m[1], m[2]])
    }
    return out
  }
  if (!cuerpo) return null
  const out: [string, string][] = []
  for (const par of cuerpo.split("&")) {
    const i = par.indexOf("=")
    if (i <= 0) return null
    const de = (t: string) => t.replace(/\+/g, " ").replace(/%([0-9a-f]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16)))
    out.push([de(par.slice(0, i)), de(par.slice(i + 1))])
  }
  return out
}

/**
 * Lo único que se le puede mandar a `grabar_ordenfabricacioncompo.php`: UNA vez `ordenfabricacion` = la OF que se está
 * trabajando, UN `fparam` VACÍO (como lo manda "Continuar": la página no lo arma), y uno o más `adescontar_<id>` (cada
 * id una sola vez) con un número mayor que 0.
 * Cualquier otro campo, otra OF o un cuerpo que no se entiende entero: no sale.
 */
export function cuerpoMpValido(cuerpo: string | null | undefined, ofMp: number | null | undefined): boolean {
  if (typeof ofMp !== "number" || !Number.isInteger(ofMp) || ofMp <= 0) return false
  const campos = camposDeCuerpo(String(cuerpo ?? ""))
  if (!campos) return false
  const nombres = campos.map(([k]) => k)
  if (new Set(nombres).size !== nombres.length) return false
  if (campos.filter(([k, v]) => k === "ordenfabricacion" && v === String(ofMp)).length !== 1) return false
  if (campos.filter(([k, v]) => k === "fparam" && v === "").length !== 1) return false
  const materiales = campos.filter(([k]) => /^adescontar_\d+$/.test(k))
  // Vacío o 0 = ese material no se descuenta (17/12/2026); al menos uno tiene que descontar algo
  const enCero = (v: string) => v === "" || (/^\d+(\.\d+)?$/.test(v) && Number(v) === 0)
  if (!materiales.length || materiales.some(([, v]) => !enCero(v) && !/^\d+(\.\d+)?$/.test(v)) || materiales.every(([, v]) => enCero(v))) return false
  return campos.every(([k]) => k === "ordenfabricacion" || k === "fparam" || /^adescontar_\d+$/.test(k))
}

/**
 * Rutas de la OF y el remito (spec 4.3, 4.4 y 26). La OF como el robot de Concretus (relevado en vivo el 22/10, en la
 * sucursal 17); el remito según 4.4 (SUPUESTO hasta la captura con Bautista, 26.6):
 *   GET  modificar_ordenfabricacion.php[?codigo=N]         alta de OF vacía (trae ordenfabricacion_unico) / abrir una
 *                                                          OF para verificar la marca
 *   GET  manage_ordenfabricacion.php?…ordenfabricacion_unico=…&farticulo=…   agregar el artículo a la lista temporal
 *   GET  listado_ordenfabricacion.php / POST …?enviado=1   foto antes y después de grabar
 *   POST grabar_ordenfabricacion.php?codigo=0              grabar la OF (solo alta)
 *   GET  modificar_remitos.php?pedido=N                    remito desde la NP (link REMITO del listado de pedidos)
 *   GET  modificar_remitos.php?codigo=N                    abrir un remito (verificar la marca)
 *   GET  traerdatossecundarios.php?fcliente=N              los datos del cliente que el alta del remito no trae en el HTML
 *   GET  manage_remitos.php?…fpedido=N…                    "Continuar": los ítems pendientes de la NP
 *   GET  _validarnumeroremito.php?fcomprobante=7|19&fnumero=…   el número tipeado está libre y dentro del talonario
 *   GET  listado_remitos.php / POST …?enviado=1            el buscador: arma el sql del paginado con los filtros
 *   POST paginar_remitos.php[?rnd=N]                       LECTURA: las filas del listado (las trae el JavaScript,
 *                                                          TraerPaginado; fsql = el hidden #sql de la página, tal cual)
 *   POST grabar_remitos.php?codigo=0                       grabar el remito (solo alta)
 *   GET  modificar_pedidos.php?codigo=N                    abrir la NP para ver la marca antes de autorizarla
 *   POST _autorizarpedido.php?orden=…&torden=              autorizar la NP antes del remito (solo autorizar=<entero>)
 *   GET  _comprobantes.php?ftarget=pedidos&ftargetid=N     LECTURA: los comprobantes de la NP (remitos y facturas), para
 *                                                          no repetir un remito que ya se hizo a mano (10/11)
 *   GET  remitir_ordenfabricacion.php?codigo=N             "remitir" la OF (el lapicito de "Remitido" en el listado, REAL
 *                                                          13/11: pasa de PEN a FIN y da el stock). SOLO con `ofARemitir` = N,
 *                                                          el of_codigo de la fila; con cualquier otro código, no.
 * Materia prima de la OF (docs/specs/2026-11-19-of-descuenta-materia-prima.md, REAL 19/11), SOLO con `ofMp` = N, el
 * of_codigo de la fila que se está trabajando, en esa misma llamada:
 *   GET  modificar_ordenfabricacioncompo.php?codigo=N      la pantalla "Composicion" de ESA OF
 *   POST grabar_ordenfabricacioncompo.php                  "Continuar": crea el remito interno de materia prima. El cuerpo
 *                                                          lo controla `cuerpoMpValido` antes de salir (ordenfabricacion=N
 *                                                          y solo fparam / adescontar_<id>)
 *   GET  listado_remitosinternos.php / POST …?enviado=1    LECTURA: cuántos remitos internos tiene la OF
 * Nunca borrar, anular ni modificar uno existente (ni borrar_, grabar_ o modificar_remitosinternos).
 */
export function rutaEscrituraZ1(path: string, metodo: "GET" | "POST", ofARemitir: number | null = null, ofMp: number | null = null): boolean {
  const p = path.replace(/^\/+/, "")
  if (/^remitir_ordenfabricacion\.php/i.test(p))
    return metodo === "GET" && typeof ofARemitir === "number" && Number.isInteger(ofARemitir) && ofARemitir > 0 && p.toLowerCase() === `remitir_ordenfabricacion.php?codigo=${ofARemitir}`
  // La pantalla "Composicion": solo la de la OF que se está trabajando; abrirla por GET y "Continuar" por POST
  if (/^(modificar|grabar)_ordenfabricacioncompo\.php/i.test(p)) {
    if (typeof ofMp !== "number" || !Number.isInteger(ofMp) || ofMp <= 0) return false
    return metodo === "GET" ? p.toLowerCase() === `modificar_ordenfabricacioncompo.php?codigo=${ofMp}` : p.toLowerCase() === RUTA_GRABAR_MP
  }
  if (esRutaAutorizar(p, metodo)) return true
  if (Z1_PROHIBIDO.test(p)) return false
  if (metodo === "POST") return /^grabar_(ordenfabricacion|remitos)\.php\?codigo=0$/i.test(p) || /^listado_(ordenfabricacion|remitos|remitosinternos)\.php\?enviado=1$/i.test(p) || /^paginar_remitos\.php(\?rnd=\d+)?$/i.test(p)
  if (/^modificar_ordenfabricacion\.php(\?codigo=\d+)?$/i.test(p)) return true
  if (/^listado_(ordenfabricacion|remitos|remitosinternos)\.php$/i.test(p)) return true
  if (/^manage_ordenfabricacion\.php\?/i.test(p)) return /[?&]ordenfabricacion_unico=[A-Za-z0-9._-]+/.test(p) && /[?&]ordenfabricacion=0(&|$)/.test(p)
  if (/^modificar_remitos\.php\?(pedido|codigo)=\d+$/i.test(p)) return true
  // Abrir la NP para ver la marca antes de autorizarla (solo GET, no graba)
  if (/^modificar_pedidos\.php\?codigo=\d+$/i.test(p)) return true
  if (/^traerdatossecundarios\.php\?fcliente=\d+(&rnd=\d+)?$/i.test(p)) return true
  if (/^manage_remitos\.php\?/i.test(p)) return /[?&]fpedido=\d+/.test(p)
  if (/^_validarnumeroremito\.php\?fcomprobante=(7|19)&fnumero=\d{4}-\d{8}(&rnd=\d+)?$/i.test(p)) return true
  if (/^_comprobantes\.php\?ftarget=pedidos&ftargetid=\d+(&rnd=\d+)?$/i.test(p)) return true
  return false
}

// ---------------------------------------------------------------------------
// 4. Ajuste de la NP al finalizar el pedido (docs/specs/2026-11-06-ajustar-np-al-finalizar.md, 8.1): otro grupo aparte,
//    solo con la llave del ajuste prendida (zomatik_np_config.ajustar_activo) y ATADO A UNA NP (codigoNp)
// ---------------------------------------------------------------------------

/** Lo que el ajuste nunca manda: borrar renglones, acciones en lote ni autorizar. `farticulo` va aparte (solo la edición). */
const AJUSTE_PROHIBIDO = /[?&](fborrar|faccion|fitems|fautorizar|borrar)=/i
/** Los mismos, como claves ya decodificadas (`f%62orrar` también es `fborrar`). */
const AJUSTE_PROHIBIDAS = ["fborrar", "faccion", "fitems", "fautorizar", "borrar", "codigo"]
/**
 * La forma de una clave que se deja salir: letras, números y `_`. PHP toma `x[]` / `x[a]` como `x` (también codificado,
 * `x%5B%5D`) y pasa espacios y puntos a `_`: cualquier otra forma podría saltear los controles de abajo.
 */
const CLAVE_SIMPLE = /^[a-z_][a-z0-9_]*$/i

/**
 * Rutas del ajuste de una NP (fase 1: editar la cantidad), cada una atada a la NP `codigoNp` (cualquier otro código o
 * pedido se rechaza antes de salir):
 *   GET  modificar_pedidos.php?codigo=N                abrir la NP (marca, botón Grabar, pedidos_unico)
 *   GET  manage_pedidos.php?…pedidos=N&pedidos_unico=… cargar el detalle grabado, como la página (sin fborrar, faccion,
 *                                                      fitems, fautorizar ni codigo)
 *   POST grabar_pedidos.php?codigo=N                   grabar la cantidad nueva (N > 0: nunca codigo=0)
 *   GET  listado_pedidos.php / POST …?enviado=1        la fila de la NP (total y estado): ya es lectura
 *   GET  _comprobantes.php?ftarget=pedidos&ftargetid=N  LECTURA: los comprobantes de la NP (remitos y facturas), lo que
 *                                                      abre "COMPROBANTES / OPERACIONES" (MostrarComprobantes, REAL 06/11)
 * La DEVOL (fase 2) no está: ni listado ni alta ni grabar de devoluciones. El vaciado sigue con el grupo de la NP.
 * Agregar el bombeo (docs/specs/2026-12-15-np-agregar-bombeo.md, 6.3, captura C1): SOLO con `agregar` (los códigos de
 * sistema de los artículos del bombeo de la planta, los arma el servidor para la edición) y solo en
 *   GET  manage_pedidos.php?…pedidos=N&pedidos_unico=…&fparam=…&farticulo=A   UN `farticulo`, con un valor de `agregar`.
 * Sin `agregar` (el ajuste al finalizar), `farticulo` no sale nunca.
 */
export function rutaEscrituraAjuste(path: string, metodo: "GET" | "POST", codigoNp: number, agregar?: readonly number[] | null): boolean {
  if (!Number.isInteger(codigoNp) || codigoNp <= 0) return false
  const p = path.replace(/^\/+/, "")
  if (AJUSTE_PROHIBIDO.test(p)) return false
  const esManage = /^manage_pedidos\.php\?/i.test(p)
  // `farticulo` en cualquier otra ruta o por POST: no
  if (/[?&]farticulo/i.test(p) && !(esManage && metodo === "GET")) return false
  if (metodo === "POST") return /^listado_pedidos\.php\?enviado=1$/i.test(p) || p.toLowerCase() === `grabar_pedidos.php?codigo=${codigoNp}`
  if (/^listado_pedidos\.php$/i.test(p)) return true
  if (p.toLowerCase() === `modificar_pedidos.php?codigo=${codigoNp}`) return true
  if (new RegExp(`^_comprobantes\\.php\\?ftarget=pedidos&ftargetid=${codigoNp}(&rnd=\\d+)?$`, "i").test(p)) return true
  if (esManage) {
    const q = new URLSearchParams(p.slice(p.indexOf("?") + 1))
    // Claves con corchetes, espacios o puntos (decodificadas): no salen
    if ([...q.keys()].some((k) => !CLAVE_SIMPLE.test(k))) return false
    const claves = [...q.keys()].map((k) => k.toLowerCase())
    if (claves.some((k) => AJUSTE_PROHIBIDAS.includes(k))) return false
    if (claves.filter((k) => k === "pedidos").length !== 1) return false
    // Agregar un artículo: uno solo, de la lista que armó el servidor para ESTA edición
    const articulos = claves.filter((k) => k === "farticulo")
    if (articulos.length) {
      const v = q.getAll("farticulo")
      if (!agregar?.length || articulos.length !== 1 || v.length !== 1 || !/^\d{1,15}$/.test(v[0]) || !agregar.includes(Number(v[0]))) return false
    }
    return q.getAll("pedidos").length === 1 && q.get("pedidos") === String(codigoNp) && /^\d+$/.test(q.get("pedidos_unico") || "")
  }
  return false
}

/**
 * Autorizar UNA NP en el turno de la edición, después de agregarle el bombeo (docs/specs/2026-12-15-np-agregar-bombeo.md,
 * C3). Lo justo que usa `autorizarNp` además de la lectura de siempre (sucursal y el listado de pedidos), atado a la NP
 * `codigoNp`:
 *   GET  modificar_pedidos.php?codigo=N              abrir esa NP para ver la marca
 *   POST _autorizarpedido.php?orden=…&torden=       autorizar; el cuerpo tiene que ser exactamente autorizar=N (lo
 *                                                    controla `cuerpoAutorizarEsta` en el cliente antes de mandar)
 */
export function rutaAutorizarNp(path: string, metodo: "GET" | "POST", codigoNp: number): boolean {
  if (!Number.isInteger(codigoNp) || codigoNp <= 0) return false
  const p = path.replace(/^\/+/, "")
  if (metodo === "POST") return p === RUTA_AUTORIZAR_NP
  return p.toLowerCase() === `modificar_pedidos.php?codigo=${codigoNp}`
}
/** El cuerpo de autorizar ESA NP: exactamente `autorizar=<codigoNp>`. */
export function cuerpoAutorizarEsta(cuerpo: string | null | undefined, codigoNp: number): boolean {
  return Number.isInteger(codigoNp) && codigoNp > 0 && String(cuerpo ?? "") === `autorizar=${codigoNp}`
}

// ---------------------------------------------------------------------------
// 5. Traer una NP de Zomatik (docs/specs/2026-11-17-traer-np-de-zomatik.md, 7.1): SOLO LECTURA y ATADO A UNA NP
//    (codigoNp). Es el grupo del ajuste sin el Grabar. Lo pide `traerNp` con el turno del robot.
// ---------------------------------------------------------------------------

/**
 * Lo que este grupo nunca pide, aunque lo encuentre en la página: links de ACCIÓN que ejecutan con un GET (REAL 17/11:
 * entrega aprobada, borrar, CAMBSUC, remitir la OF, autorizar) y cualquier grabar o devolución.
 */
const LECTURA_NP_PROHIBIDO = /(^|\/)(set_|borrar_|generar_|remitir_|grabar_|_autorizar|listado_pedidosdevolucion|eliminar|anular)/i
/** Parámetros de `manage_pedidos.php` que agregan, borran o autorizan: nunca en lectura. */
const LECTURA_NP_MANAGE_PROHIBIDO = /[?&](fborrar|faccion|fitems|fautorizar|farticulo|borrar)=/i

/**
 * Rutas para leer una NP que se trae de Zomatik, atadas a la NP `codigoNp` (cualquier otro código se rechaza antes de
 * salir). Solo GET:
 *   GET  modificar_pedidos.php?codigo=N                 abrir la NP (cliente, depósito, comprobante, estado, fecha)
 *   GET  manage_pedidos.php?…pedidos=N&pedidos_unico=…  el detalle grabado, como lo carga la página (sin agregar ni borrar)
 *   GET  _comprobantes.php?ftarget=pedidos&ftargetid=N   los comprobantes de la NP (remitos y facturas)
 * El listado de pedidos (buscar por número) ya está en la lectura de siempre (`rutaPermitida`).
 */
export function rutaLecturaNp(path: string, metodo: "GET" | "POST", codigoNp: number): boolean {
  if (!Number.isInteger(codigoNp) || codigoNp <= 0) return false
  if (metodo !== "GET") return false
  const p = path.replace(/^\/+/, "")
  if (LECTURA_NP_PROHIBIDO.test(p)) return false
  if (p.toLowerCase() === `modificar_pedidos.php?codigo=${codigoNp}`) return true
  if (new RegExp(`^_comprobantes\\.php\\?ftarget=pedidos&ftargetid=${codigoNp}(&rnd=\\d+)?$`, "i").test(p)) return true
  if (/^manage_pedidos\.php\?/i.test(p)) {
    if (LECTURA_NP_MANAGE_PROHIBIDO.test(p)) return false
    const q = new URLSearchParams(p.slice(p.indexOf("?") + 1))
    return q.getAll("pedidos").length === 1 && q.get("pedidos") === String(codigoNp) && /^\d+$/.test(q.get("pedidos_unico") || "") && !q.has("codigo")
  }
  return false
}
