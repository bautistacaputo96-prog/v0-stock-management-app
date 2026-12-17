// Pruebas del modo práctica de la vista Día (docs/specs/2026-12-17-dia-camiones-practica.md, sección 10). Sin base ni
// red: los dos escenarios se arman en memoria; el día real se lee del archivo (ya anonimizado) con readFileSync.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as Pr from "../reparto-practica.ts"
import * as D from "../reparto-dia.ts"
import * as R from "../reparto.ts"
import * as P from "../planificador.ts"

const PLANTS = [{ id: "can", name: "Canning" }, { id: "hud", name: "Hudson" }]
const FECHA = "2026-12-18"
const E = 0.01
const hh = (m) => P.aHora(Math.round(m))
const leer = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8")
const diaRealJson = () => JSON.parse(leer("../practica/dia-real.json"))

/** Controles 1 y 2 de reparto-por-viaje.test.mjs: cargas que no se pisan por planta y ningún camión en dos cosas a la vez */
function choques(v) {
  const err = []
  const res = v.resultado, T = v.traslado.minutos
  for (const pl of v.plantas) {
    const cs = res.viajes.filter((x) => !x.fijo && x.plantId === pl.id).map((x) => [x.inicioCarga, x.finCarga]).sort((a, b) => a[0] - b[0])
    for (let i = 1; i < cs.length; i++) if (cs[i][0] < cs[i - 1][1] - E) err.push(`cargas superpuestas en ${pl.nombre} ${hh(cs[i][0])}`)
  }
  for (const c of v.camiones) {
    const vs = res.viajes.filter((x) => x.camionId === c.id).sort((a, b) => a.inicioCarga - b.inicioCarga)
    for (let i = 1; i < vs.length; i++) {
      const a = vs[i - 1], b = vs[i]
      const libre = a.plantId === b.plantId ? a.vuelta : a.otraPlanta === b.plantId ? a.vuelta : a.vuelta + T
      if (b.inicioCarga < libre - E) err.push(`${c.patente} en dos cosas a la vez (${hh(b.inicioCarga)} < ${hh(libre)})`)
    }
  }
  return err
}

// ── 1. Día inventado ──
const OBRAS = ["Obra Norte", "Barrio Los Álamos", "Edificio Mirador", "Galpón del Oeste", "Casa Lote 14", "Plaza Central"]

test("día inventado: 6 pedidos y 5 camiones, todo armado, con traslado de día, sin choques y con opción en el cartel", () => {
  const d = Pr.datosInventado(FECHA, PLANTS)
  const v = D.armarVistaDia(d)
  assert.equal(v.pedidos.length, 6)
  assert.deepEqual(["can", "hud"].map((pl) => v.pedidos.filter((p) => p.plant_id === pl).length), [3, 3])
  assert.equal(v.camiones.length, 5)
  assert.deepEqual(["can", "hud"].map((pl) => v.camiones.filter((c) => c.amanece === pl).length), [2, 3])
  for (const r of v.resultado.pedidos) {
    const p = v.pedidos.find((x) => x.id === r.id)
    assert.ok(r.viajes.length > 0, `${r.obra} sin viajes`)
    assert.ok(!(r.faltan > 0), `${r.obra}: faltan ${r.faltan}`)
    assert.ok(Math.abs(r.viajes.reduce((s, x) => s + x.m3, 0) - Number(p.quantity_m3)) < E, `${r.obra}: m³ incompletos`)
  }
  assert.ok(v.resultado.traslados.length >= 1, "sin traslados de día")
  assert.deepEqual(choques(v), [])
  const o = R.opcionesHora(v.entrada, v.resultado, null)
  assert.ok(o.filas.length > 0)
  assert.ok(["practica-p3", "practica-p4"].includes(o.otro), `el cartel propone mover ${o.otro}`)
  const de = (id) => v.resultado.pedidos.find((x) => x.id === id)
  assert.equal(de("practica-p1").conBomba, true)
  assert.deepEqual(de("practica-p2").viajes.map((x) => x.m3), [8, 8, 8, 8, 8, 8])
  assert.equal(v.entrada.pedidos.find((x) => x.p.id === "practica-p6").corte, 16 * 60)
  // Determinístico
  assert.deepEqual(D.armarVistaDia(Pr.datosInventado(FECHA, PLANTS)).resultado.viajes, v.resultado.viajes)
})

