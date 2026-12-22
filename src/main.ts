import './styles/hud.css';
import * as THREE from 'three';
import { SoundEngine } from './audio/SoundEngine';
import { QUALITY_PRESETS, QualityPreset } from './core/Config';
import { dist2D } from './core/MathUtils';
import {
  BuildingType,
  CivFocus,
  ResourceKey,
  SelectionState,
  TimePreset,
  UnitType,
} from './core/Types';
import { BUILDING_DEFS } from './data/CivilizationData';
import { loadAllAssets, LoadedAssets } from './graphics/AssetLoader';
import { BuildingRenderer } from './graphics/BuildingRenderer';
import { CameraController } from './graphics/CameraController';
import { EnvironmentRenderer } from './graphics/EnvironmentRenderer';
import { FoliageAndResources } from './graphics/FoliageAndResources';
import { ParticleSystem } from './graphics/ParticleSystem';
import { createProceduralTextures } from './graphics/ProceduralTextures';
import { SceneManager } from './graphics/SceneManager';
import { UnitRenderer } from './graphics/UnitRenderer';
import { SaveExtras, SaveManager, SLOT_IDS, SlotId } from './persistence/SaveManager';
import { AIController } from './sim/AIController';
import { WorldState } from './sim/WorldState';
import { HUDController } from './ui/HUDController';

class GameApp {
  private readonly container = document.getElementById('canvas-container')!;
  private readonly hudRoot = document.getElementById('hud-root')!;
  private readonly sound = new SoundEngine();
  private readonly textures = createProceduralTextures();
  private readonly saves = new SaveManager();

  private sceneMgr: SceneManager;
  private assets!: LoadedAssets;
  private world!: WorldState;
  private ai = new AIController();
  private env!: EnvironmentRenderer;
  private foliage!: FoliageAndResources;
  private buildings!: BuildingRenderer;
  private units!: UnitRenderer;
  private particles!: ParticleSystem;
  private camCtrl!: CameraController;
  private hud!: HUDController;

  private selection: SelectionState = {
    kind: 'none',
    unitIds: [],
    buildingId: null,
    resourceId: null,
  };
  private selectedIdSet = new Set<number>();
  private placementType: BuildingType | null = null;
  private simSpeed = 1;
  private started = false;
  private quality: QualityPreset = 'ultra';
  private timePreset: TimePreset = 'cycle';

  // Pointer & Box-Selection state
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly cursorHit = new THREE.Vector3();
  private boxEl: HTMLDivElement;
  private dragStartX = 0;
  private dragStartY = 0;
  private isBoxDragging = false;
  private isRightPointerDown = false;
  private rightDownX = 0;
  private rightDownY = 0;
  private rightDidDrag = false;
  private suppressContextMenuUntil = 0;
  private lastHudTime = 0;
  private lastMinimapTime = 0;
  private autoSaveTimer = 0;
  private rafId = 0;
  private lastFrameTime = performance.now();

  constructor() {
    this.sceneMgr = new SceneManager(this.container);
    this.boxEl = document.createElement('div');
    this.boxEl.className = 'selection-box';
    document.body.appendChild(this.boxEl);

    this.boot();
  }

  private async boot(): Promise<void> {
    const loaderEl = document.createElement('div');
    loaderEl.className = 'glass';
    loaderEl.style.cssText =
      'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);padding:18px 28px;border-radius:14px;font-family:Cinzel,Georgia,serif;color:#f0d084;font-size:14px;letter-spacing:0.08em;z-index:50;';
    loaderEl.textContent = '3D-Modelle werden geladen… 0%';
    this.hudRoot.appendChild(loaderEl);

    try {
      this.assets = await loadAllAssets((done, total) => {
        loaderEl.textContent = `3D-Modelle werden geladen… ${Math.round((done / total) * 100)}%`;
      });
    } catch (err) {
      loaderEl.textContent = 'Fehler beim Laden der 3D-Modelle.';
      console.error(err);
      return;
    }

    loaderEl.remove();
    this.initWorld(2026);
    this.saves.onChange((s) => this.hud?.setSaveState(s));
    this.bindInput();
    this.loop(performance.now());
  }

  private initWorld(seed: number): void {
    this.attachWorld(new WorldState(seed));
  }

