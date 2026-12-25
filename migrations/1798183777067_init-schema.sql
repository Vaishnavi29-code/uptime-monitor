-- Up Migration
create table users (
  id bigserial primary key,
  email text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table monitors (
  id bigserial primary key,
  user_id bigint not null references users(id) on delete cascade,
  name text not null,
  url text not null,
  interval_seconds integer not null check (interval_seconds >= 60),
  expected_status integer not null default 200,
  timeout_ms integer not null default 10000,
  state text not null default 'unknown'
    check (state in ('unknown', 'up', 'down')),
  consecutive_failures integer not null default 0,
  is_active boolean not null default true,
  slug text not null unique,
  created_at timestamptz not null default now()
);

create index monitors_user_id_idx on monitors (user_id);

-- Down Migration
drop table monitors;
drop table users;