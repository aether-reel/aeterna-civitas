import { HALF_WORLD, NAV_GRID_SIZE, WORLD_SIZE } from '../core/Config';
import { clamp } from '../core/MathUtils';
import { TerrainData } from './TerrainData';

const DIRS_8: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1.414],
  [-1, 1, 1.414],
  [1, -1, 1.414],
  [-1, -1, 1.414],
];

export class NavigationGrid {
  public readonly size = NAV_GRID_SIZE;
  private readonly cellSize = WORLD_SIZE / NAV_GRID_SIZE;
  private readonly baseWalkable = new Uint8Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  private readonly blockedCount = new Uint8Array(NAV_GRID_SIZE * NAV_GRID_SIZE);

  // Reusable scratch buffers for zero-GC A*
  private readonly gScore = new Float32Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  private readonly fScore = new Float32Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  private readonly cameFrom = new Int32Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  private readonly closed = new Uint32Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  private readonly inOpen = new Uint32Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  private searchStamp = 1;

  constructor(terrain: TerrainData) {
    this.rebuildFromTerrain(terrain);
  }

  public rebuildFromTerrain(terrain: TerrainData): void {
    this.blockedCount.fill(0);
    for (let gz = 0; gz < this.size; gz++) {
      const wz = this.gridToWorld(gz);
      for (let gx = 0; gx < this.size; gx++) {
        const wx = this.gridToWorld(gx);
        this.baseWalkable[gz * this.size + gx] = terrain.isWalkable(wx, wz) ? 1 : 0;
      }
    }
  }

  public worldToGrid(v: number): number {
    return clamp(Math.floor((v + HALF_WORLD) / this.cellSize), 0, this.size - 1);
  }

  public gridToWorld(g: number): number {
    return -HALF_WORLD + (g + 0.5) * this.cellSize;
  }

  public isCellWalkable(gx: number, gz: number): boolean {
    if (gx < 0 || gz < 0 || gx >= this.size || gz >= this.size) return false;
    const idx = gz * this.size + gx;
    return this.baseWalkable[idx] === 1 && this.blockedCount[idx] === 0;
  }

  public isWorldWalkable(x: number, z: number): boolean {
    return this.isCellWalkable(this.worldToGrid(x), this.worldToGrid(z));
  }

  public setFootprintBlocked(wx: number, wz: number, radius: number, blocked: boolean): void {
    const r = Math.max(0.5, radius - 0.55);
    const minX = clamp(Math.floor((wx - r + HALF_WORLD) / this.cellSize), 0, this.size - 1);
    const maxX = clamp(Math.floor((wx + r + HALF_WORLD) / this.cellSize), 0, this.size - 1);
    const minZ = clamp(Math.floor((wz - r + HALF_WORLD) / this.cellSize), 0, this.size - 1);
    const maxZ = clamp(Math.floor((wz + r + HALF_WORLD) / this.cellSize), 0, this.size - 1);
    const rSq = r * r;

    for (let gz = minZ; gz <= maxZ; gz++) {
      const cz = this.gridToWorld(gz);
      for (let gx = minX; gx <= maxX; gx++) {
        const cx = this.gridToWorld(gx);
        if ((cx - wx) * (cx - wx) + (cz - wz) * (cz - wz) <= rSq) {
          const idx = gz * this.size + gx;
          if (blocked) {
            if (this.blockedCount[idx] < 250) this.blockedCount[idx]++;
          } else {
            if (this.blockedCount[idx] > 0) this.blockedCount[idx]--;
          }
        }
      }
    }
  }

