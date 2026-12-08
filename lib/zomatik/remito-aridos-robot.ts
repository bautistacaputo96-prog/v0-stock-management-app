/**
 * Zomatik · Remito de una salida de áridos (docs/specs/2026-12-03-np-aridos.md, sección 9.4). SIN OF ni «Composicion»:
 * el remito de venta (RM / RM2) del artículo árido baja solo el stock del depósito en Zomatik (verificado el 03/12).
 *
 * Es el paso remito de Z1 (`generarRemito`, capturado el 29/10), con las mismas protecciones y los mismos ayudantes
 * (`z1-robot.ts`): el número se guarda ANTES de grabar (`alPaso("grabar_remito", { numero })`), un corte después de
 * Grabar nunca se repite a ciegas (primero se busca por número y marca), justo antes de grabar se valida el número y se
 * leen los comprobantes de la NP (un remito que no hizo el sistema frena: `a_mano`). Diferencias con el hormigón:
 *   - varios renglones (arena, piedra), cada uno con las t de la salida; los demás pendientes de la NP van en 0;
 *   - t > pendiente del renglón → "revisar" (ampliar la NP), sin grabar;
 *   - el lugar de entrega: el que trae el alta desde la NP o, si no, la dirección y localidad del cliente en Zomatik y,
 *     como lote, la razón social (los áridos no tienen obra en el sistema). Si falta, "revisar" sin grabar;
 *   - el costo de cada renglón de «Continuar» vuelve en `costos` (control de precio, sin frenar).
 * El robot del hormigón (`generarRemito`) no cambia.
 *
 * Desde el 08/12 (docs/specs/2026-12-08-remitir-bombeo.md, D2) el cuerpo es genérico, `generarRemitoSinOf` (renglones
 * por artículo y cantidad, lugar de entrega preferido opcional, textos por tipo): lo usan los áridos
 * (`generarRemitoArido`, el envoltorio de siempre) y el remito de servicios (bombeo).
 */
import { cantidadTexto, conValores, datosSecundarios, multipartLatin1, numeroNormalizado, queryLatin1, recorte, type CampoForm } from "@/lib/zomatik/np"
import {
  CAMPOS_REMITO, PREFIJO_REMITO, camposSueltosRemito, datosClienteRemito, esItemDe, esMultipart, formularioRemito, itemsRemito, msjRemitoAMano,
  numeroRemitoLibre, tieneDeposito, tieneTransporte, type RemitoNuestro,
} from "@/lib/zomatik/z1"
import { Freno, aRebucret, ascii, dato, ejecutar, formato, rechazo, remitoAManoEnNp, remitoPorNumero, siguiente, type OpcionesZ1, type ResultadoZ1 } from "@/lib/zomatik/z1-robot"
import type { NavegadorNp } from "@/lib/zomatik/np-robot"
import { MSJ_REMITO_ARIDOS, costosItemsRemito } from "@/lib/zomatik/remito-aridos"

export type RenglonRemitoArido = { articuloCodigo: number; articuloNombre: string; toneladas: number }

/** Un renglón de un remito sin OF: el artículo de la NP y la cantidad a remitir (t, m³ o unidades). */
export type RenglonSinOf = { articuloCodigo: number; articuloNombre: string; cantidad: number }

/** Los textos de cada tipo de remito sin OF (áridos, servicios). Sin montos. */
export type TextosRemitoSinOf = {
  sin_cantidad: string
  sin_entrega: (falta: string) => string
  aviso_sin_entrega: string
  sin_pendientes_np: string
  sin_pendiente: (articulo: string) => string
  renglon_doble: (articulo: string) => string
  supera: (articulo: string, pendiente: number | null, cantidad: number) => string
  aviso_supera: string
  sin_stock: (articulo: string, stock: number | null) => string
  /** «Remitir ahora», «Reintentar»…: el botón que se nombra cuando se terminó el talonario. */
  boton: string
}

export type DatosRemitoSinOf = {
  marca: string
  /** Código de la NP en Zomatik (modificar_remitos.php?pedido=N) */
  npCodigo: number
  comprobante: "7" | "19"
  deposito: number
  fecha: string
  renglones: RenglonSinOf[]
  patente: string | null
  observaciones: string
  observacionesimp: string
  /** El número elegido (o el que se guardó en un intento anterior). Si está usado se prueban los siguientes. */
  numero: string
  /** Lote si ni la entrega ni el alta lo traen (p. ej. la razón social del cliente). */
  lote: string | null
  /** Lugar de entrega preferido (la obra del pedido); lo que falte sale del alta y, si no, del cliente. */
  entrega?: { direccion: string | null; localidad: string | null; lote: string | null } | null
  /** Hubo un Grabar antes que pudo llegar: primero se busca el remito por su número y la marca. */
  buscarAntes: boolean
  /** Los remitos de la NP que son del sistema (o conocidos): cualquier otro frena. */
  nuestros: RemitoNuestro[]
  textos: TextosRemitoSinOf
}

