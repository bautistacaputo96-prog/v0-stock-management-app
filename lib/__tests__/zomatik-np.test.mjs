// Pruebas de Zomatik Z2 (docs/migracion-loop/zomatik.md, secciones 22 a 24): el robot de la nota de pedido con un
// navegador SIMULADO (respuestas de lib/__fixtures__/zomatik-np, armadas con lo que dice la sección 23), la serie de
// numeración, la sucursal equivocada, el corte en "Grabar", cancelar (vaciar) y agrandar. Sin red ni base: nunca se
// llama a Zomatik.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as W from "../zomatik/web.ts"

const fx = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const HOY = "2026-10-23"
const PEDIDO = "1a2b3c4d-0000-4000-8000-000000000001"
const MARCA = N.marcaNp(PEDIDO, 1)

const resp = (html, status = 200, location = null) => ({ status, location, html })
/** Resultado del listado de pedidos: la página trae el selector de sucursal con la activa (así se ve si otro sistema la cambió). */
const lst = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
/**
 * Como Zomatik (visto el 20/11 en listado_pedidos.php?enviado=1): `bus_fechah` NO incluye ese día (lo toma a las 00:00).
 * Una NP del día `fecha` aparece solo si bus_fechad <= fecha < bus_fechah.
 */
const enFechas = (cuerpo, fecha) => {
  const q = new URLSearchParams(cuerpo)
  const [d, h] = [q.get("bus_fechad") || "", q.get("bus_fechah") || ""]
  return (!d || d <= fecha) && (!h || fecha < h)
}
const npAbierta = (codigo, { marca = MARCA, renglones = true, numero = "0001-00001176" } = {}) =>
  resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", String(codigo)).replace("{{OBS}}", marca).replace("{{NUMERO}}", numero).replace("{{RENGLONES}}", renglones ? fx("renglon-np.html") : ""))

/**
 * Navegador simulado. `rutas`: [metodo, regex, (ctx) => respuesta]. Lleva la sucursal activa y anota cada llamada
 * con la sucursal del momento. `alLlamar` deja simular que otro sistema cambia la sucursal en el medio.
 */
function navFalso(rutas, { alLlamar } = {}) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) {
      nav.llamadas.push({ m: "SUC", ruta: id, suc: nav.suc })
      nav.suc = id
      return true
    },
    async get(ruta) {
      return responder("GET", ruta, null)
    },
    async post(ruta, cuerpo, tipo) {
      return responder("POST", ruta, cuerpo ? latin1(cuerpo) : "", tipo)
    },
  }
  async function responder(m, ruta, cuerpo, tipo) {
    const ll = { m, ruta, suc: nav.suc, cuerpo, tipo }
    nav.llamadas.push(ll)
    alLlamar?.(ll, nav)
    assert.ok(m === "POST" ? W.rutaEscrituraNp(ruta, m) || W.rutaPermitida(ruta, m) : W.rutaEscrituraNp(ruta, m) || W.rutaPermitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, cuerpo, suc: nav.suc, nav })
  }
  return nav
}

/** Zomatik simulado para una NP nueva. `grabaEn`: sucursal donde queda (la activa al grabar, como pasó el 22/10). */
function zomatikNueva({ numeroRuta25Siempre = false, grabar, listadoHoy } = {}) {
  const estado = { grabadaEn: null }
  const rutas = [
    ["GET", /^modificar_pedidos\.php$/, () => resp(fx("alta.html"))],
    ["GET", /^traerdatossecundarios\.php\?fcliente=15893/, () => resp(fx("secundarios.txt"))],
    ["GET", /^listado_listas\.php$/, () => resp(fx("listas.html"))],
    ["GET", /^manage_pedidos\.php\?.*farticulo=1000015959/, () => resp(fx("detalle-articulo.html"))],
    ["GET", /^manage_pedidos\.php\?/, () => resp(fx("detalle-vacio.html"))],
    ["GET", /^_getnumerofactura\.php\?fcomprobante=15/, ({ suc }) => resp(suc === "18" && !numeroRuta25Siempre ? "0001-00001176" : "0001-00007707")],
    ["POST", /^grabar_pedidos\.php\?codigo=0$/, (c) => {
      if (grabar) return grabar(c, estado)
      estado.grabadaEn = c.suc
      return resp("", 302, "listado_pedidos.php")
    }],
    ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
    ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => {
      if (/bus_numero=0001-00001176/.test(cuerpo)) return lst(suc, fx(suc === "18" && estado.grabadaEn === "18" ? "listado-1176.html" : "listado-vacio.html"))
      if (new URLSearchParams(cuerpo).get("bus_fechad") && enFechas(cuerpo, HOY)) {
        if (listadoHoy) return lst(suc, fx(listadoHoy(suc, estado)))
        if (estado.grabadaEn === suc) return lst(suc, fx(suc === "18" ? "listado-hoy-rebucret.html" : "listado-hoy-ruta25.html"))
        return lst(suc, fx("listado-vacio.html"))
      }
      return lst(suc, fx("listado-vacio.html"))
    }],
    ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => npAbierta(157704)],
    ["GET", /^modificar_pedidos\.php\?codigo=157706$/, () => npAbierta(157706, { marca: "Otra cosa" })],
    ["GET", /^modificar_pedidos\.php\?codigo=157705$/, () => npAbierta(157705, { numero: "0001-00007708" })],
  ]
  return { rutas, estado }
}

const datosNueva = (extra = {}) => ({
  marca: MARCA, tipo: "nueva", comprobante: "15", clienteCodigo: 15893, clienteNombre: "OBRA PROPIA REBUCRET", deposito: 116,
  fecha: HOY, m3: 8, articuloCodigoSistema: 1000015959, articuloCodigo: 10090020, articuloNombre: "H21-620-10 C (CAN)", proyectoCodigo: null,
  entrega: "Obra: Planta · Ruta 2 km 45", buscarAntes: false, ...extra,
})
const opts = (extra = {}) => ({ hoy: HOY, azar: () => 7, boundary: "XX", ...extra })
const grabados = (nav) => nav.llamadas.filter((l) => l.m === "POST" && /^grabar_pedidos/.test(l.ruta))

// ── Robot: NP nueva ──
test("NP nueva: los pasos de la prueba del 22/10, con la sucursal REBUCRET justo antes del número y de grabar", async () => {
  const z = zomatikNueva()
  const nav = navFalso(z.rutas)
  const pasos = []
  const r = await R.generarNp(nav, datosNueva(), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.numero, "NP 0001-00001176")
  assert.equal(r.codigo, 157704)
  assert.equal(r.sucursal, "18")
  // orden de los pasos
  assert.deepEqual(pasos, ["formulario", "cliente", "lista", "continuar", "articulo", "numero", "grabar", "verificar"])
  // sucursal 18 inmediatamente antes de pedir el número y de grabar
  const i = nav.llamadas.findIndex((l) => /^_getnumerofactura/.test(l.ruta))
  assert.deepEqual([nav.llamadas[i - 1].m, nav.llamadas[i - 1].ruta], ["SUC", "18"])
  const g = nav.llamadas.findIndex((l) => /^grabar_pedidos/.test(l.ruta))
  assert.deepEqual([nav.llamadas[g - 1].m, nav.llamadas[g - 1].ruta], ["SUC", "18"])
  // lo que se graba
  const cuerpo = nav.llamadas[g].cuerpo
  const campo = (n) => cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
  assert.equal(campo("idcliente"), "15893")
  assert.equal(campo("deposito"), "116")
  assert.equal(campo("comprobante"), "15")
  assert.equal(campo("numero"), "0001-00001176")
  assert.equal(campo("idlista"), "10247")
  assert.equal(campo("idvendedor"), "100")
  assert.equal(campo("origen"), "1")
  assert.equal(campo("fecha_entrega"), HOY)
  // Renglón real del 28/10: codigo<id> es el id del renglón (5349423) y es lo que va en fparam (GrabarDatosDetalle)
  assert.equal(campo("cantidad5349423"), "8")
  assert.equal(campo("codigo5349423"), "5349423")
  assert.equal(campo("fparam"), "5349423,176500.000,8,|||")
  // todos los campos del renglón y los sueltos del detalle, como los manda el navegador
  for (const n of ["peso5349423", "hcosto5349423", "costo5349423", "apallet5349423", "palletcant5349423", "coeficiente5349423", "observacionesdetalle5349423", "credito", "compraactual", "compraactualsib", "totalacopio"])
    assert.notEqual(campo(n), undefined, n)
  assert.equal(campo("pedidos_unico"), "0425037001792526529")
  // la marca solo con ASCII ("-"): el "·" llegaba a Zomatik como "�" (28/10)
  assert.ok(cuerpo.includes(`name="observaciones"\r\n\r\n${MARCA}\r\n`))
  assert.equal(MARCA, "Sistema Rebucret - pedido 1a2b3c4d - NP 1")
  assert.ok(/^[\x20-\x7e]+$/.test(MARCA))
  assert.equal(nav.llamadas[g].tipo, "multipart/form-data; boundary=XX")
  assert.equal(grabados(nav).length, 1)
  assert.equal(nav.suc, "18")
})

test("vendedor: el de quien programa (si tiene); si no, el del cliente; si ninguno, no se genera", async () => {
  const z = zomatikNueva()
  let nav = navFalso(z.rutas)
  let r = await R.generarNp(nav, datosNueva({ vendedorId: 101, vendedorNombre: "OREGUY JUAN" }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  const campo = (c, n) => c.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
  assert.equal(campo(grabados(nav)[0].cuerpo, "idvendedor"), "101")
  assert.equal(campo(grabados(nav)[0].cuerpo, "vendedor_manual"), "1")
  const z2 = zomatikNueva()
  z2.rutas.unshift(["GET", /^traerdatossecundarios/, () => resp(fx("secundarios.txt").replace("#||#100#||#", "#||#0#||#"))])
  nav = navFalso(z2.rutas)
  r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /cargale el vendedor/)
  assert.equal(grabados(nav).length, 0)
})

test("respuesta real del 28/10: el renglón se reconoce por el código visible (o el nombre), no por codigo<id>", () => {
  const rs = N.renglonesDetalle(fx("detalle-articulo.html"))
  assert.equal(rs.length, 1)
  assert.equal(rs[0].codigo, "5349423") // id del renglón
  assert.equal(rs[0].codigoArticulo, "10090020")
  assert.equal(rs[0].nombreArticulo, "H21-620-10 C (CAN)")
  assert.equal(rs[0].cantidad, "0.000")
  assert.equal(rs[0].borrar, "5349423")
  assert.equal(N.esRenglonDe(rs[0], { codigo: 10090020 }), true)
  assert.equal(N.esRenglonDe(rs[0], { codigo: 1000015959 }), false) // el "Codigo Sistema" no está en el renglón
  assert.equal(N.esRenglonDe(rs[0], { nombre: "h21-620-10 c (can)" }), true)
  assert.equal(N.renglonesDetalle(fx("detalle-vacio.html")).length, 0) // "Continuar": la misma tabla sin renglones
  assert.deepEqual(N.camposSueltosDetalle(fx("detalle-articulo.html")).map((c) => c.nombre), ["credito", "compraactual", "compraactualsib", "totalacopio"])
})

test("si el renglón no coincide, el error trae un recorte de la respuesta para Actividad (y no se graba)", async () => {
  const z = zomatikNueva()
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ articuloCodigo: 99999999, articuloNombre: "OTRA COSA" }), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /otros renglones/)
  assert.ok(r.recorte && r.recorte.length <= 2000 && /5349423/.test(r.recorte), "recorte de la respuesta")
  assert.equal(grabados(nav).length, 0)
})

test("NP nueva: controles antes de tocar Zomatik (sin cliente, sin artículo, sin R/X): no se llama a nada", async () => {
  for (const [extra, texto] of [[{ clienteCodigo: null }, /no está vinculado/], [{ articuloCodigoSistema: null }, /artículo de Zomatik/], [{ comprobante: null }, /R o X/], [{ deposito: null }, /depósito/]]) {
    const nav = navFalso([])
    const r = await R.generarNp(nav, datosNueva(extra), opts())
    assert.equal(r.estado, "error")
    assert.equal(r.reintentar, false)
    assert.match(r.mensaje, texto)
    assert.equal(nav.llamadas.length, 0)
  }
})