  public findNearestWalkable(wx: number, wz: number): { x: number; z: number } {
    const sx = this.worldToGrid(wx);
    const sz = this.worldToGrid(wz);
    if (this.isCellWalkable(sx, sz)) return { x: wx, z: wz };

    for (let r = 1; r <= 12; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const gx = sx + dx;
          const gz = sz + dz;
          if (this.isCellWalkable(gx, gz)) {
            return { x: this.gridToWorld(gx), z: this.gridToWorld(gz) };
          }
        }
      }
    }
    return { x: wx, z: wz };
  }

  private hasLineOfSight(x0: number, z0: number, x1: number, z1: number): boolean {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
    if (steps <= 1) return true;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const gx = Math.round(x0 + (x1 - x0) * t);
      const gz = Math.round(z0 + (z1 - z0) * t);
      if (!this.isCellWalkable(gx, gz)) return false;
    }
    return true;
  }

  /**
   * Fast capped-budget binary-heap A* with line-of-sight waypoint smoothing.
   */
  public findPath(
    startX: number,
    startZ: number,
    endX: number,
    endZ: number,
    maxNodes = 900
  ): Array<{ x: number; z: number }> {
    let sx = this.worldToGrid(startX);
    let sz = this.worldToGrid(startZ);
    let ex = this.worldToGrid(endX);
    let ez = this.worldToGrid(endZ);

    if (!this.isCellWalkable(ex, ez)) {
      const nearest = this.findNearestWalkable(endX, endZ);
      ex = this.worldToGrid(nearest.x);
      ez = this.worldToGrid(nearest.z);
    }

    if (!this.isCellWalkable(sx, sz)) {
      const nearest = this.findNearestWalkable(startX, startZ);
      sx = this.worldToGrid(nearest.x);
      sz = this.worldToGrid(nearest.z);
    }

    if (sx === ex && sz === ez) {
      return [{ x: this.gridToWorld(ex), z: this.gridToWorld(ez) }];
    }

    // Fast straight line shortcut
    if (this.hasLineOfSight(sx, sz, ex, ez)) {
      return [{ x: endX, z: endZ }];
    }

    this.searchStamp++;
    if (this.searchStamp > 0xfffffff0) {
      this.closed.fill(0);
      this.inOpen.fill(0);
      this.searchStamp = 1;
    }
    const stamp = this.searchStamp;
    const size = this.size;
    const startIdx = sz * size + sx;
    const goalIdx = ez * size + ex;

    const heap: number[] = [startIdx];
    this.gScore[startIdx] = 0;
    this.fScore[startIdx] = Math.hypot(ex - sx, ez - sz);
    this.cameFrom[startIdx] = -1;
    this.inOpen[startIdx] = stamp;

    let bestIdx = startIdx;
    let bestH = this.fScore[startIdx];
    let visited = 0;

    const pushHeap = (idx: number) => {
      heap.push(idx);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.fScore[heap[p]] <= this.fScore[heap[i]]) break;
        const tmp = heap[p];
        heap[p] = heap[i];
        heap[i] = tmp;
        i = p;
      }
    };

    const popHeap = (): number => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        const n = heap.length;
        while (true) {
          let smallest = i;
          const l = i * 2 + 1;
          const r = l + 1;
          if (l < n && this.fScore[heap[l]] < this.fScore[heap[smallest]]) smallest = l;
          if (r < n && this.fScore[heap[r]] < this.fScore[heap[smallest]]) smallest = r;
          if (smallest === i) break;
          const tmp = heap[i];
          heap[i] = heap[smallest];
          heap[smallest] = tmp;
          i = smallest;
        }
      }
      return top;
    };

    while (heap.length > 0 && visited < maxNodes) {
      const current = popHeap();
      if (current === goalIdx) {
        bestIdx = goalIdx;
        break;
      }
      if (this.closed[current] === stamp) continue;
      this.closed[current] = stamp;
      visited++;

      const cx = current % size;
      const cz = (current - cx) / size;
      const curG = this.gScore[current];

      for (let d = 0; d < DIRS_8.length; d++) {
        const [dx, dz, cost] = DIRS_8[d];
        const nx = cx + dx;
        const nz = cz + dz;
        if (!this.isCellWalkable(nx, nz)) continue;
        // Prevent diagonal corner clipping
        if (dx !== 0 && dz !== 0) {
          if (!this.isCellWalkable(cx + dx, cz) || !this.isCellWalkable(cx, cz + dz)) continue;
        }
        const nIdx = nz * size + nx;
        if (this.closed[nIdx] === stamp) continue;

        const tentativeG = curG + cost;
        if (this.inOpen[nIdx] !== stamp || tentativeG < this.gScore[nIdx]) {
          this.cameFrom[nIdx] = current;
          this.gScore[nIdx] = tentativeG;
          const h = Math.hypot(ex - nx, ez - nz);
          this.fScore[nIdx] = tentativeG + h;
          this.inOpen[nIdx] = stamp;
          pushHeap(nIdx);
          if (h < bestH) {
            bestH = h;
            bestIdx = nIdx;
          }
        }
      }
    }

    // Reconstruct raw grid path
    const raw: Array<{ gx: number; gz: number }> = [];
    let cur = bestIdx;
    while (cur !== -1 && cur !== startIdx) {
      const gx = cur % size;
      const gz = (cur - gx) / size;
      raw.push({ gx, gz });
      cur = this.cameFrom[cur];
    }
    raw.reverse();

    if (raw.length === 0) {
      return [{ x: endX, z: endZ }];
    }

    // Smooth waypoints via greedy line-of-sight pruning
    const smoothed: Array<{ x: number; z: number }> = [];
    let anchorX = sx;
    let anchorZ = sz;
    let i = 0;
    while (i < raw.length) {
      let farthest = i;
      for (let j = raw.length - 1; j > i; j--) {
        if (this.hasLineOfSight(anchorX, anchorZ, raw[j].gx, raw[j].gz)) {
          farthest = j;
          break;
        }
      }
      smoothed.push({
        x: this.gridToWorld(raw[farthest].gx),
        z: this.gridToWorld(raw[farthest].gz),
      });
      anchorX = raw[farthest].gx;
      anchorZ = raw[farthest].gz;
      i = farthest + 1;
    }

    return smoothed;
  }

  public computeFormationTargets(
    centerX: number,
    centerZ: number,
    count: number,
    spacing = 1.55
  ): Array<{ x: number; z: number }> {
    const targets: Array<{ x: number; z: number }> = [];
    if (count === 1) {
      targets.push(this.findNearestWalkable(centerX, centerZ));
      return targets;
    }
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const ox = (c - (cols - 1) * 0.5) * spacing;
      const oz = (r - (rows - 1) * 0.5) * spacing;
      targets.push(this.findNearestWalkable(centerX + ox, centerZ + oz));
    }
    return targets;
  }
}
