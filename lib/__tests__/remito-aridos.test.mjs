// Pruebas de la NP de áridos, fase 2: el remito en Zomatik de cada salida, SIN OF (docs/specs/2026-12-03-np-aridos.md,
// sección 9.6). Las puras, el robot con un navegador SIMULADO (lib/__fixtures__/np-aridos + las capturas de Z1 del 29/10)
// y el servidor con una base y un robot simulados. Sin red, sin Zomatik, sin la base real. Precios de relleno.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as X from "../zomatik/remito-aridos.ts"
import * as RA from "../zomatik/remito-aridos-robot.ts"
import * as SA from "../zomatik/remito-aridos-servidor.ts"
import * as W from "../zomatik/web.ts"
import * as NA from "../zomatik/np-aridos-servidor.ts"

const fxA = (f) => readFileSync(new URL(`../__fixtures__/np-aridos/${f}`, import.meta.url), "latin1")
const fxZ = (f) => readFileSync(new URL(`../__fixtures__/zomatik-z1/${f}`, import.meta.url), "latin1")
const fxJ = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const resp = (html, status = 200, location = null) => ({ status, location, html })
const conSuc = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
const HOY = "2026-12-04"
const SALIDA = "5a1d0000-0000-4000-8000-000000000001"
const MARCA = X.marcaArido(SALIDA, "NP 0001-00001195")
const NP_COD = 157767

// ===========================================================================
// 1. Puras
// ===========================================================================

test("marcaArido: ASCII, con el id corto y la NP (la misma que arma la base)", () => {
  assert.equal(MARCA, "Sistema Rebucret - arido 5a1d0000 - NP 0001-00001195")
  const sql = readFileSync(new URL("../../supabase/migrations/202612041800_remito_aridos.sql", import.meta.url), "utf8")
  assert.match(sql, /'Sistema Rebucret - arido ' \|\| left\(replace\(v_salida::text, '-', ''\), 8\) \|\| ' - ' \|\| v_np\.numero/)
})

test("costosItemsRemito: la columna Costo de cada renglón de «Continuar»; controlPrecio", () => {
  const c = X.costosItemsRemito(fxA("remito-pendientes-aridos.html"))
  assert.deepEqual([...c.entries()], [["5349096", 1000], ["5349097", 2000]])
  assert.equal(X.controlPrecio([{ precio_t: 1000, costo: 1000 }, { precio_t: 2000, costo: 2000.004 }]), "ok")
  assert.equal(X.controlPrecio([{ precio_t: 1000, costo: 1100 }]), "distinto")
  assert.equal(X.controlPrecio([{ precio_t: null, costo: 1000 }]), "sin_control")
  assert.equal(X.controlPrecio([{ precio_t: 1000, costo: null }]), "sin_control")
  assert.equal(X.controlPrecio([]), "sin_control")
})

test("observacionesArido y el estado del remito en pantalla (sin montos)", () => {
  assert.deepEqual(X.observacionesArido(MARCA, { patente: "AB123CD", cliente: "CLIENTE A" }), { observaciones: `${MARCA} - Patente: AB123CD`, observacionesimp: "Patente AB123CD" })
  assert.deepEqual(X.observacionesArido(MARCA, { patente: null, cliente: null }), { observaciones: MARCA, observacionesimp: "" })
  assert.equal(X.MSJ_REMITO_ARIDOS.estado({ remito_estado: "ok", remito_numero: "RM 0001-00002261" }), "Remito RM 0001-00002261")
  assert.equal(X.MSJ_REMITO_ARIDOS.estado({ remito_estado: "revisar", mensaje: "Falta algo" }), "Revisar: Falta algo")
  assert.equal(X.MSJ_REMITO_ARIDOS.estado({ remito_estado: "no_va" }), null)
  assert.equal(X.MSJ_REMITO_ARIDOS.estado({}), null)
  for (const [k, v] of Object.entries(X.MSJ_REMITO_ARIDOS)) {
    if (typeof v !== "function" || k === "estado") continue
    const t = k === "a_mano" || k === "precio_distinto" ? v(["X"]) : k === "supera" ? v("A", 10, 12) : k === "sin_stock" ? v("A", 3) : k === "sin_stock_tope" ? v("x", 6) : v("A")
    assert.doesNotMatch(String(t), /\$|precio \d/i, k)
  }
})

// ===========================================================================
// 2. Robot del remito (navegador simulado, lista cerrada de Z1)
// ===========================================================================

function navFalso(rutas) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) { nav.llamadas.push({ m: "SUC", ruta: id }); nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta, null) },
    async post(ruta, cuerpo, tipo) { return responder("POST", ruta, cuerpo ? latin1(cuerpo) : "", tipo) },
  }
  async function responder(m, ruta, cuerpo, tipo) {
    nav.llamadas.push({ m, ruta, suc: nav.suc, cuerpo, tipo })
    assert.ok(W.rutaEscrituraZ1(ruta, m, null, null) || W.rutaPermitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    assert.doesNotMatch(ruta, /ordenfabricacion/i, "el remito de áridos no hace OF")
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, cuerpo, suc: nav.suc })
  }
  return nav
}
const filaRm = (codigo, numero) => `<tr><td><a href="modificar_remitos.php?codigo=${codigo}">${numero}</a></td><td>CLIENTE A</td><td>Canning</td><td>${HOY}</td><td>${HOY}</td><td>REBUCRET</td><td>REM P</td></tr>`
const buscadorRm = (extra = "") => `<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="18" selected>R</option></select></form><form action="listado_remitos.php?enviado=1" method="POST" name="formulario"><input type="hidden" name="exportar" value="0"><input name="bus_numero" value=""><select name="bus_sucursal"><option value="">--Sucursal--</option><option value="18">REBUCRET</option></select><input name="bus_fechad" value=""><input name="bus_fechah" value=""></form>${extra}<div id="listado"></div>`
const listadoRm = (filas, total) => `<table><tr><td>Numero</td><td>Cliente</td></tr>${filas}</table><input type="hidden" id="registros_total" value="${total}">`
const SECUNDARIOS = "CALLE FALSA 123#||#CANNING#||#1#||##||#30000000000#||#3#||#0#||##||#2026-10-30#||#CLIENTE A#||##||#3#||#0#||#"
const FILAS_BASE = [[5548, "RM 0001-00002252"], [5547, "RM 0001-00002233"]]

