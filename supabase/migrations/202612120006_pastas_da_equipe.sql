begin;

alter table public.equipe add column auth_user_id uuid unique references auth.users(id) on delete set null;

create or replace function plano_z_private.papel() returns text
language sql stable security definer set search_path = ''
as $$
  select e.papel
  from public.equipe e
  join auth.users u on u.id = e.auth_user_id and lower(u.email) = e.email
  where e.ativo and e.auth_user_id = auth.uid() and u.email_confirmed_at is not null
$$;

create or replace function public.configurar_equipe(p_email text,p_nome text,p_papel text,p_ativo boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare email_novo text := lower(btrim(p_email));
begin
  perform 1 from public.configuracoes where id for update;
  perform plano_z_private.exigir(variadic array[]::text[]);
  if coalesce(email_novo,'') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or char_length(email_novo) > 254 or coalesce(char_length(btrim(p_nome)),0) not between 1 and 100
    or p_ativo is null or coalesce(p_papel,'') not in ('administracao','atendimento','producao','conteudo')
  then raise exception 'Preencha nome, e-mail e papel válidos.'; end if;
  if (p_papel <> 'administracao' or not p_ativo) and not exists (
    select 1 from public.equipe e where e.papel = 'administracao' and e.ativo and e.auth_user_id is not null and e.email <> email_novo
  ) then raise exception 'Mantenha pelo menos um administrador ativo.'; end if;
  insert into public.equipe as e (email,nome,papel,ativo)
  values (email_novo,btrim(p_nome),p_papel,p_ativo)
  on conflict (email) do update set nome = excluded.nome,papel = excluded.papel,ativo = excluded.ativo;
end;
$$;

create function public.configurar_acesso_equipe(p_email text,p_nome text,p_papel text,p_ativo boolean,p_conta uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare email_normalizado text := lower(btrim(p_email));
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  if p_conta is not null and not exists (
    select 1 from auth.users u where u.id = p_conta and lower(u.email) = email_normalizado
      and u.email_confirmed_at is not null
  ) then
    raise exception 'O ID precisa corresponder a uma conta confirmada com este e-mail.' using errcode = '22023';
  end if;
  perform public.configurar_equipe(p_email,p_nome,p_papel,p_ativo);
  if p_conta is not null then
    update public.equipe set auth_user_id = p_conta where email = email_normalizado;
  end if;
end;
$$;

revoke all on function public.configurar_acesso_equipe(text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.configurar_acesso_equipe(text,text,text,boolean,uuid) to authenticated;

do $$
declare tabela text;
begin
  foreach tabela in array array['configuracoes','clientes','pedidos','arquivos','pagamentos','historico'] loop
    execute format('alter policy leitura_equipe on public.%I using ((select plano_z_private.papel()) in (''atendimento'',''administracao''))', tabela);
  end loop;
end;
$$;

alter policy equipe_le_orcamentos on public.orcamentos
  using ((select plano_z_private.papel()) in ('atendimento','administracao'));
alter policy membros_leem_modelos on public.modelos_reuso
  using ((select plano_z_private.papel()) in ('atendimento','administracao'));
alter policy membros_leem_clickup on public.arquivo_clickup
  using ((select plano_z_private.papel()) in ('atendimento','administracao'));

-- Cada etapa define quem tem uma tarefa no pedido.
create function plano_z_private.responsaveis(p_etapa public.etapa_pedido, p_foto boolean, p_postado timestamptz)
returns text[] language sql immutable set search_path = ''
as $$
  select case
    when p_etapa in ('orcamento','aprovado') or (p_etapa = 'aguardando_entrega' and not p_foto)
      then array['atendimento','producao']
    when p_etapa = 'producao' then array['producao']
    when p_etapa in ('pendente','aguardando_aprovacao','aguardando_entrega') then array['atendimento']
    when p_etapa = 'finalizado' and not p_foto then array['producao']
    when p_etapa = 'finalizado' and p_postado is null then array['conteudo']
    else array[]::text[]
  end
$$;

create function public.listar_tarefas()
returns jsonb language sql stable security definer set search_path = ''
as $$
  with equipe as (select plano_z_private.papel() as papel), tarefas as (
    select p.id,p.numero,p.titulo,p.etapa,p.prazo_entrega,p.criado_em,p.imprimindo_em,
      p.postado_em,p.tem_foto_final,
      plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em) as responsaveis
    from public.progresso_pedidos p
  )
  select coalesce(jsonb_agg(to_jsonb(t) order by t.criado_em desc,t.id),'[]'::jsonb)
  from tarefas t cross join equipe e
  where e.papel in ('administracao','atendimento') or e.papel = any(t.responsaveis)
$$;

create function plano_z_private.tipo_visivel(p_papel text,p_tipo text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_papel in ('administracao','atendimento')
    or (p_papel = 'producao' and p_tipo in ('referencia','modelo_3d','foto_fatiador','foto_final'))
    or (p_papel = 'conteudo' and p_tipo = 'foto_final')
$$;

create function public.detalhar_tarefa(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with equipe as (select plano_z_private.papel() as papel)
  select jsonb_build_object(
    'pedido', jsonb_build_object('id',p.id,'numero',p.numero,'titulo',p.titulo,
      'etapa',p.etapa,'prazo_entrega',p.prazo_entrega,'imprimindo_em',p.imprimindo_em,
      'postado_em',p.postado_em,'tem_foto_final',p.tem_foto_final)
      || case when e.papel = 'producao' then jsonb_build_object(
        'descricao',p.descricao,'tamanho',p.tamanho,'cor',p.cor,'referencia_url',p.referencia_url,
        'valor_fatiador_centavos',p.valor_fatiador_centavos,'tempo_fatiador_minutos',p.tempo_fatiador_minutos,
        'custo_previsto_centavos',p.custo_previsto_centavos,'custo_real_centavos',p.custo_real_centavos,
        'preco_sugerido_centavos',p.preco_sugerido_centavos)
        else '{}'::jsonb end,
    'arquivos', coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'tipo',a.tipo,'nome',a.nome,'mime',a.mime) order by a.criado_em desc,a.id)
      from public.arquivos a
      where a.pedido_id = p.id and plano_z_private.tipo_visivel(e.papel,a.tipo)
    ),'[]'::jsonb),
    'cfg',case when e.papel = 'producao' then (
      select jsonb_build_object('filamento_kg_centavos',c.filamento_kg_centavos,
        'maquina_hora_centavos',c.maquina_hora_centavos,'margem_percentual',c.margem_percentual)
      from public.configuracoes c where c.id
    ) else null end,
    'pagamentos','[]'::jsonb,'historico','[]'::jsonb,'orcamentos','[]'::jsonb
  )
  from public.progresso_pedidos p cross join equipe e
  where p.id = p_id and e.papel in ('producao','conteudo')
    and e.papel = any(plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em))
