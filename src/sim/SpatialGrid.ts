import { HALF_WORLD, WORLD_SIZE } from '../core/Config';
import { clamp } from '../core/MathUtils';

/**
 * Zero-GC uniform spatial grid storing integer entity IDs.
 * Cell arrays are cleared in-place via `.length = 0`.
 */
export class SpatialGrid {
  public readonly resolution: number;
  private readonly cellSize: number;
  private readonly cells: number[][];

  constructor(resolution = 64) {
    this.resolution = resolution;
    this.cellSize = WORLD_SIZE / resolution;
    this.cells = new Array(resolution * resolution);
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = [];
    }
  }

  public clear(): void {
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i].length = 0;
    }
  }

  public insert(id: number, x: number, z: number): void {
    const cx = clamp(Math.floor((x + HALF_WORLD) / this.cellSize), 0, this.resolution - 1);
    const cz = clamp(Math.floor((z + HALF_WORLD) / this.cellSize), 0, this.resolution - 1);
    this.cells[cz * this.resolution + cx].push(id);
  }

  public queryRadius(x: number, z: number, radius: number, out: number[]): number[] {
    out.length = 0;
    const minX = clamp(Math.floor((x - radius + HALF_WORLD) / this.cellSize), 0, this.resolution - 1);
    const maxX = clamp(Math.floor((x + radius + HALF_WORLD) / this.cellSize), 0, this.resolution - 1);
    const minZ = clamp(Math.floor((z - radius + HALF_WORLD) / this.cellSize), 0, this.resolution - 1);
    const maxZ = clamp(Math.floor((z + radius + HALF_WORLD) / this.cellSize), 0, this.resolution - 1);

    for (let cz = minZ; cz <= maxZ; cz++) {
      const row = cz * this.resolution;
      for (let cx = minX; cx <= maxX; cx++) {
        const cell = this.cells[row + cx];
        for (let i = 0; i < cell.length; i++) {
          out.push(cell[i]);
        }
      }
    }
    return out;
  }
}
