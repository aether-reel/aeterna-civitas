import * as THREE from 'three';
import { MAX_PROJECTILES, MAX_UNITS, MAX_WILDLIFE } from '../core/Config';
import { WorldState } from '../sim/WorldState';
import { LoadedAssets } from './AssetLoader';

const SKIN_TONES = [0xebc4a4, 0xd9ad88, 0xc89670, 0xf0d5ba, 0xb07f5c];
const HAIR_TONES = [0x2a1d15, 0x4e3422, 0x7a512d, 0xa88652, 0x1e1b1d, 0x625042];
const VILLAGER_EP1_TUNICS = [0x8c6d4f, 0x7e664b, 0x977a5a, 0x6e5b46, 0x8a7558];
const CARRY_COLORS: Record<string, number> = {
  wood: 0x845836,
  food: 0xc2984a,
  stone: 0x9aa2ab,
  ore: 0xd9a643,
  knowledge: 0x62a8ff,
};

export class UnitRenderer {
  public readonly group = new THREE.Group();

  // Modular GPU-instanced pools built from filigree Blender human_parts.glb (17 parts)
  private torsoMesh: THREE.InstancedMesh;
  private beltMesh: THREE.InstancedMesh;
  private headMesh: THREE.InstancedMesh;
  private hairMesh: THREE.InstancedMesh;
  private hairAltMesh: THREE.InstancedMesh;
  private legLMesh: THREE.InstancedMesh;
  private legRMesh: THREE.InstancedMesh;
  private armLMesh: THREE.InstancedMesh;
  private armRMesh: THREE.InstancedMesh;
  private cloakMesh: THREE.InstancedMesh;
  private quiverMesh: THREE.InstancedMesh;
  private helmMesh: THREE.InstancedMesh;
  private toolMesh: THREE.InstancedMesh;
  private spearMesh: THREE.InstancedMesh;
  private swordMesh: THREE.InstancedMesh;
  private bowMesh: THREE.InstancedMesh;
  private staffMesh: THREE.InstancedMesh;
  private shieldMesh: THREE.InstancedMesh;
  private carryMesh: THREE.InstancedMesh;

  private contactShadowMesh: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private hpBgMesh: THREE.InstancedMesh;
  private hpFillMesh: THREE.InstancedMesh;

  // Bespoke filigree Blender wildlife .glb pools
  private deerMesh: THREE.InstancedMesh;
  private wolfMesh: THREE.InstancedMesh;
  private projMesh: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();

