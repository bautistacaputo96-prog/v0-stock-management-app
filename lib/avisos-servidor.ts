/**
 * Avisos dentro del sistema (la campanita del encabezado, 17/12/2026) · SOLO servidor.
 *
 * - Tabla `avisos_usuario` (migración 202612171500): un aviso por persona. La escribe y la lee solo el servidor con la
 *   clave de servicio; el navegador va por /api/avisos, que filtra por el usuario de la sesión.
 * - Sin la migración: `notificar` no graba nada (y no tira), y la ruta contesta `disponible: false` (no hay campanita).
 *
 * Recibe el cliente de Supabase por parámetro: se prueba sin la base.
 */
import { normalizarNombre } from "@/lib/permisos"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = any

export const TABLA_AVISOS = "avisos_usuario"
/** Los leídos que se siguen mostrando en la lista (además de todos los no leídos). */
export const LEIDOS_A_MOSTRAR = 30

export type Aviso = { tipo: string; titulo: string; texto: string; link?: string | null; datos?: Record<string, unknown> | null }
export type FilaAviso = { id: string; tipo: string; titulo: string; texto: string; link: string | null; creado_at: string; leido_at: string | null; datos: unknown }
export type ResultadoNotificar = { ok: boolean; enviados: string[]; sinUsuario: string[]; error?: string }

const COLUMNAS = "id, tipo, titulo, texto, link, creado_at, leido_at, datos"

/** Falta la tabla (migración sin correr): PostgREST contesta PGRST205 / 42P01. */
export function faltaTabla(e: { code?: string; message?: string } | null | undefined): boolean {
  if (!e) return false
  return e.code === "42P01" || e.code === "PGRST205" || (/avisos_usuario/.test(e.message || "") && /(does not exist|could not find)/i.test(e.message || ""))
}

/**
 * Un aviso para cada persona ACTIVA cuyo nombre esté en la lista (sin distinguir mayúsculas ni tildes). Nunca tira:
 * devuelve a quién se mandó, a quién no se encontró y, si falló, el error.
 */
export async function notificar(sb: SB, nombres: string[], aviso: Aviso): Promise<ResultadoNotificar> {
  const buscados = [...new Set((nombres || []).map(normalizarNombre).filter(Boolean))]
  if (!buscados.length) return { ok: true, enviados: [], sinUsuario: [] }
  try {
    const { data, error } = await sb.from("app_users").select("id, name").eq("active", true)
    if (error) throw error
    const usuarios = ((data || []) as { id: string; name: string }[]).filter((u) => buscados.includes(normalizarNombre(u.name)))
    const encontrados = new Set(usuarios.map((u) => normalizarNombre(u.name)))
    const sinUsuario = (nombres || []).filter((n) => !encontrados.has(normalizarNombre(n)))
    if (!usuarios.length) return { ok: true, enviados: [], sinUsuario }
    const filas = usuarios.map((u) => ({
      usuario_id: u.id, tipo: aviso.tipo, titulo: aviso.titulo, texto: aviso.texto, link: aviso.link ?? null, datos: aviso.datos ?? null,
    }))
    const { error: e2 } = await sb.from(TABLA_AVISOS).insert(filas)
    if (e2) throw e2
    return { ok: true, enviados: usuarios.map((u) => u.name), sinUsuario }
  } catch (e) {
    const err = e as { code?: string; message?: string }
    const msg = faltaTabla(err) ? "falta la tabla avisos_usuario (migración 202612171500 sin correr)" : err?.message || String(e)
    console.warn("[avisos] no se pudo notificar:", msg)
    return { ok: false, enviados: [], sinUsuario: [], error: msg }
  }
}

/** Los avisos de una persona: todos los no leídos y los últimos LEIDOS_A_MOSTRAR leídos. Sin la tabla: disponible false. */
export async function avisosDe(sb: SB, usuarioId: string): Promise<{ disponible: boolean; avisos: FilaAviso[]; noLeidos: number }> {
  const [a, b] = await Promise.all([
    sb.from(TABLA_AVISOS).select(COLUMNAS).eq("usuario_id", usuarioId).is("leido_at", null).order("creado_at", { ascending: false }).limit(200),
    sb.from(TABLA_AVISOS).select(COLUMNAS).eq("usuario_id", usuarioId).not("leido_at", "is", null).order("creado_at", { ascending: false }).limit(LEIDOS_A_MOSTRAR),
  ])
  const e = a.error || b.error
  if (e) {
    if (faltaTabla(e)) return { disponible: false, avisos: [], noLeidos: 0 }
    throw e
  }
  const noLeidos = (a.data || []) as FilaAviso[]
  const avisos = [...noLeidos, ...((b.data || []) as FilaAviso[])]
  return { disponible: true, avisos, noLeidos: noLeidos.length }
}

/** Marca como leído un aviso propio (o todos los propios). Siempre filtra por la persona: nunca toca avisos de otro. */
export async function marcarLeidos(sb: SB, usuarioId: string, o: { id?: string | null; todos?: boolean }, ahora: number = Date.now()): Promise<number> {
  if (!o.todos && !o.id) return 0
  let q = sb.from(TABLA_AVISOS).update({ leido_at: new Date(ahora).toISOString() }).eq("usuario_id", usuarioId).is("leido_at", null)
  if (!o.todos) q = q.eq("id", o.id)
  const { data, error } = await q.select("id")
  if (error) {
    if (faltaTabla(error)) return 0
    throw error
  }
  return (data || []).length
}
