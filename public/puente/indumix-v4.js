/*
 * Puente Rebucret · lectura de Indumix · versión 4 «lee todo».
 * Specs: docs/specs/2026-12-17-puente-lectura-pestana.md y docs/specs/2026-12-23-puente-lee-todo.md
 *
 * Corre en una pestaña propia con el origen de Indumix (http://192.168.0.10), arrancado con el marcador «Puente v4»
 * que se copia desde /carga › Recetas de la planta › Puente de la planta (fija este archivo con su huella: este archivo
 * NO se edita después de instalado; un arreglo es v5).
 * Lee Indumix y sube al sistema el estado en vivo y las cargas que ve (por el contador), como el v3. Además (v4):
 * - lee aparte del núcleo la humedad, las balanzas, las alarmas, los totales y el agua extra (`variables_extra`); una
 *   variable que hace fallar el pedido queda en cuarentena y el núcleo sigue;
 * - registra los cortes (Indumix sin responder) y lo que hacen los operarios a mano (suspender, PARAR, agua extra,
 *   balanzas que se mueven fuera de un ciclo) para marcar la carga «con intervención manual»;
 * - lee las 20 recetas: siempre la que está abierta en el editor (sin escribir) y, con la llave `lee_recetas`, todas
 *   moviendo el índice de la pantalla RECETAS (`Receta.neReceta`), con la planta quieta, y la deja como estaba;
 * - todos los pedidos a Indumix pasan por un turnero (de a uno, ≤ 2 por segundo, ≤ 60 variables) con freno por demora.
 *
 * Reglas (no se cambian sin una spec nueva):
 * - NO maneja la planta y NUNCA impide ni demora que se apriete un botón o se abra una compuerta: no arranca, no para,
 *   no suspende, no agrega agua, no cambia la selección (@GV.nReceta) ni las recetas (NUNCA escribe Receta.beReceta ni
 *   Receta.Receta_Editar.*).
 * - Las ÚNICAS escrituras posibles son los índices de pantalla `Receta.neReceta` (1 a 20) y `Receta.neReporte` (1 a
 *   10), en `escribirIndice`, solo con su llave prendida en el sistema, en «reposo seguro» y siempre dejando el valor
 *   que tenía. Ver ESCRITURAS.
 * - Sin dependencias, JS plano, todo texto con textContent.
 *
 * Sin `window` (pruebas con `vm`), solo define las funciones puras en `PuenteRebucret` y no corre nada.
 */
