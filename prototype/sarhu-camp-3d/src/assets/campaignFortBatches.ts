/**
 * P1 营寨正式资产合批：折线营寨 fort_* GLB + fort_flame（fort_earth_parapet 已退役）。
 *
 * 合批 DC 1–11，landmarks+fort ≤14 DC。
 * 第五轮接入清单已生效（开发者确认）：从 final-v4 挂 14 槽；箭台 fort_watchtower 维持 public v3。
 * 仍拒绝：fort_banner_pole（旌旗走程序旗）、fort_earth_parapet（已退役）。
 * 门扇：每寨 6 扇 3.9×3.50×0.32；南侧迂回道不铺门扇/不标 isGate。
 * 严禁 Box/Cylinder 冒充；不覆盖 final-v3/根目录；不改折线。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CAMPAIGN_CAMP_DRESSING } from '../shared/campaignCampDressing';
import {
  FORT_ABATIS_BAND_MAX_M,
  FORT_ABATIS_BAND_MIN_M,
  FORT_ABATIS_YAW_JITTER_MAX_DEG,
  FORT_ABATIS_YAW_JITTER_MIN_DEG,
  FORT_GATE_BAY_COUNT,
  FORT_GATE_LEAF_WIDTH_M,
  computePolylineEdgeFrame,
  isValidAbatisPlacement,
} from '../shared/campaignFortProfile';
import {
  isDeepWater,
  isInRiverFord,
  sampleTerrainHeight,
  WORLD,
} from '../shared/contracts';
import { getFortificationsForScenario } from '../shared/fortifications';
import { LEVEL1_FORT_EAST_PASS } from '../shared/level1Campaign';
import { mergeLod1ObjectsToGeometry, type Lod1MaterialDescriptor } from './glbRegistry';
import {
  applyAtlasCellsToGeometries,
  resolveFortBatchSide,
  stitchColorMapsToAtlas,
} from './fortRuntimeAtlas';
import type { AssetTextureSet } from './textures';

/** 9 组正式营寨道具 GLB 槽位（独立于 OFFICIAL_MODEL_SLOTS；fort_earth_parapet 已退役） */
export const CAMPAIGN_FORT_GLB_SLOTS = [
  'fort_earth_footing',
  'fort_rampart_walkway',
  'fort_ramp_3p6',
  'fort_palisade_seg',
  'fort_abatis',
  'fort_abatis_b',
  'fort_watchtower',
  'fort_tent_supply',
  'fort_brazier',
  'fort_gate_leaf',
  'fort_gate_frame',
  'fort_gate_steps',
  'fort_weapon_rack',
  'fort_hitching_post',
  'fort_grain_cart',
  'fort_banner_pole',
] as const;

/** 第五轮清单外仍拒挂：旌旗走程序旗；parapet 已退役不在槽表。清单 14 槽已从 final-v4 接入。 */
export const FORT_SLOTS_ACCESS_REFUSED = new Set<string>([
  'fort_banner_pole',
]);

export type CampaignFortGlbSlot = (typeof CAMPAIGN_FORT_GLB_SLOTS)[number];

/** DC1 土建/坡道统一材质 BatchedMesh 名称 */
export const DC1_EARTHWORK_BATCH_NAME = 'fort_earthwork_batch';

/** DC1 合并的 3 组土建/坡道 GLB 槽位（运行时与 footing/walkway 统一材质，ramp_wood 留在 GLB 中不动源资产） */
export const DC1_EARTHWORK_SLOTS = [
  'fort_earth_footing',
  'fort_rampart_walkway',
  'fort_ramp_3p6',
  'fort_gate_steps', // 东坡西门引道；earth_dc1 合入 DC1
] as const;

export type Dc1EarthworkSlot = (typeof DC1_EARTHWORK_SLOTS)[number];

/** DC3 鹿角 A/B 合批（1 DC） */
export const DC3_ABATIS_SLOTS = ['fort_abatis', 'fort_abatis_b'] as const;
export type Dc3AbatisSlot = (typeof DC3_ABATIS_SLOTS)[number];
export const DC3_ABATIS_BATCH_NAME = 'fort_abatis_batch';

/** DC10 门框+门扇合批（同木纹 atlas 优先；1 DC） */
export const DC10_GATE_SLOTS = ['fort_gate_frame', 'fort_gate_leaf'] as const;
export type Dc10GateSlot = (typeof DC10_GATE_SLOTS)[number];
export const DC10_GATE_BATCH_NAME = 'fort_gate_batch';

/** DC11 兵器架/拴马桩/粮车 BatchedMesh 未 join（1 DC） */
export const DC11_PROP_SLOTS = ['fort_weapon_rack', 'fort_hitching_post', 'fort_grain_cart'] as const;
export type Dc11PropSlot = (typeof DC11_PROP_SLOTS)[number];
export const DC11_PROP_BATCH_NAME = 'fort_prop_batch';

/** DC5 帐篷粮草 BatchedMesh 内的 3 组非合并子件名 */
export const TENT_SUPPLY_VARIANTS = ['tent_command', 'tent_small', 'supply_pile'] as const;
export type TentSupplyVariant = (typeof TENT_SUPPLY_VARIANTS)[number];

/** 独立 InstancedMesh 渲染的 5 组正式 GLB 槽位（DC2/3/4/6/10） */
const INSTANCED_FORT_SLOTS = [
  'fort_palisade_seg',
  'fort_watchtower',
  'fort_brazier',
] as const;

type InstancedFortSlot = (typeof INSTANCED_FORT_SLOTS)[number];

/** 引擎批次名 -> 美术锁定道具名对照（只读元数据） */
export const CAMPAIGN_FORT_ART_ALIASES: Readonly<Record<CampaignFortGlbSlot, string>> = {
  fort_earth_footing: 'prop_earth_footing',
  fort_rampart_walkway: 'prop_rampart_walkway',
  fort_ramp_3p6: 'prop_ramp_3p6',
  fort_palisade_seg: 'prop_palisade_segment',
  fort_abatis: 'prop_abatis',
  fort_abatis_b: 'prop_abatis_b',
  fort_watchtower: 'prop_arrow_tower',
  fort_tent_supply: 'prop_liaodong_tent_supplies',
  fort_brazier: 'prop_iron_brazier',
  fort_gate_leaf: 'prop_gate_leaf',
  fort_gate_frame: 'prop_gate_frame',
  fort_gate_steps: 'prop_gate_steps',
  fort_weapon_rack: 'prop_weapon_rack',
  fort_hitching_post: 'prop_hitching_post',
  fort_grain_cart: 'prop_grain_cart',
  fort_banner_pole: 'prop_banner_pole',
};

const MODULAR_WALL_SEG_LEN_M = 4.0;
const WARM_FIRE = 0xff8c2a;
const GLB_MAGIC_BYTES = [0x67, 0x6c, 0x54, 0x46] as const; // 'glTF'

function normalizeBaseUrl(baseUrl: string): string {
  if (!baseUrl) return '/';
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

export function getFortGlbSlotUrl(slot: CampaignFortGlbSlot, baseUrl = '/'): string {
  return `${normalizeBaseUrl(baseUrl)}models/${slot}.glb`;
}

/** 9 组 fort_*.glb 路径注册表（public/models/fort_*.glb） */
export const CAMPAIGN_FORT_GLB_PATHS: Readonly<Record<CampaignFortGlbSlot, string>> =
  Object.fromEntries(
    CAMPAIGN_FORT_GLB_SLOTS.map((slot) => [slot, getFortGlbSlotUrl(slot, '/')]),
  ) as Readonly<Record<CampaignFortGlbSlot, string>>;

function normalizeFileName(p: string): string {
  const slash = p.lastIndexOf('/');
  return slash >= 0 ? p.slice(slash + 1) : p;
}

/** 从构建期发现的静态文件列表中筛选真实存在的 fort_*.glb 槽位 */
export function resolveAvailableFortGlbSlots(
  discoveredPaths: Iterable<string>,
): CampaignFortGlbSlot[] {
  const names = new Set<string>();
  for (const p of discoveredPaths) {
    names.add(normalizeFileName(p));
  }
  return CAMPAIGN_FORT_GLB_SLOTS.filter(
    (slot) => names.has(`${slot}.glb`) && !FORT_SLOTS_ACCESS_REFUSED.has(slot),
  );
}

function discoverBuildTimeFortGlbFiles(): string[] {
  try {
    // Vite 在构建/开发期静态展开此宏，无文件时返回 {}，避免对缺失 GLB 发出 404 请求；
    // Node/esbuild 单测环境捕获 TypeError 并回落为空列表。
    return Object.keys(import.meta.glob('/public/models/fort_*.glb'));
  } catch {
    return [];
  }
}

function getDefaultBaseUrl(): string {
  try {
    const env = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env;
    return env?.BASE_URL ?? '/';
  } catch {
    return '/';
  }
}

function isValidGlbBuffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const header = new Uint8Array(buffer, 0, 4);
  return (
    header[0] === GLB_MAGIC_BYTES[0] &&
    header[1] === GLB_MAGIC_BYTES[1] &&
    header[2] === GLB_MAGIC_BYTES[2] &&
    header[3] === GLB_MAGIC_BYTES[3]
  );
}

