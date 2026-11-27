/**
 * 1619 明军野战营垒系统（共享契约与几何/碰撞/登墙数学，主线程与 simWorker 同源）
 * 严格遵循 1619 史实与【合理复原 / 玩法改编】分层：
 *  - 明军野战防线采用夯土垣墙 + 削尖木栅 + 门楼木门 + 敌台望楼 + 护滩/烽燧土垒 + 拒马鹿角；
 *  - 严禁出现明清后期石砌棱堡或清代旗帜；
 *  - 零 Three.js 依赖，可在 simWorker / Node 测试 / 渲染主线程直接运行。
 */
import type { Faction, ScenarioId, Vec2 } from './contracts';
import {
  sarhuHunRiverCenterZ,
  sarhuIsDeepWater,
  sarhuIsInFord,
  sarhuSuziRiverCenterX,
} from './sarhuTerrain';

export type FortificationKind =
  | 'earth_palisade'
  | 'watchtower'
  | 'earthwork_redoubt'
  | 'gatehouse';

export interface RampartSlot {
  x: number;
  z: number;
  yOffset: number;
  facing: number;
  fortId: string;
  coverCos: number;
}

export interface WallSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  thickness: number;
  height: number;
  isGate?: boolean;
  fortId: string;
}

export interface FortificationDef {
  id: string;
  name: string;
  scenario: ScenarioId;
  faction: Faction;
  kind: FortificationKind;
  center: Vec2;
  radius: number;
  wallHeight: number;
  facing: number;
  maxHp: number;
  rampPoints: Vec2[];
  wallSegments: WallSegment[];
  rampartSlots: RampartSlot[];
  description: string;
}

export interface FortificationRuntimeState {
  id: string;
  hp: number;
  maxHp: number;
  gateBreached: boolean;
  garrisonSquadIds: string[];
  garrisonUnitCount: number;
  ownerFaction: Faction;
}

export interface WallCollisionResult {
  x: number;
  z: number;
  collided: boolean;
  hitGateFortId: string | null;
}

const EPS = 1e-6;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 局部坐标 (lx: 右翼, lz: 前向) 映射到世界 XZ（与 Three.js rotation.y = facing 严格一致）
 */
function localToWorld(center: Vec2, facing: number, lx: number, lz: number): Vec2 {
  const c = Math.cos(facing);
  const s = Math.sin(facing);
  return {
    x: center.x + lx * c + lz * s,
    z: center.z - lx * s + lz * c,
  };
}

function makeSegment(
  center: Vec2,
  facing: number,
  fortId: string,
  axLocal: number,
  azLocal: number,
  bxLocal: number,
  bzLocal: number,
  thickness: number,
  height: number,
  isGate = false,
): WallSegment {
  const a = localToWorld(center, facing, axLocal, azLocal);
  const b = localToWorld(center, facing, bxLocal, bzLocal);
  return {
    ax: a.x,
    az: a.z,
    bx: b.x,
    bz: b.z,
    thickness,
    height,
    isGate: isGate ? true : undefined,
    fortId,
  };
}

function makeSlot(
  center: Vec2,
  baseFacing: number,
  fortId: string,
  lx: number,
  lz: number,
  yOffset: number,
  localFacingDelta: number,
  coverCos: number,
): RampartSlot {
  const p = localToWorld(center, baseFacing, lx, lz);
  return {
    x: p.x,
    z: p.z,
    yOffset,
    facing: baseFacing + localFacingDelta,
    fortId,
    coverCos,
  };
}

