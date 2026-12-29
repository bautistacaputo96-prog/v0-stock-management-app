"use client"

import { useState, useEffect } from "react"
import { createClient } from "@/lib/supabase/client"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { Search, Download, TrendingUp, Truck, CheckCircle, XCircle, BarChart3, Pencil, Trash2, MoreHorizontal, FlaskConical, Filter, Beaker, Printer, Sparkles } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Checkbox } from "@/components/ui/checkbox"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Check, ChevronsUpDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { format, parseISO, differenceInMinutes, subDays, startOfMonth, endOfMonth, addDays } from "date-fns"
import { logActivity, logCambio, logDeletion, notifyDeletion } from "@/lib/activity-log"
import { agregarMuestraDespacho } from "@/lib/muestra"
import { currentUserName, usePermisos } from "@/lib/current-user"
import { CampoMotivo, ConfirmarConMotivo, motivoValido } from "@/components/motivo"
import { es } from "date-fns/locale"
import { ChoferSelect } from "@/components/chofer-select"
import { cargarChoferes, type Chofer } from "@/lib/maestros"
import { rangoDiasAR } from "@/lib/despacho"
import { errorFibraKgM3, fibraKgM3, kgDeFibra, kgFibraDeMateriales, textoBolsitas, textoKg } from "@/lib/fibra"
import { MSJ_CONSUMO, nf as nfConsumo, sumarFiltrado, textoFiltrado, type DespachoFiltrado } from "@/lib/consumo/consumo"
import { MSJ_SUPER, columnasExcelSuper, estadoSuper, leerLitros, pasaFiltroSuper, sugeridoL, textoLitros, textoSugeridoCamion, validarLitros, type FiltroSuper } from "@/lib/super"
import { cargarDosisSuper } from "@/lib/super-cliente"
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line, Legend } from "recharts"

type Plant = { id: string; name: string }
type ScheduledDispatch = {
  id: string; quantity_m3: number; scheduled_arrival_time: string; scheduled_departure_time: string;
  actual_departure_time: string | null; actual_arrival_time: string | null; status: string;
  observations: string | null; is_urgent: boolean; source: "scheduled" | "manual";
  clients?: { name: string }; construction_sites?: { name: string; travel_time_minutes: number };
  formulas?: { name: string; code: string }; mixers?: { license_plate: string; alquilado?: boolean | null; empresa?: string | null };
  created_by?: string | null; remito?: string | null; extra_water_liters?: number | null;
  client_id?: string; construction_site_id?: string; formula_id?: string; mixer_id?: string;
  dispatch_id?: string | null; plant_id?: string | null;
  /** Litros de superfluidificante agregados en obra (registrados al volver el camión) */
  superplasticizer_liters?: number | null;
  /** Kg totales de fibra cargados en el camión (dosificada por m³) */
  fiber_kg?: number | null;
  /** Fase 1: chofer del despacho y finalidad del pedido de origen */
  chofer_id?: string | null;
  finalidad?: string | null;
  /** Fase 3: tipo de remito (R con factura / X sin factura; null = sin tipo) y hora real de carga */
  remito_tipo?: "R" | "X" | null;
  created_at?: string | null;
  is_test_dispatch?: boolean | null;
  scheduled_dispatch_id?: string | null;
  /** Kg de agua y de cemento de la fórmula descontados en el despacho (dispatch_materials, por tipo) */
  agua_kg?: number | null;
  cemento_kg?: number | null;
  /** Materiales del despacho (para la línea "Lo filtrado": super real y teórico, sin replanteo) */
  materiales?: DespachoFiltrado["materiales"];
  /** Fibra sin las filas de replanteo (para la línea "Lo filtrado", igual que el informe) */
  fiber_kg_sin_replanteo?: number | null;
  /**
   * Super (spec 2026-12-28-super-programacion): el pedido va con super (scheduled_dispatches.con_super) y "No se le
   * agregó" (dispatches.sin_super). undefined = la base todavía no tiene las columnas.
   */
  con_super?: boolean;
  sin_super?: boolean;
}

/** Relación agua/cemento del camión: agua de la fórmula + agua extra en planta, sobre el cemento. */
function relacionAC(d: { agua_kg?: number | null; cemento_kg?: number | null; extra_water_liters?: number | null }) {
  const agua = Number(d.agua_kg || 0)
  const cem = Number(d.cemento_kg || 0)
  if (!(agua > 0) || !(cem > 0)) return null
  const extra = Number(d.extra_water_liters || 0)
  return { formula: agua / cem, real: (agua + (extra > 0 ? extra : 0)) / cem }
}
const nf2 = (n: number) => n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const STATUS_LABELS: Record<string, string> = {
  scheduled: "Programado",
  confirmed: "Confirmado",
  loading: "Cargando",
  in_transit: "En Transito",
  delivered: "Entregado",
  cancelled: "Cancelado",
}

const ALL_PLANTS = "all"

/** Material que representa el superfluidificante agregado en obra */
export const SUPERPLASTICIZER_NAME = "Superfluidificante (obra)"
export const isSuperplasticizer = (name?: string | null) =>
  (name || "").toLowerCase().includes("superfluidificante")

