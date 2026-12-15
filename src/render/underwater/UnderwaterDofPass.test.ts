import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { underwaterExtras } from './hullShadow';
import { focusBlend, UnderwaterDofPass } from './UnderwaterDofPass';

describe('underwater depth of field', () => {
  it('eases the focus: 63 % of the gap after one time constant', () => {
    const tau = 0.3;
    expect(focusBlend(2, 12, tau, tau)).toBeCloseTo(2 + 10 * (1 - Math.exp(-1)), 6);
    expect(focusBlend(2, 12, 0, tau)).toBe(2);
    // Many small steps add up to the same as one big one.
    let f = 2;
    for (let i = 0; i < 30; i++) f = focusBlend(f, 12, tau / 30, tau);
    expect(f).toBeCloseTo(2 + 10 * (1 - Math.exp(-1)), 6);
    // A very long frame lands on the target, never past it.
    expect(focusBlend(2, 12, 100, tau)).toBeCloseTo(12, 6);
  });

  it('is a Cinematic extra, only while submerged', () => {
    expect(underwaterExtras('ultra', true, true).dof).toBe(true);
    expect(underwaterExtras('ultra', true, false).dof).toBe(false);
    expect(underwaterExtras('high', true, true).dof).toBe(false);
    expect(underwaterExtras('ultra', false, true).dof).toBe(false);
  });

  it('defaults to a 12 px circle and a 0.3 s focus, off until asked for', () => {
    const pass = new UnderwaterDofPass(new THREE.PerspectiveCamera());
    expect(pass.maxCoc).toBe(12);
    expect(pass.focusTime).toBe(0.3);
    expect(pass.enabled).toBe(false);
    // Composites back into the frame it read: the buffers after it are unchanged.
    expect(pass.needsSwap).toBe(false);
    pass.setSize(800, 600);
    expect(pass.resolution).toEqual({ width: 800, height: 600 });
    expect(pass.material.fragmentShader).toContain('2.39996');
    pass.dispose();
  });

  it('reads the scene depth from the buffer the underwater pass just left, and writes neither', () => {
    // The composer's two buffers trade places each frame; right after the underwater pass's
    // swap, the scene (and its depth) is the write buffer and the fogged frame the read buffer.
    const pass = new UnderwaterDofPass(new THREE.PerspectiveCamera());
    pass.setSize(4, 4);
    const make = () =>
      new THREE.WebGLRenderTarget(4, 4, { depthTexture: new THREE.DepthTexture(4, 4) });
    const scene = make();
    const fogged = make();
    const targets: (THREE.WebGLRenderTarget | null)[] = [];
    let current: THREE.WebGLRenderTarget | null = null;
    const renderer = {
      state: { buffers: { depth: { getReversed: () => true } } },
      getRenderTarget: () => current,
      setRenderTarget: (t: THREE.WebGLRenderTarget | null) => {
        current = t;
        targets.push(t);
      },
      render: () => {},
    };
    pass.render(renderer as unknown as THREE.WebGLRenderer, scene, fogged);
    expect(pass.material.uniforms.tDepth!.value).toBe(scene.depthTexture);
    expect(pass.material.uniforms.tColor!.value).toBe(fogged.texture);
    // Never draws into the buffer whose depth it samples; the result lands back in the frame.
    expect(targets).not.toContain(scene);
    expect(targets).toContain(fogged);
    expect(current).toBe(null);
    pass.dispose();
  });
});
