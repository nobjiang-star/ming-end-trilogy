/**
 * 战役先遣队级结阵（锁定方案 A）：队内盾前、枪中、鸟铳后，队间沿拖线并列。
 * 禁止按兵种重排成一条千人三层大墙（computeUnifiedLayeredTargets）。
 * 仅用于 sarhu 带 companyId 的先遣；演武校场不得走此路径。
 */
import { CAMPAIGN_CAMP_DRESSING, isCampGateLane } from '../shared/campaignCampDressing';
import {
  isInsideCampBypassCorridor,
  signedDistanceToPolylineXZ,
} from '../shared/campaignFortProfile';
import { isCampaignMarchClearing } from '../shared/campaignBattlefieldWoods';
import {
  WORLD,
  isCavalryUnit,
  isDeepWater,
  isInRiverFord,
  sampleRiverSignedDist,
  sampleTerrainSlope,
} from '../shared/contracts';
import {
  LEVEL1_VANGUARD_PER_COMPANY,
  level1VanguardCompanyId,
} from '../shared/level1Campaign';
import { FORMATION_DEPTH_OFFSETS } from './combatTuning';
import { MAX_INFANTRY_SLOPE } from '../shared/sarhuTerrain';
import type { FormationShape, UnitType, Vec2 } from '../shared/contracts';

export interface FormationSquadHint {
  companyId?: string | null;
  authorizedCount?: number;
  formationShape?: FormationShape;
}

export interface SquadMoveTarget {
  x: number;
  z: number;
  facing: number;
  customCols?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 满编宽度估算，按编制人数而非存活。不引用 formations 以免循环依赖。 */
function footprintWidth(unitType: UnitType, count: number): number {
  const isRanged = unitType === 'ming_matchlock';
  const baseCol = isRanged ? (count > 35 ? 1.43 : 1.84) : count > 35 ? 1.26 : 1.48;
  const cols =
    count > 35
      ? clamp(Math.round(Math.sqrt(count * 3.2)), 14, 22)
      : Math.min(9, count);
  return Math.max(8.0, (cols - 1) * baseCol + 1.6);
}

function footprintDepth(unitType: UnitType, count: number): number {
  const isRanged = unitType === 'ming_matchlock';
  const baseRow = isRanged ? (count > 35 ? 1.45 : 1.72) : count > 35 ? 1.3 : 1.48;
  const cols =
    count > 35
      ? clamp(Math.round(Math.sqrt(count * 3.2)), 14, 22)
      : Math.min(9, count);
  const rows = Math.ceil(count / Math.max(1, cols));
  return Math.max(5.5, (rows - 1) * baseRow + 1.6);
}

/** 通过处收窄（专业建议 · 初版待测），非实测验收值。写入决策记录，勿写入玩家文案。 */
export const COMPANY_PASSAGE_TUNING = {
  /** 初版待测：浅滩同时最多并排队数 */
  FORD_MAX_ABREAST: 3,
  /** 初版待测：木栅门 / 土垒口同时最多通过队数 */
  GATE_MAX_ABREAST: 2,
  /** 初版待测：通过门道时队宽上限（米），勿写入玩家文案 */
  GATE_COMPANY_WIDTH_CAP_M: 10.5,
  /** 初版待测：队间标准间隙（米） */
  COMPANY_GAP_M: 3.8,
  /** 初版待测：短线压缩时间隙下限（米） */
  MIN_COMPANY_GAP_M: 2.2,
  /** 初版待测：脊线包络采样步长（米） */
  SPINE_SAMPLE_STEP_M: 10,
  /** 初版待测：收窄前瞻距离（米） */
  NARROW_LOOKAHEAD_M: 28,
  /** 初版待测：纵队队间弧长错开（米） */
  COLUMN_STAGGER_M: 22,
  /** 初版待测：队尾过完障口后再走出这段才允许展开（米） */
  EXPAND_CLEAR_MARGIN_M: 14,
  /** 初版待测：距终点不足此值时不得弹回满宽横排（米） */
  MIN_DEST_EXPAND_DIST_M: 8,
  /** 初版待测：收窄进入滞回余量（米） */
  NARROW_ENTER_MARGIN_M: 10,
  /** 初版待测：距障口这么近才开始收列（米），避免开局在开阔接近地上过早挤成纵队 */
  NARROW_ENTER_LOOKAHEAD_M: 12,
  /** 初版待测：纵队前排目标前瞻（米），须大于队深一半，避免盾枪铳均值把胡萝卜钉死在队内 */
  COLUMN_LOOKAHEAD_M: 16,
} as const;

export type CompanyRole = 'shield' | 'spear' | 'matchlock';

export function level1VanguardCompanyIndex(companyId: string): number {
  const prefix = 'ming-vanguard-';
  if (!companyId.startsWith(prefix)) return 99;
  const n = Number(companyId.slice(prefix.length));
  return Number.isFinite(n) && n >= 1 ? n : 99;
}

export function roleOfUnitType(unitType: UnitType): CompanyRole | null {
  if (unitType === 'ming_shield_guard') return 'shield';
  if (unitType === 'ming_spearman') return 'spear';
  if (unitType === 'ming_matchlock') return 'matchlock';
  return null;
}

export function layerOffsetForRole(role: CompanyRole): number {
  if (role === 'shield') return FORMATION_DEPTH_OFFSETS.SHIELD_M;
  if (role === 'spear') return FORMATION_DEPTH_OFFSETS.SPEAR_M;
  return FORMATION_DEPTH_OFFSETS.MATCHLOCK_M;
}

export function authorizedCountForRole(role: CompanyRole): number {
  return LEVEL1_VANGUARD_PER_COMPANY[role];
}

/** 满编队宽（按编制预留，不随存活收缩）。 */
export function estimateCompanyFullWidth(customCols?: number | null): number {
  const widthA = footprintWidth('ming_shield_guard', authorizedCountForRole('shield'));
  const widthB = footprintWidth('ming_spearman', authorizedCountForRole('spear'));
  const widthC = footprintWidth('ming_matchlock', authorizedCountForRole('matchlock'));
  let width = Math.max(widthA, widthB, widthC);
  if (customCols != null && customCols > 0) {
    const col = 1.26;
    width = Math.min(width, Math.max(8, (customCols - 1) * col + 1.6));
  }
  return width;
}

export function estimateCompanyFullDepth(): number {
  const d0 = footprintDepth('ming_shield_guard', authorizedCountForRole('shield'));
  const d1 = footprintDepth('ming_matchlock', authorizedCountForRole('matchlock'));
  return (
    d0 * 0.5 +
    Math.abs(FORMATION_DEPTH_OFFSETS.MATCHLOCK_M) +
    d1 * 0.5
  );
}

export interface CompanyMemberRef {
  index: number;
  companyId: string;
  unitType: UnitType;
  authorizedCount: number;
  formationShape?: FormationShape;
  center: Vec2;
}

export interface CompanyGroup {
  companyId: string;
  companyIndex: number;
  members: CompanyMemberRef[];
  complete: boolean;
}

/** 按编制序号 1–5 归组，忽略选中数组顺序。半选不视为完整混编小阵。 */
export function groupCompaniesById(members: readonly CompanyMemberRef[]): CompanyGroup[] {
  const map = new Map<string, CompanyGroup>();
  for (const m of members) {
    if (!m.companyId) continue;
    let g = map.get(m.companyId);
    if (!g) {
      g = {
        companyId: m.companyId,
        companyIndex: level1VanguardCompanyIndex(m.companyId),
        members: [],
        complete: false,
      };
      map.set(m.companyId, g);
    }
    g.members.push(m);
  }
  const out = [...map.values()].sort((a, b) => a.companyIndex - b.companyIndex);
  for (const g of out) {
    const roles = new Set(g.members.map((m) => roleOfUnitType(m.unitType)));
    g.complete = roles.has('shield') && roles.has('spear') && roles.has('matchlock');
  }
  return out;
}

export type PassageKind = 'open' | 'ford' | 'gate';

export function passageKindAt(x: number, z: number): PassageKind {
  // 唯一正式寨门（门楣下 24m）优先于浅滩圆：渡口营门心落在合流浅滩 radius+8 内，不得被误判为 ford。
  // 东坡南侧天然缓坡迂回道不属于门道（保持 open / 非 gate）。
  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    if (isCampGateLane(camp, x, z, 0.12)) return 'gate';
  }
  // 浅滩圆（含岸上占领圈），不只看水面 isInRiverFord，避免在岸上把五队拉成超宽横队再去撞深水。
  const fords = [WORLD.suziConfluenceFord, WORLD.suziSouthFord, WORLD.hunNorthFord];
  for (const f of fords) {
    if (Math.hypot(x - f.x, z - f.z) <= f.radius + 8) return 'ford';
  }
  if (isInRiverFord(x, z)) return 'ford';
  return 'open';
}

