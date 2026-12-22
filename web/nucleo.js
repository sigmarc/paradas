// Lógica compartida por la app (navegador) y la recogida de datos (Node). Sin dependencias.
export const ORIGEN = { nombre: 'Terrassa', la: 41.5632, lo: 2.0089 };
export const DESTINO = { nombre: 'Córdoba', la: 37.8882, lo: -4.7794 };
export const MANZANARES = { la: 39.02, lo: -3.35 }; // control: la ruta debe pasar por aquí (A-43 → A-4)
export const PROVINCIAS = ['08', '43', '12', '46', '16', '02', '13', '23', '14'];
export const MINISTERIO = 'https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/FiltroProvinciaProducto/';
export const OSRM = 'https://router.project-osrm.org';
export const MAX_DESVIO = 3;
export const BAR_JUNTO = 75; // metros desde el centro de la gasolinera

const R = 6371, rad = Math.PI / 180;
export function km(a, b) {
  const x = (b.lo - a.lo) * rad * Math.cos((a.la + b.la) / 2 * rad), y = (b.la - a.la) * rad;
  return Math.sqrt(x * x + y * y) * R;
}
export function decodificar(s) {
  let i = 0, la = 0, lo = 0; const o = [];
  while (i < s.length) {
    const d = [0, 0];
    for (let k = 0; k < 2; k++) {
      let b, sh = 0, v = 0;
      do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << sh; sh += 5; } while (b >= 32);
      d[k] = v & 1 ? ~(v >> 1) : v >> 1;
    }
    la += d[0]; lo += d[1]; o.push({ la: la / 1e5, lo: lo / 1e5 });
  }
  return o;
}

// OSRM circula al 80 % del límite señalizado; 90 km/h es su valor para autopista sin señalizar.
export function limiteDesdeOsrm(ms) {
  const v = ms * 3.6;
  if (v > 85) return 120;
  return Math.max(20, Math.min(120, Math.round(v / 0.8 / 10) * 10));
}
export function urlRuta(a, b, via) {
  const p = [a, ...(via ? [via] : []), b].map(q => `${q.lo},${q.la}`).join(';');
  return `${OSRM}/route/v1/driving/${p}?overview=full&geometries=polyline&annotations=speed`;
}
export function rutaDesdeOsrm(j) {
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error('OSRM sin ruta');
  const r = j.routes[0], v = r.legs.flatMap(l => l.annotation?.speed || []);
  const lim = []; let ant = null;
  v.forEach((s, i) => { const l = limiteDesdeOsrm(s); if (l !== ant) { lim.push([i, l]); ant = l; } });
  return { g: r.geometry, lim: lim.length ? lim : [[0, 120]] };
}

export class Ruta {
  constructor({ g, lim }) {
    this.p = decodificar(g); this.ac = [0]; this.lim = [];
    for (let i = 1; i < this.p.length; i++) this.ac.push(this.ac[i - 1] + km(this.p[i - 1], this.p[i]));
    let k = 0;
    for (let i = 0; i < this.p.length - 1; i++) { while (k + 1 < lim.length && lim[k + 1][0] <= i) k++; this.lim.push(lim[k][1]); }
    this.total = this.ac.at(-1);
  }
  indice(k) {
    let a = 0, b = this.ac.length - 2;
    while (a < b) { const m = (a + b + 1) >> 1; if (this.ac[m] <= k) a = m; else b = m - 1; }
    return a;
  }
  punto(k) {
    k = Math.max(0, Math.min(this.total, k));
    const i = this.indice(k), L = this.ac[i + 1] - this.ac[i], t = L ? (k - this.ac[i]) / L : 0, a = this.p[i], b = this.p[i + 1];
    return { la: a.la + (b.la - a.la) * t, lo: a.lo + (b.lo - a.lo) * t };
  }
  limite(k) { return this.lim[this.indice(Math.max(0, Math.min(this.total, k)))]; }
  // Punto de la ruta más cercano. Con [desde, hasta] se limita la búsqueda a ese tramo.
  proyectar(q, desde = 0, hasta = Infinity) {
    let mejor = { km: 0, dist: Infinity };
    const c = Math.cos(q.la * rad), f = rad * R;
    const i0 = desde > 0 ? this.indice(desde) : 0;
    for (let i = i0; i < this.p.length - 1 && this.ac[i] <= hasta; i++) {
      const ax = (this.p[i].lo - q.lo) * c * f, ay = (this.p[i].la - q.la) * f;
      const bx = (this.p[i + 1].lo - q.lo) * c * f, by = (this.p[i + 1].la - q.la) * f;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < mejor.dist) mejor = { km: this.ac[i] + t * (this.ac[i + 1] - this.ac[i]), dist: d };
    }
    return mejor;
  }
  // Minutos y litros entre dos puntos, según el límite de cada tramo.
  tramo(a, b, factor = 1) {
    a = Math.max(0, a); b = Math.min(this.total, b);
    let min = 0, l = 0;
    for (let i = this.indice(a); i < this.p.length - 1 && this.ac[i] < b; i++) {
      const d = Math.min(b, this.ac[i + 1]) - Math.max(a, this.ac[i]);
      if (d <= 0) continue;
      const v = velocidad(this.lim[i]);
      min += d / v * 60; l += d * consumo(v) / 100;
    }
    return { min, litros: l * factor };
  }
}
// Velocidad media realista para cada límite (en ciudad hay semáforos y cruces).
export const velocidad = lim => lim >= 100 ? lim * 0.95 : lim >= 70 ? lim * 0.9 : lim * 0.6;

