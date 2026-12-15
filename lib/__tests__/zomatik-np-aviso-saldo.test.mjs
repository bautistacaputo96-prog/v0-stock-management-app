// Pruebas del aviso "Este cliente tiene NP con saldo sin remitir" (lib/zomatik/np-aviso-saldo.ts, 30/11/2026): quién
// entra (NP del sistema con saldo y pendientes de Zomatik del mismo cliente que no están en el sistema), el orden y los
// textos. Sin base ni red.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as A from "../zomatik/np-aviso-saldo.ts"

const saldo = (id, numero, fecha, libre, o = {}) => ({
  id, numero, zomatik_codigo: null, m3: libre, libre, comprometido: 0, fecha, fecha_zomatik: null, saldo_decision: null, saldo_mensaje: null,
  pendiente_desde: null, plant_id: "p1", client_id: "c1", cliente: "PEREYRA JUAN", formula_id: "f1", formula: "H30-620-15 B (HUD)",
  construction_site_id: null, obra: null, con_pedido_activo: false, remito: numero?.startsWith("NP2") ? "X" : "R", ...o,
})
const pend = (numero, cliente, fecha, o = {}) => ({ numero, cliente, fecha, fecha_entrega: null, estado: "PEND", deposito: "HUDSON", origen: "Lista", ...o })

test("el caso de Juan Pereyra: la NP2 1830 pendiente en Zomatik aparece con su texto", () => {
  const z = A.pendientesDelCliente([pend("NP2 0001-00001830", "PEREYRA JUAN", "2026-02-10")], "Pereyra, Juan", [])
  const { lista, resto } = A.candidatosAvisoNp({ sistema: [], zomatik: z, formulaId: "f1" })
  assert.equal(lista.length, 1)
  assert.equal(resto, 0)
  assert.equal(lista[0].origen, "zomatik")
  assert.equal(lista[0].remito, "X")
  assert.equal(lista[0].libre, null)
  assert.equal(A.textoCandidato(lista[0]), "NP2 0001-00001830 del 10/02, pendiente en Zomatik")
})

test("texto de una NP del sistema: fecha, hormigón y m³ libres", () => {
  const { lista } = A.candidatosAvisoNp({ sistema: [saldo("a", "NP2 0001-00001830", "2026-02-10", 46)], zomatik: [], formulaId: "f1" })
  assert.equal(A.textoCandidato(lista[0]), "NP2 0001-00001830 (10/02, H30-620-15 B (HUD), 46 m³ libres)")
  assert.equal(lista[0].np_id, "a")
  assert.equal(lista[0].mismoArticulo, true)
})

test("fecha de Zomatik antes que la del sistema; con decimales en es-AR", () => {
  const { lista } = A.candidatosAvisoNp({ sistema: [saldo("a", "NP 0001-00001195", "2026-11-20T10:00:00Z", 7.5, { fecha_zomatik: "2026-11-18" })], zomatik: [] })
  assert.equal(lista[0].fecha, "2026-11-18")
  assert.equal(A.textoCandidato(lista[0]), "NP 0001-00001195 (18/11, H30-620-15 B (HUD), 7,5 m³ libres)")
})

test("pendientes: mismo cliente por razón social normalizada, sin las que ya están en el sistema", () => {
  const filas = [
    pend("NP2 0001-00001830", "PEREYRA JUAN", "2026-02-10"),
    pend("NP 0001-00001900", "Juan Pereyra", "2026-03-01"),
    pend("NP 0001-00001901", "PEREYRA JUANA", "2026-03-02"),
    pend("NP 0001-00001902", "OTRO SRL", "2026-03-03"),
    pend("NP2 0001-00002050", "PEREYRA, JUAN", "2026-04-01"),
  ]
  const r = A.pendientesDelCliente(filas, "Pereyra Juan", ["NP2 0001-00002050"])
  assert.deepEqual(r.map((x) => x.numero), ["NP2 0001-00001830", "NP 0001-00001900"])
})

