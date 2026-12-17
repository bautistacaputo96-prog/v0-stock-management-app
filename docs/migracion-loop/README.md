# Migración de Rebucret hacia un sistema tipo Loop

Documento maestro del proyecto (lo mantiene el "arquitecto"). Fecha de inicio: 29/09/2026.
Estado: **propuesta, pendiente de aprobación de Bautista**. Nada de esto está programado todavía.

Material de base (en esta carpeta):
- [`informe-loop.md`](informe-loop.md): relevamiento completo de Loop 4 Readymix (22 módulos, modelo de datos, KPIs, fuentes). Capturas en [`capturas-loop/`](capturas-loop/).
- [`inventario-rebucret.md`](inventario-rebucret.md): inventario funcional y técnico de nuestro sistema al 29/09/2026 (módulos, base de datos, bugs, riesgos, huecos frente a Loop).

---

## 1. Objetivo

Que la operación diaria de Rebucret funcione como Loop: **pedido → programación que genera los viajes → despacho de cada viaje a un camión con chofer → seguimiento con tiempos reales → cierre del día**, con indicadores de ciclo, puntualidad y uso de la flota. Sin perder lo que ya funciona bien (stock de materias primas, calidad, mantenimiento, remito).

Escala real para dimensionar: 2 plantas, 5 mixers (compartidos), ~11 despachos por día (~2.000 m³/mes), 7 usuarios. Loop está pensado para flotas de 20 a 100 camiones: copiamos su **forma de organizar el día**, no todo su catálogo.

## 2. Principios (no negociables)

1. **Sin "sistema 2.0" paralelo.** Cada fase transforma una sección existente sobre el mismo sistema y la misma base. Si una pantalla nueva reemplaza a otra, conviven como máximo unas semanas y la vieja se retira.
2. **Producción nunca se corta.** El plantista tiene que poder despachar todos los días, durante toda la migración.
3. **Cada fase se ve antes de programarla** (maqueta o captura) y se aprueba antes de subir.
4. **Datos viejos intactos.** Los 1.317 despachos, 585 probetas y 7.000 movimientos de stock siguen apuntando a `dispatches.id`. Nada se borra; se agregan tablas y columnas.
5. **Lógica de negocio en un solo lugar** (funciones de base o rutas de servidor), no repetida en cada pantalla.

## 3. Cómo se trabaja: arquitecto, obrero y revisor

| Rol | Quién | Qué hace | Entrega |
|---|---|---|---|
| **Arquitecto** | Esta conversación (o una sesión "Arquitecto Loop") | Mantiene este documento, escribe la especificación de cada fase (`fase-N.md`) con pantallas, datos, reglas y criterios de aceptación. Decide el orden. | `fase-N.md` aprobado por Bautista |
| **Obrero** | Una conversación nueva por fase (o por parte de una fase) | Programa **solo** lo que dice `fase-N.md`, en una rama propia, lo prueba local (Rebucret en el puerto 3010) y muestra capturas. | Rama con la fase funcionando + notas |
| **Revisor** | Un agente nuevo (o `/code-review`) | Compara el cambio contra `fase-N.md`: que cumpla los criterios, que no rompa despacho/stock/calidad, que no haya datos a medias. | Lista de problemas o visto bueno |
| **Dueño** | Bautista | Aprueba la especificación, prueba la fase y da el OK para subir. | "Dale" |

Mensaje para abrir una sesión obrero:
> Trabajás en el repo `~/Documents/v0-stock-management-app` (Rebucret). Leé `docs/migracion-loop/README.md` y `docs/migracion-loop/fase-N.md` y programá exactamente esa fase. No toques nada fuera de su alcance. Probala local, mostrame capturas y no subas a main sin mi OK.

Reglas para el obrero: rama `loop/fase-N-...`; migraciones SQL versionadas en `supabase/migrations/` (fecha + nombre); cada fase deja anotado en su `fase-N.md` qué se hizo y qué quedó pendiente; commits con el mail `bautistacaputo96@gmail.com` (Vercel Hobby); deploy = merge a `main`.

