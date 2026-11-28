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
  isFinaleActive: () => boolean;
  isAttackMoveMode: () => boolean;
  findSquadAt: (wx: number, wz: number, faction?: Faction) => SquadSnapshot | null;
  getFortHitTargets?: () => ReadonlyArray<{ fortId: string; object: THREE.Object3D }>;
  findFortAt?: (
    wx: number,
    wz: number,
    extraRadius?: number,
  ) => { id: string; faction: Faction } | null;
  canGarrisonSelected?: () => boolean;

  onUnlockAudio: () => void;
  onStartBriefing: () => void;
  onSkipFinale: () => void;
  onResize: () => void;
  onRenderDirty: () => void;
  onHoverWorld?: (x: number, z: number) => void;
  onHoverSquad: (sq: SquadSnapshot | null, hasMingSelected: boolean) => void;
  onHoverFort?: (fortId: string | null, canGarrison: boolean) => void;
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
  onRightClickFort?: (fortId: string) => void;
  onGarrisonKey?: () => void;
  onSelectAllMing: () => void;
  onSelectDigitSquad: (digitIndex0Based: number, additive: boolean, doubleTap: boolean) => void;
  onSaveControlGroup: (groupIndex0Based: number) => void;
  onCommandKey: (cmd: SquadCommand) => void;
  onCycleFormationShape: () => void;
  onToggleFireAtWill: () => void;
  onToggleFireMode: () => void;
  onToggleAttackMoveMode: () => void;
  onToggleLockFormation: () => void;
  onToggleWorldBanners: () => void;
  onEscape: () => void;
  onTogglePause: () => void;
  onToggleTutorial: () => void;
  onCycleSimSpeed: (dir: 1 | -1) => void;
  onFocusBookmark: (bookmark: 'vanguard' | 'fords' | 'camp', scenario: ScenarioId) => void;
}

const RIGHT_DRAG_PX_THRESHOLD = 14;