// Rifter 1.2 PureTech 130: estimación por velocidad. WLTP homologado: 6,1 (alta) y 7,8 (muy alta).
const CURVA = [[20, 10.5], [30, 8.6], [50, 6.8], [70, 5.9], [80, 5.9], [90, 6.2], [100, 6.8], [110, 7.4], [120, 8.2], [130, 9.2]];
export function consumo(v) {
  if (v <= CURVA[0][0]) return CURVA[0][1];
  for (let i = 1; i < CURVA.length; i++) if (v <= CURVA[i][0]) {
    const [a, x] = CURVA[i - 1], [b, y] = CURVA[i]; return x + (y - x) * (v - a) / (b - a);
  }
  return CURVA.at(-1)[1];
}

const limpio = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function tipoMarca(m) {
  const t = limpio(m);
  if (/\b(repsol|campsa|petronor|cepsa|moeve|bp|shell|galp)\b/.test(t)) return 'grande';
  if (/plenergy|plenoil|ballenoil|petroprix|gasexpress|gas express|autonetoil|easygas|easyfuel|fast ?fuel|low ?cost|bonarea|nafte|automatic|24h/.test(t)) return 'auto';
  return 'normal';
}
const num = s => parseFloat(String(s ?? '').replace(',', '.'));
export function leerMinisterio(j) {
  if (!Array.isArray(j?.ListaEESSPrecio)) throw new Error('Respuesta del Ministerio no reconocida');
  return j.ListaEESSPrecio.map(e => ({
    id: String(e.IDEESS), marca: (e['Rótulo'] || '').trim() || 'Sin marca', dir: (e['Dirección'] || '').trim(),
    loc: (e.Localidad || e.Municipio || '').trim(), hor: (e.Horario || '').trim(),
    la: num(e.Latitud), lo: num(e['Longitud (WGS84)']), eur: num(e.PrecioProducto ?? e['Precio Gasolina 95 E5']), venta: e['Tipo Venta'],
  })).filter(e => e.la && e.lo && e.eur > 0.5 && (!e.venta || e.venta === 'P'));
}
export const cercaDeRuta = (l, rutas, max = MAX_DESVIO) => l.filter(e => rutas.some(r => r.proyectar(e).dist <= max));

// ¿Abierta en ese momento? true / false / null (no se sabe). Formato: "L-V: 06:00-22:00; S: 07:00-14:00"
const DIAS = 'LMXJVSD';
export function abierta(hor, fecha) {
  if (!hor) return null;
  const f = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(fecha).map(p => [p.type, p.value]));
  const dia = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(f.weekday), min = +f.hour * 60 + +f.minute;
  const reglas = {}; let algo = false;
  for (const t of hor.toUpperCase().split(';')) {
    const m = t.trim().match(/^([LMXJVSD])(?:-([LMXJVSD]))?:\s*(.+)$/); if (!m) continue;
    algo = true;
    const a = DIAS.indexOf(m[1]), b = m[2] ? DIAS.indexOf(m[2]) : a;
    const h = /24H/.test(m[3]) ? [[0, 1440]] : [...m[3].matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)].map(x => [+x[1] * 60 + +x[2], +x[3] * 60 + +x[4]]);
    for (let d = a; ; d = (d + 1) % 7) { (reglas[d] ||= []).push(...h); if (d === b) break; }
  }
  if (!algo) return null;
  for (const [a, b] of reglas[dia] || []) if (b > a ? min >= a && min < b : min >= a) return true;
  for (const [a, b] of reglas[(dia + 6) % 7] || []) if (b <= a && min < b) return true;
  return false;
}

