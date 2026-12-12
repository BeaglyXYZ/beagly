import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const cwd = fileURLToPath(new URL("../..", import.meta.url));
const children: ChildProcess[] = [];

const freePort = async () => {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const port = (s.address() as { port: number }).port;
  s.close();
  return port;
};

function start(extra: Record<string, string>) {
  const child = spawn(process.execPath, ["src/index.ts"], {
    cwd,
    env: {
      PATH: process.env.PATH ?? "",
      COINGECKO_API_KEY: "test-key-not-used",
      DATABASE_URL: url,
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let out = "";
  child.stdout?.on("data", (d) => {
    out += d;
  });
  child.stderr?.on("data", (d) => {
    out += d;
  });
  return { child, out: () => out };
}

after(() => {
  for (const c of children) c.kill();
});

test("the server refuses to start without DAILY_SET_ID", { timeout: 20_000 }, async () => {
  const s = start({ PORT: String(await freePort()) });
  const [code] = await once(s.child, "exit");
  assert.notEqual(code, 0);
  assert.match(s.out(), /DAILY_SET_ID is required/);
});

test("the server refuses DAILY_SET_ID equal to PRACTICE_SET_ID", { timeout: 20_000 }, async () => {
  const s = start({ PORT: String(await freePort()), DAILY_SET_ID: "1", PRACTICE_SET_ID: "1" });
  const [code] = await once(s.child, "exit");
  assert.notEqual(code, 0);
  assert.match(s.out(), /DAILY_SET_ID must differ from PRACTICE_SET_ID/);
});

test("the server refuses to start in production without PUBLIC_API_URL", {
  timeout: 20_000,
}, async () => {
  const s = start({ PORT: String(await freePort()), DAILY_SET_ID: "4", NODE_ENV: "production" });
  const [code] = await once(s.child, "exit");
  assert.notEqual(code, 0);
  assert.match(s.out(), /PUBLIC_API_URL is required when NODE_ENV=production/);
});

test("oversized bodies on /v1 get 413 JSON from the running server", {
  timeout: 30_000,
}, async () => {
  const port = await freePort();
  const s = start({ PORT: String(port), DAILY_SET_ID: "4" });
  for (let i = 0; i < 100 && !s.out().includes("beagly backend on"); i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.match(s.out(), /beagly backend on/);
  for (const [path, size] of [
    ["/v1/practice/predict", 150 * 1024],
    ["/v1/practice/predict", 5 * 1024 * 1024],
    ["/v1/faucet", 150 * 1024],
  ] as const) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: "x".repeat(size) }),
    });
    assert.equal(r.status, 413, `${path} ${size}`);
    assert.equal(((await r.json()) as { error: { code: string } }).error.code, "payload_too_large");
  }
});