/** 沿局部线段 (ax,az)->(bx,bz) 向内偏移生成双排马道女墙战位 */
function addLineRampartSlots(
  out: RampartSlot[],
  center: Vec2,
  baseFacing: number,
  fortId: string,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  count: number,
  yOffset: number,
  inwardDist1: number,
  inwardDist2: number,
  coverCos1 = 0.72,
  coverCos2 = 0.56,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  // 线段外法向（默认在 +Z 侧，即 (dz, -dx) 归一后偏向前方）
  let nx = dz / len;
  let nz = -dx / len;
  if (nx * 0 + nz * 1 < 0) {
    // 统一约定 inward 为朝营垒内部方向；对折线按局部外向朝向判别
    nx = -nx;
    nz = -nz;
  }
  const outwardFacing = Math.atan2(
    nx * Math.cos(baseFacing) + nz * Math.sin(baseFacing),
    -nx * Math.sin(baseFacing) + nz * Math.cos(baseFacing),
  );

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : (i + 0.5) / count;
    const px = ax + dx * t;
    const pz = az + dz * t;
    out.push({
      ...localToWorld(center, baseFacing, px - nx * inwardDist1, pz - nz * inwardDist1),
      yOffset,
      facing: outwardFacing,
      fortId,
      coverCos: coverCos1,
    });
  }
  if (inwardDist2 > 0) {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : (i + 0.5) / count;
      const px = ax + dx * t;
      const pz = az + dz * t;
      out.push({
        ...localToWorld(center, baseFacing, px - nx * inwardDist2, pz - nz * inwardDist2),
        yOffset,
        facing: outwardFacing,
        fortId,
        coverCos: coverCos2,
      });
    }
  }
}

function distPointToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { distSq: number; cx: number; cz: number; t: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= EPS) {
    const dx = px - ax;
    const dz = pz - az;
    return { distSq: dx * dx + dz * dz, cx: ax, cz: az, t: 0 };
  }
  const t = clamp01(((px - ax) * abx + (pz - az) * abz) / lenSq);
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { distSq: dx * dx + dz * dz, cx, cz, t };
}

// ============================================================================
// 第一关「萨尔浒之战」四座 1619 明军营垒（严格避开深水、崖壁与开局刷兵点）
// ============================================================================

function buildSarhuEastPalisade(): FortificationDef {
  const id = 'sarhu_east_palisade';
  const center: Vec2 = { x: -234, z: 192 };
  const facing = 2.15; // 面向东北东（俯瞰苏子河口与东岸进军谷道）
  const wallHeight = 3.1;

  // 80m 宽弧折式夯土木栅防线（中设 9.6m 可破坏包铁木门，左右双翼微向后折便于侧射交叉）
  const wallSegments: WallSegment[] = [
    makeSegment(center, facing, id, -39.0, -3.6, -21.0, -1.0, 2.6, wallHeight),
    makeSegment(center, facing, id, -21.0, -1.0, -4.8, 0.0, 2.6, wallHeight),
    makeSegment(center, facing, id, -4.8, 0.0, 4.8, 0.0, 2.2, 3.4, true),
    makeSegment(center, facing, id, 4.8, 0.0, 21.0, -1.0, 2.6, wallHeight),
    makeSegment(center, facing, id, 21.0, -1.0, 39.0, -3.6, 2.6, wallHeight),
  ];

  // 后侧三条马道登城坡道
  const rampPoints: Vec2[] = [
    localToWorld(center, facing, -22.0, -7.4),
    localToWorld(center, facing, 0.0, -7.2),
    localToWorld(center, facing, 22.0, -7.4),
  ];

  // 76 个双排登墙女墙战位（前排 38 + 后排 38，含门楼栈桥 4 位）
  const rampartSlots: RampartSlot[] = [];
  addLineRampartSlots(rampartSlots, center, facing, id, -37.5, -3.4, -21.5, -1.1, 9, wallHeight, 1.75, 3.25);
  addLineRampartSlots(rampartSlots, center, facing, id, -20.5, -0.95, -5.6, -0.05, 9, wallHeight, 1.75, 3.25);
  // 门楼栈桥 2+2 位
  for (const lx of [-2.4, 2.4]) {
    rampartSlots.push(makeSlot(center, facing, id, lx, -1.25, 3.35, 0, 0.76));
    rampartSlots.push(makeSlot(center, facing, id, lx, -2.65, 3.35, 0, 0.58));
  }
  addLineRampartSlots(rampartSlots, center, facing, id, 5.6, -0.05, 20.5, -0.95, 9, wallHeight, 1.75, 3.25);
  addLineRampartSlots(rampartSlots, center, facing, id, 21.5, -1.1, 37.5, -3.4, 9, wallHeight, 1.75, 3.25);

  return {
    id,
    name: '萨尔浒大营东垣',
    scenario: 'sarhu',
    faction: 'ming',
    kind: 'earth_palisade',
    center,
    radius: 44,
    wallHeight,
    facing,
    maxHp: 2400,
    rampPoints,
    wallSegments,
    rampartSlots,
    description: '萨尔浒山大营东侧夯土垣墙与削尖木栅，中设包铁双扇营门，后连三条马道，墙顶可容两排弓铳守军依托女墙俯射东麓谷道。',
  };
}

