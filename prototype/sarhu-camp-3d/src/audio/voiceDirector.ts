import {
  SOLDIER_FLOAT_STRIDE,
  decodeAlive,
  decodeAnimIndex,
  decodeFaction,
  decodeHitFlash,
  type SoldierRenderBuffer,
} from '../engine/renderBuffer';
import type { BattleEvent, Faction, SquadCommand, SquadSnapshot } from '../shared/contracts';

export type VoiceLayer = 1 | 2 | 3;

export type VoiceClipKey =
  | 'order_march'
  | 'order_hold'
  | 'order_brace'
  | 'order_hold_pass'
  | 'order_volley'
  | 'order_advance'
  | 'volley'
  | 'saber_charge'
  | 'charge_shout'
  | 'surround'
  | 'melee_bark'
  | 'morale_wavering'
  | 'rout'
  | 'disengage'
  | 'pain_grunt';

export interface VoicePlayRequest {
  layer: VoiceLayer;
  faction: Faction;
  clipKey: VoiceClipKey;
  variantIdx: number;
  x: number;
  z: number;
  playbackRate: number;
  delaySec: number;
  durationSec: number;
  gainScale: number;
  squadId?: string;
}

export type VoiceSink = (req: VoicePlayRequest) => void;

export interface VoiceScriptEntry {
  readonly lines: readonly string[];
  readonly provenance: string;
  readonly baseDurationSec: number;
}

/**
 * 1619 萨尔浒双阵营审计词表（L1/L2/L3 台词与精灵图切片语义对齐）：
 *  - 明军：辽东边军与戚继光《纪效新书》操典实录口令（禁网络戏谑词）；
 *  - 后金：满汉词典校对祈使/方位词干（Julesi / Gabta / Loho tucibu / Afa / Hūha / Aba / Amasi，
 *    标注【合理复原 · 语音待满语顾问终校】）。
 */
/**
 * 第三幕死守变体口令。仅在 scenario === 'sarhu' 且 campaignAct === 3 时
 * 作为 HOLD_FORMATION 口令播出，不并入全局 order_brace，以免演武或前两幕误播。
 */
export const LEVEL1_HOLD_PASS_ORDER = {
  line: '死守要隘！迟滞敌锋！',
  provenance: '【玩法改编】',
} as const;

export function isLevel1HoldPassContext(
  scenario: string | undefined,
  campaignAct: number | undefined,
): boolean {
  return scenario === 'sarhu' && campaignAct === 3;
}

export function clipKeyForCommand(
  cmd: SquadCommand | undefined,
  scenario?: string,
  campaignAct?: number,
): VoiceClipKey {
  switch (cmd) {
    case 'HOLD_FORMATION':
      return isLevel1HoldPassContext(scenario, campaignAct) ? 'order_hold_pass' : 'order_brace';
    case 'STOP':
      return 'order_hold';
    case 'CHARGE':
    case 'ATTACK':
      return 'charge_shout';
    case 'WITHDRAW':
      return 'disengage';
    case 'MOVE':
    default:
      return 'order_march';
  }
}

