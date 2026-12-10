"use client"
/**
 * Zomatik · NP de áridos desde el navegador (docs/specs/2026-12-03-np-aridos.md). Nunca habla con Zomatik: todo pasa por
 * /api/zomatik/np-aridos (servidor). La salida y su anulación van directo a la base, con el permiso de la sesión
 * (registrar_salida_arido / anular_salida_arido).
 */
import { MSJ_TRAER } from "@/lib/zomatik/np"
import type { MotivoArido, SinVincular } from "@/lib/zomatik/np-aridos"
import type { MaterialElegible, NpAridoVista, ResultadoVincular, VinculoMaterial } from "@/lib/zomatik/np-aridos-servidor"

export type { MaterialElegible, NpAridoVista, RenglonAridoVista, ResultadoVincular, SalidaAridoVista, VinculoMaterial } from "@/lib/zomatik/np-aridos-servidor"

export type RespuestaTraerArido =
  | { ok: true; yaEstaba: boolean; np: NpAridoVista; avisos: string[] }
  | { ok: false; motivo: MotivoArido; error: string; sinVincular?: SinVincular[]; materiales?: MaterialElegible[] }

async function json(r: Response) {
  return r.json().catch(() => ({}))
}

async function conCorte<T>(ms: number, f: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController()
  const corte = setTimeout(() => ctrl.abort(), ms)
  try {
    return await f(ctrl.signal)
  } finally {
    clearTimeout(corte)
  }
}

/** Las NP de áridos abiertas de la planta. `activo` = false: sin la llave, sin la migración o sin permiso (no se muestra
 *  nada). `fallo`: la base o la red fallaron (auditoría 10/12: antes también daba `activo` false y el bloque desaparecía
 *  callado; la planta cargaba la salida sin NP). */
export async function cargarNpsArido(plantId: string): Promise<{ activo: boolean; nps: NpAridoVista[]; fallo?: true }> {
  try {
    return await conCorte(20_000, async (signal) => {
      const r = await fetch(`/api/zomatik/np-aridos?plant_id=${encodeURIComponent(plantId)}`, { cache: "no-store", signal })
      if (r.status === 401 || r.status === 403) return { activo: false, nps: [] }
      if (!r.ok) return { activo: false, nps: [], fallo: true }
      const j = await json(r)
      if (j?.ok !== true) return { activo: false, nps: [], fallo: true }
      return { activo: j?.activo === true, nps: (j?.nps as NpAridoVista[]) || [] }
    })
  } catch {
    return { activo: false, nps: [], fallo: true }
  }
}

async function post(cuerpo: Record<string, unknown>, ms: number): Promise<{ status: number; j: Record<string, unknown> }> {
  return conCorte(ms, async (signal) => {
    const r = await fetch("/api/zomatik/np-aridos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo), signal })
    return { status: r.status, j: (await json(r)) as Record<string, unknown> }
  })
}

/** «Buscar» la NP por su número (60 s como mucho). Lo que no responde: «Sin conexión.». */
export async function traerNpArido(numero: string, plantId: string): Promise<RespuestaTraerArido> {
  try {
    const { status, j } = await post({ accion: "traer", numero, plant_id: plantId }, 60_000)
    if (status === 200 && j?.ok) return j as unknown as RespuestaTraerArido
    return {
      ok: false, motivo: (j?.motivo as MotivoArido) || "datos", error: (j?.error as string) || `Error ${status}`,
      ...(j?.sinVincular ? { sinVincular: j.sinVincular as SinVincular[] } : {}),
      ...(j?.materiales ? { materiales: j.materiales as MaterialElegible[] } : {}),
    }
  } catch {
    return { ok: false, motivo: "sin_conexion", error: MSJ_TRAER.sin_conexion }
  }
}

/** Vincular (o quitar, con `articuloCodigo` null). 409 `reemplaza` / `en_otro`: hay que confirmar y repetir con la marca. */
export async function vincularMaterialArido(o: {
  materialId: string; plantId: string; articuloCodigo: number | null; reemplazar?: boolean; mover?: boolean; motivo?: string
}): Promise<ResultadoVincular> {
  try {
    const { status, j } = await post({
      accion: "vincular", material_id: o.materialId, plant_id: o.plantId, articulo_codigo: o.articuloCodigo,
      reemplazar: !!o.reemplazar, mover: !!o.mover, ...(o.motivo ? { motivo: o.motivo } : {}),
    }, 20_000)
    if (status === 200 && j?.ok) return { ok: true }
    return { ...(j as object), ok: false, status, error: (j?.error as string) || `Error ${status}` } as ResultadoVincular
  } catch {
    return { ok: false, status: 0, error: MSJ_TRAER.sin_conexion }
  }
}

/** Los áridos de la planta con su artículo de Zomatik. `migracion` false: sin la migración (no se muestra nada). */
export async function cargarVinculos(plantId: string): Promise<{ migracion: boolean; materiales: VinculoMaterial[] }> {
  try {
    return await conCorte(20_000, async (signal) => {
      const r = await fetch(`/api/zomatik/np-aridos?vinculos=1&plant_id=${encodeURIComponent(plantId)}`, { cache: "no-store", signal })
      if (!r.ok) return { migracion: false, materiales: [] }
      const j = await json(r)
      return { migracion: j?.migracion === true, materiales: (j?.materiales as VinculoMaterial[]) || [] }
    })
  } catch {
    return { migracion: false, materiales: [] }
  }
}

export async function cerrarNpArido(npId: string, motivo: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const { status, j } = await post({ accion: "cerrar", np_id: npId, motivo }, 20_000)
    return status === 200 && j?.ok ? { ok: true } : { ok: false, error: (j?.error as string) || `Error ${status}` }
  } catch {
    return { ok: false, error: MSJ_TRAER.sin_conexion }
  }
}