function buildSarhuNorthWatchtower(): FortificationDef {
  const id = 'sarhu_north_watchtower';
  const center: Vec2 = { x: -282, z: 168 };
  const facing = 2.81; // 面向北偏东（俯瞰浑河—苏子河交汇口与西岸车营）
  const wallHeight = 4.8;

  // 14m × 13m 高台木构敌台底座与围护土垣（后方中央留 6.4m 马道入口）
  const wallSegments: WallSegment[] = [
    makeSegment(center, facing, id, -7.0, 6.5, 7.0, 6.5, 2.4, wallHeight),
    makeSegment(center, facing, id, 7.0, 6.5, 7.0, -6.5, 2.4, wallHeight),
    makeSegment(center, facing, id, -7.0, -6.5, -7.0, 6.5, 2.4, wallHeight),
    makeSegment(center, facing, id, -7.0, -6.5, -3.2, -6.5, 2.0, wallHeight),
    makeSegment(center, facing, id, 3.2, -6.5, 7.0, -6.5, 2.0, wallHeight),
  ];

  const rampPoints: Vec2[] = [
    localToWorld(center, facing, 0.0, -11.2),
    localToWorld(center, facing, 0.0, -5.8),
  ];

  // 24 个敌台战位（外圈女墙 16 + 内圈高台 8）
  const rampartSlots: RampartSlot[] = [];
  // 北/前排 6 位
  for (let i = 0; i < 6; i++) {
    const lx = -5.0 + i * 2.0;
    rampartSlots.push(makeSlot(center, facing, id, lx, 4.75, wallHeight, 0, 0.8));
  }
  // 东侧与西侧各 4 位（东翼朝 +X 即 +π/2，西翼朝 -X 即 -π/2）
  for (let i = 0; i < 4; i++) {
    const lz = 2.8 - i * 2.1;
    rampartSlots.push(makeSlot(center, facing, id, 5.1, lz, wallHeight, Math.PI * 0.5, 0.78));
    rampartSlots.push(makeSlot(center, facing, id, -5.1, lz, wallHeight, -Math.PI * 0.5, 0.78));
  }
  // 后翼角卫 2 位
  rampartSlots.push(makeSlot(center, facing, id, -4.4, -4.6, wallHeight, Math.PI, 0.7));
  rampartSlots.push(makeSlot(center, facing, id, 4.4, -4.6, wallHeight, Math.PI, 0.7));
  // 内圈二排制高点 8 位
  for (const lx of [-3.2, -1.1, 1.1, 3.2]) {
    rampartSlots.push(makeSlot(center, facing, id, lx, 2.8, wallHeight, 0, 0.65));
  }
  for (const [lx, lz, fd] of [
    [-3.1, 0.2, 0.55],
    [3.1, 0.2, -0.55],
    [-2.8, -2.2, 0.3],
    [2.8, -2.2, -0.3],
  ] as const) {
    rampartSlots.push(makeSlot(center, facing, id, lx, lz, wallHeight, fd, 0.62));
  }

  return {
    id,
    name: '萨尔浒大营北敌台',
    scenario: 'sarhu',
    faction: 'ming',
    kind: 'watchtower',
    center,
    radius: 14,
    wallHeight,
    facing,
    maxHp: 1800,
    rampPoints,
    wallSegments,
    rampartSlots,
    description: '筑于萨尔浒山北缘的明式重木敌台与望楼平台，平台高出地面 4.8 米，可远距离俯射两河交汇口并掩护西岸滞留车营。',
  };
}

