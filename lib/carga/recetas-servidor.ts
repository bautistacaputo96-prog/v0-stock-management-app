/**
 * Guardar las recetas leídas de la planta (spec 2026-12-23, 9.2), compartido por:
 * - `POST /api/carga/recetas` (el simulador: igual que antes);
 * - `POST /api/carga/puente/recetas` (el puente v4: barrido, lectura pasiva del editor o tabla directa).
 *
 * Una versión nueva por huella (la anterior NUNCA se pisa); si la huella ya existe, solo actualiza `ultima_lectura_at`.
 * Alertas `receta_cambiada` (abierta) / `receta_nueva` (cerrada sola). Regla de la «primera lectura del puente»: si el
 * puente lee por primera vez un número que ya tenía versión (cargada a mano o por el simulador) y solo cambian nombre u
 * orden (los números son iguales), la alerta nace `cerrada_sola`.
 *
 * Sin Supabase propio: recibe `sb` (en las rutas, la clave de servicio; en las pruebas, una base falsa).
 */
import { diferenciasReceta, huellaReceta, valoresReceta } from "@/lib/carga/receta"
import { aRecetaLeida, type RecetaLeida } from "@/lib/carga/datos"
import { SALIDAS, type RecetaPlanta } from "@/lib/carga/tipos"
import { recetaDesdeCampos } from "@/lib/carga/indumix"

type SB = { from: (t: string) => any }

/** Hora corta de Argentina (como `hhmmAR` de servidor.ts, sin traer Supabase). */
const hhmm = (t: string | null | undefined) =>
  t ? new Date(t).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false }) : "?"


/** ¿Los números por salida son iguales (solo cambian nombre, nombres de salida u orden)? */
export function mismosNumeros(a: Pick<RecetaPlanta, "salidas" | "habilitada">, b: Pick<RecetaPlanta, "salidas" | "habilitada">): boolean {
  const va = valoresReceta(a), vb = valoresReceta(b)
  return a.habilitada === b.habilitada && SALIDAS.every((s) => Math.abs(Number(va[s] ?? 0) - Number(vb[s] ?? 0)) < 1e-9)
}

export type ResultadoRecetas = {
  nuevas: number
  cambios: number
  /** números con una alerta `receta_cambiada` abierta en esta lectura */
  cambiadas: number[]
  /** números leídos (todas las recetas que llegaron) */
  numeros: number[]
  /** ids de las versiones nuevas (para que el puente falso las borre con --limpiar) */
  ids_nuevas: string[]
}

/**
 * Guarda las recetas leídas. `primeras` = números que el puente lee por primera vez (regla de la primera lectura; el
 * simulador no la usa). `simulada` va en el detalle de las alertas (como antes).
 */
export async function guardarRecetasLeidas(
  sb: SB,
  puesto: { id: string; sistema: string },
  recetas: RecetaPlanta[],
  leida: string,
  o: { origen: "simulador" | "barrido" | "editor" | "directa"; primeras?: Set<number> } = { origen: "simulador" },
): Promise<ResultadoRecetas> {
  const { data: act } = await sb.from("recetas_planta_actual").select("*").eq("puesto_id", puesto.id)
  const actuales = new Map<number, RecetaLeida>(((act || []) as Record<string, unknown>[]).map((x) => { const rl = aRecetaLeida(x); return [rl.numero, rl] as const }))
  const simulada = puesto.sistema === "simulador"
  const nota = o.origen === "simulador" ? "Indumix no dice quién la cambió. Se guardó la versión anterior." : `Leída por el puente (${o.origen}). Indumix no dice quién la cambió. Se guardó la versión anterior.`
  let nuevas = 0, cambios = 0
  const cambiadas: number[] = []
  const idsNuevas: string[] = []
  for (const rec of recetas) {
    const numero = rec.numero
    const huella = huellaReceta(rec)
    const ant = actuales.get(numero) || null
    const { data: ya } = await sb.from("recetas_planta").select("id").eq("puesto_id", puesto.id).eq("numero", numero).eq("huella", huella).limit(1)
    if (ya?.length) {
      await sb.from("recetas_planta").update({ ultima_lectura_at: leida }).eq("id", ya[0].id)
      if (ant && ant.huella === huella) continue
    } else {
      const { data: ins, error: e } = await sb.from("recetas_planta").insert({ puesto_id: puesto.id, numero, nombre: rec.nombre, habilitada: rec.habilitada, valores: rec.salidas, huella, primera_lectura_at: leida, ultima_lectura_at: leida }).select("id").single()
      if (e) throw e
      nuevas++
      idsNuevas.push(ins.id)
      if (!ant && !rec.salidas.some((s) => s.valor > 0)) continue // una vacía que aparece por primera vez no avisa
      const dif = diferenciasReceta(ant, rec)
      // Primera lectura del puente de un número que ya tenía versión: si solo cambió nombre u orden, no es un aviso
      const primera = !!ant && !!o.primeras?.has(numero) && mismosNumeros(ant, rec)
      await sb.from("alertas_carga").insert({
        puesto_id: puesto.id, tipo: ant ? "receta_cambiada" : "receta_nueva", receta_numero: numero, receta_planta_id: ins.id,
        titulo: ant
          ? (primera ? `Receta ${numero}: primera lectura del puente (mismos números, cambió nombre u orden)` : `La receta ${numero} cambió en Indumix entre ${hhmm(ant.ultima_lectura_at)} y ${hhmm(leida)}`)
          : `Receta ${numero} leída por primera vez («${rec.nombre || "sin nombre"}»)`,
        detalle: { diferencias: dif, anterior_id: ant?.id ?? null, simulada, nota, ...(o.origen !== "simulador" ? { origen: o.origen } : {}) },
        estado: ant && !primera ? "abierta" : "cerrada_sola",
      })
      if (ant && !primera) { cambios++; cambiadas.push(numero) }
      continue
    }
    // Volvió a una versión que ya se había leído antes (A → B → A): también es un cambio
    if (ant && ant.huella !== huella) {
      await sb.from("alertas_carga").insert({
        puesto_id: puesto.id, tipo: "receta_cambiada", receta_numero: numero, receta_planta_id: ya![0].id,
        titulo: `La receta ${numero} cambió en Indumix entre ${hhmm(ant.ultima_lectura_at)} y ${hhmm(leida)}`,
        detalle: { diferencias: diferenciasReceta(ant, rec), anterior_id: ant.id, simulada, ...(o.origen !== "simulador" ? { origen: o.origen } : {}) },
      })
      cambios++
      cambiadas.push(numero)
    }
  }
  return { nuevas, cambios, cambiadas, numeros: recetas.map((r) => r.numero), ids_nuevas: idsNuevas }
}

