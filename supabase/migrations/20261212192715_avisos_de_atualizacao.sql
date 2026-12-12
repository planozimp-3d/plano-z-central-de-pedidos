begin;

create table plano_z_private.atualizacoes (
  sha text primary key check (sha ~ '^[a-f0-9]{40}$'),
  titulo text not null check (length(titulo) between 1 and 180),
  publicada_em timestamptz not null
);
create index atualizacoes_data on plano_z_private.atualizacoes(publicada_em desc,sha desc);
create table plano_z_private.atualizacoes_lidas (
  sha text references plano_z_private.atualizacoes(sha) on delete cascade,
  usuario_id uuid references auth.users(id) on delete cascade,
  primary key(sha,usuario_id)
);
create table plano_z_private.pages_sincronizacao (
  id boolean primary key default true check (id),
  depois_de timestamptz not null default '-infinity'
);
insert into plano_z_private.pages_sincronizacao default values;
create table plano_z_private.pages_verificacoes (
  deployment_id bigint primary key,
  verificar_apos timestamptz not null
);

alter table plano_z_private.atualizacoes enable row level security;
alter table plano_z_private.atualizacoes_lidas enable row level security;
alter table plano_z_private.pages_sincronizacao enable row level security;
alter table plano_z_private.pages_verificacoes enable row level security;
revoke all on plano_z_private.atualizacoes,plano_z_private.atualizacoes_lidas,
  plano_z_private.pages_sincronizacao,plano_z_private.pages_verificacoes from public,anon,authenticated,service_role;

create function public.reservar_sincronizacao_pages() returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update plano_z_private.pages_sincronizacao set depois_de=now()+interval '3 minutes'
  where id and depois_de<now();
  return found;
end
$$;

create function public.deployments_pages_a_verificar(p_ids bigint[]) returns bigint[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(d.id),'{}'::bigint[])
  from unnest(p_ids) as d(id) left join plano_z_private.pages_verificacoes v on v.deployment_id=d.id
  where v.deployment_id is null or v.verificar_apos<=now()
$$;

create function public.registrar_deployment_pages(p_id bigint,p_situacao text,p_sha text,p_titulo text,p_data timestamptz)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_situacao='publicado' then
    insert into plano_z_private.atualizacoes(sha,titulo,publicada_em) values(p_sha,p_titulo,p_data)
    on conflict(sha) do update set publicada_em=least(atualizacoes.publicada_em,excluded.publicada_em);
  elsif p_situacao is null or p_situacao not in ('pendente','sem_publicacao') then
    raise exception 'Situação de implantação inválida.';
  end if;
  insert into plano_z_private.pages_verificacoes(deployment_id,verificar_apos)
  values(p_id,case when p_situacao='publicado' then 'infinity'::timestamptz
    when p_situacao='sem_publicacao' then now()+interval '1 day' else now()+interval '1 minute' end)
  on conflict(deployment_id) do update set verificar_apos=greatest(pages_verificacoes.verificar_apos,excluded.verificar_apos);
end
$$;

create function public.historico_atualizacoes(p_antes timestamptz default null,p_sha text default null)
returns table(sha text,titulo text,publicada_em timestamptz,lida boolean)
language sql stable security definer set search_path = ''
as $$
  select a.sha,a.titulo,a.publicada_em,exists(
    select 1 from plano_z_private.atualizacoes_lidas l where l.sha=a.sha and l.usuario_id=auth.uid()
  )
  from plano_z_private.atualizacoes a
  where (select plano_z_private.papel()) is not null
    and (p_antes is null or (a.publicada_em,a.sha)<(p_antes,coalesce(p_sha,'')))
  order by a.publicada_em desc,a.sha desc limit 20
$$;

create function public.proxima_atualizacao() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with marco as (
    select a.publicada_em,a.sha
    from plano_z_private.atualizacoes a
    join plano_z_private.atualizacoes_lidas l on l.sha=a.sha and l.usuario_id=auth.uid()
    order by a.publicada_em,a.sha limit 1
  )
  select case when (select plano_z_private.papel()) is null then null
    when exists(select 1 from marco) then (
      select to_jsonb(a) from plano_z_private.atualizacoes a cross join marco m
      where (a.publicada_em,a.sha)>(m.publicada_em,m.sha)
        and not exists(select 1 from plano_z_private.atualizacoes_lidas l where l.sha=a.sha and l.usuario_id=auth.uid())
      order by a.publicada_em,a.sha limit 1
    ) else (
      select to_jsonb(a) from plano_z_private.atualizacoes a
      order by a.publicada_em desc,a.sha desc limit 1
    ) end
$$;

create function public.ler_atualizacao(p_sha text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir('atendimento','producao','conteudo');
  insert into plano_z_private.atualizacoes_lidas(sha,usuario_id)
  select a.sha,auth.uid() from plano_z_private.atualizacoes a where a.sha=p_sha
  on conflict do nothing;
end
$$;

revoke all on function public.reservar_sincronizacao_pages(),public.deployments_pages_a_verificar(bigint[]),
  public.registrar_deployment_pages(bigint,text,text,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.reservar_sincronizacao_pages(),public.deployments_pages_a_verificar(bigint[]),
  public.registrar_deployment_pages(bigint,text,text,text,timestamptz) to service_role;

revoke all on function public.historico_atualizacoes(timestamptz,text),public.proxima_atualizacao(),
  public.ler_atualizacao(text) from public,anon,authenticated,service_role;
grant execute on function public.historico_atualizacoes(timestamptz,text),public.proxima_atualizacao(),
  public.ler_atualizacao(text) to authenticated;

commit;
