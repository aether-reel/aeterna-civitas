import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HALF_WORLD, WATER_LEVEL, WORLD_SIZE } from '../core/Config';
import { SeededRandom } from '../core/MathUtils';
import { Building, ResourceNode } from '../core/Types';
import { WorldState } from '../sim/WorldState';
import { LoadedAssets } from './AssetLoader';
import { ProceduralTextureSet } from './ProceduralTextures';

function buildCrossedGrassGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 2; i++) {
    const g = new THREE.PlaneGeometry(1.05, 0.72, 1, 1);
    g.translate(0, 0.36, 0);
    g.rotateY(i * (Math.PI / 3));
    const ni = g.index ? g.toNonIndexed() : g.clone();
    g.dispose();
    const pos = ni.getAttribute('position');
    const norms = new Float32Array(pos.count * 3);
    const cols = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      norms[v * 3] = 0;
      norms[v * 3 + 1] = 1;
      norms[v * 3 + 2] = 0;
      const tip = pos.getY(v) > 0.1 ? 1.05 : 0.82;
      cols[v * 3] = tip;
      cols[v * 3 + 1] = tip;
      cols[v * 3 + 2] = tip;
    }
    ni.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
    ni.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(ni);
  }
  return mergeGeometries(parts, false)!;
}

export class FoliageAndResources {
  public readonly group = new THREE.Group();

  private oakTrunkMesh: THREE.InstancedMesh;
  private oakCanopyMesh: THREE.InstancedMesh;
  private pineTrunkMesh: THREE.InstancedMesh;
  private pineCanopyMesh: THREE.InstancedMesh;
  private berryLeafMesh: THREE.InstancedMesh;
  private berryFruitMesh: THREE.InstancedMesh;
  private stoneMesh: THREE.InstancedMesh;
  private oreRockMesh: THREE.InstancedMesh;
  private oreVeinMesh: THREE.InstancedMesh;
  private wheatMesh: THREE.InstancedMesh;
  private grassMesh: THREE.InstancedMesh;

  private oakNodes: ResourceNode[] = [];
  private pineNodes: ResourceNode[] = [];
  private berryNodes: ResourceNode[] = [];
  private stoneNodes: ResourceNode[] = [];
  private oreNodes: ResourceNode[] = [];

