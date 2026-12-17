// Pruebas del motor por viaje (docs/specs/2026-12-16-programacion-dia-camiones.md, sección 10). Datos genéricos: obras
// «obra A», «obra B»…, camiones «camión 1»…, plantas «Planta A» y «Planta B». Sin base ni red.
// El barrido es el de las pruebas del boceto: perfiles × 1 a 4 camiones × sin/normal/fuerte × llegadas de 06:00 a 12:00
// (obra A) y de 06:00 a 15:00 (obra B) cada 45 min; un día de 4 pedidos con el último corrido; y lo mismo con los
// pedidos en dos plantas (traslado 50 min), con y sin cruces.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as R from "../reparto.ts"
import * as P from "../planificador.ts"
import * as D from "../reparto-dia.ts"
import * as Pr from "../reparto-practica.ts"

const PA = "pa", PB = "pb"
const FECHA = "2026-12-17"
const BASE = Date.parse(`${FECHA}T00:00:00-03:00`)
const at = (m) => new Date(BASE + m * 60000).toISOString()
const hh = (m) => P.aHora(Math.round(m))
const E = 0.01
const T = 50
const PRM = { ...P.PARAMETROS_BASE, cargaMin: 12, descargaDirectaMin: 25, descargaBombaMin: 20, toleranciaMin: 15, bocasCarga: 1, lavadoMin: 0 }
const PLANTAS = [{ id: PA, nombre: "Planta A", prm: PRM }, { id: PB, nombre: "Planta B", prm: PRM }]
const UNA = [PLANTAS[0]]
const NOMBRES = { [PA]: "Planta A", [PB]: "Planta B" }
const TRASLADO = R.trasladoDe({ minutos: T })
const cam = (n, amanece = PA, o = {}) => ({ id: `c${n}`, patente: `camión ${n}`, capacidad: 8, amanece, ...o })
const ped = (id, obra, m3, llegada, o = {}, plant = PA, extra = {}) => ({
  p: { id, plant_id: plant, quantity_m3: m3, scheduled_arrival_time: at(llegada), metodo_descarga: "directo", viaje_min: 20, m3_por_viaje: 8, construction_sites: { name: obra }, ...o },
  existentes: [], obra, ...extra,
})
const ent = (pedidos, camiones, o = {}) => ({ base: BASE, plantas: UNA, camiones, pedidos, traslado: TRASLADO, ...o })
const de = (r, id) => r.pedidos.find((x) => x.id === id)
const perfilDe = (e) => R.REGLAS_REPARTO.perfiles[e.perfil || "rec"]

/** Controles 1 a 5 de la sección 10 sobre un día armado. Devuelve la lista de errores. */
function controlar(res, e, lab) {
  const err = []
  const mal = (m) => err.push(`${lab}: ${m}`)
  const perfil = perfilDe(e)
  const prmDe = (pl) => e.plantas.find((x) => x.id === pl).prm
  const nuevos = res.viajes.filter((v) => !v.fijo)
  // 1. Por planta, las cargas no se pisan (bocas_carga = 1)
  for (const pl of e.plantas) {
    const cs = nuevos.filter((v) => v.plantId === pl.id).map((v) => [v.inicioCarga, v.finCarga]).sort((a, b) => a[0] - b[0])
    for (let i = 1; i < cs.length; i++) if (cs[i][0] < cs[i - 1][1] - E) mal(`cargas superpuestas en ${pl.nombre} ${hh(cs[i][0])}`)
  }
  // 2. Ningún camión en dos cosas a la vez; entre plantas distintas, el traslado (o la vuelta directa)
  for (const c of e.camiones) {
    const vs = res.viajes.filter((v) => v.camionId === c.id).sort((a, b) => a.inicioCarga - b.inicioCarga)
    for (let i = 1; i < vs.length; i++) {
      const a = vs[i - 1], b = vs[i]
      const libre = a.plantId === b.plantId ? a.vuelta : a.otraPlanta === b.plantId ? a.vuelta : a.vuelta + T
      if (b.inicioCarga < libre - E) mal(`${c.patente} en dos cosas a la vez (${hh(b.inicioCarga)} < ${hh(libre)})`)
    }
  }
  for (const pr of e.pedidos) {
    const r = de(res, pr.p.id)
    if (!r) { mal(`${pr.obra} sin resultado`); continue }
    const vs = [...r.viajes].sort((a, b) => a.n - b.n)
    const reparto = P.repartirM3(Number(pr.p.quantity_m3), pr.p.m3_por_viaje || 8)
    if (!vs.length) continue
    // 3. Viajes de repartirM3, suma de m³, cada viaje en (0, m³ por viaje], descargas en orden, la primera no antes de la hora pedida
    if (vs.length + (r.faltan || 0) !== reparto.length) mal(`${pr.obra} ${vs.length} viajes de ${reparto.length}`)
    if (!r.faltan && Math.abs(vs.reduce((s, v) => s + v.m3, 0) - Number(pr.p.quantity_m3)) > E) mal(`${pr.obra} suma mal los m³`)
    if (vs.some((v) => v.m3 <= 0 || v.m3 > (pr.p.m3_por_viaje || 8) + E)) mal(`${pr.obra} viaje con m³ fuera de rango`)
    for (let k = 1; k < vs.length; k++) if (vs[k].inicioDescarga < vs[k - 1].finDescarga - E) mal(`${pr.obra} descargas superpuestas (viaje ${vs[k].n})`)
    const pedida = e.llegadas?.[pr.p.id] ?? (Date.parse(pr.p.scheduled_arrival_time) - BASE) / 60000
    if (vs[0].inicioDescarga < pedida - E) mal(`${pr.obra} descarga antes de la hora pedida`)
    if (Math.abs(r.medida.fin - vs[vs.length - 1].finDescarga) > E) mal(`${pr.obra} fin distinto del último viaje`)
    // 4. Tiempos internos de cada viaje
    vs.forEach((v, k) => {
      const t = R.tiemposViaje(pr.p, v.m3, k === 0, prmDe(v.plantId), perfil)
      if (Math.abs(v.salida - (v.inicioCarga + t.enPlanta)) > E) mal(`${pr.obra} viaje ${v.n}: salida mal`)
      if (Math.abs(v.llegada - (v.salida + t.ida)) > E) mal(`${pr.obra} viaje ${v.n}: llegada mal`)
      if (k > 0 && t.margen) mal(`${pr.obra} viaje ${v.n}: margen fuera del primero`)
      if (v.inicioDescarga < v.llegada + t.obra - E) mal(`${pr.obra} viaje ${v.n}: descarga antes de ubicarse`)
      if (Math.abs(v.finDescarga - (v.inicioDescarga + t.descarga)) > E) mal(`${pr.obra} viaje ${v.n}: fin de descarga mal`)
      const vd = v.otraPlanta ? Math.round(Number(pr.idaOtras?.[v.otraPlanta]) * 0.87) : t.vuelta
      if (Math.abs(v.vuelta - (v.finDescarga + vd)) > E) mal(`${pr.obra} viaje ${v.n}: vuelta mal`)
    })
    // 5. Corte: el primer viaje que llega después queda marcado, y nada si ninguno
    const corte = e.cortes && pr.p.id in e.cortes ? e.cortes[pr.p.id] : pr.corte ?? null
    const pr1 = vs.find((v) => corte != null && v.llegada > corte + E)
    if (pr1 && (!r.tardeCorte || r.tardeCorte.n !== pr1.n)) mal(`${pr.obra} corte mal marcado`)
    if (!pr1 && r.tardeCorte) mal(`${pr.obra} corte marcado de más`)
  }
  return err
}

