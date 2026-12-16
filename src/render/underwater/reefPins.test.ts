import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { resolveIfdefs } from '../ocean/glslPreprocess';
import { UnderwaterShader } from './UnderwaterPass';
import { createUwUniforms, patchUnderwaterMaterial, type UwSurface } from './uwMaterials';
import { PARTICLE_FRAG, PARTICLE_VERT } from './uwParticles';
import { REEF_DEFINES } from '../../test/reefDefines';

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const plain = (src: string) => sha256(resolveIfdefs(src, new Set(), REEF_DEFINES));

/** The vertex and fragment source a patched standard material compiles from. */
function patched(surface: UwSurface, sway: boolean): string {
  const mat = new THREE.MeshStandardMaterial();
  patchUnderwaterMaterial(mat, createUwUniforms(), { surface, sway });
  const lib = THREE.ShaderLib.standard;
  const shader = {
    uniforms: {},
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  return `${shader.vertexShader}\n//--\n${shader.fragmentShader}`;
}

describe('Low and Medium underwater programs', () => {
  // Pinned at 6723d4d, before the reef. The three patched materials share one source (the sway
  // and surface branches are switched by defines), so they hash alike today; each is pinned so a
  // change to any one is caught. with every full-tier define resolved away, the programs
  // the Low and Medium tiers compile must not change at all.
  it('keeps the Low and Medium underwater programs byte-identical to the base', async () => {
    expect({
      absorption: await plain(UnderwaterShader.fragmentShader),
      seabed: await plain(patched('seabed', false)),
      plant: await plain(patched('plant', true)),
      hard: await plain(patched('hard', false)),
      particleVert: await plain(PARTICLE_VERT),
      particleFrag: await plain(PARTICLE_FRAG),
    }).toEqual({
      // Re-pinned when its reversed smoothstep became 1 − smoothstep (glslEdges.test.ts): the
      // same curve, written the way GLSL defines.
      absorption: '5c514ebe40aa2704969db10b4df1d162810266d3755dcfd5d40cba27a1505eef',
      seabed: '5815a55bf96266f0f429e2abebaffef715d39597e1c9c705447232b6939e2bd4',
      plant: '5815a55bf96266f0f429e2abebaffef715d39597e1c9c705447232b6939e2bd4',
      hard: '5815a55bf96266f0f429e2abebaffef715d39597e1c9c705447232b6939e2bd4',
      particleVert: 'd24be6fcd088e637662455821a14d5914b21517adef19bea4c151192a6dc157a',
      particleFrag: '67ec476f1815c50d6f4ed0aac424a5bea95f688b35ce01dfc1631d37d75fe1e4',
    });
  });
});
