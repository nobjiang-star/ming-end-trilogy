import type { Faction, SoldierAnimState, SoldierSnapshot, UnitType } from '../shared/contracts';

/**
 * 与 InstancedArmyRenderer 桶顺序严格对齐的兵种枚举表（0..7 占 bit 0..2，第 8+ 兵种高位占 bit 16..17）。
 */
export const UNIT_TYPE_LIST: readonly UnitType[] = [
  'ming_spearman',
  'ming_shield_guard',
  'ming_matchlock',
  'ming_cavalry',
  'laterjin_archer',
  'laterjin_heavy_melee',
  'laterjin_cavalry',
  'ming_archer',
  'ming_wagon_artillery',
  'ming_liaodong_cavalry',
];

/**
 * 与 SoldierAnimState 对齐的动作枚举表（4 bits: 0..11，前 10 项严格保持不变）。
 */
export const ANIM_STATE_LIST: readonly SoldierAnimState[] = [
  'idle',
  'march',
  'brace',
  'melee',
  'aim',
  'fire',
  'reload',
  'charge',
  'rout',
  'dead',
  'hit_stagger',
  'draw_saber',
];

export const UNIT_TYPE_TO_INDEX: Record<UnitType, number> = {
  ming_spearman: 0,
  ming_shield_guard: 1,
  ming_matchlock: 2,
  ming_cavalry: 3,
  laterjin_archer: 4,
  laterjin_heavy_melee: 5,
  laterjin_cavalry: 6,
  ming_archer: 7,
  ming_wagon_artillery: 8,
  ming_liaodong_cavalry: 9,
};

export const ANIM_STATE_TO_INDEX: Record<SoldierAnimState, number> = {
  idle: 0,
  march: 1,
  brace: 2,
  melee: 3,
  aim: 4,
  fire: 5,
  reload: 6,
  charge: 7,
  rout: 8,
  dead: 9,
  hit_stagger: 10,
  draw_saber: 11,
};

const DEG_TO_RAD = Math.PI / 180;

/**
 * 3-bit 上身相对下身/马体偏转角查表（+X 左侧骑射占 4 档高精度，右侧占 3 档，0 为正前方）。
 */
export const UPPER_YAW_OCTANT_RAD: readonly number[] = [
  0.0,
  40 * DEG_TO_RAD,
  82 * DEG_TO_RAD,
  118 * DEG_TO_RAD,
  148 * DEG_TO_RAD,
  -38 * DEG_TO_RAD,
  -78 * DEG_TO_RAD,
  -122 * DEG_TO_RAD,
];