const CAMIONES4 = [cam(1), cam(2), cam(3), cam(4)]

// ── Criterio 11.1: el número exacto ──
test("11.1 · 16 m³, 8 por viaje, ida 20, descarga 25, llega 08:00, Recomendados: con 2 camiones y con 1", () => {
  const A = ped("a", "obra A", 16, 480)
  const r2 = R.armarDia(ent([A], [cam(1), cam(2)]))
  const v2 = de(r2, "a").viajes
  assert.deepEqual(v2.map((v) => [hh(v.inicioCarga), hh(v.salida), hh(v.llegada), hh(v.finDescarga)]), [["07:05", "07:30", "08:00", "08:25"], ["07:43", "08:08", "08:28", "08:53"]])
  assert.equal(R.estadoPedido(de(r2, "a")).texto, "sin esperas")
  assert.equal(de(r2, "a").estado, "verde")
  assert.equal(Math.round(v2[0].vuelta - v2[0].finDescarga), 17) // vuelta = 20 × 0,87
  const r1 = R.armarDia(ent([A], [cam(1)]))
  const v1 = de(r1, "a").viajes
  assert.deepEqual([hh(v1[1].inicioCarga), hh(v1[1].llegada), hh(v1[1].finDescarga)], ["08:42", "09:27", "09:52"])
  assert.equal(de(r1, "a").estado, "rojo")
  assert.equal(R.estadoPedido(de(r1, "a")).texto, "la obra espera ~59 min por camión")
})

// ── 1 a 5: barrido de una planta ──
test("barrido · una planta: perfiles × 1 a 4 camiones × sin/normal/fuerte × llegadas cada 45 min", () => {
  const errores = []
  let n = 0
  for (const perfil of ["med", "rec", "seg"]) {
    for (let k = 1; k <= 4; k++) {
      for (const prio of [null, "normal", "fuerte"]) {
        for (let a = 360; a <= 720; a += 45) {
          for (let b = 360; b <= 900; b += 45) {
            // obra B con espaciado menor que la descarga en la mitad de los casos: igual descarga de a un camión
            const ps = [ped("a", "obra A", 40, a, { m3_por_viaje: 3, metodo_descarga: "bomba", viaje_min: 16 }, PA, { corte: 930 }), ped("b", "obra B", 48, b, { viaje_min: 22, ...((a + b) % 90 ? { espaciado_min: 10 } : {}) }, PA, { corte: 1080 })]
            const e = ent(ps, CAMIONES4.slice(0, k), { perfil, prioridades: prio ? { a: prio } : {} })
            errores.push(...controlar(R.armarDia(e), e, `${perfil} ${k} cam ${prio || "sin"} ${hh(a)}/${hh(b)}`))
            n++
          }
        }
        // Cada pedido solo
        for (const solo of ["a", "b"]) {
          const ps = [ped("a", "obra A", 40, 510, { m3_por_viaje: 3, metodo_descarga: "bomba", viaje_min: 16 }, PA, { corte: 930 }), ped("b", "obra B", 48, 600, { viaje_min: 22 }, PA, { corte: 1080 })].filter((x) => x.p.id === solo)
          const e = ent(ps, CAMIONES4.slice(0, k), { perfil })
          errores.push(...controlar(R.armarDia(e), e, `solo ${solo} ${k}`))
        }
      }
    }
  }
  assert.ok(n > 4000)
  assert.deepEqual([...new Set(errores)].slice(0, 15), [])
})

test("barrido · un día de 4 pedidos con el último corrido −60/0/+60/+120", () => {
  const errores = []
  const dia = (d) => [
    ped("a", "obra A", 23, 420, { m3_por_viaje: 3, metodo_descarga: "bomba", viaje_min: 18 }, PA, { corte: 930 }),
    ped("b", "obra B", 7, 529, { m3_por_viaje: 7, viaje_min: 65 }, PA, { corte: 930 }),
    ped("c", "obra C", 8, 660, { viaje_min: 19 }, PA, { corte: 930 }),
    ped("d", "obra D", 47, 860 + d, { viaje_min: 25 }, PA, { corte: 1080 }),
  ]
  for (const perfil of ["med", "rec", "seg"]) for (let k = 1; k <= 4; k++) for (const prio of [null, "a", "b", "c", "d"]) for (const d of [-60, 0, 60, 120]) {
    for (const tipo of ["normal", "fuerte"]) {
      const e = ent(dia(d), CAMIONES4.slice(0, k), { perfil, prioridades: prio ? { [prio]: tipo } : {} })
      errores.push(...controlar(R.armarDia(e), e, `${perfil} ${k} cam ${prio || "-"}:${tipo} d${d}`))
    }
  }
  assert.deepEqual([...new Set(errores)].slice(0, 15), [])
})

test("barrido · dos plantas (traslado 50 min), con y sin cruces", () => {
  const errores = []
  const camiones = [cam(1, PA), cam(2, PB), cam(3, PA), cam(4, PB)]
  for (const perfil of ["med", "rec", "seg"]) for (let k = 1; k <= 4; k++) for (const prio of [null, "normal", "fuerte"]) for (const cruzar of [false, true]) {
    for (let a = 360; a <= 720; a += 90) for (let b = 360; b <= 900; b += 90) {
      const ps = [
        ped("a", "obra A", 40, a, { m3_por_viaje: 3, metodo_descarga: "bomba", viaje_min: 16 }, PA, { corte: 930 }),
        ped("b", "obra B", 48, b, { viaje_min: 22 }, PB, { corte: 1080, idaOtras: { [PA]: 30 } }),
        ped("c", "obra C", 16, (a + b) / 2, { viaje_min: 25 }, PA, { idaOtras: { [PB]: 20 } }),
      ]
      const cs = camiones.slice(0, k)
      const e = { base: BASE, plantas: PLANTAS, camiones: cs, pedidos: ps, traslado: TRASLADO, perfil, prioridades: prio ? { b: prio } : {}, config: { cruzar, arranques: Object.fromEntries(cs.map((c) => [c.id, c.amanece])) } }
      errores.push(...controlar(R.armarDia(e), e, `${perfil} ${k} cam ${prio || "sin"} ${cruzar ? "cruces" : "sin cruces"} ${hh(a)}/${hh(b)}`))
    }
  }
  assert.deepEqual([...new Set(errores)].slice(0, 15), [])
})

