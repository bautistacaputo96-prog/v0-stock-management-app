// Pruebas del puente v4 «lee todo» (docs/specs/2026-12-23-puente-lee-todo.md, sección 14, y «Intervenciones manuales
// y cortes»). El script (public/puente/indumix-v4.js) se carga con `vm` en un contexto sin `window`: solo define sus
// funciones puras. Para las escrituras, un Indumix FALSO en memoria que guarda variables y anota cada dirección. Del
// lado del servidor, una base simulada en memoria. Sin red, sin Indumix y sin la base real. Todo inventado.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import vm from "node:vm"
import * as I from "../carga/indumix.ts"
import * as CR from "../carga/puente-credencial.ts"
import * as ES from "../carga/emparejar-servidor.ts"
import * as AS from "../carga/asignar.ts"
import * as A from "../carga/auditoria.ts"
import * as RS from "../carga/recetas-servidor.ts"
import * as RC from "../carga/receta.ts"
import * as MA from "../carga/manual.ts"
import * as SO from "../carga/sombra.ts"

const RAIZ = new URL("../../", import.meta.url)
const TEXTO = readFileSync(new URL("public/puente/indumix-v4.js", RAIZ), "utf8")
const ctx = vm.createContext({})
vm.runInContext(TEXTO, ctx)
const PR = ctx.PuenteRebucret
const T0 = Date.UTC(2026, 11, 23, 13, 0, 0)
const iso = (ms) => new Date(ms).toISOString()
const PUESTO = "aaaaaaaa-1111-4111-8111-000000000001"
const PLANTA = "bbbbbbbb-2222-4222-8222-000000000001"
const PU = { id: PUESTO, plant_id: PLANTA, nombre: "Canning · Indumix", sistema: "indumix", etapa: "lectura" }
const SIM = { id: "aaaaaaaa-1111-4111-8111-000000000002", plant_id: PLANTA, nombre: "Canning · simulador", sistema: "simulador", etapa: "apagado" }
const PE = "Receta.Receta_Editar."
const V = I.VAR
const copiaJ = (x) => JSON.parse(JSON.stringify(x))
/** Un evento del script como lo manda al sistema (con id y hora). */
const aEvento = (e, id = "a") => ({ id: id.repeat(32).slice(0, 32), tipo: e.tipo, at_pc: iso(T0), contador: e.contador ?? null, fin_estimado: false, datos: copiaJ(e.datos || {}) })

// ───────────────────────────── Indumix falso (en memoria) ─────────────────────────────

/** 20 recetas inventadas: la n tiene Arido1 = 1000 + n, Cemento1 = 300 + n… */
function recetasFalsas() {
  const r = {}
  for (let n = 1; n <= 20; n++) r[n] = { Nombre: `R${n}`, Arido1: String(1000 + n), Arido2: "800", Arido3: "0", Arido4: "0", Cemento1: String(300 + n), Cemento2: "0", Agua1: "170", Aditivo1: "1500", Aditivo2: "0", SecArido1: "1", SecArido2: "2", SecArido3: "0", SecArido4: "0", Habilitado: "1" }
  return r
}

/**
 * Indumix falso: guarda variables, aplica las escrituras de índices (neReceta carga el editor con esa receta) y anota
 * cada dirección. `ganchos` deja meter cosas en medio (una persona, una carga que arranca, otra pantalla).
 */
function indumixFalso(o = {}) {
  const recetas = recetasFalsas()
  const vars = {
    [V.contador]: "40", [V.proceso]: "Fin", [V.ciclo]: "0", [V.pb_inicio]: "0", "@GV.PB_PARADA": "0", "@GV.PB_SUSPENCION": "0", [V.receta]: "3",
    "Receta.neReceta": String(o.original ?? 5), "Receta.neReporte": "1",
  }
  const cargarEditor = (n) => { const r = recetas[n]; if (r) for (const k in r) vars[PE + k] = r[k] }
  cargarEditor(Number(vars["Receta.neReceta"]))
  const urls = []
  let reloj = T0, lecturas = 0, escrituras = 0
  const F = {
    vars, urls, recetas, pantalla: o.pantalla || "inicio", caido: false, ganchos: o.ganchos || {},
    ahora: () => reloj,
    esperar: (ms) => { reloj += ms; return Promise.resolve() },
    leer: (nombres) => {
      lecturas++
      if (F.caido) return Promise.reject(new Error("Indumix no responde"))
      F.ganchos.alLeer?.(F, lecturas)
      const out = {}
      for (const n of nombres) if (vars[n] !== undefined) out[n] = vars[n]
      return Promise.resolve(out)
    },
    pedir: (url) => {
      urls.push(url)
      if (F.caido) return Promise.reject(new Error("Indumix no responde"))
      const m = /writeVal\.exe\?(Receta\.ne(?:Receta|Reporte))\+(\d+)$/.exec(url)
      if (!m) throw new Error("dirección inesperada " + url)
      escrituras++
      vars[m[1]] = m[2]
      if (m[1] === "Receta.neReceta") cargarEditor(Number(m[2]))
      F.ganchos.alEscribir?.(F, m[1], Number(m[2]), escrituras)
      return Promise.resolve({ ok: true, status: 200 })
    },
  }
  return F
}

/** Las dependencias del recorrido con el Indumix falso y un limitador real del script. */
function depFalsa(F, o = {}) {
  const lim = o.limitador || PR.crearLimitador({ por_hora: 150 })
  if (!o.limitador) lim.nuevaPasada(o.tope || 26)
  return {
    lim,
    leer: (vs) => F.leer(vs),
    escribir: (variable, n, restaurar) => { lim.pedir(F.ahora(), restaurar); return PR.escribirIndice(variable, n, F.pedir, "http://192.168.0.10") },
    esperar: F.esperar,
    ahora: F.ahora,
    seguro: o.seguro || (() => null),
    pantalla: () => F.pantalla,
  }
}

// ───────────────────────────── 14.1 · Script v4 ─────────────────────────────

test("v4: sin window solo define funciones; su versión es la del sistema", () => {
  assert.ok(PR && typeof PR.escribirIndice === "function")
  assert.equal(PR.VERSION, 4)
  assert.equal(PR.VERSION, I.VERSION_SCRIPT)
  assert.equal(Object.keys(ctx).filter((k) => k !== "PuenteRebucret").length, 0)
})

test("14.1.1 lista blanca: escribirIndice acepta neReceta 1..20 y neReporte 1..10; rechaza todo lo demás ANTES de armar la dirección", () => {
  const urls = []
  const pedir = (u) => { urls.push(u); return "ok" }
  for (let n = 1; n <= 20; n++) PR.escribirIndice("Receta.neReceta", n, pedir, "http://192.168.0.10")
  for (let n = 1; n <= 10; n++) PR.escribirIndice("Receta.neReporte", n, pedir, "http://192.168.0.10")
  assert.equal(urls.length, 30)
  assert.equal(urls[0], "http://192.168.0.10/cgi-bin/writeVal.exe?Receta.neReceta+1")
  assert.equal(urls[29], "http://192.168.0.10/cgi-bin/writeVal.exe?Receta.neReporte+10")
  for (const v of ["Receta.beReceta", "Receta.Receta_Editar.Cemento1", "@GV.nReceta", "@GV.PB_INICIO", "Receta.neReceta ", "receta.nereceta", "", null, 1, "__proto__", "toString", "constructor"])
    assert.throws(() => PR.escribirIndice(v, 1, pedir), /lista blanca/)
  for (const n of [0, 21, "1", 1.5, NaN, -1, null, undefined, Infinity, "1+@GV.PB_INICIO"]) assert.throws(() => PR.escribirIndice("Receta.neReceta", n, pedir), /fuera de rango/)
  for (const n of [0, 11]) assert.throws(() => PR.escribirIndice("Receta.neReporte", n, pedir), /fuera de rango/)
  assert.equal(urls.length, 30, "nada rechazado llegó a pedirse")
  // ESCRITURAS: congelado, con esas dos claves exactas (igual que el servidor)
  assert.deepEqual(Object.keys(PR.ESCRITURAS).sort(), ["Receta.neReceta", "Receta.neReporte"])
  assert.equal(Object.isFrozen(PR.ESCRITURAS), true)
  assert.equal(Object.isFrozen(PR.ESCRITURAS["Receta.neReceta"]), true)
  assert.deepEqual(copiaJ(PR.ESCRITURAS), copiaJ(I.ESCRITURAS_INDUMIX))
})

