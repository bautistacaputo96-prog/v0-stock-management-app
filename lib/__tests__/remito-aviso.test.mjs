// Pruebas del aviso de remito R / X distinto de lo habitual (lib/remito-aviso.ts, docs/specs/2026-12-03-aviso-remito-rx.md):
// tipo del proyecto, tipo que predomina en los últimos pedidos, tipo esperado de la obra, aviso al guardar el pedido y
// aviso de la Entrega. Sin base ni red.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as A from "../remito-aviso.ts"

const dia = (d, h = 8) => new Date(Date.UTC(2026, 10, d, h)).toISOString()
const ped = (id, tipo, d, o = {}) => ({ id, status: "scheduled", remito_tipo: tipo, scheduled_arrival_time: dia(d), created_at: dia(d - 1), ...o })
/** n pedidos del tipo dado, del día `desde` para atrás */
const varios = (tipo, n, desde = 28, pre = tipo) => Array.from({ length: n }, (_, i) => ped(`${pre}${i}`, tipo, desde - i))
const R10 = varios("R", 10)

// ── 1. remitoDeProyecto ──
test("remitoDeProyecto: PRO → R, PRO2 → X, por comprobante o por el número", () => {
  assert.equal(A.remitoDeProyecto({ comprobante: "PRO", numero: "PRO 0001-00000030" }), "R")
  assert.equal(A.remitoDeProyecto({ comprobante: "PRO2", numero: "PRO2 0001-00000013" }), "X")
  assert.equal(A.remitoDeProyecto({ comprobante: null, numero: "PRO2 0001-00000013" }), "X")
  assert.equal(A.remitoDeProyecto({ comprobante: "", numero: "PRO 0001-00000030" }), "R")
  assert.equal(A.remitoDeProyecto({ numero: "pro2 0001-00000013" }), "X")
  assert.equal(A.remitoDeProyecto({ comprobante: "NP", numero: "NP 0001-00000001" }), null)
  assert.equal(A.remitoDeProyecto({ numero: "NP2 0001-00000001" }), null)
  assert.equal(A.remitoDeProyecto({}), null)
})

// ── 2. tipoPredominante ──
test("tipoPredominante: 80 % con al menos 4 pedidos", () => {
  assert.deepEqual(A.tipoPredominante(R10), { tipo: "R", n: 10, total: 10 })
  assert.deepEqual(A.tipoPredominante([...varios("R", 8), ...varios("X", 2, 18)]), { tipo: "R", n: 8, total: 10 })
  assert.deepEqual(A.tipoPredominante([...varios("R", 7), ...varios("X", 3, 18)]), { tipo: null, total: 10 })
  assert.deepEqual(A.tipoPredominante(varios("R", 3)), { tipo: null, total: 3 })
  assert.deepEqual(A.tipoPredominante(varios("R", 4)), { tipo: "R", n: 4, total: 4 })
  assert.deepEqual(A.tipoPredominante([...varios("R", 4), ped("x", "X", 10)]), { tipo: "R", n: 4, total: 5 })
  assert.deepEqual(A.tipoPredominante(varios("X", 9)), { tipo: "X", n: 9, total: 9 })
  assert.deepEqual(A.tipoPredominante([]), { tipo: null, total: 0 })
  assert.deepEqual(A.tipoPredominante(null), { tipo: null, total: 0 })
})

test("tipoPredominante: nulls, cancelados y el pedido que se edita no cuentan", () => {
  const conRuido = [...varios("R", 4), ped("n1", null, 27), ped("n2", "", 26), ped("c1", "X", 25, { status: "cancelled" }), ped("c2", "X", 24, { status: "cancelado" })]
  assert.deepEqual(A.tipoPredominante(conRuido), { tipo: "R", n: 4, total: 4 })
  // Sin el que se edita quedan 3: no alcanza
  assert.deepEqual(A.tipoPredominante(varios("R", 4), "R0"), { tipo: null, total: 3 })
  // El que se edita es el X que rompía el 80 %
  assert.deepEqual(A.tipoPredominante([...varios("R", 7), ...varios("X", 3, 18)], "X0"), { tipo: null, total: 9 })
  assert.deepEqual(A.tipoPredominante([...varios("R", 8), ...varios("X", 2, 18)], "X0"), { tipo: "R", n: 8, total: 9 })
})

