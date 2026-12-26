#!/usr/bin/env node
// Sculpt and paint the app's animals, crew and scenery into public/models/<pack>.glb.
//
//   node scripts/build-sprites.mjs [--draft] [pack…]
//
// Every pack is original work made by the code in scripts/sprites/, so nothing is downloaded. The
// output is committed; run this again only after changing a sculpture. Packs build in parallel.
// `--draft` paints at half size, four times as fast, for looking at a shape; never commit a draft.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Pack → atlas edge [px]. */
const PACKS = { sea: 1536, birds: 1024, crew: 1536, reef: 1536, seabed: 2048, shore: 2048 };

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..', 'public', 'models');

if (process.argv[2] === '--one') {
  const name = process.argv[3];
  const draft = process.argv[4] === '--draft';
  const { Pack } = await import('./sprites/sculpt.mjs');
  const { build } = await import(pathToFileURL(path.join(here, 'sprites', `${name}.mjs`)).href);
  const pack = new Pack(name, PACKS[name] / (draft ? 2 : 1));
  build(pack);
  console.info(await pack.write(outDir));
} else {
  const given = process.argv.slice(2);
  const draft = given.includes('--draft') ? ['--draft'] : [];
  const asked = given.filter((a) => a !== '--draft');
  const names = asked.length > 0 ? asked : Object.keys(PACKS);
  const run = (name) =>
    new Promise((done, fail) => {
      if (!(name in PACKS)) return fail(new Error(`no such pack: ${name}`));
      const args = [fileURLToPath(import.meta.url), '--one', name, ...draft];
      spawn(process.execPath, args, { stdio: 'inherit' }).on('exit', (code) =>
        code ? fail(new Error(`${name} failed`)) : done(),
      );
    });
  await Promise.all(names.map(run));
}