test("NP nueva: cliente sin vendedor o listas activas repetidas → error con el motivo, sin grabar", async () => {
  const z = zomatikNueva()
  z.rutas.unshift(["GET", /^traerdatossecundarios/, () => resp(fx("secundarios.txt").replace("#||#100#||#", "#||#0#||#"))])
  let nav = navFalso(z.rutas)
  let r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /vendedor/)
  assert.equal(grabados(nav).length, 0)

  const z2 = zomatikNueva()
  z2.rutas.unshift(["GET", /^listado_listas/, () => resp(fx("listas.html").replace("Invisible", "Activo"))])
  nav = navFalso(z2.rutas)
  r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /2 listas activas "en 1"/)
  assert.equal(grabados(nav).length, 0)
})

test("Zomatik cambió el formulario: falta un campo → no se manda nada", async () => {
  const z = zomatikNueva()
  z.rutas.unshift(["GET", /^modificar_pedidos\.php$/, () => resp(fx("alta.html").replace('name="idvendedor"', 'name="otro"'))])
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /cambió el formulario.*idvendedor/)
  assert.equal(nav.llamadas.filter((l) => /^manage_|^grabar_/.test(l.ruta)).length, 0)
})

// ── Serie de numeración ──
test("serie: el número de RUTA 25 no se usa; si otro sistema cambió la sucursal, se vuelve a pedir", async () => {
  // Concretus cambia la sucursal a 17 justo antes del número (una vez): el robot vuelve a 18 y pide de nuevo
  let cambiada = false
  const z = zomatikNueva()
  const nav = navFalso(z.rutas, {
    alLlamar: (ll, n) => {
      if (!cambiada && /^_getnumerofactura/.test(ll.ruta)) {
        cambiada = true
        n.suc = "17"
        ll.suc = "17"
      }
    },
  })
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(nav.llamadas.filter((l) => /^_getnumerofactura/.test(l.ruta)).length, 2)
  assert.equal(grabados(nav).length, 1)
})

test("serie: si el número sigue sin ser de REBUCRET, no se graba y queda pendiente (reintento en 10 min)", async () => {
  const z = zomatikNueva({ numeroRuta25Siempre: true })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "pendiente")
  assert.match(r.mensaje, /0001-00007707/)
  assert.equal(grabados(nav).length, 0)
})

test("esSerieRebucret y números", () => {
  assert.equal(N.esSerieRebucret("0001-00001176"), true)
  assert.equal(N.esSerieRebucret("NP2 0001-00002079"), true)
  assert.equal(N.esSerieRebucret("0001-00007706"), false)
  assert.equal(N.esSerieRebucret("0001-00006001"), false)
  assert.equal(N.esSerieRebucret("0002-00001176"), false)
  assert.equal(N.esSerieRebucret("basura"), false)
  assert.equal(N.numeroNormalizado(" 1-1176\n"), "0001-00001176")
  assert.equal(N.numeroCompleto("16", "0001-00002080"), "NP2 0001-00002080")
  assert.equal(N.comprobanteDe("R"), "15")
  assert.equal(N.comprobanteDe("X"), "16")
  assert.equal(N.comprobanteDe(null), null)
  assert.equal(N.comprobanteDeNumero("NP2 0001-00002080"), "16")
})

// ── Sucursal equivocada ──
test("sucursal equivocada: se grabó en RUTA 25 → 'revisar' con el número, y la sesión vuelve a REBUCRET", async () => {
  // Otro sistema cambia la sucursal a 17 entre el último cambio a 18 y el Grabar
  const z = zomatikNueva()
  const nav = navFalso(z.rutas, {
    alLlamar: (ll, n) => {
      if (ll.m === "POST" && /^grabar_pedidos/.test(ll.ruta)) {
        n.suc = "17"
        ll.suc = "17"
      }
    },
  })
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(z.estado.grabadaEn, "17")
  assert.equal(r.estado, "revisar")
  assert.equal(r.sucursal, "17")
  assert.equal(r.numero, "NP 0001-00007708")
  assert.equal(r.codigo, 157705)
  assert.match(r.mensaje, /RUTA 25/)
  assert.equal(nav.llamadas.at(-1).m, "SUC")
  assert.equal(nav.llamadas.at(-1).ruta, "18")
  assert.equal(grabados(nav).length, 1) // no se graba otra
})

// ── Corte en Grabar ──
test("corte en Grabar: queda pendiente 'buscar la marca'; el 'grabar' se avisa ANTES de mandarlo", async () => {
  const pasos = []
  const z = zomatikNueva({
    grabar: () => {
      assert.equal(pasos.at(-1), "grabar") // ya quedó registrado
      throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" })
    },
  })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva(), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "pendiente")
  assert.equal(r.grabado, true)
  assert.match(r.mensaje, /busca la NP por la marca/)
})

test("reintento después de un corte: si la marca está, queda ok SIN volver a grabar", async () => {
  const z = zomatikNueva()
  z.estado.grabadaEn = "18" // el Grabar cortado sí había llegado
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.codigo, 157704)
  assert.equal(grabados(nav).length, 0)
  // abrió la otra NP del día (sin la marca) y la nuestra
  assert.ok(nav.llamadas.some((l) => l.ruta === "modificar_pedidos.php?codigo=157704"))
})

test("reintento al día siguiente de un corte: la marca se busca desde el día en que se creó la NP", async () => {
  // La NP quedó grabada ayer (22/10): solo aparece si el buscador arranca el 22
  const z = zomatikNueva()
  z.rutas.unshift(["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => lst(suc, fx(suc === "18" && /bus_fechad=2026-10-22/.test(cuerpo) && enFechas(cuerpo, "2026-10-22") ? "listado-hoy-rebucret.html" : "listado-vacio.html"))])
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true, creadaEl: "2026-10-22" }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(grabados(nav).length, 0)
})

test("reintento después de un corte: si la marca no está en ningún lado, se genera de nuevo (un solo Grabar)", async () => {
  const z = zomatikNueva()
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(grabados(nav).length, 1)
  // buscó en REBUCRET y en RUTA 25 antes de grabar
  const antes = nav.llamadas.slice(0, nav.llamadas.findIndex((l) => /^grabar_/.test(l.ruta)))
  assert.ok(antes.some((l) => l.m === "SUC" && l.ruta === "17"))
})

test("corte: la NP se graba con la razón social de Zomatik, distinta de nuestro nombre → igual se encuentra", async () => {
  const z = zomatikNueva()
  z.estado.grabadaEn = "18"
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true, clienteNombre: "Rebucret (obra propia, nombre nuestro)" }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.codigo, 157704)
  assert.equal(grabados(nav).length, 0)
  // filtró por depósito y sucursal, no por nombre
  const busq = nav.llamadas.find((l) => l.m === "POST" && /bus_fechad/.test(l.cuerpo || ""))
  assert.match(busq.cuerpo, /bus_deposito=116/)
  assert.match(busq.cuerpo, /bus_sucursal=18/)
})

test("corte: búsqueda no concluyente (varias páginas) → 'revisar' y NO se vuelve a generar", async () => {
  const z = zomatikNueva()
  z.rutas.unshift(["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, fx("listado-hoy-rebucret.html").replace("</table>", "</table><table><tr><td>&nbsp;Pagina 1 de 2</td><td><a href=\"listado_pedidos.php?&pagina=2\">Siguiente &gt;</a></td></tr></table>"))])
  z.rutas.unshift(["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => npAbierta(157704, { marca: "Otra" })])
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true }), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /2 páginas/)
  assert.equal(grabados(nav).length, 0)
})

test("corte: cualquier señal de paginado (link Siguiente sin 'Página X de Y') → 'revisar', sin generar", async () => {
  const z = zomatikNueva()
  z.rutas.unshift(["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, fx("listado-vacio.html") + '<a href="listado_pedidos.php?&pagina=2">Siguiente &gt;</a>')])
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true }), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /más páginas/)
  assert.equal(grabados(nav).length, 0)
  assert.equal(N.hayPaginado("<table></table>"), false)
  assert.equal(N.hayPaginado('<a href="listado_pedidos.php?orden=x&pagina=3">3</a>'), true)
})

test("búsqueda larga: el robot avisa el paso en cada NP que abre (renueva el turno)", async () => {
  const z = zomatikNueva()
  z.estado.grabadaEn = "18"
  const pasos = []
  const r = await R.generarNp(navFalso(z.rutas), datosNueva({ buscarAntes: true }), opts({ alPaso: (p) => pasos.push(p) }))
  assert.equal(r.estado, "ok")
  assert.ok(pasos.filter((p) => p === "buscar_marca").length >= 3, pasos.join(","))
})

test("corte: otro sistema cambió la sucursal en medio de la búsqueda → 'revisar', sin generar", async () => {
  const z = zomatikNueva()
  const nav = navFalso(z.rutas, { alLlamar: (ll, n) => { if (ll.m === "POST" && /bus_fechad/.test(ll.cuerpo || "")) n.suc = "17" } })
  const r = await R.generarNp(nav, datosNueva({ buscarAntes: true }), opts())
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /otra sucursal/)
  assert.equal(grabados(nav).length, 0)
})

test("Zomatik contesta con alert() y no grabó → error con su texto (no se reintenta solo)", async () => {
  const z = zomatikNueva({ grabar: () => resp(fx("grabar-alert.html")) })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "error")
  assert.equal(r.reintentar, false)
  assert.match(r.mensaje, /Vendedor debe ser completado/)
})

// ── NP de un proyecto (MATERIAL) ──
function zomatikProyecto({ grabadaEn = "18" } = {}) {
  const estado = { grabada: false, borrados: [] }
  const marcaP = N.marcaNp(PEDIDO, 1)
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?proyecto=576&tipo=1$/, () => resp(fx("material.html"))],
      ["GET", /^manage_pedidos\.php\?.*fborrar=5349502/, ({ ruta }) => (estado.borrados.push(ruta), resp(fx("detalle-proyecto-1.html")))],
      ["GET", /^manage_pedidos\.php\?.*fproyecto=576.*forigen=3/, () => resp(fx("detalle-proyecto.html"))],
      ["GET", /^_getnumerofactura\.php\?fcomprobante=16&/, () => resp("0001-00002081")],
      ["POST", /^grabar_pedidos\.php\?codigo=0$/, ({ suc }) => ((estado.grabada = suc), resp("", 302, "listado_pedidos.php"))],
      ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => lst(suc, fx(estado.grabada === suc && suc === grabadaEn && enFechas(cuerpo, HOY) ? "listado-hoy-proyecto.html" : "listado-vacio.html"))],
      ["GET", /^modificar_pedidos\.php\?codigo=157708$/, () => npAbierta(157708, { marca: `Barrio etapa 2 - ${marcaP}`, numero: "0001-00002081" })],
    ],
  }
}
const datosProyecto = (extra = {}) => datosNueva({ tipo: "proyecto", comprobante: null, proyectoCodigo: 576, articuloCodigoSistema: 1000016666, articuloCodigo: 10090027, articuloNombre: "H30-620-10 C (CAN)", m3: 24, ...extra })

test("NP de un proyecto: MATERIAL, depósito, Continuar trae lo disponible, se saca el otro renglón y va la cantidad del día", async () => {
  const z = zomatikProyecto()
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosProyecto(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.disponible, 823.4)
  assert.equal(r.codigo, 157708)
  assert.equal(r.numero, "NP2 0001-00002081")
  assert.equal(z.estado.borrados.length, 1)
  const g = grabados(nav)[0]
  const campo = (n) => g.cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
  assert.equal(campo("deposito"), "116") // venía en PILAR
  assert.equal(campo("idvendedor"), "101") // el del proyecto
  assert.equal(campo("cantidad5349501"), "24")
  assert.equal(campo("cantidad5349502"), undefined)
  assert.equal(campo("observaciones"), `Barrio etapa 2 - ${MARCA}`)
  assert.equal(campo("fecha_entrega"), HOY)
  // el número del comprobante del MATERIAL (16), no el del proyecto que trae la página
  assert.deepEqual(nav.llamadas.filter((l) => /^_getnumerofactura/.test(l.ruta)).map((l) => l.ruta), ["_getnumerofactura.php?fcomprobante=16&rnd=7"])
  assert.equal(campo("numero"), "0001-00002081")
  assert.equal(campo("comprobante"), "16")
})

