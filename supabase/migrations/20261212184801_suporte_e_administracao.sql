begin;

alter table public.equipe add column papel_operacional text check(papel_operacional in ('atendimento','producao','conteudo')),
  add column recebe_suporte boolean not null default false;
alter table plano_z_private.convites_equipe add column convidar_com_administracao boolean not null default false;

create function plano_z_private.papel_de_trabalho(p_membro public.equipe) returns text
language sql immutable set search_path = ''
as $$
  select case when p_membro.papel='administracao' then p_membro.papel_operacional else p_membro.papel end
$$;
revoke all on function plano_z_private.papel_de_trabalho(public.equipe) from public,anon,authenticated,service_role;

create function public.meu_perfil_operacional() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('operacao',plano_z_private.papel_de_trabalho(e),
    'notifica_suporte',e.papel='administracao' and e.recebe_suporte)
  from public.equipe e
  where e.auth_user_id=auth.uid() and plano_z_private.papel() is not null
$$;

create table plano_z_private.suporte (
  id bigint generated always as identity primary key,
  autor_id uuid references auth.users(id) on delete set null,
  categoria text not null check(categoria in ('bug','sugestao')),
  titulo text not null check(char_length(btrim(titulo)) between 1 and 120),
  descricao text not null check(char_length(btrim(descricao)) between 1 and 2500),
  resolvido boolean not null default false,
  criado_em timestamptz not null default now()
);
create index suporte_por_autor on plano_z_private.suporte (autor_id,id desc);
create table plano_z_private.suporte_leituras (
  chamado_id bigint references plano_z_private.suporte(id) on delete cascade,
  leitor_id uuid references auth.users(id) on delete cascade,
  lido_em timestamptz not null default now(),
  primary key(chamado_id,leitor_id)
);
alter table plano_z_private.suporte enable row level security;
alter table plano_z_private.suporte_leituras enable row level security;
revoke all on plano_z_private.suporte,plano_z_private.suporte_leituras from public,anon,authenticated,service_role;

