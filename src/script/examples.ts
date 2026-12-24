/** Scripts to start from, shown in the Script tab. */
export interface ScriptExample {
  id: string;
  title: string;
  code: string;
}

export const EXAMPLES: readonly ScriptExample[] = [
  {
    id: 'headings',
    title: 'Roll against heading',
    code: `// How much does a trawler roll on different headings in the same sea?
lab.clear();
lab.ocean.add(jonswap({ hs: 2.5, tp: 8, dir: 0 }));
const ship = lab.ships.spawn('trawler', { speed: 6 });

for (const heading of range(0, 180, 45)) {
  lab.reset();
  ship.setHeading(heading);
  lab.run({ seconds: 40, settle: 10 });
  const { roll, pitch } = ship.stats;
  lab.report.add({ heading, 'roll rms': roll.rms, 'pitch rms': pitch.rms });
}
lab.report.plot('heading', 'roll rms', 'pitch rms');
print('Waves come from the north: heading 0 meets them, 90 has them on the side.');
`,
  },
  {
    id: 'scene',
    title: 'Try the open experiment in higher seas',
    code: `// Runs the experiment that is open in the app, with its waves made higher step by step.
const base = lab.copy(lab.scene);
if (base.vessels.length === 0) throw new Error('Open an experiment with a ship first.');

for (const factor of [0.5, 1, 1.5, 2]) {
  lab.reset();
  lab.scene = lab.copy(base);
  for (const w of lab.scene.waves) {
    if ('hs' in w) w.hs *= factor;
    if ('height' in w) w.height *= factor;
  }
  lab.run({ seconds: 30, settle: 10 });
  const ship = lab.ships.get();
  lab.report.add({
    factor,
    'wave height': lab.diagnostics.hs,
    'pitch rms': ship.stats.pitch.rms,
    'most roll': Math.max(ship.stats.roll.max, -ship.stats.roll.min),
    'seasick %': ship.seasickness,
  });
}
lab.report.plot('wave height', 'pitch rms', 'most roll');
`,
  },
  {
    id: 'gauge',
    title: 'Measure a sea with a gauge',
    code: `// Does a gauge find the sea that was asked for?
lab.clear();
lab.ocean.add(jonswap({ hs: 3, tp: 10 }));
const gauge = lab.gauges.add({ x: 0, y: 0 });
lab.scene.timestep = 1 / 30; // enough without ships, and four times as fast

for (const minutes of [2, 5, 10]) {
  lab.reset();
  lab.run(minutes * 60);
  const { hs, tz, count, hmax } = gauge.stats;
  lab.report.add({ minutes, waves: count, hs, 'mean period': tz, 'highest wave': hmax });
}
print('Asked for: Hs 3 m. A longer record comes closer.');
`,
  },
  {
    id: 'dam',
    title: 'Speed of a dam-break bore',
    code: `// Times the bore between two gauges and compares it with shallow-water theory.
lab.load('dam-break');
lab.scene.vessels = [];
lab.scene.probes = [];
const a = lab.gauges.add({ x: 10 });
const b = lab.gauges.add({ x: 50 });

for (const drop of [1, 2, 3]) {
  lab.reset();
  lab.scene.basin.start.drop = drop;
  const dry = -drop + 0.2;
  lab.run({ seconds: 60, until: () => a.eta > dry });
  const t = lab.time;
  lab.run({ seconds: 60, until: () => b.eta > dry });
  const depth = lab.scene.basin.depth - drop;
  const behind = lab.scene.basin.depth + b.eta;
  // A bore from depth h1 into h0 travels at sqrt(g h1 (h0 + h1) / (2 h0)).
  const theory = Math.sqrt((9.81 * behind * (depth + behind)) / (2 * depth));
  lab.report.add({ 'depth ahead': depth, speed: 40 / (lab.time - t), theory });
}
`,
  },
];