test("NP de un proyecto: si el pedido supera lo disponible, no se graba y se avisa con los m³", async () => {
  const z = zomatikProyecto()
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosProyecto({ m3: 900 }), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /823,4 m³.*900 m³/)
  assert.equal(r.disponible, 823.4)
  assert.equal(grabados(nav).length, 0)
})

test("NP de un proyecto: fórmula que el proyecto no tiene → error con lo que tiene", async () => {
  const nav = navFalso(zomatikProyecto().rutas)
  const r = await R.generarNp(nav, datosProyecto({ articuloCodigoSistema: 1000015959, articuloCodigo: 10090020, articuloNombre: "H21-620-10 C (CAN)" }), opts())
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /no tiene la fórmula.*H30-620-10 C \(CAN\)/)
  assert.equal(grabados(nav).length, 0)
})

// ── NP de un proyecto con los campos REALES del MATERIAL (16/11, proyecto 576, hecha a mano: NP 0001-00001192) ──
const MARCA_576 = N.marcaNp(PEDIDO, 1)
/** Zomatik con el MATERIAL real del proyecto 576. `grabar`: la respuesta del Grabar (por defecto, al listado como el navegador). */
function zomatik576({ grabar, aparece = true, numeros = ["0001-00001192"], fechaNp = "2026-11-16" } = {}) {
  const estado = { grabada: false, listados: [], pedidosNumero: 0 }
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?proyecto=576&tipo=1$/, () => resp(fx("material-576.html"))],
      ["GET", /^manage_pedidos\.php\?.*fproyecto=576.*forigen=3/, () => resp(fx("detalle-proyecto-576.html"))],
      ["GET", /^_getnumerofactura\.php\?fcomprobante=15&/, () => resp(numeros[Math.min(estado.pedidosNumero++, numeros.length - 1)])],
      ["POST", /^grabar_pedidos\.php\?codigo=0$/, () => ((estado.grabada = true), grabar ? grabar() : resp("", 302, "listado_pedidos.php"))],
      ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => (estado.listados.push(cuerpo), lst(suc, fx(estado.grabada && aparece && suc === "18" && enFechas(cuerpo, fechaNp) ? "listado-hoy-proyecto.html" : "listado-vacio.html")))],
      ["GET", /^modificar_pedidos\.php\?codigo=157708$/, () => npAbierta(157708, { marca: `PAVIMENTO LA TERCERA - ${MARCA_576}`, numero: "0001-00001192" })],
    ],
  }
}
const datos576 = (extra = {}) => datosNueva({
  tipo: "proyecto", comprobante: null, clienteCodigo: 22812, clienteNombre: "Cliente 576", deposito: 116, fecha: "2026-11-16", m3: 40,
  articuloCodigoSistema: 1000016666, articuloCodigo: 10090027, articuloNombre: "H30-620-10 C (CAN)", proyectoCodigo: 576, entrega: "Obra: Pavimento La Tercera", ...extra,
})
/** Campos del multipart en orden: [nombre, valor]. */
const camposMultipart = (cuerpo) => [...cuerpo.matchAll(/--XX\r\nContent-Disposition: form-data; name="([^"]*)"\r\n\r\n([^\r]*)\r\n/g)].map((m) => [m[1], m[2]])

test("NP de un proyecto (MATERIAL real del 576): el Continuar y el Grabar son los del navegador", async () => {
  const z = zomatik576()
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datos576(), opts({ hoy: "2026-11-16" }))
  assert.equal(r.estado, "ok", r.mensaje)
  // Continuar: el mismo GET que salió del navegador de Bautista (depósito 116, no el PILAR que trae la página)
  const cont = nav.llamadas.find((l) => /^manage_pedidos/.test(l.ruta))
  assert.equal(cont.ruta, "manage_pedidos.php?pedidos=0&fcomprobante=15&fcuit=30718332717&pedidos_unico=0425037001793011111&fdeposito=116&fproyecto=576&fcliente=22812&facopio=&forigen=3&flista=0&rnd=7")
  // Grabar: los campos del formulario, con proyecto 576, tipo 1, origen 3, el depósito, la fecha y el número de NP que dio
  // _getnumerofactura (no el del proyecto que trae la página), y después el renglón con la cantidad
  const g = grabados(nav)
  assert.equal(g.length, 1)
  assert.equal(g[0].ruta, "grabar_pedidos.php?codigo=0")
  assert.equal(g[0].tipo, "multipart/form-data; boundary=XX")
  assert.deepEqual(camposMultipart(g[0].cuerpo), [
    ["pedidos_unico", "0425037001793011111"], ["pedidos", "0"], ["fparam", "5350001,0.000,40,|||"],
    ["proyecto", "576"], ["tipo", "1"],
    ["idcliente", "22812"], ["cliente", "CLIENTE DEL PROYECTO 576"], ["razon_social", "CLIENTE DEL PROYECTO 576"], ["direccion", "RUTA 6 KM 10"],
    ["localidad", "CANNING"], ["provincia", "4"], ["cp", "1804"], ["tipo_iva", "3"], ["cuit", "30718332717"], ["email", ""], ["condicion_pago", "1"],
    ["idobra", "0"], ["obra", ""], ["entregaren", ""],
    ["deposito", "116"], ["fecha_entrega", "2026-11-16"], ["observaciones_entrega", "Obra: Pavimento La Tercera"], ["observaciones", `PAVIMENTO LA TERCERA - ${MARCA_576}`],
    ["comprobante", "15"], ["numero", "0001-00001192"], ["origen", "3"], ["idlista", "0"], ["lista", ""], ["acopio", ""], ["concolocacion", "0"],
    ["vendedor_manual", "0"], ["idvendedor", "101"], ["vendedor", "OREGUY JUAN"], ["fletemonto", "0"], ["estado", "1"],
    ["observacionesdetalle5350001", ""], ["codigo5350001", "5350001"], ["peso5350001", "0.000"], ["hcosto5350001", "0.000"], ["costo5350001", "0.000"],
    ["apallet5350001", "0.000"], ["palletcant5350001", ""], ["cantidad5350001", "40"], ["coeficiente5350001", "0.000"],
    ["credito", "0.000"], ["compraactual", "0"], ["compraactualsib", "0,00"], ["totalacopio", "0"],
  ])
  // REBUCRET justo antes de pedir el número y de grabar
  const iNum = nav.llamadas.findIndex((l) => /^_getnumerofactura/.test(l.ruta))
  const iGrabar = nav.llamadas.findIndex((l) => /^grabar_pedidos/.test(l.ruta))
  assert.deepEqual([nav.llamadas[iNum - 1].m, nav.llamadas[iNum - 1].ruta], ["SUC", "18"])
  assert.deepEqual([nav.llamadas[iGrabar - 1].m, nav.llamadas[iGrabar - 1].ruta], ["SUC", "18"])
  // La búsqueda posterior: NP de hoy del depósito grabado (116), y encuentra la NP con la marca. El "hasta" es mañana:
  // bus_fechah no incluye ese día
  assert.match(z.estado.listados[0], /bus_fechad=2026-11-16&bus_fechah=2026-11-17&bus_deposito=116/)
  assert.equal(r.codigo, 157708)
})

test("NP de un proyecto: el Grabar manda el número de _getnumerofactura, no el del proyecto que trae la página", async () => {
  const z = zomatik576({ numeros: ["0001-00001193"] })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datos576(), opts({ hoy: "2026-11-16" }))
  assert.equal(r.estado, "ok", r.mensaje)
  const campos = Object.fromEntries(camposMultipart(grabados(nav)[0].cuerpo))
  assert.equal(campos.numero, "0001-00001193")
  assert.notEqual(campos.numero, N.camposFormulario(fx("material-576.html"), /frm_pedido/).campos.numero)
})

test("NP de un proyecto: sin número o con uno de RUTA 25 dos veces → pendiente, sin grabar", async () => {
  for (const [numeros, msj] of [[[""], /no quedan comprobantes/], [["0001-00007707", "0001-00007708"], /otra sucursal \(0001-00007708\)/]]) {
    const nav = navFalso(zomatik576({ numeros }).rutas)
    const r = await R.generarNp(nav, datos576(), opts({ hoy: "2026-11-16" }))
    assert.equal(r.estado, "pendiente")
    assert.equal(r.paso, "numero")
    assert.match(r.mensaje, msj)
    assert.equal(grabados(nav).length, 0)
  }
  // RUTA 25 la primera vez y REBUCRET la segunda: graba con el bueno
  const nav = navFalso(zomatik576({ numeros: ["0001-00007707", "0001-00001194"] }).rutas)
  const r = await R.generarNp(nav, datos576(), opts({ hoy: "2026-11-16" }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(Object.fromEntries(camposMultipart(grabados(nav)[0].cuerpo)).numero, "0001-00001194")
})

test("NP de un proyecto: NP para mañana → la búsqueda posterior llega hasta la fecha de entrega", async () => {
  const z = zomatik576()
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datos576({ fecha: "2026-11-17", creadaEl: "2026-11-15" }), opts({ hoy: "2026-11-16" }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.match(z.estado.listados[0], /bus_fechad=2026-11-15&bus_fechah=2026-11-18&bus_deposito=116/)
})

test("NP de un proyecto con entrega HOY (20/11, NP 1196, 1199 y 1204 del 576): bus_fechah no incluye ese día → se busca hasta mañana y queda ok", async () => {
  const hoy = "2026-11-20"
  const z = zomatik576({ fechaNp: hoy, numeros: ["0001-00001204"] })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datos576({ fecha: hoy, creadaEl: hoy }), opts({ hoy }))
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.codigo, 157708)
  assert.equal(grabados(nav).length, 1)
  assert.match(z.estado.listados[0], /bus_fechad=2026-11-20&bus_fechah=2026-11-21&bus_deposito=116/)
  // El Zomatik simulado hace lo que el real: con hoy..hoy no devuelve la NP de hoy; con hasta mañana, sí
  const listar = z.rutas.find(([m, re]) => m === "POST" && re.test("listado_pedidos.php?enviado=1"))[2]
  const con = (hasta) => N.pedidosDeListado(listar({ cuerpo: `bus_fechad=${hoy}&bus_fechah=${hasta}&bus_deposito=116`, suc: "18" }).html).length
  assert.equal(con(hoy), 0)
  assert.equal(con("2026-11-21"), 1)
})

test("NP nueva con entrega HOY: si no aparece por el número, la búsqueda por la marca llega hasta mañana y la encuentra", async () => {
  // El listado por número no la trae (vacío): tiene que encontrarla por la marca entre las NP de hoy
  const z = zomatikNueva()
  z.rutas.unshift(["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc, nav }) => (/bus_numero=0001-00001176/.test(cuerpo) ? lst(suc, fx("listado-vacio.html")) : z.rutas.filter(([m, re]) => m === "POST" && re.test("listado_pedidos.php?enviado=1"))[1][2]({ cuerpo, suc, nav }))])
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva(), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.codigo, 157704)
  const busq = nav.llamadas.find((l) => l.m === "POST" && new URLSearchParams(l.cuerpo || "").get("bus_fechad"))
  assert.match(busq.cuerpo, /bus_fechad=2026-10-23&bus_fechah=2026-10-24&/)
})

test("NP de un proyecto: Grabar sin rechazo reconocible y la NP no aparece → revisar con el recorte de la respuesta", async () => {
  const pagina = `<html><head><script>function aviso(){ alert('Numero de comprobante existente'); }</script></head><body onload="aviso()">Pedidos</body></html>`
  const z = zomatik576({ grabar: () => resp(pagina, 200), aparece: false })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datos576(), opts({ hoy: "2026-11-16" }))
  assert.equal(r.estado, "revisar")
  assert.equal(r.grabado, true)
  assert.match(r.mensaje, /HTTP 200/)
  assert.match(r.recorte, /^HTTP 200 · sin redirigir · alert: Numero de comprobante existente · /)
  assert.match(r.recorte, /Pedidos/)
})

test("NP de un proyecto: lo que validar() del navegador no deja (fecha vacía) no se graba", async () => {
  const nav = navFalso(zomatik576().rutas)
  const r = await R.generarNp(nav, datos576({ fecha: "" }), opts({ hoy: "2026-11-16" }))
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /validación de Zomatik: fecha de entrega/)
  assert.equal(grabados(nav).length, 0)
})