function buildSuziFordRedoubt(): FortificationDef {
  const id = 'suzi_ford_redoubt';
  const center: Vec2 = { x: -130, z: -24 };
  const facing = 1.55; // 主正面朝东（+X），圆弧马蹄形兼顾西侧苏子河浅滩与北侧浑河谷地
  const wallHeight = 2.6;

  // 加宽马蹄形 5 段野战护滩土垒（半径 12.2m；西南侧留出敞口双马道方便明军登墙）
  const r = 12.2;
  const arcAngles = [-2.25, -1.35, -0.45, 0.45, 1.35, 2.25];
  const wallSegments: WallSegment[] = [];
  for (let i = 0; i < arcAngles.length - 1; i++) {
    const a0 = arcAngles[i];
    const a1 = arcAngles[i + 1];
    // 局部坐标：a=0 为 +Z（东面），a=+π/2 为 -X（南面），a=-π/2 为 +X（北面）
    const ax = -Math.sin(a0) * r;
    const az = Math.cos(a0) * r;
    const bx = -Math.sin(a1) * r;
    const bz = Math.cos(a1) * r;
    wallSegments.push(makeSegment(center, facing, id, ax, az, bx, bz, 2.3, wallHeight));
  }

  // 后侧双马道（位于马蹄敞口内翼，兼顾南北两翼来援步营快速登城）
  const rampPoints: Vec2[] = [
    localToWorld(center, facing, -5.8, -7.4),
    localToWorld(center, facing, 5.8, -7.4),
  ];

  // 52 个弧形双排女墙战位（外圈 28 + 内圈 24，面向东/北/西南全向扼守河口）
  const rampartSlots: RampartSlot[] = [];
  for (let i = 0; i < 28; i++) {
    const a = -2.14 + (i / 27) * 4.28;
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    const rr = r - 1.55;
    const wPos = localToWorld(center, facing, nx * rr, nz * rr);
    const worldOutFacing = Math.atan2(
      nx * Math.cos(facing) + nz * Math.sin(facing),
      -nx * Math.sin(facing) + nz * Math.cos(facing),
    );
    rampartSlots.push({
      x: wPos.x,
      z: wPos.z,
      yOffset: wallHeight,
      facing: worldOutFacing,
      fortId: id,
      coverCos: 0.72,
    });
  }
  for (let i = 0; i < 24; i++) {
    const a = -2.02 + (i / 23) * 4.04;
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    const rr = r - 3.35;
    const wPos = localToWorld(center, facing, nx * rr, nz * rr);
    const worldOutFacing = Math.atan2(
      nx * Math.cos(facing) + nz * Math.sin(facing),
      -nx * Math.sin(facing) + nz * Math.cos(facing),
    );
    rampartSlots.push({
      x: wPos.x,
      z: wPos.z,
      yOffset: wallHeight,
      facing: worldOutFacing,
      fortId: id,
      coverCos: 0.56,
    });
  }

  return {
    id,
    name: '苏子河口护滩垒',
    scenario: 'sarhu',
    faction: 'ming',
    kind: 'earthwork_redoubt',
    center,
    radius: 15,
    wallHeight,
    facing,
    maxHp: 1700,
    rampPoints,
    wallSegments,
    rampartSlots,
    description: '苏子河口东岸台地前哨护滩垒，周筑夯土女墙与外围拒马，驻守弓手与鸟铳可交叉压制涉渡河滩敌军及东岸来袭八旗。',
  };
}

