"use client"
/**
 * La caja del saldo del cliente en Zomatik (04/12/2026, docs/specs/2026-12-04-saldo-cliente.md 3.4, rediseño del dueño):
 * UNA sola caja con el reporte PEND ENT DET del cliente, de la NP más vieja a la más nueva. Una fila por NP con el artículo
 * (código y nombre) de su renglón y la fórmula con que se usa:
 *   [x] NP …4101 · 14/03 · 10091114 H30-620-10 C (HUD) · H30 HUD · toma 15
 *   [x] las del mismo hormigón de la otra planta, con «Canning · mismo hormigón»;
 *    –  las que no sirven, en gris con el motivo corto (solo bombeo, otra planta…).
 * Una CASILLA por NP que sirve (pedido del dueño): todas arrancan marcadas; destildar = «No usar» (las del sistema van al
 * descarte del pedido); tildar una que no está en el sistema la trae (con la NP del pedido ya en «Traer NP de Zomatik»).
 * La NP elegida del pedido es, por dentro, la primera marcada (la más vieja del mismo hormigón). El pie dice el reparto que
 * va a hacer el servidor al guardar («Toma 15 de la NP …4101 + 1 de la …4230 + NP nueva por 8»).
 * Con «NP nueva» (o con marcadas que todavía no están en el sistema): [Usar el saldo marcado] las trae de a una (el traer de
 * siempre) y pasa el pedido a «Traer NP de Zomatik»; [No, hacer NP nueva] (con motivo si el freno lo pide).
 * Sin fórmula en el pedido: [Usar el saldo marcado] trae con la fórmula vinculada al artículo de la más vieja («¿Con qué
 * fórmula?» si hay más de una) y quien llama completa la planta y la fórmula del pedido. Sin montos.
 * NP reservada por un pedido viejo que no se despachó (08/12, docs/specs/2026-12-04-np-reservada-vieja.md): «reservada por el
 * pedido del 21/11 (no salió)». Con la función de la base se puede usar, pero solo como la elegida (la primera): el servidor
 * no reparte lo reservado de las demás. Sin la función, en gris (no se usa).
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
/** Lo libre de verdad (sin lo reservado por pedidos viejos): lo que toma si no es la elegida. */
const m3SinReserva = (x: NpSaldoCliente) => Math.max(0, m3De(x) - (x.reservada?.m3 ?? 0))

/** La NP elegida para el pedido: su id y la planta y la fórmula con que quedó (para completar el pedido sin fórmula). */
export type NpUsada = { id: string; remito: "R" | "X"; plant_id: string | null; formula_id: string | null }