test("14.1.1 estático: una sola aparición de writeVal (en escribirIndice) y un solo lugar que la llama; nada de beReceta ni Receta_Editar al escribir", () => {
  const t = TEXTO
  assert.equal((t.match(/writeVal/g) || []).length, 1, "una sola aparición de writeVal")
  const def = t.slice(t.indexOf("function escribirIndice("), t.indexOf("function memoVacio("))
  assert.match(def, /writeVal\.exe\?" \+ variable \+ "\+" \+ String\(n\)/)
  assert.doesNotMatch(def, /beReceta|Receta_Editar|PB_|nReceta/)
  assert.match(t, /var ESCRITURAS = Object\.freeze\(\{ "Receta\.neReceta": Object\.freeze\(\[1, 20\]\), "Receta\.neReporte": Object\.freeze\(\[1, 10\]\) \}\)/)
  // escribirIndice: la definición, el export y UNA llamada (en depEscritura, con el limitador antes)
  const usos = [...t.matchAll(/escribirIndice\(/g)].map((m) => m.index)
  assert.equal(usos.length, 2, "la definición y una sola llamada")
  const llamada = t.slice(t.lastIndexOf("function depEscritura(", usos[1]), usos[1])
  assert.match(llamada, /limitador\.pedir\(mono\(\), restaurar\)/)
  // Antes de escribir, en el mismo turno, se releen Proceso y PB_INICIO (M1) y la escritura tiene tiempo máximo (I1)
  assert.match(llamada, /leerArranque\(\)/)
  assert.match(llamada, /conTiempo\(function \(signal\)/)
  // Ninguna otra dirección de cgi-bin que la lectura y la escritura de índices
  const cgi = [...t.matchAll(/cgi-bin\/([A-Za-z]+)\.exe/g)].map((m) => m[1])
  assert.deepEqual([...new Set(cgi)].sort(), ["ILRReadValues", "writeVal"])
  assert.equal((t.match(/innerHTML|outerHTML|insertAdjacentHTML/g) || []).length, 0)
  assert.doesNotMatch(t, /eval\(|new Function\(/)
  // La única llamada a fetch con método distinto de POST de lectura/GET: ningún PUT/DELETE
  assert.doesNotMatch(t, /method: "(PUT|DELETE|PATCH)"/)
})

test("14.1.2 barrido normal: 20 recetas leídas, 20 escrituras + 1 restauración, índice y editor como estaban, @GV.nReceta y núcleo sin cambios", async () => {
  const F = indumixFalso({ original: 5 })
  const antes = copiaJ(F.vars)
  const b = await PR.barrerRecetas(depFalsa(F))
  assert.equal(b.recetas.length, 20)
  assert.equal(b.completo, true)
  assert.equal(b.res.escritas, 21)
  assert.equal(F.urls.length, 21)
  assert.deepEqual(F.urls.map((u) => Number(u.split("+")[1])), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 1, 2, 3, 4, 5, 5])
  assert.ok(F.urls.every((u) => u.includes("writeVal.exe?Receta.neReceta+")))
  assert.equal(F.vars["Receta.neReceta"], "5")
  for (const k of Object.keys(antes)) assert.equal(F.vars[k], antes[k], `${k} igual que antes`)
  assert.equal(b.res.restaurado, true)
  assert.equal(b.res.verificado, true)
  assert.equal(b.res.cortado_por, null)
  assert.ok(b.res.duracion_s <= 60)
  // Lo que sube: campos del editor sin el prefijo, que el servidor convierte
  const r7 = b.recetas.find((r) => r.numero === 7)
  assert.equal(r7.campos.Arido1, "1007")
  const rec = I.recetaDesdeCampos(7, r7.campos)
  assert.equal(rec.ok, true)
  assert.equal(rec.receta.salidas.find((s) => s.salida === "cemento_1").valor, 307)
  // Evento indices, sin barrido_cortado
  assert.deepEqual(copiaJ(b.eventos.map((e) => e.tipo)), ["indices"])
  assert.equal(b.eventos[0].datos.restaurado, true)
  assert.equal(I.validarEvento(aEvento(b.eventos[0])).ok, true)
})

test("14.1.3 arranca una carga (sube el contador) en medio: corta, restaura, ≤ 9 escrituras y barrido_cortado", async () => {
  const F = indumixFalso({ original: 1, ganchos: { alEscribir: (F, v, n) => { if (n === 7) F.vars[V.contador] = "41" } } })
  const b = await PR.barrerRecetas(depFalsa(F))
  assert.ok(b.res.escritas <= 9)
  assert.equal(b.res.cortado_por, "nucleo")
  assert.equal(F.vars["Receta.neReceta"], "1", "restaurado")
  assert.equal(b.res.restaurado, true)
  assert.equal(b.completo, false)
  assert.deepEqual(copiaJ(b.eventos.map((e) => e.tipo)), ["indices", "barrido_cortado"])
  assert.equal(I.validarEvento(aEvento(b.eventos[0], "b")).ok, true)
  assert.equal(I.validarEvento(aEvento(b.eventos[1], "c")).ok, true)
})

test("14.1.4 el plantista mueve neReceta en medio: corta SIN restaurar encima", async () => {
  let movida = false
  const F = indumixFalso({ original: 5, ganchos: { alLeer: (F, k) => { if (!movida && F.urls.length === 4 && k > 10) { movida = true; F.vars["Receta.neReceta"] = "12" } } } })
  const b = await PR.barrerRecetas(depFalsa(F))
  assert.equal(b.res.cortado_por, "persona")
  assert.equal(b.res.restaurado, null, "no corresponde restaurar: el valor es de la persona")
  assert.equal(F.vars["Receta.neReceta"], "12")
  assert.ok(!F.urls.slice(4).length, "después de verlo no escribió nada")
})

test("14.1.5 la pestaña de Indumix pasa a RECETAS en medio: corta y restaura; si arranca con RECETAS abierta, cero escrituras", async () => {
  const F = indumixFalso({ original: 5, ganchos: { alEscribir: (F, v, n, k) => { if (k === 3) F.pantalla = "recetas" } } })
  const b = await PR.barrerRecetas(depFalsa(F))
  assert.equal(b.res.cortado_por, "pantalla")
  assert.equal(b.res.restaurado, true)
  assert.equal(F.vars["Receta.neReceta"], "5")
  assert.equal(F.urls.length, 4, "3 + la restauración")
  const G = indumixFalso({ original: 5, pantalla: "recetas" })
  const c = await PR.barrerRecetas(depFalsa(G))
  assert.equal(G.urls.length, 0)
  assert.equal(c.eventos.length, 0)
  // «desconocida» (no se puede mirar) tampoco escribe
  const H = indumixFalso({ original: 5, pantalla: "desconocida" })
  await PR.barrerRecetas(depFalsa(H))
  assert.equal(H.urls.length, 0)
})

test("14.1.6 dos lecturas distintas tres veces → corta y restaura; Indumix deja de responder → restaurado false", async () => {
  let k = 0
  const F = indumixFalso({ original: 5, ganchos: { alLeer: (F) => { if (F.urls.length === 2) F.vars[PE + "Aditivo2"] = String(++k) } } })
  const b = await PR.barrerRecetas(depFalsa(F))
  assert.equal(b.res.cortado_por, "inestable")
  assert.equal(b.res.restaurado, true)
  assert.equal(F.vars["Receta.neReceta"], "5")
  const G = indumixFalso({ original: 5, ganchos: { alEscribir: (F, v, n, k) => { if (k === 2) F.caido = true } } })
  const c = await PR.barrerRecetas(depFalsa(G))
  assert.equal(c.res.cortado_por, "indumix")
  assert.equal(c.res.restaurado, false)
  assert.equal(c.eventos[0].datos.restaurado, false)
})

test("14.1.7 original desconocido (0 o 25) → cero escrituras; reposo no seguro (config vieja, llave apagada, otro puente) → cero", async () => {
  for (const o of [0, 25]) {
    const F = indumixFalso({ original: o })
    const b = await PR.barrerRecetas(depFalsa(F))
    assert.equal(F.urls.length, 0)
    assert.equal(b.res.cortado_por, "original_desconocido")
  }
  const base = reposoBase()
  for (const cambio of [{ config_at: T0 - 16 * 60000 }, { llave: false }, { instancias: 2 }]) {
    const F = indumixFalso({ original: 5 })
    const b = await PR.barrerRecetas(depFalsa(F, { seguro: () => PR.reposoSeguro({ ...base, ...cambio }) }))
    assert.equal(F.urls.length, 0, JSON.stringify(cambio))
    assert.match(b.res.cortado_por, /\S/)
  }
})

/** Un reposo seguro que da «se puede». */
function reposoBase() {
  return {
    ahora: T0, llave: true, config_at: T0 - 60000, indumix_ok_at: T0 - 1000,
    valores: { [V.proceso]: "Fin", [V.pb_inicio]: "0", "@GV.PB_PARADA": "0", "@GV.PB_SUSPENCION": "0", [V.contador]: "40" },
    estado: "libre", abierta: null, nucleo_quieto_desde: T0 - 4 * 60000, ultimo_fin: T0 - 10 * 60000, diagnostico: false, instancias: 1,
    pantalla: "inicio", prohibida: "recetas", ajeno_at: null, manual_at: null, bloqueado: null, freno_hasta: 0,
  }
}

test("6.2 reposoSeguro: cada condición frena (incluidos PB_* y una intervención manual en los últimos 30 min)", () => {
  const b = reposoBase()
  assert.equal(PR.reposoSeguro(b), null)
  const frenan = [
    { llave: false }, { config_at: T0 - 121 * 1000 }, { config_at: T0 + 5000 }, { indumix_ok_at: T0 - 6000 }, { indumix_ok_at: T0 + 1000 },
    { valores: { ...b.valores, [V.proceso]: "Marcha" } },
    { valores: { ...b.valores, [V.pb_inicio]: "1" } }, { valores: { ...b.valores, "@GV.PB_PARADA": "1" } }, { valores: { ...b.valores, "@GV.PB_SUSPENCION": "1" } },
    { valores: { [V.proceso]: "Fin" } }, { estado: "cargando" }, { abierta: { contador: 41 } }, { nucleo_quieto_desde: T0 - 2 * 60000 },
    { ultimo_fin: T0 - 60000 }, { diagnostico: true }, { instancias: 2 }, { pantalla: "recetas" }, { pantalla: "desconocida" },
    { pantalla: "reporte" }, { pantalla: "otra" }, { pantalla: undefined },
    { ajeno_at: T0 - 20 * 60000 }, { manual_at: T0 - 29 * 60000 }, { bloqueado: "tope" }, { freno_hasta: T0 + 1000 },
  ]
  for (const c of frenan) assert.notEqual(PR.reposoSeguro({ ...b, ...c }), null, JSON.stringify(c))
  // Pantalla: lista blanca (I2). Solo INICIO o la pestaña cerrada; REPORTE frena también las escrituras de recetas
  assert.match(PR.reposoSeguro({ ...b, pantalla: "otra" }), /no está en INICIO/)
  assert.notEqual(PR.reposoSeguro({ ...b, pantalla: "reporte", prohibida: "reporte" }), null)
  assert.equal(PR.reposoSeguro({ ...b, manual_at: T0 - 31 * 60000 }), null)
  // Configuración de hace menos de 2 min (M3)
  assert.equal(PR.reposoSeguro({ ...b, config_at: T0 - 119 * 1000 }), null)
  assert.equal(PR.CONFIG_ESCRIBE_MS, 120000)
  assert.equal(PR.reposoSeguro({ ...b, pantalla: "cerrada" }), null, "pestaña de Indumix cerrada: nadie la mira en esta PC")
})

test("6.3 pantallaIndumix: mira sin tocar la pestaña de Indumix y sus marcos", () => {
  const ventana = (path, title, frames = []) => ({ closed: false, location: { pathname: path }, document: { title }, frames })
  assert.equal(PR.pantallaIndumix(ventana("/inicio.html", "Indumix")), "inicio")
  assert.equal(PR.pantallaIndumix(ventana("/", "Indumix", [ventana("/recetas.html", "")])), "recetas")
  assert.equal(PR.pantallaIndumix(ventana("/reporte.html", "")), "reporte")
  assert.equal(PR.pantallaIndumix(ventana("/alarmas.html", "Alarmas")), "otra")
  assert.equal(PR.pantallaIndumix({ closed: true }), "cerrada")
  assert.equal(PR.pantallaIndumix(null), "desconocida")
  assert.equal(PR.pantallaIndumix({ closed: false, get location() { throw new Error("cross-origin") } }), "desconocida")
})

test("14.1.8 topes: más de 26 escrituras en un barrido → se frena y no escribe más hasta recargar; reportes ≤ 11; 150 por hora", async () => {
  const F = indumixFalso({ original: 5 })
  const numeros = [...PR.ordenBarrido(5, 20), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  const dep = depFalsa(F)
  const b = await PR.recorrerIndice(dep, { variable: "Receta.neReceta", max: 20, numeros, vars: [], nucleo: [V.contador], prohibida: "recetas" })
  assert.equal(b.cortado_por, "tope")
  assert.equal(b.tope, true)
  assert.ok(F.urls.length <= 26)
  assert.equal(F.vars["Receta.neReceta"], "5", "la restauración usó la reservada")
  assert.equal(dep.lim.bloqueado, "tope")
  assert.throws(() => dep.lim.pedir(T0, false), /tope/)
  // Una pasada nueva no lo destraba (hasta recargar la pestaña)
  dep.lim.nuevaPasada(26)
  assert.throws(() => dep.lim.pedir(T0, false), /tope/)
  // Reportes: 10 lugares + restaurar = 11
  const L = PR.crearLimitador({})
  L.nuevaPasada(11)
  for (let i = 0; i < 10; i++) L.pedir(T0, false)
  L.pedir(T0, true)
  assert.throws(() => L.pedir(T0, true), /tope/)
  // 150 por hora en total
  const H = PR.crearLimitador({})
  let n = 0
  try { for (let p = 0; p < 10; p++) { H.nuevaPasada(26); for (let i = 0; i < 20; i++) { H.pedir(T0 + p * 1000, false); n++ } } } catch { /* tope */ }
  assert.ok(n <= 149)
  assert.equal(H.bloqueado, "tope")
  assert.ok(H.porHora(T0 + 20000) <= 150)
})

test("14.1.9 lectura pasiva (I4): sube solo lo guardado (sin cambios desde que se abrió, o visto con GUARDAR); lo editado sin guardar, nunca", () => {
  const F = indumixFalso({ original: 4 })
  const lect = (extra = {}) => ({ ok: true, valores: { ...F.vars, ...extra } })
  let m = null, r
  const paso = (t, editando = false, extra) => { r = PR.pasivaReceta(m, lect(extra), t, editando); m = r.memo; return r.subir }
  // Al arrancar el puente no vio la apertura de la 4: no la sube aunque esté quieta
  assert.equal(paso(T0), null)
  assert.equal(paso(T0 + 7000), null, "arranque: no se sabe si lo que muestra está guardado")
  // Se abre la 5 (el editor carga lo guardado): quieta 6 s → sube una vez
  F.vars["Receta.neReceta"] = "5"
  for (const k in F.recetas[5]) F.vars[PE + k] = F.recetas[5][k]
  assert.equal(paso(T0 + 10000), null)
  assert.equal(paso(T0 + 13000), null)
  const s5 = paso(T0 + 16000)
  assert.equal(s5.numero, 5)
  assert.equal(s5.campos.Arido1, "1005")
  assert.equal(paso(T0 + 19000), null, "misma huella: una sola vez")
  // La editan y no guardan: quieta, sin «editando», más de 60 s → NO sube
  F.vars[PE + "Agua1"] = "175"
  assert.equal(paso(T0 + 20000), null)
  assert.equal(paso(T0 + 27000, true), null)
  assert.equal(paso(T0 + 90000), null, "editado sin guardar: no se sube nunca")
  assert.equal(paso(T0 + 150000), null)
  // Aprietan GUARDAR con esos valores (quietos hace rato) → sube
  const g = paso(T0 + 151000, false, { "Receta.beReceta": "1" })
  assert.equal(g.campos.Agua1, "175")
  assert.equal(paso(T0 + 158000), null)
  // Cambiar de receta y que la primera lectura traiga todavía los valores de la anterior: la apertura es la siguiente
  F.vars["Receta.neReceta"] = "6"
  assert.equal(paso(T0 + 160000), null, "el editor todavía muestra la 5")
  for (const k in F.recetas[6]) F.vars[PE + k] = F.recetas[6][k]
  assert.equal(paso(T0 + 163000), null)
  assert.equal(paso(T0 + 170000).campos.Arido1, "1006")
})

test("14.1.10 reportes: recorre neReporte, no escribe con REPORTE abierta y verifica la restauración", async () => {
  const F = indumixFalso({})
  F.vars["Receta.neReporte"] = "3"
  const leidos = []
  const r = await PR.recorrerIndice(depFalsa(F, { tope: 11 }), { variable: "Receta.neReporte", max: 10, numeros: [1, 2, 3], vars: [], nucleo: [V.contador], prohibida: "reporte", alLeer: (n) => leidos.push(n) })
  assert.deepEqual(leidos, [1, 2, 3])
  assert.deepEqual(F.urls.map((u) => u.split("?")[1]), ["Receta.neReporte+1", "Receta.neReporte+2", "Receta.neReporte+3", "Receta.neReporte+3"])
  assert.equal(r.restaurado, true)
  assert.equal(F.vars["Receta.neReporte"], "3")
  const G = indumixFalso({ pantalla: "reporte" })
  await PR.recorrerIndice(depFalsa(G, { tope: 11 }), { variable: "Receta.neReporte", max: 10, numeros: [1, 2], vars: [], nucleo: [], prohibida: "reporte" })
  assert.equal(G.urls.length, 0)
})

// ── Rechazo del revisor (B2, B3, M4, I3): índice movido sin restaurar ──

/** Un depFalsa con la escritura número `k` cambiada por `f(original, variable, n, restaurar)`. */
function depCon(F, cambios, o = {}) {
  const dep = depFalsa(F, o)
  const esc = dep.escribir
  let k = 0
  dep.escribir = (v, n, r) => { k++; return cambios[k] ? cambios[k](() => esc(v, n, r), v, n, r) : esc(v, n, r) }
  dep.anotados = []
  dep.anotar = (x) => dep.anotados.push(x ? { ...x } : null)
  return dep
}

test("B2 la escritura sale y falla después (cortada por tiempo, pero se aplicó): cuenta, restaura, verifica y manda «indices»", async () => {
  const F = indumixFalso({ original: 5 })
  const dep = depCon(F, { 3: (esc) => esc().then(() => { throw new Error("Indumix no respondió a tiempo") }) })
  const b = await PR.barrerRecetas(dep)
  assert.equal(b.res.cortado_por, "indumix")
  assert.equal(b.res.escritas, 4, "3 que salieron + la restauración")
  assert.equal(F.vars["Receta.neReceta"], "5")
  assert.equal(F.urls.at(-1).split("+")[1], "5")
  assert.equal(b.res.restaurado, true)
  assert.equal(b.res.verificado, true)
  assert.deepEqual(copiaJ(b.eventos.map((e) => e.tipo)), ["indices", "barrido_cortado"])
  // Antes de cada escritura quedó anotado el índice movido; al verificar la restauración, se borra
  assert.deepEqual(dep.anotados[0], { variable: "Receta.neReceta", original: 5, escrito: 6 })
  assert.equal(dep.anotados.at(-1), null)
  // Salió y se perdió (no se aplicó): igual restaura
  const G = indumixFalso({ original: 5 })
  const c = await PR.barrerRecetas(depCon(G, { 2: () => Promise.reject(new Error("se cortó la red")) }))
  assert.equal(c.res.escritas, 3)
  assert.equal(c.res.restaurado, true)
  assert.equal(G.vars["Receta.neReceta"], "5")
  assert.equal(c.eventos[0].tipo, "indices")
  // El tope del limitador es de ANTES de salir: no cuenta como escrita
  const H = indumixFalso({ original: 5 })
  const d = await PR.barrerRecetas(depCon(H, { 1: () => { const e = new Error("reposo: planta arrancando"); e.noEnviada = true; return Promise.reject(e) } }))
  assert.equal(d.res.escritas, 0)
  assert.equal(H.urls.length, 0)
  assert.equal(d.res.cortado_por, "planta arrancando")
  assert.equal(d.eventos.length, 0)
})

test("B2 la lectura todavía muestra el valor de antes: «no se aplicó» (no es una persona) → corta y restaura", async () => {
  const F = indumixFalso({ original: 5 })
  const b = await PR.barrerRecetas(depCon(F, { 2: () => Promise.resolve({ ok: true, status: 200 }) }))
  assert.equal(b.res.cortado_por, "no_aplicada")
  assert.equal(b.res.restaurado, true)
  assert.equal(F.vars["Receta.neReceta"], "5")
  assert.equal(F.urls.at(-1).split("+")[1], "5", "escribió el original")
  // Si muestra un valor que no es ni el pedido ni el de antes: persona, no se pisa
  const G = indumixFalso({ original: 5 })
  const c = await PR.barrerRecetas(depCon(G, { 2: () => { G.vars["Receta.neReceta"] = "12"; return Promise.resolve({ ok: true }) } }))
  assert.equal(c.res.cortado_por, "persona")
  assert.equal(c.res.restaurado, null)
  assert.equal(G.vars["Receta.neReceta"], "12")
  // Falla la escritura y mientras tanto una persona lo movió: tampoco se pisa
  const H = indumixFalso({ original: 5 })
  const d = await PR.barrerRecetas(depCon(H, { 3: () => { H.vars["Receta.neReceta"] = "14"; return Promise.reject(new Error("Indumix no respondió a tiempo")) } }))
  assert.equal(d.res.cortado_por, "persona")
  assert.equal(d.res.restaurado, null)
  assert.equal(H.vars["Receta.neReceta"], "14")
})

test("B3 restauración: dos lecturas iguales; si el índice no quedó, escribe UNA vez más; editor distinto → verificado false", async () => {
  // La primera restauración no se aplica: la segunda sí
  const F = indumixFalso({ original: 5 })
  const b = await PR.barrerRecetas(depCon(F, { 4: () => Promise.resolve({ ok: true }) }), { numeros: [6, 7, 8] })
  assert.equal(b.res.restaurado, true)
  assert.equal(b.res.verificado, true)
  assert.equal(b.res.escritas, 5, "3 + la restauración que no se aplicó + la segunda")
  assert.equal(F.vars["Receta.neReceta"], "5")
  // El índice vuelve pero el editor no queda como estaba (S0): restaurado true, verificado false (frena y avisa)
  const G = indumixFalso({ original: 5, ganchos: { alEscribir: (G, v, n, k) => { if (k === 21) G.vars[PE + "Agua1"] = "999" } } })
  const c = await PR.barrerRecetas(depFalsa(G))
  assert.equal(c.res.restaurado, true)
  assert.equal(c.res.verificado, false)
  assert.equal(c.eventos[0].datos.verificado, false)
  // Indumix deja de responder en la restauración: restaurado false (y se intenta dos veces)
  const H = indumixFalso({ original: 5, ganchos: { alEscribir: (H, v, n, k) => { if (k === 4) H.caido = true } } })
  const d = await PR.barrerRecetas(depFalsa(H))
  assert.equal(d.res.restaurado, false)
  assert.equal(d.res.verificado, false)
})

test("M4 índice que quedó movido (pestaña recargada): con reposo lo deja como estaba; si lo movió una persona, no lo toca", async () => {
  const P = { variable: "Receta.neReceta", original: 5, escrito: 9 }
  const F = indumixFalso({ original: 9 })
  const r = await PR.restaurarPendiente(depFalsa(F, { tope: 3 }), P)
  assert.equal(r.restaurado, true)
  assert.equal(r.verificado, true)
  assert.equal(F.vars["Receta.neReceta"], "5")
  assert.equal(F.urls.length, 1)
  assert.equal(PR.eventosDeRecorrido(r, false)[0].datos.cortado_por, "pendiente")
  const G = indumixFalso({ original: 12 })
  const s = await PR.restaurarPendiente(depFalsa(G, { tope: 3 }), P)
  assert.equal(s.cortado_por, "persona")
  assert.equal(G.urls.length, 0)
  const H = indumixFalso({ original: 9 })
  const t = await PR.restaurarPendiente(depFalsa(H, { tope: 3, seguro: () => "planta en proceso" }), P)
  assert.equal(H.urls.length, 0)
  assert.match(t.cortado_por, /planta en proceso/)
  const K = indumixFalso({ original: 9, pantalla: "otra" })
  await PR.restaurarPendiente(depFalsa(K, { tope: 3 }), P)
  assert.equal(K.urls.length, 0, "otra pantalla: no escribe")
  assert.equal((await PR.restaurarPendiente(depFalsa(K), { variable: "Receta.beReceta", original: 1, escrito: 2 })).cortado_por, "original_desconocido")
  for (const original of [0, 25, null]) {
    const M = indumixFalso({ original: 9 })
    const u = await PR.restaurarPendiente(depFalsa(M, { tope: 3 }), { variable: "Receta.neReceta", original, escrito: 9 })
    assert.equal(u.cortado_por, "original_desconocido", `original ${original}: no se restaura`)
    assert.equal(M.urls.length, 0, `original ${original}: no escribe`)
  }
})

test("I3 «Leer las 20 recetas ahora»: se prueba al tocar y una vez más; a los 10 min vence (no queda automático)", () => {
  const p = { desde: T0, intentos: 0 }
  assert.deepEqual(copiaJ(PR.pedidoBarrido(p, T0, null)), { pedido: null, correr: true, vencido: false })
  const r1 = PR.pedidoBarrido(p, T0, "planta en proceso")
  assert.equal(r1.correr, false)
  assert.equal(r1.pedido.intentos, 1)
  const r2 = PR.pedidoBarrido(r1.pedido, T0 + 5 * 60000, "planta en proceso")
  assert.deepEqual(copiaJ(r2), { pedido: null, correr: false, vencido: true }, "un solo reintento")
  assert.equal(PR.pedidoBarrido(r1.pedido, T0 + 5 * 60000, null).correr, true, "el reintento puede correr")
  assert.equal(PR.pedidoBarrido(p, T0 + 10 * 60000 + 1, null).vencido, true, "a los 10 min vence aunque se pueda")
  assert.equal(PR.pedidoBarrido(null, T0, null).correr, false)
  assert.equal(PR.PEDIDO_VENCE_MS, 600000)
})

test("14.1.11 cuarentena: una variable extra que hace fallar el pedido queda aislada en ≤ 4 pruebas con 10 extras", async () => {
  const extras = Array.from({ length: 10 }, (_, i) => `@GV.Extra${i}`)
  for (const mala of extras) {
    let pruebas = 0
    const c = await PR.aislar(extras, (l) => { pruebas++; return Promise.resolve(!l.includes(mala)) })
    assert.deepEqual([...c], [mala])
    assert.ok(pruebas <= 4, `${mala}: ${pruebas} pruebas`)
  }
  // La lista de extras del script es la misma que valida el servidor
  assert.deepEqual([...PR.listaExtras(copiaJ(I.VARIABLES_EXTRA))], I.listaExtras())
  assert.ok(I.listaExtras().includes("@GV.Caudal_Agua_Extra"))
  assert.equal(I.listaExtras().some((v) => I.VARIABLES_ESTADO.includes(v)), false, "el núcleo no se mezcla con las extras")
})

test("14.1.12 humedad: 3 → 5 dos lecturas seguidas → un evento; un parpadeo de una lectura → ninguno", () => {
  const sal = { arido_1: "Receta.Parametros.Humedad1", arido_2: "Receta.Parametros.Humedad2" }
  const ex = (h1, h2 = "4") => ({ "Receta.Parametros.Humedad1": h1, "Receta.Parametros.Humedad2": h2 })
  let r = PR.detectarHumedad(null, ex("3"), sal, T0)
  assert.equal(r.eventos.length, 0, "la primera lectura es la foto")
  r = PR.detectarHumedad(r.memo, ex("5"), sal, T0 + 3000)
  assert.equal(r.eventos.length, 0)
  r = PR.detectarHumedad(r.memo, ex("3"), sal, T0 + 6000)
  assert.equal(r.eventos.length, 0, "parpadeo")
  r = PR.detectarHumedad(r.memo, ex("5"), sal, T0 + 9000)
  r = PR.detectarHumedad(r.memo, ex("5"), sal, T0 + 12000)
  assert.equal(r.eventos.length, 1)
  assert.deepEqual(copiaJ(r.eventos[0].datos), { salida: "arido_1", de: 3, a: 5, arido_1: 5, arido_2: 4 })
  assert.equal(I.validarEvento({ id: "c".repeat(32), tipo: "humedad", at_pc: iso(T0), contador: null, fin_estimado: false, datos: r.eventos[0].datos }).ok, true)
  // carga_nueva con h_arido_*: el servidor lo acepta
  assert.equal(I.validarEvento({ id: "d".repeat(32), tipo: "carga_nueva", at_pc: iso(T0), contador: 41, fin_estimado: false, datos: { receta: 3, m3: 8, h_arido_1: 5, h_arido_2: 4 } }).ok, true)
  // El script pone la humedad en carga_nueva
  assert.match(TEXTO, /if \(e\.tipo === "carga_nueva"\) for \(var s in hum\) e\.datos\["h_" \+ s\] = hum\[s\]/)
})

test("14.1.13 presupuesto: 10 min simulados → nunca dos pedidos a la vez, ≤ 2/s en promedio de 10 s, ≥ 250 ms entre arranques, ≤ 60 variables", async () => {
  let reloj = T0
  const esperar = (ms) => { reloj += ms; return Promise.resolve() }
  const T = PR.crearTurnero({ ahora: () => reloj, esperar }, PR.PRESUPUESTO)
  let enCurso = 0, maxEnCurso = 0
  const pedido = (lat) => () => { enCurso++; maxEnCurso = Math.max(maxEnCurso, enCurso); reloj += lat; enCurso--; return Promise.resolve("ok") }
  const promesas = []
  // 10 min: núcleo cada 1 s (cargando), extras cada 1 s, editor cada 3 s, un barrido de 60 pedidos, totales cada 60 s
  for (let s = 0; s < 600; s++) {
    promesas.push(T.pedir(0, null, 13, pedido(80)))
    promesas.push(T.pedir(1, "extras", 6, pedido(60)))
    if (s % 3 === 0) promesas.push(T.pedir(2, "editor", 26, pedido(90)))
    if (s === 300) for (let k = 0; k < 60; k++) promesas.push(T.pedir(4, null, 22, pedido(100)))
    if (s % 60 === 0) promesas.push(T.pedir(5, null, 5, pedido(70)))
    if (s % 20 === 0) await Promise.all(promesas.splice(0))
  }
  await Promise.all(promesas)
  const arr = T.arranques()
  assert.equal(maxEnCurso, 1, "nunca dos en paralelo")
  for (let i = 1; i < arr.length; i++) assert.ok(arr[i] - arr[i - 1] >= 250, `separación ${arr[i] - arr[i - 1]}`)
  for (let i = 0; i < arr.length; i++) {
    const enVentana = arr.filter((t) => t > arr[i] - 10000 && t <= arr[i]).length
    assert.ok(enVentana <= 20, `ventana con ${enVentana}`)
  }
  await assert.rejects(T.pedir(0, null, 61, pedido(1)), /Demasiadas variables/)
  // La configuración solo puede hacerlo más conservador
  const p = PR.normalizarPresupuesto({ min_entre_ms: 50, max_por_ventana: 100, max_vars: 500, freno_mediana_ms: 5000 })
  assert.deepEqual(copiaJ(p), copiaJ(PR.normalizarPresupuesto(null)))
  assert.equal(PR.normalizarPresupuesto({ min_entre_ms: 500, max_por_ventana: 10 }).max_por_ventana, 10)
  assert.equal(PR.normalizarPresupuesto({ min_entre_ms: 500 }).min_entre_ms, 500)
  assert.deepEqual(copiaJ(PR.PRESUPUESTO), copiaJ(I.PRESUPUESTO))
  // Freno por demora
  assert.equal(PR.frenoDemora([700, 800, 650, 900, 700], 0), true)
  assert.equal(PR.frenoDemora([100, 120, 90, 2000, 110], 0), false)
  assert.equal(PR.frenoDemora([], 2), true)
})

test("14.1.14 descubrir: saca nombres de un HTML/JS de ejemplo; rechaza toda dirección con cgi-bin o «?»", () => {
  const html = `<html><head><title>Inicio</title><script src="hmi.js"></script><script src="/js/pantalla.js"></script></head>
  <body><span data-var="@GV.Cont_Ciclo">0</span><span data-var='Receta.Parametros.Humedad1'></span><div>"@GV.Compuerta_Arido1_Manual"</div>
  <script>leer("balanza.Falla_Celda"); var x = "document.title"; abrir('@GV.Valvula_Agua'); f("imagen.png")</script></body></html>`
  const n = PR.extraerNombres(html)
  assert.ok(n.validas.includes("@GV.Cont_Ciclo"))
  assert.ok(n.validas.includes("Receta.Parametros.Humedad1"))
  assert.ok(n.otras.includes("balanza.Falla_Celda"))
  assert.ok(!n.validas.concat(n.otras).includes("document.title"))
  assert.ok(n.manuales.includes("@GV.Compuerta_Arido1_Manual"))
  assert.ok(n.manuales.includes("@GV.Valvula_Agua"))
  assert.ok(!n.manuales.includes("@GV.Cont_Ciclo"))
  assert.ok(n.archivos.includes("hmi.js") && n.archivos.includes("/js/pantalla.js"))
  const O = "http://192.168.0.10"
  assert.equal(PR.urlDescubrible("/inicio.html", O), "/inicio.html")
  assert.equal(PR.urlDescubrible("hmi.js", O), "/hmi.js")
  assert.equal(PR.urlDescubrible(O + "/js/a.js", O), "/js/a.js")
  assert.equal(PR.urlDescubrible("/inicio.htm", O), "/inicio.htm")
  // Solo .htm/.html/.js (M5)
  for (const u of ["/cgi-bin/ILRReadValues.exe", "/CGI-BIN/x.html", "/inicio.html?x=1", "/a.exe", "http://otro.com/a.js", "/../etc/passwd", "/a.html#x", "/img.png", "/datos.xml", "/a.txt", "/b.json", "/estilo.css", "", null])
    assert.equal(PR.urlDescubrible(u, O), null, String(u))
  // El diagnóstico acepta el modo descubrir con lo manual aparte
  const d = I.validarDiagnostico(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: iso(T0), modo: "descubrir", filas: [], cambios: [], pedidas: n.validas, otras: n.otras, archivos: ["/inicio.html"], manuales: n.manuales }))
  assert.equal(d.ok, true)
  assert.deepEqual(d.cuerpo.manuales, copiaJ(n.manuales))
  assert.equal(I.validarDiagnostico(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: iso(T0), modo: "lista", filas: [], manuales: [] })).ok, false, "manuales solo en descubrir")
})

test("14.1.15 v2 y v3 intactos (prueba de huella)", () => {
  const sha = (f) => createHash("sha256").update(readFileSync(new URL(f, RAIZ))).digest("hex")
  assert.equal(sha("public/puente/indumix.js"), "8a128ddd66d5328b741c89bb7be7adef788074c645c1234780488b11e1284f91")
  assert.equal(sha("public/puente/indumix-v3.js"), "fbf77647cfae2c428cd3d42d61d6d41b6880a91e8c0cad6650e500d52b937e34")
  assert.equal(I.rutaScript(4), "/puente/indumix-v4.js")
  assert.deepEqual([...I.VERSIONES_MARCADOR], [4, 3, 2])
})

// ───────────────────────────── Intervenciones manuales y cortes ─────────────────────────────

test("manual: agua extra sostenida → evento (cualquier momento); balanza fuera de ciclo ≥ 5 → evento; cargando o < 5 → nada; 1 cada 30 s", () => {
  const man = [{ variable: "@GV.Caudal_Agua_Extra", texto: "Agua extra" }]
  const bal = ["Receta.PD_O1"]
  const ex = (agua, b = "0") => ({ "@GV.Caudal_Agua_Extra": agua, "Receta.PD_O1": b })
  let r = PR.detectarManual(null, ex("0"), man, bal, "cargando", 41, T0)
  assert.equal(r.eventos.length, 0)
  r = PR.detectarManual(r.memo, ex("20"), man, bal, "cargando", 41, T0 + 1000)
  assert.equal(r.eventos.length, 0, "una sola lectura no alcanza")
  r = PR.detectarManual(r.memo, ex("20"), man, bal, "cargando", 41, T0 + 2000)
  assert.equal(r.eventos.length, 1)
  assert.deepEqual(copiaJ(r.eventos[0]), { tipo: "manual", contador: 41, at: T0 + 2000, datos: { variable: "@GV.Caudal_Agua_Extra", momento: "cargando", texto: "Agua extra", de: 0, a: 20 } })
  assert.equal(I.validarEvento(aEvento(r.eventos[0], "e")).ok, true)
  // balanza cargando: es el ciclo normal
  r = PR.detectarManual(r.memo, ex("20", "800"), man, bal, "cargando", 41, T0 + 3000)
  r = PR.detectarManual(r.memo, ex("20", "800"), man, bal, "cargando", 41, T0 + 4000)
  assert.equal(r.eventos.length, 0)
  // suspendida: la compuerta abierta a mano mueve la balanza
  r = PR.detectarManual(r.memo, ex("20", "803"), man, bal, "suspendida", 41, T0 + 5000)
  r = PR.detectarManual(r.memo, ex("20", "803"), man, bal, "suspendida", 41, T0 + 6000)
  assert.equal(r.eventos.length, 0, "menos de 5 es ruido")
  r = PR.detectarManual(r.memo, ex("20", "950"), man, bal, "suspendida", 41, T0 + 7000)
  r = PR.detectarManual(r.memo, ex("20", "950"), man, bal, "suspendida", 41, T0 + 8000)
  assert.equal(r.eventos.length, 1)
  assert.equal(r.eventos[0].datos.momento, "suspendida")
  assert.equal(r.eventos[0].datos.a, 950)
  // fuera de un ciclo, otra vez a los 10 s: no (1 cada 30 s)
  r = PR.detectarManual(r.memo, ex("20", "1100"), man, bal, "libre", null, T0 + 17000)
  r = PR.detectarManual(r.memo, ex("20", "1100"), man, bal, "libre", null, T0 + 18000)
  assert.equal(r.eventos.length, 0)
  r = PR.detectarManual(r.memo, ex("20", "1300"), man, bal, "libre", null, T0 + 40000)
  r = PR.detectarManual(r.memo, ex("20", "1300"), man, bal, "libre", null, T0 + 41000)
  assert.equal(r.eventos.length, 1)
  assert.equal(r.eventos[0].contador, null)
})

test("corte: Indumix sin responder ≥ 10 s → indumix_corte con la carga abierta; al volver, indumix_vuelve con la duración", () => {
  let r = PR.detectarCorte(null, false, "Failed to fetch", 41, T0)
  assert.equal(r.eventos.length, 0)
  r = PR.detectarCorte(r.memo, false, "Failed to fetch", 41, T0 + 5000)
  assert.equal(r.eventos.length, 0, "5 s no es un corte")
  r = PR.detectarCorte(r.memo, false, "Failed to fetch", null, T0 + 10000)
  assert.deepEqual(copiaJ(r.eventos), [{ tipo: "indumix_corte", contador: 41, at: T0, datos: { error: "Failed to fetch" } }])
  r = PR.detectarCorte(r.memo, false, "x", null, T0 + 60000)
  assert.equal(r.eventos.length, 0, "un solo aviso por corte")
  r = PR.detectarCorte(r.memo, true, null, null, T0 + 125000)
  assert.deepEqual(copiaJ(r.eventos), [{ tipo: "indumix_vuelve", contador: 41, at: T0 + 125000, datos: { duracion_s: 125 } }])
  for (const e of [{ tipo: "indumix_corte", contador: 41, datos: { error: "x" } }, { tipo: "indumix_vuelve", contador: 41, datos: { duracion_s: 125 } }])
    assert.equal(I.validarEvento({ id: "f".repeat(32), at_pc: iso(T0), fin_estimado: false, ...e }).ok, true)
  // Un corte corto (< 10 s) no avisa nada al volver
  let q = PR.detectarCorte(null, false, "x", null, T0)
  q = PR.detectarCorte(q.memo, true, null, null, T0 + 3000)
  assert.equal(q.eventos.length, 0)
})

test("PARAR y suspensión: en el v4 los botones llevan el contador de la carga abierta", () => {
  const op = { sube_al: "inicio", var_tiempo: null }
  const base = { [V.contador]: "40", [V.proceso]: "Fin", [V.ciclo]: "0", [V.ciclos]: "2", [V.pb_inicio]: "0", "@GV.PB_PARADA": "0", [V.receta]: "3" }
  let r = PR.detectar(null, { ok: true, valores: base }, T0, op)
  r = PR.detectar(r.memo, { ok: true, valores: { ...base, [V.contador]: "41", [V.proceso]: "Marcha", [V.ciclo]: "1" } }, T0 + 1000, op)
  assert.ok(r.eventos.some((e) => e.tipo === "carga_nueva"))
  r = PR.detectar(r.memo, { ok: true, valores: { ...base, [V.contador]: "41", [V.proceso]: "SUSPENCION", [V.ciclo]: "1", "@GV.PB_PARADA": "1" } }, T0 + 2000, op)
  const pb = r.eventos.find((e) => e.tipo === "pb_parada")
  assert.equal(pb.contador, 41)
  assert.equal(r.eventos.find((e) => e.tipo === "suspendida").contador, 41)
})

test("intervencionesDeCarga: suspensión, PARAR, corte, cambio manual y agua extra → «con intervención manual» con el detalle", () => {
  const ev = [
    { tipo: "suspendida", at: iso(T0 + 60000) },
    { tipo: "reanudada", at: iso(T0 + 240000), detalle: { duracion_s: 180 } },
    { tipo: "pb_parada", at: iso(T0 + 300000), detalle: { de: "0", a: "1" } },
    { tipo: "pb_parada", at: iso(T0 + 301000), detalle: { de: "1", a: "0" } },
    { tipo: "manual", at: iso(T0 + 120000), detalle: { variable: "Receta.PD_O1", texto: "Balanza", de: 800, a: 950, momento: "suspendida" } },
    { tipo: "indumix_corte", at: iso(T0 + 400000) },
    { tipo: "indumix_vuelve", at: iso(T0 + 700000), detalle: { duracion_s: 300 } },
  ]
  const r = MA.intervencionesDeCarga(ev, [{ litros: 20, at: iso(T0 + 500000) }])
  assert.equal(r.manual, true)
  assert.deepEqual(r.items.map((i) => i.que), ["suspension", "manual", "suspension", "parar", "corte", "agua_extra", "corte"])
  assert.equal(r.items.find((i) => i.que === "manual").cantidad, 150)
  assert.equal(r.items.find((i) => i.que === "agua_extra").cantidad, 20)
  assert.match(r.texto, /Balanza con la carga suspendida \d\d:\d\d: 800 → 950/)
  assert.match(r.texto, /Indumix volvió \d\d:\d\d tras 5 min/)
  // Sin nada (o solo CARGAR) no es manual: el punto de enganche del sombra
  assert.equal(MA.intervencionesDeCarga([{ tipo: "pb_inicio", at: iso(T0), detalle: { de: "0", a: "1" } }]).manual, false)
  assert.equal(MA.intervencionesDeCarga([], []).manual, false)
})

test("servidor: un evento manual con contador queda unido a su carga (carga_id) y la auditoría marca «Intervención manual»", async () => {
  const sb = baseReal({ cargas: [{ id: "c41", puesto_id: PUESTO, contador_planta: 41, created_at: iso(T0 - 600000), inicio_at: iso(T0 - 600000), estado: "leida", origen: "indumix" }] })
  const ev = { id: "1".repeat(32), tipo: "manual", at_pc: iso(T0 - 300000), contador: 41, fin_estimado: false, datos: { variable: "@GV.Caudal_Agua_Extra", momento: "cargando", de: 0, a: 20 } }
  const corte = { id: "2".repeat(32), tipo: "indumix_corte", at_pc: iso(T0 - 200000), contador: 41, fin_estimado: false, datos: {} }
  const r = await ES.procesarEventosEstado(sb, PU, [ev, corte], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.deepEqual(r, { [ev.id]: "ok", [corte.id]: "ok" })
  const guardados = sb.db.cargas_eventos.filter((e) => ["manual", "indumix_corte"].includes(e.tipo))
  assert.equal(guardados.length, 2)
  assert.ok(guardados.every((e) => e.carga_id === "c41"))
  // Sin contador (fuera de una carga): queda sin carga
  const libre = { id: "3".repeat(32), tipo: "manual", at_pc: iso(T0), contador: null, fin_estimado: false, datos: { variable: "Receta.PD_O1", momento: "libre", de: 0, a: 300 } }
  await ES.procesarEventosEstado(sb, PU, [libre], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.equal(sb.db.cargas_eventos.find((e) => e.pedido === `pte:${libre.id}`).carga_id, null)
  // Bandera en la auditoría (se calcula con intervencionesDeCarga al armar la fila)
  const it = MA.intervencionesDeCarga(guardados.map((e) => ({ tipo: e.tipo, at: e.at, detalle: e.detalle })))
  const fila = filaAud({ intervencion: it.texto })
  assert.ok(A.banderas(fila, T0).includes("manual"))
  assert.equal(A.NOMBRE_BANDERA.manual, "Intervención manual")
})

// ───────────────────────────── 14.2 · Servidor ─────────────────────────────

const cuerpoEstado = (o = {}) => ({
  v: 1, version: 3, instancia: "abcdef123456", pc_at: iso(T0), indumix_ok: true, indumix_error: null,
  valores: { [V.contador]: "40", [V.proceso]: "Fin" }, actividad: "libre", carga_abierta: null, por_subir: 0, eventos: [], config_v: null, ...o,
})

test("14.2.16 validarEstado: v1 del v2/v3 pasa igual; v2 con extras pasa; una variable fuera de variables_extra → 400", () => {
  const v1 = I.validarEstado(JSON.stringify(cuerpoEstado()))
  assert.equal(v1.ok, true)
  assert.equal(v1.cuerpo.extras, undefined)
  assert.equal(I.validarEstado(JSON.stringify(cuerpoEstado({ extras: {} }))).ok, false, "v1 no acepta claves del v2")
  const v2 = I.validarEstado(JSON.stringify(cuerpoEstado({
    v: 2, version: 4, extras: { "Receta.Parametros.Humedad1": "3,5", "@GV.Caudal_Agua_Extra": "0" }, latencia_ms: { mediana: 120, maxima: 400 }, cuarentena: ["@GV.I8_QF"],
    recetas: { ultimo_barrido_pc: iso(T0), resultado: "20 leídas", proximo_pc: null, esperando: null, bloqueado: null, escritas_hora: 21 },
  })))
  assert.equal(v2.ok, true)
  assert.equal(v2.cuerpo.extras["Receta.Parametros.Humedad1"], "3,5")
  const malo = I.validarEstado(JSON.stringify(cuerpoEstado({ v: 2, version: 4, extras: { "@GV.Otra": "1" } })))
  assert.equal(malo.ok, false)
  assert.equal(malo.status, 400)
  assert.match(malo.error, /^Variable fuera de la lista/, "el script reconoce este error y baja la configuración nueva")
  // normalizarVivo: humedad solo visible con el grupo confirmado (o el puente falso)
  const vivo = I.normalizarVivo(v2.cuerpo, 0, T0)
  assert.equal(vivo.humedad.arido_1, 3.5)
  assert.equal(I.humedadDesdeVivo(vivo), null, "grupo sin confirmar: no se muestra")
  const falso = I.normalizarVivo(v2.cuerpo, 0, T0, { prueba: true })
  assert.deepEqual(I.humedadDesdeVivo(falso), { arido_1: 3.5 })
  assert.deepEqual(I.normalizarVivo(v1.cuerpo, 0, T0).humedad, undefined)
  // instancias en 2 min
  const inst = I.instanciasRecientes([{ id: "otra", at: iso(T0 - 60000) }, { id: "vieja", at: iso(T0 - 5 * 60000) }], "abcdef123456", T0)
  assert.deepEqual(inst.map((x) => x.id), ["otra", "abcdef123456"])
})

test("14.2.17 validarRecetas / recetaDesdeCampos: campos → salidas, orden de SecArido, Habilitado; fuera de máximo → esa receta se aparta", () => {
  const campos = { Nombre: "H21 PRUEBA", Arido1: "1050", Arido2: "820,5", Arido3: "0", Arido4: "0", Cemento1: "320", Cemento2: "0", Agua1: "175", Aditivo1: "1600", Aditivo2: "0", SecArido1: "2", SecArido2: "1", SecArido3: "0", SecArido4: "0", Habilitado: "false" }
  const r = I.recetaDesdeCampos(4, campos)
  assert.equal(r.ok, true)
  assert.equal(r.receta.nombre, "H21 PRUEBA")
  assert.equal(r.receta.habilitada, false)
  const s = Object.fromEntries(r.receta.salidas.map((x) => [x.salida, x]))
  assert.equal(s.arido_2.valor, 820.5)
  assert.equal(s.arido_1.orden, 2)
  assert.equal(s.arido_2.orden, 1)
  assert.equal(s.agua.unidad, "L")
  assert.equal(I.recetaDesdeCampos(4, { ...campos, Cemento1: "9000" }).ok, false)
  assert.equal(I.recetaDesdeCampos(4, { ...campos, Raro: "1" }).ok, false)
  assert.equal(I.recetaDesdeCampos(21, campos).ok, false)
  const v = I.validarRecetas(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: iso(T0), origen: "barrido", completo: false, recetas: [{ numero: 4, campos }, { numero: 5, campos: { ...campos, Cemento1: "9000" } }] }))
  assert.equal(v.ok, true, "la forma está bien: la receta mala se aparta después, no tumba el envío")
  assert.equal(I.validarRecetas(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: iso(T0), origen: "barrido", completo: false, recetas: [{ numero: 4, campos }, { numero: 4, campos }] })).ok, false)
  assert.equal(I.validarRecetas(JSON.stringify({ v: 1, instancia: "abcdef123456", pc_at: iso(T0), origen: "otro", completo: false, recetas: [{ numero: 4, campos }] })).ok, false)
  assert.equal(I.validarRecetas("x".repeat(17000)).status, 413)
})