test("formulario del MATERIAL real: lo que lee el robot y lo que controla validar()", () => {
  const f = N.camposFormulario(fx("material-576.html"), /frm_pedido/)
  assert.equal(f.campos.comprobante, "15")
  assert.equal(f.campos.numero, "0001-00000030") // el del proyecto: hay que pedir el de la NP
  assert.equal(f.campos.origen, "3")
  assert.deepEqual(N.noPasaValidar(f.campos), ["fecha de entrega \"\""])
  assert.deepEqual(N.noPasaValidar({ ...f.campos, fecha_entrega: "2026-11-16" }), [])
  assert.deepEqual(N.noPasaValidar({ ...f.campos, fecha_entrega: "2026-11-16", numero: "PRO 0001-00000030", idvendedor: "0" }), ["vendedor", 'número "PRO 0001-00000030"'])
})

test("select con varias opciones selected: vale la última, como el navegador", () => {
  const html = '<form name="frm_pedido" action="x"><select name="a"><option selected value="">--</option><option selected value="15">NP</option></select><select name="b"><option value="1">uno</option><option value="2">dos</option></select><select name="c"><option value="7" selected>siete</option><option value="8">ocho</option></select></form>'
  const f = N.camposFormulario(html, /frm_pedido/)
  assert.equal(f.campos.a, "15")
  assert.equal(f.campos.b, "1")
  assert.equal(f.campos.c, "7")
})

// ── Vaciar una NP grabada (cancelar / devolver el saldo) ──
// Real (28/10): la página de la NP abierta NO trae los renglones en el HTML: los carga después manage_pedidos.php.
const filaListado = (codigo, numero, total) => `<tr height="20"><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">2026-10-28</a></td><td bgcolor="#999999"></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">${numero}</a></td><td bgcolor="#999999"></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">OBRA PROPIA REBUCRET</a></td><td bgcolor="#999999"></td><td class="itemlistado" align="right"><a href="modificar_pedidos.php?codigo=${codigo}">${total}</a></td><td class="itemlistado"><b>PEN</b></td></tr>`
const listadoCon = (filas) => `<html><body><table><tr><td class="headerlistado">Fecha</td><td>Codigo</td><td>Cliente</td><td>Total</td><td>Estado</td></tr>${filas}</table></body></html>`

/**
 * Zomatik simulado para vaciar la NP 157704 (NP 0001-00001176). `enPagina`: la página trae los renglones (si no, los da
 * manage_pedidos.php sin fborrar, como al abrirla en el navegador). `quedaVacia`: si el Grabar de verdad la deja vacía.
 */
function zomatikVaciar({ marca = MARCA, quedaVacia = true, enPagina = false, totalAntes = "$ 176.500", detalleSinRenglones = false, totalDespues = "$ 0", detalleRaro = false } = {}) {
  const estado = { grabada: false, borrados: 0, cargas: [] }
  const vacia = () => estado.grabada && quedaVacia
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => npAbierta(157704, { marca, renglones: enPagina && !vacia() })],
      ["GET", /^manage_pedidos\.php\?.*fborrar=(5349424|5349423)/, () => ((estado.borrados += 1), resp(fx("detalle-vacio.html")))],
      // Sin fborrar: los renglones GRABADOS de la NP, como los carga la página (detalle real de la NP 157767, 28/10)
      ["GET", /^manage_pedidos\.php\?/, ({ ruta }) => (estado.cargas.push(ruta), resp(detalleRaro ? "<html><body>Error</body></html>" : fx(vacia() || detalleSinRenglones ? "detalle-vacio.html" : "detalle-np-abierta.html")))],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, () => ((estado.grabada = true), resp("", 302, "listado_pedidos.php"))],
      ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, listadoCon(filaListado(157704, "NP 0001-00001176", estado.grabada ? (quedaVacia ? totalDespues : totalAntes) : totalAntes)))],
    ],
  }
}
const vaciar = (nav, extra = {}) => R.vaciarNp(nav, { codigo: 157704, numero: "NP 0001-00001176", marca: MARCA, ...extra }, opts())

test("vaciar (real): la página no trae renglones → los carga como la página, borra con el tacho, graba vacío y comprueba", async () => {
  const z = zomatikVaciar()
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "vaciada", r.mensaje)
  assert.equal(z.estado.borrados, 1)
  // GetDatosOperacion de la NP abierta: pedidos=157704 (no 0) y el pedidos_unico de esa página
  assert.match(z.estado.cargas[0], /pedidos=157704/)
  assert.match(z.estado.cargas[0], /pedidos_unico=0425037001792599999/)
  const m = nav.llamadas.find((l) => /fborrar=5349424/.test(l.ruta))
  assert.match(m.ruta, /pedidos=157704/)
  assert.match(m.ruta, /fparam=5349424%2C176500.000%2C1.000%2C%7C%7C%7C/)
  const g = grabados(nav)[0]
  assert.equal(g.ruta, "grabar_pedidos.php?codigo=157704")
  assert.match(g.cuerpo, /name="fparam"\r\n\r\n\r\n/) // fparam vacío
  assert.doesNotMatch(g.cuerpo, /5349424/) // sin ningún campo del renglón viejo (revivirían el renglón)
  // después de grabar volvió a abrir la NP y a cargar sus renglones
  assert.ok(z.estado.cargas.length >= 2)
})

test("vaciar: la página trae el renglón (NP abierta con renglón) → igual borra, graba y comprueba", async () => {
  const z = zomatikVaciar({ enPagina: true })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "vaciada", r.mensaje)
  assert.equal(z.estado.borrados, 1)
  assert.doesNotMatch(grabados(nav)[0].cuerpo, /cantidad5349423/)
})

test("vaciar: fborrar respondió vacío y se grabó, pero la NP sigue con el renglón → 'revisar' con recorte, NUNCA 'vaciada'", async () => {
  const z = zomatikVaciar({ quedaVacia: false })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /no quedó vacía/)
  assert.doesNotMatch(r.mensaje, /\$|total|\d{3}\.\d{3}/)
  assert.deepEqual([r.totalAntes, r.totalDespues], [176500, 176500])
  assert.ok(r.recorte && /5349424/.test(r.recorte), "recorte del detalle que sigue con el renglón")
  assert.equal(grabados(nav).length, 1)
})

test("vaciar: no se pueden leer los renglones y el total no es 0 → 'revisar' sin tocar nada (el bug del 28/10)", async () => {
  const z = zomatikVaciar({ detalleSinRenglones: true })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "revisar")
  // sin montos en el mensaje (llega a la pantalla): el total va aparte, para Actividad y el mail
  assert.equal(r.mensaje, "El detalle de la NP no tiene renglones pero en Zomatik el total no es 0. No se tocó: revisala a mano.")
  assert.equal(r.totalAntes, 176500)
  assert.equal(nav.llamadas.filter((l) => /fborrar|^grabar_/.test(l.ruta)).length, 0)
})

test("vaciar: si ya estaba vacía en Zomatik (sin renglones y total 0) queda vaciada sin borrar ni grabar", async () => {
  const z = zomatikVaciar({ totalAntes: "$ 0", detalleSinRenglones: true })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "vaciada")
  assert.equal(nav.llamadas.filter((l) => /fborrar|^grabar_/.test(l.ruta)).length, 0)
})

test("vaciar: con costo 0 (total 0 aunque tenga renglones) no se da por vaciada si el detalle sigue con el renglón", async () => {
  const z = zomatikVaciar({ quedaVacia: false, totalAntes: "$ 0" })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(z.estado.borrados, 1, "total 0 no alcanza: tenía renglón y se borró")
  assert.equal(r.estado, "revisar")
})

test("vaciar: el detalle no cargó (no es la tabla) → 'revisar' sin tocar nada", async () => {
  const z = zomatikVaciar({ detalleRaro: true, totalAntes: "$ 0" })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "revisar")
  assert.match(r.mensaje, /No se pudo leer el detalle/)
  assert.equal(nav.llamadas.filter((l) => /fborrar|^grabar_/.test(l.ruta)).length, 0)
})

test("vaciar: la página abierta no es de esta NP (hidden pedidos distinto) → no se carga el detalle ni se borra", async () => {
  const z = zomatikVaciar()
  z.rutas.unshift(["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => { const r = npAbierta(157704, { renglones: false }); r.html = r.html.replace('name="pedidos" value="157704"', 'name="pedidos" value="157999"'); return r }])
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "error")
  assert.match(r.mensaje, /no es de esta NP/)
  assert.equal(nav.llamadas.filter((l) => /^manage_|^grabar_/.test(l.ruta)).length, 0)
})

test("detalle real de la NP abierta (157767): renglón, total #totalcosto y bloque de comprobantes", () => {
  const html = fx("detalle-np-abierta.html")
  assert.equal(N.esDetalle(html), true)
  assert.equal(N.totalDetalle(html), 176500)
  assert.equal(N.totalDetalle(fx("detalle-vacio.html")), 0)
  const rs = N.renglonesDetalle(html)
  assert.deepEqual(rs.map((r) => [r.codigo, r.codigoArticulo, r.cantidad, r.borrar]), [["5349424", "10090020", "1.000", "5349424"]])
  assert.equal(N.esDetalle("<html><body>Error</body></html>"), false)
})

test("vaciar: una NP sin la marca del sistema no se toca", async () => {
  const z = zomatikVaciar({ marca: "Cargada a mano por Fernando" })
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "revisar")
  assert.equal(nav.llamadas.filter((l) => /^manage_|^grabar_/.test(l.ruta)).length, 0)
})

