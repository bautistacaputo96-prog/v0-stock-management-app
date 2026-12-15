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
 * Freno (03/12, docs/specs/2026-12-03-np-varios-articulos.md 3.7): con `frena` (alguna NP del sistema del mismo hormigón
 * con saldo) el aviso pasa a rojo claro y «No, hacer una nueva» pasa a «No sirve»: pide el motivo (5 a 200 caracteres) y
 * «Confirmar». Confirmado, queda una línea gris con el motivo y «Cambiar». Sin confirmar, el pedido no se guarda.
 * NP reservada por un pedido viejo que no se despachó (08/12, docs/specs/2026-12-04-np-reservada-vieja.md): sale con su
 * texto («reservada por el pedido del 21/11, que no se despachó. ¿Usarla?»). «Usar esta NP» solo si se puede pasar
 * (`pasarVieja`); si no, la línea es informativa («Cancelá ese pedido para liberarla.»).
 */
import { useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { cargarNpPendientesZomatik, cargarNpSaldosConVieja, type NpSaldo } from "@/lib/zomatik/np-cliente"
import {
  MOTIVO_DESCARTE_MAX, TITULO_FRENO_SALDO, botonOtroRemito, candidatosAvisoNp, claveCandidato, motivoDescarteValido, msjOtraFormulaAviso, msjOtroRemitoAviso, textoCandidato, textoDescarte, type CandidatoAvisoNp, type DescarteSaldoForm, type NpPendienteZomatik,
} from "@/lib/zomatik/np-aviso-saldo"

export function NpAvisoSaldo({ clientId, formulaId, plantId, proyectoCodigo, saldos, pasarVieja, pedidoId, remitoPedido, deshabilitado, trayendo, onUsarSistema, onUsarZomatik, frena, numerosFreno, descarte, onDescartar, onCambiarDescarte, onVerTodo }: {
  clientId: string
  /** R/X del pedido (15/12): si una NP con saldo es del otro, se avisa y «Usar esta NP» pasa el pedido a ese remito. */
  remitoPedido?: "R" | "X" | null
  formulaId: string
  plantId?: string
  /** Con «NP de un proyecto»: el proyecto elegido (solo sus NP del sistema). */
  proyectoCodigo?: number | null
  /** Con fórmula: la lista "con saldo" del bloque (mismo cliente, artículo y planta). Sin fórmula, se pide acá. */
  saldos: NpSaldo[] | null
  /** Con fórmula: si se puede pasar una NP reservada por un pedido viejo (lo dijo la lectura de `saldos`). */
  pasarVieja?: boolean
  /** Al editar: el pedido (sus propias reservas no son «de un pedido viejo»). */
  pedidoId?: string | null
  deshabilitado?: boolean
  /** Número de la NP que se está trayendo de Zomatik (o null). */
  trayendo: string | null
  onUsarSistema: (c: CandidatoAvisoNp) => void
  /** Trae la NP de Zomatik y la deja elegida; si no se puede, el error a mostrar. */
  onUsarZomatik: (c: CandidatoAvisoNp) => Promise<string | null>
  /** Hay NP del sistema del mismo hormigón con saldo: el pedido no se guarda sin «Usar esta NP» o «No sirve». */
  frena?: boolean
  /** Los números de las NP que frenan (para la línea del descarte). */
  numerosFreno?: string[]
  /** «No sirve» confirmado (cubre las NP que frenan). */
  descarte?: DescarteSaldoForm | null
  onDescartar?: (motivo: string) => void
  onCambiarDescarte?: () => void
  /** Saldo del cliente (04/12): abre «Ver todo el saldo» (el reporte de Zomatik con artículo y m³ de cada NP). */
  onVerTodo?: () => void
}) {
  const [propios, setPropios] = useState<NpSaldo[] | null>(null)
  const [pasarPropios, setPasarPropios] = useState(false)
  const [zomatik, setZomatik] = useState<NpPendienteZomatik[] | null>(null)
  const [descartado, setDescartado] = useState(false)
  const [errores, setErrores] = useState<Record<string, string>>({})
  // «No sirve»: el campo del motivo abierto y lo tipeado
  const [noSirve, setNoSirve] = useState(false)
  const [motivo, setMotivo] = useState("")

  // Las del cliente (y planta) de cualquier artículo: con fórmula, las de otro hormigón también se avisan
  useEffect(() => {
    setPropios(null)
    if (!clientId) return
    let vivo = true
    cargarNpSaldosConVieja({ clientId, plantId: plantId || undefined, pedidoId: pedidoId || null }).then((x) => {
      if (!vivo) return
      setPropios(x.nps)
      setPasarPropios(x.pasarVieja)
    })
    return () => {
      vivo = false
    }
  }, [clientId, plantId, pedidoId])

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
    setNoSirve(false)
    setMotivo("")
  }, [clientId, formulaId, plantId, proyectoCodigo])

  // «No sirve» confirmado: una línea gris con el motivo y «Cambiar»
  if (frena && descarte) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1">{textoDescarte(numerosFreno ?? [], descarte.motivo)}</span>
        {onCambiarDescarte && (
          <button type="button" disabled={deshabilitado} className="rounded border border-border bg-white px-2 py-0.5 disabled:opacity-50" onClick={() => { setMotivo(descarte.motivo); setNoSirve(true); onCambiarDescarte() }}>
            Cambiar
          </button>
        )}
      </div>
    )
  }

  const sistema = formulaId ? saldos : propios
  // Con proyecto no se usan las pendientes de Zomatik ni las de otro hormigón: no hace falta esperarlas. Si frena, se
  // muestra apenas están las del sistema (lo demás se suma cuando llega): el guardado ya está frenado
  if ((descartado && !frena) || sistema === null || (!frena && !proyectoCodigo && (propios === null || zomatik === null))) return null
  const { lista, resto } = candidatosAvisoNp({ sistema, otras: propios ?? [], zomatik: zomatik ?? [], formulaId: formulaId || null, proyectoCodigo: proyectoCodigo ?? null, pasarVieja: formulaId ? !!pasarVieja : pasarPropios })
  if (!lista.length) return null

  async function usarZomatik(c: CandidatoAvisoNp) {
    const k = claveCandidato(c)
    setErrores((e) => ({ ...e, [k]: "" }))
    const error = await onUsarZomatik(c)
    if (error) setErrores((e) => ({ ...e, [k]: error }))
  }

  const motivoOk = motivoDescarteValido(motivo)
  return (
    <div className={frena ? "space-y-1 rounded-md border border-red-300 bg-red-50 px-2 py-1.5 text-xs text-red-900" : "space-y-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900"}>
      <p className="font-medium">{frena ? TITULO_FRENO_SALDO : proyectoCodigo ? "Este proyecto ya tiene NP con saldo sin remitir. ¿Usarla?" : "Este cliente tiene NP con saldo sin remitir. ¿Usarla?"}</p>
      {lista.map((c) => {
        const ocupado = !!trayendo
        const otroHormigon = c.mismoArticulo === false
        const otraFormula = c.otraFormula || null
        const sinFormula = c.origen === "zomatik" && !formulaId
        const k = claveCandidato(c)
        // Otro remito (15/12): solo las del sistema, que saben su R/X
        const otroRemito = c.origen === "sistema" && c.remito && remitoPedido && c.remito !== remitoPedido ? c.remito : null
        return (
          <div key={k} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="min-w-0 flex-1 tabular-nums">{textoCandidato(c)}</span>
            {!otroHormigon && !otraFormula && c.usable !== false && <button
              type="button"
              disabled={deshabilitado || ocupado || sinFormula}
              title={sinFormula ? "Elegí la fórmula del pedido para usarla" : undefined}
              className="rounded border border-amber-400 bg-white px-2 py-0.5 font-medium disabled:opacity-50"
              onClick={() => (c.origen === "sistema" ? onUsarSistema(c) : usarZomatik(c))}
            >
              {c.origen === "zomatik" && trayendo === c.numero ? "Buscando en Zomatik…" : otroRemito && !otroHormigon && !otraFormula ? botonOtroRemito(otroRemito) : "Usar esta NP"}
            </button>}
            {otroHormigon && <span className="w-full text-amber-800">Es de otro hormigón: para usarla, cambiá la fórmula del pedido.</span>}
            {otraFormula && <span className="w-full text-amber-800">{msjOtraFormulaAviso(otraFormula)}</span>}
            {otroRemito && remitoPedido && !otroHormigon && !otraFormula && <span className="w-full font-medium text-amber-900">{msjOtroRemitoAviso(otroRemito, remitoPedido)}</span>}
            {sinFormula && <span className="w-full text-amber-800">Elegí la fórmula del pedido para usarla.</span>}
            {errores[k] && <span className="w-full text-red-700">{errores[k]}</span>}
          </div>
        )
      })}
      {resto > 0 && <p className="text-amber-800">Y {resto} más.</p>}
      {onVerTodo && (
        <button type="button" disabled={deshabilitado || !!trayendo} className="underline disabled:opacity-50" onClick={onVerTodo}>
          Ver todo el saldo en Zomatik
        </button>
      )}
      {!frena && (
        <button type="button" disabled={deshabilitado || !!trayendo} className="rounded border border-amber-300 bg-white px-2 py-0.5 disabled:opacity-50" onClick={() => setDescartado(true)}>
          No, hacer una nueva
        </button>
      )}
      {frena && !noSirve && (
        <button type="button" disabled={deshabilitado || !!trayendo} className="rounded border border-red-300 bg-white px-2 py-0.5 disabled:opacity-50" onClick={() => setNoSirve(true)}>
          No sirve
        </button>
      )}
      {frena && noSirve && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            value={motivo}
            maxLength={MOTIVO_DESCARTE_MAX}
            disabled={deshabilitado}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Motivo: por qué no sirve esa NP"
            className="h-7 w-72 max-w-full bg-white text-xs"
          />
          <button type="button" disabled={deshabilitado || !motivoOk} className="rounded border border-red-300 bg-white px-2 py-0.5 font-medium disabled:opacity-50" onClick={() => onDescartar?.(motivo.trim())}>
            Confirmar
          </button>
          {!motivoOk && motivo.trim().length > 0 && <span className="w-full text-red-700">Escribí el motivo (de 5 a 200 letras).</span>}
        </div>
      )}
    </div>
  )
}
