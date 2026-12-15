import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ShipAoPass } from './ShipAoPass';

describe('ShipAoPass', () => {
  it('draws at full size with Cinematic and half size on Ultra', () => {
    const camera = new THREE.PerspectiveCamera(55, 4 / 3, 0.5, 5000);
    const pass = new ShipAoPass(new THREE.Scene(), camera);
    expect(pass.needsSwap).toBe(false);
    pass.mode = 'full';
    pass.setSize(800, 600);
    expect(pass.resolution).toEqual({ width: 800, height: 600 });
    expect(pass.depthResolution).toEqual({ width: 800, height: 600 });
    pass.mode = 'half';
    expect(pass.resolution).toEqual({ width: 400, height: 300 });
    expect(pass.depthResolution).toEqual({ width: 400, height: 300 });
    pass.dispose();
  });
});
