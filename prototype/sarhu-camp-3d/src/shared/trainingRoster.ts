import type { TrainingDrillId, UnitType } from './contracts';

export type TrainingPosture = 'march' | 'defend' | 'attack';
export const TRAINING_STRENGTH = 100;
export const TRAINING_COLUMNS = { march: 5, defend: 10, attack: 20 } as const;

// 【玩法改编】每把总及其随员均在百人编额内。两列五路，从西向东会操。
export const TRAINING_ROSTER = [
  { id: 'train-shield', name: '一把总 · 牌枪前阵', unitType: 'ming_shield_guard', x: -20, z: 0 },
  { id: 'train-spear', name: '二把总 · 枪牌左阵', unitType: 'ming_spearman', x: -20, z: -27 },
  { id: 'train-spear-2', name: '三把总 · 枪牌右阵', unitType: 'ming_spearman', x: -20, z: 27 },
  { id: 'train-arch', name: '四把总 · 左弓阵', unitType: 'ming_archer', x: -20, z: -54 },
  { id: 'train-arch-2', name: '五把总 · 右弓阵', unitType: 'ming_archer', x: -20, z: 54 },
  { id: 'train-fire', name: '六把总 · 左铳阵', unitType: 'ming_matchlock', x: -56, z: -27 },
  { id: 'train-fire-2', name: '七把总 · 右铳阵', unitType: 'ming_matchlock', x: -56, z: 27 },
  { id: 'train-cav', name: '八把总 · 左马阵', unitType: 'ming_cavalry', x: -56, z: -54 },
  { id: 'train-cav-2', name: '九把总 · 右马阵', unitType: 'ming_cavalry', x: -56, z: 54 },
  { id: 'train-wagon', name: '十把总 · 车营炮队', unitType: 'ming_wagon_artillery', x: -56, z: 0 },
] as const satisfies readonly { id: string; name: string; unitType: UnitType; x: number; z: number }[];

// Local game-space metres [forward, left]. Stagger the compact infantry blocks so the
// rear ranks can reach the front with their in-game ranges. The wide mounted blocks sit outside them.
export const DEFENSE_STATIONS = {
  'train-shield': [16, 0],
  'train-spear': [10, 17], 'train-spear-2': [10, -17],
  'train-arch': [-5, 10], 'train-arch-2': [-5, -10],
  'train-fire': [-12, 26], 'train-fire-2': [-12, -26],
  'train-wagon': [-21, 0],
  'train-cav': [3, 48], 'train-cav-2': [3, -48],
} as const satisfies Record<typeof TRAINING_ROSTER[number]['id'], readonly [number, number]>;

// Coordinates are game-world metres. Both ground-fire points work with the short-range fire mode.
export const FIELD_GUIDE = [
  { squad: 'train-cav', kind: 'move', x: -34, z: -39, label: '骑兵集合旗', text: '按 8 选八把总骑兵，右键移到骑兵集合旗。' },
  { squad: 'train-arch', kind: 'move', x: -9, z: -49, label: '弓阵旗', text: '按 4 选四把总弓手，右键移到弓阵旗。' },
  { squad: 'train-arch', kind: 'fire', x: 12, z: -51, label: '箭靶', text: '按 4 选弓手，点「指定地面」，再左键点箭靶中心。' },
  { squad: 'train-wagon', kind: 'move', x: -39, z: 6, label: '炮位旗', text: '按 0 选十把总车营，右键移到炮位旗，等炮车停稳。' },
  { squad: 'train-wagon', kind: 'fire', x: -10, z: 12, label: '炮靶', text: '按 0 选炮队，点「指定地面」，再左键点炮靶中心。' },
] as const;

export function fieldGuideRange(drill: TrainingDrillId | null): readonly [number, number] {
  switch (drill) {
    case null: return [0, 0];
    case 'drill_cavalry': return [0, 1];
    case 'drill_fire_archer': return [1, 3];
    case 'drill_wagon_artillery': return [3, 5];
    default: return [0, 0];
  }
}

export const POSTURE_GUIDE = [
  { posture: 'march', text: '按 Ctrl+A 全选，点「快速行军」收成纵队。右键地面即可行军。' },
  { posture: 'attack', text: '全选后点「攻击」，看各阵展开横队。右键移动时会迎击近敌。' },
  { posture: 'defend', text: '全选后点「防御」，看盾、枪、弓、铳、炮依次就位，骑兵分列两翼。' },
] as const;
export const DEPLOYMENT_HINT = '可继续调整弓阵和炮位。布阵时间不限，准备好后点「开始迎敌」。';
export const RANGED_GUARDS = 20;

export const TRAINING_ASSEMBLY = { x: 48, z: 0 } as const;
const all = TRAINING_ROSTER.map(s => s.id);
export const TRAINING_DRILLS = {
  basics: { squads: all, text: '幕一 · 点齐十阵，切快速行军，向东移动至少十米。' },
  drill_shield_spear: { squads: ['train-shield', 'train-spear', 'train-spear-2'], text: '幕二 · 三支牌枪阵移至操场中央（0, 0），结防御阵站稳。' },
  drill_fire_archer: { squads: ['train-arch', 'train-arch-2'], text: '幕三 · 选四把总前往弓阵旗，再点射箭靶。' },
  drill_cavalry: { squads: ['train-cav', 'train-cav-2'], text: '幕四 · 选八把总，右键前往骑兵集合旗。' },
  drill_wagon_artillery: { squads: ['train-wagon'], text: '幕五 · 选车营前往炮位旗，驻车后向炮靶点射。' },
  final_assault: { squads: all, text: '幕六 · 十阵各演快速行军、防御、攻击，以攻击阵向东侧会操线（48, 0）集结。' },
} as const satisfies Record<TrainingDrillId, { squads: readonly string[]; text: string }>;

export function trainingMemberType(role: UnitType, index: number): UnitType {
  if ((role === 'ming_archer' || role === 'ming_matchlock') && index < RANGED_GUARDS) return 'ming_shield_guard';
  if (role === 'ming_wagon_artillery') return index % 10 === 0 ? role : 'ming_spearman';
  if (role === 'ming_shield_guard' && index % 10 >= 6) return 'ming_spearman';
  if (role === 'ming_spearman' && index % 10 >= 7) return 'ming_shield_guard';
  return role;
}