test("«Cambiar» un camión: lo mejor contra lo elegido (impactoCamion) en el día inventado", () => {
  const d = Pr.datosInventado(FECHA, PLANTS)
  const v = D.armarVistaDia(d)
  // Igual a la sugerencia: queda igual
  for (const c of v.camiones) assert.equal(R.impactoCamion(v.entrada, v.vigente, v.sugerido, c.id, v.resultado).igual, true, c.patente)
  // Un camión que la sugerencia pasa a la otra planta, todo el día donde durmió: el día empeora (más espera en obra)
  const id = "practica-c3"
  assert.ok(v.sugerido[id].tramos.length > 1, "la sugerencia ya no traslada a practica-c3")
  const amanece = v.camiones.find((c) => c.id === id).amanece
  const cambiado = R.moverTodoElDia(v.vigente, id, amanece)
  const i = R.impactoCamion(v.entrada, cambiado, v.sugerido, id)
  assert.equal(i.igual, false)
  assert.ok(i.atrasoExtra > 0 && i.esperaExtra > 0, JSON.stringify(i))
  assert.match(R.textoImpacto(i), /^Con lo que elegiste: .*de espera en obra que con lo mejor$/)
  // Volver a la sugerencia: igual
  const vuelta = R.impactoCamion(v.entrada, R.volverASugerencia(cambiado, v.sugerido, id), v.sugerido, id)
  assert.equal(vuelta.igual, true)
  assert.equal(R.textoImpacto(vuelta), "Con lo que elegiste el día queda igual")
  // Puro: no toca el reparto que recibe
  assert.deepEqual(cambiado[id].tramos, [{ plantId: amanece, desde: null }])
})

test("día inventado: sin datos reales y nada para guardar", () => {
  const d = Pr.datosInventado(FECHA, PLANTS)
  for (const p of d.pedidosHoy) {
    assert.ok(OBRAS.includes(p.construction_sites.name), p.construction_sites.name)
    assert.match(p.clients.name, /^Cliente [A-F]$/)
    assert.match(p.id, /^practica-/)
    assert.match(p.construction_sites.id, /^practica-/)
    assert.equal(p.construction_site_id, p.construction_sites.id)
    assert.equal(p.created_by, "Práctica")
    assert.equal(p.confirmado_at, null)
  }
  for (const m of d.mixers) {
    assert.match(m.license_plate, /^AA9\d\dAA$/)
    assert.match(m.id, /^practica-/)
    assert.ok(!m.id.startsWith(R.PREFIJO_ESCENARIO))
  }
  assert.equal(d.guardado.disponible, false)
  assert.equal(d.ayer.disponible, false)
  assert.deepEqual([d.viajes, d.despachos, d.gpsDespachos, d.pedidosManana], [{}, [], [], []])
  assert.equal(d.armadoMail, null)
  assert.equal(d.leidoAt, undefined)
  assert.equal(d.tiempos, null)
  assert.equal(d.traslado.fila.minutos, 50)
  assert.equal(d.base, D.limitesDia(FECHA).base)
  assert.deepEqual(d.plants, PLANTS)
})