// ── 6: sin camiones ──
test("sin camiones no arma viajes y no se cuelga; un pedido sin camión posible queda «sin camiones» y los demás se arman", () => {
  const ps = [ped("a", "obra A", 16, 480), ped("b", "obra B", 16, 540, {}, PB)]
  const r0 = R.armarDia({ base: BASE, plantas: PLANTAS, camiones: [], pedidos: ps, traslado: TRASLADO })
  assert.equal(r0.viajes.length, 0)
  assert.deepEqual(r0.pedidos.map((x) => R.estadoPedido(x).texto), ["sin camiones", "sin camiones"])
  // Sin cruces: los camiones de la planta A no van a la B
  const e = { base: BASE, plantas: PLANTAS, camiones: [cam(1, PA), cam(2, PA)], pedidos: ps, traslado: TRASLADO, config: { cruzar: false, arranques: { c1: PA, c2: PA } } }
  const r = R.armarDia(e)
  assert.equal(de(r, "b").viajes.length, 0)
  assert.equal(de(r, "b").estado, "rojo")
  assert.equal(de(r, "a").viajes.length, 2)
  assert.ok(r.avisos.some((x) => x.texto === "obra B: no hay camiones libres a esa hora."))
})

// ── 7: prioridad y bomba ──
test("fuerte: los viajes de un pedido fuerte son los de ese pedido solo con los mismos camiones", () => {
  for (const k of [1, 2, 3]) for (const b of [420, 480, 540]) {
    const A = ped("a", "obra A", 40, 510, { m3_por_viaje: 3, metodo_descarga: "bomba", viaje_min: 16 })
    const B = ped("b", "obra B", 48, b, { viaje_min: 22 })
    const cs = CAMIONES4.slice(0, k)
    const juntos = R.armarDia(ent([A, B], cs, { prioridades: { b: "fuerte" } }))
    const solo = R.armarDia(ent([B], cs, { prioridades: { b: "fuerte" } }))
    const horas = (r) => de(r, "b").viajes.map((v) => [v.n, Math.round(v.inicioCarga), Math.round(v.finDescarga)])
    assert.deepEqual(horas(juntos), horas(solo), `${k} camiones, obra B ${hh(b)}`)
  }
})

test("normal: solo cambia algo cuando las claves están a menos de 10 min; la bomba se lleva el camión de un directo que lo necesita hasta 20 min antes", () => {
  // Claves lejos (obra A una hora antes): la prioridad normal de B no cambia nada
  const lejos = [ped("a", "obra A", 16, 480), ped("b", "obra B", 16, 600)]
  const sin = R.armarDia(ent(lejos, [cam(1)]))
  const con = R.armarDia(ent(lejos, [cam(1)], { prioridades: { b: "normal" } }))
  assert.deepEqual(con.viajes.map((v) => [v.pedidoId, v.inicioCarga]), sin.viajes.map((v) => [v.pedidoId, v.inicioCarga]))
  // Claves a 5 min: con prioridad, B sale primero
  const cerca = [ped("a", "obra A", 8, 480), ped("b", "obra B", 8, 485)]
  assert.equal(R.armarDia(ent(cerca, [cam(1)])).viajes.sort((x, y) => x.inicioCarga - y.inicioCarga)[0].pedidoId, "a")
  assert.equal(R.armarDia(ent(cerca, [cam(1)], { prioridades: { b: "normal" } })).viajes.sort((x, y) => x.inicioCarga - y.inicioCarga)[0].pedidoId, "b")
  // Bomba: un directo que necesita el camión 15 min antes que la bomba → el camión va a la bomba
  const bomba = [ped("d", "obra D", 8, 480), ped("b", "obra B", 8, 495, { metodo_descarga: "bomba" })]
  const rb = R.armarDia(ent(bomba, [cam(1)]))
  assert.equal(rb.viajes.sort((x, y) => x.inicioCarga - y.inicioCarga)[0].pedidoId, "b")
  // 25 min antes: el directo gana
  const lejosB = [ped("d", "obra D", 8, 480), ped("b", "obra B", 8, 505, { metodo_descarga: "bomba" })]
  assert.equal(R.armarDia(ent(lejosB, [cam(1)])).viajes.sort((x, y) => x.inicioCarga - y.inicioCarga)[0].pedidoId, "d")
})

test("la bomba va a esperar: el aviso de hoy cuando la bomba no queda en verde", () => {
  const r = R.armarDia(ent([ped("b", "obra B", 40, 480, { metodo_descarga: "bomba" })], [cam(1)]))
  assert.notEqual(de(r, "b").estado, "verde")
  assert.ok(r.avisos.some((a) => a.texto.startsWith("La bomba de obra B va a esperar: tiene 1 camión y hacen falta")))
})

// ── 8: tiempos y perfiles ──
test("tiempos: bonus del primer viaje; Medios ×1, Recomendados ×1,1; espaciado gana; Seguros +7 en planta y ×1,15", () => {
  const p = ped("a", "obra A", 16, 480).p
  const P_ = R.REGLAS_REPARTO.perfiles
  assert.deepEqual(R.tiemposViaje(p, 8, true, PRM, P_.med), { enPlanta: 25, carga: 12, ida: 20, idaBase: 20, margen: 0, obra: 0, descarga: 25, vuelta: 17, intervalo: 25 })
  assert.deepEqual(R.tiemposViaje(p, 8, true, PRM, P_.rec), { enPlanta: 25, carga: 12, ida: 30, idaBase: 20, margen: 10, obra: 0, descarga: 25, vuelta: 17, intervalo: 28 })
  assert.deepEqual(R.tiemposViaje(p, 8, false, PRM, P_.seg), { enPlanta: 32, carga: 12, ida: 23, idaBase: 23, margen: 0, obra: 5, descarga: 25, vuelta: 20, intervalo: 28 })
  assert.equal(R.tiemposViaje(p, 8, true, PRM, P_.seg).ida, 38)
  // En planta por m³: hasta 4 → 15, hasta 7 → 22, más → 25; la carga, mínimo 5 y nunca más que en planta
  assert.deepEqual([3, 4, 5, 7, 7.5, 8].map((m) => R.tiemposViaje(p, m, false, PRM, P_.med).enPlanta), [15, 15, 22, 22, 25, 25])
  assert.equal(R.tiemposViaje(p, 2, false, { ...PRM, cargaMin: 10 }, P_.med).carga, 5)
  assert.equal(R.tiemposViaje(p, 8, false, { ...PRM, cargaMin: 40 }, P_.med).carga, 25)
  // Espaciado del pedido gana
  assert.equal(R.tiemposViaje({ ...p, espaciado_min: 40 }, 8, false, PRM, P_.rec).intervalo, 40)
  // En el armado: el segundo camión de Recomendados llega 28 min después del primero (2 camiones)
  const r = R.armarDia(ent([ped("a", "obra A", 16, 480)], [cam(1), cam(2)], { perfil: "med" }))
  assert.equal(de(r, "a").viajes[1].inicioDescarga - de(r, "a").viajes[0].inicioDescarga, 25)
  // Bonus del primer viaje: el primero de obra B (clave 07:35 − 60) sale antes que el segundo de obra A (clave 07:43)
  const r2 = R.armarDia(ent([ped("a", "obra A", 16, 480), ped("b", "obra B", 8, 520)], [cam(1), cam(2)]))
  const orden = r2.viajes.sort((x, y) => x.inicioCarga - y.inicioCarga).map((v) => `${v.pedidoId}${v.n}`)
  assert.deepEqual(orden, ["a1", "b1", "a2"])
})

