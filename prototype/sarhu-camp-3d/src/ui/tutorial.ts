import type { ScenarioId, TrainingDrillId } from '../shared/contracts';
import { COUNTER_MATRIX_ROWS } from '../shared/unitCounters';

export type TutorialAction =
  | 'camera_move'
  | 'camera_zoom_or_rotate'
  | 'select_squad'
  | 'move_order'
  | 'move_line'
  | 'ground_fire'
  | 'training_posture'
  | 'formation_shape'
  | 'tactical_cmd'
  | 'fire_mode_toggled'
  | 'los_cleared'
  | 'wagon_fired'
  | 'attack_order'
  | 'drill_cleared'
  | 'drill_failed'
  | 'camp_captured';

export type TutorialMode = 'hidden' | 'steps' | 'completed' | 'reference';
export type ReferenceTab = 'counters' | 'keys';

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
  trainingDrillId?: TrainingDrillId | null;
  trainingDrillCleared?: boolean;
  trainingDrillFailed?: boolean;
}

export interface TutorialCallbacks {
  onStepEnter?: (stepId: string, stepIndex: number) => void;
  onLoadDrill?: (drillId: TrainingDrillId) => void;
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

interface CounterFormulaChip {
  tone: 'strong' | 'weak' | 'synergy';
  text: string;
}

interface TutorialStepDef {
  id: TrainingDrillId;
  shortName: string;
  tag: string;
  title: string;
  bodyHtml: string;
  tip: string;
  counters: readonly CounterFormulaChip[];
  tasks: readonly TutorialTaskDef[];
  highlights: readonly string[];
  bannersFocus: 'none' | 'ming' | 'jin';
  showPauseSeal?: boolean;
  showCaptureBar?: boolean;
}

export const TUTORIAL_DONE_STORAGE_KEY = 'sarhu_tutorial_done_v1';

const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'basics', shortName: '一·点兵', tag: '幕一 · 千总点兵', title: '点齐十阵，向东行军',
    bodyHtml: '十位把总各领百人。<strong>Ctrl+A</strong> 全选 → <strong>快速行军</strong> → 右键东侧空地，向东行进十米。暂停时按空格开操。',
    tip: '', counters: [],
    tasks: [
      { id: 'march', label: '下达快速行军阵势', actions: ['training_posture'] },
      { id: 'mv', label: '右键地面向东行军', actions: ['move_order', 'move_line'] },
      { id: 'ready', label: '十阵完成本幕行军', actions: ['drill_cleared'] },
    ],
    highlights: ['[data-action="select-all"]', '[data-posture="march"]'], bannersFocus: 'ming', showPauseSeal: true,
  },
  {
    id: 'drill_shield_spear', shortName: '二·集结', tag: '幕二 · 牌枪集结', title: '三支牌枪阵在场中央站稳',
    bodyHtml: '选中一至三把总，右键操场中央（0, 0），等各阵到位后再点击底栏<strong>防御</strong>，观察各阵收拢。',
    tip: '待三阵到位站稳后进入下一幕。', counters: [],
    tasks: [
      { id: 'defend', label: '为牌枪阵下达防御阵势', actions: ['training_posture'] },
      { id: 'ready', label: '三阵在操场中央完成集结', actions: ['drill_cleared'] },
    ], highlights: ['[data-posture="defend"]'], bannersFocus: 'ming',
  },
  {
    id: 'drill_fire_archer', shortName: '三·弓射', tag: '幕三 · 弓阵点射', title: '先到弓阵旗，再射箭靶',
    bodyHtml: '按 4 选四把总，右键移到黄色弓阵旗。到位后点击<strong>指定地面</strong>，再<strong>左键点红色箭靶中心</strong>。看准落点，观察一轮箭雨。',
    tip: '射程外可重新选点。按 Esc 退出瞄准。', counters: [],
    tasks: [
      { id: 'fire', label: '向指定地面下达一轮弓射', actions: ['ground_fire'] },
      { id: 'ready', label: '弓阵完成本轮射击', actions: ['drill_cleared'] },
    ], highlights: ['[data-action="ground-fire"]'], bannersFocus: 'ming',
  },
  {
    id: 'drill_cavalry', shortName: '四·马队', tag: '幕四 · 马队集结', title: '调八把总前往骑兵集合旗',
    bodyHtml: '按 8 选八把总，右键点黄色骑兵集合旗。舆图上的黄圈也标出了旗位。',
    tip: '观察另一支马队的番号与阵势，它应留在原地待命。', counters: [],
    tasks: [
      { id: 'move', label: '下达移动军令', actions: ['move_order', 'move_line'] },
      { id: 'ready', label: '八把总抵达集合旗', actions: ['drill_cleared'] },
    ], highlights: ['[data-posture="march"]', '[data-posture="attack"]'], bannersFocus: 'ming',
  },
  {
    id: 'drill_wagon_artillery', shortName: '五·炮击', tag: '幕五 · 车营点射', title: '驻车向露天靶地射击一轮',
    bodyHtml: '按 0 选十把总，右键移到黄色炮位旗。到位后，点击<strong>指定地面</strong>，再<strong>左键点红色炮靶中心</strong>，观察一轮炮击的弹着。',
    tip: '要再打一轮，重新指定落点。', counters: [],
    tasks: [
      { id: 'fire', label: '向指定地面下达一轮炮击', actions: ['ground_fire'] },
      { id: 'ready', label: '车营完成本轮射击', actions: ['drill_cleared'] },
    ], highlights: ['[data-action="ground-fire"]'], bannersFocus: 'ming',
  },
  {
    id: 'final_assault', shortName: '六·会操', tag: '幕六 · 十阵会操', title: '率十阵赴东侧露天会操线',
    bodyHtml: '按 <strong>Ctrl+A</strong> 全选十阵，依次切换<strong>快速行军、防御、攻击</strong>。保持攻击阵，右键东侧两面界旗之间的地面，下令会合。',
    tip: '从舆图定位东侧界旗。各阵依次到位后，查看下方集结进度。', counters: [],
    tasks: [
      { id: 'posture', label: '向十阵下达阵势军令', actions: ['training_posture'] },
      { id: 'muster', label: '十阵操演三阵势并在东侧会合', actions: ['camp_captured', 'drill_cleared'] },
    ], highlights: ['[data-action="select-all"]', '[data-posture]'], bannersFocus: 'ming', showCaptureBar: true,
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
      ['F / B · Alt+G · 舆图', '定位先锋 / 退路 / 河口'],
    ],
  },
  {
    title: '点选与编队',
    items: [
      ['左键点兵 / 双击', '选营 / 双击只选当前这一队'],
      ['左键拖动框选', '框选多支方阵编队'],
      ['Shift + 左键 / Esc', '加选部队 / 退出或取消'],
      ['1–9/0 · Ctrl+1–9/0', '选营(双击定焦) / 设编组'],
    ],
  },
  {
    title: '调兵与阵法',
    items: [
      ['右键地面 / 点舆图', '行军（Shift+右键设路标）'],
      ['右键拖线 / L·Ctrl', '各队并列结阵 / 锁阵（拖线将重新结阵）'],
      ['M+左键 / 右键敌阵', '推进接敌 / 集火冲锋'],
      ['Z · V · N', '轮换阵法 / 切弹种·齐射 / 停火'],
    ],
  },
  {
    title: '地面军令',
    items: [
      ['H / C / T / X', '守阵 / 冲锋 / 集火 / 止步'],
      ['第一关 · 地面冲刺', '右键地面后按 C 加速；待命且无近敌时可先 C 再右键。有箭的弓手和有火器的部队仍行军到点。'],
      ['R', '按 R 沿西南撤离路线突围'],
      ['Space · [ / ] · F1', '暂停 / 1×–4× / 克制图谱'],
    ],
  },
];

