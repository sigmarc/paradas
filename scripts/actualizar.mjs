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
// Solo para medir el desvío de gasolineras que no estén en OpenStreetMap; los precios los pide la app.
await paso('precios', 24 * 6, async () => {
  const r = Object.values(cargarRutas()); let l = [];
  for (const p of N.PROVINCIAS) l.push(...N.cercaDeRuta(N.leerMinisterio(await bajar(N.MINISTERIO + p + '/1', { headers: { Accept: 'application/json' }, n: 2 })), r));
  if (l.length < 50) throw new Error('muy pocas gasolineras: ' + l.length);
  guardar('precios.json', { ts: Date.now(), l }); return l.length + ' gasolineras';
});
await paso('lugares', 24 * 6, async () => {
  const r = cargarRutas(), pts = []; for (let k = 0; k <= r.ida.total; k += 2) pts.push(r.ida.punto(k));
  const bruto = new Map(), TROZO = 45;
  for (let i = 0; i < pts.length - 1; i += TROZO - 1) {
    const linea = pts.slice(i, i + TROZO).map(p => `${p.la.toFixed(4)},${p.lo.toFixed(4)}`).join(',');
    const q = `[out:json][timeout:120];nwr[amenity=fuel](around:3300,${linea})->.f;.f out center tags;nwr[amenity~"^(toilets|cafe|restaurant|bar|fast_food|pub)$"](around.f:130);out center tags;`;
    let j; for (const h of ['https://overpass-api.de', 'https://overpass.private.coffee']) {
      try { j = await bajar(h + '/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }), s: 150, n: 2 }); if (j.remark) throw new Error(j.remark); break; } catch (e) { j = null; console.log('  ', e.message); }
    }
    if (!j) throw new Error('Overpass no responde');
    for (const e of j.elements) bruto.set(e.type[0] + e.id, e); await espera(3000);
  }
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
  for (const m of leer('precios.json', { l: [] }).l) if (!lug.some(x => N.km(x, m) < 0.15)) lug.push({ id: 'm' + m.id, la: m.la, lo: m.lo, marca: m.marca });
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
guardar('estado.json', estado);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '| Dato | Última vez bien | Detalle |\n|---|---|---|\n' + Object.entries(estado).map(([k, v]) => `| ${k} | ${v.ok ? new Date(v.ok).toISOString() : 'nunca'} | ${v.error ? 'FALLO: ' + v.error : v.nota || ''} |`).join('\n') + '\n');