// ── 9: reparto con traslado forzado y la sugerencia ──
test("reparto forzado «pasa a B a las 10:30»: no carga en A después de las 10:30 ni en B antes de 10:30 + traslado", () => {
  const ps = [ped("a", "obra A", 64, 480), ped("b", "obra B", 48, 660, {}, PB)]
  const camiones = [cam(1, PA), cam(2, PA), cam(3, PB)]
  const reparto = {
    c1: { sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 630 + T }], duerme: PB },
    c2: { sale: true, tramos: [{ plantId: PA, desde: null }], duerme: PA },
    c3: { sale: true, tramos: [{ plantId: PB, desde: null }], duerme: PB },
  }
  const e = { base: BASE, plantas: PLANTAS, camiones, pedidos: ps, traslado: TRASLADO, reparto }
  const r = R.armarDia(e)
  const mios = r.viajes.filter((v) => v.camionId === "c1")
  assert.ok(mios.some((v) => v.plantId === PA) && mios.some((v) => v.plantId === PB))
  assert.ok(mios.filter((v) => v.plantId === PA).every((v) => v.inicioCarga < 630 && v.vuelta + T <= 630 + T + E))
  assert.ok(mios.filter((v) => v.plantId === PB).every((v) => v.inicioCarga >= 630 + T - E))
  assert.deepEqual(controlar(r, e, "forzado"), [])
  // El traslado se ve en el resumen del camión
  assert.equal(R.textoCamionDia({ camionId: "c1", patente: "camión 1", r: reparto.c1, nombres: NOMBRES, traslado: TRASLADO, traslados: r.traslados }), "camión 1: arranca Planta A → 10:30 pasa a Planta B → termina en Planta B")
})

test("la sugerencia nunca es peor que «cada camión donde amaneció, sin cruces»; el caso real (A → B → A) se arma en un carril", () => {
  for (const [a, b] of [[420, 480], [480, 600], [540, 540], [600, 720]]) {
    const ps = [ped("a", "obra A", 40, a, { metodo_descarga: "bomba" }), ped("b", "obra B", 24, b, {}, PB), ped("c", "obra C", 16, a + 240)]
    const camiones = [cam(1, PA), cam(2, PA), cam(3, PB)]
    const e = { base: BASE, plantas: PLANTAS, camiones, pedidos: ps, traslado: TRASLADO }
    const sug = R.sugerirReparto(e)
    const base = R.armarDia({ ...e, config: { cruzar: false, arranques: { c1: PA, c2: PA, c3: PB } } })
    assert.ok(!(sug.costo[0] > base.costo[0] || (sug.costo[0] === base.costo[0] && sug.costo[1] > base.costo[1])), `${hh(a)}/${hh(b)}: ${sug.costo} vs ${base.costo}`)
    assert.deepEqual(controlar(sug, e, "sugerencia"), [])
  }
  // Caso real: camión 1 hace obra A (planta A), carga en B para obra B y vuelve a A para obra C (forzado)
  const ps = [ped("a", "obra A", 8, 480), ped("b", "obra B", 8, 660, {}, PB), ped("c", "obra C", 8, 900)]
  const reparto = { c1: { sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 600 }, { plantId: PA, desde: 780 }], duerme: PA } }
  const r = R.armarDia({ base: BASE, plantas: PLANTAS, camiones: [cam(1, PA)], pedidos: ps, traslado: TRASLADO, reparto })
  assert.deepEqual(r.viajes.sort((x, y) => x.inicioCarga - y.inicioCarga).map((v) => v.plantId), [PA, PB, PA])
  assert.equal(r.traslados.length, 2)
  assert.equal(R.textoCamionDia({ camionId: "c1", patente: "camión 1", r: reparto.c1, nombres: NOMBRES, traslado: TRASLADO, traslados: r.traslados }), "camión 1: arranca Planta A → 09:10 pasa a Planta B → 12:10 vuelve a Planta A → termina en Planta A")
})

test("vuelta directa: si su próximo viaje es en la otra planta y hay ida real de la obra desde allá, va directo", () => {
  const ps = [ped("a", "obra A", 8, 480, {}, PA, { idaOtras: { [PB]: 30 } }), ped("b", "obra B", 8, 600, {}, PB)]
  const e = { base: BASE, plantas: PLANTAS, camiones: [cam(1, PA)], pedidos: ps, traslado: TRASLADO, config: { cruzar: true, arranques: { c1: PA } } }
  const r = R.armarDia(e)
  const [va, vb] = r.viajes.sort((x, y) => x.inicioCarga - y.inicioCarga)
  assert.equal(va.otraPlanta, PB)
  assert.equal(va.vuelta - va.finDescarga, 26) // 30 × 0,87
  assert.ok(vb.inicioCarga >= va.vuelta - E)
  assert.deepEqual(r.traslados.map((t) => [t.de, t.a, hh(t.sale), hh(t.llega), !!t.directo]), [[PA, PB, hh(va.finDescarga), hh(va.vuelta), true]])
  assert.deepEqual(controlar(r, e, "directa"), [])
})

// ── 10: textoCamionDia ──
test("textoCamionDia: los cinco formatos de 5.7", () => {
  const t = (r, o = {}) => R.textoCamionDia({ camionId: "c1", patente: "camión 1", r, nombres: NOMBRES, traslado: TRASLADO, ...o })
  assert.equal(t({ sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 680 }], duerme: PB }), "camión 1: arranca Planta A → 10:30 pasa a Planta B → termina en Planta B")
  assert.equal(t({ sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 680 }, { plantId: PA, desde: 900 }], duerme: PA }), "camión 1: arranca Planta A → 10:30 pasa a Planta B → 14:10 vuelve a Planta A → termina en Planta A")
  assert.equal(t({ sale: true, tramos: [{ plantId: PB, desde: null }], duerme: PA }), "camión 1: arranca Planta B → termina en Planta B → a la noche pasa a Planta A")
  assert.equal(t({ sale: false, tramos: [], duerme: PA }), "camión 1: no sale")
  assert.equal(t(undefined, { enTaller: true }), "camión 1: en taller")
  assert.equal(t({ sale: true, tramos: [], duerme: null }), "camión 1: arranca: a confirmar")
  assert.equal(t({ sale: true, tramos: [{ plantId: PA, desde: null }], duerme: PA }, { aMano: true }), "camión 1: arranca Planta A → termina en Planta A (a mano)")
  assert.equal(R.textoCamionCorto("c1", { sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 680 }], duerme: PB }, PA, NOMBRES, TRASLADO), "10:30 → Planta B")
  assert.equal(R.textoCamionCorto("c1", { sale: true, tramos: [{ plantId: PA, desde: null }], duerme: PA }, PA, NOMBRES, TRASLADO), "todo el día")
})

