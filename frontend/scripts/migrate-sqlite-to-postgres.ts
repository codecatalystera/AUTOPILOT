import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool, type PoolClient } from "pg";

const rootDir = process.cwd();
const sqlitePath = path.resolve(
  process.env["SQLITE_DB_PATH"] || path.join(rootDir, ".autopilot-qa.db")
);
const authStatePath = path.resolve(
  process.env["AUTH_STATE_PATH"] || path.join(rootDir, ".autopilot-auth.json")
);
const databaseUrl = process.env["DATABASE_URL"];
const dryRun = process.argv.includes("--dry-run");

const AUTH_STATE_COLUMNS = [
  "singleton_key",
  "team_code_salt",
  "team_code_hash",
  "team_code_updated_at",
  "totp_secret",
  "updated_at",
] as const;

const TABLES = [
  "users",
  "oauth_accounts",
  "sessions",
  "email_verifications",
  "password_resets",
  "github_repo_connections",
  "hindsight_events",
  "ai_request_logs",
  "feedback_submissions",
  "admin_audit_logs",
  "admin_totp_secrets",
] as const;

type SourceTable = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
};

type AuthState = {
  teamCodeSalt: string;
  teamCodeHash: string;
  teamCodeUpdatedAt: string;
  totpSecret: string;
};

function quoteIdentifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) {
    throw new Error(`Unexpected SQL identifier: ${value}`);
  }
  return `"${value}"`;
}

function readSourceTable(
  sqlite: DatabaseSync,
  table: (typeof TABLES)[number]
): SourceTable {
  const exists = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  if (!exists) {
    throw new Error(`Required SQLite table is missing: ${table}`);
  }

  const columns = (
    sqlite.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all() as Array<{
      name: string;
    }>
  ).map((column) => column.name);

  if (columns.length === 0) {
    throw new Error(`SQLite table has no readable columns: ${table}`);
  }

  const rows = sqlite
    .prepare(`SELECT * FROM ${quoteIdentifier(table)}`)
    .all() as Array<Record<string, unknown>>;

  for (const [index, row] of rows.entries()) {
    const rowColumns = Object.keys(row).sort();
    const expectedColumns = [...columns].sort();
    if (
      rowColumns.length !== expectedColumns.length ||
      rowColumns.some((column, columnIndex) => column !== expectedColumns[columnIndex])
    ) {
      throw new Error(
        `SQLite row shape mismatch in ${table} at row ${index + 1}; refusing migration.`
      );
    }
  }

  return { columns, rows };
}

async function assertPostgresColumnsMatch(
  client: PoolClient,
  table: (typeof TABLES)[number],
  sourceColumns: string[]
): Promise<void> {
  const result = await client.query<{ column_name: string }>(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position`,
    [table]
  );
  const destinationColumns = result.rows.map((row) => row.column_name);

  if (destinationColumns.length === 0) {
    throw new Error(`Destination table public.${table} is missing or has no columns.`);
  }

  const sourceSet = new Set(sourceColumns);
  const destinationSet = new Set(destinationColumns);
  const missing = sourceColumns.filter((column) => !destinationSet.has(column));
  const unexpected = destinationColumns.filter((column) => !sourceSet.has(column));

  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `Schema mismatch for public.${table}. Missing in PostgreSQL: ${missing.join(", ") || "none"}; unexpected in PostgreSQL: ${unexpected.join(", ") || "none"}. No rows were written.`
    );
  }
}

async function assertSystemAuthStateColumnsMatch(client: PoolClient): Promise<void> {
  const result = await client.query<{ column_name: string }>(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'system_auth_state'
      ORDER BY ordinal_position`
  );
  const destinationColumns = result.rows.map((row) => row.column_name);
  const expected = new Set<string>(AUTH_STATE_COLUMNS);
  const actual = new Set(destinationColumns);
  const missing = AUTH_STATE_COLUMNS.filter((column) => !actual.has(column));
  const unexpected = destinationColumns.filter((column) => !expected.has(column));

  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `Schema mismatch for public.system_auth_state. Missing in PostgreSQL: ${missing.join(", ") || "none"}; unexpected in PostgreSQL: ${unexpected.join(", ") || "none"}. No rows were written.`
    );
  }
}

async function insertRows(
  client: PoolClient,
  table: (typeof TABLES)[number],
  columns: string[],
  rows: Array<Record<string, unknown>>
): Promise<number> {
  if (rows.length === 0) return 0;

  const columnSql = columns.map(quoteIdentifier).join(", ");
  const tableSql = `public.${quoteIdentifier(table)}`;
  let inserted = 0;

  // Bound statement size for larger log tables while preserving a single transaction.
  for (let offset = 0; offset < rows.length; offset += 200) {
    const batch = rows.slice(offset, offset + 200);
    const values: unknown[] = [];
    const tuples = batch.map((row, rowIndex) => {
      const placeholders = columns.map((column, columnIndex) => {
        values.push(row[column] ?? null);
        return `$${rowIndex * columns.length + columnIndex + 1}`;
      });
      return `(${placeholders.join(", ")})`;
    });

    await client.query(
      `INSERT INTO ${tableSql} (${columnSql}) VALUES ${tuples.join(", ")}`,
      values
    );
    inserted += batch.length;
  }

  return inserted;
}

