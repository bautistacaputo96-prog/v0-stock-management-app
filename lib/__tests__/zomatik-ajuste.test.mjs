// Pruebas del ajuste de la NP a lo despachado al finalizar el pedido (docs/specs/2026-11-06-ajustar-np-al-finalizar.md,
// secciones 11 y 12, con las decisiones de la 15): el plan (pura), la factura, el robot con un navegador SIMULADO
// (lib/__fixtures__/zomatik-ajuste, lo de la NP facturada es SUPUESTO), la lista cerrada y el servidor con una base
// simulada en memoria. Sin red, sin Zomatik, sin la base real.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import * as A from "../zomatik/ajuste.ts"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as W from "../zomatik/web.ts"
import * as Z from "../zomatik/z1.ts"
import * as ZR from "../zomatik/z1-robot.ts"
import * as S from "../zomatik/z1-servidor.ts"
import * as AS from "../zomatik/ajuste-servidor.ts"
import { chipRemito, paraResolver } from "../zomatik/z1-cliente.ts"

const fxA = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const fxN = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
const fxZ = (f) => readFileSync(new URL(`../__fixtures__/zomatik-z1/${f}`, import.meta.url), "latin1")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const resp = (html, status = 200, location = null) => ({ status, location, html })
const conSuc = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
const HOY = N.hoyAR()
const PED = "1a2b3c4d-0000-4000-8000-000000000001"
const OTRO = "9f9f9f9f-0000-4000-8000-000000000002"
const MARCA_NP = N.marcaNp(PED, 1)
const opts = (extra = {}) => ({ hoy: HOY, azar: () => 7, boundary: "XX", ...extra })

// ===========================================================================
// 1. El plan (3.1 a 3.4 y 15)
// ===========================================================================

const uso = (id, np_id, m3, extra = {}) => ({ id, np_id, m3, activo: true, created_at: `2026-11-0${extra.dia || 1}T10:00:00Z`, despachado_fijo: null, ...extra })
const npA = (id, m3, extra = {}) => ({ id, n: 1, m3, estado: "ok", numero: "NP2 0001-00002090", zomatik_codigo: 157767, ...extra })
const desp = (m3s) => m3s.map((m3, i) => ({ id: `d${i + 1}`, m3, created_at: `2026-11-06T1${i}:00:00Z` }))
function entrada(extra = {}) {
  return {
    pedidoId: PED, status: "completed", despachos: desp([8, 8, 8, 8, 8]), remitirDesde: null,
    usosDelPedido: [uso("u1", "np1", 60)], nps: [npA("np1", 60)], usosSaldo: [], remitidoPorNp: { np1: 40 }, sinRemitir: 0, ...extra,
  }
}
const uno = (e) => {
  const p = A.planificarAjuste(e)
  assert.equal(p.length, 1)
  return p[0]
}

test("plan, Santa Rita: NP 60, se despacharon 40 en un día → editar 60 → 40", () => {
  const p = uno(entrada())
  assert.deepEqual([p.tipo, p.estado, p.m3_np, p.m3_objetivo, p.m3_despachado], ["editar", "pendiente", 60, 40, 40])
  assert.equal(A.textoAjuste(p), "NP2 0001-00002090 60 → 40 m³")
})

test("plan, varios días: 25 ya remitidos y 15 del martes → la NP queda en 40 (y el remito del martes espera 15 pendientes)", () => {
  const p = uno(entrada({ despachos: desp([12.5, 12.5, 15]), remitidoPorNp: { np1: 40 } }))
  assert.deepEqual([p.tipo, p.m3_objetivo], ["editar", 40])
  assert.equal(A.pendienteEsperado(40, 25), 15)
})

test("plan, NP compartida: el otro pedido activo reserva 20 → queda en 50, nunca menos", () => {
  const otroUso = { id: "u9", np_id: "np1", m3: 20, activo: true, created_at: "2026-11-01T09:00:00Z", despachado_fijo: null, pedido: { id: OTRO, status: "active", dispatched_m3: 0 } }
  const e = entrada({ usosDelPedido: [uso("u1", "np1", 40)], despachos: desp([10, 10, 10]), remitidoPorNp: { np1: 30 }, usosSaldo: [otroUso] })
  const p = uno(e)
  assert.deepEqual([p.tipo, p.m3_objetivo], ["editar", 50])
  // reservada de más (NP 55 con 40 + 20 reservados): alcanza con 30 + 20 → baja a 50
  assert.deepEqual([uno({ ...e, nps: [npA("np1", 55)] }).tipo, uno({ ...e, nps: [npA("np1", 55)] }).m3_objetivo], ["editar", 50])
  // si lo que reserva el otro más lo despachado no entra en la NP (habría que agrandarla sin un exceso de este pedido) → revisar
  const mal = uno({ ...e, nps: [npA("np1", 45)] })
  assert.deepEqual([mal.tipo, mal.estado], [null, "revisar"])
  assert.equal(mal.mensaje, "La NP2 0001-00002090 tiene 50 m³ despachados o reservados y es de 45 m³. No se tocó: revisala.")
})

test("plan, NP compartida con saldo libre (decisión 16): NP 70, este reservó 40 y despachó 30, otro activo reserva 20 → 50 (baja también los 10 libres)", () => {
  const otroUso = { id: "u9", np_id: "np1", m3: 20, activo: true, created_at: "2026-11-01T09:00:00Z", despachado_fijo: null, pedido: { id: OTRO, status: "active", dispatched_m3: 0 } }
  const p = uno(entrada({ nps: [npA("np1", 70)], usosDelPedido: [uso("u1", "np1", 40)], despachos: desp([10, 10, 10]), remitidoPorNp: { np1: 30 }, usosSaldo: [otroUso] }))
  assert.deepEqual([p.tipo, p.estado, p.m3_objetivo], ["editar", "pendiente", 50]) // con la regla del 06/11 quedaba en 60
  // el otro pedido activo ya despachó más de lo que reserva: el piso es lo despachado por él
  const pasado = { ...otroUso, pedido: { ...otroUso.pedido, dispatched_m3: 24 } }
  assert.equal(uno(entrada({ nps: [npA("np1", 70)], usosDelPedido: [uso("u1", "np1", 40)], despachos: desp([10, 10, 10]), remitidoPorNp: { np1: 30 }, usosSaldo: [pasado] })).m3_objetivo, 54)
})

test("plan, NP compartida con un pedido CERRADO que despachó más de lo que reservó: cuenta lo despachado (NP 70, B reservó 20 y despachó 25, este 40/30 → 55)", () => {
  const cerrado = { id: "u8", np_id: "np1", m3: 20, activo: true, created_at: "2026-11-01T09:00:00Z", despachado_fijo: null, pedido: { id: OTRO, status: "completed", dispatched_m3: 25 } }
  const e = entrada({ nps: [npA("np1", 70)], usosDelPedido: [uso("u1", "np1", 40)], despachos: desp([10, 10, 10]), remitidoPorNp: { np1: 30 }, usosSaldo: [cerrado] })
  assert.deepEqual([uno(e).tipo, uno(e).m3_objetivo], ["editar", 55]) // con el menor entre reservado y despachado daba 50
  assert.equal(uno({ ...e, usosSaldo: [{ ...cerrado, pedido: { ...cerrado.pedido, status: "cancelled" } }] }).m3_objetivo, 55)
  assert.equal(A.comprometidoOtros("np1", [cerrado]), 25)
  // un uso desvinculado del mismo pedido (su foto) no se cuenta como "otros pedidos" en el mensaje
  const ida = uso("u0b", "np1", 10, { activo: false, despachado_fijo: 12, created_at: "2026-10-31T10:00:00Z" })
  const mal = uno(entrada({ nps: [npA("np1", 40)], usosDelPedido: [ida, uso("u1", "np1", 40)], despachos: desp([12, 10, 10, 10]), remitidoPorNp: { np1: 30 } }))
  assert.equal(mal.estado, "revisar")
  assert.equal(mal.mensaje, "La NP2 0001-00002090 tiene 42 m³ despachados o reservados y es de 40 m³. No se tocó: revisala.")
})

test("plan, A.A. Arquitectura (decisión 16): NP 6, el pedido se editó a 4 antes de despachar (uso 4) y se despacharon 4 → 6 → 4", () => {
  const p = uno(entrada({ nps: [npA("np1", 6, { numero: "NP2 0001-00002114" })], usosDelPedido: [uso("u1", "np1", 4)], despachos: desp([4]), remitidoPorNp: { np1: 4 } }))
  assert.deepEqual([p.tipo, p.estado, p.m3_np, p.m3_uso, p.m3_objetivo, p.m3_despachado], ["editar", "pendiente", 6, 4, 4, 4]) // antes: "nada" (quedaba en 6 con 2 de saldo)
})

test("plan, 'Usar NP con saldo' (decisión 16): NP 100 de un pedido cancelado, este tomó 30 y despachó 20 → 20 (nadie más la usa: baja también los 70 libres)", () => {
  const cancelado = { id: "u0", np_id: "np1", m3: 100, activo: true, created_at: "2026-10-01T09:00:00Z", despachado_fijo: null, pedido: { id: OTRO, status: "cancelled", dispatched_m3: 0 } }
  const e = entrada({ nps: [npA("np1", 100)], usosDelPedido: [uso("u1", "np1", 30)], despachos: desp([10, 10]), remitidoPorNp: { np1: 20 }, usosSaldo: [cancelado] })
  assert.deepEqual([uno(e).tipo, uno(e).m3_objetivo, uno(e).m3_despachado], ["editar", 20, 20])
  // el pedido cancelado había despachado 15 contra la NP: eso queda
  const conDesp = { ...cancelado, pedido: { ...cancelado.pedido, dispatched_m3: 15 } }
  assert.equal(uno({ ...e, usosSaldo: [conDesp] }).m3_objetivo, 35)
  // un uso del mismo pedido que se desvinculó (foto de 5) y volvió a tomarla: su foto también queda
  const ida = uso("u0b", "np1", 10, { activo: false, despachado_fijo: 5, created_at: "2026-10-31T10:00:00Z" })
  assert.equal(uno({ ...e, usosDelPedido: [ida, uso("u1", "np1", 30)], despachos: desp([10, 10, 5]) }).m3_objetivo, 25)
})

test("plan, NP con una decisión de 'NP con saldo' (devolver o cerrada): no se toca → revisar", () => {
  for (const [decision, texto] of [["devolver", "tiene el saldo para devolver"], ["cerrada", "ya está cerrada"]]) {
    const p = uno(entrada({ nps: [npA("np1", 60, { saldo_decision: decision })] }))
    assert.deepEqual([p.tipo, p.estado], [null, "revisar"])
    assert.equal(p.mensaje, `La NP2 0001-00002090 ${texto} en «NP con saldo». No se tocó: revisala.`)
  }
  assert.equal(uno(entrada({ nps: [npA("np1", 60, { saldo_decision: null })] })).estado, "pendiente")
  // la cerró el ajuste de OTRO pedido de la misma NP ("Sistema", sin libre; ya bajó el sobrante de este): no frena → nada
  const q = { id: "u7", np_id: "np1", m3: 20, activo: true, created_at: "2026-11-01T09:00:00Z", despachado_fijo: null, pedido: { id: OTRO, status: "completed", dispatched_m3: 20 } }
  const p = uno(entrada({ nps: [npA("np1", 50, { saldo_decision: "cerrada", saldo_decision_por: "Sistema" })], usosDelPedido: [uso("u1", "np1", 40)], despachos: desp([10, 10, 10]), remitidoPorNp: { np1: 30 }, usosSaldo: [q] }))
  assert.deepEqual([p.estado, p.m3_objetivo], ["nada", 50])
  assert.equal(A.saldoDecidido({ saldo_decision: "cerrada", saldo_decision_por: "Juan Oreguy" }), "cerrada")
  assert.equal(A.saldoDecidido({ saldo_decision: "devolver", saldo_decision_por: "Sistema" }), "devolver")
})

test("plan, dos NP (50 + adicional 10) con 40 despachados: NP 1 → 40; la adicional en 0 → revisar para una persona (15.5)", () => {
  const p = A.planificarAjuste(entrada({
    usosDelPedido: [uso("u1", "np1", 50), uso("u2", "np2", 10, { dia: 2 })],
    nps: [npA("np1", 50), npA("np2", 10, { n: 2, numero: "NP2 0001-00002091", zomatik_codigo: 157768 })],
    remitidoPorNp: { np1: 40 },
  }))
  assert.deepEqual(p.map((x) => [x.np_id, x.estado, x.m3_objetivo]), [["np1", "pendiente", 40], ["np2", "revisar", 0]])
  assert.equal(p[1].mensaje, "La NP NP2 0001-00002091 quedó sin uso (0 m³): eliminala o dejala pendiente en Zomatik")
  assert.equal(p[1].tipo, null) // el robot no la vacía ni la borra
})

test("plan, exceso por la tolerancia: NP 40, se despacharon 40,4 (el último no entró en el remito) → agrandar a 40,4", () => {
  const p = uno(entrada({ nps: [npA("np1", 40)], usosDelPedido: [uso("u1", "np1", 40)], despachos: desp([8, 8, 8, 8, 8.4]), remitidoPorNp: { np1: 32 }, sinRemitir: 8.4 }))
  assert.deepEqual([p.tipo, p.m3_objetivo, p.m3_despachado], ["editar", 40.4, 40.4])
})

test("plan, completo justo (60 de 60) → 'nada': no se abre Zomatik", () => {
  const p = uno(entrada({ despachos: desp([12, 12, 12, 12, 12]), remitidoPorNp: { np1: 60 } }))
  assert.deepEqual([p.tipo, p.estado], ["nada", "nada"])
})

test("plan, con factura: el plan es el mismo (editar 60 → 40); la factura la descubre el robot al abrirla", () => {
  assert.equal(uno(entrada()).m3_objetivo, 40)
})

test("plan: remitos ≠ lo despachado, despachos de antes del remito automático, pedido no completo, NP fuera de Zomatik", () => {
  let p = uno(entrada({ remitidoPorNp: { np1: 32 } }))
  assert.equal(p.estado, "revisar")
  assert.match(p.mensaje, /Lo remitido contra la NP2 0001-00002090 \(32 m³\) no coincide con lo despachado \(40 m³\)/)
  p = uno(entrada({ remitirDesde: "2026-11-06T12:00:00Z" }))
  assert.equal(p.estado, "revisar")
  assert.match(p.mensaje, /se remitieron a mano/)
  assert.deepEqual(A.planificarAjuste(entrada({ status: "active" })), []) // reabierto: no hay ajuste (el robot lo anula)
  assert.deepEqual(A.planificarAjuste(entrada({ nps: [npA("np1", 60, { estado: "pendiente", zomatik_codigo: null })] })), [])
})

test("plan, despacho partido (A.A. 16/11): NP2 2123 por 35 + adicional 2124 por 3, despachados 6+8+8+8+8 → remitos 35 y 3, 'nada' en las dos", () => {
  const e = entrada({
    despachos: desp([6, 8, 8, 8, 8]),
    usosDelPedido: [uso("u1", "np1", 35), uso("u2", "np2", 3, { dia: 2 })],
    nps: [npA("np1", 35, { numero: "NP2 0001-00002123" }), npA("np2", 3, { n: 2, numero: "NP2 0001-00002124", zomatik_codigo: 157768 })],
    remitidoPorNp: { np1: 35, np2: 3 }, sinRemitir: 0,
  })
  const p = A.planificarAjuste(e)
  assert.deepEqual(p.map((x) => [x.np_id, x.m3_despachado, x.m3_objetivo, x.tipo, x.estado, x.mensaje]), [["np1", 35, 35, "nada", "nada", null], ["np2", 3, 3, "nada", "nada", null]])
  // Lo despachado se reparte entre los usos igual que los remitos: 35 a la 2123 (llena) y el resto a la 2124
  assert.deepEqual([...N.despachadoPorUso(e.usosDelPedido, 38)], [["u1", 35], ["u2", 3]])
  // Cómo quedó trabado antes del cambio: el 3330 (8) en ningún remito → "no coincide" en las dos
  const antes = A.planificarAjuste({ ...e, remitidoPorNp: { np1: 30 }, sinRemitir: 8 })
  assert.deepEqual(antes.map((x) => x.estado), ["revisar", "revisar"])
})

test("marca del ajuste: ASCII, con el número de la NP (con 'Usar NP con saldo' dos NP pueden tener el mismo n)", () => {
  assert.equal(A.marcaAjuste(PED, { numero: "NP2 0001-00002090", n: 1 }), "Sistema Rebucret - pedido 1a2b3c4d - ajuste NP2 0001-00002090")
  assert.equal(A.marcaAjuste(PED, { numero: null, n: 2 }), "Sistema Rebucret - pedido 1a2b3c4d - ajuste NP 2")
  assert.match(A.marcaAjuste(PED, { numero: "NP 0001-1·2" }), /^[\x20-\x7e]+$/)
})

test("textos de Finalizar (solo con la llave)", () => {
  assert.equal(A.textoFinalizar([{ numero: "NP2 0001-00002090", m3: 60, m3_uso: 60 }], 40), "Al remitir, la NP2 0001-00002090 baja de 60 a 40 m³. Si tiene factura, el resto queda de saldo.")
  assert.equal(A.textoFinalizar([{ numero: "NP 0001-00001176", m3: 40, m3_uso: 40 }], 40.4), "Al remitir, la NP 0001-00001176 sube de 40 a 40,4 m³.")
  assert.equal(A.textoFinalizar([], 40), "Al remitir, la NP se ajusta a lo despachado.")
  assert.equal(A.textoFinalizar([{ numero: "A", m3: 1, m3_uso: 1 }, { numero: "B", m3: 1, m3_uso: 1 }], 2), "Al remitir, la NP se ajusta a lo despachado.")
  // decisión 16: baja también el saldo libre (el libre de la pantalla, con el pedido todavía activo)
  assert.equal(A.textoFinalizar([{ numero: "NP2 0001-00002114", m3: 6, m3_uso: 4, libre: 2 }], 4), "Al remitir, la NP2 0001-00002114 baja de 6 a 4 m³. Si tiene factura, el resto queda de saldo.")
  assert.equal(A.textoFinalizar([{ numero: "NP2 0001-00002090", m3: 100, m3_uso: 30, libre: 70 }], 20), "Al remitir, la NP2 0001-00002090 baja de 100 a 20 m³. Si tiene factura, el resto queda de saldo.")
  assert.equal(A.textoFinalizar([{ numero: "NP2 0001-00002090", m3: 70, m3_uso: 40, libre: 10 }], 30), "Al remitir, la NP2 0001-00002090 baja de 70 a 50 m³. Si tiene factura, el resto queda de saldo.") // otro pedido reserva 20
  assert.equal(A.textoFinalizar([{ numero: "NP2 0001-00002090", m3: 50, m3_uso: 40, libre: 9.6 }], 40.4), "Al remitir, la NP2 0001-00002090 baja de 50 a 40,4 m³. Si tiene factura, el resto queda de saldo.")
  assert.equal(A.textoFinalizar([{ numero: "NP 0001-00001176", m3: 40, m3_uso: 40, libre: 0 }], 40.4), "Al remitir, la NP 0001-00001176 sube de 40 a 40,4 m³.") // el libre de la pantalla nunca es negativo
  assert.equal(A.textoFinalizar([{ numero: "NP2 0001-00002090", m3: 60, m3_uso: 60, libre: 0, saldo_decision: "devolver" }], 40), "Al remitir, la NP se ajusta a lo despachado.")
})

// ===========================================================================
// 2. ¿Tiene factura? (15.1) — con fixtures SUPUESTO
// ===========================================================================

const detalle = (cant, f = "detalle-np.html") => fxA(f).replace("{{CANT}}", cant).replace("{{TOTAL}}", "x")

