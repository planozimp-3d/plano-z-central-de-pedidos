begin;

alter table public.equipe
  add column papeis_adicionais text[] not null default '{}'::text[],
  add constraint equipe_papeis_adicionais_validos check (
    array_position(papeis_adicionais, null) is null
    and papeis_adicionais <@ array['atendimento', 'producao', 'conteudo']::text[]
  );

create table plano_z_private.papeis_da_sessao (
  sessao uuid primary key references auth.sessions(id) on delete cascade,
  usuario uuid not null references auth.users(id) on delete cascade,
  papel text not null check (papel in ('atendimento', 'producao', 'conteudo'))
);

create index papeis_da_sessao_usuario_idx on plano_z_private.papeis_da_sessao (usuario);
alter table plano_z_private.papeis_da_sessao enable row level security;
revoke all on plano_z_private.papeis_da_sessao from public, anon, authenticated;

create or replace function plano_z_private.papel() returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when e.papel <> 'administracao' and s.papel = any(e.papeis_adicionais) then s.papel
    else e.papel
  end
  from public.equipe e
  join auth.users u on u.id = e.auth_user_id and lower(u.email) = e.email
  left join plano_z_private.papeis_da_sessao s
    on s.usuario = u.id and s.sessao = (auth.jwt()->>'session_id')::uuid
  where e.ativo and e.auth_user_id = auth.uid() and u.email_confirmed_at is not null
$$;

create or replace function public.meu_perfil_operacional() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'operacao', case when e.papel = 'administracao' then e.papel_operacional else plano_z_private.papel() end,
    'notifica_suporte', e.papel = 'administracao' and e.recebe_suporte,
    'papeis', array[e.papel] || case when e.papel = 'administracao' then '{}'::text[]
      else array_remove(e.papeis_adicionais, e.papel) end
  )
  from public.equipe e
  where e.auth_user_id = auth.uid() and plano_z_private.papel() is not null
$$;

create function public.selecionar_papel(p_papel text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  sessao_atual uuid := (auth.jwt()->>'session_id')::uuid;
  membro public.equipe;
begin
  if plano_z_private.papel() is null or not exists (
    select 1 from auth.sessions s where s.id = sessao_atual and s.user_id = auth.uid()
  ) then
    raise exception 'Entre novamente para trocar de função.' using errcode = '42501';
  end if;

  select e.* into membro from public.equipe e
  where e.auth_user_id = auth.uid() and e.ativo for share;

  if not found or membro.papel = 'administracao'
    or p_papel is null or not (p_papel = membro.papel or p_papel = any(membro.papeis_adicionais)) then
    raise exception 'Sua conta não tem acesso a esta função.' using errcode = '42501';
  end if;

  if p_papel = membro.papel then
    delete from plano_z_private.papeis_da_sessao
    where sessao = sessao_atual and usuario = membro.auth_user_id;
  else
    insert into plano_z_private.papeis_da_sessao (sessao, usuario, papel)
    values (sessao_atual, membro.auth_user_id, p_papel)
    on conflict (sessao) do update set papel = excluded.papel
    where papeis_da_sessao.usuario = excluded.usuario;
  end if;
end
$$;

create function public.listar_equipe_com_acessos()
returns table(email text, nome text, papel text, ativo boolean, papeis_adicionais text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  return query select e.email, e.nome, e.papel, e.ativo, array_remove(e.papeis_adicionais, e.papel)
  from public.equipe e order by e.nome, e.email;
end
$$;

create function public.configurar_acessos_equipe(
  p_email text, p_nome text, p_papel text, p_ativo boolean, p_conta uuid, p_papeis_adicionais text[]
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  adicionais text[] := coalesce(p_papeis_adicionais, '{}'::text[]);
begin
  if array_position(adicionais, null) is not null
    or not (adicionais <@ array['atendimento', 'producao', 'conteudo']::text[])
    or (p_papel = 'administracao' and cardinality(adicionais) > 0) then
    raise exception 'Selecione funções operacionais válidas.' using errcode = '22023';
  end if;
  perform public.configurar_acesso_equipe(p_email, p_nome, p_papel, p_ativo, p_conta);
  update public.equipe e
  set papeis_adicionais = array(
    select distinct papel from unnest(adicionais) as papeis(papel)
    where papel <> p_papel order by papel
  )
  where e.email = lower(btrim(p_email));
end
$$;

revoke all on function public.selecionar_papel(text) from public, anon;
revoke all on function public.listar_equipe_com_acessos() from public, anon;
revoke all on function public.configurar_acessos_equipe(text,text,text,boolean,uuid,text[]) from public, anon;
grant execute on function public.selecionar_papel(text) to authenticated;
grant execute on function public.listar_equipe_com_acessos() to authenticated;
grant execute on function public.configurar_acessos_equipe(text,text,text,boolean,uuid,text[]) to authenticated;

commit;
