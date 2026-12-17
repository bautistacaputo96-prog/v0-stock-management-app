// Pruebas de los tiempos reales del GPS en la programación (docs/migracion-loop/tiempos-gps-programacion.md):
// medianas y filtros (lib/gps-viajes.ts), elección de la fuente y paso a los parámetros del planificador
// (lib/viajes.ts), espera en planta y tiempos a mano (lib/planificador.ts). Sin base ni red.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as G from "../gps-viajes.ts"
import * as V from "../viajes.ts"
import * as P from "../planificador.ts"

const CAN = "can", HUD = "hud"
// Por defecto los viajes se reparten en dos días (la obra pide 2 días distintos) y sin camión (no se descarta el primero)
let k = 0
const F = (o = {}) => ({ plant_id_salida: CAN, construction_site_id: "obra1", min_en_planta: 30, min_ida: 24, min_obra: 78, m3: 3, metodo: "directo", fecha: k++ % 2 ? "2026-10-01" : "2026-10-02", ...o })
const veces = (n, f) => Array.from({ length: n }, (_, i) => f(i))
/** La medida de obra sin las muestras (para comparar) */
const sinM = (o) => { const { muestras, ...r } = o; return r }
const MIN = 60_000
const dif = (a, b) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / MIN)
// Canning después de la migración 202610081800: carga 15, lavado 0
const PRM_CAN = { ...P.PARAMETROS_BASE, cargaMin: 15, lavadoMin: 0, aMano: {} }

test("mediana: impar, par, vacía, ignora no numéricos", () => {
  assert.equal(G.mediana([5, 1, 3]), 3)
  assert.equal(G.mediana([4, 1, 3, 2]), 2.5)
  assert.equal(G.mediana([]), null)
  assert.equal(G.mediana([NaN, 2, Infinity, 4]), 3)
})

test("por obra: 3 viajes o más; ida por planta; obra con sus m³ y métodos; filtra absurdos", () => {
  const filas = [
    F({ min_obra: 70, m3: 3 }), F({ min_obra: 78, m3: 3 }), F({ min_obra: 90, m3: 4, min_ida: 26 }),
    F({ min_obra: 6, m3: 8 }), // parada de 6 min: no es una descarga
    F({ min_obra: 300, min_ida: 500 }), // absurdos
    F({ plant_id_salida: HUD, min_ida: 40 }), F({ plant_id_salida: HUD, min_ida: 42, metodo: "bomba" }), // solo 2 desde Hudson
    F({ construction_site_id: "obra2" }), F({ construction_site_id: "obra2" }), // 2 viajes: no alcanza
    F({ construction_site_id: null }),
  ]
  const t = G.calcularTiemposGps(filas, "2026-07-10")
  const o = t.obras.obra1
  assert.deepEqual(o.ida[CAN], { min: 24, viajes: 4 }) // 24, 24, 26, 24 (la de 500 no)
  assert.equal(o.ida[HUD], undefined)
  // obra: 70,78,90 + los 2 de Hudson (78,78) → mediana 78; m³ 3,3,4,3,3 → 3; uno con bomba; por m³ 23,3 26 22,5 26 26 → 26
  assert.deepEqual(sinM(o.obra), { min: 78, viajes: 5, m3: 3, bomba: 1, directo: 4 })
  assert.equal(o.obra.muestras.length, 5)
  assert.equal(t.obras.obra2, undefined)
  assert.equal(t.desde, "2026-07-10")
})

test("obra: el tiempo en obra pide 2 días; la ida de un solo día (3 viajes parecidos) solo le gana al viaje por defecto (30)", () => {
  const unDia = G.calcularTiemposGps(veces(3, () => F({ construction_site_id: "etch", min_ida: 113, min_obra: 31, m3: 8, fecha: "2026-09-20" }))).obras.etch
  assert.deepEqual(unDia.ida, { [CAN]: { min: 113, viajes: 3, unDia: true } })
  assert.equal(unDia.obra, null)
  assert.equal(unDia.m3.m3, 8) // la sugerencia de m³ sale de los remitos, no pide días
  const dosDias = G.calcularTiemposGps([...veces(2, () => F({ construction_site_id: "etch", fecha: "2026-09-20" })), F({ construction_site_id: "etch", fecha: "2026-09-21" })]).obras.etch
  assert.ok(dosDias.ida[CAN] && dosDias.obra)
  assert.equal(dosDias.ida[CAN].unDia, undefined)
  // Un solo día: la obra con el 30 por defecto (o sin número) usa el GPS; con un número cargado a propósito, ese
  const t = { desde: "", obras: { etch: unDia }, plantas: {} }
  const ped = (tt) => ({ ...PED, construction_site_id: "etch", construction_sites: { travel_time_minutes: tt } })
  assert.deepEqual(V.tiemposDelPedido(ped(30), PRM_CAN, t).viaje, { min: 113, fuente: "gps_obra", viajes: 3 })
  assert.equal(V.tiemposDelPedido(ped(null), PRM_CAN, t).viaje.min, 113)
  assert.deepEqual(V.tiemposDelPedido(ped(45), PRM_CAN, t).viaje, { min: 45, fuente: "obra" })
  assert.equal(V.conTiemposGps(ped(45), PRM_CAN, t).viaje_min_gps, null)
  assert.equal(V.conTiemposGps(ped(30), PRM_CAN, t).viaje_min_gps, 113)
  // 3 viajes de un día con uno atípico: quedan 2 parecidos, no alcanzan para un solo día
  const dosParecidos = G.calcularTiemposGps([F({ construction_site_id: "x1", min_ida: 105, fecha: "2026-09-20" }), ...veces(2, () => F({ construction_site_id: "x1", min_ida: 5, fecha: "2026-09-20" }))]).obras.x1
  assert.deepEqual(dosParecidos.ida, {})
})

test("valores típicos: Santa Rita (enfrente de Canning): ida de unos 4 min, no 30 ni 29", () => {
  // 105 min / 53,7 km (fue a otro lado antes), 2,1 (confianza baja), 4,8 y 3,8
  const t = G.valoresTipicos([105.4, 2.1, 4.8, 3.8])
  assert.deepEqual([t.muestras, t.descartadas, t.usar], [3, 1, [false, true, true, true]])
  assert.ok(t.valor >= 3.5 && t.valor <= 5, `ida ${t.valor}`)
  assert.equal(Math.round(G.promedio([105.4, 2.1, 4.8, 3.8])), 29) // lo que daba promediar
  // Los 3 que pasan el filtro de confianza (alta), de 2 días: ida real 4 desde Canning
  const filas = [
    F({ construction_site_id: "sr", min_ida: 105.4, min_obra: 41.6, fecha: "2026-10-20" }),
    F({ construction_site_id: "sr", min_ida: 3.8, min_obra: 6.5, fecha: "2026-10-30" }),
    F({ construction_site_id: "sr", min_ida: 4.8, min_obra: 49, fecha: "2026-10-20" }),
  ]
  const o = G.calcularTiemposGps(filas).obras.sr
  assert.deepEqual(o.ida[CAN], { min: 4, viajes: 3, descartados: 1 })
  const td = V.tiemposDelPedido({ ...PED, construction_site_id: "sr" }, PRM_CAN, { desde: "", obras: { sr: o }, plantas: {} })
  assert.deepEqual([td.viaje.min, td.viaje.fuente], [4, "gps_obra"])
  assert.equal(V.textoFuente(td.viaje), "real GPS · 3 viajes (1 descartado)")
  assert.ok(V.textoTiempos(td).startsWith("viaje 4 (real GPS · 3 viajes (1 descartado))"))
})

