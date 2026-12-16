"use client"

/**
 * Cartel de opciones de la vista Día (docs/specs/2026-12-16-programacion-dia-camiones.md, 6.4).
 *
 * Sin camiones → aviso; todo bien → verde; si no, ámbar con la tabla Opción / Cómo queda cada pedido / botón: «la hora
 * pedida (así está)» y la mejor hora con «Usar HH:MM». Después de usarla: «Moviste X de HH:MM a HH:MM · Deshacer», sin
 * abrir opciones nuevas. Para probar con un camión más, «Alquilado» arriba. Los cálculos son de lib/reparto.ts
 * (opcionesHora).
 */
import { Button } from "@/components/ui/button"
import { aHora } from "@/lib/planificador"
import type { ComoQueda, Opciones } from "@/lib/reparto"
import { cn } from "@/lib/utils"

export const CHIP_ESTADO: Record<ComoQueda["estado"], string> = {
  verde: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  ambar: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  rojo: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100",
}
const CAJA_VERDE = "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
const CAJA_AMBAR = "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-50"
const hh = (m: number) => aHora(Math.round(m))

/** «obra A: termina 12:05 [sin esperas]» */
export function ListaComoQueda({ pedidos }: { pedidos: ComoQueda[] }) {
  return (
    <div className="space-y-0.5">
      {pedidos.map((x) => (
        <div key={x.id} className="flex items-center gap-1.5 flex-wrap">
          <span className="text-muted-foreground">{x.obra}:</span>
          <span>{x.fin != null ? `termina ${hh(x.fin)}` : "sin viajes"}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", CHIP_ESTADO[x.estado])}>{x.texto}</span>
        </div>
      ))}
    </div>
  )
}

export type Aplicada = { pedidoId: string; obra: string; antes: string; despues: string }

export function RepartoOpciones({ opciones, aplicada, comoQuedaAhora, calculando, guardadoManda, puedeUsar, onUsar, onDeshacer, onVerOpciones }: {
  opciones: Opciones | null
  /** La última opción usada: se muestra con «Deshacer» */
  aplicada: Aplicada | null
  /** Cómo queda cada pedido de la vista ahora (para el cartel de «Moviste…») */
  comoQuedaAhora: ComoQueda[]
  calculando?: boolean
  /** El día se ve como se guardó (D11): hay que tocar algo para ver opciones */
  guardadoManda?: boolean
  puedeUsar: (pedidoId: string) => boolean
  onUsar: (pedidoId: string, hora: string) => void
  onDeshacer: () => void
  onVerOpciones: () => void
}) {
  if (aplicada) {
    const malo = comoQuedaAhora.some((x) => x.estado !== "verde")
    return (
      <div className={cn("rounded-md border px-3 py-2 text-sm space-y-2", malo ? CAJA_AMBAR : CAJA_VERDE)}>
        <div className="flex items-center gap-2 flex-wrap">
          <span>Moviste <strong>{aplicada.obra}</strong> de {aplicada.antes} a {aplicada.despues}.</span>
          <Button size="sm" variant="outline" className="h-7 ml-auto" onClick={onDeshacer}>Deshacer</Button>
        </div>
        <div className="text-xs"><ListaComoQueda pedidos={comoQuedaAhora} /></div>
        {malo && <Button size="sm" variant="outline" className="h-7" onClick={onVerOpciones}>Ver opciones</Button>}
      </div>
    )
  }
  if (!opciones) {
    return calculando ? <p className="text-xs text-muted-foreground">Buscando opciones…</p> : null
  }
  const ojo = opciones.niSolo.length ? <p className="text-xs text-muted-foreground mt-1.5">Ojo: {opciones.niSolo.join(" ")}</p> : null
  if (opciones.sinCamiones) {
    return <div className={cn("rounded-md border px-3 py-2 text-sm", CAJA_AMBAR)}><strong>No hay camiones elegidos.</strong> Tocá arriba los camiones que trabajan hoy.</div>
  }
  if (opciones.bien) {
    return (
      <div className={cn("rounded-md border px-3 py-2 text-sm", CAJA_VERDE)}>
        ✓ Con estos camiones y horarios los pedidos no se pisan: cada uno sale como si estuviera solo{opciones.niSolo.length ? "" : ", a horario y antes de su corte"}.
        {ojo}
      </div>
    )
  }
  if (!opciones.otro) {
    return (
      <div className={cn("rounded-md border px-3 py-2 text-sm", CAJA_AMBAR)}>
        {guardadoManda
          ? "El día se ve como se guardó. Para ver opciones de horario, tocá «Ordenar el día» (rearma con lo que hay)."
          : `No hay otro pedido para mover. Sumá un camión (Alquilado, arriba) o mové la hora${opciones.conPrioridad.length ? ` de ${opciones.conPrioridad.join(", ")}` : " de algún pedido"}.`}
        {ojo}
      </div>
    )
  }
  const obra = opciones.filas[0]?.obra || ""
  return (
    <div className={cn("rounded-md border px-3 py-2 text-sm", CAJA_AMBAR)}>
      <p>
        <strong>Con estos camiones no se cumplen todos los pedidos a horario.</strong>{" "}
        {opciones.porPrio
          ? <>Para no perjudicar a <strong>{opciones.conPrioridad.join(", ") || "los de prioridad"}</strong> (prioridad), conviene mover <strong>{obra}</strong>.</>
          : <>El más perjudicado es <strong>{obra}</strong>.</>}{" "}
        Opciones, si podés cambiar su hora con el cliente (para probar con un camión más, tocá «Alquilado» arriba):
      </p>
      <div className="overflow-x-auto mt-2">
        <table className="w-full min-w-[480px] text-xs">
          <thead className="text-muted-foreground">
            <tr className="text-left"><th className="py-1 pr-2 font-medium">Opción</th><th className="py-1 pr-2 font-medium">Cómo queda cada pedido</th><th /></tr>
          </thead>
          <tbody>
            {opciones.filas.map((f) => (
              <tr key={f.hora} className="border-t border-amber-200 dark:border-amber-900 align-top">
                <td className="py-1.5 pr-2"><strong>{f.obra} {hh(f.hora)}</strong><span className="block text-muted-foreground">{f.texto}</span></td>
                <td className="py-1.5 pr-2"><ListaComoQueda pedidos={f.pedidos} /></td>
                <td className="py-1.5 text-right">
                  {f.actual
                    ? <span className="text-muted-foreground">así está</span>
                    : <Button size="sm" variant="outline" className="h-7" disabled={!puedeUsar(f.id)} title={!puedeUsar(f.id) ? "Solo lo cambia quien cargó el pedido o un gerencial" : undefined} onClick={() => onUsar(f.id, hh(f.hora))}>Usar {hh(f.hora)}</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ojo}
    </div>
  )
}