export interface FortInstanceTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly scaleZ: number;
  readonly fortId: string;
  /** 泥污微调系数（±8% 亮度扰动，确定性） */
  readonly dirtShade: number;
  /** 可选子件变体名（供 DC5 fort_tent_supply BatchedMesh 分派 tent_command / tent_small / supply_pile） */
  readonly variant?: TentSupplyVariant;
}

export interface FortRampInstanceTransform extends FortInstanceTransform {
  readonly width: number;
  readonly runLength: number;
  readonly height: number;
}

export interface FortFlameSource {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly phase: number;
  readonly fortId: string;
}

export interface CampaignFortLayout {
  readonly slots: Readonly<Record<CampaignFortGlbSlot, readonly FortInstanceTransform[]>>;
  readonly ramps: readonly FortRampInstanceTransform[];
  readonly flames: readonly FortFlameSource[];
}

function deterministicDirtShade(seedIndex: number): number {
  const s = Math.sin(seedIndex * 12.9898 + 78.233) * 43758.5453;
  const frac = s - Math.floor(s);
  return 0.92 + frac * 0.16; // 1.00 ± 8%
}

function sampleGroundY(x: number, z: number): number {
  return Math.max(WORLD.waterLevel, sampleTerrainHeight(x, z));
}

function pickTentVariant(spotIndexInCamp: number): TentSupplyVariant {
  if (spotIndexInCamp === 0) return 'tent_command';
  if (spotIndexInCamp === 2 || spotIndexInCamp === 4) return 'supply_pile';
  return 'tent_small';
}

/**
 * 基于 fortifications 四层剖面 + CAMPAIGN_CAMP_DRESSING 计算两寨共享的 9 组实例化摆放表。
 * 纯函数（只读地形高度与营寨配置），可供正式合批与单测共用。
 */