/** 终点站位：营内按门道两队并排紧凑收拢，确保五队顺利入营并落入占领圈；浅滩按三队并排。 */
export function destLayoutKind(x: number, z: number): PassageKind {
  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    const polyDist = signedDistanceToPolylineXZ(camp.polylineVerts, x, z);
    if (polyDist < -1 || isCampGateLane(camp, x, z, 0.12)) {
      return 'gate';
    }
  }
  return passageKindAt(x, z);
}

export function sampleCorridorWidth(x: number, z: number, fullAbreastWidth: number): number {
  const kind = passageKindAt(x, z);
  const companyW = estimateCompanyFullWidth();
  if (kind === 'gate') {
    return (
      COMPANY_PASSAGE_TUNING.GATE_MAX_ABREAST * COMPANY_PASSAGE_TUNING.GATE_COMPANY_WIDTH_CAP_M +
      Math.max(0, COMPANY_PASSAGE_TUNING.GATE_MAX_ABREAST - 1) * COMPANY_PASSAGE_TUNING.MIN_COMPANY_GAP_M
    );
  }
  if (kind === 'ford') {
    return (
      COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST * companyW +
      Math.max(0, COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST - 1) * COMPANY_PASSAGE_TUNING.COMPANY_GAP_M
    );
  }
  const slope = sampleTerrainSlope(x, z);
  if (slope > MAX_INFANTRY_SLOPE) return companyW + COMPANY_PASSAGE_TUNING.MIN_COMPANY_GAP_M;
  if (!isCampaignMarchClearing(x, z) && slope > MAX_INFANTRY_SLOPE * 0.75) {
    return 2 * companyW + COMPANY_PASSAGE_TUNING.COMPANY_GAP_M;
  }
  return fullAbreastWidth;
}

export function maxAbreastForKind(kind: PassageKind): number {
  if (kind === 'gate') return COMPANY_PASSAGE_TUNING.GATE_MAX_ABREAST;
  if (kind === 'ford') return COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST;
  return 99;
}

export interface CompanyAnchorLayout {
  file: number;
  rank: number;
  lat: number;
  fwd: number;
  stagger: number;
  widthCap: number | null;
}

/**
 * 沿阵面分配队锚点。短线压窄或改为前后两列，禁止线短而总宽仍按五队满展开。
 * 通过处：浅滩最多两队并排，门道同时只过一队。
 */
