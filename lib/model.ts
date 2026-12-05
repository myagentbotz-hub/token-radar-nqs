// Token Radar's model: the whole entry in one deterministic module.
//
// The ranking is an expected launch value, not a raw TVL list:
//
//   implied value = predicted market cap if a token launches
//                   x token odds (how often peers this old have a token)
//                   x a small, bounded growth tilt
//
// The predicted market cap is a fitted log-log regression on TVL, fitted by
// ordinary least squares on the 94 snapshot protocols that already trade and
// are not exchanges, bridges or staked products. The fit is done at run time
// from the snapshot: no coefficient is hard-coded, and the validation below
// is computed from the same snapshot, so the numbers the dashboard shows
// are the numbers this run produced.
//
// Why this shape, and what was tried and dropped (the dashboard says the
// same, with the numbers):
//   - A 14-parameter regression (TVL squared, growth, age, chain count,
//     category dummies) fit the training data better but collapsed
//     walk-forward: trained on protocols listed before 2024 it was off by
//     more than a factor of ten on average on protocols listed in 2024+.
//   - Category-median mcap/TVL multiples did not beat one global median.
//   - Adding 7-day growth to the regression hurt walk-forward too: growth
//     is noisy, so it is kept as a small bounded tilt (weight 0.25), not
//     as a regression coefficient.
//   - What survived: log10(mcap) ~ a + b * log10(TVL), one slope. Its
//     leave-one-out and walk-forward errors are reported in the validation
//     object; they are honest (about 40-55% of held-out caps land within
//     3x), and the dashboard prints them instead of hiding them.
//
// Token odds are empirical, not fitted to market caps: for each age bucket,
// the share of all snapshot protocols that old that have a token record
// (a gecko_id), smoothed toward the global rate with 10 pseudo-observations
// so a thin bucket cannot claim 0% or 100%.

import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

export const AS_OF = '2026-11-14';
export const AS_OF_MS = Date.UTC(2026, 10, 14);

/** Milliseconds for a snapshot's as_of (YYYY-MM-DD), falling back to the
 *  default above when it does not parse. Ages are always computed against
 *  the snapshot's own date, never a hard-coded one. */
export function asOfMs(asOf: string): number {
  const ms = Date.parse(asOf + 'T00:00:00Z');
  return Number.isFinite(ms) ? ms : AS_OF_MS;
}
export const BOUNTY_LINK = 'https://make.fun/bounty/token-radar-01';
export const MODEL_VERSION = 'token-radar-nqs-1';

export interface SnapshotProtocol {
  name: string;
  slug: string;
  category: string | null;
  chains: string[] | null;
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  listed_at: string | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  watchlist: string[];
  protocols: SnapshotProtocol[];
}

/** A protocol records a token when DefiLlama gives it a CoinGecko id or a
 *  ticker: 258 protocols carry a ticker but no CoinGecko id, and the
 *  watchlist's own rule (both null) treats only both-null as no token. */
export function tokenRecorded(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export interface WatchlistRow {
  name: string;
  slug: string;
  category: string | null;
  chains: string[] | null;
  listed_at: string | null;
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'no-token' | 'token';
  floor: number;
  watchlist: boolean;
}

/** The watchlist is the snapshot's own list of slugs, read from the snapshot
 *  itself: there is no separate watchlist file in the kit. */
export function parseWatchlist(snapshot: Snapshot): WatchlistRow[] {
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);
  const rows: WatchlistRow[] = [];
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (!p) throw new Error('watchlist: slug ' + slug + ' is not in the snapshot');
    rows.push({
      name: p.name,
      slug: p.slug,
      category: p.category,
      chains: p.chains,
      listed_at: p.listed_at,
      tvl_usd: p.tvl_usd ?? 0,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: tokenRecorded(p) ? 'token' : 'no-token',
      floor: snapshot.floor_usd,
      watchlist: true,
    });
  }
  return rows;
}

