import { sbServicio } from "@/lib/auth/servidor"
import { derivaMs, LIMITE_DIAGNOSTICO, validarDiagnostico } from "@/lib/carga/indumix"
import { errorPuente, exigirPuente, json, leerCuerpo, opciones } from "@/lib/carga/puente-servidor"
import { registrarEventoSb, USUARIO_PUENTE } from "@/lib/carga/emparejar-servidor"

export const dynamic = "force-dynamic"

export const OPTIONS = (req: Request) => opciones(req)

/**
 * Diagnóstico del puente (spec 2026-12-17, 7.4): la tabla de variables, una grabación o lo que pidió la pantalla de
 * Indumix ("Escuchar") o «Descubrir» del v4 (los nombres sacados de los archivos de la pantalla, spec 2026-12-23, 5.1). Queda en cargas_eventos (tipo 'diagnostico', sin carga) y se ve en /carga › Puente de la planta.
 * Como mucho uno cada 30 s.
 */
export async function POST(req: Request) {
  let origen: string | null = null
  try {
    const sb = sbServicio()
    const x = await exigirPuente(req, sb)
    if (!x.ok) return x.respuesta
    origen = x.origen
    const texto = await leerCuerpo(req, LIMITE_DIAGNOSTICO)
    if (texto == null) return json({ error: "El envío es demasiado grande." }, 413, origen)
    const v = validarDiagnostico(texto)
    if (!v.ok) return json({ error: v.error }, v.status, origen)
    const ahora = Date.now()
    const { data: ult } = await sb.from("cargas_eventos").select("id").eq("puesto_id", x.puesto.id).eq("tipo", "diagnostico").gte("created_at", new Date(ahora - 30_000).toISOString()).limit(1)
    if (ult?.length) return json({ error: "Esperá 30 segundos entre diagnósticos." }, 429, origen, { "Retry-After": "30" })
    await registrarEventoSb(sb, { carga_id: null, puesto_id: x.puesto.id, tipo: "diagnostico", at: new Date(ahora).toISOString(), detalle: { ...v.cuerpo, deriva_s: Math.round((derivaMs(v.cuerpo.pc_at, ahora) ?? 0) / 1000) }, usuario: USUARIO_PUENTE })
    return json({ ok: true }, 200, origen)
  } catch (e) {
    return errorPuente(e, origen)
  }
}
