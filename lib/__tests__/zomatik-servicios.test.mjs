// Pruebas del remito del bombeo (servicios) contra la NP (docs/specs/2026-12-08-remitir-bombeo.md, sección 10): las
// puras, el robot genérico sin OF con un navegador SIMULADO (lib/__fixtures__/remito-servicios + capturas de Z1) y el
// servidor con una base y un robot simulados. Sin red, sin Zomatik, sin la base real. Cliente, NP y precios de relleno.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as S from "../zomatik/remito-servicios.ts"
import * as SS from "../zomatik/remito-servicios-servidor.ts"
import * as RA from "../zomatik/remito-aridos-robot.ts"
import * as Z1 from "../zomatik/z1.ts"
import * as Z1S from "../zomatik/z1-servidor.ts"
import * as W from "../zomatik/web.ts"

const fxS = (f) => readFileSync(new URL(`../__fixtures__/remito-servicios/${f}`, import.meta.url), "latin1")
const fxZ = (f) => readFileSync(new URL(`../__fixtures__/zomatik-z1/${f}`, import.meta.url), "latin1")
const fxJ = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const SQL = readFileSync(new URL("../../supabase/migrations/202612081300_remito_servicios.sql", import.meta.url), "utf8")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const resp = (html, status = 200, location = null) => ({ status, location, html })
const conSuc = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
const HOY = "2026-12-08"
const DIA = "2026-12-01"
const PEDIDO = "b0b0b0b0-0000-4000-8000-000000000001"
const NP_NUM = "NP 0001-00004101"
const NP_COD = 157767
const MARCA = S.marcaServicio(PEDIDO, DIA, NP_NUM)
const M3 = 10099003, ARR = 10099004, PLUMA = 10099001, SUPER = 10099015

// ===========================================================================
// 1. Puras
// ===========================================================================

const R = (cods, pend = 100) => cods.map((codigo) => ({ codigo, pendiente: pend }))
const prop = (pedido, extra = {}) => S.propuestaServicios({ pedido, dias: [{ dia: DIA, m3: 12 }], renglones: R([M3, ARR]), ...extra })

test("propuesta (D5): bomba de un día → m³ del día y 1 arrastre; bomba_m3, unidades, tipo y sin tipo", () => {
  assert.deepEqual(prop({ metodo_descarga: "bomba", bomba_la_pone: "rebucret" })[DIA], { [M3]: 12, [ARR]: 1 })
  // bomba_m3 30 de 40 despachados (un solo día)
  assert.equal(S.propuestaServicios({ pedido: { metodo_descarga: "bomba", bomba_m3: 30 }, dias: [{ dia: DIA, m3: 40 }], renglones: R([M3]) })[DIA][M3], 30)
  assert.equal(prop({ metodo_descarga: "bomba", bomba_unidades: 1.5 })[DIA][ARR], 1.5)
  // tipo pluma → la bomba en el renglón pluma
  const pl = S.propuestaServicios({ pedido: { metodo_descarga: "bomba", bomba_tipo: "pluma" }, dias: [{ dia: DIA, m3: 12 }], renglones: R([M3, ARR, PLUMA]) })[DIA]
  assert.deepEqual([pl[ARR], pl[PLUMA]], [0, 1])
  // sin tipo y la NP solo con arrastre → arrastre; con los dos renglones → 0 y elige la persona
  assert.equal(prop({ metodo_descarga: "bomba" })[DIA][ARR], 1)
  const dos = S.propuestaServicios({ pedido: { metodo_descarga: "bomba" }, dias: [{ dia: DIA, m3: 12 }], renglones: R([M3, ARR, PLUMA]) })[DIA]
  assert.deepEqual([dos[ARR], dos[PLUMA], dos[M3]], [0, 0, 12])
})

test("propuesta (D5): cliente o directo → 0; ya remitido resta; dos días → uno por día; tope en lo pendiente; superfluidificante por m³", () => {
  assert.deepEqual(prop({ metodo_descarga: "bomba", bomba_la_pone: "cliente" })[DIA], { [M3]: 0, [ARR]: 0 })
  assert.deepEqual(prop({ metodo_descarga: "directo" })[DIA], { [M3]: 0, [ARR]: 0 })
  assert.deepEqual(prop({ metodo_descarga: "bomba" }, { yaRemitido: { [DIA]: { [M3]: 5, [ARR]: 1 } } })[DIA], { [M3]: 7, [ARR]: 0 })
  const p2 = S.propuestaServicios({ pedido: { metodo_descarga: "bomba", bomba_m3: 10 }, dias: [{ dia: DIA, m3: 40 }, { dia: "2026-12-02", m3: 30 }], renglones: R([M3, ARR]) })
  // con dos días, bomba_m3 no se usa (es solo para un pedido de un día)
  assert.deepEqual(p2, { [DIA]: { [M3]: 40, [ARR]: 1 }, "2026-12-02": { [M3]: 30, [ARR]: 1 } })
  assert.equal(S.propuestaServicios({ pedido: { metodo_descarga: "bomba" }, dias: [{ dia: DIA, m3: 12 }], renglones: [{ codigo: M3, pendiente: 8 }] })[DIA][M3], 8)
  // superfluidificante: m³ del día aunque la bomba la ponga el cliente; un artículo desconocido de la lista: 0
  const sp = S.propuestaServicios({ pedido: { metodo_descarga: "bomba", bomba_la_pone: "cliente" }, dias: [{ dia: DIA, m3: 12.5 }], renglones: R([SUPER, 10099999]) })[DIA]
  assert.deepEqual(sp, { [SUPER]: 12.5, 10099999: 0 })
  // sin las columnas de feat/bombeo-np (bomba_* undefined): la regla simple
  assert.deepEqual(prop({ metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: undefined, bomba_unidades: undefined, bomba_m3: undefined })[DIA], { [M3]: 12, [ARR]: 1 })
})