test("vaciar: la página graba sobre otra NP (o una nueva) → no se graba nada; sin código o sin número → revisar", async () => {
  const z = zomatikVaciar()
  z.rutas.unshift(["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => { const r = npAbierta(157704, { renglones: false }); r.html = r.html.replace("grabar_pedidos.php?codigo=157704", "grabar_pedidos.php?codigo=0"); return r }])
  const nav = navFalso(z.rutas)
  const r = await vaciar(nav)
  assert.equal(r.estado, "error")
  assert.equal(nav.llamadas.filter((l) => /^manage_|^grabar_/.test(l.ruta)).length, 0)
  assert.equal((await R.vaciarNp(navFalso([]), { codigo: 0, numero: null, marca: MARCA }, opts())).estado, "revisar")
  assert.equal((await R.vaciarNp(navFalso([]), { codigo: 157704, numero: null, marca: MARCA }, opts())).estado, "revisar")
})

test("vaciar: corte de red → sigue 'vaciar' para el reintento", async () => {
  const z = zomatikVaciar()
  z.rutas.unshift(["POST", /^grabar_pedidos/, () => { throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" }) }])
  const r = await vaciar(navFalso(z.rutas))
  assert.equal(r.estado, "vaciar")
})

test("montoListado: formato del listado", () => {
  assert.equal(N.montoListado("$ 14.326.400"), 14326400)
  assert.equal(N.montoListado("$ 176.500,50"), 176500.5)
  assert.equal(N.montoListado("$ 0"), 0)
  assert.equal(N.montoListado("$ 950"), 950)
  assert.equal(N.montoListado(""), null)
})

// ── Planificación (sección 25): una NP puede servir a varios pedidos; cancelar no vacía; reprogramar usa el saldo ──
const ped = (extra = {}) => ({ id: PEDIDO, status: "scheduled", quantity_m3: 24, plant_id: "can", client_id: "c1", formula_id: "f1", fecha: HOY, np_tipo: "nueva", ...extra })
const np = (extra = {}) => ({ id: "np1", n: 1, estado: "ok", tipo: "nueva", m3: 24, numero: "NP 0001-00001176", formula_id: "f1", plant_id: "can", client_id: "c1", fecha: HOY, ...extra })
/** Un uso activo del pedido: reserva `m3` de la NP; `libre` = lo que le queda libre a la NP. */
const uso = (extra = {}, npExtra = {}) => ({ uso_id: `u-${npExtra.id || "np1"}`, m3: 24, libre: 0, ...extra, np: np(npExtra) })
const VACIO = { crear: [], usar: [], ajustar: [], desvincular: [], mover_fecha: [], anular: [], revisar: [], editar: [], avisos: [] }

test("plan: pedido nuevo → una NP por los m³ del pedido", () => {
  assert.deepEqual(N.planificarNp(ped(), []).crear, [{ n: 1, tipo: "nueva", m3: 24, proyecto_codigo: null, es_adicional: false }])
  assert.deepEqual(N.planificarNp(ped({ np_tipo: "proyecto", proyecto_codigo: 576 }), []).crear, [{ n: 1, tipo: "proyecto", m3: 24, proyecto_codigo: 576, es_adicional: false }])
})

test("plan: con NP ok y los mismos m³ no se hace nada (una sola NP por pedido y día)", () => {
  assert.deepEqual(N.planificarNp(ped(), [uso()]), VACIO)
})

test("plan: pedido que se agranda → primero lo libre de su NP, después NP adicional por la diferencia", () => {
  const p = N.planificarNp(ped({ quantity_m3: 32 }), [uso()])
  assert.deepEqual(p.crear, [{ n: 2, tipo: "nueva", m3: 8, proyecto_codigo: null, es_adicional: true }])
  // su NP tenía 5 m³ libres (se había achicado antes): crece hasta ahí y el resto va adicional
  const q = N.planificarNp(ped({ quantity_m3: 32 }), [uso({ m3: 24, libre: 5 })])
  assert.deepEqual(q.ajustar, [{ uso_id: "u-np1", m3: 29 }])
  assert.deepEqual(q.crear, [{ n: 2, tipo: "nueva", m3: 3, proyecto_codigo: null, es_adicional: true }])
})

test("plan: pedido que se achica → reserva menos de la NP y lo que sobra queda de saldo", () => {
  const p = N.planificarNp(ped({ quantity_m3: 16 }), [uso()])
  assert.deepEqual(p.ajustar, [{ uso_id: "u-np1", m3: 16 }])
  assert.equal(p.crear.length + p.anular.length + p.desvincular.length, 0)
  assert.match(p.avisos[0], /sobran 8 m³/)
})

test("plan: cancelado → la NP grabada NO se vacía (queda pendiente en Programación); lo que no llegó, se anula", () => {
  const p = N.planificarNp(ped({ status: "cancelled" }), [
    uso(), uso({}, { id: "np2", n: 2, estado: "pendiente" }), uso({}, { id: "np3", n: 3, estado: "error" }), uso({}, { id: "np4", n: 4, estado: "generando" }),
  ])
  assert.deepEqual(p.anular, ["np2", "np3"])
  assert.equal(p.desvincular.length + p.ajustar.length + p.crear.length, 0)
  assert.match(p.avisos[0], /queda pendiente en Programación/)
})

test("plan: lo que no llegó a Zomatik se rehace si cambió el pedido; si no cambió, se deja", () => {
  assert.deepEqual(N.planificarNp(ped(), [uso({}, { estado: "pendiente" })]), VACIO)
  const p = N.planificarNp(ped({ quantity_m3: 30, formula_id: "f2" }), [uso({}, { estado: "error" })], 1)
  assert.deepEqual(p.anular, ["np1"])
  assert.deepEqual(p.crear, [{ n: 2, tipo: "nueva", m3: 30, proyecto_codigo: null, es_adicional: false }])
})

test("plan: contra el proyecto con tope → lo que queda al proyecto y el resto en una NP nueva (20.4)", () => {
  const p = N.planificarNp(ped({ np_tipo: "proyecto", proyecto_codigo: 576, proyecto_tope_m3: 18 }), [])
  assert.deepEqual(p.crear, [
    { n: 1, tipo: "proyecto", m3: 18, proyecto_codigo: 576, es_adicional: false },
    { n: 2, tipo: "nueva", m3: 6, proyecto_codigo: null, es_adicional: false },
  ])
})

test("plan: cambió la fórmula o el cliente → la NP vieja no se toca (queda con saldo) y se genera una nueva", () => {
  const p = N.planificarNp(ped({ formula_id: "f2" }), [uso()], 1)
  assert.deepEqual(p.desvincular, [{ uso_id: "u-np1", motivo: "el pedido cambió de fórmula" }])
  assert.deepEqual(p.crear, [{ n: 2, tipo: "nueva", m3: 24, proyecto_codigo: null, es_adicional: false }])
  assert.match(p.avisos[0], /no se toca/)
})

test("plan: cambió la fecha → mover la NP, dejarla (queda con saldo) o, sin respuesta, solo avisar", () => {
  const otra = "2026-10-27"
  const mover = N.planificarNp(ped({ fecha: otra, mover_fecha: true }), [uso()])
  assert.deepEqual(mover.mover_fecha, ["np1"])
  assert.equal(mover.crear.length, 0)
  const dejar = N.planificarNp(ped({ fecha: otra, mover_fecha: false }), [uso()], 1)
  assert.equal(dejar.desvincular.length, 1)
  assert.equal(dejar.crear[0].m3, 24)
  const nada = N.planificarNp(ped({ fecha: otra }), [uso()])
  assert.equal(nada.desvincular.length + nada.crear.length + nada.mover_fecha.length, 0)
  assert.match(nada.avisos[0], /falta decidir si se mueve/)
})

test("plan: reprogramar = usar el saldo de una NP; si el pedido es más grande, el resto en una NP nueva", () => {
  const p = N.planificarNp(ped({ np_tipo: "saldo", saldo_np: { id: "npS", libre: 20 } }), [], 0)
  assert.deepEqual(p.usar, [{ np_id: "npS", m3: 20 }])
  assert.deepEqual(p.crear, [{ n: 1, tipo: "nueva", m3: 4, proyecto_codigo: null, es_adicional: true }])
  // una NP más grande que lo del día: el pedido toma solo una parte
  const q = N.planificarNp(ped({ quantity_m3: 8, np_tipo: "saldo", saldo_np: { id: "npS", libre: 20 } }), [])
  assert.deepEqual(q.usar, [{ np_id: "npS", m3: 8 }])
  assert.equal(q.crear.length, 0)
})

test("plan: NP con saldo de un proyecto que no alcanza: el resto contra el mismo proyecto, sin tope (02/12)", () => {
  const SP = { np_id: "npS", codigo: 576 }
  const p = N.planificarNp(ped({ np_tipo: "saldo", saldo_np: { id: "npS", libre: 20 }, saldo_proyecto: SP }), [], 0)
  assert.deepEqual(p.usar, [{ np_id: "npS", m3: 20 }])
  assert.deepEqual(p.crear, [{ n: 1, tipo: "proyecto", m3: 4, proyecto_codigo: 576, es_adicional: true }])
  // Un tope que haya quedado de antes no cuenta con NP con saldo
  const t = N.planificarNp(ped({ np_tipo: "saldo", saldo_np: { id: "npS", libre: 20 }, saldo_proyecto: SP, proyecto_tope_m3: 1 }), [], 0)
  assert.deepEqual(t.crear, [{ n: 1, tipo: "proyecto", m3: 4, proyecto_codigo: 576, es_adicional: true }])
  // Ya usada (otra pasada) y el pedido se agranda: el resto también contra el proyecto
  const usada = uso({ m3: 24, libre: 0 }, { id: "npS", tipo: "proyecto", proyecto_codigo: 576, estado: "ok" })
  const g = N.planificarNp(ped({ quantity_m3: 30, np_tipo: "saldo", saldo_proyecto: SP }), [usada], 1)
  assert.deepEqual(g.crear, [{ n: 2, tipo: "proyecto", m3: 6, proyecto_codigo: 576, es_adicional: true }])
  // saldo_proyecto sin «NP con saldo» no cambia nada
  const n = N.planificarNp(ped({ np_tipo: "nueva", saldo_proyecto: SP }), [], 0)
  assert.deepEqual(n.crear, [{ n: 1, tipo: "nueva", m3: 24, proyecto_codigo: null, es_adicional: false }])
})

test("plan: NP con saldo de proyecto desvinculada (cambió la fórmula o la fecha sin mover): el resto, NP nueva como antes", () => {
  const SP = { np_id: "npS", codigo: 576 }
  const usada = (extra = {}) => uso({ m3: 24, libre: 0 }, { id: "npS", tipo: "proyecto", proyecto_codigo: 576, estado: "ok", ...extra })
  const f = N.planificarNp(ped({ formula_id: "f2", np_tipo: "saldo", saldo_proyecto: SP }), [usada()], 1)
  assert.equal(f.desvincular.length, 1)
  assert.deepEqual(f.crear, [{ n: 2, tipo: "nueva", m3: 24, proyecto_codigo: null, es_adicional: false }])
  const d = N.planificarNp(ped({ fecha: "2026-12-31", mover_fecha: false, np_tipo: "saldo", saldo_proyecto: SP }), [usada()], 1)
  assert.equal(d.desvincular.length, 1)
  assert.ok(d.crear.every((c) => c.tipo === "nueva"))
  // Otra NP del pedido (no la elegida) no cuenta
  const o = N.planificarNp(ped({ quantity_m3: 30, np_tipo: "saldo", saldo_proyecto: SP }), [usada({ id: "otra" })], 1)
  assert.ok(o.crear.every((c) => c.tipo === "nueva"))
})

test("saldoProyectoEnUso: solo si la NP sigue entre los usos o se usa en este plan", () => {
  const SP = { np_id: "npS", codigo: 576 }
  assert.equal(N.saldoProyectoEnUso(SP, ["npS"], []), 576)
  assert.equal(N.saldoProyectoEnUso(SP, [], ["npS"]), 576)
  assert.equal(N.saldoProyectoEnUso(SP, ["otra"], []), null)
  assert.equal(N.saldoProyectoEnUso(null, ["npS"], []), null)
})

test("plan: una NP que se cortó al grabar no se rehace ni se anula a ciegas", () => {
  const p = N.planificarNp(ped({ quantity_m3: 30 }), [uso({}, { estado: "pendiente", paso: "grabar_cortado" })])
  assert.deepEqual(p.anular, [])
  assert.deepEqual(p.crear, [{ n: 2, tipo: "nueva", m3: 6, proyecto_codigo: null, es_adicional: true }])
  const c = N.planificarNp(ped({ status: "cancelled" }), [uso({}, { estado: "pendiente", paso: "grabar" }), uso({}, { id: "np2", n: 2, estado: "error", paso: "lista" })])
  assert.deepEqual(c.revisar, ["np1"])
  assert.deepEqual(c.anular, ["np2"])
})

test("plan: completo → nada", () => {
  assert.deepEqual(N.planificarNp(ped({ status: "completed" }), [uso()]), VACIO)
})

// ── Editar la NP cuando el pedido cambia de m³ (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md, 3.3 y 9) ──
/** Cordones: NP 0001-00001194 por 8, editable (la decide el servidor con npEditable). */
const ed = (extra = {}, npExtra = {}) => uso({ m3: 8, editable: true, edicion: null, ...extra }, { m3: 8, numero: "NP 0001-00001194", ...npExtra })
const fija = (m3_uso_objetivo) => ({ id: "e1", estado: "generando", m3_uso_objetivo, fija: true })

test("editar: crece 8 → 9 con la NP editable → editar 9, sin NP adicional", () => {
  const p = N.planificarNp(ped({ quantity_m3: 9 }), [ed()])
  assert.deepEqual(p.editar, [{ uso_id: "u-np1", np_id: "np1", m3_uso: 9 }])
  assert.deepEqual([p.crear, p.ajustar, p.avisos], [[], [], []])
})

test("editar: crece con la NP no editable (traída, proyecto, compartida, con factura, llave apagada) → NP adicional como hoy", () => {
  for (const u of [ed({ editable: false }), ed({ editable: undefined }), ed({ editable: false }, { tipo: "proyecto", proyecto_codigo: 576 })]) {
    const p = N.planificarNp(ped({ quantity_m3: 9 }), [u])
    assert.deepEqual(p.editar, [])
    assert.deepEqual(p.crear, [{ n: 2, tipo: "nueva", m3: 1, proyecto_codigo: null, es_adicional: true }])
  }
})

test("editar: achica 9 → 6 editable → editar 6 y SIN ajustar (la reserva baja cuando Zomatik confirma); no editable → ajustar como hoy", () => {
  const p = N.planificarNp(ped({ quantity_m3: 6 }), [ed({ m3: 9 }, { m3: 9 })])
  assert.deepEqual(p.editar, [{ uso_id: "u-np1", np_id: "np1", m3_uso: 6 }])
  assert.deepEqual([p.ajustar, p.avisos], [[], []])
  const q = N.planificarNp(ped({ quantity_m3: 6 }), [ed({ m3: 9, editable: false }, { m3: 9 })])
  assert.deepEqual(q.ajustar, [{ uso_id: "u-np1", m3: 6 }])
  assert.deepEqual(q.editar, [])
  assert.match(q.avisos[0], /sobran 3 m³/)
})

test("editar: con una edición fija (el robot la está trabajando) y el pedido pide más → ni NP adicional ni editar, con el aviso", () => {
  const p = N.planificarNp(ped({ quantity_m3: 10 }), [ed({ edicion: fija(9) })])
  assert.deepEqual([p.crear, p.editar], [[], []])
  assert.deepEqual(p.avisos, ["La NP se está actualizando: el cambio a 10 m³ va después."])
  // la fija ya va a lo que pide el pedido: nada, sin aviso
  assert.deepEqual(N.planificarNp(ped({ quantity_m3: 9 }), [ed({ edicion: fija(9) })]), VACIO)
})

test("editar: pasada sin cambios con una edición pendiente (la reserva todavía en 8) → editar con el mismo valor", () => {
  const pend = { id: "e1", estado: "pendiente", m3_uso_objetivo: 9, fija: false }
  assert.deepEqual(N.planificarNp(ped({ quantity_m3: 9 }), [ed({ edicion: pend })]).editar, [{ uso_id: "u-np1", np_id: "np1", m3_uso: 9 }])
  // y con los m³ de siempre no hay nada que editar (prender la llave no edita nada solo)
  assert.deepEqual(N.planificarNp(ped({ quantity_m3: 8 }), [ed()]), VACIO)
})

test("editar: fecha + m³ → 'Sí, mover' mueve y edita la misma NP; 'No' la desvincula y va una NP nueva por el total", () => {
  const otra = "2026-10-24"
  const si = N.planificarNp(ped({ quantity_m3: 9, fecha: otra, mover_fecha: true }), [ed()])
  assert.deepEqual([si.mover_fecha, si.editar], [["np1"], [{ uso_id: "u-np1", np_id: "np1", m3_uso: 9 }]])
  const no = N.planificarNp(ped({ quantity_m3: 9, fecha: otra, mover_fecha: false }), [ed()], 1)
  assert.deepEqual(no.desvincular.map((d) => d.uso_id), ["u-np1"])
  assert.deepEqual(no.editar, [])
  assert.deepEqual(no.crear, [{ n: 2, tipo: "nueva", m3: 9, proyecto_codigo: null, es_adicional: false }])
})

test("editar: proyecto con tope 20 + NP nueva 5, crece a 27 → edita la nueva (7); sin tope → adicional de proyecto", () => {
  const usos = [
    uso({ uso_id: "u-p", m3: 20, editable: false }, { id: "npP", n: 1, tipo: "proyecto", proyecto_codigo: 576, m3: 20 }),
    uso({ uso_id: "u-n", m3: 5, editable: true }, { id: "npN", n: 2, m3: 5 }),
  ]
  const p = N.planificarNp(ped({ quantity_m3: 27, np_tipo: "proyecto", proyecto_codigo: 576, proyecto_tope_m3: 20 }), usos)
  assert.deepEqual([p.editar, p.crear], [[{ uso_id: "u-n", np_id: "npN", m3_uso: 7 }], []])
  const q = N.planificarNp(ped({ quantity_m3: 22, np_tipo: "proyecto", proyecto_codigo: 576 }), [usos[0]])
  assert.deepEqual(q.crear, [{ n: 2, tipo: "proyecto", m3: 2, proyecto_codigo: 576, es_adicional: true }])
})

test("editar: Cordones con 1194 (8) + adicional 1197 (1) → crece a 10: edita la última editable (1197 → 2); achica a 8: la 1197 queda en 0 → ajustar 0", () => {
  const usos = [
    ed({ uso_id: "u-1194" }, { id: "np1194", n: 1 }),
    ed({ uso_id: "u-1197", m3: 1 }, { id: "np1197", n: 2, m3: 1, numero: "NP 0001-00001197" }),
  ]
  const p = N.planificarNp(ped({ quantity_m3: 10 }), usos)
  assert.deepEqual([p.editar, p.crear], [[{ uso_id: "u-1197", np_id: "np1197", m3_uso: 2 }], []])
  const q = N.planificarNp(ped({ quantity_m3: 8 }), usos)
  assert.deepEqual([q.ajustar, q.editar], [[{ uso_id: "u-1197", m3: 0 }], []])
  // "Traer NP" 5 (no editable) + NP nueva 3, crece a 10 → la nueva pasa a 5
  const t = N.planificarNp(ped({ quantity_m3: 10 }), [ed({ uso_id: "u-t", m3: 5, editable: false }, { id: "npT", m3: 5 }), ed({ uso_id: "u-n", m3: 3 }, { id: "npN", n: 2, m3: 3 })])
  assert.deepEqual(t.editar, [{ uso_id: "u-n", np_id: "npN", m3_uso: 5 }])
})

test("editar: primero lo libre de la NP (como hoy) y el resto editando la misma NP", () => {
  const p = N.planificarNp(ped({ quantity_m3: 12 }), [ed({ libre: 2 }, { m3: 10 })])
  assert.deepEqual(p.ajustar, [{ uso_id: "u-np1", m3: 10 }])
  assert.deepEqual(p.editar, [{ uso_id: "u-np1", np_id: "np1", m3_uso: 12 }])
  // si lo libre alcanza, no se edita
  assert.deepEqual(N.planificarNp(ped({ quantity_m3: 9 }), [ed({ libre: 2 }, { m3: 10 })]).editar, [])
})

test("editar, lista cerrada: con la llave de la edición el navegador sigue atado a UNA NP y sin links de acción", () => {
  const COD = 157704
  for (const [m, r] of [
    ["GET", "remitir_ordenfabricacion.php?codigo=1"], ["GET", "set_entregaaprobada.php?codigo=157704"], ["GET", "borrar_pedidos.php?codigo=157704"], ["GET", "generar_remito.php?pedido=157704"],
    ["POST", "_autorizarpedido.php?orden=fechaord%20desc,%20codigo%20desc&torden="], ["GET", "manage_pedidos.php?pedidos=157704&pedidos_unico=1&fborrar=5349424"],
    ["POST", "grabar_pedidos.php?codigo=0"], ["POST", "grabar_pedidos.php?codigo=157705"], ["GET", "modificar_pedidos.php?codigo=157705"],
  ]) assert.equal(W.rutaEscrituraAjuste(r, m, COD), false, `${m} ${r}`)
  assert.equal(W.rutaEscrituraAjuste("grabar_pedidos.php?codigo=157704", "POST", COD), true)
})

test("agregar el bombeo (2026-12-15, prueba 3), lista cerrada: farticulo solo con la lista de la edición, uno, de ESTA NP; sin la lista, nunca", () => {
  const COD = 157704
  const A = 1000099003, B = 1000099004
  const m = (extra) => `manage_pedidos.php?pedidos=${COD}&fcomprobante=15&fcuit=1&pedidos_unico=0425037001792599999&fdeposito=116&fproyecto=0&fcliente=15893&facopio=&forigen=1&fparam=5349424,176500.000,15.000,|||${extra}&flista=10247&rnd=7`
  // con agregar = [A]
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}`), "GET", COD, [A]), true)
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${B}`), "GET", COD, [A]), false, "otro artículo")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}&farticulo=${A}`), "GET", COD, [A]), false, "dos farticulo")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}&FARTICULO=${A}`), "GET", COD, [A]), false, "dos farticulo (mayúsculas)")
  assert.equal(W.rutaEscrituraAjuste(m(`&f%61rticulo=${A}&farticulo=${A}`), "GET", COD, [A]), false, "dos farticulo (codificado)")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}&fborrar=5349424`), "GET", COD, [A]), false, "con fborrar")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}&f%62orrar=5349424`), "GET", COD, [A]), false, "con fborrar codificado")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}`).replace(`pedidos=${COD}`, "pedidos=157705"), "GET", COD, [A]), false, "pedidos de otra NP")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}&codigo=1`), "GET", COD, [A]), false, "con codigo=")
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}`), "POST", COD, [A]), false, "por POST")
  assert.equal(W.rutaEscrituraAjuste(`grabar_pedidos.php?codigo=${COD}&farticulo=${A}`, "POST", COD, [A]), false, "en el Grabar")
  assert.equal(W.rutaEscrituraAjuste(`modificar_pedidos.php?codigo=${COD}&farticulo=${A}`, "GET", COD, [A]), false, "en otra ruta")
  assert.equal(W.rutaEscrituraAjuste(m("&farticulo=abc"), "GET", COD, [A]), false, "no numérico")
  // sin agregar (el ajuste al finalizar o una edición sin bombeo para agregar): como hoy
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}`), "GET", COD), false)
  assert.equal(W.rutaEscrituraAjuste(m(`&farticulo=${A}`), "GET", COD, []), false)
  assert.equal(W.rutaEscrituraAjuste(m(""), "GET", COD), true, "el detalle de siempre")
  // la lista no habilita links de acción ni otra NP
  for (const [mm, r] of [["GET", "borrar_pedidos.php?codigo=157704"], ["POST", "_autorizarpedido.php?orden=fechaord%20desc,%20codigo%20desc&torden="], ["GET", "modificar_pedidos.php?codigo=157705"]])
    assert.equal(W.rutaEscrituraAjuste(r, mm, COD, [A]), false, `${mm} ${r}`)
  // claves con corchetes (PHP toma `x[]` como `x`), codificadas o no, con o sin la lista: nunca
  for (const extra of [
    "&fborrar[]=5", "&fborrar%5B%5D=5", "&FBORRAR[]=5", "&faccion[]=2", "&fitems[]=1", "&fautorizar[0]=1", "&borrar[x]=1", "&codigo[]=1",
    "&farticulo[]=999", `&farticulo[]=999&farticulo=${A}`, `&farticulo%5B%5D=999&farticulo=${A}`, `&farticulo[0]=${A}`,
    "&pedidos[]=999", "&pedidos%5B%5D=999", "&pedidos=999", "&f.borrar=5", "&f%20borrar=5",
  ]) {
    assert.equal(W.rutaEscrituraAjuste(m(extra), "GET", COD, [A]), false, `con la lista: ${extra}`)
    assert.equal(W.rutaEscrituraAjuste(m(extra), "GET", COD), false, `sin la lista: ${extra}`)
  }
  assert.equal(W.rutaEscrituraAjuste(`manage_pedidos.php?pedidos[]=${COD}&pedidos_unico=1`, "GET", COD), false)
  assert.equal(W.rutaEscrituraAjuste(`grabar_pedidos.php?codigo=${COD}&farticulo[]=${A}`, "POST", COD, [A]), false)
})