const camposDe = (n, o = {}) => ({ Nombre: `R${n}`, Arido1: String(1000 + n), Arido2: "800", Arido3: "0", Arido4: "0", Cemento1: String(300 + n), Cemento2: "0", Agua1: "170", Aditivo1: "1500", Aditivo2: "0", SecArido1: "1", SecArido2: "2", SecArido3: "0", SecArido4: "0", Habilitado: "1", ...o })
const recetaDe = (n, o) => I.recetaDesdeCampos(n, camposDe(n, o)).receta

test("14.2.18 guardarRecetasLeidas: misma huella → solo la hora; número distinto → versión nueva + receta_cambiada abierta; primera lectura con solo nombre/orden → cerrada_sola", async () => {
  const sb = baseReal({ recetas_planta: [] })
  const r1 = await RS.guardarRecetasLeidas(sb, PU, [recetaDe(1), recetaDe(2)], iso(T0), { origen: "barrido" })
  assert.equal(r1.nuevas, 2)
  assert.equal(sb.db.alertas_carga.filter((a) => a.tipo === "receta_nueva").length, 2)
  // misma huella
  const r2 = await RS.guardarRecetasLeidas(sb, PU, [recetaDe(1)], iso(T0 + 60000), { origen: "editor" })
  assert.equal(r2.nuevas, 0)
  assert.equal(sb.db.recetas_planta.filter((r) => r.numero === 1).length, 1)
  assert.equal(sb.db.recetas_planta.find((r) => r.numero === 1).ultima_lectura_at, iso(T0 + 60000))
  // número distinto
  const r3 = await RS.guardarRecetasLeidas(sb, PU, [recetaDe(1, { Cemento1: "350" })], iso(T0 + 120000), { origen: "barrido" })
  assert.deepEqual(r3.cambiadas, [1])
  const alerta = sb.db.alertas_carga.find((a) => a.tipo === "receta_cambiada")
  assert.equal(alerta.estado, "abierta")
  assert.equal(sb.db.recetas_planta.filter((r) => r.numero === 1).length, 2, "la versión vieja queda")
  // primera lectura del puente de un número que ya existía (cargado antes): solo cambia el nombre → cerrada_sola
  const r4 = await RS.guardarRecetasLeidas(sb, PU, [recetaDe(2, { Nombre: "OTRO NOMBRE", SecArido1: "2", SecArido2: "1" })], iso(T0 + 180000), { origen: "barrido", primeras: new Set([2]) })
  assert.deepEqual(r4.cambiadas, [])
  const a4 = sb.db.alertas_carga.filter((a) => a.receta_numero === 2 && a.tipo === "receta_cambiada")
  assert.equal(a4.length, 1)
  assert.equal(a4[0].estado, "cerrada_sola")
  // … pero si cambia un número, abierta aunque sea la primera
  await RS.guardarRecetasLeidas(sb, PU, [recetaDe(2, { Arido1: "1500" })], iso(T0 + 240000), { origen: "barrido", primeras: new Set([2]) })
  assert.equal(sb.db.alertas_carga.filter((a) => a.receta_numero === 2 && a.tipo === "receta_cambiada" && a.estado === "abierta").length, 1)
  // simulador: igual que antes (sin «origen» en el detalle)
  const sim = baseReal({ recetas_planta: [] })
  await RS.guardarRecetasLeidas(sim, SIM, [recetaDe(1)], iso(T0), { origen: "simulador" })
  assert.equal(sim.db.alertas_carga[0].detalle.origen, undefined)
  assert.equal(sim.db.alertas_carga[0].detalle.simulada, true)
})

