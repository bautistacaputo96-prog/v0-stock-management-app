// Pruebas de eliminar en Zomatik la NP del sistema que quedó sin uso (docs/specs/2026-11-30-np-sin-abiertas.md, 5): las
// condiciones (puras), la lista cerrada, el navegador (con fetch simulado), la lectura y el servidor con Zomatik y la base
// simulados en memoria. Sin red, sin Zomatik, sin la base real. Lo que más se cuida: el GET de borrar sale UNA vez o ninguna.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as A from "../zomatik/ajuste.ts"
import * as E from "../zomatik/eliminar.ts"
import * as ES from "../zomatik/eliminar-servidor.ts"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as S from "../zomatik/np-servidor.ts"
import * as W from "../zomatik/web.ts"
import { chipRemito, paraResolver } from "../zomatik/z1-cliente.ts"

const fx = (f, dir = "zomatik-eliminar") => readFileSync(new URL(`../__fixtures__/${dir}/${f}`, import.meta.url), "latin1")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const resp = (html, status = 200, location = null) => ({ status, location, html })
const llenar = (h, v) => Object.entries(v).reduce((t, [k, x]) => t.replaceAll(`{{${k}}}`, String(x)), h)

const CAN = "11111111-1111-4111-8111-111111111111"
const PED = "aaaa1111-0000-4000-8000-000000000001"
const OTRO = "9f9f9f9f-0000-4000-8000-000000000002"
const NP_ID = "59020000-0000-4000-8000-000000005902"
const AJ_ID = "a1a1a1a1-0000-4000-8000-000000005902"
const COD = 990002
const NUM = "NP2 0001-00005902"
const MARCA = N.marcaNp(PED, 2)
const MOTIVO = "Sistema Rebucret - NP sin uso - pedido aaaa1111 - NP 2"
const URL_BORRAR = `borrar_pedidos.php?codigo=${COD}&descripcion=Sistema%20Rebucret%20-%20NP%20sin%20uso%20-%20pedido%20aaaa1111%20-%20NP%202`

// ===========================================================================
// 1. Condiciones en la base (puras)
// ===========================================================================

const npBase = (extra = {}) => ({ id: NP_ID, estado: "ok", paso: "autorizada", tipo: "nueva", marca: MARCA, n: 2, numero: NUM, zomatik_codigo: COD, sucursal: "18", scheduled_dispatch_id: PED, saldo_decision: null, ...extra })
const usoBase = (extra = {}) => ({ id: "u2", np_id: NP_ID, m3: 4, activo: true, created_at: "2026-11-30T12:00:00Z", despachado_fijo: null, pedido: { id: PED, status: "completed", dispatched_m3: 38.5 }, ...extra })
const uso9001 = { id: "u1", np_id: "np-9001", m3: 46, activo: true, created_at: "2026-11-30T11:00:00Z", despachado_fijo: null, pedido: { id: PED, status: "completed", dispatched_m3: 38.5 } }
const AJ = { id: AJ_ID, estado: "revisar", paso: "np_sin_uso", con_factura: null }
const datos = (extra = {}, np = {}) => ({ np: npBase(np), pedido: { status: "completed" }, usos: [uso9001, usoBase()], remitos: 0, ajustes: [AJ], elegida: false, clienteCodigo: 15893, articuloCodigo: 10090020, todoRemitido: true, ...extra })

test("puedeEliminarse: la 5902 pasa (sin uso y, si se estaba cancelando, vaciando)", () => {
  assert.deepEqual(E.puedeEliminarse(datos(), { desde: "sin_uso", auto: true, ajusteId: AJ_ID }), { ok: true })
  assert.deepEqual(E.puedeEliminarse(datos({ pedido: { status: "cancelled" } }, { estado: "vaciando", paso: "autorizada", saldo_decision: "devolver" }), { desde: "vaciando", auto: false }), { ok: true })
})

test("puedeEliminarse: un caso por condición (1 a 9), en los dos 'desde'", () => {
  for (const [desde, np0] of [["sin_uso", {}], ["vaciando", { estado: "vaciando", saldo_decision: "devolver" }]]) {
    const no = (que, extra = {}, np = {}) => assert.equal(E.puedeEliminarse(datos(extra, { ...np0, ...np }), { desde, auto: false, ajusteId: AJ_ID }).ok, false, `${desde}: ${que}`)
    assert.equal(E.puedeEliminarse(datos({}, np0), { desde, auto: false, ajusteId: AJ_ID }).ok, true)
    for (const x of [{ sucursal: "17" }, { sucursal: null }, { numero: "NP2 0001-00007100" }, { numero: null }, { zomatik_codigo: null }, { zomatik_codigo: 0 }]) no(`1 ${JSON.stringify(x)}`, {}, x)
    for (const estado of ["pendiente", "generando", "revisar", "error", "vaciar", "vaciada", "anulada"]) no(`1 estado ${estado}`, {}, { estado })
    no("2 proyecto", {}, { tipo: "proyecto" })
    no("2 traída", {}, { marca: "Traida de Zomatik - NP2 0001-00005902" })
    no("2 a mano", {}, { marca: "A mano - NP2 0001-00005902" })
    no("2 marca de otra n", {}, { marca: N.marcaNp(PED, 3) })
    no("2 marca de otro pedido", {}, { marca: N.marcaNp(OTRO, 2) })
    no("2 sin pedido", {}, { scheduled_dispatch_id: null })
    for (const pedido of [null, { status: "scheduled" }, { status: "suspended" }]) no("3 pedido", { pedido })
    no("4 otro pedido activo", { usos: [usoBase({ id: "u9", pedido: { id: OTRO, status: "scheduled", dispatched_m3: 0 } })] })
    no("4 despachado", { usos: [usoBase()] }) // sin la 9001 delante, los 38,5 son de esta
    no("4 foto de un uso desvinculado", { usos: [uso9001, usoBase(), usoBase({ id: "u8", activo: false, despachado_fijo: 1 })] })
    no("5 remito (también anulado)", { remitos: 1 })
    for (const estado of ["pendiente", "generando", "revisar", "error"]) no(`6 ajuste ${estado}`, { ajustes: [AJ, { id: "x", estado, paso: "leer_np", con_factura: null }] })
    no("6 con factura", { ajustes: [AJ, { id: "x", estado: "nada", paso: "x", con_factura: true }] })
    no("7 elegida por un pedido activo", { elegida: true })
    no("8 decisión del saldo", {}, { saldo_decision: "cerrada" })
    no("9 cliente sin vincular", { clienteCodigo: null })
    no("9 fórmula sin vincular", { articuloCodigo: null })
  }
  assert.equal(E.puedeEliminarse(datos({}, { paso: "sin_autorizar" }), { desde: "sin_uso", auto: false, ajusteId: AJ_ID }).ok, false)
  assert.equal(E.puedeEliminarse(datos({}, { saldo_decision: "devolver" }), { desde: "sin_uso", auto: false, ajusteId: AJ_ID }).ok, false)
  assert.equal(E.puedeEliminarse(datos({}, { estado: "vaciando", saldo_decision: null }), { desde: "vaciando", auto: false }).ok, false)
  // una esSinUso (también la _fallo) no cuenta como ajuste sin terminar
  assert.equal(E.puedeEliminarse(datos({ ajustes: [{ ...AJ, paso: "np_sin_uso_fallo" }] }), { desde: "sin_uso", auto: false, ajusteId: AJ_ID }).ok, true)
})

test("puedeEliminarse: 10 (todo remitido) solo en el automático; con la NP ya bloqueada no mira estado, paso ni decisión", () => {
  assert.equal(E.puedeEliminarse(datos({ todoRemitido: false }), { desde: "sin_uso", auto: true, ajusteId: AJ_ID }).ok, false)
  assert.equal(E.puedeEliminarse(datos({ todoRemitido: false }), { desde: "sin_uso", auto: false, ajusteId: AJ_ID }).ok, true)
  const bloqueada = { estado: "revisar", paso: E.PASO_ELIMINAR_ENVIADO, saldo_decision: "devolver" }
  assert.equal(E.puedeEliminarse(datos({}, bloqueada), { desde: "sin_uso", auto: true, ajusteId: AJ_ID, bloqueada: true }).ok, true)
  assert.equal(E.puedeEliminarse(datos({ remitos: 1 }, bloqueada), { desde: "sin_uso", auto: true, ajusteId: AJ_ID, bloqueada: true }).ok, false)
})

test("motivoEliminar: ASCII, con la marca; cancelado; marca que no es la del pedido → null", () => {
  assert.equal(E.motivoEliminar(npBase(), "completed"), MOTIVO)
  assert.equal(E.motivoEliminar(npBase(), "cancelled"), "Sistema Rebucret - NP de pedido cancelado - pedido aaaa1111 - NP 2")
  assert.equal(E.motivoEliminar(npBase({ marca: "otra" }), "completed"), null)
  assert.ok(W.rutaEliminarNp(`borrar_pedidos.php?codigo=${COD}&descripcion=${N.encodeLatin1(E.motivoEliminar(npBase(), "cancelled"))}`, "GET", COD, true))
  assert.equal(E.msjNoLaElimino("Tiene remitos por $ 1.250,50."), "Zomatik no la eliminó: Tiene remitos por. Eliminala a mano.")
  assert.equal(E.msjNoLaElimino(null), "Zomatik no la eliminó. Eliminala a mano.")
})

// ===========================================================================
// 2. Lista cerrada y navegador
// ===========================================================================