  private attachWorld(world: WorldState, extras?: SaveExtras, skipWelcome = false): void {
    // Clear previous 3D groups when regenerating or loading a world
    while (this.sceneMgr.scene.children.length > 0) {
      this.sceneMgr.scene.remove(this.sceneMgr.scene.children[0]);
    }
    this.camCtrl?.dispose();

    this.world = world;
    this.ai = new AIController();
    this.selection = { kind: 'none', unitIds: [], buildingId: null, resourceId: null };
    this.selectedIdSet.clear();
    this.placementType = null;
    this.autoSaveTimer = 0;

    this.env = new EnvironmentRenderer(this.sceneMgr.scene, this.world, this.textures);
    this.foliage = new FoliageAndResources(
      this.world,
      QUALITY_PRESETS[this.quality].grassCount,
      this.env.fogTexture,
      this.textures,
      this.assets
    );
    this.buildings = new BuildingRenderer(this.assets);
    this.units = new UnitRenderer(this.assets);
    this.particles = new ParticleSystem(this.textures.particleGlow);

    this.sceneMgr.scene.add(
      this.foliage.group,
      this.buildings.group,
      this.units.group,
      this.particles.mesh
    );

    this.camCtrl = new CameraController(this.sceneMgr.camera, this.sceneMgr.renderer.domElement);
    if (extras) {
      this.camCtrl.jumpTo(extras.camX, extras.camZ);
    } else {
      this.camCtrl.jumpTo(this.world.factions[0].spawnX, this.world.factions[0].spawnZ);
    }

    this.hud = new HUDController(this.hudRoot, this.world, {
      onStartGame: () => {
        this.sound.unlock();
        this.sound.playEpochFanfare();
        this.started = true;
      },
      onNewWorld: () => {
        this.sound.unlock();
        this.sound.playClick();
        const newSeed = Math.floor(Math.random() * 999999);
        this.initWorld(newSeed);
      },
      onSelectPlacement: (t) => {
        this.sound.unlock();
        this.sound.playClick();
        this.placementType = t;
        this.hud.setPlacementHighlight(t);
        if (!t) this.buildings.setPlacementGhost(null);
      },
      onTrainUnit: (bId, uType: UnitType) => {
        this.sound.unlock();
        if (this.world.queueUnitTraining(bId, uType)) this.sound.playClick();
      },
      onResearchTech: (bId, techId) => {
        this.sound.unlock();
        if (this.world.queueTechResearch(bId, techId)) this.sound.playClick();
      },
      onAdvanceEpoch: () => {
        this.sound.unlock();
        if (this.world.startEpochAdvance(0)) this.sound.playClick();
      },
      onTrade: (sell: ResourceKey, buy: ResourceKey) => {
        this.sound.unlock();
        if (this.world.tradeAtMarket(0, sell, buy)) this.sound.playClick();
      },
      onSetSpeed: (s) => {
        this.sound.unlock();
        this.simSpeed = s;
        this.sound.playClick();
      },
      onCycleTime: () => {
        this.sound.unlock();
        const order: TimePreset[] = ['cycle', 'morning', 'noon', 'golden', 'night'];
        this.timePreset = order[(order.indexOf(this.timePreset) + 1) % order.length];
        this.env.setTimePreset(this.timePreset);
        this.hud.setTimeLabel(this.timePreset);
        this.sound.playClick();
      },
      onCycleQuality: () => {
        this.sound.unlock();
        const order: QualityPreset[] = ['ultra', 'high', 'performance'];
        this.quality = order[(order.indexOf(this.quality) + 1) % order.length];
        const cfg = QUALITY_PRESETS[this.quality];
        this.sceneMgr.applyQuality(this.quality);
        this.env.setShadowQuality(cfg.shadowMapSize, cfg.shadowsEnabled);
        this.foliage.applyGrassCount(cfg.grassCount, this.world);
        this.particles.rateScale = cfg.particleRate;
        this.hud.setQualityLabel(this.quality);
        this.sound.playClick();
      },
      onToggleMute: () => {
        this.sound.unlock();
        this.hud.setMuted(this.sound.toggleMute());
      },
      onToggleAutoWork: () => {
        this.sound.unlock();
        this.world.factions[0].autoWork = !this.world.factions[0].autoWork;
        this.sound.playClick();
      },
      onSetFocus: (focus: CivFocus) => {
        this.world.setCivFocus(0, focus);
      },
      onJumpTo: (x, z) => {
        this.camCtrl.jumpTo(x, z);
      },
      onSendGift: (fid) => {
        this.sound.unlock();
        if (this.world.sendDiplomaticGift(fid)) this.sound.playBuildComplete();
      },
      onToggleTrade: (fid) => {
        this.sound.unlock();
        this.world.toggleDiplomacyTrade(fid);
        this.sound.playClick();
      },
      onDeclareWar: (fid) => {
        this.sound.unlock();
        this.world.declareWar(fid);
        this.sound.playRaidHorn();
      },
      onContinueSandbox: () => {
        this.world.sandboxContinue = true;
      },
      onSaveSlot: (slotId) => {
        this.sound.unlock();
        void this.saveToSlot(slotId, false);
      },
      onLoadSlot: (slotId) => {
        this.sound.unlock();
        void this.loadFromSlot(slotId);
      },
      onSignIn: () => {
        this.sound.unlock();
        void this.saves.signIn();
      },
      onSignOut: () => {
        this.sound.unlock();
        void this.saves.signOut();
      },
      onContinueLatest: () => {
        this.sound.unlock();
        void this.continueLatest();
      },
    });

    this.hud.minimap.onJump = (x, z) => this.camCtrl.jumpTo(x, z);
    this.hud.minimap.onRightClickMove = (x, z) => this.issueMoveOrder(x, z);
    this.hud.setQualityLabel(this.quality);
    this.hud.setTimeLabel(this.timePreset);
    this.hud.setSaveState(this.saves.state);
    if (skipWelcome) {
      this.hud.hideWelcome();
      this.started = true;
    }
    this.hud.update(this.world, this.selection, 60);
    this.hud.minimap.draw(this.world, this.camCtrl.getViewportGroundCorners());
  }