test("14.2.18 recetas del puente: puesto real en lectura NO recalcula la cola (la «Próxima carga» sigue pendiente); simulador sí; aparta la mala; campanita sin repetir", async () => {
  const sb = baseReal({ recetas_planta: [], cargas: [{ id: "prox", puesto_id: PUESTO, estado: "pendiente", origen: "indumix", dispatch_id: "d1" }] })
  const llamadas = [], avisos = []
  const op = (o = {}) => ({
    ahora: T0, leida: iso(T0), falso: false, aQuien: ES.AVISO_RECETA_EDITADA, usuario: ES.USUARIO_PUENTE,
    registrar: (e) => ES.registrarEventoSb(sb, e), avisar: async (n, a) => { avisos.push(a) }, despues: async (x) => { llamadas.push(x) }, ...o,
  })
  const cuerpo = (recetas, o = {}) => ({ instancia: "abcdef123456", pc_at: iso(T0), origen: "barrido", completo: false, recetas, ...o })
  const r = await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 1, campos: camposDe(1) }, { numero: 2, campos: camposDe(2, { Cemento1: "9000" }) }]), op())
  assert.equal(r.ok, true)
  assert.equal(r.guardadas, 1)
  assert.deepEqual(r.apartadas.map((a) => a.numero), [2])
  assert.equal(llamadas.length, 1, "recompara una vez (recalcularBloqueos se protege solo en etapa A)")
  assert.equal(sb.db.cargas[0].estado, "pendiente")
  const ev = sb.db.cargas_eventos.find((e) => e.tipo === "recetas_leidas")
  assert.deepEqual(ev.detalle.numeros, [1])
  // Cambio → campanita; si ya se avisó como receta_editada en los últimos 30 min, no se repite
  await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 1, campos: camposDe(1, { Agua1: "180" }) }], { pc_at: iso(T0 + 1000) }), op({ ahora: T0 + 1000, leida: iso(T0 + 1000) }))
  assert.equal(avisos.length, 1)
  assert.match(avisos[0].titulo, /La receta 1 cambió/)
  await ES.registrarEventoSb(sb, { carga_id: null, puesto_id: PUESTO, tipo: "receta_editada", at: iso(T0 + 1500), detalle: { receta: 1 }, usuario: ES.USUARIO_PUENTE })
  await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 1, campos: camposDe(1, { Agua1: "185" }) }], { pc_at: iso(T0 + 2000) }), op({ ahora: T0 + 2000, leida: iso(T0 + 2000) }))
  assert.equal(avisos.length, 1, "ya avisada como receta editada")
  // El mismo envío otra vez: duplicado
  assert.equal((await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 1, campos: camposDe(1) }]), op())).duplicado, true)
  // Un completo cada 10 min
  await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 3, campos: camposDe(3) }], { completo: true, pc_at: iso(T0 + 3000) }), op({ ahora: T0 + 3000 }))
  const otro = await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 3, campos: camposDe(3) }], { completo: true, pc_at: iso(T0 + 4000) }), op({ ahora: T0 + 4000 }))
  assert.equal(otro.ok, false)
  assert.equal(otro.status, 429)
  // La guarda de la etapa A es la de main (adentro de recalcularBloqueos), no una copia acá
  assert.equal("recalculaBloqueos" in RS, false)
  assert.match(readFileSync(new URL("../../lib/carga/servidor.ts", import.meta.url), "utf8"), /if \(!mandaOrdenes\(ctx\.puesto\)\) return 0/)
})

