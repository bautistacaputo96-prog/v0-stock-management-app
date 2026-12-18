/*
 * Puente Rebucret · lectura de Indumix (etapa A · SOLO LECTURA).
 * Spec: docs/specs/2026-12-17-puente-lectura-pestana.md
 *
 * Corre en una pestaña propia con el origen de Indumix (http://192.168.0.10), arrancado con el marcador «Puente
 * Rebucret» que se copia desde /carga › Recetas de la planta › Puente de la planta (fija este archivo con su huella).
 * Lee Indumix cada pocos segundos y sube al sistema el estado en vivo y las cargas que ve (por el contador).
 * Desde la versión 2 también MIRA el editor de la pantalla RECETAS de Indumix (Receta.neReceta y Receta.Receta_Editar.*,
 * solo leyendo) y avisa al sistema cuando alguien cambia una receta (evento `receta_editada`).
 * Desde la versión 3 el ritmo es adaptativo: mientras la planta carga lee y manda cada 1 s (`intervalo_carga_ms`); en
 * reposo lee cada 3 s (`intervalo_ms`) y manda solo si algo cambió, si hay eventos o como latido cada 60 s.
 *
 * Reglas (no se cambian sin una spec nueva):
 * - NO maneja la planta: no arranca, no para, no suspende, no agrega agua, no cambia la selección ni las recetas.
 *   Las recetas solo se miran: el puente NUNCA escribe Receta.neReceta, Receta.beReceta ni Receta.Receta_Editar.*.
 * - La única escritura posible en Indumix es `Receta.neReporte` (1 a 10) para leer los reportes, y solo con la llave
 *   `lee_reportes` prendida en el sistema (apagada hasta confirmarlo en la planta y con el OK de Egacom). Siempre vuelve
 *   a dejar el valor que tenía.
 * - Sin dependencias, JS plano, todo texto con textContent.
 *
 * Sin `window` (pruebas con `vm`), solo define las funciones puras en `PuenteRebucret` y no corre nada.
 */
