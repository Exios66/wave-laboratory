import type { Experiment } from '../schema/experiment';

/** The module a script runs as. The script starts on line 1, after what is put before it. */
export function wrapScript(code: string, scene: Experiment, host: string): string {
  // JSON is valid JavaScript; "<" is escaped only for tools that look for tags.
  const json = JSON.stringify(scene).replace(/</g, '\\u003c');
  return `import ${JSON.stringify(host)};__wavelab.begin(${json});${code}\n;__wavelab.end();`;
}

/** Line of the script an error came through, from its stack: the innermost frame in the blob. */
export function scriptLine(err: unknown): number | null {
  if (!(err instanceof Error)) return null;
  const line = /blob:[^\s()]*?:(\d+):\d+/.exec(err.stack ?? '')?.[1];
  return line ? Number(line) : null;
}