test("I-C puente falso y recetas: contra el puesto real solo avisa (sin versiones, alertas, avisos ni recomparar); no cuenta para el real; contra el simulador guarda", async () => {
  const sb = baseReal({ recetas_planta: [{ id: "rp1", puesto_id: PUESTO, numero: 1, nombre: "H21", habilitada: true, valores: recetaDe(1).salidas, huella: "otra", primera_lectura_at: iso(T0 - 3600000), ultima_lectura_at: iso(T0 - 3600000) }] })
  const llamadas = [], avisos = []
  const op = (o = {}) => ({
    ahora: T0, leida: iso(T0), falso: true, aQuien: ES.AVISO_RECETA_EDITADA, usuario: ES.USUARIO_FALSO,
    registrar: (e) => ES.registrarEventoSb(sb, e), avisar: async (n, a) => { avisos.push(a) }, despues: async () => { llamadas.push(1) }, ...o,
  })
  const cuerpo = (recetas, o = {}) => ({ instancia: "falso-abc", pc_at: iso(T0), origen: "barrido", completo: true, recetas, ...o })
  const r = await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 1, campos: camposDe(1, { Agua1: "180" }) }, { numero: 2, campos: camposDe(2) }]), op())
  assert.equal(r.ok, true)
  assert.equal(r.solo_aviso, true)
  assert.equal(r.guardadas, 0)
  assert.equal(r.habria_guardado, 2)
  assert.deepEqual(r.habria_cambiadas, [1])
  assert.equal(sb.db.recetas_planta.length, 1, "no guardó versiones")
  assert.equal(sb.db.recetas_planta[0].ultima_lectura_at, iso(T0 - 3600000), "ni tocó la hora de lectura")
  assert.equal((sb.db.alertas_carga || []).length, 0, "no abrió alertas")
  assert.equal(avisos.length, 0)
  assert.equal(llamadas.length, 0, "no recomparó")
  const ev = sb.db.cargas_eventos.find((e) => e.tipo === "recetas_leidas")
  assert.equal(ev.detalle.falso, true)
  assert.equal(ev.detalle.solo_aviso, true)
  assert.deepEqual(ev.detalle.ids_nuevas, [])
  // El completo del falso no frena el completo del puente real, ni cuenta como «primera lectura» del real
  const real = await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 1, campos: camposDe(1) }], { instancia: "abcdef123456", pc_at: iso(T0 + 1000) }), op({ falso: false, usuario: ES.USUARIO_PUENTE, ahora: T0 + 1000, leida: iso(T0 + 1000) }))
  assert.equal(real.ok, true)
  assert.equal(real.guardadas, 1)
  assert.equal(sb.db.alertas_carga[0].estado, "cerrada_sola", "primera lectura del real (la del falso no cuenta)")
  // Y el del real no frena el del falso
  const f2 = await RS.procesarRecetasPuente(sb, PU, cuerpo([{ numero: 3, campos: camposDe(3) }], { pc_at: iso(T0 + 2000) }), op({ ahora: T0 + 2000 }))
  assert.equal(f2.ok, false, "dos completos del falso en 10 min")
  // Contra el simulador, el falso guarda como siempre
  const sim = baseReal({ recetas_planta: [] })
  const rs = await RS.procesarRecetasPuente(sim, SIM, cuerpo([{ numero: 1, campos: camposDe(1) }]), op({ registrar: (e) => ES.registrarEventoSb(sim, e) }))
  assert.equal(rs.guardadas, 1)
  assert.equal(sim.db.recetas_planta.length, 1)
  // La ruta: con el falso no corre `despues`
  const ruta = readFileSync(new URL("../../app/api/carga/puente/recetas/route.ts", import.meta.url), "utf8")
  assert.match(ruta, /despues: falso \? undefined :/)
})

test("14.2.19 procesarReporte con el mapa de prueba: R/T/C, humedad del carga_nueva y teórico corregido del agua (268 L)", async () => {
  const sb = baseReal({ puesto_salidas: [
    { puesto_id: PUESTO, salida: "arido_1", material_id: "m-arena", unidad_planta: "kg", vigente_hasta: null },
    { puesto_id: PUESTO, salida: "agua", material_id: "m-agua", unidad_planta: "L", vigente_hasta: null },
  ] })
  await ES.procesarEventoCarga(sb, PU, { id: "9".repeat(32), tipo: "carga_nueva", at_pc: null, contador: 34, fin_estimado: false, datos: { receta: 1, m3: 8, h_arido_1: 3 } }, iso(T0 - 600000), T0)
  const c = sb.db.cargas[0]
  sb.db.cargas_eventos.push({ id: "e-cn", carga_id: c.id, puesto_id: PUESTO, tipo: "carga_nueva", at: iso(T0 - 600000), detalle: { h_arido_1: 3 } })
  const P = "Receta.Reporte_WEB."
  const crudo = { [P + "NCarga"]: "34", [P + "HoraIni"]: "4:40 - 1/1/1970", [P + "HoraFin"]: "4:50 - 1/1/1970", [P + "M3"]: "8", [P + "Receta"]: "1",
    [P + "R1"]: "260", [P + "T1"]: "2082", [P + "C1"]: "2140", [P + "R9"]: "41", [P + "T9"]: "330", [P + "C9"]: "268" }
  // R9 = agua en el orden de SALIDAS (la suposición del mapa hasta P4)
  assert.deepEqual(I.MAPA_REPORTE_PRUEBA.salidas.agua, { receta: "R9", teorico: "T9", real: "C9" })
  await ES.procesarReporte(sb, PU, { v: 1, instancia: "abcdef123456", pc_at: iso(T0), leido_pc_at: iso(T0), crudo, vivo: null, reloj_ref: null }, { huella: "h19", deriva: 0, ahora: T0, corregir: (x) => x, mapa: I.MAPA_REPORTE_PRUEBA, humedadConfirmada: true })
  const m = Object.fromEntries((sb.db.cargas_materiales || []).map((x) => [x.salida, x]))
  assert.equal(m.arido_1.receta_por_m3, 260)
  assert.equal(m.arido_1.teorico, 2082)
  assert.equal(m.arido_1.real, 2140)
  assert.equal(m.arido_1.humedad_pct, 3)
  assert.equal(m.arido_1.teorico_corregido, 2144.46)
  assert.equal(Math.round(m.agua.teorico_corregido), 268, "330 − 2.082 × 3 % = 268 L")
  assert.equal(m.agua.humedad_pct, null)
  // Sin el grupo humedad confirmado: sin humedad ni corrección
  assert.equal(I.teoricoCorregido("agua", [{ salida: "arido_1", teorico: 2082 }, { salida: "agua", teorico: 330 }], {}), 330)
  // Los textos del reporte en el evento
  const ev = sb.db.cargas_eventos.find((e) => e.tipo === "reporte")
  assert.ok("camion" in ev.detalle && "observacion" in ev.detalle)
  // Sin el mapa (el de la planta, sin confirmar): sin materiales
  assert.equal(I.MAPA_REPORTE.confirmado, false)
  assert.deepEqual(I.MAPA_REPORTE.salidas.arido_1, { receta: "R1", teorico: "T1", real: "C1" })
})

const desp = (id, minAntes, extra = {}) => ({
  id, plant_id: PLANTA, remito: id.replace(/\D/g, ""), remito_tipo: "R", created_at: iso(T0 - minAntes * 60000), mixer_id: `m-${id}`, formula_id: "f1",
  scheduled_dispatch_id: null, quantity_m3: 8, is_test_dispatch: false, mixers: { license_plate: `ZZ${id.replace(/\D/g, "")}ZZ` }, ...extra,
})
const cargaUnida = (union, o = {}) => ({ id: "c34", puesto_id: PUESTO, plant_id: PLANTA, contador_planta: 34, created_at: iso(T0 - 20 * 60000), inicio_at: iso(T0 - 20 * 60000), fin_at: iso(T0 - 10 * 60000), estado: "leida", origen: "indumix", dispatch_id: "d887", remito: "887", remito_tipo: "R", union_remito: union, m3: 8, ...o })
const crudoRep = (obs) => { const P = "Receta.Reporte_WEB."; return { [P + "NCarga"]: "34", [P + "HoraIni"]: "4:40 - 1/1/1970", [P + "HoraFin"]: "4:50 - 1/1/1970", [P + "M3"]: "8", [P + "Receta"]: "1", [P + "Observacion"]: obs } }
const repOp = (h) => ({ huella: h, deriva: 0, ahora: T0, corregir: (x) => x, textosConfirmados: true })
const cuerpoRep = (obs) => ({ v: 1, instancia: "abcdef123456", pc_at: iso(T0), leido_pc_at: iso(T0), crudo: crudoRep(obs), vivo: null, reloj_ref: null })

test("14.2.20 corrimiento: unida sola al 887 y el reporte dice 886 → queda en el 886 «por reporte de Indumix»; dos posibles → sin despacho; unida por una persona → no cambia y bandera", async () => {
  const sb = baseReal({ dispatches: [desp("d886", 30), desp("d887", 15)], cargas: [cargaUnida("por remito (Observación)")] })
  const r = await ES.procesarReporte(sb, PU, cuerpoRep("886"), repOp("h20a"))
  const c = sb.db.cargas[0]
  assert.equal(c.dispatch_id, "d886")
  assert.equal(c.union_remito, AS.UNION.reporte)
  assert.equal(r.union, "por reporte de Indumix")
  assert.ok(sb.db.cargas_eventos.some((e) => e.tipo === "union" && e.detalle.por === "reporte" && e.detalle.modo === "desunir"))
  // Dos despachos con ese remito → sin despacho y «¿Qué camión es?»
  const sb2 = baseReal({ dispatches: [desp("d886", 30), desp("d887", 15), desp("x886", 25, { remito: "886" })], cargas: [cargaUnida("por camión y hora")] })
  await ES.procesarReporte(sb2, PU, cuerpoRep("886"), repOp("h20b"))
  assert.equal(sb2.db.cargas[0].dispatch_id, null)
  assert.ok(sb2.db.alertas_carga.some((a) => a.tipo === "carga_desde_indumix" && a.estado === "abierta" && a.detalle.posibles.length === 2))
  // Unida por una persona: no se toca
  const sb3 = baseReal({ dispatches: [desp("d886", 30), desp("d887", 15)], cargas: [cargaUnida("por remito (Observación)")], cargas_eventos: [{ id: "u1", carga_id: "c34", puesto_id: PUESTO, tipo: "union", usuario: "Plantista Prueba", at: iso(T0 - 9 * 60000), detalle: {} }] })
  await ES.procesarReporte(sb3, PU, cuerpoRep("886"), repOp("h20c"))
  assert.equal(sb3.db.cargas[0].dispatch_id, "d887")
  const fila = filaAud({ remito_reporte: "886" }, { remito: "887" })
  assert.ok(A.banderas(fila, T0).includes("reporteOtro"))
  assert.equal(A.NOMBRE_BANDERA.reporteOtro, "Reporte: otro remito")
  // «Próxima carga» (elegido en la planta) tampoco
  const sb4 = baseReal({ dispatches: [desp("d886", 30), desp("d887", 15)], cargas: [cargaUnida(AS.UNION.planta)] })
  await ES.procesarReporte(sb4, PU, cuerpoRep("886"), repOp("h20d"))
  assert.equal(sb4.db.cargas[0].dispatch_id, "d887")
  // Con P5 sin confirmar (lo de la planta hoy): nada
  const sb5 = baseReal({ dispatches: [desp("d886", 30), desp("d887", 15)], cargas: [cargaUnida("por remito (Observación)")] })
  await ES.procesarReporte(sb5, PU, cuerpoRep("886"), { ...repOp("h20e"), textosConfirmados: undefined })
  assert.equal(sb5.db.cargas[0].dispatch_id, "d887")
  assert.equal(I.REPORTE_TEXTOS_CONFIRMADO, false)
})

test("puente falso: el reporte nunca toca una carga real; lo que crea queda marcado; las llaves no se piden al falso (no escribe en Indumix)", async () => {
  const sb = baseReal({ dispatches: [desp("d886", 30), desp("d887", 15)], cargas: [cargaUnida("por remito (Observación)")] })
  const r = await ES.procesarReporte(sb, PU, { ...cuerpoRep("886"), instancia: "falso0011223344" }, { ...repOp("hf1"), mapa: I.MAPA_REPORTE_PRUEBA, falso: true })
  assert.equal(r.descartado, "El puente falso no toca cargas reales.")
  assert.equal(sb.db.cargas[0].dispatch_id, "d887")
  assert.equal(sb.db.cargas_eventos.filter((e) => e.tipo === "reporte").length, 0)
  // Sin carga de ese número: la crea marcada como del falso (se borra con --limpiar)
  const sb2 = baseReal({ dispatches: [] })
  const r2 = await ES.procesarReporte(sb2, PU, { ...cuerpoRep("886"), instancia: "falso0011223344" }, { ...repOp("hf2"), mapa: I.MAPA_REPORTE_PRUEBA, falso: true })
  assert.ok(r2.carga_id)
  assert.equal(sb2.db.cargas[0].created_by, ES.USUARIO_FALSO)
  assert.equal(sb2.db.cargas[0].nota, ES.NOTA_FALSO)
  assert.ok(sb2.db.cargas_eventos.some((e) => e.tipo === "reporte" && e.pedido.startsWith(ES.PREFIJO_FALSO) && e.usuario === ES.USUARIO_FALSO))
  // Las rutas: la llave se salta solo con la instancia «falso…»
  for (const ruta of ["reporte", "recetas"]) {
    const t = readFileSync(new URL(`../../app/api/carga/puente/${ruta}/route.ts`, import.meta.url), "utf8")
    assert.match(t, /const falso = v\.cuerpo\.instancia\.startsWith\("falso"\)/)
    assert.match(t, ruta === "reporte" ? /if \(!falso && !x\.credencial\.lee_reportes\)/ : /if \(!falso && v\.cuerpo\.origen !== "editor" && !x\.credencial\.lee_recetas\)/)
  }
  // --limpiar borra también las recetas y las alertas de humedad del falso, siempre dentro de la transacción
  const f = readFileSync(new URL("../../scripts/puente-falso.mjs", import.meta.url), "utf8")
  assert.match(f, /DELETE FROM public\.recetas_planta WHERE id = ANY\(\$1::uuid\[\]\)/)
  assert.match(f, /tipo = 'recetas_leidas' AND pedido LIKE \$1/)
})