test("pendientes: fuera de la serie de Rebucret, otro estado o número raro no entran; sin repetir", () => {
  const filas = [
    pend("NP 0001-00007100", "PEREYRA JUAN", "2026-02-10"), // RUTA 25
    pend("NP 0001-00001200", "PEREYRA JUAN", "2026-02-10", { estado: "ANULADA" }),
    pend("RTO 0001-00001201", "PEREYRA JUAN", "2026-02-10"),
    pend("NP 0001-00001202", "PEREYRA JUAN", "2026-02-10", { estado: null }),
    pend("NP 0001-00001202", "PEREYRA JUAN", "2026-02-10"),
  ]
  assert.deepEqual(A.pendientesDelCliente(filas, "PEREYRA JUAN", []).map((x) => x.numero), ["NP 0001-00001202"])
})

test("pendientes: sin razón social (cliente sin vínculo) no hay nada", () => {
  assert.deepEqual(A.pendientesDelCliente([pend("NP 0001-00001202", "", "2026-02-10")], "", []), [])
  assert.deepEqual(A.pendientesDelCliente([pend("NP 0001-00001202", "X", "2026-02-10")], null, []), [])
})

test("orden: con fórmula, las del sistema (mismo artículo) primero; dentro, la más vieja primero; máximo 3", () => {
  const sistema = [saldo("b", "NP 0001-00001500", "2026-10-01", 3), saldo("a", "NP 0001-00001400", "2026-09-01", 2)]
  const zomatik = [pend("NP2 0001-00001830", "PEREYRA JUAN", "2026-02-10"), pend("NP 0001-00001100", "PEREYRA JUAN", "2026-01-05")]
  const { lista, resto } = A.candidatosAvisoNp({ sistema, zomatik, formulaId: "f1" })
  assert.deepEqual(lista.map((c) => c.numero), ["NP 0001-00001400", "NP 0001-00001500", "NP 0001-00001100"])
  assert.equal(resto, 1)
})

test("orden: sin fórmula no se sabe el artículo: la más vieja primero, sin importar de dónde viene", () => {
  const sistema = [saldo("b", "NP 0001-00001500", "2026-10-01", 3)]
  const zomatik = [pend("NP2 0001-00001830", "PEREYRA JUAN", "2026-02-10")]
  const { lista } = A.candidatosAvisoNp({ sistema, zomatik, formulaId: "" })
  assert.deepEqual(lista.map((c) => c.numero), ["NP2 0001-00001830", "NP 0001-00001500"])
  assert.equal(lista[1].mismoArticulo, null)
})

test("una NP de Zomatik que ya está en la lista del sistema no se repite; las sin libre o para devolver no entran", () => {
  const sistema = [
    saldo("a", "NP2 0001-00001830", "2026-02-10", 46),
    saldo("b", "NP 0001-00001501", "2026-10-01", 0),
    saldo("c", "NP 0001-00001502", "2026-10-01", 5, { saldo_decision: "devolver" }),
  ]
  const { lista } = A.candidatosAvisoNp({ sistema, zomatik: [pend("NP2 0001-00001830", "PEREYRA JUAN", "2026-02-10")], formulaId: "f1" })
  assert.deepEqual(lista.map((c) => [c.numero, c.origen]), [["NP2 0001-00001830", "sistema"]])
})

test("sin candidatas: lista vacía", () => {
  assert.deepEqual(A.candidatosAvisoNp({ sistema: [], zomatik: [] }), { lista: [], resto: 0 })
})

test("claveNp: NP y NP2 con el mismo número son distintas; formatos equivalentes, iguales", () => {
  assert.equal(A.claveNp("NP2 0001-00001830"), "16|0001-00001830")
  assert.equal(A.claveNp("np2   1-1830"), "16|0001-00001830")
  assert.notEqual(A.claveNp("NP 0001-00001830"), A.claveNp("NP2 0001-00001830"))
  assert.equal(A.claveNp("0001-00001830"), null)
})