function buildEastSlopeRedoubt(): FortificationDef {
  const id = 'east_slope_redoubt';
  const center: Vec2 = { x: 36, z: 56 };
  const facing = 1.85; // 面向东北东，扼守东坡走廊南侧翼
  const wallHeight = 2.8;

  // 折弧型前哨土垒（4 段前弧围护，后侧敞口设双马道）
  const r = 12.6;
  const arcAngles = [-1.95, -0.98, 0.0, 0.98, 1.95];
  const wallSegments: WallSegment[] = [];
  for (let i = 0; i < arcAngles.length - 1; i++) {
    const a0 = arcAngles[i];
    const a1 = arcAngles[i + 1];
    const ax = -Math.sin(a0) * r;
    const az = Math.cos(a0) * r;
    const bx = -Math.sin(a1) * r;
    const bz = Math.cos(a1) * r;
    wallSegments.push(makeSegment(center, facing, id, ax, az, bx, bz, 2.4, wallHeight));
  }

  const rampPoints: Vec2[] = [
    localToWorld(center, facing, -4.0, -8.8),
    localToWorld(center, facing, 4.0, -8.8),
  ];

  // 50 个前哨战位（外圈 27 + 内圈 23）
  const rampartSlots: RampartSlot[] = [];
  for (let i = 0; i < 27; i++) {
    const a = -1.82 + (i / 26) * 3.64;
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    const rr = r - 1.65;
    const wPos = localToWorld(center, facing, nx * rr, nz * rr);
    const worldOutFacing = Math.atan2(
      nx * Math.cos(facing) + nz * Math.sin(facing),
      -nx * Math.sin(facing) + nz * Math.cos(facing),
    );
    rampartSlots.push({
      x: wPos.x,
      z: wPos.z,
      yOffset: wallHeight,
      facing: worldOutFacing,
      fortId: id,
      coverCos: 0.72,
    });
  }
  for (let i = 0; i < 23; i++) {
    const a = -1.7 + (i / 22) * 3.4;
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    const rr = r - 3.45;
    const wPos = localToWorld(center, facing, nx * rr, nz * rr);
    const worldOutFacing = Math.atan2(
      nx * Math.cos(facing) + nz * Math.sin(facing),
      -nx * Math.sin(facing) + nz * Math.cos(facing),
    );
    rampartSlots.push({
      x: wPos.x,
      z: wPos.z,
      yOffset: wallHeight,
      facing: worldOutFacing,
      fortId: id,
      coverCos: 0.56,
    });
  }

  return {
    id,
    name: '东坡烽燧垒',
    scenario: 'sarhu',
    faction: 'ming',
    kind: 'earthwork_redoubt',
    center,
    radius: 16,
    wallHeight,
    facing,
    maxHp: 1650,
    rampPoints,
    wallSegments,
    rampartSlots,
    description: '东半岛前哨走廊南翼土石烽燧垒，依托坡地垒墙设防，供先锋弓铳抢占高地女墙实施斜侧火力支援。',
  };
}

// ============================================================================
// 独立新手训练场「演武校场」一座明军木寨墙（避开中路 z=0 交锋通道）
// ============================================================================

function buildTrainingStockade(): FortificationDef {
  const id = 'training_stockade';
  const center: Vec2 = { x: -44, z: 25 };
  const facing = Math.PI * 0.5; // 面向正东 (+X)
  const wallHeight = 2.9;

  // 26m 宽南侧演武木寨墙（中设 4.6m 可破坏木门，完全避开 z=0 四营测试通道与 (-29,-19) 骑营）
  const wallSegments: WallSegment[] = [
    makeSegment(center, facing, id, -13.0, -0.8, -2.3, 0.0, 2.1, wallHeight),
    makeSegment(center, facing, id, -2.3, 0.0, 2.3, 0.0, 1.9, 3.1, true),
    makeSegment(center, facing, id, 2.3, 0.0, 13.0, -0.8, 2.1, wallHeight),
  ];

  const rampPoints: Vec2[] = [
    localToWorld(center, facing, -7.5, -5.8),
    localToWorld(center, facing, 7.5, -5.8),
  ];

  // 28 个双排登墙练习战位
  const rampartSlots: RampartSlot[] = [];
  addLineRampartSlots(rampartSlots, center, facing, id, -12.2, -0.75, -2.9, -0.05, 6, wallHeight, 1.65, 3.05);
  for (const lx of [-1.1, 1.1]) {
    rampartSlots.push(makeSlot(center, facing, id, lx, -1.25, 3.1, 0, 0.72));
    rampartSlots.push(makeSlot(center, facing, id, lx, -2.55, 3.1, 0, 0.56));
  }
  addLineRampartSlots(rampartSlots, center, facing, id, 2.9, -0.05, 12.2, -0.75, 6, wallHeight, 1.65, 3.05);

  return {
    id,
    name: '演武木寨墙',
    scenario: 'training',
    faction: 'ming',
    kind: 'earth_palisade',
    center,
    radius: 16,
    wallHeight,
    facing,
    maxHp: 1600,
    rampPoints,
    wallSegments,
    rampartSlots,
    description: '演武校场南侧木构寨墙与登墙栈道，供新兵演练弓手/鸟铳登墙俯射、女墙掩蔽与守门协同。',
  };
}

const SARHU_FORTIFICATIONS: readonly FortificationDef[] = [
  buildSarhuEastPalisade(),
  buildSarhuNorthWatchtower(),
  buildSuziFordRedoubt(),
  buildEastSlopeRedoubt(),
];

