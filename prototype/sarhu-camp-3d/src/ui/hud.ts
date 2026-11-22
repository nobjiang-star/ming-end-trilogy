import {
  WORLD,
  isInForestZone,
  sampleTerrainHeight,
  type BattleOutcome,
  type DispatchReport,
  type OrderState,
  type SimulationState,
  type SquadCommand,
  type SquadSnapshot,
  type UnitType,
} from '../shared/contracts';

export interface HudCallbacks {
  onCommand: (cmd: SquadCommand) => void;
  onSelectSquad: (id: string, additive: boolean) => void;
  onMinimapNavigate: (worldX: number, worldZ: number) => void;
  onTogglePause: () => void;
  onReset: () => void;
  onToggleMute: () => void;
  onToggleInspectMode: () => void;
  onFocusCamp: () => void;
  onFocusWithdraw: () => void;
}

export interface MinimapCameraHint {
  x: number;
  z: number;
  viewWidth?: number;
  viewHeight?: number;
  yaw?: number;
}

interface SquadCardRefs {
  button: HTMLButtonElement;
  countEl: HTMLElement;
  orderEl: HTMLElement;
  cmdEl: HTMLElement;
}

// ============================================================================
// 原创明代刻本风矢量图标（纯几何线条，零外部素材与皮肤依赖）
// ============================================================================

const SVG_SPEAR = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <line x1="7" y1="27" x2="22" y2="9" />
  <path d="M22 9 L27 4 L25 11 L21 10 Z" fill="currentColor" />
  <line x1="12" y1="28" x2="26" y2="12" opacity="0.55" />
  <path d="M26 12 L29 8 L27.5 13.5 Z" fill="currentColor" opacity="0.55" />
  <path d="M18 13 L15 12" />
</svg>`;

const SVG_MATCHLOCK = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M4 21 L12 19 L27 14" />
  <path d="M4 21 L6 24 L13 21" fill="currentColor" opacity="0.25" />
  <path d="M13 18 L15 15 L17 16" />
  <circle cx="27.5" cy="11" r="2.2" fill="currentColor" opacity="0.25" stroke="none" />
  <path d="M25.5 11 C25.5 8.5, 29 8.5, 29.5 6.5" stroke-width="1.5" opacity="0.7" />
</svg>`;

const SVG_ARCHER = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M11 6 C21 9, 21 23, 11 26" />
  <line x1="11" y1="6" x2="11" y2="26" stroke-width="1.3" opacity="0.65" />
  <line x1="7" y1="16" x2="26" y2="16" />
  <path d="M23 13.5 L27 16 L23 18.5" />
</svg>`;

const SVG_CMD_MOVE = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">
  <path d="M6 9 L13 16 L6 23" />
  <path d="M13 9 L20 16 L13 23" />
  <path d="M20 9 L27 16 L20 23" />
</svg>`;

const SVG_CMD_STOP = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <polygon points="11,5 21,5 27,11 27,21 21,27 11,27 5,21 5,11" fill="currentColor" fill-opacity="0.1" />
  <rect x="12" y="12" width="8" height="8" fill="currentColor" />
</svg>`;

const SVG_CMD_HOLD = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <line x1="8" y1="25" x2="8" y2="8" />
  <path d="M8 6 L10 10 L6 10 Z" fill="currentColor" />
  <line x1="16" y1="25" x2="16" y2="8" />
  <path d="M16 6 L18 10 L14 10 Z" fill="currentColor" />
  <line x1="24" y1="25" x2="24" y2="8" />
  <path d="M24 6 L26 10 L22 10 Z" fill="currentColor" />
  <line x1="5" y1="22" x2="27" y2="22" stroke-width="2.4" />
</svg>`;

const SVG_CMD_WITHDRAW = `
<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <line x1="7" y1="7" x2="7" y2="25" stroke-width="2.5" />
  <path d="M25 24 L25 14 C25 11.5, 23 10, 20.5 10 L12 10" />
  <path d="M15.5 6.5 L11.5 10 L15.5 13.5" />
</svg>`;

function getUnitIcon(unitType: UnitType): string {
  switch (unitType) {
    case 'ming_spearman':
      return SVG_SPEAR;
    case 'ming_matchlock':
      return SVG_MATCHLOCK;
    case 'laterjin_archer':
      return SVG_ARCHER;
  }
}

function getUnitLayerText(unitType: UnitType): string {
  switch (unitType) {
    case 'ming_spearman':
      return '【合理复原】明军长兵（长枪近战）';
    case 'ming_matchlock':
      return '【合理复原】明军火绳枪（齐射烟雾）';
    case 'laterjin_archer':
      return '【合理复原】后金弓箭兼近战';
  }
}

function getOrderShort(order: OrderState): string {
  switch (order) {
    case 'STEADY':
      return '稳';
    case 'SHAKEN':
      return '摇';
    case 'WAVERING':
      return '危';
    case 'ROUTED':
      return '溃';
  }
}

function getOrderLabel(order: OrderState): string {
  switch (order) {
    case 'STEADY':
      return '秩序稳定';
    case 'SHAKEN':
      return '阵脚动摇';
    case 'WAVERING':
      return '濒临溃散';
    case 'ROUTED':
      return '队形溃散';
  }
}

function getCommandLabel(cmd: SquadCommand): string {
  switch (cmd) {
    case 'HOLD_FORMATION':
      return '保持编队 · 守阵';
    case 'MOVE':
      return '整队行进';
    case 'STOP':
      return '原地驻止';
    case 'WITHDRAW':
      return '沿通路撤离';
  }
}

