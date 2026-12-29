"use client"

import type React from "react"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Plus, X, Droplets } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { logCambio } from "@/lib/activity-log"
import { CampoMotivo, motivoValido } from "@/components/motivo"
import { usePermisos, currentUserName } from "@/lib/current-user"
import { CamposNombre, codigoDe, type ValorNombre } from "@/components/formulas/campos-nombre"
import { PARTES_VACIAS, interpretarNombre } from "@/lib/formulas-nombre"
import { materialRepetido } from "@/lib/pantallas"
import { MSJ_SUPER, SUPER_TOPE_L_M3, textoLitros } from "@/lib/super"

type Material = {
  id: string
  name: string
  unit: string
}

type FormulaMaterialInput = {
  id?: string
  material_id: string
  quantity: string
}

type FormulaMaterial = {
  id: string
  quantity: number
  materials: Material
}

type Formula = {
  id: string
  code: string
  name: string
  description: string | null
  yield_m3: number
  /** Super sugerido en L/m³ (spec 2026-12-28-super-programacion). No viene sin la migración 202612281300 */
  super_sugerido_m3?: number | null
  formula_materials: FormulaMaterial[]
}

export function EditFormulaDialog({
  formula,
  materials,
  open,
  onOpenChange,
  plantName = null,
}: {
  formula: Formula
  materials: Material[]
  open: boolean
  onOpenChange: (open: boolean) => void
  /** nombre de la planta: pone (CAN) / (HUD) en el código */
  plantName?: string | null
}) {
  const [loading, setLoading] = useState(false)
  const [motivo, setMotivo] = useState("") // fase 0c-1
  const { esGerencial } = usePermisos()
  // Nombre automático (22/10): las que no encajan quedan con nombre libre, que solo cambia un gerencial
  const [nombre, setNombre] = useState<ValorNombre>(() => {
    const partes = interpretarNombre(formula.code)
    return partes ? { modo: "partes", partes, libre: "" } : { modo: "libre", partes: PARTES_VACIAS, libre: formula.code }
  })
  // Si no se tocó el nombre, queda el código de hoy tal cual (renombrar es tocarlo o "Normalizar nombres")
  const [nombreTocado, setNombreTocado] = useState(false)
  const armado = codigoDe(nombre, plantName)
  const codigo = nombreTocado ? armado.codigo : formula.code
  const errorNombre = nombreTocado ? armado.error : null
  const [formData, setFormData] = useState({
    description: formula.description || "",
    yield_m3: formula.yield_m3.toString(),
  })
  // Super sugerido (L por m³): solo sugerencia, no va en la composición. Sin la columna en la base, el campo no aparece
  const conSuper = "super_sugerido_m3" in formula
  const [superSug, setSuperSug] = useState(formula.super_sugerido_m3 != null ? String(formula.super_sugerido_m3) : "")
  const superTexto = superSug.trim().replace(",", ".")
  const superNum = superTexto === "" ? null : Number(superTexto)
  const errorSuper = superNum != null && (!Number.isFinite(superNum) || superNum < 0 || superNum > SUPER_TOPE_L_M3) ? MSJ_SUPER.errorDosis : null
  const waterMaterial = formula.formula_materials.find((fm) => fm.materials.name.toLowerCase() === "agua")
  const [waterQuantity, setWaterQuantity] = useState(waterMaterial?.quantity.toString() || "0")
  const waterMaterialId = materials.find((m) => m.name.toLowerCase() === "agua")?.id || ""

  const otherFormulaMaterials = formula.formula_materials.filter((fm) => fm.materials.name.toLowerCase() !== "agua")
  const [formulaMaterials, setFormulaMaterials] = useState<FormulaMaterialInput[]>(
    otherFormulaMaterials.map((fm) => ({
      id: fm.id,
      material_id: fm.materials.id,
      quantity: fm.quantity.toString(),
    })),
  )
  const router = useRouter()
  const { toast } = useToast()

  const addMaterial = () => {
    setFormulaMaterials([...formulaMaterials, { material_id: "", quantity: "0" }])
  }

  const removeMaterial = (index: number) => {
    setFormulaMaterials(formulaMaterials.filter((_, i) => i !== index))
  }

  const updateMaterial = (index: number, field: keyof FormulaMaterialInput, value: string) => {
    const updated = [...formulaMaterials]
    updated[index][field] = value as never
    setFormulaMaterials(updated)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!motivoValido(motivo)) {
      toast({ variant: "destructive", title: "Falta el motivo", description: "Escribí por qué se cambia la fórmula." })
      return
    }
    if (errorNombre || !codigo) {
      toast({ variant: "destructive", title: "Falta el nombre", description: errorNombre || "Completá el nombre de la fórmula" })
      return
    }
    if (nombre.modo === "libre" && codigo !== formula.code && !esGerencial) {
      toast({ variant: "destructive", title: "Nombre libre", description: "Solo un gerencial puede poner o cambiar un nombre libre." })
      return
    }
    const nombreNuevo = codigo === formula.code ? formula.name : codigo
    if (conSuper && errorSuper) {
      toast({ variant: "destructive", title: "Revisá el super sugerido", description: errorSuper })
      return
    }

    if (formulaMaterials.length === 0) {
      toast({
        variant: "destructive",
        title: "Error",
        description: "Debes agregar al menos un material a la fórmula",
      })
      return
    }

    if (formulaMaterials.some((m) => !m.material_id || Number.parseFloat(m.quantity) <= 0)) {
      toast({
        variant: "destructive",
        title: "Error",
        description: "Todos los materiales deben tener un material seleccionado y una cantidad válida",
      })
      return
    }

    // El mismo material dos veces (o el agua elegida también abajo): la base rechaza la segunda fila y, como la
    // composición se borra antes de volver a grabarla, la fórmula quedaba sin materiales.
    const aguaVa = !!waterMaterialId && Number.parseFloat(waterQuantity) > 0
    const repetido = materialRepetido([...formulaMaterials.map((m) => m.material_id), ...(aguaVa ? [waterMaterialId] : [])])
    if (repetido) {
      toast({
        variant: "destructive",
        title: "Material repetido",
        description: `${materials.find((m) => m.id === repetido)?.name || "Un material"} está dos veces: dejalo una sola vez con la cantidad total.`,
      })
      return
    }

    setLoading(true)

    try {
      const supabase = createClient()

      // Update formula
      const { error: formulaError } = await supabase
        .from("formulas")
        .update({
          code: codigo,
          name: nombreNuevo,
          description: formData.description || null,
          yield_m3: Number.parseFloat(formData.yield_m3),
          updated_at: new Date().toISOString(),
          // Antes: el mail de Supabase Auth, que nadie usa (siempre quedaba vacío). Fase 0c-2: la persona en sesión
          updated_by: currentUserName(),
          ...(conSuper ? { super_sugerido_m3: superNum && superNum > 0 ? superNum : null } : {}),
        })
        .eq("id", formula.id)

      if (formulaError) {
        if ((formulaError as { code?: string }).code === "23505") throw new Error(`Ya existe ${codigo} en esta planta`)
        throw formulaError
      }

      // Delete existing formula materials
      const { error: deleteError } = await supabase.from("formula_materials").delete().eq("formula_id", formula.id)

      if (deleteError) throw deleteError

      const allMaterials = [...formulaMaterials]

      if (waterMaterialId && Number.parseFloat(waterQuantity) > 0) {
        allMaterials.push({
          material_id: waterMaterialId,
          quantity: waterQuantity,
        })
      }

      const { error: materialsError } = await supabase.from("formula_materials").insert(
        allMaterials.map((m) => ({
          formula_id: formula.id,
          material_id: m.material_id,
          quantity: Number.parseFloat(m.quantity),
        })),
      )

      if (materialsError) {
        // La composición vieja ya se borró: se vuelve a poner para no dejar la fórmula sin materiales (el despacho
        // con esa fórmula no descontaría stock).
        const { error: errorVuelta } = await supabase.from("formula_materials").insert(
          formula.formula_materials.map((fm) => ({ formula_id: formula.id, material_id: fm.materials.id, quantity: Number(fm.quantity) })),
        )
        throw new Error(
          errorVuelta
            ? `No se pudo grabar la composición y la fórmula quedó SIN materiales: avisá antes de despachar con ${codigo} (${materialsError.message})`
            : `No se pudo grabar la composición; quedó la de antes (${materialsError.message})`,
        )
      }

      // Fase 0c-1: Actividad con materiales y cantidades antes → después
      const nombreMat = (id: string) => materials.find((m) => m.id === id)?.name || "?"
      const antesMat: Record<string, unknown> = {}
      for (const fm of formula.formula_materials) antesMat[`mat:${fm.materials.name}`] = Number(fm.quantity)
      const despuesMat: Record<string, unknown> = {}
      for (const m of allMaterials) despuesMat[`mat:${nombreMat(m.material_id)}`] = Number.parseFloat(m.quantity)
      const claves = Array.from(new Set([...Object.keys(antesMat), ...Object.keys(despuesMat)]))
      for (const k of claves) {
        if (!(k in antesMat)) antesMat[k] = ""
        if (!(k in despuesMat)) despuesMat[k] = ""
      }
      await logCambio({
        entity: "formula",
        entityId: formula.id,
        reference: codigo,
        antes: {
          code: formula.code, name: formula.name, description: formula.description || "", yield_m3: Number(formula.yield_m3),
          ...(conSuper ? { super: formula.super_sugerido_m3 != null ? Number(formula.super_sugerido_m3) : "" } : {}),
          ...antesMat,
        },
        despues: {
          code: codigo, name: nombreNuevo, description: formData.description || "", yield_m3: Number.parseFloat(formData.yield_m3),
          ...(conSuper ? { super: superNum && superNum > 0 ? superNum : "" } : {}),
          ...despuesMat,
        },
        etiquetas: {
          code: "Código", name: "Nombre", description: "Descripción", yield_m3: "Rinde (m³)", ...(conSuper ? { super: "Super sugerido (L/m³)" } : {}),
          ...Object.fromEntries(claves.map((k) => [k, k.slice(4)])),
        },
        motivo: motivo.trim(),
      })

      toast({
        title: "Fórmula actualizada",
        description: `${codigo} se actualizó correctamente`,
      })

      onOpenChange(false)
      router.refresh()
    } catch (error) {
      console.error("Error saving formula:", error)
      toast({
        variant: "destructive",
        title: "Error",
        description: error instanceof Error ? error.message : "No se pudo actualizar la fórmula",
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Editar Fórmula</DialogTitle>
          <DialogDescription>Modifica la fórmula y su composición</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <CamposNombre
            valor={nombre}
            onChange={(v) => {
              setNombre(v)
              setNombreTocado(true)
            }}
            planta={plantName}
            permiteLibre={esGerencial}
            libreSoloLectura={nombre.modo === "libre" && !esGerencial}
            sinCambios={nombreTocado ? undefined : formula.code}
          />
          {codigo && codigo !== formula.code && (
            <p className="text-xs text-amber-800">Al guardar, el código pasa de {formula.code} a {codigo}.</p>
          )}
          <div className="space-y-2">
            <Label htmlFor="edit-yield">Rinde (m³)</Label>
            <Input
              id="edit-yield"
              type="number"
              step="0.001"
              value={formData.yield_m3}
              onChange={(e) => setFormData({ ...formData, yield_m3: e.target.value })}
              required
              className="w-32"
            />
          </div>
          {conSuper && (
            <div className="space-y-1">
              <Label htmlFor="edit-super" className="flex items-center gap-1">
                {MSJ_SUPER.campoFormula}
                <span className="cursor-help rounded-full border px-1.5 text-[11px] font-normal text-muted-foreground" title={MSJ_SUPER.ayudaFormula}>?</span>
              </Label>
              <div className="flex items-center gap-2">
                <Input id="edit-super" type="number" step="0.05" min="0" max={SUPER_TOPE_L_M3} value={superSug} onChange={(e) => setSuperSug(e.target.value)} placeholder="Sin dosis" className="w-32" />
                {errorSuper ? (
                  <span className="text-xs font-medium text-destructive">{errorSuper}</span>
                ) : superNum != null && superNum > 0 ? (
                  <span className="text-xs text-muted-foreground">un camión de 8 m³: {textoLitros(superNum * 8)} L sugeridos</span>
                ) : null}
              </div>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="edit-description">Descripción</Label>
            <Textarea
              id="edit-description"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={2}
            />
          </div>

          <div className="space-y-2 p-4 bg-blue-50 dark:bg-blue-950 rounded-lg border border-blue-200 dark:border-blue-800">
            <div className="flex items-center gap-2 mb-2">
              <Droplets className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              <Label htmlFor="water-quantity" className="text-base font-semibold">
                Cantidad de Agua (kg)
              </Label>
            </div>
            <Input
              id="water-quantity"
              type="number"
              step="0.1"
              value={waterQuantity}
              onChange={(e) => setWaterQuantity(e.target.value)}
              placeholder="Ej: 165"
              required
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label>Composición de Materiales</Label>
              <Button type="button" variant="outline" size="sm" onClick={addMaterial}>
                <Plus className="h-4 w-4 mr-1" />
                Agregar Material
              </Button>
            </div>

            <div className="space-y-2">
              {formulaMaterials.map((fm, index) => (
                <div key={index} className="flex gap-2 items-end">
                  <div className="flex-1 space-y-2">
                    <Label className="text-xs">Material</Label>
                    <Select
                      value={fm.material_id}
                      onValueChange={(value) => updateMaterial(index, "material_id", value)}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Seleccionar..." />
                      </SelectTrigger>
                      <SelectContent>
                        {materials
                          .filter((m) => m.name.toLowerCase() !== "agua")
                          .map((material) => (
                            <SelectItem key={material.id} value={material.id}>
                              {material.name} ({material.unit})
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="w-32 space-y-2">
                    <Label className="text-xs">Cantidad</Label>
                    <Input
                      type="number"
                      step="0.001"
                      value={fm.quantity}
                      onChange={(e) => updateMaterial(index, "quantity", e.target.value)}
                    />
                  </div>
                  <Button type="button" variant="ghost" size="sm" onClick={() => removeMaterial(index)}>
                    <X className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <CampoMotivo value={motivo} onChange={setMotivo} id="motivo-formula" ejemplo="Ej: se ajustó el cemento después del ensayo" />

          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading || !motivoValido(motivo)}>
              {loading ? "Guardando..." : "Guardar Cambios"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
