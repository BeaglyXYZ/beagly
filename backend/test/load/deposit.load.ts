import { createSessionKey, getDepositWithSessionInstructions, sessionExpiry } from "@beagly/client";
import { createNoopSigner, generateKeyPairSigner } from "@solana/kit";
import { USDC } from "../../../contract/tests-e2e/harness.ts";
import { haveProgram, PROGRAM_SO, post, startRelayEnv, wireOf } from "../integration/relay-env.ts";

const N = Number(process.env.DEPOSIT_LOAD_WALLETS ?? 32);
const IP_BURST = 12;
const IP_MAX = 3;

if (!haveProgram) {
  console.log(`not run: no program binary at ${PROGRAM_SO}`);
  process.exit(0);
}
const r = await startRelayEnv("deposit_load", {
  quickSize: 4,
  limits: {
    perIpPerMinute: 10_000,
    depositIpMaxPerDay: IP_MAX,
    depositMaxCreationsPerDay: 10_000,
    confirmTimeoutMs: 60_000,
  },
});
try {
  const now = (await r.env.clock()).unixTimestamp;
  const wire = async () => {
    const owner = await generateKeyPairSigner();
    const ownerToken = await r.env.usdcAccount(owner.address, 100n * USDC);
    const { signer } = await createSessionKey();
    return {
      owner: owner.address,
      tx: await wireOf(
        r,
        await getDepositWithSessionInstructions({
          owner,
          payer: createNoopSigner(r.env.relayer.address),
          mint: r.env.mint,
          ownerToken,
          amount: 10n * USDC,
          sessionKey: signer.address,
          expiry: sessionExpiry(now, 24),
          limit: 10n * USDC,
        }),
      ),
    };
  };
  const timed = async (tx: string, ip: string) => {
    const t = performance.now();
    const res = await post<unknown>(r, "/v1/relay/deposit", tx, ip);
    return { status: res.status, ms: performance.now() - t };
  };
  const txs = await Promise.all(Array.from({ length: N }, wire));
  const t0 = performance.now();
  const res = await Promise.all(
    txs.flatMap((w, i) => [timed(w.tx, `10.2.0.${i}`), timed(w.tx, `10.2.0.${i}`)]),
  );
  const wall = performance.now() - t0;
  const ms = res.map((x) => x.ms).sort((a, b) => a - b);
  const q = (x: number) => ms[Math.min(ms.length - 1, Math.floor(x * ms.length))]?.toFixed(0);
  const ok = res.filter((x) => x.status === 200).length;
  const [rows] =
    await r.gs`SELECT count(*)::int AS n FROM sponsored_deposits WHERE status = 'confirmed' AND creates_account`;
  console.log(
    `deposit: ${N} wallets x 2 parallel submits, ${ok}/${2 * N} ok, accounts created ${rows?.n}, wall ${wall.toFixed(0)} ms, p50 ${q(0.5)} ms, p95 ${q(0.95)} ms`,
  );
  const burst = await Promise.all(Array.from({ length: IP_BURST }, wire));
  const b = await Promise.all(burst.map((w) => timed(w.tx, "10.3.0.1")));
  const bOk = b.filter((x) => x.status === 200).length;
  const bLimited = b.filter((x) => x.status === 429).length;
  console.log(
    `deposit: ${IP_BURST} wallets from one IP in parallel, ${bOk} ok, ${bLimited} ip_limit (limit ${IP_MAX})`,
  );
  if (ok !== 2 * N || rows?.n !== N || bOk !== IP_MAX || bLimited !== IP_BURST - IP_MAX)
    process.exitCode = 1;
} finally {
  await r.close();
}
