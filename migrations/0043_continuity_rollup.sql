-- Фиксация состава локальных BIA и планов. Это не утверждение и не пересчёт сроков.

create table if not exists continuity_consolidations (
  id serial primary key,
  title text not null,
  note text not null default '',
  composition jsonb not null,
  created_by text not null,
  author_label text not null default '',
  created_at timestamptz not null default now()
);
