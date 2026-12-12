#!/usr/bin/env node
// Rug-or-Run dataset feasibility test against the CoinGecko onchain (GeckoTerminal) Pro API.
//
// Usage:
//   export COINGECKO_API_KEY=...            # never hardcode; read from env only
//   node feasibility.mjs collect             # megafilter: Solana pools created 30-60 days ago, per DEX x time window
//   node feasibility.mjs screen              # hourly pool OHLCV (+ token info and migrated pool for launchpads)
//   node feasibility.mjs deep                # extra fields for a stratified subset (trades, token-currency OHLCV, liquidity events, holders chart)
//   node feasibility.mjs analyze             # build dataset + apply rule sets (no API calls)
//
// Env: RAW_DIR (cache dir, default ./raw), OUT (dataset JSON path), GAP_MS (min ms between calls, default 450),
//      MAX_CALLS (hard budget, default 2300), NOW (ISO, default current time).
// Every response is cached on disk by URL hash, so re-running costs zero calls.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const BASE = 'https://pro-api.coingecko.com/api/v3';
const RAW = process.env.RAW_DIR || path.join(HERE, 'raw');
const OUT = process.env.OUT || path.join(HERE, 'sample-pools.json');
const NOW = process.env.NOW ? Date.parse(process.env.NOW) / 1000 : Math.floor(Date.now() / 1000);
fs.mkdirSync(RAW, { recursive: true });

// ---------------------------------------------------------------- API client
const COUNT_FILE = path.join(RAW, '_callcount.json');
let count = fs.existsSync(COUNT_FILE) ? JSON.parse(fs.readFileSync(COUNT_FILE)).count : 0;
const MAX_CALLS = Number(process.env.MAX_CALLS || 2300);
const GAP = Number(process.env.GAP_MS || 450);
let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const offline = () => process.argv[2] === 'analyze';

async function cg(pathq, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)).toString();
  const url = BASE + pathq + (qs ? '?' + qs : '');
  const file = path.join(RAW, crypto.createHash('sha1').update(url).digest('hex').slice(0, 16) + '.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file)).body;
  if (offline()) return { _status: 'not_fetched' };
  const KEY = process.env.COINGECKO_API_KEY;
  if (!KEY) throw new Error('COINGECKO_API_KEY not set');
  if (count >= MAX_CALLS) throw new Error('call budget exhausted');
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = last + GAP - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    count++;
    fs.writeFileSync(COUNT_FILE, JSON.stringify({ count }));
    let res, text;
    try { res = await fetch(url, { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' } }); text = await res.text(); }
    catch (e) { await sleep(3000); continue; }
    let body; try { body = JSON.parse(text); } catch { body = { _raw: text.slice(0, 500) }; }
    if (res.status === 429 || res.status >= 500) { await sleep(5000 * (attempt + 1)); continue; }
    const out = { url: url.replace(BASE, ''), status: res.status, fetched_at: new Date().toISOString(), body: { _status: res.status, ...body } };
    fs.writeFileSync(file, JSON.stringify(out));
    return out.body;
  }
  return { _status: 'retry_exhausted' };
}

// ---------------------------------------------------------------- helpers
const H = 3600, D = 86400;
const DEXES = ['pump-fun', 'pumpswap', 'raydium', 'raydium-clmm', 'raydium-launchlab', 'meteora', 'meteora-dbc', 'meteora-damm-v2', 'letsbonk-fun', 'orca'];
const LAUNCHPADS = new Set(['pump-fun', 'raydium-launchlab', 'meteora-dbc', 'letsbonk-fun', 'boop-fun', 'bags-fm', 'moonit', 'heaven']);
const CPMM = new Set(['pumpswap', 'raydium', 'meteora-damm-v2']); // used only for the liquidity back-projection proxy
const LIQ_EVENTS = new Set(['pumpswap', 'meteora-damm-v2']); // per docs: only these Solana DEXes are tracked
const WINDOWS = [[720, 888], [888, 1056], [1056, 1224], [1224, 1440]]; // pool age in hours (30-60 days)
const MAJORS = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
  '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So']);