// ── 2. Día real ──
test("día real: el archivo valida, arma tantos pedidos como trae, sin choques, y «Lo que pasó» da una fila por pedido", () => {
  const j = diaRealJson()
  const val = Pr.validarDiaReal(j)
  assert.equal(val.ok, true, val.error)
  const d = Pr.datosDiaReal(val.dia, FECHA, PLANTS)
  const v = D.armarVistaDia(d)
  assert.equal(v.pedidos.length, j.pedidos.length)
  assert.equal(v.resultado.pedidos.length, j.pedidos.length)
  assert.equal(v.camiones.length, j.camiones.filter((c) => !c.en_taller).length)
  assert.equal(d.mixers.filter((m) => m.status === "maintenance").length, j.camiones.filter((c) => c.en_taller).length)
  assert.deepEqual(choques(v), [])
  // La ida desde la otra planta entra como tiempo GPS mínimo de la obra
  const conOtra = j.pedidos.filter((p) => p.ida_otra_planta_min != null)
  if (conOtra.length) assert.ok(d.tiempos && Object.keys(d.tiempos.obras).length > 0)
  // Descarga por 8 m³ = la del viaje × 8 / m³ por viaje
  for (const p of j.pedidos) {
    const x = d.pedidosHoy.find((y) => y.id === `practica-${p.id}`)
    assert.equal(x.descarga_min, p.descarga_min_por_viaje == null ? null : Math.round((p.descarga_min_por_viaje * 8) / p.m3_por_viaje))
    assert.equal(x.viaje_min, p.ida_min)
  }
  const { filas, resumen } = Pr.filasLoQuePaso(val.dia, v)
  assert.equal(filas.length, j.pedidos.length)
  const ordenadas = [...j.pedidos].sort((a, b) => P.aMin(a.hora) - P.aMin(b.hora)).map((p) => p.id)
  assert.deepEqual(filas.map((f) => f.id), ordenadas)
  for (const f of filas) {
    const p = j.pedidos.find((x) => x.id === f.id)
    const r = j.real.pedidos.find((x) => x.id === f.id)
    if (!r) continue
    const tarde = P.aMin(r.primera_llegada) - P.aMin(p.hora)
    const tol = j.plantas[p.planta].tolerancia_min
    assert.equal(f.real.llegada.tarde, tarde > tol ? tarde : 0)
    assert.equal(f.real.llegada.texto, `${r.primera_llegada} (${tarde > tol ? `${tarde} min tarde` : "a horario"})`)
    assert.equal(f.real.fin, r.fin)
    // La del sistema, contra la hora pedida del archivo
    const s = v.resultado.pedidos.find((x) => x.id === `practica-${f.id}`)
    if (s.viajes.length) assert.equal(f.sistema.fin, hh(s.medida.fin))
  }
  assert.equal(resumen.length, 2)
  assert.match(resumen[0], /^Ese día: /)
  assert.match(resumen[1], /^Con el sistema: /)
})

test("«Lo que pasó»: mover una hora en la práctica cambia la columna del sistema y no la real (siempre contra la hora del archivo)", () => {
  const dia = Pr.validarDiaReal(diaRealJson()).dia
  const d = Pr.datosDiaReal(dia, FECHA, PLANTS)
  const p = [...dia.pedidos].sort((a, b) => P.aMin(b.hora) - P.aMin(a.hora))[0]
  const id = `practica-${p.id}`
  const antes = Pr.filasLoQuePaso(dia, D.armarVistaDia(d)).filas.find((f) => f.id === p.id)
  const nueva = hh(P.aMin(p.hora) + 60)
  const despues = Pr.filasLoQuePaso(dia, D.armarVistaDia(d, { ajustes: { [id]: { hora: nueva } } })).filas.find((f) => f.id === p.id)
  assert.deepEqual(despues.real, antes.real)
  assert.equal(despues.pidio, p.hora)
  assert.ok(despues.sistema.llegada.tarde >= 60 - 15, `${despues.sistema.llegada.texto}`)
  // Sin vista, solo lo real
  assert.equal(Pr.filasLoQuePaso(dia, null).resumen.length, 1)
})

