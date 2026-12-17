"use client"

/**
 * Camiones del día (docs/specs/2026-11-04-camiones-por-planta.md y 2026-12-16-programacion-dia-camiones.md).
 *
 * useRepartoDia: carga lo necesario de las DOS plantas (pedidos del día y del siguiente, viajes, tiempos, camiones,
 * reparto guardado de ese día y del anterior, traslado) y arma con lib/reparto.ts el día viaje por viaje: la sugerencia
 * y, si hay un reparto guardado o en edición, el resultado respetándolo. Tiempos del plan, prioridades, último ingreso
 * y Alquilado recalculan en el momento. RepartoCamiones: el bloque de la vista Día (camiones, pedidos, opciones,
 * gráfico, guardar). Canning / Hudson / Ambas son vistas del mismo armado. Solo con el interruptor de funciones nuevas.
 * Si la migración del reparto no está aplicada, el bloque muestra la sugerencia y no deja guardar el reparto.
 * Modo práctica (docs/specs/2026-12-17-dia-camiones-practica.md): con `practica`, el hook arma un día de ejemplo en
 * memoria (lib/reparto-practica.ts) y nada lee ni escribe la base: cada función que escribe arranca con su guarda.
 * GPS de hoy (docs/specs/2026-12-17-dia-camiones-gps-hoy.md): solo el día de hoy y nunca en la práctica, /api/gps/hoy
 * (solo lectura) trae los viajes que ya salieron y el plan arranca desde ahí; nada de eso se guarda.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { NuevoBadge } from "@/components/nuevo-badge"
import { Hora24 } from "@/components/hora-24"
import { useToast } from "@/hooks/use-toast"
import { currentUserName, usePermisos } from "@/lib/current-user"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { parametrosDePlanta, aMin, aHora } from "@/lib/planificador"
import { leerDatosDia, armarVistaDia, ID_ALQUILADO, type DatosDia, type AjustesPedidos, type PedidoDia } from "@/lib/reparto-dia"
import { esperarTiemposGps } from "@/lib/gps-viajes"
import { GPS_HOY, textoDescargaHoy, textoIdaHoy, textoPrimerCamion, textoDetalleHoy, type GpsHoy } from "@/lib/gps-hoy"
import { datosInventado, datosDiaReal, validarDiaReal, TEXTO_PRACTICA, type DiaReal, type EscenarioPractica } from "@/lib/reparto-practica"
import {
  contarTraslados, textoNoche, trasladoDe, mismoReparto, guardarReparto, guardarTraslado, validarReparto, lineaTraslados,
  horaArgentina, estadoPedido, tiemposViaje, textoCamionDia, textoCamionCorto, mismoCamion, impactoCamion, impactoSirve, textoImpacto, origenesPorCamion, opcionesHora, minutosDeHora,
  volverASugerencia as volverASugerenciaFn, esFicticio, TEXTO_ESCENARIO, REGLAS_REPARTO, PERFIL_POR_DEFECTO,
  type Reparto, type PerfilId, type Prioridad, type Opciones, type ImpactoCamion,
} from "@/lib/reparto"
import { avisoViajePedido, choquesDeCamion, claveViaje, m3ParaSugerir, textoChoque, textoDescargaObra, textoTiempos, tiemposDelPedido, type PedidoParaViajes } from "@/lib/viajes"
import { cargarEmpresasBombeo, textoBomba, bombaSinEmpresa, type EmpresaBombeo } from "@/lib/maestros"
import { textoMotivo } from "@/lib/despacho"
import { guardarHoraPedido, guardarMetodoPedido, guardarPlanDia, confirmarPedidos, planGuardarYConfirmar, guardarCorteObra, textoPlanActividad, type PlanGuardar } from "@/lib/programacion-acciones"
import { logActivity } from "@/lib/activity-log"
import { RepartoGrafico, PALETA_PEDIDOS, type CarrilGrafico, type EstiloPlantaGrafico } from "@/components/reparto-grafico"
import { RepartoOpciones, CHIP_ESTADO, type Aplicada } from "@/components/reparto-opciones"
import { regenerarViajesPedido } from "@/lib/viajes"
import { textoEstadoMail, MAIL_ARMADO_A, MAIL_ARMADO_CC, type EstadoMail } from "@/lib/armado-dia"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { format } from "date-fns"
import { es } from "date-fns/locale"
import { AlertTriangle, ArrowLeftRight, ChevronDown, ChevronRight, CircleHelp, ListOrdered, Loader2, Mail, MapPin, Moon, MoreHorizontal, Plus, RotateCcw, Send, Truck, X } from "lucide-react"
import { cn } from "@/lib/utils"

type Plant = { id: string; name: string }
/** Colores por planta (andan en modo oscuro): Canning verde suave (teal), Hudson violeta suave */
const ESTILOS_PLANTA = {
  teal: {
    bloque: "bg-teal-100 text-teal-900 border-teal-300 dark:bg-teal-900/40 dark:text-teal-100 dark:border-teal-700",
    grafico: { borde: "border-l-teal-500 dark:border-l-teal-400", pastilla: "bg-teal-100 text-teal-900 dark:bg-teal-900/40 dark:text-teal-100", punto: "bg-teal-500 dark:bg-teal-400" },
  },
  violeta: {
    bloque: "bg-violet-100 text-violet-900 border-violet-300 dark:bg-violet-900/40 dark:text-violet-100 dark:border-violet-700",
    grafico: { borde: "border-l-violet-500 dark:border-l-violet-400", pastilla: "bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100", punto: "bg-violet-500 dark:bg-violet-400" },
  },
}
const fecha = (d: Date) => format(d, "yyyy-MM-dd")
const clonar = (r: Reparto): Reparto => JSON.parse(JSON.stringify(r))

export type TrasladoForm = { minutos: string; km: string; litros: string }

