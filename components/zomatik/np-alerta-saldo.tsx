"use client"
/**
 * Alerta «Ojo: este cliente tiene saldo a favor en Zomatik (N NP pendientes)» con el botón «Ver todo el saldo del
 * cliente» (pedido del dueño, 04/12/2026, docs/specs/2026-12-04-saldo-cliente.md). Va en «¿Qué NP?» y en el bloque de la
 * NP, con «NP nueva» y con «Traer NP de Zomatik». Cuenta las NP pendientes de la copia nocturna de Zomatik que no están en
 * el sistema y las del sistema con m³ libres. Sin NP pendientes, solo aparece si `siempre` (con «Traer NP de Zomatik»).
 * Si una consulta falla, cuenta con lo que hay. Sin montos.
 */
import { useEffect, useState } from "react"
import { cargarNpPendientesZomatik, cargarNpSaldos } from "@/lib/zomatik/np-cliente"
import { MSJ_SALDO, cuentaAlertaSaldo, textoAlertaSaldo } from "@/lib/zomatik/saldo-cliente"

/** Cuántas NP con saldo tiene el cliente (copia nocturna de Zomatik + sistema). null mientras se lee o sin cliente. */
export function useCuentaSaldo(clientId: string): number | null {
  const [n, setN] = useState<number | null>(null)
  useEffect(() => {
    setN(null)
    if (!clientId) return
    let vivo = true
    Promise.all([cargarNpPendientesZomatik(clientId), cargarNpSaldos({ clientId })]).then(([z, s]) => vivo && setN(cuentaAlertaSaldo(z, s)))
    return () => {
      vivo = false
    }
  }, [clientId])
  return n
}

export function NpAlertaSaldo({ clientId, siempre, deshabilitado, onVer }: {
  clientId: string
  /** Mostrarla aunque no haya NP pendientes (con «Traer NP de Zomatik»). */
  siempre?: boolean
  deshabilitado?: boolean
  onVer: () => void
}) {
  const n = useCuentaSaldo(clientId)
  if (!clientId || n === null || (n === 0 && !siempre)) return null
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
      <span className="min-w-0 flex-1 font-medium">{textoAlertaSaldo(n)}</span>
      <button type="button" disabled={deshabilitado} className="rounded border border-amber-400 bg-white px-2 py-0.5 font-medium disabled:opacity-50" onClick={onVer}>
        {MSJ_SALDO.boton}
      </button>
    </div>
  )
}