// ── 3. validarDiaReal rechaza ──
test("validarDiaReal rechaza claves de más, patentes, obras con otros datos, uuid, horas mal escritas y referencias que no existen", () => {
  const casos = {
    "una clave de más": (j) => { j.pedidos[0].telefono = "x" },
    "una clave de menos": (j) => { delete j.camiones[0].en_taller },
    "patente fuera de AA9xxAA": (j) => { j.camiones[0].patente = "AB123CD" },
    "obra con otros datos": (j) => { j.pedidos[0].obra = "Los Pinos (tel. 4444)" },
    "obra con número largo": (j) => { j.pedidos[0].obra = "Lote 1234567" },
    "cliente con nombre": (j) => { j.pedidos[0].cliente = "Cliente Pérez" },
    "uuid en la nota": (j) => { j.nota = "ver 3f2504e0-4f89-11d3-9a0c-0305e82c3301" },
    "mail": (j) => { j.etiqueta = "a@b.com" },
    "coordenada": (j) => { j.nota = "en -34.812345" },
    "fecha dd/mm": (j) => { j.etiqueta = "El jueves 13/11" },
    "número largo": (j) => { j.nota = "remito 1234567" },
    "monto": (j) => { j.nota = "costó $ 300" },
    "hora 7:30": (j) => { j.pedidos[0].hora = "7:30" },
    "pedido de real que no existe": (j) => { j.real.pedidos[0].id = "p99" },
    "camión de real que no existe": (j) => { j.real.traslados.push({ camion: "c99", de: "canning", a: "hudson", sale: "10:00" }) },
    "planta que no es": (j) => { j.pedidos[0].planta = "pilar" },
    "versión": (j) => { j.version = 2 },
    "m³ por viaje fuera de rango": (j) => { j.pedidos[0].m3_por_viaje = 12 },
    "ids repetidos": (j) => { j.camiones[1].id = j.camiones[0].id },
  }
  for (const [nombre, romper] of Object.entries(casos)) {
    const j = diaRealJson()
    romper(j)
    const r = Pr.validarDiaReal(j)
    assert.equal(r.ok, false, nombre)
    assert.ok(r.error.length > 0, nombre)
  }
  const larga = diaRealJson()
  larga.pedidos[0].obra = "Lote 1234567"
  assert.match(Pr.validarDiaReal(larga).error, /obra: sin números de 6 cifras o más/)
  assert.equal(Pr.validarDiaReal(null).ok, false)
  assert.equal(Pr.validarDiaReal([]).ok, false)
})

// ── 4. plantasPractica ──
test("plantasPractica: busca Canning y Hudson por nombre, sin importar mayúsculas", () => {
  assert.equal(Pr.plantasPractica([{ id: "a", name: "Planta A" }, { id: "b", name: "Planta B" }]), null)
  assert.equal(Pr.plantasPractica([{ id: "a", name: "Canning" }]), null)
  assert.deepEqual(Pr.plantasPractica([{ id: "h", name: "hudson" }, { id: "c", name: "CANNING" }]), { canning: "c", hudson: "h" })
  assert.throws(() => Pr.datosInventado(FECHA, [{ id: "a", name: "Planta A" }]))
})

test("textos de la práctica", () => {
  assert.equal(Pr.TEXTO_PRACTICA, "Es una práctica: no se guarda")
  assert.equal(Pr.cartelPractica("inventado"), "PRÁCTICA — día inventado. Nada de lo que toques se guarda.")
  assert.equal(Pr.cartelPractica("real", "Un jueves de noviembre"), "PRÁCTICA — un día real (clientes y patentes cambiados): Un jueves de noviembre. Nada de lo que toques se guarda.")
})

// ── 5. Estáticas: la práctica no toca la base ──
test("estática: lib/reparto-practica.ts no lee ni escribe nada afuera", () => {
  const src = leer("../reparto-practica.ts")
  for (const x of ["createClient", "supabase", "fetch(", "programacion-acciones", "activity-log", "logActivity", "zomatik", "whatsapp", "mailer", "/api/"]) {
    assert.ok(!src.toLowerCase().includes(x.toLowerCase()), `contiene ${x}`)
  }
})

/** La primera instrucción del cuerpo de `function nombre(` */
function primeraInstruccion(src, nombre) {
  const i = src.indexOf(`function ${nombre}(`)
  assert.ok(i >= 0, `no está la función ${nombre}`)
  const abre = src.indexOf("{\n", i)
  return src.slice(abre + 2).split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("//"))
}

