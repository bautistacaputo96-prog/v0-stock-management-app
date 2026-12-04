"use client"
/**
 * La caja del saldo del cliente en Zomatik (04/12/2026, docs/specs/2026-12-04-saldo-cliente.md 3.4, rediseño del dueño):
 * UNA sola caja con el reporte PEND ENT DET del cliente. Una fila por NP, con el artículo (código y nombre) de su renglón
 * y la fórmula con que se usa:
 *   ✔ NP …4101 · 14/03 · 10091114 H30-620-10 C (HUD) · H30 HUD · 15 m³ [Usar]
 *   ✔ las del mismo hormigón de la otra planta, con «Canning · mismo hormigón»;
 *   – las que no sirven, en gris con el motivo corto (solo bombeo, otra planta…).
 * Pie: «Sirven 18 m³ de 24 · NP nueva por 6» + [Usar todo el saldo] + [No, hacer NP nueva] (con motivo si hay NP del
 * sistema que frenan, como «No sirve»).
 * Sin fórmula en el pedido los botones andan igual: [Usar] trae la NP con la fórmula vinculada a su artículo (con más de
 * una, «¿Con qué fórmula?») y quien llama completa la planta y la fórmula del pedido con las de la NP. [Usar todo] toma
 * la fórmula de la NP más vieja y usa las demás del mismo hormigón (o el de la otra planta).
 * «Usar» trae de a una las que no están en el sistema (el traer de siempre, con sus controles). Sin montos.
 */
import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { cargarSaldoCliente, traerNpDeZomatik, type RespuestaSaldoCliente } from "@/lib/zomatik/np-cliente"
import { MSJ_SALDO, formulasEquivalentes, motivoCortoTraer, type FormulaEquiv, type NpSaldoCliente } from "@/lib/zomatik/saldo-cliente"
import { npsParaUsar, repartoSaldo } from "@/lib/zomatik/np"
import { MOTIVO_DESCARTE_MAX, motivoDescarteValido } from "@/lib/zomatik/np-aviso-saldo"

const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" })
const diaMes = (f: string | null) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : "")
const corto = (n: string) => n.replace(/^(NP2?) 0001-0000/, "$1 …")
const m3t = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
const m3De = (x: NpSaldoCliente) => Number(x.libre ?? x.pendiente ?? 0)

/** La NP elegida para el pedido: su id y la planta y la fórmula con que quedó (para completar el pedido sin fórmula). */
export type NpUsada = { id: string; remito: "R" | "X"; plant_id: string | null; formula_id: string | null }

