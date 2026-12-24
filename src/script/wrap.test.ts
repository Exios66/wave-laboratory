import { describe, expect, it } from 'vitest';
import { presetExperiment } from '../schema/presets';
import { scriptLine, wrapScript } from './wrap';

describe('wrapScript', () => {
  it('leaves the script on its own lines, so that errors name the right one', () => {
    const code = 'const a = 1;\nprint(a);\n// the end';
    const lines = wrapScript(code, presetExperiment(), 'http://x/host.js').split('\n');
    expect(lines[0]!.endsWith('const a = 1;')).toBe(true);
    expect(lines[1]).toBe('print(a);');
    expect(lines[2]).toBe('// the end');
    expect(lines).toHaveLength(4);
  });

  it('passes any name of a scene as data', () => {
    const scene = { ...presetExperiment(), name: '"); evil(); ("</script>\u2028' };
    const head = wrapScript('', scene, 'h').split(/\n/)[0]!;
    const json = head.slice(head.indexOf('.begin(') + 7, head.lastIndexOf(');'));
    expect(JSON.parse(json).name).toBe(scene.name);
    expect(head).not.toContain('</script>');
  });
});

describe('scriptLine', () => {
  it('names the line of the script, not the one inside the app that threw', () => {
    const err = new Error('no');
    err.stack =
      'Error: no\n    at Lab.load (http://localhost:5199/assets/host-x.js:115:9)\n' +
      '    at blob:http://localhost:5199/1b2c-33:7:5';
    expect(scriptLine(err)).toBe(7);
    err.stack = 'load@http://h/assets/host-x.js:1:9\n@blob:http://h/1b2c:3:5\n';
    expect(scriptLine(err)).toBe(3);
    err.stack = 'Error: no\n    at http://h/x.js:1:2';
    expect(scriptLine(err)).toBeNull();
    expect(scriptLine('text')).toBeNull();
  });
});