test("agregar el bombeo (C3): autorizar en el turno, atado a ESA NP: abrirla y autorizar=<esa NP>; nada más", () => {
  const COD = 157704
  const AUT = "_autorizarpedido.php?orden=fechaord%20desc,%20codigo%20desc&torden="
  assert.equal(W.rutaAutorizarNp(`modificar_pedidos.php?codigo=${COD}`, "GET", COD), true)
  assert.equal(W.rutaAutorizarNp(AUT, "POST", COD), true)
  for (const [mm, r] of [
    ["GET", "modificar_pedidos.php?codigo=157705"], ["GET", "modificar_pedidos.php"], ["POST", `grabar_pedidos.php?codigo=${COD}`], ["GET", AUT],
    ["GET", `manage_pedidos.php?pedidos=${COD}&pedidos_unico=1`], ["GET", `borrar_pedidos.php?codigo=${COD}`], ["GET", `set_entregaaprobada.php?codigo=${COD}`],
    ["POST", "listado_pedidos.php?enviado=1"], ["GET", `remitir_ordenfabricacion.php?codigo=${COD}`],
  ]) assert.equal(W.rutaAutorizarNp(r, mm, COD), false, `${mm} ${r}`)
  assert.equal(W.rutaAutorizarNp(AUT, "POST", 0), false)
  // el listado y la sucursal salen por la lectura de siempre
  assert.equal(W.rutaPermitida("listado_pedidos.php?enviado=1", "POST"), true)
  // el cuerpo: solo esa NP
  assert.equal(W.cuerpoAutorizarEsta(`autorizar=${COD}`, COD), true)
  assert.equal(W.cuerpoAutorizarEsta("autorizar=157705", COD), false)
  assert.equal(W.cuerpoAutorizarEsta(`autorizar=${COD}&autorizar=157705`, COD), false)
  assert.equal(W.cuerpoAutorizarEsta(`autorizar=${COD}`, 0), false)
})

