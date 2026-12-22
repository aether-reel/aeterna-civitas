import {
  FACTION_COLORS,
  FOG_GRID_SIZE,
  HALF_WORLD,
  MAX_PROJECTILES,
  SPAWN_POINTS,
  WATER_LEVEL,
  WORLD_SIZE,
} from '../core/Config';
import { base64ToBytes, bytesToBase64 } from '../core/Base64';
import { clamp, dist2D, distSq2D, lerp, SeededRandom } from '../core/MathUtils';
import {
  Building,
  BuildingType,
  ChronicleEntry,
  CivFocus,
  EpochNumber,
  Faction,
  Projectile,
  ResourceKey,
  ResourceNode,
  ResourceNodeType,
  Unit,
  UnitType,
  VictoryState,
  Wildlife,
  WildlifeType,
} from '../core/Types';
import {
  BUILDING_DEFS,
  canAfford,
  emptyResourceBag,
  EPOCHS,
  formatYear,
  HUMAN_NAMES,
  refundResources,
  spendResources,
  TECH_DEFS,
  UNIT_DEFS,
} from '../data/CivilizationData';
import { NavigationGrid } from './Navigation';
import { SpatialGrid } from './SpatialGrid';
import { TerrainData } from './TerrainData';

export interface SimEvent {
  type:
    | 'chop'
    | 'mine'
    | 'build_complete'
    | 'arrow'
    | 'sword'
    | 'epoch'
    | 'tech'
    | 'birth'
    | 'raid'
    | 'hit_spark'
    | 'celebrate';
  x: number;
  y: number;
  z: number;
  factionId?: number;
}

/** Serializable, JSON-safe snapshot of the full simulation state. */
export interface WorldSnapshot {
  seed: number;
  simTime: number;
  currentYear: number;
  victory: VictoryState;
  sandboxContinue: boolean;
  nextId: number;
  fogTimer: number;
  rateTimer: number;
  rngState: number;
  factions: Array<Omit<Faction, 'researchedTechs'> & { researchedTechs: string[] }>;
  units: Unit[];
  buildings: Building[];
  nodes: ResourceNode[];
  wildlife: Wildlife[];
  chronicle: ChronicleEntry[];
  /** fogState (Uint8, 0..2) as base64 */
  fog: string;
  /** terrain.roadMask quantized to Uint8 (0..255) as base64 */
  roads: string;
}

export class WorldState {
  public readonly seed: number;
  public readonly rng: SeededRandom;
  public readonly terrain: TerrainData;
  public readonly nav: NavigationGrid;
  public readonly unitGrid = new SpatialGrid(64);
  public readonly nodeGrid = new SpatialGrid(48);

  public readonly factions: Faction[] = [];
  public readonly units: Unit[] = [];
  public readonly unitById = new Map<number, Unit>();
  public readonly buildings: Building[] = [];
  public readonly buildingById = new Map<number, Building>();
  public readonly nodes: ResourceNode[] = [];
  public readonly nodeById = new Map<number, ResourceNode>();
  public readonly wildlife: Wildlife[] = [];
  public readonly wildlifeById = new Map<number, Wildlife>();
  public readonly projectiles: Projectile[] = [];
  public readonly chronicle: ChronicleEntry[] = [];
  public readonly events: SimEvent[] = [];

  // Fog of War: 0 unexplored, 1 explored, 2 visible
  public readonly fogState = new Uint8Array(FOG_GRID_SIZE * FOG_GRID_SIZE);
  public readonly fogSmooth = new Float32Array(FOG_GRID_SIZE * FOG_GRID_SIZE);
  public readonly fogRgba = new Uint8Array(FOG_GRID_SIZE * FOG_GRID_SIZE * 4);
  public fogDirty = true;

  public simTime = 0;
  public currentYear = -12000;
  public victory: VictoryState = null;
  public sandboxContinue = false;
  public nodesDirty = true;

  private nextId = 1;
  private fogTimer = 0;
  private rateTimer = 0;
  private queryScratch: number[] = [];

  /** Rebuild a world from a saved snapshot (terrain regenerated from seed). */
  public static fromSnapshot(s: WorldSnapshot): WorldState {
    const world = new WorldState(s.seed, true);
    world.importSnapshot(s);
    return world;
  }

  constructor(seed = 2026, skipPopulation = false) {
    this.seed = seed;
    this.rng = new SeededRandom(seed);
    this.terrain = new TerrainData(seed);
    this.nav = new NavigationGrid(this.terrain);

    // Pre-allocate projectiles pool
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.projectiles.push({
        active: false,
        factionId: 0,
        x: 0,
        y: 0,
        z: 0,
        startX: 0,
        startY: 0,
        startZ: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        progress: 0,
        duration: 0.6,
        arcHeight: 3,
        damage: 10,
        targetUnitId: null,
        targetBuildingId: null,
        targetWildlifeId: null,
      });
    }

    if (skipPopulation) return;

    this.initFactions();
    this.generateResourcesAndWildlife();
    this.spawnInitialSettlements();
    this.updateFogOfWar();
    // Smooth initial fog immediately so frame 1 looks crisp
    for (let i = 0; i < this.fogState.length; i++) {
      const target = this.fogState[i] === 2 ? 1.0 : this.fogState[i] === 1 ? 0.56 : 0.08;
      this.fogSmooth[i] = target;
    }
    this.packFogTexture();

