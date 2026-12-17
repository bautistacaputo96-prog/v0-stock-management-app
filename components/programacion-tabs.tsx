"use client"

/**
 * Programación: el calendario semanal de siempre y la vista del día que ordena los camiones.
 * Abajo de la vista Semana, el bloque "Acopios" (proyectos de Zomatik, solo lectura: etapa Z0). La vista Día muestra
 * solo el día de camiones (17/12: Bautista no quiere ver ahí acopios ni NP con saldo).
 */
import { useState, useEffect } from "react"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CalendarDays, CalendarClock } from "lucide-react"
import { DispatchScheduling } from "@/components/dispatch-scheduling"
import { ProgramacionDia } from "@/components/programacion-dia"
import { AcopiosBloque } from "@/components/zomatik/acopios-bloque"

type Plant = { id: string; name: string }

export function ProgramacionTabs({ plants }: { plants: Plant[] }) {
  const [vista, setVista] = useState<"semana" | "dia">("semana")
  // Link del mail: /programacion?vista=dia&fecha=AAAA-MM-DD abre la vista Día en esa fecha (gana a la vista guardada)
  const [fecha, setFecha] = useState<string | null>(null)
  useEffect(() => {
    let desdeLink = false
    try {
      const q = new URLSearchParams(window.location.search)
      const f = q.get("fecha")
      if (f && /^\d{4}-\d{2}-\d{2}$/.test(f)) setFecha(f)
      if (q.get("vista") === "dia") { setVista("dia"); desdeLink = true }
    } catch {}
    if (!desdeLink) try { const v = localStorage.getItem("programacion-vista"); if (v === "dia" || v === "semana") setVista(v) } catch {}
  }, [])
  const cambiar = (v: string) => { setVista(v as any); try { localStorage.setItem("programacion-vista", v) } catch {} }
  return (
    <div className="space-y-4">
      <Tabs value={vista} onValueChange={cambiar}>
        <TabsList>
          <TabsTrigger value="semana" className="gap-1.5"><CalendarDays className="h-4 w-4" /> Semana</TabsTrigger>
          <TabsTrigger value="dia" className="gap-1.5"><CalendarClock className="h-4 w-4" /> Día · ordenar camiones</TabsTrigger>
        </TabsList>
      </Tabs>
      {vista === "semana" ? <DispatchScheduling plants={plants as any} /> : <ProgramacionDia key={fecha || "manana"} plants={plants} fechaInicial={fecha} />}
      {vista === "semana" && <AcopiosBloque />}
    </div>
  )
}