// deterministic PRNG so the sample is reproducible
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
function shuffle(arr, seed) { const r = rng(seed); const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const tokAddr = (rel) => rel?.data?.id?.replace(/^solana_/, '');
const num = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
const readJSON = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : d);
const CAND = path.join(HERE, 'candidates.json');

// ---------------------------------------------------------------- stage 1: collect
// Pass 2 oversamples new-token venues (launchpad graduations / launchpad pools / CPMM) with offset windows.
const DEXES2 = ['pumpswap', 'raydium', 'raydium-launchlab', 'meteora-dbc', 'meteora-damm-v2'];
const WINDOWS2 = [[804, 888], [972, 1056], [1140, 1224], [1332, 1440]];
async function collect() {
  const prev = readJSON(CAND, { perCall: [], candidates: [] });
  const cands = new Map(prev.candidates.map((c) => [c.pool, c]));
  const perCall = prev.perCall;
  const pass = process.argv[3] === '2' ? 2 : 1;
  const plan = pass === 1 ? DEXES.flatMap((d) => WINDOWS.map((w) => [d, w])) : DEXES2.flatMap((d) => WINDOWS2.map((w) => [d, w]));
  for (const [dex, [lo, hi]] of plan) {
    const r = await cg('/onchain/pools/megafilter', { networks: 'solana', dexes: dex, pool_created_hour_min: lo, pool_created_hour_max: hi, sort: 'pool_created_at_desc', include: 'base_token,quote_token,dex', page: 1 });
    perCall.push({ pass, dex, lo, hi, status: r._status, n: r.data?.length ?? 0 });
    for (const p of r.data || []) {
      const a = p.attributes;
      const base = tokAddr(p.relationships.base_token), quote = tokAddr(p.relationships.quote_token);
      if (MAJORS.has(base)) continue;
      cands.set(a.address, { pool: a.address, name: a.name, dex: p.relationships.dex.data.id, base, quote, pool_created_at: a.pool_created_at,
        now_reserve_usd: num(a.reserve_in_usd), now_fdv_usd: num(a.fdv_usd), now_price_usd: num(a.base_token_price_usd),
        now_quote_price_usd: num(a.quote_token_price_usd), now_price_in_quote: num(a.base_token_price_quote_token),
        now_vol_h24: num(a.volume_usd?.h24), now_tx_h24: (a.transactions?.h24?.buys ?? 0) + (a.transactions?.h24?.sells ?? 0), window: `${lo}-${hi}h`, pass, fetched_for_now: NOW });
    }
  }
  fs.writeFileSync(CAND, JSON.stringify({ perCall, candidates: [...cands.values()] }, null, 1));
  console.log('megafilter calls', perCall.length, 'candidates', cands.size);
  console.table(perCall);
}