    this.addChronicle(
      'Die ersten Menschen des Nordlichts entzünden ihr Lagerfeuer in einer unberührten Welt.',
      'milestone',
      SPAWN_POINTS[0].x,
      SPAWN_POINTS[0].z
    );
  }

  private allocId(): number {
    return this.nextId++;
  }

  // ---- Persistence ----
  public exportSnapshot(): WorldSnapshot {
    const roads = new Uint8Array(this.terrain.roadMask.length);
    for (let i = 0; i < roads.length; i++) {
      roads[i] = Math.round(clamp(this.terrain.roadMask[i], 0, 1) * 255);
    }
    return {
      seed: this.seed,
      simTime: this.simTime,
      currentYear: this.currentYear,
      victory: this.victory,
      sandboxContinue: this.sandboxContinue,
      nextId: this.nextId,
      fogTimer: this.fogTimer,
      rateTimer: this.rateTimer,
      rngState: this.rng.getState(),
      factions: this.factions.map((f) => ({ ...f, researchedTechs: [...f.researchedTechs] })),
      units: this.units,
      buildings: this.buildings,
      nodes: this.nodes,
      wildlife: this.wildlife,
      chronicle: this.chronicle,
      fog: bytesToBase64(this.fogState),
      roads: bytesToBase64(roads),
    };
  }

  private importSnapshot(s: WorldSnapshot): void {
    this.simTime = s.simTime;
    this.currentYear = s.currentYear;
    this.victory = s.victory ?? null;
    this.sandboxContinue = !!s.sandboxContinue;
    this.nextId = s.nextId;
    this.fogTimer = s.fogTimer ?? 0;
    this.rateTimer = s.rateTimer ?? 0;
    this.rng.setState(s.rngState);

    this.factions.length = 0;
    for (const f of s.factions) {
      this.factions.push({ ...f, researchedTechs: new Set(f.researchedTechs) });
    }

    const fill = <T extends { id: number }>(arr: T[], map: Map<number, T>, src: T[]) => {
      arr.length = 0;
      map.clear();
      for (const item of src) {
        arr.push(item);
        map.set(item.id, item);
      }
    };
    fill(this.units, this.unitById, s.units);
    fill(this.buildings, this.buildingById, s.buildings);
    fill(this.nodes, this.nodeById, s.nodes);
    fill(this.wildlife, this.wildlifeById, s.wildlife);
    this.chronicle.length = 0;
    this.chronicle.push(...s.chronicle);

    // Derived state: navigation blockers, spatial grids, population
    for (const b of this.buildings) {
      if (b.type !== 'farm') this.nav.setFootprintBlocked(b.x, b.z, b.radius, true);
    }
    this.rebuildNodeGrid();
    this.nodesDirty = true;
    for (let f = 0; f < this.factions.length; f++) this.recomputePopStats(f);

    // Roads
    const roads = base64ToBytes(s.roads);
    if (roads.length === this.terrain.roadMask.length) {
      for (let i = 0; i < roads.length; i++) this.terrain.roadMask[i] = roads[i] / 255;
    }
    this.terrain.roadDirty = true;

    // Fog of War
    const fog = base64ToBytes(s.fog);
    if (fog.length === this.fogState.length) this.fogState.set(fog);
    this.updateFogOfWar();
    for (let i = 0; i < this.fogState.length; i++) {
      this.fogSmooth[i] = this.fogState[i] === 2 ? 1.0 : this.fogState[i] === 1 ? 0.56 : 0.08;
    }
    this.packFogTexture();
  }

  private initFactions(): void {
    for (let i = 0; i < 3; i++) {
      const cfg = FACTION_COLORS[i];
      const sp = SPAWN_POINTS[i];
      this.factions.push({
        id: i,
        name: cfg.name,
        colorHex: cfg.hex,
        colorCss: cfg.css,
        epoch: 1,
        resources: {
          food: i === 0 ? 220 : 180,
          wood: i === 0 ? 240 : 180,
          stone: i === 0 ? 110 : 90,
          ore: i === 0 ? 60 : 50,
          knowledge: i === 0 ? 30 : 20,
        },
        rates: emptyResourceBag(),
        rateAccum: emptyResourceBag(),
        researchedTechs: new Set<string>(),
        autoWork: true,
        focus: 'balanced',
        diplomacy: i === 0 ? 'allied' : i === 1 ? 'neutral' : 'peace',
        relationScore: i === 1 ? 42 : 68,
        tradeActive: false,
        prosperity: 78,
        growthProgress: 0.25,
        popCap: 0,
        population: 0,
        isAlive: true,
        wonderCountdown: null,
        spawnX: sp.x,
        spawnZ: sp.z,
        attackCooldown: 65 + i * 25,
        lastRaidedTime: -999,
      });
    }
  }

  private generateResourcesAndWildlife(): void {
    const rng = this.rng;

    // Guaranteed balanced starter clusters around every spawn point
    for (const sp of SPAWN_POINTS) {
      this.spawnCluster(sp.x - 14, sp.z - 8, 'tree', 12, 6.5);
      this.spawnCluster(sp.x + 15, sp.z + 7, 'tree', 10, 6.5);
      this.spawnCluster(sp.x + 12, sp.z - 9, 'berry', 5, 3.8);
      this.spawnCluster(sp.x - 11, sp.z + 12, 'stone', 4, 3.8);
      this.spawnCluster(sp.x + 16, sp.z - 2, 'ore', 3, 3.2);
      // Nearby deer herd for hunting
      for (let d = 0; d < 3; d++) {
        this.spawnWildlife('deer', sp.x + rng.range(-24, 24), sp.z + rng.range(-24, 24), true);
      }
    }

    // Lush global forests & groves across the continent
    const groveCenters = 28;
    for (let g = 0; g < groveCenters; g++) {
      const gx = rng.range(-98, 98);
      const gz = rng.range(-98, 98);
      if (!this.canPlaceWorldFeature(gx, gz, 19)) continue;
      this.spawnCluster(gx, gz, 'tree', rng.int(10, 22), rng.range(7, 13));
    }

    // Wild berry patches
    for (let i = 0; i < 16; i++) {
      const x = rng.range(-92, 92);
      const z = rng.range(-92, 92);
      if (!this.canPlaceWorldFeature(x, z, 20)) continue;
      this.spawnCluster(x, z, 'berry', rng.int(3, 5), 3.6);
    }

    // Stone & Ore veins on foothills
    for (let i = 0; i < 18; i++) {
      const x = rng.range(-96, 96);
      const z = rng.range(-96, 96);
      if (!this.canPlaceWorldFeature(x, z, 21)) continue;
      this.spawnCluster(x, z, i % 2 === 0 ? 'stone' : 'ore', rng.int(2, 4), 3.8);
    }

    // Wildlife herds (deer & territorial wolves)
    for (let i = 0; i < 18; i++) {
      const x = rng.range(-90, 90);
      const z = rng.range(-90, 90);
      if (this.terrain.getHeightAt(x, z) < WATER_LEVEL + 0.5) continue;
      if (this.terrain.getSlopeAt(x, z) > 0.55) continue;
      const nearSpawn = SPAWN_POINTS.some((sp) => dist2D(sp.x, sp.z, x, z) < 26);
      const type: WildlifeType = !nearSpawn && i % 4 === 0 ? 'wolf' : 'deer';
      this.spawnWildlife(type, x, z, false);
    }

    this.rebuildNodeGrid();
  }

  private canPlaceWorldFeature(x: number, z: number, spawnClearDist: number): boolean {
    if (this.terrain.getHeightAt(x, z) < WATER_LEVEL + 0.45) return false;
    if (this.terrain.getSlopeAt(x, z) > 0.55) return false;
    for (const sp of SPAWN_POINTS) {
      if (dist2D(x, z, sp.x, sp.z) < spawnClearDist) return false;
    }
    return true;
  }

  private spawnCluster(cx: number, cz: number, type: ResourceNodeType, count: number, spread: number): void {
    const rng = this.rng;
    for (let i = 0; i < count; i++) {
      const angle = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(rng.next()) * spread;
      const x = cx + Math.cos(angle) * r;
      const z = cz + Math.sin(angle) * r;
      const y = this.terrain.getHeightAt(x, z);
      if (y < WATER_LEVEL + 0.35 || this.terrain.getSlopeAt(x, z) > 0.62) continue;

      // Avoid tight overlap with existing nodes
      let tooClose = false;
      const minSpacing = type === 'tree' ? 2.1 : 2.3;
      for (let j = this.nodes.length - 1; j >= Math.max(0, this.nodes.length - 60); j--) {
        if (distSq2D(x, z, this.nodes[j].x, this.nodes[j].z) < minSpacing * minSpacing) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const maxAmount =
        type === 'tree' ? 140 : type === 'berry' ? 130 : type === 'stone' ? 320 : 280;
      const node: ResourceNode = {
        id: this.allocId(),
        type,
        x,
        y,
        z,
        rotation: rng.range(0, Math.PI * 2),
        scale: type === 'tree' ? rng.range(0.82, 1.32) : rng.range(0.85, 1.2),
        variant: rng.int(0, 1),
        amount: maxAmount,
        maxAmount,
        depleted: false,
        fallProgress: 0,
        regrowTimer: 0,
      };
      this.nodes.push(node);
      this.nodeById.set(node.id, node);
    }
  }

  public rebuildNodeGrid(): void {
    this.nodeGrid.clear();
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.depleted) this.nodeGrid.insert(n.id, n.x, n.z);
    }
  }

  private spawnWildlife(type: WildlifeType, x: number, z: number, nearSpawn: boolean): void {
    const y = this.terrain.getHeightAt(x, z);
    if (y < WATER_LEVEL + 0.35) return;
    const isWolf = type === 'wolf' && !nearSpawn;
    const w: Wildlife = {
      id: this.allocId(),
      type: isWolf ? 'wolf' : 'deer',
      x,
      y,
      z,
      rotation: this.rng.range(0, Math.PI * 2),
      hp: isWolf ? 60 : 40,
      maxHp: isWolf ? 60 : 40,
      homeX: x,
      homeZ: z,
      targetX: x,
      targetZ: z,
      wanderTimer: this.rng.range(1, 5),
      attackTimer: 0,
      animPhase: this.rng.range(0, Math.PI * 2),
      foodAmount: isWolf ? 55 : 95,
      alive: true,
      respawnTimer: 0,
      hitFlash: 0,
    };
    this.wildlife.push(w);
    this.wildlifeById.set(w.id, w);
  }

  private spawnInitialSettlements(): void {
    for (let f = 0; f < this.factions.length; f++) {
      const sp = SPAWN_POINTS[f];
      const tc = this.createBuilding('town_center', f, sp.x, sp.z, true);
      tc.rallyX = sp.x + (f === 0 ? 7 : -7);
      tc.rallyZ = sp.z + (f === 0 ? -7 : 7);

      // Starter house nearby
      const house = this.createBuilding('house', f, sp.x - 9, sp.z - 6, true);
      this.terrain.stampRoadSegment(tc.x, tc.z, house.x, house.z, 2.2);

      // Starter villagers + 1 scout
      const count = f === 0 ? 5 : 4;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + 0.4;
        const u = this.spawnUnit('villager', f, sp.x + Math.cos(angle) * 6.5, sp.z + Math.sin(angle) * 6.5);
        // Send initial villagers smoothly to work so the settlement immediately bustles!
        if (i < 2) {
          const berry = this.findNearestNode(u.x, u.z, 'berry', 40);
          if (berry) this.commandGather(u, berry);
        } else if (i < 4) {
          const tree = this.findNearestNode(u.x, u.z, 'tree', 40);
          if (tree) this.commandGather(u, tree);
        } else {
          const stone = this.findNearestNode(u.x, u.z, 'stone', 45);
          if (stone) this.commandGather(u, stone);
        }
      }

      this.spawnUnit('scout', f, sp.x + 8.2, sp.z - 4.0);
      if (f === 0) {
        this.spawnUnit('spearman', f, sp.x + 6.5, sp.z + 5.5);
      }
      this.recomputePopStats(f);
    }
  }

  public addChronicle(
    text: string,
    kind: ChronicleEntry['kind'],
    x?: number,
    z?: number
  ): void {
    this.chronicle.unshift({
      id: this.allocId(),
      yearText: formatYear(this.currentYear),
      text,
      kind,
      x,
      z,
      time: this.simTime,
    });
    if (this.chronicle.length > 24) this.chronicle.length = 24;
  }

  public createBuilding(
    type: BuildingType,
    factionId: number,
    x: number,
    z: number,
    instant = false
  ): Building {
    const def = BUILDING_DEFS[type];
    const faction = this.factions[factionId];
    const hpBonus = faction.researchedTechs.has('masonry') ? 1.4 : 1.0;
    const maxHp = Math.round(def.maxHp * hpBonus);
    const y = this.terrain.getHeightAt(x, z);

    const b: Building = {
      id: this.allocId(),
      type,
      factionId,
      x,
      y,
      z,
      rotation: 0,
      hp: instant ? maxHp : Math.round(maxHp * 0.2),
      maxHp,
      radius: def.radius,
      progress: instant ? 1 : 0.08,
      isComplete: instant,
      queue: [],
      rallyX: x + def.radius + 3,
      rallyZ: z + def.radius + 2,
      attackTimer: 0,
      farmGrowth: type === 'farm' && instant ? 0.85 : 0.15,
      epochBuilt: faction.epoch,
      farmerIds: [],
      flashTimer: 0,
    };

    this.buildings.push(b);
    this.buildingById.set(b.id, b);

    // Block navigation (farms are walkable!)
    if (type !== 'farm') {
      this.nav.setFootprintBlocked(x, z, def.radius, true);
    }

    // Stamp cobblestone path connecting to nearest own building
    this.terrain.stampRoadDisc(x, z, def.radius + 1.8, 0.72);
    const nearestTC = this.findNearestBuilding(x, z, factionId, 'town_center', true);
    if (nearestTC && nearestTC.id !== b.id && dist2D(x, z, nearestTC.x, nearestTC.z) < 42) {
      this.terrain.stampRoadSegment(x, z, nearestTC.x, nearestTC.z, 2.0);
    }

    // Clear trees directly overlapping new construction footprint
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.depleted && dist2D(n.x, n.z, x, z) < def.radius + 1.2) {
        n.depleted = true;
        n.fallProgress = 1;
        n.regrowTimer = 9999;
        this.nodesDirty = true;
      }
    }

    this.recomputePopStats(factionId);
    return b;
  }

  public spawnUnit(type: UnitType, factionId: number, x: number, z: number): Unit {
    const def = UNIT_DEFS[type];
    const faction = this.factions[factionId];
    const pos = this.nav.findNearestWalkable(x, z);
    const bonusHp = type === 'villager' && faction.researchedTechs.has('loom') ? 25 : 0;
    const maxHp = def.maxHp + bonusHp;
    const name = HUMAN_NAMES[this.rng.int(0, HUMAN_NAMES.length - 1)];

    const u: Unit = {
      id: this.allocId(),
      name,
      type,
      factionId,
      x: pos.x,
      y: this.terrain.getHeightAt(pos.x, pos.z),
      z: pos.z,
      vx: 0,
      vz: 0,
      rotation: this.rng.range(0, Math.PI * 2),
      hp: maxHp,
      maxHp,
      hunger: this.rng.range(84, 100),
      morale: faction.prosperity,
      order: 'idle',
      path: [],
      pathIndex: 0,
      targetNodeId: null,
      targetBuildingId: null,
      targetUnitId: null,
      targetWildlifeId: null,
      carryType: null,
      carryAmount: 0,
      animPhase: this.rng.range(0, Math.PI * 2),
      actionTimer: 0,
      attackTimer: 0,
      healTimer: 0,
      idleTime: 0,
      repathTimer: 0,
      hitFlash: 0,
      autoAssigned: false,
    };

    this.units.push(u);
    this.unitById.set(u.id, u);
    this.recomputePopStats(factionId);
    return u;
  }

  public recomputePopStats(factionId: number): void {
    const f = this.factions[factionId];
    let pop = 0;
    for (let i = 0; i < this.units.length; i++) {
      if (this.units[i].factionId === factionId) pop++;
    }
    let cap = 0;
    let hasTC = false;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.factionId === factionId && b.isComplete) {
        cap += BUILDING_DEFS[b.type].popBonus;
        if (b.type === 'town_center') hasTC = true;
      }
    }
    f.population = pop;
    f.popCap = Math.min(180, cap);
    f.isAlive = hasTC || pop > 0;
  }

  public canPlaceBuilding(type: BuildingType, factionId: number, x: number, z: number): boolean {
    const def = BUILDING_DEFS[type];
    const faction = this.factions[factionId];
    if (faction.epoch < def.minEpoch) return false;
    if (!this.terrain.isBuildable(x, z, def.radius)) return false;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const minD = b.radius + def.radius + 1.0;
      if (distSq2D(x, z, b.x, b.z) < minD * minD) return false;
    }

    // Must be within 56m of an existing faction building
    let nearOwn = false;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.factionId === factionId && dist2D(x, z, b.x, b.z) < 62) {
        nearOwn = true;
        break;
      }
    }
    return nearOwn;
  }

  public placeBuildingOrder(
    type: BuildingType,
    factionId: number,
    x: number,
    z: number,
    preferredUnitIds: number[] = []
  ): Building | null {
    const def = BUILDING_DEFS[type];
    const f = this.factions[factionId];
    if (!canAfford(f.resources, def.cost)) return null;
    if (!this.canPlaceBuilding(type, factionId, x, z)) return null;

    spendResources(f.resources, def.cost);
    const b = this.createBuilding(type, factionId, x, z, false);

    // Assign selected villagers (or nearest idle/working villager automatically!)
    let assigned = 0;
    for (const id of preferredUnitIds) {
      const u = this.unitById.get(id);
      if (u && u.factionId === factionId && u.type === 'villager') {
        this.commandBuild(u, b);
        assigned++;
      }
    }
    if (assigned === 0) {
      const builder = this.findBestVillagerForTask(factionId, x, z);
      if (builder) this.commandBuild(builder, b);
    }

    return b;
  }

  public queueUnitTraining(buildingId: number, unitType: UnitType): boolean {
    const b = this.buildingById.get(buildingId);
    if (!b || !b.isComplete) return false;
    if (b.queue.length >= 6) return false;
    const bDef = BUILDING_DEFS[b.type];
    if (!bDef.trains?.includes(unitType)) return false;

    const uDef = UNIT_DEFS[unitType];
    const f = this.factions[b.factionId];
    if (f.epoch < uDef.minEpoch) return false;
    if (f.population >= f.popCap) return false;
    if (!canAfford(f.resources, uDef.cost)) return false;

    spendResources(f.resources, uDef.cost);
    b.queue.push({
      kind: 'unit',
      id: unitType,
      progress: 0,
      duration: uDef.trainTime,
    });
    return true;
  }

  public queueTechResearch(buildingId: number, techId: string): boolean {
    const b = this.buildingById.get(buildingId);
    if (!b || !b.isComplete) return false;
    const tech = TECH_DEFS.find((t) => t.id === techId);
    if (!tech || tech.building !== b.type) return false;
    const f = this.factions[b.factionId];
    if (f.epoch < tech.epoch || f.researchedTechs.has(techId)) return false;
    if (this.isTechQueued(b.factionId, techId)) return false;
    if (!canAfford(f.resources, tech.cost)) return false;

    spendResources(f.resources, tech.cost);
    b.queue.push({
      kind: 'tech',
      id: techId,
      progress: 0,
      duration: tech.researchTime,
    });
    return true;
  }

  public isTechQueued(factionId: number, techId: string): boolean {
    for (const b of this.buildings) {
      if (b.factionId === factionId) {
        if (b.queue.some((q) => q.kind === 'tech' && q.id === techId)) return true;
      }
    }
    return false;
  }

  public isEpochQueued(factionId: number): { active: boolean; progress: number } {
    for (const b of this.buildings) {
      if (b.factionId === factionId) {
        const item = b.queue.find((q) => q.kind === 'epoch');
        if (item) return { active: true, progress: item.progress / item.duration };
      }
    }
    return { active: false, progress: 0 };
  }

  public startEpochAdvance(factionId: number): boolean {
    const f = this.factions[factionId];
    if (f.epoch >= 5) return false;
    if (this.isEpochQueued(factionId).active) return false;

    const nextEpoch = (f.epoch + 1) as EpochNumber;
    const def = EPOCHS[nextEpoch];
    if (!canAfford(f.resources, def.advanceCost)) return false;

    const tc = this.buildings.find(
      (b) => b.factionId === factionId && b.type === 'town_center' && b.isComplete
    );
    if (!tc) return false;

    spendResources(f.resources, def.advanceCost);
    tc.queue.push({
      kind: 'epoch',
      id: String(nextEpoch),
      progress: 0,
      duration: def.advanceTime,
    });
    return true;
  }

  public tradeAtMarket(factionId: number, sell: ResourceKey, buy: ResourceKey): boolean {
    const f = this.factions[factionId];
    const hasMarket = this.buildings.some(
      (b) => b.factionId === factionId && b.type === 'market' && b.isComplete
    );
    if (!hasMarket || sell === buy) return false;
    if (f.resources[sell] < 100) return false;
    f.resources[sell] -= 100;
    f.resources[buy] += 75;
    return true;
  }

  public sendDiplomaticGift(targetFactionId: number): boolean {
    const player = this.factions[0];
    const target = this.factions[targetFactionId];
    if (!target || targetFactionId === 0 || !target.isAlive) return false;
    if (player.resources.food < 100 && player.resources.ore < 60) return false;
    if (player.resources.food >= 100) {
      player.resources.food -= 100;
      target.resources.food += 100;
    } else {
      player.resources.ore -= 60;
      target.resources.ore += 60;
    }
    target.relationScore = clamp(target.relationScore + 22, 0, 100);
    if (target.diplomacy === 'war' && target.relationScore >= 50) {
      target.diplomacy = 'peace';
      this.addChronicle(`Friedensvertrag mit ${target.name} geschlossen!`, 'diplomacy');
    } else if (target.relationScore >= 82 && target.diplomacy !== 'allied') {
      target.diplomacy = 'allied';
      this.addChronicle(`Ewiges Bündnis mit ${target.name}!`, 'diplomacy');
    } else {
      this.addChronicle(`Geschenk an ${target.name} überreicht (+22 Ansehen).`, 'diplomacy');
    }
    return true;
  }

  public toggleDiplomacyTrade(targetFactionId: number): void {
    const target = this.factions[targetFactionId];
    if (!target || target.diplomacy === 'war') return;
    target.tradeActive = !target.tradeActive;
    if (target.tradeActive) {
      this.addChronicle(`Handelsroute mit ${target.name} eröffnet.`, 'diplomacy');
    }
  }

  public declareWar(targetFactionId: number): void {
    const target = this.factions[targetFactionId];
    if (!target || targetFactionId === 0) return;
    target.diplomacy = 'war';
    target.tradeActive = false;
    target.relationScore = Math.min(target.relationScore, 15);
    this.addChronicle(`Krieg gegen ${target.name} erklärt!`, 'combat', target.spawnX, target.spawnZ);
    this.events.push({ type: 'raid', x: target.spawnX, y: 3, z: target.spawnZ, factionId: targetFactionId });
  }

  public isHostile(a: number, b: number): boolean {
    if (a === b) return false;
    if (a === 0 && b > 0) return this.factions[b].diplomacy === 'war';
    if (b === 0 && a > 0) return this.factions[a].diplomacy === 'war';
    return false; // AI tribes focus on player when at war
  }

  // ---- Unit Orders ----
  public clearUnitTask(u: Unit): void {
    u.targetNodeId = null;
    u.targetBuildingId = null;
    u.targetUnitId = null;
    u.targetWildlifeId = null;
    u.autoAssigned = false;
  }

  public commandMove(u: Unit, x: number, z: number): void {
    this.clearUnitTask(u);
    u.order = 'move';
    u.path = this.nav.findPath(u.x, u.z, x, z);
    u.pathIndex = 0;
  }

  public commandGather(u: Unit, node: ResourceNode, auto = false): void {
    if (u.type !== 'villager') {
      this.commandMove(u, node.x, node.z);
      return;
    }
    this.clearUnitTask(u);
    u.autoAssigned = auto;
    u.targetNodeId = node.id;
    u.order = 'gather';
    u.path = this.nav.findPath(u.x, u.z, node.x, node.z);
    u.pathIndex = 0;
  }

  public commandBuild(u: Unit, b: Building, auto = false): void {
    if (u.type !== 'villager') {
      this.commandMove(u, b.x, b.z);
      return;
    }
    this.clearUnitTask(u);
    u.autoAssigned = auto;
    u.targetBuildingId = b.id;
    u.order = b.isComplete ? (b.type === 'farm' ? 'farm' : 'move') : 'build';
    u.path = this.nav.findPath(u.x, u.z, b.x, b.z);
    u.pathIndex = 0;
  }

  public commandResearch(u: Unit, shrine: Building, auto = false): void {
    this.clearUnitTask(u);
    u.autoAssigned = auto;
    u.targetBuildingId = shrine.id;
    u.order = 'research';
    u.path = this.nav.findPath(u.x, u.z, shrine.x, shrine.z);
    u.pathIndex = 0;
  }

  public commandHunt(u: Unit, w: Wildlife): void {
    this.clearUnitTask(u);
    u.targetWildlifeId = w.id;
    u.order = 'hunt';
    u.path = this.nav.findPath(u.x, u.z, w.x, w.z);
    u.pathIndex = 0;
  }

  public commandAttackUnit(u: Unit, target: Unit): void {
    this.clearUnitTask(u);
    u.targetUnitId = target.id;
    u.order = 'attack';
    u.path = this.nav.findPath(u.x, u.z, target.x, target.z);
    u.pathIndex = 0;
  }

  public commandAttackBuilding(u: Unit, target: Building): void {
    this.clearUnitTask(u);
    u.targetBuildingId = target.id;
    u.order = 'attack';
    u.path = this.nav.findPath(u.x, u.z, target.x, target.z);
    u.pathIndex = 0;
  }

  public setCivFocus(factionId: number, focus: CivFocus): void {
    this.factions[factionId].focus = focus;
  }

  // ---- Main Simulation Step ----
  public step(dt: number): void {
    if (dt <= 0) return;
    this.simTime += dt;
    this.events.length = 0;

    // Gradual humanity era year progression
    const playerEpoch = this.factions[0].epoch;
    const targetYear = EPOCHS[playerEpoch].yearTarget;
    if (this.currentYear < targetYear) {
      this.currentYear += Math.max(4, (targetYear - this.currentYear) * 0.04) * dt;
    } else {
      this.currentYear += dt * (playerEpoch >= 5 ? 2.5 : 1.2);
    }

    // Rebuild unit spatial grid once per step
    this.unitGrid.clear();
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      this.unitGrid.insert(u.id, u.x, u.z);
    }

    this.updateResourceNodes(dt);
    this.updateFactionsHumanity(dt);
    this.updateBuildings(dt);
    this.updateUnits(dt);
    this.updateWildlife(dt);
    this.updateProjectiles(dt);
    this.cleanupDeadEntities();

    // Refresh smoothed Fog of War (~8 Hz)
    this.fogTimer += dt;
    if (this.fogTimer >= 0.12) {
      this.fogTimer = 0;
      this.updateFogOfWar();
    }
    this.smoothFog(dt);

    // Update net resource rates (~1 Hz)
    this.rateTimer += dt;
    if (this.rateTimer >= 1.0) {
      const inv = 60 / this.rateTimer;
      this.rateTimer = 0;
      for (const f of this.factions) {
        for (const k of ['food', 'wood', 'stone', 'ore', 'knowledge'] as ResourceKey[]) {
          f.rates[k] = lerp(f.rates[k], f.rateAccum[k] * inv, 0.35);
          f.rateAccum[k] = 0;
        }
      }
    }

    this.checkVictoryConditions(dt);
  }

  private addResource(faction: Faction, key: ResourceKey, amount: number): void {
    faction.resources[key] += amount;
    faction.rateAccum[key] += amount;
  }

  private updateResourceNodes(dt: number): void {
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.depleted) {
        if (n.type === 'tree' && n.regrowTimer < 5000) {
          if (n.fallProgress < 1) {
            n.fallProgress = Math.min(1, n.fallProgress + dt * 1.4);
            this.nodesDirty = true;
          }
          n.regrowTimer += dt;
          if (n.regrowTimer >= 95) {
            n.depleted = false;
            n.amount = n.maxAmount;
            n.fallProgress = 0;
            n.regrowTimer = 0;
            this.nodeGrid.insert(n.id, n.x, n.z);
            this.nodesDirty = true;
          }
        }
      }
    }
  }

  private updateFactionsHumanity(dt: number): void {
    for (const f of this.factions) {
      if (!f.isAlive) continue;

      // Food consumption trickle (humanity survival need)
      const foodNeed = f.population * 0.042 * dt;
      let wellFed = true;
      if (f.resources.food >= foodNeed) {
        f.resources.food -= foodNeed;
        f.rateAccum.food -= foodNeed;
      } else {
        f.resources.food = 0;
        wellFed = false;
      }

      // Passive knowledge, trade & market income
      const shrineCount = this.buildings.filter(
        (b) => b.factionId === f.id && b.type === 'shrine' && b.isComplete
      ).length;
      const knowledgeMult = f.researchedTechs.has('writing') ? 1.35 : 1.0;
      if (shrineCount > 0) {
        this.addResource(f, 'knowledge', shrineCount * 0.55 * knowledgeMult * dt);
      }

      const marketCount = this.buildings.filter(
        (b) => b.factionId === f.id && b.type === 'market' && b.isComplete
      ).length;
      if (marketCount > 0 && f.researchedTechs.has('long_trade')) {
        this.addResource(f, 'food', marketCount * 0.7 * dt);
        this.addResource(f, 'ore', marketCount * 0.35 * dt);
        this.addResource(f, 'knowledge', marketCount * 0.3 * dt);
      }

      if (f.id === 0) {
        for (let ai = 1; ai < this.factions.length; ai++) {
          if (this.factions[ai].tradeActive && this.factions[ai].isAlive) {
            this.addResource(f, 'food', 0.45 * dt);
            this.addResource(f, 'knowledge', 0.35 * dt);
            this.addResource(this.factions[ai], 'food', 0.45 * dt);
          }
        }
      }

      // Prosperity / Morale calculation
      const housingRatio = f.popCap > 0 ? clamp((f.popCap - f.population) / 6 + 0.65, 0, 1) : 0.3;
      const foodBonus = wellFed ? 1 : 0;
      const marketBonus = Math.min(1, marketCount * 0.5);
      const targetProsperity = clamp(
        25 + foodBonus * 40 + housingRatio * 20 + marketBonus * 10 + (f.epoch - 1) * 3,
        15,
        100
      );
      f.prosperity = lerp(f.prosperity, targetProsperity, dt * 0.25);

      // Natural citizen births when Prosperity > 60% and housing available
      if (f.prosperity > 60 && f.population < f.popCap && f.resources.food > 80) {
        const rate = ((f.prosperity - 55) / 100) * 0.055;
        f.growthProgress += rate * dt;
        if (f.growthProgress >= 1) {
          f.growthProgress = 0;
          const home = this.buildings.find(
            (b) => b.factionId === f.id && b.isComplete && (b.type === 'town_center' || b.type === 'house')
          );
          if (home) {
            const baby = this.spawnUnit('villager', f.id, home.x + home.radius + 1.5, home.z + 1);
            this.events.push({ type: 'birth', x: baby.x, y: baby.y + 1, z: baby.z, factionId: f.id });
            if (f.id === 0) {
              this.addChronicle(`Neues Leben: ${baby.name} wurde in der Siedlung geboren.`, 'birth', baby.x, baby.z);
            }
          }
        }
      }
    }
  }

  private updateBuildings(dt: number): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.flashTimer > 0) b.flashTimer = Math.max(0, b.flashTimer - dt * 3);
      if (!b.isComplete) continue;

      const f = this.factions[b.factionId];
      const def = BUILDING_DEFS[b.type];

      if (b.type === 'farm') {
        b.farmGrowth = Math.min(1, b.farmGrowth + dt * 0.045);
      }

      // Production / Research queue
      if (b.queue.length > 0) {
        const item = b.queue[0];
        const speedBoost = f.researchedTechs.has('humanism') ? 1.2 : 1.0;
        item.progress += dt * speedBoost;
        if (item.progress >= item.duration) {
          b.queue.shift();
          if (item.kind === 'unit') {
            if (f.population < f.popCap) {
              const u = this.spawnUnit(item.id as UnitType, b.factionId, b.x + b.radius + 1.4, b.z + 0.5);
              this.commandMove(u, b.rallyX, b.rallyZ);
            } else {
              refundResources(f.resources, UNIT_DEFS[item.id as UnitType].cost, 1);
            }
          } else if (item.kind === 'tech') {
            f.researchedTechs.add(item.id);
            const tech = TECH_DEFS.find((t) => t.id === item.id);
            if (tech) {
              // Apply instant upgrades to existing units/buildings
              if (tech.id === 'loom') {
                for (const u of this.units) {
                  if (u.factionId === f.id && u.type === 'villager') {
                    u.maxHp += 25;
                    u.hp += 25;
                  }
                }
              } else if (tech.id === 'masonry') {
                for (const ob of this.buildings) {
                  if (ob.factionId === f.id) {
                    const add = Math.round(BUILDING_DEFS[ob.type].maxHp * 0.4);
                    ob.maxHp += add;
                    ob.hp += add;
                  }
                }
              }
              if (f.id === 0) {
                this.addChronicle(`Technologie erforscht: ${tech.name}!`, 'tech', b.x, b.z);
                this.events.push({ type: 'tech', x: b.x, y: b.y + 3, z: b.z, factionId: 0 });
              }
            }
          } else if (item.kind === 'epoch') {
            const newEp = Number(item.id) as EpochNumber;
            f.epoch = newEp;
            this.events.push({ type: 'celebrate', x: b.x, y: b.y + 4, z: b.z, factionId: f.id });
            if (f.id === 0) {
              this.addChronicle(
                `Neues Zeitalter erreicht: ${EPOCHS[newEp].name}!`,
                'epoch',
                b.x,
                b.z
              );
              this.events.push({ type: 'epoch', x: b.x, y: b.y + 4, z: b.z, factionId: 0 });
            }
          }
        }
      }

      // Defensive arrow firing (Town Center & Watchtower)
      if (def.attackDamage && def.attackRange && def.attackCooldown) {
        b.attackTimer -= dt;
        if (b.attackTimer <= 0) {
          const enemy = this.findNearestEnemyUnit(b.x, b.z, b.factionId, def.attackRange);
          const wolf =
            !enemy && b.factionId === 0 ? this.findNearestWolf(b.x, b.z, def.attackRange * 0.85) : null;
          if (enemy) {
            const dmg = def.attackDamage + (f.researchedTechs.has('masonry') ? 6 : 0);
            this.spawnProjectile(b.factionId, b.x, b.y + 5.2, b.z, enemy.x, enemy.y + 1.0, enemy.z, dmg, enemy.id, null, null);
            b.attackTimer = def.attackCooldown;
          } else if (wolf) {
            this.spawnProjectile(b.factionId, b.x, b.y + 5.2, b.z, wolf.x, wolf.y + 0.6, wolf.z, def.attackDamage, null, null, wolf.id);
            b.attackTimer = def.attackCooldown;
          }
        }
      }
    }
  }

  private updateUnits(dt: number): void {
    const query = this.queryScratch;

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.hp <= 0) continue;

      const f = this.factions[u.factionId];
      const def = UNIT_DEFS[u.type];
      if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt * 3.5);
      if (u.attackTimer > 0) u.attackTimer -= dt;
      if (u.repathTimer > 0) u.repathTimer -= dt;

      // Subtle hunger / morale sync
      u.morale = lerp(u.morale, f.prosperity, dt * 0.3);
      u.hunger = f.resources.food > 5 ? Math.min(100, u.hunger + dt * 1.2) : Math.max(20, u.hunger - dt * 0.8);

      // Scholar passive healing aura
      if (def.isHealer) {
        u.healTimer -= dt;
        if (u.healTimer <= 0) {
          u.healTimer = 1.6;
          this.unitGrid.queryRadius(u.x, u.z, 10, query);
          for (let q = 0; q < query.length; q++) {
            const ally = this.unitById.get(query[q]);
            if (ally && ally.factionId === u.factionId && ally.hp > 0 && ally.hp < ally.maxHp) {
              ally.hp = Math.min(ally.maxHp, ally.hp + 9);
              this.events.push({ type: 'hit_spark', x: ally.x, y: ally.y + 1.4, z: ally.z, factionId: u.factionId });
              break;
            }
          }
        }
      }

      // Auto-defend for idle military units
      if (u.order === 'idle' && u.type !== 'villager' && u.type !== 'scholar') {
        const threat = this.findNearestEnemyUnit(u.x, u.z, u.factionId, 16);
        if (threat) {
          this.commandAttackUnit(u, threat);
        } else if (u.type !== 'scout') {
          const wolf = this.findNearestWolf(u.x, u.z, 11);
          if (wolf) this.commandHunt(u, wolf);
        }
      }

      // Autonomous Humanity Work (Freier Wille) for idle villagers & scholars
      if (u.order === 'idle') {
        u.idleTime += dt;
        if (f.autoWork && u.idleTime > 2.4) {
          u.idleTime = 0;
          this.assignAutonomousTask(u);
        }
      } else {
        u.idleTime = 0;
      }

      const workBoost =
        (f.researchedTechs.has('fire_mastery') ? 1.15 : 1.0) *
        (f.researchedTechs.has('humanism') ? 1.2 : 1.0);

      let moving = false;

      switch (u.order) {
        case 'move': {
          moving = this.followPath(u, def.speed, dt);
          if (!moving) u.order = 'idle';
          break;
        }

        case 'gather': {
          const node = u.targetNodeId ? this.nodeById.get(u.targetNodeId) : undefined;
          if (!node || node.depleted) {
            const kind = node ? node.type : 'tree';
            const next = this.findNearestNode(u.x, u.z, kind, 36);
            if (next) {
              this.commandGather(u, next, u.autoAssigned);
            } else {
              u.order = 'idle';
            }
            break;
          }
          const d = dist2D(u.x, u.z, node.x, node.z);
          if (d > 2.2) {
            moving = this.followPath(u, def.speed, dt);
            if (!moving && u.repathTimer <= 0) {
              u.path = this.nav.findPath(u.x, u.z, node.x, node.z);
              u.pathIndex = 0;
              u.repathTimer = 1.0;
            }
          } else {
            u.rotation = Math.atan2(node.x - u.x, node.z - u.z);
            u.animPhase += dt * 7.5;
            u.actionTimer += dt * workBoost;
            const gatherMult =
              node.type === 'tree' && f.researchedTechs.has('forestry') ? 1.25 : 1.0;
            if (u.actionTimer >= 0.9 / gatherMult) {
              u.actionTimer = 0;
              const take = Math.min(4, node.amount);
              node.amount -= take;
              const rKey: ResourceKey =
                node.type === 'tree' ? 'wood' : node.type === 'berry' ? 'food' : node.type === 'stone' ? 'stone' : 'ore';
              u.carryType = rKey;
              u.carryAmount += take;

              if (node.type === 'tree') {
                this.events.push({ type: 'chop', x: node.x, y: node.y + 1.4, z: node.z });
              } else if (node.type === 'stone' || node.type === 'ore') {
                this.events.push({ type: 'mine', x: node.x, y: node.y + 1.0, z: node.z });
              }

              if (node.amount <= 0) {
                node.depleted = true;
                node.regrowTimer = 0;
                this.nodesDirty = true;
              }
              if (u.carryAmount >= def.carryCapacity || node.depleted) {
                const dropoff = this.findNearestDropoff(u.x, u.z, u.factionId);
                if (dropoff) {
                  u.order = 'return_resource';
                  u.targetBuildingId = dropoff.id;
                  u.path = this.nav.findPath(u.x, u.z, dropoff.x, dropoff.z);
                  u.pathIndex = 0;
                }
              }
            }
          }
          break;
        }

        case 'return_resource': {
          const drop = u.targetBuildingId ? this.buildingById.get(u.targetBuildingId) : this.findNearestDropoff(u.x, u.z, u.factionId);
          if (!drop) {
            if (u.carryType && u.carryAmount > 0) {
              this.addResource(f, u.carryType, u.carryAmount);
              u.carryAmount = 0;
            }
            u.order = 'idle';
            break;
          }
          const d = dist2D(u.x, u.z, drop.x, drop.z);
          if (d > drop.radius + 2.2) {
            moving = this.followPath(u, def.speed, dt);
          } else {
            if (u.carryType && u.carryAmount > 0) {
              this.addResource(f, u.carryType, u.carryAmount);
              u.carryAmount = 0;
            }
            const node = u.targetNodeId ? this.nodeById.get(u.targetNodeId) : undefined;
            if (node && !node.depleted) {
              u.order = 'gather';
              u.path = this.nav.findPath(u.x, u.z, node.x, node.z);
              u.pathIndex = 0;
            } else {
              const prevType = u.carryType === 'wood' ? 'tree' : u.carryType === 'stone' ? 'stone' : u.carryType === 'ore' ? 'ore' : 'berry';
              const next = this.findNearestNode(u.x, u.z, prevType, 36);
              if (next) this.commandGather(u, next, u.autoAssigned);
              else u.order = 'idle';
            }
          }
          break;
        }

        case 'build': {
          const b = u.targetBuildingId ? this.buildingById.get(u.targetBuildingId) : undefined;
          if (!b) {
            u.order = 'idle';
            break;
          }
          if (b.isComplete && b.hp >= b.maxHp) {
            if (b.type === 'farm') {
              u.order = 'farm';
            } else {
              u.order = 'idle';
            }
            break;
          }
          const d = dist2D(u.x, u.z, b.x, b.z);
          if (d > b.radius + 2.4) {
            moving = this.followPath(u, def.speed, dt);
          } else {
            u.rotation = Math.atan2(b.x - u.x, b.z - u.z);
            u.animPhase += dt * 7.5;
            const buildDef = BUILDING_DEFS[b.type];
            const rate = (1 / buildDef.buildTime) * workBoost * (b.type === 'wonder' && f.researchedTechs.has('humanism') ? 1.5 : 1.0);
            if (!b.isComplete) {
              b.progress = Math.min(1, b.progress + rate * dt);
              b.hp = Math.min(b.maxHp, b.hp + b.maxHp * rate * dt * 0.85);
              if (b.progress >= 1) {
                b.isComplete = true;
                b.hp = b.maxHp;
                this.recomputePopStats(b.factionId);
                this.events.push({ type: 'build_complete', x: b.x, y: b.y + 2, z: b.z, factionId: b.factionId });
                if (b.factionId === 0) {
                  this.addChronicle(`${buildDef.name} fertiggestellt!`, 'build', b.x, b.z);
                }
                if (b.type === 'wonder') {
                  f.wonderCountdown = 30;
                  this.addChronicle(
                    `${f.name} hat das Monument der Menschheit vollendet!`,
                    'milestone',
                    b.x,
                    b.z
                  );
                  this.events.push({ type: 'celebrate', x: b.x, y: b.y + 6, z: b.z, factionId: b.factionId });
                }
              }
            } else {
              b.hp = Math.min(b.maxHp, b.hp + 25 * dt);
            }
          }
          break;
        }

        case 'farm': {
          const b = u.targetBuildingId ? this.buildingById.get(u.targetBuildingId) : undefined;
          if (!b || !b.isComplete || b.type !== 'farm') {
            u.order = 'idle';
            break;
          }
          const d = dist2D(u.x, u.z, b.x, b.z);
          if (d > b.radius + 1.0) {
            moving = this.followPath(u, def.speed, dt);
          } else {
            u.animPhase += dt * 5.5;
            const farmMult = (f.researchedTechs.has('irrigation') ? 1.3 : 1.0) * workBoost;
            this.addResource(f, 'food', 2.4 * farmMult * dt);
            u.carryType = 'food';
            b.farmGrowth = Math.max(0.45, Math.min(1, b.farmGrowth + dt * 0.04));
          }
          break;
        }

        case 'research': {
          const s = u.targetBuildingId ? this.buildingById.get(u.targetBuildingId) : undefined;
          if (!s || !s.isComplete) {
            u.order = 'idle';
            break;
          }
          const d = dist2D(u.x, u.z, s.x, s.z);
          if (d > s.radius + 2.4) {
            moving = this.followPath(u, def.speed, dt);
          } else {
            u.rotation = Math.atan2(s.x - u.x, s.z - u.z);
            u.animPhase += dt * 3.0;
            const mult = f.researchedTechs.has('writing') ? 1.35 : 1.0;
            this.addResource(f, 'knowledge', 1.75 * mult * workBoost * dt);
          }
          break;
        }

        case 'hunt': {
          const w = u.targetWildlifeId ? this.wildlifeById.get(u.targetWildlifeId) : undefined;
          if (!w || !w.alive) {
            if (u.type === 'villager') {
              const next = this.findNearestNode(u.x, u.z, 'berry', 28);
              if (next) this.commandGather(u, next, true);
              else u.order = 'idle';
            } else {
              u.order = 'idle';
            }
            break;
          }
          const d = dist2D(u.x, u.z, w.x, w.z);
          const range = def.attackRange + 0.6;
          if (d > range) {
            if (u.repathTimer <= 0) {
              u.path = [{ x: w.x, z: w.z }];
              u.pathIndex = 0;
              u.repathTimer = 0.4;
            }
            moving = this.followPath(u, def.speed, dt);
          } else {
            u.rotation = Math.atan2(w.x - u.x, w.z - u.z);
            u.animPhase += dt * 7.0;
            if (u.attackTimer <= 0) {
              u.attackTimer = def.attackCooldown;
              const huntBonus = f.researchedTechs.has('hunting_spears') ? 6 : 0;
              const dmg = def.attackDamage + huntBonus;
              w.hp -= dmg;
              w.hitFlash = 1;
              this.events.push({ type: 'sword', x: w.x, y: w.y + 0.8, z: w.z });
              if (w.hp <= 0) {
                w.alive = false;
                w.respawnTimer = 80;
                this.addResource(f, 'food', w.foodAmount);
                this.events.push({ type: 'hit_spark', x: w.x, y: w.y + 0.8, z: w.z, factionId: u.factionId });
              }
            }
          }
          break;
        }

        case 'attack': {
          const targetUnit = u.targetUnitId ? this.unitById.get(u.targetUnitId) : undefined;
          const targetBld = u.targetBuildingId ? this.buildingById.get(u.targetBuildingId) : undefined;
          if (targetUnit && targetUnit.hp > 0) {
            const d = dist2D(u.x, u.z, targetUnit.x, targetUnit.z);
            const range =
              def.attackRange +
              (def.isMelee ? 0.65 : 0) +
              (u.type === 'archer' && f.researchedTechs.has('composite_bow') ? 4 : 0);
            if (d > range) {
              if (u.repathTimer <= 0) {
                u.path =
                  d > 14
                    ? this.nav.findPath(u.x, u.z, targetUnit.x, targetUnit.z)
                    : [{ x: targetUnit.x, z: targetUnit.z }];
                u.pathIndex = 0;
                u.repathTimer = d > 14 ? 0.9 : 0.35;
              }
              moving = this.followPath(u, def.speed, dt);
            } else {
              u.rotation = Math.atan2(targetUnit.x - u.x, targetUnit.z - u.z);
              u.animPhase += dt * 8.0;
              if (u.attackTimer <= 0) {
                u.attackTimer = def.attackCooldown;
                const dmg = this.computeUnitDamage(u);
                if (def.isMelee) {
                  this.applyDamageToUnit(targetUnit, dmg);
                  this.events.push({ type: 'sword', x: targetUnit.x, y: targetUnit.y + 1, z: targetUnit.z });
                } else {
                  this.spawnProjectile(
                    u.factionId,
                    u.x,
                    u.y + 1.3,
                    u.z,
                    targetUnit.x,
                    targetUnit.y + 1.0,
                    targetUnit.z,
                    dmg,
                    targetUnit.id,
                    null,
                    null
                  );
                }
              }
            }
          } else if (targetBld && targetBld.hp > 0) {
            const d = dist2D(u.x, u.z, targetBld.x, targetBld.z);
            const range = def.attackRange + targetBld.radius + 0.8;
            if (d > range) {
              if (u.repathTimer <= 0) {
                u.path = this.nav.findPath(u.x, u.z, targetBld.x, targetBld.z);
                u.pathIndex = 0;
                u.repathTimer = 1.1;
              }
              moving = this.followPath(u, def.speed, dt);
            } else {
              u.rotation = Math.atan2(targetBld.x - u.x, targetBld.z - u.z);
              u.animPhase += dt * 7.5;
              if (u.attackTimer <= 0) {
                u.attackTimer = def.attackCooldown;
                const dmg = this.computeUnitDamage(u);
                if (def.isMelee) {
                  targetBld.hp -= dmg;
                  targetBld.flashTimer = 1;
                  this.events.push({ type: 'hit_spark', x: targetBld.x, y: targetBld.y + 2, z: targetBld.z });
                } else {
                  this.spawnProjectile(
                    u.factionId,
                    u.x,
                    u.y + 1.3,
                    u.z,
                    targetBld.x,
                    targetBld.y + 2.0,
                    targetBld.z,
                    dmg,
                    null,
                    targetBld.id,
                    null
                  );
                }
              }
            }
          } else {
            u.order = 'idle';
          }
          break;
        }
      }

      // Soft boids separation so humans never stack into identical coordinates
      this.unitGrid.queryRadius(u.x, u.z, 1.5, query);
      let sepX = 0;
      let sepZ = 0;
      for (let q = 0; q < query.length; q++) {
        const oid = query[q];
        if (oid === u.id) continue;
        const other = this.unitById.get(oid);
        if (!other) continue;
        const dx = u.x - other.x;
        const dz = u.z - other.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 0.0001 && dSq < 1.35 * 1.35) {
          const d = Math.sqrt(dSq);
          const push = (1.35 - d) * 2.2;
          sepX += (dx / d) * push;
          sepZ += (dz / d) * push;
        }
      }
      if (sepX !== 0 || sepZ !== 0) {
        const nx = clamp(u.x + sepX * dt, -HALF_WORLD + 4, HALF_WORLD - 4);
        const nz = clamp(u.z + sepZ * dt, -HALF_WORLD + 4, HALF_WORLD - 4);
        if (this.nav.isWorldWalkable(nx, nz)) {
          u.x = nx;
          u.z = nz;
        }
      }

      u.y = this.terrain.getHeightAt(u.x, u.z);
      if (moving) u.animPhase += dt * 10.5;
    }
  }

  private followPath(u: Unit, baseSpeed: number, dt: number): boolean {
    if (u.pathIndex >= u.path.length) return false;
    const wp = u.path[u.pathIndex];
    const dx = wp.x - u.x;
    const dz = wp.z - u.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.7) {
      u.pathIndex++;
      return u.pathIndex < u.path.length;
    }
    const onRoad = this.terrain.getRoadAt(u.x, u.z) > 0.35;
    const speed = baseSpeed * (onRoad ? 1.22 : 1.0);
    const step = Math.min(d, speed * dt);
    const nx = u.x + (dx / d) * step;
    const nz = u.z + (dz / d) * step;
    u.x = clamp(nx, -HALF_WORLD + 4, HALF_WORLD - 4);
    u.z = clamp(nz, -HALF_WORLD + 4, HALF_WORLD - 4);
    u.vx = (dx / d) * speed;
    u.vz = (dz / d) * speed;
    u.rotation = Math.atan2(dx, dz);
    return true;
  }

  private assignAutonomousTask(u: Unit): void {
    const f = this.factions[u.factionId];
    if (u.type === 'scholar') {
      const shrine = this.findNearestBuilding(u.x, u.z, u.factionId, 'shrine', true);
      if (shrine) this.commandResearch(u, shrine, true);
      return;
    }
    if (u.type !== 'villager') return;

    // 1. Finish nearby unfinished buildings
    const unfinished = this.buildings.find(
      (b) => b.factionId === u.factionId && !b.isComplete && dist2D(u.x, u.z, b.x, b.z) < 42
    );
    if (unfinished) {
      this.commandBuild(u, unfinished, true);
      return;
    }

    // 2. Respect faction focus or pick lowest needed resource
    if (f.focus === 'knowledge') {
      const shrine = this.findNearestBuilding(u.x, u.z, u.factionId, 'shrine', true);
      if (shrine) {
        this.commandResearch(u, shrine, true);
        return;
      }
    }

    let desired: ResourceNodeType = 'tree';
    if (f.focus === 'food' || f.resources.food < 140) {
      const farm = this.buildings.find(
        (b) => b.factionId === u.factionId && b.type === 'farm' && b.isComplete
      );
      if (farm && Math.random() < 0.65) {
        this.commandBuild(u, farm, true);
        return;
      }
      desired = 'berry';
    } else if (f.focus === 'wood' || f.resources.wood < 150) {
      desired = 'tree';
    } else if (f.resources.stone < 80) {
      desired = 'stone';
    } else if (f.epoch >= 3 && f.resources.ore < 80) {
      desired = 'ore';
    } else {
      desired = (['berry', 'tree', 'stone', 'ore'] as ResourceNodeType[])[
        Math.floor(Math.random() * 4)
      ];
    }

    const node = this.findNearestNode(u.x, u.z, desired, 55) || this.findNearestNode(u.x, u.z, 'tree', 65);
    if (node) this.commandGather(u, node, true);
  }

  private computeUnitDamage(u: Unit): number {
    const f = this.factions[u.factionId];
    const def = UNIT_DEFS[u.type];
    let dmg = def.attackDamage;
    if (def.isMelee) {
      if (f.researchedTechs.has('bronze_casting')) dmg *= 1.2;
      if (f.researchedTechs.has('iron_tempering')) dmg *= 1.25;
    } else {
      if (f.researchedTechs.has('composite_bow')) dmg += 4;
    }
    if (f.researchedTechs.has('humanism')) dmg *= 1.2;
    return Math.round(dmg);
  }

  private applyDamageToUnit(target: Unit, rawDamage: number): void {
    const tf = this.factions[target.factionId];
    const def = UNIT_DEFS[target.type];
    const armor =
      def.armor +
      (target.type === 'villager' && tf.researchedTechs.has('loom') ? 1 : 0) +
      (tf.researchedTechs.has('iron_tempering') ? 1 : 0);
    target.hp -= Math.max(2, rawDamage - armor);
    target.hitFlash = 1;
  }

  private updateWildlife(dt: number): void {
    for (let i = 0; i < this.wildlife.length; i++) {
      const w = this.wildlife[i];
      if (!w.alive) {
        w.respawnTimer -= dt;
        if (w.respawnTimer <= 0) {
          w.alive = true;
          w.hp = w.maxHp;
          w.x = w.homeX;
          w.z = w.homeZ;
          w.y = this.terrain.getHeightAt(w.x, w.z);
        }
        continue;
      }
      if (w.hitFlash > 0) w.hitFlash = Math.max(0, w.hitFlash - dt * 3);
      if (w.attackTimer > 0) w.attackTimer -= dt;

      // Wolves aggro close villagers/units
      if (w.type === 'wolf') {
        const prey = this.findNearestUnitOfFaction(w.x, w.z, 0, 9.5);
        if (prey) {
          const d = dist2D(w.x, w.z, prey.x, prey.z);
          if (d > 1.7) {
            const dx = (prey.x - w.x) / d;
            const dz = (prey.z - w.z) / d;
            w.x += dx * 3.8 * dt;
            w.z += dz * 3.8 * dt;
            w.rotation = Math.atan2(dx, dz);
            w.animPhase += dt * 9;
          } else if (w.attackTimer <= 0) {
            w.attackTimer = 1.4;
            this.applyDamageToUnit(prey, 7);
          }
          w.y = this.terrain.getHeightAt(w.x, w.z);
          continue;
        }
      }

      // Gentle grazing/wandering
      w.wanderTimer -= dt;
      if (w.wanderTimer <= 0) {
        w.wanderTimer = this.rng.range(4, 9);
        const angle = this.rng.range(0, Math.PI * 2);
        const rad = this.rng.range(2, 10);
        const tx = w.homeX + Math.cos(angle) * rad;
        const tz = w.homeZ + Math.sin(angle) * rad;
        if (this.terrain.isWalkable(tx, tz)) {
          w.targetX = tx;
          w.targetZ = tz;
        }
      }
      const d = dist2D(w.x, w.z, w.targetX, w.targetZ);
      if (d > 0.6) {
        const dx = (w.targetX - w.x) / d;
        const dz = (w.targetZ - w.z) / d;
        const spd = w.type === 'deer' ? 1.8 : 2.1;
        const nx = w.x + dx * spd * dt;
        const nz = w.z + dz * spd * dt;
        if (this.terrain.isWalkable(nx, nz)) {
          w.x = nx;
          w.z = nz;
          w.rotation = Math.atan2(dx, dz);
          w.animPhase += dt * 5.5;
        }
      }
      w.y = this.terrain.getHeightAt(w.x, w.z);
    }
  }

  private spawnProjectile(
    factionId: number,
    sx: number,
    sy: number,
    sz: number,
    tx: number,
    ty: number,
    tz: number,
    damage: number,
    targetUnitId: number | null,
    targetBuildingId: number | null,
    targetWildlifeId: number | null
  ): void {
    const p = this.projectiles.find((pr) => !pr.active);
    if (!p) return;
    const dist = Math.hypot(tx - sx, tz - sz);
    p.active = true;
    p.factionId = factionId;
    p.startX = sx;
    p.startY = sy;
    p.startZ = sz;
    p.targetX = tx;
    p.targetY = ty;
    p.targetZ = tz;
    p.x = sx;
    p.y = sy;
    p.z = sz;
    p.progress = 0;
    p.duration = clamp(dist / 26, 0.25, 1.0);
    p.arcHeight = clamp(dist * 0.16, 1.2, 5.2);
    p.damage = damage;
    p.targetUnitId = targetUnitId;
    p.targetBuildingId = targetBuildingId;
    p.targetWildlifeId = targetWildlifeId;
    this.events.push({ type: 'arrow', x: sx, y: sy, z: sz });
  }

  private updateProjectiles(dt: number): void {
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;
      p.progress += dt / p.duration;
      const t = Math.min(1, p.progress);
      p.x = lerp(p.startX, p.targetX, t);
      p.z = lerp(p.startZ, p.targetZ, t);
      p.y = lerp(p.startY, p.targetY, t) + Math.sin(t * Math.PI) * p.arcHeight;

      if (t >= 1) {
        p.active = false;
        if (p.targetUnitId !== null) {
          const u = this.unitById.get(p.targetUnitId);
          if (u && u.hp > 0) this.applyDamageToUnit(u, p.damage);
        } else if (p.targetBuildingId !== null) {
          const b = this.buildingById.get(p.targetBuildingId);
          if (b && b.hp > 0) {
            b.hp -= p.damage;
            b.flashTimer = 1;
          }
        } else if (p.targetWildlifeId !== null) {
          const w = this.wildlifeById.get(p.targetWildlifeId);
          if (w && w.alive) {
            w.hp -= p.damage;
            w.hitFlash = 1;
            if (w.hp <= 0) {
              w.alive = false;
              w.respawnTimer = 80;
              this.addResource(this.factions[p.factionId], 'food', w.foodAmount);
            }
          }
        }
      }
    }
  }

  private cleanupDeadEntities(): void {
    let changedPop = false;
    for (let i = this.units.length - 1; i >= 0; i--) {
      if (this.units[i].hp <= 0) {
        const u = this.units[i];
        this.unitById.delete(u.id);
        this.units.splice(i, 1);
        changedPop = true;
      }
    }
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      if (this.buildings[i].hp <= 0) {
        const b = this.buildings[i];
        if (b.type !== 'farm') this.nav.setFootprintBlocked(b.x, b.z, b.radius, false);
        this.buildingById.delete(b.id);
        this.buildings.splice(i, 1);
        changedPop = true;
        if (b.factionId === 0) {
          this.addChronicle(`Verlust: ${BUILDING_DEFS[b.type].name} wurde zerstört!`, 'combat', b.x, b.z);
        } else if (b.type === 'town_center') {
          this.addChronicle(`Triumph: Dorfzentrum von ${this.factions[b.factionId].name} gefallen!`, 'combat', b.x, b.z);
        }
      }
    }
    if (changedPop) {
      for (let f = 0; f < this.factions.length; f++) this.recomputePopStats(f);
    }
  }

  private checkVictoryConditions(dt: number): void {
    if (this.victory || this.sandboxContinue) return;

    // Wonder countdown victory
    for (const f of this.factions) {
      if (f.wonderCountdown !== null) {
        f.wonderCountdown -= dt;
        if (f.wonderCountdown <= 0) {
          this.victory = {
            winnerId: f.id,
            reason: 'wonder',
            message:
              f.id === 0
                ? 'Das Monument der Menschheit erstrahlt über den Zeitaltern! Dein Volk erreicht das Goldene Zeitalter.'
                : `${f.name} hat das Weltwunder vollendet.`,
          };
          return;
        }
      }
    }

    // Conquest victory (all rival Town Centers destroyed)
    const aliveRivals = this.factions.slice(1).some((f) =>
      this.buildings.some((b) => b.factionId === f.id && b.type === 'town_center')
    );
    if (!aliveRivals) {
      this.victory = {
        winnerId: 0,
        reason: 'conquest',
        message: 'Alle rivalisierenden Reiche wurden vereint. Der Bund des Nordlichts führt die Menschheit an!',
      };
    }
  }

  public updateFogOfWar(): void {
    const size = FOG_GRID_SIZE;
    // Demote previously visible cells to explored
    for (let i = 0; i < this.fogState.length; i++) {
      if (this.fogState[i] === 2) this.fogState[i] = 1;
    }

    const reveal = (wx: number, wz: number, radius: number) => {
      const gx0 = Math.floor(((wx + HALF_WORLD) / WORLD_SIZE) * size);
      const gz0 = Math.floor(((wz + HALF_WORLD) / WORLD_SIZE) * size);
      const rCells = Math.ceil((radius / WORLD_SIZE) * size);
      const rSq = rCells * rCells;
      for (let dz = -rCells; dz <= rCells; dz++) {
        const gz = gz0 + dz;
        if (gz < 0 || gz >= size) continue;
        const row = gz * size;
        for (let dx = -rCells; dx <= rCells; dx++) {
          if (dx * dx + dz * dz > rSq) continue;
          const gx = gx0 + dx;
          if (gx < 0 || gx >= size) continue;
          this.fogState[row + gx] = 2;
        }
      }
    };

    const fireBonus = this.factions[0].researchedTechs.has('fire_mastery') ? 3 : 0;
    for (const u of this.units) {
      if (u.factionId === 0 || this.factions[u.factionId].diplomacy === 'allied') {
        reveal(u.x, u.z, UNIT_DEFS[u.type].visionRange + fireBonus);
      }
    }
    for (const b of this.buildings) {
      if (b.factionId === 0 || this.factions[b.factionId].diplomacy === 'allied') {
        reveal(b.x, b.z, BUILDING_DEFS[b.type].visionRange + fireBonus);
      }
    }
  }

  private smoothFog(dt: number): void {
    const alpha = Math.min(1, dt * 4.5);
    let changed = false;
    for (let i = 0; i < this.fogState.length; i++) {
      const target = this.fogState[i] === 2 ? 1.0 : this.fogState[i] === 1 ? 0.54 : 0.14;
      const diff = target - this.fogSmooth[i];
      if (Math.abs(diff) > 0.004) {
        this.fogSmooth[i] += diff * alpha;
        changed = true;
      }
    }
    if (changed) this.packFogTexture();
  }

  public packFogTexture(): void {
    for (let i = 0; i < this.fogSmooth.length; i++) {
      const v = Math.round(clamp(this.fogSmooth[i], 0, 1) * 255);
      const o = i * 4;
      this.fogRgba[o] = v;
      this.fogRgba[o + 1] = v;
      this.fogRgba[o + 2] = v;
      this.fogRgba[o + 3] = 255;
    }
    this.fogDirty = true;
  }

  public getFogAt(wx: number, wz: number): number {
    const gx = clamp(Math.floor(((wx + HALF_WORLD) / WORLD_SIZE) * FOG_GRID_SIZE), 0, FOG_GRID_SIZE - 1);
    const gz = clamp(Math.floor(((wz + HALF_WORLD) / WORLD_SIZE) * FOG_GRID_SIZE), 0, FOG_GRID_SIZE - 1);
    return this.fogState[gz * FOG_GRID_SIZE + gx];
  }

  // ---- Lookup Helpers ----
  public findNearestNode(x: number, z: number, type: ResourceNodeType, maxRadius: number): ResourceNode | null {
    let best: ResourceNode | null = null;
    let bestD = maxRadius * maxRadius;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.depleted || n.type !== type) continue;
      const d = distSq2D(x, z, n.x, n.z);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  public findNearestDropoff(x: number, z: number, factionId: number): Building | null {
    let best: Building | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.factionId === factionId && b.isComplete && BUILDING_DEFS[b.type].isDropoff) {
        const d = distSq2D(x, z, b.x, b.z);
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
    }
    return best;
  }

  public findNearestBuilding(
    x: number,
    z: number,
    factionId: number,
    type: BuildingType,
    onlyComplete = false
  ): Building | null {
    let best: Building | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.factionId === factionId && b.type === type && (!onlyComplete || b.isComplete)) {
        const d = distSq2D(x, z, b.x, b.z);
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
    }
    return best;
  }

  public findBestVillagerForTask(factionId: number, x: number, z: number): Unit | null {
    let best: Unit | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.factionId !== factionId || u.type !== 'villager') continue;
      const d = dist2D(u.x, u.z, x, z);
      const score = u.order === 'idle' ? d : d + 35;
      if (score < bestScore) {
        bestScore = score;
        best = u;
      }
    }
    return best;
  }

  public findNearestEnemyUnit(x: number, z: number, factionId: number, range: number): Unit | null {
    let best: Unit | null = null;
    let bestD = range * range;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.hp <= 0 || !this.isHostile(factionId, u.factionId)) continue;
      const d = distSq2D(x, z, u.x, u.z);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    return best;
  }

  public findNearestUnitOfFaction(x: number, z: number, factionId: number, range: number): Unit | null {
    let best: Unit | null = null;
    let bestD = range * range;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.hp <= 0 || u.factionId !== factionId) continue;
      const d = distSq2D(x, z, u.x, u.z);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    return best;
  }

  public findNearestWolf(x: number, z: number, range: number): Wildlife | null {
    let best: Wildlife | null = null;
    let bestD = range * range;
    for (let i = 0; i < this.wildlife.length; i++) {
      const w = this.wildlife[i];
      if (!w.alive || w.type !== 'wolf') continue;
      const d = distSq2D(x, z, w.x, w.z);
      if (d < bestD) {
        bestD = d;
        best = w;
      }
    }
    return best;
  }
}
