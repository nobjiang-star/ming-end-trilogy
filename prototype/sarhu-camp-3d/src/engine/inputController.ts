import * as THREE from 'three';
import {
  type Faction,
  type ScenarioId,
  type SimulationState,
  type SquadCommand,
  type SquadSnapshot,
  type Vec2,
} from '../shared/contracts';
import {
  SOLDIER_FLOAT_STRIDE,
  decodeAlive,
  decodeFaction,
  type SoldierRenderBuffer,
} from './renderBuffer';
import type { ScenarioConfig } from './scenarioRegistry';

export interface RtsInputCallbacks {
  getCanvas: () => HTMLCanvasElement;
  getCamera: () => THREE.PerspectiveCamera;
  getTerrainMesh: () => THREE.Object3D;
  getScenarioConfig: () => ScenarioConfig;
  getState: () => Omit<SimulationState, 'soldiers'>;
  getRenderBuffer: () => SoldierRenderBuffer;
  isBriefingOpen: () => boolean;
  isInspectMode: () => boolean;
  isFinaleActive: () => boolean;
  isAttackMoveMode: () => boolean;
  findSquadAt: (wx: number, wz: number, faction?: Faction) => SquadSnapshot | null;

  onUnlockAudio: () => void;
  onStartBriefing: () => void;
  onSkipFinale: () => void;
  onResize: () => void;
  onRenderDirty: () => void;
  onHoverSquad: (sq: SquadSnapshot | null, hasMingSelected: boolean) => void;
  onFormationPreview: (
    active: boolean,
    start: Vec2,
    end: Vec2,
    facing: number,
    depthM?: number,
  ) => void;
  onOrbitDrag: (dx: number, dy: number) => void;
  onWheelZoom: (deltaY: number) => void;
  onLeftClickWorld: (pt: Vec2, shiftKey: boolean) => void;
  onLeftDoubleClickWorld: (pt: Vec2) => void;
  onBoxSelectSquads: (squadIds: string[], additive: boolean) => void;
  onRightClickMove: (
    pt: Vec2,
    opts: { appendWaypoint: boolean; preserveFormation: boolean },
  ) => void;
  onAttackMoveOrder: (pt: Vec2) => void;
  onRightDragLine: (start: Vec2, end: Vec2) => void;
  onRightClickAttack: (enemySquad: SquadSnapshot) => void;
  onSelectAllMing: () => void;
  onSelectDigitSquad: (digitIndex0Based: number, additive: boolean, doubleTap: boolean) => void;
  onSaveControlGroup: (groupIndex0Based: number) => void;
  onCommandKey: (cmd: SquadCommand) => void;
  onCycleFormationShape: () => void;
  onToggleFireAtWill: () => void;
  onToggleAttackMoveMode: () => void;
  onToggleLockFormation: () => void;
  onToggleWorldBanners: () => void;
  onEscape: () => void;
  onToggleInspect: () => void;
  onTogglePause: () => void;
  onToggleTutorial: () => void;
  onCycleSimSpeed: (dir: 1 | -1) => void;
  onFocusBookmark: (bookmark: 'vanguard' | 'fords' | 'camp', scenario: ScenarioId) => void;
}

/**
 * RTS 键鼠交互控制器（从 main.ts 抽离）。
 * 零逐帧临时 Vec3/Plane 分配，支持基于 SoA RenderBuffer 的 O(N) 框选投影。
 */
export class RtsInputController {
  private readonly cb: RtsInputCallbacks;
  private readonly selectionBoxEl: HTMLElement;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly fallbackPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly tmpPlaneHit = new THREE.Vector3();
  private readonly tmpProjVec = new THREE.Vector3();

  public readonly keysDown = new Set<string>();
  private pointerMode: 'none' | 'left' | 'right' | 'middle' | 'orbit' = 'none';
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerLastY = 0;
  private pointerMovedDist = 0;
  private startedOnBanner = false;
  private rightDragStartWorld: Vec2 | null = null;
  private rightDragLineActive = false;
  private lastDigitKey = '';
  private lastDigitTime = 0;
  private lastLeftClickTime = 0;
  private lastLeftClickX = 0;
  private lastLeftClickY = 0;
  private lastHoverCheckMs = 0;
  private disposed = false;