export type DatosRemitoArido = {
  marca: string
  /** Código de la NP de áridos en Zomatik (modificar_remitos.php?pedido=N) */
  npCodigo: number
  comprobante: "7" | "19"
  deposito: number
  fecha: string
  renglones: RenglonRemitoArido[]
  patente: string | null
  observaciones: string
  observacionesimp: string
  /** El número elegido (o el que se guardó en un intento anterior). Si está usado se prueban los siguientes. */
  numero: string
  /** Lote si el alta no lo trae (la razón social del cliente). */
  lote: string | null
  /** Hubo un Grabar antes que pudo llegar: primero se busca el remito por su número y la marca. */
  buscarAntes: boolean
  /** Los remitos de la NP que hizo el sistema (otras salidas) y los que ya tenía al traerla: cualquier otro frena. */
  nuestros: RemitoNuestro[]
}

export type ResultadoRemitoArido = ResultadoZ1 & {
  /** El costo leído en «Continuar» de cada artículo de la salida (código → costo; null si no se leyó). */
  costos?: Record<number, number | null>
}

/** Textos del remito de áridos (los de siempre). */
const TEXTOS_ARIDOS: TextosRemitoSinOf = {
  sin_cantidad: "No hay toneladas para remitir.",
  sin_entrega: MSJ_REMITO_ARIDOS.sin_entrega,
  aviso_sin_entrega: "Remito de áridos: falta el lugar de entrega",
  sin_pendientes_np: MSJ_REMITO_ARIDOS.sin_pendientes_np,
  sin_pendiente: MSJ_REMITO_ARIDOS.sin_pendiente,
  renglon_doble: MSJ_REMITO_ARIDOS.renglon_doble,
  supera: MSJ_REMITO_ARIDOS.supera,
  aviso_supera: "Salida de áridos mayor que lo pendiente de la NP",
  sin_stock: MSJ_REMITO_ARIDOS.sin_stock,
  boton: "«Remitir ahora»",
}

/** El remito de una salida de áridos: `generarRemitoSinOf` con las t de cada renglón y los textos de áridos. */
export async function generarRemitoArido(nav: NavegadorNp, d: DatosRemitoArido, o: OpcionesZ1): Promise<ResultadoRemitoArido> {
  const { renglones, ...resto } = d
  return generarRemitoSinOf(nav, { ...resto, renglones: renglones.map((x) => ({ articuloCodigo: x.articuloCodigo, articuloNombre: x.articuloNombre, cantidad: x.toneladas })), entrega: null, textos: TEXTOS_ARIDOS }, o)
}

/**
 * Remito de venta (RM / RM2) contra una NP, SIN OF ni «Composicion» (D2 de docs/specs/2026-12-08-remitir-bombeo.md): lo
 * usan los áridos y los servicios (bombeo). Cada renglón con su cantidad y todos los demás pendientes de la NP en 0.
 */