function zomatik({ pendientes = fxA("remito-pendientes-aridos.html"), secundarios = SECUNDARIOS, comprobantes = fxJ("comprobantes-sin-nada.html"), validar = () => "", filas = FILAS_BASE, marcaGrabada = null } = {}) {
  const estado = { grabado: null, cuerpo: null, sql: "select r.codigo from remitos r where r.sucursal = 18" }
  return {
    estado,
    rutas: [
      ["GET", new RegExp(`^_comprobantes\\.php\\?ftarget=pedidos&ftargetid=${NP_COD}&rnd=\\d+$`), () => resp(comprobantes)],
      ["GET", new RegExp(`^modificar_remitos\\.php\\?pedido=${NP_COD}$`), () => resp(fxZ("remito-alta.html"))],
      ["GET", /^traerdatossecundarios\.php\?fcliente=24661&rnd=\d+$/, () => resp(secundarios)],
      ["GET", new RegExp(`^manage_remitos\\.php\\?remitos=0&.*fpedido=${NP_COD}`), () => resp(pendientes)],
      ["GET", /^listado_remitos\.php$/, () => resp(buscadorRm())],
      ["POST", /^listado_remitos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, buscadorRm(`<input type="hidden" id="paginar_archivo" value="remitos"><input type="hidden" id="sql" name="sql" value="${estado.sql}"><input type="hidden" id="query_string" value="">`))],
      ["POST", /^paginar_remitos\.php\?rnd=\d+$/, () => {
        const todas = [...filas, ...(estado.grabado ? [[5550, `RM ${estado.grabado}`]] : [])]
        return resp(listadoRm(todas.map(([c, n]) => filaRm(c, n)).join(""), todas.length))
      }],
      ["GET", /^_validarnumeroremito\.php\?/, ({ ruta }) => resp(validar(new URLSearchParams(ruta.split("?")[1]).get("fnumero")))],
      ["POST", /^grabar_remitos\.php\?codigo=0$/, ({ cuerpo }) => ((estado.grabado = new URLSearchParams(cuerpo).get("numero")), (estado.cuerpo = new URLSearchParams(cuerpo)), resp("", 302, "listado_remitos.php"))],
      ["GET", /^modificar_remitos\.php\?codigo=5550$/, () => resp(`<form action="grabar_remitos.php?codigo=5550" name="frm_remitos"><textarea name="observaciones">${marcaGrabada ?? `${MARCA} - Patente: AB123CD`}</textarea></form>`)],
    ],
  }
}
const datos = (extra = {}) => ({
  marca: MARCA, npCodigo: NP_COD, comprobante: "7", deposito: 116, fecha: HOY,
  renglones: [{ articuloCodigo: 10000004, articuloNombre: "CCTS ARENA ESPECIAL", toneladas: 28.4 }, { articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", toneladas: 4.3 }],
  patente: "AB123CD", ...X.observacionesArido(MARCA, { patente: "AB123CD", cliente: "CLIENTE A" }), numero: "0001-00002260", lote: "CLIENTE A", buscarAntes: false, nuestros: [], ...extra,
})
const opts = (extra = {}) => ({ hoy: HOY, azar: () => 7, boundary: "XX", ...extra })
const grabados = (nav) => nav.llamadas.filter((l) => l.m === "POST" && /^grabar_remitos/.test(l.ruta))

test("remito de áridos: cada renglón con sus t y el resto en 0, número guardado antes de grabar, sin OF; costos leídos", async () => {
  const z = zomatik()
  const pasos = []
  const nav = navFalso(z.rutas)
  const r = await RA.generarRemitoArido(nav, datos(), opts({ alPaso: (p, extra) => pasos.push([p, extra]) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.numero, "RM 0001-00002260")
  assert.deepEqual(pasos.find(([p]) => p === "grabar_remito")[1], { numero: "0001-00002260" })
  assert.deepEqual(r.costos, { 10000004: 1000, 10000612: 2000 })
  assert.equal(grabados(nav).length, 1)
  const b = z.estado.cuerpo
  assert.equal(b.get("cantidad5349096"), "28.4")
  assert.equal(b.get("cantidad5349097"), "4.3")
  assert.equal(b.get("comprobante"), "7")
  assert.equal(b.get("deposito"), "116")
  assert.equal(b.get("patente"), "AB123CD")
  assert.equal(b.get("observaciones"), `${MARCA} - Patente: AB123CD`)
  assert.equal(b.get("entrega_direccion"), "CALLE FALSA 123")
  assert.equal(b.get("entrega_localidad"), "CANNING")
  assert.equal(b.get("lote"), "CLIENTE A")
  // Orden: Continuar → validar el número → comprobantes de la NP → Grabar → verificar
  const i = (re) => nav.llamadas.findIndex((l) => re.test(l.ruta))
  assert.ok(i(/^manage_remitos/) < i(/^_validarnumeroremito/) && i(/^_validarnumeroremito/) < i(/^_comprobantes/) && i(/^_comprobantes/) < i(/^grabar_remitos/))
})

test("remito de áridos: más que lo pendiente → revisar sin grabar; sin pendiente del artículo → revisar; sin stock → pendiente", async () => {
  let z = zomatik()
  let nav = navFalso(z.rutas)
  let r = await RA.generarRemitoArido(nav, datos({ renglones: [{ articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", toneladas: 12 }] }), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /supera lo pendiente de la NP \(PIEDRA 6-12: quedan 10 t y salieron 12 t\)/)
  assert.equal(grabados(nav).length, 0)
  z = zomatik()
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoArido(nav, datos({ renglones: [{ articuloCodigo: 10000005, articuloNombre: "PIEDRA 6-20", toneladas: 5 }] }), opts())
  assert.deepEqual([r.estado, grabados(nav).length], ["revisar", 0])
  assert.match(r.mensaje, /ya no tiene pendiente de PIEDRA 6-20/)
  z = zomatik({ pendientes: fxA("remito-pendientes-aridos.html").replace('name="stock5349097" value="50.000000"', 'name="stock5349097" value="2.000000"') })
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoArido(nav, datos(), opts())
  assert.deepEqual([r.estado, r.sinStock, grabados(nav).length], ["pendiente", true, 0])
  // Continuar sin pendientes (NP sin autorizar o ya remitida): revisar
  z = zomatik({ pendientes: "<table></table>" })
  r = await RA.generarRemitoArido(navFalso(z.rutas), datos(), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /no trajo los pendientes/)
})

test("remito de áridos: la NP con un remito que no es nuestro → a mano sin grabar; si es de otra salida (nuestro), sigue", async () => {
  let z = zomatik({ comprobantes: fxJ("comprobantes-con-factura.html") })
  let nav = navFalso(z.rutas)
  let r = await RA.generarRemitoArido(nav, datos(), opts())
  assert.deepEqual([r.estado, r.aMano, grabados(nav).length], ["revisar", ["RM2 0099-00002758"], 0])
  z = zomatik({ comprobantes: fxJ("comprobantes-con-factura.html") })
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoArido(nav, datos({ nuestros: [{ numero: "RM2 0099-00002758", codigo: null }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
})

test("remito de áridos: sin lugar de entrega (ni en la NP ni en el cliente) → revisar sin grabar", async () => {
  const z = zomatik({ secundarios: fxZ("remito-secundarios.txt") })
  const nav = navFalso(z.rutas)
  const r = await RA.generarRemitoArido(nav, datos(), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /Falta la localidad de entrega/)
  assert.equal(grabados(nav).length, 0)
})

test("remito de áridos: corte después de Grabar → busca por número y marca y no graba otra vez; con otro remito en ese número, sigue con el siguiente", async () => {
  let z = zomatik({ filas: [...FILAS_BASE, [5550, "RM 0001-00002260"]] })
  let nav = navFalso(z.rutas)
  let r = await RA.generarRemitoArido(nav, datos({ buscarAntes: true }), opts())
  assert.deepEqual([r.estado, r.numero, r.paso, grabados(nav).length], ["ok", "RM 0001-00002260", "buscar_remito", 0])
  // El que tiene ese número es de otro (sin la marca): el nuestro no llegó, se graba con el siguiente
  z = zomatik({ filas: [...FILAS_BASE, [5550, "RM 0001-00002260"]], marcaGrabada: "OTRO REMITO A MANO" })
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoArido(nav, datos({ buscarAntes: true }), opts())
  assert.equal(grabados(nav).length, 1)
  assert.equal(z.estado.cuerpo.get("numero"), "0001-00002261")
})

test("remito de áridos: número usado → el siguiente; talonario terminado → revisar y olvidar el número", async () => {
  let z = zomatik({ validar: (n) => (n === "0001-00002260" ? "El numero de comprobante: 0001-00002260 ya se encuentra utilizado" : "") })
  let r = await RA.generarRemitoArido(navFalso(z.rutas), datos(), opts())
  assert.equal(z.estado.cuerpo.get("numero"), "0001-00002261")
  z = zomatik({ validar: (n) => `El numero de comprobante: ${n} no esta cargado en el sistema` })
  r = await RA.generarRemitoArido(navFalso(z.rutas), datos(), opts())
  assert.deepEqual([r.estado, r.olvidarNumero], ["revisar", true])
})

// ===========================================================================
// 3. Servidor: la cola de salidas, con base y robot simulados
// ===========================================================================

const CAN = "11111111-1111-4111-8111-111111111111"
function baseFalsa(tablas) {
  const db = JSON.parse(JSON.stringify(tablas))
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false; this.devolver = false }
    select() { if (this.op !== "select") this.devolver = true; return this }
    eq(c, v) { this.f.push((r) => r[c] === v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    lte(c, v) { this.f.push((r) => r[c] !== null && r[c] !== undefined && r[c] <= v); return this }
    order() { return this }
    limit() { return this }
    maybeSingle() { this.uno = true; return this }
    range(a, b) { this.rango = [a, b]; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") { for (const v of [].concat(this.vals)) filas.push({ id: `${this.t}-${filas.length + 1}`, ...v }); return { data: null, error: null } }
      if (this.op === "update") {
        const t = filas.filter(pasa)
        for (const r of t) Object.assign(r, this.vals)
        return { data: this.devolver ? t.map((r) => ({ id: r.id })) : null, error: null }
      }
      const r = filas.filter(pasa).map((x) => ({ ...x }))
      const rr = this.rango ? r.slice(this.rango[0], this.rango[1] + 1) : r
      return { data: this.uno ? rr[0] || null : rr, error: null }
    }
  }
  const llamadas = []
  const rpcs = {
    zomatik_robot_tomar: () => true,
    zomatik_robot_soltar: () => null,
    zomatik_arido_remito_tomar: ({ p_id, p_desde }) => {
      const s = db.zomatik_np_arido_salida.find((x) => x.id === p_id)
      if (!s || s.anulada_at || !(p_desde.includes(s.remito_estado) || (s.remito_estado === "generando" && Date.now() - Date.parse(s.en_curso_desde) > 180_000))) return []
      const prev = { salida_id: s.id, estado_anterior: s.remito_estado, paso_anterior: s.paso }
      Object.assign(s, { remito_estado: "generando", en_curso_desde: new Date().toISOString(), intentos: s.intentos + 1 })
      return [prev]
    },
  }
  return { db, llamadas, from: (t) => new Q(t), rpc: async (n, a) => (llamadas.push(n), { data: rpcs[n] ? rpcs[n](a) : null, error: null }) }
}
const hace = (min) => new Date(Date.now() - min * 60_000).toISOString()
const salida = (extra = {}) => ({
  id: SALIDA, np_id: "np-1", plant_id: CAN, fecha: HOY, patente: "AB123CD", marca: MARCA, comprobante: "7", remito_estado: "pendiente", remito_numero: null, remito_codigo: null,
  paso: null, mensaje: null, intentos: 0, proximo_intento: hace(1), en_curso_desde: null, sin_stock: 0, created_at: hace(5), anulada_at: null, ...extra,
})
const tablas = (extra = {}) => ({
  zomatik_np_config: [{ plant_id: CAN, deposito: 116, aridos_activo: true, remitir_aridos_activo: true }],
  zomatik_np_arido: [{ id: "np-1", numero: "NP 0001-00001195", zomatik_codigo: NP_COD, cliente_nombre: "CLIENTE A", remitos_previos: [] }],
  zomatik_np_arido_renglon: [{ id: "r1", np_id: "np-1", articulo_codigo: 10000004, articulo_nombre: "CCTS ARENA ESPECIAL" }, { id: "r2", np_id: "np-1", articulo_codigo: 10000612, articulo_nombre: "PIEDRA 6-12" }],
  zomatik_np_arido_salida: [salida()],
  zomatik_np_arido_salida_renglon: [{ salida_id: SALIDA, renglon_id: "r1", kg: 28400, precio_t: 1000 }, { salida_id: SALIDA, renglon_id: "r2", kg: 4300, precio_t: 2000 }],
  activity_log: [],
  ...extra,
})
function depFalsa(remito) {
  const llamadas = { remito: [], numero: 0, avisos: [], errores: [] }
  return {
    llamadas,
    dep: {
      navegador: async () => ({}),
      robot: {
        elegirNumeroRemito: async (_nav, _c, o) => (llamadas.numero++, await o.alPaso?.("elegir_numero"), { estado: "ok", numero: "0001-00002260", paso: "elegir_numero", mensaje: null }),
        generarRemitoArido: async (_nav, d, o) => {
          llamadas.remito.push(d)
          await o.alPaso?.("grabar_remito", { numero: d.numero })
          return typeof remito === "function" ? remito(d) : remito
        },
      },
      avisar: async (_sb, titulo, lineas) => (llamadas.avisos.push({ titulo, lineas }), { enviado: true }),
      avisarError: async (_sb, titulo, lineas) => (llamadas.errores.push({ titulo, lineas }), { enviado: true }),
    },
  }
}
const procesar = (sb, dep, extra = {}) => SA.procesarRemitosAridos({ usuario: "sistema", inicio: Date.now(), sb, dep, ...extra })

test("procesarRemitosAridos: remite la salida (t de cada renglón), guarda número, código y control de precio; Actividad sin montos", async () => {
  const sb = baseFalsa(tablas())
  const { dep, llamadas } = depFalsa({ estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "verificar_remito", mensaje: null, costos: { 10000004: 1000, 10000612: 2000 } })
  const r = await procesar(sb, dep)
  assert.deepEqual(r.hechas, [{ id: SALIDA, estado: "ok", mensaje: "RM 0001-00002260" }])
  const d = llamadas.remito[0]
  assert.deepEqual(d.renglones, [{ articuloCodigo: 10000004, articuloNombre: "CCTS ARENA ESPECIAL", toneladas: 28.4 }, { articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", toneladas: 4.3 }])
  assert.deepEqual([d.npCodigo, d.comprobante, d.deposito, d.marca, d.buscarAntes, d.patente, d.lote], [NP_COD, "7", 116, MARCA, false, "AB123CD", "CLIENTE A"])
  const s = sb.db.zomatik_np_arido_salida[0]
  assert.deepEqual([s.remito_estado, s.remito_numero, s.remito_codigo, s.precio_control, s.paso], ["ok", "RM 0001-00002260", 5550, "ok", "ok"])
  const act = sb.db.activity_log.find((a) => /Remito de áridos en Zomatik/.test(a.details["Qué pasó"]))
  assert.ok(act)
  assert.doesNotMatch(JSON.stringify(act), /1000|2000|\$/)
  assert.deepEqual(llamadas.avisos, [])
  assert.ok(sb.llamadas.includes("zomatik_robot_soltar"))
})

test("procesarRemitosAridos: precio distinto → ok igual, 'distinto' y aviso a los gerenciales sin montos", async () => {
  const sb = baseFalsa(tablas())
  const { dep, llamadas } = depFalsa({ estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "verificar_remito", mensaje: null, costos: { 10000004: 1000, 10000612: 2500 } })
  await procesar(sb, dep)
  assert.equal(sb.db.zomatik_np_arido_salida[0].precio_control, "distinto")
  assert.equal(llamadas.avisos.length, 1)
  assert.match(llamadas.avisos[0].lineas.join(" "), /El precio de PIEDRA 6-12 en Zomatik no es el que tenía la NP/)
  assert.doesNotMatch(llamadas.avisos[0].lineas.join(" "), /2500|2000|\$/)
})

test("procesarRemitosAridos: llave apagada o sin depósito → nada; anulada, no_va o ya ok → nada; sin la migración → nada", async () => {
  for (const cfg of [{ remitir_aridos_activo: false }, { aridos_activo: false }, { deposito: null }]) {
    const sb = baseFalsa(tablas({ zomatik_np_config: [{ plant_id: CAN, deposito: 116, aridos_activo: true, remitir_aridos_activo: true, ...cfg }] }))
    const { dep, llamadas } = depFalsa({ estado: "ok" })
    assert.deepEqual((await procesar(sb, dep)).hechas, [])
    assert.equal(llamadas.remito.length, 0)
  }
  for (const s of [{ anulada_at: hace(1) }, { remito_estado: "no_va" }, { remito_estado: "ok" }, { remito_estado: "revisar" }, { proximo_intento: new Date(Date.now() + 60_000).toISOString() }]) {
    const sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida(s)] }))
    const { dep, llamadas } = depFalsa({ estado: "ok" })
    await procesar(sb, dep)
    assert.equal(llamadas.remito.length, 0, JSON.stringify(s))
  }
})

test("procesarRemitosAridos: corte en Grabar (paso grabar_remito con número) → el próximo intento busca antes (buscarAntes) con ese número", async () => {
  const sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida({ paso: "grabar_remito", remito_numero: "0001-00002260" })] }))
  const { dep, llamadas } = depFalsa({ estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "buscar_remito", mensaje: null })
  await procesar(sb, dep)
  assert.equal(llamadas.numero, 0) // no elige otro número
  assert.deepEqual([llamadas.remito[0].buscarAntes, llamadas.remito[0].numero], [true, "0001-00002260"])
  assert.equal(sb.db.zomatik_np_arido_salida[0].precio_control, "sin_control")
  // Una 'generando' colgada (más de 3 minutos) con número: también busca antes
  const sb2 = baseFalsa(tablas({ zomatik_np_arido_salida: [salida({ remito_estado: "generando", en_curso_desde: hace(5), remito_numero: "0001-00002260", paso: "numero_remito" })] }))
  const d2 = depFalsa({ estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "buscar_remito", mensaje: null })
  await procesar(sb2, d2.dep)
  assert.equal(d2.llamadas.remito[0].buscarAntes, true)
})

test("procesarRemitosAridos: los remitos de otras salidas de la NP y los que ya tenía la NP son «nuestros»", async () => {
  const otra = salida({ id: "otra", remito_estado: "ok", remito_numero: "RM 0001-00002250", remito_codigo: 5540, marca: "x" })
  const sb = baseFalsa(tablas({ zomatik_np_arido: [{ id: "np-1", numero: "NP 0001-00001195", zomatik_codigo: NP_COD, cliente_nombre: "CLIENTE A", remitos_previos: ["RM2 0099-00002758"] }], zomatik_np_arido_salida: [salida(), otra] }))
  const { dep, llamadas } = depFalsa({ estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "verificar_remito", mensaje: null })
  await procesar(sb, dep)
  assert.deepEqual(llamadas.remito[0].nuestros, [{ numero: "RM 0001-00002250", codigo: 5540, comprobante: "7" }, { numero: "RM2 0099-00002758", codigo: null }])
})

test("procesarRemitosAridos: a mano → 'a_mano' con aviso; revisar → aviso; error → un mail a Bautista; olvidar el número", async () => {
  let sb = baseFalsa(tablas())
  let f = depFalsa({ estado: "revisar", aMano: ["RM2 0099-00002758"], mensaje: "x", paso: "comprobantes_np" })
  await procesar(sb, f.dep)
  let s = sb.db.zomatik_np_arido_salida[0]
  assert.equal(s.remito_estado, "a_mano")
  assert.match(s.mensaje, /RM2 0099-00002758/)
  assert.equal(f.llamadas.avisos.length, 1)

  sb = baseFalsa(tablas())
  f = depFalsa({ estado: "revisar", mensaje: "El talonario de RM se terminó", paso: "numero_remito", aviso: "Cargar talonario nuevo de RM en Zomatik", olvidarNumero: true })
  await procesar(sb, f.dep)
  s = sb.db.zomatik_np_arido_salida[0]
  assert.deepEqual([s.remito_estado, s.remito_numero, s.proximo_intento], ["revisar", null, null])
  assert.equal(f.llamadas.avisos[0].titulo, "Cargar talonario nuevo de RM en Zomatik")

  sb = baseFalsa(tablas())
  f = depFalsa({ estado: "error", mensaje: "Zomatik cambió el formulario", paso: "formulario_remito" })
  await procesar(sb, f.dep)
  assert.equal(sb.db.zomatik_np_arido_salida[0].remito_estado, "error")
  assert.equal(f.llamadas.errores.length, 1)
})

test("procesarRemitosAridos: sin stock → pendiente con contador; al sexto intento, revisar con aviso", async () => {
  let sb = baseFalsa(tablas())
  let f = depFalsa({ estado: "pendiente", mensaje: "No hay stock de PIEDRA 6-12 en el depósito de Zomatik (2 t). Se reintenta.", paso: "continuar_remito", sinStock: true, reintentar: true })
  await procesar(sb, f.dep)
  let s = sb.db.zomatik_np_arido_salida[0]
  assert.deepEqual([s.remito_estado, s.sin_stock], ["pendiente", 1])
  assert.ok(Date.parse(s.proximo_intento) > Date.now())
  sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida({ sin_stock: 5 })] }))
  f = depFalsa({ estado: "pendiente", mensaje: "No hay stock. Se reintenta.", paso: "continuar_remito", sinStock: true, reintentar: true })
  await procesar(sb, f.dep)
  s = sb.db.zomatik_np_arido_salida[0]
  assert.deepEqual([s.remito_estado, s.sin_stock], ["revisar", 6])
  assert.match(s.mensaje, /Después de 6 intentos/)
  assert.equal(f.llamadas.avisos.length, 1)
})

test("procesarRemitosAridos: una excepción de Zomatik deja la salida pendiente (reintento en 10 min), sin perder el número", async () => {
  const sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida({ remito_numero: "0001-00002260", paso: "numero_elegido" })] }))
  const f = depFalsa(() => { throw Object.assign(new Error("Zomatik no responde"), { codigo: "sin_respuesta" }) })
  await procesar(sb, f.dep)
  const s = sb.db.zomatik_np_arido_salida[0]
  assert.deepEqual([s.remito_estado, s.remito_numero], ["pendiente", "0001-00002260"])
})