export function DispatchHistory({ plants }: { plants: Plant[] }) {
  const [selectedPlant, setSelectedPlant] = useState(plants[0]?.id || "")
  const [dispatches, setDispatches] = useState<ScheduledDispatch[]>([])
  const [loading, setLoading] = useState(true)
  const [dateFrom, setDateFrom] = useState(format(subDays(new Date(), 30), "yyyy-MM-dd"))
  const [dateTo, setDateTo] = useState(format(new Date(), "yyyy-MM-dd"))
  const [searchTerm, setSearchTerm] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  // Fase 3: filtro por tipo de remito (all · R · X · sin)
  const [tipoFilter, setTipoFilter] = useState("all")
  const [columnFilters, setColumnFilters] = useState<{
    remito: string[]
    cliente: string[]
    obra: string[]
    formula: string[]
    camion: string[]
    chofer: string[]
    responsable: string[]
  }>({
    remito: [],
    cliente: [],
    obra: [],
    formula: [],
    camion: [],
    chofer: [],
    responsable: [],
  })
  const [editingDispatch, setEditingDispatch] = useState<ScheduledDispatch | null>(null)
  const [editForm, setEditForm] = useState({
    quantity_m3: "",
    remito: "",
    client_id: "",
    construction_site_id: "",
    formula_id: "",
    mixer_id: "",
    chofer_id: "",
    observations: "",
    extra_water_liters: "",
    dispatch_date: "",
    remito_tipo: "" as "" | "R" | "X", // fase 3
  })
  const [formulaSearch, setFormulaSearch] = useState("")
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [sites, setSites] = useState<{ id: string; name: string; client_id: string }[]>([])
  const [formulas, setFormulas] = useState<{ id: string; name: string; code: string }[]>([])
  const [mixers, setMixers] = useState<{ id: string; license_plate: string }[]>([])
  const [deleteDispatch, setDeleteDispatch] = useState<ScheduledDispatch | null>(null)
  const [sampleDispatch, setSampleDispatch] = useState<ScheduledDispatch | null>(null)
  const [superDispatch, setSuperDispatch] = useState<ScheduledDispatch | null>(null)
  const [superLiters, setSuperLiters] = useState("")
  // Super (spec 2026-12-28-super-programacion): filtro, dosis sugerida de cada fórmula y si la base tiene las columnas
  const [superFilter, setSuperFilter] = useState<FiltroSuper>("todos")
  const [dosisSuper, setDosisSuper] = useState<Record<string, number | null>>({})
  const [columnasSuper, setColumnasSuper] = useState(false)
  // Fibra agregada a un despacho ya cargado (se dosifica en kg por m³)
  const [fiberDispatch, setFiberDispatch] = useState<ScheduledDispatch | null>(null)
  const [fiberPerM3, setFiberPerM3] = useState("")
  const [sampleNumber, setSampleNumber] = useState("")
  const [sampleSlump, setSampleSlump] = useState("")
  const [lastSampleNumber, setLastSampleNumber] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [choferes, setChoferes] = useState<Chofer[]>([])
  const { toast } = useToast()
  // Fase 0c-1: permisos y motivo de las ediciones
  const { puede } = usePermisos()
  const [motivo, setMotivo] = useState("")
  const nombreChofer = (id?: string | null) => (id ? choferes.find((c) => c.id === id)?.nombre || "-" : "-")

  useEffect(() => {
    if (selectedPlant) loadData()
  }, [selectedPlant, dateFrom, dateTo])

  // Get unique values for column filters
  const getUniqueValues = (column: keyof typeof columnFilters): string[] => {
    const values = new Set<string>()
    dispatches.forEach((d) => {
      let value: string | undefined
      switch (column) {
        case "remito": value = d.remito || "-"; break
        case "cliente": value = d.clients?.name || "-"; break
        case "obra": value = d.construction_sites?.name || "-"; break
        case "formula": value = d.formulas?.code || "-"; break
        case "camion": value = d.mixers?.license_plate || "-"; break
        case "chofer": value = nombreChofer(d.chofer_id); break
        case "responsable": value = d.created_by || "-"; break
      }
      if (value) values.add(value)
    })
    return Array.from(values).sort()
  }

  // Column filter component
  const ColumnFilter = ({ column, label }: { column: keyof typeof columnFilters; label: string }) => {
    const uniqueValues = getUniqueValues(column)
    const selectedValues = columnFilters[column]
    const [searchValue, setSearchValue] = useState("")

    const toggleValue = (value: string) => {
      if (selectedValues.includes(value)) {
        setColumnFilters({
          ...columnFilters,
          [column]: selectedValues.filter((v) => v !== value),
        })
      } else {
        setColumnFilters({
          ...columnFilters,
          [column]: [...selectedValues, value],
        })
      }
    }

    const clearFilter = () => {
      setColumnFilters({ ...columnFilters, [column]: [] })
      setSearchValue("")
    }

    const filteredUniqueValues = uniqueValues.filter((v) =>
      v.toLowerCase().includes(searchValue.toLowerCase())
    )

    return (
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className={`h-6 px-1 ${selectedValues.length > 0 ? "text-primary" : ""}`}>
            <Filter className="h-3 w-3" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-3" align="start">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-medium text-sm">Filtrar {label}</h4>
              {selectedValues.length > 0 && (
                <Button variant="ghost" size="sm" onClick={clearFilter} className="h-auto p-1 text-xs">
                  Limpiar
                </Button>
              )}
            </div>
            <Input
              placeholder="Buscar..."
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              className="h-7 text-xs"
            />
            <div className="max-h-[200px] overflow-y-auto space-y-1">
              {filteredUniqueValues.map((value) => (
                <div key={value} className="flex items-center space-x-2">
                  <Checkbox
                    id={`${column}-${value}`}
                    checked={selectedValues.includes(value)}
                    onCheckedChange={() => toggleValue(value)}
                  />
                  <Label htmlFor={`${column}-${value}`} className="text-xs font-normal cursor-pointer flex-1 truncate">
                    {value}
                  </Label>
                </div>
              ))}
              {filteredUniqueValues.length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-2">Sin resultados</p>
              )}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    )
  }

  async function loadData() {
    setLoading(true)
    const supabase = createClient()

    // Este historial muestra únicamente despachos realizados (tabla "dispatches").
    // Los pedidos programados que todavía no salieron se ven en Programación.
    const scheduledError = null

    // Load manual dispatches (también filtrados por planta: antes se traían
    // los de todas las plantas y el filtro parecía no funcionar)
    let manualQuery = supabase
      .from("dispatches")
      // "*" (y el pedido con "*") para que las columnas de la fase 1 (chofer_id, finalidad) vengan
      // cuando la migración está aplicada, sin romper la consulta si todavía no lo está.
      // dispatch_materials con "*": trae es_replanteo (está en producción y no en las migraciones), para sacarlo de la
      // línea "Lo filtrado" igual que el informe de consumo, sin romper la consulta si no existiera.
      .select("*, clients(name), construction_sites(name), formulas(name, code), mixers(license_plate, alquilado, empresa), dispatch_materials(*, materials(name, unit, tipo)), pedido:scheduled_dispatches!dispatches_scheduled_dispatch_id_fkey(*)")
      // Días de Argentina (sin el -03:00 la base los toma en UTC y los despachos de 21 a 24 h caían en el día siguiente)
      .gte("dispatch_date", rangoDiasAR(dateFrom, dateTo).desde)
      .lte("dispatch_date", rangoDiasAR(dateFrom, dateTo).hasta)
      .order("dispatch_date", { ascending: false })
      .limit(10000)
    if (selectedPlant !== ALL_PLANTS) manualQuery = manualQuery.eq("plant_id", selectedPlant)
    const [{ data: manualData, error: manualError }, chs] = await Promise.all([manualQuery, cargarChoferes(supabase)])
    setChoferes(chs)

    if (scheduledError || manualError) {
      toast({ title: "Error", description: "No se pudieron cargar los datos", variant: "destructive" })
    } else {
      // Transform manual dispatches to match scheduled format
      const transformedManual: ScheduledDispatch[] = (manualData || []).map((d: any) => ({
        id: d.id,
        quantity_m3: d.quantity_m3,
        plant_id: d.plant_id,
        superplasticizer_liters:
          (d.dispatch_materials || [])
            .filter((dm: any) => isSuperplasticizer(dm.materials?.name))
            .reduce((s: number, dm: any) => s + Number(dm.quantity || 0), 0) || null,
        // Fibra: por el tipo del material, como registrar_despacho y el remito de Zomatik (lib/fibra.ts)
        fiber_kg: kgFibraDeMateriales(d.dispatch_materials) || null,
        agua_kg: (d.dispatch_materials || []).filter((dm: any) => dm.materials?.tipo === "agua").reduce((s: number, dm: any) => s + Number(dm.quantity || 0), 0) || null,
        cemento_kg: (d.dispatch_materials || []).filter((dm: any) => dm.materials?.tipo === "cemento").reduce((s: number, dm: any) => s + Number(dm.quantity || 0), 0) || null,
        materiales: d.dispatch_materials || null,
        fiber_kg_sin_replanteo: kgFibraDeMateriales((d.dispatch_materials || []).filter((dm: any) => dm.es_replanteo !== true)) || null,
        con_super: d.pedido && "con_super" in d.pedido ? d.pedido.con_super === true : "sin_super" in d ? false : undefined,
        sin_super: "sin_super" in d ? d.sin_super === true : undefined,
        scheduled_arrival_time: d.dispatch_date,
        scheduled_departure_time: d.dispatch_date,
        actual_departure_time: d.dispatch_date,
        actual_arrival_time: d.dispatch_date,
        status: "delivered",
        observations: d.notes,
        is_urgent: false,
        source: "manual" as const,
        clients: d.clients,
        construction_sites: d.construction_sites ? { name: d.construction_sites.name, travel_time_minutes: 0 } : undefined,
        formulas: d.formulas,
        mixers: d.mixers,
        created_by: d.created_by,
        remito: d.remito,
        extra_water_liters: d.extra_water_liters,
        client_id: d.client_id,
        construction_site_id: d.construction_site_id,
        formula_id: d.formula_id,
        mixer_id: d.mixer_id,
        chofer_id: d.chofer_id ?? null,
        finalidad: d.pedido?.finalidad ?? null,
        remito_tipo: d.remito_tipo ?? null,
        created_at: d.created_at ?? null,
        is_test_dispatch: d.is_test_dispatch ?? null,
        scheduled_dispatch_id: d.scheduled_dispatch_id ?? null,
      }))

      const combined = [...transformedManual].sort((a, b) =>
        new Date(b.scheduled_arrival_time).getTime() - new Date(a.scheduled_arrival_time).getTime()
      )

      setDispatches(combined)
      // Super: ¿la base tiene las columnas? (sin la migración 202612281300 todo sigue como antes) y la dosis sugerida
      const hayCols = (manualData || []).some((d: any) => "sin_super" in d)
      setColumnasSuper(hayCols)
      setDosisSuper(hayCols ? await cargarDosisSuper(supabase, combined.map((d) => d.formula_id)) : {})
    }
    setLoading(false)
  }

  const filteredDispatches = dispatches.filter((d) => {
    const term = searchTerm.trim().toLowerCase()
    const matchesSearch =
      term === "" ||
      [
        d.remito,
        d.clients?.name,
        d.construction_sites?.name,
        d.formulas?.code,
        d.formulas?.name,
        d.mixers?.license_plate,
        d.mixers?.alquilado ? `alquilado ${d.mixers.empresa || ""}` : null,
        d.chofer_id ? nombreChofer(d.chofer_id) : null,
        d.finalidad,
        d.created_by,
        d.observations,
        STATUS_LABELS[d.status],
        d.quantity_m3?.toString(),
        d.scheduled_arrival_time ? format(parseISO(d.scheduled_arrival_time), "dd/MM/yyyy") : "",
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(term))
    const matchesStatus = statusFilter === "all" || d.status === statusFilter
    const matchesTipo = tipoFilter === "all" || (tipoFilter === "sin" ? !d.remito_tipo && !d.is_test_dispatch : d.remito_tipo === tipoFilter)
    const matchesSuper = !columnasSuper || pasaFiltroSuper(superFilter, { conSuper: d.con_super, litros: d.superplasticizer_liters, sinSuper: d.sin_super })
    
    // Column filters (arrays)
    const matchesRemito = columnFilters.remito.length === 0 || columnFilters.remito.includes(d.remito || "-")
    const matchesCliente = columnFilters.cliente.length === 0 || columnFilters.cliente.includes(d.clients?.name || "-")
    const matchesObra = columnFilters.obra.length === 0 || columnFilters.obra.includes(d.construction_sites?.name || "-")
    const matchesFormula = columnFilters.formula.length === 0 || columnFilters.formula.includes(d.formulas?.code || "-")
    const matchesCamion = columnFilters.camion.length === 0 || columnFilters.camion.includes(d.mixers?.license_plate || "-")
    const matchesResponsable = columnFilters.responsable.length === 0 || columnFilters.responsable.includes(d.created_by || "-")
    const matchesChofer = columnFilters.chofer.length === 0 || columnFilters.chofer.includes(nombreChofer(d.chofer_id))
    
    return matchesSearch && matchesStatus && matchesTipo && matchesSuper && matchesRemito && matchesCliente && matchesObra && matchesFormula && matchesCamion && matchesChofer && matchesResponsable
  })

  // Línea "Lo filtrado" (spec 2026-12-28-consumo-aditivos): sigue a los filtros; sin pruebas ni por árido
  const sumaFiltrada = sumarFiltrado(
    filteredDispatches.map((d) => ({ quantity_m3: d.quantity_m3, is_test_dispatch: d.is_test_dispatch, fecha: d.scheduled_arrival_time, fiber_kg: d.fiber_kg_sin_replanteo, materiales: d.materiales })),
  )
  // Supabase devuelve como mucho 1.000 filas por consulta: con 1.000 o más, la lista (y la línea) puede estar cortada
  const listaCortada = dispatches.length >= 1000

  /** Super del camión: estado, litros sugeridos (dosis de la fórmula × m³) y litros cargados */
  const superDe = (d: ScheduledDispatch) => {
    const dosis = d.formula_id ? dosisSuper[d.formula_id] ?? null : null
    const sugerido = sugeridoL(dosis, d.quantity_m3)
    return { estado: estadoSuper({ conSuper: d.con_super, litros: d.superplasticizer_liters, sinSuper: d.sin_super }), dosis, sugerido, litros: Number(d.superplasticizer_liters) || 0 }
  }

  // Calculate metrics
  const totalDispatches = dispatches.length
  const deliveredDispatches = dispatches.filter((d) => d.status === "delivered")
  const cancelledDispatches = dispatches.filter((d) => d.status === "cancelled")
  const totalM3 = deliveredDispatches.reduce((sum, d) => sum + d.quantity_m3, 0)

  // "A tiempo %" no se muestra: no hay horas reales de llegada (la de llegada es la del despacho,
  // así que siempre daba 100 %). Vuelve con datos reales en la Fase 4 (GPS).

  // Chart data - dispatches per day
  const chartData = dispatches.reduce((acc: any[], d) => {
    const date = format(parseISO(d.scheduled_arrival_time), "dd/MM")
    const existing = acc.find((item) => item.date === date)
    if (existing) {
      existing.total++
      if (d.status === "delivered") existing.delivered++
      if (d.status === "cancelled") existing.cancelled++
      existing.m3 += d.quantity_m3
    } else {
      acc.push({
        date,
        total: 1,
        delivered: d.status === "delivered" ? 1 : 0,
        cancelled: d.status === "cancelled" ? 1 : 0,
        m3: d.quantity_m3,
      })
    }
    return acc
  }, []).reverse()

  function openSuperDialog(dispatch: ScheduledDispatch) {
    setMotivo("")
    setSuperDispatch(dispatch)
    // Sin nada cargado: viene con el sugerido (si el pedido va con super y la fórmula tiene dosis), editable
    const sug = dispatch.con_super ? superDe(dispatch).sugerido : null
    setSuperLiters(dispatch.superplasticizer_liters ? String(dispatch.superplasticizer_liters) : sug ? String(sug) : "")
  }

  /**
   * Registra el superfluidificante agregado en obra cuando vuelve el camión.
   * Se guarda como material del despacho y descuenta stock por la diferencia
   * con lo que ya estuviera registrado (permite corregir un valor cargado antes).
   */
  function openFiberDialog(dispatch: ScheduledDispatch) {
    setMotivo("")
    setFiberDispatch(dispatch)
    const m3 = Number(dispatch.quantity_m3) || 0
    setFiberPerM3(dispatch.fiber_kg && m3 > 0 ? String(Math.round((dispatch.fiber_kg / m3) * 100) / 100) : "")
  }

  /** Guarda la fibra del despacho: kg/m³ × m³ del camión. Ajusta el stock por la diferencia. */
  async function handleSaveFiber() {
    if (!fiberDispatch || !puede("historial", "editar")) return
    if (!motivoValido(motivo)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué se corrige la fibra.", variant: "destructive" })
      return
    }
    const perM3 = fibraKgM3(fiberPerM3)
    // Tope (25/11): había 800 kg/m³ (6.400 kg por camión). Vacío o 0 = sacar la fibra
    const errFibra = errorFibraKgM3(fiberPerM3)
    if (errFibra) {
      toast({ title: "Dosificación inválida", description: errFibra, variant: "destructive" })
      return
    }
    const m3 = Number(fiberDispatch.quantity_m3) || 0
    const total = Math.round(perM3 * m3 * 1000) / 1000
    setSaving(true)
    const supabase = createClient()
    try {
      // En la base, en una transacción: fija la fibra del despacho y corrige el stock por la diferencia
      const { error } = await supabase.rpc("ajustar_material_despacho", {
        p_dispatch_id: fiberDispatch.id,
        p_material: "fibra",
        p_cantidad: total,
        p_usuario: currentUserName(),
        p_nota: `Fibra ${perM3} kg/m³ × ${m3} m³ cargada desde el historial — remito ${fiberDispatch.remito || "s/n"} · ${motivo.trim()}`,
        p_motivo: motivo.trim(), // fase 0c-1 (la base lo deja en Actividad)
      })
      if (error) throw new Error(error.message)

      toast({
        title: "Fibra registrada",
        description: total > 0 ? `${perM3} kg/m³ × ${m3} m³ = ${total} kg descontados del stock` : "Se quitó la fibra del despacho",
      })
      setFiberDispatch(null)
      loadData()
    } catch (err) {
      toast({ title: "Error", description: err instanceof Error ? err.message : "No se pudo registrar", variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveSuperplasticizer() {
    if (!superDispatch || !puede("historial", "editar")) return
    if (!motivoValido(motivo)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué se registra o corrige el super.", variant: "destructive" })
      return
    }
    // Topes (D5): más de 3 L/m³ frena; lo que se aparta del sugerido solo avisa (en el diálogo)
    const revision = validarLitros(superLiters, superDispatch.quantity_m3, superDispatch.con_super ? superDe(superDispatch).sugerido : null)
    if (revision.frena) {
      toast({ title: "Revisá los litros", description: revision.frena, variant: "destructive" })
      return
    }
    const liters = leerLitros(superLiters)
    setSaving(true)
    const supabase = createClient()
    try {
      // En la base, en una transacción: fija los litros del despacho y corrige el stock por la
      // diferencia (el stock puede quedar negativo a propósito: se corrige con recuento)
      const { error } = await supabase.rpc("ajustar_material_despacho", {
        p_dispatch_id: superDispatch.id,
        p_material: "superfluidificante",
        p_cantidad: liters,
        p_usuario: currentUserName(),
        p_nota: `Superfluidificante agregado en obra — remito ${superDispatch.remito || "s/n"} · ${motivo.trim()}`,
        p_motivo: motivo.trim(), // fase 0c-1 (la base lo deja en Actividad)
      })
      if (error) throw new Error(error.message)
      // Estaba marcado "No se le agregó" y ahora se cargaron litros: se saca la marca
      if (superDispatch.sin_super === true && liters > 0) {
        const { error: e2 } = await supabase.from("dispatches").update({ sin_super: false } as any).eq("id", superDispatch.id)
        if (e2) toast({ title: "Ojo", description: "Se guardaron los litros, pero quedó la marca «No se le agregó». Avisale a Bautista.", variant: "destructive" })
      }

      toast({
        title: "Registrado",
        description: liters > 0 ? `${textoLitros(liters)} L de super agregados en obra` : "Se quitó el registro del super",
      })
      setSuperDispatch(null)
      loadData()
    } catch (err) {
      toast({
        title: "Error",
        description: err instanceof Error ? err.message : "No se pudo registrar",
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  /**
   * "No se le agregó" (spec 2026-12-28-super-programacion 2.4): marca el camión con dispatches.sin_super y, si tenía
   * litros, los saca (devuelve el stock); si eso falla, la marca vuelve atrás. Actividad con el motivo. Así deja de
   * figurar "Falta cargar el super".
   */
  async function handleSinSuper() {
    if (!superDispatch || !puede("historial", "editar") || !columnasSuper) return
    if (!motivoValido(motivo)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué no se le agregó super.", variant: "destructive" })
      return
    }
    setSaving(true)
    const supabase = createClient()
    try {
      // Primero la marca y después se sacan los litros: si falla sacar los litros, se vuelve la marca atrás. Así nunca
      // queda un camión con los litros borrados y sin la marca (no se sabría si faltó cargar o no llevó)
      const eraSinSuper = superDispatch.sin_super === true
      const { error: e1 } = await supabase.from("dispatches").update({ sin_super: true } as any).eq("id", superDispatch.id)
      if (e1) throw new Error(e1.message)
      if ((Number(superDispatch.superplasticizer_liters) || 0) > 0) {
        const { error } = await supabase.rpc("ajustar_material_despacho", {
          p_dispatch_id: superDispatch.id,
          p_material: "superfluidificante",
          p_cantidad: 0,
          p_usuario: currentUserName(),
          p_nota: `Super: no se le agregó — remito ${superDispatch.remito || "s/n"} · ${motivo.trim()}`,
          p_motivo: motivo.trim(),
        })
        if (error) {
          if (!eraSinSuper) await supabase.from("dispatches").update({ sin_super: false } as any).eq("id", superDispatch.id)
          throw new Error(`No se pudieron sacar los litros; quedó como estaba (${error.message})`)
        }
      }
      logActivity({
        action: "editar",
        entity: "despacho",
        entityId: superDispatch.id,
        reference: superDispatch.remito || null,
        plantId: superDispatch.plant_id || null,
        details: { Super: "no se le agregó", Motivo: motivo.trim() },
      })
      toast({ title: "Listo", description: "Quedó «Sin super» en este camión." })
      setSuperDispatch(null)
      loadData()
    } catch (err) {
      toast({ title: "Error", description: err instanceof Error ? err.message : "No se pudo marcar", variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  // Exporta la tabla completa (con los filtros aplicados) a un archivo .xlsx
  async function exportToExcel() {
    const XLSX = await import("xlsx")
    const plantName = (id?: string | null) => plants.find((p) => p.id === id)?.name || "-"

    const rows = filteredDispatches.map((d) => ({
      Fecha: d.scheduled_arrival_time ? format(parseISO(d.scheduled_arrival_time), "dd/MM/yyyy HH:mm") : "-",
      Planta: plantName(d.plant_id),
      Remito: d.remito || "-",
      Tipo: d.remito_tipo || "",
      Cliente: d.clients?.name || "-",
      Obra: d.construction_sites?.name || "-",
      "Fórmula": d.formulas?.code || "-",
      m3: d.quantity_m3 ?? 0,
      "Camión": d.mixers?.license_plate || "-",
      "Camión alquilado": d.mixers?.alquilado ? "Sí" : "No",
      "Empresa del camión": d.mixers?.alquilado ? d.mixers.empresa || "-" : "",
      Estado: STATUS_LABELS[d.status] || d.status,
      Responsable: d.created_by || "-",
      "Agua extra (L)": d.extra_water_liters ?? "",
      "A/C": relacionAC(d) ? Number(relacionAC(d)!.real.toFixed(2)) : "",
      "A/C fórmula": relacionAC(d) ? Number(relacionAC(d)!.formula.toFixed(2)) : "",
      // Super (spec 2026-12-28-super-programacion): va con super, sugerido y cargado (vacío si falta; 0 si no se le agregó)
      ...columnasExcelSuper({ conSuper: d.con_super, litros: d.superplasticizer_liters, sinSuper: d.sin_super, sugerido: superDe(d).sugerido }),
      "Fibra (kg)": d.fiber_kg ?? "",
      Origen: d.source === "manual" ? "Despacho" : "Programado",
      Observaciones: d.observations || "",
      // Fase 1: se suman al final (no se mueven las columnas de siempre)
      Chofer: d.chofer_id ? nombreChofer(d.chofer_id) : "",
      Finalidad: d.finalidad || "",
    }))

    const ws = XLSX.utils.json_to_sheet(rows)
    ws["!cols"] = [
      { wch: 17 }, { wch: 12 }, { wch: 10 }, { wch: 6 }, { wch: 28 }, { wch: 26 }, { wch: 20 },
      { wch: 8 }, { wch: 12 }, { wch: 13 }, { wch: 20 }, { wch: 14 }, { wch: 20 },
      { wch: 12 }, { wch: 40 }, { wch: 20 }, { wch: 20 },
    ]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "Despachos")

    const plantTag = selectedPlant === ALL_PLANTS ? "todas" : plantName(selectedPlant).toLowerCase().replace(/\s+/g, "-")
    XLSX.writeFile(wb, `despachos_${plantTag}_${dateFrom}_${dateTo}.xlsx`)
    toast({ title: "Exportado", description: `${rows.length} despachos exportados a Excel` })
  }

  async function handleDelete(motivoBorrado: string) {
    if (!deleteDispatch || !puede("historial", "borrar")) return
    setSaving(true)
    const supabase = createClient()
    if (!supabase) {
      toast({ title: "Error", description: "No se pudo conectar con la base de datos", variant: "destructive" })
      setSaving(false)
      return
    }

    const deletionDetails = {
      Remito: deleteDispatch.remito || "-",
      Cliente: deleteDispatch.clients?.name || "-",
      Obra: deleteDispatch.construction_sites?.name || "-",
      Formula: deleteDispatch.formulas?.code || "-",
      "m3": deleteDispatch.quantity_m3,
      Fecha: deleteDispatch.scheduled_arrival_time
        ? format(parseISO(deleteDispatch.scheduled_arrival_time), "dd/MM/yyyy")
        : "-",
      "Cargado por": deleteDispatch.created_by || "-",
      Motivo: motivoBorrado,
    }

    try {
      if (deleteDispatch.source === "manual") {
        // Es un despacho real (tabla "dispatches"). La base lo anula en una transacción:
        // devuelve el stock, descuenta los m³ del pedido (y lo reabre si corresponde), borra
        // probetas sin resultados (frena si alguna ya tiene rotura), materiales y el despacho,
        // y deja la copia en Actividad. Después se avisa por mail a los supervisores.
        const { error } = await supabase.rpc("anular_despacho", {
          p_id: deleteDispatch.id,
          p_usuario: currentUserName(),
          p_motivo: motivoBorrado, // fase 0c-1
        })
        if (error) throw new Error(error.message)
        await notifyDeletion({ entity: "despacho", reference: deleteDispatch.remito || null, details: deletionDetails })
      } else {
        // Es una programación (tabla "scheduled_dispatches"). Primero se borra (dispatch_status_log se borra solo, en
        // cascada): si la base lo frena (pedido con NP en Zomatik) no queda nada anotado como borrado.
        const { error } = await supabase.from("scheduled_dispatches").delete().eq("id", deleteDispatch.id)
        if (error) throw error
        // Queda asentado en Actividad (con el motivo, que ya va en el detalle) y se avisa a los gerenciales
        await logDeletion({
          entity: "despacho",
          entityId: deleteDispatch.id,
          reference: deleteDispatch.remito || null,
          plantId: deleteDispatch.plant_id || null,
          details: deletionDetails,
        })
      }

      toast({ title: "Despacho eliminado" })
      loadData()
    } catch (error: any) {
      console.error("[v0] Error deleting dispatch:", error)
      // El mensaje de la base (por ejemplo: "tiene nota de pedido en Zomatik: cancelalo, la NP queda pendiente")
      toast({ title: "No se pudo eliminar", description: error?.message || "No se pudo eliminar", variant: "destructive" })
    } finally {
      setSaving(false)
      setDeleteDispatch(null)
    }
  }

  async function openEditDialog(dispatch: ScheduledDispatch) {
    setMotivo("")
    setEditingDispatch(dispatch)
    setEditForm({
      quantity_m3: dispatch.quantity_m3.toString(),
      remito: dispatch.remito || "",
      client_id: dispatch.client_id || "",
      construction_site_id: dispatch.construction_site_id || "",
      formula_id: dispatch.formula_id || "",
      mixer_id: dispatch.mixer_id || "",
      chofer_id: dispatch.chofer_id || "",
      observations: dispatch.observations || "",
      extra_water_liters: dispatch.extra_water_liters?.toString() || "",
      dispatch_date: dispatch.scheduled_arrival_time
        ? format(parseISO(dispatch.scheduled_arrival_time), "yyyy-MM-dd")
        : "",
      remito_tipo: dispatch.remito_tipo || "",
    })
    setFormulaSearch("")
    
    // Load reference data
    const supabase = createClient()
    
    const [clientsRes, formulasRes, mixersRes, sitesRes] = await Promise.all([
      supabase.from("clients").select("id, name").eq("plant_id", selectedPlant).order("name"),
      supabase.from("formulas").select("id, name, code").order("name"),
      supabase.from("mixers").select("id, license_plate").eq("active", true).order("license_plate"),
      supabase.from("construction_sites").select("id, name, client_id").order("name"),
    ])
    
    setClients(clientsRes.data || [])
    setFormulas(formulasRes.data || [])
    setMixers(mixersRes.data || [])
    setSites(sitesRes.data || [])
  }

  async function handleUpdateDispatch() {
    if (!editingDispatch || !puede("historial", "editar")) return
    if (!motivoValido(motivo)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué se corrige el despacho.", variant: "destructive" })
      return
    }
    setSaving(true)
    const supabase = createClient()
    
    const updateData: any = {
      quantity_m3: parseFloat(editForm.quantity_m3),
    }

    // Fecha editable: se guarda al mediodía de Argentina para que el día
    // mostrado no cambie por zona horaria.
    const nuevaFecha = editForm.dispatch_date ? `${editForm.dispatch_date}T12:00:00-03:00` : null

    // Different tables have different fields
    if (editingDispatch.source === "manual") {
      // Despacho real (tabla "dispatches", usa "notes"). La base lo edita en una transacción:
      // si cambian los m³ o la fórmula recalcula materiales, corrige el stock por la diferencia
      // y el pedido; si cambian solo datos no toca el stock. Registra antes/después en Actividad.
      // La fecha solo se manda si se cambió el día (así no se pierde la hora real de carga).
      const fechaOriginal = editingDispatch.scheduled_arrival_time
        ? format(parseISO(editingDispatch.scheduled_arrival_time), "yyyy-MM-dd")
        : ""
      const { error } = await supabase.rpc("editar_despacho", {
        p_id: editingDispatch.id,
        p: {
          quantity_m3: updateData.quantity_m3,
          ...(nuevaFecha && editForm.dispatch_date !== fechaOriginal ? { dispatch_date: nuevaFecha } : {}),
          notes: editForm.observations || null,
          remito: editForm.remito || null,
          extra_water_liters: editForm.extra_water_liters ? parseFloat(editForm.extra_water_liters) : null,
          client_id: editForm.client_id || null,
          construction_site_id: editForm.construction_site_id || null,
          ...(editForm.formula_id ? { formula_id: editForm.formula_id } : {}),
          mixer_id: editForm.mixer_id || null,
          chofer_id: editForm.chofer_id || null,
          // Fase 3: el tipo de remito solo se manda si cambió (la base vuelve a controlar el repetido)
          ...((editingDispatch.remito_tipo || "") !== editForm.remito_tipo ? { remito_tipo: editForm.remito_tipo || null } : {}),
          usuario: currentUserName(),
          motivo: motivo.trim(), // fase 0c-1: la base lo deja en Actividad y en la nota del stock
        },
      })

      if (error) {
        console.log("[v0] Error updating manual dispatch:", error.message, error.details, error.hint, error.code)
        toast({ title: "Error", description: error.message || "No se pudo actualizar", variant: "destructive" })
      } else {
        toast({ title: "Despacho actualizado" })
        loadData()
        setEditingDispatch(null)
      }
    } else {
      // Update scheduled_dispatches table (esta tabla si tiene "observations")
      const { data, error } = await supabase.from("scheduled_dispatches").update({
        ...updateData,
        ...(nuevaFecha ? { scheduled_arrival_time: nuevaFecha } : {}),
        observations: editForm.observations || null,
        remito: editForm.remito || null,
        extra_water_liters: editForm.extra_water_liters ? parseFloat(editForm.extra_water_liters) : null,
        client_id: editForm.client_id || null,
        construction_site_id: editForm.construction_site_id || null,
        formula_id: editForm.formula_id || null,
        mixer_id: editForm.mixer_id || null,
      }).eq("id", editingDispatch.id).select()
      
      if (error) {
        console.log("[v0] Error updating scheduled dispatch:", error.message, error.details, error.hint, error.code)
        toast({ title: "Error", description: error.message || "No se pudo actualizar", variant: "destructive" })
      } else if (!data || data.length === 0) {
        console.log("[v0] No rows updated for scheduled dispatch id:", editingDispatch.id)
        toast({ title: "Error", description: "No se encontro el despacho para actualizar", variant: "destructive" })
      } else {
        // Si el despacho programado tiene un despacho real asociado (dispatch_id),
        // tambien actualizamos el remito y agua en la tabla dispatches.
        if (editingDispatch.dispatch_id) {
          const { error: dispatchError } = await supabase.from("dispatches").update({
            remito: editForm.remito || null,
            extra_water_liters: editForm.extra_water_liters ? parseFloat(editForm.extra_water_liters) : null,
            quantity_m3: parseFloat(editForm.quantity_m3),
            notes: editForm.observations || null,
          }).eq("id", editingDispatch.dispatch_id)
          if (dispatchError) {
            console.log("[v0] Error updating linked dispatch:", dispatchError.message)
          }
        }
        toast({ title: "Despacho actualizado" })
        // Fase 0c-1: Actividad con el antes → después y el motivo
        const nombre = <T extends { id: string }>(lista: T[], id: string | null | undefined, campo: keyof T) =>
          (id ? String(lista.find((x) => x.id === id)?.[campo] ?? "-") : "-")
        await logCambio({
          entity: "pedido",
          entityId: editingDispatch.id,
          reference: editForm.remito || editingDispatch.remito || null,
          plantId: editingDispatch.plant_id || null,
          antes: {
            fecha: editingDispatch.scheduled_arrival_time ? format(parseISO(editingDispatch.scheduled_arrival_time), "dd/MM/yyyy") : "",
            remito: editingDispatch.remito || "", m3: Number(editingDispatch.quantity_m3),
            cliente: editingDispatch.clients?.name || "-", obra: editingDispatch.construction_sites?.name || "-",
            formula: editingDispatch.formulas?.code || "-", camion: editingDispatch.mixers?.license_plate || "-",
            agua: editingDispatch.extra_water_liters ?? "", observaciones: editingDispatch.observations || "",
          },
          despues: {
            fecha: editForm.dispatch_date ? format(parseISO(editForm.dispatch_date), "dd/MM/yyyy") : "",
            remito: editForm.remito || "", m3: parseFloat(editForm.quantity_m3),
            cliente: nombre(clients, editForm.client_id, "name"), obra: nombre(sites, editForm.construction_site_id, "name"),
            formula: nombre(formulas, editForm.formula_id, "code"), camion: nombre(mixers, editForm.mixer_id, "license_plate"),
            agua: editForm.extra_water_liters ? parseFloat(editForm.extra_water_liters) : "", observaciones: editForm.observations || "",
          },
          etiquetas: { fecha: "Fecha", remito: "Remito", m3: "m³", cliente: "Cliente", obra: "Obra", formula: "Fórmula", camion: "Camión", agua: "Agua extra (L)", observaciones: "Observaciones" },
          motivo: motivo.trim(),
          extra: { Origen: "Historial (fila de pedido)" },
        })
        loadData()
        setEditingDispatch(null)
      }
    }
    
    setSaving(false)
  }

  async function openSampleDialog(dispatch: ScheduledDispatch) {
    setSampleNumber("")
    setSampleSlump("")
    setSampleDispatch(dispatch)

    // Load last sample number
    const supabase = createClient()
    const { data } = await supabase
      .from("dispatches")
      .select("sample_number")
      .not("sample_number", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .single()
    
    setLastSampleNumber(data?.sample_number || null)
  }

  async function handleSaveSample() {
    if (!puede("historial", "cargar")) return
    if (!sampleDispatch || !sampleNumber.trim()) {
      toast({ title: "Error", description: "Ingrese el numero de muestra", variant: "destructive" })
      return
    }
    if (!sampleSlump.trim() || Number.isNaN(Number.parseFloat(sampleSlump))) {
      toast({ title: "Error", description: "Ingrese el asentamiento real (cm)", variant: "destructive" })
      return
    }
    const slumpValue = Number.parseFloat(sampleSlump)

    setSaving(true)
    const supabase = createClient()
    let dispatchId: string | null = null

    // First check if this dispatch exists in the dispatches table
    const { data: existingDispatch } = await supabase
      .from("dispatches")
      .select("id")
      .eq("id", sampleDispatch.id)
      .single()

    if (existingDispatch) {
      dispatchId = existingDispatch.id
    } else {
      // This is a scheduled_dispatch, we need to find the linked dispatch
      const { data: scheduledDispatch } = await supabase
        .from("scheduled_dispatches")
        .select("dispatch_id")
        .eq("id", sampleDispatch.id)
        .single()

      if (scheduledDispatch?.dispatch_id) {
        dispatchId = scheduledDispatch.dispatch_id
      } else {
        toast({ title: "Error", description: "Este despacho no tiene un registro de entrega asociado", variant: "destructive" })
        setSaving(false)
        return
      }
    }

    // Marca el despacho, crea las 3 probetas (si no tenía) y deja Actividad. El mismo camino usa la pantalla de Carga.
    if (dispatchId) {
      const r = await agregarMuestraDespacho(supabase, logActivity, {
        dispatchId, numero: sampleNumber, asentamiento: slumpValue, remito: sampleDispatch.remito || null,
        plantId: sampleDispatch.plant_id || null, origen: "Agregar muestra (Historial)",
      })
      if (!r.ok) {
        toast({ title: "Error", description: r.error, variant: "destructive" })
        setSaving(false)
        return
      }
      toast({ title: "Muestra registrada", description: `Muestra ${sampleNumber} con 3 probetas creadas` })
      setSampleDispatch(null)
      loadData()
    }

    setSaving(false)
  }

  function getDeliveryStatus(dispatch: ScheduledDispatch): { text: string; color: string } {
    if (dispatch.status === "cancelled") return { text: "Cancelado", color: "text-red-600" }
    if (dispatch.status !== "delivered") return { text: "-", color: "" }
    if (!dispatch.actual_arrival_time) return { text: "Sin datos", color: "text-muted-foreground" }

    const scheduled = parseISO(dispatch.scheduled_arrival_time)
    const actual = parseISO(dispatch.actual_arrival_time)
    const diff = differenceInMinutes(actual, scheduled)

    if (diff <= 0) return { text: `${Math.abs(diff)} min antes`, color: "text-green-600" }
    if (diff <= 15) return { text: "A tiempo", color: "text-green-600" }
    return { text: `${diff} min tarde`, color: "text-red-600" }
  }

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-wrap gap-4">
        <Select value={selectedPlant} onValueChange={setSelectedPlant}>
          <SelectTrigger className="w-[200px]">
            <SelectValue placeholder="Planta" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_PLANTS}>Todas las plantas</SelectItem>
            {plants.map((p) => (
              <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-2">
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-[150px]" />
          <span>a</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-[150px]" />
        </div>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[150px]">
            <SelectValue placeholder="Estado" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos</SelectItem>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={tipoFilter} onValueChange={setTipoFilter}>
          <SelectTrigger className="w-[190px]">
            <SelectValue placeholder="Tipo de remito" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tipo de remito: todos</SelectItem>
            <SelectItem value="R">R (con factura)</SelectItem>
            <SelectItem value="X">X (sin factura)</SelectItem>
            <SelectItem value="sin">Sin tipo</SelectItem>
          </SelectContent>
        </Select>

        {columnasSuper && (
          <Select value={superFilter} onValueChange={(v) => setSuperFilter(v as FiltroSuper)}>
            <SelectTrigger className="w-[170px]">
              <SelectValue placeholder="Super" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Super: todos</SelectItem>
              <SelectItem value="con">Con super</SelectItem>
              <SelectItem value="falta">Falta cargar</SelectItem>
            </SelectContent>
          </Select>
        )}

        <Button variant="outline" onClick={exportToExcel} disabled={filteredDispatches.length === 0} className="gap-2">
          <Download className="h-4 w-4" />
          Exportar a Excel
        </Button>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-full bg-blue-100">
                <Truck className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{totalDispatches}</p>
                <p className="text-sm text-muted-foreground">Total Despachos</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-full bg-green-100">
                <CheckCircle className="h-5 w-5 text-green-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{deliveredDispatches.length}</p>
                <p className="text-sm text-muted-foreground">Entregados</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-full bg-purple-100">
                <BarChart3 className="h-5 w-5 text-purple-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{totalM3.toLocaleString("es-AR")}</p>
                <p className="text-sm text-muted-foreground">m3 Despachados</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      {chartData.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* M3 por Dia Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <BarChart3 className="h-4 w-4" />
                Metros Cubicos por Dia
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}`} />
                  <Tooltip 
                    formatter={(value: number) => [`${value.toFixed(1)} m3`, "Volumen"]}
                    labelFormatter={(label) => `Fecha: ${label}`}
                  />
                  <Bar dataKey="m3" name="m3" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Despachos por Estado Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <Truck className="h-4 w-4" />
                Despachos por Dia
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="delivered" name="Entregados" fill="#22c55e" stackId="a" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="cancelled" name="Cancelados" fill="#ef4444" stackId="a" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Table */}
      <Card>
        <CardHeader>
          <CardTitle>Historial de Despachos</CardTitle>
          <div className="relative mt-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar remito, cliente, obra, formula, camion, estado..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9"
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {textoFiltrado(sumaFiltrada)}
            {sumaFiltrada.pruebas + sumaFiltrada.sinM3 > 0 && ` · sin contar ${sumaFiltrada.pruebas + sumaFiltrada.sinM3} de prueba, por árido o de 0 m³`}
            {sumaFiltrada.superTeoricoL > 0 && (
              <span className="cursor-help" title={MSJ_CONSUMO.teorico}>
                {" "}· 33S teórico de la fórmula (aparte): {nfConsumo(sumaFiltrada.superTeoricoL, 1)} L (?)
              </span>
            )}
            {listaCortada && <span className="font-medium text-amber-700"> (hay más de 1.000 despachos: acortá las fechas)</span>}
          </p>
        </CardHeader>
        <CardContent>
          {/* El scroll debe vivir en el contenedor propio de <Table> (containerClassName):
              si el scroll está en un div externo, el thead sticky no se pega. */}
          <div className="relative rounded-md border">
            {/* Compacta (22/12): entra en una pantalla. Tipo va junto al remito, obra debajo del cliente,
                finalidad debajo de la fórmula y chofer debajo del camión. "Estado" se sacó: acá todo es Entregado. */}
            <Table containerClassName="max-h-[600px] overflow-auto" className="text-xs [&_th]:h-10 [&_th]:py-1 [&_th]:px-1.5 [&_td]:px-1.5 [&_td]:py-1">
              <TableHeader className="sticky top-0 z-30 bg-card">
                <TableRow>
                  <TableHead className="sticky left-0 z-40 bg-card">
                    <div className="flex items-center gap-0.5">
                      Remito
                      <ColumnFilter column="remito" label="Remito" />
                    </div>
                  </TableHead>
                  <TableHead>Fecha</TableHead>
                  {selectedPlant === ALL_PLANTS && <TableHead>Planta</TableHead>}
                  <TableHead>
                    <div className="flex items-center gap-0.5 leading-none">Cliente<ColumnFilter column="cliente" label="Cliente" /></div>
                    <div className="flex items-center gap-0.5 leading-none font-normal text-muted-foreground">Obra<ColumnFilter column="obra" label="Obra" /></div>
                  </TableHead>
                  <TableHead>
                    <div className="flex items-center gap-0.5">
                      Fórmula
                      <ColumnFilter column="formula" label="Formula" />
                    </div>
                  </TableHead>
                  <TableHead className="text-right">m³</TableHead>
                  <TableHead className="text-right leading-none" title="Agua extra en planta, litros por camión">Agua<br />extra (L)</TableHead>
                  <TableHead className="text-right" title="Relación agua/cemento: agua de la fórmula + agua extra, sobre el cemento">A/C</TableHead>
                  <TableHead>
                    <div className="flex items-center gap-0.5 leading-none">Camión<ColumnFilter column="camion" label="Camion" /></div>
                    <div className="flex items-center gap-0.5 leading-none font-normal text-muted-foreground">Chofer<ColumnFilter column="chofer" label="Chofer" /></div>
                  </TableHead>
                  <TableHead>
                    <div className="flex items-center gap-0.5">
                      Responsable
                      <ColumnFilter column="responsable" label="Responsable" />
                    </div>
                  </TableHead>
                  <TableHead className="w-[36px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDispatches.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={selectedPlant === ALL_PLANTS ? 11 : 10} className="text-center text-muted-foreground py-8">
                      No hay despachos en el periodo seleccionado
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredDispatches.map((dispatch) => {
                    const ac = relacionAC(dispatch)
                    const conExtra = !!dispatch.extra_water_liters && dispatch.extra_water_liters > 0
                    return (
                      <TableRow key={dispatch.id}>
                        <TableCell className="sticky left-0 z-10 bg-card font-mono font-medium">
                          <span className="flex items-center gap-1">
                            {dispatch.remito || "-"}
                            {dispatch.remito_tipo ? (
                              <span title={dispatch.remito_tipo === "R" ? "Con factura" : "Sin factura"} className={dispatch.remito_tipo === "R" ? "rounded px-1 text-[10px] font-extrabold bg-green-100 text-green-800" : "rounded px-1 text-[10px] font-extrabold bg-amber-100 text-amber-800"}>{dispatch.remito_tipo}</span>
                            ) : !dispatch.is_test_dispatch && <span className="text-muted-foreground text-[10px] font-sans font-normal">sin tipo</span>}
                            {!columnasSuper && !!dispatch.superplasticizer_liters && (
                              <Beaker
                                className="h-3.5 w-3.5 text-purple-600 shrink-0"
                                aria-label={`Superfluidificante en obra: ${dispatch.superplasticizer_liters} lts`}
                              />
                            )}
                            {columnasSuper && (() => {
                              // Super (spec 2026-12-28-super-programacion 2.4): cargado / falta cargar / sin super
                              const sp = superDe(dispatch)
                              const abrir = dispatch.source === "manual" && puede("historial", "editar") ? () => openSuperDialog(dispatch) : undefined
                              const cls = "shrink-0 rounded px-1 font-sans text-[10px] font-medium leading-4"
                              if (sp.estado === "cargado")
                                return (
                                  <button type="button" disabled={!abrir} onClick={abrir} className={cn(cls, "bg-purple-50 text-purple-800")} title="Super agregado en obra">
                                    Super {textoLitros(sp.litros)} L{dispatch.con_super && sp.sugerido ? <span className="font-normal text-purple-600"> (sug. {textoLitros(sp.sugerido)})</span> : null}
                                  </button>
                                )
                              if (sp.estado === "falta")
                                return (
                                  <button type="button" disabled={!abrir} onClick={abrir} className={cn(cls, "bg-amber-100 text-amber-800")} title="El pedido va con super: cargá cuánto se agregó en obra">
                                    {MSJ_SUPER.falta}
                                  </button>
                                )
                              if (sp.estado === "sin_super") return <span className={cn(cls, "bg-muted text-muted-foreground")}>{MSJ_SUPER.sinSuper}</span>
                              return null
                            })()}
                            {!!dispatch.fiber_kg && (
                              <Sparkles
                                className="h-3.5 w-3.5 text-violet-600 shrink-0"
                                aria-label={`Fibra: ${textoKg(dispatch.fiber_kg)} kg = ${textoBolsitas(dispatch.fiber_kg)}`}
                              />
                            )}
                          </span>
                        </TableCell>
                        <TableCell>
                          {format(parseISO(dispatch.scheduled_arrival_time), "dd/MM/yy")}
                          {/* Fase 3: "Salió a las" corregida: la hora real de carga queda aparte (solo despachos de pedido:
                              el manual se carga con las 12:00 del día elegido) */}
                          {dispatch.scheduled_dispatch_id && dispatch.created_at && Math.abs(new Date(dispatch.created_at).getTime() - new Date(dispatch.scheduled_arrival_time).getTime()) > 10 * 60_000
                            && format(parseISO(dispatch.created_at), "yyyy-MM-dd") === format(parseISO(dispatch.scheduled_arrival_time), "yyyy-MM-dd") && (
                            <div className="text-[10px] leading-tight text-muted-foreground">Salió {format(parseISO(dispatch.scheduled_arrival_time), "HH:mm")}<br />cargado {format(parseISO(dispatch.created_at), "HH:mm")}</div>
                          )}
                        </TableCell>
                        {selectedPlant === ALL_PLANTS && (
                          <TableCell className="text-muted-foreground">
                            {plants.find((p) => p.id === dispatch.plant_id)?.name || "-"}
                          </TableCell>
                        )}
                        <TableCell className="max-w-[200px]">
                          <div className="truncate font-medium" title={dispatch.clients?.name || ""}>{dispatch.clients?.name || "-"}</div>
                          <div className="truncate text-[11px] text-muted-foreground" title={dispatch.construction_sites?.name || ""}>{dispatch.construction_sites?.name || "-"}</div>
                        </TableCell>
                        <TableCell className="max-w-[160px]">
                          <div className="truncate" title={dispatch.formulas?.code || ""}>{dispatch.formulas?.code}</div>
                          {dispatch.finalidad && <div className="truncate text-[11px] text-muted-foreground" title={dispatch.finalidad}>{dispatch.finalidad}</div>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{dispatch.quantity_m3}</TableCell>
                        <TableCell className="text-right tabular-nums">{conExtra ? dispatch.extra_water_liters : <span className="text-muted-foreground">-</span>}</TableCell>
                        <TableCell
                          className={cn("text-right tabular-nums", ac && conExtra && "text-amber-700 font-medium")}
                          title={ac ? (conExtra ? `Fórmula ${nf2(ac.formula)} · con ${dispatch.extra_water_liters} L de agua extra ${nf2(ac.real)}` : `Fórmula ${nf2(ac.formula)} (sin agua extra)`) : "Sin agua o cemento en la fórmula"}
                        >
                          {ac ? nf2(ac.real) : <span className="text-muted-foreground">-</span>}
                        </TableCell>
                        <TableCell className="max-w-[150px]">
                          <div className="truncate">
                            {dispatch.mixers?.license_plate || "-"}
                            {dispatch.mixers?.alquilado && (
                              <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-medium text-violet-800" title={`Camión alquilado${dispatch.mixers.empresa ? ` · ${dispatch.mixers.empresa}` : ""}`}>
                                Alquilado{dispatch.mixers.empresa ? ` · ${dispatch.mixers.empresa}` : ""}
                              </span>
                            )}
                          </div>
                          {dispatch.chofer_id && <div className="truncate text-[11px] text-muted-foreground">{nombreChofer(dispatch.chofer_id)}</div>}
                        </TableCell>
                        <TableCell className="max-w-[120px] truncate" title={dispatch.created_by || ""}>{dispatch.created_by || "-"}</TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-7 w-7">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => window.open(`/api/remito/${dispatch.id}`, "_blank")}>
                                <Printer className="h-4 w-4 mr-2" />
                                Visualizar Remito
                              </DropdownMenuItem>
                              {puede("historial", "cargar") && (
                                <DropdownMenuItem onClick={() => openSampleDialog(dispatch)}>
                                  <FlaskConical className="h-4 w-4 mr-2" />
                                  Agregar Muestra
                                </DropdownMenuItem>
                              )}
                              {dispatch.source === "manual" && puede("historial", "editar") && (
                                <DropdownMenuItem onClick={() => openSuperDialog(dispatch)}>
                                  <Beaker className="h-4 w-4 mr-2" />
                                  Super agregado en obra
                                </DropdownMenuItem>
                              )}
                              {dispatch.source === "manual" && puede("historial", "editar") && (
                                <DropdownMenuItem onClick={() => openFiberDialog(dispatch)}>
                                  <Sparkles className="h-4 w-4 mr-2" />
                                  {dispatch.fiber_kg ? "Editar fibra" : "Agregar fibra"}
                                </DropdownMenuItem>
                              )}
                              {puede("historial", "editar") && (
                                <DropdownMenuItem onClick={() => openEditDialog(dispatch)}>
                                  <Pencil className="h-4 w-4 mr-2" />
                                  Editar
                                </DropdownMenuItem>
                              )}
                              {puede("historial", "borrar") && (
                                <DropdownMenuItem onClick={() => setDeleteDispatch(dispatch)} className="text-destructive">
                                  <Trash2 className="h-4 w-4 mr-2" />
                                  Eliminar
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Edit Dialog */}
      <Dialog open={!!editingDispatch} onOpenChange={(open) => !open && setEditingDispatch(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Editar Despacho</DialogTitle>
          </DialogHeader>
          {editingDispatch && (
            <div className="space-y-4 py-4">
              <div className="text-sm text-muted-foreground mb-2">
                Cargado: {format(parseISO(editingDispatch.scheduled_arrival_time), "dd/MM/yyyy HH:mm")}
                <span className="ml-4">Tipo: {editingDispatch.source === "manual" ? "Manual" : "Programado"}</span>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Fecha del despacho</Label>
                  <Input
                    type="date"
                    value={editForm.dispatch_date}
                    onChange={(e) => setEditForm({ ...editForm, dispatch_date: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Remito</Label>
                  <Input 
                    value={editForm.remito}
                    onChange={(e) => setEditForm({ ...editForm, remito: e.target.value })}
                    placeholder="Numero de remito"
                  />
                  {/* Fase 3: tipo de remito (se corrige acá, con motivo) */}
                  {editingDispatch?.source === "manual" && !editingDispatch?.is_test_dispatch && (
                    <Select value={editForm.remito_tipo || "sin"} onValueChange={(v) => setEditForm({ ...editForm, remito_tipo: v === "sin" ? "" : (v as "R" | "X") })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="R">R · Con factura</SelectItem>
                        <SelectItem value="X">X · Sin factura</SelectItem>
                        <SelectItem value="sin">Sin tipo</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Cantidad (m3)</Label>
                  <Input 
                    type="number" 
                    step="0.5"
                    value={editForm.quantity_m3}
                    onChange={(e) => setEditForm({ ...editForm, quantity_m3: e.target.value })}
                  />
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Cliente</Label>
                  <Select value={editForm.client_id} onValueChange={(v) => setEditForm({ ...editForm, client_id: v, construction_site_id: "" })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar cliente" />
                    </SelectTrigger>
                    <SelectContent className="max-h-[200px]">
                      {clients.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Obra</Label>
                  <Select value={editForm.construction_site_id} onValueChange={(v) => setEditForm({ ...editForm, construction_site_id: v })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar obra" />
                    </SelectTrigger>
                    <SelectContent className="max-h-[200px]">
                      {sites.filter(s => !editForm.client_id || s.client_id === editForm.client_id).map((s) => (
                        <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Formula</Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" role="combobox" className="w-full justify-between font-normal">
                        {editForm.formula_id 
                          ? formulas.find(f => f.id === editForm.formula_id)?.name || "Seleccionar..."
                          : "Seleccionar formula..."}
                        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[300px] p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Buscar formula..." />
                        <CommandList className="max-h-[200px]">
                          <CommandEmpty>No se encontro formula.</CommandEmpty>
                          <CommandGroup>
                            {formulas.map((f) => (
                              <CommandItem
                                key={f.id}
                                value={`${f.name} ${f.code}`}
                                onSelect={() => setEditForm({ ...editForm, formula_id: f.id })}
                              >
                                <Check className={cn("mr-2 h-4 w-4", editForm.formula_id === f.id ? "opacity-100" : "opacity-0")} />
                                <span className="font-medium">{f.name}</span>
                                <span className="ml-2 text-muted-foreground text-xs">({f.code})</span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>
                <div className="space-y-2">
                  <Label>Camion</Label>
                  <Select value={editForm.mixer_id} onValueChange={(v) => setEditForm({ ...editForm, mixer_id: v })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar camion" />
                    </SelectTrigger>
                    <SelectContent className="max-h-[200px]">
                      {mixers.map((m) => (
                        <SelectItem key={m.id} value={m.id}>{m.license_plate}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Chofer, junto al camión (fase 1) */}
              <div className="grid grid-cols-2 gap-4">
                <ChoferSelect
                  choferes={choferes}
                  value={editForm.chofer_id}
                  onChange={(v) => setEditForm({ ...editForm, chofer_id: v })}
                />
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Agua agregada en planta (litros)</Label>
                  <Input 
                    type="number"
                    step="1"
                    value={editForm.extra_water_liters}
                    onChange={(e) => setEditForm({ ...editForm, extra_water_liters: e.target.value })}
                    placeholder="0"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Observaciones</Label>
                  <Input 
                    value={editForm.observations}
                    onChange={(e) => setEditForm({ ...editForm, observations: e.target.value })}
                    placeholder="Observaciones adicionales"
                  />
                </div>
              </div>
              <CampoMotivo value={motivo} onChange={setMotivo} id="motivo-editar" />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingDispatch(null)}>Cancelar</Button>
            <Button disabled={saving || !motivoValido(motivo)} onClick={handleUpdateDispatch}>
              {saving ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Super agregado en obra (se registra cuando vuelve el camión; spec 2026-12-28-super-programacion 2.4) */}
      <Dialog open={!!superDispatch} onOpenChange={(open) => !open && setSuperDispatch(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Beaker className="h-5 w-5" />
              {MSJ_SUPER.tituloDialogo} · remito {superDispatch?.remito || "s/n"}
            </DialogTitle>
          </DialogHeader>
          {superDispatch && (() => {
            const sp = superDe(superDispatch)
            const m3 = Number(superDispatch.quantity_m3) || 0
            const l = leerLitros(superLiters)
            const revision = validarLitros(superLiters, m3, superDispatch.con_super ? sp.sugerido : null)
            const sugTexto = textoSugeridoCamion(sp.dosis, m3)
            return (
              <div className="space-y-3 py-1 text-sm">
                <div className="rounded-lg bg-muted/50 px-3 py-2">
                  <p>{superDispatch.clients?.name || "-"} · {superDispatch.construction_sites?.name || "-"} · {superDispatch.quantity_m3} m³ · {superDispatch.formulas?.code || "-"}</p>
                  {superDispatch.con_super && (
                    <p className="mt-0.5 text-muted-foreground">El pedido va con super. {sugTexto ? sugTexto.replace(/^sugerido/, "Sugerido:") : "La fórmula no tiene super sugerido."}</p>
                  )}
                  {superDispatch.sin_super && <p className="mt-0.5 text-muted-foreground">Marcado: no se le agregó.</p>}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="litros-super">Litros agregados en obra</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="litros-super"
                      type="number"
                      step="0.1"
                      min="0"
                      autoFocus
                      placeholder="0"
                      className="w-28"
                      value={superLiters}
                      onChange={(e) => setSuperLiters(e.target.value)}
                    />
                    {Number.isFinite(l) && l > 0 && (
                      <span className="text-xs text-muted-foreground">
                        ≈ {textoLitros(l * 1.18)} kg{m3 > 0 ? ` · ${(l / m3).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L/m³` : ""}
                      </span>
                    )}
                  </div>
                  {revision.frena ? (
                    <p className="text-xs font-medium text-destructive">{revision.frena}</p>
                  ) : revision.aviso ? (
                    <p className="text-xs font-medium text-amber-700">{revision.aviso}</p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    Se descuenta del stock de &quot;Superfluidificante (obra)&quot;. En 0 se quita el registro.
                  </p>
                </div>
                <CampoMotivo value={motivo} onChange={setMotivo} id="motivo-super" ejemplo="Ej: el chofer avisó que agregaron 5 litros" />
              </div>
            )
          })()}
          <DialogFooter className="gap-2 sm:justify-between">
            {superDispatch && columnasSuper && (superDispatch.con_super || superDe(superDispatch).litros > 0) && !(superDispatch.sin_super && superDe(superDispatch).litros === 0) ? (
              <Button variant="outline" disabled={saving || !motivoValido(motivo)} onClick={handleSinSuper} title="Este camión no llevó super: deja de figurar «Falta cargar»">
                {MSJ_SUPER.noSeAgrego}
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSuperDispatch(null)}>Cancelar</Button>
              <Button
                disabled={saving || !motivoValido(motivo) || (!!superDispatch && !!validarLitros(superLiters, superDispatch.quantity_m3, superDispatch.con_super ? superDe(superDispatch).sugerido : null).frena)}
                onClick={handleSaveSuperplasticizer}
              >
                {saving ? "Guardando..." : "Guardar"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Fibra agregada a un despacho ya cargado */}
      <Dialog open={!!fiberDispatch} onOpenChange={(open) => !open && setFiberDispatch(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-violet-600" />
              Fibra en el despacho
            </DialogTitle>
          </DialogHeader>
          {fiberDispatch && (() => {
            const m3 = Number(fiberDispatch.quantity_m3) || 0
            const perM3 = fibraKgM3(fiberPerM3)
            const total = kgDeFibra(perM3, m3)
            const err = errorFibraKgM3(fiberPerM3)
            return (
              <div className="space-y-4 py-4">
                <div className="p-3 rounded-lg bg-muted/50 space-y-1 text-sm">
                  <p><span className="text-muted-foreground">Remito:</span> <span className="font-medium">{fiberDispatch.remito || "-"}</span></p>
                  <p><span className="text-muted-foreground">Cliente:</span> <span className="font-medium">{fiberDispatch.clients?.name || "-"}</span></p>
                  <p><span className="text-muted-foreground">Cantidad:</span> <span className="font-medium">{m3} m³</span></p>
                  {!!fiberDispatch.fiber_kg && <p><span className="text-muted-foreground">Fibra cargada hoy:</span> <span className="font-medium">{textoKg(fiberDispatch.fiber_kg)} kg = {textoBolsitas(fiberDispatch.fiber_kg)}</span></p>}
                </div>
                <div className="space-y-2">
                  <Label>Dosificación (kg de fibra por m³)</Label>
                  <Input type="number" step="0.1" min="0" inputMode="decimal" autoFocus placeholder="Ej: 1" value={fiberPerM3} onChange={(e) => setFiberPerM3(e.target.value)} />
                  {err && <p className="text-sm font-medium text-destructive">{err}</p>}
                  <p className="text-sm">
                    Total en el camión: <span className="font-semibold">{total > 0 ? `${textoKg(total)} kg = ${textoBolsitas(total)}` : "—"}</span>
                    <span className="text-muted-foreground text-xs"> ({perM3 || 0} kg/m³ × {m3} m³)</span>
                  </p>
                  <p className="text-xs text-muted-foreground">Se descuenta del stock de &quot;Fibra&quot; de la planta. Dejalo en 0 para quitarla.</p>
                </div>
                <CampoMotivo value={motivo} onChange={setMotivo} id="motivo-fibra" ejemplo="Ej: el pedido llevaba fibra y no se cargó" />
              </div>
            )
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setFiberDispatch(null)}>Cancelar</Button>
            <Button disabled={saving || !motivoValido(motivo)} onClick={handleSaveFiber}>{saving ? "Guardando..." : "Guardar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Sample Dialog */}
      <Dialog open={!!sampleDispatch} onOpenChange={(open) => !open && setSampleDispatch(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5" />
              Agregar Muestra de Probeta
            </DialogTitle>
          </DialogHeader>
          {sampleDispatch && (
            <div className="space-y-4 py-4">
              <div className="p-3 rounded-lg bg-muted/50 space-y-1 text-sm">
                <p><span className="text-muted-foreground">Cliente:</span> <span className="font-medium">{sampleDispatch.clients?.name}</span></p>
                <p><span className="text-muted-foreground">Obra:</span> <span className="font-medium">{sampleDispatch.construction_sites?.name}</span></p>
                <p><span className="text-muted-foreground">Formula:</span> <span className="font-medium">{sampleDispatch.formulas?.code} - {sampleDispatch.formulas?.name}</span></p>
                <p><span className="text-muted-foreground">Cantidad:</span> <span className="font-medium">{sampleDispatch.quantity_m3} m3</span></p>
                <p><span className="text-muted-foreground">Fecha:</span> <span className="font-medium">{format(parseISO(sampleDispatch.scheduled_arrival_time), "dd/MM/yyyy HH:mm")}</span></p>
              </div>

              {lastSampleNumber && (
                <div className="flex items-center gap-2 p-2 rounded bg-blue-50 border border-blue-200">
                  <span className="text-xs text-blue-700">Ultima muestra registrada:</span>
                  <span className="font-mono font-semibold text-blue-900">{lastSampleNumber}</span>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="sampleNumber">Numero de Muestra *</Label>
                <Input
                  id="sampleNumber"
                  value={sampleNumber}
                  onChange={(e) => setSampleNumber(e.target.value)}
                  placeholder="Ej: M-001"
                  className="font-mono"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="sampleSlump">Asentamiento real (cm) *</Label>
                <Input
                  id="sampleSlump"
                  type="number"
                  step="0.5"
                  min="0"
                  value={sampleSlump}
                  onChange={(e) => setSampleSlump(e.target.value)}
                  placeholder="Ej: 10"
                />
                <p className="text-xs text-muted-foreground">
                  Medido en el cono de Abrams al extraer la muestra.
                </p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSampleDispatch(null)}>
              Cancelar
            </Button>
            <Button onClick={handleSaveSample} disabled={saving || !sampleNumber.trim() || !sampleSlump.trim()}>
              {saving ? "Guardando..." : "Guardar Muestra"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Eliminar: con motivo (fase 0c-1) */}
      <ConfirmarConMotivo
        open={!!deleteDispatch}
        onOpenChange={(open) => !open && setDeleteDispatch(null)}
        titulo="Eliminar Despacho"
        descripcion={
          deleteDispatch && (
            <div>
              <span>Esta acción no se puede deshacer. Queda una copia en Actividad y se avisa por mail.</span>
              <div className="mt-2 p-2 bg-muted rounded text-sm">
                <div><strong>Cliente:</strong> {deleteDispatch.clients?.name}</div>
                <div><strong>Obra:</strong> {deleteDispatch.construction_sites?.name}</div>
                <div><strong>Cantidad:</strong> {deleteDispatch.quantity_m3}m3</div>
              </div>
            </div>
          )
        }
        textoBoton="Eliminar"
        onConfirmar={handleDelete}
      />
    </div>
  )
}
