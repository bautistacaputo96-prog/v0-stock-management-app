// Pruebas del bombeo en la NP (docs/specs/2026-12-02-bombeo-en-np.md, sección 10): la lógica pura (lib/bombeo.ts), los
// renglones de m3 BOMBEADOS y BOMBA DE ARRASTRE en la NP nueva y en la de proyecto, el ajuste / la edición con bombeo y
// que el bombeo no se cuente como hormigón. Navegador SIMULADO con los fixtures de lib/__fixtures__/zomatik-np y
// zomatik-ajuste: los renglones del bombeo se arman copiando el renglón REAL del 28/10 con otro id, código y nombre
// (como la fibra; a confirmar con una captura real del detalle con los dos renglones, sección 11.3). Sin red ni base.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as B from "../bombeo.ts"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as P from "../zomatik/parseo.ts"
import * as W from "../zomatik/web.ts"

const fx = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
const fxA = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const HOY = "2026-10-23"
const PEDIDO = "1a2b3c4d-0000-4000-8000-000000000001"
const MARCA = N.marcaNp(PEDIDO, 1)
const resp = (html, status = 200, location = null) => ({ status, location, html })
const lst = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
const campo = (cuerpo, n) => cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]

/** Copia el primer renglón del detalle como renglón de otro artículo (otro id, código, nombre, costo y cantidad). */
function renglonDe(html, { de, id, codigo, nombre, cant = "0.000", costo = "0.000" }) {
  const tr = html.match(/<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>/)[0]
  return tr
    .replaceAll(de, id)
    .replace(/\d{8}(\s*<\/td>)/, `${codigo}$1`)
    .replace(/(<td class="itemformulario">\s*)[^&<]+(&nbsp;)/, `$1${nombre}$2`)
    .replace(/(name="hcosto\d+"[^>]*value=")[^"]*"/, `$1${costo}"`)
    .replace(/(name="costo\d+"[^>]*value=")[^"]*"/, `$1${costo}"`)
    .replace(/(name="cantidad\d+"[^>]*value=")[^"]*"/, `$1${cant}"`)
}
/** El detalle con renglones agregados después del primero (en ese orden). */
const conRenglones = (html, rs) => html.replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + rs.map((o) => renglonDe(html, o)).join(""))

function navFalso(rutas, permitida) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) { nav.llamadas.push({ m: "SUC", ruta: id }); nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta, null) },
    async post(ruta, cuerpo, tipo) { return responder("POST", ruta, cuerpo ? latin1(cuerpo) : "", tipo) },
  }
  async function responder(m, ruta, cuerpo, tipo) {
    nav.llamadas.push({ m, ruta, suc: nav.suc, cuerpo, tipo })
    assert.ok(permitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, cuerpo, suc: nav.suc, nav })
  }
  return nav
}
const navNp = (rutas) => navFalso(rutas, (ruta, m) => W.rutaEscrituraNp(ruta, m) || W.rutaPermitida(ruta, m))
const opts = (extra = {}) => ({ hoy: HOY, azar: () => 7, boundary: "XX", ...extra })
const grabados = (nav) => nav.llamadas.filter((l) => l.m === "POST" && /^grabar_pedidos/.test(l.ruta))

// ===========================================================================
// 1. Lógica pura (lib/bombeo.ts)
// ===========================================================================

const ped = (o = {}) => ({ metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: 40, quantity_m3: 40, ...o })

test("bombeoDelPedido: solo bomba + Rebucret + arrastre; los m³ bombeados nunca más que los del pedido; sin bombas cargadas, 1", () => {
  assert.deepEqual(B.bombeoDelPedido(ped()), { m3: 40, unidades: 1, pluma: 0 })
  assert.equal(B.bombeoDelPedido(ped({ bomba_la_pone: "cliente" })), null)
  assert.deepEqual(B.bombeoDelPedido(ped({ bomba_tipo: "pluma" })), { m3: 40, unidades: 0, pluma: 1 })
  assert.equal(B.bombeoDelPedido(ped({ metodo_descarga: "directo" })), null)
  assert.equal(B.bombeoDelPedido(ped({ bomba_tipo: null })), null) // pedido de antes, sin tipo
  assert.deepEqual(B.bombeoDelPedido(ped({ bomba_m3: 45 })), { m3: 40, unidades: 1, pluma: 0 }) // bombeados > pedido → los del pedido
  assert.deepEqual(B.bombeoDelPedido(ped({ bomba_m3: null })), { m3: 40, unidades: 1, pluma: 0 })
  assert.deepEqual(B.bombeoDelPedido(ped({ bomba_unidades: null })), { m3: 40, unidades: 1, pluma: 0 })
  assert.deepEqual(B.bombeoDelPedido(ped({ bomba_unidades: "1.5", bomba_m3: "30" })), { m3: 30, unidades: 1.5, pluma: 0 })
  // 0 bombas: sin el renglón de la bomba (los m³ bombeados sí)
  assert.deepEqual(B.bombeoParaNp({ pedido: B.bombeoDelPedido(ped({ bomba_unidades: 0 })), m3Np: 40 }), { m3: 40, unidades: 0, pluma: 0 })
})

test("validaciones del pedido: las bombas de 0 a 3 escritas enteras; los m³ bombeados mayores a 0 y no más que el pedido", () => {
  for (const ok of ["1,5", "1.5", "3", "0", "1", " 2 "]) assert.equal(B.errorBombaUnidades(ok), null, ok)
  for (const mal of ["3,5", "-1", "1e1", "", "abc", "1,555", "4"]) assert.equal(B.errorBombaUnidades(mal), B.MSJ_BOMBA_UNIDADES, mal)
  assert.match(B.MSJ_BOMBA_UNIDADES, /van de 0 a 3 por pedido \(1 = un día; 1,5 = arma y desarma en el día\)/)
  assert.equal(B.BOMBA_MAX_UNIDADES, 3)
  assert.equal(B.errorBombaM3("40", 40), null)
  assert.equal(B.errorBombaM3("30,5", 40), null)
  assert.match(B.errorBombaM3("0", 40), /mayor a 0/)
  assert.match(B.errorBombaM3("", 40), /mayor a 0/)
  assert.equal(B.errorBombaM3("45", 40), "Los m³ bombeados no pueden ser más que los m³ del pedido (40).")
  assert.equal(B.MSJ_FALTA_TIPO_BOMBA, "Falta el tipo de bomba. Elegí si es de arrastre o pluma.")
})

test("los m³ bombeados siguen a los del pedido si eran iguales; si eran menos, quedan", () => {
  assert.equal(B.m3BombeadosAlCambiar("40", "40", "32"), "32")
  assert.equal(B.m3BombeadosAlCambiar("30", "40", "32"), "30")
  assert.equal(B.m3BombeadosAlCambiar("30", "40", "20"), "30") // queda por encima: lo frena la validación
  assert.equal(B.m3BombeadosAlCambiar("", "40", "32"), "32")
})

test("textos: Actividad del pedido, lo que va a la NP y textoBomba con el tipo", () => {
  assert.equal(B.textoBombeo(ped()), "arrastre · 1 bomba · 40 m³")
  assert.equal(B.textoBombeo(ped({ bomba_unidades: 1.5, bomba_m3: 30 })), "arrastre · 1,5 bombas · 30 m³")
  assert.equal(B.textoBombeo(ped({ bomba_tipo: "pluma", bomba_unidades: null })), "pluma · 40 m³")
  assert.equal(B.textoBombeo(ped({ bomba_la_pone: "cliente" })), "")
  assert.equal(B.textoBombeoNp({ m3: 40, unidades: 1 }), "40 m³ bombeados + 1 bomba de arrastre")
  assert.equal(B.textoBombeoNp({ m3: 40, unidades: 0 }), "40 m³ bombeados")
})

test("bombeoParaNp: una NP lleva lo del pedido; dos NP (proyecto con tope 30 + nueva 10, bombeados 35) → 30 y 5; la bomba solo en la primera", () => {
  const p = B.bombeoDelPedido(ped({ quantity_m3: 40, bomba_m3: 35 }))
  assert.deepEqual(B.bombeoParaNp({ pedido: B.bombeoDelPedido(ped()), m3Np: 40 }), { m3: 40, unidades: 1, pluma: 0 })
  const primera = B.bombeoParaNp({ pedido: p, m3Np: 30 })
  assert.deepEqual(primera, { m3: 30, unidades: 1, pluma: 0 })
  assert.deepEqual(B.bombeoParaNp({ pedido: p, m3Np: 10, otras: [primera] }), { m3: 5, unidades: 0, pluma: 0 })
  assert.deepEqual(B.bombeoParaNp({ pedido: null, m3Np: 10 }), { m3: 0, unidades: 0, pluma: 0 })
})

test("objetivoBombeo: antes de despachar, al finalizar (32 de 40), pedido a directo y nunca menos de lo remitido", () => {
  const p40 = B.bombeoDelPedido(ped())
  assert.deepEqual(B.objetivoBombeo({ pedido: p40, m3Objetivo: 40 }), { m3: 40, unidades: 1, pluma: 0 })
  assert.deepEqual(B.objetivoBombeo({ pedido: p40, m3Objetivo: 32 }), { m3: 32, unidades: 1, pluma: 0 }) // finaliza con 32 de 40
  assert.deepEqual(B.objetivoBombeo({ pedido: B.bombeoDelPedido(ped({ bomba_m3: 30 })), m3Objetivo: 32 }), { m3: 30, unidades: 1, pluma: 0 })
  assert.deepEqual(B.objetivoBombeo({ pedido: null, m3Objetivo: 32, remitido: { m3: 16, unidades: 1 } }), { m3: 16, unidades: 1, pluma: 0 }) // pasó a directo
  assert.deepEqual(B.objetivoBombeo({ pedido: null, m3Objetivo: 32 }), { m3: 0, unidades: 0, pluma: 0 })
  assert.deepEqual(B.objetivoBombeo({ pedido: B.bombeoDelPedido(ped({ bomba_m3: 8 })), m3Objetivo: 32, remitido: { m3: 16, unidades: 1 } }), { m3: 16, unidades: 1, pluma: 0 })
})

test("el aviso de la NP sin bombeo: con la llave, un pedido con bombeo y sus NP en Zomatik sin ningún renglón de bombeo", () => {
  const e = (nps, bombeo = true) => ({ bombeo, nps })
  assert.equal(B.npSinBombeo(e([{ estado: "ok", bombeo_m3: null, bomba_unidades: null }]), ped()), true)
  assert.equal(B.npSinBombeo(e([{ estado: "ok", bombeo_m3: 40, bomba_unidades: 1 }]), ped()), false)
  assert.equal(B.npSinBombeo(e([{ estado: "ok" }], false), ped()), false) // llave apagada
  assert.equal(B.npSinBombeo(e([{ estado: "ok" }]), ped({ bomba_la_pone: "cliente" })), false)
  assert.equal(B.npSinBombeo(e([{ estado: "pendiente" }]), ped()), false) // todavía no salió
  // el pedido repartido en dos NP: la segunda sin bombeo no avisa (lo controla el remito)
  assert.equal(B.npSinBombeo(e([{ estado: "ok", bombeo_m3: 30, bomba_unidades: 1 }, { estado: "ok" }]), ped()), false)
  assert.equal(B.MSJ_NP_SIN_BOMBEO, "La NP de este pedido no tiene el bombeo: agregalo a mano en Zomatik o avisale a quien hace las NP.")
})

test("m3 BOMBEADOS y BOMBA DE ARRASTRE no son hormigón (no se suman a los m³)", () => {
  assert.equal(P.esHormigon("m3 BOMBEADOS"), false)
  assert.equal(P.esHormigon("BOMBA DE ARRASTRE"), false)
  assert.equal(P.esHormigon("H21-620-10 C (CAN)"), true)
})

test("sin la migración: el error de guardar por las columnas del bombeo se reconoce y se vuelve a guardar sin ellas", () => {
  assert.equal(B.faltanColumnasBombeo({ code: "42703", message: 'column "bomba_tipo" of relation "scheduled_dispatches" does not exist' }), true)
  assert.equal(B.faltanColumnasBombeo({ code: "PGRST204", message: "Could not find the 'bomba_m3' column of 'scheduled_dispatches' in the schema cache" }), true)
  assert.equal(B.faltanColumnasBombeo({ code: "42703", message: 'column "remito_tipo" does not exist' }), false) // otra columna: no es esto
  assert.equal(B.faltanColumnasBombeo({ code: "23505", message: "bomba_tipo" }), false)
  assert.equal(B.faltanColumnasBombeo(null), false)
  assert.deepEqual(B.sinColumnasBombeo({ quantity_m3: 8, bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: null, bomba_hora: "x" }), { quantity_m3: 8, bomba_hora: "x" })
})

const form = (o = {}) => ({ metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "arrastre", bomba_unidades: "1", bomba_m3: "40", ...o })

test("bombeoParaGuardar: sin las columnas en la base no pide el tipo ni manda nada (el pedido se guarda como siempre)", () => {
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "" }), 40, null, false), { datos: {}, valores: { bomba_tipo: null, bomba_unidades: null, bomba_m3: null }, aviso: null })
  // Al editar un pedido sin las columnas (no trae bomba_tipo): igual
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "" }), 40, { quantity_m3: 40 }, false).datos, {})
})

test("bombeoParaGuardar: con las columnas, el tipo es obligatorio; los m³ bombeados iguales a los del pedido se guardan null (todos)", () => {
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "" }), 40, null, true), { error: B.MSJ_FALTA_TIPO_BOMBA })
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_unidades: "4" }), 40, null, true), { error: B.MSJ_BOMBA_UNIDADES })
  const alta = B.bombeoParaGuardar(form(), 40, null, true)
  assert.deepEqual(alta.datos, { bomba_tipo: "arrastre", bomba_unidades: 1 }) // bomba_m3 null = todos: no se manda en el alta
  assert.deepEqual(alta.valores, { bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: null })
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_m3: "30" }), 40, null, true).datos, { bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: 30 })
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "pluma" }), 40, null, true).datos, { bomba_tipo: "pluma", bomba_unidades: 1 })
  // "La trae el cliente" o directo: las tres en null (al editar se mandan solo si cambiaron)
  const antes = { bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: null, quantity_m3: 40 }
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_la_pone: "cliente" }), 40, antes, true).datos, { bomba_tipo: null, bomba_unidades: null })
  assert.deepEqual(B.bombeoParaGuardar(form({ metodo_descarga: "directo" }), 40, null, true).datos, {})
  // Edición sin cambios: nada; las bombas 1 → 1,5: solo esa columna
  assert.deepEqual(B.bombeoParaGuardar(form(), 40, antes, true).datos, {})
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_unidades: "1,5" }), 40, antes, true).datos, { bomba_unidades: 1.5 })
  // Un pedido de antes (bomba + Rebucret sin tipo) pide el tipo al guardar
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "" }), 40, { bomba_tipo: null, quantity_m3: 40 }, true), { error: B.MSJ_FALTA_TIPO_BOMBA })
})

test("m³ bombeados de más: escritos ahora no guarda; guardados así de antes (le bajaron los m³ al pedido) quedan todos con un aviso", () => {
  assert.deepEqual(B.revisarBombaM3("45", 40, null), { error: "Los m³ bombeados no pueden ser más que los m³ del pedido (40)." })
  assert.deepEqual(B.revisarBombaM3("45", 40, 30), { error: "Los m³ bombeados no pueden ser más que los m³ del pedido (40)." })
  const viejo = B.revisarBombaM3("45", 40, 45)
  assert.equal(viejo.valor, null)
  assert.match(viejo.aviso, /Los m³ bombeados guardados \(45\) eran más que los m³ del pedido \(40\): quedan todos/)
  assert.deepEqual(B.revisarBombaM3("40", 40), { valor: null, aviso: null })
  assert.deepEqual(B.revisarBombaM3("30,5", 40), { valor: 30.5, aviso: null })
  assert.match(B.revisarBombaM3("0", 40).error, /mayor a 0/)
  const r = B.bombeoParaGuardar(form({ bomba_m3: "45" }), 40, { bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: 45, quantity_m3: 40 }, true)
  assert.deepEqual(r.datos, { bomba_m3: null })
  assert.ok(r.aviso)
  // null = todos: Despacho o el plantista cambian los m³ del pedido y el bombeo los sigue
  assert.deepEqual(B.bombeoDelPedido(ped({ bomba_m3: null, quantity_m3: 32 })), { m3: 32, unidades: 1, pluma: 0 })
  assert.equal(B.textoBombeo(ped({ bomba_m3: null })), "arrastre · 1 bomba · 40 m³")
})

test("el aviso de la NP sin bombeo no se muestra por una NP traída de Zomatik", () => {
  assert.equal(B.npSinBombeo({ bombeo: true, nps: [{ estado: "ok", traida: true }] }, ped()), false)
  assert.equal(B.npSinBombeo({ bombeo: true, nps: [{ estado: "ok", traida: true }, { estado: "ok" }] }, ped()), true)
})

// ===========================================================================
// 2. NP nueva con bombeo
// ===========================================================================

const M3B = { clave: "bombeo_m3", codigo: 10099003, codigoSistema: 1000099003, nombre: "m3 BOMBEADOS", cantidad: 8, precios: { 10247: 9000 } }
const BOMBA = { clave: "bomba_arrastre", codigo: 10099004, codigoSistema: 1000099004, nombre: "BOMBA DE ARRASTRE", cantidad: 1, precios: { 10247: 450000 } }
const FIBRA = { codigo: 10099016, codigoSistema: 1000099016, nombre: "MACRO FIBRA", kgM3: 2, kg: 16, precios: { 10247: 25000 } }
const RENGLON = {
  1000099016: { id: "5349999", codigo: 10099016, nombre: "MACRO FIBRA" },
  1000099003: { id: "5350001", codigo: 10099003, nombre: "m3 BOMBEADOS" },
  1000099004: { id: "5350002", codigo: 10099004, nombre: "BOMBA DE ARRASTRE" },
}

function zomatikNueva() {
  const estado = { grabadaEn: null, agregados: [], extra: null }
  const detalle = () => conRenglones(fx("detalle-articulo.html"), [...estado.agregados, ...(estado.extra ? [estado.extra] : [])].map((r) => ({ de: "5349423", ...r })))
  const rutas = [
    ["GET", /^modificar_pedidos\.php$/, () => resp(fx("alta.html"))],
    ["GET", /^traerdatossecundarios\.php\?fcliente=15893/, () => resp(fx("secundarios.txt"))],
    ["GET", /^listado_listas\.php$/, () => resp(fx("listas.html"))],
    // Agregar un artículo: Zomatik devuelve el borrador con los renglones que ya tenía más el nuevo (con lo que trae por defecto)
    ["GET", /^manage_pedidos\.php\?.*farticulo=(1000099016|1000099003|1000099004)/, ({ ruta }) => {
      estado.agregados.push(RENGLON[ruta.match(/farticulo=(\d+)/)[1]])
      estado.rutasAgregar = [...(estado.rutasAgregar || []), ruta]
      return resp(detalle())
    }],
    ["GET", /^manage_pedidos\.php\?.*farticulo=1000015959/, () => resp(fx("detalle-articulo.html"))],
    ["GET", /^manage_pedidos\.php\?/, () => resp(fx("detalle-vacio.html"))],
    ["GET", /^_getnumerofactura\.php\?fcomprobante=15/, () => resp("0001-00001176")],
    ["POST", /^grabar_pedidos\.php\?codigo=0$/, ({ suc }) => ((estado.grabadaEn = suc), resp("", 302, "listado_pedidos.php"))],
    ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
    ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => {
      if (/bus_numero=0001-00001176/.test(cuerpo)) return lst(suc, fx(estado.grabadaEn === "18" ? "listado-1176.html" : "listado-vacio.html"))
      if (new URLSearchParams(cuerpo).get("bus_fechad") && suc === "18" && estado.grabadaEn === "18") return lst(suc, fx("listado-hoy-rebucret.html"))
      return lst(suc, fx("listado-vacio.html"))
    }],
    ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", "157704").replace("{{OBS}}", MARCA).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", fx("renglon-np.html") + (estado.grabadoBombeo || []).map((r) => renglonDe(fx("renglon-np.html"), { de: "5349423", ...r })).join("")))],
    ["GET", /^modificar_pedidos\.php\?codigo=157706$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", "157706").replace("{{OBS}}", "Otra cosa").replace("{{NUMERO}}", "0001-00001177").replace("{{RENGLONES}}", ""))],
  ]
  return { rutas, estado }
}
const datosNueva = (extra = {}) => ({
  marca: MARCA, tipo: "nueva", comprobante: "15", clienteCodigo: 15893, clienteNombre: "OBRA PROPIA REBUCRET", deposito: 116,
  fecha: HOY, m3: 8, articuloCodigoSistema: 1000015959, articuloCodigo: 10090020, articuloNombre: "H21-620-10 C (CAN)", proyectoCodigo: null,
  entrega: "Obra: Planta", buscarAntes: false, fibra: null, servicios: [M3B, BOMBA], ...extra,
})

test("NP nueva con bombeo: hormigón + m3 BOMBEADOS + BOMBA DE ARRASTRE con el precio de la copia de la lista, en un solo Grabar", async () => {
  const z = zomatikNueva()
  const nav = navNp(z.rutas)
  const pasos = []
  const r = await R.generarNp(nav, datosNueva(), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.deepEqual(pasos, ["formulario", "cliente", "lista", "continuar", "articulo", "bombeo_m3", "bomba_arrastre", "numero", "grabar", "verificar"])
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 8, precio: 9000 }, { clave: "bomba_arrastre", cantidad: 1, precio: 450000 }])
  assert.equal(r.fibraKg, null)
  // Cada uno se agrega con los renglones anteriores en fparam
  assert.match(z.estado.rutasAgregar[0], /fparam=5349423%2C176500\.000%2C8%2C%7C%7C%7C&farticulo=1000099003/)
  assert.match(z.estado.rutasAgregar[1], /fparam=5349423%2C176500\.000%2C8%2C%7C%7C%7C5350001%2C9000%2C8%2C%7C%7C%7C&farticulo=1000099004/)
  const g = grabados(nav)
  assert.equal(g.length, 1)
  assert.equal(campo(g[0].cuerpo, "cantidad5349423"), "8")
  assert.equal(campo(g[0].cuerpo, "cantidad5350001"), "8")
  assert.equal(campo(g[0].cuerpo, "costo5350001"), "9000")
  assert.equal(campo(g[0].cuerpo, "cantidad5350002"), "1")
  assert.equal(campo(g[0].cuerpo, "costo5350002"), "450000")
  assert.equal(campo(g[0].cuerpo, "fparam"), "5349423,176500.000,8,|||5350001,9000,8,|||5350002,450000,1,|||")
})

test("NP nueva con fibra y bombeo: 4 renglones (hormigón, fibra, m³ bombeados, bomba)", async () => {
  const z = zomatikNueva()
  const nav = navNp(z.rutas)
  const pasos = []
  const r = await R.generarNp(nav, datosNueva({ fibra: FIBRA }), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.deepEqual(pasos.slice(4, 8), ["articulo", "fibra", "bombeo_m3", "bomba_arrastre"])
  assert.equal(r.fibraKg, 16)
  assert.equal(r.fibraPrecio, 25000)
  assert.equal(campo(grabados(nav)[0].cuerpo, "fparam"), "5349423,176500.000,8,|||5349999,25000,16,|||5350001,9000,8,|||5350002,450000,1,|||")
})

test("NP nueva: 0 bombas (la cobra otro pedido) → solo el renglón de m³ bombeados", async () => {
  const z = zomatikNueva()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ servicios: [M3B, { ...BOMBA, cantidad: 0 }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 8, precio: 9000 }])
  assert.equal(campo(grabados(nav)[0].cuerpo, "fparam"), "5349423,176500.000,8,|||5350001,9000,8,|||")
})

test("NP nueva con bombeo: sin precio de la bomba en la copia → error con qué hacer, antes de pedir el número, sin grabar", async () => {
  const z = zomatikNueva()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ servicios: [M3B, { ...BOMBA, precios: { 10252: 1 } }] }), opts())
  assert.equal(r.estado, "error")
  assert.equal(r.reintentar, false)
  assert.equal(r.mensaje, "Falta el precio de BOMBA DE ARRASTRE en la lista 0 - Lista SEPTIEMBRE 26 en 1 (013). En Zomatik, en la ficha de BOMBA DE ARRASTRE, poné «Exportar en Lista de Precios: Sí» (y que tenga precio en la lista); después tocá «Actualizar» en el precio del pedido y «Generar NP ahora».")
  assert.equal(grabados(nav).length, 0)
  assert.equal(nav.llamadas.some((l) => /_getnumerofactura/.test(l.ruta)), false)
  assert.equal(z.estado.rutasAgregar, undefined) // ni se agregaron los renglones al borrador
})

test("NP nueva con bombeo: el artículo sin código de sistema en la copia → error, sin grabar", async () => {
  const z = zomatikNueva()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ servicios: [{ ...M3B, codigoSistema: null }, BOMBA] }), opts())
  assert.equal(r.estado, "error")
  assert.equal(r.mensaje, "Falta 10099003 en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos.")
  assert.equal(grabados(nav).length, 0)
})

test("NP nueva con bombeo: si el detalle trae renglones de más, no se graba (con recorte)", async () => {
  const z = zomatikNueva()
  z.estado.extra = { id: "5350009", codigo: 10099001, nombre: "BOMBA PLUMA" }
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /al agregar m3 BOMBEADOS el detalle trajo 3 renglones/)
  assert.ok(r.recorte)
  assert.equal(grabados(nav).length, 0)
})

test("NP nueva con la llave del bombeo apagada (sin servicios): igual que hoy, un renglón", async () => {
  const z = zomatikNueva()
  const nav = navNp(z.rutas)
  const pasos = []
  const r = await R.generarNp(nav, datosNueva({ servicios: null }), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.servicios, undefined)
  assert.equal(pasos.some((p) => /bomb/.test(p)), false)
  assert.equal(campo(grabados(nav)[0].cuerpo, "fparam"), "5349423,176500.000,8,|||")
})

test("NP encontrada por la marca después de un corte: el bombeo es el que tienen sus renglones en Zomatik", async () => {
  const z = zomatikNueva()
  z.estado.grabadaEn = "18"
  z.estado.grabadoBombeo = [{ ...RENGLON[1000099003], cant: "6.000" }]
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true, creadaEl: HOY }), opts())
  assert.equal(r.estado, "ok", `${r.mensaje} ${r.paso}`)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 6, precio: null }, { clave: "bomba_arrastre", cantidad: 0, precio: null }])
  assert.equal(grabados(nav).length, 0)
})

// ===========================================================================
// 3. NP de proyecto con bombeo
// ===========================================================================

/** El proyecto 576 con sus renglones (el de la fórmula, otro que se saca y los de bombeo que se pidan). */
function zomatikProyecto({ bombeo = [{ ...RENGLON[1000099003], cant: "100.000", costo: "8500.000" }, { ...RENGLON[1000099004], cant: "3.000", costo: "420000.000" }] } = {}) {
  const estado = { grabada: false, quedan: ["5349502", ...bombeo.map((b) => b.id)] }
  const marcaP = N.marcaNp(PEDIDO, 1)
  const detalle = () => {
    const base = estado.quedan.includes("5349502") ? fx("detalle-proyecto.html") : fx("detalle-proyecto-1.html")
    return conRenglones(base, bombeo.filter((b) => estado.quedan.includes(b.id)).map((b) => ({ de: "5349501", ...b })))
  }
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?proyecto=576&tipo=1$/, () => resp(fx("material.html"))],
      ["GET", /^manage_pedidos\.php\?.*fborrar=(\d+)/, ({ ruta }) => {
        const id = ruta.match(/fborrar=(\d+)/)[1]
        estado.quedan = estado.quedan.filter((x) => x !== id)
        return resp(detalle())
      }],
      ["GET", /^manage_pedidos\.php\?.*fproyecto=576.*forigen=3/, () => resp(detalle())],
      ["GET", /^_getnumerofactura\.php\?fcomprobante=16&/, () => resp("0001-00002081")],
      ["POST", /^grabar_pedidos\.php\?codigo=0$/, ({ suc }) => ((estado.grabada = suc), resp("", 302, "listado_pedidos.php"))],
      ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, fx(estado.grabada === suc ? "listado-hoy-proyecto.html" : "listado-vacio.html"))],
      ["GET", /^modificar_pedidos\.php\?codigo=157708$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", "157708").replace("{{OBS}}", `Barrio etapa 2 - ${marcaP}`).replace("{{NUMERO}}", "0001-00002081").replace("{{RENGLONES}}", fx("renglon-np.html")))],
    ],
  }
}
const datosProyecto = (extra = {}) => datosNueva({
  tipo: "proyecto", comprobante: null, proyectoCodigo: 576, articuloCodigoSistema: 1000016666, articuloCodigo: 10090027, articuloNombre: "H30-620-10 C (CAN)", m3: 24,
  servicios: [{ ...M3B, cantidad: 24, precios: {} }, { ...BOMBA, precios: {} }], ...extra,
})

test("NP de proyecto con bombeo: quedan los renglones de bombeo DEL PROYECTO (con su precio) con las cantidades del pedido", async () => {
  const z = zomatikProyecto()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosProyecto(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)[0].cuerpo
  assert.equal(campo(g, "cantidad5349501"), "24")
  assert.equal(campo(g, "cantidad5350001"), "24")
  assert.equal(campo(g, "costo5350001"), "8500.000") // el del proyecto: no se toca
  assert.equal(campo(g, "cantidad5350002"), "1")
  assert.equal(campo(g, "costo5350002"), "420000.000")
  assert.equal(campo(g, "cantidad5349502"), undefined) // el otro renglón del proyecto se sacó
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 24, precio: 8500 }, { clave: "bomba_arrastre", cantidad: 1, precio: 420000 }])
})

test("NP de proyecto con bombeo: el proyecto no tiene la bomba → error con qué hacer, sin grabar", async () => {
  const nav = navNp(zomatikProyecto({ bombeo: [{ ...RENGLON[1000099003], cant: "100.000", costo: "8500.000" }] }).rutas)
  const r = await R.generarNp(nav, datosProyecto(), opts())
  assert.equal(r.estado, "error")
  assert.equal(r.mensaje, "El proyecto no tiene BOMBA DE ARRASTRE y el pedido lleva bomba de arrastre de Rebucret. Agregalo al proyecto en Zomatik (o cambiá el pedido a «La trae el cliente»).")
  assert.equal(grabados(nav).length, 0)
})

test("NP de proyecto con bombeo: al proyecto le quedan menos m³ bombeados → error con las cantidades, sin grabar", async () => {
  const nav = navNp(zomatikProyecto({ bombeo: [{ ...RENGLON[1000099003], cant: "10.000", costo: "8500.000" }, { ...RENGLON[1000099004], cant: "3.000", costo: "420000.000" }] }).rutas)
  const r = await R.generarNp(nav, datosProyecto(), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /le quedan 10 m³ de m3 BOMBEADOS y el pedido necesita 24 m³/)
  assert.equal(grabados(nav).length, 0)
})

test("NP de proyecto con un pedido sin bombeo: los renglones de bombeo del proyecto se sacan, como hoy", async () => {
  const z = zomatikProyecto()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosProyecto({ servicios: null }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)[0].cuerpo
  assert.deepEqual(campo(g, "fparam").split("|||").filter(Boolean).map((x) => x.split(",")[0]), ["5349501"]) // un solo renglón: el de la fórmula
  assert.equal(campo(g, "cantidad5350001"), undefined)
  assert.equal(campo(g, "cantidad5350002"), undefined)
  assert.deepEqual(z.estado.quedan, [])
})

// ===========================================================================
// 4. Ajuste / edición de una NP con bombeo (el mismo robot: ajustarCantidadNp)
// ===========================================================================

const COD = 157704
const PRECIO_H = 176500
const PRECIO_M3B = 9000
const PRECIO_BOMBA = 450000
const filaListado = (total) => `<tr height="20"><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${COD}">2026-11-06</a></td><td></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${COD}">NP 0001-00001176</a></td><td></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${COD}">SANTA RITA</a></td><td></td><td class="itemlistado" align="right"><a href="modificar_pedidos.php?codigo=${COD}">$ ${Math.round(total).toLocaleString("de-DE")}</a></td><td class="itemlistado"><b>PEN</b></td></tr>`
const texto = (n) => N.cantidadTexto(n) + (String(n).includes(".") ? "" : ".000")

/** La NP 157704 con el hormigón (5349424) y, si van, m3 BOMBEADOS (5349426) y BOMBA DE ARRASTRE (5349427). */
function zomatikAjuste({ cant = 40, m3b = 40, bomba = 1, sinM3b = false, sinBomba = false, grabaBombeo = true } = {}) {
  const estado = { cant, m3b, bomba, grabados: [] }
  const detalle = () => {
    const h = fxA("detalle-np.html").replace("{{CANT}}", texto(estado.cant)).replace("{{TOTAL}}", "x")
    return conRenglones(h, [
      ...(sinM3b ? [] : [{ de: "5349424", id: "5349426", codigo: 10099003, nombre: "m3 BOMBEADOS", cant: texto(estado.m3b), costo: "9000.000" }]),
      ...(sinBomba ? [] : [{ de: "5349424", id: "5349427", codigo: 10099004, nombre: "BOMBA DE ARRASTRE", cant: texto(estado.bomba), costo: "450000.000" }]),
    ])
  }
  const total = () => estado.cant * PRECIO_H + (sinM3b ? 0 : estado.m3b * PRECIO_M3B) + (sinBomba ? 0 : estado.bomba * PRECIO_BOMBA)
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", String(COD)).replace("{{OBS}}", MARCA).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))],
      ["GET", /^manage_pedidos\.php\?/, () => resp(detalle())],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, ({ cuerpo }) => {
        estado.grabados.push(cuerpo)
        estado.cant = Number(campo(cuerpo, "cantidad5349424"))
        if (grabaBombeo && campo(cuerpo, "cantidad5349426") !== undefined) estado.m3b = Number(campo(cuerpo, "cantidad5349426"))
        if (grabaBombeo && campo(cuerpo, "cantidad5349427") !== undefined) estado.bomba = Number(campo(cuerpo, "cantidad5349427"))
        return resp("", 302, "listado_pedidos.php")
      }],
      ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, `<table>${filaListado(total())}</table>`)],
      ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704(&rnd=\d+)?$/, () => resp(fxA("comprobantes-sin-nada.html"))],
    ],
  }
}
const navAj = (rutas) => navFalso(rutas, (ruta, m) => W.rutaEscrituraAjuste(ruta, m, COD) || W.rutaPermitida(ruta, m))
const SV = (o = {}) => [
  { clave: "bombeo_m3", codigo: 10099003, nombre: "m3 BOMBEADOS", cantNp: 40, objetivo: 32, ...(o.m3 || {}) },
  { clave: "bomba_arrastre", codigo: 10099004, nombre: "BOMBA DE ARRASTRE", cantNp: 1, objetivo: 1, ...(o.bomba || {}) },
]
const datosAj = (extra = {}) => ({
  codigo: COD, numero: "NP 0001-00001176", marca: MARCA, articuloCodigo: 10090020, articuloNombre: "H21-620-10 C (CAN)", m3Np: 40, objetivo: 32, cortado: false,
  servicios: SV(), ...extra,
})

