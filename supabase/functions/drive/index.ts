const maxBytes = 8 * 1024 * 1024;
const maxRequest = Math.ceil(maxBytes / 3) * 4 + 2048;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validMime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  stl: 'model/stl',
  '3mf': 'model/3mf',
};

class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function typesFor(kind: string) {
  if (kind === 'modelo_3d') return ['stl', '3mf'];
  if (kind === 'pdf_orcamento') return ['pdf'];
  const images = ['png', 'jpg', 'jpeg', 'webp'];
  return kind.startsWith('comprovante_') ? [...images, 'pdf'] : images;
}

async function boundedText(request: Request) {
  if (Number(request.headers.get('content-length')) > maxRequest || !request.body) {
    throw new RequestError('Arquivo acima de 8 MB ou solicitação vazia.', 413);
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return result + decoder.decode();
    size += value.byteLength;
    if (size > maxRequest) {
      await reader.cancel();
      throw new RequestError('O arquivo excede 8 MB.', 413);
    }
    result += decoder.decode(value, { stream: true });
  }
}

function validateUpload(body: Record<string, unknown>, kind: string) {
  const name = typeof body.nome === 'string' ? body.nome.trim() : '';
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  const content = typeof body.conteudo === 'string' ? body.conteudo : '';
  const fileId = String(body.arquivo_id ?? '');
  if (
    !uuid.test(fileId) ||
    !name ||
    name.length > 180 ||
    /[\u0000-\u001f/\\]/.test(name) ||
    !typesFor(kind).includes(extension)
  ) {
    throw new RequestError('Nome ou formato de arquivo inválido.');
  }
  let bytes: number;
  try {
    if (!content || content.length > Math.ceil(maxBytes / 3) * 4) throw new Error();
    bytes = atob(content).length;
  } catch {
    throw new RequestError('O conteúdo enviado é inválido ou excede 8 MB.');
  }
  if (!bytes || bytes > maxBytes) throw new RequestError('O arquivo deve ter entre 1 byte e 8 MB.');
  return { name, content, bytes, fileId, mime: validMime[extension] };
}