test("tipoPredominante: con 11 se descarta el más viejo; orden por llegada y después por carga", () => {
  // 8 R + 2 X nuevos y un X viejo: el viejo no cuenta (10 → 8 de 10 R)
  const once = [ped("viejo", "X", 1), ...varios("R", 8), ...varios("X", 2, 18)]
  assert.deepEqual(A.tipoPredominante(once), { tipo: "R", n: 8, total: 10 })
  // 7 R + 3 X (3 X nuevos) y un R viejo: el R viejo no cuenta → 7 de 10, sin predominio
  const once2 = [ped("viejoR", "R", 1), ...varios("R", 7, 20), ...varios("X", 3, 28)]
  assert.deepEqual(A.tipoPredominante(once2), { tipo: null, total: 10 })
  // Misma llegada: decide la fecha de carga (el más nuevo cuenta, el de la carga más vieja queda afuera)
  const empate = [...varios("R", 9, 28), ped("cargaVieja", "X", 5, { created_at: dia(1) }), ped("cargaNueva", "R", 5, { created_at: dia(3) })]
  assert.deepEqual(A.tipoPredominante(empate), { tipo: "R", n: 10, total: 10 })
})

// ── 3. tipoEsperado ──
const base = { proyectosObra: [], obraTipo: null, clienteTipo: null, pedidosObra: [], pedidosCliente: [] }
const PRO = { numero: "PRO 0001-00000030", obra: "Barrio Uno", remito: "R" }
const PRO2 = { numero: "PRO2 0001-00000013", obra: "Barrio Uno", remito: "X" }

test("tipoEsperado: el proyecto de la obra gana al historial", () => {
  const r = A.tipoEsperado({ ...base, proyectosObra: [PRO], pedidosObra: varios("X", 10) })
  assert.deepEqual(r, { tipo: "R", fuente: "proyecto", detalle: { numero: PRO.numero, obra: "Barrio Uno" } })
})

test("tipoEsperado: dos proyectos PRO y PRO2 → sigue a la obra; proyecto sin tipo no cuenta", () => {
  assert.deepEqual(A.tipoEsperado({ ...base, proyectosObra: [PRO, PRO2], obraTipo: "X" }), { tipo: "X", fuente: "obra", detalle: {} })
  const sinTipo = { numero: "OTRO 1", obra: null, remito: null }
  assert.equal(A.tipoEsperado({ ...base, proyectosObra: [sinTipo, PRO2] }).fuente, "proyecto")
  assert.equal(A.tipoEsperado({ ...base, proyectosObra: [sinTipo] }), null)
})

test("tipoEsperado: la obra marcada gana al historial", () => {
  assert.deepEqual(A.tipoEsperado({ ...base, obraTipo: "X", pedidosObra: R10 }), { tipo: "X", fuente: "obra", detalle: {} })
})

test("tipoEsperado: historial de la obra", () => {
  assert.deepEqual(A.tipoEsperado({ ...base, pedidosObra: R10, clienteTipo: "X" }), { tipo: "R", fuente: "historial_obra", detalle: { n: 10, total: 10 } })
})

