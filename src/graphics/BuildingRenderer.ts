import * as THREE from 'three';
import { FACTION_COLORS } from '../core/Config';
import { Building, BuildingType, EpochNumber } from '../core/Types';
import { BUILDING_DEFS } from '../data/CivilizationData';
import { WorldState } from '../sim/WorldState';
import { LoadedAssets } from './AssetLoader';

interface BuildingVisual {
  group: THREE.Group;
  modelRoot: THREE.Group;
  glowMats: THREE.MeshStandardMaterial[];
  beaconMesh?: THREE.Mesh;
  prefabKey: string;
  scaffold: THREE.Mesh;
  selectRing: THREE.Mesh;
  hpBg: THREE.Mesh;
  hpFill: THREE.Mesh;
}

function getPrefabKey(type: BuildingType, epoch: EpochNumber): string {
  if (type === 'town_center') {
    return epoch === 1 ? 'town_center_ep1' : epoch <= 3 ? 'town_center_ep2' : 'town_center_ep4';
  }
  if (type === 'house') {
    return epoch === 1 ? 'house_ep1' : epoch <= 3 ? 'house_ep2' : 'house_ep4';
  }
  return type;
}

export class BuildingRenderer {
  public readonly group = new THREE.Group();
  private readonly assets: LoadedAssets;
  private visuals = new Map<number, BuildingVisual>();

  private readonly scaffoldMat = new THREE.MeshStandardMaterial({
    color: 0xa67c4e,
    wireframe: true,
    transparent: true,
    opacity: 0.55,
  });
  private readonly campfireLight: THREE.PointLight;
  private readonly ghostGroup = new THREE.Group();
  private ghostMesh: THREE.Mesh;
  private ghostRing: THREE.Mesh;
  private ghostType: BuildingType | null = null;
  private ghostMat: THREE.MeshStandardMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private aoStamped = new Set<number>();

