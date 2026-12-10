// Pruebas de la fase 0c-1: permisos, contraseñas, sesión firmada y reglas de ingreso.
// Sin base ni red. Los valores de contraseña son de prueba ("prueba123").
import { test } from "node:test"
import assert from "node:assert/strict"
import * as P from "../permisos.ts"
import * as C from "../auth/clave.ts"
import * as T from "../auth/token.ts"
import * as I from "../auth/ingreso.ts"

// ---------------------------------------------------------------- permisos
test("plantillas: gerencial todo, operario ve + agregar muestra, consulta solo ve", () => {
  const g = P.plantilla("gerencial")
  const o = P.plantilla("operario")
  const c = P.plantilla("consulta")
  for (const s of P.SECCIONES) {
    for (const a of P.ACCIONES) {
      const existe = s.acciones.includes(a)
      assert.equal(g[s.clave][a], existe, `gerencial ${s.clave}.${a}`)
      const verC = existe && a === "ver" && s.clave !== "usuarios"
      assert.equal(c[s.clave][a], verC, `consulta ${s.clave}.${a}`)
      assert.equal(o[s.clave][a], verC || (s.clave === "historial" && a === "cargar"), `operario ${s.clave}.${a}`)
    }
  }
})

test("gerencial puede todo lo que no se le sacó (lo que falta o no es booleano = sí)", () => {
  const u = { tipo: "gerencial", permisos: {} }
  assert.equal(P.puedeCon(u, "historial", "borrar"), true)
  assert.equal(P.puedeCon(u, "usuarios", "ver"), true)
  assert.equal(P.puedeCon(u, "recuentos", "cargar"), true)
  assert.equal(P.puedeCon({ tipo: "gerencial", permisos: null }, "formulas", "borrar"), true)
  assert.equal(P.puedeCon({ tipo: "gerencial", permisos: { formulas: { cargar: "false" } } }, "formulas", "cargar"), true, "solo un false de verdad le saca")
  // las acciones que no existen dan false igual
  assert.equal(P.puedeCon(u, "despacho", "editar"), false)
  assert.equal(P.puedeCon(u, "mantenimiento", "editar"), false)
})

test("gerencial: un false explícito le saca la acción (Fernando sin cargar/editar/borrar fórmulas)", () => {
  let p = P.plantilla("gerencial")
  p = P.cambiarPermiso(p, "formulas", "cargar", false, "gerencial")
  p = P.cambiarPermiso(p, "formulas", "editar", false, "gerencial")
  p = P.cambiarPermiso(p, "formulas", "borrar", false, "gerencial")
  assert.deepEqual(p.formulas, { ver: true, cargar: false, editar: false, borrar: false })
  const fer = { name: "Fernando Maldonado", tipo: "gerencial", permisos: JSON.parse(JSON.stringify(p)) }
  for (const a of ["cargar", "editar", "borrar"]) assert.equal(P.puedeCon(fer, "formulas", a), false, `formulas.${a}`)
  assert.equal(P.puedeCon(fer, "formulas", "ver"), true)
  assert.equal(P.puedeCon(fer, "historial", "borrar"), true, "lo demás sigue")
  assert.equal(P.puedeCon(fer, "usuarios", "ver"), true)
  // se guarda tal cual (normalizar con el tipo no lo vuelve a tildar)
  assert.deepEqual(P.normalizarPermisos(p, "gerencial").formulas, p.formulas)
  // sin el tipo, normalizar es como siempre (lo que falta = no)
  assert.equal(P.normalizarPermisos({}, "operario").formulas.ver, false)
})

test("gerencial: Usuarios no se le puede sacar; a otro tipo no se le puede dar", () => {
  const sinUsuarios = { tipo: "gerencial", permisos: { usuarios: { ver: false } } }
  assert.equal(P.puedeCon(sinUsuarios, "usuarios", "ver"), true)
  assert.equal(P.normalizarPermisos({ usuarios: { ver: false } }, "gerencial").usuarios.ver, true)
  const p = P.cambiarPermiso(P.plantilla("gerencial"), "usuarios", "ver", false, "gerencial")
  assert.equal(p.usuarios.ver, true)
  assert.equal(P.puedeCon({ tipo: "operario", permisos: { usuarios: { ver: true } } }, "usuarios", "ver"), false)
})

