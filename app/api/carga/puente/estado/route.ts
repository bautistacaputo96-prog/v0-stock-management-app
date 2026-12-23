import { sbServicio } from "@/lib/auth/servidor"
import { configPuente, derivaMs, instanciasRecientes, LIMITE_ESTADO, normalizarVivo, validarEstado } from "@/lib/carga/indumix"
import { TEXTO_FALTA_MIGRACION, errorPuente, exigirPuente, guardarVivo, json, leerCuerpo, opciones } from "@/lib/carga/puente-servidor"
import { procesarEventosEstado, reintentarAuto, revisarHumedad } from "@/lib/carga/emparejar-servidor"


/** Última vez que corrió el reintento automático por puesto (en memoria de la instancia; alcanza para espaciarlo) */
const ultimoReintento = new Map<string, number>()
const REINTENTO_CADA_MS = 60_000
/** Comparación de la humedad de Indumix con la medida del día (spec 2026-12-23, 10.1): como mucho cada 10 min por puesto */
const ultimaHumedad = new Map<string, number>()
const HUMEDAD_CADA_MS = 10 * 60_000

export const dynamic = "force-dynamic"

export const OPTIONS = (req: Request) => opciones(req)

/**
 * Estado en vivo del puente de lectura (spec 2026-12-17, 6.4 y 12): pisa `puestos_carga.vivo/vivo_at` (como mucho
 * uno cada 0,5 s por puesto: si no, 429; el puente v3 manda 1 por segundo cargando) y procesa los eventos que trae,
 * en orden (cada uno una sola vez, por su id). Sin eventos, cada envío son 3 consultas (credencial, puesto y el vivo);
 * el reintento automático sigue como mucho 1 por minuto por puesto.
 * Los de carga (carga_nueva, carga_terminada, visto_tarde, fin_sospechado) crean o completan la carga del contador
 * (9.2). Nunca toca Indumix, el despacho ni el stock.
 * Cuerpo `v: 1` (scripts v2/v3) igual que siempre; `v: 2` (v4) suma extras, demora, cuarentena y estado de recetas.
 * Responde {ok, eventos: {id: "ok" | "duplicado" | "rechazado"}, instancias, config_cambio?}: `instancias` = puentes
 * distintos vistos en 2 min (con más de uno, el v4 no escribe).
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
    const instancias = instanciasRecientes(x.puesto.vivo?.instancias, c.instancia, ahora)
    const vivo = normalizarVivo(c, deriva, ahora, { prueba: c.instancia.startsWith("falso"), instancias })
    const g = await guardarVivo(sb, x.puesto.id, vivo, ahora)
    if (g === "sin_migracion") return json({ error: TEXTO_FALTA_MIGRACION }, 409, origen)
    if (g === "frecuencia") return json({ error: "Demasiado seguido." }, 429, origen, { "Retry-After": "2" })

    // Eventos en orden: cada uno se graba primero (por su id) y después se procesa (M4); tope de cargas por hora (M5)
    const resultado = await procesarEventosEstado(sb, x.puesto, c.eventos, { deriva, ahora, instancia: c.instancia })
    // M1: las cargas sin despacho de las últimas 2 h, otra vez por el automático (un despacho grabado después).
    // Como mucho una vez por minuto por puesto, o cuando llegan eventos (revisión 17/12: cada 2–5 s eran ~50 consultas)
    const ultimo = ultimoReintento.get(x.puesto.id) ?? 0
    if (c.eventos.length || ahora - ultimo >= REINTENTO_CADA_MS) {
      ultimoReintento.set(x.puesto.id, ahora)
      await reintentarAuto(sb, x.puesto, ahora)
    }
    // Humedad de Indumix contra la medida del día (campanita a los de Carga · editar, una vez por día y material); nunca frena el estado
    const hayHumedad = c.eventos.some((e) => e.tipo === "humedad")
    if (vivo.humedad && vivo.confirmados?.humedad && (hayHumedad || ahora - (ultimaHumedad.get(x.puesto.id) ?? 0) >= HUMEDAD_CADA_MS)) {
      ultimaHumedad.set(x.puesto.id, ahora)
      await revisarHumedad(sb, x.puesto, vivo.humedad, ahora, { falso: c.instancia.startsWith("falso") })
    }
    const cfg = configPuente({ puesto: { id: x.puesto.id, nombre: x.puesto.nombre, etapa: x.puesto.etapa }, lee_reportes: x.credencial.lee_reportes, lee_recetas: x.credencial.lee_recetas })
    return json({ ok: true, eventos: resultado, instancias: instancias.length, ...(c.config_v && c.config_v !== cfg.config_v ? { config_cambio: true } : {}) }, 200, origen)
  } catch (e) {
    return errorPuente(e, origen)
  }
}
