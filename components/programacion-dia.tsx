"use client"

/**
 * Programación · vista del día.
 *
 * Se usa el día anterior (o a primera hora). Muestra los pedidos del día, deja
 * ajustar la hora de llegada a obra de cada uno (la que pide el cliente o la que
 * se puede cumplir) y ordena el día: qué camión carga a qué hora, cuándo llega,
 * dónde faltan camiones y qué tan ocupada está la flota.
 *
 * La hora que se edita acá es la misma del pedido: la ve Despacho diario.
 * Los tiempos (carga, descarga, lavado, jornada, tolerancia, bocas) son de cada planta y se
 * guardan en la base (fase 1): los ve igual cualquiera, desde cualquier computadora.
 * Los camiones disponibles del día siguen en este navegador para quien no tiene el interruptor; con el interruptor
 * (y la migración del reparto aplicada) salen del reparto de camiones por planta (components/reparto-camiones.tsx).
 */
import { useEffect, useMemo, useState, useCallback } from "react"
import { createClient } from "@/lib/supabase/client"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { logActivity } from "@/lib/activity-log"
import { planificar, aMin, aHora, PARAMETROS_BASE, parametrosDePlanta, columnasDePlanta, type Parametros, type Pedido as PedidoPlan, type TiemposAMano } from "@/lib/planificador"
import { cargarEmpresasBombeo, textoBomba, bombaSinEmpresa, type EmpresaBombeo } from "@/lib/maestros"
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, GraduationCap, Loader2, Settings2, Truck, MapPin } from "lucide-react"
// Fase 2 (solo con el interruptor de funciones nuevas)
import { currentUserName, useFuncionesNuevas, usePermisos } from "@/lib/current-user"
import { CampoMotivo, motivoValido } from "@/components/motivo"
import { NuevoBadge } from "@/components/nuevo-badge"
import { GerenciadorViajes, type PedidoGerenciador } from "@/components/gerenciador-viajes"
import { cargarViajes, generarViajes, planDelDia, regenerarViajesPedido, totalViajes, viajeMinDe, m3PorViajeDe, choquesDeCamion, camionesLibresPara, claveViaje, explicarFlota, textoChoque, textoConMenosCamiones, type ViajeRow, type PedidoParaViajes } from "@/lib/viajes"
import { type Ocupado } from "@/lib/planificador"
// Tiempos reales del GPS (con el interruptor): docs/migracion-loop/tiempos-gps-programacion.md
import { descargaPropiaDe, parametrosConGps, conTiemposGps, tiemposDelPedido, textoFuente, textoViajesGps, textoOtrosM3, textoTiempos, textoDescargaObra, m3ParaSugerir } from "@/lib/viajes"
import { cargarTiemposGps, descargaParaM3, type TiemposGps } from "@/lib/gps-viajes"
import { addDays, format, startOfDay } from "date-fns"
import { es } from "date-fns/locale"
import { cn } from "@/lib/utils"
// Fase 3: distintivo "Suspendido" (se suspende desde Despacho diario)
import { textoMotivo } from "@/lib/despacho"
// Camiones por planta (con el interruptor): docs/specs/2026-11-04-camiones-por-planta.md
import { useRepartoDia, RepartoCamiones } from "@/components/reparto-camiones"
import { guardarHoraPedido, guardarMetodoPedido, confirmarPedidos } from "@/lib/programacion-acciones"
// Modo práctica (con el interruptor): docs/specs/2026-12-17-dia-camiones-practica.md
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ESCENARIOS_PRACTICA, cartelPractica, plantasPractica, type EscenarioPractica } from "@/lib/reparto-practica"
import { PracticaLoQuePaso } from "@/components/practica-lo-que-paso"

type Plant = { id: string; name: string }
type PedidoDB = {
  id: string
  plant_id: string
  quantity_m3: number
  dispatched_m3: number | null
  scheduled_arrival_time: string
  status: string
  metodo_descarga: "bomba" | "directo" | null
  created_by?: string | null // fase 0c-1: de quién es el pedido (ajustes de quien solo carga)
  // Fase 1 (no vienen si la migración no está aplicada)
  finalidad?: string | null
  bomba_la_pone?: "rebucret" | "cliente" | null
  bomba_empresa_id?: string | null
  bomba_hora?: string | null
  // Fase 2 (no vienen si la migración no está aplicada)
  confirmado_at?: string | null
  confirmado_por?: string | null
  // Fase 3 (no viene si la migración no está aplicada)
  suspendido_at?: string | null
  suspendido_motivo_tipo?: string | null
  m3_por_viaje?: number | null
  espaciado_min?: number | null
  mixer_id?: string | null
  viaje_min?: number | null // fase 2b
  descarga_min?: number | null
  construction_site_id?: string | null
  viaje_min_gps?: number | null // tiempos reales del GPS (no son columnas, ver conTiemposGps)
  descarga_min_gps?: number | null
  clients: { name: string } | null
  construction_sites: { id: string; name: string; travel_time_minutes: number | null; gps_lat: number | null; requires_pump: boolean | null } | null
  formulas: { code: string } | null
}
type Mixer = { id: string; license_plate: string; capacity_m3: number | null; active: boolean }

const COLORES = ["#D85A30", "#1D9E75", "#534AB7", "#BA7517", "#993556", "#185FA5", "#3B6D11", "#5F5E5A"]
const LS_CAMIONES = (planta: string) => `prog-dia-camiones-${planta}`
const LS_PLAN_DIA = "programacion-dia-plan"

const CAMPOS_TIEMPO = [
  ["cargaMin", "Carga en planta"],
  ["descargaBombaMin", "Descarga con bomba (8 m³)"],
  ["descargaDirectaMin", "Descarga directa (8 m³)"],
  ["lavadoMin", "Lavado y salida de obra"],
] as const
const ETIQUETAS: Record<keyof Parametros, string> = {
  cargaMin: "Carga (min)",
  descargaBombaMin: "Descarga con bomba (min)",
  descargaDirectaMin: "Descarga directa (min)",
  lavadoMin: "Lavado (min)",
  inicioJornada: "Inicio de jornada",
  finJornada: "Fin de jornada",
  toleranciaMin: "Tolerancia de puntualidad (min)",
  bocasCarga: "Bocas de carga",
  esperaPlantaMin: "Espera en planta (min)", // sale del GPS: no se edita ni se guarda (lo a mano va en aMano)
  aMano: "Tiempos reales corregidos a mano",
}
/** "espera 10 · descarga directa 29" (o "automático") para Actividad */
const textoAMano = (m: TiemposAMano | undefined) => {
  const partes = [
    m?.esperaPlantaMin != null ? `espera ${m.esperaPlantaMin}` : null,
    m?.descargaDirectaMin != null ? `descarga directa ${m.descargaDirectaMin}` : null,
    m?.descargaBombaMin != null ? `descarga con bomba ${m.descargaBombaMin}` : null,
  ].filter(Boolean)
  return partes.length ? partes.join(" · ") : "automático (GPS)"
}