const TRAINING_FORTIFICATIONS: readonly FortificationDef[] = [buildTrainingStockade()];

function getList(scenario: ScenarioId): readonly FortificationDef[] {
  return scenario === 'training' ? TRAINING_FORTIFICATIONS : SARHU_FORTIFICATIONS;
}

export function getFortificationsForScenario(scenario: ScenarioId): FortificationDef[] {
  return getList(scenario).slice();
}

export function findFortificationAt(
  scenario: ScenarioId,
  x: number,
  z: number,
  extraRadius = 0,
): FortificationDef | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const list = getList(scenario);
  let best: FortificationDef | null = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < list.length; i++) {
    const fort = list[i];
    const dx = x - fort.center.x;
    const dz = z - fort.center.z;
    const centerDistSq = dx * dx + dz * dz;
    const maxR = fort.radius + extraRadius;
    let hit = centerDistSq <= maxR * maxR;
    let scoreSq = centerDistSq;

    if (!hit || fort.wallSegments.length > 0) {
      for (let s = 0; s < fort.wallSegments.length; s++) {
        const seg = fort.wallSegments[s];
        const res = distPointToSegmentSq(x, z, seg.ax, seg.az, seg.bx, seg.bz);
        const segMax = seg.thickness * 0.5 + 3.2 + extraRadius;
        if (res.distSq <= segMax * segMax) {
          hit = true;
          if (res.distSq < scoreSq) scoreSq = res.distSq;
        }
      }
    }

    if (hit && scoreSq < bestDistSq) {
      bestDistSq = scoreSq;
      best = fort;
    }
  }

  return best;
}

export function getFortificationWallElevation(
  scenario: ScenarioId,
  x: number,
  z: number,
  fortId?: string,
): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  const list = getList(scenario);

  for (let i = 0; i < list.length; i++) {
    const fort = list[i];
    if (fortId && fort.id !== fortId) continue;

    const dx = x - fort.center.x;
    const dz = z - fort.center.z;
    if (dx * dx + dz * dz > (fort.radius + 10) * (fort.radius + 10)) continue;

    // 1. 优先匹配距离最近的城墙战位（马道栈桥/敌台平台）
    let bestSlotDistSq = Infinity;
    let bestSlotY = 0;
    for (let k = 0; k < fort.rampartSlots.length; k++) {
      const slot = fort.rampartSlots[k];
      const sdx = x - slot.x;
      const sdz = z - slot.z;
      const dSq = sdx * sdx + sdz * sdz;
      if (dSq < bestSlotDistSq) {
        bestSlotDistSq = dSq;
        bestSlotY = slot.yOffset;
      }
    }

    const slotRadius = fortId ? 2.6 : 1.75;
    if (bestSlotDistSq <= slotRadius * slotRadius) {
      return bestSlotY;
    }

    // 2. 若已明确隶属该堡垒（正在攀登马道或横向跑位），沿马道坡度平滑过渡高程
    if (fortId) {
      let bestRampY = 0;
      for (let r = 0; r < fort.rampPoints.length; r++) {
        const rp = fort.rampPoints[r];
        // 找离该马道入口最近的城墙战位作为坡顶
        let topSlot: RampartSlot | null = null;
        let topDistSq = Infinity;
        for (let k = 0; k < fort.rampartSlots.length; k++) {
          const sl = fort.rampartSlots[k];
          const dSq = (sl.x - rp.x) * (sl.x - rp.x) + (sl.z - rp.z) * (sl.z - rp.z);
          if (dSq < topDistSq) {
            topDistSq = dSq;
            topSlot = sl;
          }
        }
        if (!topSlot) continue;
        const proj = distPointToSegmentSq(x, z, rp.x, rp.z, topSlot.x, topSlot.z);
        if (proj.distSq <= 2.6 * 2.6) {
          const h = topSlot.yOffset * proj.t;
          if (h > bestRampY) bestRampY = h;
        }
      }
      if (bestRampY > 0.01) return bestRampY;

      // 敌台内部平台完整承托
      if (fort.kind === 'watchtower' && dx * dx + dz * dz <= 6.2 * 6.2) {
        return fort.wallHeight;
      }
    }
  }

  return 0;
}