test("tipoEsperado: obra con 3 pedidos → cliente marcado y después historial del cliente", () => {
  const obra3 = varios("R", 3)
  assert.deepEqual(A.tipoEsperado({ ...base, pedidosObra: obra3, clienteTipo: "X", pedidosCliente: R10 }), { tipo: "X", fuente: "cliente", detalle: {} })
  assert.deepEqual(A.tipoEsperado({ ...base, pedidosObra: obra3, pedidosCliente: [...varios("X", 9), ped("r", "R", 5)] }), { tipo: "X", fuente: "historial_cliente", detalle: { n: 9, total: 10 } })
  // La consulta de la obra falló (null): se pasa al cliente
  assert.equal(A.tipoEsperado({ ...base, pedidosObra: null, pedidosCliente: R10 }).fuente, "historial_cliente")
})

test("tipoEsperado: obra mixta (3 R y 3 X) → null, no mira el cliente", () => {
  const mixta = [...varios("R", 3), ...varios("X", 3, 20)]
  assert.equal(A.tipoEsperado({ ...base, pedidosObra: mixta, clienteTipo: "X", pedidosCliente: R10 }), null)
})

test("tipoEsperado: nada → null; excluye el pedido que se edita", () => {
  assert.equal(A.tipoEsperado(base), null)
  assert.equal(A.tipoEsperado({ ...base, proyectosObra: null, pedidosObra: null, pedidosCliente: null }), null)
  assert.equal(A.tipoEsperado({ ...base, pedidosObra: varios("R", 4), excluirId: "R0" }), null)
})

// ── 4. avisoRemitoPedido ──
const esperado = (o) => A.tipoEsperado({ ...base, ...o })

test("avisoRemitoPedido: elegido = esperado, o sin esperado → null", () => {
  assert.equal(A.avisoRemitoPedido({ elegido: "R", esperado: esperado({ pedidosObra: R10 }), np: null }), null)
  assert.equal(A.avisoRemitoPedido({ elegido: "X", esperado: null, np: null }), null)
})

test("avisoRemitoPedido: textos de cada fuente (confirmar con motivo)", () => {
  const p = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ proyectosObra: [PRO] }), np: null })
  assert.deepEqual(p, {
    nivel: "confirmar", titulo: "Remito distinto de lo habitual", sugerido: "R",
    texto: "Esta obra tiene el proyecto PRO 0001-00000030 «Barrio Uno», que va con factura (R). Elegiste sin factura (X).",
    corto: "proyecto PRO 0001-00000030 es R; se eligió X",
  })
  const pn = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ proyectosObra: [PRO] }), np: null, npNueva: true })
  assert.equal(pn.texto, "Esta obra tiene el proyecto PRO 0001-00000030 «Barrio Uno», que va con factura (R). Elegiste sin factura (X). Con NP nueva sale de lista y hay que rehacerla.")
  const sinObra = A.avisoRemitoPedido({ elegido: "R", esperado: esperado({ proyectosObra: [{ ...PRO2, obra: null }] }), np: null })
  assert.equal(sinObra.texto, "Esta obra tiene el proyecto PRO2 0001-00000013, que va sin factura (X). Elegiste con factura (R).")

  const o = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ obraTipo: "R" }), np: null, npNueva: true })
  assert.equal(o.texto, "Esta obra está marcada «siempre con factura (R)». Elegiste sin factura (X).")
  assert.equal(o.corto, "obra marcada siempre R; se eligió X")

  const h = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ pedidosObra: R10 }), np: null })
  assert.equal(h.texto, "Esta obra va con factura (R): 10 de sus últimos 10 pedidos. Elegiste sin factura (X).")
  assert.equal(h.corto, "obra: 10 de 10 pedidos R; se eligió X")
  const h9 = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ pedidosObra: [...varios("R", 9), ped("x", "X", 5)] }), np: null })
  assert.equal(h9.corto, "obra: 9 de 10 pedidos R; se eligió X")

  const c = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ clienteTipo: "R" }), np: null, clienteNombre: "Cliente Uno" })
  assert.equal(c.texto, "Cliente Uno está marcado «siempre con factura (R)». Elegiste sin factura (X).")
  assert.equal(c.corto, "cliente marcado siempre R; se eligió X")
  const cSin = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ clienteTipo: "R" }), np: null })
  assert.equal(cSin.texto, "Este cliente está marcado «siempre con factura (R)». Elegiste sin factura (X).")

  const hc = A.avisoRemitoPedido({ elegido: "R", esperado: esperado({ pedidosCliente: varios("X", 10) }), np: null, clienteNombre: "Cliente Uno" })
  assert.equal(hc.texto, "Cliente Uno va sin factura (X): 10 de sus últimos 10 pedidos. Elegiste con factura (R).")
  assert.equal(hc.corto, "cliente: 10 de 10 pedidos X; se eligió R")
  assert.equal(hc.sugerido, "X")
  const hc8 = A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ pedidosCliente: [...varios("R", 8), ...varios("X", 2, 10)] }), np: null })
  assert.equal(hc8.corto, "cliente: 8 de 10 pedidos R; se eligió X")
  assert.equal(hc8.texto, "Este cliente va con factura (R): 8 de sus últimos 10 pedidos. Elegiste sin factura (X).")
})