test("factura (REAL 06/11): con Grabar en el DETALLE y sin factura en los comprobantes → sin; sin Grabar o con factura → con", () => {
  const r = (html) => N.renglonesDetalle(html)[0]
  const conG = detalle("60.000")
  const sinG = detalle("60.000", "detalle-np-facturada.html")
  const nada = A.comprobantesDeNp(fxA("comprobantes-sin-nada.html"))
  const conF = A.comprobantesDeNp(fxA("comprobantes-con-factura.html"))
  assert.equal(A.facturaDeNp({ detalleHtml: conG, renglon: r(conG), filaEstado: "PEN", comprobantes: nada }).estado, "sin")
  assert.equal(A.facturaDeNp({ detalleHtml: conG, renglon: r(conG), comprobantes: null }).estado, "sin") // B ilegible: decide C
  assert.deepEqual(A.facturaDeNp({ detalleHtml: sinG, renglon: r(sinG), comprobantes: nada }), { estado: "con", motivo: "la NP no tiene el botón Grabar", numero: null })
  assert.deepEqual(A.facturaDeNp({ detalleHtml: sinG, renglon: r(sinG), comprobantes: conF }), { estado: "con", motivo: "la NP tiene la factura F2 0001-00002455", numero: "F2 0001-00002455" })
  assert.equal(A.facturaDeNp({ detalleHtml: conG, renglon: r(conG), comprobantes: conF }).estado, "contradice") // B dice factura y hay Grabar
  assert.equal(A.facturaDeNp({ detalleHtml: conG, renglon: r(conG), filaEstado: "FAC" }).estado, "con") // señal A (SUPUESTO)
  assert.equal(A.facturaDeNp({ detalleHtml: null, renglon: r(conG) }).estado, "no_se_sabe") // sin detalle no se decide
  assert.equal(A.facturaDeNp({ detalleHtml: conG, renglon: { ...r(conG), sufijo: "999" } }).estado, "no_se_sabe")
  // la cantidad NO queda de solo lectura en la facturada: lo que cuenta es el Grabar
  assert.doesNotMatch(sinG, /readonly/)
  assert.equal(N.renglonesDetalle(sinG).length, 1)
})

test("factura: la página estática de la NP nunca cuenta (el botgrabar que nombra un script no es el botón)", () => {
  const pag = fxN("np-abierta.html") + `<script>function validar(){ document.getElementById("botgrabar").disabled = true }</script>`
  assert.equal(A.tieneBotonGrabar(pag), false)
  assert.equal(A.tieneBotonGrabar(detalle("60.000")), true)
  assert.equal(A.tieneBotonGrabar(detalle("60.000", "detalle-np-facturada.html")), false)
})

test("comprobantes de la NP (señal B, REAL): remitos y facturas con su número; otra cosa → null", () => {
  assert.deepEqual(A.comprobantesDeNp(fxA("comprobantes-con-factura.html")), { remitos: [{ codigo: 218176, numero: "RM2 0099-00002758" }], facturas: [{ codigo: 152696, numero: "F2 0001-00002455" }] })
  assert.deepEqual(A.comprobantesDeNp(fxA("comprobantes-sin-nada.html")), { remitos: [], facturas: [] })
  assert.equal(A.comprobantesDeNp("<html><body>Error</body></html>"), null)
  assert.equal(A.comprobantesDeNp(""), null)
  assert.equal(A.rechazoPorFactura("La nota de pedido tiene comprobantes asociados (factura)"), true)
  assert.equal(A.rechazoPorFactura("* La cantidad no puede ser menor a la cantidad remitida"), false)
})

// ===========================================================================
// 3. El robot (navegador simulado; la NP 157704 = NP 0001-00001176)
// ===========================================================================

const COD = 157704
function navFalso(rutas, { alLlamar, codigo = COD } = {}) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) { nav.llamadas.push({ m: "SUC", ruta: id }); nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta, null) },
    async post(ruta, cuerpo, tipo) { return responder("POST", ruta, cuerpo ? latin1(cuerpo) : "", tipo) },
  }
  async function responder(m, ruta, cuerpo, tipo) {
    const ll = { m, ruta, suc: nav.suc, cuerpo, tipo }
    nav.llamadas.push(ll)
    alLlamar?.(ll, nav)
    // Solo el grupo del ajuste (atado a ESTA NP) o la lectura de siempre
    assert.ok(W.rutaEscrituraAjuste(ruta, m, codigo) || W.rutaPermitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, cuerpo, suc: nav.suc, nav })
  }
  return nav
}
const filaListado = (codigo, numero, total, estado = "PEN") => `<tr height="20"><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">2026-11-06</a></td><td></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">${numero}</a></td><td></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">SANTA RITA</a></td><td></td><td class="itemlistado" align="right"><a href="modificar_pedidos.php?codigo=${codigo}">${total}</a></td><td class="itemlistado"><b>${estado}</b></td></tr>`
const pesos = (n) => `$ ${Math.round(n).toLocaleString("de-DE")}`
const PRECIO = 100000

/** Zomatik simulado para ajustar la NP 157704. `graba`: qué hace el Grabar con la cantidad pedida (por defecto, la pone). */
function zomatikAjuste({ cant = 60, marca = MARCA_NP, detalleFx = "detalle-np.html", graba, estadoFila = "PEN", detalleRaro = false, dosRenglones = false, comprobantes = "comprobantes-sin-nada.html" } = {}) {
  const estado = { cant, grabados: [], cargas: 0 }
  const pagina = () => resp(fxN("np-abierta.html").replaceAll("{{CODIGO}}", String(COD)).replace("{{OBS}}", marca).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, pagina],
      ["GET", /^manage_pedidos\.php\?/, () => {
        estado.cargas++
        if (detalleRaro) return resp("<html><body>Error</body></html>")
        let h = detalle(N.cantidadTexto(estado.cant) + (String(estado.cant).includes(".") ? "" : ".000"), detalleFx)
        if (dosRenglones) h = h.replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + x.replaceAll("5349424", "5349425"))
        return resp(h)
      }],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, ({ cuerpo }) => {
        const pedida = Number(cuerpo.match(/name="cantidad5349424"\r\n\r\n([^\r]*)\r\n/)?.[1])
        estado.grabados.push({ cuerpo, pedida })
        if (graba) return graba(pedida, estado)
        estado.cant = pedida
        return resp("", 302, "listado_pedidos.php")
      }],
      ["GET", /^listado_pedidos\.php$/, () => resp(fxN("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, `<table>${filaListado(COD, "NP 0001-00001176", pesos(estado.cant * PRECIO), estadoFila)}</table>`)],
      // Señal B (REAL): lo que abre "COMPROBANTES / OPERACIONES"
      ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704(&rnd=\d+)?$/, () => (comprobantes ? resp(fxA(comprobantes)) : resp("<html><body>Error</body></html>", 500))],
    ],
  }
}
const datosAj = (extra = {}) => ({ codigo: COD, numero: "NP 0001-00001176", marca: MARCA_NP, articuloCodigo: 10090020, articuloNombre: "H21-620-10 C (CAN)", m3Np: 60, objetivo: 40, cortado: false, ...extra })
const grabar = (nav) => nav.llamadas.filter((l) => l.m === "POST" && /^grabar_/.test(l.ruta))