  constructor(assets: LoadedAssets) {
    this.assets = assets;

    this.campfireLight = new THREE.PointLight(0xff9b38, 14, 24, 1.4);
    this.campfireLight.position.set(0, -50, 0);
    this.group.add(this.campfireLight);

    this.ghostMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.52,
      emissive: 0x10b981,
      emissiveIntensity: 0.45,
      depthWrite: false,
    });
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ghostMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.ghostMat);
    this.ghostRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.02, 44), this.ringMat);
    this.ghostRing.rotation.x = -Math.PI / 2;
    this.ghostRing.position.y = 0.14;
    this.ghostGroup.add(this.ghostMesh, this.ghostRing);
    this.ghostGroup.visible = false;
    this.group.add(this.ghostGroup);
  }

  public setPlacementGhost(type: BuildingType | null, x = 0, y = 0, z = 0, valid = true): void {
    if (!type) {
      this.ghostGroup.visible = false;
      this.ghostType = null;
      return;
    }
    const def = BUILDING_DEFS[type];
    if (this.ghostType !== type) {
      this.ghostType = type;
      const key = getPrefabKey(type, 2);
      const geom = this.assets.buildings[key]?.bodyGeom;
      if (geom) this.ghostMesh.geometry = geom;
      this.ghostRing.scale.setScalar(def.radius + 0.35);
    }
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(x, y, z);
    const col = valid ? 0x34d399 : 0xf87171;
    this.ghostMat.color.setHex(col);
    this.ghostMat.emissive.setHex(valid ? 0x10b981 : 0xef4444);
    this.ringMat.color.setHex(col);
  }

  public update(world: WorldState, selectedBuildingId: number | null, nightFactor: number, time: number): void {
    const activeIds = new Set<number>();

    const playerTC = world.buildings.find((b) => b.factionId === 0 && b.type === 'town_center');
    if (playerTC) {
      const flicker = 0.86 + Math.sin(time * 9.5) * 0.1 + Math.cos(time * 15.2) * 0.06;
      this.campfireLight.position.set(playerTC.x + 1.65, playerTC.y + 1.8, playerTC.z + 1.85);
      this.campfireLight.intensity = (10 + nightFactor * 28) * flicker;
    }

    for (const b of world.buildings) {
      activeIds.add(b.id);
      if (!this.aoStamped.has(b.id)) {
        this.aoStamped.add(b.id);
        world.terrain.stampAO(b.x, b.z, b.radius + 1.5, 0.45);
      }

      const epoch = world.factions[b.factionId].epoch;
      const prefabKey = getPrefabKey(b.type, epoch);
      let vis = this.visuals.get(b.id);

      if (!vis) {
        vis = this.createVisual(b, prefabKey);
        this.visuals.set(b.id, vis);
        this.group.add(vis.group);
      } else if (vis.prefabKey !== prefabKey) {
        // Dynamically upgrade architectural .glb prefab on epoch advancement!
        vis.group.remove(vis.modelRoot);
        const fHex = FACTION_COLORS[b.factionId]?.hex ?? 0x2d7ff9;
        const cloned = this.assets.cloneBuildingPrefab(prefabKey, fHex);
        vis.modelRoot = cloned.root;
        vis.glowMats = cloned.glowMats;
        vis.prefabKey = prefabKey;
        vis.group.add(vis.modelRoot);
      }

      const fog = b.factionId === 0 ? 2 : world.getFogAt(b.x, b.z);
      vis.group.visible = fog >= 1;

      const p = b.isComplete ? 1 : Math.max(0.14, b.progress);
      vis.modelRoot.scale.set(1, p, 1);
      vis.scaffold.visible = !b.isComplete;

      const glowStrength = (b.type === 'shrine' || b.type === 'forge' || b.type === 'town_center' ? 1.8 : 0.6) + nightFactor * 2.4;
      for (const gm of vis.glowMats) {
        gm.emissiveIntensity = glowStrength;
      }

      if (vis.beaconMesh) {
        vis.beaconMesh.visible = b.isComplete;
        vis.beaconMesh.rotation.y = time * 1.4;
        vis.beaconMesh.position.y = 14.2 + Math.sin(time * 2.5) * 0.35;
      }

      const isSelected = b.id === selectedBuildingId;
      vis.selectRing.visible = isSelected;
      const showHp = isSelected || b.hp < b.maxHp;
      vis.hpBg.visible = showHp;
      vis.hpFill.visible = showHp;
      if (showHp) {
        const ratio = Math.max(0.01, b.hp / b.maxHp);
        vis.hpFill.scale.x = ratio;
        vis.hpFill.position.x = -(1 - ratio) * 2.1;
        (vis.hpFill.material as THREE.MeshBasicMaterial).color.setHex(
          ratio > 0.55 ? 0x34d399 : ratio > 0.28 ? 0xfbbf24 : 0xef4444
        );
      }

      vis.group.position.set(b.x, b.y - 0.06, b.z);
    }

    for (const [id, vis] of this.visuals) {
      if (!activeIds.has(id)) {
        this.group.remove(vis.group);
        this.visuals.delete(id);
      }
    }
  }

  private createVisual(b: Building, prefabKey: string): BuildingVisual {
    const group = new THREE.Group();
    const fHex = FACTION_COLORS[b.factionId]?.hex ?? 0x2d7ff9;
    const { root, glowMats } = this.assets.cloneBuildingPrefab(prefabKey, fHex);
    group.add(root);

    let beaconMesh: THREE.Mesh | undefined;
    if (b.type === 'wonder') {
      const bm = new THREE.MeshStandardMaterial({
        color: 0xffe484,
        emissive: 0xffc83b,
        emissiveIntensity: 2.2,
        roughness: 0.15,
      });
      beaconMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), bm);
      beaconMesh.position.y = 14.2;
      group.add(beaconMesh);
    }

    const scaffold = new THREE.Mesh(
      new THREE.BoxGeometry(b.radius * 1.4, 3.0, b.radius * 1.4),
      this.scaffoldMat
    );
    scaffold.position.y = 1.5;
    group.add(scaffold);

    const selectRing = new THREE.Mesh(
      new THREE.RingGeometry(b.radius + 0.16, b.radius + 0.45, 44),
      new THREE.MeshBasicMaterial({
        color: 0xe6c16c,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
      })
    );
    selectRing.rotation.x = -Math.PI / 2;
    selectRing.position.y = 0.15;
    selectRing.visible = false;
    group.add(selectRing);

    const hpBg = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 0.34),
      new THREE.MeshBasicMaterial({ color: 0x0b101a, side: THREE.DoubleSide })
    );
    hpBg.position.set(0, b.type === 'wonder' ? 16 : 6.0, 0);
    hpBg.rotation.x = -0.5;
    hpBg.visible = false;

    const hpFill = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 0.22),
      new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide })
    );
    hpFill.position.set(0, b.type === 'wonder' ? 16 : 6.0, 0.02);
    hpFill.rotation.x = -0.5;
    hpFill.visible = false;

    group.add(hpBg, hpFill);

    return { group, modelRoot: root, glowMats, beaconMesh, prefabKey, scaffold, selectRing, hpBg, hpFill };
  }
}
