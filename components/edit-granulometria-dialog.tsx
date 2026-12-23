"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { createClient } from "@/lib/supabase/client"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/hooks/use-toast"
import { Loader2, AlertCircle } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { logActivity } from "@/lib/activity-log"
import { CampoMotivo, motivoValido } from "@/components/motivo"

interface EditGranulometriaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  testId: string
  plants: Array<{ id: string; name: string }>
  onTestUpdated: () => void
  /** Fase 0c-1: corregir un ensayo ya cargado pide motivo; completar uno pendiente, no. */
  requiereMotivo?: boolean
}

const SIEVES = ['3/8"', "#4", "#8", "#16", "#30", "#50", "#100", "#200", "Pasa #200"]
const WET_SAMPLE_WEIGHT = 500

interface Material {
  id: string
  name: string
}

interface Supplier {
  id: string
  name: string
}

export function EditGranulometriaDialog({
  open,
  onOpenChange,
  testId,
  plants,
  onTestUpdated,
  requiereMotivo = true,
}: EditGranulometriaDialogProps) {
  const [loading, setLoading] = useState(false)
  const [motivo, setMotivo] = useState("")
  const [antes, setAntes] = useState<{ mf: number | null; remito: string; humedad: number | null }>({ mf: null, remito: "", humedad: null })
  const [loadingData, setLoadingData] = useState(true)
  const [materials, setMaterials] = useState<Material[]>([])
  const [allSuppliers, setAllSuppliers] = useState<Record<string, Supplier[]>>({})
  const [filteredSuppliers, setFilteredSuppliers] = useState<Supplier[]>([])
  const [moisturePercent, setMoisturePercent] = useState<number | null>(null)
  // Peso húmedo del ensayo: el que se cargó al darlo de alta (el alta deja poner cualquiera). Antes se forzaba 500 g
  // y al corregir cualquier dato se recalculaba la humedad con 500 (y si el seco pasaba de 500, quedaba en 0 %).
  const [pesoHumedoTxt, setPesoHumedoTxt] = useState<string>(String(WET_SAMPLE_WEIGHT))
  const pesoHumedo = Number.parseFloat(pesoHumedoTxt) || 0
  // Nombres guardados en el ensayo, para encontrar material y proveedor cuando el ensayo no trae sus ids
  const [nombres, setNombres] = useState<{ agregado: string; proveedor: string }>({ agregado: "", proveedor: "" })
  const [remitoError, setRemitoError] = useState<string>("")

  const [formData, setFormData] = useState({
    extraction_date: "",
    test_date: "",
    material_id: "",
    supplier_id: "",
    dry_weight_grams: "",
    remito: "",
    plant_id: "",
    comments: "",
  })

  const [sieveData, setSieveData] = useState<Record<string, string>>(
    SIEVES.reduce((acc, sieve) => ({ ...acc, [sieve]: "" }), {}),
  )

  // Load materials (solo los de la planta del ensayo: cada planta tiene su
  // propio registro de cada material, y sin filtrar aparecían duplicados)
  useEffect(() => {
    const loadMaterials = async () => {
      if (!formData.plant_id) return
      const supabase = createClient()
      const { data, error } = await supabase
        .from("materials")
        .select("id, name")
        .in("name", [
          "Arena Fina",
          "Arena Trituración 0/6",
          "Piedra Partida 6/12",
          "Piedra Partida 6/20",
          "Piedra Partida 10/30",
        ])
        .eq("plant_id", formData.plant_id)
        .order("name")

      if (!error && data) {
        setMaterials(data)
      }
    }

    loadMaterials()
  }, [formData.plant_id])

  // Load suppliers for each material
  useEffect(() => {
    const loadSuppliers = async () => {
      const supabase = createClient()
      const suppliersByMaterial: Record<string, Supplier[]> = {}

      for (const material of materials) {
        // Igual que en el alta: proveedores habilitados para el material,
        // más los que ya figuran en el historial de ingresos.
        const [{ data: linked }, { data: fromEntries }] = await Promise.all([
          supabase.from("material_suppliers").select("suppliers (id, name)").eq("material_id", material.id),
          supabase.from("stock_entries").select("suppliers (id, name)").eq("material_id", material.id),
        ])
        const data = [...(linked || []), ...(fromEntries || [])]
        const error = null

        if (!error && data) {
          const uniqueSuppliers = Array.from(
            new Map(
              data.filter((entry: any) => entry.suppliers).map((entry: any) => [entry.suppliers.id, entry.suppliers]),
            ).values(),
          ).sort((a: any, b: any) => a.name.localeCompare(b.name))
          suppliersByMaterial[material.id] = uniqueSuppliers
        }
      }

      setAllSuppliers(suppliersByMaterial)
    }

    if (materials.length > 0) {
      loadSuppliers()
    }
  }, [materials])

  // Load test data
  useEffect(() => {
    const loadTestData = async () => {
      if (!open || !testId) return

      setLoadingData(true)
      const supabase = createClient()

      // Load test data
      const { data: testData, error: testError } = await supabase
        .from("granulometria_tests")
        .select("*")
        .eq("id", testId)
        .single()

      if (testError) {
        console.error("Error loading test:", testError)
        toast({
          title: "Error",
          description: "No se pudo cargar el ensayo",
          variant: "destructive",
        })
        setLoadingData(false)
        return
      }

      // Load sieve results
      const { data: sieveResults, error: sieveError } = await supabase
        .from("granulometria_sieve_results")
        .select("*")
        .eq("test_id", testId)
        .order("id")

      if (sieveError) {
        console.error("Error loading sieve results:", sieveError)
      }

      // Material y proveedor: los ids del ensayo; si faltan, se buscan por nombre cuando carguen las listas (abajo)
      const materialId = testData.material_id || ""
      const supplierId = testData.supplier_id || ""
      setNombres({ agregado: testData.aggregate_type || "", proveedor: testData.provider || "" })

      // Tomamos solo la parte de fecha (YYYY-MM-DD) sin convertir a Date para evitar desfase de timezone
      const extractionDate = testData.extraction_date
        ? String(testData.extraction_date).split("T")[0]
        : new Date().toISOString().split("T")[0]
      const testDate = testData.test_date ? String(testData.test_date).split("T")[0] : ""

      setPesoHumedoTxt(String(Number(testData.sample_weight_grams) > 0 ? Number(testData.sample_weight_grams) : WET_SAMPLE_WEIGHT))
      setMotivo("")
      setAntes({ mf: testData.fineness_modulus ?? null, remito: testData.remito || "", humedad: testData.moisture_percent ?? null })
      setFormData({
        extraction_date: extractionDate,
        test_date: testDate,
        material_id: materialId,
        supplier_id: supplierId,
        dry_weight_grams: testData.dry_weight_grams?.toString() || "",
        remito: testData.remito || "",
        plant_id: testData.plant_id || "",
        comments: testData.comments || "",
      })

      // Set sieve data (empty for pending tests)
      const newSieveData: Record<string, string> = {}
      SIEVES.forEach(sieve => {
        const result = sieveResults?.find((r: any) => r.sieve_size === sieve)
        newSieveData[sieve] = result?.retained_grams?.toString() || ""
      })
      setSieveData(newSieveData)

      setLoadingData(false)
    }

    loadTestData()
  }, [open, testId])

  // Ensayos sin ids (los viejos): material y proveedor por nombre, sin pisar lo que se haya elegido
  useEffect(() => {
    if (!nombres.agregado || !materials.length) return
    const m = materials.find((x) => x.name === nombres.agregado)
    if (m) setFormData((f) => (f.material_id ? f : { ...f, material_id: m.id }))
  }, [materials, nombres.agregado])
  useEffect(() => {
    if (!nombres.proveedor || !formData.material_id) return
    const sup = (allSuppliers[formData.material_id] || []).find((x) => x.name === nombres.proveedor)
    if (sup) setFormData((f) => (f.supplier_id ? f : { ...f, supplier_id: sup.id }))
  }, [allSuppliers, formData.material_id, nombres.proveedor])

  // Update filtered suppliers when material changes
  useEffect(() => {
    if (formData.material_id) {
      setFilteredSuppliers(allSuppliers[formData.material_id] || [])
    } else {
      setFilteredSuppliers([])
    }
  }, [formData.material_id, allSuppliers])

  // Calculate moisture percentage
  useEffect(() => {
    const dryWeight = Number.parseFloat(formData.dry_weight_grams)
    if (dryWeight && dryWeight > 0 && dryWeight < pesoHumedo) {
      const moisture = ((pesoHumedo - dryWeight) / dryWeight) * 100
      setMoisturePercent(moisture)
    } else {
      setMoisturePercent(null)
    }
  }, [formData.dry_weight_grams, pesoHumedo])

  const handleSieveChange = (sieve: string, value: string) => {
    setSieveData((prev) => ({ ...prev, [sieve]: value }))
  }

  const validateRemito = async (remito: string, materialId: string): Promise<boolean> => {
    if (!remito || !materialId) return true

    const supabase = createClient()
    const { data, error } = await supabase
      .from("stock_entries")
      .select("id, remito")
      .eq("material_id", materialId)
      .eq("remito", remito)
      .limit(1)

    if (error) {
      console.error("Error validating remito:", error)
      return false
    }

    return data && data.length > 0
  }

  const calculateResults = () => {
    const dryWeight = Number.parseFloat(formData.dry_weight_grams)
    if (!dryWeight || dryWeight === 0) return []

    const results: any[] = []
    let cumulativeRetained = 0

    SIEVES.forEach((sieve) => {
      const retainedGrams = Number.parseFloat(sieveData[sieve]) || 0
      cumulativeRetained += retainedGrams

      const percentRetained = (retainedGrams / dryWeight) * 100
      const percentRetainedCumulative = (cumulativeRetained / dryWeight) * 100
      const percentPassing = 100 - percentRetainedCumulative

      results.push({
        sieve_size: sieve,
        retained_grams: retainedGrams,
        retained_cumulative_grams: cumulativeRetained,
        percent_retained: percentRetained,
        percent_retained_cumulative: percentRetainedCumulative,
        percent_passing: percentPassing,
      })
    })

    return results
  }

  const calculateFinenessModulus = (results: any[]) => {
    // MF = sum of cumulative % retained on sieves #4, #8, #16, #30, #50, #100 divided by 100
    const mfSieves = ["#4", "#8", "#16", "#30", "#50", "#100"]
    let sum = 0
    results.forEach((result) => {
      if (mfSieves.includes(result.sieve_size)) {
        sum += result.percent_retained_cumulative
      }
    })
    return sum / 100
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (requiereMotivo && !motivoValido(motivo)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué se corrige el ensayo.", variant: "destructive" })
      return
    }
    setLoading(true)
    setRemitoError("")

    try {
      if (!formData.material_id || !formData.supplier_id || !formData.dry_weight_grams || !formData.remito) {
        toast({
          title: "Error",
          description: "Todos los campos son obligatorios",
          variant: "destructive",
        })
        setLoading(false)
        return
      }

      const isValidRemito = await validateRemito(formData.remito, formData.material_id)
      if (!isValidRemito) {
        setRemitoError("No hay un remito asociado a ese agregado")
        toast({
          title: "Error",
          description: "No hay un remito asociado a ese agregado",
          variant: "destructive",
        })
        setLoading(false)
        return
      }

      const supabase = createClient()
      const dryWeight = Number.parseFloat(formData.dry_weight_grams)

      if (!dryWeight) {
        toast({
          title: "Error",
          description: "Debe ingresar el peso de muestra seca",
          variant: "destructive",
        })
        setLoading(false)
        return
      }

      if (!(pesoHumedo > 0) || dryWeight > pesoHumedo) {
        toast({
          title: "Revisá los pesos",
          description: `El peso seco (${dryWeight} g) no puede ser mayor que el peso húmedo (${pesoHumedo || "-"} g).`,
          variant: "destructive",
        })
        setLoading(false)
        return
      }

      const moisture = moisturePercent || 0
      const results = calculateResults()
      const finenessModulus = calculateFinenessModulus(results)

      const selectedMaterial = materials.find((m) => m.id === formData.material_id)
      const selectedSupplier = filteredSuppliers.find((s) => s.id === formData.supplier_id)

      // Guardamos las fechas como YYYY-MM-DD puro (la columna es tipo date) para evitar desfase de timezone
      const { error: testError } = await supabase
        .from("granulometria_tests")
        .update({
          extraction_date: formData.extraction_date,
          test_date: formData.test_date || null,
          provider: selectedSupplier?.name || "",
          aggregate_type: selectedMaterial?.name || "",
          sample_weight_grams: pesoHumedo,
          dry_weight_grams: dryWeight,
          moisture_percent: moisture,
          fineness_modulus: finenessModulus,
          remito: formData.remito,
          plant_id: formData.plant_id,
          comments: formData.comments || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", testId)

      if (testError) throw testError

      await supabase.from("granulometria_sieve_results").delete().eq("test_id", testId)

      const sieveResults = results.map((result) => ({
        test_id: testId,
        ...result,
      }))

      const { error: sieveError } = await supabase.from("granulometria_sieve_results").insert(sieveResults)

      if (sieveError) throw sieveError

      toast({
        title: "Ensayo actualizado",
        description: `Módulo de finura: ${finenessModulus.toFixed(2)} MF`,
      })
      logActivity({
        action: antes.mf == null ? "crear" : "editar",
        entity: "granulometria",
        entityId: testId,
        reference: formData.remito || null,
        plantId: formData.plant_id || null,
        details: {
          Agregado: selectedMaterial?.name || "-",
          Proveedor: selectedSupplier?.name || "-",
          ...(antes.mf == null
            ? { "Módulo de finura": Math.round(finenessModulus * 100) / 100, Origen: "resultado de un ensayo pendiente" }
            : { "Módulo de finura": `${antes.mf} → ${Math.round(finenessModulus * 100) / 100}`, Humedad: `${antes.humedad ?? "-"} → ${moisture}` }),
          ...(antes.remito && antes.remito !== formData.remito ? { Remito: `${antes.remito} → ${formData.remito}` } : {}),
          ...(requiereMotivo ? { Motivo: motivo.trim() } : {}),
        },
      })

      onTestUpdated()
      onOpenChange(false)
    } catch (error) {
      console.error("Error updating test:", error)
      toast({
        title: "Error",
        description: "No se pudo actualizar el ensayo",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  if (loadingData) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle className="sr-only">Cargando ensayo</DialogTitle>
          <div className="flex items-center justify-center p-8">
            <Loader2 className="h-8 w-8 animate-spin" />
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {!formData.dry_weight_grams ? "Completar Ensayo de Granulometria" : "Editar Ensayo de Granulometria"}
          </DialogTitle>
          <DialogDescription>
            {!formData.dry_weight_grams 
              ? "Complete los datos del ensayo pendiente ingresando el peso de muestra seca y los pesos retenidos en cada tamiz"
              : "Modifique los datos del ensayo y los pesos retenidos en cada tamiz"
            }
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="extraction_date">Fecha de Extracción *</Label>
              <Input
                id="extraction_date"
                type="date"
                value={formData.extraction_date}
                onChange={(e) => setFormData({ ...formData, extraction_date: e.target.value })}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="test_date">Fecha de Ensayo</Label>
              <Input
                id="test_date"
                type="date"
                value={formData.test_date}
                onChange={(e) => setFormData({ ...formData, test_date: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="plant_id">Planta *</Label>
              <Select
                value={formData.plant_id}
                onValueChange={(value) => setFormData({ ...formData, plant_id: value })}
                required
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {plants.map((plant) => (
                    <SelectItem key={plant.id} value={plant.id}>
                      {plant.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="material_id">Tipo de Agregado *</Label>
              <Select
                value={formData.material_id}
                onValueChange={(value) => setFormData({ ...formData, material_id: value })}
                required
              >
                <SelectTrigger>
                  <SelectValue placeholder="Seleccione un agregado" />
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

            <div className="space-y-2">
              <Label htmlFor="supplier_id">Proveedor *</Label>
              <Select
                value={formData.supplier_id}
                onValueChange={(value) => setFormData({ ...formData, supplier_id: value })}
                disabled={!formData.material_id}
                required
              >
                <SelectTrigger>
                  <SelectValue placeholder="Seleccione un proveedor" />
                </SelectTrigger>
                <SelectContent>
                  {filteredSuppliers.map((supplier) => (
                    <SelectItem key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sample_weight">Peso Muestra Humeda (g) *</Label>
              <Input
                id="sample_weight"
                type="number"
                step="0.01"
                value={pesoHumedoTxt}
                onChange={(e) => setPesoHumedoTxt(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="dry_weight">Peso Muestra Seca (g) *</Label>
              <Input
                id="dry_weight"
                type="number"
                step="0.01"
                value={formData.dry_weight_grams}
                onChange={(e) => setFormData({ ...formData, dry_weight_grams: e.target.value })}
                placeholder="Ej: 475"
                required
              />
              {Number.parseFloat(formData.dry_weight_grams) > pesoHumedo && (
                <p className="text-sm text-destructive">El peso seco no puede ser mayor que el húmedo.</p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Humedad %</Label>
              <div className="h-10 flex items-center px-3 rounded-md border bg-muted text-sm">
                {moisturePercent !== null ? `${moisturePercent.toFixed(2)}%` : "-"}
              </div>
            </div>

            <div className="space-y-2 col-span-2">
              <Label htmlFor="remito">Número de Remito *</Label>
              <Input
                id="remito"
                value={formData.remito}
                onChange={(e) => {
                  setFormData({ ...formData, remito: e.target.value })
                  setRemitoError("")
                }}
                required
                className={remitoError ? "border-destructive" : ""}
              />
              {remitoError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{remitoError}</AlertDescription>
                </Alert>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label>Análisis Granulométrico - Retenido en cada tamiz (g) *</Label>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50">
                    <TableHead className="font-semibold">Tamiz</TableHead>
                    <TableHead className="font-semibold">Retenido (g)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {SIEVES.map((sieve) => (
                    <TableRow key={sieve}>
                      <TableCell className="font-medium">{sieve}</TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          step="0.01"
                          value={sieveData[sieve]}
                          onChange={(e) => handleSieveChange(sieve, e.target.value)}
                          className="h-9"
                          required
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="comments">Observaciones</Label>
            <Textarea
              id="comments"
              value={formData.comments}
              onChange={(e) => setFormData({ ...formData, comments: e.target.value })}
              rows={3}
            />
          </div>

          {requiereMotivo && <CampoMotivo value={motivo} onChange={setMotivo} id="motivo-granulometria" ejemplo="Ej: se pesó mal el tamiz #30" />}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading || (requiereMotivo && !motivoValido(motivo))}>
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Actualizar Ensayo
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
