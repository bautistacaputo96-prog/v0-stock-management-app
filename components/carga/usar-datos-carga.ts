"use client"

/** Datos de la pantalla de Carga (se leen con el cliente del navegador, que solo puede leer estas tablas). */
import { useCallback, useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { cargarContexto, cargarFormulas, cargarPuestos, elegirPuesto, type Contexto, type Puesto } from "@/lib/carga/datos"
import type { FormulaSistema } from "@/lib/carga/tipos"
import { kgFibraDeMateriales } from "@/lib/fibra"

export const ESTADOS_COLA = ["pendiente", "bloqueada", "lista", "preparada"]
export const ESTADOS_PLANTA = ["en_curso", "suspendida", "parada"]

export type CargaFila = {
  id: string
  puesto_id: string
  estado: string
  origen: "sistema" | "indumix" | "prueba"
  simulada: boolean
  dispatch_id: string | null
  /** pedido y viaje: del despacho, o lo programado que eligió el plantista mientras espera el remito (17/12) */
  pedido_id?: string | null
  viaje_id?: string | null
  completa_carga_id: string | null
  remito: string | null
  remito_tipo: "R" | "X" | null
  mixer_id: string | null
  patente_planta: string | null
  cliente_planta: string | null
  observacion_planta: string | null
  formula_id: string | null
  receta_numero: number | null
  m3: number
  ciclos: number | null
  m3_ciclo: number | null
  ciclo_actual: number | null
  m3_cargados: number | null
  bloqueo: { frena: boolean; motivo: string | null; agua: boolean; items: { clave: string; ok: boolean; aviso: boolean; corto: string; texto: string }[] } | null
  agua_distinta: boolean
  autorizacion: { por: string; motivo: string; at: string; vence?: string } | null
  frenada_confirmada_por: string | null
  arrancada_por: string | null
  bajada_at: string | null
  inicio_at: string | null
  fin_at: string | null
  parada_at: string | null
  contador_planta: number | null
  sin_internet: boolean
  resolucion: { modo: string; motivo: string | null; por: string; at: string; efecto?: { texto: string } } | null
  union_remito: string | null
  estado_auditoria: string | null
  /** "Sacar muestra a este camión" (aviso de la Entrega) y la respuesta al terminar */
  muestra_pedida: boolean
  muestra: { tomada: boolean; numero: string | null; asentamiento: number | null; por: string; at: string } | null
  created_by: string | null
  created_at: string
  inicio_plc?: string | null
  fin_plc?: string | null
  hora_estimada?: boolean
  formulas?: { code: string } | null
  mixers?: { license_plate: string } | null
  // del despacho
  despacho?: { created_at: string; dispatch_date: string; quantity_m3: number; cliente: string; obra: string; /** kg de fibra del camión (0 = no lleva) */ fibra_kg?: number } | null
  salida_gps?: string | null
  /** Lo programado elegido sin remito todavía (pedido_id sin dispatch_id): obra y número de viaje */
  programado?: { obra: string; cliente: string; viaje_n: number | null } | null
  /** El pedido va con super (se agrega en obra; spec 2026-12-28-super-programacion). Sin la columna, no viene */
  con_super?: boolean
}

export type AlertaFila = {
  id: string
  tipo: string
  carga_id: string | null
  formula_id: string | null
  receta_numero: number | null
  titulo: string
  detalle: Record<string, any> | null
  estado: "abierta" | "esperando_planta" | "resuelta" | "cerrada_sola"
  resolucion: string | null
  agua_confirmada_por: string | null
  resuelta_por: string | null
  resuelta_at: string | null
  motivo: string | null
  created_at: string
}

export type AguaExtraFila = { id: string; carga_id: string; at: string; litros: number; despues_de_terminar: boolean; usuario: string | null; origen: string }

const hoy0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString() }

