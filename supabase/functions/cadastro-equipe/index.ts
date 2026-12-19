const invalidInvite = 'Convite inválido, vencido ou já usado. Peça um novo ao Rodrigo.';

async function smallBody(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let body = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > 4096) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  const allowedOrigin = Deno.env.get('CENTRAL_SITE_ORIGIN') || 'https://planozimp-3d.github.io';
  const headers = {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  };
  const reply = (data: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });

  if (origin && origin !== allowedOrigin) return reply({ erro: 'Origem indisponível.' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ erro: 'Método indisponível.' }, 405);

  let body;
  try {
    body = await smallBody(request);
  } catch {
    return reply({ erro: 'Dados de cadastro inválidos.' }, 400);
  }
  const token = body?.convite;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = body?.senha;
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))
    return reply({ erro: invalidInvite }, 400);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply({ erro: 'Informe um e-mail válido.' }, 400);
  }
  const encoder = new TextEncoder();
  if (
    typeof password !== 'string' ||
    password.length < 12 ||
    encoder.encode(password).length > 72
  ) {
    return reply(
      { erro: 'Use de 12 a 72 caracteres na senha. Acentos e símbolos podem ocupar mais espaço.' },
      400,
    );
  }

  const base = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const unavailable = 'O cadastro está indisponível agora. Tente novamente em instantes.';
  if (!base || !serviceKey) return reply({ erro: unavailable }, 503);
  const serviceHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
  try {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
    const hash = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
    const check = await fetch(`${base}/rest/v1/rpc/convite_equipe_valido`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ p_hash: hash }),
    });
    if (!check.ok) return reply({ erro: unavailable }, 503);
    if ((await check.json()) !== true) return reply({ erro: invalidInvite }, 400);

    const created = await fetch(`${base}/auth/v1/admin/users`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        app_metadata: { plano_z_convite: hash },
      }),
    });
    if (created.ok) return reply({ criado: true });
    const error = await created.json().catch(() => null);
    if (['email_exists', 'user_already_exists'].includes(error?.error_code)) {
      return reply(
        { erro: 'Este e-mail já tem cadastro. Use outro endereço ou peça ajuda ao Rodrigo.' },
        409,
      );
    }
    if (error?.error_code === 'weak_password') {
      return reply({ erro: 'Escolha uma senha mais forte.' }, 400);
    }
    if (created.status >= 500)
      return reply(
        { erro: 'Não foi possível concluir. Tente entrar ou peça um novo convite ao Rodrigo.' },
        409,
      );
    return reply({ erro: 'Não foi possível criar a conta. Confira o e-mail e a senha.' }, 400);
  } catch {
    return reply({ erro: unavailable }, 503);
  }
});
