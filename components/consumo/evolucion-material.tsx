"use client"

/**
 * Evolución de un material en el tiempo (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1), con el patrón de
 * stock-evolution-chart.tsx (ComposedChart de recharts).
 *   - Super: barras del real (cargado) y, aparte y en gris, del teórico (33S en la fórmula hasta el 03/11), una al lado
 *     de la otra (nunca apiladas: no se suman); línea de L/m³ de los camiones con super, su tendencia y el sugerido.
 *   - Resto: línea del consumo por m³ (seco, como la fórmula), su tendencia y la fórmula de hoy como referencia.
 */
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { decimalesPorM3, nf, type MaterialDisponible, type PuntoSerie, type Tendencia } from "@/lib/consumo/consumo"

const NOMBRES: Record<string, string> = {
  cantidad: "Real (cargado)",
  teorico: "Teórico por fórmula (hasta 03/11)",
  porM3: "Por m³",
  tendencia: "Tendencia",
  referencia: "Fórmula de hoy",
  sugeridoM3: "Sugerido",
}

export function EvolucionMaterial({ puntos, tendencia, material, alto = 230 }: { puntos: PuntoSerie[]; tendencia: Tendencia | null; material: MaterialDisponible; alto?: number }) {
  if (puntos.length === 0) return <div className="flex h-24 items-center justify-center text-sm text-muted-foreground">Sin datos en ese período.</div>
  const u = material.unidad
  const dec = decimalesPorM3(Math.max(...puntos.map((p) => p.porM3 ?? 0)))
  const hayTeorico = material.esSuper && puntos.some((p) => p.teorico > 0)
  const haySugerido = material.esSuper && puntos.some((p) => p.sugeridoM3 != null)
  const hayRef = !material.esSuper && puntos.some((p) => p.referencia != null)
  const formato = (v: number, nombre: string) => {
    const porM3 = nombre === "porM3" || nombre === "tendencia" || nombre === "referencia" || nombre === "sugeridoM3"
    return [`${nf(v, porM3 ? dec + 1 : 1)} ${porM3 ? `${u}/m³` : u}`, NOMBRES[nombre] || nombre]
  }
  return (
    <div>
      <ResponsiveContainer width="100%" height={alto}>
        <ComposedChart data={puntos} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="etiqueta" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          {material.esSuper && <YAxis yAxisId="total" tick={{ fontSize: 11 }} tickFormatter={(v) => `${nf(v, 0)} ${u}`} width={56} />}
          <YAxis yAxisId="m3" orientation={material.esSuper ? "right" : "left"} tick={{ fontSize: 11 }} tickFormatter={(v) => nf(v, dec)} width={48} domain={["auto", "auto"]} />
          <Tooltip formatter={formato as any} />
          <Legend formatter={(v: string) => NOMBRES[v] || v} wrapperStyle={{ fontSize: 11 }} />
          {material.esSuper && <Bar yAxisId="total" dataKey="cantidad" fill="#2563eb" opacity={0.75} radius={[3, 3, 0, 0]} />}
          {hayTeorico && <Bar yAxisId="total" dataKey="teorico" fill="#9ca3af" opacity={0.45} radius={[3, 3, 0, 0]} />}
          <Line yAxisId="m3" type="monotone" dataKey="porM3" stroke="#0f766e" strokeWidth={2} dot={{ r: 2 }} connectNulls />
          {tendencia && <Line yAxisId="m3" type="linear" dataKey="tendencia" stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="6 4" dot={false} connectNulls />}
          {hayRef && <Line yAxisId="m3" type="stepAfter" dataKey="referencia" stroke="#6b7280" strokeWidth={1.5} strokeDasharray="2 3" dot={false} connectNulls />}
          {haySugerido && <Line yAxisId="m3" type="stepAfter" dataKey="sugeridoM3" stroke="#6b7280" strokeWidth={1.5} strokeDasharray="2 3" dot={false} connectNulls />}
        </ComposedChart>
      </ResponsiveContainer>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Por m³: {material.esSuper ? `${u} por m³ de los camiones con super` : `${u} por m³ (seco, como la fórmula)`} · Tendencia: {tendencia ? tendencia.texto : "hacen falta 3 puntos o más"}
      </p>
    </div>
  )
}