async function main(): Promise<void> {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required. Set it only in the server-side environment.");
  }
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite database not found: ${sqlitePath}`);
  }
  if (!fs.existsSync(authStatePath)) {
    throw new Error(
      `Auth state file not found: ${authStatePath}. Refusing to initialize new team-code or TOTP secrets during migration.`
    );
  }

  const authState = JSON.parse(fs.readFileSync(authStatePath, "utf8")) as Partial<AuthState>;
  if (
    !authState.teamCodeSalt ||
    !authState.teamCodeHash ||
    !authState.teamCodeUpdatedAt ||
    !authState.totpSecret
  ) {
    throw new Error("Auth state file is incomplete; refusing to migrate authentication state.");
  }

  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: true },
    application_name: dryRun
      ? "autopilot-sqlite-migration-dry-run"
      : "autopilot-sqlite-migration",
  });

  try {
    const sourceTables = new Map<string, SourceTable>();
    for (const table of TABLES) {
      sourceTables.set(table, readSourceTable(sqlite, table));
    }

    const client = await pool.connect();
    try {
      // A dry run is explicitly read-only and does not acquire table locks.
      await client.query(dryRun ? "BEGIN READ ONLY" : "BEGIN");
      try {
        if (!dryRun) {
          // Prevent writes while checking and populating the empty destination.
          const lockTargets = [
            ...TABLES.map((table) => `public.${quoteIdentifier(table)}`),
            "public.system_auth_state",
          ];
          await client.query(`LOCK TABLE ${lockTargets.join(", ")} IN ACCESS EXCLUSIVE MODE`);
        }

        // Validate the full column shape before any insert is attempted.
        for (const table of TABLES) {
          const source = sourceTables.get(table);
          if (!source) throw new Error(`Source table was not loaded: ${table}`);
          await assertPostgresColumnsMatch(client, table, source.columns);
        }
        await assertSystemAuthStateColumnsMatch(client);

        for (const table of TABLES) {
          const result = await client.query<{ count: string }>(
            `SELECT count(*)::text AS count FROM public.${quoteIdentifier(table)}`
          );
          const count = Number(result.rows[0]?.count || 0);
          if (count !== 0) {
            throw new Error(
              `Destination table public.${table} is not empty. Migration stopped without changing data.`
            );
          }
        }

        const authCount = await client.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM public.system_auth_state"
        );
        if (Number(authCount.rows[0]?.count || 0) !== 0) {
          throw new Error(
            "Destination system_auth_state is not empty. Migration stopped without changing data."
          );
        }

        const sourceCounts: Record<string, number> = {};
        for (const table of TABLES) {
          sourceCounts[table] = sourceTables.get(table)?.rows.length ?? 0;
        }

        if (dryRun) {
          await client.query("ROLLBACK");
          console.log("SQLite to PostgreSQL migration preflight passed (read-only; no rows written).");
          console.table(sourceCounts);
          console.log("system_auth_state: 1 row is ready to migrate; values were validated but not written.");
          return;
        }

        const insertedCounts: Record<string, number> = {};
        for (const table of TABLES) {
          const source = sourceTables.get(table);
          if (!source) throw new Error(`Source table was not loaded: ${table}`);
          insertedCounts[table] = await insertRows(client, table, source.columns, source.rows);
        }

        await client.query(
          `INSERT INTO public.system_auth_state
            (singleton_key, team_code_salt, team_code_hash, team_code_updated_at, totp_secret, updated_at)
           VALUES ('primary', $1, $2, $3, $4, now())`,
          [
            authState.teamCodeSalt,
            authState.teamCodeHash,
            authState.teamCodeUpdatedAt,
            authState.totpSecret,
          ]
        );

        for (const table of TABLES) {
          const result = await client.query<{ count: string }>(
            `SELECT count(*)::text AS count FROM public.${quoteIdentifier(table)}`
          );
          if (Number(result.rows[0]?.count || 0) !== insertedCounts[table]) {
            throw new Error(`Post-migration row-count verification failed for ${table}.`);
          }
        }
        const migratedAuthCount = await client.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM public.system_auth_state"
        );
        if (Number(migratedAuthCount.rows[0]?.count || 0) !== 1) {
          throw new Error("Post-migration row-count verification failed for system_auth_state.");
        }

        await client.query("COMMIT");
        console.log("SQLite to PostgreSQL migration completed.");
        console.table(insertedCounts);
        console.log("system_auth_state: 1 row migrated; existing team-code and TOTP values preserved.");
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error(
            "Migration rollback failed:",
            rollbackError instanceof Error ? rollbackError.message : "Unknown rollback error"
          );
        }
        throw error;
      }
    } finally {
      client.release();
    }
  } finally {
    sqlite.close();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    dryRun ? "SQLite to PostgreSQL migration preflight failed:" : "SQLite to PostgreSQL migration failed:",
    error instanceof Error ? error.message : "Unknown error"
  );
  process.exitCode = 1;
});
