import test from 'node:test'; import assert from 'node:assert/strict'; import * as N from '../web/nucleo.js';
const cod = pts => { let a = 0, b = 0, s = ''; const e = v => { v = v < 0 ? ~(v << 1) : v << 1; let r = ''; while (v >= 32) { r += String.fromCharCode((32 | v & 31) + 63); v >>= 5; } return r + String.fromCharCode(v + 63); }; for (const [x, y] of pts) { const p = Math.round(x * 1e5), q = Math.round(y * 1e5); s += e(p - a) + e(q - b); a = p; b = q; } return s; };
const recta = new N.Ruta({ g: cod([[40, 0], [40.5, 0], [41, 0]]), lim: [[0, 120], [1, 80]] });
test('límites a partir de OSRM', () => { for (const [ms, l] of [[26.7, 120], [25, 120], [11.1, 50], [22.2, 100], [17.8, 80], [6.7, 30]]) assert.equal(N.limiteDesdeOsrm(ms), l); });
test('proyección, límite y tramo', () => {
  assert.ok(Math.abs(recta.total - 111.2) < .3); const q = recta.proyectar({ la: 40.25, lo: 0.02 });
  assert.ok(Math.abs(q.km - 27.8) < .2 && Math.abs(q.dist - 1.7) < .1); assert.equal(recta.limite(80), 80);
  const a = recta.tramo(0, 50), b = recta.tramo(50, recta.total), t = recta.tramo(0, recta.total); assert.ok(Math.abs(a.min + b.min - t.min) < 1e-6 && Math.abs(a.litros + b.litros - t.litros) < 1e-6);
});
test('horarios', () => {
  const lun = h => new Date(`2026-12-21T${h}:00+01:00`), dom = h => new Date(`2026-12-20T${h}:00+01:00`);
  assert.equal(N.abierta('L-D: 24H', lun('03:00')), true); assert.equal(N.abierta('L-V: 06:00-22:00; S: 07:00-14:00', lun('23:00')), false);
  assert.equal(N.abierta('L-V: 06:00-22:00', dom('12:00')), false); assert.equal(N.abierta('L-D: 06:00-02:00', lun('01:00')), true);
  assert.equal(N.abierta('L-D: 06:00-22:00', lun('21:59')), true); assert.equal(N.abierta('', lun('01:00')), null);
});
test('marcas', () => { assert.equal(N.tipoMarca('REPSOL'), 'grande'); assert.equal(N.tipoMarca('CEPSA-MOEVE'), 'grande'); assert.equal(N.tipoMarca('PLENERGY'), 'auto'); assert.equal(N.tipoMarca('PETROMIRALLES'), 'normal'); assert.equal(N.tipoMarca('bonÀrea'), 'auto'); });
test('fusión y nivel', () => {
  const p = [{ id: '1', marca: 'BUENA', la: 40.2, lo: .01, eur: 1.4, hor: '' }, { id: '2', marca: 'LEJOS', la: 40.3, lo: .02, eur: 1.3 }, { id: '3', marca: 'PLENERGY', la: 40.4, lo: .005, eur: 1.3 }];
  const l = [{ la: 40.2, lo: .0101, bar: { n: 'Bar', m: 20 }, wc: null, d: { ida: 1.1 } }, { la: 40.3, lo: .02, bar: null, wc: null, d: { ida: 4.2 } }];
  const f = N.fusionar(p, l, recta, 'ida'); assert.deepEqual(f.map(x => x.id), ['1', '3']); assert.deepEqual(f.map(N.nivel), [3, 1]); assert.equal(f[0].desvio, 1.1);
});
const v3 = (extra = '') => `<d2:payload xmlns:sit="s"><sit:situation id="S1"><sit:situationRecord xsi:type="sit:GenericSituationRecord" id="R1" version="1"><sit:validity><com:validityStatus>active</com:validityStatus><com:validityTimeSpecification><com:overallStartTime>2026-12-22T07:00:00.000+01:00</com:overallStartTime>${extra}</com:validityTimeSpecification></sit:validity><sit:cause><sit:causeType>accident</sit:causeType></sit:cause><sit:locationReference xsi:type="loc:SingleRoadLinearLocation"><loc:roadName>A-4</loc:roadName><loc:from><loc:latitude>40.20</loc:latitude><loc:longitude>0.001</loc:longitude></loc:from><loc:to><loc:latitude>40.25</loc:latitude><loc:longitude>0.001</loc:longitude></loc:to></sit:locationReference></sit:situationRecord></sit:situation></d2:payload>`;
const v1 = `<_0:d2LogicalModel xmlns:_0="x"><_0:situation id="A"><_0:situationRecord xsi:type="_0:MaintenanceWorks" id="B"><_0:roadNumber>AP-7</_0:roadNumber><_0:latitude>40.6</_0:latitude><_0:longitude>0.0</_0:longitude></_0:situationRecord></_0:situation></_0:d2LogicalModel>`;
test('tráfico DATEX v3 y v1', () => {
  const t = Date.parse('2026-12-22T09:00:00+01:00'), a = N.leerDatex(v3(), 'dgt', t); assert.equal(a[0].que, 'Accidente'); assert.equal(a[0].via, 'A-4');
  const r = N.incidenciasEnRuta(a, recta, 'ida'); assert.equal(r.length, 1); assert.ok(Math.abs(r[0].hasta - r[0].km - 5.6) < .2);
  assert.equal(N.leerDatex(v3('<com:overallEndTime>2026-12-22T08:00:00+01:00</com:overallEndTime>'), 'dgt', t).length, 0);
  const b = N.leerDatex(v1, 'sct', t); assert.equal(b[0].que, 'Obras'); assert.equal(b[0].via, 'AP-7'); assert.throws(() => N.leerDatex('<html>403</html>', 'x'));
});
test('sentido de las incidencias', () => {
  const t = Date.parse('2026-12-22T09:00:00+01:00'), con = r => N.incidenciasEnRuta(N.leerDatex(v3().replace('<loc:from>', `<loc:tpegDirection>${r}</loc:tpegDirection><loc:from>`), 'dgt', t), recta, 'ida');
  assert.equal(con('northBound')[0].seguro, true); assert.equal(con('southWestBound').length, 0); assert.equal(con('eastBound')[0].seguro, null);
});
test('GML del SCT', () => {
  const f = (c, s, n) => `<gml:featureMember><cite:mct2_v_afectacions_data fid="x"><cite:geom><gml:Point><gml:coordinates xmlns:gml="g" decimal=".">0.001,40.2</gml:coordinates></gml:Point></cite:geom><cite:identificador>1</cite:identificador><cite:carretera>${c}</cite:carretera><cite:causa>Circulació</cite:causa><cite:cap_a>TARRAGONA</cite:cap_a><cite:data>Tue, 22 Dec 2026 13:32:27 GMT</cite:data><cite:nivell>${n}</cite:nivell><cite:sentit>${s}</cite:sentit><cite:descripcio>Circulació amb retencions</cite:descripcio><cite:descripcio_tipus>Retenció</cite:descripcio_tipus></cite:mct2_v_afectacions_data></gml:featureMember>`;
  const l = N.leerSct(`<wfs:FeatureCollection>${f('AP-7', 'Creixent', 3)}${f('A-2', 'Decreixent', 2)}</wfs:FeatureCollection>`);
  assert.deepEqual(l.map(i => [i.que, i.via, i.sentido]), [['Retención', 'AP-7', 'ida'], ['Tráfico intenso', 'A-2', null]]); assert.equal(N.incidenciasEnRuta(l, recta, 'vuelta').length, 1);
});
test('un bar lejano no confirma la parada, ni el baño en autoservicio', () => {
  const g = (marca, m) => N.nivel(N.fusionar([{ id: '1', marca, la: 40.2, lo: 0, eur: 1.4 }], [{ la: 40.2, lo: 0, bar: { n: '', m }, wc: null, d: { ida: 1 } }], recta, 'ida')[0]);
  assert.equal(g('AVIA', 30), 3); assert.equal(g('AVIA', 120), 2); assert.equal(g('BALLENOIL', 30), 2); assert.equal(g('BALLENOIL', 120), 1);
});
