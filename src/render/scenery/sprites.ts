/**
 * Sprite packs: the sculpted and painted animals, crew and dressing in `public/models/<pack>.glb`,
 * made by `scripts/build-sprites.mjs`. A pack holds many models that share one colour and one
 * normal atlas, so a layer draws all of its animals with one material.
 *
 * Packs load on demand on every tier. Until one arrives (or if it fails) the layer keeps the
 * simple shapes it builds itself.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export type PackName = 'sea' | 'birds' | 'reef' | 'seabed' | 'crew' | 'shore';

/** One loaded pack. Its geometries carry position, normal, uv and, where animated, `aRig`. */
export interface SpritePack {
  models: ReadonlyMap<string, THREE.BufferGeometry>;
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
}

type Loader = (url: string) => Promise<THREE.Object3D>;

/** The mesh's data as plain floats, moved into the pack's own units. */
function bake(mesh: THREE.Mesh): THREE.BufferGeometry {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  for (const [from, to] of [
    ['position', 'position'],
    ['normal', 'normal'],
    ['uv', 'uv'],
    ['_rig', 'aRig'],
  ] as const) {
    const a = src.getAttribute(from);
    if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    g.setAttribute(to, new THREE.BufferAttribute(out, a.itemSize));
  }
  if (src.index) g.setIndex(src.index.clone());
  g.applyMatrix4(mesh.matrixWorld);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Every named mesh of a loaded file, and the atlases they share. */
export function packFromScene(root: THREE.Object3D): SpritePack {
  root.updateMatrixWorld(true);
  const models = new Map<string, THREE.BufferGeometry>();
  let map: THREE.Texture | null = null;
  let normalMap: THREE.Texture | null = null;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    models.set(mesh.name, bake(mesh));
    mesh.geometry.dispose();
    const m = mesh.material as THREE.MeshStandardMaterial;
    map ??= m.map ?? null;
    normalMap ??= m.normalMap ?? null;
    m.dispose();
  });
  for (const t of [map, normalMap] as (THREE.Texture | null)[]) if (t) t.anisotropy = 4;
  return { models, map, normalMap };
}

function gltfLoader(): Loader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return (url) => loader.loadAsync(url).then((gltf) => gltf.scene);
}

export class SpriteLibrary {
  private readonly packs = new Map<PackName, SpritePack>();
  private readonly asked = new Set<PackName>();
  private load: Loader | null;
  private disposed = false;

  /** @param loader injectable for tests; defaults to GLTFLoader with the meshopt decoder. */
  constructor(
    private readonly baseUrl: string,
    loader?: Loader,
  ) {
    this.load = loader ?? null;
  }

  /** The pack once loaded; the first call starts the download, and null means "not yet". */
  get(name: PackName): SpritePack | null {
    const have = this.packs.get(name);
    if (have) return have;
    if (!this.asked.has(name) && !this.disposed) {
      this.asked.add(name);
      this.load ??= gltfLoader();
      this.load(`${this.baseUrl}${name}.glb`)
        .then((scene) => {
          const pack = packFromScene(scene);
          if (this.disposed) disposePack(pack);
          else this.packs.set(name, pack);
        })
        .catch((err: unknown) => {
          console.warn(`Sprite pack ${name} did not load; keeping the simple shapes.`, err);
        });
    }
    return null;
  }

  dispose(): void {
    this.disposed = true;
    for (const p of this.packs.values()) disposePack(p);
    this.packs.clear();
  }
}

function disposePack(p: SpritePack): void {
  for (const g of p.models.values()) g.dispose();
  p.map?.dispose();
  p.normalMap?.dispose();
}

/** Instanced meshes that have been drawn, and so are on the graphics card. */
const uploaded = new WeakSet<THREE.InstancedMesh>();

/**
 * Show a mesh while it has instances. An empty one is shown too until it has been drawn once: that
 * draws nothing but sends its shape, maps and shader to the graphics card, so the picture does not
 * catch when the first of its kind turns up later.
 */
export function showInstances(mesh: THREE.InstancedMesh): void {
  mesh.visible = mesh.count > 0 || !uploaded.has(mesh);
  if (uploaded.has(mesh)) return;
  mesh.onAfterRender = () => {
    uploaded.add(mesh);
    mesh.onAfterRender = () => {};
  };
}

/** The pack's models with these names, in order; throws on a name the pack does not hold. */
export function modelsOf(pack: SpritePack, names: readonly string[]): THREE.BufferGeometry[] {
  return names.map((n) => {
    const g = pack.models.get(n);
    if (!g) throw new Error(`sprite pack has no model "${n}"`);
    return g;
  });
}

/** Maps for a material drawing the pack. The files keep glTF's texture handedness. */
export function packMaps(pack: SpritePack): {
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  normalScale: THREE.Vector2;
} {
  return { map: pack.map, normalMap: pack.normalMap, normalScale: new THREE.Vector2(1, -1) };
}
