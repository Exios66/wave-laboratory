/**
 * A vessel's superstructure boxes as meshes: containers drawn as the boxes they stand for,
 * deckhouses with windows and rounded edges, flight decks with their markings. Boxes sharing a
 * material are merged into one mesh: one draw call (and one shadow draw) per material instead of
 * one per container, deckhouse and fitting.
 *
 * `skip` leaves out boxes by index (the ones a dressed set draws itself, vessel/cargoDress.ts);
 * the boxes that remain keep the stacking order they have in the full set. Materials are made
 * once per vessel and shared through `shared`, so a second call reuses them.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VesselDefinition, VisualMaterial } from '../../vessel/api';
import { applyBoxDetail, setBoxFrame } from './boxDetail';
import {
  applyWindows,
  CONTAINER_TILE,
  containerColor,
  containerGrid,
  DECK_HEIGHT,
  detailTextures,
  paintBox,
  WALL_UV,
  WINDOW_TILES,
  worldUvs,
} from './detail';
import { bevelRadius } from './shipDetail';
import { hullWeathering } from './weathering';

/** Default paint per visual material (sRGB hex); a vessel's palette overrides it. */
export const HULL_COLORS: Record<VisualMaterial, number> = {
  hull: 0xffffff,
  deck: 0x4b5568,
  superstructure: 0xe8eef6,
  glass: 0x9bd7f5,
  cargo: 0xb45309,
  accent: 0xd97706,
  wood: 0x5a3b22,
  gold: 0xd4a72c,
  flightdeck: 0x3b4047,
  sail: 0xe6dcc3,
  flag: 0x0b0b0b,
};

/** What `boxMeshes` needs from the renderer: its materials, canvas textures and paint colours. */
export interface BoxMeshDeps {
  material(
    kind: VisualMaterial,
    palette: Partial<Record<VisualMaterial, number>>,
  ): THREE.MeshStandardMaterial;
  texture(kind: 'flag' | 'flightdeck'): THREE.Texture;
  colors: Record<VisualMaterial, number>;
}

/**
 * One geometry from several boxes in the same frame. Rounded and plain boxes differ in whether
 * they are indexed, so a mixed set is merged unindexed. The inputs are disposed.
 */
export function mergeBoxes(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geos.length === 1) return geos[0]!;
  const indexed = geos.every((g) => g.index !== null);
  const parts = indexed ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of parts) g.clearGroups();
  const merged = mergeGeometries(parts, false);
  for (const g of new Set([...geos, ...parts])) g.dispose();
  if (!merged) throw new Error('vessel boxes could not be merged');
  return merged;
}

/**
 * The meshes for `definition.superstructure` without the boxes in `skip`. Each mesh carries
 * `userData.boxMaterial` (the boxes' material). New materials go into `materials` (and
 * `shared`), new textures into `textures`. `hullTop` is the top of the hull [m, body z].
 */