;(function (raiz) {
  "use strict"

  var VERSION = 3
  var ORIGENES = ["http://192.168.0.10"]
  var CLAVE_CODIGO = "rebucret_puente_codigo"
  var CLAVE_COLA = "rebucret_puente_cola"
  var CLAVE_RECHAZADOS = "rebucret_puente_rechazados"
  var CLAVE_MEMO = "rebucret_puente_memo"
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
   * LA ÚNICA escritura en Indumix (D6): `Receta.neReporte = n`, con n entero de 1 a 10. Cualquier otra cosa tira
   * error ANTES de armar la dirección. `pedir` es fetch (se cambia en las pruebas).
   */
  function escribirNeReporte(n, pedir, origen) {
    if (typeof n !== "number" || !isFinite(n) || Math.floor(n) !== n || n < 1 || n > 10) throw new Error("neReporte fuera de rango (1 a 10)")
    var url = (origen || "") + "/cgi-bin/writeVal.exe?" + NE_REPORTE + "+" + String(n)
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

    // Cambios que solo se anotan para aprender
    if (previos) {
      if (previos[V.proceso] !== undefined && v[V.proceso] !== undefined && previos[V.proceso] !== v[V.proceso]) ev.push({ tipo: "proceso", contador: null, at: ahora, datos: { de: String(previos[V.proceso]).slice(0, 80), a: String(v[V.proceso]).slice(0, 80) } })
      if (previos[V.pb_inicio] !== undefined && v[V.pb_inicio] !== undefined && previos[V.pb_inicio] !== v[V.pb_inicio]) ev.push({ tipo: "pb_inicio", contador: null, at: ahora, datos: { de: String(previos[V.pb_inicio]).slice(0, 80), a: String(v[V.pb_inicio]).slice(0, 80) } })
      if (previos[V.pb_parada] !== undefined && v[V.pb_parada] !== undefined && previos[V.pb_parada] !== v[V.pb_parada]) ev.push({ tipo: "pb_parada", contador: null, at: ahora, datos: { de: String(previos[V.pb_parada]).slice(0, 80), a: String(v[V.pb_parada]).slice(0, 80) } })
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

  var DESCARTABLES = ["proceso", "pb_inicio", "pb_parada", "puente_arranco", "contador_salto", "suspendida", "reanudada"]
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

  var api = {
    VERSION: VERSION, V: V, armarPedido: armarPedido, parsearRespuesta: parsearRespuesta, escaparXml: escaparXml, decodificar: decodificar,
    escribirNeReporte: escribirNeReporte, detectar: detectar, memoVacio: memoVacio, textoPlanta: textoPlanta, numero: numero, encolar: encolar,
    decidir: decidir, nuevoId: nuevoId, detectarReceta: detectarReceta, memoRecetaVacio: memoRecetaVacio, VARIABLES_RECETA: VARIABLES_RECETA,
    CAMPOS_RECETA: CAMPOS_RECETA, QUIETO_RECETA_MS: QUIETO_RECETA_MS, LATIDO_MS: LATIDO_MS, normalizarRitmo: normalizarRitmo,
    intervaloLectura: intervaloLectura, tocaLeer: tocaLeer, debeEnviar: debeEnviar,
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
  var INSTANCIA = nuevoId(rnd).slice(0, 16)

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
  var zonaCodigo = el("div", "margin:8px 0")
  var zonaDiag = el("div", "display:none;margin-top:10px;border-top:1px solid #e2e8f0;padding-top:8px")
  var pie = el("div", "color:#64748b;font-size:11px;margin-top:10px", "Solo lectura: este puente no maneja la planta. No cierres esta pestaña. El camión se elige en el sistema (Carga). Versión " + VERSION + ".")
  var botones = el("div", "margin-top:6px")
  function boton(texto, fn) { var b = el("button", "margin:2px 6px 2px 0;padding:4px 8px;border:1px solid #94a3b8;border-radius:5px;background:#fff;cursor:pointer;font-size:12px", texto); b.addEventListener("click", fn); return b }
  var bDiag = boton("Diagnóstico", function () { abrirDiagnostico() })
  var bCodigo = boton("Cambiar código", function () { pedirCodigo(true) })
  botones.appendChild(bDiag)
  botones.appendChild(bCodigo)
  var cuerpoCaja = el("div")
  ;[hTitulo, renglon, segundo, zonaCodigo, zonaDiag, botones, pie].forEach(function (x) { cuerpoCaja.appendChild(x) })
  if (MODO === "pestana") {
    var bMin = boton("—", function () { var oculto = cuerpoCaja.style.display === "none"; cuerpoCaja.style.display = oculto ? "" : "none"; bMin.textContent = oculto ? "—" : "Puente" })
    bMin.setAttribute("style", bMin.getAttribute("style") + ";float:right")
    contenedor.appendChild(bMin)
  }
  contenedor.appendChild(cuerpoCaja)

  var COLORES = { verde: "background:#dcfce7;color:#14532d", ambar: "background:#fef3c7;color:#78350f", rojo: "background:#fee2e2;color:#7f1d1d", gris: "background:#e2e8f0;color:#334155" }
  var hh = function (t) { var d = new Date(t); var p = function (n) { return (n < 10 ? "0" : "") + n }; return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()) }
  var hm = function (t) { return hh(t).slice(0, 5) }

  // ── Estado del puente ──
  var S = {
    codigo: ls.leer(CLAVE_CODIGO), config: null, memo: null, frenado: null, pausado: false, otro: false,
    ultimoEnvio: null, ultimoEnvioOk: null, sinInternetDesde: null, esperaHasta: 0, backoff: 0, indumixOk: null, indumixDesde: null, indumixError: null,
    enviado: null, ultimoEnvioMs: 0, ocupado: false, diagnostico: false, ultimaPasada: 0, reportesVistos: [], reportePendiente: false, ultimoRepQuieto: 0,
    descartados: 0, memoReceta: null, ultimaLectura: 0, ultimaReceta: 0,
  }
  try { var mm = JSON.parse(ls.leer(CLAVE_MEMO) || "null"); if (mm && mm.contador != null && Date.now() - mm.at < 7 * 86400000) S.memo = { contador: mm.contador, abierta: null, previos: null, ultima_buena: null, ultima_mala: null, quieto_ms: 0, estado: "desconocido" } } catch (e) { /* nada */ }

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

  function pintar() {
    var n = cola().length
    var t, c
    if (S.otro) { t = "Ya hay otro puente abierto en esta PC: cerrá esta pestaña"; c = "rojo"; document.title = "✕ Puente: ya hay otro abierto" }
    else if (!S.codigo) { t = "Falta el código del puesto: pegalo abajo (te lo da Bautista)"; c = "rojo"; document.title = "✕ Puente: falta el código" }
    else if (S.frenado) { t = "El sistema rechazó el código del puesto: pedile uno nuevo a Bautista"; c = "rojo"; document.title = "✕ Puente: código rechazado" }
    else if (S.pausado) { t = "El puesto está apagado en el sistema: no se envía nada"; c = "gris"; document.title = "■ Puente: puesto apagado" }
    else if (S.indumixOk === false) { t = "Indumix no responde desde " + hh(S.indumixDesde) + " (red local)"; c = "rojo"; document.title = "✕ Puente: Indumix no responde" }
    else if (S.sinInternetDesde) { t = "Sin internet · se guarda en esta PC · " + n + " por subir" + (S.ultimoEnvioOk ? " · último envío " + hh(S.ultimoEnvioOk) : ""); c = "ambar"; document.title = "▲ Puente sin internet (" + n + ")" }
    else if (S.ultimoEnvioOk) { t = "Conectado al sistema · último envío " + hh(S.ultimoEnvioOk) + (n ? " · " + n + " por subir" : ""); c = "verde"; document.title = "● Puente OK " + hm(S.ultimoEnvioOk) }
    else { t = "Arrancando…"; c = "gris"; document.title = "Puente Rebucret" }
    renglon.textContent = t
    renglon.setAttribute("style", renglon.getAttribute("style").replace(/background:[^;]*;color:[^;]*/, "") + ";" + COLORES[c])
    var m = S.memo
    if (!m || m.contador == null) segundo.textContent = "Indumix: leyendo…"
    else if (m.abierta) segundo.textContent = "Indumix: Cargando N° " + m.abierta.contador + (m.previos ? " · ciclo " + (m.previos[V.ciclo] || "?") + "/" + (m.previos[V.ciclos] || "?") : "") + (m.abierta.camion ? " · " + m.abierta.camion : "") + (m.abierta.observacion ? " · " + m.abierta.observacion : "")
    else segundo.textContent = "Indumix: Libre · contador " + m.contador
    if (S.memoReceta && S.memoReceta.n != null) segundo.textContent += " · editor de recetas: N° " + S.memoReceta.n
    if (S.descartados) segundo.textContent += " · " + S.descartados + " avisos viejos descartados (cola llena)"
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
    return alSistema("/api/carga/puente/config", "GET", null).then(function (r) {
      if (r.status === 200 && r.json && Array.isArray(r.json.variables_estado)) {
        var j = r.json
        j.variables_estado = j.variables_estado.filter(function (x) { return RE_VARIABLE.test(x) })
        j.variables_reporte = (j.variables_reporte || []).filter(function (x) { return RE_VARIABLE.test(x) })
        var ritmo = normalizarRitmo(j)
        j.intervalo_ms = ritmo.intervalo_ms
        j.intervalo_carga_ms = ritmo.intervalo_carga_ms
        var cambioIntervalo = !S.config || S.config.intervalo_carga_ms !== j.intervalo_carga_ms
        S.config = j
        S.frenado = null
        S.pausado = false
        S.sinInternetDesde = null
        if (cambioIntervalo) arrancarMetronomo()
        if (j.lee_reportes && !S.ultimaPasada) S.reportePendiente = 10 // al arrancar: los 10 (puesta al día)
      } else tratarCorte(r.status, r.retry)
      pintar()
    })
  }

  // ── Leer Indumix (mismo origen) ──
  function leerIndumix(nombres) {
    var lotes = []
    for (var i = 0; i < nombres.length; i += 40) lotes.push(nombres.slice(i, i + 40))
    var out = {}
    return lotes.reduce(function (p, lote) {
      return p.then(function () {
        var ctl = typeof AbortController !== "undefined" ? new AbortController() : null
        var t = setTimeout(function () { if (ctl) ctl.abort() }, 2500)
        return fetch(ORIGEN + "/cgi-bin/ILRReadValues.exe", { method: "POST", body: armarPedido(lote), cache: "no-store", credentials: "same-origin", signal: ctl ? ctl.signal : undefined })
          .then(function (r) { if (!r.ok) throw new Error("Indumix respondió " + r.status); return r.text() })
          .then(function (txt) { var v = parsearRespuesta(txt); for (var k in v) out[k] = v[k] })
          .then(function () { clearTimeout(t) }, function (e) { clearTimeout(t); throw e })
      })
    }, Promise.resolve()).then(function () { return out })
  }

  // ── Un tic del metrónomo ──
  // El Worker late al ritmo rápido (1 s). Cargando se lee en cada tic; en reposo, cada 3 s (se saltean tics). Nunca dos
  // lecturas superpuestas: si la anterior (lectura + envío) sigue en curso, el tic se saltea.
  function tic() {
    // Con el código rechazado igual se vuelve a probar cada ~5 min (un rechazo pudo ser un problema pasajero del sistema)
    if (S.frenado && !S.ocupado && S.codigo && Date.now() >= (S.reintentoFrenado || 0)) { S.reintentoFrenado = Date.now() + 5 * 60000; void bajarConfig(true) }
    if (S.ocupado || S.otro || !S.codigo || S.frenado) return
    var ahora = Date.now()
    var ritmo = normalizarRitmo(S.config)
    if (!tocaLeer(ahora, S.ultimaLectura, intervaloLectura(S.memo && S.memo.estado, ritmo), ritmo.intervalo_carga_ms)) return
    S.ultimaLectura = ahora
    if (!S.config) { if (ahora >= S.esperaHasta) void bajarConfig(); return }
    S.ocupado = true
    leerIndumix(S.config.variables_estado).then(function (v) { return { ok: true, valores: v } }, function (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 200) } })
      .then(function (lectura) {
        if (lectura.ok) { S.indumixOk = true; S.indumixDesde = null; S.indumixError = null }
        else { if (S.indumixOk !== false) S.indumixDesde = ahora; S.indumixOk = false; S.indumixError = lectura.error }
        var r = detectar(S.memo, lectura, ahora, { sube_al: S.config.contador_sube_al, var_tiempo: S.config.variable_tiempo_carga })
        S.memo = r.memo
        if (S.memo.contador != null) ls.guardar(CLAVE_MEMO, JSON.stringify({ contador: S.memo.contador, at: ahora }))
        r.eventos.forEach(function (e) {
          agregar({ id: nuevoId(rnd), clase: "evento", tipo: e.tipo, cuerpo: { tipo: e.tipo, at_pc: e.at != null ? new Date(e.at).toISOString() : null, contador: e.contador, fin_estimado: !!e.fin_estimado, datos: e.datos || {} } })
          if (e.tipo === "fin_sospechado" || e.tipo === "carga_terminada" || e.tipo === "carga_nueva" || e.tipo === "visto_tarde") S.reportePendiente = Math.max(Number(S.reportePendiente) || 0, 3)
        })
        // El editor de recetas se sigue mirando al ritmo de reposo (3 s) aunque la planta cargue: no suma pedidos a Indumix
        var recetas = lectura.ok && tocaLeer(ahora, S.ultimaReceta, ritmo.intervalo_ms, ritmo.intervalo_carga_ms)
        if (recetas) S.ultimaReceta = ahora
        return (recetas ? mirarRecetas(ahora) : Promise.resolve()).then(function () { return enviarEstado(lectura, ahora) })
      })
      .then(function () { return subirReporte() })
      .then(function () { return pasadaDeReportes() })
      .catch(function () { /* se reintenta en el próximo tic */ })
      .then(function () { S.ocupado = false; pintar() })
  }

  // Segunda lectura del tic, aparte de la del estado (si falla, el estado no se entera): el editor de recetas. SOLO LEE.
  function mirarRecetas(ahora) {
    return leerIndumix(VARIABLES_RECETA).then(function (v) { return { ok: true, valores: v } }, function () { return { ok: false } })
      .then(function (l) {
        var r = detectarReceta(S.memoReceta, l, ahora)
        S.memoReceta = r.memo
        r.eventos.forEach(function (e) {
          agregar({ id: nuevoId(rnd), clase: "evento", tipo: e.tipo, cuerpo: { tipo: e.tipo, at_pc: new Date(e.at).toISOString(), contador: null, fin_estimado: false, datos: e.datos } })
        })
      })
  }

  function enviarEstado(lectura, ahora) {
    if (S.pausado && Date.now() < S.esperaHasta) return Promise.resolve()
    if (Date.now() < S.esperaHasta) return Promise.resolve()
    var c = cola()
    // Hasta 10 eventos y ~5 KB por envío (el sistema acepta 8 KB en total; una receta editada pesa más que un aviso)
    var evs = [], bytes = 0
    c.filter(function (x) { return x.clase === "evento" }).some(function (x) {
      var t = JSON.stringify(x.cuerpo).length
      if (evs.length >= 10 || (evs.length && bytes + t > 5000)) return true
      evs.push(x)
      bytes += t
      return false
    })
    var valores = lectura.ok ? lectura.valores : {}
    var resumen = JSON.stringify(valores) + "|" + lectura.ok + "|" + (S.memo && S.memo.estado)
    var cargando = !!(S.memo && S.memo.estado === "cargando")
    if (!debeEnviar({ eventos: evs.length, cargando: cargando, ahora: ahora, ultimoEnvioMs: S.ultimoEnvioMs, resumen: resumen, enviado: S.enviado })) return Promise.resolve()
    var cuerpo = {
      v: 1, version: VERSION, instancia: INSTANCIA, pc_at: new Date().toISOString(), indumix_ok: !!lectura.ok,
      indumix_error: lectura.ok ? null : lectura.error || null, valores: valores, actividad: S.memo ? S.memo.estado : "desconocido",
      carga_abierta: S.memo && S.memo.abierta ? S.memo.abierta.contador : null, por_subir: c.length,
      eventos: evs.map(function (x) { var o = x.cuerpo; return { id: x.id, tipo: o.tipo, at_pc: o.at_pc, contador: o.contador, fin_estimado: o.fin_estimado, datos: o.datos } }),
      config_v: S.config.config_v || null,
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
        var res = (r.json && r.json.eventos) || {}
        var fuera = {}, rech = []
        evs.forEach(function (x) { if (res[x.id] === "ok" || res[x.id] === "duplicado") fuera[x.id] = 1; else if (res[x.id] === "rechazado") { fuera[x.id] = 1; rech.push(x) } })
        if (rech.length) apartar(rech, 200, "rechazado")
        guardarCola(cola().filter(function (x) { return !fuera[x.id] }))
        if (r.json && r.json.config_cambio) void bajarConfig()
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

  // ── Reportes de Indumix (solo con la llave lee_reportes) · 6.1 y 8.3 ──
  var espera = function (ms) { return new Promise(function (ok) { setTimeout(ok, ms) }) }
  function pasadaDeReportes() {
    var cfg = S.config
    if (!cfg || !cfg.lee_reportes || S.diagnostico || !S.reportePendiente) {
      // Con la planta quieta, cada 10 min el lugar 1 (por si se escapó algo)
      if (cfg && cfg.lee_reportes && !S.diagnostico && S.memo && S.memo.quieto_ms >= 30000 && Date.now() - S.ultimoRepQuieto > 600000) { S.ultimoRepQuieto = Date.now(); S.reportePendiente = 1 }
      else return Promise.resolve()
    }
    if (!S.memo || S.memo.quieto_ms < 30000) return Promise.resolve() // solo con la planta quieta ≥ 30 s
    if (Date.now() - S.ultimaPasada < 60000) return Promise.resolve() // como mucho una pasada por minuto
    S.ultimaPasada = Date.now()
    var lugares = Math.max(1, Math.min(10, Number(S.reportePendiente) || 1))
    S.reportePendiente = 0
    var escrituras = 0
    var original = null
    var vars = [NE_REPORTE].concat(cfg.variables_reporte)
    // Tope de 11 escrituras por pasada CONTANDO la que restaura: los lugares usan como mucho 10 y la última es la restauración
    var pedir = function (url, op) { if (escrituras >= 10) throw new Error("tope de escrituras"); escrituras++; return fetch(url, op) }
    var pedirRestaurar = function (url, op) { if (escrituras >= 11) throw new Error("tope de escrituras"); escrituras++; return fetch(url, op) }
    var leerLugar = function (n, intento) {
      return Promise.resolve(escribirNeReporte(n, pedir, ORIGEN)).then(function () { return espera(700) })
        .then(function () { return leerIndumix(vars) }).then(function (a) { return leerIndumix(vars).then(function (b) { return [a, b] }) })
        .then(function (ab) {
          var a = ab[0], b = ab[1]
          if (entero(a[NE_REPORTE]) !== n || JSON.stringify(a) !== JSON.stringify(b)) {
            if (intento < 2) return leerLugar(n, intento + 1)
            throw new Error("REPORTE en uso")
          }
          return a
        })
    }
    return leerIndumix([NE_REPORTE]).then(function (v) {
      original = entero(v[NE_REPORTE])
      // Si no se sabe qué lugar tenía (no es un entero de 1 a 10), no se escribe NADA: no se podría dejar como estaba
      if (original == null || original < 1 || original > 10) throw new Error("neReporte original desconocido")
      var n = 1
      var seguir = function () {
        if (n > lugares) return Promise.resolve()
        var lugar = n++
        return leerLugar(lugar, 0).then(function (crudo) {
          var nc = entero(crudo[PREFIJO_REPORTE + "NCarga"])
          if (!nc || !String(crudo[PREFIJO_REPORTE + "HoraFin"] || "").trim()) return seguir()
          var clave = nc + "|" + crudo[PREFIJO_REPORTE + "HoraIni"] + "|" + crudo[PREFIJO_REPORTE + "HoraFin"]
          if (S.reportesVistos.indexOf(clave) < 0) {
            S.reportesVistos = S.reportesVistos.concat([clave]).slice(-30)
            var datos = {}
            for (var k in crudo) if (k !== NE_REPORTE && crudo[k] !== "") datos[k] = String(crudo[k]).slice(0, 80)
            datos[PREFIJO_REPORTE + "NCarga"] = String(nc)
            agregar({ id: nuevoId(rnd), clase: "reporte", tipo: "reporte", cuerpo: { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), leido_pc_at: new Date().toISOString(), crudo: datos, vivo: null, reloj_ref: null } })
          }
          return seguir()
        })
      }
      return seguir()
    }).catch(function () {
      S.reportePendiente = Math.max(1, lugares)
      S.ultimaPasada = Date.now() + 4 * 60000 // alguien está usando REPORTE: se vuelve a probar en 5 min
    }).then(function () {
      // Siempre se vuelve a dejar el valor que tenía
      if (original != null && original >= 1 && original <= 10 && escrituras > 0) return Promise.resolve().then(function () { return escribirNeReporte(original, pedirRestaurar, ORIGEN) }).catch(function () { /* nada */ })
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

  // ── Diagnóstico (7.4): solo lectura ──
  var diag = { lista: [], valores: {}, cambio: {}, grabando: 0, cambios: [], corriendo: false }
  function abrirDiagnostico() {
    if (S.diagnostico) { S.diagnostico = false; zonaDiag.style.display = "none"; return }
    S.diagnostico = true
    zonaDiag.style.display = ""
    while (zonaDiag.firstChild) zonaDiag.removeChild(zonaDiag.firstChild)
    var cfg = S.config || {}
    var lista = [].concat(cfg.variables_estado || [], VARIABLES_RECETA, [NE_REPORTE], cfg.variables_reporte || [], cfg.candidatas || [])
    zonaDiag.appendChild(el("div", "font-weight:bold;margin-bottom:4px", "Diagnóstico (solo lee: una variable por pedido, cada 2 s)"))
    var ta = el("textarea", "width:100%;height:90px;font:11px monospace;box-sizing:border-box")
    ta.value = lista.join("\n")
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
    zonaDiag.appendChild(aviso)
    zonaDiag.appendChild(tabla)
  }
  function cicloDiag(tabla) {
    if (!S.diagnostico || !diag.lista.length) { diag.corriendo = false; return }
    diag.corriendo = true
    var t0 = Date.now()
    diag.lista.reduce(function (p, n) {
      return p.then(function () {
        return leerIndumix([n]).then(function (v) { return v[n] == null ? "" : v[n] }, function () { return "(error)" }).then(function (x) {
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
      setTimeout(function () { cicloDiag(tabla) }, Math.max(0, 2000 - (Date.now() - t0)))
    })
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
