begin;

alter table public.pedidos add column responsavel_id uuid
  references public.equipe(auth_user_id) on update set null on delete set null;
create index pedidos_por_responsavel on public.pedidos(responsavel_id) where responsavel_id is not null;

create function public.responsaveis_disponiveis()
returns table(id uuid,nome text,papel text) language plpgsql stable security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir('atendimento');
  return query select u.id,e.nome,e.papel from public.equipe e
    join auth.users u on u.id=e.auth_user_id and lower(u.email)=e.email
    where e.ativo and e.papel in ('atendimento','producao','conteudo') and u.email_confirmed_at is not null
    order by e.nome,u.id;
end
$$;

create function public.definir_responsavel_pedido(p_id uuid,p_responsavel uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare fase public.etapa_pedido; pessoa text;
begin
  perform plano_z_private.exigir('atendimento');
  if p_responsavel is not null then
    select e.nome into pessoa from public.responsaveis_disponiveis() e where e.id=p_responsavel;
    if not found then raise exception 'Selecione uma pessoa com conta ativa na equipe.'; end if;
  end if;
  select p.etapa into fase from public.pedidos p where p.id=p_id and p.etapa not in ('finalizado','cancelado') for update;
  if not found then raise exception 'Só é possível atribuir pedidos em andamento.'; end if;
  update public.pedidos p set responsavel_id=p_responsavel,atualizado_em=now()
  where p.id=p_id and p.responsavel_id is distinct from p_responsavel;
  if found then
    perform plano_z_private.evento(p_id,fase,fase,'Responsável do pedido atualizado',coalesce(pessoa,'Atribuição direta removida.'));
  end if;
end
$$;

create function public.criar_pedido_atribuido(p_cliente_id uuid,p_titulo text,p_descricao text,p_tamanho text,
  p_cor text,p_referencia text,p_responsavel uuid)
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare novo uuid;
begin
  novo := public.criar_pedido(p_cliente_id,p_titulo,p_descricao,p_tamanho,p_cor,p_referencia);
  if p_responsavel is not null then perform public.definir_responsavel_pedido(novo,p_responsavel); end if;
  return novo;
end
$$;

create function plano_z_private.atribuicao_ativa(p_id uuid,p_etapa public.etapa_pedido)
returns uuid language sql stable security definer set search_path = ''
as $$
  select u.id from public.pedidos p
    join public.equipe e on e.auth_user_id=p.responsavel_id and e.ativo
    join auth.users u on u.id=e.auth_user_id and lower(u.email)=e.email and u.email_confirmed_at is not null
  where p.id=p_id and p_etapa not in ('finalizado','cancelado')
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
      'responsaveis',case when e.papel is null or e.papel=any(t.responsaveis_automaticos)
        then t.responsaveis_automaticos
        else array_append(t.responsaveis_automaticos,e.papel) end,
      'responsavel_direto',case when a.papel in ('atendimento','administracao') or t.atribuicao=a.id then e.nome end)
    order by t.criado_em desc,t.id),'[]'::jsonb)
  from tarefas t cross join ator a
  left join public.equipe e on e.auth_user_id=t.atribuicao
  where a.papel in ('administracao','atendimento')
    or a.papel = any(t.responsaveis_automaticos)
    or (a.papel is not null and t.atribuicao=a.id)
$$;

create or replace function public.detalhar_tarefa(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with equipe as (select plano_z_private.papel() as papel, auth.uid() as id)
  select jsonb_build_object(
    'atribuido',plano_z_private.atribuicao_ativa(p.id,p.etapa)=e.id,
    'fila_automatica',e.papel=any(plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em)),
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
    and (e.papel = any(plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em))
      or plano_z_private.atribuicao_ativa(p.id,p.etapa)=e.id)
$$;

create or replace function public.permite_arquivo_tarefa(p_pedido uuid,p_arquivo uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  with equipe as (select plano_z_private.papel() as papel, auth.uid() as id)
  select exists (
    select 1 from public.arquivos a join public.progresso_pedidos p on p.id = a.pedido_id
    cross join equipe e
    where a.id = p_arquivo and p.id = p_pedido
      and (e.papel in ('administracao','atendimento')
        or e.papel = any(plano_z_private.responsaveis(p.etapa,p.tem_foto_final,p.postado_em))
        or (e.papel is not null and plano_z_private.atribuicao_ativa(p.id,p.etapa)=e.id))
      and plano_z_private.tipo_visivel(e.papel,a.tipo)
  )
$$;

revoke all on function plano_z_private.atribuicao_ativa(uuid,public.etapa_pedido) from public,anon,authenticated,service_role;
revoke all on function public.responsaveis_disponiveis(),public.definir_responsavel_pedido(uuid,uuid),
  public.criar_pedido_atribuido(uuid,text,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.responsaveis_disponiveis(),public.definir_responsavel_pedido(uuid,uuid),
  public.criar_pedido_atribuido(uuid,text,text,text,text,text,uuid) to authenticated;
commit;
