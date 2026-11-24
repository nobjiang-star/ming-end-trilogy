import * as THREE from 'three';
import { sampleTerrainHeight, type PerformanceTier } from '../shared/contracts';
import type { ScenarioConfig } from './scenarioRegistry';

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

  private savedPose: CameraPoseSnapshot = {
    x: 64,
    z: -12,
    dist: 64,
    yaw: -0.58,
    pitch: 0.56,
  };

  private shakeTimeLeft = 0;
  private shakeIntensity = 0;

  constructor(deps: CameraControllerDeps) {
    this.camera = deps.camera;
    this.sunLight = deps.sunLight;
    this.sunDir = deps.sunDir;
    this.onDirty = deps.onDirty;
    this.onPostResize = deps.onPostResize;
  }

  public resetToScenario(config: ScenarioConfig): void {
    const d = config.defaultCamera;
    this.inspectMode = false;
    this.shakeTimeLeft = 0;
    this.shakeIntensity = 0;
    this.target.set(d.x, sampleTerrainHeight(d.x, d.z), d.z);
    this.dist = d.dist;
    this.yaw = d.yaw;
    this.pitch = d.pitch;
    this.savedPose = { ...d };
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
    this.target.set(cx, sampleTerrainHeight(cx, cz), cz);
    if (dist !== undefined) {
      this.dist = Math.max(6, Math.min(185, dist));
    }
    this.updateTransform();
  }

  public setExplicitPose(
    x: number,
    z: number,
    bounds: { maxX: number; maxZ: number },
    dist?: number,
    yaw?: number,
    pitch?: number,
  ): void {
    if (yaw !== undefined) this.yaw = yaw;
    if (pitch !== undefined) this.pitch = Math.max(0.24, Math.min(1.38, pitch));
    this.focusWorld(x, z, bounds, dist);
  }

  public applyOrbitDrag(dx: number, dy: number): number {
    const dYaw = Math.abs(dx) * 0.0055;
    const dPitch = Math.abs(dy) * 0.005;
    this.yaw -= dx * 0.0055;
    this.pitch = Math.max(0.24, Math.min(1.38, this.pitch + dy * 0.005));
    this.updateTransform();
    return dYaw + dPitch;
  }

  public applyWheelZoom(deltaY: number): void {
    const factor = 1 + Math.sign(deltaY) * 0.1;
    this.dist = Math.max(4.2, Math.min(185, this.dist * factor));
    this.updateTransform();
  }

  public updateKeyboardControls(
    keysDown: ReadonlySet<string>,
    dt: number,
    bounds: { maxX: number; maxZ: number },
  ): CameraControlStep {
    const panSpeed = (0.65 * this.dist + 16) * dt;
    const rotSpeed = 1.45 * dt;
    let moved = false;
    let pannedDist = 0;
    let rotatedRad = 0;

    if (keysDown.has('KeyQ')) {
      this.yaw += rotSpeed;
      rotatedRad += rotSpeed;
      moved = true;
    }
    if (keysDown.has('KeyE')) {
      this.yaw -= rotSpeed;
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
      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      const nx = Math.max(
        -bounds.maxX,
        Math.min(bounds.maxX, this.target.x + (forwardX * fwd + rightX * right) * panSpeed),
      );
      const nz = Math.max(
        -bounds.maxZ,
        Math.min(bounds.maxZ, this.target.z + (forwardZ * fwd + rightZ * right) * panSpeed),
      );
      this.target.set(nx, sampleTerrainHeight(nx, nz), nz);
      pannedDist = panSpeed;
      moved = true;
    }

    if (moved) {
      this.updateTransform();
    }
    return { moved, pannedDist, rotatedRad };
  }

  public enterInspect(x: number, y: number, z: number, facing: number, isCavalry: boolean): void {
    if (!this.inspectMode) {
      this.savedPose = {
        x: this.target.x,
        z: this.target.z,
        dist: this.dist,
        yaw: this.yaw,
        pitch: this.pitch,
      };
    }
    this.inspectMode = true;
    this.target.set(x, y + 1.15, z);
    this.dist = isCavalry ? 6.8 : 5.4;
    this.pitch = 0.28;
    this.yaw = facing + 0.52;
    this.updateTransform();
  }

  public followInspectTarget(x: number, y: number, z: number): void {
    if (!this.inspectMode) return;
    this.target.set(x, y + 1.1, z);
    this.updateTransform();
  }

  public exitInspect(): boolean {
    if (!this.inspectMode) return false;
    this.inspectMode = false;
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

  public handleResize(renderer: THREE.WebGLRenderer, tier: PerformanceTier): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const dprCap = tier === 'smooth' ? 1.25 : tier === 'standard' ? 1.5 : 2.0;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    this.onPostResize(w, h, dpr);
    this.updateSunShadowCamera();
    this.onDirty();
  }

  public updateSunShadowCamera(): void {
    if (!this.sunLight.castShadow) return;

    const shadowRes = Math.max(512, this.sunLight.shadow.mapSize.x || 1024);
    const halfSpan = THREE.MathUtils.clamp(this.dist * 0.85, 40, 80);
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

    const cam = this.sunLight.shadow.camera;
    cam.left = -halfSpan;
    cam.right = halfSpan;
    cam.top = halfSpan;
    cam.bottom = -halfSpan;
    cam.updateProjectionMatrix();

    this.sunLight.target.position.copy(this.shadowTargetSnapped);
    this.sunLight.position
      .copy(this.shadowTargetSnapped)
      .addScaledVector(this.sunDir, 190);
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
