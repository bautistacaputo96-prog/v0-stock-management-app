// Pruebas del pedido distinto de lo habitual (lib/pedido-habitual.ts, docs/specs/2026-12-03-aviso-remito-rx.md sección 14):
// descarga, quién pone la bomba, obra del cliente y precarga del último pedido de la obra. Sin base ni red.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as H from "../pedido-habitual.ts"

const dia = (d, h = 8) => new Date(Date.UTC(2026, 10, d, h)).toISOString()
const ped = (id, o, d) => ({ id, status: "scheduled", scheduled_arrival_time: dia(d), created_at: dia(d - 1), ...o })
/** n pedidos con los datos `o`, del día `desde` para atrás */
const varios = (o, n, desde = 28, pre = "p") => Array.from({ length: n }, (_, i) => ped(`${pre}${i}`, o, desde - i))
const BOMBA = { metodo_descarga: "bomba", bomba_la_pone: "cliente" }
const DIRECTO = { metodo_descarga: "directo", bomba_la_pone: null }

test("valorPredominante: 80 % con al menos 4, solo pedidos con el dato, sin cancelados ni el que se edita", () => {
  assert.deepEqual(H.valorPredominante(varios(BOMBA, 10), "metodo_descarga"), { valor: "bomba", n: 10, total: 10 })
  assert.deepEqual(H.valorPredominante([...varios(BOMBA, 8), ...varios(DIRECTO, 2, 10, "d")], "metodo_descarga"), { valor: "bomba", n: 8, total: 10 })
  assert.deepEqual(H.valorPredominante([...varios(BOMBA, 7), ...varios(DIRECTO, 3, 10, "d")], "metodo_descarga"), { valor: null, total: 10 })
  assert.deepEqual(H.valorPredominante(varios(BOMBA, 3), "metodo_descarga"), { valor: null, total: 3 })
  assert.deepEqual(H.valorPredominante(varios(BOMBA, 4), "metodo_descarga", "p0"), { valor: null, total: 3 })
  const conRuido = [...varios(BOMBA, 4), ped("c", { ...DIRECTO, status: "cancelled" }, 27), ped("v", { metodo_descarga: "" }, 26)]
  assert.deepEqual(H.valorPredominante(conRuido, "metodo_descarga"), { valor: "bomba", n: 4, total: 4 })
  // Quién pone la bomba: los pedidos directos (null) no cuentan
  assert.deepEqual(H.valorPredominante([...varios(BOMBA, 4), ...varios(DIRECTO, 6, 20, "d")], "bomba_la_pone"), { valor: "cliente", n: 4, total: 4 })
  // Con más de 10, se descarta lo más viejo
  assert.deepEqual(H.valorPredominante([...varios(DIRECTO, 3, 5, "viejo"), ...varios(BOMBA, 10)], "metodo_descarga"), { valor: "bomba", n: 10, total: 10 })
})

test("valorHabitual: obra primero, cliente si la obra tiene menos de 4, obra mixta → null", () => {
  const obra = varios(BOMBA, 9)
  const cliente = varios(DIRECTO, 10, 28, "c")
  assert.deepEqual(H.valorHabitual({ pedidosObra: obra, pedidosCliente: cliente, campo: "metodo_descarga" }), { valor: "bomba", n: 9, total: 9, fuente: "obra" })
  assert.deepEqual(H.valorHabitual({ pedidosObra: varios(BOMBA, 2), pedidosCliente: cliente, campo: "metodo_descarga" }), { valor: "directo", n: 10, total: 10, fuente: "cliente" })
  assert.deepEqual(H.valorHabitual({ pedidosObra: null, pedidosCliente: cliente, campo: "metodo_descarga" }).fuente, "cliente")
  const mixta = [...varios(BOMBA, 3), ...varios(DIRECTO, 3, 20, "d")]
  assert.equal(H.valorHabitual({ pedidosObra: mixta, pedidosCliente: cliente, campo: "metodo_descarga" }), null)
  assert.equal(H.valorHabitual({ pedidosObra: [], pedidosCliente: [], campo: "metodo_descarga" }), null)
})

