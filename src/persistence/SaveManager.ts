import { base64ToBytes, bytesToBase64 } from '../core/Base64';
import { EPOCHS, formatYear } from '../data/CivilizationData';
import { WorldSnapshot, WorldState } from '../sim/WorldState';
import type { CloudUser } from './firebaseClient';

export type SlotId = 'auto' | 'slot1' | 'slot2' | 'slot3';
export const SLOT_IDS: SlotId[] = ['auto', 'slot1', 'slot2', 'slot3'];
export const SAVE_SCHEMA_VERSION = 1;
const MAX_PAYLOAD_CHARS = 1_000_000;
const LOCAL_PREFIX = 'aeterna.save.';

export interface SaveExtras {
  camX: number;
  camZ: number;
}

export interface SavePayload {
  v: number;
  world: WorldSnapshot;
  extras: SaveExtras;
}

export interface SlotMeta {
  slotId: SlotId;
  label: string;
  seed: number;
  epoch: number;
  yearText: string;
  population: number;
  simTime: number;
  payloadBytes: number;
  updatedAt: Date | null;
}

type Encoding = 'gzip-b64' | 'json';

// ---------- Encoding ----------
const roundReplacer = (_k: string, v: unknown) =>
  typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v;

async function encodePayload(p: SavePayload): Promise<{ encoding: Encoding; data: string }> {
  const json = JSON.stringify(p, roundReplacer);
  if (typeof CompressionStream === 'undefined') return { encoding: 'json', data: json };
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return { encoding: 'gzip-b64', data: bytesToBase64(bytes) };
}

async function decodePayload(encoding: string, data: string): Promise<SavePayload> {
  let json = data;
  if (encoding === 'gzip-b64') {
    const stream = new Blob([base64ToBytes(data)]).stream().pipeThrough(new DecompressionStream('gzip'));
    json = await new Response(stream).text();
  }
  const p = JSON.parse(json) as SavePayload;
  if (!p || typeof p.v !== 'number' || p.v > SAVE_SCHEMA_VERSION || !p.world) {
    throw new Error('Spielstand ist beschädigt oder stammt aus einer neueren Version.');
  }
  return p;
}

// ---------- Backends ----------
interface SaveBackend {
  readonly kind: 'cloud' | 'local';
  list(): Promise<SlotMeta[]>;
  write(meta: SlotMeta, encoding: Encoding, data: string): Promise<void>;
  read(slotId: SlotId): Promise<{ encoding: string; data: string } | null>;
}

class LocalBackend implements SaveBackend {
  readonly kind = 'local' as const;
  constructor(private readonly prefix = LOCAL_PREFIX) {}

  async list(): Promise<SlotMeta[]> {
    const out: SlotMeta[] = [];
    for (const id of SLOT_IDS) {
      const raw = localStorage.getItem(`${this.prefix}meta.${id}`);
      if (!raw) continue;
      try {
        const m = JSON.parse(raw);
        out.push({ ...m, updatedAt: m.updatedAt ? new Date(m.updatedAt) : null });
      } catch {
        /* ignore corrupt entry */
      }
    }
    return out;
  }

  async write(meta: SlotMeta, encoding: Encoding, data: string): Promise<void> {
    localStorage.setItem(`${this.prefix}data.${meta.slotId}`, JSON.stringify({ encoding, data }));
    localStorage.setItem(
      `${this.prefix}meta.${meta.slotId}`,
      JSON.stringify({ ...meta, updatedAt: new Date().toISOString() })
    );
  }

  async read(slotId: SlotId): Promise<{ encoding: string; data: string } | null> {
    const raw = localStorage.getItem(`${this.prefix}data.${slotId}`);
    return raw ? JSON.parse(raw) : null;
  }
}

type FirebaseModule = typeof import('./firebaseClient');

class CloudBackend implements SaveBackend {
  readonly kind = 'cloud' as const;
  constructor(private readonly fb: FirebaseModule, private readonly uid: string) {}

  async list(): Promise<SlotMeta[]> {
    const docs = await this.fb.listCloudSlots(this.uid);
    return docs.filter((d) => (SLOT_IDS as string[]).includes(d.slotId)) as SlotMeta[];
  }

  async write(meta: SlotMeta, encoding: Encoding, data: string): Promise<void> {
    await this.fb.writeCloudSlot(this.uid, meta, SAVE_SCHEMA_VERSION, encoding, data);
  }

  read(slotId: SlotId) {
    return this.fb.readCloudPayload(this.uid, slotId);
  }
}

// ---------- Manager ----------
export interface SaveState {
  ready: boolean; // auth state resolved
  user: CloudUser | null;
  slots: Partial<Record<SlotId, SlotMeta>>;
  busy: boolean;
  error: string | null;
}

/**
 * Cloud-first save manager: signed-in users save to Firestore,
 * guests fall back to localStorage. Autosave is always mirrored locally as a safety net.
 */
export class SaveManager {
  private fb: FirebaseModule | null = null;
  private readonly local = new LocalBackend();
  /** Local autosave mirror (per account, so shared browsers don't mix saves). */
  private mirror = this.local;
  private backend: SaveBackend = this.local;
  private listeners: Array<(s: SaveState) => void> = [];
  public state: SaveState = { ready: false, user: null, slots: {}, busy: false, error: null };

