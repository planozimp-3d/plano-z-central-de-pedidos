const github = 'https://api.github.com/repos/planozimp-3d/plano-z-central-de-pedidos';
const site = 'https://planozimp-3d.github.io/plano-z-central-de-pedidos/';
const shaPattern = /^[a-f0-9]{40}$/;
type Deployment = { id: number; sha: string };
type DeploymentStatus = { state: string; environment_url: string; created_at: string };

async function githubJson(path: string) {
  const response = await fetch(github + path, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'plano-z-central' },
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error('GitHub Pages indisponível.');
  return response.json();
}

Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  const allowedOrigin = Deno.env.get('CENTRAL_SITE_ORIGIN') || new URL(site).origin;
  const headers = {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  };
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });
  if (origin && origin !== allowedOrigin) return reply({}, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({}, 405);

  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return reply({}, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return reply({}, 503);
  const serviceHeaders = {
    apikey: service,
    Authorization: 'Bearer ' + service,
    'Content-Type': 'application/json',
  };
  async function serviceRPC(name: string, payload = {}) {
    const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error('Não foi possível consultar as publicações.');
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  }

  try {
    const role = await fetch(`${url}/rest/v1/rpc/meu_papel`, {
      headers: { apikey: anon, Authorization: authorization },
    });
    if (
      !role.ok ||
      !['administracao', 'atendimento', 'producao', 'conteudo'].includes(await role.json())
    )
      return reply({}, 403);
    if (!(await serviceRPC('reservar_sincronizacao_pages'))) return reply({ sincronizado: false });

    const deployments: Deployment[] = (
      await githubJson('/deployments?environment=github-pages&per_page=30')
    ).filter((d: Deployment) => Number.isSafeInteger(d.id) && shaPattern.test(d.sha));
    const pending = new Set<number>(
      await serviceRPC('deployments_pages_a_verificar', { p_ids: deployments.map((d) => d.id) }),
    );
    const results = await Promise.allSettled(
      deployments
        .filter((d) => pending.has(d.id))
        .slice(0, 12)
        .map(async (deployment) => {
          const history: DeploymentStatus[] = await githubJson(
            `/deployments/${deployment.id}/statuses?per_page=10`,
          );
          const published = history
            .filter(
              (status) =>
                status.state === 'success' &&
                status.environment_url === site &&
                Number.isFinite(Date.parse(status.created_at)),
            )
            .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
          if (!published)
            return serviceRPC('registrar_deployment_pages', {
              p_id: deployment.id,
              p_situacao: ['failure', 'error', 'inactive'].includes(history[0]?.state)
                ? 'sem_publicacao'
                : 'pendente',
              p_sha: null,
              p_titulo: null,
              p_data: null,
            });
          const commit = await githubJson('/commits/' + deployment.sha);
          const title = String(commit.commit?.message || '')
            .split(/\r?\n/, 1)[0]
            .trim()
            .slice(0, 180);
          return serviceRPC('registrar_deployment_pages', {
            p_id: deployment.id,
            p_situacao: 'publicado',
            p_sha: deployment.sha,
            p_titulo: title || 'Atualização da Central',
            p_data: published.created_at,
          });
        }),
    );
    return reply({ sincronizado: !results.some((result) => result.status === 'rejected') });
  } catch {
    return reply({ sincronizado: false }, 503);
  }
});
