import postgres from "postgres";

// Postgres access for the dataset pipeline. Every table lives in one schema (default `dataset`),
// selected through search_path so tests can run the same migrations in a throwaway schema.
export type Sql = postgres.Sql;

const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/;

export function assertSchemaName(schema: string): string {
  if (!SCHEMA_RE.test(schema)) throw new Error(`invalid schema name: ${schema}`);
  return schema;
}

/** `readOnly` makes Postgres refuse every write on the connection (read-only commands, tests). */
export function openDb(url: string, schema = "dataset", o: { readOnly?: boolean } = {}): Sql {
  assertSchemaName(schema);
  return postgres(url, {
    max: 8,
    onnotice: () => {},
    connection: {
      search_path: schema,
      ...(o.readOnly ? { default_transaction_read_only: true } : {}),
    },
    // Bigint columns (unix seconds) come back as JS numbers; they fit well within 2^53.
    types: {
      bigint: {
        to: 20,
        from: [20],
        serialize: (x: number | bigint) => x.toString(),
        parse: (x: string) => Number(x),
      },
    },
  });
}
