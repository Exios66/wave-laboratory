import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createVesselDefinition } from '../../vessel/definition';
import type { VisualBox } from '../../vessel/api';
import { CargoDress, cargoRoles, type CargoRoles } from './cargoDress';

const def = createVesselDefinition('cargo-ship');

function sharedMaterials() {
  return {
    superstructure: new THREE.MeshStandardMaterial(),
    accent: new THREE.MeshStandardMaterial(),
    glass: new THREE.MeshStandardMaterial(),
  };
}

/** A body-frame box in Three.js axes (x forward, y up, z = −body y), grown by `margin`. */
function threeBox(b: VisualBox, margin: number): THREE.Box3 {
  const c = new THREE.Vector3(b.center.x, b.center.z, -b.center.y);
  const h = new THREE.Vector3(b.size.x / 2, b.size.z / 2, b.size.y / 2);
  return new THREE.Box3(c.clone().sub(h), c.clone().add(h)).expandByScalar(margin);
}

function sizeOf(i: number): number[] {
  const s = def.superstructure[i]!.size;
  return [s.x, s.y, s.z];
}

describe('cargo ship dressing', () => {
  it("finds the cargo ship's roles", () => {
    const r = cargoRoles(def)!;
    expect(r).not.toBeNull();
    expect(sizeOf(r.accommodation)).toEqual([10, 16, 15.5]);
    expect(sizeOf(r.bridge)).toEqual([5, 20, 1.8]);
    expect(sizeOf(r.funnel)).toEqual([3.5, 3.5, 5]);
    expect(r.lifeboats.map((i) => def.superstructure[i]!.center.y).sort()).toEqual([-7.2, 7.2]);
    expect(r.glass).toHaveLength(1);
    expect(cargoRoles(createVesselDefinition('trawler'))).toBeNull();
  });

  it('keeps each replacement inside its box', () => {
    const roles = cargoRoles(def) as CargoRoles;
    const dress = new CargoDress(def, 'v1', roles, sharedMaterials());
    const seen = new Set(dress.pieces.map((p) => p.role));
    for (const role of ['accommodation', 'bridge', 'glass', 'funnel']) expect(seen).toContain(role);
    for (const piece of dress.pieces) {
      expect(dress.replaced.has(piece.box), piece.role).toBe(true);
      const inside = threeBox(def.superstructure[piece.box]!, 0.5).containsBox(piece.bounds);
      expect(inside, `${piece.role} ${JSON.stringify(piece.bounds)}`).toBe(true);
    }
    expect([...dress.replaced].sort((a, b) => a - b)).toEqual(
      [roles.accommodation, roles.bridge, ...roles.glass, roles.funnel].sort((a, b) => a - b),
    );
  });

  it('stays within the draw and triangle budget', () => {
    const dress = new CargoDress(def, 'v1', cargoRoles(def)!, sharedMaterials());
    let meshes = 0;
    let triangles = 0;
    dress.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      const g = m.geometry;
      triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    });
    expect(dress.draws).toBe(meshes);
    expect(dress.triangles).toBe(triangles);
    expect(dress.draws).toBeLessThanOrEqual(12);
    expect(dress.triangles).toBeLessThanOrEqual(80000);
  });

  it('tags every mesh for picking and the shared materials carry box frames', () => {
    const shared = sharedMaterials();
    const dress = new CargoDress(def, 'v1', cargoRoles(def)!, shared);
    dress.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      expect(m.userData.pickKind).toBe('vessel');
      expect(m.userData.pickId).toBe('v1');
      if (m.material === shared.superstructure || m.material === shared.accent) {
        expect(m.geometry.getAttribute('aBoxHalf')).toBeDefined();
        expect(m.geometry.getAttribute('uv')).toBeDefined();
      }
    });
  });

  it('owns and frees its materials', () => {
    const shared = sharedMaterials();
    const dress = new CargoDress(def, 'v1', cargoRoles(def)!, shared);
    for (const m of dress.materials) expect(Object.values(shared)).not.toContain(m);
    let expected = dress.materials.length;
    let disposed = 0;
    for (const m of dress.materials) m.addEventListener('dispose', () => disposed++);
    dress.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      expected++;
      m.geometry.addEventListener('dispose', () => disposed++);
    });
    let sharedDisposed = 0;
    for (const m of Object.values(shared)) m.addEventListener('dispose', () => sharedDisposed++);
    dress.dispose();
    expect(disposed).toBe(expected);
    expect(sharedDisposed).toBe(0);
  });
});
