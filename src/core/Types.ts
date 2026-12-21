export type ResourceKey = 'food' | 'wood' | 'stone' | 'ore' | 'knowledge';

export interface ResourceBag {
  food: number;
  wood: number;
  stone: number;
  ore: number;
  knowledge: number;
}

export type EpochNumber = 1 | 2 | 3 | 4 | 5;

export type DiplomacyState = 'neutral' | 'peace' | 'allied' | 'war';

export type CivFocus = 'balanced' | 'food' | 'wood' | 'knowledge' | 'defense';

export type UnitType =
  | 'villager'
  | 'scout'
  | 'spearman'
  | 'archer'
  | 'swordsman'
  | 'scholar';

export type WildlifeType = 'deer' | 'wolf';

export type BuildingType =
  | 'town_center'
  | 'house'
  | 'farm'
  | 'camp'
  | 'barracks'
  | 'shrine'
  | 'tower'
  | 'forge'
  | 'market'
  | 'wonder';

export type ResourceNodeType = 'tree' | 'berry' | 'stone' | 'ore';

export type UnitOrderState =
  | 'idle'
  | 'move'
  | 'gather'
  | 'return_resource'
  | 'build'
  | 'farm'
  | 'research'
  | 'hunt'
  | 'attack';

export interface TechDef {
  id: string;
  name: string;
  desc: string;
  icon: string;
  epoch: EpochNumber;
  building: BuildingType;
  cost: Partial<ResourceBag>;
  researchTime: number;
}

export interface BuildingDef {
  type: BuildingType;
  name: string;
  desc: string;
  icon: string;
  cost: Partial<ResourceBag>;
  buildTime: number;
  maxHp: number;
  radius: number;
  popBonus: number;
  minEpoch: EpochNumber;
  hotkey: string;
  visionRange: number;
  attackDamage?: number;
  attackRange?: number;
  attackCooldown?: number;
  trains?: UnitType[];
  isDropoff?: boolean;
  isFarm?: boolean;
  isKnowledge?: boolean;
  isMarket?: boolean;
  isWonder?: boolean;
}

export interface UnitDef {
  type: UnitType;
  name: string;
  desc: string;
  icon: string;
  cost: Partial<ResourceBag>;
  trainTime: number;
  maxHp: number;
  speed: number;
  attackDamage: number;
  attackRange: number;
  attackCooldown: number;
  armor: number;
  visionRange: number;
  minEpoch: EpochNumber;
  carryCapacity: number;
  isMelee: boolean;
  isHealer?: boolean;
  isScholar?: boolean;
}

export interface EpochDef {
  epoch: EpochNumber;
  name: string;
  eraLabel: string;
  desc: string;
  advanceCost: Partial<ResourceBag>;
  advanceTime: number;
  yearTarget: number;
  color: string;
}

export interface TrainingItem {
  kind: 'unit' | 'tech' | 'epoch';
  id: string;
  progress: number;
  duration: number;
}

export interface Building {
  id: number;
  type: BuildingType;
  factionId: number;
  x: number;
  y: number;
  z: number;
  rotation: number;
  hp: number;
  maxHp: number;
  radius: number;
  progress: number; // 0..1 construction
  isComplete: boolean;
  queue: TrainingItem[];
  rallyX: number;
  rallyZ: number;
  attackTimer: number;
  farmGrowth: number; // 0..1 visual wheat growth
  epochBuilt: EpochNumber;
  farmerIds: number[];
  flashTimer: number;
}

export interface Unit {
  id: number;
  name: string;
  type: UnitType;
  factionId: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  rotation: number;
  hp: number;
  maxHp: number;
  hunger: number; // 0..100
  morale: number; // 0..100
  order: UnitOrderState;
  path: Array<{ x: number; z: number }>;
  pathIndex: number;
  targetNodeId: number | null;
  targetBuildingId: number | null;
  targetUnitId: number | null;
  targetWildlifeId: number | null;
  carryType: ResourceKey | null;
  carryAmount: number;
  animPhase: number;
  actionTimer: number;
  attackTimer: number;
  healTimer: number;
  idleTime: number;
  repathTimer: number;
  hitFlash: number;
  autoAssigned: boolean;
}

export interface Wildlife {
  id: number;
  type: WildlifeType;
  x: number;
  y: number;
  z: number;
  rotation: number;
  hp: number;
  maxHp: number;
  homeX: number;
  homeZ: number;
  targetX: number;
  targetZ: number;
  wanderTimer: number;
  attackTimer: number;
  animPhase: number;
  foodAmount: number;
  alive: boolean;
  respawnTimer: number;
  hitFlash: number;
}

export interface ResourceNode {
  id: number;
  type: ResourceNodeType;
  x: number;
  y: number;
  z: number;
  rotation: number;
  scale: number;
  variant: number;
  amount: number;
  maxAmount: number;
  depleted: boolean;
  fallProgress: number; // 0 standing -> 1 fallen
  regrowTimer: number;
}

export interface Projectile {
  active: boolean;
  factionId: number;
  x: number;
  y: number;
  z: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  progress: number;
  duration: number;
  arcHeight: number;
  damage: number;
  targetUnitId: number | null;
  targetBuildingId: number | null;
  targetWildlifeId: number | null;
}

export interface Faction {
  id: number;
  name: string;
  colorHex: number;
  colorCss: string;
  epoch: EpochNumber;
  resources: ResourceBag;
  rates: ResourceBag; // smoothed per-minute net rates
  rateAccum: ResourceBag;
  researchedTechs: Set<string>;
  autoWork: boolean;
  focus: CivFocus;
  diplomacy: DiplomacyState; // vs player (meaningful for faction 1 & 2)
  relationScore: number; // 0..100
  tradeActive: boolean;
  prosperity: number; // 0..100
  growthProgress: number; // 0..1 natural birth
  popCap: number;
  population: number;
  isAlive: boolean;
  wonderCountdown: number | null;
  spawnX: number;
  spawnZ: number;
  attackCooldown: number;
  lastRaidedTime: number;
}

export interface ChronicleEntry {
  id: number;
  yearText: string;
  text: string;
  kind: 'epoch' | 'tech' | 'build' | 'birth' | 'diplomacy' | 'combat' | 'milestone';
  x?: number;
  z?: number;
  time: number;
}

export interface SelectionState {
  kind: 'none' | 'units' | 'building' | 'resource';
  unitIds: number[];
  buildingId: number | null;
  resourceId: number | null;
}

export type TimePreset = 'cycle' | 'morning' | 'noon' | 'golden' | 'night';

export type VictoryState =
  | null
  | { winnerId: number; reason: 'wonder' | 'conquest'; message: string };