$$;

create function public.permite_arquivo_tarefa(p_pedido uuid,p_arquivo uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  with equipe as (select plano_z_private.papel() as papel)
  select exists (
    select 1 from public.arquivos a join public.progresso_pedidos p on p.id = a.pedido_id
    cross join equipe e
    where a.id = p_arquivo and p.id = p_pedido
      and (e.papel in ('administracao','atendimento')
        or e.papel = any(plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em)))
      and plano_z_private.tipo_visivel(e.papel,a.tipo)
  )
$$;

-- Metadados privados são lidos pela ponte depois de autorizar o arquivo na sessão da pessoa.
create function public.ler_arquivo_drive(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('pedido_id',a.pedido_id,'tipo',a.tipo,'nome',a.nome,'mime',a.mime,
    'tamanho_bytes',a.tamanho_bytes,'drive_id',a.drive_id,'pasta_drive_id',p.pasta_drive_id)
  from public.arquivos a join public.pedidos p on p.id = a.pedido_id
  where a.id = p_id
$$;
revoke all on function public.ler_arquivo_drive(uuid) from public,anon,authenticated;
grant execute on function public.ler_arquivo_drive(uuid) to service_role;

-- O registro de custos pela produção acompanha a fila de tarefas.
create or replace function public.salvar_custos(p_id uuid,p_previsto bigint,p_real bigint,p_sugerido bigint)
returns void language plpgsql security definer set search_path = ''
as $$
declare fase public.etapa_pedido;
begin
  perform plano_z_private.exigir('producao');
  update public.pedidos p set custo_previsto_centavos=p_previsto,custo_real_centavos=p_real,
    preco_sugerido_centavos=p_sugerido,atualizado_em=now()
  where p.id=p_id and p.etapa in ('orcamento','aprovado','producao','aguardando_entrega','finalizado')
    and (plano_z_private.papel() = 'administracao' or 'producao' = any(plano_z_private.responsaveis(
      p.etapa,exists (select 1 from public.arquivos a where a.pedido_id=p.id and a.tipo='foto_final'),p.postado_em
    ))) returning p.etapa into fase;
  if not found then raise exception 'O custo não pode ser registrado nesta etapa.'; end if;
  perform plano_z_private.evento(p_id,fase,fase,'Custos do pedido atualizados');
end;
$$;

revoke all on function plano_z_private.responsaveis(public.etapa_pedido,boolean,timestamptz),
  plano_z_private.tipo_visivel(text,text) from public,anon,authenticated;
revoke all on function public.listar_tarefas(), public.detalhar_tarefa(uuid),
  public.permite_arquivo_tarefa(uuid,uuid) from public,anon,authenticated;
grant execute on function public.listar_tarefas(), public.detalhar_tarefa(uuid),
  public.permite_arquivo_tarefa(uuid,uuid) to authenticated;

create or replace function public.salvar_modelo(p_id uuid,p_nome text,p_link text,p_notas text,p_ativo boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare resultado uuid;
begin
  perform plano_z_private.exigir('atendimento');
  if p_id is null then
    insert into public.modelos_reuso(nome,link,notas,ativo)
    values (btrim(p_nome),btrim(p_link),coalesce(btrim(p_notas),''),p_ativo) returning id into resultado;
  else
    update public.modelos_reuso set nome=btrim(p_nome),link=btrim(p_link),notas=coalesce(btrim(p_notas),''),ativo=p_ativo
      where id=p_id returning id into resultado;
    if not found then raise exception 'Modelo não encontrado.'; end if;
  end if;
  return resultado;
end;
$$;

create or replace function public.expirar_orcamentos() returns integer
language plpgsql security definer set search_path = ''
as $$
declare alvo record; qtd integer := 0;
begin
  perform plano_z_private.exigir('atendimento');
  for alvo in
    select p.id as pedido_id, o.id as proposta_id, o.versao from public.pedidos p
    join public.orcamentos o on o.pedido_id = p.id
    where p.etapa = 'aguardando_aprovacao' and o.status = 'enviado' and o.valido_ate <= clock_timestamp()
    order by p.id for update of p skip locked
  loop
    update public.orcamentos set status = 'expirado' where id = alvo.proposta_id and status = 'enviado';
    if found then
      update public.pedidos set etapa = 'cancelado', atualizado_em = now() where id = alvo.pedido_id;
      insert into public.historico (pedido_id,de,para,acao,autor,nota)
      values (alvo.pedido_id,'aguardando_aprovacao','cancelado','Orçamento expirado','Sistema','Versão ' || alvo.versao);
      qtd := qtd + 1;
    end if;
  end loop;
  return qtd;
end;
$$;

commit;
