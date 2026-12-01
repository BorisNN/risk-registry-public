-- Ключи программного обмена. Секрет хранится только как хеш.

create table if not exists api_keys (
  id text primary key,
  label text not null,
  prefix text not null,
  token_hash text not null unique,
  scope text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