// ── Saldo de una NP ──
test("saldo: lo despachado se reparte entre las NP del pedido; cancelado libera lo no despachado", () => {
  const u = (id, np_id, m3, activo, status, desp, created_at = "2026-10-20T10:00:00Z", pid = "p1") => ({ id, np_id, m3, activo, created_at, pedido: { id: pid, status, dispatched_m3: desp } })
  // pedido activo que usa 24 de una NP de 40: libre 16
  assert.deepEqual(N.saldoNp({ id: "A", m3: 40 }, [u("1", "A", 24, true, "scheduled", 0)]), { libre: 16, comprometido: 24, conPedidoActivo: true })
  // cancelado con 8 despachados: compromete 8, libre 32, sin pedido activo → va a "NP con saldo"
  const s = N.saldoNp({ id: "A", m3: 40 }, [u("1", "A", 24, true, "cancelled", 8)])
  assert.deepEqual(s, { libre: 32, comprometido: 8, conPedidoActivo: false })
  assert.equal(N.npConSaldo({ estado: "ok", saldo_decision: null }, s), true)
  assert.equal(N.npConSaldo({ estado: "ok", saldo_decision: "cerrada" }, s), false)
  // pedido con dos NP: 30 despachados → 24 a la primera, 6 a la segunda
  const m = N.despachadoPorUso([{ id: "1", m3: 24, created_at: "2026-10-20T10:00:00Z" }, { id: "2", m3: 8, created_at: "2026-10-20T11:00:00Z" }], 30)
  assert.deepEqual([m.get("1"), m.get("2")], [24, 6])
  // pedido borrado: no compromete nada
  assert.equal(N.saldoNp({ id: "A", m3: 10 }, [{ id: "9", np_id: "A", m3: 10, activo: true, created_at: "x", pedido: null }]).libre, 10)
})

// ── Despacho: llave, modo aviso y modo duro ──
test("modo: apagado por defecto, aviso las 2 semanas y después duro", () => {
  assert.equal(N.modoNp(null, HOY), "apagado")
  assert.equal(N.modoNp({ zomatik_np_activo: false }, HOY), "apagado")
  assert.equal(N.modoNp({ zomatik_np_activo: true, exigir_np: "aviso", aviso_hasta: "2026-11-06" }, HOY), "aviso")
  assert.equal(N.modoNp({ zomatik_np_activo: true, exigir_np: "aviso", aviso_hasta: "2026-11-06" }, "2026-11-06"), "aviso")
  assert.equal(N.modoNp({ zomatik_np_activo: true, exigir_np: "aviso", aviso_hasta: "2026-11-06" }, "2026-11-07"), "duro")
  assert.equal(N.modoNp({ zomatik_np_activo: true, exigir_np: "duro" }, HOY), "duro")
})

test("control del despacho: NP pendiente en rojo; en duro frena; excepción gerencial; pedidos de antes de la llave no", () => {
  const sinNp = [{ estado: "pendiente" }]
  assert.deepEqual(N.controlDespacho({ modo: "apagado", entra: true, nps: sinNp, excepcion: false }), { bloquea: false, aviso: null })
  assert.deepEqual(N.controlDespacho({ modo: "aviso", entra: true, nps: sinNp, excepcion: false }), { bloquea: false, aviso: "NP pendiente: avisale a Programación" })
  assert.equal(N.controlDespacho({ modo: "duro", entra: true, nps: sinNp, excepcion: false }).bloquea, true)
  assert.equal(N.controlDespacho({ modo: "duro", entra: true, nps: [], excepcion: false }).bloquea, true)
  assert.equal(N.controlDespacho({ modo: "duro", entra: true, nps: sinNp, excepcion: true }).bloquea, false)
  assert.equal(N.controlDespacho({ modo: "duro", entra: true, nps: [{ estado: "ok" }], excepcion: false }).aviso, null)
  assert.equal(N.controlDespacho({ modo: "duro", entra: false, nps: [], excepcion: false }).bloquea, false)
  const planta = { zomatik_np_activo: true, zomatik_np_desde: "2026-10-23T10:00:00.000Z" }
  assert.equal(N.pedidoConNp(planta, "2026-10-22T09:00:00.000Z"), false)
  assert.equal(N.pedidoConNp(planta, "2026-10-23T11:00:00.000Z"), true)
  assert.equal(N.pedidoConNp({ zomatik_np_activo: false }, "2026-10-23T11:00:00.000Z"), false)
})

// ── Lista cerrada: el grupo de la NP aparte ──
test("lista cerrada: el grupo de la NP permite solo lo de la sección 23 y la lectura sigue sin escribir", () => {
  for (const [r, m] of [
    ["modificar_pedidos.php", "GET"], ["modificar_pedidos.php?proyecto=576&tipo=1", "GET"], ["modificar_pedidos.php?codigo=157702", "GET"],
    ["traerdatossecundarios.php?fcliente=15893&rnd=7", "GET"], ["_getnumerofactura.php?fcomprobante=15&rnd=7", "GET"], ["_getnumerofactura.php?fcomprobante=16", "GET"],
    ["listado_listas.php", "GET"], ["manage_pedidos.php?pedidos=0&pedidos_unico=0425&fborrar=9001", "GET"], ["grabar_pedidos.php?codigo=0", "POST"], ["grabar_pedidos.php?codigo=157702", "POST"],
  ])
    assert.equal(W.rutaEscrituraNp(r, m), true, `${m} ${r}`)
  for (const [r, m] of [
    ["grabar_clientes.php?codigo=0", "POST"], ["grabar_remitos.php?codigo=0", "POST"], ["grabar_pedidos.php?codigo=0", "GET"], ["grabar_ordenfabricacion.php?codigo=0", "POST"],
    ["_getnumerofactura.php?fcomprobante=7", "GET"], ["manage_pedidos.php?pedidos_unico=1&fautorizar=3", "GET"], ["manage_pedidos.php?pedidos_unico=1&faccion=3&fitems=1", "GET"],
    ["manage_pedidos.php?fcliente=1", "GET"], ["manage_remitos.php?pedidos_unico=1", "GET"], ["modificar_remitos.php?pedido=1", "GET"], ["set_pedidos_destacado.php?codigo=1", "GET"],
    ["grabar_liberarcomprobante.php", "POST"], ["modificar_pedidosdevolucion.php?pedido=1", "GET"], ["modificar_pedidos.php?codigo=1&borrar=1", "GET"],
  ])
    assert.equal(W.rutaEscrituraNp(r, m), false, `${m} ${r}`)
  // la lectura (Z0) sigue rechazando lo de la NP
  for (const r of ["grabar_pedidos.php?codigo=0", "manage_pedidos.php?pedidos_unico=1", "_getnumerofactura.php?fcomprobante=15", "modificar_pedidos.php"]) assert.equal(W.rutaPermitida(r, "GET") || W.rutaPermitida(r, "POST"), false, r)
})

// ── Lecturas de páginas ──
test("lecturas: formulario crudo, datos del cliente, listas, alert() suelto y marca tolerante", () => {
  const f = N.camposFormulario(fx("alta.html"), /frm_pedido/)
  assert.equal(f.action, "grabar_pedidos.php?codigo=0")
  assert.equal(f.campos.deposito, "104") // PILAR por defecto (hay que cambiarlo)
  assert.equal(f.campos.origen, undefined) // ningún radio tildado
  assert.deepEqual(N.faltanCampos(f.campos), [])
  const d = N.datosSecundarios(fx("secundarios.txt"))
  assert.equal(d.idvendedor, "100")
  assert.equal(d.razon_social, "OBRA PROPIA REBUCRET")
  assert.equal(d.tipo_iva, "3")
  const l = N.listaActiva(N.listasDeListado(fx("listas.html")), "16")
  assert.equal(l.lista.codigo, 10243)
  assert.deepEqual(N.alertasDe(fx("alta.html")), []) // los alert dentro de funciones no cuentan
  assert.deepEqual(N.alertasDe(fx("grabar-alert.html")), ["* Vendedor debe ser completado"])
  // la marca nueva ("-") encuentra también las NP ya grabadas con la vieja ("·", "Â·" o "�" como quedó en Zomatik)
  for (const t of ["Sistema Rebucret · pedido 1a2b3c4d · NP 1", "Sistema Rebucret Â· pedido 1a2b3c4d Â· NP 1", "Sistema Rebucret \ufffd pedido 1a2b3c4d \ufffd NP 1", "Barrio - Sistema Rebucret - pedido 1a2b3c4d - NP 1", "Sistema Rebucret ? pedido 1a2b3c4d ? NP 1"])
    assert.equal(N.tieneMarca(t, MARCA), true, t)
  // y la vieja (guardada en zomatik_np.marca de las NP de antes) encuentra la que quedó con "�"
  assert.equal(N.tieneMarca("Sistema Rebucret \ufffd pedido 1a2b3c4d \ufffd NP 2", "Sistema Rebucret · pedido 1a2b3c4d · NP 2"), true)
  assert.equal(N.tieneMarca("Sistema Rebucret - pedido 1a2b3c4d - NP 11", MARCA), false)
  assert.equal(N.encodeLatin1("a·b c"), "a%B7b%20c")
  assert.equal(N.numeroZomatik("823,4"), 823.4)
  assert.equal(N.numeroZomatik("1.234,5"), 1234.5)
  const ps = N.pedidosDeListado(fx("listado-hoy-rebucret.html"))
  assert.deepEqual(ps.map((p) => [p.codigo, p.numero, p.cliente, p.estado]), [[157706, "NP 0001-00001177", "OTRO CLIENTE SA", "PEN"], [157704, "NP 0001-00001176", "OBRA PROPIA REBUCRET", "PEN"]])
})

