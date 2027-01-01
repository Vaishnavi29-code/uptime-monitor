-- Up Migration
create table check_rollups (
  monitor_id bigint not null references monitors(id) on delete cascade,
  hour timestamptz not null,
  total integer not null,
  ok_count integer not null,
  ok_ms_sum bigint not null,
  primary key (monitor_id, hour)
);

-- Down Migration
drop table check_rollups;