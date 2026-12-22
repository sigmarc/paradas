// Lo ejecuta GitHub Actions. Uso: node scripts/actualizar.mjs <carpeta de salida>
import fs from 'node:fs'; import path from 'node:path';
import * as N from '../web/nucleo.js';
const DIR = process.argv[2] || 'salida'; fs.mkdirSync(DIR, { recursive: true });
const UA = { 'User-Agent': 'paradas-ruta/1.0 (uso personal; GitHub Actions)' };
const leer = (f, x = null) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return x; } };
const guardar = (f, x) => fs.writeFileSync(path.join(DIR, f), JSON.stringify(x));
const espera = ms => new Promise(r => setTimeout(r, ms));
const estado = leer('estado.json', {});
async function bajar(url, { json = true, s = 60, n = 3, ...o } = {}) {
  let err;
  for (let i = 0; i < n; i++) {
    try {
      const r = await fetch(url, { ...o, headers: { ...UA, ...o.headers }, signal: AbortSignal.timeout(s * 1000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return json ? await r.json() : await r.text();
    } catch (e) { err = new Error(`${new URL(url).host}: ${e.cause?.code || e.message}`); if (i < n - 1) await espera(4000 * (i + 1)); }
  }
  throw err;
}
async function paso(nombre, horas, f) {
  const e = estado[nombre] || {};
  if (e.ok && horas && Date.now() - e.ok < horas * 36e5) return;
  try { const nota = await f(); estado[nombre] = { ok: Date.now(), nota }; console.log('OK   ', nombre, nota || ''); }
  catch (x) { estado[nombre] = { ...e, error: x.message, fallo: Date.now() }; console.log('FALLO', nombre, x.message); }
}
let rutas;
const cargarRutas = () => { const j = leer('ruta.json'); if (!j) throw new Error('aún no hay ruta'); return rutas ||= { ida: new N.Ruta(j.ida), vuelta: new N.Ruta(j.vuelta) }; };

await paso('ruta', 24 * 30, async () => {
  const pedir = async (a, b) => {
    let r = N.rutaDesdeOsrm(await bajar(N.urlRuta(a, b)));
    if (new N.Ruta(r).proyectar(N.MANZANARES).dist > 10) r = N.rutaDesdeOsrm(await bajar(N.urlRuta(a, b, N.MANZANARES)));
    return r;
  };
  const ida = await pedir(N.ORIGEN, N.DESTINO); await espera(1200);
  guardar('ruta.json', { ida, vuelta: await pedir(N.DESTINO, N.ORIGEN) }); rutas = null;
  return `${Math.round(cargarRutas().ida.total)} km`;
});
await paso('lugares', 24 * 6, async () => {
  const r = cargarRutas(), pts = []; for (let k = 0; k <= r.ida.total; k += 2) pts.push(r.ida.punto(k));
  const bruto = new Map();
  const overpass = async q => {
    for (let v = 0; v < 4; v++) for (const h of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
      try {
        const t = await bajar(h, { json: false, n: 1, s: 90, method: 'POST', body: new URLSearchParams({ data: `[out:json][timeout:60];${q}` }) });
        if (t[0] !== '{') throw new Error(t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(-250));
        const j = JSON.parse(t); if (j.remark) throw new Error(j.remark);
        for (const e of j.elements) bruto.set(e.type[0] + e.id, e); return j.elements;
      } catch (e) { console.log('  ', new URL(h).host, e.message); await espera(3000 + v * 8000); }
    }
    throw new Error('Overpass no responde');
  };
  const trozos = (l, n) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));
  // Rectángulos de 20 km de ruta: mucho más ligero para el servidor que buscar a lo largo de una línea.
  const cajas = trozos(pts, 10).map(t => { const la = t.map(p => p.la), lo = t.map(p => p.lo); return `nwr[amenity=fuel](${(Math.min(...la) - .035).toFixed(3)},${(Math.min(...lo) - .045).toFixed(3)},${(Math.max(...la) + .035).toFixed(3)},${(Math.max(...lo) + .045).toFixed(3)});`; });
  let gas = [];
  for (const c of trozos(cajas, 8)) { gas.push(...await overpass(`(${c.join('')});out center tags;`)); await espera(2000); }
  const pos = e => ({ la: e.lat ?? e.center?.lat, lo: e.lon ?? e.center?.lon });
  const cerca = new Set(N.cercaDeRuta(gas.map(e => ({ ...pos(e), k: e.type[0] + e.id })), Object.values(r)).map(e => e.k));
  for (const k of [...bruto.keys()]) if (!cerca.has(k)) bruto.delete(k);
  gas = [...bruto.values()]; console.log('  ', gas.length, 'gasolineras cerca de la ruta');
  for (const t of trozos(gas, 60)) { await overpass(`(${t.map(e => { const p = pos(e); return `nwr[amenity~"^(toilets|cafe|restaurant|bar|fast_food|pub)$"](around:130,${p.la.toFixed(5)},${p.lo.toFixed(5)});`; }).join('')});out center tags;`); await espera(2000); }
  const todo = [...bruto].map(([id, e]) => ({ id, la: e.lat ?? e.center?.lat, lo: e.lon ?? e.center?.lon, t: e.tags || {} })).filter(e => e.la);
  const fuel = todo.filter(e => e.t.amenity === 'fuel'), resto = todo.filter(e => e.t.amenity !== 'fuel');
  const lug = fuel.map(f => {
    const c = resto.map(x => ({ ...x, m: Math.round(N.km(x, f) * 1000) })).filter(x => x.m <= 130).sort((a, b) => a.m - b.m);
    const bar = c.find(x => x.t.amenity !== 'toilets'), wc = c.find(x => x.t.amenity === 'toilets' && x.t.access !== 'private');
    return {
      id: f.id, la: f.la, lo: f.lo, marca: f.t.brand || f.t.name || '',
      bar: bar ? { n: bar.t.name || '', m: bar.m } : /yes/.test(f.t.cafe || f.t.restaurant || f.t.bar || '') ? { n: '', m: 0 } : null,
      wc: f.t.toilets === 'yes' || wc ? true : f.t.toilets === 'no' ? false : null,
      cc: [f, ...c].some(x => /^(yes|room|limited)$/.test(x.t.changing_table || '')), tienda: !!f.t.shop && f.t.shop !== 'no',
    };
  });
  // Desvío real por carretera: ir de 12 km antes a 12 km después, con y sin la parada. La mitad del extra es la distancia a la vía.
  const previo = new Map(leer('lugares.json', { l: [] }).l.map(x => [x.id, x]));
  for (const s of ['ida', 'vuelta']) {
    const falta = [];
    for (const x of lug) {
      const v = previo.get(x.id);
      if (v?.d?.[s] != null && N.km(v, x) < 0.05) { (x.d ||= {})[s] = v.d[s]; continue; }
      const q = r[s].proyectar(x); if (q.dist <= N.MAX_DESVIO) falta.push({ x, a: r[s].punto(q.km - 12), b: r[s].punto(q.km + 12) });
    }
    for (let i = 0; i < falta.length; i += 25) {
      const g = falta.slice(i, i + 25), n = g.length, idx = (a, b) => Array.from({ length: b - a }, (_, k) => a + k).join(';');
      const c = [...g.map(z => z.a), ...g.map(z => z.x), ...g.map(z => z.b)].map(p => `${p.lo.toFixed(5)},${p.la.toFixed(5)}`).join(';');
      try {
        const D = (await bajar(`${N.OSRM}/table/v1/driving/${c}?annotations=distance&sources=${idx(0, 2 * n)}&destinations=${idx(n, 3 * n)}`)).distances;
        g.forEach((z, k) => { const as = D[k][k], sb = D[n + k][n + k], ab = D[k][n + k]; if ([as, sb, ab].every(Number.isFinite)) (z.x.d ||= {})[s] = +(Math.max(0, as + sb - ab) / 2000).toFixed(2); });
      } catch (e) { console.log('   desvíos', e.message); }
      await espera(1500);
    }
  }
  guardar('lugares.json', { ts: Date.now(), l: lug });
  return `${lug.length} lugares, ${lug.filter(x => x.bar).length} con bar, ${lug.filter(x => x.d).length} con desvío medido`;
});
const DGT = ['https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml', 'https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml', 'https://infocar.dgt.es/datex2/v3/dgt/SituationPublication/incidencias.xml'];
const SCT = ['http://www.gencat.cat/transit/opendata/incidenciesGML.xml'];
for (const [nombre, urls] of [['dgt', DGT], ['sct', SCT]]) await paso(nombre, 0, async () => {
  const err = []; for (const u of urls) try {
    const x = await bajar(u, { json: false, n: 2 }), l = nombre === 'sct' ? N.leerSct(x) : N.leerDatex(x, nombre), r = cargarRutas();
    const c = l.filter(i => i.pts.some(p => r.ida.proyectar(p).dist < 0.5 || r.vuelta.proyectar(p).dist < 0.5));
    guardar(`trafico-${nombre}.json`, { ts: N.fechaDatex(x) || Date.now(), l: c }); return `${c.length} en ruta de ${l.length}`;
  } catch (e) { err.push(`${u.split('/').pop()} ${e.message}`); }
  throw new Error(err.join(' | '));
});
guardar('estado.json', estado);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '| Dato | Última vez bien | Detalle |\n|---|---|---|\n' + Object.entries(estado).map(([k, v]) => `| ${k} | ${v.ok ? new Date(v.ok).toISOString() : 'nunca'} | ${v.error ? 'FALLO: ' + v.error : v.nota || ''} |`).join('\n') + '\n');