// ── Lista de precios (28/10): una sola activa sirve para NP y NP2 ──
const fila = (codigo, nombre, desde, estado) => `<tr height="20"><td class="itemlistado"><a href="modificar_listas.php?codigo=${codigo}">${nombre}</a></td><td bgcolor="#999999"></td><td><a href="modificar_listas.php?codigo=${codigo}">${desde}</a></td><td bgcolor="#999999"></td><td><a href="modificar_listas.php?codigo=${codigo}">${estado}</a></td></tr>`
const listado = (...filas) => `<html><body><table><tr><td class="headerlistado">Nombre</td><td>V.Desde</td><td>Estado</td></tr>${filas.join("")}</table></body></html>`

test("lista: el listado real del 28/10 (una sola activa, sin 'en 1' ni 'en 2') sirve para la NP y la NP2", () => {
  const ls = N.listasDeListado(listado(
    fila(10260, "0 - Lista OCTUBRE 2026", "28/10/2026", "Activo"),
    fila(10247, "0 - Lista SEPTIEMBRE 26 en 1 (013)", "16/10/2026", "Invisible"),
    fila(10243, "0 - Lista SEPTIEMBRE 26 en 2 (013)", "20/09/2026", "Invisible"),
  ))
  assert.equal(N.listaActiva(ls, "15").lista.codigo, 10260)
  assert.equal(N.listaActiva(ls, "16").lista.codigo, 10260)
})

test("lista: con varias activas se elige por 'en 1' / 'en 2'; si no queda una sola o no hay ninguna, error", () => {
  const ls = N.listasDeListado(fx("listas.html")) // SEPTIEMBRE en 1 (10247) y en 2 (10243) activas
  assert.equal(N.listaActiva(ls, "15").lista.codigo, 10247)
  assert.equal(N.listaActiva(ls, "16").lista.codigo, 10243)
  const sinTipo = N.listasDeListado(listado(fila(1, "Lista A", "01/10/2026", "Activo"), fila(2, "Lista B", "02/10/2026", "Activo")))
  assert.match(N.listaActiva(sinTipo, "16").error, /ninguna "en 2"/)
  const dos = N.listasDeListado(listado(fila(1, "Lista X en 1", "01/10/2026", "Activo"), fila(2, "Lista Y en 1", "02/10/2026", "Activo"), fila(3, "Lista Z en 2", "02/10/2026", "Activo")))
  assert.match(N.listaActiva(dos, "15").error, /2 listas activas "en 1"/)
  const ninguna = N.listasDeListado(listado(fila(10247, "0 - Lista SEPTIEMBRE 26 en 1 (013)", "16/10/2026", "Invisible")))
  assert.match(N.listaActiva(ninguna, "15").error, /ninguna lista activa/)
})

// ── Precio por m³ (docs/specs/2026-11-16-precio-en-programacion.md, sección 8 y 15.B) ──
const campoDe = (cuerpo, n) => cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]

/** La NP abierta muestra el costo que se GRABÓ (el del último Grabar, o `costo` si se pasa). */
function conCostoGrabado(z, { costo = null, renglones = true } = {}) {
  let grabado = null
  const original = z.rutas.find(([m, re]) => m === "POST" && re.test("grabar_pedidos.php?codigo=0"))
  const grabar = original[2]
  original[2] = (c) => ((grabado = campoDe(c.cuerpo, "costo5349423")), grabar(c))
  z.rutas.unshift(["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => {
    const r = npAbierta(157704, { renglones })
    const valor = costo ?? grabado ?? "176500.000"
    return { ...r, html: r.html.replace(/(name="costo5349423"[^>]*value=")[^"]*/, `$1${valor}`) }
  }])
  return z
}

test("np.ts: conCosto cambia costo<id> y r.costo (lo que va en fparam) y deja hcosto<id>", () => {
  const [r] = N.renglonesDetalle(fx("detalle-articulo.html"))
  const c = N.conCosto(N.conCantidad(r, 8), 170000)
  assert.equal(c.costo, "170000")
  assert.equal(c.campos.find((x) => x.nombre === "costo5349423").valor, "170000")
  assert.equal(c.campos.find((x) => x.nombre === "hcosto5349423").valor, "176500.000")
  assert.equal(c.campos.find((x) => x.nombre === "cantidad5349423").valor, "8")
  assert.equal(N.fparamDe([c]), "5349423,170000,8,|||")
  assert.equal(N.conCosto(r, 170000.5).costo, "170000.5")
  // el original no se toca
  assert.equal(r.costo, "176500.000")
})

test("robot con precio: el Grabar lleva costo<id>=170000 y fparam con 170000; hcosto queda el de la lista; el control da ok", async () => {
  const z = conCostoGrabado(zomatikNueva())
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ precioM3: 170000 }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.mensaje, null)
  assert.equal(r.precio, 170000)
  assert.equal(r.precioControl, "ok")
  assert.deepEqual(r.lista, { codigo: 10247, nombre: "0 - Lista SEPTIEMBRE 26 en 1 (013)" })
  const cuerpo = grabados(nav)[0].cuerpo
  assert.equal(campoDe(cuerpo, "costo5349423"), "170000")
  assert.equal(campoDe(cuerpo, "hcosto5349423"), "176500.000")
  assert.equal(campoDe(cuerpo, "fparam"), "5349423,170000,8,|||")
  assert.equal(campoDe(cuerpo, "cantidad5349423"), "8")
})

test("robot sin precio: el cuerpo del Grabar es byte a byte el de siempre (null o ausente) y no se controla nada", async () => {
  const cuerpos = []
  for (const extra of [{}, { precioM3: null }, { precioM3: 0 }]) {
    const nav = navFalso(zomatikNueva().rutas)
    const r = await R.generarNp(nav, datosNueva(extra), opts())
    assert.equal(r.estado, "ok", r.mensaje)
    assert.equal(r.precio, 176500) // el de la lista
    assert.equal(r.precioControl, undefined)
    cuerpos.push(grabados(nav)[0].cuerpo)
    assert.equal(campoDe(cuerpos.at(-1), "fparam"), "5349423,176500.000,8,|||")
  }
  assert.equal(cuerpos[1], cuerpos[0])
  assert.equal(cuerpos[2], cuerpos[0])
})

test("robot con precio: la NP quedó con otro costo en Zomatik → ok igual, mensaje sin montos y lo grabado aparte", async () => {
  const z = conCostoGrabado(zomatikNueva(), { costo: "176500.000" })
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ precioM3: 170000 }), opts())
  assert.equal(r.estado, "ok")
  assert.equal(r.numero, "NP 0001-00001176")
  assert.equal(r.precioControl, "distinto")
  assert.equal(r.precioGrabado, 176500)
  assert.equal(r.mensaje, N.MSJ_PRECIO_DISTINTO)
  assert.ok(!/\$|\d{3}/.test(r.mensaje), "sin montos")
})

test("robot con precio: el detalle no carga → ok igual con «No se pudo controlar el precio»", async () => {
  const z = conCostoGrabado(zomatikNueva(), { renglones: false })
  z.rutas.unshift(["GET", /^manage_pedidos\.php\?pedidos=157704/, () => resp("invalid")])
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ precioM3: 170000 }), opts())
  assert.equal(r.estado, "ok")
  assert.equal(r.precioControl, "sin_control")
  assert.match(r.mensaje, /No se pudo controlar el precio/)
  assert.ok(!/\$/.test(r.mensaje))
  assert.equal(grabados(nav).length, 1)
})

// ── NP en $0 (20/11, NP 0001-00001200 y NP2 0001-00002127): el artículo no tiene precio en la lista ──
/** El detalle del artículo como lo trae Zomatik cuando la lista no tiene precio: hcosto y costo en `costo` (0.000 o vacío). */
const sinPrecioEnLista = (z, costo = "0.000") => {
  z.rutas.unshift(["GET", /^manage_pedidos\.php\?.*farticulo=1000015959/, () => resp(fx("detalle-articulo.html").replace(/(name="h?costo5349423"[^>]*value=")176500\.000"/g, `$1${costo}"`))])
  return z
}

test("robot: el artículo no tiene precio en la lista (costo 0 o vacío) y el pedido no trae uno → no se graba y queda 'error' con el mensaje", async () => {
  for (const costo of ["0.000", ""]) {
    for (const extra of [{}, { precioM3: null }, { precioM3: 0 }]) {
      const nav = navFalso(sinPrecioEnLista(zomatikNueva(), costo).rutas)
      const pasos = []
      const r = await R.generarNp(nav, datosNueva(extra), opts({ alPaso: (p) => pasos.push(p) }))
      assert.equal(r.estado, "error")
      assert.equal(r.mensaje, "El artículo no tiene precio en la lista de Zomatik (H21-620-10 C (CAN)). Avisale a Juan: hay que cargarlo en la lista, o un gerencial pone el precio en el pedido. Después, «Generar NP ahora».")
      assert.equal(r.mensaje, N.msjSinPrecio("H21-620-10 C (CAN)"))
      assert.equal(r.reintentar, false)
      assert.equal(r.grabado, false)
      assert.equal(r.paso, "articulo")
      // ni número ni Grabar, y el mensaje sin montos
      assert.equal(grabados(nav).length, 0)
      assert.ok(!nav.llamadas.some((l) => /^_getnumerofactura/.test(l.ruta)))
      assert.ok(!pasos.includes("numero") && !pasos.includes("grabar"), pasos.join(","))
      assert.ok(!/\$|\d{3}/.test(r.mensaje.replace("H21-620-10 C (CAN)", "")), "sin montos")
      // no es una falta de vínculo: no entra en "Vincular con Zomatik"
      assert.equal(N.esFaltaDeVinculo(r.mensaje), false)
    }
  }
})

test("robot: sin precio en la lista pero con un precio a mano > 0 → sí graba, con ese costo", async () => {
  const z = conCostoGrabado(sinPrecioEnLista(zomatikNueva()))
  const nav = navFalso(z.rutas)
  const r = await R.generarNp(nav, datosNueva({ precioM3: 170000 }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.precio, 170000)
  assert.equal(grabados(nav).length, 1)
  const cuerpo = grabados(nav)[0].cuerpo
  assert.equal(campoDe(cuerpo, "costo5349423"), "170000")
  assert.equal(campoDe(cuerpo, "fparam"), "5349423,170000,8,|||")
})

test("NP de proyecto con precio en DatosNp: el renglón no se toca (el precio lo pone el proyecto) y se anota el del MATERIAL", async () => {
  const sin = navFalso(zomatikProyecto().rutas)
  const a = await R.generarNp(sin, datosProyecto(), opts())
  const con = navFalso(zomatikProyecto().rutas)
  const b = await R.generarNp(con, datosProyecto({ precioM3: 170000 }), opts())
  assert.equal(b.estado, "ok", b.mensaje)
  assert.equal(grabados(con)[0].cuerpo, grabados(sin)[0].cuerpo)
  assert.equal(b.precioControl, undefined)
  // el costo del renglón del MATERIAL tal cual (la fixture armada trae 0.000: no se muestra)
  assert.equal(b.precioProyecto, 0)
  assert.equal(a.precioProyecto, 0)
})

test("NP reanudada tras un corte (marca encontrada, sin precio): se lee el costo grabado para congelarlo; ilegible = sin precio", async () => {
  const z = zomatikNueva()
  z.estado.grabadaEn = "18"
  const r = await R.generarNp(navFalso(z.rutas), datosNueva({ buscarAntes: true }), opts())
  assert.equal(r.estado, "ok", r.mensaje)
  assert.equal(r.precio, 176500)
  assert.equal(r.precioControl, undefined)
  assert.equal(r.mensaje, null)
  const z2 = zomatikNueva()
  z2.estado.grabadaEn = "18"
  z2.rutas.unshift(["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => npAbierta(157704, { renglones: false })], ["GET", /^manage_pedidos\.php\?pedidos=157704/, () => resp("invalid")])
  const r2 = await R.generarNp(navFalso(z2.rutas), datosNueva({ buscarAntes: true }), opts())
  assert.equal(r2.estado, "ok")
  assert.equal(r2.precio, null)
  assert.equal(r2.mensaje, null, "sin precio puesto no hay control ni aviso")
})
