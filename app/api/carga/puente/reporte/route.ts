import { sbServicio } from "@/lib/auth/servidor"
import { derivaMs, horaCorregida, LIMITE_REPORTE, MAPA_REPORTE_PRUEBA, textoHuellaReporte, validarReporte } from "@/lib/carga/indumix"
import { huellaReporte } from "@/lib/carga/puente-credencial"
import { errorPuente, exigirPuente, json, leerCuerpo, opciones } from "@/lib/carga/puente-servidor"
import { procesarReporte } from "@/lib/carga/emparejar-servidor"

export const dynamic = "force-dynamic"

export const OPTIONS = (req: Request) => opciones(req)

/**
 * Un reporte de Indumix (spec 2026-12-17, 7.3 y 9.3). Solo llega con la llave `lee_reportes` prendida. Completa la
 * carga del mismo contador (sin cambiar su despacho) o la crea. Máximo 30 por hora por puesto.
 * Responde {ok, duplicado?, descartado?, carga_id, union}.
 */
export async function POST(req: Request) {
  let origen: string | null = null
  try {
    const sb = sbServicio()
    const x = await exigirPuente(req, sb)
    if (!x.ok) return x.respuesta
    origen = x.origen
    const texto = await leerCuerpo(req, LIMITE_REPORTE)
    if (texto == null) return json({ error: "El envío es demasiado grande." }, 413, origen)
    const v = validarReporte(texto)
    if (!v.ok) return json({ error: v.error }, v.status, origen)
    // La llave cuida las escrituras en Indumix; el puente falso no escribe en Indumix, así que no la pide (para probar el
    // preview sin prender la llave del puesto real mientras el puente de la planta está abierto)
    const falso = v.cuerpo.instancia.startsWith("falso")
    if (!falso && !x.credencial.lee_reportes) return json({ error: "La lectura de reportes está apagada en el sistema." }, 409, origen)
    const ahora = Date.now()
    const { data: ult } = await sb.from("cargas_eventos").select("id").eq("puesto_id", x.puesto.id).eq("tipo", "reporte").gte("created_at", new Date(ahora - 3600_000).toISOString()).limit(31)
    if ((ult || []).length >= 30) return json({ error: "Demasiados reportes en la última hora." }, 429, origen, { "Retry-After": "300" })
    const deriva = derivaMs(v.cuerpo.pc_at, ahora) ?? 0
    // El puente falso (instancia «falso…») usa el mapa de prueba, con la humedad y los textos «confirmados»
    const r = await procesarReporte(sb, x.puesto, v.cuerpo, {
      huella: huellaReporte(textoHuellaReporte(x.puesto.id, v.cuerpo.crudo)), deriva, ahora, corregir: (pc) => (pc ? horaCorregida(pc, deriva, ahora) : null),
      ...(falso ? { mapa: MAPA_REPORTE_PRUEBA, humedadConfirmada: true, textosConfirmados: true, falso: true } : {}),
    })
    return json(r, 200, origen)
  } catch (e) {
    return errorPuente(e, origen)
  }
}