test("ajuste al finalizar con 32 de 40 (bombeados 40): hormigón 32 y m3 BOMBEADOS 32 en un solo Grabar; el total cierra con los subtotales", async () => {
  const z = zomatikAjuste()
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(z.estado.grabados.length, 1)
  const g = z.estado.grabados[0]
  assert.equal(campo(g, "cantidad5349424"), "32")
  assert.equal(campo(g, "cantidad5349426"), "32")
  assert.equal(campo(g, "cantidad5349427"), "1")
  assert.equal(campo(g, "fparam"), "5349424,176500.000,32,|||5349426,9000.000,32,|||5349427,450000.000,1,|||")
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 32 }, { clave: "bomba_arrastre", cantidad: 1 }])
  assert.equal(r.serviciosAviso, null)
})

test("edición: cambian solo las bombas de 1 a 1,5 (los m³ iguales) → la NP queda en 1,5", async () => {
  const z = zomatikAjuste()
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ objetivo: 40, servicios: SV({ m3: { objetivo: 40 }, bomba: { objetivo: 1.5 } }) }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(z.estado.grabados[0], "cantidad5349427"), "1.5")
  assert.equal(z.estado.bomba, 1.5)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 40 }, { clave: "bomba_arrastre", cantidad: 1.5 }])
})

