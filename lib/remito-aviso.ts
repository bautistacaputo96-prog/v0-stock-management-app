/**
 * Aviso del remito R / X distinto de lo habitual (docs/specs/2026-12-03-aviso-remito-rx.md).
 *
 * Programación, al guardar el pedido: se compara el R/X elegido con lo que corresponde a la obra. El tipo esperado sale
 * de la fuente más específica que dé un tipo (D1):
 *   (1) proyecto abierto de la obra (PRO → R, PRO2 → X) → (2) obra «siempre R/X» → (3) historial de la obra →
 *   (4) cliente «siempre R/X» → (5) historial del cliente.
 * Historial (D2): últimos 10 pedidos con R/X cargado (sin cancelados ni el que se edita, las dos plantas). Predomina un
 * tipo con al menos 4 pedidos y el 80 %. Obra con menos de 4 → se mira el cliente; obra con 4 o más sin predominio
 * (mixta) → no se avisa.
 * Dos niveles (D3): «frena» si la NP del pedido es de otro comprobante (Zomatik no la puede remitir); «confirmar» con
 * motivo en los cinco casos de D1. Al editar (D6), «confirmar» solo si cambió el R/X y «frena» si cambió el R/X o la NP.
 *
 * Entrega: «Cambiar solo en este remito» a un tipo distinto del resuelto pide motivo (avisoTipoDespacho).
 * Sin base ni red: las consultas las hace la pantalla y, si fallan, esa fuente no cuenta. Sin montos en ningún texto.
 */

export const REMITO_AVISO_ULTIMOS = 10
export const REMITO_AVISO_MINIMO = 4
export const REMITO_AVISO_PROPORCION = 0.8
/** D3 (lo decide el dueño): la NP de otro comprobante frena. En false pasa a «confirmar» con motivo. */
export const FRENA_NP_DISTINTA = true

export type TipoRx = "R" | "X"

export type PedidoPrevioRemito = {
  id: string
  status?: string | null
  remito_tipo?: string | null
  scheduled_arrival_time?: string | null
  created_at?: string | null
}

export type FuenteRemito = "proyecto" | "obra" | "historial_obra" | "cliente" | "historial_cliente"

export type TipoEsperado = {
  tipo: TipoRx
  fuente: FuenteRemito
  /** proyecto: número y obra (de Zomatik); historial: cuántos de cuántos. */
  detalle: { numero?: string; obra?: string | null; n?: number; total?: number }
}

export type ProyectoObraRemito = { numero: string; obra: string | null; remito: TipoRx | null }

export type NpDelPedido = { tipo: TipoRx; texto: string; clase: "saldo" | "proyecto" | "vigente" }

export type AvisoRemitoPedido = {
  nivel: "frena" | "confirmar"
  titulo: string
  texto: string
  /** El tipo que se propone con «Cambiar a …». */
  sugerido: TipoRx
  /** Para Actividad («Aviso de remito aceptado»). */
  corto: string
}

export const TITULO_CONFIRMAR = "Remito distinto de lo habitual"
export const TITULO_FRENA = "El remito no coincide con la NP"

/** «con factura (R)» / «sin factura (X)» */
export const textoTipoRx = (t: TipoRx) => (t === "R" ? "con factura (R)" : "sin factura (X)")

const CANCELADOS = ["cancelled", "canceled", "cancelado"]
const fecha = (v: string | null | undefined) => {
  const t = Date.parse(String(v ?? ""))
  return Number.isFinite(t) ? t : -Infinity
}
const esTipo = (v: unknown): v is TipoRx => v === "R" || v === "X"

/** PRO → R, PRO2 → X (por `comprobante`; si falta, por el prefijo del número). null si no se sabe. */
export function remitoDeProyecto(p: { comprobante?: string | null; numero?: string | null }): TipoRx | null {
  const c = String(p?.comprobante ?? "").trim().toUpperCase()
  if (c) return c === "PRO" ? "R" : c === "PRO2" ? "X" : null
  const n = String(p?.numero ?? "").trim().toUpperCase()
  if (/^PRO2\s/.test(n)) return "X"
  if (/^PRO\s/.test(n)) return "R"
  return null
}