test("remitirAhora: revisar antes de grabar o error → pendiente; revisar después de Grabar, ok o llave apagada → no", async () => {
  let sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida({ remito_estado: "revisar", paso: "continuar_remito", proximo_intento: null, sin_stock: 6 })] }))
  assert.deepEqual(await SA.remitirAhora({ salidaId: SALIDA, usuario: "Titan", sb }), { ok: true })
  assert.deepEqual([sb.db.zomatik_np_arido_salida[0].remito_estado, sb.db.zomatik_np_arido_salida[0].sin_stock], ["pendiente", 0])
  sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida({ remito_estado: "error", paso: "formulario_remito" })] }))
  assert.equal((await SA.remitirAhora({ salidaId: SALIDA, usuario: "Titan", sb })).ok, true)
  for (const s of [{ remito_estado: "revisar", paso: "verificar_remito" }, { remito_estado: "ok" }, { remito_estado: "no_va" }, { anulada_at: hace(1) }]) {
    sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida(s)] }))
    assert.equal((await SA.remitirAhora({ salidaId: SALIDA, usuario: "Titan", sb })).ok, false, JSON.stringify(s))
  }
  sb = baseFalsa(tablas({ zomatik_np_config: [{ plant_id: CAN, deposito: 116, aridos_activo: true, remitir_aridos_activo: false }], zomatik_np_arido_salida: [salida({ remito_estado: "error" })] }))
  assert.equal((await SA.remitirAhora({ salidaId: SALIDA, usuario: "Titan", sb })).status, 409)
})

