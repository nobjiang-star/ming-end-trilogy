import type { ScenarioId, TrainingDrillId } from '../shared/contracts';
import { COUNTER_MATRIX_ROWS } from '../shared/unitCounters';

export type TutorialAction =
  | 'camera_move'
  | 'camera_zoom_or_rotate'
  | 'select_squad'
  | 'move_order'
  | 'move_line'
  | 'formation_shape'
  | 'tactical_cmd'
  | 'fire_mode_toggled'
  | 'garrison_order'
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
    id: 'basics',
    shortName: '一·六营',
    tag: '幕一 · 点将拉阵与六营编成',
    title: '点将列阵 · 认清六营职责',
    bodyHtml:
      '我军编设<strong>六营</strong>（按 <span class="tut-kbd">1–6</span> 或 <span class="tut-kbd">Ctrl+A</span> 全选，其中 <strong>6 号</strong>为<strong>车营·佛郎机炮车</strong>）。选中后<strong>右键校场空地</strong>或<strong>按住右键拖线</strong>，观察盾、枪、铳、弓、炮车、战骑自动分层列阵；点右上「<strong>兵种图谱</strong>」可随时对照完整克制表。',
    tip: '本幕假想敌暂缓出击：先拖线拉出阵线，再按 W A S D / 滚轮 / Q·E 巡视炮车与木寨墙。',
    counters: [
      { tone: 'synergy', text: '阵序：圆牌(前) → 长枪(次) → 火铳(中) → 步弓(后) → 炮车(压阵) + 战骑(两翼)' },
    ],
    tasks: [
      {
        id: 'sel',
        label: '点选红旗牌或按 1–6 / Ctrl+A 选中演武六营',
        actions: ['select_squad'],
      },
      {
        id: 'mv',
        label: '右键空地行军或按住右键拖线拉阵',
        actions: ['move_order', 'move_line'],
      },
    ],
    highlights: ['.hud-squad-rail', '[data-action="select-all"]'],
    bannersFocus: 'ming',
    showPauseSeal: true,
  },
  {
    id: 'drill_shield_spear',
    shortName: '二·盾枪',
    tag: '幕二 · 盾抗箭雨 · 枪拒铁骑',
    title: '圆牌抗箭 · 长枪拒马',
    bodyHtml:
      '对面八旗弓步正在攒射、八旗旗骑即将正面突击！请选中<strong>圆牌刀盾</strong>切<strong>密阵</strong>(<span class="tut-kbd">Z</span>)顶在前沿吸收箭雨（减伤 72%），并令<strong>步营长枪</strong>按 <span class="tut-kbd">H</span> <strong>守阵拒骑</strong>迎撞敌骑！',
    tip: '无盾长枪直接吃箭掉血极快，必须由圆牌刀盾护在前面；反之敌骑撞上 H 守阵长枪会触发 2.35× 拒马反伤与失衡硬直。',
    counters: [
      { tone: 'strong', text: '圆牌刀盾 ▸克▸ 八旗弓步（正面64%格挡减伤72%）' },
      { tone: 'strong', text: '长枪 H守阵 ▸2.35×拒马▸ 八旗旗骑（反冲失衡）' },
    ],
    tasks: [
      {
        id: 'brace_form',
        label: '切一次密阵(Z)或下达守阵拒骑(H)军令',
        actions: ['formation_shape', 'tactical_cmd'],
      },
      {
        id: 'clear_2',
        label: '以盾吸箭、长枪拒骑击溃来犯假想敌',
        actions: ['drill_cleared'],
      },
    ],
    highlights: ['.hud-command-dock .formation-strip', '[data-cmd="HOLD_FORMATION"]'],
    bannersFocus: 'none',
  },
  {
    id: 'drill_fire_archer',
    shortName: '三·铳弓',
    tag: '幕三 · 火铳破重甲 · 步弓登墙',
    title: '清净射界破重甲 · 高抛登墙压敌弓',
    bodyHtml:
      '重甲「<strong>巴牙喇</strong>」抗普通箭矢极强，而我军鸟铳此刻被刀盾正挡出现「<strong>⛔射界受阻</strong>」！请将<strong>火绳鸟铳</strong>拉向侧翼清净射界（可按 <span class="tut-kbd">V</span> 切<strong>齐射爆发</strong>），再选<strong>步弓</strong>按 <span class="tut-kbd">G</span> 或右键南侧【演武木寨墙】登墙俯射！',
    tip: '鸟铳 0.62 高破甲专克巴牙喇重步；步弓高抛曲射不受前排阻挡，登墙后射程 +28% 且获女墙掩护 -55% 远程伤。',
    counters: [
      { tone: 'strong', text: '火绳鸟铳 ▸0.62破甲克▸ 巴牙喇重步（需清净射界）' },
      { tone: 'synergy', text: '步弓 G登墙 ▸越阵曲射 +28%射程▸ 压制八旗弓步' },
      { tone: 'weak', text: '忌：拿步弓硬射重甲 / 鸟铳被密阵正挡平射' },
    ],
    tasks: [
      {
        id: 'los_or_v',
        label: '将鸟铳拉出侧翼解除「射界受阻」或按 V 切齐射',
        actions: ['los_cleared', 'fire_mode_toggled', 'move_order', 'move_line'],
      },
      {
        id: 'gar_arch',
        label: '选中步弓按 G（或右键木寨墙）演练登墙俯射',
        actions: ['garrison_order'],
      },
      {
        id: 'clear_3',
        label: '以鸟铳破甲与步弓曲射击溃巴牙喇与敌弓',
        actions: ['drill_cleared'],
      },
    ],
    highlights: ['[data-action="toggle-fire-mode"]', '[data-cmd="GARRISON"]'],
    bannersFocus: 'none',
  },
  {
    id: 'drill_cavalry',
    shortName: '四·战骑',
    tag: '幕四 · 边镇战骑绕翼切弓',
    title: '避实击虚 · 锋矢绕翼冲垮敌弓',
    bodyHtml:
      '敌重步守住南线，北翼却露出一队孤立的<strong>八旗弓步</strong>。切忌拿无马铠战骑正面硬撞重步！请先选中<strong>骑营战骑</strong>，切<strong>锋矢阵</strong>(<span class="tut-kbd">Z</span>)，然后<strong>右键点击北侧敌弓</strong>或按 <span class="tut-kbd">C</span> 发起侧翼冲锋！',
    tip: '骑营锋矢阵冲锋撞击伤 +35%、士气震慑 +40%，专打孤立无掩护的敌弓与敌后；正面步兵由我军长枪稳住即可。',
    counters: [
      { tone: 'strong', text: '战骑 锋矢+C冲锋 ▸克▸ 孤立八旗弓步' },
      { tone: 'weak', text: '忌：战骑正面硬撞巴牙喇重步或守阵长枪' },
    ],
    tasks: [
      {
        id: 'cav_charge',
        label: '为战骑切锋矢阵(Z)并右键北侧敌弓 / 按 C 冲锋',
        actions: ['formation_shape', 'attack_order', 'tactical_cmd'],
      },
      {
        id: 'clear_4',
        label: '配合长枪击溃敌弓与正面重步',
        actions: ['drill_cleared'],
      },
    ],
    highlights: ['[data-shape="special"]', '[data-cmd="CHARGE"]'],
    bannersFocus: 'jin',
  },
  {
    id: 'drill_wagon_artillery',
    shortName: '五·炮车',
    tag: '幕五 · 明军车营火炮与以车为城',
    title: '车营佛郎机炮车 · 铁弹破甲与长枪护翼',
    bodyHtml:
      '明军<strong>车营·佛郎机炮车</strong>已部署到位！正面 <strong>64m 铁弹</strong>（0.72 破甲 + 4.8m 溅射）正对压近的巴牙喇重步，且驻阵可为 <strong>11.5m 内友军</strong>提供【<strong>重车掩体</strong>】。敌骑正从北翼绕袭炮车，请按 <span class="tut-kbd">V</span> 体验切换<strong>虎蹲霰弹</strong>(36m)，并用<strong>长枪按 H 拦住敌骑</strong>！',
    tip: '车营重炮移速极慢且近战极弱，绝不可孤立无援！记住口诀：「炮轰重甲集群，枪护炮车两翼，V 切铁弹/霰弹」。',
    counters: [
      { tone: 'strong', text: '佛郎机炮车 ▸64m铁弹0.72破甲+溅射▸ 巴牙喇重步' },
      { tone: 'synergy', text: '以车为城 ▸11.5m重车掩体▸ 庇护身旁鸟铳减矢抗冲' },
      { tone: 'weak', text: '忌：无长枪护翼遭八旗旗骑绕后贴身' },
    ],
    tasks: [
      {
        id: 'wagon_fire_v',
        label: '炮车开火轰击敌重步，并按 V 体验切换铁弹/虎蹲霰弹',
        actions: ['wagon_fired', 'fire_mode_toggled'],
      },
      {
        id: 'protect_wagon',
        label: '指挥长枪护翼按 H 守阵拦截北侧绕翼敌骑',
        actions: ['tactical_cmd', 'attack_order'],
      },
      {
        id: 'clear_5',
        label: '轰散巴牙喇并守住车营击溃全部来敌',
        actions: ['drill_cleared'],
      },
    ],
    highlights: ['[data-action="toggle-fire-mode"]', '[data-cmd="HOLD_FORMATION"]'],
    bannersFocus: 'none',
  },
  {
    id: 'final_assault',
    shortName: '六·破寨',
    tag: '幕六 · 六营合操 · 破寨夺旗',
    title: '六营协同 · 轰破木寨夺旗告捷',
    bodyHtml:
      '综合作战考核！率领<strong>演武六营</strong>推进：刀盾与长枪护翼抗骑，鸟铳与<strong>车营炮车</strong>轰击寨门（炮火对木寨门 2.8× 破门伤）与巴牙喇重步，步弓曲射/登墙压敌弓，战骑绕侧清场，最终进驻<strong>东侧敌军木寨</strong>旗台完成占领！',
    tip: '左键悬停敌军旗牌会实时提示【克制 / 劣势】；完成占寨即可解锁「1619 萨尔浒·浑河」第一关。',
    counters: [
      { tone: 'strong', text: '全军协同：盾吸箭 · 枪护炮 · 铳炮破重甲 · 弓曲射 · 骑切翼' },
    ],
    tasks: [
      {
        id: 'atk_6',
        label: '按 Ctrl+A 全选六营并下达进攻 / 炮轰破门指令',
        actions: ['attack_order'],
      },
      {
        id: 'cap_6',
        label: '击溃五队守军并进驻东侧敌军木寨旗台（100%）',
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
      ['右键拖线 / L·Ctrl', '六营自动分层拉阵 / 锁阵'],
      ['M+左键 / 右键敌阵', '推进接敌 / 集火冲锋'],
      ['Z · V · N', '轮换阵法 / 切弹种·齐射 / 停火'],
    ],
  },
  {
    title: '军令与守垒',
    items: [
      ['H / C / T / X', '守阵 / 冲锋 / 集火 / 止步'],
      ['G / 右键营垒·旗牌', '弓铳登墙守垒·步营护门'],
      ['R', '西渡抚顺关【正式战场】'],
      ['Space · [ / ] · F1', '暂停 / 1×–4× / 克制图谱'],
    ],
  },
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
  private attackOrderedInSession = false;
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
        trainingDrillId:
          meta.trainingDrillId !== undefined ? meta.trainingDrillId : this.meta.trainingDrillId,
        trainingDrillCleared: meta.trainingDrillCleared ?? this.meta.trainingDrillCleared,
        trainingDrillFailed: meta.trainingDrillFailed ?? this.meta.trainingDrillFailed,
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
      this.enterCompletedMode();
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
    if (step.id === 'final_assault' && (this.attackOrderedInSession || this.meta.hasEngagedEnemy)) {
      this.doneTaskIds.add('atk_6');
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
          ? `<div class="tut-clear-banner">✓ 本幕克制演练告捷！已完成战法验证。</div>`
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

          <div class="tut-syllabus" aria-label="演武六幕课程导航">
            ${syllabusHtml}
          </div>

          <div class="tutorial-head">
            <div class="tutorial-head-left">
              <span class="seal-badge filled">${step.tag}</span>
              ${
                showPauseSeal
                  ? '<span class="seal-badge gold">演练暂缓 · 敌军未动</span>'
                  : ''
              }
            </div>
            <div class="tutorial-head-actions">
              <button type="button" class="tut-link-btn" data-tut-action="replay-drill" title="重置本幕双方阵位重新演练">重演本幕</button>
              <button type="button" class="tut-link-btn" data-tut-action="open-ref" title="查看兵种克制总表与键位">兵种图谱</button>
              <button type="button" class="tut-link-btn" data-tut-action="enter-battle" title="直接开赴第一关萨尔浒">直赴实战</button>
              <button type="button" class="tut-link-btn" data-tut-action="close" title="隐藏引导 [F1]">隐藏</button>
            </div>
          </div>

          <h3 class="tutorial-title">${step.title}</h3>
          <div class="tut-counter-strip">${countersHtml}</div>
          <p class="tutorial-body">${step.bodyHtml}</p>
          <div class="tutorial-tip">${step.tip}</div>
          ${statusBannerHtml}
          <div class="tutorial-tasks">${tasksHtml}</div>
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
              <button type="button" class="hud-btn${allDone ? ' active' : ''}" data-tut-action="next">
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
              <span class="seal-badge">已通晓兵种克制与车营协同</span>
            </div>
            <div class="tutorial-head-actions">
              <button type="button" class="tut-link-btn" data-tut-action="close">隐藏</button>
            </div>
          </div>

          <h3 class="tutorial-title">诸营皆通克制之法 · 可赴萨尔浒决战</h3>
          <ul class="tutorial-summary-list">
            <li><strong>正面扛线</strong>：圆牌刀盾结密阵(Z)吸箭护后排；步营长枪按 <span class="tut-kbd">H</span> 2.35× 拒马护翼反骑。</li>
            <li><strong>破甲压制</strong>：火绳鸟铳拉侧翼/高地破重甲（<span class="tut-kbd">V</span> 切齐射）；步弓越阵曲射或按 <span class="tut-kbd">G</span> 登墙；车营佛郎机炮车轰重步并以车为城。</li>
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

    const countersTableHtml = `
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
        <span><strong>⛔ 射界受阻</strong>：鸟铳被密阵友军正挡输出锐减，须拉侧翼或占 Δh≥1.8m 高地/登墙。</span>
        <span><strong>🛡 前排掩护</strong>：刀盾/长枪/战骑护在前方可稳住鸟铳/步弓/炮车士气，避免孤立遭骑冲崩溃。</span>
      </div>
    `;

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
            <span class="seal-badge">${isTraining ? '演武六营操典' : '萨尔浒战局不中断速查'}</span>
          </div>
          <div class="tutorial-head-actions">
            <button type="button" class="tut-link-btn" data-tut-action="close">关闭</button>
          </div>
        </div>

        <div class="tut-ref-tabs" role="tablist">
          <button type="button" class="tut-ref-tab${this.refTab === 'counters' ? ' active' : ''}" data-tut-action="switch-ref-tab" data-ref-tab="counters">兵种克制总表</button>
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
