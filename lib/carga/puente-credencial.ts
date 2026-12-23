/**
 * Credencial del puesto del puente (spec 2026-12-17, D4 y 6.2). SOLO servidor: usa `crypto` de Node.
 *
 * - Formato: `rbp1.<id del puesto>.<43 caracteres base64url>` (32 bytes aleatorios).
 * - Se guarda en `integraciones` (tabla que solo lee el servidor): clave `carga_puente:<id del puesto>`, valor JSON
 *   {hash, creado_at, creado_por, ultimos4, lee_reportes, lee_recetas}. Nunca el token. Las dos llaves arrancan apagadas.
 * - Se compara sha256(secreto) con `timingSafeEqual`.
 *
 * Sin imports de otros archivos del proyecto (se prueba con `node --test`).
 */
import { createHash, randomBytes, timingSafeEqual } from "crypto"

const RE_UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
export const RE_TOKEN = new RegExp(`^rbp1\\.(${RE_UUID})\\.([A-Za-z0-9_-]{43})$`)

export const claveIntegracion = (puestoId: string) => `carga_puente:${puestoId}`

export type CredencialGuardada = { hash: string; creado_at: string; creado_por: string; ultimos4: string; lee_reportes: boolean; lee_recetas: boolean }

export const sha256 = (t: string) => createHash("sha256").update(t, "utf8").digest("hex")

/** Un token nuevo para el puesto y lo que se guarda (sin el token). */
export function generarCredencial(puestoId: string, por: string, ahora: Date = new Date()): { token: string; guardado: CredencialGuardada } {
  if (!new RegExp(`^${RE_UUID}$`).test(puestoId)) throw new Error("Puesto inválido.")
  const secreto = randomBytes(32).toString("base64url")
  const token = `rbp1.${puestoId}.${secreto}`
  return { token, guardado: { hash: sha256(secreto), creado_at: ahora.toISOString(), creado_por: por, ultimos4: secreto.slice(-4), lee_reportes: false, lee_recetas: false } }
}

/** El token del encabezado `Authorization: Bearer …` → {puestoId, secreto}, o null si no tiene el formato exacto. */
export function leerToken(encabezado: string | null | undefined): { puestoId: string; secreto: string } | null {
  const m = String(encabezado ?? "").match(/^Bearer (\S{1,200})$/)
  const t = m ? m[1].match(RE_TOKEN) : null
  return t ? { puestoId: t[1], secreto: t[2] } : null
}

/** Lo guardado en `integraciones.valor` (texto JSON) → objeto, o null si no se entiende. */
export function leerGuardado(valor: unknown): CredencialGuardada | null {
  try {
    const x = typeof valor === "string" ? JSON.parse(valor) : valor
    if (!x || typeof x !== "object" || typeof x.hash !== "string" || !/^[a-f0-9]{64}$/.test(x.hash)) return null
    return { hash: x.hash, creado_at: String(x.creado_at || ""), creado_por: String(x.creado_por || ""), ultimos4: String(x.ultimos4 || ""), lee_reportes: x.lee_reportes === true, lee_recetas: x.lee_recetas === true }
  } catch {
    return null
  }
}

/** Las llaves del puente (spec 2026-12-23, V6): cada una se prende y apaga sola; las dos arrancan apagadas. */
export const LLAVES_PUENTE = ["lee_reportes", "lee_recetas"] as const
export type LlavePuente = (typeof LLAVES_PUENTE)[number]

/** Lo guardado con UNA llave cambiada (la otra queda como estaba). */
export function cambiarLlave(g: CredencialGuardada, llave: LlavePuente, valor: boolean): CredencialGuardada {
  if (!LLAVES_PUENTE.includes(llave)) throw new Error("Llave desconocida.")
  return { ...g, [llave]: valor === true }
}

/** ¿El secreto corresponde a lo guardado? Nunca tira error. */
export function verificarSecreto(secreto: string, guardado: CredencialGuardada | null): boolean {
  try {
    if (!guardado) return false
    const a = Buffer.from(sha256(secreto), "hex")
    const b = Buffer.from(guardado.hash, "hex")
    return a.length === b.length && timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** Huella de un reporte de Indumix (7.3): sha256 del texto que arma `textoHuellaReporte`. */
export const huellaReporte = (texto: string) => sha256(texto).slice(0, 40)