export function layoutCompanyAnchors(
  companyCount: number,
  lineLen: number | null,
  destKind: PassageKind,
  companyWidth: number,
): CompanyAnchorLayout[] {
  const n = companyCount;
  const layouts: CompanyAnchorLayout[] = new Array(n);
  if (n <= 0) return layouts;

  const gap = COMPANY_PASSAGE_TUNING.COMPANY_GAP_M;
  const minGap = COMPANY_PASSAGE_TUNING.MIN_COMPANY_GAP_M;
  const maxAbreast = Math.min(n, maxAbreastForKind(destKind));
  let widthCap: number | null = destKind === 'gate' ? COMPANY_PASSAGE_TUNING.GATE_COMPANY_WIDTH_CAP_M : null;
  let usedWidth = widthCap ?? companyWidth;

  let abreast = n;
  let ranks = 1;
  if (maxAbreast < n) {
    abreast = maxAbreast;
    ranks = Math.ceil(n / abreast);
  } else if (lineLen != null) {
    const full = n * usedWidth + (n - 1) * gap;
    const minFull = n * Math.min(usedWidth, 14) + (n - 1) * minGap;
    if (lineLen + 0.5 < minFull && n >= 3) {
      ranks = 2;
      abreast = Math.ceil(n / 2);
    } else if (lineLen + 0.5 < full) {
      const span = Math.max(lineLen, usedWidth);
      const fitGap = n > 1 ? (span - n * usedWidth) / (n - 1) : gap;
      if (fitGap < minGap && n >= 3) {
        ranks = 2;
        abreast = Math.ceil(n / 2);
      }
    }
  }

  abreast = Math.max(1, Math.min(abreast, n));
  ranks = Math.ceil(n / abreast);
  const depth = estimateCompanyFullDepth();
  const rowGap = destKind === 'open' ? depth + 4.0 : 8.6;

  let spacing = usedWidth + (destKind === 'gate' ? minGap : gap);
  if (ranks === 1 && lineLen != null && abreast > 1) {
    const desired = (abreast - 1) * spacing;
    if (lineLen < desired) {
      spacing = Math.max(usedWidth + minGap, lineLen / (abreast - 1));
    } else {
      spacing = lineLen / abreast;
      if (spacing < usedWidth + minGap) spacing = usedWidth + minGap;
    }
  }

  for (let i = 0; i < n; i++) {
    const rank = Math.floor(i / abreast);
    const file = i % abreast;
    // 过浅滩/门道时按固定车道对齐，供后队按各自车道跟进或超入空车道；开阔地终点可居中收尾排。
    const colsInRank =
      destKind === 'open' && rank === ranks - 1 && n % abreast !== 0 ? n % abreast : abreast;
    const lat = (file - (colsInRank - 1) / 2) * spacing;
    const fwd = -rank * rowGap;
    const stagger = rank * COMPANY_PASSAGE_TUNING.COLUMN_STAGGER_M + file * 0.15;
    layouts[i] = { file, rank, lat, fwd, stagger, widthCap };
  }
  return layouts;
}

export function totalLayoutWidth(layouts: readonly CompanyAnchorLayout[], companyWidth: number): number {
  if (layouts.length === 0) return 0;
  let minL = Infinity;
  let maxL = -Infinity;
  for (const a of layouts) {
    if (a.rank !== 0) continue;
    const half = (a.widthCap ?? companyWidth) * 0.5;
    minL = Math.min(minL, a.lat - half);
    maxL = Math.max(maxL, a.lat + half);
  }
  if (!Number.isFinite(minL)) return 0;
  return maxL - minL;
}

export interface CampaignSpine {
  points: Vec2[];
  length: number;
  arc: number[];
}

export type FordCircle = { x: number; z: number; radius: number };

export function campaignFords(): readonly FordCircle[] {
  return [WORLD.suziConfluenceFord, WORLD.suziSouthFord, WORLD.hunNorthFord];
}

function distPointToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) return Math.hypot(px - ax, pz - az);
  let u = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  return Math.hypot(px - (ax + dx * u), pz - (az + dz * u));
}

function circlePointToward(center: FordCircle, toward: Vec2, inset = 4): Vec2 {
  const vx = toward.x - center.x;
  const vz = toward.z - center.z;
  const d = Math.hypot(vx, vz) || 1;
  const r = Math.max(4, center.radius - inset);
  return { x: center.x + (vx / d) * r, z: center.z + (vz / d) * r };
}

