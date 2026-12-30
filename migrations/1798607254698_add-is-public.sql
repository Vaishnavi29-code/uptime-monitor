-- Up Migration
alter table monitors add column is_public boolean not null default false;

-- Down Migration
alter table monitors drop column is_public;