// Pruebas del puente de lectura de Indumix · etapa A (docs/specs/2026-12-17-puente-lectura-pestana.md, sección 16).
// El script de la PC de la planta (public/puente/indumix.js) se carga con `vm` en un contexto sin `window`: solo define
// sus funciones puras. Del lado del servidor, una base SIMULADA en memoria. Sin red, sin Indumix y sin la base real.
// Todo inventado: ni patentes, ni clientes, ni remitos, ni códigos reales.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import * as I from "../carga/indumix.ts"
import * as CR from "../carga/puente-credencial.ts"
import * as PS from "../carga/puente-servidor.ts"
import * as ES from "../carga/emparejar-servidor.ts"
import * as AS from "../carga/asignar.ts"
import * as A from "../carga/auditoria.ts"
import * as D from "../carga/datos.ts"
import { puedeCon } from "../permisos.ts"

const RAIZ = new URL("../../", import.meta.url)
const TEXTO_SCRIPT = readFileSync(new URL("public/puente/indumix-v3.js", RAIZ), "utf8")
const ctxScript = vm.createContext({})
vm.runInContext(TEXTO_SCRIPT, ctxScript)
const PR = ctxScript.PuenteRebucret

// ───────────────────────────── 16.1 · Script ─────────────────────────────

test("script: sin window solo define funciones (no corre nada) y su versión es la del archivo (v3; el v4 se prueba en carga-puente-v4)", () => {
  assert.ok(PR && typeof PR.detectar === "function")
  assert.equal(PR.VERSION, 3)
  assert.equal(Object.keys(ctxScript).filter((k) => k !== "PuenteRebucret").length, 0, "no deja nada más en el global")
})

test("parser XML: normal, <v/> vacío, entidades, variable que falta; sin <i> o basura → error", () => {
  const r = PR.parsearRespuesta("<body><item_list><i><n>@GV.Cont_Ciclo</n><v>33</v></i><i><n>@GV.Cliente</n><v/></i><i><n>@GV.Observacion</n><v>A &amp; B &lt;x&gt; &quot;c&quot; &apos;d&apos; &#65;</v></i><i><v>sin nombre</v></i></item_list></body>")
  assert.equal(r["@GV.Cont_Ciclo"], "33")
  assert.equal(r["@GV.Cliente"], "")
  assert.equal(r["@GV.Observacion"], `A & B <x> "c" 'd' A`)
  assert.equal("@GV.nReceta" in r, false, "la que no vino no aparece")
  assert.equal(Object.keys(r).length, 3, "el <i> sin <n> se ignora")
  assert.throws(() => PR.parsearRespuesta("<body><item_list></item_list></body>"))
  assert.throws(() => PR.parsearRespuesta("<html>404 Not Found</html>"))
  assert.throws(() => PR.parsearRespuesta(null))
})

test("armado del pedido: item_list_size igual a la cantidad y nombres escapados", () => {
  const x = PR.armarPedido(["@GV.Cont_Ciclo", "Receta.Reporte_WEB.HoraFin", "a<b&c"])
  assert.match(x, /<item_list_size>3<\/item_list_size>/)
  assert.equal((x.match(/<i><n>/g) || []).length, 3)
  assert.match(x, /<n>a&lt;b&amp;c<\/n>/)
  assert.match(x, /^<body><version>1\.2<\/version><client>hmi\.js<\/client>.*<action>Read<\/action>/)
})

test("escritura: escribirNeReporte acepta 1..10 y rechaza lo demás ANTES de armar la dirección", () => {
  const urls = []
  const pedir = (u) => { urls.push(u); return "ok" }
  for (let n = 1; n <= 10; n++) PR.escribirNeReporte(n, pedir, "http://192.168.0.10")
  assert.equal(urls.length, 10)
  assert.equal(urls[0], "http://192.168.0.10/cgi-bin/writeVal.exe?Receta.neReporte+1")
  for (const malo of [0, 11, "1", 1.5, "1+@GV.PB_INICIO", NaN, -1, null, undefined, Infinity])
    assert.throws(() => PR.escribirNeReporte(malo, pedir), /fuera de rango/)
  assert.equal(urls.length, 10, "nada rechazado llegó a pedirse")
})

test("estático: el script no escribe en Indumix salvo Receta.neReporte, y solo con la llave lee_reportes", () => {
  const t = TEXTO_SCRIPT
  assert.equal((t.match(/writeVal/g) || []).length, 1, "una sola aparición de writeVal")
  // La única dirección que arma la escritura está dentro de escribirNeReporte y lleva NE_REPORTE
  const def = t.slice(t.indexOf("function escribirNeReporte("), t.indexOf("function memoVacio("))
  assert.match(def, /writeVal\.exe\?" \+ NE_REPORTE \+ "\+" \+ String\(n\)/)
  assert.match(t, /var NE_REPORTE = "Receta\.neReporte"/)
  // Solo se llama dentro de pasadaDeReportes, que corta sin la llave
  const usos = [...t.matchAll(/escribirNeReporte\(/g)].map((m) => m.index)
  const ini = t.indexOf("function pasadaDeReportes("), fin = t.indexOf("// ── Metrónomo")
  const llamadas = usos.filter((i) => i !== t.indexOf("function escribirNeReporte(") + "function ".length)
  assert.ok(llamadas.length >= 2)
  for (const i of llamadas) assert.ok(i > ini && i < fin, "escribirNeReporte solo dentro de pasadaDeReportes")
  const pasada = t.slice(ini, fin)
  assert.match(pasada, /!cfg\.lee_reportes/)
  assert.match(pasada, /quieto_ms < 30000/)
  // H6: sin un neReporte original de 1 a 10 no se escribe nada; la restauración cuenta dentro del tope de 11
  assert.match(pasada, /if \(original == null \|\| original < 1 \|\| original > 10\) throw/)
  assert.ok(pasada.indexOf("neReporte original desconocido") < pasada.indexOf("leerLugar(lugar"), "el control va antes de cualquier escritura")
  assert.match(pasada, /var pedir = function \(url, op\) \{ if \(escrituras >= 10\) throw/)
  assert.match(pasada, /var pedirRestaurar = function \(url, op\) \{ if \(escrituras >= 11\) throw/)
  assert.match(pasada, /escribirNeReporte\(original, pedirRestaurar, ORIGEN\)/)
  assert.equal((pasada.match(/fetch\(u(rl)?, o(p)?\)/g) || []).length, 2, "las dos únicas escrituras pasan por los contadores")
  // Ninguna otra dirección de cgi-bin que la lectura y la escritura de neReporte
  const cgi = [...t.matchAll(/cgi-bin\/([A-Za-z]+)\.exe/g)].map((m) => m[1])
  assert.deepEqual([...new Set(cgi)].sort(), ["ILRReadValues", "writeVal"])
  // Nada de PB_*, selección ni recetas en una escritura; nada de innerHTML; la configuración solo trae listas para leer
  assert.equal((t.match(/innerHTML|outerHTML|insertAdjacentHTML/g) || []).length, 0)
  assert.doesNotMatch(t, /eval\(|new Function\(/)
  const conf = I.configPuente({ puesto: { id: "p", nombre: "x", etapa: "lectura" }, lee_reportes: false })
  assert.equal(conf.lee_reportes, false)
  for (const v of [...conf.variables_estado, ...conf.variables_reporte, ...conf.candidatas]) assert.match(v, I.RE_VARIABLE)
  // Desde el v4 la configuración suma listas para leer (extras), la llave de recetas, el barrido y el presupuesto
  assert.deepEqual(Object.keys(conf).sort(), ["barrido_cada_min", "candidatas", "config_v", "contador_sube_al", "intervalo_carga_ms", "intervalo_ms", "lee_recetas", "lee_reportes", "presupuesto", "puesto", "recetas_directas", "reportes_directos", "variable_tiempo_carga", "variables_estado", "variables_extra", "variables_reporte", "version_script"])
})

// ── Detección ──
const V = I.VAR
const lect = (o = {}) => ({
  ok: true,
  valores: {
    [V.receta]: "1", [V.m3]: "8", [V.cliente]: "Cliente", [V.camion]: "Camion", [V.observacion]: "Observacion", [V.ciclos]: "4", [V.ciclo]: "4", [V.m3_ciclo]: "2",
    [V.proceso]: "Fin", [V.pb_inicio]: "0", [V.pb_parada]: "0", [V.pb_suspension]: "0", [V.contador]: "33", ...o,
  },
})
/** Corre una secuencia: [[ms, lectura], …] y junta los eventos. */
function correr(seq, op = { sube_al: "inicio" }, memo = null) {
  let m = memo
  const ev = []
  for (const [t, l] of seq) {
    const r = PR.detectar(m, l, t, op)
    m = r.memo
    for (const e of JSON.parse(JSON.stringify(r.eventos))) ev.push({ ...e, t })
  }
  return { memo: m, ev }
}
const T0 = Date.UTC(2026, 11, 17, 13, 0, 0)
const cada3 = (n, desde, f) => Array.from({ length: n }, (_, i) => [desde + i * 3000, f(i)])

test("detección: 32 → 33 → 34 con el contador al ARRANCAR → carga_nueva 34 y fin_sospechado 33", () => {
  const { ev } = correr([[T0, lect({ [V.contador]: "32" })], [T0 + 3000, lect({ [V.contador]: "33" })], [T0 + 600000, lect({ [V.contador]: "34", [V.ciclo]: "1" })]])
  const carga = ev.filter((e) => ["carga_nueva", "fin_sospechado", "carga_terminada"].includes(e.tipo)).map((e) => [e.tipo, e.contador])
  assert.deepEqual(carga, [["carga_nueva", 33], ["fin_sospechado", 33], ["carga_nueva", 34]])
  const n34 = ev.find((e) => e.tipo === "carga_nueva" && e.contador === 34)
  assert.equal(n34.at, T0 + 600000)
  assert.deepEqual({ ...n34.datos }, { receta: 1, m3: 8, ciclos: 4, m3_ciclo: 2, cliente: null, camion: null, observacion: null })
})

test("detección: con el contador al TERMINAR → carga_terminada 34", () => {
  const { ev } = correr([[T0, lect()], [T0 + 3000, lect({ [V.contador]: "34" })]], { sube_al: "fin" })
  assert.deepEqual(ev.map((e) => [e.tipo, e.contador, e.at]), [["carga_terminada", 34, T0 + 3000]])
})

test("detección: reposo del 17/12 (receta 1, 8 m³, 4/4, «Fin», contador 33 fijo 10 min) → ningún evento", () => {
  const { ev, memo } = correr(cada3(200, T0, () => lect()))
  assert.deepEqual(ev, [])
  assert.equal(memo.estado, "libre")
  assert.equal(memo.abierta, null)
})

test("detección: la primera lectura con contador 33 no inventa una carga", () => {
  const r = PR.detectar(null, lect(), T0, { sube_al: "inicio" })
  assert.equal(r.eventos.length, 0)
  assert.equal(r.memo.contador, 33)
})

test("detección: salto 33 → 36 (puente cerrado) → tres eventos visto_tarde, sin horas", () => {
  const { ev } = correr([[T0, lect()], [T0 + 3000, lect({ [V.contador]: "36" })]])
  assert.deepEqual(ev.map((e) => [e.tipo, e.contador, e.at]), [["visto_tarde", 34, null], ["visto_tarde", 35, null], ["visto_tarde", 36, null]])
  // y con la memoria de antes de recargar (el contador guardado en la PC) igual
  const r = PR.detectar({ ...PR.memoVacio(), contador: 33 }, lect({ [V.contador]: "35" }), T0, { sube_al: "inicio" })
  assert.deepEqual(JSON.parse(JSON.stringify(r.eventos.map((e) => [e.tipo, e.contador]))), [["visto_tarde", 34], ["visto_tarde", 35]])
})

test("detección: el contador baja 40 → 1 → contador_reinicio, sin carga", () => {
  const { ev } = correr([[T0, lect({ [V.contador]: "40" })], [T0 + 3000, lect({ [V.contador]: "1" })]])
  assert.deepEqual(ev.map((e) => [e.tipo, e.contador]), [["contador_reinicio", 1]])
  assert.deepEqual({ ...ev[0].datos }, { de: 40, a: 1 })
})

test("detección: Indumix no responde 2 min en medio de una carga → no hay fin_sospechado por esos 2 min", () => {
  const malo = { ok: false }
  const seq = [
    [T0, lect({ [V.contador]: "33" })],
    [T0 + 3000, lect({ [V.contador]: "34", [V.ciclo]: "1" })],
    [T0 + 113000, lect({ [V.contador]: "34", [V.ciclo]: "2" })],
    ...cada3(40, T0 + 116000, () => malo), // 2 min sin respuesta
    ...cada3(5, T0 + 236000, () => lect({ [V.contador]: "34", [V.ciclo]: "2" })),
  ]
  const { ev, memo } = correr(seq)
  assert.deepEqual(ev.filter((e) => e.tipo === "fin_sospechado"), [])
  assert.equal(memo.abierta.contador, 34)
  // con más de 60 s sin datos el estado pasa a desconocido (y vuelve con la lectura buena)
  const m2 = correr(seq.slice(0, 30)).memo
  assert.equal(m2.estado, "desconocido")
  assert.equal(memo.estado, "cargando")
})

test("detección (respaldo, sin poder leer el Proceso): NaCiclo 1 → 2 → 3 → 4 cada 110 s y después quieto → fin estimado ≈ hora del 4 + 110 s", () => {
  // sin la variable del Proceso (si Indumix no la diera): la única forma de cerrar la última carga es estimar
  const sinProc = (o) => { const l = lect(o); delete l.valores[V.proceso]; return l }
  const seq = [[T0, sinProc({ [V.contador]: "33" })], [T0 + 3000, sinProc({ [V.contador]: "34", [V.ciclo]: "1" })]]
  for (let c = 2; c <= 4; c++) seq.push([T0 + 3000 + (c - 1) * 110000, sinProc({ [V.contador]: "34", [V.ciclo]: String(c) })])
  const t4 = T0 + 3000 + 3 * 110000
  for (let t = t4 + 3000; t <= t4 + 200000; t += 3000) seq.push([t, sinProc({ [V.contador]: "34", [V.ciclo]: "4" })])
  const { ev } = correr(seq)
  const fin = ev.filter((e) => e.tipo === "fin_sospechado")
  assert.equal(fin.length, 1)
  assert.equal(fin[0].contador, 34)
  assert.equal(fin[0].fin_estimado, true)
  assert.equal(fin[0].at, t4 + 110000)
  assert.ok(fin[0].t >= t4 + 140000, "después de 30 s más sin cambios")
})

test("detección: Proceso pasa a «Fin» con NaCiclo 2/4 → solo el evento proceso", () => {
  const { ev } = correr([
    [T0, lect({ [V.contador]: "34", [V.ciclo]: "2", [V.proceso]: "Descarga" })],
    [T0 + 3000, lect({ [V.contador]: "34", [V.ciclo]: "2", [V.proceso]: "Fin" })],
    ...cada3(20, T0 + 6000, () => lect({ [V.contador]: "34", [V.ciclo]: "2", [V.proceso]: "Fin" })),
  ])
  assert.deepEqual(ev.map((e) => [e.tipo, e.datos.de, e.datos.a]), [["proceso", "Descarga", "Fin"]])
})

test("rótulos: «Cliente», «Camion», «Camión», « observacion », «» → vacíos; «AG 000 ZZ» queda (script y servidor)", () => {
  for (const f of [PR.textoPlanta, I.textoPlanta]) {
    for (const r of ["Cliente", "Camion", "Camión", " observacion ", "", "  ", "OBSERVACIÓN", null]) assert.equal(f(r), null, String(r))
    assert.equal(f("AG 000 ZZ"), "AG 000 ZZ")
    assert.equal(f("R 0001"), "R 0001")
  }
  // el emparejador tampoco los toma como patente u observación
  assert.equal(A.emparejar({ observacion: "Observacion", patente: "Camion", fin: T0 }, [{ id: "d", remito: "1", patente: "CAMION", at: T0 }]), null)
})

test("cola: tope y orden de descarte; el mismo id no se encola dos veces; qué hacer con cada respuesta", () => {
  let c = []
  const ev = (id, tipo) => ({ id, clase: "evento", tipo, cuerpo: {} })
  for (let i = 0; i < 5; i++) c = PR.encolar(c, ev(`c${i}`, "carga_nueva"), { max: 6 }).cola
  c = PR.encolar(c, ev("p1", "proceso"), { max: 6 }).cola
  c = PR.encolar(c, ev("p1", "proceso"), { max: 6 }).cola
  assert.equal(c.length, 6, "repetido no entra")
  const r = PR.encolar(c, { id: "r1", clase: "reporte", tipo: "reporte", cuerpo: {} }, { max: 6 })
  assert.equal(r.descartados, 1)
  assert.deepEqual(r.cola.map((x) => x.id), ["c0", "c1", "c2", "c3", "c4", "r1"], "se va el proceso más viejo, nunca una carga ni un reporte")
  // H3: el tope no se pasa nunca (salvo con solo reportes): después de los proceso/pb_*, las vistas tarde y los fines
  let c2 = [ev("v1", "visto_tarde"), ev("f1", "fin_sospechado"), ev("n1", "carga_nueva"), { id: "r9", clase: "reporte", tipo: "reporte", cuerpo: {} }]
  c2 = PR.encolar(c2, ev("n2", "carga_nueva"), { max: 4 }).cola
  assert.deepEqual(c2.map((x) => x.id), ["f1", "n1", "r9", "n2"], "primero se va la vista tarde")
  c2 = PR.encolar(c2, ev("n3", "carga_nueva"), { max: 4 }).cola
  assert.deepEqual(c2.map((x) => x.id), ["n1", "r9", "n2", "n3"], "después el fin")
  c2 = PR.encolar(c2, ev("n4", "carga_nueva"), { max: 4 }).cola
  assert.equal(c2.length, 4, "no pasa el tope")
  assert.ok(c2.some((x) => x.id === "r9"), "los reportes no se descartan")
  const soloRep = PR.encolar([{ id: "r1", clase: "reporte", tipo: "reporte", cuerpo: {} }], { id: "r2", clase: "reporte", tipo: "reporte", cuerpo: {} }, { max: 1 }).cola
  assert.equal(soloRep.length, 2)
  assert.equal(PR.decidir(200, {}), "sale")
  assert.equal(PR.decidir(409, { duplicado: true }), "sale")
  assert.equal(PR.decidir(401, {}), "frena")
  assert.equal(PR.decidir(403, {}), "frena")
  assert.equal(PR.decidir(409, {}), "pausa")
  for (const s of [400, 413, 422]) assert.equal(PR.decidir(s, {}), "rechazado")
  assert.equal(PR.decidir(429, {}), "espera")
  for (const s of [0, 500, 502, 503]) assert.equal(PR.decidir(s, {}), "reintenta")
  assert.match(PR.nuevoId((b) => { for (let i = 0; i < b.length; i++) b[i] = i * 7; return b }), /^[0-9a-f]{32}$/)
})

// ───────────────────────────── 16.2 · Servidor ─────────────────────────────

const PUESTO = "aaaaaaaa-1111-4111-8111-000000000001"
const OTRO = "aaaaaaaa-1111-4111-8111-000000000002"
const PLANTA = "bbbbbbbb-2222-4222-8222-000000000001"
const OTRA_PLANTA = "bbbbbbbb-2222-4222-8222-000000000002"

test("credencial: formato, otro puesto, hash distinto, revocada; el código nunca queda guardado", () => {
  const { token, guardado } = CR.generarCredencial(PUESTO, "Persona de prueba", new Date(T0))
  assert.match(token, CR.RE_TOKEN)
  const t = CR.leerToken(`Bearer ${token}`)
  assert.equal(t.puestoId, PUESTO)
  assert.equal(CR.verificarSecreto(t.secreto, guardado), true)
  assert.equal(JSON.stringify(guardado).includes(t.secreto), false, "el secreto no está en lo guardado")
  assert.equal(JSON.stringify(guardado).includes(token), false)
  assert.equal(guardado.lee_reportes, false)
  assert.equal(CR.leerToken(token), null, "sin Bearer")
  assert.equal(CR.leerToken(`Bearer ${token}x`), null)
  assert.equal(CR.leerToken(`Bearer rbp1.no-es-uuid.${t.secreto}`), null)
  const otro = CR.generarCredencial(PUESTO, "x")
  assert.equal(CR.verificarSecreto(t.secreto, otro.guardado), false, "hash distinto")
  assert.equal(CR.verificarSecreto(t.secreto, null), false, "revocada")
  assert.equal(CR.verificarSecreto(t.secreto, CR.leerGuardado("basura")), false)
})

test("credencial en la ruta: puesto distinto al del token, revocada, puesto apagado o simulador → rechazo", async () => {
  const { token, guardado } = CR.generarCredencial(PUESTO, "x")
  const sb = baseFalsa({
    integraciones: [{ clave: CR.claveIntegracion(PUESTO), valor: JSON.stringify(guardado) }],
    puestos_carga: [{ id: PUESTO, plant_id: PLANTA, nombre: "Canning · Indumix", sistema: "indumix", etapa: "lectura", activo: true }, { id: OTRO, plant_id: PLANTA, nombre: "sim", sistema: "simulador", etapa: "apagado", activo: true }],
  })
  const pedido = (auth, origin = "http://192.168.0.10") => new Request("https://x/api/carga/puente/config", { headers: { ...(origin ? { Origin: origin } : {}), ...(auth ? { Authorization: auth } : {}) } })
  const ok = await PS.exigirPuente(pedido(`Bearer ${token}`), sb, ["http://192.168.0.10"])
  assert.equal(ok.ok, true)
  // el mismo secreto con el id de otro puesto
  const cambiado = token.replace(PUESTO, OTRO)
  assert.equal((await PS.exigirPuente(pedido(`Bearer ${cambiado}`), sb, ["http://192.168.0.10"])).respuesta.status, 401)
  assert.equal((await PS.exigirPuente(pedido(null), sb, ["http://192.168.0.10"])).respuesta.status, 401)
  assert.equal((await PS.exigirPuente(pedido(`Bearer ${token}`, "https://otro.example"), sb, ["http://192.168.0.10"])).respuesta.status, 403)
  sb.db.puestos_carga[0].etapa = "apagado"
  assert.equal((await PS.exigirPuente(pedido(`Bearer ${token}`), sb, ["http://192.168.0.10"])).respuesta.status, 409)
  sb.db.puestos_carga[0].etapa = "lectura"
  sb.db.integraciones = []
  assert.equal((await PS.exigirPuente(pedido(`Bearer ${token}`), sb, ["http://192.168.0.10"])).respuesta.status, 401, "revocada")
})

test("CORS: OPTIONS con el origen de Indumix → encabezados; otro origen o sin origen → 403 sin ACAO", () => {
  const lista = I.origenesPermitidos(undefined)
  assert.deepEqual(lista, ["http://192.168.0.10"])
  const r = PS.opciones(new Request("https://x/api/carga/puente/estado", { method: "OPTIONS", headers: { Origin: "http://192.168.0.10" } }), lista)
  assert.equal(r.status, 204)
  assert.equal(r.headers.get("access-control-allow-origin"), "http://192.168.0.10")
  assert.equal(r.headers.get("access-control-allow-methods"), "GET, POST")
  assert.equal(r.headers.get("access-control-allow-headers"), "Authorization, Content-Type")
  assert.equal(r.headers.get("access-control-max-age"), "600")
  assert.equal(r.headers.get("vary"), "Origin")
  assert.equal(r.headers.get("access-control-allow-credentials"), null)
  for (const h of [{ Origin: "https://otro.example" }, {}]) {
    const x = PS.opciones(new Request("https://x/", { method: "OPTIONS", headers: h }), lista)
    assert.equal(x.status, 403)
    assert.equal(x.headers.get("access-control-allow-origin"), null)
  }
  assert.deepEqual(I.origenesPermitidos("http://192.168.0.20, basura ,http://10.0.0.5"), ["http://192.168.0.20", "http://10.0.0.5"])
  const cfg = readFileSync(new URL("next.config.mjs", RAIZ), "utf8")
  assert.match(cfg, /source: "\/puente\/:path\*"/)
  assert.match(cfg, /Access-Control-Allow-Origin/)
})

const cuerpoEstado = (o = {}) => ({ v: 1, version: 1, instancia: "abcdef123456", pc_at: new Date(T0).toISOString(), indumix_ok: true, valores: { "@GV.Cont_Ciclo": "33" }, actividad: "libre", por_subir: 0, ...o })

test("cuerpos: variable fuera de la lista → 400; más de 8 KB → 413; pc_at raro → 400; valores largos → 400; clave extra → 400", async () => {
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado())).ok, true)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ valores: { "@GV.PB_Otra": "1" } }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ valores: { "<script>": "1" } }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ pc_at: "ayer" }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ valores: { "@GV.Cliente": "x".repeat(81) } }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ otra: 1 }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ eventos: Array.from({ length: 11 }, () => ({})) }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ eventos: [{ id: "a".repeat(32), tipo: "arrancar_planta", at_pc: null }] }))).status, 400)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ eventos: [{ id: "a".repeat(32), tipo: "carga_nueva", at_pc: null }] }))).status, 400, "evento de carga sin contador")
  assert.equal(I.validarEstado("x".repeat(9000)).status, 413)
  assert.equal(I.validarEstado("no es json").status, 400)
  // la ruta corta el cuerpo en el límite (por content-length o por el largo real)
  const grande = new Request("https://x/", { method: "POST", body: "x".repeat(9000) })
  assert.equal(await PS.leerCuerpo(grande, I.LIMITE_ESTADO), null)
  assert.equal(await PS.leerCuerpo(new Request("https://x/", { method: "POST", body: "{}" }), I.LIMITE_ESTADO), "{}")
  // reporte y diagnóstico
  const crudo = { "Receta.Reporte_WEB.NCarga": "34", "Receta.Reporte_WEB.HoraFin": "10:31" }
  const rep = { v: 1, instancia: "abcdef123456", pc_at: new Date(T0).toISOString(), leido_pc_at: new Date(T0).toISOString(), crudo }
  assert.equal(I.validarReporte(JSON.stringify(rep)).ok, true)
  assert.equal(I.validarReporte(JSON.stringify({ ...rep, crudo: { ...crudo, "@GV.PB_INICIO": "1" } })).status, 400)
  assert.equal(I.validarReporte(JSON.stringify({ ...rep, crudo: { "Receta.Reporte_WEB.NCarga": "0" } })).status, 422)
  assert.equal(I.validarReporte("y".repeat(17000)).status, 413)
  assert.equal(I.validarDiagnostico(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: new Date(T0).toISOString(), modo: "lista", filas: [{ n: "@GV.Hora", v: "4:57 - 1/1/1970" }] })).ok, true)
  assert.equal(I.validarDiagnostico(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: new Date(T0).toISOString(), modo: "lista", filas: [{ n: "window.x", v: "1" }] })).status, 400)
})