test("volverASugerencia, moverTodoElDia y origen por camión", () => {
  const sug = { c1: { sale: true, tramos: [{ plantId: PA, desde: null }], duerme: PA }, c2: { sale: true, tramos: [{ plantId: PB, desde: null }], duerme: PB } }
  const editado = R.moverTodoElDia(sug, "c1", PB)
  assert.deepEqual(editado.c1, { sale: true, tramos: [{ plantId: PB, desde: null }], duerme: PB })
  assert.deepEqual(R.origenesPorCamion(editado, sug), { c1: "a_mano", c2: "sugerido" })
  const vuelto = R.volverASugerencia(editado, sug, "c1")
  assert.deepEqual(vuelto, sug)
  assert.notEqual(vuelto.c1, sug.c1) // copia, no la misma
  assert.deepEqual(R.repartoAFilas(editado, R.origenesPorCamion(editado, sug)).map((f) => [f.mixer_id, f.origen]), [["c1", "a_mano"], ["c2", "sugerido"]])
})

// ── 11: opciones de hora ──
test("opcionesHora: todo bien → sin filas; mal → dos filas, la mejor en cuarto de hora y antes del corte; no mueve pedidos con prioridad", () => {
  const ok = ent([ped("a", "obra A", 16, 480), ped("b", "obra B", 16, 720)], [cam(1), cam(2)])
  const o1 = R.opcionesHora(ok, R.armarDia(ok), null)
  assert.equal(o1.bien, true); assert.deepEqual(o1.filas, [])
  const ps = [ped("a", "obra A", 24, 480), ped("b", "obra B", 24, 490, {}, PA, { corte: 1080 })]
  const e = ent(ps, [cam(1), cam(2)])
  const r = R.armarDia(e)
  const o = R.opcionesHora(e, r, null)
  assert.equal(o.bien, false)
  assert.equal(o.filas.length, 2)
  assert.equal(o.filas[0].texto, "la hora pedida (así está)")
  assert.equal(o.filas[1].hora % 15, 0)
  assert.ok(o.filas[1].hora <= 1080)
  assert.equal(o.filas[1].texto, "mejor hora: ningún pedido se perjudica")
  // Con prioridad en el que se movía, se mueve el otro
  const conPrio = { ...e, prioridades: { [o.otro]: "normal" } }
  const op = R.opcionesHora(conPrio, R.armarDia(conPrio), null)
  assert.notEqual(op.otro, o.otro)
  // Los dos con prioridad: no hay a quién mover
  const ambos = { ...e, prioridades: { a: "normal", b: "fuerte" } }
  assert.equal(R.opcionesHora(ambos, R.armarDia(ambos), null).otro, null)
  // Solo los de la vista
  const dos = { base: BASE, plantas: PLANTAS, camiones: [cam(1, PA), cam(2, PA)], pedidos: [ped("a", "obra A", 24, 480), ped("b", "obra B", 24, 490)], traslado: TRASLADO }
  assert.equal(R.opcionesHora(dos, R.armarDia(dos), PB).otro, null)
})

test("opcionesHora: niSolo cuando ni solo llega a horario o entra antes del corte", () => {
  const e = ent([ped("a", "obra A", 16, 390, {}, PA, { corte: 400 })], [cam(1)])
  const o = R.opcionesHora(e, R.armarDia(e), null)
  assert.deepEqual(o.niSolo, ["obra A no entra antes de su corte (06:40) ni sola con estos camiones."])
  const e2 = ent([ped("a", "obra A", 16, 390)], [cam(1)])
  assert.deepEqual(R.opcionesHora(e2, R.armarDia(e2), null).niSolo, ["obra A no llega a las 06:30 ni sola: cargando desde las 06:00, el primer camión llega 06:55 como pronto."])
})

test("estado del pedido: corte, primer camión tarde, ámbar y rojo por espera", () => {
  const conCorte = R.armarDia(ent([ped("a", "obra A", 40, 480, {}, PA, { corte: 540 })], [cam(1)]))
  assert.match(R.estadoPedido(de(conCorte, "a")).texto, /^el viaje 2 llega \d\d:\d\d, después del corte de la obra \(09:00\)$/)
  // El corte de la pantalla gana al de la obra
  const sinCorte = R.armarDia(ent([ped("a", "obra A", 40, 480, {}, PA, { corte: 540 })], [cam(1)], { cortes: { a: null } }))
  assert.equal(de(sinCorte, "a").tardeCorte, null)
  // Primer camión tarde: obra B la necesita a las 06:20 y la primera carga es a las 06:00
  const tarde = R.armarDia(ent([ped("b", "obra B", 8, 360)], [cam(1)]))
  assert.equal(R.estadoPedido(de(tarde, "b")).texto, "1.er camión 06:55 (55 min tarde)")
  // Ámbar: espera chica
  const r = { ...de(R.armarDia(ent([ped("a", "obra A", 16, 480)], [cam(1), cam(2)])), "a"), esperaProm: 4 }
  assert.deepEqual([R.estadoPedido(r).estado, R.estadoPedido(r).texto], ["ambar", "la obra espera ~4 min por camión"])
  assert.equal(R.estadoPedido({ ...r, esperaProm: 9 }).estado, "rojo")
})

// ── 12: lo guardado manda ──
const fila = (id, nombre, o) => ({ id, name: nombre, jornada_inicio: "07:00", jornada_fin: "18:00", bocas_carga: 1, t_lavado_min: 0, tolerancia_puntualidad_min: 15, t_carga_min: 12, t_descarga_directa_min: 25, t_descarga_bomba_min: 20, ...o })
const sinReparto = { disponible: true, reparto: null, origen: null, actualizadoPor: null, actualizado: null }
const pedidoDia = (id, obra, hhmm, o = {}) => ({
  id, plant_id: PA, quantity_m3: 16, dispatched_m3: 0, scheduled_arrival_time: new Date(`${FECHA}T${hhmm}:00-03:00`).toISOString(), metodo_descarga: "directo", status: "scheduled",
  viaje_min: 20, m3_por_viaje: 8, clients: { name: `cliente ${obra}` }, construction_sites: { id: `o-${id}`, name: obra, travel_time_minutes: 20, gps_lat: -34, reception_hours_end: "18:00:00" }, ...o,
})
const datos = (o = {}) => ({
  fecha: FECHA, base: BASE, plants: [{ id: PA, name: "Planta A" }, { id: PB, name: "Planta B" }], plantRows: [fila(PA, "Planta A"), fila(PB, "Planta B")],
  mixers: ["c1", "c2"].map((id, i) => ({ id, license_plate: `camión ${i + 1}`, capacity_m3: 8, active: true, status: "available" })),
  pedidosHoy: [pedidoDia("a", "obra A", "08:00")], pedidosManana: [], viajes: {}, tiempos: null, guardado: sinReparto, ayer: sinReparto,
  traslado: { disponible: true, fila: { plant_a: PA, plant_b: PB, minutos: T, km: null, litros: null } }, ...o,
})