test("valores típicos: 10 muestras con 1 atípico (MAD)", () => {
  const xs = [24, 25, 23, 26, 24, 22, 25, 27, 24, 140]
  const t = G.valoresTipicos(xs)
  assert.deepEqual([t.muestras, t.descartadas], [9, 1])
  assert.equal(t.usar[9], false)
  assert.equal(t.valor, 24)
  // Con dispersión normal no se descarta nada
  assert.equal(G.valoresTipicos([20, 35, 28, 40, 22, 31, 25, 38, 30, 27]).descartadas, 0)
  // En las medidas de la planta: el valor sale de los que quedan y se cuenta lo descartado
  const pl = G.calcularTiemposGps(veces(10, (i) => F({ construction_site_id: `p${i}`, min_en_planta: xs[i] }))).plantas[CAN]
  assert.deepEqual(pl.enPlanta, { min: 24, viajes: 10, descartados: 1 })
  assert.equal(V.textoViajesGps(pl.enPlanta), "10 viajes (1 descartado)")
  assert.equal(V.textoViajesGps({ viajes: 12, descartados: 2 }), "12 viajes (2 descartados)")
  assert.equal(V.textoViajesGps({ viajes: 1 }), "1 viaje")
  // Tiempo en obra: los m³ y los métodos salen de los viajes que quedan
  const obra = G.calcularTiemposGps([
    ...veces(9, () => F({ construction_site_id: "c", min_obra: 40, m3: 8 })),
    F({ construction_site_id: "c", min_obra: 230, m3: 8, metodo: "bomba" }),
  ]).obras.c.obra
  assert.deepEqual(sinM(obra), { min: 40, viajes: 10, m3: 8, bomba: 0, directo: 9, descartados: 1 })
  // Los atípicos se buscan dentro de cada grupo de m³: un camión de 2 m³, solo en su grupo, no se compara con los de 8
  const chico = G.calcularTiemposGps([
    ...veces(9, () => F({ construction_site_id: "c", min_obra: 40, m3: 8 })),
    F({ construction_site_id: "c", min_obra: 20, m3: 2, metodo: "bomba" }),
  ]).obras.c.obra
  assert.deepEqual(sinM(chico), { min: 40, viajes: 10, m3: 8, bomba: 1, directo: 9 })
})

test("valores típicos: MAD 0 (casi todos iguales) usa el piso y no descarta lo cercano", () => {
  const t = G.valoresTipicos([20, 20, 20, 20, 20, 20, 22, 60])
  assert.deepEqual(t.usar, [true, true, true, true, true, true, true, false]) // piso 2 min (10 %) × 3 = ±6
  assert.deepEqual([t.valor, t.muestras, t.descartadas], [20, 7, 1])
  const iguales = G.valoresTipicos([5, 5, 5, 5, 5])
  assert.deepEqual([iguales.valor, iguales.descartadas], [5, 0])
  assert.equal(G.valoresTipicos([4, 4, 4, 4, 4, 6.5]).descartadas, 0) // piso de 1 min: ±3
  assert.equal(G.valoresTipicos([4, 4, 4, 4, 4, 8]).descartadas, 1)
})

test("valores típicos: pocas muestras (3 o 4), 1 o 2 y valores no numéricos", () => {
  // 3: el que está a más de 4 veces los otros (parecidos entre sí)
  let t = G.valoresTipicos([3.8, 4.8, 105.4])
  assert.deepEqual([t.muestras, t.descartadas, t.valor], [2, 1, 4.3])
  t = G.valoresTipicos([100, 105, 5]) // también hacia abajo (menos de 1/4)
  assert.deepEqual([t.descartadas, t.valor], [1, 102.5])
  // Sin un atípico claro no se descarta nada
  assert.equal(G.valoresTipicos([1, 10, 100]).descartadas, 0)
  assert.equal(G.valoresTipicos([5, 5, 100, 100]).descartadas, 0)
  assert.equal(G.valoresTipicos([20, 30, 60]).descartadas, 0) // 3 veces: no llega a 4
  assert.equal(G.valoresTipicos([24, 24, 26, 24]).descartadas, 0)
  // 1 o 2: nada
  assert.deepEqual(G.valoresTipicos([5, 100]), { valor: 52.5, muestras: 2, descartadas: 0, usar: [true, true] })
  assert.deepEqual(G.valoresTipicos([]), { valor: null, muestras: 0, descartadas: 0, usar: [] })
  // Los no numéricos no cuentan (ni como muestra ni como descartados)
  t = G.valoresTipicos([null, 3.8, NaN, 4.8, 105.4])
  assert.deepEqual([t.muestras, t.descartadas, t.usar], [2, 1, [false, true, false, true, false]])
  // medianasTramos usa el valor típico
  const tr = G.medianasTramos([105.4, 3.8, 4.8].map((x) => ({ min_ida: x, min_obra: 40, min_vuelta: 5, estado: "completo" })))
  assert.equal(tr.ida, 4)
})

test("obra que el GPS no ve bien (paradas cortas en la mayoría): sin ida ni descarga propias", () => {
  const filas = [...veces(5, () => F({ construction_site_id: "pav", min_obra: 5, min_ida: 40, m3: 8 })), ...veces(3, () => F({ construction_site_id: "pav", min_obra: 15, m3: 8 }))]
  const o = G.calcularTiemposGps(filas).obras.pav
  assert.deepEqual(o.ida, {})
  assert.equal(o.obra, null)
  assert.equal(o.m3.m3, 8)
  const ok = G.calcularTiemposGps([...veces(3, () => F({ construction_site_id: "pav", min_obra: 5 })), ...veces(3, () => F({ construction_site_id: "pav", min_obra: 30 }))]).obras.pav
  assert.equal(ok.obra.min, 30)
})

test("por planta: 10 viajes o más; en planta y descarga por método", () => {
  const filas = [
    ...veces(12, (i) => F({ construction_site_id: `o${i}`, min_en_planta: 25 + i, min_obra: 20 + i, m3: 8 })),
    ...veces(9, (i) => F({ construction_site_id: `b${i}`, metodo: "bomba", min_obra: 40, m3: 8 })),
    F({ min_en_planta: 400 }),
    ...veces(5, () => F({ plant_id_salida: HUD, min_en_planta: 38 })),
  ]
  const t = G.calcularTiemposGps(filas)
  assert.equal(t.plantas[CAN].enPlanta.viajes, 21) // 12 + 9; la de 400 min se descarta
  assert.ok(t.plantas[CAN].directo.viajes >= 10)
  assert.equal(t.plantas[CAN].bomba, null) // 9 viajes con bomba: no alcanza
  assert.equal(t.plantas[HUD].enPlanta, null) // 5 viajes
  // Con 10 con bomba (Canning tiene 18) sí se usa, con su cantidad de viajes
  const b = G.calcularTiemposGps(veces(10, (i) => F({ construction_site_id: `b${i}`, metodo: "bomba", min_obra: 38, m3: 8 }))).plantas[CAN].bomba
  assert.deepEqual([b.min, b.viajes], [38, 10])
})