test("deriva: con la PC 5 min atrasada, las horas guardadas salen en hora del servidor", async () => {
  const ahora = T0
  const pc = new Date(T0 - 5 * 60000).toISOString()
  const d = I.derivaMs(pc, ahora)
  assert.equal(d, 5 * 60000)
  assert.equal(I.horaCorregida(new Date(T0 - 5 * 60000 - 30000).toISOString(), d, ahora), new Date(T0 - 30000).toISOString())
  assert.equal(I.horaCorregida(new Date(T0 - 8 * 86400000).toISOString(), d, ahora), null, "más de 7 días atrás")
  assert.equal(I.horaCorregida(new Date(T0 + 10 * 60000).toISOString(), 0, ahora), null, "más de 2 min adelante")
  const v = I.normalizarVivo(I.validarEstado(JSON.stringify(cuerpoEstado({ pc_at: pc }))).cuerpo, d, ahora)
  assert.equal(v.deriva_s, 300)
  assert.equal(v.recibido_at, new Date(T0).toISOString())
  // La carga nace con la hora corregida
  const sb = baseReal()
  const ev = evento("carga_nueva", 34, { receta: 1, m3: 8 })
  await ES.procesarEventoCarga(sb, PU, ev, I.horaCorregida(pc, d, ahora), ahora)
  assert.equal(sb.db.cargas[0].inicio_at, new Date(T0).toISOString())
})

test("reporteDesdeIndumix: sin mapa confirmado no arma materiales; con mapa de prueba sí; agua extra; NCarga 0 descartado; huella", () => {
  const P = "Receta.Reporte_WEB."
  const crudo = { [P + "NCarga"]: "34", [P + "HoraIni"]: "10:21", [P + "HoraFin"]: "10:31", [P + "M3"]: "8,0", [P + "Receta"]: "1", [P + "RecetaT"]: "H-PRUEBA", [P + "Camion"]: "Camion", [P + "CAguaExt"]: "0", [P + "R1"]: "1500", [P + "T1"]: "1490", [P + "C1"]: "1495" }
  const r = I.reporteDesdeIndumix(crudo)
  assert.equal(r.ok, true)
  assert.equal(r.reporte.numero, 34)
  assert.equal(r.reporte.m3, 8)
  assert.equal(r.reporte.camion, null)
  assert.deepEqual(r.reporte.lineas, [])
  assert.equal(r.reporte.agua_extra, null)
  // Mapa corregido (spec 2026-12-23, 9.3): R = receta por m³, T = teórico, C = real
  const mapa = { confirmado: true, salidas: { arido_1: { receta: "R1", teorico: "T1", real: "C1" } } }
  const r2 = I.reporteDesdeIndumix({ ...crudo, [P + "CAguaExt"]: "40" }, mapa)
  assert.deepEqual(r2.reporte.lineas, [{ salida: "arido_1", receta_por_m3: 1500, teorico: 1490, real: 1495 }])
  assert.equal(r2.reporte.agua_extra, 40)
  assert.equal(I.reporteDesdeIndumix({ ...crudo, [P + "NCarga"]: "0" }).ok, false)
  assert.equal(I.reporteDesdeIndumix({ ...crudo, [P + "HoraFin"]: "" }).ok, false)
  const h1 = CR.huellaReporte(I.textoHuellaReporte(PUESTO, crudo)), h2 = CR.huellaReporte(I.textoHuellaReporte(PUESTO, { ...crudo }))
  assert.equal(h1, h2)
  assert.notEqual(h1, CR.huellaReporte(I.textoHuellaReporte(PUESTO, { ...crudo, [P + "HoraFin"]: "10:32" })))
  assert.equal(I.MAPA_REPORTE.confirmado, false, "el mapa real no está confirmado: el reporte se sube sin materiales")
})

// ── Base en memoria (lo justo del cliente de Supabase que usan emparejar-servidor y puente-servidor) ──
function baseFalsa(tablas = {}, o = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  let n = 0
  const fecha = (x) => (typeof x === "string" ? x.replace(/^"|"$/g, "") : x)
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false }
    select() { return this }
    eq(c, v) { this.f.push((r) => r[c] === v); return this }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    not(c, op, v) {
      if (op === "in") { const vs = String(v).replace(/[()]/g, "").split(","); this.f.push((r) => !vs.includes(r[c])); return this }
      this.f.push((r) => (r[c] ?? null) !== v); return this
    }
    gte(c, v) { this.f.push((r) => r[c] != null && r[c] >= v); return this }
    lte(c, v) { this.f.push((r) => r[c] != null && r[c] <= v); return this }
    lt(c, v) { this.f.push((r) => r[c] != null && r[c] < v); return this }
    or(expr) {
      const conds = String(expr).split(",").map((x) => { const [c, op, ...v] = x.split("."); return { c, op, v: fecha(v.join(".")) } })
      this.f.push((r) => conds.some((k) => (k.op === "is" ? (r[k.c] ?? null) === null : k.op === "lt" ? r[k.c] != null && r[k.c] < k.v : k.op === "eq" ? String(r[k.c]) === k.v : false)))
      return this
    }
    order(c, o) { this.orden = [c, o?.ascending !== false]; return this }
    limit(x) { this.lim = x; return this }
    maybeSingle() { this.uno = true; return this }
    single() { this.uno = true; return this }
    delete() { this.op = "delete"; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    upsert(v) { this.op = "upsert"; this.vals = v; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    choque(fila, excepto) {
      const filas = db[this.t] || []
      if (this.t === "cargas" && fila.dispatch_id && !fila.completa_carga_id && !["cancelada", "anulada"].includes(fila.estado)
        && filas.some((r) => r !== excepto && r.dispatch_id === fila.dispatch_id && !r.completa_carga_id && !["cancelada", "anulada"].includes(r.estado)))
        return { code: "23505", message: 'duplicate key value violates unique constraint "cargas_despacho_principal_key"' }
      if ((this.t === "cargas_eventos" || this.t === "cargas_agua_extra") && fila.pedido && filas.some((r) => r !== excepto && r.pedido === fila.pedido))
        return { code: "23505", message: "duplicate key value violates unique constraint pedido_key" }
      return null
    }
    correr() {
      if (o.fallaSelect?.includes(this.t) && this.op === "select") return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        const nuevas = []
        for (const v of [].concat(this.vals)) {
          const fila = { id: `${this.t}-${++n}`, created_at: new Date(sb.ahora + n).toISOString(), ...v }
          if (this.t === "cargas") {
            fila.simulada = (db.puestos_carga || []).some((p) => p.id === fila.puesto_id && p.sistema === "simulador") || fila.simulada === true
            fila.completa_carga_id ??= null
            fila.dispatch_id ??= null
            fila.resolucion ??= null
          }
          if (this.t === "alertas_carga") fila.estado ??= "abierta" // el default de la base
          o.antesDeInsertar?.(this.t, fila, db)
          const e = this.choque(fila, null)
          if (e) return { data: null, error: e }
          filas.push(fila)
          nuevas.push({ ...fila })
        }
        return { data: this.uno ? nuevas[0] : nuevas, error: null }
      }
      if (this.op === "upsert") {
        for (const v of [].concat(this.vals)) {
          const ya = this.t === "integraciones" ? filas.find((r) => r.clave === v.clave) : filas.find((r) => r.carga_id === v.carga_id && r.ciclo === v.ciclo && r.salida === v.salida)
          if (ya) Object.assign(ya, v)
          else filas.push({ ...v })
        }
        return { data: null, error: null }
      }
      if (this.op === "update") {
        o.antesDeActualizar?.(this.t, this.vals, db)
        const tocadas = filas.filter(pasa)
        for (const r of tocadas) { const e = this.choque({ ...r, ...this.vals }, r); if (e) return { data: null, error: e } }
        for (const r of tocadas) Object.assign(r, this.vals)
        return { data: tocadas.map((r) => ({ ...r })), error: null }
      }
      if (this.op === "delete") { db[this.t] = filas.filter((r) => !pasa(r)); return { data: null, error: null } }
      let r = filas.filter(pasa).map((x) => ({ ...x }))
      if (this.orden) { const [c, asc] = this.orden; r.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)) }
      if (this.lim != null) r = r.slice(0, this.lim)
      return { data: this.uno ? r[0] ?? null : r, error: null }
    }
  }
  const sb = { db, ahora: T0, from: (t) => new Q(t) }
  return sb
}

const PU = { id: PUESTO, plant_id: PLANTA, nombre: "Canning · Indumix", sistema: "indumix", etapa: "lectura" }
const SIM = { id: OTRO, plant_id: PLANTA, nombre: "Canning · simulador", sistema: "simulador", etapa: "apagado" }
const iso = (ms) => new Date(ms).toISOString()
const desp = (id, minAntes, m3 = 8, extra = {}) => ({
  id, plant_id: PLANTA, remito: id.replace(/\D/g, "") || "1", remito_tipo: "R", created_at: iso(T0 - minAntes * 60000), mixer_id: `m-${id}`, formula_id: "f1",
  scheduled_dispatch_id: null, quantity_m3: m3, is_test_dispatch: false, mixers: { license_plate: `ZZ${id.replace(/\D/g, "").padStart(3, "0")}ZZ` }, ...extra,
})
function baseReal(extra = {}, o = {}) {
  return baseFalsa({ puestos_carga: [{ ...PU, activo: true }, { ...SIM, activo: true }], dispatches: [], cargas: [], cargas_eventos: [], alertas_carga: [], ...extra }, o)
}
let nEv = 0
const evento = (tipo, contador, datos = {}, o = {}) => ({ id: (++nEv).toString(16).padStart(32, "0"), tipo, at_pc: null, contador, fin_estimado: false, datos, ...o })

test("emparejador: rótulos + un solo despacho con los mismos m³ a 10 min → «por hora y m³», sin alerta (planta en A)", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 10), desp("d102", 30, 6)] })
  const r = await ES.procesarEventoCarga(sb, PU, evento("carga_terminada", 34, { receta: 1, m3: 8, camion: "Camion", observacion: "Observacion" }), iso(T0), T0)
  const c = sb.db.cargas[0]
  assert.equal(r.union, "por hora y m³")
  assert.equal(c.dispatch_id, "d101")
  assert.equal(c.union_remito, "por hora y m³")
  assert.equal(c.mixer_id, "m-d101")
  assert.equal(c.patente_planta, undefined)
  assert.equal(sb.db.alertas_carga.length, 0)
  assert.ok(sb.db.cargas_eventos.some((e) => e.tipo === "union" && e.detalle.modo === "automatico"))
})

test("emparejador: dos despachos con los mismos m³ a 10 y 15 min → NO une, alerta con 2 posibles", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 10), desp("d102", 15)] })
  await ES.procesarEventoCarga(sb, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)
  assert.equal(sb.db.cargas[0].dispatch_id, null)
  assert.equal(sb.db.alertas_carga.length, 1)
  assert.equal(sb.db.alertas_carga[0].titulo, "Carga de Indumix sin despacho (N° 34)")
  assert.deepEqual(sb.db.alertas_carga[0].detalle.posibles.map((x) => x.id), ["d101", "d102"])
})

test("emparejador: a 5 y 40 min → une el de 5; m³ distintos → no une", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 5), desp("d102", 40)] })
  await ES.procesarEventoCarga(sb, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)
  assert.equal(sb.db.cargas[0].dispatch_id, "d101")
  const sb2 = baseReal({ dispatches: [desp("d101", 5, 6)] })
  await ES.procesarEventoCarga(sb2, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)
  assert.equal(sb2.db.cargas[0].dispatch_id, null)
  // la regla pura
  assert.equal(A.emparejarPorHora({ fin: T0, m3: 8 }, [{ id: "a", at: T0 - 5 * 60000, m3: 8 }, { id: "b", at: T0 - 40 * 60000, m3: 8 }]).id, "a")
  assert.equal(A.emparejarPorHora({ fin: T0, m3: 8 }, [{ id: "a", at: T0 - 10 * 60000, m3: 8 }, { id: "b", at: T0 - 15 * 60000, m3: 8 }]).id, null)
  assert.equal(A.emparejarPorHora({ fin: null, m3: 8 }, [{ id: "a", at: T0, m3: 8 }]).id, null, "sin hora de fin no hay respaldo por hora")
})

test("emparejador: no toca cargas con despacho ni «no es de un despacho»; el despacho con carga SIMULADA sigue siendo candidato", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 5)] })
  const conDesp = { id: "c1", puesto_id: PUESTO, dispatch_id: "d999", fin_at: iso(T0), m3: 8, simulada: false, resolucion: null, created_at: iso(T0) }
  assert.deepEqual(await ES.emparejarAuto(sb, PU, conDesp, T0, { conAlerta: true }), { union: null, posibles: [] })
  const marcada = { ...conDesp, dispatch_id: null, resolucion: { modo: "sin_despacho" } }
  assert.deepEqual(await ES.emparejarAuto(sb, PU, marcada, T0, { conAlerta: true }), { union: null, posibles: [] })
  assert.equal(sb.db.alertas_carga.length, 0)
  // M2: un despacho con una carga simulada viva ya no es candidato (el índice de la base no deja unir otra)
  const sb2 = baseReal({ dispatches: [desp("d101", 5)], cargas: [{ id: "sim1", puesto_id: OTRO, dispatch_id: "d101", estado: "terminada", simulada: true, completa_carga_id: null, created_at: iso(T0 - 3600000) }] })
  const r = await ES.procesarEventoCarga(sb2, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)
  const real = sb2.db.cargas.find((c) => c.puesto_id === PUESTO)
  assert.ok(real, "la carga real se grabó")
  assert.equal(real.dispatch_id, null)
  assert.equal(r.accion, "creada")
  assert.deepEqual(sb2.db.alertas_carga[0].detalle.posibles, [])
  // carrera: otra carga toma el despacho entre la lectura y la unión → choque del índice → queda sin despacho (no se pierde)
  const sb3 = baseReal({ dispatches: [desp("d101", 5)] }, { antesDeActualizar: (t, v, db) => { if (t === "cargas" && v.dispatch_id === "d101" && !db.cargas.some((c) => c.id === "otra")) db.cargas.push({ id: "otra", puesto_id: PUESTO, dispatch_id: "d101", estado: "leida", completa_carga_id: null, created_at: iso(T0) }) } })
  await ES.procesarEventoCarga(sb3, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)
  const c3 = sb3.db.cargas.find((c) => c.contador_planta === 34)
  assert.equal(c3.dispatch_id, null)
  assert.match(sb3.db.alertas_carga[0].detalle.nota, /ya tenía otra carga/)
})

test("emparejador por la ruta vieja: choque con el índice → la carga se graba SIN despacho (no «duplicado»); el simulador, como antes", async () => {
  const rep = (n) => ({ numero: n, inicio_plc: "", fin_plc: "", cliente: "", camion: "ZZ 001 ZZ", observacion: "", m3: 8, m3_cargados: 8, receta: 1, receta_nombre: "", secuencia: 1, ciclos: 4, tiempo_ciclo: "", humedades: [], parada: false, lineas: [], extras: [] })
  // planta real: otra carga toma el despacho del camión justo antes de grabar (carrera) → choque del índice
  const sb = baseReal({ dispatches: [desp("d1", 20, 8, { mixers: { license_plate: "ZZ001ZZ" } })] }, { antesDeInsertar: (t, f, db) => { if (t === "cargas" && f.dispatch_id === "d1" && !db.cargas.some((c) => c.id === "otra")) db.cargas.push({ id: "otra", puesto_id: OTRO, dispatch_id: "d1", estado: "terminada", simulada: true, completa_carga_id: null, created_at: iso(T0) }) } })
  const r = await ES.registrarCargaIndumix(sb, PU, { pedido: "p1", reporte: rep(34), materiales: [], inicio_at: iso(T0 - 600000), fin_at: iso(T0), dia_planta: null, hora_estimada: false }, "Persona")
  assert.equal(r.duplicado, undefined)
  assert.equal(r.choque, true)
  assert.equal(sb.db.cargas.filter((c) => c.puesto_id === PUESTO).length, 1)
  assert.equal(sb.db.cargas.find((c) => c.puesto_id === PUESTO).dispatch_id, null)
  // simulador: el mismo despacho cuenta como usado (como hoy) → sin despacho y con alerta abierta
  const sb2 = baseReal({ dispatches: [desp("d1", 20, 8, { mixers: { license_plate: "ZZ001ZZ" } })], cargas: [{ id: "sim1", puesto_id: OTRO, dispatch_id: "d1", estado: "terminada", simulada: true, created_at: iso(T0 - 3600000) }] })
  const r2 = await ES.registrarCargaIndumix(sb2, SIM, { pedido: "p2", reporte: rep(7), materiales: [], inicio_at: iso(T0 - 600000), fin_at: iso(T0), dia_planta: null, hora_estimada: false }, "Persona")
  assert.equal(r2.union, null)
  const nueva = sb2.db.cargas.find((c) => c.id === r2.carga_id)
  assert.equal(nueva.simulada, true)
  assert.equal(nueva.dispatch_id, null)
  assert.equal(sb2.db.alertas_carga[0].estado, "abierta")
  assert.match(sb2.db.alertas_carga[0].titulo, /sin pasar por el sistema/)
  // simulador con un despacho libre por camión y hora: unido y alerta cerrada sola (como hoy)
  const sb3 = baseReal({ dispatches: [desp("d1", 20, 8, { mixers: { license_plate: "ZZ001ZZ" } })] })
  const r3 = await ES.registrarCargaIndumix(sb3, SIM, { pedido: "p3", reporte: rep(8), materiales: [], inicio_at: iso(T0 - 600000), fin_at: iso(T0), dia_planta: null, hora_estimada: false }, "Persona")
  assert.equal(r3.union, "por camión y hora")
  assert.equal(sb3.db.alertas_carga[0].estado, "cerrada_sola")
  // mismo pedido dos veces → duplicado
  assert.equal((await ES.registrarCargaIndumix(sb3, SIM, { pedido: "p3", reporte: rep(8), materiales: [], inicio_at: null, fin_at: null, dia_planta: null, hora_estimada: false }, "Persona")).duplicado, true)
  // planta real en A, unida por camión → sin alerta (9.5.4); sin fin → fin_at nulo (no "ahora")
  const sb4 = baseReal({ dispatches: [desp("d1", 20, 8, { mixers: { license_plate: "ZZ001ZZ" } })] })
  await ES.registrarCargaIndumix(sb4, PU, { pedido: "p4", reporte: rep(9), materiales: [], inicio_at: iso(T0 - 600000), fin_at: iso(T0), dia_planta: null, hora_estimada: false }, "Persona")
  assert.equal(sb4.db.alertas_carga.length, 0)
  const sb5 = baseReal()
  await ES.registrarCargaIndumix(sb5, PU, { pedido: "p5", reporte: rep(10), materiales: [], inicio_at: null, fin_at: null, dia_planta: null, hora_estimada: false }, "Persona")
  assert.equal(sb5.db.cargas[0].fin_at, null)
})

