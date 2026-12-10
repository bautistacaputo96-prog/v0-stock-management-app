// Pruebas de la NP de áridos, fase 1 (docs/specs/2026-12-03-np-aridos.md, sección 11): las funciones puras, el robot de
// solo lectura con el precio (navegador SIMULADO, lib/__fixtures__/np-aridos) y el servidor con una base SIMULADA en
// memoria. Las funciones SQL (registrar_salida_arido / anular_salida_arido) se prueban contra la base con BEGIN …
// ROLLBACK (casos 14 a 17 de la spec): acá solo se controla el archivo de la migración.
// Sin red, sin Zomatik, sin la base real. Los precios son de relleno.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as A from "../zomatik/np-aridos.ts"
import * as S from "../zomatik/np-aridos-servidor.ts"
import * as R from "../zomatik/np-robot.ts"
import * as W from "../zomatik/web.ts"
import * as T from "../zomatik/np-traer-servidor.ts"

const fxA = (f) => readFileSync(new URL(`../__fixtures__/np-aridos/${f}`, import.meta.url), "latin1")
const fxT = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np-traer/${f}`, import.meta.url), "latin1")
const fxN = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
const fxJ = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const resp = (html, status = 200) => ({ status, location: null, html })
const sinMontos = (x) => {
  const j = JSON.stringify(x)
  assert.doesNotMatch(j, /precio|costo|\$|1000\b|2000\b/i, `tiene montos: ${j.slice(0, 300)}`)
}

const CAN = "11111111-1111-4111-8111-111111111111"
const HUD = "22222222-2222-4222-8222-222222222222"
const M_ARENA = "aaaaaaaa-0000-4000-8000-000000000001"
const M_PIEDRA = "aaaaaaaa-0000-4000-8000-000000000002"
const M_ARENA_HUD = "aaaaaaaa-0000-4000-8000-000000000003"

// ===========================================================================
// 1. Funciones puras
// ===========================================================================

const fila = (x = {}) => ({ codigo: 157919, numero: "NP 0001-00001195", cliente: "CLIENTE A", estado: "PEN", autorizacion: { porAutorizar: false, conRemito: true }, ...x })
const campos = (x = {}) => ({ idcliente: "24644", numero: "0001-00001195", comprobante: "15", deposito: "116", depositoNombre: "Canning", fecha_entrega: "2026-12-05", estado: "1", proyecto: 77, marcaSistema: false, ...x })
const ARENA = { codigoArticulo: "10000004", nombreArticulo: "CCTS ARENA ESPECIAL", cantidad: 61.8, precio: 1000 }
const PIEDRA = { codigoArticulo: "10000612", nombreArticulo: "PIEDRA 6-12", cantidad: 17.8, precio: 2000 }
const FLETE = { codigoArticulo: "20000001", nombreArticulo: "FLETE", cantidad: 1, precio: 5 }
const HORMIGON = { codigoArticulo: "10090020", nombreArticulo: "H21-620-10 C (CAN)", cantidad: 8, precio: 5 }
const sinComp = { remitos: [], facturas: [] }
const materialesCan = () => [
  { id: M_ARENA, name: "Arena Fina", tipo: "arido_fino", zomatik_articulo_codigo: 10000004 },
  { id: M_PIEDRA, name: "Piedra Partida 6/12", tipo: "arido_grueso", zomatik_articulo_codigo: 10000612 },
  { id: "m-cem", name: "Cemento", tipo: "cemento", zomatik_articulo_codigo: null },
]
const ctx = (x = {}) => ({ materiales: materialesCan(), plantaNombre: "Canning", articulosHormigon: ["10090020", "10090014"], ...x })
const leida = (renglones, x = {}) => ({ fila: fila(x.fila), campos: campos(x.campos), renglones, comprobantes: x.comprobantes === undefined ? sinComp : x.comprobantes })

test("evaluarNpArido: NP de proyecto con arena y piedra vinculadas → ok, con material, t, precio y «Es de un proyecto.»", () => {
  const ev = A.evaluarNpArido(leida([ARENA, PIEDRA]), ctx())
  assert.equal(ev.ok, true, ev.error)
  assert.deepEqual(ev.renglones, [
    { articuloCodigo: 10000004, articuloNombre: "CCTS ARENA ESPECIAL", material_id: M_ARENA, material: "Arena Fina", toneladas: 61.8, precio_t: 1000 },
    { articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", material_id: M_PIEDRA, material: "Piedra Partida 6/12", toneladas: 17.8, precio_t: 2000 },
  ])
  assert.deepEqual(ev.avisos, ["Es de un proyecto."])
  assert.deepEqual([ev.proyecto, ev.comprobante, ev.otros], [77, "15", []])
  // Sin precio leído (o inválido): null
  const sinP = A.evaluarNpArido(leida([{ ...ARENA, precio: undefined }, { ...PIEDRA, precio: -3 }]), ctx())
  assert.deepEqual(sinP.renglones.map((r) => r.precio_t), [null, null])
})

test("evaluarNpArido: Piedra 6/12 sin vincular en Canning → sin_vincular con el material sugerido", () => {
  const m = materialesCan()
  m[1].zomatik_articulo_codigo = null
  const ev = A.evaluarNpArido(leida([ARENA, PIEDRA]), ctx({ materiales: m }))
  assert.deepEqual([ev.ok, ev.motivo, ev.error], [false, "sin_vincular", "PIEDRA 6-12 no está vinculado con un material de Canning."])
  assert.deepEqual(ev.sinVincular, [{ articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", materialSugeridoId: M_PIEDRA }])
  assert.equal(A.sugerenciaArticulo(m[1].name), 10000612)
  // Sin material parecido en la planta: sin sugerencia
  const ev2 = A.evaluarNpArido(leida([ARENA, PIEDRA]), ctx({ materiales: m.filter((x) => x.id !== M_PIEDRA) }))
  assert.deepEqual(ev2.sinVincular, [{ articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", materialSugeridoId: null }])
})

test("evaluarNpArido: hormigón → tiene_hormigon; solo flete → sin_materiales; árido + flete → ok con el flete en otros", () => {
  let ev = A.evaluarNpArido(leida([ARENA, HORMIGON]), ctx())
  assert.deepEqual([ev.motivo, ev.error], ["tiene_hormigon", "La NP tiene hormigón (H21-620-10 C (CAN)): se trae desde Programación."])
  ev = A.evaluarNpArido(leida([FLETE]), ctx())
  assert.deepEqual([ev.motivo, ev.error], ["sin_materiales", "La NP no tiene arena ni piedra."])
  ev = A.evaluarNpArido(leida([ARENA, FLETE], { campos: { proyecto: 0 } }), ctx())
  assert.equal(ev.ok, true)
  assert.deepEqual(ev.otros, ["FLETE"])
  assert.deepEqual(ev.avisos, ["Tiene FLETE (no es materia prima): no descuenta stock."])
  assert.equal(ev.proyecto, null)
})

test("evaluarNpArido: anulada, inactiva, sin autorizar, renglón doble, sin cantidad, 2.500 t; anulada gana; comprobantes son aviso", () => {
  const mot = (l) => A.evaluarNpArido(l, ctx()).motivo
  assert.equal(mot(leida([ARENA], { fila: { estado: "ANU" }, campos: { estado: "0" } })), "anulada")
  assert.equal(mot(leida([ARENA], { campos: { estado: "0" } })), "inactiva")
  assert.equal(mot(leida([ARENA], { fila: { autorizacion: { porAutorizar: true, conRemito: false } } })), "sin_autorizar")
  assert.equal(mot(leida([ARENA], { fila: { autorizacion: null } })), "sin_autorizar")
  assert.equal(mot(leida([ARENA], { campos: { marcaSistema: true } })), "del_sistema")
  assert.equal(mot(leida([ARENA, { ...ARENA, cantidad: 3 }])), "renglon_doble")
  assert.equal(mot(leida([{ ...ARENA, cantidad: null }])), "sin_cantidad")
  assert.equal(mot(leida([{ ...ARENA, cantidad: 0 }])), "sin_cantidad")
  assert.equal(mot(leida([{ ...ARENA, cantidad: 2500 }])), "no_se_entiende")
  assert.equal(mot(leida([ARENA], { campos: { comprobante: "" } })), "no_se_entiende")
  // Comprobantes: aviso, no rechazo
  let ev = A.evaluarNpArido(leida([ARENA], { campos: { proyecto: 0 }, comprobantes: { remitos: [{ numero: "RM2 0099-00000001" }], facturas: [{ numero: "F2 0001-00000001" }] } }), ctx())
  assert.deepEqual(ev.avisos, ['Ya tiene remitos en Zomatik (RM2 0099-00000001): "Salió" cuenta solo lo cargado acá.', "Tiene factura."])
  ev = A.evaluarNpArido(leida([ARENA], { campos: { proyecto: 0 }, comprobantes: null }), ctx())
  assert.deepEqual([ev.ok, ev.avisos], [true, ["No se pudo saber si tiene remitos en Zomatik."]])
})

test("kgDeToneladas, queda (sin las anuladas), superaQueda y toneladasTipeadas", () => {
  assert.equal(A.kgDeToneladas(28.4), 28400)
  assert.equal(A.kgDeToneladas(0.001), 1)
  assert.equal(A.queda({ toneladas: 61.8 }, [{ kg: 28400 }, { kg: 13300 }, { kg: 5000, anulada: true }]), 20.1)
  assert.equal(A.queda({ toneladas: 10 }, [{ kg: 12000 }]), -2)
  assert.equal(A.superaQueda(20.1, 20.1), false)
  assert.equal(A.superaQueda(20.11, 20.1), true)
  assert.equal(A.toneladasTipeadas("28,40"), 28.4)
  assert.equal(A.toneladasTipeadas(" 28.4 "), 28.4)
  assert.equal(A.toneladasTipeadas("28"), 28)
  assert.equal(A.toneladasTipeadas(""), null)
  assert.ok(Number.isNaN(A.toneladasTipeadas("0")))
  assert.ok(Number.isNaN(A.toneladasTipeadas("1.234,5")))
  assert.ok(Number.isNaN(A.toneladasTipeadas("abc")))
  assert.equal(A.tTxt(61.8), "61,8")
  assert.equal(A.tTxt(28), "28")
})

test("sugerenciaArticulo, esNpDeAridos y faltaMigracionAridos", () => {
  assert.equal(A.sugerenciaArticulo("Piedra Partida 6/12"), 10000612)
  assert.equal(A.sugerenciaArticulo("Arena Fina"), 10000004)
  assert.equal(A.sugerenciaArticulo("Gasoil"), null)
  const r = (...cs) => cs.map((c) => ({ codigoArticulo: c }))
  assert.equal(A.esNpDeAridos(r("10000004", "10000612"), { vinculados: [10000004, 10000612], hormigon: [] }), true)
  // Con un flete (u otro renglón que no es árido ni hormigón): igual es de áridos
  assert.equal(A.esNpDeAridos(r("10000004", "20000001"), { vinculados: [10000004], hormigon: [] }), true)
  // Árido conocido por CODIGOS_ARTICULO aunque no esté vinculado; el cemento (10000026) no es árido
  assert.equal(A.esNpDeAridos(r("10000612", "20000001"), { vinculados: [], hormigon: [] }), true)
  assert.equal(A.esNpDeAridos(r("10000026"), { vinculados: [], hormigon: [] }), false)
  // Con un hormigón (artículo de una fórmula), no; sin ningún árido, no
  assert.equal(A.esNpDeAridos(r("10000004", "10090020"), { vinculados: [10000004], hormigon: [10090020] }), false)
  assert.equal(A.esNpDeAridos(r("20000001", "20000002"), { vinculados: [], hormigon: [] }), false)
  assert.equal(A.esNpDeAridos([], { vinculados: [10000004], hormigon: [] }), false)
  assert.equal(A.materialRepetido({ 10000004: "m1", 10000612: "m1" }), true)
  assert.equal(A.materialRepetido({ 10000004: "m1", 10000612: "m2", 10000005: "" }), false)
  assert.equal(A.faltaMigracionAridos({ message: 'column zomatik_np_config.aridos_activo does not exist' }), true)
  assert.equal(A.faltaMigracionAridos({ message: "Could not find the table 'public.zomatik_np_arido' in the schema cache" }), true)
  assert.equal(A.faltaMigracionAridos({ message: "Could not find the function public.registrar_salida_arido(p) in the schema cache" }), true)
  assert.equal(A.faltaMigracionAridos({ message: "duplicate key value" }), false)
  assert.equal(A.faltaMigracionAridos(null), false)
})

test("los textos de la pantalla no llevan montos", () => {
  for (const [k, v] of Object.entries(A.MSJ_ARIDOS)) {
    const t = typeof v === "function" ? (k === "aviso_remitos" || k === "anulada" ? v(["RM2 X"]) : k === "supera" ? v(20.1) : v("X", "Y", 2)) : v
    assert.doesNotMatch(String(t), /\$|precio/i, k)
  }
})

// ===========================================================================
// 2. Robot de solo lectura con el precio (navegador simulado)
// ===========================================================================

function navFalso(rutas, { codigo = null } = {}) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) { nav.llamadas.push({ m: "SUC", ruta: id }); nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta) },
    async post(ruta, cuerpo) { return responder("POST", ruta, cuerpo ? Buffer.from(cuerpo).toString("latin1") : "") },
  }
  async function responder(m, ruta, cuerpo = null) {
    nav.llamadas.push({ m, ruta, suc: nav.suc, cuerpo })
    assert.ok(W.rutaPermitida(ruta, m) || (codigo !== null && W.rutaLecturaNp(ruta, m, codigo)), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]
  }
  return nav
}
const navListado = (html) => navFalso([
  ["GET", /^listado_pedidos\.php$/, resp(fxN("listado-buscador.html"))],
  ["POST", /^listado_pedidos\.php\?enviado=1$/, resp(html)],
])
const navNp = (codigo, { pagina = fxA("np-abierta-aridos.html"), detalle = fxA("detalle-aridos.html"), comprobantes = fxJ("comprobantes-sin-nada.html") } = {}) => navFalso([
  ["GET", new RegExp(`^modificar_pedidos\\.php\\?codigo=${codigo}$`), resp(pagina)],
  ["GET", /^manage_pedidos\.php\?/, resp(detalle)],
  ["GET", new RegExp(`^_comprobantes\\.php\\?ftarget=pedidos&ftargetid=${codigo}`), resp(comprobantes)],
], { codigo })
const D = { codigo: 157919, numero: "NP 0001-00001195", comprobante: "15" }

test("leerNpParaTraer: sin conPrecio, igual que siempre (sin precio); con conPrecio, el costo de cada renglón", async () => {
  const sin = await R.leerNpParaTraer(navNp(157919), D, { azar: () => 7 })
  assert.deepEqual(sin.renglones, [
    { codigoArticulo: "10000004", nombreArticulo: "CCTS ARENA ESPECIAL", cantidad: 61.8 },
    { codigoArticulo: "10000612", nombreArticulo: "PIEDRA 6-12", cantidad: 17.8 },
  ])
  assert.deepEqual([sin.campos.deposito, sin.campos.proyecto], ["116", 77])
  const con = await R.leerNpParaTraer(navNp(157919), D, { azar: () => 7, conPrecio: true })
  assert.deepEqual(con.renglones.map((r) => [r.codigoArticulo, r.cantidad, r.precio]), [["10000004", 61.8, 1000], ["10000612", 17.8, 2000]])
  assert.deepEqual(con.campos, sin.campos)
  // Solo lectura: nada de POST ni links de acción
  const nav = navNp(157919)
  await R.leerNpParaTraer(nav, D, { conPrecio: true })
  assert.ok(nav.llamadas.every((l) => l.m !== "POST"))
  assert.ok(nav.llamadas.every((l) => l.m !== "GET" || !/set_|borrar_|generar_|remitir_|fborrar|farticulo/.test(l.ruta)))
})

// ===========================================================================
// 3. Servidor con la base simulada
// ===========================================================================

/** Base en memoria con lo justo del cliente de Supabase que usa np-aridos-servidor. */
function baseFalsa(tablas, { sinMigracion = false, robotOcupado = false } = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  const errCol = (t, c) => ({ code: "42703", message: `column ${t}.${c} does not exist` })
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false; this.devolver = false; this.cols = "" }
    select(c) { if (this.op !== "select") this.devolver = true; else this.cols = c || ""; return this }
    eq(c, v) { this.f.push((r) => r[c] === v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    not(c, op, v) { this.f.push((r) => (r[c] ?? null) !== v); return this }
    order(c, o) { this.orden = [c, o?.ascending !== false]; return this }
    maybeSingle() { this.uno = true; return this }
    range(a, b) { this.rango = [a, b]; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      if (sinMigracion) {
        if (this.t === "zomatik_np_config" && /aridos_activo/.test(this.cols)) return { data: null, error: errCol("zomatik_np_config", "aridos_activo") }
        if (this.t === "materials" && /zomatik_articulo_codigo/.test(this.cols)) return { data: null, error: errCol("materials", "zomatik_articulo_codigo") }
        if (this.t.startsWith("zomatik_np_arido")) return { data: null, error: { code: "42P01", message: `relation "public.${this.t}" does not exist` } }
      }
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        for (const v of [].concat(this.vals)) filas.push({ id: `${this.t}-${filas.length + 1}`, created_at: new Date().toISOString(), ...v })
        return { data: null, error: null }
      }
      if (this.op === "update") {
        const tocadas = filas.filter(pasa)
        if (this.t === "materials" && this.vals.zomatik_articulo_codigo != null && tocadas.length && filas.some((r) => !tocadas.includes(r) && r.plant_id === tocadas[0].plant_id && r.zomatik_articulo_codigo === this.vals.zomatik_articulo_codigo))
          return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "materials_zomatik_articulo_planta_key"' } }
        for (const r of tocadas) Object.assign(r, this.vals)
        return { data: this.devolver ? tocadas.map((r) => ({ id: r.id })) : null, error: null }
      }
      const r = filas.filter(pasa).map((x) => ({ ...x }))
      if (this.orden) {
        const [c, asc] = this.orden
        r.sort((a, b) => (String(a[c] ?? "") < String(b[c] ?? "") ? -1 : String(a[c] ?? "") > String(b[c] ?? "") ? 1 : 0) * (asc ? 1 : -1))
      }
      const rr = this.rango ? r.slice(this.rango[0], this.rango[1] + 1) : r.slice(0, 1000) // el tope de Supabase
      return { data: this.uno ? rr[0] || null : rr, error: null }
    }
  }
  const rpcs = {
    zomatik_robot_tomar: ({ p_quien, p_segundos }) => {
      if (robotOcupado) return false
      const t = (db.integraciones ||= []).find((x) => x.clave === "zomatik_robot")
      if (t && t.conectado_por !== p_quien && Date.parse(t.valor) > Date.now()) return false
      if (t) Object.assign(t, { valor: new Date(Date.now() + p_segundos * 1000).toISOString(), conectado_por: p_quien })
      else db.integraciones.push({ clave: "zomatik_robot", valor: new Date(Date.now() + p_segundos * 1000).toISOString(), conectado_por: p_quien })
      return true
    },
    zomatik_robot_soltar: ({ p_quien }) => { db.integraciones = (db.integraciones || []).filter((x) => !(x.clave === "zomatik_robot" && x.conectado_por === p_quien)); return null },
    // Como la función SQL de la migración: atómica, ON CONFLICT (zomatik_codigo) DO NOTHING
    zomatik_np_arido_registrar: ({ p }) => {
      const nps = (db.zomatik_np_arido ||= [])
      const ya = nps.find((x) => x.zomatik_codigo === p.zomatik_codigo)
      if (ya) return { id: ya.id, ya: true }
      const id = `npa-${nps.length + 1}`
      const { renglones, ...np } = p
      nps.push({ id, estado: "ok", created_at: new Date().toISOString(), ...np })
      for (const [i, r] of renglones.entries()) (db.zomatik_np_arido_renglon ||= []).push({ id: `${id}-r${i + 1}`, np_id: id, ...r })
      return { id, ya: false }
    },
  }
  const llamadas = []
  return {
    db, llamadas,
    from: (t) => new Q(t),
    rpc: async (n, a) => {
      llamadas.push(n)
      return { data: rpcs[n] ? rpcs[n](a) : null, error: null }
    },
  }
}

const tablas = (extra = {}) => ({
  plants: [{ id: HUD, name: "Hudson" }, { id: CAN, name: "Canning" }],
  zomatik_np_config: [
    { plant_id: HUD, activo: true, deposito: 113, aridos_activo: true },
    { plant_id: CAN, activo: true, deposito: 116, aridos_activo: true },
  ],
  materials: [...materialesCan().map((m) => ({ ...m, plant_id: CAN })), { id: M_ARENA_HUD, name: "Arena Fina", tipo: "arido_fino", zomatik_articulo_codigo: 10000004, plant_id: HUD }],
  formulas: [{ id: "f-can", plant_id: CAN, zomatik_articulo_codigo: 10090020 }, { id: "f-sin", plant_id: CAN, zomatik_articulo_codigo: null }],
  clients: [{ id: "c-1", name: "CLIENTE A", zomatik_codigo: 24644 }],
  zomatik_np_arido: [], zomatik_np_arido_renglon: [], zomatik_np_arido_salida: [], zomatik_np_arido_salida_renglon: [],
  zomatik_np: [], activity_log: [], integraciones: [],
  ...extra,
})

function dep({ pagina, detalle, comprobantes } = {}) {
  const cuenta = { lectura: 0, lecturaNp: 0, esperas: 0 }
  let reloj = 1_000_000
  return {
    cuenta,
    dep: {
      navegadorLectura: async () => { cuenta.lectura++; return navListado(fxT("listado-1195.html")) },
      navegadorLecturaNp: async (codigo) => { cuenta.lecturaNp++; return navNp(codigo, { pagina, detalle, comprobantes }) },
      robot: { buscarNpPorNumero: R.buscarNpPorNumero, leerNpParaTraer: R.leerNpParaTraer },
      ahora: () => reloj,
      esperar: async (ms) => { cuenta.esperas++; reloj += ms },
    },
  }
}
const traer = (sb, d, x = {}) => S.traerNpArido({ numero: "1195", plantId: CAN, usuario: "Titan", conPrecio: false, sb, dep: d, ...x })
const turnoSuelto = (sb) => assert.equal((sb.db.integraciones || []).filter((x) => x.clave === "zomatik_robot").length, 0)
const clienteListado = async () => (await R.buscarNpPorNumero(navListado(fxT("listado-1195.html")), { numero: "0001-00001195", comprobante: null })).filas[0].cliente

test("traerNpArido: registra la NP y sus 2 renglones (con precio en la base), Actividad sin montos, turno tomado y soltado", async () => {
  const sb = baseFalsa(tablas())
  const { dep: d, cuenta } = dep()
  const r = await traer(sb, d)
  assert.equal(r.ok, true, r.error)
  assert.equal(r.yaEstaba, false)
  assert.deepEqual(r.avisos, ["Es de un proyecto."])
  const cliente = await clienteListado()
  const np = sb.db.zomatik_np_arido[0]
  assert.deepEqual(
    { plant_id: np.plant_id, client_id: np.client_id, cliente_zomatik: np.cliente_zomatik, cliente_nombre: np.cliente_nombre, numero: np.numero, zomatik_codigo: np.zomatik_codigo, tipo: np.tipo, proyecto_codigo: np.proyecto_codigo, fecha_zomatik: np.fecha_zomatik, created_by: np.created_by, estado: np.estado },
    { plant_id: CAN, client_id: "c-1", cliente_zomatik: 24644, cliente_nombre: cliente, numero: "NP 0001-00001195", zomatik_codigo: 157919, tipo: "proyecto", proyecto_codigo: 77, fecha_zomatik: "2026-11-19", created_by: "Titan", estado: "ok" },
  )
  assert.deepEqual(sb.db.zomatik_np_arido_renglon.map((x) => [x.articulo_codigo, x.material_id, x.toneladas, x.precio_t]), [[10000004, M_ARENA, 61.8, 1000], [10000612, M_PIEDRA, 17.8, 2000]])
  // La respuesta, sin precio (sin el permiso)
  sinMontos(r)
  assert.deepEqual(r.np.renglones.map((x) => [x.material, x.toneladas, x.salio, x.queda]), [["Arena Fina", 61.8, 0, 61.8], ["Piedra Partida 6/12", 17.8, 0, 17.8]])
  assert.ok(r.np.renglones.every((x) => !("precio_t" in x)))
  // Actividad: una, sin montos
  const act = sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "NP de áridos traída de Zomatik")
  assert.equal(act.length, 1)
  assert.deepEqual([act[0].action, act[0].entity, act[0].plant_id, act[0].reference, act[0].details.Materiales], ["crear", "zomatik_np", CAN, "NP 0001-00001195", "Arena Fina 61,8 t · Piedra Partida 6/12 17,8 t"])
  sinMontos(act[0])
  assert.ok(sb.llamadas.includes("zomatik_robot_tomar"))
  assert.ok(sb.llamadas.includes("zomatik_robot_soltar"))
  turnoSuelto(sb)
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp], [1, 1])
  // Con el permiso de precios: el precio va en la respuesta
  const sb2 = baseFalsa(tablas())
  const r2 = await traer(sb2, dep().dep, { conPrecio: true })
  assert.deepEqual(r2.np.renglones.map((x) => x.precio_t), [1000, 2000])
})

test("traerNpArido: si ya estaba no usa el navegador; NP de otra planta (depósito 113 con Canning) → otra_planta y nada registrado", async () => {
  const sb = baseFalsa(tablas())
  await traer(sb, dep().dep)
  const { dep: d, cuenta } = dep()
  const r = await traer(sb, d)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.numero], [true, true, "NP 0001-00001195"])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp], [0, 0])
  assert.equal(sb.db.zomatik_np_arido.length, 1)
  // Desde Hudson, la misma NP (ya en el sistema, de Canning)
  const r2 = await traer(sb, dep().dep, { plantId: HUD })
  assert.deepEqual([r2.motivo, r2.error], ["otra_planta", "La NP es de Canning: elegí esa planta arriba o revisá el número."])
  // Cerrada en el sistema
  sb.db.zomatik_np_arido[0].estado = "cerrada"
  assert.equal((await traer(sb, dep().dep)).motivo, "cerrada")
  // Leída de Zomatik con el depósito 113 (Hudson) y la planta Canning elegida
  const sb3 = baseFalsa(tablas())
  const pagina = fxA("np-abierta-aridos.html").replace('<option value="116" selected>', '<option value="116">').replace('<option value="113">', '<option value="113" selected>')
  const r3 = await traer(sb3, dep({ pagina }).dep)
  assert.deepEqual([r3.motivo, r3.error], ["otra_planta", "La NP es de Hudson: elegí esa planta arriba o revisá el número."])
  assert.equal(sb3.db.zomatik_np_arido.length, 0)
  turnoSuelto(sb3)
})

test("traerNpArido: llave apagada → apagada sin Zomatik; robot ocupado 15 s → ocupado; sin la migración → falta_migracion", async () => {
  const t = tablas()
  t.zomatik_np_config[1].aridos_activo = false
  let { dep: d, cuenta } = dep()
  let r = await traer(baseFalsa(t), d)
  assert.deepEqual([r.motivo, cuenta.lectura], ["apagada", 0])
  ;({ dep: d, cuenta } = dep())
  const sb = baseFalsa(tablas(), { robotOcupado: true })
  r = await traer(sb, d)
  assert.deepEqual([r.motivo, cuenta.lectura, sb.db.zomatik_np_arido.length], ["ocupado", 0, 0])
  assert.ok(cuenta.esperas >= 4)
  ;({ dep: d, cuenta } = dep())
  r = await traer(baseFalsa(tablas(), { sinMigracion: true }), d)
  assert.deepEqual([r.motivo, cuenta.lectura], ["falta_migracion", 0])
  // Número mal escrito o de otra serie: sin Zomatik
  assert.equal((await traer(baseFalsa(tablas()), dep().dep, { numero: "abc" })).motivo, "formato")
  assert.equal((await traer(baseFalsa(tablas()), dep().dep, { numero: "999" })).motivo, "otra_serie")
})

test("traerNpArido: cliente que no está en el sistema → client_id null con la razón social; sin vincular → materiales para elegir", async () => {
  const sb = baseFalsa(tablas({ clients: [] }))
  const r = await traer(sb, dep().dep)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([sb.db.zomatik_np_arido[0].client_id, sb.db.zomatik_np_arido[0].cliente_nombre], [null, await clienteListado()])
  const t = tablas()
  t.materials.find((m) => m.id === M_PIEDRA).zomatik_articulo_codigo = null
  const sb2 = baseFalsa(t)
  const r2 = await traer(sb2, dep().dep)
  assert.deepEqual([r2.ok, r2.motivo], [false, "sin_vincular"])
  assert.deepEqual(r2.sinVincular, [{ articuloCodigo: 10000612, articuloNombre: "PIEDRA 6-12", materialSugeridoId: M_PIEDRA }])
  // La arena ya está con otro artículo de esta NP: se marca (no se ofrece para la piedra)
  assert.deepEqual(r2.materiales, [{ id: M_ARENA, name: "Arena Fina", enLaNp: true }, { id: M_PIEDRA, name: "Piedra Partida 6/12", enLaNp: false }])
  assert.equal(sb2.db.zomatik_np_arido.length, 0)
  turnoSuelto(sb2)
})

test("npsAridoAbiertas: sin precios_np ningún precio_t en el JSON; con el permiso, sí; salió y queda sin las anuladas", async () => {
  const sb = baseFalsa(tablas())
  await traer(sb, dep().dep)
  const [ra, rp] = sb.db.zomatik_np_arido_renglon
  sb.db.zomatik_np_arido_salida.push(
    { id: "s1", np_id: "npa-1", fecha: "2026-12-03", patente: "AB123CD", supera_np: false, created_by: "Titan", created_at: new Date().toISOString(), anulada_at: null, anulada_motivo: null },
    { id: "s2", np_id: "npa-1", fecha: "2026-12-03", patente: null, supera_np: false, created_by: "Titan", created_at: new Date().toISOString(), anulada_at: new Date().toISOString(), anulada_motivo: "cargada dos veces" },
  )
  sb.db.zomatik_np_arido_salida_renglon.push({ salida_id: "s1", renglon_id: ra.id, kg: 28400, precio_t: 1000 }, { salida_id: "s2", renglon_id: ra.id, kg: 5000, precio_t: 1000 })
  const sin = await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb })
  assert.equal(sin.activo, true)
  assert.doesNotMatch(JSON.stringify(sin), /precio_t/)
  assert.deepEqual(sin.nps[0].renglones.map((x) => [x.salio, x.queda]), [[28.4, 33.4], [0, 17.8]])
  assert.deepEqual(sin.nps[0].salidas.map((s) => [s.id, s.renglones.map((x) => x.toneladas)]), [["s1", [28.4]], ["s2", [5]]])
  const con = await S.npsAridoAbiertas({ plantId: CAN, conPrecio: true, sb })
  assert.deepEqual(con.nps[0].renglones.map((x) => x.precio_t), [1000, 2000])
  assert.deepEqual(con.nps[0].salidas[0].renglones[0].precio_t, 1000)
  assert.equal(rp.material_id, M_PIEDRA)
  // Otra planta: nada; cerrada: no aparece; sin la llave o sin la migración: activo = false
  assert.deepEqual((await S.npsAridoAbiertas({ plantId: HUD, conPrecio: false, sb })).nps, [])
  const sinMig = await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb: baseFalsa(tablas(), { sinMigracion: true }) })
  assert.deepEqual([sinMig.activo, sinMig.migracion, sinMig.nps], [false, false, []])
  sb.db.zomatik_np_arido[0].estado = "cerrada"
  assert.deepEqual((await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb })).nps, [])
})

test("npsAridoAbiertas: sin nada por salir, solo las que tuvieron salidas en los últimos 7 días", async () => {
  const sb = baseFalsa(tablas())
  await traer(sb, dep().dep)
  const [ra, rp] = sb.db.zomatik_np_arido_renglon
  const hace = (d) => new Date(Date.now() - d * 86400_000).toISOString()
  sb.db.zomatik_np_arido_salida.push({ id: "s1", np_id: "npa-1", fecha: "2026-11-20", patente: null, supera_np: false, created_by: "x", created_at: hace(10), anulada_at: null, anulada_motivo: null })
  sb.db.zomatik_np_arido_salida_renglon.push({ salida_id: "s1", renglon_id: ra.id, kg: 61800, precio_t: null }, { salida_id: "s1", renglon_id: rp.id, kg: 17800, precio_t: null })
  assert.deepEqual((await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb })).nps, [])
  sb.db.zomatik_np_arido_salida[0].created_at = hace(2)
  assert.equal((await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb })).nps.length, 1)
})

test("auditoría 10/12: una NP con más de 2.000 t de un árido dice por qué no se trae", () => {
  const ev = A.evaluarNpArido(leida([{ ...ARENA, cantidad: 61800 }, PIEDRA]), ctx())
  assert.equal(ev.ok, false)
  assert.equal(ev.motivo, "no_se_entiende")
  assert.match(ev.error, /más de 2\.000 t de .*¿está cargada en kg\?/)
})

test("auditoría 10/12: npsAridoAbiertas con más de 1000 salidas (tope de Supabase) suma todas; la más nueva primero", async () => {
  const sb = baseFalsa(tablas())
  await traer(sb, dep().dep)
  const [ra] = sb.db.zomatik_np_arido_renglon
  const base = Date.parse("2026-12-01T12:00:00Z")
  for (let i = 0; i < 2500; i++) {
    const id = `s${String(i).padStart(5, "0")}`
    sb.db.zomatik_np_arido_salida.push({ id, np_id: "npa-1", fecha: "2026-12-01", patente: null, supera_np: false, created_by: "x", created_at: new Date(base + i * 1000).toISOString(), anulada_at: null, anulada_motivo: null })
    sb.db.zomatik_np_arido_salida_renglon.push({ salida_id: id, renglon_id: ra.id, kg: 10, precio_t: null })
  }
  const r = await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb })
  assert.equal(r.nps[0].salidas.length, 2500)
  assert.equal(r.nps[0].renglones[0].salio, 25)
  assert.equal(r.nps[0].salidas[0].id, "s02499")
  // Una página corrida (la misma fila dos veces) no cuenta dos veces
  sb.db.zomatik_np_arido_salida.push({ ...sb.db.zomatik_np_arido_salida[0] })
  sb.db.zomatik_np_arido_salida_renglon.push({ ...sb.db.zomatik_np_arido_salida_renglon[0] })
  const d = await S.npsAridoAbiertas({ plantId: CAN, conPrecio: false, sb })
  assert.equal(d.nps[0].salidas.length, 2500)
  assert.equal(d.nps[0].renglones[0].salio, 25)
  assert.deepEqual(d.nps[0].salidas[0].renglones.map((x) => x.toneladas), [0.01])
})

test("vincularMaterial: guarda el código; nunca pisa sin aviso (reemplaza / en_otro piden confirmación y motivo); otra planta o no árido → no", async () => {
  const t = tablas()
  t.materials.find((m) => m.id === M_PIEDRA).zomatik_articulo_codigo = null
  t.zomatik_articulos = [{ codigo: 10000004, nombre: "CCTS ARENA ESPECIAL" }]
  const sb = baseFalsa(t)
  const mat = (id) => sb.db.materials.find((m) => m.id === id)
  const v = (x) => S.vincularMaterial({ plantId: CAN, usuario: "Juan", sb, ...x })
  // Primer vínculo, sin conflictos: sin motivo
  assert.deepEqual(await v({ materialId: M_PIEDRA, articuloCodigo: 10000612 }), { ok: true })
  assert.equal(mat(M_PIEDRA).zomatik_articulo_codigo, 10000612)
  assert.equal(sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "Material vinculado con Zomatik").length, 1)
  // La piedra ya tiene 10000612: cambiarla pide confirmación (y no toca nada)
  let r = await v({ materialId: M_PIEDRA, articuloCodigo: 10000005 })
  assert.deepEqual([r.ok, r.status, r.motivo, r.actual], [false, 409, "reemplaza", { codigo: 10000612, nombre: null }])
  assert.equal(r.error, "Piedra Partida 6/12 ya está vinculado con 10000612. ¿Lo cambiás por 10000005?")
  assert.equal(mat(M_PIEDRA).zomatik_articulo_codigo, 10000612)
  // Confirmado sin motivo → pide motivo; con motivo → cambia, con «Antes» y el motivo en Actividad
  assert.equal((await v({ materialId: M_PIEDRA, articuloCodigo: 10000005, reemplazar: true })).motivo, "falta_motivo")
  assert.deepEqual(await v({ materialId: M_PIEDRA, articuloCodigo: 10000005, reemplazar: true, motivo: "estaba mal vinculado" }), { ok: true })
  assert.equal(mat(M_PIEDRA).zomatik_articulo_codigo, 10000005)
  let act = sb.db.activity_log.at(-1).details
  assert.deepEqual([act.Antes, act.Motivo], ["10000612", "estaba mal vinculado"])
  // El código ya está en otro material (la arena tiene 10000004): ofrece pasarlo, no queda trabado en «repetido»
  mat(M_PIEDRA).zomatik_articulo_codigo = null
  r = await v({ materialId: M_PIEDRA, articuloCodigo: 10000004 })
  assert.deepEqual([r.ok, r.motivo, r.otro], [false, "en_otro", { id: M_ARENA, name: "Arena Fina" }])
  assert.equal(r.error, "El artículo 10000004 (CCTS ARENA ESPECIAL) ya está vinculado con Arena Fina. ¿Lo pasás a Piedra Partida 6/12? Arena Fina queda sin artículo.")
  assert.equal((await v({ materialId: M_PIEDRA, articuloCodigo: 10000004, mover: true })).motivo, "falta_motivo")
  assert.deepEqual(await v({ materialId: M_PIEDRA, articuloCodigo: 10000004, mover: true, motivo: "la arena es la otra" }), { ok: true })
  assert.deepEqual([mat(M_PIEDRA).zomatik_articulo_codigo, mat(M_ARENA).zomatik_articulo_codigo], [10000004, null])
  act = sb.db.activity_log.at(-1).details
  assert.deepEqual([act["Se lo sacó a"], act["Artículo de Zomatik"]], ["Arena Fina", "10000004 (CCTS ARENA ESPECIAL)"])
  // Quitar: con motivo
  assert.equal((await v({ materialId: M_PIEDRA, articuloCodigo: null })).motivo, "falta_motivo")
  assert.deepEqual(await v({ materialId: M_PIEDRA, articuloCodigo: null, motivo: "no se vende más" }), { ok: true })
  assert.equal(mat(M_PIEDRA).zomatik_articulo_codigo, null)
  assert.equal(sb.db.activity_log.at(-1).details["Qué pasó"], "Material desvinculado de Zomatik")
  // Otra planta, no árido, código inválido
  assert.equal((await v({ materialId: M_ARENA_HUD, articuloCodigo: 10000004 })).ok, false)
  assert.deepEqual(await v({ materialId: "m-cem", articuloCodigo: 10000026 }), { ok: false, error: "Solo se vinculan arenas y piedras.", status: 400 })
  assert.equal((await v({ materialId: M_PIEDRA, articuloCodigo: -1 })).status, 400)
})

test("vinculosDePlanta: los áridos de la planta con código, nombre (copia o renglón de NP) y sugerencia; sin la migración, nada", async () => {
  const t = tablas({ zomatik_articulos: [{ codigo: 10000004, nombre: "CCTS ARENA ESPECIAL" }] })
  t.zomatik_np_arido_renglon = [{ id: "r1", np_id: "x", articulo_codigo: 10000612, articulo_nombre: "PIEDRA 6-12", material_id: M_PIEDRA, toneladas: 1 }]
  const r = await S.vinculosDePlanta({ plantId: CAN, sb: baseFalsa(t) })
  assert.equal(r.migracion, true)
  assert.deepEqual(r.materiales.map((m) => [m.name, m.zomatik_articulo_codigo, m.articulo_nombre, m.sugerido]), [
    ["Arena Fina", 10000004, "CCTS ARENA ESPECIAL", 10000004],
    ["Piedra Partida 6/12", 10000612, "PIEDRA 6-12", 10000612],
  ])
  assert.deepEqual(await S.vinculosDePlanta({ plantId: CAN, sb: baseFalsa(tablas(), { sinMigracion: true }) }), { migracion: false, materiales: [] })
})

test("cerrarNpArido: queda cerrada con quién y motivo; una segunda vez da error", async () => {
  const sb = baseFalsa(tablas())
  await traer(sb, dep().dep)
  let r = await S.cerrarNpArido({ npId: "npa-1", motivo: "el cliente no retira más", usuario: "Juan", sb })
  assert.deepEqual(r, { ok: true })
  const np = sb.db.zomatik_np_arido[0]
  assert.deepEqual([np.estado, np.cerrada_por, np.cerrada_motivo], ["cerrada", "Juan", "el cliente no retira más"])
  r = await S.cerrarNpArido({ npId: "npa-1", motivo: "otra vez", usuario: "Juan", sb })
  assert.deepEqual([r.ok, r.status], [false, 409])
  assert.equal((await S.cerrarNpArido({ npId: "npa-9", motivo: "no existe", usuario: "Juan", sb })).status, 404)
})

// ===========================================================================
// 4. Traer NP de hormigón (Programación) con una NP de áridos (5.5)
// ===========================================================================

test("traerNp (hormigón) con una NP de áridos (vinculada, conocida o con flete) → es_de_aridos; sin ningún árido, el texto de siempre", async () => {
  const t = tablas({ zomatik_articulos: [], scheduled_dispatches: [], zomatik_np_uso: [] })
  t.zomatik_np_config = t.zomatik_np_config.map((c) => ({ ...c, exigir_np: "aviso", aviso_hasta: null, desde: null }))
  const pagina = fxA("np-abierta-aridos.html").replace('name="proyecto" value="77"', 'name="proyecto" value="0"')
  const d = (x) => ({ ...dep({ pagina }).dep, ...x })
  let r = await T.traerNp({ numero: "1195", plantId: CAN, clientId: null, formulaId: null, remito: null, usuario: "Titan", sb: baseFalsa(t), dep: d() })
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "es_de_aridos", "Es una NP de áridos: cargá la salida en Despacho › Despacho por árido."])
  // La piedra sin vincular pero conocida (CODIGOS_ARTICULO): igual es de áridos
  const t2 = JSON.parse(JSON.stringify(t))
  t2.materials.find((m) => m.id === M_PIEDRA).zomatik_articulo_codigo = null
  r = await T.traerNp({ numero: "1195", plantId: CAN, clientId: null, formulaId: null, remito: null, usuario: "Titan", sb: baseFalsa(t2), dep: d() })
  assert.equal(r.motivo, "es_de_aridos")
  // Árido + flete: igual es de áridos
  const detalleFlete = fxA("detalle-aridos.html").replace("10000612", "20000001").replace("PIEDRA 6-12", "FLETE")
  r = await T.traerNp({ numero: "1195", plantId: CAN, clientId: null, formulaId: null, remito: null, usuario: "Titan", sb: baseFalsa(t), dep: { ...dep({ pagina, detalle: detalleFlete }).dep } })
  assert.equal(r.motivo, "es_de_aridos")
  // Ningún árido (artículos desconocidos y sin vincular): el texto de siempre
  const detalleOtros = fxA("detalle-aridos.html").replace("10000612", "20000001").replace("10000004", "20000002")
  r = await T.traerNp({ numero: "1195", plantId: CAN, clientId: null, formulaId: null, remito: null, usuario: "Titan", sb: baseFalsa(t), dep: { ...dep({ pagina, detalle: detalleOtros }).dep } })
  assert.equal(r.motivo, "sin_formula")
  // Sin la migración (no existe la columna): solo por el artículo conocido
  r = await T.traerNp({ numero: "1195", plantId: CAN, clientId: null, formulaId: null, remito: null, usuario: "Titan", sb: baseFalsa(t, { sinMigracion: true }), dep: d() })
  assert.equal(r.motivo, "es_de_aridos")
  r = await T.traerNp({ numero: "1195", plantId: CAN, clientId: null, formulaId: null, remito: null, usuario: "Titan", sb: baseFalsa(t, { sinMigracion: true }), dep: { ...dep({ pagina, detalle: detalleOtros }).dep } })
  assert.equal(r.motivo, "sin_formula")
})

// ===========================================================================
// 5. La migración (sin base): forma y reglas
// ===========================================================================

test("migración: llaves apagadas, tablas con RLS y sin acceso del navegador, funciones con permiso de la sesión", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/202612031500_np_aridos.sql", import.meta.url), "utf8")
  assert.match(sql, /aridos_activo boolean NOT NULL DEFAULT false/)
  assert.match(sql, /remitir_aridos_activo boolean NOT NULL DEFAULT false/)
  for (const t of ["zomatik_np_arido", "zomatik_np_arido_renglon", "zomatik_np_arido_salida", "zomatik_np_arido_salida_renglon"]) {
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY`))
    assert.match(sql, new RegExp(`REVOKE ALL ON TABLE public\\.${t} FROM PUBLIC, anon, authenticated`))
    assert.doesNotMatch(sql, new RegExp(`CREATE POLICY \\w+ ON public\\.${t}\\b`))
  }
  assert.doesNotMatch(sql, /GRANT [^;]* TO anon/i)
  const fn = (n) => sql.slice(sql.indexOf(`FUNCTION public.${n}(`), sql.indexOf("$$;", sql.indexOf(`FUNCTION public.${n}(`)))
  // 08/12: solo el servidor (en producción no hay rebucret_*): el usuario lo manda la ruta
  for (const n of ["registrar_salida_arido", "anular_salida_arido"]) {
    assert.match(fn(n), /SECURITY DEFINER[\s\S]*v_usuario +text := coalesce\(nullif\(btrim\(coalesce\(p->>'usuario', ''\)\), ''\), 'sistema'\)/)
    assert.match(sql, new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${n}\\(jsonb\\) FROM PUBLIC, anon, authenticated;\\nGRANT EXECUTE ON FUNCTION public\\.${n}\\(jsonb\\) TO service_role;`))
  }
  assert.match(fn("registrar_salida_arido"), /SUPERA_NP/)
  assert.match(fn("registrar_salida_arido"), /round\(r\.t \* 1000, 2\)/)
  assert.match(fn("registrar_salida_arido"), /_mover_stock/)
  assert.match(fn("anular_salida_arido"), /-r\.kg/)
  // Recuento posterior: como _aplicar_neto, movimiento de 0 kg con la nota y nada a v_mover
  const anular = fn("anular_salida_arido")
  assert.match(anular, /v_ancla := public\._ancla_stock\(r\.mid, v_s\.created_at\)/)
  const conAncla = anular.slice(anular.indexOf("IF v_ancla IS NOT NULL THEN"), anular.indexOf("ELSE", anular.indexOf("IF v_ancla IS NOT NULL THEN")))
  assert.match(conAncla, /'consumo', 0,/)
  assert.match(conAncla, /no se devuelve stock: recuento posterior/)
  assert.doesNotMatch(conAncla, /v_mover/)
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.zomatik_np_arido_salida \([\s\S]*?plant_id uuid NOT NULL REFERENCES public\.plants\(id\)/)
  // Actividad sin montos
  for (const n of ["registrar_salida_arido", "anular_salida_arido"]) {
    const act = fn(n).slice(fn(n).indexOf("INSERT INTO activity_log"))
    assert.doesNotMatch(act, /precio/i, n)
  }
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.zomatik_np_arido_registrar\(jsonb\) FROM PUBLIC, anon, authenticated/)
  assert.match(sql, /^BEGIN;$/m)
  assert.match(sql, /^COMMIT;$/m)
})