test("validar: coma o punto; más que lo pendiente, negativo, 1e1 o todo en 0 → error", () => {
  assert.equal(S.leerCantidad("1,5", 2), 1.5)
  assert.equal(S.leerCantidad("1.5", 2), 1.5)
  assert.equal(S.leerCantidad("", 3), 0)
  for (const mal of ["-1", "1e1", "abc", "1,234", "1.2.3"]) assert.equal(S.leerCantidad(mal, 2), null, mal)
  const v = (texto, extra = {}) => S.validarServicios([{ codigo: M3, nombre: "M3 BOMBEADOS", texto, pendiente: 12 }, { codigo: ARR, nombre: "BOMBA DE ARRASTRE", texto: "0", pendiente: 1, ...extra }])
  assert.equal(v("12").ok, true)
  assert.deepEqual(v("13").errores, { [M3]: "No puede ser más de lo que queda en la NP (12)." })
  assert.equal(v("-1").ok, false)
  assert.equal(v("1e1").ok, false)
  assert.deepEqual(v("0"), { ok: false, errores: {}, general: "Poné al menos una cantidad." })
})

test("marca: la misma que arma la base; no queda contenida en una de Z1 ni al revés; la segunda del día lleva ' - 2'", () => {
  assert.equal(MARCA, "Sistema Rebucret - bombeo b0b0b0b0 - 2026-12-01 - NP 0001-00004101")
  assert.equal(S.marcaServicio(PEDIDO, DIA, NP_NUM, 2), "Sistema Rebucret - bombeo b0b0b0b0 - 2026-12-01 - 2 - NP 0001-00004101")
  assert.match(SQL, /v_base := 'Sistema Rebucret - bombeo ' \|\| left\(replace\(v_pedido::text, '-', ''\), 8\) \|\| ' - ' \|\| to_char\(v_dia, 'YYYY-MM-DD'\)/)
  assert.match(SQL, /v_marca := v_base \|\| ' - ' \|\| v_vez \|\| ' - ' \|\| v_np\.numero/)
  const z1 = Z1.marcaZ1(PEDIDO, DIA, 1)
  for (const [a, b] of [[MARCA, z1], [z1, MARCA], [MARCA, S.marcaServicio(PEDIDO, DIA, NP_NUM, 2)], [S.marcaServicio(PEDIDO, DIA, NP_NUM, 2), MARCA]]) assert.ok(!a.includes(b), `${a} contiene ${b}`)
  assert.match(MARCA, /^[\x20-\x7e]+$/)
})

test("observaciones y textos: marca primero, obra, día; Actividad sin montos", () => {
  assert.deepEqual(S.observacionesServicio(MARCA, { obra: "OBRA A", dia: DIA }), { observaciones: `${MARCA} - OBRA A - Bombeo del día 01/12`, observacionesimp: "" })
  assert.equal(S.textoRenglonesServicio([{ codigo: M3, cantidad: 12 }, { codigo: ARR, cantidad: 1 }, { codigo: PLUMA, cantidad: 0 }]), "12 m³ bombeados + 1 bomba de arrastre")
  assert.equal(S.textoRenglonesServicio([{ codigo: ARR, cantidad: 1.5 }]), "1,5 bombas de arrastre")
  assert.equal(S.servicioEnDuda({ estado: "revisar", remito_numero: "0001-00002260", paso: "verificar_remito" }), true)
  assert.equal(S.servicioEnDuda({ estado: "revisar", remito_numero: "0001-00002260", paso: "continuar_remito" }), false)
})

// ===========================================================================
// 2. Robot genérico sin OF (navegador simulado, lista cerrada de Z1)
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
    assert.doesNotMatch(ruta, /ordenfabricacion/i, "el remito del bombeo no hace OF")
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

function zomatik({ pendientes = fxS("remito-pendientes-servicios.html"), comprobantes = fxJ("comprobantes-sin-nada.html"), validar = () => "", filas = FILAS_BASE, marcaGrabada = null } = {}) {
  const estado = { grabado: null, cuerpo: null, sql: "select r.codigo from remitos r where r.sucursal = 18" }
  return {
    estado,
    rutas: [
      ["GET", new RegExp(`^_comprobantes\\.php\\?ftarget=pedidos&ftargetid=${NP_COD}&rnd=\\d+$`), () => resp(comprobantes)],
      ["GET", new RegExp(`^modificar_remitos\\.php\\?pedido=${NP_COD}$`), () => resp(fxZ("remito-alta.html"))],
      ["GET", /^traerdatossecundarios\.php\?fcliente=24661&rnd=\d+$/, () => resp(SECUNDARIOS)],
      ["GET", new RegExp(`^manage_remitos\\.php\\?remitos=0&.*fpedido=${NP_COD}`), () => resp(pendientes)],
      ["GET", /^listado_remitos\.php$/, () => resp(buscadorRm())],
      ["POST", /^listado_remitos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, buscadorRm(`<input type="hidden" id="paginar_archivo" value="remitos"><input type="hidden" id="sql" name="sql" value="${estado.sql}"><input type="hidden" id="query_string" value="">`))],
      ["POST", /^paginar_remitos\.php\?rnd=\d+$/, () => {
        const todas = [...filas, ...(estado.grabado ? [[5550, `RM ${estado.grabado}`]] : [])]
        return resp(listadoRm(todas.map(([c, n]) => filaRm(c, n)).join(""), todas.length))
      }],
      ["GET", /^_validarnumeroremito\.php\?/, ({ ruta }) => resp(validar(new URLSearchParams(ruta.split("?")[1]).get("fnumero")))],
      ["POST", /^grabar_remitos\.php\?codigo=0$/, ({ cuerpo }) => ((estado.grabado = new URLSearchParams(cuerpo).get("numero")), (estado.cuerpo = new URLSearchParams(cuerpo)), resp("", 302, "listado_remitos.php"))],
      ["GET", /^modificar_remitos\.php\?codigo=5550$/, () => resp(`<form action="grabar_remitos.php?codigo=5550" name="frm_remitos"><textarea name="observaciones">${marcaGrabada ?? `${MARCA} - OBRA A`}</textarea></form>`)],
    ],
  }
}
const datos = (extra = {}) => ({
  marca: MARCA, npCodigo: NP_COD, comprobante: "7", deposito: 116, fecha: DIA,
  renglones: [{ articuloCodigo: M3, articuloNombre: "M3 BOMBEADOS", cantidad: 12 }, { articuloCodigo: ARR, articuloNombre: "BOMBA DE ARRASTRE", cantidad: 1 }],
  patente: null, ...S.observacionesServicio(MARCA, { obra: "OBRA A", dia: DIA }), numero: "0001-00002260", lote: null,
  entrega: Z1.entregaRemito({ nombre: "OBRA A", direccion: "RUTA 1 KM 2", localidad: "CANNING" }), buscarAntes: false, nuestros: [], textos: SS.TEXTOS_SERVICIOS, ...extra,
})
const opts = (extra = {}) => ({ hoy: HOY, azar: () => 7, boundary: "XX", ...extra })
const grabados = (nav) => nav.llamadas.filter((l) => l.m === "POST" && /^grabar_remitos/.test(l.ruta))