test("carga por contador: carga_nueva 34 dos veces → una carga; el reporte 34 la completa sin cambiar su despacho", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 5)] })
  await ES.procesarEventoCarga(sb, PU, evento("carga_nueva", 34, { receta: 1, m3: 8 }), iso(T0 - 300000), T0)
  await ES.procesarEventoCarga(sb, PU, evento("carga_nueva", 34, { receta: 1, m3: 8 }), iso(T0 - 300000), T0)
  assert.equal(sb.db.cargas.length, 1)
  const c = sb.db.cargas[0]
  assert.equal(c.contador_planta, 34)
  assert.equal(c.origen, "indumix")
  assert.equal(c.estado, "leida")
  assert.equal(c.simulada, false)
  assert.equal(c.dia_planta, "2026-12-17")
  // la elige el plantista
  assert.equal((await ES.unirCarga(sb, { puesto: PU, carga: { ...c }, dispatchId: "d101", usuario: "Persona", union: AS.UNION.planta, ahora: T0 })).ok, true)
  const P = "Receta.Reporte_WEB."
  const crudo = { [P + "NCarga"]: "34", [P + "HoraIni"]: "4:40 - 1/1/1970", [P + "HoraFin"]: "4:50 - 1/1/1970", [P + "M3"]: "8", [P + "Receta"]: "1" }
  const r = await ES.procesarReporte(sb, PU, { v: 1, instancia: "abcdef123456", pc_at: iso(T0), leido_pc_at: iso(T0), crudo, vivo: null, reloj_ref: { plc: "4:57 - 1/1/1970", pc_at: iso(T0) } }, { huella: "h1", deriva: 0, ahora: T0, corregir: (x) => x })
  assert.equal(r.carga_id, c.id)
  assert.equal(sb.db.cargas.length, 1)
  const x = sb.db.cargas[0]
  assert.equal(x.dispatch_id, "d101", "el reporte no cambia el despacho")
  assert.equal(x.fin_plc, "4:50 - 1/1/1970")
  assert.equal(x.fin_at, iso(T0 - 7 * 60000), "HoraFin pasada a hora real con el reloj leído en vivo")
  assert.equal(x.hora_estimada, true)
  // el mismo reporte otra vez: duplicado
  assert.equal((await ES.procesarReporte(sb, PU, { v: 1, instancia: "abcdef123456", pc_at: iso(T0), leido_pc_at: iso(T0), crudo, vivo: null, reloj_ref: null }, { huella: "h1", deriva: 0, ahora: T0, corregir: (x) => x })).duplicado, true)
})

test("próxima carga: elegida y después carga_nueva 34 → la fila pendiente pasa a leída con el 34 y «elegido en la planta»", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 3), desp("d102", 4)] })
  const r = await ES.elegirProxima(sb, PU, "d101", "Plantista", T0)
  assert.equal(r.ok, true)
  const p = sb.db.cargas[0]
  assert.equal(p.estado, "pendiente")
  assert.equal(p.origen, "indumix")
  assert.equal(p.dispatch_id, "d101")
  const e = await ES.procesarEventoCarga(sb, PU, evento("carga_nueva", 34, { receta: 1, m3: 8 }), iso(T0 + 60000), T0 + 60000)
  assert.equal(e.accion, "proxima")
  assert.equal(sb.db.cargas.length, 1)
  assert.equal(sb.db.cargas[0].estado, "leida")
  assert.equal(sb.db.cargas[0].contador_planta, 34)
  assert.equal(sb.db.cargas[0].union_remito, "elegido en la planta")
  assert.equal(sb.db.cargas[0].inicio_at, iso(T0 + 60000))
})

test("próxima carga: elegir otra cancela la primera («reemplazada»); vencida a las 2 h 1 min; visto_tarde 35 y 36 → se usa en la 35", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 3), desp("d102", 4)] })
  await ES.elegirProxima(sb, PU, "d101", "Plantista", T0)
  await ES.elegirProxima(sb, PU, "d102", "Plantista", T0 + 1000)
  const pend = sb.db.cargas.filter((c) => c.estado === "pendiente")
  assert.equal(pend.length, 1)
  assert.equal(pend[0].dispatch_id, "d102")
  const canc = sb.db.cargas.find((c) => c.dispatch_id === "d101")
  assert.equal(canc.estado, "cancelada")
  assert.equal(canc.resolucion.motivo, "reemplazada")
  // vencida
  const sb2 = baseReal({ dispatches: [desp("d101", 3)] })
  await ES.elegirProxima(sb2, PU, "d101", "Plantista", T0)
  sb2.db.cargas[0].created_at = iso(T0 - (2 * 3600000 + 60000))
  const e = await ES.procesarEventoCarga(sb2, PU, evento("carga_nueva", 34, { m3: 8 }), iso(T0), T0)
  assert.equal(e.accion, "creada")
  const nueva = sb2.db.cargas.find((c) => c.contador_planta === 34)
  assert.equal(nueva.union_remito ?? null, null)
  assert.equal(sb2.db.cargas[0].estado, "cancelada")
  assert.equal(sb2.db.cargas[0].resolucion.motivo, "venció")
  // H3: las vistas tarde (sin hora) no consumen la «Próxima carga» y no llevan dia_planta de hoy
  const sb3 = baseReal({ dispatches: [desp("d101", 3)] })
  await ES.elegirProxima(sb3, PU, "d101", "Plantista", T0)
  await ES.procesarEventoCarga(sb3, PU, evento("visto_tarde", 35), null, T0 + 1000)
  await ES.procesarEventoCarga(sb3, PU, evento("visto_tarde", 36), null, T0 + 1000)
  assert.equal(sb3.db.cargas.find((c) => c.dispatch_id === "d101").estado, "pendiente", "la próxima sigue esperando")
  for (const n of [35, 36]) { const c = sb3.db.cargas.find((x) => x.contador_planta === n); assert.equal(c.dispatch_id, null); assert.equal(c.dia_planta, null) }
  // la siguiente carga con hora sí la consume
  await ES.procesarEventoCarga(sb3, PU, evento("carga_nueva", 37, { m3: 8 }), iso(T0 + 60000), T0 + 60000)
  assert.equal(sb3.db.cargas.find((c) => c.dispatch_id === "d101").contador_planta, 37)
  // función pura
  assert.equal(AS.proximaVencida(iso(T0 - 2 * 3600000 - 60000), T0), true)
  assert.equal(AS.proximaVencida(iso(T0 - 3600000), T0), false)
})

test("próxima carga: despacho de otra planta, de prueba o con carga viva → rechazado; planta apagada → 409", async () => {
  const sb = baseReal({
    dispatches: [desp("d201", 3, 8, { plant_id: OTRA_PLANTA }), desp("d202", 3, 8, { is_test_dispatch: true }), desp("d203", 3)],
    cargas: [{ id: "k1", puesto_id: PUESTO, dispatch_id: "d203", estado: "leida", simulada: false, created_at: iso(T0) }],
  })
  assert.equal((await ES.elegirProxima(sb, PU, "d201", "P", T0)).status, 400)
  assert.equal((await ES.elegirProxima(sb, PU, "d202", "P", T0)).status, 400)
  assert.equal((await ES.elegirProxima(sb, PU, "d203", "P", T0)).status, 409)
  assert.equal((await ES.elegirProxima(sb, { ...PU, etapa: "apagado" }, "d203", "P", T0)).status, 409)
  assert.equal((await ES.elegirProxima(sb, SIM, "d203", "P", T0)).status, 400)
})

test("unir / desunir / sin despacho: permisos, simulada → 400, unir cierra la alerta, deshacer vuelve todo a nulo, cada uno deja su evento", async () => {
  // permisos (lo que controla la ruta antes de llamar)
  const hoy = { fin_at: iso(T0) }, ayer = { fin_at: iso(T0 - 86400000) }
  assert.equal(AS.accionParaUnir(hoy, T0), "cargar")
  assert.equal(AS.accionParaUnir(ayer, T0), "editar")
  const sinCargar = { tipo: "operario", permisos: { carga: { ver: true, cargar: false, editar: false, borrar: false } } }
  const plantista = { tipo: "operario", permisos: { carga: { ver: true, cargar: true, editar: false, borrar: false } } }
  assert.equal(puedeCon(sinCargar, "carga", AS.accionParaUnir(hoy, T0)), false, "sin carga.cargar → 403")
  assert.equal(puedeCon(plantista, "carga", AS.accionParaUnir(hoy, T0)), true)
  assert.equal(puedeCon(plantista, "carga", AS.accionParaUnir(ayer, T0)), false, "carga de ayer sin carga.editar → 403")
  const ruta = readFileSync(new URL("app/api/carga/[id]/route.ts", RAIZ), "utf8")
  assert.match(ruta, /accionParaUnir\(carga, Date\.now\(\)\) === "editar" && !puedeCon\(r\.sesion\.usuario, "carga", "editar"\)/)
  assert.match(ruta, /unir: "cargar", desunir: "cargar", sin_despacho: "cargar"/)

  const base = { id: "k1", puesto_id: PUESTO, origen: "indumix", estado: "leida", simulada: false, dispatch_id: null, contador_planta: 34, fin_at: iso(T0), created_at: iso(T0), resolucion: null }
  const sb = baseReal({ dispatches: [desp("d101", 3)], cargas: [{ ...base }], alertas_carga: [{ id: "a1", carga_id: "k1", tipo: "carga_desde_indumix", estado: "abierta", created_at: iso(T0) }] })
  assert.equal((await ES.unirCarga(sb, { puesto: PU, carga: { ...base, simulada: true }, dispatchId: "d101", usuario: "P", union: "elegido en la planta", ahora: T0 })).status, 400)
  assert.equal((await ES.unirCarga(sb, { puesto: SIM, carga: base, dispatchId: "d101", usuario: "P", union: "elegido en la planta", ahora: T0 })).status, 400)
  assert.equal((await ES.unirCarga(sb, { puesto: PU, carga: base, dispatchId: "d101", usuario: "P", union: "elegido en la planta", ahora: T0 })).ok, true)
  let k = sb.db.cargas[0]
  assert.equal(k.dispatch_id, "d101")
  assert.equal(k.remito, "101")
  assert.equal(k.remito_tipo, "R")
  assert.equal(k.union_remito, "elegido en la planta")
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  assert.equal((await ES.desunirCarga(sb, { puesto: PU, carga: { ...k }, usuario: "P", ahora: T0 })).ok, true)
  k = sb.db.cargas[0]
  for (const c of ["dispatch_id", "remito", "remito_tipo", "mixer_id", "formula_id", "pedido_id", "union_remito", "resolucion"]) assert.equal(k[c], null, c)
  assert.equal(sb.db.alertas_carga[0].estado, "abierta")
  assert.equal((await ES.marcarSinDespacho(sb, { puesto: PU, carga: { ...k }, motivo: "Prueba", usuario: "P", ahora: T0 })).ok, true)
  k = sb.db.cargas[0]
  assert.equal(k.resolucion.modo, "sin_despacho")
  assert.equal(k.union_remito, "sin despacho")
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  const modos = sb.db.cargas_eventos.filter((e) => e.tipo === "union").map((e) => e.detalle.modo)
  assert.deepEqual(modos, ["unir", "desunir", "sin_despacho"])
  // "No es de un despacho" sale de "Sin remito" con su propia etiqueta
  const fila = { despacho: null, extras: [], salida_gps: null, union: null, cargas: [{ id: "k1", origen: "indumix", simulada: false, estado: "leida", contador: 34, inicio_at: null, fin_at: iso(T0 - 3600000), m3: 8, m3_cargados: 8, ciclos: 4, receta_numero: 1, receta_ok: true, agua_distinta: false, autorizada: false, parada: null, completa_carga_id: null, materiales: [], plantista: null, patente_planta: null, observacion_planta: null, revisada: false, sin_despacho: true }] }
  const b = A.banderas(fila, T0)
  assert.ok(b.includes("noDespacho"))
  assert.ok(!b.includes("sinRemito"))
  assert.ok(A.banderas({ ...fila, cargas: [{ ...fila.cargas[0], sin_despacho: false }] }, T0).includes("sinRemito"))
  // un despacho con otra carga viva no se une
  const sb2 = baseReal({ dispatches: [desp("d101", 3)], cargas: [{ ...base }, { ...base, id: "k2", dispatch_id: "d101", contador_planta: 33 }] })
  assert.equal((await ES.unirCarga(sb2, { puesto: PU, carga: { ...base }, dispatchId: "d101", usuario: "P", union: "a mano", ahora: T0 })).status, 409)
})

test("lista para unir: de la planta, sin prueba, sin carga viva; los posibles primero; desde las 00:00 (antes de las 6, desde las 18 de ayer)", () => {
  const l = [
    { id: "a", plant_id: PLANTA, created_at: iso(T0 - 3600000), remito: "1", remito_tipo: "R", patente: "ZZ001ZZ", obra: "Obra uno", cliente: null, formula: null, m3: 8 },
    { id: "b", plant_id: PLANTA, created_at: iso(T0 - 600000), remito: "2", remito_tipo: "R", patente: null, obra: null, cliente: null, formula: null, m3: 6 },
    { id: "c", plant_id: OTRA_PLANTA, created_at: iso(T0), remito: "3", remito_tipo: "R", patente: null, obra: null, cliente: null, formula: null, m3: 8 },
    { id: "d", plant_id: PLANTA, created_at: iso(T0), remito: "4", remito_tipo: "X", patente: null, obra: null, cliente: null, formula: null, m3: 8, is_test_dispatch: true },
    { id: "e", plant_id: PLANTA, created_at: iso(T0 - 120000), remito: "5", remito_tipo: "R", patente: null, obra: null, cliente: null, formula: null, m3: 8 },
  ]
  const r = AS.despachosParaUnir(l, { plantId: PLANTA, conCarga: new Set(["e"]), posibles: ["a"], desde: T0 - 86400000 })
  assert.deepEqual(r.map((x) => [x.id, x.posible]), [["a", true], ["b", false]])
  assert.match(AS.renglonDespacho(l[0]), /^\d\d:\d\d · R 1 · ZZ001ZZ · Obra uno · 8 m³$/)
  const diez = Date.parse("2026-12-17T10:00:00-03:00"), cinco = Date.parse("2026-12-17T05:00:00-03:00")
  assert.equal(AS.desdeListaDia(diez), Date.parse("2026-12-17T00:00:00-03:00"))
  assert.equal(AS.desdeListaDia(cinco), Date.parse("2026-12-16T18:00:00-03:00"))
  // "¿Qué camión es?": de hoy, reales, sin despacho ni marca; la más vieja primero
  const cs = [
    { id: "1", origen: "indumix", simulada: false, estado: "leida", dispatch_id: null, resolucion: null, contador_planta: 35, created_at: iso(T0), inicio_at: iso(T0) },
    { id: "2", origen: "indumix", simulada: false, estado: "leida", dispatch_id: null, resolucion: null, contador_planta: 34, created_at: iso(T0 - 600000), inicio_at: iso(T0 - 600000) },
    { id: "3", origen: "indumix", simulada: false, estado: "leida", dispatch_id: "d", resolucion: null, contador_planta: 33, created_at: iso(T0), inicio_at: iso(T0) },
    { id: "4", origen: "indumix", simulada: false, estado: "leida", dispatch_id: null, resolucion: { modo: "sin_despacho" }, contador_planta: 32, created_at: iso(T0), inicio_at: iso(T0) },
    { id: "5", origen: "indumix", simulada: true, estado: "leida", dispatch_id: null, resolucion: null, contador_planta: 31, created_at: iso(T0), inicio_at: iso(T0) },
    { id: "6", origen: "indumix", simulada: false, estado: "pendiente", dispatch_id: null, resolucion: null, contador_planta: null, created_at: iso(T0), inicio_at: null },
    { id: "7", origen: "indumix", simulada: false, estado: "leida", dispatch_id: null, resolucion: null, contador_planta: 30, created_at: iso(T0), inicio_at: null, fin_at: null },
  ]
  assert.deepEqual(AS.cargasSinDespacho(cs, T0).map((x) => x.id), ["2", "1"])
})

test("estadoSenal: 10 s ok; 30 s demorada; 90 s sin señal; nulo sin señal; con Indumix caído, aparte", () => {
  assert.deepEqual(I.estadoSenal(iso(T0 - 10000), T0), { nivel: "ok", segundos: 10 })
  assert.deepEqual(I.estadoSenal(iso(T0 - 30000), T0), { nivel: "demorada", segundos: 30 })
  assert.deepEqual(I.estadoSenal(iso(T0 - 90000), T0), { nivel: "sin_senal", segundos: 90 })
  assert.deepEqual(I.estadoSenal(null, T0), { nivel: "sin_senal", segundos: null })
  assert.equal(I.estadoSenal(iso(T0 - 5000), T0, false).nivel, "indumix")
  assert.equal(I.pesosDesdeVivo({ valores: {} }), null, "sin las variables de los pesos, el dibujo no inventa pesos")
})

