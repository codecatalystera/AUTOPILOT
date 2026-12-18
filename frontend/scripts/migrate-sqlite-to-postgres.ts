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

async function insertRows(
  client: PoolClient,
  table: (typeof TABLES)[number],
  rows: Array<Record<string, unknown>>
): Promise<number> {
  if (rows.length === 0) return 0;
  const columns = Object.keys(rows[0]);
  if (columns.length === 0) return 0;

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

  const sqlite = new DatabaseSync(sqlitePath);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: true },
    application_name: "autopilot-sqlite-migration",
  });

  try {
    const sourceRows = new Map<string, Array<Record<string, unknown>>>();
    for (const table of TABLES) {
      const exists = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      if (!exists) throw new Error(`Required SQLite table is missing: ${table}`);
      sourceRows.set(
        table,
        sqlite.prepare(`SELECT * FROM ${quoteIdentifier(table)}`).all() as Array<Record<string, unknown>>
      );
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      try {
        // Prevent concurrent writes while checking and populating the empty destination.
        const lockTargets = [
          ...TABLES.map((table) => `public.${quoteIdentifier(table)}`),
          "public.system_auth_state",
        ];
        await client.query(`LOCK TABLE ${lockTargets.join(", ")} IN ACCESS EXCLUSIVE MODE`);

        // A non-empty destination is never overwritten or merged implicitly.
        for (const table of TABLES) {
          const result = await client.query<{ count: string }>(
            `SELECT count(*)::text AS count FROM public.${quoteIdentifier(table)}`
          );
          if (Number(result.rows[0]?.count || 0) !== 0) {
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

        const counts: Record<string, number> = {};
        for (const table of TABLES) {
          counts[table] = await insertRows(client, table, sourceRows.get(table) || []);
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
          if (Number(result.rows[0]?.count || 0) !== counts[table]) {
            throw new Error(`Post-migration row-count verification failed for ${table}.`);
          }
        }

        // Verify the singleton authentication secrets, not only its row count.
        const migratedAuthState = await client.query<{
          team_code_salt: string;
          team_code_hash: string;
          team_code_updated_at: string;
          totp_secret: string;
        }>(
          `SELECT team_code_salt, team_code_hash, team_code_updated_at, totp_secret
           FROM public.system_auth_state WHERE singleton_key = 'primary'`
        );
        const migratedAuth = migratedAuthState.rows[0];
        if (
          !migratedAuth ||
          migratedAuth.team_code_salt !== authState.teamCodeSalt ||
          migratedAuth.team_code_hash !== authState.teamCodeHash ||
          new Date(migratedAuth.team_code_updated_at).toISOString() !==
            new Date(authState.teamCodeUpdatedAt).toISOString() ||
          migratedAuth.totp_secret !== authState.totpSecret
        ) {
          throw new Error("Post-migration authentication-state verification failed.");
        }

        await client.query("COMMIT");
        console.log("SQLite to PostgreSQL migration completed.");
        console.table(counts);
        console.log("system_auth_state: 1 row migrated; existing team-code and TOTP values preserved.");
      } catch (error) {
        await client.query("ROLLBACK");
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
    "SQLite to PostgreSQL migration failed:",
    error instanceof Error ? error.message : "Unknown error"
  );
  process.exitCode = 1;
});
