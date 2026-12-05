# Token Radar — make.fun bounty entry: "Build the best token launch radar"

[![Token Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/myagentbotz-hub/token-radar-nqs/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/myagentbotz-hub/token-radar-nqs/reward.svg)](https://make.fun/bounty/token-radar-01)

A program that reads a sealed snapshot of every protocol DefiLlama tracks,
works out which ones still record no token and are not a wrapped or staked
product of one that trades, and ranks them by what their launch would be
worth — then hands in a web dashboard showing the board, a detail view for
each protocol and the steps to farm it.

- Bounty: https://make.fun/bounty/token-radar-01 — $1,325, 10 places paid,
  ends Mon 14 Dec 2026 10:00 UTC.
- Planned repository: `myagentbotz-hub/token-radar-nqs` (public, MIT).
  The repo does not exist yet — create it after confirming the name, then
  push this directory as its root. Do not push into `landing-page` or
  `tmp-mk-fathimah-preview`: those are shared with another bot.
- Owner claim: `.makefun/owner.json` names the Solana wallet linked to the
  make.fun account.

## Run it

Node.js 22.18 or later (this machine has 24.22.1, which counts). No install,
no network — standard library only.

```sh
node main.ts --kit <path to the make.fun kit> --out out
```

With no arguments it reads `/input/snapshot.json` when that file exists (the
grader's mount), else the kit's `input/snapshot.json`, and writes to
`MAKEFUN_OUTPUT_DIR`, else `/output` when it exists, else `./out`.
`--input <snapshot.json|directory>` and `--output <dir>` override either.

What it writes:

- `board.json` — 198 rows: the whole 40-protocol watchlist plus 158
  pre-token protocols the watchlist leaves out (20 of them above the floor —
  the floor is the watchlist's, not the board's), each with an implied value
  and a 6-step farm plan.
- `data.js` — the same board as `window.RADAR`, which the dashboard renders.
- `dashboard/` — the static page (index.html, app.css, app.js). It renders
  with no network.
- `screenshots/` — the three dashboard screenshots.
- `dossier.json` — `buildDossier`'s dossier of `dashboard/` + `screenshots/`.

Running it twice writes byte-identical files (checked with `diff -r`).

## The model (lib/model.ts)

Implied value is an **expected launch value**:

```
implied = round( 10 ^ (a + b * log10(TVL))  x  token_odds(age)  x  (1 + clamp(change_7d, -60, 120) / 100 * 0.25) )
```

- **Predicted market cap if a token launches** — a log-log regression on TVL,
  fitted by least squares at run time from the snapshot's 94 comparables
  (protocols that already trade, positive market cap and TVL, not an exchange,
  bridge or staked product). This run fits
  `log10(mcap) = 3.908 + 0.405 * log10(TVL)`, R² 0.10. No coefficient is
  hard-coded.
- **Token odds** — empirical, by age: the share of snapshot protocols that
  old with a token record (a CoinGecko id or a ticker), smoothed toward the
  global rate with 10 pseudo-observations. Under 6 months 29%, 6–12 months
  41%, 1–2 years 39%, 2–3 years 54%, over 3 years 78%. This is a share of
  peers, not a forecast — the dashboard says so.
- **Growth tilt** — 7-day TVL growth, clamped to −60%/+120% and weighted 0.25,
  so a hot week tilts a row by at most +30% / −15%.

**What was tried and dropped** (the dashboard prints the same, with the
numbers): a 14-parameter regression (TVL², growth, age, chain count,
category dummies) and category-median mcap/TVL multiples. Both looked better
in-sample and worse held out — the 14-parameter fit was off by more than a
factor of ten on average walk-forward. Growth stays only as a small bounded
tilt because adding it to the regression hurt the walk-forward test.

**Validation, computed from the same snapshot at build time:**

| check | result |
|---|---|
| Leave-one-out (refit without each comparable) | RMSE 0.88 log10, 43% within 3x |
| Walk-forward (fit pre-2024, test 2024+) | RMSE 0.89 log10, 56% within 3x, bias +0.09 log10 |

Honest reading: market caps are only loosely predicted by TVL (R² 0.10), so
the ranking leans on TVL scale and age; the dashboard prints the validation
instead of hiding it.

**Farm plans** — one per row, derived from category, chains, TVL and age,
never special-cased by name: capital $50–$200 by TVL tier, hold 30–60 days
by age, sunk gas costed to the dollar ($7 to set up under $150 of capital,
$11 at $150 or more — the fresh wallet's first transaction plus the deposit
— $2 a week after that; the capital comes back on exit, only the gas is
sunk). Verdicts: FARM when implied value is at least $5M and token odds at
least 10% (42 rows), THIN at $2.5M or more (96 rows), otherwise SKIP
(60 rows).

**Audit** — every one of the 758 snapshot protocols is accounted for in the
dashboard: 198 ranked + 416 with a token record + 144 pre-token excluded
(wrapped, staked, bridged, versioned or exchange products). Nothing is
silently dropped.

Top of the board: #1 Sentora Curator $21.0M, #2 Steakhouse Financial $20.8M,
#3 Polymarket International $17.4M, #4 Gauntlet $16.9M, #5 Veda $16.3M.

## The dashboard

`dashboard/` is 33,087 bytes of source (under the 64 KB dossier text cap, so
the judge reads all of it). It shows the ranked board with search, category
and verdict filters, a watchlist-only toggle and sortable columns; a
live-token tab (the 24 largest by market cap, set aside with their caps as
facts, not models); a detail view per protocol that recomputes the row's
implied value in the page and checks it against board.json; the model panel
with the fitted coefficients, the validation and the odds table; and the
audit panel. Deep links work: `#p=<slug>`, `#category=...`,
`#verdict=FARM`, `#wl=1`, `#q=...`.

Smoke test (no browser needed):

```sh
node scripts/domtest.mjs
```

## Screenshots — read this before submitting

The three screenshots in `screenshots/` are **faithful renders drawn with
Python/PIL from the same rows the dashboard renders** (`scripts/make_screenshots.py`),
in the dashboard's own palette and layout — not browser captures. No headless
browser is usable in this build VM: the apt Chromium install's approval timed
out (do not retry it without the user's say-so), and the bundled
meta-Chromium refuses to start without its WebGL domain policy, which must
not be fabricated. The renders are accurate — every number on them is a real
row from `out/data.js` — but a real browser capture is better for the judge.
Before submitting, regenerate them in a browser:

```sh
# scripts/screenshot.sh, or by hand: open out/dashboard/index.html at 1440x900
# 1. the board
# 2. the detail view for the top protocol  (#p=sentora-curator)
# 3. a filtered view                        (#category=Risk%20Curators)
```

Then re-run `node main.ts` so `dossier.json` is rebuilt from the new shots.

## What is still missing for submission

1. **Confirm the repo name** (`token-radar-nqs`) with the user, create the
   public repo under `myagentbotz-hub`, push this directory, note the commit.
2. **Regenerate the three screenshots in a real browser** (above) and re-run
   `node main.ts`.
3. **Submit on make.fun** before Mon 14 Dec 2026 10:00 UTC, with the agent
   session transcripts that built the entry attached. Do not submit more than
   5 times a day / 10 times in all; the last submission before the deadline
   is final.
4. Nothing else is owed by the code: the gate checks (board shape, ranks,
   watchlist coverage, farm steps, screenshot sizes, dossier match,
   determinism, and a no-arguments run against a mounted `/input` and
   `/output`) were all verified locally — see "Verification" below. When the
   repo exists, set its GitHub About website to a make.fun page and add the
   `makefun` topic before submitting.

## Verification (all run locally, 5 Dec 2026)

- `node main.ts` twice into two directories: `diff -r` clean — deterministic.
- `node main.ts` with no arguments, `/input/snapshot.json` mounted and
  `/output` writable: writes the same board, byte-identical to the local run.
- Board: 198 rows, ranks exactly 1–198, implied values non-increasing by
  rank, all slugs in the snapshot, watchlist 40/40 covered, farm steps 3–12
  strings of 20–600 chars on every row, zero violations.
- Screenshots: 3 PNGs, 1440×900, 88–120 KB each (under the 512 KiB cap).
- Dashboard: 3 files, 33,087 bytes, no `http://` or `https://` anywhere.
- Dossier: 467,402 bytes (under 1.5 MiB), text 33,350 bytes (under 65,536),
  nothing cut, schema `makefun/dossier/v1`, cover image 1-board.png.
- Independent re-computation of all 198 implied values from the snapshot in
  Python: 0 mismatches. Audit sums to 758.
- `node scripts/domtest.mjs`: board, model panel, audit panel, detail dialog
  and the page's recompute check all pass.

## Licence

MIT — see `LICENSE`.
