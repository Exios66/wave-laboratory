import { describe, expect, it } from 'vitest';

/** Every render source, as text (tests left out). */
const SOURCES = import.meta.glob(['./**/*.ts', '!./**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** The `/* glsl *\/` template literals in a source, with any `${…}` left in as written. */
function glslBlocks(src: string): string[] {
  const out: string[] = [];
  const open = /\/\* glsl \*\/\s*`/g;
  while (open.exec(src)) {
    let i = open.lastIndex;
    let depth = 0;
    while (i < src.length) {
      const c = src[i]!;
      if (depth === 0 && c === '`') break;
      if (c === '$' && src[i + 1] === '{') {
        depth++;
        i += 2;
        continue;
      }
      if (depth > 0 && c === '{') depth++;
      if (depth > 0 && c === '}') depth--;
      i++;
    }
    out.push(src.slice(open.lastIndex, i));
    open.lastIndex = i + 1;
  }
  return out;
}

describe('GLSL smoothstep edges', () => {
  it('finds the shader sources', () => {
    const blocks = Object.values(SOURCES).flatMap(glslBlocks);
    expect(blocks.length).toBeGreaterThan(50);
  });

  it('never puts the edges the wrong way round, which GLSL leaves undefined', () => {
    const bad: string[] = [];
    const call = /smoothstep\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,/g;
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const block of glslBlocks(src)) {
        for (const m of block.matchAll(call)) {
          if (Number(m[1]) >= Number(m[2])) bad.push(`${file}: ${m[0]}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