test("rutaEliminarNp: con borrar, ÚNICAMENTE la URL exacta de esa NP", () => {
  assert.equal(W.rutaEliminarNp(URL_BORRAR, "GET", COD, true), true)
  const d = "&descripcion=Sistema%20Rebucret%20-%20NP%20sin%20uso"
  for (const r of [
    URL_BORRAR.replace("990002", "990003"), URL_BORRAR.replace("990002", "9900020"), `borrar_pedidos.php?codigo=${COD}`, `borrar_pedidos.php?codigo=${COD}&descripcion=`,
    `borrar_pedidos.php?codigo=${COD}&descripcion=NP%20sin%20uso`, `borrar_pedidos.php?codigo=${COD}&descripcion=Sistema%20Rebucret%20-%20`,
    `${URL_BORRAR}&x=1`, `${URL_BORRAR}%26x=1`, `${URL_BORRAR}#x`, `${URL_BORRAR}\n`, `borrar_pedidos.php?codigo=${COD}&descripcion=Sistema+Rebucret+-+NP`, URL_BORRAR.replaceAll("%20", "+"),
    `borrar_pedidos.php?descripcion=Sistema%20Rebucret%20-%20NP&codigo=${COD}`, URL_BORRAR.toUpperCase(), URL_BORRAR.replace("borrar_pedidos", "Borrar_Pedidos"), URL_BORRAR.replace("Sistema", "sistema"),
    `borrar_pedidos.php?codigo=${COD}&codigo=${COD}${d}`, `borrar_pedidos.php?codigo=${COD}${d}&codigo=1`, `borrar_pedidos.php?codigo[]=${COD}${d}`, `x/borrar_pedidos.php?codigo=${COD}${d}`,
    `borrar_remitos.php?codigo=${COD}${d}`, `borrar_pedidosdevolucion.php?codigo=${COD}${d}`, `borrar_pedidos.php?codigo=0${COD}${d}`, `${URL_BORRAR}${"a".repeat(130)}`,
    // con borrar no vale ninguna otra ruta, ni siquiera las de lectura
    `modificar_pedidos.php?codigo=${COD}`, `modificar_remitos.php?pedido=${COD}`, "listado_pedidos.php",
  ]) assert.equal(W.rutaEliminarNp(r, "GET", COD, true), false, r)
  assert.equal(W.rutaEliminarNp(URL_BORRAR, "POST", COD, true), false)
  for (const n of [0, -1, 1.5, NaN]) assert.equal(W.rutaEliminarNp(URL_BORRAR, "GET", n, true), false)
})

test("rutaEliminarNp: sin borrar, solo la lectura atada a esa NP; nunca la de borrar", () => {
  const manage = `manage_remitos.php?remitos=0&fcliente=15893&fobra=0&fcomprobante=19&fstdeposito=116&fdeposito=116&fpedido=${COD}&rnd=7`
  for (const r of [`modificar_pedidos.php?codigo=${COD}`, `_comprobantes.php?ftarget=pedidos&ftargetid=${COD}&rnd=7`, `manage_pedidos.php?pedidos=${COD}&pedidos_unico=1&rnd=7`, `modificar_remitos.php?pedido=${COD}`, manage]) {
    assert.equal(W.rutaEliminarNp(r, "GET", COD), true, r)
    assert.equal(W.rutaEliminarNp(r, "POST", COD), false, r)
    assert.equal(W.rutaEliminarNp(r, "GET", COD + 1), false, r)
  }
  for (const r of [URL_BORRAR, `${manage}&fborrar=1`, `${manage}&faccion=1`, `${manage}&fitems=1`, `${manage}&fautorizar=1`, `${manage}&farticulo=1`, `${manage}&borrar=1`, `${manage}&fpedido=${COD}`, `${manage}&f%62orrar=1`, manage.replace("remitos=0", "remitos=5"),
    `modificar_remitos.php?codigo=${COD}`, "grabar_remitos.php?codigo=0", `grabar_pedidos.php?codigo=${COD}`, `set_pedidos_entregaaprobada.php?codigo=${COD}`, `generar_pedido.php?codigo=${COD}`, `_autorizarpedido.php?autorizar=${COD}`])
    assert.equal(W.rutaEliminarNp(r, "GET", COD), false, r)
})

test("ningún otro grupo de la lista cerrada acepta borrar_pedidos", () => {
  for (const r of [URL_BORRAR, `borrar_pedidos.php?codigo=${COD}`, "borrar_pedidos.php"]) for (const m of ["GET", "POST"]) {
    assert.equal(W.rutaPermitida(r, m), false)
    assert.equal(W.rutaEscrituraNp(r, m), false)
    assert.equal(W.rutaEscrituraZ1(r, m, COD, COD), false)
    assert.equal(W.rutaEscrituraAjuste(r, m, COD), false)
    assert.equal(W.rutaLecturaNp(r, m, COD), false)
    assert.equal(W.rutaEliminarNp(r, m, COD), false)
  }
})

