import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

const DATABASE_URL = process.env["DATABASE_URL"];

if (process.env["NODE_ENV"] === "production" && !DATABASE_URL) {
  throw new Error("DATABASE_URL must be configured before starting the PostgreSQL-backed service.");
}

/**
 * Server-only PostgreSQL pool.
 *
 * Keep DATABASE_URL in the server environment. Never expose it through a VITE_
 * variable or send it to the browser.
 */
export const postgresPool = new Pool({
  connectionString: DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  keepAlive: true,
  ssl: { rejectUnauthorized: true },
  application_name: "autopilot-qa",
});

postgresPool.on("error", (error) => {
  // An idle pooled connection can fail outside a request. Log the failure
  // without exposing connection details or credentials.
  console.error("Unexpected PostgreSQL pool error:", error.message);
});

export async function initializePostgres(): Promise<void> {
  if (!DATABASE_URL) {
    throw new Error("DATABASE_URL is required to initialize PostgreSQL.");
  }

  await postgresPool.query("SELECT 1");
}

export async function closePostgres(): Promise<void> {
  await postgresPool.end();
}

export async function queryPostgres<Row extends QueryResultRow = QueryResultRow>(
  text: string,
  values: readonly unknown[] = []
): Promise<QueryResult<Row>> {
  return postgresPool.query<Row>(text, [...values]);
}

export async function withPostgresTransaction<T>(
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await postgresPool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error(
        "PostgreSQL rollback failed:",
        rollbackError instanceof Error ? rollbackError.message : "Unknown rollback error"
      );
    }
    throw error;
  } finally {
    client.release();
  }
}
