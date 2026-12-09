"use client"

import type React from "react"

import { useState, useEffect, useCallback } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { cn } from "@/lib/utils"
import { currentUserName, usePermisos } from "@/lib/current-user"
import { Checkbox } from "@/components/ui/checkbox"
import { Plus, X, Check, ChevronsUpDown, Truck } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { AddClientDialog } from "./add-client-dialog"
import { AddConstructionSiteDialog } from "./add-construction-site-dialog"
import { AddMixerDialog } from "./add-mixer-dialog"
import { UserSelector } from "./user-selector"
import { SearchableSelect } from "@/components/dispatch-scheduling"
import { BuscadorCliente } from "@/components/clientes/buscador-cliente"
import { ChoferSelect } from "@/components/chofer-select"
import { cargarChoferes, choferPorCamionDelDia, type Chofer } from "@/lib/maestros"
import { hoyLocal } from "@/lib/despacho"
import { errorFibraKgM3, fibraKgM3, textoFibraCamion } from "@/lib/fibra"
import { NpAridosBloque } from "@/components/aridos/np-aridos-bloque"
import { MAX_T_SALIDA, MSJ_ARIDOS, superaQueda, tTxt, toneladasTipeadas } from "@/lib/zomatik/np-aridos"
import { registrarSalidaArido, type NpAridoVista } from "@/lib/zomatik/np-aridos-cliente"

type Formula = {
  id: string
  code: string
  name: string
  yield_m3: number
  formula_materials: Array<{
    id: string
    quantity: number
    materials: {
      id: string
      name: string
      unit: string
    }
  }>
}

type Client = {
  id: string
  name: string
}

type ConstructionSite = {
  id: string
  name: string
  address: string
}

type Mixer = {
  id: string
  license_plate: string
  brand: string
}

type Material = {
  id: string
  name: string
  unit: string
}

type ManualMaterialEntry = {
  material_id: string
  quantity_kg: number
  /** Lo tipeado en toneladas (09/12: se cargaban t en el campo de kg); quantity_kg = t × 1000 */
  t: string
}

interface AddDispatchDialogProps {
  formulas: Formula[]
  clients: Client[]
  mixers: Mixer[]
  plantId: string
  plants?: { id: string; name: string }[]
  /** Se llama al guardar. Para un despacho con remito recibe sus datos, para poder imprimirlo. */
  onSuccess?: (despacho?: { id: string; remito: string; m3: number; cliente: string; obra: string; patente: string; chofer?: string }) => void
  triggerLabel?: string
}

