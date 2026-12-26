/**
 * Runs a lab script without a browser: `pnpm lab file.js [--scene x.wavelab.json]
 * [--preset id] [--csv out.csv] [--json out.json]`.
 *
 * The script sees the same `lab`, `print` and helpers as in the app's Script tab (src/script).
 * It is an ordinary Node module, so it can also import files and packages. Use only scripts you
 * trust: unlike in the browser, nothing keeps it from your files and network.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const USAGE =
  'Usage: pnpm lab file.js [--scene x.wavelab.json | --preset id] [--csv out.csv] [--json out.json]';

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    scene: { type: 'string' },
    preset: { type: 'string' },
    csv: { type: 'string' },
    json: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
// `pnpm lab -- file.js` passes the dashes on.
const [file] = positionals.filter((p) => p !== '--');
if (opts.help || !file) {
  console.info(USAGE);
  process.exit(opts.help ? 0 : 2);
}

const root = fileURLToPath(new URL('..', import.meta.url));
// Vite only as a compiler of the app's TypeScript: no port is opened and no file is watched.
const vite = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, watch: null, hmr: false, ws: false },
});

const rows = [];
const started = performance.now();
let simulated = 0;
try {
  const { install } = await vite.ssrLoadModule('/src/script/lab.ts');
  const { parseExperiment } = await vite.ssrLoadModule('/src/schema/experiment.ts');
  const { presetExperiment } = await vite.ssrLoadModule('/src/schema/presets.ts');
  let scene = presetExperiment();
  if (opts.scene) {
    const parsed = parseExperiment(JSON.parse(await readFile(opts.scene, 'utf8')));
    if (!parsed.ok) throw new Error(`${opts.scene}: ${parsed.errors.join('; ')}`);
    scene = parsed.experiment;
  }
  const lab = install(globalThis, scene, (e) => {
    if (e.type === 'log') console.info(e.text);
    else if (e.type === 'row') {
      rows.push(e.row);
      console.info(
        Object.entries(e.row)
          .map(([k, v]) => `${k}: ${typeof v === 'number' ? +v.toPrecision(5) : v}`)
          .join('   '),
      );
    } else if (e.type === 'progress') simulated = e.done;
  });
  if (opts.preset) lab.load(opts.preset);
  await import(pathToFileURL(resolve(file)).href);
} catch (err) {
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exitCode = 1;
} finally {
  await vite.close();
}

if (rows.length > 0) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  if (opts.csv) {
    const lines = [columns, ...rows.map((r) => columns.map((c) => r[c]))];
    await writeFile(opts.csv, lines.map((l) => l.map(cell).join(',')).join('\n') + '\n');
  }
  if (opts.json) await writeFile(opts.json, JSON.stringify(rows, null, 2) + '\n');
}
const wall = (performance.now() - started) / 1000;
console.info(
  `${rows.length} results, ${simulated.toFixed(0)} s simulated in ${wall.toFixed(1)} s.`,
);