export function computeCampaignFortLayout(): CampaignFortLayout {
  const forts = getFortificationsForScenario('sarhu');
  const earthFooting: FortInstanceTransform[] = [];
  const rampartWalkway: FortInstanceTransform[] = [];
  const palisadeSeg: FortInstanceTransform[] = [];
  const abatis: FortInstanceTransform[] = [];
  const watchtower: FortInstanceTransform[] = [];
  const tentSupply: FortInstanceTransform[] = [];
  const brazier: FortInstanceTransform[] = [];
  const gateLeaf: FortInstanceTransform[] = [];
  const gateFrame: FortInstanceTransform[] = [];
  const gateSteps: FortInstanceTransform[] = [];
  const weaponRack: FortInstanceTransform[] = [];
  const hitchingPost: FortInstanceTransform[] = [];
  const grainCart: FortInstanceTransform[] = [];
  const bannerPole: FortInstanceTransform[] = [];
  const abatisB: FortInstanceTransform[] = [];
  const ramps: FortRampInstanceTransform[] = [];
  const flames: FortFlameSource[] = [];

  let shadeSeed = 1;

  // 1. 沿两寨主墙弧段铺设 footing + walkway + palisade（共享中点/yaw/scaleX，~52 段，跳过 24m 门道）
  for (const fort of forts) {
    for (const seg of fort.wallSegments) {
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.25) continue;

      const subCount = Math.max(1, Math.round(segLen / MODULAR_WALL_SEG_LEN_M));
      const subLen = segLen / subCount;
      const scaleX = subLen / MODULAR_WALL_SEG_LEN_M;

      // 计算朝向营外侧的法线 (+Z 朝外)
      let nx = -dz / segLen;
      let nz = dx / segLen;
      const midX = (seg.ax + seg.bx) * 0.5;
      const midZ = (seg.az + seg.bz) * 0.5;
      if ((midX - fort.center.x) * nx + (midZ - fort.center.z) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      const yaw = Math.atan2(nx, nz);

      for (let i = 0; i < subCount; i++) {
        const t = (i + 0.5) / subCount;
        const x = seg.ax + dx * t;
        const z = seg.az + dz * t;
        const y = sampleGroundY(x, z);
        const tr: FortInstanceTransform = {
          x,
          y,
          z,
          yaw,
          scaleX,
          scaleY: 1,
          scaleZ: 1,
          fortId: fort.id,
          dirtShade: deterministicDirtShade(shadeSeed++),
        };
        earthFooting.push(tr);
        rampartWalkway.push(tr);
        palisadeSeg.push(tr);
      }
    }

    // 2. 内侧登墙坡道（layout.ramps，~9 条，倾角 18°、宽 3.6m、高 3.00m、水平投影 ≈9.23m）
    for (const lane of fort.rampLanes ?? []) {
      const mx = (lane.foot.x + lane.top.x) * 0.5;
      const mz = (lane.foot.z + lane.top.z) * 0.5;
      const my = sampleGroundY(mx, mz);
      ramps.push({
        x: mx,
        y: my,
        z: mz,
        yaw: lane.facing,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
        width: lane.width,
        runLength: lane.runLength,
        height: lane.yOffset,
        fortId: fort.id,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
    }

    // 3. 箭台（渡口北侧 1 座，东坡 2 座）
    for (const tw of fort.towerSlots ?? []) {
      watchtower.push({
        x: tw.x,
        y: sampleGroundY(tw.x, tw.z),
        z: tw.z,
        yaw: tw.facing,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
        fortId: fort.id,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
    }
  }

  // 4. 外围 8–18m 鹿角拒马带、24m 门道 3.9×3.50×0.32m 门扉、帐篷/粮草与火盆/焰平面（源自 CAMPAIGN_CAMP_DRESSING）
  let fireIdx = 0;
  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    const isEastPass = camp.fortId === LEVEL1_FORT_EAST_PASS;
    // 东坡南侧天然缓坡（南门廊道）额外扩大排除角，保证 120 轻骑迂回抄后畅通无阻
    const extraGateRad = isEastPass ? 0.22 : 0.08;
    const bandOffsets = [
      FORT_ABATIS_BAND_MIN_M + 0.2, // +8.2m
      FORT_ABATIS_BAND_MAX_M - 0.2, // +17.8m
    ];

    for (let ringIdx = 0; ringIdx < bandOffsets.length; ringIdx++) {
      const r = camp.palisadeRadius + bandOffsets[ringIdx];
      const spacingM = 5.4;
      const steps = Math.max(12, Math.round((Math.PI * 2 * r) / spacingM));
      const phase = ringIdx * (Math.PI / steps);
      for (let i = 0; i < steps; i++) {
        const a = phase + (i / steps) * Math.PI * 2;
        const x = camp.cx + Math.cos(a) * r;
        const z = camp.cz + Math.sin(a) * r;
        if (!isValidAbatisPlacement(camp, x, z, extraGateRad)) continue;
        if (isDeepWater(x, z) || isInRiverFord(x, z)) continue;

        // 错开偏航 ±15–35°（确定性）
        const u = deterministicDirtShade(shadeSeed) - 1.0; // ~[-0.08,0.08] mapped below
        const yawSign = u >= 0 ? 1 : -1;
        const yawDeg =
          FORT_ABATIS_YAW_JITTER_MIN_DEG +
          (FORT_ABATIS_YAW_JITTER_MAX_DEG - FORT_ABATIS_YAW_JITTER_MIN_DEG) * Math.min(1, Math.abs(u) / 0.08);
        const yawJitter = yawSign * ((yawDeg * Math.PI) / 180);
        const abatisTr: FortInstanceTransform = {
          x,
          y: sampleGroundY(x, z),
          z,
          yaw: Math.atan2(x - camp.cx, z - camp.cz) + yawJitter,
          scaleX: 1,
          scaleY: 1,
          scaleZ: 1,
          fortId: camp.fortId,
          dirtShade: deterministicDirtShade(shadeSeed++),
        };
        // 交错 A/B，合入 DC3；体量均稀时靠双模互补
        if (i % 2 === 0) abatis.push(abatisTr);
        else abatisB.push(abatisTr);
      }
    }

    // 5. DC10 门框/门扇/踏阶：三开间×双扇=6 扇/寨 @3.9×3.50×0.32；东坡西门引道台阶；南侧迂回道不铺
    {
      const frame = computePolylineEdgeFrame(
        camp.polylineVerts,
        camp.gateEdgeIndex,
        { x: camp.cx, z: camp.cz },
      );
      gateFrame.push({
        x: frame.midX,
        y: sampleGroundY(frame.midX, frame.midZ),
        z: frame.midZ,
        yaw: frame.yaw,
        scaleX: 1, // gate_frame GLB 通面 26.62m 含檐，勿缩放 scaleX
        scaleY: 1,
        scaleZ: 1,
        fortId: camp.fortId,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
      // 沿门边切向布置 3 开间 × 左右扇；铰链在开间边柱侧，关闭封满 24m
      const halfClear = 12.0;
      for (let bay = 0; bay < FORT_GATE_BAY_COUNT; bay++) {
        const bayCenterAlong = -halfClear + 4.0 + bay * 8.0;
        for (const side of [-1, 1] as const) {
          // 扇中心：开间中心再偏 ±(3.9/2 - 小缝)
          const leafAlong = bayCenterAlong + side * (FORT_GATE_LEAF_WIDTH_M * 0.5);
          const x = frame.midX + frame.rx * leafAlong;
          const z = frame.midZ + frame.rz * leafAlong;
          gateLeaf.push({
            x,
            y: sampleGroundY(x, z),
            z,
            yaw: frame.yaw,
            scaleX: 1,
            scaleY: 1,
            scaleZ: 1,
            fortId: camp.fortId,
            dirtShade: deterministicDirtShade(shadeSeed++),
          });
        }
      }
      if (isEastPass) {
        // 东坡正式西门引道踏阶；南侧迂回道不做台阶
        const sx = frame.midX + frame.nx * 3.2;
        const sz = frame.midZ + frame.nz * 3.2;
        gateSteps.push({
          x: sx,
          y: sampleGroundY(sx, sz),
          z: sz,
          yaw: frame.yaw,
          scaleX: 1,
          scaleY: 1,
          scaleZ: 1,
          fortId: camp.fortId,
          dirtShade: deterministicDirtShade(shadeSeed++),
        });
      }
    }

    // 6. 帐篷与粮草堆（按单营槽位分派 tent_command / tent_small / supply_pile，供 DC5 BatchedMesh 使用）
    for (let idx = 0; idx < camp.tents.length; idx++) {
      const spot = camp.tents[idx];
      tentSupply.push({
        x: spot.x,
        y: sampleGroundY(spot.x, spot.z),
        z: spot.z,
        yaw: spot.yaw,
        scaleX: spot.scale,
        scaleY: spot.scale,
        scaleZ: spot.scale,
        fortId: camp.fortId,
        dirtShade: deterministicDirtShade(shadeSeed++),
        variant: pickTentVariant(idx),
      });
    }

    // 7. 铁火盆与火焰平面
    for (const spot of camp.campfires) {
      const gy = sampleGroundY(spot.x, spot.z);
      brazier.push({
        x: spot.x,
        y: gy,
        z: spot.z,
        yaw: spot.yaw,
        scaleX: spot.scale,
        scaleY: spot.scale,
        scaleZ: spot.scale,
        fortId: camp.fortId,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
      flames.push({
        x: spot.x,
        y: gy + 0.96 * spot.scale,
        z: spot.z,
        scale: spot.scale,
        phase: fireIdx * 1.37,
        fortId: camp.fortId,
      });
      fireIdx++;
    }

    // 8. DC11 兵器架 / 拴马桩（2.4×1.2×0.4 三桩一组一实例）/ 粮车 — 按折线 dressing 槽，不再强制 0
    for (const spot of camp.weaponRacks) {
      weaponRack.push({
        x: spot.x,
        y: sampleGroundY(spot.x, spot.z),
        z: spot.z,
        yaw: spot.yaw,
        scaleX: spot.scale,
        scaleY: spot.scale,
        scaleZ: spot.scale,
        fortId: camp.fortId,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
    }
    for (const spot of camp.hitchingPosts) {
      hitchingPost.push({
        x: spot.x,
        y: sampleGroundY(spot.x, spot.z),
        z: spot.z,
        yaw: spot.yaw,
        scaleX: spot.scale,
        scaleY: spot.scale,
        scaleZ: spot.scale,
        fortId: camp.fortId,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
    }
    for (const spot of camp.grainCarts) {
      grainCart.push({
        x: spot.x,
        y: sampleGroundY(spot.x, spot.z),
        z: spot.z,
        yaw: spot.yaw,
        scaleX: spot.scale,
        scaleY: spot.scale,
        scaleZ: spot.scale,
        fortId: camp.fortId,
        dirtShade: deterministicDirtShade(shadeSeed++),
      });
    }
  }

  return {
    slots: {
      fort_earth_footing: earthFooting,
      fort_rampart_walkway: rampartWalkway,
      fort_ramp_3p6: ramps,
      fort_palisade_seg: palisadeSeg,
      fort_abatis: abatis,
      fort_abatis_b: abatisB,
      fort_watchtower: watchtower,
      fort_tent_supply: tentSupply,
      fort_brazier: brazier,
      fort_gate_leaf: gateLeaf,
      fort_gate_frame: gateFrame,
      fort_gate_steps: gateSteps,
      fort_weapon_rack: weaponRack,
      fort_hitching_post: hitchingPost,
      fort_grain_cart: grainCart,
      fort_banner_pole: bannerPole,
    },
    ramps,
    flames,
  };
}

export type FortSlotLoadState = 'missing' | 'loading' | 'loaded' | 'error';

export interface FortSlotStatus {
  readonly slot: CampaignFortGlbSlot;
  readonly artAlias: string;
  readonly path: string;
  state: FortSlotLoadState;
  readonly plannedInstances: number;
  activeInstances: number;
  triangleCount: number;
}

export interface CampaignFortBatchesOptions {
  readonly baseUrl?: string;
  readonly discoveredPaths?: Iterable<string>;
  readonly autoLoad?: boolean;
  readonly onSlotLoaded?: (slot: CampaignFortGlbSlot) => void;
}

export type FormalFortMesh = THREE.InstancedMesh | THREE.BatchedMesh;

export interface CampaignFortBatchesHandle {
  readonly group: THREE.Group;
  readonly layout: CampaignFortLayout;
  readonly slotsStatus: Readonly<Record<CampaignFortGlbSlot, FortSlotStatus>>;
  readonly formalMeshes: Readonly<Record<CampaignFortGlbSlot, FormalFortMesh>>;
  readonly dc1EarthworkMesh: THREE.BatchedMesh;
  readonly tentSupplyMesh: THREE.BatchedMesh;
  readonly flameMesh: THREE.InstancedMesh;
  readonly update: (timeSec: number) => void;
  readonly dispose: () => void;
  readonly getDrawCallEstimate: () => number;
  readonly loadFormalGlbs: () => Promise<CampaignFortGlbSlot[]>;
}

interface ExtractedMaterialInfo {
  map: THREE.Texture | null;
  color: THREE.Color;
  vertexColors: boolean;
  side: THREE.Side;
  roughness: number;
  metalness: number;
}

interface UnifiedGeometryResult {
  geometry: THREE.BufferGeometry;
  primaryMaterial: ExtractedMaterialInfo;
  triangleCount: number;
  distinctMapCount: number;
}

function getNormalizedFactor(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): number {
  if (!attr.normalized) return 1;
  const arr = attr.array;
  if (arr instanceof Uint8Array) return 1 / 255;
  if (arr instanceof Uint16Array) return 1 / 65535;
  if (arr instanceof Int8Array) return 1 / 127;
  if (arr instanceof Int16Array) return 1 / 32767;
  return 1;
}

function toPlainFloat32Attribute(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  targetItemSize: number,
  fillDefault = 0,
): THREE.Float32BufferAttribute {
  const count = attr.count;
  const out = new Float32Array(count * targetItemSize);
  const copyComponents = Math.min(attr.itemSize, targetItemSize);
  const scale = getNormalizedFactor(attr);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < copyComponents; c++) {
      let val = 0;
      if (c === 0) val = attr.getX(i);
      else if (c === 1) val = attr.getY(i);
      else if (c === 2) val = attr.getZ(i);
      else if (c === 3) val = attr.getW(i);
      out[i * targetItemSize + c] = val * scale;
    }
    for (let c = copyComponents; c < targetItemSize; c++) {
      out[i * targetItemSize + c] = fillDefault;
    }
  }
  return new THREE.Float32BufferAttribute(out, targetItemSize);
}

function extractSingleMaterialInfo(
  material: THREE.Material | THREE.Material[] | undefined,
): ExtractedMaterialInfo {
  const primary = Array.isArray(material) ? material[0] : material;
  const matLike = primary as
    | (THREE.Material & {
        map?: THREE.Texture | null;
        color?: THREE.Color;
        vertexColors?: boolean;
        roughness?: number;
        metalness?: number;
      })
    | undefined;
  return {
    map: matLike?.map ?? null,
    color: matLike?.color instanceof THREE.Color ? matLike.color.clone() : new THREE.Color(0xffffff),
    vertexColors: Boolean(matLike?.vertexColors),
    side: primary?.side ?? THREE.FrontSide,
    roughness: typeof matLike?.roughness === 'number' ? matLike.roughness : 0.88,
    metalness: typeof matLike?.metalness === 'number' ? matLike.metalness : 0.06,
  };
}

function extractSingleMeshGeometryForBatch(
  mesh: THREE.Mesh,
  bakeMaterialColor: boolean,
): { geometry: THREE.BufferGeometry; material: ExtractedMaterialInfo; triangleCount: number } | null {
  const rawGeo = mesh.geometry as THREE.BufferGeometry | undefined;
  if (!rawGeo || !rawGeo.getAttribute('position')) return null;

  const working = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  const rawPos = working.getAttribute('position');
  if (!rawPos || rawPos.count < 3) {
    working.dispose();
    return null;
  }

  working.setAttribute('position', toPlainFloat32Attribute(rawPos, 3));
  const rawNorm = working.getAttribute('normal');
  if (rawNorm) {
    working.setAttribute('normal', toPlainFloat32Attribute(rawNorm, 3));
  } else {
    working.computeVertexNormals();
    const computedNorm = working.getAttribute('normal');
    if (computedNorm) {
      working.setAttribute('normal', toPlainFloat32Attribute(computedNorm, 3));
    }
  }

  working.applyMatrix4(mesh.matrixWorld);
  if (!working.getAttribute('normal')) {
    working.computeVertexNormals();
  }

  const vertCount = working.getAttribute('position').count;
  const rawUv = working.getAttribute('uv');
  if (rawUv) {
    working.setAttribute('uv', toPlainFloat32Attribute(rawUv, 2));
  } else {
    working.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(vertCount * 2), 2));
  }

  const matInfo = extractSingleMaterialInfo(mesh.material);
  const rawColor = working.getAttribute('color');
  const colorArr = new Float32Array(vertCount * 3);
  const mr = bakeMaterialColor ? matInfo.color.r : 1;
  const mg = bakeMaterialColor ? matInfo.color.g : 1;
  const mb = bakeMaterialColor ? matInfo.color.b : 1;
  if (rawColor && matInfo.vertexColors) {
    const colorScale = getNormalizedFactor(rawColor);
    for (let i = 0; i < vertCount; i++) {
      colorArr[i * 3] = rawColor.getX(i) * colorScale * mr;
      colorArr[i * 3 + 1] = rawColor.getY(i) * colorScale * mg;
      colorArr[i * 3 + 2] = rawColor.getZ(i) * colorScale * mb;
    }
  } else {
    for (let i = 0; i < vertCount; i++) {
      colorArr[i * 3] = mr;
      colorArr[i * 3 + 1] = mg;
      colorArr[i * 3 + 2] = mb;
    }
  }
  working.setAttribute('color', new THREE.Float32BufferAttribute(colorArr, 3));

  for (const attrName of Object.keys(working.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && attrName !== 'color') {
      working.deleteAttribute(attrName);
    }
  }
  working.clearGroups();

  return {
    geometry: working,
    material: matInfo,
    triangleCount: Math.floor(vertCount / 3),
  };
}

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshes.push(child);
    }
  });
  return meshes;
}

function combineMeshesForBatch(
  meshes: readonly THREE.Mesh[],
  options: {
    bakeMaterialColor?: boolean;
    centerXZ?: boolean;
    centerXOnly?: boolean;
    groundMinYIfPositive?: boolean;
  } = {},
): UnifiedGeometryResult | null {
  const bake = options.bakeMaterialColor !== false;
  const geos: THREE.BufferGeometry[] = [];
  const maps = new Set<string>();
  let primaryMaterial: ExtractedMaterialInfo | null = null;
  let anyDoubleSide = false;
  let totalTriangles = 0;

  for (const mesh of meshes) {
    const part = extractSingleMeshGeometryForBatch(mesh, bake);
    if (!part) continue;
    geos.push(part.geometry);
    totalTriangles += part.triangleCount;
    if (part.material.side === THREE.DoubleSide) anyDoubleSide = true;
    if (part.material.map) {
      maps.add(part.material.map.uuid);
    }
    if (!primaryMaterial || (!primaryMaterial.map && part.material.map)) {
      primaryMaterial = part.material;
    }
  }

  if (geos.length === 0 || !primaryMaterial || totalTriangles <= 0) {
    for (const g of geos) g.dispose();
    return null;
  }

  const combined = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  if (geos.length > 1) {
    for (const g of geos) g.dispose();
  }
  if (!combined) return null;

  if (options.centerXZ || options.centerXOnly || options.groundMinYIfPositive) {
    const box = new THREE.Box3().setFromBufferAttribute(
      combined.getAttribute('position') as THREE.BufferAttribute,
    );
    const tx = options.centerXZ || options.centerXOnly ? -(box.min.x + box.max.x) * 0.5 : 0;
    const tz = options.centerXZ ? -(box.min.z + box.max.z) * 0.5 : 0;
    const ty = options.groundMinYIfPositive && box.min.y > 0.05 ? -box.min.y : 0;
    if (tx !== 0 || ty !== 0 || tz !== 0) {
      combined.translate(tx, ty, tz);
    }
  }

  combined.computeBoundingBox();
  combined.computeBoundingSphere();

  return {
    geometry: combined,
    primaryMaterial: {
      ...primaryMaterial,
      side: anyDoubleSide ? THREE.DoubleSide : primaryMaterial.side,
    },
    triangleCount: totalTriangles,
    distinctMapCount: maps.size,
  };
}

function classifyTentVariant(obj: THREE.Object3D): TentSupplyVariant | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const name = (cur.name || '').toLowerCase();
    if (name.includes('tent_command') || name.includes('command')) return 'tent_command';
    if (name.includes('tent_small') || name.includes('small')) return 'tent_small';
    if (name.includes('supply_pile') || name.includes('supply')) return 'supply_pile';
    cur = cur.parent;
  }
  return null;
}

function getDirectChildBucketName(obj: THREE.Object3D, root: THREE.Object3D): string {
  let cur: THREE.Object3D | null = obj;
  while (cur && cur.parent && cur.parent !== root) {
    cur = cur.parent;
  }
  return cur?.name || obj.name || 'default';
}

function disposeParsedGltfScene(
  root: THREE.Object3D,
  retainedTextures: ReadonlySet<THREE.Texture>,
): void {
  const mats = new Set<THREE.Material>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (child.geometry) child.geometry.dispose();
    if (Array.isArray(child.material)) {
      for (const m of child.material) mats.add(m);
    } else if (child.material) {
      mats.add(child.material);
    }
  });
  for (const m of mats) {
    const matLike = m as THREE.Material & {
      map?: THREE.Texture | null;
      normalMap?: THREE.Texture | null;
      roughnessMap?: THREE.Texture | null;
      metalnessMap?: THREE.Texture | null;
      aoMap?: THREE.Texture | null;
      emissiveMap?: THREE.Texture | null;
    };
    const texList = [
      matLike.map,
      matLike.normalMap,
      matLike.roughnessMap,
      matLike.metalnessMap,
      matLike.aoMap,
      matLike.emissiveMap,
    ];
    for (const t of texList) {
      if (t && !retainedTextures.has(t)) {
        t.dispose();
      }
    }
    m.dispose();
  }
}