export async function generarRemitoSinOf(nav: NavegadorNp, d: DatosRemitoSinOf, o: OpcionesZ1): Promise<ResultadoRemitoArido> {
  const tx = d.textos
  const azar = o.azar || (() => Math.floor(Math.random() * 345343))
  const boundary = o.boundary || `----rebucret${Date.now().toString(36)}`
  const pref = PREFIJO_REMITO[d.comprobante]
  let costos: Record<number, number | null> | undefined
  const r = await ejecutar(o, async (marcar) => {
    if (!d.npCodigo) throw dato("La NP no tiene código de Zomatik.")
    if (!d.renglones.length || d.renglones.some((x) => !(x.cantidad > 0))) throw dato(tx.sin_cantidad)
    let numero = numeroNormalizado(d.numero)
    if (!numero || numero.slice(0, 4) !== (d.comprobante === "7" ? "0001" : "0099")) throw dato(`El número de remito "${d.numero}" no es del talonario de ${pref}.`)
    await aRebucret(nav)
    // Un Grabar anterior pudo llegar: el número se guardó antes de grabar y solo se graba con ese número
    let guardadoNoEsta = false
    if (d.buscarAntes) {
      await marcar("buscar_remito")
      const x = await remitoPorNumero(nav, numero, d.marca, d.fecha, o.hoy, azar)
      if (x?.de === "nuestro") return { estado: "ok", mensaje: null, numero: `${pref} ${numero}`, codigo: x.codigo, paso: "buscar_remito", grabado: true }
      if (x?.de === "ilegible") return { estado: "revisar", mensaje: `El remito ${pref} ${numero} existe pero no se pudo leer: puede ser el nuestro de un corte. Revisalo en Zomatik antes de seguir.`, paso: "buscar_remito", grabado: true }
      if (x?.de === "otro") numero = siguiente(numero)
      else guardadoNoEsta = true
    }
    await marcar("formulario_remito")
    const alta = await nav.get(`modificar_remitos.php?pedido=${d.npCodigo}`)
    const f = formularioRemito(alta.html)
    if (!f) throw formato("el remito", "no se abrió el remito desde la NP", alta.html)
    const falta = CAMPOS_REMITO.filter((c) => !(c in f.campos))
    if (falta.length) throw formato("el remito", `faltan ${falta.join(", ")}`, alta.html)
    if (!/^grabar_remitos\.php\?codigo=0$/i.test(f.action || "") || f.campos.remitos !== "0") throw formato("el remito", "el alta graba en otro lado", alta.html)
    if (!f.campos.idcliente || f.campos.idcliente === "0") throw formato("el remito", "no trajo el cliente de la NP", alta.html)
    if (!tieneDeposito(alta.html, d.deposito) || !tieneTransporte(alta.html, "1")) throw formato("el remito", `no está el depósito ${d.deposito} o el transporte`, alta.html)
    const sec = await nav.get(`traerdatossecundarios.php?fcliente=${f.campos.idcliente}&rnd=${azar()}`)
    const cliente = datosSecundarios(sec.html)
    if (!cliente) throw formato("el remito", "los datos del cliente no se entendieron", sec.html)
    const delCliente = datosClienteRemito(f.campos, cliente)
    // Lugar de entrega (Validarremito los exige): el preferido (la obra, si vino); si no, el del alta; si no, el del
    // cliente y la razón social como lote
    const e = d.entrega || null
    const entregaDireccion = (e?.direccion || f.campos.entrega_direccion || cliente.direccion || "").trim()
    const entregaLocalidad = (e?.localidad || f.campos.entrega_localidad || cliente.localidad || "").trim()
    const lote = (e?.lote || f.campos.lote || d.lote || cliente.razon_social || "").trim()
    const faltaEntrega = !entregaLocalidad ? "la localidad" : !entregaDireccion ? "la dirección" : !lote ? "el lote" : null
    if (faltaEntrega) {
      const fr = new Freno("revisar", tx.sin_entrega(faltaEntrega))
      fr.aviso = tx.aviso_sin_entrega
      throw fr
    }

    await marcar("continuar_remito")
    const q = queryLatin1([
      ["remitos", "0"], ["fcliente", f.campos.idcliente], ["fobra", f.campos.idobra || "0"], ["fcomprobante", d.comprobante], ["fstdeposito", String(d.deposito)],
      ["fdeposito", String(d.deposito)], ["fpedido", String(d.npCodigo)], ["rnd", String(azar())],
    ])
    const man = await nav.get(`manage_remitos.php?${q}`)
    const items = itemsRemito(man.html)
    if (!items) throw formato("el remito", "los pendientes no se entendieron", man.html)
    if (!items.length) throw new Freno("revisar", tx.sin_pendientes_np, false, man.html)
    if (items.some((x) => x.pedido !== null && x.pedido !== d.npCodigo)) throw formato("el remito", "vinieron renglones de otra NP", man.html)
    const leidos = costosItemsRemito(man.html)
    const elegidos = new Map<string, number>() // id del renglón de Zomatik → cantidad
    costos = {}
    for (const rg of d.renglones) {
      const mio = items.filter((x) => esItemDe(x, { codigo: rg.articuloCodigo, nombre: rg.articuloNombre }))
      if (!mio.length) throw new Freno("revisar", tx.sin_pendiente(rg.articuloNombre), false, man.html)
      if (mio.length > 1) throw new Freno("revisar", tx.renglon_doble(rg.articuloNombre), false, man.html)
      const it = mio[0]
      costos[rg.articuloCodigo] = leidos.get(it.id) ?? null
      if (it.pendiente === null || rg.cantidad > it.pendiente + 0.001) {
        const fr = new Freno("revisar", tx.supera(it.nombreArticulo, it.pendiente, rg.cantidad))
        fr.aviso = tx.aviso_supera
        throw fr
      }
      if (!it.sinControlStock && d.deposito !== 99 && (it.stock === null || rg.cantidad > it.stock + 0.001)) {
        const fs = new Freno("pendiente", tx.sin_stock(it.nombreArticulo, it.stock), true)
        fs.sinStock = true
        throw fs
      }
      elegidos.set(it.id, rg.cantidad)
    }

    // El número, justo antes de grabar: usado → el siguiente (hasta 5); fuera del talonario → revisar y aviso
    await aRebucret(nav)
    await marcar("numero_remito")
    for (let i = 0; ; i++) {
      const rv = await nav.get(`_validarnumeroremito.php?fcomprobante=${d.comprobante}&fnumero=${numero}&rnd=${azar()}`)
      const v = numeroRemitoLibre(rv.html, rv.status)
      if (v.libre) break
      if (i === 0 && guardadoNoEsta && v.motivo === "usado")
        return { estado: "revisar", mensaje: `El remito ${pref} ${numero} figura usado en Zomatik pero no aparece en el listado: puede ser el nuestro de un corte. Revisalo en Zomatik antes de seguir.`, paso: "buscar_remito", grabado: true }
      if (v.motivo === "fuera") {
        const f2 = new Freno("revisar", `El talonario de ${pref} se terminó (${pref} ${numero} no está cargado en Zomatik). Cargá un talonario nuevo y tocá ${tx.boton}. No se grabó nada.`)
        f2.aviso = `Cargar talonario nuevo de ${pref} en Zomatik`
        f2.olvidarNumero = true
        throw f2
      }
      if (v.motivo !== "usado") throw formato("el remito", `la validación del número respondió "${v.texto}"`)
      if (i >= 4) throw dato(`Los ${pref} ${d.numero} a ${numero} ya están usados en Zomatik. Revisá el talonario.`)
      numero = siguiente(numero)
    }
    // Justo antes de grabar: ¿la NP tiene un remito que no hizo el sistema? (deja la sucursal en 18)
    await marcar("comprobantes_np")
    const am = await remitoAManoEnNp(nav, { npCodigo: d.npCodigo, nuestros: d.nuestros || [] }, { azar })
    if (am.estado === "ilegible") throw new Freno("pendiente", am.mensaje, true)
    if (am.estado === "a_mano") return { estado: "revisar", aMano: am.numeros, mensaje: msjRemitoAMano(am.numeros), paso: "comprobantes_np" }
    await marcar("grabar_remito", { numero })
    const valores: Record<string, string> = {
      ...delCliente, comprobante: d.comprobante, numero, fecha: d.fecha, fentrega: d.fecha, deposito: String(d.deposito), transporte: "1",
      entrega_direccion: entregaDireccion, entrega_localidad: entregaLocalidad, lote, patente: d.patente || "", observaciones: d.observaciones, observacionesimp: d.observacionesimp,
    }
    // «Continuar» precarga TODO lo pendiente: cada renglón con su cantidad y todos los demás en 0
    const renglones = items.flatMap((x) => x.campos.map((c) => (c.nombre.toLowerCase() === `cantidad${x.id}` ? { nombre: c.nombre, valor: elegidos.has(x.id) ? cantidadTexto(elegidos.get(x.id)!) : "0" } : c)))
    const nombresItems = new Set([...renglones, ...camposSueltosRemito(man.html)].map((c) => c.nombre))
    const base = conValores(f.orden.filter((c: CampoForm) => !nombresItems.has(c.nombre)), valores)
    const todos = [...base, ...camposSueltosRemito(man.html), ...renglones]
    const g = esMultipart(alta.html, /grabar_remitos/i)
      ? await (async () => { const m = multipartLatin1(todos, boundary); return nav.post("grabar_remitos.php?codigo=0", m.cuerpo, m.tipo) })()
      : await nav.post("grabar_remitos.php?codigo=0", ascii(queryLatin1(todos.map((c) => [c.nombre, c.valor]))), "application/x-www-form-urlencoded")
    const no = rechazo(g)

    await marcar("verificar_remito")
    const x = await remitoPorNumero(nav, numero, d.marca, d.fecha, o.hoy, azar)
    if (x?.de === "nuestro") return { estado: "ok", mensaje: null, numero: `${pref} ${numero}`, codigo: x.codigo, paso: "verificar_remito", grabado: true }
    if (!x && no) return { estado: "error", mensaje: `Zomatik no aceptó el remito: ${no}`, paso: "grabar_remito", recorte: recorte(g.html) }
    return { estado: "revisar", mensaje: x ? `El remito ${pref} ${numero} existe pero ${x.de === "ilegible" ? "no se pudo leer" : "sin la marca"}: revisalo en Zomatik.` : `Zomatik grabó pero el remito ${pref} ${numero} no aparece. Revisalo en Zomatik.`, paso: "verificar_remito", grabado: true, recorte: recorte(g.html) }
  })
  return costos ? { ...r, costos } : r
}

