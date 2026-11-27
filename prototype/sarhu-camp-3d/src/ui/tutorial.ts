import type { ScenarioId } from '../shared/contracts';

export type TutorialAction =
  | 'camera_move'
  | 'camera_zoom_or_rotate'
  | 'select_squad'
  | 'move_order'
  | 'move_line'
  | 'formation_shape'
  | 'tactical_cmd'
  | 'attack_order'
  | 'camp_captured';

export type TutorialMode = 'hidden' | 'steps' | 'completed' | 'reference';

export interface TutorialSnapshot {
  active: boolean;
  mode: TutorialMode;
  stepIndex: number;
  totalSteps: number;
  stepId: string | null;
  completedBefore: boolean;
}

export interface TutorialMeta {
  paused: boolean;
  simSpeed: number;
  scenario: ScenarioId;
  captureProgress: number;
  hasEngagedEnemy?: boolean;
}

export interface TutorialCallbacks {
  onStepEnter?: (stepId: string, stepIndex: number) => void;
  onStepCompleted?: (stepId: string, isFinal: boolean) => void;
  onClose?: (reason: 'finished' | 'closed', resetSpeedTo1x: boolean) => void;
  onEnterBattle?: () => void;
  onEnterTraining?: () => void;
}

interface TutorialTaskDef {
  id: string;
  label: string;
  actions: readonly TutorialAction[];
}

interface TutorialStepDef {
  id: string;
  tag: string;
  title: string;
  bodyHtml: string;
  tip: string;
  tasks: readonly TutorialTaskDef[];
  highlights: readonly string[];
  bannersFocus: 'none' | 'ming' | 'jin';
  showPauseSeal?: boolean;
  showCaptureBar?: boolean;
}

export const TUTORIAL_DONE_STORAGE_KEY = 'sarhu_tutorial_done_v1';

