/**
 * Zomatik · NP sin programar (docs/specs/2026-12-08-np-sin-programar.md).
 *
 *   GET  /api/zomatik/np/sin-programar[?plant_id=…]   la sección «NP sin programar» de Programación (programacion.ver).
 *        { activo, puedeGenerar, nps, bombeo } · sin la migración { sinMigracion: true, nps: [] }. Sin montos.
 *        `bombeo` (spec 2026-12-09, 7.2): { campos: la tabla tiene las columnas del bombeo, plantas: las que tienen la
 *        llave del bombeo prendida }. `preciosItems`: la tabla tiene las columnas de los precios por renglón (no es un
 *        precio; spec 2026-12-09-np-sp-precio-items).
 *   POST { accion: "crear", id, datos, precio_m3?, remito?, descarte? }   genera la NP sin pedido (gerenciales o
 *        precios_np.editar, D16). `id`: uuid de la pantalla (uno por apertura: el doble clic no duplica). `precio_m3`
 *        solo cuenta con precios_np.editar (si no, se ignora). `descarte: { motivo }`: «Generar igual» (D7).
 *        `precios_items: { bombeo_m3?, bomba?, fibra_kg? }`: precios por renglón, también solo con precios_np.editar;
 *        sin la migración de esas columnas → 503 y no se genera (D5 de np-sp-precio-items).
 *        200 { ok, np_id } · 409 { freno: true, error, saldo } · 422 { error } · 503 { sinMigracion: true }.
 *   POST { accion: "generar", np_id }   «Generar ahora» de una pendiente o con error (programacion.cargar).
 *   POST { accion: "anular", np_id }    «Anular» antes de que salga en Zomatik (programacion.cargar, D14).
 * Después de crear o generar, el robot de siempre la toma (`procesarNp({ npId })`, después de responder).
 */
import { NextResponse, after } from "next/server"
import { exigirSesion, respuestaError, respuestaModoLocal, sbServicio } from "@/lib/auth/servidor"
import { puedeCon, puedeGenerarNpSinProgramar } from "@/lib/permisos"
import { precioDelCuerpo, preciosItemsDelCuerpo } from "@/lib/zomatik/np"
import { MSJ_SIN_PROGRAMAR } from "@/lib/zomatik/sin-programar"
import { bombeoDe, faltaMigracion, plantasNp, procesarNp } from "@/lib/zomatik/np-servidor"
import { anularSinProgramar, crearSinProgramar, hayBombeoSinProgramar, hayPreciosItemsSinProgramar, haySinProgramar, npsSinProgramar, paraGenerar } from "@/lib/zomatik/sin-programar-servidor"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const uuid = (s: unknown) => (typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s) ? s : null)

const json = (body: unknown, status = 200) => {
  const res = NextResponse.json(body, { status })
  res.headers.set("Cache-Control", "no-store")
  return res
}

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const u = r.sesion.usuario
    if (!puedeCon(u, "programacion", "ver")) return json({ error: "No tenés acceso a Programación." }, 403)
    const sb = sbServicio()
    try {
      if (!(await haySinProgramar(sb))) return json({ sinMigracion: true, nps: [] })
      const plantId = uuid(new URL(req.url).searchParams.get("plant_id"))
      const [nps, plantas, campos, preciosItems] = await Promise.all([npsSinProgramar({ sb, plantId }), plantasNp(sb), hayBombeoSinProgramar(sb), hayPreciosItemsSinProgramar(sb)])
      const bombeo = { campos, plantas: Object.values(plantas).filter((p) => !!bombeoDe(p)).map((p) => p.id) }
      return json({ activo: Object.values(plantas).some((p) => p.zomatik_np_activo), puedeGenerar: puedeGenerarNpSinProgramar(u), nps, bombeo, preciosItems })
    } catch (e) {
      if (faltaMigracion(e)) return json({ sinMigracion: true, nps: [] })
      throw e
    }
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  const inicio = Date.now()
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const s = r.sesion
    const u = s.usuario
    if (s.local) return respuestaModoLocal()
    const body = await req.json().catch(() => ({}))
    const accion = String(body?.accion || "")
    const sb = sbServicio()

    if (accion === "crear") {
      if (!puedeGenerarNpSinProgramar(u)) return json({ error: MSJ_SIN_PROGRAMAR.sin_permiso }, 403)
      const id = uuid(body?.id)
      if (!id || !body?.datos || typeof body.datos !== "object") return json({ error: "Faltan datos" }, 400)
      // Precio por m³ (D6): sin «Precio en la NP» se ignora; con el permiso, se valida como en el pedido
      const conPrecio = puedeCon(u, "precios_np", "editar")
      const pc = precioDelCuerpo(body, conPrecio)
      if ("error" in pc) return json({ error: pc.error }, 400)
      // Precios por renglón (spec 2026-12-09-np-sp-precio-items): igual que el del hormigón, solo con el permiso
      const pi = preciosItemsDelCuerpo(body, conPrecio)
      if ("error" in pi) return json({ error: pi.error }, 400)
      const motivo = typeof body?.descarte?.motivo === "string" ? body.descarte.motivo : null
      const out = await crearSinProgramar({
        sb, datos: body.datos, id, usuario: u.name, usuarioId: u.id ?? null, puedePrecio: conPrecio,
        ...("precio" in pc ? { precio: pc.precio } : {}), descarte: motivo ? { motivo } : null, preciosItems: pi,
      })
      if (out.estado === "sin_migracion_precios") return json({ sinMigracion: true, error: out.error }, 503)
      if (out.estado === "sin_migracion") return json({ sinMigracion: true, error: MSJ_SIN_PROGRAMAR.sin_migracion }, 503)
      if (out.estado === "freno") return json({ freno: true, error: out.error, saldo: out.saldo }, 409)
      if (out.estado === "error") return json({ error: out.error }, 422)
      if (!out.yaEstaba) after(() => procesarNp({ usuario: u.name, npId: out.np_id, inicio }).catch((e) => console.error("[zomatik-np] procesar sin programar", e?.message)))
      return json({ ok: true, np_id: out.np_id })
    }

    if (accion === "generar" || accion === "anular") {
      if (!puedeCon(u, "programacion", "cargar")) return json({ error: "Es de Programación." }, 403)
      const id = uuid(body?.np_id)
      if (!id) return json({ error: "Faltan datos" }, 400)
      if (!(await haySinProgramar(sb))) return json({ sinMigracion: true, error: MSJ_SIN_PROGRAMAR.sin_migracion }, 503)
      if (accion === "anular") {
        const out = await anularSinProgramar(sb, id, u.name)
        return out.ok ? json({ ok: true }) : json({ error: out.error }, 409)
      }
      const ok = await paraGenerar(sb, id)
      if (!ok.ok) return json({ error: ok.error }, 409)
      after(() => procesarNp({ usuario: u.name, npId: id, inicio }).catch((e) => console.error("[zomatik-np] procesar sin programar", e?.message)))
      return json({ ok: true })
    }

    return json({ error: "Acción desconocida" }, 400)
  } catch (e) {
    return respuestaError(e)
  }
}
