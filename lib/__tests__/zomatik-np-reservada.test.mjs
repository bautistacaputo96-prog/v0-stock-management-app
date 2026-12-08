// Pruebas de la NP reservada por un pedido viejo que no se despachó (docs/specs/2026-12-04-np-reservada-vieja.md, 8):
// el criterio de «pedido viejo sin despachar» (el de «Pendientes de días anteriores»), la reserva de una NP, el aviso, el
// freno y los textos. Funciones puras: sin base ni red. Datos inventados.
import { test } from "node:test"
import assert from "node:assert/strict"
import { addDays } from "date-fns"
import * as P from "../zomatik/np-reservada.ts"
import * as A from "../zomatik/np-aviso-saldo.ts"

// Sábado 05/12/2026 a las 15:00 de Argentina
const AHORA = new Date("2026-12-05T15:00:00-03:00")
const ped = (id, salida, o = {}) => ({ id, status: "scheduled", dispatched_m3: 0, scheduled_departure_time: salida, suspendido_at: null, created_at: "2026-11-01T12:00:00Z", ...o })

test("pedidoViejoSinDespachar: ayer 23:59, hace 30 días y un suspendido de ayer cuentan", () => {
  assert.equal(P.pedidoViejoSinDespachar(ped("a", "2026-12-04T23:59:00-03:00"), AHORA), true)
  assert.equal(P.pedidoViejoSinDespachar(ped("b", "2026-11-05T00:00:00-03:00"), AHORA), true, "hace 30 días (00:00)")
  assert.equal(P.pedidoViejoSinDespachar(ped("c", "2026-12-04T10:00:00-03:00", { suspendido_at: "2026-12-04T09:00:00Z" }), AHORA), true)
  // dispatched_m3 nulo es 0 (como coalesce)
  assert.equal(P.pedidoViejoSinDespachar(ped("d", "2026-12-04T10:00:00-03:00", { dispatched_m3: null }), AHORA), true)
  // Los estados que siguen en Pendientes (confirmado, en curso)
  for (const status of ["scheduled", "confirmed", "in_progress"]) assert.equal(P.pedidoViejoSinDespachar(ped("e", "2026-12-04T10:00:00-03:00", { status }), AHORA), true, status)
})

test("pedidoViejoSinDespachar: hoy (a cualquier hora), hace 31 días, con algo despachado, cerrados o sin salida no cuentan", () => {
  assert.equal(P.pedidoViejoSinDespachar(ped("a", "2026-12-05T00:01:00-03:00"), AHORA), false, "hoy 00:01")
  assert.equal(P.pedidoViejoSinDespachar(ped("b", "2026-12-05T23:00:00-03:00"), new Date("2026-12-05T23:30:00-03:00")), false, "hoy 23:00 a las 23:30")
  assert.equal(P.pedidoViejoSinDespachar(ped("c", "2026-11-04T12:00:00-03:00"), AHORA), false, "hace 31 días")
  assert.equal(P.pedidoViejoSinDespachar(ped("d", "2026-11-04T23:59:59-03:00"), AHORA), false, "un segundo antes del rango")
  assert.equal(P.pedidoViejoSinDespachar(ped("e", "2026-12-04T10:00:00-03:00", { dispatched_m3: 0.5 }), AHORA), false)
  for (const status of ["cancelled", "completed", "delivered"]) assert.equal(P.pedidoViejoSinDespachar(ped("f", "2026-12-04T10:00:00-03:00", { status }), AHORA), false, status)
  assert.equal(P.pedidoViejoSinDespachar(ped("g", null), AHORA), false, "sin salida")
  assert.equal(P.pedidoViejoSinDespachar(null, AHORA), false)
})

test("rangoPendientesAnteriores: el mismo desde/hasta que la consulta vieja de Pendientes (Programación)", () => {
  const vieja = (ahora) => {
    const hoyAr = ahora.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
    const inicioHoyAr = new Date(`${hoyAr}T00:00:00-03:00`)
    return { desde: addDays(inicioHoyAr, -30).toISOString(), hasta: inicioHoyAr.toISOString() }
  }
  for (const iso of ["2026-12-05T15:00:00-03:00", "2026-12-05T00:00:00-03:00", "2026-12-04T23:59:59-03:00", "2026-12-06T02:30:00Z", "2026-03-01T01:00:00-03:00", "2027-01-01T00:30:00-03:00"]) {
    const a = new Date(iso)
    assert.deepEqual(P.rangoPendientesAnteriores(a), vieja(a), iso)
  }
  assert.deepEqual(P.rangoPendientesAnteriores(AHORA), { desde: "2026-11-05T03:00:00.000Z", hasta: "2026-12-05T03:00:00.000Z" })
  assert.equal(P.FILTRO_NO_PENDIENTES, "(completed,cancelled,delivered)")
})

