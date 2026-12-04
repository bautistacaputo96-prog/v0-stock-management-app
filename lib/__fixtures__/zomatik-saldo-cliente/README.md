# Fixtures · Saldo del cliente (PEND ENT DET)

Spec: `docs/specs/2026-12-04-saldo-cliente.md` (fases 1 y 1b).

| Archivo | Qué es |
|---|---|
| `pend-det.html` | **ARMADO a mano** con la forma REAL verificada el 04/12 (no es una captura): el selector de sucursal (18 REBUCRET, 20 REBUCRET-Planta Canning, 22 TREXCIN), el formulario de búsqueda y, como ÚLTIMA tabla, los datos: la fila de títulos de 13 celdas con vacías intercaladas («Codigo», "", «Descripcion», "", «Cantidad», "", «Entregados», "", «Diferencia», "", «Stock», "", «Espera»), por NP una fila de 2 celdas con todo el encabezado en la primera, sus renglones de 13 celdas (Stock y Espera vacíos), filas vacías entre bloques y al final «Total:». |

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
