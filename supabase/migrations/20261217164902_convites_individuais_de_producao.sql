begin;

alter table plano_z_private.convites_equipe add column chave text;
update plano_z_private.convites_equipe set chave = papel;
alter table plano_z_private.convites_equipe
  drop constraint convites_equipe_pkey,
  add primary key (chave);

insert into plano_z_private.convites_equipe (chave,papel,nome) values ('nicolas','producao','Nícolas');

create or replace function public.novo_convite_equipe(p_papel text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  alvo plano_z_private.convites_equipe;
  codigo text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  select * into alvo from plano_z_private.convites_equipe c where c.chave = p_papel for update;
  if not found then raise exception 'Papel indisponível para convite.'; end if;
  if exists (select 1 from public.equipe e where lower(btrim(e.nome)) = lower(alvo.nome) and plano_z_private.papel_de_trabalho(e) = alvo.papel and e.ativo and e.auth_user_id is not null) then
    raise exception 'Esta pessoa já possui uma conta ativa na função.';
  end if;
  update plano_z_private.convites_equipe c
  set codigo_hash = encode(sha256(convert_to(codigo,'UTF8')),'hex'),
    valido_ate = clock_timestamp() + interval '48 hours', usado_em = null
  where c.chave = alvo.chave;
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
  if exists (select 1 from public.equipe e where lower(btrim(e.nome)) = lower(convite.nome) and plano_z_private.papel_de_trabalho(e) = convite.papel and e.ativo and e.auth_user_id is not null) then
    raise exception 'Esta pessoa já possui uma conta ativa na função.';
  end if;

  insert into public.equipe (email,nome,papel,auth_user_id)
  values (lower(new.email),convite.nome,convite.papel,new.id);

  update plano_z_private.convites_equipe c set usado_em = clock_timestamp()
  where c.chave = convite.chave;
  return new;
end
$$;

commit;
