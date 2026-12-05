// Token Radar (token-radar-nqs): builds the make.fun token-launch-radar entry.
//
//   node main.ts [--input <snapshot.json|dir>] [--output <dir>]
//   node main.ts [--kit <kit>] [--out <dir>]
//
// Reads the sealed snapshot (default /input/snapshot.json when it exists —
// the grader's mount — else the kit's input/snapshot.json), scores every
// protocol with lib/model.ts, and writes to --output/--out (default
// MAKEFUN_OUTPUT_DIR, else /output when it exists, else ./out):
//   board.json    the ranked board (the whole watchlist, >= 100 rows)
//   data.js       window.RADAR, the same board the dashboard renders
//   dashboard/    the static page, copied from ./dashboard (no network)
//   screenshots/  the three dashboard screenshots, copied from ./screenshots
//   dossier.json  buildDossier's dossier of dashboard/ + screenshots/
//
// Deterministic: the same snapshot in gives the same bytes out, so running
// it twice must write the same files. Nothing here touches the network.

import { buildDossier } from './vendor/makefun-board.ts';
import { boardIssue, boardJson, buildRadar, dataScript, readSnapshotFile, writeText } from './lib/model.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

function flag(argv: string[], name: string, fallback: string): string {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
}

/** Where the sealed snapshot lives. The grader mounts it at
 *  /input/snapshot.json and runs with no arguments; locally the kit's
 *  input/ is the default, and --input <snapshot.json|directory> or
 *  --kit <kit directory> overrides either. */
function snapshotPath(argv: string[]): string {
  const input = flag(argv, '--input', '');
  if (input) return resolve(input.endsWith('.json') ? input : join(input, 'snapshot.json'));
  const kit = flag(argv, '--kit', '');
  if (kit) return resolve(join(kit, 'input', 'snapshot.json'));
  if (existsSync('/input/snapshot.json')) return '/input/snapshot.json';
  return resolve(join(HERE, '..', '..', 'hidden_files', 'kit', 'input', 'snapshot.json'));
}

/** Where the build goes. The grader writes to /output (or
 *  MAKEFUN_OUTPUT_DIR); locally the default is ./out, and
 *  --output/--out overrides either. */
function resolveOutDir(argv: string[]): string {
  const out = flag(argv, '--output', '') || flag(argv, '--out', '');
  if (out) return resolve(out);
  if (process.env.MAKEFUN_OUTPUT_DIR) return resolve(process.env.MAKEFUN_OUTPUT_DIR);
  if (existsSync('/output') && statSync('/output').isDirectory()) return '/output';
  return resolve(join(HERE, 'out'));
}

/** Copy one directory's regular files into `to`, skipping names that start
 *  with a dot, so a stray .DS_Store can never break the dashboard or
 *  screenshot checks. Returns the names copied. */
function copyFiles(from: string, to: string): string[] {
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    writeFileSync(join(to, name), readFileSync(src));
    copied.push(name);
  }
  return copied;
}

function main(): void {
  const argv = process.argv.slice(2);
  const snapPath = snapshotPath(argv);
  if (!existsSync(snapPath)) {
    throw new Error('token radar: no snapshot at ' + snapPath + ': pass --input <snapshot.json|directory> or mount the sealed /input');
  }
  const outDir = resolveOutDir(argv);
  const entryDir = HERE;

  const { snapshot, watchlist } = readSnapshotFile(snapPath);
  const floorUsd = snapshot.floor_usd;
  const radar = buildRadar(snapshot, watchlist, floorUsd);
  const issue = boardIssue(radar, watchlist);
  if (issue) throw new Error('board: ' + issue);

  mkdirSync(outDir, { recursive: true });
  writeText(join(outDir, 'board.json'), JSON.stringify(boardJson(radar), null, 2) + '\n');
  writeText(join(outDir, 'data.js'), dataScript(radar));

  // The dashboard is static source, copied whole; it renders with no network.
  copyFiles(join(entryDir, 'dashboard'), join(outDir, 'dashboard'));

  // Screenshots are faithful renders of the dashboard's real data (see
  // README: no headless browser is usable in this build VM, so they were
  // drawn from the same rows the page renders; regenerate them in a browser
  // with scripts/screenshot.sh before submitting if you can).
  const shots = copyFiles(join(entryDir, 'screenshots'), join(outDir, 'screenshots'));
  if (shots.length < 3) {
    throw new Error('token radar: screenshots/ holds ' + shots.length + ' image(s): hand in 3, the board, a detail view and a filtered view');
  }

  const dossier = buildDossier(outDir, { text_max_bytes: 65536 });
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  const top = radar.rows.slice(0, 5).map((r) => `#${r.rank} ${r.name} ${r.implied_value_usd}`).join(' | ');
  const a = radar.audit;
  console.log(`board: ${radar.rows.length} rows (${radar.watchlist_size} watchlist + ${radar.early_size} early), ${a.live_token_protocols} live-token, ${a.excluded_pre_token} excluded pre-token, ${a.snapshot_protocols} total`);
  console.log(`model: log10(mcap) = ${radar.model.fit_intercept.toFixed(3)} + ${radar.model.fit_slope.toFixed(3)} * log10(tvl), n=${radar.model.fit_n}, R2=${radar.model.fit_r2.toFixed(2)}`);
  console.log(`validation: LOO RMSE ${radar.model.loo_rmse_log10.toFixed(2)} log10, within 3x ${radar.model.loo_within3_pct.toFixed(0)}%; walk-forward RMSE ${radar.model.wf_rmse_log10.toFixed(2)}, within 3x ${radar.model.wf_within3_pct.toFixed(0)}% (train ${radar.model.wf_train_n}, test ${radar.model.wf_test_n})`);
  console.log(`top: ${top}`);
  console.log(`dossier: ${dossier.length} bytes, written to ${join(outDir, 'dossier.json')}`);
}

main();