/** Tipo que predomina en los últimos pedidos (sin cancelados, sin `excluirId`, sin tipo null), o null. */
export function tipoPredominante(
  previos: PedidoPrevioRemito[] | null | undefined,
  excluirId?: string | null,
): { tipo: TipoRx; n: number; total: number } | { tipo: null; total: number } {
  const ultimos = (previos || [])
    .filter((p) => p && p.id !== excluirId && !CANCELADOS.includes(String(p.status || "").toLowerCase()) && esTipo(p.remito_tipo))
    .sort((a, b) => fecha(b.scheduled_arrival_time) - fecha(a.scheduled_arrival_time) || fecha(b.created_at) - fecha(a.created_at))
    .slice(0, REMITO_AVISO_ULTIMOS)
  const total = ultimos.length
  if (total < REMITO_AVISO_MINIMO) return { tipo: null, total }
  for (const t of ["R", "X"] as TipoRx[]) {
    const n = ultimos.filter((p) => p.remito_tipo === t).length
    if (n >= REMITO_AVISO_PROPORCION * total - 1e-9) return { tipo: t, n, total }
  }
  return { tipo: null, total }
}

/** D1: la primera fuente que da tipo, o null. */
export function tipoEsperado(o: {
  /** Los proyectos abiertos de la obra (`de_la_obra`). */
  proyectosObra: ProyectoObraRemito[] | null | undefined
  obraTipo: TipoRx | null | undefined
  clienteTipo: TipoRx | null | undefined
  /** null = la consulta falló o tardó (esa fuente no cuenta). */
  pedidosObra: PedidoPrevioRemito[] | null | undefined
  pedidosCliente: PedidoPrevioRemito[] | null | undefined
  excluirId?: string | null
}): TipoEsperado | null {
  // (1) Proyecto: solo si todos los de la obra que se sabe qué son van igual (uno PRO y otro PRO2 → sigue)
  const conTipo = (o.proyectosObra || []).filter((p) => esTipo(p.remito))
  const tipos = new Set(conTipo.map((p) => p.remito))
  if (tipos.size === 1) {
    const p = conTipo[0]
    return { tipo: p.remito as TipoRx, fuente: "proyecto", detalle: { numero: p.numero, obra: p.obra } }
  }
  // (2) Obra marcada
  if (esTipo(o.obraTipo)) return { tipo: o.obraTipo, fuente: "obra", detalle: {} }
  // (3) Historial de la obra (mixta con 4 o más: no se avisa ni se mira el cliente)
  if (o.pedidosObra) {
    const h = tipoPredominante(o.pedidosObra, o.excluirId)
    if (h.tipo) return { tipo: h.tipo, fuente: "historial_obra", detalle: { n: h.n, total: h.total } }
    if (h.total >= REMITO_AVISO_MINIMO) return null
  }
  // (4) Cliente marcado
  if (esTipo(o.clienteTipo)) return { tipo: o.clienteTipo, fuente: "cliente", detalle: {} }
  // (5) Historial del cliente (todas sus obras)
  if (o.pedidosCliente) {
    const h = tipoPredominante(o.pedidosCliente, o.excluirId)
    if (h.tipo) return { tipo: h.tipo, fuente: "historial_cliente", detalle: { n: h.n, total: h.total } }
  }
  return null
}