test("tiempo en planta: sin el primer viaje del día de cada camión ni los que no tienen llegada previa del mismo día", () => {
  const dia = (fecha, mixer, enPlanta) => enPlanta.map((m, i) => F({ mixer_id: mixer, fecha, salida_planta: `${fecha}T${10 + i}:00:00Z`, llegada_planta_previa: `${fecha}T${String(9 + i).padStart(2, "0")}:30:00Z`, min_en_planta: m }))
  const filas = [
    ...dia("2026-10-01", "m1", [66, 25, 24, 26]), // 66 = desde que arrancó el motor
    ...dia("2026-10-01", "m2", [70, 25, 25]),
    ...dia("2026-10-02", "m1", [65, 24, 26, 25]),
    F({ mixer_id: "m3", fecha: "2026-10-02", salida_planta: "2026-10-02T11:00:00Z", llegada_planta_previa: "2026-10-02T10:00:00Z", min_en_planta: 25 }),
    F({ mixer_id: "m3", fecha: "2026-10-02", salida_planta: "2026-10-02T12:00:00Z", llegada_planta_previa: null, min_en_planta: 90 }), // sin llegada previa
    F({ mixer_id: "m3", fecha: "2026-10-02", salida_planta: "2026-10-02T13:00:00Z", llegada_planta_previa: "2026-10-01T22:00:00Z", min_en_planta: 95 }), // de otro día
  ]
  const fuera = G.noCuentaEnPlanta(filas)
  assert.deepEqual(filas.filter((f) => fuera.has(f)).map((f) => f.min_en_planta).sort(), [25, 65, 66, 70, 90, 95].sort())
  const t = G.calcularTiemposGps(filas, "", { ...G.TIEMPOS_GPS, minViajesPlanta: 5 })
  assert.deepEqual(t.plantas[CAN].enPlanta, { min: 25, viajes: 8 }) // sin descartar daría 25,5 con los de 65–95 adentro
})

test("m³ sugeridos: patrón claro (CORDONES) sí; mezclado no; pocos no", () => {
  assert.deepEqual(G.m3Sugerido([3, 3, 4, 2, 3, 3, 4, 3, 3, 2, 4, 4]), { m3: 3, viajes: 12, desde: 2, hasta: 4 })
  assert.equal(G.m3Sugerido([8, 8, 2, 3]), null)
  assert.equal(G.m3Sugerido([3, 3]), null)
  assert.equal(G.m3Sugerido([3.2, 3.4, 3.3]).m3, 3.5)
})

test("fila de la consulta: árido afuera; método del pedido, de la obra o directo; camión y día", () => {
  const base = { plant_id_salida: CAN, construction_site_id: "x", min_en_planta: "30.5", min_ida: "24", min_obra: "78.1" }
  assert.equal(G.filaTiemposDeConsulta({ ...base, dispatches: { quantity_m3: "8", is_test_dispatch: true } }), null)
  const f = G.filaTiemposDeConsulta({ ...base, mixer_id: "m1", fecha: "2026-10-02", salida_planta: "2026-10-02T10:00:00Z", llegada_planta_previa: null, dispatches: { quantity_m3: "3.000", scheduled_dispatches: { metodo_descarga: "bomba" } }, construction_sites: { requires_pump: false } })
  assert.deepEqual(f, { plant_id_salida: CAN, construction_site_id: "x", min_en_planta: 30.5, min_ida: 24, min_obra: 78.1, m3: 3, metodo: "bomba", mixer_id: "m1", fecha: "2026-10-02", salida_planta: "2026-10-02T10:00:00Z", llegada_planta_previa: null })
  assert.equal(G.filaTiemposDeConsulta({ ...base, dispatches: null, construction_sites: { requires_pump: true } }).metodo, "bomba")
  assert.equal(G.filaTiemposDeConsulta({ ...base, dispatches: { quantity_m3: 8 } }).llegada_planta_previa, undefined)
})

const sbFalso = (rango) => ({ from: () => { const q = { select: () => q, eq: () => q, in: () => q, gte: () => q, lt: () => q, order: () => q, range: rango }; return q } })

test("cargarTiemposGps: pagina, filtra, guarda 10 min; null sin guardar si falla, tarda o viene vacía", async () => {
  let llamadas = 0, filtros = []
  const fila = (i, fecha) => ({ plant_id_salida: CAN, construction_site_id: "o", min_en_planta: 30, min_ida: 20, min_obra: 40, fecha, dispatches: { quantity_m3: 8 }, construction_sites: null, i })
  let columnasViejas = null
  const sb = {
    from: () => {
      // Recientes: 1500 filas (dos páginas, la primera con la cuenta); viejas (lt): 5 filas de abril con solo la ida
      let viejas = false, cols = "", contar = false
      const q = { select: (c, o) => (cols = c, contar = !!o?.count, q), eq: (c, v) => (filtros.push([c, v]), q), in: (c, v) => (filtros.push([c, v]), q), gte: (c, v) => (filtros.push([c, v]), q),
        lt: (c, v) => (filtros.push(["lt", c, v]), viejas = true, columnasViejas = cols, q), order: () => q,
        range: (a, b) => {
          llamadas++
          if (viejas) return Promise.resolve({ data: veces(5, (k) => ({ plant_id_salida: CAN, construction_site_id: "vieja", min_ida: 7, min_obra: 30, fecha: k % 2 ? "2026-04-20" : "2026-04-21" })), error: null, count: 5 })
          return Promise.resolve({ data: veces(Math.max(0, Math.min(b, 1499) - a + 1), (k) => fila(a + k, "2026-10-01")), error: null, count: contar ? 1500 : null })
        } }
      return q
    },
  }
  const t = await G.cargarTiemposGps(sb, { refrescar: true, hoy: "2026-10-08" })
  assert.equal(llamadas, 3) // recientes: 1500 filas en dos páginas (la segunda en paralelo); viejas: una
  assert.equal(t.plantas[CAN].enPlanta.viajes, 1500) // las viejas no cuentan para la planta
  assert.deepEqual(t.obras.vieja.ida[CAN], { min: 7, viajes: 5 }) // pero sí para la ida
  assert.equal(t.obras.vieja.obra, null)
  assert.equal(t.desde, "2026-07-10")
  assert.equal(t.desdeIda, "2025-10-08") // se lee un año para la ida por obra
  assert.deepEqual(filtros.slice(0, 3), [["estado", "completo"], ["confianza", ["alta", "media"]], ["fecha", "2026-07-10"]])
  assert.ok(filtros.some((f) => f[0] === "fecha" && f[1] === "2025-10-08") && filtros.some((f) => f[0] === "lt" && f[2] === "2026-07-10"))
  assert.equal(columnasViejas, "fecha, plant_id_salida, construction_site_id, min_ida, min_obra, dispatches(is_test_dispatch)") // liviana
  await G.cargarTiemposGps(sb)
  assert.equal(llamadas, 3) // de la caché
  assert.equal(await G.cargarTiemposGps(sbFalso(() => Promise.resolve({ data: null, error: { message: "no existe viajes_gps" } })), { refrescar: true }), null)
  // Lectura vacía (RLS sin permiso): null y no queda en caché
  let vacias = 0
  const vacio = sbFalso(() => { vacias++; return Promise.resolve({ data: [], error: null }) })
  assert.equal(await G.cargarTiemposGps(vacio, { refrescar: true }), null)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(await G.cargarTiemposGps(vacio), null)
  assert.equal(vacias, 4) // dos lecturas (las dos consultas cada vez): la vacía no quedó en caché
  // Demora: a los esperaMs sigue con null
  const t0 = Date.now()
  assert.equal(await G.cargarTiemposGps(sbFalso(() => new Promise(() => {})), { refrescar: true, esperaMs: 50 }), null)
  assert.ok(Date.now() - t0 < 1000)
  assert.equal(G.TIEMPOS_GPS.esperaLecturaMs, 3000)
})

