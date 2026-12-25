import { Client, type ClientConfig } from 'pg';

/**
 * One-time move to a new database (e.g. a new hosting region). When the old database is connected under
 * LEGACY_DATABASE_URL(_UNPOOLED) and the new one is still empty, copies every row across in foreign-key
 * order, inside one transaction. The old database is only read, never changed. Runs from migrate.ts after
 * the migrations, so both sides have the same tables.
 */
export async function copyLegacy(target: Client, legacyUrl = process.env.LEGACY_DATABASE_URL_UNPOOLED || process.env.LEGACY_DATABASE_URL) {
  if (!legacyUrl) return { copied: false, reason: 'no legacy database connected' };
  const count = async (c: Client, sql: string) => Number((await c.query(sql)).rows[0].n);
  if ((await count(target, 'select count(*) n from users')) + (await count(target, 'select count(*) n from organizations')) > 0) {
    return { copied: false, reason: 'the new database already has data' };
  }
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(legacyUrl);
  const source = new Client({ connectionString: legacyUrl, ssl: local ? undefined : { rejectUnauthorized: true } } as ClientConfig);
  await source.connect();
  try {
    await source.query('begin transaction isolation level repeatable read read only');
    const tables = (await target.query(
      "select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'",
    )).rows.map((r) => r.tablename as string);
    const edges = (await target.query(
      "select conrelid::regclass::text child, confrelid::regclass::text parent from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace and conrelid <> confrelid",
    )).rows as { child: string; parent: string }[];
    const order = topoSort(tables, edges);

    await target.query('begin');
    const report: Record<string, number> = {};
    for (const t of order) {
      const cols = (await target.query(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position", [t],
      )).rows.map((r) => r.column_name as string);
      const srcCols = new Set((await source.query(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [t],
      )).rows.map((r) => r.column_name as string));
      const shared = cols.filter((c) => srcCols.has(c));
      if (shared.length === 0) continue;
      const list = shared.map((c) => `"${c}"`).join(', ');
      const data = (await source.query(`select coalesce(json_agg(t), '[]'::json)::text j from (select ${list} from "${t}") t`)).rows[0].j as string;
      const res = await target.query(`insert into "${t}" (${list}) select ${list} from json_populate_recordset(null::"${t}", $1::json)`, [data]);
      report[t] = res.rowCount ?? 0;
    }
    await target.query('commit');
    return { copied: true, rows: report };
  } catch (e) {
    await target.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    await source.query('rollback').catch(() => undefined);
    await source.end();
  }
}

/** Parents before children. Throws on a cycle, since a partial copy would be worse than none. */
export function topoSort(tables: string[], edges: { child: string; parent: string }[]) {
  const deps = new Map(tables.map((t) => [t, new Set<string>()]));
  for (const { child, parent } of edges) if (deps.has(child) && deps.has(parent)) deps.get(child)!.add(parent);
  const out: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (t: string) => {
    if (state.get(t) === 'done') return;
    if (state.get(t) === 'visiting') throw new Error(`Foreign keys form a cycle at ${t}`);
    state.set(t, 'visiting');
    for (const p of deps.get(t)!) visit(p);
    state.set(t, 'done');
    out.push(t);
  };
  for (const t of [...tables].sort()) visit(t);
  return out;
}