export function resolveWallCollision(
  scenario: ScenarioId,
  x: number,
  z: number,
  radius: number,
  breachedFortIds?: ReadonlySet<string>,
  allowGate = false,
): WallCollisionResult {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return { x: 0, z: 0, collided: false, hitGateFortId: null };
  }
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0.3;
  const list = getList(scenario);
  let curX = x;
  let curZ = z;
  let collided = false;
  let hitGateFortId: string | null = null;

  for (let pass = 0; pass < 2; pass++) {
    let passChanged = false;
    for (let i = 0; i < list.length; i++) {
      const fort = list[i];
      const fdx = curX - fort.center.x;
      const fdz = curZ - fort.center.z;
      const bound = fort.radius + safeRadius + 8;
      if (fdx * fdx + fdz * fdz > bound * bound) continue;

      const breached = breachedFortIds ? breachedFortIds.has(fort.id) : false;

      for (let s = 0; s < fort.wallSegments.length; s++) {
        const seg = fort.wallSegments[s];
        if (seg.isGate && (breached || allowGate)) continue;

        const { distSq, cx, cz } = distPointToSegmentSq(
          curX,
          curZ,
          seg.ax,
          seg.az,
          seg.bx,
          seg.bz,
        );
        const minDist = seg.thickness * 0.5 + safeRadius;
        if (distSq < minDist * minDist) {
          collided = true;
          passChanged = true;
          if (seg.isGate && !hitGateFortId) {
            hitGateFortId = fort.id;
          }
          let dx = curX - cx;
          let dz = curZ - cz;
          let dist = Math.hypot(dx, dz);
          if (dist <= 1e-5) {
            const sdx = seg.bx - seg.ax;
            const sdz = seg.bz - seg.az;
            const sLen = Math.hypot(sdx, sdz) || 1;
            // 退化重合时沿段法向朝远离营垒中心的一侧推开
            let nx = -sdz / sLen;
            let nz = sdx / sLen;
            if ((cx - fort.center.x) * nx + (cz - fort.center.z) * nz < 0) {
              nx = -nx;
              nz = -nz;
            }
            dx = nx;
            dz = nz;
            dist = 1;
          }
          const push = minDist + 0.015;
          curX = cx + (dx / dist) * push;
          curZ = cz + (dz / dist) * push;
        }
      }
    }
    if (!passChanged) break;
  }

  return { x: curX, z: curZ, collided, hitGateFortId };
}

/**
 * 为任意规模编队（30~390+ 人）分配无重叠、无 NaN 的城墙与墙后预备队战位：
 *  - 人数 <= 主城墙槽位数时，按均匀步长铺开至全段女墙避免扎堆；
 *  - 人数 > 主城墙槽位数时，占满全部城墙槽位后，其余士兵自动沿各自战位背后向地面/坡道后排分层列阵（yOffset=0，绝不悬空）。
 */
export function computeRampartAssignments(
  fort: FortificationDef,
  count: number,
): RampartSlot[] {
  const n = Math.floor(count);
  if (!Number.isFinite(n) || n <= 0 || fort.rampartSlots.length === 0) {
    return [];
  }

  const baseSlots = fort.rampartSlots;
  const totalBase = baseSlots.length;
  const out: RampartSlot[] = new Array(n);

  if (n <= totalBase) {
    // 前排优先（偶数/前半段优先取决于各堡垒构造顺序；按 coverCos 高者优先再均匀散布）
    const ordered = baseSlots
      .slice()
      .sort((a, b) => b.coverCos - a.coverCos);
    // 将高掩体前排中前 n 个按原始索引或空间顺序均匀采样
    const frontPoolCount = Math.min(
      totalBase,
      Math.max(n, Math.ceil(totalBase * 0.55)),
    );
    const pool = ordered.slice(0, frontPoolCount);
    const step = pool.length / n;
    for (let i = 0; i < n; i++) {
      const idx = Math.min(pool.length - 1, Math.floor(i * step));
      out[i] = { ...pool[idx] };
    }
    return out;
  }

  // 先铺满所有主城墙战位
  for (let i = 0; i < totalBase; i++) {
    out[i] = { ...baseSlots[i] };
  }

  // 溢出兵员在城墙内侧脚下（yOffset = 0）排成错位预备队纵列
  for (let i = totalBase; i < n; i++) {
    const extra = i - totalBase;
    const baseIdx = extra % totalBase;
    const tier = Math.floor(extra / totalBase) + 1;
    const ref = baseSlots[baseIdx];
    const fwdX = Math.sin(ref.facing);
    const fwdZ = Math.cos(ref.facing);
    const rightX = Math.cos(ref.facing);
    const rightZ = -Math.sin(ref.facing);

    // 根据堡垒类型向城墙内侧地面安全后退
    const backOffset =
      fort.kind === 'watchtower'
        ? 4.6 + (tier - 1) * 1.45
        : 3.4 + (tier - 1) * 1.45;
    const lateralStagger = ((tier % 2 === 0 ? 1 : -1) * 0.42);

    out[i] = {
      x: ref.x - fwdX * backOffset + rightX * lateralStagger,
      z: ref.z - fwdZ * backOffset + rightZ * lateralStagger,
      yOffset: 0,
      facing: ref.facing,
      fortId: fort.id,
      coverCos: Math.max(0.25, ref.coverCos * 0.45),
    };
  }

  return out;
}