// ── Spec 2026-12-17 (gps-hoy), 9.1: la lectura lenta no se tira (D1) y la consulta más liviana (D2) ──
/** Un Supabase falso que cuenta las consultas: `n` filas recientes (de a páginas de 1000), sin viejas; `demora` ms */
function sbContado(n, { demora = 0 } = {}) {
  const c = { consultas: 0, conCuenta: [], rangos: [] }
  const fila = (i) => ({ plant_id_salida: CAN, construction_site_id: "o", min_en_planta: 30, min_ida: 20, min_obra: 40, fecha: i % 2 ? "2026-10-01" : "2026-10-02", dispatches: { quantity_m3: 8 }, construction_sites: null })
  c.sb = {
    from: () => {
      let viejas = false, contar = false
      const q = { select: (_c, o) => (contar = !!o?.count, q), eq: () => q, in: () => q, gte: () => q, lt: () => (viejas = true, q), order: () => q,
        range: (a, b) => {
          c.consultas++
          if (!viejas) { c.conCuenta.push(contar); c.rangos.push([a, b]) }
          const r = viejas ? { data: [], error: null, count: contar ? 0 : null } : { data: veces(Math.max(0, Math.min(b, n - 1) - a + 1), (k) => fila(a + k)), error: null, count: contar ? n : null }
          return new Promise((ok) => setTimeout(() => ok(r), demora))
        } }
      return q
    },
  }
  return c
}

test("9.1 cargarTiemposGps: la lectura lenta sigue y queda en la caché; la siguiente llamada no vuelve a consultar", async () => {
  const c = sbContado(40, { demora: 80 })
  assert.equal(await G.cargarTiemposGps(c.sb, { refrescar: true, hoy: "2026-10-08", esperaMs: 10 }), null) // la carrera
  const antes = c.consultas
  await new Promise((r) => setTimeout(r, 150)) // la lectura termina en segundo plano
  const t = await G.cargarTiemposGps(c.sb, { hoy: "2026-10-08" })
  assert.ok(t && t.plantas[CAN].enPlanta, "llegó tarde pero quedó guardada")
  assert.equal(c.consultas, antes) // sin consultar de nuevo
})

test("9.1 cargarTiemposGps: dos llamadas a la vez hacen una sola lectura; esperarTiemposGps devuelve los tiempos", async () => {
  const c = sbContado(40, { demora: 60 })
  const a = G.cargarTiemposGps(c.sb, { refrescar: true, hoy: "2026-10-08", esperaMs: 5 })
  const b = G.esperarTiemposGps(c.sb, { maxMs: 2000, hoy: "2026-10-08" })
  assert.equal(await a, null)
  const t = await b
  assert.ok(t && t.plantas[CAN].enPlanta)
  assert.equal(c.consultas, 2) // una lectura: recientes y viejas, una vez cada una
  assert.equal(G.TIEMPOS_GPS.esperaTiemposMs, 25_000)
  assert.equal(G.TIEMPOS_GPS.esperaServidorMs, 10_000)
  // Refrescar hace una lectura nueva aunque haya caché
  const t2 = await G.esperarTiemposGps(c.sb, { maxMs: 2000, refrescar: true, hoy: "2026-10-08" })
  assert.ok(t2)
  assert.equal(c.consultas, 4)
})

test("M2: una lectura en vuelo de más de 60 s se da por colgada y la próxima llamada lee de nuevo", async () => {
  const real = Date.now
  let corrido = 0
  Date.now = () => real() + corrido
  try {
    let consultas = 0
    const colgada = sbFalso(() => { consultas++; return new Promise(() => {}) })
    assert.equal(await G.cargarTiemposGps(colgada, { refrescar: true, hoy: "2026-10-08", esperaMs: 5 }), null)
    const antes = consultas
    await G.cargarTiemposGps(colgada, { hoy: "2026-10-08", esperaMs: 5 }) // a los pocos ms: reutiliza la que está en vuelo
    assert.equal(consultas, antes)
    corrido = 61_000
    await G.cargarTiemposGps(colgada, { hoy: "2026-10-08", esperaMs: 5 }) // más de 60 s: lee de nuevo
    assert.equal(consultas, 2 * antes)
  } finally {
    Date.now = real
  }
})

test("9.1 consulta liviana: con menos de 1000 filas no se pide la cuenta; con 1000 justas se pide el resto; mismo resultado", async () => {
  const chica = sbContado(500)
  const t = await G.cargarTiemposGps(chica.sb, { refrescar: true, hoy: "2026-10-08" })
  assert.deepEqual(chica.conCuenta, [false]) // una sola página, sin count
  const justa = sbContado(1000)
  await G.cargarTiemposGps(justa.sb, { refrescar: true, hoy: "2026-10-08" })
  assert.deepEqual(justa.conCuenta, [false, true]) // llena: se pide el resto, con la cuenta
  assert.deepEqual(justa.rangos, [[0, 999], [1000, 1999]])
  const grande = sbContado(2500)
  const tg = await G.cargarTiemposGps(grande.sb, { refrescar: true, hoy: "2026-10-08" })
  assert.deepEqual(grande.conCuenta, [false, true, false])
  assert.deepEqual(grande.rangos, [[0, 999], [1000, 1999], [2000, 2999]])
  assert.equal(tg.plantas[CAN].enPlanta.viajes, 2500)
  // El mismo TiemposGps que el cálculo directo sobre las mismas filas
  const filas = veces(500, (i) => G.filaTiemposDeConsulta({ plant_id_salida: CAN, construction_site_id: "o", min_en_planta: 30, min_ida: 20, min_obra: 40, fecha: i % 2 ? "2026-10-01" : "2026-10-02", dispatches: { quantity_m3: 8 }, construction_sites: null }))
  const directo = G.calcularTiemposGps(filas, "2026-07-10", G.TIEMPOS_GPS, "2025-10-08")
  assert.deepEqual(JSON.parse(JSON.stringify(t)), JSON.parse(JSON.stringify(directo)))
})

test("descarga para el motor desde el tiempo en obra (sin contar el lavado dos veces) y espera en planta", () => {
  // Medida sin muestras: el tiempo típico, sin escalar; el motor la recibe "por 8 m³" y la reparte por m³, así que
  // el camión de 3 m³ recibe 78 − lavado
  assert.equal(V.descarga8DeObra({ min: 78, viajes: 5, m3: 3 }, 3, 1), 205) // (78 − 1) × 8 / 3
  assert.equal(V.descarga8DeObra({ min: 78, viajes: 5, m3: 3 }, 3, 0), 208) // lavado 0
  assert.equal(V.descarga8DeObra({ min: 41, viajes: 5, m3: 8 }, 8, 10), 31)
  assert.equal(V.descarga8DeObra({ min: 6, viajes: 5, m3: 8 }, 8, 10), 5) // mínimo 5
  assert.equal(V.esperaDePlanta(25, 15), 10)
  assert.equal(V.esperaDePlanta(8, 10), 0)
})

const TIEMPOS = G.calcularTiemposGps([
  ...veces(12, (i) => F({ min_obra: 78, m3: [3, 3, 4, 2][i % 4], min_ida: 24, min_en_planta: 25 })), // CORDONES desde Canning
  ...veces(20, (i) => F({ construction_site_id: `com${i % 2}`, min_en_planta: 25, min_obra: 30, m3: 8, min_ida: 22 })),
  ...veces(3, () => F({ construction_site_id: "huella", min_obra: 78, m3: 2, min_ida: 2, min_en_planta: 25 })), // La huella
])

test("parámetros con el GPS: descarga directa y espera reales; sin datos, los mismos", () => {
  const p = V.parametrosConGps(PRM_CAN, CAN, TIEMPOS)
  assert.equal(p.esperaPlantaMin, 25 - 15)
  assert.equal(p.cargaMin, 15) // la boca sigue ocupada solo la carga
  assert.equal(p.descargaDirectaMin, V.descarga8DeObra(TIEMPOS.plantas[CAN].directo, 8, 0))
  assert.equal(p.descargaBombaMin, PRM_CAN.descargaBombaMin) // sin viajes con bomba: la de la planta
  assert.equal(V.parametrosConGps(PRM_CAN, HUD, TIEMPOS), PRM_CAN)
  assert.equal(V.parametrosConGps(PRM_CAN, CAN, null), PRM_CAN)
})