// ===========================================================================
// 4. La migración (sin base)
// ===========================================================================

test("migración del remito: las salidas de antes quedan no_va; nace pendiente solo con las dos llaves; anular no toca lo remitido", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/202612041800_remito_aridos.sql", import.meta.url), "utf8")
  assert.match(sql, /ADD COLUMN IF NOT EXISTS remito_estado text NOT NULL DEFAULT 'no_va'/)
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS zomatik_np_arido_salida_marca_key/)
  const fn = (n) => sql.slice(sql.indexOf(`FUNCTION public.${n}(`), sql.indexOf("$$;", sql.indexOf(`FUNCTION public.${n}(`)))
  const reg = fn("registrar_salida_arido")
  assert.match(reg, /v_usuario +text := coalesce\(nullif\(btrim\(coalesce\(p->>'usuario', ''\)\), ''\), 'sistema'\)/)
  assert.match(reg, /coalesce\(c\.aridos_activo AND c\.remitir_aridos_activo, false\)/)
  assert.match(reg, /CASE WHEN v_remitir THEN 'pendiente' ELSE 'no_va' END/)
  assert.match(reg, /SUPERA_NP/)
  const an = fn("anular_salida_arido")
  assert.match(an, /v_usuario +text := coalesce\(nullif\(btrim\(coalesce\(p->>'usuario', ''\)\), ''\), 'sistema'\)/)
  assert.match(an, /remito_estado IN \('ok', 'generando'\)/)
  assert.match(an, /'grabar_remito', 'verificar_remito', 'buscar_remito'/)
  assert.match(an, /_ancla_stock\(r\.mid, v_s\.created_at\)/)
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.zomatik_arido_remito_tomar\(uuid, text\[\]\) FROM PUBLIC, anon, authenticated/)
  assert.doesNotMatch(sql, /ordenfabricacion|descontarMp/i)
  // Actividad sin montos
  for (const f of [reg, an]) assert.doesNotMatch(f.slice(f.indexOf("INSERT INTO activity_log")), /precio/i)
})

