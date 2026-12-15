-- The site's database role: it reads and writes rows, and nothing else (spec/SPEC-cloudflare-hosting.md, "Database").
-- Run it as the owner role, the one that applies the migrations: "alter default privileges" below covers the
-- tables that role creates later. Each run first takes back everything the role was given, by hand or by an
-- older version of this file, then grants exactly what follows, so a second run changes nothing. It runs in one
-- transaction, and anything it cannot take back is an error, so a run either finishes or keeps nothing. The
-- deploy runs it every time, which also puts back any setting the role changed on itself. It does not touch the
-- password, which the role may also change; scripts/db-app-role.ts --new-password sets one, sending Postgres a
-- SCRAM verifier, never the password itself.

do $$
begin
  if not exists (select from pg_roles where rolname = 'jacked_app') then
    create role jacked_app login;
  end if;
end
$$;

-- A new role has no special attributes. One it was given since is switched off; an owner without that attribute
-- itself may not do so, which is an error, and the run stops. Attributes it does not hold are left unnamed,
-- because an owner without them may not name them, even to switch them off. The check reads them all.
alter role jacked_app login noinherit;
do $$
declare
  attribute record;
begin
  for attribute in
    select unnest(array['nosuperuser', 'nocreaterole', 'nocreatedb', 'noreplication', 'nobypassrls']) as off,
           unnest(array[rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls]) as held
    from pg_roles where rolname = 'jacked_app'
  loop
    if attribute.held then
      execute format('alter role jacked_app %s', attribute.off);
    end if;
  end loop;
end
$$;

-- It belongs to no other role. NOINHERIT alone would not do: since Postgres 16 it only sets the default for
-- memberships granted later, and a member can still SET ROLE. Postgres refuses to take back a membership the
-- owner may not manage, and only warns about one recorded under another grantor, so a membership still there
-- afterwards is made an error here: the run stops and keeps nothing (docs/runbook.md, "The database role").
do $$
declare
  membership record;
begin
  for membership in
    select r.rolname from pg_auth_members m join pg_roles r on r.oid = m.roleid where m.member = 'jacked_app'::regrole
  loop
    execute format('revoke %I from jacked_app', membership.rolname);
  end loop;
  if exists (select from pg_auth_members where member = 'jacked_app'::regrole) then
    raise exception 'jacked_app still belongs to another role, and this role may not take it back';
  end if;
end
$$;

-- Its only setting. A role may change its own settings, for every database or for one, so the deploy puts them
-- back each time. Hyperdrive pools in transaction mode and drops per-session settings, so the limit is the
-- role's (ADR-001).
do $$
declare
  setting record;
begin
  for setting in
    select d.datname from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
    where s.setrole = 'jacked_app'::regrole
  loop
    execute format('alter role jacked_app in database %I reset all', setting.datname);
  end loop;
end
$$;
alter role jacked_app reset all;
alter role jacked_app set statement_timeout = '10s';

-- Take back everything, here and for objects created later.
revoke all on all tables in schema public from jacked_app;
revoke all on all sequences in schema public from jacked_app;
revoke all on all functions in schema public from jacked_app;
revoke all on schema public from jacked_app;
do $$
begin
  execute format('revoke all on database %I from jacked_app', current_database());
end
$$;
alter default privileges revoke all on tables from jacked_app;
alter default privileges revoke all on sequences from jacked_app;
alter default privileges revoke all on functions from jacked_app;
alter default privileges in schema public revoke all on tables from jacked_app;
alter default privileges in schema public revoke all on sequences from jacked_app;
alter default privileges in schema public revoke all on functions from jacked_app;

-- What every role gets unless told otherwise: temporary tables in this database, and running any function the
-- owner creates later. The site needs neither.
do $$
begin
  execute format('revoke temporary on database %I from public', current_database());
end
$$;
alter default privileges revoke execute on functions from public;

-- Then exactly what the site needs: rows, now and in tables later migrations add.
do $$
begin
  execute format('grant connect on database %I to jacked_app', current_database());
end
$$;
grant usage on schema public to jacked_app;
grant select, insert, update, delete on all tables in schema public to jacked_app;
grant usage, select on all sequences in schema public to jacked_app;
alter default privileges in schema public grant select, insert, update, delete on tables to jacked_app;
alter default privileges in schema public grant usage, select on sequences to jacked_app;
