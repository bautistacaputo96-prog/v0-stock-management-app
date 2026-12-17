"use client"

/**
 * «Lo que pasó ese día» (docs/specs/2026-12-17-dia-camiones-practica.md, 5.3 y 6.3): en la práctica con el día real,
 * por pedido, los horarios de ese día (del archivo, no se recalculan) al lado de lo que propone el sistema ahora (cambia
 * cuando se toca algo abajo). Sin lecturas ni escrituras.
 */
import { useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { ChevronDown, ChevronRight, CircleHelp } from "lucide-react"
import { filasLoQuePaso, type DiaReal, type LlegadaLoQuePaso } from "@/lib/reparto-practica"
import type { VistaDia } from "@/lib/reparto-dia"
import { cn } from "@/lib/utils"

function Llegada({ x }: { x: LlegadaLoQuePaso }) {
  if (!x.hora) return <span className="text-muted-foreground">{x.texto}</span>
  return (
    <span className="tabular-nums">
      {x.hora}{" "}
      <span className={cn("text-[11px]", x.tarde ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400")}>
        ({x.tarde ? `${x.tarde} min tarde` : "a horario"})
      </span>
    </span>
  )
}

export function PracticaLoQuePaso({ dia, vista }: { dia: DiaReal; vista: VistaDia | null }) {
  const [abierto, setAbierto] = useState(true)
  const [ayuda, setAyuda] = useState(false)
  const { filas, resumen } = filasLoQuePaso(dia, vista)
  return (
    <Card>
      <CardContent className="p-3 sm:p-4 space-y-2">
        <p className="text-sm font-medium flex items-center gap-1.5">
          <button type="button" className="inline-flex items-center gap-1" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
            {abierto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Lo que pasó ese día
          </button>
          <button type="button" className="text-muted-foreground hover:text-foreground" title="Qué es esto" aria-label="Qué es esto" onClick={() => setAyuda(!ayuda)}><CircleHelp className="h-4 w-4" /></button>
        </p>
        {ayuda && <p className="text-xs text-muted-foreground rounded-md bg-muted/50 px-3 py-2">Son los horarios reales de ese día. La columna “Con el sistema” cambia cuando tocás algo abajo.</p>}
        {abierto && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-xs">
                <thead className="text-muted-foreground">
                  <tr className="text-left">
                    <th className="py-1 pr-2 font-medium">Obra</th>
                    <th className="py-1 pr-2 font-medium">Planta</th>
                    <th className="py-1 pr-2 font-medium">Pidió</th>
                    <th className="py-1 pr-2 font-medium">Ese día: 1.er camión</th>
                    <th className="py-1 pr-2 font-medium">Ese día: terminó</th>
                    <th className="py-1 pr-2 font-medium">Con el sistema: 1.er camión</th>
                    <th className="py-1 font-medium">Con el sistema: termina</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr key={f.id} className="border-t align-top">
                      <td className="py-1.5 pr-2">
                        <strong>{f.obra}</strong>
                        {f.vueltaReal != null && <span className="block text-[11px] text-muted-foreground">vuelta real ~{f.vueltaReal} min</span>}
                      </td>
                      <td className="py-1.5 pr-2">{f.planta}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{f.pidio}</td>
                      <td className="py-1.5 pr-2"><Llegada x={f.real.llegada} /></td>
                      <td className="py-1.5 pr-2 tabular-nums">{f.real.fin ?? "—"}</td>
                      <td className="py-1.5 pr-2 bg-muted/40"><Llegada x={f.sistema.llegada} /></td>
                      <td className="py-1.5 tabular-nums bg-muted/40">{f.sistema.fin ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-xs space-y-0.5">
              {resumen.map((t, i) => <p key={i} className={i === 0 ? "text-muted-foreground" : "font-medium"}>{t}</p>)}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