// ===========================================================================
// 5. Salida con el remito en duda (revisión del 04/12)
// ===========================================================================

test("remitoEnDuda y numeroRemitoTipeado", () => {
  assert.equal(X.remitoEnDuda({ remito_estado: "error", remito_numero: "0001-00002260", paso: "grabar_remito" }), true)
  assert.equal(X.remitoEnDuda({ remito_estado: "revisar", remito_numero: "0001-00002260", paso: "verificar_remito" }), true)
  assert.equal(X.remitoEnDuda({ remito_estado: "pendiente", remito_numero: "0001-00002260", paso: "grabar_remito" }), false) // el robot la busca
  assert.equal(X.remitoEnDuda({ remito_estado: "error", remito_numero: null, paso: "grabar_remito" }), false)
  assert.equal(X.remitoEnDuda({ remito_estado: "revisar", remito_numero: "0001-00002260", paso: "continuar_remito" }), false)
  assert.equal(X.remitoEnDuda({ remito_estado: "error", remito_numero: "0001-00002260", paso: "grabar_remito", anulada_at: HOY }), false)
  assert.equal(X.numeroRemitoTipeado("rm2 0099-2761"), "RM2 0099-00002761")
  assert.equal(X.numeroRemitoTipeado("0001-00002261"), "RM 0001-00002261")
  assert.equal(X.numeroRemitoTipeado(" RM 0001 - 2261 "), "RM 0001-00002261")
  assert.equal(X.numeroRemitoTipeado("RM 0099-2761"), null)
  assert.equal(X.numeroRemitoTipeado("0005-1"), null)
  assert.equal(X.numeroRemitoTipeado("abc"), null)
})

