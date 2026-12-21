/// <reference types="vite/client" />
import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface BakedMeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

export interface BuildingPrefab {
  scene: THREE.Group;
  bodyGeom: THREE.BufferGeometry | null;
}

const BASE_URL = import.meta.env.BASE_URL || '/';
const MODEL_BASE = `${BASE_URL.endsWith('/') ? BASE_URL : `${BASE_URL}/`}models`;

const NATURE_FILES = {
  oak: `${MODEL_BASE}/nature/tree_oak.glb`,
  pine: `${MODEL_BASE}/nature/tree_pine.glb`,
  rock: `${MODEL_BASE}/nature/rock_outcrop.glb`,
  ore: `${MODEL_BASE}/nature/ore_vein.glb`,
  berry: `${MODEL_BASE}/nature/berry_bush.glb`,
} as const;

const CHARACTER_FILES = {
  deer: `${MODEL_BASE}/characters/deer.glb`,
  wolf: `${MODEL_BASE}/characters/wolf.glb`,
  humanParts: `${MODEL_BASE}/characters/human_parts.glb`,
} as const;

const BUILDING_FILES: Record<string, string> = {
  town_center_ep1: `${MODEL_BASE}/buildings/town_center_ep1.glb`,
  town_center_ep2: `${MODEL_BASE}/buildings/town_center_ep2.glb`,
  town_center_ep4: `${MODEL_BASE}/buildings/town_center_ep4.glb`,
  house_ep1: `${MODEL_BASE}/buildings/house_ep1.glb`,
  house_ep2: `${MODEL_BASE}/buildings/house_ep2.glb`,
  house_ep4: `${MODEL_BASE}/buildings/house_ep4.glb`,
  camp: `${MODEL_BASE}/buildings/camp.glb`,
  farm: `${MODEL_BASE}/buildings/farm.glb`,
  barracks: `${MODEL_BASE}/buildings/barracks.glb`,
  shrine: `${MODEL_BASE}/buildings/shrine.glb`,
  tower: `${MODEL_BASE}/buildings/tower.glb`,
  forge: `${MODEL_BASE}/buildings/forge.glb`,
  market: `${MODEL_BASE}/buildings/market.glb`,
  wonder: `${MODEL_BASE}/buildings/wonder.glb`,
};

function upgradeMaterialTextures(mat: THREE.MeshStandardMaterial): void {
  const texList = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap];
  for (const t of texList) {
    if (t) {
      t.anisotropy = 8;
    }
  }
}

function extractBakedPart(gltf: GLTF, meshName?: string): BakedMeshPart {
  gltf.scene.updateMatrixWorld(true);
  let target: THREE.Mesh | null = null;
  gltf.scene.traverse((child) => {
    if (target) return;
    if ((child as THREE.Mesh).isMesh) {
      if (!meshName || child.name === meshName || child.name.startsWith(meshName)) {
        target = child as THREE.Mesh;
      }
    }
  });
  if (!target) {
    // Fallback to first mesh
    gltf.scene.traverse((child) => {
      if (!target && (child as THREE.Mesh).isMesh) target = child as THREE.Mesh;
    });
  }
  if (!target) {
    throw new Error(`Missing mesh "${meshName ?? 'any'}" in GLTF`);
  }
  const mesh = target as THREE.Mesh;
  const geom = mesh.geometry.clone();
  geom.applyMatrix4(mesh.matrixWorld);
  const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const mat = (srcMat as THREE.MeshStandardMaterial).clone();
  upgradeMaterialTextures(mat);
  return { geometry: geom, material: mat };
}

export class LoadedAssets {
  public readonly oakTrunk: BakedMeshPart;
  public readonly oakCanopy: BakedMeshPart;
  public readonly pineTrunk: BakedMeshPart;
  public readonly pineCanopy: BakedMeshPart;
  public readonly rock: BakedMeshPart;
  public readonly oreRock: BakedMeshPart;
  public readonly oreCrystals: BakedMeshPart;
  public readonly berryFoliage: BakedMeshPart;
  public readonly berryFruits: BakedMeshPart;

  public readonly deer: BakedMeshPart;
  public readonly wolf: BakedMeshPart;
  public readonly humanParts: Record<string, BakedMeshPart>;

  public readonly buildings: Record<string, BuildingPrefab> = {};
  private readonly bannerMatCache = new Map<number, THREE.MeshStandardMaterial>();
  private baseBannerMat: THREE.MeshStandardMaterial | null = null;