export function quantizeUpperYawOctant(rad: number): number {
  if (!Number.isFinite(rad) || Math.abs(rad) < 0.16) return 0;
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  let bestIdx = 0;
  let bestDiff = Math.abs(a);
  for (let i = 1; i < UPPER_YAW_OCTANT_RAD.length; i++) {
    const diff = Math.abs(a - UPPER_YAW_OCTANT_RAD[i]);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function dequantizeUpperYawOctant(octant: number): number {
  return UPPER_YAW_OCTANT_RAD[octant & 0x7] ?? 0;
}

/**
 * SoA 连续浮点步长：[x, y, z, facing, animTime, hitRecoil]
 */
export const SOLDIER_FLOAT_STRIDE = 6;

/**
 * V2 数据导向二进制渲染缓冲（可直接在 Web Worker 与主线程之间零拷贝 Transfer）。
 */
export interface SoldierRenderBuffer {
  count: number;
  capacity: number;
  floats: Float32Array;
  flags: Uint32Array;
  soldierIndices: Uint32Array;
  squadIndices: Uint8Array;
}

export function createSoldierRenderBuffer(initialCapacity = 2600): SoldierRenderBuffer {
  const cap = Math.max(64, initialCapacity | 0);
  return {
    count: 0,
    capacity: cap,
    floats: new Float32Array(cap * SOLDIER_FLOAT_STRIDE),
    flags: new Uint32Array(cap),
    soldierIndices: new Uint32Array(cap),
    squadIndices: new Uint8Array(cap),
  };
}

export function ensureRenderBufferCapacity(
  buf: SoldierRenderBuffer,
  needed: number,
): SoldierRenderBuffer {
  if (needed <= buf.capacity) return buf;
  let nextCap = Math.max(64, buf.capacity);
  while (nextCap < needed) {
    nextCap = Math.ceil(nextCap * 1.5);
  }
  const nextFloats = new Float32Array(nextCap * SOLDIER_FLOAT_STRIDE);
  const nextFlags = new Uint32Array(nextCap);
  const nextIndices = new Uint32Array(nextCap);
  const nextSquadIndices = new Uint8Array(nextCap);
  if (buf.count > 0) {
    nextFloats.set(buf.floats.subarray(0, buf.count * SOLDIER_FLOAT_STRIDE));
    nextFlags.set(buf.flags.subarray(0, buf.count));
    nextIndices.set(buf.soldierIndices.subarray(0, buf.count));
    nextSquadIndices.set(buf.squadIndices.subarray(0, buf.count));
  }
  buf.capacity = nextCap;
  buf.floats = nextFloats;
  buf.flags = nextFlags;
  buf.soldierIndices = nextIndices;
  buf.squadIndices = nextSquadIndices;
  return buf;
}

export function copySoldierRenderBuffer(
  src: SoldierRenderBuffer,
  dst: SoldierRenderBuffer,
): SoldierRenderBuffer {
  const n = src.count;
  ensureRenderBufferCapacity(dst, n);
  dst.count = n;
  if (n > 0) {
    dst.floats.set(src.floats.subarray(0, n * SOLDIER_FLOAT_STRIDE));
    dst.flags.set(src.flags.subarray(0, n));
    dst.soldierIndices.set(src.soldierIndices.subarray(0, n));
    dst.squadIndices.set(src.squadIndices.subarray(0, n));
  }
  return dst;
}

export function encodeSoldierFlags(
  unitTypeIdx: number,
  animIdx: number,
  alive: boolean,
  faction: Faction,
  weaponState: 0 | 1 = 0,
  attackVariant = 0,
  upperYawOctant = 0,
  hitFlash = false,
): number {
  return (
    ((unitTypeIdx & 0x7) |
      ((animIdx & 0xf) << 3) |
      (alive ? 0x80 : 0) |
      (faction === 'laterjin' ? 0x100 : 0) |
      ((weaponState & 0x1) << 9) |
      ((attackVariant & 0x3) << 10) |
      ((upperYawOctant & 0x7) << 12) |
      (hitFlash ? 0x8000 : 0) |
      (((unitTypeIdx >>> 3) & 0x3) << 16)) >>>
    0
  );
}

export function decodeUnitTypeIndex(flag: number): number {
  return (flag & 0x7) | (((flag >>> 16) & 0x3) << 3);
}

export function decodeAnimIndex(flag: number): number {
  return (flag >>> 3) & 0xf;
}

export function decodeAlive(flag: number): boolean {
  return (flag & 0x80) !== 0;
}

export function decodeFaction(flag: number): Faction {
  return (flag & 0x100) !== 0 ? 'laterjin' : 'ming';
}

export function decodeWeaponState(flag: number): 0 | 1 {
  return ((flag >>> 9) & 0x1) as 0 | 1;
}

export function decodeAttackVariant(flag: number): number {
  return (flag >>> 10) & 0x3;
}

export function decodeUpperYawOctant(flag: number): number {
  return (flag >>> 12) & 0x7;
}

export function decodeUpperYawRad(flag: number): number {
  return dequantizeUpperYawOctant((flag >>> 12) & 0x7);
}

export function decodeHitFlash(flag: number): boolean {
  return (flag & 0x8000) !== 0;
}

/**
 * 将快照数组打包为 SoA 二进制渲染缓冲（兼容旧路径与单元测试）。
 */
export function packSnapshotsToRenderBuffer(
  soldiers: readonly SoldierSnapshot[],
  out: SoldierRenderBuffer,
  squadIndexMap?: ReadonlyMap<string, number>,
): SoldierRenderBuffer {
  const n = soldiers.length;
  ensureRenderBufferCapacity(out, n);
  out.count = n;
  const floats = out.floats;
  const flags = out.flags;
  const indices = out.soldierIndices;
  const squadIndices = out.squadIndices;

  for (let i = 0; i < n; i++) {
    const s = soldiers[i];
    const fBase = i * SOLDIER_FLOAT_STRIDE;
    floats[fBase] = s.x;
    floats[fBase + 1] = s.y;
    floats[fBase + 2] = s.z;
    floats[fBase + 3] = s.facing;
    floats[fBase + 4] = s.animTime;
    floats[fBase + 5] = s.hitRecoil;

    flags[i] = encodeSoldierFlags(
      UNIT_TYPE_TO_INDEX[s.unitType],
      ANIM_STATE_TO_INDEX[s.anim],
      s.alive,
      s.faction,
      s.weaponState ?? 0,
      s.attackVariant ?? 0,
      s.upperYawRad !== undefined ? quantizeUpperYawOctant(s.upperYawRad) : 0,
      s.hitFlash ?? false,
    );
    indices[i] = i;
    squadIndices[i] = squadIndexMap ? (squadIndexMap.get(s.squadId) ?? 255) : 255;
  }
  return out;
}