test("ajuste de una NP traída con bombeo (el sistema no lo puso): se ajusta el hormigón y el bombeo queda intacto", async () => {
  const z = zomatikAjuste()
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ servicios: SV({ m3: { cantNp: null, objetivo: null }, bomba: { cantNp: null, objetivo: null } }) }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = z.estado.grabados[0]
  assert.equal(campo(g, "cantidad5349424"), "32")
  assert.equal(campo(g, "cantidad5349426"), "40.000") // como estaba
  assert.equal(campo(g, "cantidad5349427"), "1.000")
  assert.equal(r.serviciosAviso, null)
})

test("llave del bombeo apagada y NP sin bombeo nuestro (sin servicios): la NP con renglones de bombeo queda 'revisar', como hoy", async () => {
  const z = zomatikAjuste()
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ servicios: null }), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /La NP tiene 3 renglones/)
  assert.equal(z.estado.grabados.length, 0)
})

test("ajuste: Zomatik no tomó el bombeo → el hormigón queda ajustado (ok) y vuelve el aviso con lo que quedó", async () => {
  const z = zomatikAjuste({ grabaBombeo: false })
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(z.estado.cant, 32)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 40 }, { clave: "bomba_arrastre", cantidad: 1 }])
  assert.match(r.serviciosAviso, /Zomatik dejó m3 BOMBEADOS de la NP 0001-00001176 en 40 m³ \(se mandaron 32\): revisala\./)
})