const uso = (np_id, pedido, m3, activo = true) => ({ np_id, scheduled_dispatch_id: pedido, m3, activo })

test("reservaViejaDe: suma los usos activos de pedidos viejos (del más viejo al más nuevo), sin el pedido que se guarda", () => {
  const peds = [ped("v2", "2026-12-03T08:00:00-03:00"), ped("v1", "2026-11-21T08:00:00-03:00", { suspendido_at: "2026-11-21T07:00:00Z" }), ped("hoy", "2026-12-05T08:00:00-03:00"), ped("desp", "2026-12-02T08:00:00-03:00", { dispatched_m3: 3 })]
  const usos = [uso("np", "v2", 10), uso("np", "v1", 28), uso("np", "hoy", 5), uso("np", "desp", 7), uso("np", "x", 9, false), uso("otra", "v1", 4)]
  const r = P.reservaViejaDe({ id: "np" }, usos, peds, { ahora: AHORA })
  assert.deepEqual(r, { m3: 38, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 28, suspendido: true }, { id: "v2", dia: "2026-12-03", m3: 10, suspendido: false }] })
  // El pedido que se guarda nunca se ofrece su propia NP
  assert.deepEqual(P.reservaViejaDe({ id: "np" }, usos, peds, { ahora: AHORA, excluirPedido: "v1" }).pedidos.map((p) => p.id), ["v2"])
  assert.equal(P.reservaViejaDe({ id: "np" }, [uso("np", "hoy", 5)], peds, { ahora: AHORA }), null, "de hoy no")
  assert.equal(P.disponibleCon(12, r), 50)
  assert.equal(P.disponibleCon(-1, null), 0)
})

test("textos de la spec (7)", () => {
  const una = { m3: 40, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 40, suspendido: false }] }
  const susp = { m3: 40, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 40, suspendido: true }] }
  const dos = { m3: 40, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 30, suspendido: false }, { id: "v2", dia: "2026-11-22", m3: 10, suspendido: false }] }
  const parte = { m3: 28, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 28, suspendido: false }] }
  const N = "NP2 0001-00001830"
  assert.equal(P.textoAvisoReservada({ numero: N, libre: 0, reserva: una, usable: true }), "NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11, que no se despachó. ¿Usarla?")
  assert.equal(P.textoAvisoReservada({ numero: N, libre: 0, reserva: susp, usable: true }), "NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11 (suspendido), que no se despachó. ¿Usarla?")
  assert.equal(P.textoAvisoReservada({ numero: N, libre: 0, reserva: dos, usable: true }), "NP2 0001-00001830 · 40 m³ · reservada por pedidos del 21/11 y 22/11, que no se despacharon. ¿Usarla?")
  assert.equal(P.textoAvisoReservada({ numero: N, libre: 12, reserva: parte, usable: true }), "NP2 0001-00001830 · 40 m³ (12 libres + 28 del pedido del 21/11, que no se despachó). ¿Usarla?")
  assert.equal(P.textoAvisoReservada({ numero: N, libre: 0, reserva: una, usable: false }), "NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11, que no se despachó. Cancelá ese pedido para liberarla.")
  assert.equal(P.textoCajaReservada(una), "reservada por el pedido del 21/11 (no salió)")
  assert.equal(P.textoFrenoReservada(N, 0, una), "NP2 0001-00001830, 40 m³, reservada por el pedido del 21/11 que no salió")
  assert.equal(P.msjActividadNuevo(30, N, una), "Usa 30 m³ de NP2 0001-00001830, que estaba reservada por el pedido del 21/11 (no se despachó)")
  assert.equal(P.msjActividadViejo(N, "1a2b3c4d-0000-4000-8000-000000000001", "2026-12-05"), "NP2 0001-00001830 pasó al pedido 1a2b3c4d del 05/12: este pedido queda sin esa NP. Si lo reprogramás, al guardarlo se arma la NP de nuevo.")
  assert.equal(P.msjNoSePudoPasar(30), "No se pudo pasar la NP del pedido viejo: 30 m³ van en una NP nueva.")
  assert.equal(P.motivoPaso("1a2b3c4d-0000-4000-8000-000000000001"), "Pasó al pedido 1a2b3c4d (este no se despachó)")
})

// ---------------------------------------------------------------------------
// El aviso y el freno (np-aviso-saldo.ts)
// ---------------------------------------------------------------------------