// ---------------------------------------------------------------- stage 2: screen (1-3 calls per pool)
const SCREEN_PER_DEX = Number(process.env.SCREEN_PER_DEX || 22);
const SCREEN_FILE = path.join(HERE, 'screen-set.json');
function screenSet() {
  const { candidates } = readJSON(CAND, { candidates: [] });
  const byPool = new Map(candidates.map((c) => [c.pool, c]));
  if (fs.existsSync(SCREEN_FILE)) return readJSON(SCREEN_FILE, []).map((p) => byPool.get(p)).filter(Boolean);
  return screenSetPass1();
}
function screenSetPass1() {
  const { candidates } = readJSON(CAND, { candidates: [] });
  const byDex = {};
  for (const c of candidates) (byDex[c.dex] ||= []).push(c);
  return Object.entries(byDex).flatMap(([dex, list]) => shuffle(list.filter((c) => (c.pass ?? 1) === 1), 42 + dex.length).slice(0, SCREEN_PER_DEX));
}
function extendScreenSet() { // pass 2: all new pass-2 candidates, capped per dex
  const cur = fs.existsSync(SCREEN_FILE) ? readJSON(SCREEN_FILE, []) : screenSetPass1().map((c) => c.pool);
  const have = new Set(cur);
  const { candidates } = readJSON(CAND, { candidates: [] });
  const byDex = {};
  for (const c of candidates) if (c.pass === 2 && !have.has(c.pool)) (byDex[c.dex] ||= []).push(c);
  const add = Object.entries(byDex).flatMap(([dex, list]) => shuffle(list, 99 + dex.length).slice(0, Number(process.env.SCREEN2_PER_DEX || 28)));
  fs.writeFileSync(SCREEN_FILE, JSON.stringify([...cur, ...add.map((c) => c.pool)]));
  return add.length;
}
async function poolOhlcv(pool, t0, currency = 'usd') {
  const r = await cg(`/onchain/networks/solana/pools/${pool}/ohlcv/hour`, { before_timestamp: t0 + 31 * D, limit: 1000, currency });
  return { status: r._status, list: (r.data?.attributes?.ohlcv_list || []).slice().sort((a, b) => a[0] - b[0]), meta: r.meta };
}
async function screen() {
  if (process.argv[3] === '2') console.log('added to screen set', extendScreenSet());
  else if (!fs.existsSync(SCREEN_FILE)) fs.writeFileSync(SCREEN_FILE, JSON.stringify(screenSetPass1().map((c) => c.pool)));
  const set = screenSet();
  console.log('screening', set.length);
  let i = 0;
  for (const c of set) {
    const t0 = Date.parse(c.pool_created_at) / 1000;
    await poolOhlcv(c.pool, t0);
    if (LAUNCHPADS.has(c.dex)) {
      const info = await cg(`/onchain/networks/solana/tokens/${c.base}/info`);
      const mig = info.data?.attributes?.launchpad_details?.migrated_destination_pool_address;
      if (mig) await poolOhlcv(mig, t0);
    }
    if (++i % 20 === 0) console.log(i, 'calls so far', count);
  }
  console.log('done; total calls', count);
}

// ---------------------------------------------------------------- stage 3: deep subset
const DEEP_PER_DEX = Number(process.env.DEEP_PER_DEX || 8);
async function deep() {
  const rows = await buildRows();
  const eligible = rows.filter((r) => r.card.price_usd !== null && r.first24h.volume_usd >= 1000);
  const byDex = {};
  for (const r of eligible) (byDex[r.dex] ||= []).push(r);
  const pick = Object.entries(byDex).flatMap(([dex, list]) => shuffle(list, 7 + dex.length).slice(0, DEEP_PER_DEX));
  console.log('deep subset', pick.length);
  for (const r of pick) {
    const t0 = r.t0;
    await cg(`/onchain/networks/solana/pools/${r.pool}/trades/range`, { from: t0, to: t0 + D, per_page: 300 });
    await cg(`/onchain/networks/solana/tokens/${r.base}/holders_chart`, { days: 'max' });
    if (!LAUNCHPADS.has(r.dex)) await cg(`/onchain/networks/solana/tokens/${r.base}/info`);
    if (CPMM.has(r.dex)) await poolOhlcv(r.pool, t0, 'token');
    if (LIQ_EVENTS.has(r.dex)) await cg(`/onchain/networks/solana/pools/${r.pool}/liquidity_events`, { per_page: 50 });
  }
  fs.writeFileSync(path.join(HERE, 'deep-set.json'), JSON.stringify(pick.map((r) => r.pool)));
  console.log('done; total calls', count);
}

// ---------------------------------------------------------------- build per-pool rows (cache-only reads during analyze)
function lastAtOrBefore(list, ts) { let x = null; for (const c of list) { if (c[0] < ts) x = c; else break; } return x; } // candle start < ts => candle ended <= ts
function volBetween(list, a, b) { let v = 0; for (const c of list) if (c[0] >= a && c[0] < b) v += c[5]; return v; }
function countBetween(list, a, b) { let n = 0; for (const c of list) if (c[0] >= a && c[0] < b) n++; return n; }
function minLowBetween(list, a, b) { let m = null; for (const c of list) if (c[0] >= a && c[0] < b) m = m === null ? c[3] : Math.min(m, c[3]); return m; }
function maxHighBetween(list, a, b) { let m = null; for (const c of list) if (c[0] >= a && c[0] < b) m = m === null ? c[2] : Math.max(m, c[2]); return m; }