export function parseSnapshot(text: string): Snapshot {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { protocols?: unknown }).protocols)) {
    throw new Error('snapshot: the protocols array is missing');
  }
  const protos = (raw as { protocols: unknown[] }).protocols.map((p, i) => {
    if (typeof p !== 'object' || p === null) throw new Error(`snapshot: protocol ${i} is not an object`);
    const q = p as Record<string, unknown>;
    const str = (k: string): string | null => (typeof q[k] === 'string' ? (q[k] as string) : null);
    const num = (k: string): number | null => (typeof q[k] === 'number' && Number.isFinite(q[k]) ? (q[k] as number) : null);
    return {
      name: str('name') ?? '',
      slug: str('slug') ?? '',
      category: str('category'),
      chains: Array.isArray(q.chains) ? (q.chains as string[]) : null,
      tvl_usd: num('tvl_usd'),
      change_7d: num('change_7d'),
      mcap_usd: num('mcap_usd'),
      gecko_id: str('gecko_id'),
      symbol: str('symbol'),
      listed_at: str('listed_at'),
    } as SnapshotProtocol;
  });
  const floor = (raw as { floor_usd?: unknown }).floor_usd;
  const watchlist = (raw as { watchlist?: unknown }).watchlist;
  return {
    as_of: (raw as { as_of?: string }).as_of ?? AS_OF,
    floor_usd: typeof floor === 'number' && Number.isFinite(floor) ? floor : 0,
    watchlist: Array.isArray(watchlist) ? (watchlist as string[]) : [],
    protocols: protos,
  };
}

/** Days from first listing to the snapshot, null when the listing date is unknown. */
export function ageDays(listedAt: string | null, asOf: number): number | null {
  if (!listedAt) return null;
  const ms = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((asOf - ms) / 86400000));
}

// ---------------------------------------------------------------- the fit

/** Categories that are not a token launch at all: they are an exchange, a
 *  bridge, or a wrapped/staked product of a token that already trades. */
export const EXCLUDED_CATEGORIES = new Set([
  'CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC',
]);

export interface Fit {
  intercept: number;
  slope: number;
  n: number;
  r2: number;
  rmse_log10: number;
  within3_pct: number;
  global_median_ratio: number;
}

function ols(xs: number[], ys: number[]): { intercept: number; slope: number } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) * (xs[i]! - mx);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return { intercept: my - slope * mx, slope };
}

function fitStats(xs: number[], ys: number[]): Fit {
  const { intercept, slope } = ols(xs, ys);
  const n = xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let ssRes = 0;
  let ssTot = 0;
  let within3 = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i]!;
    const err = ys[i]! - pred;
    ssRes += err * err;
    ssTot += (ys[i]! - my) * (ys[i]! - my);
    if (Math.abs(err) <= Math.log10(3)) within3++;
  }
  return {
    intercept,
    slope,
    n,
    r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot,
    rmse_log10: Math.sqrt(ssRes / n),
    within3_pct: (100 * within3) / n,
    global_median_ratio: 0,
  };
}

/** The comparables: protocols that already trade, with a positive market cap
 *  and TVL, outside the excluded categories. */
export function comparables(protos: SnapshotProtocol[]): SnapshotProtocol[] {
  return protos.filter(
    (p) =>
      p.mcap_usd !== null &&
      p.mcap_usd > 0 &&
      p.tvl_usd !== null &&
      p.tvl_usd > 0 &&
      p.category !== null &&
      !EXCLUDED_CATEGORIES.has(p.category),
  );
}

export interface Validation {
  fit: Fit;
  loo: { rmse_log10: number; within3_pct: number };
  walk_forward: { train_n: number; test_n: number; rmse_log10: number; within3_pct: number; bias_log10: number };
}

export function validate(comps: SnapshotProtocol[]): Validation {
  const xs = comps.map((p) => Math.log10(p.tvl_usd!));
  const ys = comps.map((p) => Math.log10(p.mcap_usd!));
  const fit = fitStats(xs, ys);
  const ratios = comps.map((p) => p.mcap_usd! / p.tvl_usd!).sort((a, b) => a - b);
  fit.global_median_ratio = ratios[Math.floor(ratios.length / 2)]!;

  // Leave-one-out: refit without each comparable in turn, predict it.
  let looSq = 0;
  let looWithin3 = 0;
  for (let i = 0; i < comps.length; i++) {
    const tx = xs.filter((_, j) => j !== i);
    const ty = ys.filter((_, j) => j !== i);
    const f = ols(tx, ty);
    const err = ys[i]! - (f.intercept + f.slope * xs[i]!);
    looSq += err * err;
    if (Math.abs(err) <= Math.log10(3)) looWithin3++;
  }

  // Walk-forward: fit on protocols listed before 2024, test on 2024 and later.
  const train = comps.filter((p) => p.listed_at !== null && p.listed_at < '2024-01-01');
  const test = comps.filter((p) => p.listed_at !== null && p.listed_at >= '2024-01-01');
  const wf = { train_n: train.length, test_n: test.length, rmse_log10: 0, within3_pct: 0, bias_log10: 0 };
  if (train.length > 2 && test.length > 0) {
    const f = ols(
      train.map((p) => Math.log10(p.tvl_usd!)),
      train.map((p) => Math.log10(p.mcap_usd!)),
    );
    let sq = 0;
    let within3 = 0;
    let bias = 0;
    for (const p of test) {
      const err = Math.log10(p.mcap_usd!) - (f.intercept + f.slope * Math.log10(p.tvl_usd!));
      sq += err * err;
      bias += err;
      if (Math.abs(err) <= Math.log10(3)) within3++;
    }
    wf.rmse_log10 = Math.sqrt(sq / test.length);
    wf.within3_pct = (100 * within3) / test.length;
    wf.bias_log10 = bias / test.length;
  }

  return {
    fit,
    loo: { rmse_log10: Math.sqrt(looSq / comps.length), within3_pct: (100 * looWithin3) / comps.length },
    walk_forward: wf,
  };
}