create function public.enviar_suporte(p_categoria text,p_titulo text,p_descricao text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare novo bigint;
begin
  perform plano_z_private.exigir('atendimento','producao','conteudo');
  if p_categoria is null or p_categoria not in ('bug','sugestao') or
     coalesce(char_length(btrim(p_titulo)),0) not between 1 and 120 or
     coalesce(char_length(btrim(p_descricao)),0) not between 1 and 2500 then
    raise exception 'Preencha o tipo, o título e a descrição.';
  end if;
  insert into plano_z_private.suporte(autor_id,categoria,titulo,descricao)
  values(auth.uid(),p_categoria,btrim(p_titulo),btrim(p_descricao)) returning id into novo;
  return novo;
end
$$;

create function public.listar_suporte(p_antes bigint default null)
returns table(id bigint,categoria text,titulo text,descricao text,autor text,resolvido boolean,criado_em timestamptz)
language sql stable security definer set search_path = ''
as $$
  with ator as (select plano_z_private.papel() papel, auth.uid() id)
  select s.id,s.categoria,s.titulo,s.descricao,coalesce(e.nome,'Conta removida'),s.resolvido,s.criado_em
  from plano_z_private.suporte s cross join ator a
  left join public.equipe e on e.auth_user_id=s.autor_id
  where (a.papel='administracao' or (a.papel is not null and s.autor_id=a.id))
    and (p_antes is null or s.id<p_antes)
  order by s.id desc limit 50
$$;

create function public.atualizar_suporte(p_id bigint,p_resolvido boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  update plano_z_private.suporte set resolvido=p_resolvido where id=p_id and p_resolvido is not null;
  if not found then raise exception 'Chamado indisponível.'; end if;
end
$$;

create function public.notificacoes_suporte() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if plano_z_private.papel() is distinct from 'administracao' or not exists (
    select 1 from public.equipe where auth_user_id=auth.uid() and recebe_suporte
  ) then return jsonb_build_object('total',0,'ids','[]'::jsonb); end if;
  return (
    with pendencias as (
      select s.id from plano_z_private.suporte s
      where not exists(select 1 from plano_z_private.suporte_leituras l where l.chamado_id=s.id and l.leitor_id=auth.uid())
    )
    select jsonb_build_object('total',(select count(*) from pendencias),
      'ids',coalesce((select jsonb_agg(id order by id desc)
        from (select id from pendencias order by id desc limit 100) entradas),'[]'::jsonb))
  );
end
$$;

create function public.ler_notificacoes_suporte(p_ids bigint[]) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  if cardinality(p_ids)>100 or not exists (
    select 1 from public.equipe where auth_user_id=auth.uid() and recebe_suporte
  ) then raise exception 'Notificação indisponível para esta conta.'; end if;
  insert into plano_z_private.suporte_leituras(chamado_id,leitor_id)
  select id,auth.uid() from plano_z_private.suporte where id=any(p_ids)
  on conflict do nothing;
end
$$;

create function public.atribuir_pedidos_em_lote(p_ids uuid[],p_responsavel uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare alvo uuid;
begin
  perform plano_z_private.exigir('atendimento');
  if coalesce(cardinality(p_ids),0) not between 1 and 50 then
    raise exception 'Selecione de um a 50 pedidos.';
  end if;
  for alvo in select distinct id from unnest(p_ids) as pedido(id) order by id loop
    perform public.definir_responsavel_pedido(alvo,p_responsavel);
  end loop;
end
$$;

revoke all on function public.meu_perfil_operacional(),public.enviar_suporte(text,text,text),public.listar_suporte(bigint),
 public.atualizar_suporte(bigint,boolean),public.notificacoes_suporte(),public.ler_notificacoes_suporte(bigint[]),
 public.atribuir_pedidos_em_lote(uuid[],uuid) from public,anon,authenticated;
grant execute on function public.meu_perfil_operacional(),public.enviar_suporte(text,text,text),public.listar_suporte(bigint),
 public.atualizar_suporte(bigint,boolean),public.notificacoes_suporte(),public.ler_notificacoes_suporte(bigint[]),
 public.atribuir_pedidos_em_lote(uuid[],uuid) to authenticated;

create or replace function public.responsaveis_disponiveis()
returns table(id uuid,nome text,papel text) language plpgsql stable security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir('atendimento');
  return query select u.id,e.nome,plano_z_private.papel_de_trabalho(e) from public.equipe e
    join auth.users u on u.id=e.auth_user_id and lower(u.email)=e.email
    where e.ativo and plano_z_private.papel_de_trabalho(e) is not null and u.email_confirmed_at is not null
    order by e.nome,u.id;
end
$$;

create or replace function public.listar_tarefas()
returns jsonb language sql stable security definer set search_path = ''
as $$
  with ator as (select plano_z_private.papel() as papel, auth.uid() as id),
  tarefas as (
    select p.id,p.numero,p.titulo,p.etapa,p.prazo_entrega,p.criado_em,p.imprimindo_em,p.postado_em,p.tem_foto_final,
      plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em) as responsaveis_automaticos,
      plano_z_private.atribuicao_ativa(p.id,p.etapa) as atribuicao
    from public.progresso_pedidos p
  )
  select coalesce(jsonb_agg(
    (to_jsonb(t) - 'atribuicao') || jsonb_build_object(
      'responsaveis',case when plano_z_private.papel_de_trabalho(e) is null or plano_z_private.papel_de_trabalho(e)=any(t.responsaveis_automaticos)
        then t.responsaveis_automaticos
        else array_append(t.responsaveis_automaticos,plano_z_private.papel_de_trabalho(e)) end,
      'responsavel_direto',case when a.papel in ('atendimento','administracao') or t.atribuicao=a.id then e.nome end)
    order by t.criado_em desc,t.id),'[]'::jsonb)
  from tarefas t cross join ator a
  left join public.equipe e on e.auth_user_id=t.atribuicao
  where a.papel in ('administracao','atendimento')
    or a.papel = any(t.responsaveis_automaticos)
    or (a.papel is not null and t.atribuicao=a.id)
$$;

create or replace function public.novo_convite_equipe(p_papel text) returns text
language plpgsql security definer set search_path = ''
as $$
declare codigo text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  perform 1 from plano_z_private.convites_equipe c where c.papel = p_papel for update;
  if not found then raise exception 'Papel indisponível para convite.'; end if;
  if exists (select 1 from public.equipe e where plano_z_private.papel_de_trabalho(e) = p_papel and e.ativo and e.auth_user_id is not null) then
    raise exception 'Esta função já possui uma conta ativa.';
  end if;
  update plano_z_private.convites_equipe c
  set codigo_hash = encode(sha256(convert_to(codigo,'UTF8')),'hex'),
    valido_ate = clock_timestamp() + interval '48 hours', usado_em = null, convidar_com_administracao = false
  where c.papel = p_papel;
  return codigo;
end
$$;

create or replace function plano_z_private.aceitar_convite_equipe() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  convite plano_z_private.convites_equipe;
  codigo_hash_recebido text := new.raw_app_meta_data->>'plano_z_convite';
begin
  if codigo_hash_recebido is null then return new; end if;
  if tg_op = 'UPDATE' and codigo_hash_recebido is not distinct from (old.raw_app_meta_data->>'plano_z_convite') then
    return new;
  end if;

  select * into convite from plano_z_private.convites_equipe c
  where c.codigo_hash = codigo_hash_recebido and c.usado_em is null
  for update;
  if not found or convite.valido_ate is null or convite.valido_ate <= clock_timestamp() then
    raise exception 'Convite indisponível.';
  end if;
  if exists (select 1 from public.equipe e where plano_z_private.papel_de_trabalho(e) = convite.papel and e.ativo and e.auth_user_id is not null) then
    raise exception 'Esta função já possui uma conta ativa.';
  end if;

  insert into public.equipe (email,nome,papel,auth_user_id,papel_operacional,recebe_suporte)
  values (lower(new.email),convite.nome,
    case when convite.convidar_com_administracao then 'administracao' else convite.papel end,new.id,
    case when convite.convidar_com_administracao then convite.papel end,convite.convidar_com_administracao);

  update plano_z_private.convites_equipe c set usado_em = clock_timestamp()
  where c.papel = convite.papel;
  return new;
end
$$;

commit;