// ───────────────────────────── Recetas que sube el puente v4 (POST /api/carga/puente/recetas) ─────────────────────────────

/** Topes de la ruta (9.2): envíos por hora y un `completo` cada tanto. */
export const TOPE_RECETAS_HORA = 30
export const COMPLETO_CADA_MS = 10 * 60_000
/** Si hubo un `receta_editada` (ya avisado) del mismo número hace menos que esto, el cambio no vuelve a avisar. */
export const AVISO_YA_DADO_MS = 30 * 60_000

/**
 * Lo que hace la ruta con un envío válido del puente (sin la credencial ni el CORS): aparta las recetas con campos
 * malos, guarda las demás, graba el evento `recetas_leidas` (pedido único) y avisa en la campanita los cambios que no
 * se avisaron ya como `receta_editada`. Lo del puente falso no avisa a nadie. `despues` corre la recomparación con las
 * fórmulas (sincronizarAlertasReceta y, si corresponde, recalcularBloqueos): en las pruebas se inyecta.
 *
 * Puente falso contra un puesto REAL (I-C, modo «solo avisar»): valida, NO escribe en `recetas_planta`, no abre
 * alertas, no avisa y no corre `despues`; deja el evento `recetas_leidas` marcado (`falso`, `solo_aviso`,
 * `habria_guardado`, `habria_cambiadas`) y responde `habria_guardado`. Contra el simulador guarda como siempre. Los
 * envíos del falso y los del puente real no se cuentan entre sí (topes, «completo» cada 10 min, primera lectura).
 */