function getSarhuBankRegion(x: number, z: number): 'north_hun' | 'sw_camp' | 'east_peninsula' {
  if (z < sarhuHunRiverCenterZ(x)) return 'north_hun';
  if (x < sarhuSuziRiverCenterX(z)) return 'sw_camp';
  return 'east_peninsula';
}

/**
 * S3 路径渡河检测纯函数：判断从 (fromX, fromZ) 行军至 (toX, toZ) 是否必须跨越浅滩/深水或跨岸。
 * 训练场无水系，恒返回 false；第一关同时检查起终点河岸分区与沿线采样点。
 */
export function doesPathCrossRiver(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  scenario: ScenarioId = 'sarhu',
): boolean {
  if (scenario === 'training') return false;
  if (!Number.isFinite(fromX) || !Number.isFinite(fromZ) || !Number.isFinite(toX) || !Number.isFinite(toZ)) {
    return false;
  }
  if (getSarhuBankRegion(fromX, fromZ) !== getSarhuBankRegion(toX, toZ)) {
    return true;
  }
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-3) return false;
  const steps = Math.max(8, Math.min(64, Math.ceil(dist / 6.0)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = fromX + dx * t;
    const pz = fromZ + dz * t;
    if (sarhuIsInFord(px, pz) || sarhuIsDeepWater(px, pz)) {
      return true;
    }
  }
  return false;
}

export interface GarrisonFortSelection {
  fort: FortificationDef;
  crossesRiver: boolean;
}

/**
 * S3 登墙守垒择垒纯函数：优先选择同岸无需渡河的友军营垒，对需渡河/跨浅滩候选施加大额惩罚，
 * 仅当同岸无合适友军营垒时才选对岸并标记 crossesRiver = true。
 */
export function selectBestFriendlyFortForGarrison(
  scenario: ScenarioId,
  fromX: number,
  fromZ: number,
  fortStates?: readonly FortificationRuntimeState[],
  candidateForts?: readonly FortificationDef[],
): GarrisonFortSelection | null {
  const friendlyForts = (candidateForts ?? getList(scenario)).filter((f) => f.faction === 'ming');
  if (friendlyForts.length === 0) return null;

  let bestFort: FortificationDef | null = null;
  let bestCrossesRiver = false;
  let bestScore = Infinity;

  for (let i = 0; i < friendlyForts.length; i++) {
    const candidate = friendlyForts[i];
    const rt = fortStates?.find((fs) => fs.id === candidate.id);
    const breachedPenalty = rt?.gateBreached ? 90 : 0;
    const crossesRiver = doesPathCrossRiver(
      fromX,
      fromZ,
      candidate.center.x,
      candidate.center.z,
      scenario,
    );
    // 【游戏平衡初值】，非史实测量值：跨河/浅滩惩罚 650m，确保同岸任意友军营垒严格优先于对岸
    const riverPenalty = crossesRiver ? 650 : 0;
    const score =
      Math.hypot(candidate.center.x - fromX, candidate.center.z - fromZ) +
      breachedPenalty +
      riverPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestFort = candidate;
      bestCrossesRiver = crossesRiver;
    }
  }

  return bestFort ? { fort: bestFort, crossesRiver: bestCrossesRiver } : null;
}