function buildFlameCrossGeometry(): THREE.BufferGeometry {
  const planeA = new THREE.PlaneGeometry(0.95, 1.35);
  planeA.translate(0, 0.45, 0);
  const planeB = new THREE.PlaneGeometry(0.95, 1.35);
  planeB.rotateY(Math.PI * 0.5);
  planeB.translate(0, 0.45, 0);
  const merged = mergeGeometries([planeA, planeB], false)!;
  planeA.dispose();
  planeB.dispose();
  return merged;
}

function createMaterialFromDescriptor(desc: Lod1MaterialDescriptor): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: desc.color.clone(),
    map: desc.map ?? null,
    vertexColors: desc.hasVertexColors,
    side: desc.side,
    roughness: 0.88,
    metalness: 0.06,
  });
}

function createUnifiedStandardMaterial(
  info: ExtractedMaterialInfo,
  options?: { forceFrontSide?: boolean },
): THREE.MeshStandardMaterial {
  // 默认保留源 side；仅 DC1/DC10 显式 forceFrontSide（初版待测）
  const side = options?.forceFrontSide ? resolveFortBatchSide(info.side) : info.side;
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: info.map ?? null,
    vertexColors: true,
    side,
    roughness: info.roughness,
    metalness: info.metalness,
  });
}

function disablePickAndShadowCast(mesh: THREE.Mesh, receiveShadow: boolean): void {
  mesh.raycast = () => {};
  mesh.castShadow = false;
  mesh.receiveShadow = receiveShadow;
  mesh.frustumCulled = true;
}

/**
 * 创建两寨共享的 9 组 fort_* 正式 GLB 合批脚手架 + fort_flame 火焰合批（DC1–7 & DC10）。
 * GLB 缺失时正式槽严格保持 count=0 / activeInstances=0、visible=false，不注入 Box/Cylinder 冒充 GLB。
 */
