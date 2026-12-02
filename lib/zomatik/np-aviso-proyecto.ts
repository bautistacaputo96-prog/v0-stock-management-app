/**
 * Proyecto de la obra en el formulario del pedido (02/12/2026, docs/specs/2026-12-02-aviso-np-proyecto.md): un cliente
 * con proyectos abiertos en Zomatik tuvo pedidos programados con «NP nueva» (precio de lista: quedan como deuda en la
 * cuenta corriente y hay que rehacer los remitos) aunque la obra estaba vinculada a su proyecto; y uno de una obra del
 * proyecto A salió contra el proyecto B del mismo cliente.
 *
 *   1. Alta: con cliente y obra, si la obra tiene su proyecto (el guardado en la obra o el único abierto vinculado a la
 *      obra), arranca con «NP de un proyecto» y ese proyecto. Nunca pisa lo que eligió la persona.
 *   2. «NP nueva» y el cliente tiene proyectos abiertos: aviso ámbar (no frena el guardado).
 *   3. Proyecto elegido que no es el de la obra: aviso ámbar.
 *
 * Funciones puras (sin base ni red).
 */

/** Lo que usa esta lógica de un proyecto de `/api/zomatik/np/proyectos?client_id=&site_id=`. */
export type ProyectoObra = { codigo: number; numero: string; obra: string | null; de_la_obra: boolean }

/** Lo que usa esta lógica de la elección de NP del pedido (`EleccionNp`). */
type Eleccion = { tipo: string; proyecto_codigo: number | null; tope_m3?: number | null; np_id?: string | null }

export const MAX_AVISO_PROYECTOS = 3

/** El proyecto de la obra: el guardado en la obra si está abierto; si no, el único abierto vinculado a la obra. */
export function proyectoDeLaObra(proyectos: ProyectoObra[], obraProyecto: number | null | undefined): ProyectoObra | null {
  if (obraProyecto) {
    const guardado = proyectos.find((p) => p.codigo === obraProyecto)
    if (guardado) return guardado
  }
  const deLaObra = proyectos.filter((p) => p.de_la_obra)
  return deLaObra.length === 1 ? deLaObra[0] : null
}

/** La elección por defecto, sin tocar: «NP nueva» sin proyecto ni NP. */
const esNuevaSinTocar = (v: Eleccion) => v.tipo === "nueva" && !v.proyecto_codigo && !v.np_id

/**
 * ¿Qué elección proponer al llegar los proyectos del cliente y la obra? null = no cambiar nada.
 *
 * - `proponer`: quien llama dice que la persona todavía no eligió el tipo de NP (en el alta) o que el pedido no tiene
 *   elección guardada (al editar).
 * - `alta`: en el alta vale el proyecto de la obra (guardado en la obra o el único vinculado). Al editar, como hasta
 *   ahora: solo el guardado en la obra y solo si sigue en «NP nueva» sin tocar.
 * - `propuestoAntes`: el proyecto que se propuso solo antes (con otra obra o cliente). Si la elección sigue siendo esa,
 *   se cambia al de la obra nueva o vuelve a «NP nueva» (no queda el proyecto de otra obra).
 */
export function propuestaDeProyecto(o: {
  proponer: boolean
  alta: boolean
  valor: Eleccion
  proyectos: ProyectoObra[]
  obraProyecto: number | null | undefined
  propuestoAntes?: number | null
}): { tipo: "proyecto"; proyecto_codigo: number } | { tipo: "nueva" } | null {
  if (!o.proponer) return null
  if (!o.alta) return o.obraProyecto && esNuevaSinTocar(o.valor) ? { tipo: "proyecto", proyecto_codigo: o.obraProyecto } : null
  const propio = o.valor.tipo === "proyecto" && !!o.propuestoAntes && o.valor.proyecto_codigo === o.propuestoAntes && !o.valor.tope_m3
  if (!esNuevaSinTocar(o.valor) && !propio) return null
  const p = proyectoDeLaObra(o.proyectos, o.obraProyecto)
  if (p) return o.valor.tipo === "proyecto" && o.valor.proyecto_codigo === p.codigo ? null : { tipo: "proyecto", proyecto_codigo: p.codigo }
  return propio ? { tipo: "nueva" } : null
}