  constructor() {
    import('./firebaseClient')
      .then((fb) => {
        this.fb = fb;
        fb.watchAuth((user) => {
          this.backend = user ? new CloudBackend(fb, user.uid) : this.local;
          this.mirror = user ? new LocalBackend(`${LOCAL_PREFIX}${user.uid}.`) : this.local;
          this.patch({ user, ready: true });
          void this.refresh();
        });
      })
      .catch((err) => {
        console.warn('Firebase nicht verfügbar – lokale Spielstände.', err);
        this.patch({ ready: true, error: 'Cloud nicht erreichbar – speichere lokal.' });
        void this.refresh();
      });
  }

  get isCloud(): boolean {
    return this.backend.kind === 'cloud';
  }

  onChange(cb: (s: SaveState) => void): void {
    this.listeners.push(cb);
    cb(this.state);
  }

  private patch(p: Partial<SaveState>): void {
    this.state = { ...this.state, ...p };
    for (const l of this.listeners) l(this.state);
  }

  async refresh(): Promise<void> {
    try {
      const list = await this.backend.list();
      const slots: Partial<Record<SlotId, SlotMeta>> = {};
      for (const m of list) slots[m.slotId] = m;
      // Guests or fresh cloud accounts: surface the local autosave mirror if newer
      if (!slots.auto || this.isCloud) {
        const localAuto = (await this.mirror.list()).find((m) => m.slotId === 'auto');
        if (localAuto && (!slots.auto || newer(localAuto, slots.auto))) slots.auto = localAuto;
      }
      this.patch({ slots, error: null });
    } catch (err) {
      console.error(err);
      this.patch({ error: describeError(err) });
    }
  }

  async signIn(): Promise<void> {
    if (!this.fb) throw new Error('Cloud-Dienst wird noch geladen…');
    try {
      await this.fb.signInGoogle();
    } catch (err) {
      this.patch({ error: describeError(err) });
    }
  }

  async signOut(): Promise<void> {
    await this.fb?.signOutCloud();
  }

  async save(slotId: SlotId, world: WorldState, extras: SaveExtras): Promise<void> {
    this.patch({ busy: true });
    try {
      const { encoding, data } = await encodePayload({
        v: SAVE_SCHEMA_VERSION,
        world: world.exportSnapshot(),
        extras,
      });
      if (data.length > MAX_PAYLOAD_CHARS) {
        throw new Error(`Spielstand zu groß (${Math.round(data.length / 1024)} KB).`);
      }
      const player = world.factions[0];
      const meta: SlotMeta = {
        slotId,
        label: EPOCHS[player.epoch].name,
        seed: world.seed,
        epoch: player.epoch,
        yearText: formatYear(world.currentYear).slice(0, 40),
        population: player.population,
        simTime: Math.round(world.simTime * 10) / 10,
        payloadBytes: data.length,
        updatedAt: new Date(),
      };

      if (slotId === 'auto' && this.isCloud) {
        // Local mirror is best-effort (quota errors must not block the cloud save)
        try {
          await this.mirror.write(meta, encoding, data);
        } catch {
          /* ignore */
        }
      }
      await this.backend.write(meta, encoding, data);
      this.patch({ slots: { ...this.state.slots, [slotId]: meta }, error: null });
    } catch (err) {
      this.patch({ error: describeError(err) });
      throw err;
    } finally {
      this.patch({ busy: false });
    }
  }

  async load(slotId: SlotId): Promise<SavePayload> {
    this.patch({ busy: true });
    try {
      const meta = this.state.slots[slotId];
      let raw: { encoding: string; data: string } | null = null;
      // Autosave may be the local mirror if it is newer than the cloud copy
      const localAuto =
        slotId === 'auto' ? (await this.mirror.list()).find((m) => m.slotId === 'auto') : undefined;
      if (localAuto && meta && localAuto.updatedAt?.getTime() === meta.updatedAt?.getTime()) {
        raw = await this.mirror.read('auto');
      }
      raw ??= await this.backend.read(slotId);
      if (!raw) throw new Error('Spielstand nicht gefunden.');
      const payload = await decodePayload(raw.encoding, raw.data);
      this.patch({ error: null });
      return payload;
    } catch (err) {
      this.patch({ error: describeError(err) });
      throw err;
    } finally {
      this.patch({ busy: false });
    }
  }
}

function newer(a: SlotMeta, b: SlotMeta): boolean {
  return (a.updatedAt?.getTime() ?? 0) > (b.updatedAt?.getTime() ?? 0) + 5000;
}

function describeError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Anmeldung abgebrochen.';
  }
  if (code === 'auth/popup-blocked') return 'Pop-up blockiert – bitte Pop-ups erlauben.';
  if (code === 'permission-denied') return 'Keine Berechtigung (Security Rules).';
  if (code === 'unavailable') return 'Offline – Cloud nicht erreichbar.';
  if (err instanceof Error && err.name === 'QuotaExceededError') return 'Lokaler Speicher voll.';
  return err instanceof Error ? err.message : String(err);
}
