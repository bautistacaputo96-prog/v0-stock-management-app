"use client"

/**
 * Diálogo "Consumo · {obra}" (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1): todo lo que llevó el hormigón
 * de una obra, con la evolución por m³ de cada material, su tendencia y la fórmula de hoy (o el super sugerido) como
 * referencia. Vistas: "En el tiempo" (día, semana, mes o despacho) · "Por fórmula" · "Por mes".
 */
import { useMemo, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import {
  CLAVE_SUPER,
  MSJ_CONSUMO,
  decimalesPorM3,
  materialesDisponibles,
  nf,
  resumenMateriales,
  seriesEnElTiempo,
  tablaPorGrupo,
  type Agrupar,
} from "@/lib/consumo/consumo"
import { Ayuda, BarraFiltros, EstadoCarga, Pestanas, TablaConsumo, bajarExcel, fmtCantidad, useConsumo, useFiltrosConsumo, usePlantas } from "@/components/consumo/consumo-comun"
import { EvolucionMaterial } from "@/components/consumo/evolucion-material"

type Vista = "tiempo" | "formula" | "mes"
const VISTAS: [Vista, string][] = [
  ["tiempo", "En el tiempo"],
  ["formula", "Por fórmula"],
  ["mes", "Por mes"],
]

export function ConsumoObraDialog({
  open,
  onOpenChange,
  cliente,
  obra,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  cliente: { id: string; name: string }
  obra: { id: string; name: string } | null
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base">
            Consumo · {obra?.name || "Obra"} <span className="font-normal text-muted-foreground">({cliente.name})</span>
          </DialogTitle>
        </DialogHeader>
        {open && obra && <Contenido cliente={cliente} obra={obra} />}
      </DialogContent>
    </Dialog>
  )
}

function Contenido({ cliente, obra }: { cliente: { id: string; name: string }; obra: { id: string; name: string } }) {
  const plantas = usePlantas()
  const f = useFiltrosConsumo()
  const [vista, setVista] = useState<Vista>("tiempo")
  const [clave, setClave] = useState<string | null>(null)
  const agrupar: Agrupar = vista === "tiempo" ? f.verPor : vista === "formula" ? "formula" : "mes"
  const datos = useConsumo({ desde: f.rango.desde, hasta: f.rango.hasta, plantas: f.plantas, cliente: cliente.id, obra: obra.id, agrupar })

  // Pastillas: los materiales de la obra en el período (el super, solo si hubo)
  const materiales = useMemo(() => materialesDisponibles(datos.filas, false), [datos.filas])
  const material = materiales.find((m) => m.clave === clave) || materiales[0] || null
  const serie = useMemo(() => (material ? seriesEnElTiempo(datos.filas, material.clave, agrupar, material.unidad) : null), [datos.filas, material, agrupar])
  const tabla = useMemo(() => (material ? tablaPorGrupo(datos.filas, material.clave) : null), [datos.filas, material])
  const resumen = useMemo(() => (vista === "tiempo" ? resumenMateriales(datos.filas, agrupar) : []), [datos.filas, agrupar, vista])
  // Camiones de la obra cuyo pedido va con super y cuántos no tienen cargado lo agregado (spec super-programacion 2.6)
  const superTotal = useMemo(() => tablaPorGrupo(datos.filas, CLAVE_SUPER).total, [datos.filas])

  const titulo = vista === "formula" ? "Fórmula" : vista === "mes" ? "Mes" : ({ dia: "Día", semana: "Semana", mes: "Mes", despacho: "Despacho" } as Record<string, string>)[f.verPor] || "Período"
  const excel = () => bajarExcel(datos.filas, titulo, agrupar, `consumo_obra_${obra.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}_${f.rango.desde}_${f.rango.hasta}`)

  return (
    <div className="space-y-3">
      <BarraFiltros f={f} plantas={plantas} verPor={vista === "tiempo"} conDespacho onExcel={datos.estado === "ok" && datos.filas.length > 0 ? excel : undefined} cargando={datos.estado === "cargando"} />
      <Pestanas opciones={VISTAS} valor={vista} onCambio={setVista} />
      <EstadoCarga estado={datos.estado} vacio={datos.filas.length === 0} />
      {datos.filas.length > 0 && materiales.length === 0 && <p className="text-sm text-muted-foreground">Los despachos del período no tienen materiales cargados.</p>}
      {datos.filas.length > 0 && material && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {materiales.map((m) => (
              <button
                key={m.clave}
                type="button"
                onClick={() => setClave(m.clave)}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs",
                  m.clave === material.clave ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                )}
              >
                {m.nombre}
              </button>
            ))}
          </div>

          {superTotal.pedidoConSuper > 0 && (
            <p className={cn("text-xs", superTotal.sinCargar > 0 && "text-amber-700")}>
              Camiones con super: {superTotal.pedidoConSuper} · sin cargar: {superTotal.sinCargar} <Ayuda texto={MSJ_CONSUMO.sinCargar} />
            </p>
          )}
          {vista === "tiempo" && serie && (
            <>
              <div className="rounded-md border p-2">
                <p className="mb-1 text-xs font-semibold">
                  {material.nombre} · {material.unidad}/m³
                </p>
                <EvolucionMaterial puntos={serie.puntos} tendencia={serie.tendencia} material={material} alto={210} />
              </div>
              <div className="rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr className="text-left">
                      <th className="px-2 py-1.5 font-medium">Material</th>
                      <th className="px-2 py-1.5 text-right font-medium">Total</th>
                      <th className="px-2 py-1.5 text-right font-medium" title={MSJ_CONSUMO.porM3}>
                        Por m³ del período
                      </th>
                      <th className="px-2 py-1.5 font-medium text-muted-foreground" title={MSJ_CONSUMO.referencia}>
                        Referencia
                      </th>
                      <th className="px-2 py-1.5 font-medium">Tendencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumen.map((m) => {
                      const dec = decimalesPorM3(m.porM3 ?? m.referencia)
                      return (
                        <tr key={m.clave} className={cn("cursor-pointer border-t hover:bg-muted/40", m.clave === material.clave && "bg-muted/60")} onClick={() => setClave(m.clave)}>
                          <td className="px-2 py-1 font-medium">
                            {m.esSuper ? "Super (real)" : m.nombre}
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">
                            {fmtCantidad(m.cantidad)} {m.unidad}
                            {m.esSuper && m.teorico > 0 && (
                              <span className="ml-1 text-muted-foreground">
                                (teórico aparte: {fmtCantidad(m.teorico)} {m.unidad} <Ayuda texto={MSJ_CONSUMO.teorico} />)
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">
                            {nf(m.porM3, dec)} {m.unidad}
                            {m.aguaExtraM3 != null && m.aguaExtraM3 > 0 && <span className="text-muted-foreground"> (+{nf(m.aguaExtraM3, 1)} L extra)</span>}
                          </td>
                          <td className="px-2 py-1 text-muted-foreground">
                            {m.referencia == null ? "—" : `${m.esSuper ? "sugerido" : "fórmula hoy"} ${nf(m.referencia, dec)} ${m.unidad}`}
                          </td>
                          <td className={cn("px-2 py-1", m.tendencia?.sentido === "sube" && "text-amber-700", m.tendencia?.sentido === "baja" && "text-sky-700")}>
                            {m.tendencia ? m.tendencia.texto : <span className="text-muted-foreground">pocos datos</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {vista !== "tiempo" && tabla && (
            <TablaConsumo key={vista} filas={tabla.filas} total={tabla.total} material={material} tituloGrupo={titulo} agrupar={agrupar} />
          )}
        </>
      )}
    </div>
  )
}