/** "P-0012 «Barrio Los Álamos»" (sin obra, solo el número). */
export const textoProyecto = (p: { numero: string; obra: string | null }) => `${p.numero}${p.obra ? ` «${p.obra}»` : ""}`

export type AvisoProyectoNp =
  /** «NP nueva» y la obra tiene proyecto abierto. */
  | { tipo: "obra_con_proyecto"; texto: string }
  /** «NP nueva», la obra sin proyecto y el cliente con proyectos abiertos (lista corta). */
  | { tipo: "cliente_con_proyectos"; texto: string; lista: string[]; resto: number }
  /** Proyecto elegido que no es el de la obra. */
  | { tipo: "otro_proyecto"; texto: string }

/**
 * El aviso del bloque de la NP (o null). Mismas condiciones que el aviso de NP con saldo: con la llave de la planta, el
 * cliente elegido y el pedido sin NP propia (al editar, si ya tiene NP no se avisa).
 */
export function avisoProyectoNp(o: {
  activo: boolean
  lista: boolean
  soloLectura?: boolean
  clientId: string | null | undefined
  clienteNombre?: string | null
  valor: Eleccion
  /** null = todavía no llegaron. */
  proyectos: ProyectoObra[] | null
  obraProyecto?: number | null
  yaTieneNp: boolean
  fueraDeNp?: boolean
  max?: number
}): AvisoProyectoNp | null {
  if (!o.activo || !o.lista || o.soloLectura || !o.clientId || !o.proyectos?.length) return null
  if (o.yaTieneNp || o.fueraDeNp) return null
  const deLaObra = o.proyectos.filter((p) => p.de_la_obra)
  const conDato = (o.obraProyecto && o.proyectos.find((p) => p.codigo === o.obraProyecto)) || null
  // El de la obra primero (el guardado en la obra, si está)
  const obra = conDato ? [conDato, ...deLaObra.filter((p) => p.codigo !== conDato.codigo)] : deLaObra
  const sufijo = "Con NP nueva sale a precio de lista y queda como deuda."

  if (o.valor.tipo === "nueva" && !o.valor.np_id) {
    if (obra.length === 1) return { tipo: "obra_con_proyecto", texto: `Esta obra tiene el proyecto ${textoProyecto(obra[0])} abierto. ${sufijo}` }
    if (obra.length > 1) return { tipo: "obra_con_proyecto", texto: `Esta obra tiene proyectos abiertos: ${obra.map(textoProyecto).join(", ")}. ${sufijo}` }
    const max = o.max ?? MAX_AVISO_PROYECTOS
    const quien = (o.clienteNombre || "").trim() || "El cliente"
    return {
      tipo: "cliente_con_proyectos",
      texto: `${quien} tiene proyectos abiertos en Zomatik. ¿Va con NP nueva (precio de lista)?`,
      lista: o.proyectos.slice(0, max).map(textoProyecto),
      resto: Math.max(0, o.proyectos.length - max),
    }
  }

  if (o.valor.tipo === "proyecto" && o.valor.proyecto_codigo && obra.length) {
    if (obra.some((p) => p.codigo === o.valor.proyecto_codigo)) return null
    const elegido = o.proyectos.find((p) => p.codigo === o.valor.proyecto_codigo)
    if (!elegido) return null
    const vinculada = obra.length === 1 ? `al ${textoProyecto(obra[0])}` : `a ${obra.map(textoProyecto).join(", ")}`
    return { tipo: "otro_proyecto", texto: `La obra está vinculada ${vinculada}. Elegiste ${textoProyecto(elegido)}.` }
  }
  return null
}