test("tiempos de la planta corregidos a mano: le ganan al GPS hasta volver a automático", () => {
  const conMano = { ...PRM_CAN, aMano: { esperaPlantaMin: 12, descargaDirectaMin: 35 } }
  const p = V.parametrosConGps(conMano, CAN, TIEMPOS)
  assert.deepEqual([p.esperaPlantaMin, p.descargaDirectaMin, p.descargaBombaMin], [12, 35, PRM_CAN.descargaBombaMin])
  assert.equal(V.parametrosConGps(conMano, HUD, null).descargaDirectaMin, 35) // sin GPS también
  const td = V.tiemposDelPedido({ ...PED, construction_site_id: "nueva" }, conMano, TIEMPOS)
  assert.deepEqual([td.descarga.min, td.descarga.fuente, td.enPlanta.min, td.enPlanta.fuente], [35, "planta_a_mano", 27, "planta_a_mano"])
  assert.equal(V.textoFuente(td.descarga), "cargado a mano en la planta")
  // Volver a automático = sacar la clave
  assert.equal(V.parametrosConGps({ ...PRM_CAN, aMano: {} }, CAN, TIEMPOS).descargaDirectaMin, V.parametrosConGps(PRM_CAN, CAN, TIEMPOS).descargaDirectaMin)
  // Columna plants.tiempos_a_mano ↔ parámetros
  assert.deepEqual(P.tiemposAManoDe({ espera_planta_min: 0, descarga_directa_min: 29.4, descarga_bomba_min: 0, otra: 3 }), { esperaPlantaMin: 0, descargaDirectaMin: 29 })
  assert.deepEqual(P.tiemposAManoAColumna({ esperaPlantaMin: 0, descargaBombaMin: 37 }), { espera_planta_min: 0, descarga_bomba_min: 37 })
  const pl = { t_carga_min: 15, t_lavado_min: 0, tiempos_a_mano: { descarga_directa_min: 30 } }
  assert.deepEqual(P.parametrosDePlanta(pl).aMano, { descargaDirectaMin: 30 })
  assert.equal(P.parametrosDePlanta(pl).lavadoMin, 0) // lavado 0 se respeta (no vuelve al 10 de referencia)
  assert.deepEqual(P.columnasDePlanta(P.parametrosDePlanta(pl)).tiempos_a_mano, { descarga_directa_min: 30 })
  // Sin la columna (migración sin aplicar) no se manda
  assert.equal("tiempos_a_mano" in P.columnasDePlanta(P.parametrosDePlanta({ t_carga_min: 15 })), false)
})

const PED = { id: "P", plant_id: CAN, construction_site_id: "obra1", quantity_m3: 12, dispatched_m3: 0, scheduled_arrival_time: new Date(2026, 9, 9, 8, 0).toISOString(), metodo_descarga: "directo", m3_por_viaje: 3, construction_sites: { travel_time_minutes: 30 } }

test("elección de la fuente: pedido > real de la obra > planta > obra / referencia", () => {
  let td = V.tiemposDelPedido(PED, PRM_CAN, TIEMPOS)
  assert.deepEqual(td.viaje, { min: 24, fuente: "gps_obra", viajes: 12 })
  assert.equal(td.descarga.fuente, "gps_obra")
  assert.equal(td.descarga.min, 208)
  assert.equal(td.enPlanta.fuente, "gps_planta")
  assert.deepEqual([td.enPlanta.min, td.enPlanta.carga, td.enPlanta.espera], [25, 15, 10])
  assert.equal(V.textoFuente(td.viaje), "real GPS · 12 viajes")
  assert.equal(V.textoDescargaObra(td), "En esta obra: ≈ 78 min por camión de 3 m³ · 12 viajes")
  assert.deepEqual(td.descarga.porCamion, { min: 78, m3: 3 })
  assert.ok(V.textoTiempos(td).includes("descarga 78 por camión de 3 m³ (real GPS · 12 viajes)"))
  // A mano gana siempre
  td = V.tiemposDelPedido({ ...PED, viaje_min: 35, descarga_min: 60 }, PRM_CAN, TIEMPOS)
  assert.deepEqual([td.viaje.min, td.viaje.fuente, td.descarga.min, td.descarga.fuente], [35, "pedido", 60, "a_mano"])
  assert.equal(V.textoFuente(td.descarga), "cargado a mano")
  // Obra sin datos: la planta (real) y el viaje de la obra
  td = V.tiemposDelPedido({ ...PED, construction_site_id: "nueva" }, PRM_CAN, TIEMPOS)
  assert.equal(td.descarga.fuente, "gps_planta")
  assert.ok(V.textoFuente(td.descarga).startsWith("promedio de la planta · "))
  assert.deepEqual(td.viaje, { min: 30, fuente: "obra" })
  // Sin GPS: todo como antes
  td = V.tiemposDelPedido({ ...PED, construction_sites: null }, PRM_CAN, null)
  assert.deepEqual([td.viaje, td.descarga.fuente, td.descarga.min, td.enPlanta.fuente], [{ min: 30, fuente: "referencia" }, "planta", 25, "planta"])
  // Con bomba y sin viajes con bomba en la planta: la de la planta
  assert.equal(V.tiemposDelPedido({ ...PED, construction_site_id: "nueva", metodo_descarga: "bomba" }, PRM_CAN, TIEMPOS).descarga.fuente, "planta")
})

test("descarga de la obra solo con m³ por camión parecidos (±1,5): La huella y CORDONES con 8 m³", () => {
  const prm = V.parametrosConGps(PRM_CAN, CAN, TIEMPOS)
  // La huella: 78 min con 2 m³ → 312 por 8 m³. Con 8 m³ por camión no se usa: la de la planta
  const huella8 = { ...PED, construction_site_id: "huella", m3_por_viaje: 8 }
  assert.equal(V.conTiemposGps(huella8, prm, TIEMPOS).descarga_min_gps, null)
  let td = V.tiemposDelPedido(huella8, PRM_CAN, TIEMPOS)
  assert.equal(td.descarga.fuente, "gps_planta")
  assert.equal(td.descarga.min, prm.descargaDirectaMin)
  assert.deepEqual(td.descarga.obraNoAplica, { m3Obra: 2, m3Pedido: 8 })
  assert.equal(V.textoDescargaObra(td), "Esta obra suele llevar 2 m³; con 8 m³ por camión se usan los tiempos de la planta")
  const vs = V.generarViajes(V.conTiemposGps({ ...huella8, quantity_m3: 8 }, prm, TIEMPOS), prm)
  assert.equal(dif(vs[0].hora_llegada, vs[0].hora_fin_descarga), prm.descargaDirectaMin) // no 312
  // Con 2 m³ (o hasta 3,5) sí: cada camión 78 min
  const huella2 = { ...huella8, m3_por_viaje: 2, quantity_m3: 4 }
  assert.equal(V.conTiemposGps(huella2, prm, TIEMPOS).descarga_min_gps, 312)
  assert.equal(V.tiemposDelPedido({ ...huella8, m3_por_viaje: 3.5 }, PRM_CAN, TIEMPOS).descarga.fuente, "gps_obra")
  assert.equal(V.tiemposDelPedido({ ...huella8, m3_por_viaje: 3.6 }, PRM_CAN, TIEMPOS).descarga.fuente, "gps_planta")
  const v2 = V.generarViajes(V.conTiemposGps(huella2, prm, TIEMPOS), prm)
  assert.equal(dif(v2[0].hora_llegada, v2[0].hora_fin_descarga), 78)
  // CORDONES con 8 m³: planta + aviso
  td = V.tiemposDelPedido({ ...PED, m3_por_viaje: 8 }, PRM_CAN, TIEMPOS)
  assert.equal(V.textoDescargaObra(td), "Esta obra suele llevar 3 m³; con 8 m³ por camión se usan los tiempos de la planta")
})