  private grassPositions: Array<{ x: number; y: number; z: number; scale: number; rot: number; color: number }> = [];
  private readonly timeUniform = { value: 0 };
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(
    world: WorldState,
    grassCount: number,
    fogTexture: THREE.DataTexture,
    textures: ProceduralTextureSet,
    assets: LoadedAssets
  ) {
    for (const n of world.nodes) {
      if (!n.depleted) {
        if (n.type === 'tree') world.terrain.stampAO(n.x, n.z, 2.35, 0.56);
        else if (n.type === 'stone' || n.type === 'ore') world.terrain.stampAO(n.x, n.z, 2.0, 0.54);
      }
      if (n.type === 'tree') {
        if (n.variant === 0) this.oakNodes.push(n);
        else this.pineNodes.push(n);
      } else if (n.type === 'berry') {
        this.berryNodes.push(n);
      } else if (n.type === 'stone') {
        this.stoneNodes.push(n);
      } else if (n.type === 'ore') {
        this.oreNodes.push(n);
      }
    }

    const injectFogAndWind = (
      mat: THREE.MeshStandardMaterial,
      key: string,
      swayAmp: number,
      discardFog = false
    ) => {
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uFogMap = { value: fogTexture };
        shader.uniforms.uTime = this.timeUniform;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
             uniform float uTime;
             varying vec2 vInstFogUv;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             vec4 ifw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
             vInstFogUv = (ifw.xz + ${HALF_WORLD.toFixed(1)}) / ${WORLD_SIZE.toFixed(1)};
             ${
               swayAmp > 0
                 ? `float hFac = clamp(transformed.y, 0.0, 5.0);
                    float gust = sin(uTime * 1.9 + ifw.x * 0.28 + ifw.z * 0.23) * ${swayAmp.toFixed(3)} * hFac;
                    transformed.x += gust;
                    transformed.z += gust * 0.55;`
                 : ''
             }`
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>\nuniform sampler2D uFogMap;\nvarying vec2 vInstFogUv;`
          )
          .replace(
            '#include <dithering_fragment>',
            `float iFog = texture2D(uFogMap, clamp(vInstFogUv, 0.0, 1.0)).r;
             ${discardFog ? 'if (iFog < 0.25) discard;' : ''}
             gl_FragColor.rgb = mix(vec3(0.06, 0.10, 0.16), gl_FragColor.rgb, smoothstep(${discardFog ? '0.25' : '0.08'}, 0.96, iFog));
             #include <dithering_fragment>`
          );
      };
      mat.customProgramCacheKey = () => key;
    };

    // 1. Bespoke Blender .glb Oak Tree
    const oakTrunkMat = assets.oakTrunk.material.clone();
    injectFogAndWind(oakTrunkMat, 'aeterna-glb-oak-trunk', 0);
    const oakCanopyMat = assets.oakCanopy.material.clone();
    oakCanopyMat.alphaTest = 0.38;
    oakCanopyMat.transparent = false;
    oakCanopyMat.side = THREE.DoubleSide;
    injectFogAndWind(oakCanopyMat, 'aeterna-glb-oak-canopy', 0.032);

    this.oakTrunkMesh = this.makeInstanced(assets.oakTrunk.geometry, oakTrunkMat, Math.max(1, this.oakNodes.length), true);
    this.oakCanopyMesh = this.makeInstanced(assets.oakCanopy.geometry, oakCanopyMat, Math.max(1, this.oakNodes.length), true);
    this.oakCanopyMesh.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: oakCanopyMat.map,
      alphaTest: 0.38,
    });

    // 2. Bespoke Blender .glb Alpine Pine Tree
    const pineTrunkMat = assets.pineTrunk.material.clone();
    injectFogAndWind(pineTrunkMat, 'aeterna-glb-pine-trunk', 0);
    const pineCanopyMat = assets.pineCanopy.material.clone();
    pineCanopyMat.alphaTest = 0.36;
    pineCanopyMat.transparent = false;
    pineCanopyMat.side = THREE.DoubleSide;
    injectFogAndWind(pineCanopyMat, 'aeterna-glb-pine-canopy', 0.024);

    this.pineTrunkMesh = this.makeInstanced(assets.pineTrunk.geometry, pineTrunkMat, Math.max(1, this.pineNodes.length), true);
    this.pineCanopyMesh = this.makeInstanced(assets.pineCanopy.geometry, pineCanopyMat, Math.max(1, this.pineNodes.length), true);
    this.pineCanopyMesh.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: pineCanopyMat.map,
      alphaTest: 0.36,
    });

    // 3. Bespoke Blender .glb Berry Bush
    const berryLeafMat = assets.berryFoliage.material.clone();
    berryLeafMat.alphaTest = 0.38;
    berryLeafMat.transparent = false;
    berryLeafMat.side = THREE.DoubleSide;
    injectFogAndWind(berryLeafMat, 'aeterna-glb-berry-leaf', 0.015);
    const berryFruitMat = assets.berryFruits.material.clone();
    injectFogAndWind(berryFruitMat, 'aeterna-glb-berry-fruit', 0);

    this.berryLeafMesh = this.makeInstanced(assets.berryFoliage.geometry, berryLeafMat, Math.max(1, this.berryNodes.length), true);
    this.berryFruitMesh = this.makeInstanced(assets.berryFruits.geometry, berryFruitMat, Math.max(1, this.berryNodes.length), false);

    // 4. Bespoke Blender .glb Rock Outcrops & Metallic Ore Veins
    const rockMat = assets.rock.material.clone();
    injectFogAndWind(rockMat, 'aeterna-glb-rock', 0);
    const oreRockMat = assets.oreRock.material.clone();
    injectFogAndWind(oreRockMat, 'aeterna-glb-ore-rock', 0);
    const oreVeinMat = assets.oreCrystals.material.clone();
    oreVeinMat.metalness = 0.9;
    oreVeinMat.roughness = 0.2;
    injectFogAndWind(oreVeinMat, 'aeterna-glb-ore-vein', 0);

    this.stoneMesh = this.makeInstanced(assets.rock.geometry, rockMat, Math.max(1, this.stoneNodes.length), true);
    this.oreRockMesh = this.makeInstanced(assets.oreRock.geometry, oreRockMat, Math.max(1, this.oreNodes.length), true);
    this.oreVeinMesh = this.makeInstanced(assets.oreCrystals.geometry, oreVeinMat, Math.max(1, this.oreNodes.length), false);

    // 5. Golden Wind-Swaying Wheat Stalks on Farms
    const matWheat = new THREE.MeshStandardMaterial({
      map: textures.meadowGrassAlpha,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      color: 0xf2c85b,
      roughness: 0.84,
    });
    injectFogAndWind(matWheat, 'aeterna-wheat-v3', 0.14);
    this.wheatMesh = this.makeInstanced(buildCrossedGrassGeometry(), matWheat, 640, false);

    // 6. Velvety Botanical Meadow Grass (16,000 crossed alpha-cutout tufts!)
    const matGrass = new THREE.MeshStandardMaterial({
      map: textures.meadowGrassAlpha,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.9,
    });
    injectFogAndWind(matGrass, 'aeterna-meadow-grass-v3', 0.16, true);
    this.grassMesh = this.makeInstanced(buildCrossedGrassGeometry(), matGrass, 16500, false);
    this.grassMesh.receiveShadow = false;
    this.generateGrassData(world);
    this.applyGrassCount(grassCount, world);

    this.group.add(
      this.oakTrunkMesh,
      this.oakCanopyMesh,
      this.pineTrunkMesh,
      this.pineCanopyMesh,
      this.berryLeafMesh,
      this.berryFruitMesh,
      this.stoneMesh,
      this.oreRockMesh,
      this.oreVeinMesh,
      this.wheatMesh,
      this.grassMesh
    );

    this.syncResources(world);
  }

  private makeInstanced(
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

  private generateGrassData(world: WorldState): void {
    const rng = new SeededRandom(world.seed + 777);
    this.grassPositions.length = 0;
    const palette = [0xc2d49a, 0xb5cc88, 0xc8d896, 0xd4df9e, 0xa8c27a];

    for (let i = 0; i < 28000 && this.grassPositions.length < 16000; i++) {
      const x = rng.range(-HALF_WORLD + 8, HALF_WORLD - 8);
      const z = rng.range(-HALF_WORLD + 8, HALF_WORLD - 8);
      const y = world.terrain.getHeightAt(x, z);
      if (y < WATER_LEVEL + 0.72 || y > 7.8) continue;
      if (world.terrain.getSlopeAt(x, z) > 0.36) continue;
      if (world.terrain.getRoadAt(x, z) > 0.25) continue;

      this.grassPositions.push({
        x,
        y,
        z,
        scale: rng.range(0.68, 1.32),
        rot: rng.range(0, Math.PI * 2),
        color: palette[rng.int(0, palette.length - 1)],
      });
    }
  }

  public applyGrassCount(targetCount: number, world: WorldState): void {
    const count = Math.min(targetCount, this.grassPositions.length);
    let idx = 0;
    for (let i = 0; i < count; i++) {
      const g = this.grassPositions[i];
      if (world.terrain.getRoadAt(g.x, g.z) > 0.32) continue;
      this.dummy.position.set(g.x, g.y - 0.05, g.z);
      this.dummy.rotation.set(0, g.rot, 0);
      this.dummy.scale.set(g.scale, g.scale * 0.92, g.scale);
      this.dummy.updateMatrix();
      this.grassMesh.setMatrixAt(idx, this.dummy.matrix);
      this.tmpColor.setHex(g.color);
      this.grassMesh.setColorAt(idx, this.tmpColor);
      idx++;
    }
    this.grassMesh.count = idx;
    this.grassMesh.instanceMatrix.needsUpdate = true;
    if (this.grassMesh.instanceColor) this.grassMesh.instanceColor.needsUpdate = true;
  }

  public syncResources(world: WorldState): void {
    this.syncPair(this.oakTrunkMesh, this.oakCanopyMesh, this.oakNodes, true);
    this.syncPair(this.pineTrunkMesh, this.pineCanopyMesh, this.pineNodes, true);
    this.syncPair(this.berryLeafMesh, this.berryFruitMesh, this.berryNodes, false);
    this.syncSingle(this.stoneMesh, this.stoneNodes);
    this.syncPair(this.oreRockMesh, this.oreVeinMesh, this.oreNodes, false);
    world.nodesDirty = false;
  }

  private syncPair(
    meshA: THREE.InstancedMesh,
    meshB: THREE.InstancedMesh,
    list: ResourceNode[],
    canFall: boolean
  ): void {
    const d = this.dummy;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.depleted && (!canFall || n.fallProgress >= 1)) {
        d.position.set(0, -100, 0);
        d.scale.setScalar(0.001);
        d.updateMatrix();
        meshA.setMatrixAt(i, d.matrix);
        meshB.setMatrixAt(i, d.matrix);
        continue;
      }
      const amtRatio = Math.max(0.55, n.amount / n.maxAmount);
      d.position.set(n.x, n.y - 0.06, n.z);
      d.rotation.set(canFall ? n.fallProgress * 1.48 : 0, n.rotation, 0);
      const s = n.depleted
        ? n.scale * (1 - n.fallProgress * 0.4)
        : n.scale * (canFall ? 1 : amtRatio * 0.35 + 0.65);
      d.scale.setScalar(s);
      d.updateMatrix();
      meshA.setMatrixAt(i, d.matrix);
      meshB.setMatrixAt(i, d.matrix);

      const h = ((n.id * 37) % 100) / 100;
      this.tmpColor.setRGB(0.9 + h * 0.22, 0.94 + ((n.id * 53) % 100) * 0.0014, 0.85 + h * 0.14);
      meshB.setColorAt(i, this.tmpColor);
    }
    meshA.count = list.length;
    meshB.count = list.length;
    meshA.instanceMatrix.needsUpdate = true;
    meshB.instanceMatrix.needsUpdate = true;
    if (meshB.instanceColor) meshB.instanceColor.needsUpdate = true;
  }

  private syncSingle(mesh: THREE.InstancedMesh, list: ResourceNode[]): void {
    const d = this.dummy;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.depleted) {
        d.position.set(0, -100, 0);
        d.scale.setScalar(0.001);
      } else {
        const amtRatio = Math.max(0.5, n.amount / n.maxAmount);
        d.position.set(n.x, n.y - 0.06, n.z);
        d.rotation.set(0, n.rotation, 0);
        d.scale.setScalar(n.scale * (amtRatio * 0.35 + 0.65));
      }
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    }
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, world: WorldState): void {
    this.timeUniform.value += dt;
    if (world.nodesDirty) {
      this.syncResources(world);
    }

    let wIdx = 0;
    const d = this.dummy;
    for (let i = 0; i < world.buildings.length; i++) {
      const b: Building = world.buildings[i];
      if (b.type !== 'farm' || !b.isComplete) continue;
      const g = b.farmGrowth;
      for (let rx = -1.65; rx <= 1.65; rx += 0.82) {
        for (let rz = -1.65; rz <= 1.65; rz += 0.82) {
          if (wIdx >= 640) break;
          d.position.set(b.x + rx, b.y + 0.04, b.z + rz);
          d.rotation.set(0, (rx + rz) * 0.9, 0);
          d.scale.set(0.85, 0.3 + g * 1.15, 0.85);
          d.updateMatrix();
          this.wheatMesh.setMatrixAt(wIdx++, d.matrix);
        }
      }
    }
    this.wheatMesh.count = wIdx;
    this.wheatMesh.instanceMatrix.needsUpdate = true;
  }
}