test("lo guardado manda: con viajes del plan del día y sin rearmar, la vista devuelve esos viajes; con rearmarPlan, los rearma", () => {
  const iso = (hhmm) => new Date(`${FECHA}T${hhmm}:00-03:00`).toISOString()
  const guardados = [
    { pedido_id: "a", plant_id: PA, n: 1, m3: 8, hora_carga: iso("06:00"), hora_salida: iso("06:25"), hora_llegada: iso("06:55"), hora_fin_descarga: iso("08:25"), hora_vuelta: iso("08:42"), mixer_id: "c2", estado: "planificado", origen: "plan_dia" },
    { pedido_id: "a", plant_id: PA, n: 2, m3: 8, hora_carga: iso("09:00"), hora_salida: iso("09:25"), hora_llegada: iso("09:45"), hora_fin_descarga: iso("10:10"), hora_vuelta: iso("10:27"), mixer_id: "c2", estado: "planificado", origen: "plan_dia" },
  ]
  const v = D.armarVistaDia(datos({ viajes: { a: guardados } }))
  assert.deepEqual(v.planDia, ["a"])
  const r = v.resultado.pedidos.find((x) => x.id === "a")
  assert.deepEqual(r.viajes.map((x) => [x.camionId, hh(x.inicioCarga)]), [["c2", "06:00"], ["c2", "09:00"]])
  assert.deepEqual(r.filas, []) // Guardar y confirmar no los regraba
  const v2 = D.armarVistaDia(datos({ viajes: { a: guardados } }), { rearmarPlan: true })
  assert.deepEqual(v2.planDia, [])
  assert.deepEqual(v2.resultado.pedidos.find((x) => x.id === "a").viajes.map((x) => hh(x.inicioCarga)), ["07:05", "07:43"])
  // Los del gerenciador siguen aparte (manuales)
  const v3 = D.armarVistaDia(datos({ viajes: { a: guardados.map((x) => ({ ...x, origen: "gerenciador" })) } }))
  assert.deepEqual([v3.planDia, v3.manuales], [[], ["a"]])
})

test("vista del día: último ingreso de la obra, perfil, prioridad y Alquilado (no se puede guardar)", () => {
  const d = datos({ pedidosHoy: [pedidoDia("a", "obra A", "08:00", { quantity_m3: 40, construction_sites: { id: "o-a", name: "obra A", travel_time_minutes: 20, gps_lat: -34, reception_hours_end: "09:00:00" } })] })
  const v = D.armarVistaDia(d)
  assert.equal(v.entrada.pedidos[0].corte, 540)
  assert.ok(v.resultado.pedidos[0].tardeCorte)
  assert.equal(v.perfil, "rec")
  const vs = D.armarVistaDia(d, { perfil: "seg", cortes: { a: null } })
  assert.equal(vs.resultado.pedidos[0].tardeCorte, null)
  assert.equal(vs.resultado.pedidos[0].viajes[0].salida - vs.resultado.pedidos[0].viajes[0].inicioCarga, 32)
  const va = D.armarVistaDia(d, { alquilado: PA })
  assert.ok(va.camiones.some((c) => c.id === D.ID_ALQUILADO))
  assert.equal(va.resultado.pedidos[0].camiones.length, 3)
  assert.equal(R.validarReparto(va.vigente, (id) => id, (id) => id, va.traslado), R.TEXTO_ESCENARIO)
  assert.equal(R.TEXTO_ESCENARIO, "Cargá el camión alquilado en Camiones, con su patente, para guardar")
  assert.ok(!va.contexto.camiones.some((c) => c.id === D.ID_ALQUILADO))
})

test("rendimiento: la sugerencia con 10 pedidos y 7 camiones en dos plantas tarda menos de 1 s; un rearmado, menos de 200 ms", () => {
  const ps = Array.from({ length: 10 }, (_, i) => ped(`p${i}`, `obra ${i + 1}`, 8 + (i * 7) % 40, 420 + i * 45, { metodo_descarga: i % 4 ? "directo" : "bomba", viaje_min: 15 + (i * 5) % 30 }, i % 3 ? PA : PB, { corte: 1080 }))
  const camiones = Array.from({ length: 7 }, (_, i) => cam(i + 1, i < 4 ? PA : PB))
  const e = { base: BASE, plantas: PLANTAS, camiones, pedidos: ps, traslado: TRASLADO }
  let t = performance.now()
  const r = R.armarDia(e)
  assert.ok(performance.now() - t < 1000)
  t = performance.now()
  R.armarDia({ ...e, config: r.config })
  assert.ok(performance.now() - t < 200)
  assert.deepEqual(controlar(r, e, "rendimiento"), [])
})

test("fuerte en dos plantas: la sugerencia no le saca a un pedido fuerte los camiones de su planta para mejorar el resto", () => {
  const ps = [ped("a", "obra A", 40, 480, { metodo_descarga: "bomba" }), ped("b", "obra B", 24, 510, {}, PB), ped("c", "obra C", 16, 490)]
  const camiones = [cam(1, PA), cam(2, PB), cam(3, PA)]
  const e = { base: BASE, plantas: PLANTAS, camiones, pedidos: ps, traslado: TRASLADO, prioridades: { b: "fuerte" } }
  const r = R.armarDia(e)
  const solo = R.armarDia({ ...e, pedidos: [ps[1]] })
  assert.ok((de(r, "b").esperaTotal ?? 0) <= (de(solo, "b").esperaTotal ?? 0) + E, `${de(r, "b").esperaTotal} > ${de(solo, "b").esperaTotal}`)
  assert.equal(de(r, "b").primeraLlegada, de(solo, "b").primeraLlegada)
})

// ── Correcciones de la revisión ──
test("revisión M1: después de guardar (lo guardado manda), el resumen cuenta los viajes guardados", () => {
  const iso = (hhmm) => new Date(`${FECHA}T${hhmm}:00-03:00`).toISOString()
  const guardados = [
    { pedido_id: "a", plant_id: PA, n: 1, m3: 8, hora_carga: iso("07:05"), hora_salida: iso("07:30"), hora_llegada: iso("08:00"), hora_fin_descarga: iso("08:25"), hora_vuelta: iso("08:42"), mixer_id: "c1", estado: "planificado", origen: "plan_dia" },
    { pedido_id: "a", plant_id: PA, n: 2, m3: 8, hora_carga: iso("07:43"), hora_salida: iso("08:08"), hora_llegada: iso("08:28"), hora_fin_descarga: iso("08:53"), hora_vuelta: iso("09:10"), mixer_id: "c2", estado: "planificado", origen: "plan_dia" },
  ]
  const v = D.armarVistaDia(datos({ viajes: { a: guardados } }))
  assert.deepEqual(v.planDia, ["a"])
  assert.equal(v.numeros, "1 pedido · 16 m³ · 2 viajes · primera carga 07:05 · última vuelta 09:10")
  assert.equal(D.armarVistaDia(datos({ viajes: { a: guardados } }), { rearmarPlan: true }).numeros, v.numeros)
})

test("revisión M2: con espaciado menor que la descarga, la obra descarga de a un camión", () => {
  const A = ped("a", "obra A", 32, 480, { metodo_descarga: "bomba", espaciado_min: 10 })
  for (const perfil of ["med", "rec", "seg"]) {
    const e = ent([A], CAMIONES4, { perfil })
    const r = R.armarDia(e)
    const vs = de(r, "a").viajes
    for (let k = 1; k < vs.length; k++) assert.ok(vs[k].inicioDescarga >= vs[k - 1].finDescarga - E, `${perfil}: viaje ${vs[k].n}`)
    assert.equal(de(r, "a").estado, "verde") // esperar la descarga del anterior no es espera de la obra
    assert.deepEqual(controlar(r, e, `espaciado ${perfil}`), [])
  }
})