test("ajuste: la NP no tiene el renglón de la bomba que el sistema espera → el hormigón y los m³ bombeados se ajustan, aviso", async () => {
  const z = zomatikAjuste({ sinBomba: true })
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(z.estado.grabados[0], "cantidad5349426"), "32")
  assert.match(r.serviciosAviso, /no tiene el renglón de BOMBA DE ARRASTRE: el bombeo no se tocó/)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 32 }, { clave: "bomba_arrastre", cantidad: 0 }])
})

test("ajuste: el bombeo cambió a mano en Zomatik → no se toca, el hormigón sí, y el aviso", async () => {
  const z = zomatikAjuste({ m3b: 35 })
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(z.estado.grabados[0], "cantidad5349426"), "35.000")
  assert.match(r.serviciosAviso, /m3 BOMBEADOS de la NP 0001-00001176 cambió en Zomatik \(tiene 35 m³ y el sistema esperaba 40\)/)
})

test("ajuste con bombeo: ya está en el objetivo (hormigón y bombeo) → ok sin grabar", async () => {
  const z = zomatikAjuste({ cant: 32, m3b: 32 })
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ cortado: true }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.yaEstaba, true)
  assert.equal(z.estado.grabados.length, 0)
})

// ===========================================================================
// 5. Bomba pluma (docs/specs/2026-12-09-np-sp-bombeo.md, sección 11, pruebas 1 a 7)
// ===========================================================================

