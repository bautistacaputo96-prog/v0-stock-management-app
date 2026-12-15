"use client"
/**
 * Bloque "Nota de pedido (Zomatik)" del formulario del pedido (Z2, decisiones del 22/10 y del 23/10, sección 25):
 *   - NP nueva: NP o NP2 según el remito (R/X), con la lista activa (el robot la elige; no se muestra).
 *   - NP de un proyecto: un proyecto abierto del cliente, como el botón MATERIAL. Muestra lo disponible en m³
 *     (≈ de la copia y lo que trajo "Continuar" la última vez) y avisa si el pedido no entra (20.4).
 *   - Traer NP de Zomatik (17/11, docs/specs/2026-11-17-traer-np-de-zomatik.md): el número de una NP que ya está en
 *     Zomatik (cargada a mano) con "Buscar", y abajo las NP con saldo del mismo cliente, artículo y planta (Reprogramar).
 *     El pedido toma lo que necesita de esa NP (no genera otra); si no alcanza, el resto en una NP nueva.
 * Al editar, el bloque se habilita recién cuando llegó la elección guardada (así no se pisa). Si el pedido cambió de
 * fecha y ya tiene NP, pregunta si se mueve la NP.
 * Con la llave de la planta apagada: "NP: se carga a mano en Zomatik", como hoy.
 * Si al cliente o a la fórmula les falta el vínculo con Zomatik, avisa y ofrece "Vincular" (04/11, quien programa).
 * Precio por m³ (16/11, docs/specs/2026-11-16-precio-en-programacion.md): una línea, SOLO con precios_np.editar (si no,
 * no existe ni se pide nada). Se puede cambiar hasta que sale la NP; vacío = el de la lista. Precio neto (sin IVA).
 * Editar la NP (18/11, docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md): con una sola NP y editable, al cambiar
 * los m³ avisa "Al guardar, la NP …1194 pasa a 9 m³." (se edita la misma NP en Zomatik, sin NP adicional).
 * Traer NP primero (02/12, docs/specs/2026-12-02-traer-np-primero.md): «Buscar» con el número y el cliente (la fórmula ya
 * no hace falta). La planta se manda solo si hay fórmula; sin fórmula, la NP trae la planta y la fórmula del pedido
 * (`onTraida`, solo en el alta). En el alta, avisa si la NP elegida dejó de servir porque cambiaron cliente, fórmula o planta.
 * Aviso de NP con saldo (30/11): con «NP nueva» y el cliente elegido, si el cliente tiene NP con saldo sin remitir (en el
 * sistema o pendientes en Zomatik) avisa solo y ofrece «Usar esta NP» (components/zomatik/np-aviso-saldo.tsx).
 * Proyecto de la obra (02/12, docs/specs/2026-12-02-aviso-np-proyecto.md): en el alta arranca con el proyecto de la obra
 * (el guardado en la obra o el único abierto vinculado) si la persona no eligió; avisa si va con «NP nueva» y el cliente
 * tiene proyectos abiertos, o si el proyecto elegido no es el de la obra (lib/zomatik/np-aviso-proyecto.ts).
 * Freno (03/12, docs/specs/2026-12-03-np-varios-articulos.md 3.7): si alguna NP con saldo del sistema es del mismo
 * hormigón, el aviso frena el guardado hasta «Usar esta NP» o «No sirve» con motivo (`onBloqueoSaldo` le pasa a quien
 * llama lo que frena y el descarte confirmado).
 * Saldo del cliente (04/12, docs/specs/2026-12-04-saldo-cliente.md): «Ver todo el saldo del cliente» abre el reporte de
 * Zomatik (components/zomatik/np-saldo-cliente.tsx); con «Traer NP de Zomatik» el pedido usa TODAS las NP con saldo que
 * sirven (también las del mismo hormigón de la otra planta) y la línea dice cuánto toma de cada una. «No usar» de una NP
 * ya en el sistema va al descarte del pedido (por `onBloqueoSaldo`, como «No sirve»).
 * NP reservada por un pedido viejo (08/12, docs/specs/2026-12-04-np-reservada-vieja.md): la lista de NP con saldo trae
 * también las reservadas por pedidos de días pasados que no se despacharon (sin las de este pedido). Con la función de la
 * base (`pasarVieja`) el aviso las ofrece y frenan; sin ella, solo se informan. El reparto automático no las toma: solo la
 * elegida, con lo libre más lo reservado.
 * NP sin programar (08/12, docs/specs/2026-12-08-np-sin-programar.md): al usar una (aviso, caja o «Traer NP»),
 * `onPrecargaNp` le pasa a quien llama la NP con sus datos para completar los campos que nadie tocó.
 * Precios por renglón (11/12, docs/specs/2026-12-11-pedido-precio-items.md): con «Precio en la NP», la base con sus
 * columnas y NP nueva (o el resto de un proyecto con tope) editable, el bloque «Precios de la NP (sin IVA)» (hormigón,
 * m³ bombeados, bomba, fibra) en lugar de las líneas del precio, la fibra y el bombeo. Ya salida una NP nueva del
 * pedido, una línea gris con los precios de los renglones (el hormigón, con su línea de siempre).
 * Agregar el bombeo (15/12, docs/specs/2026-12-15-np-agregar-bombeo.md, sección 8): si la NP salió sin el bombeo y se le
 * puede agregar, el mismo bloque solo con las filas del bombeo («Bombeo para agregar a la NP …»); el resto, en la línea gris.
 */
import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { actualizarCopiaZomatik, cargarNpSaldos, cargarNpSaldosConVieja, leerPrecioNp, traerNpDeZomatik, type EleccionNp, type EstadoPedidoNp, type NpSaldo, type PlantaNpResumen, type PrecioNp } from "@/lib/zomatik/np-cliente"
import { NpChip } from "@/components/zomatik/np-chip"
import { usePermisos } from "@/lib/current-user"
import { puedeCon, puedeVincularDesdePedido } from "@/lib/permisos"
import { MSJ_LISTA_SIN_REMITO, MSJ_PRECIO_INVALIDO, MSJ_SIN_CLIENTE, MSJ_TRAER, candidatasParaElegir, diferenciaConLista, filasPreciosNp, puedeBuscarNp, esFaltaDeVinculo, esperandoVinculo, precioDeTexto, precioValido, textoPrecio, type CandidataFormula, type PrecioNpForm, type PreciosItemsForm } from "@/lib/zomatik/np"
import { fibraValida, kgDeFibra, textoBolsitas, textoKg } from "@/lib/fibra"
import { FibraNpAviso } from "@/components/despacho/fibra-np-aviso"
import { BombeoNpAviso } from "@/components/despacho/bombeo-np-aviso"
import { MSJ_AGREGAR_EN_MINUTOS, MSJ_AGREGAR_PONE_PRECIO, bombeoDelPedido, bombeoParaNp, textoBombas, textoNum, tituloAgregarBombeo, type Bombeo, type PedidoBombeo, type TipoBomba } from "@/lib/bombeo"
import { BloquePreciosNp, LineaPreciosEnNp, type FilaPrecioEditable } from "@/components/zomatik/precios-np"
import { NpAvisoSaldo } from "@/components/zomatik/np-aviso-saldo"
import { NpElegirFormula } from "@/components/zomatik/np-elegir-formula"
import { NpSaldoCliente } from "@/components/zomatik/np-saldo-cliente"
import { NpAlertaSaldo, useCuentaSaldo } from "@/components/zomatik/np-alerta-saldo"
import { MSJ_SALDO } from "@/lib/zomatik/saldo-cliente"
import { lineaRepartoSaldo, npsParaUsar } from "@/lib/zomatik/np"
import { bloqueoDe, candidatosAvisoNp, debeAvisarNpConSaldo, descarteCubre, npsQueFrenan, type BloqueoSaldo, type CandidatoAvisoNp, type DescarteSaldoForm } from "@/lib/zomatik/np-aviso-saldo"
import { avisoProyectoNp, propuestaDeProyecto } from "@/lib/zomatik/np-aviso-proyecto"
import { disponibleCon, textoCajaReservada } from "@/lib/zomatik/np-reservada"

type Proyecto = {
  codigo: number; numero: string; obra: string | null; saldo_m3: number | null; saldo_pct: number | null; estimado: boolean
  disponible_m3: number | null; disponible_articulo: string | null; disponible_at: string | null; de_la_obra: boolean
}

const m3t = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
const fechaCorta = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) : "")

/** Lo que le queda al proyecto: lo de "Continuar" si lo hay (lo dijo Zomatik), si no el ≈ de la copia. */
export function disponibleProyecto(p: Proyecto | undefined | null): { m3: number | null; estimado: boolean } {
  if (!p) return { m3: null, estimado: true }
  if (p.disponible_m3 !== null && p.disponible_m3 !== undefined) return { m3: Number(p.disponible_m3), estimado: false }
  return { m3: p.saldo_m3, estimado: p.estimado }
}