test("avisoRemitoPedido: NP con saldo R y elegido X → frena", () => {
  const r = A.avisoRemitoPedido({ elegido: "X", esperado: null, np: { tipo: "R", texto: "NP 0001-00001176", clase: "saldo" } })
  assert.equal(r.nivel, "frena")
  assert.equal(r.titulo, "El remito no coincide con la NP")
  assert.equal(r.texto, "La NP NP 0001-00001176 es con factura (R) y el remito dice sin factura (X). Cambiá el remito o elegí otra NP.")
  assert.equal(r.sugerido, "R")
})

test("avisoRemitoPedido: proyecto elegido PRO2 y elegido R → frena (gana al aviso de confirmar)", () => {
  const r = A.avisoRemitoPedido({ elegido: "R", esperado: esperado({ pedidosObra: varios("X", 10) }), np: { tipo: "X", texto: "PRO2 0001-00000013", clase: "proyecto" } })
  assert.equal(r.nivel, "frena")
  assert.equal(r.texto, "El proyecto PRO2 0001-00000013 va sin factura (X): su NP sale así. Cambiá el remito o elegí otra NP.")
  assert.equal(r.sugerido, "X")
})

test("avisoRemitoPedido: la NP del mismo tipo no frena (sigue al nivel confirmar)", () => {
  assert.equal(A.avisoRemitoPedido({ elegido: "R", esperado: null, np: { tipo: "R", texto: "NP 1", clase: "saldo" } }), null)
  assert.equal(A.avisoRemitoPedido({ elegido: "R", esperado: esperado({ obraTipo: "X" }), np: { tipo: "R", texto: "NP 1", clase: "saldo" } }).nivel, "confirmar")
})

test("avisoRemitoPedido al editar: vigente R y X con cambio de tipo → frena; sin cambios → null", () => {
  const vigente = { tipo: "R", texto: "NP 0001-00001176", clase: "vigente" }
  const r = A.avisoRemitoPedido({ elegido: "X", esperado: null, np: vigente, edicion: { cambioTipo: true, cambioNp: false } })
  assert.equal(r.nivel, "frena")
  assert.equal(r.texto, "El pedido ya tiene la NP NP 0001-00001176, con factura (R). Con sin factura (X), los remitos no entran en esa NP. Si de verdad cambia, avisale a un gerencial.")
  // Cambió la NP elegida (no el tipo): también frena
  assert.equal(A.avisoRemitoPedido({ elegido: "X", esperado: null, np: { ...vigente, clase: "saldo" }, edicion: { cambioTipo: false, cambioNp: true } }).nivel, "frena")
  // Vigente distinta sin cambios: no traba la edición (D6)
  assert.equal(A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ pedidosObra: R10 }), np: vigente, edicion: { cambioTipo: false, cambioNp: false } }), null)
})