export function NpSaldoCliente({ clientId, clienteNombre, formulaId, plantId, remito, m3, pedidoId, deshabilitado, pideMotivo, descarte, elegida, onUsar, onNoUsar, onCambiarDescarte, onEstado, onFuera }: {
  clientId: string
  clienteNombre?: string | null
  formulaId: string
  plantId?: string
  remito?: string | null
  /** m³ del pedido (para el pie) */
  m3: number
  /** Al editar: el pedido (sus propias reservas no son «de un pedido viejo»). */
  pedidoId?: string | null
  deshabilitado?: boolean
  /** «No, hacer NP nueva» pide motivo (hay NP del sistema con saldo del mismo hormigón). */
  pideMotivo?: boolean
  /** «No, hacer NP nueva» confirmado: el motivo (la caja queda en una línea gris con «Cambiar»). */
  descarte?: string | null
  /** La NP elegida del pedido (con «Traer NP de Zomatik»; null con «NP nueva»). */
  elegida?: string | null
  /** Deja elegida la primera NP marcada; las demás las suma el servidor al guardar. */
  onUsar: (np: NpUsada) => void
  /** «No, hacer NP nueva» (con el motivo, o null si no hacía falta). */
  onNoUsar: (motivo: string | null) => void
  onCambiarDescarte?: () => void
  /** Cómo quedó la lectura (quien llama muestra el aviso viejo si falla). */
  onEstado?: (e: "cargando" | "ok" | "fallo" | "vacio") => void
  /** Las NP del sistema destildadas (van al descarte del pedido). */
  onFuera?: (npIds: string[], numeros: string[]) => void
}) {
  const [resp, setResp] = useState<RespuestaSaldoCliente | null>(null)
  const [cargando, setCargando] = useState(true)
  const [vuelta, setVuelta] = useState(0)
  const [trayendo, setTrayendo] = useState<string | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})
  // Las traídas en esta pantalla: número → id en el sistema
  const [traidas, setTraidas] = useState<Record<string, string>>({})
  // «¿Con qué fórmula?» de la primera marcada (sin fórmula en el pedido)
  const [eligiendo, setEligiendo] = useState<string | null>(null)
  const [noUsar, setNoUsar] = useState(false)
  // Las NP destildadas (número)
  const [desmarcadas, setDesmarcadas] = useState<Set<string>>(new Set())
  const [motivo, setMotivo] = useState("")
  // El R/X del pedido al leer: si lo pone «Usar» (el de la NP), no se vuelve a leer Zomatik por eso
  const remitoRef = useRef(remito)
  remitoRef.current = remito
  const onEstadoRef = useRef(onEstado)
  onEstadoRef.current = onEstado
  const onUsarRef = useRef(onUsar)
  onUsarRef.current = onUsar
  const onFueraRef = useRef(onFuera)
  onFueraRef.current = onFuera
  const desmarcadasRef = useRef(desmarcadas)
  desmarcadasRef.current = desmarcadas
  const clienteAntes = useRef(clientId)

  useEffect(() => {
    let vivo = true
    // Otro cliente: se borra lo anterior; misma persona con otra fórmula o planta: queda a la vista mientras se relee
    if (clienteAntes.current !== clientId) {
      setResp(null)
      setDesmarcadas(new Set())
    }
    clienteAntes.current = clientId
    setCargando(true)
    setErrores({})
    setEligiendo(null)
    onEstadoRef.current?.("cargando")
    cargarSaldoCliente({ clientId, plantId: formulaId ? plantId : null, formulaId: formulaId || null, remito: remitoRef.current || null, pedidoId: pedidoId || null }).then((r) => {
      if (!vivo) return
      setResp(r)
      setCargando(false)
      // Las destildadas siguen tachadas al releer (otra fórmula o planta, p. ej. la que puso «Usar»), pero quien llama borró
      // su «No usar» con ese cambio: se vuelve a mandar, si no el pedido se guardaba usando la NP tachada
      const fuera = r.ok ? r.nps.filter((y) => desmarcadasRef.current.has(y.numero) && y.np_id) : []
      if (fuera.length) onFueraRef.current?.(fuera.map((y) => y.np_id!), fuera.map((y) => y.numero))
      onEstadoRef.current?.(!r.ok ? "fallo" : r.nps.length ? "ok" : "vacio")
    })
    return () => {
      vivo = false
    }
  }, [clientId, formulaId, plantId, pedidoId, vuelta])

  // Lo que se calcula con la respuesta (antes de los return: hay un efecto que lo usa)
  const todas: NpSaldoCliente[] = resp?.ok ? resp.nps : []
  const idDe = (x: NpSaldoCliente) => x.np_id || traidas[x.numero] || null
  // Sin R/X en el pedido: el de la primera que se puede usar (nunca NP y NP2 juntas, como el servidor)
  const remitoUsar = remito === "R" || remito === "X" ? remito : todas.find((x) => x.usable)?.remito ?? null
  const candidatas = todas.filter((x) => x.usable && (!remitoUsar || x.remito === remitoUsar))
  const marcadas = candidatas.filter((x) => !desmarcadas.has(x.numero))
  // El reparto que va a hacer el servidor al guardar: las marcadas del sistema, de la más vieja a la más nueva (mismo
  // hormigón primero); la primera es la elegida
  const enSistema = marcadas.filter((x) => idDe(x)).map((x) => ({ id: idDe(x)!, numero: x.numero, libre: m3De(x), sinReserva: m3SinReserva(x), fecha: x.fecha || "", fecha_zomatik: x.fecha, saldo_decision: null, remito: x.remito, equivalente: x.equivalente }))
  // Lo reservado por pedidos viejos solo lo toma la primera (la elegida); las demás, lo libre de verdad (como el servidor)
  const orden = npsParaUsar({ saldos: enSistema, remito: remitoUsar }).map((x, i) => (i === 0 ? x : { ...x, libre: x.sinReserva })).filter((x, i) => i === 0 || x.libre > 0.001)
  const primera = orden[0] ?? null
  const conSaldo = !!elegida
  const reparto = repartoSaldo(m3, conSaldo ? orden : [])
  const toma = new Map(reparto.usa.map((u) => [u.numero, u.m3]))
  const sinTraer = marcadas.filter((x) => !idDe(x))

  // Con «Traer NP de Zomatik», la elegida del pedido es la primera marcada del sistema
  const filaPrimera = primera ? candidatas.find((x) => x.numero === primera.numero) : null
  useEffect(() => {
    if (!conSaldo || !primera || primera.id === elegida || !filaPrimera) return
    onUsarRef.current({ id: primera.id, remito: filaPrimera.remito, plant_id: filaPrimera.plant_id, formula_id: filaPrimera.formula_id })
  }, [conSaldo, primera?.id, elegida]) // eslint-disable-line react-hooks/exhaustive-deps

  const caja = "space-y-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-950"
  if (!resp) return <div className={caja}><p className="text-amber-800">{MSJ_SALDO.buscando}</p></div>
  if (!resp.ok || !resp.nps.length) return null
  const ocupado = !!trayendo || !!deshabilitado || cargando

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

  /** La fórmula con que se trae una fila: la de la NP del sistema, la del pedido (el servidor resuelve el mismo hormigón de
   *  la otra planta), la vinculada a su artículo o la elegida en «¿Con qué fórmula?»; null = hay que elegir. */
  const formulaDe = (x: NpSaldoCliente, elegidaF?: FormulaEquiv | null): { id: string | null; plant_id: string | null } | null => {
    if (elegidaF) return { id: elegidaF.id, plant_id: elegidaF.plant_id }
    if (x.np_id) return { id: x.formula_id, plant_id: x.plant_id }
    if (formulaId) return { id: formulaId, plant_id: plantId || null }
    if (x.formula_id) return { id: x.formula_id, plant_id: x.plant_id }
    return x.formulas.length === 1 ? { id: x.formulas[0].id, plant_id: x.formulas[0].plant_id } : null
  }

  /** «Usar el saldo marcado»: trae las marcadas que no están en el sistema y deja elegida la primera. */
  async function usarMarcadas(elegidaF?: FormulaEquiv) {
    if (ocupado || !marcadas.length) return
    const p0 = marcadas[0]
    const f0 = formulaDe(p0, elegidaF)
    if (!f0) return setEligiendo(p0.numero)
    setEligiendo(null)
    setErrores({})
    // Sin fórmula en el pedido: las del mismo hormigón que la primera (o su equivalente de la otra planta)
    const fP0 = elegidaF ?? p0.formulas.find((y) => y.id === f0.id) ?? null
    const lista: { x: NpSaldoCliente; f: { id: string | null; plant_id: string | null } }[] = []
    for (const x of marcadas) {
      if (x === p0) lista.push({ x, f: f0 })
      else if (formulaId || x.np_id) lista.push({ x, f: formulaDe(x)! })
      else if (x.articuloCodigo && x.articuloCodigo === p0.articuloCodigo) lista.push({ x, f: f0 })
      else {
        const eq = fP0 ? x.formulas.find((y) => formulasEquivalentes(fP0, y)) : null
        if (eq) lista.push({ x, f: { id: eq.id, plant_id: eq.plant_id } })
      }
    }
    const aTraer = lista.filter(({ x }) => !idDe(x)).length
    let i = 0
    let usada: { id: string; x: NpSaldoCliente; f: { id: string | null; plant_id: string | null } } | null = null
    const fallidas: string[] = []
    for (const { x, f } of lista) {
      if (!idDe(x)) i++
      const id = await traer(x, f, i, aTraer)
      if (!id) fallidas.push(x.numero)
      else if (!usada) usada = { id, x, f }
    }
    setTrayendo(null)
    // Las que no se pudieron traer quedan destildadas (con su motivo)
    if (fallidas.length) setDesmarcadas((d) => new Set([...d, ...fallidas]))
    if (usada) onUsar({ id: usada.id, remito: usada.x.remito, plant_id: usada.f.plant_id, formula_id: usada.f.id })
  }

  /** La casilla: destildar = «No usar» (al descarte si es del sistema); tildar una que no está en el sistema la trae. */
  async function alternar(x: NpSaldoCliente) {
    if (ocupado) return
    const n = new Set(desmarcadas)
    const marcar = n.has(x.numero)
    if (marcar) n.delete(x.numero)
    else n.add(x.numero)
    setDesmarcadas(n)
    setErrores((e) => ({ ...e, [x.numero]: "" }))
    const fuera = todas.filter((y) => n.has(y.numero) && idDe(y))
    onFuera?.(fuera.map((y) => idDe(y)!), fuera.map((y) => y.numero))
    // Ninguna marcada: es «No, hacer NP nueva»
    if (!marcar && !candidatas.some((y) => !n.has(y.numero))) {
      if (conSaldo) {
        if (pideMotivo) setNoUsar(true)
        else onNoUsar(null)
      }
      return
    }
    // Con la NP del pedido ya elegida, tildar una que no está en el sistema la trae
    if (marcar && conSaldo && !idDe(x)) {
      const f = formulaDe(x)
      const id = f ? await traer(x, f, 1, 1) : null
      setTrayendo(null)
      if (!id) setDesmarcadas((d) => new Set([...d, x.numero]))
    }
  }

  const elegir = eligiendo ? todas.find((x) => x.numero === eligiendo) : null
  // (como el reparto: lo reservado por pedidos viejos solo lo suma la primera del orden)
  const sirven = marcadas.reduce((t, x) => t + (x.numero === orden[0]?.numero ? m3De(x) : m3SinReserva(x)), 0)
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
        const candidata = candidatas.includes(x)
        const marcada = candidata && !desmarcadas.has(x.numero)
        const traida = !!traidas[x.numero] && !x.np_id
        const tomado = toma.get(x.numero)
        return (
          <div key={x.numero}>
            <label className={candidata ? (marcada ? "flex items-center gap-1.5" : "flex items-center gap-1.5 text-muted-foreground") : "flex items-center gap-1.5 text-muted-foreground"}>
              {candidata ? (
                <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-amber-600" checked={marcada} disabled={ocupado} onChange={() => alternar(x)} />
              ) : (
                <span className="w-3.5 shrink-0 text-center">–</span>
              )}
              <span className={candidata && !marcada ? "w-[5.5rem] shrink-0 font-medium tabular-nums line-through" : "w-[5.5rem] shrink-0 font-medium tabular-nums"}>{corto(x.numero)}</span>
              <span className="w-9 shrink-0 tabular-nums">{diaMes(x.fecha)}</span>
              <span className="min-w-0 flex-1 truncate" title={[x.articuloCodigo, x.articulo, x.formula && `fórmula ${x.formula}`, x.texto, errores[x.numero]].filter(Boolean).join(" · ")}>
                {[x.articuloCodigo, x.articulo].filter(Boolean).join(" ")}
                {x.formula ? <span className="text-muted-foreground"> · {x.formula}</span> : null}
                {x.texto ? <span className={x.equivalente ? "text-blue-800" : ""}> · {x.texto}</span> : null}
                {traida ? <span className="text-green-700"> · traída</span> : null}
              </span>
              {candidata && <span className="w-16 shrink-0 text-right tabular-nums">{tomado !== undefined ? `toma ${m3t(tomado)}` : `${m3t(m3De(x))} m³`}</span>}
            </label>
            {elegir === x && (
              <div className="flex flex-wrap items-center gap-1 pl-5">
                <span>{MSJ_SALDO.con_que_formula}</span>
                {x.formulas.map((f) => (
                  <button key={f.id} type="button" disabled={ocupado} className="rounded border border-amber-400 bg-white px-1.5 py-0.5" onClick={() => usarMarcadas(f)}>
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
      ) : candidatas.length > 0 || pideMotivo ? (
        // Sin candidatas pero con una NP del sistema que frena «NP nueva» (otro R/X, o ya no está en el reporte): igual va
        // «No, hacer NP nueva» con el motivo; si no, el pedido no se podía guardar (el aviso viejo no sale con la caja leída)
        <div className="flex flex-wrap items-center gap-1.5 border-t border-amber-200 pt-1">
          <span className="min-w-0 flex-1 font-medium">
            {!candidatas.length ? MSJ_SALDO.sin_candidatas : conSaldo && orden.length ? MSJ_SALDO.reparto(reparto.usa, reparto.resto) : marcadas.length ? MSJ_SALDO.pie(sirven, m3) : MSJ_SALDO.ninguna}
          </span>
          {marcadas.length > 0 && (!conSaldo || sinTraer.length > 0) && (
            <button type="button" disabled={ocupado} className="rounded border border-amber-500 bg-white px-2 py-0.5 font-medium disabled:opacity-50" onClick={() => usarMarcadas()}>
              {MSJ_SALDO.usar_marcadas(conSaldo ? sinTraer.length : 0)}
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