function isBlockedPalisadeInterior(x: number, z: number): boolean {
  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    if (
      signedDistanceToPolylineXZ(camp.polylineVerts, x, z) < -1 &&
      !isCampGateLane(camp, x, z, 0.08) &&
      !isInsideCampBypassCorridor(camp, x, z, 0)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 浅滩圆心若落在木栅营内，改走圆内、栅外的可涉走廊，避免脊线穿营卡住。
 */
export function fordSpineWaypoint(ford: FordCircle, from: Vec2, to: Vec2): Vec2 {
  if (!isBlockedPalisadeInterior(ford.x, ford.z)) return { x: ford.x, z: ford.z };
  const host = CAMPAIGN_CAMP_DRESSING.find(
    (c) => signedDistanceToPolylineXZ(c.polylineVerts, ford.x, ford.z) < 0,
  );
  const pal = host?.outerRadius ?? 26;
  const r = Math.min(ford.radius - 3, pal + 5);
  let best: Vec2 | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const p = { x: ford.x + Math.cos(a) * r, z: ford.z + Math.sin(a) * r };
    if (isBlockedPalisadeInterior(p.x, p.z)) continue;
    if (isDeepWater(p.x, p.z) && !isInRiverFord(p.x, p.z) && passageKindAt(p.x, p.z) !== 'ford') continue;
    const d = distPointToSegment(p.x, p.z, from.x, from.z, to.x, to.z);
    const inFord = passageKindAt(p.x, p.z) === 'ford' || isInRiverFord(p.x, p.z);
    const score = d + (inFord ? 0 : 12);
    if (score < bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best ?? { x: ford.x, z: ford.z };
}

function pointInCampFootprint(camp: (typeof CAMPAIGN_CAMP_DRESSING)[number], x: number, z: number, pad = 0): boolean {
  return signedDistanceToPolylineXZ(camp.polylineVerts, x, z) < pad;
}

function segmentHitsCamp(camp: (typeof CAMPAIGN_CAMP_DRESSING)[number], a: Vec2, b: Vec2, pad = 2): boolean {
  const r = camp.outerRadius + pad;
  return distPointToSegment(camp.cx, camp.cz, a.x, a.z, b.x, b.z) < r;
}

function destWantsGate(camp: (typeof CAMPAIGN_CAMP_DRESSING)[number], dest: Vec2): boolean {
  if (signedDistanceToPolylineXZ(camp.polylineVerts, dest.x, dest.z) < 2) return true;
  return isCampGateLane(camp, dest.x, dest.z, 0.12) || isInsideCampBypassCorridor(camp, dest.x, dest.z, 1.5);
}

/** 终点不在营内时，绕开木栅/土垒，避免脊线穿营卡住。 */
export function campBypassPoint(camp: (typeof CAMPAIGN_CAMP_DRESSING)[number], from: Vec2, to: Vec2): Vec2 {
  const r = camp.outerRadius + 14;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  let px = -dz;
  let pz = dx;
  const plen = Math.hypot(px, pz) || 1;
  px /= plen;
  pz /= plen;
  const c1 = { x: camp.cx + px * r, z: camp.cz + pz * r };
  const c2 = { x: camp.cx - px * r, z: camp.cz - pz * r };
  const score = (p: Vec2) => {
    const wet = isDeepWater(p.x, p.z) && !isInRiverFord(p.x, p.z) ? 40 : 0;
    const blocked = isBlockedPalisadeInterior(p.x, p.z) ? 80 : 0;
    return Math.hypot(p.x - from.x, p.z - from.z) + Math.hypot(p.x - to.x, p.z - to.z) + wet + blocked;
  };
  return score(c1) <= score(c2) ? c1 : c2;
}

/** 若直线会擦深水或需要过河，选最近的可涉圆；否则仅在线段穿过浅滩圆时取该圆。 */
export function pickFordForPath(from: Vec2, to: Vec2): FordCircle | null {
  const fords = campaignFords();
  let need = false;
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const steps = Math.max(2, Math.ceil(len / 8));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t;
    const z = from.z + (to.z - from.z) * t;
    if (passageKindAt(x, z) === 'ford' || isInRiverFord(x, z)) need = true;
    if (isDeepWater(x, z) && !isInRiverFord(x, z)) need = true;
  }
  const da = sampleRiverSignedDist(from.x, from.z);
  const db = sampleRiverSignedDist(to.x, to.z);
  if (da * db < 0) need = true;
  let best: FordCircle | null = null;
  let bestD = Infinity;
  for (const f of fords) {
    const d = distPointToSegment(f.x, f.z, from.x, from.z, to.x, to.z);
    if (d < bestD) {
      best = f;
      bestD = d;
    }
    if (d <= f.radius) need = true;
  }
  if (!need) return null;
  return best;
}


/** 按实际队级脊线（可绕开叠在浅滩上的木栅）判定紧缩，不拿会穿营的直线当依据。 */
export function detectPathConstriction(from: Vec2, to: Vec2, vias?: readonly Vec2[]): PassageKind {
  const spine = buildCampaignSpine(from, to, [], vias);
  let hasFord = false;
  let hasGate = false;
  const scratch: Vec2 = { x: 0, z: 0 };
  const step = 6;
  // 忽略起点附近已在障口内的采样：夺渡后改点东坡不应因脚下仍是渡口营而把全程锁成浅滩纵队。
  const skipStart = Math.max(52, Math.min(spine.length * 0.35, 70));
  const skipEnd = Math.min(12, spine.length * 0.08);
  for (let s = 0; s <= spine.length; s += step) {
    if (s < skipStart) continue;
    if (s > spine.length - skipEnd) continue;
    pointOnSpine(spine, s, scratch);
    const kind = passageKindAt(scratch.x, scratch.z);
    if (kind === 'ford') hasFord = true;
    if (kind === 'gate') hasGate = true;
  }
  if (!hasFord && !hasGate) {
    const pts: Vec2[] = [from, ...(vias ?? []), to];
    for (let i = 1; i < pts.length; i++) {
      const ford = pickFordForPath(pts[i - 1], pts[i]);
      if (ford && Math.hypot(ford.x - from.x, ford.z - from.z) > ford.radius + 12) {
        // 仅当可涉圆不在起点邻域时才算途中浅滩
        hasFord = true;
      }
    }
  }
  // 途中浅滩用 3 队并排规划；门道在行军核按局部收窄。起点障口不单独决定全程 pathKind。
  if (hasFord) return 'ford';
  if (hasGate) return 'gate';
  return 'open';
}

function finalizeSpine(raw: readonly Vec2[], outPoints: Vec2[]): CampaignSpine {
  outPoints.length = 0;
  const step = COMPANY_PASSAGE_TUNING.SPINE_SAMPLE_STEP_M;
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const prev = outPoints[outPoints.length - 1];
    if (!prev) {
      outPoints.push({ x: p.x, z: p.z });
      continue;
    }
    if (i > 0) {
      const a = raw[i - 1];
      const len = Math.hypot(p.x - a.x, p.z - a.z);
      const segs = Math.max(1, Math.ceil(len / step));
      for (let s = 1; s <= segs; s++) {
        const t = s / segs;
        const x = a.x + (p.x - a.x) * t;
        const z = a.z + (p.z - a.z) * t;
        const last = outPoints[outPoints.length - 1];
        if (!last || Math.hypot(x - last.x, z - last.z) > 1.2) outPoints.push({ x, z });
      }
    }
  }
  if (outPoints.length === 1 && raw.length > 0) {
    const last = raw[raw.length - 1];
    outPoints.push({ x: last.x, z: last.z });
  }
  const arc: number[] = new Array(outPoints.length);
  if (outPoints.length > 0) arc[0] = 0;
  let total = 0;
  for (let i = 1; i < outPoints.length; i++) {
    total += Math.hypot(outPoints[i].x - outPoints[i - 1].x, outPoints[i].z - outPoints[i - 1].z);
    arc[i] = total;
  }
  return { points: outPoints, length: total, arc };
}

/**
 * 队级脊线：若需要过河或直线会擦深水，则改走浅滩圆心走廊，不只取直线上的种类切换点。
 */
export function buildCampaignSpine(
  from: Vec2,
  to: Vec2,
  outPoints: Vec2[] = [],
  vias?: readonly Vec2[],
): CampaignSpine {
  const raw: Vec2[] = [{ x: from.x, z: from.z }];
  const mid = vias ?? [];
  const hops: Vec2[] = [...mid, { x: to.x, z: to.z }];
  let cursor = from;
  for (const hop of hops) {
    const ford = pickFordForPath(cursor, hop);
    if (ford) {
      const corridor = fordSpineWaypoint(ford, cursor, hop);
      const inFrom = Math.hypot(cursor.x - ford.x, cursor.z - ford.z) <= ford.radius - 2
        && !isBlockedPalisadeInterior(cursor.x, cursor.z);
      const inTo = Math.hypot(hop.x - ford.x, hop.z - ford.z) <= ford.radius - 2
        && !isBlockedPalisadeInterior(hop.x, hop.z);
      if (!inFrom) {
        const approach = circlePointToward(ford, cursor);
        raw.push(isBlockedPalisadeInterior(approach.x, approach.z) ? corridor : approach);
      }
      const corridorDot =
        (corridor.x - cursor.x) * (hop.x - cursor.x) +
        (corridor.z - cursor.z) * (hop.z - cursor.z);
      if (!inFrom || corridorDot >= 0) {
        raw.push(corridor);
      }
      if (!inTo) {
        const exit = circlePointToward(ford, hop);
        const exitDot =
          (exit.x - cursor.x) * (hop.x - cursor.x) +
          (exit.z - cursor.z) * (hop.z - cursor.z);
        if (!inFrom || exitDot >= 0) {
          raw.push(isBlockedPalisadeInterior(exit.x, exit.z) ? corridor : exit);
        }
      }
      cursor = raw[raw.length - 1];
    }
    // 终点不在营内时绕开木栅，避免过浅滩后再沿直线穿营。
    for (const camp of CAMPAIGN_CAMP_DRESSING) {
      if (destWantsGate(camp, hop)) continue;
      if (pointInCampFootprint(camp, cursor.x, cursor.z, -1) || pointInCampFootprint(camp, hop.x, hop.z, -1)) continue;
      if (segmentHitsCamp(camp, cursor, hop, 2)) {
        raw.push(campBypassPoint(camp, cursor, hop));
        cursor = raw[raw.length - 1];
      }
    }
    raw.push({ x: hop.x, z: hop.z });
    cursor = hop;
  }
  return finalizeSpine(raw, outPoints);
}

export function spineVisitsFordableCircle(spine: CampaignSpine, ford: FordCircle, slack = 4): boolean {
  for (const p of spine.points) {
    if (Math.hypot(p.x - ford.x, p.z - ford.z) <= ford.radius - slack) return true;
  }
  const scratch: Vec2 = { x: 0, z: 0 };
  const step = 4;
  for (let s = 0; s <= spine.length; s += step) {
    pointOnSpine(spine, s, scratch);
    if (Math.hypot(scratch.x - ford.x, scratch.z - ford.z) <= ford.radius - slack) return true;
  }
  return false;
}

export function spineHasDeepWater(spine: CampaignSpine, step = 4): boolean {
  const scratch: Vec2 = { x: 0, z: 0 };
  for (let s = 0; s <= spine.length; s += step) {
    pointOnSpine(spine, s, scratch);
    if (isDeepWater(scratch.x, scratch.z) && !isInRiverFord(scratch.x, scratch.z) && passageKindAt(scratch.x, scratch.z) !== 'ford') {
      return true;
    }
  }
  return false;
}

export function pointOnSpine(spine: CampaignSpine, s: number, out: Vec2): void {
  const pts = spine.points;
  if (pts.length === 0) {
    out.x = 0;
    out.z = 0;
    return;
  }
  if (pts.length === 1 || s <= 0) {
    out.x = pts[0].x;
    out.z = pts[0].z;
    return;
  }
  if (s >= spine.length) {
    const last = pts[pts.length - 1];
    out.x = last.x;
    out.z = last.z;
    return;
  }
  for (let i = 1; i < pts.length; i++) {
    if (s <= spine.arc[i] || i === pts.length - 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const seg = spine.arc[i] - spine.arc[i - 1];
      const u = seg > 1e-6 ? (s - spine.arc[i - 1]) / seg : 0;
      out.x = a.x + (b.x - a.x) * u;
      out.z = a.z + (b.z - a.z) * u;
      return;
    }
  }
  const last = pts[pts.length - 1];
  out.x = last.x;
  out.z = last.z;
}

export function spineFrameAt(spine: CampaignSpine, s: number): { x: number; z: number; tx: number; tz: number; nx: number; nz: number } {
  const p: Vec2 = { x: 0, z: 0 };
  pointOnSpine(spine, s, p);
  const s0 = Math.max(0, s - 2);
  const s1 = Math.min(spine.length, s + 2);
  const a: Vec2 = { x: 0, z: 0 };
  const b: Vec2 = { x: 0, z: 0 };
  pointOnSpine(spine, s0, a);
  pointOnSpine(spine, s1, b);
  let tx = b.x - a.x;
  let tz = b.z - a.z;
  const len = Math.hypot(tx, tz) || 1;
  tx /= len;
  tz /= len;
  return { x: p.x, z: p.z, tx, tz, nx: tz, nz: -tx };
}

export function fillSpineEnvelope(spine: CampaignSpine, fullWidth: number, envelope: number[]): number[] {
  envelope.length = spine.points.length;
  for (let i = 0; i < spine.points.length; i++) {
    const p = spine.points[i];
    envelope[i] = sampleCorridorWidth(p.x, p.z, fullWidth);
  }
  return envelope;
}

export function envelopeWidthAt(spine: CampaignSpine, envelope: readonly number[], s: number, lookahead = 0): number {
  if (envelope.length === 0 || spine.points.length === 0) return sampleCorridorWidth(0, 0, 200);
  let minW = Infinity;
  const s1 = Math.min(spine.length, s + lookahead);
  for (let i = 0; i < spine.points.length; i++) {
    const a = spine.arc[i];
    const b = i + 1 < spine.arc.length ? spine.arc[i + 1] : a;
    if (b < s - 1) continue;
    if (a > s1 + 1) break;
    minW = Math.min(minW, envelope[i] ?? minW);
  }
  if (!Number.isFinite(minW)) minW = envelope[envelope.length - 1] ?? 200;
  return minW;
}

function isConstrictedSample(width: number, fullWidth: number, companyWidth: number, x: number, z: number): boolean {
  const kind = passageKindAt(x, z);
  if (kind === 'ford' || kind === 'gate') return true;
  const two = 2 * companyWidth + COMPANY_PASSAGE_TUNING.COMPANY_GAP_M + 4;
  return width + 0.5 < Math.min(fullWidth, two + 8) && width < fullWidth * 0.92;
}

/** 脊线上第一处需要收窄的弧长；没有则 -1。起点已在障口内时跳过起点邻域（至少 52m），避免脚下障口一出发就收列。 */
export function firstConstrictionArc(spine: CampaignSpine, envelope: readonly number[], fullWidth: number, companyWidth: number): number {
  const p0 = spine.points[0];
  const startsInConstriction = p0 ? passageKindAt(p0.x, p0.z) !== 'open' : false;
  const skip = startsInConstriction ? Math.max(52, Math.min(spine.length * 0.35, 70)) : 0;
  for (let i = 0; i < spine.points.length; i++) {
    if ((spine.arc[i] ?? 0) < skip) continue;
    const w = envelope[i] ?? fullWidth;
    const p = spine.points[i];
    if (isConstrictedSample(w, fullWidth, companyWidth, p.x, p.z)) return spine.arc[i] ?? 0;
  }
  return -1;
}

/** 脊线上最后一处收窄的弧长；没有则 -1。展开必须等队尾过完此点再加滞回余量。 */
export function lastConstrictionArc(spine: CampaignSpine, envelope: readonly number[], fullWidth: number, companyWidth: number): number {
  let last = -1;
  for (let i = 0; i < spine.points.length; i++) {
    const w = envelope[i] ?? fullWidth;
    const p = spine.points[i];
    if (isConstrictedSample(w, fullWidth, companyWidth, p.x, p.z)) last = spine.arc[i] ?? last;
  }
  return last;
}

/**
 * 按队的左右关系分配过障鱼贯位：左队仍在左车道，带 rank 错开，禁止多队共用同一锚。
 * pathKind 为 ford/gate 时即使终点开阔也排队，不能五队都是 rank=0。
 */
export function assignPassageLayouts(plan: CompanyFormationPlan, pathKind: PassageKind): void {
  plan.pathKind = pathKind;
  const n = plan.companies.length;
  const kind: PassageKind = pathKind === 'open' ? plan.destKind : pathKind;
  const layouts = layoutCompanyAnchors(n, null, kind, plan.companyWidth);
  const order = [...plan.companies].sort((a, b) => {
    const d = a.layout.lat - b.layout.lat;
    return Math.abs(d) > 0.4 ? d : a.companyIndex - b.companyIndex;
  });
  for (let i = 0; i < order.length; i++) {
    const lay = layouts[i] ?? layouts[layouts.length - 1];
    if (lay) order[i].passage = { ...lay };
  }
  plan.passageWidth = totalLayoutWidth(layouts, plan.companyWidth);
}

export interface PlannedCompany {
  companyId: string;
  companyIndex: number;
  /** 终点站位（开阔地可为五队并排）。过障过程中不要用这个 lat 叠车道。 */
  layout: CompanyAnchorLayout;
  /** 过障鱼贯站位：带 rank / stagger，禁止多队共用同一锚。 */
  passage: CompanyAnchorLayout;
  destX: number;
  destZ: number;
  destFacing: number;
  customCols?: number;
}

export interface CompanyFormationPlan {
  companies: PlannedCompany[];
  facing: number;
  destKind: PassageKind;
  /** 从起点到终点的路径紧缩（只要穿过浅滩/门道即为 ford/gate），与终点开阔地无关。 */
  pathKind: PassageKind;
  companyWidth: number;
  totalWidth: number;
  passageWidth: number;
  spineFrom?: Vec2;
  spineTo?: Vec2;
}

function facingFromLine(
  start: Vec2,
  end: Vec2,
  fromX: number,
  fromZ: number,
): { facing: number; midX: number; midZ: number; lineLen: number; rightX: number; rightZ: number; fwdX: number; fwdZ: number } {
  const lx = end.x - start.x;
  const lz = end.z - start.z;
  const lineLen = Math.hypot(lx, lz);
  let rightX = lineLen > 1e-4 ? lx / lineLen : 1;
  let rightZ = lineLen > 1e-4 ? lz / lineLen : 0;
  let fwdX = -rightZ;
  let fwdZ = rightX;
  const midX = (start.x + end.x) * 0.5;
  const midZ = (start.z + end.z) * 0.5;
  const pushX = midX - fromX;
  const pushZ = midZ - fromZ;
  const pushLen = Math.hypot(pushX, pushZ);
  if (pushLen > 3.0 ? fwdX * pushX + fwdZ * pushZ < 0 : fwdX < -0.05) {
    fwdX = -fwdX;
    fwdZ = -fwdZ;
    rightX = -rightX;
    rightZ = -rightZ;
  }
  const facing = Math.atan2(fwdX, fwdZ);
  return { facing, midX, midZ, lineLen, rightX, rightZ, fwdX, fwdZ };
}

function applyLayerTargets(
  groups: readonly CompanyGroup[],
  layouts: readonly CompanyAnchorLayout[],
  midX: number,
  midZ: number,
  facing: number,
  fwdX: number,
  fwdZ: number,
  rightX: number,
  rightZ: number,
  nMembers: number,
  customCols: number | undefined,
  destKind: PassageKind,
  companyWidth: number,
  centers?: readonly Vec2[],
  unitTypes?: readonly UnitType[],
): { targets: SquadMoveTarget[]; plan: CompanyFormationPlan } {
  const targets = new Array<SquadMoveTarget>(nMembers);
  const planned: PlannedCompany[] = [];
  let cols = customCols;
  if (destKind === 'gate') {
    const cap = COMPANY_PASSAGE_TUNING.GATE_COMPANY_WIDTH_CAP_M;
    const col = 1.26;
    const maxCols = Math.max(4, Math.floor((cap - 1.6) / col + 1));
    cols = cols != null ? Math.min(cols, maxCols) : maxCols;
  }
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const lay = layouts[gi];
    const destX = midX + rightX * lay.lat + fwdX * lay.fwd;
    const destZ = midZ + rightZ * lay.lat + fwdZ * lay.fwd;
    planned.push({
      companyId: g.companyId,
      companyIndex: g.companyIndex,
      layout: lay,
      passage: { ...lay },
      destX,
      destZ,
      destFacing: facing,
      customCols: cols,
    });
    const isSpecial = g.members.every((m) => m.formationShape === 'special');
    for (const m of g.members) {
      const role = roleOfUnitType(m.unitType);
      let x = destX;
      let z = destZ;
      if (isSpecial) {
        // 队级圆阵：鸟铳内、枪中、盾外。半选只放已选子队所在环，不代未选子队移动。
        const r = role === 'matchlock' ? 5.8 : role === 'spear' ? 9.6 : 13.4;
        x = destX - fwdX * 0.2;
        z = destZ - fwdZ * 0.2;
        // 锚点仍是圆心；子队中心略沿环半径向后，避免三子队叠在圆心。
        x += -fwdX * (r * 0.15);
        z += -fwdZ * (r * 0.15);
      } else if (role) {
        const off = layerOffsetForRole(role);
        x = destX + fwdX * off;
        z = destZ + fwdZ * off;
      }
      targets[m.index] = { x, z, facing, customCols: cols };
    }
  }

  // 非五队直属外翼部队（如辽东轻骑 ming_liaodong_cavalry）：不编入步队三层小阵，也不占过滩并排位，
  // 站位落在拖线/队阵外侧翼。
  let minEdge = 0;
  let maxEdge = 0;
  for (let li = 0; li < layouts.length; li++) {
    const a = layouts[li];
    if (a.rank !== 0) continue;
    const half = (a.widthCap ?? companyWidth) * 0.5;
    if (a.lat - half < minEdge) minEdge = a.lat - half;
    if (a.lat + half > maxEdge) maxEdge = a.lat + half;
  }
  let leftWingCount = 0;
  let rightWingCount = 0;
  for (let i = 0; i < nMembers; i++) {
    if (targets[i]) continue;
    const isCav = unitTypes ? isCavalryUnit(unitTypes[i]) : false;
    const cur = centers?.[i];
    const sideProj = cur ? (cur.x - midX) * rightX + (cur.z - midZ) * rightZ : 1;
    const useLeft = sideProj < -0.5;
    const slotIdx = useLeft ? leftWingCount++ : rightWingCount++;
    const wingPad = destKind === 'gate' ? 8.5 : isCav ? 14.0 : 10.0;
    const wingLat = useLeft
      ? minEdge - wingPad - slotIdx * 16
      : maxEdge + wingPad + slotIdx * 16;
    const wingFwd = destKind === 'gate' ? -4.0 : -6.0;
    targets[i] = {
      x: midX + rightX * wingLat + fwdX * wingFwd,
      z: midZ + rightZ * wingLat + fwdZ * wingFwd,
      facing,
    };
  }

  const plan: CompanyFormationPlan = {
    companies: planned,
    facing,
    destKind,
    pathKind: destKind,
    companyWidth,
    totalWidth: totalLayoutWidth(layouts, companyWidth),
    passageWidth: totalLayoutWidth(layouts, companyWidth),
  };
  assignPassageLayouts(plan, destKind);
  return { targets, plan };
}

