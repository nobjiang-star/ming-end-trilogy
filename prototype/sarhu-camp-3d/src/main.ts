import * as THREE from 'three';
import './ui/styles.css';

import {
  WORLD,
  sampleTerrainHeight,
  type SimulationState,
  type SoldierSnapshot,
  type SquadCommand,
  type UnitType,
} from './shared/contracts';
import { DISPATCH_TIMELINE } from './shared/dispatches';
import { getAssetTextures } from './assets/textures';
import { GlbRegistry } from './assets/glbRegistry';
import { createSoldierRig, updateSoldierRig, type SoldierRig } from './assets/unitModels';
import { buildBattlefieldEnvironment } from './assets/terrainAndProps';
import { BattleVfxManager } from './assets/vfx';
import { BattleSimulation } from './sim/simulation';
import { BattleSoundEngine } from './audio/soundEngine';
import { HudController } from './ui/hud';

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 早春辽东阴天微晨光渐变天幕 */
function createEarlySpringSky(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(260, 32, 18);
  const pos = skyGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const horizonCol = new THREE.Color('#c2c8cc'); // 雾灰蓝偏暖地平
  const midCol = new THREE.Color('#95a6b5'); // 早春微凉阴天
  const zenithCol = new THREE.Color('#6f8396'); // 高空灰蓝
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 180));
    if (t < 0.35) {
      tmp.copy(horizonCol).lerp(midCol, t / 0.35);
    } else {
      tmp.copy(midCol).lerp(zenithCol, (t - 0.35) / 0.65);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const skyMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = 'early_spring_sky';
  return mesh;
}

interface SoldierVisualEntry {
  rig: SoldierRig;
  glbOverride: THREE.Object3D | null;
}

class SarhuBattleApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly selectionBoxEl: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ReturnType<typeof getAssetTextures>;
  private readonly glbRegistry = new GlbRegistry();
  private readonly env: ReturnType<typeof buildBattlefieldEnvironment>;
  private readonly vfx: BattleVfxManager;
  private readonly sim: BattleSimulation;
  private readonly audio: BattleSoundEngine;
  private readonly hud: HudController;

  private readonly unitsGroup = new THREE.Group();
  private readonly soldierVisuals = new Map<string, SoldierVisualEntry>();

  // 相机轨道与 RTS 平移状态
  private camTarget = new THREE.Vector3(-12, sampleTerrainHeight(-12, 10), 10);
  private camGoalTarget = new THREE.Vector3(-12, sampleTerrainHeight(-12, 10), 10);
  private camYaw = -0.62; // 偏向从西南望向东北，同时收入留营、北东林缘来敌与西南撤离路方向
  private camGoalYaw = -0.62;
  private camPitch = 0.78; // ~45 deg 偏俯视战术机位
  private camGoalPitch = 0.78;
  private camDist = 38;
  private camGoalDist = 38;

  private inspectMode = false;
  private inspectFocusType: UnitType | null = null;
  private savedCamState = {
    x: -12,
    z: 10,
    yaw: -0.62,
    pitch: 0.78,
    dist: 38,
  };

  // 键盘与鼠标交互状态
  private readonly keys = new Set<string>();
  private isDraggingBox = false;
  private isRotatingCam = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  // 移动点击地面反馈环
  private readonly clickPulseMesh: THREE.Mesh;
  private clickPulseAge = 99;

  private lastFrameTs = performance.now();
  private rafId = 0;

  constructor() {
    const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
    const selBox = document.getElementById('selection-box') as HTMLElement | null;
    const hudRoot = document.getElementById('hud-root') as HTMLElement | null;
    if (!canvas || !selBox || !hudRoot) {
      throw new Error('Missing required DOM containers (#scene-canvas / #selection-box / #hud-root)');
    }
    this.canvas = canvas;
    this.selectionBoxEl = selBox;

    // 1. WebGL2 高精渲染器
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 2. 场景、雾效与辽东早春光照（严格对齐美术圣经 v0）
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#aab6bf');
    this.scene.fog = new THREE.FogExp2('#aab6bf', 0.0048);
    this.scene.add(createEarlySpringSky());

    this.camera = new THREE.PerspectiveCamera(
      44,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.4,
      420,
    );

    this.setupLighting();

    // 3. PBR 贴图集、辽东山营地形与特效层
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.textures = getAssetTextures(maxAniso);
    this.env = buildBattlefieldEnvironment(this.scene, this.textures);
    this.unitsGroup.name = 'battle_units_layer';
    this.scene.add(this.unitsGroup);
    this.vfx = new BattleVfxManager(this.scene, this.textures);

    // 地面点击脉冲指示环
    const pulseGeo = new THREE.RingGeometry(0.6, 0.92, 32);
    pulseGeo.rotateX(-Math.PI / 2);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0xe6c37a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.clickPulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
    this.clickPulseMesh.visible = false;
    this.scene.add(this.clickPulseMesh);

    // 4. 模拟引擎、空间音效与原创刻本 HUD
    this.sim = new BattleSimulation(DISPATCH_TIMELINE);
    this.audio = new BattleSoundEngine();
    this.audio.startAmbience();

    this.hud = new HudController(hudRoot, {
      onCommand: (cmd) => this.handleCommand(cmd),
      onSelectSquad: (id, additive) => {
        this.audio.unlock();
        this.sim.selectSquads([id], additive);
        if (this.inspectMode) {
          this.focusInspectOnSelected();
        }
      },
      onMinimapNavigate: (wx, wz) => {
        if (this.inspectMode) this.setInspectMode(false);
        this.camGoalTarget.set(wx, sampleTerrainHeight(wx, wz), wz);
      },
      onTogglePause: () => {
        this.audio.unlock();
        this.sim.togglePause();
      },
      onReset: () => {
        this.audio.unlock();
        this.resetBattle();
      },
      onToggleMute: () => {
        this.audio.unlock();
        const nextMuted = !this.audio.isMuted();
        this.audio.setMuted(nextMuted);
        this.hud.setMuted(nextMuted);
      },
      onToggleInspectMode: () => {
        this.audio.unlock();
        this.setInspectMode(!this.inspectMode);
      },
      onFocusCamp: () => {
        if (this.inspectMode) this.setInspectMode(false);
        const cx = WORLD.campCenter.x + 2;
        const cz = WORLD.campCenter.z - 2;
        this.camGoalTarget.set(cx, sampleTerrainHeight(cx, cz), cz);
        this.camGoalDist = 36;
        this.camGoalPitch = 0.78;
      },
      onFocusWithdraw: () => {
        if (this.inspectMode) this.setInspectMode(false);
        const wx = -38;
        const wz = 35;
        this.camGoalTarget.set(wx, sampleTerrainHeight(wx, wz), wz);
        this.camGoalDist = 40;
        this.camGoalPitch = 0.8;
      },
    });

    // 5. 静默检查 GLB 热替换资产
    void this.glbRegistry.preloadAll().then((loaded) => {
      if (loaded.length > 0) {
        this.applyLoadedGlbs();
      }
    });

    // 6. 同步初始兵力模型并绑定输入
    this.syncSoldiers(this.sim.getState(), 0.016);
    this.bindInputs();
    this.exposeDebugHandle();
    this.updateCameraTransform(1);

    this.lastFrameTs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private setupLighting(): void {
    // 阴天冷雾蓝天光 + 早春赭土地表反弹
    const hemi = new THREE.HemisphereLight('#bfd0de', '#7c694f', 1.14);
    this.scene.add(hemi);

    // 主光：早春低角度微暖晨光，拉开坡面明暗与盔甲高光
    const sun = new THREE.DirectionalLight('#ffedd4', 2.48);
    sun.position.set(48, 42, -32);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 185;
    const d = 68;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun);

    // 背面冷雾轮廓光：让俯视与近景剪影立体清晰
    const rim = new THREE.DirectionalLight('#8da8c4', 0.62);
    rim.position.set(-45, 24, 44);
    this.scene.add(rim);
  }

  private handleCommand(cmd: SquadCommand): void {
    this.audio.unlock();
    if (cmd === 'MOVE') {
      // 仅视觉提示：右键点击地面即可移动
      return;
    }
    this.sim.issueCommand(cmd);
  }

  private resetBattle(): void {
    // 清理旧士兵 Mesh
    for (const entry of this.soldierVisuals.values()) {
      this.unitsGroup.remove(entry.rig.root);
      if (entry.glbOverride) {
        this.unitsGroup.remove(entry.glbOverride);
      }
    }
    this.soldierVisuals.clear();
    this.sim.reset();
    this.syncSoldiers(this.sim.getState(), 0.016);
    if (this.inspectMode) {
      this.setInspectMode(false);
    }
    this.camGoalTarget.set(-12, sampleTerrainHeight(-12, 10), 10);
    this.camGoalYaw = -0.62;
    this.camGoalPitch = 0.78;
    this.camGoalDist = 38;
  }

  private applyLoadedGlbs(): void {
    for (const entry of this.soldierVisuals.values()) {
      if (!entry.glbOverride && this.glbRegistry.hasModel(entry.rig.unitType)) {
        const clone = this.glbRegistry.cloneModel(entry.rig.unitType);
        if (clone) {
          entry.rig.root.visible = false;
          entry.glbOverride = clone;
          this.unitsGroup.add(clone);
        }
      }
    }
  }

  private syncSoldiers(state: SimulationState, dt: number): void {
    const activeIds = new Set<string>();
    for (const snap of state.soldiers) {
      activeIds.add(snap.id);
      let entry = this.soldierVisuals.get(snap.id);
      if (!entry) {
        const rig = createSoldierRig(snap.unitType, hashId(snap.id), this.textures);
        let glbOverride: THREE.Object3D | null = null;
        if (this.glbRegistry.hasModel(snap.unitType)) {
          glbOverride = this.glbRegistry.cloneModel(snap.unitType);
          if (glbOverride) {
            rig.root.visible = false;
            this.unitsGroup.add(glbOverride);
          }
        }
        this.unitsGroup.add(rig.root);
        entry = { rig, glbOverride };
        this.soldierVisuals.set(snap.id, entry);
      }
      if (entry.glbOverride) {
        entry.glbOverride.position.set(snap.x, snap.y, snap.z);
        entry.glbOverride.rotation.y = snap.facing;
        entry.glbOverride.visible = snap.alive;
      } else {
        updateSoldierRig(entry.rig, snap, dt);
      }
    }

    // 清理已撤离出场的士兵实体
    for (const [id, entry] of this.soldierVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.unitsGroup.remove(entry.rig.root);
        if (entry.glbOverride) this.unitsGroup.remove(entry.glbOverride);
        this.soldierVisuals.delete(id);
      }
    }
  }

  private setInspectMode(enable: boolean, unitType?: UnitType): void {
    if (enable && !this.inspectMode) {
      this.savedCamState = {
        x: this.camGoalTarget.x,
        z: this.camGoalTarget.z,
        yaw: this.camGoalYaw,
        pitch: this.camGoalPitch,
        dist: this.camGoalDist,
      };
    }
    this.inspectMode = enable;
    this.inspectFocusType = unitType ?? null;
    this.hud.setInspectMode(enable);

    if (enable) {
      this.focusInspectOnSelected(unitType);
    } else {
      this.camGoalTarget.set(
        this.savedCamState.x,
        sampleTerrainHeight(this.savedCamState.x, this.savedCamState.z),
        this.savedCamState.z,
      );
      this.camGoalYaw = this.savedCamState.yaw;
      this.camGoalPitch = this.savedCamState.pitch;
      this.camGoalDist = this.savedCamState.dist;
    }
  }

  private focusInspectOnSelected(unitType?: UnitType): void {
    const state = this.sim.getState();
    let targetSoldier: SoldierSnapshot | undefined;

    if (unitType) {
      targetSoldier = state.soldiers.find((s) => s.alive && s.unitType === unitType);
    } else {
      const selSquad = state.squads.find((sq) => sq.selected && sq.aliveCount > 0);
      if (selSquad) {
        targetSoldier = state.soldiers.find((s) => s.alive && s.squadId === selSquad.id);
      }
      if (!targetSoldier) {
        targetSoldier = state.soldiers.find((s) => s.alive && s.faction === 'ming');
      }
    }

    if (targetSoldier) {
      this.camGoalTarget.set(targetSoldier.x, targetSoldier.y + 1.05, targetSoldier.z);
      this.camGoalDist = 4.6;
      this.camGoalPitch = 0.28;
      this.camGoalYaw = targetSoldier.facing + 0.55;
    }
  }

  private raycastTerrain(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.env.terrainMesh, false);
    return hits.length > 0 ? hits[0].point : null;
  }

  private triggerClickPulse(x: number, z: number, colorHex: number): void {
    this.clickPulseMesh.position.set(x, sampleTerrainHeight(x, z) + 0.14, z);
    const mat = this.clickPulseMesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(colorHex);
    mat.opacity = 0.9;
    this.clickPulseMesh.scale.setScalar(0.5);
    this.clickPulseMesh.visible = true;
    this.clickPulseAge = 0;
  }

  private bindInputs(): void {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      this.keys.add(code);
      if (e.repeat) return;

      if (code === 'Space') {
        e.preventDefault();
        this.audio.unlock();
        this.sim.togglePause();
      } else if (code === 'KeyH') {
        this.handleCommand('HOLD_FORMATION');
      } else if (code === 'KeyS' && e.shiftKey) {
        this.handleCommand('STOP');
      } else if (code === 'KeyR') {
        this.handleCommand('WITHDRAW');
      } else if (code === 'KeyM') {
        this.audio.unlock();
        const nextMuted = !this.audio.isMuted();
        this.audio.setMuted(nextMuted);
        this.hud.setMuted(nextMuted);
      } else if (code === 'KeyV') {
        this.setInspectMode(!this.inspectMode);
      } else if (code === 'KeyF') {
        if (this.inspectMode) this.setInspectMode(false);
        this.camGoalTarget.set(WORLD.campCenter.x + 2, sampleTerrainHeight(WORLD.campCenter.x + 2, WORLD.campCenter.z - 2), WORLD.campCenter.z - 2);
      } else if (code === 'Digit1') {
        this.sim.selectSquads(['ming-spear-1'], e.shiftKey);
      } else if (code === 'Digit2') {
        this.sim.selectSquads(['ming-spear-2'], e.shiftKey);
      } else if (code === 'Digit3') {
        this.sim.selectSquads(['ming-spear-3'], e.shiftKey);
      } else if (code === 'Digit4') {
        this.sim.selectSquads(['ming-fire-1'], e.shiftKey);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      if (e.button === 0) {
        this.isDraggingBox = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.selectionBoxEl.classList.add('hidden');
      } else if (e.button === 1 || (e.button === 2 && e.altKey)) {
        e.preventDefault();
        this.isRotatingCam = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      } else if (e.button === 2) {
        const hit = this.raycastTerrain(e.clientX, e.clientY);
        if (hit) {
          this.sim.issueMove(hit.x, hit.z);
          this.triggerClickPulse(hit.x, hit.z, 0xe8d094);
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.isRotatingCam) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.camGoalYaw -= dx * 0.006;
        this.camGoalPitch = Math.max(0.18, Math.min(1.32, this.camGoalPitch + dy * 0.0045));
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        return;
      }

      if (this.isDraggingBox) {
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        const dx = Math.abs(e.clientX - this.dragStartX);
        const dy = Math.abs(e.clientY - this.dragStartY);
        if (dx > 6 || dy > 6) {
          const left = Math.min(this.dragStartX, e.clientX);
          const top = Math.min(this.dragStartY, e.clientY);
          const width = Math.abs(e.clientX - this.dragStartX);
          const height = Math.abs(e.clientY - this.dragStartY);
          this.selectionBoxEl.style.left = `${left}px`;
          this.selectionBoxEl.style.top = `${top}px`;
          this.selectionBoxEl.style.width = `${width}px`;
          this.selectionBoxEl.style.height = `${height}px`;
          this.selectionBoxEl.classList.remove('hidden');
        }
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 1 || this.isRotatingCam) {
        this.isRotatingCam = false;
      }
      if (e.button === 0 && this.isDraggingBox) {
        this.isDraggingBox = false;
        this.selectionBoxEl.classList.add('hidden');

        const dx = Math.abs(e.clientX - this.dragStartX);
        const dy = Math.abs(e.clientY - this.dragStartY);
        if (dx <= 6 && dy <= 6) {
          // 点选编队
          const hit = this.raycastTerrain(e.clientX, e.clientY);
          if (hit) {
            this.sim.selectSquadAt(hit.x, hit.z, e.shiftKey);
            if (this.inspectMode) {
              this.focusInspectOnSelected();
            }
          }
        } else {
          // 屏幕矩形框选所有落在框内的明军编队
          const minSx = Math.min(this.dragStartX, e.clientX);
          const maxSx = Math.max(this.dragStartX, e.clientX);
          const minSy = Math.min(this.dragStartY, e.clientY);
          const maxSy = Math.max(this.dragStartY, e.clientY);
          const rect = this.canvas.getBoundingClientRect();
          const picked: string[] = [];
          const proj = new THREE.Vector3();
          const state = this.sim.getState();

          for (const sq of state.squads) {
            if (sq.faction !== 'ming' || sq.aliveCount <= 0 || sq.evacuated) continue;
            proj.set(sq.centerX, sq.centerY + 1.0, sq.centerZ).project(this.camera);
            if (proj.z > 1) continue;
            const sx = rect.left + ((proj.x + 1) * 0.5) * rect.width;
            const sy = rect.top + ((1 - proj.y) * 0.5) * rect.height;
            if (sx >= minSx && sx <= maxSx && sy >= minSy && sy <= maxSy) {
              picked.push(sq.id);
            }
          }
          this.sim.selectSquads(picked, e.shiftKey);
        }
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.1 : 0.91;
        const minDist = this.inspectMode ? 2.8 : 5.5;
        this.camGoalDist = Math.max(minDist, Math.min(78, this.camGoalDist * factor));
        if (!this.inspectMode) {
          // 缩近时自然压低倾角便于看清盔甲与兵器，拉远时抬高俯视战局
          const t = (this.camGoalDist - 5.5) / (78 - 5.5);
          this.camGoalPitch = 0.36 + t * 0.62;
        }
      },
      { passive: false },
    );
  }

  private updateCameraControls(dt: number): void {
    if (this.inspectMode) {
      // 审模模式缓缓围绕目标旋转，同时跟随目标士兵移动
      this.camGoalYaw += dt * 0.24;
      const state = this.sim.getState();
      let s: SoldierSnapshot | undefined;
      if (this.inspectFocusType) {
        s = state.soldiers.find((u) => u.alive && u.unitType === this.inspectFocusType);
      } else {
        const sel = state.squads.find((sq) => sq.selected && sq.aliveCount > 0);
        s = sel
          ? state.soldiers.find((u) => u.alive && u.squadId === sel.id)
          : state.soldiers.find((u) => u.alive && u.faction === 'ming');
      }
      if (s) {
        this.camGoalTarget.set(s.x, s.y + 1.05, s.z);
      }
    } else {
      const panSpeed = (18 + this.camDist * 0.65) * dt;
      let fwd = 0;
      let right = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
      if (this.keys.has('KeyS') && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) fwd -= 1;
      if (this.keys.has('ArrowDown')) fwd -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;

      if (this.keys.has('KeyQ')) this.camGoalYaw += 1.35 * dt;
      if (this.keys.has('KeyE')) this.camGoalYaw -= 1.35 * dt;

      if (fwd !== 0 || right !== 0) {
        const len = Math.hypot(fwd, right) || 1;
        fwd /= len;
        right /= len;
        const sinY = Math.sin(this.camYaw);
        const cosY = Math.cos(this.camYaw);
        // 相机朝向水平向量为 (-sinY, -cosY)
        const moveX = (-sinY * fwd + cosY * right) * panSpeed;
        const moveZ = (-cosY * fwd - sinY * right) * panSpeed;
        const nx = Math.max(-WORLD.half + 8, Math.min(WORLD.half - 8, this.camGoalTarget.x + moveX));
        const nz = Math.max(-WORLD.half + 8, Math.min(WORLD.half - 8, this.camGoalTarget.z + moveZ));
        this.camGoalTarget.set(nx, sampleTerrainHeight(nx, nz), nz);
      }
    }

    const damp = 1 - Math.exp(-dt * 8.5);
    this.updateCameraTransform(damp);
  }

  private updateCameraTransform(alpha: number): void {
    this.camTarget.lerp(this.camGoalTarget, alpha);
    this.camYaw += (this.camGoalYaw - this.camYaw) * alpha;
    this.camPitch += (this.camGoalPitch - this.camPitch) * alpha;
    this.camDist += (this.camGoalDist - this.camDist) * alpha;

    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist;
    const cx = this.camTarget.x + Math.sin(this.camYaw) * horiz;
    const cz = this.camTarget.z + Math.cos(this.camYaw) * horiz;
    const groundY = sampleTerrainHeight(cx, cz);
    const cy = Math.max(groundY + 1.2, this.camTarget.y + vert);

    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.camTarget);
    this.audio.updateListener(this.camTarget.x, this.camTarget.z);
  }

  private updateClickPulse(dt: number): void {
    if (!this.clickPulseMesh.visible) return;
    this.clickPulseAge += dt;
    const dur = 0.65;
    if (this.clickPulseAge >= dur) {
      this.clickPulseMesh.visible = false;
      return;
    }
    const t = this.clickPulseAge / dur;
    this.clickPulseMesh.scale.setScalar(0.5 + t * 2.4);
    const mat = this.clickPulseMesh.material as THREE.MeshBasicMaterial;
    mat.opacity = (1 - t) * 0.85;
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTs) / 1000));
    this.lastFrameTs = now;

    // 1. 推演模拟与消费事件
    const state = this.sim.step(dt);
    if (state.events.length > 0) {
      this.vfx.spawnFromEvents(state.events);
      this.audio.playEvents(state.events);
    }

    // 2. 更新环境风摆、骨骼动画、VFX、相机与 HUD
    this.env.update(state.timeSec);
    this.syncSoldiers(state, dt);
    this.vfx.update(dt, state);
    this.updateClickPulse(dt);
    this.updateCameraControls(dt);

    const viewSpan = Math.max(18, Math.min(72, this.camDist * 1.15));
    this.hud.update(state, {
      x: this.camTarget.x,
      z: this.camTarget.z,
      viewWidth: viewSpan * this.camera.aspect,
      viewHeight: viewSpan,
      yaw: this.camYaw,
    });

    this.renderer.render(this.scene, this.camera);
  };

  /** 暴露只读与视角验收接口，便于浏览器实机核验三类精细建模与战斗状态 */
  private exposeDebugHandle(): void {
    (window as unknown as Record<string, unknown>).__SARHU_DEMO__ = {
      getState: () => this.sim.getState(),
      getLoadedGlbs: () => this.glbRegistry.getLoadedModelNames(),
      setInspectUnit: (unitType: UnitType | null) => {
        if (unitType) {
          this.setInspectMode(true, unitType);
          this.updateCameraTransform(1);
        } else {
          this.setInspectMode(false);
          this.updateCameraTransform(1);
        }
      },
      setCamera: (x: number, z: number, dist = 36, pitch = 0.78, yaw = -0.62) => {
        this.inspectMode = false;
        this.hud.setInspectMode(false);
        this.camGoalTarget.set(x, sampleTerrainHeight(x, z), z);
        this.camGoalDist = dist;
        this.camGoalPitch = pitch;
        this.camGoalYaw = yaw;
        this.updateCameraTransform(1);
      },
      selectSquads: (ids: string[]) => this.sim.selectSquads(ids, false),
      issueCommand: (cmd: SquadCommand) => this.handleCommand(cmd),
      fastForward: (seconds: number) => {
        const steps = Math.max(1, Math.round(seconds / 0.05));
        let st = this.sim.getState();
        for (let i = 0; i < steps; i++) {
          st = this.sim.step(0.05);
          if (st.events.length > 0) this.vfx.spawnFromEvents(st.events);
          this.vfx.update(0.05, st);
        }
        this.syncSoldiers(st, 0.05);
        this.renderer.render(this.scene, this.camera);
        return st;
      },
    };
  }
}

new SarhuBattleApp();
