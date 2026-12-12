begin;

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
    valido_ate = clock_timestamp() + interval '48 hours', usado_em = null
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

  insert into public.equipe (email,nome,papel,auth_user_id)
  values (lower(new.email),convite.nome,convite.papel,new.id);

  update plano_z_private.convites_equipe c set usado_em = clock_timestamp()
  where c.papel = convite.papel;
  return new;
end
$$;

do $$
begin
  if exists(select 1 from plano_z_private.convites_equipe where convidar_com_administracao) then
    raise exception 'Confira convites pendentes antes de remover a opção de cadastro privilegiado.';
  end if;
end
$$;
alter table plano_z_private.convites_equipe drop column convidar_com_administracao;
commit;
