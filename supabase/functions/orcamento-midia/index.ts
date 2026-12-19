const bucket = 'orcamento-midia';
const codePattern = /^[a-f0-9]{64}$/;

Deno.serve(async (request) => {
  const origin = Deno.env.get('CENTRAL_SITE_ORIGIN') ?? 'null';
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  const reply = (payload: unknown, status = 200) => Response.json(payload, { headers, status });
  if (request.headers.get('origin') && request.headers.get('origin') !== origin)
    return reply({}, 403);
  if (request.method === 'OPTIONS') return new Response(null, { headers, status: 204 });
  if (request.method !== 'POST' || Number(request.headers.get('content-length')) > 256)
    return reply({}, 400);

  try {
    const reader = request.body?.getReader();
    if (!reader) return reply({}, 400);
    let bytes = 0;
    let text = '';
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256) {
        await reader.cancel();
        return reply({}, 400);
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const code = JSON.parse(text)?.codigo;
    if (typeof code !== 'string' || !codePattern.test(code)) return reply({}, 400);

    const base = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!base || !key) return reply({}, 503);
    const privateHeaders = {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
    };
    const list = await fetch(`${base}/rest/v1/rpc/arquivos_orcamento_publico`, {
      headers: privateHeaders,
      method: 'POST',
      body: JSON.stringify({ p_codigo: code }),
    });
    if (!list.ok) return reply({}, 503);
    const files: { id: string; nome: string; tipo: string; caminho: string }[] = await list.json();
    if (!files.length) return reply({ arquivos: [] });
    const signed = await fetch(`${base}/storage/v1/object/sign/${bucket}`, {
      headers: privateHeaders,
      method: 'POST',
      body: JSON.stringify({ expiresIn: 300, paths: files.map((file) => file.caminho) }),
    });
    if (!signed.ok) return reply({}, 503);

    const results: { path: string; signedURL?: string }[] = await signed.json();
    const resultByPath = new Map(results.map((result) => [result.path, result.signedURL]));
    const output = files.flatMap(({ id, nome, tipo, caminho }) => {
      const signedUrl = resultByPath.get(caminho);
      if (!signedUrl || !signedUrl.startsWith('/object/sign/')) return [];
      return [{ id, nome, tipo, url: base + '/storage/v1' + signedUrl }];
    });
    return reply({ arquivos: output });
  } catch {
    return reply({}, 400);
  }
});