/** Qué puesto se ve en este equipo: la planta real (por defecto) o el simulador (spec 2026-12-17, 14.1). */
export const CLAVE_PUESTO = "rebucret_carga_puesto"
export const preferidoGuardado = (): "real" | "simulador" | null => {
  try { const v = window.localStorage.getItem(CLAVE_PUESTO); return v === "simulador" || v === "real" ? v : null } catch { return null }
}

export function usarDatosCarga(plantId: string, cadaMs: number, preferido: "real" | "simulador" | null = null) {
  const [puesto, setPuesto] = useState<Puesto | null>(null)
  const [puestos, setPuestos] = useState<Puesto[]>([])
  const [sinMigracion, setSinMigracion] = useState(false)
  /** Falta la migración del puente (202612171200): no existen vivo/vivo_at */
  const [sinMigracionPuente, setSinMigracionPuente] = useState(false)
  const [vivo, setVivo] = useState<{ vivo: Record<string, any> | null; vivo_at: string | null } | null>(null)
  const [ctx, setCtx] = useState<Contexto | null>(null)
  const [formulas, setFormulas] = useState<(FormulaSistema & { usos?: number })[]>([])
  const [cargas, setCargas] = useState<CargaFila[]>([])
  const [alertas, setAlertas] = useState<AlertaFila[]>([])
  const [extras, setExtras] = useState<AguaExtraFila[]>([])
  const [mixers, setMixers] = useState<{ id: string; license_plate: string }[]>([])
  const [cargando, setCargando] = useState(true)

  const leer = useCallback(async () => {
    if (!plantId) return
    const sb = createClient()
    const lista = await cargarPuestos(sb, plantId)
    setPuestos(lista)
    const p = elegirPuesto(lista, preferido)
    // ¿Está la migración del puente? (sin ella no hay planta real ni columnas vivo/vivo_at)
    if (lista.length) setSinMigracionPuente(!lista.some((x) => "vivo" in x))
    if (!p) {
      // ¿no hay puesto o no está la tabla?
      const { error } = await sb.from("puestos_carga").select("id").limit(1)
      setSinMigracion(!!error)
      setPuesto(null); setCtx(null); setCargando(false)
      return
    }
    setSinMigracion(false)
    setPuesto(p)
    const [c, cg, al] = await Promise.all([
      cargarContexto(sb, p),
      sb.from("cargas").select("*, formulas(code), mixers(license_plate)").eq("puesto_id", p.id)
        .or(`estado.in.(${[...ESTADOS_COLA, ...ESTADOS_PLANTA].join(",")}),created_at.gte."${hoy0()}",fin_at.gte."${hoy0()}"`)
        .order("created_at"),
      sb.from("alertas_carga").select("*").eq("puesto_id", p.id).order("created_at", { ascending: false }).limit(150),
    ])
    const filas = ((cg.data || []) as CargaFila[]).map((x) => ({ ...x, m3: Number(x.m3) || 0 }))
    const ids = filas.map((x) => x.dispatch_id).filter(Boolean) as string[]
    // Lo programado elegido que espera el remito (17/12): obra del pedido y número de viaje
    const esperan = filas.filter((x) => !x.dispatch_id && x.pedido_id)
    const pedIds = [...new Set(esperan.map((x) => x.pedido_id as string))]
    const viaIds = [...new Set(esperan.map((x) => x.viaje_id).filter(Boolean) as string[])]
    // Si esas lecturas fallan, la pantalla sigue (solo falta el nombre de la obra)
    const sinFallar = (q: PromiseLike<{ data: unknown }>) => Promise.resolve(q).then((r: any) => ({ data: r?.data || [] }), () => ({ data: [] }))
    // Super: los pedidos de las cargas (se piden junto con lo demás; sin la columna con_super, sinFallar da vacío)
    const pedCargas = [...new Set(filas.map((x) => x.pedido_id).filter(Boolean) as string[])]
    const [ds, gps, ex, ps, vs, sps] = await Promise.all([
      ids.length ? sb.from("dispatches").select("id, created_at, dispatch_date, quantity_m3, scheduled_dispatch_id, clients(name), construction_sites(name), dispatch_materials(quantity, materials(tipo))").in("id", ids) : Promise.resolve({ data: [] }),
      ids.length ? sb.from("viajes_gps").select("dispatch_id, salida_planta").in("dispatch_id", ids) : Promise.resolve({ data: [] }),
      filas.length ? sb.from("cargas_agua_extra").select("*").in("carga_id", filas.map((x) => x.id)).order("at") : Promise.resolve({ data: [] }),
      pedIds.length ? sinFallar(sb.from("scheduled_dispatches").select("id, clients(name), construction_sites(name)").in("id", pedIds)) : Promise.resolve({ data: [] }),
      viaIds.length ? sinFallar(sb.from("viajes").select("id, n").in("id", viaIds)) : Promise.resolve({ data: [] }),
      pedCargas.length ? sinFallar(sb.from("scheduled_dispatches").select("id, con_super").in("id", pedCargas)) : Promise.resolve({ data: [] }),
    ])
    const porP = new Map(((ps.data || []) as any[]).map((p) => [p.id, p]))
    const porV = new Map(((vs.data || []) as any[]).map((v) => [v.id, v]))
    for (const f of esperan) {
      const p = porP.get(f.pedido_id as string)
      f.programado = { obra: p?.construction_sites?.name || "", cliente: p?.clients?.name || "", viaje_n: f.viaje_id ? porV.get(f.viaje_id)?.n ?? null : null }
    }
    const porD = new Map(((ds.data || []) as any[]).map((d) => [d.id, d]))
    const salida = new Map(((gps.data || []) as any[]).map((g) => [g.dispatch_id, g.salida_planta]))
    for (const f of filas) {
      const d = f.dispatch_id ? porD.get(f.dispatch_id) : null
      // Fibra del camión (25/11): la que guardó el despacho (material tipo fibra), para mostrar kg y bolsitas
      const fibraKg = kgFibraDeMateriales(d?.dispatch_materials)
      f.despacho = d ? { created_at: d.created_at, dispatch_date: d.dispatch_date, quantity_m3: Number(d.quantity_m3), cliente: d.clients?.name || "", obra: d.construction_sites?.name || "", fibra_kg: fibraKg } : null
      f.salida_gps = f.dispatch_id ? salida.get(f.dispatch_id) || null : null
    }
    // Super: qué pedidos van con super. Normalmente alcanza con el pedido de la carga (leído arriba, en paralelo); solo
    // si alguna carga no lo tiene y su despacho sí, se pide aparte. Si la lectura falla (sin la columna con_super), no
    // aparece la etiqueta y la pantalla sigue igual
    const conSuper = new Set(((sps.data || []) as any[]).filter((p) => p.con_super === true).map((p) => p.id))
    const leidos = new Set(((sps.data || []) as any[]).map((p) => p.id))
    const pedidoDe = (f: CargaFila) => f.pedido_id || (f.dispatch_id ? porD.get(f.dispatch_id)?.scheduled_dispatch_id : null) || null
    const faltan = [...new Set(filas.map(pedidoDe).filter((id): id is string => !!id && !leidos.has(id)))]
    // (si la primera lectura no trajo nada, la columna no está: no se vuelve a probar)
    if (faltan.length && !(pedCargas.length > 0 && leidos.size === 0)) {
      const { data: extra } = await sinFallar(sb.from("scheduled_dispatches").select("id, con_super").in("id", faltan))
      for (const p of (extra || []) as any[]) if (p.con_super === true) conSuper.add(p.id)
    }
    for (const f of filas) {
      const pid = pedidoDe(f)
      if (pid && conSuper.has(pid)) f.con_super = true
    }
    // Fuera de la cola: cargas de despachos ya borrados y órdenes de prueba de otros días
    const ok = !(ds as any).error
    const enCola = (f: CargaFila) => ESTADOS_COLA.includes(f.estado)
    const visibles = filas.filter((f) => !(enCola(f) && ((ok && f.origen === "sistema" && f.dispatch_id && !f.despacho) || (f.origen === "prueba" && f.created_at < hoy0()))))
    setCtx(c)
    setCargas(visibles)
    setAlertas((al.data || []) as AlertaFila[])
    setExtras(((ex.data || []) as AguaExtraFila[]).map((x) => ({ ...x, litros: Number(x.litros) })))
    setCargando(false)
  }, [plantId, preferido])

  // Planta en vivo (puesto real): solo vivo y vivo_at, cada 1 s mientras la planta carga y cada 2 s si no, solo con la
  // pestaña a la vista. Un solo temporizador que se reprograma después de cada lectura (nunca dos a la vez). Si una
  // lectura falla o llega una más vieja que la que se ve, queda el último valor (nada se vacía ni parpadea).
  const puestoReal = puesto?.sistema === "indumix" ? puesto.id : null
  useEffect(() => {
    if (!puestoReal) { setVivo(null); return }
    const sb = createClient()
    setVivo(null) // al cambiar de puesto no queda dibujado el vivo del anterior
    let vivoOk = true
    let activo = true
    let t: ReturnType<typeof setTimeout> | null = null
    let ultimoAt: string | null = null
    let cargandoAhora = false
    const programar = () => { if (activo) t = setTimeout(leerVivo, cargandoAhora ? 1000 : 2000) }
    const leerVivo = async () => {
      t = null
      if (document.visibilityState === "visible" && vivoOk) {
        try {
          const { data, error } = await sb.from("puestos_carga").select("vivo, vivo_at").eq("id", puestoReal).maybeSingle()
          if (!activo) return
          if (error) { if (/vivo/.test(error.message || "")) { vivoOk = false; setSinMigracionPuente(true) } }
          else if (data) {
            const at: string | null = data.vivo_at ?? null
            // Misma señal que la que se ve: no se vuelve a dibujar; una más vieja (respuesta atrasada): se ignora
            if (at !== ultimoAt && !(at && ultimoAt && Date.parse(at) < Date.parse(ultimoAt))) {
              ultimoAt = at
              cargandoAhora = data.vivo?.actividad === "cargando"
              setVivo({ vivo: data.vivo ?? null, vivo_at: at })
            }
          }
        } catch { /* se queda el último valor; se vuelve a probar en la próxima */ }
      }
      programar()
    }
    void leerVivo()
    return () => { activo = false; if (t) clearTimeout(t) }
  }, [puestoReal])

  // Fórmulas de la planta (con lo que se usaron en 6 meses, para armar las recetas del simulador) y camiones: una vez
  useEffect(() => {
    if (!plantId) return
    const sb = createClient()
    cargarFormulas(sb, { plantId }).then(async (fs) => {
      const desde = new Date(Date.now() - 183 * 86400_000).toISOString()
      const { data } = await sb.from("dispatches").select("formula_id").eq("plant_id", plantId).gte("dispatch_date", desde).limit(20000)
      const usos = new Map<string, number>()
      for (const d of (data || []) as { formula_id: string }[]) usos.set(d.formula_id, (usos.get(d.formula_id) || 0) + 1)
      setFormulas(fs.map((f) => ({ ...f, usos: usos.get(f.id) || 0 })).sort((a, b) => a.code.localeCompare(b.code)))
    })
    sb.from("mixers").select("id, license_plate").eq("active", true).order("license_plate").then((r: any) => setMixers(r.data || []))
  }, [plantId])

  useEffect(() => {
    setCargando(true)
    leer()
    const t = setInterval(() => { if (document.visibilityState === "visible") leer() }, cadaMs)
    return () => clearInterval(t)
  }, [leer, cadaMs])

  return { puesto, puestos, sinMigracion, sinMigracionPuente, vivo, ctx, formulas, cargas, alertas, extras, mixers, cargando, leer }
}