  private getSaveExtras(): SaveExtras {
    return {
      camX: this.camCtrl.target.x,
      camZ: this.camCtrl.target.z,
    };
  }

  private async saveToSlot(slotId: SlotId, silent: boolean): Promise<void> {
    if (!this.world || this.saves.state.busy) return;
    try {
      await this.saves.save(slotId, this.world, this.getSaveExtras());
      if (!silent) this.sound.playClick();
      const where = this.saves.isCloud ? 'in der Cloud' : 'lokal';
      const label = slotId === 'auto' ? 'Automatisch gespeichert' : 'Spielstand gespeichert';
      this.hud.showSaveToast(`${label} (${where}).`);
    } catch (err) {
      if (!silent) {
        const msg = err instanceof Error ? err.message : 'Speichern fehlgeschlagen.';
        this.hud.showSaveToast(msg, true);
      }
    }
  }

  private async loadFromSlot(slotId: SlotId): Promise<void> {
    try {
      const payload = await this.saves.load(slotId);
      const loadedWorld = WorldState.fromSnapshot(payload.world);
      this.attachWorld(loadedWorld, payload.extras, true);
      this.sound.playBuildComplete();
      this.hud.showSaveToast('Spielstand geladen.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Laden fehlgeschlagen.';
      this.hud.showSaveToast(msg, true);
    }
  }

  private async continueLatest(): Promise<void> {
    let best: SlotId | null = null;
    let bestTime = -1;
    for (const id of SLOT_IDS) {
      const m = this.saves.state.slots[id];
      if (!m) continue;
      const t = m.updatedAt?.getTime() ?? 0;
      if (t >= bestTime) {
        bestTime = t;
        best = id;
      }
    }
    if (best) await this.loadFromSlot(best);
  }

  private raycastTerrain(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.sceneMgr.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.sceneMgr.camera);
    return this.world.terrain.raycastTerrain(
      this.raycaster.ray.origin,
      this.raycaster.ray.direction,
      this.cursorHit
    );
  }

  private bindInput(): void {
    const dom = this.sceneMgr.renderer.domElement;

    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('contextmenu', (e) => {
      if (this.isRightPointerDown || performance.now() < this.suppressContextMenuUntil) {
        e.preventDefault();
      }
    });
    window.addEventListener('blur', () => {
      this.isBoxDragging = false;
      this.isRightPointerDown = false;
      this.rightDidDrag = false;
      this.boxEl.style.display = 'none';
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && this.started) {
        void this.saveToSlot('auto', true);
      }
    });