export async function procesarRecetasPuente(
  sb: SB,
  puesto: { id: string; sistema: string; etapa: string },
  cuerpo: { instancia: string; pc_at: string; origen: "barrido" | "editor" | "directa"; completo: boolean; recetas: { numero: number; campos: Record<string, unknown> }[] },
  o: {
    ahora: number
    leida: string
    registrar: (e: { carga_id: null; puesto_id: string; tipo: string; at: string; detalle: Record<string, unknown>; usuario: string; pedido: string }) => Promise<boolean>
    avisar: (nombres: string[], aviso: { tipo: string; titulo: string; texto: string; link: string; datos: Record<string, unknown> }) => Promise<unknown>
    aQuien: string[]
    usuario: string
    falso: boolean
    despues?: () => Promise<unknown>
  },
): Promise<{ ok: true; duplicado?: boolean; guardadas: number; apartadas: { numero: number; motivo: string }[]; nuevas: number; cambiadas: number[]; solo_aviso?: boolean; habria_guardado?: number; habria_cambiadas?: number[] } | { ok: false; error: string; status: number }> {
  const soloAviso = o.falso && puesto.sistema !== "simulador"
  // Lo del falso y lo del puente real no se cuentan entre sí
  const delMismo = (d: Record<string, unknown> | null | undefined) => (d?.falso === true) === o.falso
  const desde = new Date(o.ahora - 3600_000).toISOString()
  const { data: ult } = await sb.from("cargas_eventos").select("id, at, detalle").eq("puesto_id", puesto.id).eq("tipo", "recetas_leidas").gte("at", desde).limit(200)
  const previos = ((ult || []) as { at: string; detalle: Record<string, unknown> | null }[]).filter((p) => delMismo(p.detalle))
  if (previos.length >= TOPE_RECETAS_HORA) return { ok: false, error: "Demasiados envíos de recetas en la última hora.", status: 429 }
  if (cuerpo.completo && previos.some((p) => p.detalle?.completo === true && o.ahora - Date.parse(p.at) < COMPLETO_CADA_MS)) {
    return { ok: false, error: "Ya se leyeron las 20 recetas hace menos de 10 minutos.", status: 429 }
  }
  // Cada receta se valida sola: una mala se aparta, no tumba las demás
  const buenas: RecetaPlanta[] = []
  const apartadas: { numero: number; motivo: string }[] = []
  for (const r of cuerpo.recetas) {
    const x = recetaDesdeCampos(r.numero, r.campos)
    if (x.ok) buenas.push(x.receta)
    else apartadas.push({ numero: r.numero, motivo: x.motivo })
  }
  const pedido = `${o.falso ? "falso-" : ""}rl:${puesto.id}:${cuerpo.instancia}:${cuerpo.pc_at}`
  const { data: ya } = await sb.from("cargas_eventos").select("id").eq("pedido", pedido).limit(1)
  if (ya?.length) return { ok: true, duplicado: true, guardadas: 0, apartadas, nuevas: 0, cambiadas: [] }
  // Números que el puente nunca leyó (regla de la primera lectura)
  const { data: hist } = await sb.from("cargas_eventos").select("detalle").eq("puesto_id", puesto.id).eq("tipo", "recetas_leidas").limit(1000)
  const leidosAntes = new Set<number>()
  for (const h of (hist || []) as { detalle: Record<string, unknown> | null }[]) if (delMismo(h.detalle)) for (const n of (Array.isArray(h.detalle?.numeros) ? h.detalle!.numeros : []) as number[]) leidosAntes.add(Number(n))
  if (soloAviso) {
    // Solo leer: qué habría cambiado contra las versiones actuales del puesto real
    const { data: act } = await sb.from("recetas_planta_actual").select("numero, huella").eq("puesto_id", puesto.id)
    const huellas = new Map(((act || []) as { numero: number; huella: string }[]).map((x) => [Number(x.numero), x.huella]))
    const habriaCambiadas = buenas.filter((b) => huellas.has(b.numero) && huellas.get(b.numero) !== huellaReceta(b)).map((b) => b.numero)
    await o.registrar({
      carga_id: null, puesto_id: puesto.id, tipo: "recetas_leidas", at: o.leida, usuario: o.usuario, pedido,
      detalle: { origen: cuerpo.origen, completo: cuerpo.completo, numeros: buenas.map((b) => b.numero), nuevas: 0, cambiadas: [], apartadas, ids_nuevas: [], falso: true, solo_aviso: true, habria_guardado: buenas.length, habria_cambiadas: habriaCambiadas },
    })
    return { ok: true, solo_aviso: true, guardadas: 0, habria_guardado: buenas.length, habria_cambiadas: habriaCambiadas, apartadas, nuevas: 0, cambiadas: [] }
  }
  const primeras = new Set(buenas.map((b) => b.numero).filter((n) => !leidosAntes.has(n)))
  const r = buenas.length ? await guardarRecetasLeidas(sb, puesto, buenas, o.leida, { origen: cuerpo.origen, primeras }) : { nuevas: 0, cambios: 0, cambiadas: [] as number[], numeros: [] as number[], ids_nuevas: [] as string[] }
  await o.registrar({
    carga_id: null, puesto_id: puesto.id, tipo: "recetas_leidas", at: o.leida, usuario: o.usuario, pedido,
    detalle: { origen: cuerpo.origen, completo: cuerpo.completo, numeros: r.numeros, nuevas: r.nuevas, cambiadas: r.cambiadas, apartadas, ids_nuevas: r.ids_nuevas, ...(o.falso ? { falso: true } : {}) },
  })
  // Campanita por cada receta cambiada, salvo que ya se haya avisado como «receta_editada» (el detector del puente)
  if (r.cambiadas.length && !o.falso) {
    const { data: ed } = await sb.from("cargas_eventos").select("detalle, at").eq("puesto_id", puesto.id).eq("tipo", "receta_editada").gte("at", new Date(o.ahora - AVISO_YA_DADO_MS).toISOString()).limit(50)
    const avisadas = new Set<number>(((ed || []) as { detalle: Record<string, unknown> | null }[]).map((e) => Number(e.detalle?.receta)).filter((n) => Number.isFinite(n)))
    const sinAviso = r.cambiadas.filter((n) => !avisadas.has(n))
    if (sinAviso.length) {
      await o.avisar(o.aQuien, {
        tipo: "receta_cambiada",
        titulo: sinAviso.length === 1 ? `La receta ${sinAviso[0]} cambió en Indumix` : `Cambiaron ${sinAviso.length} recetas en Indumix (${sinAviso.join(", ")})`,
        texto: "Lo vio el puente al leer las recetas. Se guardó la versión anterior. Mirá Carga › Recetas de la planta.",
        link: "/carga?pestana=recetas",
        datos: { puesto_id: puesto.id, recetas: sinAviso, origen: cuerpo.origen },
      })
    }
  }
  if (o.despues && (buenas.length || apartadas.length)) await o.despues()
  return { ok: true, guardadas: buenas.length, apartadas, nuevas: r.nuevas, cambiadas: r.cambiadas }
}
