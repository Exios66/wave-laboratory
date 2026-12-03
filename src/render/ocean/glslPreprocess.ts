/**
 * Resolve the `#ifdef` / `#ifndef` / `#else` / `#endif` directives that name one of `names`,
 * keeping the lines of the branch that `defined` selects. Every other preprocessor line (and the
 * `#else` / `#endif` that belong to it) is left untouched. Used by tests to see exactly the
 * source a program compiles to for a given set of hero defines.
 */
export function resolveIfdefs(
  src: string,
  defined: ReadonlySet<string>,
  names: ReadonlySet<string>,
): string {
  // One frame per open conditional: whether it is one we resolve, and if so which branch is on.
  const stack: { named: boolean; on: boolean }[] = [];
  const emitting = () => stack.every((f) => !f.named || f.on);
  const out: string[] = [];
  for (const line of src.split('\n')) {
    const m = /^\s*#\s*(ifdef|ifndef|if|else|elif|endif)\b\s*(\w*)/.exec(line);
    if (m) {
      const [, kind, name] = m;
      if (kind === 'ifdef' || kind === 'ifndef') {
        if (names.has(name!)) {
          const on = defined.has(name!) === (kind === 'ifdef');
          stack.push({ named: true, on });
          continue;
        }
        stack.push({ named: false, on: true });
      } else if (kind === 'if') {
        stack.push({ named: false, on: true });
      } else if (kind === 'else') {
        const top = stack[stack.length - 1];
        if (top?.named) {
          top.on = !top.on;
          continue;
        }
      } else if (kind === 'endif') {
        const top = stack.pop();
        if (top?.named) continue;
      }
    }
    if (emitting()) out.push(line);
  }
  return out.join('\n');
}