test("1. bombeoDelPedido con pluma: las bombas van en `pluma`; sin bombas, 1; 1,5; «La trae el cliente» → null", () => {
  const pl = (o = {}) => ped({ bomba_tipo: "pluma", ...o })
  assert.deepEqual(B.bombeoDelPedido(pl()), { m3: 40, unidades: 0, pluma: 1 })
  assert.deepEqual(B.bombeoDelPedido(pl({ bomba_unidades: null })), { m3: 40, unidades: 0, pluma: 1 })
  assert.deepEqual(B.bombeoDelPedido(pl({ bomba_unidades: "1,5".replace(",", "."), bomba_m3: 30 })), { m3: 30, unidades: 0, pluma: 1.5 })
  assert.equal(B.bombeoDelPedido(pl({ bomba_la_pone: "cliente" })), null)
  assert.equal(B.llevaBombeo(pl()), true)
  // bombeoParaGuardar: las bombas se validan y guardan con la pluma (tope 3 por pedido)
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "pluma", bomba_unidades: "1,5" }), 40, null, true).datos, { bomba_tipo: "pluma", bomba_unidades: 1.5 })
  assert.deepEqual(B.bombeoParaGuardar(form({ bomba_tipo: "pluma", bomba_unidades: "4" }), 40, null, true), { error: B.MSJ_BOMBA_UNIDADES })
  // NP sin programar: tope 10 y «de la NP»
  assert.equal(B.errorBombaUnidades("10", B.BOMBA_MAX_UNIDADES_NP), null)
  assert.equal(B.errorBombaUnidades("11", 10), "Las bombas a cobrar van de 0 a 10 en la NP (1 por día; 1,5 si arma y desarma).")
  assert.equal(B.errorBombaM3("45", 40, "de la NP"), "Los m³ bombeados no pueden ser más que los m³ de la NP (40).")
})

test("2. objetivoBombeo con cambio de tipo: la NP tenía arrastre 1 y el pedido pasa a pluma 1 → arrastre 0, pluma 1", () => {
  const pedido = B.bombeoDelPedido(ped({ bomba_tipo: "pluma" }))
  assert.deepEqual(B.objetivoBombeo({ pedido, m3Objetivo: 40 }), { m3: 40, unidades: 0, pluma: 1 })
  assert.equal(B.bombeoDistinto({ m3: 40, unidades: 1, pluma: 0 }, { m3: 40, unidades: 0, pluma: 1 }), true)
  assert.equal(B.bombeoDistinto({ m3: 40, unidades: 0, pluma: 1 }, { m3: 40, unidades: 0, pluma: 1 }), false)
  // Dos NP del pedido: la pluma solo en la primera
  const primera = B.bombeoParaNp({ pedido, m3Np: 30 })
  assert.deepEqual(B.bombeoParaNp({ pedido, m3Np: 10, otras: [primera] }), { m3: 10, unidades: 0, pluma: 0 })
})

test("3. textos de la pluma: NP, Actividad, bombas y el aviso de la NP sin bombeo", () => {
  assert.equal(B.textoBombeoNp({ m3: 40, unidades: 0, pluma: 1 }), "40 m³ bombeados + 1 bomba pluma")
  assert.equal(B.textoBombeo(ped({ bomba_tipo: "pluma" })), "pluma · 1 bomba · 40 m³")
  assert.equal(B.textoBombas(1.5), "1,5 bombas de arrastre")
  assert.equal(B.textoBombas(1, "pluma"), "1 bomba pluma")
  assert.equal(B.textoBombas(2, "pluma"), "2 bombas pluma")
  const e = (nps) => ({ bombeo: true, nps })
  assert.equal(B.npSinBombeo(e([{ estado: "ok" }]), ped({ bomba_tipo: "pluma" })), true)
  assert.equal(B.npSinBombeo(e([{ estado: "ok", bomba_pluma_unidades: 1 }]), ped({ bomba_tipo: "pluma", bomba_m3: 40 })), false)
})

test("4. BOMBA PLUMA no es hormigón", () => {
  assert.equal(P.esHormigon("BOMBA PLUMA"), false)
})

const PLUMA = { clave: "bomba_pluma", codigo: 10099001, codigoSistema: 1000099001, nombre: "BOMBA PLUMA", cantidad: 1, precios: { 10247: 500000 } }
RENGLON[1000099001] = { id: "5350003", codigo: 10099001, nombre: "BOMBA PLUMA" }
/** zomatikNueva también agrega la pluma (con el mismo manejo que los otros artículos de lista). */
function zomatikNuevaPluma() {
  const z = zomatikNueva()
  const agregar = z.rutas.find(([m, re]) => m === "GET" && re.test("manage_pedidos.php?x=1&farticulo=1000099003"))[2]
  z.rutas.unshift(["GET", /^manage_pedidos\.php\?.*farticulo=1000099001/, agregar])
  return z
}

test("5. NP nueva con pluma: hormigón + m3 BOMBEADOS + BOMBA PLUMA con el precio de la copia; con fibra, 4 renglones; sin precio, error sin grabar", async () => {
  let z = zomatikNuevaPluma()
  let nav = navNp(z.rutas)
  const pasos = []
  let r = await R.generarNp(nav, datosNueva({ servicios: [M3B, PLUMA] }), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.deepEqual(pasos.slice(4, 7), ["articulo", "bombeo_m3", "bomba_pluma"])
  assert.equal(pasos.includes("bomba_arrastre"), false)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 8, precio: 9000 }, { clave: "bomba_pluma", cantidad: 1, precio: 500000 }])
  assert.equal(campo(grabados(nav)[0].cuerpo, "fparam"), "5349423,176500.000,8,|||5350001,9000,8,|||5350003,500000,1,|||")
  // Con fibra: 4 renglones
  z = zomatikNuevaPluma()
  nav = navNp(z.rutas)
  r = await R.generarNp(nav, datosNueva({ fibra: FIBRA, servicios: [M3B, PLUMA] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(grabados(nav)[0].cuerpo, "fparam"), "5349423,176500.000,8,|||5349999,25000,16,|||5350001,9000,8,|||5350003,500000,1,|||")
  // Sin precio de la pluma en la copia: error antes del número, sin grabar
  z = zomatikNuevaPluma()
  nav = navNp(z.rutas)
  r = await R.generarNp(nav, datosNueva({ servicios: [M3B, { ...PLUMA, precios: { 10252: 1 } }] }), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /^Falta el precio de BOMBA PLUMA en la lista /)
  assert.equal(grabados(nav).length, 0)
  assert.equal(nav.llamadas.some((l) => /_getnumerofactura/.test(l.ruta)), false)
})

test("6. NP de proyecto con pluma: se queda la pluma del proyecto con la cantidad del pedido; proyecto sin pluma → error con el texto", async () => {
  // El proyecto del fixture real ya trae un renglón «BOMBA PLUMA» (5349502): se reconoce por el nombre
  const M3B_P = { ...RENGLON[1000099003], cant: "100.000", costo: "8500.000" }
  const datos = (extra = {}) => datosProyecto({ servicios: [{ ...M3B, cantidad: 24, precios: {} }, { ...PLUMA, precios: {} }], ...extra })
  let nav = navNp(zomatikProyecto({ bombeo: [M3B_P] }).rutas)
  const r = await R.generarNp(nav, datos(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)[0].cuerpo
  assert.equal(campo(g, "cantidad5350001"), "24")
  assert.equal(campo(g, "cantidad5349502"), "1")
  assert.equal(campo(g, "costo5349502"), "0.000") // el del proyecto: no se toca
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 24, precio: 8500 }, { clave: "bomba_pluma", cantidad: 1, precio: 0 }])
  // El proyecto no tiene la pluma
  const sinPluma = () => {
    const z = zomatikProyecto({ bombeo: [M3B_P] })
    z.estado.quedan = z.estado.quedan.filter((x) => x !== "5349502")
    return z
  }
  nav = navNp(sinPluma().rutas)
  const sin = await R.generarNp(nav, datos(), opts())
  assert.equal(sin.estado, "error")
  assert.equal(sin.mensaje, "El proyecto no tiene BOMBA PLUMA y el pedido lleva bomba pluma de Rebucret. Agregalo al proyecto en Zomatik (o cambiá el pedido a «La trae el cliente»).")
  assert.equal(grabados(nav).length, 0)
  // Una NP sin programar: qué hacer es anularla
  nav = navNp(sinPluma().rutas)
  const sp = await R.generarNp(nav, datos({ marca: N.marcaSinProgramar("5a5a5a5a-0000-4000-8000-000000000001") }), opts())
  assert.equal(sp.mensaje, "El proyecto no tiene BOMBA PLUMA y el pedido lleva bomba pluma de Rebucret. Agregalo al proyecto en Zomatik (o anulala y generala con «La trae el cliente»).")
})

/** La NP 157704 con el hormigón (5349424) y los renglones de servicio que se pidan (m3 BOMBEADOS 5349426, BOMBA DE
 *  ARRASTRE 5349427, BOMBA PLUMA 5349428), como `zomatikAjuste`. */
function zomatikAjusteCon({ cant = 40, servicios = {} } = {}) {
  const arts = { m3b: { id: "5349426", codigo: 10099003, nombre: "m3 BOMBEADOS", precio: PRECIO_M3B }, bomba: { id: "5349427", codigo: 10099004, nombre: "BOMBA DE ARRASTRE", precio: PRECIO_BOMBA }, pluma: { id: "5349428", codigo: 10099001, nombre: "BOMBA PLUMA", precio: 500000 } }
  const estado = { cant, sv: { ...servicios }, grabados: [] }
  const detalle = () => conRenglones(fxA("detalle-np.html").replace("{{CANT}}", texto(estado.cant)).replace("{{TOTAL}}", "x"),
    Object.entries(estado.sv).map(([k, q]) => ({ de: "5349424", id: arts[k].id, codigo: arts[k].codigo, nombre: arts[k].nombre, cant: texto(q), costo: `${arts[k].precio}.000` })))
  const total = () => estado.cant * PRECIO_H + Object.entries(estado.sv).reduce((t, [k, q]) => t + q * arts[k].precio, 0)
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", String(COD)).replace("{{OBS}}", MARCA).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))],
      ["GET", /^manage_pedidos\.php\?/, () => resp(detalle())],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, ({ cuerpo }) => {
        estado.grabados.push(cuerpo)
        estado.cant = Number(campo(cuerpo, "cantidad5349424"))
        for (const k of Object.keys(estado.sv)) if (campo(cuerpo, `cantidad${arts[k].id}`) !== undefined) estado.sv[k] = Number(campo(cuerpo, `cantidad${arts[k].id}`))
        return resp("", 302, "listado_pedidos.php")
      }],
      ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, `<table>${filaListado(total())}</table>`)],
      ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704(&rnd=\d+)?$/, () => resp(fxA("comprobantes-sin-nada.html"))],
    ],
  }
}
const SV3 = (o = {}) => [
  { clave: "bombeo_m3", codigo: 10099003, nombre: "m3 BOMBEADOS", cantNp: 40, objetivo: 32, ...(o.m3 || {}) },
  { clave: "bomba_arrastre", codigo: 10099004, nombre: "BOMBA DE ARRASTRE", cantNp: null, objetivo: null, ...(o.bomba || {}) },
  { clave: "bomba_pluma", codigo: 10099001, nombre: "BOMBA PLUMA", cantNp: 1, objetivo: 1, ...(o.pluma || {}) },
]

