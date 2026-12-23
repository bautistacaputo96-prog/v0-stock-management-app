import { sbServicio } from "@/lib/auth/servidor"
import { derivaMs, horaCorregida, LIMITE_RECETAS, validarRecetas } from "@/lib/carga/indumix"
import { errorPuente, exigirPuente, json, leerCuerpo, opciones } from "@/lib/carga/puente-servidor"
import { AVISO_RECETA_EDITADA, USUARIO_FALSO, USUARIO_PUENTE, registrarEventoSb } from "@/lib/carga/emparejar-servidor"
import { procesarRecetasPuente } from "@/lib/carga/recetas-servidor"
import { cargarPuestoPorId, mandaOrdenes } from "@/lib/carga/datos"
import { contextoServidor, recalcularBloqueos, sincronizarAlertasReceta } from "@/lib/carga/servidor"
import { notificar } from "@/lib/avisos-servidor"

export const dynamic = "force-dynamic"

export const OPTIONS = (req: Request) => opciones(req)

/**
 * Las recetas que leyó el puente v4 (spec 2026-12-23, 9.2). Credencial del puesto y CORS como las otras rutas del
 * puente. `origen: "barrido"` o `"directa"` piden la llave `lee_recetas` (son las que mueven el índice de RECETAS);
 * `"editor"` (lectura pasiva, sin escribir) va siempre. ≤ 20 recetas, 16 KB, ≤ 30 envíos por hora y un `completo` cada
 * 10 min. Una receta con campos malos se aparta y las demás se guardan. El puente falso contra un puesto real solo
 * valida y responde `habria_guardado` (no escribe en `recetas_planta` ni abre alertas; `procesarRecetasPuente`, I-C).
 * Responde {ok, guardadas, apartadas, nuevas, cambiadas, duplicado?}.
 */
export async function POST(req: Request) {
  let origen: string | null = null
  try {
    const sb = sbServicio()
    const x = await exigirPuente(req, sb)
    if (!x.ok) return x.respuesta
    origen = x.origen
    const texto = await leerCuerpo(req, LIMITE_RECETAS)
    if (texto == null) return json({ error: "El envío es demasiado grande." }, 413, origen)
    const v = validarRecetas(texto)
    if (!v.ok) return json({ error: v.error }, v.status, origen)
    // La llave cuida las escrituras en Indumix; el puente falso no escribe en Indumix, así que no la pide
    const falso = v.cuerpo.instancia.startsWith("falso")
    if (!falso && v.cuerpo.origen !== "editor" && !x.credencial.lee_recetas) return json({ error: "La lectura de las 20 recetas está apagada en el sistema." }, 409, origen)
    const ahora = Date.now()
    const deriva = derivaMs(v.cuerpo.pc_at, ahora) ?? 0
    const leida = horaCorregida(v.cuerpo.pc_at, deriva, ahora) || new Date(ahora).toISOString()
    const r = await procesarRecetasPuente(sb, x.puesto, v.cuerpo, {
      ahora, leida, falso, aQuien: AVISO_RECETA_EDITADA, usuario: falso ? USUARIO_FALSO : USUARIO_PUENTE,
      registrar: (e) => registrarEventoSb(sb, e),
      avisar: (nombres, aviso) => notificar(sb, nombres, aviso),
      // Recomparar con las fórmulas (abre o cierra las alertas de receta). Con el puesto en lectura NO se recalcula la
      // cola (V9: no se toca la «Próxima carga»; M9). Con el puente falso, nada: sus recetas son de prueba y no pueden
      // abrir ni cerrar alertas de las recetas reales (I5; `--limpiar` recompara al borrarlas)
      despues: falso ? undefined : async () => {
        const p = await cargarPuestoPorId(sb, x.puesto.id)
        if (!p) return
        const ctx = await contextoServidor(p)
        await sincronizarAlertasReceta(ctx, leida)
        if (mandaOrdenes(p)) await recalcularBloqueos(ctx)
      },
    })
    if (!r.ok) return json({ error: r.error }, r.status, origen, r.status === 429 ? { "Retry-After": "300" } : {})
    return json(r, 200, origen)
  } catch (e) {
    return errorPuente(e, origen)
  }
}
