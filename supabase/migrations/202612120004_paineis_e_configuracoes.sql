begin;

create function public.indicadores(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  mes date := date_trunc('month', p_mes::timestamp)::date;
  inicio timestamptz := mes::timestamp at time zone 'America/Sao_Paulo';
  fim timestamptz := (mes + interval '1 month') at time zone 'America/Sao_Paulo';
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform plano_z_private.exigir('atendimento');
  if mes is null or mes < date '2000-01-01' or mes > date '2100-12-01' then
    raise exception 'Escolha um mês válido.';
  end if;
  return jsonb_build_object(
    'recebido_centavos', (select coalesce(sum(x.valor_centavos),0) from public.pagamentos x
      where x.confirmado_em >= inicio and x.confirmado_em < fim),
    'sinais_centavos', (select coalesce(sum(p.sinal_centavos),0) from public.progresso_pedidos p
      where p.etapa = 'aprovado' and p.sinal_centavos > 0 and not p.sinal_confirmado),
    'restantes_centavos', (select coalesce(sum(p.total_centavos - p.sinal_centavos),0) from public.progresso_pedidos p
      where p.etapa in ('aprovado','producao','aguardando_entrega') and not p.quitacao_confirmada),
    'ticket_centavos', (select round(avg(q.total_centavos)) from public.orcamentos q
      where q.aprovado_em >= inicio and q.aprovado_em < fim and q.status = 'aprovado'),
    'enviados', (select count(*) from public.orcamentos where publicado_em >= inicio and publicado_em < fim),
    'aprovados', (select count(*) from public.orcamentos where publicado_em >= inicio and publicado_em < fim and status = 'aprovado'),
    'etapas', (select coalesce(jsonb_object_agg(etapa, qtd),'{}') from
      (select etapa, count(*) as qtd from public.pedidos group by etapa) e),
    'atrasados', (select coalesce(jsonb_agg(p.id order by p.prazo_entrega, p.numero),'[]') from public.pedidos p
      where p.prazo_entrega < hoje and p.entregue_em is null and p.etapa in ('aprovado','producao','aguardando_entrega'))
  );
end;
$$;

create function public.configurar_operacao(
  p_percentual numeric, p_minimo bigint, p_validade integer, p_prazo integer, p_sinal integer, p_entrega integer
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  if p_percentual is null or p_percentual not between 0.01 and 100 or p_percentual <> round(p_percentual,2)
    or p_minimo is null or p_minimo not between 1 and 9007199254740991
    or p_validade is null or p_validade not between 1 and 3650
    or p_prazo is null or p_prazo not between 1 and 3650
    or p_sinal is null or p_sinal not between 1 and 30 or p_entrega is null or p_entrega not between 0 and 30
  then raise exception 'Confira os valores e limites da configuração.'; end if;
  update public.configuracoes set percentual_sinal = p_percentual, minimo_sinal_centavos = p_minimo,
    validade_dias = p_validade, prazo_padrao_dias = p_prazo, alerta_sinal_dias = p_sinal, alerta_entrega_dias = p_entrega where id;
end;
$$;

create function public.listar_equipe() returns table(email text, nome text, papel text, ativo boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  return query select e.email,e.nome,e.papel,e.ativo from public.equipe e order by e.nome,e.email;
end;
$$;

create function public.configurar_equipe(p_email text,p_nome text,p_papel text,p_ativo boolean) returns void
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
    select 1 from public.equipe e where e.papel = 'administracao' and e.ativo and e.email <> email_novo
  ) then raise exception 'Mantenha pelo menos um administrador ativo.'; end if;
  insert into public.equipe as e (email,nome,papel,ativo)
  values (email_novo,btrim(p_nome),p_papel,p_ativo)
  on conflict (email) do update set nome = excluded.nome,papel = excluded.papel,ativo = excluded.ativo;
end;
$$;

revoke all on function public.indicadores(date), public.configurar_operacao(numeric,bigint,integer,integer,integer,integer),
  public.listar_equipe(), public.configurar_equipe(text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.indicadores(date), public.configurar_operacao(numeric,bigint,integer,integer,integer,integer),
  public.listar_equipe(), public.configurar_equipe(text,text,text,boolean) to authenticated;

commit;
