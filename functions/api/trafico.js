// Trae las incidencias de la DGT o del SCT en el momento. La app las interpreta en el móvil.
const URLS = {
  dgt: ['https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml', 'https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml'],
  sct: ['https://infocar.dgt.es/datex2/sct/SituationPublication/all/content.xml', 'http://infocar.dgt.es/datex2/sct/SituationPublication/all/content.xml'],
};
export async function onRequestGet({ request }) {
  const urls = URLS[new URL(request.url).searchParams.get('f')];
  if (!urls) return new Response('Fuente desconocida', { status: 400 });
  const fallos = [];
  for (const u of urls) try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000), cf: { cacheTtl: 180, cacheEverything: true } });
    if (r.ok) return new Response(r.body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'private, max-age=120' } });
    fallos.push(`HTTP ${r.status}`);
  } catch (e) { fallos.push(e.name); }
  return new Response('La fuente no responde: ' + fallos.join(', '), { status: 502 });
}
