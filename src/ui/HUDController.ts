import { QUALITY_PRESETS, QualityPreset } from '../core/Config';
import {
  BuildingType,
  CivFocus,
  EpochNumber,
  ResourceKey,
  SelectionState,
  TimePreset,
  UnitType,
} from '../core/Types';
import {
  BUILDING_DEFS,
  BUILDING_ORDER,
  canAfford,
  EPOCHS,
  formatYear,
  getCostString,
  RESOURCE_META,
  TECH_DEFS,
  UNIT_DEFS,
} from '../data/CivilizationData';
import { WorldState } from '../sim/WorldState';
import { SaveState, SLOT_IDS, SlotId } from '../persistence/SaveManager';
import { Minimap } from './Minimap';
import { iconSpan, SVG_ICONS } from './SVGIcons';

export interface HUDCallbacks {
  onStartGame: () => void;
  onNewWorld: () => void;
  onSelectPlacement: (type: BuildingType | null) => void;
  onTrainUnit: (buildingId: number, type: UnitType) => void;
  onResearchTech: (buildingId: number, techId: string) => void;
  onAdvanceEpoch: () => void;
  onTrade: (sell: ResourceKey, buy: ResourceKey) => void;
  onSetSpeed: (speed: number) => void;
  onCycleTime: () => void;
  onCycleQuality: () => void;
  onToggleMute: () => void;
  onToggleAutoWork: () => void;
  onSetFocus: (focus: CivFocus) => void;
  onJumpTo: (x: number, z: number) => void;
  onSendGift: (factionId: number) => void;
  onToggleTrade: (factionId: number) => void;
  onDeclareWar: (factionId: number) => void;
  onContinueSandbox: () => void;
  onSaveSlot: (slotId: SlotId) => void;
  onLoadSlot: (slotId: SlotId) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onContinueLatest: () => void;
}

interface ActionBtnRef {
  el: HTMLButtonElement;
  cost: Partial<Record<ResourceKey, number>>;
  minEpoch: EpochNumber;
  baseLocked: boolean;
}

export class HUDController {
  private readonly root: HTMLElement;
  private readonly cb: HUDCallbacks;
  public readonly minimap: Minimap;

  private resValEls: Record<ResourceKey, HTMLElement>;
  private resRateEls: Record<ResourceKey, HTMLElement>;
  private popMainEl!: HTMLElement;
  private moraleLabelEl!: HTMLElement;
  private growthBarEl!: HTMLElement;
  private epochTitleEl!: HTMLElement;
  private epochYearEl!: HTMLElement;
  private epochBtn!: HTMLButtonElement;
  private fpsEl!: HTMLElement;
  private speedBtns: HTMLButtonElement[] = [];
  private timeBtn!: HTMLButtonElement;
  private qualityBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private chronicleListEl!: HTMLElement;
  private lastChronicleId = -1;

  private selIconEl!: HTMLElement;
  private selTitleEl!: HTMLElement;
  private selMetaEl!: HTMLElement;
  private selHpFillEl!: HTMLElement;
  private selProgWrapEl!: HTMLElement;
  private selProgFillEl!: HTMLElement;
  private autoWorkBtn!: HTMLButtonElement;
  private focusSelect!: HTMLSelectElement;

  private actionHeaderEl!: HTMLElement;
  private actionGridEl!: HTMLElement;
  private actionTooltipEl!: HTMLElement;
  private actionBtnRefs: ActionBtnRef[] = [];
  private lastActionSignature = '';

  private placeBannerEl!: HTMLElement;
  private diploModalEl!: HTMLElement;
  private diploBodyEl!: HTMLElement;
  private saveModalEl!: HTMLElement;
  private saveBodyEl!: HTMLElement;
  private saveToastEl!: HTMLElement;
  private saveToastTimer = 0;
  private continueBtn!: HTMLButtonElement;
  private welcomeEl!: HTMLElement;
  private victoryEl!: HTMLElement;
  private victoryTitleEl!: HTMLElement;
  private victoryMsgEl!: HTMLElement;
  private diploOpen = false;
  private saveOpen = false;
  private activePlacement: BuildingType | null = null;

  constructor(root: HTMLElement, world: WorldState, callbacks: HUDCallbacks) {
    this.root = root;
    this.cb = callbacks;
    this.minimap = new Minimap(world);
    this.resValEls = {} as Record<ResourceKey, HTMLElement>;
    this.resRateEls = {} as Record<ResourceKey, HTMLElement>;
    this.buildDOM();
  }