export const VOICE_SCRIPT_CATALOG: Record<Faction, Partial<Record<VoiceClipKey, VoiceScriptEntry>>> = {
  ming: {
    order_march: {
      lines: ['步营稳住！结阵！', '前队进，后队跟上！', '各营依令向前推进！'],
      provenance: '【合理复原】《纪效新书》营阵推进口令',
      baseDurationSec: 0.92,
    },
    order_hold: {
      lines: ['原地驻阵！听候将令！', '止步收锋，勿乱行伍！', '各队稳立原地！'],
      provenance: '【合理复原】万历辽东边军止步驻阵口令',
      baseDurationSec: 0.85,
    },
    order_brace: {
      lines: ['长枪如林！立枪拒骑！', '死守阵脚，勿退！', '圆牌在前，长枪斜举！'],
      provenance: '【合理复原】参考晚明步营立枪拒骑口令',
      baseDurationSec: 0.95,
    },
    order_hold_pass: {
      lines: [LEVEL1_HOLD_PASS_ORDER.line],
      provenance: LEVEL1_HOLD_PASS_ORDER.provenance,
      baseDurationSec: 0.96,
    },
    order_volley: {
      lines: ['举铳——放！', '装药！下子！', '前班放，后班装药！'],
      provenance: '【合理复原】参考晚明鸟铳分层轮放与装填口令',
      baseDurationSec: 0.88,
    },
    charge_shout: {
      lines: ['杀贼！拼了！', '随我杀上前去！', '骑步齐进，冲破敌阵！'],
      provenance: '【游戏改编】晚明边军临阵突击呼号',
      baseDurationSec: 0.78,
    },
    melee_bark: {
      lines: ['杀——！', '顶住！', '刺！', '斩！'],
      provenance: '【合理复原】近战短促喝杀',
      baseDurationSec: 0.34,
    },
    morale_wavering: {
      lines: ['稳住！合围了，突出去！', '不得退缩！靠拢中军大旗！'],
      provenance: '【合理复原】萨尔浒西路被围语境',
      baseDurationSec: 1.05,
    },
    rout: {
      lines: ['阵脚散了！快走！渡河！', '护着主将往西突围！'],
      provenance: '【合理复原】西路浑河背水突围语境',
      baseDurationSec: 1.02,
    },
    disengage: {
      lines: [
        '鸣金收队！掩护残部突围！',
        '护住残部，沿西南撤离路线突围！',
        '浅滩湿滑，别走冰面！',
      ],
      provenance: '【玩法改编】明军按 R 沿西南撤离路线突围口令；「浅滩湿滑，别走冰面！」按口径 #12 标【审美复原变体 · 玩法改编】',
      baseDurationSec: 0.96,
    },
    pain_grunt: {
      lines: ['唔！', '呃！', '喝！', '嗬！'],
      provenance: '【玩法改编】无词义短促受击闷哼',
      baseDurationSec: 0.24,
    },
  },
  laterjin: {
    order_advance: {
      lines: ['Julesi!', 'Julesi, afa!'],
      provenance: '【合理复原 · 满语词典校对】方向副词 julesi（向前）',
      baseDurationSec: 0.84,
    },
    volley: {
      lines: ['Gabta!', 'Sirdan gabta!'],
      provenance: '【合理复原 · 满语词典校对】祈使词干 gabta（射箭）',
      baseDurationSec: 0.76,
    },
    saber_charge: {
      lines: ['Loho tucibu!', 'Loho tucibu, afa!'],
      provenance: '【合理复原 · 满语词典校对】loho tucibu（拔腰刀）+ afa（攻）',
      baseDurationSec: 0.88,
    },
    charge_shout: {
      lines: ['Hūha!', 'Afa! Hūha!'],
      provenance: '【史实 / 合理复原】八旗齐呐战吼与 afa 祈使词干',
      baseDurationSec: 0.74,
    },
    surround: {
      lines: ['Aba!', 'Aba, afa!'],
      provenance: '【史实】女真传统行围合围（aba）呼号',
      baseDurationSec: 0.78,
    },
    disengage: {
      lines: ['Amasi!', 'Amasi bedere!'],
      provenance: '【合理复原 · 满语词典校对】方向副词 amasi（向后）',
      baseDurationSec: 0.86,
    },
    melee_bark: {
      lines: ['Afa!', 'Hūha!', 'Ha!'],
      provenance: '【合理复原 · 满语词典校对】近战短促呼杀',
      baseDurationSec: 0.34,
    },
    morale_wavering: {
      lines: ['Amasi!', 'Beye be kice!'],
      provenance: '【合理复原 · 满语词典校对】后金临阵呼收',
      baseDurationSec: 0.92,
    },
    rout: {
      lines: ['Amasi burulaha!', 'Amasi!'],
      provenance: '【合理复原 · 满语词典校对】后金溃退呼号',
      baseDurationSec: 0.95,
    },
    pain_grunt: {
      lines: ['Uh!', 'Ghah!', 'Ugh!', 'Hrk!'],
      provenance: '【玩法改编】无词义短促受击闷哼',
      baseDurationSec: 0.24,
    },
  },
};

export interface VoiceDirectorStats {
  activeTotal: number;
  activeByLayer: { l1: number; l2: number; l3: number };
  totalEmitted: number;
  droppedByCap: number;
  evictedL3Count: number;
}

interface ActiveVoiceSlot {
  layer: VoiceLayer;
  endMs: number;
  distSq: number;
}