## 4. Modelo de datos objetivo (resumen)

Se agrega, no se reemplaza:

| Entidad | Tabla | Qué es | Estado |
|---|---|---|---|
| Pedido / programación | `scheduled_dispatches` (existe) | El pedido del cliente para un día: obra, fórmula, m³ totales, llegada a obra, bomba/directo. Se suman: finalidad (losa, columna…), espaciado entre camiones, bomba asignada, confirmado (quién/cuándo), suspendido con motivo. | Ampliar |
| **Viaje (ticket)** | `viajes` (nueva) | Un camión de un pedido: n/N, m³ planificados, horarios planificados (carga, salida, llegada, fin de descarga, vuelta), camión y chofer asignados, estado, horarios reales y de dónde salió cada hora (manual, app, GPS). | Nueva |
| Remito / consumo | `dispatches` (existe) | Lo que salió de verdad y descontó stock. Se suman `viaje_id`, `chofer_id`, número de remito generado por el sistema, verificado en el cierre. | Ampliar |
| Evento de viaje | `viaje_eventos` (nueva) | Cada cambio de estado con hora y fuente (para auditoría y para recalcular tiempos). | Nueva |
| Chofer | `choferes` (nueva) | Nombre, teléfono, DNI, planta, activo; chofer habitual por camión. | Nueva |
| Vehículo | `mixers` (existe) | Se suman tipo (mixer / bomba), propio o tercero, planta base, chofer habitual. | Ampliar |
| Parámetros de planta | `plants` (existe) | Tiempos estándar (carga, descarga bomba/directo por 8 m³, lavado), bocas de carga, jornada, tolerancia de puntualidad (15 min). Hoy viven en el navegador. | Ampliar |
| Cierre del día | `cierres_dia` (nueva) | Planta + fecha, remitos verificados, faltantes/sobrantes con motivo, cerrado y bloqueado. | Nueva |
| Precios / proyecto | (a decidir) | Proyecto = contrato + obra con lista de precios y adicionales (como Loop). Solo si se decide facturar desde el sistema. | Decisión pendiente |

Estados del viaje: `planificado → asignado → cargando → en_viaje → en_obra → descargando → volviendo → en_planta` (+ `cancelado`). El estado del camión sale del viaje en curso (en planta, en viaje, en obra, volviendo, mantenimiento, sin chofer).

## 5. Fases

Tamaño: S = una sesión obrero, M = 2–3, L = 4 o más. El orden importa: cada fase se apoya en la anterior.

### Fase 0 — Cimientos (invisible para el usuario, imprescindible)
- **0a. Arreglar los errores encontrados en el inventario** (S): humedad diaria de acopio que no se guarda (columnas mal nombradas); editar un ingreso no corrige el stock; borrar un despacho no devuelve stock ni descuenta el pedido; "a tiempo" siempre 100 % en Historial; panel de cemento vacío (busca "cemento", el material es "CPC 40"); el resumen de Despacho diario mezcla Canning y Hudson; remitos repetidos sin aviso en el despacho desde pedido.
- **0b. Un solo motor de despacho** (M): una función en la base (`registrar_despacho`) que hace todo en una transacción (remito, materiales por fórmula con humedad y fibra, movimientos de stock, probetas, pedido, camión). La usan Despacho diario y el despacho manual. Materiales con "tipo" (árido fino, cemento, agua, aditivo de planta/obra, fibra) en vez de reglas por nombre.
- **0c. Seguridad** (L, se puede hacer en paralelo a las fases 1–3, obligatoria antes de la 4 y la 7): login real con usuario y contraseña propios, roles aplicados en el servidor, RLS en las tablas, rutas de API protegidas (remito, reporte, token GPS). Coordinar con Concretus, cuyo reporte diario de WhatsApp lee la base de Rebucret.
- **0d. Migraciones versionadas y tipos de la base** (S).

### Fase 1 — Maestros tipo Loop (M)
Choferes (alta, baja, chofer habitual por camión); camiones con tipo (mixer/bomba), planta base y propio/tercero; parámetros de tiempo por planta guardados en la base (reemplazan los de la vista Día); finalidad del pedido.