function getCommandShort(cmd: SquadCommand): string {
  switch (cmd) {
    case 'HOLD_FORMATION':
      return '守阵';
    case 'MOVE':
      return '行进';
    case 'STOP':
      return '驻止';
    case 'WITHDRAW':
      return '撤离';
  }
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function cornersHtml(): string {
  return `
    <span class="corner-ornament tl" aria-hidden="true"></span>
    <span class="corner-ornament tr" aria-hidden="true"></span>
    <span class="corner-ornament bl" aria-hidden="true"></span>
    <span class="corner-ornament br" aria-hidden="true"></span>
  `;
}

/**
 * 1619 萨尔浒山留营受攻 · 原创明代刻本 / 舆图 / 宣纸 HUD 控制器
 */
export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;

  // 顶部态势与按钮引用
  private mingStatEl!: HTMLElement;
  private evacStatEl!: HTMLElement;
  private jinStatEl!: HTMLElement;
  private clockStatEl!: HTMLElement;
  private inspectBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private pauseBtn!: HTMLButtonElement;
  private inspectBannerEl!: HTMLElement;

  // 左侧快捷编队列表
  private squadListEl!: HTMLElement;
  private readonly squadCardRefs = new Map<string, SquadCardRefs>();

  // 左下选中编队详情卡
  private selContentEl!: HTMLElement;
  private selEmptyEl!: HTMLElement;
  private selEmblemEl!: HTMLElement;
  private selNameEl!: HTMLElement;
  private selStrengthEl!: HTMLElement;
  private selLayerEl!: HTMLElement;
  private selTagsEl!: HTMLElement;
  private selOrderTextEl!: HTMLElement;
  private selSegs: HTMLElement[] = [];
  private selReloadBoxEl!: HTMLElement;
  private selReloadStatusEl!: HTMLElement;
  private selReloadFillEl!: HTMLElement;
  private selMultiNoteEl!: HTMLElement;
  private lastPrimaryUnitType: UnitType | null = null;

  // 底部命令按钮
  private cmdButtons = new Map<SquadCommand, HTMLButtonElement>();

  // 右上宣纸卷轴战报槽
  private reportScrollEl!: HTMLElement;
  private reportListEl!: HTMLElement;
  private reportToggleBtn!: HTMLButtonElement;
  private renderedReportIds = new Set<string>();

  // 右下动态舆图小地图
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private terrainLayerCanvas!: HTMLCanvasElement;
  private readonly minimapRes = 240;
  private isDraggingMinimap = false;

  // 战局结算遮罩
  private outcomeOverlayEl!: HTMLElement;
  private outcomeTitleEl!: HTMLElement;
  private outcomeBadgeEl!: HTMLElement;
  private outcomeHistoryNoteEl!: HTMLElement;
  private outcomeDescEl!: HTMLElement;
  private outcomeEvacValEl!: HTMLElement;
  private outcomeSquadValEl!: HTMLElement;
  private outcomeTimeValEl!: HTMLElement;
  private lastOutcome: BattleOutcome = 'ONGOING';

  // 状态缓存
  private muted = false;
  private inspectMode = false;
  private paused = false;

  private readonly handleWindowPointerMove = (e: PointerEvent): void => {
    if (!this.isDraggingMinimap) return;
    this.navigateMinimapFromPointer(e);
  };

  private readonly handleWindowPointerUp = (): void => {
    this.isDraggingMinimap = false;
  };

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.buildDom();
    this.terrainLayerCanvas = this.prerenderYutuTerrain();
    this.bindEvents();
  }

  // =========================================================================
  // 公共控制接口
  // =========================================================================

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.muteBtn.textContent = muted ? '音效：关' : '音效：开';
    this.muteBtn.classList.toggle('active', muted);
    this.muteBtn.setAttribute('aria-pressed', String(muted));
  }

  public setInspectMode(active: boolean): void {
    this.inspectMode = active;
    this.inspectBtn.classList.toggle('active', active);
    this.inspectBtn.textContent = active ? '退出审模' : '审模特写视角';
    this.inspectBtn.setAttribute('aria-pressed', String(active));
    this.inspectBannerEl.classList.toggle('hidden', !active);
  }

  public update(state: SimulationState, camera?: MinimapCameraHint): void {
    this.updateTopbar(state);
    this.updateSquadRail(state);
    this.updateSelectionCard(state);
    this.updateCommandBar(state);
    this.updateReports(state.reports);
    this.drawMinimap(state, camera);
    this.updateOutcomeOverlay(state);
  }

  public dispose(): void {
    window.removeEventListener('pointermove', this.handleWindowPointerMove);
    window.removeEventListener('pointerup', this.handleWindowPointerUp);
    this.squadCardRefs.clear();
    this.renderedReportIds.clear();
    this.root.innerHTML = '';
  }

  // =========================================================================
  // DOM 骨架构建
  // =========================================================================

  private buildDom(): void {
    this.root.innerHTML = `
      <!-- 1. 顶部极简标题与态势控制栏 -->
      <header class="hud-topbar woodblock-panel" role="banner">
        ${cornersHtml()}
        <div class="topbar-brand">
          <h1 class="topbar-title">1619 萨尔浒山留营受攻</h1>
          <span class="seal-badge" title="本切片仅用于预制作交互与视觉验收，不构成史实定论">玩法改编 · 预制作 3D 原型（非史实定论）</span>
        </div>

        <div class="topbar-stats" aria-label="战场兵力态势">
          <span class="stat-item" title="留营明军现存人数">
            <span class="stat-dot ming"></span>
            明军 <span class="stat-value" data-ref="stat-ming">0/0</span>
          </span>
          <span class="stat-item" title="沿通路已保存撤离兵员（玩法改编目标）">
            <span class="stat-dot evac"></span>
            已撤 <span class="stat-value" data-ref="stat-evac">0人</span>
          </span>
          <span class="stat-item" title="来袭后金兵员">
            <span class="stat-dot jin"></span>
            后金 <span class="stat-value" data-ref="stat-jin">0</span>
          </span>
          <span class="stat-clock" data-ref="stat-clock">00:00</span>
        </div>

        <div class="topbar-controls">
          <button type="button" class="hud-btn" data-action="inspect" title="切换近景低角度审模视角，检视三类步兵轮廓与材质">审模特写视角</button>
          <button type="button" class="hud-btn" data-action="focus-camp" title="镜头快速回到萨尔浒山留营高地">聚焦留营</button>
          <button type="button" class="hud-btn withdraw-accent" data-action="focus-withdraw" title="查看西南方向淡金撤离通路与出口">看撤离路</button>
          <button type="button" class="hud-btn" data-action="mute" title="开关程序化战场音效">音效：开</button>
          <button type="button" class="hud-btn" data-action="pause" title="暂停 / 继续推演 (Space)">暂停</button>
          <button type="button" class="hud-btn" data-action="reset" title="重置本场留营受攻推演">重开</button>
        </div>
      </header>

      <!-- 审模模式轻提示 -->
      <div class="inspect-banner hidden" data-ref="inspect-banner">
        <span>【审模特写视角】可绕编队近距离检视明军长兵 / 火绳枪 / 后金弓手剪影与装束（Q/E 或鼠标旋转，滚轮缩放）</span>
        <button type="button" class="hud-btn" data-action="inspect-exit">返回战术俯视</button>
      </div>

      <!-- 2. 左侧快捷编队竖列 -->
      <aside class="hud-squad-rail" aria-label="留营明军编队列表">
        <div class="rail-header woodblock-panel">
          <span>留营编队</span>
          <span class="seal-badge ink">Shift 多选</span>
        </div>
        <div data-ref="squad-list" style="display:flex;flex-direction:column;gap:6px;"></div>
      </aside>

      <!-- 3. 左下选中编队详情卡 -->
      <section class="hud-selection-card woodblock-panel" aria-label="当前选中编队状态">
        ${cornersHtml()}
        <div class="sel-empty" data-ref="sel-empty">
          <div><strong>未选中编队</strong></div>
          <div style="margin-top:4px;">左键点击或框选己方明军编队，亦可点击左侧编队卡快速点选。先稳住坡面阵脚，再择机沿西南淡金通路撤离。</div>
        </div>

        <div class="hidden" data-ref="sel-content">
          <div class="sel-header">
            <div class="sel-emblem" data-ref="sel-emblem"></div>
            <div class="sel-titles">
              <div class="sel-name-row">
                <div class="sel-name" data-ref="sel-name">-</div>
                <div class="sel-strength" data-ref="sel-strength">0 / 0</div>
              </div>
              <div class="sel-layer-tag" data-ref="sel-layer">-</div>
            </div>
          </div>

          <div class="sel-tags-row" data-ref="sel-tags"></div>

          <div class="sel-divider"></div>

          <div class="order-block-label">
            <span>编队秩序 / 士气</span>
            <span class="order-state-text STEADY" data-ref="sel-order-text">秩序稳定</span>
          </div>
          <div class="order-segments" aria-label="三段秩序可视条">
            <div class="order-seg" data-seg="0"></div>
            <div class="order-seg" data-seg="1"></div>
            <div class="order-seg" data-seg="2"></div>
          </div>
          <div class="order-caption">
            <span>溃 / 危</span>
            <span>动摇</span>
            <span>稳定</span>
          </div>

          <div class="reload-section hidden" data-ref="sel-reload-box">
            <div class="reload-head">
              <span>火绳枪装填</span>
              <span data-ref="sel-reload-status">装填中</span>
            </div>
            <div class="reload-track">
              <div class="reload-fill" data-ref="sel-reload-fill"></div>
            </div>
          </div>

          <div class="sel-multi-note hidden" data-ref="sel-multi-note"></div>
        </div>
      </section>

      <!-- 4. 底部中栏命令区 -->
      <nav class="hud-command-dock" aria-label="编队指令栏">
        <div class="command-panel woodblock-panel">
          ${cornersHtml()}
          <button type="button" class="cmd-btn" data-cmd="MOVE" title="快捷键 1 或选中后直接右键地面指定行进点">
            <span class="cmd-hotkey">1</span>
            <span class="cmd-icon">${SVG_CMD_MOVE}</span>
            <span class="cmd-label">移动</span>
            <span class="cmd-subkey">(右键)</span>
          </button>
          <button type="button" class="cmd-btn" data-cmd="STOP" title="快捷键 2 或 S：令选中编队立即原地驻止">
            <span class="cmd-hotkey">2</span>
            <span class="cmd-icon">${SVG_CMD_STOP}</span>
            <span class="cmd-label">停止</span>
            <span class="cmd-subkey">(S)</span>
          </button>
          <button type="button" class="cmd-btn" data-cmd="HOLD_FORMATION" title="快捷键 3 或 H：收拢队形、保持正面迎敌与秩序恢复">
            <span class="cmd-hotkey">3</span>
            <span class="cmd-icon">${SVG_CMD_HOLD}</span>
            <span class="cmd-label">保持编队</span>
            <span class="cmd-subkey">(H)</span>
          </button>
          <button type="button" class="cmd-btn withdraw-cmd" data-cmd="WITHDRAW" title="快捷键 4 或 R：鸣金收兵，沿西南淡金撤离通路脱离战场【玩法改编】">
            <span class="cmd-hotkey">4</span>
            <span class="cmd-icon">${SVG_CMD_WITHDRAW}</span>
            <span class="cmd-label">沿通路撤离</span>
            <span class="cmd-subkey">(R)</span>
          </button>
        </div>
        <div class="control-hint-bar">
          左键框选 / 右键移动 / WASD移屏 / Q·E旋转 / 滚轮缩放
        </div>
      </nav>

      <!-- 5. 右上宣纸卷轴战报槽 -->
      <section class="hud-report-scroll" data-ref="report-scroll" aria-label="军情战报卷轴">
        <div class="scroll-roller" aria-hidden="true"></div>
        <div class="scroll-body">
          <div class="scroll-header">
            <span class="scroll-title">
              <span>萨尔浒军情战报</span>
              <span class="seal-badge">吉林崖仅战报呈</span>
            </span>
            <button type="button" class="scroll-toggle" data-action="toggle-report">收卷</button>
          </div>
          <div class="report-list" data-ref="report-list"></div>
        </div>
        <div class="scroll-roller" aria-hidden="true"></div>
      </section>

      <!-- 6. 右下动态舆图小地图 -->
      <section class="hud-minimap-panel woodblock-panel" aria-label="战场舆图">
        ${cornersHtml()}
        <div class="minimap-head">
          <span class="minimap-title">留营山坡舆图</span>
          <span>点按跳转镜头</span>
        </div>
        <div class="minimap-canvas-wrap">
          <canvas class="minimap-canvas" width="${this.minimapRes}" height="${this.minimapRes}" data-ref="minimap-canvas"></canvas>
          <span class="minimap-compass" aria-hidden="true">北</span>
        </div>
        <div class="minimap-legend">
          <span class="legend-item"><span class="legend-swatch ming"></span>明军</span>
          <span class="legend-item"><span class="legend-swatch jin"></span>后金</span>
          <span class="legend-item"><span class="legend-swatch path"></span>撤离通路</span>
        </div>
      </section>

      <!-- 7. 战局结算刻本遮罩 -->
      <div class="hud-outcome-overlay hidden" data-ref="outcome-overlay" role="dialog" aria-modal="true">
        <div class="outcome-modal woodblock-panel">
          ${cornersHtml()}
          <div class="outcome-eyebrow">
            <span class="seal-badge filled" data-ref="outcome-badge">玩法改编</span>
            <span class="seal-badge ink">1619 萨尔浒山留营受攻</span>
          </div>
          <h2 class="outcome-title" data-ref="outcome-title">-</h2>
          <div class="outcome-history-note" data-ref="outcome-history-note"></div>
          <p class="outcome-desc" data-ref="outcome-desc"></p>
          <div class="outcome-summary-grid">
            <div class="outcome-metric">
              <div class="outcome-metric-label">保存撤离人数</div>
              <div class="outcome-metric-val" data-ref="outcome-evac">0</div>
            </div>
            <div class="outcome-metric">
              <div class="outcome-metric-label">撤出完整编队</div>
              <div class="outcome-metric-val" data-ref="outcome-squads">0</div>
            </div>
            <div class="outcome-metric">
              <div class="outcome-metric-label">留营周旋用时</div>
              <div class="outcome-metric-val" data-ref="outcome-time">00:00</div>
            </div>
          </div>
          <div class="outcome-actions">
            <button type="button" class="outcome-restart-btn" data-action="outcome-reset">重新整队推演</button>
          </div>
        </div>
      </div>
    `;

    // 绑定 DOM 引用
    this.mingStatEl = this.mustQuery('[data-ref="stat-ming"]');
    this.evacStatEl = this.mustQuery('[data-ref="stat-evac"]');
    this.jinStatEl = this.mustQuery('[data-ref="stat-jin"]');
    this.clockStatEl = this.mustQuery('[data-ref="stat-clock"]');
    this.inspectBtn = this.mustQuery('[data-action="inspect"]');
    this.muteBtn = this.mustQuery('[data-action="mute"]');
    this.pauseBtn = this.mustQuery('[data-action="pause"]');
    this.inspectBannerEl = this.mustQuery('[data-ref="inspect-banner"]');

    this.squadListEl = this.mustQuery('[data-ref="squad-list"]');

    this.selEmptyEl = this.mustQuery('[data-ref="sel-empty"]');
    this.selContentEl = this.mustQuery('[data-ref="sel-content"]');
    this.selEmblemEl = this.mustQuery('[data-ref="sel-emblem"]');
    this.selNameEl = this.mustQuery('[data-ref="sel-name"]');
    this.selStrengthEl = this.mustQuery('[data-ref="sel-strength"]');
    this.selLayerEl = this.mustQuery('[data-ref="sel-layer"]');
    this.selTagsEl = this.mustQuery('[data-ref="sel-tags"]');
    this.selOrderTextEl = this.mustQuery('[data-ref="sel-order-text"]');
    this.selSegs = [0, 1, 2].map((i) => this.mustQuery(`[data-seg="${i}"]`));
    this.selReloadBoxEl = this.mustQuery('[data-ref="sel-reload-box"]');
    this.selReloadStatusEl = this.mustQuery('[data-ref="sel-reload-status"]');
    this.selReloadFillEl = this.mustQuery('[data-ref="sel-reload-fill"]');
    this.selMultiNoteEl = this.mustQuery('[data-ref="sel-multi-note"]');

    const cmds: SquadCommand[] = ['MOVE', 'STOP', 'HOLD_FORMATION', 'WITHDRAW'];
    for (const c of cmds) {
      this.cmdButtons.set(c, this.mustQuery(`[data-cmd="${c}"]`));
    }

    this.reportScrollEl = this.mustQuery('[data-ref="report-scroll"]');
    this.reportListEl = this.mustQuery('[data-ref="report-list"]');
    this.reportToggleBtn = this.mustQuery('[data-action="toggle-report"]');

    this.minimapCanvas = this.mustQuery('[data-ref="minimap-canvas"]');
    const ctx = this.minimapCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D context for minimap canvas');
    }
    this.minimapCtx = ctx;

    this.outcomeOverlayEl = this.mustQuery('[data-ref="outcome-overlay"]');
    this.outcomeTitleEl = this.mustQuery('[data-ref="outcome-title"]');
    this.outcomeBadgeEl = this.mustQuery('[data-ref="outcome-badge"]');
    this.outcomeHistoryNoteEl = this.mustQuery('[data-ref="outcome-history-note"]');
    this.outcomeDescEl = this.mustQuery('[data-ref="outcome-desc"]');
    this.outcomeEvacValEl = this.mustQuery('[data-ref="outcome-evac"]');
    this.outcomeSquadValEl = this.mustQuery('[data-ref="outcome-squads"]');
    this.outcomeTimeValEl = this.mustQuery('[data-ref="outcome-time"]');
  }

  private mustQuery<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`HUD element missing: ${selector}`);
    }
    return el;
  }

  // =========================================================================
  // 交互事件绑定（阻断穿透至 3D Canvas）
  // =========================================================================

  private bindEvents(): void {
    const stopPropagation = (e: Event): void => {
      e.stopPropagation();
    };

    // 阻止 HUD 面板上的鼠标/滚轮事件冒泡到 3D 画布
    const interactivePanels = this.root.querySelectorAll(
      '.woodblock-panel, .hud-report-scroll, .inspect-banner, .control-hint-bar, .hud-outcome-overlay'
    );
    interactivePanels.forEach((panel) => {
      panel.addEventListener('pointerdown', stopPropagation);
      panel.addEventListener('mousedown', stopPropagation);
      panel.addEventListener('wheel', stopPropagation, { passive: true });
      panel.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
    });

    // 顶部按钮
    this.inspectBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleInspectMode();
    });
    this.mustQuery('[data-action="inspect-exit"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleInspectMode();
    });
    this.mustQuery('[data-action="focus-camp"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onFocusCamp();
    });
    this.mustQuery('[data-action="focus-withdraw"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onFocusWithdraw();
    });
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleMute();
    });
    this.pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTogglePause();
    });
    this.mustQuery('[data-action="reset"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onReset();
    });
    this.mustQuery('[data-action="outcome-reset"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onReset();
    });

    // 卷轴折叠
    this.reportToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const collapsed = this.reportScrollEl.classList.toggle('collapsed');
      this.reportToggleBtn.textContent = collapsed ? '展卷' : '收卷';
    });

    // 底部 4 指令按钮
    for (const [cmd, btn] of this.cmdButtons.entries()) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onCommand(cmd);
      });
    }

    // 小地图点击与拖拽跳转相机
    this.minimapCanvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      this.isDraggingMinimap = true;
      this.navigateMinimapFromPointer(e);
    });
    window.addEventListener('pointermove', this.handleWindowPointerMove);
    window.addEventListener('pointerup', this.handleWindowPointerUp);
  }

  private navigateMinimapFromPointer(e: PointerEvent): void {
    const rect = this.minimapCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const worldX = (u - 0.5) * WORLD.size;
    const worldZ = (v - 0.5) * WORLD.size;
    this.callbacks.onMinimapNavigate(worldX, worldZ);
  }

  // =========================================================================
  // 增量 DOM 更新
  // =========================================================================

  private updateTopbar(state: SimulationState): void {
    this.mingStatEl.textContent = `${state.mingAlive}/${state.mingInitial}`;
    this.evacStatEl.textContent = `${state.evacuatedSoldiers}人 (${state.evacuatedSquads}队)`;
    this.jinStatEl.textContent = `${state.jinAlive}`;
    this.clockStatEl.textContent = formatClock(state.timeSec);

    if (this.paused !== state.paused) {
      this.paused = state.paused;
      this.pauseBtn.textContent = state.paused ? '继续' : '暂停';
      this.pauseBtn.classList.toggle('active', state.paused);
    }
  }

  private updateSquadRail(state: SimulationState): void {
    const mingSquads = state.squads.filter((s) => s.faction === 'ming');

    // 如果重开导致编队集合变更，重建一次卡片 DOM
    const needsRebuild =
      mingSquads.length !== this.squadCardRefs.size ||
      mingSquads.some((s) => !this.squadCardRefs.has(s.id));

    if (needsRebuild) {
      this.squadListEl.innerHTML = '';
      this.squadCardRefs.clear();

      for (const sq of mingSquads) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'squad-mini-card';
        btn.innerHTML = `
          <span class="mini-icon">${getUnitIcon(sq.unitType)}</span>
          <span class="mini-meta">
            <span class="mini-name">${this.escapeHtml(sq.name)}</span>
            <span class="mini-sub">
              <span data-role="cmd">守阵</span>
            </span>
          </span>
          <span class="mini-right">
            <span class="order-pill STEADY" data-role="order">稳</span>
            <span class="mini-count" data-role="count">0/0</span>
          </span>
        `;

        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onSelectSquad(sq.id, e.shiftKey || e.metaKey || e.ctrlKey);
        });

        this.squadListEl.appendChild(btn);

        const countEl = btn.querySelector<HTMLElement>('[data-role="count"]')!;
        const orderEl = btn.querySelector<HTMLElement>('[data-role="order"]')!;
        const cmdEl = btn.querySelector<HTMLElement>('[data-role="cmd"]')!;
        this.squadCardRefs.set(sq.id, { button: btn, countEl, orderEl, cmdEl });
      }
    }

    for (const sq of mingSquads) {
      const refs = this.squadCardRefs.get(sq.id);
      if (!refs) continue;

      const wiped = !sq.evacuated && sq.aliveCount <= 0;
      refs.button.classList.toggle('selected', sq.selected);
      refs.button.classList.toggle('evacuated', sq.evacuated);
      refs.button.classList.toggle('routed', !sq.evacuated && !wiped && sq.orderState === 'ROUTED');
      refs.button.classList.toggle('wiped', wiped);

      refs.countEl.textContent = sq.evacuated
        ? `已撤 ${sq.aliveCount}`
        : `${sq.aliveCount}/${sq.initialCount}`;

      if (sq.evacuated) {
        refs.orderEl.className = 'order-pill EVAC';
        refs.orderEl.textContent = '已撤';
        refs.cmdEl.textContent = '保全脱离';
      } else if (wiped) {
        refs.orderEl.className = 'order-pill ROUTED';
        refs.orderEl.textContent = '覆';
        refs.cmdEl.textContent = '失去战力';
      } else {
        refs.orderEl.className = `order-pill ${sq.orderState}`;
        refs.orderEl.textContent = getOrderShort(sq.orderState);
        refs.cmdEl.textContent = getCommandShort(sq.command);
      }
    }
  }

  private updateSelectionCard(state: SimulationState): void {
    const selectedSquads = state.squads.filter((s) => s.selected);
    const primary = selectedSquads[0];

    if (!primary) {
      this.selEmptyEl.classList.remove('hidden');
      this.selContentEl.classList.add('hidden');
      return;
    }

    this.selEmptyEl.classList.add('hidden');
    this.selContentEl.classList.remove('hidden');

    if (this.lastPrimaryUnitType !== primary.unitType) {
      this.lastPrimaryUnitType = primary.unitType;
      this.selEmblemEl.innerHTML = getUnitIcon(primary.unitType);
      this.selEmblemEl.classList.toggle('jin', primary.faction === 'laterjin');
    }

    this.selNameEl.textContent = primary.name;
    this.selStrengthEl.textContent = primary.evacuated
      ? `已撤 ${primary.aliveCount}人`
      : `${primary.aliveCount} / ${primary.initialCount} 人`;
    this.selLayerEl.textContent = getUnitLayerText(primary.unitType);

    // 指令与地形态势微标签
    const tagParts: string[] = [];
    if (primary.evacuated) {
      tagParts.push('<span class="seal-badge gold">已沿通路脱离【玩法改编】</span>');
    } else {
      const cmdBadgeClass =
        primary.command === 'WITHDRAW'
          ? 'seal-badge gold'
          : primary.command === 'HOLD_FORMATION'
            ? 'seal-badge'
            : 'seal-badge ink';
      tagParts.push(`<span class="${cmdBadgeClass}">${getCommandLabel(primary.command)}</span>`);
    }

    if (primary.onWithdrawalPath) {
      tagParts.push('<span class="seal-badge gold">撤离通路</span>');
    } else if (primary.inCamp) {
      tagParts.push('<span class="seal-badge ink">留营营界内</span>');
    } else if (primary.inForest) {
      tagParts.push('<span class="seal-badge ink">疏林边缘</span>');
    } else {
      tagParts.push('<span class="seal-badge ink">山坡外缘</span>');
    }

    const tagsHtml = tagParts.join('');
    if (this.selTagsEl.innerHTML !== tagsHtml) {
      this.selTagsEl.innerHTML = tagsHtml;
    }

    // 三段可视化秩序 / 士气条（无数字表）
    this.selOrderTextEl.textContent = primary.evacuated
      ? '整队脱离'
      : getOrderLabel(primary.orderState);
    this.selOrderTextEl.className = `order-state-text ${primary.evacuated ? 'STEADY' : primary.orderState}`;

    const segClasses = this.computeOrderSegmentClasses(
      primary.evacuated ? 'STEADY' : primary.orderState
    );
    for (let i = 0; i < 3; i++) {
      this.selSegs[i].className = `order-seg ${segClasses[i]}`;
    }

    // 火绳枪编队装填条
    if (primary.unitType === 'ming_matchlock' && !primary.evacuated && primary.aliveCount > 0) {
      this.selReloadBoxEl.classList.remove('hidden');
      const pct = Math.max(0, Math.min(100, Math.round(primary.volleyReady * 100)));
      const ready = primary.volleyReady >= 0.98;
      this.selReloadFillEl.style.width = `${pct}%`;
      this.selReloadFillEl.classList.toggle('ready', ready);
      this.selReloadStatusEl.textContent = ready ? '火绳齐射就绪' : '装药引火中';
    } else {
      this.selReloadBoxEl.classList.add('hidden');
    }

    // 多选提示
    if (selectedSquads.length > 1) {
      const totalAlive = selectedSquads.reduce((sum, s) => sum + s.aliveCount, 0);
      this.selMultiNoteEl.classList.remove('hidden');
      this.selMultiNoteEl.innerHTML = `<span>已同选 <strong>${selectedSquads.length}</strong> 支编队</span><span>合计 ${totalAlive} 人</span>`;
    } else {
      this.selMultiNoteEl.classList.add('hidden');
    }
  }

  private computeOrderSegmentClasses(order: OrderState): [string, string, string] {
    switch (order) {
      case 'STEADY':
        return ['lit-steady', 'lit-steady', 'lit-steady'];
      case 'SHAKEN':
        return ['lit-shaken', 'lit-shaken', ''];
      case 'WAVERING':
        return ['lit-wavering', '', ''];
      case 'ROUTED':
        return ['lit-routed', '', ''];
    }
  }

  private updateCommandBar(state: SimulationState): void {
    const selectedMing = state.squads.filter(
      (s) => s.selected && s.faction === 'ming' && !s.evacuated && s.aliveCount > 0
    );
    const hasControllable = selectedMing.length > 0 && state.outcome === 'ONGOING';

    // 如果所有选中编队执行同一指令，高亮该指令按钮
    let unanimousCmd: SquadCommand | null = null;
    if (selectedMing.length > 0) {
      const firstCmd = selectedMing[0].command;
      if (selectedMing.every((s) => s.command === firstCmd)) {
        unanimousCmd = firstCmd;
      }
    }

    for (const [cmd, btn] of this.cmdButtons.entries()) {
      btn.disabled = !hasControllable;
      btn.classList.toggle('active', hasControllable && unanimousCmd === cmd);
    }
  }

  private updateReports(reports: DispatchReport[]): void {
    // 若重开导致战报列表清空或重置
    if (reports.length < this.renderedReportIds.size) {
      this.reportListEl.innerHTML = '';
      this.renderedReportIds.clear();
    }

    let added = false;
    for (const r of reports) {
      if (this.renderedReportIds.has(r.id)) continue;
      this.renderedReportIds.add(r.id);
      added = true;

      const item = document.createElement('article');
      item.className = `report-item${r.urgent ? ' urgent' : ''}`;

      const badgeClass =
        r.tag === '玩法改编'
          ? 'seal-badge gold'
          : r.tag === '史实背景'
            ? 'seal-badge ink'
            : 'seal-badge';

      item.innerHTML = `
        <div class="report-head">
          <span class="${badgeClass}">【${this.escapeHtml(r.tag)}】</span>
          <span class="report-time">${formatClock(r.timeSec)}</span>
        </div>
        <div class="report-title">${this.escapeHtml(r.title)}</div>
        <div class="report-body">${this.escapeHtml(r.body)}</div>
      `;

      // 最新战报插入最前，首眼即读
      this.reportListEl.prepend(item);
    }

    if (added) {
      this.reportListEl.scrollTop = 0;
    }
  }

  private updateOutcomeOverlay(state: SimulationState): void {
    if (state.outcome === this.lastOutcome) return;
    this.lastOutcome = state.outcome;

    if (state.outcome === 'ONGOING') {
      this.outcomeOverlayEl.classList.add('hidden');
      return;
    }

    this.outcomeOverlayEl.classList.remove('hidden');
    this.outcomeEvacValEl.textContent = `${state.evacuatedSoldiers} 人`;
    this.outcomeSquadValEl.textContent = `${state.evacuatedSquads} 队`;
    this.outcomeTimeValEl.textContent = formatClock(state.timeSec);

    if (state.outcome === 'EVACUATED_PARTIAL') {
      this.outcomeBadgeEl.textContent = '玩法改编';
      this.outcomeTitleEl.textContent = '局部兵力保存撤离';
      this.outcomeTitleEl.className = 'outcome-title partial';
      this.outcomeHistoryNoteEl.textContent =
        '局部兵力保存撤离【玩法改编】——1619 年明军西路军于萨尔浒之战的历史总败局不变，不代表史料证实的英雄突围。';
      this.outcomeDescEl.textContent =
        '你已维持局部阵脚并组织编队沿西南林间通路有序脱离，完成了「萨尔浒山留营受攻」首张原型切片的核心验收目标。';
    } else {
      this.outcomeBadgeEl.textContent = '推演结束';
      this.outcomeTitleEl.textContent = '留营防线失守';
      this.outcomeTitleEl.className = 'outcome-title overrun';
      this.outcomeHistoryNoteEl.textContent =
        '留营受压编队未能保序脱离，阵线被后金冲散（1619 年萨尔浒西路军亦终遭覆没）。';
      this.outcomeDescEl.textContent =
        '建议开局先令长兵守住北东缺口、火绳枪在坡上提供齐射压制；待吉林崖急报传来、敌军多路合围前，果断鸣金沿淡金撤离通路脱离。';
    }
  }

  // =========================================================================
  // 舆图风格小地图（离屏静态等高线山纹 + 每帧实时单位与视口框）
  // =========================================================================

  private worldToMap(x: number, z: number): { mx: number; my: number } {
    const mx = ((x + WORLD.half) / WORLD.size) * this.minimapRes;
    const my = ((z + WORLD.half) / WORLD.size) * this.minimapRes;
    return { mx, my };
  }

  private prerenderYutuTerrain(): HTMLCanvasElement {
    const size = this.minimapRes;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const ctx = off.getContext('2d');
    if (!ctx) return off;

    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);

    // 1. 采样地形高度并铺设明代舆图宣纸底色 + 坡面墨韵晕染 + 疏林浅青点染
    for (let py = 0; py < size; py++) {
      const z = (py / size - 0.5) * WORLD.size;
      for (let px = 0; px < size; px++) {
        const x = (px / size - 0.5) * WORLD.size;
        const h = sampleTerrainHeight(x, z);
        heights[py * size + px] = h;

        const idx = (py * size + px) * 4;
        // 宣纸基底 #e7dbc1
        let r = 231;
        let g = 219;
        let b = 193;

        // 东南部古河谷方向微带浅灰蓝
        if (h < -1.1) {
          const t = Math.min(1, (-1.1 - h) / 2.8);
          r -= t * 44;
          g -= t * 28;
          b -= t * 10;
        } else if (h > 2.2) {
          // 高地缓坡微暖赭石
          const t = Math.min(1, (h - 2.2) / 5.5);
          r -= t * 14;
          g -= t * 22;
          b -= t * 34;
        }

        // 疏落林缘（低饱和暗松墨青）
        if (isInForestZone(x, z)) {
          r = r * 0.86 + 76 * 0.14;
          g = g * 0.86 + 96 * 0.14;
          b = b * 0.86 + 74 * 0.14;
        }

        // 轻微宣纸纸纹颗粒
        const grain = (((px * 37 + py * 91) ^ (px * 13)) & 15) - 7;
        img.data[idx] = Math.max(0, Math.min(255, r + grain * 0.65));
        img.data[idx + 1] = Math.max(0, Math.min(255, g + grain * 0.65));
        img.data[idx + 2] = Math.max(0, Math.min(255, b + grain * 0.55));
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // 2. 勾勒墨线等高线（每隔 1.45m 一条细墨线，凸显高地坡面层次）
    const step = 1.45;
    ctx.fillStyle = 'rgba(54, 43, 31, 0.34)';
    for (let py = 1; py < size - 1; py++) {
      for (let px = 1; px < size - 1; px++) {
        const c = Math.floor(heights[py * size + px] / step);
        const r = Math.floor(heights[py * size + px + 1] / step);
        const d = Math.floor(heights[(py + 1) * size + px] / step);
        if (c !== r || c !== d) {
          ctx.fillRect(px, py, 1, 1);
        }
      }
    }

    // 3. 疏林刻本小树符（点缀稀疏林缘，不杂乱）
    ctx.strokeStyle = 'rgba(46, 58, 43, 0.45)';
    ctx.lineWidth = 1;
    for (let gy = 10; gy < size - 10; gy += 13) {
      for (let gx = 10; gx < size - 10; gx += 13) {
        const wx = (gx / size - 0.5) * WORLD.size;
        const wz = (gy / size - 0.5) * WORLD.size;
        if (!isInForestZone(wx, wz)) continue;
        const jx = ((gx * 17 + gy * 31) % 7) - 3;
        const jy = ((gx * 29 + gy * 11) % 7) - 3;
        const tx = gx + jx;
        const ty = gy + jy;
        ctx.beginPath();
        ctx.moveTo(tx, ty - 3.5);
        ctx.lineTo(tx - 2.4, ty + 1.5);
        ctx.lineTo(tx + 2.4, ty + 1.5);
        ctx.closePath();
        ctx.stroke();
      }
    }

    // 4. 古舆图微淡暗角框
    const vig = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.32,
      size * 0.5,
      size * 0.5,
      size * 0.72
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(72, 52, 28, 0.24)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, size, size);

    return off;
  }

  private drawMinimap(state: SimulationState, camera?: MinimapCameraHint): void {
    const ctx = this.minimapCtx;
    const size = this.minimapRes;

    // 底层预渲染舆图
    ctx.drawImage(this.terrainLayerCanvas, 0, 0);

    // 1. 淡金色撤离通路折线 + 出口圈
    const pts = WORLD.withdrawalWaypoints.map((p) => this.worldToMap(p.x, p.z));
    if (pts.length >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].mx, pts[0].my);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].mx, pts[i].my);
      }
      ctx.strokeStyle = 'rgba(91, 67, 34, 0.55)';
      ctx.lineWidth = 7.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.strokeStyle = '#d9a74a';
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // 虚线方向引导
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#fff5da';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }

    // 撤离出口区圆环 + 「撤」字印
    const evacPos = this.worldToMap(WORLD.evacZone.x, WORLD.evacZone.z);
    const evacR = (WORLD.evacZone.radius / WORLD.size) * size;
    ctx.save();
    ctx.beginPath();
    ctx.arc(evacPos.mx, evacPos.my, evacR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(217, 167, 74, 0.28)';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#a06f16';
    ctx.stroke();

    ctx.fillStyle = '#5e3d05';
    ctx.font = 'bold 11px "Songti SC", "STSong", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('撤', evacPos.mx, evacPos.my + 0.5);
    ctx.restore();

    // 2. 留营营界虚线 + 木栅弧段示意 + 「营」字标
    const campPos = this.worldToMap(WORLD.campCenter.x, WORLD.campCenter.z);
    const campR = (WORLD.campRadius / WORLD.size) * size;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.arc(campPos.mx, campPos.my, campR, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(157, 43, 34, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);

    // 实际木栅弧段实线
    ctx.strokeStyle = 'rgba(68, 45, 22, 0.85)';
    ctx.lineWidth = 2.4;
    for (const arc of WORLD.palisadeArcs) {
      const r = (arc.radius / WORLD.size) * size;
      ctx.beginPath();
      ctx.arc(campPos.mx, campPos.my, r, arc.startAngle, arc.endAngle);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(120, 34, 26, 0.65)';
    ctx.font = 'bold 10px "Songti SC", "STSong", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('留营', campPos.mx, campPos.my);
    ctx.restore();

    // 3. 实时单位点位（明军暗朱红方点 / 后金靛青三角点）
    for (const sq of state.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      const { mx, my } = this.worldToMap(sq.centerX, sq.centerZ);

      // 若是玩家选中编队且有移动/撤离目标，画一条淡虚线到目标点
      if (sq.selected && sq.faction === 'ming' && (sq.command === 'MOVE' || sq.command === 'WITHDRAW')) {
        const tgt = this.worldToMap(sq.targetX, sq.targetZ);
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([3, 3]);
        ctx.moveTo(mx, my);
        ctx.lineTo(tgt.mx, tgt.my);
        ctx.strokeStyle = sq.command === 'WITHDRAW' ? '#b07b19' : 'rgba(157, 43, 34, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      if (sq.faction === 'ming') {
        const s = sq.selected ? 5.5 : 4.5;
        ctx.save();
        if (sq.selected) {
          ctx.strokeStyle = '#fff9eb';
          ctx.lineWidth = 2.2;
          ctx.strokeRect(mx - s - 1, my - s - 1, (s + 1) * 2, (s + 1) * 2);
        }
        ctx.fillStyle = sq.orderState === 'ROUTED' ? '#d46a2c' : '#9d2b22';
        ctx.fillRect(mx - s, my - s, s * 2, s * 2);
        ctx.strokeStyle = '#2b130f';
        ctx.lineWidth = 1;
        ctx.strokeRect(mx - s, my - s, s * 2, s * 2);
        ctx.restore();
      } else {
        // 后金靛青三角
        const r = 5.2;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(mx, my - r);
        ctx.lineTo(mx - r * 0.92, my + r * 0.78);
        ctx.lineTo(mx + r * 0.92, my + r * 0.78);
        ctx.closePath();
        ctx.fillStyle = '#284666';
        ctx.fill();
        ctx.strokeStyle = '#122030';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. 当前相机视口框
    if (camera) {
      const camPos = this.worldToMap(camera.x, camera.z);
      const vw = ((camera.viewWidth ?? 44) / WORLD.size) * size;
      const vh = ((camera.viewHeight ?? 30) / WORLD.size) * size;
      ctx.save();
      ctx.translate(camPos.mx, camPos.my);
      if (camera.yaw) {
        ctx.rotate(-camera.yaw);
      }
      ctx.strokeStyle = 'rgba(30, 27, 24, 0.75)';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(-vw * 0.5, -vh * 0.5, vw, vh);
      ctx.strokeStyle = '#f8f0dc';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-vw * 0.5, -vh * 0.5, vw, vh);
      ctx.restore();
    }
  }

  private escapeHtml(text: string): string {
    return text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }
}
