Respuestas de Zomatik para `lib/__tests__/zomatik-servicios.test.mjs` (remito del bombeo, docs/specs/2026-12-08-remitir-bombeo.md).
Solo lectura: nada de esto graba. Cliente, NP y precios son de relleno, no son reales.

Se reusan, sin copiarlos: `zomatik-z1/remito-alta.html` (alta del remito desde la NP, 29/10) y `zomatik-ajuste/comprobantes-*.html`.

| Archivo | Qué es | Origen |
|---|---|---|
| `remito-pendientes-servicios.html` | «Continuar» (manage_remitos.php) de una NP de vendedor: 10100021 H21 40 m³, 10099003 M3 BOMBEADOS 12 y 10099004 BOMBA DE ARRASTRE 1 pendientes, los tres con `novalidarstock` = 1 | **ARMADO** desde `np-aridos/remito-pendientes-aridos.html` (forma REAL del 29/10) |

Pendiente antes de prender `remitir_servicios_activo` (sección 5 de la spec): confirmar en Zomatik, con una NP de prueba y
sin grabar, que 10099003/4/1 tienen `novalidarstock` = 1, que BOMBA DE ARRASTRE acepta 1,5 y que se acepta un remito con
fecha de hace más de 7 días.