### Fase 2 — Programación que genera los viajes (L)
- Al programar un pedido se crean sus viajes (tabla `viajes`) con el motor que ya existe (`lib/planificador.ts`): m³ de cada viaje y horarios, separados por el tiempo de descarga.
- **Gerenciador de viajes** del pedido: Gantt con 4 colores (carga, ida, descarga, vuelta), m³ editables, correr ±5 min, "ajustar a la hora actual", "agregar faltantes / quitar sobrantes".
- **Sugerencia de hora de llegada** que evita que dos pedidos choquen en la boca de carga.
- **Gráfico de demanda**: camiones necesarios por media hora contra camiones disponibles.
- **Confirmar el día anterior** (👍 por pedido), por Titan, Felipe, Juan, Fernando o Bautista.

### Fase 3 — Despacho diario en tres columnas (L)
- Pantalla como la de Loop: **Viajes** (en orden de hora, borde rojo si está atrasado) | **Camiones** (estado, tiempo en ese estado, chofer) | **Pedidos** (entregado / total m³, confirmado, puntualidad).
- Asignar un viaje a un camión (arrastrar o tocar, pensado para la tablet de planta) → formulario **Entrega** (camión, chofer, m³, remito, agua, fibra, muestra) → **Despachar** / **Despachar e imprimir** (usa el motor de la fase 0b).
- Contadores del día (programado, despachado, pendiente, cancelado), tabla de entregas con horas, suspender (lluvia) / reabrir / finalizar pedido con motivo.
- Convive con la pantalla actual hasta que el plantista la valide; después se retira la vieja.

### Fase 4 — Tiempos reales y panel de control (L)
- Mientras no haya GPS: link para el celular del chofer (sin instalar nada) con botones **Llegué a obra / Empecé a descargar / Terminé / Salí de obra**; el plantista marca **Volvió a planta**.
- Con GPS (B-Track conectado): las horas se completan solas con geocercas de planta y obra; los botones quedan de respaldo ("modo híbrido" de Loop).
- **Panel de control**: una línea por viaje en curso (carga → ida → obra → vuelta → planta) con la hora de cada hito y un cronómetro del tramo actual; alertas de más de 90 min en obra y de hormigón cerca de vencer.
- **Puntualidad real** por pedido y por cliente (tolerancia 15 min, configurable), con justificación de atrasos.

### Fase 5 — Cierre del día (M)
Por planta y fecha: verificar cada remito contra lo programado, faltantes y sobrantes con motivo, cancelaciones, cerrar y bloquear el día (después no se edita sin permiso). Exportación para facturar. Si se decide cobrar desde el sistema, se agregan proyecto/contrato con lista de precios y adicionales (bombeo, espera, fibra, mínimo), como en Loop.

### Fase 6 — Indicadores y auditoría (M)
- Dashboard de logística: ciclo, carga, ruta, tiempo en obra, ralentí en planta por viaje, m³ por camión y por chofer, viajes por camión, puntualidad por cliente, con las referencias de Loop (ciclo ~150 min, carga < 20–25, ruta ~60, obra ~70, ralentí ≤ 35).
- Reconstrucción nocturna de los viajes desde el historial de Wialon, **auditoría de entregas** (GPS contra remito: viajes sin remito, remitos sin viaje, paradas fuera de obra, diferencia de km ida/vuelta).

### Fase 7 — Cliente (M)
WhatsApp automático "salió tu camión" con link de seguimiento en vivo; después, portal del cliente con remitos y ensayos de calidad.

### Fuera de alcance por ahora
CRM de ventas, app de combustible, integración con el tablero de la dosificadora (auditoría de carga), benchmark entre empresas, entregas multipunto, app de calidad con QR. Se pueden revisar al terminar la fase 6.

## 6. Decisiones