  private el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string
  ): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  private formatCostText(cost: Partial<Record<ResourceKey, number>>): string {
    const parts: string[] = [];
    if (cost.food) parts.push(`${cost.food} Nahrung`);
    if (cost.wood) parts.push(`${cost.wood} Holz`);
    if (cost.stone) parts.push(`${cost.stone} Stein`);
    if (cost.ore) parts.push(`${cost.ore} Erz`);
    if (cost.knowledge) parts.push(`${cost.knowledge} Wissen`);
    return parts.join(' · ');
  }

  private buildDOM(): void {
    this.root.innerHTML = '';

    // 1. Ultra-Slim Top Bar (40px, obsidian-gold with custom vector SVGs)
    const top = this.el('div', 'top-bar glass');
    const resStrip = this.el('div', 'res-strip');
    for (const key of ['food', 'wood', 'stone', 'ore', 'knowledge'] as ResourceKey[]) {
      const meta = RESOURCE_META[key];
      const pill = this.el('div', 'res-pill');
      pill.title = meta.label;
      pill.appendChild(iconSpan(key, 'svg-ico svg-ico-sm'));
      const val = this.el('span', 'res-val', '0');
      const rate = this.el('span', 'res-rate', '+0');
      pill.append(val, rate);
      resStrip.appendChild(pill);
      this.resValEls[key] = val;
      this.resRateEls[key] = rate;
    }

    const popBox = this.el('div', 'pop-box');
    popBox.appendChild(iconSpan('pop', 'svg-ico svg-ico-sm'));
    this.popMainEl = this.el('span', 'pop-main', '0/0');
    const moraleWrap = this.el('div', 'morale-wrap');
    this.moraleLabelEl = this.el('span', 'morale-label', '78%');
    const miniBar = this.el('div', 'mini-bar');
    this.growthBarEl = this.el('div', 'mini-bar-fill');
    miniBar.appendChild(this.growthBarEl);
    moraleWrap.append(this.moraleLabelEl, miniBar);
    popBox.append(this.popMainEl, moraleWrap);
    resStrip.appendChild(popBox);

    const epochCenter = this.el('div', 'epoch-center');
    const epochBadge = this.el('div', 'epoch-badge');
    this.epochTitleEl = this.el('span', 'epoch-title', 'Altsteinzeit');
    this.epochYearEl = this.el('span', 'epoch-year', '12.000 v. Chr.');
    epochBadge.append(this.epochTitleEl, this.epochYearEl);

    this.epochBtn = this.el('button', 'btn-gold', 'Aufstieg');
    this.epochBtn.addEventListener('click', () => this.cb.onAdvanceEpoch());
    epochCenter.append(epochBadge, this.epochBtn);

    const util = this.el('div', 'util-strip');
    for (const [label, spd] of [
      ['', 0],
      ['1x', 1],
      ['2x', 2],
      ['3x', 3],
    ] as const) {
      const b = this.el('button', 'util-btn', label);
      if (spd === 0) {
        b.appendChild(iconSpan('pause', 'svg-ico svg-ico-sm'));
        b.title = 'Pause';
      }
      if (spd === 1) b.classList.add('active');
      b.addEventListener('click', () => {
        this.speedBtns.forEach((sb) => sb.classList.remove('active'));
        b.classList.add('active');
        this.cb.onSetSpeed(spd);
      });
      this.speedBtns.push(b);
      util.appendChild(b);
    }

    this.timeBtn = this.el('button', 'util-btn');
    this.timeBtn.append(iconSpan('sun', 'svg-ico svg-ico-sm'), this.el('span', '', 'Zyklus'));
    this.timeBtn.addEventListener('click', () => this.cb.onCycleTime());

    this.qualityBtn = this.el('button', 'util-btn', 'Ultra');
    this.qualityBtn.addEventListener('click', () => this.cb.onCycleQuality());

    this.muteBtn = this.el('button', 'util-btn');
    this.muteBtn.appendChild(iconSpan('volume', 'svg-ico svg-ico-sm'));
    this.muteBtn.addEventListener('click', () => this.cb.onToggleMute());

    const diploBtn = this.el('button', 'util-btn');
    diploBtn.append(iconSpan('diplomacy', 'svg-ico svg-ico-sm'), this.el('span', '', 'Diplo'));
    diploBtn.addEventListener('click', () => {
      this.diploOpen = !this.diploOpen;
      if (this.diploOpen) {
        this.saveOpen = false;
        this.saveModalEl.classList.remove('open');
      }
      this.diploModalEl.classList.toggle('open', this.diploOpen);
    });

    const saveBtn = this.el('button', 'util-btn');
    saveBtn.append(iconSpan('save', 'svg-ico svg-ico-sm'), this.el('span', '', 'Speicher'));
    saveBtn.title = 'Spielstände (Cloud & Lokal)';
    saveBtn.addEventListener('click', () => {
      this.saveOpen = !this.saveOpen;
      if (this.saveOpen) {
        this.diploOpen = false;
        this.diploModalEl.classList.remove('open');
      }
      this.saveModalEl.classList.toggle('open', this.saveOpen);
    });

    this.fpsEl = this.el('div', 'fps-badge', '60 FPS');
    util.append(this.timeBtn, this.qualityBtn, this.muteBtn, diploBtn, saveBtn, this.fpsEl);

    top.append(resStrip, epochCenter, util);
    this.root.appendChild(top);

    // 2. Subtle Borderless Floating Chronicle
    const chron = this.el('div', 'chronicle-box');
    const chronHead = this.el('div', 'chronicle-head');
    chronHead.append(this.el('span', '', 'CHRONIK'), this.el('span', '', 'LEERTASTE: ZENTRUM'));
    this.chronicleListEl = this.el('div', 'chronicle-list');
    chron.append(chronHead, this.chronicleListEl);
    this.root.appendChild(chron);

    // 3. Placement toast banner
    this.placeBannerEl = this.el(
      'div',
      'place-banner glass',
      'Linksklick: Gebäude errichten · Rechtsklick / ESC: Abbrechen'
    );
    this.root.appendChild(this.placeBannerEl);

    // 4. Compact Bottom Command Dock
    const dock = this.el('div', 'bottom-dock');

    const sel = this.el('div', 'sel-panel glass');
    const titleRow = this.el('div', 'sel-title-row');
    this.selIconEl = iconSpan('town_center', 'svg-ico');
    this.selTitleEl = this.el('div', 'sel-title', 'Bund des Nordlichts');
    titleRow.append(this.selIconEl, this.selTitleEl);

    this.selMetaEl = this.el('div', 'sel-meta', 'Wähle Siedler, Truppen oder Gebäude.');
    const hpWrap = this.el('div', 'hp-bar');
    this.selHpFillEl = this.el('div', 'hp-bar-fill');
    this.selHpFillEl.style.width = '100%';
    hpWrap.appendChild(this.selHpFillEl);

    this.selProgWrapEl = this.el('div', 'prog-bar');
    this.selProgFillEl = this.el('div', 'prog-bar-fill');
    this.selProgWrapEl.style.display = 'none';
    this.selProgWrapEl.appendChild(this.selProgFillEl);

    const autoRow = this.el('div', 'autowork-row');
    this.autoWorkBtn = this.el('button', 'util-btn active', 'Auto-Arbeit: AN');
    this.autoWorkBtn.style.height = '24px';
    this.autoWorkBtn.addEventListener('click', () => this.cb.onToggleAutoWork());

    this.focusSelect = this.el('select', 'focus-select');
    const focuses: Array<[CivFocus, string]> = [
      ['balanced', 'Balance'],
      ['food', 'Nahrung'],
      ['wood', 'Holz'],
      ['knowledge', 'Wissen'],
      ['defense', 'Schutz'],
    ];
    for (const [val, label] of focuses) {
      const opt = this.el('option', '', label);
      opt.value = val;
      this.focusSelect.appendChild(opt);
    }
    this.focusSelect.addEventListener('change', () => {
      this.cb.onSetFocus(this.focusSelect.value as CivFocus);
    });
    autoRow.append(this.autoWorkBtn, this.focusSelect);
    sel.append(titleRow, this.selMetaEl, hpWrap, this.selProgWrapEl, autoRow);

    // Action Bar with floating hover tooltip
    const actionWrap = this.el('div', 'action-wrap');
    this.actionTooltipEl = this.el('div', 'action-tooltip glass');
    const act = this.el('div', 'action-panel glass');
    this.actionHeaderEl = this.el('div', 'action-header');
    this.actionHeaderEl.append(
      this.el('span', '', 'SIEDLUNGSBAU'),
      this.el('span', '', 'HOVER FÜR DETAILS')
    );
    this.actionGridEl = this.el('div', 'action-grid');
    act.append(this.actionHeaderEl, this.actionGridEl);
    actionWrap.append(this.actionTooltipEl, act);

    // Ornate Bronze-Framed Minimap with N Compass
    const mm = this.el('div', 'minimap-panel glass');
    mm.append(this.minimap.canvas, this.el('div', 'minimap-compass', 'N'));

    dock.append(sel, actionWrap, mm);
    this.root.appendChild(dock);

    // 5. Diplomacy Drawer
    this.diploModalEl = this.el('div', 'diplo-modal glass');
    const dHead = this.el('div', 'action-header');
    dHead.append(this.el('span', '', 'DIPLOMATIE & REICHE'));
    const dClose = this.el('button', 'util-btn', '✕');
    dClose.addEventListener('click', () => {
      this.diploOpen = false;
      this.diploModalEl.classList.remove('open');
    });
    dHead.appendChild(dClose);
    this.diploBodyEl = this.el('div');
    this.diploBodyEl.style.display = 'flex';
    this.diploBodyEl.style.flexDirection = 'column';
    this.diploBodyEl.style.gap = '7px';
    this.diploModalEl.append(dHead, this.diploBodyEl);
    this.root.appendChild(this.diploModalEl);

    // 5b. Save/Load Drawer
    this.saveModalEl = this.el('div', 'diplo-modal glass');
    const sHead = this.el('div', 'action-header');
    sHead.append(this.el('span', '', 'SPIELSTÄNDE'));
    const sClose = this.el('button', 'util-btn', '✕');
    sClose.addEventListener('click', () => {
      this.saveOpen = false;
      this.saveModalEl.classList.remove('open');
    });
    sHead.appendChild(sClose);
    this.saveBodyEl = this.el('div');
    this.saveBodyEl.style.display = 'flex';
    this.saveBodyEl.style.flexDirection = 'column';
    this.saveBodyEl.style.gap = '7px';
    this.saveModalEl.append(sHead, this.saveBodyEl);
    this.root.appendChild(this.saveModalEl);

    this.saveToastEl = this.el('div', 'save-toast glass', '');
    this.root.appendChild(this.saveToastEl);

    // 6. Welcome Overlay
    this.welcomeEl = this.el('div', 'welcome-overlay');
    const wCard = this.el('div', 'welcome-card glass');
    wCard.appendChild(this.el('div', 'welcome-title', 'AETERNA'));
    wCard.appendChild(
      this.el(
        'div',
        'welcome-sub',
        'Chronik der Menschheit — Führe deinen Stamm von der Altsteinzeit bis zum Goldenen Zeitalter in einer detailreichen 3D-Welt mit echtem Tag/Nacht-Zyklus, Handel, Forschung und Diplomatie.'
      )
    );
    const cg = this.el('div', 'controls-grid');
    cg.innerHTML =
      '<div><b>WASD / Pfeile:</b> Kamera bewegen</div>' +
      '<div><b>Rechte Maustaste ziehen / Q &amp; E:</b> Karte drehen</div>' +
      '<div><b>Mausrad:</b> Panorama-Zoom</div>' +
      '<div><b>Linksklick / Ziehen:</b> Auswählen</div>' +
      '<div><b>Rechtsklick:</b> Bewegen / Sammeln / Bau</div>' +
      '<div><b>Leertaste:</b> Zum Dorfzentrum</div>';
    wCard.appendChild(cg);

    const wBtns = this.el('div', 'welcome-btns');
    this.continueBtn = this.el('button', 'btn-start', 'Fortsetzen');
    this.continueBtn.style.display = 'none';
    this.continueBtn.addEventListener('click', () => {
      this.cb.onContinueLatest();
    });
    const startBtn = this.el('button', 'btn-start', 'Zivilisation führen');
    startBtn.addEventListener('click', () => {
      this.welcomeEl.classList.add('hidden');
      this.cb.onStartGame();
    });
    const newBtn = this.el('button', 'btn-sec', 'Neue Welt');
    newBtn.addEventListener('click', () => this.cb.onNewWorld());
    wBtns.append(this.continueBtn, startBtn, newBtn);
    wCard.appendChild(wBtns);
    this.welcomeEl.appendChild(wCard);
    this.root.appendChild(this.welcomeEl);

    // 7. Victory Modal
    this.victoryEl = this.el('div', 'welcome-overlay hidden');
    const vCard = this.el('div', 'welcome-card glass');
    this.victoryTitleEl = this.el('div', 'welcome-title', 'SIEG');
    this.victoryMsgEl = this.el('div', 'welcome-sub', '');
    const vBtns = this.el('div', 'welcome-btns');
    const contBtn = this.el('button', 'btn-start', 'Weiterspielen');
    contBtn.addEventListener('click', () => {
      this.victoryEl.classList.add('hidden');
      this.cb.onContinueSandbox();
    });
    const restartBtn = this.el('button', 'btn-sec', 'Neue Welt');
    restartBtn.addEventListener('click', () => {
      this.victoryEl.classList.add('hidden');
      this.cb.onNewWorld();
    });
    vBtns.append(contBtn, restartBtn);
    vCard.append(this.victoryTitleEl, this.victoryMsgEl, vBtns);
    this.victoryEl.appendChild(vCard);
    this.root.appendChild(this.victoryEl);
  }

  private showTooltip(title: string, desc: string, extra?: string): void {
    this.actionTooltipEl.innerHTML = '';
    this.actionTooltipEl.append(
      this.el('span', 'tooltip-title', title),
      document.createTextNode(desc + (extra ? ` · ${extra}` : ''))
    );
    this.actionTooltipEl.classList.add('visible');
  }

  private hideTooltip(): void {
    this.actionTooltipEl.classList.remove('visible');
  }

  public setPlacementHighlight(type: BuildingType | null): void {
    this.activePlacement = type;
    this.placeBannerEl.classList.toggle('show', type !== null);
    this.lastActionSignature = '';
  }

  public setTimeLabel(preset: TimePreset): void {
    const labels: Record<TimePreset, string> = {
      cycle: 'Zyklus',
      morning: 'Morgen',
      noon: 'Mittag',
      golden: 'Gold',
      night: 'Nacht',
    };
    this.timeBtn.innerHTML = '';
    this.timeBtn.append(
      iconSpan(preset === 'night' ? 'moon' : 'sun', 'svg-ico svg-ico-sm'),
      this.el('span', '', labels[preset])
    );
  }

  public setQualityLabel(preset: QualityPreset): void {
    this.qualityBtn.textContent = QUALITY_PRESETS[preset].label;
  }

  public setMuted(muted: boolean): void {
    this.muteBtn.innerHTML = '';
    this.muteBtn.appendChild(iconSpan(muted ? 'mute' : 'volume', 'svg-ico svg-ico-sm'));
  }

  public hideWelcome(): void {
    this.welcomeEl.classList.add('hidden');
  }

  public closeSaveDrawer(): void {
    this.saveOpen = false;
    this.saveModalEl.classList.remove('open');
  }

  public showSaveToast(text: string, isError = false): void {
    this.saveToastEl.textContent = text;
    this.saveToastEl.classList.toggle('error', isError);
    this.saveToastEl.classList.add('show');
    window.clearTimeout(this.saveToastTimer);
    this.saveToastTimer = window.setTimeout(() => {
      this.saveToastEl.classList.remove('show');
    }, 2600);
  }

  public setSaveState(state: SaveState): void {
    const hasAny = SLOT_IDS.some((id) => Boolean(state.slots[id]));
    this.continueBtn.style.display = hasAny ? '' : 'none';

    this.saveBodyEl.innerHTML = '';

    // Account / storage card
    const accCard = this.el('div', 'diplo-card');
    const accRow = this.el('div', 'diplo-row');
    const accLabel = this.el('div', 'save-account');
    accLabel.appendChild(iconSpan('cloud', 'svg-ico svg-ico-sm'));
    if (state.user) {
      accLabel.appendChild(this.el('span', '', state.user.displayName));
    } else if (!state.ready) {
      accLabel.appendChild(this.el('span', '', 'Verbinde Cloud…'));
    } else {
      accLabel.appendChild(this.el('span', '', 'Nicht angemeldet (nur lokal)'));
    }
    const badge = this.el(
      'span',
      `tag ${state.user ? 'tag-cloud' : 'tag-local'}`,
      state.user ? 'CLOUD' : 'LOKAL'
    );
    accRow.append(accLabel, badge);
    accCard.appendChild(accRow);

    const accActions = this.el('div', 'diplo-actions');
    if (state.user) {
      const outBtn = this.el('button', 'util-btn', 'Abmelden');
      outBtn.disabled = state.busy;
      outBtn.addEventListener('click', () => this.cb.onSignOut());
      accActions.appendChild(outBtn);
    } else {
      const inBtn = this.el('button', 'util-btn active', 'Mit Google anmelden');
      inBtn.disabled = state.busy || !state.ready;
      inBtn.addEventListener('click', () => this.cb.onSignIn());
      accActions.appendChild(inBtn);
    }
    accCard.appendChild(accActions);
    this.saveBodyEl.appendChild(accCard);

    if (state.error) {
      this.saveBodyEl.appendChild(this.el('div', 'save-error', state.error));
    }

    // Slot cards
    const slotLabels: Record<SlotId, string> = {
      auto: 'Autosave (alle 60 s)',
      slot1: 'Spielstand 1',
      slot2: 'Spielstand 2',
      slot3: 'Spielstand 3',
    };
    const dateFmt = new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

    for (const id of SLOT_IDS) {
      const meta = state.slots[id];
      const card = this.el('div', 'diplo-card');
      const row = this.el('div', 'diplo-row');
      row.appendChild(this.el('strong', '', slotLabels[id]));
      if (meta) {
        const ts = meta.updatedAt ? dateFmt.format(meta.updatedAt) : '—';
        row.appendChild(this.el('span', 'save-meta', ts));
      }
      card.appendChild(row);

      if (meta) {
        const kb = Math.max(1, Math.round(meta.payloadBytes / 1024));
        card.appendChild(
          this.el(
            'div',
            'save-meta',
            `${meta.label} · ${meta.yearText} · ${meta.population} Einw. · ${kb} KB`
          )
        );
      } else {
        card.appendChild(this.el('div', 'save-meta', 'Leer'));
      }

      const acts = this.el('div', 'diplo-actions');
      if (id !== 'auto') {
        const saveSlotBtn = this.el('button', 'util-btn', meta ? 'Überschreiben' : 'Speichern');
        saveSlotBtn.disabled = state.busy;
        saveSlotBtn.addEventListener('click', () => this.cb.onSaveSlot(id));
        acts.appendChild(saveSlotBtn);
      } else {
        const saveAutoBtn = this.el('button', 'util-btn', 'Jetzt sichern');
        saveAutoBtn.disabled = state.busy;
        saveAutoBtn.addEventListener('click', () => this.cb.onSaveSlot('auto'));
        acts.appendChild(saveAutoBtn);
      }
      if (meta) {
        const loadBtn = this.el('button', 'util-btn active', 'Laden');
        loadBtn.disabled = state.busy;
        loadBtn.addEventListener('click', () => this.cb.onLoadSlot(id));
        acts.appendChild(loadBtn);
      }
      card.appendChild(acts);
      this.saveBodyEl.appendChild(card);
    }
  }

  public update(world: WorldState, sel: SelectionState, fps: number): void {
    const player = world.factions[0];

    for (const key of ['food', 'wood', 'stone', 'ore', 'knowledge'] as ResourceKey[]) {
      this.resValEls[key].textContent = Math.floor(player.resources[key]).toString();
      const rate = Math.round(player.rates[key]);
      this.resRateEls[key].textContent = rate >= 0 ? `+${rate}` : `${rate}`;
    }

    this.popMainEl.textContent = `${player.population}/${player.popCap}`;
    this.moraleLabelEl.textContent = `${Math.round(player.prosperity)}%`;
    this.growthBarEl.style.width = `${Math.round(player.growthProgress * 100)}%`;

    this.epochTitleEl.textContent = EPOCHS[player.epoch].name;
    this.epochYearEl.textContent = formatYear(world.currentYear);

    const epQueue = world.isEpochQueued(0);
    if (player.epoch >= 5) {
      this.epochBtn.textContent = 'Goldenes Zeitalter';
      this.epochBtn.disabled = true;
    } else if (epQueue.active) {
      this.epochBtn.textContent = `Aufstieg ${Math.round(epQueue.progress * 100)}%`;
      this.epochBtn.disabled = true;
    } else {
      const next = EPOCHS[(player.epoch + 1) as EpochNumber];
      this.epochBtn.textContent = `${next.name} ↑`;
      this.epochBtn.title = `Kosten: ${getCostString(next.advanceCost)}`;
      this.epochBtn.disabled = !canAfford(player.resources, next.advanceCost);
    }

    this.fpsEl.textContent = `${fps} FPS`;
    this.autoWorkBtn.textContent = `Auto-Arbeit: ${player.autoWork ? 'AN' : 'AUS'}`;
    this.autoWorkBtn.classList.toggle('active', player.autoWork);

    const topChronId = world.chronicle[0]?.id ?? -1;
    if (topChronId !== this.lastChronicleId) {
      this.lastChronicleId = topChronId;
      this.chronicleListEl.innerHTML = '';
      for (const c of world.chronicle.slice(0, 4)) {
        const item = this.el('div', 'chronicle-item');
        item.append(this.el('span', 'chronicle-year', c.yearText), document.createTextNode(c.text));
        if (c.x !== undefined && c.z !== undefined) {
          const cx = c.x;
          const cz = c.z;
          item.addEventListener('click', () => this.cb.onJumpTo(cx, cz));
        }
        this.chronicleListEl.appendChild(item);
      }
    }

    this.updateSelectionCard(world, sel);

    const selBld = sel.kind === 'building' && sel.buildingId ? world.buildingById.get(sel.buildingId) : undefined;
    const sig = `${sel.kind}_${selBld?.type ?? ''}_${selBld?.isComplete ?? ''}_${player.epoch}_${player.researchedTechs.size}_${this.activePlacement ?? ''}`;
    if (sig !== this.lastActionSignature) {
      this.lastActionSignature = sig;
      this.rebuildActionGrid(world, sel);
    } else {
      for (const ref of this.actionBtnRefs) {
        if (!ref.baseLocked) {
          ref.el.classList.toggle('cant-afford', !canAfford(player.resources, ref.cost));
        }
      }
    }

    if (this.diploOpen) {
      this.updateDiplomacyDrawer(world);
    }

    if (world.victory && !world.sandboxContinue && this.victoryEl.classList.contains('hidden')) {
      this.victoryTitleEl.textContent = world.victory.winnerId === 0 ? 'TRIUMPH' : 'ZEITALTER BEENDET';
      this.victoryMsgEl.textContent = world.victory.message;
      this.victoryEl.classList.remove('hidden');
    }
  }

  private updateSelectionCard(world: WorldState, sel: SelectionState): void {
    const f = world.factions[0];
    this.selProgWrapEl.style.display = 'none';

    if (sel.kind === 'building' && sel.buildingId) {
      const b = world.buildingById.get(sel.buildingId);
      if (b) {
        const def = BUILDING_DEFS[b.type];
        this.selIconEl.innerHTML = SVG_ICONS[b.type] ?? SVG_ICONS.town_center;
        this.selTitleEl.textContent = def.name;
        const status = b.isComplete
          ? b.queue.length > 0
            ? `Warteschlange: ${b.queue.length}`
            : def.desc
          : `Im Bau (${Math.round(b.progress * 100)}%)`;
        this.selMetaEl.textContent = `LP ${Math.round(b.hp)}/${b.maxHp} · ${status}`;
        this.selHpFillEl.style.width = `${Math.round((b.hp / b.maxHp) * 100)}%`;
        if (b.queue.length > 0) {
          this.selProgWrapEl.style.display = 'block';
          this.selProgFillEl.style.width = `${Math.round((b.queue[0].progress / b.queue[0].duration) * 100)}%`;
        }
        return;
      }
    }

    if (sel.kind === 'units' && sel.unitIds.length > 0) {
      if (sel.unitIds.length === 1) {
        const u = world.unitById.get(sel.unitIds[0]);
        if (u) {
          const def = UNIT_DEFS[u.type];
          this.selIconEl.innerHTML = SVG_ICONS[u.type] ?? SVG_ICONS.villager;
          this.selTitleEl.textContent = `${u.name} · ${def.name}`;
          const carry = u.carryAmount > 0 && u.carryType ? ` · ${u.carryAmount} ${RESOURCE_META[u.carryType].label}` : '';
          this.selMetaEl.textContent = `LP ${Math.round(u.hp)}/${u.maxHp} · Moral ${Math.round(u.morale)}%${carry}`;
          this.selHpFillEl.style.width = `${Math.round((u.hp / u.maxHp) * 100)}%`;
          return;
        }
      } else {
        this.selIconEl.innerHTML = SVG_ICONS.pop;
        this.selTitleEl.textContent = `${sel.unitIds.length} Einheiten`;
        this.selMetaEl.textContent = 'Rechtsklick für Bewegung, Sammeln oder Angriff.';
        this.selHpFillEl.style.width = '100%';
        return;
      }
    }

    if (sel.kind === 'resource' && sel.resourceId) {
      const n = world.nodeById.get(sel.resourceId);
      if (n) {
        const map = {
          tree: ['wood', 'Waldbestand'],
          berry: ['food', 'Beerenstrauch'],
          stone: ['stone', 'Steinbruch'],
          ore: ['ore', 'Erzader'],
        } as const;
        this.selIconEl.innerHTML = SVG_ICONS[map[n.type][0]];
        this.selTitleEl.textContent = map[n.type][1];
        this.selMetaEl.textContent = `Vorrat: ${n.amount} / ${n.maxAmount}`;
        this.selHpFillEl.style.width = `${Math.round((n.amount / n.maxAmount) * 100)}%`;
        return;
      }
    }

    this.selIconEl.innerHTML = SVG_ICONS.town_center;
    this.selTitleEl.textContent = f.name;
    this.selMetaEl.textContent = EPOCHS[f.epoch].eraLabel;
    this.selHpFillEl.style.width = '100%';
  }

  private rebuildActionGrid(world: WorldState, sel: SelectionState): void {
    const player = world.factions[0];
    this.actionGridEl.innerHTML = '';
    this.actionBtnRefs.length = 0;

    const b =
      sel.kind === 'building' && sel.buildingId ? world.buildingById.get(sel.buildingId) : undefined;

    if (b && b.factionId === 0 && b.isComplete) {
      const def = BUILDING_DEFS[b.type];
      this.actionHeaderEl.firstChild!.textContent = `${def.name.toUpperCase()} — AUSBILDUNG & FORSCHUNG`;

      for (const uType of def.trains ?? []) {
        const uDef = UNIT_DEFS[uType];
        const locked = player.epoch < uDef.minEpoch;
        const btn = this.el('button', 'act-btn');
        btn.append(
          iconSpan(uType, 'svg-ico svg-ico-lg'),
          this.el('div', 'act-label', uDef.name)
        );
        if (locked) btn.appendChild(this.el('div', 'act-lock', `Ep. ${uDef.minEpoch}`));
        btn.disabled = locked;
        btn.addEventListener('pointerenter', () =>
          this.showTooltip(uDef.name, uDef.desc, locked ? `Ab ${EPOCHS[uDef.minEpoch].name}` : this.formatCostText(uDef.cost))
        );
        btn.addEventListener('pointerleave', () => this.hideTooltip());
        btn.addEventListener('click', () => this.cb.onTrainUnit(b.id, uType));
        this.actionGridEl.appendChild(btn);
        this.actionBtnRefs.push({ el: btn, cost: uDef.cost, minEpoch: uDef.minEpoch, baseLocked: locked });
      }

      for (const tech of TECH_DEFS) {
        if (tech.building !== b.type) continue;
        const done = player.researchedTechs.has(tech.id);
        const locked = player.epoch < tech.epoch || done;
        const btn = this.el('button', 'act-btn');
        btn.append(
          iconSpan('tech', 'svg-ico svg-ico-lg'),
          this.el('div', 'act-label', tech.name)
        );
        if (done) btn.appendChild(this.el('div', 'act-lock', '✓'));
        else if (locked) btn.appendChild(this.el('div', 'act-lock', `Ep. ${tech.epoch}`));
        btn.disabled = locked;
        btn.addEventListener('pointerenter', () =>
          this.showTooltip(tech.name, tech.desc, done ? 'Erforscht' : this.formatCostText(tech.cost))
        );
        btn.addEventListener('pointerleave', () => this.hideTooltip());
        btn.addEventListener('click', () => this.cb.onResearchTech(b.id, tech.id));
        this.actionGridEl.appendChild(btn);
        this.actionBtnRefs.push({ el: btn, cost: tech.cost, minEpoch: tech.epoch, baseLocked: locked });
      }

      if (b.type === 'market') {
        const swaps: Array<[ResourceKey, ResourceKey, string]> = [
          ['food', 'wood', '100 Nahrung → 75 Holz'],
          ['wood', 'stone', '100 Holz → 75 Stein'],
          ['wood', 'ore', '100 Holz → 75 Erz'],
          ['stone', 'ore', '100 Stein → 75 Erz'],
          ['food', 'knowledge', '100 Nahrung → 75 Wissen'],
        ];
        for (const [sell, buy, label] of swaps) {
          const btn = this.el('button', 'act-btn');
          btn.append(iconSpan('trade', 'svg-ico svg-ico-lg'), this.el('div', 'act-label', RESOURCE_META[buy].label));
          btn.addEventListener('pointerenter', () => this.showTooltip('Handel', label));
          btn.addEventListener('pointerleave', () => this.hideTooltip());
          btn.addEventListener('click', () => this.cb.onTrade(sell, buy));
          this.actionGridEl.appendChild(btn);
          this.actionBtnRefs.push({ el: btn, cost: { [sell]: 100 }, minEpoch: 3, baseLocked: false });
        }
      }
      return;
    }

    this.actionHeaderEl.firstChild!.textContent = 'SIEDLUNGSBAU';
    for (const bType of BUILDING_ORDER) {
      const def = BUILDING_DEFS[bType];
      const locked = player.epoch < def.minEpoch;
      const btn = this.el('button', 'act-btn');
      if (this.activePlacement === bType) btn.classList.add('active');
      btn.append(
        this.el('span', 'act-hotkey', def.hotkey),
        iconSpan(bType, 'svg-ico svg-ico-lg'),
        this.el('div', 'act-label', bType === 'wonder' ? 'Monument' : bType === 'market' ? 'Markt' : def.name)
      );
      if (locked) btn.appendChild(this.el('div', 'act-lock', `Ep. ${def.minEpoch}`));
      btn.disabled = locked;
      btn.addEventListener('pointerenter', () =>
        this.showTooltip(
          def.name,
          def.desc,
          locked ? `Ab ${EPOCHS[def.minEpoch].name}` : this.formatCostText(def.cost)
        )
      );
      btn.addEventListener('pointerleave', () => this.hideTooltip());
      btn.addEventListener('click', () => {
        this.cb.onSelectPlacement(this.activePlacement === bType ? null : bType);
      });
      this.actionGridEl.appendChild(btn);
      this.actionBtnRefs.push({ el: btn, cost: def.cost, minEpoch: def.minEpoch, baseLocked: locked });
    }
  }

  private updateDiplomacyDrawer(world: WorldState): void {
    this.diploBodyEl.innerHTML = '';
    for (let i = 1; i < world.factions.length; i++) {
      const f = world.factions[i];
      const card = this.el('div', 'diplo-card');
      const r1 = this.el('div', 'diplo-row');
      const name = this.el('strong', '', f.name);
      name.style.color = f.colorCss;
      name.style.fontSize = '12px';
      const tagMap = {
        peace: ['Frieden', 'tag-peace'],
        allied: ['Verbündet', 'tag-allied'],
        neutral: ['Neutral', 'tag-neutral'],
        war: ['Krieg', 'tag-war'],
      } as const;
      const [tl, tc] = tagMap[f.diplomacy];
      r1.append(name, this.el('span', `tag ${tc}`, tl));

      const info = this.el(
        'div',
        'sel-meta',
        `${EPOCHS[f.epoch].name} · Ansehen ${Math.round(f.relationScore)}/100 · Bev. ${f.population}`
      );

      const acts = this.el('div', 'diplo-actions');
      const gift = this.el('button', 'util-btn');
      gift.append(iconSpan('gift', 'svg-ico svg-ico-sm'), this.el('span', '', 'Geschenk'));
      gift.title = '100 Nahrung oder 60 Erz senden (+22 Ansehen)';
      gift.addEventListener('click', () => this.cb.onSendGift(f.id));
      acts.appendChild(gift);

      if (f.diplomacy !== 'war') {
        const tr = this.el('button', 'util-btn');
        tr.append(
          iconSpan('trade', 'svg-ico svg-ico-sm'),
          this.el('span', '', f.tradeActive ? 'Handel aktiv' : 'Handelsroute')
        );
        if (f.tradeActive) tr.classList.add('active');
        tr.addEventListener('click', () => this.cb.onToggleTrade(f.id));

        const war = this.el('button', 'util-btn');
        war.append(iconSpan('war', 'svg-ico svg-ico-sm'), this.el('span', '', 'Krieg'));
        war.addEventListener('click', () => this.cb.onDeclareWar(f.id));
        acts.append(tr, war);
      }

      card.append(r1, info, acts);
      this.diploBodyEl.appendChild(card);
    }
  }
}