test("I5 puente falso contra el puesto real: «solo avisar» (no une a despachos reales, no usa ni vence la «Próxima carga», no marca cargas reales)", async () => {
  const evC = (tipo, contador, datos = {}, id = "f") => ({ id: id.repeat(32).slice(0, 32), tipo, at_pc: iso(T0), contador, fin_estimado: false, datos })
  // Con el remito de un despacho REAL en Observación: no se une; queda «habría unido» (una vez) y la alerta del falso sin posibles
  const sb = baseReal({ dispatches: [desp("d886", 30)] })
  const r = await ES.procesarEventoCarga(sb, PU, evC("carga_terminada", 90, { observacion: "886", m3: 8 }), iso(T0), T0, { falso: true })
  const c = sb.db.cargas.find((x) => x.id === r.carga_id)
  assert.equal(c.dispatch_id ?? null, null)
  assert.equal(c.created_by, ES.USUARIO_FALSO)
  assert.match(r.habria, /habría unido al remito R 886/)
  const u = sb.db.cargas_eventos.filter((e) => e.tipo === "union")
  assert.equal(u.length, 1)
  assert.equal(u[0].detalle.modo, "solo_aviso")
  assert.equal(u[0].detalle.habria, "d886")
  const al = sb.db.alertas_carga.filter((a) => a.carga_id === c.id)
  assert.equal(al.length, 1)
  assert.match(al[0].titulo, /^Puente falso/)
  assert.deepEqual(al[0].detalle.posibles, [])
  assert.equal(al[0].detalle.falso, true)
  // El reintento automático no repite el aviso
  await ES.reintentarAuto(sb, PU, T0 + 60000)
  assert.equal(sb.db.cargas_eventos.filter((e) => e.tipo === "union").length, 1)
  assert.equal(sb.db.cargas.find((x) => x.id === c.id).dispatch_id ?? null, null)
  // Con un despacho DE PRUEBA sí se une (para probar uniones)
  const sb2 = baseReal({ dispatches: [desp("d555", 20, { is_test_dispatch: true }), desp("d886", 30)] })
  const r2 = await ES.procesarEventoCarga(sb2, PU, evC("carga_terminada", 91, { observacion: "555", m3: 8 }), iso(T0), T0, { falso: true })
  assert.equal(sb2.db.cargas.find((x) => x.id === r2.carga_id).dispatch_id, "d555")
  assert.equal(sb2.db.cargas_eventos.find((e) => e.tipo === "union").detalle.prueba, true)

  // La «Próxima carga» real no la consume el falso (solo anota cuál habría usado)
  const prox = { id: "px1", puesto_id: PUESTO, plant_id: PLANTA, estado: "pendiente", origen: "indumix", dispatch_id: "d886", remito: "886", created_at: iso(T0 - 5 * 60000), created_by: "Plantista" }
  const sb3 = baseReal({ dispatches: [desp("d886", 30)], cargas: [prox] })
  const r3 = await ES.procesarEventoCarga(sb3, PU, evC("carga_nueva", 92, { m3: 0.7 }), iso(T0), T0, { falso: true })
  assert.notEqual(r3.carga_id, "px1")
  assert.equal(sb3.db.cargas.find((x) => x.id === "px1").estado, "pendiente")
  assert.match(r3.habria, /Próxima carga.*886/)
  // …ni la vence (procesarEventosEstado con la instancia «falso…»)
  const vieja = { ...prox, id: "px2", created_at: iso(T0 - 3 * 3600_000) }
  const sb4 = baseReal({ cargas: [vieja] })
  await ES.procesarEventosEstado(sb4, PU, [evC("pb_parada", null, { de: "0", a: "1" }, "a")], { deriva: 0, ahora: T0, instancia: "falso0011223344" })
  assert.equal(sb4.db.cargas[0].estado, "pendiente")
  // Un evento del falso con el contador de una carga REAL no la marca «con intervención manual»
  const sb5 = baseReal({ cargas: [{ id: "c41", puesto_id: PUESTO, contador_planta: 41, created_at: iso(T0 - 600000), inicio_at: iso(T0 - 600000), estado: "leida", origen: "indumix" }] })
  await ES.procesarEventosEstado(sb5, PU, [evC("suspendida", 41, {}, "b")], { deriva: 0, ahora: T0, instancia: "falso0011223344" })
  assert.equal(sb5.db.cargas_eventos.find((e) => e.tipo === "suspendida").carga_id, null)
  // …ni completa una carga real del mismo contador
  const r6 = await ES.procesarEventoCarga(sb5, PU, evC("datos_carga", 41, { camion: "AA 901 AA" }), iso(T0), T0, { falso: true })
  assert.equal(r6.accion, "no_toca_real")
  assert.equal(sb5.db.cargas[0].patente_planta, undefined)

  // Ruta de recetas: con el falso no recompara (ni abre ni cierra alertas de las recetas reales); con el puesto en
  // lectura no recalcula la cola (M9). --limpiar vuelve a comparar después de borrar las versiones del falso
  const ruta = readFileSync(new URL("../../app/api/carga/puente/recetas/route.ts", import.meta.url), "utf8")
  assert.match(ruta, /despues: falso \? undefined : async/)
  assert.match(ruta, /if \(mandaOrdenes\(p\)\) await recalcularBloqueos\(ctx\)/)
  const f = readFileSync(new URL("../../scripts/puente-falso.mjs", import.meta.url), "utf8")
  assert.match(f, /if \(puestosRecetas\.length\) await recomparar\(puestosRecetas\)/)
  assert.match(f, /sincronizarAlertasReceta\(await contextoServidor\(p\)/)
})

test("14.2.21 aguaDeCarga: A/C de planta y con humedad medida; sin humedad medida → solo el de planta", () => {
  const mat = [
    { salida: "arido_1", grupo: "arido", real: 1030, humedad_pct: 3 },
    { salida: "arido_2", grupo: "arido", real: 1000, humedad_pct: 0 },
    { salida: "cemento_1", grupo: "cemento", real: 400, humedad_pct: null },
    { salida: "agua", grupo: "agua", real: 150, humedad_pct: null },
  ]
  const a = A.aguaDeCarga(mat, [{ litros: 20 }])
  assert.equal(a.dosificada, 170)
  assert.equal(a.aridos, 30, "1030 × 3/103 = 30 L")
  assert.equal(a.ac_planta, 0.5, "(170 + 30) / 400")
  assert.equal(a.ac_medida, null)
  const b = A.aguaDeCarga(mat, [{ litros: 20 }], { arido_1: 3, arido_2: 2 })
  // 1030×3/103 + 1000×2/102 = 30 + 19,6 → (170 + 49,6)/400 = 0,55
  assert.equal(b.ac_medida, 0.55)
  assert.equal(A.aguaDeCarga(mat.filter((m) => m.grupo !== "agua"), []), null)
})

test("M7 agua extra sin doble conteo: con CAguaExt del reporte no se suma la del sistema (salvo después de terminar); por carga", () => {
  const mat = [{ salida: "cemento_1", grupo: "cemento", real: 400, humedad_pct: null }, { salida: "agua", grupo: "agua", real: 150, humedad_pct: null }]
  const sis = { carga_id: "k1", litros: 20, origen: "sistema", despues_de_terminar: false }
  const rep = { carga_id: "k1", litros: 22, origen: "indumix_reporte", despues_de_terminar: false }
  const tarde = { carga_id: "k1", litros: 10, origen: "sistema", despues_de_terminar: true }
  const otra = { carga_id: "k2", litros: 15, origen: "sistema", despues_de_terminar: false }
  assert.equal(A.litrosAguaExtra([sis, rep]), 22, "vale la del reporte")
  assert.equal(A.litrosAguaExtra([sis, rep, tarde]), 32, "la de después de terminar se suma")
  assert.equal(A.litrosAguaExtra([sis, rep, otra]), 37, "la de otra carga sin reporte cuenta")
  assert.equal(A.litrosAguaExtra([sis]), 20, "sin reporte, la del sistema")
  assert.equal(A.litrosAguaExtra([{ litros: 20 }, { litros: 5 }]), 25, "sin origen (viejas): se suman como antes")
  assert.equal(A.aguaDeCarga(mat, [sis, rep]).dosificada, 172)
  const fila = { despacho: null, cargas: [], extras: [sis, rep], salida_gps: null, union: null }
  assert.equal(A.resumenAguaExtra([fila]).total, 22)
  // I-B: el armado de la Auditoría pasa origen y carga_id (si no, no se puede descartar la del sistema)
  const crudas = [
    { id: "x1", carga_id: "k1", litros: "20", at: iso(T0), despues_de_terminar: false, usuario: "Plantista", origen: "sistema" },
    { id: "x2", carga_id: "k1", litros: "22", at: iso(T0 + 1000), despues_de_terminar: false, usuario: null, origen: "indumix_reporte" },
    { id: "x3", carga_id: "k9", litros: "50", at: iso(T0), despues_de_terminar: false, usuario: null, origen: "sistema" },
  ]
  const ex = A.extrasDeCargas(crudas, ["k1"])
  assert.equal(ex.length, 2)
  assert.deepEqual(ex.map((x) => [x.origen, x.carga_id, x.litros]), [["sistema", "k1", 20], ["indumix_reporte", "k1", 22]])
  assert.equal(A.litrosAguaExtra(ex), 22)
  assert.equal(A.resumenAguaExtra([{ ...fila, extras: ex }]).total, 22)
  const aud = readFileSync(new URL("../../components/carga/auditoria-carga.tsx", import.meta.url), "utf8")
  assert.match(aud, /extrasDeCargas\(/)
  assert.match(aud, /"Agua extra \(L\)": litrosAguaExtra\(f\.extras\)/)
  assert.match(aud, /const ex = litrosAguaExtra\(f\.extras\)/)
  // La bandera «Intervención manual» no repite el agua extra (Auditoría y reporte de /carga)
  for (const f of ["components/carga/auditoria-carga.tsx", "components/carga/pantalla-carga.tsx"]) {
    const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8")
    assert.doesNotMatch(src, /intervencionesDeCarga\([^\n]*despues_de_terminar/, f)
  }
})

test("14.2.22 credencial: prender lee_recetas no apaga lee_reportes y viceversa; la configuración refleja las dos", () => {
  const g = CR.leerGuardado(JSON.stringify({ hash: "a".repeat(64), creado_at: iso(T0), creado_por: "Bautista", ultimos4: "abcd", lee_reportes: true }))
  assert.equal(g.lee_recetas, false, "arranca apagada")
  const a = CR.cambiarLlave(g, "lee_recetas", true)
  assert.equal(a.lee_reportes, true)
  assert.equal(a.lee_recetas, true)
  const b = CR.cambiarLlave(a, "lee_reportes", false)
  assert.equal(b.lee_recetas, true)
  assert.equal(b.lee_reportes, false)
  assert.throws(() => CR.cambiarLlave(g, "otra", true))
  const conf = I.configPuente({ puesto: { id: "p", nombre: "x", etapa: "lectura" }, lee_reportes: b.lee_reportes, lee_recetas: b.lee_recetas })
  assert.equal(conf.lee_recetas, true)
  assert.equal(conf.lee_reportes, false)
  assert.notEqual(conf.config_v, I.configPuente({ puesto: { id: "p", nombre: "x", etapa: "lectura" }, lee_reportes: false, lee_recetas: false }).config_v, "cambiar una llave cambia config_v")
  assert.equal(conf.barrido_cada_min, 0, "decisión 2: solo a mano la primera semana")
  assert.equal(conf.version_script, 4)
  for (const v of I.listaExtras()) assert.match(v, I.RE_VARIABLE)
})

test("14.2.23 recetaFresca: leída hace 30 min → fresca; 90 min → no; editada después → no", () => {
  const v = [{ numero: 3, primera_lectura_at: iso(T0 - 5 * 3600000), ultima_lectura_at: iso(T0 - 30 * 60000) }]
  assert.equal(RC.recetaFresca(v, [], 3, iso(T0)).fresca, true)
  assert.equal(RC.recetaFresca([{ ...v[0], ultima_lectura_at: iso(T0 - 90 * 60000) }], [], 3, iso(T0)).fresca, false)
  assert.equal(RC.recetaFresca(v, [{ numero: 3, at: iso(T0 - 10 * 60000) }], 3, iso(T0)).fresca, false)
  assert.equal(RC.recetaFresca(v, [{ numero: 4, at: iso(T0 - 10 * 60000) }], 3, iso(T0)).fresca, true, "otra receta editada no importa")
  assert.equal(RC.recetaFresca(v, [], 5, iso(T0)).fresca, false, "nunca leída")
  // Se volvió a leer igual después: fresca
  assert.equal(RC.recetaFresca([{ ...v[0], ultima_lectura_at: iso(T0 + 3600000) }], [], 3, iso(T0)).fresca, true)
})

test("humedad: Indumix contra la medida del día → una alerta y una campanita por día y material (no frena)", async () => {
  const dia = I.diaAR(T0)
  const sb = baseReal({
    puesto_salidas: [{ puesto_id: PUESTO, salida: "arido_1", material_id: "m-arena", vigente_hasta: null }, { puesto_id: PUESTO, salida: "arido_2", material_id: "m-piedra", vigente_hasta: null }],
    daily_stockpile_humidity: [
      { plant_id: PLANTA, material_id: "m-arena", reading_date: dia, humidity_percent: 6.1, created_at: iso(T0 - 3 * 3600000) },
      { plant_id: "otra-planta", material_id: "m-piedra", reading_date: dia, humidity_percent: 9, created_at: iso(T0) },
    ],
    materials: [{ id: "m-arena", name: "Arena Fina" }, { id: "m-piedra", name: "Piedra 6/20" }],
    users: [],
  })
  const n = await ES.revisarHumedad(sb, PU, { arido_1: 3, arido_2: 1 }, T0)
  assert.equal(n, 1, "la piedra no tiene medición de ESTA planta")
  const al = sb.db.alertas_carga.filter((a) => a.tipo === "humedad")
  assert.equal(al.length, 1)
  assert.match(al[0].titulo, /Arena Fina: Indumix 3 % · medida hoy 6,1 %/)
  assert.equal(await ES.revisarHumedad(sb, PU, { arido_1: 3 }, T0 + 600000), 0, "una vez por día y material")
  assert.equal(await ES.revisarHumedad(sb, PU, { arido_1: 5.5 }, T0), 0)
  // M10: la campanita va a los de Carga · editar (permisos), no a nombres escritos en el código
  assert.equal(ES.AVISO_HUMEDAD, undefined)
  assert.equal(ES.AVISO_INDICE_NO_RESTAURADO, undefined)
})

test("M10/B3 avisos del puente: a las personas activas con Carga · editar; «indices» con verificado false también avisa", async () => {
  const usuarios = [
    { id: "u1", name: "Persona Edita", active: true, tipo: "operario", permisos: { carga: { ver: true, editar: true } } },
    { id: "u2", name: "Persona Mira", active: true, tipo: "operario", permisos: { carga: { ver: true } } },
    { id: "u3", name: "Persona Gerente", active: true, tipo: "gerencial", permisos: {} },
    { id: "u4", name: "Persona Inactiva", active: false, tipo: "gerencial", permisos: {} },
  ]
  const sb = baseReal({ app_users: usuarios, avisos_usuario: [] })
  assert.deepEqual([...(await ES.destinatariosPuente(sb))].sort(), ["Persona Edita", "Persona Gerente"])
  const ev = (datos, id) => ({ id: id.repeat(32).slice(0, 32), tipo: "indices", at_pc: iso(T0), contador: null, fin_estimado: false, datos: { variable: "Receta.neReceta", original: 5, escritas: 21, cortado_por: null, ...datos } })
  await ES.despuesDeEventoV4(sb, PU, ev({ restaurado: true, verificado: true }, "a"), "p1", iso(T0), { ahora: T0, falso: false })
  assert.equal(sb.db.avisos_usuario.length, 0, "todo bien: sin aviso")
  await ES.despuesDeEventoV4(sb, PU, ev({ restaurado: true, verificado: false }, "b"), "p2", iso(T0), { ahora: T0, falso: false })
  assert.deepEqual(sb.db.avisos_usuario.map((a) => a.usuario_id).sort(), ["u1", "u3"])
  assert.match(sb.db.avisos_usuario[0].texto, /no pudo verificar/)
  await ES.despuesDeEventoV4(sb, PU, ev({ restaurado: false, verificado: false }, "c"), "p3", iso(T0), { ahora: T0, falso: false })
  assert.equal(sb.db.avisos_usuario.length, 4)
  assert.match(sb.db.avisos_usuario[3].texto, /no pudo volver al 5/)
  await ES.despuesDeEventoV4(sb, PU, ev({ restaurado: false, verificado: false }, "d"), "p4", iso(T0), { ahora: T0, falso: true })
  assert.equal(sb.db.avisos_usuario.length, 4, "el falso no avisa")
  // I-A: null (lo movió una persona o no se pudo confirmar) también avisa, con otro texto
  await ES.despuesDeEventoV4(sb, PU, ev({ restaurado: null, verificado: null, cortado_por: "persona" }, "e"), "p5", iso(T0), { ahora: T0, falso: false })
  assert.equal(sb.db.avisos_usuario.length, 6)
  assert.match(sb.db.avisos_usuario[5].texto, /alguien lo cambió en Indumix/)
  assert.equal(sb.db.avisos_usuario[5].titulo, "Revisá la pantalla de Indumix")
  await ES.despuesDeEventoV4(sb, PU, ev({ restaurado: null, verificado: null, cortado_por: "original_desconocido" }, "f"), "p6", iso(T0), { ahora: T0, falso: false })
  assert.match(sb.db.avisos_usuario[7].texto, /no pudo confirmar cómo quedó/)
  // M-3: nadie con Carga · editar → los gerenciales activos; con error en la lectura con permisos, también
  const sb2 = baseReal({ app_users: [usuarios[1], usuarios[2], usuarios[3]], avisos_usuario: [] })
  assert.deepEqual(await ES.destinatariosPuente(sb2), ["Persona Gerente"])
  const soloSinPermisos = { from: () => ({ select: (c) => ({ eq: async () => (/permisos/.test(c) ? { data: null, error: { message: "column permisos does not exist" } } : { data: usuarios.filter((u) => u.active).map(({ name, tipo }) => ({ name, tipo })), error: null }) }) }) }
  assert.deepEqual(await ES.destinatariosPuente(soloSinPermisos), ["Persona Gerente"])
  // Sin tabla de usuarios (o con error en todo): nadie, sin tirar
  assert.deepEqual(await ES.destinatariosPuente({ from: () => { throw new Error("x") } }), [])
})

// ── Ayudas ──

function filaAud(carga = {}, despacho = {}) {
  return {
    despacho: { id: "d887", remito: "887", remito_tipo: "R", patente: null, despachado_at: iso(T0 - 900000), salio_at: null, cliente: "Cliente prueba", obra: "Obra", formula: "H21", m3: 8, ...despacho },
    cargas: [{ id: "c34", origen: "indumix", simulada: false, estado: "terminada", contador: 34, inicio_at: iso(T0 - 1200000), fin_at: iso(T0 - 600000), m3: 8, m3_cargados: 8, ciclos: 2, receta_numero: 1, receta_ok: true, agua_distinta: false, autorizada: false, parada: null, completa_carga_id: null, materiales: [], plantista: null, patente_planta: null, observacion_planta: null, revisada: false, ...carga }],
    extras: [], salida_gps: null, union: "por remito (Observación)",
  }
}

// ── Base en memoria (lo justo del cliente de Supabase que usan los módulos del servidor) ──
function baseFalsa(tablas = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  let n = 0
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
    or() { return this }
    ilike() { return this }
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
    filas() {
      if (this.t === "recetas_planta_actual") {
        const por = new Map()
        for (const r of db.recetas_planta || []) {
          const k = `${r.puesto_id}|${r.numero}`
          const a = por.get(k)
          if (!a || r.ultima_lectura_at > a.ultima_lectura_at || (r.ultima_lectura_at === a.ultima_lectura_at && r.primera_lectura_at > a.primera_lectura_at)) por.set(k, r)
        }
        return [...por.values()]
      }
      return (db[this.t] ||= [])
    }
    correr() {
      const filas = this.filas()
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        const nuevas = []
        for (const v of [].concat(this.vals)) {
          const fila = { id: `${this.t}-${++n}`, created_at: new Date(T0 + n).toISOString(), ...v }
          if (this.t === "cargas") { fila.completa_carga_id ??= null; fila.dispatch_id ??= null; fila.resolucion ??= null; fila.simulada ??= false }
          if (this.t === "alertas_carga") fila.estado ??= "abierta"
          if (this.t === "cargas_eventos") fila.carga_id ??= null
          const e = this.choque(fila, null)
          if (e) return { data: null, error: e }
          filas.push(fila)
          nuevas.push({ ...fila })
        }
        return { data: this.uno ? nuevas[0] : nuevas, error: null }
      }
      if (this.op === "upsert") {
        for (const v of [].concat(this.vals)) {
          const ya = filas.find((r) => r.carga_id === v.carga_id && r.ciclo === v.ciclo && r.salida === v.salida)
          if (ya) Object.assign(ya, v)
          else filas.push({ ...v })
        }
        return { data: null, error: null }
      }
      if (this.op === "update") {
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
  return { db, ahora: T0, from: (t) => new Q(t), rpc: async () => ({ data: null, error: null }) }
}
function baseReal(extra = {}) {
  return baseFalsa({ puestos_carga: [{ ...PU, activo: true }, { ...SIM, activo: true }], dispatches: [], cargas: [], cargas_eventos: [], alertas_carga: [], ...extra })
}

test("I6 sombra: suspensión y agua extra son solo etiqueta (siguen en el %); corte, PARAR o balanza fuera de ciclo sacan SOLO el m³; acierto con y sin", () => {
  const fila = (id, campos, extra = {}) => ({ carga_id: id, contador: 34, inicio_at: iso(T0), dia: I.diaAR(T0), grupo: "medida", motivo: null, orden: "elegida", s: null, i: {}, v: null, verificada: true, evidencias: [],
    campos, b: null, bFifo: null, seleccion: { elegida: true, fifo: true }, delSistema: Object.values(campos).some((x) => x.r === "sistema" || x.r === "a_explicar"), aExplicar: Object.values(campos).some((x) => x.r === "a_explicar"), planta: false, textos: {}, foto: null, ...extra })
  const ok = { r: "ok", s: "1", i: "1", v: "1" }, mal = { r: "sistema", s: "8", i: "7", v: "8" }
  const ev = (tipo, detalle = {}, min = 0) => ({ tipo, at: iso(T0 + min * 60000), detalle })
  // Suspensión + agua extra: etiqueta; el m³ que no coincide SIGUE contando
  const susp = MA.intervencionesDeCarga([ev("suspendida"), ev("reanudada", { duracion_s: 120 }, 2)], [{ litros: 12, at: iso(T0 + 3 * 60000) }])
  const e1 = MA.efectoEnSombra(susp.items)
  assert.equal(e1.sacaM3, null)
  const a = SO.conIntervencion(fila("c1", { receta: ok, m3: mal, remito: ok }), e1)
  assert.equal(a.grupo, "medida")
  assert.match(a.manual, /Suspendida .* Agua extra 12 L/)
  assert.equal(a.campos.m3.fuera, undefined)
  assert.equal(a.delSistema, true, "la diferencia del m³ cuenta")
  // PARAR, corte o balanza fuera de ciclo: el m³ sale del % (se sigue viendo), lo demás cuenta
  for (const evs of [[ev("pb_parada", { a: "1" })], [ev("indumix_corte")], [ev("manual", { variable: "@GV.Balanza_Aridos", texto: "Balanza", momento: "suspendida", de: 0, a: 800 })]]) {
    const e = MA.efectoEnSombra(MA.intervencionesDeCarga(evs).items)
    assert.ok(e.sacaM3, JSON.stringify(evs))
    const b = SO.conIntervencion(fila("c2", { receta: ok, m3: mal, remito: ok }), e)
    assert.ok(b.campos.m3.fuera)
    assert.equal(b.campos.m3.r, "sistema", "el resultado se sigue viendo")
    assert.equal(b.delSistema, false, "el m³ fuera no es del sistema")
    const c = SO.conIntervencion(fila("c3", { receta: mal, m3: mal, remito: ok }), e)
    assert.equal(c.delSistema, true, "la receta sí cuenta")
  }
  // Un cambio manual que no es balanza (p. ej. agua extra a mano por la variable): solo etiqueta
  assert.equal(MA.efectoEnSombra(MA.intervencionesDeCarga([ev("manual", { variable: "@GV.Caudal_Agua_Extra", texto: "Agua extra", momento: "cargando", de: 0, a: 12 })]).items).sacaM3, null)
  assert.equal(SO.conIntervencion(fila("c4", { m3: ok }), null).manual, undefined, "sin intervención no cambia")
  // Resumen: acierto con todas (el m³ de la de PARAR fuera) y sin las de intervención
  const parar = MA.efectoEnSombra(MA.intervencionesDeCarga([ev("pb_parada", { a: "1" })]).items)
  const filas = [
    SO.conIntervencion(fila("d1", { m3: mal }), parar),
    SO.conIntervencion(fila("d2", { m3: mal }), e1),
    fila("d3", { m3: ok }), fila("d4", { m3: ok }),
  ]
  const r = SO.resumenDia(I.diaAR(T0), filas)
  assert.equal(r.medidas, 4, "todas siguen medidas")
  assert.equal(r.manual, 2)
  assert.equal(r.sinM3, 1)
  assert.deepEqual(copiaJ(r.acierto.m3), { ok: 2, n: 3, duda: 0 }, "la de PARAR no cuenta en el m³; la de suspensión sí")
  assert.deepEqual(copiaJ(r.aciertoSinManual.m3), { ok: 2, n: 2, duda: 0 })
  assert.equal(r.delSistema, 1, "solo la de suspensión con el m³ distinto")
  // El servidor del sombra lo aplica con los eventos y el agua extra de cada carga
  const srv = readFileSync(new URL("../../lib/carga/sombra-servidor.ts", import.meta.url), "utf8")
  assert.match(srv, /filas\.push\(conIntervencion\(veredictoSombra\(/)
  assert.match(srv, /efectoEnSombra\(x\.items\)/)
  assert.match(srv, /\.\.\.TIPOS_INTERVENCION\]/)
})

test("sombra: receta_huella usa recetaFresca (leída hace más de 60 min o editada después → no evaluable)", () => {
  const ctx = (ultima, editadas = []) => ({ inicio: T0, mapa: new Map(), editadas, formulas: new Map(), salidas: [], materiales: [],
    recetas: [{ numero: 1, salidas: [{ salida: "agua", valor: 180 }], primera_lectura_at: iso(T0 - 5 * 3600_000), ultima_lectura_at: iso(ultima) }] })
  const o = { tipo: "despacho", remito: "1", formula_id: null, patente: "AB123CD", capacidad: 8, m3: 1, limiteM3: null, cliente: "x" }
  const esc = { receta: 1, m3: 1, cliente: "x", camion: "AB123CD", observacion: "1" }
  assert.match(SO.controlesOrden(o, esc, ctx(T0 - 2 * 3600_000)).receta_huella, /^n:.*más de 60 min/)
  assert.match(SO.controlesOrden(o, esc, ctx(T0 - 30 * 60_000, [{ receta: 1, at: iso(T0 - 10 * 60_000) }])).receta_huella, /^n:/)
  // Fresca: sigue al control normal (acá, sin la fórmula)
  assert.equal(SO.controlesOrden(o, esc, ctx(T0 - 30 * 60_000)).receta_huella, "n:No se encontró la fórmula")
  // Sin horas de lectura no se sabe si está fresca: no evaluable (I7)
  const viejo = ctx(T0); delete viejo.recetas[0].primera_lectura_at; delete viejo.recetas[0].ultima_lectura_at
  assert.equal(SO.controlesOrden(o, esc, viejo).receta_huella, "n:No se sabe cuándo se leyó la receta")
})

// ───────────────────────────── El script entero en una «PC de la planta» falsa (B1) ─────────────────────────────
// Corre la parte del navegador del v4 (la de verdad, no las funciones sueltas) con una ventana falsa, un reloj falso
// (setTimeout/setInterval/Date/performance) y un fetch falso que hace de Indumix y del sistema. Sin red.

const ORIGEN_PC = "http://192.168.0.10"
const BASE_PC = "https://sistema.prueba"

function pcFalsa(o = {}) {
  let ahora = T0
  const timers = new Map()
  let nT = 0
  const setT = (fn, ms, ...args) => { const id = ++nT; timers.set(id, { at: ahora + Math.max(0, Number(ms) || 0), fn: () => fn(...args), cada: null }); return id }
  const setI = (fn, ms) => { const id = ++nT; timers.set(id, { at: ahora + ms, fn, cada: ms }); return id }
  const clear = (id) => { timers.delete(id) }
  class FDate extends Date { constructor(...a) { if (a.length) super(...a); else super(ahora) } static now() { return ahora } }
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)) }
  const correr = async (ms) => {
    const fin = ahora + ms
    for (;;) {
      await flush()
      let sig = null
      for (const [id, t] of timers) if (t.at <= fin && (!sig || t.at < sig[1].at || (t.at === sig[1].at && id < sig[0]))) sig = [id, t]
      if (!sig) { ahora = fin; await flush(); return }
      const [id, t] = sig
      ahora = Math.max(ahora, t.at)
      if (t.cada) t.at = ahora + t.cada
      else timers.delete(id)
      t.fn()
    }
  }

  // Indumix (variables en memoria; neReceta carga el editor con esa receta)
  const F = indumixFalso({ original: o.original ?? 5 })
  const red = { lecturas: [], escrituras: [], sistema: [], enCurso: 0, maxEnCurso: 0, nEsc: 0, nArranque: 0 }
  const respuesta = (status, cuerpo) => ({
    ok: status >= 200 && status < 300, status, headers: { get: () => null },
    text: () => Promise.resolve(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo)),
    json: () => Promise.resolve(typeof cuerpo === "string" ? JSON.parse(cuerpo) : cuerpo),
  })
  const demora = (ms, fn, signal) => new Promise((ok, mal) => {
    const id = setT(() => { try { ok(fn()) } catch (e) { mal(e) } }, ms)
    if (signal) signal.addEventListener("abort", () => { clear(id); const e = new Error("abortado"); e.name = "AbortError"; mal(e) })
  })
  // `vacio(n, red)`: esa variable viene como <v></v>; `ausente(n, red)`: no viene (I-A)
  const xml = (nombres) => "<body><item_list>" + nombres.filter((n) => !o.ausente?.(n, red))
    .map((n) => `<i><n>${n}</n><v>${o.vacio?.(n, red) ? "" : F.vars[n] ?? "0"}</v></i>`).join("") + "</item_list></body>"
  const fetchFalso = (url, op = {}) => {
    url = String(url)
    if (url.startsWith(ORIGEN_PC + "/cgi-bin/")) {
      red.enCurso++
      red.maxEnCurso = Math.max(red.maxEnCurso, red.enCurso)
      const fin = (p) => p.then((r) => { red.enCurso--; return r }, (e) => { red.enCurso--; throw e })
      if (url.includes("ILRReadValues")) {
        const nombres = [...String(op.body).matchAll(/<n>([\s\S]*?)<\/n>/g)].map((m) => m[1].replace(/&amp;/g, "&"))
        red.lecturas.push({ at: ahora, nombres })
        // La lectura de Proceso y PB_INICIO dentro del turno de una escritura (M1)
        if (nombres.length === 2 && nombres.includes(V.proceso) && nombres.includes(V.pb_inicio)) { red.nArranque++; o.alArranque?.(F, red.nArranque) }
        if (F.caido) return fin(demora(o.latencia ?? 60, () => { throw new Error("sin respuesta") }, op.signal))
        return fin(demora(o.latencia ?? 60, () => respuesta(200, xml(nombres)), op.signal))
      }
      red.nEsc++
      red.escrituras.push({ at: ahora, url })
      const k = red.nEsc
      if (o.colgarEscritura?.(k)) return fin(new Promise((ok, mal) => { if (op.signal) op.signal.addEventListener("abort", () => { const e = new Error("abortado"); e.name = "AbortError"; mal(e) }) }))
      return fin(demora(o.latencia ?? 60, () => { F.pedir(url); return respuesta(200, "ok") }, op.signal))
    }
    if (url.startsWith(BASE_PC)) {
      const ruta = url.slice(BASE_PC.length)
      const cuerpo = op.body ? JSON.parse(op.body) : null
      red.sistema.push({ at: ahora, ruta, cuerpo })
      if (ruta === "/api/carga/puente/config") return demora(100, () => respuesta(200, I.configPuente({ puesto: { id: PUESTO, nombre: "Canning · Indumix", etapa: "lectura" }, lee_reportes: false, lee_recetas: o.leeRecetas ?? true })))
      if (ruta === "/api/carga/puente/estado") {
        const ev = {}
        for (const e of cuerpo.eventos || []) ev[e.id] = I.validarEvento(e).ok ? "ok" : "rechazado"
        return demora(100, () => respuesta(200, { ok: true, eventos: ev, instancias: 1 }))
      }
      return demora(100, () => respuesta(200, { ok: true }))
    }
    return Promise.reject(new Error("dirección inesperada " + url))
  }

  // Ventana y página
  const el = () => {
    const e = { children: [], attrs: {}, style: {}, textContent: "", value: "",
      setAttribute(k, v) { this.attrs[k] = String(v) }, getAttribute(k) { return this.attrs[k] ?? null },
      appendChild(c) { this.children.push(c); return c }, removeChild(c) { this.children = this.children.filter((x) => x !== c) },
      get firstChild() { return this.children[0] || null }, addEventListener(t, f) { this["on" + t] = f } }
    return e
  }
  const documento = { createElement: el, body: el(), title: "Indumix" }
  const almacen = new Map(Object.entries({ rebucret_puente_codigo: `rbp1.${PUESTO}.${"A".repeat(43)}`, ...(o.localStorage || {}) }))
  const sandbox = {
    document: documento, location: { origin: ORIGEN_PC, pathname: "/inicio.html" }, origin: ORIGEN_PC, closed: false,
    __PUENTE_CFG: { base: BASE_PC, modo: "pestana" },
    localStorage: { getItem: (k) => (almacen.has(k) ? almacen.get(k) : null), setItem: (k, v) => almacen.set(k, String(v)), removeItem: (k) => almacen.delete(k) },
    crypto: { getRandomValues: (b) => { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); return b } },
    performance: { now: () => ahora - T0 + 5000 },
    addEventListener: () => {}, alert: () => {}, focus: () => {},
    fetch: fetchFalso, AbortController, setTimeout: setT, clearTimeout: clear, setInterval: setI, clearInterval: clear, Date: FDate,
  }
  sandbox.window = sandbox
  const c = vm.createContext(sandbox)
  vm.runInContext(TEXTO, c)
  const todos = (n = documento.body, l = []) => { l.push(n); for (const h of n.children || []) todos(h, l); return l }
  const boton = (texto) => todos().find((x) => x.textContent === texto)
  const eventos = () => red.sistema.filter((x) => x.ruta === "/api/carga/puente/estado").flatMap((x) => x.cuerpo.eventos || [])
  return { F, red, correr, almacen, boton, eventos, ahora: () => ahora, texto: () => todos().map((x) => x.textContent).join(" | ") }
}

test("B1 runtime: un barrido de 20 termina con el núcleo leyéndose y el estado mandándose; restaura, verifica y no deja nada pendiente", async () => {
  const pc = pcFalsa({ original: 5 })
  await pc.correr(4 * 60000) // la planta quieta ≥ 3 min
  assert.ok(pc.red.sistema.some((x) => x.ruta === "/api/carga/puente/config"), "bajó la configuración")
  pc.boton("Leer las 20 recetas ahora").onclick()
  await pc.correr(3 * 60000)
  const esc = pc.red.escrituras
  assert.equal(esc.length, 21, "20 + la restauración")
  assert.deepEqual(esc.map((e) => Number(e.url.split("+")[1])), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 1, 2, 3, 4, 5, 5])
  assert.equal(pc.F.vars["Receta.neReceta"], "5")
  // Las recetas subieron enteras
  const rec = pc.red.sistema.filter((x) => x.ruta === "/api/carga/puente/recetas" && x.cuerpo.origen === "barrido")
  assert.equal(rec.length, 1)
  assert.equal(rec[0].cuerpo.completo, true)
  assert.equal(rec[0].cuerpo.recetas.length, 20)
  // Mientras tanto el tic siguió: lecturas del núcleo cada ≤ 5 s y nunca dos pedidos a la vez
  const desde = esc[0].at, hasta = esc.at(-1).at
  const nucleo = pc.red.lecturas.filter((l) => l.at >= desde && l.at <= hasta && l.nombres.includes(V.contador) && l.nombres.includes("@GV.PB_PARADA"))
  assert.ok(nucleo.length >= Math.floor((hasta - desde) / 5000), `núcleo leído ${nucleo.length} veces en ${(hasta - desde) / 1000} s`)
  for (let i = 1; i < nucleo.length; i++) assert.ok(nucleo[i].at - nucleo[i - 1].at <= 5000, "núcleo sin huecos de más de 5 s")
  assert.equal(pc.red.maxEnCurso, 1, "nunca dos pedidos a Indumix a la vez")
  assert.ok(hasta - desde <= PR.BARRIDO_MAX_MS, `${(hasta - desde) / 1000} s`)
  // M1: cada escritura releyó Proceso y PB_INICIO en su turno; la restauración no (M-1)
  assert.equal(pc.red.nArranque, 20)
  // El evento «indices» llegó al sistema: restaurado y verificado
  const ind = pc.eventos().filter((e) => e.tipo === "indices")
  assert.equal(ind.length, 1)
  assert.equal(ind[0].datos.restaurado, true)
  assert.equal(ind[0].datos.verificado, true)
  assert.equal(ind[0].datos.escritas, 21)
  assert.equal(ind[0].datos.a_mano, true)
  assert.equal(pc.almacen.has("rebucret_puente_indice_movido"), false, "nada pendiente")
  // El estado se siguió mandando durante el barrido (el latido de 60 s no se cortó)
  const estados = pc.red.sistema.filter((x) => x.ruta === "/api/carga/puente/estado").map((x) => x.at)
  assert.ok(estados.some((t) => t > desde && t < hasta) || hasta - desde < 60000, "estado mandado durante el barrido")
  // No quedó automático: en 15 min más no vuelve a escribir
  await pc.correr(15 * 60000)
  assert.equal(pc.red.escrituras.length, 21)
})