Tomadas el 29/09/2026:
- **Orden:** Fase 0 primero (0a → 0b → 0d); la 0c (seguridad) en paralelo a las fases 1–3. Especificación en [`fase-0.md`](fase-0.md).
- **Horas reales:** se espera al GPS. La Fase 4 se arma sobre B-Track: sin link para el chofer por ahora y sin marcas manuales, salvo "volvió a planta" si hiciera falta. Sin GPS no hay tiempos reales ni puntualidad real.

Pendientes:
1. **Facturación:** ¿precios y facturación dentro del sistema, o el cierre del día solo arma el listado para facturar afuera? Bautista lo decide al llegar a la Fase 5.
2. **Remito:** ¿correlativo del sistema o talonario tipeado (con aviso de repetido)? Se revisa con Bautista en la Fase 3; hay que ver qué exige el remito fiscal preimpreso.
3. ~~Token de B-Track~~: **conectado el 30/09/2026** (Bilderit autorizó con el usuario Wialon 39910744; 5 mixers visibles en /logistica).

Tomadas el 29/09/2026 (segunda tanda):
- **Agua y Sikament 33S no descuentan stock** (confirmado para la 0b: `descuenta_stock=false`).
- **Bombas: son de terceros.** No son un vehículo propio. En la Fase 1 se modelan como proveedor/servicio de bombeo asignado al pedido (empresa, contacto, hora), no como camión de la flota.
- **Choferes: rotan.** No hay chofer habitual por camión: el chofer se elige en cada despacho (o al empezar el día por camión) y el maestro de choferes es solo la lista de personas.

## 7. Registro de avance

