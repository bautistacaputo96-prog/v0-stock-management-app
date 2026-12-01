Respuestas de Zomatik para `lib/__tests__/zomatik-eliminar.test.mjs` (eliminar la NP sin uso,
docs/specs/2026-11-30-np-sin-abiertas.md, sección 5). Sin clientes reales.

Se reusan, sin copiarlos: `zomatik-np/listado-buscador.html`, `zomatik-ajuste/detalle-np.html` y `detalle-np-facturada.html`
(REAL en la forma), `zomatik-ajuste/comprobantes-*.html` (REAL, 06/11) y `zomatik-z1/remito-alta.html` (capturado, 29/10).

| Archivo | Qué es | Origen |
|---|---|---|
| `fila-listado.html` | Una fila de `listado_pedidos.php?enviado=1` autorizada y PEN, con `{{CODIGO}}` y `{{NUMERO}}` | **ARMADO** sobre `zomatik-np-traer/listado-1195.html`. El ícono de borrar va con DOS argumentos, `BorrarConPregunta('borrar_pedidos.php?codigo=N','NP2 0001-…')`: es la forma REAL de `zomatik-z1/remitosinternos-listado.html`; en el listado de PEDIDOS no está capturada |
| `np-abierta.html` | `modificar_pedidos.php?codigo=N` con el SELECT `estado` (0 Invisible / 1 Activo) | **ARMADO** sobre `zomatik-np-traer/np-abierta-1195.html` (`estado` REAL 17/11) |
| `pendientes.html` | "Continuar" del remito con un renglón, todo pendiente | **ARMADO** sobre `zomatik-z1/remito-pendientes.html` (capturado) |

Sin captura (se arma en la prueba): qué contesta `borrar_pedidos.php` y cómo abre una NP ya eliminada. El robot no decide
nada con esa respuesta: confirma releyendo el listado y la NP. Pendiente (spec 8, paso 5): la primera vez que se elimine una
con Bautista mirando, guardar el recorte de Actividad, capturar la fila del listado y pasar estos a REAL.