const TRAINING_ORDER_KEYS: typeof KEY_REF_GROUPS = [
  ...KEY_REF_GROUPS.slice(0, 2),
  { title: '校场军令', items: [
    ['Ctrl+A', '全选方阵'], ['底栏阵势按钮', '快速行军 / 防御 / 攻击'],
    ['右键地面', '移往所指位置'], ['指定地面 → 左键', '弓阵或车营向该点射击一轮'],
    ['Esc', '退出瞄准'], ['空格', '暂停或继续演练'],
  ] },
];

export class TutorialController {
  private readonly root: HTMLElement;
  private readonly callbacks: TutorialCallbacks;
  private readonly dockEl: HTMLElement;

  private mode: TutorialMode = 'hidden';
  private refTab: ReferenceTab = 'counters';
  private returnMode: 'steps' | 'completed' | null = null;
  private stepIndex = 0;
  private savedStepIndex: number | null = null;
  private savedDoneTaskIds = new Set<string>();
  private savedTaskBadgeMap = new Map<string, string>();
  private meta: TutorialMeta = {
    paused: true,
    simSpeed: 2,
    scenario: 'sarhu',
    captureProgress: 0,
    hasEngagedEnemy: false,
    trainingDrillId: null,
    trainingDrillCleared: false,
    trainingDrillFailed: false,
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
    this.dockEl.setAttribute('aria-label', '兵种克制实战演武与图谱');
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
          this.close('finished', this.meta.simSpeed > 2, true);
          break;
        case 'prev':
          this.prevStep();
          break;
        case 'next':
          this.nextStep();
          break;
        case 'jump-step': {
          const idx = Number(target.dataset.stepIdx);
          if (Number.isInteger(idx) && idx >= 0 && idx < TUTORIAL_STEPS.length) {
            this.enterStep(idx, true);
          }
          break;
        }
        case 'replay-drill':
          this.enterStep(this.stepIndex, true);
          break;
        case 'open-ref':
          this.refTab = 'counters';
          this.openReference();
          break;
        case 'switch-ref-tab': {
          const tab = target.dataset.refTab;
          if (tab === 'counters' || tab === 'keys') {
            this.refTab = tab;
            this.render();
          }
          break;
        }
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
        trainingDrillId: meta.trainingDrillId ?? this.meta.trainingDrillId,
        trainingDrillCleared: meta.trainingDrillCleared ?? this.meta.trainingDrillCleared,
        trainingDrillFailed: meta.trainingDrillFailed ?? this.meta.trainingDrillFailed,
      };
    }

    if (mode === 'steps') {
      this.mode = 'steps';
      this.returnMode = null;
      if (options?.resume && this.savedStepIndex !== null) {
        this.resumeSavedStep(this.savedStepIndex);
      } else {
        this.resetProgress();
        this.enterStep(0, true);
      }
      return;
    }

    if (mode === 'completed') {
      this.enterCompletedMode();
      return;
    }

    this.returnMode = null;
    this.mode = 'reference';
    this.refTab = 'counters';
    this.clearHighlights();
    this.render();
  }

  public syncMeta(meta: Partial<TutorialMeta>): void {
    const nextPaused = meta.paused ?? this.meta.paused;
    const nextSpeed = meta.simSpeed ?? this.meta.simSpeed;
    const nextScenario = meta.scenario ?? this.meta.scenario;
    const nextCapture = meta.captureProgress ?? this.meta.captureProgress;
    const nextEngaged = meta.hasEngagedEnemy ?? this.meta.hasEngagedEnemy;
    const nextDrillId =
      meta.trainingDrillId !== undefined ? meta.trainingDrillId : this.meta.trainingDrillId;
    const nextCleared = meta.trainingDrillCleared ?? this.meta.trainingDrillCleared;
    const nextFailed = meta.trainingDrillFailed ?? this.meta.trainingDrillFailed;

    const prevCapturePct = Math.round(this.meta.captureProgress * 100);
    const nextCapturePct = Math.round(nextCapture * 100);
    const structuralChange =
      nextPaused !== this.meta.paused ||
      nextSpeed !== this.meta.simSpeed ||
      nextScenario !== this.meta.scenario ||
      nextDrillId !== this.meta.trainingDrillId ||
      nextCleared !== this.meta.trainingDrillCleared ||
      nextFailed !== this.meta.trainingDrillFailed;

    this.meta = {
      paused: nextPaused,
      simSpeed: nextSpeed,
      scenario: nextScenario,
      captureProgress: nextCapture,
      hasEngagedEnemy: nextEngaged,
      trainingDrillId: nextDrillId,
      trainingDrillCleared: nextCleared,
      trainingDrillFailed: nextFailed,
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
    if (meta) {
      this.meta = {
        paused: meta.paused ?? this.meta.paused,
        simSpeed: meta.simSpeed ?? this.meta.simSpeed,
        scenario: meta.scenario ?? this.meta.scenario,
        captureProgress: meta.captureProgress ?? this.meta.captureProgress,
        hasEngagedEnemy: meta.hasEngagedEnemy ?? this.meta.hasEngagedEnemy,
        trainingDrillId:
          meta.trainingDrillId !== undefined ? meta.trainingDrillId : this.meta.trainingDrillId,
        trainingDrillCleared: meta.trainingDrillCleared ?? this.meta.trainingDrillCleared,
        trainingDrillFailed: meta.trainingDrillFailed ?? this.meta.trainingDrillFailed,
      };
    }
    if (this.mode !== 'steps' || this.stepAdvancing) return;

    const step = TUTORIAL_STEPS[this.stepIndex];
    if (!step || this.meta.scenario !== 'training' || this.meta.trainingDrillId !== step.id) return;

    let progressed = false;
    for (const task of step.tasks) {
      if (this.doneTaskIds.has(task.id)) continue;
      if (task.actions.includes(action)) {
        this.doneTaskIds.add(task.id);
        if (task.id === 'mv' && action === 'move_line') {
          this.taskBadgeMap.set('mv', '已拉阵部署');
        } else if (action === 'los_cleared') {
          this.taskBadgeMap.set(task.id, '射界已通');
        } else if (action === 'wagon_fired') {
          this.taskBadgeMap.set(task.id, '佛郎机轰鸣');
        } else if (action === 'drill_cleared') {
          this.taskBadgeMap.set(task.id, '本幕告捷');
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
          this.enterStep(this.stepIndex + 1, true);
        }
      }, isFinal ? 750 : 1200);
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
    this.enterStep(this.stepIndex - 1, true);
  }

  private nextStep(): void {
    if (this.mode !== 'steps') return;
    this.clearAutoAdvanceTimer();
    if (this.stepIndex >= TUTORIAL_STEPS.length - 1) {
      if (TUTORIAL_STEPS[this.stepIndex].tasks.every(task => this.doneTaskIds.has(task.id))) {
        this.enterCompletedMode();
      }
    } else {
      this.enterStep(this.stepIndex + 1, true);
    }
  }

  private enterStep(idx: number, reloadDrill = true): void {
    this.clearAutoAdvanceTimer();
    this.stepAdvancing = false;
    this.stepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, idx));
    this.doneTaskIds.clear();
    this.taskBadgeMap.clear();
    const step = TUTORIAL_STEPS[this.stepIndex];
    if (reloadDrill) {
      this.meta.trainingDrillId = step.id;
      this.meta.trainingDrillCleared = false;
      this.meta.trainingDrillFailed = false;
      this.callbacks.onLoadDrill?.(step.id);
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

      const syllabusHtml = TUTORIAL_STEPS.map((s, i) => {
        const cls =
          i === this.stepIndex ? 'active' : i < this.stepIndex ? 'passed' : '';
        return `<button type="button" class="tut-syllabus-pill ${cls}" data-tut-action="jump-step" data-step-idx="${i}" title="跳转至${s.tag}">${s.shortName}</button>`;
      }).join('');

      const countersHtml = step.counters
        .map((c) => `<span class="tut-counter-chip ${c.tone}">${c.text}</span>`)
        .join('');

      const statusBannerHtml = this.meta.trainingDrillFailed
        ? `<div class="tut-fail-banner">⚠ 本幕兵力耗尽失利：请对照克制提示调整阵型，点右上「<strong>重演本幕</strong>」再试！</div>`
        : this.meta.trainingDrillCleared && step.id !== 'final_assault'
          ? `<div class="tut-clear-banner">✓ 本幕操演已达标。</div>`
          : '';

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
              <span>东侧界旗集结进度</span>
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

          <div class="tut-syllabus" aria-label="演武六幕课程导航">
            ${syllabusHtml}
          </div>

          <div class="tutorial-head">
            <div class="tutorial-head-left">
              <span class="seal-badge filled">${step.tag}</span>
              ${
                showPauseSeal
                  ? '<span class="seal-badge gold">暂停 · 空格开操</span>'
                  : ''
              }
            </div>
            <div class="tutorial-head-actions">
              <button type="button" class="tut-link-btn" data-tut-action="replay-drill" title="重置本幕双方阵位重新演练">重演本幕</button>
              <button type="button" class="tut-link-btn" data-tut-action="open-ref" title="查看六幕操典与校场键位">校场操典</button>
              <button type="button" class="tut-link-btn" data-tut-action="enter-battle" title="直接开赴第一关萨尔浒">直赴实战</button>
              <button type="button" class="tut-link-btn" data-tut-action="close" title="隐藏引导 [F1]">隐藏</button>
            </div>
          </div>

          ${isFirst ? '' : `<h3 class="tutorial-title">${step.title}</h3>`}
          ${countersHtml ? `<div class="tut-counter-strip">${countersHtml}</div>` : ''}
          <p class="tutorial-body">${step.bodyHtml}</p>
          ${step.tip ? `<div class="tutorial-tip">${step.tip}</div>` : ''}
          ${statusBannerHtml}
          ${isFirst ? `<div aria-label="点兵进度">${step.tasks.map((task, index) =>
            `<span class="seal-badge${this.doneTaskIds.has(task.id) ? ' gold' : ''}" title="${task.label}">${this.doneTaskIds.has(task.id) ? '✓' : '○'} ${['换阵', '行军', '到位'][index]}</span>`).join(' ')}</div>`
            : `<div class="tutorial-tasks">${tasksHtml}</div>`}
          ${captureHtml}

          <div class="tutorial-footer">
            <div class="tutorial-dots" aria-label="演武进度 ${this.stepIndex + 1}/${TUTORIAL_STEPS.length}">
              <span class="tut-step-num">第 ${this.stepIndex + 1} / ${TUTORIAL_STEPS.length} 幕</span>
            </div>
            <div class="tutorial-nav-btns">
              ${
                isFirst
                  ? ''
                  : '<button type="button" class="hud-btn" data-tut-action="prev">上一幕</button>'
              }
              <button type="button" class="hud-btn${allDone ? ' active' : ''}" data-tut-action="next" ${isLast && !allDone ? 'disabled' : ''}>
                ${isLast ? '完成操演' : allDone ? '下一幕 ›' : '跳至下一幕'}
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
              <span class="seal-badge gold">六幕演武毕</span>
              <span class="seal-badge">东侧界旗已集结</span>
            </div>
            <div class="tutorial-head-actions">
              <button type="button" class="tut-link-btn" data-tut-action="close">隐藏</button>
            </div>
          </div>

          <h3 class="tutorial-title">千总十阵会操完毕</h3>
          <ul class="tutorial-summary-list">
            <li><strong>调阵</strong>　快速行军、防御、攻击可对单阵或全军下令。</li>
            <li><strong>点射</strong>　选弓阵或车营，点击「指定地面」再左键点地，每令射击一轮。</li>
            <li><strong>随时查阅</strong>：在第一关实战中按 <span class="tut-kbd">F1</span> 可随时呼出「兵种克制与协同图谱」与键位速查。</li>
          </ul>

          <div class="tutorial-footer">
            <button type="button" class="hud-btn" data-tut-action="open-ref">兵种图谱</button>
            <div class="tutorial-nav-btns">
              <button type="button" class="hud-btn" data-tut-action="finish">继续演练</button>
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
        ? '返回演武'
        : this.returnMode === 'completed'
          ? '返回结业'
          : '重开六幕教学';

    const countersTableHtml = isTraining ? `
      <div class="tut-counter-table">
        ${TUTORIAL_STEPS.map(step => `<div class="tut-counter-row">
          <div class="tut-cr-name">${step.tag}</div><div class="tut-cr-rule">${step.bodyHtml}</div>
        </div>`).join('')}
      </div>` : `
      <div class="tut-counter-table">
        ${COUNTER_MATRIX_ROWS.map(
          (row) => `
          <div class="tut-counter-row">
            <div class="tut-cr-name">${row.unitName}</div>
            <div class="tut-cr-badges">
              <span class="tut-counter-chip strong">克制：${row.bestTarget}</span>
              <span class="tut-counter-chip weak">忌惮：${row.avoidTarget}</span>
            </div>
            <div class="tut-cr-rule">${row.tacticalRule}</div>
          </div>
        `,
        ).join('')}
      </div>
      <div class="tut-synergy-rules">
        <span><strong>⛔ 射界受阻</strong>：鸟铳被密阵友军正挡输出锐减，须拉侧翼或占 Δh≥1.8m 高地。</span>
        <span><strong>🛡 前排掩护</strong>：刀盾/长枪/战骑护在前方可稳住鸟铳/步弓/炮车士气，避免孤立遭骑冲崩溃。</span>
      </div>
    `;

    const groupsHtml = (isTraining ? TRAINING_ORDER_KEYS : KEY_REF_GROUPS).map(
      (grp) => `
      <div class="tut-ref-group">
        <div class="tut-ref-group-title">${grp.title}</div>
        ${grp.items
          .map(([k, desc]) => {
            const shown =
              isTraining && desc.includes('双击只选当前这一队') ? '选营 / 双击全选同兵种' : desc;
            return `
          <div class="tut-ref-row">
            <span class="tut-kbd">${k}</span>
            <span class="tut-ref-desc">${shown}</span>
          </div>
        `;
          })
          .join('')}
      </div>
    `,
    ).join('');

    const footerActionsHtml = isTraining
      ? `<button type="button" class="hud-btn" data-tut-action="${backAction}">${backLabel}</button>
         <button type="button" class="hud-btn" data-tut-action="enter-battle">直赴实战</button>
         <button type="button" class="hud-btn active" data-tut-action="close">关闭</button>`
      : `<button type="button" class="hud-btn" data-tut-action="enter-training">前往六幕演武教学</button>
         <button type="button" class="hud-btn active" data-tut-action="close">关闭</button>`;

    this.dockEl.innerHTML = `
      <div class="tutorial-card ref-mode woodblock-panel">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>

        <div class="tutorial-head">
          <div class="tutorial-head-left">
            <span class="seal-badge filled">兵种克制与操作图谱</span>
            <span class="seal-badge">${isTraining ? '千总十阵操典' : '萨尔浒战局不中断速查'}</span>
          </div>
          <div class="tutorial-head-actions">
            <button type="button" class="tut-link-btn" data-tut-action="close">关闭</button>
          </div>
        </div>

        <div class="tut-ref-tabs" role="tablist">
          <button type="button" class="tut-ref-tab${this.refTab === 'counters' ? ' active' : ''}" data-tut-action="switch-ref-tab" data-ref-tab="counters">${isTraining ? '六幕操典' : '兵种克制总表'}</button>
          <button type="button" class="tut-ref-tab${this.refTab === 'keys' ? ' active' : ''}" data-tut-action="switch-ref-tab" data-ref-tab="keys">键位速查表</button>
        </div>

        ${this.refTab === 'counters' ? countersTableHtml : `<div class="tutorial-ref-grid">${groupsHtml}</div>`}

        <div class="tutorial-footer">
          <span class="tut-ref-footnote">按 F1 可随时呼出或收起本图谱</span>
          <div class="tutorial-nav-btns">
            ${footerActionsHtml}
          </div>
        </div>
      </div>
    `;
  }
}
