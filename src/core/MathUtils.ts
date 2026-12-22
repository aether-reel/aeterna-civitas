import * as THREE from 'three';

export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  getState(): number {
    return this.state;
  }

  setState(state: number): void {
    this.state = state >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function distSq2D(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

export function dist2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

// Fast deterministic 2D Value Noise + FBM
function hash2D(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise2D(x: number, z: number, seed = 1337): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

export function fbm2D(
  x: number,
  z: number,
  octaves = 5,
  lacunarity = 2.02,
  gain = 0.5,
  seed = 1337
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

const _tmpColor = new THREE.Color();

/**
 * Normalizes any BufferGeometry for safe mergeGeometries():
 * - Converts to non-indexed
 * - Strips UV attribute so all sub-geometries match (position, normal, color)
 * - Ensures normals are computed
 * - Adds linear RGB vertex color attribute with optional subtle brightness jitter
 */
export function paintGeometry(
  geom: THREE.BufferGeometry,
  hexColor: number,
  jitter = 0
): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  geom.dispose();
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (g.attributes.uv1) g.deleteAttribute('uv1');
  if (g.attributes.tangent) g.deleteAttribute('tangent');
  g.computeVertexNormals();

  const posAttr = g.getAttribute('position');
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);
  _tmpColor.setHex(hexColor);

  const baseR = _tmpColor.r;
  const baseG = _tmpColor.g;
  const baseB = _tmpColor.b;

  for (let i = 0; i < count; i++) {
    let f = 1;
    if (jitter > 0) {
      // Deterministic hash based on vertex coordinates for crisp facet variation
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      const vz = posAttr.getZ(i);
      const h = Math.sin(vx * 12.9898 + vy * 78.233 + vz * 37.719) * 43758.5453;
      const frac = h - Math.floor(h);
      f = 1 + (frac - 0.5) * 2 * jitter;
    }
    colors[i * 3] = clamp(baseR * f, 0, 1);
    colors[i * 3 + 1] = clamp(baseG * f, 0, 1);
    colors[i * 3 + 2] = clamp(baseB * f, 0, 1);
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export function transformAndPaint(
  geom: THREE.BufferGeometry,
  hexColor: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
  jitter = 0.04
): THREE.BufferGeometry {
  if (sx !== 1 || sy !== 1 || sz !== 1) geom.scale(sx, sy, sz);
  if (rx !== 0) geom.rotateX(rx);
  if (ry !== 0) geom.rotateY(ry);
  if (rz !== 0) geom.rotateZ(rz);
  if (x !== 0 || y !== 0 || z !== 0) geom.translate(x, y, z);
  return paintGeometry(geom, hexColor, jitter);
}

/**
 * UV-preserving geometry normalizer for textured atlas merges:
 * - Converts to non-indexed
 * - Keeps/synthesizes `uv` attribute and optionally remaps into `uvRect` ([uMin, vMin, uMax, vMax])
 * - Computes crisp normals
 * - Writes vertex `color` attribute multiplied by vertical ground Ambient Occlusion
 */
export function paintTexturedGeometry(
  geom: THREE.BufferGeometry,
  hexTint: number,
  uvRect?: [number, number, number, number],
  aoBottomY?: number,
  aoRange = 2.2
): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  geom.dispose();
  if (g.attributes.uv1) g.deleteAttribute('uv1');
  if (g.attributes.tangent) g.deleteAttribute('tangent');
  g.computeVertexNormals();

  const posAttr = g.getAttribute('position');
  const normAttr = g.getAttribute('normal');
  const count = posAttr.count;

  let uvAttr = g.getAttribute('uv');
  if (!uvAttr) {
    // Simple box-projected UV fallback
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const px = posAttr.getX(i);
      const py = posAttr.getY(i);
      const pz = posAttr.getZ(i);
      const nx = Math.abs(normAttr.getX(i));
      const ny = Math.abs(normAttr.getY(i));
      const nz = Math.abs(normAttr.getZ(i));
      if (ny >= nx && ny >= nz) {
        uvs[i * 2] = (px * 0.25) % 1;
        uvs[i * 2 + 1] = (pz * 0.25) % 1;
      } else if (nx >= nz) {
        uvs[i * 2] = (pz * 0.25) % 1;
        uvs[i * 2 + 1] = (py * 0.25) % 1;
      } else {
        uvs[i * 2] = (px * 0.25) % 1;
        uvs[i * 2 + 1] = (py * 0.25) % 1;
      }
    }
    uvAttr = new THREE.BufferAttribute(uvs, 2);
    g.setAttribute('uv', uvAttr);
  }

  if (uvRect) {
    const [uMin, vMin, uMax, vMax] = uvRect;
    const uSpan = uMax - uMin;
    const vSpan = vMax - vMin;
    const newUvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const ru = ((uvAttr.getX(i) % 1) + 1) % 1;
      const rv = ((uvAttr.getY(i) % 1) + 1) % 1;
      newUvs[i * 2] = uMin + ru * uSpan;
      newUvs[i * 2 + 1] = vMin + rv * vSpan;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(newUvs, 2));
  }

  const colors = new Float32Array(count * 3);
  _tmpColor.setHex(hexTint);
  for (let i = 0; i < count; i++) {
    let ao = 1;
    if (aoBottomY !== undefined) {
      const vy = posAttr.getY(i);
      ao = 0.62 + 0.38 * clamp((vy - aoBottomY) / aoRange, 0, 1);
    }
    colors[i * 3] = _tmpColor.r * ao;
    colors[i * 3 + 1] = _tmpColor.g * ao;
    colors[i * 3 + 2] = _tmpColor.b * ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export function transformAndPaintTextured(
  geom: THREE.BufferGeometry,
  hexTint: number,
  uvRect: [number, number, number, number] | undefined,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
  aoBottomY = 0
): THREE.BufferGeometry {
  if (sx !== 1 || sy !== 1 || sz !== 1) geom.scale(sx, sy, sz);
  if (rx !== 0) geom.rotateX(rx);
  if (ry !== 0) geom.rotateY(ry);
  if (rz !== 0) geom.rotateZ(rz);
  if (x !== 0 || y !== 0 || z !== 0) geom.translate(x, y, z);
  return paintTexturedGeometry(geom, hexTint, uvRect, aoBottomY);
}