test("marcador: controla el origen, fija la huella (SRI) y la versión; un modo por marcador", () => {
  const huella = "sha384-" + "A".repeat(64)
  const m = I.armarMarcador({ base: I.baseMarcador("https://produccionrebucret.com"), huella, version: 1, modo: "propia" })
  assert.match(m, /^javascript:\(function\(\)\{/)
  assert.ok(m.includes('B="https://www.produccionrebucret.com"'), "producción siempre con www")
  assert.ok(m.includes(`H="${huella}"`))
  assert.ok(m.includes('s.integrity=H;s.crossOrigin="anonymous"'))
  assert.ok(m.includes('O=["http://192.168.0.10"]'))
  assert.ok(m.includes("/puente-rebucret"))
  assert.ok(!/\n|%/.test(m), "una línea, sin %")
  assert.equal(I.baseMarcador("https://rama-x.vercel.app"), "https://rama-x.vercel.app")
  assert.throws(() => I.armarMarcador({ base: "https://x", huella: "sha256-abc", version: 1, modo: "propia" }))
  assert.ok(I.armarMarcador({ base: "https://x", huella, version: 2, modo: "escuchar" }).includes('M="escuchar"'))
})

test("puestos: el real si existe (o el simulador si se elige); la migración agrega columnas, el puesto real y apaga el simulador", () => {
  const sim = { id: "s", sistema: "simulador" }, real = { id: "r", sistema: "indumix" }
  assert.equal(D.elegirPuesto([sim, real], null).id, "r")
  assert.equal(D.elegirPuesto([sim, real], "simulador").id, "s")
  assert.equal(D.elegirPuesto([sim], "real").id, "s")
  assert.equal(D.elegirPuesto([], null), null)
  const sql = readFileSync(new URL("supabase/migrations/202612171200_carga_puente_lectura.sql", RAIZ), "utf8")
  assert.match(sql, /ADD COLUMN IF NOT EXISTS vivo jsonb/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS vivo_at timestamptz/)
  assert.match(sql, /'Canning · Indumix', 'indumix', 'lectura', false/)
  assert.match(sql, /ON CONFLICT \(plant_id, sistema\) DO NOTHING/)
  assert.match(sql, /'Copia del simulador \(17\/12\)'/)
  assert.match(sql, /SET etapa = 'apagado'/)
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/)
  assert.doesNotMatch(sql, /create table|drop |delete from|truncate/i)
})

// ───────────────────────────── Revisión del 17/12 (H1 a H6 y M1 a M10) ─────────────────────────────

test("H1: si la base no contesta al leer la credencial o el puesto → 503 (el puente reintenta); 401 solo si no existe o no coincide", async () => {
  const { token, guardado } = CR.generarCredencial(PUESTO, "x")
  const tablas = {
    integraciones: [{ clave: CR.claveIntegracion(PUESTO), valor: JSON.stringify(guardado) }],
    puestos_carga: [{ id: PUESTO, plant_id: PLANTA, nombre: "Canning · Indumix", sistema: "indumix", etapa: "lectura", activo: true }],
  }
  const pedido = () => new Request("https://x/api/carga/puente/config", { headers: { Origin: "http://192.168.0.10", Authorization: `Bearer ${token}` } })
  const r1 = await PS.exigirPuente(pedido(), baseFalsa(tablas, { fallaSelect: ["integraciones"] }), ["http://192.168.0.10"])
  assert.equal(r1.respuesta.status, 503)
  assert.equal(r1.respuesta.headers.get("access-control-allow-origin"), "http://192.168.0.10")
  assert.equal((await PS.exigirPuente(pedido(), baseFalsa(tablas, { fallaSelect: ["puestos_carga"] }), ["http://192.168.0.10"])).respuesta.status, 503)
  assert.equal((await PS.exigirPuente(pedido(), baseFalsa({ ...tablas, integraciones: [] }), ["http://192.168.0.10"])).respuesta.status, 401)
  assert.equal(PR.decidir(503, {}), "reintenta")
  // el script, aun con el código rechazado, vuelve a probar la configuración cada ~5 min
  const tic = TEXTO_SCRIPT.slice(TEXTO_SCRIPT.indexOf("function tic()"), TEXTO_SCRIPT.indexOf("function enviarEstado("))
  assert.match(tic, /if \(S\.frenado && !S\.ocupado && S\.codigo && Date\.now\(\) >= \(S\.reintentoFrenado \|\| 0\)\) \{ S\.reintentoFrenado = Date\.now\(\) \+ 5 \* 60000; void bajarConfig\(true\) \}/)
  assert.match(TEXTO_SCRIPT, /function bajarConfig\(forzar\) \{\n\s+if \(!S\.codigo \|\| \(S\.frenado && !forzar\)\)/)
  assert.match(TEXTO_SCRIPT, /S\.config = j\n\s+S\.frenado = null/)
})

test("H2: después de un contador_reinicio, o con la hora lejos (≥ 3 h), el mismo número es OTRA carga", async () => {
  const vieja = { id: "v34", puesto_id: PUESTO, contador_planta: 34, estado: "leida", origen: "indumix", simulada: false, dispatch_id: "d900", inicio_at: iso(T0 - 2 * 3600000), created_at: iso(T0 - 2 * 3600000), resolucion: null }
  // reinicio registrado después de la vieja
  const sb = baseReal({ cargas: [{ ...vieja }], cargas_eventos: [{ id: "e1", puesto_id: PUESTO, tipo: "contador_reinicio", created_at: iso(T0 - 3600000), at: iso(T0 - 3600000) }] })
  const r = await ES.procesarEventoCarga(sb, PU, evento("carga_nueva", 34, { m3: 8 }), iso(T0), T0)
  assert.equal(r.accion, "creada")
  assert.equal(sb.db.cargas.length, 2)
  assert.equal(sb.db.cargas.find((c) => c.id === "v34").dispatch_id, "d900", "la vieja no se toca")
  // sin reinicio, pero la vieja es de hace 4 h: otra carga
  const sb2 = baseReal({ cargas: [{ ...vieja, inicio_at: iso(T0 - 4 * 3600000), created_at: iso(T0 - 4 * 3600000) }] })
  assert.equal((await ES.procesarEventoCarga(sb2, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)).accion, "creada")
  // a 1 h: la misma
  const sb3 = baseReal({ cargas: [{ ...vieja, inicio_at: iso(T0 - 3600000), created_at: iso(T0 - 3600000) }] })
  assert.equal((await ES.procesarEventoCarga(sb3, PU, evento("carga_nueva", 34, { m3: 8 }), iso(T0), T0)).accion, "ya_estaba")
  assert.equal(sb3.db.cargas.length, 1)
})

test("H2: un reporte atrasado (> 12 h) completa su carga por HoraIni/HoraFin, sin duplicar; un HoraFin distinto es otra carga", async () => {
  const P = "Receta.Reporte_WEB."
  const crudo = { [P + "NCarga"]: "34", [P + "HoraIni"]: "4:40 - 1/1/1970", [P + "HoraFin"]: "4:50 - 1/1/1970", [P + "M3"]: "8" }
  const cuerpo = { v: 1, instancia: "abcdef123456", pc_at: iso(T0), leido_pc_at: iso(T0), crudo, vivo: null, reloj_ref: null }
  const op = (h) => ({ huella: h, deriva: 0, ahora: T0, corregir: (x) => x })
  const atrasada = { id: "a34", puesto_id: PUESTO, contador_planta: 34, estado: "leida", origen: "indumix", simulada: false, dispatch_id: null, fin_at: iso(T0 - 20 * 3600000), fin_plc: "4:50 - 1/1/1970", inicio_plc: "4:40 - 1/1/1970", created_at: iso(T0 - 20 * 3600000), resolucion: null, hora_estimada: false }
  const sb = baseReal({ cargas: [{ ...atrasada }] })
  const r = await ES.procesarReporte(sb, PU, cuerpo, op("h-atr"))
  assert.equal(r.carga_id, "a34")
  assert.equal(sb.db.cargas.length, 1)
  // la de hoy con el mismo número pero otro HoraFin no se pisa: el reporte crea otra
  // (con hora estimada, así no sirve de referencia para pasar HoraFin a hora real)
  const hoy = { ...atrasada, id: "h34", created_at: iso(T0 - 3600000), fin_at: iso(T0 - 3600000), fin_plc: "9:10 - 1/1/1970", inicio_plc: "9:00 - 1/1/1970", hora_estimada: true }
  const sb2 = baseReal({ cargas: [{ ...hoy }] })
  const r2 = await ES.procesarReporte(sb2, PU, cuerpo, op("h-otro"))
  assert.notEqual(r2.carga_id, "h34")
  assert.equal(sb2.db.cargas.length, 2)
  assert.equal(sb2.db.cargas.find((c) => c.id === "h34").fin_plc, "9:10 - 1/1/1970")
  assert.equal(sb2.db.cargas.find((c) => c.id === r2.carga_id).dia_planta, null, "sin hora conocida no lleva el día de hoy")
})

test("H3: un salto de más de 10 en el contador → un solo contador_salto, sin cargas; hasta 10, vistas tarde", async () => {
  const { ev } = correr([[T0, lect()], [T0 + 3000, lect({ [V.contador]: "50" })]])
  assert.deepEqual(ev.map((e) => [e.tipo, e.contador, e.datos.de, e.datos.a]), [["contador_salto", 50, 33, 50]])
  assert.equal(correr([[T0, lect()], [T0 + 3000, lect({ [V.contador]: "43" })]]).ev.filter((e) => e.tipo === "visto_tarde").length, 10)
  // en el servidor no es un evento de carga
  assert.ok(I.TIPOS_EVENTO.includes("contador_salto"))
  assert.ok(!I.EVENTOS_DE_CARGA.includes("contador_salto"))
  const sb = baseReal()
  const r = await ES.procesarEventosEstado(sb, PU, [evento("contador_salto", 50, { de: 33, a: 50 }, { at_pc: iso(T0) })], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.deepEqual(Object.values(r), ["ok"])
  assert.equal(sb.db.cargas.length, 0)
})

test("H4: si una persona unió o deshizo la unión, el automático no vuelve a tocar la carga (tampoco M1)", async () => {
  const base = { id: "k1", puesto_id: PUESTO, origen: "indumix", estado: "leida", simulada: false, dispatch_id: null, contador_planta: 34, m3: 8, fin_at: iso(T0), created_at: iso(T0 - 600000), resolucion: null }
  const sb = baseReal({ dispatches: [desp("d101", 10)], cargas: [{ ...base }] })
  // la unió una persona y después la deshizo
  await ES.unirCarga(sb, { puesto: PU, carga: { ...base }, dispatchId: "d101", usuario: "Persona", union: "elegido en la planta", ahora: T0 })
  await ES.desunirCarga(sb, { puesto: PU, carga: { ...sb.db.cargas[0] }, usuario: "Persona", ahora: T0 })
  assert.equal(await ES.tocadaPorPersona(sb, "k1"), true)
  const r = await ES.emparejarAuto(sb, PU, { ...sb.db.cargas[0] }, T0, { conAlerta: true })
  assert.equal(r.union, null)
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 60000), 0)
  assert.equal(sb.db.cargas[0].dispatch_id, null)
  // la unión del puente (automática) no cuenta como persona
  const sb2 = baseReal({ cargas: [{ ...base }], cargas_eventos: [{ id: "u", carga_id: "k1", puesto_id: PUESTO, tipo: "union", usuario: ES.USUARIO_PUENTE, created_at: iso(T0) }] })
  assert.equal(await ES.tocadaPorPersona(sb2, "k1"), false)
})

test("M1: una carga sin despacho se une cuando el despacho se graba después (en el próximo estado)", async () => {
  const sb = baseReal()
  await ES.procesarEventoCarga(sb, PU, evento("carga_terminada", 34, { m3: 8 }), iso(T0), T0)
  assert.equal(sb.db.cargas[0].dispatch_id, null)
  sb.db.dispatches.push(desp("d101", -5)) // grabado 5 min DESPUÉS del fin
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 6 * 60000), 1)
  assert.equal(sb.db.cargas[0].dispatch_id, "d101")
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  // las de hace más de 2 h no
  const sb2 = baseReal({ dispatches: [desp("d101", 5)], cargas: [{ id: "k", puesto_id: PUESTO, origen: "indumix", estado: "leida", simulada: false, dispatch_id: null, m3: 8, contador_planta: 3, fin_at: iso(T0), created_at: iso(T0 - 3 * 3600000), resolucion: null }] })
  assert.equal(await ES.reintentarAuto(sb2, PU, T0), 0)
})

test("M4 y M5: cada evento se graba primero (el mismo id no se procesa dos veces); si el proceso falla se borra; tope de 30 cargas por hora", async () => {
  const sb = baseReal()
  const e = evento("carga_nueva", 34, { m3: 8 }, { at_pc: iso(T0) })
  assert.deepEqual(Object.values(await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: T0, instancia: "abcdef123456" })), ["ok"])
  assert.deepEqual(Object.values(await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: T0, instancia: "abcdef123456" })), ["duplicado"])
  assert.equal(sb.db.cargas.length, 1)
  const ev = sb.db.cargas_eventos.find((x) => x.pedido === `pte:${e.id}`)
  assert.equal(ev.carga_id, sb.db.cargas[0].id)
  assert.equal(ev.detalle.accion, "creada")
  // el proceso falla → el evento se borra (el puente lo reintenta)
  const sb2 = baseReal({}, { antesDeInsertar: (t) => { if (t === "cargas") throw new Error("base caída") } })
  const e2 = evento("carga_nueva", 35, { m3: 8 }, { at_pc: iso(T0) })
  await assert.rejects(ES.procesarEventosEstado(sb2, PU, [e2], { deriva: 0, ahora: T0, instancia: "abcdef123456" }))
  assert.equal(sb2.db.cargas_eventos.some((x) => x.pedido === `pte:${e2.id}`), false)
  // tope por hora
  const muchos = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, puesto_id: PUESTO, tipo: "carga_nueva", created_at: iso(T0 - 60000 * (i + 1)) }))
  const sb3 = baseReal({ cargas_eventos: muchos })
  const r3 = await ES.procesarEventosEstado(sb3, PU, [evento("carga_nueva", 99, { m3: 8 }, { at_pc: iso(T0) })], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.deepEqual(Object.values(r3), ["rechazado"])
  assert.equal(sb3.db.cargas.length, 0)
  assert.ok(sb3.db.cargas_eventos.some((x) => x.tipo === "tope_cargas"))
  const ruta = readFileSync(new URL("app/api/carga/puente/estado/route.ts", RAIZ), "utf8")
  assert.match(ruta, /procesarEventosEstado\(sb, x\.puesto, c\.eventos/)
  assert.match(ruta, /reintentarAuto\(sb, x\.puesto, ahora\)/)
})

test("H5: lo del puente falso queda marcado (pedido falso-…, «Puente falso») y --limpiar borra solo eso; 0,7 m³ por defecto", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 3)] })
  const r = await ES.procesarEventosEstado(sb, PU, [evento("carga_terminada", 34, { m3: 0.7 }, { at_pc: iso(T0) })], { deriva: 0, ahora: T0, instancia: "falso0011223344" })
  assert.deepEqual(Object.values(r), ["ok"])
  const c = sb.db.cargas[0]
  assert.equal(c.created_by, ES.USUARIO_FALSO)
  assert.equal(c.nota, ES.NOTA_FALSO)
  assert.equal(c.dispatch_id, null, "0,7 m³ no coincide con el despacho de 8")
  assert.ok(sb.db.cargas_eventos.some((e) => e.pedido?.startsWith("falso-") && e.carga_id === c.id))
  // la instancia del puente real (hexadecimal) nunca empieza con "falso"
  assert.doesNotMatch(TEXTO_SCRIPT.match(/var INSTANCIA = [^\n]+/)[0], /falso/)
  const f = readFileSync(new URL("scripts/puente-falso.mjs", RAIZ), "utf8")
  assert.match(f, /const M3 = Number\(arg\("--m3", 0\.7\)\)/)
  assert.match(f, /FUERA DE HORARIO/)
  assert.match(f, /const INSTANCIA = "falso"/)
  assert.ok(f.includes(`const USUARIO_FALSO = "${ES.USUARIO_FALSO}"`) && f.includes(`const NOTA_FALSO = "${ES.NOTA_FALSO}"`) && f.includes(`const PREFIJO_FALSO = "${ES.PREFIJO_FALSO}"`))
  const lim = f.slice(f.indexOf("async function limpiar()"), f.indexOf("console.log(\"Puente falso: probalo"))
  assert.match(lim, /WHERE created_by = \$1 OR nota = \$2/)
  assert.match(lim, /if \(!SI\) \{ await cli\.query\("ROLLBACK"\)/)
  assert.ok(lim.indexOf("ROLLBACK") < lim.indexOf("DELETE FROM"), "sin --si no se borra nada")
  for (const m of lim.matchAll(/DELETE FROM public\.(\w+) WHERE ([^"]+)"/g)) assert.match(m[2], /ANY\(\$\d::uuid\[\]\)|LIKE \$1/, `${m[1]}: solo lo marcado`)
  const spec = readFileSync(new URL("docs/specs/2026-12-17-puente-lectura-pestana.md", RAIZ), "utf8")
  assert.match(spec, /No hay "despacho de prueba"/)
  assert.match(spec, /creados entre `fin − 120 min` y `fin \+ 60 min`/)
  assert.match(spec, /Probar la «Próxima carga»\s+con la planta recién después de P5/)
})

test("M3, M6, M7, M8 y M9: ruta vieja solo del simulador, auditoría con created_at, «Deshacer» de un «Cambiar», migración y encabezados", () => {
  const vieja = readFileSync(new URL("app/api/carga/indumix/route.ts", RAIZ), "utf8")
  assert.match(vieja, /if \(puesto\.sistema !== "simulador"\) return error\(/)
  const aud = readFileSync(new URL("components/carga/auditoria-carga.tsx", RAIZ), "utf8")
  assert.match(aud, /accionParaUnir\(\{ fin_at: c\.fin_at, inicio_at: c\.inicio_at, created_at: c\.created_at \}, ahora\)/)
  assert.equal(AS.accionParaUnir({ created_at: iso(T0) }, T0), "cargar")
  assert.equal(AS.accionParaUnir({ created_at: iso(T0 - 86400000) }, T0), "editar")
  assert.deepEqual(AS.deshacerUnion("d-antes"), { accion: "unir", dispatch_id: "d-antes" })
  assert.deepEqual(AS.deshacerUnion(null), { accion: "desunir" })
  const sql = readFileSync(new URL("supabase/migrations/202612171200_carga_puente_lectura.sql", RAIZ), "utf8")
  assert.match(sql, /El simulador hoy \(17\/12\) está en 'arranque'/)
  assert.match(sql, /SET etapa = 'arranque' WHERE sistema = 'simulador'/)
  const cfg = readFileSync(new URL("next.config.mjs", RAIZ), "utf8")
  assert.match(cfg, /\{ key: "X-Content-Type-Options", value: "nosniff" \}/)
  assert.ok(cfg.split("\n").slice(0, -1).every((l) => l.endsWith("\r")), "con CRLF como el original")
})

// ───────────────────────────── Carga real del 17/12 (spec 0.2) ─────────────────────────────

const AR = (hms) => Date.parse(`2026-12-17T${hms}-03:00`)
/** La secuencia EXACTA capturada en Canning el 17/12 (6 m³ en 4 ciclos), como cambios de las variables. */
const CAMBIOS_17_12 = [
  ["11:17:40", { ciclo: "1", cont: "34", proceso: "Cargando Agua ANTICIPADA" }],
  ["11:17:43", { camion: "AA - 303" }],
  ["11:18:06", { proceso: "Cargando Arido 2" }],
  ["11:18:09", { proceso: "Carga" }],
  ["11:18:35", { proceso: "Cargando Agua" }],
  ["11:19:25", { remito: "1141" }],
  ["11:19:38", { ciclo: "2", proceso: "Cargando Agua ANTICIPADA" }],
  ["11:20:04", { proceso: "Cargando Arido 2" }],
  ["11:20:09", { proceso: "Carga" }],
  ["11:22:07", { proceso: "Cargando Agua" }],
  ["11:23:11", { ciclo: "3", proceso: "Cargando Agua ANTICIPADA" }],
  ["11:23:36", { proceso: "Cargando Arido 2" }],
  ["11:23:42", { proceso: "Carga" }],
  ["11:24:21", { proceso: "SUSPENCION" }],
  ["11:28:34", { proceso: "Marcha" }],
  ["11:28:53", { proceso: "Cargando Agua" }],
  ["11:29:58", { ciclo: "4", proceso: "Cargando Agua ANTICIPADA" }],
  ["11:30:24", { proceso: "Cargando Arido 2" }],
  ["11:30:25", { proceso: "SUSPENCION" }],
  ["11:30:28", { proceso: "Carga" }],
  ["11:37:24", { camion: "Camion", remito: "Observacion", ciclo: "0", proceso: "Fin" }],
]
const NOMBRE = { ciclo: V.ciclo, cont: V.contador, proceso: V.proceso, camion: V.camion, remito: V.observacion }
/** Lecturas cada 3 s (y en cada cambio) de 11:17:30 a 11:38:30, con lo que diría Indumix en cada momento. */
function lecturas17_12() {
  const inicial = lect({ [V.contador]: "33", [V.ciclo]: "4", [V.ciclos]: "4", [V.m3]: "6", [V.m3_ciclo]: "1,5", [V.proceso]: "Fin" }).valores
  const tiempos = new Set(CAMBIOS_17_12.map(([h]) => AR(h)))
  for (let t = AR("11:17:30"); t <= AR("11:38:30"); t += 3000) tiempos.add(t)
  return [...tiempos].sort((a, b) => a - b).map((t) => {
    const v = { ...inicial }
    for (const [h, c] of CAMBIOS_17_12) if (AR(h) <= t) for (const [k, x] of Object.entries(c)) v[NOMBRE[k]] = x
    return [t, { ok: true, valores: v }]
  })
}

test("carga real del 17/12: el contador sube al arrancar; fin REAL con Proceso «Fin» y NaCiclo 0; camión y remito guardados; suspensiones y ciclos", () => {
  assert.equal(I.CONTADOR_SUBE_AL, "inicio")
  const { ev, memo } = correr(lecturas17_12(), { sube_al: I.CONTADOR_SUBE_AL })
  const deCarga = ev.filter((e) => !["proceso", "pb_inicio", "pb_parada"].includes(e.tipo))
  const hora = (t) => (t == null ? null : new Date(t).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour12: false }))
  assert.deepEqual(deCarga.map((e) => [e.tipo, e.contador, hora(e.at)]), [
    ["carga_nueva", 34, "11:17:40"],
    ["datos_carga", 34, "11:17:43"],
    ["datos_carga", 34, "11:19:25"],
    ["suspendida", 34, "11:24:21"],
    ["reanudada", 34, "11:28:34"],
    ["suspendida", 34, "11:30:25"],
    ["reanudada", 34, "11:30:28"],
    ["fin_sospechado", 34, "11:37:24"],
  ])
  assert.deepEqual(deCarga[1].datos, { camion: "AA - 303", observacion: null })
  assert.deepEqual(deCarga[2].datos, { camion: "AA - 303", observacion: "1141" })
  assert.deepEqual([deCarga[4].datos.duracion_s, deCarga[6].datos.duracion_s], [253, 3])
  const fin = deCarga[7]
  assert.equal(fin.fin_estimado, false, "fin real, no estimado")
  assert.deepEqual(fin.datos, { por: "proceso_fin", camion: "AA - 303", observacion: "1141", suspendido_s: 256, suspensiones: 2, ciclos_s: "118,213,407,446", total_s: 1184 })
  assert.equal(memo.abierta, null)
  assert.equal(memo.estado, "libre")
  // el respaldo por ciclos habría cerrado la carga a las 11:37:15 (antes del fin real): con el Proceso no se estima
  assert.equal(ev.filter((e) => e.tipo === "fin_sospechado").length, 1)
  // todo lo que sale pasa la validación del servidor
  for (const e of deCarga) assert.equal(I.validarEvento({ id: "a".repeat(32), tipo: e.tipo, at_pc: new Date(e.at).toISOString(), contador: e.contador, fin_estimado: !!e.fin_estimado, datos: e.datos }).ok, true, e.tipo)
})

test("carga real del 17/12 en el servidor: se une por el remito apenas lo escriben; el fin queda con hora real y los datos de la carga", async () => {
  const aEvento = (e, i) => ({ id: (0xabc000 + i).toString(16).padStart(32, "0"), tipo: e.tipo, at_pc: e.at != null ? new Date(e.at).toISOString() : null, contador: e.contador, fin_estimado: !!e.fin_estimado, datos: e.datos || {} })
  const evs = correr(lecturas17_12(), { sube_al: "inicio" }).ev.map(aEvento)
  const ahora = AR("11:37:30")
  // un despacho con el remito 1141 (inventado) de 6 m³ y otro de 6 m³ más cerca en la hora: gana el remito
  const d1141 = { ...desp("d1141", 0), remito: "1141", created_at: new Date(AR("11:10:00")).toISOString(), quantity_m3: 6, mixers: { license_plate: "ZZ083ZZ" } }
  const dOtro = { ...desp("d7", 0), remito: "7", created_at: new Date(AR("11:15:00")).toISOString(), quantity_m3: 6 }
  const sb = baseReal({ dispatches: [d1141, dOtro] })
  for (const e of evs) await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: e.at_pc ? Date.parse(e.at_pc) : ahora, instancia: "abcdef123456" })
  const c = sb.db.cargas.find((x) => x.contador_planta === 34)
  assert.equal(c.dispatch_id, "d1141")
  assert.equal(c.union_remito, "por remito (Observación)")
  assert.equal(c.observacion_planta, "1141")
  assert.equal(c.patente_planta, "AA - 303")
  assert.equal(c.inicio_at, new Date(AR("11:17:40")).toISOString())
  assert.equal(c.fin_at, new Date(AR("11:37:24")).toISOString())
  assert.equal(c.hora_estimada, false)
  assert.equal(c.m3, 6)
  const unio = sb.db.cargas_eventos.find((x) => x.tipo === "union" && x.detalle.modo === "automatico")
  assert.equal(unio.at, new Date(AR("11:19:25")).toISOString(), "se une apenas escriben el remito, durante la carga")
  const evFin = sb.db.cargas_eventos.find((x) => x.tipo === "fin_sospechado")
  assert.equal(evFin.detalle.suspendido_s, 256)
  assert.equal(evFin.detalle.ciclos_s, "118,213,407,446")
  assert.equal(evFin.detalle.total_s, 1184)
  assert.equal(sb.db.alertas_carga.length, 0, "unida: sin alerta")
  assert.ok(!sb.db.cargas_eventos.some((x) => x.tipo === "suspendida" && x.detalle.alerta), "las suspensiones no son alertas")
})