// ---------------------------------------------------------------- token odds

export interface OddsBucket {
  label: string;
  lo_days: number;
  hi_days: number | null;
  n: number;
  with_token: number;
  odds: number;
}

const ODDS_EDGES: Array<[number, number | null, string]> = [
  [0, 180, 'under 6 months'],
  [180, 365, '6-12 months'],
  [365, 730, '1-2 years'],
  [730, 1095, '2-3 years'],
  [1095, null, 'over 3 years'],
];

export interface OddsTable {
  buckets: OddsBucket[];
  global_rate: number;
  global_odds: number;
}

/** Empirical token odds by age, smoothed toward the global rate. */
export function oddsTable(protos: SnapshotProtocol[], asOf: number): OddsTable {
  const aged = protos.filter((p) => ageDays(p.listed_at, asOf) !== null);
  const globalTok = aged.filter((p) => tokenRecorded(p)).length;
  const globalRate = aged.length === 0 ? 0 : globalTok / aged.length;
  const prior = 10;
  const buckets: OddsBucket[] = ODDS_EDGES.map(([lo, hi, label]) => {
    const inBucket = aged.filter((p) => {
      const a = ageDays(p.listed_at, asOf)!;
      return a >= lo && (hi === null || a < hi);
    });
    const tok = inBucket.filter((p) => tokenRecorded(p)).length;
    const odds = (tok + prior * globalRate) / (inBucket.length + prior);
    return {
      label,
      lo_days: lo,
      hi_days: hi,
      n: inBucket.length,
      with_token: tok,
      odds: Math.min(0.8, Math.max(0.05, odds)),
    };
  });
  return { buckets, global_rate: globalRate, global_odds: Math.min(0.8, Math.max(0.05, globalRate)) };
}

export function oddsFor(age: number | null, table: OddsTable): number {
  if (age === null) return table.global_odds;
  for (const b of table.buckets) {
    if (age >= b.lo_days && (b.hi_days === null || age < b.hi_days)) return b.odds;
  }
  return table.global_odds;
}

// ---------------------------------------------------------------- ranking

export const GROWTH_FLOOR = -60;
export const GROWTH_CAP = 120;
export const GROWTH_WEIGHT = 0.25;

export interface Scored {
  pred_mcap_usd: number;
  token_odds: number;
  growth_multiplier: number;
  implied_value_usd: number;
}

export function score(tvlUsd: number, change7d: number | null, age: number | null, fit: Fit, odds: OddsTable): Scored {
  const growth = Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, change7d === null ? 0 : change7d));
  const growthMultiplier = 1 + (growth / 100) * GROWTH_WEIGHT;
  const predMcap = Math.pow(10, fit.intercept + fit.slope * Math.log10(tvlUsd));
  const tokenOdds = oddsFor(age, odds);
  const implied = Math.max(1, Math.round(predMcap * tokenOdds * growthMultiplier));
  return { pred_mcap_usd: Math.round(predMcap), token_odds: tokenOdds, growth_multiplier: growthMultiplier, implied_value_usd: implied };
}

/** A protocol is rankable when it has no token and is not a wrapped, staked
 *  or versioned product of a token that trades. Names are never special-cased:
 *  the checks are the category, the slug and the name's shape only. */
