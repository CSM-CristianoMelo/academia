-- Academia em Casa: tabelas e regras do banco.
-- Já aplicado no projeto Supabase "academia". Para recriar em outro projeto: cole no SQL Editor e clique em "Run",
-- depois rode exercicios.sql. Pode rodar mais de uma vez.

-- ===== Quem pode usar o app (e-mails da família) =====
create table if not exists public.familia (
  email text primary key,
  admin boolean not null default false,
  adicionado_em timestamptz default now()
);

create or replace function public.eh_familia() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.familia where email = lower(auth.jwt() ->> 'email'));
$$;
create or replace function public.eh_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.familia where email = lower(auth.jwt() ->> 'email') and admin);
$$;

-- O horário de alteração é sempre o do servidor (a sincronização depende disso).
create or replace function public.marca_atualizacao() returns trigger
language plpgsql set search_path = public as $$
begin
  new.atualizado_em := clock_timestamp();
  return new;
end $$;

-- ===== Membros da família (cada um com seus planos) =====
create table if not exists public.membros (
  id text primary key,
  nome text not null default '',
  cor text,
  ordem integer not null default 0,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);

-- ===== Biblioteca de exercícios =====
create table if not exists public.exercicios (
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
create table if not exists public.planos (
  id text primary key,
  membro_id text not null references public.membros(id) on delete cascade,
  nome text not null default '',
  dias smallint[] not null default '{}',  -- dias da semana: 0 = domingo ... 6 = sábado
  descanso_seg integer not null default 60,
  ordem integer not null default 0,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);
create index if not exists planos_membro_idx on public.planos (membro_id);

-- ===== Exercícios dentro de cada plano =====
create table if not exists public.plano_itens (
  id text primary key,
  plano_id text not null references public.planos(id) on delete cascade,
  exercicio_id text not null references public.exercicios(id),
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
create index if not exists plano_itens_plano_idx on public.plano_itens (plano_id);

-- ===== Treinos feitos (histórico e treino em andamento) =====
create table if not exists public.treinos (
  id text primary key,
  plano_id text references public.planos(id) on delete set null,
  membro_id text references public.membros(id) on delete cascade,
  plano_nome text,
  inicio timestamptz,
  fim timestamptz,                         -- vazio = em andamento
  itens jsonb not null default '[]',       -- cópia dos exercícios do plano no momento do treino
  feitas jsonb not null default '{}',      -- séries concluídas por item: {"<item_id>": 2}
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);
create index if not exists treinos_membro_idx on public.treinos (membro_id);

-- ===== Configurações da família (ex.: peso da placa) =====
create table if not exists public.config (
  id text primary key,
  valor jsonb,
  atualizado_em timestamptz default now()
);

-- Gatilhos de horário + índices de sincronização
do $$
declare t text;
begin
  foreach t in array array['membros','exercicios','planos','plano_itens','treinos','config'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_atualizado', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.marca_atualizacao()', t || '_atualizado', t);
    execute format('create index if not exists %I on public.%I (atualizado_em)', t || '_atualizado_idx', t);
  end loop;
end $$;

-- ===== Regras de acesso: só e-mails da família leem e gravam =====
do $$
declare t text;
begin
  foreach t in array array['membros','exercicios','planos','plano_itens','treinos','config'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', 'familia_' || t, t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.eh_familia())) with check ((select public.eh_familia()))', 'familia_' || t, t);
  end loop;
end $$;

alter table public.familia enable row level security;
drop policy if exists familia_ver on public.familia;
create policy familia_ver on public.familia for select to authenticated using ((select public.eh_familia()));
drop policy if exists familia_incluir on public.familia;
create policy familia_incluir on public.familia for insert to authenticated with check ((select public.eh_admin()));
drop policy if exists familia_alterar on public.familia;
create policy familia_alterar on public.familia for update to authenticated using ((select public.eh_admin())) with check ((select public.eh_admin()));
drop policy if exists familia_remover on public.familia;
create policy familia_remover on public.familia for delete to authenticated using ((select public.eh_admin()) and email <> lower(auth.jwt() ->> 'email'));

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.familia, public.membros, public.exercicios, public.planos,
  public.plano_itens, public.treinos, public.config to authenticated;
revoke execute on function public.eh_familia(), public.eh_admin() from public, anon;
grant execute on function public.eh_familia(), public.eh_admin() to authenticated;

-- ===== Primeiro administrador =====
-- Troque pelo seu e-mail se for recriar o banco. Os demais são adicionados pelo próprio app (Ajustes → Família).
-- insert into public.familia (email, admin) values ('seu-email@exemplo.com', true) on conflict (email) do nothing;
