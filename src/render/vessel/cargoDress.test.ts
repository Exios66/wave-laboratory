import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createVesselDefinition } from '../../vessel/definition';
import type { VisualBox } from '../../vessel/api';
import { CargoDress, cargoRoles, lifeboatSeat, type CargoRoles } from './cargoDress';
import { deckRing } from './detail';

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
      if (piece.box === null || piece.role === 'lifeboat') continue;
      expect(dress.replaced.has(piece.box), piece.role).toBe(true);
      const inside = threeBox(def.superstructure[piece.box]!, 0.5).containsBox(piece.bounds);
      expect(inside, `${piece.role} ${JSON.stringify(piece.bounds)}`).toBe(true);
    }
    expect([...dress.replaced].sort((a, b) => a - b)).toEqual(
      [roles.accommodation, roles.bridge, ...roles.glass, roles.funnel, ...roles.lifeboats].sort(
        (a, b) => a - b,
      ),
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

  it('seats deck gear on the deck', () => {
    const dress = new CargoDress(def, 'v1', cargoRoles(def)!, sharedMaterials());
    const ring = deckRing(def, 1);
    // Deck height at x: the deck is level across the ship, so either side's edge will do.
    const side = ring.filter((p) => p[1] < 0).sort((a, b) => a[0] - b[0]);
    const deckAt = (x: number) => {
      for (let i = 0; i + 1 < side.length; i++) {
        const [a, b] = [side[i]!, side[i + 1]!];
        if (x >= a[0] && x <= b[0]) return a[2] + ((b[2] - a[2]) * (x - a[0])) / (b[0] - a[0]);
      }
      throw new Error(`no deck at x = ${x}`);
    };
    const roles = cargoRoles(def)!;
    const keepClear = def.superstructure
      .filter((b, i) => b.material === 'cargo' || i === roles.accommodation)
      .map((b) => threeBox(b, 0.3));
    const gear = dress.pieces.filter((p) => ['bollard', 'fairlead', 'winch'].includes(p.role));
    const count = (role: string) => gear.filter((p) => p.role === role).length;
    expect(count('bollard')).toBe(8);
    expect(count('fairlead')).toBe(4);
    expect(count('winch')).toBe(2);
    for (const p of gear) {
      const x = (p.bounds.min.x + p.bounds.max.x) / 2;
      expect(Math.abs(p.bounds.min.y - deckAt(x)), `${p.role} at ${x}`).toBeLessThan(0.05);
      for (const k of keepClear) expect(k.intersectsBox(p.bounds), `${p.role} at ${x}`).toBe(false);
    }
  });

  it('puts lifeboats in their boxes', () => {
    const roles = cargoRoles(def)!;
    const dress = new CargoDress(def, 'v1', roles, sharedMaterials());
    const boats = dress.pieces.filter((p) => p.role === 'lifeboat');
    expect(new Set(boats.map((p) => p.box))).toEqual(new Set(roles.lifeboats));
    for (const p of boats) {
      // The boxes lie inside the accommodation; the boats hang just outboard of its side.
      const seat = lifeboatSeat(def, roles, p.box!);
      expect(seat.center.y * def.superstructure[p.box!]!.center.y).toBeGreaterThan(0);
      expect(Math.abs(seat.center.y) - seat.size.y / 2).toBeGreaterThan(
        def.superstructure[roles.accommodation]!.size.y / 2,
      );
      expect(threeBox(seat, 0.5).containsBox(p.bounds), JSON.stringify(p.bounds)).toBe(true);
    }
  });

  it('lashing walkways stand between the bays', () => {
    const dress = new CargoDress(def, 'v1', cargoRoles(def)!, sharedMaterials());
    const cargo = def.superstructure.filter((b) => b.material === 'cargo');
    const floor = Math.min(...cargo.map((b) => b.center.z - b.size.z / 2));
    const tier = cargo
      .filter((b) => b.center.z - b.size.z / 2 < floor + 0.5)
      .sort((a, b) => a.center.x - b.center.x);
    const walks = dress.pieces.filter((p) => p.role === 'lashing');
    expect(walks).toHaveLength(tier.length - 1);
    for (let i = 0; i + 1 < tier.length; i++) {
      const [a, b] = [tier[i]!, tier[i + 1]!];
      const gap0 = a.center.x + a.size.x / 2;
      const gap1 = b.center.x - b.size.x / 2;
      const height = Math.min(a.center.z + a.size.z / 2, b.center.z + b.size.z / 2);
      const w = walks.find((p) => p.bounds.min.x >= gap0 - 1e-6 && p.bounds.max.x <= gap1 + 1e-6);
      expect(w, `gap ${gap0}..${gap1}`).toBeDefined();
      // The grating's top at the first tier's top; railings stand above it.
      expect(Math.abs(w!.deckTop! - height)).toBeLessThan(0.02);
    }
  });
});