test("el tiempo de obra avisa si mezcla bomba y directo", () => {
  assert.equal(V.textoMezclaMetodos({ min: 40, viajes: 5, m3: 8, bomba: 2, directo: 3 }), "mezcla viajes con bomba (2) y directos (3)")
  assert.equal(V.textoMezclaMetodos({ min: 40, viajes: 5, m3: 8, bomba: 0, directo: 5 }), null)
  const t = G.calcularTiemposGps([...veces(3, () => F({ construction_site_id: "mix", m3: 8, min_obra: 40 })), F({ construction_site_id: "mix", m3: 8, min_obra: 40, metodo: "bomba" })])
  const td = V.tiemposDelPedido({ ...PED, construction_site_id: "mix", m3_por_viaje: 8 }, PRM_CAN, t)
  assert.equal(V.textoDescargaObra(td), "En esta obra: ≈ 40 min por camión de 8 m³ · 4 viajes · mezcla viajes con bomba (1) y directos (3)") // todos de 8 m³: sin "(pocos con…)"
})

test("m³ sugeridos solo si difieren de los del pedido", () => {
  const td = V.tiemposDelPedido(PED, PRM_CAN, TIEMPOS)
  assert.equal(V.m3ParaSugerir(td, 3), null)
  assert.equal(V.m3ParaSugerir(td, 8).m3, 3)
  assert.equal(V.m3ParaSugerir(td, null).m3, 3) // vacío = 8
})

test("viajes de CORDONES con los tiempos reales y lavado 0: 4 × 3 m³, 78 min en obra, uno cada 78", () => {
  const prm = V.parametrosConGps(PRM_CAN, CAN, TIEMPOS)
  const ped = V.conTiemposGps(PED, prm, TIEMPOS)
  assert.equal(V.viajeMinDe(ped), 24)
  assert.equal(V.descarga8De(ped, prm), 208)
  const vs = V.generarViajes(ped, prm)
  assert.deepEqual(vs.map((v) => v.m3), [3, 3, 3, 3])
  for (const v of vs) {
    assert.equal(dif(v.hora_llegada, v.hora_fin_descarga), 78) // lavado 0: todo el tiempo en obra es descarga
    assert.equal(dif(v.hora_fin_descarga, v.hora_vuelta), 24) // sale de obra apenas termina
    assert.equal(dif(v.hora_salida, v.hora_llegada), 24)
    assert.equal(dif(v.hora_carga, v.hora_salida), 15)
  }
  assert.equal(dif(vs[0].hora_llegada, vs[1].hora_llegada), 78)
  // Lo del pedido gana: viaje 35 y descarga 25 por 8 m³
  const amano = V.generarViajes(V.conTiemposGps({ ...PED, viaje_min: 35, descarga_min: 25 }, prm, TIEMPOS), prm)
  assert.equal(dif(amano[0].hora_salida, amano[0].hora_llegada), 35)
  assert.equal(dif(amano[0].hora_llegada, amano[0].hora_fin_descarga), 9) // 25 × 3 / 8
})

test("explicarFlota con el tiempo en planta real; sin GPS el texto de siempre; camión / camiones", () => {
  const prm = V.parametrosConGps(PRM_CAN, CAN, TIEMPOS)
  const f = V.explicarFlota(V.conTiemposGps(PED, prm, TIEMPOS), prm, 4)
  assert.equal(f.espera, 10)
  assert.equal(f.ciclo, 15 + 10 + 24 + 78 + 0 + 24)
  assert.equal(f.texto, "Ciclo: en planta 25 (carga 15 + espera 10) + ida 24 + descarga 78 (3 m³) + lavado 0 + vuelta 24 = 151 min · un camión cada 78 min → para no cortar el hormigonado hacen falta 2 camiones")
  const sin = V.explicarFlota({ ...PED, m3_por_viaje: null, construction_sites: { travel_time_minutes: 25 }, metodo_descarga: "bomba" }, P.PARAMETROS_BASE, 5)
  assert.equal(sin.texto, "Ciclo: carga 10 + ida 25 + descarga 15 + lavado 10 + vuelta 25 = 85 min · un camión cada 15 min → para no cortar el hormigonado hacen falta 5 camiones")
  assert.ok(V.explicarFlota({ ...PED, m3_por_viaje: null }, P.PARAMETROS_BASE, 1).texto.endsWith("para no cortar el hormigonado hace falta 1 camión"))
})

test("planificador: espera 0 = sin espera (300 días al azar); lavado 0 funciona", () => {
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let k = 0; k < 300; k++) {
    const ps = veces(1 + Math.floor(rnd() * 5), (i) => ({ id: "p" + i, cliente: "", obra: "", m3: Math.round(rnd() * 50) + 1, llegada: 420 + Math.floor(rnd() * 500), viajeMin: 10 + Math.floor(rnd() * 50), conBomba: rnd() > 0.5 }))
    const cs = veces(1 + Math.floor(rnd() * 5), (i) => ({ id: "c" + i, patente: "c" + i, capacidad: 8 }))
    const oc = rnd() > 0.5 ? [{ camionId: "c0", desde: 500, hasta: 600 }] : []
    assert.equal(JSON.stringify(P.planificar(ps, cs, { ...P.PARAMETROS_BASE, esperaPlantaMin: 0 }, oc)), JSON.stringify(P.planificar(ps, cs, P.PARAMETROS_BASE, oc)))
  }
  const l0 = P.planificar([{ id: "a", cliente: "", obra: "", m3: 16, llegada: 480, viajeMin: 20, conBomba: true }], [{ id: "c", patente: "c", capacidad: 8 }], { ...P.PARAMETROS_BASE, lavadoMin: 0 })
  assert.equal(l0.viajes[0].salidaObra, l0.viajes[0].finDescarga)
  assert.equal(l0.pedidos[0].cicloMin, 10 + 20 + 15 + 0 + 20)
})

test("planificador: con espera el camión no vuelve a cargar antes, pero la boca no se ocupa", () => {
  const prm = { ...P.PARAMETROS_BASE, esperaPlantaMin: 20 }
  const uno = P.planificar([{ id: "a", cliente: "", obra: "", m3: 16, llegada: 480, viajeMin: 20, conBomba: true }], [{ id: "c", patente: "c", capacidad: 8 }], prm)
  assert.equal(uno.viajes[1].inicioCarga - uno.viajes[0].vuelta, 20)
  assert.equal(uno.pedidos[0].cicloMin, 10 + 20 + 20 + 15 + 10 + 20)
  const dos = P.planificar([{ id: "a", cliente: "", obra: "", m3: 16, llegada: 480, viajeMin: 20, conBomba: true }], [{ id: "c1", patente: "c1", capacidad: 8 }, { id: "c2", patente: "c2", capacidad: 8 }], prm)
  assert.equal(dos.viajes[1].inicioCarga - dos.viajes[0].inicioCarga, 15)
  assert.notEqual(dos.viajes[0].camionId, dos.viajes[1].camionId)
  const oc = P.planificar([{ id: "a", cliente: "", obra: "", m3: 8, llegada: 480, viajeMin: 20, conBomba: true }], [{ id: "c", patente: "c", capacidad: 8 }], prm, [{ camionId: "c", desde: 400, hasta: 450 }])
  assert.ok(oc.viajes[0].inicioCarga >= 470, String(oc.viajes[0].inicioCarga))
})

