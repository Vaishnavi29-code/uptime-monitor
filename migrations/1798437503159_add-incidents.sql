-- Up Migration
create table incidents (
  id bigserial primary key,
  monitor_id bigint not null references monitors(id) on delete cascade,
  started_at timestamptz not null default now(),
  resolved_at timestamptz,
  cause text
);

-- At most one open incident per monitor
create unique index incidents_one_open_per_monitor
  on incidents (monitor_id)
  where resolved_at is null;

create index incidents_monitor_started_idx
  on incidents (monitor_id, started_at desc);

-- Down Migration
drop table incidents;