export function hasCompanyHints(hints: readonly FormationSquadHint[] | undefined): boolean {
  if (!hints) return false;
  for (let i = 0; i < hints.length; i++) {
    if (hints[i]?.companyId) return true;
  }
  return false;
}

export function membersFromHints(
  centers: readonly Vec2[],
  unitTypes: readonly UnitType[],
  hints: readonly FormationSquadHint[],
): CompanyMemberRef[] {
  const members: CompanyMemberRef[] = [];
  const n = centers.length;
  for (let i = 0; i < n; i++) {
    const id = hints[i]?.companyId;
    if (!id) continue;
    members.push({
      index: i,
      companyId: id,
      unitType: unitTypes[i],
      authorizedCount: hints[i]?.authorizedCount ?? authorizedCountForRole(roleOfUnitType(unitTypes[i]) ?? 'spear'),
      formationShape: hints[i]?.formationShape,
      center: centers[i],
    });
  }
  return members;
}

export function planCompanyPointFormation(
  centers: readonly Vec2[],
  unitTypes: readonly UnitType[],
  hints: readonly FormationSquadHint[],
  destX: number,
  destZ: number,
  explicitFacing?: number,
): { targets: SquadMoveTarget[]; plan: CompanyFormationPlan } | null {
  const members = membersFromHints(centers, unitTypes, hints);
  if (members.length === 0) return null;
  const groups = groupCompaniesById(members);
  if (groups.length === 0) return null;

  let avgX = 0;
  let avgZ = 0;
  for (const c of centers) {
    avgX += c.x;
    avgZ += c.z;
  }
  avgX /= centers.length;
  avgZ /= centers.length;
  const dx = destX - avgX;
  const dz = destZ - avgZ;
  const dist = Math.hypot(dx, dz);
  const facing =
    explicitFacing !== undefined
      ? explicitFacing
      : dist > 0.8
        ? Math.atan2(dx, dz)
        : 1.57;
  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const rightX = Math.cos(facing);
  const rightZ = -Math.sin(facing);
  const kind = destLayoutKind(destX, destZ);
  const pathKind = detectPathConstriction({ x: avgX, z: avgZ }, { x: destX, z: destZ });
  const companyWidth = estimateCompanyFullWidth();
  const layouts = layoutCompanyAnchors(groups.length, null, kind, companyWidth);
  const result = applyLayerTargets(
    groups,
    layouts,
    destX,
    destZ,
    facing,
    fwdX,
    fwdZ,
    rightX,
    rightZ,
    centers.length,
    undefined,
    kind,
    companyWidth,
    centers,
    unitTypes,
  );
  result.plan.spineFrom = { x: avgX, z: avgZ };
  result.plan.spineTo = { x: destX, z: destZ };
  assignPassageLayouts(result.plan, pathKind);
  return result;
}

