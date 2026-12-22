import { appRoleSql } from "./app-role";
import { checkAppRoleGrants, type CheckResult, type Run } from "./app-role-check";

/**
 * Sets up the site's role and its grants (scripts/db-app-role.sql) in one transaction, then reads back what
 * the role holds. Run as the role that owns the tables: the default privileges in the SQL cover only the
 * tables of the role that grants them. `pnpm db:app-role` and every deploy, after its migrations, use this.
 */
export async function applyAppRole(run: Run): Promise<CheckResult[]> {
  const { rows } = await run(
    "select current_user as me, (select tableowner from pg_tables where schemaname = 'public' and tablename = 'note') as owner",
  );
  const [{ me, owner }] = rows as { me: string; owner: string | null }[];
  if (owner === null) throw new Error("The database has no note table yet. Apply the migrations first.");
  if (me !== owner) throw new Error(`Run this as the role that owns the tables (${owner}), not ${me}.`);

  await run("begin");
  try {
    await run(appRoleSql());
    await run("commit");
  } catch (error) {
    await run("rollback");
    // Postgres's reason names roles and rights, never data or connection details. The usual one is a right
    // only a superuser can take back, which the runbook says how to fix.
    const reason = error instanceof Error ? error.message : "no reason given";
    throw new Error(`The role's SQL stopped, and nothing it did was kept. Postgres says: ${reason}. See docs/runbook.md, "The database role".`, {
      cause: error,
    });
  }
  return checkAppRoleGrants(run);
}
