"use client"
/**
 * «NP esperando vínculo con Zomatik» en Programación (10/12/2026, docs/specs/2026-12-10-formula-sin-articulo.md, B.4):
 * los pedidos cuya NP quedó en "error" porque falta vincular el cliente o la fórmula. No es un estado de la base: la lista
 * la arma el servidor (`npEsperandoVinculo`). Por fila:
 *   - Vincular: el mismo cartel del menú ⋯ (`alTerminar: "generar"`): al terminar, la NP se genera en el momento;
 *   - Generar NP ahora: si ya está vinculado (por ejemplo, por un script o en Vínculos);
 *   - Fecha pasada: no sale sola (pudo hacerse a mano): solo «Generar NP ahora».
 * Patrón de np-saldos.tsx. Sin filas, no se muestra.
 */
import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { cargarNpEsperando, generarNpAhora } from "@/lib/zomatik/np-cliente"
import { VincularCartel } from "@/components/zomatik/vincular-cartel"
import type { NpEsperando as Fila } from "@/lib/zomatik/vincular-servidor"

const ddmm = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`
const FALTA: Record<NonNullable<Fila["falta"]>, string> = {
  cliente: "falta el cliente",
  formula: "falta el artículo",
  articulo_sin_codigo_sistema: "el artículo no tiene código de sistema (lo corrige un gerencial en Vínculos)",
}

export function NpEsperando({ visible, plantId, puedeVincular, puedeOtraPlanta, recargarCon, onCambio, onVinculado }: {
  /** Alguna planta con la llave prendida */
  visible: boolean
  /** Filtro de planta de Programación ("all" = todas) */
  plantId: string
  /** programacion.cargar o editar: Vincular y Generar NP ahora */
  puedeVincular: boolean
  /** programacion.editar o gerencial: elegir el artículo de la otra planta */
  puedeOtraPlanta: boolean
  /** Cambia cuando se guardó o canceló un pedido (para volver a leer) */
  recargarCon?: unknown
  /** Se vinculó o se generó una NP: la pantalla de atrás vuelve a leer los chips */
  onCambio?: () => void
  /** Se vinculó un cliente o una fórmula: la pantalla de atrás lo actualiza en memoria */
  onVinculado?: (tipo: "cliente" | "formula", id: string, codigo: number) => void
}) {
  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [trabajando, setTrabajando] = useState<string | null>(null)
  const [msg, setMsg] = useState<Record<string, { texto: string; ok: boolean }>>({})
  const [vincular, setVincular] = useState<Fila | null>(null)
  const cargar = useCallback(async () => setFilas(await cargarNpEsperando(plantId)), [plantId])
  useEffect(() => {
    if (visible) cargar()
  }, [visible, cargar, recargarCon])
  if (!visible) return null
  const lista = filas || []

  async function generar(x: Fila) {
    // Fecha pasada: pudo hacerse a mano en Zomatik; generarla otra vez duplicaría la NP
    if (x.fecha_pasada && !window.confirm(`El pedido es del ${ddmm(x.fecha)}. ¿No se hizo a mano en Zomatik? Si ya está hecha, no la generes.`)) return
    setTrabajando(x.pedido_id)
    const r = await generarNpAhora(x.pedido_id)
    setMsg((m) => ({ ...m, [x.pedido_id]: { texto: r.texto, ok: r.ok } }))
    setTrabajando(null)
    cargar()
    onCambio?.()
  }

  return (
    <>
      {lista.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50/40 px-3 py-2">
          <div className="mb-1 flex items-center gap-2">
            <h3 className="text-sm font-semibold">NP esperando vínculo con Zomatik ({lista.length})</h3>
            <span className="cursor-help text-xs text-muted-foreground" title="El pedido está guardado. Cuando se vincula, la NP sale sola en los próximos 10 minutos.">(?)</span>
          </div>
          <div className="divide-y text-xs">
            {lista.map((x) => {
              const m = msg[x.pedido_id]
              const soloGenerar = x.fecha_pasada || x.falta === null
              return (
                <div key={x.pedido_id} className="flex flex-wrap items-center gap-2 py-1">
                  {x.fecha_pasada && <span className="rounded bg-muted px-1">fecha pasada</span>}
                  <span className="min-w-0 flex-1 truncate">
                    {[ddmm(x.fecha), x.planta, x.cliente, x.formula, x.falta ? FALTA[x.falta] : "ya está vinculado"].filter(Boolean).join(" · ")}
                    {m && <span className={cn("block", m.ok ? "text-green-800" : "text-red-700")}>{m.texto}</span>}
                  </span>
                  {puedeVincular && !soloGenerar && x.falta !== "articulo_sin_codigo_sistema" && (
                    <Button size="sm" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => setVincular(x)}>Vincular</Button>
                  )}
                  {puedeVincular && soloGenerar && (
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => generar(x)}>
                      {trabajando === x.pedido_id ? "Generando…" : "Generar NP ahora"}
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {vincular && (
        <VincularCartel
          open
          clientId={vincular.client_id}
          formulaId={vincular.formula_id}
          plantId={vincular.plant_id}
          pedidoId={vincular.pedido_id}
          alTerminar="generar"
          puedeOtraPlanta={puedeOtraPlanta}
          onVinculado={(tipo, codigo) => {
            const id = tipo === "cliente" ? vincular.client_id : vincular.formula_id
            if (id) onVinculado?.(tipo, id, codigo)
          }}
          onCerrar={() => {
            setVincular(null)
            cargar()
            onCambio?.()
          }}
        />
      )}
    </>
  )
}