export function useRepartoDia({ dia, plants, activo, practica = null }: { dia: Date; plants: Plant[]; activo: boolean; /** Modo práctica: día de ejemplo en memoria, sin base */ practica?: EscenarioPractica | null }) {
  const [cargando, setCargando] = useState(false)
  const [datos, setDatos] = useState<DatosDia | null>(null)
  // Práctica: qué escenario está cargado (al salir o cambiar, se empieza de cero), el día real y por qué no abrió
  const [escenarioCargado, setEscenarioCargado] = useState<EscenarioPractica | null>(null)
  const [diaReal, setDiaReal] = useState<DiaReal | null>(null)
  const [errorPractica, setErrorPractica] = useState<string | null>(null)
  const [ruta, setRuta] = useState<{ minutos: number; km: number } | null>(null)
  const [edicion, setEdicion] = useState<Reparto | null>(null)
  // Horas y métodos cambiados en la tabla, sin guardar: el día se recalcula con ellos en el momento
  const [ajustes, setAjustes] = useState<AjustesPedidos>({})
  const [trasladoForm, setTrasladoForm] = useState<TrasladoForm>({ minutos: "", km: "", litros: "" })
  const [guardando, setGuardando] = useState(false)
  // "Ordenar el día": después de releer, la sugerencia queda como reparto en edición
  const [pedirSugerencia, setPedirSugerencia] = useState(false)
  // Motor por viaje (spec 2026-12-16): tiempos del plan, prioridades y Alquilado no se guardan; el último ingreso sí (en la obra)
  const [perfil, setPerfilState] = useState<PerfilId>(PERFIL_POR_DEFECTO)
  const [prioridades, setPrioridades] = useState<Record<string, Prioridad>>({})
  // Último ingreso cambiado, por obra (D7: es un dato de la obra; mueve el corte de todos sus pedidos)
  const [cortesObra, setCortes] = useState<Record<string, number | null>>({})
  /** false = sin alquilado; null = en la planta que sugiera el reparto; id = en esa planta */
  const [alquilado, setAlquiladoState] = useState<string | null | false>(false)
  // Lo guardado manda (D11) hasta el primer toque: desde ahí se rearma en vivo
  const [rearmarPlan, setRearmarPlan] = useState(false)

  const clavePlantas = plants.map((p) => p.id).join(",")
  const fechaDia = fecha(dia)

  /**
   * Lee todo de nuevo (lib/reparto-dia.ts). limpiar = descarta la edición y los ajustes sin guardar (cambio de día,
   * después de guardar); sin limpiar (después de guardar el traslado o un viaje) lo editado se conserva.
   */
  // M2: si se cambia de escenario antes de que termine una carga, la vieja no pisa a la nueva
  const vuelta = useRef(0)
  const cargar = useCallback(async (limpiar = false) => {
    if (!activo || !clavePlantas) return
    const n = ++vuelta.current
    setCargando(true)
    try {
      // Práctica: el día sale de lib/reparto-practica.ts, en memoria; nunca se lee la base
      if (practica) {
        let d: DatosDia | null = null, dr: DiaReal | null = null, error: string | null = null
        try {
          if (practica === "inventado") d = datosInventado(fechaDia, plants)
          else {
            const v = validarDiaReal((await import("@/lib/practica/dia-real.json")).default)
            if (v.ok) { dr = v.dia; d = datosDiaReal(v.dia, fechaDia, plants) } else error = v.error
          }
        } catch (e) {
          error = e instanceof Error ? e.message : String(e)
        }
        if (n !== vuelta.current) return
        setDatos(d)
        setDiaReal(dr)
        setErrorPractica(error)
        setEscenarioCargado(practica)
        const f = d?.traslado.fila
        setTrasladoForm({ minutos: f ? String(f.minutos) : "", km: "", litros: "" })
        if (limpiar) { setEdicion(null); setAjustes({}); setCortes({}); setPrioridades({}); setAlquiladoState(false); setPerfilState(PERFIL_POR_DEFECTO); setRearmarPlan(false) }
        return
      }
      const d = await leerDatosDia(createClient(), fechaDia, plants)
      setDatos(d)
      const f = d.traslado.fila
      setTrasladoForm({ minutos: f ? String(f.minutos) : "", km: f?.km != null ? String(f.km) : "", litros: f?.litros != null ? String(f.litros) : "" })
      if (limpiar) { setEdicion(null); setAjustes({}); setCortes({}); setPrioridades({}); setAlquiladoState(false); setPerfilState(PERFIL_POR_DEFECTO); setRearmarPlan(false) }
    } finally {
      setCargando(false)
    }
  }, [activo, clavePlantas, fechaDia, practica]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(true) }, [cargar])

  // Tiempos del GPS (D3 de docs/specs/2026-12-17-dia-camiones-gps-hoy.md): si la carga no los trajo (la lectura tardó más
  // de 3 s), se esperan en segundo plano, sin bloquear; si llegan, entran en el mismo día (ajustes y edición quedan)
  const [buscandoTiempos, setBuscandoTiempos] = useState(false)
  const tiemposDe = useRef<string | null>(null)
  const buscarTiempos = useCallback((d: DatosDia, refrescar: boolean) => {
    const clave = `${d.fecha}|${d.leidoAt}`
    tiemposDe.current = clave
    setBuscandoTiempos(true)
    esperarTiemposGps(createClient(), { refrescar }).then((t) => {
      if (tiemposDe.current !== clave) return
      if (t) setDatos((prev) => (prev && !prev.tiempos && prev.fecha === d.fecha && prev.leidoAt === d.leidoAt ? { ...prev, tiempos: t } : prev))
      setBuscandoTiempos(false)
    })
  }, [])
  useEffect(() => {
    if (practica) return
    if (!datos || datos.tiempos || tiemposDe.current === `${datos.fecha}|${datos.leidoAt}`) return
    buscarTiempos(datos, false)
  }, [datos, practica, buscarTiempos])
  /** null = los tiempos están (o es la práctica); si no, se están buscando o falta tocar Reintentar */
  const tiemposGps: "buscando" | "sin" | null = practica || !datos || datos.tiempos ? null : buscandoTiempos || tiemposDe.current !== `${datos.fecha}|${datos.leidoAt}` ? "buscando" : "sin"
  const reintentarTiempos = () => { if (!practica && datos && !datos.tiempos) buscarTiempos(datos, true) }

  // GPS de hoy (D13, D14): solo hoy, nunca en la práctica; al abrir, cada 3 min con la pestaña visible, con «Actualizar» y
  // con «Ordenar el día». Si no responde, se sigue con la última lectura buena mientras tenga menos de 15 min.
  const esHoy = !practica && fechaDia === new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
  const [gpsHoy, setGpsHoy] = useState<GpsHoy | null>(null)
  const [gpsHoyError, setGpsHoyError] = useState<string | null>(null)
  const [gpsHoyBuscando, setGpsHoyBuscando] = useState(false)
  const [gpsHoyIntento, setGpsHoyIntento] = useState(0)
  /** «No usar el GPS de hoy» (en memoria, para la sesión) */
  const [usarGpsHoy, setUsarGpsHoy] = useState(true)
  /** Obras con «Usar lo normal» (en memoria, no se guarda) */
  const [tiemposHoyApagados, setTiemposHoyApagados] = useState<Set<string>>(new Set())
  const [pedirGpsHoy, setPedirGpsHoy] = useState(0)
  /** Cuándo se pidió la última lectura (para releer al volver a la pestaña) */
  const gpsHoyPedido = useRef(0)
  useEffect(() => {
    if (practica) return
    if (!activo || !esHoy || !usarGpsHoy) return
    let vivo = true
    const traer = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      gpsHoyPedido.current = Date.now()
      setGpsHoyBuscando(true)
      fetch("/api/gps/hoy")
        .then(async (r) => ({ ok: r.ok, d: await r.json().catch(() => ({})) }))
        .then(({ ok, d }) => {
          if (!vivo) return
          if (ok && d?.conectado && d.fecha === fechaDia && Array.isArray(d.viajes)) { setGpsHoy(d as GpsHoy); setGpsHoyError(null) }
          else setGpsHoyError(d?.error || "El GPS no respondió")
        })
        .catch(() => { if (vivo) setGpsHoyError("El GPS no respondió") })
        .finally(() => { if (vivo) { setGpsHoyBuscando(false); setGpsHoyIntento(Date.now()) } })
    }
    traer()
    const id = setInterval(traer, GPS_HOY.refrescoMs)
    // Al volver a la pestaña, si la última lectura tiene más de 3 min, se relee en el momento
    const alVolver = () => { if (document.visibilityState === "visible" && Date.now() - gpsHoyPedido.current >= GPS_HOY.refrescoMs) traer() }
    document.addEventListener("visibilitychange", alVolver)
    return () => { vivo = false; clearInterval(id); document.removeEventListener("visibilitychange", alVolver) }
  }, [activo, esHoy, usarGpsHoy, practica, fechaDia, pedirGpsHoy])
  /** La lectura que usa el plan: de hoy, prendida y con menos de 15 min (si no se pudo actualizar) */
  const gpsHoyUsado = !practica && esHoy && usarGpsHoy && gpsHoy && gpsHoy.fecha === fechaDia
    && (!gpsHoyError || (gpsHoyIntento || Date.now()) - Date.parse(gpsHoy.hora) < GPS_HOY.vigenciaMs) ? gpsHoy : null

  // Práctica: al salir, la próxima vez arranca de cero
  useEffect(() => { if (!practica) setEscenarioCargado(null) }, [practica])

  // Ruta del mapa entre las dos plantas (solo para mostrar y como respaldo del traslado)
  const plantRows = datos?.plantRows || []
  useEffect(() => {
    if (practica) return
    if (!activo || plantRows.length !== 2) return
    const [a, b] = plantRows
    if (a.gps_lat == null || a.gps_lng == null || b.gps_lat == null || b.gps_lng == null) return
    let vivo = true
    fetch(`/api/geo/ruta?desde=${a.gps_lat},${a.gps_lng}&hasta=${b.gps_lat},${b.gps_lng}`)
      .then((r) => r.json())
      .then((d) => { if (vivo && Number(d?.minutos) > 0) setRuta({ minutos: Number(d.minutos), km: Number(d.km) || 0 }) })
      .catch(() => {})
    return () => { vivo = false }
  }, [activo, plantRows, practica])

  // Listo = ya se cargó este día (aunque esté recargando: se sigue con lo último hasta que llegue lo nuevo)
  // (en la práctica, el día es del escenario elegido: sus dos plantas pueden venir en otro orden que las de la vista)
  const listo = activo && !!datos && datos.fecha === fechaDia && datos.plantRows.length > 0
    && (practica ? escenarioCargado === practica : datos.plants.map((p) => p.id).join(",") === clavePlantas)
  // El motor lo recibe por pedido: cada pedido de esa obra toma el corte cambiado
  const cortes = useMemo(() => {
    const out: Record<string, number | null> = {}
    for (const p of datos?.pedidosHoy || []) { const o = p.construction_sites?.id; if (o && o in cortesObra) out[p.id] = cortesObra[o] }
    return out
  }, [datos, cortesObra])
  const opcionesVista = {
    ajustes, edicion, ruta, perfil, prioridades, cortes, rearmarPlan, ...(alquilado !== false ? { alquilado } : {}),
    // GPS de hoy: «desde ahora» es la hora de la lectura
    ...(gpsHoyUsado ? { gpsHoy: gpsHoyUsado, ahora: Date.parse(gpsHoyUsado.hora), tiemposHoyApagados } : {}),
  }
  const vista = useMemo(() => (listo && datos ? armarVistaDia(datos, opcionesVista) : null), [listo, datos, ajustes, edicion, ruta, perfil, prioridades, cortes, rearmarPlan, alquilado, gpsHoyUsado, tiemposHoyApagados]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pedirSugerencia && vista && !cargando) { setEdicion(clonar(vista.sugerido)); setPedirSugerencia(false) }
  }, [pedirSugerencia, vista, cargando])

  const plantas = vista?.plantas || []
  const nombres = vista?.nombres || {}
  const patentes = vista?.patentes || {}
  const traslado = vista?.traslado || trasladoDe(null)
  const amanece = vista?.amanece || {}
  const delDia = vista?.delDia || []
  const camiones = vista?.camiones || []
  const vigente = vista?.vigente || null
  const guardado = datos?.guardado || null
  const trasladoFila = datos?.traslado || { disponible: false, fila: null }

  // ---- Edición del reparto (sobre lo vigente). Cualquier toque rearma en vivo (D11). ----
  const editar = (f: (r: Reparto) => void) => {
    const base0 = vigente ? clonar(vigente) : {}
    for (const m of delDia) if (!base0[m.id]) base0[m.id] = { sale: true, tramos: [], duerme: amanece[m.id] ?? null }
    // El alquilado no va en el reparto (no se guarda)
    delete base0[ID_ALQUILADO]
    f(base0)
    setEdicion(base0)
    setRearmarPlan(true)
  }
  const otraPlanta = (id: string) => plantas.find((p) => p.id !== id)?.id || id
  const alternar = (ts: { plantId: string; desde: number | null }[], arranca: string) => ts.map((t, i) => ({ ...t, plantId: i % 2 === 0 ? arranca : otraPlanta(arranca) }))
  const acciones = {
    setSale: (id: string, sale: boolean) => editar((r) => { r[id] = { ...r[id], sale } }),
    setArranca: (id: string, plantId: string) => editar((r) => { const ts = r[id].tramos.length ? r[id].tramos : [{ plantId, desde: null }]; r[id].tramos = alternar(ts, plantId) }),
    agregarCambio: (id: string) => editar((r) => {
      const ts = r[id].tramos
      if (!ts.length || ts.length > REGLAS_REPARTO.maxCambios) return
      const ult = ts[ts.length - 1]
      const vuelta = (vista?.resultado.tramos[id] || []).find((t) => t.plantId === ult.plantId && (t.desde ?? null) === ult.desde)?.ultimaVuelta
      const sale = Math.max((ult.desde ?? aMin("07:00")) + 30, vuelta ?? aMin("12:00"))
      ts.push({ plantId: otraPlanta(ult.plantId), desde: Math.round(sale + traslado.minutos) })
    }),
    setCambio: (id: string, i: number, salida: string) => editar((r) => { if (/^\d{2}:\d{2}$/.test(salida)) r[id].tramos[i].desde = aMin(salida) + traslado.minutos }),
    quitarCambio: (id: string, i: number) => editar((r) => { const ts = r[id].tramos; ts.splice(i, 1); r[id].tramos = ts.length ? alternar(ts, ts[0].plantId) : ts }),
    setDuerme: (id: string, plantId: string | null) => editar((r) => { r[id].duerme = plantId }),
    /** «Volver a la sugerencia» de un camión: sus tramos y la noche como los sugiere el armado */
    volverASugerencia: (id: string) => { if (vista) editar((r) => { const x = volverASugerenciaFn(r, vista.sugerido, id); for (const k of Object.keys(r)) delete r[k]; Object.assign(r, x) }) },
    /** Botones de una planta: trabaja acá todo el día */
    moverTodoElDia: (id: string, plantId: string) => editar((r) => { r[id] = { sale: true, tramos: [{ plantId, desde: null }], duerme: plantId } }),
    setPerfil: (p: PerfilId) => { setPerfilState(p); setRearmarPlan(true) },
    /** El botón de prioridad rota: sin → normal → fuerte → sin */
    rotarPrioridad: (pedidoId: string) => {
      setPrioridades((x) => {
        const out = { ...x }
        const sig = !x[pedidoId] ? "normal" : x[pedidoId] === "normal" ? "fuerte" : null
        if (sig) out[pedidoId] = sig
        else delete out[pedidoId]
        return out
      })
      setRearmarPlan(true)
    },
    /** Último ingreso de la obra del pedido (minutos; null = sin corte); `orig` = el de la obra (si vuelve a ese, no hay cambio) */
    setCorte: (pedidoId: string, min: number | null, orig: number | null) => {
      const obra = datos?.pedidosHoy.find((p) => p.id === pedidoId)?.construction_sites?.id
      if (!obra) return
      setCortes((x) => { const out = { ...x }; if (min === orig) delete out[obra]; else out[obra] = min; return out })
      setRearmarPlan(true)
    },
    setAlquilado: (x: string | null | false) => { setAlquiladoState(x); setRearmarPlan(true) },
    /** Hora o método de un pedido, sin guardar (null = volver a lo guardado) */
    setAjuste: (pedidoId: string, cambio: { hora?: string | null; metodo?: "bomba" | "directo" | null }) => { setRearmarPlan(true); setAjustes((a) => {
      const orig = datos?.pedidosHoy.find((p) => p.id === pedidoId)
      const x = { ...(a[pedidoId] || {}) }
      if (cambio.hora !== undefined) {
        if (!cambio.hora || (orig && horaArgentina(orig.scheduled_arrival_time) === cambio.hora)) delete x.hora
        else x.hora = cambio.hora
      }
      if (cambio.metodo !== undefined) {
        if (!cambio.metodo || cambio.metodo === orig?.metodo_descarga) delete x.metodo
        else x.metodo = cambio.metodo
      }
      const out = { ...a }
      if (x.hora || x.metodo) out[pedidoId] = x
      else delete out[pedidoId]
      return out
    }) },
    /** Descarta el reparto editado, las horas, métodos y últimos ingresos sin guardar, las prioridades y el alquilado */
    descartar: () => { setEdicion(null); setAjustes({}); setCortes({}); setPrioridades({}); setAlquiladoState(false); setPerfilState(PERFIL_POR_DEFECTO); setRearmarPlan(false) },
    /** "Ordenar el día": relee pedidos y viajes (y el GPS de hoy), rearma todo y deja la sugerencia como reparto en edición (respeta horas y métodos sin guardar) */
    ordenarDia: async () => { if (esHoy && usarGpsHoy) setPedirGpsHoy((n) => n + 1); await cargar(false); setRearmarPlan(true); setPedirSugerencia(true) },
    /** GPS de hoy: «Actualizar» / «Reintentar» */
    actualizarGps: () => setPedirGpsHoy((n) => n + 1),
    /** GPS de hoy: «No usarlo» / «Usarlo» (para la sesión) */
    usarGpsHoy: (usar: boolean) => { setUsarGpsHoy(usar); if (!usar) { setGpsHoy(null); setGpsHoyError(null) } },
    /** Tiempos de hoy de una obra: «Usar lo normal» / «Usar el de hoy» (en memoria) */
    alternarTiempoHoy: (obraId: string) => {
      setTiemposHoyApagados((x) => { const n = new Set(x); if (n.has(obraId)) n.delete(obraId); else n.add(obraId); return n })
      setRearmarPlan(true)
    },
  }

  async function guardar(): Promise<string | null> {
    if (practica) return TEXTO_PRACTICA
    if (!vigente) return "No hay reparto para guardar"
    const invalido = validarReparto(vigente, (id) => patentes[id] || "Un camión", (id) => nombres[id] || "la otra planta", traslado)
    if (invalido) return invalido
    setGuardando(true)
    const { error } = await guardarReparto(createClient(), fechaDia, vigente, currentUserName(), origenesPorCamion(vigente, vista?.sugerido))
    setGuardando(false)
    if (!error) { setEdicion(null); await cargar(false) }
    return error
  }

  // ---- Traslado (se guarda con "Guardar tiempos", con el motivo de siempre) ----
  const nf = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")))
  const trasladoNuevo = { minutos: nf(trasladoForm.minutos), km: nf(trasladoForm.km), litros: nf(trasladoForm.litros) }
  const trasladoCambiado = activo && trasladoFila.disponible && (
    trasladoNuevo.minutos !== (trasladoFila.fila?.minutos ?? null) || trasladoNuevo.km !== (trasladoFila.fila?.km ?? null) || trasladoNuevo.litros !== (trasladoFila.fila?.litros ?? null))
  const trasladoValido = trasladoNuevo.minutos != null && trasladoNuevo.minutos > 0 && [trasladoNuevo.km, trasladoNuevo.litros].every((x) => x == null || x > 0)
  const textoTrasladoFila = (f: { minutos: number | null; km: number | null; litros: number | null } | null) =>
    f && f.minutos ? `${f.minutos} min${f.km ? ` · ${f.km} km` : ""}${f.litros ? ` · ${f.litros} L` : ""}` : "sin cargar"
  async function guardarTrasladoForm(): Promise<{ error: string | null; detalle?: string }> {
    if (practica) return { error: TEXTO_PRACTICA }
    if (!trasladoCambiado) return { error: null }
    if (!trasladoValido || plants.length !== 2) return { error: "Revisá el traslado: los minutos son obligatorios y todo tiene que ser mayor a 0" }
    const { error } = await guardarTraslado(createClient(), plants[0].id, plants[1].id, { minutos: trasladoNuevo.minutos!, km: trasladoNuevo.km, litros: trasladoNuevo.litros }, currentUserName())
    if (error) return { error }
    const detalle = `${textoTrasladoFila(trasladoFila.fila)} → ${textoTrasladoFila(trasladoNuevo)}`
    await cargar()
    return { error: null, detalle }
  }

  const nAjustes = { horas: Object.values(ajustes).filter((a) => a.hora).length, metodos: Object.values(ajustes).filter((a) => a.metodo).length, cortes: Object.keys(cortesObra).length }
  return {
    vista, datos, fechaDia, ajustes, nAjustes, perfil, prioridades, cortes, alquilado, rearmarPlan,
    /** Modo práctica: el escenario, el día real (para «Lo que pasó ese día») y por qué no se pudo abrir */
    practica, diaReal: practica === "real" ? diaReal : null, errorPractica: practica ? errorPractica : null,
    /** Sin los tiempos del GPS (D3): «buscando» o «sin» (con Reintentar) */
    tiemposGps, reintentarTiempos,
    /** GPS de hoy (D13): solo hoy y fuera de la práctica; la lectura que se usa, si está prendido, si se está buscando y el error */
    gpsHoyVisible: esHoy && activo, gpsHoy: gpsHoyUsado, gpsHoyPrendido: usarGpsHoy, gpsHoyBuscando, gpsHoyError,
    /** El día con otras opciones (por ejemplo, rearmando también los viajes ajustados a mano) */
    armarCon: (o: { rearmarManuales?: boolean }) => (datos && listo ? armarVistaDia(datos, { ...opcionesVista, ...o }) : null),
    hayCambios: !!edicion || nAjustes.horas + nAjustes.metodos + nAjustes.cortes > 0,
    entrada: vista?.entrada || null, obraDe: vista?.obraDe || ((id: string) => id), activo, cargando, listo,
    disponible: !!guardado?.disponible, guardado, plantas, nombres, patentes, camiones, delDia,
    traslado, trasladoFila, ruta, trasladoForm, setTrasladoForm, trasladoCambiado, trasladoValido, guardarTrasladoForm,
    sugerencia: vista?.sugerencia || null, sugerido: vista?.sugerido || null, resultado: vista?.resultado || null, noche: vista?.noche || null,
    efectivo: vista?.efectivo || null, edicion, vigente, amanece, avisos: vista?.avisos || [], contexto: vista?.contexto || null,
    noSalen: vista?.noSalen || new Set<string>(), guardando, setGuardando, guardar, cargar, ...acciones,
    nombreTraslado: plants.length === 2 ? `${plants[0].name} ↔ ${plants[1].name}` : "entre plantas",
  }
}

