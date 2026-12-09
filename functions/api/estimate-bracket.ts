/**
 * Reiner Server-Proxy zu Commander Spellbooks Bracket-API (backend.commanderspellbook.com).
 * Nötig, weil deren Server nur Anfragen von commanderspellbook.com selbst per CORS erlaubt - ein
 * direkter Aufruf aus dem Browser der App würde von deren Server blockiert. Läuft als Cloudflare
 * Pages Function (server-zu-server, also kein CORS-Problem) und reicht Anfrage/Antwort 1:1 durch.
 */
// Eine Deckliste als JSON ist wenige Kilobyte groß; alles darüber ist kein Aufruf der App.
const MAX_BODY_BYTES = 256 * 1024;

export const onRequestPost = async (context: { request: Request }): Promise<Response> => {
  // Nur Aufrufe von dieser Seite selbst (auch PR-Previews): Ohne die Prüfung kann jede fremde
  // Webseite Spellbook über unseren Server ansprechen, deren Ratenbegrenzung trifft dann uns.
  const origin = context.request.headers.get('Origin');
  if (origin && new URL(origin).host !== new URL(context.request.url).host) {
    return new Response(JSON.stringify({ error: 'Fremder Ursprung' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const body = await context.request.text();
  if (body.length > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ error: 'Anfrage zu groß' }), {
      status: 413,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let upstream: Response;
  try {
    upstream = await fetch('https://backend.commanderspellbook.com/estimate-bracket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: 'Commander Spellbook nicht erreichbar', detail }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'Content-Type': 'application/json' },
  });
};