test("procesarRemitosAridos: el remito salió pero la salida cambió en el medio (guardarSi false) → Actividad y log, estado «cambió»", async () => {
  const sb = baseFalsa(tablas())
  const errores = []
  const orig = console.error
  console.error = (...a) => errores.push(a.join(" "))
  try {
    const { dep } = depFalsa(() => {
      // Mientras el robot grababa, alguien la sacó de 'generando'
      sb.db.zomatik_np_arido_salida[0].remito_estado = "no_va"
      return { estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "verificar_remito", mensaje: null }
    })
    const r = await procesar(sb, dep)
    assert.equal(r.hechas[0].estado, "cambió")
    assert.match(r.hechas[0].mensaje, /Se hizo el remito RM 0001-00002260 en Zomatik, pero la salida cambió/)
  } finally {
    console.error = orig
  }
  assert.ok(errores.some((e) => /remito hecho sin poder guardarlo/.test(e)))
  const act = sb.db.activity_log.find((a) => /la salida cambió: revisala/.test(a.details["Qué pasó"]))
  assert.equal(act.details.Remito, "RM 0001-00002260")
  assert.equal(sb.db.zomatik_np_arido_salida[0].remito_estado, "no_va") // no se pisó
})

test("procesarRemitosAridos: una salida marcada «a mano» con número cuenta como remito conocido de la NP", async () => {
  const otra = salida({ id: "otra", remito_estado: "a_mano", remito_numero: "RM 0001-00002255", remito_codigo: null, marca: "y", paso: "remito_a_mano" })
  const sb = baseFalsa(tablas({ zomatik_np_arido_salida: [salida(), otra] }))
  const { dep, llamadas } = depFalsa({ estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "verificar_remito", mensaje: null })
  await procesar(sb, dep)
  assert.deepEqual(llamadas.remito[0].nuestros, [{ numero: "RM 0001-00002255", codigo: null, comprobante: "7" }])
})

test("migración: anular una salida en duda solo un gerencial confirmando que el remito no existe; «Ya está remitido a mano» sin anular", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/202612041800_remito_aridos.sql", import.meta.url), "utf8")
  const fn = (n) => sql.slice(sql.indexOf(`FUNCTION public.${n}(`), sql.indexOf("$$;", sql.indexOf(`FUNCTION public.${n}(`)))
  const an = fn("anular_salida_arido")
  assert.match(an, /confirmado_sin_remito/)
  assert.match(an, /IF NOT v_sin_rm OR v_s\.remito_estado NOT IN \('error', 'revisar'\) THEN/)
  assert.match(an, /v_gerencial boolean := coalesce\(nullif\(p->>'gerencial', ''\)::boolean, false\)/)
  assert.match(an, /IF NOT v_gerencial THEN/)
  assert.match(an, /Confirmado por un gerencial: el remito/)
  assert.match(an, /v_s\.remito_estado = 'a_mano' AND v_s\.remito_numero IS NOT NULL/)
  const am = fn("remito_arido_a_mano")
  assert.match(am, /SECURITY DEFINER/)
  assert.match(am, /v_gerencial boolean := coalesce\(nullif\(p->>'gerencial', ''\)::boolean, false\)/)
  assert.match(am, /IF NOT v_gerencial THEN/)
  assert.match(am, /remito_estado = 'a_mano', remito_numero = v_numero/)
  assert.match(am, /'\^RM2\? \[0-9\]\{4\}-\[0-9\]\{8\}\$'/)
  assert.doesNotMatch(am, /_mover_stock|stock_movements|anulada_at = now/) // no anula ni toca el stock
  assert.doesNotMatch(am.slice(am.indexOf("INSERT INTO activity_log")), /precio/i)
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.remito_arido_a_mano\(jsonb\) FROM PUBLIC, anon, authenticated;\nGRANT EXECUTE ON FUNCTION public\.remito_arido_a_mano\(jsonb\) TO service_role;/)
  assert.match(sql, /DROP FUNCTION IF EXISTS public\._arido_es_gerencial\(\);/)
})