test("ida por obra con 365 días: los viajes viejos cuentan solo para la ida; obra, descarga y planta siguen en 90", () => {
  const desde = "2026-08-07" // 90 días antes del 05/11/2026
  const viejos = [
    F({ construction_site_id: "sr", min_ida: 105.4, min_obra: 41.6, m3: 8, fecha: "2026-04-20" }),
    F({ construction_site_id: "sr", min_ida: 3.8, min_obra: 16, m3: 8, fecha: "2026-04-30" }),
    F({ construction_site_id: "sr", min_ida: 4.8, min_obra: 49, m3: 8, fecha: "2026-04-20" }),
  ]
  const recientes = veces(10, (i) => F({ construction_site_id: `n${i}`, min_obra: 30, m3: 8, min_en_planta: 25, fecha: "2026-10-01" }))
  const t = G.calcularTiemposGps([...viejos, ...recientes], desde)
  assert.deepEqual(t.obras.sr.ida[CAN], { min: 4, viajes: 3, descartados: 1 }) // Santa Rita: viajes de abril
  assert.equal(t.obras.sr.obra, null) // el tiempo en obra no usa los de abril
  assert.equal(t.obras.sr.m3, null)
  assert.equal(t.plantas[CAN].enPlanta.viajes, 10) // la planta tampoco
  assert.equal(t.plantas[CAN].directo.viajes, 10)
  // Sin `desde` (pruebas viejas) cuenta todo, como antes
  assert.equal(G.calcularTiemposGps([...viejos, ...recientes]).plantas[CAN].directo.viajes, 13)
})

test("descarga para un camión de X m³: 5 viajes o más con m³ parecidos (±1,5), si no todos sin escalar", () => {
  // Hudson con bomba: tiene parte fija (posicionarse, armar la bomba, lavar). 6 camiones de 8 m³ a 45 min y
  // 6 chicos de 3 m³ a 35 min (con minutos por m³ en proporción, los chicos daban 93 por 8 m³)
  const pl = G.calcularTiemposGps([
    ...veces(6, (i) => F({ construction_site_id: `a${i}`, metodo: "bomba", m3: 8, min_obra: 45 })),
    ...veces(6, (i) => F({ construction_site_id: `b${i}`, metodo: "bomba", m3: 3, min_obra: 35 })),
  ]).plantas[CAN].bomba
  assert.deepEqual(G.descargaParaM3(pl, 8), { min: 45, m3: 8, viajes: 6, parecidos: true })
  assert.deepEqual(G.descargaParaM3(pl, 3), { min: 35, m3: 3, viajes: 6, parecidos: true })
  assert.equal(G.descargaParaM3(pl, 7).viajes, 6) // ±1,5: de 5,5 a 8,5 → los de 8
  // 6 m³: ninguno a ±1,5 (los de 8 están a 2) → todos, sin escalar: el típico de los 12 (mediana 40)
  assert.deepEqual(G.descargaParaM3(pl, 6), { min: 40, m3: 6, viajes: 12, parecidos: false, otrosM3: true })
  // Parámetros de la planta (camión de 8 m³) y un pedido de 3 m³ con bomba en una obra sin datos
  assert.equal(V.parametrosConGps(PRM_CAN, CAN, { desde: "", obras: {}, plantas: { [CAN]: { enPlanta: null, directo: null, bomba: pl } } }).descargaBombaMin, 45)
  const t = { desde: "", obras: {}, plantas: { [CAN]: { enPlanta: null, directo: null, bomba: pl } } }
  const ped3 = { ...PED, construction_site_id: "nueva", metodo_descarga: "bomba", m3_por_viaje: 3 }
  const td = V.tiemposDelPedido(ped3, PRM_CAN, t)
  assert.deepEqual([td.descarga.fuente, td.descarga.porCamion, td.descarga.viajes], ["gps_planta", { min: 35, m3: 3 }, 6])
  const prm = V.parametrosConGps(PRM_CAN, CAN, t)
  const conG = V.conTiemposGps(ped3, prm, t)
  assert.equal(V.descargaDe(conG, 3, prm), 35) // el motor le da 35 al camión de 3 m³ (antes: 45 × 3 / 8 = 17)
  // Con 8 m³ por camión va por los parámetros de la planta (sin descarga propia)
  assert.equal(V.conTiemposGps({ ...ped3, m3_por_viaje: 8 }, prm, t).descarga_min_gps, null)
  assert.equal(V.descargaDe({ ...ped3, m3_por_viaje: 8 }, 8, prm), 45)
  // Lo corregido a mano en la planta sigue ganando, también para otros m³
  const mano = { ...PRM_CAN, aMano: { descargaBombaMin: 20 } }
  assert.equal(V.conTiemposGps(ped3, V.parametrosConGps(mano, CAN, t), t).descarga_min_gps, null)
  assert.equal(V.tiemposDelPedido(ped3, mano, t).descarga.fuente, "planta_a_mano")
  // Pocos viajes parecidos (4 de 6 m³): todos los de la obra, sin escalar
  const obra = G.calcularTiemposGps([
    ...veces(4, () => F({ construction_site_id: "o", m3: 6, min_obra: 50 })),
    ...veces(3, () => F({ construction_site_id: "o", m3: 3, min_obra: 30 })),
  ]).obras.o.obra
  // típico de los 7 (los atípicos se buscan por grupo de m³: ni los de 6 ni los de 3 se descartan); hay viajes de otros m³
  assert.deepEqual(G.descargaParaM3(obra, 6), { min: 50, m3: 6, viajes: 7, parecidos: false, otrosM3: true })
  // Los atípicos se buscan dentro de los parecidos
  const conAtipico = G.calcularTiemposGps([...veces(9, (i) => F({ construction_site_id: `c${i}`, m3: 8, min_obra: 40 })), F({ construction_site_id: "z", m3: 8, min_obra: 200 })]).plantas[CAN].directo
  assert.deepEqual(G.descargaParaM3(conAtipico, 8), { min: 40, m3: 8, viajes: 10, descartados: 1, parecidos: true })
  assert.equal(V.textoViajesGps(G.descargaParaM3(conAtipico, 8)), "10 viajes (1 descartado)")
})

test("días: se cuentan en los viajes válidos, antes de descartar atípicos (Educacion popular, Camino real)", () => {
  // Educacion popular: 16 viajes del 07/08 (19–38 min) y 3 atípicos de otros días (64, 84, 81): sigue con descarga propia
  const ed = [...[24.7, 18.8, 32.3, 30.4, 23.5, 26.5, 28.8, 27.6, 25.7, 28.2, 19.6, 28.5, 29.8, 21.6, 38.4, 19.5].map((m) => F({ construction_site_id: "ed", m3: 8, min_obra: m, fecha: "2026-08-07" })),
    F({ construction_site_id: "ed", m3: 8, min_obra: 64.3, fecha: "2026-08-08" }), F({ construction_site_id: "ed", m3: 8, min_obra: 84.4, fecha: "2026-08-08" }), F({ construction_site_id: "ed", m3: 8, min_obra: 81.1, fecha: "2026-08-14" })]
  const o = G.calcularTiemposGps(ed).obras.ed.obra
  assert.ok(o, "Educacion popular tiene descarga propia")
  assert.deepEqual([o.min, o.viajes, o.descartados], [27, 19, 3])
  // Camino real: 7 viajes del 07/09 y uno del 26/10
  const cr = [...[22.8, 25.4, 49.9, 16.6, 22.5, 27.5, 31.8].map((m) => F({ construction_site_id: "cr", m3: 8, min_obra: m, fecha: "2026-09-07" })), F({ construction_site_id: "cr", m3: 2, min_obra: 27.7, fecha: "2026-10-26" })]
  assert.ok(G.calcularTiemposGps(cr).obras.cr.obra, "Camino real tiene descarga propia")
  // Todos de un día sigue sin alcanzar
  assert.equal(G.calcularTiemposGps(veces(5, () => F({ construction_site_id: "u", fecha: "2026-09-07" }))).obras.u.obra, null)
  // Lo mismo para la ida: 2 días entre los válidos alcanzan aunque el del otro día sea atípico
  const ida = G.calcularTiemposGps([...veces(4, () => F({ construction_site_id: "i", min_ida: 10, fecha: "2026-09-07" })), F({ construction_site_id: "i", min_ida: 90, fecha: "2026-09-08" })]).obras.i.ida[CAN]
  assert.deepEqual(ida, { min: 10, viajes: 5, descartados: 1 })
})

