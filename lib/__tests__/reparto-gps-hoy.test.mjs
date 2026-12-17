// Pruebas del plan con el GPS de hoy (docs/specs/2026-12-17-dia-camiones-gps-hoy.md, 9.5): armarVistaDia con `gpsHoy`
// (viajes hechos en memoria, tiempos de hoy solo si se repiten, `libreDesde`) y que nada de eso se guarde. Sin base ni
// red. Datos genéricos: «obra A», camiones AA901AA…, plantas «Planta A» y «Planta B».
import { test } from "node:test"
import assert from "node:assert/strict"
import * as R from "../reparto.ts"
import * as D from "../reparto-dia.ts"
import * as A from "../programacion-acciones.ts"

const PA = "pa", PB = "pb"
const FECHA = "2026-12-17"
const BASE = Date.parse(`${FECHA}T00:00:00-03:00`)
const iso = (hhmm) => new Date(`${FECHA}T${hhmm}:00-03:00`).toISOString()
const min = (hhmm) => (Date.parse(iso(hhmm)) - BASE) / 60_000
const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`
const E = 0.01
// Planta como Canning: carga 12, descarga directa 18 por 8 m³, sin lavado
const fila = (id, nombre) => ({ id, name: nombre, jornada_inicio: "07:00", jornada_fin: "18:00", bocas_carga: 1, t_lavado_min: 0, tolerancia_puntualidad_min: 15, t_carga_min: 12, t_descarga_directa_min: 18, t_descarga_bomba_min: 18 })
const sinReparto = { disponible: true, reparto: null, origen: null, actualizadoPor: null, actualizado: null }
const pedidoA = (o = {}) => ({
  id: "a", plant_id: PA, construction_site_id: "o-a", quantity_m3: 48, dispatched_m3: 0, scheduled_arrival_time: iso("08:00"), metodo_descarga: "directo", status: "scheduled",
  viaje_min: 22, m3_por_viaje: 8, clients: { name: "Cliente A" }, construction_sites: { id: "o-a", name: "obra A", travel_time_minutes: 22, gps_lat: -34, reception_hours_end: null }, ...o,
})
const datos = (o = {}, camiones = ["c1", "c2"]) => ({
  fecha: FECHA, base: BASE, plants: [{ id: PA, name: "Planta A" }, { id: PB, name: "Planta B" }], plantRows: [fila(PA, "Planta A"), fila(PB, "Planta B")],
  mixers: camiones.map((id, i) => ({ id, license_plate: `AA90${i + 1}AA`, capacity_m3: 8, active: true, status: "available" })),
  pedidosHoy: [pedidoA()], pedidosManana: [], viajes: {}, tiempos: null, guardado: sinReparto, ayer: sinReparto,
  amanecer: camiones.map((id) => ({ mixer_id: id, plant_id: PA, fuente: "gps", texto: "", tomado_at: iso("06:00") })),
  traslado: { disponible: true, fila: { plant_a: PA, plant_b: PB, minutos: 50, km: null, litros: null } }, despachos: [], gpsDespachos: [], ...o,
})
const V = (o) => ({ mixerId: "c1", plantId: PA, pedidoId: "a", obraId: "o-a", dispatchId: null, m3Remito: null, salida: iso("08:04"), llegadaObra: null, salidaObra: null, llegadaPlanta: null, estado: "hecho", sinSenal: false, faltanMin: null, medidoZona: true, ultimoMsg: iso("10:30"), ...o })
const gps = (viajes, hora = "10:30", o = {}) => ({ conectado: true, fecha: FECHA, hora: iso(hora), viajes, sinPedido: 0, ...o })

// El caso del 17/12 a las 10:30: dos viajes hechos sin remito y el camión 1 otra vez en camino (salió 10:11)
const CASO = gps([
  V({ mixerId: "c1", salida: iso("08:04"), llegadaObra: iso("08:18"), salidaObra: iso("09:28"), llegadaPlanta: iso("09:44") }),
  V({ mixerId: "c2", salida: iso("08:45"), llegadaObra: iso("09:03"), salidaObra: iso("09:49"), llegadaPlanta: iso("10:03") }),
  V({ mixerId: "c1", salida: iso("10:11"), estado: "yendo", faltanMin: 5, medidoZona: false }),
])

test("9.5 el caso del 17/12: la descarga del resto queda normal, 3 hechos y 3 por hacer, desde ahora y después del viaje en curso", () => {
  const d = datos()
  const v = D.armarVistaDia(d, { gpsHoy: CASO, ahora: Date.parse(CASO.hora) })
  const hoy = v.hoy.pedidos.a
  // Descargas medidas: la del 1.er camión (70, no cuenta) y 21: la descarga del resto queda en 18
  assert.deepEqual(hoy.tiempos.descarga.muestras, [21])
  assert.equal(hoy.tiempos.descarga.aplica, false)
  assert.equal(hoy.usaDescarga, false)
  const pr = v.entrada.pedidos.find((x) => x.p.id === "a")
  assert.ok(!(Number(pr.p.descarga_min) > 0), "no se cambia la descarga")
  assert.deepEqual(hoy.tiempos.primerCamion, { min: 70, normal: 18 })
  // 3 hechos (2 completos + el que salió 10:11), 3 según el GPS, y 3 por hacer (no 6)
  const r = v.resultado.pedidos.find((x) => x.id === "a")
  assert.equal(hoy.hechosGps, 3)
  assert.equal(v.hoy.hechosGps, 3)
  assert.equal(v.filas.find((f) => f.id === "a").hechos, 3)
  assert.equal(r.viajes.length, 3)
  assert.equal(r.viajes.reduce((s, x) => s + x.m3, 0), 24)
  // Ningún viaje por hacer carga antes de las 10:30
  assert.ok(r.viajes.every((x) => x.inicioCarga >= min("10:30") - E), r.viajes.map((x) => hh(x.inicioCarga)).join(" "))
  // El camión 1 no carga hasta su vuelta estimada (llega 10:35, descarga 18 → 10:53, vuelta 19 → 11:12)
  const enCurso = pr.existentes.find((x) => x.mixer_id === "c1" && x.hora_salida === iso("10:11"))
  assert.equal(enCurso.estado, "despachado")
  assert.equal(enCurso.gpsHoy, true)
  assert.deepEqual([enCurso.hora_llegada, enCurso.hora_fin_descarga, enCurso.hora_vuelta], [iso("10:35"), iso("10:53"), iso("11:12")])
  assert.ok(r.viajes.filter((x) => x.camionId === "c1").every((x) => x.inicioCarga >= min("11:12") - E))
  // La primera descarga por hacer empieza después del fin estimado del viaje en curso (D12)
  assert.equal(pr.libreDesde, min("10:53"))
  assert.ok(Math.min(...r.viajes.map((x) => x.inicioDescarga)) >= min("10:53") - E)
  // Los hechos con sus horas reales
  const hechos = pr.existentes.filter((x) => x.estado === "despachado").sort((a, b) => a.hora_salida.localeCompare(b.hora_salida))
  assert.deepEqual(hechos.map((x) => [x.mixer_id, x.hora_llegada, x.hora_fin_descarga]), [["c1", iso("08:18"), iso("09:28")], ["c2", iso("09:03"), iso("09:49")], ["c1", iso("10:35"), iso("10:53")]])
  // Sin el GPS de hoy, el mismo día arranca «de cero» (6 viajes)
  assert.equal(D.armarVistaDia(d, { ahora: Date.parse(CASO.hora) }).resultado.pedidos.find((x) => x.id === "a").viajes.length, 6)
})

/** Cuatro camiones: el 1.º normal y después 3 descargas seguidas de `desc` min */
const SERIE = (desc) => gps([
  V({ mixerId: "c1", salida: iso("07:58"), llegadaObra: iso("08:20"), salidaObra: iso("08:40"), llegadaPlanta: iso("09:00") }),
  V({ mixerId: "c2", salida: iso("08:23"), llegadaObra: iso("08:45"), salidaObra: hhIso(min("08:45") + desc), llegadaPlanta: hhIso(min("08:45") + desc + 20) }),
  V({ mixerId: "c3", salida: hhIso(min("08:45") + desc - 22), llegadaObra: hhIso(min("08:45") + desc), salidaObra: hhIso(min("08:45") + 2 * desc), llegadaPlanta: hhIso(min("08:45") + 2 * desc + 20) }),
  V({ mixerId: "c4", salida: hhIso(min("08:45") + 2 * desc - 22), llegadaObra: hhIso(min("08:45") + 2 * desc), salidaObra: hhIso(min("08:45") + 3 * desc), llegadaPlanta: hhIso(min("08:45") + 3 * desc + 20) }),
], "11:20")
const hhIso = (m) => new Date(BASE + m * 60_000).toISOString()

test("9.5 se repite: 3 descargas seguidas de 45 → se usa 45 para los que faltan; «Usar lo normal» vuelve a 18; los hechos no cambian", () => {
  const d = datos({ pedidosHoy: [pedidoA({ quantity_m3: 64 })] }, ["c1", "c2", "c3", "c4"])
  const g = SERIE(45)
  const v = D.armarVistaDia(d, { gpsHoy: g })
  const hoy = v.hoy.pedidos.a
  assert.deepEqual([hoy.tiempos.descarga.min, hoy.tiempos.descarga.aplica, hoy.usaDescarga, hoy.usaIda], [45, true, true, false])
  assert.equal(hoy.hechosGps, 4)
  const r = v.resultado.pedidos.find((x) => x.id === "a")
  assert.equal(r.viajes.length, 4)
  assert.ok(r.viajes.every((x) => Math.abs(x.finDescarga - x.inicioDescarga - 45) < E), r.viajes.map((x) => x.finDescarga - x.inicioDescarga).join(" "))
  assert.deepEqual(v.hoy.tiemposAplicados, ["obra A ~45 min en obra (lo normal 18)"])
  const hechos = (vv) => vv.entrada.pedidos[0].existentes.filter((x) => x.estado === "despachado").map((x) => [x.mixer_id, x.hora_llegada, x.hora_fin_descarga, x.hora_vuelta])
  // «Usar lo normal»: vuelve a 18 y los hechos no cambian
  const vn = D.armarVistaDia(d, { gpsHoy: g, tiemposHoyApagados: new Set(["o-a"]) })
  assert.deepEqual([vn.hoy.pedidos.a.apagado, vn.hoy.pedidos.a.usaDescarga], [true, false])
  assert.deepEqual(vn.hoy.tiemposAplicados, [])
  assert.ok(vn.resultado.pedidos[0].viajes.every((x) => Math.abs(x.finDescarga - x.inicioDescarga - 18) < E))
  assert.deepEqual(hechos(vn), hechos(v))
  assert.equal(hechos(v)[1][2], hhIso(min("08:45") + 45))
})

test("9.5 no alcanza: 2 descargas sin el 1.º de 24 y 25 (normal 18) no cambian nada", () => {
  const g = gps([
    V({ mixerId: "c1", salida: iso("07:58"), llegadaObra: iso("08:20"), salidaObra: iso("08:38"), llegadaPlanta: iso("08:58") }),
    V({ mixerId: "c2", salida: iso("08:23"), llegadaObra: iso("08:45"), salidaObra: iso("09:09"), llegadaPlanta: iso("09:29") }),
    V({ mixerId: "c1", salida: iso("09:08"), llegadaObra: iso("09:30"), salidaObra: iso("09:55"), llegadaPlanta: iso("10:15") }),
  ], "10:20")
  const v = D.armarVistaDia(datos(), { gpsHoy: g })
  assert.deepEqual([v.hoy.pedidos.a.tiempos.descarga.muestras, v.hoy.pedidos.a.tiempos.descarga.aplica], [[24, 25], false])
  assert.ok(!(Number(v.entrada.pedidos[0].p.descarga_min) > 0))
})

test("9.5 ida: 2 idas de 36 contra 22 → viaje_min 36 en los que faltan; 1 sola ida de 36 no cambia", () => {
  const dos = gps([
    V({ mixerId: "c1", salida: iso("07:44"), llegadaObra: iso("08:20"), salidaObra: iso("08:38"), llegadaPlanta: iso("09:10") }),
    V({ mixerId: "c2", salida: iso("08:02"), llegadaObra: iso("08:38"), salidaObra: iso("08:56"), llegadaPlanta: iso("09:28") }),
  ], "09:30")
  const v = D.armarVistaDia(datos(), { gpsHoy: dos })
  assert.deepEqual([v.hoy.pedidos.a.tiempos.ida.min, v.hoy.pedidos.a.usaIda], [36, true])
  assert.equal(v.entrada.pedidos[0].p.viaje_min, 36)
  const r = v.resultado.pedidos[0]
  assert.ok(r.viajes.length > 0 && r.viajes.every((x) => Math.abs(x.llegada - x.salida - 36) < E))
  const una = gps([
    V({ mixerId: "c1", salida: iso("07:44"), llegadaObra: iso("08:20"), salidaObra: iso("08:38"), llegadaPlanta: iso("09:10") }),
    V({ mixerId: "c2", salida: iso("08:16"), llegadaObra: iso("08:38"), salidaObra: iso("08:56"), llegadaPlanta: iso("09:16") }),
  ], "09:30")
  const vu = D.armarVistaDia(datos(), { gpsHoy: una })
  assert.equal(vu.hoy.pedidos.a.usaIda, false)
  assert.equal(vu.entrada.pedidos[0].p.viaje_min, 22)
})

test("9.5 sin gpsHoy (o de otro día) armarVistaDia da lo mismo que antes; sin libreDesde, armarDia igual", () => {
  const d = datos()
  const base = D.armarVistaDia(d, { ahora: Date.parse(iso("10:30")) })
  for (const o of [{ gpsHoy: null }, { gpsHoy: undefined }, { gpsHoy: { ...CASO, fecha: "2026-12-16" } }, { gpsHoy: { ...CASO, conectado: false } }]) {
    const x = D.armarVistaDia(d, { ahora: Date.parse(iso("10:30")), ...o })
    assert.deepEqual(x.resultado.viajes, base.resultado.viajes)
    assert.deepEqual(x.filas, base.filas)
    assert.equal(x.hoy, null)
  }
  assert.equal(base.hoy, null)
  assert.ok(base.entrada.pedidos.every((p) => !("libreDesde" in p)))
  const ent = base.entrada
  assert.deepEqual(R.armarDia({ ...ent, pedidos: ent.pedidos.map((p) => ({ ...p, libreDesde: undefined })) }).viajes, R.armarDia(ent).viajes)
})

test("9.5 remito que llega después: la misma salida con remito es una sola fila (sin doble conteo)", () => {
  const conRemito = gps([V({ mixerId: "c1", dispatchId: "d1", m3Remito: 7, salida: iso("08:04"), llegadaObra: iso("08:18"), salidaObra: iso("08:40"), llegadaPlanta: iso("09:00") })], "09:10")
  // La pantalla todavía no leyó el remito: una fila con ese remito y sus m³
  const v1 = D.armarVistaDia(datos(), { gpsHoy: conRemito })
  const f1 = v1.entrada.pedidos[0].existentes.filter((x) => x.estado === "despachado")
  assert.deepEqual(f1.map((x) => [x.dispatch_id, x.m3, x.hora_llegada]), [["d1", 7, iso("08:18")]])
  assert.equal(v1.hoy.pedidos.a.hechosGps, 0) // con remito: no es «según el GPS»
  // Ya leído: lo arma conHechos, con las horas del GPS de hoy, y sigue siendo una
  const d2 = datos({ despachos: [{ id: "d1", scheduled_dispatch_id: "a", mixer_id: "c1", quantity_m3: 7, dispatch_date: iso("08:05"), plant_id: PA, is_test_dispatch: false }] })
  const v2 = D.armarVistaDia(d2, { gpsHoy: conRemito })
  const f2 = v2.entrada.pedidos[0].existentes.filter((x) => x.estado === "despachado")
  assert.deepEqual(f2.map((x) => [x.dispatch_id, x.m3, x.hora_llegada, x.hora_fin_descarga]), [["d1", 7, iso("08:18"), iso("08:40")]])
  assert.equal(v2.filas[0].hechos, 1)
})

test("9.5 nada se guarda: los hechos del GPS no van a Guardar y confirmar y datos.viajes no cambia", () => {
  // Un viaje planificado guardado del camión 1 a las 08:00: el viaje del GPS de las 08:04 lo consume (± 60 min)
  const plan = [
    { pedido_id: "a", plant_id: PA, n: 1, m3: 8, hora_carga: iso("07:46"), hora_salida: iso("07:58"), hora_llegada: iso("08:20"), hora_fin_descarga: iso("08:38"), hora_vuelta: iso("08:57"), mixer_id: "c1", estado: "planificado", origen: "plan_dia" },
    { pedido_id: "a", plant_id: PA, n: 2, m3: 8, hora_carga: iso("08:04"), hora_salida: iso("08:16"), hora_llegada: iso("08:38"), hora_fin_descarga: iso("08:56"), hora_vuelta: iso("09:15"), mixer_id: "c2", estado: "planificado", origen: "plan_dia" },
  ]
  const d = datos({ viajes: { a: plan } })
  const antes = JSON.stringify(d.viajes)
  const v = D.armarVistaDia(d, { gpsHoy: CASO, rearmarPlan: true })
  const ex = v.entrada.pedidos[0].existentes
  const consumido = ex.find((x) => x.n === 1)
  assert.deepEqual([consumido.estado, consumido.gpsHoy, consumido.hora_salida], ["despachado", true, iso("08:04")])
  assert.equal(JSON.stringify(d.viajes), antes)
  const p = A.planGuardarYConfirmar({
    tituloDia: "jueves 17/12", pedidos: d.pedidosHoy.map((x) => ({ ...x, nombre: "obra A" })), ajustes: {}, resultado: v.resultado, viajesGuardados: d.viajes,
    vigente: null, guardado: null, repartoDisponible: false, origen: "sugerido", puedeAjustar: () => true,
    hechosGps: v.hoy.hechosGps, tiemposHoy: v.hoy.tiemposAplicados,
  })
  assert.ok(p.viajes.length > 0)
  assert.ok(p.viajes.every((x) => x.existentes.every((y) => !y.gpsHoy) && x.nuevos.every((y) => !y.gpsHoy && y.estado === "planificado")))
  assert.match(p.texto, / Se toman como hechos 3 viajes que vio el GPS sin remito\.$/)
  assert.deepEqual(p.tiemposHoy, [])
  assert.deepEqual(A.textoPlanActividad("rec", {}, (id) => id, ["obra A ~45 min en obra (lo normal 18)"])["Tiempos de hoy (GPS)"], "obra A ~45 min en obra (lo normal 18)")
  assert.equal("Tiempos de hoy (GPS)" in A.textoPlanActividad("rec", {}, (id) => id), false)
})