test("navegador: sin llave o con la de otra NP no arranca; el permiso de borrar vale para ESA llamada y una sola vez; ningún otro navegador lo acepta", async (t) => {
  const C = await import("../zomatik/cliente.ts")
  const llave = { eliminar: true, plantId: CAN, npCodigo: COD, modo: "manual" }
  const pedidos = []
  t.mock.method(globalThis, "fetch", async (url, o) => {
    const ruta = String(url).replace(/^https:\/\/[^/]+\//, "")
    pedidos.push(`${o.method} ${ruta}`)
    if (/^borrar_/.test(ruta)) return new Response("", { status: 302, headers: { location: "listado_pedidos.php" } })
    return new Response("<html></html>", { status: 200, headers: /^index/.test(ruta) ? { "set-cookie": "PHPSESSID=abc; path=/" } : {} })
  })
  await assert.rejects(C.navegadorEliminarNp(null, COD), /apagado/)
  await assert.rejects(C.navegadorEliminarNp({ ...llave, eliminar: false }, COD), /apagado/)
  await assert.rejects(C.navegadorEliminarNp(llave, COD + 1), /otra NP/)
  await assert.rejects(C.navegadorEliminarNp({ ...llave, npCodigo: 0 }, 0), /otra NP/)
  assert.equal(pedidos.length, 0, "no salió nada")
  const antes = { u: process.env.ZOMATIK_USER, p: process.env.ZOMATIK_PASS }
  Object.assign(process.env, { ZOMATIK_USER: "x", ZOMATIK_PASS: "y" })
  try {
    const nav = await C.navegadorEliminarNp(llave, COD)
    const borrados = () => pedidos.filter((x) => /borrar/.test(x))
    await assert.rejects(nav.get(URL_BORRAR), /no permitida/) // sin el permiso en la llamada
    await assert.rejects(nav.get(URL_BORRAR.replace(String(COD), "1"), { borrarNp: true }), /no es la de esta NP/)
    await assert.rejects(nav.get(`modificar_pedidos.php?codigo=${COD}`, { borrarNp: true }), /no es la de esta NP/)
    await assert.rejects(nav.post(URL_BORRAR, new Uint8Array(), "x"), /no permitida/)
    await assert.rejects(nav.post(`grabar_pedidos.php?codigo=${COD}`, new Uint8Array(), "x"), /no permitida/)
    await nav.get(`modificar_pedidos.php?codigo=${COD}`)
    assert.equal(borrados().length, 0)
    const r = await nav.get(URL_BORRAR, { borrarNp: true })
    assert.deepEqual([r.status, r.location], [302, "listado_pedidos.php"])
    assert.deepEqual(borrados(), [`GET ${URL_BORRAR}`])
    assert.ok(!pedidos.includes("GET listado_pedidos.php"), "no sigue la redirección")
    await assert.rejects(nav.get(URL_BORRAR, { borrarNp: true }), /ya se mandó una vez/)
    for (const otro of [await C.navegadorNp({ activo: true, plantId: CAN }), await C.navegadorZ1({ remitir: true, plantId: CAN }), await C.navegadorAjuste({ ajustar: true, plantId: CAN }, COD), await C.navegadorLectura(), await C.navegadorLecturaNp(COD)])
      await assert.rejects(otro.get(URL_BORRAR, { borrarNp: true }), /no permitida/)
    assert.equal(borrados().length, 1)
  } finally {
    for (const [k, v] of [["ZOMATIK_USER", antes.u], ["ZOMATIK_PASS", antes.p]]) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
})

test("borrarEnListado: los dos argumentos exactos, de esa fila; sin ícono, otro código o dos íconos → null", () => {
  const fila = llenar(fx("fila-listado.html"), { CODIGO: COD, NUMERO: NUM })
  assert.equal(N.borrarEnListado(`<table>${fila}</table>`, COD), NUM)
  assert.equal(N.borrarEnListado(`<table>${fila.replace(`','${NUM}')`, "','NP2 0001-00005903')")}</table>`, COD), "NP2 0001-00005903") // quien llama lo compara
  for (const h of [fila.replace(`borrar_pedidos.php?codigo=${COD}`, "borrar_pedidos.php?codigo=1"), fila.replace(/<a href="#" onclick=.*?<\/a>/, ""), fila.replace(`,'${NUM}'`, ""), fila.replace("borrar_pedidos", "borrar_remitos"), fila.replace("</b>", "</b><a onclick=\"BorrarConPregunta('otra.php','x')\">x</a>")])
    assert.equal(N.borrarEnListado(`<table>${h}</table>`, COD), null)
  assert.equal(N.borrarEnListado(`<table>${fila}</table>`, 990003), null)
})

test("opcionSeleccionada: 1, 0, ninguna elegida, sin el SELECT", () => {
  const s = (o) => `<select name="otro"><option value="9" selected>x</option></select><select name="estado">${o}</select>`
  assert.equal(N.opcionSeleccionada(s('<option value="0">I</option><option value="1" selected>A</option>'), "estado"), "1")
  assert.equal(N.opcionSeleccionada(s('<option value="0" selected>I</option><option value="1">A</option>'), "estado"), "0")
  assert.equal(N.opcionSeleccionada(s('<option value="0">I</option><option value="1">A</option>'), "estado"), null)
  assert.equal(N.opcionSeleccionada('<input name="estado" value="1">', "estado"), null)
  assert.equal(N.opcionSeleccionada("<select name=estado><option value=0>I<option value=1 selected>A</select>", "estado"), "1")
})

// ===========================================================================
// 3. Zomatik simulado y la lectura (5.2)
// ===========================================================================

/** Zomatik con la NP2 5902. `z.borrados`: los GET de borrar que llegaron; `z.intentos`: los que se quisieron mandar. `alBorrar`: qué hace Zomatik con él. */
function zomatik(o = {}) {
  const z = { existe: true, borrados: [], intentos: 0, llamadas: [], suc: "18", o }
  const fila = (cod, num, f = (x) => x) => f(llenar(fx("fila-listado.html"), { CODIGO: cod, NUMERO: num }))
  const conSuc = (h) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${o.suc ?? z.suc}" selected>S</option></select></form>${h}`)
  const abierta = () => {
    if (o.abre) return o.abre(z)
    const elegido = z.existe ? "1" : "0"
    return resp(llenar(fx("np-abierta.html"), { CODIGO: COD, PROYECTO: o.proyecto ?? 0, CLIENTE: o.cliente ?? 15893, OBS: o.marca ?? `Obra - ${MARCA}`, NUMERO: o.numero ?? "0001-00005902", ESTADO: o.estado ?? `<option value="0"${elegido === "0" ? " selected" : ""}>Invisible</option><option value="1"${elegido === "1" ? " selected" : ""}>Activo</option>` }))
  }
  const responder = async (m, ruta, cuerpo, opciones, puedeBorrar) => {
    z.llamadas.push({ m, ruta })
    o.alLlamar?.(m, ruta, z)
    if (m === "GET" && /^borrar_/.test(ruta)) {
      assert.ok(puedeBorrar && opciones?.borrarNp === true, "borrar sin permiso")
      assert.ok(W.rutaEliminarNp(ruta, m, COD, true), ruta)
      z.borrados.push(ruta)
      return o.alBorrar ? o.alBorrar(z) : ((z.existe = false), resp("", 302, "listado_pedidos.php"))
    }
    assert.ok(W.rutaPermitida(ruta, m) || (m === "GET" && (puedeBorrar ? W.rutaEliminarNp(ruta, m, COD) : W.rutaLecturaNp(ruta, m, COD))), `fuera de la lista cerrada: ${m} ${ruta}`)
    if (o.cae?.(m, ruta, z)) throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" })
    if (m === "GET" && ruta === "listado_pedidos.php") return resp(fx("listado-buscador.html", "zomatik-np"))
    if (m === "POST") {
      const num = new URLSearchParams(cuerpo).get("bus_numero")
      const vecina = num.length < 13 ? fila(990001, "NP2 0001-00005901") : ""
      if (o.listadoRaro) return conSuc(o.listadoRaro)
      return conSuc(`<table>${vecina}${z.existe ? fila(o.codigoFila ?? COD, NUM, o.fila) : ""}${o.otraFila ?? ""}</table>${o.pie ?? ""}`)
    }
    if (/^modificar_pedidos/.test(ruta)) return abierta()
    if (/^manage_pedidos/.test(ruta)) return resp(o.detalle ?? llenar(fx(o.facturada ? "detalle-np-facturada.html" : "detalle-np.html", "zomatik-ajuste"), { CANT: o.cant ?? "4.000", TOTAL: "x" }))
    if (/^_comprobantes/.test(ruta)) return o.comprobantes === null ? resp("<html>Error</html>", 500) : resp(fx(o.comprobantes ?? "comprobantes-sin-nada.html", "zomatik-ajuste"))
    if (/^modificar_remitos/.test(ruta)) return resp(o.sinRemito ? "<html></html>" : fx("remito-alta.html", "zomatik-z1").replace('value="24661"', `value="${o.clienteRemito ?? 15893}"`))
    if (/^manage_remitos/.test(ruta)) return resp(o.pendientes ?? llenar(fx("pendientes.html"), { CODIGO: o.pedidoPendiente ?? COD, PEND: o.pend ?? "4.000", OTRO: o.otroPendiente ?? "" }))
    throw new Error(`no simulada: ${m} ${ruta}`)
  }
  const nav = (puedeBorrar) => {
    let usado = false
    return {
      async sucursal(id) { z.suc = id; return true },
      async get(ruta, op) {
        if (op?.borrarNp) { z.intentos++; assert.equal(usado, false, "dos veces"); usado = true }
        return responder("GET", ruta, null, op, puedeBorrar)
      },
      async post(ruta, c) { return responder("POST", ruta, latin1(c), null, puedeBorrar) },
    }
  }
  z.abiertos = []
  z.mails = []
  z.dep = {
    navegador: async (llave, codigo) => (z.abiertos.push(["eliminar", llave, codigo]), o.sinEntrar ? Promise.reject(new Error("x")) : nav(true)),
    navegadorLectura: async (codigo) => (z.abiertos.push(["lectura", null, codigo]), nav(false)),
    avisarError: async (_s, t, l) => (z.mails.push([t, l]), { enviado: true }),
  }
  z.nav = nav(true)
  return z
}
const dRobot = (extra = {}) => ({ codigo: COD, numero: NUM, comprobante: "16", marca: MARCA, clienteCodigo: 15893, articulo: { codigo: 10090020, nombre: "H21-620-10 C (CAN)" }, m3: 4, fibra: null, deposito: 116, motivo: MOTIVO, ...extra })
const leerRobot = async (o, d = {}) => {
  const z = zomatik(o)
  const r = await R.leerParaEliminar(z.nav, dRobot(d), { azar: () => 7 })
  assert.equal(z.borrados.length, 0, "leer no borra nunca")
  return r
}

test("leerParaEliminar: la 5902 cumple; leer no manda ningún borrar", async () => assert.deepEqual(await leerRobot({}), { estado: "cumple" }))

test("leerParaEliminar: un caso por control → no_cumple", async () => {
  const casos = {
    "no está en el listado": { listadoRaro: "<table></table>" },
    "otro código en la fila": { codigoFila: 990003 },
    "dos filas con el número": { otraFila: llenar(fx("fila-listado.html"), { CODIGO: 990005, NUMERO: NUM }) },
    "remitida": { fila: (f) => f.replace("<b>PEN</b>", "<b>REM</b>") },
    "sin autorizar": { fila: (f) => f.replace(/<a href="modificar_remitos[^<]*<\/a>/, `<a href="#" onclick="Autorizar(${COD})">A</a>`) },
    "sin el link REMITO": { fila: (f) => f.replace(/<a href="modificar_remitos[^<]*<\/a>/, "") },
    "en rojo": { fila: (f) => f.replace('<td class="itemlistado">', '<td class="itemlistado" bgcolor="#fe8181">') },
    "ícono con otro número": { fila: (f) => f.replace(`,'${NUM}'`, ",'NP2 0001-00005903'") },
    "ícono con otro comprobante": { fila: (f) => f.replace(`,'${NUM}'`, ",'NP 0001-00005902'") },
    "sin el ícono": { fila: (f) => f.replace(/<a href="#" onclick=.*?<\/a>/, "") },
    "otro número adentro": { numero: "0001-00005903" },
    "sin la marca": { marca: "Cargada a mano" },
    "marca de otra NP": { marca: N.marcaNp(PED, 21) },
    "otro cliente": { cliente: 99999 },
    "inactiva": { estado: '<option value="0" selected>I</option><option value="1">A</option>' },
    "sin estado elegido": { estado: '<option value="1">A</option>' },
    "de un proyecto": { proyecto: 576 },
    "sin el Grabar (factura)": { facturada: true },
    "otra cantidad": { cant: "4.500" },
    "con remito y factura": { comprobantes: "comprobantes-con-factura.html" },
    "con factura y sin remito": { comprobantes: "../zomatik-np-traer/comprobantes-solo-factura.html" },
    "el remito es de otro cliente": { clienteRemito: 24661 },
    "pendiente menor": { pend: "3.000" },
    "pendiente de otra NP": { pedidoPendiente: 990001 },
    "un pendiente de más": { otroPendiente: llenar(fx("pendientes.html"), { CODIGO: COD, PEND: "1.000", OTRO: "" }).match(/<tr><td class="campoformulario">[\s\S]*?<\/tr>/)[0].replaceAll("5349424", "5349425") },
  }
  for (const [que, o] of Object.entries(casos)) assert.equal((await leerRobot(o)).estado, "no_cumple", que)
  const detalle = llenar(fx("detalle-np.html", "zomatik-ajuste"), { CANT: "4.000", TOTAL: "x" })
  const dos = detalle.replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + x.replaceAll("5349424", "5349425"))
  assert.equal((await leerRobot({ detalle: dos })).estado, "no_cumple", "renglón de más")
  assert.equal((await leerRobot({}, { articulo: { codigo: 1, nombre: "OTRO" } })).estado, "no_cumple", "otro artículo")
  assert.equal((await leerRobot({}, { deposito: null })).estado, "no_cumple", "sin depósito")
})

test("leerParaEliminar: lo que no se entiende o no se pudo leer → ilegible", async () => {
  const casos = {
    "otra sucursal": { suc: "17" },
    "paginado": { pie: "Pagina 1 de 3" },
    "la búsqueda trae otras": { otraFila: llenar(fx("fila-listado.html"), { CODIGO: 990001, NUMERO: "NP2 0001-00005901" }) },
    "no abre la NP": { abre: () => resp("<html>Error</html>") },
    "detalle ilegible": { detalle: "<html>Error</html>" },
    "comprobantes ilegibles": { comprobantes: null },
    "no abre el remito": { sinRemito: true },
    "sin pendientes": { pendientes: "<table></table>" },
    "se corta la red": { cae: (m, r) => /^_comprobantes/.test(r) },
  }
  for (const [que, o] of Object.entries(casos)) assert.equal((await leerRobot(o)).estado, "ilegible", que)
})

test("leerParaEliminar con fibra: el renglón de la fibra con sus kg; sin él, con otros kg, o de más → no", async () => {
  const fila = (h, re) => h.match(re)[0]
  const detalle = llenar(fx("detalle-np.html", "zomatik-ajuste"), { CANT: "4.000", TOTAL: "x" })
  const rDet = fila(detalle, /<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>/)
  const conFibra = (kg) => detalle.replace(rDet, rDet + rDet.replaceAll("5349424", "5349425").replace("10090020", "10099016").replaceAll("H21-620-10 C (CAN)", "MACRO FIBRA").replaceAll("4.000", kg))
  const pend = fx("pendientes.html")
  const rPen = fila(pend, /<tr><td class="campoformulario">[\s\S]*?<\/tr>/)
  const pendFibra = (kg) => llenar(pend, { OTRO: rPen.replaceAll("5349424", "5349425").replace("10090020 - H21-620-10 C (CAN)", "10099016 - MACRO FIBRA").replaceAll("{{PEND}}", kg), CODIGO: COD, PEND: "4.000" })
  const fibra = { codigo: 10099016, nombre: "MACRO FIBRA", kg: 8 }
  assert.deepEqual(await leerRobot({ detalle: conFibra("8.000"), pendientes: pendFibra("8.000") }, { fibra }), { estado: "cumple" })
  assert.equal((await leerRobot({}, { fibra })).estado, "no_cumple")
  assert.equal((await leerRobot({ detalle: conFibra("9.000"), pendientes: pendFibra("9.000") }, { fibra })).estado, "no_cumple")
  assert.equal((await leerRobot({ detalle: conFibra("8.000"), pendientes: pendFibra("7.000") }, { fibra })).estado, "no_cumple")
  assert.equal((await leerRobot({ detalle: conFibra("8.000"), pendientes: pendFibra("8.000") })).estado, "no_cumple") // el sistema dice que no lleva
})

test("verificarEliminada: eliminada, sigue y dudosa (en todas las demás combinaciones)", async () => {
  const ver = async (o, existe) => {
    const z = zomatik(o)
    z.existe = existe
    return (await R.verificarEliminada(z.nav, { codigo: COD, numero: NUM, marca: MARCA })).estado
  }
  assert.equal(await ver({}, false), "eliminada")
  assert.equal(await ver({ abre: () => resp("<html>No existe</html>") }, false), "eliminada")
  assert.equal(await ver({ estado: '<option value="1">A</option>' }, false), "eliminada")
  assert.equal(await ver({}, true), "sigue")
  assert.equal(await ver({ estado: '<option value="1" selected>A</option>' }, false), "dudosa") // no está en el listado pero abre activa
  assert.equal(await ver({ abre: () => resp("", 302, "listado_pedidos.php") }, false), "dudosa")
  assert.equal(await ver({ abre: () => resp("", 500) }, false), "dudosa")
  assert.equal(await ver({ estado: '<option value="0" selected>I</option>' }, true), "dudosa")
  assert.equal(await ver({ marca: "otra" }, true), "dudosa")
  assert.equal(await ver({ suc: "17" }, false), "dudosa")
  assert.equal(await ver({ cae: () => true }, false), "dudosa")
})

// ===========================================================================
// 4. El servidor (base simulada)
// ===========================================================================

function baseFalsa(tablas, { antes, falla } = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.uno = false }
    select() { return this }
    eq(c, v) { const [a, b] = c.split("->>"); this.f.push((r) => (b ? r[a]?.[b] : r[c]) === v); return this }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    order(c) { this.ord = c; return this }
    limit(n) { this.lim = n; return this }
    maybeSingle() { this.uno = true; return this }
    update(v) { this.op = "update"; this.v = v; return this }
    insert(v) { this.op = "insert"; this.v = v; return this }
    delete() { this.op = "delete"; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      antes?.(this, db)
      if (falla?.(this, db)) return { data: null, error: { code: "08006", message: "connection failure" } }
      const filas = (db[this.t] ||= [])
      if (this.op === "insert") { filas.push({ ...this.v, created_at: new Date().toISOString() }); return { data: null, error: null } }
      const r = filas.filter((x) => this.f.every((f) => f(x)))
      if (this.op === "update") for (const x of r) Object.assign(x, this.v)
      if (this.op === "delete") db[this.t] = filas.filter((x) => !r.includes(x))
      if (this.ord) r.sort((a, b) => String(a[this.ord]).localeCompare(String(b[this.ord])))
      const out = r.slice(0, this.lim ?? undefined).map((x) => ({ ...x }))
      return { data: this.uno ? out[0] ?? null : out, error: null }
    }
  }
  const rpcs = {
    zomatik_robot_tomar: ({ p_quien }) => { if (db.turno && db.turno !== p_quien) return false; db.turno = p_quien; return true },
    zomatik_robot_soltar: ({ p_quien }) => { if (db.turno === p_quien) db.turno = null; return null },
    zomatik_np_tomar: ({ p_id, p_desde, p_a }) => {
      const r = db.zomatik_np.find((x) => x.id === p_id)
      if (!r || !p_desde.includes(r.estado)) return []
      const previo = { np_id: r.id, estado_anterior: r.estado, paso_anterior: r.paso }
      Object.assign(r, { estado: p_a, en_curso_desde: new Date().toISOString(), intentos: (r.intentos || 0) + 1 })
      return [previo]
    },
    // Como la función SQL: una NP con saldo_decision devolver / cerrada no se le da a otro pedido
    zomatik_np_reservar: ({ p_np, p_pedido, p_m3 }) => {
      const np = db.zomatik_np.find((x) => x.id === p_np)
      if (!np || ["anulada", "vaciar", "vaciando", "vaciada"].includes(np.estado) || ["devolver", "cerrada"].includes(np.saldo_decision)) return 0
      db.zomatik_np_uso.push({ id: "u-nuevo", np_id: p_np, scheduled_dispatch_id: p_pedido, m3: p_m3, activo: true, created_at: new Date().toISOString(), despachado_fijo: null })
      return p_m3
    },
  }
  return { db, from: (t) => new Q(t), rpc: async (n, a) => { if (!rpcs[n]) throw new Error(`rpc no simulada: ${n}`); return { data: rpcs[n](a), error: null } } }
}

/** caso demo en la base: pedido de 50 completo en 38,5, remitido contra la 9001; la 5902 sin uso. */
function casoDemo({ llave = true, np = {}, ajuste = {}, opciones, extra = {} } = {}) {
  const usos = [["u1", "np-9001", 46, 11], ["u2", NP_ID, 4, 12]].map(([id, np_id, m3, h]) => ({ id, np_id, scheduled_dispatch_id: PED, m3, activo: true, motivo: null, created_at: `2026-11-30T${h}:00:00Z`, despachado_fijo: null }))
  return baseFalsa({
    plants: [{ id: CAN, name: "Canning" }],
    zomatik_np_config: [{ plant_id: CAN, activo: true, desde: null, deposito: 116, exigir_np: "aviso", aviso_hasta: null }],
    scheduled_dispatches: [{ id: PED, status: "completed", quantity_m3: 50, dispatched_m3: 38.5, plant_id: CAN, client_id: "c1", formula_id: "f1" }],
    zomatik_np: [
      { ...npBase({ id: "np-9001", n: 1, marca: "Traida de Zomatik - NP2 0001-00009001", numero: "NP2 0001-00009001", zomatik_codigo: 990010, scheduled_dispatch_id: null }), plant_id: CAN, client_id: "c1", formula_id: "f1", m3: 46, intentos: 0, updated_at: "2026-11-30T12:00:00Z" },
      { ...npBase(), plant_id: CAN, client_id: "c1", formula_id: "f1", m3: 4, fecha: "2026-11-30", mensaje: null, intentos: 0, en_curso_desde: null, proximo_intento: null, created_at: "2026-11-30T12:00:00Z", updated_at: "2026-11-30T12:00:00Z", ...np },
    ],
    zomatik_np_uso: usos,
    zomatik_np_ajustes: [{ id: AJ_ID, np_id: NP_ID, scheduled_dispatch_id: PED, plant_id: CAN, estado: "revisar", paso: "np_sin_uso", tipo: null, con_factura: null, origen: "finalizar", intentos: 0, mensaje: "La NP quedó sin uso", updated_at: "2026-11-30T15:00:00Z", created_at: "2026-11-30T15:00:00Z", ...ajuste }],
    dispatches: [{ id: "d1", scheduled_dispatch_id: PED, quantity_m3: 38.5, is_test_dispatch: false }, { id: "d2", scheduled_dispatch_id: PED, quantity_m3: 1, is_test_dispatch: true }],
    zomatik_remitos: [{ id: "r1", np_id: "np-9001", scheduled_dispatch_id: PED, m3: 38.5, estado: "ok", remito_estado: "ok" }],
    zomatik_remito_despachos: [{ remito_id: "r1", dispatch_id: "d1", m3: 38.5 }],
    zomatik_np_pedido: [], clients: [{ id: "c1", zomatik_codigo: 15893 }], formulas: [{ id: "f1", zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" }],
    zomatik_articulos: [{ codigo: 10090020, nombre: "H21-620-10 C (CAN)" }], activity_log: [],
    integraciones: llave === true ? [{ clave: `np_eliminar_sin_uso:${CAN}`, valor: "si" }] : llave ? [{ clave: `np_eliminar_sin_uso:${CAN}`, valor: llave }] : [],
    ...extra,
  }, opciones)
}
const la = (b) => b.db.zomatik_np.find((x) => x.id === NP_ID)
const el = (b) => b.db.zomatik_np_ajustes.find((x) => x.id === AJ_ID)
const eliminar = (b, z, o = {}) => ES.eliminarNp(b, NP_ID, { desde: "sin_uso", modo: "llave", auto: true, ajusteId: AJ_ID, usuario: "sistema", inicio: Date.now(), renovar: async () => {}, dep: z.dep, ...o })
const auto = (b, z, o = {}) => ES.eliminarSinUso({ usuario: "sistema", inicio: Date.now(), sb: b, dep: z.dep, ...o })
const recuperar = (b, z) => ES.recuperarEliminaciones({ usuario: "sistema", inicio: Date.now(), sb: b, dep: z.dep })
const hace = (min) => new Date(Date.now() - min * 60_000).toISOString()
const GERENCIAL = { name: "VENDEDOR DEMO", tipo: "gerencial" }
const cuerpo = (extra = {}) => ({ np_id: NP_ID, ajuste_id: AJ_ID, motivo: "no se usó", numero: NUM, ...extra })
const boton = (b, z, body = cuerpo(), u = GERENCIAL) => ES.pedirEliminar(u, body, { inicio: Date.now(), sb: b, dep: z.dep })

test("eliminarNp, la 5902: orden exacto lee → bloquea → relee → Actividad → UN GET → verifica con lectura; la base queda cerrada y la 9001 no cambia", async () => {
  const orden = []
  const b = casoDemo({ opciones: { antes: (q, db) => {
    const x = db.zomatik_np?.find((n) => n.id === NP_ID)
    if (q.t === "zomatik_np" && q.op === "update" && q.v.paso === E.PASO_ELIMINAR_ENVIADO) orden.push("bloquea")
    if (q.t === "zomatik_remitos" && q.op === "select") orden.push(x.paso === E.PASO_ELIMINAR_ENVIADO ? "relee base" : "lee base")
    if (q.t === "activity_log" && q.op === "insert") orden.push(`actividad: ${q.v.details["Qué pasó"]}`)
    if (q.t === "zomatik_np" && q.op === "update" && q.v.estado === "anulada") orden.push("cierra")
  } } })
  const z = zomatik({ alLlamar: (_m, ruta) => { if (/^borrar_/.test(ruta)) { orden.push("GET"); assert.deepEqual([la(b).estado, la(b).paso, la(b).saldo_decision], ["revisar", "eliminar_enviado", "devolver"]) } else if (orden.at(-1) !== "zomatik") orden.push("zomatik") } })
  const antes9001 = JSON.stringify(b.db.zomatik_np[0])
  const r = await eliminar(b, z)
  assert.deepEqual(r, { estado: "eliminada", mandado: true, mensaje: `${NUM} eliminada en Zomatik.` })
  // El orden de la primera vez de cada cosa, y que después del GET Zomatik solo se lee
  const pasos = ["lee base", "zomatik", "bloquea", "relee base", `actividad: Se manda a eliminar en Zomatik: ${NUM}`, "GET", "cierra", `actividad: NP eliminada en Zomatik: ${NUM}`]
  assert.deepEqual([...new Set(orden)], pasos)
  assert.ok(orden.lastIndexOf("zomatik") > orden.indexOf("GET") && orden.lastIndexOf("zomatik") < orden.indexOf("cierra"), orden.join(" | "))
  assert.deepEqual([z.borrados, z.intentos], [[URL_BORRAR], 1])
  assert.deepEqual(z.abiertos.map((x) => [x[0], x[2]]), [["eliminar", COD], ["lectura", COD]])
  assert.deepEqual(z.abiertos[0][1], { eliminar: true, plantId: CAN, npCodigo: COD, modo: "llave" })
  assert.deepEqual([la(b).estado, la(b).paso, la(b).saldo_decision, la(b).en_curso_desde], ["anulada", "eliminada", "cerrada", null])
  assert.match(la(b).mensaje, /^Eliminada en Zomatik \(robot, \d\d\/\d\d\)\.$/)
  assert.deepEqual([el(b).estado, el(b).paso, el(b).resuelto_por], ["nada", "eliminada", "sistema"])
  const uso = b.db.zomatik_np_uso.find((u) => u.np_id === NP_ID)
  assert.deepEqual([uso.activo, uso.despachado_fijo], [false, 0])
  assert.equal(JSON.stringify(b.db.zomatik_np[0]), antes9001)
  assert.equal(b.db.zomatik_np_uso[0].activo, true)
  assert.deepEqual(b.db.activity_log.map((x) => x.action), ["editar", "borrar"])
  assert.equal(z.mails.length, 0)
})

test("eliminarNp: cualquier control de Zomatik que falla (remito, factura, cantidad, marca, cliente, ilegible…) → 0 GET de borrar y la base sin tocar", async () => {
  for (const [o, estado] of [[{ comprobantes: "comprobantes-con-factura.html" }, "no_cumple"], [{ facturada: true }, "no_cumple"], [{ cant: "5.000" }, "no_cumple"], [{ marca: "x" }, "no_cumple"], [{ cliente: 1 }, "no_cumple"], [{ pend: "1.000" }, "no_cumple"], [{ comprobantes: null }, "ilegible"], [{ suc: "17" }, "ilegible"], [{ sinEntrar: true }, "ilegible"], [{ cae: (m) => m === "POST" }, "ilegible"]]) {
    const b = casoDemo()
    const antes = JSON.stringify([b.db.zomatik_np, b.db.zomatik_np_ajustes, b.db.zomatik_np_uso])
    const z = zomatik(o)
    const r = await eliminar(b, z)
    assert.deepEqual([r.estado, r.mandado, z.borrados.length], [estado, false, 0], JSON.stringify(o))
    assert.equal(JSON.stringify([b.db.zomatik_np, b.db.zomatik_np_ajustes, b.db.zomatik_np_uso]), antes)
    assert.equal(b.db.activity_log.length, 0)
  }
})

test("eliminarNp: lo que dice la base se mira antes de abrir Zomatik", async () => {
  for (const b of [casoDemo({ np: { tipo: "proyecto" } }), casoDemo({ np: { marca: "A mano - x" } }), casoDemo({ extra: { clients: [{ id: "c1", zomatik_codigo: null }] } }), casoDemo({ llave: false })]) {
    const z = zomatik()
    const r = await eliminar(b, z)
    assert.deepEqual([r.estado, r.enBase, r.mandado, z.abiertos.length], ["no_cumple", true, false, 0])
  }
  // un pedido activo la eligió (aunque todavía no la use)
  const b = casoDemo()
  b.db.scheduled_dispatches.push({ id: OTRO, status: "scheduled", dispatched_m3: 0 })
  b.db.zomatik_np_pedido.push({ scheduled_dispatch_id: OTRO, np_id: NP_ID })
  assert.equal((await eliminar(b, zomatik())).enBase, true)
  // sin la NP automática de la planta, tampoco con el botón
  const c = casoDemo()
  c.db.zomatik_np_config[0].activo = false
  assert.equal((await eliminar(c, zomatik(), { modo: "manual", auto: false })).enBase, true)
})

test("eliminarNp: la NP cambió (CAS perdido) o un pedido la tomó antes del bloqueo → 0 GET; después del bloqueo no la puede tomar", async () => {
  // a) CAS perdido
  let b = casoDemo()
  let z = zomatik({ alLlamar: (_m, r) => { if (/^manage_remitos/.test(r)) la(b).saldo_decision = "cerrada" } })
  let r = await eliminar(b, z)
  assert.deepEqual([r.estado, r.mandado, z.borrados.length, la(b).estado], ["cambio", false, 0, "ok"])
  // b) otro pedido la reservó mientras se leía: se ve al releer y se desbloquea
  b = casoDemo()
  z = zomatik({ alLlamar: (_m, ruta) => {
    if (!/^manage_remitos/.test(ruta)) return
    b.db.scheduled_dispatches.push({ id: OTRO, status: "scheduled", dispatched_m3: 0 })
    b.db.zomatik_np_uso.push({ id: "u9", np_id: NP_ID, scheduled_dispatch_id: OTRO, m3: 4, activo: true, created_at: "2026-12-01T10:00:00Z", despachado_fijo: null })
  } })
  r = await eliminar(b, z)
  assert.deepEqual([r.estado, r.enBase, r.mandado, z.borrados.length], ["no_cumple", true, false, 0])
  assert.deepEqual([la(b).estado, la(b).paso, la(b).saldo_decision, la(b).en_curso_desde], ["ok", "autorizada", null, null])
  // c) se reabrió el pedido justo entonces
  b = casoDemo()
  z = zomatik({ alLlamar: (_m, ruta) => { if (/^manage_remitos/.test(ruta)) b.db.scheduled_dispatches[0].status = "scheduled" } })
  r = await eliminar(b, z)
  assert.deepEqual([r.mandado, z.borrados.length, la(b).estado], [false, 0, "ok"])
  // d) apagaron la llave mientras leía
  b = casoDemo()
  z = zomatik({ alLlamar: (_m, ruta) => { if (/^manage_remitos/.test(ruta)) b.db.integraciones = [] } })
  r = await eliminar(b, z)
  assert.deepEqual([r.mandado, z.borrados.length, la(b).estado], [false, 0, "ok"])
  // e) ya bloqueada: zomatik_np_reservar da 0
  b = casoDemo()
  let dio = null
  z = zomatik({ alBorrar: (zz) => { b.rpc("zomatik_np_reservar", { p_np: NP_ID, p_pedido: OTRO, p_m3: 4 }).then((x) => (dio = x.data)); zz.existe = false; return resp("", 302, "listado_pedidos.php") } })
  await eliminar(b, z)
  assert.equal(dio, 0)
})

test("H1: un gerencial resuelve el ajuste («Dejarla pendiente») mientras se lee Zomatik → no se manda nada y se desbloquea (pasada y botón)", async () => {
  const AS = await import("../zomatik/ajuste-servidor.ts")
  const correr = { pasada: (b, z) => auto(b, z), botón: (b, z) => boton(b, z) }
  for (const [que, f] of Object.entries(correr)) for (const [estado, paso] of [["a_mano", "np_sin_uso"], ["anulado", "np_sin_uso"], ["nada", "eliminada"], ["pendiente", null], ["revisar", "leer_np"]]) {
    const b = casoDemo()
    const z = zomatik({ alLlamar: (_m, r) => { if (/^manage_remitos/.test(r)) Object.assign(el(b), { estado, paso, resuelto_por: "OTRO GERENCIAL" }) } })
    const r = await f(b, z)
    assert.equal(z.borrados.length, 0, `${que} ${estado}`)
    if (que === "botón") assert.deepEqual([r.status, r.json.error], [409, estado === "pendiente" || paso === "leer_np" ? "No se eliminó: tiene un ajuste o un cambio sin terminar." : "No se eliminó: ya no está sin uso para revisar."])
    assert.deepEqual([la(b).estado, la(b).paso, la(b).saldo_decision, la(b).en_curso_desde], ["ok", "autorizada", null, null], `${que} ${estado}`)
    assert.deepEqual([el(b).estado, el(b).paso, b.db.activity_log.length, b.db.turno], [estado, paso, 0, null])
  }
  // lo resolvieron y hay OTRA fila sin uso de la NP: no vale, tiene que ser la misma
  for (const f of Object.values(correr)) {
    const b = casoDemo()
    const z = zomatik({ alLlamar: (_m, r) => {
      if (!/^manage_remitos/.test(r) || el(b).estado !== "revisar") return
      b.db.zomatik_np_ajustes.unshift({ ...el(b), id: "aj-otra", scheduled_dispatch_id: OTRO })
      el(b).estado = "a_mano"
    } })
    await f(b, z)
    assert.deepEqual([z.intentos, la(b).estado, la(b).paso], [0, "ok", "autorizada"])
  }
  // ya resuelto antes de empezar: ni abre Zomatik. Y sin el ajuste no hay forma de pedirlo
  for (const o of [{ ajusteId: undefined }, { ajusteId: null }, { ajusteId: "otro" }, { ajusteId: AJ_ID, estado: "a_mano" }]) {
    const b = casoDemo({ ajuste: o.estado ? { estado: o.estado } : {} })
    const z = zomatik()
    assert.equal((await eliminar(b, z, { ajusteId: o.ajusteId })).enBase, true)
    assert.deepEqual([z.abiertos.length, la(b).estado], [0, "ok"])
  }
  // de verdad, por el diálogo: lo toca justo antes del bloqueo
  const b = casoDemo()
  let hecho = null
  const z = zomatik({ alLlamar: (_m, r) => { if (/^manage_remitos/.test(r)) hecho = AS.remitirSinAjustar(PED, "OTRO GERENCIAL", { motivo: "la dejo pendiente", ajusteId: AJ_ID, eliminada: false }, b) } })
  await boton(b, z)
  assert.equal((await hecho).ok, true)
  assert.deepEqual([z.borrados.length, la(b).estado, el(b).estado], [0, "ok", "a_mano"])
  // después del bloqueo ya no se puede tocar
  const c = casoDemo({ np: { estado: "revisar", paso: "eliminar_enviado", saldo_decision: "devolver" } })
  for (const eliminada of [true, false]) assert.deepEqual(await AS.remitirSinAjustar(PED, "x", { motivo: "la dejo", ajusteId: AJ_ID, eliminada }, c), { ok: false, error: "Se está eliminando en Zomatik: esperá unos minutos." })
  assert.deepEqual([el(c).estado, la(c).saldo_decision], ["revisar", "devolver"])
})

test("H5: la NP cambió de estado mientras se leía (sigue 'autorizada' y sin decisión) → CAS perdido, 0 GET", async () => {
  for (const estado of ["vaciar", "revisar", "generando", "anulada"]) {
    const b = casoDemo()
    const z = zomatik({ alLlamar: (_m, r) => { if (/^manage_remitos/.test(r)) la(b).estado = estado } })
    const r = await eliminar(b, z)
    assert.deepEqual([r.estado, r.mandado, z.borrados.length, la(b).estado, la(b).paso], ["cambio", false, 0, estado, "autorizada"])
  }
  for (const paso of ["sin_autorizar", "autorizar_revisar"]) {
    const b = casoDemo()
    const z = zomatik({ alLlamar: (_m, r) => { if (/^manage_remitos/.test(r)) la(b).paso = paso } })
    assert.deepEqual([(await eliminar(b, z)).estado, z.borrados.length], ["cambio", 0])
  }
})

test("H5: lo que se leyó en Zomatik ya no es lo que dice la base (m³, número, cliente, artículo, fibra, depósito o el estado del pedido) → 0 GET y se desbloquea", async () => {
  const cambios = {
    "m³": (db) => { db.zomatik_np[1].m3 = 5 }, "número": (db) => { db.zomatik_np[1].numero = "NP2 0001-00005903" }, "código": (db) => { db.zomatik_np[1].zomatik_codigo = 990009 },
    cliente: (db) => { db.clients[0].zomatik_codigo = 15894 }, "artículo": (db) => { db.formulas[0].zomatik_articulo_codigo = 10090021 }, "depósito": (db) => { db.zomatik_np_config[0].deposito = 113 },
    fibra: (db) => { db.zomatik_np_config[0].fibra_articulo = 10099016; db.zomatik_np[1].fibra_kg = 8 }, pedido: (db) => { db.scheduled_dispatches[0].status = "cancelled" },
  }
  for (const [que, f] of Object.entries(cambios)) {
    const b = casoDemo()
    const z = zomatik({ alLlamar: (_m, r) => { if (/^manage_remitos/.test(r)) f(b.db) } })
    const r = await eliminar(b, z)
    assert.deepEqual([r.estado, r.enBase, r.mandado, z.borrados.length, la(b).estado, la(b).paso], ["no_cumple", true, false, 0, "ok", "autorizada"], que)
  }
})

test("eliminarNp: si no se puede escribir Actividad o falla la base al releer → 0 GET y se desbloquea; con poco tiempo, ni se bloquea", async () => {
  for (const falla of [(q) => q.t === "activity_log" && q.op === "insert", (q, db) => q.t === "zomatik_remitos" && db.zomatik_np[1].paso === E.PASO_ELIMINAR_ENVIADO]) {
    const b = casoDemo({ opciones: { falla } })
    const z = zomatik()
    await assert.rejects(eliminar(b, z))
    assert.deepEqual([z.borrados.length, la(b).estado, la(b).paso, la(b).saldo_decision], [0, "ok", "autorizada", null])
  }
  const b = casoDemo()
  const z = zomatik()
  const r = await eliminar(b, z, { inicio: Date.now() - 31_000 })
  assert.deepEqual([r.estado, r.mandado, z.borrados.length, la(b).estado], ["sin_tiempo", false, 0, "ok"])
})

test("corte en el GET (timeout): nunca se reenvía; si se eliminó igual → eliminada; si sigue → _FALLO y un mail; si no se entiende → queda y la recuperación SOLO lee", async () => {
  const corte = (hizo) => (z) => { if (hizo) z.existe = false; throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" }) }
  // se eliminó igual
  let b = casoDemo()
  let z = zomatik({ alBorrar: corte(true) })
  assert.equal((await eliminar(b, z)).estado, "eliminada")
  assert.deepEqual([z.borrados.length, z.intentos, la(b).estado], [1, 1, "anulada"])
  // sigue
  b = casoDemo()
  z = zomatik({ alBorrar: corte(false) })
  let r = await eliminar(b, z)
  assert.deepEqual([r.estado, r.mandado, z.borrados.length, z.intentos, z.mails.length], ["sigue", true, 1, 1, 1])
  assert.deepEqual([la(b).estado, la(b).paso, la(b).saldo_decision, el(b).estado, el(b).paso, el(b).mensaje], ["ok", "autorizada", null, "revisar", "np_sin_uso_fallo", "Zomatik no la eliminó. Eliminala a mano."])
  // Zomatik dijo que no, con su texto
  b = casoDemo()
  z = zomatik({ alBorrar: () => resp("<script>alert('Tiene comprobantes')</script>") })
  assert.equal((await eliminar(b, z)).mensaje, "Zomatik no la eliminó: Tiene comprobantes. Eliminala a mano.")
  // no se entiende (la red sigue caída): queda como está
  b = casoDemo()
  z = zomatik({ alBorrar: corte(true), cae: (_m, _r, zz) => zz.borrados.length > 0 })
  r = await eliminar(b, z)
  assert.deepEqual([r.estado, r.mandado, la(b).estado, la(b).paso, la(b).saldo_decision], ["dudosa", true, "revisar", "eliminar_enviado", "devolver"])
  // ni el automático, ni el botón, ni otra llamada la vuelven a mandar
  await auto(b, z)
  assert.equal((await boton(b, z)).status, 409)
  assert.equal((await eliminar(b, z, { modo: "manual", auto: false })).enBase, true)
  assert.equal(z.borrados.length, 1)
  // recuperación: antes de los 3 min no; después, con la llave apagada y solo lectura
  b.db.integraciones = []
  assert.deepEqual(await recuperar(b, z), [])
  la(b).en_curso_desde = hace(4)
  z.o.cae = undefined
  z.abiertos.length = 0
  assert.deepEqual(await recuperar(b, z), [{ id: NP_ID, estado: "eliminada" }])
  assert.deepEqual(z.abiertos.map((x) => x[0]), ["lectura"])
  assert.deepEqual([z.borrados.length, z.intentos, la(b).estado, el(b).estado, el(b).paso], [1, 1, "anulada", "nada", "eliminada"])
  assert.deepEqual(await recuperar(b, z), [])
})

test("recuperación: 6 lecturas que no se entienden → 'eliminar_dudosa' y UN mail; jamás manda nada", async () => {
  const b = casoDemo({ np: { estado: "revisar", paso: "eliminar_enviado", saldo_decision: "devolver", en_curso_desde: hace(5) } })
  const z = zomatik({ suc: "17" })
  for (let i = 1; i <= 8; i++) {
    await recuperar(b, z)
    if (la(b).paso === "eliminar_enviado") la(b).en_curso_desde = hace(5)
    assert.equal(la(b).intentos, Math.min(i, 6))
  }
  assert.deepEqual([la(b).paso, la(b).estado, la(b).mensaje, la(b).en_curso_desde], ["eliminar_dudosa", "revisar", "Se mandó a eliminar y no se pudo confirmar: miralo en Zomatik.", null])
  assert.equal(z.mails.length, 1)
  assert.equal(z.borrados.length, 0)
  assert.ok(z.abiertos.every((x) => x[0] === "lectura"))
})

test("recuperación: un corte entre bloquear y mandar → la devuelve a 'ok' sin mandar; con el robot ocupado, no toca nada", async () => {
  const b = casoDemo({ np: { estado: "revisar", paso: "eliminar_enviado", saldo_decision: "devolver", en_curso_desde: hace(4) } })
  const z = zomatik()
  b.db.turno = "otro"
  assert.deepEqual(await recuperar(b, z), [])
  assert.equal(z.abiertos.length, 0)
  b.db.turno = null
  assert.deepEqual(await recuperar(b, z), [{ id: NP_ID, estado: "sigue" }])
  assert.deepEqual([z.borrados.length, la(b).estado, la(b).paso, la(b).saldo_decision, el(b).paso, z.mails.length, b.db.turno], [0, "ok", "autorizada", null, "np_sin_uso_fallo", 1, null])
})

test("se elimina y se corta antes de guardar (falla la base al cerrar) → queda eliminar_enviado y la recuperación lo termina, sin otro GET", async () => {
  let romper = true
  const b = casoDemo({ opciones: { falla: (q) => romper && q.t === "zomatik_np" && q.op === "update" && q.v.estado === "anulada" } })
  const z = zomatik()
  const r = await eliminar(b, z)
  assert.deepEqual([r.estado, r.mandado, la(b).paso, z.borrados.length], ["dudosa", true, "eliminar_enviado", 1])
  romper = false
  la(b).en_curso_desde = hace(4)
  await recuperar(b, z)
  assert.deepEqual([la(b).estado, el(b).estado, z.borrados.length], ["anulada", "nada", 1])
})

test("llave: sin fila, con otro valor o con error al leerla, el automático no abre Zomatik ni toma el turno; prendida, una NP por pasada", async () => {
  for (const b of [casoDemo({ llave: false }), casoDemo({ llave: "no" }), casoDemo({ llave: "SI" }), casoDemo({ opciones: { falla: (q) => q.t === "integraciones" } })]) {
    const z = zomatik()
    assert.equal(await auto(b, z), null)
    assert.deepEqual([z.abiertos.length, z.llamadas.length, b.db.turno, la(b).estado], [0, 0, undefined, "ok"])
    assert.equal(await ES.llaveEliminar(b, la(b), "llave"), null)
  }
  // dos NP sin uso: la más vieja primero, una por pasada
  const b = casoDemo()
  b.db.zomatik_np.push({ ...la(b), id: "np-3", n: 3, marca: N.marcaNp(PED, 3), zomatik_codigo: 990004, numero: "NP2 0001-00005950" })
  b.db.zomatik_np_ajustes.push({ ...el(b), id: "aj-3", np_id: "np-3", created_at: "2026-11-30T16:00:00Z" })
  const z = zomatik()
  assert.deepEqual([(await auto(b, z)).id, z.borrados.length, b.db.turno], [NP_ID, 1, null])
  assert.equal(b.db.zomatik_np.find((x) => x.id === "np-3").estado, "ok")
  // sin tiempo, nada
  const c = casoDemo()
  const y = zomatik()
  assert.equal(await auto(c, y, { inicio: Date.now() - 30_000 }), null)
  assert.equal(y.abiertos.length, 0)
})

test("H6: más de 20 que nunca pasan no tapan a las que sí: se miran las que hace más que no se miran; las que no pasan no abren Zomatik ni cambian de estado", async () => {
  const b = casoDemo({ ajuste: { created_at: "2026-11-30T20:00:00Z", updated_at: "2026-11-30T20:00:00Z" } })
  for (let i = 0; i < 25; i++) {
    const id = `np-x${i}`
    b.db.zomatik_np.push({ ...la(b), id, n: 10 + i, marca: N.marcaNp(PED, 10 + i), tipo: "proyecto", numero: `NP2 0001-000055${10 + i}`, zomatik_codigo: 991000 + i })
    b.db.zomatik_np_ajustes.push({ ...el(b), id: `aj-x${i}`, np_id: id, created_at: `2026-11-30T15:${10 + i}:00Z`, updated_at: `2026-11-30T15:${10 + i}:00Z` })
  }
  const z = zomatik()
  assert.equal(await auto(b, z), null) // las 20 primeras no pasan
  assert.equal(z.abiertos.length, 0)
  assert.equal((await auto(b, z)).estado, "eliminada")
  assert.equal(z.borrados.length, 1)
  assert.ok(b.db.zomatik_np_ajustes.filter((x) => x.id !== AJ_ID).every((x) => x.estado === "revisar" && x.paso === "np_sin_uso" && x.intentos === 0))
})

test("H6: con el robot ocupado, sin tiempo, si cambió o si falla la base, también queda como mirada (la próxima empieza por otra)", async () => {
  const VIEJA = "2026-11-30T15:00:00Z"
  const casos = {
    ocupado: [{}, {}, (b) => { b.db.turno = "otro" }],
    cambio: [{}, { alLlamar: null }, (b, z) => { z.o.alLlamar = (_m, r) => { if (/^manage_remitos/.test(r)) la(b).estado = "vaciar" } }],
    sin_tiempo: [{}, {}, () => {}, Date.now() - 24_900],
    "falla la base": [{ opciones: { falla: (q, db) => q.t === "clients" } }, {}, () => {}],
  }
  for (const [que, [bo, zo, f, inicio]] of Object.entries(casos)) {
    const b = casoDemo(bo)
    const z = zomatik(zo)
    f(b, z)
    const real = Date.now
    if (que === "sin_tiempo") z.o.alLlamar = (_m, r) => { if (/^manage_remitos/.test(r)) Date.now = () => real() + 10_000 }
    try {
      await auto(b, z, inicio ? { inicio } : {}).catch(() => null)
    } finally {
      Date.now = real
    }
    assert.ok(el(b).updated_at > VIEJA, que)
    assert.deepEqual([el(b).estado, el(b).paso, z.intentos], ["revisar", "np_sin_uso", 0], que)
  }
})

test("automático: con remitos sin hacer queda igual (sin _FALLO ni Zomatik); Zomatik dice que no → _FALLO y no se reintenta solo; ilegible 6 veces → _FALLO", async () => {
  for (const f of [(db) => { db.zomatik_remitos[0].estado = "pendiente" }, (db) => { db.zomatik_remito_despachos = [] }, (db) => { db.zomatik_remitos[0].estado = "anulado" }]) {
    const b = casoDemo()
    f(b.db)
    const z = zomatik()
    assert.equal(await auto(b, z), null)
    assert.deepEqual([z.abiertos.length, el(b).paso], [0, "np_sin_uso"])
  }
  const b = casoDemo()
  const z = zomatik({ comprobantes: "comprobantes-con-factura.html" })
  assert.equal((await auto(b, z)).estado, "no_cumple")
  assert.deepEqual([el(b).paso, el(b).estado, el(b).mensaje], ["np_sin_uso_fallo", "revisar", "No se eliminó en Zomatik: tiene el remito RM2 0099-00002758. Revisala."])
  z.llamadas.length = 0
  assert.equal(await auto(b, z), null)
  assert.deepEqual([z.llamadas.length, z.borrados.length], [0, 0])
  const c = casoDemo()
  const y = zomatik({ comprobantes: null })
  for (let i = 1; i <= 6; i++) {
    assert.equal((await auto(c, y)).estado, "ilegible")
    assert.deepEqual([el(c).intentos, el(c).paso], [i, i < 6 ? "np_sin_uso" : "np_sin_uso_fallo"])
  }
  assert.equal(await auto(c, y), null)
  assert.equal(y.borrados.length, 0)
})

test("botón: con la llave apagada elimina SOLO esa NP; operario 403, motivo o número malo 400, ajuste que no es 409, robot ocupado 503", async () => {
  let b = casoDemo({ llave: false, ajuste: { paso: "np_sin_uso_fallo" } })
  let z = zomatik()
  for (const u of [{ name: "OPERARIO DEMO", tipo: "operario" }, { name: "x", tipo: "consulta" }, { name: "x", tipo: "supervisor" }, null]) assert.equal((await boton(b, z, cuerpo(), u)).status, 403)
  for (const x of [{ numero: "NP2 0001-00005903" }, { numero: "5902" }, { numero: "" }, { numero: undefined }, { motivo: "a b" }, { motivo: "" }, { np_id: "x" }, { ajuste_id: null }]) assert.equal((await boton(b, z, cuerpo(x))).status, 400, JSON.stringify(x))
  b.db.zomatik_np_ajustes.push({ ...el(b), id: "b2b2b2b2-0000-4000-8000-000000000009", np_id: "np-9001" })
  assert.equal((await boton(b, z, cuerpo({ ajuste_id: "b2b2b2b2-0000-4000-8000-000000000009" }))).status, 409)
  b.db.turno = "otro"
  assert.deepEqual(await boton(b, z), { status: 503, json: { error: "Zomatik está ocupado. Probá en un minuto." } })
  b.db.turno = null
  assert.equal(z.abiertos.length, 0)
  const r = await boton(b, z)
  assert.deepEqual(r, { status: 200, json: { ok: true, estado: "eliminada", mensaje: `${NUM} eliminada en Zomatik.` } })
  assert.deepEqual([z.borrados, la(b).estado, b.db.zomatik_np[0].estado, b.db.turno, el(b).resuelto_por, el(b).resuelto_motivo], [[URL_BORRAR], "anulada", "ok", null, "VENDEDOR DEMO", "no se usó"])
  assert.equal(z.abiertos[0][1].modo, "manual")
  // lo que escribió el gerencial queda en Actividad y no va a Zomatik
  assert.ok(b.db.activity_log.every((x) => x.details.Motivo === "no se usó" && x.user_name === "VENDEDOR DEMO"))
  assert.equal((await boton(b, z)).status, 409) // otra vez: ya no está sin uso
  assert.equal(z.borrados.length, 1)
  // las demás respuestas
  for (const [o, status, error] of [
    [{ comprobantes: "comprobantes-con-factura.html" }, 409, "No se eliminó: tiene el remito RM2 0099-00002758."], [{ comprobantes: null }, 503, "No se pudo leer en Zomatik. No se tocó."],
    [{ alBorrar: () => resp("<script>alert('No se puede. Total $ 706.000')</script>") }, 409, "Zomatik no la eliminó: No se puede. Total. Eliminala a mano."],
  ]) {
    b = casoDemo({ llave: false })
    z = zomatik(o)
    assert.deepEqual(await boton(b, z), { status, json: { error } })
    assert.equal(b.db.turno, null)
  }
  b = casoDemo({ llave: false })
  z = zomatik({ cae: (_m, _r, zz) => zz.borrados.length > 0 })
  assert.equal((await boton(b, z)).status, 202)
  assert.equal(z.borrados.length, 1)
  // con una falla de la base, el turno se suelta igual
  b = casoDemo({ llave: false, opciones: { falla: (q) => q.t === "activity_log" } })
  await assert.rejects(boton(b, zomatik()))
  assert.equal(b.db.turno, null)
})

test("revisarNp: bloqueada mientras se elimina; dudosa y 'está bien así' → vuelve a ok sin decisión y la pasada la confirma", async () => {
  const b = casoDemo({ np: { estado: "revisar", paso: "eliminar_enviado", saldo_decision: "devolver" } })
  for (const d of ["buena", "otra"]) assert.deepEqual(await S.revisarNp(NP_ID, d, "VENDEDOR DEMO", b), { ok: false, error: "Se está eliminando en Zomatik: esperá unos minutos." })
  assert.equal(la(b).paso, "eliminar_enviado")
  la(b).paso = "eliminar_dudosa"
  assert.deepEqual(await S.revisarNp(NP_ID, "buena", "VENDEDOR DEMO", b), { ok: true })
  assert.deepEqual([la(b).estado, la(b).paso, la(b).saldo_decision], ["ok", "sin_autorizar", null])
})

test("H8: la recuperación conserva quién la mandó a eliminar y su motivo", async () => {
  const b = casoDemo({ llave: false })
  const z = zomatik({ cae: (_m, _r, zz) => zz.borrados.length > 0 })
  assert.equal((await boton(b, z)).status, 202)
  la(b).en_curso_desde = hace(4)
  z.o.cae = undefined
  await recuperar(b, z)
  assert.deepEqual([la(b).estado, el(b).estado, el(b).resuelto_por, el(b).resuelto_motivo, z.borrados.length], ["anulada", "nada", "VENDEDOR DEMO", "no se usó", 1])
  assert.equal(b.db.activity_log.at(-1).user_name, "VENDEDOR DEMO")
  // sin ese dato (o si no se puede leer), el de la pasada
  const c = casoDemo({ np: { estado: "revisar", paso: "eliminar_enviado", saldo_decision: "devolver", en_curso_desde: hace(5) }, opciones: { falla: (q) => q.t === "activity_log" && q.op === "select" } })
  const y = zomatik()
  y.existe = false
  await recuperar(c, y)
  assert.deepEqual([la(c).estado, el(c).resuelto_por], ["anulada", "sistema"])
})

// ── Pedido cancelado («Sí, cancelarla», 5.8) ──

/** El pedido cancelado sin despachos y la NP mandada a devolver. `vaciado`: cuántas veces abrió el navegador del vaciado. */
function cancelado({ llave = true, o = {}, np = {} } = {}) {
  const b = casoDemo({ llave, np: { estado: "vaciar", saldo_decision: "devolver", proximo_intento: hace(1), ...np }, extra: { zomatik_np_ajustes: [], zomatik_remitos: [], dispatches: [], zomatik_remito_despachos: [] } })
  Object.assign(b.db.scheduled_dispatches[0], { status: "cancelled", dispatched_m3: 0 })
  const z = zomatik(o)
  const v = { abierto: 0 }
  // El vaciado abre la NP, no la puede leer y la deja "revisar" (alcanza para saber si se intentó)
  const dep = { navegador: async () => (v.abierto++, { sucursal: async () => true, get: async () => resp("<html></html>"), post: async () => resp("") }), remitos: async () => false, avisar: async () => ({ enviado: true }), avisarError: async () => ({ enviado: true }), eliminar: z.dep }
  return { b, z, v, correr: (extra = {}) => S.procesarNp({ usuario: "test", inicio: Date.now(), sb: b, dep, ...extra }) }
}

test("cancelado: llave apagada → vacía como hoy (0 GET de borrar); prendida → la elimina y no la vacía", async () => {
  let x = cancelado({ llave: false })
  await x.correr()
  assert.deepEqual([x.z.abiertos.length, x.z.borrados.length, x.v.abierto], [0, 0, 1])
  x = cancelado()
  const r = await x.correr()
  assert.deepEqual([r.hechas[0].estado, x.z.borrados.length, x.v.abierto, la(x.b).estado, la(x.b).saldo_decision], ["eliminada", 1, 0, "anulada", "cerrada"])
  assert.match(x.z.borrados[0], /NP%20de%20pedido%20cancelado%20-%20pedido%20aaaa1111%20-%20NP%202$/)
})

test("cancelado: no cumple o ilegible → sigue el vaciado de siempre; mandado y dudoso o que sigue → NO vacía, ni en la pasada siguiente", async () => {
  for (const o of [{ cant: "5.000" }, { comprobantes: null }]) {
    const x = cancelado({ o })
    await x.correr()
    assert.deepEqual([x.z.borrados.length, x.v.abierto], [0, 1])
  }
  // no cumple en la relectura (ya bloqueada): se desbloquea y sigue vaciando
  let y = cancelado()
  y.z.o.alLlamar = (_m, ruta) => { if (/^manage_remitos/.test(ruta)) y.b.db.zomatik_remitos.push({ id: "rx", np_id: NP_ID, estado: "anulado" }) }
  await y.correr()
  assert.deepEqual([y.z.borrados.length, y.v.abierto], [0, 1])
  // mandado y no se entiende
  y = cancelado({ o: { cae: (_m, _r, z) => z.borrados.length > 0 } })
  await y.correr()
  await y.correr({ pedidoId: PED })
  assert.deepEqual([y.z.borrados.length, y.v.abierto, la(y.b).estado, la(y.b).paso], [1, 0, "revisar", "eliminar_enviado"])
  // mandado y sigue: vuelve a «NP con saldo», no se vacía
  y = cancelado({ o: { alBorrar: () => resp("<html></html>") } })
  await y.correr()
  await y.correr({ pedidoId: PED })
  assert.deepEqual([y.z.borrados.length, y.v.abierto, la(y.b).estado, la(y.b).saldo_decision, y.z.mails.length], [1, 0, "ok", null, 1])
})

test("H7: si leer para eliminar se llevó el tiempo, no arranca el vaciado; la próxima pasada vacía sin volver a probar", async (t) => {
  const x = cancelado({ o: { cant: "5.000" } })
  const real = Date.now
  let mas = 0
  t.mock.method(Date, "now", () => real() + mas)
  x.z.o.alLlamar = (_m, ruta) => { if (/^manage_pedidos/.test(ruta)) mas = 30_000 }
  const r = await x.correr()
  assert.deepEqual([r.hechas[0].estado, x.z.borrados.length, x.v.abierto, la(x.b).estado, la(x.b).paso, la(x.b).en_curso_desde], ["vaciar", 0, 0, "vaciar", "vaciar_directo", null])
  t.mock.restoreAll()
  la(x.b).proximo_intento = hace(1)
  x.z.abiertos.length = 0
  await x.correr()
  assert.deepEqual([x.z.abiertos.length, x.z.borrados.length, x.v.abierto], [0, 0, 1])
})

test("cancelado: un vaciado cortado al grabar sigue vaciando (no se prueba eliminar); con remitos no se toca; 'dejar pendiente' no se toca nunca", async () => {
  for (const paso of ["grabar", "verificar"]) {
    const x = cancelado({ np: { paso } })
    await x.correr()
    assert.deepEqual([x.z.abiertos.length, x.v.abierto], [0, 1], paso)
  }
  // la dejaron pendiente (lluvia): ni el automático ni la pasada la miran
  const p = cancelado({ np: { estado: "ok", saldo_decision: null } })
  await p.correr()
  assert.equal(await auto(p.b, p.z), null)
  assert.deepEqual([p.z.abiertos.length, p.v.abierto, la(p.b).estado], [0, 0, "ok"])
})

// ===========================================================================
// 5. Pantalla
// ===========================================================================

test("esSinUso: también la que el robot no pudo eliminar; se ofrece aunque otro ajuste esté trabajando y no tapa el remito", () => {
  assert.deepEqual([A.esSinUso("np_sin_uso"), A.esSinUso("np_sin_uso_fallo"), A.esSinUso("devol_a_mano"), A.esSinUso(null)], [true, true, false, false])
  const sinUso = { id: AJ_ID, np_id: NP_ID, estado: "revisar", tipo: null, paso: "np_sin_uso_fallo", numero: NUM, m3_np: 4, m3_objetivo: 0, mensaje: "x", con_factura: null }
  const otro = { ...sinUso, id: "a2", np_id: "np-9001", estado: "pendiente", paso: null }
  assert.deepEqual(paraResolver([otro, sinUso]), [{ clase: "sin_uso", ajusteId: AJ_ID, numero: NUM, npId: NP_ID }])
  const rm = [{ estado: "ok", remito_estado: "ok", remito_numero: "RM2 0099-00002761", of_numero: "OF 1", mensaje: null, fecha: "2026-11-30" }]
  assert.deepEqual([chipRemito(rm, [sinUso]).texto, chipRemito(rm, [sinUso]).clase], ["RM2 …2761 ✓ · NP sin uso", "aviso"])
  assert.equal(chipRemito(rm, [sinUso, { ...otro, estado: "error" }]).texto, "NP: revisar ajuste")
  assert.equal(chipRemito([], [sinUso]).texto, "NP sin uso")
})

test("import circular: eliminar-servidor y np-servidor cargan en cualquier orden (en otro proceso)", async () => {
  const { spawnSync } = await import("node:child_process")
  const raiz = new URL("../../", import.meta.url).pathname
  for (const [x, y] of [["eliminar-servidor", "np-servidor"], ["np-servidor", "eliminar-servidor"], ["np-diferida-servidor", "eliminar-servidor"], ["z1-servidor", "eliminar-servidor"]]) {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--import", "./lib/__tests__/alias.mjs", "--input-type=module", "-e", `await import("./lib/zomatik/${x}.ts"); await import("./lib/zomatik/${y}.ts"); console.log("ok")`], { cwd: raiz, encoding: "utf8" })
    assert.equal(r.status, 0, `${x}: ${r.stderr}`)
  }
})
