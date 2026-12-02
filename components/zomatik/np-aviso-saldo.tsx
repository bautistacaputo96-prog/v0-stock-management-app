"use client"
/**
 * Aviso "Este cliente tiene NP con saldo sin remitir" (30/11/2026), dentro del bloque de la NP del pedido: con «NP nueva»
 * y el cliente elegido, sin abrir «Traer NP de Zomatik». Hasta 3 NP (la más vieja primero; las del mismo artículo antes):
 *   - de nuestra base con saldo (la misma lista de «Traer NP de Zomatik»): «Usar esta NP» la elige directo;
 *   - pendientes en Zomatik que no están en el sistema (copia nocturna): «Usar esta NP» hace lo mismo que «Buscar» en
 *     «Traer NP de Zomatik» (lee la NP y controla cliente y artículo) y la deja elegida. De estas no se saben ni el
 *     artículo ni los m³.
 * Es informativo: nunca frena el guardado. Si una consulta falla, lo de esa consulta no se muestra.
 * Con «NP de un proyecto» (02/12): solo las NP del sistema de ese proyecto; las pendientes de Zomatik no (no se sabe de
 * qué proyecto son).
 */
import { useEffect, useState } from "react"
import { cargarNpPendientesZomatik, cargarNpSaldos, type NpSaldo } from "@/lib/zomatik/np-cliente"
import { candidatosAvisoNp, textoCandidato, type CandidatoAvisoNp, type NpPendienteZomatik } from "@/lib/zomatik/np-aviso-saldo"

export function NpAvisoSaldo({ clientId, formulaId, plantId, proyectoCodigo, saldos, deshabilitado, trayendo, onUsarSistema, onUsarZomatik }: {
  clientId: string
  formulaId: string
  plantId?: string
  /** Con «NP de un proyecto»: el proyecto elegido (solo sus NP del sistema). */
  proyectoCodigo?: number | null
  /** Con fórmula: la lista "con saldo" del bloque (mismo cliente, artículo y planta). Sin fórmula, se pide acá. */
  saldos: NpSaldo[] | null
  deshabilitado?: boolean
  /** Número de la NP que se está trayendo de Zomatik (o null). */
  trayendo: string | null
  onUsarSistema: (c: CandidatoAvisoNp) => void
  /** Trae la NP de Zomatik y la deja elegida; si no se puede, el error a mostrar. */
  onUsarZomatik: (c: CandidatoAvisoNp) => Promise<string | null>
}) {
  const [propios, setPropios] = useState<NpSaldo[] | null>(null)
  const [zomatik, setZomatik] = useState<NpPendienteZomatik[] | null>(null)
  const [descartado, setDescartado] = useState(false)
  const [errores, setErrores] = useState<Record<string, string>>({})

  // Las del cliente (y planta) de cualquier artículo: con fórmula, las de otro hormigón también se avisan
  useEffect(() => {
    setPropios(null)
    if (!clientId) return
    let vivo = true
    cargarNpSaldos({ clientId, plantId: plantId || undefined }).then((x) => vivo && setPropios(x))
    return () => {
      vivo = false
    }
  }, [clientId, plantId])

  useEffect(() => {
    setZomatik(null)
    if (!clientId) return
    let vivo = true
    cargarNpPendientesZomatik(clientId).then((x) => vivo && setZomatik(x ?? []))
    return () => {
      vivo = false
    }
  }, [clientId])

  // Otro cliente, fórmula, planta o proyecto: se vuelve a avisar
  useEffect(() => {
    setDescartado(false)
    setErrores({})
  }, [clientId, formulaId, plantId, proyectoCodigo])

  const sistema = formulaId ? saldos : propios
  // Con proyecto no se usan las pendientes de Zomatik ni las de otro hormigón: no hace falta esperarlas
  if (descartado || sistema === null || (!proyectoCodigo && (propios === null || zomatik === null))) return null
  const { lista, resto } = candidatosAvisoNp({ sistema, otras: propios ?? [], zomatik: zomatik ?? [], formulaId: formulaId || null, proyectoCodigo: proyectoCodigo ?? null })
  if (!lista.length) return null

  async function usarZomatik(c: CandidatoAvisoNp) {
    setErrores((e) => ({ ...e, [c.numero]: "" }))
    const error = await onUsarZomatik(c)
    if (error) setErrores((e) => ({ ...e, [c.numero]: error }))
  }

  return (
    <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
      <p className="font-medium">{proyectoCodigo ? "Este proyecto ya tiene NP con saldo sin remitir. ¿Usarla?" : "Este cliente tiene NP con saldo sin remitir. ¿Usarla?"}</p>
      {lista.map((c) => {
        const ocupado = !!trayendo
        const otroHormigon = c.mismoArticulo === false
        const sinFormula = c.origen === "zomatik" && !formulaId
        return (
          <div key={c.numero} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="min-w-0 flex-1 tabular-nums">{textoCandidato(c)}</span>
            {!otroHormigon && <button
              type="button"
              disabled={deshabilitado || ocupado || sinFormula}
              title={sinFormula ? "Elegí la fórmula del pedido para usarla" : undefined}
              className="rounded border border-amber-400 bg-white px-2 py-0.5 font-medium disabled:opacity-50"
              onClick={() => (c.origen === "sistema" ? onUsarSistema(c) : usarZomatik(c))}
            >
              {trayendo === c.numero ? "Buscando en Zomatik…" : "Usar esta NP"}
            </button>}
            {otroHormigon && <span className="w-full text-amber-800">Es de otro hormigón: para usarla, cambiá la fórmula del pedido.</span>}
            {sinFormula && <span className="w-full text-amber-800">Elegí la fórmula del pedido para usarla.</span>}
            {errores[c.numero] && <span className="w-full text-red-700">{errores[c.numero]}</span>}
          </div>
        )
      })}
      {resto > 0 && <p className="text-amber-800">Y {resto} más.</p>}
      <button type="button" disabled={deshabilitado || !!trayendo} className="rounded border border-amber-300 bg-white px-2 py-0.5 disabled:opacity-50" onClick={() => setDescartado(true)}>
        No, hacer una nueva
      </button>
    </div>
  )
}