test("revisión M3: el cartel no vuelve a correr la hora de un pedido con viajes despachados", () => {
  const desp = [1, 2].map((n) => ({ pedido_id: "a", plant_id: PA, n, m3: 8, hora_carga: at(400 + n * 30), hora_salida: at(420 + n * 30), hora_llegada: at(440 + n * 30), hora_fin_descarga: at(465 + n * 30), hora_vuelta: at(485 + n * 30), mixer_id: "c1", estado: "despachado" }))
  const A = { ...ped("a", "obra A", 40, 480), existentes: desp }
  const B = ped("b", "obra B", 16, 600)
  const e = ent([A, B], [cam(1), cam(2)], { fijos: desp })
  const r = R.armarDia(e)
  const o = R.opcionesHora(e, r, null)
  assert.ok(o.filas.length === 0 || o.otro === "b")
  // La hora de obra A no se toca: armado con obra B movida, obra A arranca igual que si B no estuviera
  const soloA = R.armarDia({ ...e, pedidos: [A] })
  const conBTarde = R.armarDia({ ...e, config: r.config, llegadas: { b: 1200 } })
  assert.equal(de(conBTarde, "a").llegadaPedida, de(r, "a").llegadaPedida)
  assert.equal(de(conBTarde, "a").viajes[0].inicioDescarga, de(soloA, "a").viajes[0].inicioDescarga)
  if (o.filas[1]) {
    const comoA = o.filas[1].pedidos.find((x) => x.id === "a")
    const conMejor = R.armarDia({ ...e, config: r.config, llegadas: { b: o.filas[1].hora } })
    assert.equal(comoA.fin, de(conMejor, "a").medida.fin)
  }
})

test("revisión menor 1: con un reparto que solo se cumple yendo directo desde la obra, el viaje lo marca y no hay aviso falso", () => {
  const A = ped("a", "obra A", 8, 480, {}, PA, { idaOtras: { [PB]: 10 } })
  // Vuelve a A 08:42 + 50 de traslado = 09:32; directo desde la obra llega a B 08:25 + 9 = 08:34. El tramo en B empieza 09:00.
  const reparto = { c1: { sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 540 }], duerme: PB } }
  const e = { base: BASE, plantas: PLANTAS, camiones: [cam(1)], pedidos: [A], traslado: TRASLADO, reparto }
  const r = R.armarDia(e)
  const v = de(r, "a").viajes[0]
  assert.equal(v.otraPlanta, PB)
  assert.equal(v.vuelta, v.finDescarga + 9)
  assert.deepEqual(r.traslados.map((t) => [!!t.directo, t.sale, t.llega]), [[true, v.finDescarga, v.vuelta]])
  const av = R.avisosEdicion(reparto, r.viajes, new Set(), [cam(1)], PLANTAS, TRASLADO, () => "obra A")
  assert.deepEqual(av, [])
  // Si alcanza volviendo a su planta, no va directo
  const holgado = { c1: { sale: true, tramos: [{ plantId: PA, desde: null }, { plantId: PB, desde: 600 }], duerme: PB } }
  assert.equal(de(R.armarDia({ ...e, reparto: holgado }), "a").viajes[0].otraPlanta, null)
})

test("revisión menor 2: un viaje guardado con vuelta directa a la planta de su viaje siguiente deja al camión libre allá, no en la suya", () => {
  const iso = (m) => at(m)
  // Viaje planificado guardado de obra A con vuelta directa a B (ida desde B 10 → 9 min; la propia sería 17) y el siguiente en B
  const vA = { pedido_id: "a", plant_id: PA, n: 1, m3: 8, estado: "planificado", origen: "plan_dia", mixer_id: "c1", hora_carga: iso(425), hora_salida: iso(450), hora_llegada: iso(480), hora_fin_descarga: iso(505), hora_vuelta: iso(514) }
  const vB = { pedido_id: "b", plant_id: PB, n: 1, m3: 8, estado: "planificado", origen: "plan_dia", mixer_id: "c1", hora_carga: iso(520), hora_salida: iso(545), hora_llegada: iso(565), hora_fin_descarga: iso(590), hora_vuelta: iso(607) }
  const A = { ...ped("a", "obra A", 8, 480, {}, PA, { idaOtras: { [PB]: 10 } }), existentes: [vA] }
  const B = { ...ped("b", "obra B", 8, 565, {}, PB), existentes: [vB] }
  const e = { base: BASE, plantas: PLANTAS, camiones: [cam(1)], pedidos: [A, B], traslado: TRASLADO, fijos: [vA, vB], fijados: new Set(["a", "b"]), config: { cruzar: true, arranques: { c1: PA } } }
  const r = R.armarDia(e)
  assert.equal(r.viajes.find((v) => v.pedidoId === "a").otraPlanta, PB)
  assert.deepEqual(r.traslados.map((t) => [!!t.directo, t.sale, t.llega]), [[true, 505, 514]])
  // Sin el viaje siguiente en B no se marca: la vuelta es a su planta
  const solo = R.armarDia({ ...e, pedidos: [A], fijos: [vA], fijados: new Set(["a"]) })
  assert.equal(solo.viajes.find((v) => v.pedidoId === "a").otraPlanta ?? null, null)
})

test("revisión 2: un despachado que volvió a su planta no se toma como vuelta directa aunque los minutos coincidan", () => {
  // Vuelta real (GPS) de 26 min = ida desde B 30 × 0,87: volvió a A igual
  const d1 = { pedido_id: "a", plant_id: PA, n: 1, m3: 8, hora_carga: at(400), hora_salida: at(420), hora_llegada: at(440), hora_fin_descarga: at(465), hora_vuelta: at(491), mixer_id: "c1", estado: "despachado" }
  const A = { ...ped("a", "obra A", 16, 440, {}, PA, { idaOtras: { [PB]: 30 } }), existentes: [d1] }
  const B = ped("b", "obra B", 8, 520)
  const e = { base: BASE, plantas: PLANTAS, camiones: [cam(1)], pedidos: [A, B], traslado: TRASLADO, fijos: [d1], config: { cruzar: false, arranques: { c1: PA } } }
  const r = R.armarDia(e)
  assert.equal(r.viajes.find((v) => v.hecho).otraPlanta ?? null, null)
  for (const v of r.viajes.filter((x) => !x.hecho)) assert.ok(v.inicioCarga >= 491 - E, `${v.pedidoId} carga ${hh(v.inicioCarga)}`)
})