export function boxMeshes(
  definition: VesselDefinition,
  id: string,
  skip: ReadonlySet<number>,
  shared: Map<string, THREE.MeshStandardMaterial>,
  materials: THREE.MeshStandardMaterial[],
  textures: THREE.Texture[],
  hullTop: number,
  deps: BoxMeshDeps,
): THREE.Mesh[] {
  const palette = definition.palette;
  // Boxes sharing a material are merged into one mesh: one draw call (and one shadow draw)
  // per material instead of one per container, deckhouse and fitting.
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const kinds = new Map<THREE.Material, VisualMaterial>();
  const out: THREE.Mesh[] = [];
  let deckSides: THREE.MeshStandardMaterial | null = null;
  let order = 0;
  let decks = 0;
  for (const [index, box] of definition.superstructure.entries()) {
    // Masts of a rigged ship are drawn round by the rig; their boxes only count as windage.
    if (definition.sails && box.material === 'wood' && box.size.x < 1 && box.size.y < 1) continue;
    // Likewise a yacht's mast and its boom (a thin wood spar) belong to the fore-and-aft rig.
    if (
      definition.foreAft &&
      box.material === 'wood' &&
      ((box.size.x < 1 && box.size.y < 1) || (box.size.y < 0.2 && box.size.z < 0.2))
    ) {
      continue;
    }
    if (skip.has(index)) {
      // Replaced by dressing: keep the stacking order of the boxes that remain.
      ++order;
      continue;
    }
    let mat = shared.get(box.material);
    if (!mat) {
      mat = deps.material(box.material, palette);
      if (box.material === 'glass') {
        mat.userData.glass = true;
        mat.transparent = true;
        mat.opacity = 0.45;
        mat.roughness = 0.05;
      }
      if (box.material === 'flag') {
        const tex = deps.texture('flag');
        textures.push(tex);
        mat.map = tex;
        mat.color.set(0xffffff);
        mat.side = THREE.DoubleSide;
      }
      if (box.material === 'superstructure' && !definition.sails && !definition.foreAft) {
        applyWindows(mat);
      }
      if (
        box.material === 'superstructure' ||
        box.material === 'accent' ||
        box.material === 'cargo'
      ) {
        const wear = hullWeathering(definition.type);
        // Containers come and go with each voyage: worn edges and a little rust, no grime.
        applyBoxDetail(
          mat,
          box.material === 'cargo'
            ? { grime: 0, rust: 0.25 * wear.rust }
            : { grime: wear.grime, rust: wear.rust, foot: 1 },
        );
      }
      if (box.material === 'cargo') {
        const tex = detailTextures();
        mat.map = tex.container;
        mat.normalMap = tex.containerNormal;
        mat.normalScale.set(0.6, 0.6);
        mat.vertexColors = true;
        mat.color.set(0xffffff);
        mat.roughness = 0.7;
      }
      if (box.material === 'flightdeck') {
        const tex = deps.texture('flightdeck');
        textures.push(tex);
        mat.map = tex;
        mat.color.set(0xffffff);
      }
      materials.push(mat);
      shared.set(box.material, mat);
    }
    // Boxes overlap freely (decks over decks, containers in stacks). Grow each one by a few
    // millimetres more than the one before so coincident faces have a fixed winner instead
    // of flickering between the two every frame.
    const grow = 0.004 * ++order;
    if (box.material === 'cargo') {
      // A cargo block is drawn as the containers it stands for, each its own colour.
      const yaw = box.yawDeg ? THREE.MathUtils.degToRad(box.yawDeg) : 0;
      const geos: THREE.BufferGeometry[] = [];
      for (const c of containerGrid(id, box)) {
        const geo = new THREE.BoxGeometry(c.size.x + grow, c.size.z + grow, c.size.y + grow);
        setBoxFrame(
          geo,
          new THREE.Vector3(c.size.x + grow, c.size.z + grow, c.size.y + grow).multiplyScalar(0.5),
          bevelRadius('cargo', false, yaw !== 0),
        );
        worldUvs(geo, CONTAINER_TILE[0], CONTAINER_TILE[1]);
        paintBox(geo, containerColor(id, c.center), { shade: c.shade, fade: c.fade, ao: 0.3 });
        geo.translate(
          c.center.x - box.center.x,
          c.center.z - box.center.z,
          box.center.y - c.center.y,
        );
        if (yaw) geo.rotateY(yaw);
        geo.translate(box.center.x, box.center.z, -box.center.y);
        geos.push(geo);
      }
      const batch = batches.get(mat);
      if (batch) batch.push(...geos);
      else batches.set(mat, geos);
      kinds.set(mat, box.material);
      continue;
    }
    let sz = box.size.z + grow;
    let cz = box.center.z;
    let boxMat: THREE.Material | THREE.Material[] = mat;
    if (box.material === 'flightdeck') {
      // Close the gap between an overhanging flight deck and the hull's sheer line.
      const bottom = Math.min(cz - box.size.z / 2, hullTop - 0.2);
      // Stacked deck surfaces (the angled landing deck over the main deck) step up 3 cm each:
      // invisible, but far above what any depth buffer resolves.
      const top = cz + box.size.z / 2 + 0.03 * decks++;
      sz = top - bottom;
      cz = (top + bottom) / 2;
      // Deck markings belong on the top face only; the edges are plain painted steel.
      if (!deckSides) {
        deckSides = deps.material('superstructure', palette);
        deckSides.color.set(palette.flightdeck ?? deps.colors.flightdeck).multiplyScalar(0.8);
        materials.push(deckSides);
      }
      boxMat = [deckSides, deckSides, mat, deckSides, deckSides, deckSides];
    }
    const w = box.size.x + grow;
    const d = box.size.y + grow;
    const minSide = Math.min(w, sz, d);
    // Bevelled deckhouses and funnels catch the sun and the sky along their edges.
    const bevel = (box.material === 'superstructure' || box.material === 'accent') && minSide > 0.6;
    const geo = bevel
      ? new RoundedBoxGeometry(w, sz, d, 2, Math.min(0.25, 0.04 * minSide))
      : new THREE.BoxGeometry(w, sz, d);
    setBoxFrame(
      geo,
      new THREE.Vector3(w / 2, sz / 2, d / 2),
      bevelRadius(box.material, bevel, !!box.yawDeg),
    );
    if (mat.map && box.material === 'superstructure') {
      // Window bays on real deckhouses; funnels, masts and lockers stay plain wall.
      const windows = box.size.z >= 2.2 && box.size.x >= 3 && box.size.y >= 3;
      if (windows) {
        worldUvs(geo, DECK_HEIGHT * WINDOW_TILES, DECK_HEIGHT * WINDOW_TILES, WALL_UV);
      } else {
        const uv = geo.getAttribute('uv');
        for (let k = 0; k < uv.count; k++) uv.setXY(k, WALL_UV[0], WALL_UV[1]);
      }
    }
    if (Array.isArray(boxMat)) {
      // Per-face materials (the flight deck) keep a mesh of their own.
      const mesh = new THREE.Mesh(geo, boxMat);
      mesh.position.set(box.center.x, cz, -box.center.y);
      if (box.yawDeg) mesh.rotation.y = THREE.MathUtils.degToRad(box.yawDeg);
      mesh.userData.pickKind = 'vessel';
      mesh.userData.pickId = id;
      mesh.userData.boxMaterial = box.material;
      out.push(mesh);
      continue;
    }
    if (box.yawDeg) geo.rotateY(THREE.MathUtils.degToRad(box.yawDeg));
    geo.translate(box.center.x, cz, -box.center.y);
    const batch = batches.get(boxMat);
    if (batch) batch.push(geo);
    else batches.set(boxMat, [geo]);
    kinds.set(boxMat, box.material);
  }
  for (const [batchMat, geos] of batches) {
    const merged = mergeBoxes(geos);
    const mesh = new THREE.Mesh(merged, batchMat);
    mesh.userData.pickKind = 'vessel';
    mesh.userData.pickId = id;
    mesh.userData.boxMaterial = kinds.get(batchMat);
    out.push(mesh);
  }
  return out;
}