// Une precios (Ministerio) con servicios y desvíos (OpenStreetMap + OSRM).
export function fusionar(precios, lugares, ruta, sentido) {
  const out = [];
  for (const e of precios) {
    const q = ruta.proyectar(e); if (q.dist > MAX_DESVIO) continue;
    let l = null, d = 0.15;
    for (const x of lugares) { if (Math.abs(x.la - e.la) > .003) continue; const k = km(x, e); if (k < d) { d = k; l = x; } }
    const tipo = tipoMarca(e.marca), medido = l?.d?.[sentido];
    const desvio = medido ?? q.dist * 1.3;
    if (desvio > MAX_DESVIO) continue;
    // Solo cuenta como «bar en la gasolinera» si está pegado a ella; uno más lejano se menciona, pero no la confirma.
    const junto = !!l?.bar && l.bar.m <= BAR_JUNTO;
    const bar = junto ? 'si' : tipo === 'auto' ? 'no' : '?';
    // En las de autoservicio el bar es otro negocio: su baño no se da por hecho.
    const bano = l?.wc ? 'si' : l?.wc === false ? 'no' : tipo === 'auto' ? (junto ? '?' : 'no') : junto ? 'prob' : '?';
    out.push({ ...e, km: q.km, desvio, aprox: medido == null, tipo, bar, bano, barInfo: l?.bar || null, cambiador: !!l?.cc, tienda: !!l?.tienda });
  }
  return out.sort((a, b) => a.km - b.km);
}
export function nivel(e) {
  if (e.bar === 'no' || e.bano === 'no') return 1;
  return e.bar === 'si' && (e.bano === 'si' || e.bano === 'prob') ? 3 : 2;
}