test("obra con dos tamaños de camión: el pedido de 3 m³ usa los 3 m³ de la obra (atípicos por grupo)", () => {
  const filas = [
    ...[44, 45, 46, 45, 47, 43].map((m) => F({ construction_site_id: "dos", m3: 8, min_obra: m })),
    ...[24, 25, 26, 25, 23].map((m) => F({ construction_site_id: "dos", m3: 3, min_obra: m })),
  ]
  const t = G.calcularTiemposGps(filas)
  const o = t.obras.dos.obra
  assert.equal(o.m3, 8) // los m³ típicos son los de 8
  assert.equal(o.descartados, undefined) // mezclando todos, los de 25 habrían quedado como atípicos
  const ped3 = { ...PED, construction_site_id: "dos", m3_por_viaje: 3 }
  const td = V.tiemposDelPedido(ped3, PRM_CAN, t)
  assert.deepEqual([td.descarga.fuente, td.descarga.porCamion, td.descarga.viajes, td.descarga.obraNoAplica], ["gps_obra", { min: 25, m3: 3 }, 5, undefined])
  assert.equal(V.textoDescargaObra(td), "En esta obra: ≈ 25 min por camión de 3 m³ · 5 viajes")
  const prm = V.parametrosConGps(PRM_CAN, CAN, t)
  assert.equal(V.descargaDe(V.conTiemposGps(ped3, prm, t), 3, prm), 25)
  assert.equal(V.tiemposDelPedido({ ...ped3, m3_por_viaje: 8 }, PRM_CAN, t).descarga.porCamion.min, 45)
  // Con 4 viajes de 3 m³ (menos de 5) y los típicos en 8: la de la planta, con el aviso
  const pocos = G.calcularTiemposGps(filas.slice(0, 10))
  assert.ok(V.tiemposDelPedido(ped3, PRM_CAN, pocos).descarga.obraNoAplica)
})

test("ida de un solo día: solo si los viajes que quedan son coherentes (≤ 1,5 veces o ≤ 5 min de diferencia)", () => {
  const ida = (xs) => G.calcularTiemposGps(xs.map((m) => F({ construction_site_id: "u", min_ida: m, fecha: "2026-10-06" }))).obras.u?.ida[CAN]
  assert.deepEqual(ida([113, 113, 113]), { min: 113, viajes: 3, unDia: true })
  assert.deepEqual(ida([100, 110, 140]), { min: 110, viajes: 3, unDia: true }) // 140 ≤ 1,5 × 100
  assert.deepEqual(ida([4, 6, 9]), { min: 6, viajes: 3, unDia: true }) // más de 1,5 veces, pero 5 min de diferencia
  assert.equal(ida([63.7, 112.6, 116.2]), undefined) // Etcheverry el 06/10: 116 > 1,5 × 64 y 52 min de diferencia
  assert.equal(ida([4, 6, 10]), undefined) // 2,5 veces y 6 min
  // Si el atípico se descarta, la coherencia se mira en los que quedan
  assert.deepEqual(ida([20, 22, 21, 24, 90]), { min: 22, viajes: 5, descartados: 1, unDia: true })
  // Con 2 días no hace falta
  const dos = G.calcularTiemposGps([63.7, 112.6, 116.2].map((m, i) => F({ construction_site_id: "e", min_ida: m, fecha: i ? "2026-10-06" : "2026-10-09" }))).obras.e.ida[CAN]
  assert.deepEqual(dos, { min: 113, viajes: 3 })
})

test("texto '(de todos sus viajes: pocos con X m³)' solo si hay viajes de otros m³; 'sin lavado' con lavado", () => {
  const solo8 = G.calcularTiemposGps(veces(4, () => F({ construction_site_id: "s", m3: 8, min_obra: 40 }))).obras.s.obra
  assert.equal(V.textoOtrosM3(G.descargaParaM3(solo8, 8)), "") // 4 de 8 m³: pocos, pero no hay de otros m³
  const mezcla = G.calcularTiemposGps([...veces(3, () => F({ construction_site_id: "s", m3: 8, min_obra: 40 })), F({ construction_site_id: "s", m3: 4, min_obra: 30 })]).obras.s.obra
  assert.equal(V.textoOtrosM3(G.descargaParaM3(mezcla, 8)), " (de todos sus viajes: pocos con 8 m³)")
  const t = { desde: "", obras: { s: { ida: {}, obra: mezcla, m3: null } }, plantas: {} }
  const ped8 = { ...PED, construction_site_id: "s", m3_por_viaje: 8 }
  assert.equal(V.textoDescargaObra(V.tiemposDelPedido(ped8, PRM_CAN, t)), "En esta obra: ≈ 40 min por camión de 8 m³ · 4 viajes (de todos sus viajes: pocos con 8 m³)")
  assert.equal(V.textoDescargaObra(V.tiemposDelPedido(ped8, { ...PRM_CAN, lavadoMin: 10 }, t)), "En esta obra: ≈ 30 min por camión de 8 m³ (sin lavado) · 4 viajes (de todos sus viajes: pocos con 8 m³)")
})

test("valores típicos: con 3 o 4 muestras los valores ≤ 0 no se comparan; descarga de 8 m³ precalculada y en caché", () => {
  assert.equal(G.valoresTipicos([0, 0, 5]).descartadas, 0)
  assert.equal(G.valoresTipicos([-3, 4, 5]).descartadas, 0)
  const pl = G.calcularTiemposGps(veces(10, (i) => F({ construction_site_id: `p${i}`, m3: 8, min_obra: 40 }))).plantas[CAN].directo
  assert.deepEqual(pl.descarga8, { min: 40, m3: 8, viajes: 10, parecidos: true })
  assert.equal(G.descargaParaM3(pl, 8), pl.descarga8)
  assert.equal(G.descargaParaM3(pl, 6), G.descargaParaM3(pl, 6)) // mismo objeto: de la caché
})

test("atípicos por grupo de m³: 5.000 viajes en menos de 200 ms; la caché devuelve objetos congelados", () => {
  let x = 7
  const azar = () => ((x = (x * 16807) % 2147483647) / 2147483647)
  const filas = veces(5000, (i) => F({ construction_site_id: `o${i % 300}`, m3: Math.round((1 + azar() * 9) * 2) / 2, min_obra: 15 + Math.round(azar() * 60), metodo: i % 4 ? "directo" : "bomba" }))
  const t0 = performance.now()
  const t = G.calcularTiemposGps(filas)
  const ms = performance.now() - t0
  assert.ok(ms < 200, `${Math.round(ms)} ms`)
  assert.equal(t.plantas[CAN].directo.viajes + t.plantas[CAN].bomba.viajes, 5000)
  const d = G.descargaParaM3(t.plantas[CAN].directo, 6)
  assert.ok(Object.isFrozen(d) && Object.isFrozen(t.plantas[CAN].directo.descarga8))
  assert.throws(() => { "use strict"; d.min = 1 })
})
