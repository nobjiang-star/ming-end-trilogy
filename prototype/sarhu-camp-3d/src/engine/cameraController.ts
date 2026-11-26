import * as THREE from 'three';
import { sampleTerrainHeight, smoothStep, type PerformanceTier } from '../shared/contracts';
import { getScenarioConfig, type CameraLimitsConfig, type ScenarioConfig } from './scenarioRegistry';

export interface CameraPoseSnapshot {
  x: number;
  z: number;
  dist: number;
  yaw: number;
  pitch: number;
}

export interface CameraControlStep {
  moved: boolean;
  pannedDist: number;
  rotatedRad: number;
}

export interface CameraControllerDeps {
  camera: THREE.PerspectiveCamera;
  sunLight: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  onDirty: () => void;
  onPostResize: (width: number, height: number, dpr: number) => void;
}

/**
 * RTS 轨道与俯冲相机控制器（从 main.ts 抽离）。
 * 管理边界钳制、审模特写切换、太阳纹素对齐阴影投射及冲击微震动。
 */
export class RtsCameraController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly sunDir: THREE.Vector3;
  private readonly onDirty: () => void;
  private readonly onPostResize: (width: number, height: number, dpr: number) => void;

  private readonly shadowBasisUp = new THREE.Vector3(0, 1, 0);
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly shadowTargetSnapped = new THREE.Vector3();

  public readonly target = new THREE.Vector3(64, sampleTerrainHeight(64, -12), -12);
  public dist = 64;
  public yaw = -0.58;
  public pitch = 0.56;
  public inspectMode = false;

  private desiredTargetX = 64;
  private desiredTargetZ = -12;
  private desiredDist = 64;
  private desiredYaw = -0.58;
  private desiredPitch = 0.56;

  private savedPose: CameraPoseSnapshot = {
    x: 64,
    z: -12,
    dist: 64,
    yaw: -0.58,
    pitch: 0.56,
  };

  private shakeTimeLeft = 0;
  private shakeIntensity = 0;
  private limits: CameraLimitsConfig = getScenarioConfig('sarhu').cameraLimits;

  constructor(deps: CameraControllerDeps) {
    this.camera = deps.camera;
    this.sunLight = deps.sunLight;
    this.sunDir = deps.sunDir;
    this.onDirty = deps.onDirty;
    this.onPostResize = deps.onPostResize;
  }

  private getEffectiveMinPitch(dist: number): number {
    const l = this.limits;
    if (dist <= l.highAltStartDist || l.maxDist <= l.highAltStartDist) {
      return l.minPitch;
    }
    const t = smoothStep(l.highAltStartDist, l.maxDist, dist);
    return THREE.MathUtils.lerp(l.minPitch, l.highAltMinPitch, t);
  }

  private clampPitchForDist(pitch: number, dist: number): number {
    const minP = this.inspectMode ? 0.18 : this.getEffectiveMinPitch(dist);
    return Math.max(minP, Math.min(this.limits.maxPitch, pitch));
  }

  public resetToScenario(config: ScenarioConfig): void {
    const d = config.defaultCamera;
    this.limits = config.cameraLimits;
    this.inspectMode = false;
    this.shakeTimeLeft = 0;
    this.shakeIntensity = 0;
    this.target.set(d.x, sampleTerrainHeight(d.x, d.z), d.z);
    this.dist = THREE.MathUtils.clamp(d.dist, this.limits.minDist, this.limits.maxDist);
    this.yaw = d.yaw;
    this.pitch = this.clampPitchForDist(d.pitch, this.dist);
    this.desiredTargetX = d.x;
    this.desiredTargetZ = d.z;
    this.desiredDist = this.dist;
    this.desiredYaw = d.yaw;
    this.desiredPitch = this.pitch;
    this.savedPose = { ...d, dist: this.dist, pitch: this.pitch };
    this.updateTransform();
  }

  public focusWorld(
    x: number,
    z: number,
    bounds: { maxX: number; maxZ: number },
    dist?: number,
  ): void {
    const cx = Math.max(-bounds.maxX, Math.min(bounds.maxX, x));
    const cz = Math.max(-bounds.maxZ, Math.min(bounds.maxZ, z));
    this.desiredTargetX = cx;
    this.desiredTargetZ = cz;
    if (dist !== undefined) {
      this.desiredDist = THREE.MathUtils.clamp(dist, this.limits.minDist, this.limits.maxDist);
      this.desiredPitch = this.clampPitchForDist(this.desiredPitch, this.desiredDist);
    }
    this.onDirty();
  }

  public setExplicitPose(
    x: number,
    z: number,
    bounds: { maxX: number; maxZ: number },
    dist?: number,
    yaw?: number,
    pitch?: number,
  ): void {
    const cx = Math.max(-bounds.maxX, Math.min(bounds.maxX, x));
    const cz = Math.max(-bounds.maxZ, Math.min(bounds.maxZ, z));
    if (yaw !== undefined) {
      this.yaw = yaw;
      this.desiredYaw = yaw;
    }
    if (dist !== undefined) {
      const clampedDist = THREE.MathUtils.clamp(
        dist,
        this.inspectMode ? 4.2 : this.limits.minDist,
        this.limits.maxDist,
      );
      this.dist = clampedDist;
      this.desiredDist = clampedDist;
    }
    if (pitch !== undefined) {
      const clampedPitch = this.clampPitchForDist(pitch, this.dist);
      this.pitch = clampedPitch;
      this.desiredPitch = clampedPitch;
    } else {
      this.pitch = this.clampPitchForDist(this.pitch, this.dist);
      this.desiredPitch = this.clampPitchForDist(this.desiredPitch, this.desiredDist);
    }
    this.desiredTargetX = cx;
    this.desiredTargetZ = cz;
    this.target.set(cx, sampleTerrainHeight(cx, cz), cz);
    this.updateTransform();
  }

  public applyOrbitDrag(dx: number, dy: number): number {
    const dYaw = Math.abs(dx) * 0.0055;
    const dPitch = Math.abs(dy) * 0.005;
    this.desiredYaw -= dx * 0.0055;
    this.desiredPitch = this.clampPitchForDist(this.desiredPitch + dy * 0.005, this.desiredDist);
    this.yaw = this.desiredYaw;
    this.pitch = this.desiredPitch;
    this.updateTransform();
    return dYaw + dPitch;
  }

  public applyWheelZoom(deltaY: number): void {
    // 比例阻尼缩放：兼容 Mac 触控板高频微幅双指滑动与传统鼠标滚轮
    const norm = THREE.MathUtils.clamp(deltaY, -140, 140) / 140;
    const minD = this.inspectMode ? 4.2 : this.limits.minDist;
    const maxD = this.inspectMode ? 18 : this.limits.maxDist;
    this.desiredDist = THREE.MathUtils.clamp(
      this.desiredDist * Math.pow(1.18, norm),
      minD,
      maxD,
    );
    // 高空压陡 pitch：拉远时自动抬高最小俯角，拉近后仍可自由低俯指挥
    this.desiredPitch = this.clampPitchForDist(this.desiredPitch, this.desiredDist);
    this.onDirty();
  }

  public updateSmooth(dt: number): boolean {
    if (this.inspectMode) return false;
    const alpha = 1 - Math.exp(-13.5 * Math.min(dt, 0.08));
    const dX = this.desiredTargetX - this.target.x;
    const dZ = this.desiredTargetZ - this.target.z;
    const dDist = this.desiredDist - this.dist;
    const dYaw = this.desiredYaw - this.yaw;
    const dPitch = this.desiredPitch - this.pitch;

    if (
      Math.abs(dX) < 0.008 &&
      Math.abs(dZ) < 0.008 &&
      Math.abs(dDist) < 0.008 &&
      Math.abs(dYaw) < 0.0008 &&
      Math.abs(dPitch) < 0.0008
    ) {
      if (dX !== 0 || dZ !== 0 || dDist !== 0 || dYaw !== 0 || dPitch !== 0) {
        this.target.set(
          this.desiredTargetX,
          sampleTerrainHeight(this.desiredTargetX, this.desiredTargetZ),
          this.desiredTargetZ,
        );
        this.dist = this.desiredDist;
        this.yaw = this.desiredYaw;
        this.pitch = this.desiredPitch;
        this.updateTransform();
      }
      return false;
    }

    const nx = this.target.x + dX * alpha;
    const nz = this.target.z + dZ * alpha;
    this.target.set(nx, sampleTerrainHeight(nx, nz), nz);
    this.dist += dDist * alpha;
    this.yaw += dYaw * alpha;
    this.pitch += dPitch * alpha;
    this.updateTransform();
    return true;
  }

  public updateKeyboardControls(
    keysDown: ReadonlySet<string>,
    dt: number,
    bounds: { maxX: number; maxZ: number },
  ): CameraControlStep {
    const panSpeed = (0.85 * this.desiredDist + 18) * dt;
    const rotSpeed = 1.45 * dt;
    let moved = false;
    let pannedDist = 0;
    let rotatedRad = 0;

    if (keysDown.has('KeyQ')) {
      this.desiredYaw += rotSpeed;
      rotatedRad += rotSpeed;
      moved = true;
    }
    if (keysDown.has('KeyE')) {
      this.desiredYaw -= rotSpeed;
      rotatedRad += rotSpeed;
      moved = true;
    }

    let fwd = 0;
    let right = 0;
    if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) fwd += 1;
    if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) fwd -= 1;
    if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) right += 1;
    if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) right -= 1;

    if (!this.inspectMode && (fwd !== 0 || right !== 0)) {
      const len = Math.hypot(fwd, right);
      fwd /= len;
      right /= len;
      const forwardX = -Math.sin(this.desiredYaw);
      const forwardZ = -Math.cos(this.desiredYaw);
      const rightX = Math.cos(this.desiredYaw);
      const rightZ = -Math.sin(this.desiredYaw);

      const nx = Math.max(
        -bounds.maxX,
        Math.min(bounds.maxX, this.desiredTargetX + (forwardX * fwd + rightX * right) * panSpeed),
      );
      const nz = Math.max(
        -bounds.maxZ,
        Math.min(bounds.maxZ, this.desiredTargetZ + (forwardZ * fwd + rightZ * right) * panSpeed),
      );
      this.desiredTargetX = nx;
      this.desiredTargetZ = nz;
      pannedDist = panSpeed;
      moved = true;
    }

    if (moved) {
      if (this.inspectMode) {
        this.yaw = this.desiredYaw;
        this.updateTransform();
      } else {
        this.onDirty();
      }
    }
    return { moved, pannedDist, rotatedRad };
  }

  public enterInspect(x: number, y: number, z: number, facing: number, isCavalry: boolean): void {
    if (!this.inspectMode) {
      this.savedPose = {
        x: this.desiredTargetX,
        z: this.desiredTargetZ,
        dist: this.desiredDist,
        yaw: this.desiredYaw,
        pitch: this.desiredPitch,
      };
    }
    this.inspectMode = true;
    this.target.set(x, y + 1.15, z);
    this.dist = isCavalry ? 6.8 : 5.4;
    this.pitch = 0.28;
    this.yaw = facing + 0.52;
    this.desiredTargetX = x;
    this.desiredTargetZ = z;
    this.desiredDist = this.dist;
    this.desiredPitch = this.pitch;
    this.desiredYaw = this.yaw;
    this.updateTransform();
  }

  public followInspectTarget(x: number, y: number, z: number): void {
    if (!this.inspectMode) return;
    this.target.set(x, y + 1.1, z);
    this.desiredTargetX = x;
    this.desiredTargetZ = z;
    this.updateTransform();
  }

  public exitInspect(): boolean {
    if (!this.inspectMode) return false;
    this.inspectMode = false;
    this.desiredTargetX = this.savedPose.x;
    this.desiredTargetZ = this.savedPose.z;
    this.desiredDist = this.savedPose.dist;
    this.desiredYaw = this.savedPose.yaw;
    this.desiredPitch = this.savedPose.pitch;
    this.target.set(
      this.savedPose.x,
      sampleTerrainHeight(this.savedPose.x, this.savedPose.z),
      this.savedPose.z,
    );
    this.dist = this.savedPose.dist;
    this.yaw = this.savedPose.yaw;
    this.pitch = this.savedPose.pitch;
    this.updateTransform();
    return true;
  }

  public triggerShake(intensity: number, durationSec = 0.16): void {
    this.shakeTimeLeft = Math.max(this.shakeTimeLeft, durationSec);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  public clearShake(): void {
    this.shakeTimeLeft = 0;
    this.shakeIntensity = 0;
  }

  public updateShake(dt: number): boolean {
    if (this.shakeTimeLeft <= 0) return false;
    this.shakeTimeLeft = Math.max(0, this.shakeTimeLeft - dt);
    if (this.shakeTimeLeft === 0) {
      this.shakeIntensity = 0;
    }
    this.onDirty();
    return true;
  }

  public stepFinaleOrbit(dt: number, cx: number, cz: number): void {
    this.target.set(cx, sampleTerrainHeight(cx, cz) + 1.5, cz);
    this.dist = THREE.MathUtils.lerp(this.dist, 54, Math.min(1, dt * 1.4));
    this.pitch = THREE.MathUtils.lerp(this.pitch, 0.44, Math.min(1, dt * 1.4));
    this.yaw += 0.24 * dt;
    this.updateTransform();
  }

  public renderWithPost(renderFn: () => void): void {
    if (this.shakeTimeLeft > 0) {
      const ratio = this.shakeTimeLeft / 0.16;
      const amp = this.shakeIntensity * ratio;
      const t = performance.now() * 0.075;
      const ox = Math.sin(t * 1.7) * amp;
      const oy = Math.cos(t * 2.3) * amp * 0.65;
      const oz = Math.sin(t * 1.3 + 1.1) * amp;
      this.camera.position.x += ox;
      this.camera.position.y += oy;
      this.camera.position.z += oz;
      renderFn();
      this.camera.position.x -= ox;
      this.camera.position.y -= oy;
      this.camera.position.z -= oz;
      return;
    }
    renderFn();
  }

  public handleResize(
    renderer: THREE.WebGLRenderer,
    tier: PerformanceTier,
    dprScale = 1.0,
  ): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const dprCap =
      tier === 'smooth' ? 1.0 : tier === 'standard' || tier === 'grand7000' ? 1.25 : 1.5;
    const baseDpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const dpr = Math.max(0.75, baseDpr * Math.max(0.7, Math.min(1.0, dprScale)));
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    this.onPostResize(w, h, dpr);
    this.updateSunShadowCamera();
    this.onDirty();
  }

  public updateSunShadowCamera(): void {
    if (!this.sunLight.castShadow) return;

    const shadowRes = Math.max(512, this.sunLight.shadow.mapSize.x || 1024);
    const halfSpan = Math.min(
      82,
      THREE.MathUtils.clamp(
        this.dist * this.limits.shadowDistMul,
        this.limits.shadowHalfMin,
        this.limits.shadowHalfMax,
      ),
    );
    const texelSize = (halfSpan * 2) / shadowRes;

    this.shadowRight.crossVectors(this.shadowBasisUp, this.sunDir).normalize();
    this.shadowUp.crossVectors(this.sunDir, this.shadowRight).normalize();

    const rx = Math.round(this.target.dot(this.shadowRight) / texelSize) * texelSize;
    const ry = Math.round(this.target.dot(this.shadowUp) / texelSize) * texelSize;
    const rz = this.target.dot(this.sunDir);

    this.shadowTargetSnapped
      .set(0, 0, 0)
      .addScaledVector(this.shadowRight, rx)
      .addScaledVector(this.shadowUp, ry)
      .addScaledVector(this.sunDir, rz);

    const sunOffsetDist = Math.max(210, halfSpan * 1.85);
    const cam = this.sunLight.shadow.camera;
    cam.left = -halfSpan;
    cam.right = halfSpan;
    cam.top = halfSpan;
    cam.bottom = -halfSpan;
    cam.near = 10;
    cam.far = Math.max(480, sunOffsetDist + halfSpan * 2.2);
    cam.updateProjectionMatrix();

    this.sunLight.target.position.copy(this.shadowTargetSnapped);
    this.sunLight.position
      .copy(this.shadowTargetSnapped)
      .addScaledVector(this.sunDir, sunOffsetDist);
    this.sunLight.target.updateMatrixWorld();
  }

  public updateTransform(): void {
    const horiz = Math.cos(this.pitch) * this.dist;
    const vert = Math.sin(this.pitch) * this.dist;
    const ox = Math.sin(this.yaw) * horiz;
    const oz = Math.cos(this.yaw) * horiz;
    this.camera.position.set(
      this.target.x + ox,
      this.target.y + vert,
      this.target.z + oz,
    );
    this.camera.lookAt(this.target);
    this.updateSunShadowCamera();
    this.onDirty();
  }
}
