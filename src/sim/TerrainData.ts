import * as THREE from 'three';
import { HALF_WORLD, SPAWN_POINTS, WATER_LEVEL, WORLD_SIZE } from '../core/Config';
import { clamp, dist2D, fbm2D, lerp, smoothstep } from '../core/MathUtils';

export const HEIGHTMAP_RES = 241;

export class TerrainData {
  public readonly seed: number;
  public readonly res = HEIGHTMAP_RES;
  public readonly heights = new Float32Array(HEIGHTMAP_RES * HEIGHTMAP_RES);
  public readonly slopes = new Float32Array(HEIGHTMAP_RES * HEIGHTMAP_RES);
  public readonly roadMask = new Float32Array(HEIGHTMAP_RES * HEIGHTMAP_RES);
  public readonly contactAO = new Float32Array(HEIGHTMAP_RES * HEIGHTMAP_RES);
  public readonly moisture = new Float32Array(HEIGHTMAP_RES * HEIGHTMAP_RES);
  public roadDirty = true;
  public aoDirty = true;

  constructor(seed: number) {
    this.seed = seed;
    this.generate();
  }

  public generate(): void {
    const res = this.res;
    const step = WORLD_SIZE / (res - 1);
    this.roadMask.fill(0);
    this.contactAO.fill(1.0);

    for (let gz = 0; gz < res; gz++) {
      const z = -HALF_WORLD + gz * step;
      for (let gx = 0; gx < res; gx++) {
        const x = -HALF_WORLD + gx * step;
        const idx = gz * res + gx;

        // Radial island/continent falloff
        const nx = x / HALF_WORLD;
        const nz = z / HALF_WORLD;
        const edgeDist = Math.hypot(nx, nz);
        const continentMask = 1 - smoothstep(0.68, 1.04, edgeDist);

        // Multi-octave natural relief
        const macro = fbm2D(x * 0.011, z * 0.011, 5, 2.0, 0.52, this.seed);
        const detail = fbm2D(x * 0.042, z * 0.042, 3, 2.1, 0.45, this.seed + 71);
        const ridge = 1 - Math.abs(fbm2D(x * 0.016, z * 0.016, 4, 2.0, 0.5, this.seed + 313) * 2 - 1);

        let h = -3.8 + continentMask * (macro * 11.2 + detail * 1.45 - 1.2);

        // Scenic central mountain range & twin highlands away from spawns
        const mountainMask = smoothstep(0.55, 0.92, ridge) * smoothstep(0.18, 0.45, macro);
        h += mountainMask * continentMask * 8.6;

        // Gentle scenic river winding diagonally through the center
        const riverCurve = Math.sin(x * 0.028 + 0.5) * 18 + Math.cos(x * 0.015) * 8;
        const riverDist = Math.abs(z - (riverCurve - 8));
        const riverMask = 1 - smoothstep(4.5, 13.5, riverDist);
        // Shallow ford crossing near x = -8 and x = 22 so armies can cross naturally!
        const fordA = 1 - smoothstep(4, 14, Math.abs(x + 8));
        const fordB = 1 - smoothstep(4, 14, Math.abs(x - 28));
        const fordFactor = Math.max(fordA, fordB);
        if (riverMask > 0) {
          const carve = riverMask * (1 - fordFactor * 0.72);
          h = lerp(h, -1.85, carve * 0.85);
        }

        // Guarantee gorgeous scenic river/sea bay in the SE corner for horizon contrast
        const bayDist = dist2D(x, z, 72, 64);
        const bayMask = 1 - smoothstep(22, 48, bayDist);
        h = lerp(h, -2.8, bayMask * 0.9);

        // Soft plateau flattening around each faction spawn for fair, lush starting bases
        for (const sp of SPAWN_POINTS) {
          const d = dist2D(x, z, sp.x, sp.z);
          if (d < 31) {
            const blend = 1 - smoothstep(14, 31, d);
            const targetH = 2.4 + (detail - 0.5) * 0.25;
            h = lerp(h, targetH, blend);
          }
        }

        // Keep map outer border cleanly underwater
        if (edgeDist > 0.96) {
          h = Math.min(h, lerp(h, -4.5, smoothstep(0.96, 1.15, edgeDist)));
        }

        this.heights[idx] = h;
        this.moisture[idx] = clamp(
          fbm2D(x * 0.019 + 40, z * 0.019 - 20, 3, 2, 0.5, this.seed + 505) + riverMask * 0.45,
          0,
          1
        );
      }
    }

    // Compute slopes from finite differences
    for (let gz = 0; gz < res; gz++) {
      for (let gx = 0; gx < res; gx++) {
        const xm = Math.max(0, gx - 1);
        const xp = Math.min(res - 1, gx + 1);
        const zm = Math.max(0, gz - 1);
        const zp = Math.min(res - 1, gz + 1);
        const dhdx = (this.heights[gz * res + xp] - this.heights[gz * res + xm]) / ((xp - xm) * step);
        const dhdz = (this.heights[zp * res + gx] - this.heights[zm * res + gx]) / ((zp - zm) * step);
        this.slopes[gz * res + gx] = Math.hypot(dhdx, dhdz);
      }
    }

    // Stamp gentle initial dirt paths at spawns
    for (const sp of SPAWN_POINTS) {
      this.stampRoadDisc(sp.x, sp.z, 7.5, 0.55);
    }
    this.roadDirty = true;
  }