| Fecha | Fase | Qué pasó |
|---|---|---|
| 17/12/2026 | Día por camión · GPS de hoy | **Programado por el obrero** en `feat/programacion-dia-camiones` ([especificación](../specs/2026-12-17-dia-camiones-gps-hoy.md)), sin cambios de base y sin escrituras. **Parte 1:** **D1** `cargarTiemposGps` ya no tira la lectura lenta: la carrera de 3 s sigue para la primera pintada, pero la lectura queda en vuelo (otra llamada la reutiliza, salvo `refrescar`) y, si llega con datos, queda en la caché; nuevo `esperarTiemposGps` (hasta 25 s). **D2** la primera página de cada consulta va sin `count: "exact"` (si vuelve llena, la segunda trae la cuenta y el resto sale en paralelo); el mail y el JSON de Concretus esperan los tiempos hasta 10 s. **D3** sin los tiempos, la vista Día muestra «Sin los tiempos del GPS…» con «(buscando…)» o Reintentar y, por pedido, «viaje a mano / sin dato (30 min)». **Parte 2:** **D4** ruta `GET /api/gps/hoy` (sesión, solo lectura, Wialon con sesión propia, caché 60 s, corte 15 s; sin coordenadas ni patentes) con `lib/gps-hoy.ts` (puro) y `lib/gps-hoy-servidor.ts`; la estadía se mide con la zona de la obra (radio min(2,5 km, 0,4 × distancia a la planta)); sin remito, el viaje va a la obra donde estuvo detenido de verdad, con frenos (misma planta, ventana, tope de viajes, 300 m). **D9** la descarga de hoy se mide sin la espera (inicio = max(llegada, salida del camión anterior)). **D10** la descarga del resto cambia solo con ≥ 2 descargas sin el 1.er camión y una diferencia ≥ max(10 min, 35 %); un 1.er camión demorado solo da un aviso. **D12** único cambio en el motor: `PedidoReparto.libreDesde` (el próximo viaje no descarga antes del fin de los hechos), solo con el GPS de hoy. Viajes hechos del GPS solo en memoria (`gpsHoy`), refresco cada 3 min, «Usar lo normal» y «No usarlo». Pruebas: `tiempos-gps.test.mjs` (9.1), `gps-hoy.test.mjs` (9.2–9.4 y estática, en `test:gps`), `reparto-gps-hoy.test.mjs` (9.5, en `test:reparto`; el caso del 17/12 no cambia la descarga, 3 descargas de 45 sí) y estáticas en `reparto-practica.test.mjs`. **Revisión (17/12):** `libreDesde` solo con horas del GPS (B1); una parada en el camino no es la obra (B2); **D7 bis**: el camión que salió sin remito y no llegó cuenta como ocupado si se asocia contra el plan guardado o, sin plan, por la dirección de marcha hacia una sola obra (provisorio, no mide; vence a salida + 2 × ida); «N camiones en la calle sin pedido»; menores M1, M2, M4–M6. **Segunda revisión:** obra mal ubicada con remito (la parada principal larga fuera de la zona vale como obra, R12), ajustes del provisorio y de «en la calle», riesgo R11 (remito con camión equivocado). **Falta:** medir los ms de D2 contra producción (el obrero no tiene acceso a la base) y la prueba de Bautista en el preview con camiones en la calle. |
| 17/12/2026 | Día por camión · práctica | **Programado por el obrero** en `feat/programacion-dia-camiones` ([especificación](../specs/2026-12-17-dia-camiones-practica.md)), sin cambios de base. Botón «Practicar» en la vista Día (con el interruptor) con dos escenarios: un día inventado y un día real anonimizado (`lib/practica/dia-real.json`) con el cuadro «Lo que pasó ese día». Decisiones registradas: **D1** una segunda instancia de `useRepartoDia` para la práctica (salir vuelve al día real tal como estaba); **D4** datos 100 % en memoria (`lib/reparto-practica.ts`), ids `practica-…`, de la base solo el id y el nombre de las dos plantas; **D5** lo que escribe se ve deshabilitado («Es una práctica: no se guarda») y cada función que escribe arranca con una guarda; lo que llama afuera (mail, Armar viajes, Tiempos y camiones, ruta del mapa, empresas de bombeo) no aparece; **D7** el día real se carga con import dinámico y pasa por `validarDiaReal` (lista cerrada de campos y formatos). El día inventado se ajustó (Obra Norte 12 m³ y 10 min de ida) para que muestre un traslado y una opción en el cartel. Pruebas: `lib/__tests__/reparto-practica.test.mjs` (en `test:reparto`). Falta: revisión y prueba de Bautista en el preview. |
| 16/12/2026 | Día por camión | **Programado por el obrero** en `feat/programacion-dia-camiones` ([especificación](../specs/2026-12-16-programacion-dia-camiones.md)), sin cambios de base. Decisiones registradas: **D1** el paso 2 de `armarDia` pasa a armar viaje por viaje (un solo motor para pantalla, mail y WhatsApp de Concretus; `planificar()` y el gerenciador no cambian); **D2** un solo armado para las dos plantas, Canning · Hudson · Ambas son vistas; **D3** la bomba no espera: se adelanta 20 min en la elección del viaje, pesa ×2 en el costo y mantiene el aviso «La bomba de X va a esperar»; **D8** prioridad normal (desempata, −10) y fuerte (se arma primero y no cede camiones; además, la sugerencia compara primero el atraso de los fuertes); **D14** la sugerencia del reparto es la mejor entre «sin cruces», «con cruces» y la búsqueda de dónde arranca cada camión, por [atraso ponderado, traslados]. Pantalla: selector de plan, filas por camión, pedidos con prioridad y último ingreso, cartel de opciones de hora, gráfico con traslados como tramo; lo guardado manda hasta el primer toque. Pruebas: `lib/__tests__/reparto-por-viaje.test.mjs` (barrido con datos genéricos). Falta: prueba de Bautista en el preview (17/12) y revisión. |
| 05/11/2026 | Día unificado y mail | **Programado por el obrero** en `feat/camiones-por-planta` ([especificación](../specs/2026-11-05-dia-unificado-y-mail.md)). Fase A: la vista Día con el interruptor es un solo bloque (las dos plantas, hora y método editables, Guardar y confirmar, Ordenar el día, link `?vista=dia&fecha=`), sin base. Fase B: hora de Argentina fija en el motor, mail de las 17:00 a Fernando con copia a Juan (antirrebote de 10 min, tope de 10, hasta las 06:00, segunda toma del GPS a las 20:00), dónde amanecen los camiones por GPS, "Ver el mail" / "Enviar ahora", `GET /api/reparto/resumen` para el WhatsApp de Concretus (secreto `REPARTO_RESUMEN_SECRET`). Migraciones `202611051200_armado_dia_mail.sql` y `202611051210_armado_dia_cron.sql` **sin aplicar**. Preguntas del punto 10 con las recomendaciones. |
| 05/11/2026 | Camiones por planta | **Fases 1 y 2 programadas por el obrero** en `feat/camiones-por-planta` ([especificación](../specs/2026-11-04-camiones-por-planta.md)): motor `lib/reparto.ts` (pasos 1 a 5 sobre `planificar()`), bloque "Camiones por planta" en la vista Día, traslado en "Tiempos y camiones", "Ordenar el día" y la línea de disponibles con el reparto, "Tenés N camiones asignados" en el gerenciador. Migración `202611041900_reparto_camiones.sql` **sin aplicar** (sin ella todo sigue como en main). Decisiones provisorias mientras Bautista contesta el punto 11: umbrales recomendados, traslado 60 min o ruta del mapa "a confirmar", duermen en cualquier planta, editan `programacion.editar` y `despacho.cargar`, criterio de menos traslados. `test:reparto` 21/21. Fase 3 pendiente. |
| 29/09/2026 | — | Relevamiento de Loop e inventario de Rebucret. Propuesta de fases. |
| 29/09/2026 | 0 | Bautista aprueba empezar por la Fase 0. Se escribe `fase-0.md` (0a errores, 0b motor de despacho, 0d migraciones). |
| 05–06/10/2026 | — | Aviso por mail de stock en 0 (publicado). PELQUE cargada. Fase 2 (+2b, buscador Google) **publicada 06/10**. Fase 4a (tiempos reales GPS con KPIs y detalle) **publicada 06/10**; carga del historial desde 01/09/2025 en curso. Definiciones de la 0c cerradas. |
| 08/10/2026 | 0c-1 | Historial GPS completo (2.273 viajes desde 02/09/2025). Fórmulas: corregidas H17-6/20 B y H40-6/12-15 (faltaban 500 kg/m³ de piedra) con recálculo de stock; cargadas las que faltaban de la planilla Grow v8 y el espumígeno de los RDC. **Usuarios y permisos (0c-1) publicada 08/10** (migración 202610061800 aplicada, SESION_SECRETO en Vercel). Pendiente: superfluidificante como aditivo de obra (un solo material, se descuenta solo si se agrega). |
| 20/10/2026 | Tiempos GPS | **Programación con tiempos reales del GPS publicada 20/10** (merge 78d24d0): en planta = carga + espera, descarga e ida reales por obra (2 días y ±1,5 m³), corrección a mano por planta (gerencial), lavado en 0 (migración 202610081800 aplicada 09/10), buscador de cliente y obra, viaje y descarga del pedido solo los corrige un gerencial. Script de pedidos futuros corrido (0 pedidos). Fase 3: spec y maqueta en la rama loop/fase-3-despacho. |
| 08/10/2026 | 3 | Especificación [`fase-3.md`](fase-3.md) y maqueta navegable [`maqueta-fase-3.html`](maqueta-fase-3.html) (rama `loop/fase-3-despacho`), Respuestas de Bautista del mismo día incorporadas (punto 13): sigue el talonario tipeado, con número sugerido por serie y control de repetido por planta; impresión elegible y recordada por planta; suspender y taller para quien despacha; "Salió a las" corregible con la hora de carga en `created_at`, que no se pisa. Pregunta abierta: qué son las dos series de remitos. Sin código. |
| 20/10/2026 | 3 | Respuestas de Bautista sobre remitos incorporadas a `fase-3.md` (punto 14) y a la maqueta: tipo **R (con factura) / X (sin factura)** por despacho (prioridad pedido > obra > cliente > respuesta del día > preguntar); sugerido y repetido por planta y tipo; script aparte para clasificar los remitos viejos con lista de dudosos; solo impresión pre-impresa; filtro por tipo en Historial. Preguntas abiertas en 14.9 (hoja y prefijo de los R, talonario X único, X viejos 2201–3200). Sin código. |
| 20/10/2026 | 3 | Respuestas finales de 14.9 (R y X en pre-impresa con RM/RM2, 2201–3200 = X, sin resumen R/X, X con 8 dígitos, no se limpia HUDSON). **Programada por el obrero** en `loop/fase-3-despacho` (sin push): migración `202610201200_fase3_despacho.sql` (no aplicada, probada en ROLLBACK), scripts `scripts/fase3-clasificar-remitos-A-lectura.sql` / `-B-escribe.sql` (1.052 se clasifican, 373 dudosos), pantalla de tres columnas detrás del interruptor. Revisión: aprobado con cambios menores, arreglados (GPS libera solo si lo vio afuera, repetido por tipo efectivo al editar, motivos nuevos del script); pruebas en la base en transacciones cortas con lock_timeout. `test:despacho` 27/27. Falta preview. |
| 21/10/2026 | Zomatik Z0 | **Programada por el obrero** en `loop/zomatik` (sin push), solo lectura de Zomatik: migración `202610211800_zomatik_z0_lecturas.sql` (no aplicada, probada en ROLLBACK), lectura nocturna `/api/zomatik/leer` (cron 03:30 + "Actualizar" gerencial), "Traer de Zomatik" en el alta de cliente, bloque Acopios en Programación, pantalla `/zomatik` de vínculos y `scripts/zomatik-primera-carga.mjs`. Lectura real: 467 clientes, 81 artículos, 33 proyectos abiertos. Vínculos seguros: 15 clientes, 28 fórmulas; 51 clientes dudosos a mano. `test:zomatik` 24/24. Detalle en `zomatik.md` → Hecho. |
| 30/09/2026 | 0d | Esquema real de la base en `supabase/migrations/000000000000_esquema_base.sql` (verificado 695/695 objetos), tipos en `types/database.ts` con su generador, SQL viejos a `scripts/legacy/`. Subida a main (sin cambios visibles). Fase 0 terminada salvo la 0c (seguridad). |
| 30/09/2026 | 1 | Bautista aprueba la Fase 1 con la condición "no se pierde nada" (agua extra, fibra, muestras, etc.). Programada (94/94 pruebas), revisada (aprobada con cambios, arreglados), migración aplicada el 01/10 y preview mirado por Bautista. **Publicada el 01/10/2026** (día de lluvia, sin despachos). Faltan: cargar choferes y empresas de bomba. |
| 30/09/2026 | 0b | Motor programado en rama `loop/fase-0b-motor-despacho`; revisión: "aprobado con cambios" (no devolver stock al borrar/editar despachos anteriores a un recuento, orden de bloqueos, edición completa, permisos, reclasificar al renombrar). Arreglos hechos (62/62 pruebas). **Publicada el 30/09/2026** con OK de Bautista, sin despachos: migraciones aplicadas + 238 filas de `dispatch_materials` de los 34 despachos cruzados reubicadas en la planta que despachó. Falta: controlar el primer despacho real. |
| 30/09/2026 | — | B-Track conectado (Bilderit autorizó). Aplicada con OK de Bautista la corrección de stock de 14 despachos cruzados (Hudson con fórmulas CAN): Canning +79.202 Arena Fina, +25.605 0/6, +34.375 CPC 40, +104.950 Piedra 6/20, +309,2 Sikament 90E; Hudson lo mismo en negativo salvo Sikament 90E −633,5 (sin recuento). Movimientos 'transferencia'/'correccion' del 30/09. |
| 29/09/2026 | 0a | Publicada en producción (commits 7695302…146ab9e). Además de los 7 ítems: la humedad de acopio e ingresos queda **solo para la Arena Fina** (pedido de Bautista: a la 0/6 no se le mide). |
| 29/09/2026 | 0a | Obrero: los 7 errores arreglados en la rama local `loop/fase-0a-errores` (3 commits, build limpio, probado con `BEGIN…ROLLBACK` y en local sin grabar). Falta revisión y OK de Bautista para subir. Detalle en `fase-0.md` → Hecho. |