test("I1/M1 runtime: una escritura que no responde se corta a los 2,5 s y se restaura; con PB_INICIO en 1 en el turno no sale", async () => {
  const pc = pcFalsa({ original: 5, colgarEscritura: (k) => k === 3 })
  await pc.correr(4 * 60000)
  pc.boton("Leer las 20 recetas ahora").onclick()
  await pc.correr(2 * 60000)
  const esc = pc.red.escrituras
  assert.deepEqual(esc.map((e) => Number(e.url.split("+")[1])), [6, 7, 8, 5], "3 (la tercera colgada) + la restauración")
  assert.ok(esc[3].at - esc[2].at >= 2500, "esperó el tiempo máximo")
  assert.equal(pc.F.vars["Receta.neReceta"], "5")
  const ind = pc.eventos().find((e) => e.tipo === "indices")
  assert.equal(ind.datos.restaurado, true)
  assert.equal(ind.datos.cortado_por, "indumix")
  assert.equal(ind.datos.escritas, 4)

  // PB_INICIO pasa a 1 justo en el turno de la 4.ª escritura: esa no sale; la restauración sí (con la planta arrancando)
  const pc2 = pcFalsa({ original: 5, alArranque: (F, k) => { if (k === 4) F.vars[V.pb_inicio] = "1" } })
  await pc2.correr(4 * 60000)
  pc2.boton("Leer las 20 recetas ahora").onclick()
  await pc2.correr(2 * 60000)
  assert.deepEqual(pc2.red.escrituras.map((e) => Number(e.url.split("+")[1])), [6, 7, 8, 5])
  assert.equal(pc2.F.vars["Receta.neReceta"], "5")
  assert.equal(pc2.eventos().find((e) => e.tipo === "indices").datos.cortado_por, "planta arrancando")
})