test("gerencial: destildar ver le saca todo de la sección; lo quitado figura en las diferencias y en Actividad", () => {
  const p = P.cambiarPermiso(P.plantilla("gerencial"), "laboratorio", "ver", false, "gerencial")
  assert.deepEqual(p.laboratorio, { ver: false, cargar: false, editar: false, borrar: false })
  assert.equal(P.puedeCon({ tipo: "gerencial", permisos: p }, "laboratorio", "ver"), false)
  const q = P.cambiarPermiso(P.plantilla("gerencial"), "formulas", "borrar", false, "gerencial")
  assert.deepEqual(P.diferenciasConPlantilla("gerencial", q), [{ seccion: "formulas", accion: "borrar", valor: false, plantilla: true }])
  assert.deepEqual(P.cambiosDePermisos(P.plantilla("gerencial"), q, "gerencial", "gerencial"), { "Fórmulas y materiales · borrar": "sí → no" })
  assert.deepEqual(P.cambiosDePermisos({}, P.plantilla("gerencial"), "gerencial", "gerencial"), {}, "un gerencial sin matriz guardada = todo")
})

test("usuarios no se habilita por persona", () => {
  const u = { tipo: "operario", permisos: { usuarios: { ver: true, cargar: true, editar: true, borrar: true } } }
  assert.equal(P.puedeCon(u, "usuarios", "ver"), false)
})

test("claves que faltan = false, acciones que no existen = false, basura normalizada", () => {
  assert.equal(P.puedeCon({ tipo: "operario", permisos: {} }, "programacion", "ver"), false)
  assert.equal(P.puedeCon({ tipo: "operario", permisos: { despacho: { editar: true } } }, "despacho", "editar"), false)
  assert.equal(P.puedeCon({ tipo: "operario", permisos: { laboratorio: { cargar: "true" } } }, "laboratorio", "cargar"), false)
  assert.equal(P.puedeCon(null, "programacion", "ver"), false)
  assert.equal(P.puedeCon({ tipo: "raro", permisos: P.plantilla("gerencial") }, "programacion", "borrar"), true, "tipo inválido = consulta, pero usa su matriz")
  for (const basura of [null, undefined, 3, "x", [], [1], { programacion: [] }, { programacion: null }]) {
    const n = P.normalizarPermisos(basura)
    assert.deepEqual(Object.keys(n), P.SECCIONES.map((s) => s.clave))
    for (const s of P.SECCIONES) for (const a of P.ACCIONES) assert.equal(n[s.clave][a], false)
  }
  // cargar implica ver
  const n = P.normalizarPermisos({ laboratorio: { cargar: true } })
  assert.equal(n.laboratorio.ver, true)
  // recuentos no tiene "ver"
  assert.equal(P.normalizarPermisos({ recuentos: { ver: true, cargar: true } }).recuentos.ver, false)
})

test("cambiarPermiso: tildar cargar tilda ver; destildar ver destilda todo", () => {
  let p = P.plantilla("consulta")
  p = P.cambiarPermiso(p, "historial", "editar", true)
  assert.equal(p.historial.ver, true)
  assert.equal(p.historial.editar, true)
  p = P.cambiarPermiso(p, "historial", "ver", false)
  assert.deepEqual(p.historial, { ver: false, cargar: false, editar: false, borrar: false })
  p = P.cambiarPermiso(p, "recuentos", "cargar", true)
  assert.equal(p.recuentos.cargar, true)
  assert.equal(p.recuentos.ver, false)
})