test("robot: m³ BOMBEADOS 12 y ARRASTRE 1, el hormigón en 0, sin OF; entrega de la obra; número guardado antes de grabar", async () => {
  const z = zomatik()
  const pasos = []
  const nav = navFalso(z.rutas)
  const r = await RA.generarRemitoSinOf(nav, datos(), opts({ alPaso: (p, extra) => pasos.push([p, extra]) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.numero, "RM 0001-00002260")
  assert.deepEqual(pasos.find(([p]) => p === "grabar_remito")[1], { numero: "0001-00002260" })
  const b = z.estado.cuerpo
  assert.deepEqual([b.get("cantidad6100001"), b.get("cantidad6100002"), b.get("cantidad6100003")], ["0", "12", "1"])
  // El cuerpo va en latin1 (como lo manda el navegador a Zomatik): la «í» no se compara acá
  assert.match(b.get("observaciones"), new RegExp(`^${MARCA} - OBRA A - Bombeo del d.a 01/12$`))
  assert.deepEqual([b.get("entrega_direccion"), b.get("entrega_localidad"), b.get("lote"), b.get("fecha")], ["RUTA 1 KM 2", "CANNING", "OBRA A", DIA])
  assert.equal(grabados(nav).length, 1)
})

test("robot: pendiente releído menor → revisar sin grabar (con el texto de servicios); renglón que falta o repetido → revisar", async () => {
  let z = zomatik()
  let nav = navFalso(z.rutas)
  let r = await RA.generarRemitoSinOf(nav, datos({ renglones: [{ articuloCodigo: M3, articuloNombre: "M3 BOMBEADOS", cantidad: 13 }] }), opts())
  assert.deepEqual([r.estado, grabados(nav).length], ["revisar", 0])
  assert.equal(r.mensaje, "En Zomatik queda 12 de M3 BOMBEADOS: alguien lo remitió. Revisalo y volvé a confirmar.")
  z = zomatik()
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoSinOf(nav, datos({ renglones: [{ articuloCodigo: PLUMA, articuloNombre: "BOMBA PLUMA", cantidad: 1 }] }), opts())
  assert.deepEqual([r.estado, grabados(nav).length], ["revisar", 0])
  assert.match(r.mensaje, /ya no queda BOMBA PLUMA/)
  const doble = fxS("remito-pendientes-servicios.html").replace(/(<tr><td class="campoformulario"><input type="hidden" name="peso6100003"[\s\S]*?<\/tr>)/, (m) => m + m.replace(/6100003/g, "6100004"))
  z = zomatik({ pendientes: doble })
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoSinOf(nav, datos(), opts())
  assert.deepEqual([r.estado, grabados(nav).length], ["revisar", 0])
  assert.match(r.mensaje, /más de una vez/)
})

test("robot: corte después de Grabar → busca por número y marca, no graba otro; número usado → el siguiente", async () => {
  let z = zomatik({ filas: [...FILAS_BASE, [5550, "RM 0001-00002260"]] })
  let nav = navFalso(z.rutas)
  let r = await RA.generarRemitoSinOf(nav, datos({ buscarAntes: true }), opts())
  assert.deepEqual([r.estado, r.paso, grabados(nav).length], ["ok", "buscar_remito", 0])
  z = zomatik({ validar: (n) => (n === "0001-00002260" ? "El numero de comprobante: 0001-00002260 ya se encuentra utilizado" : "") })
  r = await RA.generarRemitoSinOf(navFalso(z.rutas), datos(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(z.estado.cuerpo.get("numero"), "0001-00002261")
})

test("robot: remito ajeno nuevo → a mano sin grabar; si estaba en la foto (nuestros), graba; controla stock y no hay → pendiente", async () => {
  let z = zomatik({ comprobantes: fxJ("comprobantes-con-factura.html") })
  let nav = navFalso(z.rutas)
  let r = await RA.generarRemitoSinOf(nav, datos(), opts())
  assert.deepEqual([r.estado, r.aMano, grabados(nav).length], ["revisar", ["RM2 0099-00002758"], 0])
  z = zomatik({ comprobantes: fxJ("comprobantes-con-factura.html") })
  r = await RA.generarRemitoSinOf(navFalso(z.rutas), datos({ nuestros: [{ numero: "RM2 0099-00002758", codigo: null }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  z = zomatik({ pendientes: fxS("remito-pendientes-servicios.html").replace('name="novalidarstock6100003" value="1"', 'name="novalidarstock6100003" value="0"') })
  nav = navFalso(z.rutas)
  r = await RA.generarRemitoSinOf(nav, datos(), opts())
  assert.deepEqual([r.estado, r.sinStock, grabados(nav).length], ["pendiente", true, 0])
  assert.match(r.mensaje, /BOMBA DE ARRASTRE controla stock/)
})

// ===========================================================================
// 3. Servidor (base y robot simulados)
// ===========================================================================

const CAN = "11111111-1111-4111-8111-111111111111"
const FILA = "f1f1f1f1-0000-4000-8000-000000000001"
function baseFalsa(tablas, o = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false; this.devolver = false }
    select() { if (this.op !== "select") this.devolver = true; return this }
    eq(c, v) { this.f.push((r) => r[c] === v); return this }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    not(c, _op, v) { this.f.push((r) => (r[c] ?? null) !== v); return this }
    lte(c, v) { this.f.push((r) => r[c] !== null && r[c] !== undefined && r[c] <= v); return this }
    order() { return this }
    limit() { return this }
    maybeSingle() { this.uno = true; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      if (o.sinTabla && this.t === "zomatik_remito_servicio") return { data: null, error: { code: "42P01", message: 'relation "zomatik_remito_servicio" does not exist' } }
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") { for (const v of [].concat(this.vals)) filas.push({ id: `${this.t}-${filas.length + 1}`, ...v }); return { data: null, error: null } }
      if (this.op === "update") {
        const t = filas.filter(pasa)
        for (const r of t) Object.assign(r, this.vals)
        return { data: this.devolver ? t.map((r) => ({ id: r.id })) : null, error: null }
      }
      const r = filas.filter(pasa).map((x) => ({ ...x }))
      return { data: this.uno ? r[0] || null : r, error: null }
    }
  }
  const llamadas = []
  const rpcs = {
    zomatik_robot_tomar: () => ({ data: true }),
    zomatik_robot_soltar: () => ({ data: null }),
    zomatik_servicio_remito_tomar: ({ p_id, p_desde }) => {
      const s = db.zomatik_remito_servicio.find((x) => x.id === p_id)
      if (!s || !(p_desde.includes(s.estado) || (s.estado === "generando" && Date.now() - Date.parse(s.en_curso_desde) > 180_000))) return { data: [] }
      const prev = { fila_id: s.id, estado_anterior: s.estado, paso_anterior: s.paso }
      Object.assign(s, { estado: "generando", en_curso_desde: new Date().toISOString(), intentos: s.intentos + 1 })
      return { data: [prev] }
    },
    // Como el índice único parcial: nunca dos en curso del mismo pedido
    zomatik_servicio_remito_crear: ({ p }) => {
      if ((db.zomatik_remito_servicio ||= []).some((x) => x.scheduled_dispatch_id === p.scheduled_dispatch_id && ["pendiente", "generando", "revisar", "error"].includes(x.estado)))
        return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint zomatik_remito_servicio_en_curso_key" } }
      const id = `nueva-${db.zomatik_remito_servicio.length + 1}`
      db.zomatik_remito_servicio.push({ id, ...p, estado: "pendiente" })
      return { data: { id, marca: "x" } }
    },
  }
  return { db, llamadas, from: (t) => new Q(t), rpc: async (n, a) => { llamadas.push([n, a]); const r = rpcs[n] ? rpcs[n](a) : { data: null }; return { data: r.data ?? null, error: r.error ?? null } } }
}
const hace = (min) => new Date(Date.now() - min * 60_000).toISOString()
const fila = (extra = {}) => ({
  id: FILA, scheduled_dispatch_id: PEDIDO, np_id: "np-1", np_codigo: NP_COD, np_numero: NP_NUM, plant_id: CAN, dia: DIA, fecha: DIA, comprobante: "7", marca: MARCA,
  renglones: [{ codigo: M3, nombre: "M3 BOMBEADOS", cantidad: 12, pendiente_leido: 12 }, { codigo: ARR, nombre: "BOMBA DE ARRASTRE", cantidad: 1, pendiente_leido: 1 }],
  remitos_vistos: ["RM 0001-00002100"], estado: "pendiente", paso: null, mensaje: null, motivo: null, remito_numero: null, remito_codigo: null, intentos: 0,
  proximo_intento: hace(1), en_curso_desde: null, sin_stock: 0, aviso_at: null, created_at: hace(5), created_by: "Titan", ...extra,
})
const CFG = { plant_id: CAN, activo: true, deposito: 116, remitir_servicios_activo: true, remitir_servicios_desde: null, servicios_articulos: [M3, ARR, PLUMA, SUPER] }
const tablas = (extra = {}) => ({
  zomatik_np_config: [CFG],
  zomatik_np: [{ id: "np-1", numero: NP_NUM, zomatik_codigo: NP_COD, client_id: "cli-1", plant_id: CAN, estado: "ok", remitos_previos: null }],
  zomatik_np_uso: [{ np_id: "np-1", scheduled_dispatch_id: PEDIDO, activo: true, created_at: hace(100) }],
  zomatik_remitos: [{ id: "rz-1", np_id: "np-1", estado: "ok", remito_estado: "ok", remito_numero: "RM 0001-00002200", remito_codigo: 5400, comprobante: "7", paso: "ok" }],
  zomatik_remito_servicio: [fila()],
  scheduled_dispatches: [{ id: PEDIDO, plant_id: CAN, client_id: "cli-1", metodo_descarga: "bomba", bomba_la_pone: "rebucret", construction_sites: { name: "OBRA A", address: "RUTA 1 KM 2", localidad: "CANNING" } }],
  dispatches: [{ id: "d1", scheduled_dispatch_id: PEDIDO, quantity_m3: 8, dispatch_date: `${DIA}T13:00:00Z`, is_test_dispatch: false }, { id: "d2", scheduled_dispatch_id: PEDIDO, quantity_m3: 4, dispatch_date: `${DIA}T15:00:00Z`, is_test_dispatch: false }, { id: "dp", scheduled_dispatch_id: PEDIDO, quantity_m3: 1, dispatch_date: `${DIA}T15:00:00Z`, is_test_dispatch: true }],
  clients: [{ id: "cli-1", name: "CLIENTE A", zomatik_codigo: 24661 }],
  zomatik_clientes: [{ codigo: 24661, razon_social: "CLIENTE A SA" }],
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
        generarRemitoSinOf: async (_nav, d, o) => {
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
const procesar = (sb, dep, extra = {}) => SS.procesarRemitosServicios({ usuario: "sistema", inicio: Date.now(), sb, dep, ...extra })
const OK = { estado: "ok", numero: "RM 0001-00002260", codigo: 5550, paso: "verificar_remito", mensaje: null }

test("procesarRemitosServicios: remite (renglones, entrega de la obra, observaciones), guarda número y código; Actividad sin montos", async () => {
  const sb = baseFalsa(tablas())
  const { dep, llamadas } = depFalsa(OK)
  const r = await procesar(sb, dep)
  assert.deepEqual(r.hechas, [{ id: FILA, estado: "ok", mensaje: "RM 0001-00002260" }])
  const d = llamadas.remito[0]
  assert.deepEqual(d.renglones, [{ articuloCodigo: M3, articuloNombre: "M3 BOMBEADOS", cantidad: 12 }, { articuloCodigo: ARR, articuloNombre: "BOMBA DE ARRASTRE", cantidad: 1 }])
  assert.deepEqual([d.npCodigo, d.comprobante, d.deposito, d.fecha, d.marca, d.buscarAntes, d.patente], [NP_COD, "7", 116, DIA, MARCA, false, null])
  assert.deepEqual(d.entrega, { lote: "OBRA A", direccion: "RUTA 1 KM 2", localidad: "CANNING" })
  assert.equal(d.observaciones, `${MARCA} - OBRA A - Bombeo del día 01/12`)
  // D6: los de Z1 (el remito del hormigón) + la foto de cuando se confirmó
  assert.deepEqual(d.nuestros.map((x) => x.numero), ["RM 0001-00002200", "RM 0001-00002100"])
  const f = sb.db.zomatik_remito_servicio[0]
  assert.deepEqual([f.estado, f.remito_numero, f.remito_codigo, f.paso], ["ok", "RM 0001-00002260", 5550, "ok"])
  const act = sb.db.activity_log.find((a) => /Remito del bombeo en Zomatik/.test(a.details["Qué pasó"]))
  assert.equal(act.details.Bombeo, "12 m³ bombeados + 1 bomba de arrastre")
  assert.doesNotMatch(JSON.stringify(act), /\$|100\.000|500/)
  assert.ok(sb.llamadas.some(([n]) => n === "zomatik_robot_soltar"))
})

test("procesarRemitosServicios: llave apagada, sin depósito o sin la migración → nada; 'tomar' atómica (otra la tomó) → nada", async () => {
  for (const c of [{ remitir_servicios_activo: false }, { activo: false }, { deposito: null }]) {
    const sb = baseFalsa(tablas({ zomatik_np_config: [{ ...CFG, ...c }] }))
    const { dep, llamadas } = depFalsa(OK)
    assert.deepEqual((await procesar(sb, dep)).hechas, [])
    assert.equal(llamadas.remito.length, 0)
  }
  const sb = baseFalsa(tablas(), { sinTabla: true })
  const f = depFalsa(OK)
  assert.deepEqual((await procesar(sb, f.dep)).hechas, [])
  assert.equal(f.llamadas.remito.length, 0)
  // Otro proceso la tomó en el medio
  const sb2 = baseFalsa(tablas())
  const rpc = sb2.rpc
  sb2.rpc = async (n, a) => (n === "zomatik_servicio_remito_tomar" ? { data: [], error: null } : rpc(n, a))
  const f2 = depFalsa(OK)
  assert.deepEqual((await procesar(sb2, f2.dep)).hechas, [])
  assert.equal(f2.llamadas.remito.length, 0)
})

test("procesarRemitosServicios: corte en Grabar → busca antes con el mismo número; a mano → 'a_mano' y un aviso por fila", async () => {
  let sb = baseFalsa(tablas({ zomatik_remito_servicio: [fila({ paso: "grabar_remito", remito_numero: "0001-00002260" })] }))
  let f = depFalsa({ ...OK, paso: "buscar_remito" })
  await procesar(sb, f.dep)
  assert.equal(f.llamadas.numero, 0)
  assert.deepEqual([f.llamadas.remito[0].buscarAntes, f.llamadas.remito[0].numero], [true, "0001-00002260"])
  sb = baseFalsa(tablas())
  f = depFalsa({ estado: "revisar", aMano: ["RM 0001-00002300"], mensaje: "x", paso: "comprobantes_np" })
  await procesar(sb, f.dep)
  let s = sb.db.zomatik_remito_servicio[0]
  assert.deepEqual([s.estado, s.remito_numero], ["a_mano", null])
  assert.equal(s.mensaje, "La NP tiene un remito nuevo que no hizo el sistema (RM 0001-00002300): no se remitió el bombeo para no duplicarlo.")
  assert.equal(f.llamadas.avisos.length, 1)
  assert.ok(s.aviso_at)
  // Una fila que ya avisó no vuelve a mandar mail
  sb = baseFalsa(tablas({ zomatik_remito_servicio: [fila({ aviso_at: hace(60) })] }))
  f = depFalsa({ estado: "revisar", mensaje: "En Zomatik queda 5 de M3 BOMBEADOS: alguien lo remitió. Revisalo y volvé a confirmar.", paso: "continuar_remito" })
  await procesar(sb, f.dep)
  assert.equal(sb.db.zomatik_remito_servicio[0].estado, "revisar")
  assert.equal(f.llamadas.avisos.length, 0)
})

test("procesarRemitosServicios: sin stock → pendiente con contador; error → un mail a Bautista", async () => {
  let sb = baseFalsa(tablas())
  let f = depFalsa({ estado: "pendiente", mensaje: "BOMBA DE ARRASTRE controla stock en Zomatik y no hay en el depósito (0). Se reintenta.", paso: "continuar_remito", sinStock: true, reintentar: true })
  await procesar(sb, f.dep)
  assert.deepEqual([sb.db.zomatik_remito_servicio[0].estado, sb.db.zomatik_remito_servicio[0].sin_stock], ["pendiente", 1])
  sb = baseFalsa(tablas())
  f = depFalsa({ estado: "error", mensaje: "Zomatik cambió el formulario", paso: "formulario_remito" })
  await procesar(sb, f.dep)
  assert.equal(sb.db.zomatik_remito_servicio[0].estado, "error")
  assert.equal(f.llamadas.errores.length, 1)
})

// Lectura (PEND ENT DET simulado: la NP con hormigón, bombeo y bomba)
const NP_REPORTE = { numero: NP_NUM, comprobante: "15", fecha: DIA, fechaEntrega: DIA, sucursal: "REBUCRET", remitos: ["RM 0001-00002200"], renglones: [
  { codigo: "10100021", nombre: "H21 HORMIGON ELABORADO", cantidad: 52, entregado: 12, pendiente: 40 },
  { codigo: String(M3), nombre: "M3 BOMBEADOS", cantidad: 12, entregado: 0, pendiente: 12 },
  { codigo: String(ARR), nombre: "BOMBA DE ARRASTRE", cantidad: 1, entregado: 0, pendiente: 1 },
] }
const depLectura = (nps = [NP_REPORTE]) => ({ navegadorLectura: async () => ({}), leer: async () => nps, ahora: Date.now, esperar: async () => {} })

test("leerServiciosPedido: renglones de servicio con lo que queda, propuesta del día (12 y 1), foto de los remitos; no escribe", async () => {
  const sb = baseFalsa(tablas({ zomatik_remito_servicio: [] }))
  const r = await SS.leerServiciosPedido({ pedidoId: PEDIDO, usuario: "Titan", sb, dep: depLectura() })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(r.dias, [{ dia: DIA, m3: 12 }])
  assert.deepEqual(r.nps[0].renglones, [{ codigo: M3, nombre: "M3 BOMBEADOS", pendiente: 12 }, { codigo: ARR, nombre: "BOMBA DE ARRASTRE", pendiente: 1 }])
  assert.deepEqual(r.nps[0].propuesta, { [DIA]: { [M3]: 12, [ARR]: 1 } })
  assert.deepEqual(r.nps[0].remitos_vistos, ["RM 0001-00002200"])
  assert.equal(sb.db.zomatik_remito_servicio.length, 0)
  assert.equal(sb.db.activity_log.length, 0)
  // Llave apagada o sin la migración
  assert.equal((await SS.leerServiciosPedido({ pedidoId: PEDIDO, usuario: "Titan", sb: baseFalsa(tablas({ zomatik_np_config: [{ ...CFG, remitir_servicios_activo: false }] })), dep: depLectura() })).motivo, "apagada")
  assert.equal((await SS.leerServiciosPedido({ pedidoId: PEDIDO, usuario: "Titan", sb: baseFalsa(tablas(), { sinTabla: true }), dep: depLectura() })).motivo, "falta_migracion")
  // Turno ocupado
  const ocup = baseFalsa(tablas())
  const rpc = ocup.rpc
  ocup.rpc = async (n, a) => (n === "zomatik_robot_tomar" ? { data: false, error: null } : rpc(n, a))
  let t = 0
  assert.equal((await SS.leerServiciosPedido({ pedidoId: PEDIDO, usuario: "Titan", sb: ocup, dep: { ...depLectura(), ahora: () => (t += 4000) } })).motivo, "ocupado")
})

test("«a mano» del robot sin número: bloquea ese día y NP (propuesta en 0, crear rechaza); con número no bloquea", async () => {
  const aMano = fila({ estado: "a_mano", remito_numero: null, paso: "remito_a_mano", mensaje: "La NP tiene un remito nuevo…" })
  let sb = baseFalsa(tablas({ zomatik_remito_servicio: [aMano] }))
  const r = await SS.leerServiciosPedido({ pedidoId: PEDIDO, usuario: "Titan", sb, dep: depLectura() })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(r.nps[0].bloqueados, [DIA])
  assert.deepEqual(r.nps[0].propuesta[DIA], { [M3]: 0, [ARR]: 0 })
  assert.equal(r.filas[0].bloquea, true)
  const c = await SS.crearRemitoServicio({ entrada: entrada(), usuario: "Titan", sb, dep: depLectura() })
  assert.deepEqual([c.ok, c.status, c.motivo], [false, 422, "bloqueado"])
  assert.match(c.error, /Lo resuelve un gerencial/)
  assert.equal(sb.llamadas.some(([n]) => n === "zomatik_servicio_remito_crear"), false)
  // Un gerencial dijo cuál es el remito (a mano con número): ya no bloquea y cuenta como remitido
  sb = baseFalsa(tablas({ zomatik_remito_servicio: [{ ...aMano, remito_numero: "RM 0001-00002300" }] }))
  const r2 = await SS.leerServiciosPedido({ pedidoId: PEDIDO, usuario: "Titan", sb, dep: depLectura() })
  assert.deepEqual([r2.nps[0].bloqueados, r2.filas[0].bloquea], [[], false])
  assert.deepEqual(r2.nps[0].propuesta[DIA], { [M3]: 0, [ARR]: 0 })
})

const entrada = (extra = {}) => SS.entradaCrearServicio({ pedido_id: PEDIDO, np_codigo: NP_COD, dia: DIA, fecha: DIA, renglones: [{ codigo: M3, cantidad: "12" }, { codigo: ARR, cantidad: "1" }], remitos_vistos: ["RM 0001-00002200"], ...extra })

test("crearRemitoServicio: con el pendiente y la foto RELEÍDOS; dos confirmaciones del mismo pedido → la segunda rechazada", async () => {
  const sb = baseFalsa(tablas({ zomatik_remito_servicio: [] }))
  let r = await SS.crearRemitoServicio({ entrada: entrada(), usuario: "Titan", sb, dep: depLectura() })
  assert.equal(r.ok, true, r.error)
  const [, a] = sb.llamadas.find(([n]) => n === "zomatik_servicio_remito_crear")
  assert.deepEqual(a.p.renglones, [{ codigo: M3, nombre: "M3 BOMBEADOS", cantidad: 12, pendiente: 12 }, { codigo: ARR, nombre: "BOMBA DE ARRASTRE", cantidad: 1, pendiente: 1 }])
  assert.deepEqual([a.p.usuario, a.p.remitos_vistos, a.p.detalle], ["Titan", ["RM 0001-00002200"], "12 m³ bombeados + 1 bomba de arrastre"])
  r = await SS.crearRemitoServicio({ entrada: entrada(), usuario: "Titan", sb, dep: depLectura() })
  assert.deepEqual([r.ok, r.status], [false, 409])
})

test("crearRemitoServicio: más de lo que queda, NP con un remito que la pantalla no vio, el usuario de la pantalla no cuenta", async () => {
  let r = await SS.crearRemitoServicio({ entrada: entrada({ renglones: [{ codigo: M3, cantidad: "13" }] }), usuario: "Titan", sb: baseFalsa(tablas({ zomatik_remito_servicio: [] })), dep: depLectura() })
  assert.deepEqual([r.ok, r.status, r.error], [false, 422, "No puede ser más de lo que queda en la NP (12)."])
  const nuevo = { ...NP_REPORTE, remitos: ["RM 0001-00002200", "RM 0001-00002300"] }
  r = await SS.crearRemitoServicio({ entrada: entrada(), usuario: "Titan", sb: baseFalsa(tablas({ zomatik_remito_servicio: [] })), dep: depLectura([nuevo]) })
  assert.deepEqual([r.ok, r.status, r.motivo], [false, 409, "np_cambio"])
  assert.equal("usuario" in entrada({ usuario: "Otro" }), false)
  for (const mal of [{ pedido_id: "x" }, { dia: "01/12/2026" }, { renglones: [] }, { renglones: [{ codigo: M3, cantidad: "1" }, { codigo: M3, cantidad: "2" }] }]) assert.equal(entrada(mal), null, JSON.stringify(mal))
})

test("reintentar: revisar antes de grabar → pendiente; en duda o ok → no", async () => {
  let sb = baseFalsa(tablas({ zomatik_remito_servicio: [fila({ estado: "revisar", paso: "continuar_remito", proximo_intento: null })] }))
  assert.equal((await SS.reintentarServicio({ filaId: FILA, usuario: "Titan", sb })).ok, true)
  assert.equal(sb.db.zomatik_remito_servicio[0].estado, "pendiente")
  for (const x of [{ estado: "revisar", paso: "verificar_remito", remito_numero: "0001-00002260" }, { estado: "ok" }, { estado: "no_va" }]) {
    sb = baseFalsa(tablas({ zomatik_remito_servicio: [fila(x)] }))
    assert.equal((await SS.reintentarServicio({ filaId: FILA, usuario: "Titan", sb })).ok, false, JSON.stringify(x))
  }
})

// ===========================================================================
// 4. Z1 y «Traer NP» ven los remitos de servicio (D7)
// ===========================================================================

test("Z1 remitosNuestros: un remito del bombeo 'ok' de la NP es nuestro (no frena el hormigón del día siguiente); sin la tabla, como hoy", async () => {
  const servicio = fila({ id: "srv-ok", estado: "ok", remito_numero: "RM 0001-00002260", remito_codigo: 5550, paso: "ok" })
  const enDuda = fila({ id: "srv-duda", estado: "revisar", remito_numero: "0001-00002270", paso: "verificar_remito" })
  const noVa = fila({ id: "srv-no", estado: "no_va", remito_numero: "0001-00002280", paso: "verificar_remito" })
  const sb = baseFalsa(tablas({ zomatik_remito_servicio: [servicio, enDuda, noVa] }))
  const n = await Z1S.remitosNuestros(sb, "np-1", "otra-fila")
  assert.deepEqual(n.map((x) => x.numero), ["RM 0001-00002200", "RM 0001-00002260", "0001-00002270"])
  // El robot del bombeo no cuenta su propia fila
  assert.deepEqual((await Z1S.remitosNuestros(sb, "np-1", null, { excluirServicio: "srv-ok" })).map((x) => x.numero), ["RM 0001-00002200", "0001-00002270"])
  // Con el remito ok como nuestro, la NP con ese remito no queda «a mano»
  assert.deepEqual(Z1.remitosAjenos([{ codigo: 5550, numero: "RM 0001-00002260" }], n), [])
  // Sin la tabla: lo de siempre
  assert.deepEqual((await Z1S.remitosNuestros(baseFalsa(tablas(), { sinTabla: true }), "np-1", "otra-fila")).map((x) => x.numero), ["RM 0001-00002200"])
})

test("Traer NP: remitosDelGrupo suma los remitos de servicio de la NP (por código)", () => {
  const s = readFileSync(new URL("../zomatik/np-traer-servidor.ts", import.meta.url), "utf8")
  assert.match(s, /remitosDelGrupo\(sb, grupo\.map\(\(x\) => x\.id\), filaZ\.codigo\)/)
  assert.match(s, /serviciosConocidos\(sb, npCodigo\)/)
})

// ===========================================================================
// 5. Migración, ruta y seguridad (sin base)
// ===========================================================================

const sinComentarios = (sql) => sql.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n")

test("migración: tabla con RLS y sin permisos para anon/authenticated; funciones solo del servidor; sin rebucret_*", () => {
  const sql = sinComentarios(SQL)
  assert.match(sql, /ALTER TABLE public\.zomatik_remito_servicio ENABLE ROW LEVEL SECURITY;/)
  assert.match(sql, /REVOKE ALL ON TABLE public\.zomatik_remito_servicio FROM PUBLIC, anon, authenticated;/)
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS zomatik_remito_servicio_en_curso_key ON public\.zomatik_remito_servicio \(scheduled_dispatch_id\)\s+WHERE estado IN \('pendiente', 'generando', 'revisar', 'error'\)/)
  assert.match(sql, /remitir_servicios_activo boolean NOT NULL DEFAULT false/)
  assert.match(sql, /servicios_articulos integer\[\] NOT NULL DEFAULT '\{10099003,10099004,10099001,10099015\}'/)
  assert.doesNotMatch(sql, /\b_?rebucret_/i)
  assert.doesNotMatch(sql, /GRANT [^;]*\b(anon|authenticated)\b/i)
  assert.doesNotMatch(sql, /ordenfabricacion|stock_movements|_mover_stock/i)
  const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(/g)].map((m) => m[1])
  assert.deepEqual(fns, ["zomatik_servicio_remito_crear", "zomatik_servicio_remito_tomar", "zomatik_servicio_no_va", "zomatik_servicio_a_mano", "zomatik_servicio_anular"])
  for (const f of fns) {
    assert.match(sql, new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${f}\\([^)]*\\) FROM PUBLIC, anon, authenticated;\\nGRANT EXECUTE ON FUNCTION public\\.${f}\\([^)]*\\) TO service_role;`), f)
  }
  const fn = (n) => sql.slice(sql.indexOf(`FUNCTION public.${n}(`), sql.indexOf("$$;", sql.indexOf(`FUNCTION public.${n}(`)))
  for (const n of ["zomatik_servicio_a_mano", "zomatik_servicio_anular"]) {
    assert.match(fn(n), /v_gerencial boolean := coalesce\(nullif\(p->>'gerencial', ''\)::boolean, false\)/)
    assert.match(fn(n), /IF NOT v_gerencial THEN/)
  }
  assert.match(fn("zomatik_servicio_anular"), /IF NOT v_sin_rm THEN/)
  // «a mano» del robot sin número: crear lo rechaza; a mano y anular lo aceptan; a mano ya no acepta 'pendiente'
  assert.match(fn("zomatik_servicio_remito_crear"), /s\.dia = v_dia AND s\.np_codigo = v_codigo\s+AND s\.estado = 'a_mano' AND s\.remito_numero IS NULL\) THEN\s+RAISE EXCEPTION/)
  for (const n of ["zomatik_servicio_a_mano", "zomatik_servicio_anular"]) assert.match(fn(n), /IF NOT \(v_s\.estado IN \('(error|revisar)', '(error|revisar)'\) OR \(v_s\.estado = 'a_mano' AND v_s\.remito_numero IS NULL\)\) THEN/, n)
  assert.doesNotMatch(fn("zomatik_servicio_a_mano"), /'pendiente'/)
  // no_va: NP 'ok' y un día con despachos
  assert.match(fn("zomatik_servicio_no_va"), /n\.estado = 'ok'/)
  assert.match(fn("zomatik_servicio_no_va"), /v_dia IS NULL THEN/)
  assert.match(fn("zomatik_servicio_no_va"), /Ese día no hubo despachos de este pedido/)
  assert.match(fn("zomatik_servicio_remito_crear"), /r\.cantidad > r\.pendiente \+ 0\.001/)
  assert.match(fn("zomatik_servicio_remito_crear"), /pg_advisory_xact_lock/)
  assert.match(SQL, /^BEGIN;$/m)
  assert.match(SQL, /^COMMIT;$/m)
})

test("ruta: permiso de despacho o programación (cargar); a mano y anular solo gerencial; el navegador no llama a las funciones", () => {
  const s = readFileSync(new URL("../../app/api/zomatik/servicios/route.ts", import.meta.url), "utf8")
  assert.match(s, /puedeCon\(u, "despacho", "cargar"\) \|\| puedeCon\(u, "programacion", "cargar"\)/)
  assert.match(s, /const gerencial = tipoDe\(u\) === "gerencial"/)
  assert.match(s, /accion === "a_mano"\) \{\s+if \(!gerencial\)/)
  assert.match(s, /accion === "anular"\) \{\s+if \(!gerencial\)/)
  assert.match(s, /exigirSesion\(\)/)
  // GET frena en el modo prueba local; el tiempo del robot cuenta desde que entra el pedido (antes de leer Zomatik)
  assert.match(s, /export async function GET[\s\S]*?if \(r\.sesion\.local\) return respuestaModoLocal\(\)/)
  const post = s.slice(s.indexOf("export async function POST"))
  assert.ok(post.indexOf("const inicio = Date.now()") < post.indexOf("crearRemitoServicio("))
  assert.equal((s.match(/const inicio = Date\.now\(\)/g) || []).length, 1)
  for (const f of ["../../components/despacho/remitir-bombeo.tsx", "../../components/despacho/columna-pedidos.tsx", "../zomatik/z1-cliente.ts"]) {
    const c = readFileSync(new URL(f, import.meta.url), "utf8")
    assert.doesNotMatch(c, /rpc\(\s*["']zomatik_servicio_/, f)
    assert.doesNotMatch(c, /from\(\s*["']zomatik_remito_servicio/, f)
  }
})