// ---------- Tráfico (DATEX II, cualquiera de sus versiones) ----------
const CAUSAS = [
  [/\baccident|collision/i, 'Accidente', 3], [/roadMaintenance|MaintenanceWorks|ConstructionWorks|roadworks/i, 'Obras', 1],
  [/queu|stationary|congest|slowTraffic|heavyTraffic|abnormalTraffic/i, 'Retención', 2],
  [/vehicleStuck|vehicleObstruction|brokenDown|breakdown/i, 'Vehículo detenido', 1], [/infrastructureDamage|damagedRoad/i, 'Firme en mal estado', 1],
  [/snow/i, 'Nieve', 2], [/frost|\bice|blackIce|\bicy/i, 'Hielo', 2], [/\bfog|visibility/i, 'Niebla', 2], [/winds?\b/i, 'Viento fuerte', 2], [/\brain|heavyRain|flood/i, 'Lluvia', 2],
  [/obstruct|objectOnTheRoad|rockfall|animal/i, 'Obstáculo en la vía', 2], [/laneClosures|narrowLanes|singleAlternate/i, 'Carril cortado', 1],
];
const sinPrefijo = x => x.replace(/<(\/?)[\w.-]+:/g, '<$1').replace(/\s[\w.-]+:type=/g, ' type=');
const etiqueta = (x, n) => x.match(new RegExp(`<${n}(?:\\s[^>]*)?>\\s*([^<]+?)\\s*</${n}>`))?.[1];
export const fechaDatex = x => Date.parse(x.match(/<(?:[\w.-]+:)?publicationTime>\s*([^<\s]+)/)?.[1]) || null;
export function leerDatex(xml, fuente, ahora = Date.now()) {
  if (!/<([\w.-]+:)?(d2LogicalModel|payload|payloadPublication|situation)\b/i.test(xml)) throw new Error('No parece DATEX II');
  const x = sinPrefijo(xml), out = [];
  for (const m of x.matchAll(/<situationRecord\b([^>]*)>([\s\S]*?)<\/situationRecord>/g)) {
    const c = m[2], fin = etiqueta(c, 'overallEndTime'), ini = etiqueta(c, 'overallStartTime');
    if (fin && Date.parse(fin) < ahora) continue;
    if (ini && Date.parse(ini) > ahora + 6 * 36e5) continue;
    if (/<validityStatus>\s*suspended/.test(c)) continue;
    const la = [...c.matchAll(/<latitude>\s*([-\d.]+)/g)].map(a => +a[1]), lo = [...c.matchAll(/<longitude>\s*([-\d.]+)/g)].map(a => +a[1]);
    if (!la.length || la.length !== lo.length) continue;
    const pistas = [m[1].match(/type="(?:[\w.-]+:)?([^"]+)"/)?.[1], ...[...c.matchAll(/<(\w*(?:Type|cause\w*|Cause\w*))(?:\s[^>]*)?>\s*([\w-]+)\s*</g)].map(a => a[2])].filter(Boolean).join(' ');
    const k = CAUSAS.find(([re]) => re.test(pistas)) || [0, 'Incidencia', 1];
    const corte = /\broadClosed\b/.test(pistas), vieja = ini && ahora - Date.parse(ini) > 864e5 && /Accidente|Vehículo|Obstáculo/.test(k[1]);
    out.push({
      id: m[1].match(/\bid="([^"]+)"/)?.[1] || `${la[0]},${lo[0]}`, que: corte ? k[1] + ', vía cortada' : k[1], g: corte ? 3 : vieja ? 1 : k[2], pts: la.map((a, i) => ({ la: a, lo: lo[i] })),
      via: etiqueta(c, 'roadName') || etiqueta(c, 'roadNumber') || '', texto: (etiqueta(c, 'value') || '').slice(0, 160), desde: ini || null, rumbo: etiqueta(c, 'tpegDirection') || null, fuente,
    });
  }
  return out;
}
// Servei Català de Trànsit (GML de la Generalitat).
export function leerSct(xml) {
  if (!/FeatureCollection/.test(xml)) throw new Error('No parece el GML del SCT');
  const out = [];
  for (const m of sinPrefijo(xml).matchAll(/<mct2_v_afectacions_data\b[^>]*>([\s\S]*?)<\/mct2_v_afectacions_data>/g)) {
    const e = n => etiqueta(m[1], n) || '', [lo, la] = e('coordinates').split(',').map(Number); if (!la || !lo) continue;
    const t = e('descripcio_tipus'), todo = `${t} ${e('causa')} ${e('descripcio')}`, n = +e('nivell');
    const k = /accident/i.test(todo) ? ['Accidente', 3] : /retenc/i.test(t) ? (n >= 3 ? ['Retención', 2] : ['Tráfico intenso', 1]) : /obres/i.test(todo) ? ['Obras', 1] : /meteo|neu|pluja|boira|vent/i.test(todo) ? ['Meteorología', 2] : /cons/i.test(t) ? ['Conos en la calzada', 1] : ['Incidencia', 1];
    const via = e('carretera'), f = Date.parse(e('data'));
    // Al sur de Barcelona, el destino indicado basta para saber el sentido en la AP-7.
    const a = e('cap_a'), sentido = !/^AP?-7$/.test(via) || la > 41.6 ? null : /tarragona|val[eè]ncia|castell[oó]\b|tortosa|alacant/i.test(a) ? 'ida' : /barcelona|girona|fran[cç]a|jonquera/i.test(a) ? 'vuelta' : null;
    out.push({ id: e('identificador'), que: /tallad|tancad/i.test(e('descripcio')) && /calçada|carretera|via /i.test(e('descripcio')) ? k[0] + ', vía cortada' : k[0], g: k[1], pts: [{ la, lo }], via, texto: `${e('cap_a') ? `Hacia ${e('cap_a')}. ` : ''}${e('descripcio')}`.slice(0, 160), desde: f ? new Date(f).toISOString() : null, sentido, fuente: 'sct' });
  }
  return out;
}
// ¿Va en nuestro sentido? true / false / null (no se sabe)
function mismoSentido(i, ruta, k, nombre) {
  if (i.sentido) return i.sentido === nombre;
  const r = (i.rumbo || '').toLowerCase(); if (!/bound/.test(r)) return null;
  const x = /east/.test(r) - /west/.test(r), y = /north/.test(r) - /south/.test(r), a = ruta.punto(k - 6), b = ruta.punto(k + 6);
  const dx = (b.lo - a.lo) * Math.cos(a.la * rad), dy = b.la - a.la, c = (x * dx + y * dy) / (Math.hypot(x, y) * Math.hypot(dx, dy) || 1);
  return Math.abs(c) < 0.25 ? null : c > 0;
}
export function incidenciasEnRuta(l, ruta, nombre, max = 0.35) {
  const vistas = new Set(), out = [];
  for (const i of [...l].sort((a, b) => b.g - a.g)) {
    const q = i.pts.map(p => ({ p, ...ruta.proyectar(p) })).filter(z => z.dist <= max).sort((a, b) => a.km - b.km);
    if (!q.length) continue;
    // En autopista se descartan las carreteras secundarias que solo pasan cerca.
    if (i.via && ruta.limite(q[0].km) >= 100 && !/^(AP?|C|B|V|E)-\d+$/.test(i.via)) continue;
    const seguro = mismoSentido(i, ruta, q[0].km, nombre); if (seguro === false) continue;
    const clave = i.que + Math.round(q[0].km); if (vistas.has(clave)) continue; vistas.add(clave);
    out.push({ ...i, seguro, km: q[0].km, hasta: q.at(-1).km, la: q[0].p.la, lo: q[0].p.lo });
  }
  return out.sort((a, b) => a.km - b.km);
}
