/**
 * A hull-only shadow map for the underwater view. The sun's shadow map is off below the surface,
 * so while submerged (High and up) the vessel meshes alone are drawn once a frame from an
 * orthographic camera looking along the refracted sun, centred on the eye. The map stores each
 * texel's distance along that direction to the nearest hull surface; the god-ray march and the
 * caustics on the seabed, plants, fish and hull test against it, so the hull carves dark shafts
 * through the rays and leaves the sand beneath it unlit.
 */
import * as THREE from 'three';
import type { OceanQuality } from '../../schema/experiment';

/** Render layer every vessel mesh enables, so the shadow pass can draw the hulls alone. */
export const HULL_SHADOW_LAYER = 3;
/** Width of the square of water the map covers around the eye [m]. */
export const HULL_SHADOW_EXTENT = 160;
/** Distance stored where no hull is in the way [m]: farther than anything the map is tested on. */
export const HULL_SHADOW_CLEAR = 10000;
/** How far up the sun's path the shadow camera stands [m] (above masts and the surface). */
const STANDOFF = 300;

/**
 * The shadow test, shared by the god-ray march and every caustic: 1 where a hull stands between
 * `p` and the sun, 0 in the open or off the map. Needs `uUwShadow` and `uUwShadowMatrix`.
 */
export const HULL_SHADOW_GLSL = /* glsl */ `
uniform sampler2D uUwShadow;
uniform mat4 uUwShadowMatrix;
float uwHullShadow(vec3 p) {
  vec3 s = (uUwShadowMatrix * vec4(p, 1.0)).xyz;
  if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0) return 0.0;
  // A margin keeps the hull's own sunlit faces from shadowing themselves.
  return smoothstep(0.15, 0.6, s.z - texture2D(uUwShadow, s.xy).r);
}`;

/** Map size per setting: none on Low and Medium. */
export function hullShadowSize(quality: OceanQuality, cinematic: boolean): number {
  if (cinematic && quality === 'ultra') return 2048;
  return quality === 'ultra' ? 2048 : quality === 'high' ? 1024 : 0;
}

/** God-ray march steps: 12 on High, 20 on Ultra, 32 on Cinematic. */
export function godRaySteps(quality: OceanQuality, cinematic: boolean): number {
  if (quality !== 'ultra') return 12;
  return cinematic ? 32 : 20;
}

export interface UnderwaterExtras {
  /** Hull shadow map size, 0 for none. */
  shadow: number;
  /** Screen-space ambient occlusion (Ultra and Cinematic). */
  ao: boolean;
  /** Depth of field (Cinematic). */
  dof: boolean;
}

/** The submerged-only extras for a setting. With the camera surfaced, every one is off. */
export function underwaterExtras(
  quality: OceanQuality,
  cinematic: boolean,
  underwater: boolean,
): UnderwaterExtras {
  if (!underwater) return { shadow: 0, ao: false, dof: false };
  const cine = cinematic && quality === 'ultra';
  return { shadow: hullShadowSize(quality, cine), ao: quality === 'ultra', dof: cine };
}

/** Writes each fragment's distance along the shadow camera's view axis into the red channel. */
function depthMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      #include <common>
      varying float vDist;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vDist;
      void main() { gl_FragColor = vec4(vDist, 0.0, 0.0, 1.0); }`,
  });
}

export class HullShadow {
  /** World position → (u, v, distance along the sun from the shadow camera [m]). */
  readonly matrix = new THREE.Matrix4();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly camera: THREE.OrthographicCamera;
  private readonly material = depthMaterial();
  private readonly clearColor = new THREE.Color(HULL_SHADOW_CLEAR, 0, 0);
  private readonly savedColor = new THREE.Color();
  private readonly uvFromView = new THREE.Matrix4();

  constructor(size: number) {
    this.target = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      generateMipmaps: false,
    });
    this.target.texture.name = 'HullShadow';
    const h = HULL_SHADOW_EXTENT / 2;
    this.camera = new THREE.OrthographicCamera(-h, h, h, -h, 1, STANDOFF * 2);
    this.camera.layers.set(HULL_SHADOW_LAYER);
    // View x, y → u, v in [0, 1]; view −z → distance along the sun.
    this.uvFromView.set(
      1 / HULL_SHADOW_EXTENT,
      0,
      0,
      0.5,
      0,
      1 / HULL_SHADOW_EXTENT,
      0,
      0.5,
      0,
      0,
      -1,
      0,
      0,
      0,
      0,
      1,
    );
  }

  get texture(): THREE.Texture {
    return this.target.texture;
  }

  setSize(size: number): void {
    if (this.target.width !== size) this.target.setSize(size, size);
  }

  /** Draw the hulls (layer `HULL_SHADOW_LAYER`) seen from the sun, around `center`. */
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    center: THREE.Vector3,
    travel: THREE.Vector3,
  ): void {
    const cam = this.camera;
    cam.position.copy(center).addScaledVector(travel, -STANDOFF);
    // Keep "up" off the view axis, whichever way the sun comes in.
    cam.up.set(0, 0, 1);
    if (Math.abs(travel.z) > 0.9) cam.up.set(1, 0, 0);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    this.matrix.multiplyMatrices(this.uvFromView, cam.matrixWorldInverse);

    const prevTarget = renderer.getRenderTarget();
    renderer.getClearColor(this.savedColor);
    const prevAlpha = renderer.getClearAlpha();
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    scene.overrideMaterial = this.material;
    scene.background = null;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(this.clearColor, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;
    renderer.setClearColor(this.savedColor, prevAlpha);
    renderer.setRenderTarget(prevTarget);
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }
}
