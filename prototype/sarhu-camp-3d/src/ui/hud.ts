import * as THREE from 'three';
import {
  WORLD,
  isInRiverFord,
  sampleRiverSignedDist,
  sampleSnowMask,
  sampleTerrainHeight,
  type OrderState,
  type PerformanceTier,
  type SimulationState,
  type SquadCommand,
  type SquadSnapshot,
  type UnitType,
} from '../shared/contracts';
import { OUTCOME_COPY, UNIT_LORE_LABELS } from '../shared/dispatches';

export interface HudCallbacks {
  onSelectSquad: (squadId: string, additive: boolean) => void;
  onSelectAllVanguard: () => void;
  onCommand: (cmd: SquadCommand) => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onToggleInspect: () => void;
  onCycleInspectUnit: (delta: -1 | 1) => void;
  onFocusCamp: () => void;
  onFocusFords: () => void;
  onFocusVanguard: () => void;
  onSetTier: (tier: PerformanceTier) => void;
  onMinimapNavigate: (worldX: number, worldZ: number) => void;
}

export interface HudPerfInfo {
  fps: number;
  tier: PerformanceTier;
}

const ORDER_TEXT: Record<OrderState, string> = {
  STEADY: '阵脚稳固',
  SHAKEN: '军心微动',
  WAVERING: '阵形动摇',
  ROUTED: '溃散奔走',
};

const COMMAND_TEXT: Record<SquadCommand, string> = {
  HOLD_FORMATION: '守阵',
  MOVE: '行军',
  STOP: '停止',
  WITHDRAW: '突围',
};