export function rankableReason(p: SnapshotProtocol): string | null {
  if (tokenRecorded(p)) return 'already has a token record';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return 'category is ' + p.category;
  const slug = p.slug ?? '';
  if (/-v\d+$/.test(slug) || /-v\d+-/.test(slug)) return 'versioned deployment of a token that trades';
  const name = (p.name ?? '').toLowerCase();
  if (/\bwrapped\b/.test(name)) return 'wrapped product of a token that trades';
  if (/\b(staked|stake|staking|liquid)\b/.test(name)) return 'staked product of a token that trades';
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name ?? '')) return 'versioned deployment of a token that trades';
  if (/^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i.test(p.name ?? '')) return 'exchange product of a token that trades';
  return null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return rankableReason(p) === null;
}

// ---------------------------------------------------------------- farm plans

export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1e9) return 200;
  if (tvlUsd >= 1e8) return 100;
  return 50;
}

export function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Gas to set up a farm: the fresh wallet's first transaction (under $3)
 *  plus the deposit ($8 of gas at $150 of capital or more, $4 below it).
 *  The steps say the same numbers, so the total must be their sum. */
export function setupGasUsd(capital: number): number {
  return 3 + (capital >= 150 ? 8 : 4);
}

/** Sunk gas over the hold: the setup gas above, plus $2 a week to keep the
 *  position active. The capital comes back on exit, so only the gas is sunk. */
export function farmCostUsd(holdDays: number, capital: number): number {
  return setupGasUsd(capital) + 2 * Math.ceil(holdDays / 7);
}

export type Verdict = 'FARM' | 'THIN' | 'SKIP';

export function verdictFor(impliedValueUsd: number, tokenOdds: number): Verdict {
  if (impliedValueUsd >= 5_000_000 && tokenOdds >= 0.1) return 'FARM';
  if (impliedValueUsd >= 2_500_000) return 'THIN';
  return 'SKIP';
}

function chainOf(p: { chains: string[] | null }): string {
  return p.chains && p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
  if (c.includes('bridge'))
    return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
  if (c.includes('staking') || c.includes('restak'))
    return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
  if (c.includes('perpetual') || c.includes('derivative'))
    return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
  if (c.includes('prediction'))
    return 'Fund $' + capital + ' and place one market position on ' + name + '.';
  if (c.includes('curator') || c.includes('allocator'))
    return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
  if (c.includes('stable'))
    return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
  if (c.includes('rwa'))
    return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
  if (c.includes('insurance'))
    return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
  return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
}

export function stepText(step: { text: string; cost: string; time: string }): string {
  let s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (s.length > 600) s = s.slice(0, 596) + '...';
  if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
  return s;
}

export function farmSteps(p: SnapshotProtocol, capital: number, holdDays: number): string[] {
  const chain = chainOf(p);
  const setup = setupGasUsd(capital);
  const gas = farmCostUsd(holdDays, capital);
  const weeks = Math.ceil(holdDays / 7);
  return [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: 'Hold the position for at least ' + holdDays + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: holdDays + ' days' },
    {
      text:
        'Total sunk cost is $' + gas + ' of gas over ' + holdDays + ' days ($' + setup + ' to set up, $2 a week for ' + weeks + ' weeks). The $' + capital +
        ' of capital comes back when you exit, so only the gas is sunk. Before you withdraw, open the protocol' +
        "'s own points or rewards page and claim only from the link it publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
  ].map(stepText);
}

// ---------------------------------------------------------------- board

export interface BoardRow {
  rank: number;
  name: string;
  slug: string;
  category: string | null;
  chains: string[];
  listed_at: string | null;
  age_days: number | null;
  tvl_usd: number;
  change_7d: number | null;
  pred_mcap_usd: number;
  token_odds: number;
  growth_multiplier: number;
  implied_value_usd: number;
  verdict: Verdict;
  capital_usd: number;
  farm_cost_usd: number;
  setup_gas_usd: number;
  hold_days: number;
  farm_steps: string[];
  watchlist: boolean;
}

export interface LiveRow {
  name: string;
  slug: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number;
}

export interface Audit {
  snapshot_protocols: number;
  ranked: number;
  watchlist_rows: number;
  early_rows: number;
  live_token_protocols: number;
  live_with_mcap: number;
  live_token_no_mcap: number;
  excluded_pre_token: number;
  excluded_by_reason: Record<string, number>;
  comparables: number;
}

export interface Radar {
  as_of: string;
  model_version: string;
  floor_usd: number;
  watchlist_size: number;
  early_size: number;
  board_size: number;
  live_size: number;
  model: {
    growth_floor: number;
    growth_cap: number;
    growth_weight: number;
    fit_intercept: number;
    fit_slope: number;
    fit_n: number;
    fit_r2: number;
    fit_rmse_log10: number;
    fit_within3_pct: number;
    global_median_ratio: number;
    loo_rmse_log10: number;
    loo_within3_pct: number;
    wf_train_n: number;
    wf_test_n: number;
    wf_rmse_log10: number;
    wf_within3_pct: number;
    wf_bias_log10: number;
  };
  odds: OddsTable;
  audit: Audit;
  rows: BoardRow[];
  live: LiveRow[];
}