  constructor(
    natureGltfs: Record<keyof typeof NATURE_FILES, GLTF>,
    charGltfs: Record<keyof typeof CHARACTER_FILES, GLTF>,
    buildingGltfs: Record<string, GLTF>
  ) {
    this.oakTrunk = extractBakedPart(natureGltfs.oak, 'Trunk');
    this.oakCanopy = extractBakedPart(natureGltfs.oak, 'Canopy');
    this.pineTrunk = extractBakedPart(natureGltfs.pine, 'Trunk');
    this.pineCanopy = extractBakedPart(natureGltfs.pine, 'Canopy');
    this.rock = extractBakedPart(natureGltfs.rock, 'Rock');
    this.oreRock = extractBakedPart(natureGltfs.ore, 'Rock');
    this.oreCrystals = extractBakedPart(natureGltfs.ore, 'Crystals');
    this.berryFoliage = extractBakedPart(natureGltfs.berry, 'Foliage');
    this.berryFruits = extractBakedPart(natureGltfs.berry, 'Berries');

    this.deer = extractBakedPart(charGltfs.deer, 'Deer');
    this.wolf = extractBakedPart(charGltfs.wolf, 'Wolf');

    this.humanParts = {};
    const partNames = [
      'Torso', 'Belt', 'Head', 'Hair', 'HairAlt', 'Leg', 'Arm',
      'Cloak', 'Quiver', 'Helm',
      'Weapon_Tool', 'Weapon_Spear', 'Weapon_Sword', 'Weapon_Bow', 'Weapon_Staff',
      'Shield', 'Carry',
    ];
    for (const pName of partNames) {
      this.humanParts[pName] = extractBakedPart(charGltfs.humanParts, pName);
    }

    for (const [key, gltf] of Object.entries(buildingGltfs)) {
      gltf.scene.updateMatrixWorld(true);
      let bodyGeom: THREE.BufferGeometry | null = null;
      gltf.scene.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
          const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
          upgradeMaterialTextures(mat);
          if (m.name === 'Body' || m.name.startsWith('Body')) {
            bodyGeom = m.geometry.clone();
            bodyGeom.applyMatrix4(m.matrixWorld);
          } else if ((m.name === 'Banner' || m.name.startsWith('Banner')) && !this.baseBannerMat) {
            this.baseBannerMat = mat;
          }
        }
      });
      this.buildings[key] = { scene: gltf.scene, bodyGeom };
    }
  }

  private getBannerMat(factionHex: number): THREE.MeshStandardMaterial {
    let m = this.bannerMatCache.get(factionHex);
    if (!m) {
      m = this.baseBannerMat
        ? this.baseBannerMat.clone()
        : new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.0 });
      m.color.setHex(factionHex);
      m.side = THREE.DoubleSide;
      this.bannerMatCache.set(factionHex, m);
    }
    return m;
  }

  public cloneBuildingPrefab(
    key: string,
    factionHex: number
  ): { root: THREE.Group; glowMats: THREE.MeshStandardMaterial[] } {
    const prefab = this.buildings[key] ?? this.buildings.house_ep1;
    const root = prefab.scene.clone(true);
    const glowMats: THREE.MeshStandardMaterial[] = [];

    root.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const m = child as THREE.Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
      if (m.name === 'Banner' || m.name.startsWith('Banner')) {
        m.material = this.getBannerMat(factionHex);
      } else if (m.name === 'Glow' || m.name.startsWith('Glow')) {
        const gm = ((m.material as THREE.MeshStandardMaterial).clone());
        gm.emissive.setHex(0xff8c24);
        gm.emissiveIntensity = 1.6;
        m.material = gm;
        glowMats.push(gm);
      }
    });

    return { root, glowMats };
  }
}

export async function loadAllAssets(
  onProgress?: (loaded: number, total: number) => void
): Promise<LoadedAssets> {
  const loader = new GLTFLoader();
  const entries: Array<[string, string, string]> = [];

  for (const [k, url] of Object.entries(NATURE_FILES)) entries.push(['nature', k, url]);
  for (const [k, url] of Object.entries(CHARACTER_FILES)) entries.push(['char', k, url]);
  for (const [k, url] of Object.entries(BUILDING_FILES)) entries.push(['building', k, url]);

  const total = entries.length;
  let loaded = 0;

  const natureGltfs = {} as Record<keyof typeof NATURE_FILES, GLTF>;
  const charGltfs = {} as Record<keyof typeof CHARACTER_FILES, GLTF>;
  const buildingGltfs: Record<string, GLTF> = {};

  await Promise.all(
    entries.map(async ([group, key, url]) => {
      const gltf = await loader.loadAsync(url);
      if (group === 'nature') natureGltfs[key as keyof typeof NATURE_FILES] = gltf;
      else if (group === 'char') charGltfs[key as keyof typeof CHARACTER_FILES] = gltf;
      else buildingGltfs[key] = gltf;
      loaded++;
      onProgress?.(loaded, total);
    })
  );

  return new LoadedAssets(natureGltfs, charGltfs, buildingGltfs);
}
