-- Up Migration
create table checks (
  id bigserial primary key,
  monitor_id bigint not null references monitors(id) on delete cascade,
  status_code integer,
  response_ms integer not null,
  ok boolean not null,
  error text,
  checked_at timestamptz not null default now()
);

create index checks_monitor_checked_at_idx
  on checks (monitor_id, checked_at desc);

-- Down Migration
drop table checks;