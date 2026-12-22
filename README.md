# Paradas Terrassa–Córdoba

App web instalable: gasolineras con baño y bar a 3 km o menos de la ruta (AP-7, A-3, A-43, A-4), con precio, avisos al acercarse, consumo y tráfico.

## Publicación (Cloudflare Pages)
Proyecto conectado a este repositorio, rama `main`, sin comando de compilación y con `web` como carpeta de salida. Cada cambio en `main` se publica solo. Para que solo entre su dueño, se protege con Cloudflare Access.

## De dónde sale cada dato
| Dato | Fuente | Frecuencia |
|---|---|---|
| Precio de la gasolina 95 | Ministerio, desde el móvil o vía `functions/api/precios.js` | al abrir y cada 3 h |
| Incidencias | DGT y Servei Català de Trànsit, vía `functions/api/trafico.js` | cada 5 min con la app abierta |
| Ruta, desvíos, baño, bar | OSRM y OpenStreetMap, con GitHub Actions | semanal |

- «Baño (por el bar)»: OpenStreetMap no indica baño, pero hay un bar a menos de 130 m.
- El desvío es la mitad de los km extra por carretera respecto a seguir recto.
- El consumo es una estimación por velocidad para el 1.2 PureTech 130 (curva en `web/nucleo.js`).

Los ajustes, la posición y las correcciones se guardan solo en el móvil. Pruebas: `npm test`.
