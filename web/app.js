import * as L from './vendor/leaflet.js';
import * as N from './nucleo.js';
const $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const mem = { get(k, d) { try { return JSON.parse(localStorage.getItem('paradas.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('paradas.' + k, JSON.stringify(v)); } catch {} } };
const eur = (n, d = 3) => n.toFixed(d).replace('.', ',') + ' €', dec = (n, d = 1) => n.toFixed(d).replace('.', ',');
const dur = m => { m = Math.max(0, Math.round(m)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const hora = t => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
const titulo = s => String(s || '').toLowerCase().replace(/(^|[\s(\-/.])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

// GitHub Actions deja los datos en la rama "datos"; junto a la app va una copia de reserva.
const gh = location.hostname.match(/^(.+)\.github\.io$/);
const RAMA = gh ? `https://raw.githubusercontent.com/${gh[1]}/${location.pathname.split('/')[1]}/datos/` : './datos/';
const dato = f => json(RAMA + f).catch(() => json('./datos/' + f));

const aj = Object.assign({ aviso: 10, voz: true, factor: 1, deposito: 61, siesta: 90, reserva: 7, tema: 'auto', tomtom: '', grandes: false, soloAptas: true, precio: 'media', soloFav: false }, mem.get('ajustes', {}));
const st = Object.assign({ sentido: 'ida', km: 0, litros: aj.deposito, bebe: null, salida: null, descanso: null }, mem.get('viaje', {}));
let mis = mem.get('mis', {});
let modo = 'plan', rutas, ruta, lugares = [], precios = null, est = [], incid = [], trafBruto = [], trafTs = null, desfase = 0, seguir = false, lejosRuta = 0, gps = null, sim = null, bloqueo = null, pest = 'paradas', error = '';
const avisadas = new Set();
let corte = null;
const ahora = () => Date.now() + desfase;
const guarda = () => { if (modo !== 'sim') mem.set('viaje', st); };

// ---------- Mapa ----------
const mapa = L.map('mapa', { zoomControl: false, attributionControl: false }).setView([39.7, -1.4], 7);
L.control.attribution({ position: 'topleft', prefix: false }).addTo(mapa);
document.querySelector('.leaflet-top.leaflet-left').style.cssText = 'top:auto;bottom:var(--alto,200px)';
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'teselas', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(mapa);
const capaRuta = L.layerGroup().addTo(mapa), capaGas = L.layerGroup().addTo(mapa), capaInc = L.layerGroup().addTo(mapa);
const icono = (cls, html) => L.divIcon({ className: cls, html: `<i>${html}</i>`, iconSize: [40, 40] });
const yo = L.marker([N.ORIGEN.la, N.ORIGEN.lo], { icon: icono('yo quieto', ''), zIndexOffset: 2000, interactive: false }).addTo(mapa);
let hecha, flujo;
const zoomClase = () => $('#mapa').classList.toggle('lejos', mapa.getZoom() < 11); mapa.on('zoomend', zoomClase); zoomClase();
mapa.on('dragstart', () => { seguir = false; pintaBotones(); });
function pintaTomtom() {
  flujo?.remove(); flujo = null;
  if (aj.tomtom) flujo = L.tileLayer(`https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(aj.tomtom)}`, { opacity: .75, attribution: '© TomTom' }).addTo(mapa);
}
function verRuta() {
  if (!ruta) return; seguir = false; pintaBotones();
  const ancho = matchMedia('(orientation:landscape) and (min-width:700px)').matches;
  mapa.fitBounds(L.latLngBounds(ruta.p.map(p => [p.la, p.lo])), ancho ? { paddingTopLeft: [395, 30], paddingBottomRight: [70, 30] } : { paddingTopLeft: [20, 80], paddingBottomRight: [30, Math.min($('#panel').offsetHeight, innerHeight * .5) + 10] });
}
// Con una parada a la vista, el zoom se abre lo justo para que se vea parpadear.
function zoomViaje() { const p = delante(aj.aviso).find(sirve), d = p ? p.km - st.km : 0; return !p ? 12 : d > 12 ? 10 : d > 5 ? 11 : d > 2 ? 12 : 13; }
function centrar() {
  if (!ruta) return;
  const q = L.latLng(yo.getLatLng()), z = modo === 'plan' ? Math.max(mapa.getZoom(), 12) : zoomViaje(), ancho = matchMedia('(orientation:landscape) and (min-width:700px)').matches;
  const off = ancho ? [-185, 0] : [0, Math.min($('#panel').offsetHeight, innerHeight * .6) / 2 - 20];
  mapa.setView(mapa.unproject(mapa.project(q, z).add(off), z), z, { animate: modo !== 'sim' });
}
function pintaRuta() {
  capaRuta.clearLayers(); const p = ruta.p.map(q => [q.la, q.lo]);
  L.polyline(p, { color: '#fff', weight: 9, opacity: .9, interactive: false }).addTo(capaRuta);
  L.polyline(p, { color: '#0b4aa2', weight: 5, interactive: false }).addTo(capaRuta);
  hecha = L.polyline([], { color: '#8593a3', weight: 5, interactive: false }).addTo(capaRuta);
}

// ---------- Datos ----------
async function json(u, s = 20) { const r = await fetch(u, { signal: AbortSignal.timeout(s * 1000) }); if (!r.ok) throw new Error(r.status); return r.json(); }
async function cargarRuta() {
  let j = mem.get('ruta', null);
  if (j) usarRuta(j);
  try { j = await dato('ruta.json'); } catch {
    if (!j) { const [ida, vuelta] = await Promise.all([[N.ORIGEN, N.DESTINO], [N.DESTINO, N.ORIGEN]].map(([a, b]) => json(N.urlRuta(a, b), 40).then(N.rutaDesdeOsrm))); j = { ida, vuelta }; }
  }
  if (JSON.stringify(j) !== JSON.stringify(mem.get('ruta', null)) || !rutas) { mem.set('ruta', j); usarRuta(j); }
}
function usarRuta(j) { rutas = { ida: new N.Ruta(j.ida), vuelta: new N.Ruta(j.vuelta) }; ruta = rutas[st.sentido]; st.km = Math.min(st.km, ruta.total); pintaRuta(); }
async function cargarPrecios() {
  // Directo del Ministerio desde el móvil; si no se puede, los últimos guardados.
  precios = mem.get('precios', null); if (precios) recalcular();
  try {
    const r = await Promise.all(N.PROVINCIAS.map(p => json(N.MINISTERIO + p + '/1', 25)));
    const l = N.cercaDeRuta(r.flatMap(N.leerMinisterio), Object.values(rutas)); if (!l.length) throw 0;
    precios = { ts: Date.now(), l }; mem.set('precios', precios); if (error.startsWith('Sin precios')) error = ''; return recalcular();
  } catch {}
}
async function cargarLugares() { try { lugares = (await dato('lugares.json')).l; mem.set('lugares', lugares); } catch { lugares = mem.get('lugares', []); } recalcular(); }
async function cargarTrafico() {
  const r = await Promise.allSettled(['dgt', 'sct'].map(f => json(`${RAMA}trafico-${f}.json?${Math.floor(Date.now() / 12e4)}`)));
  const ok = r.filter(x => x.status === 'fulfilled').map(x => x.value);
  if (ok.length) { trafTs = { ts: Math.min(...ok.map(x => x.ts)), falta: ok.length < 2 ? (r[0].status === 'rejected' ? 'de fuera de Cataluña' : 'de Cataluña') : '' }; trafBruto = ok.flatMap(x => x.l); incid = N.incidenciasEnRuta(trafBruto, ruta, st.sentido); }
  pintaIncid(); pinta();
}
function recalcular() { if (!ruta || !precios && !lugares.length) return; calcular(); pintaGas(); pinta(); }
function calcular() {
  // Sin precios todavía: se muestran las gasolineras de OpenStreetMap, sin precio.
  const base = precios?.l.length ? precios.l : lugares.map(l => ({ id: 'o' + l.id, marca: l.marca || 'Gasolinera', dir: '', loc: '', hor: '', la: l.la, lo: l.lo, eur: null }));
  est = N.fusionar(base, lugares, ruta, st.sentido).map(e => { const m = mio(e); const x = { ...e, ...Object.fromEntries(['bar', 'bano'].filter(k => m[k]).map(k => [k, m[k]])), mio: m, cambiador: m.cambiador === 'si' || (e.cambiador && m.cambiador !== 'no') }; x.n = N.nivel(x); return x; });
  // Cortes de precio respecto a todas las gasolineras de la ruta: un tercio más barato y mitad más barata.
  const p = est.map(e => e.eur).filter(Boolean).sort((a, b) => a - b);
  corte = p.length ? { barata: p[Math.floor(p.length / 3)], media: p[Math.floor(p.length / 2)] } : null;
  for (const e of est) e.barata = !!corte && !!e.eur && e.eur <= corte.barata;
}
// Las correcciones valen aunque la gasolinera cambie de identificador (Ministerio u OpenStreetMap).
function mio(e) { return mis[e.id] || Object.values(mis).find(m => m.la && N.km(m, e) < .1) || {}; }
const cara = e => !!corte && !!e.eur && aj.precio !== 'todas' && e.eur > corte[aj.precio];
const posibles = () => est.filter(e => !e.mio.oculta && (e.mio.fav || aj.grandes || e.tipo !== 'grande'));
// Las favoritas se muestran siempre, sea cual sea su precio.
const visibles = () => posibles().filter(e => e.mio.fav || !aj.soloFav && !cara(e));

// ---------- Cálculos ----------
const llegada = k => ahora() + ruta.tramo(st.km, k).min * 6e4;
function delante(max = Infinity, lista = visibles()) {
  return lista.filter(e => e.km > st.km + .3 && e.km - st.km <= max).map(e => { const min = ruta.tramo(st.km, e.km).min + e.desvio / 50 * 60; return { ...e, min, ab: N.abierta(e.hor, new Date(ahora() + min * 6e4)) }; });
}
const sirve = e => (e.n === 3 || e.mio.fav) && e.ab !== false;
const media = () => { const l = est.map(e => e.eur).filter(Boolean); return l.length ? l.reduce((a, b) => a + b) / l.length : 0; };
function mover(k) {
  k = Math.max(0, Math.min(ruta.total, k));
  if (k > st.km) st.litros = Math.max(0, st.litros - ruta.tramo(st.km, k, aj.factor).litros);
  else if (st.km - k < .3) return; // el GPS baila unos metros: retroceder y avanzar no debe gastar gasolina
  st.km = k; guarda();
}

// ---------- Avisos ----------
function decir(t) { if (!aj.voz || !('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance(t); u.lang = 'es-ES'; speechSynthesis.speak(u); }
function avisos() {
  if (modo === 'plan') return;
  const c = delante(aj.aviso).filter(sirve);
  for (const m of marcas) m.el?.classList.toggle('cerca', c.some(e => e.id === m.id));
  const nueva = c.find(e => !avisadas.has(st.sentido + e.id));
  if (nueva) {
    c.forEach(e => avisadas.add(st.sentido + e.id));
    navigator.vibrate?.([200, 100, 200]);
    decir(`A ${Math.round(nueva.km - st.km)} kilómetros, ${nueva.marca}, ${nueva.mio.fav ? 'una de tus favoritas' : 'con baño y bar'}. ${nueva.eur ? `Gasolina a ${dec(nueva.eur, 2)} euros.` : ''}`);
  }
}

// ---------- Pintar ----------
let marcas = [];
function pintaGas() {
  capaGas.clearLayers(); marcas = [];
  for (const e of visibles()) {
    if (aj.soloAptas && e.n === 1 && !e.mio.fav) continue;
    const m = L.marker([e.la, e.lo], { icon: icono(`gas n${e.mio.fav ? 3 : e.n}${e.barata ? ' barata' : ''}${e.mio.fav ? ' fav' : ''}`, (e.mio.fav ? '★ ' : '') + (e.eur ? dec(e.eur, 2) : '?')), zIndexOffset: e.mio.fav ? 1000 : e.n * 300, title: e.marca, alt: e.marca }).on('click', () => ficha(e.id)).addTo(capaGas);
    marcas.push({ id: e.id, km: e.km, get el() { return m.getElement(); } });
  }
}
function pintaIncid() { capaInc.clearLayers(); for (const i of incid) L.marker([i.la, i.lo], { icon: icono(`aviso g${i.g}`, ''), zIndexOffset: 1200, title: i.que }).on('click', () => { pest = 'trafico'; abrir(true); }).addTo(capaInc); }
const serv = e => [e.bano === 'si' ? 'baño' : e.bano === 'prob' ? 'baño (por el bar)' : e.bano === 'no' ? 'sin baño' : 'baño sin confirmar', e.bar === 'si' ? 'bar' : e.barInfo && !e.mio.bar ? `bar cercano a ${e.barInfo.m} m` : e.bar === 'no' ? 'sin bar' : 'bar sin confirmar', e.cambiador ? 'cambiador' : ''].filter(Boolean).join(', ');
const fila = (e, et = '') => `<button class="parada n${e.mio.fav ? 3 : e.n}${e.barata ? ' barata' : ''}" data-id="${esc(e.id)}"><span class="totem">${e.eur ? dec(e.eur, 3) : '?'}</span><span class="nom">${e.mio.fav ? '★ ' : ''}${esc([e.marca, e.loc].filter(Boolean).map(titulo).join(', '))}</span><span class="en">${dur(e.min)}</span><span class="sub">${et ? `<span class="eti">${et}</span> ` : ''}${Math.round(e.km - st.km)} km, desvío ${dec(e.desvio)} km, ${serv(e)}${e.ab === false ? ', <b>cerrada a esa hora</b>' : ''}</span></button>`;
const cifra = (v, u, t, mal) => `<div class="cifra ${mal ? 'mal' : ''}"><b>${v}${u ? ` <small>${u}</small>` : ''}</b><span>${t}</span></div>`;
function pinta() {
  $('#ruta-txt').textContent = st.sentido === 'ida' ? 'Terrassa → Córdoba' : 'Córdoba → Terrassa';
  document.documentElement.dataset.tema = aj.tema === 'auto' ? (matchMedia('(prefers-color-scheme:dark)').matches ? 'oscuro' : 'claro') : aj.tema;
  if (!ruta) { $('#estado').textContent = error || 'Cargando la ruta…'; return; }
  const q = ruta.punto(st.km), T = ruta.tramo(st.km, ruta.total, aj.factor), ahoraL = N.consumo(N.velocidad(ruta.limite(st.km))) * aj.factor;
  const mediaL = T.litros / Math.max(1, ruta.total - st.km) * 100 || ahoraL, auton = Math.max(0, st.litros - aj.reserva) / mediaL * 100;
  yo.setLatLng(gps && modo === 'gps' && lejosRuta > .3 ? [gps.la, gps.lo] : [q.la, q.lo]); yo.getElement()?.classList.toggle('quieto', modo === 'plan');
  hecha?.setLatLngs([...ruta.p.slice(0, ruta.indice(st.km) + 1), q].map(p => [p.la, p.lo]));
  $('#cifras').innerHTML = cifra(Math.round(ruta.total - st.km), 'km', 'restantes') + cifra(hora(llegada(ruta.total)), '', 'llegada') + cifra(Math.round(auton), 'km', 'autonomía', auton < 80) + cifra(dec(ahoraL), 'l/100', `límite ${ruta.limite(st.km)}`);
  const d = delante(), b = st.bebe; let h = '', p, rot;
  const buenas = d.filter(sirve);
  if (b?.duerme) {
    const fin = b.desde + aj.siesta * 6e4; p = buenas.find(e => ahora() + e.min * 6e4 >= fin - 5 * 6e4) || buenas.at(-1);
    rot = `Duerme desde hace ${dur((ahora() - b.desde) / 6e4)}. Parada prevista al despertar:`;
  } else { p = buenas[0]; rot = p?.mio.fav ? 'Próxima parada, de tus favoritas:' : 'Próxima parada con baño y bar:'; }
  let antes = ''; const o = delante(Infinity, posibles()).find(e => e.n >= 2 && e.ab !== false && e.id !== p?.id), que = o && [cara(o) && 'más cara', o.n === 2 && 'servicios sin confirmar'].filter(Boolean).join(' y ');
  if (o && !p) { p = o; rot = `Próxima parada${que ? ', ' + que : ''}:`; }
  else if (o && !b?.duerme && p.min > 45 && o.min < p.min - 15) antes = `<p class="rot" style="margin-top:8px">Antes${que ? `, ${que}` : ''}:</p>${fila(o)}`;
  h = p ? `<p class="rot">${rot}</p>${fila(p)}${antes}` : `<p class="rot">${!precios ? 'Cargando gasolineras…' : est.length ? 'No quedan paradas de este tipo en la ruta.' : 'No hay precios disponibles ahora mismo.'}</p>`;
  $('#proxima').innerHTML = h;
  $('#b-viaje').textContent = modo === 'plan' ? 'Iniciar viaje' : modo === 'sim' ? 'Parar simulación' : 'Terminar viaje';
  $('#b-bebe').textContent = b?.duerme ? 'Se ha despertado' : 'Se ha dormido';
  const av = [];
  if (modo === 'sim') av.push('Simulación'); if (error) av.push(error);
  if (modo === 'gps') { if (!gps) av.push('Buscando señal GPS…'); else if (lejosRuta > 5) av.push(`Estás a ${Math.round(lejosRuta)} km de la ruta`); else if (Date.now() - gps.ts > 6e4) av.push('Sin señal GPS'); }
  const gi = incid.find(i => i.hasta > st.km && i.km - st.km < 150 && i.g >= 2); if (gi) av.push(`${gi.que} ${gi.via ? 'en ' + esc(gi.via) + ' ' : ''}a ${Math.max(0, Math.round(gi.km - st.km))} km`);
  $('#estado').innerHTML = av.join('<br>');
  if (seguir) centrar();
  for (const m of marcas) m.el?.classList.toggle('pasada', m.km < st.km - .5);
  avisos(); if (!$('#detalle').hidden && !$('#contenido').contains(document.activeElement?.closest('input,select'))) pintaDetalle();
  document.documentElement.style.setProperty('--alto', $('#panel').offsetHeight + 4 + 'px');
}
function pintaBotones() { $('#b-centro').classList.toggle('on', seguir); }
function pintaDetalle() {
  document.querySelectorAll('#pestanas button').forEach(b => b.setAttribute('aria-selected', b.dataset.p === pest));
  const c = $('#contenido');
  if (pest === 'paradas') {
    let l = delante(); const buenas = l.filter(sirve).slice(0, 6), barata = buenas.length > 1 && buenas.every(e => e.eur) ? buenas.reduce((a, b) => b.eur < a.eur ? b : a).id : null, cerca = l.find(sirve)?.id;
    l = l.filter(e => aj.soloAptas ? e.n === 3 || e.mio.fav : true).slice(0, 40);
    c.innerHTML = `<div class="filtros"><button data-f="1" aria-pressed="${aj.soloAptas}">Con baño y bar</button><button data-f="0" aria-pressed="${!aj.soloAptas}">Todas</button><button data-f="g" aria-pressed="${aj.grandes}">Grandes marcas</button><button data-f="v" aria-pressed="${aj.soloFav}">★ Favoritas</button></div><label class="campo" style="margin:8px 0 4px">Precio<select id="precio">${[['media', 'Descartar las caras'], ['barata', 'Solo las más baratas'], ['todas', 'Cualquier precio']].map(([v, t]) => `<option value="${v}" ${aj.precio === v ? 'selected' : ''}>${t}${corte && v !== 'todas' ? ` (hasta ${eur(corte[v])})` : ''}</option>`).join('')}</select></label>` + (l.map(e => fila(e, e.id === barata ? 'La más barata de las próximas' : e.id === cerca ? 'La primera' : '')).join('') || `<p class="nota">${aj.soloFav ? 'No tienes favoritas por delante. Abre una gasolinera y pulsa la estrella.' : 'No hay ninguna por delante. Prueba con «Todas» o cambia el precio.'}</p>`) + (!precios?.l.length ? '<p class="nota"><b>El Ministerio no responde: no hay precios.</b> Se reintenta al volver a abrir la app.</p>' : `<p class="nota">Precios de gasolina 95 del Ministerio, ${new Date(precios.ts).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Servicios según OpenStreetMap.</p>`) + '<button class="sec" id="exportar" style="width:100%">Exportar estas paradas a Google Maps</button><p class="nota">Descarga un archivo KML con toda la ruta, ida y vuelta, y los filtros de arriba. Se importa en mymaps.google.com. Los precios quedan fijos a hoy.</p>';
  } else if (pest === 'trafico') {
    const l = incid.filter(i => i.hasta > st.km), v = trafTs && (Date.now() - trafTs.ts) / 6e4;
    c.innerHTML = (l.map(i => `<div class="inc"><b class="g${i.g}">${i.que}${i.via ? ' en ' + esc(i.via) : ''}</b><b>${Math.max(0, Math.round(i.km - st.km))} km</b><span>${i.hasta - i.km > 1 ? `Tramo de ${Math.round(i.hasta - i.km)} km. ` : ''}${esc(i.texto)}${i.desde ? ` Desde ${new Date(i.desde).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' })}.` : ''}${i.seguro ? '' : ' Puede ser en el sentido contrario.'}</span></div>`).join('') || (trafTs ? '<p>No hay incidencias publicadas en lo que queda de ruta.</p>' : '<p>No hay datos de tráfico disponibles. Consulta Google Maps o Waze.</p>'))
      + (trafTs ? `<p class="nota">DGT y Servei Català de Trànsit, hace ${dur(v)}.${v > 60 ? ' <b>Datos antiguos, no te fíes de ellos.</b>' : ''}${trafTs.falta ? ` Faltan los datos ${trafTs.falta}.` : ''}</p>` : '');
  } else {
    const T = ruta.tramo(st.km, ruta.total, aj.factor), m = media(), dat = (a, b) => `<div class="dato"><span>${a}</span><b>${b}</b></div>`;
    c.innerHTML = `<label class="campo">Gasolina en el depósito: ${Math.round(st.litros)} l de ${aj.deposito}<input type="range" id="dep" min="0" max="${aj.deposito}" value="${Math.round(st.litros)}"></label><button class="sec" id="lleno" style="width:100%">He llenado el depósito</button>`
      + (modo === 'plan' ? `<label class="campo">Salgo desde el kilómetro ${Math.round(st.km)}<input type="range" id="pos" min="0" max="${Math.floor(ruta.total)}" value="${Math.round(st.km)}"></label>` : '')
      + dat('Tiempo restante sin paradas', dur(T.min)) + dat('Gasolina que falta por gastar', dec(T.litros) + ' l') + (m ? dat('Coste restante, a precio medio', eur(T.litros * m, 2)) + dat('Precio medio en la ruta', eur(m)) : '') + dat('Consumo medio previsto', dec(T.litros / Math.max(1, ruta.total - st.km) * 100) + ' l/100 km') + (st.descanso ? dat('Desde la última parada', dur((ahora() - st.descanso) / 6e4)) : '')
      + `<a class="sec" style="margin-top:12px" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=${st.sentido === 'ida' ? 'Córdoba,España' : 'Terrassa,Barcelona'}">Seguir a ${st.sentido === 'ida' ? 'Córdoba' : 'Terrassa'} con Google Maps</a>`
      + '<button class="sec" id="parada" style="width:100%;margin-top:12px">Acabamos de parar</button><p class="nota">El consumo es una estimación para tu Rifter según el límite de cada tramo. Ajústalo en Ajustes con tu consumo real.</p>';
  }
}
function abrir(si) { $('#detalle').hidden = !si; $('#asa').setAttribute('aria-expanded', si); if (ruta) { if (si) pintaDetalle(); pinta(); } }

// ---------- Exportar a Google My Maps ----------
// Lo mismo que se ve con los filtros actuales, en toda la ruta y en los dos sentidos.
function paraExportar() {
  const m = new Map(), antes = [ruta, st.sentido, est];
  for (const s of ['ida', 'vuelta']) { ruta = rutas[s]; st.sentido = s; calcular(); for (const e of visibles()) if (e.mio.fav || !aj.soloAptas || e.n === 3) m.set(e.id, m.has(e.id) ? { ...m.get(e.id), sentidos: 'ida y vuelta' } : { ...e, sentidos: s }); }
  [ruta, st.sentido, est] = antes; calcular();
  return [...m.values()];
}
function exportar() {
  const l = paraExportar(); if (!l.length) return;
  const f = new Date(precios?.ts || Date.now()).toLocaleDateString('es-ES'), punto = e => {
    const estilo = e.mio.fav ? 'favorita' : e.barata ? 'barata' : 'normal';
    const d = [e.eur ? `Gasolina 95: ${eur(e.eur)} (${f})` : '', `Servicios: ${serv(e)}`, `Desvío: ${dec(e.desvio)} km`, `Sentido: ${e.sentidos}`, e.hor ? `Horario: ${e.hor}` : ''].filter(Boolean).join('\n');
    return `<Placemark><name>${esc(`${e.mio.fav ? '★ ' : ''}${titulo(e.marca)}${e.eur ? ' ' + dec(e.eur, 2) + ' €' : ''}`)}</name><description>${esc(d)}</description><styleUrl>#${estilo}</styleUrl><Point><coordinates>${e.lo},${e.la},0</coordinates></Point></Placemark>`;
  };
  // En KML los colores van como AABBGGRR.
  const estilos = [['favorita', 'ff1fd2ff'], ['barata', 'ff3e7a0b'], ['normal', 'ffa24a0b']].map(([n, c]) => `<Style id="${n}"><IconStyle><color>${c}</color><Icon><href>https://www.gstatic.com/mapspro/images/stock/503-wht-blank_maps.png</href></Icon></IconStyle></Style>`).join('');
  const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Paradas Terrassa-Córdoba ${f}</name>${estilos}${l.map(punto).join('')}</Document></kml>`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' })); a.download = 'Paradas_Terrassa_Cordoba.kml'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
}

// ---------- Ficha y ajustes ----------
function ficha(id) {
  const e = est.find(x => x.id === id); if (!e) return;
  const f = $('#ficha'), m = media(), ah = (m - e.eur) * 45, fin = st.sentido === 'ida' ? N.DESTINO : N.ORIGEN, ab = N.abierta(e.hor, new Date(e.km > st.km ? llegada(e.km) : ahora()));
  const tri = (k, t, v) => `<div class="triple"><span>${t}</span><div data-k="${k}">${[['si', 'Sí'], ['no', 'No'], ['', 'No sé']].map(([a, b]) => `<button data-v="${a}" aria-pressed="${(v || '') === a}">${b}</button>`).join('')}</div></div>`;
  f.innerHTML = `<div class="cab"><h2>${esc(titulo(e.marca))}</h2><button class="cerrar" aria-label="Cerrar">×</button></div>
  <p class="nota" style="margin-top:2px">${esc([e.dir, e.loc].filter(Boolean).map(titulo).join(', '))}</p>
  <button class="sec fav" id="fav" aria-pressed="${!!e.mio.fav}">${e.mio.fav ? '★ Es favorita' : '☆ Añadir a favoritas'}</button>
  <div class="dato"><span>Gasolina 95</span><b>${e.eur ? eur(e.eur) : 'sin precio ahora'}</b></div>
  ${e.eur ? `<div class="dato"><span>Llenando 45 l, frente a la media</span><b>${ah >= 0 ? 'ahorras ' : 'pagas de más '}${eur(Math.abs(ah), 2)}</b></div>` : ''}
  <div class="dato"><span>Desvío desde la vía</span><b>${dec(e.desvio)} km${e.aprox ? ' (aprox.)' : ''}</b></div>
  <div class="dato"><span>Servicios</span><b>${serv(e)}${e.barInfo?.n ? `: ${esc(e.barInfo.n)}` : ''}</b></div>
  <div class="dato"><span>Horario</span><b>${esc(e.hor || 'sin datos')}${ab === false ? '<br>Cerrada cuando llegues' : ''}</b></div>
  <div class="par"><a class="pri" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=${e.la},${e.lo}">Ir con Google Maps</a><a class="sec" target="_blank" rel="noopener" href="https://waze.com/ul?ll=${e.la},${e.lo}&navigate=yes">Ir con Waze</a></div>
  <p style="margin:12px 0 0"><a style="color:var(--enlace)" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.dir ? `gasolinera ${e.marca} ${e.dir} ${e.loc}` : `${e.la},${e.lo}`)}">Ver fotos y opiniones en Google Maps</a></p>
  <h3>¿La conoces? Corrige lo que falle</h3>${tri('bano', 'Baño', e.mio.bano)}${tri('bar', 'Bar', e.mio.bar)}${tri('cambiador', 'Cambiador', e.mio.cambiador)}
  <label class="si"><input type="checkbox" id="oculta" ${e.mio.oculta ? 'checked' : ''}>No volver a mostrarla</label>`;
  f.onclick = ev => {
    if (ev.target === f || ev.target.closest('.cerrar')) return f.close();
    const b = ev.target.closest('[data-v]'); let c = false;
    if (b) { const k = b.parentElement.dataset.k; mis[id] = { ...e.mio, la: e.la, lo: e.lo, [k]: b.dataset.v || undefined }; c = true; }
    if (ev.target.id === 'fav') { mis[id] = { ...e.mio, la: e.la, lo: e.lo, fav: !e.mio.fav || undefined, oculta: undefined }; c = true; }
    if (ev.target.id === 'oculta') { mis[id] = { ...e.mio, la: e.la, lo: e.lo, oculta: ev.target.checked, fav: ev.target.checked ? undefined : e.mio.fav }; c = true; }
    if (c) { mem.set('mis', mis); recalcular(); ficha(id); }
  };
  if (!f.open) f.showModal();
}
function ajustes() {
  const d = $('#ajustes'), base = N.consumo(114), n = Object.values(mis).filter(m => m.oculta).length;
  d.innerHTML = `<div class="cab"><h2>Ajustes</h2><button class="cerrar" aria-label="Cerrar">×</button></div>
  <label class="campo">Avisarme cuando falten (km)<input type="number" inputmode="numeric" id="a-aviso" min="2" max="50" value="${aj.aviso}"></label>
  <label class="si"><input type="checkbox" id="a-voz" ${aj.voz ? 'checked' : ''}>Avisar también por voz</label>
  <label class="campo">Siesta habitual del bebé (minutos)<input type="number" inputmode="numeric" id="a-siesta" min="10" max="240" value="${aj.siesta}"></label>
  <label class="campo">Tu consumo real en autopista (l/100 km)<input type="number" inputmode="decimal" step="0.1" id="a-cons" min="4" max="15" value="${(base * aj.factor).toFixed(1)}"><small>Míralo en el ordenador del coche tras un tramo largo a 120.</small></label>
  <label class="campo">Capacidad del depósito (litros)<input type="number" inputmode="numeric" id="a-dep" min="30" max="90" value="${aj.deposito}"></label>
  <label class="campo">Aspecto<select id="a-tema">${[['auto', 'Como el móvil'], ['claro', 'Claro'], ['oscuro', 'Oscuro']].map(([v, t]) => `<option value="${v}" ${aj.tema === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  <label class="campo">Clave de TomTom (opcional)<input id="a-tom" autocomplete="off" value="${esc(aj.tomtom)}"><small>Pinta las retenciones en color sobre el mapa. Se guarda solo en este móvil.</small></label>
  <button class="pri" id="a-ok" style="width:100%">Guardar</button>
  <button class="sec" id="a-sim" style="width:100%;margin-top:10px">Probar con un viaje simulado</button>
  ${n ? `<button class="sec" id="a-most" style="width:100%;margin-top:10px">Volver a mostrar las ocultas (${n})</button>` : ''}
  <p class="nota">Tus ajustes, tu posición y tus correcciones no salen de este móvil.</p>`;
  d.onclick = ev => {
    const t = ev.target; if (t === d || t.closest('.cerrar')) return d.close();
    if (t.id === 'a-ok') {
      const v = (i, a, b, x) => { const n = parseFloat($(i).value); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : x; };
      Object.assign(aj, { aviso: v('#a-aviso', 2, 50, 10), voz: $('#a-voz').checked, siesta: v('#a-siesta', 10, 240, 90), factor: v('#a-cons', 4, 15, base) / base, deposito: v('#a-dep', 30, 90, 61), tema: $('#a-tema').value, tomtom: $('#a-tom').value.trim() });
      st.litros = Math.min(st.litros, aj.deposito); mem.set('ajustes', aj); pintaTomtom(); d.close(); pinta();
    }
    if (t.id === 'a-sim') { d.close(); simular(); }
    if (t.id === 'a-most') { for (const k in mis) delete mis[k].oculta; mem.set('mis', mis); recalcular(); d.close(); }
  };
  d.showModal();
}

// ---------- Viaje ----------
let vigia = null;
async function despierta() { try { bloqueo = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && modo === 'gps') { despierta(); cargarTrafico(); } });
function iniciar() {
  if (!navigator.geolocation) { error = 'Este navegador no da la posición'; return pinta(); }
  modo = 'gps'; error = ''; gps = null; seguir = true; st.salida ||= ahora(); st.descanso ||= ahora(); avisadas.clear(); despierta(); decir('Buen viaje');
  vigia = navigator.geolocation.watchPosition(p => {
    gps = { la: p.coords.latitude, lo: p.coords.longitude, ts: Date.now() }; error = '';
    let q = ruta.proyectar(gps, Math.max(0, st.km - 5), st.km + 30); if (q.dist > 1) q = ruta.proyectar(gps);
    lejosRuta = q.dist;
    if (q.dist < 5) { if (Math.abs(q.km - st.km) > 60) { st.km = q.km; guarda(); } else mover(q.km); }
    pinta();
  }, e => { if (e.code === 1) { terminar(); error = 'Activa el permiso de ubicación para usar el GPS'; } pinta(); }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
  pintaBotones(); pinta();
}
function terminar() {
  if (vigia != null) navigator.geolocation.clearWatch(vigia); vigia = null; bloqueo?.release?.(); bloqueo = null;
  if (sim) { clearInterval(sim.t); Object.assign(st, sim.st); desfase = 0; sim = null; }
  else { st.salida = st.descanso = null; }
  modo = 'plan'; seguir = false; gps = null; guarda(); pintaGas(); pintaBotones(); pinta();
}
function simular() {
  if (!ruta || modo !== 'plan') return;
  sim = { st: structuredClone(st) }; modo = 'sim'; seguir = true; avisadas.clear(); st.descanso = ahora(); if (st.km > ruta.total - 5) st.km = 0;
  sim.t = setInterval(() => { const k = Math.min(ruta.total, st.km + .35); desfase += ruta.tramo(st.km, k).min * 6e4; mover(k); if (k >= ruta.total) terminar(); else pinta(); }, 350);
  abrir(false); pintaBotones(); pinta();
}

// ---------- Eventos ----------
$('#b-viaje').onclick = () => { if (ruta) modo === 'plan' ? iniciar() : terminar(); };
$('#b-bebe').onclick = () => {
  if (st.bebe?.duerme) { st.bebe = { duerme: false, desde: ahora() }; aj.soloAptas = true; aj.soloFav = false; pest = 'paradas'; pintaGas(); abrir(true); $('#contenido').scrollTop = 0; }
  else { st.bebe = { duerme: true, desde: ahora() }; abrir(false); }
  guarda(); pinta();
};
$('#sentido').onclick = () => { if (modo !== 'plan' || !ruta) return; st.sentido = st.sentido === 'ida' ? 'vuelta' : 'ida'; st.km = 0; ruta = rutas[st.sentido]; guarda(); pintaRuta(); incid = N.incidenciasEnRuta(trafBruto, ruta, st.sentido); pintaIncid(); recalcular(); verRuta(); };
$('#asa').onclick = () => abrir($('#detalle').hidden);
let y0 = null; $('#asa').addEventListener('touchstart', e => y0 = e.touches[0].clientY, { passive: true });
$('#asa').addEventListener('touchend', e => { const d = e.changedTouches[0].clientY - y0; if (Math.abs(d) > 25) { e.preventDefault(); abrir(d < 0); } });
$('#b-centro').onclick = () => { seguir = true; pintaBotones(); centrar(); };
$('#b-ruta').onclick = verRuta; $('#b-ajustes').onclick = ajustes;
$('#pestanas').onclick = e => { const b = e.target.closest('button'); if (b && ruta) { pest = b.dataset.p; pintaDetalle(); $('#contenido').scrollTop = 0; } };
$('#panel').addEventListener('click', e => {
  const p = e.target.closest('.parada'); if (p) return ficha(p.dataset.id);
  const f = e.target.closest('[data-f]'); if (f) { if (f.dataset.f === 'g') aj.grandes = !aj.grandes; else if (f.dataset.f === 'v') aj.soloFav = !aj.soloFav; else aj.soloAptas = f.dataset.f === '1'; mem.set('ajustes', aj); pintaGas(); pinta(); }
  if (e.target.id === 'exportar') exportar();
  if (e.target.id === 'lleno') { st.litros = aj.deposito; guarda(); pinta(); }
  if (e.target.id === 'parada') { st.descanso = ahora(); guarda(); pinta(); }
});
$('#contenido').addEventListener('change', e => { if (e.target.id === 'precio') { aj.precio = e.target.value; mem.set('ajustes', aj); e.target.blur(); pintaGas(); return pinta(); } if (e.target.id === 'dep') st.litros = +e.target.value; if (e.target.id === 'pos') st.km = +e.target.value; guarda(); e.target.blur(); pinta(); });
$('#contenido').addEventListener('input', e => { if (e.target.id === 'dep') e.target.parentElement.firstChild.data = `Gasolina en el depósito: ${e.target.value} l de ${aj.deposito}`; if (e.target.id === 'pos') e.target.parentElement.firstChild.data = `Salgo desde el kilómetro ${e.target.value}`; });
addEventListener('resize', () => pinta());

// ---------- Arranque ----------
if (matchMedia('(orientation:landscape) and (min-width:700px)').matches) $('#detalle').hidden = false;
pinta(); pintaTomtom();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
(async () => {
  try { await cargarRuta(); } catch { if (!ruta) { error = 'No he podido cargar la ruta. Comprueba la conexión y vuelve a abrir la app.'; return pinta(); } }
  pinta(); verRuta();
  await Promise.all([cargarLugares(), cargarPrecios(), cargarTrafico()]); recalcular(); if (!precios) { precios = { ts: 0, l: [] }; if (est.length) error = 'Sin precios: el Ministerio no responde'; recalcular(); } pinta();
  setInterval(cargarTrafico, 5 * 6e4); setInterval(cargarPrecios, 3 * 36e5); setInterval(() => { if (modo !== 'sim') pinta(); }, 15000);
})();