test("patente escrita a medias en Indumix: «ZZ - 083» = ZZ083ZZ (mínimo 5 caracteres y 3 números); por camión y hora al terminar", async () => {
  assert.equal(A.mismaPatente("ZZ - 083", "ZZ083ZZ"), true)
  assert.equal(A.mismaPatente("ZZ 083 ZZ", "ZZ083ZZ"), true)
  assert.equal(A.mismaPatente("083", "ZZ083ZZ"), false, "muy corta")
  assert.equal(A.mismaPatente("ZZ - 08", "ZZ083ZZ"), false, "con menos de 3 números")
  assert.equal(A.mismaPatente("ZZ - 084", "ZZ083ZZ"), false)
  const sb = baseReal({ dispatches: [{ ...desp("d5", 20), quantity_m3: 9, mixers: { license_plate: "ZZ083ZZ" } }, { ...desp("d6", 10), quantity_m3: 9 }] })
  await ES.procesarEventoCarga(sb, PU, evento("carga_nueva", 34, { m3: 6 }), iso(T0 - 600000), T0 - 600000)
  await ES.procesarEventoCarga(sb, PU, evento("fin_sospechado", 34, { camion: "ZZ - 083", observacion: null }), iso(T0), T0)
  const c = sb.db.cargas[0]
  assert.equal(c.dispatch_id, "d5")
  assert.equal(c.union_remito, "por camión y hora")
  assert.equal(c.patente_planta, "ZZ - 083")
})

// ───────────────────────────── Recetas editadas en la pantalla RECETAS de Indumix (solo mirar) ─────────────────────────────
// Datos inventados: «PRUEBA H30» no es una receta real.
const RE = I.PREFIJO_RECETA
const receta13 = { Nombre: "PRUEBA H30", Arido1: "950", Arido2: "231", Arido3: "694", Arido4: "0", Cemento1: "350", Cemento2: "0", Agua1: "110", Aditivo1: "2800", Aditivo2: "0", SecArido1: "2", SecArido2: "3", SecArido3: "1", SecArido4: "0", Habilitado: "1" }
const receta14 = { ...receta13, Nombre: "PRUEBA H21", Arido1: "1000", Cemento1: "280", Agua1: "120" }
/** Una lectura del editor: neReceta abierta, sus campos, el pulso de GUARDAR y las banderas. */
const lr = (abierta, campos, o = {}) => ({
  ok: true,
  valores: {
    "Receta.neReceta": String(abierta), "Receta.beReceta": "0", "Receta.CopiaReceta": "0", "Receta.PegaReceta": "0", "Receta.ModifReceta": "0", "Receta.CancelReceta": "0",
    ...Object.fromEntries(Object.entries(campos).map(([k, v]) => [RE + k, v])), ...o,
  },
})
function correrRecetas(seq, memo = null) {
  let m = memo
  const ev = []
  for (const [t, l] of seq) {
    const r = PR.detectarReceta(m, l, t)
    m = r.memo
    for (const e of JSON.parse(JSON.stringify(r.eventos))) ev.push(e)
  }
  return { memo: m, ev }
}
/** El evento como lo encola y lo manda el script (enviarEstado). */
const cuerpoDeReceta = (e, id = "c".repeat(32)) => ({ id, tipo: e.tipo, at_pc: new Date(e.at).toISOString(), contador: null, fin_estimado: false, datos: e.datos })

test("recetas: la lista que mira el script es la del sistema (mismos nombres y mismos máximos)", () => {
  assert.deepEqual([...PR.VARIABLES_RECETA], I.VARIABLES_RECETA)
  assert.deepEqual(JSON.parse(JSON.stringify(PR.CAMPOS_RECETA)), I.LISTA_CAMPOS_RECETA.map((c) => [c, I.CAMPOS_RECETA[c].max]))
  for (const v of I.VARIABLES_RECETA) assert.match(v, I.RE_VARIABLE)
  assert.ok(I.VARIABLES_RECETA.includes("Receta.neReceta") && !I.VARIABLES_RECETA.includes("@GV.nReceta"), "editar = neReceta; @GV.nReceta es la de cargar")
  assert.ok(I.VARIABLES_RECETA.length <= 40, "entra en un solo pedido")
})

test("recetas: abrir la 13, cambiar Cemento1 350 → 365 y Agua1 110 → 105, GUARDAR (beReceta 1/0) → UN receta_editada «guardada»", () => {
  const seq = [
    [T0, lr(1, { ...receta13, Nombre: "OTRA" })], // el puente arranca con la 1 abierta: foto, nada
    [T0 + 3000, lr(13, receta13)], // abre la 13
    [T0 + 6000, lr(13, receta13)],
    [T0 + 9000, lr(13, { ...receta13, Cemento1: "365" })],
    [T0 + 12000, lr(13, { ...receta13, Cemento1: "365", Agua1: "105" })],
    [T0 + 15000, lr(13, { ...receta13, Cemento1: "365", Agua1: "105" }, { "Receta.beReceta": "1" })],
    [T0 + 18000, lr(13, { ...receta13, Cemento1: "365", Agua1: "105" })],
    ...cada3(25, T0 + 21000, () => lr(13, { ...receta13, Cemento1: "365", Agua1: "105" })), // queda abierta, sin tocar
  ]
  const { ev, memo } = correrRecetas(seq)
  assert.equal(ev.length, 1, "un solo evento por la edición")
  const e = ev[0]
  assert.equal(e.tipo, "receta_editada")
  assert.equal(e.contador, null)
  assert.equal(e.at, T0 + 12000, "hora del último cambio")
  assert.deepEqual({ ...e.datos, cambios: undefined }, { receta: 13, nombre: "PRUEBA H30", estado: "guardada", por: "quieto", cambios: undefined })
  assert.deepEqual(e.datos.cambios, [{ campo: "Cemento1", antes: 350, despues: 365 }, { campo: "Agua1", antes: 110, despues: 105 }])
  // lo que manda el script pasa la validación del sistema
  const v = I.validarEvento(cuerpoDeReceta(e))
  assert.equal(v.ok, true, v.error)
  assert.equal(v.evento.tipo, "receta_editada")
  // después del aviso, la foto nueva es la editada: otro cambio es otro evento
  const r2 = correrRecetas([[T0 + 200000, lr(13, { ...receta13, Cemento1: "370", Agua1: "105" })], [T0 + 203000, lr(14, receta14)]], memo)
  assert.equal(r2.ev.length, 1)
  assert.deepEqual(r2.ev[0].datos.cambios, [{ campo: "Cemento1", antes: 365, despues: 370 }])
  assert.equal(r2.ev[0].datos.estado, "sin_confirmar", "el pulso no se vio")
  assert.equal(r2.ev[0].datos.por, "cambio_de_receta")
})

test("recetas: sin ver el pulso de GUARDAR → «sin_confirmar»; el pulso visto antes del último cambio tampoco alcanza", () => {
  const base = [[T0, lr(13, receta13)], [T0 + 3000, lr(13, receta13)]]
  let r = correrRecetas([...base, [T0 + 6000, lr(13, { ...receta13, Cemento1: "365" })], [T0 + 9000, lr(14, receta14)]])
  assert.deepEqual(r.ev.map((e) => [e.datos.receta, e.datos.estado, e.datos.por]), [[13, "sin_confirmar", "cambio_de_receta"]])
  r = correrRecetas([...base, [T0 + 6000, lr(13, { ...receta13, Cemento1: "365" }, { "Receta.beReceta": "1" })], [T0 + 9000, lr(13, { ...receta13, Cemento1: "365", Agua1: "105" })], [T0 + 12000, lr(14, receta14)]])
  assert.equal(r.ev.length, 1)
  assert.equal(r.ev[0].datos.estado, "sin_confirmar")
  assert.equal(r.ev[0].datos.cambios.length, 2)
})

test("recetas: abrir y cerrar sin cambios → nada; tocar y volver a dejar el valor → nada; la primera lectura no inventa nada", () => {
  let r = correrRecetas([[T0, lr(1, receta14)], ...cada3(5, T0 + 3000, () => lr(13, receta13)), [T0 + 20000, lr(14, receta14)], ...cada3(30, T0 + 23000, () => lr(14, receta14))])
  assert.equal(r.ev.length, 0)
  r = correrRecetas([[T0, lr(13, receta13)], [T0 + 3000, lr(13, { ...receta13, Agua1: "100" })], [T0 + 6000, lr(13, receta13)], [T0 + 9000, lr(14, receta14)]])
  assert.equal(r.ev.length, 0, "volvió al valor original")
  r = correrRecetas([[T0, lr(13, { ...receta13, Cemento1: "999" })]])
  assert.equal(r.ev.length, 0, "arranca con la receta ya tocada: es la foto")
  r = correrRecetas([[T0, lr(21, receta13)], [T0 + 3000, lr(0, receta13)], [T0 + 6000, lr(13, receta13)]])
  assert.equal(r.ev.length, 0, "neReceta fuera de 1..20 no es una receta abierta")
})

test("recetas: elegir una receta para CARGAR (@GV.nReceta) no es editar", () => {
  // @GV.nReceta cambia 1 → 13 y arranca una carga; el editor sigue con la 13 abierta y sin tocar
  const seq = cada3(40, T0, (i) => lr(13, receta13, { "@GV.nReceta": i < 5 ? "1" : "13" }))
  assert.equal(correrRecetas(seq).ev.length, 0)
  const c = correr(cada3(40, T0, (i) => lect({ [V.receta]: i < 5 ? "1" : "13" })))
  assert.equal(c.ev.filter((e) => e.tipo === "receta_editada").length, 0, "la detección de cargas nunca manda receta_editada")
})

test("recetas: el editor todavía no cargó la receta nueva (lectura a medias) → sin evento; Indumix sin responder → la sesión sigue", () => {
  // abre la 14 pero la primera lectura trae los valores de la 13; la siguiente, los de la 14
  let r = correrRecetas([[T0, lr(13, receta13)], [T0 + 3000, lr(14, receta13)], [T0 + 6000, lr(14, receta14)], ...cada3(25, T0 + 9000, () => lr(14, receta14))])
  assert.equal(r.ev.length, 0)
  // un cambio, Indumix no responde 2 min, y al volver se cambia de receta: un solo evento con el cambio
  r = correrRecetas([[T0, lr(13, receta13)], [T0 + 3000, lr(13, { ...receta13, Arido1: "960" })], ...cada3(40, T0 + 6000, () => ({ ok: false })), [T0 + 130000, lr(14, receta14)]])
  assert.equal(r.ev.length, 1)
  assert.deepEqual(r.ev[0].datos.cambios, [{ campo: "Arido1", antes: 950, despues: 960 }])
  // nombre, banderas vistas y valores con coma
  r = correrRecetas([[T0, lr(13, receta13)], [T0 + 3000, lr(13, { ...receta13, Nombre: "PRUEBA H30 B", Aditivo1: "2.900,5" }, { "Receta.PegaReceta": "1" })], [T0 + 6000, lr(1, receta14)]])
  assert.equal(r.ev[0].datos.nombre, "PRUEBA H30 B")
  assert.equal(r.ev[0].datos.marcas, "PegaReceta")
  assert.deepEqual(r.ev[0].datos.cambios, [{ campo: "Nombre", antes: "PRUEBA H30", despues: "PRUEBA H30 B" }, { campo: "Aditivo1", antes: 2800, despues: 2900.5 }])
  assert.equal(I.validarEvento(cuerpoDeReceta(r.ev[0])).ok, true)
})

test("recetas en el servidor: validación estricta (N° 1..20, lista cerrada, números acotados, nombre ≤ 40)", () => {
  const ok = { id: "d".repeat(32), tipo: "receta_editada", at_pc: new Date(T0).toISOString(), contador: null, fin_estimado: false,
    datos: { receta: 13, nombre: "PRUEBA H30", estado: "guardada", por: "quieto", cambios: [{ campo: "Cemento1", antes: 350, despues: 365 }, { campo: "Agua1", antes: 110, despues: 105 }] } }
  assert.equal(I.validarEvento(ok).ok, true)
  const con = (datos, o = {}) => I.validarEvento({ ...ok, ...o, datos: { ...ok.datos, ...datos } })
  const malos = [
    con({ receta: 0 }), con({ receta: 21 }), con({ receta: "13a" }), con({ nombre: "x".repeat(41) }), con({ estado: "borrada" }), con({ por: "otro" }), con({ marcas: "<b>" }),
    con({ otra: 1 }), con({ cambios: [] }), con({ cambios: "Cemento1" }),
    con({ cambios: [{ campo: "Cemento3", antes: 1, despues: 2 }] }),
    con({ cambios: [{ campo: "@GV.PB_INICIO", antes: 0, despues: 1 }] }),
    con({ cambios: [{ campo: "Cemento1", antes: 350, despues: 2500 }] }),
    con({ cambios: [{ campo: "Agua1", antes: -1, despues: 100 }] }),
    con({ cambios: [{ campo: "Agua1", antes: "110", despues: 105 }] }),
    con({ cambios: [{ campo: "Habilitado", antes: 1, despues: 2 }] }),
    con({ cambios: [{ campo: "Nombre", antes: "A", despues: "x".repeat(41) }] }),
    con({ cambios: [{ campo: "Nombre", antes: 1, despues: "B" }] }),
    con({ cambios: [{ campo: "Agua1", antes: 110, despues: 105 }, { campo: "Agua1", antes: 110, despues: 104 }] }),
    con({ cambios: [{ campo: "Agua1", antes: 110, despues: 110 }] }),
    con({ cambios: [{ campo: "Agua1", antes: 110, despues: 105, extra: 1 }] }),
    con({ cambios: Array.from({ length: 16 }, () => ({ campo: "Agua1", antes: 1, despues: 2 })) }),
    con({}, { contador: 34 }), con({}, { at_pc: null }),
  ]
  for (const m of malos) assert.equal(m.ok, false, JSON.stringify(m))
  assert.equal(con({ cambios: [{ campo: "Agua1", antes: null, despues: 105 }] }).ok, true, "null = Indumix no dio un número")
  // dentro de un estado: entra con el resto y respeta los 8 KB
  const cuerpo = cuerpoEstado({ eventos: [ok] })
  assert.equal(I.validarEstado(JSON.stringify(cuerpo)).ok, true)
  // la más grande posible (15 campos, nombres de 40) entra varias veces en un envío
  const grande = { ...ok, datos: { ...ok.datos, nombre: "N".repeat(40), cambios: I.LISTA_CAMPOS_RECETA.map((c) => (c === "Nombre" ? { campo: c, antes: "A".repeat(40), despues: "B".repeat(40) } : { campo: c, antes: 0, despues: 1 })) } }
  assert.equal(I.validarEvento(grande).ok, true)
  assert.ok(JSON.stringify(grande).length < 1600, "el script manda hasta ~5 KB de eventos por envío")
})

test("recetas en el servidor: se guarda en cargas_eventos sin carga (sin schema nuevo), una sola vez por id, y no crea cargas", async () => {
  const sb = baseReal()
  const ev = { id: "e".repeat(32), tipo: "receta_editada", at_pc: new Date(T0 - 5 * 60000 - 20000).toISOString(), contador: null, fin_estimado: false,
    datos: { receta: 13, nombre: "PRUEBA H30", estado: "sin_confirmar", por: "cambio_de_receta", cambios: [{ campo: "Cemento1", antes: 350, despues: 365 }] } }
  const v = I.validarEstado(JSON.stringify(cuerpoEstado({ pc_at: new Date(T0 - 5 * 60000).toISOString(), eventos: [ev] })))
  assert.equal(v.ok, true, v.error)
  const deriva = I.derivaMs(v.cuerpo.pc_at, T0)
  const r = await ES.procesarEventosEstado(sb, PU, v.cuerpo.eventos, { deriva, ahora: T0, instancia: "abcdef123456" })
  assert.deepEqual(r, { [ev.id]: "ok" })
  const filas = sb.db.cargas_eventos.filter((x) => x.tipo === "receta_editada")
  assert.equal(filas.length, 1)
  const f = filas[0]
  assert.equal(f.carga_id, null)
  assert.equal(f.puesto_id, PUESTO)
  assert.equal(f.at, new Date(T0 - 20000).toISOString(), "hora de la PC corregida (5 min atrasada)")
  assert.equal(f.usuario, ES.USUARIO_PUENTE)
  assert.equal(f.pedido, `pte:${ev.id}`)
  assert.equal(f.detalle.receta, 13)
  assert.equal(f.detalle.estado, "sin_confirmar")
  assert.deepEqual(f.detalle.cambios, [{ campo: "Cemento1", antes: 350, despues: 365 }])
  assert.equal(sb.db.cargas.length, 0, "no crea ni toca cargas")
  assert.equal(sb.db.alertas_carga.length, 0)
  const r2 = await ES.procesarEventosEstado(sb, PU, v.cuerpo.eventos, { deriva, ahora: T0, instancia: "abcdef123456" })
  assert.deepEqual(r2, { [ev.id]: "duplicado" })
  assert.equal(sb.db.cargas_eventos.filter((x) => x.tipo === "receta_editada").length, 1)
  // la migración vigente permite carga_id nulo en cargas_eventos (no hace falta tocar la base)
  const mig = readFileSync(new URL("supabase/migrations/202610211800_carga_planta.sql", RAIZ), "utf8")
  assert.match(mig, /carga_id\s+uuid REFERENCES public\.cargas\(id\) ON DELETE CASCADE,/)
})