const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'camera',
    tag: '第一步 · 镜头掌控',
    title: '巡视校场',
    bodyHtml:
      '<span class="tut-kbd">W A S D</span> / 方向键平移视野，<span class="tut-kbd">滚轮</span> 缩放远近，<span class="tut-kbd">Q / E</span>（或中键 / <span class="tut-kbd">Alt+左键</span>）旋转俯仰；点右下<strong>舆图</strong>或顶栏按钮（<span class="tut-kbd">F / Alt+G</span>）切换我军与敌寨视角。',
    tip: '演练初期敌军暂缓行动，可先环视辽东校场步骑方阵、木寨营垒与东侧敌军木寨布局。',
    tasks: [
      {
        id: 'pan',
        label: '移动视野（WASD / 方向键 / 点舆图 / 顶栏定位）',
        actions: ['camera_move'],
      },
      {
        id: 'zoom_rot',
        label: '缩放或旋转视角（滚轮 / Q·E / 中键拖拽）',
        actions: ['camera_zoom_or_rotate'],
      },
    ],
    highlights: [
      '.hud-minimap-panel',
      '[data-action="focus-vanguard"]',
      '[data-action="focus-fords"]',
    ],
    bannersFocus: 'none',
    showPauseSeal: true,
  },
  {
    id: 'select',
    tag: '第二步 · 选中部队',
    title: '点将编队',
    bodyHtml:
      '<strong>左键</strong>点击我军红色旗牌、<strong>左键拖动</strong>框选多营，或点击左侧「演武五营」列表；快捷键 <span class="tut-kbd">1–5</span> 选营（双击定焦），<span class="tut-kbd">Ctrl+A</span> 全选五营。',
    tip: '左键点蓝色旗牌可只读查看敌情；按住 Shift+左键 可逐营加选。',
    tasks: [
      {
        id: 'sel',
        label: '点选红旗牌、拖框或按 1–5 / Ctrl+A 选中演武五营',
        actions: ['select_squad'],
      },
    ],
    highlights: ['.hud-squad-rail', '[data-action="select-all"]'],
    bannersFocus: 'ming',
    showPauseSeal: true,
  },
  {
    id: 'move',
    tag: '第三步 · 移动与拉阵',
    title: '列阵行军',
    bodyHtml:
      '选中部队后，<strong>右键点击校场空地</strong>即可行军；<strong>按住右键拖动拉线</strong>（≥ 4m）可自定义战线宽窄与朝向。战局已放行，可观摩方阵出动。',
    tip: '多营齐选时右键拉线可一字排开推进；抵达目标后部队将自动转入守阵。',
    tasks: [
      {
        id: 'mv',
        label: '右键点击校场空地行军，或按住右键拖线拉阵',
        actions: ['move_order', 'move_line'],
      },
    ],
    highlights: ['.hud-selection-card'],
    bannersFocus: 'none',
  },
  {
    id: 'formation',
    tag: '第四步 · 兵种协同',
    title: '阵法与军令',
    bodyHtml:
      '底部阵法栏（<span class="tut-kbd">Z</span>）可切换横阵 / 密阵 / 散阵 / 圆·锋矢；火铳可按 <span class="tut-kbd">V</span> 切换分层轮放/齐射爆发；命令坞下达 <span class="tut-kbd">H</span> 守阵拒骑、<span class="tut-kbd">G</span> 登墙守垒、<span class="tut-kbd">C</span> 全速冲锋、<span class="tut-kbd">T</span> 集火索敌与 <span class="tut-kbd">X</span> 止步。',
    tip: '步营弓手高抛曲射不受前排平射遮挡，弓手与火铳按 G 或右键友军营垒即可登墙俯射（射程+28%～38%、女墙掩护-55%伤），长枪按 H 对骑兵 2.35× 拒马反制；可按 Space 暂停或 [ / ] 切 1×–4×。',
    tasks: [
      {
        id: 'shape',
        label: '切换一次阵法（点阵法栏或按 Z）',
        actions: ['formation_shape'],
      },
      {
        id: 'cmd',
        label: '下达一次军令（点 H / C / T / X 或按钮）',
        actions: ['tactical_cmd'],
      },
    ],
    highlights: [
      '.hud-command-dock .formation-strip',
      '.hud-command-dock .command-panel',
    ],
    bannersFocus: 'none',
  },
  {
    id: 'capture_camp',
    tag: '第五步 · 进攻与占寨',
    title: '破敌攻寨',
    bodyHtml:
      '选中五营方阵（可按 <span class="tut-kbd">Ctrl+A</span>），<strong>右键点击蓝色敌军/旗牌</strong>或按 <span class="tut-kbd">T / C</span> 发起进攻；击溃东侧木寨守军后，进驻<strong>东侧敌军木寨</strong>旗台完成占领！',
    tip: '火绳鸟铳需清净射界方能发挥破甲威力，步弓可越过前排曲射压制，长枪与圆牌刀盾护翼护门，骑营绕侧冲击敌弓。',
    tasks: [
      {
        id: 'atk',
        label: '右键点蓝色敌军/旗牌，或按 T / C 发起进攻',
        actions: ['attack_order'],
      },
      {
        id: 'cap',
        label: '击溃木寨守军并进驻东侧敌军木寨完成占领',
        actions: ['camp_captured'],
      },
    ],
    highlights: ['[data-cmd="ATTACK"]', '[data-cmd="CHARGE"]'],
    bannersFocus: 'jin',
    showCaptureBar: true,
  },
];