/** El aviso al guardar el pedido: null (guardar), «frena» o «confirmar» (con motivo). */
export function avisoRemitoPedido(o: {
  elegido: TipoRx
  esperado: TipoEsperado | null
  /** NP que define el comprobante: la con saldo elegida, el proyecto elegido, o la vigente del pedido (al editar). */
  np: NpDelPedido | null
  /** La elección es «NP nueva» (suma la línea de «sale de lista» en el aviso del proyecto). */
  npNueva?: boolean
  /** D6; ausente = alta. */
  edicion?: { cambioTipo: boolean; cambioNp: boolean }
  clienteNombre?: string | null
  /** Para las pruebas; por defecto FRENA_NP_DISTINTA. */
  frenaNpDistinta?: boolean
}): AvisoRemitoPedido | null {
  const { elegido, esperado, np, edicion } = o
  const T = textoTipoRx
  // Nivel «frena»: la NP del pedido es de otro comprobante
  if (np && np.tipo !== elegido && (!edicion || edicion.cambioTipo || edicion.cambioNp)) {
    const texto =
      np.clase === "saldo"
        ? `La NP ${np.texto} es ${T(np.tipo)} y el remito dice ${T(elegido)}. Cambiá el remito o elegí otra NP.`
        : np.clase === "proyecto"
          ? `El proyecto ${np.texto} va ${T(np.tipo)}: su NP sale así. Cambiá el remito o elegí otra NP.`
          : `El pedido ya tiene la NP ${np.texto}, ${T(np.tipo)}. Con ${T(elegido)}, los remitos no entran en esa NP. Si de verdad cambia, avisale a un gerencial.`
    const corto =
      np.clase === "proyecto"
        ? `proyecto elegido ${np.texto} es ${np.tipo}; se eligió ${elegido}`
        : np.clase === "saldo"
          ? `NP elegida ${np.texto} es ${np.tipo}; se eligió ${elegido}`
          : `NP del pedido ${np.texto} es ${np.tipo}; se eligió ${elegido}`
    const frena = o.frenaNpDistinta ?? FRENA_NP_DISTINTA
    return { nivel: frena ? "frena" : "confirmar", titulo: TITULO_FRENA, texto, sugerido: np.tipo, corto }
  }
  // Nivel «confirmar»: lo esperado para la obra (al editar, solo si cambió el R/X)
  if (!esperado || esperado.tipo === elegido) return null
  if (edicion && !edicion.cambioTipo) return null
  const e = esperado.tipo
  const d = esperado.detalle
  const cliente = (o.clienteNombre || "").trim() || "Este cliente"
  let texto: string
  let corto: string
  switch (esperado.fuente) {
    case "proyecto":
      texto = `Esta obra tiene el proyecto ${d.numero}${d.obra ? ` «${d.obra}»` : ""}, que va ${T(e)}. Elegiste ${T(elegido)}.`
      if (o.npNueva) texto += " Con NP nueva sale de lista y hay que rehacerla."
      corto = `proyecto ${d.numero} es ${e}; se eligió ${elegido}`
      break
    case "obra":
      texto = `Esta obra está marcada «siempre ${T(e)}». Elegiste ${T(elegido)}.`
      corto = `obra marcada siempre ${e}; se eligió ${elegido}`
      break
    case "historial_obra":
      texto = `Esta obra va ${T(e)}: ${d.n} de sus últimos ${d.total} pedidos. Elegiste ${T(elegido)}.`
      corto = `obra: ${d.n} de ${d.total} pedidos ${e}; se eligió ${elegido}`
      break
    case "cliente":
      texto = `${cliente} está marcado «siempre ${T(e)}». Elegiste ${T(elegido)}.`
      corto = `cliente marcado siempre ${e}; se eligió ${elegido}`
      break
    case "historial_cliente":
      texto = `${cliente} va ${T(e)}: ${d.n} de sus últimos ${d.total} pedidos. Elegiste ${T(elegido)}.`
      corto = `cliente: ${d.n} de ${d.total} pedidos ${e}; se eligió ${elegido}`
      break
  }
  return { nivel: "confirmar", titulo: TITULO_CONFIRMAR, texto, sugerido: e, corto }
}

/** Texto del aviso de la Entrega y texto corto para `aviso_remito`. `origen`: de dónde salió el tipo resuelto. */
export function avisoTipoDespacho(o: {
  resuelto: TipoRx
  origen: "pedido" | "obra" | "cliente" | "dia"
  elegido: TipoRx
  /** Las NP vigentes del pedido de otro comprobante que el elegido. */
  npNumeros: string[]
}): { texto: string; corto: string } {
  const T = textoTipoRx
  const va = `Este remito va ${T(o.elegido)}.`
  let texto: string
  let quien: string
  switch (o.origen) {
    case "obra":
      texto = `La obra va siempre ${T(o.resuelto)}. ${va}`
      quien = "la obra"
      break
    case "cliente":
      texto = `El cliente va siempre ${T(o.resuelto)}. ${va}`
      quien = "el cliente"
      break
    case "dia":
      texto = `Hoy se respondió ${T(o.resuelto)} para este cliente. ${va}`
      quien = "la respuesta del día"
      break
    default:
      texto = `El pedido dice ${T(o.resuelto)}. ${va}`
      quien = "el pedido"
  }
  const nps = (o.npNumeros || []).filter(Boolean)
  if (nps.length) texto += ` La NP del pedido es ${nps.join(", ")}: este remito no va a pasar solo a Zomatik.`
  return { texto, corto: `remito ${o.elegido} y ${quien} dice ${o.resuelto}` }
}