test("recetas · aviso en el sistema: un receta_editada nuevo avisa a Juan y Felipe (una vez); el puente falso no", async () => {
  assert.deepEqual(ES.AVISO_RECETA_EDITADA, ["Juan Oreguy", "Felipe Calvo"])
  const usuarios = [{ id: "u-j", name: "Juan Oreguy", active: true }, { id: "u-f", name: "Felipe Calvo", active: true }, { id: "u-o", name: "Otra Persona", active: true }]
  const salidas = [{ puesto_id: PUESTO, salida: "cemento_2", nombre_planta: "CP 40", vigente_hasta: null }]
  const ev = (id) => ({ id, tipo: "receta_editada", at_pc: iso(Date.UTC(2026, 11, 17, 16, 50, 0)), contador: null, fin_estimado: false,
    datos: { receta: 20, nombre: "H 40 - 6/12 - 15 B", estado: "guardada", cambios: [{ campo: "Cemento2", antes: 370, despues: 371 }] } })
  const sb = baseReal({ app_users: usuarios, puesto_salidas: salidas, avisos_usuario: [] })
  const e1 = ev("a".repeat(32))
  assert.deepEqual(await ES.procesarEventosEstado(sb, PU, [e1], { deriva: 0, ahora: Date.UTC(2026, 11, 17, 16, 50, 5), instancia: "abcdef123456" }), { [e1.id]: "ok" })
  const av = sb.db.avisos_usuario
  assert.deepEqual(av.map((a) => a.usuario_id).sort(), ["u-f", "u-j"])
  assert.equal(av[0].tipo, "receta_editada")
  assert.equal(av[0].titulo, "Cambio en la receta 20 «H 40 - 6/12 - 15 B» de Indumix")
  assert.equal(av[0].texto, "Rosca 2 (CP 40): 370 → 371 kg · 13:50 · en la PC de la planta")
  assert.equal(av[0].link, "/carga?pestana=recetas")
  // el mismo evento otra vez: duplicado, sin aviso nuevo
  await ES.procesarEventosEstado(sb, PU, [e1], { deriva: 0, ahora: Date.UTC(2026, 11, 17, 16, 50, 9), instancia: "abcdef123456" })
  assert.equal(sb.db.avisos_usuario.length, 2)
  // puente falso: se registra el evento, pero no avisa a nadie
  const e2 = ev("b".repeat(32))
  assert.deepEqual(await ES.procesarEventosEstado(sb, PU, [e2], { deriva: 0, ahora: Date.UTC(2026, 11, 17, 16, 50, 5), instancia: "falso0011223344" }), { [e2.id]: "ok" })
  assert.equal(sb.db.avisos_usuario.length, 2)
  assert.ok(sb.db.cargas_eventos.some((x) => x.pedido === `${ES.PREFIJO_FALSO}${e2.id}`))
  // sin la tabla de avisos (migración sin correr): el puente sigue igual
  const sin = baseReal({ app_users: usuarios }, { fallaSelect: [] , antesDeInsertar: (t) => { if (t === "avisos_usuario") throw Object.assign(new Error("Could not find the table 'public.avisos_usuario'"), { code: "PGRST205" }) } })
  const e3 = ev("c".repeat(32))
  assert.deepEqual(await ES.procesarEventosEstado(sin, PU, [e3], { deriva: 0, ahora: Date.UTC(2026, 11, 17, 16, 50, 5), instancia: "abcdef123456" }), { [e3.id]: "ok" })
  assert.equal(sin.db.cargas_eventos.filter((x) => x.tipo === "receta_editada").length, 1)
  // los eventos de carga no avisan
  const sb4 = baseReal({ app_users: usuarios, avisos_usuario: [] })
  await ES.procesarEventosEstado(sb4, PU, [evento("carga_terminada", 34, { m3: 8 }, { at_pc: iso(T0) })], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.equal(sb4.db.avisos_usuario.length, 0)
})

test("recetas en la pantalla: «Rosca 1 (CP 40): 350 → 365 kg», nombre, habilitada y campos raros", () => {
  assert.equal(I.textoCambioReceta({ campo: "Cemento1", antes: 350, despues: 365 }, "CP 40"), "Rosca 1 (CP 40): 350 → 365 kg")
  assert.equal(I.textoCambioReceta({ campo: "Agua1", antes: 110, despues: 105 }), "Agua: 110 → 105 L")
  assert.equal(I.textoCambioReceta({ campo: "Aditivo1", antes: 2800, despues: null }), "Aditivo 1: 2.800 → — g")
  assert.equal(I.textoCambioReceta({ campo: "Nombre", antes: "A", despues: "B" }), "Nombre: «A» → «B»")
  assert.equal(I.textoCambioReceta({ campo: "Habilitado", antes: 1, despues: 0 }), "Habilitada: sí → no")
  assert.equal(I.textoCambioReceta({ campo: "SecArido1", antes: 2, despues: 3 }), "Orden Tolva 1: 2 → 3")
  const pantalla = readFileSync(new URL("components/carga/recetas-planta.tsx", RAIZ), "utf8")
  assert.match(pantalla, /Cambios en las recetas de Indumix/)
  assert.match(pantalla, /\.eq\("tipo", "receta_editada"\)/)
  assert.match(pantalla, /en la PC de la planta/)
})

test("estático (v2): el editor de recetas solo se LEE; la única escritura sigue siendo Receta.neReporte con la llave", () => {
  const t = TEXTO_SCRIPT
  assert.ok(PR.VERSION >= 2, "desde la v2 (la v3 solo cambia el ritmo)")
  assert.equal((t.match(/writeVal/g) || []).length, 1, "una sola aparición de writeVal")
  // ninguna dirección arma una escritura de las variables de recetas
  assert.doesNotMatch(t, /(neReceta|beReceta|Receta_Editar[A-Za-z0-9_.]*|CopiaReceta|PegaReceta|ModifReceta|CancelReceta)\s*\+\s*"?\+/)
  assert.doesNotMatch(t, /\?\s*"\s*\+\s*(V_RECETA|PREFIJO_RECETA|MARCAS_RECETA|VARIABLES_RECETA)/)
  // los nombres de las variables de recetas aparecen una sola vez en el código (la constante), fuera de los comentarios
  const codigo = t.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).map((l) => l.replace(/\/\/.*$/, "")).join("\n")
  assert.equal((codigo.match(/"Receta\.neReceta"/g) || []).length, 1)
  assert.equal((codigo.match(/"Receta\.beReceta"/g) || []).length, 1)
  assert.equal((codigo.match(/"Receta\.Receta_Editar\."/g) || []).length, 1)
  // se leen con leerIndumix (ILRReadValues), en una lectura aparte de la del estado, y solo con Indumix respondiendo
  const mirar = t.slice(t.indexOf("function mirarRecetas("), t.indexOf("function enviarEstado("))
  assert.match(mirar, /leerIndumix\(VARIABLES_RECETA\)/)
  assert.doesNotMatch(mirar, /escribir|writeVal|fetch\(/)
  // (v3: además, al ritmo de reposo aunque la planta cargue)
  assert.match(t, /var recetas = lectura\.ok && tocaLeer\(/)
  assert.match(t, /recetas \? mirarRecetas\(ahora\) : Promise\.resolve\(\)/)
  // escribirNeReporte sigue solo dentro de pasadaDeReportes
  const ini = t.indexOf("function pasadaDeReportes("), fin = t.indexOf("// ── Metrónomo")
  const usos = [...t.matchAll(/escribirNeReporte\(/g)].map((m) => m.index).filter((i) => i !== t.indexOf("function escribirNeReporte(") + "function ".length)
  for (const i of usos) assert.ok(i > ini && i < fin)
  // el diagnóstico también lista las variables de recetas (para confirmar nombres en la planta)
  assert.match(t, /var lista = \[\]\.concat\(cfg\.variables_estado \|\| \[\], VARIABLES_RECETA,/)
  // envíos de estado con eventos acotados (~5 KB) para no pasar los 8 KB del sistema
  assert.match(t, /bytes \+ t > 5000/)
})

// ───────────── Lo programado que falta despachar (17/12: en Canning el remito se carga DESPUÉS de cargar) ─────────────
// Datos inventados: obras «Obra Norte»/«Obra Sur», patentes AA9xxAA.

const PED = "cccccccc-3333-4333-8333-000000000001"
const PED2 = "cccccccc-3333-4333-8333-000000000002"
const PED3 = "cccccccc-3333-4333-8333-000000000003"
const PED4 = "cccccccc-3333-4333-8333-000000000004"
/** Un viaje planificado de hoy: `min` = minutos desde T0 (10:00 AR) a la hora de carga */
const viaje = (id, n, pedido, min, extra = {}) => ({
  id, pedido_id: pedido, plant_id: PLANTA, n, m3: 8, hora_carga: iso(T0 + min * 60000), mixer_id: `m-${id}`, estado: "planificado", dispatch_id: null,
  mixers: { license_plate: `AA9${String(n).padStart(2, "0")}AA` }, scheduled_dispatches: { clients: { name: "Cliente Inventado" }, construction_sites: { name: pedido === PED ? "Obra Norte" : "Obra Sur" } }, ...extra,
})
const pedido = (id, extra = {}) => ({
  id, plant_id: PLANTA, status: "scheduled", quantity_m3: 24, dispatched_m3: 0, m3_por_viaje: 8, scheduled_arrival_time: iso(T0 + 3600000),
  clients: { name: "Cliente Inventado" }, construction_sites: { name: id === PED ? "Obra Norte" : "Obra Sur" }, ...extra,
})
/** Un despacho (remito) del pedido creado `min` minutos después de T0 */
const remitoDe = (id, ped, min, extra = {}) => desp(id, -min, 8, { scheduled_dispatch_id: ped, ...extra })
const cargaLeida = (id, n, inicioMin, finMin, extra = {}) => ({
  id, puesto_id: PUESTO, plant_id: PLANTA, origen: "indumix", estado: "leida", simulada: false, dispatch_id: null, completa_carga_id: null, pedido_id: null, viaje_id: null, mixer_id: null,
  contador_planta: n, m3: 8, inicio_at: iso(T0 + inicioMin * 60000), fin_at: finMin == null ? null : iso(T0 + finMin * 60000), created_at: iso(T0 + inicioMin * 60000), resolucion: null, ...extra,
})

test("programado: la lista trae «Programado para hoy» (viajes sin despachar; si el pedido no tiene viajes, el pedido con m³ pendientes) y después los despachados", async () => {
  const sb = baseReal({
    viajes: [
      viaje("v3", 3, PED, 60), viaje("v1", 1, PED, -30), viaje("v2", 2, PED, 20),
      viaje("v4", 4, PED, 90, { estado: "despachado", dispatch_id: "dx" }), viaje("v5", 5, PED, 120, { estado: "cancelado" }),
      viaje("v6", 6, PED, 30, { plant_id: OTRA_PLANTA }), viaje("v7", 7, PED, 24 * 60), // mañana
    ],
    scheduled_dispatches: [
      pedido(PED), pedido(PED2, { dispatched_m3: 8 }), pedido(PED3, { status: "completed" }), pedido(PED4, { status: "cancelled" }),
    ],
    // el viaje 2 ya lo tiene una carga (la «Próxima carga» de otro): no se ofrece de nuevo
    cargas: [{ id: "kp", puesto_id: PUESTO, origen: "indumix", estado: "pendiente", viaje_id: "v2", pedido_id: PED, dispatch_id: null, created_at: iso(T0) }],
  })
  const l = await ES.programadosDeHoy(sb, PU, T0)
  assert.deepEqual(l.map((p) => [p.tipo, p.viaje_id || p.pedido_id, p.m3]), [["viaje", "v1", 8], ["viaje", "v3", 8], ["pedido", PED2, 16]])
  assert.equal(l[0].obra, "Obra Norte")
  assert.equal(l[0].patente, "AA901AA")
  assert.equal(l[0].mixer_id, "m-v1")
  assert.equal(l[0].n, 1)
  // la propia carga no cuenta como ocupada (Cambiar)
  assert.ok((await ES.programadosDeHoy(sb, PU, T0, "kp")).some((p) => p.viaje_id === "v2"))
  assert.equal(AS.textoProgramado({ obra: "Obra Norte", n: 3, m3: 8, patente: "AA901AA" }), "Obra Norte · viaje 3 · 8 m³ · AA901AA")
  assert.equal(AS.textoProgramado({ obra: "Obra Sur", n: null, m3: 8, patente: null }), "Obra Sur · 8 m³")
  // la ruta devuelve los dos grupos y la pantalla los muestra en ese orden
  const ruta = readFileSync(new URL("app/api/carga/despachos-para-unir/route.ts", RAIZ), "utf8")
  assert.match(ruta, /programadosDeHoy\(sb, puesto, ahora, carga\?\.id \?\? null\)/)
  assert.match(ruta, /NextResponse\.json\(\{ programados, despachos:/)
  const ui = readFileSync(new URL("components/carga/asignar-despacho.tsx", RAIZ), "utf8")
  assert.ok(ui.indexOf("Programado para hoy") > 0 && ui.indexOf("Programado para hoy") < ui.indexOf("Despachados sin carga"))
})

test("programado: elegirlo como «Próxima carga» deja pedido, viaje y camión SIN despacho; la carga que llega lo hereda y no pide «¿Qué camión es?»", async () => {
  const sb = baseReal({ viajes: [viaje("v1", 1, PED, 0), viaje("v9", 9, PED, 0, { plant_id: OTRA_PLANTA }), viaje("v8", 8, PED, 0, { estado: "despachado", dispatch_id: "dx" })], scheduled_dispatches: [pedido(PED), pedido(PED2, { dispatched_m3: 20 }), pedido(PED3, { status: "completed" })] })
  const r = await ES.elegirProximaProgramada(sb, PU, { viajeId: "v1" }, "Plantista", T0)
  assert.equal(r.ok, true)
  const p = sb.db.cargas[0]
  assert.equal(p.estado, "pendiente")
  assert.equal(p.dispatch_id, null)
  assert.equal(p.pedido_id, PED)
  assert.equal(p.viaje_id, "v1")
  assert.equal(p.mixer_id, "m-v1")
  assert.equal(p.m3, 8)
  assert.ok(sb.db.cargas_eventos.some((e) => e.tipo === "proxima" && e.detalle.viaje_id === "v1"))
  // validaciones: otra planta, ya despachado, ocupado, pedido completo, sin nada
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { viajeId: "v9" }, "P", T0)).status, 400)
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { viajeId: "v8" }, "P", T0)).status, 409)
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { pedidoId: PED3 }, "P", T0)).status, 409)
  assert.equal((await ES.elegirProximaProgramada(sb, PU, {}, "P", T0)).status, 400)
  assert.equal((await ES.elegirProximaProgramada(sb, SIM, { viajeId: "v1" }, "P", T0)).status, 400)
  // la misma otra vez: no duplica
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { viajeId: "v1" }, "P", T0)).carga_id, p.id)
  assert.equal(sb.db.cargas.filter((c) => c.estado === "pendiente").length, 1)
  // llega la carga 34: hereda el programado, sin despacho (el remito todavía no está)
  const e = await ES.procesarEventoCarga(sb, PU, evento("carga_nueva", 34, { receta: 1, m3: 8 }), iso(T0 + 60000), T0 + 60000)
  assert.equal(e.accion, "proxima")
  assert.equal(e.union, "programado, espera remito")
  const k = sb.db.cargas[0]
  assert.equal(k.union_remito, "programado, espera remito")
  assert.equal(k.estado, "leida")
  assert.equal(k.contador_planta, 34)
  assert.equal(k.dispatch_id, null)
  assert.equal(k.pedido_id, PED)
  assert.equal(k.viaje_id, "v1")
  assert.deepEqual(AS.cargasSinDespacho([{ ...k }], T0 + 60000), [], "espera su remito: no va al cartel «¿Qué camión es?»")
  // el fin no la une por hora y m³ a otro despacho ni deja alerta
  sb.db.dispatches.push(desp("d500", 0))
  await ES.procesarEventoCarga(sb, PU, evento("fin_sospechado", 34), iso(T0 + 20 * 60000), T0 + 20 * 60000)
  assert.equal(sb.db.cargas[0].dispatch_id, null)
  assert.equal(sb.db.alertas_carga.length, 0)
  // un pedido sin viajes: m³ = lo pendiente hasta los m³ por viaje
  const sb2 = baseReal({ scheduled_dispatches: [pedido(PED2, { dispatched_m3: 20 })] })
  await ES.elegirProximaProgramada(sb2, PU, { pedidoId: PED2 }, "P", T0)
  assert.equal(sb2.db.cargas[0].m3, 4)
  assert.equal(sb2.db.cargas[0].viaje_id, null)
  // elegir un despacho después reemplaza al programado
  sb2.db.dispatches.push(desp("d101", 3))
  await ES.elegirProxima(sb2, PU, "d101", "P", T0 + 1000)
  assert.equal(sb2.db.cargas[0].estado, "cancelada")
  assert.equal(sb2.db.cargas[0].resolucion.motivo, "reemplazada")
})

test("programado: «¿Qué camión es?» → elegir un viaje deja pedido/viaje/camión, cierra la alerta y deja el evento; con despacho → 409; «No es de un despacho» lo saca", async () => {
  const k0 = cargaLeida("k1", 34, -20, 0)
  const sb = baseReal({ viajes: [viaje("v1", 1, PED, 0)], scheduled_dispatches: [pedido(PED)], cargas: [{ ...k0 }], alertas_carga: [{ id: "a1", carga_id: "k1", tipo: "carga_desde_indumix", estado: "abierta", created_at: iso(T0) }] })
  const r = await ES.asignarProgramado(sb, { puesto: PU, carga: { ...k0 }, viajeId: "v1", usuario: "Plantista", ahora: T0 })
  assert.equal(r.ok, true)
  const k = sb.db.cargas[0]
  assert.equal(k.dispatch_id, null)
  assert.equal(k.pedido_id, PED)
  assert.equal(k.viaje_id, "v1")
  assert.equal(k.mixer_id, "m-v1")
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  const ev = sb.db.cargas_eventos.find((e) => e.tipo === "union")
  assert.equal(ev.detalle.modo, "programado")
  assert.equal(ev.usuario, "Plantista")
  // el mismo viaje en otra carga → ocupado
  const otra = cargaLeida("k2", 35, 0, 10)
  sb.db.cargas.push({ ...otra })
  assert.equal((await ES.asignarProgramado(sb, { puesto: PU, carga: { ...otra }, viajeId: "v1", usuario: "P", ahora: T0 })).status, 409)
  // una carga con despacho primero se desune; una simulada no
  assert.equal((await ES.asignarProgramado(sb, { puesto: PU, carga: { ...otra, dispatch_id: "d1" }, viajeId: "v1", usuario: "P", ahora: T0 })).status, 409)
  assert.equal((await ES.asignarProgramado(sb, { puesto: PU, carga: { ...otra, simulada: true }, pedidoId: PED, usuario: "P", ahora: T0 })).status, 400)
  // la ruta: mismos permisos que unir (carga.cargar hoy; carga.editar días anteriores)
  const ruta = readFileSync(new URL("app/api/carga/[id]/route.ts", RAIZ), "utf8")
  assert.match(ruta, /sin_despacho: "cargar", programado: "cargar"/)
  assert.match(ruta, /\["unir", "desunir", "sin_despacho", "programado"\]\.includes\(accion\)/)
  // «No es de un despacho» deja de esperar el remito; Deshacer vuelve todo a nulo
  await ES.marcarSinDespacho(sb, { puesto: PU, carga: { ...sb.db.cargas[0] }, motivo: "Prueba", usuario: "P", ahora: T0 })
  assert.equal(sb.db.cargas[0].pedido_id, null)
  assert.equal(sb.db.cargas[0].viaje_id, null)
  await ES.asignarProgramado(sb, { puesto: PU, carga: { ...sb.db.cargas[0] }, viajeId: "v1", usuario: "P", ahora: T0 })
  assert.equal(sb.db.cargas[0].resolucion, null, "elegir lo programado saca la marca «no es de un despacho»")
  await ES.desunirCarga(sb, { puesto: PU, carga: { ...sb.db.cargas[0] }, usuario: "P", ahora: T0 })
  for (const c of ["dispatch_id", "pedido_id", "viaje_id", "mixer_id"]) assert.equal(sb.db.cargas[0][c], null, c)
})

test("programado: la carga se une sola al remito del pedido cuando aparece (hasta el fin del día, o 1 h antes); no si es de otro camión o fuera de ventana; nunca pisa un despacho", async () => {
  const base = () => cargaLeida("k1", 34, -20, 0, { pedido_id: PED, viaje_id: "v1", mixer_id: "m-v1", union_remito: "elegido en la planta" })
  // el remito del pedido se carga 90 min después del fin (con el mismo camión); otro despacho de 8 m³ de otro pedido, más cerca, no
  const sb = baseReal({ cargas: [base()], alertas_carga: [{ id: "a1", carga_id: "k1", tipo: "carga_desde_indumix", estado: "abierta", created_at: iso(T0) }] })
  sb.db.dispatches.push(desp("d700", -5, 8, { scheduled_dispatch_id: PED2 }))
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 10 * 60000), 0, "sin el remito de su pedido no se une (tampoco por hora y m³)")
  assert.equal(sb.db.cargas[0].dispatch_id, null)
  sb.db.dispatches.push(remitoDe("d701", PED, 90, { mixer_id: "m-v1" }))
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 91 * 60000), 1)
  const k = sb.db.cargas[0]
  assert.equal(k.dispatch_id, "d701")
  assert.equal(k.remito, "701")
  assert.equal(k.pedido_id, PED)
  assert.equal(k.viaje_id, "v1")
  assert.equal(k.union_remito, "por el programado")
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  assert.ok(sb.db.cargas_eventos.some((e) => e.tipo === "union" && e.detalle.modo === "por_pedido" && e.usuario === ES.USUARIO_PUENTE))
  // el remito cargado ANTES de la carga (hasta 1 h antes de que arranque) también
  const sbA = baseReal({ cargas: [base()], dispatches: [remitoDe("d702", PED, -70, { mixer_id: "m-v1" })] })
  assert.equal(await ES.reintentarAuto(sbA, PU, T0 + 60000), 1)
  // otro camión → no
  const sb2 = baseReal({ cargas: [base()], dispatches: [remitoDe("d703", PED, 30, { mixer_id: "m-otro" })] })
  assert.equal(await ES.reintentarAuto(sb2, PU, T0 + 31 * 60000), 0)
  assert.equal(sb2.db.cargas[0].dispatch_id, null)
  // si la carga no tiene camión, sirve el del remito
  const sb2b = baseReal({ cargas: [{ ...base(), mixer_id: null }], dispatches: [remitoDe("d704", PED, 30, { mixer_id: "m-otro" })] })
  assert.equal(await ES.reintentarAuto(sb2b, PU, T0 + 31 * 60000), 1)
  assert.equal(sb2b.db.cargas[0].mixer_id, "m-otro", "queda el camión real del remito")
  // los remitos se cargan juntos al mediodía: 5 h después del fin todavía se une (la ventana llega al fin del día)
  const sbM = baseReal({ cargas: [base()], dispatches: [remitoDe("d710", PED, 300, { mixer_id: "m-v1" })] })
  assert.equal(await ES.reintentarAuto(sbM, PU, T0 + 301 * 60000), 1)
  // fuera de ventana: después de las 00:00 del día siguiente (T0 = 10:00 AR → 14 h), o más de 1 h antes de que arranque
  const sb3 = baseReal({ cargas: [base()], dispatches: [remitoDe("d705", PED, 14 * 60 + 1, { mixer_id: "m-v1" }), remitoDe("d706", PED, -81, { mixer_id: "m-v1" })] })
  assert.equal(await ES.reintentarAuto(sb3, PU, T0 + (14 * 60 + 2) * 60000), 0)
  // un remito con otra carga viva no
  const sb4 = baseReal({ cargas: [base(), { id: "kx", puesto_id: PUESTO, dispatch_id: "d707", estado: "leida", completa_carga_id: null, created_at: iso(T0) }], dispatches: [remitoDe("d707", PED, 30, { mixer_id: "m-v1" })] })
  assert.equal(await ES.reintentarAuto(sb4, PU, T0 + 31 * 60000), 0)
  // nunca pisa un despacho ya puesto (aunque tenga el mismo pedido)
  const sb5 = baseReal({ cargas: [{ ...base(), dispatch_id: "d001", remito: "1", union_remito: "elegido en la planta" }], dispatches: [remitoDe("d708", PED, 30, { mixer_id: "m-v1" })] })
  assert.equal(await ES.reintentarAuto(sb5, PU, T0 + 31 * 60000), 0)
  assert.equal(sb5.db.cargas[0].dispatch_id, "d001")
  // si el remito ya está cuando llega la carga elegida como «Próxima carga», se une en ese momento
  const sb6 = baseReal({ viajes: [viaje("v1", 1, PED, 0)], scheduled_dispatches: [pedido(PED)] })
  await ES.elegirProximaProgramada(sb6, PU, { viajeId: "v1" }, "Plantista", T0)
  sb6.db.dispatches.push(remitoDe("d709", PED, 0.5, { mixer_id: "m-v1" }))
  const e = await ES.procesarEventoCarga(sb6, PU, evento("carga_nueva", 34, { m3: 8 }), iso(T0 + 60000), T0 + 60000)
  assert.equal(e.union, "por el programado")
  assert.equal(sb6.db.cargas[0].dispatch_id, "d709")
})