const KEY_REF_GROUPS: readonly {
  title: string;
  items: readonly [string, string][];
}[] = [
  {
    title: '镜头与视野',
    items: [
      ['W A S D / 方向键', '平移战场视角'],
      ['滚轮 / Q · E', '缩放远近 / 旋转朝向'],
      ['中键 / Alt+左键拖', '自由旋转与俯仰'],
      ['F / B · Alt+G · 舆图', '跳前线 / 大营 / 河口'],
    ],
  },
  {
    title: '点选与编队',
    items: [
      ['左键点兵 / 双击', '选营 / 双击全选同兵种'],
      ['左键拖动框选', '框选多支方阵编队'],
      ['Shift + 左键 / Esc', '加选部队 / 退出或取消'],
      ['1–9/0 · Ctrl+1–9/0', '选营(双击定焦) / 设编组'],
    ],
  },
  {
    title: '调兵与阵法',
    items: [
      ['右键地面 / 点舆图', '行军（Shift+右键设路标）'],
      ['右键拖线 / L·Ctrl', '五层混编拉阵 / 锁阵推进'],
      ['M+左键 / 右键敌阵', '推进接敌 / 集火冲锋'],
      ['Z · V · N', '轮换阵法 / 轮放·齐射 / 停火'],
    ],
  },
  {
    title: '军令与守垒',
    items: [
      ['H / C / T / X', '守阵 / 冲锋 / 集火 / 止步'],
      ['G / 右键营垒·旗牌', '弓铳登墙守垒·步营护门'],
      ['R', '西渡抚顺关【正式战场】'],
      ['Space · [ / ] · F1', '暂停 / 1×–4× / 速查'],
    ],
  },
];

export class TutorialController {
  private readonly root: HTMLElement;
  private readonly callbacks: TutorialCallbacks;
  private readonly dockEl: HTMLElement;

  private mode: TutorialMode = 'hidden';
  private returnMode: 'steps' | 'completed' | null = null;
  private stepIndex = 0;
  private savedStepIndex: number | null = null;
  private savedDoneTaskIds = new Set<string>();
  private savedTaskBadgeMap = new Map<string, string>();
  private attackOrderedInSession = false;
  private meta: TutorialMeta = {
    paused: true,
    simSpeed: 1,
    scenario: 'sarhu',
    captureProgress: 0,
    hasEngagedEnemy: false,
  };
  private readonly doneTaskIds = new Set<string>();
  private readonly taskBadgeMap = new Map<string, string>();
  private readonly highlightedEls = new Set<Element>();
  private autoAdvanceTimer: number | null = null;
  private stepAdvancing = false;