test("puedeAjustarPedido: editar todos; cargar solo los propios (respuesta 18.4)", () => {
  const titan = { name: "Titan Concretus", tipo: "operario", permisos: { programacion: { ver: true, cargar: true, editar: true } } }
  const felipe = { name: "Felipe Calvo", tipo: "operario", permisos: { programacion: { ver: true, cargar: true } } }
  const joaquin = { name: "Joaquin Graham", tipo: "consulta", permisos: P.plantilla("consulta") }
  const jefe = { name: "Bautista Caputo", tipo: "gerencial", permisos: {} }
  assert.equal(P.puedeAjustarPedido(titan, { created_by: "Felipe Calvo" }), true)
  assert.equal(P.puedeAjustarPedido(jefe, { created_by: null }), true)
  assert.equal(P.puedeAjustarPedido(felipe, { created_by: "Felipe Calvo" }), true)
  assert.equal(P.puedeAjustarPedido(felipe, { created_by: "  FELIPE  calvó " }), true, "normaliza como el login")
  assert.equal(P.puedeAjustarPedido(felipe, { created_by: "Titan Concretus" }), false)
  assert.equal(P.puedeAjustarPedido(felipe, { created_by: null }), false)
  assert.equal(P.puedeAjustarPedido(felipe, null), false)
  assert.equal(P.puedeAjustarPedido({ name: "Joaquin Graham", ...joaquin }, { created_by: "Joaquin Graham" }), false)
})

test("diferencias con la plantilla y cambios para Actividad", () => {
  const p = P.cambiarPermiso(P.plantilla("operario"), "laboratorio", "cargar", true)
  const d = P.diferenciasConPlantilla("operario", p)
  assert.deepEqual(d, [{ seccion: "laboratorio", accion: "cargar", valor: true, plantilla: false }])
  assert.deepEqual(P.diferenciasConPlantilla("gerencial", {}), [])
  assert.deepEqual(P.cambiosDePermisos(P.plantilla("operario"), p), { "Laboratorio · cargar": "no → sí" })
})

test("seccionDeRuta", () => {
  assert.equal(P.seccionDeRuta("/calidad"), "laboratorio")
  assert.equal(P.seccionDeRuta("/calidad?tab=rotura"), "laboratorio")
  assert.equal(P.seccionDeRuta("/historial-despachos"), "historial")
  assert.equal(P.seccionDeRuta("/plantista"), "despacho")
  assert.equal(P.seccionDeRuta("/actividad"), "usuarios")
  assert.equal(P.seccionDeRuta("/"), null)
  assert.equal(P.seccionDeRuta("/logistica/tiempos"), null)
  assert.equal(P.seccionDeRuta("/informes"), null)
})

// ---------------------------------------------------------------- contraseñas
test("hash y verificación", async () => {
  const h = await C.hashClave("prueba123")
  assert.match(h, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/)
  assert.ok(!h.includes("prueba123"))
  assert.equal(await C.verificarClave("prueba123", h), true)
  assert.equal(await C.verificarClave("Prueba123", h), false, "distingue mayúsculas")
  assert.equal(await C.verificarClave("otra", h), false)
  const h2 = await C.hashClave("prueba123")
  assert.notEqual(h, h2, "sal aleatoria")
})

test("hash con otro formato o basura: false sin tirar error", async () => {
  for (const malo of [null, undefined, "", "texto", "bcrypt$x$y", "scrypt$abc$8$1$AAAA$BBBB", "scrypt$16384$8$1$$", "scrypt$99999999$8$1$AAAA$BBBB"]) {
    assert.equal(await C.verificarClave("prueba123", malo), false, String(malo))
  }
  assert.equal(await C.verificarClave(undefined, await C.hashClave("prueba123")), false)
})

test("validación de la contraseña nueva", () => {
  assert.equal(C.validarClaveNueva("Ana Prueba", "prueba123"), null)
  assert.match(C.validarClaveNueva("Ana Prueba", "abc"), /al menos 6/)
  assert.match(C.validarClaveNueva("Ana Prueba", "ana prueba"), /tu nombre/)
  assert.match(C.validarClaveNueva("Ana Prueba", " prueba123 "), /espacios/)
  // la común de antes no sirve como contraseña nueva (sin escribirla acá: se arma con esClaveComun)
  assert.equal(C.esClaveComun("prueba123"), false)
})