export function createCampaignFortBatches(
  tex?: AssetTextureSet,
  options?: CampaignFortBatchesOptions,
): CampaignFortBatchesHandle {
  const baseUrl = options?.baseUrl ?? getDefaultBaseUrl();
  const discovered = options?.discoveredPaths ?? discoverBuildTimeFortGlbFiles();
  const availableSlots = new Set<CampaignFortGlbSlot>(
    resolveAvailableFortGlbSlots(discovered).filter((s) => !FORT_SLOTS_ACCESS_REFUSED.has(s)),
  );
  const layout = computeCampaignFortLayout();

  const group = new THREE.Group();
  group.name = 'campaign_fort_batches';

  const formalMeshes = {} as Record<CampaignFortGlbSlot, FormalFortMesh>;
  const slotsStatus = {} as Record<CampaignFortGlbSlot, FortSlotStatus>;
  const missingSlots: CampaignFortGlbSlot[] = [];
  const ownedTextures = new Set<THREE.Texture>();

  // 初始状态登记全部 9 组 GLB 槽位
  for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
    const transforms = layout.slots[slot];
    const path = getFortGlbSlotUrl(slot, baseUrl);
    const refused = FORT_SLOTS_ACCESS_REFUSED.has(slot);
    const isAvailable = !refused && availableSlots.has(slot);
    if (!isAvailable) missingSlots.push(slot);
    slotsStatus[slot] = {
      slot,
      artAlias: CAMPAIGN_FORT_ART_ALIASES[slot],
      path,
      state: isAvailable ? 'loading' : 'missing',
      plannedInstances: transforms?.length ?? 0,
      activeInstances: 0,
      triangleCount: 0,
    };
  }

  // DC 1: fort_earthwork_batch（BatchedMesh 占位，空几何无 position 属性，待 footing/walkway/ramp GLB 加载后统合）
  const dc1PlannedTotal = DC1_EARTHWORK_SLOTS.reduce(
    (sum, s) => sum + layout.slots[s].length,
    0,
  );
  const dc1PlaceholderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.04,
  });
  let dc1Mesh = new THREE.BatchedMesh(1, 1, 1, dc1PlaceholderMat);
  dc1Mesh.name = DC1_EARTHWORK_BATCH_NAME;
  dc1Mesh.visible = false;
  dc1Mesh.sortObjects = false;
  disablePickAndShadowCast(dc1Mesh, true);
  dc1Mesh.userData.isFormalFortSlot = true;
  dc1Mesh.userData.dcIndex = 1;
  dc1Mesh.userData.dcSlots = [...DC1_EARTHWORK_SLOTS];
  dc1Mesh.userData.glbLoaded = false;
  dc1Mesh.userData.plannedInstanceCount = dc1PlannedTotal;
  dc1Mesh.userData.activeInstanceCount = 0;
  // DC1 夯土批次：footing + walkway + ramp_3p6（第五轮已接入）；若整组仍拒绝则不入场景树
  const dc1Refused = DC1_EARTHWORK_SLOTS.every((s) => FORT_SLOTS_ACCESS_REFUSED.has(s));
  if (!dc1Refused) group.add(dc1Mesh);
  for (const s of DC1_EARTHWORK_SLOTS) {
    formalMeshes[s] = dc1Mesh;
  }

  const makeBatchedPlaceholder = (
    batchName: string,
    dcIndex: number,
    slots: readonly CampaignFortGlbSlot[],
  ): THREE.BatchedMesh => {
    const planned = slots.reduce((sum, s) => sum + layout.slots[s].length, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.04 });
    const mesh = new THREE.BatchedMesh(1, 1, 1, mat);
    mesh.name = batchName;
    mesh.visible = false;
    mesh.sortObjects = false;
    disablePickAndShadowCast(mesh, true);
    mesh.userData.isFormalFortSlot = true;
    mesh.userData.dcIndex = dcIndex;
    mesh.userData.dcSlots = [...slots];
    mesh.userData.glbLoaded = false;
    mesh.userData.plannedInstanceCount = planned;
    mesh.userData.activeInstanceCount = 0;
    const refused = slots.every((s) => FORT_SLOTS_ACCESS_REFUSED.has(s));
    if (!refused) group.add(mesh);
    for (const s of slots) formalMeshes[s] = mesh;
    return mesh;
  };

  let dc3Mesh = makeBatchedPlaceholder(DC3_ABATIS_BATCH_NAME, 3, DC3_ABATIS_SLOTS);
  let dc10Mesh = makeBatchedPlaceholder(DC10_GATE_BATCH_NAME, 10, DC10_GATE_SLOTS);
  let dc11Mesh = makeBatchedPlaceholder(DC11_PROP_BATCH_NAME, 11, DC11_PROP_SLOTS);

  // 清单外拒挂槽：保留 formalMeshes 句柄但不入场景树
  for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
    if (!FORT_SLOTS_ACCESS_REFUSED.has(slot)) continue;
    if (formalMeshes[slot]) continue;
    const emptyGeo = new THREE.BufferGeometry();
    const placeholderMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.04 });
    const instMesh = new THREE.InstancedMesh(emptyGeo, placeholderMat, 1);
    instMesh.name = slot;
    instMesh.count = 0;
    instMesh.visible = false;
    disablePickAndShadowCast(instMesh, true);
    instMesh.userData.isFormalFortSlot = true;
    instMesh.userData.artAlias = CAMPAIGN_FORT_ART_ALIASES[slot];
    instMesh.userData.glbPath = slotsStatus[slot].path;
    instMesh.userData.glbLoaded = false;
    instMesh.userData.plannedInstanceCount = layout.slots[slot].length;
    formalMeshes[slot] = instMesh;
  }

  // DC2/4/6: 栅栏 / 箭台(v3) / 火盆 — 独立 InstancedMesh
  for (const slot of INSTANCED_FORT_SLOTS) {
    const transforms = layout.slots[slot];
    const path = slotsStatus[slot].path;
    const emptyGeo = new THREE.BufferGeometry();
    const placeholderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.04,
    });
    const capacity = Math.max(1, transforms.length);
    const instMesh = new THREE.InstancedMesh(emptyGeo, placeholderMat, capacity);
    instMesh.name = slot;
    instMesh.count = 0;
    instMesh.visible = false;
    disablePickAndShadowCast(instMesh, true);
    instMesh.userData.isFormalFortSlot = true;
    instMesh.userData.artAlias = CAMPAIGN_FORT_ART_ALIASES[slot];
    instMesh.userData.glbPath = path;
    instMesh.userData.glbLoaded = false;
    instMesh.userData.plannedInstanceCount = transforms.length;

    // 拒绝接入槽不入场景树（仍保留 formalMeshes 句柄供状态查询）
    if (!FORT_SLOTS_ACCESS_REFUSED.has(slot)) group.add(instMesh);
    formalMeshes[slot] = instMesh;
  }

  // DC 5: fort_tent_supply（BatchedMesh 占位，加载后按 tent_small / tent_command / supply_pile 非合并分件实例化）
  const tentPlaceholderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.04,
  });
  let tentMesh = new THREE.BatchedMesh(1, 1, 1, tentPlaceholderMat);
  tentMesh.name = 'fort_tent_supply';
  tentMesh.visible = false;
  tentMesh.sortObjects = false;
  disablePickAndShadowCast(tentMesh, true);
  tentMesh.userData.isFormalFortSlot = true;
  tentMesh.userData.dcIndex = 5;
  tentMesh.userData.artAlias = CAMPAIGN_FORT_ART_ALIASES.fort_tent_supply;
  tentMesh.userData.glbPath = slotsStatus.fort_tent_supply.path;
  tentMesh.userData.glbLoaded = false;
  tentMesh.userData.plannedInstanceCount = layout.slots.fort_tent_supply.length;
  tentMesh.userData.activeInstanceCount = 0;
  group.add(tentMesh);
  formalMeshes.fort_tent_supply = tentMesh;

  if (missingSlots.length > 0) {
    console.info(
      `[fort-batches] fort_*.glb missing (instanceCount=0, waiting for formal GLBs): ${missingSlots.join(', ')}`,
    );
  }

  // DC 7: fort_flame（Additive 焰平面合批 + 暖橙点光 #FF8C2A）
  const flameSources = layout.flames;
  const flameGeo = buildFlameCrossGeometry();
  const flameMat = new THREE.MeshBasicMaterial({
    map: tex?.glowSprite ?? null,
    color: WARM_FIRE,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const flameMesh = new THREE.InstancedMesh(flameGeo, flameMat, Math.max(1, flameSources.length));
  flameMesh.name = 'fort_flame';
  flameMesh.count = flameSources.length;
  flameMesh.visible = flameSources.length > 0;
  flameMesh.userData.excludeFromAO = true;
  disablePickAndShadowCast(flameMesh, false);
  group.add(flameMesh);

  const fireLights: THREE.PointLight[] = [];
  for (let i = 0; i < flameSources.length; i++) {
    const light = new THREE.PointLight('#FF8C2A', 16, 22, 1.3);
    light.name = `fort_fire_light_${i}`;
    light.castShadow = false;
    group.add(light);
    fireLights.push(light);
  }

  const dummy = new THREE.Object3D();
  const tintColor = new THREE.Color();
  const update = (timeSec: number): void => {
    for (let i = 0; i < flameSources.length; i++) {
      const fs = flameSources[i];
      const flicker =
        0.92 +
        0.14 * Math.sin(timeSec * 8.4 + fs.phase) +
        0.08 * Math.cos(timeSec * 14.3 + fs.phase * 1.7);
      const baseS = 1.12 * fs.scale;
      dummy.position.set(fs.x, fs.y - 0.18, fs.z);
      dummy.rotation.set(0, fs.phase + Math.sin(timeSec * 2.1 + fs.phase) * 0.14, 0);
      dummy.scale.set(
        baseS * (0.94 + flicker * 0.08),
        baseS * flicker * 1.16,
        baseS * (0.94 + flicker * 0.08),
      );
      dummy.updateMatrix();
      flameMesh.setMatrixAt(i, dummy.matrix);

      const pl = fireLights[i];
      pl.position.set(fs.x, fs.y + 0.55, fs.z);
      pl.intensity = 16 * fs.scale * (0.9 + 0.1 * flicker);
    }
    if (flameSources.length > 0) {
      flameMesh.instanceMatrix.needsUpdate = true;
    }
  };
  update(0);

  let disposed = false;
  const loader = new GLTFLoader();

  const fetchAndParseGlb = async (slot: CampaignFortGlbSlot): Promise<THREE.Object3D | null> => {
    if (disposed || !availableSlots.has(slot)) return null;
    if (typeof fetch !== 'function') {
      slotsStatus[slot].state = 'missing';
      return null;
    }

    const url = slotsStatus[slot].path;
    try {
      const response = await fetch(url, { method: 'GET', cache: 'no-cache' });
      if (!response.ok) {
        slotsStatus[slot].state = 'missing';
        console.info(`[fort-batches] ${slot} unavailable (${response.status}), keeping count=0.`);
        return null;
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('text/plain')) {
        slotsStatus[slot].state = 'missing';
        console.info(`[fort-batches] ${slot} returned non-GLB content, keeping count=0.`);
        return null;
      }
      const buffer = await response.arrayBuffer();
      if (!isValidGlbBuffer(buffer)) {
        slotsStatus[slot].state = 'error';
        console.info(`[fort-batches] ${slot} invalid GLB header, keeping count=0.`);
        return null;
      }
      const gltf = await loader.parseAsync(buffer, '');
      if (disposed) {
        if (gltf.scene) disposeParsedGltfScene(gltf.scene, new Set());
        return null;
      }
      if (!gltf.scene) {
        slotsStatus[slot].state = 'error';
        return null;
      }
      return gltf.scene;
    } catch {
      slotsStatus[slot].state = 'error';
      console.info(`[fort-batches] ${slot} load failed, keeping count=0.`);
      return null;
    }
  };

  /** DC 1: 加载 footing + walkway + ramp 并统一材质合入单个 BatchedMesh（1 DC） */
  const loadDc1Group = async (): Promise<CampaignFortGlbSlot[]> => {
    const parsedResults = await Promise.all(
      DC1_EARTHWORK_SLOTS.map(async (slot) => ({
        slot,
        scene: await fetchAndParseGlb(slot),
      })),
    );

    if (disposed) {
      for (const r of parsedResults) {
        if (r.scene) disposeParsedGltfScene(r.scene, new Set());
      }
      return [];
    }

    const extracted: { slot: Dc1EarthworkSlot; data: UnifiedGeometryResult }[] = [];
    for (const r of parsedResults) {
      if (!r.scene) continue;
      const meshes = collectMeshes(r.scene);
      const data = combineMeshesForBatch(meshes, {
        bakeMaterialColor: true,
        centerXZ: false,
        centerXOnly: false,
        groundMinYIfPositive: false,
      });
      if (!data) {
        disposeParsedGltfScene(r.scene, new Set());
        slotsStatus[r.slot].state = 'error';
        continue;
      }
      extracted.push({ slot: r.slot, data });
    }

    if (extracted.length === 0) {
      return [];
    }

    // DC1 材质：各槽颜色图集运行时拼合 + UV 重映射，避免单张 footing atlas 黑空白（不改源 GLB）
    const footingEntry = extracted.find((e) => e.slot === 'fort_earth_footing');
    const walkwayEntry = extracted.find((e) => e.slot === 'fort_rampart_walkway');
    const rampEntry = extracted.find((e) => e.slot === 'fort_ramp_3p6');
    const stepsEntry = extracted.find((e) => e.slot === 'fort_gate_steps');
    const matCandidates = [footingEntry, walkwayEntry, rampEntry, stepsEntry].filter(
      (e): e is { slot: Dc1EarthworkSlot; data: UnifiedGeometryResult } => Boolean(e),
    );
    const chosenMatInfo =
      matCandidates.find((e) => e.data.primaryMaterial.map !== null)?.data.primaryMaterial ??
      matCandidates[0].data.primaryMaterial;
    const slotMaps = extracted.map((e) => e.data.primaryMaterial.map);
    const atlas = stitchColorMapsToAtlas(slotMaps, { label: 'DC1_earthwork' });
    if (atlas) {
      applyAtlasCellsToGeometries(
        extracted.map((e) => e.data.geometry),
        atlas,
        slotMaps,
      );
    }
    const unifiedMat = createUnifiedStandardMaterial(
      {
        ...chosenMatInfo,
        map: atlas?.texture ?? chosenMatInfo.map,
        side: THREE.FrontSide,
      },
      { forceFrontSide: true },
    );

    const retainedTextures = new Set<THREE.Texture>();
    if (unifiedMat.map) {
      retainedTextures.add(unifiedMat.map);
      ownedTextures.add(unifiedMat.map);
    }
    for (const r of parsedResults) {
      if (r.scene) disposeParsedGltfScene(r.scene, retainedTextures);
    }

    let totalInstances = 0;
    let totalVertices = 0;
    for (const { slot, data } of extracted) {
      totalInstances += layout.slots[slot].length;
      totalVertices += data.geometry.getAttribute('position').count;
    }

    const nextBatched = new THREE.BatchedMesh(
      Math.max(1, totalInstances),
      Math.max(3, totalVertices),
      Math.max(3, totalVertices),
      unifiedMat,
    );
    nextBatched.name = DC1_EARTHWORK_BATCH_NAME;
    nextBatched.sortObjects = false;
    disablePickAndShadowCast(nextBatched, true);

    const loadedSlots: CampaignFortGlbSlot[] = [];
    let totalTriangles = 0;
    for (const { slot, data } of extracted) {
      const geoId = nextBatched.addGeometry(data.geometry);
      const transforms = layout.slots[slot];
      for (let i = 0; i < transforms.length; i++) {
        const tr = transforms[i];
        const instId = nextBatched.addInstance(geoId);
        dummy.position.set(tr.x, tr.y, tr.z);
        dummy.rotation.set(0, tr.yaw, 0);
        dummy.scale.set(tr.scaleX, tr.scaleY, tr.scaleZ);
        dummy.updateMatrix();
        nextBatched.setMatrixAt(instId, dummy.matrix);
        tintColor.setRGB(tr.dirtShade, tr.dirtShade, tr.dirtShade);
        nextBatched.setColorAt(instId, tintColor);
      }
      data.geometry.dispose();

      const st = slotsStatus[slot];
      st.state = 'loaded';
      st.activeInstances = transforms.length;
      st.triangleCount = data.triangleCount;
      totalTriangles += data.triangleCount;
      loadedSlots.push(slot);
    }

    nextBatched.computeBoundingBox();
    nextBatched.computeBoundingSphere();
    nextBatched.visible = totalInstances > 0;
    nextBatched.userData.isFormalFortSlot = true;
    nextBatched.userData.dcIndex = 1;
    nextBatched.userData.dcSlots = [...DC1_EARTHWORK_SLOTS];
    nextBatched.userData.glbLoaded = true;
    nextBatched.userData.plannedInstanceCount = dc1PlannedTotal;
    nextBatched.userData.activeInstanceCount = totalInstances;
    nextBatched.userData.triangleCount = totalTriangles;

    const oldDc1 = dc1Mesh;
    const oldMat = oldDc1.material;
    group.remove(oldDc1);
    oldDc1.dispose();
    if (Array.isArray(oldMat)) {
      for (const m of oldMat) m.dispose();
    } else {
      oldMat.dispose();
    }

    dc1Mesh = nextBatched;
    group.add(dc1Mesh);
    for (const s of DC1_EARTHWORK_SLOTS) {
      formalMeshes[s] = dc1Mesh;
    }
    for (const s of loadedSlots) {
      options?.onSlotLoaded?.(s);
    }
    return loadedSlots;
  };


  /** 通用多槽 BatchedMesh 加载（DC3 鹿角 / DC10 门 / DC11 道具） */
  const loadMultiSlotBatchedGroup = async (
    slots: readonly CampaignFortGlbSlot[],
    batchName: string,
    dcIndex: number,
    getMesh: () => THREE.BatchedMesh,
    setMesh: (m: THREE.BatchedMesh) => void,
    opts?: {
      centerXZ?: boolean;
      centerXOnly?: boolean;
      groundMinY?: boolean;
      /** 多槽颜色图集拼合（DC10 门框+门叶）；同图则跳过 remap */
      stitchColorAtlas?: boolean;
      forceFrontSide?: boolean;
    },
  ): Promise<CampaignFortGlbSlot[]> => {
    const centerXZ = opts?.centerXZ ?? false;
    const centerXOnly = opts?.centerXOnly ?? false;
    const groundMinY = opts?.groundMinY ?? false;
    const stitchAtlas = opts?.stitchColorAtlas === true;
    const forceFrontSide = opts?.forceFrontSide === true;
    const parsedResults = await Promise.all(
      slots.map(async (slot) => ({ slot, scene: await fetchAndParseGlb(slot) })),
    );
    if (disposed) {
      for (const r of parsedResults) {
        if (r.scene) disposeParsedGltfScene(r.scene, new Set());
      }
      return [];
    }
    const extracted: { slot: CampaignFortGlbSlot; data: UnifiedGeometryResult }[] = [];
    for (const r of parsedResults) {
      if (!r.scene) continue;
      const meshes = collectMeshes(r.scene);
      const data = combineMeshesForBatch(meshes, {
        bakeMaterialColor: true,
        centerXZ,
        centerXOnly,
        groundMinYIfPositive: groundMinY,
      });
      if (!data) {
        disposeParsedGltfScene(r.scene, new Set());
        slotsStatus[r.slot].state = 'error';
        continue;
      }
      extracted.push({ slot: r.slot, data });
    }
    if (extracted.length === 0) return [];

    const matCandidates = extracted;
    const chosenMatInfo =
      matCandidates.find((e) => e.data.primaryMaterial.map !== null)?.data.primaryMaterial ??
      matCandidates[0].data.primaryMaterial;
    const slotMaps = extracted.map((e) => e.data.primaryMaterial.map);
    let atlasMap: THREE.Texture | null = chosenMatInfo.map;
    if (stitchAtlas) {
      const atlas = stitchColorMapsToAtlas(slotMaps, { label: batchName });
      if (atlas) {
        applyAtlasCellsToGeometries(
          extracted.map((e) => e.data.geometry),
          atlas,
          slotMaps,
        );
        atlasMap = atlas.texture;
      }
    }
    const anyDoubleSide = extracted.some((e) => e.data.primaryMaterial.side === THREE.DoubleSide);
    const unifiedMat = createUnifiedStandardMaterial(
      {
        ...chosenMatInfo,
        map: atlasMap,
        side: forceFrontSide
          ? THREE.FrontSide
          : anyDoubleSide
            ? THREE.DoubleSide
            : chosenMatInfo.side,
      },
      { forceFrontSide },
    );
    const retainedTextures = new Set<THREE.Texture>();
    if (unifiedMat.map) {
      retainedTextures.add(unifiedMat.map);
      ownedTextures.add(unifiedMat.map);
    }
    for (const r of parsedResults) {
      if (r.scene) disposeParsedGltfScene(r.scene, retainedTextures);
    }

    let totalInstances = 0;
    let totalVertices = 0;
    for (const { slot, data } of extracted) {
      totalInstances += layout.slots[slot].length;
      totalVertices += data.geometry.getAttribute('position').count;
    }
    const plannedTotal = slots.reduce((sum, s) => sum + layout.slots[s].length, 0);
    const nextBatched = new THREE.BatchedMesh(
      Math.max(1, totalInstances),
      Math.max(3, totalVertices),
      Math.max(3, totalVertices),
      unifiedMat,
    );
    nextBatched.name = batchName;
    nextBatched.sortObjects = false;
    disablePickAndShadowCast(nextBatched, true);

    const loadedSlots: CampaignFortGlbSlot[] = [];
    let totalTriangles = 0;
    for (const { slot, data } of extracted) {
      const geoId = nextBatched.addGeometry(data.geometry);
      const transforms = layout.slots[slot];
      for (let i = 0; i < transforms.length; i++) {
        const tr = transforms[i];
        const instId = nextBatched.addInstance(geoId);
        dummy.position.set(tr.x, tr.y, tr.z);
        dummy.rotation.set(0, tr.yaw, 0);
        dummy.scale.set(tr.scaleX, tr.scaleY, tr.scaleZ);
        dummy.updateMatrix();
        nextBatched.setMatrixAt(instId, dummy.matrix);
        tintColor.setRGB(tr.dirtShade, tr.dirtShade, tr.dirtShade);
        nextBatched.setColorAt(instId, tintColor);
      }
      data.geometry.dispose();
      const st = slotsStatus[slot];
      st.state = 'loaded';
      st.activeInstances = transforms.length;
      st.triangleCount = data.triangleCount;
      totalTriangles += data.triangleCount;
      loadedSlots.push(slot);
    }

    nextBatched.computeBoundingBox();
    nextBatched.computeBoundingSphere();
    nextBatched.visible = totalInstances > 0;
    nextBatched.userData.isFormalFortSlot = true;
    nextBatched.userData.dcIndex = dcIndex;
    nextBatched.userData.dcSlots = [...slots];
    nextBatched.userData.glbLoaded = true;
    nextBatched.userData.plannedInstanceCount = plannedTotal;
    nextBatched.userData.activeInstanceCount = totalInstances;
    nextBatched.userData.triangleCount = totalTriangles;

    const oldMesh = getMesh();
    const oldMat = oldMesh.material;
    group.remove(oldMesh);
    oldMesh.dispose();
    if (Array.isArray(oldMat)) for (const m of oldMat) m.dispose();
    else oldMat.dispose();

    setMesh(nextBatched);
    group.add(nextBatched);
    for (const s of slots) formalMeshes[s] = nextBatched;
    for (const s of loadedSlots) options?.onSlotLoaded?.(s);
    return loadedSlots;
  };

  /** DC 5: 加载 fort_tent_supply，保留 tent_small / tent_command / supply_pile 非合并子件并合入 BatchedMesh（1 DC） */
  const loadTentSupplyBatched = async (): Promise<boolean> => {
    const slot: CampaignFortGlbSlot = 'fort_tent_supply';
    const scene = await fetchAndParseGlb(slot);
    if (!scene) return false;

    const allMeshes = collectMeshes(scene);
    const buckets = new Map<string, THREE.Mesh[]>();
    for (const mesh of allMeshes) {
      const key = classifyTentVariant(mesh) ?? getDirectChildBucketName(mesh, scene);
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(mesh);
    }

    const variants: { key: string; data: UnifiedGeometryResult }[] = [];
    let primaryMatInfo: ExtractedMaterialInfo | null = null;
    let anyDoubleSide = false;
    let totalVertices = 0;
    let totalTriangles = 0;

    for (const [key, meshes] of buckets.entries()) {
      const data = combineMeshesForBatch(meshes, {
        bakeMaterialColor: true,
        centerXZ: true,
        centerXOnly: false,
        groundMinYIfPositive: true,
      });
      if (!data) continue;
      variants.push({ key, data });
      totalVertices += data.geometry.getAttribute('position').count;
      totalTriangles += data.triangleCount;
      if (data.primaryMaterial.side === THREE.DoubleSide) anyDoubleSide = true;
      if (!primaryMatInfo || (!primaryMatInfo.map && data.primaryMaterial.map)) {
        primaryMatInfo = data.primaryMaterial;
      }
    }

    if (variants.length === 0 || !primaryMatInfo) {
      disposeParsedGltfScene(scene, new Set());
      slotsStatus[slot].state = 'error';
      return false;
    }

    const unifiedMat = createUnifiedStandardMaterial({
      ...primaryMatInfo,
      side: anyDoubleSide ? THREE.DoubleSide : primaryMatInfo.side,
    });
    const retainedTextures = new Set<THREE.Texture>();
    if (unifiedMat.map) {
      retainedTextures.add(unifiedMat.map);
      ownedTextures.add(unifiedMat.map);
    }
    disposeParsedGltfScene(scene, retainedTextures);

    const transforms = layout.slots[slot];
    const nextBatched = new THREE.BatchedMesh(
      Math.max(1, transforms.length),
      Math.max(3, totalVertices),
      Math.max(3, totalVertices),
      unifiedMat,
    );
    nextBatched.name = slot;
    nextBatched.sortObjects = false;
    disablePickAndShadowCast(nextBatched, true);

    const variantGeoIds = new Map<string, number>();
    let fallbackGeoId = -1;
    for (const { key, data } of variants) {
      const geoId = nextBatched.addGeometry(data.geometry);
      variantGeoIds.set(key, geoId);
      if (fallbackGeoId < 0) fallbackGeoId = geoId;
      data.geometry.dispose();
    }

    const orderedGeoIds = Array.from(variantGeoIds.values());
    for (let i = 0; i < transforms.length; i++) {
      const tr = transforms[i];
      const geoId =
        (tr.variant !== undefined ? variantGeoIds.get(tr.variant) : undefined) ??
        orderedGeoIds[i % orderedGeoIds.length] ??
        fallbackGeoId;
      const instId = nextBatched.addInstance(geoId);
      dummy.position.set(tr.x, tr.y, tr.z);
      dummy.rotation.set(0, tr.yaw, 0);
      dummy.scale.set(tr.scaleX, tr.scaleY, tr.scaleZ);
      dummy.updateMatrix();
      nextBatched.setMatrixAt(instId, dummy.matrix);
      tintColor.setRGB(tr.dirtShade, tr.dirtShade, tr.dirtShade);
      nextBatched.setColorAt(instId, tintColor);
    }

    nextBatched.computeBoundingBox();
    nextBatched.computeBoundingSphere();
    nextBatched.visible = transforms.length > 0;
    nextBatched.userData.isFormalFortSlot = true;
    nextBatched.userData.dcIndex = 5;
    nextBatched.userData.artAlias = CAMPAIGN_FORT_ART_ALIASES[slot];
    nextBatched.userData.glbPath = slotsStatus[slot].path;
    nextBatched.userData.glbLoaded = true;
    nextBatched.userData.plannedInstanceCount = transforms.length;
    nextBatched.userData.activeInstanceCount = transforms.length;
    nextBatched.userData.triangleCount = totalTriangles;
    nextBatched.userData.variants = Array.from(variantGeoIds.keys());

    const oldTent = tentMesh;
    const oldMat = oldTent.material;
    group.remove(oldTent);
    oldTent.dispose();
    if (Array.isArray(oldMat)) {
      for (const m of oldMat) m.dispose();
    } else {
      oldMat.dispose();
    }

    tentMesh = nextBatched;
    group.add(tentMesh);
    formalMeshes.fort_tent_supply = tentMesh;

    const st = slotsStatus[slot];
    st.state = 'loaded';
    st.activeInstances = transforms.length;
    st.triangleCount = totalTriangles;
    options?.onSlotLoaded?.(slot);
    return true;
  };

  /** DC 2/3/4/6/10: 加载独立 InstancedMesh 槽位（保持原始 Y 与比例，不压缩/不下沉） */
  const applyInstancedSlot = (
    slot: InstancedFortSlot,
    geometry: THREE.BufferGeometry,
    nextMat: THREE.Material | THREE.Material[],
    triangleCount: number,
  ): void => {
    const mesh = formalMeshes[slot] as THREE.InstancedMesh;
    const transforms = layout.slots[slot];
    const oldGeo = mesh.geometry;
    const oldMat = mesh.material;

    mesh.geometry = geometry;
    mesh.material = nextMat;
    oldGeo.dispose();
    if (Array.isArray(oldMat)) {
      for (const m of oldMat) m.dispose();
    } else {
      oldMat.dispose();
    }

    for (let i = 0; i < transforms.length; i++) {
      const tr = transforms[i];
      dummy.position.set(tr.x, tr.y, tr.z);
      dummy.rotation.set(0, tr.yaw, 0);
      dummy.scale.set(tr.scaleX, tr.scaleY, tr.scaleZ);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      // 引擎锁定：instanceColor 仅泥污 ±8%
      tintColor.setRGB(tr.dirtShade, tr.dirtShade, tr.dirtShade);
      mesh.setColorAt(i, tintColor);
    }
    mesh.count = transforms.length;
    mesh.visible = transforms.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.userData.glbLoaded = true;
    mesh.userData.triangleCount = triangleCount;

    const st = slotsStatus[slot];
    st.state = 'loaded';
    st.activeInstances = transforms.length;
    st.triangleCount = triangleCount;
    options?.onSlotLoaded?.(slot);
  };

  const loadSingleInstancedSlot = async (slot: InstancedFortSlot): Promise<boolean> => {
    const scene = await fetchAndParseGlb(slot);
    if (!scene) return false;

    const meshes = collectMeshes(scene);
    const unified = combineMeshesForBatch(meshes, {
      bakeMaterialColor: true,
      centerXZ: false,
      centerXOnly: false,
      groundMinYIfPositive: false,
    });

    if (unified && unified.distinctMapCount <= 1) {
      const mat = createUnifiedStandardMaterial(unified.primaryMaterial);
      const retainedTextures = new Set<THREE.Texture>();
      if (mat.map) {
        retainedTextures.add(mat.map);
        ownedTextures.add(mat.map);
      }
      disposeParsedGltfScene(scene, retainedTextures);
      applyInstancedSlot(slot, unified.geometry, mat, unified.triangleCount);
      return true;
    }

    if (unified) {
      unified.geometry.dispose();
    }

    const merged = mergeLod1ObjectsToGeometry([scene], { groundToZero: false });
    if (!merged || merged.triangleCount <= 0) {
      disposeParsedGltfScene(scene, new Set());
      slotsStatus[slot].state = 'error';
      return false;
    }

    const nextMat: THREE.Material | THREE.Material[] =
      merged.materials.length <= 1
        ? createMaterialFromDescriptor(
            merged.materials[0] ?? {
              map: null,
              color: new THREE.Color(0xffffff),
              hasVertexColors: false,
              side: THREE.FrontSide,
            },
          )
        : merged.materials.map(createMaterialFromDescriptor);

    const retainedTextures = new Set<THREE.Texture>();
    for (const d of merged.materials) {
      if (d.map) {
        retainedTextures.add(d.map);
        ownedTextures.add(d.map);
      }
    }
    disposeParsedGltfScene(scene, retainedTextures);
    applyInstancedSlot(slot, merged.geometry, nextMat, merged.triangleCount);
    return true;
  };

  const loadFormalGlbs = async (): Promise<CampaignFortGlbSlot[]> => {
    const [dc1Loaded, dc3Loaded, dc10Loaded, dc11Loaded, tentOk, instResults] = await Promise.all([
      loadDc1Group(),
      loadMultiSlotBatchedGroup(
        DC3_ABATIS_SLOTS,
        DC3_ABATIS_BATCH_NAME,
        3,
        () => dc3Mesh,
        (m) => {
          dc3Mesh = m;
        },
        { centerXZ: true, groundMinY: true },
      ),
      loadMultiSlotBatchedGroup(
        DC10_GATE_SLOTS,
        DC10_GATE_BATCH_NAME,
        10,
        () => dc10Mesh,
        (m) => {
          dc10Mesh = m;
        },
        { centerXOnly: true, stitchColorAtlas: true, forceFrontSide: true },
      ),
      loadMultiSlotBatchedGroup(
        DC11_PROP_SLOTS,
        DC11_PROP_BATCH_NAME,
        11,
        () => dc11Mesh,
        (m) => {
          dc11Mesh = m;
        },
        { centerXZ: true, groundMinY: true },
      ),
      loadTentSupplyBatched(),
      Promise.all(
        INSTANCED_FORT_SLOTS.map(async (slot) => ({
          slot,
          ok: await loadSingleInstancedSlot(slot),
        })),
      ),
    ]);

    const loaded: CampaignFortGlbSlot[] = [
      ...dc1Loaded,
      ...dc3Loaded,
      ...dc10Loaded,
      ...dc11Loaded,
    ];
    if (tentOk) loaded.push('fort_tent_supply');
    for (const r of instResults) {
      if (r.ok) loaded.push(r.slot);
    }
    return loaded;
  };

  if (options?.autoLoad !== false && availableSlots.size > 0) {
    void loadFormalGlbs();
  }

  const getDrawCallEstimate = (): number => {
    let calls = 0;
    const seen = new Set<THREE.Mesh>();
    for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
      const m = formalMeshes[slot];
      if (seen.has(m)) continue;
      seen.add(m);
      if (!m.visible) continue;
      if (m instanceof THREE.InstancedMesh) {
        if (m.count <= 0) continue;
      } else {
        if (Number(m.userData.activeInstanceCount ?? 0) <= 0) continue;
      }
      calls += Array.isArray(m.material) ? m.material.length : 1;
    }
    if (flameMesh.visible && flameMesh.count > 0) {
      calls += 1;
    }
    return calls;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    const disposedMeshes = new Set<THREE.Mesh>();
    const disposedMaterials = new Set<THREE.Material>();

    for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
      const m = formalMeshes[slot];
      if (disposedMeshes.has(m)) continue;
      disposedMeshes.add(m);
      if (m instanceof THREE.BatchedMesh) {
        m.dispose();
      } else {
        m.geometry.dispose();
      }
      if (Array.isArray(m.material)) {
        for (const mat of m.material) {
          if (!disposedMaterials.has(mat)) {
            disposedMaterials.add(mat);
            mat.dispose();
          }
        }
      } else if (!disposedMaterials.has(m.material)) {
        disposedMaterials.add(m.material);
        m.material.dispose();
      }
    }

    flameMesh.geometry.dispose();
    if (Array.isArray(flameMesh.material)) {
      for (const mat of flameMesh.material) mat.dispose();
    } else {
      flameMesh.material.dispose();
    }

    for (const light of fireLights) {
      light.dispose?.();
    }

    for (const t of ownedTextures) {
      t.dispose();
    }
    ownedTextures.clear();
  };

  return {
    group,
    layout,
    slotsStatus,
    formalMeshes,
    get dc1EarthworkMesh() {
      return dc1Mesh;
    },
    get tentSupplyMesh() {
      return tentMesh;
    },
    flameMesh,
    update,
    dispose,
    getDrawCallEstimate,
    loadFormalGlbs,
  };
}