test("cuándo se avisa: llave prendida, NP nueva, con cliente y el pedido sin NP propia", () => {
  const base = { activo: true, lista: true, soloLectura: false, clientId: "c1", tipo: "nueva", npId: null, proyectoCodigo: null, yaTieneNp: false }
  assert.equal(A.debeAvisarNpConSaldo(base), true)
  assert.equal(A.debeAvisarNpConSaldo({ ...base, activo: false }), false, "planta sin NP")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, lista: false }), false, "leyendo la NP del pedido")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, soloLectura: true }), false)
  assert.equal(A.debeAvisarNpConSaldo({ ...base, clientId: "" }), false, "sin cliente")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, tipo: "saldo", npId: "x" }), false, "ya eligió una NP con saldo")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, tipo: "proyecto", proyectoCodigo: 12 }), true, "NP de proyecto: solo las de ese proyecto")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, tipo: "proyecto", proyectoCodigo: null }), false, "proyecto sin elegir")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, tipo: "proyecto", proyectoCodigo: 12, yaTieneNp: true }), false, "con proyecto y el pedido ya tiene NP")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, yaTieneNp: true }), false, "el pedido ya tiene NP")
  assert.equal(A.debeAvisarNpConSaldo({ ...base, fueraDeNp: true }), false, "pedido de antes de prender la NP")
})

test("diaMes", () => {
  assert.equal(A.diaMes("2026-02-10"), "10/02")
  assert.equal(A.diaMes("2026-02-10T03:00:00Z"), "10/02")
  assert.equal(A.diaMes(null), "")
})

test("01/12 saldo facturado: NP2 9001 con 7,5 m³ ya facturados", () => {
  const x = saldo("a", "NP2 0001-00009001", "2026-04-14", 7.5, { saldo_mensaje: "Con factura F2 0001-00009003: se despacharon 38,5 de 46." })
  const { lista } = A.candidatosAvisoNp({ sistema: [x], zomatik: [], formulaId: "f1" })
  assert.equal(lista[0].facturada, true)
  assert.equal(A.textoCandidato(lista[0]), "NP2 0001-00009001 (14/04, H30-620-15 B (HUD), 7,5 m³ libres ya facturados)")
})

test("01/12 sin factura o con otro mensaje: no dice facturados", () => {
  for (const m of [null, undefined, "", "Sin pedido: se fue", "Sin factura", "Con facturas raras"]) assert.equal(A.saldoFacturado(m), false, String(m))
  assert.equal(A.saldoFacturado("Con factura: se despacharon 1 de 2."), true)
})

test("01/12 de otro hormigón: se avisa al final, sin repetir las del mismo artículo; las de Zomatik que ya están no se repiten", () => {
  const propia = saldo("a", "NP2 0001-00009002", "2026-05-01", 4)
  const otra = saldo("b", "NP2 0001-00009001", "2026-02-10", 7.5, { formula_id: "f2", formula: "H21" })
  const cerrada = saldo("c", "NP2 0001-00009004", "2026-02-11", 7.5, { formula_id: "f2", saldo_decision: "cerrada" })
  const { lista } = A.candidatosAvisoNp({ sistema: [propia], otras: [otra, propia, cerrada], zomatik: [pend("NP2 0001-00009001", "CLIENTE UNO", "2026-02-10")], formulaId: "f1" })
  assert.deepEqual(lista.map((c) => [c.numero, c.mismoArticulo]), [["NP2 0001-00009002", true], ["NP2 0001-00009001", false]])
})

test("01/12 sin fórmula, `otras` no se suma (son las mismas)", () => {
  const x = saldo("a", "NP2 0001-00009001", "2026-02-10", 7.5)
  assert.equal(A.candidatosAvisoNp({ sistema: [x], otras: [x], zomatik: [] }).lista.length, 1)
})