  constructor(assets: LoadedAssets) {
    // Critical: YXZ order ensures yaw turns first, then local pitch/roll swings limbs forward/backward!
    this.dummy.rotation.order = 'YXZ';

    const hp = assets.humanParts;
    this.torsoMesh = this.makePool(hp.Torso.geometry, hp.Torso.material, MAX_UNITS, true);
    this.beltMesh = this.makePool(hp.Belt.geometry, hp.Belt.material, MAX_UNITS, false);
    this.headMesh = this.makePool(hp.Head.geometry, hp.Head.material, MAX_UNITS, true);
    this.hairMesh = this.makePool(hp.Hair.geometry, hp.Hair.material, MAX_UNITS, false);
    this.hairAltMesh = this.makePool(hp.HairAlt.geometry, hp.HairAlt.material, MAX_UNITS, false);
    this.legLMesh = this.makePool(hp.Leg.geometry, hp.Leg.material, MAX_UNITS, true);
    this.legRMesh = this.makePool(hp.Leg.geometry, hp.Leg.material, MAX_UNITS, true);
    this.armLMesh = this.makePool(hp.Arm.geometry, hp.Arm.material, MAX_UNITS, true);
    this.armRMesh = this.makePool(hp.Arm.geometry, hp.Arm.material, MAX_UNITS, true);
    this.cloakMesh = this.makePool(hp.Cloak.geometry, hp.Cloak.material, MAX_UNITS, true);
    this.quiverMesh = this.makePool(hp.Quiver.geometry, hp.Quiver.material, MAX_UNITS, false);
    this.helmMesh = this.makePool(hp.Helm.geometry, hp.Helm.material, MAX_UNITS, true);
    this.toolMesh = this.makePool(hp.Weapon_Tool.geometry, hp.Weapon_Tool.material, MAX_UNITS, true);
    this.spearMesh = this.makePool(hp.Weapon_Spear.geometry, hp.Weapon_Spear.material, MAX_UNITS, true);
    this.swordMesh = this.makePool(hp.Weapon_Sword.geometry, hp.Weapon_Sword.material, MAX_UNITS, true);
    this.bowMesh = this.makePool(hp.Weapon_Bow.geometry, hp.Weapon_Bow.material, MAX_UNITS, false);
    this.staffMesh = this.makePool(hp.Weapon_Staff.geometry, hp.Weapon_Staff.material, MAX_UNITS, true);
    this.shieldMesh = this.makePool(hp.Shield.geometry, hp.Shield.material, MAX_UNITS, true);
    this.carryMesh = this.makePool(hp.Carry.geometry, hp.Carry.material, MAX_UNITS, false);

    this.contactShadowMesh = this.makePool(
      new THREE.CircleGeometry(0.30, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x0b111a,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
      MAX_UNITS + MAX_WILDLIFE,
      false
    );

    // Refined thin selection ring matching slender figure footprint
    this.ringMesh = this.makePool(
      new THREE.RingGeometry(0.42, 0.50, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xe8c46f,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
      }),
      MAX_UNITS,
      false
    );
    this.hpBgMesh = this.makePool(
      new THREE.PlaneGeometry(0.76, 0.075),
      new THREE.MeshBasicMaterial({ color: 0x0a0f18, side: THREE.DoubleSide }),
      MAX_UNITS,
      false
    );
    this.hpFillMesh = this.makePool(
      new THREE.PlaneGeometry(0.71, 0.046),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
      MAX_UNITS,
      false
    );

    this.deerMesh = this.makePool(assets.deer.geometry, assets.deer.material, MAX_WILDLIFE, true);
    this.wolfMesh = this.makePool(assets.wolf.geometry, assets.wolf.material, MAX_WILDLIFE, true);

    this.projMesh = this.makePool(
      new THREE.CylinderGeometry(0.011, 0.011, 0.78, 6).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe49e }),
      MAX_PROJECTILES,
      false
    );

    this.group.add(
      this.contactShadowMesh,
      this.torsoMesh,
      this.beltMesh,
      this.headMesh,
      this.hairMesh,
      this.hairAltMesh,
      this.legLMesh,
      this.legRMesh,
      this.armLMesh,
      this.armRMesh,
      this.cloakMesh,
      this.quiverMesh,
      this.helmMesh,
      this.toolMesh,
      this.spearMesh,
      this.swordMesh,
      this.bowMesh,
      this.staffMesh,
      this.shieldMesh,
      this.carryMesh,
      this.ringMesh,
      this.hpBgMesh,
      this.hpFillMesh,
      this.deerMesh,
      this.wolfMesh,
      this.projMesh
    );
  }

  private makePool(
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    capacity: number,
    castShadow: boolean
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geom, mat, capacity);
    mesh.frustumCulled = false;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < capacity; i++) mesh.setColorAt(i, white);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  private placePart(
    mesh: THREE.InstancedMesh,
    idx: number,
    bx: number,
    by: number,
    bz: number,
    yaw: number,
    lx: number,
    ly: number,
    lz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
    hex: number
  ): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const wx = bx + lx * cos + lz * sin;
    const wz = bz - lx * sin + lz * cos;
    this.dummy.position.set(wx, by + ly, wz);
    this.dummy.rotation.set(rx, yaw + ry, rz);
    this.dummy.scale.set(sx, sy, sz);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(idx, this.dummy.matrix);
    this.color.setHex(hex);
    mesh.setColorAt(idx, this.color);
  }

  /** Computes exact character-local point along a shoulder-pivoted arm after Rz then Rx. */
  private armPoint(
    shX: number,
    shY: number,
    armRx: number,
    armRz: number,
    localY: number,
    localZ: number
  ): [number, number, number] {
    const cz = Math.cos(armRz);
    const sz = Math.sin(armRz);
    const x1 = -localY * sz;
    const y1 = localY * cz;
    const z1 = localZ;
    const cx = Math.cos(armRx);
    const sx = Math.sin(armRx);
    return [
      shX + x1,
      shY + y1 * cx - z1 * sx,
      y1 * sx + z1 * cx,
    ];
  }

  public update(world: WorldState, selectedIds: Set<number>, cameraQuat: THREE.Quaternion): void {
    let bodyCount = 0;
    let hairCount = 0;
    let hairAltCount = 0;
    let cloakCount = 0;
    let quiverCount = 0;
    let helmCount = 0;
    let toolCount = 0;
    let spearCount = 0;
    let swordCount = 0;
    let bowCount = 0;
    let staffCount = 0;
    let shieldCount = 0;
    let carryCount = 0;
    let shadowCount = 0;
    let ringCount = 0;
    let hpCount = 0;

    const nowSec = performance.now() * 0.001;

    for (let i = 0; i < world.units.length && bodyCount < MAX_UNITS; i++) {
      const u = world.units[i];
      if (u.factionId !== 0 && world.getFogAt(u.x, u.z) < 2) continue;

      const f = world.factions[u.factionId];
      const ep = f.epoch;
      const isSelected = selectedIds.has(u.id);
      const isMoving =
        u.order === 'move' ||
        (u.pathIndex < u.path.length && (Math.abs(u.vx) > 0.1 || Math.abs(u.vz) > 0.1));
      const isWorking =
        u.order === 'gather' ||
        u.order === 'build' ||
        u.order === 'attack' ||
        u.order === 'hunt' ||
        u.order === 'farm';
      const isCarrying = u.carryAmount > 0 && !!u.carryType;

      // Subtle individual proportion variation (0.95..1.05 height)
      const s = 0.95 + ((u.id * 37) % 11) * 0.01;
      const walkSwing = isMoving ? Math.sin(u.animPhase) * 0.56 : 0;
      const workSwing = isWorking ? Math.sin(u.animPhase * 1.4) * 0.85 : 0;
      const bob = isMoving
        ? Math.abs(Math.sin(u.animPhase)) * 0.042 * s
        : Math.sin(nowSec * 2.1 + u.id * 1.3) * 0.006 * s;
      const idleHeadYaw = !isMoving && !isWorking ? Math.sin(nowSec * 0.75 + u.id * 2.1) * 0.14 : 0;

      const skin = u.hitFlash > 0.2 ? 0xffffff : SKIN_TONES[u.id % SKIN_TONES.length];
      const hairCol = HAIR_TONES[(u.id * 7 + 3) % HAIR_TONES.length];
      const tunic =
        u.hitFlash > 0.2
          ? 0xffaaaa
          : u.type === 'scholar'
          ? 0xe9e2cf
          : u.type === 'villager' && ep === 1
          ? VILLAGER_EP1_TUNICS[u.id % VILLAGER_EP1_TUNICS.length]
          : f.colorHex;
      const legsCol =
        u.type === 'scholar'
          ? 0x4b4238
          : ep >= 3 && u.type !== 'villager'
          ? 0x454d58
          : 0x564638;

      const idx = bodyCount++;
      const yaw = u.rotation;
      const bx = u.x;
      const by = u.y;
      const bz = u.z;

      // Subtle soft ground contact shadow
      this.dummy.position.set(bx, by + 0.03, bz);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.contactShadowMesh.setMatrixAt(shadowCount++, this.dummy.matrix);

      // Core anatomical assembly (matching exact Blender pivots: hip=0.78, waist=0.96, shoulder=1.29, head=1.50)
      const hipY = 0.78 * s;
      const waistY = 0.96 * s + bob;
      const shY = 1.29 * s + bob;
      const headY = 1.50 * s + bob;
      const shX = 0.156 * s;

      this.placePart(this.torsoMesh, idx, bx, by, bz, yaw, 0, waistY, 0, 0, 0, 0, s, s, s, tunic);
      this.placePart(this.beltMesh, idx, bx, by, bz, yaw, 0, waistY, 0, 0, 0, 0, s, s, s, 0xffffff);
      this.placePart(this.headMesh, idx, bx, by, bz, yaw, 0, headY, 0, 0, idleHeadYaw, 0, s, s, s, skin);

      // Hip-pivoted articulated legs!
      this.placePart(this.legLMesh, idx, bx, by, bz, yaw, -0.072 * s, hipY, 0, walkSwing, 0, 0, s, s, s, legsCol);
      this.placePart(this.legRMesh, idx, bx, by, bz, yaw, 0.072 * s, hipY, 0, -walkSwing, 0, 0, s, s, s, legsCol);

      // Determine role-accurate arm poses (shoulder-pivoted!)
      let armLRx = -walkSwing * 0.52;
      let armLRz = -0.07;
      let armRRx = walkSwing * 0.52;
      let armRRz = 0.07;

      if (isCarrying) {
        armLRx = -0.66;
        armLRz = -0.02;
        armRRx = -0.66;
        armRRz = 0.02;
      } else if (u.type === 'archer') {
        armLRx = isWorking ? -1.32 : -1.08;
        armLRz = -0.03;
        armRRx = isWorking ? -1.10 + workSwing * 0.35 : -0.78 + walkSwing * 0.25;
        armRRz = -0.08;
      } else if (u.type === 'spearman' || u.type === 'swordsman') {
        armLRx = -0.58 - walkSwing * 0.18; // shield arm cleanly behind shield
        armLRz = -0.08;
        armRRx = isWorking ? -0.95 + workSwing : -0.45 + walkSwing * 0.25;
      } else if (u.type === 'scout') {
        armRRx = isWorking ? -0.95 + workSwing : -0.42 + walkSwing * 0.28;
      } else if (u.type === 'scholar') {
        armRRx = -0.42 + walkSwing * 0.15;
      } else if (isWorking) {
        armRRx = -0.95 + workSwing;
      } else {
        // Villager carrying axe casually
        armRRx = -0.22 + walkSwing * 0.45;
      }

      this.placePart(this.armLMesh, idx, bx, by, bz, yaw, -shX, shY, 0, armLRx, 0, armLRz, s, s, s, skin);
      this.placePart(this.armRMesh, idx, bx, by, bz, yaw, shX, shY, 0, armRRx, 0, armRRz, s, s, s, skin);

      // Headgear vs natural sculpted Hair (no more bald villagers!)
      const wearsHelm =
        u.type === 'spearman' ||
        u.type === 'swordsman' ||
        (u.type === 'archer' && ep >= 3);
      if (wearsHelm) {
        const hCol = ep <= 2 ? 0x7c5d3f : ep === 3 ? 0xd9a446 : 0xc8d4df;
        this.placePart(this.helmMesh, helmCount++, bx, by, bz, yaw, 0, headY, 0, 0, idleHeadYaw, 0, s, s, s, hCol);
      } else if (u.id % 2 === 0) {
        this.placePart(this.hairMesh, hairCount++, bx, by, bz, yaw, 0, headY, 0, 0, idleHeadYaw, 0, s, s, s, hairCol);
      } else {
        this.placePart(this.hairAltMesh, hairAltCount++, bx, by, bz, yaw, 0, headY, 0, 0, idleHeadYaw, 0, s, s, s, hairCol);
      }

      // Flowing Cloaks (Scholars, Scouts, and Epoch 3+ elite infantry)
      const wearsCloak =
        u.type === 'scholar' ||
        u.type === 'scout' ||
        (ep >= 3 && (u.type === 'swordsman' || u.type === 'spearman'));
      if (wearsCloak) {
        const cloakCol = u.type === 'scholar' ? f.colorHex : u.type === 'scout' ? 0x4d5b44 : f.colorHex;
        const cloakSway = isMoving ? 0.14 + Math.abs(walkSwing) * 0.14 : 0.04;
        this.placePart(this.cloakMesh, cloakCount++, bx, by, bz, yaw, 0, shY, 0, cloakSway, 0, 0, s, s, s, cloakCol);
      }

      // Back Quiver with feathered arrows for Archers
      if (u.type === 'archer') {
        this.placePart(this.quiverMesh, quiverCount++, bx, by, bz, yaw, 0, waistY, 0, 0, 0, 0, s, s, s, 0xffffff);
      }

      // Exact hand-tracked Weapons & Tools (locked into right/left palm!)
      const [rhx, rhy, rhz] = this.armPoint(shX, shY, armRRx, armRRz, -0.50 * s, 0.056 * s);
      const [lhx, lhy, lhz] = this.armPoint(-shX, shY, armLRx, armLRz, -0.50 * s, 0.056 * s);

      if (u.type === 'villager' && !isCarrying) {
        this.placePart(
          this.toolMesh,
          toolCount++,
          bx, by, bz, yaw,
          rhx, rhy, rhz,
          armRRx + 0.92, 0, armRRz,
          s, s, s,
          0xffffff
        );
      } else if (u.type === 'spearman' || u.type === 'scout') {
        this.placePart(
          this.spearMesh,
          spearCount++,
          bx, by, bz, yaw,
          rhx, rhy, rhz,
          armRRx + 0.82, 0, armRRz,
          s, s, s,
          0xffffff
        );
      } else if (u.type === 'swordsman') {
        this.placePart(
          this.swordMesh,
          swordCount++,
          bx, by, bz, yaw,
          rhx, rhy, rhz,
          armRRx + 1.18, 0, armRRz,
          s, s, s,
          0xffffff
        );
      } else if (u.type === 'archer') {
        this.placePart(
          this.bowMesh,
          bowCount++,
          bx, by, bz, yaw,
          lhx, lhy, lhz + 0.04 * s,
          0.08, 0, 0,
          s, s, s,
          0xffffff
        );
      } else if (u.type === 'scholar') {
        this.placePart(
          this.staffMesh,
          staffCount++,
          bx, by, bz, yaw,
          rhx, rhy, rhz,
          0.08, 0, 0,
          s, s, s,
          0xffffff
        );
      }

      // Thin curved buckler shield positioned cleanly in front of left forearm & hand (zero hand clipping!)
      if (u.type === 'spearman' || u.type === 'swordsman') {
        const [sfx, sfy, sfz] = this.armPoint(-shX, shY, armLRx, armLRz, -0.42 * s, 0.05 * s);
        this.placePart(
          this.shieldMesh,
          shieldCount++,
          bx, by, bz, yaw,
          sfx - 0.045 * s, sfy + 0.02 * s, sfz + 0.115 * s,
          0.06, -0.32, 0,
          s, s, s,
          f.colorHex
        );
      }

      // Compact woven resource basket held cleanly between both hands
      if (isCarrying) {
        this.placePart(
          this.carryMesh,
          carryCount++,
          bx, by, bz, yaw,
          0, 0.90 * s + bob, 0.31 * s,
          0, 0, 0,
          s, s, s,
          CARRY_COLORS[u.carryType!] ?? 0x8b5a2b
        );
      }

      if (isSelected) {
        this.dummy.position.set(bx, by + 0.05, bz);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.ringMesh.setMatrixAt(ringCount++, this.dummy.matrix);
      }

      if (isSelected || u.hp < u.maxHp) {
        const ratio = Math.max(0.02, u.hp / u.maxHp);
        this.dummy.position.set(bx, by + 1.88 * s, bz);
        this.dummy.quaternion.copy(cameraQuat);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.hpBgMesh.setMatrixAt(hpCount, this.dummy.matrix);

        this.dummy.scale.set(ratio, 1, 1);
        this.dummy.updateMatrix();
        this.hpFillMesh.setMatrixAt(hpCount, this.dummy.matrix);
        this.color.setHex(ratio > 0.55 ? 0x34d399 : ratio > 0.28 ? 0xfbbf24 : 0xef4444);
        this.hpFillMesh.setColorAt(hpCount, this.color);
        hpCount++;
      }
    }

    this.setPoolCount(this.torsoMesh, bodyCount);
    this.setPoolCount(this.beltMesh, bodyCount);
    this.setPoolCount(this.headMesh, bodyCount);
    this.setPoolCount(this.hairMesh, hairCount);
    this.setPoolCount(this.hairAltMesh, hairAltCount);
    this.setPoolCount(this.legLMesh, bodyCount);
    this.setPoolCount(this.legRMesh, bodyCount);
    this.setPoolCount(this.armLMesh, bodyCount);
    this.setPoolCount(this.armRMesh, bodyCount);
    this.setPoolCount(this.cloakMesh, cloakCount);
    this.setPoolCount(this.quiverMesh, quiverCount);
    this.setPoolCount(this.helmMesh, helmCount);
    this.setPoolCount(this.toolMesh, toolCount);
    this.setPoolCount(this.spearMesh, spearCount);
    this.setPoolCount(this.swordMesh, swordCount);
    this.setPoolCount(this.bowMesh, bowCount);
    this.setPoolCount(this.staffMesh, staffCount);
    this.setPoolCount(this.shieldMesh, shieldCount);
    this.setPoolCount(this.carryMesh, carryCount);
    this.setPoolCount(this.ringMesh, ringCount);
    this.setPoolCount(this.hpBgMesh, hpCount);
    this.setPoolCount(this.hpFillMesh, hpCount);

    let deerCount = 0;
    let wolfCount = 0;
    for (let i = 0; i < world.wildlife.length; i++) {
      const w = world.wildlife[i];
      if (!w.alive) continue;
      if (world.getFogAt(w.x, w.z) < 2) continue;

      this.dummy.position.set(w.x, w.y + 0.03, w.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(w.type === 'deer' ? 1.5 : 1.25);
      this.dummy.updateMatrix();
      if (shadowCount < MAX_UNITS + MAX_WILDLIFE) {
        this.contactShadowMesh.setMatrixAt(shadowCount++, this.dummy.matrix);
      }

      const bounce = Math.abs(Math.sin(w.animPhase)) * 0.045;
      const pitch = Math.sin(w.animPhase) * 0.04;
      this.dummy.position.set(w.x, w.y - 0.01 + bounce, w.z);
      this.dummy.rotation.set(pitch, w.rotation, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      if (w.type === 'deer' && deerCount < MAX_WILDLIFE) {
        this.deerMesh.setMatrixAt(deerCount, this.dummy.matrix);
        this.color.setHex(w.hitFlash > 0.2 ? 0xffdddd : 0xffffff);
        this.deerMesh.setColorAt(deerCount++, this.color);
      } else if (w.type === 'wolf' && wolfCount < MAX_WILDLIFE) {
        this.wolfMesh.setMatrixAt(wolfCount, this.dummy.matrix);
        this.color.setHex(w.hitFlash > 0.2 ? 0xffdddd : 0xffffff);
        this.wolfMesh.setColorAt(wolfCount++, this.color);
      }
    }
    this.setPoolCount(this.contactShadowMesh, shadowCount);
    this.setPoolCount(this.deerMesh, deerCount);
    this.setPoolCount(this.wolfMesh, wolfCount);

    let pCount = 0;
    for (let i = 0; i < world.projectiles.length && pCount < MAX_PROJECTILES; i++) {
      const p = world.projectiles[i];
      if (!p.active) continue;
      const dx = p.targetX - p.startX;
      const dz = p.targetZ - p.startZ;
      const yaw = Math.atan2(dx, dz);
      const pitch = (0.5 - p.progress) * 0.8;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(pitch, yaw, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.projMesh.setMatrixAt(pCount++, this.dummy.matrix);
    }
    this.setPoolCount(this.projMesh, pCount);
  }

  private setPoolCount(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
