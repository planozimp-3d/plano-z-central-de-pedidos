begin;

alter table public.pedidos
  add column retomar_em date,
  add column retomar_nota text check (char_length(retomar_nota) <= 500),
  add column postagem_url text check (char_length(postagem_url) <= 300);

create function public.agendar_retorno(p_id uuid,p_data date,p_nota text) returns void
language plpgsql security definer set search_path = ''
as $$
declare fase public.etapa_pedido; nota text := nullif(btrim(p_nota),'');
begin
  perform plano_z_private.exigir('atendimento');
  if p_data is not null and (p_data not between date '2000-01-01' and date '2100-12-31' or char_length(nota)>500) then
    raise exception 'Confira a data de retorno e a observação.';
  end if;
  update public.pedidos set retomar_em=p_data,
    retomar_nota=case when p_data is not null then nota end, atualizado_em=now()
  where id=p_id and etapa<>'finalizado'
  returning etapa into fase;
  if not found then raise exception 'Este pedido não permite agendar retorno.'; end if;
  perform plano_z_private.evento(p_id,fase,fase,
    case when p_data is null then 'Retorno concluído' else 'Retorno agendado' end,
    case when p_data is not null then to_char(p_data,'DD/MM/YYYY') || coalesce(' · '||nota,'') end);
end
$$;