function FormulaCombobox({ formulas, value, onChange }: { formulas: Formula[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const selected = formulas.find((f) => f.id === value)
  const sorted = [...formulas].sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          {selected ? (selected.name && selected.name !== selected.code ? `${selected.name} (${selected.code})` : selected.code) : "Buscar fórmula..."}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Buscar fórmula..." />
          <CommandList className="max-h-[220px]">
            <CommandEmpty>No se encontró fórmula.</CommandEmpty>
            <CommandGroup>
              {sorted.map((f) => (
                <CommandItem
                  key={f.id}
                  value={`${f.name} ${f.code}`}
                  onSelect={() => { onChange(f.id); setOpen(false) }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === f.id ? "opacity-100" : "opacity-0")} />
                  <span className="font-medium">{f.code}</span>
                  {f.name && f.name !== f.code && <span className="ml-2 text-muted-foreground text-xs">{f.name}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function AddDispatchDialog({
  formulas,
  clients: initialClients,
  mixers: initialMixers,
  plantId,
  plants = [],
  onSuccess,
  triggerLabel = "Nuevo Despacho",
}: AddDispatchDialogProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  // Fase 0c-1: altas rápidas según el permiso de cada maestro
  const { puede } = usePermisos()
  const [dispatchPlantId, setDispatchPlantId] = useState(plantId)
  const [dialogFormulas, setDialogFormulas] = useState(formulas)
  const [clients, setClients] = useState(initialClients)
  const [mixers, setMixers] = useState(initialMixers)
  const [constructionSites, setConstructionSites] = useState<ConstructionSite[]>([])
  const router = useRouter()

  const [isTestDispatch, setIsTestDispatch] = useState(false)
  const [isManualEntry, setIsManualEntry] = useState(false)
  const [materials, setMaterials] = useState<Material[]>([])
  const [manualMaterials, setManualMaterials] = useState<ManualMaterialEntry[]>([])
  // NP de áridos (docs/specs/2026-12-03-np-aridos.md): con una NP elegida, la salida va contra ella
  const [npArido, setNpArido] = useState<NpAridoVista | null>(null)
  const [tonsArido, setTonsArido] = useState<Record<string, string>>({})
  const [patenteArido, setPatenteArido] = useState("")
  // Fase 1: chofer del despacho (rotan). Por defecto, el del último viaje de ese camión en el día.
  const [choferes, setChoferes] = useState<Chofer[]>([])
  const [choferPorCamion, setChoferPorCamion] = useState<Record<string, string>>({})
  const [choferTocado, setChoferTocado] = useState(false)
  // Fase 3: tipo de remito R (con factura) / X (sin factura). Lo resuelve la base (obra > cliente > respuesta del
  // día); si nadie lo definió, se pregunta. disponible = false si la migración todavía no está aplicada.
  const [tipoRes, setTipoRes] = useState<{ disponible: boolean; tipo: "R" | "X" | null; origen: string | null }>({ disponible: false, tipo: null, origen: null })
  const [remitoTipo, setRemitoTipo] = useState<{ tipo: "R" | "X" | null; origen: string | null }>({ tipo: null, origen: null })
  const [cambiandoTipo, setCambiandoTipo] = useState(false)

  const [formData, setFormData] = useState({
    formula_id: "",
    quantity_m3: "",
    remito: "",
    client_id: "",
    construction_site_id: "",
    mixer_id: "",
    chofer_id: "",
    extra_water_liters: "",
    sand_stockpile_humidity: "",
    sample_taken: false,
    sample_number: "",
    actual_slump_cm: "",
    dispatch_date: hoyLocal(), // no toISOString: después de las 21 h daba el día siguiente
    notes: "",
    created_by: "",
    // Fibra agregada al camión, en kg por m³
    fiber_kg_per_m3: "",
  })

  // Mantener la planta del diálogo sincronizada con la planta que llega por prop
  useEffect(() => {
    setDispatchPlantId(plantId)
  }, [plantId])

  // Cargar fórmulas (de la planta elegida), clientes y camiones (compartidos) al abrir o cambiar de planta
  useEffect(() => {
    if (!open || !dispatchPlantId) return
    const load = async () => {
      const supabase = createClient()
      const [fRes, cRes, mRes] = await Promise.all([
        supabase
          .from("formulas")
          .select("*, formula_materials(id, quantity, materials(id, name, unit))")
          .eq("plant_id", dispatchPlantId)
          .order("code"),
        supabase.from("clients").select("id, name").neq("active", false).order("name"),
        supabase.from("mixers").select("*").eq("active", true).order("license_plate"),
      ])
      setDialogFormulas(fRes.data || [])
      setClients(cRes.data || [])
      setMixers(mRes.data || [])
    }
    load()
  }, [open, dispatchPlantId])

  // Fase 3: tipo de remito para el cliente y la obra elegidos (obra > cliente > respuesta del día de ese cliente)
  useEffect(() => {
    if (!open || isTestDispatch || !formData.client_id || !formData.construction_site_id) return
    let vivo = true
    createClient()
      .rpc("remito_tipo_para", { p_client_id: formData.client_id, p_site_id: formData.construction_site_id, p_fecha: formData.dispatch_date || null })
      .then(({ data, error }: any) => {
        if (!vivo) return
        if (error) { setTipoRes({ disponible: false, tipo: null, origen: null }); return }
        const tipo = data?.tipo === "R" || data?.tipo === "X" ? data.tipo : null
        setTipoRes({ disponible: true, tipo, origen: tipo ? data.origen : null })
        setRemitoTipo({ tipo, origen: tipo ? data.origen : null })
        setCambiandoTipo(false)
      })
    return () => { vivo = false }
  }, [open, isTestDispatch, formData.client_id, formData.construction_site_id, formData.dispatch_date])

  useEffect(() => {
    if (formData.client_id) {
      loadConstructionSites(formData.client_id)
    } else {
      setConstructionSites([])
      setFormData((prev) => ({ ...prev, construction_site_id: "" }))
    }
  }, [formData.client_id])

  useEffect(() => {
    if (open) {
      loadLastSandHumidity()
      cargarChoferes(createClient()).then(setChoferes)
    }
  }, [open])

  // Chofer por defecto según el camión, para el día elegido en el formulario
  useEffect(() => {
    if (!open || !formData.dispatch_date) return
    const [y, m, d] = formData.dispatch_date.split("-").map(Number)
    choferPorCamionDelDia(createClient(), new Date(y, m - 1, d)).then(setChoferPorCamion)
  }, [open, formData.dispatch_date])

  const hayChoferesActivos = choferes.some((c) => c.activo)

  // Al elegir una NP de áridos, las observaciones vienen precargadas (editables) si estaban vacías o eran de otra NP
  const elegirNpArido = useCallback((np: NpAridoVista | null) => {
    setNpArido(np)
    if (np) setFormData((prev) => (!prev.notes.trim() || prev.notes.startsWith("Venta NP") ? { ...prev, notes: MSJ_ARIDOS.observaciones(np.numero, np.cliente) } : prev))
  }, [])

  useEffect(() => {
    if (open && isTestDispatch && isManualEntry) {
      loadMaterials()
    }
  }, [open, isTestDispatch, isManualEntry])

  async function loadLastSandHumidity() {
    const supabase = createClient()
    const { data } = await supabase
      .from("dispatches")
      .select("sand_stockpile_humidity")
      .not("sand_stockpile_humidity", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .single()

    if (data?.sand_stockpile_humidity) {
      setFormData((prev) => ({
        ...prev,
        sand_stockpile_humidity: data.sand_stockpile_humidity.toString(),
      }))
    }
  }

  async function loadConstructionSites(clientId: string) {
    const supabase = createClient()
    const { data } = await supabase.from("construction_sites").select("*").eq("client_id", clientId).order("name")
    setConstructionSites(data || [])
  }

  async function loadMaterials() {
    const supabase = createClient()
    const { data } = await supabase.from("materials").select("id, name, unit").order("name")
    setMaterials(data || [])
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    console.log("[v0] Starting dispatch submit")
    setLoading(true)

    try {
      const supabase = createClient()

      if (isTestDispatch && !formData.notes.trim()) {
        toast.error("Las observaciones son obligatorias para el despacho por árido")
        setLoading(false)
        return
      }

      if (isTestDispatch && isManualEntry && npArido) {
        // Salida de áridos contra la NP: descuenta el stock (kg = t × 1000) y queda atada a la NP, en una transacción
        const renglones: { renglon_id: string; toneladas: number }[] = []
        let supera = false
        for (const r of npArido.renglones) {
          const t = toneladasTipeadas(tonsArido[r.id])
          if (t === null) continue
          if (Number.isNaN(t)) { toast.error(MSJ_ARIDOS.toneladas_mal(r.material)); setLoading(false); return }
          if (t > MAX_T_SALIDA) { toast.error(MSJ_ARIDOS.tope_camion(r.material)); setLoading(false); return }
          if (superaQueda(t, r.queda)) supera = true
          renglones.push({ renglon_id: r.id, toneladas: t })
        }
        if (!renglones.length) { toast.error(MSJ_ARIDOS.sin_toneladas); setLoading(false); return }
        if (supera && !window.confirm(MSJ_ARIDOS.confirmar_supera)) { setLoading(false); return }
        const datos = {
          np_id: npArido.id, plant_id: dispatchPlantId, fecha: formData.dispatch_date, patente: patenteArido.trim(), notes: formData.notes,
          // El usuario lo pone el servidor con la sesión
          created_by: formData.created_by || currentUserName(), renglones,
        }
        let r = await registrarSalidaArido({ ...datos, supera_confirmado: supera })
        // La base vio que supera (otra salida en el medio): se pide la confirmación y se reintenta
        if (!r.ok && r.supera && window.confirm(MSJ_ARIDOS.confirmar_supera)) r = await registrarSalidaArido({ ...datos, supera_confirmado: true })
        if (!r.ok) { if (!r.supera) toast.error(r.error); setLoading(false); return }
        const detalle = renglones.map((x) => `${tTxt(x.toneladas)} t de ${npArido.renglones.find((y) => y.id === x.renglon_id)?.material || ""}`).join(", ")
        toast.success(MSJ_ARIDOS.salida_ok(detalle, npArido.numero))
        setOpen(false)
        resetForm()
        if (onSuccess) onSuccess()
        router.refresh()
        setLoading(false)
        return
      }

      if (isTestDispatch && isManualEntry) {
        // Validate manual materials
        if (manualMaterials.length === 0) {
          toast.error("Debe agregar al menos un material")
          setLoading(false)
          return
        }
        // Toneladas: cada renglón con material y t > 0; más de MAX_T_SALIDA es casi seguro un error de unidad
        const malT = manualMaterials.find((m) => !m.material_id || !(toneladasTipeadas(m.t)! > 0))
        if (malT) {
          toast.error("Elegí el material y poné las toneladas (por ejemplo 28,5)")
          setLoading(false)
          return
        }
        if (manualMaterials.some((m) => (toneladasTipeadas(m.t) as number) > MAX_T_SALIDA)) {
          toast.error(`Más de ${MAX_T_SALIDA} t en una salida: revisá que sean toneladas, no kg`)
          setLoading(false)
          return
        }

        // Salida manual de materiales (sin despacho), en una sola transacción de la base.
        // Cada material se descuenta del stock de la planta elegida.
        const { error: manualError } = await supabase.rpc("registrar_despacho", {
          p: {
            plant_id: dispatchPlantId,
            is_test_dispatch: true,
            dispatch_date: `${formData.dispatch_date}T12:00:00-03:00`, // Argentina timezone
            notes: formData.notes,
            created_by: formData.created_by || currentUserName(),
            usuario: currentUserName(),
            materiales_manuales: manualMaterials.map((item) => ({
              material_id: item.material_id,
              quantity_kg: item.quantity_kg,
            })),
          },
        })
        if (manualError) throw manualError

        toast.success("Ingreso manual registrado exitosamente")
        setOpen(false)
        resetForm()
        if (onSuccess) onSuccess()
        router.refresh()
        setLoading(false)
        return
      }

      const selectedFormula = dialogFormulas.find((f) => f.id === formData.formula_id)
      console.log("[v0] Selected formula:", selectedFormula?.code)

      if (!selectedFormula) {
        toast.error("Debe seleccionar una fórmula")
        setLoading(false)
        return
      }

      const quantityM3 = Number.parseFloat(formData.quantity_m3)
      console.log("[v0] Quantity m3:", quantityM3)

      if (isNaN(quantityM3) || quantityM3 <= 0) {
        toast.error("La cantidad debe ser mayor a 0")
        setLoading(false)
        return
      }

      if (!isTestDispatch) {
        if (!formData.client_id) {
          toast.error("Debe seleccionar un cliente")
          setLoading(false)
          return
        }
        if (!formData.construction_site_id) {
          toast.error("Debe seleccionar una obra")
          setLoading(false)
          return
        }
      }

      if (formData.sample_taken && !formData.sample_number) {
        toast.error("Debe ingresar el número de muestra")
        setLoading(false)
        return
      }

      // Chofer obligatorio si salió un camión y hay choferes cargados
      if (!isTestDispatch && formData.mixer_id && hayChoferesActivos && !formData.chofer_id) {
        toast.error("Elegí el chofer")
        setLoading(false)
        return
      }

      // Fase 3: si nadie definió el tipo de remito, hay que contestar la pregunta
      if (!isTestDispatch && tipoRes.disponible && !remitoTipo.tipo) {
        toast.error("Contestá si el remito va con o sin factura")
        setLoading(false)
        return
      }

      // Todo el despacho en una sola transacción de la base (fase 0b): remito no repetido,
      // materiales de la fórmula en el stock de la planta elegida (con la humedad de la
      // Arena Fina), fibra, probetas (las crea el trigger de la base) y actividad.
      // Si algo falla no queda nada grabado.
      // Fibra (25/11): en kg por m³ y con tope (había 800 kg/m³ = 6.400 kg por camión)
      const errFibra = errorFibraKgM3(formData.fiber_kg_per_m3)
      if (errFibra) {
        toast.error(errFibra)
        setLoading(false)
        return
      }
      const fiberPerM3 = fibraKgM3(formData.fiber_kg_per_m3)
      const { data: result, error: dispatchError } = await supabase.rpc("registrar_despacho", {
        p: {
          plant_id: dispatchPlantId,
          formula_id: formData.formula_id,
          quantity_m3: quantityM3,
          remito: formData.remito,
          client_id: !isTestDispatch && formData.client_id ? formData.client_id : null,
          construction_site_id: !isTestDispatch && formData.construction_site_id ? formData.construction_site_id : null,
          mixer_id: formData.mixer_id || null,
          ...(!isTestDispatch && formData.chofer_id ? { chofer_id: formData.chofer_id } : {}),
          extra_water_liters: formData.extra_water_liters ? Number.parseFloat(formData.extra_water_liters) : null,
          sand_stockpile_humidity: formData.sand_stockpile_humidity
            ? Number.parseFloat(formData.sand_stockpile_humidity)
            : null,
          fiber_kg_per_m3: fiberPerM3 > 0 ? fiberPerM3 : 0,
          sample_taken: formData.sample_taken,
          sample_number: formData.sample_taken ? formData.sample_number : null,
          actual_slump_cm:
            formData.sample_taken && formData.actual_slump_cm ? Number.parseFloat(formData.actual_slump_cm) : null,
          dispatch_date: `${formData.dispatch_date}T12:00:00-03:00`, // Argentina timezone
          notes: formData.notes || null,
          is_test_dispatch: isTestDispatch,
          created_by: formData.created_by || currentUserName(),
          usuario: currentUserName(),
          // Fase 3: tipo de remito (si no va, la base lo resuelve o lo deduce del número)
          ...(!isTestDispatch && remitoTipo.tipo ? { remito_tipo: remitoTipo.tipo, remito_tipo_origen: remitoTipo.origen } : {}),
        },
      })

      if (dispatchError) throw dispatchError
      const dispatch = result as { id: string }
      toast.success(
        formData.sample_taken
          ? "Despacho registrado con 3 probetas (7d, 28d, 28d)"
          : "Despacho registrado y stock actualizado"
      )
      const resumen = {
        id: dispatch.id as string,
        remito: formData.remito,
        m3: quantityM3,
        cliente: clients.find((c) => c.id === formData.client_id)?.name || "",
        obra: "",
        patente: mixers.find((m) => m.id === formData.mixer_id)?.license_plate || "",
        chofer: choferes.find((c) => c.id === formData.chofer_id)?.nombre || "",
      }
      // Close dialog immediately - setLoading(false) AFTER setOpen(false) to avoid race condition
      setOpen(false)
      resetForm()
      setLoading(false)
      if (onSuccess) onSuccess(isTestDispatch ? undefined : resumen)
      router.refresh()
    } catch (error: any) {
      console.error("[v0] Error creating dispatch:", error)
      toast.error(error?.message || "Error al registrar el despacho")
      setLoading(false)
    }
  }

  const resetForm = () => {
    setRemitoTipo({ tipo: null, origen: null })
    setCambiandoTipo(false)
    setIsTestDispatch(false)
    setIsManualEntry(false)
    setManualMaterials([])
    setNpArido(null)
    setTonsArido({})
    setPatenteArido("")
    setChoferTocado(false)
    setFormData({
      formula_id: "",
      quantity_m3: "",
      remito: "",
      client_id: "",
      construction_site_id: "",
      mixer_id: "",
      chofer_id: "",
      extra_water_liters: "",
      sand_stockpile_humidity: "",
      sample_taken: false,
      sample_number: "",
      actual_slump_cm: "",
      fiber_kg_per_m3: "",
      dispatch_date: hoyLocal(), // no toISOString: después de las 21 h daba el día siguiente
      notes: "",
      created_by: "",
    })
  }

  const addManualMaterial = () => {
    setManualMaterials([...manualMaterials, { material_id: "", quantity_kg: 0, t: "" }])
  }

  const updateManualMaterial = (index: number, field: keyof ManualMaterialEntry, value: string | number) => {
    const updated = [...manualMaterials]
    updated[index] = { ...updated[index], [field]: value }
    setManualMaterials(updated)
  }

  const removeManualMaterial = (index: number) => {
    setManualMaterials(manualMaterials.filter((_, i) => i !== index))
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="mr-2 h-4 w-4" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[600px] flex flex-col max-h-[90vh]">
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <DialogHeader>
            <div className="flex items-center justify-between">
              <div>
                <DialogTitle>Registrar Despacho</DialogTitle>
                <DialogDescription>Complete los datos del despacho de hormigón</DialogDescription>
              </div>
              {/* Despacho por árido: permite cargar manualmente los materiales
                  despachados en vez de calcularlos desde la fórmula */}
              <label
                htmlFor="is_test_dispatch"
                className={cn(
                  "flex items-center gap-2 px-3 py-2 rounded-md border-2 cursor-pointer transition-colors select-none",
                  isTestDispatch
                    ? "bg-amber-500 border-amber-600 text-white hover:bg-amber-600"
                    : "bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/30 dark:text-amber-200",
                )}
              >
                <Checkbox
                  id="is_test_dispatch"
                  checked={isTestDispatch}
                  className={cn(isTestDispatch && "border-white data-[state=checked]:bg-white data-[state=checked]:text-amber-600")}
                  onCheckedChange={(checked) => {
                    setIsTestDispatch(checked as boolean)
                    // Despacho por árido = siempre ingreso manual de los áridos (09/12: el modo por fórmula se sacó)
                    setIsManualEntry(checked as boolean)
                    if (!checked) {
                      setManualMaterials([])
                      setNpArido(null)
                      setTonsArido({})
                    }
                    if (checked) {
                      setManualMaterials([{ material_id: "", quantity_kg: 0, t: "" }])
                      setFormData({
                        ...formData,
                        client_id: "",
                        construction_site_id: "",
                      })
                    }
                  }}
                />
                <Truck className="h-4 w-4" />
                <span className="text-sm font-semibold whitespace-nowrap">Despacho por árido</span>
              </label>
            </div>
          </DialogHeader>
          <div className="grid gap-4 py-4 overflow-y-auto flex-1">
            {plants.length > 1 && (
              <div className="grid gap-2">
                <Label>Planta *</Label>
                <Select
                  value={dispatchPlantId}
                  onValueChange={(v) => {
                    setDispatchPlantId(v)
                    setNpArido(null)
                    setTonsArido({})
                    setFormData((prev) => ({ ...prev, formula_id: "" }))
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccionar planta" />
                  </SelectTrigger>
                  <SelectContent>
                    {plants.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {isTestDispatch && (
              <p className="text-xs text-muted-foreground">
                Elegí los áridos y las toneladas que salieron. No se crea un despacho de hormigón: solo se descuenta el stock.
              </p>
            )}

            {!(isTestDispatch && isManualEntry) && (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="formula">Fórmula *</Label>
                    <FormulaCombobox
                      formulas={dialogFormulas}
                      value={formData.formula_id}
                      onChange={(value) => setFormData({ ...formData, formula_id: value })}
                    />
                  </div>

                  <div className="grid gap-2">
                    <Label htmlFor="sand_stockpile_humidity">Humedad acopio arena (%)</Label>
                    <Input
                      id="sand_stockpile_humidity"
                      type="number"
                      step="0.1"
                      placeholder="3.5"
                      value={formData.sand_stockpile_humidity}
                      onChange={(e) => setFormData({ ...formData, sand_stockpile_humidity: e.target.value })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="quantity_m3">Cantidad (m³) *</Label>
                    <Input
                      id="quantity_m3"
                      type="number"
                      step="0.01"
                      placeholder="10.5"
                      value={formData.quantity_m3}
                      onChange={(e) => setFormData({ ...formData, quantity_m3: e.target.value })}
                      required
                    />
                    {Number.parseFloat(formData.quantity_m3) > 12 && (
                      <p className="text-xs text-amber-600 font-medium">Supera los 12 m³ por camión. Podés continuar igual.</p>
                    )}
                  </div>

                  <div className="grid gap-2">
                    <Label htmlFor="remito">Remito {!isTestDispatch && "*"}</Label>
                    <Input
                      id="remito"
                      placeholder="R-001234"
                      value={formData.remito}
                      onChange={(e) => setFormData({ ...formData, remito: e.target.value })}
                      required={!isTestDispatch}
                    />
                  </div>
                </div>
                {/* Fase 3: tipo de remito, con la misma resolución y la misma pregunta que el despacho diario */}
                {!isTestDispatch && tipoRes.disponible && formData.client_id && formData.construction_site_id && (
                  tipoRes.tipo && !cambiandoTipo && remitoTipo.origen !== "pregunta" ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                      <span>
                        Remito <b>{remitoTipo.tipo}</b> · {remitoTipo.tipo === "R" ? "Con factura" : "Sin factura"}{" "}
                        <span className="text-muted-foreground">
                          — {remitoTipo.origen === "manual" ? "cambiado solo en este remito" : tipoRes.origen === "obra" ? "lo dice la obra" : tipoRes.origen === "cliente" ? "lo dice el cliente" : "se respondió hoy para este cliente"}
                        </span>
                      </span>
                      {puede("programacion", "editar") && remitoTipo.origen !== "manual" && (
                        <Button type="button" variant="outline" size="sm" onClick={() => setCambiandoTipo(true)}>Cambiar solo en este remito</Button>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg border-2 border-amber-500 bg-amber-50 px-3 py-2">
                      <p className="text-sm font-bold">¿Este remito va con o sin factura?</p>
                      <p className="text-xs text-muted-foreground">
                        {tipoRes.tipo ? "Cambia solo este remito. Queda en Actividad." : "No lo dice la obra ni el cliente. Lo que elijas vale para todos los despachos de hoy de este cliente."}
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        {(["R", "X"] as const).map((t) => (
                          <Button key={t} type="button" variant={remitoTipo.tipo === t && remitoTipo.origen !== tipoRes.origen ? "default" : "outline"} className="h-11 font-bold"
                            onClick={() => setRemitoTipo({ tipo: t, origen: tipoRes.tipo ? "manual" : "pregunta" })}>
                            {t === "R" ? "Con factura · R" : "Sin factura · X"}
                          </Button>
                        ))}
                      </div>
                      {cambiandoTipo && (
                        <button type="button" className="mt-1 text-xs underline" onClick={() => { setCambiandoTipo(false); setRemitoTipo({ tipo: tipoRes.tipo, origen: tipoRes.origen }) }}>No cambiar</button>
                      )}
                    </div>
                  )
                )}
              </>
            )}

            {isTestDispatch && isManualEntry && dispatchPlantId && (
              <NpAridosBloque
                plantId={dispatchPlantId}
                np={npArido}
                onElegir={elegirNpArido}
                toneladas={tonsArido}
                onToneladas={setTonsArido}
                patente={patenteArido}
                onPatente={setPatenteArido}
              />
            )}

            {isTestDispatch && isManualEntry && !npArido && (
              <div className="grid gap-3 p-4 border rounded-lg">
                <div className="flex items-center justify-between">
                  <Label className="font-medium">Materias Primas</Label>
                  <Button type="button" size="sm" onClick={addManualMaterial}>
                    <Plus className="h-4 w-4 mr-1" />
                    Agregar Material
                  </Button>
                </div>
                {manualMaterials.map((item, index) => (
                  <div key={index} className="grid grid-cols-[1fr,1fr,auto] gap-2 items-end">
                    <div className="grid gap-2">
                      <Label>Material *</Label>
                      <Select
                        value={item.material_id}
                        onValueChange={(value) => updateManualMaterial(index, "material_id", value)}
                        required
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Seleccionar" />
                        </SelectTrigger>
                        <SelectContent>
                          {materials.map((material) => (
                            <SelectItem key={material.id} value={material.id}>
                              {material.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-2">
                      <Label>Cantidad (toneladas) *</Label>
                      <Input
                        inputMode="decimal"
                        placeholder="Ej: 28,5"
                        value={item.t}
                        onChange={(e) => {
                          const updated = [...manualMaterials]
                          const t = toneladasTipeadas(e.target.value)
                          updated[index] = { ...updated[index], t: e.target.value, quantity_kg: t && t > 0 ? Math.round(t * 1000) : 0 }
                          setManualMaterials(updated)
                        }}
                        required
                      />
                      {(() => {
                        const t = toneladasTipeadas(item.t)
                        if (t === null) return null
                        if (!(t > 0)) return <p className="text-xs text-amber-600">Poné un número, por ejemplo 28,5</p>
                        return <p className="text-xs text-muted-foreground">= {Math.round(t * 1000).toLocaleString("es-AR")} kg{t > MAX_T_SALIDA ? " · ¿seguro? revisá que sean toneladas" : ""}</p>
                      })()}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeManualMaterial(index)}
                      disabled={manualMaterials.length === 1}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {!isTestDispatch && (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="mixer">Mixer</Label>
                  <div className="flex gap-2">
                    <Select
                      value={formData.mixer_id}
                      onValueChange={(value) =>
                        setFormData({
                          ...formData,
                          mixer_id: value,
                          chofer_id: choferTocado ? formData.chofer_id : (choferPorCamion[value] || ""),
                        })
                      }
                    >
                      <SelectTrigger className="flex-1">
                        <SelectValue placeholder="Seleccionar mixer" />
                      </SelectTrigger>
                      <SelectContent>
                        {mixers.map((mixer) => (
                          <SelectItem key={mixer.id} value={mixer.id}>
                            {mixer.license_plate} {mixer.brand ? `- ${mixer.brand}` : ""}
                          </SelectItem>
                        ))}
                        <SelectItem value="add_new" className="text-primary">
                          + Agregar nuevo mixer
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    {puede("flota", "cargar") && <AddMixerDialog
                      plantId={dispatchPlantId}
                      trigger={
                        <Button type="button" variant="outline" size="icon">
                          <Plus className="h-4 w-4" />
                        </Button>
                      }
                      onMixerAdded={(mixer) => {
                        setMixers([...mixers, mixer])
                        setFormData({ ...formData, mixer_id: mixer.id })
                      }}
                    />}
                  </div>
                </div>

                {/* Chofer, junto al mixer (fase 1) */}
                <ChoferSelect
                  choferes={choferes}
                  value={formData.chofer_id}
                  onChange={(v) => { setChoferTocado(true); setFormData((prev) => ({ ...prev, chofer_id: v })) }}
                  obligatorio={!!formData.mixer_id}
                />

                <div className="grid gap-2">
                  <Label htmlFor="client">Cliente *</Label>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      {/* Regla del 21/10/2026: busca en Rebucret y en Zomatik a la vez */}
                      <BuscadorCliente
                        value={formData.client_id}
                        etiqueta={clients.find((c: any) => c.id === formData.client_id)?.name}
                        plantId={dispatchPlantId}
                        onElegir={(c) => {
                          if (!clients.some((x: any) => x.id === c.id)) setClients([...clients, c as any])
                          setFormData({ ...formData, client_id: c.id })
                        }}
                      />
                    </div>
                    {puede("clientes", "cargar") && <AddClientDialog
                      plantId={dispatchPlantId}
                      trigger={
                        <Button type="button" variant="outline" size="icon">
                          <Plus className="h-4 w-4" />
                        </Button>
                      }
                      onClientAdded={(client) => {
                        if (!clients.some((c) => c.id === client.id)) setClients([...clients, client]) // "Traer de Zomatik" puede devolver uno que ya estaba
                        setFormData({ ...formData, client_id: client.id })
                      }}
                    />}
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="construction_site">Obra *</Label>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <SearchableSelect
                        items={constructionSites.map((s) => ({ id: s.id, label: s.name, hint: s.address || "" }))}
                        value={formData.construction_site_id}
                        onChange={(value) => setFormData({ ...formData, construction_site_id: value })}
                        disabled={!formData.client_id}
                        placeholder={formData.client_id ? "Escribí para buscar la obra..." : "Primero elegí un cliente"}
                        emptyText="No se encontró la obra"
                      />
                    </div>
                    {formData.client_id && puede("clientes", "cargar") && (
                      <AddConstructionSiteDialog
                        clientId={formData.client_id}
                        trigger={
                          <Button type="button" variant="outline" size="icon">
                            <Plus className="h-4 w-4" />
                          </Button>
                        }
                        onSiteAdded={(site) => {
                          setConstructionSites([...constructionSites, site])
                          setFormData({ ...formData, construction_site_id: site.id })
                        }}
                      />
                    )}
                  </div>
                </div>
              </>
            )}

            {!(isTestDispatch && isManualEntry) && (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="extra_water_liters">Agua extra en planta (L)</Label>
                  <Input
                    id="extra_water_liters"
                    type="number"
                    step="0.1"
                    placeholder="0"
                    value={formData.extra_water_liters}
                    onChange={(e) => setFormData({ ...formData, extra_water_liters: e.target.value })}
                  />
                </div>

                {/* Fibra: se carga por m³ y se muestra el total del camión */}
                <div className="grid gap-2">
                  <Label htmlFor="fiber_kg_per_m3">Fibra (kg por m³)</Label>
                  <div className="flex items-center gap-3">
                    <Input
                      id="fiber_kg_per_m3"
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="Dejar vacío si no lleva"
                      value={formData.fiber_kg_per_m3}
                      onChange={(e) => setFormData({ ...formData, fiber_kg_per_m3: e.target.value })}
                      className="flex-1"
                    />
                    {(() => {
                      const perM3 = fibraKgM3(formData.fiber_kg_per_m3)
                      const m3 = Number.parseFloat(formData.quantity_m3) || 0
                      const err = errorFibraKgM3(formData.fiber_kg_per_m3)
                      if (err) return <p className="text-xs font-medium text-destructive flex-1 leading-tight">{err}</p>
                      if (perM3 <= 0 || m3 <= 0) return null
                      return (
                        <p className="text-xs text-muted-foreground flex-1 leading-tight">
                          Lleva el camión:{" "}
                          <span className="font-semibold text-foreground">
                            {textoFibraCamion(perM3, m3)}
                          </span>
                          <br />
                          <span className="text-[11px]">{perM3} kg/m³ × {m3} m³</span>
                        </p>
                      )
                    })()}
                  </div>
                </div>

                <div className="grid gap-3 p-4 border rounded-lg">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="sample_taken"
                      checked={formData.sample_taken}
                      onCheckedChange={(checked) =>
                        setFormData({
                          ...formData,
                          sample_taken: checked as boolean,
                          sample_number: checked ? formData.sample_number : "",
                          actual_slump_cm: checked ? formData.actual_slump_cm : "",
                        })
                      }
                    />
                    <Label htmlFor="sample_taken" className="font-medium cursor-pointer">
                      ¿Se extrajo muestra?
                    </Label>
                  </div>

                  {formData.sample_taken && (
                    <div className="grid grid-cols-2 gap-4 mt-2">
                      <div className="grid gap-2">
                        <Label htmlFor="sample_number">Número de muestra *</Label>
                        <Input
                          id="sample_number"
                          placeholder="M-001"
                          value={formData.sample_number}
                          onChange={(e) => setFormData({ ...formData, sample_number: e.target.value })}
                          required={formData.sample_taken}
                        />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor="actual_slump_cm">Asentamiento real (cm)</Label>
                        <Input
                          id="actual_slump_cm"
                          type="number"
                          step="0.1"
                          placeholder="15"
                          value={formData.actual_slump_cm}
                          onChange={(e) => setFormData({ ...formData, actual_slump_cm: e.target.value })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="grid gap-2">
              <Label htmlFor="dispatch_date">Fecha *</Label>
              <Input
                id="dispatch_date"
                type="date"
                value={formData.dispatch_date}
                onChange={(e) => setFormData({ ...formData, dispatch_date: e.target.value })}
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="notes">Observaciones {isTestDispatch && "*"}</Label>
              <Textarea
                id="notes"
                placeholder={
                  isTestDispatch
                    ? "Observaciones obligatorias (indique el motivo del despacho por árido)"
                    : "Observaciones adicionales (opcional)"
                }
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={3}
                required={isTestDispatch}
              />
            </div>

            <UserSelector
              value={formData.created_by}
              onValueChange={(value) => setFormData({ ...formData, created_by: value })}
              label="Responsable"
              required
            />
          </div>
          <DialogFooter className="border-t pt-4 shrink-0">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading
                ? "Registrando..."
                : isTestDispatch && isManualEntry && npArido
                  ? "Registrar salida"
                  : isTestDispatch && isManualEntry
                  ? "Registrar Ingreso Manual"
                  : "Registrar Despacho"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