  constructor(root: HTMLElement, callbacks: TutorialCallbacks = {}) {
    this.root = root;
    this.callbacks = callbacks;

    this.dockEl = document.createElement('section');
    this.dockEl.className = 'hud-tutorial-dock hidden';
    this.dockEl.dataset.el = 'tutorial-dock';
    this.dockEl.setAttribute('aria-label', '新手引导');
    this.root.appendChild(this.dockEl);

    this.dockEl.addEventListener('click', (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-tut-action]',
      );
      if (!target) return;
      const action = target.dataset.tutAction;
      switch (action) {
        case 'close':
          this.close('closed', false, true);
          break;
        case 'finish':
          this.close('finished', this.meta.simSpeed > 1, true);
          break;
        case 'prev':
          this.prevStep();
          break;
        case 'next':
          this.nextStep();
          break;
        case 'open-ref':
          this.openReference();
          break;
        case 'back-from-ref':
          this.backFromReference();
          break;
        case 'restart-steps':
          this.start('steps', this.meta);
          break;
        case 'enter-battle':
          this.callbacks.onEnterBattle?.();
          break;
        case 'enter-training':
          this.callbacks.onEnterTraining?.();
          break;
      }
    });
  }

  public hasCompletedBefore(): boolean {
    try {
      return window.localStorage.getItem(TUTORIAL_DONE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  public markCompletedBefore(): void {
    try {
      window.localStorage.setItem(TUTORIAL_DONE_STORAGE_KEY, '1');
    } catch {
      // 忽略隐私模式或受限环境下的 localStorage 异常
    }
  }

  public isActive(): boolean {
    return this.mode !== 'hidden';
  }

  public getSnapshot(): TutorialSnapshot {
    const step = this.mode === 'steps' ? TUTORIAL_STEPS[this.stepIndex] : null;
    return {
      active: this.mode !== 'hidden',
      mode: this.mode,
      stepIndex: this.stepIndex,
      totalSteps: TUTORIAL_STEPS.length,
      stepId: step ? step.id : null,
      completedBefore: this.hasCompletedBefore(),
    };
  }

  public resetProgress(): void {
    this.savedStepIndex = null;
    this.savedDoneTaskIds.clear();
    this.savedTaskBadgeMap.clear();
    this.attackOrderedInSession = false;
  }

  public getSavedStepIndex(): number | null {
    return this.savedStepIndex;
  }

  public start(
    mode: Exclude<TutorialMode, 'hidden'> = 'steps',
    meta?: Partial<TutorialMeta>,
    options?: { resume?: boolean },
  ): void {
    this.clearAutoAdvanceTimer();
    if (meta) {
      this.meta = {
        paused: meta.paused ?? this.meta.paused,
        simSpeed: meta.simSpeed ?? this.meta.simSpeed,
        scenario: meta.scenario ?? this.meta.scenario,
        captureProgress: meta.captureProgress ?? this.meta.captureProgress,
        hasEngagedEnemy: meta.hasEngagedEnemy ?? this.meta.hasEngagedEnemy,
      };
    }

    if (mode === 'steps') {
      this.mode = 'steps';
      this.returnMode = null;
      if (options?.resume && this.savedStepIndex !== null) {
        this.resumeSavedStep(this.savedStepIndex);
      } else {
        this.resetProgress();
        this.enterStep(0);
      }
      return;
    }

    if (mode === 'completed') {
      this.enterCompletedMode();
      return;
    }

    this.returnMode = null;
    this.mode = 'reference';
    this.clearHighlights();
    this.render();
  }

  public syncMeta(meta: Partial<TutorialMeta>): void {
    const nextPaused = meta.paused ?? this.meta.paused;
    const nextSpeed = meta.simSpeed ?? this.meta.simSpeed;
    const nextScenario = meta.scenario ?? this.meta.scenario;
    const nextCapture = meta.captureProgress ?? this.meta.captureProgress;
    const nextEngaged = meta.hasEngagedEnemy ?? this.meta.hasEngagedEnemy;

    const prevCapturePct = Math.round(this.meta.captureProgress * 100);
    const nextCapturePct = Math.round(nextCapture * 100);
    const structuralChange =
      nextPaused !== this.meta.paused ||
      nextSpeed !== this.meta.simSpeed ||
      nextScenario !== this.meta.scenario;

    this.meta = {
      paused: nextPaused,
      simSpeed: nextSpeed,
      scenario: nextScenario,
      captureProgress: nextCapture,
      hasEngagedEnemy: nextEngaged,
    };

    if (this.mode === 'hidden') return;

    if (structuralChange) {
      this.render();
      return;
    }

    if (
      prevCapturePct !== nextCapturePct &&
      this.mode === 'steps' &&
      TUTORIAL_STEPS[this.stepIndex]?.showCaptureBar
    ) {
      const fill = this.dockEl.querySelector<HTMLElement>('.tut-capture-fill');
      const pctEl = this.dockEl.querySelector<HTMLElement>('.tut-capture-pct');
      if (fill) fill.style.width = `${nextCapturePct}%`;
      if (pctEl) pctEl.textContent = `${nextCapturePct}%`;
    }
  }

  public notifyAction(action: TutorialAction, meta?: Partial<TutorialMeta>): void {
    if (action === 'attack_order') {
      this.attackOrderedInSession = true;
    }
    if (meta) {
      this.meta = {
        paused: meta.paused ?? this.meta.paused,
        simSpeed: meta.simSpeed ?? this.meta.simSpeed,
        scenario: meta.scenario ?? this.meta.scenario,
        captureProgress: meta.captureProgress ?? this.meta.captureProgress,
        hasEngagedEnemy: meta.hasEngagedEnemy ?? this.meta.hasEngagedEnemy,
      };
    }
    if (this.mode !== 'steps' || this.stepAdvancing) return;

    const step = TUTORIAL_STEPS[this.stepIndex];
    if (!step) return;

    let progressed = false;
    for (const task of step.tasks) {
      if (this.doneTaskIds.has(task.id)) continue;
      if (task.actions.includes(action)) {
        this.doneTaskIds.add(task.id);
        if (task.id === 'mv' && action === 'move_line') {
          this.taskBadgeMap.set('mv', '已拉阵部署');
        }
        progressed = true;
      }
    }

    if (!progressed) return;

    const allDone = step.tasks.every((t) => this.doneTaskIds.has(t.id));
    if (allDone) {
      this.stepAdvancing = true;
      this.render();
      const isFinal = this.stepIndex === TUTORIAL_STEPS.length - 1;
      this.callbacks.onStepCompleted?.(step.id, isFinal);
      this.clearAutoAdvanceTimer();
      this.autoAdvanceTimer = window.setTimeout(() => {
        this.autoAdvanceTimer = null;
        if (this.mode !== 'steps') return;
        if (isFinal) {
          this.enterCompletedMode();
        } else {
          this.enterStep(this.stepIndex + 1);
        }
      }, 650);
    } else {
      this.render();
    }
  }

  public close(
    reason: 'finished' | 'closed' = 'closed',
    resetSpeedTo1x = false,
    notifyCallback = true,
  ): void {
    if (this.mode === 'hidden') return;
    this.clearAutoAdvanceTimer();
    if (reason === 'closed' && (this.mode === 'steps' || this.returnMode === 'steps')) {
      this.savedStepIndex = this.stepIndex;
      this.savedDoneTaskIds = new Set(this.doneTaskIds);
      this.savedTaskBadgeMap = new Map(this.taskBadgeMap);
    } else if (reason === 'finished') {
      this.resetProgress();
    }
    this.stepAdvancing = false;
    this.mode = 'hidden';
    this.returnMode = null;
    this.doneTaskIds.clear();
    this.taskBadgeMap.clear();
    this.clearHighlights();
    this.dockEl.classList.add('hidden');
    this.dockEl.innerHTML = '';
    if (notifyCallback) {
      this.callbacks.onClose?.(reason, resetSpeedTo1x);
    }
  }

  private prevStep(): void {
    if (this.mode !== 'steps' || this.stepIndex <= 0) return;
    this.clearAutoAdvanceTimer();
    this.enterStep(this.stepIndex - 1);
  }

  private nextStep(): void {
    if (this.mode !== 'steps') return;
    this.clearAutoAdvanceTimer();
    if (this.stepIndex >= TUTORIAL_STEPS.length - 1) {
      this.enterCompletedMode();
    } else {
      this.enterStep(this.stepIndex + 1);
    }
  }

  private enterStep(idx: number): void {
    this.clearAutoAdvanceTimer();
    this.stepAdvancing = false;
    this.stepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, idx));
    this.doneTaskIds.clear();
    this.taskBadgeMap.clear();
    const step = TUTORIAL_STEPS[this.stepIndex];
    if (step.id === 'capture_camp' && (this.attackOrderedInSession || this.meta.hasEngagedEnemy)) {
      this.doneTaskIds.add('atk');
    }
    this.callbacks.onStepEnter?.(step.id, this.stepIndex);
    this.applyHighlights(step.highlights, step.bannersFocus);
    this.render();
  }

  private resumeSavedStep(idx: number): void {
    this.clearAutoAdvanceTimer();
    this.stepAdvancing = false;
    this.stepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, idx));
    this.doneTaskIds.clear();
    this.taskBadgeMap.clear();
    for (const id of this.savedDoneTaskIds) {
      this.doneTaskIds.add(id);
    }
    for (const [k, v] of this.savedTaskBadgeMap.entries()) {
      this.taskBadgeMap.set(k, v);
    }
    const step = TUTORIAL_STEPS[this.stepIndex];
    if (step.id === 'capture_camp' && (this.attackOrderedInSession || this.meta.hasEngagedEnemy)) {
      this.doneTaskIds.add('atk');
    }
    this.callbacks.onStepEnter?.(step.id, this.stepIndex);
    this.applyHighlights(step.highlights, step.bannersFocus);
    this.render();
  }

  private enterCompletedMode(): void {
    this.clearAutoAdvanceTimer();
    this.stepAdvancing = false;
    this.mode = 'completed';
    this.returnMode = null;
    this.markCompletedBefore();
    this.clearHighlights();
    this.render();
  }

  private openReference(): void {
    this.clearAutoAdvanceTimer();
    this.stepAdvancing = false;
    if (this.mode === 'steps' || this.mode === 'completed') {
      this.returnMode = this.mode;
    }
    this.mode = 'reference';
    this.clearHighlights();
    this.render();
  }

  private backFromReference(): void {
    if (this.returnMode === 'steps') {
      this.mode = 'steps';
      const step = TUTORIAL_STEPS[this.stepIndex];
      if (step) {
        this.applyHighlights(step.highlights, step.bannersFocus);
      }
      this.render();
      return;
    }
    if (this.returnMode === 'completed') {
      this.enterCompletedMode();
      return;
    }
    this.start('steps', this.meta);
  }

  private clearAutoAdvanceTimer(): void {
    if (this.autoAdvanceTimer !== null) {
      window.clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
  }

  private clearHighlights(): void {
    for (const el of this.highlightedEls) {
      el.classList.remove('tutorial-spotlight');
    }
    this.highlightedEls.clear();
    delete this.root.dataset.tutorialBanners;
  }

  private applyHighlights(
    selectors: readonly string[],
    bannersFocus: 'none' | 'ming' | 'jin',
  ): void {
    this.clearHighlights();
    if (bannersFocus !== 'none') {
      this.root.dataset.tutorialBanners = bannersFocus;
    }
    for (const sel of selectors) {
      const nodes = this.root.querySelectorAll(sel);
      nodes.forEach((node) => {
        node.classList.add('tutorial-spotlight');
        this.highlightedEls.add(node);
      });
    }
  }

  private render(): void {
    if (this.mode === 'hidden') {
      this.dockEl.classList.add('hidden');
      this.dockEl.innerHTML = '';
      return;
    }

    this.dockEl.classList.remove('hidden');

    if (this.mode === 'steps') {
      const step = TUTORIAL_STEPS[this.stepIndex];
      const showPauseSeal = Boolean(step.showPauseSeal && this.meta.paused);
      const allDone = step.tasks.every((t) => this.doneTaskIds.has(t.id));
      const isFirst = this.stepIndex === 0;
      const isLast = this.stepIndex === TUTORIAL_STEPS.length - 1;
      const capPct = Math.max(0, Math.min(100, Math.round(this.meta.captureProgress * 100)));

      const dotsHtml = TUTORIAL_STEPS.map((s, i) => {
        const cls =
          i === this.stepIndex ? 'active' : i < this.stepIndex ? 'passed' : '';
        return `<span class="tut-dot ${cls}" title="${s.title}"></span>`;
      }).join('');

      const tasksHtml = step.tasks
        .map((t) => {
          const done = this.doneTaskIds.has(t.id);
          const badge = this.taskBadgeMap.get(t.id);
          return `<div class="tutorial-task${done ? ' done' : ''}">
            <span class="tut-task-mark">${done ? '✓' : '○'}</span>
            <span class="tut-task-label">${t.label}</span>
            ${badge ? `<span class="seal-badge gold">${badge}</span>` : ''}
          </div>`;
        })
        .join('');

      const captureHtml = step.showCaptureBar
        ? `<div class="tut-capture-progress">
            <div class="tut-capture-head">
              <span>东侧木寨占领进度</span>
              <span class="tut-capture-pct">${capPct}%</span>
            </div>
            <div class="tut-capture-track">
              <div class="tut-capture-fill" style="width: ${capPct}%"></div>
            </div>
          </div>`
        : '';

      this.dockEl.innerHTML = `
        <div class="tutorial-card woodblock-panel">
          <span class="corner-ornament tl"></span>
          <span class="corner-ornament tr"></span>
          <span class="corner-ornament bl"></span>
          <span class="corner-ornament br"></span>

          <div class="tutorial-head">
            <div class="tutorial-head-left">
              <span class="seal-badge filled">${step.tag}</span>
              ${
                showPauseSeal
                  ? '<span class="seal-badge gold">演练暂缓中 · 敌军未动</span>'
                  : ''
              }
            </div>
            <div class="tutorial-head-actions">
              <button type="button" class="tut-link-btn" data-tut-action="open-ref">键位表</button>
              <button type="button" class="tut-link-btn" data-tut-action="enter-battle" title="直接开赴第一关萨尔浒">直赴实战</button>
              <button type="button" class="tut-link-btn" data-tut-action="close" title="隐藏引导 [F1]">隐藏</button>
            </div>
          </div>

          <h3 class="tutorial-title">${step.title}</h3>
          <p class="tutorial-body">${step.bodyHtml}</p>
          <div class="tutorial-tip">${step.tip}</div>
          <div class="tutorial-tasks">${tasksHtml}</div>
          ${captureHtml}

          <div class="tutorial-footer">
            <div class="tutorial-dots" aria-label="引导进度 ${this.stepIndex + 1}/${TUTORIAL_STEPS.length}">
              ${dotsHtml}
              <span class="tut-step-num">${this.stepIndex + 1}/${TUTORIAL_STEPS.length}</span>
            </div>
            <div class="tutorial-nav-btns">
              ${
                isFirst
                  ? ''
                  : '<button type="button" class="hud-btn" data-tut-action="prev">上一步</button>'
              }
              <button type="button" class="hud-btn${allDone ? ' active' : ''}" data-tut-action="next">
                ${isLast ? '完成操演' : allDone ? '下一步 ›' : '跳过本步'}
              </button>
            </div>
          </div>
        </div>
      `;
      return;
    }

    if (this.mode === 'completed') {
      this.dockEl.innerHTML = `
        <div class="tutorial-card woodblock-panel">
          <span class="corner-ornament tl"></span>
          <span class="corner-ornament tr"></span>
          <span class="corner-ornament bl"></span>
          <span class="corner-ornament br"></span>

          <div class="tutorial-head">
            <div class="tutorial-head-left">
              <span class="seal-badge gold">新军操演毕</span>
              <span class="seal-badge">可继攻木寨或直赴实战</span>
            </div>
            <div class="tutorial-head-actions">
              <button type="button" class="tut-link-btn" data-tut-action="close">隐藏</button>
            </div>
          </div>

          <h3 class="tutorial-title">操作指引已备 · 诸营听令出战</h3>
          <ul class="tutorial-summary-list">
            <li><strong>攻克木寨</strong>：清空东侧假想敌并进驻东侧<strong>敌军木寨</strong>旗台，即可获「攻寨告捷」并解锁入战。</li>
            <li><strong>登墙与协同</strong>：弓手/火铳按 <span class="tut-kbd">G</span> 或右键营垒登墙获<strong>登墙俯射</strong>与<strong>女墙掩护</strong>；长枪 <span class="tut-kbd">H</span> 拒骑护门，藤牌遮矢，骑营锋矢侧冲。</li>
            <li><strong>随时查阅</strong>：在正式战场中点顶栏<strong>「引导」</strong>或按 <span class="tut-kbd">F1</span> 可弹出键位与地形营垒协同速查表。</li>
          </ul>

          <div class="tutorial-footer">
            <button type="button" class="hud-btn" data-tut-action="open-ref">键位速查</button>
            <div class="tutorial-nav-btns">
              <button type="button" class="hud-btn" data-tut-action="finish">继续攻寨</button>
              <button type="button" class="hud-btn active" data-tut-action="enter-battle">进入实战（萨尔浒）</button>
            </div>
          </div>
        </div>
      `;
      return;
    }

    // mode === 'reference'
    const isTraining = this.meta.scenario === 'training';
    const backAction =
      this.returnMode === 'steps' || this.returnMode === 'completed'
        ? 'back-from-ref'
        : 'restart-steps';
    const backLabel =
      this.returnMode === 'steps'
        ? '返回操演'
        : this.returnMode === 'completed'
          ? '返回结业'
          : '重温引导';

    const groupsHtml = KEY_REF_GROUPS.map(
      (grp) => `
      <div class="tut-ref-group">
        <div class="tut-ref-group-title">${grp.title}</div>
        ${grp.items
          .map(
            ([k, desc]) => `
          <div class="tut-ref-row">
            <span class="tut-kbd">${k}</span>
            <span class="tut-ref-desc">${desc}</span>
          </div>
        `,
          )
          .join('')}
      </div>
    `,
    ).join('');

    const footerActionsHtml = isTraining
      ? `<button type="button" class="hud-btn" data-tut-action="${backAction}">${backLabel}</button>
         <button type="button" class="hud-btn" data-tut-action="enter-battle">直赴实战</button>
         <button type="button" class="hud-btn active" data-tut-action="close">关闭</button>`
      : `<button type="button" class="hud-btn" data-tut-action="enter-training">前往新手训练场</button>
         <button type="button" class="hud-btn active" data-tut-action="close">关闭</button>`;

    this.dockEl.innerHTML = `
      <div class="tutorial-card ref-mode woodblock-panel">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>

        <div class="tutorial-head">
          <div class="tutorial-head-left">
            <span class="seal-badge filled">键位速查表</span>
            <span class="seal-badge">${isTraining ? '演武校场操典' : '正式战场不中断速查'}</span>
          </div>
          <div class="tutorial-head-actions">
            <button type="button" class="tut-link-btn" data-tut-action="close">关闭</button>
          </div>
        </div>

        <div class="tutorial-ref-grid">${groupsHtml}</div>

        <div class="tut-synergy-box">
          <div class="tut-ref-group-title">1619 兵种 × 营垒 × 地形 Plus 协同</div>
          <div class="tut-synergy-items">
            <span><strong>步营弓手</strong>：笠形铁盔配角弓，高抛越墙弧射、不惧风沙；</span>
            <span><strong>登墙俯射</strong>：弓铳登土垣/护滩垒射程+28%（敌台+38%）、伤+20%、免骑兵践踏；</span>
            <span><strong>女墙掩护</strong>：墙上守军受正面远程伤 -55%；</span>
            <span><strong>守门协同</strong>：城门未破16m内友军士气与抗冲 +20%、守墙集火攻门敌军 +15%；</span>
            <span><strong>居高临下</strong>：高差≥3.5m 增程+22%、俯冲近战+25%（仰攻耗疲+45%）；</span>
            <span><strong>半渡受击 / 林木阻骑</strong>：浅滩受射伤 +25% 且阻火铳骑冲；林间步弓减伤30%、骑兵减速冲锋削弱40%。</span>
          </div>
        </div>

        <div class="tutorial-footer">
          <span class="tut-ref-footnote">按 F1 或点击顶栏「引导」可随时开关本面板</span>
          <div class="tutorial-nav-btns">${footerActionsHtml}</div>
        </div>
      </div>
    `;
  }
}