test("programado: dos cargas y dos remitos del mismo pedido se unen en orden de hora (la primera carga con el primer remito); con camiones distintos sin forma de decidir, no", async () => {
  const sinCamion = { mixer_id: null, mixers: null }
  const sb = baseReal({
    cargas: [cargaLeida("k35", 35, 30, 50, { pedido_id: PED }), cargaLeida("k34", 34, 0, 20, { pedido_id: PED })],
    // los remitos se cargan juntos al mediodía, el segundo primero en la lista
    dispatches: [remitoDe("d802", PED, 125, sinCamion), remitoDe("d801", PED, 120, sinCamion)],
  })
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 130 * 60000), 2)
  assert.equal(sb.db.cargas.find((c) => c.id === "k34").dispatch_id, "d801")
  assert.equal(sb.db.cargas.find((c) => c.id === "k35").dispatch_id, "d802")
  // el mismo camión hace dos viajes: también en orden
  const r0 = AS.unirPorPedido(
    [{ id: "b", pedido_id: PED, mixer_id: "mA", inicio_at: iso(T0 + 3600000), created_at: iso(T0) }, { id: "a", pedido_id: PED, mixer_id: "mA", inicio_at: iso(T0), created_at: iso(T0) }],
    [{ id: "d2", scheduled_dispatch_id: PED, mixer_id: "mA", created_at: iso(T0 + 7300000) }, { id: "d1", scheduled_dispatch_id: PED, mixer_id: "mA", created_at: iso(T0 + 7200000) }],
  )
  assert.deepEqual(r0.unidas, [{ carga_id: "a", dispatch_id: "d1" }, { carga_id: "b", dispatch_id: "d2" }])
  // con camiones (del viaje), cada una con el suyo aunque los remitos se carguen en otro orden
  const r = AS.unirPorPedido(
    [{ id: "a", pedido_id: PED, mixer_id: "mA", inicio_at: iso(T0), created_at: iso(T0) }, { id: "b", pedido_id: PED, mixer_id: "mB", inicio_at: iso(T0 + 1800000), created_at: iso(T0) }],
    [{ id: "dB", scheduled_dispatch_id: PED, mixer_id: "mB", created_at: iso(T0 + 7200000) }, { id: "dA", scheduled_dispatch_id: PED, mixer_id: "mA", created_at: iso(T0 + 7500000) }],
  )
  assert.deepEqual(r.unidas, [{ carga_id: "a", dispatch_id: "dA" }, { carga_id: "b", dispatch_id: "dB" }])
  // un solo remito sin camión: va a la primera carga
  assert.deepEqual(AS.unirPorPedido(
    [{ id: "b", pedido_id: PED, mixer_id: null, inicio_at: iso(T0 + 1800000), created_at: iso(T0) }, { id: "a", pedido_id: PED, mixer_id: null, inicio_at: iso(T0), created_at: iso(T0) }],
    [{ id: "d1", scheduled_dispatch_id: PED, mixer_id: null, created_at: iso(T0 + 7200000) }],
  ).unidas, [{ carga_id: "a", dispatch_id: "d1" }])
  // remitos juntos al mediodía, en otro orden, de camiones distintos y las cargas sin camión ni patente: NO se unen;
  // las dos vuelven a «¿Qué camión es?» con los dos posibles
  const sb2 = baseReal({
    cargas: [cargaLeida("k34", 34, -170, -150, { pedido_id: PED }), cargaLeida("k35", 35, -130, -110, { pedido_id: PED })],
    dispatches: [remitoDe("d902", PED, 112, { mixer_id: "m-2", mixers: { license_plate: "AA902AA" } }), remitoDe("d901", PED, 113, { mixer_id: "m-1", mixers: { license_plate: "AA901AA" } })],
  })
  assert.equal(await ES.reintentarAuto(sb2, PU, T0 + 120 * 60000), 0)
  assert.ok(sb2.db.cargas.every((c) => c.dispatch_id === null))
  assert.equal(sb2.db.alertas_carga.length, 2)
  for (const a of sb2.db.alertas_carga) {
    assert.equal(a.estado, "abierta")
    assert.equal(a.detalle.programado, true)
    assert.deepEqual(a.detalle.posibles.map((x) => x.id).sort(), ["d901", "d902"])
  }
  // vuelven al cartel por la alerta abierta
  const abiertas = new Set(sb2.db.alertas_carga.map((a) => a.carga_id))
  const ahoraM = T0 + 120 * 60000
  assert.deepEqual(AS.cargasSinDespacho(sb2.db.cargas, ahoraM, abiertas).map((c) => c.id), ["k34", "k35"])
  assert.deepEqual(AS.cargasSinDespacho(sb2.db.cargas, ahoraM), [], "sin alerta siguen esperando")
  // el desempate por m³ sí decide
  const sb3 = baseReal({
    cargas: [cargaLeida("k34", 34, -170, -150, { pedido_id: PED, m3: 6 }), cargaLeida("k35", 35, -130, -110, { pedido_id: PED, m3: 8 })],
    dispatches: [remitoDe("d902", PED, 112, { mixer_id: "m-2", quantity_m3: 8 }), remitoDe("d901", PED, 113, { mixer_id: "m-1", quantity_m3: 6 })],
  })
  assert.equal(await ES.reintentarAuto(sb3, PU, T0 + 120 * 60000), 2)
  assert.equal(sb3.db.cargas.find((c) => c.id === "k34").dispatch_id, "d901")
  assert.equal(sb3.db.cargas.find((c) => c.id === "k35").dispatch_id, "d902")
  // y la patente escrita en Indumix también
  const sb4 = baseReal({
    cargas: [cargaLeida("k34", 34, -170, -150, { pedido_id: PED, patente_planta: "AA 901" }), cargaLeida("k35", 35, -130, -110, { pedido_id: PED })],
    dispatches: [remitoDe("d902", PED, 112, { mixer_id: "m-2", mixers: { license_plate: "AA902AA" } }), remitoDe("d901", PED, 113, { mixer_id: "m-1", mixers: { license_plate: "AA901AA" } })],
  })
  assert.equal(await ES.reintentarAuto(sb4, PU, T0 + 120 * 60000), 2, "la 34 se lleva el suyo por patente; a la 35 le queda uno solo")
  assert.equal(sb4.db.cargas.find((c) => c.id === "k34").dispatch_id, "d901")
  assert.equal(sb4.db.cargas.find((c) => c.id === "k35").dispatch_id, "d902")
})

test("programado: el remito del camión de OTRA carga sin despacho es de ella (camión 1 sin elegir + camión 2 con el pedido)", async () => {
  // camión 1 cargó sin elegir nada (Indumix: «AA901AA»); camión 2 cargó con el pedido elegido (sin camión ni patente).
  // Al mediodía se cargan los dos remitos del pedido, el del camión 1 primero: la programada NO se lo lleva.
  const remitos = () => [remitoDe("d901", PED, 112, { mixer_id: "m-1", mixers: { license_plate: "AA901AA" } }), remitoDe("d902", PED, 113, { mixer_id: "m-2", mixers: { license_plate: "AA902AA" } })]
  const sb = baseReal({
    cargas: [cargaLeida("k1", 34, -170, -150, { patente_planta: "AA901AA", m3: 8 }), cargaLeida("k2", 35, -130, -110, { pedido_id: PED, m3: 8 })],
    dispatches: remitos(),
  })
  const unidas = await ES.unirProgramados(sb, PU, T0 + 120 * 60000)
  assert.deepEqual(unidas, ["k2"])
  assert.equal(sb.db.cargas.find((c) => c.id === "k2").dispatch_id, "d902")
  assert.equal(sb.db.cargas.find((c) => c.id === "k1").dispatch_id, null, "unirProgramados no toca la carga sin programado")
  // sin la patente escrita en Indumix no hay forma de saber cuál es: no se une, vuelve a «¿Qué camión es?» con los dos
  const sb2 = baseReal({ cargas: [cargaLeida("k1", 34, -170, -150, { m3: 8 }), cargaLeida("k2", 35, -130, -110, { pedido_id: PED, m3: 8 })], dispatches: remitos() })
  assert.deepEqual(await ES.unirProgramados(sb2, PU, T0 + 120 * 60000), [])
  const al = sb2.db.alertas_carga.find((a) => a.carga_id === "k2")
  assert.equal(al.estado, "abierta")
  assert.deepEqual(al.detalle.posibles.map((x) => x.id), ["d901", "d902"])
  // los posibles de la lista salen de la alerta
  const ruta = readFileSync(new URL("app/api/carga/despachos-para-unir/route.ts", RAIZ), "utf8")
  assert.match(ruta, /detalle\?\.posibles/)
  // pura: la otra programada con su camión también reserva el remito
  const r = AS.unirPorPedido(
    [{ id: "a", pedido_id: PED, mixer_id: null, inicio_at: iso(T0), created_at: iso(T0) }, { id: "b", pedido_id: PED, mixer_id: "m-1", inicio_at: iso(T0 + 1800000), created_at: iso(T0) }],
    [{ id: "d1", scheduled_dispatch_id: PED, mixer_id: "m-1", created_at: iso(T0 + 7200000) }, { id: "d2", scheduled_dispatch_id: PED, mixer_id: "m-2", created_at: iso(T0 + 7300000) }],
  )
  assert.deepEqual(r.unidas.sort((x, y) => x.carga_id.localeCompare(y.carga_id)), [{ carga_id: "a", dispatch_id: "d2" }, { carga_id: "b", dispatch_id: "d1" }])
})

test("programado: sin remito a las 4 h del fin (ninguno posible) o al terminar el día → la alerta se reabre y vuelve a «¿Qué camión es?»; en la auditoría, «Programado, espera remito» (no «Sin remito»)", async () => {
  const k0 = cargaLeida("k1", 34, -20, 0)
  const sb = baseReal({ viajes: [viaje("v1", 1, PED, 0)], scheduled_dispatches: [pedido(PED)], cargas: [{ ...k0 }], alertas_carga: [{ id: "a1", carga_id: "k1", tipo: "carga_desde_indumix", estado: "abierta", created_at: iso(T0) }] })
  await ES.asignarProgramado(sb, { puesto: PU, carga: { ...k0 }, viajeId: "v1", usuario: "Plantista", ahora: T0 })
  assert.equal(sb.db.cargas[0].union_remito, "programado, espera remito")
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  // 3 h después del fin sin remito: sigue esperando
  await ES.reintentarAuto(sb, PU, T0 + 3 * 3600000)
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  // 4 h 1 min sin ningún remito posible: se reabre (la misma alerta, no otra)
  await ES.reintentarAuto(sb, PU, T0 + 4 * 3600000 + 60000)
  assert.equal(sb.db.alertas_carga.length, 1)
  assert.equal(sb.db.alertas_carga[0].estado, "abierta")
  assert.equal(sb.db.alertas_carga[0].detalle.programado, true)
  assert.match(sb.db.alertas_carga[0].detalle.nota, /4 h/)
  // si después aparece el remito (antes del fin del día), se une igual y se cierra
  sb.db.dispatches.push(remitoDe("d1", PED, 5 * 60, { mixer_id: "m-v1" }))
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 5 * 3600000 + 60000), 1)
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola")
  // terminó el día sin remito (sin alerta previa): se crea
  const sb2 = baseReal({ cargas: [cargaLeida("k2", 35, -20, 0, { pedido_id: PED, union_remito: "programado, espera remito" })] })
  await ES.reintentarAuto(sb2, PU, T0 + 2 * 3600000)
  assert.equal(sb2.db.alertas_carga.length, 0, "a las 2 h todavía espera")
  await ES.reintentarAuto(sb2, PU, T0 + 14 * 3600000 + 60000) // 00:01 del día siguiente
  assert.equal(sb2.db.alertas_carga.length, 1)
  assert.match(sb2.db.alertas_carga[0].titulo, /programada sin remito/)
  assert.match(sb2.db.alertas_carga[0].detalle.nota, /Terminó el día/)
  // una resuelta por una persona no se reabre
  const sb3 = baseReal({ cargas: [cargaLeida("k3", 36, -20, 0, { pedido_id: PED })], alertas_carga: [{ id: "a3", carga_id: "k3", tipo: "carga_desde_indumix", estado: "resuelta", created_at: iso(T0) }] })
  await ES.reintentarAuto(sb3, PU, T0 + 5 * 3600000)
  assert.equal(sb3.db.alertas_carga.length, 1)
  assert.equal(sb3.db.alertas_carga[0].estado, "resuelta")
  // auditoría: su propia etiqueta
  const fila = { despacho: null, extras: [], salida_gps: null, union: "programado, espera remito", cargas: [{ id: "k1", origen: "indumix", simulada: false, estado: "leida", contador: 34, inicio_at: null, fin_at: iso(T0 - 3600000), m3: 8, m3_cargados: 8, ciclos: 4, receta_numero: 1, receta_ok: true, agua_distinta: false, autorizada: false, parada: null, completa_carga_id: null, materiales: [], plantista: null, patente_planta: null, observacion_planta: null, revisada: false, programado: true }] }
  const b = A.banderas(fila, T0)
  assert.ok(b.includes("esperaRemito"))
  assert.ok(!b.includes("sinRemito"))
  assert.equal(A.NOMBRE_BANDERA.esperaRemito, "Programado, espera remito")
})

test("programado: solo lo de HOY y de un pedido no suspendido (servidor y lista); solo para cargas de hoy", async () => {
  const sb = baseReal({
    viajes: [viaje("v1", 1, PED, 0), viaje("vm", 2, PED, 24 * 60), viaje("vs", 1, PED2, 0, { scheduled_dispatches: { suspendido_at: iso(T0 - 60000), construction_sites: { name: "Obra Sur" } } })],
    scheduled_dispatches: [pedido(PED), pedido(PED3, { suspendido_at: iso(T0 - 60000) }), pedido(PED4, { scheduled_arrival_time: iso(T0 + 24 * 3600000) })],
  })
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { viajeId: "vm" }, "P", T0)).status, 409, "viaje de mañana")
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { viajeId: "vs" }, "P", T0)).status, 409, "pedido suspendido")
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { pedidoId: PED3 }, "P", T0)).status, 409, "pedido suspendido")
  assert.equal((await ES.elegirProximaProgramada(sb, PU, { pedidoId: PED4 }, "P", T0)).status, 409, "pedido de mañana")
  const ayer = cargaLeida("ka", 30, -24 * 60, -24 * 60 + 20)
  sb.db.cargas.push({ ...ayer })
  assert.equal((await ES.asignarProgramado(sb, { puesto: PU, carga: { ...ayer }, viajeId: "v1", usuario: "P", ahora: T0 })).status, 400, "carga de ayer")
  const l = await ES.programadosDeHoy(sb, PU, T0)
  assert.ok(!l.some((p) => p.viaje_id === "vs" || p.pedido_id === PED3), "nada de un pedido suspendido")
  assert.deepEqual(l.map((p) => p.viaje_id || p.pedido_id), ["v1"])
})

test("programado y H4: elegir lo programado no frena la unión con el remito; si después una persona tocó la unión de otra forma, no se toca", async () => {
  // la eligió una persona en «¿Qué camión es?» → se une igual cuando aparece el remito
  const k0 = cargaLeida("k1", 34, -20, 0)
  const sb = baseReal({ viajes: [viaje("v1", 1, PED, 0)], scheduled_dispatches: [pedido(PED)], cargas: [{ ...k0 }] })
  await ES.asignarProgramado(sb, { puesto: PU, carga: { ...k0 }, viajeId: "v1", usuario: "Plantista", ahora: T0 })
  assert.equal(await ES.programadoBloqueado(sb, "k1"), false)
  sb.db.dispatches.push(remitoDe("d901", PED, 60, { mixer_id: "m-v1" }))
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 61 * 60000), 1)
  assert.equal(sb.db.cargas[0].dispatch_id, "d901")
  // la última vez que una persona tocó la unión NO fue elegir lo programado → no se toca
  const sb2 = baseReal({
    cargas: [cargaLeida("k2", 35, -20, 0, { pedido_id: PED })],
    cargas_eventos: [
      { id: "e1", carga_id: "k2", puesto_id: PUESTO, tipo: "union", usuario: "Plantista", detalle: { modo: "programado" }, created_at: iso(T0) },
      { id: "e2", carga_id: "k2", puesto_id: PUESTO, tipo: "union", usuario: "Supervisor", detalle: { modo: "desunir" }, created_at: iso(T0 + 1000) },
    ],
    dispatches: [remitoDe("d902", PED, 30)],
  })
  assert.equal(await ES.programadoBloqueado(sb2, "k2"), true)
  assert.equal(await ES.reintentarAuto(sb2, PU, T0 + 31 * 60000), 0)
  assert.equal(sb2.db.cargas[0].dispatch_id, null)
  // una persona deshace la unión automática con el remito → queda sin programado y no se vuelve a unir
  await ES.desunirCarga(sb, { puesto: PU, carga: { ...sb.db.cargas[0] }, usuario: "Supervisor", ahora: T0 + 62 * 60000 })
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 63 * 60000), 0)
  assert.equal(sb.db.cargas[0].dispatch_id, null)
  assert.equal(sb.db.cargas[0].pedido_id, null)
})

test("programado: la patente escrita en Indumix (camión real) manda sobre el camión planificado; si se contradicen sin otra salida, dudoso", () => {
  const H = 3600000
  const carga = (extra = {}) => ({ id: "c1", pedido_id: "P", mixer_id: "mA", patente_planta: "BB222BB", m3: 8, inicio_at: iso(T0), fin_at: iso(T0 + 600000), created_at: iso(T0), ...extra })
  const dB = { id: "dB", scheduled_dispatch_id: "P", mixer_id: "mB", patente: "BB222BB", m3: 8, created_at: iso(T0 + 1200000) }
  const dA = { id: "dA", scheduled_dispatch_id: "P", mixer_id: "mA", patente: "AA111AA", m3: 8, created_at: iso(T0 + 2 * H) }
  // caso del revisor: planificado mA, vino BB222BB → el remito de B (a los 20 min), no el de A (2 h después)
  assert.deepEqual(AS.unirPorPedido([carga()], [dB, dA]).unidas, [{ carga_id: "c1", dispatch_id: "dB" }])
  assert.deepEqual(AS.unirPorPedido([carga()], [dA, dB]).unidas, [{ carga_id: "c1", dispatch_id: "dB" }], "el orden de carga de los remitos no importa")
  // solo está el remito del planificado y la patente escrita es otra: dudoso, con ese posible
  const r = AS.unirPorPedido([carga()], [dA])
  assert.deepEqual(r.unidas, [])
  assert.deepEqual(r.dudosas, [{ carga_id: "c1", posibles: ["dA"], contra: true }])
  assert.match(AS.avisoProgramado(carga(), T0 + 3 * H, { dudosa: true, contra: true, sinRemito: false }), /patente escrita en Indumix/)
  // sin patente escrita, decide el planificado
  assert.deepEqual(AS.unirPorPedido([carga({ patente_planta: null })], [dB, dA]).unidas, [{ carga_id: "c1", dispatch_id: "dA" }])
  // patente que coincide con el planificado: sin dudas
  assert.deepEqual(AS.unirPorPedido([carga({ patente_planta: "AA111AA" })], [dB, dA]).unidas, [{ carga_id: "c1", dispatch_id: "dA" }])
})

test("programado: carga sin camión ni patente → un remito sin camión es «otro camión»; solo remitos hasta 4 h del fin o con los mismos m³", async () => {
  const H = 3600000
  const c = { id: "c1", pedido_id: "P", mixer_id: null, m3: 8, inicio_at: iso(T0), fin_at: iso(T0 + 600000), created_at: iso(T0) }
  const dX = { id: "dX", scheduled_dispatch_id: "P", mixer_id: null, patente: null, m3: 8, created_at: iso(T0 + 1200000) }
  const dA = { id: "dA", scheduled_dispatch_id: "P", mixer_id: "mA", patente: "AA111AA", m3: 8, created_at: iso(T0 + 1300000) }
  const r = AS.unirPorPedido([c], [dX, dA])
  assert.deepEqual(r.unidas, [])
  assert.deepEqual(r.dudosas, [{ carga_id: "c1", posibles: ["dX", "dA"] }])
  // dos remitos sin camión: el primero (mismo «camión desconocido»)
  assert.deepEqual(AS.unirPorPedido([c], [{ ...dX, id: "dY", created_at: iso(T0 + 1250000) }, dX]).unidas, [{ carga_id: "c1", dispatch_id: "dX" }])
  // un remito de A a las 3 h del fin: dentro de las 4 h → se une
  assert.deepEqual(AS.unirPorPedido([c], [{ ...dA, created_at: iso(T0 + 3 * H) }]).unidas, [{ carga_id: "c1", dispatch_id: "dA" }])
  // a las 5 h con otros m³: no es posible (espera y, como ya pasaron 4 h, alerta); con los mismos m³, sí
  const tarde = { ...dA, m3: 6, created_at: iso(T0 + 5 * H) }
  const r2 = AS.unirPorPedido([c], [tarde])
  assert.deepEqual(r2.unidas, [])
  assert.deepEqual(r2.sinRemito, ["c1"])
  assert.match(AS.avisoProgramado(c, T0 + 5 * H, { dudosa: false, sinRemito: true }), /4 h/)
  assert.deepEqual(AS.unirPorPedido([c], [{ ...tarde, m3: 8 }]).unidas, [{ carga_id: "c1", dispatch_id: "dA" }])
  // en el servidor: queda sin unir y con la alerta
  const sb = baseReal({ cargas: [cargaLeida("k1", 34, 0, 10, { pedido_id: PED, m3: 8 })], dispatches: [remitoDe("d1", PED, 5 * 60, { mixer_id: "m-1", quantity_m3: 6 })] })
  assert.equal(await ES.reintentarAuto(sb, PU, T0 + 5 * H + 60000), 0)
  assert.equal(sb.db.alertas_carga.length, 1)
  assert.equal(sb.db.alertas_carga[0].detalle.programado, true)
})

test("programado: una carga que termina cerca de medianoche tiene al menos 4 h para su remito", () => {
  const H = 3600000
  const fin = Date.parse("2026-12-17T23:30:00-03:00")
  const c = { id: "c1", pedido_id: "P", mixer_id: "mA", m3: 8, inicio_at: iso(fin - 20 * 60000), fin_at: iso(fin), created_at: iso(fin - 20 * 60000) }
  const d = (h) => ({ id: `d${h}`, scheduled_dispatch_id: "P", mixer_id: "mA", patente: null, m3: 8, created_at: iso(fin + h * H) })
  assert.equal(AS.finVentanaPedido(fin), fin + 4 * H)
  assert.deepEqual(AS.unirPorPedido([c], [d(2)]).unidas, [{ carga_id: "c1", dispatch_id: "d2" }], "01:30 del día siguiente")
  assert.deepEqual(AS.unirPorPedido([c], [d(4.1)]).unidas, [])
  assert.equal(AS.avisoProgramado(c, fin + 1 * H, { dudosa: false, sinRemito: true }), null, "a las 00:30 todavía espera")
  assert.match(AS.avisoProgramado(c, fin + 4 * H, { dudosa: false, sinRemito: true }), /Terminó el día/)
  // a la mañana el día manda: 10:00 → hasta las 00:00
  assert.equal(AS.finVentanaPedido(T0), Date.parse("2026-12-18T00:00:00-03:00"))
})