    dom.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      if (!this.started) return;

      if (e.button === 2) {
        this.isRightPointerDown = true;
        this.rightDownX = e.clientX;
        this.rightDownY = e.clientY;
        this.rightDidDrag = false;
        return;
      }

      if (e.button === 0) {
        if (this.placementType) {
          const hit = this.raycastTerrain(e.clientX, e.clientY);
          if (hit && this.world.canPlaceBuilding(this.placementType, 0, hit.x, hit.z)) {
            const b = this.world.placeBuildingOrder(
              this.placementType,
              0,
              hit.x,
              hit.z,
              this.selection.unitIds
            );
            if (b) {
              this.sound.playClick();
              this.particles.burst(b.x, b.y + 0.6, b.z, 16, 0xffd278, 3.0, 0.4);
              this.placementType = null;
              this.hud.setPlacementHighlight(null);
              this.buildings.setPlacementGhost(null);
            }
          }
          return;
        }

        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.isBoxDragging = true;
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.placementType && this.started) {
        const hit = this.raycastTerrain(e.clientX, e.clientY);
        if (hit) {
          const valid = this.world.canPlaceBuilding(this.placementType, 0, hit.x, hit.z);
          this.buildings.setPlacementGhost(this.placementType, hit.x, hit.y, hit.z, valid);
        }
      }

      if (this.isRightPointerDown && !this.rightDidDrag) {
        if (Math.hypot(e.clientX - this.rightDownX, e.clientY - this.rightDownY) > 10) {
          this.rightDidDrag = true;
        }
      }

      if (this.isBoxDragging) {
        const dx = Math.abs(e.clientX - this.dragStartX);
        const dy = Math.abs(e.clientY - this.dragStartY);
        if (dx > 8 || dy > 8) {
          this.boxEl.style.display = 'block';
          this.boxEl.style.left = `${Math.min(this.dragStartX, e.clientX)}px`;
          this.boxEl.style.top = `${Math.min(this.dragStartY, e.clientY)}px`;
          this.boxEl.style.width = `${dx}px`;
          this.boxEl.style.height = `${dy}px`;
        }
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 2 && this.isRightPointerDown) {
        const wasDrag = this.rightDidDrag;
        this.isRightPointerDown = false;
        this.rightDidDrag = false;
        if (wasDrag) {
          this.suppressContextMenuUntil = performance.now() + 120;
          return;
        }
        if (!this.started) return;
        if (this.placementType) {
          this.placementType = null;
          this.hud.setPlacementHighlight(null);
          this.buildings.setPlacementGhost(null);
          return;
        }
        const hit = this.raycastTerrain(e.clientX, e.clientY);
        if (hit) this.handleRightClick(hit.x, hit.z, e.clientX, e.clientY);
        return;
      }

      if (!this.isBoxDragging) return;
      this.isBoxDragging = false;
      this.boxEl.style.display = 'none';
      if (e.button !== 0 || !this.started) return;

