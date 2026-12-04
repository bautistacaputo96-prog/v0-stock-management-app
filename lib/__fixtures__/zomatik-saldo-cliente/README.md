# Fixtures · Saldo del cliente (PEND ENT DET)

Spec: `docs/specs/2026-12-04-saldo-cliente.md` (fases 1 y 1b).

| Archivo | Qué es |
|---|---|
| `pend-det.html` | **ARMADO a mano** copiando la ESTRUCTURA del HTML real del 04/12 (no es una captura): el selector de sucursal (18 REBUCRET, 20 REBUCRET-Planta Canning, 22 TREXCIN), el formulario de búsqueda y, como ÚLTIMA tabla, los datos: títulos de 13 `<td>` (`headerlistado` y separadores `<td width="1" bgcolor="#999999">`); por NP un `<tr height="25">` con el encabezado en un `<td colspan="12">` (links a la NP, la fecha, el cliente, la entrega y los remitos, «Deposito», «Sucursal», «Vend», «Observaciones») y la casilla de prioridad, **sin cerrar**, seguido de un `<tr>` suelto vacío; los renglones `<tr height="20">` de 13 `<td>` con `&nbsp;` en los números y la casilla de espera; un `<input type="hidden" name="vitems…">` suelto entre bloques; y el total sin `</tr>`. |

**Repo público:** cliente ficticio («CLIENTE FICTICIO SA»); números de NP y de remito, fechas, cantidades y códigos de
artículo INVENTADOS (ninguno es real). Sin precios (el reporte no los trae).

Las NP del archivo arman el caso de la spec (sección 0) con números inventados:

| NP (inventada) | Qué es |
|---|---|
| NP 0001-00004101 (marzo) | H30-620-10 C (HUD), 63 pedidos, 48 entregados (dos remitos), 15 pendientes: **con remitos de antes** (fase 1b) |
| NP 0001-00004150 | Solo bombeo (BOMBEO 88 y BOMBA 1) |
| NP 0001-00004170 (julio) | H30-620-10 C (CAN), 2 pendientes: el mismo hormigón de la otra planta |
| NP 0001-00004230 (octubre) | H30-620-10 C (HUD), 1 pendiente: ya traída al sistema en las pruebas |
| NP2 0001-00004290 | H30-620-10 C (HUD), 5 pendientes, pero es NP2 (remito X) |
