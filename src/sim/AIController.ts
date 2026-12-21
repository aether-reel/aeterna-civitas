import { dist2D } from '../core/MathUtils';
import { BuildingType, EpochNumber } from '../core/Types';
import { BUILDING_DEFS, canAfford, EPOCHS } from '../data/CivilizationData';
import { WorldState } from './WorldState';

export class AIController {
  private timer = 0;

  public update(world: WorldState, dt: number): void {
    this.timer += dt;
    if (this.timer < 1.1) return;
    this.timer = 0;

    for (let fid = 1; fid < world.factions.length; fid++) {
      this.stepFaction(world, fid);
    }
  }

  private stepFaction(world: WorldState, fid: number): void {
    const f = world.factions[fid];
    if (!f.isAlive) return;

    const tc = world.buildings.find((b) => b.factionId === fid && b.type === 'town_center' && b.isComplete);
    if (!tc) return;

    const myBuildings = world.buildings.filter((b) => b.factionId === fid);
    const myUnits = world.units.filter((u) => u.factionId === fid);
    const villagers = myUnits.filter((u) => u.type === 'villager');
    const military = myUnits.filter(
      (u) => u.type === 'spearman' || u.type === 'archer' || u.type === 'swordsman'
    );

    // 1. Keep villagers gathering evenly
    const idleV = villagers.filter((v) => v.order === 'idle');
    for (const v of idleV) {
      const node =
        world.findNearestNode(v.x, v.z, f.resources.food < 160 ? 'berry' : 'tree', 55) ||
        world.findNearestNode(v.x, v.z, 'stone', 60);
      if (node) world.commandGather(v, node, true);
    }

    // 2. Train villagers up to 8-12
    const targetVillagers = Math.min(12, 6 + f.epoch * 2);
    if (villagers.length < targetVillagers && f.population < f.popCap && tc.queue.length < 2) {
      world.queueUnitTraining(tc.id, 'villager');
    }

    // 3. Build houses when near population cap
    if (f.popCap - f.population <= 2 && f.resources.wood >= 50) {
      this.tryBuildNear(world, fid, 'house', tc.x, tc.z, 10, 22);
    }

    // 4. Core economy & military expansion
    const countType = (t: BuildingType) => myBuildings.filter((b) => b.type === t).length;
    if (countType('farm') < 1 + Math.floor(f.epoch * 0.7)) {
      this.tryBuildNear(world, fid, 'farm', tc.x, tc.z, 9, 20);
    }
    if (countType('barracks') < 1 && f.resources.wood >= 120 && f.resources.stone >= 35) {
      this.tryBuildNear(world, fid, 'barracks', tc.x, tc.z, 11, 22);
    }
    if (countType('shrine') < 1 && f.resources.wood >= 95 && f.resources.stone >= 45) {
      this.tryBuildNear(world, fid, 'shrine', tc.x, tc.z, 10, 22);
    }
    if (f.epoch >= 2 && countType('tower') < 1 && f.resources.stone >= 90) {
      this.tryBuildNear(world, fid, 'tower', tc.x, tc.z, 14, 24);
    }

    // 5. Try epoch advancement
    if (f.epoch < 5 && !world.isEpochQueued(fid).active) {
      const next = EPOCHS[(f.epoch + 1) as EpochNumber];
      if (canAfford(f.resources, next.advanceCost)) {
        world.startEpochAdvance(fid);
      }
    }

    // 6. Train military units from barracks
    const barracks = myBuildings.find((b) => b.type === 'barracks' && b.isComplete);
    if (barracks && barracks.queue.length < 2 && military.length < 10 && f.population < f.popCap) {
      if (f.epoch >= 3 && canAfford(f.resources, { food: 75, ore: 45 })) {
        world.queueUnitTraining(barracks.id, 'swordsman');
      } else if (f.epoch >= 2 && military.length % 2 === 1) {
        world.queueUnitTraining(barracks.id, 'archer');
      } else {
        world.queueUnitTraining(barracks.id, 'spearman');
      }
    }

    // 7. Diplomacy & Raid behavior (respects peace/allied!)
    if (f.diplomacy === 'war') {
      f.attackCooldown -= 1.1;
      if (f.attackCooldown <= 0 && military.length >= 4) {
        f.attackCooldown = 68;
        const playerTC = world.buildings.find((b) => b.factionId === 0 && b.type === 'town_center');
        if (playerTC) {
          world.addChronicle(
            `Krieger von ${f.name} rücken auf deine Siedlung vor!`,
            'combat',
            military[0].x,
            military[0].z
          );
          world.events.push({ type: 'raid', x: playerTC.x, y: 3, z: playerTC.z, factionId: fid });
          for (const m of military) {
            world.commandAttackBuilding(m, playerTC);
          }
        }
      }
    } else if (f.diplomacy === 'neutral' && world.simTime > 160 && f.relationScore < 35) {
      f.diplomacy = 'war';
      world.addChronicle(`${f.name} erklärt dir den Krieg!`, 'combat', tc.x, tc.z);
    }

    // Defend against any invading player unit near AI Town Center
    const intruder = world.findNearestEnemyUnit(tc.x, tc.z, fid, 26);
    if (intruder) {
      for (const m of military) {
        if (dist2D(m.x, m.z, tc.x, tc.z) < 35 && m.order === 'idle') {
          world.commandAttackUnit(m, intruder);
        }
      }
    }
  }

  private tryBuildNear(
    world: WorldState,
    fid: number,
    type: BuildingType,
    cx: number,
    cz: number,
    minR: number,
    maxR: number
  ): void {
    const def = BUILDING_DEFS[type];
    if (!canAfford(world.factions[fid].resources, def.cost)) return;
    for (let attempt = 0; attempt < 8; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const r = minR + Math.random() * (maxR - minR);
      const x = cx + Math.cos(angle) * r;
      const z = cz + Math.sin(angle) * r;
      if (world.canPlaceBuilding(type, fid, x, z)) {
        world.placeBuildingOrder(type, fid, x, z);
        return;
      }
    }
  }
}