// ── Bomba contra traslados (decisión 16/12: la bomba no espera por un traslado) ──
test("bomba: la sugerencia nunca deja a un pedido con bomba peor que sin cruces (y la regla se aplica)", () => {
  const peso = (r, id) => { const x = de(r, id); const tarde = !x.hechos && x.primeraLlegada != null && x.llegadaPedida != null ? Math.max(0, x.primeraLlegada - x.llegadaPedida - (x.tolerancia ?? 15)) : 0; return (x.viajes.length && !(x.faltan > 0) ? 0 : 1440) + (x.tardeCorte ? 1000 : 0) + tarde + (x.esperaTotal ?? 0) }
  let frenados = 0
  for (let a = 420; a <= 600; a += 30) for (let b = 420; b <= 660; b += 30) for (const m3 of [16, 32, 48]) {
    const ps = [ped("a", "obra A", m3, a, { metodo_descarga: "bomba" }), ped("b", "obra B", 24, b, {}, PB), ped("c", "obra C", 16, a + 60), ped("d", "obra D", 16, b + 90, {}, PB)]
    const camiones = [cam(1, PA), cam(2, PA), cam(3, PB)]
    const e = { base: BASE, plantas: PLANTAS, camiones, pedidos: ps, traslado: TRASLADO }
    const sug = R.sugerirReparto(e)
    const base = R.armarDia({ ...e, config: { cruzar: false, arranques: { c1: PA, c2: PA, c3: PB } } })
    assert.ok(peso(sug, "a") <= peso(base, "a") + 0.5, `${hh(a)}/${hh(b)}/${m3}: bomba ${peso(sug, "a")} > ${peso(base, "a")}`)
    assert.deepEqual(controlar(sug, e, "bomba"), [])
    const con = R.armarDia({ ...e, config: { cruzar: true, arranques: { c1: PA, c2: PA, c3: PB } } })
    if (peso(con, "a") > peso(base, "a") + 0.5 && R.costoDelDia(con, camiones)[0] < R.costoDelDia(sug, camiones)[0]) frenados++
  }
  assert.ok(frenados > 0, "ningún caso donde cruzar mejoraba el total a costa de la bomba")
})

// ── Poda de traslados innecesarios (17/12): ningún camión con un traslado que se puede sacar sin empeorar nada ──
test("poda: en el día inventado de la práctica ningún camión tiene un traslado que se saca sin que ningún pedido empeore", () => {
  const v = D.armarVistaDia(Pr.datosInventado(FECHA, [{ id: "can", name: "Canning" }, { id: "hud", name: "Hudson" }]))
  // Antes de la poda, practica-c1 y practica-c2 todo el día donde durmieron daban 1 traslado menos sin nada peor
  const sinPoda = R.sugerirReparto({ ...v.entrada, sinPoda: true })
  assert.deepEqual([sinPoda.costo, v.resultado.costo], [[47, 4], [47, 3]])
  assert.ok(Object.values(v.resultado.config.topes || {}).includes(0), "la poda no dejó ningún camión sin traslados")
  for (const c of v.camiones) {
    if (!c.amanece) continue
    const i = R.impactoCamion(v.entrada, R.moverTodoElDia(v.vigente, c.id, c.amanece), v.sugerido, c.id)
    const nadaPeor = [i.atrasoExtra, i.pedidosTardeExtra, i.esperaExtra, i.tardeExtra].every((x) => x <= 0)
    assert.ok(!(nadaPeor && i.trasladosExtra < 0), `${c.patente}: ${JSON.stringify(i)}`)
  }
})

test("poda: 600 días al azar en dos plantas, nunca peor que sin poda ([fuertes, atraso], bomba) ni con más traslados; sin choques", () => {
  // Semilla fija (mulberry32): los mismos días en cada corrida
  let semilla = 20261217
  const azar = () => { semilla = (semilla + 0x6d2b79f5) | 0; let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const entre = (a, b) => a + Math.floor(azar() * (b - a + 1))
  // El peso de un pedido como en el motor (pesoPedido): sin camiones, corte, primer camión tarde y esperas; bomba ×2
  const peso = (x) => {
    const tarde = !x.hechos && x.primeraLlegada != null && x.llegadaPedida != null ? Math.max(0, x.primeraLlegada - x.llegadaPedida - (x.tolerancia ?? 15)) : 0
    return ((!x.viajes.length || (x.faltan ?? 0) > 0 ? 1440 : 0) + (x.tardeCorte ? 1000 : 0) + tarde + (x.esperaTotal ?? 0)) * (x.conBomba ? R.REGLAS_REPARTO.pesoBomba : 1)
  }
  const fuertes = (r) => Math.round(r.pedidos.filter((x) => x.prioridad === "fuerte").reduce((s, x) => s + peso(x), 0))
  const bombas = (r) => r.pedidos.filter((x) => x.conBomba).reduce((s, x) => s + peso(x), 0)
  const errores = []
  let antes = 0, despues = 0, ms = 0
  const N = 600
  for (let i = 0; i < N; i++) {
    const camiones = Array.from({ length: entre(2, 7) }, (_, k) => cam(k + 1, azar() < 0.5 ? PA : PB))
    const prioridades = {}
    const pedidos = Array.from({ length: entre(2, 8) }, (_, k) => {
      const plant = azar() < 0.5 ? PA : PB
      const bomba = azar() < 0.25
      const id = `p${k}`
      if (azar() < 0.1) prioridades[id] = azar() < 0.5 ? "normal" : "fuerte"
      const idaOtras = azar() < 0.3 ? { idaOtras: { [plant === PA ? PB : PA]: entre(10, 45) } } : {}
      const o = { metodo_descarga: bomba ? "bomba" : "directo", viaje_min: entre(10, 50), m3_por_viaje: bomba && azar() < 0.5 ? 3 : 8 }
      return ped(id, `obra ${k + 1}`, entre(1, 12) * 4, entre(24, 64) * 15, o, plant, { corte: azar() < 0.3 ? entre(60, 72) * 15 : null, ...idaOtras })
    })
    const e = { base: BASE, plantas: PLANTAS, camiones, pedidos, traslado: TRASLADO, prioridades, perfil: ["med", "rec", "seg"][i % 3] }
    const lab = `día ${i}`
    let t = performance.now()
    const sug = R.sugerirReparto(e)
    ms += performance.now() - t
    // Sin poda = la sugerencia de antes; base = cada uno donde amaneció, sin cruces
    const viejo = R.sugerirReparto({ ...e, sinPoda: true })
    const base = R.armarDia({ ...e, config: { cruzar: false, arranques: Object.fromEntries(camiones.map((c) => [c.id, c.amanece])) } })
    if (fuertes(sug) > fuertes(viejo)) errores.push(`${lab}: fuertes ${fuertes(sug)} > ${fuertes(viejo)}`)
    if (fuertes(sug) === fuertes(viejo) && sug.costo[0] > viejo.costo[0]) errores.push(`${lab}: atraso ${sug.costo[0]} > ${viejo.costo[0]}`)
    if (sug.costo[1] > viejo.costo[1]) errores.push(`${lab}: traslados ${sug.costo[1]} > ${viejo.costo[1]}`)
    if (!(fuertes(sug) < fuertes(base) || bombas(sug) <= bombas(base) + 0.5)) errores.push(`${lab}: la bomba queda peor que sin cruces`)
    // La sugerencia trae su config: rearmarla así da el mismo día
    if (JSON.stringify(R.armarDia({ ...e, config: sug.config }).viajes) !== JSON.stringify(sug.viajes)) errores.push(`${lab}: con su config no da lo mismo`)
    errores.push(...controlar(sug, e, lab))
    antes += viejo.costo[1]; despues += sug.costo[1]
  }
  assert.deepEqual(errores.slice(0, 15), [])
  assert.ok(despues < antes, `traslados: ${despues} con poda, ${antes} sin`)
  assert.ok(ms / N < 50, `la sugerencia tarda ${(ms / N).toFixed(1)} ms por día`)
})