test("M4/B3 runtime: un índice movido de antes se restaura solo con reposo; editor que no vuelve → deja de escribir", async () => {
  const pc = pcFalsa({ original: 9, localStorage: { rebucret_puente_indice_movido: JSON.stringify({ variable: "Receta.neReceta", original: 5, escrito: 9 }) } })
  await pc.correr(2 * 60000)
  assert.equal(pc.red.escrituras.length, 0, "sin reposo (planta quieta < 3 min) no escribe")
  assert.match(pc.texto(), /Quedó la receta 9 en pantalla/)
  await pc.correr(3 * 60000)
  assert.deepEqual(pc.red.escrituras.map((e) => e.url.split("?")[1]), ["Receta.neReceta+5"])
  assert.equal(pc.F.vars["Receta.neReceta"], "5")
  assert.equal(pc.almacen.has("rebucret_puente_indice_movido"), false)
  assert.equal(pc.eventos().find((e) => e.tipo === "indices").datos.cortado_por, "pendiente")
  assert.equal(pc.red.nArranque, 0, "restaurar no relee Proceso ni PB_INICIO (M-1)")

  // M-2: con la llave de recetas APAGADA, el pendiente se restaura igual (con reposo) y manda el evento
  const pc3 = pcFalsa({ original: 9, leeRecetas: false, localStorage: { rebucret_puente_indice_movido: JSON.stringify({ variable: "Receta.neReceta", original: 5, escrito: 9 }) } })
  await pc3.correr(5 * 60000)
  assert.deepEqual(pc3.red.escrituras.map((e) => e.url.split("?")[1]), ["Receta.neReceta+5"])
  assert.equal(pc3.F.vars["Receta.neReceta"], "5")
  assert.equal(pc3.almacen.has("rebucret_puente_indice_movido"), false)
  assert.equal(pc3.eventos().find((e) => e.tipo === "indices").datos.restaurado, true)

  // B3: después de restaurar, el editor no quedó igual → verificado false → no escribe más hasta recargar
  const pc2 = pcFalsa({ original: 5 })
  pc2.F.ganchos.alEscribir = (F, v, n, k) => { if (k === 21) F.vars[PE + "Agua1"] = "999" }
  await pc2.correr(4 * 60000)
  pc2.boton("Leer las 20 recetas ahora").onclick()
  await pc2.correr(3 * 60000)
  assert.equal(pc2.red.escrituras.length, 21)
  assert.equal(pc2.eventos().find((e) => e.tipo === "indices").datos.verificado, false)
  assert.match(pc2.texto(), /no escribe más/)
  pc2.boton("Leer las 20 recetas ahora").onclick()
  await pc2.correr(10 * 60000)
  assert.equal(pc2.red.escrituras.length, 21, "bloqueado")
})

test("B1 runtime con 350 ms de demora en cada pedido: el barrido de 20 entra en el tope de 90 s", async () => {
  const pc = pcFalsa({ original: 5, latencia: 350 })
  await pc.correr(4 * 60000)
  pc.boton("Leer las 20 recetas ahora").onclick()
  await pc.correr(4 * 60000)
  const esc = pc.red.escrituras
  assert.equal(esc.length, 21)
  assert.equal(pc.F.vars["Receta.neReceta"], "5")
  const ind = pc.eventos().find((e) => e.tipo === "indices")
  assert.equal(ind.datos.cortado_por, null)
  assert.equal(ind.datos.restaurado, true)
  assert.equal(ind.datos.verificado, true)
  assert.ok(ind.datos.duracion_s <= PR.BARRIDO_MAX_MS / 1000, `${ind.datos.duracion_s} s`)
  assert.equal(pc.red.maxEnCurso, 1)
})

test("I-A runtime: neReceta vacío (<v></v>) o sin la variable a mitad del barrido NO es una persona: corta, restaura y verifica", async () => {
  // Mientras está aplicada la 5.ª escritura (receta 10), Indumix devuelve neReceta vacío o no lo devuelve
  for (const [nombre, o] of [["vacío", { vacio: (n, red) => n === "Receta.neReceta" && red.nEsc === 5 }], ["ausente", { ausente: (n, red) => n === "Receta.neReceta" && red.nEsc === 5 }]]) {
    const pc = pcFalsa({ original: 5, ...o })
    await pc.correr(4 * 60000)
    pc.boton("Leer las 20 recetas ahora").onclick()
    await pc.correr(3 * 60000)
    assert.deepEqual(pc.red.escrituras.map((e) => Number(e.url.split("+")[1])), [6, 7, 8, 9, 10, 5], nombre)
    assert.equal(pc.F.vars["Receta.neReceta"], "5", nombre)
    const ind = pc.eventos().find((e) => e.tipo === "indices")
    assert.equal(ind.datos.cortado_por, "lectura", nombre)
    assert.equal(ind.datos.restaurado, true, nombre)
    assert.equal(ind.datos.verificado, true, nombre)
    assert.equal(pc.almacen.has("rebucret_puente_indice_movido"), false, nombre)
  }
  // Si sigue sin poder leerse: restaura igual (dos veces) y, como no lo puede confirmar, deja de escribir (y avisa)
  const pc = pcFalsa({ original: 5, vacio: (n, red) => n === "Receta.neReceta" && red.nEsc >= 5 })
  await pc.correr(4 * 60000)
  pc.boton("Leer las 20 recetas ahora").onclick()
  await pc.correr(3 * 60000)
  assert.deepEqual(pc.red.escrituras.map((e) => Number(e.url.split("+")[1])), [6, 7, 8, 9, 10, 5, 5])
  assert.equal(pc.F.vars["Receta.neReceta"], "5")
  const ind = pc.eventos().find((e) => e.tipo === "indices")
  assert.equal(ind.datos.restaurado, false)
  assert.ok(pc.almacen.has("rebucret_puente_indice_movido"), "queda pendiente para restaurar después")
  assert.match(pc.texto(), /no escribe más/)
})