test("estática: en reparto-camiones.tsx cada función que escribe arranca con la guarda de práctica", () => {
  const src = leer("../../components/reparto-camiones.tsx")
  for (const f of ["guardarSoloReparto", "abrirGuardarYConfirmar", "guardarMisFilas", "guardarYConfirmar", "llamarMail", "alternarConfirmado"]) {
    assert.equal(primeraInstruccion(src, f), "if (rep.practica) { toast({ title: TEXTO_PRACTICA }); return }", f)
  }
  assert.equal(primeraInstruccion(src, "guardar"), "if (practica) return TEXTO_PRACTICA")
  assert.equal(primeraInstruccion(src, "guardarTrasladoForm"), "if (practica) return { error: TEXTO_PRACTICA }")
  // cargar: la rama de práctica va antes de leer la base y termina con return, sin tocar la base
  const iCargar = src.indexOf("const cargar = useCallback(")
  const iLeer = src.indexOf("leerDatosDia(createClient()", iCargar)
  const iRama = src.indexOf("if (practica) {", iCargar)
  assert.ok(iCargar >= 0 && iRama > iCargar && iLeer > iRama, "la rama de práctica no está antes de leerDatosDia")
  const rama = src.slice(iRama, iLeer)
  assert.ok(/\n\s*return\n/.test(rama), "la rama de práctica no termina con return")
  assert.ok(!rama.includes("createClient") && !rama.includes("fetch("), "la rama de práctica toca la base")
  // El efecto de la ruta del mapa corta con la práctica
  const iRuta = src.indexOf("/api/geo/ruta")
  const iEfecto = src.lastIndexOf("useEffect(() => {", iRuta)
  assert.equal(src.slice(iEfecto + "useEffect(() => {".length, iRuta).split("\n").map((l) => l.trim()).find(Boolean), "if (practica) return")
  // Las empresas de bombeo no se leen en la práctica
  assert.match(src, /if \(rep\.activo && !rep\.practica\) cargarEmpresasBombeo/)
})

test("estática (spec gps-hoy, D3/D14): en la práctica no se buscan los tiempos del GPS ni el GPS de hoy, ni se muestran sus líneas", () => {
  const src = leer("../../components/reparto-camiones.tsx")
  // El efecto que espera los tiempos corta con la práctica
  const iLlamada = src.indexOf("buscarTiempos(datos, false)")
  assert.ok(iLlamada > 0)
  const iEfecto = src.lastIndexOf("useEffect(() => {", iLlamada)
  assert.equal(src.slice(iEfecto + "useEffect(() => {".length, iLlamada).split("\n").map((l) => l.trim()).find(Boolean), "if (practica) return")
  // El estado es null en la práctica y la línea ámbar pide no estar en la práctica
  assert.match(src, /const tiemposGps: "buscando" \| "sin" \| null = practica \|\| /)
  assert.match(src, /\{!enPractica && rep\.tiemposGps && \(/)
  assert.match(src, /Sin los tiempos del GPS: el plan usa los tiempos cargados a mano\./)
  // GPS de hoy (D14): el efecto que llama /api/gps/hoy corta con la práctica; la línea no se muestra en la práctica
  const iHoy = src.indexOf('fetch("/api/gps/hoy")')
  assert.ok(iHoy > 0)
  const iEfHoy = src.lastIndexOf("useEffect(() => {", iHoy)
  assert.equal(src.slice(iEfHoy + "useEffect(() => {".length, iHoy).split("\n").map((l) => l.trim()).find(Boolean), "if (practica) return")
  assert.equal(src.split('fetch("/api/gps/hoy")').length, 2, "una sola llamada a /api/gps/hoy")
  assert.match(src, /const esHoy = !practica && /)
  assert.match(src, /\{!enPractica && rep\.gpsHoyVisible && \(/)
})

test("estática: en programacion-dia.tsx el bloque de la práctica no tiene Armar viajes ni avisos de guardado", () => {
  const src = leer("../../components/programacion-dia.tsx")
  const tags = src.split("<RepartoCamiones").slice(1).map((t) => t.slice(0, t.indexOf("/>")))
  const pr = tags.filter((t) => t.includes("rep={repPractica}"))
  assert.equal(pr.length, 1)
  assert.ok(!pr[0].includes("onArmarViajes") && !pr[0].includes("onGuardado"), pr[0])
  assert.match(src, /useRepartoDia\(\{ dia: diaPractica, plants, activo: ve && !!practica, practica \}\)/)
})

test("impacto: si lo elegido no empeora nada y ahorra un traslado, dice que también sirve", () => {
  const i = { igual: false, pedidosTardeExtra: 0, tardeExtra: 0, trasladosExtra: -1, esperaExtra: 0, atrasoExtra: 0 }
  assert.equal(R.impactoSirve(i), true)
  assert.equal(R.textoImpacto(i), "Lo que elegiste también sirve: 1 traslado menos, sin ningún pedido peor")
  const peor = { ...i, trasladosExtra: -2, esperaExtra: 158 }
  assert.equal(R.impactoSirve(peor), false)
  assert.match(R.textoImpacto(peor), /^Con lo que elegiste: 2 traslados menos y .* más de espera en obra que con lo mejor$/)
})