const MAX_VOICE_BUS_ACTIVE = 10;
const L3_RESERVED_MAX = 4;
const L1_SAME_COOLDOWN_MS = 2800;
const L1_ANY_COOLDOWN_MS = 1200;
const L2_SQUAD_COOLDOWN_MS = 9000;
const L3_SQUAD_COOLDOWN_MS = 2200;
const L3_FOCUS_MIN_GAP_MS = 350;
const L3_MAX_DISTANCE_M = 45;
const L3_FOCUS_RADIUS_M = 20;
const SAMPLE_MIN_INTERVAL_MS = 160;

export class VoiceDirector {
  private readonly sink: VoiceSink;
  private readonly rng: () => number;

  private readonly activeSlots: ActiveVoiceSlot[] = [];
  private readonly l1ClipLastMs = new Map<VoiceClipKey, number>();
  private l1GlobalLastMs = -100000;
  private readonly l2SquadLastMs = new Map<string, number>();
  private readonly l3SquadLastMs = new Map<string, number>();
  private l3FocusLastMs = -100000;
  private lastSampleScanMs = -100000;
  private scanCursor = 0;

  private readonly lastVariantByKey = new Map<string, number>();
  private totalEmitted = 0;
  private droppedByCap = 0;
  private evictedL3Count = 0;
  private campaignScenario = '';
  private campaignAct = 0;

  constructor(sink: VoiceSink, rng: () => number = Math.random) {
    this.sink = sink;
    this.rng = rng;
  }

  public setCampaignContext(scenario: string, campaignAct: number): void {
    this.campaignScenario = scenario;
    this.campaignAct = campaignAct;
  }

  public reset(): void {
    this.activeSlots.length = 0;
    this.l1ClipLastMs.clear();
    this.l1GlobalLastMs = -100000;
    this.l2SquadLastMs.clear();
    this.l3SquadLastMs.clear();
    this.l3FocusLastMs = -100000;
    this.lastSampleScanMs = -100000;
    this.scanCursor = 0;
    this.lastVariantByKey.clear();
  }

  public getActiveVoiceCount(nowMs: number): number {
    this.pruneExpired(nowMs);
    return this.activeSlots.length;
  }

  public getStats(nowMs: number): VoiceDirectorStats {
    this.pruneExpired(nowMs);
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    for (let i = 0; i < this.activeSlots.length; i++) {
      const layer = this.activeSlots[i].layer;
      if (layer === 1) l1++;
      else if (layer === 2) l2++;
      else l3++;
    }
    return {
      activeTotal: this.activeSlots.length,
      activeByLayer: { l1, l2, l3 },
      totalEmitted: this.totalEmitted,
      droppedByCap: this.droppedByCap,
      evictedL3Count: this.evictedL3Count,
    };
  }

