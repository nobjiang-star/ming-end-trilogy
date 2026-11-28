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

export const TRAINING_ASSEMBLY = { x: 48, z: 0 } as const;
const all = TRAINING_ROSTER.map(s => s.id);
export const TRAINING_DRILLS = {
  basics: { squads: all, text: '幕一 · 点齐十阵，切快速行军，向东移动至少十米。' },
  drill_shield_spear: { squads: ['train-shield', 'train-spear', 'train-spear-2'], text: '幕二 · 三支牌枪阵移至操场中央（0, 0），结防御阵站稳。' },
  drill_fire_archer: { squads: ['train-arch', 'train-arch-2'], text: '幕三 · 选弓阵，在射程内指定一处露天地面，完成一轮点射。' },
  drill_cavalry: { squads: ['train-cav', 'train-cav-2'], text: '幕四 · 任选一支马阵，切快速行军，东行十米，再切攻击阵返回本阵原位。' },
  drill_wagon_artillery: { squads: ['train-wagon'], text: '幕五 · 选车营，驻车后指定射程内的地面，完成一轮炮击。' },
  final_assault: { squads: all, text: '幕六 · 十阵各演快速行军、防御、攻击，以攻击阵向东侧会操线（48, 0）集结。' },
} as const satisfies Record<TrainingDrillId, { squads: readonly string[]; text: string }>;

export function trainingMemberType(role: UnitType, index: number): UnitType {
  if (role === 'ming_wagon_artillery') return index % 10 === 0 ? role : 'ming_spearman';
  if (role === 'ming_shield_guard' && index % 10 >= 6) return 'ming_spearman';
  if (role === 'ming_spearman' && index % 10 >= 7) return 'ming_shield_guard';
  return role;
}
