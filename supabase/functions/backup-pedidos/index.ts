const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utcTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const encoder = new TextEncoder();

async function sameToken(expected: string, received: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(expected),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const proof = await crypto.subtle.sign('HMAC', key, encoder.encode(expected));
  return crypto.subtle.verify('HMAC', key, proof, encoder.encode(received));
}

Deno.serve(async (request) => {
  const response = (data: unknown, status: number) =>
    Response.json(data, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
  if (request.method !== 'POST') return response({}, 405);
  const secret = Deno.env.get('BACKUP_SECRET');
  const token = request.headers.get('Authorization')?.slice('Bearer '.length);
  if (
    !secret ||
    secret.length < 32 ||
    !request.headers.get('Authorization')?.startsWith('Bearer ') ||
    !token ||
    token.length !== secret.length ||
    !(await sameToken(secret, token))
  )
    return response({}, 401);

  const base = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) return response({}, 503);
  try {
    const url = new URL(request.url);
    const after = url.searchParams.get('depois');
    const cutoff = url.searchParams.get('ate') || new Date().toISOString();
    if (
      (after && (!uuid.test(after) || !url.searchParams.has('ate'))) ||
      !utcTimestamp.test(cutoff) ||
      !Number.isFinite(Date.parse(cutoff)) ||
      Date.parse(cutoff) > Date.now() + 300000
    )
      return response({}, 400);
    const result = await fetch(base + '/rest/v1/rpc/exportar_pedidos', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_ate: cutoff, p_depois: after }),
    });
    if (!result.ok) return response({}, 503);
    const pedidos: { id: string }[] = await result.json();
    return response(
      { pedidos, ate: cutoff, depois: pedidos.length === 500 ? pedidos.at(-1)?.id : null },
      200,
    );
  } catch {
    return response({}, 503);
  }
});