;(function (raiz) {
  "use strict"

  var VERSION = 4
  var ORIGENES = ["http://192.168.0.10"]
  var CLAVE_CODIGO = "rebucret_puente_codigo"
  var CLAVE_COLA = "rebucret_puente_cola"
  var CLAVE_RECHAZADOS = "rebucret_puente_rechazados"
  var CLAVE_MEMO = "rebucret_puente_memo"
  // Índice de Indumix que el puente movió y todavía no confirmó que dejó como estaba (se guarda ANTES de escribir)
  var CLAVE_PENDIENTE = "rebucret_puente_indice_movido"
  var RE_CODIGO = /^rbp1\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/
  var RE_VARIABLE = /^(@GV|Receta)\.[A-Za-z0-9_.\[\]]{1,60}$/
  var COLA_MAX = 300
  var COLA_MAX_BYTES = 1024 * 1024
  var V = {
    contador: "@GV.Cont_Ciclo", receta: "@GV.nReceta", m3: "@GV.Registro.m3Carga", ciclos: "@GV.Registro.NCiclo", ciclo: "@GV.Registro.NaCiclo",
    m3_ciclo: "@GV.Registro.m3Ciclo", proceso: "Receta.Proceso", cliente: "@GV.Cliente", camion: "@GV.Camion", observacion: "@GV.Observacion",
    pb_inicio: "@GV.PB_INICIO", pb_parada: "@GV.PB_PARADA",
  }
  var NE_REPORTE = "Receta.neReporte"
  var PREFIJO_REPORTE = "Receta.Reporte_WEB."
  // Editor de la pantalla RECETAS (captura del 04/11). SOLO SE LEEN. La receta abierta en el editor es neReceta (la
  // escribe la pantalla de Indumix); @GV.nReceta es la elegida para CARGAR y no tiene nada que ver con editar.
  var V_RECETA = { abierta: "Receta.neReceta", guardar: "Receta.beReceta" }
  var MARCAS_RECETA = ["Receta.CopiaReceta", "Receta.PegaReceta", "Receta.ModifReceta", "Receta.CancelReceta"]
  var PREFIJO_RECETA = "Receta.Receta_Editar."
  // Campo → máximo aceptado (por m³; null = texto). Igual que CAMPOS_RECETA de lib/carga/indumix.ts (lo controla una prueba)
  var CAMPOS_RECETA = [
    ["Nombre", null], ["Arido1", 5000], ["Arido2", 5000], ["Arido3", 5000], ["Arido4", 5000], ["Cemento1", 2000], ["Cemento2", 2000],
    ["Agua1", 1000], ["Aditivo1", 100000], ["Aditivo2", 100000], ["SecArido1", 99], ["SecArido2", 99], ["SecArido3", 99], ["SecArido4", 99], ["Habilitado", 1],
  ]
  var VARIABLES_RECETA = [V_RECETA.abierta, V_RECETA.guardar].concat(MARCAS_RECETA, CAMPOS_RECETA.map(function (c) { return PREFIJO_RECETA + c[0] }))
  // Sin cambios nuevos durante este tiempo, lo editado se manda aunque la receta siga abierta en el editor
  var QUIETO_RECETA_MS = 60000
  // Ritmo (v3): lectura cada 1 s cargando y cada 3 s en reposo (los dos vienen de la configuración, con estos límites)
  var INTERVALO_MS = 3000, INTERVALO_MIN_MS = 2000, INTERVALO_MAX_MS = 5000
  var INTERVALO_CARGA_MS = 1000, INTERVALO_CARGA_MIN_MS = 1000, INTERVALO_CARGA_MAX_MS = 5000
  // En reposo, sin cambios ni eventos, un envío cada 60 s para que el sistema sepa que el puente sigue vivo
  var LATIDO_MS = 60000
  // v4 · Las ÚNICAS escrituras (6.1), con su rango. Congelado: no lo cambia la configuración.
  var ESCRITURAS = Object.freeze({ "Receta.neReceta": Object.freeze([1, 20]), "Receta.neReporte": Object.freeze([1, 10]) })
  // v4 · Presupuesto de pedidos a Indumix (7): la configuración solo puede hacerlo más conservador
  var PRESUPUESTO = Object.freeze({ min_entre_ms: 250, max_por_ventana: 20, ventana_ms: 10000, max_vars: 60, freno_mediana_ms: 600, freno_min: 5 })

  // ───────────────────────────── Funciones puras (se prueban) ─────────────────────────────

  function escaparXml(t) {
    return String(t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c] })
  }

  function decodificar(t) {
    return String(t)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)) })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)) })
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
  }

  /** El XML que manda la pantalla de Indumix para leer (los mismos datos de cliente que usa hmi.js). */
  function armarPedido(nombres) {
    var items = nombres.map(function (n) { return "<i><n>" + escaparXml(n) + "</n></i>" }).join("")
    return "<body><version>1.2</version><client>hmi.js</client><client_ver>1.6.40.150.09</client_ver><file_name>inicio.html</file_name>" +
      "<action>Read</action><item_list_size>" + nombres.length + "</item_list_size><item_list>" + items + "</item_list></body>"
  }

  /** `<i><n>VAR</n><v>valor</v></i>` → {VAR: "valor"}. Sin ningún `<i>`, error. */
  function parsearRespuesta(texto) {
    if (typeof texto !== "string") throw new Error("Indumix no respondió")
    var re = /<i>([\s\S]*?)<\/i>/g
    var m, out = {}, items = 0
    while ((m = re.exec(texto))) {
      items++
      var nm = /<n>([\s\S]*?)<\/n>/.exec(m[1])
      if (!nm) continue
      var vm = /<v>([\s\S]*?)<\/v>/.exec(m[1])
      out[decodificar(nm[1]).trim()] = vm ? decodificar(vm[1]) : ""
    }
    if (!items) throw new Error("Indumix respondió algo que no se entiende")
    return out
  }

  function numero(x) {
    if (typeof x === "number") return isFinite(x) ? x : null
    if (typeof x !== "string") return null
    var s = x.trim()
    if (!s || !/^-?[\d.,]+$/.test(s)) return null
    var c = s.lastIndexOf(","), p = s.lastIndexOf(".")
    if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")
    else if (c >= 0) s = s.replace(",", ".")
    var n = Number(s)
    return isFinite(n) ? n : null
  }
  function entero(x) { var n = numero(x); return n != null && Math.floor(n) === n ? n : null }
  /** Un índice de pantalla leído: entero 1..max; si no (vacío, no numérico, fuera de rango, sin la variable), null. */
  function indiceValido(x, max) { var n = entero(x); return n != null && n >= 1 && n <= max ? n : null }

  /** Rótulos por defecto de Indumix («Cliente», «Camion», «Observación») y vacío → null. */
  function textoPlanta(t) {
    if (t == null) return null
    var s = String(t).trim()
    if (!s) return null
    var k = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, "")
    if (k === "cliente" || k === "camion" || k === "observacion") return null
    return s
  }

  /**
   * LA ÚNICA escritura en Indumix (6.1): un índice de pantalla de la lista blanca ESCRITURAS (`Receta.neReceta` 1..20,
   * `Receta.neReporte` 1..10), con n entero en su rango. Cualquier otra cosa tira error ANTES de armar la dirección.
   * `pedir` es fetch (se cambia en las pruebas).
   */
  function escribirIndice(variable, n, pedir, origen) {
    if (typeof variable !== "string" || !Object.prototype.hasOwnProperty.call(ESCRITURAS, variable)) throw new Error("Variable fuera de la lista blanca")
    var r = ESCRITURAS[variable]
    if (typeof n !== "number" || !isFinite(n) || Math.floor(n) !== n || n < r[0] || n > r[1]) throw new Error("Índice fuera de rango (" + r[0] + " a " + r[1] + ")")
    var url = (origen || "") + "/cgi-bin/writeVal.exe?" + variable + "+" + String(n)
    return pedir(url, { method: "GET", cache: "no-store", credentials: "same-origin" })
  }

  function memoVacio() {
    return { contador: null, abierta: null, previos: null, ultima_buena: null, ultima_mala: null, quieto_ms: 0, estado: "desconocido" }
  }

  function seleccion(v) {
    return {
      receta: entero(v[V.receta]), m3: numero(v[V.m3]), ciclos: entero(v[V.ciclos]), m3_ciclo: numero(v[V.m3_ciclo]),
      cliente: textoPlanta(v[V.cliente]), camion: textoPlanta(v[V.camion]), observacion: textoPlanta(v[V.observacion]),
    }
  }

  function copia(x) { return JSON.parse(JSON.stringify(x)) }

  /**
   * Detección por el contador (spec 8). `lectura` = {ok, valores}; `op` = {sube_al: "inicio" | "fin", var_tiempo}.
   * Devuelve {memo, eventos}. Eventos: {tipo, contador, at (ms o null), fin_estimado?, datos}.
   * `Proceso`, «EN CICLO», PB_INICIO y PB_PARADA NO deciden nada: sus cambios van como eventos para aprender.
   */
  function detectar(memo, lectura, ahora, op) {
    var m = copia(memo || memoVacio())
    var subeAl = op && op.sube_al === "fin" ? "fin" : "inicio"
    var varTiempo = op && op.var_tiempo ? op.var_tiempo : null
    var ev = []
    if (!lectura || !lectura.ok) {
      m.ultima_mala = ahora
      if (m.ultima_buena == null || ahora - m.ultima_buena > 60000) m.estado = "desconocido"
      return { memo: m, eventos: ev }
    }
    var v = lectura.valores || {}
    var corte = m.ultima_mala != null && (m.ultima_buena == null || m.ultima_mala > m.ultima_buena)
    var previos = m.previos
    var cambio = false
    if (previos) for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k) && previos[k] !== v[k]) { cambio = true; break }
    // Los relojes de "quieto" solo avanzan con lecturas buenas seguidas (un corte no cuenta como quieto)
    if (cambio) m.quieto_ms = 0
    else if (previos && m.ultima_buena != null && !corte) m.quieto_ms += Math.min(10000, Math.max(0, ahora - m.ultima_buena))

    // Cambios que solo se anotan para aprender (v4: los botones llevan el contador de la carga abierta)
    if (previos) {
      if (previos[V.proceso] !== undefined && v[V.proceso] !== undefined && previos[V.proceso] !== v[V.proceso]) ev.push({ tipo: "proceso", contador: null, at: ahora, datos: { de: String(previos[V.proceso]).slice(0, 80), a: String(v[V.proceso]).slice(0, 80) } })
      if (previos[V.pb_inicio] !== undefined && v[V.pb_inicio] !== undefined && previos[V.pb_inicio] !== v[V.pb_inicio]) ev.push({ tipo: "pb_inicio", contador: m.abierta ? m.abierta.contador : null, at: ahora, datos: { de: String(previos[V.pb_inicio]).slice(0, 80), a: String(v[V.pb_inicio]).slice(0, 80) } })
      if (previos[V.pb_parada] !== undefined && v[V.pb_parada] !== undefined && previos[V.pb_parada] !== v[V.pb_parada]) ev.push({ tipo: "pb_parada", contador: m.abierta ? m.abierta.contador : null, at: ahora, datos: { de: String(previos[V.pb_parada]).slice(0, 80), a: String(v[V.pb_parada]).slice(0, 80) } })
    }

    var c = entero(v[V.contador])
    var naPrevio = previos ? entero(previos[V.ciclo]) : null
    var tiempoPrevio = previos && varTiempo ? previos[varTiempo] : undefined
    if (c != null) {
      if (m.contador == null) {
        m.contador = c // primera lectura (o recarga del puente sin memoria): NO se inventa una carga
      } else if (c > m.contador) {
        var desde = m.contador
        if (subeAl === "inicio" && m.abierta) ev.push(finDeAbierta(m.abierta, ahora))
        if (c - desde === 1) {
          if (subeAl === "fin") { ev.push({ tipo: "carga_terminada", contador: c, at: ahora, datos: seleccion(v) }); m.abierta = null }
          else { ev.push({ tipo: "carga_nueva", contador: c, at: ahora, datos: seleccion(v) }); m.abierta = nuevaAbierta(c, ahora, naPrevio, tiempoPrevio); m.abierta.camion = textoPlanta(v[V.camion]); m.abierta.observacion = textoPlanta(v[V.observacion]) }
        } else if (c - desde > 10) {
          // Un salto grande no es "el puente estuvo cerrado un rato": un solo aviso, sin inventar cargas
          ev.push({ tipo: "contador_salto", contador: c, at: ahora, datos: { de: desde, a: c } })
          m.abierta = null
        } else {
          // El puente estuvo cerrado: un evento por número, sin horas (el reporte las completa)
          for (var n = desde + 1; n <= c; n++) ev.push({ tipo: "visto_tarde", contador: n, at: null, datos: n === c ? seleccion(v) : {} })
          m.abierta = subeAl === "fin" ? null : nuevaAbierta(c, null, naPrevio, tiempoPrevio)
        }
        m.contador = c
      } else if (c < m.contador) {
        ev.push({ tipo: "contador_reinicio", contador: c, at: ahora, datos: { de: m.contador, a: c } })
        m.contador = c
        m.abierta = null
      }
    }

    // Seguimiento de la carga abierta (cuando el contador sube al arrancar, confirmado en la planta el 17/12): 8.2
    if (subeAl === "inicio" && m.abierta) {
      var a = m.abierta
      var na = entero(v[V.ciclo]), nt = entero(v[V.ciclos])
      var proc = v[V.proceso]
      var conProceso = proc !== undefined
      var p = normalProceso(proc)
      if (na != null && a.ultimo_na !== na) {
        a.cambios.push(ahora)
        a.vio_cambio = true
        if (na >= 1) a.inicios.push({ c: na, t: ahora })
        if (nt != null && nt > 0 && na >= nt) a.llego_final = ahora
      }
      if (na != null) a.ultimo_na = na
      // Camión y remito: el plantista los escribe en Indumix DURANTE la carga y se borran al terminar: se guarda el
      // último valor que no es rótulo y se avisa apenas cambia (el servidor puede unir por remito o patente)
      var cam = textoPlanta(v[V.camion]), obs = textoPlanta(v[V.observacion])
      var cambioTexto = false
      if (cam && cam !== a.camion) { a.camion = cam; cambioTexto = true }
      if (obs && obs !== a.observacion) { a.observacion = obs; cambioTexto = true }
      if (cambioTexto) ev.push({ tipo: "datos_carga", contador: a.contador, at: ahora, datos: { camion: a.camion, observacion: a.observacion } })
      // Suspensiones: «SUSPENCION» … «Marcha». Se suman (dato de la carga, sin alerta)
      if (conProceso) {
        var susp = p.indexOf("SUSPEN") === 0
        if (susp && a.susp_desde == null) { a.susp_desde = ahora; a.suspensiones++; ev.push({ tipo: "suspendida", contador: a.contador, at: ahora, datos: {} }) }
        else if (!susp && a.susp_desde != null) {
          var dS = ahora - a.susp_desde
          a.susp_ms += dS
          a.susp_desde = null
          ev.push({ tipo: "reanudada", contador: a.contador, at: ahora, datos: { duracion_s: Math.round(dS / 1000) } })
        }
      }
      if (varTiempo && v[varTiempo] !== undefined) {
        if (a.ultimo_tiempo !== undefined && a.ultimo_tiempo !== v[varTiempo]) { a.tiempo_cambio = ahora; a.tiempo_corrio = true }
        a.ultimo_tiempo = v[varTiempo]
      }
      var procPrevio = previos ? normalProceso(previos[V.proceso]) : ""
      if (conProceso && p === "FIN" && na === 0 && !(procPrevio === "FIN" && naPrevio === 0)) {
        // FIN REAL (visto en la planta el 17/12): Proceso → «Fin» con NaCiclo → 0
        ev.push({ tipo: "fin_sospechado", contador: a.contador, at: ahora, fin_estimado: false, datos: datosDeFin(a, ahora, "proceso_fin") })
        m.abierta = null
      } else if (a.tiempo_corrio && a.tiempo_cambio != null && ahora - a.tiempo_cambio >= 10000) {
        ev.push({ tipo: "fin_sospechado", contador: a.contador, at: a.tiempo_cambio, fin_estimado: false, datos: datosDeFin(a, a.tiempo_cambio, "tiempo_de_carga") })
        m.abierta = null
      } else if (!conProceso && a.llego_final != null) {
        // Respaldo, solo si no se puede leer el Proceso: fin estimado por la duración de los ciclos
        var dur = a.cambios.length >= 2 ? a.cambios[a.cambios.length - 1] - a.cambios[a.cambios.length - 2] : 110000
        if (!(dur > 0) || dur > 15 * 60000) dur = 110000
        a.fin_estimado = a.llego_final + dur
        if (ahora >= a.fin_estimado + 30000 && m.quieto_ms >= 30000) {
          ev.push({ tipo: "fin_sospechado", contador: a.contador, at: a.fin_estimado, fin_estimado: true, datos: datosDeFin(a, a.fin_estimado, "ciclos") })
          m.abierta = null
        }
      }
    }

    m.previos = v
    m.ultima_buena = ahora
    m.estado = m.abierta ? "cargando" : "libre"
    return { memo: m, eventos: ev }
  }

  function nuevaAbierta(c, ahora, naPrevio, tiempoPrevio) {
    return {
      contador: c, inicio: ahora, ultimo_na: naPrevio, cambios: [], inicios: [], vio_cambio: false, llego_final: null, fin_estimado: null,
      ultimo_tiempo: tiempoPrevio, tiempo_cambio: null, tiempo_corrio: false, camion: null, observacion: null, susp_desde: null, susp_ms: 0, suspensiones: 0,
    }
  }

  /** "Fin", "SUSPENCION", "Marcha"… sin espacios de más ni mayúsculas. */
  function normalProceso(t) { return t == null ? "" : String(t).trim().toUpperCase() }

  /**
   * Lo que se manda con el fin de la carga: el último camión y remito escritos en Indumix (se borran al terminar), el
   * tiempo suspendido, el tiempo de cada ciclo y el total (segundos).
   */
  function datosDeFin(a, fin, por) {
    var susp = a.susp_ms + (a.susp_desde != null ? Math.max(0, fin - a.susp_desde) : 0)
    var ciclos = []
    for (var i = 0; i < a.inicios.length; i++) {
      var hasta = i + 1 < a.inicios.length ? a.inicios[i + 1].t : fin
      ciclos.push(Math.round((hasta - a.inicios[i].t) / 1000))
    }
    var d = { por: por, camion: a.camion, observacion: a.observacion, suspendido_s: Math.round(susp / 1000), suspensiones: a.suspensiones }
    if (ciclos.length) d.ciclos_s = ciclos.join(",").slice(0, 80)
    if (a.inicio != null) d.total_s = Math.round((fin - a.inicio) / 1000)
    return d
  }

  /** La carga abierta se cierra porque arrancó otra: el fin estimado si ya lo había, si no, ahora. */
  function finDeAbierta(a, ahora) {
    var fin = a.fin_estimado != null && a.fin_estimado <= ahora ? a.fin_estimado : ahora
    return { tipo: "fin_sospechado", contador: a.contador, at: fin, fin_estimado: true, datos: datosDeFin(a, fin, "arranco_otra") }
  }

  // ── Recetas editadas en la pantalla RECETAS de Indumix (solo mirar) ──

  function memoRecetaVacio() {
    return { n: null, base: null, actual: null, asentando: false, ultimo_cambio: null, guardado: null, marcas: [] }
  }

  /** Los campos del editor en nuestra forma: el nombre como texto (≤ 40), los números con coma o punto; fuera de rango → null. */
  function valoresReceta(v) {
    var out = {}
    CAMPOS_RECETA.forEach(function (c) {
      var crudo = v[PREFIJO_RECETA + c[0]]
      if (c[1] == null) { out[c[0]] = crudo == null ? null : String(crudo).trim().slice(0, 40); return }
      var s = crudo == null ? "" : String(crudo).trim().toLowerCase()
      var n = s === "true" ? 1 : s === "false" ? 0 : numero(crudo)
      out[c[0]] = n != null && n >= 0 && n <= c[1] ? n : null
    })
    return out
  }

  function mismosValores(a, b) {
    if (!a || !b) return false
    for (var i = 0; i < CAMPOS_RECETA.length; i++) if (a[CAMPOS_RECETA[i][0]] !== b[CAMPOS_RECETA[i][0]]) return false
    return true
  }

  /** Lo editado desde que se abrió la receta (o desde el último aviso), como UN evento. null si no cambió nada. */
  function cerrarReceta(m, por) {
    if (m.n == null || !m.base || !m.actual || m.ultimo_cambio == null) return null
    var cambios = []
    CAMPOS_RECETA.forEach(function (c) {
      var a = m.base[c[0]], d = m.actual[c[0]]
      if (a !== d) cambios.push({ campo: c[0], antes: a, despues: d })
    })
    if (!cambios.length) return null // tocó y volvió a dejarla igual: nada que avisar
    var datos = {
      receta: m.n, nombre: m.actual.Nombre || m.base.Nombre || null,
      // «guardada» solo si el puente VIO el pulso de GUARDAR (beReceta 1) con estos mismos valores; si no, no se sabe
      estado: m.guardado && mismosValores(m.guardado, m.actual) ? "guardada" : "sin_confirmar",
      por: por, cambios: cambios,
    }
    if (m.marcas.length) datos.marcas = m.marcas.join(",").slice(0, 80)
    return { tipo: "receta_editada", contador: null, at: m.ultimo_cambio, datos: datos }
  }

  /**
   * Mira el editor de recetas (solo lectura). `lectura` = {ok, valores} con VARIABLES_RECETA. Devuelve {memo, eventos}.
   * - Primera lectura (o recarga del puente): foto de la receta abierta, sin eventos.
   * - Cambia `Receta.neReceta` (se abrió otra receta en el editor): se manda lo que se haya cambiado en la anterior y se
   *   saca la foto de la nueva. Si la lectura trae los valores de la anterior (el editor todavía no cargó la nueva), la
   *   foto se vuelve a sacar en la lectura siguiente.
   * - Cambian los valores con la misma receta abierta: se juntan; se manda UN evento al cambiar de receta o después de
   *   QUIETO_RECETA_MS sin cambios nuevos.
   * - `@GV.nReceta` (la receta elegida para cargar) no se mira acá: elegir una receta para cargar no es editarla.
   */
  function detectarReceta(memo, lectura, ahora) {
    var m = copia(memo || memoRecetaVacio())
    var ev = []
    if (!lectura || !lectura.ok) return { memo: m, eventos: ev } // sin datos no se decide nada (la sesión sigue)
    var v = lectura.valores || {}
    var n = entero(v[V_RECETA.abierta])
    if (n != null && (n < 1 || n > 20)) n = null
    var vals = valoresReceta(v)
    if (m.n == null) {
      if (n != null) { m.n = n; m.base = vals; m.actual = vals }
      return { memo: m, eventos: ev }
    }
    if (n !== m.n) {
      var e = cerrarReceta(m, "cambio_de_receta")
      if (e) ev.push(e)
      var igualQueLaAnterior = mismosValores(vals, m.actual)
      m = memoRecetaVacio()
      if (n != null) { m.n = n; m.base = vals; m.actual = vals; m.asentando = igualQueLaAnterior }
      return { memo: m, eventos: ev }
    }
    if (m.asentando) {
      m.asentando = false
      if (!mismosValores(vals, m.actual)) { m.base = vals; m.actual = vals; return { memo: m, eventos: ev } }
    }
    if (!mismosValores(vals, m.actual)) { m.actual = vals; m.ultimo_cambio = ahora }
    MARCAS_RECETA.forEach(function (k) { var corto = k.split(".").pop(); if (entero(v[k]) === 1 && m.marcas.indexOf(corto) < 0) m.marcas.push(corto) })
    if (entero(v[V_RECETA.guardar]) === 1) m.guardado = copia(m.actual)
    if (m.ultimo_cambio != null && ahora - m.ultimo_cambio >= QUIETO_RECETA_MS) {
      var q = cerrarReceta(m, "quieto")
      if (q) ev.push(q)
      m.base = m.actual
      m.ultimo_cambio = null
      m.guardado = null
      m.marcas = []
    }
    return { memo: m, eventos: ev }
  }

  // ── Cola sin internet (11) ──

  var DESCARTABLES = ["proceso", "pb_inicio", "pb_parada", "puente_arranco", "contador_salto", "suspendida", "reanudada", "consumos", "alarma_fin"]
  // Si con eso no alcanza, en este orden: las vistas tarde (sin hora), los fines y al final las demás. Los reportes, nunca.
  var ORDEN_DESCARTE = [DESCARTABLES, ["visto_tarde"], ["fin_sospechado"], null]

  /** Agrega a la cola (sin repetir id) sin pasar el tope (300 o 1 MB): descarta primero los proceso/pb_* más viejos, después las vistas tarde y los fines; los reportes, nunca. */
  function encolar(cola, item, lim) {
    var max = (lim && lim.max) || COLA_MAX, maxBytes = (lim && lim.bytes) || COLA_MAX_BYTES
    var c = cola.slice()
    for (var i = 0; i < c.length; i++) if (c[i].id === item.id) return { cola: c, descartados: 0 }
    c.push(item)
    var descartados = 0
    while (c.length > max || JSON.stringify(c).length > maxBytes) {
      var j = -1
      for (var o = 0; o < ORDEN_DESCARTE.length && j < 0; o++)
        for (var x = 0; x < c.length; x++) if (c[x].clase === "evento" && (ORDEN_DESCARTE[o] === null || ORDEN_DESCARTE[o].indexOf(c[x].tipo) >= 0)) { j = x; break }
      if (j < 0) break
      c.splice(j, 1)
      descartados++
    }
    return { cola: c, descartados: descartados }
  }

  /** Qué hacer con la respuesta del sistema: sale · frena · pausa · rechazado · espera · reintenta. */
  function decidir(status, cuerpo) {
    if ((status >= 200 && status < 300) || (cuerpo && cuerpo.duplicado)) return "sale"
    if (status === 401 || status === 403) return "frena"
    if (status === 409) return "pausa"
    if (status === 400 || status === 413 || status === 422) return "rechazado"
    if (status === 429) return "espera"
    return "reintenta"
  }

  function nuevoId(rnd) {
    var b = new Uint8Array(16)
    rnd(b)
    var s = ""
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16)
    return s
  }

  // ── Ritmo (v3) ──

  function acotar(x, min, max, def) { var n = Number(x); if (!isFinite(n) || n <= 0) n = def; return Math.max(min, Math.min(max, Math.round(n))) }

  /** Los intervalos de la configuración, acotados: reposo 2–5 s (3 s si no viene) y cargando 1–5 s (1 s si no viene), nunca más lento que el de reposo. */
  function normalizarRitmo(cfg) {
    var c = cfg || {}
    var reposo = acotar(c.intervalo_ms, INTERVALO_MIN_MS, INTERVALO_MAX_MS, INTERVALO_MS)
    var carga = Math.min(reposo, acotar(c.intervalo_carga_ms, INTERVALO_CARGA_MIN_MS, INTERVALO_CARGA_MAX_MS, INTERVALO_CARGA_MS))
    return { intervalo_ms: reposo, intervalo_carga_ms: carga }
  }

  /** Cada cuánto se lee Indumix según el estado: cargando, el ritmo rápido; si no (libre, desconocido, sin config), el de reposo. */
  function intervaloLectura(estado, ritmo) {
    var r = normalizarRitmo(ritmo)
    return estado === "cargando" ? r.intervalo_carga_ms : r.intervalo_ms
  }

  /**
   * ¿Toca leer en este tic? El metrónomo late al ritmo rápido (`base`); en reposo se saltean tics hasta cumplir el
   * intervalo. Media base de tolerancia porque los tics no caen exactos (2.999 ms cuenta como 3 s).
   */
  function tocaLeer(ahora, ultima, intervalo, base) {
    if (!ultima) return true
    return ahora - ultima >= intervalo - (base || intervalo) / 2
  }

  /** ¿Se manda el estado? Siempre con eventos o cargando; en reposo solo si cambió algo o pasó el latido (60 s). */
  function debeEnviar(o) {
    if (o.eventos > 0 || o.cargando) return true
    if (o.ahora - (o.ultimoEnvioMs || 0) >= (o.latido_ms || LATIDO_MS)) return true
    return o.resumen !== o.enviado
  }


  // ───────────────────────────── v4: lo que se lee además (spec 2026-12-23) ─────────────────────────────

  /**
   * Las variables extra de la configuración, en el mismo orden que `listaExtras()` de lib/carga/indumix.ts (lo controla
   * una prueba): humedad, pesos (real y objetivo), lista de pesos, alarmas, consumos, manual. Sin repetir, con
   * RE_VARIABLE y como mucho 60.
   */
  function listaExtras(x) {
    var out = [], visto = {}
    var sumar = function (v) { if (typeof v === "string" && !visto[v]) { visto[v] = 1; out.push(v) } }
    var g = x || {}
    var obj = function (o) { return o && typeof o === "object" ? o : {} }
    var hs = obj(obj(g.humedad).salidas)
    Object.keys(hs).forEach(function (k) { sumar(hs[k]) })
    var ps = obj(obj(g.pesos).salidas)
    Object.keys(ps).forEach(function (k) { if (ps[k]) { sumar(ps[k].real); sumar(ps[k].objetivo) } })
    ;(obj(g.pesos).lista || []).forEach(sumar)
    ;(obj(g.alarmas).lista || []).forEach(function (a) { sumar(a && a.variable) })
    ;(obj(g.consumos).lista || []).forEach(sumar)
    ;(obj(g.manual).lista || []).forEach(function (m) { sumar(m && m.variable) })
    return out.filter(function (v) { return RE_VARIABLE.test(v) }).slice(0, 60)
  }

  /** Las balanzas (pesos reales) que delatan una carga a mano si se mueven fuera de un ciclo. */
  function variablesBalanza(x) {
    var out = []
    var ps = (x && x.pesos && x.pesos.salidas) || {}
    Object.keys(ps).forEach(function (k) { if (ps[k] && RE_VARIABLE.test(ps[k].real)) out.push(ps[k].real) })
    ;((x && x.pesos && x.pesos.lista) || []).forEach(function (v) { if (RE_VARIABLE.test(v) && out.indexOf(v) < 0) out.push(v) })
    return out
  }

  /**
   * Humedad de Indumix (4): un evento `humedad` cuando un árido cambia y la lectura siguiente da lo mismo (un parpadeo
   * de una sola lectura no cuenta). La primera lectura solo saca la foto. `salidas` = {arido_1: "Receta…Humedad1", …}.
   */
  function detectarHumedad(memo, extras, salidas, ahora) {
    var m = copia(memo || { conf: {}, cand: {} })
    var ev = []
    var e = extras || {}
    Object.keys(salidas || {}).forEach(function (s) {
      if (!/^arido_[1-4]$/.test(s)) return
      var n = numero(e[salidas[s]])
      if (n == null || n < 0 || n > 100) return
      if (m.conf[s] == null) { m.conf[s] = n; return }
      if (n === m.conf[s]) { delete m.cand[s]; return }
      if (m.cand[s] === n) {
        var de = m.conf[s]
        m.conf[s] = n
        delete m.cand[s]
        var datos = { salida: s, de: de, a: n }
        Object.keys(m.conf).forEach(function (k) { datos[k] = m.conf[k] })
        ev.push({ tipo: "humedad", contador: null, at: ahora, datos: datos })
      } else m.cand[s] = n
    })
    return { memo: m, eventos: ev }
  }

  /** Alarmas (4): `alarma` cuando una entrada pasa a su valor de alarma y `alarma_fin` cuando vuelve. */
  function detectarAlarmas(memo, extras, lista, contador, ahora) {
    var m = copia(memo || { activas: {} })
    var ev = []
    var e = extras || {}
    ;(lista || []).forEach(function (a) {
      if (!a || !RE_VARIABLE.test(a.variable) || e[a.variable] === undefined) return
      var activa = String(e[a.variable]).trim() === String(a.activa)
      var antes = !!m.activas[a.variable]
      if (activa === antes) return
      m.activas[a.variable] = activa
      ev.push({ tipo: activa ? "alarma" : "alarma_fin", contador: contador, at: ahora, datos: { variable: a.variable, texto: String(a.texto || "").slice(0, 80), valor: String(e[a.variable]).slice(0, 80) } })
    })
    return { memo: m, eventos: ev }
  }

  var MANUAL_MIN_CAMBIO = 5
  var MANUAL_CADA_MS = 30000

  /**
   * Intervenciones a mano (Bautista, 23/12): un cambio sostenido (dos lecturas iguales) de una variable del grupo
   * `manual` (el agua extra) en cualquier momento, o de una balanza fuera de un ciclo o con la carga suspendida (≥ 5
   * unidades; menos es ruido). Como mucho un evento por variable cada 30 s. Solo mira: nunca frena nada.
   * `momento` = cargando | suspendida | libre | desconocido.
   */
  function detectarManual(memo, extras, manual, balanzas, momento, contador, ahora) {
    var m = copia(memo || { prev: {}, cand: {}, ultimo: {} })
    var ev = []
    var e = extras || {}
    var mirar = function (variable, texto, esBalanza) {
      if (e[variable] === undefined) return
      var v = String(e[variable]).trim()
      if (m.prev[variable] === undefined) { m.prev[variable] = v; return }
      var prev = m.prev[variable]
      if (v === prev) { delete m.cand[variable]; return }
      var de = numero(prev), a = numero(v)
      if (esBalanza) {
        // Una balanza que se mueve cargando (sin suspender) es el ciclo normal: se toma como base nueva
        if (momento === "cargando") { m.prev[variable] = v; delete m.cand[variable]; return }
        if (de != null && a != null && Math.abs(a - de) < MANUAL_MIN_CAMBIO) { delete m.cand[variable]; return }
      }
      if (m.cand[variable] !== v) { m.cand[variable] = v; return }
      m.prev[variable] = v
      delete m.cand[variable]
      if (m.ultimo[variable] != null && ahora - m.ultimo[variable] < MANUAL_CADA_MS) return
      m.ultimo[variable] = ahora
      var datos = { variable: variable, momento: momento }
      if (texto) datos.texto = String(texto).slice(0, 80)
      if (de != null) datos.de = de
      if (a != null) datos.a = a
      ev.push({ tipo: "manual", contador: contador, at: ahora, datos: datos })
    }
    ;(manual || []).forEach(function (x) { if (x && RE_VARIABLE.test(x.variable)) mirar(x.variable, x.texto, false) })
    ;(balanzas || []).forEach(function (v) { if (RE_VARIABLE.test(v)) mirar(v, "Balanza", true) })
    return { memo: m, eventos: ev }
  }

  var CORTE_MS = 10000

  /** Corte (luz o red): `indumix_corte` si Indumix no responde ≥ 10 s e `indumix_vuelve` (con la duración) cuando vuelve. */
  function detectarCorte(memo, ok, error, contador, ahora) {
    var m = copia(memo || { desde: null, avisado: false, contador: null })
    var ev = []
    if (!ok) {
      if (m.desde == null) { m.desde = ahora; m.contador = contador }
      if (!m.avisado && ahora - m.desde >= CORTE_MS) {
        m.avisado = true
        ev.push({ tipo: "indumix_corte", contador: m.contador, at: m.desde, datos: error ? { error: String(error).slice(0, 80) } : {} })
      }
      return { memo: m, eventos: ev }
    }
    if (m.avisado) ev.push({ tipo: "indumix_vuelve", contador: m.contador, at: ahora, datos: { duracion_s: Math.round((ahora - m.desde) / 1000) } })
    return { memo: { desde: null, avisado: false, contador: null }, eventos: ev }
  }

  /** Mediana de una lista de números (vacía → 0). */
  function mediana(l) {
    if (!l || !l.length) return 0
    var s = l.slice().sort(function (a, b) { return a - b })
    var k = Math.floor(s.length / 2)
    return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2
  }

  /** Freno por demora (7): mediana de los últimos 10 pedidos > 600 ms o 2 tiempos de espera seguidos. */
  function frenoDemora(latencias, sinRespuestaSeguidos, pres) {
    var lim = (pres && pres.freno_mediana_ms) || PRESUPUESTO.freno_mediana_ms
    var l = (latencias || []).slice(-10)
    return (l.length >= 5 && mediana(l) > lim) || (sinRespuestaSeguidos || 0) >= 2
  }

  /**
   * El presupuesto de la configuración, solo si es MÁS conservador que el del script (nunca más pedidos): más espacio
   * entre pedidos, menos por ventana, menos variables, un freno más sensible o más largo.
   */
  function normalizarPresupuesto(p) {
    var x = p || {}
    var r = {}
    var mas = function (k) { var n = Number(x[k]); r[k] = isFinite(n) && n > PRESUPUESTO[k] ? Math.min(n, PRESUPUESTO[k] * 20) : PRESUPUESTO[k] }
    var menos = function (k) { var n = Number(x[k]); r[k] = isFinite(n) && n >= 1 && n < PRESUPUESTO[k] ? Math.floor(n) : PRESUPUESTO[k] }
    mas("min_entre_ms"); menos("max_por_ventana"); r.ventana_ms = PRESUPUESTO.ventana_ms; menos("max_vars"); menos("freno_mediana_ms"); mas("freno_min")
    return r
  }

  /** Cuánto hay que esperar para arrancar el próximo pedido (0 = ya): ≥ 250 ms del anterior y ≤ 20 cada 10 s. */
  function demoraTurno(arranques, ahora, pres) {
    var p = pres || PRESUPUESTO
    var d = 0
    var ult = arranques.length ? arranques[arranques.length - 1] : null
    if (ult != null) d = Math.max(d, ult + p.min_entre_ms - ahora)
    var enVentana = arranques.filter(function (t) { return t > ahora - p.ventana_ms })
    if (enVentana.length >= p.max_por_ventana) d = Math.max(d, enVentana[enVentana.length - p.max_por_ventana] + p.ventana_ms - ahora)
    return Math.max(0, d)
  }

  /**
   * El turnero (7): TODOS los pedidos a Indumix pasan por acá, de a uno (nunca dos en paralelo), por prioridad
   * (0 núcleo · 1 extras · 2 editor · 3 reportes · 4 barrido · 5 totales · 6 diagnóstico), respetando `demoraTurno`.
   * Un pedido con la misma `clave` que uno que ya espera no se repite (comparte la respuesta). Un pedido de más de
   * `max_vars` variables se rechaza (quien pide lo parte). `dep` = {ahora(), esperar(ms)}.
   */
  function crearTurnero(dep, presupuesto) {
    var pres = presupuesto || PRESUPUESTO
    var cola = [], corriendo = false, orden = 0, arranques = [], enCurso = 0, maxEnCurso = 0
    function bomba() {
      if (corriendo || !cola.length) return
      corriendo = true
      var paso = function () {
        if (!cola.length) { corriendo = false; return }
        var d = demoraTurno(arranques, dep.ahora(), pres)
        if (d > 0) return Promise.resolve(dep.esperar(d)).then(paso)
        cola.sort(function (a, b) { return a.prioridad - b.prioridad || a.orden - b.orden })
        var it = cola.shift()
        arranques.push(dep.ahora())
        if (arranques.length > 200) arranques = arranques.slice(-100)
        enCurso++
        maxEnCurso = Math.max(maxEnCurso, enCurso)
        var fin = function () { enCurso-- }
        return Promise.resolve().then(it.fn).then(function (r) { fin(); it.ok(r) }, function (e) { fin(); it.mal(e) }).then(paso)
      }
      Promise.resolve().then(paso).catch(function () { corriendo = false })
    }
    return {
      pedir: function (prioridad, clave, nVars, fn) {
        if (nVars > pres.max_vars) return Promise.reject(new Error("Demasiadas variables en un pedido"))
        if (clave) for (var i = 0; i < cola.length; i++) if (cola[i].clave === clave) return cola[i].promesa
        var it = { prioridad: prioridad, clave: clave, fn: fn, orden: orden++ }
        it.promesa = new Promise(function (ok, mal) { it.ok = ok; it.mal = mal })
        cola.push(it)
        bomba()
        return it.promesa
      },
      arranques: function () { return arranques.slice() },
      maxEnCurso: function () { return maxEnCurso },
      pendientes: function () { return cola.length },
    }
  }

  /**
   * Cuarentena (4): el pedido de extras falla y el núcleo no. Busca la culpable partiendo la lista a la mitad
   * (≤ log2 n pruebas). `probar(lista)` → Promise<boolean> (true = Indumix respondió bien). Devuelve las culpables.
   */
  function aislar(lista, probar) {
    var l = lista.slice()
    if (!l.length) return Promise.resolve([])
    if (l.length === 1) return Promise.resolve(l)
    var mitad = Math.ceil(l.length / 2)
    var a = l.slice(0, mitad), b = l.slice(mitad)
    return Promise.resolve(probar(a)).then(function (ok) {
      if (!ok) return a.length === 1 ? a : aislar(a, probar)
      return b.length === 1 ? b : aislar(b, probar)
    })
  }

  // ── Escrituras de índices (6) ──

  /**
   * Límites de escrituras: `por_pasada` (26 en un barrido, 11 en una pasada de reportes, CONTANDO la que restaura) y
   * `por_hora` (150 en total). La última de cada límite queda reservada para restaurar. Pasado un tope queda
   * bloqueado hasta recargar la pestaña.
   */
  function crearLimitador(op) {
    var porHora = Math.min(150, (op && op.por_hora) || 150)
    var hechas = [], pasada = 0, tope = 26
    var L = {
      bloqueado: null,
      nuevaPasada: function (t) { pasada = 0; tope = Math.min(26, t || 26) },
      pedir: function (ahora, restaurar) {
        hechas = hechas.filter(function (x) { return x > ahora - 3600000 })
        if (restaurar) {
          if (pasada >= tope || hechas.length >= porHora) throw new Error("tope de escrituras")
        } else {
          if (L.bloqueado) throw new Error("tope de escrituras")
          if (pasada >= tope - 1 || hechas.length >= porHora - 1) { L.bloqueado = "tope"; throw new Error("tope de escrituras") }
        }
        pasada++
        hechas.push(ahora)
      },
      porHora: function (ahora) { return hechas.filter(function (x) { return x > ahora - 3600000 }).length },
    }
    return L
  }

  /** Las pantallas de Indumix con las que se puede escribir un índice (lista blanca): INICIO, o la pestaña cerrada. */
  function pantallaPermite(p) { return p === "inicio" || p === "cerrada" }
  /** Para escribir, la configuración tiene que ser de hace menos de 2 min (con una llave prendida se baja cada 30 s). */
  var CONFIG_ESCRIBE_MS = 2 * 60000

  function esCero(v) { var s = String(v == null ? "" : v).trim().toLowerCase(); return s === "0" || s === "false" }

  /**
   * «Reposo seguro» (6.2), antes de CADA escritura. null = se puede; si no, el motivo (texto corto para la pantalla).
   * x = {ahora, llave, config_at, indumix_ok_at, valores (núcleo), estado, abierta, nucleo_quieto_desde, ultimo_fin,
   *      diagnostico, instancias, pantalla, prohibida, ajeno_at, manual_at, bloqueado, freno_hasta}
   * Las horas son de un reloj que no salta (`performance.now()` en la PC): una hora «del futuro» cuenta como vieja.
   * Pantalla de Indumix: LISTA BLANCA, solo «inicio» o «cerrada» (cualquier otra, o no saber cuál es, no escribe).
   */
  function reposoSeguro(x) {
    var a = x.ahora
    var vieja = function (t, ms) { return t == null || !(t > 0) || a - t < 0 || a - t > ms }
    if (x.bloqueado) return "bloqueado (" + x.bloqueado + "): recargá la pestaña del puente"
    if (!x.llave) return "llave apagada en el sistema"
    if (vieja(x.config_at, CONFIG_ESCRIBE_MS)) return "configuración vieja"
    if (vieja(x.indumix_ok_at, 5000)) return "Indumix sin responder"
    var v = x.valores || {}
    if (normalProceso(v[V.proceso]) !== "FIN") return "planta en proceso"
    var pbs = Object.keys(v).filter(function (k) { return /^@GV\.PB_/.test(k) })
    if (!pbs.length || v[V.pb_inicio] === undefined) return "sin dato de los botones"
    for (var i = 0; i < pbs.length; i++) if (!esCero(v[pbs[i]])) return "botón apretado en Indumix"
    if (x.estado !== "libre" || x.abierta) return "planta cargando"
    if (x.nucleo_quieto_desde == null || a - x.nucleo_quieto_desde < 180000) return "planta en movimiento (espera 3 min quieta)"
    if (x.ultimo_fin != null && a - x.ultimo_fin < 180000) return "carga recién terminada"
    if (x.diagnostico) return "diagnóstico abierto"
    if ((x.instancias || 1) > 1) return "hay otro puente abierto"
    if (!pantallaPermite(x.pantalla)) return x.pantalla === "desconocida" ? "no se ve qué pantalla tiene Indumix" : x.pantalla === "recetas" ? "RECETAS abierta en Indumix" : x.pantalla === "reporte" ? "REPORTE abierta en Indumix" : "Indumix no está en INICIO"
    if (x.ajeno_at != null && a - x.ajeno_at < 30 * 60000) return "alguien usó la pantalla de Indumix"
    if (x.manual_at != null && a - x.manual_at < 30 * 60000) return "intervención manual reciente"
    if (x.freno_hasta && a < x.freno_hasta) return "Indumix lento"
    return null
  }

  /**
   * Qué pantalla tiene Indumix (6.3), mirando SIN TOCAR la pestaña de Indumix (`opener`, mismo origen) y sus marcos:
   * inicio · recetas · reporte · otra · desconocida (no se puede mirar) · cerrada. Cómo se distingue cada una se
   * confirma en P1 (dirección o título).
   */
  function pantallaIndumix(op) {
    try {
      if (!op) return "desconocida"
      if (op.closed) return "cerrada"
      var t = []
      var mirar = function (x) { t.push(String((x.location && x.location.pathname) || ""), String((x.document && x.document.title) || "")) }
      mirar(op)
      var n = op.frames && op.frames.length ? Math.min(10, op.frames.length) : 0
      for (var i = 0; i < n; i++) mirar(op.frames[i])
      var s = t.join(" ").toLowerCase()
      if (/receta/.test(s)) return "recetas"
      if (/reporte/.test(s)) return "reporte"
      if (/inicio|index|\/\s|^\s*$/.test(s + " ")) return "inicio"
      return "otra"
    } catch (e) {
      return "desconocida"
    }
  }

  var PEDIDO_VENCE_MS = 10 * 60000
  /**
   * «Leer las 20 recetas ahora» (decisión 1: el barrido es a mano, no automático). p = {desde, intentos} | null;
   * motivo = lo que da reposoSeguro (null = se puede). Se prueba al tocar y, si no se puede, UNA vez más a los 5 min;
   * a los 10 min el pedido vence (hay que volver a tocar). Devuelve {pedido (lo que sigue pendiente), correr, vencido}.
   */
  function pedidoBarrido(p, ahora, motivo) {
    if (!p) return { pedido: null, correr: false, vencido: false }
    if (!(ahora - p.desde <= PEDIDO_VENCE_MS)) return { pedido: null, correr: false, vencido: true }
    if (!motivo) return { pedido: null, correr: true, vencido: false }
    if ((p.intentos || 0) >= 1) return { pedido: null, correr: false, vencido: true }
    return { pedido: { desde: p.desde, intentos: (p.intentos || 0) + 1 }, correr: false, vencido: false }
  }

  /** Orden del barrido (6.4.2): de o+1 a max y después de 1 a o (termina cerca del original). */
  function ordenBarrido(o, max) {
    var l = []
    for (var n = o + 1; n <= max; n++) l.push(n)
    for (var k = 1; k <= o; k++) l.push(k)
    return l
  }

  function elegir(v, nombres) { var o = {}; (nombres || []).forEach(function (k) { o[k] = v ? v[k] : undefined }); return o }
  function iguales(a, b, nombres) { return JSON.stringify(elegir(a, nombres)) === JSON.stringify(elegir(b, nombres)) }

  /** ¿El error de una escritura es de antes de mandar el pedido? (tope del limitador o reposo revisado en el turno) */
  function noSalio(e) { return !!(e && e.noEnviada) || /tope/.test(String((e && e.message) || e)) }

  /**
   * Restaura un índice (6.4.3) y lo verifica. Siempre escribe `o` (también si ya parece estar), salvo que el índice
   * muestre un valor que no puso el puente (`conocidos` = lo que había, lo que pidió y lo que confirmó): ese es de una
   * persona y no se pisa. Verifica con dos lecturas (300 ms) iguales, hasta 2 reintentos, que el índice sea `o` y que
   * `verificar(lectura)` dé verdadero. Si el índice no quedó en `o`, vuelve a escribir UNA vez.
   * Devuelve {restaurado, verificado, persona, escritas} (escritas = pedidos que salieron o pudieron salir).
   */
  function restaurarIndice(dep, variable, o, todas, conocidos, verificar) {
    var r = { restaurado: false, verificado: false, persona: false, escritas: 0 }
    var leerDos = function (intento) {
      return Promise.resolve(dep.esperar(intento === 0 ? 700 : 300)).then(function () { return dep.leer(todas) }).then(function (a) {
        return Promise.resolve(dep.esperar(300)).then(function () { return dep.leer(todas) }).then(function (b) {
          var ok = entero(a[variable]) === o && entero(b[variable]) === o
          if (ok && JSON.stringify(a) === JSON.stringify(b)) return { idx: true, editor: verificar ? !!verificar(a) : true }
          if (intento < 2) return leerDos(intento + 1)
          return { idx: ok, editor: false }
        })
      }, function () { if (intento < 2) return leerDos(intento + 1); return { idx: false, editor: false } })
    }
    var escribir = function (vez) {
      return Promise.resolve().then(function () { return dep.escribir(variable, o, true) }).then(function () { r.escritas++ }, function (e) {
        if (!noSalio(e)) r.escritas++ // cortada por tiempo: pudo aplicarse
      }).then(function () { return leerDos(0) }).then(function (v) {
        r.restaurado = v.idx
        r.verificado = v.idx && v.editor
        if (!v.idx && vez === 0) return Promise.resolve(dep.esperar(1000)).then(function () { return escribir(1) })
      })
    }
    // Es de una persona SOLO si se lee un índice válido (entero 1..máx) que no es ninguno de los conocidos. Vacío, no
    // numérico o sin la variable = lectura fallida: se vuelve a leer y, si sigue, se restaura igual (I-A).
    var max = ESCRITURAS[variable] ? ESCRITURAS[variable][1] : 0
    var mirar = function (intento) {
      return Promise.resolve().then(function () { return dep.leer([variable]) }).then(function (x) { return indiceValido(x && x[variable], max) }, function () { return null })
        .then(function (v) {
          if (v == null) return intento < 2 ? Promise.resolve(dep.esperar(300)).then(function () { return mirar(intento + 1) }) : null
          if (conocidos.indexOf(v) < 0) r.persona = true
        })
    }
    return mirar(0).then(function () {
      if (r.persona) { r.restaurado = null; r.verificado = null; return }
      return escribir(0)
    }).then(function () { return r })
  }

  /**
   * Recorre un índice de pantalla de Indumix (6.4), para el barrido de recetas y para los reportes:
   * 1. Lee el original `o` (si no es entero 1..max, NO escribe nada) y la foto S0.
   * 2. Por cada número: reposo seguro y pantalla (solo INICIO o cerrada); el índice tiene que seguir en lo que dejó el
   *    puente (si no, lo movió una persona: corta SIN restaurar); escribe (cuenta como escrita apenas sale el pedido);
   *    espera 700 ms; dos lecturas con 300 ms (hasta 2 reintentos); el núcleo no puede cambiar (si cambia, corta y
   *    restaura). Si la lectura muestra el valor de antes, la escritura no se aplicó: corta y restaura. Es «persona»
   *    solo si el valor leído no es ni el pedido ni el de antes. Pausa de 1 s.
   * 3. Siempre que salió al menos un pedido (también al cortar o por un error, salvo una persona): `restaurarIndice`.
   * 4. Como mucho `maxMs` (60 s; el barrido de recetas pasa 90).
   * dep = {leer(vars), escribir(variable, n, restaurar), esperar(ms), ahora(), seguro() → motivo|null, pantalla(),
   *        anotar?(pendiente|null)} — `anotar` guarda el índice movido antes de escribir (y null al dejarlo como estaba)
   * op = {variable, max, numeros, vars, nucleo, maxMs, verificar(r, S0), alLeer(n, valores)}
   */
  function recorrerIndice(dep, op) {
    var t0 = dep.ahora()
    var res = { variable: op.variable, original: null, leidos: [], escritas: 0, restaurado: null, verificado: null, cortado_por: null, duracion_s: 0, tope: false }
    var todas = [op.variable].concat(op.vars || [], op.nucleo || [])
    var S0 = null, ultimo = null, pedido = null, persona = false, o = null
    var anotar = function (x) { if (dep.anotar) try { dep.anotar(x) } catch (e) { /* nada */ } }
    var leerPar = function (n, antes, intento) {
      return Promise.resolve(dep.esperar(intento === 0 ? 700 : 300)).then(function () { return dep.leer(todas) }).then(function (a) {
        return Promise.resolve(dep.esperar(300)).then(function () { return dep.leer(todas) }).then(function (b) {
          var ia = indiceValido(a[op.variable], op.max), ib = indiceValido(b[op.variable], op.max)
          // Vacío, no numérico o sin la variable: lectura fallida (NO es una persona): reintenta y, si sigue, corta y restaura
          if (ia == null || ib == null) {
            if (intento < 2) return leerPar(n, antes, intento + 1)
            throw new Error("lectura")
          }
          if (ia !== n || ib !== n) {
            // Ni lo pedido ni lo de antes: lo movió una persona. Lo de antes: no se aplicó (todavía)
            if ((ia !== n && ia !== antes) || (ib !== n && ib !== antes)) { persona = true; throw new Error("persona") }
            if (intento < 2) return leerPar(n, antes, intento + 1)
            throw new Error("no_aplicada")
          }
          if (!iguales(a, S0, op.nucleo) || !iguales(b, S0, op.nucleo)) throw new Error("nucleo")
          if (JSON.stringify(a) === JSON.stringify(b)) return a
          if (intento < 2) return leerPar(n, antes, intento + 1)
          throw new Error("inestable")
        })
      })
    }
    var i = 0
    var paso = function () {
      if (i >= op.numeros.length) return Promise.resolve()
      var n = op.numeros[i++]
      if (dep.ahora() - t0 > (op.maxMs || 60000)) return Promise.reject(new Error("tiempo"))
      var m = dep.seguro()
      if (m) return Promise.reject(new Error("reposo: " + m))
      if (!pantallaPermite(dep.pantalla())) return Promise.reject(new Error("pantalla"))
      var antes = ultimo
      // El índice tiene que seguir en lo que dejó el puente. Persona solo con un índice válido distinto; una lectura
      // fallida (vacío, no numérico, sin la variable) se reintenta y, si sigue, corta y restaura (I-A)
      var mirar = function (intento) {
        return Promise.resolve(dep.leer([op.variable])).then(function (x) {
          var v = indiceValido(x && x[op.variable], op.max)
          if (v == null) {
            if (intento < 2) return Promise.resolve(dep.esperar(300)).then(function () { return mirar(intento + 1) })
            throw new Error("lectura")
          }
          if (v !== antes && v !== pedido) { persona = true; throw new Error("persona") }
        })
      }
      return mirar(0).then(function () {
        anotar({ variable: op.variable, original: o, escrito: n })
        pedido = n
        res.escritas++ // salió (o puede salir) el pedido: desde acá, siempre se restaura
        return Promise.resolve().then(function () { return dep.escribir(op.variable, n, false) }).then(null, function (e) {
          var msg = String((e && e.message) || e)
          if (noSalio(e)) { res.escritas--; pedido = antes }
          if (/tope/.test(msg)) { res.tope = true; throw new Error("tope") }
          if (/^reposo: /.test(msg)) throw new Error(msg)
          throw new Error("indumix")
        })
      }).then(function () { return leerPar(n, antes, 0) }).then(function (a) {
        ultimo = n
        res.leidos.push({ numero: n, valores: a })
        if (op.alLeer) op.alLeer(n, a)
        return Promise.resolve(dep.esperar(1000)).then(paso)
      })
    }
    var MOTIVOS = ["persona", "nucleo", "inestable", "tope", "tiempo", "pantalla", "no_aplicada", "lectura"]
    return Promise.resolve().then(function () { return dep.leer(todas) }).then(function (v) {
      S0 = v
      o = entero(v[op.variable])
      if (o == null || o < 1 || o > op.max) { o = null; res.cortado_por = "original_desconocido"; return null }
      res.original = o
      ultimo = o
      return paso().catch(function (e) {
        var msg = String((e && e.message) || e)
        res.cortado_por = /^reposo: /.test(msg) ? msg.slice(8, 48) : MOTIVOS.indexOf(msg) >= 0 ? msg : "indumix"
      }).then(function () {
        if (persona) { res.restaurado = null; res.verificado = null; anotar(null); return }
        if (res.escritas === 0) { res.restaurado = true; res.verificado = true; anotar(null); return }
        var conocidos = [o, ultimo, pedido].filter(function (x, k, l) { return x != null && l.indexOf(x) === k })
        return restaurarIndice(dep, op.variable, o, todas, conocidos, function (r) { return op.verificar ? op.verificar(r, S0) : true }).then(function (r) {
          res.escritas += r.escritas
          if (r.persona) { res.cortado_por = "persona"; res.restaurado = null; res.verificado = null; anotar(null); return }
          res.restaurado = r.restaurado
          res.verificado = r.verificado
          if (r.restaurado) anotar(null) // si no quedó, el pendiente sigue guardado para restaurarlo después
        })
      })
    }, function () { res.cortado_por = "indumix" }).then(function () {
      res.duracion_s = Math.round((dep.ahora() - t0) / 1000)
      return res
    })
  }

  /**
   * Un índice que quedó movido de antes (la pestaña se recargó o se cortó en medio de un barrido; M4): con reposo seguro
   * y si el índice sigue en lo que escribió el puente (o en el original), lo deja en el original y verifica. Si muestra
   * otro valor, es de una persona: no se toca. p = {variable, original, escrito}. Devuelve el resultado como un recorrido.
   */
  function restaurarPendiente(dep, p) {
    var t0 = dep.ahora()
    var res = { variable: p && p.variable, original: p ? entero(p.original) : null, leidos: [], escritas: 0, restaurado: null, verificado: null, cortado_por: "pendiente", duracion_s: 0, tope: false }
    var r = p && ESCRITURAS[p.variable]
    if (!r || res.original == null || res.original < r[0] || res.original > r[1]) { res.cortado_por = "original_desconocido"; return Promise.resolve(res) }
    var m = dep.seguro()
    if (m) { res.cortado_por = "reposo: " + m; return Promise.resolve(res) }
    if (!pantallaPermite(dep.pantalla())) { res.cortado_por = "pantalla"; return Promise.resolve(res) }
    var conocidos = [res.original, entero(p.escrito)].filter(function (x) { return x != null })
    return restaurarIndice(dep, p.variable, res.original, [p.variable], conocidos, null).then(function (x) {
      res.escritas = x.escritas
      res.restaurado = x.restaurado
      res.verificado = x.verificado
      if (x.persona) res.cortado_por = "persona"
      res.duracion_s = Math.round((dep.ahora() - t0) / 1000)
      return res
    })
  }

  /** Los campos del editor (sin el prefijo) para subir una receta: el servidor los valida uno por uno. */
  function camposEditor(v) {
    var c = {}
    CAMPOS_RECETA.forEach(function (x) { var k = PREFIJO_RECETA + x[0]; if (v && v[k] !== undefined) c[x[0]] = String(v[k]).slice(0, 80) })
    return c
  }

  // 20 pasos de ~2,7 s (leer, escribir, 700 + 300 ms, dos lecturas, 1 s de pausa, con el núcleo intercalado) + restaurar
  var BARRIDO_MAX_MS = 90000

  /** El barrido de las 20 recetas (6.4) con el índice de RECETAS: lo que sube y los eventos `indices` / `barrido_cortado`. */
  function barrerRecetas(dep, op) {
    var nucleo = [V.contador, V.proceso, V.ciclo, V.pb_inicio, V.receta]
    var editor = CAMPOS_RECETA.map(function (c) { return PREFIJO_RECETA + c[0] })
    return Promise.resolve(dep.leer([V_RECETA.abierta])).then(function (v) {
      var o = entero(v[V_RECETA.abierta])
      var numeros = op && op.numeros ? op.numeros : o != null && o >= 1 && o <= 20 ? ordenBarrido(o, 20) : []
      return recorrerIndice(dep, {
        variable: V_RECETA.abierta, max: 20, numeros: numeros, vars: editor, nucleo: nucleo, maxMs: BARRIDO_MAX_MS,
        verificar: function (r, S0) { return iguales(r, S0, editor) },
      })
    }, function () { return { variable: V_RECETA.abierta, original: null, leidos: [], escritas: 0, restaurado: null, verificado: null, cortado_por: "indumix", duracion_s: 0, tope: false } })
      .then(function (res) {
        var recetas = res.leidos.map(function (l) { return { numero: l.numero, campos: camposEditor(l.valores) } })
        return { res: res, recetas: recetas, completo: recetas.length === 20 && !res.cortado_por, eventos: eventosDeRecorrido(res, !!(op && op.a_mano)) }
      })
  }

  /** Los eventos de un recorrido (sin hora: la pone quien los encola): `indices` si se escribió algo y `barrido_cortado` si además se cortó. */
  function eventosDeRecorrido(res, aMano, pendiente) {
    var ev = []
    if (!(res.escritas > 0) && !pendiente) return ev
    ev.push({ tipo: "indices", contador: null, at: null, datos: {
      variable: res.variable, original: res.original, escritas: res.escritas, restaurado: res.restaurado, verificado: res.verificado,
      cortado_por: res.cortado_por, duracion_s: Math.min(3600, res.duracion_s), tope: !!res.tope, leidas: Math.min(20, res.leidos.length), a_mano: !!aMano,
    } })
    if (res.cortado_por) ev.push({ tipo: "barrido_cortado", contador: null, at: null, datos: { variable: res.variable, motivo: String(res.cortado_por).slice(0, 40), en: res.leidos.length ? res.leidos[res.leidos.length - 1].numero : res.original } })
    return ev
  }

  /**
   * Lectura pasiva del editor de RECETAS (6.4, sin escribir): la receta `n` con los campos quietos ≥ 6 s (dos lecturas
   * iguales) y sin que nadie la esté editando se sube una vez por huella, SOLO si son los valores guardados:
   * - los mismos que tenía al abrirse (no cambió nada desde que se abrió esa receta en el editor), o
   * - los mismos con los que se vio GUARDAR (`Receta.beReceta` = 1).
   * Lo editado y no guardado no se sube nunca. Al arrancar el puente (o después de un barrido) no se vio la apertura:
   * hasta que se abra otra receta, solo cuenta GUARDAR. Si la primera lectura después de cambiar de receta todavía trae
   * los valores de la anterior (el editor no cargó), la apertura se toma de la lectura siguiente.
   * Devuelve {memo, subir: {numero, campos} | null}.
   */
  function pasivaReceta(memo, lectura, ahora, editando) {
    var m = copia(memo || { n: null, clave: null, desde: null, subidas: [], apertura: null, asentando: false, guardadas: [] })
    m.guardadas = m.guardadas || []
    if (!lectura || !lectura.ok) return { memo: m, subir: null }
    var v = lectura.valores || {}
    var n = entero(v[V_RECETA.abierta])
    if (n == null || n < 1 || n > 20) { m.n = null; m.clave = null; m.apertura = null; m.asentando = false; return { memo: m, subir: null } }
    var campos = camposEditor(v)
    var sinNumero = JSON.stringify(campos)
    var clave = n + "|" + sinNumero
    if (entero(v[V_RECETA.guardar]) === 1 && m.guardadas.indexOf(clave) < 0) m.guardadas = m.guardadas.concat([clave]).slice(-20)
    if (n !== m.n) {
      var antes = m.n != null && m.clave ? m.clave.slice(m.clave.indexOf("|") + 1) : null
      var arranque = m.n == null && m.clave == null && m.desde == null
      m.n = n; m.clave = clave; m.desde = ahora
      m.apertura = arranque ? null : antes === sinNumero ? null : clave
      m.asentando = !arranque && antes === sinNumero
      return { memo: m, subir: null }
    }
    if (m.asentando) { m.asentando = false; m.apertura = clave }
    if (clave !== m.clave) { m.clave = clave; m.desde = ahora; return { memo: m, subir: null } }
    if (editando || ahora - m.desde < 6000 || m.subidas.indexOf(clave) >= 0 || !Object.keys(campos).length) return { memo: m, subir: null }
    if (clave !== m.apertura && m.guardadas.indexOf(clave) < 0) return { memo: m, subir: null }
    m.subidas = m.subidas.concat([clave]).slice(-60)
    return { memo: m, subir: { numero: n, campos: campos } }
  }

  // ── Descubrir (5.1.2): solo GET de archivos de la pantalla de Indumix, nunca cgi-bin ──

  /** ¿Se puede pedir esta dirección para descubrir? Mismo origen, sin cgi-bin, sin «?», sin «..». Devuelve la ruta o null. */
  function urlDescubrible(u, origen) {
    if (typeof u !== "string" || !u) return null
    var s = u.trim()
    if (/^[a-z]+:/i.test(s)) { if (s.indexOf(origen + "/") !== 0) return null; s = s.slice(origen.length) }
    if (s.charAt(0) !== "/") s = "/" + s
    if (/cgi-bin|\?|#|\.\.|\\|\.exe/i.test(s)) return null
    if (!/^\/[A-Za-z0-9_.\-\/]{1,120}$/.test(s)) return null
    // Solo páginas y scripts de la pantalla (.htm, .html, .js)
    if (!/\.(html?|js)$/i.test(s)) return null
    return s
  }

  var NO_SON_VARIABLES = /^(document|window|this|Math|JSON|console|location|navigator|Object|Array|String|Number|Date|parent|top|self|event|e|el|x|i)\./
  var PARECE_MANUAL = /manual|compuerta|valvula|v[aá]lvula|rosca|caudal|extra|abre|cierra|abrir|cerrar|motor|vibra|forz|man_|_man\b|jog/i

  /**
   * Nombres de variables en el texto de un archivo de Indumix: `validas` (@GV./Receta., las que se pueden leer),
   * `otras` (otros prefijos, p. ej. balanza.Falla_Celda), `manuales` (las que parecen de modo manual o de salidas:
   * compuertas, roscas, válvulas, agua extra) y `archivos` (otros archivos a mirar).
   */
  function extraerNombres(texto) {
    var t = String(texto || "")
    var validas = {}, otras = {}, archivos = {}
    var re = /["'>]\s*(@?[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_.\[\]]{1,60})\s*["'<]/g, m
    while ((m = re.exec(t))) {
      var n = m[1]
      if (/\.(html?|js|css|png|jpe?g|gif|ico|svg|xml|txt|json)$/i.test(n)) { archivos[n] = 1; continue }
      if (NO_SON_VARIABLES.test(n)) continue
      if (RE_VARIABLE.test(n)) validas[n] = 1
      else if (/^[A-Za-z_@][A-Za-z0-9_.\[\]]{1,80}$/.test(n) && /[A-Z_]/.test(n)) otras[n] = 1
    }
    var reA = /(?:src|href)\s*=\s*["']([^"']{1,140})["']/gi
    while ((m = reA.exec(t))) archivos[m[1]] = 1
    var lv = Object.keys(validas), lo = Object.keys(otras)
    return { validas: lv, otras: lo, manuales: lv.concat(lo).filter(function (x) { return PARECE_MANUAL.test(x) }), archivos: Object.keys(archivos) }
  }

  /** La clave de un dato de consumo: el nombre de la variable en minúsculas, con «_», ≤ 30 letras. */
  function claveConsumo(variable) { return String(variable).replace(/^(@GV|Receta)\./, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 30) }

  var api = {
    VERSION: VERSION, V: V, armarPedido: armarPedido, parsearRespuesta: parsearRespuesta, escaparXml: escaparXml, decodificar: decodificar,
    escribirIndice: escribirIndice, ESCRITURAS: ESCRITURAS, detectar: detectar, memoVacio: memoVacio, textoPlanta: textoPlanta, numero: numero, encolar: encolar,
    decidir: decidir, nuevoId: nuevoId, detectarReceta: detectarReceta, memoRecetaVacio: memoRecetaVacio, VARIABLES_RECETA: VARIABLES_RECETA,
    CAMPOS_RECETA: CAMPOS_RECETA, QUIETO_RECETA_MS: QUIETO_RECETA_MS, LATIDO_MS: LATIDO_MS, normalizarRitmo: normalizarRitmo,
    intervaloLectura: intervaloLectura, tocaLeer: tocaLeer, debeEnviar: debeEnviar,
    // v4
    PRESUPUESTO: PRESUPUESTO, listaExtras: listaExtras, variablesBalanza: variablesBalanza, detectarHumedad: detectarHumedad, detectarAlarmas: detectarAlarmas,
    detectarManual: detectarManual, detectarCorte: detectarCorte, mediana: mediana, frenoDemora: frenoDemora, normalizarPresupuesto: normalizarPresupuesto,
    demoraTurno: demoraTurno, crearTurnero: crearTurnero, aislar: aislar, crearLimitador: crearLimitador, reposoSeguro: reposoSeguro,
    pantallaIndumix: pantallaIndumix, ordenBarrido: ordenBarrido, recorrerIndice: recorrerIndice, barrerRecetas: barrerRecetas,
    eventosDeRecorrido: eventosDeRecorrido, camposEditor: camposEditor, pasivaReceta: pasivaReceta, urlDescubrible: urlDescubrible,
    extraerNombres: extraerNombres, claveConsumo: claveConsumo, restaurarIndice: restaurarIndice, restaurarPendiente: restaurarPendiente,
    pantallaPermite: pantallaPermite, CONFIG_ESCRIBE_MS: CONFIG_ESCRIBE_MS, BARRIDO_MAX_MS: BARRIDO_MAX_MS, PEDIDO_VENCE_MS: PEDIDO_VENCE_MS,
    pedidoBarrido: pedidoBarrido,
  }
  if (typeof window === "undefined" || typeof document === "undefined") { raiz.PuenteRebucret = api; return }

  // ───────────────────────────── En la PC de la planta ─────────────────────────────

  var w = window
  var CFG = w.__PUENTE_CFG || {}
  var BASE = String(CFG.base || "https://www.produccionrebucret.com").replace(/\/+$/, "")
  var MODO = CFG.modo || "propia"
  var ORIGEN = w.origin && w.origin !== "null" ? w.origin : location.origin
  if (ORIGENES.indexOf(ORIGEN) < 0) { w.alert("Puente Rebucret: esto corre solo en la pestaña de Indumix (" + ORIGENES[0] + ")."); return }
  if (MODO === "escuchar") { escuchar(); return }
  if (w.__puenteRebucret) { try { w.focus() } catch (e) { /* nada */ } return }
  w.__puenteRebucret = true

  var ls = {
    leer: function (k) { try { return w.localStorage.getItem(k) } catch (e) { return null } },
    guardar: function (k, v) { try { w.localStorage.setItem(k, v) } catch (e) { /* lleno */ } },
    borrar: function (k) { try { w.localStorage.removeItem(k) } catch (e) { /* nada */ } },
  }
  var rnd = function (b) { return w.crypto.getRandomValues(b) }
  // Reloj para medir tiempos (no salta si alguien cambia la hora de la PC): todo lo que decide si se puede escribir
  var mono = function () { return w.performance && typeof w.performance.now === "function" ? w.performance.now() : Date.now() }
  var INSTANCIA = nuevoId(rnd).slice(0, 16)

  // ── Esperas con un Worker (los temporizadores de una pestaña en segundo plano se frenan hasta 1 min) ──
  var esperas = {}, nEspera = 0, wEspera = null
  try {
    var urlE = URL.createObjectURL(new Blob(["onmessage=function(e){setTimeout(function(){postMessage(e.data.id)},e.data.ms)}"], { type: "application/javascript" }))
    wEspera = new Worker(urlE)
    wEspera.onmessage = function (m) { var f = esperas[m.data]; delete esperas[m.data]; if (f) f() }
  } catch (e) { wEspera = null }
  function esperar(ms) {
    return new Promise(function (ok) {
      if (!(ms > 0)) return ok()
      if (!wEspera) return setTimeout(ok, ms)
      var id = ++nEspera
      esperas[id] = ok
      wEspera.postMessage({ id: id, ms: ms })
    })
  }

  // ── Pantalla (todo con textContent) ──
  function el(tag, estilo, texto) {
    var e = document.createElement(tag)
    if (estilo) e.setAttribute("style", estilo)
    if (texto != null) e.textContent = texto
    return e
  }
  var contenedor
  if (MODO === "pestana") {
    contenedor = el("div", "position:fixed;right:10px;bottom:10px;z-index:2147483647;width:280px;background:#fff;border:1px solid #94a3b8;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.25);font:12px Arial,sans-serif;color:#0f172a;padding:8px")
    document.body.appendChild(contenedor)
  } else {
    document.title = "Puente Rebucret"
    document.body.setAttribute("style", "margin:0;font:14px Arial,sans-serif;color:#0f172a;background:#f8fafc")
    contenedor = el("div", "max-width:760px;margin:24px auto;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:18px")
    document.body.appendChild(contenedor)
  }
  var hTitulo = el("div", "font-weight:bold;font-size:" + (MODO === "pestana" ? "13px" : "18px") + ";margin-bottom:6px", "Puente Rebucret · Indumix")
  var renglon = el("div", "padding:8px 10px;border-radius:6px;font-size:" + (MODO === "pestana" ? "12px" : "16px") + ";margin:6px 0")
  var segundo = el("div", "color:#334155;margin:4px 0")
  var renglonRecetas = el("div", "color:#334155;margin:4px 0")
  var zonaCodigo = el("div", "margin:8px 0")
  var zonaDiag = el("div", "display:none;margin-top:10px;border-top:1px solid #e2e8f0;padding-top:8px")
  var pie = el("div", "color:#64748b;font-size:11px;margin-top:10px", "Este puente no maneja la planta y nunca frena un botón: solo lee. Lo único que mueve es qué receta o reporte muestra Indumix en pantalla, con la planta quieta y la llave prendida en el sistema. No cierres esta pestaña. Versión " + VERSION + ".")
  var botones = el("div", "margin-top:6px")
  function boton(texto, fn) { var b = el("button", "margin:2px 6px 2px 0;padding:4px 8px;border:1px solid #94a3b8;border-radius:5px;background:#fff;cursor:pointer;font-size:12px", texto); b.addEventListener("click", fn); return b }
  var bLeer = boton("Leer las 20 recetas ahora", function () { S.barridoPedido = { desde: Date.now(), intentos: 0 }; S.barridoNoAntes = 0; S.esperandoRecetas = null; pintar() })
  var bDiag = boton("Diagnóstico", function () { abrirDiagnostico() })
  var bCodigo = boton("Cambiar código", function () { pedirCodigo(true) })
  botones.appendChild(bLeer)
  botones.appendChild(bDiag)
  botones.appendChild(bCodigo)
  var cuerpoCaja = el("div")
  ;[hTitulo, renglon, segundo, renglonRecetas, zonaCodigo, zonaDiag, botones, pie].forEach(function (x) { cuerpoCaja.appendChild(x) })
  if (MODO === "pestana") {
    var bMin = boton("—", function () { var oculto = cuerpoCaja.style.display === "none"; cuerpoCaja.style.display = oculto ? "" : "none"; bMin.textContent = oculto ? "—" : "Puente" })
    bMin.setAttribute("style", bMin.getAttribute("style") + ";float:right")
    contenedor.appendChild(bMin)
  }
  contenedor.appendChild(cuerpoCaja)

  var COLORES = { verde: "background:#dcfce7;color:#14532d", ambar: "background:#fef3c7;color:#78350f", rojo: "background:#fee2e2;color:#7f1d1d", gris: "background:#e2e8f0;color:#334155" }
  var hh = function (t) { var d = new Date(t); var p = function (n) { return (n < 10 ? "0" : "") + n }; return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()) }
  var hm = function (t) { return hh(t).slice(0, 5) }
  var iso = function (t) { return t ? new Date(t).toISOString() : null }

  // ── Estado del puente ──
  var S = {
    codigo: ls.leer(CLAVE_CODIGO), config: null, configAt: 0, memo: null, frenado: null, pausado: false, otro: false,
    ultimoEnvio: null, ultimoEnvioOk: null, sinInternetDesde: null, esperaHasta: 0, backoff: 0, indumixOk: null, indumixDesde: null, indumixError: null,
    enviado: null, ultimoEnvioMs: 0, ocupado: false, diagnostico: false, ultimaPasada: 0, reportesVistos: [], reportePendiente: false, ultimoRepQuieto: 0,
    descartados: 0, memoReceta: null, ultimaLectura: 0, ultimaReceta: 0, bajandoConfig: false,
    // v4
    extras: {}, cuarentena: [], fallasExtras: 0, aislando: false, memoHumedad: null, memoAlarmas: null, memoManual: null, memoCorte: null, memoPasiva: null,
    latencias: [], sinRespuesta: 0, frenoHasta: 0, ultimaOkNucleo: 0, nucleoClave: null, nucleoQuietoDesde: null, ultimoFin: null,
    instancias: 1, idxReceta: null, idxReporte: null, ajenoReceta: null, ajenoReporte: null, ultimoManual: null,
    barridoPedido: null, ultimoBarrido: 0, barridoNoAntes: 0, resultadoBarrido: null, esperandoRecetas: null, ultimoConsumo: 0,
    // Con el reloj `mono` (reposo seguro): configuración bajada y freno por demora
    mConfig: 0, mFreno: 0,
    // Barrido o reportes en curso (corren aparte del tic: el núcleo se sigue leyendo y el estado se sigue mandando)
    recorriendo: false, pendiente: null, pendienteNoAntes: 0,
  }
  var limitador = crearLimitador({ por_hora: 150 })
  try { var mm = JSON.parse(ls.leer(CLAVE_MEMO) || "null"); if (mm && mm.contador != null && Date.now() - mm.at < 7 * 86400000) S.memo = { contador: mm.contador, abierta: null, previos: null, ultima_buena: null, ultima_mala: null, quieto_ms: 0, estado: "desconocido" } } catch (e) { /* nada */ }

  function presupuesto() { return normalizarPresupuesto(S.config && S.config.presupuesto) }
  var turnero = crearTurnero({ ahora: mono, esperar: esperar }, PRESUPUESTO)
  try {
    var pend = JSON.parse(ls.leer(CLAVE_PENDIENTE) || "null")
    if (pend && Object.prototype.hasOwnProperty.call(ESCRITURAS, pend.variable)) S.pendiente = { variable: pend.variable, original: entero(pend.original), escrito: entero(pend.escrito), at: pend.at || null }
  } catch (e) { /* nada */ }
  function anotarPendiente(x) {
    S.pendiente = x ? { variable: x.variable, original: x.original, escrito: x.escrito, at: new Date().toISOString() } : null
    if (x) ls.guardar(CLAVE_PENDIENTE, JSON.stringify(S.pendiente)); else ls.borrar(CLAVE_PENDIENTE)
  }

  /** Un pedido a Indumix con tiempo máximo (2,5 s): se corta con AbortController y con una espera del Worker. */
  function conTiempo(fn, ms) {
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null
    var hecho = false
    var corte = esperar(ms || 2500).then(function () {
      if (hecho) return
      if (ctl) try { ctl.abort() } catch (e) { /* nada */ }
      var e = new Error("Indumix no respondió a tiempo")
      e.name = "AbortError"
      throw e
    })
    var pedido = Promise.resolve().then(function () { return fn(ctl ? ctl.signal : undefined) })
    return Promise.race([pedido, corte]).then(function (r) { hecho = true; return r }, function (e) { hecho = true; throw e })
  }

  function cola() { try { return JSON.parse(ls.leer(CLAVE_COLA) || "[]") } catch (e) { return [] } }
  function guardarCola(c) { ls.guardar(CLAVE_COLA, JSON.stringify(c)) }
  function apartar(items, status, error) {
    var prev = []
    try { prev = JSON.parse(ls.leer(CLAVE_RECHAZADOS) || "[]") } catch (e) { /* nada */ }
    ls.guardar(CLAVE_RECHAZADOS, JSON.stringify(prev.concat(items.map(function (x) { return { item: x, status: status, error: error, at: new Date().toISOString() } })).slice(-50)))
  }
  function agregar(item) {
    var r = encolar(cola(), item)
    S.descartados += r.descartados
    guardarCola(r.cola)
  }
  function agregarEvento(e) {
    agregar({ id: nuevoId(rnd), clase: "evento", tipo: e.tipo, cuerpo: { tipo: e.tipo, at_pc: e.at != null ? new Date(e.at).toISOString() : new Date().toISOString(), contador: e.contador == null ? null : e.contador, fin_estimado: !!e.fin_estimado, datos: e.datos || {} } })
  }

  function textoRecetas() {
    var cfg = S.config
    if (!cfg) return ""
    var r = S.resultadoBarrido
    var base = r ? "Recetas: " + r.texto + " " + hm(r.at) : "Recetas: sin barrido todavía"
    if (limitador.bloqueado) return "Recetas: no escribe más (" + limitador.bloqueado + "). Recargá la pestaña del puente y avisá en el sistema."
    var p = S.pendiente
    if (p) return "Quedó " + (p.variable === NE_REPORTE ? "el reporte" : "la receta") + " " + (p.escrito || "?") + " en pantalla (estaba la " + (p.original || "?") + "): se deja como estaba con la planta quieta"
    if (!cfg.lee_recetas) return base + " · llave apagada (solo lectura pasiva)"
    if (S.esperandoRecetas && (S.barridoPedido || Number(cfg.barrido_cada_min) > 0)) return base + " · esperando (" + S.esperandoRecetas + ")"
    if (S.recorriendo) return base + " · leyendo…"
    if (S.barridoPedido) return base + " · por leer"
    if (!(Number(cfg.barrido_cada_min) > 0)) return base + " · automático apagado: tocá «Leer las 20 recetas ahora»"
    return base + " · próxima " + hm(S.ultimoBarrido + Number(cfg.barrido_cada_min) * 60000)
  }

  function pintar() {
    var n = cola().length
    var t, c
    if (S.otro) { t = "Ya hay otro puente abierto en esta PC: cerrá esta pestaña"; c = "rojo"; document.title = "✕ Puente: ya hay otro abierto" }
    else if (!S.codigo) { t = "Falta el código del puesto: pegalo abajo (te lo da Bautista)"; c = "rojo"; document.title = "✕ Puente: falta el código" }
    else if (S.frenado) { t = "El sistema rechazó el código del puesto: pedile uno nuevo a Bautista"; c = "rojo"; document.title = "✕ Puente: código rechazado" }
    else if (S.pausado) { t = "El puesto está apagado en el sistema: no se envía nada"; c = "gris"; document.title = "■ Puente: puesto apagado" }
    else if (S.indumixOk === false) { t = "Indumix no responde desde " + hh(S.indumixDesde) + " (corte de luz o de red)"; c = "rojo"; document.title = "✕ Puente: Indumix no responde" }
    else if (S.sinInternetDesde) { t = "Sin internet · se guarda en esta PC · " + n + " por subir" + (S.ultimoEnvioOk ? " · último envío " + hh(S.ultimoEnvioOk) : ""); c = "ambar"; document.title = "▲ Puente sin internet (" + n + ")" }
    else if (S.ultimoEnvioOk) { t = "Conectado al sistema · Versión " + VERSION + " · último envío " + hh(S.ultimoEnvioOk) + (n ? " · " + n + " por subir" : ""); c = "verde"; document.title = "● Puente OK " + hm(S.ultimoEnvioOk) }
    else { t = "Arrancando…"; c = "gris"; document.title = "Puente Rebucret" }
    renglon.textContent = t
    renglon.setAttribute("style", renglon.getAttribute("style").replace(/background:[^;]*;color:[^;]*/, "") + ";" + COLORES[c])
    var m = S.memo
    if (!m || m.contador == null) segundo.textContent = "Indumix: leyendo…"
    else if (m.abierta) segundo.textContent = "Indumix: Cargando N° " + m.abierta.contador + (m.previos ? " · ciclo " + (m.previos[V.ciclo] || "?") + "/" + (m.previos[V.ciclos] || "?") : "") + (m.abierta.camion ? " · " + m.abierta.camion : "") + (m.abierta.observacion ? " · " + m.abierta.observacion : "")
    else segundo.textContent = "Indumix: Libre · contador " + m.contador
    if (S.memoReceta && S.memoReceta.n != null) segundo.textContent += " · editor de recetas: N° " + S.memoReceta.n
    if (S.frenoHasta > Date.now()) segundo.textContent += " · Indumix lento: lecturas extra en pausa hasta " + hm(S.frenoHasta)
    if (S.cuarentena.length) segundo.textContent += " · " + S.cuarentena.length + " variable(s) en cuarentena"
    if (S.descartados) segundo.textContent += " · " + S.descartados + " avisos viejos descartados (cola llena)"
    renglonRecetas.textContent = textoRecetas()
    bLeer.style.display = S.config && S.config.lee_recetas && !limitador.bloqueado ? "" : "none"
  }

  function pedirCodigo(cambiar) {
    while (zonaCodigo.firstChild) zonaCodigo.removeChild(zonaCodigo.firstChild)
    if (S.codigo && !cambiar) return
    var l = el("div", "margin-bottom:4px", "Pegá el código del puesto (lo genera Bautista en Carga › Recetas de la planta › Puente de la planta):")
    var inp = el("input", "width:100%;box-sizing:border-box;padding:6px;font:12px monospace;border:1px solid #94a3b8;border-radius:5px")
    inp.setAttribute("type", "password")
    inp.setAttribute("autocomplete", "off")
    var ok = boton("Guardar", function () {
      var v = String(inp.value || "").trim()
      if (!RE_CODIGO.test(v)) { l.textContent = "Ese código no tiene el formato correcto. Copialo entero de nuevo."; return }
      ls.guardar(CLAVE_CODIGO, v)
      S.codigo = v
      S.frenado = null
      while (zonaCodigo.firstChild) zonaCodigo.removeChild(zonaCodigo.firstChild)
      S.config = null
      void bajarConfig()
      pintar()
    })
    zonaCodigo.appendChild(l)
    zonaCodigo.appendChild(inp)
    zonaCodigo.appendChild(ok)
    if (cambiar && S.codigo) zonaCodigo.appendChild(boton("Cancelar", function () { pedirCodigo(false) }))
  }

  // ── Hablar con el sistema (https, sin cookies) ──
  function alSistema(ruta, metodo, cuerpo) {
    var h = { Authorization: "Bearer " + S.codigo }
    if (cuerpo != null) h["Content-Type"] = "application/json"
    return fetch(BASE + ruta, { method: metodo, headers: h, body: cuerpo != null ? JSON.stringify(cuerpo) : undefined, credentials: "omit", mode: "cors", cache: "no-store" })
      .then(function (r) { return r.json().catch(function () { return {} }).then(function (j) { return { status: r.status, json: j, retry: Number(r.headers.get("Retry-After")) || 0 } }) },
        function () { return { status: 0, json: {}, retry: 0 } })
  }

  function tratarCorte(status, retry) {
    var d = decidir(status, null)
    if (d === "frena") { S.frenado = true; S.reintentoFrenado = Date.now() + 5 * 60000 }
    else if (d === "pausa") { S.pausado = true; S.esperaHasta = Date.now() + 60000 }
    else if (d === "espera") S.esperaHasta = Date.now() + Math.max(2, retry || 5) * 1000
    else if (d === "reintenta") {
      S.backoff = Math.min(60000, S.backoff ? S.backoff * 2 : 2000)
      S.esperaHasta = Date.now() + S.backoff
      if (status === 0 && !S.sinInternetDesde) S.sinInternetDesde = Date.now()
    }
    return d
  }

  function bajarConfig(forzar) {
    if (!S.codigo || (S.frenado && !forzar)) return Promise.resolve()
    if (S.bajandoConfig) return Promise.resolve()
    S.bajandoConfig = true
    S.configIntento = Date.now()
    return alSistema("/api/carga/puente/config", "GET", null).then(function (r) {
      if (r.status === 200 && r.json && Array.isArray(r.json.variables_estado)) {
        var j = r.json
        j.variables_estado = j.variables_estado.filter(function (x) { return RE_VARIABLE.test(x) })
        j.variables_reporte = (j.variables_reporte || []).filter(function (x) { return RE_VARIABLE.test(x) })
        var ritmo = normalizarRitmo(j)
        j.intervalo_ms = ritmo.intervalo_ms
        j.intervalo_carga_ms = ritmo.intervalo_carga_ms
        j.variables_extra = j.variables_extra && typeof j.variables_extra === "object" ? j.variables_extra : {}
        j.extras = listaExtras(j.variables_extra)
        j.lee_recetas = j.lee_recetas === true
        j.lee_reportes = j.lee_reportes === true
        var cada = Number(j.barrido_cada_min)
        j.barrido_cada_min = isFinite(cada) && cada >= 30 ? Math.min(cada, 24 * 60) : 0
        var cambioIntervalo = !S.config || S.config.intervalo_carga_ms !== j.intervalo_carga_ms
        S.config = j
        S.configAt = Date.now()
        S.mConfig = mono()
        S.frenado = null
        S.pausado = false
        S.sinInternetDesde = null
        if (cambioIntervalo) arrancarMetronomo()
        if (j.lee_reportes && !S.ultimaPasada) S.reportePendiente = 10 // al arrancar: los 10 (puesta al día)
      } else tratarCorte(r.status, r.retry)
      pintar()
    }).then(function () { S.bajandoConfig = false }, function () { S.bajandoConfig = false })
  }

  // ── Leer Indumix (mismo origen), siempre por el turnero ──
  function leerIndumix(nombres, prioridad) {
    var max = presupuesto().max_vars
    var lotes = []
    for (var i = 0; i < nombres.length; i += max) lotes.push(nombres.slice(i, i + max))
    var out = {}
    return lotes.reduce(function (p, lote) {
      return p.then(function () {
        return turnero.pedir(prioridad == null ? 6 : prioridad, prioridad + "|" + lote.join(","), lote.length, function () {
          var t0 = mono()
          return conTiempo(function (signal) {
            return fetch(ORIGEN + "/cgi-bin/ILRReadValues.exe", { method: "POST", body: armarPedido(lote), cache: "no-store", credentials: "same-origin", signal: signal })
              .then(function (r) { if (!r.ok) throw new Error("Indumix respondió " + r.status); return r.text() })
          }).then(function (txt) {
            S.latencias = S.latencias.concat([mono() - t0]).slice(-10)
            S.sinRespuesta = 0
            return parsearRespuesta(txt)
          }, function (e) {
            if (e && e.name === "AbortError") S.sinRespuesta++
            throw e
          })
        }).then(function (v) { for (var k in v) out[k] = v[k] })
      })
    }, Promise.resolve()).then(function () {
      if (frenoDemora(S.latencias, S.sinRespuesta, presupuesto()) && S.frenoHasta < Date.now()) {
        S.frenoHasta = Date.now() + presupuesto().freno_min * 60000
        S.mFreno = mono() + presupuesto().freno_min * 60000
      }
      return out
    })
  }

  // ── Un tic del metrónomo ──
  // El Worker late al ritmo rápido (1 s). Cargando se lee en cada tic; en reposo, cada 3 s (5 s con Indumix lento).
  // Nunca dos tics superpuestos: si el anterior sigue en curso, el tic se saltea.
  function tic() {
    // Con el código rechazado igual se vuelve a probar cada ~5 min (un rechazo pudo ser un problema pasajero del sistema)
    if (S.frenado && !S.ocupado && S.codigo && Date.now() >= (S.reintentoFrenado || 0)) { S.reintentoFrenado = Date.now() + 5 * 60000; void bajarConfig(true) }
    // Con una llave prendida (o un índice movido pendiente de restaurar, M-2), la configuración se vuelve a bajar cada
    // 30 s (apagar una llave frena las escrituras en ≤ 60 s; restaurar exige configuración de < 2 min).
    // Corre aunque el tic esté ocupado (un barrido mira S.config en cada paso).
    var ultConfig = Math.max(S.configAt, S.configIntento || 0)
    if (S.config && (S.config.lee_recetas || S.config.lee_reportes || S.pendiente) && Date.now() - ultConfig > 30000) void bajarConfig()
    else if (S.config && Date.now() - ultConfig > 10 * 60000) void bajarConfig()
    if (S.ocupado || S.otro || !S.codigo || S.frenado) return
    var ahora = Date.now()
    var ritmo = normalizarRitmo(S.config)
    var lento = S.frenoHasta > ahora
    var reposo = lento ? Math.max(5000, ritmo.intervalo_ms) : ritmo.intervalo_ms
    if (!tocaLeer(ahora, S.ultimaLectura, S.memo && S.memo.estado === "cargando" ? ritmo.intervalo_carga_ms : reposo, ritmo.intervalo_carga_ms)) return
    S.ultimaLectura = ahora
    if (!S.config) { if (ahora >= S.esperaHasta) void bajarConfig(); return }
    S.ocupado = true
    leerIndumix(S.config.variables_estado, 0).then(function (v) { return { ok: true, valores: v } }, function (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 200) } })
      .then(function (lectura) {
        var abiertaAntes = S.memo && S.memo.abierta ? S.memo.abierta.contador : null
        if (lectura.ok) { S.indumixOk = true; S.indumixDesde = null; S.indumixError = null; S.ultimaOkNucleo = mono() }
        else { if (S.indumixOk !== false) S.indumixDesde = ahora; S.indumixOk = false; S.indumixError = lectura.error }
        var rc = detectarCorte(S.memoCorte, lectura.ok, lectura.error, abiertaAntes, ahora)
        S.memoCorte = rc.memo
        rc.eventos.forEach(agregarEvento)
        var r = detectar(S.memo, lectura, ahora, { sube_al: S.config.contador_sube_al, var_tiempo: S.config.variable_tiempo_carga })
        S.memo = r.memo
        if (S.memo.contador != null) ls.guardar(CLAVE_MEMO, JSON.stringify({ contador: S.memo.contador, at: ahora }))
        // El núcleo quieto (sin contar los textos que el plantista tipea para el próximo): para el reposo seguro
        if (lectura.ok) {
          var sinTextos = {}
          for (var k in lectura.valores) if (k !== V.cliente && k !== V.camion && k !== V.observacion) sinTextos[k] = lectura.valores[k]
          var clave = JSON.stringify(sinTextos)
          if (clave !== S.nucleoClave) { S.nucleoClave = clave; S.nucleoQuietoDesde = mono() }
        }
        var hum = (S.memoHumedad && S.memoHumedad.conf) || {}
        r.eventos.forEach(function (e) {
          if (e.tipo === "carga_nueva") for (var s in hum) e.datos["h_" + s] = hum[s]
          if (e.tipo === "fin_sospechado" || e.tipo === "carga_terminada") S.ultimoFin = mono()
          agregarEvento(e)
          if (e.tipo === "fin_sospechado" || e.tipo === "carga_terminada" || e.tipo === "carga_nueva" || e.tipo === "visto_tarde") S.reportePendiente = Math.max(Number(S.reportePendiente) || 0, 3)
          if (e.tipo === "fin_sospechado" || e.tipo === "carga_terminada") S.consumoPendiente = "fin"
        })
        return (lectura.ok ? leerExtras(ahora) : Promise.resolve()).then(function () {
          // El editor de recetas se mira al ritmo de reposo aunque la planta cargue (no durante un barrido o una pasada
          // de reportes: el índice lo está moviendo el puente, y el recorrido mira por su cuenta si lo toca una persona)
          var recetas = lectura.ok && !S.recorriendo && tocaLeer(ahora, S.ultimaReceta, reposo, ritmo.intervalo_carga_ms)
          if (recetas) S.ultimaReceta = ahora
          return recetas ? mirarRecetas(ahora) : null
        }).then(function () { return enviarEstado(lectura, ahora) })
      })
      .then(function () { return subirReporte() })
      .then(function () { return subirRecetas() })
      .then(function () { return leerConsumos() })
      .catch(function () { /* se reintenta en el próximo tic */ })
      .then(function () { S.ocupado = false; pintar(); recorridos() })
  }

  /**
   * Barrido de recetas, pasada de reportes y un índice que quedó movido: corren APARTE del tic (B1). Mientras tanto el
   * tic sigue leyendo el núcleo (prioridad 0 en el turnero), detectando cortes y mandando el estado; el reposo seguro de
   * cada paso usa esas lecturas. De a un recorrido por vez.
   */
  function recorridos() {
    if (S.recorriendo || S.otro || !S.codigo || S.frenado || !S.config) return
    S.recorriendo = true
    Promise.resolve()
      .then(function () { return indicePendiente() })
      .then(function (sigue) { return sigue ? null : pasadaDeReportes() })
      .then(function () { return S.pendiente ? null : barrido() })
      .catch(function () { /* se reintenta en el próximo tic */ })
      .then(function () { S.recorriendo = false; pintar() })
  }

  /** Momento de la planta para los cambios manuales. */
  function momento() {
    var m = S.memo
    if (!m || m.estado === "desconocido") return "desconocido"
    if (m.abierta) return m.abierta.susp_desde != null ? "suspendida" : "cargando"
    return "libre"
  }

  // Las extras van en un pedido aparte del núcleo (si fallan, el núcleo sigue): humedad, alarmas, balanzas, agua extra
  function leerExtras(ahora) {
    var cfg = S.config
    var lista = (cfg.extras || []).filter(function (v) { return S.cuarentena.indexOf(v) < 0 })
    if (!lista.length || S.aislando) return Promise.resolve()
    return leerIndumix(lista, 1).then(function (v) {
      S.fallasExtras = 0
      S.extras = v
      var x = cfg.variables_extra || {}
      var contador = S.memo && S.memo.abierta ? S.memo.abierta.contador : null
      var h = detectarHumedad(S.memoHumedad, v, (x.humedad && x.humedad.salidas) || {}, ahora)
      S.memoHumedad = h.memo
      h.eventos.forEach(agregarEvento)
      var a = detectarAlarmas(S.memoAlarmas, v, (x.alarmas && x.alarmas.lista) || [], contador, ahora)
      S.memoAlarmas = a.memo
      a.eventos.forEach(agregarEvento)
      var mn = detectarManual(S.memoManual, v, (x.manual && x.manual.lista) || [], variablesBalanza(x), momento(), contador, ahora)
      S.memoManual = mn.memo
      mn.eventos.forEach(function (e) { S.ultimoManual = mono(); agregarEvento(e) })
    }, function () {
      // Tres fallas seguidas con el núcleo bien: se busca la culpable y queda en cuarentena (no se vuelve a pedir)
      S.fallasExtras++
      if (S.fallasExtras < 3) return
      S.fallasExtras = 0
      S.aislando = true
      var probar = function (l) { return leerIndumix(l, 1).then(function () { return true }, function () { return false }) }
      return aislar(lista, probar).then(function (culpables) {
        S.cuarentena = S.cuarentena.concat(culpables.filter(function (c) { return S.cuarentena.indexOf(c) < 0 })).slice(0, 60)
      }).then(function () { S.aislando = false }, function () { S.aislando = false })
    })
  }

  // Segunda lectura del tic: el editor de recetas (y el índice de REPORTE). SOLO LEE.
  function mirarRecetas(ahora) {
    return leerIndumix(VARIABLES_RECETA.concat([NE_REPORTE]), 2).then(function (v) { return { ok: true, valores: v } }, function () { return { ok: false } })
      .then(function (l) {
        var r = detectarReceta(S.memoReceta, l, ahora)
        S.memoReceta = r.memo
        r.eventos.forEach(function (e) { agregarEvento(e) })
        if (!l.ok) return
        // Alguien movió un índice o está editando: el puente no escribe por 30 min
        var nr = entero(l.valores[V_RECETA.abierta]), np = entero(l.valores[NE_REPORTE])
        if (S.idxReceta != null && nr !== S.idxReceta) S.ajenoReceta = mono()
        if (S.idxReporte != null && np !== S.idxReporte) S.ajenoReporte = mono()
        S.idxReceta = nr
        S.idxReporte = np
        var editando = entero(l.valores[V_RECETA.guardar]) === 1 || !!(S.memoReceta && S.memoReceta.ultimo_cambio != null)
        if (editando) S.ajenoReceta = mono()
        // Lectura pasiva: la receta abierta, quieta ≥ 6 s, se sube una vez por huella
        var p = pasivaReceta(S.memoPasiva, l, ahora, editando)
        S.memoPasiva = p.memo
        if (p.subir) agregar({ id: nuevoId(rnd), clase: "recetas", tipo: "recetas", cuerpo: { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), origen: "editor", completo: false, recetas: [p.subir] } })
      })
  }

  function estadoRecetas() {
    var r = S.resultadoBarrido
    var cada = S.config ? Number(S.config.barrido_cada_min) || 0 : 0
    return {
      ultimo_barrido_pc: r ? iso(r.at) : null, resultado: r ? String(r.texto).slice(0, 80) : null,
      proximo_pc: cada > 0 && S.ultimoBarrido ? iso(S.ultimoBarrido + cada * 60000) : null,
      esperando: S.esperandoRecetas ? String(S.esperandoRecetas).slice(0, 80) : null,
      bloqueado: limitador.bloqueado ? String(limitador.bloqueado).slice(0, 80) : null, escritas_hora: limitador.porHora(mono()),
    }
  }

  function enviarEstado(lectura, ahora) {
    if (S.pausado && Date.now() < S.esperaHasta) return Promise.resolve()
    if (Date.now() < S.esperaHasta) return Promise.resolve()
    var c = cola()
    // Hasta 10 eventos y ~5 KB por envío (el sistema acepta 8 KB en total)
    var evs = [], bytes = 0
    c.filter(function (x) { return x.clase === "evento" }).some(function (x) {
      var t = JSON.stringify(x.cuerpo).length
      if (evs.length >= 10 || (evs.length && bytes + t > 5000)) return true
      evs.push(x)
      bytes += t
      return false
    })
    var valores = lectura.ok ? lectura.valores : {}
    var extras = {}
    ;(S.config.extras || []).forEach(function (k) { if (S.extras[k] !== undefined) extras[k] = String(S.extras[k]).slice(0, 80) })
    var resumen = JSON.stringify(valores) + "|" + JSON.stringify(extras) + "|" + lectura.ok + "|" + (S.memo && S.memo.estado)
    var cargando = !!(S.memo && S.memo.estado === "cargando")
    if (!debeEnviar({ eventos: evs.length, cargando: cargando, ahora: ahora, ultimoEnvioMs: S.ultimoEnvioMs, resumen: resumen, enviado: S.enviado })) return Promise.resolve()
    var lat = S.latencias.length ? { mediana: Math.round(mediana(S.latencias)), maxima: Math.round(Math.max.apply(null, S.latencias)) } : null
    var cuerpo = {
      v: 2, version: VERSION, instancia: INSTANCIA, pc_at: new Date().toISOString(), indumix_ok: !!lectura.ok,
      indumix_error: lectura.ok ? null : lectura.error || null, valores: valores, actividad: S.memo ? S.memo.estado : "desconocido",
      carga_abierta: S.memo && S.memo.abierta ? S.memo.abierta.contador : null, por_subir: c.length,
      eventos: evs.map(function (x) { var o = x.cuerpo; return { id: x.id, tipo: o.tipo, at_pc: o.at_pc, contador: o.contador, fin_estimado: o.fin_estimado, datos: o.datos } }),
      config_v: S.config.config_v || null,
      extras: extras, latencia_ms: lat, cuarentena: S.cuarentena.slice(0, 60), recetas: estadoRecetas(),
    }
    return alSistema("/api/carga/puente/estado", "POST", cuerpo).then(function (r) {
      var d = decidir(r.status, r.json)
      if (d === "sale") {
        S.enviado = resumen
        S.ultimoEnvioMs = ahora
        S.ultimoEnvioOk = Date.now()
        S.sinInternetDesde = null
        S.backoff = 0
        S.pausado = false
        if (r.json && typeof r.json.instancias === "number") S.instancias = r.json.instancias
        var res = (r.json && r.json.eventos) || {}
        var fuera = {}, rech = []
        evs.forEach(function (x) { if (res[x.id] === "ok" || res[x.id] === "duplicado") fuera[x.id] = 1; else if (res[x.id] === "rechazado") { fuera[x.id] = 1; rech.push(x) } })
        if (rech.length) apartar(rech, 200, "rechazado")
        guardarCola(cola().filter(function (x) { return !fuera[x.id] }))
        if (r.json && r.json.config_cambio) void bajarConfig()
      } else if (d === "rechazado" && /^Variable fuera de la lista/.test(String((r.json && r.json.error) || ""))) {
        // La lista de extras cambió en el sistema: se manda sin extras hasta bajar la configuración nueva (los eventos se quedan)
        S.config.extras = []
        S.extras = {}
        void bajarConfig()
      } else if (d === "rechazado" && evs.length) {
        // un evento inválido no traba la cola: se aparta el lote y se sigue
        apartar(evs, r.status, (r.json && r.json.error) || "")
        var ids = {}
        evs.forEach(function (x) { ids[x.id] = 1 })
        guardarCola(cola().filter(function (x) { return !ids[x.id] }))
      } else tratarCorte(r.status, r.retry)
    })
  }

  function subirReporte() {
    if (S.frenado || S.pausado || Date.now() < S.esperaHasta) return Promise.resolve()
    var rep = cola().filter(function (x) { return x.clase === "reporte" })[0]
    if (!rep) return Promise.resolve()
    var cuerpo = rep.cuerpo
    cuerpo.pc_at = new Date().toISOString()
    return alSistema("/api/carga/puente/reporte", "POST", cuerpo).then(function (r) {
      var d = decidir(r.status, r.json)
      if (d === "sale" || d === "rechazado") {
        if (d === "rechazado") apartar([rep], r.status, (r.json && r.json.error) || "")
        guardarCola(cola().filter(function (x) { return x.id !== rep.id }))
      } else if (d === "pausa") S.esperaHasta = Date.now() + 60000 // p. ej. la llave de reportes se apagó
      else tratarCorte(r.status, r.retry)
    })
  }

  function subirRecetas() {
    if (S.frenado || S.pausado || Date.now() < S.esperaHasta) return Promise.resolve()
    var it = cola().filter(function (x) { return x.clase === "recetas" })[0]
    if (!it) return Promise.resolve()
    var cuerpo = it.cuerpo
    return alSistema("/api/carga/puente/recetas", "POST", cuerpo).then(function (r) {
      var d = decidir(r.status, r.json)
      // 409 (llave apagada) o rechazado: se aparta; no traba la cola
      if (d === "sale" || d === "rechazado" || d === "pausa") {
        if (d !== "sale") apartar([it], r.status, (r.json && r.json.error) || "")
        guardarCola(cola().filter(function (x) { return x.id !== it.id }))
      } else tratarCorte(r.status, r.retry)
    })
  }

  // Totales de consumo de Indumix: al terminar cada carga y cada 10 min en reposo (lista vacía hasta identificarlos)
  function leerConsumos() {
    var x = S.config && S.config.variables_extra
    var lista = ((x && x.consumos && x.consumos.lista) || []).filter(function (v) { return RE_VARIABLE.test(v) && S.cuarentena.indexOf(v) < 0 }).slice(0, 19)
    if (!lista.length || S.frenoHasta > Date.now()) return Promise.resolve()
    var por = S.consumoPendiente ? "fin" : Date.now() - S.ultimoConsumo >= 600000 && S.memo && S.memo.estado === "libre" ? "reposo" : null
    if (!por) return Promise.resolve()
    S.consumoPendiente = null
    S.ultimoConsumo = Date.now()
    return leerIndumix(lista, 5).then(function (v) {
      var datos = { por: por }
      lista.forEach(function (k) { var n = numero(v[k]); if (n != null) datos[claveConsumo(k)] = n })
      agregarEvento({ tipo: "consumos", contador: null, at: Date.now(), datos: datos })
    }, function () { /* nada */ })
  }

  // ── Escrituras de índices (6): siempre por escribirIndice, con el limitador y el reposo seguro ──
  // Todas las horas de acá son del reloj `mono` (no salta si cambian la hora de la PC)
  function datosReposo(prohibida, llave) {
    return {
      ahora: mono(), llave: llave, config_at: S.mConfig, indumix_ok_at: S.ultimaOkNucleo, valores: S.memo && S.memo.previos, estado: S.memo && S.memo.estado,
      abierta: S.memo && S.memo.abierta, nucleo_quieto_desde: S.nucleoQuietoDesde, ultimo_fin: S.ultimoFin, diagnostico: S.diagnostico, instancias: S.instancias,
      pantalla: pantallaIndumix(MODO === "pestana" ? w : w.opener), prohibida: prohibida, ajeno_at: prohibida === "recetas" ? S.ajenoReceta : S.ajenoReporte,
      manual_at: S.ultimoManual, bloqueado: limitador.bloqueado, freno_hasta: S.mFreno,
    }
  }
  /** Lee Proceso y PB_INICIO sin pasar por el turnero (se usa DENTRO del turno de una escritura). null si no respondió. */
  function leerArranque() {
    return conTiempo(function (signal) {
      return fetch(ORIGEN + "/cgi-bin/ILRReadValues.exe", { method: "POST", body: armarPedido([V.proceso, V.pb_inicio]), cache: "no-store", credentials: "same-origin", signal: signal })
        .then(function (r) { if (!r.ok) throw new Error("Indumix respondió " + r.status); return r.text() })
    }).then(function (t) { return parsearRespuesta(t) }).then(null, function () { return null })
  }
  function noEnviada(texto) { var e = new Error(texto); e.noEnviada = true; return e }
  function depEscritura(prohibida, llave, prioridad) {
    return {
      // Cada lectura que responde cuenta como «Indumix respondió» para el reposo seguro
      leer: function (vars) { return leerIndumix(vars, prioridad).then(function (v) { S.ultimaOkNucleo = mono(); return v }) },
      escribir: function (variable, n, restaurar) {
        try { limitador.pedir(mono(), restaurar) } catch (e) { return Promise.reject(noEnviada(String((e && e.message) || e))) }
        // En el mismo turno: se vuelven a leer Proceso y PB_INICIO y recién ahí se escribe (2,5 s como mucho cada uno).
        // Restaurar es la ÚNICA escritura que sale aunque la planta esté arrancando: deja la pantalla como estaba.
        // Al restaurar no se relee nada (M-1): sale aunque la planta esté arrancando
        return turnero.pedir(prioridad, null, 1, function () {
          return (restaurar ? Promise.resolve(null) : leerArranque()).then(function (v) {
            if (!restaurar) {
              if (!v) throw noEnviada("reposo: Indumix sin responder")
              if (normalProceso(v[V.proceso]) !== "FIN") throw noEnviada("reposo: planta en proceso")
              if (!esCero(v[V.pb_inicio])) throw noEnviada("reposo: planta arrancando")
            }
            return conTiempo(function (signal) {
              return escribirIndice(variable, n, function (u, o) { o.signal = signal; return fetch(u, o) }, ORIGEN)
            })
          })
        }).then(function (r) {
          if (r && r.ok === false) throw new Error("Indumix respondió " + r.status)
        })
      },
      esperar: esperar,
      ahora: mono,
      seguro: function () { return reposoSeguro(datosReposo(prohibida, llave())) },
      pantalla: function () { return pantallaIndumix(MODO === "pestana" ? w : w.opener) },
      anotar: anotarPendiente,
    }
  }
  function despuesDeRecorrido(res, eventos) {
    eventos.forEach(function (e) { e.at = Date.now(); agregarEvento(e) })
    // No quedó como estaba o no se pudo verificar: no escribe más hasta recargar la pestaña (y el sistema avisa)
    if (res.restaurado === false) limitador.bloqueado = "no pudo dejar Indumix como estaba"
    else if (res.verificado === false) limitador.bloqueado = "no pudo verificar que Indumix quedó como estaba"
    var bien = res.restaurado === true && res.verificado === true
    if (res.variable === V_RECETA.abierta && res.restaurado !== null) S.idxReceta = bien ? res.original : null
    if (res.variable === NE_REPORTE && res.restaurado !== null) S.idxReporte = bien ? res.original : null
    // El editor volvió a abrir la receta original (con lo guardado): la lectura pasiva y el detector arrancan de cero
    if (res.variable === V_RECETA.abierta && res.escritas > 0) { S.memoPasiva = null; S.memoReceta = null }
    if (res.cortado_por === "persona") { if (res.variable === V_RECETA.abierta) S.ajenoReceta = mono(); else S.ajenoReporte = mono() }
  }

  // Un índice que quedó movido de antes (M4): con la planta quieta, se deja como estaba. AUNQUE LA LLAVE ESTÉ APAGADA
  // (M-2): restaurar deja la pantalla como la tenía la persona; el resto del reposo seguro vale igual (configuración
  // fresca, planta quieta, pantalla INICIO o cerrada). Devuelve true si sigue pendiente (no se mueve ningún otro índice).
  function indicePendiente() {
    var p = S.pendiente
    if (!p) return Promise.resolve(false)
    var deRecetas = p.variable === V_RECETA.abierta
    var llave = function () { return !!S.config }
    if (!llave() || Date.now() < S.pendienteNoAntes) return Promise.resolve(true)
    S.pendienteNoAntes = Date.now() + 60000
    limitador.nuevaPasada(3)
    return restaurarPendiente(depEscritura(deRecetas ? "recetas" : "reporte", llave, 3), p).then(function (res) {
      if (res.restaurado || res.cortado_por === "persona" || res.cortado_por === "original_desconocido") anotarPendiente(null)
      if (res.escritas > 0 || res.cortado_por === "persona" || res.cortado_por === "original_desconocido") despuesDeRecorrido(res, eventosDeRecorrido(res, false, true))
      return !!S.pendiente
    })
  }

  // ── Reportes de Indumix (solo con la llave lee_reportes) ──
  function pasadaDeReportes() {
    var cfg = S.config
    if (!cfg || !cfg.lee_reportes || S.diagnostico || limitador.bloqueado || S.frenoHasta > Date.now()) return Promise.resolve()
    if (!S.reportePendiente) {
      // Con la planta quieta, cada 10 min el lugar 1 (por si se escapó algo)
      if (S.memo && S.memo.quieto_ms >= 30000 && Date.now() - S.ultimoRepQuieto > 600000) { S.ultimoRepQuieto = Date.now(); S.reportePendiente = 1 }
      else return Promise.resolve()
    }
    if (Date.now() - S.ultimaPasada < 60000) return Promise.resolve() // como mucho una pasada por minuto
    var motivo = reposoSeguro(datosReposo("reporte", function () { return S.config && S.config.lee_reportes })) // lo mismo que antes de cada escritura
    if (motivo) return Promise.resolve()
    S.ultimaPasada = Date.now()
    var lugares = Math.max(1, Math.min(10, Number(S.reportePendiente) || 1))
    S.reportePendiente = 0
    limitador.nuevaPasada(11)
    var numeros = []
    for (var n = 1; n <= lugares; n++) numeros.push(n)
    return recorrerIndice(depEscritura("reporte", function () { return S.config && S.config.lee_reportes }, 3), {
      variable: NE_REPORTE, max: 10, numeros: numeros, vars: cfg.variables_reporte, nucleo: [V.contador, V.proceso, V.ciclo, V.pb_inicio, V.receta], maxMs: 60000,
      verificar: function () { return true },
      alLeer: function (lugar, crudo) {
        var nc = entero(crudo[PREFIJO_REPORTE + "NCarga"])
        if (!nc || !String(crudo[PREFIJO_REPORTE + "HoraFin"] || "").trim()) return
        var clave = nc + "|" + crudo[PREFIJO_REPORTE + "HoraIni"] + "|" + crudo[PREFIJO_REPORTE + "HoraFin"]
        if (S.reportesVistos.indexOf(clave) >= 0) return
        S.reportesVistos = S.reportesVistos.concat([clave]).slice(-30)
        var datos = {}
        for (var k in crudo) if (k !== NE_REPORTE && cfg.variables_reporte.indexOf(k) >= 0 && crudo[k] !== "") datos[k] = String(crudo[k]).slice(0, 80)
        datos[PREFIJO_REPORTE + "NCarga"] = String(nc)
        agregar({ id: nuevoId(rnd), clase: "reporte", tipo: "reporte", cuerpo: { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), leido_pc_at: new Date().toISOString(), crudo: datos, vivo: null, reloj_ref: null } })
      },
    }).then(function (res) {
      despuesDeRecorrido(res, eventosDeRecorrido(res, false))
      if (res.cortado_por) { S.reportePendiente = Math.max(1, lugares); S.ultimaPasada = Date.now() + 4 * 60000 } // se vuelve a probar en 5 min
    })
  }

  // ── Barrido de las 20 recetas (solo con la llave lee_recetas): a mano («Leer las 20 recetas ahora», vence a los
  // 10 min con un reintento) o cada `barrido_cada_min` si se configuró ──
  function barrido() {
    var cfg = S.config
    var ahora = Date.now()
    if (!cfg || !cfg.lee_recetas || limitador.bloqueado) { if (S.barridoPedido) { S.barridoPedido = null; S.esperandoRecetas = null } return Promise.resolve() }
    if (S.barridoPedido && !(ahora - S.barridoPedido.desde <= PEDIDO_VENCE_MS)) {
      S.barridoPedido = null
      S.resultadoBarrido = { at: ahora, texto: "el pedido venció" + (S.esperandoRecetas ? " (" + S.esperandoRecetas + ")" : "") + ": tocá de nuevo" }
      S.esperandoRecetas = null
    }
    var cada = Number(cfg.barrido_cada_min) || 0
    var auto = cada > 0 && (!S.ultimoBarrido || ahora - S.ultimoBarrido >= cada * 60000)
    if ((!S.barridoPedido && !auto) || ahora < S.barridoNoAntes) return Promise.resolve()
    var llave = function () { return S.config && S.config.lee_recetas }
    var motivo = reposoSeguro(datosReposo("recetas", llave))
    var aMano = false
    if (S.barridoPedido) {
      var d = pedidoBarrido(S.barridoPedido, ahora, motivo)
      S.barridoPedido = d.pedido
      if (d.correr) aMano = true
      else if (d.vencido) { S.resultadoBarrido = { at: ahora, texto: "no se pudo leer (" + (motivo || "más de 10 min") + "): tocá de nuevo" }; S.esperandoRecetas = null }
      else { S.esperandoRecetas = motivo; S.barridoNoAntes = ahora + 5 * 60000; return Promise.resolve() }
      if (!aMano && !auto) return Promise.resolve()
    }
    if (motivo) { S.esperandoRecetas = motivo; S.barridoNoAntes = ahora + 5 * 60000; return Promise.resolve() }
    S.esperandoRecetas = null
    limitador.nuevaPasada(26)
    return barrerRecetas(depEscritura("recetas", llave, 4), { a_mano: aMano }).then(function (b) {
      var res = b.res
      S.ultimoBarrido = Date.now()
      despuesDeRecorrido(res, b.eventos)
      if (b.recetas.length) agregar({ id: nuevoId(rnd), clase: "recetas", tipo: "recetas", cuerpo: { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), origen: "barrido", completo: b.completo, recetas: b.recetas } })
      S.resultadoBarrido = { at: Date.now(), texto: b.recetas.length + " leídas" + (res.cortado_por ? " (cortado: " + res.cortado_por + ")" : "") + (res.restaurado === false || res.verificado === false ? " · NO SE PUDO DEJAR COMO ESTABA" : "") }
      // Después de un corte se espera 30 min (6.2); un pedido a mano no se vuelve a pedir solo
      if (res.cortado_por && res.cortado_por !== "tope") S.barridoNoAntes = Date.now() + 30 * 60000
    })
  }

  // ── Metrónomo (D2): un Worker que solo manda "tic" (los temporizadores de una pestaña en segundo plano se frenan) ──
  // Late al ritmo rápido (intervalo_carga_ms, 1 s); el tic decide si toca leer. Se rehace solo si ese ritmo cambia.
  var worker = null, respaldo = null, metronomoMs = 0
  function arrancarMetronomo() {
    var ms = normalizarRitmo(S.config).intervalo_carga_ms
    if ((worker || respaldo) && ms === metronomoMs) return
    metronomoMs = ms
    if (worker) { try { worker.terminate() } catch (e) { /* nada */ } worker = null }
    if (respaldo) { clearInterval(respaldo); respaldo = null }
    try {
      var url = URL.createObjectURL(new Blob(["setInterval(function(){postMessage('tic')}," + ms + ")"], { type: "application/javascript" }))
      worker = new Worker(url)
      worker.onmessage = function () { tic() }
    } catch (e) {
      worker = null
      respaldo = setInterval(tic, ms) // respaldo: sin Worker, el temporizador de la página
    }
  }

  // ── Diagnóstico: solo lectura (una variable por pedido, por el turnero con la prioridad más baja) ──
  var diag = { lista: [], valores: {}, cambio: {}, grabando: 0, cambios: [], corriendo: false }
  function abrirDiagnostico() {
    if (S.diagnostico) { S.diagnostico = false; zonaDiag.style.display = "none"; return }
    S.diagnostico = true
    zonaDiag.style.display = ""
    while (zonaDiag.firstChild) zonaDiag.removeChild(zonaDiag.firstChild)
    var cfg = S.config || {}
    var lista = [].concat(cfg.variables_estado || [], cfg.extras || [], VARIABLES_RECETA, [NE_REPORTE], cfg.variables_reporte || [], cfg.candidatas || [])
    zonaDiag.appendChild(el("div", "font-weight:bold;margin-bottom:4px", "Diagnóstico (solo lee: una variable por pedido, cada 2 s)"))
    var ta = el("textarea", "width:100%;height:90px;font:11px monospace;box-sizing:border-box")
    ta.value = lista.filter(function (x, i) { return lista.indexOf(x) === i }).join("\n")
    zonaDiag.appendChild(ta)
    var tabla = el("div", "max-height:300px;overflow:auto;font:11px monospace;margin-top:6px")
    var aviso = el("div", "color:#334155;margin:4px 0")
    zonaDiag.appendChild(boton("Leer", function () { diag.lista = ta.value.split(/\s+/).filter(function (x) { return RE_VARIABLE.test(x) }).slice(0, 300); if (!diag.corriendo) cicloDiag(tabla) }))
    zonaDiag.appendChild(boton("Grabar 15 min", function () { diag.grabando = Date.now() + 15 * 60000; diag.cambios = []; aviso.textContent = "Grabando cambios hasta las " + hh(diag.grabando) }))
    zonaDiag.appendChild(boton("Enviar al sistema", function () {
      var filas = diag.lista.map(function (n) { return { n: n, v: String(diag.valores[n] == null ? "" : diag.valores[n]).slice(0, 200), cambio_hace_s: diag.cambio[n] ? Math.round((Date.now() - diag.cambio[n]) / 1000) : null } })
      alSistema("/api/carga/puente/diagnostico", "POST", { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), modo: diag.cambios.length ? "grabacion" : "lista", filas: filas, cambios: diag.cambios.slice(-3000), pedidas: [] })
        .then(function (r) { aviso.textContent = r.status === 200 ? "Enviado al sistema " + hh(Date.now()) : "No se pudo enviar: " + ((r.json && r.json.error) || r.status) })
    }))
    zonaDiag.appendChild(boton("Descubrir", function () { descubrir(aviso, ta) }))
    zonaDiag.appendChild(aviso)
    zonaDiag.appendChild(tabla)
  }
  function cicloDiag(tabla) {
    if (!S.diagnostico || !diag.lista.length) { diag.corriendo = false; return }
    diag.corriendo = true
    var t0 = Date.now()
    diag.lista.reduce(function (p, n) {
      return p.then(function () {
        return leerIndumix([n], 6).then(function (v) { return v[n] == null ? "" : v[n] }, function () { return "(error)" }).then(function (x) {
          if (diag.valores[n] !== undefined && diag.valores[n] !== x) {
            diag.cambio[n] = Date.now()
            if (diag.grabando > Date.now()) diag.cambios.push({ at_pc: new Date().toISOString(), n: n, v: String(x).slice(0, 200) })
          }
          diag.valores[n] = x
        })
      })
    }, Promise.resolve()).then(function () {
      while (tabla.firstChild) tabla.removeChild(tabla.firstChild)
      diag.lista.forEach(function (n) {
        var hace = diag.cambio[n] ? Math.round((Date.now() - diag.cambio[n]) / 1000) + " s" : "—"
        tabla.appendChild(el("div", "white-space:nowrap", n + " = " + String(diag.valores[n]) + "   (cambió hace " + hace + ")"))
      })
      return esperar(Math.max(0, 2000 - (Date.now() - t0)))
    }).then(function () { cicloDiag(tabla) })
  }

  // «Descubrir» (5.1.2): pide por GET los archivos de la pantalla de Indumix (mismo origen, nunca cgi-bin) y saca los
  // nombres de variables. Los que parecen de modo manual o de salidas van aparte. Lo manda al sistema.
  function descubrir(aviso, ta) {
    if (diag.descubriendo) return
    diag.descubriendo = true
    var porVer = ["/"], vistos = {}, archivos = [], validas = {}, otras = {}, manuales = {}
    try { var op = MODO === "pestana" ? w : w.opener; if (op && !op.closed && op.location && op.location.pathname) porVer.push(op.location.pathname) } catch (e) { /* nada */ }
    var uno = function () {
      porVer = porVer.map(function (u) { return urlDescubrible(u, ORIGEN) }).filter(function (u) { return u && !vistos[u] })
      if (!porVer.length || archivos.length >= 40) return Promise.resolve()
      var u = porVer.shift()
      vistos[u] = 1
      aviso.textContent = "Descubriendo… " + u
      return turnero.pedir(6, "desc|" + u, 1, function () {
        return conTiempo(function (signal) {
          return fetch(ORIGEN + u, { method: "GET", cache: "no-store", credentials: "same-origin", signal: signal }).then(function (r) { return r.ok ? r.text() : "" })
        })
      }).then(function (txt) {
        archivos.push(u)
        var x = extraerNombres(String(txt).slice(0, 2000000))
        x.validas.forEach(function (n) { validas[n] = 1 })
        x.otras.forEach(function (n) { otras[n] = 1 })
        x.manuales.forEach(function (n) { manuales[n] = 1 })
        x.archivos.forEach(function (a) { var b = a.charAt(0) === "/" || /^[a-z]+:/i.test(a) ? a : u.replace(/[^\/]*$/, "") + a; porVer.push(b) })
      }, function () { /* archivo que no se pudo leer */ }).then(uno)
    }
    uno().then(function () {
      var lv = Object.keys(validas), lo = Object.keys(otras), lm = Object.keys(manuales)
      ta.value = lv.concat(lo.length ? ["", "# Otros prefijos (no se pueden leer así):"].concat(lo) : []).join("\n")
      aviso.textContent = "Descubiertas " + lv.length + " variables en " + archivos.length + " archivos (" + lm.length + " parecen de manual). Enviando…"
      return alSistema("/api/carga/puente/diagnostico", "POST", {
        v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), modo: "descubrir", filas: [], cambios: [], pedidas: lv.slice(0, 500),
        otras: lo.filter(function (n) { return /^[A-Za-z_@][A-Za-z0-9_.\[\]]{1,80}$/.test(n) }).slice(0, 300), archivos: archivos.slice(0, 100),
        manuales: lm.filter(function (n) { return /^[A-Za-z_@][A-Za-z0-9_.\[\]]{1,80}$/.test(n) }).slice(0, 300), nota: "Descubrir: " + archivos.length + " archivos",
      }).then(function (r) { aviso.textContent = r.status === 200 ? "Descubrir: enviado al sistema " + hh(Date.now()) : "Descubrir: no se pudo enviar (" + ((r.json && r.json.error) || r.status) + ")" })
    }).then(function () { diag.descubriendo = false }, function () { diag.descubriendo = false })
  }

  // ── «Puente · escuchar» (7.4.3): en la pestaña de Indumix, 2 minutos, sin cambiar nada ──
  function escuchar() {
    if (w.__puenteEscuchando) return
    w.__puenteEscuchando = true
    var codigo = null
    try { codigo = w.localStorage.getItem(CLAVE_CODIGO) } catch (e) { /* nada */ }
    var pedidas = {}, urls = {}
    var anotar = function (url, cuerpo) {
      try {
        var u = String(url || "")
        if (u.indexOf("cgi-bin") >= 0) urls[u.split("?")[0].replace(/^.*\/cgi-bin\//, "cgi-bin/") + (u.indexOf("?") >= 0 ? "?" + u.split("?")[1].slice(0, 60) : "")] = 1
        var re = /<n>([\s\S]*?)<\/n>/g, m
        while (cuerpo && typeof cuerpo === "string" && (m = re.exec(cuerpo))) pedidas[decodificar(m[1]).trim()] = 1
      } catch (e) { /* nada */ }
    }
    var XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send, FO = w.fetch
    XMLHttpRequest.prototype.open = function (m, u) { this.__url = u; return XO.apply(this, arguments) }
    XMLHttpRequest.prototype.send = function (b) { anotar(this.__url, b); return XS.apply(this, arguments) }
    w.fetch = function (u, o) { anotar(typeof u === "string" ? u : u && u.url, o && o.body); return FO.apply(this, arguments) }
    var caja = document.createElement("div")
    caja.setAttribute("style", "position:fixed;left:10px;bottom:10px;z-index:2147483647;background:#fef3c7;border:1px solid #b45309;border-radius:6px;padding:6px 8px;font:12px Arial,sans-serif;color:#451a03")
    caja.textContent = "Puente · escuchando lo que pide Indumix (2 min, no cambia nada)…"
    document.body.appendChild(caja)
    setTimeout(function () {
      XMLHttpRequest.prototype.open = XO
      XMLHttpRequest.prototype.send = XS
      w.fetch = FO
      w.__puenteEscuchando = false
      var lista = Object.keys(pedidas)
      var validas = lista.filter(function (x) { return RE_VARIABLE.test(x) })
      var otras = lista.filter(function (x) { return !RE_VARIABLE.test(x) })
      var nota = ("Pedidos: " + Object.keys(urls).join(" · ") + (otras.length ? " | Otras variables: " + otras.join(", ") : "")).slice(0, 500)
      caja.textContent = "Puente · escuché " + lista.length + " variables. Enviando…"
      if (!codigo) { caja.textContent = "Puente · escuché " + lista.length + " variables, pero falta el código del puesto (abrí el puente primero)."; return }
      FO.call(w, BASE + "/api/carga/puente/diagnostico", {
        method: "POST", headers: { Authorization: "Bearer " + codigo, "Content-Type": "application/json" }, credentials: "omit", mode: "cors",
        body: JSON.stringify({ v: 1, instancia: nuevoId(function (b) { return w.crypto.getRandomValues(b) }).slice(0, 16), pc_at: new Date().toISOString(), modo: "escuchar", filas: [], cambios: [], pedidas: validas.slice(0, 500), nota: nota }),
      }).then(function (r) { caja.textContent = r.ok ? "Puente · enviado al sistema (" + validas.length + " variables)." : "Puente · no se pudo enviar (" + r.status + ")." }, function () { caja.textContent = "Puente · no se pudo enviar (sin internet)." })
      setTimeout(function () { if (caja.parentNode) caja.parentNode.removeChild(caja) }, 20000)
    }, 120000)
  }

  // ── Arranque: un solo puente por PC (BroadcastChannel) ──
  var canal = null
  try { canal = new BroadcastChannel("puente-rebucret") } catch (e) { canal = null }
  function arrancar() {
    pintar()
    pedirCodigo(false)
    agregar({ id: nuevoId(rnd), clase: "evento", tipo: "puente_arranco", cuerpo: { tipo: "puente_arranco", at_pc: new Date().toISOString(), contador: null, fin_estimado: false, datos: { modo: MODO, version: VERSION } } })
    void bajarConfig().then(function () { if (!worker && !respaldo) arrancarMetronomo() })
    w.addEventListener("online", function () { S.esperaHasta = 0; S.backoff = 0 })
    setInterval(pintar, 1000)
  }
  if (canal) {
    var respondio = false
    canal.onmessage = function (m) {
      if (m.data === "hola" && !S.otro) canal.postMessage("aca")
      else if (m.data === "aca") respondio = true
    }
    canal.postMessage("hola")
    setTimeout(function () {
      if (respondio) { S.otro = true; w.__puenteRebucret = false; pintar(); return }
      arrancar()
    }, 400)
  } else arrancar()
})(typeof globalThis !== "undefined" ? globalThis : this)