test("avisoRemitoPedido al editar: confirmar solo si cambió el R/X", () => {
  const esp = esperado({ pedidosObra: R10 })
  assert.equal(A.avisoRemitoPedido({ elegido: "X", esperado: esp, np: null, edicion: { cambioTipo: false, cambioNp: true } }), null)
  assert.equal(A.avisoRemitoPedido({ elegido: "X", esperado: esp, np: null, edicion: { cambioTipo: true, cambioNp: false } }).nivel, "confirmar")
})

test("avisoRemitoPedido: con FRENA_NP_DISTINTA = false la NP distinta pasa a confirmar", () => {
  assert.equal(A.FRENA_NP_DISTINTA, true)
  const np = { tipo: "R", texto: "NP 0001-00001176", clase: "saldo" }
  const r = A.avisoRemitoPedido({ elegido: "X", esperado: null, np, frenaNpDistinta: false })
  assert.equal(r.nivel, "confirmar")
  assert.equal(r.texto, "La NP NP 0001-00001176 es con factura (R) y el remito dice sin factura (X). Cambiá el remito o elegí otra NP.")
  assert.equal(r.corto, "NP elegida NP 0001-00001176 es R; se eligió X")
})

test("avisoRemitoPedido: ningún texto lleva montos", () => {
  const casos = [
    A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ proyectosObra: [PRO] }), np: null, npNueva: true }),
    A.avisoRemitoPedido({ elegido: "X", esperado: esperado({ pedidosObra: R10 }), np: null }),
    A.avisoRemitoPedido({ elegido: "X", esperado: null, np: { tipo: "R", texto: "NP 1", clase: "vigente" } }),
  ]
  for (const c of casos) assert.doesNotMatch(`${c.texto} ${c.corto}`, /\$|precio|monto/i)
})

// ── 5. avisoTipoDespacho ──
test("avisoTipoDespacho: los cuatro orígenes y el texto corto", () => {
  assert.deepEqual(A.avisoTipoDespacho({ resuelto: "R", origen: "pedido", elegido: "X", npNumeros: [] }), {
    texto: "El pedido dice con factura (R). Este remito va sin factura (X).", corto: "remito X y el pedido dice R",
  })
  assert.deepEqual(A.avisoTipoDespacho({ resuelto: "R", origen: "obra", elegido: "X", npNumeros: [] }), {
    texto: "La obra va siempre con factura (R). Este remito va sin factura (X).", corto: "remito X y la obra dice R",
  })
  assert.deepEqual(A.avisoTipoDespacho({ resuelto: "X", origen: "cliente", elegido: "R", npNumeros: [] }), {
    texto: "El cliente va siempre sin factura (X). Este remito va con factura (R).", corto: "remito R y el cliente dice X",
  })
  assert.deepEqual(A.avisoTipoDespacho({ resuelto: "R", origen: "dia", elegido: "X", npNumeros: [] }), {
    texto: "Hoy se respondió con factura (R) para este cliente. Este remito va sin factura (X).", corto: "remito X y la respuesta del día dice R",
  })
})

test("avisoTipoDespacho: con NP de otro comprobante suma la línea", () => {
  const r = A.avisoTipoDespacho({ resuelto: "R", origen: "pedido", elegido: "X", npNumeros: ["NP 0001-00001176"] })
  assert.equal(r.texto, "El pedido dice con factura (R). Este remito va sin factura (X). La NP del pedido es NP 0001-00001176: este remito no va a pasar solo a Zomatik.")
  assert.equal(r.corto, "remito X y el pedido dice R")
  const dos = A.avisoTipoDespacho({ resuelto: "R", origen: "pedido", elegido: "X", npNumeros: ["NP 0001-00000001", "NP 0001-00000002"] })
  assert.match(dos.texto, /La NP del pedido es NP 0001-00000001, NP 0001-00000002: /)
})
