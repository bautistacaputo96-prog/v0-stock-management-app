import { sbServicio } from "@/lib/auth/servidor"
import { configPuente } from "@/lib/carga/indumix"
import { errorPuente, exigirPuente, json, opciones } from "@/lib/carga/puente-servidor"

export const dynamic = "force-dynamic"

/** Preflight CORS (solo el origen de Indumix). */
export const OPTIONS = (req: Request) => opciones(req)

/**
 * Configuración del puente de lectura (spec 2026-12-17, 12): listas de variables PARA LEER, intervalo, cuándo sube el
 * contador y las llaves `lee_reportes` y `lee_recetas` (spec 2026-12-23). Nunca trae qué escribir. Pide la credencial del puesto.
 */
export async function GET(req: Request) {
  let origen: string | null = null
  try {
    const x = await exigirPuente(req, sbServicio())
    if (!x.ok) return x.respuesta
    origen = x.origen
    return json(configPuente({ puesto: { id: x.puesto.id, nombre: x.puesto.nombre, etapa: x.puesto.etapa }, lee_reportes: x.credencial.lee_reportes, lee_recetas: x.credencial.lee_recetas }), 200, origen)
  } catch (e) {
    return errorPuente(e, origen)
  }
}