// ===========================================================================
// 6. Sin rebucret_* (08/12): en producción no existen; todo pasa por el servidor
// ===========================================================================

const MIGRACIONES_ARIDOS = ["202612031500_np_aridos.sql", "202612041800_remito_aridos.sql"]
const sinComentarios = (sql) => sql.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n")

test("migraciones de áridos: ninguna usa rebucret_* ni _rebucret_* (fuera de los comentarios) y ninguna función se le da a authenticated", () => {
  for (const f of MIGRACIONES_ARIDOS) {
    const sql = sinComentarios(readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), "utf8"))
    assert.doesNotMatch(sql, /\b_?rebucret_/i, `${f} usa una función rebucret_*`)
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION [^;]*\bauthenticated\b/i, `${f} le da una función al navegador`)
    assert.doesNotMatch(sql, /GRANT [^;]*\banon\b/i, `${f} le da algo a anon`)
    for (const m of sql.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(/g))
      if (m[1] !== "zomatik_arido_remito_tomar" && m[1] !== "zomatik_np_arido_registrar") assert.match(sql, new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${m[1]}\\([^)]*\\) FROM PUBLIC, anon, authenticated`), `${f}: ${m[1]}`)
  }
  // La 202612041800 reemplaza las dos de la fase 1 (ya aplicadas con rebucret_*)
  const nueva = readFileSync(new URL("../../supabase/migrations/202612041800_remito_aridos.sql", import.meta.url), "utf8")
  for (const n of ["registrar_salida_arido", "anular_salida_arido"]) assert.match(nueva, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${n}\\(p jsonb\\)`))
})

