import * as THREE from 'three';
import { MAX_PARTICLES } from '../core/Config';
import { WorldState } from '../sim/WorldState';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
  gravity: number;
}

export class ParticleSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly particles: Particle[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private ambientTimer = 0;
  public rateScale = 1.0;

  constructor(glowTexture: THREE.Texture) {
    const geom = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: glowTexture,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.InstancedMesh(geom, mat, MAX_PARTICLES);
    this.mesh.frustumCulled = false;

    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.mesh.setColorAt(i, white);
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 0.3,
        color: 0xffffff,
        gravity: 0,
      });
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    color: number,
    gravity = 0
  ): void {
    const p = this.particles.find((q) => !q.active);
    if (!p) return;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = 0;
    p.maxLife = life;
    p.size = size;
    p.color = color;
    p.gravity = gravity;
  }

  public burst(x: number, y: number, z: number, count: number, color: number, speed = 3.5, size = 0.45): void {
    const n = Math.max(1, Math.round(count * this.rateScale));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.65) * speed;
      this.spawn(
        x,
        y,
        z,
        Math.cos(a) * spd,
        (0.5 + Math.random() * 0.9) * speed,
        Math.sin(a) * spd,
        0.5 + Math.random() * 0.7,
        size * (0.7 + Math.random() * 0.6),
        color,
        -6.5
      );
    }
  }

  public update(dt: number, world: WorldState, cameraQuat: THREE.Quaternion): void {
    // Emit ambient campfire flames & chimney smoke at settlements
    this.ambientTimer += dt * this.rateScale;
    if (this.ambientTimer >= 0.08) {
      this.ambientTimer = 0;
      for (const b of world.buildings) {
        if (!b.isComplete) continue;
        if (b.factionId !== 0 && world.getFogAt(b.x, b.z) < 2) continue;
        if (b.type === 'town_center') {
          this.spawn(
            b.x + 2.6 + (Math.random() - 0.5) * 0.5,
            b.y + 1.1,
            b.z + 2.3 + (Math.random() - 0.5) * 0.5,
            (Math.random() - 0.5) * 0.4,
            1.6 + Math.random() * 1.1,
            (Math.random() - 0.5) * 0.4,
            0.75,
            0.65,
            Math.random() < 0.5 ? 0xff9b38 : 0xffd268,
            0.2
          );
        } else if (b.type === 'forge') {
          this.spawn(
            b.x - 1.2 + (Math.random() - 0.5) * 0.3,
            b.y + 4.8,
            b.z - 0.8 + (Math.random() - 0.5) * 0.3,
            0.35 + (Math.random() - 0.5) * 0.3,
            1.8,
            (Math.random() - 0.5) * 0.3,
            1.6,
            0.95,
            0x6b6f78,
            0.1
          );
        } else if (b.type === 'shrine') {
          this.spawn(
            b.x + (Math.random() - 0.5) * 0.6,
            b.y + 2.0,
            b.z + (Math.random() - 0.5) * 0.6,
            (Math.random() - 0.5) * 0.3,
            1.4,
            (Math.random() - 0.5) * 0.3,
            1.0,
            0.48,
            0x6cb8ff,
            0.2
          );
        }
      }
    }

    let count = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.life / p.maxLife;
      const scale = p.size * (1 - t * 0.65);

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.quaternion.copy(cameraQuat);
      this.dummy.scale.setScalar(Math.max(0.01, scale));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(count, this.dummy.matrix);
      this.color.setHex(p.color).multiplyScalar(1 - t * 0.75);
      this.mesh.setColorAt(count, this.color);
      count++;
    }

    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