  public getHeightAt(x: number, z: number): number {
    const u = clamp(((x + HALF_WORLD) / WORLD_SIZE) * (this.res - 1), 0, this.res - 1.001);
    const v = clamp(((z + HALF_WORLD) / WORLD_SIZE) * (this.res - 1), 0, this.res - 1.001);
    const ix = Math.floor(u);
    const iz = Math.floor(v);
    const fx = u - ix;
    const fz = v - iz;
    const row = iz * this.res;
    const h00 = this.heights[row + ix];
    const h10 = this.heights[row + ix + 1];
    const h01 = this.heights[row + this.res + ix];
    const h11 = this.heights[row + this.res + ix + 1];
    return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
  }

  public getSlopeAt(x: number, z: number): number {
    const gx = clamp(Math.round(((x + HALF_WORLD) / WORLD_SIZE) * (this.res - 1)), 0, this.res - 1);
    const gz = clamp(Math.round(((z + HALF_WORLD) / WORLD_SIZE) * (this.res - 1)), 0, this.res - 1);
    return this.slopes[gz * this.res + gx];
  }

  public getMoistureAt(x: number, z: number): number {
    const gx = clamp(Math.round(((x + HALF_WORLD) / WORLD_SIZE) * (this.res - 1)), 0, this.res - 1);
    const gz = clamp(Math.round(((z + HALF_WORLD) / WORLD_SIZE) * (this.res - 1)), 0, this.res - 1);
    return this.moisture[gz * this.res + gx];
  }

  public getRoadAt(x: number, z: number): number {
    const gx = clamp(Math.round(((x + HALF_WORLD) / WORLD_SIZE) * (this.res - 1)), 0, this.res - 1);
    const gz = clamp(Math.round(((z + HALF_WORLD) / WORLD_SIZE) * (this.res - 1)), 0, this.res - 1);
    return this.roadMask[gz * this.res + gx];
  }

  public isWalkable(x: number, z: number): boolean {
    if (x < -HALF_WORLD + 4 || x > HALF_WORLD - 4 || z < -HALF_WORLD + 4 || z > HALF_WORLD - 4) {
      return false;
    }
    const h = this.getHeightAt(x, z);
    if (h < WATER_LEVEL + 0.12) return false;
    return this.getSlopeAt(x, z) < 0.72;
  }