test("7. ajuste / edición con pluma: m³ y pluma en un Grabar; arrastre → pluma sin renglón de pluma: arrastre a 0 y aviso; pluma a mano no se toca", async () => {
  // NP con pluma nuestra, finaliza 32 de 40: m³ 32 y la pluma igual, en un solo Grabar
  let z = zomatikAjusteCon({ servicios: { m3b: 40, pluma: 1 } })
  let r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ servicios: SV3() }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(z.estado.grabados.length, 1)
  assert.equal(campo(z.estado.grabados[0], "fparam"), "5349424,176500.000,32,|||5349426,9000.000,32,|||5349428,500000.000,1,|||")
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 32 }, { clave: "bomba_arrastre", cantidad: 0 }, { clave: "bomba_pluma", cantidad: 1 }])
  assert.equal(r.serviciosAviso, null)
  // El pedido pasó de arrastre a pluma y la NP no tiene el renglón de la pluma: la arrastre a 0, el hormigón ajustado, el aviso
  z = zomatikAjusteCon({ servicios: { m3b: 40, bomba: 1 } })
  r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ servicios: SV3({ bomba: { cantNp: 1, objetivo: 0 }, pluma: { cantNp: null, objetivo: 1 } }) }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(z.estado.grabados.length, 1)
  assert.equal(campo(z.estado.grabados[0], "cantidad5349424"), "32")
  assert.equal(campo(z.estado.grabados[0], "cantidad5349427"), "0")
  assert.equal(r.serviciosAviso.match(/no tiene el renglón de BOMBA PLUMA/g).length, 1)
  // NP de arrastre nuestra con una pluma cargada a mano y el pedido de arrastre: la pluma no se toca (D5)
  z = zomatikAjusteCon({ servicios: { m3b: 40, bomba: 1, pluma: 1 } })
  r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ servicios: SV3({ bomba: { cantNp: 1, objetivo: 1 }, pluma: { cantNp: null, objetivo: null } }) }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(z.estado.grabados[0], "cantidad5349428"), "1.000") // como estaba
  assert.equal(z.estado.sv.pluma, 1)
  assert.equal(r.serviciosAviso, null)
})

// ===========================================================================
// 6. Revisión del 09/12 (O1, M1, M2)
// ===========================================================================

test("O1. NP de proyecto con dos «BOMBA PLUMA» (20000001 y 10099001): se queda la del código configurado y la otra se saca", async () => {
  const M3B_P = { ...RENGLON[1000099003], cant: "100.000", costo: "8500.000" }
  const PLUMA_P = { ...RENGLON[1000099001], cant: "2.000", costo: "480000.000" }
  // El fixture real ya trae «20000001 BOMBA PLUMA» (5349502); se suma la 10099001
  const z = zomatikProyecto({ bombeo: [M3B_P, PLUMA_P] })
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosProyecto({ servicios: [{ ...M3B, cantidad: 24, precios: {} }, { ...PLUMA, precios: {} }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)[0].cuerpo
  assert.equal(campo(g, "cantidad5350003"), "1")
  assert.equal(campo(g, "costo5350003"), "480000.000")
  assert.equal(campo(g, "cantidad5349502"), undefined) // la otra «BOMBA PLUMA» se sacó
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 24, precio: 8500 }, { clave: "bomba_pluma", cantidad: 1, precio: 480000 }])
  // El renglón por código manda; sin ninguno con el código, por el nombre
  const rs = [{ codigoArticulo: "20000001", nombreArticulo: "BOMBA PLUMA" }, { codigoArticulo: "10099001", nombreArticulo: "BOMBA PLUMA" }]
  assert.deepEqual(R.renglonesDeServicio(rs, { codigo: 10099001, nombre: "BOMBA PLUMA" }), [rs[1]])
  assert.deepEqual(R.renglonesDeServicio([rs[0]], { codigo: 10099001, nombre: "BOMBA PLUMA" }), [rs[0]])
})

test("M1. «Va a la NP» con una NP que ya existe: solo lo que va a la NP adicional (si hay)", () => {
  const p45 = B.bombeoDelPedido(ped({ quantity_m3: 45, bomba_m3: null }))
  // NP sin programar de 40 con 40 bombeados + 1 bomba: la adicional de 5 lleva 5 m³ bombeados y ninguna bomba (D8)
  assert.deepEqual(B.bombeoAdicional({ pedido: p45, m3Pedido: 45, libre: 40, deLaNp: { m3: 40, unidades: 1, pluma: 0 } }), { m3: 5, unidades: 0, pluma: 0 })
  // NP con saldo de otro pedido (su bombeo no cuenta): la adicional lleva la bomba
  assert.deepEqual(B.bombeoAdicional({ pedido: p45, m3Pedido: 45, libre: 40 }), { m3: 5, unidades: 1, pluma: 0 })
  // El pedido entra en la NP: no hay adicional, no va nada
  assert.equal(B.bombeoAdicional({ pedido: B.bombeoDelPedido(ped({ quantity_m3: 25 })), m3Pedido: 25, libre: 40 }), null)
  assert.equal(B.bombeoAdicional({ pedido: null, m3Pedido: 45, libre: 40 }), null)
})

test("M2. sin el artículo de la pluma, el pedido pasa de arrastre a pluma: la arrastre a 0 y el aviso de que la NP no tiene la pluma (no un 0 en silencio)", async () => {
  const z = zomatikAjusteCon({ servicios: { m3b: 40, bomba: 1 } })
  const sv = SV3({ m3: { objetivo: 40 }, bomba: { cantNp: 1, objetivo: 0 }, pluma: { codigo: 0, cantNp: null, objetivo: 1, sinArticulo: true } })
  const r = await R.ajustarCantidadNp(navAj(z.rutas), datosAj({ objetivo: 40, servicios: sv }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(z.estado.grabados[0], "cantidad5349427"), "0")
  assert.match(r.serviciosAviso, /no tiene el renglón de BOMBA PLUMA: el bombeo no se tocó/)
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 40 }, { clave: "bomba_arrastre", cantidad: 0 }, { clave: "bomba_pluma", cantidad: 0 }])
})

// ===========================================================================
// 7. Precio a mano por renglón (docs/specs/2026-12-09-np-sp-precio-items.md, pruebas 1 a 7)
// ===========================================================================

test("P1. preciosItemsDelCuerpo: sin permiso nada; 0, negativo o texto → error; null → la lista; ausente → no viene", () => {
  const cuerpo = (pi) => ({ precios_items: pi })
  assert.deepEqual(N.preciosItemsDelCuerpo(cuerpo({ bombeo_m3: 9500 }), false), {})
  assert.deepEqual(N.preciosItemsDelCuerpo({}, true), {})
  for (const mal of [0, -1, "9500", true]) assert.deepEqual(N.preciosItemsDelCuerpo(cuerpo({ bomba: mal }), true), { error: N.MSJ_PRECIO_INVALIDO }, String(mal))
  assert.deepEqual(N.preciosItemsDelCuerpo(cuerpo("x"), true), { error: N.MSJ_PRECIO_INVALIDO })
  assert.deepEqual(N.preciosItemsDelCuerpo(cuerpo({ bombeo_m3: 9500, bomba: null }), true), { bombeo_m3: 9500, bomba: null })
  assert.equal("fibra_kg" in N.preciosItemsDelCuerpo(cuerpo({ bombeo_m3: 9500 }), true), false)
})

test("P2. conPreciosManuales: arrastre y pluma toman `bomba`; m³ bombeados y fibra los suyos; sin precios, sin precioManual", () => {
  const sv = [{ clave: "bombeo_m3" }, { clave: "bomba_arrastre" }]
  const r = B.conPreciosManuales(sv, { nombre: "MACRO FIBRA" }, { bombeo_m3: 9500, bomba: 480000, fibra_kg: 27000 })
  assert.deepEqual(r.servicios.map((x) => x.precioManual), [9500, 480000])
  assert.equal(r.fibra.precioManual, 27000)
  assert.equal(B.conPreciosManuales([{ clave: "bomba_pluma" }], null, { bomba: 500000 }).servicios[0].precioManual, 500000)
  const nada = B.conPreciosManuales(sv, { nombre: "MACRO FIBRA" }, null)
  assert.deepEqual([nada.servicios.map((x) => "precioManual" in x), "precioManual" in nada.fibra], [[false, false], false])
  assert.equal("precioManual" in B.conPreciosManuales(sv, null, { bomba: null }).servicios[1], false)
  assert.deepEqual(B.conPreciosManuales(null, null, { bomba: 1 }), { servicios: null, fibra: null })
})

test("P3. NP nueva con hormigón, m³ bombeados y fibra a mano y la pluma vacía: el Grabar lleva esos costos y la pluma con el de la lista", async () => {
  const z = zomatikNuevaPluma()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ precioM3: 180000, fibra: { ...FIBRA, precioManual: 27000 }, servicios: [{ ...M3B, precioManual: 9500 }, PLUMA] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)[0].cuerpo
  assert.equal(campo(g, "fparam"), "5349423,180000,8,|||5349999,27000,16,|||5350001,9500,8,|||5350003,500000,1,|||")
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 8, precio: 9500 }, { clave: "bomba_pluma", cantidad: 1, precio: 500000 }])
  assert.equal(r.fibraPrecio, 27000)
})

