# Paradas Terrassa–Córdoba

App web instalable: gasolineras con baño y bar a 3 km o menos de la ruta (AP-7, A-3, A-43, A-4), con precio, avisos al acercarse, consumo y tráfico.

## Publicación
Cada cambio en `web/` se publica solo en GitHub Pages: https://sigmarc.github.io/paradas/

## De dónde sale cada dato
| Dato | Fuente | Frecuencia |
|---|---|---|
| Precio de la gasolina 95 | Ministerio, directamente desde el móvil | al abrir y cada 3 h |
| Incidencias | DGT y Servei Català de Trànsit, con GitHub Actions (rama `datos`) | cada 15 min aprox. |
| Ruta, desvíos, baño, bar | OSRM y OpenStreetMap, con GitHub Actions | semanal |

- «Baño (por el bar)»: OpenStreetMap no indica baño, pero hay un bar a 75 m o menos del centro de la gasolinera.
- El desvío es la mitad de los km extra por carretera respecto a seguir recto.
- El consumo es una estimación por velocidad para el 1.2 PureTech 130 (curva en `web/nucleo.js`).

Los ajustes, la posición y las correcciones se guardan solo en el móvil. Pruebas: `npm test`.