export function NpSaldoCliente({ clientId, clienteNombre, formulaId, plantId, remito, m3, deshabilitado, pideMotivo, descarte, elegida, onUsar, onNoUsar, onCambiarDescarte, onEstado, onFuera }: {
  clientId: string
  clienteNombre?: string | null
  formulaId: string
  plantId?: string
  remito?: string | null
  /** m³ del pedido (para el pie) */
  m3: number
  deshabilitado?: boolean
  /** La NP elegida del pedido (con «Traer NP de Zomatik»): se marca y el pie dice el reparto que va a hacer el servidor. */
  elegida?: string | null
  /** «No usar» de filas (solo con una elegida): las NP del sistema que no se usan (van al descarte del pedido). */
  onFuera?: (npIds: string[], numeros: string[]) => void
  /** «No, hacer NP nueva» pide motivo (hay NP del sistema con saldo del mismo hormigón). */
  pideMotivo?: boolean
  /** «No, hacer NP nueva» confirmado: el motivo (la caja queda en una línea gris con «Cambiar»). */
  descarte?: string | null
  /** Deja elegida la primera NP que se usa; las demás las suma el servidor al guardar. */
  onUsar: (np: NpUsada) => void
  /** «No, hacer NP nueva» (con el motivo, o null si no hacía falta). */
  onNoUsar: (motivo: string | null) => void
  onCambiarDescarte?: () => void
  /** Cómo quedó la lectura (quien llama muestra el aviso viejo si falla). */
  onEstado?: (e: "cargando" | "ok" | "fallo" | "vacio") => void
}) {
  const [resp, setResp] = useState<RespuestaSaldoCliente | null>(null)
  const [cargando, setCargando] = useState(true)
  const [vuelta, setVuelta] = useState(0)
  const [trayendo, setTrayendo] = useState<string | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})
  // Las traídas en esta pantalla: número → id en el sistema
  const [traidas, setTraidas] = useState<Record<string, string>>({})
  // «¿Con qué fórmula?» de una fila (sin fórmula en el pedido); `todo`: era para «Usar todo»
  const [eligiendo, setEligiendo] = useState<{ numero: string; todo: boolean } | null>(null)
  const [noUsar, setNoUsar] = useState(false)
  // «No usar» por fila (número de NP)
  const [fuera, setFuera] = useState<Set<string>>(new Set())
  const [motivo, setMotivo] = useState("")
  // El R/X del pedido al leer: si lo pone «Usar» (el de la NP), no se vuelve a leer Zomatik por eso
  const remitoRef = useRef(remito)
  remitoRef.current = remito
  const onEstadoRef = useRef(onEstado)
  onEstadoRef.current = onEstado
  const clienteAntes = useRef(clientId)

  useEffect(() => {
    let vivo = true
    // Otro cliente: se borra lo anterior; misma persona con otra fórmula o planta: queda a la vista mientras se relee
    if (clienteAntes.current !== clientId) {
      setResp(null)
      setFuera(new Set())
    }
    clienteAntes.current = clientId
    setCargando(true)
    setErrores({})
    setEligiendo(null)
    onEstadoRef.current?.("cargando")
    cargarSaldoCliente({ clientId, plantId: formulaId ? plantId : null, formulaId: formulaId || null, remito: remitoRef.current || null }).then((r) => {
      if (!vivo) return
      setResp(r)
      setCargando(false)
      onEstadoRef.current?.(!r.ok ? "fallo" : r.nps.length ? "ok" : "vacio")
    })
    return () => {
      vivo = false
    }
  }, [clientId, formulaId, plantId, vuelta])

  const caja = "space-y-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-950"
  if (!resp) return <div className={caja}><p className="text-amber-800">{MSJ_SALDO.buscando}</p></div>
  if (!resp.ok) return null
  if (!resp.nps.length) return null

  const todas: NpSaldoCliente[] = resp.nps
  const idDe = (x: NpSaldoCliente) => x.np_id || traidas[x.numero] || null
  // Sin R/X en el pedido: el de la primera que se puede usar (nunca NP y NP2 juntas, como el servidor)
  const remitoUsar = remito === "R" || remito === "X" ? remito : resp.nps.find((x) => x.usable)?.remito ?? null
  const usables = resp.nps.filter((x) => x.usable && (!remitoUsar || x.remito === remitoUsar) && !fuera.has(x.numero))
  const sirven = usables.reduce((t, x) => t + m3De(x), 0)
  const ocupado = !!trayendo || !!deshabilitado || cargando

  // El reparto que va a hacer el servidor al guardar (las NP del sistema, la elegida primero): qué toma de cada una
  const enSistema = usables.filter((x) => idDe(x)).map((x) => ({ id: idDe(x)!, numero: x.numero, libre: m3De(x), fecha: x.fecha || "", fecha_zomatik: x.fecha, saldo_decision: null, remito: x.remito, equivalente: x.equivalente }))
  const orden = elegida && enSistema.some((x) => x.id === elegida) ? npsParaUsar({ saldos: enSistema, elegida, remito: remitoUsar }) : []
  const reparto = repartoSaldo(m3, orden)
  const toma = new Map(reparto.usa.map((u) => [u.numero, u.m3]))
  const sinTraer = usables.filter((x) => !idDe(x))

  function alternarFuera(x: NpSaldoCliente) {
    const n = new Set(fuera)
    if (n.has(x.numero)) n.delete(x.numero)
    else n.add(x.numero)
    setFuera(n)
    const filas = todas.filter((y) => n.has(y.numero) && idDe(y))
    onFuera?.(filas.map((y) => idDe(y)!), filas.map((y) => y.numero))
  }

  /** Trae una NP (si no está en el sistema) con esa fórmula y planta; su id, o null (el error queda en su línea). */
  async function traer(x: NpSaldoCliente, f: { id: string | null; plant_id: string | null }, i: number, n: number): Promise<string | null> {
    const ya = idDe(x)
    if (ya) return ya
    setTrayendo(MSJ_SALDO.trayendo(corto(x.numero), i, n))
    const r = await traerNpDeZomatik({ numero: x.numero, plantId: f.id ? f.plant_id : null, clientId, formulaId: f.id, remito: remitoUsar })
    if (!r.ok) {
      setErrores((e) => ({ ...e, [x.numero]: motivoCortoTraer(r.motivo, r.error) }))
      return null
    }
    setTraidas((t) => ({ ...t, [x.numero]: r.np.id }))
    return r.np.id
  }

  /** La fórmula con que se usa una fila: la del servidor, la elegida en «¿Con qué fórmula?», o null (hay que elegir). */
  const formulaDe = (x: NpSaldoCliente, elegida?: FormulaEquiv | null): { id: string | null; plant_id: string | null } | null => {
    if (elegida) return { id: elegida.id, plant_id: elegida.plant_id }
    if (x.np_id) return { id: x.formula_id, plant_id: x.plant_id }
    // Con fórmula en el pedido, se trae con la del pedido: el servidor resuelve el mismo hormigón de la otra planta (planta
    // del depósito de la NP y fórmula equivalente)
    if (formulaId) return { id: formulaId, plant_id: plantId || null }
    if (x.formula_id) return { id: x.formula_id, plant_id: x.plant_id }
    return x.formulas.length === 1 ? { id: x.formulas[0].id, plant_id: x.formulas[0].plant_id } : null
  }

  async function usar(x: NpSaldoCliente, elegida?: FormulaEquiv) {
    if (ocupado) return
    const f = formulaDe(x, elegida)
    if (!f) return setEligiendo({ numero: x.numero, todo: false })
    setEligiendo(null)
    setErrores((e) => ({ ...e, [x.numero]: "" }))
    const id = await traer(x, f, 1, 1)
    setTrayendo(null)
    if (id) onUsar({ id, remito: x.remito, plant_id: f.plant_id, formula_id: f.id })
  }

  async function usarTodo(elegida?: FormulaEquiv) {
    if (ocupado || !usables.length) return
    const primera = usables[0]
    const f0 = formulaDe(primera, elegida)
    if (!f0) return setEligiendo({ numero: primera.numero, todo: true })
    setEligiendo(null)
    setErrores({})
    // Sin fórmula en el pedido: las del mismo hormigón que la primera (o su equivalente de la otra planta)
    const fPrimera = elegida ?? primera.formulas.find((y) => y.id === f0.id) ?? null
    const lista: { x: NpSaldoCliente; f: { id: string | null; plant_id: string | null } }[] = []
    for (const x of usables) {
      if (x === primera) lista.push({ x, f: f0 })
      else if (formulaId) lista.push({ x, f: x.np_id ? { id: x.formula_id, plant_id: x.plant_id } : { id: formulaId, plant_id: plantId || null } })
      else if (x.articuloCodigo && x.articuloCodigo === primera.articuloCodigo) lista.push({ x, f: x.np_id ? { id: x.formula_id, plant_id: x.plant_id } : f0 })
      else {
        const eq = fPrimera ? x.formulas.find((y) => formulasEquivalentes(fPrimera, y)) : null
        if (eq) lista.push({ x, f: { id: eq.id, plant_id: eq.plant_id } })
      }
    }
    const aTraer = lista.filter(({ x }) => !idDe(x)).length
    let i = 0
    let primeraId: string | null = null
    for (const { x, f } of lista) {
      if (!idDe(x)) i++
      const id = await traer(x, f, i, aTraer)
      if (x === primera) primeraId = id
      if (id && !primeraId) primeraId = id
    }
    setTrayendo(null)
    if (primeraId) onUsar({ id: primeraId, remito: primera.remito, plant_id: f0.plant_id, formula_id: f0.id })
  }

  const elegir = eligiendo ? resp.nps.find((x) => x.numero === eligiendo.numero) : null
  return (
    <div className={caja}>
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 font-medium">{MSJ_SALDO.titulo(clienteNombre || resp.cliente)}</span>
        <span className="shrink-0 text-[11px] text-amber-800">
          {cargando ? "actualizando…" : MSJ_SALDO.leido(hora(resp.leido))} ·{" "}
          <button type="button" className="underline disabled:opacity-50" disabled={ocupado} onClick={() => setVuelta((v) => v + 1)}>{MSJ_SALDO.leer_de_nuevo}</button>
        </span>
      </div>
      {resp.nps.map((x) => {
        const quitada = fuera.has(x.numero)
        const sirve = usables.includes(x)
        const traida = !!traidas[x.numero] && !x.np_id
        const id = idDe(x)
        const esElegida = !!elegida && id === elegida
        const tomado = toma.get(x.numero)
        // ✔ = el pedido toma de esta NP (con la elegida); – = no sirve
        const marca = tomado ? "✔" : sirve || quitada ? "" : "–"
        return (
          <div key={x.numero} className={esElegida ? "rounded bg-white ring-1 ring-amber-400" : undefined}>
            <div className={sirve ? "flex items-center gap-1.5" : "flex items-center gap-1.5 text-muted-foreground"}>
              <span className="w-3 shrink-0 text-green-700">{marca}</span>
              <span className={quitada ? "w-[5.5rem] shrink-0 font-medium tabular-nums line-through" : "w-[5.5rem] shrink-0 font-medium tabular-nums"}>{corto(x.numero)}</span>
              <span className="w-9 shrink-0 tabular-nums">{diaMes(x.fecha)}</span>
              <span className={quitada ? "min-w-0 flex-1 truncate line-through" : "min-w-0 flex-1 truncate"} title={[x.articuloCodigo, x.articulo, x.formula && `fórmula ${x.formula}`, x.texto, errores[x.numero]].filter(Boolean).join(" · ")}>
                {[x.articuloCodigo, x.articulo].filter(Boolean).join(" ")}
                {x.formula ? <span className="text-muted-foreground"> · {x.formula}</span> : null}
                {x.texto ? <span className={x.equivalente ? "text-blue-800" : ""}> · {x.texto}</span> : null}
                {traida ? <span className="text-green-700"> · traída</span> : null}
              </span>
              {esElegida && <span className="shrink-0 rounded bg-amber-200 px-1 font-medium">{MSJ_SALDO.elegida}</span>}
              {(sirve || quitada) && <span className="w-16 shrink-0 text-right tabular-nums">{tomado !== undefined ? `toma ${m3t(tomado)}` : `${m3t(m3De(x))} m³`}</span>}
              {sirve && !esElegida && (
                <button type="button" disabled={ocupado} className="shrink-0 rounded border border-amber-400 bg-white px-1.5 py-0.5 font-medium disabled:opacity-50" onClick={() => usar(x)}>
                  {MSJ_SALDO.usar}
                </button>
              )}
              {elegida && (sirve || quitada) && !esElegida && (
                <button type="button" disabled={ocupado} className="shrink-0 rounded border border-amber-300 bg-white px-1.5 py-0.5 disabled:opacity-50" onClick={() => alternarFuera(x)}>
                  {quitada ? MSJ_SALDO.cambiar : MSJ_SALDO.no_usar}
                </button>
              )}
            </div>
            {elegir === x && (
              <div className="flex flex-wrap items-center gap-1 pl-5">
                <span>{MSJ_SALDO.con_que_formula}</span>
                {x.formulas.map((f) => (
                  <button key={f.id} type="button" disabled={ocupado} className="rounded border border-amber-400 bg-white px-1.5 py-0.5" onClick={() => (eligiendo?.todo ? usarTodo(f) : usar(x, f))}>
                    {f.code}
                  </button>
                ))}
              </div>
            )}
            {errores[x.numero] && <p className="pl-5 text-red-700">{errores[x.numero]}</p>}
          </div>
        )
      })}
      {descarte ? (
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span className="min-w-0 flex-1">{MSJ_SALDO.descarte(descarte)}</span>
          {onCambiarDescarte && <button type="button" disabled={deshabilitado} className="rounded border bg-white px-1.5 py-0.5" onClick={() => { setMotivo(descarte); setNoUsar(true); onCambiarDescarte() }}>Cambiar</button>}
        </div>
      ) : usables.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-amber-200 pt-1">
          <span className="min-w-0 flex-1 font-medium">
            {orden.length ? MSJ_SALDO.reparto(reparto.usa, reparto.resto) : MSJ_SALDO.pie(sirven, m3)}
            {orden.length > 0 && sinTraer.length > 0 && <span className="block font-normal text-amber-800">{MSJ_SALDO.faltan_traer(sinTraer.length, sinTraer.reduce((t, x) => t + m3De(x), 0))}</span>}
          </span>
          {(!orden.length || sinTraer.length > 0) && (
            <button type="button" disabled={ocupado} className="rounded border border-amber-500 bg-white px-2 py-0.5 font-medium disabled:opacity-50" onClick={() => usarTodo()}>
              {MSJ_SALDO.usar_todo}
            </button>
          )}
          {!noUsar && (
            <button type="button" disabled={ocupado} className="rounded border border-amber-300 bg-white px-2 py-0.5 disabled:opacity-50" onClick={() => (pideMotivo ? setNoUsar(true) : onNoUsar(null))}>
              {MSJ_SALDO.no_usar_todo}
            </button>
          )}
          {trayendo && <span className="w-full text-amber-800">{trayendo}</span>}
          {noUsar && (
            <div className="flex w-full flex-wrap items-center gap-1.5">
              <Input value={motivo} maxLength={MOTIVO_DESCARTE_MAX} disabled={deshabilitado} onChange={(e) => setMotivo(e.target.value)} placeholder={MSJ_SALDO.motivo} className="h-7 w-72 max-w-full bg-white text-xs" />
              <button type="button" disabled={deshabilitado || !motivoDescarteValido(motivo)} className="rounded border bg-white px-2 py-0.5 font-medium disabled:opacity-50" onClick={() => { setNoUsar(false); onNoUsar(motivo.trim()) }}>
                Confirmar
              </button>
              <button type="button" className="underline" onClick={() => setNoUsar(false)}>cancelar</button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
