/**
 * Rutas del puente de lectura (/api/carga/puente/*) · SOLO servidor (spec 2026-12-17, 6.2 a 6.4 y 12).
 *
 * - CORS: solo para el origen de Indumix (PUENTE_ORIGENES, por defecto http://192.168.0.10), sin cookies. Un pedido
 *   con otro Origin, o sin Origin, se rechaza con 403. Esto frena navegadores: la seguridad es la credencial.
 * - Credencial del puesto (lib/carga/puente-credencial.ts): solo sirve para el puesto del token, con sistema
 *   'indumix', activo y no apagado.
 * - Cuerpos leídos como texto y cortados en el límite (413).
 *
 * Recibe el cliente de Supabase por parámetro (la ruta le pasa el de la clave de servicio): así se prueba sin la base.
 */
import { origenesPermitidos } from "@/lib/carga/indumix"
import { claveIntegracion, leerGuardado, leerToken, verificarSecreto, type CredencialGuardada } from "@/lib/carga/puente-credencial"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = any

export const origenes = () => origenesPermitidos(process.env.PUENTE_ORIGENES)

/** Encabezados CORS para un origen permitido (6.3). Sin Allow-Credentials. */
export function encabezadosCors(origen: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origen,
    "Access-Control-Allow-Methods": "GET, POST",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  }
}

/** El origen del pedido si está permitido; si no, null. */
export function origenPermitido(req: Request, lista: string[] = origenes()): string | null {
  const o = req.headers.get("origin")
  return o && lista.includes(o) ? o : null
}

/** Respuesta JSON con los encabezados CORS del origen (si lo hay). */
export function json(cuerpo: unknown, status = 200, origen: string | null = null, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(origen ? encabezadosCors(origen) : { Vary: "Origin" }), ...extra },
  })
}

/** OPTIONS (preflight): con el origen permitido, 204 con CORS; si no, 403 sin ACAO. */
export function opciones(req: Request, lista: string[] = origenes()): Response {
  const o = origenPermitido(req, lista)
  if (!o) return new Response(null, { status: 403, headers: { Vary: "Origin" } })
  return new Response(null, { status: 204, headers: encabezadosCors(o) })
}

/** El cuerpo como texto, cortado en `max` bytes. null si es más grande (por content-length o por el largo real). */
export async function leerCuerpo(req: Request, max: number): Promise<string | null> {
  const cl = Number(req.headers.get("content-length") || 0)
  if (cl > max) return null
  const lector = req.body?.getReader()
  if (!lector) return ""
  const partes: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    total += value.byteLength
    if (total > max) { try { await lector.cancel() } catch { /* nada */ } return null }
    partes.push(value)
  }
  const todo = new Uint8Array(total)
  let i = 0
  for (const p of partes) { todo.set(p, i); i += p.byteLength }
  return new TextDecoder().decode(todo)
}

export type PuestoPuente = { id: string; plant_id: string; nombre: string; sistema: string; etapa: string; activo: boolean; tolerancias?: unknown; vivo?: Record<string, unknown> | null }

export type ExigidoPuente =
  | { ok: true; origen: string; puesto: PuestoPuente; credencial: CredencialGuardada }
  | { ok: false; respuesta: Response }

/**
 * Origen + credencial + puesto (6.2): el token tiene el formato exacto, su hash coincide con el guardado para ESE
 * puesto, y el puesto es indumix, activo y no apagado. Trae también el último `vivo` (para contar las instancias del
 * puente sin otra consulta; spec 2026-12-23, 9.1).
 */
export async function exigirPuente(req: Request, sb: SB, lista: string[] = origenes()): Promise<ExigidoPuente> {
  const origen = origenPermitido(req, lista)
  if (!origen) return { ok: false, respuesta: json({ error: "Origen no permitido." }, 403) }
  const t = leerToken(req.headers.get("authorization"))
  if (!t) return { ok: false, respuesta: json({ error: "Código del puesto rechazado." }, 401, origen) }
  // Si la base no contesta, 503 (el puente reintenta): un 401 lo frena hasta que le peguen otro código
  const noDisponible = () => ({ ok: false as const, respuesta: json({ error: "El sistema no pudo leer la base: se reintenta." }, 503, origen, { "Retry-After": "30" }) })
  const { data: fila, error: e1 } = await sb.from("integraciones").select("valor").eq("clave", claveIntegracion(t.puestoId)).maybeSingle()
  if (e1) return noDisponible()
  const guardado = leerGuardado(fila?.valor)
  if (!verificarSecreto(t.secreto, guardado)) return { ok: false, respuesta: json({ error: "Código del puesto rechazado." }, 401, origen) }
  const { data: p, error: e2 } = await sb.from("puestos_carga").select("id, plant_id, nombre, sistema, etapa, activo, tolerancias, vivo").eq("id", t.puestoId).maybeSingle()
  if (e2) return noDisponible()
  if (!p || p.sistema !== "indumix") return { ok: false, respuesta: json({ error: "Código del puesto rechazado." }, 401, origen) }
  if (p.activo === false || p.etapa === "apagado") return { ok: false, respuesta: json({ error: "El puesto está apagado en el sistema." }, 409, origen) }
  return { ok: true, origen, puesto: p as PuestoPuente, credencial: guardado! }
}

/** ¿El error de la base es porque falta la migración del puente (columnas vivo/vivo_at)? */
export const faltaMigracionPuente = (e: { message?: string; code?: string } | null | undefined) =>
  !!e && (/vivo/.test(e.message || "") || e.code === "42703" || e.code === "PGRST204")

export const TEXTO_FALTA_MIGRACION = "Falta aplicar en la base la migración del puente (202612171200_carga_puente_lectura.sql)."

/**
 * Separación mínima entre dos estados del mismo puesto. El puente v3 manda 1 por segundo mientras la planta carga, de a
 * uno (nunca dos a la vez): con la demora de la red dos envíos seguidos pueden llegar a menos de 1 s, así que el tope
 * queda en 0,5 s (antes 1,5 s, cuando el puente mandaba cada 3 s). Sigue frenando a un puente que se dispare.
 */
export const VIVO_MIN_MS = 500

/**
 * Estado en vivo con límite de frecuencia (6.4): se pisa solo si el anterior tiene más de VIVO_MIN_MS. Devuelve
 * "ok" | "frecuencia" | "sin_migracion".
 */
export async function guardarVivo(sb: SB, puestoId: string, vivo: unknown, ahora: number): Promise<"ok" | "frecuencia" | "sin_migracion"> {
  const limite = new Date(ahora - VIVO_MIN_MS).toISOString()
  const { data, error } = await sb.from("puestos_carga").update({ vivo, vivo_at: new Date(ahora).toISOString() })
    .eq("id", puestoId).or(`vivo_at.is.null,vivo_at.lt."${limite}"`).select("id")
  if (error) {
    if (faltaMigracionPuente(error)) return "sin_migracion"
    throw error
  }
  return data?.length ? "ok" : "frecuencia"
}

/** Un error del servidor sin detalles internos, con CORS. */
export function errorPuente(e: unknown, origen: string | null): Response {
  console.error("[puente]", (e as Error)?.message || e)
  return json({ error: "Error del servidor." }, 500, origen)
}