// ---------------------------------------------------------------- sesión firmada
test("token: firma, adulterado, vencido, sin secreto", () => {
  const viejo = process.env.SESION_SECRETO
  process.env.SESION_SECRETO = "x".repeat(48)
  const ahora = Date.now()
  const t = T.firmarSesion({ u: "u-1", v: 3, e: ahora + 60000 })
  assert.deepEqual(T.leerSesion(t, ahora), { u: "u-1", v: 3, e: ahora + 60000 })
  // adulterado: otro contenido con la misma firma
  const [cuerpo, firma] = t.split(".")
  const otro = Buffer.from(JSON.stringify({ u: "u-2", v: 3, e: ahora + 60000 })).toString("base64url")
  assert.equal(T.leerSesion(`${otro}.${firma}`, ahora), null)
  assert.equal(T.leerSesion(`${cuerpo}.${firma.slice(0, -2)}xx`, ahora), null)
  assert.equal(T.leerSesion("basura", ahora), null)
  assert.equal(T.leerSesion("", ahora), null)
  assert.equal(T.leerSesion(null, ahora), null)
  // vencido
  assert.equal(T.leerSesion(t, ahora + 60001), null)
  // otro secreto
  process.env.SESION_SECRETO = "y".repeat(48)
  assert.equal(T.leerSesion(t, ahora), null)
  // sin secreto (o corto)
  process.env.SESION_SECRETO = "corto"
  assert.throws(() => T.firmarSesion({ u: "u-1", v: 1, e: ahora + 1 }), (e) => e.codigo === "sin_secreto")
  delete process.env.SESION_SECRETO
  assert.throws(() => T.leerSesion(t, ahora), (e) => e.codigo === "sin_secreto")
  if (viejo !== undefined) process.env.SESION_SECRETO = viejo
})

// ---------------------------------------------------------------- reglas de ingreso
const AHORA = new Date("2026-10-07T10:00:00Z")
const cred = (o = {}) => ({ clave_hash: null, debe_cambiar: false, permite_clave_comun: false, intentos_fallidos: 0, bloqueado_hasta: null, ...o })
// Para las pruebas: la "común" es "comun-prueba" y el hash "H" corresponde a "prueba123"
const esComun = (c) => c === "comun-prueba"
const verificar = (c, h) => h === "H" && c === "prueba123"
const entrar = (credencial, clave, activo = true) => I.decidirIngreso({ credencial, activo, clave, ahora: AHORA, verificar, esComun })

test("1. inexistente o inactivo", async () => {
  const r = await entrar(cred({ clave_hash: "H" }), "prueba123", false)
  assert.equal(r.ok, false)
  assert.equal(r.error, I.ERROR_INCORRECTO)
  assert.equal(r.cambios, null)
})

test("2. sin bloqueo por intentos: con bloqueado_hasta vigente entra igual", async () => {
  const r = await entrar(cred({ clave_hash: "H", bloqueado_hasta: new Date(AHORA.getTime() + 4.2 * 60000).toISOString() }), "prueba123")
  assert.equal(r.ok, true)
  assert.equal(r.cambios.bloqueado_hasta, null)
  const r2 = await entrar(cred({ clave_hash: "H", bloqueado_hasta: new Date(AHORA.getTime() - 1000).toISOString() }), "prueba123")
  assert.equal(r2.ok, true)
  assert.equal(r2.cambios.bloqueado_hasta, null)
})

test("3. con contraseña propia vale solo esa (la común ya no, aunque siga permitida)", async () => {
  assert.equal((await entrar(cred({ clave_hash: "H", permite_clave_comun: true }), "prueba123")).ok, true)
  const r = await entrar(cred({ clave_hash: "H", permite_clave_comun: true }), "comun-prueba")
  assert.equal(r.ok, false)
  assert.equal(r.cambios.intentos_fallidos, 1)
})

test("4. primer ingreso con la común: entra y tiene que elegir", async () => {
  const r = await entrar(cred({ permite_clave_comun: true, debe_cambiar: true }), "comun-prueba")
  assert.equal(r.ok, true)
  assert.equal(r.debeCambiar, true)
  const r2 = await entrar(cred({ permite_clave_comun: true, debe_cambiar: false }), "comun-prueba")
  assert.equal(r2.debeCambiar, true, "con la común siempre tiene que elegir")
})