      const dx = Math.abs(e.clientX - this.dragStartX);
      const dy = Math.abs(e.clientY - this.dragStartY);
      if (dx > 10 || dy > 10) {
        this.selectUnitsInScreenRect(
          Math.min(this.dragStartX, e.clientX),
          Math.min(this.dragStartY, e.clientY),
          Math.max(this.dragStartX, e.clientX),
          Math.max(this.dragStartY, e.clientY)
        );
      } else {
        const hit = this.raycastTerrain(e.clientX, e.clientY);
        if (hit) this.selectSingleAtWorld(hit.x, hit.z);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        this.placementType = null;
        this.hud.setPlacementHighlight(null);
        this.buildings.setPlacementGhost(null);
      } else if (e.code === 'Space' && this.started) {
        e.preventDefault();
        const tc = this.world.buildings.find((b) => b.factionId === 0 && b.type === 'town_center');
        if (tc) this.camCtrl.jumpTo(tc.x, tc.z);
      }
    });
  }

  private selectUnitsInScreenRect(x0: number, y0: number, x1: number, y1: number): void {
    const cam = this.sceneMgr.camera;
    const rect = this.sceneMgr.renderer.domElement.getBoundingClientRect();
    const proj = new THREE.Vector3();
    const ids: number[] = [];

    for (const u of this.world.units) {
      if (u.factionId !== 0) continue;
      proj.set(u.x, u.y + 0.8, u.z).project(cam);
      if (proj.z < -1 || proj.z > 1) continue;
      const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) {
        ids.push(u.id);
      }
    }

    this.selectedIdSet.clear();
    if (ids.length > 0) {
      ids.forEach((id) => this.selectedIdSet.add(id));
      this.selection = { kind: 'units', unitIds: ids, buildingId: null, resourceId: null };
      this.sound.playClick();
    } else {
      this.selection = { kind: 'none', unitIds: [], buildingId: null, resourceId: null };
    }
  }

  private selectSingleAtWorld(x: number, z: number): void {
    this.selectedIdSet.clear();

    // 1. Friendly unit
    let bestU = null;
    let bestUD = 2.6;
    for (const u of this.world.units) {
      if (u.factionId !== 0) continue;
      const d = dist2D(x, z, u.x, u.z);
      if (d < bestUD) {
        bestUD = d;
        bestU = u;
      }
    }
    if (bestU) {
      this.selectedIdSet.add(bestU.id);
      this.selection = { kind: 'units', unitIds: [bestU.id], buildingId: null, resourceId: null };
      this.sound.playClick();
      return;
    }

    // 2. Building
    for (const b of this.world.buildings) {
      if (dist2D(x, z, b.x, b.z) < b.radius + 0.9) {
        this.selection = { kind: 'building', unitIds: [], buildingId: b.id, resourceId: null };
        this.sound.playClick();
        return;
      }
    }

    // 3. Resource node
    for (const n of this.world.nodes) {
      if (n.depleted) continue;
      if (dist2D(x, z, n.x, n.z) < 2.2) {
        this.selection = { kind: 'resource', unitIds: [], buildingId: null, resourceId: n.id };
        return;
      }
    }

    this.selection = { kind: 'none', unitIds: [], buildingId: null, resourceId: null };
  }

  private pickUnitAtScreen(
    clientX: number,
    clientY: number,
    predicate: (u: WorldState['units'][number]) => boolean,
    maxPx = 34
  ): WorldState['units'][number] | null {
    const cam = this.sceneMgr.camera;
    const rect = this.sceneMgr.renderer.domElement.getBoundingClientRect();
    const proj = new THREE.Vector3();
    let best: WorldState['units'][number] | null = null;
    let bestPx = maxPx;

    for (const u of this.world.units) {
      if (u.hp <= 0 || !predicate(u)) continue;
      if (u.factionId !== 0 && this.world.getFogAt(u.x, u.z) < 2) continue;
      proj.set(u.x, u.y + 0.9, u.z).project(cam);
      if (proj.z < -1 || proj.z > 1) continue;
      const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestPx) {
        bestPx = d;
        best = u;
      }
    }
    return best;
  }

  private pickWildlifeAtScreen(clientX: number, clientY: number, maxPx = 38): WorldState['wildlife'][number] | null {
    const cam = this.sceneMgr.camera;
    const rect = this.sceneMgr.renderer.domElement.getBoundingClientRect();
    const proj = new THREE.Vector3();
    let best: WorldState['wildlife'][number] | null = null;
    let bestPx = maxPx;

    for (const w of this.world.wildlife) {
      if (!w.alive || this.world.getFogAt(w.x, w.z) < 2) continue;
      proj.set(w.x, w.y + 0.55, w.z).project(cam);
      if (proj.z < -1 || proj.z > 1) continue;
      const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestPx) {
        bestPx = d;
        best = w;
      }
    }
    return best;
  }

  private handleRightClick(x: number, z: number, clientX?: number, clientY?: number): void {
    if (this.selection.kind === 'building' && this.selection.buildingId) {
      const b = this.world.buildingById.get(this.selection.buildingId);
      if (b && b.factionId === 0) {
        b.rallyX = x;
        b.rallyZ = z;
        this.particles.burst(x, this.world.terrain.getHeightAt(x, z) + 0.3, z, 6, 0x60a5fa, 1.5, 0.32);
      }
      return;
    }

    if (this.selection.kind !== 'units' || this.selection.unitIds.length === 0) return;

    const selected = this.selection.unitIds
      .map((id) => this.world.unitById.get(id))
      .filter((u): u is NonNullable<typeof u> => Boolean(u && u.factionId === 0));
    if (selected.length === 0) return;

    // 1. Rival / enemy unit (screen-space 3D picking first, then ground fallback; auto-declares war if not allied)
    const isAttackableFaction = (fid: number): boolean =>
      fid !== 0 && this.world.factions[fid]?.diplomacy !== 'allied';

    let targetUnit =
      clientX !== undefined && clientY !== undefined
        ? this.pickUnitAtScreen(clientX, clientY, (u) => isAttackableFaction(u.factionId), 36)
        : null;
    if (!targetUnit) {
      let bestD = 3.2;
      for (const u of this.world.units) {
        if (u.hp <= 0 || !isAttackableFaction(u.factionId)) continue;
        if (this.world.getFogAt(u.x, u.z) < 2) continue;
        const d = dist2D(x, z, u.x, u.z);
        if (d < bestD) {
          bestD = d;
          targetUnit = u;
        }
      }
    }
    if (targetUnit) {
      if (!this.world.isHostile(0, targetUnit.factionId)) {
        this.world.declareWar(targetUnit.factionId);
        this.sound.playRaidHorn();
      } else {
        this.sound.playClick();
      }
      selected.forEach((u) => this.world.commandAttackUnit(u, targetUnit!));
      this.particles.burst(targetUnit.x, targetUnit.y + 0.8, targetUnit.z, 10, 0xef4444, 2.4, 0.36);
      return;
    }

    // 2. Wildlife (hunt — screen-space picking first so deer/wolves are easy to click at any camera angle)
    const wild =
      (clientX !== undefined && clientY !== undefined
        ? this.pickWildlifeAtScreen(clientX, clientY, 40)
        : null) ??
      this.world.wildlife.find((w) => w.alive && dist2D(x, z, w.x, w.z) < 3.0);
    if (wild) {
      this.sound.playClick();
      selected.forEach((u) => this.world.commandHunt(u, wild));
      this.particles.burst(wild.x, wild.y + 0.6, wild.z, 8, 0xfbbf24, 1.8, 0.32);
      return;
    }

    // 3. Building (build/farm/research/attack — ground footprint or screen-space roof click; auto-declares war if not allied)
    let bld = this.world.buildings.find((b) => dist2D(x, z, b.x, b.z) < b.radius + 1.2);
    if (!bld && clientX !== undefined && clientY !== undefined) {
      const cam = this.sceneMgr.camera;
      const rect = this.sceneMgr.renderer.domElement.getBoundingClientRect();
      const proj = new THREE.Vector3();
      let bestPx = 44;
      for (const b of this.world.buildings) {
        if (b.hp <= 0) continue;
        if (b.factionId !== 0 && this.world.getFogAt(b.x, b.z) < 1) continue;
        proj.set(b.x, b.y + 1.8, b.z).project(cam);
        if (proj.z < -1 || proj.z > 1) continue;
        const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
        const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
        const d = Math.hypot(sx - clientX, sy - clientY);
        if (d < bestPx) {
          bestPx = d;
          bld = b;
        }
      }
    }
    if (bld) {
      if (bld.factionId === 0) {
        if (!bld.isComplete || bld.type === 'farm') {
          selected.forEach((u) => this.world.commandBuild(u, bld));
        } else if (bld.type === 'shrine') {
          selected.forEach((u) =>
            u.type === 'scholar' ? this.world.commandResearch(u, bld) : this.world.commandMove(u, x, z)
          );
        } else {
          this.issueMoveOrder(x, z);
        }
      } else if (isAttackableFaction(bld.factionId)) {
        if (!this.world.isHostile(0, bld.factionId)) {
          this.world.declareWar(bld.factionId);
          this.sound.playRaidHorn();
        } else {
          this.sound.playClick();
        }
        selected.forEach((u) => this.world.commandAttackBuilding(u, bld));
        this.particles.burst(bld.x, bld.y + 1.5, bld.z, 12, 0xef4444, 2.8, 0.4);
      }
      return;
    }

    // 4. Resource node (gather)
    const node = this.world.nodes.find((n) => !n.depleted && dist2D(x, z, n.x, n.z) < 2.6);
    if (node) {
      selected.forEach((u) => this.world.commandGather(u, node));
      this.particles.burst(node.x, node.y + 0.8, node.z, 6, 0x86efac, 1.8, 0.3);
      return;
    }

    // 5. Move in formation
    this.issueMoveOrder(x, z);
  }

  private issueMoveOrder(x: number, z: number): void {
    const selected = this.selection.unitIds
      .map((id) => this.world.unitById.get(id))
      .filter((u): u is NonNullable<typeof u> => Boolean(u && u.factionId === 0));
    if (selected.length === 0) return;

    const targets = this.world.nav.computeFormationTargets(x, z, selected.length, 1.6);
    selected.forEach((u, i) => this.world.commandMove(u, targets[i].x, targets[i].z));
    this.particles.burst(x, this.world.terrain.getHeightAt(x, z) + 0.25, z, 7, 0x60a5fa, 1.8, 0.3);
  }

  private drainSimEvents(): void {
    for (let i = 0; i < this.world.events.length; i++) {
      const ev = this.world.events[i];
      switch (ev.type) {
        case 'chop':
          this.particles.burst(ev.x, ev.y, ev.z, 4, 0x9c6e3b, 2.6, 0.26);
          if (this.started) this.sound.playChop();
          break;
        case 'mine':
          this.particles.burst(ev.x, ev.y, ev.z, 5, 0xffd268, 3.0, 0.24);
          if (this.started) this.sound.playMine();
          break;
        case 'arrow':
          if (this.started) this.sound.playArrow();
          break;
        case 'sword':
          this.particles.burst(ev.x, ev.y, ev.z, 5, 0xff8080, 2.8, 0.28);
          if (this.started) this.sound.playSword();
          break;
        case 'hit_spark':
          this.particles.burst(ev.x, ev.y, ev.z, 4, 0x7dd3fc, 2.0, 0.3);
          break;
        case 'build_complete':
          this.particles.burst(ev.x, ev.y, ev.z, 22, 0xf5d06c, 4.2, 0.45);
          if (this.started && ev.factionId === 0) this.sound.playBuildComplete();
          break;
        case 'birth':
          this.particles.burst(ev.x, ev.y, ev.z, 12, 0x6ee7b7, 2.8, 0.38);
          if (this.started && ev.factionId === 0) this.sound.playBirth();
          break;
        case 'raid':
          if (this.started) this.sound.playRaidHorn();
          break;
        case 'tech':
        case 'epoch':
        case 'celebrate':
          this.particles.burst(ev.x, ev.y, ev.z, 42, 0xffd666, 6.2, 0.58);
          if (this.started && ev.factionId === 0) this.sound.playEpochFanfare();
          break;
      }
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    // 1. Camera (gentle scenic orbit on Welcome screen)
    this.camCtrl.update(rawDt, this.world.terrain, !this.started);

    // 2. Simulation tick
    const simDt = this.started ? rawDt * this.simSpeed : rawDt * 0.45;
    if (simDt > 0) {
      this.world.step(simDt);
      if (this.started) this.ai.update(this.world, simDt);
      this.drainSimEvents();
    }

    // 2b. Periodic cloud/local autosave (every 60s real time while playing)
    if (this.started) {
      this.autoSaveTimer += rawDt;
      if (this.autoSaveTimer >= 60) {
        this.autoSaveTimer = 0;
        void this.saveToSlot('auto', true);
      }
    }

    // 3. 3D Visual updates
    this.env.update(rawDt, this.world, this.camCtrl.target);
    this.foliage.update(rawDt, this.world);
    this.buildings.update(this.world, this.selection.buildingId, this.env.nightFactor, now * 0.001);
    this.units.update(this.world, this.selectedIdSet, this.sceneMgr.camera.quaternion);
    this.particles.update(rawDt, this.world, this.sceneMgr.camera.quaternion);

    // 4. Render frame
    this.sceneMgr.render(rawDt);

    // 5. Throttled HUD & Minimap updates (no DOM thrashing!)
    if (now - this.lastHudTime >= 150) {
      this.lastHudTime = now;
      this.hud.update(this.world, this.selection, this.sceneMgr.fps);
    }
    if (now - this.lastMinimapTime >= 66) {
      this.lastMinimapTime = now;
      this.hud.minimap.draw(this.world, this.camCtrl.getViewportGroundCorners());
    }
  };
}

new GameApp();