const RES = { m3: 40, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 40, suspendido: false }] }
const saldo = (id, numero, libre, o = {}) => ({
  id, numero, zomatik_codigo: null, m3: 40, libre, comprometido: 40 - libre, fecha: "2026-11-20", fecha_zomatik: null, saldo_decision: null, saldo_mensaje: null,
  pendiente_desde: null, plant_id: "p1", client_id: "c1", cliente: "CLIENTE", formula_id: "f1", formula: "H30", construction_site_id: null, obra: null,
  con_pedido_activo: true, remito: "X", proyecto_codigo: null, reservada_vieja: null, ...o,
})

test("candidatosAvisoNp: libre 0 y 40 reservados por un pedido viejo → entra con 40, usable según pasarVieja, con el texto de la spec", () => {
  const sistema = [saldo("np", "NP2 0001-00001830", 0, { reservada_vieja: RES })]
  const con = A.candidatosAvisoNp({ sistema, zomatik: [], formulaId: "f1", pasarVieja: true }).lista
  assert.equal(con.length, 1)
  assert.deepEqual([con[0].libre, con[0].usable, con[0].libreReal], [40, true, 0])
  assert.equal(A.textoCandidato(con[0]), "NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11, que no se despachó. ¿Usarla?")
  const sin = A.candidatosAvisoNp({ sistema, zomatik: [], formulaId: "f1" }).lista
  assert.deepEqual([sin.length, sin[0].usable], [1, false])
  assert.equal(A.textoCandidato(sin[0]), "NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11, que no se despachó. Cancelá ese pedido para liberarla.")
  // Con libre y reserva: con la función, todo; sin ella, como hoy (solo lo libre)
  const parte = [saldo("np", "NP2 0001-00001830", 12, { reservada_vieja: { ...RES, m3: 28 } })]
  const c2 = A.candidatosAvisoNp({ sistema: parte, zomatik: [], formulaId: "f1", pasarVieja: true }).lista[0]
  assert.equal(c2.libre, 40)
  assert.equal(A.textoCandidato(c2), "NP2 0001-00001830 · 40 m³ (12 libres + 28 del pedido del 21/11, que no se despachó). ¿Usarla?")
  const s2 = A.candidatosAvisoNp({ sistema: parte, zomatik: [], formulaId: "f1" }).lista[0]
  assert.deepEqual([s2.libre, s2.usable, s2.reservadaVieja ?? null], [12, true, null])
  assert.equal(A.textoCandidato(s2), "NP2 0001-00001830 (20/11, H30, 12 m³ libres)")
  // Sin libre ni reserva: no entra
  assert.equal(A.candidatosAvisoNp({ sistema: [saldo("np", "NP2 0001-00001830", 0)], zomatik: [], formulaId: "f1", pasarVieja: true }).lista.length, 0)
})

test("candidatosAvisoNp con proyecto: la reservada vieja solo si es de ese proyecto", () => {
  const sistema = [saldo("a", "NP2 0001-00001830", 0, { reservada_vieja: RES, proyecto_codigo: 576 }), saldo("b", "NP2 0001-00001831", 0, { reservada_vieja: RES, proyecto_codigo: 999 })]
  const { lista } = A.candidatosAvisoNp({ sistema, zomatik: [], formulaId: "f1", proyectoCodigo: 576, pasarVieja: true })
  assert.deepEqual(lista.map((c) => c.np_id), ["a"])
})

test("npsQueFrenan: frena con pasarVieja; sin ella, no. El cartel de Guardar dice que está reservada", () => {
  const sistema = [saldo("np", "NP2 0001-00001830", 0, { reservada_vieja: RES })]
  const con = A.npsQueFrenan(A.candidatosAvisoNp({ sistema, zomatik: [], formulaId: "f1", pasarVieja: true, max: 1000 }).lista)
  assert.deepEqual(con.map((c) => c.np_id), ["np"])
  assert.equal(A.npsQueFrenan(A.candidatosAvisoNp({ sistema, zomatik: [], formulaId: "f1", max: 1000 }).lista).length, 0)
  const b = A.bloqueoDe(con)
  assert.deepEqual([b.libres, b.reservas], [[40], [RES]])
  assert.equal(A.msjNoGuardaHaySaldo(b), "Hay una NP con saldo de este hormigón (NP2 0001-00001830, 40 m³, reservada por el pedido del 21/11 que no salió): tocá «Usar esta NP» o «No sirve» con el motivo.")
  // Una NP común sigue igual
  const comun = A.bloqueoDe(A.npsQueFrenan(A.candidatosAvisoNp({ sistema: [saldo("c", "NP 0001-00001176", 21)], zomatik: [], formulaId: "f1", max: 1000 }).lista))
  assert.equal(comun.reservas, undefined)
  assert.equal(A.msjNoGuardaHaySaldo(comun), "Hay una NP con saldo de este hormigón (NP 0001-00001176, 21 m³ libres): tocá «Usar esta NP» o «No sirve» con el motivo.")
})