test("5. sin contraseña ni primer ingreso (o sin fila)", async () => {
  assert.equal((await entrar(cred(), "comun-prueba")).error, I.ERROR_SIN_CLAVE)
  assert.equal((await entrar(null, "comun-prueba")).error, I.ERROR_SIN_CLAVE)
})

test("6. contraseña mal suma intentos y nunca bloquea", async () => {
  const r = await entrar(cred({ clave_hash: "H", intentos_fallidos: 3 }), "mal")
  assert.deepEqual(r.cambios, { intentos_fallidos: 4 })
  assert.equal(r.error, I.ERROR_INCORRECTO)
  const r5 = await entrar(cred({ clave_hash: "H", intentos_fallidos: 40 }), "mal")
  assert.equal(r5.ok, false)
  assert.deepEqual(r5.cambios, { intentos_fallidos: 41 })
  assert.equal(r5.error, I.ERROR_INCORRECTO)
})

test("7. bien: intentos a cero y último ingreso; alta o blanqueo pide cambiarla", async () => {
  const r = await entrar(cred({ clave_hash: "H", intentos_fallidos: 2 }), "prueba123")
  assert.equal(r.ok, true)
  assert.equal(r.debeCambiar, false)
  assert.deepEqual(r.cambios, { intentos_fallidos: 0, bloqueado_hasta: null, ultimo_ingreso_at: AHORA.toISOString() })
  const r2 = await entrar(cred({ clave_hash: "H", debe_cambiar: true }), "prueba123")
  assert.equal(r2.debeCambiar, true)
})

test("con las funciones reales: después de elegir la suya, la común ya no vale", async () => {
  const h = await C.hashClave("prueba123")
  const real = (credencial, clave) => I.decidirIngreso({ credencial, activo: true, clave, ahora: AHORA, verificar: C.verificarClave, esComun: C.esClaveComun })
  const elegida = cred({ clave_hash: h, permite_clave_comun: false })
  assert.equal((await real(elegida, "prueba123")).ok, true)
  // cualquier texto que no sea su contraseña falla, incluida la común (no la escribimos: probamos que
  // ninguna variante de mayúsculas de la propia entra)
  assert.equal((await real(elegida, "PRUEBA123")).ok, false)
})

test("mensaje después del intento fallido atómico (registrar_ingreso_fallido)", () => {
  const ahora = new Date("2026-10-07T10:00:00Z")
  assert.equal(I.errorTrasIntentoFallido({ intentos: 3, bloqueado: null, ya_bloqueado: false }, ahora), I.ERROR_INCORRECTO)
  // aunque la base deje bloqueado_hasta, ya no se bloquea: mismo mensaje
  const hasta = new Date(ahora.getTime() + 10 * 60000).toISOString()
  assert.equal(I.errorTrasIntentoFallido({ intentos: 0, bloqueado: hasta, ya_bloqueado: true }, ahora), I.ERROR_INCORRECTO)
  // bloqueo vencido o sin fila
  assert.equal(I.errorTrasIntentoFallido({ intentos: 1, bloqueado: new Date(ahora.getTime() - 1).toISOString(), ya_bloqueado: false }, ahora), I.ERROR_INCORRECTO)
  assert.equal(I.errorTrasIntentoFallido(null, ahora), I.ERROR_INCORRECTO)
})

// Matriz guardada hoy (22/10/2026) para los 3 gerenciales: la plantilla vieja completa, con false en acciones que no existen
const MATRIZ_GERENCIAL_HOY = {"carga":{"ver":true,"borrar":false,"cargar":true,"editar":true},"flota":{"ver":true,"borrar":true,"cargar":true,"editar":true},"clientes":{"ver":true,"borrar":true,"cargar":true,"editar":true},"despacho":{"ver":true,"borrar":false,"cargar":true,"editar":false},"formulas":{"ver":true,"borrar":true,"cargar":true,"editar":true},"usuarios":{"ver":true,"borrar":false,"cargar":false,"editar":false},"historial":{"ver":true,"borrar":true,"cargar":true,"editar":true},"recuentos":{"ver":false,"borrar":false,"cargar":true,"editar":false},"laboratorio":{"ver":true,"borrar":true,"cargar":true,"editar":true},"programacion":{"ver":true,"borrar":true,"cargar":true,"editar":true},"mantenimiento":{"ver":true,"borrar":true,"cargar":true,"editar":false},"materia_prima":{"ver":true,"borrar":true,"cargar":true,"editar":true}}