  public handleEvents(
    events: readonly BattleEvent[],
    listenerX: number,
    listenerZ: number,
    nowMs: number,
  ): void {
    if (!events || events.length === 0) return;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const dx = ev.x - listenerX;
      const dz = ev.z - listenerZ;
      const dist = Math.hypot(dx, dz);

      if (ev.type === 'command_issued') {
        const clipKey = this.commandToClipKey(ev.command);
        this.tryEmitL1('ming', clipKey, ev.x, ev.z, listenerX, listenerZ, nowMs, ev.squadId);
        if (ev.command === 'CHARGE' || ev.command === 'ATTACK') {
          this.tryEmitL2Staggered('ming', 'charge_shout', ev.x, ev.z, dist, nowMs, ev.squadId, 2);
        }
      } else if (ev.type === 'cavalry_charge') {
        const faction: Faction = ev.faction ?? 'laterjin';
        const clipKey: VoiceClipKey = faction === 'laterjin' ? 'saber_charge' : 'charge_shout';
        this.tryEmitL2Staggered(faction, clipKey, ev.x, ev.z, dist, nowMs, ev.squadId);
      } else if (ev.type === 'matchlock_volley') {
        this.tryEmitL2Staggered('ming', 'order_volley', ev.x, ev.z, dist, nowMs, ev.squadId, 2);
      } else if (ev.type === 'arrow_volley') {
        const key: VoiceClipKey =
          ev.unitType === 'laterjin_cavalry' && this.rng() < 0.28 ? 'surround' : 'volley';
        this.tryEmitL2Staggered('laterjin', key, ev.x, ev.z, dist, nowMs, ev.squadId, 2);
      } else if (ev.type === 'order_changed') {
        const faction: Faction = ev.faction ?? 'ming';
        if (ev.orderState === 'WAVERING') {
          this.tryEmitL2Single(faction, 'morale_wavering', ev.x, ev.z, dist, nowMs, ev.squadId);
        } else if (ev.orderState === 'ROUTED') {
          this.tryEmitL2Single(faction, 'rout', ev.x, ev.z, dist, nowMs, ev.squadId);
        }
      } else if (ev.type === 'melee_clash' && dist <= L3_MAX_DISTANCE_M) {
        const faction: Faction = ev.faction ?? 'ming';
        const clipKey: VoiceClipKey = ev.heavyHit && !ev.blocked ? 'pain_grunt' : 'melee_bark';
        this.tryEmitL3(faction, clipKey, ev.x, ev.z, dist, nowMs, ev.squadId);
      }
    }
  }

  /**
   * L3 零额外 Worker 通信近景散喊：主线程直读 SoldierRenderBuffer 抽样 45m 内单兵状态。
   */
  public sampleCloseBarks(
    buf: SoldierRenderBuffer,
    squads: readonly SquadSnapshot[],
    listenerX: number,
    listenerZ: number,
    nowMs: number,
    paused: boolean,
  ): void {
    if (paused || buf.count <= 0) return;
    if (nowMs - this.lastSampleScanMs < SAMPLE_MIN_INTERVAL_MS) return;
    this.lastSampleScanMs = nowMs;

    this.pruneExpired(nowMs);
    const stats = this.getStats(nowMs);
    if (stats.activeTotal >= MAX_VOICE_BUS_ACTIVE || stats.activeByLayer.l3 >= L3_RESERVED_MAX) {
      return;
    }

    const total = buf.count;
    const floats = buf.floats;
    const flags = buf.flags;
    const sqIndices = buf.squadIndices;
    const maxProbe = Math.min(total, 160);
    const maxDistSq = L3_MAX_DISTANCE_M * L3_MAX_DISTANCE_M;
    const step = total > maxProbe ? Math.max(1, Math.floor(total / maxProbe)) : 1;

    let emittedThisPass = 0;
    for (let k = 0; k < maxProbe && emittedThisPass < 2; k++) {
      const idx = (this.scanCursor + k * step) % total;
      const fl = flags[idx];
      if (!decodeAlive(fl)) continue;

      const animIdx = decodeAnimIndex(fl);
      const hitFlash = decodeHitFlash(fl);
      // 抽样近战(3)、冲锋(7)、受击脉冲/硬直(10)、拔刀切换(11)、射击瞬间(5)
      if (
        !hitFlash &&
        animIdx !== 3 &&
        animIdx !== 7 &&
        animIdx !== 10 &&
        animIdx !== 11 &&
        animIdx !== 5
      ) {
        continue;
      }

      const fBase = idx * SOLDIER_FLOAT_STRIDE;
      const sx = floats[fBase];
      const sz = floats[fBase + 2];
      const dx = sx - listenerX;
      const dz = sz - listenerZ;
      const dSq = dx * dx + dz * dz;
      if (dSq > maxDistSq) continue;

      const faction = decodeFaction(fl);
      const sqIdx = sqIndices[idx];
      const sqId = sqIdx < squads.length ? squads[sqIdx].id : undefined;

      const clipKey: VoiceClipKey =
        hitFlash || animIdx === 10
          ? 'pain_grunt'
          : animIdx === 7
            ? 'charge_shout'
            : animIdx === 11 && faction === 'laterjin'
              ? 'saber_charge'
              : animIdx === 5
                ? faction === 'laterjin'
                  ? 'volley'
                  : 'order_volley'
                : 'melee_bark';

      const dist = Math.sqrt(dSq);
      if (this.tryEmitL3(faction, clipKey, sx, sz, dist, nowMs, sqId)) {
        emittedThisPass++;
      }
    }

    this.scanCursor = (this.scanCursor + 37) % Math.max(1, total);
  }

  public tryEmitL1(
    faction: Faction,
    clipKey: VoiceClipKey,
    x: number,
    z: number,
    listenerX: number,
    listenerZ: number,
    nowMs: number,
    squadId?: string,
  ): boolean {
    if (nowMs - this.l1GlobalLastMs < L1_ANY_COOLDOWN_MS) return false;
    const lastKeyMs = this.l1ClipLastMs.get(clipKey) ?? -100000;
    if (nowMs - lastKeyMs < L1_SAME_COOLDOWN_MS) return false;

    const dist = Math.hypot(x - listenerX, z - listenerZ);
    const durSec = this.getClipDuration(faction, clipKey);
    if (!this.reserveSlot(1, dist * dist, nowMs, durSec * 1000)) {
      return false;
    }

    this.l1GlobalLastMs = nowMs;
    this.l1ClipLastMs.set(clipKey, nowMs);
    this.dispatchVoice(1, faction, clipKey, x, z, 0, durSec, 1.0, squadId);
    return true;
  }

  public tryEmitL2Single(
    faction: Faction,
    clipKey: VoiceClipKey,
    x: number,
    z: number,
    dist: number,
    nowMs: number,
    squadId?: string,
  ): boolean {
    if (dist > 145) return false;
    const sqKey = squadId ?? `${faction}_${Math.round(x / 12)}_${Math.round(z / 12)}`;
    const lastMs = this.l2SquadLastMs.get(sqKey) ?? -100000;
    if (nowMs - lastMs < L2_SQUAD_COOLDOWN_MS) return false;

    const durSec = this.getClipDuration(faction, clipKey);
    if (!this.reserveSlot(2, dist * dist, nowMs, durSec * 1000)) {
      return false;
    }
    this.l2SquadLastMs.set(sqKey, nowMs);
    this.dispatchVoice(2, faction, clipKey, x, z, 0, durSec, 0.94, squadId);
    return true;
  }

  public tryEmitL2Staggered(
    faction: Faction,
    clipKey: VoiceClipKey,
    x: number,
    z: number,
    dist: number,
    nowMs: number,
    squadId?: string,
    maxCount = 3,
  ): boolean {
    if (dist > 145) return false;
    const sqKey = squadId ?? `${faction}_${Math.round(x / 12)}_${Math.round(z / 12)}`;
    const lastMs = this.l2SquadLastMs.get(sqKey) ?? -100000;
    if (nowMs - lastMs < L2_SQUAD_COOLDOWN_MS) return false;

    const durSec = this.getClipDuration(faction, clipKey);
    if (!this.reserveSlot(2, dist * dist, nowMs, durSec * 1000)) {
      return false;
    }
    this.l2SquadLastMs.set(sqKey, nowMs);
    this.dispatchVoice(2, faction, clipKey, x, z, 0, durSec, 0.96, squadId);

    const extraCount = Math.max(0, Math.min(2, maxCount - 1));
    for (let i = 0; i < extraCount; i++) {
      const delayMs = 35 + this.rng() * 80 + i * 28;
      const delaySec = Math.min(0.12, delayMs / 1000);
      if (!this.reserveSlot(2, dist * dist, nowMs, (delaySec + durSec) * 1000)) {
        break;
      }
      const ox = x + (this.rng() - 0.5) * 7.5;
      const oz = z + (this.rng() - 0.5) * 7.5;
      this.dispatchVoice(2, faction, clipKey, ox, oz, delaySec, durSec, 0.78 - i * 0.12, squadId);
    }
    return true;
  }

  public tryEmitL3(
    faction: Faction,
    clipKey: VoiceClipKey,
    x: number,
    z: number,
    dist: number,
    nowMs: number,
    squadId?: string,
  ): boolean {
    if (dist > L3_MAX_DISTANCE_M) return false;
    if (dist <= L3_FOCUS_RADIUS_M && nowMs - this.l3FocusLastMs < L3_FOCUS_MIN_GAP_MS) {
      return false;
    }
    const sqKey = squadId ?? `${faction}_${Math.round(x / 8)}_${Math.round(z / 8)}`;
    const lastMs = this.l3SquadLastMs.get(sqKey) ?? -100000;
    if (nowMs - lastMs < L3_SQUAD_COOLDOWN_MS) return false;

    const durSec = this.getClipDuration(faction, clipKey);
    if (!this.reserveSlot(3, dist * dist, nowMs, durSec * 1000)) {
      return false;
    }

    this.l3SquadLastMs.set(sqKey, nowMs);
    if (dist <= L3_FOCUS_RADIUS_M) {
      this.l3FocusLastMs = nowMs;
    }
    this.dispatchVoice(3, faction, clipKey, x, z, 0, durSec, 0.85, squadId);
    return true;
  }

  private dispatchVoice(
    layer: VoiceLayer,
    faction: Faction,
    clipKey: VoiceClipKey,
    x: number,
    z: number,
    delaySec: number,
    durationSec: number,
    gainScale: number,
    squadId?: string,
  ): void {
    const rate = 0.92 + this.rng() * 0.17;
    const variantIdx = this.pickVariantIndex(faction, clipKey);
    this.totalEmitted++;
    this.sink({
      layer,
      faction,
      clipKey,
      variantIdx,
      x,
      z,
      playbackRate: rate,
      delaySec,
      durationSec,
      gainScale,
      squadId,
    });
  }

  private pickVariantIndex(faction: Faction, clipKey: VoiceClipKey): number {
    const entry = VOICE_SCRIPT_CATALOG[faction]?.[clipKey] ?? VOICE_SCRIPT_CATALOG.ming[clipKey];
    const count = Math.max(1, entry?.lines.length ?? 4);
    if (count === 1) return 0;
    const key = `${faction}:${clipKey}`;
    const prev = this.lastVariantByKey.get(key) ?? -1;
    let idx = Math.floor(this.rng() * count);
    if (idx === prev) {
      idx = (idx + 1) % count;
    }
    this.lastVariantByKey.set(key, idx);
    return idx;
  }

  private getClipDuration(faction: Faction, clipKey: VoiceClipKey): number {
    return (
      VOICE_SCRIPT_CATALOG[faction]?.[clipKey]?.baseDurationSec ??
      VOICE_SCRIPT_CATALOG.ming[clipKey]?.baseDurationSec ??
      0.55
    );
  }

  private commandToClipKey(cmd?: SquadCommand): VoiceClipKey {
    return clipKeyForCommand(cmd, this.campaignScenario, this.campaignAct);
  }

  private pruneExpired(nowMs: number): void {
    for (let i = this.activeSlots.length - 1; i >= 0; i--) {
      if (this.activeSlots[i].endMs <= nowMs) {
        this.activeSlots.splice(i, 1);
      }
    }
  }

  private reserveSlot(layer: VoiceLayer, distSq: number, nowMs: number, durMs: number): boolean {
    this.pruneExpired(nowMs);

    let l1Count = 0;
    let l2Count = 0;
    let l3Count = 0;
    for (let i = 0; i < this.activeSlots.length; i++) {
      const l = this.activeSlots[i].layer;
      if (l === 1) l1Count++;
      else if (l === 2) l2Count++;
      else l3Count++;
    }

    if (layer === 3) {
      if (l3Count >= L3_RESERVED_MAX || this.activeSlots.length >= MAX_VOICE_BUS_ACTIVE) {
        this.droppedByCap++;
        return false;
      }
      this.activeSlots.push({ layer: 3, endMs: nowMs + durMs, distSq });
      return true;
    }

    if (layer === 2 && l2Count >= 6) {
      this.droppedByCap++;
      return false;
    }

    if (this.activeSlots.length >= MAX_VOICE_BUS_ACTIVE) {
      // 超限优先淘汰最远距 L3 槽位；若无 L3 且为 L1 军令预留 2 路则淘汰最旧 L2
      let evictIdx = -1;
      let maxL3Dist = -1;
      for (let i = 0; i < this.activeSlots.length; i++) {
        if (this.activeSlots[i].layer === 3 && this.activeSlots[i].distSq > maxL3Dist) {
          maxL3Dist = this.activeSlots[i].distSq;
          evictIdx = i;
        }
      }
      if (evictIdx >= 0) {
        this.activeSlots.splice(evictIdx, 1);
        this.evictedL3Count++;
      } else if (layer === 1 && l1Count < 2) {
        let minEnd = Infinity;
        for (let i = 0; i < this.activeSlots.length; i++) {
          if (this.activeSlots[i].layer === 2 && this.activeSlots[i].endMs < minEnd) {
            minEnd = this.activeSlots[i].endMs;
            evictIdx = i;
          }
        }
        if (evictIdx >= 0) {
          this.activeSlots.splice(evictIdx, 1);
        } else {
          this.droppedByCap++;
          return false;
        }
      } else {
        this.droppedByCap++;
        return false;
      }
    }

    this.activeSlots.push({ layer, endMs: nowMs + durMs, distSq });
    return true;
  }
}