async function driveBridge(payload: Record<string, unknown>) {
  const url = Deno.env.get('DRIVE_BRIDGE_URL') ?? '';
  const secret = Deno.env.get('DRIVE_BRIDGE_SECRET') ?? '';
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) || secret.length < 32) {
    throw new RequestError(
      'A integração privada com o Google Drive ainda não foi configurada.',
      503,
    );
  }
  const signed = JSON.stringify({ ...payload, timestamp: Date.now() });
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = Array.from(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(signed))),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ signed, signature }),
    signal: AbortSignal.timeout(50000),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (!response.ok || !result?.ok) {
    throw new RequestError(
      'O Drive não concluiu a operação. Confira a implantação da ponte e tente novamente.',
      502,
    );
  }
  return result;
}

Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  const configuredOrigin = Deno.env.get('CENTRAL_SITE_ORIGIN') || 'https://planozimp-3d.github.io';
  const headers = {
    'Access-Control-Allow-Origin': configuredOrigin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  };
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });
  if (origin && origin !== configuredOrigin) return reply({ erro: 'Origem indisponível.' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ erro: 'Método inválido.' }, 405);
  try {
    const base = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
    const authorization = request.headers.get('authorization');
    if (!base || !publicKey || !serviceKey) throw new RequestError('Integração incompleta.', 503);
    if (!authorization?.startsWith('Bearer '))
      throw new RequestError('Entre no painel para continuar.', 401);
    const userHeaders = {
      apikey: publicKey,
      Authorization: authorization,
      'Content-Type': 'application/json',
    };
    const userResponse = await fetch(`${base}/auth/v1/user`, { headers: userHeaders });
    if (!userResponse.ok) throw new RequestError('Sessão inválida. Entre novamente.', 401);
    const user = await userResponse.json();

    const serviceHeaders = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };
    async function read(path: string, headers: typeof userHeaders) {
      const response = await fetch(`${base}/rest/v1/${path}`, { headers });
      if (!response.ok) throw new RequestError('Não foi possível consultar o arquivo.', 403);
      return response.json();
    }
    async function driveFile(id: string) {
      const response = await fetch(`${base}/rest/v1/rpc/ler_arquivo_drive`, {
        method: 'POST',
        headers: serviceHeaders,
        body: JSON.stringify({ p_id: id }),
      });
      if (!response.ok) throw new RequestError('Não foi possível consultar o arquivo.', 503);
      return response.json();
    }
    const role = await read('rpc/meu_papel', userHeaders);
    if (!role || !user.email) throw new RequestError('Conta fora da lista permitida.', 403);

    let body: Record<string, unknown>;
    const raw = await boundedText(request);
    try {
      body = JSON.parse(raw);
    } catch {
      throw new RequestError('Solicitação inválida.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new RequestError('Solicitação inválida.');
    const orderId = String(body.pedido_id ?? '');
    const action = body.acao;
    if (!uuid.test(orderId) || !['pasta', 'anexar', 'baixar'].includes(String(action))) {
      throw new RequestError('Pedido ou ação inválida.');
    }
    if (action === 'baixar') {
      const fileId = String(body.arquivo_id ?? '');
      if (!uuid.test(fileId)) throw new RequestError('Arquivo inválido.');
      const access = await fetch(`${base}/rest/v1/rpc/permite_arquivo_tarefa`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({ p_pedido: orderId, p_arquivo: fileId }),
      });
      if (!access.ok || (await access.json()) !== true)
        throw new RequestError('Arquivo indisponível.', 404);
      const file = await driveFile(fileId);
      if (file?.pedido_id !== orderId || !file.pasta_drive_id)
        throw new RequestError('Arquivo indisponível.', 404);
      const data = await driveBridge({
        action,
        folderId: file.pasta_drive_id,
        driveId: file.drive_id,
      });
      return reply({ nome: file.nome, mime: file.mime, conteudo: data.content });
    }

    const kind = typeof body.tipo === 'string' ? body.tipo : '';
    const access = await fetch(`${base}/rest/v1/rpc/autorizar_drive`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ p_id: orderId, p_acao: action, p_tipo: kind || null }),
    });
    if (!access.ok) {
      const error = await access.json();
      throw new RequestError(
        error.code === '42501'
          ? 'Sua conta não pode executar esta ação.'
          : 'Operação de arquivo indisponível nesta etapa.',
        403,
      );
    }
    const [order] = await access.json();
    if (action === 'pasta' && order.pasta_drive_id)
      return reply({ pasta_drive_id: order.pasta_drive_id });

    const file = action === 'anexar' ? validateUpload(body, kind) : null;
    if (file) {
      const existing = await driveFile(file.fileId);
      if (existing) {
        if (
          existing.pedido_id !== orderId ||
          existing.tipo !== kind ||
          existing.nome !== file.name ||
          existing.mime !== file.mime ||
          existing.tamanho_bytes !== file.bytes
        ) {
          throw new RequestError('Identificador de arquivo já utilizado.', 409);
        }
        return reply({ pasta_drive_id: order.pasta_drive_id });
      }
    }
    const saved = await driveBridge({
      action,
      folderName: order.pasta_nome,
      folderId: order.pasta_drive_id,
      fileId: file?.fileId,
      name: file?.name,
      content: file?.content,
      mime: file?.mime,
    });
    const persisted = await fetch(`${base}/rest/v1/rpc/gravar_drive`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({
        p_id: orderId,
        p_pasta: saved.folderId,
        p_autor: user.email,
        p_arquivo: file?.fileId,
        p_tipo: file ? kind : undefined,
        p_nome: file?.name,
        p_mime: file?.mime,
        p_bytes: file?.bytes,
        p_drive_id: file ? saved.driveId : undefined,
      }),
    });
    if (!persisted.ok)
      throw new RequestError(
        'Não foi possível registrar o arquivo no pedido. Tente novamente.',
        502,
      );
    return reply({ pasta_drive_id: saved.folderId });
  } catch (error) {
    return error instanceof RequestError
      ? reply({ erro: error.message }, error.status)
      : reply({ erro: 'A comunicação com o Drive falhou. Tente novamente.' }, 502);
  }
});
