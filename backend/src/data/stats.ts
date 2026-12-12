// Collection summary: calls per task, and qualifying cards (one per token) by venue and label.
import type { Sql } from "./db.ts";

export async function stats(sql: Sql, ruleVersion = "R7v1") {
  const calls = await sql`
    SELECT task, count(*)::int AS calls, sum(credits)::int AS credits,
      sum((status <> 200)::int)::int AS non_200, round(avg(ms))::int AS avg_ms
    FROM api_calls GROUP BY 1 ORDER BY 2 DESC`;
  const byVenue = await sql`
    WITH one AS (
      SELECT DISTINCT ON (c.base_token) c.venue, o.label
      FROM cards c JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${ruleVersion}
      WHERE c.qualifies ORDER BY c.base_token, c.t0)
    SELECT venue, count(*)::int AS cards, sum((label = 'RUG')::int)::int AS rug,
      sum((label = 'RUN')::int)::int AS run
    FROM one GROUP BY 1 ORDER BY 2 DESC`;
  const screened = await sql`
    SELECT p.dex AS venue, count(*)::int AS screened, count(c.pool_address)::int AS with_card_price,
      coalesce(sum(c.qualifies::int), 0)::int AS qualifying
    FROM pools p
    JOIN ohlcv_fetches f ON f.pool_address = p.pool_address AND f.series_pool = p.pool_address
    LEFT JOIN cards c ON c.pool_address = p.pool_address
    GROUP BY 1 ORDER BY 1`;
  return { calls, byVenue, screened };
}
