import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MarineParticles } from './uwParticles';

const base = {
  camera: new THREE.Vector3(0, -5, 0),
  time: 1,
  count: 600,
  box: 60,
  size: 0.17,
  color: [0.6, 0.75, 0.8] as const,
  opacity: 0.9,
  drift: [0.1, 0.05] as const,
  sunTravel: [0, -1, 0] as const,
  sparkle: 0,
};

describe('MarineParticles bloom', () => {
  it('hands the bloom, the camera speed and the flare points to the shader', () => {
    const p = new MarineParticles(1500);
    const flares = [
      new THREE.Vector3(1, -4, 2),
      new THREE.Vector3(3, -6, 1),
      new THREE.Vector3(0, -9, 5),
      new THREE.Vector3(8, -3, 2),
    ];
    p.update({ ...base, bloom: 0.7, camSpeed: 1.5, flarePts: flares });
    const u = (p.points.material as THREE.ShaderMaterial).uniforms;
    expect(u.uBloom!.value).toBeCloseTo(0.7, 6);
    expect(u.uCamSpeed!.value).toBeCloseTo(1.5, 6);
    const pts = u.uFlarePts!.value as THREE.Vector3[];
    expect(pts).toHaveLength(4);
    expect(pts.map((v) => v.toArray())).toEqual(flares.map((v) => v.toArray()));
    p.dispose();
  });

  it('keeps the bloom off when none is given and puts the flare points far away', () => {
    const p = new MarineParticles(1500);
    p.update(base);
    const u = (p.points.material as THREE.ShaderMaterial).uniforms;
    expect(u.uBloom!.value).toBe(0);
    expect(u.uCamSpeed!.value).toBe(0);
    for (const v of u.uFlarePts!.value as THREE.Vector3[]) expect(v.length()).toBeGreaterThan(1e5);
    p.dispose();
  });

  it('declares the bloom only in the full-tier program', () => {
    const p = new MarineParticles(1500);
    const m = p.points.material as THREE.ShaderMaterial;
    const vert = m.vertexShader;
    const at = vert.indexOf('uniform float uBloom;');
    expect(at).toBeGreaterThan(0);
    const before = vert.slice(0, at);
    expect(before.lastIndexOf('#ifdef UW_PARTICLE_DETAIL')).toBeGreaterThan(
      before.lastIndexOf('#endif'),
    );
    p.dispose();
  });
});