test("el navegador no llama a las funciones de áridos: van por /api/zomatik/np-aridos", () => {
  for (const f of ["../zomatik/np-aridos-cliente.ts", "../../components/aridos/np-aridos-bloque.tsx", "../../components/add-dispatch-dialog.tsx", "../../components/aridos/articulo-zomatik.tsx"]) {
    const s = readFileSync(new URL(f, import.meta.url), "utf8")
    assert.doesNotMatch(s, /rpc\(\s*["'](registrar_salida_arido|anular_salida_arido|remito_arido_a_mano|zomatik_np_arido_registrar|zomatik_arido_remito_tomar)/, f)
  }
})

test("servidor: entradaSalidaArido controla lo que manda la pantalla (y nunca toma el usuario de ahí)", () => {
  const ok = { np_id: SALIDA, plant_id: CAN, fecha: HOY, patente: " ab123cd ", notes: "Venta NP", created_by: "Titan", supera_confirmado: true, renglones: [{ renglon_id: SALIDA, toneladas: 28.4 }], usuario: "Otro" }
  const e = NA.entradaSalidaArido(ok)
  assert.deepEqual(e, { np_id: SALIDA, plant_id: CAN, fecha: HOY, patente: "ab123cd", notes: "Venta NP", created_by: "Titan", supera_confirmado: true, renglones: [{ renglon_id: SALIDA, toneladas: 28.4 }] })
  assert.equal("usuario" in e, false)
  for (const mal of [{ np_id: "x" }, { fecha: "04/12/2026" }, { renglones: [] }, { renglones: [{ renglon_id: "x", toneladas: 1 }] }, { renglones: [{ renglon_id: SALIDA, toneladas: "abc" }] }])
    assert.equal(NA.entradaSalidaArido({ ...ok, ...mal }), null, JSON.stringify(mal))
})

test("servidor: las RPC van con el usuario y el «gerencial» del servidor; los RAISE vuelven como texto (SUPERA_NP pide confirmar)", async () => {
  const llamadas = []
  const sbCon = (res) => ({ rpc: async (n, a) => (llamadas.push([n, a]), res) })
  const entrada = NA.entradaSalidaArido({ np_id: SALIDA, plant_id: CAN, fecha: HOY, notes: "x", renglones: [{ renglon_id: SALIDA, toneladas: 1 }] })
  let r = await NA.registrarSalidaArido({ entrada, usuario: "Titan", sb: sbCon({ data: { salida_id: SALIDA, withdrawal_id: "w", supera: false, remitir: true }, error: null }) })
  assert.deepEqual(r, { ok: true, data: { salida_id: SALIDA, withdrawal_id: "w", supera: false, remitir: true } })
  assert.deepEqual([llamadas[0][0], llamadas[0][1].p.usuario], ["registrar_salida_arido", "Titan"])
  r = await NA.registrarSalidaArido({ entrada, usuario: "Titan", sb: sbCon({ data: null, error: { code: "P0001", message: "SUPERA_NP: la salida supera lo que queda en la NP." } }) })
  assert.deepEqual([r.ok, r.status, r.supera], [false, 409, true])
  r = await NA.registrarSalidaArido({ entrada, usuario: "Titan", sb: sbCon({ data: null, error: { code: "P0001", message: "La NP ya no está abierta. Actualizá la pantalla." } }) })
  assert.deepEqual([r.ok, r.status, r.error], [false, 422, "La NP ya no está abierta. Actualizá la pantalla."])
  r = await NA.registrarSalidaArido({ entrada, usuario: "Titan", sb: sbCon({ data: null, error: { code: "PGRST202", message: "Could not find the function public.registrar_salida_arido(p) in the schema cache" } }) })
  assert.equal(r.status, 409)
  await assert.rejects(NA.registrarSalidaArido({ entrada, usuario: "Titan", sb: sbCon({ data: null, error: { code: "57014", message: "statement timeout" } }) }))
  llamadas.length = 0
  r = await NA.anularSalidaAridoServidor({ salidaId: SALIDA, motivo: "cargada dos veces", confirmadoSinRemito: true, usuario: "Juan", gerencial: true, sb: sbCon({ data: { sin_devolver: ["Arena Fina"] }, error: null }) })
  assert.deepEqual(r, { ok: true, data: { sin_devolver: ["Arena Fina"] } })
  assert.deepEqual(llamadas[0][1].p, { salida_id: SALIDA, motivo: "cargada dos veces", usuario: "Juan", confirmado_sin_remito: true, gerencial: true })
  llamadas.length = 0
  r = await NA.remitoAridoAManoServidor({ salidaId: SALIDA, numero: "RM 0001-00002261", motivo: "lo hizo administración", usuario: "Juan", gerencial: false, sb: sbCon({ data: null, error: { code: "P0001", message: "Solo un gerencial puede marcar un remito hecho a mano." } }) })
  assert.deepEqual([r.ok, r.status], [false, 422])
  assert.equal(llamadas[0][1].p.gerencial, false)
})

test("ruta: salida, anular y a_mano por el servidor, con el permiso de la sección y el gerencial de la sesión", () => {
  const s = readFileSync(new URL("../../app/api/zomatik/np-aridos/route.ts", import.meta.url), "utf8")
  assert.match(s, /accion === "salida"[\s\S]*?puedeCon\(u, "despacho", "cargar"\)[\s\S]*?registrarSalidaArido\(\{ entrada, usuario: u\.name \}\)/)
  assert.match(s, /accion === "anular"[\s\S]*?puedeCon\(u, "historial", "borrar"\)[\s\S]*?confirmado && !gerencial/)
  assert.match(s, /accion === "a_mano"[\s\S]*?!gerencial/)
  assert.match(s, /const gerencial = tipoDe\(u\) === "gerencial"/)
})

// ---------------------------------------------------------------------------
// Auditoría 10/12: la salida 'a_mano' sin número (remito ajeno en la NP) se puede confirmar con el número
// ---------------------------------------------------------------------------

test("auditoría 10/12: 'a_mano' sin número no se muestra como «Remitida» y un gerencial la puede confirmar; la migración lo acepta", () => {
  assert.equal(X.MSJ_REMITO_ARIDOS.estado({ remito_estado: "a_mano", remito_numero: null, mensaje: "La NP tiene remitos que no hizo el sistema (RM 0001-00000001)" }), "Revisar: La NP tiene remitos que no hizo el sistema (RM 0001-00000001)")
  assert.equal(X.MSJ_REMITO_ARIDOS.estado({ remito_estado: "a_mano", remito_numero: "RM 0001-00000001" }), "Remitida a mano en Zomatik (RM 0001-00000001)")
  assert.equal(X.puedeConfirmarAMano({ remito_estado: "a_mano", remito_numero: null }), true)
  assert.equal(X.puedeConfirmarAMano({ remito_estado: "a_mano", remito_numero: "RM 0001-00000001" }), false, "ya confirmada")
  assert.equal(X.puedeConfirmarAMano({ remito_estado: "revisar", paso: "remito_sin_entrega" }), true)
  assert.equal(X.puedeConfirmarAMano({ remito_estado: "ok", remito_numero: "RM 0001-00000002" }), false)
  assert.equal(X.puedeConfirmarAMano({ remito_estado: "generando" }), false)
  assert.equal(X.puedeConfirmarAMano({ remito_estado: "a_mano", remito_numero: null, anulada_at: "2026-12-10T10:00:00Z" }), false)
  const sql = readFileSync(new URL("../../supabase/migrations/202612101200_remito_arido_a_mano_sin_numero.sql", import.meta.url), "utf8")
  assert.match(sql, /v_s\.remito_estado = 'a_mano' AND v_s\.remito_numero IS NULL/)
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.remito_arido_a_mano\(jsonb\) FROM PUBLIC, anon, authenticated;\nGRANT EXECUTE ON FUNCTION public\.remito_arido_a_mano\(jsonb\) TO service_role;/)
  assert.doesNotMatch(sql, /_?rebucret_/)
  assert.equal(sql.match(/^COMMIT;$/gm).length, 1)
  assert.match(sql, /^BEGIN;$/m)
})

test("auditoría 10/12: «Ya está remitido a mano» con un número que ya está en otra salida de la NP → avisa (409 repetido) y guarda solo al confirmar", async () => {
  const OTRA = "5a1d0000-0000-4000-8000-000000000002"
  const ANULADA = "5a1d0000-0000-4000-8000-000000000003"
  const sb = baseFalsa({
    zomatik_np_arido_salida: [
      { id: SALIDA, np_id: "npa-1", fecha: "2026-12-09", remito_estado: "a_mano", remito_numero: null, anulada_at: null },
      { id: OTRA, np_id: "npa-1", fecha: "2026-12-08", remito_estado: "a_mano", remito_numero: "RM 0001-00002261, RM 0001-00002262", anulada_at: null },
      { id: ANULADA, np_id: "npa-1", fecha: "2026-12-07", remito_estado: "a_mano", remito_numero: "RM 0001-00002263", anulada_at: "2026-12-07T12:00:00Z" },
      { id: "otra-np", np_id: "npa-2", fecha: "2026-12-08", remito_estado: "ok", remito_numero: "RM 0001-00002264", anulada_at: null },
    ],
  })
  let r = await NA.remitoAridoAManoServidor({ salidaId: SALIDA, numero: "rm 0001-00002262", motivo: "lo hizo administración", usuario: "Juan", gerencial: true, sb })
  assert.deepEqual([r.ok, r.status, r.repetido], [false, 409, true])
  assert.equal(r.error, NA.msjRemitoEnOtraSalida("RM 0001-00002262", ["08/12"]))
  assert.ok(!sb.llamadas.includes("remito_arido_a_mano"), "no se guardó")
  r = await NA.remitoAridoAManoServidor({ salidaId: SALIDA, numero: "RM 0001-00002262", motivo: "lo hizo administración", usuario: "Juan", gerencial: true, confirmarRepetido: true, sb })
  assert.equal(r.ok, true)
  assert.ok(sb.llamadas.includes("remito_arido_a_mano"))
  // El de una salida anulada o de otra NP no cuenta
  sb.llamadas.length = 0
  for (const numero of ["RM 0001-00002263", "RM 0001-00002264", "RM 0001-00002265"]) {
    r = await NA.remitoAridoAManoServidor({ salidaId: SALIDA, numero, motivo: "lo hizo administración", usuario: "Juan", gerencial: true, sb })
    assert.equal(r.ok, true, numero)
  }
  assert.equal(sb.llamadas.filter((n) => n === "remito_arido_a_mano").length, 3)
})
