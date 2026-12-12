begin;

create table plano_z_private.convites_equipe (
  papel text primary key check (papel in ('producao','conteudo')),
  nome text not null,
  codigo_hash text unique,
  valido_ate timestamptz,
  usado_em timestamptz
);
alter table plano_z_private.convites_equipe enable row level security;
revoke all on plano_z_private.convites_equipe from public,anon,authenticated,service_role;
insert into plano_z_private.convites_equipe (papel,nome) values ('producao','Ryan'),('conteudo','Gustavo');

create function public.novo_convite_equipe(p_papel text) returns text
language plpgsql security definer set search_path = ''
as $$
declare codigo text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  perform 1 from plano_z_private.convites_equipe c where c.papel = p_papel for update;
  if not found then raise exception 'Papel indisponível para convite.'; end if;
  if exists (select 1 from public.equipe e where e.papel = p_papel and e.ativo and e.auth_user_id is not null) then
    raise exception 'Esta função já possui uma conta ativa.';
  end if;
  update plano_z_private.convites_equipe c
  set codigo_hash = encode(sha256(convert_to(codigo,'UTF8')),'hex'),
    valido_ate = clock_timestamp() + interval '48 hours', usado_em = null
  where c.papel = p_papel;
  return codigo;
end
$$;

create function public.convite_equipe_valido(p_hash text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from plano_z_private.convites_equipe c
    where c.codigo_hash = p_hash and c.valido_ate > now() and c.usado_em is null
  )
$$;

-- Auth insere a conta e vincula o papel na mesma transação. O marcador vem
-- dos metadados administrativos do Auth, que o próprio usuário não pode gravar.
create function plano_z_private.aceitar_convite_equipe() returns trigger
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
  if exists (select 1 from public.equipe e where e.papel = convite.papel and e.ativo and e.auth_user_id is not null) then
    raise exception 'Esta função já possui uma conta ativa.';
  end if;

  insert into public.equipe (email,nome,papel,auth_user_id)
  values (lower(new.email),convite.nome,convite.papel,new.id);

  update plano_z_private.convites_equipe c set usado_em = clock_timestamp()
  where c.papel = convite.papel;
  return new;
end
$$;

create trigger plano_z_aceitar_convite_equipe
after insert or update of raw_app_meta_data on auth.users for each row execute function plano_z_private.aceitar_convite_equipe();

revoke all on function plano_z_private.aceitar_convite_equipe() from public,anon,authenticated,service_role;
revoke all on function public.novo_convite_equipe(text),public.convite_equipe_valido(text) from public,anon,authenticated,service_role;
grant execute on function public.novo_convite_equipe(text) to authenticated;
grant execute on function public.convite_equipe_valido(text) to service_role;

commit;
