-- Academia em Casa: tabelas e regras do banco.
-- O banco é compartilhado com os outros apps da família: tudo daqui começa com "acad_" (ou eh_acad...) e nada
-- dos outros apps é alterado. Para recriar: cole no SQL Editor e clique em "Run", depois rode exercicios.sql.
-- Pode rodar mais de uma vez.

-- ===== Quem pode usar o app (separado da lista dos outros apps) =====
create table if not exists public.acad_equipe (
  email text primary key,
  admin boolean not null default false,
  adicionado_em timestamptz default now()
);

create or replace function public.eh_academia() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.acad_equipe where email = lower(auth.jwt() ->> 'email'));
$$;
create or replace function public.eh_acad_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.acad_equipe where email = lower(auth.jwt() ->> 'email') and admin);
$$;

-- O horário de alteração é sempre o do servidor (a sincronização depende disso).
create or replace function public.acad_marca_atualizacao() returns trigger
language plpgsql set search_path = public as $$
begin
  new.atualizado_em := clock_timestamp();
  return new;
end $$;

-- ===== Membros da família (cada um com seus planos) =====
create table if not exists public.acad_membros (
  id text primary key,
  nome text not null default '',
  cor text,
  ordem integer not null default 0,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);

-- ===== Biblioteca de exercícios =====
create table if not exists public.acad_exercicios (
  id text primary key,
  nome text not null default '',
  alvo text,                 -- Bíceps, Tríceps, Ombro...
  equipamento text,          -- Nenhum, Halter, Máquina, Banco...
  figura text,               -- nome da animação em img/ex/<figura>.svg
  imagem_url text,           -- link opcional para uma imagem/GIF própria
  dicas text,
  unidade text not null default 'reps',  -- 'reps' ou 'seg' (exercícios de tempo, ex.: prancha)
  padrao boolean not null default false, -- veio com o app
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);

-- ===== Planos de treino =====
create table if not exists public.acad_planos (
  id text primary key,
  membro_id text not null references public.acad_membros(id) on delete cascade,
  nome text not null default '',
  dias smallint[] not null default '{}',  -- dias da semana: 0 = domingo ... 6 = sábado
  descanso_seg integer not null default 60,
  ordem integer not null default 0,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);
create index if not exists acad_planos_membro_idx on public.acad_planos (membro_id);

-- ===== Exercícios dentro de cada plano =====
create table if not exists public.acad_plano_itens (
  id text primary key,
  plano_id text not null references public.acad_planos(id) on delete cascade,
  exercicio_id text not null references public.acad_exercicios(id),
  ordem integer not null default 0,        -- ordem de execução
  series integer not null default 3,
  reps integer not null default 12,        -- repetições (ou segundos, se o exercício for de tempo)
  carga_kg numeric,                        -- carga desejada (halter: por halter; máquina: total)
  placas integer,                          -- máquina: quantidade de placas (cada placa = peso definido no app, padrão 7 kg)
  descanso_seg integer,                    -- vazio = usa o descanso do plano
  obs text,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);
create index if not exists acad_plano_itens_plano_idx on public.acad_plano_itens (plano_id);

-- ===== Treinos feitos (histórico e treino em andamento) =====
create table if not exists public.acad_treinos (
  id text primary key,
  plano_id text references public.acad_planos(id) on delete set null,
  membro_id text references public.acad_membros(id) on delete cascade,
  plano_nome text,
  inicio timestamptz,
  fim timestamptz,                         -- vazio = em andamento
  itens jsonb not null default '[]',       -- cópia dos exercícios do plano no momento do treino
  feitas jsonb not null default '{}',      -- séries concluídas por item: {"<item_id>": 2}
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);
create index if not exists acad_treinos_membro_idx on public.acad_treinos (membro_id);

-- ===== Configurações da família (ex.: peso da placa) =====
create table if not exists public.acad_config (
  id text primary key,
  valor jsonb,
  atualizado_em timestamptz default now()
);

-- ===== Gatilhos de horário + índices de sincronização =====
create or replace trigger acad_membros_atualizado before insert or update on public.acad_membros for each row execute function public.acad_marca_atualizacao();
create index if not exists acad_membros_atualizado_idx on public.acad_membros (atualizado_em);
create or replace trigger acad_exercicios_atualizado before insert or update on public.acad_exercicios for each row execute function public.acad_marca_atualizacao();
create index if not exists acad_exercicios_atualizado_idx on public.acad_exercicios (atualizado_em);
create or replace trigger acad_planos_atualizado before insert or update on public.acad_planos for each row execute function public.acad_marca_atualizacao();
create index if not exists acad_planos_atualizado_idx on public.acad_planos (atualizado_em);
create or replace trigger acad_plano_itens_atualizado before insert or update on public.acad_plano_itens for each row execute function public.acad_marca_atualizacao();
create index if not exists acad_plano_itens_atualizado_idx on public.acad_plano_itens (atualizado_em);
create or replace trigger acad_treinos_atualizado before insert or update on public.acad_treinos for each row execute function public.acad_marca_atualizacao();
create index if not exists acad_treinos_atualizado_idx on public.acad_treinos (atualizado_em);
create or replace trigger acad_config_atualizado before insert or update on public.acad_config for each row execute function public.acad_marca_atualizacao();
create index if not exists acad_config_atualizado_idx on public.acad_config (atualizado_em);

-- ===== Regras de acesso: só e-mails da equipe do Academia leem e gravam =====
alter table public.acad_equipe enable row level security;
alter table public.acad_membros enable row level security;
alter table public.acad_exercicios enable row level security;
alter table public.acad_planos enable row level security;
alter table public.acad_plano_itens enable row level security;
alter table public.acad_treinos enable row level security;
alter table public.acad_config enable row level security;

do $$
declare t text;
begin
  foreach t in array array['membros','exercicios','planos','plano_itens','treinos','config'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'acad_' || t and policyname = 'acad_' || t || '_equipe') then
      execute format('create policy %I on public.%I for all to authenticated using ((select public.eh_academia())) with check ((select public.eh_academia()))', 'acad_' || t || '_equipe', 'acad_' || t);
    end if;
  end loop;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'acad_equipe') then
    create policy acad_equipe_ver on public.acad_equipe for select to authenticated using ((select public.eh_academia()));
    create policy acad_equipe_incluir on public.acad_equipe for insert to authenticated with check ((select public.eh_acad_admin()));
    create policy acad_equipe_alterar on public.acad_equipe for update to authenticated using ((select public.eh_acad_admin())) with check ((select public.eh_acad_admin()));
    create policy acad_equipe_remover on public.acad_equipe for delete to authenticated using ((select public.eh_acad_admin()) and email <> lower(auth.jwt() ->> 'email'));
  end if;
end $$;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.acad_equipe, public.acad_membros, public.acad_exercicios, public.acad_planos,
  public.acad_plano_itens, public.acad_treinos, public.acad_config to authenticated;
revoke execute on function public.eh_academia(), public.eh_acad_admin() from public, anon;
grant execute on function public.eh_academia(), public.eh_acad_admin() to authenticated;

-- ===== Primeiro administrador =====
-- Troque pelo seu e-mail se for recriar o banco. Os demais são adicionados pelo próprio app (Ajustes → Família).
-- insert into public.acad_equipe (email, admin) values ('seu-email@exemplo.com', true) on conflict (email) do nothing;