test("con «NP de un proyecto»: solo las NP del sistema de ese proyecto, sin las pendientes de Zomatik", () => {
  const sistema = [
    saldo("a", "NP 0001-00001300", "2026-11-01", 5, { proyecto_codigo: 12 }),
    saldo("b", "NP 0001-00001301", "2026-10-01", 6, { proyecto_codigo: 13 }),
    saldo("c", "NP 0001-00001302", "2026-09-01", 7, { proyecto_codigo: null }),
    saldo("d", "NP 0001-00001303", "2026-11-05", 3), // sin el dato (respuesta vieja): no entra
  ]
  const zomatik = [pend("NP 0001-00001400", "OBRAS DEL SUR SRL", "2026-08-01")]
  const { lista, resto } = A.candidatosAvisoNp({ sistema, zomatik, formulaId: "f1", proyectoCodigo: 12 })
  assert.deepEqual(lista.map((c) => c.np_id), ["a"])
  assert.equal(resto, 0)
  // Con «NP nueva», como hasta ahora: todas (las del proyecto también) y las de Zomatik
  assert.deepEqual(A.candidatosAvisoNp({ sistema, zomatik, formulaId: "f1" }).lista.map((c) => c.numero), ["NP 0001-00001302", "NP 0001-00001301", "NP 0001-00001300"])
  assert.equal(A.candidatosAvisoNp({ sistema, zomatik, formulaId: "f1" }).resto, 2)
})

// ---------------------------------------------------------------------------
// Freno (03/12/2026, docs/specs/2026-12-03-np-varios-articulos.md 3.7)
// ---------------------------------------------------------------------------

test("npsQueFrenan: del sistema y del mismo artículo sí; otro hormigón, Zomatik, sin libre y descartadas no; con proyecto, solo ese", () => {
  const mismo = saldo("a", "NP 0001-00001300", "2026-10-20", 21)
  const otroArt = saldo("b", "NP 0001-00001301", "2026-10-19", 10, { formula_id: "f9", formula: "H17" })
  const deProy = saldo("c", "NP 0001-00001302", "2026-10-18", 5, { proyecto_codigo: 12 })
  const z = [pend("NP 0001-00001400", "X", "2026-10-01")]
  const todo = (proyectoCodigo = null) => A.candidatosAvisoNp({ sistema: [mismo, deProy], otras: [mismo, otroArt, deProy], zomatik: z, formulaId: "f1", proyectoCodigo, max: 1000 }).lista
  assert.deepEqual(A.npsQueFrenan(todo()).map((c) => c.np_id), ["c", "a"])
  assert.deepEqual(A.npsQueFrenan(todo(), { descartadas: ["a"] }).map((c) => c.np_id), ["c"])
  assert.deepEqual(A.npsQueFrenan(todo(12)).map((c) => c.np_id), ["c"])
  assert.deepEqual(A.npsQueFrenan(todo(99)), [])
  // Sin fórmula no se sabe el artículo: no frena
  assert.deepEqual(A.npsQueFrenan(A.candidatosAvisoNp({ sistema: [mismo], zomatik: [] }).lista), [])
  // Para devolver o sin libre: no entran
  assert.deepEqual(A.npsQueFrenan(A.candidatosAvisoNp({ sistema: [saldo("d", "NP 1", "2026-10-01", 0), saldo("e", "NP 2", "2026-10-01", 3, { saldo_decision: "devolver" })], zomatik: [], formulaId: "f1" }).lista), [])
})