export type RepartoDia = ReturnType<typeof useRepartoDia>

/** Estilo de una planta: por nombre (Canning teal, Hudson violeta); si no, alternando */
function estiloPlanta(rep: RepartoDia, plantId: string) {
  const n = (rep.nombres[plantId] || "").toLowerCase()
  if (n.includes("canning")) return ESTILOS_PLANTA.teal
  if (n.includes("hudson")) return ESTILOS_PLANTA.violeta
  return rep.plantas.findIndex((p) => p.id === plantId) % 2 === 0 ? ESTILOS_PLANTA.teal : ESTILOS_PLANTA.violeta
}

const CELDA_CAMBIADA = "border-amber-400 bg-amber-50 dark:bg-amber-950/40"
/**
 * Camiones del día (Ambas): Camión · Arranca · En el día · Termina · Cambiar, desde lg (en tablet, con la barra lateral, no
 * entra); más chico, como en el celular: Camión + Cambiar y abajo el resto. Columnas con mínimo y máximo fijos (cada fila es
 * su propia grilla: así quedan alineadas) y «En el día» se lleva lo que sobra.
 */
const GRILLA_CAMIONES = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 items-center lg:grid-cols-[minmax(7rem,9.5rem)_minmax(7.5rem,10rem)_minmax(0,1fr)_minmax(6rem,8rem)_4.5rem]"
const hhm = (m: number) => aHora(((Math.round(m) % 1440) + 1440) % 1440)
/** Frase de cada perfil de tiempos (la del boceto) */
const FRASE_PERFIL: Record<PerfilId, (tol: number) => string> = {
  med: () => "tiempos típicos de cada obra, sin margen: la mitad de los días se tarda más",
  rec: (tol) => `tiempos típicos de cada obra y ${REGLAS_REPARTO.perfiles.rec.primero} min de margen al primer camión de cada pedido, para llegar puntual · 10 % de aire entre camiones · puntual hasta ${tol} min`,
  seg: () => `como Recomendados, más ${REGLAS_REPARTO.perfiles.seg.planta} min en planta, viajes +15 %, ${REGLAS_REPARTO.perfiles.seg.obra} min para ubicarse en obra y ${REGLAS_REPARTO.perfiles.seg.primero} min de margen al primer camión`,
}
const PRIORIDAD_UI: Record<"sin" | Prioridad, { texto: string; clase: string; title: string }> = {
  sin: { texto: "dar prioridad", clase: "border text-muted-foreground hover:bg-muted", title: "Tocá para darle prioridad" },
  normal: { texto: "prioridad", clase: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100", title: "Prioridad: desempata (tocá para prioridad fuerte)" },
  fuerte: { texto: "prioridad fuerte", clase: "bg-indigo-600 text-white dark:bg-indigo-500", title: "Prioridad fuerte: no cede camiones (tocá para sacarla)" },
}

export function RepartoCamiones({ rep, dia, vista: vistaPlanta = null, onArmarViajes, onGuardado }: {
  rep: RepartoDia
  dia: Date
  /** Planta de la vista (null = Ambas). Un solo armado para las dos; esto solo filtra lo que se ve (D2) */
  vista?: string | null
  /** Abre el gerenciador ("Armar viajes") de ese pedido */
  onArmarViajes?: (p: PedidoDia) => void
  /** Después de "Guardar y confirmar" o de un 👍 (la vista de abajo relee) */
  onGuardado?: () => void
}) {
  const { toast } = useToast()
  const { puede, ajustaPedido: ajustaPedidoReal } = usePermisos()
  // Práctica (D3): adentro todo es editable para cualquiera (nada se escribe)
  const enPractica = !!rep.practica
  // Ordenar el día y el reparto por camión: programacion.editar o despacho.cargar; Guardar y confirmar: programacion.editar
  const editaReparto = enPractica || puede("programacion", "editar") || puede("despacho", "cargar")
  const editaTodo = puede("programacion", "editar")
  const ajustaPedido = (p: Parameters<typeof ajustaPedidoReal>[0]) => enPractica || ajustaPedidoReal(p)
  const [ayuda, setAyuda] = useState(false)
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())
  const [plan, setPlan] = useState<PlanGuardar | null>(null)
  // El tilde del cartel: rearmar también los viajes ajustados a mano (destildado por defecto)
  const [rearmarManuales, setRearmarManuales] = useState(false)
  const [trabajando, setTrabajando] = useState(false)
  const [empresas, setEmpresas] = useState<EmpresaBombeo[]>([])
  // Mail del armado (fase B): "Ver el mail" y "Enviar ahora"
  const [mailVisto, setMailVisto] = useState<{ asunto: string; html: string } | null>(null)
  const [mailTrabajando, setMailTrabajando] = useState<"ver" | "enviar" | null>(null)
  // La última opción del cartel que se usó (con «Deshacer»)
  const [aplicada, setAplicada] = useState<Aplicada | null>(null)
  // Camiones del día (Ambas): el camión con los controles abiertos («Cambiar»); uno por vez
  const [camionAbierto, setCamionAbierto] = useState<string | null>(null)
  useEffect(() => { if (rep.activo && !rep.practica) cargarEmpresasBombeo(createClient()).then(setEmpresas) }, [rep.activo, rep.practica])
  useEffect(() => { setAplicada(null); setCamionAbierto(null) }, [rep.fechaDia])

  const v = rep.vista
  // Opciones de hora (6.4): se evalúa el día entero y se ofrecen los pedidos de la vista. Se arma con la configuración de
  // la sugerencia (o el reparto vigente), sin volver a buscar.
  // Se calcula después de pintar (con un respiro), para que el toque no se trabe; un toque nuevo cancela el anterior.
  const [opciones, setOpciones] = useState<Opciones | null>(null)
  const [calculandoOpciones, setCalculandoOpciones] = useState(false)
  useEffect(() => {
    setOpciones(null)
    if (!v || !v.resultado.pedidos.length || aplicada) { setCalculandoOpciones(false); return }
    setCalculandoOpciones(true)
    const id = setTimeout(() => {
      const ent = mismoReparto(v.vigente, v.sugerido) ? v.entrada : { ...v.entrada, reparto: v.vigente }
      try { setOpciones(opcionesHora(ent, v.resultado, vistaPlanta)) } catch { setOpciones(null) }
      setCalculandoOpciones(false)
    }, 60)
    return () => clearTimeout(id)
  }, [v, vistaPlanta, aplicada])
  // «Cambiar»: cuánto cambia el día con lo elegido para el camión abierto contra lo mejor. Solo ese camión, después de
  // pintar (como las opciones de hora); un toque nuevo cancela el anterior.
  const [impacto, setImpacto] = useState<{ id: string; i: ImpactoCamion | null } | null>(null)
  useEffect(() => {
    setImpacto(null)
    const id = camionAbierto
    if (!v || !id || !v.sugerido[id] || mismoCamion(v.vigente[id], v.sugerido[id])) return
    const t = setTimeout(() => {
      try { setImpacto({ id, i: impactoCamion(v.entrada, v.vigente, v.sugerido, id, v.resultado, v.sugerencia) }) } catch { setImpacto({ id, i: null }) }
    }, 60)
    return () => clearTimeout(t)
  }, [v, camionAbierto])

  if (!rep.activo) return null
  if (!rep.listo || !v) {
    return (
      <Card><CardContent className="p-4 text-sm text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Armando el día…
      </CardContent></Card>
    )
  }
  const res = v.resultado
  const camiones = v.camiones
  const patentes: Record<string, string> = { ...rep.patentes, [ID_ALQUILADO]: "Alquilado" }
  const amanece = rep.amanece
  const vigente = v.vigente
  const conteo = contarTraslados(Object.fromEntries(Object.entries(vigente).filter(([id]) => !esFicticio(id))), amanece)
  const duerme = Object.fromEntries(rep.delDia.map((m) => [m.id, vigente[m.id]?.duerme ?? amanece[m.id] ?? null]))
  const enVista = (plantId: string) => !vistaPlanta || plantId === vistaPlanta
  const pendientes = v.pedidos.filter((p) => p.status !== "completed" && enVista(p.plant_id))
  const completados = v.pedidos.filter((p) => p.status === "completed" && enVista(p.plant_id))
  const sinPedidos = v.pedidos.length === 0
  const tituloDia = format(dia, "EEEE dd/MM", { locale: es })
  const confirmados = pendientes.filter((p) => p.confirmado_at).length
  const ajustes = rep.ajustes
  const conAlquilado = rep.alquilado !== false
  const cambiosTxt = [
    rep.nAjustes.horas ? `${rep.nAjustes.horas} ${rep.nAjustes.horas === 1 ? "hora" : "horas"}` : "",
    rep.nAjustes.metodos ? `${rep.nAjustes.metodos} ${rep.nAjustes.metodos === 1 ? "método" : "métodos"}` : "",
    rep.nAjustes.cortes ? `${rep.nAjustes.cortes} ${rep.nAjustes.cortes === 1 ? "último ingreso" : "últimos ingresos"}` : "",
    rep.edicion ? "reparto" : "",
  ].filter(Boolean).join(", ")
  // Sugerido o a mano por camión: lo guardado (D13) mientras no se edite; si no, contra la sugerencia
  const origenes = { ...origenesPorCamion(vigente, v.sugerido), ...(!rep.edicion && rep.guardado?.reparto ? rep.guardado.origenes || {} : {}) }
  const tolerancia = v.plantas[0]?.prm.toleranciaMin ?? 15
  // Colores de los pedidos: por orden en la tabla (estable en el día)
  const ordenColor = [...v.filas.map((f) => f.id), ...v.pedidos.map((p) => p.id)].filter((x, i, a) => a.indexOf(x) === i)
  const colorPedido = (id: string) => PALETA_PEDIDOS[Math.max(0, ordenColor.indexOf(id)) % PALETA_PEDIDOS.length]
  const estiloGrafico = (pl: string): EstiloPlantaGrafico => estiloPlanta(rep, pl).grafico
  const nombrePedido = (p: PedidoDia) => v.filas.find((f) => f.id === p.id)?.nombre || rep.obraDe(p.id)
  const original = (id: string) => rep.datos?.pedidosHoy.find((p) => p.id === id)
  const totalViajes = (pid: string) => { const r = res.pedidos.find((x) => x.id === pid); return (r?.viajes.length || 0) + (r?.hechos || 0) || res.viajes.filter((x) => x.pedidoId === pid).length }
  const guardadoManda = v.planDia.length > 0
  const estadoTxt = rep.guardado?.reparto && !rep.edicion
    ? `Reparto guardado${rep.guardado.origen === "sugerido" ? " (la sugerencia)" : " a mano"}${rep.guardado.actualizadoPor ? ` por ${rep.guardado.actualizadoPor}` : ""}${rep.guardado.actualizado ? ` · ${format(new Date(rep.guardado.actualizado), "dd/MM HH:mm")}` : ""}.`
    : rep.disponible
      ? "Es la sugerencia, sin guardar: lo que se ve es lo que queda al guardar."
      : "Es solo la sugerencia: el reparto todavía no se puede guardar. Guardar y confirmar guarda las horas, los viajes y los 👍."

  // Avisos de edición por camión (van debajo de su fila)
  const avisosCamion = (id: string) => rep.avisos.filter((a) => a.camionId === id)
  const avisosDia = rep.avisos.filter((a) => !a.camionId)
  // Para el cartel de Guardar y confirmar: los rojos del día y los pedidos sin camiones o con viajes sin armar
  const avisosGuardar = [...rep.avisos.filter((a) => a.nivel === "rojo"), ...res.avisos.filter((a) => a.nivel === "rojo" && a.pedidoId)]
  // Carriles del gráfico: en la vista de una planta, los camiones que pasan por ella
  const pasaPor = (id: string) => {
    if (!vistaPlanta) return true
    const r = vigente[id]
    return res.viajes.some((x) => x.camionId === id && x.plantId === vistaPlanta) || !!r?.tramos.some((t) => t.plantId === vistaPlanta) || (!r?.tramos.length && amanece[id] === vistaPlanta)
  }
  const carriles: CarrilGrafico[] = camiones.filter((c) => pasaPor(c.id)).map((c) => ({
    camionId: c.id, patente: patentes[c.id] || c.patente, arranca: res.tramos[c.id]?.[0]?.plantId ?? vigente[c.id]?.tramos[0]?.plantId ?? c.amanece,
    ficticio: esFicticio(c.id), duerme: esFicticio(c.id) ? null : duerme[c.id] ?? null,
  }))
  const arranques = res.arranquesMovidos.flatMap((id) => {
    const a = res.tramos[id]?.[0]?.plantId ?? vigente[id]?.tramos[0]?.plantId
    const de = amanece[id]
    if (!a || !de || a === de) return []
    const ini = aMin(REGLAS_REPARTO.primeraCarga)
    return [{ camionId: id, de, a, sale: ini, llega: ini + rep.traslado.minutos, aMano: origenes[id] === "a_mano" }]
  })
  const opcionesTraslados = res.traslados
  // Camiones del día (Ambas): hora de salida de un traslado, como en textoCamionDia (la del traslado del armado si
  // coincide; si no, llegada − traslado)
  const salidaTramo = (camionId: string, t: { plantId: string; desde: number | null }) => {
    if (t.desde == null) return null
    const tr = opcionesTraslados.find((x) => x.camionId === camionId && x.a === t.plantId && Math.abs(x.llega - t.desde!) < 0.5)
    return Math.max(0, tr ? tr.sale : t.desde - rep.traslado.minutos)
  }

  async function guardarSoloReparto() {
    if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }
    const error = await rep.guardar()
    if (error) toast({ title: "No se guardó el reparto", description: error, variant: "destructive" })
    else toast({ title: "Reparto guardado", description: "Lo ven las dos plantas, desde cualquier computadora. Quedó en Actividad." })
  }

  /** El plan de "Guardar y confirmar"; con `rearmar`, los ajustados a mano también se rearman (el motor los vuelve a armar) */
  function abrirGuardarYConfirmar(rearmar = false) {
    if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }
    const vr = rearmar && v!.manuales.length ? rep.armarCon({ rearmarManuales: true }) || v! : v!
    const p = planGuardarYConfirmar({
      tituloDia, ajustes, resultado: vr.resultado, viajesGuardados: rep.datos?.viajes || {}, vigente: Object.fromEntries(Object.entries(vr.vigente).filter(([id]) => !esFicticio(id))), guardado: rep.guardado?.reparto || null,
      repartoDisponible: rep.disponible, origen: origenesPorCamion(vr.vigente, vr.sugerido),
      pedidos: (rep.datos?.pedidosHoy || []).map((x) => ({ ...x, nombre: nombrePedido(x) } as any)),
      puedeAjustar: (x) => ajustaPedido(x), manuales: v!.manuales, rearmarManuales: rearmar, cortes: rep.cortes,
      // GPS de hoy (D15): los hechos del GPS no se graban; solo se avisa y queda en Actividad
      hechosGps: vr.hoy?.hechosGps || 0, tiemposHoy: vr.hoy?.tiemposAplicados || [],
    })
    setRearmarManuales(rearmar)
    setPlan(p)
  }

  /** Quien solo carga pedidos (programacion.cargar): guarda la hora y el método de sus filas y rearma esos viajes, como el Guardar de siempre */
  async function guardarMisFilas() {
    if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }
    setTrabajando(true)
    const sb = createClient()
    const usuario = currentUserName()
    const hechos: string[] = [], fallas: string[] = []
    try {
      for (const [id, a] of Object.entries(ajustes)) {
        const orig = original(id)
        if (!orig || !ajustaPedido(orig)) continue
        const nombre = nombrePedido(orig)
        if (a.hora) {
          const { error } = await guardarHoraPedido(sb, orig, rep.fechaDia, a.hora)
          if (error) { fallas.push(`${nombre} (hora): ${error}`); continue }
        }
        if (a.metodo) {
          const { error } = await guardarMetodoPedido(sb, orig, a.metodo, true)
          if (error) { fallas.push(`${nombre} (método): ${error}`); continue }
        }
        const rv = await regenerarViajesPedido(sb, id, usuario, { soloSiTiene: true, motivo: [a.hora ? "hora de llegada" : "", a.metodo ? "método de descarga" : ""].filter(Boolean).join(" y ") })
        if (rv.error) fallas.push(`${nombre} (viajes): ${rv.error}`)
        hechos.push(nombre)
      }
    } finally {
      setTrabajando(false)
    }
    if (fallas.length) toast({ title: "Se guardó solo una parte", description: `Guardado: ${hechos.join(", ") || "nada"}. No se guardó: ${fallas.join(" · ")}`, variant: "destructive" })
    else toast({ title: "Cambios guardados", description: hechos.join(", ") })
    await rep.cargar(true)
    onGuardado?.()
  }

  async function guardarYConfirmar() {
    if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }
    if (!plan) return
    setTrabajando(true)
    const sb = createClient()
    const usuario = currentUserName()
    const hechos: string[] = [], fallas: string[] = []
    const caidos = new Set<string>()
    // 1. Horas y métodos (sin rearmar los viajes: los graba el paso 3)
    for (const h of plan.horas) {
      const { error } = await guardarHoraPedido(sb, h.pedido, rep.fechaDia, h.hora)
      if (error) { caidos.add(h.pedido.id); fallas.push(`${nombrePedido(h.pedido as PedidoDia)} (hora): ${error}`) } else hechos.push(`hora de ${nombrePedido(h.pedido as PedidoDia)}`)
    }
    for (const m of plan.metodos) {
      if (caidos.has(m.pedido.id)) continue
      const { error } = await guardarMetodoPedido(sb, m.pedido, m.metodo, true)
      if (error) { caidos.add(m.pedido.id); fallas.push(`${nombrePedido(m.pedido as PedidoDia)} (método): ${error}`) } else hechos.push(`método de ${nombrePedido(m.pedido as PedidoDia)}`)
    }
    // 2. Reparto de cada camión (arranca, traslados, termina)
    if (plan.reparto) {
      const invalido = validarReparto(plan.reparto.reparto, (id) => rep.patentes[id] || "Un camión", (id) => rep.nombres[id] || "la otra planta", rep.traslado)
      const { error } = invalido ? { error: invalido } : await guardarReparto(sb, rep.fechaDia, plan.reparto.reparto, usuario, plan.reparto.origen)
      if (error) fallas.push(`reparto: ${error}`)
      else hechos.push("reparto")
    }
    // 3. Último ingreso de las obras (D7)
    for (const c of plan.cortes) {
      const { error } = await guardarCorteObra(sb, c.obra, c.antes, c.hasta)
      if (error) fallas.push(`último ingreso de ${c.obra.nombre}: ${error}`)
      else hechos.push(`último ingreso de ${c.obra.nombre}`)
    }
    // 4. Viajes de los pedidos de las dos plantas
    const items = plan.viajes.filter((x) => !caidos.has(x.pedido.id))
    if (items.length) {
      const r = await guardarPlanDia(sb, items, (id) => (id ? rep.patentes[id] || "" : ""), usuario)
      if (r.ok.length) hechos.push(`viajes de ${r.ok.join(", ")}`)
      fallas.push(...r.errores.map((e) => `${e} (viajes)`))
    }
    // Tiempos del plan y prioridades: no se guardan, quedan en Actividad si hay prioridades, el perfil no es el de
    // siempre o se guardó algo (para no llenar la Actividad de líneas vacías)
    if (Object.keys(rep.prioridades).length || rep.perfil !== PERFIL_POR_DEFECTO || hechos.length || plan.tiemposHoy.length) {
      await logActivity({ action: "editar", entity: "pedido", reference: `Plan del día ${tituloDia}`, details: textoPlanActividad(rep.perfil, rep.prioridades, (id) => rep.obraDe(id), plan.tiemposHoy) })
    }
    // 5. Confirmar
    const aConfirmar = plan.confirmar.filter((x) => !caidos.has(x.id))
    if (aConfirmar.length) {
      const r = await confirmarPedidos(sb, aConfirmar, usuario, true)
      if (r.ok.length) hechos.push(`${r.ok.length} ${r.ok.length === 1 ? "confirmado" : "confirmados"}`)
      fallas.push(...r.errores)
    }
    setTrabajando(false)
    setPlan(null)
    if (fallas.length) toast({ title: "Se guardó solo una parte", description: `Guardado: ${hechos.join(", ") || "nada"}. No se guardó: ${fallas.join(" · ")}`, variant: "destructive" })
    else toast({ title: "Día guardado y confirmado", description: `${hechos.join(", ") || "Nada que cambiar"}. Quedó en Actividad.` })
    await rep.cargar(true)
    onGuardado?.()
  }

  async function llamarMail(accion: "ver" | "enviar") {
    if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }
    setMailTrabajando(accion)
    try {
      const r = await fetch("/api/programacion/armado-dia", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fecha: rep.fechaDia, accion }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || d.ok === false) { toast({ title: accion === "ver" ? "No se pudo armar el mail" : "No se mandó el mail", description: d.error || `Error ${r.status}`, variant: "destructive" }); return }
      if (accion === "ver") setMailVisto({ asunto: d.asunto, html: d.html })
      else { toast({ title: d.prueba ? "Mail de prueba enviado" : "Mail enviado", description: d.a?.length ? `A ${d.a.join(", ")}` : undefined }); await rep.cargar(false) }
    } finally {
      setMailTrabajando(null)
    }
  }

  async function alternarConfirmado(p: PedidoDia) {
    if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }
    const { errores } = await confirmarPedidos(createClient(), [p], currentUserName(), !p.confirmado_at)
    if (errores.length) toast({ title: "No se pudo confirmar", description: errores.join(" · "), variant: "destructive" })
    await rep.cargar(false)
    onGuardado?.()
  }

  // Lo secundario de un pedido (va en el desplegable)
  function Detalle({ p }: { p: PedidoDia }) {
    const r = res.pedidos.find((x) => x.id === p.id)
    const row = rep.datos?.plantRows.find((x) => x.id === p.plant_id)
    const prmBase = parametrosDePlanta(row)
    const td = tiemposDelPedido(p as PedidoParaViajes, prmBase, rep.datos?.tiempos || null)
    const descObra = textoDescargaObra(td)
    const sugM3 = m3ParaSugerir(td, p.m3_por_viaje)
    const enviados = Number(p.dispatched_m3 || 0)
    const guardadosDia = (rep.datos?.pedidosHoy || []).flatMap((x) => (rep.datos?.viajes[x.id] || []).filter((y) => y.estado !== "cancelado"))
    const choques = choquesDeCamion(guardadosDia)
    const tHoy = v!.hoy?.pedidos[p.id]?.tiempos
    const hoyDetalle = tHoy ? textoDetalleHoy(tHoy) : null
    return (
      <div className="text-[11px] text-muted-foreground space-y-0.5 py-1">
        {enviados > 0 && <p>{enviados} de {Number(p.quantity_m3)} m³ ya enviados</p>}
        <p>De dónde salen: {textoTiempos(td)}</p>
        {descObra && <p>{descObra}</p>}
        {p.metodo_descarga === "bomba" && "bomba_la_pone" in p && <p className="text-sky-700 dark:text-sky-400">{textoBomba(p as any, empresas, "Bomba")}</p>}
        {"bomba_la_pone" in p && bombaSinEmpresa(p as any) && <p className="text-amber-700 dark:text-amber-400">Pedido con bomba sin empresa asignada: confirmala el día anterior (vista Semana › editar pedido)</p>}
        {p.suspendido_at && <p>⏸ Suspendido · {textoMotivo(p.suspendido_motivo_tipo)}</p>}
        {p.construction_sites?.gps_lat == null && <p className="text-amber-700 dark:text-amber-400 flex items-center gap-0.5"><MapPin className="h-3 w-3" />obra sin ubicar</p>}
        {sugM3 && <p className="text-violet-700 dark:text-violet-400">Esta obra suele llevar {sugM3.m3.toLocaleString("es-AR")} m³ por camión ({sugM3.viajes} viajes). Se cambia en el pedido (m³ por camión).</p>}
        {(rep.datos?.viajes[p.id] || []).filter((x) => x.estado === "planificado" && choques.has(claveViaje(x))).map((x) => (
          <p key={x.n} className="text-amber-700 dark:text-amber-400">Viaje {x.n}: {textoChoque(choques.get(claveViaje(x))!, rep.patentes[x.mixer_id || ""] || "—", rep.obraDe(choques.get(claveViaje(x))!.otro.pedido_id))}</p>
        ))}
        {r && <p>{r.texto}</p>}
        {hoyDetalle && <p>{hoyDetalle}</p>}
      </div>
    )
  }

  /** Tabla de tiempos del pedido (6.3): en planta, viaje, ubicarse, descarga, vuelta, vuelta completa, camiones para que no espere */
  function TiemposPedido({ p }: { p: PedidoDia }) {
    const pr = v!.entrada.pedidos.find((x) => x.p.id === p.id)
    const prm = v!.plantas.find((x) => x.id === p.plant_id)?.prm
    if (!pr || !prm) return null
    const perfil = REGLAS_REPARTO.perfiles[rep.perfil]
    const m3 = Number(p.m3_por_viaje) > 0 ? Number(p.m3_por_viaje) : 8
    const t = tiemposViaje(pr.p, Math.min(m3, Number(p.quantity_m3) || m3), false, prm, perfil)
    const ciclo = t.enPlanta + t.idaBase + t.obra + t.descarga + t.vuelta
    const r = res.pedidos.find((x) => x.id === p.id)
    const fila = (a: string, b: React.ReactNode, tot = false) => (
      <tr key={a} className={cn("border-t first:border-t-0", tot && "font-semibold text-foreground")}><td className="py-1 pr-3 text-muted-foreground">{a}</td><td className="py-1 tabular-nums">{b}</td></tr>
    )
    return (
      <table className="text-xs">
        <tbody>
          {fila("En planta (carga y salida)", `${t.enPlanta} min`)}
          {fila("Viaje a la obra", <>{t.idaBase} min{perfil.primero ? <span className="text-muted-foreground"> · el primer camión sale {perfil.primero} min antes por las dudas</span> : null}</>)}
          {t.obra > 0 && fila("Ubicarse en obra", `${t.obra} min`)}
          {fila(`Descarga de ${m3.toLocaleString("es-AR")} m³`, `${t.descarga} min`)}
          {fila("Vuelta a planta", `${t.vuelta} min`)}
          {fila("Vuelta completa de un camión", `${ciclo} min`, true)}
          {(r?.viajes.length || 0) > 1 && fila("Para que la obra no espere", <>{Math.ceil(ciclo / Math.max(1, t.intervalo))} camiones <span className="text-muted-foreground">(uno cada {t.intervalo} min)</span></>)}
        </tbody>
      </table>
    )
  }

  /** Hora con − y + (paso en minutos), escribible si `editable`. Se llama como función (no como componente) para que el campo no se vuelva a montar en cada cambio. */
  function horaPasos({ valor, paso, editable, onCambio, chico, etiqueta, cambiada, vacio }: { valor: string | null; paso: number; editable: boolean; onCambio: (h: string | null) => void; chico?: boolean; etiqueta: string; cambiada?: boolean; vacio?: string }) {
    const mover = (d: number) => {
      const base = valor ?? "18:00"
      onCambio(hhm(aMin(base) + (valor ? d : 0)))
    }
    if (!editable) return <span className={cn("tabular-nums font-medium", chico && "text-xs")}>{valor ?? vacio ?? "—"}</span>
    return (
      <span className={cn("inline-flex items-center rounded-md border overflow-hidden", cambiada && CELDA_CAMBIADA)}>
        <button type="button" className={cn("px-2 hover:bg-muted disabled:opacity-40", chico ? "py-0 text-xs" : "py-1")} aria-label={`${etiqueta}: ${paso} minutos antes`} disabled={!valor} onClick={() => mover(-paso)}>−</button>
        {valor
          ? <Hora24 value={valor} onChange={(h) => onCambio(h)} className={cn("border-0 rounded-none text-center px-0 shadow-none focus-visible:ring-0", chico ? "h-6 w-[52px] text-xs" : "h-8 w-[60px] text-sm font-semibold")} />
          : <span className={cn("px-1.5 text-muted-foreground", chico ? "text-xs" : "text-sm")}>{vacio}</span>}
        <button type="button" className={cn("px-2 hover:bg-muted", chico ? "py-0 text-xs" : "py-1")} aria-label={`${etiqueta}: ${paso} minutos después`} onClick={() => mover(paso)}>+</button>
      </span>
    )
  }

  /** Nombre de una planta con su color (el mismo que en los pedidos) */
  const chipPlanta = (plantId: string) => (
    <span className={cn("rounded border px-1.5 text-[11px] font-medium whitespace-nowrap", estiloPlanta(rep, plantId).bloque)}>{rep.nombres[plantId] || "la otra planta"}</span>
  )
  const PILDORA_CONFIRMAR = "rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground whitespace-nowrap"
  /**
   * Camiones del día (Ambas): las celdas Arranca, En el día y Termina de un camión. En la compu son columnas de la
   * grilla (lg:contents); más chico, un renglón «arranca X · 11:21 → Y · termina Y». Se llama como función.
   */
  function celdasCamion({ id, r, taller, sinNoche }: { id: string; r: Reparto[string] | undefined; taller?: boolean; sinNoche?: boolean }) {
    const fila = (txt: React.ReactNode) => <span className="order-2 col-span-2 pl-5 lg:pl-0 lg:col-span-3 text-muted-foreground">{txt}</span>
    if (taller) return fila("en taller")
    if (r && r.sale === false) return fila("no sale")
    const ts = r?.tramos || []
    const movido = arranques.find((x) => x.camionId === id)
    const ult = ts.length ? ts[ts.length - 1].plantId : null
    const fin = r?.duerme ?? null
    const etiqueta = (t: string) => <span className="lg:hidden text-muted-foreground">{t}</span>
    return (
      <div className="order-2 col-span-2 pl-5 lg:pl-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 lg:contents">
        {/* Arranca */}
        <span className="inline-flex items-center gap-1 flex-wrap">
          {etiqueta("arranca")}
          {ts.length ? chipPlanta(ts[0].plantId) : <span className={PILDORA_CONFIRMAR}>a confirmar</span>}
          {movido && ts.length > 0 && (
            <span className="text-[11px] text-muted-foreground" title={`Durmió en ${rep.nombres[movido.de] || "la otra planta"}: sale a las ${hhm(movido.sale)} y llega a las ${hhm(movido.llega)}`}>(pasa a la mañana)</span>
          )}
        </span>
        {/* En el día */}
        <span className="inline-flex items-center gap-1 flex-wrap">
          <span className="lg:hidden text-muted-foreground">·</span>
          {ts.length > 1
            ? ts.slice(1).map((t, k) => {
                const h = salidaTramo(id, t)
                return (
                  <span key={k} className="inline-flex items-center gap-1 flex-wrap">
                    {k > 0 && <span className="text-muted-foreground">·</span>}
                    {h != null && <span className="tabular-nums">{hhm(h)}</span>}
                    <span className="text-muted-foreground">→</span>
                    {chipPlanta(t.plantId)}
                  </span>
                )
              })
            : <span className="text-muted-foreground">{ts.length ? `todo el día en ${rep.nombres[ts[0].plantId] || "la otra planta"}` : "—"}</span>}
        </span>
        {/* Termina */}
        <span className="inline-flex items-center gap-1 flex-wrap">
          <span className="lg:hidden text-muted-foreground">· termina</span>
          {fin ? chipPlanta(fin) : ult ? chipPlanta(ult) : null}
          {fin && ult && fin !== ult && (
            <span className="inline-flex text-muted-foreground" title={`Termina de trabajar en ${rep.nombres[ult] || "la otra planta"} y a la noche pasa a ${rep.nombres[fin] || "la otra planta"}`} aria-label={`A la noche pasa a ${rep.nombres[fin] || "la otra planta"}`}><Moon className="h-3 w-3" /></span>
          )}
          {!fin && !sinNoche && <span className={PILDORA_CONFIRMAR} title="Dónde duerme: a confirmar">a confirmar</span>}
        </span>
      </div>
    )
  }

  return (
    <Card>
      <CardContent className="p-3 sm:p-4 space-y-3">
        {/* Encabezado: título, Guardar y confirmar y ⋯ */}
        <div className="flex items-start gap-2 flex-wrap">
          <div className="min-w-0">
            <p className="text-sm font-medium flex items-center gap-1.5 flex-wrap">
              <Truck className="h-4 w-4" /> Camiones del día · {enPractica ? `PRÁCTICA · ${tituloDia}` : tituloDia} <NuevoBadge />
              <button type="button" className="text-muted-foreground hover:text-foreground" title="Cómo se calcula" aria-label="Cómo se calcula" onClick={() => setAyuda(!ayuda)}><CircleHelp className="h-4 w-4" /></button>
            </p>
            <p className="text-xs text-muted-foreground">
              {rep.camiones.length === 1 ? "1 camión" : `${rep.camiones.length} camiones`} · {vistaPlanta ? rep.nombres[vistaPlanta] : "las dos plantas"}
              {!sinPedidos && ` · 👍 ${confirmados} de ${pendientes.length} confirmados`}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {/* Práctica (D5): Guardar y confirmar se ve, deshabilitado; los otros guardados no aparecen */}
            {/* (el botón deshabilitado no recibe el mouse: el cartel va en el span) */}
            {enPractica && <span title={TEXTO_PRACTICA} className="inline-flex"><Button size="sm" disabled title={TEXTO_PRACTICA}>Guardar y confirmar</Button></span>}
            {!enPractica && !editaTodo && puede("programacion", "cargar") && Object.keys(ajustes).some((id) => { const o = original(id); return !!o && ajustaPedido(o) }) && (
              <Button size="sm" onClick={guardarMisFilas} disabled={conAlquilado || trabajando} title="Guarda la hora y el método de tus pedidos cambiados">
                {trabajando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Guardar"}
              </Button>
            )}
            {enPractica ? null : editaTodo ? (
              <Button size="sm" onClick={() => abrirGuardarYConfirmar(false)} disabled={conAlquilado || trabajando || sinPedidos} title={conAlquilado ? TEXTO_ESCENARIO : undefined}>
                {trabajando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Guardar y confirmar"}
              </Button>
            ) : editaReparto && rep.disponible ? (
              <Button size="sm" onClick={guardarSoloReparto} disabled={conAlquilado || rep.guardando || (!rep.edicion && !!rep.guardado?.reparto)} title={conAlquilado ? TEXTO_ESCENARIO : "Cambia el reparto de las dos plantas"}>
                {rep.guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Guardar reparto"}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="px-2" aria-label="Más acciones"><MoreHorizontal className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {editaReparto && (
                  <DropdownMenuItem disabled={rep.cargando} onSelect={() => {
                    if (rep.edicion && !mismoReparto(rep.edicion, v.sugerido) && !window.confirm("Vuelve a la sugerencia y se pierde el reparto editado. ¿Seguir?")) return
                    setAplicada(null)
                    rep.ordenarDia()
                  }}><ListOrdered className="h-3.5 w-3.5 mr-2" />Ordenar el día</DropdownMenuItem>
                )}
                {!enPractica && <DropdownMenuItem disabled={!!mailTrabajando || sinPedidos} onSelect={() => llamarMail("ver")}><Mail className="h-3.5 w-3.5 mr-2" />Ver el mail</DropdownMenuItem>}
                <DropdownMenuItem disabled={!rep.hayCambios && !rep.rearmarPlan && !conAlquilado && !Object.keys(rep.prioridades).length} onSelect={() => { setAplicada(null); rep.descartar() }}><X className="h-3.5 w-3.5 mr-2" />Descartar cambios</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {conAlquilado && !enPractica && <p className="text-xs text-muted-foreground text-right">{TEXTO_ESCENARIO}.</p>}
        {/* Sin los tiempos del GPS (D3): nunca en la práctica */}
        {!enPractica && rep.tiemposGps && (
          <p className="text-xs rounded-md border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 px-2 py-1 flex items-center gap-1.5 flex-wrap">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />Sin los tiempos del GPS: el plan usa los tiempos cargados a mano.
            {rep.tiemposGps === "buscando"
              ? <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />(buscando…)</span>
              : <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={rep.reintentarTiempos}>Reintentar</Button>}
          </p>
        )}
        {/* GPS de hoy (D13): solo hoy, nunca en la práctica */}
        {!enPractica && rep.gpsHoyVisible && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
            {!rep.gpsHoyPrendido ? (
              <>GPS de hoy apagado · <button type="button" className="text-primary hover:underline" onClick={() => rep.usarGpsHoy(true)}>Usarlo</button></>
            ) : rep.gpsHoy ? (
              <>
                {rep.gpsHoyError
                  ? <span>GPS de hoy · <span className="text-amber-700 dark:text-amber-400">del GPS de las {horaArgentina(rep.gpsHoy.hora)}, no se pudo actualizar</span></span>
                  : <span>GPS de hoy · {horaArgentina(rep.gpsHoy.hora)}</span>}
                {(v.hoy?.hechosGps || 0) > 0 && <span>· {v.hoy!.hechosGps} {v.hoy!.hechosGps === 1 ? "viaje sin remito tomado" : "viajes sin remito tomados"} como hechos</span>}
                {/* D7 bis: lo que sigue en la calle sin pedido (solo se cuenta) */}
                {(rep.gpsHoy.enCalleSinPedido || 0) > 0 && <span>· {rep.gpsHoy.enCalleSinPedido} {rep.gpsHoy.enCalleSinPedido === 1 ? "camión en la calle sin pedido" : "camiones en la calle sin pedido"}</span>}
                <span>·</span>
                <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={rep.gpsHoyBuscando} onClick={rep.actualizarGps}>{rep.gpsHoyBuscando ? "Actualizando…" : "Actualizar"}</button>
                <span>·</span>
                <button type="button" className="text-primary hover:underline" onClick={() => rep.usarGpsHoy(false)}>No usarlo</button>
              </>
            ) : rep.gpsHoyError ? (
              <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-1.5 flex-wrap">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />Sin el GPS de hoy: el plan sigue con lo cargado.
                <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={rep.gpsHoyBuscando} onClick={rep.actualizarGps}>Reintentar</Button>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />GPS de hoy: buscando…</span>
            )}
          </p>
        )}
        {rep.hayCambios && <p className="text-xs text-amber-700 dark:text-amber-400">{enPractica ? `Cambios de la práctica (${cambiosTxt}): no se guardan.` : `Cambios sin guardar (${cambiosTxt}): todo lo de abajo ya los usa.`}</p>}
        {!rep.hayCambios && guardadoManda && <p className="text-xs text-muted-foreground">Se ve como se guardó. Cualquier cambio (o «Ordenar el día» en ⋯) rearma el día.</p>}

        {/* Ayuda (?) */}
        {ayuda && (
          <div className="text-xs text-muted-foreground rounded-md bg-muted/50 px-3 py-2 space-y-1">
            <p>{enPractica ? "Es una práctica con un día de ejemplo: lo que toques no se guarda." : estadoTxt}</p>
            <p>Cómo arma: cada vez que un camión queda libre, lo manda al pedido que lo necesita antes (si dos lo necesitan a la vez, al de prioridad o al de bomba). Cada pedido arranca a la hora que pediste; desde ahí los camiones se reparten entre las dos plantas. La primera carga del día es a las {REGLAS_REPARTO.primeraCarga}.</p>
            <p>Prioridad: desempata. Prioridad fuerte: ese pedido no cede camiones (se arma primero y el resto alrededor). La bomba no espera: si compite con un directo, se queda con el camión.</p>
            <p>El reparto entre plantas (dónde arranca cada camión, si pasa a la otra planta y dónde termina) es una sugerencia: en Ambas se cambia camión por camión, y lo que se toca a mano manda.</p>
            <p>«Alquilado» suma un camión de 8 m³ para probar; no se puede guardar. El traslado entre plantas se carga en Tiempos y camiones.</p>
            {rep.noche && <p>{rep.noche.textos.join(" · ")}</p>}
          </div>
        )}

        {/* Tiempos del plan */}
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="text-muted-foreground">Tiempos del plan:</span>
          <span className="inline-flex rounded-md border overflow-hidden" role="group" aria-label="Tiempos del plan">
            {(Object.keys(REGLAS_REPARTO.perfiles) as PerfilId[]).map((k) => (
              <button key={k} type="button" aria-pressed={rep.perfil === k} onClick={() => { setAplicada(null); rep.setPerfil(k) }}
                className={cn("px-2.5 py-1 border-l first:border-l-0", rep.perfil === k ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>{REGLAS_REPARTO.perfiles[k].nombre}</button>
            ))}
          </span>
          <span className="text-muted-foreground basis-full sm:basis-auto">{FRASE_PERFIL[rep.perfil](tolerancia)}</span>
        </div>

        {/* Camiones: botones en la vista de una planta; una fila por camión en Ambas */}
        {vistaPlanta ? (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Camiones del día (tocá para sumar o sacar):</p>
            <div className="flex gap-1.5 flex-wrap">
              {rep.datos?.mixers.map((m) => {
                const taller = m.status === "maintenance" || m.status === "unavailable"
                const r = vigente[m.id]
                const aca = !taller && r?.sale !== false && (r?.tramos.length ? r.tramos.some((t) => t.plantId === vistaPlanta) : amanece[m.id] === vistaPlanta)
                return (
                  <button key={m.id} type="button" disabled={taller || !editaReparto} aria-pressed={aca}
                    onClick={() => { setAplicada(null); if (aca) rep.setSale(m.id, false); else rep.moverTodoElDia(m.id, vistaPlanta) }}
                    className={cn("rounded-lg border px-2.5 py-1 text-left text-xs disabled:cursor-not-allowed", aca ? "border-2 border-primary bg-primary/10" : "bg-muted/50 text-muted-foreground", taller && "opacity-50")}>
                    <span className="font-medium block text-foreground">{m.license_plate}</span>
                    <span className="block text-[11px]">{taller ? "en taller" : textoCamionCorto(m.id, r, vistaPlanta, rep.nombres, rep.traslado, opcionesTraslados)}</span>
                  </button>
                )
              })}
              {editaReparto && (
                <button type="button" aria-pressed={conAlquilado} onClick={() => { setAplicada(null); rep.setAlquilado(conAlquilado ? false : vistaPlanta) }}
                  className={cn("rounded-lg border px-2.5 py-1 text-left text-xs", conAlquilado ? "border-2 border-primary bg-primary/10" : "bg-muted/50 text-muted-foreground")}>
                  <span className="font-medium block text-foreground">Alquilado</span><span className="block text-[11px]">a confirmar</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Camiones del día: dónde arranca cada uno, si pasa a la otra planta y dónde termina.</p>
            {/* Una fila por camión: Camión · Arranca · En el día · Termina · Cambiar. Debajo de lg, dos renglones. */}
            <div className="rounded-md border divide-y text-xs">
              <div className={cn(GRILLA_CAMIONES, "hidden lg:grid px-2.5 py-1 text-[11px] text-muted-foreground")}>
                <span className="pl-5">Camión</span><span>Arranca</span><span>En el día</span><span>Termina</span><span />
              </div>
              {(rep.datos?.mixers || []).map((m) => {
                const taller = m.status === "maintenance" || m.status === "unavailable"
                const r = vigente[m.id]
                const sale = !taller && r?.sale !== false
                const aMano = !taller && !!r && origenes[m.id] === "a_mano"
                const editable = editaReparto && !taller
                const cambia = sale && editable && !!r
                const abierto = cambia && camionAbierto === m.id
                const volver = aMano && editable && !!v.sugerido[m.id]
                return (
                  <div key={m.id} className={cn("px-2.5 py-1.5", !sale && "bg-muted/30 text-muted-foreground")}>
                    <div className={GRILLA_CAMIONES}>
                      <span className="order-0 flex items-center gap-1.5 min-w-0">
                        <input type="checkbox" checked={sale} disabled={!editable} title="Sale" onChange={(ev) => { setAplicada(null); rep.setSale(m.id, ev.target.checked) }} aria-label={`${m.license_plate} sale`} />
                        <strong className={cn("truncate", !sale && "font-medium")}>{m.license_plate}</strong>
                        {aMano && <span className="rounded-full px-1.5 py-0.5 text-[10px] bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100 whitespace-nowrap">a mano</span>}
                        {volver && (
                          <button type="button" className="text-muted-foreground hover:text-foreground" title="Volver a la sugerencia" aria-label={`${m.license_plate}: volver a la sugerencia`} onClick={() => { setAplicada(null); rep.volverASugerencia(m.id) }}><RotateCcw className="h-3 w-3" /></button>
                        )}
                      </span>
                      <span className="order-1 lg:order-3 justify-self-end">
                        {cambia && (
                          <Button size="sm" variant={abierto ? "default" : "outline"} className="h-6 px-2 text-xs" aria-expanded={abierto}
                            onClick={() => setCamionAbierto(abierto ? null : m.id)}>{abierto ? "Listo" : "Cambiar"}</Button>
                        )}
                      </span>
                      {celdasCamion({ id: m.id, r, taller })}
                    </div>
                    {abierto && r && (
                      <div className="mt-1.5 rounded-md border bg-muted/40 px-2.5 py-2 space-y-1.5">
                      {/* Lo mejor para este camión (la sugerencia) y cuánto cambia el día con lo elegido */}
                      {v.sugerido[m.id] && (
                        <div className="space-y-1">
                          <p><span className="text-muted-foreground">Lo mejor para </span>{textoCamionDia({ camionId: m.id, patente: m.license_plate, r: v.sugerido[m.id], nombres: rep.nombres, traslado: rep.traslado, traslados: rep.sugerencia?.traslados || [] })}</p>
                          {mismoCamion(r, v.sugerido[m.id])
                            ? <p className="text-[11px] text-emerald-700 dark:text-emerald-400">Está en lo mejor</p>
                            : (
                              <div className="flex items-center gap-2 flex-wrap">
                                <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => { setAplicada(null); rep.volverASugerencia(m.id) }}>Usar lo mejor</Button>
                                {impacto?.id === m.id
                                  ? impacto.i && <span className={cn([impacto.i.pedidosTardeExtra, impacto.i.tardeExtra, impacto.i.trasladosExtra, impacto.i.esperaExtra].some((x) => x > 0) ? "text-amber-700 dark:text-amber-400" : impactoSirve(impacto.i) ? "text-green-700 dark:text-green-400" : "text-muted-foreground")}>{textoImpacto(impacto.i)}</span>
                                  : <span className="text-muted-foreground inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />Comparando…</span>}
                              </div>
                            )}
                        </div>
                      )}
                      <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="text-muted-foreground">Arranca en</span>
                          <PlantaBotones plantas={rep.plantas} valor={r.tramos[0]?.plantId ?? null} onElegir={(pl) => { if (!pl) return; setAplicada(null); rep.setArranca(m.id, pl) }} />
                        </span>
                        {r.tramos.slice(1).map((t, k) => (
                          <span key={k} className="inline-flex items-center gap-1 rounded border bg-background px-1.5 py-0.5">
                            {r.tramos.slice(0, k + 1).some((x) => x.plantId === t.plantId) ? "vuelve a" : "pasa a"} {rep.nombres[t.plantId]} a las
                            <Hora24 className="h-7 w-[5rem] shrink-0 px-2 text-center text-sm" value={t.desde != null ? hhm(t.desde - rep.traslado.minutos) : ""} onChange={(h) => { setAplicada(null); rep.setCambio(m.id, k + 1, h) }} />
                            <button type="button" className="text-muted-foreground hover:text-destructive" title="Quitar este traslado" aria-label="Quitar este traslado" onClick={() => { setAplicada(null); rep.quitarCambio(m.id, k + 1) }}><X className="h-3 w-3" /></button>
                          </span>
                        ))}
                        {r.tramos.length > 0 && r.tramos.length <= REGLAS_REPARTO.maxCambios && (
                          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs gap-0.5" onClick={() => { setAplicada(null); rep.agregarCambio(m.id) }}><Plus className="h-3 w-3" />{r.tramos.length > 1 ? "otro traslado" : "traslado"}</Button>
                        )}
                        <span className="inline-flex items-center gap-1.5">
                          <span className="text-muted-foreground">Termina en</span>
                          <PlantaBotones plantas={rep.plantas} valor={r.duerme} conferir onElegir={(pl) => { setAplicada(null); rep.setDuerme(m.id, pl) }} />
                        </span>
                      </div>
                      </div>
                    )}
                    {avisosCamion(m.id).map((a, i) => (
                      <p key={i} className="mt-0.5 pl-5 text-amber-700 dark:text-amber-400 flex items-start gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{a.texto}</p>
                    ))}
                  </div>
                )
              })}
              {editaReparto && (
                <div className={cn("px-2.5 py-1.5", !conAlquilado && "text-muted-foreground")}>
                  <div className={GRILLA_CAMIONES}>
                    <label className="order-0 flex items-center gap-1.5">
                      <input type="checkbox" checked={conAlquilado} title="Sale" onChange={(ev) => { setAplicada(null); rep.setAlquilado(ev.target.checked ? null : false) }} aria-label="Alquilado sale" />
                      <strong className={cn(!conAlquilado && "font-medium")}>Alquilado</strong>
                    </label>
                    <span className="order-1 lg:order-3" />
                    {conAlquilado
                      ? celdasCamion({ id: ID_ALQUILADO, r: { sale: true, tramos: (res.tramos[ID_ALQUILADO] || []).map((t) => ({ plantId: t.plantId, desde: t.desde })), duerme: null }, sinNoche: true })
                      : <span className="order-2 col-span-2 pl-5 lg:pl-0 lg:col-span-3">tildalo para probar con un camión más (no se guarda)</span>}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {!sinPedidos && <p className="text-xs text-muted-foreground">{v.numeros}</p>}

        {/* Pedidos: un bloque por pedido (6.3) */}
        {sinPedidos ? (
          <p className="text-sm rounded-md border px-3 py-2 text-muted-foreground">No hay pedidos ese día. Cargalos en la vista Semana.</p>
        ) : (
          <div className="rounded-md border divide-y">
            {pendientes.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">No hay pedidos pendientes en {vistaPlanta ? rep.nombres[vistaPlanta] : "las dos plantas"}.</p>}
            {[...pendientes].sort((a, b) => ordenColor.indexOf(a.id) - ordenColor.indexOf(b.id)).map((p) => {
              const id = p.id
              const r = res.pedidos.find((x) => x.id === id)
              const f = v.filas.find((x) => x.id === id)
              const orig = original(id)
              if (!orig) return null
              const ajusta = ajustaPedido(orig)
              const tituloAjusta = !ajusta ? `Pedido de ${orig.created_by || "otra persona"}: solo lo ajusta quien lo cargó o un gerencial` : undefined
              const aj = ajustes[id]
              const hora = aj?.hora ?? horaArgentina(orig.scheduled_arrival_time)
              const metodo = (aj?.metodo ?? orig.metodo_descarga) || (orig.construction_sites?.requires_pump ? "bomba" : "directo")
              const corteObra = minutosDeHora(orig.construction_sites?.reception_hours_end)
              const corte = id in rep.cortes ? rep.cortes[id] : corteObra
              const prio = rep.prioridades[id]
              const pu = PRIORIDAD_UI[prio || "sin"]
              const e = r ? estadoPedido(r) : null
              const nViajes = (rep.datos?.viajes[id] || []).filter((x) => x.estado !== "cancelado").length
              const m3v = Number(orig.m3_por_viaje) > 0 ? Number(orig.m3_por_viaje) : 8
              const col = colorPedido(id)
              const abierto = abiertos.has(id)
              const viajesPedido = res.viajes.filter((x) => x.pedidoId === id)
              // GPS de hoy (D8, D10): hechos que vio el GPS sin remito y tiempos de hoy de su obra
              const hoy = v.hoy?.pedidos[id] || null
              const tHoy = hoy?.tiempos || null
              // D3: con los tiempos del GPS, si la ida de este pedido no sale del pedido ni del GPS (nunca en la práctica, ni si
              // se está usando la ida de hoy)
              const avisoViaje = !enPractica && rep.datos?.tiempos && !hoy?.usaIda
                ? avisoViajePedido(tiemposDelPedido(p as PedidoParaViajes, parametrosDePlanta(rep.datos.plantRows.find((x) => x.id === p.plant_id)), rep.datos.tiempos))
                : null
              return (
                <div key={id} className="px-3 py-2.5 space-y-1.5">
                  {/* Línea 1: obra, prioridad y último ingreso */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={cn("h-2.5 w-2.5 rounded-sm shrink-0", col.punto)} />
                    <span className="font-semibold text-sm">{f?.nombre || rep.obraDe(id)}{orig.suspendido_at ? " ⏸" : ""}</span>
                    <button type="button" title={pu.title} disabled={!editaReparto} onClick={() => { setAplicada(null); rep.rotarPrioridad(id) }}
                      className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium disabled:opacity-60", pu.clase)}>{pu.texto}</button>
                    <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      último ingreso
                      {horaPasos({ chico: true, etiqueta: "Último ingreso", valor: corte != null ? hhm(corte) : null, vacio: "sin corte", paso: 15, editable: ajusta && editaReparto, cambiada: id in rep.cortes,
                        onCambio: (h) => { setAplicada(null); rep.setCorte(id, h ? aMin(h) : null, corteObra) } })}
                    </span>
                  </div>
                  {/* Línea 2: cliente, m³, fórmula, método, m³ por viaje, planta */}
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
                    {!vistaPlanta && <span className={cn("rounded px-1.5 py-0 border text-[10px] font-medium", estiloPlanta(rep, p.plant_id).bloque)}>{rep.nombres[p.plant_id]}</span>}
                    <span>{[orig.clients?.name, `${Number(orig.quantity_m3).toLocaleString("es-AR")} m³`, orig.formulas?.code, metodo === "bomba" ? "bomba" : "directo", `${m3v.toLocaleString("es-AR")} m³ por viaje`].filter(Boolean).join(" · ")}</span>
                  </p>
                  {/* Línea 3: llega a obra, viajes y estado; controles */}
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="text-muted-foreground">llega a obra</span>
                    {horaPasos({ etiqueta: "Llega a obra", valor: hora, paso: 5, editable: ajusta, cambiada: !!aj?.hora, onCambio: (h) => { setAplicada(null); if (h) rep.setAjuste(id, { hora: h }) } })}
                    {!ajusta && tituloAjusta && <span className="sr-only">{tituloAjusta}</span>}
                    <span className="text-muted-foreground tabular-nums">
                      {f ? `${f.viajes} ${f.viajes === 1 ? "viaje" : "viajes"}` : "—"}{f?.hechos ? ` (${f.hechos} ${f.hechos === 1 ? "hecho" : "hechos"}${hoy?.hechosGps ? `, ${hoy.hechosGps} según el GPS` : ""})` : ""}
                      {r?.viajes.length ? <> · termina <strong className="text-foreground">{hhm(r.medida.fin)}</strong></> : null}
                    </span>
                    {e && <span className={cn("rounded-full px-2 py-0.5 font-medium", CHIP_ESTADO[e.estado])}>{e.texto}</span>}
                    {e?.jornada && <span className={cn("rounded-full px-2 py-0.5", CHIP_ESTADO.ambar)}>{e.jornada}</span>}
                    <span className="ml-auto inline-flex items-center gap-1">
                      <span className={cn("inline-flex rounded border overflow-hidden", aj?.metodo && CELDA_CAMBIADA)}>
                        {(["bomba", "directo"] as const).map((mm) => (
                          <button key={mm} type="button" disabled={!ajusta} title={tituloAjusta} onClick={() => { setAplicada(null); rep.setAjuste(id, { metodo: mm }) }}
                            className={cn("px-1.5 py-0.5 text-[11px]", metodo === mm ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>{mm === "bomba" ? "Bomba" : "Directo"}</button>
                        ))}
                      </span>
                      {metodo === "bomba" && "bomba_la_pone" in orig && bombaSinEmpresa(orig as any) && <span title="Bomba sin empresa asignada"><AlertTriangle className="h-3.5 w-3.5 text-amber-600" /></span>}
                      {onArmarViajes && (
                        <Button size="sm" variant="outline" className="h-6 px-1.5 text-[11px] gap-1" disabled={!!aj} title={aj ? "Guardá la hora antes de armar viajes" : undefined} onClick={() => onArmarViajes(orig)}>
                          <Truck className="h-3 w-3" />{nViajes ? `Viajes (${nViajes})` : "Armar viajes"}
                        </Button>
                      )}
                      <span className="inline-flex" title={enPractica ? TEXTO_PRACTICA : undefined}>
                        <Button size="sm" variant="ghost" className={cn("h-6 px-1.5 text-[11px]", orig.confirmado_at && "text-emerald-700 dark:text-emerald-400")} disabled={!ajusta || enPractica}
                          title={enPractica ? TEXTO_PRACTICA : orig.confirmado_at ? `Confirmado por ${orig.confirmado_por || "-"} · ${format(new Date(orig.confirmado_at), "dd/MM HH:mm")} (tocá para quitar)` : "Confirmar"} onClick={() => alternarConfirmado(orig)}>
                          👍{orig.confirmado_at ? " ✓" : ""}
                        </Button>
                      </span>
                    </span>
                  </div>
                  {/* Debajo de la línea 3: tiempos de hoy del GPS (D10, D11) y de dónde sale el viaje (D3) */}
                  {(avisoViaje || (tHoy && (tHoy.descarga.aplica || tHoy.ida.aplica || tHoy.primerCamion))) && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                      {tHoy && hoy?.obraId && [
                        tHoy.descarga.aplica ? { k: "d", txt: textoDescargaHoy(tHoy.descarga, !hoy.apagado) } : null,
                        tHoy.ida.aplica ? { k: "i", txt: textoIdaHoy(tHoy.ida, !hoy.apagado) } : null,
                      ].filter((x): x is { k: string; txt: string } => !!x).map((x) => (
                        <span key={x.k} className={cn("rounded-full px-1.5 py-0.5", hoy.apagado ? "bg-muted text-muted-foreground" : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100")}>
                          {x.txt} · <button type="button" className="underline" onClick={() => { setAplicada(null); rep.alternarTiempoHoy(hoy.obraId!) }}>{hoy.apagado ? "Usar el de hoy" : "Usar lo normal"}</button>
                        </span>
                      ))}
                      {tHoy?.primerCamion && <span className="rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground">{textoPrimerCamion(tHoy.primerCamion)}</span>}
                      {avisoViaje && <span className="rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground" title="El viaje a la obra no sale del GPS ni del pedido">{avisoViaje}</span>}
                    </div>
                  )}
                  {/* Desplegable: tiempos de este pedido (sigue abierto al recalcular) */}
                  <div>
                    <button type="button" className="text-xs text-primary inline-flex items-center gap-0.5" aria-expanded={abierto}
                      onClick={() => setAbiertos((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n })}>
                      {abierto ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}Tiempos de este pedido
                    </button>
                    {abierto && (
                      <div className="mt-1.5 pl-4 space-y-2">
                        <TiemposPedido p={p} />
                        <Detalle p={p} />
                        <p className="text-xs text-muted-foreground">Camiones de este pedido (pasá el mouse o tocá un viaje):</p>
                        {viajesPedido.length ? (
                          <RepartoGrafico compacto leyenda={false} vista={null} nombres={rep.nombres} estiloPlanta={estiloGrafico} colorPedido={colorPedido} obraDe={rep.obraDe} totalViajes={totalViajes}
                            carriles={[...new Set(viajesPedido.map((x) => x.camionId))].map((cid) => ({ camionId: cid, patente: patentes[cid] || cid, arranca: null }))}
                            viajes={viajesPedido} traslados={[]} arranques={[]} />
                        ) : <p className="text-xs text-muted-foreground">Sin viajes armados.</p>}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
            {completados.map((p) => (
              <p key={p.id} className="px-3 py-1.5 text-xs text-muted-foreground">{rep.obraDe(p.id)} · {rep.nombres[p.plant_id]} · Completado · {Number(p.quantity_m3)} m³</p>
            ))}
          </div>
        )}

        {/* Cartel de opciones (6.4) */}
        {!sinPedidos && (
          <RepartoOpciones opciones={opciones} calculando={calculandoOpciones} aplicada={aplicada} guardadoManda={guardadoManda}
            comoQuedaAhora={res.pedidos.filter((x) => enVista(x.plantId)).map((x) => { const e = estadoPedido(x); return { id: x.id, obra: x.obra, fin: x.viajes.length ? x.medida.fin : null, estado: e.estado, texto: e.texto } })}
            puedeUsar={(id) => { const o = original(id); return !!o && ajustaPedido(o) }}
            onUsar={(id, h) => {
              const o = original(id)
              const antes = ajustes[id]?.hora ?? (o ? horaArgentina(o.scheduled_arrival_time) : h)
              rep.setAjuste(id, { hora: h })
              setAplicada({ pedidoId: id, obra: rep.obraDe(id), antes, despues: h })
            }}
            onDeshacer={() => { if (aplicada) rep.setAjuste(aplicada.pedidoId, { hora: aplicada.antes }); setAplicada(null) }}
            onVerOpciones={() => setAplicada(null)} />
        )}

        {/* Traslados en una línea y la noche */}
        <div className="text-xs space-y-0.5">
          <p className="flex items-start gap-1.5"><ArrowLeftRight className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />{lineaTraslados(res, conteo, rep.traslado, rep.nombres, patentes)}</p>
          <p className="flex items-start gap-1.5"><Moon className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />{textoNoche(duerme, rep.plantas)}</p>
        </div>

        {/* Avisos del día (traslado a confirmar, camiones en dos viajes; los de cada camión van en su fila en Ambas) */}
        {(avisosDia.length > 0 || (vistaPlanta && rep.avisos.some((a) => a.camionId))) && (
          <div className="space-y-0.5">
            {(vistaPlanta ? rep.avisos : avisosDia).map((a, i) => (
              <p key={i} className={cn("text-xs flex items-start gap-1", a.nivel === "info" ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>
                <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{a.texto}
              </p>
            ))}
          </div>
        )}
        {/* La bomba va a esperar (D3) */}
        {res.avisos.filter((a) => a.pedidoId && a.texto.startsWith("La bomba") && enVista(res.pedidos.find((x) => x.id === a.pedidoId)?.plantId || "")).map((a, i) => (
          <p key={`b${i}`} className="text-xs flex items-start gap-1 text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{a.texto}</p>
        ))}

        {/* Mail del armado (fase B): estado y Enviar ahora (no en la práctica) */}
        {!sinPedidos && !enPractica && (
          <div className="flex items-start gap-2 flex-wrap text-xs text-muted-foreground">
            <Mail className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <div className="space-y-0.5 min-w-0">
              {textoEstadoMail((rep.datos?.armadoMail as EstadoMail | null) || null, rep.fechaDia, Date.now(), rep.hayCambios).map((t, i) => <p key={i}>{t}</p>)}
            </div>
            <div className="ml-auto flex gap-1.5">
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={!!mailTrabajando} onClick={() => llamarMail("ver")}>
                {mailTrabajando === "ver" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mail className="h-3 w-3" />}Ver el mail
              </Button>
              {editaTodo && (
                <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={!!mailTrabajando || rep.hayCambios} title={rep.hayCambios ? "Guardá los cambios antes de mandar" : undefined}
                  onClick={() => { if (window.confirm(`Se manda ahora el armado del ${tituloDia} a ${MAIL_ARMADO_A.join(", ").split(" ")[0]} con copia a ${MAIL_ARMADO_CC.join(", ").split(" ")[0]}.`)) llamarMail("enviar") }}>
                  {mailTrabajando === "enviar" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}Enviar ahora
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Gráfico por camión (6.5) */}
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">Rayado = carga en planta · oscuro = descarga en obra · gris punteado = traslado entre plantas · pasá el mouse (o tocá) un viaje para ver sus horarios.</p>
          <RepartoGrafico carriles={carriles} viajes={res.viajes.filter((x) => carriles.some((c) => c.camionId === x.camionId))} traslados={res.traslados.map((t) => ({ ...t, aMano: origenes[t.camionId] === "a_mano" }))} arranques={arranques}
            vista={vistaPlanta} nombres={rep.nombres} estiloPlanta={estiloGrafico} colorPedido={colorPedido} obraDe={rep.obraDe} totalViajes={totalViajes}
            pedidosVisibles={pendientes.map((p) => p.id)} />
        </div>

        {/* "Ver el mail": el HTML que saldría ahora (no manda nada) */}
        <Dialog open={!!mailVisto} onOpenChange={(o) => !o && setMailVisto(null)}>
          <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
            <DialogHeader><DialogTitle className="text-sm">{mailVisto?.asunto}</DialogTitle></DialogHeader>
            {mailVisto && <iframe title="Mail del armado" srcDoc={mailVisto.html} className="w-full h-[70vh] rounded border bg-white" sandbox="" />}
          </DialogContent>
        </Dialog>

        {/* Cartel de "Guardar y confirmar" */}
        <AlertDialog open={!!plan} onOpenChange={(o) => !o && !trabajando && setPlan(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{plan?.titulo}</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm">
                  {avisosGuardar.length > 0 && (
                    <div className="rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 text-xs text-amber-900 dark:text-amber-100 space-y-0.5">
                      {avisosGuardar.map((a, i) => <p key={i}>{a.texto}</p>)}
                      <p>Se puede guardar igual.</p>
                    </div>
                  )}
                  <p>{plan?.texto}</p>
                  {!!plan?.manuales.length && (
                    <div className="rounded border px-2 py-1 text-xs space-y-1">
                      <p><strong>Viajes ajustados a mano: se dejan como están</strong> ({plan.manuales.map((x) => x.nombre).join(", ")}).</p>
                      <label className="flex items-center gap-1.5">
                        <input type="checkbox" checked={rearmarManuales} disabled={trabajando} onChange={(ev) => abrirGuardarYConfirmar(ev.target.checked)} />
                        Rearmarlos también
                      </label>
                    </div>
                  )}
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={trabajando}>Cancelar</AlertDialogCancel>
              <AlertDialogAction disabled={trabajando} onClick={(ev) => { ev.preventDefault(); guardarYConfirmar() }}>
                {trabajando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Guardar y confirmar"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  )
}

/** Botonera de plantas (Arranca en / Termina en); `conferir` suma «a confirmar» */
function PlantaBotones({ plantas, valor, onElegir, conferir }: { plantas: { id: string; nombre: string }[]; valor: string | null; onElegir: (id: string | null) => void; conferir?: boolean }) {
  const opciones: { id: string | null; nombre: string }[] = [...plantas.map((p) => ({ id: p.id as string | null, nombre: p.nombre })), ...(conferir ? [{ id: null, nombre: "a confirmar" }] : [])]
  return (
    <span className="inline-flex rounded border overflow-hidden">
      {opciones.map((p) => (
        <button key={p.id ?? "none"} type="button" aria-pressed={valor === p.id} onClick={() => { if (valor !== p.id) onElegir(p.id) }}
          className={cn("px-1.5 py-0.5 text-[11px] border-l first:border-l-0", valor === p.id ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>{p.nombre}</button>
      ))}
    </span>
  )
}