test("avisoHabitual: descarga, con la obra y con el cliente", () => {
  const h = { valor: "bomba", n: 9, total: 10, fuente: "obra" }
  assert.deepEqual(H.avisoHabitual({ dato: "descarga", elegido: "directo", habitual: h }), {
    dato: "descarga", sugerido: "bomba",
    texto: "Esta obra suele ir con bomba (9 de 10). Elegiste directo / canaleta.",
    corto: "obra: 9 de 10 con bomba; se eligió directo / canaleta",
  })
  assert.equal(H.avisoHabitual({ dato: "descarga", elegido: "bomba", habitual: h }), null)
  assert.equal(H.avisoHabitual({ dato: "descarga", elegido: "", habitual: h }), null)
  assert.equal(H.avisoHabitual({ dato: "descarga", elegido: "directo", habitual: null }), null)
  const c = H.avisoHabitual({ dato: "descarga", elegido: "bomba", habitual: { valor: "directo", n: 8, total: 10, fuente: "cliente" }, clienteNombre: "Cliente Uno" })
  assert.equal(c.texto, "Cliente Uno suele ir directo / canaleta (8 de 10). Elegiste con bomba.")
  assert.equal(c.corto, "cliente: 8 de 10 directo / canaleta; se eligió con bomba")
  const sin = H.avisoHabitual({ dato: "descarga", elegido: "bomba", habitual: { valor: "directo", n: 8, total: 10, fuente: "cliente" } })
  assert.equal(sin.texto, "Este cliente suele ir directo / canaleta (8 de 10). Elegiste con bomba.")
})

test("avisoHabitual: quién pone la bomba", () => {
  const r = H.avisoHabitual({ dato: "bomba", elegido: "rebucret", habitual: { valor: "cliente", n: 8, total: 10, fuente: "obra" } })
  assert.equal(r.texto, "En esta obra, la bomba suele ser «La trae el cliente» (8 de 10). Elegiste «Rebucret la contrata».")
  assert.equal(r.corto, "obra: 8 de 10 «La trae el cliente»; se eligió «Rebucret la contrata»")
  assert.equal(r.sugerido, "cliente")
  const c = H.avisoHabitual({ dato: "bomba", elegido: "cliente", habitual: { valor: "rebucret", n: 4, total: 4, fuente: "cliente" }, clienteNombre: "Cliente Uno" })
  assert.equal(c.texto, "Con Cliente Uno, la bomba suele ser «Rebucret la contrata» (4 de 4). Elegiste «La trae el cliente».")
})

test("avisoObraHabitual: el cliente viene pidiendo para otra obra", () => {
  const pedidos = [...varios({ construction_site_id: "o1" }, 9), ped("x", { construction_site_id: "o2" }, 5)]
  const nombreObra = (id) => ({ o1: "Barrio Uno", o2: "Barrio Dos" })[id]
  assert.deepEqual(H.avisoObraHabitual({ obraElegida: "o2", pedidosCliente: pedidos, nombreObra }), {
    texto: "Este cliente viene pidiendo para la obra «Barrio Uno» (9 de sus últimos 10 pedidos).", obraId: "o1",
  })
  // Obra nueva (no está en el historial)
  assert.equal(H.avisoObraHabitual({ obraElegida: "nueva", pedidosCliente: pedidos, nombreObra }).obraId, "o1")
  assert.equal(H.avisoObraHabitual({ obraElegida: "o1", pedidosCliente: pedidos, nombreObra }), null)
  assert.equal(H.avisoObraHabitual({ obraElegida: "", pedidosCliente: pedidos, nombreObra }), null)
  // Cliente repartido entre obras: sin aviso
  const repartido = [...varios({ construction_site_id: "o1" }, 5), ...varios({ construction_site_id: "o2" }, 5, 20, "b")]
  assert.equal(H.avisoObraHabitual({ obraElegida: "o3", pedidosCliente: repartido, nombreObra }), null)
  assert.equal(H.avisoObraHabitual({ obraElegida: "o2", pedidosCliente: null, nombreObra }), null)
})

