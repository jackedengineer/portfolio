-- The site's database role: it reads and writes rows, and nothing else (spec/SPEC-cloudflare-hosting.md, "Database").
-- Run it as the owner role, the one that applies the migrations: "alter default privileges" below covers the
-- tables that role creates later. It can be run again and changes nothing the second time. It sets no password;
-- scripts/db-app-role.ts does that, sending Postgres a SCRAM verifier, never the password itself.

do $$
begin
  if not exists (select from pg_roles where rolname = 'jacked_app') then
    create role jacked_app login;
  end if;
end
$$;

-- A new role has no special attributes (superuser, create role, create database, replication, bypass row
-- security), and an owner without them may not name them, even to switch them off; the check reads them.
-- It inherits nothing from roles it may later be made a member of.
alter role jacked_app login noinherit;

-- Hyperdrive pools in transaction mode and drops per-session settings, so the limit is the role's (ADR-001).
alter role jacked_app set statement_timeout = '10s';

do $$
begin
  execute format('grant connect on database %I to jacked_app', current_database());
end
$$;

-- Whatever was granted before, by hand or by an older version of this file, is taken back first, so a second
-- run leaves exactly these rights.
revoke all on all tables in schema public from jacked_app;
revoke all on all sequences in schema public from jacked_app;
revoke create on schema public from jacked_app;

grant usage on schema public to jacked_app;
grant select, insert, update, delete on all tables in schema public to jacked_app;
grant usage, select on all sequences in schema public to jacked_app;

alter default privileges in schema public grant select, insert, update, delete on tables to jacked_app;
alter default privileges in schema public grant usage, select on sequences to jacked_app;