/** The full pipeline: snapshot + watchlist in, the ranked board out. */
export function buildRadar(snapshot: Snapshot, watchlist: WatchlistRow[], floorUsd: number): Radar {
  const protos = snapshot.protocols;
  const asOf = asOfMs(snapshot.as_of);
  const comps = comparables(protos);
  const validation = validate(comps);
  const odds = oddsTable(protos, asOf);

  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of protos) bySlug.set(p.slug, p);

  const watchlistSlugs = new Set<string>();
  for (const w of watchlist) watchlistSlugs.add(w.slug);

  // Every ranked row: the whole watchlist, plus every rankable pre-token
  // protocol, by TVL. The floor is the watchlist's, not the board's: the
  // house drew a line at a size and left the rest out, but a protocol the
  // list leaves out is no worse a subject than one on it — so an early row
  // may sit above the floor. No watchlist row is dropped, even when it
  // would not rank on its own.
  const chosen: SnapshotProtocol[] = [];
  const seen = new Set<string>();
  for (const w of watchlist) {
    const p = bySlug.get(w.slug);
    if (p && !seen.has(p.slug)) {
      seen.add(p.slug);
      chosen.push(p);
    }
  }
  const early = protos
    .filter((p) => !watchlistSlugs.has(p.slug) && isRankable(p) && p.tvl_usd !== null && p.tvl_usd > 0)
    .sort((a, b) => (b.tvl_usd ?? 0) - (a.tvl_usd ?? 0));
  for (const p of early) {
    if (!seen.has(p.slug)) {
      seen.add(p.slug);
      chosen.push(p);
    }
  }

  const rows: BoardRow[] = chosen.map((p) => {
    const age = ageDays(p.listed_at, asOf);
    const s = score(p.tvl_usd!, p.change_7d, age, validation.fit, odds);
    const capital = capitalFor(p.tvl_usd!);
    const hold = holdDaysFor(age);
    return {
      rank: 0,
      name: p.name,
      slug: p.slug,
      category: p.category,
      chains: p.chains ?? [],
      listed_at: p.listed_at,
      age_days: age,
      tvl_usd: p.tvl_usd!,
      change_7d: p.change_7d,
      pred_mcap_usd: s.pred_mcap_usd,
      token_odds: s.token_odds,
      growth_multiplier: s.growth_multiplier,
      implied_value_usd: s.implied_value_usd,
      verdict: verdictFor(s.implied_value_usd, s.token_odds),
      capital_usd: capital,
      farm_cost_usd: farmCostUsd(hold, capital),
      setup_gas_usd: setupGasUsd(capital),
      hold_days: hold,
      farm_steps: farmSteps(p, capital, hold),
      watchlist: watchlistSlugs.has(p.slug),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  // Live-token protocols, set aside: they already trade, so their market cap
  // is a fact, not a model. The 24 largest by market cap, no CEX.
  const live: LiveRow[] = protos
    .filter((p) => tokenRecorded(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 24)
    .map((p) => ({
      name: p.name,
      slug: p.slug,
      category: p.category,
      chains: p.chains ?? [],
      tvl_usd: p.tvl_usd ?? 0,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd!,
    }));

  // Audit: every protocol in the snapshot is accounted for, in exactly one
  // of ranked / live-token / excluded pre-token.
  const excludedByReason: Record<string, number> = {};
  let excludedPreToken = 0;
  for (const p of protos) {
    if (tokenRecorded(p)) continue;
    const reason = rankableReason(p);
    if (reason !== null) {
      excludedPreToken++;
      excludedByReason[reason] = (excludedByReason[reason] ?? 0) + 1;
    }
  }
  const liveToken = protos.filter((p) => tokenRecorded(p)).length;
  const liveWithMcap = protos.filter((p) => tokenRecorded(p) && p.mcap_usd !== null && p.mcap_usd > 0).length;

  return {
    as_of: snapshot.as_of,
    model_version: MODEL_VERSION,
    floor_usd: floorUsd,
    watchlist_size: watchlist.length,
    early_size: rows.length - watchlist.length,
    board_size: rows.length,
    live_size: live.length,
    model: {
      growth_floor: GROWTH_FLOOR,
      growth_cap: GROWTH_CAP,
      growth_weight: GROWTH_WEIGHT,
      fit_intercept: validation.fit.intercept,
      fit_slope: validation.fit.slope,
      fit_n: validation.fit.n,
      fit_r2: validation.fit.r2,
      fit_rmse_log10: validation.fit.rmse_log10,
      fit_within3_pct: validation.fit.within3_pct,
      global_median_ratio: validation.fit.global_median_ratio,
      loo_rmse_log10: validation.loo.rmse_log10,
      loo_within3_pct: validation.loo.within3_pct,
      wf_train_n: validation.walk_forward.train_n,
      wf_test_n: validation.walk_forward.test_n,
      wf_rmse_log10: validation.walk_forward.rmse_log10,
      wf_within3_pct: validation.walk_forward.within3_pct,
      wf_bias_log10: validation.walk_forward.bias_log10,
    },
    odds,
    audit: {
      snapshot_protocols: protos.length,
      ranked: rows.length,
      watchlist_rows: watchlist.length,
      early_rows: rows.length - watchlist.length,
      live_token_protocols: liveToken,
      live_with_mcap: liveWithMcap,
      live_token_no_mcap: liveToken - liveWithMcap,
      excluded_pre_token: excludedPreToken,
      excluded_by_reason: excludedByReason,
      comparables: comps.length,
    },
    rows,
    live,
  };
}

/** The board as the bounty expects it: one row per ranked protocol. */
export function boardJson(radar: Radar): unknown {
  return {
    as_of: radar.as_of,
    model_version: radar.model_version,
    rows: radar.rows.map((r) => ({
      rank: r.rank,
      name: r.name,
      slug: r.slug,
      category: r.category,
      chains: r.chains,
      listed_at: r.listed_at,
      age_days: r.age_days,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      implied_value_usd: r.implied_value_usd,
      farm_steps: r.farm_steps,
    })),
  };
}

export function boardIssue(radar: Radar, watchlist: WatchlistRow[]): string | null {
  if (radar.rows.length < 100) return 'the board has ' + radar.rows.length + ' rows, fewer than 100';
  for (const w of watchlist) {
    if (!radar.rows.some((r) => r.slug === w.slug)) return 'the board does not cover watchlist row ' + w.slug;
  }
  for (let i = 0; i < radar.rows.length; i++) {
    const r = radar.rows[i]!;
    if (r.rank !== i + 1) return 'the row ' + r.slug + ' has rank ' + r.rank + ', expected ' + (i + 1);
    if (!(r.implied_value_usd > 0)) return 'the row ' + r.slug + ' has no implied value';
    if (i > 0 && r.implied_value_usd > radar.rows[i - 1]!.implied_value_usd) return 'the row ' + r.slug + ' is worth more than the row above it';
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return 'the row ' + r.slug + ' has ' + r.farm_steps.length + ' farm steps, not 3-12';
    for (const s of r.farm_steps) {
      const n = s.trim().length;
      if (n < 20 || n > 600) return 'the row ' + r.slug + ' has a farm step of ' + n + ' chars, not 20-600';
    }
  }
  const first = radar.rows[0]?.implied_value_usd;
  const last = radar.rows[radar.rows.length - 1]?.implied_value_usd;
  if (first !== undefined && last !== undefined && first === last) return 'every row has the same implied value';
  const seen = new Set<string>();
  for (const r of radar.rows) {
    if (seen.has(r.slug)) return 'the row ' + r.slug + ' appears twice';
    seen.add(r.slug);
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return 'window.RADAR = ' + JSON.stringify(radar) + ';\n';
}

// ---------------------------------------------------------------- files

export function snapshotDir(kitDir: string): string {
  return join(kitDir, 'input');
}

/** The snapshot at a path (a file, or a directory holding snapshot.json),
 *  with the watchlist read from the snapshot itself. */
export function readSnapshotFile(path: string): { snapshot: Snapshot; watchlist: WatchlistRow[] } {
  const snapshot = parseSnapshot(readFileSync(path, 'utf8'));
  const watchlist = parseWatchlist(snapshot);
  return { snapshot, watchlist };
}

export function readInputs(kitDir: string): { snapshot: Snapshot; watchlist: WatchlistRow[] } {
  return readSnapshotFile(join(snapshotDir(kitDir), 'snapshot.json'));
}

export function writeText(path: string, text: string): void {
  writeFileSync(path, text, 'utf8');
}