test("ultimoPedido: el más reciente sin cancelados ni el que se edita", () => {
  const ps = [ped("a", {}, 10), ped("b", { status: "cancelled" }, 20), ped("c", {}, 15)]
  assert.equal(H.ultimoPedido(ps).id, "c")
  assert.equal(H.ultimoPedido(ps, "c").id, "a")
  assert.equal(H.ultimoPedido([]), null)
})

const VACIO = { metodo_descarga: "", bomba_la_pone: "", remito_tipo: "" }

test("precargaDelUltimo: completa los vacíos con el último pedido de la obra", () => {
  const ultimo = ped("u", { ...BOMBA, remito_tipo: "X" }, 20)
  assert.deepEqual(H.precargaDelUltimo({ ultimo, actual: VACIO }), {
    cambios: { metodo_descarga: "bomba", bomba_la_pone: "cliente", remito_tipo: "X" },
    tomados: { metodo_descarga: "bomba", bomba_la_pone: "cliente", remito_tipo: "X" },
  })
  // No pisa lo que ya eligió la persona
  assert.deepEqual(H.precargaDelUltimo({ ultimo, actual: { ...VACIO, metodo_descarga: "directo", remito_tipo: "R" } }), { cambios: {}, tomados: {} })
  // R/X marcado en la obra o el cliente: no se toca
  assert.deepEqual(H.precargaDelUltimo({ ultimo, actual: VACIO, rxMarcado: true }).cambios, { metodo_descarga: "bomba", bomba_la_pone: "cliente" })
  // Último directo: no hay quién pone la bomba
  assert.deepEqual(H.precargaDelUltimo({ ultimo: ped("u", { ...DIRECTO, remito_tipo: "R" }, 20), actual: VACIO }).tomados, { metodo_descarga: "directo", remito_tipo: "R" })
  // Sin pedidos: nada
  assert.deepEqual(H.precargaDelUltimo({ ultimo: null, actual: VACIO }), { cambios: {}, tomados: {} })
})

test("precargaDelUltimo: al cambiar de obra, reemplaza lo precargado de la anterior (no lo tocado)", () => {
  const anterior = { metodo_descarga: "bomba", bomba_la_pone: "cliente", remito_tipo: "X" }
  const actual = { metodo_descarga: "bomba", bomba_la_pone: "rebucret", remito_tipo: "X" } // la bomba la cambió la persona
  const r = H.precargaDelUltimo({ ultimo: ped("u", { ...DIRECTO, remito_tipo: "R" }, 20), actual, anterior })
  assert.deepEqual(r.cambios, { metodo_descarga: "directo", remito_tipo: "R" })
  // La obra nueva no tiene pedidos: lo precargado se vacía
  assert.deepEqual(H.precargaDelUltimo({ ultimo: null, actual: anterior, anterior }).cambios, { metodo_descarga: "", bomba_la_pone: "", remito_tipo: "" })
})

test("textoPrecarga: qué se tomó y de qué día", () => {
  assert.equal(H.textoPrecarga({ metodo_descarga: "bomba", bomba_la_pone: "cliente", remito_tipo: "X" }, dia(5, 15)), "Tomado del último pedido de esta obra (05/11): descarga, bomba y R/X.")
  assert.equal(H.textoPrecarga({ metodo_descarga: "directo" }, dia(5, 15)), "Tomado del último pedido de esta obra (05/11): descarga.")
  assert.equal(H.textoPrecarga({ metodo_descarga: "directo", remito_tipo: "R" }, null), "Tomado del último pedido de esta obra: descarga y R/X.")
  assert.equal(H.textoPrecarga({}, dia(5)), null)
})
