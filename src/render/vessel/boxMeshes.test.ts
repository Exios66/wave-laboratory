import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VesselTypeSchema } from '../../schema/experiment';
import { createVesselDefinition } from '../../vessel/definition';
import type { VesselDefinition, VisualMaterial } from '../../vessel/api';
import { boxMeshes, type BoxMeshDeps } from './boxMeshes';

declare const process: { env: Record<string, string | undefined> };

export const testBoxDeps: BoxMeshDeps = {
  material: (kind, palette) => new THREE.MeshStandardMaterial({ color: palette[kind] ?? 0x888888 }),
  texture: () => new THREE.Texture(),
  colors: new Proxy({} as Record<VisualMaterial, number>, { get: () => 0x888888 }),
};

export function hullTopOf(def: VesselDefinition): number {
  let top = -Infinity;
  const p = def.renderHull.positions;
  for (let i = 2; i < p.length; i += 3) top = Math.max(top, p[i]!);
  return top;
}

/** Vertices and triangles per box material (summed over meshes). */
export function countsByMaterial(meshes: THREE.Mesh[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const m of meshes) {
    const k = String(m.userData.boxMaterial);
    const g = m.geometry;
    const v = g.getAttribute('position').count;
    const t = (g.index ? g.index.count : v) / 3;
    const prev = out[k] ?? [0, 0];
    out[k] = [prev[0] + v, prev[1] + t];
  }
  return out;
}

function plainCounts(type: Parameters<typeof createVesselDefinition>[0]) {
  const def = createVesselDefinition(type);
  const meshes = boxMeshes(def, 'v1', new Set(), new Map(), [], [], hullTopOf(def), testBoxDeps);
  return countsByMaterial(meshes);
}

// Pinned from the box loop as it stood inside LabRenderer.buildVessel (moved verbatim).
const PINNED: Record<string, Record<string, [number, number]>> = {
  'box-barge': { cargo: [288, 144], superstructure: [900, 300], glass: [24, 12] },
  wigley: { superstructure: [900, 300], glass: [24, 12], accent: [24, 12] },
  'cargo-ship': {
    cargo: [7608, 3804],
    superstructure: [3600, 1200],
    glass: [24, 12],
    accent: [1836, 612],
    deck: [24, 12],
  },
  trawler: { superstructure: [1800, 600], glass: [24, 12], accent: [96, 48] },
  'patrol-boat': { superstructure: [1800, 600], glass: [24, 12], accent: [936, 312] },
  lifeboat: { accent: [900, 300], glass: [24, 12] },
  'oil-tanker': {
    accent: [17100, 5700],
    superstructure: [2700, 900],
    glass: [24, 12],
    deck: [24, 12],
  },
  'aircraft-carrier': {
    flightdeck: [48, 24],
    superstructure: [2700, 900],
    glass: [24, 12],
    accent: [17712, 5904],
  },
  'pirate-ship': {
    wood: [48, 24],
    glass: [24, 12],
    gold: [72, 36],
    deck: [24, 12],
    flag: [24, 12],
    accent: [288, 144],
  },
  'sloop-yacht': {
    deck: [24, 12],
    superstructure: [900, 300],
    glass: [24, 12],
    accent: [24, 12],
    flag: [24, 12],
  },
  submarine: { glass: [24, 12], superstructure: [24, 12], accent: [168, 84] },
  catamaran: { superstructure: [900, 300], glass: [24, 12], accent: [48, 24], deck: [24, 12] },
};

describe('boxMeshes', () => {
  it('factored box meshes are unchanged', () => {
    const all: Record<string, Record<string, [number, number]>> = {};
    for (const type of VesselTypeSchema.options) all[type] = plainCounts(type);
    if (process.env.PRINT_BOX_COUNTS) console.info(JSON.stringify(all));
    expect(all).toEqual(PINNED);
  });
});