  public isBuildable(x: number, z: number, radius: number): boolean {
    const samples = 8;
    const h0 = this.getHeightAt(x, z);
    if (h0 < WATER_LEVEL + 0.45) return false;
    if (this.getSlopeAt(x, z) > 0.45) return false;
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const sx = x + Math.cos(a) * radius * 0.85;
      const sz = z + Math.sin(a) * radius * 0.85;
      if (sx < -HALF_WORLD + 6 || sx > HALF_WORLD - 6 || sz < -HALF_WORLD + 6 || sz > HALF_WORLD - 6) {
        return false;
      }
      const sh = this.getHeightAt(sx, sz);
      if (sh < WATER_LEVEL + 0.35 || Math.abs(sh - h0) > 1.7 || this.getSlopeAt(sx, sz) > 0.52) {
        return false;
      }
    }
    return true;
  }

  public stampRoadDisc(cx: number, cz: number, radius: number, strength = 0.85): void {
    const step = WORLD_SIZE / (this.res - 1);
    const minX = clamp(Math.floor(((cx - radius) + HALF_WORLD) / step), 0, this.res - 1);
    const maxX = clamp(Math.ceil(((cx + radius) + HALF_WORLD) / step), 0, this.res - 1);
    const minZ = clamp(Math.floor(((cz - radius) + HALF_WORLD) / step), 0, this.res - 1);
    const maxZ = clamp(Math.ceil(((cz + radius) + HALF_WORLD) / step), 0, this.res - 1);

    for (let gz = minZ; gz <= maxZ; gz++) {
      const wz = -HALF_WORLD + gz * step;
      for (let gx = minX; gx <= maxX; gx++) {
        const wx = -HALF_WORLD + gx * step;
        const d = Math.hypot(wx - cx, wz - cz);
        if (d < radius) {
          const idx = gz * this.res + gx;
          if (this.heights[idx] > WATER_LEVEL + 0.15) {
            const edgeNoise = 0.72 + 0.56 * fbm2D(wx * 0.45, wz * 0.45, 2, 2.0, 0.5, this.seed + 911);
            const val = (1 - smoothstep(radius * 0.25, radius, d * edgeNoise)) * strength;
            if (val > this.roadMask[idx]) {
              this.roadMask[idx] = clamp(val, 0, 1);
              this.roadDirty = true;
            }
          }
        }
      }
    }
  }

  public stampAO(cx: number, cz: number, radius: number, minAO = 0.52): void {
    const step = WORLD_SIZE / (this.res - 1);
    const minX = clamp(Math.floor(((cx - radius) + HALF_WORLD) / step), 0, this.res - 1);
    const maxX = clamp(Math.ceil(((cx + radius) + HALF_WORLD) / step), 0, this.res - 1);
    const minZ = clamp(Math.floor(((cz - radius) + HALF_WORLD) / step), 0, this.res - 1);
    const maxZ = clamp(Math.ceil(((cz + radius) + HALF_WORLD) / step), 0, this.res - 1);
    for (let gz = minZ; gz <= maxZ; gz++) {
      const wz = -HALF_WORLD + gz * step;
      for (let gx = minX; gx <= maxX; gx++) {
        const wx = -HALF_WORLD + gx * step;
        const d = Math.hypot(wx - cx, wz - cz);
        if (d < radius) {
          const idx = gz * this.res + gx;
          const t = smoothstep(radius * 0.2, radius, d);
          const ao = lerp(minAO, 1.0, t);
          if (ao < this.contactAO[idx]) {
            this.contactAO[idx] = ao;
            this.aoDirty = true;
          }
        }
      }
    }
  }

  public stampRoadSegment(x1: number, z1: number, x2: number, z2: number, width = 2.4): void {
    const len = dist2D(x1, z1, x2, z2);
    const steps = Math.max(1, Math.ceil(len / 1.4));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.stampRoadDisc(lerp(x1, x2, t), lerp(z1, z2, t), width, 0.78);
    }
  }

  /**
   * Analytical ray-heightfield intersection (zero Three.js mesh raycasting overhead).
   * 64 coarse march steps + 5 binary refinement steps.
   */
  public raycastTerrain(origin: THREE.Vector3, dir: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 | null {
    const maxDist = 360;
    const coarseSteps = 72;
    const dt = maxDist / coarseSteps;
    let prevT = 0;
    let prevDiff = origin.y - this.getHeightAt(origin.x, origin.z);

    if (prevDiff < 0) return null;

    for (let i = 1; i <= coarseSteps; i++) {
      const t = i * dt;
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;

      const h =
        px < -HALF_WORLD || px > HALF_WORLD || pz < -HALF_WORLD || pz > HALF_WORLD
          ? WATER_LEVEL - 4
          : this.getHeightAt(px, pz);

      const diff = py - h;
      if (diff <= 0) {
        let lo = prevT;
        let hi = t;
        for (let b = 0; b < 6; b++) {
          const mid = (lo + hi) * 0.5;
          const mx = origin.x + dir.x * mid;
          const my = origin.y + dir.y * mid;
          const mz = origin.z + dir.z * mid;
          const mh =
            mx < -HALF_WORLD || mx > HALF_WORLD || mz < -HALF_WORLD || mz > HALF_WORLD
              ? WATER_LEVEL - 4
              : this.getHeightAt(mx, mz);
          if (my - mh <= 0) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        const ft = (lo + hi) * 0.5;
        const fx = clamp(origin.x + dir.x * ft, -HALF_WORLD + 2, HALF_WORLD - 2);
        const fz = clamp(origin.z + dir.z * ft, -HALF_WORLD + 2, HALF_WORLD - 2);
        out.set(fx, this.getHeightAt(fx, fz), fz);
        return out;
      }
      prevT = t;
      prevDiff = diff;
    }

    // Fallback plane y = 0 intersection if cursor points out near water horizon
    if (Math.abs(dir.y) > 0.001) {
      const t = -origin.y / dir.y;
      if (t > 0 && t < maxDist) {
        const fx = clamp(origin.x + dir.x * t, -HALF_WORLD + 2, HALF_WORLD - 2);
        const fz = clamp(origin.z + dir.z * t, -HALF_WORLD + 2, HALF_WORLD - 2);
        out.set(fx, Math.max(WATER_LEVEL, this.getHeightAt(fx, fz)), fz);
        return out;
      }
    }
    return prevDiff === Infinity ? null : null;
  }
}