  private readonly insideCounts = new Int32Array(64);

  constructor(selectionBoxEl: HTMLElement, cb: RtsInputCallbacks) {
    this.selectionBoxEl = selectionBoxEl;
    this.cb = cb;
    this.bind();
  }

  private pickWorldPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const canvas = this.cb.getCanvas();
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.cb.getCamera());
    const hits = this.raycaster.intersectObject(this.cb.getTerrainMesh(), false);
    if (hits.length > 0) return hits[0].point;
    return this.raycaster.ray.intersectPlane(this.fallbackPlane, this.tmpPlaneHit);
  }

  private computePreviewFacing(
    state: Omit<SimulationState, 'soldiers'>,
    start: Vec2,
    end: Vec2,
  ): number {
    const lx = end.x - start.x;
    const lz = end.z - start.z;
    const len = Math.hypot(lx, lz);
    if (len < 1e-3) return 1.57;

    let avgX = 0;
    let avgZ = 0;
    let selCount = 0;
    for (let i = 0; i < state.squads.length; i++) {
      const s = state.squads[i];
      if (s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0) {
        avgX += s.centerX;
        avgZ += s.centerZ;
        selCount++;
      }
    }
    if (selCount > 0) {
      avgX /= selCount;
      avgZ /= selCount;
    } else {
      avgX = start.x;
      avgZ = start.z;
    }

    const rightX = lx / len;
    const rightZ = lz / len;
    let fwdX = -rightZ;
    let fwdZ = rightX;

    const midX = (start.x + end.x) * 0.5;
    const midZ = (start.z + end.z) * 0.5;
    const pushX = midX - avgX;
    const pushZ = midZ - avgZ;
    const pushLen = Math.hypot(pushX, pushZ);
    const flip = pushLen > 3.0 ? fwdX * pushX + fwdZ * pushZ < 0 : fwdX < -0.05;
    if (flip) {
      fwdX = -fwdX;
      fwdZ = -fwdZ;
    }
    return Math.atan2(fwdX, fwdZ);
  }

  private readonly handleResize = (): void => {
    this.cb.onResize();
  };

  private readonly handleContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
  };

  private readonly handlePointerDown = (ev: PointerEvent): void => {
    const canvas = this.cb.getCanvas();
    const targetEl = ev.target as HTMLElement | null;
    const onBanner = Boolean(targetEl?.closest('.world-banner'));
    if (ev.target !== canvas && !onBanner) return;

    this.cb.onUnlockAudio();
    this.startedOnBanner = onBanner;
    this.pointerStartX = ev.clientX;
    this.pointerStartY = ev.clientY;
    this.pointerLastX = ev.clientX;
    this.pointerLastY = ev.clientY;
    this.pointerMovedDist = 0;

    if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
      this.pointerMode = 'middle';
      if (!onBanner) canvas.setPointerCapture(ev.pointerId);
      return;
    }
    if (ev.button === 0) {
      this.pointerMode = 'left';
      if (!onBanner) canvas.setPointerCapture(ev.pointerId);
      return;
    }
    if (ev.button === 2) {
      if (this.cb.isInspectMode()) {
        this.pointerMode = 'orbit';
        if (!onBanner) canvas.setPointerCapture(ev.pointerId);
        return;
      }
      this.pointerMode = 'right';
      this.rightDragLineActive = false;
      const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
      this.rightDragStartWorld = pt ? { x: pt.x, z: pt.z } : null;
      if (!onBanner) canvas.setPointerCapture(ev.pointerId);
    }
  };

  private readonly handlePointerMove = (ev: PointerEvent): void => {
    if (this.pointerMode === 'none') {
      const nowMs = performance.now();
      if (nowMs - this.lastHoverCheckMs >= 45 && !this.cb.isInspectMode()) {
        this.lastHoverCheckMs = nowMs;
        const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
        const hovered = pt ? this.cb.findSquadAt(pt.x, pt.z) : null;
        const st = this.cb.getState();
        const hasMingSel = st.squads.some(
          (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
        );
        this.cb.onHoverSquad(hovered, hasMingSel);
      }
      return;
    }

    const dx = ev.clientX - this.pointerLastX;
    const dy = ev.clientY - this.pointerLastY;
    this.pointerLastX = ev.clientX;
    this.pointerLastY = ev.clientY;
    this.pointerMovedDist += Math.hypot(dx, dy);

    if (this.pointerMode === 'middle' || this.pointerMode === 'orbit') {
      this.cb.onOrbitDrag(dx, dy);
      return;
    }

    if (this.pointerMode === 'left' && this.pointerMovedDist > 8) {
      const left = Math.min(this.pointerStartX, ev.clientX);
      const top = Math.min(this.pointerStartY, ev.clientY);
      const width = Math.abs(ev.clientX - this.pointerStartX);
      const height = Math.abs(ev.clientY - this.pointerStartY);
      this.selectionBoxEl.classList.remove('hidden');
      this.selectionBoxEl.style.left = `${left}px`;
      this.selectionBoxEl.style.top = `${top}px`;
      this.selectionBoxEl.style.width = `${width}px`;
      this.selectionBoxEl.style.height = `${height}px`;
      return;
    }

    if (this.pointerMode === 'right' && this.rightDragStartWorld) {
      const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
      if (!pt) return;
      const worldSpan = Math.hypot(
        pt.x - this.rightDragStartWorld.x,
        pt.z - this.rightDragStartWorld.z,
      );
      if (worldSpan >= 4.0) {
        this.rightDragLineActive = true;
        const endPt: Vec2 = { x: pt.x, z: pt.z };
        const st = this.cb.getState();
        const facing = this.computePreviewFacing(st, this.rightDragStartWorld, endPt);

        let selSingle: SquadSnapshot | null = null;
        let selCount = 0;
        for (let i = 0; i < st.squads.length; i++) {
          const s = st.squads[i];
          if (s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0) {
            selCount++;
            selSingle = s;
          }
        }
        let depthM = 0;
        if (selCount === 1 && selSingle) {
          const unitSp = selSingle.isCavalry ? 2.2 : 1.38;
          const cols = Math.max(4, Math.min(40, Math.round(worldSpan / unitSp)));
          const rows = Math.ceil(selSingle.aliveCount / cols);
          depthM = rows * (selSingle.isCavalry ? 2.55 : 1.32);
        }
        this.cb.onFormationPreview(true, this.rightDragStartWorld, endPt, facing, depthM);
        this.cb.onRenderDirty();
      } else if (this.rightDragLineActive) {
        this.rightDragLineActive = false;
        this.cb.onFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
        this.cb.onRenderDirty();
      }
    }
  };

  private readonly handlePointerUp = (ev: PointerEvent): void => {
    if (this.pointerMode === 'none') return;
    const canvas = this.cb.getCanvas();
    const mode = this.pointerMode;
    const wasBannerStart = this.startedOnBanner;
    this.pointerMode = 'none';
    this.startedOnBanner = false;
    if (canvas.hasPointerCapture(ev.pointerId)) {
      canvas.releasePointerCapture(ev.pointerId);
    }

    if (mode === 'left') {
      this.selectionBoxEl.classList.add('hidden');
      if (this.cb.isFinaleActive()) {
        this.cb.onSkipFinale();
        return;
      }
      if (this.pointerMovedDist <= 8) {
        if (wasBannerStart && !this.cb.isAttackMoveMode()) {
          return;
        }
        const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
        if (pt) {
          if (this.cb.isAttackMoveMode()) {
            this.cb.onAttackMoveOrder({ x: pt.x, z: pt.z });
            return;
          }
          const now = performance.now();
          const isDbl =
            now - this.lastLeftClickTime < 340 &&
            Math.hypot(ev.clientX - this.lastLeftClickX, ev.clientY - this.lastLeftClickY) <= 18;
          this.lastLeftClickTime = now;
          this.lastLeftClickX = ev.clientX;
          this.lastLeftClickY = ev.clientY;
          if (isDbl && !ev.shiftKey) {
            this.cb.onLeftDoubleClickWorld({ x: pt.x, z: pt.z });
          } else {
            this.cb.onLeftClickWorld({ x: pt.x, z: pt.z }, ev.shiftKey);
          }
        }
      } else {
        const left = Math.min(this.pointerStartX, ev.clientX);
        const right = Math.max(this.pointerStartX, ev.clientX);
        const top = Math.min(this.pointerStartY, ev.clientY);
        const bottom = Math.max(this.pointerStartY, ev.clientY);
        const rect = canvas.getBoundingClientRect();
        const cam = this.cb.getCamera();
        const st = this.cb.getState();
        const buf = this.cb.getRenderBuffer();

        this.insideCounts.fill(0);
        const floats = buf.floats;
        const flags = buf.flags;
        const sqIdxs = buf.squadIndices;

        for (let i = 0; i < buf.count; i++) {
          const fl = flags[i];
          if (!decodeAlive(fl) || decodeFaction(fl) !== 'ming') continue;
          const sqIdx = sqIdxs[i];
          if (sqIdx >= this.insideCounts.length) continue;

          const fBase = i * SOLDIER_FLOAT_STRIDE;
          this.tmpProjVec
            .set(floats[fBase], floats[fBase + 1] + 0.8, floats[fBase + 2])
            .project(cam);
          if (this.tmpProjVec.z > 1) continue;
          const sx = rect.left + (this.tmpProjVec.x * 0.5 + 0.5) * rect.width;
          const sy = rect.top + (-this.tmpProjVec.y * 0.5 + 0.5) * rect.height;
          if (sx >= left && sx <= right && sy >= top && sy <= bottom) {
            this.insideCounts[sqIdx]++;
          }
        }

        const selectedIds: string[] = [];
        for (let sqIdx = 0; sqIdx < st.squads.length; sqIdx++) {
          const sq = st.squads[sqIdx];
          if (sq.faction !== 'ming' || !sq.isVanguardPlayer || sq.aliveCount <= 0) continue;
          this.tmpProjVec.set(sq.centerX, sq.centerY + 1.0, sq.centerZ).project(cam);
          const sx = rect.left + (this.tmpProjVec.x * 0.5 + 0.5) * rect.width;
          const sy = rect.top + (-this.tmpProjVec.y * 0.5 + 0.5) * rect.height;
          const centerIn =
            this.tmpProjVec.z <= 1 && sx >= left && sx <= right && sy >= top && sy <= bottom;
          const memberHits = sqIdx < this.insideCounts.length ? this.insideCounts[sqIdx] : 0;
          const threshold = Math.max(1, Math.min(4, Math.ceil(sq.aliveCount * 0.12)));
          if (centerIn || memberHits >= threshold) {
            selectedIds.push(sq.id);
          }
        }

        if (selectedIds.length > 0 || !ev.shiftKey) {
          this.cb.onBoxSelectSquads(selectedIds, ev.shiftKey);
        }
      }
      return;
    }

    if (mode === 'right') {
      const startWorld = this.rightDragStartWorld;
      const wasLine = this.rightDragLineActive;
      this.rightDragStartWorld = null;
      this.rightDragLineActive = false;
      this.cb.onFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);

      const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
      if (!pt) return;
      if (this.cb.isAttackMoveMode()) {
        this.cb.onToggleAttackMoveMode();
        return;
      }
      if (wasLine && startWorld && Math.hypot(pt.x - startWorld.x, pt.z - startWorld.z) >= 4.0) {
        this.cb.onRightDragLine(startWorld, { x: pt.x, z: pt.z });
      } else if (!wasBannerStart) {
        const enemyTarget = this.cb.findSquadAt(pt.x, pt.z, 'laterjin');
        if (enemyTarget) {
          this.cb.onRightClickAttack(enemyTarget);
        } else {
          this.cb.onRightClickMove(
            { x: pt.x, z: pt.z },
            { appendWaypoint: ev.shiftKey, preserveFormation: ev.ctrlKey },
          );
        }
      }
    }
  };

  private readonly handleWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    this.cb.onWheelZoom(ev.deltaY);
  };

  private readonly handleKeyDown = (ev: KeyboardEvent): void => {
    if (
      ev.target instanceof HTMLInputElement ||
      ev.target instanceof HTMLTextAreaElement
    ) {
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyA') {
      ev.preventDefault();
      this.cb.onUnlockAudio();
      this.cb.onSelectAllMing();
      return;
    }

    this.keysDown.add(ev.code);

    if (ev.code.startsWith('Digit') && !ev.metaKey && !ev.altKey) {
      const num = Number(ev.code.slice(5));
      if (num >= 1 && num <= 9) {
        this.cb.onUnlockAudio();
        if (ev.ctrlKey) {
          ev.preventDefault();
          this.cb.onSaveControlGroup(num - 1);
          return;
        }
        const now = performance.now();
        const doubleTap = this.lastDigitKey === ev.code && now - this.lastDigitTime < 360;
        this.lastDigitKey = ev.code;
        this.lastDigitTime = now;
        this.cb.onSelectDigitSquad(num - 1, ev.shiftKey, doubleTap);
        return;
      }
    }

    switch (ev.code) {
      case 'Escape':
        ev.preventDefault();
        this.cb.onEscape();
        break;
      case 'F1':
        ev.preventDefault();
        this.cb.onToggleTutorial();
        break;
      case 'KeyM':
        this.cb.onUnlockAudio();
        this.cb.onToggleAttackMoveMode();
        break;
      case 'KeyL':
        this.cb.onUnlockAudio();
        this.cb.onToggleLockFormation();
        break;
      case 'Backquote':
        ev.preventDefault();
        this.cb.onToggleWorldBanners();
        break;
      case 'Enter':
        if (this.cb.isBriefingOpen()) {
          ev.preventDefault();
          this.cb.onStartBriefing();
        }
        break;
      case 'Space':
        ev.preventDefault();
        if (this.cb.isBriefingOpen()) {
          this.cb.onStartBriefing();
          break;
        }
        this.cb.onUnlockAudio();
        if (this.cb.isFinaleActive()) {
          this.cb.onSkipFinale();
        } else {
          this.cb.onTogglePause();
        }
        break;
      case 'KeyH':
        this.cb.onUnlockAudio();
        this.cb.onCommandKey('HOLD_FORMATION');
        break;
      case 'KeyC':
        this.cb.onUnlockAudio();
        this.cb.onCommandKey('CHARGE');
        break;
      case 'KeyT':
        this.cb.onUnlockAudio();
        this.cb.onCommandKey('ATTACK');
        break;
      case 'KeyX':
        this.cb.onUnlockAudio();
        this.cb.onCommandKey('STOP');
        break;
      case 'KeyR':
        if (this.cb.getScenarioConfig().allowWithdraw) {
          this.cb.onUnlockAudio();
          this.cb.onCommandKey('WITHDRAW');
        }
        break;
      case 'KeyZ':
        this.cb.onUnlockAudio();
        this.cb.onCycleFormationShape();
        break;
      case 'KeyN':
        this.cb.onUnlockAudio();
        this.cb.onToggleFireAtWill();
        break;
      case 'KeyV':
        this.cb.onUnlockAudio();
        this.cb.onToggleInspect();
        break;
      case 'KeyF':
        this.cb.onFocusBookmark('vanguard', this.cb.getScenarioConfig().id);
        break;
      case 'KeyG':
        this.cb.onFocusBookmark('fords', this.cb.getScenarioConfig().id);
        break;
      case 'KeyB':
        this.cb.onFocusBookmark('camp', this.cb.getScenarioConfig().id);
        break;
      case 'BracketRight':
        this.cb.onUnlockAudio();
        this.cb.onCycleSimSpeed(1);
        break;
      case 'BracketLeft':
        this.cb.onUnlockAudio();
        this.cb.onCycleSimSpeed(-1);
        break;
    }
  };

  private readonly handleKeyUp = (ev: KeyboardEvent): void => {
    this.keysDown.delete(ev.code);
  };

  private readonly handleBlur = (): void => {
    this.keysDown.clear();
  };

  private bind(): void {
    const canvas = this.cb.getCanvas();
    const pointerRoot = canvas.parentElement ?? canvas;
    window.addEventListener('resize', this.handleResize);
    canvas.addEventListener('contextmenu', this.handleContextMenu);
    pointerRoot.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const canvas = this.cb.getCanvas();
    const pointerRoot = canvas.parentElement ?? canvas;
    window.removeEventListener('resize', this.handleResize);
    canvas.removeEventListener('contextmenu', this.handleContextMenu);
    pointerRoot.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    canvas.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