// Merge launchpad pool + migrated pool: volumes summed per hour; price taken from the pool with more volume that hour.
function mergeSeries(a, b) {
  const m = new Map();
  for (const c of a) m.set(c[0], c.slice());
  for (const c of b) {
    const x = m.get(c[0]);
    if (!x) m.set(c[0], c.slice());
    else { const v = x[5] + c[5]; const pick = c[5] > x[5] ? c : x; m.set(c[0], [c[0], pick[1], Math.max(x[2], c[2]), Math.min(x[3], c[3]), pick[4], v]); }
  }
  return [...m.values()].sort((p, q) => p[0] - q[0]);
}

async function buildRows() {
  const set = screenSet();
  const deepSet = new Set(readJSON(path.join(HERE, 'deep-set.json'), []));
  const rows = [];
  for (const c of set) {
    const t0 = Date.parse(c.pool_created_at) / 1000;
    const o = await poolOhlcv(c.pool, t0);
    if (o.status === 'not_fetched') continue;
    let series = o.list, info = null, migrated = null, migList = [];
    if (LAUNCHPADS.has(c.dex) || deepSet.has(c.pool)) {
      const ir = await cg(`/onchain/networks/solana/tokens/${c.base}/info`);
      if (ir._status === 200) info = ir.data.attributes;
    }
    const lp = info?.launchpad_details;
    if (LAUNCHPADS.has(c.dex) && lp?.migrated_destination_pool_address) {
      migrated = { pool: lp.migrated_destination_pool_address, completed_at: lp.completed_at };
      const mo = await poolOhlcv(migrated.pool, t0);
      migList = mo.list;
      series = mergeSeries(o.list, mo.list);
    }
    const coinId = o.meta?.base?.coingecko_coin_id ?? null;
    const card = lastAtOrBefore(series, t0 + D);
    const cardPrice = card ? card[4] : null;
    const at = (h) => { const x = lastAtOrBefore(series, t0 + h); return x ? x[4] : null; };
    const lastTrade = series.length ? series[series.length - 1][0] : null;
    const row = {
      pool: c.pool, name_hidden: c.name, dex: c.dex, base: c.base, quote: c.quote, quote_symbol: o.meta?.quote?.symbol ?? null,
      pool_created_at: c.pool_created_at, t0, window: c.window, base_coingecko_coin_id: coinId,
      ohlcv_status: o.status, candles_total: series.length, migrated,
      first24h: { volume_usd: volBetween(series, t0, t0 + D), active_hours: countBetween(series, t0, t0 + D),
        high_usd: maxHighBetween(series, t0, t0 + D), low_usd: minLowBetween(series, t0, t0 + D), first_open_usd: series.find((x) => x[0] >= t0 - H)?.[1] ?? null },
      card: { ts: t0 + D, price_usd: cardPrice, price_candle_ts: card ? card[0] : null, vol_h24_usd: volBetween(series, t0, t0 + D) },
      horizons: {},
      now: { reserve_usd: c.now_reserve_usd, vol_h24_usd: c.now_vol_h24, tx_h24: c.now_tx_h24, price_usd: c.now_price_usd, fdv_usd: c.now_fdv_usd, as_of_unix: c.fetched_for_now ?? null }, sample_pass: c.pass ?? 1,
      last_candle_ts: lastTrade, days_since_last_trade_at_30d: lastTrade ? Math.max(0, (Math.min(t0 + 30 * D, NOW) - lastTrade) / D) : null,
    };
    for (const [label, days] of [['d7', 7], ['d30', 30]]) {
      const end = t0 + days * D;
      const dailyVol = []; for (let k = 7; k >= 1; k--) dailyVol.push(volBetween(series, end - k * D, end - (k - 1) * D));
      row.horizons[label] = { ts: end, price_usd: at(days * D), ratio_to_card: cardPrice && at(days * D) !== null ? at(days * D) / cardPrice : null,
        min_low_after_card: minLowBetween(series, t0 + D, end), max_high_after_card: maxHighBetween(series, t0 + D, end),
        daily_vol_last7: dailyVol.map((v) => Math.round(v * 100) / 100), vol_last24h: dailyVol[6], active_hours_last7d: countBetween(series, end - 7 * D, end) };
    }
    // ---- deep fields
    if (deepSet.has(c.pool)) {
      const dp = { };
      const tr = await cg(`/onchain/networks/solana/pools/${c.pool}/trades/range`, { from: t0, to: t0 + D, per_page: 300 });
      dp.trades_first24h = tr._status === 200 ? { n_first_page: tr.data.length, exact: tr.meta?.next_cursor === null, label: tr.meta?.next_cursor === null ? String(tr.data.length) : '>=300' } : { status: tr._status, error: tr.status?.error_message };
      const hc = await cg(`/onchain/networks/solana/tokens/${c.base}/holders_chart`, { days: 'max' });
      const hl = hc.data?.attributes?.token_holders_list || [];
      dp.holders_chart = { status: hc._status, points: hl.length, granularity: 'weekly (days=max)', first: hl[0] ?? null,
        at_or_before_card: [...hl].reverse().find((p) => Date.parse(p[0]) / 1000 <= t0 + D) ?? null,
        first_after_card: hl.find((p) => Date.parse(p[0]) / 1000 > t0 + D) ?? null, error: hc.status?.error_message };
      if (info) dp.token_info_now = { mint_authority: info.mint_authority, freeze_authority: info.freeze_authority, top10_pct_now: num(info.holders?.distribution_percentage?.top_10),
        holders_now: info.holders?.count ?? null, holders_last_updated: info.holders?.last_updated ?? null, gt_score_now: info.gt_score, is_honeypot: info.is_honeypot,
        launchpad_details: info.launchpad_details ?? null, categories: info.categories };
      if (CPMM.has(c.dex)) {
        const ot = await poolOhlcv(c.pool, t0, 'token');
        const quoteUsdNow = c.now_quote_price_usd, pqNow = c.now_price_in_quote;
        if (ot.list.length && quoteUsdNow && pqNow && c.now_reserve_usd) {
          // Constant-product back-projection: quoteReserve(t) = quoteReserveNow * sqrt(P(t)/P(now)); valid only if no liquidity add/remove since t.
          const qrNow = c.now_reserve_usd / 2 / quoteUsdNow;
          const est = (ts) => { const pt = lastAtOrBefore(ot.list, ts), pu = lastAtOrBefore(series, ts); if (!pt || !pu) return null;
            const quoteUsdT = pu[4] / pt[4]; return 2 * qrNow * Math.sqrt(pt[4] / pqNow) * quoteUsdT; };
          dp.liq_proxy_cpmm = { method: 'constant-product back-projection from current reserve', card_usd: est(t0 + D), d7_usd: est(t0 + 7 * D), d30_usd: est(t0 + 30 * D) };
        } else dp.liq_proxy_cpmm = { method: 'n/a', reason: 'missing token-currency OHLCV or current reserve' };
      }
      if (LIQ_EVENTS.has(c.dex)) {
        const le = await cg(`/onchain/networks/solana/pools/${c.pool}/liquidity_events`, { per_page: 50 });
        const ev = le.data || [];
        dp.liquidity_events = { status: le._status, n_first_page: ev.length, more: !!le.meta?.next_cursor,
          adds: ev.filter((e) => e.attributes.kind === 'add').length, removes: ev.filter((e) => e.attributes.kind === 'remove').length,
          removes_usd: ev.filter((e) => e.attributes.kind === 'remove').reduce((s, e) => s + Number(e.attributes.volume_in_usd || 0), 0),
          first_remove_ts: ev.filter((e) => e.attributes.kind === 'remove').map((e) => e.attributes.block_timestamp).sort()[0] ?? null, error: le.status?.error_message };
      }
      row.deep = dp;
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- rule sets
const PRICE_RUG = 0.1; // > 90% drop
function volDead(h, days, thr = 100) { return h.daily_vol_last7.slice(7 - days).every((v) => v < thr); }
const RULES = {
  'R0 brief (liq<1k* OR price<-90% OR vol24h<$100 tiap hari 7 hari terakhir)': (r, h, k) => {
    const liq = k === 'd30' ? r.deep?.liq_proxy_cpmm?.d30_usd : r.deep?.liq_proxy_cpmm?.d7_usd;
    return (liq != null && liq < 1000) || h.ratio_to_card < PRICE_RUG || volDead(h, k === 'd7' ? 6 : 7);
  },
  'R1a price-only: harga < 10% harga kartu': (r, h) => h.ratio_to_card < 0.1,
  'R1b price-only: harga < 20% harga kartu': (r, h) => h.ratio_to_card < 0.2,
  'R1c price-only: harga < 50% harga kartu': (r, h) => h.ratio_to_card < 0.5,
  'R2 volume-death: vol harian < $100 selama 3 hari terakhir': (r, h) => volDead(h, 3),
  'R3 price<-80% OR volume-death 3 hari': (r, h) => h.ratio_to_card < 0.2 || volDead(h, 3),
  'R4 price<-90% OR vol24h terakhir < $500': (r, h) => h.ratio_to_card < 0.1 || h.vol_last24h < 500,
  'R6 price<-90% OR volume-death 3 hari (usulan horizon 7d / Live)': (r, h) => h.ratio_to_card < 0.1 || volDead(h, 3),
  'R7 brief tanpa likuiditas: price<-90% OR volume-death 7 hari (usulan final 30d)': (r, h, k) => h.ratio_to_card < 0.1 || volDead(h, k === 'd7' ? 6 : 7),
  'R8 brief + reserve SEKARANG<$1k sebagai proxy likuiditas (bocor waktu)': (r, h, k) => (r.now.reserve_usd != null && r.now.reserve_usd < 1000) || h.ratio_to_card < 0.1 || volDead(h, k === 'd7' ? 6 : 7),
  'R5 relatif: harga < 30% kartu OR vol24h terakhir < 1% vol 24h kartu': (r, h) => h.ratio_to_card < 0.3 || h.vol_last24h < 0.01 * r.card.vol_h24_usd,
};

function summarize(rows, title) {
  const out = { title, n: rows.length, rules: {} };
  for (const [name, fn] of Object.entries(RULES)) {
    out.rules[name] = {};
    for (const k of ['d7', 'd30']) {
      const ok = rows.filter((r) => r.horizons[k].ratio_to_card !== null && r.horizons[k].ts <= NOW);
      const rug = ok.filter((r) => fn(r, r.horizons[k], k)).length;
      out.rules[name][k] = { n: ok.length, rug, run: ok.length - rug, rug_pct: ok.length ? Math.round((1000 * rug) / ok.length) / 10 : null };
    }
  }
  return out;
}

async function analyze() {
  const rows = await buildRows();
  const deepSet = new Set(readJSON(path.join(HERE, 'deep-set.json'), []));
  const withCard = rows.filter((r) => r.card.price_usd !== null);
  const strata = {
    'A. semua pool yang di-screen': rows,
    'B. punya harga kartu (>=1 trade di 24 jam pertama)': withCard,
    'C. vol 24 jam pertama >= $1.000': withCard.filter((r) => r.first24h.volume_usd >= 1000),
    'D. vol 24 jam pertama >= $10.000': withCard.filter((r) => r.first24h.volume_usd >= 10000),
    'E. vol 24 jam pertama >= $10.000 DAN aktif >= 12 dari 24 jam': withCard.filter((r) => r.first24h.volume_usd >= 10000 && r.first24h.active_hours >= 12),
    'F. vol 24 jam pertama >= $50.000': withCard.filter((r) => r.first24h.volume_usd >= 50000),
    'G. pool tanpa coingecko_coin_id (token baru) + filter D': withCard.filter((r) => r.first24h.volume_usd >= 10000 && !r.base_coingecko_coin_id),
  };
  const summaries = Object.entries(strata).map(([t, rs]) => summarize(rs, t));
  // labels per row for the dataset
  for (const r of rows) {
    r.labels = {};
    for (const [name, fn] of Object.entries(RULES)) for (const k of ['d7', 'd30']) {
      const h = r.horizons[k];
      r.labels[`${name.split(' ')[0]}_${k}`] = h.ratio_to_card === null ? null : fn(r, h, k) ? 'RUG' : 'RUN';
    }
  }
  // per-dex breakdown under filter D for the proposed final rule
  const byDex = {};
  for (const r of strata['D. vol 24 jam pertama >= $10.000']) { const k = r.dex; byDex[k] ||= { n: 0, rug_R3_d30: 0, rug_R3_d7: 0 }; byDex[k].n++; if (r.labels.R3_d30 === 'RUG') byDex[k].rug_R3_d30++; if (r.labels.R3_d7 === 'RUG') byDex[k].rug_R3_d7++; }
  const screenByDex = {};
  for (const r of rows) { screenByDex[r.dex] ||= { screened: 0, with_card: 0, vol1k: 0, vol10k: 0, migrated: 0, coin_id: 0 }; const s = screenByDex[r.dex]; s.screened++; if (r.card.price_usd !== null) s.with_card++; if (r.first24h.volume_usd >= 1000) s.vol1k++; if (r.first24h.volume_usd >= 10000) s.vol10k++; if (r.migrated) s.migrated++; if (r.base_coingecko_coin_id) s.coin_id++; }
  // field availability over deep subset
  const deepRows = rows.filter((r) => deepSet.has(r.pool));
  const avail = {
    deep_n: deepRows.length,
    trades_first24h_ok: deepRows.filter((r) => r.deep?.trades_first24h?.label).length,
    trades_first24h_ge300: deepRows.filter((r) => r.deep?.trades_first24h?.label === '>=300').length,
    holders_chart_ok: deepRows.filter((r) => r.deep?.holders_chart?.status === 200 && r.deep.holders_chart.points > 0).length,
    holders_chart_point_before_card: deepRows.filter((r) => r.deep?.holders_chart?.at_or_before_card).length,
    token_info_ok: deepRows.filter((r) => r.deep?.token_info_now).length,
    mint_authority_values: Object.entries(deepRows.reduce((m, r) => { const v = String(r.deep?.token_info_now?.mint_authority); m[v] = (m[v] || 0) + 1; return m; }, {})),
    top10_now_ok: deepRows.filter((r) => r.deep?.token_info_now?.top10_pct_now != null).length,
    cpmm_n: deepRows.filter((r) => CPMM.has(r.dex)).length,
    cpmm_liq_proxy_ok: deepRows.filter((r) => r.deep?.liq_proxy_cpmm?.card_usd != null).length,
    liq_events_n: deepRows.filter((r) => LIQ_EVENTS.has(r.dex)).length,
    liq_events_ok: deepRows.filter((r) => r.deep?.liquidity_events?.status === 200).length,
    liq_events_nonempty: deepRows.filter((r) => r.deep?.liquidity_events?.n_first_page > 0).length,
    liq_events_with_remove: deepRows.filter((r) => r.deep?.liquidity_events?.removes > 0).length,
  };
  const result = { generated_at: new Date().toISOString(), now_unix: NOW, api_calls_used_total: count,
    notes: 'Prices/volumes from GeckoTerminal hourly pool OHLCV (USD). name_hidden is the real pool name: never show it on a card before reveal.',
    screen_by_dex: screenByDex, availability_deep: avail, summaries, final_rule_by_dex_filterD: byDex, rows };
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ screenByDex, avail, byDex }, null, 1));
  for (const s of summaries) { console.log('\n##', s.title, 'n=', s.n); for (const [n, v] of Object.entries(s.rules)) console.log(n.padEnd(75), 'd7', JSON.stringify(v.d7), 'd30', JSON.stringify(v.d30)); }
  console.log('\nwrote', OUT, 'rows', rows.length, 'calls total', count);
}

const stage = process.argv[2];
const stages = { collect, screen, deep, analyze };
if (!stages[stage]) { console.error('usage: node feasibility.mjs collect|screen|deep|analyze'); process.exit(1); }
await stages[stage]();
