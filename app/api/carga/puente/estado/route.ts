import { sbServicio } from "@/lib/auth/servidor"
import { configPuente, derivaMs, horaCorregida, LIMITE_ESTADO, normalizarVivo, validarEstado, EVENTOS_DE_CARGA } from "@/lib/carga/indumix"
import { TEXTO_FALTA_MIGRACION, errorPuente, exigirPuente, guardarVivo, json, leerCuerpo, opciones } from "@/lib/carga/puente-servidor"
import { procesarEventoCarga, proximaVigente, registrarEventoSb, USUARIO_PUENTE, yaProcesadoSb } from "@/lib/carga/emparejar-servidor"

export const dynamic = "force-dynamic"

export const OPTIONS = (req: Request) => opciones(req)

/**
 * Estado en vivo del puente de lectura (spec 2026-12-17, 6.4 y 12): pisa `puestos_carga.vivo/vivo_at` (como mucho
 * uno cada 1,5 s por puesto: si no, 429) y procesa los eventos que trae, en orden (cada uno una sola vez, por su id).
 * Los de carga (carga_nueva, carga_terminada, visto_tarde, fin_sospechado) crean o completan la carga del contador
 * (9.2). Nunca toca Indumix, el despacho ni el stock.
 * Responde {ok, eventos: {id: "ok" | "duplicado" | "rechazado"}, config_cambio?}.
 */
export async function POST(req: Request) {
  let origen: string | null = null
  try {
    const sb = sbServicio()
    const x = await exigirPuente(req, sb)
    if (!x.ok) return x.respuesta
    origen = x.origen
    const texto = await leerCuerpo(req, LIMITE_ESTADO)
    if (texto == null) return json({ error: "El envío es demasiado grande." }, 413, origen)
    const v = validarEstado(texto)
    if (!v.ok) return json({ error: v.error }, v.status, origen)
    const c = v.cuerpo
    const ahora = Date.now()
    const deriva = derivaMs(c.pc_at, ahora) ?? 0
    const g = await guardarVivo(sb, x.puesto.id, normalizarVivo(c, deriva, ahora), ahora)
    if (g === "sin_migracion") return json({ error: TEXTO_FALTA_MIGRACION }, 409, origen)
    if (g === "frecuencia") return json({ error: "Demasiado seguido." }, 429, origen, { "Retry-After": "2" })

    const resultado: Record<string, "ok" | "duplicado" | "rechazado"> = {}
    if (c.eventos.length) await proximaVigente(sb, x.puesto.id, ahora) // vence las "Próxima carga" de más de 2 h
    for (const ev of c.eventos) {
      const pedido = `pte:${ev.id}`
      if (await yaProcesadoSb(sb, pedido)) { resultado[ev.id] = "duplicado"; continue }
      const at = ev.at_pc ? horaCorregida(ev.at_pc, deriva, ahora) : null
      if (ev.at_pc && !at) { resultado[ev.id] = "rechazado"; continue }
      let cargaId: string | null = null
      let detalle: Record<string, unknown> = { ...ev.datos, contador: ev.contador, fin_estimado: ev.fin_estimado || undefined, instancia: c.instancia }
      if (EVENTOS_DE_CARGA.includes(ev.tipo)) {
        const r = await procesarEventoCarga(sb, x.puesto, ev, at, ahora)
        cargaId = r.carga_id
        detalle = { ...detalle, accion: r.accion, union: r.union ?? undefined }
      }
      const nuevo = await registrarEventoSb(sb, { carga_id: cargaId, puesto_id: x.puesto.id, tipo: ev.tipo, at: at || new Date(ahora).toISOString(), detalle, usuario: USUARIO_PUENTE, pedido })
      resultado[ev.id] = nuevo ? "ok" : "duplicado"
    }
    const cfg = configPuente({ puesto: { id: x.puesto.id, nombre: x.puesto.nombre, etapa: x.puesto.etapa }, lee_reportes: x.credencial.lee_reportes })
    return json({ ok: true, eventos: resultado, ...(c.config_v && c.config_v !== cfg.config_v ? { config_cambio: true } : {}) }, 200, origen)
  } catch (e) {
    return errorPuente(e, origen)
  }
}
