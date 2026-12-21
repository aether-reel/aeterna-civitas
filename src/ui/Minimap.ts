import { HALF_WORLD, WATER_LEVEL, WORLD_SIZE } from '../core/Config';
import { clamp } from '../core/MathUtils';
import { WorldState } from '../sim/WorldState';

const MAP_SIZE = 200;

export class Minimap {
  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly terrainCanvas: HTMLCanvasElement;
  private readonly terrainCtx: CanvasRenderingContext2D;
  private readonly imgData: ImageData;
  private dragging = false;

  public onJump?: (x: number, z: number) => void;
  public onRightClickMove?: (x: number, z: number) => void;

  constructor(world: WorldState) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = MAP_SIZE;
    this.canvas.height = MAP_SIZE;
    this.canvas.className = 'minimap-canvas';
    this.ctx = this.canvas.getContext('2d')!;

    this.terrainCanvas = document.createElement('canvas');
    this.terrainCanvas.width = MAP_SIZE;
    this.terrainCanvas.height = MAP_SIZE;
    this.terrainCtx = this.terrainCanvas.getContext('2d')!;
    this.imgData = this.terrainCtx.createImageData(MAP_SIZE, MAP_SIZE);

    this.bakeTerrain(world);

    this.canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const pt = this.clientToWorld(e.clientX, e.clientY);
      if (e.button === 2) {
        this.onRightClickMove?.(pt.x, pt.z);
      } else {
        this.dragging = true;
        this.onJump?.(pt.x, pt.z);
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const pt = this.clientToWorld(e.clientX, e.clientY);
      this.onJump?.(pt.x, pt.z);
    });
    window.addEventListener('pointerup', () => {
      this.dragging = false;
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  public bakeTerrain(world: WorldState): void {
    const data = this.imgData.data;
    for (let py = 0; py < MAP_SIZE; py++) {
      const wz = -HALF_WORLD + (py / (MAP_SIZE - 1)) * WORLD_SIZE;
      for (let px = 0; px < MAP_SIZE; px++) {
        const wx = -HALF_WORLD + (px / (MAP_SIZE - 1)) * WORLD_SIZE;
        const h = world.terrain.getHeightAt(wx, wz);
        let r = 20, g = 65, b = 95;
        if (h < WATER_LEVEL - 0.8) {
          r = 16; g = 52; b = 82;
        } else if (h < WATER_LEVEL + 0.05) {
          r = 38; g = 112; b = 132;
        } else if (h < WATER_LEVEL + 0.7) {
          r = 196; g = 178; b = 128;
        } else if (h < 7.8) {
          const moist = world.terrain.getMoistureAt(wx, wz);
          r = Math.round(74 + (1 - moist) * 32);
          g = Math.round(122 + moist * 20);
          b = Math.round(52);
        } else if (h < 12.2) {
          r = 118; g = 116; b = 112;
        } else {
          r = 228; g = 236; b = 246;
        }
        const i = (py * MAP_SIZE + px) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
    this.terrainCtx.putImageData(this.imgData, 0, 0);
  }

  private clientToWorld(cx: number, cy: number): { x: number; z: number } {
    const rect = this.canvas.getBoundingClientRect();
    const u = clamp((cx - rect.left) / rect.width, 0, 1);
    const v = clamp((cy - rect.top) / rect.height, 0, 1);
    return {
      x: -HALF_WORLD + u * WORLD_SIZE,
      z: -HALF_WORLD + v * WORLD_SIZE,
    };
  }

  private worldToMap(x: number, z: number): { px: number; py: number } {
    return {
      px: ((x + HALF_WORLD) / WORLD_SIZE) * MAP_SIZE,
      py: ((z + HALF_WORLD) / WORLD_SIZE) * MAP_SIZE,
    };
  }

  public draw(world: WorldState, camCorners: Array<{ x: number; z: number }>): void {
    const ctx = this.ctx;
    ctx.drawImage(this.terrainCanvas, 0, 0);

    // Subtle resource dots
    for (let i = 0; i < world.nodes.length; i += 2) {
      const n = world.nodes[i];
      if (n.depleted) continue;
      const p = this.worldToMap(n.x, n.z);
      ctx.fillStyle =
        n.type === 'tree'
          ? 'rgba(38, 92, 34, 0.72)'
          : n.type === 'ore'
          ? '#f5c249'
          : n.type === 'berry'
          ? '#e85d75'
          : '#c0c8d0';
      ctx.fillRect(p.px - 1, p.py - 1, 2, 2);
    }

    // Fog overlay
    const step = 4;
    for (let py = 0; py < MAP_SIZE; py += step) {
      const wz = -HALF_WORLD + ((py + 2) / MAP_SIZE) * WORLD_SIZE;
      for (let px = 0; px < MAP_SIZE; px += step) {
        const wx = -HALF_WORLD + ((px + 2) / MAP_SIZE) * WORLD_SIZE;
        const f = world.getFogAt(wx, wz);
        if (f === 0) {
          ctx.fillStyle = 'rgba(8, 12, 20, 0.78)';
          ctx.fillRect(px, py, step, step);
        } else if (f === 1) {
          ctx.fillStyle = 'rgba(8, 12, 20, 0.36)';
          ctx.fillRect(px, py, step, step);
        }
      }
    }

    // Buildings
    for (const b of world.buildings) {
      if (b.factionId !== 0 && world.getFogAt(b.x, b.z) < 1) continue;
      const p = this.worldToMap(b.x, b.z);
      ctx.fillStyle = world.factions[b.factionId].colorCss;
      const s = b.type === 'town_center' || b.type === 'wonder' ? 6 : 4;
      ctx.fillRect(p.px - s / 2, p.py - s / 2, s, s);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(p.px - s / 2, p.py - s / 2, s, s);
    }

    // Units
    for (const u of world.units) {
      if (u.factionId !== 0 && world.getFogAt(u.x, u.z) < 2) continue;
      const p = this.worldToMap(u.x, u.z);
      ctx.fillStyle = u.factionId === 0 ? '#79c7ff' : world.factions[u.factionId].colorCss;
      ctx.fillRect(p.px - 1.2, p.py - 1.2, 2.4, 2.4);
    }

    // Camera viewport polygon
    if (camCorners.length === 4) {
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const p0 = this.worldToMap(camCorners[0].x, camCorners[0].z);
      ctx.moveTo(p0.px, p0.py);
      for (let i = 1; i < 4; i++) {
        const pi = this.worldToMap(camCorners[i].x, camCorners[i].z);
        ctx.lineTo(pi.px, pi.py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
}