test("P4. un renglón con precio a mano y sin precio en la lista se graba; sin precio a mano ni en la lista, el error de hoy", async () => {
  let nav = navNp(zomatikNueva().rutas)
  const r = await R.generarNp(nav, datosNueva({ servicios: [{ ...M3B, precios: {}, precioManual: 9500 }, BOMBA] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(campo(grabados(nav)[0].cuerpo, "costo5350001"), "9500")
  nav = navNp(zomatikNueva().rutas)
  const mal = await R.generarNp(nav, datosNueva({ servicios: [{ ...M3B, precios: {} }, BOMBA] }), opts())
  assert.equal(mal.estado, "error")
  assert.match(mal.mensaje, /^Falta el precio de m3 BOMBEADOS en la lista /)
  assert.equal(grabados(nav).length, 0)
})

test("P5. control después de grabar: todo igual → ok; Zomatik deja otro costo en la bomba → distinto (sin montos) con lo mandado y lo grabado; solo extras a mano → se controla igual", async () => {
  const conGrabado = (costos) => {
    const z = zomatikNueva()
    z.estado.grabadoBombeo = [{ ...RENGLON[1000099003], cant: "8.000", costo: costos.m3 }, { ...RENGLON[1000099004], cant: "1.000", costo: costos.bomba }]
    return z
  }
  // El hormigón a la lista (sin precio a mano) y los dos extras a mano, iguales en Zomatik
  let nav = navNp(conGrabado({ m3: "9500.000", bomba: "480000.000" }).rutas)
  let r = await R.generarNp(nav, datosNueva({ servicios: [{ ...M3B, precioManual: 9500 }, { ...BOMBA, precioManual: 480000 }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.precioControl, "ok")
  assert.equal(r.precio, 176500) // el del hormigón (el de la lista)
  assert.deepEqual(r.controlExtras, [{ paso: "bombeo_m3", mandado: 9500, grabado: 9500 }, { paso: "bomba_arrastre", mandado: 480000, grabado: 480000 }])
  // Zomatik deja otro costo en la bomba
  nav = navNp(conGrabado({ m3: "9500.000", bomba: "450000.000" }).rutas)
  r = await R.generarNp(nav, datosNueva({ precioM3: 176500, servicios: [{ ...M3B, precioManual: 9500 }, { ...BOMBA, precioManual: 480000 }] }), opts())
  assert.equal(r.estado, "ok")
  assert.equal(r.precioControl, "distinto")
  assert.equal(r.mensaje, N.MSJ_PRECIO_DISTINTO)
  assert.doesNotMatch(r.mensaje, /\$|\d{4}/)
  assert.deepEqual(r.controlExtras[1], { paso: "bomba_arrastre", mandado: 480000, grabado: 450000 })
  // Sin ningún precio a mano: no se controla (como hoy)
  nav = navNp(conGrabado({ m3: "9000.000", bomba: "450000.000" }).rutas)
  r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.precioControl, undefined)
})

test("P6. NP de proyecto: los precios a mano de los renglones extra se ignoran (van los del proyecto)", async () => {
  const z = zomatikProyecto()
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosProyecto({ servicios: [{ ...M3B, cantidad: 24, precios: {}, precioManual: 1 }, { ...BOMBA, precios: {}, precioManual: 2 }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)[0].cuerpo
  assert.equal(campo(g, "costo5350001"), "8500.000")
  assert.equal(campo(g, "costo5350002"), "420000.000")
  assert.equal(r.precioControl, undefined)
})

test("P7. NP encontrada por la marca después de un corte, con precios a mano: se controlan", async () => {
  const z = zomatikNueva()
  z.estado.grabadaEn = "18"
  z.estado.grabadoBombeo = [{ ...RENGLON[1000099003], cant: "8.000", costo: "9500.000" }, { ...RENGLON[1000099004], cant: "1.000", costo: "450000.000" }]
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true, creadaEl: HOY, servicios: [{ ...M3B, precioManual: 9500 }, BOMBA] }), opts())
  assert.equal(r.estado, "ok", `${r.mensaje} ${r.paso}`)
  assert.equal(grabados(nav).length, 0)
  assert.equal(r.precioControl, "ok")
  assert.deepEqual(r.controlExtras, [{ paso: "bombeo_m3", mandado: 9500, grabado: 9500 }])
  assert.equal(r.precio, 176500)
})

// ===========================================================================
// 8. Precio a mano por renglón en el pedido (docs/specs/2026-12-11-pedido-precio-items.md, pruebas 1 a 4)
// ===========================================================================

test("PP1. conPreciosManuales con bomba_tipo: solo la bomba de ese tipo toma `bomba`; sin bomba_tipo, como antes", () => {
  const pluma = [{ clave: "bombeo_m3" }, { clave: "bomba_pluma" }]
  const arrastre = [{ clave: "bombeo_m3" }, { clave: "bomba_arrastre" }]
  assert.deepEqual(B.conPreciosManuales(pluma, null, { bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma" }).servicios.map((x) => x.precioManual), [9500, 500000])
  // precio de la de arrastre y el pedido ahora es con pluma: la pluma sale con la lista
  const r = B.conPreciosManuales(pluma, null, { bombeo_m3: 9500, bomba: 450000, bomba_tipo: "arrastre" })
  assert.deepEqual([r.servicios[0].precioManual, "precioManual" in r.servicios[1]], [9500, false])
  assert.equal(B.conPreciosManuales(arrastre, null, { bomba: 450000, bomba_tipo: "arrastre" }).servicios[1].precioManual, 450000)
  // sin bomba_tipo (la NP sin programar): la que haya
  assert.equal(B.conPreciosManuales(pluma, null, { bomba: 500000 }).servicios[1].precioManual, 500000)
  assert.equal(B.conPreciosManuales(arrastre, null, { bomba: 450000 }).servicios[1].precioManual, 450000)
})

const formP = (texto, extra = {}) => ({ texto, tocado: true, editable: true, lista: 9000, ...extra })

test("PP2. itemsParaEnviar: no tocado → ausente; vacío o igual a la lista → null; 0 o texto → error; la bomba con su tipo", () => {
  assert.deepEqual(N.itemsParaEnviar(N.PRECIOS_ITEMS_VACIOS, "pluma"), { valor: undefined })
  const f = { ...N.PRECIOS_ITEMS_VACIOS, bombeo_m3: formP("9.500"), bomba: formP("", { lista: null }), fibra_kg: formP("9000") }
  assert.deepEqual(N.itemsParaEnviar(f, "pluma"), { valor: { bombeo_m3: 9500, bomba: null, bomba_tipo: "pluma", fibra_kg: null } })
  assert.deepEqual(N.itemsParaEnviar({ ...N.PRECIOS_ITEMS_VACIOS, bomba: formP("500000", { lista: null }) }, "arrastre"), { valor: { bomba: 500000, bomba_tipo: "arrastre" } })
  // tocado pero no editable (la fila no está): no se manda
  assert.deepEqual(N.itemsParaEnviar({ ...N.PRECIOS_ITEMS_VACIOS, fibra_kg: formP("27000", { editable: false }) }, null), { valor: undefined })
  for (const mal of ["0", "abc", "-5"]) assert.deepEqual(N.itemsParaEnviar({ ...N.PRECIOS_ITEMS_VACIOS, bombeo_m3: formP(mal) }, null), { error: N.MSJ_PRECIO_INVALIDO }, mal)
  // sin la bomba, sin bomba_tipo
  assert.equal("bomba_tipo" in N.itemsParaEnviar({ ...N.PRECIOS_ITEMS_VACIOS, bombeo_m3: formP("9500") }, "pluma").valor, false)
})

const INFO = {
  precio_lista: 176500,
  fibra: { nombre: "MACRO FIBRA", precio_kg: 25000 },
  bombeo: { m3: { precio: 9000 }, arrastre: { precio: 450000 }, pluma: { precio: null } },
}
const claves = (filas) => filas.map((f) => f.clave)

test("PP3. filasPreciosNp: hormigón siempre; bombeo y bomba con la llave y lo que va a la NP; fibra con kg; pluma sin artículo → sin bombeo", () => {
  const b = { m3: 40, unidades: 0, pluma: 1 }
  const todas = N.filasPreciosNp({ info: INFO, bombeo: b, bombaTipo: "pluma", kgFibra: 120, m3: 40, formula: "H30" })
  assert.deepEqual(claves(todas), ["hormigon", "bombeo_m3", "bomba", "fibra_kg"])
  assert.deepEqual(todas.map((f) => [f.etiqueta, f.cantidad, f.lista, f.por]), [
    ["Hormigón H30", "40 m³", 176500, "/m³"], ["m³ bombeados", "40 m³", 9000, "/m³"], ["Bomba pluma", "1", null, " c/u"], ["MACRO FIBRA", "120 kg", 25000, "/kg"],
  ])
  // sin bomba de Rebucret (bombeo null), llave del bombeo apagada (sin info.bombeo) o fibra 0: sin esas filas
  assert.deepEqual(claves(N.filasPreciosNp({ info: INFO, bombeo: null, bombaTipo: null, kgFibra: 0, m3: 40, formula: "H30" })), ["hormigon"])
  assert.deepEqual(claves(N.filasPreciosNp({ info: { ...INFO, bombeo: null }, bombeo: b, bombaTipo: "pluma", kgFibra: 120, m3: 40, formula: "H30" })), ["hormigon", "fibra_kg"])
  // pluma sin artículo: sin bombeo (ni los m³ bombeados); con arrastre, las dos
  assert.deepEqual(claves(N.filasPreciosNp({ info: { ...INFO, bombeo: { ...INFO.bombeo, pluma: null } }, bombeo: b, bombaTipo: "pluma", kgFibra: 0, m3: 40, formula: "H30" })), ["hormigon"])
  const arr = N.filasPreciosNp({ info: INFO, bombeo: { m3: 25.5, unidades: 1.5, pluma: 0 }, bombaTipo: "arrastre", kgFibra: 0, m3: 40, formula: "H30" })
  assert.deepEqual(arr.slice(1).map((f) => [f.etiqueta, f.cantidad, f.lista]), [["m³ bombeados", "25,5 m³", 9000], ["Bomba de arrastre", "1,5", 450000]])
  // 0 bombas (la cobra otro pedido): solo los m³ bombeados
  assert.deepEqual(claves(N.filasPreciosNp({ info: INFO, bombeo: { m3: 40, unidades: 0, pluma: 0 }, bombaTipo: "arrastre", kgFibra: 0, m3: 40, formula: "H30" })), ["hormigon", "bombeo_m3"])
})

test("PP4. lejosDeLista: 24 % no, 26 % sí, sin lista no", () => {
  assert.equal(N.lejosDeLista(124, 100), false)
  assert.equal(N.lejosDeLista(126, 100), true)
  assert.equal(N.lejosDeLista(74, 100), true)
  assert.equal(N.lejosDeLista(126, null), false)
  assert.equal(N.lejosDeLista(null, 100), false)
})

test("PP-robot. NP nueva de un pedido con pluma y m³ bombeados a mano, sin precio de lista: graba con esos costos y los controla", async () => {
  assert.match(MARCA, /pedido/i, "es la NP de un pedido (no sin programar)")
  const z = zomatikNuevaPluma()
  z.estado.grabadoBombeo = [{ ...RENGLON[1000099003], cant: "8.000", costo: "9500.000" }, { ...RENGLON[1000099001], cant: "1.000", costo: "500000.000" }]
  const nav = navNp(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ servicios: [{ ...M3B, precios: {}, precioManual: 9500 }, { ...PLUMA, precios: {}, precioManual: 500000 }] }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const g = grabados(nav)
  assert.equal(g.length, 1)
  assert.equal(campo(g[0].cuerpo, "fparam"), "5349423,176500.000,8,|||5350001,9500,8,|||5350003,500000,1,|||")
  assert.deepEqual(r.servicios, [{ clave: "bombeo_m3", cantidad: 8, precio: 9500 }, { clave: "bomba_pluma", cantidad: 1, precio: 500000 }])
  assert.equal(r.precioControl, "ok")
  assert.deepEqual(r.controlExtras, [{ paso: "bombeo_m3", mandado: 9500, grabado: 9500 }, { paso: "bomba_pluma", mandado: 500000, grabado: 500000 }])
})

// ── Agregar el bombeo a una NP que salió sin él (docs/specs/2026-12-15-np-agregar-bombeo.md, sección 10, pruebas 1 y 2) ──

const PED_AG = "2b3c4d5e-0000-4000-8000-000000000002"
/** Todo ok: pedido de 15 m³ con 1 bomba de arrastre de Rebucret y los dos precios puestos (datos inventados). */
const entradaAg = (o = {}) => ({
  llaves: { np: true, editar: true, bombeo: true, pluma: true },
  pedido: { id: PED_AG, status: "scheduled", metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: null, quantity_m3: 15 },
  np: { scheduled_dispatch_id: PED_AG, tipo: "nueva", editable: true, bombeo_m3: null, bomba_unidades: null, bomba_pluma_unidades: null, bombeo_aviso_at: null },
  m3Objetivo: 15,
  otras: 0,
  precios: { bombeo_m3: 9500, bomba: 480000, bomba_tipo: "arrastre", fibra_kg: null },
  articulos: { bombeo_m3: { codigo: 10099003, codigoSistema: 1000099003 }, bomba_arrastre: { codigo: 10099004, codigoSistema: 1000099004 }, bomba_pluma: { codigo: 10099001, codigoSistema: 1000099001 } },
  ...o,
})

test("agregar 1. bombeoAgregable: cada condición de la sección 4 por separado → no; todo ok → sí con 15 m³ y 1 bomba", () => {
  const ok = B.bombeoAgregable(entradaAg())
  assert.equal(ok.estado, "listo")
  assert.deepEqual(ok.objetivo, { m3: 15, unidades: 1, pluma: 0 })
  assert.deepEqual(ok.agregar, [
    { clave: "bombeo_m3", cantidad: 15, precio: 9500, codigoSistema: 1000099003 },
    { clave: "bomba_arrastre", cantidad: 1, precio: 480000, codigoSistema: 1000099004 },
  ])
  const e = entradaAg()
  const no = (o, que) => assert.equal(B.bombeoAgregable({ ...e, ...o }).estado, "no", que)
  // llaves
  no({ llaves: { ...e.llaves, np: false } }, "sin la NP")
  no({ llaves: { ...e.llaves, editar: false } }, "sin la edición")
  no({ llaves: { ...e.llaves, bombeo: false } }, "sin el bombeo")
  no({ llaves: { ...e.llaves, pluma: false }, pedido: { ...e.pedido, bomba_tipo: "pluma" }, precios: { ...e.precios, bomba_tipo: "pluma" } }, "pluma sin su artículo")
  // el pedido
  no({ pedido: { ...e.pedido, bomba_la_pone: "cliente" } }, "la bomba la trae el cliente")
  no({ pedido: { ...e.pedido, metodo_descarga: "directo" } }, "sin bomba")
  no({ pedido: { ...e.pedido, status: "completed" } }, "pedido completo")
  no({ pedido: { ...e.pedido, status: "cancelled" } }, "pedido cancelado")
  // la NP: traída / sin programar / saldo ajeno (no editable), proyecto, de otro pedido
  no({ np: { ...e.np, editable: false } }, "traída, sin programar, con saldo o factura")
  no({ np: { ...e.np, tipo: "proyecto" } }, "de proyecto")
  no({ np: { ...e.np, scheduled_dispatch_id: "otro" } }, "NP de otro pedido (saldo ajeno)")
  // dos NP
  no({ otras: 1 }, "dos NP vigentes")
  // bombeo nuestro en los dos renglones que pide el pedido
  no({ np: { ...e.np, bombeo_m3: 15, bomba_unidades: 1 } }, "ya tiene el bombeo del sistema")
  // ya se avisó (D6)
  no({ np: { ...e.np, bombeo_aviso_at: "2026-12-15T10:00:00.000Z" } }, "ya avisado")
  // sin precio (D4) y sin código de sistema
  assert.deepEqual(B.bombeoAgregable({ ...e, precios: null }), { estado: "falta_precio", claves: ["bombeo_m3", "bomba_arrastre"] })
  assert.deepEqual(B.bombeoAgregable({ ...e, precios: { ...e.precios, bomba_tipo: "pluma" } }), { estado: "falta_precio", claves: ["bomba_arrastre"] }, "precio de la otra bomba")
  assert.deepEqual(B.bombeoAgregable({ ...e, articulos: { ...e.articulos, bomba_arrastre: { codigo: 10099004, codigoSistema: null } } }), { estado: "falta_articulo", codigo: 10099004 })
  // con el m³ del sistema ya puesto, solo la bomba
  const soloBomba = B.bombeoAgregable({ ...e, np: { ...e.np, bombeo_m3: 15 } })
  assert.deepEqual(soloBomba.agregar.map((x) => x.clave), ["bomba_arrastre"])
  // al finalizar (D7): no mira si el pedido terminó
  assert.equal(B.bombeoAgregable({ ...e, pedido: { ...e.pedido, status: "completed" }, alFinalizar: true }).estado, "listo")
  // un renglón con 0 no se agrega (0 bombas: solo los m³)
  assert.deepEqual(B.bombeoAgregable({ ...e, pedido: { ...e.pedido, bomba_unidades: 0 } }).agregar.map((x) => x.clave), ["bombeo_m3"])
  // los m³ bombeados: mín(m³ de la NP, bombeados del pedido)
  assert.equal(B.bombeoAgregable({ ...e, m3Objetivo: 12 }).agregar[0].cantidad, 12)
  // los textos, sin montos
  assert.equal(B.msjFaltaArticuloCopia(10099004), "Falta 10099004 en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos.")
  assert.equal(B.tituloAgregarBombeo("NP 0001-00009001"), "Bombeo para agregar a la NP 0001-00009001 (sin IVA)")
})

test("agregar 2. itemsBloqueados por clave (D5): NP salida sin bombeo → bombeo y bomba libres, fibra bloqueada; con bombeo_m3 → m³; arrastre del sistema y pedido pluma → bomba libre", () => {
  const salida = { tipo: "nueva", estado: "ok", paso: "autorizada" }
  assert.deepEqual(N.itemsBloqueados([salida], { bombaTipo: "arrastre" }), { bombeo_m3: false, bomba: false, fibra_kg: true })
  assert.deepEqual(N.itemsBloqueados([{ ...salida, bombeo_m3: 15 }], { bombaTipo: "arrastre" }), { bombeo_m3: true, bomba: false, fibra_kg: true })
  assert.deepEqual(N.itemsBloqueados([{ ...salida, bombeo_m3: 15, bomba_unidades: 1 }], { bombaTipo: "pluma" }), { bombeo_m3: true, bomba: false, fibra_kg: true })
  assert.deepEqual(N.itemsBloqueados([{ ...salida, bomba_unidades: 1 }], { bombaTipo: "arrastre" }), { bombeo_m3: false, bomba: true, fibra_kg: true })
  // sin tipo: cualquiera de las dos bombas
  assert.deepEqual(N.itemsBloqueados([{ ...salida, bomba_pluma_unidades: 1 }]), { bombeo_m3: false, bomba: true, fibra_kg: true })
  // una edición en curso bloquea el bombeo
  assert.deepEqual(N.itemsBloqueados([salida], { bombaTipo: "arrastre", generando: true }), { bombeo_m3: true, bomba: true, fibra_kg: true })
  // ninguna NP salió: nada bloqueado; una anulada con bombeo no cuenta
  assert.deepEqual(N.itemsBloqueados([{ tipo: "nueva", estado: "pendiente", paso: null, bombeo_m3: 15 }]), { bombeo_m3: false, bomba: false, fibra_kg: false })
  assert.deepEqual(N.itemsBloqueados([salida, { tipo: "nueva", estado: "anulada", bombeo_m3: 15 }]), { bombeo_m3: false, bomba: false, fibra_kg: true })
})