const STAGE_BADGES: Record<number, string> = {
  2: '阶段二·强渡分兵',
  3: '阶段三·半渡受袭',
  4: '阶段四·狂风起沙',
  5: '阶段五·四面合围',
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function getStageLabel(state: SimulationState): string {
  if (state.battleStage === 4 && state.nightTorchIntensity > 0.15) {
    return '阶段四·明兵举火';
  }
  return STAGE_BADGES[state.battleStage] ?? '阶段二·强渡分兵';
}

function unitEmblemSvg(unitType: UnitType): string {
  switch (unitType) {
    case 'ming_spearman':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M14 2 L16.8 9 L14 11 L11.2 9 Z" fill="currentColor"/>
        <line x1="14" y1="8" x2="14" y2="26" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M10 15 Q14 13 18 15" fill="none" stroke="currentColor" stroke-width="1.5"/>
      </svg>`;
    case 'ming_shield_guard':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <circle cx="13" cy="15" r="8" fill="none" stroke="currentColor" stroke-width="2.1"/>
        <circle cx="13" cy="15" r="2.2" fill="currentColor"/>
        <path d="M21 5 L23 19 L19.5 19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    case 'ming_matchlock':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M4 17 L18 11 L24 8.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M4 17 L6.5 22 L10 18.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="24.5" cy="8" r="2.2" fill="currentColor" opacity="0.75"/>
      </svg>`;
    case 'ming_cavalry':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M6 21 L9 14 L15 11 L20 7 L23 10 L19 14 L21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <line x1="6" y1="7" x2="23" y2="17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      </svg>`;
    case 'laterjin_archer':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M17 4 C9 9 9 19 17 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="17" y1="4.5" x2="17" y2="23.5" stroke="currentColor" stroke-width="1.2" opacity="0.75"/>
        <line x1="7" y1="14" x2="24" y2="14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M20 11 L25 14 L20 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>`;
    case 'laterjin_heavy_melee':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 23 L19 9 L23 5 L20 11 L10 23 Z" fill="currentColor" opacity="0.88"/>
        <line x1="6" y1="22" x2="22" y2="6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <rect x="11" y="13" width="6" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>
      </svg>`;
    case 'laterjin_cavalry':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M15 4 C8 8 8 16 14 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
        <path d="M6 23 L11 16 L18 15 L23 22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="9" y1="12" x2="24" y2="10" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
      </svg>`;
  }
}

function cmdIconSvg(cmd: SquadCommand): string {
  switch (cmd) {
    case 'HOLD_FORMATION':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 4 H19 V12 C19 16.5 12 20 12 20 C12 20 5 16.5 5 12 Z" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <line x1="12" y1="6" x2="12" y2="17" stroke="currentColor" stroke-width="1.6"/>
      </svg>`;
    case 'MOVE':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12 H18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M13 7 L19 12 L13 17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'STOP':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6" y="6" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/>
      </svg>`;
    case 'WITHDRAW':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M19 6 V11 C19 14 16 15 12 15 H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M10 11 L5 15 L10 19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
  }
}

function worldToMinimapPx(wx: number, wz: number, size: number): { x: number; y: number } {
  const nx = (wx + WORLD.half) / WORLD.size;
  const ny = (wz + WORLD.half) / WORLD.size;
  return { x: nx * size, y: ny * size };
}

function minimapPxToWorld(mx: number, my: number, size: number): { x: number; z: number } {
  const nx = Math.max(0, Math.min(1, mx / size));
  const ny = Math.max(0, Math.min(1, my / size));
  return {
    x: nx * WORLD.size - WORLD.half,
    z: ny * WORLD.size - WORLD.half,
  };
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;

  private readonly elStage: HTMLElement;
  private readonly elMingStat: HTMLElement;
  private readonly elHalfStat: HTMLElement;
  private readonly elJinStat: HTMLElement;
  private readonly elKillsStat: HTMLElement;
  private readonly elClock: HTMLElement;
  private readonly elFps: HTMLElement;
  private readonly elTierSmoothBtn: HTMLButtonElement;
  private readonly elTierStandardBtn: HTMLButtonElement;
  private readonly elTierUltraBtn: HTMLButtonElement;
  private readonly elPauseBtn: HTMLButtonElement;
  private readonly elMuteBtn: HTMLButtonElement;
  private readonly elInspectBtn: HTMLButtonElement;
  private readonly elInspectBanner: HTMLElement;
  private readonly elInspectLabel: HTMLElement;
  private readonly elSquadRail: HTMLElement;
  private readonly elSelectionCard: HTMLElement;
  private readonly elReportScroll: HTMLElement;
  private readonly elReportList: HTMLElement;
  private readonly elReportCount: HTMLElement;
  private readonly elMinimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly minimapBaseCanvas: HTMLCanvasElement;
  private readonly elOutcomeOverlay: HTMLElement;
  private readonly elOutcomeModal: HTMLElement;
  private readonly cmdButtons: Record<SquadCommand, HTMLButtonElement>;

  private readonly squadCardEls = new Map<string, HTMLButtonElement>();
  private renderedReportIds = new Set<string>();
  private lastOutcome: SimulationState['outcome'] = 'ONGOING';
  private lastSelectionSig = '';
  private lastHudUpdateMs = -1000;
  private lastReportCount = -1;
  private lastOutcomeRendered = '';
  private lastPausedRendered: boolean | null = null;
  private lastTierRendered: PerformanceTier | null = null;
  private draggingMinimap = false;

  // 射线缓存（用于小地图视口四角投影）
  private readonly rayGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.5);
  private readonly tmpNdc = new THREE.Vector2();
  private readonly tmpHit = new THREE.Vector3();
  private readonly tmpRay = new THREE.Raycaster();

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = `
      <header class="hud-topbar woodblock-panel">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>

        <div class="topbar-brand">
          <h1 class="topbar-title">1619 萨尔浒·浑河</h1>
          <span class="seal-badge filled">玩法改编</span>
        </div>

        <div class="topbar-stats">
          <span class="stat-stage" data-el="stage">阶段二·强渡分兵</span>
          <span class="stat-item"><span class="stat-dot ming"></span>先锋 <span class="stat-value" data-el="ming-stat">1000/1000</span></span>
          <span class="stat-item"><span class="stat-dot evac"></span>友军 <span class="stat-value" data-el="half-stat">240/240</span></span>
          <span class="stat-item"><span class="stat-dot jin"></span>八旗 <span class="stat-value" data-el="jin-stat">1160</span></span>
          <span class="stat-item">歼敌 <span class="stat-value" data-el="kills-stat">0</span></span>
          <span class="stat-clock" data-el="clock">00:00</span>
          <span class="stat-fps" data-el="fps">-- FPS</span>
        </div>

        <div class="topbar-controls">
          <div class="tier-group" title="按设备性能实时切换画质与兵力规模">
            <button type="button" class="tier-btn" data-tier="smooth">流畅1200</button>
            <button type="button" class="tier-btn active" data-tier="standard">标准2400</button>
            <button type="button" class="tier-btn" data-tier="ultra">极清</button>
          </div>
          <button type="button" class="hud-btn" data-action="focus-vanguard" title="定位北岸千人先锋台地 [F]">先锋F</button>
          <button type="button" class="hud-btn" data-action="focus-fords" title="定位浑河—苏子河双涉渡口 [G]">渡口G</button>
          <button type="button" class="hud-btn" data-action="focus-camp" title="定位南岸萨尔浒山大营 [B]">大营B</button>
          <button type="button" class="hud-btn" data-action="select-all" title="全选北岸先锋九队 [Ctrl+A]">全选</button>
          <button type="button" class="hud-btn" data-action="inspect" title="切换单兵/单骑高模审视 [V]">审模V</button>
          <button type="button" class="hud-btn" data-action="pause" title="暂停/继续 [Space]">暂停</button>
          <button type="button" class="hud-btn" data-action="restart" title="重开本战局">重开</button>
          <button type="button" class="hud-btn" data-action="mute" title="开关战场音效">音:开</button>
        </div>
      </header>

      <div class="inspect-banner woodblock-panel hidden" data-el="inspect-banner">
        <span class="seal-badge ink">3D 高模审视</span>
        <span data-el="inspect-label">滚轮拉近可检视头盔护耳、绵甲甲片、鸟铳火绳及无马铠辽东战马</span>
        <button type="button" class="hud-btn" data-action="inspect-prev">‹ 上一兵种</button>
        <button type="button" class="hud-btn" data-action="inspect-next">下一兵种 ›</button>
        <button type="button" class="hud-btn" data-action="exit-inspect">返回俯瞰(V)</button>
      </div>

      <aside class="hud-squad-rail" data-el="squad-rail" aria-label="北岸千人先锋编队">
        <div class="rail-header">
          <span>北岸先锋编队</span>
          <span>1–9 · Ctrl+A</span>
        </div>
      </aside>

      <section class="hud-selection-card woodblock-panel" data-el="selection-card" aria-label="选中单位状态">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>
      </section>

      <nav class="hud-command-dock" aria-label="战术指令栏">
        <div class="command-panel woodblock-panel">
          <span class="corner-ornament tl"></span>
          <span class="corner-ornament tr"></span>
          <span class="corner-ornament bl"></span>
          <span class="corner-ornament br"></span>

          <button type="button" class="cmd-btn" data-cmd="HOLD_FORMATION">
            <span class="cmd-hotkey">H</span>
            <span class="cmd-icon">${cmdIconSvg('HOLD_FORMATION')}</span>
            <span class="cmd-label">守阵拒骑</span>
            <span class="cmd-subkey">长枪2.2x·固守</span>
          </button>
          <button type="button" class="cmd-btn" data-cmd="MOVE">
            <span class="cmd-hotkey">M</span>
            <span class="cmd-icon">${cmdIconSvg('MOVE')}</span>
            <span class="cmd-label">指定机动</span>
            <span class="cmd-subkey">右键点/拖阵线</span>
          </button>
          <button type="button" class="cmd-btn" data-cmd="STOP">
            <span class="cmd-hotkey">S</span>
            <span class="cmd-icon">${cmdIconSvg('STOP')}</span>
            <span class="cmd-label">就地止步</span>
            <span class="cmd-subkey">整理散队/开火</span>
          </button>
          <button type="button" class="cmd-btn withdraw-cmd" data-cmd="WITHDRAW">
            <span class="cmd-hotkey">R</span>
            <span class="cmd-icon">${cmdIconSvg('WITHDRAW')}</span>
            <span class="cmd-label">西渡撤避</span>
            <span class="cmd-subkey">沿渡口【改编】</span>
          </button>
        </div>
        <div class="control-hint-bar">
          左键点选/框选 · 右键点移 / 右键拖拽拉阵型线 · WASD平移 · Q/E旋转 · 滚轮缩放
        </div>
      </nav>

      <aside class="hud-report-scroll" data-el="report-scroll" aria-label="军情简报卷轴">
        <div class="scroll-roller"></div>
        <div class="scroll-body">
          <div class="scroll-header">
            <span class="scroll-title">浑河军情卷轴 (<span data-el="report-count">0</span>)</span>
            <button type="button" class="scroll-toggle" data-action="toggle-scroll">收卷</button>
          </div>
          <div class="report-list" data-el="report-list"></div>
        </div>
        <div class="scroll-roller"></div>
      </aside>

      <section class="hud-minimap-panel woodblock-panel" aria-label="浑河—苏子河舆图">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>
        <div class="minimap-head">
          <span class="minimap-title">萨尔浒—界藩舆图</span>
          <span>360m · 北↑</span>
        </div>
        <div class="minimap-canvas-wrap">
          <canvas class="minimap-canvas" width="220" height="220" data-el="minimap"></canvas>
          <span class="minimap-compass">北</span>
        </div>
        <div class="minimap-legend">
          <span class="legend-item"><span class="legend-swatch ming"></span>先锋</span>
          <span class="legend-item"><span class="legend-swatch ally"></span>友军</span>
          <span class="legend-item"><span class="legend-swatch jin"></span>八旗</span>
          <span class="legend-item"><span class="legend-swatch path"></span>渡口/退路</span>
        </div>
      </section>

      <div class="hud-outcome-overlay hidden" data-el="outcome-overlay">
        <div class="outcome-modal woodblock-panel" data-el="outcome-modal"></div>
      </div>
    `;

    this.elStage = this.q('[data-el="stage"]');
    this.elMingStat = this.q('[data-el="ming-stat"]');
    this.elHalfStat = this.q('[data-el="half-stat"]');
    this.elJinStat = this.q('[data-el="jin-stat"]');
    this.elKillsStat = this.q('[data-el="kills-stat"]');
    this.elClock = this.q('[data-el="clock"]');
    this.elFps = this.q('[data-el="fps"]');
    this.elTierSmoothBtn = this.q<HTMLButtonElement>('[data-tier="smooth"]');
    this.elTierStandardBtn = this.q<HTMLButtonElement>('[data-tier="standard"]');
    this.elTierUltraBtn = this.q<HTMLButtonElement>('[data-tier="ultra"]');
    this.elPauseBtn = this.q<HTMLButtonElement>('[data-action="pause"]');
    this.elMuteBtn = this.q<HTMLButtonElement>('[data-action="mute"]');
    this.elInspectBtn = this.q<HTMLButtonElement>('[data-action="inspect"]');
    this.elInspectBanner = this.q('[data-el="inspect-banner"]');
    this.elInspectLabel = this.q('[data-el="inspect-label"]');
    this.elSquadRail = this.q('[data-el="squad-rail"]');
    this.elSelectionCard = this.q('[data-el="selection-card"]');
    this.elReportScroll = this.q('[data-el="report-scroll"]');
    this.elReportList = this.q('[data-el="report-list"]');
    this.elReportCount = this.q('[data-el="report-count"]');
    this.elMinimapCanvas = this.q<HTMLCanvasElement>('[data-el="minimap"]');
    const ctx = this.elMinimapCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for minimap.');
    this.minimapCtx = ctx;
    this.minimapBaseCanvas = this.bakeMinimapTerrainBase(220);

    this.elOutcomeOverlay = this.q('[data-el="outcome-overlay"]');
    this.elOutcomeModal = this.q('[data-el="outcome-modal"]');

    this.cmdButtons = {
      HOLD_FORMATION: this.q<HTMLButtonElement>('[data-cmd="HOLD_FORMATION"]'),
      MOVE: this.q<HTMLButtonElement>('[data-cmd="MOVE"]'),
      STOP: this.q<HTMLButtonElement>('[data-cmd="STOP"]'),
      WITHDRAW: this.q<HTMLButtonElement>('[data-cmd="WITHDRAW"]'),
    };

    this.bindEvents();
  }

  private q<T extends Element = HTMLElement>(selector: string): T {
    const node = this.root.querySelector(selector);
    if (!node) throw new Error(`Missing HUD node: ${selector}`);
    return node as T;
  }

  /** 一次性预烘焙 360×360 浑河—苏子河—萨尔浒山—吉林崖舆图底图 */
  private bakeMinimapTerrainBase(size: number): HTMLCanvasElement {
    const base = document.createElement('canvas');
    base.width = size;
    base.height = size;
    const ctx = base.getContext('2d');
    if (!ctx) return base;

    const img = ctx.createImageData(size, size);
    const data = img.data;
    const stepWorld = WORLD.size / size;

    for (let py = 0; py < size; py++) {
      const wz = (py + 0.5) * stepWorld - WORLD.half;
      for (let px = 0; px < size; px++) {
        const wx = (px + 0.5) * stepWorld - WORLD.half;
        const idx = (py * size + px) * 4;
        const signedRiver = sampleRiverSignedDist(wx, wz);

        let r = 216;
        let g = 201;
        let b = 172;

        if (signedRiver < 0) {
          if (isInRiverFord(wx, wz)) {
            r = 168;
            g = 152;
            b = 122;
          } else {
            const edgeIce = signedRiver > -2.6 ? 0.25 : 0;
            r = 80 + edgeIce * 110;
            g = 114 + edgeIce * 96;
            b = 136 + edgeIce * 80;
          }
        } else {
          const h = sampleTerrainHeight(wx, wz);
          const hx = sampleTerrainHeight(wx + 2.4, wz) - sampleTerrainHeight(wx - 2.4, wz);
          const hz = sampleTerrainHeight(wx, wz + 2.4) - sampleTerrainHeight(wx, wz - 2.4);
          const shade = Math.max(-22, Math.min(22, (-hx - hz) * 2.1));
          const snow = sampleSnowMask(wx, wz);
          const elevTone = Math.max(-12, Math.min(18, h * 0.45));

          r = 214 - snow * 18 + shade + elevTone;
          g = 199 - snow * 6 + shade + elevTone;
          b = 168 + snow * 44 + shade + elevTone * 0.7;

          const bankGlow = signedRiver < 1.8 ? 0.85 : 1.0;
          r *= bankGlow;
          g *= bankGlow;
          b *= bankGlow;
        }

        data[idx] = Math.max(0, Math.min(255, r));
        data[idx + 1] = Math.max(0, Math.min(255, g));
        data[idx + 2] = Math.max(0, Math.min(255, b));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // 1. 撤离路线虚线与西南撤避域【玩法改编】
    ctx.save();
    ctx.strokeStyle = 'rgba(184, 134, 46, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    WORLD.withdrawalWaypoints.forEach((wp, i) => {
      const p = worldToMinimapPx(wp.x, wp.z, size);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    const evacP = worldToMinimapPx(WORLD.evacZone.x, WORLD.evacZone.z, size);
    ctx.lineTo(evacP.x, evacP.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const evacR = (WORLD.evacZone.radius / WORLD.size) * size;
    ctx.fillStyle = 'rgba(200, 146, 50, 0.2)';
    ctx.beginPath();
    ctx.arc(evacP.x, evacP.y, evacR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(155, 110, 32, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 2. 南岸萨尔浒山大营木栅轮廓
    const campP = worldToMinimapPx(WORLD.campCenter.x, WORLD.campCenter.z, size);
    const campR = (WORLD.campRadius / WORLD.size) * size;
    ctx.fillStyle = 'rgba(157, 43, 34, 0.08)';
    ctx.beginPath();
    ctx.arc(campP.x, campP.y, campR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5a3f28';
    ctx.lineWidth = 2;
    for (const arc of WORLD.palisadeArcs) {
      const rPx = (arc.radius / WORLD.size) * size;
      ctx.beginPath();
      ctx.arc(campP.x, campP.y, rPx, arc.startAngle, arc.endAngle);
      ctx.stroke();
    }

    // 3. 河西滞留重型车营标识
    const wagonP = worldToMinimapPx(
      WORLD.strandedWagonsCenter.x,
      WORLD.strandedWagonsCenter.z,
      size,
    );
    ctx.fillStyle = 'rgba(104, 76, 46, 0.85)';
    for (let r = -1; r <= 1; r++) {
      for (let c = -1; c <= 1; c++) {
        ctx.fillRect(wagonP.x + c * 4 - 1.2, wagonP.y + r * 3.2 - 1, 2.4, 2);
      }
    }

    // 4. 东北界藩吉林崖要塞轮廓
    const jilinP = worldToMinimapPx(
      WORLD.jilinCliffCenter.x,
      WORLD.jilinCliffCenter.z,
      size,
    );
    ctx.strokeStyle = 'rgba(42, 62, 88, 0.78)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(jilinP.x, jilinP.y, 13, 0, Math.PI * 2);
    ctx.stroke();

    // 5. 古舆图墨字地名标注
    ctx.font = 'bold 9px "PingFang SC", "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(44, 34, 24, 0.88)';
    ctx.fillText('萨尔浒营', Math.max(4, campP.x - 18), Math.min(size - 6, campP.y + campR + 9));
    ctx.fillText('滞留车营', Math.max(4, wagonP.x - 18), wagonP.y - 9);
    ctx.fillText('吉林崖', Math.min(size - 32, jilinP.x - 14), jilinP.y - 15);
    const nFordP = worldToMinimapPx(0, WORLD.northFordZ, size);
    const sFordP = worldToMinimapPx(0, WORLD.southFordZ, size);
    ctx.fillStyle = 'rgba(72, 56, 36, 0.88)';
    ctx.fillText('北浅滩', nFordP.x - 14, nFordP.y - 4);
    ctx.fillText('南浅滩', sFordP.x - 14, sFordP.y + 9);
    ctx.restore();

    return base;
  }

  private bindEvents(): void {
    this.elTierSmoothBtn.addEventListener('click', () => this.callbacks.onSetTier('smooth'));
    this.elTierStandardBtn.addEventListener('click', () => this.callbacks.onSetTier('standard'));
    this.elTierUltraBtn.addEventListener('click', () => this.callbacks.onSetTier('ultra'));

    this.q('[data-action="focus-vanguard"]').addEventListener('click', () => {
      this.callbacks.onFocusVanguard();
    });
    this.q('[data-action="focus-fords"]').addEventListener('click', () => {
      this.callbacks.onFocusFords();
    });
    this.q('[data-action="focus-camp"]').addEventListener('click', () => {
      this.callbacks.onFocusCamp();
    });
    this.q('[data-action="select-all"]').addEventListener('click', () => {
      this.callbacks.onSelectAllVanguard();
    });
    this.elPauseBtn.addEventListener('click', () => this.callbacks.onTogglePause());
    this.q('[data-action="restart"]').addEventListener('click', () => this.callbacks.onRestart());
    this.elMuteBtn.addEventListener('click', () => this.callbacks.onToggleMute());
    this.elInspectBtn.addEventListener('click', () => this.callbacks.onToggleInspect());
    this.q('[data-action="inspect-prev"]').addEventListener('click', () => {
      this.callbacks.onCycleInspectUnit(-1);
    });
    this.q('[data-action="inspect-next"]').addEventListener('click', () => {
      this.callbacks.onCycleInspectUnit(1);
    });
    this.q('[data-action="exit-inspect"]').addEventListener('click', () => {
      this.callbacks.onToggleInspect();
    });

    (Object.keys(this.cmdButtons) as SquadCommand[]).forEach((cmd) => {
      this.cmdButtons[cmd].addEventListener('click', () => this.callbacks.onCommand(cmd));
    });

    const toggleScrollBtn = this.q<HTMLButtonElement>('[data-action="toggle-scroll"]');
    toggleScrollBtn.addEventListener('click', () => {
      const collapsed = this.elReportScroll.classList.toggle('collapsed');
      toggleScrollBtn.textContent = collapsed ? '展卷' : '收卷';
    });

    const navFromPointer = (ev: PointerEvent) => {
      const rect = this.elMinimapCanvas.getBoundingClientRect();
      const mx = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * this.elMinimapCanvas.width;
      const my = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * this.elMinimapCanvas.height;
      const w = minimapPxToWorld(mx, my, this.elMinimapCanvas.width);
      this.callbacks.onMinimapNavigate(w.x, w.z);
    };
    this.elMinimapCanvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      this.draggingMinimap = true;
      this.elMinimapCanvas.setPointerCapture(ev.pointerId);
      navFromPointer(ev);
    });
    this.elMinimapCanvas.addEventListener('pointermove', (ev) => {
      if (this.draggingMinimap) navFromPointer(ev);
    });
    this.elMinimapCanvas.addEventListener('pointerup', (ev) => {
      if (this.draggingMinimap) {
        this.draggingMinimap = false;
        this.elMinimapCanvas.releasePointerCapture(ev.pointerId);
      }
    });
  }

  public setMutedState(muted: boolean): void {
    this.elMuteBtn.textContent = muted ? '音:关' : '音:开';
    this.elMuteBtn.classList.toggle('active', muted);
  }

  public setInspectState(active: boolean, unitType?: UnitType): void {
    this.elInspectBtn.classList.toggle('active', active);
    this.elInspectBanner.classList.toggle('hidden', !active);
    if (active && unitType) {
      const lore = UNIT_LORE_LABELS[unitType];
      this.elInspectLabel.textContent = `${lore.name} ${lore.evidenceTag} · ${lore.note}`;
    }
  }

  public resetVisualCaches(): void {
    this.renderedReportIds.clear();
    this.elReportList.innerHTML = '';
    this.squadCardEls.clear();
    const header = this.elSquadRail.querySelector('.rail-header');
    this.elSquadRail.innerHTML = '';
    if (header) this.elSquadRail.appendChild(header);
    this.lastOutcome = 'ONGOING';
    this.lastOutcomeRendered = '';
    this.lastSelectionSig = '';
    this.lastReportCount = -1;
    this.lastHudUpdateMs = -1000;
    this.elOutcomeOverlay.classList.add('hidden');
  }

  public update(
    state: SimulationState,
    camera: THREE.PerspectiveCamera,
    perfInfo: HudPerfInfo,
    force = false,
  ): void {
    const selectedSquads = state.squads.filter((s) => s.selected);
    const selSig = selectedSquads
      .map((s) => `${s.id}:${s.command}:${s.orderState}:${s.aliveCount}`)
      .join('|');
    const now = performance.now();

    const urgentChange =
      force ||
      selSig !== this.lastSelectionSig ||
      state.reports.length !== this.lastReportCount ||
      state.outcome !== this.lastOutcomeRendered ||
      state.paused !== this.lastPausedRendered ||
      perfInfo.tier !== this.lastTierRendered;

    if (!urgentChange && now - this.lastHudUpdateMs < 100) {
      return;
    }

    this.lastHudUpdateMs = now;
    this.lastSelectionSig = selSig;
    this.lastReportCount = state.reports.length;
    this.lastOutcomeRendered = state.outcome;
    this.lastPausedRendered = state.paused;
    this.lastTierRendered = perfInfo.tier;

    // 1. 顶部指标 & 性能档位
    this.elStage.textContent = getStageLabel(state);
    this.elMingStat.textContent = `${state.mingAlive}/${state.mingInitial}`;
    this.elHalfStat.textContent = `${state.halfCrossingAlive}/${state.halfCrossingInitial}`;
    this.elJinStat.textContent = `${state.jinAlive}`;
    this.elKillsStat.textContent = `${state.jinKills}`;
    this.elClock.textContent = formatClock(state.timeSec);
    this.elFps.textContent = perfInfo.fps > 0 ? `${Math.round(perfInfo.fps)} FPS` : '-- FPS';

    this.elTierSmoothBtn.classList.toggle('active', perfInfo.tier === 'smooth');
    this.elTierStandardBtn.classList.toggle('active', perfInfo.tier === 'standard');
    this.elTierUltraBtn.classList.toggle('active', perfInfo.tier === 'ultra');

    this.elPauseBtn.textContent = state.paused ? '继续' : '暂停';
    this.elPauseBtn.classList.toggle('active', state.paused);

    // 2. 左侧玩家可指挥北岸先锋 9 队列表
    const playerSquads = state.squads.filter(
      (s) => s.faction === 'ming' && s.isVanguardPlayer,
    );
    this.updateSquadRail(playerSquads);

    // 3. 选中单位卡 + 命令栏状态
    this.updateSelectionCard(state.squads);
    this.updateCommandDock(state.squads);

    // 4. 战报卷轴
    this.updateReports(state);

    // 5. 小地图
    this.drawMinimap(state, camera);

    // 6. 结算弹窗
    if (state.outcome !== this.lastOutcome) {
      this.lastOutcome = state.outcome;
      this.renderOutcomeModal(state);
    }
  }

  private updateSquadRail(playerSquads: SquadSnapshot[]): void {
    playerSquads.forEach((sq, idx) => {
      let btn = this.squadCardEls.get(sq.id);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'squad-mini-card';
        btn.innerHTML = `
          <div class="mini-icon">${unitEmblemSvg(sq.unitType)}</div>
          <div class="mini-meta">
            <div class="mini-name"></div>
            <div class="mini-sub">
              <span class="mini-count"></span>
              <span class="ford-badge hidden">涉渡</span>
            </div>
          </div>
          <div class="mini-right">
            <span class="order-pill"></span>
          </div>
        `;
        btn.addEventListener('click', (ev) => {
          this.callbacks.onSelectSquad(sq.id, ev.shiftKey);
        });
        this.squadCardEls.set(sq.id, btn);
        this.elSquadRail.appendChild(btn);
      }

      const wiped = sq.aliveCount <= 0 && !sq.evacuated;
      btn.classList.toggle('selected', sq.selected);
      btn.classList.toggle('evacuated', sq.evacuated);
      btn.classList.toggle('routed', sq.orderState === 'ROUTED' && !wiped && !sq.evacuated);
      btn.classList.toggle('wiped', wiped);

      const lore = UNIT_LORE_LABELS[sq.unitType];
      const nameEl = btn.querySelector('.mini-name') as HTMLElement;
      const countEl = btn.querySelector('.mini-count') as HTMLElement;
      const fordEl = btn.querySelector('.ford-badge') as HTMLElement;
      const pillEl = btn.querySelector('.order-pill') as HTMLElement;

      nameEl.textContent = `${idx + 1}. ${lore.shortName}`;
      countEl.textContent = sq.evacuated
        ? '已避出'
        : `${sq.aliveCount}/${sq.initialCount}`;
      fordEl.classList.toggle('hidden', !sq.inFord || wiped);

      if (sq.evacuated) {
        pillEl.className = 'order-pill EVAC';
        pillEl.textContent = '避出';
      } else if (wiped) {
        pillEl.className = 'order-pill ROUTED';
        pillEl.textContent = '力竭';
      } else {
        pillEl.className = `order-pill ${sq.orderState}`;
        pillEl.textContent = sq.inCamp ? '守营' : ORDER_TEXT[sq.orderState];
      }
    });
  }

  private updateSelectionCard(squads: SquadSnapshot[]): void {
    const selected = squads.filter((s) => s.selected);
    if (selected.length === 0) {
      this.elSelectionCard.innerHTML = `
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>
        <div class="sel-empty">
          未选中编队。<br />
          <strong>左键</strong>点选或拖框选北岸先锋，按 <strong>1–9</strong> / <strong>Ctrl+A</strong> 也可快选。<br />
          选中后 <strong>右键</strong>点地或<strong>拖拽拉阵型线</strong>即可机动。
        </div>
      `;
      return;
    }

    const primary = selected[0];
    const lore = UNIT_LORE_LABELS[primary.unitType];
    const totalAlive = selected.reduce((sum, s) => sum + s.aliveCount, 0);
    const totalInit = selected.reduce((sum, s) => sum + s.initialCount, 0);
    const avgMorale = Math.round(
      selected.reduce((sum, s) => sum + s.morale, 0) / selected.length,
    );

    const litCount =
      primary.orderState === 'STEADY'
        ? 3
        : primary.orderState === 'SHAKEN'
          ? 2
          : primary.orderState === 'WAVERING'
            ? 1
            : 0;
    const segClass =
      primary.orderState === 'STEADY'
        ? 'lit-steady'
        : primary.orderState === 'SHAKEN'
          ? 'lit-shaken'
          : primary.orderState === 'WAVERING'
            ? 'lit-wavering'
            : 'lit-routed';

    const showReload = primary.unitType === 'ming_matchlock';
    const reloadPct = Math.round(primary.volleyReady * 100);

    const statusTags: string[] = [];
    if (selected.length === 1) statusTags.push(COMMAND_TEXT[primary.command]);
    if (primary.inFord) statusTags.push('涉渡浅滩');
    if (primary.inForest) statusTags.push('林木遮蔽');
    if (primary.isCavalry) statusTags.push('无铠轻战骑');
    if (primary.evacuated) statusTags.push('局部避出');

    this.elSelectionCard.innerHTML = `
      <span class="corner-ornament tl"></span>
      <span class="corner-ornament tr"></span>
      <span class="corner-ornament bl"></span>
      <span class="corner-ornament br"></span>

      <div class="sel-header">
        <div class="sel-emblem ${primary.faction === 'laterjin' ? 'jin' : ''}">
          ${unitEmblemSvg(primary.unitType)}
        </div>
        <div class="sel-titles">
          <div class="sel-name-row">
            <span class="sel-name">${selected.length > 1 ? `协同 ${selected.length} 营` : primary.name}</span>
            <span class="sel-strength">${totalAlive}/${totalInit}</span>
          </div>
          <div class="sel-tags-row">
            <span class="sel-layer-tag">${lore.evidenceTag}</span>
            ${statusTags.map((t) => `<span class="ford-badge">${t}</span>`).join('')}
          </div>
        </div>
      </div>

      <div class="sel-divider"></div>

      <div>
        <div class="order-block-label">
          <span>军心秩序 · ${avgMorale}%</span>
          <span class="order-state-text ${primary.orderState}">${ORDER_TEXT[primary.orderState]}</span>
        </div>
        <div class="order-segments">
          <div class="order-seg ${litCount >= 1 ? segClass : ''}"></div>
          <div class="order-seg ${litCount >= 2 ? segClass : ''}"></div>
          <div class="order-seg ${litCount >= 3 ? segClass : ''}"></div>
        </div>
        <div class="order-caption">${lore.role}</div>
      </div>

      ${
        showReload
          ? `
        <div class="reload-section">
          <div class="reload-head">
            <span>火绳鸟铳装填</span>
            <span>${reloadPct >= 99 ? '齐射就绪' : `${reloadPct}%`}</span>
          </div>
          <div class="reload-track">
            <div class="reload-fill ${reloadPct >= 99 ? 'ready' : ''}" style="width: ${reloadPct}%"></div>
          </div>
        </div>
      `
          : ''
      }

      ${
        selected.length > 1
          ? `<div class="sel-multi-note">已协同框选 ${selected.length} 支先锋分队，右键拖拽可一字排开阵线</div>`
          : ''
      }
    `;
  }

  private updateCommandDock(squads: SquadSnapshot[]): void {
    const selectedMing = squads.filter(
      (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
    );
    const hasSelection = selectedMing.length > 0;
    const activeCmd =
      hasSelection && selectedMing.every((s) => s.command === selectedMing[0].command)
        ? selectedMing[0].command
        : null;

    (Object.keys(this.cmdButtons) as SquadCommand[]).forEach((cmd) => {
      const btn = this.cmdButtons[cmd];
      btn.disabled = !hasSelection;
      btn.classList.toggle('active', hasSelection && activeCmd === cmd);
    });
  }

  private updateReports(state: SimulationState): void {
    this.elReportCount.textContent = `${state.reports.length}`;
    for (const rep of state.reports) {
      if (this.renderedReportIds.has(rep.id)) continue;
      this.renderedReportIds.add(rep.id);
      const item = document.createElement('div');
      item.className = `report-item${rep.urgent ? ' urgent' : ''}`;
      item.innerHTML = `
        <div class="report-head">
          <span class="seal-badge ${rep.urgent ? 'filled' : ''}">${rep.tag}</span>
          <span class="report-time">${formatClock(rep.timeSec)}</span>
        </div>
        <div class="report-title">${rep.title}</div>
        <div class="report-body">${rep.body}</div>
      `;
      this.elReportList.prepend(item);
    }
  }

  private drawMinimap(state: SimulationState, camera: THREE.PerspectiveCamera): void {
    const ctx = this.minimapCtx;
    const size = this.elMinimapCanvas.width;
    ctx.drawImage(this.minimapBaseCanvas, 0, 0);

    // 1. 阶段四/五入夜暗色调与萨尔浒火光脉冲
    if (state.nightTorchIntensity > 0.05) {
      ctx.fillStyle = `rgba(18, 24, 38, ${state.nightTorchIntensity * 0.36})`;
      ctx.fillRect(0, 0, size, size);
      const campP = worldToMinimapPx(WORLD.campCenter.x, WORLD.campCenter.z, size);
      ctx.fillStyle = `rgba(255, 110, 32, ${state.nightTorchIntensity * 0.55})`;
      ctx.beginPath();
      ctx.arc(campP.x, campP.y, 12, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. 先画非选中队伍目标线
    for (const sq of state.squads) {
      if (sq.aliveCount <= 0 || sq.evacuated) continue;
      if (sq.faction === 'ming' && sq.selected) {
        const p = worldToMinimapPx(sq.centerX, sq.centerZ, size);
        const t = worldToMinimapPx(sq.targetX, sq.targetZ, size);
        ctx.strokeStyle = 'rgba(218, 174, 72, 0.9)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 3. 各营实点（北岸玩家先锋=深朱方标，半渡/南岸明军=琥珀方标，后金八旗=靛青三角）
    for (const sq of state.squads) {
      if (sq.aliveCount <= 0 || sq.evacuated) continue;
      const p = worldToMinimapPx(sq.centerX, sq.centerZ, size);
      const rad = Math.max(3, Math.min(6.2, 2.6 + Math.sqrt(sq.aliveCount) * 0.24));

      if (sq.faction === 'ming') {
        if (sq.selected) {
          ctx.strokeStyle = '#f2c968';
          ctx.lineWidth = 2;
          ctx.strokeRect(p.x - rad - 2, p.y - rad - 2, (rad + 2) * 2, (rad + 2) * 2);
        }
        ctx.fillStyle = sq.isVanguardPlayer ? '#9d2b22' : '#c58a34';
        ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
        ctx.strokeStyle = '#f5eedf';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
      } else {
        const a = sq.facing;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(a);
        ctx.fillStyle = sq.unitType === 'laterjin_heavy_melee' ? '#142642' : '#1e3a5f';
        ctx.beginPath();
        ctx.moveTo(0, rad + 1.5);
        ctx.lineTo(-rad, -rad);
        ctx.lineTo(rad, -rad);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#d9e3ec';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. 摄像机视域框
    const corners: [number, number][] = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ];
    const pts: { x: number; y: number }[] = [];
    for (const [nx, ny] of corners) {
      this.tmpNdc.set(nx, ny);
      this.tmpRay.setFromCamera(this.tmpNdc, camera);
      const hit = this.tmpRay.ray.intersectPlane(this.rayGroundPlane, this.tmpHit);
      if (hit) {
        const clampedX = Math.max(-WORLD.half, Math.min(WORLD.half, hit.x));
        const clampedZ = Math.max(-WORLD.half, Math.min(WORLD.half, hit.z));
        pts.push(worldToMinimapPx(clampedX, clampedZ, size));
      }
    }
    if (pts.length === 4) {
      ctx.strokeStyle = 'rgba(42, 33, 24, 0.86)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();
      ctx.stroke();
    }
  }

  private renderOutcomeModal(state: SimulationState): void {
    if (state.outcome === 'ONGOING') {
      this.elOutcomeOverlay.classList.add('hidden');
      return;
    }

    const copy = OUTCOME_COPY[state.outcome];
    const isPartial = state.outcome === 'EVACUATED_PARTIAL';

    this.elOutcomeModal.innerHTML = `
      <span class="corner-ornament tl"></span>
      <span class="corner-ornament tr"></span>
      <span class="corner-ornament bl"></span>
      <span class="corner-ornament br"></span>

      <div class="outcome-eyebrow">
        <span class="seal-badge ${isPartial ? 'gold' : 'filled'}">${copy.badge}</span>
      </div>

      <h2 class="outcome-title ${isPartial ? 'partial' : 'overrun'}">${copy.title}</h2>

      <div class="outcome-history-note">${copy.historicalNote}</div>

      <p class="outcome-desc">${copy.body}</p>

      <div class="outcome-summary-grid">
        <div class="outcome-metric">
          <div class="outcome-metric-label">先锋鏖战时长</div>
          <div class="outcome-metric-val">${formatClock(state.timeSec)}</div>
        </div>
        <div class="outcome-metric">
          <div class="outcome-metric-label">北岸先锋余部</div>
          <div class="outcome-metric-val">${state.mingAlive}/${state.mingInitial}</div>
        </div>
        <div class="outcome-metric">
          <div class="outcome-metric-label">累计歼灭八旗</div>
          <div class="outcome-metric-val">${state.jinKills}</div>
        </div>
      </div>

      <div class="outcome-actions">
        <button type="button" class="outcome-restart-btn" data-el="outcome-restart">再战浑河</button>
      </div>
    `;

    this.elOutcomeOverlay.classList.remove('hidden');
    this.q('[data-el="outcome-restart"]').addEventListener('click', () => {
      this.callbacks.onRestart();
    });
  }
}
