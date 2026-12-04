Respuestas de Zomatik para `lib/__tests__/np-aridos.test.mjs` (NP de áridos, docs/specs/2026-12-03-np-aridos.md).
Solo lectura: nada de esto graba. Los precios son de relleno (1.000 y 2.000 por t), no son reales.

Se reusan, sin copiarlos: `zomatik-np-traer/listado-1195.html`, `zomatik-np/listado-buscador.html` y
`zomatik-ajuste/comprobantes-*.html`.

| Archivo | Qué es | Origen |
|---|---|---|
| `detalle-aridos.html` | El detalle de una NP de áridos: dos renglones, 10000004 CCTS ARENA ESPECIAL 61,8 t (`costo` 1000.000) y 10000612 PIEDRA 6-12 17,8 t (`costo` 2000.000). `hcosto` igual a `costo` | **ARMADO** desde `zomatik-np-traer/detalle-1195.html` (forma REAL) |
| `np-abierta-aridos.html` | La NP abierta con el depósito 116 (Canning) y el proyecto 77 | **ARMADO** desde `zomatik-np-traer/np-abierta-1195.html` |

Pendiente antes de publicar (sección 12 de la spec): la captura REAL (solo lectura) de una NP de áridos de proyecto
para confirmar la unidad (t) de `cantidad<id>` y que `costo<id>` es el precio neto por t (verificado por el dueño el
03/12: el total del listado = Σ cantidad × costo × 1,21).