export function planCompanyLineFormation(
  centers: readonly Vec2[],
  unitTypes: readonly UnitType[],
  hints: readonly FormationSquadHint[],
  lineStart: Vec2,
  lineEnd: Vec2,
  singleUnitSpacing = 1.38,
): { targets: SquadMoveTarget[]; plan: CompanyFormationPlan } | null {
  const members = membersFromHints(centers, unitTypes, hints);
  if (members.length === 0) return null;
  const groups = groupCompaniesById(members);
  if (groups.length === 0) return null;

  let avgX = 0;
  let avgZ = 0;
  for (const c of centers) {
    avgX += c.x;
    avgZ += c.z;
  }
  avgX /= centers.length;
  avgZ /= centers.length;

  const lx = lineEnd.x - lineStart.x;
  const lz = lineEnd.z - lineStart.z;
  const rawLen = Math.hypot(lx, lz);
  if (rawLen < 2.5) {
    return planCompanyPointFormation(centers, unitTypes, hints, lineEnd.x, lineEnd.z);
  }

  const frame = facingFromLine(lineStart, lineEnd, avgX, avgZ);
  const kind = destLayoutKind(frame.midX, frame.midZ);
  const pathKind = detectPathConstriction({ x: avgX, z: avgZ }, { x: frame.midX, z: frame.midZ }, [
    lineStart,
    lineEnd,
  ]);
  const companyWidth = estimateCompanyFullWidth();
  const layouts = layoutCompanyAnchors(groups.length, frame.lineLen, kind, companyWidth);

  let customCols: number | undefined;
  if (groups.length === 1) {
    customCols = Math.max(4, Math.min(40, Math.round(frame.lineLen / Math.max(1.1, singleUnitSpacing))));
  }

  const result = applyLayerTargets(
    groups,
    layouts,
    frame.midX,
    frame.midZ,
    frame.facing,
    frame.fwdX,
    frame.fwdZ,
    frame.rightX,
    frame.rightZ,
    centers.length,
    customCols,
    kind,
    companyWidth,
    centers,
    unitTypes,
  );
  result.plan.spineFrom = { x: avgX, z: avgZ };
  result.plan.spineTo = { x: frame.midX, z: frame.midZ };
  assignPassageLayouts(result.plan, pathKind);
  return result;
}