export function ProgramacionDia({ plants, fechaInicial }: { plants: Plant[]; /** yyyy-mm-dd (link ?vista=dia&fecha=) */ fechaInicial?: string | null }) {
  const { toast } = useToast()
  // Fase 0c-1: ajustar un pedido (hora, método, viajes, 👍) = programacion.editar, o cargar y que sea propio.
  // Ordenar el día, guardar el plan de todos y los tiempos de la planta = programacion.editar.
  const { puede, ajustaPedido } = usePermisos()
  const editaTodo = puede("programacion", "editar")
  const [motivoTiempos, setMotivoTiempos] = useState("")
  const [planta, setPlanta] = useState<string>(plants[0]?.id || "")
  // Por defecto, mañana; con el link ?vista=dia&fecha=AAAA-MM-DD, ese día
  const [dia, setDia] = useState<Date>(() => {
    if (fechaInicial && /^\d{4}-\d{2}-\d{2}$/.test(fechaInicial)) { const [y, m, d] = fechaInicial.split("-").map(Number); return new Date(y, m - 1, d) }
    return addDays(startOfDay(new Date()), 1)
  })
  const [pedidos, setPedidos] = useState<PedidoDB[]>([])
  const [mixers, setMixers] = useState<Mixer[]>([])
  const [disponibles, setDisponibles] = useState<string[]>([])
  const [prm, setPrm] = useState<Parametros>(PARAMETROS_BASE)
  // Lo guardado en la planta, para saber si hay cambios sin guardar
  const [prmGuardado, setPrmGuardado] = useState<Parametros>(PARAMETROS_BASE)
  const [ultimaMod, setUltimaMod] = useState<{ user_name: string; created_at: string } | null>(null)
  const [guardandoTiempos, setGuardandoTiempos] = useState(false)
  const [empresasBombeo, setEmpresasBombeo] = useState<EmpresaBombeo[]>([])
  const [verSupuestos, setVerSupuestos] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [horas, setHoras] = useState<Record<string, string>>({}) // hora editada (sin guardar)
  const [guardando, setGuardando] = useState<string | null>(null)
  // En días pasados se puede simular el día entero, incluidos los pedidos ya despachados
  const [simular, setSimular] = useState(false)
  const esPasado = startOfDay(dia) < startOfDay(new Date())
  // Con cambios sin guardar en el bloque (horas, métodos, reparto), avisar antes de cambiar de día
  const cambiarDia = (d: Date) => {
    if (ve && rep.hayCambios && !window.confirm("Tenés cambios sin guardar del día. Si cambiás de día, se pierden. ¿Seguir?")) return
    setDia(d)
  }
  // Fase 2: viajes guardados, propuesta de "Ordenar el día", gerenciador y confirmación
  const ve = useFuncionesNuevas()
  // Con el interruptor, un solo selector arriba (D12): Canning · Hudson · Ambas. Se recuerda en el navegador; la primera vez, Ambas.
  const [planVista, setPlanVistaState] = useState<string>("ambas")
  useEffect(() => {
    try { const g = localStorage.getItem(LS_PLAN_DIA); if (g && (g === "ambas" || plants.some((p) => p.id === g))) setPlanVistaState(g) } catch {}
  }, [plants])
  const setPlanVista = (x: string) => { setPlanVistaState(x); try { localStorage.setItem(LS_PLAN_DIA, x) } catch {} }
  // «Tiempos y camiones» toma la planta del selector
  useEffect(() => { if (ve && planVista !== "ambas" && planVista !== planta) setPlanta(planVista) }, [ve, planVista]) // eslint-disable-line react-hooks/exhaustive-deps
  const enAmbas = ve && planVista === "ambas"
  const [viajesPorPedido, setViajesPorPedido] = useState<Record<string, ViajeRow[]>>({})
  const [gerenciar, setGerenciar] = useState<PedidoGerenciador | null>(null)
  const [confirmando, setConfirmando] = useState<string | null>(null)
  // Fase 2b: viajes del mismo día de otros pedidos (la otra planta): sus camiones están ocupados
  const [otrosViajes, setOtrosViajes] = useState<(ViajeRow & { obra?: string })[]>([])
  // Tiempos reales del GPS (solo con el interruptor; null = los de la planta)
  const [tiempos, setTiempos] = useState<TiemposGps | null>(null)
  // Camiones por planta (solo con el interruptor). Con la migración aplicada, los camiones del día salen del reparto.
  const rep = useRepartoDia({ dia, plants, activo: ve })
  // Práctica (D1): otra instancia del hook, con un día de ejemplo en memoria; el día real y sus cambios quedan intactos
  const [practica, setPractica] = useState<EscenarioPractica | null>(null)
  const diaPractica = useMemo(() => addDays(startOfDay(new Date()), 1), [])
  const repPractica = useRepartoDia({ dia: diaPractica, plants, activo: ve && !!practica, practica })
  const plantasPr = useMemo(() => plantasPractica(plants), [plants])
  const enPractica = ve && !!practica
  // Si el día real no valida, la opción queda deshabilitada con el motivo
  const [errorReal, setErrorReal] = useState<string | null>(null)
  useEffect(() => { if (practica === "real" && repPractica.errorPractica) setErrorReal(repPractica.errorPractica) }, [practica, repPractica.errorPractica])
  const entrarPractica = (e: EscenarioPractica) => { setVerSupuestos(false); setPractica(e) }
  const usaReparto = ve && rep.disponible && rep.listo
  const disp = useMemo(() => (usaReparto ? rep.camiones.map((c) => c.id) : disponibles), [usaReparto, rep.camiones, disponibles])

  // Tiempos de la planta elegida (en la base, no en el navegador)
  const cargarTiempos = useCallback(async () => {
    if (!planta) return
    const sb = createClient()
    const [{ data: pl }, { data: mod }] = await Promise.all([
      sb.from("plants").select("*").eq("id", planta).maybeSingle(),
      sb.from("activity_log").select("user_name, created_at").eq("entity", "planta").eq("entity_id", planta).order("created_at", { ascending: false }).limit(1),
    ])
    const p = parametrosDePlanta(pl as any)
    setPrm(p)
    setPrmGuardado(p)
    setUltimaMod(((mod as any) || [])[0] || null)
  }, [planta])
  useEffect(() => { cargarTiempos() }, [cargarTiempos])
  useEffect(() => { cargarEmpresasBombeo(createClient()).then(setEmpresasBombeo) }, [])

  // En Ambas los tiempos de la planta no se ven: «Guardar traslado» guarda solo el traslado (no los de la planta oculta)
  const tiemposCambiados = enAmbas ? [] : (Object.keys(ETIQUETAS) as (keyof Parametros)[]).filter((k) => JSON.stringify(prm[k] ?? null) !== JSON.stringify(prmGuardado[k] ?? null))

  async function guardarTiempos() {
    if (!editaTodo) return
    if (!motivoValido(motivoTiempos)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué se cambian los tiempos de la planta.", variant: "destructive" })
      return
    }
    if (aMin(prm.finJornada) <= aMin(prm.inicioJornada)) {
      toast({ title: "Revisá la jornada", description: "El fin tiene que ser después del inicio", variant: "destructive" })
      return
    }
    if (rep.trasladoCambiado && !rep.trasladoValido) {
      toast({ title: "Revisá el traslado", description: "Los minutos son obligatorios; km y litros, si se cargan, mayores a 0", variant: "destructive" })
      return
    }
    setGuardandoTiempos(true)
    const nombre = plants.find((p) => p.id === planta)?.name || null
    // Tiempos de la planta y traslado entre plantas (reparto) van con el mismo botón y motivo; se avisan juntos
    const errores: string[] = []
    let tiemposOk = false
    if (tiemposCambiados.length) {
      const { error } = await createClient().from("plants").update(columnasDePlanta(prm)).eq("id", planta)
      if (error) errores.push(`tiempos de ${nombre}: ${error.message}`)
      else tiemposOk = true
    }
    const tr = rep.trasladoCambiado ? await rep.guardarTrasladoForm() : { error: null, detalle: undefined }
    if (tr.error) errores.push(`traslado ${rep.nombreTraslado}: ${tr.error}`)
    setGuardandoTiempos(false)
    if (!tiemposOk && !tr.detalle) {
      toast({ title: tiemposCambiados.length && !rep.trasladoCambiado ? "No se pudieron guardar los tiempos" : "No se guardó nada", description: errores.join(" · "), variant: "destructive" })
      return
    }
    const detalle: Record<string, string> = {}
    if (tiemposOk) for (const k of tiemposCambiados) detalle[ETIQUETAS[k]] = k === "aMano" ? `${textoAMano(prmGuardado.aMano)} → ${textoAMano(prm.aMano)}` : `${prmGuardado[k]} → ${prm[k]}`
    if (tr.detalle) detalle[`Traslado ${rep.nombreTraslado}`] = tr.detalle
    detalle.Motivo = motivoTiempos.trim()
    if (!errores.length) setMotivoTiempos("")
    await logActivity({ action: "editar", entity: "planta", entityId: planta, reference: nombre, plantId: planta, details: detalle })
    if (errores.length) {
      toast({ title: "Se guardó solo una parte", description: `Guardado: ${[tiemposOk ? "tiempos de la planta" : null, tr.detalle ? "traslado" : null].filter(Boolean).join(" y ")}. No se guardó: ${errores.join(" · ")}`, variant: "destructive" })
    } else {
      toast({ title: tr.detalle && tiemposOk ? "Tiempos y traslado guardados" : tr.detalle ? "Traslado guardado" : "Tiempos guardados", description: `${nombre}: los ve cualquiera que abra la programación` })
    }
    if (tiemposOk) cargarTiempos()
  }

  const cargar = useCallback(async () => {
    if (!planta) return
    setCargando(true)
    const sb = createClient()
    const ini = startOfDay(dia), fin = addDays(ini, 1)
    const [{ data: ps }, { data: ms }] = await Promise.all([
      sb.from("scheduled_dispatches")
        .select("*, clients(name), construction_sites(id, name, travel_time_minutes, gps_lat, requires_pump), formulas(code)")
        .eq("plant_id", planta)
        .gte("scheduled_arrival_time", ini.toISOString())
        .lt("scheduled_arrival_time", fin.toISOString())
        .neq("status", "cancelled")
        .order("scheduled_arrival_time"),
      sb.from("mixers").select("id, license_plate, capacity_m3, active").eq("active", true).order("license_plate"),
    ])
    setPedidos((ps as any) || [])
    setMixers((ms as any) || [])
    setHoras({})
    if (ve) {
      const ids = ((ps as any) || []).map((p: PedidoDB) => p.id)
      const [vs, { data: ot }, tg] = await Promise.all([
        cargarViajes(sb, ids),
        sb.from("viajes").select("*, scheduled_dispatches(construction_sites(name))").neq("estado", "cancelado")
          .gte("hora_carga", new Date(ini.getTime() - 6 * 3600000).toISOString()).lt("hora_carga", fin.toISOString()),
        cargarTiemposGps(sb),
      ])
      setTiempos(tg)
      setViajesPorPedido(vs)
      setOtrosViajes(((ot as any[]) || []).filter((v) => !ids.includes(v.pedido_id)).map((v) => ({ ...v, m3: Number(v.m3), obra: v.scheduled_dispatches?.construction_sites?.name || "otra obra" })))
    }
    let guardados: string[] | null = null
    try { const g = localStorage.getItem(LS_CAMIONES(planta)); if (g) guardados = JSON.parse(g) } catch {}
    const ids = ((ms as any) || []).map((m: Mixer) => m.id)
    setDisponibles(guardados ? guardados.filter((id) => ids.includes(id)) : ids)
    setCargando(false)
  }, [planta, dia, ve])

  useEffect(() => { cargar() }, [cargar])

  function alternarCamion(id: string) {
    setDisponibles((d) => {
      const n = d.includes(id) ? d.filter((x) => x !== id) : [...d, id]
      try { localStorage.setItem(LS_CAMIONES(planta), JSON.stringify(n)) } catch {}
      return n
    })
  }

  const horaDe = (p: PedidoDB) => horas[p.id] ?? format(new Date(p.scheduled_arrival_time), "HH:mm")

  // Con el interruptor, el motor usa los tiempos reales del GPS: los de la planta (descarga, espera en planta) y
  // los de cada obra (ida, descarga). Los campos de "Tiempos y camiones" siguen siendo los guardados en la planta.
  const prmEf = useMemo(() => (ve ? parametrosConGps(prm, planta, tiempos) : prm), [ve, prm, planta, tiempos])
  const pedidosEf = useMemo(
    () => (ve ? pedidos.map((p) => conTiemposGps(p as unknown as PedidoParaViajes, prmEf, tiempos) as unknown as PedidoDB) : pedidos),
    [ve, pedidos, prmEf, tiempos],
  )
  const gpsPlanta = ve && tiempos ? tiempos.plantas[planta] || null : null
  // Descarga real de la planta para un camión de 8 m³ (viajes con m³ parecidos o, si no hay, todos)
  const descDirecta = gpsPlanta?.directo ? descargaParaM3(gpsPlanta.directo, 8) : null
  const descBomba = gpsPlanta?.bomba ? descargaParaM3(gpsPlanta.bomba, 8) : null
  // Tiempos reales de la planta: lo del GPS (sin lo corregido a mano) y lo que se usa, con su fuente
  const prmGpsSolo = useMemo(() => parametrosConGps({ ...prm, aMano: {} }, planta, tiempos), [prm, planta, tiempos])
  const filasReales = ([
    ["esperaPlantaMin", "Espera en planta (después de volver, antes de cargar)", gpsPlanta?.enPlanta ?? null, 0, 0],
    ["descargaDirectaMin", "Descarga directa (8 m³)", descDirecta, prm.descargaDirectaMin, 1],
    ["descargaBombaMin", "Descarga con bomba (8 m³)", descBomba, prm.descargaBombaMin, 1],
  ] as const).map(([k, l, medidaGps, base, minimo]) => {
    const aMano = prm.aMano?.[k]
    const viajesGps = medidaGps ? medidaGps.viajes : null
    const gps = viajesGps != null ? Number(prmGpsSolo[k]) || 0 : null
    return {
      k, l, minimo, aMano, gps, viajesGps,
      usa: aMano ?? gps ?? base,
      fuente: aMano != null ? "cargado a mano" : gps != null ? `real GPS · ${textoViajesGps(medidaGps)}` : k === "esperaPlantaMin" ? "sin datos del GPS" : "de la planta (sin datos del GPS)",
    }
  })
  const fijarAMano = (k: keyof TiemposAMano, v: number | null) => {
    const m = { ...(prm.aMano || {}) }
    if (v == null) delete m[k]
    else m[k] = v
    setPrm({ ...prm, aMano: m })
  }

  // Solo lo que falta despachar entra al plan
  const plan = useMemo(() => {
    const entradas: PedidoPlan[] = pedidosEf
      .filter((p) => simular || p.status !== "completed")
      .map((p) => ({
        id: p.id,
        cliente: p.clients?.name || "",
        obra: p.construction_sites?.name || "",
        m3: simular ? Number(p.quantity_m3) : Math.max(0, Number(p.quantity_m3) - Number(p.dispatched_m3 || 0)),
        llegada: aMin(horaDe(p)),
        viajeMin: ve ? viajeMinDe(p as unknown as PedidoParaViajes) : p.construction_sites?.travel_time_minutes || 30,
        conBomba: (p.metodo_descarga || (p.construction_sites?.requires_pump ? "bomba" : "directo")) === "bomba",
        // Fase 2b (con el interruptor): descarga, m³ por camión y espaciado del pedido
        ...(ve ? { descargaMin: descargaPropiaDe(p as unknown as PedidoParaViajes), m3PorViaje: m3PorViajeDe(p as unknown as PedidoParaViajes), espaciadoMin: Number(p.espaciado_min) > 0 ? Number(p.espaciado_min) : null } : {}),
      }))
      .filter((p) => p.m3 > 0.01)
    const cams = mixers.filter((m) => disp.includes(m.id)).map((m) => ({ id: m.id, patente: m.license_plate, capacidad: Number(m.capacity_m3) || 8 }))
    if (!entradas.length || !cams.length) return null
    // Con el interruptor, los camiones que están en viajes de la otra planta no se usan a esa hora
    const base = startOfDay(dia).getTime()
    const ocupados: Ocupado[] = ve
      ? otrosViajes.filter((v) => v.mixer_id).map((v) => ({ camionId: v.mixer_id!, desde: (new Date(v.hora_carga).getTime() - base) / 60000, hasta: (new Date(v.hora_vuelta).getTime() - base) / 60000 }))
      : []
    return planificar(entradas, cams, prmEf, ocupados)
  }, [pedidosEf, mixers, disp, prmEf, horas, simular, ve, otrosViajes, dia]) // eslint-disable-line react-hooks/exhaustive-deps

  const colorDe = (pedidoId: string) => COLORES[Math.max(0, pedidos.findIndex((p) => p.id === pedidoId)) % COLORES.length]

  async function guardarHora(p: PedidoDB) {
    const h = horas[p.id]
    if (!h || !ajustaPedido(p)) return
    setGuardando(p.id)
    const { error } = await guardarHoraPedido(createClient(), p, format(dia, "yyyy-MM-dd"), h)
    setGuardando(null)
    if (error) { toast({ title: "No se pudo guardar la hora", variant: "destructive" }); return }
    // Fase 2: los viajes pendientes se corren con la hora (sin el interruptor, solo si el pedido ya tenía)
    const rv = await regenerarViajesPedido(createClient(), p.id, currentUserName(), { soloSiTiene: !ve, motivo: "hora de llegada" })
    if (rv.error) toast({ title: "La hora se guardó, pero los viajes no", description: rv.error, variant: "destructive" })
    else if (ve && rv.generados != null) toast({ title: "Se recalcularon los viajes de este pedido", description: rv.reemplazoManual ? "Se reemplazaron horarios o camiones ajustados a mano. Quedó en Actividad." : undefined })
    toast({ title: "Hora actualizada", description: `${p.construction_sites?.name}: llegada ${h}` })
    cargar()
  }

  async function guardarMetodo(p: PedidoDB, metodo: "bomba" | "directo") {
    if (!ajustaPedido(p)) return
    const cambio = p.metodo_descarga !== metodo
    // Directo: no queda nada de bomba (solo si la base ya tiene esas columnas)
    const { error, cambios } = await guardarMetodoPedido(createClient(), p, metodo)
    if (error) { toast({ title: "No se pudo guardar el método", description: error, variant: "destructive" }); return }
    setPedidos((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...cambios } as PedidoDB : x)))
    // Fase 2: cambia la descarga, cambia el espaciado de los viajes pendientes (si el pedido ya tenía)
    if (!cambio) return
    const rv = await regenerarViajesPedido(createClient(), p.id, currentUserName(), { soloSiTiene: true, motivo: "método de descarga" })
    if (rv.error) toast({ title: "Los viajes no se actualizaron", description: rv.error, variant: "destructive" })
    else if (rv.generados != null && ve) {
      toast({ title: "Se recalcularon los viajes de este pedido", description: rv.reemplazoManual ? "Se reemplazaron horarios o camiones ajustados a mano. Quedó en Actividad." : undefined })
      setViajesPorPedido(await cargarViajes(createClient(), pedidos.map((x) => x.id)))
    }
  }

  // ---------------- Fase 2 ----------------
  const camionesDisponibles = mixers.filter((m) => disp.includes(m.id)).map((m) => ({ id: m.id, patente: m.license_plate, capacidad: Number(m.capacity_m3) || 8 }))

  async function confirmarPedido(p: PedidoDB, confirmar: boolean) {
    if (!ajustaPedido(p)) return
    setConfirmando(p.id)
    const { ok, errores } = await confirmarPedidos(createClient(), [p], currentUserName(), confirmar)
    setConfirmando(null)
    if (errores.length) { toast({ title: "No se pudo confirmar", description: errores.join(" · "), variant: "destructive" }); return }
    setPedidos((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...ok[0].cambios } as PedidoDB : x)))
  }


  const cambiados = Object.keys(horas).filter((id) => {
    const p = pedidos.find((x) => x.id === id)
    return p && horas[id] !== format(new Date(p.scheduled_arrival_time), "HH:mm")
  })

  // Grilla horaria: desde la primera carga (o 06:00) hasta la última vuelta (o 18:00)
  const t0 = plan ? Math.min(aMin("06:00"), Math.floor(Math.min(...plan.viajes.map((v) => v.inicioCarga)) / 60) * 60) : aMin("06:00")
  const t1 = plan ? Math.max(aMin("18:00"), Math.ceil(Math.max(...plan.viajes.map((v) => v.vuelta)) / 60) * 60) : aMin("18:00")
  const pos = (m: number) => `${((m - t0) / (t1 - t0)) * 100}%`
  const anc = (a: number, b: number) => `${Math.max(0.3, ((b - a) / (t1 - t0)) * 100)}%`

  const ultimaVuelta = plan?.viajes.length ? Math.max(...plan.viajes.map((v) => v.vuelta)) : null
  // Fase 2b: plan por pedido con los camiones que hay (para "con N camiones termina…") y choques de camión
  const planVe = useMemo(() => (ve ? planDelDia(pedidosEf as unknown as PedidoParaViajes[], viajesPorPedido, camionesDisponibles, prmEf, otrosViajes) : null),
    [ve, pedidosEf, viajesPorPedido, disp, mixers, prmEf, otrosViajes]) // eslint-disable-line react-hooks/exhaustive-deps
  const todosDelDia = useMemo(() => [...Object.values(viajesPorPedido).flat().filter((v) => v.estado !== "cancelado"), ...otrosViajes], [viajesPorPedido, otrosViajes])
  const choques = useMemo(() => (ve ? choquesDeCamion(todosDelDia) : new Map()), [ve, todosDelDia])
  const obraDeViaje = (v: ViajeRow) => (v as any).obra || pedidos.find((x) => x.id === v.pedido_id)?.construction_sites?.name || "otra obra"
  const camionesUsados = plan ? plan.camiones.filter((c) => c.viajes > 0).length : 0
  const usoProm = plan ? Math.round(plan.camiones.filter((c) => c.viajes > 0).reduce((s, c) => s + c.utilizacion, 0) / Math.max(1, plan.camiones.filter((c) => c.viajes > 0).length)) : 0
  const tituloDia = (() => { const t = format(dia, "EEEE d 'de' MMMM", { locale: es }); return t.charAt(0).toUpperCase() + t.slice(1) })()

  return (
    <div className="space-y-4">
      {/* Práctica: cartel bien visible, escenario y salir */}
      {enPractica && (
        <div className="rounded-lg border-2 border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-50 px-4 py-3 space-y-2">
          <p className="text-base sm:text-lg font-bold flex items-start gap-2"><GraduationCap className="h-6 w-6 shrink-0" />{cartelPractica(practica!, repPractica.diaReal?.etiqueta)}</p>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex rounded-md border border-amber-500 overflow-hidden" role="group" aria-label="Escenario">
              {(["inventado", "real"] as const).map((e) => (
                <button key={e} type="button" aria-pressed={practica === e} disabled={e === "real" && !!errorReal} title={e === "real" && errorReal ? `No se puede abrir: ${errorReal}` : undefined}
                  onClick={() => { if (practica !== e) setPractica(e) }}
                  className={cn("px-3 py-1.5 text-sm border-l border-amber-500 first:border-l-0 disabled:opacity-50 disabled:cursor-not-allowed", practica === e ? "bg-amber-600 text-white dark:bg-amber-500 dark:text-amber-950" : "bg-white/60 hover:bg-white dark:bg-transparent dark:hover:bg-amber-900/60")}>
                  {e === "inventado" ? "Día inventado" : "Día real"}
                </button>
              ))}
            </div>
            <Button size="sm" variant="outline" className="ml-auto border-amber-500 bg-white/60 dark:bg-transparent" onClick={() => setPractica(null)}>Salir de la práctica</Button>
          </div>
          {errorReal && <p className="text-xs">El día real no se puede abrir: {errorReal}</p>}
        </div>
      )}
      {/* Controles */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Con el interruptor: un solo armado para las dos plantas; Canning, Hudson y Ambas son vistas (D2, D12) */}
        {ve && (
          <div className="inline-flex rounded-md border overflow-hidden" role="group" aria-label="Planta">
            {[...plants.map((p) => ({ id: p.id, name: p.name })), { id: "ambas", name: "Ambas" }].map((x) => (
              <button key={x.id} type="button" onClick={() => setPlanVista(x.id)} aria-pressed={planVista === x.id}
                className={cn("px-3 py-1.5 text-sm border-l first:border-l-0", planVista === x.id ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>{x.name}</button>
            ))}
          </div>
        )}
        {!ve && (
        <Select value={planta} onValueChange={setPlanta}>
          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent>{plants.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
        </Select>
        )}
        {enPractica ? (
          <span className="font-semibold min-w-[200px] text-center">Día de práctica</span>
        ) : (<>
        <Button variant="outline" size="icon" onClick={() => cambiarDia(addDays(dia, -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="font-semibold min-w-[200px] text-center">{tituloDia}</span>
        <Button variant="outline" size="icon" onClick={() => cambiarDia(addDays(dia, 1))}><ChevronRight className="h-4 w-4" /></Button>
        <Button variant="ghost" size="sm" onClick={() => cambiarDia(startOfDay(new Date()))}>Hoy</Button>
        <Button variant="ghost" size="sm" onClick={() => cambiarDia(addDays(startOfDay(new Date()), 1))}>Mañana</Button>
        </>)}
        {esPasado && !ve && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer ml-2">
            <input type="checkbox" checked={simular} onChange={(e) => setSimular(e.target.checked)} />
            Simular el día completo (incluye lo ya despachado)
          </label>
        )}
        {/* Práctica (D2): solo con el interruptor y las dos plantas */}
        {ve && plantasPr && !practica && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="ml-auto gap-1.5"><GraduationCap className="h-4 w-4" /> Practicar</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => entrarPractica("inventado")}>{ESCENARIOS_PRACTICA.inventado.nombre}</DropdownMenuItem>
              <DropdownMenuItem disabled={!!errorReal} title={errorReal ? `No se puede abrir: ${errorReal}` : undefined} onSelect={() => entrarPractica("real")}>{ESCENARIOS_PRACTICA.real.nombre}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!enPractica && <Button variant="outline" size="sm" className={cn("gap-1.5", !(ve && plantasPr) && "ml-auto")} onClick={() => setVerSupuestos(!verSupuestos)}><Settings2 className="h-4 w-4" /> Tiempos y camiones</Button>}
      </div>

      {verSupuestos && !enPractica && (
        <Card>
          <CardContent className="p-4 space-y-4">
            {usaReparto ? (
              <p className="text-sm text-muted-foreground">Los camiones que salen se eligen en el bloque del día (Camiones del día).</p>
            ) : (
            <div>
              <p className="text-sm font-medium mb-2">Camiones disponibles ese día</p>
              <div className="flex gap-2 flex-wrap">
                {mixers.map((m) => (
                  <button key={m.id} onClick={() => alternarCamion(m.id)} className={cn("rounded-md border px-3 py-1.5 text-sm", disponibles.includes(m.id) ? "border-primary bg-primary/5 font-medium" : "text-muted-foreground line-through")}>
                    {m.license_plate} <span className="text-xs text-muted-foreground">{Number(m.capacity_m3) || 8} m³</span>
                  </button>
                ))}
              </div>
            </div>
            )}
            <div>
              {enAmbas ? (
                <p className="text-sm text-muted-foreground mb-2">Elegí {plants.map((p) => p.name).join(" o ")} arriba para ver o cambiar sus tiempos.</p>
              ) : (
              <p className="text-sm font-medium mb-2">
                Tiempos de {plants.find((p) => p.id === planta)?.name} <span className="font-normal text-muted-foreground">{ve
                  ? "(se guardan en la planta; si hay datos del GPS, los viajes usan el real y estos quedan de respaldo)"
                  : "(valores de referencia hasta medirlos con el GPS; se guardan en la planta)"}</span>
              </p>
              )}
              {!enAmbas && (<>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {CAMPOS_TIEMPO.map(([k, l]) => (
                  <label key={k} className="text-xs space-y-1">
                    <span className="text-muted-foreground">{l}</span>
                    <div className="flex items-center gap-1">
                      {/* El lavado puede ser 0 (Bautista 08/10: "todavía no hacemos lavado") */}
                      <Input type="number" min={k === "lavadoMin" ? 0 : 1} value={prm[k]} onChange={(e) => {
                        const n = Number(e.target.value)
                        setPrm({ ...prm, [k]: k === "lavadoMin" ? Math.max(0, Number.isFinite(n) ? Math.round(n) : 0) : Math.max(1, n || 1) })
                      }} className="h-8 w-20" />
                      <span className="text-muted-foreground">min</span>
                    </div>
                    {/* Tiempos reales del GPS (con el interruptor): lo que usan los viajes */}
                    {ve && (k === "descargaDirectaMin" || k === "descargaBombaMin") && (() => {
                      const f = filasReales.find((x) => x.k === k)!
                      return f.aMano != null || f.gps != null ? <span className="block text-violet-700">En los viajes: {f.usa} min · {f.fuente}</span> : null
                    })()}
                    {gpsPlanta && k === "cargaMin" && gpsPlanta.enPlanta && (
                      <span className="block text-violet-700">En planta real: {gpsPlanta.enPlanta.min} min ({textoViajesGps(gpsPlanta.enPlanta)})</span>
                    )}
                  </label>
                ))}
              </div>
              {/* Tiempos reales de la planta (con el interruptor): GPS o corregidos a mano por un gerencial */}
              {ve && (gpsPlanta?.enPlanta || gpsPlanta?.directo || gpsPlanta?.bomba || filasReales.some((f) => f.aMano != null)) && (
                <div className="mt-2 rounded-md border border-violet-200 bg-violet-50/40 px-3 py-2 text-xs space-y-1.5">
                  <p className="font-medium flex items-center gap-1.5">Tiempos reales de la planta (GPS, últimos 90 días) <NuevoBadge /></p>
                  {gpsPlanta?.enPlanta && (
                    <p>En planta, de que llega a que sale (sin el primer viaje del día): <strong>{gpsPlanta.enPlanta.min} min</strong>. En los viajes cuenta como carga {prm.cargaMin} (ocupa la boca, es el campo de arriba) + espera antes de volver a cargar (no ocupa la boca).</p>
                  )}
                  {descDirecta && <p>Directo: ≈ {prmGpsSolo.descargaDirectaMin} min por camión de 8 m³{prm.lavadoMin > 0 ? ` (sin lavado: se restan los ${prm.lavadoMin} min)` : ""} · {textoViajesGps(descDirecta)}{textoOtrosM3(descDirecta)}.</p>}
                  {descBomba && <p>Con bomba: ≈ {prmGpsSolo.descargaBombaMin} min por camión de 8 m³{prm.lavadoMin > 0 ? ` (sin lavado: se restan los ${prm.lavadoMin} min)` : ""} · {textoViajesGps(descBomba)}{textoOtrosM3(descBomba)}.</p>}
                  <div className="divide-y rounded border bg-background">
                    {filasReales.map((f) => (
                      <div key={f.k} className="flex items-center gap-2 flex-wrap px-2 py-1.5">
                        <span className="min-w-[220px]">{f.l}</span>
                        {f.aMano != null && editaTodo && prm.aMano !== undefined ? (
                          <Input type="number" min={f.minimo} value={f.aMano} onChange={(e) => fijarAMano(f.k, Math.max(f.minimo, Math.round(Number(e.target.value) || f.minimo)))} className="h-7 w-20" />
                        ) : (
                          <strong>{f.usa} min</strong>
                        )}
                        <span className="text-muted-foreground">{f.fuente}{f.aMano != null && f.gps != null ? ` (GPS: ${f.gps})` : ""}</span>
                        {editaTodo && prm.aMano !== undefined && (f.aMano != null
                          ? <Button size="sm" variant="link" className="h-auto px-0 text-xs ml-auto" onClick={() => fijarAMano(f.k, null)}>Volver a automático</Button>
                          : <Button size="sm" variant="link" className="h-auto px-0 text-xs ml-auto" onClick={() => fijarAMano(f.k, f.usa)}>Corregir a mano</Button>)}
                      </div>
                    ))}
                  </div>
                  <p className="text-muted-foreground">El GPS se recalcula solo cada mañana. Lo corregido a mano le gana al GPS hasta que se vuelve a automático (se guarda con "Guardar tiempos", con motivo). Las obras con viajes de 2 días o más usan sus propios tiempos; cada pedido se puede corregir a mano.</p>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                <label className="text-xs space-y-1">
                  <span className="text-muted-foreground block">Inicio de jornada</span>
                  <Input type="time" value={prm.inicioJornada} onChange={(e) => e.target.value && setPrm({ ...prm, inicioJornada: e.target.value })} className="h-8 w-36" />
                </label>
                <label className="text-xs space-y-1">
                  <span className="text-muted-foreground block">Fin de jornada</span>
                  <Input type="time" value={prm.finJornada} onChange={(e) => e.target.value && setPrm({ ...prm, finJornada: e.target.value })} className="h-8 w-36" />
                </label>
                <label className="text-xs space-y-1">
                  <span className="text-muted-foreground block">Tolerancia de puntualidad</span>
                  <div className="flex items-center gap-1">
                    <Input type="number" min={0} value={prm.toleranciaMin} onChange={(e) => setPrm({ ...prm, toleranciaMin: Math.max(0, Number(e.target.value) || 0) })} className="h-8 w-20" />
                    <span className="text-muted-foreground">min</span>
                  </div>
                </label>
                <label className="text-xs space-y-1">
                  <span className="text-muted-foreground block">Bocas de carga</span>
                  <div className="flex items-center gap-1">
                    <Input type="number" min={1} value={prm.bocasCarga} onChange={(e) => setPrm({ ...prm, bocasCarga: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} className="h-8 w-20" />
                    <span className="text-muted-foreground">a la vez</span>
                  </div>
                </label>
              </div>
              </>)}
              {ve && rep.trasladoFila.disponible && (
                <div className="mt-3 rounded-md border border-violet-200 bg-violet-50/40 px-3 py-2 text-xs space-y-1.5">
                  <p className="font-medium flex items-center gap-1.5">Traslado {rep.nombreTraslado} (mixer vacío) <NuevoBadge /></p>
                  <div className="flex items-center gap-3 flex-wrap">
                    {([["minutos", "min"], ["km", "km"], ["litros", "litros (opcional)"]] as const).map(([k, l]) => (
                      <label key={k} className="flex items-center gap-1">
                        <Input type="number" min={1} disabled={!editaTodo} value={rep.trasladoForm[k]} onChange={(e) => rep.setTrasladoForm({ ...rep.trasladoForm, [k]: e.target.value })} className="h-7 w-20" />
                        <span className="text-muted-foreground">{l}</span>
                      </label>
                    ))}
                    {rep.ruta && <span className="text-muted-foreground">Ruta del mapa: {rep.ruta.minutos} min · {rep.ruta.km.toLocaleString("es-AR")} km</span>}
                  </div>
                  {!rep.trasladoFila.fila && <p className="text-amber-700">Sin cargar: el reparto usa {rep.traslado.minutos} min ({rep.traslado.fuente === "ruta" ? "ruta del mapa" : "valor de referencia"}) y lo marca "a confirmar".</p>}
                </div>
              )}
              {editaTodo && (tiemposCambiados.length > 0 || rep.trasladoCambiado) && (
                <div className="mt-3 max-w-md">
                  <CampoMotivo value={motivoTiempos} onChange={setMotivoTiempos} id="motivo-tiempos" ejemplo="Ej: medimos la carga con el GPS y tarda menos" />
                </div>
              )}
              <div className="flex items-center gap-3 flex-wrap mt-3">
                {editaTodo && (
                  <Button size="sm" onClick={guardarTiempos} disabled={guardandoTiempos || (tiemposCambiados.length === 0 && !rep.trasladoCambiado) || !motivoValido(motivoTiempos)}>
                    {guardandoTiempos ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : enAmbas ? "Guardar traslado" : `Guardar tiempos de ${plants.find((p) => p.id === planta)?.name}`}
                  </Button>
                )}
                {tiemposCambiados.length > 0 && <span className="text-xs text-amber-700">{editaTodo ? "Cambios sin guardar: el plan ya los usa." : "Solo para mirar el plan: no se guardan."}</span>}
                {!enAmbas && <Button variant="link" size="sm" className="px-0 h-auto text-xs" onClick={() => setPrm({ ...PARAMETROS_BASE, ...(prm.aMano !== undefined ? { aMano: {} } : {}) })}>Volver a los valores de referencia</Button>}
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                {ultimaMod
                  ? `Última modificación: ${format(new Date(ultimaMod.created_at), "dd/MM/yyyy HH:mm")} · ${ultimaMod.user_name}`
                  : "Todavía no se modificaron: son los valores de referencia."}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Camiones por planta (con el interruptor): las dos plantas, aunque la vista esté en una */}
      {ve && !enPractica && <RepartoCamiones rep={rep} dia={dia} vista={enAmbas ? null : planVista} onArmarViajes={(p) => setGerenciar(p as unknown as PedidoGerenciador)} onGuardado={() => cargar()} />}

      {/* Práctica: el mismo bloque con el día de ejemplo, sin Armar viajes ni avisos de guardado (nada se escribe) */}
      {enPractica && practica === "real" && repPractica.diaReal && <PracticaLoQuePaso dia={repPractica.diaReal} vista={repPractica.vista} />}
      {enPractica && (repPractica.errorPractica ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No se pudo abrir la práctica: {repPractica.errorPractica}</CardContent></Card>
      ) : (
        <RepartoCamiones key={"practica-" + practica} rep={repPractica} dia={diaPractica} vista={enAmbas ? null : planVista} />
      ))}

      {/* Sin el interruptor, la vista de siempre (con el interruptor, todo está en el bloque de arriba) */}
      {!ve && (cargando ? (
        <div className="py-16 text-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />Cargando pedidos...</div>
      ) : pedidos.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-muted-foreground">No hay pedidos programados para este día en {plants.find((p) => p.id === planta)?.name}. Cargalos en la vista Semana.</CardContent></Card>
      ) : (
        <>
          {/* Resumen del día */}
          {plan && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                ["Pedidos", `${pedidos.length} · ${pedidos.reduce((s, p) => s + Number(p.quantity_m3), 0).toLocaleString("es-AR")} m³`],
                ["Viajes", String(plan.viajes.length)],
                ["Primera carga", plan.primeraCarga != null ? aHora(plan.primeraCarga) : "—"],
                ["Última vuelta a planta", ultimaVuelta != null ? aHora(ultimaVuelta) : "—"],
                ve ? ["Camiones usados", `${camionesUsados} de ${plan.camiones.length} · uso ${usoProm}%`] : ["Uso de mixers", `${usoProm}%`],
              ].map(([l, v]) => (
                <div key={l} className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{l}</p><p className="text-lg font-semibold">{v}</p></div>
              ))}
            </div>
          )}

          {/* Pedidos: hora editable y diagnóstico */}
          <Card>
            <CardContent className="p-0">
              <div className="px-4 py-3 border-b flex items-center justify-between gap-3 flex-wrap">
                <p className="text-sm font-medium">Pedidos del día · ajustá la hora de llegada a obra y el día se reordena solo</p>
                {cambiados.length > 0 && <p className="text-xs text-amber-700">Tenés {cambiados.length} hora{cambiados.length > 1 ? "s" : ""} cambiada{cambiados.length > 1 ? "s" : ""} sin guardar: el plan ya las usa.</p>}
              </div>
              <div className="divide-y">
                {pedidos.map((p) => {
                  const r = plan?.pedidos.find((x) => x.pedidoId === p.id)
                  // Con el interruptor: el pedido con los tiempos reales y de dónde sale cada número
                  const pv = (pedidosEf.find((x) => x.id === p.id) || p) as unknown as PedidoParaViajes
                  const td = ve ? tiemposDelPedido(p as unknown as PedidoParaViajes, prm, tiempos) : null
                  const cambiada = cambiados.includes(p.id)
                  const completo = p.status === "completed"
                  const ajusta = ajustaPedido(p)
                  return (
                    <div key={p.id} className={cn("px-4 py-3 grid gap-3 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center", completo && !simular && "opacity-60")}>
                      <div className="flex items-center gap-2">
                        <span className="h-3 w-3 rounded-sm shrink-0" style={{ background: colorDe(p.id) }} />
                        <Input type="time" value={horaDe(p)} disabled={completo || !ajusta} title={!ajusta ? `Pedido de ${p.created_by || "otra persona"}: solo lo ajusta quien lo cargó o un gerencial` : undefined} onChange={(e) => setHoras({ ...horas, [p.id]: e.target.value })} className={cn("h-9 w-[140px] font-medium", cambiada && "border-amber-400 bg-amber-50")} />
                        {cambiada && ajusta && (
                          <Button size="sm" className="h-8" onClick={() => guardarHora(p)} disabled={guardando === p.id}>{guardando === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Guardar"}</Button>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">
                          {p.clients?.name} · {p.construction_sites?.name}
                          {p.suspendido_at && !completo && <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">⏸ Suspendido · {textoMotivo(p.suspendido_motivo_tipo)}</span>}
                        </p>
                        <p className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                          <span>{Number(p.quantity_m3)} m³{p.dispatched_m3 ? ` (${Number(p.dispatched_m3)} ya enviados)` : ""}</span>
                          <span>· {p.formulas?.code}</span>
                          {td ? <span>· viaje {td.viaje.min} min ({textoFuente(td.viaje)})</span> : <span>· viaje {p.construction_sites?.travel_time_minutes || 30} min</span>}
                          {p.construction_sites?.gps_lat == null && <span className="text-amber-700 flex items-center gap-0.5"><MapPin className="h-3 w-3" />obra sin ubicar</span>}
                          <span className="inline-flex rounded border overflow-hidden">
                            {(["bomba", "directo"] as const).map((m) => (
                              <button key={m} disabled={completo || !ajusta} onClick={() => guardarMetodo(p, m)} className={cn("px-1.5 py-0.5 text-[11px]", p.metodo_descarga === m ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>{m === "bomba" ? "Bomba" : "Directo"}</button>
                            ))}
                          </span>
                          {!p.metodo_descarga && <span className="text-amber-700">sin método (se asume {p.construction_sites?.requires_pump ? "bomba" : "directo"})</span>}
                          {p.metodo_descarga === "bomba" && "bomba_la_pone" in p && <span className="text-sky-700">· {textoBomba(p, empresasBombeo, "Bomba")}</span>}
                          {p.finalidad && <span>· {p.finalidad}</span>}
                        </p>
                        {"bomba_la_pone" in p && bombaSinEmpresa(p) && !completo && (
                          <p className="text-xs text-amber-700 flex items-center gap-1 mt-0.5"><AlertTriangle className="h-3 w-3" />Pedido con bomba sin empresa asignada: confirmala el día anterior (vista Semana › editar pedido)</p>
                        )}
                        {/* Fase 2: viajes y confirmación del día anterior (solo con el interruptor) */}
                        {ve && !completo && (
                          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setGerenciar(p as unknown as PedidoGerenciador)}>
                              <Truck className="h-3.5 w-3.5" />{viajesPorPedido[p.id]?.length ? `Viajes (${totalViajes(viajesPorPedido[p.id])})` : "Armar viajes"}
                            </Button>
                            {p.confirmado_at ? (
                              <Button size="sm" variant="ghost" className="h-7 text-xs text-emerald-700" disabled={confirmando === p.id || !ajusta} title={ajusta ? "Tocá para quitar la confirmación" : undefined} onClick={() => confirmarPedido(p, false)}>
                                👍 Confirmado · {p.confirmado_por || "-"} · {format(new Date(p.confirmado_at), "dd/MM HH:mm")}
                              </Button>
                            ) : ajusta ? (
                              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={confirmando === p.id} onClick={() => confirmarPedido(p, true)}>👍 Confirmar</Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">Sin confirmar</span>
                            )}
                          </div>
                        )}
                        {/* Fase 2b: cuántos camiones hacen falta y qué pasa con los que hay */}
                        {ve && !completo && r && (() => {
                          const flota = explicarFlota(pv, prmEf, r.viajes)
                          const menos = planVe?.filas[p.id] ? textoConMenosCamiones(planVe.filas[p.id], generarViajes(pv, prmEf, viajesPorPedido[p.id] || []), new Set(planVe.filas[p.id].map((v) => v.mixer_id)).size) : null
                          const descObra = td ? textoDescargaObra(td) : null
                          const sugM3 = td ? m3ParaSugerir(td, p.m3_por_viaje) : null
                          return (
                            <div className="mt-1 text-[11px] text-muted-foreground space-y-0.5">
                              <p>{flota.texto}</p>
                              {td && <p>Tiempos: {textoTiempos(td)}</p>}
                              {descObra && <p>{descObra}</p>}
                              {sugM3 && <p className="text-violet-700">Esta obra suele llevar {sugM3.m3.toLocaleString("es-AR")} m³ por camión ({sugM3.viajes} viajes, de {sugM3.desde.toLocaleString("es-AR")} a {sugM3.hasta.toLocaleString("es-AR")}); este pedido tiene {m3PorViajeDe(pv).toLocaleString("es-AR")}. Se cambia en el pedido (m³ por camión).</p>}
                              {menos && <p className="text-amber-700">{menos}</p>}
                            </div>
                          )
                        })()}
                        {/* Fase 2b (D): camión asignado que en ese momento está en otro viaje */}
                        {ve && (viajesPorPedido[p.id] || []).filter((v) => v.estado === "planificado" && choques.has(claveViaje(v))).map((v) => {
                          const ch = choques.get(claveViaje(v))!
                          const libres = camionesLibresPara(v, todosDelDia, mixers.filter((m) => disp.includes(m.id))).slice(0, 4)
                          const pat = (id: string | null | undefined) => mixers.find((m) => m.id === id)?.license_plate || "—"
                          return (
                            <p key={v.n} className="mt-1 text-xs text-red-700 flex items-center gap-1 flex-wrap">
                              <AlertTriangle className="h-3 w-3" />Viaje {v.n}: {textoChoque(ch, pat(v.mixer_id), obraDeViaje(ch.otro))}
                              {libres.length ? <span className="text-muted-foreground"> · libres: {libres.map((m) => m.license_plate).join(", ")} (cambialo en Viajes u Ordená el día)</span> : <span className="text-muted-foreground"> · no hay camiones libres a esa hora</span>}
                            </p>
                          )
                        })}
                      </div>
                      <div className="text-xs md:text-right">
                        {completo && !simular ? (
                          <Badge variant="outline" className="text-emerald-700 border-emerald-300">Completado</Badge>
                        ) : r ? (
                          <>
                            <p>{r.viajes} viaje{r.viajes === 1 ? "" : "s"} · carga desde <strong>{aHora(r.primeraLlegada - (ve ? viajeMinDe(pv) : p.construction_sites?.travel_time_minutes || 30) - prm.cargaMin)}</strong> · termina <strong>{aHora(r.finVaciado)}</strong></p>
                            {r.demoraInicio > prm.toleranciaMin ? (
                              <p className="text-red-600 flex items-center gap-1 md:justify-end"><AlertTriangle className="h-3 w-3" />El primer camión llega {aHora(r.primeraLlegada)}, {r.demoraInicio} min tarde</p>
                            ) : r.huecosMin > 0 ? (
                              <p className="text-amber-700 flex items-center gap-1 md:justify-end"><AlertTriangle className="h-3 w-3" />Para no cortar hacen falta {r.camionesIdeal} {r.camionesIdeal === 1 ? "camión" : "camiones"} (hay {Math.min(disp.length, r.viajes)}): {r.huecosMin} min de espera en total</p>
                            ) : (
                              <p className="text-emerald-700 flex items-center gap-1 md:justify-end"><CheckCircle2 className="h-3 w-3" />Sin cortes · {r.camionesUsados} {r.camionesUsados > 1 ? "camiones" : "camión"}{r.viajes > 1 ? `, uno cada ${r.ritmoIdealMin} min` : ""}</p>
                            )}
                          </>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          {/* Grilla por camión */}
          {plan && (
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                  <p className="text-sm font-medium flex items-center gap-1.5"><Truck className="h-4 w-4" /> El día de cada camión</p>
                  <div className="flex gap-3 text-xs text-muted-foreground flex-wrap">
                    <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />Carga</span>
                    <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-sky-300" />Viaje</span>
                    <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />Lavado y vuelta</span>
                    <span>Descarga: color del pedido</span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <div className="min-w-[640px]">
                    <div className="grid grid-cols-[84px_minmax(0,1fr)_56px] gap-2 text-[11px] text-muted-foreground mb-1">
                      <span />
                      <div className="relative h-4">
                        {Array.from({ length: (t1 - t0) / 60 + 1 }, (_, i) => t0 + i * 60).filter((_, i) => i % 2 === 0).map((t) => (
                          <span key={t} className="absolute -translate-x-1/2" style={{ left: pos(t) }}>{aHora(t)}</span>
                        ))}
                      </div>
                      <span className="text-right">uso</span>
                    </div>
                    {plan.camiones.map((c) => (
                      <div key={c.id} className="grid grid-cols-[84px_minmax(0,1fr)_56px] gap-2 items-center h-8">
                        <span className="text-xs font-medium">{c.patente}</span>
                        <div className="relative h-6 rounded bg-muted/60">
                          {plan.viajes.filter((v) => v.camionId === c.id).map((v, i) => {
                            const p = pedidos.find((x) => x.id === v.pedidoId)
                            const tip = `${p?.construction_sites?.name} · viaje ${v.n} · ${v.m3} m³ — carga ${aHora(v.inicioCarga)}, sale ${aHora(v.salida)}, llega ${aHora(v.llegada)}, termina ${aHora(v.finDescarga)}, vuelve ${aHora(v.vuelta)}`
                            return (
                              <div key={i} title={tip}>
                                <div className="absolute top-1 h-4 rounded-sm bg-slate-500" style={{ left: pos(v.inicioCarga), width: anc(v.inicioCarga, v.salida) }} />
                                <div className="absolute top-1 h-4 bg-sky-300" style={{ left: pos(v.salida), width: anc(v.salida, v.llegada) }} />
                                <div className="absolute top-1 h-4" style={{ left: pos(v.llegada), width: anc(v.llegada, v.finDescarga), background: colorDe(v.pedidoId) }} />
                                <div className="absolute top-1 h-4 rounded-r-sm bg-slate-300" style={{ left: pos(v.finDescarga), width: anc(v.finDescarga, v.vuelta) }} />
                              </div>
                            )
                          })}
                        </div>
                        <span className={cn("text-xs text-right", c.utilizacion >= 85 ? "text-red-600 font-medium" : c.utilizacion < 40 && c.viajes > 0 ? "text-muted-foreground" : "")}>{c.viajes ? `${c.utilizacion}%` : "libre"}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground mt-3">
                  Pasá el mouse sobre un bloque para ver los horarios. {prm.bocasCarga > 1 ? `La planta carga hasta ${prm.bocasCarga} camiones a la vez` : "La planta carga un camión por vez"} ({plan.plantaOcupacion}% de la jornada ocupada cargando). El uso es el tiempo ocupado de cada camión sobre la jornada {prm.inicioJornada}–{prm.finJornada}.
                </p>
              </CardContent>
            </Card>
          )}

          {!plan && pedidos.some((p) => p.status !== "completed") && (
            <Card><CardContent className="py-8 text-center text-muted-foreground">Elegí al menos un camión disponible en "Tiempos y camiones".</CardContent></Card>
          )}
        </>
      ))}

      <GerenciadorViajes pedido={gerenciar} open={!!gerenciar} onOpenChange={(v) => !v && setGerenciar(null)} onGuardado={() => { cargar(); if (ve) rep.cargar() }} reparto={usaReparto ? rep.contexto : null} />
    </div>
  )
}