/** La salida contra la NP (una transacción de la base, por /api/zomatik/np-aridos). `supera`: la base pide confirmación.
 *  Con el remito automático de la planta, el servidor lanza el robot solo. */
export async function registrarSalidaArido(p: {
  np_id: string; plant_id: string; fecha: string; patente: string; notes: string; created_by: string
  supera_confirmado: boolean; renglones: { renglon_id: string; toneladas: number }[]
}): Promise<{ ok: true; salidaId: string | null; remitir: boolean } | { ok: false; supera: boolean; error: string }> {
  try {
    const { status, j } = await post({ accion: "salida", ...p }, 30_000)
    if (status === 200 && j?.ok) return { ok: true, salidaId: (j.salida_id as string) ?? null, remitir: j.remitir === true }
    return { ok: false, supera: j?.supera === true, error: (j?.error as string) || `Error ${status}` }
  } catch {
    return { ok: false, supera: false, error: MSJ_TRAER.sin_conexion }
  }
}

/** `sinDevolver`: los materiales que no devolvieron stock porque hubo un recuento después de la salida. */
export async function anularSalidaArido(p: { salida_id: string; motivo: string; confirmado_sin_remito?: boolean }): Promise<{ ok: boolean; error?: string; sinDevolver?: string[] }> {
  try {
    const { status, j } = await post({ accion: "anular", ...p }, 20_000)
    if (status === 200 && j?.ok) return { ok: true, sinDevolver: Array.isArray(j.sin_devolver) ? (j.sin_devolver as unknown[]).map(String) : [] }
    return { ok: false, error: (j?.error as string) || `Error ${status}` }
  } catch {
    return { ok: false, error: MSJ_TRAER.sin_conexion }
  }
}

/** «Remitir ahora» (fase 2): el robot remite la salida después de responder. */
export async function remitirSalidaArido(salidaId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const { status, j } = await post({ accion: "remitir", salida_id: salidaId }, 20_000)
    return status === 200 && j?.ok ? { ok: true } : { ok: false, error: (j?.error as string) || `Error ${status}` }
  } catch {
    return { ok: false, error: MSJ_TRAER.sin_conexion }
  }
}

/** «Ya está remitido a mano» (solo gerencial): la salida queda 'a_mano' con ese número, sin anular. */
export async function remitoAridoAMano(p: { salida_id: string; numero: string; motivo: string; confirmar_repetido?: boolean }): Promise<{ ok: boolean; error?: string; repetido?: boolean }> {
  try {
    const { status, j } = await post({ accion: "a_mano", ...p }, 20_000)
    return status === 200 && j?.ok ? { ok: true } : { ok: false, error: (j?.error as string) || `Error ${status}`, ...(j?.repetido === true ? { repetido: true } : {}) }
  } catch {
    return { ok: false, error: MSJ_TRAER.sin_conexion }
  }
}