test("gerenciales de hoy: ni con la matriz guardada ni con {} (el script) pierden nada de la regla vieja", () => {
  const hoy = MATRIZ_GERENCIAL_HOY
  for (const permisos of [hoy, {}]) {
    const u = { name: "Fernando Maldonado", tipo: "gerencial", permisos }
    for (const s of P.SECCIONES) for (const a of P.ACCIONES) {
      const reglaVieja = P.existeAccion(s.clave, a) // gerencial = todo lo que existe
      assert.equal(P.puedeCon(u, s.clave, a), reglaVieja, `${s.clave}.${a} con ${permisos === hoy ? "la matriz de hoy" : "{}"}`)
    }
  }
})

test("se guarda solo lo que se le saca a un gerencial; los demás, la matriz completa", () => {
  assert.deepEqual(P.permisosParaGuardar(P.plantilla("gerencial"), "gerencial"), {})
  assert.deepEqual(P.permisosParaGuardar(MATRIZ_GERENCIAL_HOY, "gerencial"), {}, "los false de acciones que no existen no se guardan")
  let p = P.plantilla("gerencial")
  for (const a of ["cargar", "editar", "borrar"]) p = P.cambiarPermiso(p, "formulas", a, false, "gerencial")
  const guardado = P.permisosParaGuardar(p, "gerencial")
  assert.deepEqual(guardado, { formulas: { cargar: false, editar: false, borrar: false } })
  assert.deepEqual(P.permisosParaGuardar({ usuarios: { ver: false } }, "gerencial"), {}, "usuarios no se guarda")
  // lo guardado se vuelve a leer igual
  const fer = { tipo: "gerencial", permisos: guardado }
  assert.equal(P.puedeCon(fer, "formulas", "editar"), false)
  assert.equal(P.puedeCon(fer, "formulas", "ver"), true)
  assert.equal(P.puedeCon(fer, "programacion", "borrar"), true)
  // operario: la matriz completa normalizada, como siempre
  const op = P.permisosParaGuardar({ laboratorio: { cargar: true } }, "operario")
  assert.equal(op.laboratorio.ver, true)
  assert.equal(op.historial.cargar, false)
})

test("puedeVincularDesdePedido: con cargar, con editar; con solo ver, no; gerencial al que se le sacó Programación, no", () => {
  const op = (p) => ({ tipo: "operario", permisos: { programacion: p } })
  assert.equal(P.puedeVincularDesdePedido(op({ ver: true, cargar: true })), true)
  assert.equal(P.puedeVincularDesdePedido(op({ ver: true, editar: true })), true)
  assert.equal(P.puedeVincularDesdePedido(op({ ver: true })), false)
  assert.equal(P.puedeVincularDesdePedido({ tipo: "consulta", permisos: {} }), false)
  assert.equal(P.puedeVincularDesdePedido({ tipo: "gerencial", permisos: {} }), true)
  assert.equal(P.puedeVincularDesdePedido({ tipo: "gerencial", permisos: { programacion: { cargar: false, editar: false } } }), false)
  assert.equal(P.puedeVincularDesdePedido(null), false)
})

// ---------------------------------------------------------------- fórmula sin artículo (10/12/2026)
test("puedeVincularOtraPlanta: gerencial o programacion.editar; solo cargar o solo ver, no", () => {
  const op = (p) => ({ tipo: "operario", permisos: { programacion: p } })
  assert.equal(P.puedeVincularOtraPlanta({ tipo: "gerencial", permisos: {} }), true)
  // Un gerencial al que se le sacó Programación sigue pudiendo (es gerencial)
  assert.equal(P.puedeVincularOtraPlanta({ tipo: "gerencial", permisos: { programacion: { cargar: false, editar: false } } }), true)
  assert.equal(P.puedeVincularOtraPlanta(op({ ver: true, editar: true })), true)
  assert.equal(P.puedeVincularOtraPlanta(op({ ver: true, cargar: true })), false)
  assert.equal(P.puedeVincularOtraPlanta(op({ ver: true })), false)
  assert.equal(P.puedeVincularOtraPlanta({ tipo: "consulta", permisos: {} }), false)
  assert.equal(P.puedeVincularOtraPlanta(null), false)
})