create function public.registrar_aprovacao_whatsapp(p_id uuid,p_data date,p_evidencia text,
  p_total_centavos bigint default null,p_prazo integer default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pedido public.pedidos; proposta public.orcamentos; cfg public.configuracoes;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  instante timestamptz; total bigint; prazo integer; sinal bigint;
begin
  perform plano_z_private.exigir('atendimento');
  select * into strict pedido from public.pedidos where id=p_id for update;
  if pedido.etapa not in ('aguardando_aprovacao','cancelado') then
    raise exception 'O pedido precisa estar aguardando aprovação ou ter expirado.';
  end if;
  if p_data is null or p_data not between date '2000-01-01' and hoje or
    coalesce(char_length(btrim(p_evidencia)),0) not between 1 and 1000 then
    raise exception 'Informe a data da aprovação e a evidência do WhatsApp.';
  end if;
  instante := least(clock_timestamp(),(p_data + time '12:00') at time zone 'America/Sao_Paulo');
  select * into proposta from public.orcamentos where pedido_id=p_id order by versao desc limit 1 for update;
  if found then
    if not ((pedido.etapa='aguardando_aprovacao' and proposta.status='enviado') or
      (pedido.etapa='cancelado' and proposta.status='expirado' and exists (
        select 1 from public.historico h where h.id=(select max(x.id) from public.historico x
          where x.pedido_id=p_id and x.de is distinct from x.para)
          and h.para='cancelado' and h.acao='Orçamento expirado'
      ))) or p_data < (proposta.publicado_em at time zone 'America/Sao_Paulo')::date
      or (p_data::timestamp at time zone 'America/Sao_Paulo') >= proposta.valido_ate then
      raise exception 'A aprovação precisa estar no período da proposta enviada.';
    end if;
    instante := greatest(instante,proposta.publicado_em);
    total := proposta.total_centavos;
    prazo := proposta.prazo_dias;
    sinal := proposta.sinal_centavos;
    update public.orcamentos set status='aprovado',aprovado_em=instante where id=proposta.id;
  else
    if pedido.etapa<>'aguardando_aprovacao' or not exists(select 1 from public.arquivo_clickup where pedido_id=p_id) then
      raise exception 'Publique o orçamento antes de registrar a aprovação.';
    end if;
    if p_total_centavos is null or p_total_centavos not between 1 and 9007199254740991 or
       p_prazo is null or p_prazo not between 1 and 3650 then
      raise exception 'Confirme o total e o prazo do orçamento original.';
    end if;
    select * into strict cfg from public.configuracoes where id;
    total := p_total_centavos;
    prazo := p_prazo;
    sinal := case when total >= cfg.minimo_sinal_centavos then greatest(1,round(total*cfg.percentual_sinal/100)::bigint) else 0 end;
  end if;
  update public.pedidos set etapa='aprovado',aprovado_em=instante,total_centavos=total,sinal_centavos=sinal,
    prazo_dias=prazo,prazo_entrega=case when sinal=0 then p_data+prazo end,
    ajuste_solicitado_em=null,atualizado_em=now()
  where id=p_id;
  perform plano_z_private.evento(p_id,pedido.etapa,'aprovado','Aprovação registrada pelo WhatsApp',
    to_char(p_data,'DD/MM/YYYY') || ' · ' || btrim(p_evidencia));
end
$$;

create function public.registrar_publicacao(p_id uuid,p_link text) returns void
language plpgsql security definer set search_path = ''
as $$
declare pedido public.pedidos; link text;
begin
  perform plano_z_private.exigir('conteudo');
  link := split_part(split_part(btrim(p_link),'?',1),'#',1);
  if link is null or length(link)>300 or link !~* '^https://(www\.)?instagram\.com/(p|reel|tv)/[A-Za-z0-9_-]+/?$' then
    raise exception 'Informe o link de uma publicação ou Reel do Instagram.';
  end if;
  select * into strict pedido from public.pedidos where id=p_id for update;
  if pedido.postado_em is not null and plano_z_private.papel()<>'administracao' then
    if pedido.postagem_url=link then return; end if;
    raise exception 'Esta publicação já foi registrada.';
  end if;
  if pedido.etapa <> 'finalizado' or not exists(select 1 from public.arquivos where pedido_id=p_id and tipo='foto_final') then
    raise exception 'A publicação exige um pedido finalizado com foto final.';
  end if;
  update public.pedidos set postado_em=coalesce(postado_em,now()),postagem_url=link,atualizado_em=now() where id=p_id;
  perform plano_z_private.evento(p_id,pedido.etapa,pedido.etapa,
    case when pedido.postado_em is null then 'Postagem registrada' else 'Link da postagem atualizado' end,link);
end
$$;

-- Clientes com a interface antiga precisam abrir o formulário com link.
create or replace function public.marcar_postagem(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir('conteudo');
  raise exception 'Atualize a página e informe o link da publicação do Instagram.';
end
$$;

create function public.trazer_tarefa_clickup(p_tarefa text,p_pedido uuid,p_cliente uuid,p_etapa public.etapa_pedido,
  p_referencia text,p_total bigint,p_prazo integer,p_aprovacao date) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  origem public.arquivo_clickup; novo uuid; cfg public.configuracoes;
  ref text := coalesce(nullif(btrim(p_referencia),''),'');
begin
  perform plano_z_private.exigir('atendimento');
  select * into strict origem from public.arquivo_clickup where tarefa_id=p_tarefa for update;
  if origem.pedido_id is not null then
    if p_pedido is not null and p_pedido<>origem.pedido_id then raise exception 'Esta tarefa já está vinculada.'; end if;
    return origem.pedido_id;
  end if;
  if p_pedido is not null then
    perform 1 from public.pedidos where id=p_pedido for update;
    if not found then raise exception 'Pedido de destino não encontrado.'; end if;
    novo := p_pedido;
  else
    if p_cliente is null or p_etapa is null or p_etapa not in
      ('pendente','orcamento','aguardando_aprovacao','producao','aguardando_entrega') then
      raise exception 'Selecione o cliente e uma etapa em andamento.';
    end if;
    if p_etapa='orcamento' and ref='' then raise exception 'Informe a referência para o orçamento.'; end if;
    if p_etapa in ('producao','aguardando_entrega') then
      select * into strict cfg from public.configuracoes where id;
      if p_total is null or p_total<1 or p_total>=cfg.minimo_sinal_centavos or
        p_prazo is null or p_prazo not between 1 and 3650 or p_aprovacao is null or
        p_aprovacao not between date '2000-01-01' and (now() at time zone 'America/Sao_Paulo')::date then
        raise exception 'Para manter uma etapa após aprovação, confirme uma aprovação real, o prazo e um total abaixo do limite do sinal. Se exige sinal, importe em Aguardando aprovação e registre a aprovação e o recebimento no card.';
      end if;
    end if;
    novo := public.criar_pedido(p_cliente,origem.titulo,coalesce(nullif(origem.descricao,''),origem.titulo),'','',ref);
    if p_etapa <> 'pendente' then
      update public.pedidos set etapa=p_etapa,
        aprovado_em=case when p_etapa in ('producao','aguardando_entrega') then
          least(now(),(p_aprovacao+time '12:00') at time zone 'America/Sao_Paulo') end,
        prazo_entrega=case when p_etapa in ('producao','aguardando_entrega') then p_aprovacao+p_prazo end,
        prazo_dias=case when p_etapa in ('producao','aguardando_entrega') then p_prazo end,
        total_centavos=case when p_etapa in ('producao','aguardando_entrega') then p_total end,
        sinal_centavos=case when p_etapa in ('producao','aguardando_entrega') then 0 end
      where id=novo;
    end if;
  end if;
  update public.arquivo_clickup set pedido_id=novo where tarefa_id=origem.tarefa_id;
  select etapa into strict p_etapa from public.pedidos where id=novo;
  perform plano_z_private.evento(novo,p_etapa,p_etapa,'Tarefa vinculada ao ClickUp',
    origem.tarefa_id || coalesce(' · '||nullif(origem.status_anterior,''),''));
  return novo;
end
$$;

create function public.importar_tarefa_guiada(p_linha jsonb,p_pedido uuid,p_cliente uuid,
  p_etapa public.etapa_pedido,p_referencia text,p_total bigint,p_prazo integer,p_aprovacao date) returns uuid
language plpgsql security invoker set search_path = ''
as $$
begin
  perform public.importar_arquivo_clickup(jsonb_build_array(p_linha));
  return public.trazer_tarefa_clickup(btrim(p_linha->>'tarefa_id'),p_pedido,p_cliente,p_etapa,p_referencia,p_total,p_prazo,p_aprovacao);
end
$$;
revoke all on function public.importar_tarefa_guiada(jsonb,uuid,uuid,public.etapa_pedido,text,bigint,integer,date)
from public,anon,authenticated;
grant execute on function public.importar_tarefa_guiada(jsonb,uuid,uuid,public.etapa_pedido,text,bigint,integer,date)
to authenticated;

revoke all on function public.agendar_retorno(uuid,date,text),
  public.registrar_aprovacao_whatsapp(uuid,date,text,bigint,integer), public.registrar_publicacao(uuid,text),
  public.trazer_tarefa_clickup(text,uuid,uuid,public.etapa_pedido,text,bigint,integer,date)
from public,anon,authenticated;
grant execute on function public.agendar_retorno(uuid,date,text),
  public.registrar_aprovacao_whatsapp(uuid,date,text,bigint,integer), public.registrar_publicacao(uuid,text),
  public.trazer_tarefa_clickup(text,uuid,uuid,public.etapa_pedido,text,bigint,integer,date)
to authenticated;

create or replace view public.progresso_pedidos with (security_invoker = true) as
select p.id,p.numero,p.cliente_id,p.titulo,p.descricao,p.tamanho,p.cor,p.referencia_url,p.etapa,p.pasta_nome,
  p.pasta_drive_id,p.valor_fatiador_centavos,p.tempo_fatiador_minutos,p.total_centavos,p.sinal_centavos,p.prazo_dias,
  p.aprovado_em,p.prazo_entrega,p.imprimindo_em,p.pronto_em,p.entregue_em,p.criado_em,p.atualizado_em,p.ajuste_solicitado_em,
  p.postado_em,o.valido_ate as orcamento_valido_ate,o.publicado_em as orcamento_publicado_em,o.status as orcamento_status,
  exists (select 1 from public.pagamentos x where x.pedido_id=p.id and x.tipo='sinal' and x.valor_centavos=p.sinal_centavos) as sinal_confirmado,
  exists (select 1 from public.pagamentos x where x.pedido_id=p.id and x.tipo='final'
    and x.valor_centavos=p.total_centavos-p.sinal_centavos) as quitacao_confirmada,
  exists (select 1 from public.arquivos a where a.pedido_id=p.id and a.tipo='foto_final') as tem_foto_final,
  p.custo_previsto_centavos,p.custo_real_centavos,p.preco_sugerido_centavos,p.retomar_em,p.retomar_nota,p.postagem_url
from public.pedidos p
left join lateral (
  select q.valido_ate,q.publicado_em,q.status from public.orcamentos q where q.pedido_id=p.id order by q.versao desc limit 1
) o on true;

commit;