/**
 * RTS 键鼠交互控制器（从 main.ts 抽离）。
 * 零逐帧临时 Vec3/Plane 分配，支持基于 SoA RenderBuffer 的 O(N) 框选投影与大方阵宽容敌军判定。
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
  private pointerMode: 'none' | 'left' | 'right' | 'middle' = 'none';
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerLastY = 0;
  private pointerMovedDist = 0;
  private startedOnBanner = false;
  private rightBannerSquadId: string | null = null;
  private rightBannerRole: string | null = null;
  private rightBannerFortId: string | null = null;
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
  private readonly minMemberDists = new Float32Array(64);
  private readonly fortObjectsScratch: THREE.Object3D[] = [];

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
    const hits = this.raycaster.intersectObject(this.cb.getTerrainMesh(), true);
    if (hits.length > 0) return hits[0].point;
    return this.raycaster.ray.intersectPlane(this.fallbackPlane, this.tmpPlaneHit);
  }

  private pickFortMeshAt(clientX: number, clientY: number): string | null {
    const hitTargets = this.cb.getFortHitTargets?.();
    if (!hitTargets || hitTargets.length === 0) return null;
    const canvas = this.cb.getCanvas();
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.cb.getCamera());

    this.fortObjectsScratch.length = 0;
    for (let i = 0; i < hitTargets.length; i++) {
      this.fortObjectsScratch.push(hitTargets[i].object);
    }
    const hits = this.raycaster.intersectObjects(this.fortObjectsScratch, true);
    if (hits.length === 0) return null;

    let cur: THREE.Object3D | null = hits[0].object;
    while (cur) {
      if (typeof cur.userData?.fortId === 'string') {
        return cur.userData.fortId;
      }
      for (let i = 0; i < hitTargets.length; i++) {
        if (hitTargets[i].object === cur) return hitTargets[i].fortId;
      }
      cur = cur.parent;
    }
    return null;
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

  private getBannerElement(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    return target.closest('.world-banner') as HTMLElement | null;
  }

  /**
   * 单遍 O(N+S) 兵团宽容拾取：结合单兵近距直接命中与按 aliveCount 动态缩放的方阵包围半径，
   * 确保在 standard 至 grand7000（390 人大方阵）任意位置悬停或右键都能稳定命中敌军军阵。
   */
  private findSquadNear(wx: number, wz: number, faction?: Faction): SquadSnapshot | null {
    if (Number.isNaN(wx) || Number.isNaN(wz)) return null;
    const state = this.cb.getState();
    const squads = state.squads;
    const sqCount = squads.length;
    const buf = this.cb.getRenderBuffer();
    const floats = buf.floats;
    const flags = buf.flags;
    const sqIdxs = buf.squadIndices;

    const trackedCount = Math.min(sqCount, this.minMemberDists.length);
    for (let s = 0; s < trackedCount; s++) {
      this.minMemberDists[s] = Infinity;
    }

    const maxMemberDist = faction === 'laterjin' ? 6.5 : 5.2;
    for (let i = 0; i < buf.count; i++) {
      const fl = flags[i];
      if (!decodeAlive(fl)) continue;
      if (faction && decodeFaction(fl) !== faction) continue;
      const sqIdx = sqIdxs[i];
      if (sqIdx >= trackedCount) continue;
      const fBase = i * SOLDIER_FLOAT_STRIDE;
      const d = Math.hypot(floats[fBase] - wx, floats[fBase + 2] - wz);
      if (d <= maxMemberDist && d < this.minMemberDists[sqIdx]) {
        this.minMemberDists[sqIdx] = d;
      }
    }

    let bestSquad: SquadSnapshot | null = null;
    let bestScore = Infinity;

    for (let sIdx = 0; sIdx < sqCount; sIdx++) {
      const sq = squads[sIdx];
      if (sq.evacuated || sq.aliveCount <= 0 || sq.isAmbient) continue;
      if (faction && sq.faction !== faction) continue;

      const dynamicRadius = Math.min(
        34,
        Math.max(16, Math.sqrt(sq.aliveCount) * (sq.isCavalry ? 1.75 : 1.45)),
      );
      const cDist = Math.hypot(sq.centerX - wx, sq.centerZ - wz);
      const mDist = sIdx < trackedCount ? this.minMemberDists[sIdx] : Infinity;

      let score = Infinity;
      if (mDist <= maxMemberDist) {
        score = mDist;
      } else if (cDist <= dynamicRadius) {
        score = maxMemberDist + cDist * 0.5;
      }

      if (score < bestScore) {
        bestScore = score;
        bestSquad = sq;
      }
    }

    return bestSquad ?? this.cb.findSquadAt(wx, wz, faction);
  }

  private readonly handleResize = (): void => {
    this.cb.onResize();
  };

  private readonly handleContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
  };

  private readonly handlePointerDown = (ev: PointerEvent): void => {
    const canvas = this.cb.getCanvas();
    const bannerEl = this.getBannerElement(ev.target);
    const onBanner = Boolean(bannerEl);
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
      this.pointerMode = 'right';
      this.rightDragLineActive = false;
      this.rightBannerSquadId = bannerEl?.dataset.squadId ?? null;
      this.rightBannerRole = bannerEl?.dataset.role ?? null;
      this.rightBannerFortId = bannerEl?.dataset.fortId ?? null;
      const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
      this.rightDragStartWorld = pt ? { x: pt.x, z: pt.z } : null;
      if (!onBanner) canvas.setPointerCapture(ev.pointerId);
    }
  };

  private readonly handlePointerMove = (ev: PointerEvent): void => {
    if (this.pointerMode === 'none') {
      const nowMs = performance.now();
      if (nowMs - this.lastHoverCheckMs >= 36) {
        this.lastHoverCheckMs = nowMs;
        const st = this.cb.getState();
        const hasMingSel = st.squads.some(
          (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
        );
        const canGarrison = this.cb.canGarrisonSelected?.() ?? false;
        const bannerEl = this.getBannerElement(ev.target);
        let hovered: SquadSnapshot | null = null;
        let hoveredFortId: string | null = null;
        if (bannerEl?.dataset.fortId) {
          hoveredFortId = bannerEl.dataset.fortId;
        } else if (bannerEl?.dataset.squadId) {
          const bId = bannerEl.dataset.squadId;
          hovered =
            st.squads.find((s) => s.id === bId && !s.evacuated && s.aliveCount > 0) ?? null;
        } else if (ev.target === this.cb.getCanvas()) {
          hoveredFortId = this.pickFortMeshAt(ev.clientX, ev.clientY);
          const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
          if (pt) {
            this.cb.onHoverWorld?.(pt.x, pt.z);
            hovered = hasMingSel
              ? (this.findSquadNear(pt.x, pt.z, 'laterjin') ?? this.findSquadNear(pt.x, pt.z))
              : this.findSquadNear(pt.x, pt.z);
            if (!hoveredFortId && (!hovered || hovered.faction === 'ming')) {
              const nearFort = this.cb.findFortAt?.(pt.x, pt.z, 3.5);
              if (nearFort && nearFort.faction === 'ming') {
                hoveredFortId = nearFort.id;
              }
            }
          }
        }
        this.cb.onHoverSquad(hovered, hasMingSel);
        this.cb.onHoverFort?.(hoveredFortId, canGarrison);
      }
      return;
    }

    const dx = ev.clientX - this.pointerLastX;
    const dy = ev.clientY - this.pointerLastY;
    this.pointerLastX = ev.clientX;
    this.pointerLastY = ev.clientY;
    this.pointerMovedDist += Math.hypot(dx, dy);

    if (this.pointerMode === 'middle') {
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
      const screenDragDist = Math.hypot(
        ev.clientX - this.pointerStartX,
        ev.clientY - this.pointerStartY,
      );
      const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
      if (!pt) return;
      const worldSpan = Math.hypot(
        pt.x - this.rightDragStartWorld.x,
        pt.z - this.rightDragStartWorld.z,
      );
      // 仅在屏幕位移超过 14px 且世界跨度 >= 4m 时才进入拉阵型线预览，避免高空微抖误吞右键点地/进攻
      if (screenDragDist > RIGHT_DRAG_PX_THRESHOLD && worldSpan >= 4.0) {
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
      const downBannerId = this.rightBannerSquadId;
      const downBannerRole = this.rightBannerRole;
      const downBannerFortId = this.rightBannerFortId;
      this.rightDragStartWorld = null;
      this.rightDragLineActive = false;
      this.rightBannerSquadId = null;
      this.rightBannerRole = null;
      this.rightBannerFortId = null;
      this.cb.onFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);

      if (this.cb.isAttackMoveMode()) {
        this.cb.onToggleAttackMoveMode();
        return;
      }

      const screenDragDist = Math.hypot(
        ev.clientX - this.pointerStartX,
        ev.clientY - this.pointerStartY,
      );
      const pt = this.pickWorldPoint(ev.clientX, ev.clientY);

      if (
        wasLine &&
        screenDragDist > RIGHT_DRAG_PX_THRESHOLD &&
        startWorld &&
        pt &&
        Math.hypot(pt.x - startWorld.x, pt.z - startWorld.z) >= 4.0
      ) {
        this.cb.onRightDragLine(startWorld, { x: pt.x, z: pt.z });
        return;
      }

      // 1. 优先响应右键点击悬浮旗牌（敌军旗牌或友军营垒旗牌）
      const releaseBannerEl = this.getBannerElement(ev.target);
      const fortBannerId =
        downBannerFortId ?? releaseBannerEl?.dataset.fortId ?? null;
      if (fortBannerId) {
        this.cb.onRightClickFort?.(fortBannerId);
        return;
      }

      const enemyBannerId =
        downBannerRole === 'jin' && downBannerId
          ? downBannerId
          : releaseBannerEl?.dataset.role === 'jin'
            ? (releaseBannerEl.dataset.squadId ?? null)
            : null;
      if (enemyBannerId) {
        const enemyByBanner = this.cb
          .getState()
          .squads.find(
            (s) =>
              s.id === enemyBannerId &&
              s.faction === 'laterjin' &&
              !s.evacuated &&
              s.aliveCount > 0,
          );
        if (enemyByBanner) {
          this.cb.onRightClickAttack(enemyByBanner);
          return;
        }
      }

      // 2. 3D 战场右键敌军军阵（优先于营垒大范围拾取盒，确保攻打垒前敌军不误触登墙）
      const enemyTarget =
        (pt ? this.findSquadNear(pt.x, pt.z, 'laterjin') : null) ??
        (startWorld ? this.findSquadNear(startWorld.x, startWorld.z, 'laterjin') : null);
      if (enemyTarget) {
        this.cb.onRightClickAttack(enemyTarget);
        return;
      }

      // 3. 右键点击 3D 友军营垒网格（土垣、敌台、护滩垒）直接登墙守垒
      const canGarrison = this.cb.canGarrisonSelected?.() ?? false;
      if (canGarrison) {
        const fortMeshId = this.pickFortMeshAt(ev.clientX, ev.clientY);
        if (fortMeshId) {
          this.cb.onRightClickFort?.(fortMeshId);
          return;
        }
      }

      // 4. 3D 战场邻近友军营垒（无敌军遮挡时自动吸附触发登墙守垒）
      const movePt = pt ?? startWorld;
      if (movePt && canGarrison) {
        const nearFort = this.cb.findFortAt?.(movePt.x, movePt.z, 3.5);
        if (nearFort && nearFort.faction === 'ming') {
          this.cb.onRightClickFort?.(nearFort.id);
          return;
        }
      }

      // 5. 右键空地行军
      if (movePt) {
        this.cb.onRightClickMove(
          { x: movePt.x, z: movePt.z },
          { appendWaypoint: ev.shiftKey, preserveFormation: ev.ctrlKey },
        );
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

    if (this.cb.isBriefingOpen()) {
      if (ev.code === 'Escape') {
        ev.preventDefault();
        this.cb.onEscape();
      } else if (ev.code === 'Enter' || ev.code === 'Space') {
        ev.preventDefault();
        this.cb.onStartBriefing();
      }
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
      const rawNum = Number(ev.code.slice(5));
      const slotIdx = rawNum === 0 ? 9 : rawNum >= 1 && rawNum <= 9 ? rawNum - 1 : -1;
      if (slotIdx >= 0) {
        this.cb.onUnlockAudio();
        if (ev.ctrlKey) {
          ev.preventDefault();
          this.cb.onSaveControlGroup(slotIdx);
          return;
        }
        const now = performance.now();
        const doubleTap = this.lastDigitKey === ev.code && now - this.lastDigitTime < 360;
        this.lastDigitKey = ev.code;
        this.lastDigitTime = now;
        this.cb.onSelectDigitSquad(slotIdx, ev.shiftKey, doubleTap);
        return;
      }
    }

    if (ev.code === 'Escape') {
      ev.preventDefault();
      this.cb.onEscape();
      return;
    }

    // 避免浏览器 Ctrl/Cmd/Alt 快捷键误触战场热键（仅放行 Alt+G 定位河口/敌寨）
    if (ev.ctrlKey || ev.metaKey || (ev.altKey && ev.code !== 'KeyG')) {
      return;
    }

    switch (ev.code) {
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
        this.cb.onToggleFireMode();
        break;
      case 'KeyF':
        this.cb.onFocusBookmark('vanguard', this.cb.getScenarioConfig().id);
        break;
      case 'KeyG':
        this.cb.onUnlockAudio();
        if (!ev.altKey && this.cb.canGarrisonSelected?.()) {
          this.cb.onGarrisonKey?.();
        } else {
          this.cb.onFocusBookmark('fords', this.cb.getScenarioConfig().id);
        }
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
