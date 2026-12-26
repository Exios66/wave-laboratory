import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import birdsFile from '../../../public/models/birds.glb?raw';
import crewFile from '../../../public/models/crew.glb?raw';
import reefFile from '../../../public/models/reef.glb?raw';
import seabedFile from '../../../public/models/seabed.glb?raw';
import shoreFile from '../../../public/models/shore.glb?raw';
import seaFile from '../../../public/models/sea.glb?raw';
import { crewLook } from './crewLooks';
import { LOOKS } from './wildlife';
import { birdLook, createBirdSlots } from './birds';
import { CAPTAIN_VARIANTS, OUTFITS, SAILOR_VARIANTS } from './sailors';
import { MARINE_LOOKS } from '../underwater/marineLifeModel';
import { LIFE_LOOKS } from '../underwater/lifeModels';
import { SEABED_LOOKS } from '../underwater/scenery';
import { BUSH_LOOKS, PALM_LOOKS } from './islands';
import { SHIP_LOOKS } from './traffic';
import { modelsOf, packFromScene, showInstances, SpriteLibrary } from './sprites';

/** The names in a committed pack: a .glb opens with a JSON chunk that lists its meshes. */
const namesIn = (file: string): Set<string> =>
  new Set([...file.matchAll(/"name":"([a-z-]+)"/g)].map((m) => m[1]!));

function scene(): THREE.Group {
  const map = new THREE.Texture();
  const normalMap = new THREE.Texture();
  const root = new THREE.Group();
  for (const [name, x] of [
    ['one', 1],
    ['two', 2],
  ] as const) {
    const g = new THREE.BoxGeometry(1, 1, 1);
    // Quantized packs scale their nodes and hold normalized integers.
    g.setAttribute('_rig', new THREE.BufferAttribute(new Uint8Array(3 * 24).fill(255), 3, true));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, normalMap }));
    m.name = name;
    m.scale.setScalar(x);
    root.add(m);
  }
  return root;
}

describe('showInstances', () => {
  it('draws an empty mesh once, so that its shape is on the graphics card before it is needed', () => {
    const m = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.Material(), 4);
    m.count = 0;
    showInstances(m);
    showInstances(m);
    // Still waiting: the layer may be hidden and not drawn yet.
    expect(m.visible).toBe(true);
    (m.onAfterRender as () => void)();
    showInstances(m);
    expect(m.visible).toBe(false);
    m.count = 2;
    showInstances(m);
    expect(m.visible).toBe(true);
    m.count = 0;
    showInstances(m);
    expect(m.visible).toBe(false);
  });
});

describe('sprite packs', () => {
  it('bakes node transforms and normalized rigs into plain geometry with shared maps', () => {
    const pack = packFromScene(scene());
    expect([...pack.models.keys()]).toEqual(['one', 'two']);
    const g = pack.models.get('two')!;
    expect(g.boundingBox!.max.x).toBeCloseTo(1);
    expect(g.getAttribute('aRig').getX(3)).toBe(1);
    expect(pack.map).not.toBeNull();
    expect(pack.normalMap).not.toBeNull();
    expect(() => modelsOf(pack, ['three'])).toThrow(/three/);
  });

  it('asks for a pack once and hands it over when it has loaded', async () => {
    const load = vi.fn(() => Promise.resolve(scene()));
    const lib = new SpriteLibrary('/models/', load);
    expect(lib.get('sea')).toBeNull();
    expect(lib.get('sea')).toBeNull();
    await vi.waitFor(() => expect(lib.get('sea')).not.toBeNull());
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('/models/sea.glb');
    lib.dispose();
    expect(lib.get('birds')).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps going without a pack that fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lib = new SpriteLibrary('/models/', () => Promise.reject(new Error('offline')));
    lib.get('sea');
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(lib.get('sea')).toBeNull();
    warn.mockRestore();
  });

  it('holds every model the crews wear, with no two crewmates alike', () => {
    const have = namesIn(crewFile);
    expect(have.has('lantern')).toBe(true);
    OUTFITS.forEach((_, outfit) => {
      const looks = new Set<string>();
      for (let v = 0; v < SAILOR_VARIANTS + CAPTAIN_VARIANTS; v++) {
        const look = crewLook(outfit, v);
        for (const p of look.parts) expect(have, p).toContain(p);
        looks.add(JSON.stringify(look));
      }
      expect(looks.size).toBe(SAILOR_VARIANTS + CAPTAIN_VARIANTS);
    });
  });

  it('holds every animal and bird', () => {
    const sea = namesIn(seaFile);
    for (const names of Object.values(LOOKS)) for (const n of names) expect(sea).toContain(n);
    const reef = namesIn(reefFile);
    for (const l of Object.values(MARINE_LOOKS).flat()) expect(reef).toContain(l.model);
    const seabed = namesIn(seabedFile);
    const life = Object.values(LIFE_LOOKS).flat();
    for (const n of [...life.map((l) => l.model), ...Object.values(SEABED_LOOKS).flat()])
      for (const name of [n, `${n}-far`]) expect(seabed).toContain(name);
    const shore = namesIn(shoreFile);
    for (const n of [...PALM_LOOKS, ...BUSH_LOOKS, ...Object.values(SHIP_LOOKS).flat()])
      for (const name of [n, `${n}-far`]) expect(shore).toContain(name);
    const birds = namesIn(birdsFile);
    for (const slot of createBirdSlots(20260)) expect(birds).toContain(birdLook(slot).model);
  });
});