test("puedeVincularFormula: quien vincula desde el pedido o un gerencial; formulas.editar solo, no", () => {
  assert.equal(P.puedeVincularFormula({ tipo: "operario", permisos: { programacion: { ver: true, cargar: true } } }), true)
  assert.equal(P.puedeVincularFormula({ tipo: "operario", permisos: { formulas: { ver: true, editar: true } } }), false)
  assert.equal(P.puedeVincularFormula({ tipo: "gerencial", permisos: { programacion: { cargar: false, editar: false } } }), true)
  assert.equal(P.puedeVincularFormula({ tipo: "operario", permisos: { formulas: { ver: true, cargar: true } } }), false)
  assert.equal(P.puedeVincularFormula({ tipo: "operario", permisos: { programacion: { ver: true } } }), false)
  assert.equal(P.puedeVincularFormula({ tipo: "gerencial", permisos: {} }), true)
  assert.equal(P.puedeVincularFormula(null), false)
})

// ---------------------------------------------------------------- precio por m³ de la NP (16/11/2026)
test("precios_np: gerencial sí por defecto; operario y consulta no; se tilda por persona; un false le saca al gerencial", () => {
  assert.ok(P.SECCIONES.some((s) => s.clave === "precios_np" && s.acciones.join() === "editar" && s.rutas.length === 0))
  const ger = { name: "Juan Oreguy", tipo: "gerencial", permisos: {} }
  assert.equal(P.puedeCon(ger, "precios_np", "editar"), true)
  assert.equal(P.puedeVerPrecioNp(ger), true)
  assert.equal(P.puedeVerPrecioNp(ger, { created_by: "Otro" }), true, "un gerencial ajusta cualquier pedido")
  // operario con la plantilla (como Titan o David) y consulta: no
  const titan = { name: "Titan Concretus", tipo: "operario", permisos: P.plantilla("operario") }
  assert.equal(P.plantilla("operario").precios_np.editar, false)
  assert.equal(P.puedeVerPrecioNp(titan), false)
  assert.equal(P.puedeVerPrecioNp({ tipo: "consulta", permisos: P.plantilla("consulta") }), false)
  // Felipe: operario con programación cargar y la casilla tildada → solo en sus pedidos
  let p = P.cambiarPermiso(P.plantilla("operario"), "programacion", "cargar", true)
  p = P.cambiarPermiso(p, "precios_np", "editar", true)
  assert.equal(p.precios_np.ver, false, "la sección no tiene ver")
  const felipe = { name: "Felipe", tipo: "operario", permisos: p }
  assert.equal(P.puedeVerPrecioNp(felipe), true)
  assert.equal(P.puedeVerPrecioNp(felipe, { created_by: "felipe" }), true)
  assert.equal(P.puedeVerPrecioNp(felipe, { created_by: "Juan Oreguy" }), false, "pedido ajeno sin programacion.editar")
  // gerencial con un false explícito: no
  const sinPrecio = { name: "Fernando Maldonado", tipo: "gerencial", permisos: P.permisosParaGuardar(P.cambiarPermiso(P.plantilla("gerencial"), "precios_np", "editar", false, "gerencial"), "gerencial") }
  assert.deepEqual(sinPrecio.permisos.precios_np, { editar: false })
  assert.equal(P.puedeVerPrecioNp(sinPrecio), false)
  // la matriz completa la incluye
  assert.ok("precios_np" in P.normalizarPermisos({}, "operario"))
  assert.deepEqual(P.cambiosDePermisos(P.plantilla("operario"), p, "operario", "operario")["Precio en la NP · editar"], "no → sí")
})