test("robot: editar 60 → 40 (Santa Rita): marca, un renglón, sin factura, Grabar sobre ESTA NP con la cantidad y fparam, y verifica", async () => {
  const z = zomatikAjuste()
  const pasos = []
  const nav = navFalso(z.rutas)
  const r = await R.ajustarCantidadNp(nav, datosAj(), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.deepEqual([r.leido, r.totalAntes, r.totalDespues], [60, 6_000_000, 4_000_000])
  assert.deepEqual(pasos, ["leer_np", "leer_factura", "decidir", "editar_detalle", "grabar_np", "verificar_np"])
  const g = grabar(nav)
  assert.equal(g.length, 1)
  assert.equal(g[0].ruta, "grabar_pedidos.php?codigo=157704")
  assert.match(g[0].cuerpo, /name="cantidad5349424"\r\n\r\n40\r\n/)
  assert.match(g[0].cuerpo, /name="fparam"\r\n\r\n5349424,176500\.000,40,\|\|\|\r\n/)
  assert.doesNotMatch(g[0].cuerpo, /fborrar/)
  // la sucursal REBUCRET justo antes de grabar, y el detalle se cargó como la página (pedidos=N)
  assert.deepEqual([nav.llamadas[nav.llamadas.indexOf(g[0]) - 1].m, nav.llamadas[nav.llamadas.indexOf(g[0]) - 1].ruta], ["SUC", "18"])
  assert.ok(nav.llamadas.some((l) => /^manage_pedidos\.php\?pedidos=157704&/.test(l.ruta)))
})

test("robot: agrandar 40 → 40,4 (exceso por la tolerancia)", async () => {
  const z = zomatikAjuste({ cant: 40 })
  const r = await R.ajustarCantidadNp(navFalso(z.rutas), datosAj({ m3Np: 40, objetivo: 40.4 }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(z.estado.cant, 40.4)
})

test("robot: Zomatik dice que no (menos que lo remitido, SUPUESTO 7.4.3) → error con su texto; si habla de factura → con_factura", async () => {
  let z = zomatikAjuste({ graba: () => resp(fxA("grabar-rechazo-remitido.html")) })
  let r = await R.ajustarCantidadNp(navFalso(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "error")
  assert.equal(r.mensaje, "Zomatik no dejó cambiar la NP: * La cantidad no puede ser menor a la cantidad remitida.")
  z = zomatikAjuste({ graba: () => resp(fxA("grabar-rechazo-factura.html")) })
  r = await R.ajustarCantidadNp(navFalso(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "con_factura")
  assert.match(r.facturaTexto, /comprobantes asociados/)
})

test("robot: NP con factura (sin Grabar en el detalle, con la F2 en sus comprobantes, o FAC) → con_factura sin grabar nada", async () => {
  for (const z of [zomatikAjuste({ detalleFx: "detalle-np-facturada.html" }), zomatikAjuste({ detalleFx: "detalle-np-facturada.html", comprobantes: "comprobantes-con-factura.html" }), zomatikAjuste({ estadoFila: "FAC" })]) {
    const nav = navFalso(z.rutas)
    const r = await R.ajustarCantidadNp(nav, datosAj(), opts())
    assert.equal(r.estado, "con_factura")
    assert.equal(grabar(nav).length, 0)
    assert.ok(nav.llamadas.some((l) => /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704&rnd=7$/.test(l.ruta)))
  }
  const r = await R.ajustarCantidadNp(navFalso(zomatikAjuste({ detalleFx: "detalle-np-facturada.html", comprobantes: "comprobantes-con-factura.html" }).rutas), datosAj(), opts())
  assert.equal(r.facturaNumero, "F2 0001-00002455")
})

test("robot: los comprobantes listan una factura pero el detalle tiene el Grabar → revisar sin grabar; comprobantes ilegibles → decide el detalle", async () => {
  let z = zomatikAjuste({ comprobantes: "comprobantes-con-factura.html" })
  let nav = navFalso(z.rutas)
  let r = await R.ajustarCantidadNp(nav, datosAj(), opts())
  assert.equal(r.estado, "revisar")
  assert.equal(r.mensaje, "Zomatik lista la factura F2 0001-00002455 pero la NP se puede editar. No se tocó: revisala.")
  assert.equal(grabar(nav).length, 0)
  z = zomatikAjuste({ comprobantes: null }) // HTTP 500: queda solo la señal C (con Grabar → sin factura)
  nav = navFalso(z.rutas)
  r = await R.ajustarCantidadNp(nav, datosAj(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(grabar(nav).length, 1)
})

test("robot: corte en grabar_np → se relee: ya en el objetivo → ok sin grabar; en la de antes → edita; otra → revisar", async () => {
  let z = zomatikAjuste({ cant: 40 })
  let nav = navFalso(z.rutas)
  let r = await R.ajustarCantidadNp(nav, datosAj({ cortado: true }), opts())
  assert.equal(r.estado, "ok")
  assert.equal(r.yaEstaba, true)
  assert.equal(grabar(nav).length, 0)
  z = zomatikAjuste({ cant: 60 })
  nav = navFalso(z.rutas)
  r = await R.ajustarCantidadNp(nav, datosAj({ cortado: true }), opts())
  assert.equal(r.estado, "ok")
  assert.equal(grabar(nav).length, 1)
  z = zomatikAjuste({ cant: 55 })
  nav = navFalso(z.rutas)
  r = await R.ajustarCantidadNp(nav, datosAj({ cortado: true }), opts())
  assert.equal(r.estado, "revisar")
  assert.equal(grabar(nav).length, 0)
})

test("robot: la NP cambió en Zomatik (55 y el sistema esperaba 60) → revisar sin tocar", async () => {
  const z = zomatikAjuste({ cant: 55 })
  const nav = navFalso(z.rutas)
  const r = await R.ajustarCantidadNp(nav, datosAj(), opts())
  assert.equal(r.estado, "revisar")
  assert.equal(r.mensaje, "La NP cambió en Zomatik (tiene 55 m³ y el sistema esperaba 60). No se tocó: revisala.")
  assert.equal(grabar(nav).length, 0)
})

test("robot: sin la marca, con dos renglones o con el detalle ilegible → revisar sin grabar", async () => {
  for (const z of [zomatikAjuste({ marca: "Cargada a mano" }), zomatikAjuste({ dosRenglones: true }), zomatikAjuste({ detalleRaro: true })]) {
    const nav = navFalso(z.rutas)
    const r = await R.ajustarCantidadNp(nav, datosAj(), opts())
    assert.equal(r.estado, "revisar", r.mensaje)
    assert.equal(grabar(nav).length, 0)
  }
  const z = zomatikAjuste({ marca: "Cargada a mano" })
  const nav = navFalso(z.rutas)
  await R.ajustarCantidadNp(nav, datosAj(), opts())
  assert.equal(nav.llamadas.filter((l) => /^manage_/.test(l.ruta)).length, 0) // sin marca ni siquiera se carga el detalle
})

test("robot: se grabó pero la NP quedó en otra cantidad → revisar; corte de red al grabar → pendiente (se relee antes de reintentar)", async () => {
  let z = zomatikAjuste({ graba: (_p, e) => ((e.cant = 45), resp("", 302, "listado_pedidos.php")) })
  let r = await R.ajustarCantidadNp(navFalso(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /tiene 45 m³ \(se esperaban 40\)/)
  z = zomatikAjuste({ graba: () => { throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" }) } })
  r = await R.ajustarCantidadNp(navFalso(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "pendiente")
  assert.equal(r.grabado, true)
  assert.equal(r.paso, "grabar_np")
})

// ===========================================================================
// 4. Lista cerrada (8.1) y llave
// ===========================================================================

test("lista cerrada: el grupo del ajuste acepta lo de 8.1 atado a UNA NP y rechaza el resto", () => {
  const ok = [
    ["GET", "modificar_pedidos.php?codigo=157704"],
    ["GET", "manage_pedidos.php?pedidos=157704&fcomprobante=15&fcuit=1&pedidos_unico=0425037001792599999&fdeposito=116&fproyecto=0&fcliente=15893&facopio=&forigen=1&flista=10247&rnd=7"],
    ["POST", "grabar_pedidos.php?codigo=157704"],
    ["GET", "listado_pedidos.php"],
    ["POST", "listado_pedidos.php?enviado=1"],
    ["GET", "_comprobantes.php?ftarget=pedidos&ftargetid=157704"],
    ["GET", "_comprobantes.php?ftarget=pedidos&ftargetid=157704&rnd=7"],
  ]
  for (const [m, r] of ok) assert.equal(W.rutaEscrituraAjuste(r, m, COD), true, `${m} ${r}`)
  const no = [
    ["POST", "grabar_pedidos.php?codigo=0"],
    ["POST", "grabar_pedidos.php?codigo=157705"],
    ["GET", "modificar_pedidos.php?codigo=157705"],
    ["GET", "modificar_pedidos.php"],
    ["GET", "manage_pedidos.php?pedidos=157704&pedidos_unico=1&fborrar=5349424"],
    ["GET", "manage_pedidos.php?pedidos=157704&pedidos_unico=1&farticulo=1000015959"],
    ["GET", "manage_pedidos.php?pedidos=157704&pedidos_unico=1&faccion=2"],
    ["GET", "manage_pedidos.php?pedidos=157704&pedidos_unico=1&fautorizar=1"],
    ["GET", "manage_pedidos.php?pedidos=157705&pedidos_unico=1"],
    ["GET", "manage_pedidos.php?pedidos=157704&pedidos=157705&pedidos_unico=1"],
    ["GET", "manage_pedidos.php?pedidos=157704"],
    ["POST", "grabar_remitos.php?codigo=0"],
    ["POST", "grabar_pedidosdevolucion.php?codigo=0"],
    ["GET", "modificar_pedidosdevolucion.php?pedido=157704"],
    ["GET", "listado_pedidosdevolucion.php?pedido=157704"],
    ["POST", "_autorizarpedido.php?orden=fechaord%20desc,%20codigo%20desc&torden="],
    ["GET", "_getnumerofactura.php?fcomprobante=15"],
    ["GET", "_comprobantes.php?ftarget=pedidos&ftargetid=157705"],
    ["GET", "_comprobantes.php?ftarget=remitos&ftargetid=157704"],
    ["POST", "_comprobantes.php?ftarget=pedidos&ftargetid=157704"],
    ["POST", "grabar_ordenfabricacion.php?codigo=0"],
  ]
  for (const [m, r] of no) assert.equal(W.rutaEscrituraAjuste(r, m, COD), false, `${m} ${r}`)
  assert.equal(W.rutaEscrituraAjuste("grabar_pedidos.php?codigo=157704", "POST", 0), false)
  // ni la lectura ni la NP ni Z1 habilitan grabar la NP abierta sin el grupo
  assert.equal(W.rutaPermitida("grabar_pedidos.php?codigo=157704", "POST"), false)
  assert.equal(W.rutaEscrituraZ1("grabar_pedidos.php?codigo=157704", "POST"), false)
})

test("llave apagada: no se arma la llave ni se puede abrir el navegador del ajuste (rechaza antes de salir)", async () => {
  const base = { plant_id: "can", activo: true, remitir_activo: true, remitir_desde: null, deposito: 116 }
  assert.equal(AS.llaveAjuste(base), null)
  assert.equal(AS.llaveAjuste({ ...base, ajustar_activo: false }), null)
  assert.equal(AS.llaveAjuste({ ...base, remitir_activo: false, ajustar_activo: true }), null)
  assert.equal(AS.llaveAjuste({ ...base, activo: false, ajustar_activo: true }), null)
  assert.deepEqual(AS.llaveAjuste({ ...base, ajustar_activo: true }), { ajustar: true, plantId: "can" })
  const { navegadorAjuste } = await import("../zomatik/cliente.ts")
  await assert.rejects(navegadorAjuste(null, COD), /apagado/)
  await assert.rejects(navegadorAjuste({ ajustar: true, plantId: "can" }, 0), /falta el código/)
})

// ===========================================================================
// 5. El control del remito (4.4): el pendiente que trae "Continuar"
// ===========================================================================

const MARCA_RM = Z.marcaZ1(PED, HOY, 1)
function zomatikRemito() {
  const estado = { grabado: null }
  const rutas = [
    ["GET", /^modificar_remitos\.php\?pedido=157767$/, () => resp(fxZ("remito-alta.html"))],
    ["GET", /^traerdatossecundarios\.php\?fcliente=24661&rnd=\d+$/, () => resp(fxZ("remito-secundarios.txt"))],
    ["GET", /^manage_remitos\.php\?remitos=0&.*fpedido=157767/, () => resp(fxZ("remito-pendientes.html"))],
    ["GET", /^_validarnumeroremito\.php\?/, () => resp("")],
    ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157767&rnd=\d+$/, () => resp(fxA("comprobantes-sin-nada.html"))],
    ["POST", /^grabar_remitos\.php\?codigo=0$/, ({ cuerpo }) => ((estado.grabado = new URLSearchParams(cuerpo).get("numero")), resp("", 302, "listado_remitos.php"))],
    ["GET", /^listado_remitos\.php$/, () => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="18" selected>R</option></select></form><form action="listado_remitos.php?enviado=1" method="POST" name="formulario"><input type="hidden" name="exportar" value="0"><select name="bus_sucursal"><option value="18">REBUCRET</option></select></form>`)],
    ["POST", /^listado_remitos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, `<input type="hidden" id="paginar_archivo" value="remitos"><input type="hidden" id="sql" name="sql" value="select r.codigo from remitos r"><input type="hidden" id="query_string" value="">`)],
    ["POST", /^paginar_remitos\.php\?rnd=\d+$/, () => resp(`<table><tr><td>Numero</td></tr>${estado.grabado ? `<tr><td><a href="modificar_remitos.php?codigo=5550">RM ${estado.grabado}</a></td></tr>` : ""}</table><input type="hidden" id="registros_total" value="${estado.grabado ? 1 : 0}">`)],
    ["GET", /^modificar_remitos\.php\?codigo=5550$/, () => resp(`<form action="grabar_remitos.php?codigo=5550" name="frm_remitos"><textarea name="observaciones">${MARCA_RM}</textarea></form>`)],
  ]
  const nav = { suc: "18", llamadas: [], async sucursal(id) { nav.suc = id; return true }, async get(ruta) { return r("GET", ruta, null) }, async post(ruta, c) { return r("POST", ruta, c ? latin1(c) : "") } }
  async function r(m, ruta, cuerpo) {
    nav.llamadas.push({ m, ruta })
    assert.ok(W.rutaEscrituraZ1(ruta, m) || W.rutaPermitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const x = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!x) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return x[2]({ ruta, cuerpo, suc: nav.suc })
  }
  return { nav, estado }
}
const datosRm = (extra = {}) => ({
  marca: MARCA_RM, npCodigo: 157767, comprobante: "7", deposito: 116, fecha: HOY, m3: 8, articuloCodigo: 10090020, articuloNombre: "H21-620-10 C (CAN)",
  patente: null, observaciones: MARCA_RM, observacionesimp: "934", numero: "0001-00002260",
  entrega: Z.entregaRemito({ nombre: "LA TERCERA", direccion: null, localidad: "CANNING" }), buscarAntes: false, ...extra,
})

test("remito: con el pendiente esperado (10) sale; si Zomatik trae otro → 'revisar' SIN grabar; sin control (null) como hoy", async () => {
  let z = zomatikRemito()
  let r = await ZR.generarRemito(z.nav, datosRm({ pendienteEsperado: 10 }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  z = zomatikRemito()
  r = await ZR.generarRemito(z.nav, datosRm({ pendienteEsperado: 0 }), opts())
  assert.equal(r.estado, "revisar")
  assert.equal(r.paso, "continuar_remito") // antes de grabar: "Remitir en Zomatik" lo reintenta
  assert.match(r.mensaje, /^La NP no quedó ajustada: Zomatik dice 10 m³ pendientes y el sistema esperaba 0\./)
  assert.equal(z.estado.grabado, null)
  assert.equal(z.nav.llamadas.filter((l) => /^grabar_/.test(l.ruta)).length, 0)
  z = zomatikRemito()
  r = await ZR.generarRemito(z.nav, datosRm({ pendienteEsperado: null }), opts())
  assert.equal(r.estado, "ok")
})

// ===========================================================================
// 6. El servidor (base simulada)
// ===========================================================================

const CAN = "can"
const r3 = (n) => Math.round(n * 1000) / 1000
function baseFalsa(tablas, { sinMigracionAjuste = false, sinMigracionEdicion = false, fallar } = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  // Como el default de la migración 202611181400: las filas cargadas antes son del ajuste al finalizar
  if (!sinMigracionEdicion) for (const a of db.zomatik_np_ajustes || []) a.origen ??= "finalizar"
  function consulta(tabla) {
    const st = { op: "select", filtros: [], lim: null, cambios: null, orden: null, cols: "", colsFiltro: [] }
    const pasa = (row) => st.filtros.every((f) => f(row))
    const filas = () => (db[tabla] ||= []).filter(pasa)
    const correr = () => {
      if (sinMigracionAjuste && (tabla === "zomatik_np_ajustes" || /ajustar_activo/.test(st.cols))) return { data: null, error: { code: "42703", message: `column "ajustar_activo" does not exist` } }
      // Sin la migración de la edición: no existen origen, m3_uso_objetivo ni editar_activo (42703)
      if (sinMigracionEdicion && (/\b(origen|m3_uso_objetivo|editar_activo)\b/.test(st.cols) || st.colsFiltro.includes("origen"))) return { data: null, error: { code: "42703", message: `column "origen" does not exist` } }
      // Una falla pasajera de la base (no es de columna)
      if (fallar?.(tabla, st, db)) return { data: null, error: { code: "08006", message: "connection failure" } }
      if (st.op === "select") {
        const r = filas().map((x) => ({ ...x }))
        if (st.orden) {
          const [c, asc] = st.orden
          r.sort((a, b) => (String(a[c] ?? "") < String(b[c] ?? "") ? -1 : String(a[c] ?? "") > String(b[c] ?? "") ? 1 : 0) * (asc ? 1 : -1))
        }
        return { data: r.slice(0, st.lim ?? undefined), error: null }
      }
      if (st.op === "update") {
        const fs = filas()
        for (const x of fs) Object.assign(x, st.cambios)
        return { data: fs.map((x) => ({ ...x })), error: null }
      }
      if (st.op === "delete") {
        const fs = filas()
        db[tabla] = db[tabla].filter((x) => !fs.includes(x))
        return { data: fs, error: null }
      }
      if (st.op === "insert") {
        const nuevas = [].concat(st.cambios)
        for (const v of nuevas) {
          const t = (db[tabla] ||= [])
          if (tabla === "integraciones" && t.some((r) => r.clave === v.clave)) return { data: null, error: { code: "23505", message: "duplicate" } }
          // Los índices únicos de la migración 202611181400: uno por pedido y NP del ajuste al finalizar, y una sola
          // edición abierta por NP
          const origen = v.origen ?? "finalizar"
          const abierta = (r) => ["pendiente", "generando", "revisar", "error"].includes(r.estado)
          if (tabla === "zomatik_np_ajustes" && t.some((r) => r.marca === v.marca || (origen === "finalizar" ? (r.origen ?? "finalizar") === "finalizar" && r.np_id === v.np_id && r.scheduled_dispatch_id === v.scheduled_dispatch_id : r.origen === "pedido" && r.np_id === v.np_id && abierta(r) && abierta(v)))) return { data: null, error: { code: "23505", message: "duplicate" } }
          const base = tabla === "zomatik_np_ajustes" ? { id: `aj-${t.length + 1}`, intentos: 0, aplicado_at: null, aviso_juan_at: null, con_factura: null, factura_texto: null, resuelto_por: null, resuelto_motivo: null, ...(sinMigracionEdicion ? {} : { origen: "finalizar", m3_uso_objetivo: null }) } : {}
          t.push({ ...base, created_at: new Date(Date.now() + t.length).toISOString(), ...v })
        }
        return { data: null, error: null }
      }
    }
    const q = {
      select(c) { if (st.op === "select") st.cols = String(c || ""); return q },
      update(c) { st.op = "update"; st.cambios = c; return q },
      delete() { st.op = "delete"; return q },
      insert(c) { st.op = "insert"; st.cambios = c; return q },
      upsert(c) { st.op = "insert"; st.cambios = c; return q },
      eq(c, v) { const [a, b] = c.split("->>"); st.colsFiltro.push(a); st.filtros.push((r) => (b ? r[a]?.[b] : r[c]) === v); return q },
      neq(c, v) { st.filtros.push((r) => r[c] !== v); return q },
      in(c, vs) { st.filtros.push((r) => vs.includes(r[c])); return q },
      is(c, v) { st.filtros.push((r) => (r[c] ?? null) === v); return q },
      gte(c, v) { st.filtros.push((r) => String(r[c]) >= v); return q },
      lt(c, v) { st.filtros.push((r) => String(r[c]) < v); return q },
      lte(c, v) { st.filtros.push((r) => r[c] != null && String(r[c]) <= v); return q },
      not(c, op, v) { st.filtros.push((r) => (r[c] ?? null) !== v); return q },
      // Lo único que arma np-servidor con `or`: "paso.is.null,paso.not.in.(a,b)"
      or(e) { const no = String(e).match(/^paso\.is\.null,paso\.not\.in\.\(([^)]*)\)$/); if (!no) throw new Error(`or no simulado: ${e}`); st.filtros.push((r) => (r.paso ?? null) === null || !no[1].split(",").includes(r.paso)); return q },
      order(c, o) { st.orden = [c, o?.ascending !== false]; return q },
      limit(n) { st.lim = n; return q },
      async maybeSingle() { const r = correr(); return { data: r.data?.[0] ?? null, error: r.error } },
      then(ok, mal) { return Promise.resolve(correr()).then(ok, mal) },
    }
    return q
  }
  const tomar = (tabla, clave) => (a) => {
    const r = db[tabla].find((x) => x.id === a.p_id)
    const colgada = r?.estado === "generando" && Date.now() - Date.parse(r.en_curso_desde) > 3 * 60_000
    if (!r || !(a.p_desde.includes(r.estado) || colgada)) return []
    const antes = { [clave]: r.id, estado_anterior: r.estado, paso_anterior: r.paso }
    Object.assign(r, { estado: "generando", en_curso_desde: new Date().toISOString(), intentos: (r.intentos || 0) + 1 })
    return [antes]
  }
  const rpcs = {
    zomatik_robot_tomar: () => true,
    zomatik_robot_soltar: () => null,
    // Como las funciones SQL de la NP (30/11: el pedido que usa una NP ajena y la pasa)
    remito_tipo_para: () => ({ tipo: "X" }),
    zomatik_np_crear_con_uso: ({ p: x }) => {
      if (db.zomatik_np.some((n) => n.marca === x.marca)) return null
      const id = `np-${db.zomatik_np.length + 1}`
      db.zomatik_np.push({ id, paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, saldo_decision: null, intentos: 0, created_at: ahora(), ...x })
      db.zomatik_np_uso.push({ id: `u-${id}`, np_id: id, scheduled_dispatch_id: x.scheduled_dispatch_id, m3: x.m3, activo: true, created_at: ahora(), despachado_fijo: null })
      return id
    },
    zomatik_remito_tomar: tomar("zomatik_remitos", "remito_id"),
    zomatik_ajuste_tomar: tomar("zomatik_np_ajustes", "ajuste_id"),
    // Como la función SQL (migración 202611161200): todos o ninguno
    zomatik_remitos_crear_juntos: ({ p }) => {
      const antes = { r: [...db.zomatik_remitos], l: [...db.zomatik_remito_despachos] }
      const ids = []
      for (const x of p.remitos) {
        const id = rpcs.zomatik_remito_crear({ p: x })
        if (!id) {
          db.zomatik_remitos = antes.r
          db.zomatik_remito_despachos = antes.l
          return null
        }
        ids.push(id)
      }
      return ids
    },
    zomatik_remito_crear: ({ p: x }) => {
      // Un despacho que ya está en otro remito solo entra si no pasa sus m³ (la otra parte de un despacho partido)
      const pasa = (d) => {
        const ya = db.zomatik_remito_despachos.filter((l) => l.dispatch_id === d.id)
        if (!ya.length) return false
        const q = (db.dispatches || []).find((z) => z.id === d.id)
        return !q || ya.reduce((s, l) => s + Number(l.m3), 0) + Number(d.m3) > Number(q.quantity_m3) + 0.001
      }
      if (db.zomatik_remitos.some((r) => r.marca === x.marca) || x.despachos.some(pasa)) return null
      const id = `rem-${db.zomatik_remitos.length + 1}`
      db.zomatik_remitos.push({
        id, ...x, despachos: undefined, estado: "pendiente", of_estado: "pendiente", of_numero: null, of_codigo: null, of_foto: null, of_foto_dia: null, sin_stock: 0, cambio_avisado: null,
        remito_estado: "pendiente", remito_numero: null, remito_codigo: null, paso: null, mensaje: null, intentos: 0, proximo_intento: new Date(Date.now() - 1000).toISOString(), en_curso_desde: null,
        created_at: new Date(Date.now() + db.zomatik_remitos.length).toISOString(),
      })
      for (const d of x.despachos) db.zomatik_remito_despachos.push({ remito_id: id, dispatch_id: d.id, m3: d.m3 })
      return id
    },
    // Como la función SQL: con la NP bloqueada, la NP en el objetivo, el uso en lo despachado y, sin libre, "cerrada"
    zomatik_ajuste_aplicar: ({ p_id, p_resuelto_por = null, p_motivo = null }) => {
      const a = db.zomatik_np_ajustes.find((x) => x.id === p_id)
      if (!a) return { error: "El ajuste no existe." }
      if ((a.origen ?? "finalizar") !== "finalizar") return { error: "No es un ajuste al finalizar." }
      if (a.aplicado_at) { if (a.estado === "generando") Object.assign(a, { estado: "ok", paso: "ok" }); return { ok: true, ya: true } }
      if (!p_resuelto_por && a.estado !== "generando") return { error: "El ajuste cambió mientras se trabajaba." }
      if (p_resuelto_por && (!["revisar", "error"].includes(a.estado) || a.paso !== "devol_a_mano")) return { error: "El ajuste no está esperando la devolución." }
      if (db.falla_aplicar) return { error: "falló la base" }
      const np = db.zomatik_np.find((x) => x.id === a.np_id)
      np.m3_original ??= np.m3
      np.m3 = a.m3_objetivo
      for (const u of db.zomatik_np_uso.filter((u) => u.np_id === a.np_id && u.scheduled_dispatch_id === a.scheduled_dispatch_id && u.activo)) u.m3 = a.m3_despachado
      const usos = db.zomatik_np_uso.map((u) => ({ ...u, pedido: db.scheduled_dispatches.find((p) => p.id === u.scheduled_dispatch_id) || null }))
      const s = N.saldoNp({ id: np.id, m3: np.m3 }, usos)
      if (s.libre <= 0.001 && !s.conPedidoActivo) Object.assign(np, { saldo_decision: "cerrada", saldo_mensaje: "Ajustada a lo despachado" })
      const antes = a.m3_np ?? np.m3_original
      if (p_resuelto_por) Object.assign(a, { estado: "a_mano", paso: "a_mano", aplicado_at: new Date().toISOString(), m3_devuelto: r3(antes - a.m3_objetivo), resuelto_por: p_resuelto_por, resuelto_motivo: p_motivo })
      else Object.assign(a, { estado: "ok", paso: "ok", aplicado_at: new Date().toISOString(), ok_at: new Date().toISOString(), en_curso_desde: null, proximo_intento: null, mensaje: null })
      return { ok: true, libre: s.libre }
    },
  }
  const sb = {
    from: (t) => consulta(t),
    async rpc(nombre, a) {
      if (!rpcs[nombre]) throw new Error(`rpc no simulada: ${nombre}`)
      return { data: rpcs[nombre](a), error: null }
    },
  }
  return { sb, db }
}

const ahora = () => new Date().toISOString()
const despacho = (id, m3, extra = {}) => ({ id, scheduled_dispatch_id: PED, quantity_m3: m3, remito: id, remito_tipo: "X", formula_id: "f1", plant_id: CAN, created_at: new Date(Date.now() - 3600_000 + Number(id.replace(/\D/g, "")) * 1000).toISOString(), dispatch_date: ahora(), is_test_dispatch: false, mixers: { license_plate: `AB${id}` }, ...extra })
const NP1 = { id: "np1", n: 1, m3: 60, estado: "ok", numero: "NP2 0001-00002090", zomatik_codigo: 157767, marca: MARCA_NP, paso: "autorizada", scheduled_dispatch_id: PED, plant_id: CAN, formula_id: "f1", client_id: "c1", saldo_decision: null }

/** Santa Rita: NP2 de 60, cinco camiones de 8 (40), el pedido finalizado. */
function santaRita({ fallar, config = {}, nps = [NP1], usos = [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 60, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }], despachos = ["1", "2", "3", "4", "5"].map((i) => despacho(`d${i}`, 8)), sinMigracionAjuste = false } = {}) {
  return baseFalsa({
    // Sin la migración la fila no tiene las columnas del ajuste (la base simulada devuelve todo lo que hay en la fila)
    zomatik_np_config: [{ plant_id: CAN, activo: true, remitir_activo: true, remitir_desde: null, deposito: 116, ...(sinMigracionAjuste ? {} : { ajustar_activo: true, ajustar_desde: null }), ...config }],
    scheduled_dispatches: [{ id: PED, plant_id: CAN, status: "completed", dispatched_m3: r3(despachos.reduce((s, d) => s + d.quantity_m3, 0)), clients: { name: "SANTA RITA" }, construction_sites: { name: "LOTE 12", address: null, localidad: "CANNING" } }],
    dispatches: despachos,
    zomatik_np: nps.map((x) => ({ ...x })),
    zomatik_np_uso: usos,
    zomatik_remitos: [],
    zomatik_remito_despachos: [],
    zomatik_np_ajustes: [],
    formulas: [{ id: "f1", code: "H21", zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" }],
    zomatik_articulos: [{ codigo: 10090020, nombre: "H21-620-10 C (CAN)", codigo_sistema: 1000015959 }],
    activity_log: [],
    integraciones: [],
  }, { sinMigracionAjuste, fallar })
}

/** El robot de OF + remito y el del ajuste, simulados (anotan el orden). */
function robots({ ajuste } = {}) {
  const h = { orden: [], ajustes: [], navAjuste: [], of: [], mp: [], remito: [], avisos: [], errores: [], juan: [] }
  const respuestaAjuste = ajuste || ((d) => ({ estado: "ok", mensaje: null, paso: "verificar_np", leido: d.m3Np }))
  return {
    h,
    dep: {
      navegador: async () => ({}),
      avisar: async (_s, t, l) => (h.avisos.push([t, l]), { enviado: true }),
      avisarError: async (_s, t, l) => (h.errores.push([t, l]), { enviado: true }),
      robot: {
        generarOf: async (_n, d) => (h.orden.push("of"), h.of.push(d), { estado: "ok", mensaje: null, numero: "OF 0001-00003412", codigo: 9100, paso: "verificar_of", grabado: true }),
        // La materia prima de la OF (19/11), entre la OF y remitirla: pone la marca y queda descontada. No se anota en
        // `orden` (acá se mira el ajuste, la OF y el remito); su orden está probado en zomatik-z1.test.mjs
        descontarMpOf: async (_n, d, o) => (h.mp.push(d), await o.alPaso?.("mp_of", { mp: [] }), { estado: "ok", mensaje: null, numero: d.numero, codigo: d.codigo, paso: "mp_ok", grabado: true, mp: [] }),
        // Remitir la OF antes del remito (13/11): ya FIN, no se manda nada
        remitirOf: async (_n, d) => ({ estado: "ok", mensaje: null, numero: d.numero, codigo: d.codigo, paso: "of_remitida" }),
        elegirNumeroRemito: async () => ({ estado: "ok", mensaje: null, numero: "0099-00002760", paso: "elegir_numero" }),
        autorizarNp: async () => ({ estado: "ya", mensaje: null }),
        generarRemito: async (_n, d) => (h.orden.push("remito"), h.remito.push(d), { estado: "ok", mensaje: null, numero: `RM2 0099-0000${2760 + h.remito.length}`, codigo: 5550 + h.remito.length, paso: "verificar_remito", grabado: true }),
        // Los comprobantes de la NP antes de la OF (10/11): sin remitos a mano
        remitoAManoEnNp: async () => ({ estado: "libre" }),
      },
      ajuste: {
        navegador: async (llave, codigo) => (h.navAjuste.push([llave, codigo]), {}),
        robot: {
          ajustarCantidadNp: async (_n, d, o) => {
            h.orden.push("ajuste")
            h.ajustes.push(d)
            await o.alPaso?.("leer_np")
            return typeof respuestaAjuste === "function" ? respuestaAjuste(d, h) : respuestaAjuste
          },
        },
        avisarJuan: async (_s, t, l) => (h.juan.push([t, l]), { enviado: true }),
      },
    },
  }
}
/** Lo que hace "Finalizar pedido" en el servidor: remitos y ajustes; después el robot (procesarZ1). */
async function finalizar(b, o = {}) {
  await S.prepararRemitos(PED, HOY, "test", b.sb)
  const aj = await AS.prepararAjustes(PED, "test", b.sb, { avisar: o.avisar })
  return aj
}
const procesar = (b, f, extra = {}) => S.procesarZ1({ usuario: "test", inicio: Date.now(), sb: b.sb, dep: f.dep, ...extra })

test("servidor, Santa Rita (12.1 y 12.2): ajuste 60 → 40 ANTES de la OF y el remito; NP 40 (original 60), uso 40, sin saldo", async () => {
  const b = santaRita()
  const f = robots()
  const aj = await finalizar(b)
  assert.equal(aj.aplica, true)
  assert.equal(aj.pendientes, 1)
  assert.equal(b.db.zomatik_remitos.length, 1)
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])
  assert.deepEqual([f.h.ajustes[0].m3Np, f.h.ajustes[0].objetivo, f.h.ajustes[0].cortado], [60, 40, false])
  assert.deepEqual(f.h.navAjuste[0], [{ ajustar: true, plantId: CAN }, 157767]) // el navegador atado a ESTA NP
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.tipo, a.m3_np, a.m3_objetivo, a.m3_despachado], ["ok", "editar", 60, 40, 40])
  assert.equal(a.marca, "Sistema Rebucret - pedido 1a2b3c4d - ajuste NP2 0001-00002090")
  const np = b.db.zomatik_np[0]
  assert.deepEqual([np.m3, np.m3_original, np.saldo_decision], [40, 60, "cerrada"]) // no aparece en "NP con saldo"
  assert.equal(b.db.zomatik_np_uso[0].m3, 40)
  assert.equal(f.h.remito[0].m3, 40)
  assert.equal(f.h.remito[0].pendienteEsperado, 40) // el remito controla lo que dice Zomatik
  assert.equal(b.db.zomatik_remitos[0].estado, "ok")
  // en Actividad, el ajuste antes que la OF
  const que = b.db.activity_log.map((x) => x.details["Qué pasó"])
  const iAj = que.findIndex((x) => /^NP ajustada en Zomatik: NP2 0001-00002090 60 → 40 m³$/.test(x || ""))
  const iOf = que.findIndex((x) => /^OF en Zomatik/.test(x || ""))
  assert.ok(iAj >= 0 && iAj < iOf, JSON.stringify(que))
  assert.equal(f.h.errores.length + f.h.avisos.length + f.h.juan.length, 0)
})

test("servidor, A.A. Arquitectura (decisión 16): NP 6, uso 4, despachados 4 → la NP baja a 4 y queda cerrada (no aparece en 'NP con saldo')", async () => {
  const b = santaRita({
    nps: [{ ...NP1, m3: 6, numero: "NP2 0001-00002114" }], usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 4, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }],
    despachos: [despacho("d1", 4)],
  })
  const f = robots()
  await finalizar(b)
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])
  assert.deepEqual([f.h.ajustes[0].m3Np, f.h.ajustes[0].objetivo], [6, 4])
  const np = b.db.zomatik_np[0]
  assert.deepEqual([np.m3, np.m3_original, np.saldo_decision], [4, 6, "cerrada"])
  assert.equal(f.h.remito[0].pendienteEsperado, 4)
})

test("servidor, NP compartida con otro pedido activo (decisión 16): baja el libre, queda lo que reserva el otro y la NP NO se cierra", async () => {
  const b = santaRita({
    nps: [{ ...NP1, m3: 70 }],
    usos: [
      { id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 40, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null },
      { id: "u9", np_id: "np1", scheduled_dispatch_id: OTRO, m3: 20, activo: true, created_at: "2026-11-05T11:00:00Z", despachado_fijo: null },
    ],
    despachos: [despacho("d1", 10), despacho("d2", 10), despacho("d3", 10)],
  })
  b.db.scheduled_dispatches.push({ id: OTRO, plant_id: CAN, status: "active", dispatched_m3: 0 })
  const f = robots()
  await finalizar(b)
  await procesar(b, f)
  assert.deepEqual([f.h.ajustes[0].m3Np, f.h.ajustes[0].objetivo], [70, 50])
  const np = b.db.zomatik_np[0]
  assert.deepEqual([np.m3, np.saldo_decision], [50, null]) // la sigue usando el otro pedido
  const usos = b.db.zomatik_np_uso.map((u) => ({ ...u, pedido: b.db.scheduled_dispatches.find((x) => x.id === u.scheduled_dispatch_id) || null }))
  assert.deepEqual(N.saldoNp({ id: "np1", m3: np.m3 }, usos), { libre: 0, comprometido: 50, conPedidoActivo: true })
  assert.equal(f.h.remito[0].m3, 30)
})

test("servidor, 'Devolver el saldo' después de finalizar (decisión 16): el robot vuelve a mirar el plan y no abre Zomatik", async () => {
  const b = santaRita()
  const f = robots()
  await finalizar(b)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "pendiente")
  b.db.zomatik_np[0].saldo_decision = "devolver" // alguien tocó "Devolver el saldo" en "NP con saldo" antes de que pase el robot
  await procesar(b, f)
  assert.equal(f.h.navAjuste.length, 0)
  const a = b.db.zomatik_np_ajustes[0]
  assert.equal(a.estado, "revisar")
  assert.equal(a.mensaje, "La NP2 0001-00002090 tiene el saldo para devolver en «NP con saldo». No se tocó: revisala.")
  assert.deepEqual([b.db.zomatik_np[0].m3, b.db.zomatik_np[0].saldo_decision], [60, "devolver"])
  assert.equal(f.h.remito.length, 0) // espera a una persona («Remitir sin ajustar la NP»)
  assert.equal(f.h.errores.length, 1)
})

test("servidor, decisión de saldo con el ajuste en marcha: se relee antes de pasarlo a la base y al reintentar después de un corte → revisar", async () => {
  // a) se decide mientras el robot edita la NP: Zomatik ya está, pero no se aplica en la base
  const b = santaRita()
  const f = robots({ ajuste: (d) => ((b.db.zomatik_np[0].saldo_decision = "devolver"), { estado: "ok", mensaje: null, paso: "verificar_np", leido: d.m3Np }) })
  await finalizar(b)
  await procesar(b, f)
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.aplicado_at], ["revisar", null])
  assert.equal(a.mensaje, "Mientras se ajustaba la NP2 0001-00002090, se pidió devolver su saldo en «NP con saldo». Revisá la NP en Zomatik antes de seguir.")
  assert.equal(b.db.zomatik_np[0].m3, 60) // la base no se tocó
  assert.equal(f.h.remito.length, 0)
  // b) un corte en el Grabar y después se decidió: el reintento no abre Zomatik
  const b2 = santaRita()
  const f2 = robots()
  await finalizar(b2)
  Object.assign(b2.db.zomatik_np_ajustes[0], { paso: "grabar_np" })
  Object.assign(b2.db.zomatik_np[0], { saldo_decision: "cerrada", saldo_decision_por: "Juan Oreguy" })
  await procesar(b2, f2)
  assert.equal(f2.h.navAjuste.length, 0)
  assert.deepEqual([b2.db.zomatik_np_ajustes[0].estado, b2.db.zomatik_np_ajustes[0].mensaje], ["revisar", "Mientras se ajustaba la NP2 0001-00002090, se cerró en «NP con saldo». Revisá la NP en Zomatik antes de seguir."])
})

test("servidor, llave del ajuste apagada (12.8): sin ajustes, el remito sale como hoy (sin control) y no se abre el navegador del ajuste", async () => {
  const b = santaRita({ config: { ajustar_activo: false } })
  const f = robots()
  const aj = await finalizar(b)
  assert.equal(aj.aplica, false)
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["of", "remito"])
  assert.equal(f.h.navAjuste.length, 0)
  assert.equal(b.db.zomatik_np_ajustes.length, 0)
  assert.equal(f.h.remito[0].pendienteEsperado, null)
  assert.equal(b.db.zomatik_np[0].m3, 60)
})

test("servidor, sin la migración del ajuste: Z1 sigue como hoy (la config se lee sin las columnas nuevas)", async () => {
  const b = santaRita({ sinMigracionAjuste: true })
  const f = robots()
  await S.prepararRemitos(PED, HOY, "test", b.sb)
  assert.equal((await AS.prepararAjustesSeguro(PED, "test", b.sb))?.aplica ?? false, false) // sin la llave (no existe la columna): no aplica
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["of", "remito"])
  assert.equal(b.db.zomatik_remitos[0].estado, "ok")
})

test("servidor, completo justo (60 de 60): ajuste 'nada', no se abre Zomatik para ajustar y el remito sale", async () => {
  const b = santaRita({ despachos: ["1", "2", "3", "4", "5"].map((i) => despacho(`d${i}`, 12)) })
  const f = robots()
  const aj = await finalizar(b)
  assert.deepEqual([aj.pendientes, b.db.zomatik_np_ajustes[0].estado], [0, "nada"])
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["of", "remito"])
  assert.equal(f.h.navAjuste.length, 0)
  assert.equal(f.h.remito[0].pendienteEsperado, 60)
})

test("servidor: prepararAjustes dos veces no duplica; un ajuste anulado (pedido reabierto) se vuelve a armar", async () => {
  const b = santaRita()
  await finalizar(b)
  const otra = await AS.prepararAjustes(PED, "test", b.sb)
  assert.equal(otra.creados, 0)
  assert.equal(b.db.zomatik_np_ajustes.length, 1)
  b.db.zomatik_np_ajustes[0].estado = "anulado"
  assert.equal((await AS.prepararAjustes(PED, "test", b.sb)).creados, 1)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "pendiente")
})

test("servidor: el remito ESPERA con el ajuste en revisar (mail a Bautista una vez) y sale después de 'Remitir sin ajustar la NP'", async () => {
  const b = santaRita()
  const f = robots({ ajuste: { estado: "revisar", mensaje: A.MSJ_FACTURA_NO_SE_SABE, paso: "leer_factura", leido: 60 } })
  await finalizar(b)
  await procesar(b, f)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "revisar")
  assert.equal(f.h.of.length + f.h.remito.length, 0) // ni OF ni remito
  const rm = b.db.zomatik_remitos[0]
  assert.deepEqual([rm.estado, rm.paso], ["pendiente", "esperando_ajuste"])
  assert.match(rm.mensaje, /^Esperando el ajuste de la NP/)
  assert.equal(f.h.errores.length, 1)
  assert.match(f.h.errores[0][0], /ajuste de la NP para revisar/)
  // el botón otra vez: el revisar no se reintenta solo, el remito sigue esperando y no llega otro mail
  await procesar(b, f, { pedidoId: PED })
  assert.equal(f.h.ajustes.length, 1)
  assert.equal(f.h.remito.length, 0)
  assert.equal(f.h.errores.length, 1)
  // un gerencial lo arregló a mano en Zomatik
  assert.equal(paraResolver(b.db.zomatik_np_ajustes)[0].clase, "trabado")
  assert.deepEqual(await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "La bajé a 40 a mano" }, b.sb), { ok: true })
  assert.deepEqual([b.db.zomatik_np_ajustes[0].estado, b.db.zomatik_np_ajustes[0].resuelto_motivo], ["a_mano", "La bajé a 40 a mano"])
  await procesar(b, f)
  assert.deepEqual(f.h.orden.slice(-2), ["of", "remito"])
  assert.equal(f.h.remito[0].pendienteEsperado, null) // a mano: sin control
  assert.ok(b.db.activity_log.some((x) => x.details.Motivo === "La bajé a 40 a mano"))
})

test("servidor: ajuste en error → un mail a Bautista por episodio (el botón con el mismo error no repite); pendiente por red → el remito espera", async () => {
  const b = santaRita()
  const f = robots({ ajuste: { estado: "error", mensaje: A.msjZomatikNoDejo("no"), paso: "grabar_np" } })
  await finalizar(b)
  await procesar(b, f)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "error")
  assert.equal(f.h.errores.length, 1)
  await procesar(b, f, { pedidoId: PED }) // "Remitir en Zomatik" reintenta el error
  assert.equal(f.h.ajustes.length, 2)
  assert.equal(f.h.errores.length, 1)
  assert.equal(f.h.remito.length, 0)
  // red: queda pendiente, el remito espera; en el próximo intento sale bien y el remito sale en la misma pasada
  const b2 = santaRita()
  let vez = 0
  const f2 = robots({ ajuste: (d) => (++vez === 1 ? { estado: "pendiente", mensaje: "Zomatik no respondió a tiempo", paso: "leer_np" } : { estado: "ok", mensaje: null, paso: "verificar_np", leido: d.m3Np }) })
  await finalizar(b2)
  await procesar(b2, f2)
  assert.equal(b2.db.zomatik_np_ajustes[0].estado, "pendiente")
  assert.equal(f2.h.remito.length, 0)
  b2.db.zomatik_np_ajustes[0].proximo_intento = new Date(Date.now() - 1000).toISOString()
  await procesar(b2, f2)
  assert.deepEqual(f2.h.orden, ["ajuste", "ajuste", "of", "remito"])
})

test("servidor, con factura y de menos (30/11, reemplaza 12.3 fase 1): no frena; 'nada', OF y remito en la misma pasada, UN mail a Juan y 0 a Bautista", async () => {
  const b = santaRita()
  const f = robots({ ajuste: { estado: "con_factura", mensaje: null, paso: "leer_factura", leido: 60, facturaTexto: "la NP tiene la factura F2 0001-00002455", facturaNumero: "F2 0001-00002455" } })
  await finalizar(b)
  await procesar(b, f)
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.tipo, a.con_factura, a.paso], ["nada", "devol", true, "saldo_con_factura"])
  assert.ok(a.ok_at)
  assert.equal(a.mensaje, "La NP tiene factura (F2 0001-00002455): se remite lo despachado y quedan 20 m³ de saldo.")
  assert.match(a.factura_texto, /^F2 0001-00002455/)
  assert.equal(f.h.juan.length, 1)
  assert.equal(f.h.juan[0][0], "NP con factura · quedó saldo · SANTA RITA · NP2 0001-00002090 · F2 0001-00002455")
  assert.ok(f.h.juan[0][1].includes("El remito por 40 m³ sale igual. Podés: 1) dejar los 20 m³ para otro pedido (no hay que hacer nada); 2) devolverlos: «NP con saldo» › Devolver el saldo, hacé la DEVOL en Zomatik y tocá «Ya la devolví»."))
  assert.ok(!f.h.juan[0][1].some((l) => /recién ahí sale el remito/.test(l)))
  assert.ok(f.h.juan[0][1].some((l) => /^Factura de la NP: F2 0001-00002455/.test(l)))
  assert.ok(f.h.juan[0][1].some((l) => /modificar_pedidos\.php\?codigo=157767/.test(l)))
  assert.ok(f.h.juan[0][1].some((l) => /nota de crédito/.test(l)))
  assert.equal(f.h.errores.length + f.h.avisos.length, 0)
  // la NP y el uso no se tocan; OF y remito en la misma pasada, con el control del pendiente de siempre (60)
  assert.deepEqual([b.db.zomatik_np[0].m3, b.db.zomatik_np_uso[0].m3, b.db.zomatik_np[0].saldo_decision], [60, 60, null])
  assert.equal(b.db.zomatik_np[0].saldo_mensaje, "Con factura F2 0001-00002455: se despacharon 40 de 60.")
  assert.ok(b.db.zomatik_np[0].saldo_desde)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])
  assert.deepEqual([f.h.remito[0].m3, f.h.remito[0].pendienteEsperado], [40, 60])
  assert.deepEqual(paraResolver(b.db.zomatik_np_ajustes), [])
  await procesar(b, f, { pedidoId: PED })
  assert.equal(f.h.juan.length, 1) // una sola vez
  assert.doesNotMatch(`${a.mensaje} ${b.db.zomatik_np[0].saldo_mensaje}`, /\$/)
})

/** Un ajuste que ya estaba en `devol_a_mano` antes del cambio (como la NP2 9001 el 30/11). */
function trabadaConFactura() {
  const b = santaRita()
  b.db.zomatik_np_ajustes = [ajusteFila({ tipo: "devol", paso: "devol_a_mano", con_factura: true, factura_texto: "F2 0001-00002455 · la NP tiene la factura F2 0001-00002455", mensaje: A.msjConFactura(20, "F2 0001-00002455"), aviso_juan_at: ahora() })]
  return b
}

test("servidor, con factura ya en revisar (devol_a_mano): el remito espera y 'Ya hice la devolución' anda como siempre", async () => {
  const b = trabadaConFactura()
  const f = robots()
  await finalizar(b)
  await procesar(b, f)
  assert.equal(f.h.remito.length, 0)
  assert.equal(b.db.zomatik_np_ajustes.length, 1)
  assert.deepEqual(paraResolver(b.db.zomatik_np_ajustes).map((x) => [x.clase, x.sobra]), [["devolucion", 20]])
  assert.deepEqual(await AS.remitirSinAjustar(PED, "VENDEDOR DEMO", { motivo: "DP2 0001-00000012 por 20 m³" }, b.sb), { ok: true })
  // I-5: "Ya hice la devolución" pasa a la base lo mismo que un ajuste: sin saldo fantasma en "NP con saldo"
  const a2 = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a2.estado, a2.m3_devuelto, a2.resuelto_motivo], ["a_mano", 20, "DP2 0001-00000012 por 20 m³"])
  assert.deepEqual([b.db.zomatik_np[0].m3, b.db.zomatik_np[0].m3_original, b.db.zomatik_np_uso[0].m3, b.db.zomatik_np[0].saldo_decision], [40, 60, 40, "cerrada"])
  await procesar(b, f)
  assert.equal(f.h.remito.length, 1)
  assert.equal(f.h.remito[0].m3, 40)
})

test("servidor, exceso (12.7): NP 40 y 40,4 despachados → la NP se agranda a 40,4 y el despacho que había quedado afuera se remite", async () => {
  const b = santaRita({
    nps: [{ ...NP1, m3: 40 }], usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 40, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }],
    despachos: [despacho("d1", 8), despacho("d2", 8), despacho("d3", 8), despacho("d4", 8), despacho("d5", 8.4)],
  })
  const f = robots()
  await finalizar(b)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.m3), [32]) // hoy: el último no entra ("generá una NP adicional")
  assert.equal(b.db.zomatik_np_ajustes[0].m3_objetivo, 40.4)
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_np[0].m3, b.db.zomatik_np_uso[0].m3], [40.4, 40.4])
  assert.deepEqual(f.h.remito.map((x) => x.m3), [32, 8.4])
  assert.deepEqual(f.h.remito.map((x) => x.pendienteEsperado), [40.4, 8.4])
})

// ── Después de cambiarle la cantidad, Zomatik vuelve la NP a "por autorizar" (20/11, Cordones, NP 0001-00001201) ──
/** Cordones: la NP quedó en 5 (una edición la bajó de 8) y se despacharon 9: el ajuste al finalizar la agranda a 9. */
function cordones(paso = "autorizada") {
  return santaRita({
    nps: [{ ...NP1, m3: 5, zomatik_codigo: 157948, paso }],
    usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 5, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }],
    despachos: [despacho("d1", 5), despacho("d2", 4)],
  })
}
/** El ajuste "ok" con lo que dijo el listado de Zomatik después de grabar; `autorizar` anota cómo estaba la NP al llegar a Z1. */
function robotsAutorizar(b, porAutorizar, autorizar = () => ({ estado: "autorizada", mensaje: null })) {
  const f = robots({ ajuste: (d) => ({ estado: "ok", mensaje: null, paso: "verificar_np", leido: d.m3Np, grabado: true, ...(porAutorizar === undefined ? {} : { porAutorizar }) }) })
  f.h.autorizar = []
  f.dep.robot.autorizarNp = async (_n, d) => {
    f.h.orden.push("autorizar")
    f.h.autorizar.push({ ...d, pasoNp: b.db.zomatik_np[0].paso, mensajeNp: b.db.zomatik_np[0].mensaje })
    return autorizar()
  }
  return f
}

test("servidor, ajuste al finalizar 5 → 9 y Zomatik deja la NP 'por autorizar': deja de figurar 'autorizada' y Z1 la autoriza ANTES del remito", async () => {
  const b = cordones()
  const f = robotsAutorizar(b, true)
  await finalizar(b)
  assert.deepEqual([b.db.zomatik_np_ajustes[0].m3_np, b.db.zomatik_np_ajustes[0].m3_objetivo], [5, 9])
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_np_ajustes[0].estado, b.db.zomatik_np_ajustes[0].origen ?? "finalizar"], ["ok", "finalizar"])
  // al llegar al remito la NP ya no figuraba autorizada: se autoriza primero, y recién después sale el remito
  assert.ok(f.h.autorizar.length >= 1)
  assert.deepEqual([f.h.autorizar[0].codigo, f.h.autorizar[0].numero, f.h.autorizar[0].pasoNp], [157948, "NP2 0001-00002090", "sin_autorizar"])
  assert.equal(f.h.autorizar[0].mensajeNp, "NP sin autorizar en Zomatik (después de ajustarla). Se reintenta.")
  assert.ok(f.h.orden.indexOf("ajuste") < f.h.orden.indexOf("autorizar") && f.h.orden.indexOf("autorizar") < f.h.orden.indexOf("remito"), f.h.orden.join(","))
  // autorizada: vuelve a "autorizada", sin el aviso, y los remitos salen
  assert.deepEqual([b.db.zomatik_np[0].paso, b.db.zomatik_np[0].mensaje, b.db.zomatik_np[0].m3], ["autorizada", null, 9])
  assert.ok(b.db.zomatik_remitos.length >= 1 && b.db.zomatik_remitos.every((x) => x.estado === "ok"), JSON.stringify(b.db.zomatik_remitos.map((x) => [x.estado, x.mensaje])))
  assert.equal(f.h.errores.length, 0)
})

test("servidor, ajuste al finalizar: si Zomatik no la autoriza, el remito espera (pendiente, no 'error') y la NP queda 'sin_autorizar'", async () => {
  const b = cordones()
  const f = robotsAutorizar(b, true, () => ({ estado: "sin_autorizar", mensaje: "Zomatik no la autorizó" }))
  await finalizar(b)
  await procesar(b, f)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "ok")
  assert.equal(b.db.zomatik_np[0].paso, "sin_autorizar")
  assert.equal(f.h.remito.length, 0)
  assert.ok(b.db.zomatik_remitos.length >= 1 && b.db.zomatik_remitos.every((x) => x.estado === "pendiente" && x.paso === "autorizar_np"), JSON.stringify(b.db.zomatik_remitos.map((x) => [x.estado, x.paso])))
  assert.equal(f.h.errores.length, 0)
})

test("servidor, ajuste al finalizar: el listado dice que sigue autorizada → no se toca; si no se pudo saber (o solo faltaba pasarlo a la base) → 'sin_autorizar' y Z1 lo confirma", async () => {
  // sigue autorizada (sin el ícono Autorizar): la NP queda como estaba y Z1 no vuelve a mirar
  let b = cordones()
  let f = robotsAutorizar(b, false)
  await finalizar(b)
  await procesar(b, f)
  assert.equal(f.h.autorizar.length, 0)
  assert.deepEqual([b.db.zomatik_np[0].paso, b.db.zomatik_np[0].m3], ["autorizada", 9])
  assert.ok(b.db.zomatik_remitos.length >= 1 && b.db.zomatik_remitos.every((x) => x.estado === "ok"))
  // no se pudo saber (null o sin el dato), hacia arriba o hacia abajo: se marca y Z1 lo confirma ("ya": no manda nada)
  for (const [base, por] of [[cordones, null], [cordones, undefined], [santaRita, null]]) {
    b = base()
    f = robotsAutorizar(b, por, () => ({ estado: "ya", mensaje: null }))
    await finalizar(b)
    await procesar(b, f)
    assert.equal(f.h.autorizar[0].pasoNp, "sin_autorizar")
    assert.match(f.h.autorizar[0].mensajeNp, /falta confirmar que siga autorizada/)
    assert.deepEqual([b.db.zomatik_np[0].paso, b.db.zomatik_np[0].mensaje], ["autorizada", null])
    assert.ok(b.db.zomatik_remitos.length >= 1 && b.db.zomatik_remitos.every((x) => x.estado === "ok"))
  }
  // Zomatik ya tenía la cantidad pero falló la base ("aplicar"): al reintentar no se abre Zomatik y no se sabe → se marca
  b = cordones()
  f = robotsAutorizar(b, false, () => ({ estado: "ya", mensaje: null }))
  await finalizar(b)
  b.db.falla_aplicar = true
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_np_ajustes[0].estado, b.db.zomatik_np_ajustes[0].paso, b.db.zomatik_np[0].paso], ["generando", "aplicar", "autorizada"])
  b.db.falla_aplicar = false
  b.db.zomatik_np_ajustes[0].en_curso_desde = new Date(Date.now() - 5 * 60_000).toISOString()
  for (const x of b.db.zomatik_remitos) x.proximo_intento = new Date(Date.now() - 1000).toISOString()
  await procesar(b, f)
  assert.equal(f.h.ajustes.length, 1)
  assert.equal(f.h.autorizar[0].pasoNp, "sin_autorizar")
  assert.equal(b.db.zomatik_np[0].paso, "autorizada")
  // una NP que no se autoriza sola (sin nuestra marca: autorizar_revisar) no se pisa
  b = cordones("autorizar_revisar")
  f = robotsAutorizar(b, true, () => ({ estado: "revisar", mensaje: "no tiene la marca" }))
  await finalizar(b)
  await procesar(b, f)
  assert.equal(f.h.autorizar[0].pasoNp, "autorizar_revisar")
  assert.equal(b.db.zomatik_np[0].paso, "autorizar_revisar")
})

test("servidor, dos NP con la adicional sin usar (15.5): no se vacía; 'revisar' con su mensaje y mail a Bautista; el remito de la NP 1 no espera", async () => {
  const NP2 = { ...NP1, id: "np2", n: 2, m3: 10, numero: "NP2 0001-00002091", zomatik_codigo: 157768, marca: N.marcaNp(PED, 2) }
  const b = santaRita({
    nps: [{ ...NP1, m3: 50 }, NP2],
    usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 50, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }, { id: "u2", np_id: "np2", scheduled_dispatch_id: PED, m3: 10, activo: true, created_at: "2026-11-05T11:00:00Z", despachado_fijo: null }],
  })
  const f = robots()
  const errores = []
  await finalizar(b, { avisar: async (_s, t, l) => (errores.push([t, l]), { enviado: true }) })
  const a2 = b.db.zomatik_np_ajustes.find((x) => x.np_id === "np2")
  assert.equal(a2.estado, "revisar")
  assert.equal(a2.mensaje, "La NP NP2 0001-00002091 quedó sin uso (0 m³): eliminala o dejala pendiente en Zomatik")
  assert.equal(errores.length, 1)
  await procesar(b, f)
  assert.deepEqual(f.h.ajustes.map((x) => x.codigo), [157767]) // la adicional no se toca
  assert.equal(f.h.remito.length, 1)
  assert.deepEqual([b.db.zomatik_np[1].m3, b.db.zomatik_np[1].estado], [10, "ok"])
  assert.equal(chipRemito([{ estado: "ok", remito_numero: "RM2 0099-00002761", fecha: HOY }], [{ estado: "ok", numero: "NP2 0001-00002090", m3_np: 50, m3_objetivo: 40 }, { estado: "revisar", paso: "np_sin_uso", numero: "NP2 0001-00002091", mensaje: a2.mensaje }]).texto, "RM2 …2761 ✓ · NP sin uso")
})

test("servidor: el pedido se reabre con el ajuste sin hacer → 'anulado' sin abrir Zomatik, y el remito sale como hoy", async () => {
  const b = santaRita()
  const f = robots()
  await finalizar(b)
  b.db.scheduled_dispatches[0].status = "active"
  await procesar(b, f)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "anulado")
  assert.equal(f.h.navAjuste.length, 0)
  assert.equal(f.h.remito[0].pendienteEsperado, null)
})

test("servidor, corte (12.6): colgado en grabar_np → se relee (cortado) con el objetivo guardado; colgado en aplicar → solo la base", async () => {
  let b = santaRita()
  let f = robots()
  await finalizar(b)
  Object.assign(b.db.zomatik_np_ajustes[0], { estado: "generando", paso: "grabar_np", en_curso_desde: new Date(Date.now() - 5 * 60_000).toISOString(), intentos: 1 })
  await procesar(b, f)
  assert.equal(f.h.ajustes[0].cortado, true)
  assert.equal(f.h.ajustes[0].objetivo, 40)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "ok")
  // Zomatik ya tenía 40 pero falló la base: queda en "aplicar" y el reintento no vuelve a abrir Zomatik
  b = santaRita()
  f = robots()
  await finalizar(b)
  b.db.falla_aplicar = true
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_np_ajustes[0].estado, b.db.zomatik_np_ajustes[0].paso], ["generando", "aplicar"])
  assert.equal(f.h.remito.length, 0)
  b.db.falla_aplicar = false
  b.db.zomatik_np_ajustes[0].en_curso_desde = new Date(Date.now() - 5 * 60_000).toISOString()
  b.db.zomatik_remitos[0].proximo_intento = new Date(Date.now() - 1000).toISOString()
  await procesar(b, f)
  assert.equal(f.h.ajustes.length, 1)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "ok")
  assert.equal(b.db.zomatik_np[0].m3, 40)
  assert.equal(f.h.remito.length, 1)
})

test("servidor: el remito armado sin su ajuste (se cortó entre los dos) → el gate lo arma y espera", async () => {
  const b = santaRita()
  const f = robots({ ajuste: { estado: "pendiente", mensaje: "red", paso: "leer_np" } })
  await S.prepararRemitos(PED, HOY, "test", b.sb) // sin prepararAjustes
  await procesar(b, f)
  assert.equal(b.db.zomatik_np_ajustes.length, 1)
  assert.equal(f.h.of.length, 0)
  assert.equal(b.db.zomatik_remitos[0].paso, "esperando_ajuste")
})

test("chip del pedido: Ajustando NP… / NP: revisar ajuste / Remito esperando la NP / el número con 'NP 60 → 40 m³' en el detalle", () => {
  const aj = (estado, extra = {}) => ({ estado, tipo: "editar", numero: "NP2 0001-00002090", m3_np: 60, m3_objetivo: 40, mensaje: null, con_factura: null, ...extra })
  const rm = (extra = {}) => ({ estado: "pendiente", remito_estado: "pendiente", of_numero: null, remito_numero: null, mensaje: null, fecha: HOY, paso: null, ...extra })
  assert.equal(chipRemito([rm()], [aj("pendiente")]).texto, "Ajustando NP…")
  assert.equal(chipRemito([rm()], [aj("error")]).texto, "NP: revisar ajuste")
  assert.equal(chipRemito([rm({ paso: "esperando_ajuste" })], [aj("ok")]).texto, "Remito esperando la NP")
  const c = chipRemito([rm({ estado: "ok", remito_estado: "ok", remito_numero: "RM2 0099-00002760", of_numero: "OF 1" })], [aj("ok")])
  assert.equal(c.texto, "RM2 …2760 ✓")
  assert.match(c.titulo, /NP2 0001-00002090 60 → 40 m³/)
  assert.equal(chipRemito([rm({ estado: "ok", remito_estado: "ok", remito_numero: "RM2 0099-00002760" })]).texto, "RM2 …2760 ✓") // sin ajuste, como hoy
  assert.deepEqual(paraResolver([aj("ok", { id: "a1" })]), [])
  assert.deepEqual(paraResolver([aj("revisar", { id: "a1" })]).map((x) => x.clase), ["trabado"])
})

test("import circular: ajuste-servidor primero y después z1-servidor no falla (en otro proceso, con los módulos sin cargar)", () => {
  const raiz = new URL("../../", import.meta.url).pathname
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--import", "./lib/__tests__/alias.mjs", "--input-type=module", "-e",
    'const a = await import("./lib/zomatik/ajuste-servidor.ts"); const z = await import("./lib/zomatik/z1-servidor.ts"); if (!a.DEPENDENCIAS_AJUSTE || !z.DEPENDENCIAS_Z1) process.exit(2); console.log("ok")'], { cwd: raiz, encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /ok/)
})

// ===========================================================================
// 7. Observaciones del revisor
// ===========================================================================

const ajusteFila = (extra = {}) => ({
  id: "aj-x", np_id: "np1", scheduled_dispatch_id: PED, plant_id: CAN, marca: "m-x", tipo: "editar", m3_np: 60, m3_objetivo: 40, m3_despachado: 40, con_factura: null, factura_texto: null,
  estado: "revisar", paso: "leer_factura", mensaje: "algo", intentos: 1, proximo_intento: null, en_curso_desde: null, aplicado_at: null, aviso_juan_at: null, resuelto_por: null, resuelto_motivo: null,
  created_at: ahora(), updated_at: ahora(), ok_at: null, origen: "finalizar", m3_uso_objetivo: null, ...extra,
})

test("I-3: 'Remitir sin ajustar' resuelve SOLO un trabado (revisar/error); nunca pendiente, generando, ok ni nada; con dos, el elegido", async () => {
  const b = santaRita()
  b.db.zomatik_np_ajustes = [ajusteFila({ id: "a1", estado: "ok" }), ajusteFila({ id: "a2", np_id: "np2", estado: "pendiente", marca: "m2" })]
  assert.equal((await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "nada que ver" }, b.sb)).ok, false)
  assert.deepEqual(b.db.zomatik_np_ajustes.map((x) => x.estado), ["ok", "pendiente"])
  // con uno pendiente, el menú no ofrece resolver ajustes
  assert.deepEqual(paraResolver([...b.db.zomatik_np_ajustes, ajusteFila({ id: "a3", estado: "revisar" })]), [])
  b.db.zomatik_np_ajustes = [ajusteFila({ id: "a1", estado: "revisar" }), ajusteFila({ id: "a2", np_id: "np2", estado: "error", marca: "m2" }), ajusteFila({ id: "a3", np_id: "np3", estado: "nada", marca: "m3" })]
  assert.match((await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "la arreglé" }, b.sb)).error, /elegí cuál/)
  assert.deepEqual(await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "la arreglé", ajusteId: "a2" }, b.sb), { ok: true })
  assert.deepEqual(b.db.zomatik_np_ajustes.map((x) => x.estado), ["revisar", "a_mano", "nada"])
  assert.equal(b.db.zomatik_np[0].m3, 60) // "Remitir sin ajustar" no toca la NP
})

test("I-2: remito frenado por 'La NP no quedó ajustada' → 'Remitir igual' libera SOLO esa fila (sin tocar los ajustes) y no se vuelve a frenar", async () => {
  const b = santaRita()
  const f = robots()
  let vez = 0
  f.dep.robot.generarRemito = async (_n, d) => {
    f.h.remito.push(d)
    vez++
    if (vez === 1) return { estado: "revisar", mensaje: "La NP no quedó ajustada: Zomatik dice 60 m³ pendientes y el sistema esperaba 40. No se grabó el remito.", paso: "continuar_remito" }
    if (vez === 2) return { estado: "error", mensaje: "Zomatik no aceptó el remito: x", paso: "grabar_remito" }
    return { estado: "ok", mensaje: null, numero: "RM2 0099-00002761", codigo: 5551, paso: "verificar_remito", grabado: true }
  }
  await finalizar(b)
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_remitos[0].estado, f.h.remito[0].pendienteEsperado], ["revisar", 40])
  const rs = b.db.zomatik_remitos.map((x) => ({ ...x }))
  assert.deepEqual(paraResolver(b.db.zomatik_np_ajustes, rs).map((x) => x.clase), ["control"])
  assert.deepEqual(await AS.remitirSinControl(PED, "Juan Oreguy", "Lo miré: la NP está bien", null, b.sb), { ok: true })
  assert.equal(b.db.zomatik_remitos[0].sin_control_pendiente, true)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "ok") // los ajustes no se tocan
  assert.ok(b.db.activity_log.some((x) => x.details["Qué pasó"] === "Remitir igual (sin controlar el pendiente de la NP)" && x.details.Motivo === "Lo miré: la NP está bien"))
  await procesar(b, f, { pedidoId: PED })
  assert.equal(f.h.remito[1].pendienteEsperado, null) // liberado
  await procesar(b, f, { pedidoId: PED }) // "Remitir en Zomatik" otra vez después de otro error: sigue liberado
  assert.equal(f.h.remito[2].pendienteEsperado, null)
  assert.equal(b.db.zomatik_remitos[0].estado, "ok")
})

test("I-4: exceso con factura → a mano: 'Ya hice la NP adicional' (mensaje, mail a Juan y botón), la NP no se toca", async () => {
  const b = santaRita({
    nps: [{ ...NP1, m3: 40 }], usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 40, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }],
    despachos: [despacho("d1", 8), despacho("d2", 8), despacho("d3", 8), despacho("d4", 8), despacho("d5", 8.4)],
  })
  const f = robots({ ajuste: { estado: "con_factura", mensaje: null, paso: "leer_factura", leido: 40, facturaTexto: "la NP tiene la factura F2 0001-00002455", facturaNumero: "F2 0001-00002455" } })
  await finalizar(b)
  await procesar(b, f)
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.tipo, a.paso], ["revisar", "adicional", "adicional_a_mano"])
  assert.equal(a.mensaje, "La NP tiene factura (F2 0001-00002455) y se despacharon 0,4 m³ de más: hacé una NP adicional por 0,4 m³ a mano y tocá «Ya hice la NP adicional».")
  assert.match(f.h.juan[0][0], /^NP adicional a mano · /)
  assert.ok(f.h.juan[0][1].some((l) => /«Ya hice la NP adicional»/.test(l)))
  assert.ok(!f.h.juan[0][1].some((l) => /«Ya hice la devolución»/.test(l)))
  assert.deepEqual(paraResolver(b.db.zomatik_np_ajustes).map((x) => x.clase), ["adicional"])
  await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "NP2 0001-00002101 por 0,4" }, b.sb)
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "a_mano")
  assert.deepEqual([b.db.zomatik_np[0].m3, b.db.zomatik_np_uso[0].m3], [40, 40]) // no toca m3
})

test("M-4: NP sin uso (15.5) → 'Ya la eliminé' cierra solo ese ajuste y la NP sale de 'NP con saldo'; 'dejarla' no toca la NP", async () => {
  for (const eliminada of [true, false]) {
    const NP2 = { ...NP1, id: "np2", n: 2, m3: 10, numero: "NP2 0001-00002091", zomatik_codigo: 157768, marca: N.marcaNp(PED, 2) }
    const b = santaRita({
      nps: [{ ...NP1, m3: 50 }, NP2],
      usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 50, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }, { id: "u2", np_id: "np2", scheduled_dispatch_id: PED, m3: 10, activo: true, created_at: "2026-11-05T11:00:00Z", despachado_fijo: null }],
    })
    const f = robots()
    await finalizar(b, { avisar: async () => ({ enviado: true }) })
    await procesar(b, f)
    const a2 = () => b.db.zomatik_np_ajustes.find((x) => x.np_id === "np2")
    assert.equal(a2().paso, "np_sin_uso")
    const op = paraResolver(b.db.zomatik_np_ajustes)
    assert.deepEqual(op.map((x) => x.clase), ["sin_uso"])
    assert.deepEqual(await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "no la iban a usar", ajusteId: op[0].ajusteId, eliminada }, b.sb), { ok: true })
    assert.equal(a2().estado, "a_mano")
    assert.equal(b.db.zomatik_np_ajustes.find((x) => x.np_id === "np1").estado, "ok")
    assert.equal(b.db.zomatik_np[1].saldo_decision, eliminada ? "cerrada" : null)
    assert.equal(b.db.zomatik_np[1].m3, 10)
    const chip = chipRemito([{ estado: "ok", remito_estado: "ok", remito_numero: "RM2 0099-00002761", fecha: HOY }], b.db.zomatik_np_ajustes.map((x) => ({ ...x, numero: "NP" })))
    assert.equal(chip.clase, "ok") // ya no queda rojo
  }
})

test("M-1: una falla pasajera leyendo el pedido o el ajuste en el gate deja el remito esperando (nunca libre)", async () => {
  for (const tabla of ["scheduled_dispatches", "zomatik_np_ajustes"]) {
    let romper = false
    const b = santaRita({ fallar: (t, st) => romper && t === tabla && st.op === "select" })
    const f = robots()
    await finalizar(b)
    b.db.zomatik_np_ajustes[0].estado = "ok" // ya ajustado: sin la falla, saldría
    romper = true
    await procesar(b, f)
    assert.equal(f.h.of.length + f.h.remito.length, 0, tabla)
    assert.deepEqual([b.db.zomatik_remitos[0].estado, b.db.zomatik_remitos[0].paso], ["pendiente", "esperando_ajuste"])
    assert.match(b.db.zomatik_remitos[0].mensaje, /no se pudo leer el ajuste/)
  }
})

test("M-1: configZ1 reintenta sin las columnas nuevas SOLO con 42703; otra falla, como hoy (todo apagado)", async () => {
  const sinCol = santaRita({ sinMigracionAjuste: true })
  const c1 = await S.configZ1(sinCol.sb)
  assert.equal(c1[CAN].remitir_activo, true)
  assert.equal(c1[CAN].ajustar_activo, undefined)
  const caida = santaRita({ fallar: (t) => t === "zomatik_np_config" })
  assert.deepEqual(await S.configZ1(caida.sb), {})
})

test("M-2: corte en grabar_np con la NP ya en el objetivo → Actividad 'NP 60 → 40' (la cantidad de antes); agrandado cortado → remito del exceso", async () => {
  let b = santaRita()
  let f = robots({ ajuste: (d) => ({ estado: "ok", mensaje: null, paso: "leer_np", leido: d.objetivo, yaEstaba: true }) })
  await finalizar(b)
  Object.assign(b.db.zomatik_np_ajustes[0], { estado: "generando", paso: "grabar_np", en_curso_desde: new Date(Date.now() - 5 * 60_000).toISOString() })
  await procesar(b, f)
  assert.equal(b.db.zomatik_np_ajustes[0].m3_np, 60)
  assert.ok(b.db.activity_log.some((x) => x.details["Qué pasó"] === "NP ajustada en Zomatik: NP2 0001-00002090 60 → 40 m³"))
  b = santaRita({
    nps: [{ ...NP1, m3: 40 }], usos: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 40, activo: true, created_at: "2026-11-05T10:00:00Z", despachado_fijo: null }],
    despachos: [despacho("d1", 8), despacho("d2", 8), despacho("d3", 8), despacho("d4", 8), despacho("d5", 8.4)],
  })
  f = robots({ ajuste: (d) => ({ estado: "ok", mensaje: null, paso: "leer_np", leido: d.objetivo, yaEstaba: true }) })
  await finalizar(b)
  Object.assign(b.db.zomatik_np_ajustes[0], { estado: "generando", paso: "verificar_np", en_curso_desde: new Date(Date.now() - 5 * 60_000).toISOString() })
  await procesar(b, f)
  assert.deepEqual(f.h.remito.map((x) => x.m3), [32, 8.4])
})

test("servidor, despacho partido (A.A. 16/11): NP 35 + adicional 3, camiones 6+8+8+8+8 → remitos 35 y 3, ajustes 'nada' y los dos remitos salen con su pendiente", async () => {
  const NP2 = { ...NP1, id: "np2", n: 2, m3: 3, numero: "NP2 0001-00002124", zomatik_codigo: 157768, marca: N.marcaNp(PED, 2) }
  const b = santaRita({
    nps: [{ ...NP1, m3: 35, numero: "NP2 0001-00002123" }, NP2],
    usos: [
      { id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: 35, activo: true, created_at: "2026-11-16T10:00:00Z", despachado_fijo: null },
      { id: "u2", np_id: "np2", scheduled_dispatch_id: PED, m3: 3, activo: true, created_at: "2026-11-16T14:00:00Z", despachado_fijo: null },
    ],
    despachos: [despacho("d1", 6), despacho("d2", 8), despacho("d3", 8), despacho("d4", 8), despacho("d5", 8)],
  })
  const f = robots()
  const aj = await finalizar(b)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => [x.np_id, x.m3, x.remitos_papel]), [["np1", 35, "d1, d2, d3, d4, d5"], ["np2", 3, "d5"]])
  assert.deepEqual(aj.ajustes.map((x) => [x.np_id, x.estado, x.mensaje]), [["np1", "nada", null], ["np2", "nada", null]])
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["of", "remito", "of", "remito"]) // sin abrir Zomatik para ajustar
  assert.deepEqual(f.h.remito.map((x) => [x.m3, x.pendienteEsperado, x.observacionesimp]), [[35, 35, "d1 d2 d3 d4 d5"], [3, 3, "d5"]])
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.estado), ["ok", "ok"])
  assert.equal(f.h.errores.length + f.h.avisos.length + f.h.juan.length, 0)
})

// ===========================================================================
// NP traída de Zomatik (docs/specs/2026-11-17-traer-np-de-zomatik.md, 9.7): sin la marca del sistema
// ===========================================================================

test("servidor, NP traída de Zomatik: datosAjuste pasa `traida` y el robot la ajusta 60 → 40 sin la marca (por número y cliente)", async () => {
  const traida = { ...NP1, numero: "NP 0001-00001176", zomatik_codigo: COD, marca: "Traida de Zomatik - NP 0001-00001176", client_id: "c1" }
  const correr = async (clientes) => {
    // NP (no NP2): el remito es R
    const b = santaRita({ nps: [traida], despachos: ["1", "2", "3", "4", "5"].map((i) => despacho(`d${i}`, 8, { remito_tipo: "R" })) })
    b.db.clients = clientes
    const f = robots()
    // El robot del ajuste de verdad, con Zomatik simulado (la NP abierta NO tiene la marca: dice "Para facturar")
    const z = zomatikAjuste({ marca: "Para facturar" })
    const nav = navFalso(z.rutas)
    f.dep.ajuste.navegador = async (llave, codigo) => (f.h.navAjuste.push([llave, codigo]), nav)
    f.dep.ajuste.robot.ajustarCantidadNp = async (n, d, o) => {
      f.h.orden.push("ajuste")
      f.h.ajustes.push(d)
      return R.ajustarCantidadNp(n, d, { ...o, azar: () => 7, boundary: "XX" })
    }
    await finalizar(b)
    await procesar(b, f)
    return { b, f, nav, z }
  }
  const { b, f, nav } = await correr([{ id: "c1", name: "SANTA RITA", zomatik_codigo: 15893 }])
  assert.deepEqual(f.h.ajustes[0].traida, { clienteCodigo: 15893, numero: "NP 0001-00001176", comprobante: "15" })
  assert.equal(f.h.ajustes[0].marca, "Traida de Zomatik - NP 0001-00001176")
  const a = b.db.zomatik_np_ajustes[0]
  assert.equal(a.estado, "ok", a.mensaje)
  assert.deepEqual([a.m3_np, a.m3_objetivo], [60, 40])
  assert.equal(b.db.zomatik_np[0].m3, 40)
  const g = grabar(nav)
  assert.equal(g.length, 1)
  assert.equal(g[0].ruta, "grabar_pedidos.php?codigo=157704")
  assert.match(g[0].cuerpo, /name="cantidad5349424"\r\n\r\n40\r\n/)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])

  // Sin el cliente vinculado (no se sabe con qué comparar): no se pasa `traida` y queda "revisar" como cualquier NP sin marca
  const sin = await correr([{ id: "c1", name: "SANTA RITA", zomatik_codigo: null }])
  assert.equal(sin.f.h.ajustes[0].traida, undefined)
  assert.equal(sin.b.db.zomatik_np_ajustes[0].estado, "revisar")
  assert.match(sin.b.db.zomatik_np_ajustes[0].mensaje, /marca del sistema/)
  assert.equal(grabar(sin.nav).length, 0)
  // Otro cliente en Zomatik: tampoco se toca
  const otro = await correr([{ id: "c1", name: "SANTA RITA", zomatik_codigo: 24644 }])
  assert.equal(otro.b.db.zomatik_np_ajustes[0].estado, "revisar")
  assert.equal(grabar(otro.nav).length, 0)
})

// ===========================================================================
// Editar la NP cuando el pedido cambia de m³ (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md, 3 y 9)
// ===========================================================================

const entradaEd = (extra = {}) => ({ npId: "np1", pedidoId: PED, despachado: 0, m3Uso: 9, usosDelPedido: [uso("u1", "np1", 8)], usosSaldo: [], remitido: 0, ...extra })

test("edición, cuánto (3.2): sin despachos 9; con 5 remitidos y el pedido en 10 → 10; achica a 6 con 7 despachados → 7", () => {
  assert.deepEqual(A.objetivoEdicion(entradaEd()), { ok: true, m3_objetivo: 9, m3_despachado: 0 })
  assert.equal(A.objetivoEdicion(entradaEd({ m3Uso: 10, despachado: 5, remitido: 5 })).m3_objetivo, 10)
  assert.deepEqual(A.objetivoEdicion(entradaEd({ m3Uso: 6, despachado: 7, usosDelPedido: [uso("u1", "np1", 9)] })), { ok: true, m3_objetivo: 7, m3_despachado: 7 })
})

test("edición, cuánto: un uso desvinculado que despachó 2 (de este pedido o de otro) → +2; lo que reserva otro pedido activo, también", () => {
  const propio = entradaEd({ m3Uso: 6, despachado: 2, usosDelPedido: [uso("u0", "np1", 4, { activo: false, despachado_fijo: 2 }), uso("u1", "np1", 4, { dia: 2 })] })
  assert.equal(A.objetivoEdicion(propio).m3_objetivo, 8)
  const deOtro = entradaEd({ usosSaldo: [{ id: "u9", np_id: "np1", m3: 5, activo: false, created_at: "2026-11-01T09:00:00Z", despachado_fijo: 2, pedido: { id: OTRO, status: "completed", dispatched_m3: 2 } }] })
  assert.equal(A.objetivoEdicion(deOtro).m3_objetivo, 11)
  const otroActivo = entradaEd({ usosSaldo: [{ id: "u9", np_id: "np1", m3: 5, activo: true, created_at: "2026-11-01T09:00:00Z", despachado_fijo: null, pedido: { id: OTRO, status: "active", dispatched_m3: 0 } }] })
  assert.equal(A.objetivoEdicion(otroActivo).m3_objetivo, 14)
})

test("edición, pisos: menos de lo remitido contra la NP o 0 m³ → no se toca (revisar)", () => {
  const r = A.objetivoEdicion(entradaEd({ m3Uso: 6, remitido: 7 }))
  assert.deepEqual([r.ok, r.m3_objetivo], [false, 6])
  assert.equal(r.mensaje, "La NP quedaría en 6 m³ y ya se remitieron 7 m³ contra ella. No se tocó: revisala.")
  assert.equal(A.objetivoEdicion(entradaEd({ m3Uso: 0 })).ok, false)
})

test("edición, marca: ASCII, con el número de la NP y la vuelta (k)", () => {
  assert.equal(A.marcaEdicion(PED, { numero: "NP 0001-00001194" }, 1), "Sistema Rebucret - pedido 1a2b3c4d - edicion NP 0001-00001194 - 1")
  assert.equal(A.marcaEdicion(PED, { numero: "NP 0001-00001194" }, 2), "Sistema Rebucret - pedido 1a2b3c4d - edicion NP 0001-00001194 - 2")
  assert.equal(A.marcaEdicion(PED, { numero: null, n: 3 }, 1), "Sistema Rebucret - pedido 1a2b3c4d - edicion NP 3 - 1")
  assert.match(A.marcaEdicion(PED, { numero: "NP·0001-00001194" }, 1), /^[\x20-\x7e]+$/)
})

test("edición, NP editable (3.1): cada condición, una por una", () => {
  const np = { tipo: "nueva", marca: MARCA_NP, estado: "ok", zomatik_codigo: 157704, sucursal: "18", paso: "autorizada", saldo_decision: null }
  const base = { llave: true, np, otroPedidoActivo: false, ajustes: [] }
  const ve = (extra) => A.npEditable({ ...base, ...extra })
  assert.deepEqual(ve({}), { editable: true, espera: false, motivo: null })
  assert.equal(ve({ llave: false }).editable, false)
  assert.equal(ve({ np: { ...np, tipo: "proyecto" } }).editable, false)
  assert.equal(ve({ np: { ...np, marca: "Traida de Zomatik - NP 0001-00001195" } }).editable, false)
  assert.equal(ve({ np: { ...np, marca: "A mano - NP 0001-00001195" } }).editable, false)
  for (const x of [{ estado: "revisar" }, { estado: "error" }, { zomatik_codigo: null }, { sucursal: "17" }, { sucursal: null }, { paso: "autorizar_revisar" }]) assert.equal(ve({ np: { ...np, ...x } }).editable, false, JSON.stringify(x))
  // generando: la edición espera (cuenta como editable)
  assert.deepEqual(ve({ np: { ...np, estado: "generando", zomatik_codigo: null } }), { editable: true, espera: true, motivo: A.MSJ_EDICION_ESPERA_NP })
  assert.equal(ve({ np: { ...np, saldo_decision: "devolver" } }).editable, false)
  assert.equal(ve({ np: { ...np, saldo_decision: "cerrada" } }).editable, false)
  assert.equal(ve({ otroPedidoActivo: true }).editable, false)
  // factura conocida (de cualquier origen) o una edición que ya no se pudo
  assert.equal(ve({ ajustes: [{ origen: "finalizar", estado: "revisar", tipo: "devol", con_factura: true }] }).editable, false)
  assert.equal(ve({ ajustes: [{ origen: "pedido", estado: "nada", tipo: "adicional", con_factura: false }] }).editable, false)
  assert.equal(ve({ ajustes: [{ origen: "pedido", estado: "a_mano", tipo: "adicional", con_factura: null }] }).editable, false)
  // lo que no frena: una edición ok, una anulada, un ajuste sin factura
  assert.equal(ve({ ajustes: [{ origen: "pedido", estado: "ok", tipo: "editar", con_factura: false }, { origen: "pedido", estado: "anulado", tipo: "editar", con_factura: null }, { origen: "finalizar", estado: "ok", tipo: "editar", con_factura: false }] }).editable, true)
})

/** Una fila de edición (origen 'pedido') en la base simulada. */
const edicionFila = (extra = {}) => ajusteFila({ id: "ed-1", marca: "Sistema Rebucret - pedido 1a2b3c4d - edicion NP2 0001-00002090 - 1", origen: "pedido", tipo: "editar", m3_np: 60, m3_objetivo: 62, m3_uso_objetivo: 62, m3_despachado: 0, estado: "ok", paso: "ok", ...extra })

test("edición y ajuste: con una edición 'ok' del mismo pedido y NP, Finalizar arma igual el ajuste (no choca) y sale como siempre", async () => {
  const b = santaRita()
  b.db.zomatik_np_ajustes = [edicionFila()]
  const f = robots()
  const aj = await finalizar(b)
  assert.equal(aj.creados, 1)
  assert.deepEqual(aj.ajustes.map((x) => x.estado), ["pendiente"]) // solo el de 'finalizar'
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])
  const fin = b.db.zomatik_np_ajustes.find((x) => x.origen === "finalizar")
  assert.deepEqual([fin.estado, fin.m3_objetivo], ["ok", 40])
  assert.equal(b.db.zomatik_np_ajustes.find((x) => x.id === "ed-1").estado, "ok") // la edición no se toca
})

test("edición y ajuste: Finalizar anula la edición pendiente (no fija) del pedido; una fija la espera el ajuste (y el remito)", async () => {
  const b = santaRita()
  b.db.zomatik_np_ajustes = [edicionFila({ estado: "pendiente", paso: null })]
  await finalizar(b)
  const e = b.db.zomatik_np_ajustes.find((x) => x.id === "ed-1")
  assert.deepEqual([e.estado, e.mensaje], ["anulado", A.MSJ_EDICION_LO_DEJA_EL_AJUSTE])
  // una fija (cortada en el Grabar), con la llave de la edición prendida: el ajuste espera, sin abrir Zomatik, y el remito también
  const c = santaRita({ config: { editar_activo: true } })
  c.db.zomatik_np_ajustes = [edicionFila({ estado: "pendiente", paso: "grabar_np" })]
  const f = robots()
  await finalizar(c)
  assert.equal(c.db.zomatik_np_ajustes.find((x) => x.id === "ed-1").estado, "pendiente")
  await procesar(c, f)
  const fin = c.db.zomatik_np_ajustes.find((x) => x.origen === "finalizar")
  assert.deepEqual([fin.estado, fin.mensaje], ["pendiente", A.MSJ_AJUSTE_ESPERA_EDICION])
  assert.deepEqual([f.h.ajustes.length, f.h.of.length, f.h.remito.length], [0, 0, 0])
  assert.equal(c.db.zomatik_remitos[0].paso, "esperando_ajuste")
  // esperar no es un intento (M-1): el ajuste sigue con los intentos que tenía
  assert.equal(fin.intentos, 0)
  // I-1: una edición en revisar/error (con las dos llaves prendidas) no se espera: el ajuste sigue y el remito sale
  const r = santaRita({ config: { editar_activo: true } })
  r.db.zomatik_np_ajustes = [edicionFila({ estado: "revisar", paso: "verificar_np" })]
  const h = robots()
  await finalizar(r)
  await procesar(r, h)
  assert.deepEqual(h.h.orden, ["ajuste", "of", "remito"])
  assert.equal(r.db.zomatik_np_ajustes.find((x) => x.origen === "finalizar").estado, "ok")
  // con la llave de la edición apagada nadie termina esa edición: el ajuste no la espera y el remito sale
  const d = santaRita({ config: { editar_activo: false } })
  d.db.zomatik_np_ajustes = [edicionFila({ estado: "revisar", paso: "verificar_np" })]
  const g = robots()
  await finalizar(d)
  await procesar(d, g)
  assert.deepEqual(g.h.orden, ["ajuste", "of", "remito"])
  assert.equal(d.db.zomatik_np_ajustes.find((x) => x.origen === "finalizar").estado, "ok")
})

test("montos: 'el total no cerró' llega a la fila del ajuste y a la pantalla SIN montos; los totales, solo en Actividad y el mail", async () => {
  // el robot de verdad: Zomatik graba 40 pero el total del listado no queda en proporción
  const z = zomatikAjuste()
  const nav = navFalso(z.rutas.map((r) => (r[1].source.includes("enviado") ? [r[0], r[1], ({ suc }) => conSuc(suc, `<table>${filaListado(COD, "NP 0001-00001176", z.estado.grabados.length ? "$ 4.100.000" : pesos(60 * PRECIO))}</table>`)] : r)))
  const r = await R.ajustarCantidadNp(nav, datosAj(), opts())
  assert.deepEqual([r.estado, r.totalAntes, r.totalDespues], ["revisar", 6_000_000, 4_100_000])
  assert.equal(r.mensaje, "Zomatik grabó la NP en 40 m³ pero el total no cerró: revisala.")
  assert.doesNotMatch(r.mensaje, /\$|\d{4,}|\d\.\d{3}/)
  // en el servidor: el mensaje de la fila sin montos; Actividad y el mail con los totales
  const b = santaRita()
  const f = robots({ ajuste: { ...r } })
  await finalizar(b)
  await procesar(b, f)
  const a = b.db.zomatik_np_ajustes[0]
  assert.equal(a.estado, "revisar")
  assert.doesNotMatch(a.mensaje, /\$/)
  const act = b.db.activity_log.find((x) => x.details?.["Qué pasó"] === "El ajuste de la NP no salió")
  assert.deepEqual([act.details["Total antes"], act.details["Total después"]], ["$ 6.000.000", "$ 4.100.000"])
  assert.ok(f.h.errores[0][1].includes("Total después: $ 4.100.000"))
  // el remito que espera tampoco lleva montos
  assert.doesNotMatch(b.db.zomatik_remitos[0].mensaje || "", /\$/)
  assert.doesNotMatch(JSON.stringify((await AS.estadoAjustes([PED], b.sb)).porPedido), /\$/)
})

test("edición y ajuste: 'Remitir sin ajustar' y el estado del ajuste ignoran las ediciones; zomatik_ajuste_aplicar rechaza una fila 'pedido'", async () => {
  const b = santaRita()
  b.db.zomatik_np_ajustes = [edicionFila({ estado: "revisar", paso: "leer_np", mensaje: "La NP cambió en Zomatik" })]
  assert.match((await AS.remitirSinAjustar(PED, "Juan Oreguy", { motivo: "la arreglé" }, b.sb)).error, /No hay un ajuste trabado/)
  assert.deepEqual((await AS.estadoAjustes([PED], b.sb)).porPedido, {})
  b.db.zomatik_np_ajustes[0].estado = "generando"
  assert.deepEqual((await b.sb.rpc("zomatik_ajuste_aplicar", { p_id: "ed-1" })).data, { error: "No es un ajuste al finalizar." })
  assert.equal(b.db.zomatik_np[0].m3, 60)
})

test("edición y ajuste: sin la migración de la edición (42703 en `origen`), el ajuste al finalizar anda como hoy (lee sin el filtro)", async () => {
  const b = baseFalsa({ ...santaRita().db, zomatik_np_ajustes: [] }, { sinMigracionEdicion: true })
  const f = robots()
  const aj = await finalizar(b)
  assert.deepEqual([aj.aplica, aj.creados, aj.pendientes], [true, 1, 1])
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])
  assert.equal(b.db.zomatik_np_ajustes[0].estado, "ok")
  assert.equal(b.db.zomatik_np_ajustes[0].origen, undefined)
  assert.equal((await AS.estadoAjustes([PED], b.sb)).porPedido[PED].length, 1)
})

// ===========================================================================
// 30/11 · La NP con factura no frena (docs/specs/2026-11-30-np-sin-abiertas.md, 6)
// ===========================================================================

const NP9001 = { ...NP1, id: "np9001", n: 1, m3: 46, numero: "NP2 0001-00009001", zomatik_codigo: 990010, scheduled_dispatch_id: null, marca: "Traida de Zomatik - NP2 0001-00009001" }
const NP9002 = { ...NP1, id: "np9002", n: 2, m3: 4, numero: "NP2 0001-00009002", zomatik_codigo: 990002, marca: N.marcaNp(PED, 2) }
const usoDe = (id, np_id, m3, extra = {}) => ({ id, np_id, scheduled_dispatch_id: PED, m3, activo: true, created_at: `2026-11-30T1${id.replace(/\D/g, "")}:00:00Z`, despachado_fijo: null, ...extra })
const FACTURA_9001 = { estado: "con_factura", mensaje: null, paso: "leer_factura", leido: 46, facturaTexto: "la NP tiene la factura F2 0001-00009003", facturaNumero: "F2 0001-00009003" }
/** Caso demo (30/11, datos inventados): pedido de 50 con la 9001 (traída, 46, con factura) y, si `adicional`, la 9002 (4); despachados 38,5. */
function casoDemo({ adicional = true, m3s = [8, 8, 8, 8, 6.5] } = {}) {
  const b = santaRita({ nps: adicional ? [NP9001, NP9002] : [NP9001], usos: [usoDe("u1", "np9001", 46), ...(adicional ? [usoDe("u2", "np9002", 4)] : [])], despachos: m3s.map((m, i) => despacho(`d${i + 1}`, m)) })
  b.db.scheduled_dispatches[0].clients.name = "CLIENTE DEMO"
  b.db.clients = [{ id: "c1", name: "CLIENTE DEMO", zomatik_codigo: 90001 }]
  return b
}

test("30/11, caso demo completo: la 9001 con factura no frena (46 sin tocar, saldo 7,5) y la 9002 sin uso tampoco; RM2 por 38,5", async () => {
  const b = casoDemo()
  const f = robots({ ajuste: FACTURA_9001 })
  const errores = []
  await finalizar(b, { avisar: async (_s, t, l) => (errores.push([t, l]), { enviado: true }) })
  const de = (id) => b.db.zomatik_np_ajustes.find((x) => x.np_id === id)
  assert.deepEqual([de("np9001").estado, de("np9001").m3_objetivo, de("np9002").estado, de("np9002").paso], ["pendiente", 38.5, "revisar", "np_sin_uso"])
  // el mail de la sin uso no dice que el remito espera
  assert.equal(errores.length, 1)
  assert.ok(errores[0][1].includes("El remito no espera por esta NP."))
  assert.ok(!errores[0][1].some((l) => /El remito del pedido espera/.test(l)))
  await procesar(b, f)
  assert.deepEqual(f.h.orden, ["ajuste", "of", "remito"])
  assert.deepEqual([f.h.of[0].m3, f.h.remito[0].m3, f.h.remito[0].npCodigo, f.h.remito[0].pendienteEsperado], [38.5, 38.5, 990010, 46])
  assert.equal(b.db.zomatik_remitos[0].estado, "ok")
  assert.deepEqual([de("np9001").estado, de("np9001").paso, de("np9001").mensaje], ["nada", "saldo_con_factura", "La NP tiene factura (F2 0001-00009003): se remite lo despachado y quedan 7,5 m³ de saldo."])
  const np = b.db.zomatik_np.find((x) => x.id === "np9001")
  assert.deepEqual([np.m3, np.saldo_decision, np.saldo_mensaje, b.db.zomatik_np_uso[0].m3], [46, null, "Con factura F2 0001-00009003: se despacharon 38,5 de 46.", 46])
  assert.equal(f.h.juan.length, 1)
  assert.equal(f.h.errores.length, 0)
  assert.equal(b.db.zomatik_np.find((x) => x.id === "np9002").m3, 4) // la sin uso no se toca
  // En «NP con saldo», con 7,5
  const usos = b.db.zomatik_np_uso.map((u) => ({ ...u, pedido: b.db.scheduled_dispatches.find((p) => p.id === u.scheduled_dispatch_id) || null }))
  assert.deepEqual(N.saldoNp({ id: "np9001", m3: 46 }, usos), { libre: 7.5, comprometido: 38.5, conPedidoActivo: false })
  const { npsConSaldo } = await import("../zomatik/np-servidor.ts")
  for (const x of b.db.zomatik_np) x.fecha = HOY
  assert.deepEqual((await npsConSaldo({ sb: b.sb })).map((x) => [x.numero, x.libre]).sort(), [["NP2 0001-00009001", 7.5], ["NP2 0001-00009002", 4]])
  // El chip muestra el RM2, los 7,5 y que hay una NP sin uso
  const c = chipRemito(b.db.zomatik_remitos, b.db.zomatik_np_ajustes.map((x) => ({ ...x, numero: b.db.zomatik_np.find((n) => n.id === x.np_id).numero })))
  assert.equal(c.texto, "RM2 …2761 ✓ · quedan 7,5 m³ · NP sin uso")
  assert.equal(c.clase, "aviso")
  assert.match(c.titulo, /NP2 0001-00009001 con factura, quedan 7,5 m³/)
  assert.doesNotMatch(c.titulo, /sin cambios/)
})

test("30/11, el saldo que quedó: un pedido de 5 espera 7,5 pendientes y deja 2,5; uno de 7,5 da 'nada' sin saldo", async () => {
  for (const [m3, sobra] of [[5, 2.5], [7.5, 0]]) {
    const b = casoDemo({ adicional: false })
    const f = robots({ ajuste: FACTURA_9001 })
    await finalizar(b)
    await procesar(b, f)
    const OTRO2 = "7e7e7e7e-0000-4000-8000-000000000009"
    b.db.scheduled_dispatches.push({ id: OTRO2, plant_id: CAN, status: "completed", dispatched_m3: m3, clients: { name: "CLIENTE DEMO" }, construction_sites: { name: "LOTE 12", address: null, localidad: "CANNING" } })
    b.db.zomatik_np_uso.push({ id: "u9", np_id: "np9001", scheduled_dispatch_id: OTRO2, m3, activo: true, created_at: "2026-12-01T10:00:00Z", despachado_fijo: null })
    b.db.dispatches.push(despacho("d91", m3, { scheduled_dispatch_id: OTRO2 }))
    await S.prepararRemitos(OTRO2, HOY, "test", b.sb)
    await AS.prepararAjustes(OTRO2, "test", b.sb)
    await procesar(b, f)
    const a = b.db.zomatik_np_ajustes.find((x) => x.scheduled_dispatch_id === OTRO2)
    assert.equal(a.estado, "nada")
    assert.deepEqual([f.h.remito[1].m3, f.h.remito[1].pendienteEsperado], [m3, 7.5])
    const usos = b.db.zomatik_np_uso.map((u) => ({ ...u, pedido: b.db.scheduled_dispatches.find((p) => p.id === u.scheduled_dispatch_id) || null }))
    assert.equal(N.saldoNp({ id: "np9001", m3: 46 }, usos).libre, sobra)
    assert.equal(b.db.zomatik_np.find((x) => x.id === "np9001").m3, 46)
    assert.equal(f.h.ajustes.length, sobra ? 2 : 1) // justo: ni se abre Zomatik
  }
})

test("30/11, el saldo de la NP con factura se marca «pendiente» solo si queda libre y ningún pedido activo la usa", async () => {
  // otro pedido activo también la usa: no queda pendiente en «NP con saldo»
  const b = casoDemo({ adicional: false })
  b.db.scheduled_dispatches.push({ id: OTRO, plant_id: CAN, status: "active", dispatched_m3: 0 })
  b.db.zomatik_np_uso.push(usoDe("u9", "np9001", 2, { scheduled_dispatch_id: OTRO }))
  b.db.zomatik_np[0].m3 = 48
  const f = robots({ ajuste: { ...FACTURA_9001, leido: 48 } })
  await finalizar(b)
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_np_ajustes[0].estado, b.db.zomatik_np_ajustes[0].paso, f.h.remito.length], ["nada", "saldo_con_factura", 1])
  assert.deepEqual([b.db.zomatik_np[0].saldo_desde ?? null, b.db.zomatik_np[0].saldo_mensaje ?? null], [null, null])
  // mientras se leía Zomatik algo se llevó el libre (0): tampoco
  const c = casoDemo({ adicional: false })
  const g = robots({ ajuste: () => {
    c.db.zomatik_np_uso.push(usoDe("u8", "np9001", 7.5, { scheduled_dispatch_id: OTRO, activo: false, despachado_fijo: 7.5 }))
    return FACTURA_9001
  } })
  await finalizar(c)
  await procesar(c, g)
  assert.equal(c.db.zomatik_np_ajustes[0].paso, "saldo_con_factura")
  assert.deepEqual([c.db.zomatik_np[0].saldo_desde ?? null, c.db.zomatik_np[0].saldo_mensaje ?? null], [null, null])
  // con la decisión ya tomada no se pisa
  const d = casoDemo({ adicional: false })
  const h = robots({ ajuste: () => ((d.db.zomatik_np[0].saldo_decision = "devolver"), FACTURA_9001) })
  await finalizar(d)
  await procesar(d, h)
  assert.equal(d.db.zomatik_np[0].saldo_desde ?? null, null)
})

test("30/11, con factura: solo cambia la fibra (los m³ justos) → 'nada', sale y sin mail a Juan; se despachó de más → a mano, como siempre", async () => {
  const b = casoDemo({ adicional: false, m3s: [8, 8, 8, 8, 8, 6] })
  Object.assign(b.db.zomatik_np_config[0], { fibra_articulo: 10099016 })
  Object.assign(b.db.zomatik_np[0], { fibra_kg: 46, fibra_aviso_at: null })
  b.db.scheduled_dispatches[0].fiber_kg_per_m3 = 2
  b.db.zomatik_articulos.push({ codigo: 10099016, nombre: "MACRO FIBRA" })
  const f = robots({ ajuste: FACTURA_9001 })
  await finalizar(b)
  Object.assign(b.db.zomatik_np_ajustes[0], { estado: "pendiente", proximo_intento: new Date(Date.now() - 1000).toISOString() }) // los m³ ya estaban: lo reabre solo la fibra
  for (const d of b.db.dispatches) d.dispatch_materials = [{ quantity: d.quantity_m3 * 2, materials: { tipo: "fibra" } }]
  await procesar(b, f)
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.tipo, a.con_factura, a.mensaje], ["nada", "nada", true, A.MSJ_FACTURA_FIBRA])
  assert.equal(f.h.juan.length, 0)
  assert.equal(f.h.remito.length, 1)
  assert.equal(b.db.zomatik_np[0].saldo_desde, undefined)
  assert.ok(b.db.zomatik_np[0].fibra_aviso_at) // Bautista se entera de la fibra, una vez por NP
  // de más
  const c = casoDemo({ adicional: false, m3s: [8, 8, 8, 8, 8, 6.4] })
  const g = robots({ ajuste: FACTURA_9001 })
  await finalizar(c)
  await procesar(c, g)
  assert.deepEqual([c.db.zomatik_np_ajustes[0].estado, c.db.zomatik_np_ajustes[0].paso], ["revisar", "adicional_a_mano"])
  assert.equal(g.h.remito.length, 0)
})

test("30/11, plan: NP traída en 0 m³ → 'nada' (queda con su saldo, sin np_sin_uso); la del sistema, como siempre", () => {
  const e = entrada({ despachos: desp([8]), usosDelPedido: [uso("u1", "np1", 10), uso("u2", "np2", 5, { dia: 2 })], nps: [npA("np1", 10), npA("np2", 5, { n: 2, marca: "Traida de Zomatik - NP2 0001-00002091" })], remitidoPorNp: { np1: 8 } })
  assert.deepEqual(A.planificarAjuste(e).map((x) => [x.np_id, x.estado, x.paso ?? null]), [["np1", "pendiente", null], ["np2", "nada", null]])
  e.nps[1].marca = N.marcaNp(PED, 2)
  assert.deepEqual(A.planificarAjuste(e).map((x) => [x.np_id, x.estado, x.paso ?? null]), [["np1", "pendiente", null], ["np2", "revisar", "np_sin_uso"]])
})

test("30/11, «Dejar el saldo y remitir»: en devol_a_mano sí (NP y uso sin tocar, con control del pendiente); en otro paso, no", async () => {
  const b = trabadaConFactura()
  const f = robots()
  await finalizar(b)
  await procesar(b, f)
  assert.equal(f.h.remito.length, 0)
  assert.deepEqual(await AS.remitirSinAjustar(PED, "VENDEDOR DEMO", { motivo: "queda para otro pedido", dejarSaldo: true }, b.sb), { ok: true })
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.paso, a.con_factura, a.resuelto_por, a.resuelto_motivo], ["nada", "saldo_con_factura", true, "VENDEDOR DEMO", "queda para otro pedido"])
  assert.equal(a.mensaje, "La NP tiene factura (F2 0001-00002455): se remite lo despachado y quedan 20 m³ de saldo.")
  assert.deepEqual([b.db.zomatik_np[0].m3, b.db.zomatik_np_uso[0].m3, b.db.zomatik_np[0].saldo_mensaje], [60, 60, "Con factura F2 0001-00002455: se despacharon 40 de 60."])
  assert.ok(b.db.activity_log.some((x) => x.details.Motivo === "queda para otro pedido"))
  await procesar(b, f)
  assert.deepEqual([f.h.remito[0].m3, f.h.remito[0].pendienteEsperado], [40, 60])
  // otra vez, o en un ajuste que no espera la devolución: no
  assert.equal((await AS.remitirSinAjustar(PED, "VENDEDOR DEMO", { motivo: "queda para otro", dejarSaldo: true }, b.sb)).ok, false)
  for (const paso of ["adicional_a_mano", "np_sin_uso", "leer_factura"]) {
    const c = trabadaConFactura()
    c.db.zomatik_np_ajustes[0].paso = paso
    const r = await AS.remitirSinAjustar(PED, "VENDEDOR DEMO", { motivo: "queda para otro", dejarSaldo: true }, c.sb)
    assert.equal(r.ok, false, paso)
    assert.equal(c.db.zomatik_np_ajustes[0].estado, "revisar")
  }
})

test("30/11, DEVOL hecha en Zomatik sin avisar y «Dejar el saldo»: el remito frena por el pendiente (no sale a ciegas)", async () => {
  const b = trabadaConFactura()
  const f = robots()
  f.dep.robot.generarRemito = async (_n, d) => (f.h.remito.push(d), Math.abs(d.pendienteEsperado - 40) > 0.001 ? { estado: "revisar", mensaje: `${A.MSJ_NP_NO_AJUSTADA}: Zomatik dice 40 m³ pendientes y el sistema esperaba ${d.pendienteEsperado}. No se grabó el remito.`, paso: "continuar_remito" } : { estado: "ok", mensaje: null, numero: "RM2 0099-00002761", codigo: 1, paso: "verificar_remito" })
  await finalizar(b)
  await AS.remitirSinAjustar(PED, "VENDEDOR DEMO", { motivo: "queda para otro pedido", dejarSaldo: true }, b.sb)
  await procesar(b, f)
  assert.equal(f.h.remito[0].pendienteEsperado, 60)
  assert.equal(b.db.zomatik_remitos[0].estado, "revisar")
  assert.match(b.db.zomatik_remitos[0].mensaje, /^La NP no quedó ajustada/)
})

test("30/11, la factura se lee de factura_texto solo si está al principio con su número", () => {
  assert.equal(A.facturaDeTexto("F2 0001-00009003 · la NP tiene la factura F2 0001-00009003"), "F2 0001-00009003")
  assert.equal(A.facturaDeTexto("FA 0003-00012345"), "FA 0003-00012345")
  assert.equal(A.facturaDeTexto("la NP no tiene el botón Grabar"), null)
  assert.equal(A.facturaDeTexto(null), null)
  assert.equal(A.msjSaldoFacturada(38.5, 46, null), "Con factura: se despacharon 38,5 de 46.")
})

// ===========================================================================
// 30/11 · La NP adicional, recién cuando hace falta (docs/specs/2026-11-30-np-sin-abiertas.md, 4.4 y 4.5)
// ===========================================================================

const ND = await import("../zomatik/np-diferida-servidor.ts")
/** Pedido de 50 que usa la 9001 (46, traída) con la NP automática prendida. */
function diferida({ m3s, status = "completed", quantity_m3 = 50, ajustar = true } = {}) {
  const b = casoDemo({ adicional: false, m3s })
  Object.assign(b.db.zomatik_np_config[0], { ajustar_activo: ajustar })
  Object.assign(b.db.scheduled_dispatches[0], { status, quantity_m3, client_id: "c1", formula_id: "f1", scheduled_arrival_time: ahora(), created_at: "2026-11-30T09:00:00Z", created_by: "VENDEDOR DEMO" })
  Object.assign(b.db, { plants: [{ id: CAN, name: "Canning" }], app_users: [{ id: "u-vend", name: "VENDEDOR DEMO", active: true }], zomatik_np_pedido: [], zomatik_np_excepciones: [] })
  return b
}
/** El robot generó la adicional (lo que deja procesarNp) y devuelve lo que pasa a `continuarRemitos`. */
function generada(b) {
  const np = b.db.zomatik_np.find((x) => x.es_adicional && x.estado !== "anulada")
  Object.assign(np, { estado: "ok", paso: "autorizada", numero: "NP2 0001-00009004", zomatik_codigo: 990004, sucursal: "18" })
  return [{ id: np.id, estado: "ok", mensaje: null, numero: np.numero }]
}

test("30/11 completo en 50 con la adicional sin salir: 'Remitir' no arma remitos ni ajustes; cuando está, salen los dos (46 + 4, el camión partido)", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 8, 2] })
  const f = robots()
  const r = await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  assert.deepEqual([r.espera, r.prep, r.ajuste], ["Esperando la NP adicional (4 m³).", { activo: true, creados: 0, problemas: [] }, null])
  assert.deepEqual([b.db.zomatik_remitos.length, b.db.zomatik_np_ajustes.length], [0, 0])
  assert.deepEqual(b.db.zomatik_np.slice(1).map((x) => [x.m3, x.estado, x.vendedor_usuario_id]), [[4, "pendiente", "u-vend"]])
  // la pasada de la noche tampoco arma nada a medias
  await S.pasadaZ1("sistema", { sb: b.sb, avisar: async () => ({ enviado: true }) })
  assert.deepEqual([b.db.zomatik_remitos.length, b.db.zomatik_np_ajustes.length, b.db.zomatik_np.length], [0, 0, 2])
  // sale la adicional: se arman los remitos y los ajustes, y sale todo
  assert.deepEqual(await ND.continuarRemitos(generada(b), "sistema", b.sb), [PED])
  assert.deepEqual(b.db.zomatik_remitos.map((x) => [x.np_id, x.m3]).sort(), [["np-2", 4], ["np9001", 46]])
  assert.deepEqual(b.db.zomatik_np_ajustes.map((x) => x.estado), ["nada", "nada"])
  await procesar(b, f)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.estado), ["ok", "ok"])
  assert.equal(f.h.ajustes.length, 0)
  // una NP que no es de un pedido completo con ajena (o que no quedó ok) no arma nada
  assert.deepEqual(await ND.continuarRemitos([{ id: "np-2", estado: "error", mensaje: "x" }, { id: "zz", estado: "ok", mensaje: null }], "sistema", b.sb), [])
})

test("30/11 finalizado en 47,5: UNA adicional por 1,5; con 38,5, ninguna", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 7.5] })
  assert.equal((await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)).espera, "Esperando la NP adicional (1,5 m³).")
  assert.deepEqual(b.db.zomatik_np.slice(1).map((x) => x.m3), [1.5])
  await ND.continuarRemitos(generada(b), "sistema", b.sb)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.m3).sort((x, y) => x - y), [1.5, 46])
  const c = diferida({ m3s: [8, 8, 8, 8, 6.5] })
  const r = await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", c.sb)
  assert.equal(r.espera, null)
  assert.deepEqual([c.db.zomatik_np.length, c.db.zomatik_remitos.map((x) => x.m3), c.db.zomatik_np_ajustes.map((x) => x.estado)], [1, [38.5], ["pendiente"]])
})

test("30/11 el gate ESPERA (nunca libre) si el remito ya estaba armado y falta la adicional; ningún ajuste queda en revisar", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 8, 2], status: "active" })
  const f = robots()
  await S.prepararRemitos(PED, HOY, "OPERARIO DEMO", b.sb) // activo: entra lo que cabe en la 9001
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.m3), [42])
  b.db.scheduled_dispatches[0].status = "completed"
  await procesar(b, f)
  assert.equal(f.h.of.length + f.h.remito.length, 0)
  assert.deepEqual([b.db.zomatik_remitos[0].estado, b.db.zomatik_remitos[0].paso, b.db.zomatik_remitos[0].mensaje], ["pendiente", "esperando_ajuste", "Esperando la NP adicional (4 m³)."])
  assert.equal(b.db.zomatik_np_ajustes.length, 0)
  // la adicional quedó en error: el remito dice qué hacer
  Object.assign(b.db.zomatik_np[1], { estado: "error", mensaje: "El artículo no tiene precio en la lista de Zomatik" })
  b.db.zomatik_remitos[0].proximo_intento = new Date(Date.now() - 1000).toISOString()
  await procesar(b, f)
  assert.equal(b.db.zomatik_remitos[0].mensaje, "La NP adicional no salió: El artículo no tiene precio en la lista de Zomatik. Corregila y tocá «Generar NP ahora».")
  await ND.continuarRemitos(generada(b), "sistema", b.sb)
  b.db.zomatik_remitos.forEach((x) => (x.proximo_intento = new Date(Date.now() - 1000).toISOString()))
  await procesar(b, f)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.estado), b.db.zomatik_remitos.map(() => "ok"))
  assert.equal(b.db.zomatik_remitos.reduce((s, x) => s + x.m3, 0), 50)
  assert.ok(b.db.zomatik_np_ajustes.every((x) => x.estado !== "revisar"))
})

test("30/11 un ajuste ya armado espera la adicional sin gastar un intento (y no abre Zomatik)", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 6] })
  const f = robots()
  await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  Object.assign(b.db.zomatik_np_ajustes[0], { estado: "pendiente", proximo_intento: new Date(Date.now() - 1000).toISOString(), intentos: 2 })
  // después se suma un camión y la adicional está pendiente
  b.db.dispatches.push(despacho("d9", 3))
  b.db.scheduled_dispatches[0].dispatched_m3 = 49
  b.db.zomatik_np.push({ ...NP9001, id: "np-ad", n: 2, m3: 4, estado: "pendiente", es_adicional: true, numero: null, zomatik_codigo: null, scheduled_dispatch_id: PED, marca: N.marcaNp(PED, 2) })
  b.db.zomatik_np_uso.push(usoDe("u2", "np-ad", 4))
  await procesar(b, f)
  const a = b.db.zomatik_np_ajustes[0]
  assert.deepEqual([a.estado, a.mensaje, a.intentos, f.h.navAjuste.length], ["pendiente", "Esperando la NP adicional (4 m³).", 2, 0])
})

test("30/11 pedido activo de varios días: sale lo que entra y el resto al día siguiente, sin repetir despachos", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 8], status: "active" })
  const r = await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  assert.equal(r.espera, null)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.m3), [40])
  assert.equal(r.prep.problemas.length, 1)
  assert.match(r.prep.problemas[0], /supera lo que le queda a la NP\. Esperando la NP adicional \(4 m³\)\.$/)
  generada(b)
  await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  assert.equal(b.db.zomatik_remitos.reduce((s, x) => s + x.m3, 0), 48)
  const por = {}
  for (const l of b.db.zomatik_remito_despachos) por[l.dispatch_id] = (por[l.dispatch_id] || 0) + Number(l.m3)
  assert.deepEqual(Object.values(por), [8, 8, 8, 8, 8, 8])
})

test("30/11 sin NP ajena, 'Remitir' hace lo de siempre; si la base falla, tira y no se arma nada", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 8, 2] })
  b.db.zomatik_np[0].scheduled_dispatch_id = PED
  const r = await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  assert.equal(r.espera, null)
  assert.match(r.prep.problemas[0], /generá una NP adicional antes de remitir\.$/)
  assert.equal(b.db.zomatik_np.length, 1)
  let romper = false
  const c = santaRita({ fallar: (t) => romper && t === "zomatik_np_uso" })
  Object.assign(c.db, { plants: [{ id: CAN, name: "Canning" }] })
  romper = true
  await assert.rejects(ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", c.sb))
  assert.equal(c.db.zomatik_remitos.length, 0)
  // con la llave de remitir apagada no arma nada ni dice que espera
  const d = diferida({ m3s: [8, 8, 8, 8, 8, 8, 2] })
  d.db.zomatik_np_config[0].remitir_activo = false
  const x = await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", d.sb)
  assert.deepEqual([x.espera, x.prep.activo], [null, false])
})

test("30/11 el chip de la NP suma al título lo que falta, sin cambiar el texto", async () => {
  const { chipNp, textoDiferida } = await import("../zomatik/np-cliente.ts")
  const e = { activo: true, entra: true, cerrado: false, nps: [{ id: "x", n: 1, estado: "ok", paso: "autorizada", tipo: "nueva", m3: 46, m3_uso: 46, libre: 0, numero: "NP2 0001-00009001", mensaje: null }], diferida_m3: 4 }
  assert.equal(textoDiferida(e), "Faltan 4 m³: salen solos si se despachan más de 46.")
  const c = chipNp(e)
  assert.deepEqual([c.texto, c.clase], ["NP2 …9001 ✓", "ok"])
  assert.match(c.titulo, /\nFaltan 4 m³: salen solos si se despachan más de 46\.$/)
  assert.equal(textoDiferida({ ...e, diferida_m3: 0 }), null)
  assert.doesNotMatch(chipNp({ ...e, diferida_m3: 0 }).titulo, /Faltan/)
})

test("30/11 dispatched_m3 corrido (menos que los camiones): el ajuste y la adicional ven el mismo número", async () => {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 8, 2] })
  b.db.scheduled_dispatches[0].dispatched_m3 = 46
  assert.equal((await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)).espera, "Esperando la NP adicional (4 m³).")
  assert.deepEqual([b.db.zomatik_remitos.length, b.db.zomatik_np_ajustes.length], [0, 0])
  await ND.continuarRemitos(generada(b), "sistema", b.sb)
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.m3).sort((x, y) => x - y), [4, 46])
  assert.ok(b.db.zomatik_np_ajustes.every((x) => x.estado === "nada"))
})

/** El pedido completo con los despachos de hace `dias` días y la adicional en `estado`. */
async function trabado(dias, estado = "error") {
  const b = diferida({ m3s: [8, 8, 8, 8, 8, 8, 2] })
  await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  const t = new Date(Date.now() - dias * 86_400_000).toISOString()
  b.db.dispatches.forEach((d, i) => Object.assign(d, { created_at: new Date(Date.parse(t) + i * 1000).toISOString(), dispatch_date: t }))
  Object.assign(b.db.zomatik_np[1], { estado, mensaje: "Falta el precio", updated_at: t })
  return b
}

const fotoZ = (b) => JSON.stringify([b.db.zomatik_np, b.db.zomatik_np_uso, b.db.zomatik_remitos, b.db.zomatik_remito_despachos, b.db.zomatik_np_ajustes, b.db.activity_log])
const depNp = { navegador: async () => { throw new Error("no se tiene que abrir Zomatik") }, remitos: async () => false, avisar: async () => ({ enviado: true }), avisarError: async () => ({ enviado: true }) }
/** El último camión ya se remitió a mano: los demás están en un remito del sistema. */
function ultimoAMano(b) {
  b.db.zomatik_remitos = [{ id: "r-sis", tipo: "pedido", scheduled_dispatch_id: PED, np_id: "np9001", plant_id: CAN, fecha: HOY, marca: "m-sis", comprobante: "19", m3: 42, estado: "ok", of_estado: "ok", remito_estado: "ok", remito_numero: "RM2 0099-00002700" }]
  b.db.zomatik_remito_despachos = b.db.dispatches.slice(0, 5).map((d) => ({ remito_id: "r-sis", dispatch_id: d.id, m3: d.quantity_m3 }))
  return b
}

test("B1: fuera de la ventana (20 u 8 días), la noche y la pasada dejan 0 cambios, con la adicional en error, revisar, pendiente u ok recién", async () => {
  for (const dias of [20, 8]) for (const estado of ["error", "revisar", "ok"]) for (const recien of [false, true]) {
    const b = ultimoAMano(await trabado(dias, estado))
    if (estado === "ok") generada(b)
    if (recien) b.db.zomatik_np[1].updated_at = ahora()
    const f = robots()
    const antes = fotoZ(b)
    await S.pasadaZ1("sistema", { sb: b.sb, avisar: async () => ({ enviado: true }) })
    await ND.procesarYSeguir({ usuario: "sistema", inicio: Date.now(), sb: b.sb, dep: depNp, depZ1: f.dep })
    await procesar(b, f)
    assert.equal(fotoZ(b), antes, `${dias} ${estado} ${recien}`)
    assert.equal(f.h.of.length + f.h.remito.length + f.h.ajustes.length, 0)
  }
})

test("B1, escenario 2: «Está bien así» (revisada) sobre la adicional de un pedido de 20 días no remite nada de antes de los 7 días", async () => {
  const b = ultimoAMano(await trabado(20, "revisar"))
  const id = generada(b)[0].id
  const f = robots()
  const antes = fotoZ(b)
  const r = await ND.procesarYSeguir({ usuario: "x", inicio: Date.now(), ademas: [id], sb: b.sb, dep: depNp, depZ1: f.dep })
  assert.deepEqual([r.pedidos, fotoZ(b) === antes, f.h.remito.length], [[], true, 0])
  // con un despacho viejo y el resto de estos días NO está fuera de la ventana: sigue, y lo viejo no se remite (R1)
  const c = await trabado(1, "revisar")
  Object.assign(c.db.dispatches[0], { created_at: new Date(Date.now() - 9 * 86_400_000).toISOString(), dispatch_date: new Date(Date.now() - 9 * 86_400_000).toISOString() })
  const idc = generada(c)[0].id
  assert.deepEqual((await ND.procesarYSeguir({ usuario: "x", inicio: Date.now(), ademas: [idc], sb: c.sb, dep: depNp, depZ1: f.dep })).pedidos, [PED])
  assert.deepEqual([c.db.zomatik_remito_despachos.some((l) => l.dispatch_id === "d1"), c.db.zomatik_remito_despachos.length > 0], [false, true])
})

test("B1: «Remitir en Zomatik» en un pedido de 20 días hace lo de siempre (nada de antes de los 7 días, sin crear ni esperar una adicional)", async () => {
  const b = ultimoAMano(await trabado(20))
  const antes = JSON.stringify([b.db.zomatik_np, b.db.zomatik_np_uso, b.db.zomatik_remitos, b.db.zomatik_remito_despachos])
  const r = await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)
  assert.deepEqual([r.espera, r.prep.creados], [null, 0])
  assert.equal(JSON.stringify([b.db.zomatik_np, b.db.zomatik_np_uso, b.db.zomatik_remitos, b.db.zomatik_remito_despachos]), antes)
})

test("R1: 56 m³ con la ajena de 46, un camión de hace 10 días sin remito y seis de hoy: lo de hoy espera la adicional (10) y sale 40 + 8; la NP ajena no se agranda nunca", async () => {
  const armar = (ajustar) => {
    const b = diferida({ m3s: [8, 8, 8, 8, 8, 8, 8], quantity_m3: 56, ajustar })
    const t = new Date(Date.now() - 10 * 86_400_000).toISOString()
    Object.assign(b.db.dispatches[0], { created_at: t, dispatch_date: t })
    return b
  }
  const ajena = (b) => b.db.zomatik_np.find((x) => x.id === "np9001")
  const vistos = (b) => b.db.zomatik_remito_despachos.map((l) => l.dispatch_id)
  // ajuste apagado: salen 40 + 8
  const b = armar(false)
  const f = robots()
  assert.equal((await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", b.sb)).espera, "Esperando la NP adicional (10 m³).")
  assert.equal(b.db.zomatik_remitos.length, 0)
  assert.deepEqual(await ND.continuarRemitos(generada(b), "sistema", b.sb), [PED])
  assert.deepEqual(b.db.zomatik_remitos.map((x) => [x.np_id, x.m3]).sort(), [["np-2", 8], ["np9001", 40]])
  assert.ok(!vistos(b).includes("d1"))
  await procesar(b, f)
  assert.deepEqual([b.db.zomatik_remitos.map((x) => x.estado), ajena(b).m3, f.h.ajustes.length], [["ok", "ok"], 46, 0])
  // ajuste prendido, sin y con factura: los remitos se arman igual; el ajuste no cierra (falta el viejo) y queda para una
  // persona, como en main. El robot no abre la NP ajena ni la agranda
  for (const ajuste of [undefined, FACTURA_9001]) {
    const c = armar(true)
    const g = robots({ ajuste })
    assert.equal((await ND.prepararParaRemitir(PED, HOY, "OPERARIO DEMO", c.sb)).espera, "Esperando la NP adicional (10 m³).")
    await procesar(c, g)
    assert.deepEqual([c.db.zomatik_np_ajustes.length, g.h.ajustes.length], [0, 0])
    await ND.continuarRemitos(generada(c), "sistema", c.sb)
    await procesar(c, g)
    assert.deepEqual(c.db.zomatik_remitos.map((x) => [x.np_id, x.m3]).sort(), [["np-2", 8], ["np9001", 40]])
    assert.deepEqual(c.db.zomatik_np_ajustes.map((x) => x.estado), ["revisar", "revisar"])
    assert.deepEqual([ajena(c).m3, c.db.zomatik_np_uso[0].m3, g.h.ajustes.length, g.h.navAjuste.length, vistos(c).includes("d1")], [46, 46, 0, 0, false])
  }
})

test("B1: fuera de la ventana el ajuste no espera a la adicional (sería para siempre): sigue el camino de siempre, para una persona", async () => {
  const b = await trabado(20)
  assert.equal((await AS.planDelPedido(b.sb, PED)).aplica, true)
  const c = await trabado(1)
  const p = await AS.planDelPedido(c.sb, PED)
  assert.deepEqual([p.aplica, p.espera], [false, "La NP adicional no salió: Falta el precio. Corregila y tocá «Generar NP ahora»."])
})

test("dentro de la ventana la noche sí espera y sigue: a los 2 días, cuando la adicional está ok, se remite (46 + 4)", async () => {
  const b = await trabado(2, "error")
  const noche = () => S.pasadaZ1("sistema", { sb: b.sb, avisar: async () => ({ enviado: true }) })
  await noche()
  assert.deepEqual([b.db.zomatik_remitos.length, b.db.zomatik_np_ajustes.length], [0, 0])
  assert.equal(b.db.activity_log.filter((a) => a.details?.Control === "adicional_espera").length, 1)
  generada(b)
  await noche()
  assert.deepEqual(b.db.zomatik_remitos.map((x) => x.m3).sort((x, y) => x - y), [4, 46])
})

test("30/11 procesarYSeguir: «revisada» (buena) o el robot la deja ok → salen los remitos y Z1 en el momento; si sigue en revisar, nada", async () => {
  const dep = { navegador: async () => ({}), remitos: async () => false, avisar: async () => ({ enviado: true }) }
  const b = await trabado(1, "revisar")
  const f = robots()
  const id = b.db.zomatik_np[1].id
  // todavía en revisar: aunque lo pidan, no arma nada
  assert.deepEqual((await ND.procesarYSeguir({ usuario: "x", inicio: Date.now(), ademas: [id], sb: b.sb, dep, depZ1: f.dep })).pedidos, [])
  assert.equal(b.db.zomatik_remitos.length, 0)
  generada(b)
  const r = await ND.procesarYSeguir({ usuario: "x", inicio: Date.now(), ademas: [id], sb: b.sb, dep, depZ1: f.dep })
  assert.deepEqual(r.pedidos, [PED])
  assert.deepEqual([b.db.zomatik_remitos.map((x) => x.estado), f.h.remito.map((x) => x.m3).sort((x, y) => x - y)], [["ok", "ok"], [4, 46]])
  // las rutas que pueden dejarla ok pasan por acá
  const ruta = readFileSync(new URL("../../app/api/zomatik/np/route.ts", import.meta.url), "utf8")
  assert.doesNotMatch(ruta, /after\(\(\) => procesarNp\(/)
  assert.equal((ruta.match(/after\(\(\) => procesarYSeguir\(/g) || []).length, 4)
})
