begin;

alter table plano_z_private.convites_equipe
  drop constraint convites_equipe_papel_check,
  add constraint convites_equipe_papel_check check (papel in ('atendimento','producao','conteudo'));

insert into plano_z_private.convites_equipe (papel,nome) values ('atendimento','Rodrigo');

commit;