/** 锁阵：绕编队质心平移+旋转，队左右关系保持，队内层次按新朝向重排，盾在新正面。 */
export function planCompanyLockFormation(
  centers: readonly Vec2[],
  unitTypes: readonly UnitType[],
  hints: readonly FormationSquadHint[],
  destX: number,
  destZ: number,
  currentFacings: readonly number[],
): { targets: SquadMoveTarget[]; plan: CompanyFormationPlan } | null {
  const members = membersFromHints(centers, unitTypes, hints);
  if (members.length === 0) return null;
  const groups = groupCompaniesById(members);
  if (groups.length === 0) return null;

  let gcx = 0;
  let gcz = 0;
  const companyCenters: Vec2[] = groups.map((g) => {
    let x = 0;
    let z = 0;
    for (const m of g.members) {
      x += m.center.x;
      z += m.center.z;
    }
    const c = { x: x / g.members.length, z: z / g.members.length };
    gcx += c.x;
    gcz += c.z;
    return c;
  });
  gcx /= groups.length;
  gcz /= groups.length;

  const dx = destX - gcx;
  const dz = destZ - gcz;
  const dist = Math.hypot(dx, dz);
  let oldFacing = 0;
  if (currentFacings.length > 0) {
    oldFacing = currentFacings[0];
  } else {
    oldFacing = 1.57;
  }
  // Prefer facing implied by current shield-to-rear if a complete company exists.
  for (const g of groups) {
    const sh = g.members.find((m) => roleOfUnitType(m.unitType) === 'shield');
    const fire = g.members.find((m) => roleOfUnitType(m.unitType) === 'matchlock');
    if (sh && fire) {
      oldFacing = Math.atan2(sh.center.x - fire.center.x, sh.center.z - fire.center.z);
      break;
    }
  }
  const newFacing = dist > 0.8 ? Math.atan2(dx, dz) : oldFacing;
  const oldFwdX = Math.sin(oldFacing);
  const oldFwdZ = Math.cos(oldFacing);
  const oldRightX = Math.cos(oldFacing);
  const oldRightZ = -Math.sin(oldFacing);
  const fwdX = Math.sin(newFacing);
  const fwdZ = Math.cos(newFacing);
  const rightX = Math.cos(newFacing);
  const rightZ = -Math.sin(newFacing);

  const targets = new Array<SquadMoveTarget>(centers.length);
  const planned: PlannedCompany[] = [];
  const companyWidth = estimateCompanyFullWidth();
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const cc = companyCenters[gi];
    const ox = cc.x - gcx;
    const oz = cc.z - gcz;
    const lat = ox * oldRightX + oz * oldRightZ;
    const fwd = ox * oldFwdX + oz * oldFwdZ;
    const destCX = destX + rightX * lat + fwdX * fwd;
    const destCZ = destZ + rightZ * lat + fwdZ * fwd;
    planned.push({
      companyId: g.companyId,
      companyIndex: g.companyIndex,
      layout: { file: gi, rank: 0, lat, fwd, stagger: 0, widthCap: null },
      passage: { file: gi, rank: 0, lat, fwd, stagger: 0, widthCap: null },
      destX: destCX,
      destZ: destCZ,
      destFacing: newFacing,
    });
    const isSpecial = g.members.every((m) => m.formationShape === 'special');
    for (const m of g.members) {
      const role = roleOfUnitType(m.unitType);
      let x = destCX;
      let z = destCZ;
      if (!isSpecial && role) {
        const off = layerOffsetForRole(role);
        x += fwdX * off;
        z += fwdZ * off;
      }
      targets[m.index] = { x, z, facing: newFacing };
    }
  }
  for (let i = 0; i < centers.length; i++) {
    if (targets[i]) continue;
    const ox = centers[i].x - gcx;
    const oz = centers[i].z - gcz;
    const lat = ox * oldRightX + oz * oldRightZ;
    const fwd = ox * oldFwdX + oz * oldFwdZ;
    targets[i] = {
      x: destX + rightX * lat + fwdX * fwd,
      z: destZ + rightZ * lat + fwdZ * fwd,
      facing: newFacing,
    };
  }
  const destKind = destLayoutKind(destX, destZ);
  const pathKind = detectPathConstriction({ x: gcx, z: gcz }, { x: destX, z: destZ });
  const plan: CompanyFormationPlan = {
    companies: planned,
    facing: newFacing,
    destKind,
    pathKind,
    companyWidth,
    totalWidth: totalLayoutWidth(
      planned.map((p) => p.layout),
      companyWidth,
    ),
    passageWidth: companyWidth,
    spineFrom: { x: gcx, z: gcz },
    spineTo: { x: destX, z: destZ },
  };
  assignPassageLayouts(plan, pathKind);
  return { targets, plan };
}

export function companyCircleRadius(role: CompanyRole): number {
  if (role === 'matchlock') return 5.8;
  if (role === 'spear') return 9.6;
  return 13.4;
}

/** 队级圆阵槽位：按成员下标沿环分布，死槽留空。 */
export function placeCompanyRingSlot(
  index: number,
  count: number,
  cx: number,
  cz: number,
  radius: number,
  facing: number,
  out: Vec2,
): void {
  const ang = facing + (index / Math.max(1, count)) * Math.PI * 2;
  out.x = cx + Math.sin(ang) * radius;
  out.z = cz + Math.cos(ang) * radius;
}

export function officialCompanyIds(): readonly string[] {
  return [0, 1, 2, 3, 4].map((i) => level1VanguardCompanyId(i));
}
