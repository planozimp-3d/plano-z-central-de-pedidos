begin;

alter table public.clientes drop constraint clientes_telefone_check,
  add constraint clientes_telefone_check check (char_length(btrim(telefone)) <= 30);
alter table public.arquivo_clickup
  add column pedido_id uuid unique references public.pedidos(id);

create function public.reabrir_orcamento_clickup(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir('atendimento');
  update public.pedidos p
  set etapa = 'orcamento', atualizado_em = now()
  where p.id = p_id and p.etapa = 'aguardando_aprovacao'
    and exists (select 1 from public.arquivo_clickup a where a.pedido_id=p.id)
    and not exists (select 1 from public.orcamentos o where o.pedido_id=p.id);
  if not found then raise exception 'Este pedido não tem orçamento externo para reabrir.'; end if;
  perform plano_z_private.evento(p_id,'aguardando_aprovacao','orcamento',
    'Orçamento externo reaberto','O orçamento original permanece no histórico do ClickUp.');
end;
$$;
revoke all on function public.reabrir_orcamento_clickup(uuid) from public,anon,authenticated;
grant execute on function public.reabrir_orcamento_clickup(uuid) to authenticated;

commit;