const OPCIONES = [
  ["nueva", "NP nueva", "NP o NP2 según el remito"],
  ["proyecto", "NP de un proyecto", "Contra un proyecto abierto"],
  ["saldo", "Traer NP de Zomatik", "Por número, o una con saldo"],
] as const

/** Lo que pasó con el último "Buscar" (una línea): gris informativo, ámbar no se pudo, verde listo. Sin montos. */
type EstadoBusqueda = { color: "gris" | "ambar" | "verde"; texto: string; avisos?: string[]; motivo?: string; formulas?: CandidataFormula[]; datos?: string[] }

export function NpBloque({
  planta, clientId, clienteNombre, siteId, formulaId, m3, valor, onCambio, onM3, soloLectura, estado, proponer, alta, lista, fallo, fechaCambiada, moverFecha, onMoverFecha, faltan, onVincular,
  precio, onPrecio, remito, onRemito, onFormula, pedidoId, plantId, despachado, fibraKgM3, onTraida, nombrePlanta, onCambiarFormula, onBloqueoSaldo, pedirVerSaldo,
  onPrecargaNp, bombeo, preciosItems, onPreciosItems, formulaNombre,
}: {
  planta: PlantaNpResumen | undefined
  clientId: string
  /** Nombre del cliente, para el aviso "{Cliente} tiene proyectos abiertos en Zomatik". */
  clienteNombre?: string | null
  siteId: string
  formulaId: string
  m3: number
  valor: EleccionNp
  /** `auto`: la propuso el bloque solo (el proyecto de la obra), no la persona. */
  onCambio: (v: EleccionNp, auto?: boolean) => void
  onM3: (m3: number) => void
  soloLectura?: boolean
  /** Al editar: las NP que ya tiene el pedido. */
  estado?: EstadoPedidoNp | null
  /** Proponer solo el proyecto de la obra: en el alta (si la persona no eligió), o si el pedido todavía no tiene elección guardada. */
  proponer: boolean
  /** Alta (pedido nuevo): vale el proyecto guardado en la obra o el único abierto vinculado. Al editar, solo el guardado. */
  alta?: boolean
  /** false mientras no llegó la elección guardada (al editar): el bloque queda deshabilitado (Guardar NO). */
  lista: boolean
  /** No se pudo leer la NP del pedido: se guarda sin tocar la elección que tenía. */
  fallo?: boolean
  /** El pedido (con NP) cambió de fecha: preguntar si se mueve la NP. */
  fechaCambiada: boolean
  moverFecha: boolean | null
  onMoverFecha: (v: boolean) => void
  /** Lo que falta vincular con Zomatik (de lo que ya está en memoria): el nombre del cliente y/o de la fórmula. */
  faltan?: { cliente: string | null; formula: string | null }
  /** Abre el cartel "Falta vincular con Zomatik" (solo si puede vincular desde el pedido). */
  onVincular?: () => void
  /** Precio por m³ de la NP (lo guarda quien llama y lo manda al guardar, solo si se tocó). */
  precio?: PrecioNpForm
  onPrecio?: (p: PrecioNpForm) => void
  /** R o X del formulario (define NP o NP2, y así la lista). */
  remito?: string | null
  /** Traer NP de Zomatik: si el pedido no tiene R/X, se pone el de la NP traída (NP → R, NP2 → X). */
  onRemito?: (r: "R" | "X") => void
  /** Aviso de NP con saldo: al usar una NP sin fórmula en el pedido, se pone la de la NP. */
  onFormula?: (formulaId: string) => void
  /** Al editar, el pedido (para saber si la NP ya salió). */
  pedidoId?: string | null
  plantId?: string
  /** Al editar, lo despachado del pedido (la NP nunca baja de eso al editarla). */
  despachado?: number | null
  /** Fibra del pedido en kg por m³ (0 = no lleva): con la llave de la fibra, la línea de la fibra de la NP. */
  fibraKgM3?: number
  /** Solo en el alta: la NP se trajo sin fórmula en el pedido → quien llama pone la planta y la fórmula de la NP. */
  onTraida?: (np: NpSaldo, remito: "R" | "X") => void
  /** Nombre de una planta (para «Planta: …» cuando la NP traída cambia la planta del pedido). */
  nombrePlanta?: (id: string | null) => string
  /** «La NP no tiene … ¿Programás alguno de estos?»: el botón tocado cambia la fórmula del pedido (alta y edición), como
   *  si la cambiara a mano, y se vuelve a buscar con esa. */
  onCambiarFormula?: (formulaId: string) => void
  /** Freno de NP nueva con saldo (03/12): lo que frena (null = nada) y el «No sirve» confirmado que lo cubre (o null). */
  onBloqueoSaldo?: (b: BloqueoSaldo | null, descarte: DescarteSaldoForm | null) => void
  /** Cada vez que cambia (y es > 0), abre «Ver todo el saldo del cliente» y lo muestra (botón de «¿Qué NP?», 04/12). */
  pedirVerSaldo?: number
  /** NP sin programar (08/12): se eligió una (aviso, caja o «Traer NP») → quien llama completa lo que nadie tocó. */
  onPrecargaNp?: (np: NpSaldo) => void
  /** La bomba del pedido (spec 2026-12-02): con la llave del bombeo, la línea del bombeo de la NP y el aviso si falta. */
  bombeo?: PedidoBombeo | null
  /** Precios por renglón de la NP (spec 2026-12-11): los guarda quien llama y los manda al guardar, solo los tocados. */
  preciosItems?: PreciosItemsForm
  onPreciosItems?: (f: (p: PreciosItemsForm) => PreciosItemsForm) => void
  /** El código de la fórmula del pedido (para «Hormigón H30» del bloque de precios). */
  formulaNombre?: string | null
}) {
  const { usuario } = usePermisos()
  const puedeVincular = puedeVincularDesdePedido(usuario) && !!onVincular
  const [proyectos, setProyectos] = useState<Proyecto[] | null>(null)
  const [sinVinculo, setSinVinculo] = useState(false)
  const [obraProyecto, setObraProyecto] = useState<number | null>(null)
  // Para la propuesta del proyecto de la obra: la elección de ahora (la respuesta llega después) y lo que se propuso solo
  const valorRef = useRef(valor)
  valorRef.current = valor
  const proponerRef = useRef(proponer)
  proponerRef.current = proponer
  const propuesto = useRef<number | null>(null)
  const [saldos, setSaldos] = useState<NpSaldo[] | null>(null)
  // Está la función de la base para pasar una NP reservada por un pedido viejo (si no, esas NP solo se informan)
  const [pasarVieja, setPasarVieja] = useState(false)
  // Para qué cliente, fórmula, planta y vuelta se pidió la lista de NP con saldo (el aviso de NP que dejó de servir solo
  // mira una lista al día)
  const [saldosClave, setSaldosClave] = useState<string | null>(null)
  const [igual, setIgual] = useState(false)
  const activo = !!planta?.activo
  const deshabilitado = !!soloLectura || !lista
  // Precio por m³: solo con el permiso (si no, ni se pide al servidor) y en un pedido que se puede cambiar
  const puedePrecio = puedeCon(usuario, "precios_np", "editar") && !soloLectura && !!precio && !!onPrecio
  const [infoPrecio, setInfoPrecio] = useState<PrecioNp | null>(null)
  const [vueltaPrecio, setVueltaPrecio] = useState(0)
  const [actualizando, setActualizando] = useState(false)
  // Lo que pasó con el último "Actualizar" (falló o se había hecho hace poco)
  const [avisoActualizar, setAvisoActualizar] = useState<string | null>(null)
  const formulaAntes = useRef(formulaId)
  // Traer NP de Zomatik: el número tipeado y lo que pasó con la búsqueda
  const [numeroNp, setNumeroNp] = useState("")
  const [buscando, setBuscando] = useState(false)
  const [busqueda, setBusqueda] = useState<EstadoBusqueda | null>(null)
  const [vueltaSaldos, setVueltaSaldos] = useState(0)
  // Aviso de NP con saldo: el número de la NP de Zomatik que se está trayendo
  const [trayendoAviso, setTrayendoAviso] = useState<string | null>(null)
  // La NP traída sin fórmula cambia la planta y la fórmula del pedido: ese cambio no borra la línea de la búsqueda
  const despuesDeTraer = useRef<{ clientId: string; formulaId: string; plantId: string } | null>(null)
  // La fórmula del pedido de AHORA (al llegar la respuesta de «Buscar» puede ser otra que al tocarlo)
  const formulaActual = useRef(formulaId)
  formulaActual.current = formulaId
  // «No sirve» del aviso de NP con saldo (03/12): el motivo y las NP que cubre
  const [descarte, setDescarte] = useState<DescarteSaldoForm | null>(null)
  const onBloqueoRef = useRef(onBloqueoSaldo)
  onBloqueoRef.current = onBloqueoSaldo
  // Saldo del cliente (04/12): el panel del reporte de Zomatik, las NP del mismo hormigón de la otra planta y «No usar»
  const [verSaldo, setVerSaldo] = useState(false)
  const panelSaldoRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!pedirVerSaldo) return
    setVerSaldo(true)
    const t = setTimeout(() => panelSaldoRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 50)
    return () => clearTimeout(t)
  }, [pedirVerSaldo])
  const [equivs, setEquivs] = useState<NpSaldo[]>([])
  // La caja del saldo (04/12): cómo quedó la lectura de Zomatik y si se cerró con «No, hacer NP nueva» sin motivo
  const [estadoCaja, setEstadoCaja] = useState<"cargando" | "ok" | "fallo" | "vacio" | null>(null)
  const [cajaOculta, setCajaOculta] = useState(false)
  // Cuántas NP con saldo tiene el cliente (copia nocturna de Zomatik + sistema): con «NP nueva», la caja sale sola si hay
  const nCliente = useCuentaSaldo(activo && lista ? clientId : "")
  const [descarteSaldo, setDescarteSaldo] = useState<(DescarteSaldoForm & { numeros: string[] }) | null>(null)

  useEffect(() => {
    if (!activo || !clientId || !lista) {
      setProyectos(null)
      setObraProyecto(null)
      return
    }
    let vivo = true
    // Mientras llega lo de este cliente y obra, no se avisa con lo del anterior
    setProyectos(null)
    fetch(`/api/zomatik/np/proyectos?client_id=${clientId}${siteId ? `&site_id=${siteId}` : ""}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (!vivo) return
        const ps: Proyecto[] = j?.proyectos || []
        setProyectos(ps)
        setSinVinculo(!!j?.sinVinculo)
        setObraProyecto(j?.obraProyecto ?? null)
        // El proyecto de la obra se propone solo (en el alta si la persona no eligió, o si el pedido todavía no eligió)
        const p = propuestaDeProyecto({ proponer: proponerRef.current, alta: !!alta, valor: valorRef.current, proyectos: ps, obraProyecto: j?.obraProyecto ?? null, propuestoAntes: propuesto.current })
        if (p?.tipo === "proyecto") {
          propuesto.current = p.proyecto_codigo
          onCambio({ tipo: "proyecto", proyecto_codigo: p.proyecto_codigo, tope_m3: null, np_id: null }, true)
        } else if (p?.tipo === "nueva") {
          propuesto.current = null
          onCambio({ tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null }, true)
        }
      })
      .catch(() => {
        if (!vivo) return
        setProyectos([])
        setObraProyecto(null)
        // Sin la lista no se sabe el proyecto de esta obra: si el elegido lo había puesto el bloque solo (de otra obra o
        // cliente), vuelve a «NP nueva» (misma regla que una obra sin proyecto)
        const p = propuestaDeProyecto({ proponer: proponerRef.current, alta: !!alta, valor: valorRef.current, proyectos: [], obraProyecto: null, propuestoAntes: propuesto.current })
        if (p?.tipo === "nueva") {
          propuesto.current = null
          onCambio({ tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null }, true)
        }
      })
    return () => {
      vivo = false
    }
  }, [activo, clientId, siteId, lista]) // eslint-disable-line react-hooks/exhaustive-deps

  // NP con saldo del mismo cliente, artículo y planta (para "Traer NP de Zomatik")
  const claveSaldos = `${clientId}|${formulaId}|${plantId || ""}|${pedidoId || ""}|${vueltaSaldos}`
  useEffect(() => {
    if (!activo || !clientId || !formulaId || !lista) {
      setSaldos(null)
      setSaldosClave(null)
      return
    }
    let vivo = true
    const clave = claveSaldos
    cargarNpSaldosConVieja({ clientId, formulaId, plantId: plantId || undefined, pedidoId: pedidoId || null }).then((x) => {
      if (!vivo) return
      setSaldos(x.nps)
      setPasarVieja(x.pasarVieja)
      setSaldosClave(clave)
    })
    return () => {
      vivo = false
    }
  }, [activo, clientId, formulaId, plantId, pedidoId, lista, vueltaSaldos]) // eslint-disable-line react-hooks/exhaustive-deps

  // Las NP con saldo del mismo hormigón de la otra planta (cuentan como saldo; su remito va a mano)
  useEffect(() => {
    if (!activo || !clientId || !formulaId || !plantId || !lista) {
      setEquivs([])
      return
    }
    let vivo = true
    cargarNpSaldos({ clientId, formulaId, plantId, equivalentes: true }).then((x) => vivo && setEquivs(x.filter((y) => y.equivalente)))
    return () => {
      vivo = false
    }
  }, [activo, clientId, formulaId, plantId, lista, vueltaSaldos])
  // Otro cliente, fórmula o planta: el panel y el «No usar» ya no valen
  useEffect(() => {
    setVerSaldo(false)
    setDescarteSaldo(null)
  }, [clientId, formulaId, plantId])
  useEffect(() => {
    setCajaOculta(false)
    setEstadoCaja(null)
  }, [clientId])

  // Otro cliente, fórmula o planta: lo de la búsqueda anterior ya no vale (salvo el cambio que hizo la NP traída)
  useEffect(() => {
    const d = despuesDeTraer.current
    despuesDeTraer.current = null
    if (d && d.clientId === clientId && d.formulaId === formulaId && d.plantId === (plantId || "")) return
    setBusqueda(null)
  }, [clientId, formulaId, plantId])

  useEffect(() => {
    if (!activo || !lista || !puedePrecio || !formulaId || !plantId) {
      setInfoPrecio(null)
      return
    }
    let vivo = true
    leerPrecioNp({ formulaId, plantId, remito: remito || null, pedidoId: pedidoId || null }).then((x) => vivo && setInfoPrecio(x))
    return () => {
      vivo = false
    }
  }, [activo, lista, puedePrecio, formulaId, plantId, remito, pedidoId, vueltaPrecio])

  // Otro pedido (o uno nuevo): no se muestra lo del anterior mientras llega lo de este
  useEffect(() => {
    setInfoPrecio(null)
    setAvisoActualizar(null)
  }, [pedidoId])

  // Cambió la fórmula: el precio vuelve a la lista (lo tipeado era para la otra)
  useEffect(() => {
    if (formulaAntes.current === formulaId) return
    formulaAntes.current = formulaId
    if (precio && onPrecio && precio.tocado) onPrecio({ ...precio, texto: "", tocado: false })
  }, [formulaId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Lo que puede cambiar quien llama: si se edita ahora, el precio de lista y (sin tocar) el puesto en el pedido
  const usable = !!infoPrecio && !infoPrecio.sinMigracion && infoPrecio.activo !== false
  const paraNueva = valor.tipo === "nueva" || (valor.tipo === "proyecto" && valor.tope_m3 !== null && valor.tope_m3 !== undefined)
  const editable = usable && paraNueva && !infoPrecio!.bloqueado && (infoPrecio!.estado === "ok" || infoPrecio!.estado === "no_en_lista")
  const precioLista = usable && precioValido(infoPrecio!.precio_lista) ? infoPrecio!.precio_lista! : null
  const inicial = usable && infoPrecio!.origen === "manual" && precioValido(infoPrecio!.precio_m3) ? textoPrecio(infoPrecio!.precio_m3!) : ""
  useEffect(() => {
    if (!precio || !onPrecio) return
    const texto = precio.tocado ? precio.texto : inicial
    if (precio.editable !== editable || precio.lista !== precioLista || precio.texto !== texto) onPrecio({ ...precio, texto, editable, lista: precioLista })
  }, [editable, precioLista, inicial, precio?.tocado, precio?.editable, precio?.lista, precio?.texto]) // eslint-disable-line react-hooks/exhaustive-deps

  // Precios por renglón (spec 2026-12-11-pedido-precio-items): solo con la base con sus columnas y en una NP nueva (o el
  // resto de un proyecto con tope). Las filas: lo que va a la NP nueva (sin otras NP); el bloque, si se puede editar
  const conItems = puedePrecio && usable && !!infoPrecio!.preciosItems && paraNueva && !!preciosItems && !!onPreciosItems
  // Ya salió una NP nueva del pedido (la fibra queda bloqueada; el bombeo solo si la NP lo tiene, D5 de 2026-12-15)
  const bloqueados = infoPrecio?.items?.bloqueados
  const itemsBloq = conItems && (!!infoPrecio!.items?.bloqueado || !!bloqueados?.fibra_kg)
  const conBloque = conItems && editable && !itemsBloq
  const bombaTipoPed: TipoBomba | null = bombeo?.bomba_tipo === "arrastre" || bombeo?.bomba_tipo === "pluma" ? bombeo.bomba_tipo : null
  const bDelPedido = bombeoDelPedido(bombeo)
  const filasItems = conItems ? filasPreciosNp({
    info: infoPrecio!, bombeo: bDelPedido ? bombeoParaNp({ pedido: bDelPedido, m3Np: m3 }) : null, bombaTipo: bombaTipoPed,
    kgFibra: fibraValida(fibraKgM3 ?? 0) ? kgDeFibra(fibraKgM3 ?? 0, m3) : 0, m3, formula: formulaNombre || "",
  }) : []
  // Agregar el bombeo a la NP que salió sin él (2026-12-15, sección 8): las filas del bombeo que todavía se pueden cambiar
  const npAgregar = estado?.nps.find((x) => !!x.bombeo_agregar) ?? null
  const agregarEstado = npAgregar?.bombeo_agregar ?? null
  const filasAgregar = itemsBloq && agregarEstado && agregarEstado !== "falta_articulo"
    ? filasItems.filter((f) => (f.clave === "bombeo_m3" && !bloqueados?.bombeo_m3) || (f.clave === "bomba" && !bloqueados?.bomba))
    : []
  const conAgregar = filasAgregar.length > 0
  const puestos = infoPrecio?.items
  // Lo guardado: la bomba solo si es para la bomba que pide el pedido ahora (D2)
  const inicialItems = {
    bombeo_m3: precioValido(puestos?.bombeo_m3) ? textoPrecio(puestos!.bombeo_m3!) : "",
    bomba: precioValido(puestos?.bomba) && puestos!.bomba_tipo === bombaTipoPed ? textoPrecio(puestos!.bomba!) : "",
    fibra_kg: precioValido(puestos?.fibra_kg) ? textoPrecio(puestos!.fibra_kg!) : "",
  }
  const estadoItems = (["bombeo_m3", "bomba", "fibra_kg"] as const).map((k) => {
    const f = filasItems.find((x) => x.clave === k)
    return { k, editable: (conBloque && !!f) || filasAgregar.some((x) => x.clave === k), lista: f && precioValido(f.lista) ? f.lista : null, inicial: inicialItems[k] }
  })
  const claveItems = JSON.stringify(estadoItems)
  useEffect(() => {
    if (!onPreciosItems) return
    onPreciosItems((p) => {
      let n = p
      for (const x of estadoItems) {
        const v = p[x.k]
        const texto = v.tocado ? v.texto : x.inicial
        if (v.editable !== x.editable || v.lista !== x.lista || v.texto !== texto) n = { ...n, [x.k]: { ...v, texto, editable: x.editable, lista: x.lista } }
      }
      return n
    })
  }, [claveItems, preciosItems?.bombeo_m3.tocado, preciosItems?.bomba.tocado, preciosItems?.fibra_kg.tocado]) // eslint-disable-line react-hooks/exhaustive-deps
  // Otro tipo de bomba: lo tipeado para la otra no vale (D2); queda lo guardado para esta (o vacío)
  const tipoAntes = useRef(bombaTipoPed)
  useEffect(() => {
    if (tipoAntes.current === bombaTipoPed) return
    tipoAntes.current = bombaTipoPed
    onPreciosItems?.((p) => (p.bomba.tocado ? { ...p, bomba: { ...p.bomba, texto: "", tocado: false } } : p))
  }, [bombaTipoPed]) // eslint-disable-line react-hooks/exhaustive-deps

  async function actualizarLista() {
    setActualizando(true)
    setAvisoActualizar(null)
    const r = await actualizarCopiaZomatik("precios")
    setActualizando(false)
    setAvisoActualizar(!r.ok ? r.error || "No se pudo actualizar desde Zomatik." : r.reciente ? "Se actualizó hace menos de 2 minutos: es lo último de Zomatik." : null)
    setVueltaPrecio((v) => v + 1)
  }

  /**
   * "Buscar" (o «Usar esta NP» del aviso, con el número de la pendiente): trae la NP y la deja elegida. Devuelve el error.
   * Regla de la planta: se manda solo si el pedido ya tiene fórmula; sin fórmula, el servidor la saca de la NP (o de
   * `formulaElegida`, la tocada en «¿Qué fórmula?»).
   */
  async function buscarNp(numeroAviso?: string, formulaElegida?: string): Promise<string | null> {
    const numero = (numeroAviso ?? numeroNp).trim()
    if (!puedeBuscarNp({ numero, buscando, soloLectura, formulaId, plantId })) return null
    setBuscando(true)
    if (numeroAviso) setTrayendoAviso(numeroAviso)
    else setBusqueda({ color: "gris", texto: MSJ_TRAER.buscando })
    const r = await traerNpDeZomatik({ numero, plantId: formulaId ? plantId : null, clientId, formulaId: formulaElegida || formulaId || null, remito: remito || null })
    setBuscando(false)
    setTrayendoAviso(null)
    if (!r.ok) {
      const formulas = candidatasParaElegir(r)
      const linea: EstadoBusqueda = { color: r.motivo === "elegir_formula" ? "gris" : "ambar", texto: r.error, motivo: r.motivo, formulas: formulas || undefined }
      // Desde el aviso, el error se muestra en el aviso (la elección sigue en «NP nueva»). Salvo que traiga fórmulas para
      // elegir: la pregunta y sus botones pasan a «Traer NP de Zomatik» con ese número (nunca la pregunta sin botones)
      if (numeroAviso && formulas) {
        onCambio({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: null })
        setNumeroNp(numero)
        setBusqueda(linea)
        return null
      }
      if (!numeroAviso) setBusqueda(linea)
      return r.error
    }
    onCambio({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: r.np.id })
    if (r.np.sin_programar && onPrecargaNp) onPrecargaNp(r.np)
    // Sin R/X en el pedido, el de la NP (con R/X, el servidor ya controló que coincida: otro_remito)
    if (!remito && onRemito) onRemito(r.remito)
    // Sin fórmula en el pedido: la planta y la fórmula salen de la NP (solo en el alta; cliente, m³ y fecha no se tocan).
    // Si mientras buscaba eligieron una fórmula, no se pisa (el aviso de NP que no coincide lo marca)
    const completa = !formulaId && !formulaActual.current && !!onTraida
    const cambiaPlanta = completa && !!r.np.plant_id && r.np.plant_id !== plantId
    if (completa && onTraida) {
      despuesDeTraer.current = { clientId, formulaId: r.np.formula_id || "", plantId: r.np.plant_id || plantId || "" }
      onTraida(r.np, r.remito)
    }
    setBusqueda({
      color: "verde", texto: (r.yaEstaba ? MSJ_TRAER.ya_estaba : MSJ_TRAER.ok)(r.np.numero || numero, r.np.libre), avisos: r.avisos,
      datos: cambiaPlanta && nombrePlanta ? [`Planta: ${nombrePlanta(r.np.plant_id)}`] : undefined,
    })
    setVueltaSaldos((v) => v + 1)
    return null
  }

  /** Un botón de las fórmulas que ofrece la búsqueda. `elegir_formula` (sin fórmula en el pedido): se busca con esa y,
   *  si sale, `onTraida` la pone. `otro_articulo` (la fórmula del pedido no está en la NP): la fórmula del pedido pasa a
   *  ser esa (la eligió quien programa) y se busca de nuevo; la línea de la búsqueda no se borra por ese cambio. */
  function elegirCandidata(f: CandidataFormula) {
    // Si la búsqueda no va a correr, tampoco se cambia la fórmula
    if (!puedeBuscarNp({ numero: numeroNp, buscando, soloLectura, formulaId, plantId })) return
    if (busqueda?.motivo === "otro_articulo" && onCambiarFormula) {
      despuesDeTraer.current = { clientId, formulaId: f.id, plantId: plantId || "" }
      onCambiarFormula(f.id)
    }
    buscarNp(undefined, f.id)
  }

  /** «Usar esta NP» del aviso, una NP con saldo del sistema: se elige directo (sin fórmula en el pedido, la de la NP). */
  function usarDelAviso(c: CandidatoAvisoNp) {
    if (!c.np_id || deshabilitado) return
    onCambio({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: c.np_id })
    const sp = saldos?.find((x) => x.id === c.np_id)
    if (sp?.sin_programar && onPrecargaNp) onPrecargaNp(sp)
    if (!formulaId && c.formula_id && onFormula) onFormula(c.formula_id)
    // Sin remito, o con el otro (15/12: «Usar esta NP (pasa a R)»): el pedido toma el de la NP
    if (c.remito && c.remito !== remito && onRemito) onRemito(c.remito)
  }

  // Freno (03/12): con «NP nueva» (o «de un proyecto»), el pedido sin NP propia y NP con saldo del mismo hormigón (la lista
  // al día de este cliente, fórmula y planta). Va antes de los "return" (tiene un efecto)
  const vivasAntes = (estado?.nps || []).filter((x) => ["pendiente", "generando", "ok", "revisar", "error"].includes(x.estado))
  const frenoPosible = debeAvisarNpConSaldo({
    activo, lista, soloLectura, clientId, tipo: valor.tipo, npId: valor.np_id, proyectoCodigo: valor.proyecto_codigo,
    yaTieneNp: vivasAntes.length > 0, fueraDeNp: !!estado && !estado.entra,
  })
  const bloqueo = frenoPosible && !!formulaId && saldos !== null && saldosClave === claveSaldos
    ? bloqueoDe(npsQueFrenan(candidatosAvisoNp({ sistema: saldos, zomatik: [], formulaId, proyectoCodigo: valor.tipo === "proyecto" ? valor.proyecto_codigo : null, max: 1000, pasarVieja }).lista))
    : null
  const descarteVale = bloqueo && descarte && descarteCubre(bloqueo, descarte) ? descarte : null
  // «No usar» del saldo del cliente (con «Traer NP de Zomatik»): viaja como un descarte que se cubre solo, así quien llama
  // lo manda al guardar sin frenar nada
  const conSaldo = !bloqueo && valor.tipo === "saldo" && descarteSaldo ? descarteSaldo : null
  const bloqueoEf = bloqueo ?? (conSaldo ? { np_ids: conSaldo.np_ids, numeros: conSaldo.numeros, libres: conSaldo.np_ids.map(() => 0) } : null)
  const descarteEf = bloqueo ? descarteVale : conSaldo ? { motivo: conSaldo.motivo, np_ids: conSaldo.np_ids } : null
  const claveBloqueo = `${bloqueoEf?.np_ids.join(",") || ""}|${descarteEf ? `${descarteEf.motivo}|${descarteEf.np_ids.join(",")}` : ""}`
  useEffect(() => {
    onBloqueoRef.current?.(bloqueoEf, descarteEf)
  }, [claveBloqueo]) // eslint-disable-line react-hooks/exhaustive-deps
  // Otro cliente, fórmula, planta o proyecto: el «No sirve» ya no vale. Al cerrar el bloque, nada frena
  useEffect(() => setDescarte(null), [clientId, formulaId, plantId, valor.proyecto_codigo])
  useEffect(() => () => onBloqueoRef.current?.(null, null), [])

  if (!activo) return <p className="text-xs text-muted-foreground">NP: se carga a mano en Zomatik.</p>
  if (!lista) return <p className="text-xs text-muted-foreground">{fallo ? "NP: no se pudo leer, se mantiene la elección (podés guardar igual)." : "Leyendo la NP del pedido…"}</p>

  const elegido = proyectos?.find((p) => p.codigo === valor.proyecto_codigo) || null
  const disp = disponibleProyecto(elegido)
  const contra = valor.tope_m3 !== null && valor.tope_m3 !== undefined ? Math.min(valor.tope_m3, m3) : m3
  const excede = valor.tipo === "proyecto" && disp.m3 !== null && m3 > 0 && contra > disp.m3 + 0.001
  const yaTiene = (estado?.nps || []).filter((x) => ["pendiente", "generando", "ok", "revisar", "error"].includes(x.estado))
  const saldoElegido = saldos?.find((x) => x.id === valor.np_id) || null
  // Lo que puede tomar de la elegida: con una reserva de pedidos viejos (y la función de la base), libre + reservado
  const conReservaVieja = (x: NpSaldo) => (pasarVieja && x.reservada_vieja ? { ...x, libre: disponibleCon(x.libre, x.reservada_vieja) } : x)
  const libreElegido = saldoElegido ? conReservaVieja(saldoElegido).libre : 0
  // La lista de «Traer NP de Zomatik»: las que tienen algo libre (las reservadas viejas se ofrecen en el aviso) y la elegida
  const saldosLista = saldos ? saldos.filter((x) => Number(x.libre) > 0.001 || x.id === valor.np_id) : null
  // Alta: la NP elegida ya no está entre las que sirven (cambiaron a mano cliente, fórmula o planta). Si se guarda así,
  // el servidor no la usa (npUsable)
  const npYaNoSirve = !pedidoId && valor.tipo === "saldo" && !!valor.np_id && saldos !== null && saldosClave === claveSaldos && !buscando && !saldoElegido
  // Falta vincular el cliente o la fórmula: sin eso la NP no sale (04/11). Un pedido de antes de prender la NP o con
  // "Usar NP con saldo", no
  const faltaTexto = [faltan?.cliente && `el cliente «${faltan.cliente}»`, faltan?.formula && `la fórmula «${faltan.formula}»`].filter(Boolean).join(" y ")
  const avisoVinculo = !!faltaTexto && !(estado && !estado.entra) && valor.tipo !== "saldo"
  const errorPorVinculo = yaTiene.some((x) => x.estado === "error" && esFaltaDeVinculo(x.mensaje))
  // La NP espera el vínculo (10/12/2026, docs/specs/2026-12-10-formula-sin-articulo.md): el pedido está guardado y sale sola
  // cuando alguien vincula. Lo que falta: lo que se ve en memoria o, si no, lo que dijo el robot
  const esperaTexto = errorPorVinculo
    ? faltaTexto || (yaTiene.some((x) => x.estado === "error" && String(x.mensaje || "").startsWith(MSJ_SIN_CLIENTE)) ? "el cliente" : "la fórmula")
    : ""
  // Ya está vinculado (en este cartel, en Fórmulas, en Vínculos o por script) y la NP sigue esperando: no sale sola
  // (por ejemplo, fecha pasada o vinculado desde este mismo pedido): hay que tocar «Generar NP ahora»
  const yaVinculada = errorPorVinculo && !!faltan && !faltaTexto
  // Una sola NP y editable: al cambiar los m³ se edita en Zomatik. Misma cuenta que el servidor (lo de los otros pedidos
  // + máx(m³ del pedido, lo despachado)); si lo libre de la NP alcanza, no cambia
  const pasaA = (() => {
    if (soloLectura || yaTiene.length !== 1 || m3 <= 0) return null
    const x = yaTiene[0]
    if (x.estado !== "ok" || !x.editable || Math.abs(m3 - Number(x.m3_uso)) < 0.001) return null
    if (m3 > Number(x.m3_uso) && m3 - Number(x.m3_uso) <= Number(x.libre || 0) + 0.001) return null
    const otros = Math.max(0, Number(x.m3) - Number(x.libre || 0) - Number(x.m3_uso))
    const nuevo = Math.round((otros + Math.max(m3, Number(despachado || 0))) * 1000) / 1000
    return Math.abs(nuevo - Number(x.m3)) < 0.001 ? null : { numero: x.numero, m3: nuevo }
  })()
  const avisoProyecto = avisoProyectoNp({
    activo, lista, soloLectura, clientId, clienteNombre, valor, proyectos, obraProyecto,
    yaTieneNp: yaTiene.length > 0, fueraDeNp: !!estado && !estado.entra,
  })
  const avisarSaldo = debeAvisarNpConSaldo({
    activo, lista, soloLectura, clientId, tipo: valor.tipo, npId: valor.np_id, proyectoCodigo: valor.proyecto_codigo,
    yaTieneNp: yaTiene.length > 0, fueraDeNp: !!estado && !estado.entra,
  })
  // Todas las NP con saldo que va a usar el pedido, en orden (la misma regla que el servidor): la línea «Toma … de N NP»
  const remitoPed = remito === "R" || remito === "X" ? remito : null
  // (solo con el pedido sin NP todavía: con NP propias, primero crecen esas y la cuenta la hace el servidor al guardar)
  // (las reservadas por pedidos viejos: solo la elegida, con lo reservado; el servidor no reparte las demás)
  const ordenSaldo = valor.tipo === "saldo" && saldos && !yaTiene.length ? npsParaUsar({ saldos: [...saldos.map((x) => (x.id === valor.np_id ? conReservaVieja(x) : x)), ...equivs], elegida: valor.np_id, descartadas: descarteSaldo?.np_ids, remito: remitoPed }) : []
  const lineaSaldo = ordenSaldo.length > 1 ? lineaRepartoSaldo(m3, ordenSaldo) : null
  // La caja del saldo del cliente (04/12, una sola): sale sola con «NP nueva» si el cliente tiene NP con saldo y con «Traer
  // NP de Zomatik» (pedido sin NP todavía); si no, con el botón. Reemplaza al aviso viejo, que queda solo si no se pudo leer
  const autoCaja = !cajaOculta && ((avisarSaldo && valor.tipo === "nueva" && (nCliente ?? 0) > 0) || (valor.tipo === "saldo" && !yaTiene.length && !soloLectura))
  const mostrarCaja = !!clientId && !(estado && !estado.entra) && (verSaldo || autoCaja)
  const cajaLeida = mostrarCaja && (estadoCaja === "ok" || estadoCaja === "cargando")
  // Las NP del sistema que frenan «NP nueva» (mismo hormigón, con libre): «No, hacer NP nueva» pide el motivo por ellas
  const idsFreno = formulaId && saldos ? npsQueFrenan(candidatosAvisoNp({ sistema: saldos, zomatik: [], formulaId, max: 1000, pasarVieja }).lista).map((c) => c.np_id!) : []
  const panelSaldo = mostrarCaja ? (
    <NpSaldoCliente
      clientId={clientId}
      clienteNombre={clienteNombre}
      formulaId={formulaId}
      plantId={plantId}
      remito={remito}
      m3={m3}
      pedidoId={pedidoId || null}
      deshabilitado={deshabilitado}
      pideMotivo={idsFreno.length > 0}
      elegida={valor.tipo === "saldo" ? valor.np_id ?? null : null}
      onFuera={(ids, numeros) => setDescarteSaldo(ids.length ? { motivo: MSJ_SALDO.motivo_no_usar, np_ids: ids, numeros } : null)}
      descarte={descarteVale?.motivo ?? null}
      onCambiarDescarte={() => setDescarte(null)}
      onEstado={setEstadoCaja}
      onUsar={(u) => {
        // Sin fórmula en el pedido: la planta y la fórmula de la NP (como al traerla por número)
        if (!formulaId && u.formula_id) {
          despuesDeTraer.current = { clientId, formulaId: u.formula_id, plantId: u.plant_id || plantId || "" }
          if (onTraida) onTraida({ plant_id: u.plant_id, formula_id: u.formula_id } as NpSaldo, u.remito)
          else onCambiarFormula?.(u.formula_id)
        }
        onCambio({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: u.id })
        const sp = saldos?.find((x) => x.id === u.id)
        if (sp?.sin_programar && onPrecargaNp) onPrecargaNp(sp)
        if (!remito && onRemito) onRemito(u.remito)
        setVueltaSaldos((v) => v + 1)
      }}
      onNoUsar={(motivo) => {
        if (valor.tipo !== "nueva") onCambio({ tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null })
        if (motivo && idsFreno.length) setDescarte({ motivo, np_ids: [...idsFreno].sort() })
        else {
          setVerSaldo(false)
          setCajaOculta(true)
        }
      }}
    />
  ) : null
  // «Ojo: este cliente tiene saldo a favor en Zomatik» (04/12): al editar, cuando la caja no sale sola (en el alta va
  // arriba, en «¿Qué NP?»)
  const alertaSaldo = !alta && clientId && !mostrarCaja && (valor.tipo === "nueva" || valor.tipo === "saldo") && !(estado && !estado.entra) ? (
    <NpAlertaSaldo clientId={clientId} siempre={valor.tipo === "saldo"} deshabilitado={deshabilitado} onVer={() => setVerSaldo(true)} />
  ) : null
  const botonVincular = puedeVincular && !soloLectura ? (
    <button type="button" className="rounded border border-amber-400 bg-white px-2 py-0.5 text-xs font-medium" onClick={onVincular}>Vincular</button>
  ) : null

  return (
    <div className="space-y-1.5">
      {(avisoVinculo || errorPorVinculo) && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
          <span className="min-w-0 flex-1">
            {yaVinculada
              ? "Ya está vinculada: tocá Generar NP ahora."
              : errorPorVinculo ? `La NP espera que se vincule ${esperaTexto}. Sale sola cuando se vincule.` : `Falta vincular con Zomatik: ${faltaTexto}. Sin eso la NP no sale.`}
          </span>
          {!yaVinculada && botonVincular}
        </div>
      )}
      {avisoProyecto && (
        <div className="space-y-0.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
          <p className="font-medium">{avisoProyecto.texto}</p>
          {avisoProyecto.tipo === "cliente_con_proyectos" && (
            <>
              {avisoProyecto.lista.map((t, i) => <p key={i} className="tabular-nums">{t}</p>)}
              {avisoProyecto.resto > 0 && <p className="text-amber-800">Y {avisoProyecto.resto} más.</p>}
            </>
          )}
        </div>
      )}
      {avisarSaldo && !cajaLeida && nCliente !== null && (
        <NpAvisoSaldo
          clientId={clientId}
          formulaId={formulaId}
          plantId={plantId}
          proyectoCodigo={valor.tipo === "proyecto" ? valor.proyecto_codigo : null}
          saldos={saldos}
          pasarVieja={pasarVieja}
          pedidoId={pedidoId || null}
          remitoPedido={remito === "R" || remito === "X" ? remito : null}
          deshabilitado={deshabilitado}
          trayendo={trayendoAviso}
          onUsarSistema={usarDelAviso}
          onUsarZomatik={(c) => buscarNp(c.numero)}
          frena={!!bloqueo}
          numerosFreno={bloqueo?.numeros}
          descarte={descarteVale}
          onDescartar={(motivo) => bloqueo && setDescarte({ motivo, np_ids: bloqueo.np_ids })}
          onCambiarDescarte={() => setDescarte(null)}
        />
      )}
      {alertaSaldo}
      <div className="grid grid-cols-1 gap-1.5 md:grid-cols-3">
        {OPCIONES.map(([k, l, d]) => (
          <button
            key={k}
            type="button"
            disabled={deshabilitado}
            onClick={() =>
              onCambio(
                k === "nueva" ? { tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null }
                : k === "proyecto" ? { tipo: "proyecto", proyecto_codigo: valor.proyecto_codigo || proyectos?.[0]?.codigo || null, tope_m3: null, np_id: null }
                : { tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: valor.np_id || saldos?.find((x) => Number(x.libre) > 0.001)?.id || null },
              )
            }
            className={cn("h-8 rounded-md border-2 px-2 text-left text-xs leading-tight", valor.tipo === k ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}
          >
            <span className="font-medium">{l}</span> <span className="text-muted-foreground">· {d}</span>
          </button>
        ))}
      </div>
      {/* El saldo del cliente en Zomatik: en un solo lugar (no se vuelve a leer al pasar a «Traer NP de Zomatik») */}
      <div ref={panelSaldoRef}>{panelSaldo}</div>

      {valor.tipo === "proyecto" && (
        <div className="space-y-1">
          {proyectos === null && <p className="text-xs text-muted-foreground">Buscando proyectos…</p>}
          {sinVinculo && <p className="text-xs text-amber-700">El cliente no está vinculado con Zomatik (Vínculos con Zomatik).</p>}
          {proyectos && !proyectos.length && !sinVinculo && <p className="text-xs text-amber-700">El cliente no tiene proyectos abiertos en Zomatik.</p>}
          {proyectos?.map((p) => {
            const d = disponibleProyecto(p)
            return (
              <button
                key={p.codigo}
                type="button"
                disabled={deshabilitado}
                onClick={() => onCambio({ tipo: "proyecto", proyecto_codigo: p.codigo, tope_m3: null, np_id: null })}
                className={cn("flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs", valor.proyecto_codigo === p.codigo ? "border-primary bg-primary/5" : "hover:bg-muted/50")}
              >
                <span className="font-medium tabular-nums">{p.numero}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.obra || ""}{p.de_la_obra ? " · de esta obra" : ""}</span>
                <span className="shrink-0 tabular-nums">
                  {d.m3 === null ? "saldo sin dato" : `${d.estimado ? "≈ " : ""}${m3t(d.m3)} m³`}
                  {p.disponible_m3 !== null && p.disponible_at ? <span className="text-muted-foreground"> (Zomatik {fechaCorta(p.disponible_at)})</span> : d.estimado && d.m3 !== null ? <span className="text-muted-foreground"> (estimado)</span> : null}
                </span>
              </button>
            )
          })}
          {valor.tope_m3 !== null && valor.tope_m3 !== undefined && m3 > valor.tope_m3 && (
            <p className="text-xs">
              Van {m3t(valor.tope_m3)} m³ contra el proyecto y {m3t(m3 - valor.tope_m3)} m³ en una NP nueva.{" "}
              {!deshabilitado && <button type="button" className="underline" onClick={() => onCambio({ ...valor, tope_m3: null })}>Quitar</button>}
            </p>
          )}
          {excede && !igual && disp.m3 !== null && (
            <div className="space-y-1 rounded-md border border-red-300 bg-red-50 px-2 py-1.5 text-xs text-red-800">
              <p>
                Al proyecto {elegido?.numero} le quedan {disp.estimado ? "≈ " : ""}{m3t(disp.m3)} m³ y estás programando {m3t(m3)} m³. Zomatik no va a dejar fabricar ni remitir lo que sobra.
              </p>
              {!deshabilitado && (
                <div className="flex flex-wrap gap-1.5">
                  {disp.m3 > 0 && <button type="button" className="rounded border border-red-300 bg-white px-2 py-0.5" onClick={() => onM3(Math.floor(disp.m3! * 2) / 2)}>Programar solo {m3t(Math.floor(disp.m3 * 2) / 2)} m³</button>}
                  {disp.m3 > 0 && <button type="button" className="rounded border border-red-300 bg-white px-2 py-0.5" onClick={() => onCambio({ ...valor, tope_m3: Math.floor(disp.m3! * 2) / 2 })}>{m3t(Math.floor(disp.m3 * 2) / 2)} al proyecto y el resto en una NP nueva</button>}
                  <button type="button" className="rounded border border-red-300 bg-white px-2 py-0.5" onClick={() => setIgual(true)}>Guardar igual (queda sin NP)</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {valor.tipo === "saldo" && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium">N.º de NP</span>
            <Input
              className="h-7 w-44 px-2 text-xs"
              placeholder="Ej.: 1195 o NP2 2086"
              value={numeroNp}
              disabled={deshabilitado || !clientId}
              onChange={(e) => {
                setNumeroNp(e.target.value)
                // Otro número: lo de la NP anterior (y sus botones) ya no vale
                if (!buscando) setBusqueda(null)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  buscarNp()
                }
              }}
            />
            <button type="button" disabled={deshabilitado || !clientId || !numeroNp.trim() || buscando} className="rounded border px-2 py-0.5 text-xs hover:bg-muted/50 disabled:opacity-50" onClick={() => buscarNp()}>
              {buscando ? "Buscando…" : "Buscar"}
            </button>
            <span className="cursor-help text-muted-foreground" title="El número de la NP en Zomatik: 1195, 0001-00001195 o NP2 2086. Tiene que ser del cliente del pedido.">(?)</span>
          </div>
          {!clientId && <p className="text-xs text-muted-foreground">Elegí el cliente para buscar, o buscala arriba solo con el número.</p>}
          {busqueda && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {busqueda.formulas ? (
                // Qué hormigón de la NP y, si tiene varias fórmulas, con cuál
                <NpElegirFormula candidatas={busqueda.formulas} texto={busqueda.texto} motivo={busqueda.motivo} claseTexto={busqueda.color === "ambar" ? "text-amber-700" : "text-muted-foreground"} deshabilitado={buscando || deshabilitado} onFormula={elegirCandidata} />
              ) : (
                <span className={busqueda.color === "verde" ? "text-green-700" : busqueda.color === "ambar" ? "text-amber-700" : "text-muted-foreground"}>{busqueda.texto}</span>
              )}
              {busqueda.datos?.map((d) => <span key={d} className="text-muted-foreground">{d}</span>)}
              {busqueda.avisos?.length ? <span className="text-muted-foreground">{busqueda.avisos.join(" · ")}</span> : null}
              {(busqueda.motivo === "cliente_sin_vinculo" || busqueda.motivo === "formula_sin_vinculo") && botonVincular}
            </p>
          )}
          {npYaNoSirve && <p className="text-xs text-amber-700">Esta NP no es de este cliente, hormigón o planta: buscala de nuevo o elegí «NP nueva».</p>}
          {clientId && formulaId && saldos === null && <p className="text-xs text-muted-foreground">Buscando NP con saldo…</p>}
          {!cajaLeida && saldosLista && !saldosLista.length && !busqueda && <p className="text-xs text-muted-foreground">No hay NP con saldo de este cliente y hormigón.</p>}
          {!cajaLeida && saldosLista && saldosLista.length > 0 && <p className="text-xs text-muted-foreground">Con saldo de este cliente:</p>}
          {/* Con la caja del saldo a la vista, la lista y las cuentas están ahí (una sola caja) */}
          {(cajaLeida ? [] : [...(saldosLista || []), ...(saldosLista ? equivs : [])]).map((x) => (
            <button
              key={x.id}
              type="button"
              disabled={deshabilitado}
              onClick={() => {
                onCambio({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: x.id })
                if (x.sin_programar && onPrecargaNp) onPrecargaNp(x)
              }}
              className={cn("flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs", valor.np_id === x.id ? "border-primary bg-primary/5" : "hover:bg-muted/50")}
            >
              <span className="font-medium tabular-nums">{x.numero || "NP"}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{x.formula || ""}{x.traida ? " · de Zomatik" : x.obra ? ` · ${x.obra}` : ""} · del {fechaCorta(x.fecha)}{x.equivalente ? ` · Es de ${x.planta || "otra planta"} (mismo hormigón): su remito va a mano` : ""}</span>
              <span className="shrink-0 tabular-nums">{pasarVieja && x.reservada_vieja ? `${m3t(conReservaVieja(x).libre)} m³ · ${textoCajaReservada(x.reservada_vieja)}` : `${m3t(x.libre)} m³ libres`}</span>
            </button>
          ))}
          {!cajaLeida && lineaSaldo && <p className="text-xs">{lineaSaldo}</p>}
          {!cajaLeida && !lineaSaldo && saldoElegido && m3 > libreElegido + 0.001 && <p className="text-xs">Toma {m3t(libreElegido)} m³ de esa NP y {m3t(m3 - libreElegido)} m³ van en {saldoElegido.proyecto_codigo && proyectos?.some((p) => p.codigo === saldoElegido.proyecto_codigo) ? "otra NP del mismo proyecto" : "una NP nueva"}.</p>}
        </div>
      )}

      {fechaCambiada && (
        <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
          <p>El pedido cambió de fecha. ¿Mover la NP a la nueva fecha?</p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={deshabilitado} className={cn("rounded border px-2 py-0.5", moverFecha === true ? "border-primary bg-white font-medium" : "border-amber-300 bg-white")} onClick={() => onMoverFecha(true)}>Sí, mover la NP</button>
            <button type="button" disabled={deshabilitado} className={cn("rounded border px-2 py-0.5", moverFecha === false ? "border-primary bg-white font-medium" : "border-amber-300 bg-white")} onClick={() => onMoverFecha(false)}>No: la NP queda pendiente y va una nueva</button>
          </div>
        </div>
      )}

      {/* Precios de la NP por renglón (spec 2026-12-11): el bloque en lugar de las líneas del precio, la fibra y el bombeo */}
      {conBloque ? (
        <BloquePreciosNp
          filas={filasItems.map((f): FilaPrecioEditable => f.clave === "hormigon"
            ? { ...f, valor: precio!.texto, set: (v) => onPrecio!({ ...precio!, texto: v, tocado: true }) }
            : { ...f, valor: preciosItems![f.clave].texto, set: (v) => onPreciosItems!((p) => ({ ...p, [f.clave]: { ...p[f.clave as keyof PreciosItemsForm], texto: v, tocado: true } })) })}
          avisoHormigon={infoPrecio!.aviso}
          actualizando={actualizando}
          onActualizar={actualizarLista}
          aviso={avisoActualizar}
          placeholderLista
        />
      ) : puedePrecio && usable && valor.tipo !== "saldo" && <LineaPrecio info={infoPrecio!} valor={valor} precio={precio!} onPrecio={onPrecio!} editable={editable} lista={precioLista} actualizando={actualizando} onActualizar={actualizarLista} aviso={avisoActualizar} />}
      {conAgregar && (
        <BloquePreciosNp
          filas={filasAgregar.map((f): FilaPrecioEditable => ({ ...f, valor: preciosItems![f.clave as keyof PreciosItemsForm].texto, set: (v) => onPreciosItems!((p) => ({ ...p, [f.clave]: { ...p[f.clave as keyof PreciosItemsForm], texto: v, tocado: true } })) }))}
          titulo={tituloAgregarBombeo(npAgregar!.numero)}
          sinLista={MSJ_AGREGAR_PONE_PRECIO}
          pie={agregarEstado === "listo" || agregarEstado === "en_curso" ? MSJ_AGREGAR_EN_MINUTOS : null}
          actualizando={actualizando}
          onActualizar={actualizarLista}
          aviso={avisoActualizar}
        />
      )}
      {itemsBloq && puestos && (
        <LineaPreciosEnNp
          filas={conAgregar ? filasItems.filter((f) => !filasAgregar.includes(f)) : filasItems}
          puestos={puestos}
          bombaTipo={bombaTipoPed}
          nombres={{ bombeo_m3: infoPrecio?.bombeo?.m3.nombre, bomba: (bombaTipoPed === "pluma" ? infoPrecio?.bombeo?.pluma : infoPrecio?.bombeo?.arrastre)?.nombre, fibra_kg: infoPrecio?.fibra?.nombre }}
          actualizando={actualizando}
          onActualizar={actualizarLista}
        />
      )}
      {/* La NP ya está hecha sin la fibra del pedido (spec 2026-11-25): a la vista de quien programa */}
      <FibraNpAviso estado={estado} kgM3={fibraKgM3 ?? 0} />
      {!conBloque && !itemsBloq && puedePrecio && usable && infoPrecio!.fibra && fibraValida(fibraKgM3 ?? 0) && valor.tipo !== "saldo" && (
        <LineaFibra fibra={infoPrecio!.fibra} kg={kgDeFibra(fibraKgM3 ?? 0, m3)} proyecto={valor.tipo === "proyecto"} actualizando={actualizando} onActualizar={actualizarLista} />
      )}
      {/* El bombeo (spec 2026-12-02): la NP ya está hecha sin el bombeo del pedido (6.7) y lo que va a la NP con su precio (6.8) */}
      <BombeoNpAviso estado={estado} pedido={bombeo} conBloque={conAgregar} />
      {(() => {
        const b = bDelPedido
        return !conBloque && !itemsBloq && puedePrecio && usable && infoPrecio!.bombeo && b && (b.m3 > 0 || b.unidades > 0 || b.pluma > 0) && valor.tipo !== "saldo" ? (
          <LineaBombeo info={infoPrecio!.bombeo} bombeo={b} proyecto={valor.tipo === "proyecto"} actualizando={actualizando} onActualizar={actualizarLista} />
        ) : null
      })()}

      {valor.tipo === "proyecto" && <p className="text-[11px] text-muted-foreground">Crear proyecto: por ahora los proyectos se cargan en Zomatik.</p>}
      {yaTiene.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="text-muted-foreground">Ya tiene:</span>
          <NpChip estado={estado} />
          {yaTiene.filter((x) => x.mensaje && x.estado !== "ok" && !esperandoVinculo(x)).map((x) => <span key={x.id} className="text-red-700">{x.mensaje}</span>)}
        </div>
      )}
      {pasaA && (
        <p className="flex flex-wrap items-center gap-1 text-xs">
          <span>Al guardar, la NP {pasaA.numero ? pasaA.numero.replace(/^(NP2?) 0001-0000/, "…") : ""} pasa a {m3t(pasaA.m3)} m³.</span>
          <span className="cursor-help text-muted-foreground" title="Se edita la misma NP en Zomatik. Si tiene factura, va una NP adicional.">(?)</span>
        </p>
      )}
    </div>
  )
}

const leidaEl = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }).replace(",", "") : ""

/**
 * La fibra que va a la NP (spec 2026-11-25), solo con la llave de la fibra: kg, bolsitas y el precio por kg de la lista
 * (neto). Si no está en la copia de la lista, el aviso de qué hacer: sin eso la NP de un pedido con fibra no sale.
 */
function LineaFibra({ fibra, kg, proyecto, actualizando, onActualizar }: {
  fibra: { nombre: string; precio_kg: number | null }
  kg: number
  proyecto: boolean
  actualizando: boolean
  onActualizar: () => void
}) {
  const cuanto = `${textoKg(kg)} kg de ${fibra.nombre} (${textoBolsitas(kg)})`
  if (proyecto) return <p className="text-xs text-muted-foreground">Fibra en la NP: {cuanto}, con el precio del proyecto (el proyecto tiene que tenerla).</p>
  if (precioValido(fibra.precio_kg)) return <p className="text-xs text-muted-foreground">Fibra en la NP: {cuanto} · Lista: $ {textoPrecio(fibra.precio_kg!)} por kg (sin IVA)</p>
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-amber-700">Fibra: {fibra.nombre} no tiene precio en la lista. En Zomatik, en su ficha, poné «Exportar en Lista de Precios: Sí» y tocá «Actualizar». Sin eso la NP no sale.</span>
      <button type="button" disabled={actualizando} className="rounded border px-2 py-0.5 text-xs text-foreground hover:bg-muted/50" onClick={onActualizar}>
        {actualizando ? "Actualizando…" : "Actualizar"}
      </button>
    </div>
  )
}

/**
 * El bombeo que va a la NP (spec 2026-12-02, 6.8 y 2026-12-09, 6.4), solo con la llave del bombeo: m³ bombeados y bombas
 * de arrastre o pluma con el precio de la lista (neto). Si alguno no está en la copia de la lista, el aviso de qué hacer:
 * sin eso la NP no sale. Con pluma y sin el artículo de la pluma (sin la migración) no va nada a la NP: no se muestra.
 * La usan el pedido y la NP sin programar.
 */
export function LineaBombeo({ info, bombeo, proyecto, actualizando, onActualizar }: {
  info: NonNullable<PrecioNp["bombeo"]>
  bombeo: Bombeo
  proyecto: boolean
  actualizando: boolean
  onActualizar: () => void
}) {
  type Parte = { texto: string; art: { nombre: string; precio: number | null }; por: string }
  const partes: Parte[] = []
  if (bombeo.m3 > 0) partes.push({ texto: `${textoNum(bombeo.m3)} m³ bombeados`, art: info.m3, por: "/m³" })
  if (bombeo.unidades > 0) partes.push({ texto: textoBombas(bombeo.unidades), art: info.arrastre, por: "" })
  if (bombeo.pluma > 0) {
    if (!info.pluma) return null
    partes.push({ texto: textoBombas(bombeo.pluma, "pluma"), art: info.pluma, por: "" })
  }
  if (!partes.length) return null
  if (proyecto) return <p className="text-xs text-muted-foreground">Bombeo en la NP: {partes.map((p) => p.texto).join(" + ")}, con el precio del proyecto (el proyecto tiene que tenerlo).</p>
  const sinPrecio = partes.filter((p) => !precioValido(p.art.precio))
  if (!sinPrecio.length) return <p className="text-xs text-muted-foreground">Bombeo en la NP: {partes.map((p) => `${p.texto} · $ ${textoPrecio(p.art.precio!)}${p.por}`).join(" + ")} (lista, sin IVA)</p>
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-amber-700">Bombeo: {sinPrecio.map((p) => p.art.nombre).join(" y ")} no {sinPrecio.length === 1 ? "tiene" : "tienen"} precio en la lista. En Zomatik, en su ficha, poné «Exportar en Lista de Precios: Sí» y tocá «Actualizar». Sin eso la NP no sale.</span>
      <button type="button" disabled={actualizando} className="rounded border px-2 py-0.5 text-xs text-foreground hover:bg-muted/50" onClick={onActualizar}>
        {actualizando ? "Actualizando…" : "Actualizar"}
      </button>
    </div>
  )
}

/** Una sola línea, input de ancho fijo: el precio por m³ (neto, sin IVA) que va a la NP de Zomatik. */
function LineaPrecio({ info, valor, precio, onPrecio, editable, lista, actualizando, onActualizar, aviso }: {
  info: PrecioNp
  valor: EleccionNp
  precio: PrecioNpForm
  onPrecio: (p: PrecioNpForm) => void
  editable: boolean
  lista: number | null
  actualizando: boolean
  /** Resultado del último "Actualizar" (falló o fue reciente). */
  aviso: string | null
  onActualizar: () => void
}) {
  const gris = "flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
  const actualizar = (
    <>
      <button type="button" disabled={actualizando} className="rounded border px-2 py-0.5 text-xs text-foreground hover:bg-muted/50" onClick={onActualizar}>
        {actualizando ? "Actualizando…" : "Actualizar"}
      </button>
      {aviso && <span className="text-amber-700">{aviso}</span>}
    </>
  )
  if (valor.tipo === "saldo") return <p className={gris}>Precio por m³: el de la NP elegida</p>
  if (valor.tipo === "proyecto" && (valor.tope_m3 === null || valor.tope_m3 === undefined))
    return <p className={gris}>Precio por m³: {precioValido(info.proyecto_precio_m3) ? `$ ${textoPrecio(info.proyecto_precio_m3!)}, del proyecto` : "el del proyecto"}</p>
  if (info.estado === "sin_vinculo") return <p className={gris}>Precio: vinculá la fórmula con Zomatik</p>
  if (info.bloqueado)
    return <p className={gris}>Precio por m³: {precioValido(info.precio_m3) ? `$ ${textoPrecio(info.precio_m3!)} · ` : ""}ya está en la NP (para cambiarlo, en Zomatik)</p>
  if (info.estado === "sin_lista" || !editable)
    return (
      <div className={gris}>
        <span className="text-amber-700">{info.aviso === MSJ_LISTA_SIN_REMITO ? MSJ_LISTA_SIN_REMITO : info.aviso || "No se pudo saber la lista: revisá las listas en Zomatik"}</span>
        {info.aviso !== MSJ_LISTA_SIN_REMITO && actualizar}
      </div>
    )
  const tipeado = precio.texto.trim() ? precioDeTexto(precio.texto) : null
  const malo = !!precio.texto.trim() && !precioValido(tipeado)
  const dif = !malo ? diferenciaConLista(tipeado, lista) : null
  const ayuda = `Es el precio que va a la NP de Zomatik, sin IVA. Vacío = el de la lista. Se puede cambiar hasta que sale la NP.${info.lista ? ` Lista ${info.lista.nombre.replace(/^0\s*-\s*Lista\s*/i, "")}, leída el ${leidaEl(info.lista.leida_at)}.` : ""}`
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-medium">{valor.tipo === "proyecto" ? "Precio del resto (NP nueva, sin IVA)" : "Precio por m³ (sin IVA)"}</span>
      <span className="flex items-center gap-1">
        $
        <Input
          inputMode="decimal"
          className="h-7 w-28 px-2 text-xs tabular-nums"
          placeholder={lista !== null ? textoPrecio(lista) : ""}
          value={precio.texto}
          onChange={(e) => onPrecio({ ...precio, texto: e.target.value, tocado: true })}
        />
      </span>
      {/* Sin precio en la lista y sin uno puesto: el robot no graba la NP (quedaría en $0) */}
      {lista !== null ? <span className="text-muted-foreground tabular-nums">Lista: $ {textoPrecio(lista)}</span> : <span className="text-amber-700">{precioValido(tipeado) ? "No está en la lista de Zomatik" : "Sin precio en la lista: poné el precio o la NP no sale."}</span>}
      <span className="cursor-help text-muted-foreground" title={ayuda}>(?)</span>
      {malo ? <span className="text-red-700">{MSJ_PRECIO_INVALIDO}</span> : dif ? <span className="text-amber-700">{dif}</span> : null}
      {lista === null && actualizar}
    </div>
  )
}