test("«Por cargar»: con la próxima incluida, en orden de hora (viajes y pedidos), atrasado, sin lo ya cargado; marca la próxima", async () => {
  // el viaje 2 es la «Próxima carga» (carga pendiente); el viaje 1 ya tiene una carga leída
  const sb = baseReal({
    viajes: [viaje("v3", 3, PED, 90), viaje("v1", 1, PED, -30), viaje("v2", 2, PED, -10), viaje("v4", 4, PED, 20)],
    scheduled_dispatches: [pedido(PED), pedido(PED2, { dispatched_m3: 8 })],
    cargas: [
      { id: "kp", puesto_id: PUESTO, origen: "indumix", estado: "pendiente", viaje_id: "v2", pedido_id: PED, dispatch_id: null, created_at: iso(T0) },
      { id: "kl", puesto_id: PUESTO, origen: "indumix", estado: "leida", viaje_id: "v1", pedido_id: PED, dispatch_id: null, created_at: iso(T0) },
    ],
  })
  const l = await ES.programadosDeHoy(sb, PU, T0, null, { conProxima: true })
  assert.ok(l.some((p) => p.viaje_id === "v2"), "la próxima sigue en la lista")
  assert.ok(!l.some((p) => p.viaje_id === "v1"), "lo ya cargado no")
  assert.ok(!(await ES.programadosDeHoy(sb, PU, T0)).some((p) => p.viaje_id === "v2"), "para elegir, la próxima sigue ocupada")
  const pc = AS.porCargar(l, { ahora: T0, proxima: { viaje_id: "v2", pedido_id: PED } })
  // pedido PED2 llega a T0+60 min: queda entre el viaje 4 (T0+20) y el 3 (T0+90)
  assert.deepEqual(pc.map((p) => p.viaje_id || p.pedido_id), ["v2", "v4", PED2, "v3"])
  assert.deepEqual(pc.map((p) => p.proxima), [true, false, false, false])
  assert.deepEqual(pc.map((p) => p.atrasadoMin), [10, null, null, null])
  assert.equal(AS.textoAtraso(10), "atrasado 10 min")
  assert.equal(AS.textoAtraso(65), "atrasado 1 h 05")
  // lo que ya tiene carga en la pantalla (aunque la lista del servidor sea vieja) sale
  assert.deepEqual(AS.porCargar(l, { ahora: T0, ocupados: new Set(["v4"]) }).map((p) => p.viaje_id || p.pedido_id), ["v2", PED2, "v3"])
  // la próxima por pedido (sin viajes) marca el pedido
  assert.equal(AS.porCargar(l, { ahora: T0, proxima: { viaje_id: null, pedido_id: PED2 } }).find((p) => p.pedido_id === PED2 && p.tipo === "pedido").proxima, true)
  // misma hora: por número de viaje; sin hora, al final
  const base = { tipo: "viaje", pedido_id: "P", obra: null, cliente: null, m3: 8, patente: null, mixer_id: null }
  const mismos = AS.porCargar([{ ...base, viaje_id: "b", n: 2, hora: iso(T0) }, { ...base, viaje_id: "z", n: 9, hora: null }, { ...base, viaje_id: "a", n: 1, hora: iso(T0) }], { ahora: T0 - 60000 })
  assert.deepEqual(mismos.map((p) => p.viaje_id), ["a", "b", "z"])
  // la ruta y la pantalla: Por cargar → Cargando → Cargadas, y tocar un renglón usa la misma «Próxima carga»
  const ruta = readFileSync(new URL("app/api/carga/despachos-para-unir/route.ts", RAIZ), "utf8")
  assert.match(ruta, /por_cargar/)
  assert.match(ruta, /programadosDeHoy\(sb, puesto, ahora, null, \{ conProxima: true \}\)/)
  const ui = readFileSync(new URL("components/carga/pantalla-carga.tsx", RAIZ), "utf8")
  const i = ["<PorCargarLista", 'texto="Cargando"', 'texto="Cargadas"'].map((x) => ui.indexOf(x))
  assert.ok(i[0] > 0 && i[0] < i[1] && i[1] < i[2])
  const ad = readFileSync(new URL("components/carga/asignar-despacho.tsx", RAIZ), "utf8")
  const lista = ad.slice(ad.indexOf("export function PorCargarLista"), ad.indexOf("export function Subtitulo"))
  assert.match(lista, /post\("\/api\/carga\/proxima", \{ puesto_id: puestoId, \.\.\.cuerpoProgramado\(p\) \}\)/)
  assert.match(lista, /puedeCargar && !p\.proxima/)
  assert.match(lista, /¿Es la próxima carga\?/)
})

// ───────────── Dibujo de la planta sin pesos en vivo (17/12): objetivo = receta × m³ por ciclo ─────────────

test("dibujo: objetivo por ciclo desde la receta, trompo por ciclos hechos y proceso resaltado", () => {
  const receta = { numero: 3, nombre: "PRUEBA", habilitada: true, salidas: [
    { salida: "arido_1", nombre_planta: "T1", valor: 950, unidad: "kg" }, { salida: "cemento_1", nombre_planta: "C1", valor: 320, unidad: "kg" },
    { salida: "aditivo_1", nombre_planta: "A1", valor: 2720, unidad: "g" }, { salida: "agua", nombre_planta: "Agua", valor: 158, unidad: "L" }] }
  const base = { actividad: "cargando", receta: 3, m3: 6, m3_ciclo: 1.5, ciclo: 3, ciclos: 4, contador: 40, proceso: "Cargando Agua ANTICIPADA", valores: {} }
  const e = I.estadoDibujoDesdeVivo(base, receta, true)
  assert.equal(e.en_ciclo, true)
  assert.equal(e.salidas.find((s) => s.salida === "arido_1").objetivo, 1425)
  assert.equal(e.salidas.find((s) => s.salida === "aditivo_1").objetivo, 4080)
  assert.equal(e.agua.objetivo, 237)
  assert.equal(e.m3_en_trompo, 3)
  assert.equal(e.salidas.find((s) => s.salida === "agua").pesando, true)
  assert.equal(e.salidas.find((s) => s.salida === "arido_1").pesando, false)
  assert.equal(e.salidas.every((s) => s.real === 0 && s.nivel_pct === 0), true)
  // descargando: suma el ciclo en curso y la cinta anda
  const d = I.estadoDibujoDesdeVivo({ ...base, proceso: "Descargando" }, receta, true)
  assert.equal(d.m3_en_trompo, 4.5)
  assert.equal(d.cinta_en_marcha, true)
  // suspendida: nada se resalta; libre: sin objetivos
  const s = I.estadoDibujoDesdeVivo({ ...base, proceso: "SUSPENCION" }, receta, true)
  assert.equal(s.suspendida, true)
  assert.equal(s.salidas.some((x) => x.pesando), false)
  const l = I.estadoDibujoDesdeVivo({ ...base, actividad: "libre", proceso: "Fin" }, receta, true)
  assert.equal(l.en_ciclo, false)
  assert.equal(l.salidas.every((x) => x.objetivo === 0), true)
  // sin receta conocida: objetivos en 0, no rompe
  assert.equal(I.estadoDibujoDesdeVivo(base, null, true).salidas.every((x) => x.objetivo === 0), true)
  assert.equal(I.estadoDibujoDesdeVivo(null, receta, true), null)
  assert.equal(I.grupoDeProceso("Pesando Aridos"), "arido")
  assert.equal(I.grupoDeProceso("Fin"), null)
})

// ───────────────────────────── Ritmo v3: 1 s cargando, 3 s en reposo, latido 60 s ─────────────────────────────

test("config: intervalo_carga_ms 1000 (entre 1 y 5 s) junto al de reposo; el script v3 los acota igual", () => {
  const conf = I.configPuente({ puesto: { id: "p", nombre: "x", etapa: "lectura" }, lee_reportes: false })
  assert.equal(conf.intervalo_ms, 3000)
  assert.equal(conf.intervalo_carga_ms, 1000)
  assert.ok(conf.intervalo_carga_ms >= I.INTERVALO_CARGA_MIN_MS && conf.intervalo_carga_ms <= I.INTERVALO_CARGA_MAX_MS)
  assert.ok(conf.intervalo_ms >= I.INTERVALO_MIN_MS && conf.intervalo_ms <= I.INTERVALO_MAX_MS)
  assert.equal(PR.VERSION, 3, "este archivo prueba el v3 (el sistema publica el v4)")
  assert.equal(PR.LATIDO_MS, I.LATIDO_MS)
  assert.equal(PR.LATIDO_MS, 60000)
  // Lo que baja el servidor, tal cual
  assert.deepEqual({ ...PR.normalizarRitmo(conf) }, { intervalo_ms: 3000, intervalo_carga_ms: 1000 })
  // Un servidor viejo (sin intervalo_carga_ms) o basura: 1 s por defecto; fuera de rango, a los topes
  assert.deepEqual({ ...PR.normalizarRitmo({ intervalo_ms: 3000 }) }, { intervalo_ms: 3000, intervalo_carga_ms: 1000 })
  assert.deepEqual({ ...PR.normalizarRitmo(null) }, { intervalo_ms: 3000, intervalo_carga_ms: 1000 })
  assert.deepEqual({ ...PR.normalizarRitmo({ intervalo_ms: "x", intervalo_carga_ms: -5 }) }, { intervalo_ms: 3000, intervalo_carga_ms: 1000 })
  assert.deepEqual({ ...PR.normalizarRitmo({ intervalo_ms: 100, intervalo_carga_ms: 100 }) }, { intervalo_ms: 2000, intervalo_carga_ms: 1000 })
  assert.deepEqual({ ...PR.normalizarRitmo({ intervalo_ms: 99999, intervalo_carga_ms: 99999 }) }, { intervalo_ms: 5000, intervalo_carga_ms: 5000 })
  // Cargando nunca más lento que en reposo
  assert.deepEqual({ ...PR.normalizarRitmo({ intervalo_ms: 2000, intervalo_carga_ms: 4000 }) }, { intervalo_ms: 2000, intervalo_carga_ms: 2000 })
  // Un puente v2 sigue leyendo intervalo_ms (el mismo de siempre) e ignora la clave nueva
  assert.equal(conf.intervalo_ms, I.INTERVALO_MS)
})

/**
 * Simula el metrónomo del script: un tic cada `base` ms (con ±60 ms de desfasaje), el guardia de `S.ocupado` (una
 * lectura + envío que tarda `dura(n)` ms) y las funciones puras del ritmo. Devuelve los momentos en que se leyó.
 */
function simularTics({ ms, estado, dura = () => 150, base = 1000, intervalo = 3000 }) {
  const ritmo = PR.normalizarRitmo({ intervalo_ms: intervalo, intervalo_carga_ms: base })
  const lecturas = []
  let ultima = 0, ocupadoHasta = -1, enCurso = 0, maxEnCurso = 0
  for (let k = 1; k * base <= ms; k++) {
    const ahora = T0 + k * base + ((k * 37) % 121) - 60
    if (ahora < ocupadoHasta) continue // S.ocupado: se saltea el tic
    enCurso = 0
    if (!PR.tocaLeer(ahora, ultima, PR.intervaloLectura(estado(ahora - T0), ritmo), ritmo.intervalo_carga_ms)) continue
    ultima = ahora
    enCurso++
    maxEnCurso = Math.max(maxEnCurso, enCurso)
    lecturas.push(ahora)
    ocupadoHasta = ahora + dura(lecturas.length)
  }
  return { lecturas, maxEnCurso, gaps: lecturas.slice(1).map((t, i) => t - lecturas[i]) }
}

test("ritmo: cargando lee (y manda) en cada tic de 1 s; en reposo cada 3 s; vuelve a 3 s al terminar", () => {
  const c = simularTics({ ms: 60000, estado: () => "cargando" })
  assert.equal(c.lecturas.length, 60, "una lectura por segundo")
  assert.ok(c.gaps.every((g) => g >= 800 && g <= 1200), "cada ~1 s")
  const r = simularTics({ ms: 60000, estado: () => "libre" })
  assert.equal(r.lecturas.length, 20, "una lectura cada 3 s")
  assert.ok(r.gaps.every((g) => g >= 2800 && g <= 3200), "cada ~3 s, aunque los tics no caigan exactos")
  assert.equal(simularTics({ ms: 30000, estado: () => "desconocido" }).lecturas.length, 10, "sin saber el estado, como en reposo")
  // 30 s libre, 30 s cargando, 30 s libre
  const m = simularTics({ ms: 90000, estado: (t) => (t > 30000 && t <= 60000 ? "cargando" : "libre") })
  const en = (a, b) => m.lecturas.filter((t) => t - T0 > a && t - T0 <= b).length
  assert.ok(en(33000, 60000) >= 26, "cargando: ~1 por segundo")
  assert.ok(en(63000, 90000) <= 10, "terminada la carga, vuelve a cada 3 s")
  assert.equal(PR.intervaloLectura("cargando", null), 1000)
  assert.equal(PR.intervaloLectura("libre", null), 3000)
  assert.equal(PR.tocaLeer(T0, 0, 3000, 1000), true, "la primera lectura, enseguida")
})

test("ritmo: nunca dos lecturas superpuestas; si una tarda más de 1 s, se saltean tics", () => {
  const lenta = simularTics({ ms: 30000, estado: () => "cargando", dura: () => 1700 })
  assert.equal(lenta.maxEnCurso, 1)
  assert.ok(lenta.gaps.every((g) => g >= 1700), "la siguiente arranca después de terminar la anterior")
  assert.ok(lenta.lecturas.length <= 15)
  // En el script: el guardia de S.ocupado está antes de leer y se libera al final de la cadena
  const t = TEXTO_SCRIPT
  const cuerpoTic = t.slice(t.indexOf("function tic()"), t.indexOf("function mirarRecetas("))
  assert.ok(cuerpoTic.indexOf("if (S.ocupado ||") >= 0 && cuerpoTic.indexOf("if (S.ocupado ||") < cuerpoTic.indexOf("S.ocupado = true"))
  assert.ok(cuerpoTic.indexOf("S.ocupado = true") < cuerpoTic.indexOf("leerIndumix("))
  assert.match(cuerpoTic, /\.catch\([^\n]*\n\s*\.then\(function \(\) \{ S\.ocupado = false; pintar\(\) \}\)/, "se libera siempre, aunque algo falle")
  // Un solo metrónomo: el Worker late a intervalo_carga_ms y solo se rehace si ese ritmo cambia
  const metro = t.slice(t.indexOf("function arrancarMetronomo()"), t.indexOf("// ── Diagnóstico"))
  assert.match(metro, /normalizarRitmo\(S\.config\)\.intervalo_carga_ms/)
  assert.match(metro, /ms === metronomoMs\) return/)
  assert.match(metro, /clearInterval\(respaldo\)/, "el respaldo sin Worker no se duplica")
})

test("latido: en reposo sin cambios, un envío cada 60 s; con cambios o eventos, enseguida; cargando, siempre", () => {
  const base = { eventos: 0, cargando: false, ultimoEnvioMs: T0, resumen: "A", enviado: "A" }
  assert.equal(PR.debeEnviar({ ...base, ahora: T0 + 15000 }), false, "ya no cada 15 s")
  assert.equal(PR.debeEnviar({ ...base, ahora: T0 + 59000 }), false)
  assert.equal(PR.debeEnviar({ ...base, ahora: T0 + 60000 }), true, "latido de 60 s")
  assert.equal(PR.debeEnviar({ ...base, ahora: T0 + 3000, resumen: "B" }), true, "algo cambió")
  assert.equal(PR.debeEnviar({ ...base, ahora: T0 + 3000, eventos: 1 }), true, "hay eventos")
  assert.equal(PR.debeEnviar({ ...base, ahora: T0 + 1000, cargando: true }), true, "cargando, en cada lectura")
  assert.equal(PR.debeEnviar({ ...base, ultimoEnvioMs: 0, ahora: T0 }), true, "el primero, enseguida")
  // Una hora de reposo sin cambios (lectura cada 3 s): 60 envíos
  let ultimo = 0, envios = 0
  for (let t = T0; t < T0 + 3600000; t += 3000) if (PR.debeEnviar({ ...base, ultimoEnvioMs: ultimo, ahora: t })) { envios++; ultimo = t }
  assert.equal(envios, 60)
})

test("reportes: la pasada sigue con su ritmo en tiempo (1 por minuto como mucho), no por cantidad de tics", () => {
  const t = TEXTO_SCRIPT
  const pasada = t.slice(t.indexOf("function pasadaDeReportes()"), t.indexOf("// ── Metrónomo"))
  assert.match(pasada, /Date\.now\(\) - S\.ultimaPasada < 60000\) return/)
  assert.match(pasada, /Date\.now\(\) - S\.ultimoRepQuieto > 600000/)
  // El editor de recetas se sigue mirando cada 3 s aunque la planta cargue
  const cuerpoTic = t.slice(t.indexOf("function tic()"), t.indexOf("function mirarRecetas("))
  assert.match(cuerpoTic, /tocaLeer\(ahora, S\.ultimaReceta, ritmo\.intervalo_ms, ritmo\.intervalo_carga_ms\)/)
})

test("servidor: acepta 1 estado por segundo (tope 0,5 s por puesto)", async () => {
  assert.equal(PS.VIVO_MIN_MS, 500)
  let filtro = null
  const sb = { from: () => ({ update: () => ({ eq: () => ({ or: (f) => { filtro = f; return { select: async () => ({ data: [{ id: "p" }], error: null }) } } }) }) }) }
  assert.equal(await PS.guardarVivo(sb, "p", {}, T0), "ok")
  assert.ok(filtro.includes(new Date(T0 - 500).toISOString()), "compara contra 0,5 s antes")
  const sbFreno = { from: () => ({ update: () => ({ eq: () => ({ or: () => ({ select: async () => ({ data: [], error: null }) }) }) }) }) }
  assert.equal(await PS.guardarVivo(sbFreno, "p", {}, T0), "frecuencia")
})

test("señal: en reposo (latido de 60 s) no se pone ámbar ni roja entre latidos; cargando, como antes; «al instante»", () => {
  assert.equal(I.estadoSenal(iso(T0 - 63000), T0, true, true).nivel, "ok", "63 s en reposo: normal")
  assert.equal(I.estadoSenal(iso(T0 - 80000), T0, true, true).nivel, "demorada")
  assert.equal(I.estadoSenal(iso(T0 - 95000), T0, true, true).nivel, "sin_senal")
  assert.equal(I.estadoSenal(iso(T0 - 30000), T0, true, false).nivel, "demorada", "cargando, 30 s sin señal ya es raro")
  assert.equal(I.estadoSenal(iso(T0 - 70000), T0, true, false).nivel, "sin_senal")
  assert.equal(I.estadoSenal(iso(T0 - 5000), T0, false, true).nivel, "indumix")
  assert.equal(I.textoUltimaSenal(0), "al instante")
  assert.equal(I.textoUltimaSenal(4), "al instante")
  assert.equal(I.textoUltimaSenal(5), "hace 5 s")
  assert.equal(I.textoUltimaSenal(150), "hace 3 min")
})

test("cada versión del script en su archivo: el v2 queda congelado para los marcadores viejos", () => {
  assert.equal(I.rutaScript(2), "/puente/indumix.js")
  assert.equal(I.rutaScript(I.VERSION_SCRIPT), `/puente/indumix-v${I.VERSION_SCRIPT}.js`)
  const v2 = readFileSync(new URL("public/puente/indumix.js", RAIZ), "utf8")
  assert.match(v2, /var VERSION = 2\b/)
  assert.match(TEXTO_SCRIPT, /var VERSION = 3\b/)
  const v4 = readFileSync(new URL(`public/puente/indumix-v${I.VERSION_SCRIPT}.js`, RAIZ), "utf8")
  assert.match(v4, new RegExp(`var VERSION = ${I.VERSION_SCRIPT}\\b`))
  const huella = "sha384-" + "A".repeat(64)
  assert.ok(I.armarMarcador({ base: "https://x", huella, version: 3, modo: "propia-blank" }).includes('"/puente/indumix-v3.js"+"?v="+V'))
  assert.ok(I.armarMarcador({ base: "https://x", huella, version: 2, modo: "propia-blank" }).includes('"/puente/indumix.js"+"?v="+V'))
})

// ───────────────────────────── Dibujo de la planta real (maqueta del 18/12) ─────────────────────────────

test("planta real: usa PlantaDibujo y la línea de estado; la tarjeta grande EstadoPlantaReal ya no está", () => {
  const ui = readFileSync(new URL("components/carga/pantalla-carga.tsx", RAIZ), "utf8")
  const real = ui.slice(ui.indexOf("function PlantaReal("), ui.indexOf("function Ban("))
  assert.ok(real.length > 100, "encuentra PlantaReal")
  assert.match(real, /<PlantaDibujo /)
  assert.match(real, /<LineaEstadoPlanta /)
  assert.doesNotMatch(real, /<PlantaVivo /)
  assert.doesNotMatch(ui, /EstadoPlantaReal/)
  assert.doesNotMatch(readFileSync(new URL("components/carga/planta-vivo.tsx", RAIZ), "utf8"), /EstadoPlantaReal/)
})

test("simulador: sigue usando PlantaVivo (con previa y cambio de tolva)", () => {
  const ui = readFileSync(new URL("components/carga/pantalla-carga.tsx", RAIZ), "utf8")
  const sim = ui.slice(0, ui.indexOf("function PlantaReal("))
  assert.match(sim, /<PlantaVivo estado=\{e\}[\s\S]*?previa=\{previa\}[\s\S]*?onCambiarTolva=/)
})

test("dibujo: todas las animaciones están dentro de prefers-reduced-motion: no-preference", () => {
  const f = readFileSync(new URL("components/carga/planta-dibujo.tsx", RAIZ), "utf8")
  const ini = f.indexOf("@media (prefers-reduced-motion: no-preference){")
  assert.ok(ini >= 0, "tiene el bloque de movimiento")
  // fin del bloque: la llave que cierra el @media
  let prof = 0, fin = -1
  for (let i = f.indexOf("{", ini); i < f.length; i++) {
    if (f[i] === "{") prof++
    else if (f[i] === "}" && --prof === 0) { fin = i; break }
  }
  assert.ok(fin > ini)
  const fuera = f.slice(0, ini) + f.slice(fin + 1)
  assert.doesNotMatch(fuera, /animation\s*:|@keyframes|transition\s*:/, "nada se mueve fuera del bloque")
  assert.doesNotMatch(f, /animate-(pulse|spin|ping|bounce)|transition-\[|duration-\d/, "sin animaciones de Tailwind")
  for (const k of ["pd-cinta", "pd-trompo", "pd-titila", "pd-cae", "pd-llena"]) assert.ok(f.slice(ini, fin).includes(`.${k}{`), k)
})

test("dibujo: «Cargando Arido 2» marca solo la tolva 2", () => {
  const receta = { numero: 3, nombre: "PRUEBA", habilitada: true, salidas: [
    { salida: "arido_1", nombre_planta: "T1", valor: 950, unidad: "kg" }, { salida: "arido_2", nombre_planta: "T2", valor: 231, unidad: "kg" },
    { salida: "arido_3", nombre_planta: "T3", valor: 694, unidad: "kg" }] }
  const v = { actividad: "cargando", receta: 3, m3: 6, m3_ciclo: 1.5, ciclo: 1, ciclos: 4, contador: 1, proceso: "Cargando Arido 2", valores: {} }
  const e = I.estadoDibujoDesdeVivo(v, receta, true)
  assert.deepEqual(e.salidas.filter((x) => x.pesando).map((x) => x.salida), ["arido_2"])
  const todas = I.estadoDibujoDesdeVivo({ ...v, proceso: "Cargando Aridos" }, receta, true)
  assert.deepEqual(todas.salidas.filter((x) => x.pesando).map((x) => x.salida), ["arido_1", "arido_2", "arido_3"])
})