test("bloqueo, descarte y textos del freno (sin montos)", () => {
  const b = A.bloqueoDe(A.npsQueFrenan(A.candidatosAvisoNp({ sistema: [saldo("a", "NP 0001-00001300", "2026-10-20", 21)], zomatik: [], formulaId: "f1" }).lista))
  assert.deepEqual(b, { np_ids: ["a"], numeros: ["NP 0001-00001300"], libres: [21] })
  assert.equal(A.bloqueoDe([]), null)
  assert.equal(A.msjNoGuardaHaySaldo(b), "Hay una NP con saldo de este hormigón (NP 0001-00001300, 21 m³ libres): tocá «Usar esta NP» o «No sirve» con el motivo.")
  assert.equal(A.textoDescarte(b.numeros, " el cliente pidió otra condición "), "NP nueva aunque había NP 0001-00001300 con saldo. Motivo: el cliente pidió otra condición")
  assert.equal(A.TITULO_FRENO_SALDO, "Este cliente tiene NP con saldo de este hormigón. Usala o decí por qué no sirve.")
  assert.equal(A.motivoDescarteValido("  abc  "), false)
  assert.equal(A.motivoDescarteValido("abcde"), true)
  assert.equal(A.motivoDescarteValido("x".repeat(201)), false)
  assert.equal(A.descarteCubre(b, null), false)
  assert.equal(A.descarteCubre(b, { motivo: "otra condición", np_ids: ["a"] }), true)
  assert.equal(A.descarteCubre(b, { motivo: "otra condición", np_ids: ["z"] }), false, "otra NP con saldo vuelve a frenar")
  assert.equal(A.descarteCubre(b, { motivo: "no", np_ids: ["a"] }), false)
  assert.equal(A.descarteCubre(null, null), true)
})

test("revisión: otra fórmula del mismo artículo ya usada con la suya → «Es de otra fórmula…», al final del mismo artículo, no frena; claves únicas", () => {
  const fija = saldo("a", "NP 0001-00001300", "2026-10-01", 21, { formula_id: "f2", formula: "H21 b", formula_fija: true })
  const libre = saldo("b", "NP 0001-00001300", "2026-10-20", 66, { formula_id: "f2", formula: "H21 b" })
  const { lista } = A.candidatosAvisoNp({ sistema: [fija, libre], zomatik: [], formulaId: "f1", max: 1000 })
  assert.deepEqual(lista.map((c) => [c.np_id, c.otraFormula]), [["b", null], ["a", "H21 b"]], "la que se puede usar primero aunque sea más nueva")
  assert.deepEqual(A.npsQueFrenan(lista).map((c) => c.np_id), ["b"])
  assert.equal(A.msjOtraFormulaAviso("H21 b"), "Es de otra fórmula (H21 b): para usarla, cambiá la fórmula del pedido a H21 b.")
  // Las hermanas comparten el número: la clave es el id
  assert.notEqual(A.claveCandidato(lista[0]), A.claveCandidato(lista[1]))
  assert.equal(A.claveCandidato({ origen: "zomatik", np_id: null, numero: "NP 1" }), "z:NP 1")
  // Si la fórmula del pedido es esa misma, se usa directo
  assert.equal(A.candidatosAvisoNp({ sistema: [fija], zomatik: [], formulaId: "f2" }).lista[0].otraFormula, null)
})

// 15/12/2026: NP con saldo de otro remito que el pedido (la NP en R, el pedido en X): se dice claro y el botón pasa a R
test("otro remito: el aviso y el botón dicen a qué pasa el pedido", async () => {
  const { msjOtroRemitoAviso, botonOtroRemito } = await import("../zomatik/np-aviso-saldo.ts")
  assert.equal(msjOtroRemitoAviso("R", "X"), "Esta NP es con factura (R) y el pedido está sin factura (X). Si el pedido va con factura, usala: el pedido pasa a R.")
  assert.equal(msjOtroRemitoAviso("X", "R"), "Esta NP es sin factura (X) y el pedido está con factura (R). Si el pedido va sin factura, usala: el pedido pasa a X.")
  assert.equal(botonOtroRemito("R"), "Usar esta NP (pasa a R)")
})
