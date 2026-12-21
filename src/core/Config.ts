export const WORLD_SIZE = 240;
export const HALF_WORLD = WORLD_SIZE / 2;
export const NAV_GRID_SIZE = 128;
export const FOG_GRID_SIZE = 128;
export const WATER_LEVEL = 0.0;

export const MAX_UNITS = 600;
export const MAX_WILDLIFE = 80;
export const MAX_PROJECTILES = 160;
export const MAX_PARTICLES = 900;

export type QualityPreset = 'ultra' | 'high' | 'performance';

export interface QualityConfig {
  id: QualityPreset;
  label: string;
  shadowMapSize: number;
  bloomEnabled: boolean;
  grassCount: number;
  pixelRatioCap: number;
  particleRate: number;
  shadowsEnabled: boolean;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    shadowMapSize: 2048,
    bloomEnabled: true,
    grassCount: 16000,
    pixelRatioCap: 2.0,
    particleRate: 1.0,
    shadowsEnabled: true,
  },
  high: {
    id: 'high',
    label: 'Hoch',
    shadowMapSize: 1024,
    bloomEnabled: true,
    grassCount: 8000,
    pixelRatioCap: 1.5,
    particleRate: 0.75,
    shadowsEnabled: true,
  },
  performance: {
    id: 'performance',
    label: 'Perf',
    shadowMapSize: 512,
    bloomEnabled: false,
    grassCount: 0,
    pixelRatioCap: 1.0,
    particleRate: 0.4,
    shadowsEnabled: true,
  },
};

export const FACTION_COLORS = [
  { hex: 0x2d7ff9, css: '#2d7ff9', dark: 0x164a9f, accent: 0x7ac7ff, name: 'Bund des Nordlichts' },
  { hex: 0xe5484d, css: '#e5484d', dark: 0x8f1f24, accent: 0xff8d91, name: 'Stamm der Roten Sonne' },
  { hex: 0xf5a623, css: '#f5a623', dark: 0x996008, accent: 0xffd278, name: 'Goldene Dynastie' },
] as const;

export const SPAWN_POINTS: ReadonlyArray<{ x: number; z: number }> = [
  { x: -62, z: 58 },   // Player (SW fertile valley)
  { x: 64, z: -56 },   // AI 1 (NE highland valley)
  { x: -58, z: -60 },  // AI 2 (NW river terrace)
];
