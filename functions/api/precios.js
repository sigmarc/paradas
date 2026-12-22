// Segunda vía para los precios, por si el móvil no puede pedirlos directamente al Ministerio.
import { MINISTERIO, PROVINCIAS } from '../../web/nucleo.js';
export async function onRequestGet({ request }) {
  const p = new URL(request.url).searchParams.get('p');
  if (!PROVINCIAS.includes(p)) return new Response('Provincia no válida', { status: 400 });
  try {
    const r = await fetch(`${MINISTERIO}${p}/1`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000), cf: { cacheTtl: 1800, cacheEverything: true } });
    if (r.ok) return new Response(r.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=600' } });
    return new Response('HTTP ' + r.status, { status: 502 });
  } catch (e) { return new Response(e.name, { status: 502 }); }
}
