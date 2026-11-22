import * as THREE from 'three';
import {
  sampleTerrainHeight,
  type BattleEvent,
  type OrderState,
  type SimulationState,
  type SquadSnapshot,
} from '../shared/contracts';
import { getAssetTextures, type AssetTextureSet } from './textures';

type ParticleKind = 'smoke' | 'dust' | 'flash' | 'spark';

interface VfxParticle {
  sprite: THREE.Sprite;
  kind: ParticleKind;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  peakOpacity: number;
  spin: number;
}

interface FlyingArrow {
  group: THREE.Group;
  trailLine: THREE.Line;
  trailPositions: Float32Array;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  planted: boolean;
  age: number;
  maxAge: number;
}

interface SquadVisualOverlay {
  group: THREE.Group;
  selectLine: THREE.Line;
  orderLine: THREE.Line;
  cmdLine: THREE.Line;
  cmdArrow: THREE.Line;
  selectGeo: THREE.BufferGeometry;
  orderGeo: THREE.BufferGeometry;
  cmdLineGeo: THREE.BufferGeometry;
  cmdArrowGeo: THREE.BufferGeometry;
}

const MAX_PARTICLES = 360;
const MAX_ARROWS = 140;
const RING_SEGMENTS = 36;
const CMD_STEPS = 16;

function orderStateColor(order: OrderState, isMing: boolean): number {
  switch (order) {
    case 'STEADY':
      return isMing ? 0xc29f6d : 0x5c7d9e;
    case 'SHAKEN':
      return 0xd6a64c;
    case 'WAVERING':
      return 0xd97336;
    case 'ROUTED':
      return 0xd44638;
  }
}

/**
 * 1619 萨尔浒战斗视觉特效与战术地面可读层管理器：
 * - 火绳枪短促口焰 + 慢速漂移白灰体积硝烟（绝不画开花爆炸）
 * - 抛物线羽箭 + 淡灰风迹 + 落地插土（绝不画发光激光拖尾）
 * - 近战扬尘与金铁火花
 * - 编队选中白描边圈、秩序状态微光圈、移动/撤离地面箭头线
 */
export class BattleVfxManager {
  private readonly scene: THREE.Scene;
  private readonly textures: AssetTextureSet;
  private readonly root = new THREE.Group();
  private readonly particles: VfxParticle[] = [];
  private readonly arrows: FlyingArrow[] = [];
  private readonly squadOverlays = new Map<string, SquadVisualOverlay>();

  // Shared arrow geometries & materials
  private readonly arrowShaftGeo: THREE.BufferGeometry;
  private readonly arrowFletchGeo: THREE.BufferGeometry;
  private readonly arrowTipGeo: THREE.BufferGeometry;
  private readonly arrowWoodMat: THREE.MeshStandardMaterial;
  private readonly arrowFletchMat: THREE.MeshStandardMaterial;
  private readonly arrowIronMat: THREE.MeshStandardMaterial;
  private readonly arrowTrailMat: THREE.LineBasicMaterial;

  private clock = 0;

  constructor(scene: THREE.Scene, textures?: AssetTextureSet) {
    this.scene = scene;
    this.textures = textures ?? getAssetTextures();
    this.root.name = 'battle_vfx_layer';
    this.scene.add(this.root);

    // Arrow geometry pointing along +Z
    this.arrowShaftGeo = new THREE.CylinderGeometry(0.008, 0.009, 0.86, 6);
    this.arrowShaftGeo.rotateX(Math.PI / 2);
    this.arrowTipGeo = new THREE.ConeGeometry(0.017, 0.08, 4);
    this.arrowTipGeo.rotateX(Math.PI / 2);
    this.arrowTipGeo.translate(0, 0, 0.45);
    this.arrowFletchGeo = new THREE.ConeGeometry(0.032, 0.14, 3, 1, true);
    this.arrowFletchGeo.rotateX(-Math.PI / 2);
    this.arrowFletchGeo.translate(0, 0, -0.35);

    this.arrowWoodMat = new THREE.MeshStandardMaterial({ color: 0x8b6742, roughness: 0.85 });
    this.arrowFletchMat = new THREE.MeshStandardMaterial({
      color: 0xd9d2c3,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    this.arrowIronMat = new THREE.MeshStandardMaterial({
      color: 0x62676d,
      metalness: 0.78,
      roughness: 0.45,
    });
    this.arrowTrailMat = new THREE.LineBasicMaterial({
      color: 0xd8d3c8,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
  }

  private spawnParticle(opts: {
    kind: ParticleKind;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    startScale: number;
    endScale: number;
    peakOpacity: number;
    color: number;
    additive?: boolean;
  }): void {
    if (this.particles.length >= MAX_PARTICLES) {
      const oldest = this.particles.shift();
      if (oldest) {
        this.root.remove(oldest.sprite);
        oldest.sprite.material.dispose();
      }
    }

    const useGlow = opts.kind === 'flash' || opts.kind === 'spark';
    const mat = new THREE.SpriteMaterial({
      map: useGlow ? this.textures.glowSprite : this.textures.smokeSprite,
      color: opts.color,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    mat.rotation = Math.random() * Math.PI * 2;

    const sprite = new THREE.Sprite(mat);
    sprite.position.set(opts.x, opts.y, opts.z);
    sprite.scale.setScalar(opts.startScale);
    sprite.renderOrder = useGlow ? 5 : 4;
    this.root.add(sprite);

    this.particles.push({
      sprite,
      kind: opts.kind,
      age: 0,
      life: opts.life,
      vx: opts.vx,
      vy: opts.vy,
      vz: opts.vz,
      startScale: opts.startScale,
      endScale: opts.endScale,
      peakOpacity: opts.peakOpacity,
      spin: (Math.random() - 0.5) * (opts.kind === 'smoke' ? 0.45 : 0.8),
    });
  }

  /** 火绳枪齐射：短促暖橙口焰 + 8~12 团慢速向东南漂移的白灰软粒子硝烟 */
  private spawnMatchlockVolley(ev: BattleEvent): void {
    const dx = (ev.targetX ?? ev.x + 8) - ev.x;
    const dz = (ev.targetZ ?? ev.z - 8) - ev.z;
    const dist = Math.hypot(dx, dz) || 1;
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const perpX = -dirZ;
    const perpZ = dirX;

    const shooters = Math.max(1, Math.min(8, ev.count ? Math.ceil(ev.count * 0.5) : 4));
    const puffPerShooter = Math.max(2, Math.round(10 / shooters));

    for (let s = 0; s < shooters; s++) {
      const lateral = shooters > 1 ? ((s / (shooters - 1)) - 0.5) * Math.min(7.5, shooters * 1.15) : 0;
      const ox = ev.x + perpX * lateral + (Math.random() - 0.5) * 0.65 + dirX * 0.6;
      const oz = ev.z + perpZ * lateral + (Math.random() - 0.5) * 0.65 + dirZ * 0.6;
      const oy = sampleTerrainHeight(ox, oz) + 1.38;

      // Crisp short muzzle flash (0.09–0.13s, NO cartoon fireball!)
      this.spawnParticle({
        kind: 'flash',
        x: ox + dirX * 0.35,
        y: oy,
        z: oz + dirZ * 0.35,
        vx: dirX * 1.6,
        vy: 0.15,
        vz: dirZ * 1.6,
        life: 0.09 + Math.random() * 0.045,
        startScale: 0.42,
        endScale: 0.85,
        peakOpacity: 0.92,
        color: 0xffb257,
        additive: true,
      });

      // Billowing warm-grey black-powder smoke puffs (8–12 total per volley)
      for (let p = 0; p < puffPerShooter; p++) {
        const forwardKick = 0.7 + Math.random() * 1.9;
        const warmTint = Math.random() > 0.45 ? 0xe8e4dc : 0xd9d4ca;
        this.spawnParticle({
          kind: 'smoke',
          x: ox + dirX * (0.4 + p * 0.35) + (Math.random() - 0.5) * 0.55,
          y: oy + (Math.random() - 0.35) * 0.32,
          z: oz + dirZ * (0.4 + p * 0.35) + (Math.random() - 0.5) * 0.55,
          vx: dirX * forwardKick + 0.55 + Math.random() * 0.4, // SE breeze drift (+X, +Z)
          vy: 0.45 + Math.random() * 0.52,
          vz: dirZ * forwardKick + 0.45 + Math.random() * 0.35,
          life: 4.0 + Math.random() * 2.4,
          startScale: 0.65 + Math.random() * 0.35,
          endScale: 3.1 + Math.random() * 1.5,
          peakOpacity: 0.46 + Math.random() * 0.16,
          color: warmTint,
        });
      }
    }
  }

  /** 弓箭齐射：真实抛物线飞行羽箭 + 克制微弱灰白风迹 + 落地插土 */
  private spawnArrowVolley(ev: BattleEvent): void {
    const tx = ev.targetX ?? ev.x - 16;
    const tz = ev.targetZ ?? ev.z + 16;
    const arrowCount = Math.max(4, Math.min(12, ev.count ?? 8));

    for (let i = 0; i < arrowCount; i++) {
      if (this.arrows.length >= MAX_ARROWS) {
        const old = this.arrows.shift();
        if (old) {
          this.root.remove(old.group);
          this.root.remove(old.trailLine);
          old.trailLine.geometry.dispose();
        }
      }

      const sx = ev.x + (Math.random() - 0.5) * 5.2;
      const sz = ev.z + (Math.random() - 0.5) * 5.2;
      const sy = sampleTerrainHeight(sx, sz) + 1.55;

      const ex = tx + (Math.random() - 0.5) * 6.5;
      const ez = tz + (Math.random() - 0.5) * 6.5;
      const ey = sampleTerrainHeight(ex, ez) + 0.35 + Math.random() * 0.6;

      const horizDist = Math.hypot(ex - sx, ez - sz);
      const flightTime = Math.max(0.45, Math.min(1.65, horizDist / 26 + (Math.random() - 0.5) * 0.14));
      const gravity = 15.5;
      const vx = (ex - sx) / flightTime;
      const vz = (ez - sz) / flightTime;
      const vy = (ey - sy + 0.5 * gravity * flightTime * flightTime) / flightTime;

      const group = new THREE.Group();
      const shaft = new THREE.Mesh(this.arrowShaftGeo, this.arrowWoodMat);
      const tip = new THREE.Mesh(this.arrowTipGeo, this.arrowIronMat);
      const fletch = new THREE.Mesh(this.arrowFletchGeo, this.arrowFletchMat);
      group.add(shaft, tip, fletch);
      group.position.set(sx, sy, sz);
      this.root.add(group);

      const trailPositions = new Float32Array(6);
      trailPositions[0] = sx;
      trailPositions[1] = sy;
      trailPositions[2] = sz;
      trailPositions[3] = sx;
      trailPositions[4] = sy;
      trailPositions[5] = sz;

      const trailGeo = new THREE.BufferGeometry();
      trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
      const trailLine = new THREE.Line(trailGeo, this.arrowTrailMat);
      this.root.add(trailLine);

      this.arrows.push({
        group,
        trailLine,
        trailPositions,
        pos: new THREE.Vector3(sx, sy, sz),
        vel: new THREE.Vector3(vx, vy, vz),
        planted: false,
        age: 0,
        maxAge: 11.5 + Math.random() * 3.5,
      });
    }
  }

  /** 近战接敌：坡地扬尘 + 克制微弱金铁火花 */
  private spawnMeleeClash(ev: BattleEvent): void {
    const baseY = sampleTerrainHeight(ev.x, ev.z);

    // Kicked-up hillside ochre dust puffs
    for (let i = 0; i < 4; i++) {
      this.spawnParticle({
        kind: 'dust',
        x: ev.x + (Math.random() - 0.5) * 2.2,
        y: baseY + 0.35 + Math.random() * 0.35,
        z: ev.z + (Math.random() - 0.5) * 2.2,
        vx: (Math.random() - 0.5) * 0.9 + 0.35,
        vy: 0.32 + Math.random() * 0.38,
        vz: (Math.random() - 0.5) * 0.9 + 0.25,
        life: 1.6 + Math.random() * 1.1,
        startScale: 0.75,
        endScale: 2.35,
        peakOpacity: 0.28,
        color: 0xa7916f,
      });
    }

    // Subtle metallic steel clash sparks
    for (let i = 0; i < 4; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 2.4;
      this.spawnParticle({
        kind: 'spark',
        x: ev.x + (Math.random() - 0.5) * 0.9,
        y: baseY + 1.15 + Math.random() * 0.4,
        z: ev.z + (Math.random() - 0.5) * 0.9,
        vx: Math.cos(ang) * spd,
        vy: 1.4 + Math.random() * 1.8,
        vz: Math.sin(ang) * spd,
        life: 0.16 + Math.random() * 0.12,
        startScale: 0.16,
        endScale: 0.04,
        peakOpacity: 0.85,
        color: 0xffd796,
        additive: true,
      });
    }
  }

  public spawnFromEvents(events: BattleEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'matchlock_volley') {
        this.spawnMatchlockVolley(ev);
      } else if (ev.type === 'arrow_volley') {
        this.spawnArrowVolley(ev);
      } else if (ev.type === 'melee_clash') {
        this.spawnMeleeClash(ev);
      } else if (ev.type === 'soldier_down') {
        const y = sampleTerrainHeight(ev.x, ev.z);
        this.spawnParticle({
          kind: 'dust',
          x: ev.x,
          y: y + 0.28,
          z: ev.z,
          vx: 0.25 + (Math.random() - 0.5) * 0.4,
          vy: 0.24,
          vz: 0.2 + (Math.random() - 0.5) * 0.4,
          life: 1.35,
          startScale: 0.55,
          endScale: 1.65,
          peakOpacity: 0.24,
          color: 0x9e8867,
        });
      }
    }
  }

  private getOrCreateSquadOverlay(squadId: string): SquadVisualOverlay {
    const existing = this.squadOverlays.get(squadId);
    if (existing) return existing;

    const group = new THREE.Group();
    group.name = `squad_overlay_${squadId}`;

    const selectGeo = new THREE.BufferGeometry();
    selectGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3)
    );
    const selectMat = new THREE.LineBasicMaterial({
      color: 0xfaf7ef,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const selectLine = new THREE.Line(selectGeo, selectMat);
    selectLine.renderOrder = 6;

    const orderGeo = new THREE.BufferGeometry();
    orderGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3)
    );
    const orderMat = new THREE.LineBasicMaterial({
      color: 0xc9ab6e,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const orderLine = new THREE.Line(orderGeo, orderMat);
    orderLine.renderOrder = 5;

    const cmdLineGeo = new THREE.BufferGeometry();
    cmdLineGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((CMD_STEPS + 1) * 3), 3)
    );
    const cmdLineMat = new THREE.LineBasicMaterial({
      color: 0xf4ecd8,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const cmdLine = new THREE.Line(cmdLineGeo, cmdLineMat);
    cmdLine.renderOrder = 6;

    const cmdArrowGeo = new THREE.BufferGeometry();
    cmdArrowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const cmdArrowMat = new THREE.LineBasicMaterial({
      color: 0xf4ecd8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const cmdArrow = new THREE.Line(cmdArrowGeo, cmdArrowMat);
    cmdArrow.renderOrder = 6;

    group.add(orderLine, selectLine, cmdLine, cmdArrow);
    this.root.add(group);

    const overlay: SquadVisualOverlay = {
      group,
      selectLine,
      orderLine,
      cmdLine,
      cmdArrow,
      selectGeo,
      orderGeo,
      cmdLineGeo,
      cmdArrowGeo,
    };
    this.squadOverlays.set(squadId, overlay);
    return overlay;
  }

  private updateRingGeometry(
    geo: THREE.BufferGeometry,
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    facing: number,
    yLift: number
  ): void {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cos = Math.cos(facing);
    const sin = Math.sin(facing);

    for (let i = 0; i <= RING_SEGMENTS; i++) {
      const a = (i / RING_SEGMENTS) * Math.PI * 2;
      const lx = Math.cos(a) * rx;
      const lz = Math.sin(a) * rz;
      // Rotate oval to align cleanly with squad facing
      const wx = cx + lx * cos + lz * sin;
      const wz = cz - lx * sin + lz * cos;
      const wy = sampleTerrainHeight(wx, wz) + yLift;
      pos.setXYZ(i, wx, wy, wz);
    }
    pos.needsUpdate = true;
  }

  private updateSquadOverlays(squads: SquadSnapshot[]): void {
    const activeIds = new Set<string>();

    for (const sq of squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      activeIds.add(sq.id);

      const ov = this.getOrCreateSquadOverlay(sq.id);
      ov.group.visible = true;

      // Compute clean formation oval footprint scaled to alive count & cohesion
      const countScale = Math.sqrt(Math.max(1, sq.aliveCount) / Math.max(1, sq.initialCount));
      const spreadBoost = 1 + (1 - sq.cohesion) * 0.45;
      const baseRx = (sq.unitType === 'ming_spearman' ? 4.3 : 3.9) * (0.45 + 0.55 * countScale) * spreadBoost;
      const baseRz = (sq.unitType === 'ming_spearman' ? 2.45 : 2.35) * (0.45 + 0.55 * countScale) * spreadBoost;

      const isMing = sq.faction === 'ming';

      // 1. Order state subtle ground indicator halo
      const orderMat = ov.orderLine.material as THREE.LineBasicMaterial;
      orderMat.color.setHex(orderStateColor(sq.orderState, isMing));
      const pulse =
        sq.orderState === 'ROUTED'
          ? 0.45 + Math.abs(Math.sin(this.clock * 7.0)) * 0.4
          : sq.orderState === 'WAVERING'
            ? 0.36 + Math.sin(this.clock * 4.0) * 0.16
            : isMing
              ? 0.28
              : 0.22;
      orderMat.opacity = pulse;
      this.updateRingGeometry(
        ov.orderGeo,
        sq.centerX,
        sq.centerZ,
        baseRx + 0.35,
        baseRz + 0.35,
        sq.facing,
        0.14
      );

      // 2. Ming squad crisp white selection outline (白描边, matching TF01!)
      ov.selectLine.visible = isMing && sq.selected;
      if (ov.selectLine.visible) {
        this.updateRingGeometry(
          ov.selectGeo,
          sq.centerX,
          sq.centerZ,
          baseRx + 0.12,
          baseRz + 0.12,
          sq.facing,
          0.18
        );
      }

      // 3. Movement / Withdrawal target arrow line for Ming squads
      const dx = sq.targetX - sq.centerX;
      const dz = sq.targetZ - sq.centerZ;
      const dist = Math.hypot(dx, dz);
      const showCmd =
        isMing &&
        (sq.selected || sq.command === 'WITHDRAW') &&
        (sq.command === 'MOVE' || sq.command === 'WITHDRAW') &&
        dist > 1.8;

      ov.cmdLine.visible = showCmd;
      ov.cmdArrow.visible = showCmd;

      if (showCmd) {
        const isWithdraw = sq.command === 'WITHDRAW';
        const col = isWithdraw ? 0xedd088 : 0xf4f0e4;
        (ov.cmdLine.material as THREE.LineBasicMaterial).color.setHex(col);
        (ov.cmdArrow.material as THREE.LineBasicMaterial).color.setHex(col);
        (ov.cmdLine.material as THREE.LineBasicMaterial).opacity = sq.selected ? 0.78 : 0.42;

        const linePos = ov.cmdLineGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i <= CMD_STEPS; i++) {
          const t = i / CMD_STEPS;
          const x = THREE.MathUtils.lerp(sq.centerX, sq.targetX, t);
          const z = THREE.MathUtils.lerp(sq.centerZ, sq.targetZ, t);
          linePos.setXYZ(i, x, sampleTerrainHeight(x, z) + 0.2, z);
        }
        linePos.needsUpdate = true;

        // Arrowhead chevron at target
        const dirX = dx / dist;
        const dirZ = dz / dist;
        const wing = 1.05;
        const backX = sq.targetX - dirX * wing;
        const backZ = sq.targetZ - dirZ * wing;
        const sideX = -dirZ * (wing * 0.65);
        const sideZ = dirX * (wing * 0.65);

        const lx = backX + sideX;
        const lz = backZ + sideZ;
        const rx = backX - sideX;
        const rz = backZ - sideZ;

        const arrowPos = ov.cmdArrowGeo.attributes.position as THREE.BufferAttribute;
        arrowPos.setXYZ(0, lx, sampleTerrainHeight(lx, lz) + 0.22, lz);
        arrowPos.setXYZ(1, sq.targetX, sampleTerrainHeight(sq.targetX, sq.targetZ) + 0.22, sq.targetZ);
        arrowPos.setXYZ(2, rx, sampleTerrainHeight(rx, rz) + 0.22, rz);
        arrowPos.needsUpdate = true;
      }
    }

    // Hide overlays for eliminated / evacuated squads
    for (const [id, ov] of this.squadOverlays.entries()) {
      if (!activeIds.has(id)) {
        ov.group.visible = false;
      }
    }
  }

  public update(dt: number, state: SimulationState): void {
    const safeDt = Math.max(0.001, Math.min(dt, 0.1));
    this.clock += safeDt;

    // 1. Update billowing smoke, dust, flashes, sparks
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += safeDt;
      if (p.age >= p.life) {
        this.root.remove(p.sprite);
        p.sprite.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }

      const t = p.age / p.life;
      if (p.kind === 'smoke') {
        // Gentle early-spring SE wind drift & air drag
        p.vx += (0.85 - p.vx) * safeDt * 0.7;
        p.vz += (0.62 - p.vz) * safeDt * 0.7;
        p.vy *= 1 - safeDt * 0.35;
      } else if (p.kind === 'dust') {
        p.vx *= 1 - safeDt * 1.1;
        p.vz *= 1 - safeDt * 1.1;
        p.vy *= 1 - safeDt * 0.8;
      } else if (p.kind === 'spark') {
        p.vy -= 9.8 * safeDt;
      }

      p.sprite.position.x += p.vx * safeDt;
      p.sprite.position.y += p.vy * safeDt;
      p.sprite.position.z += p.vz * safeDt;

      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.65));
      p.sprite.scale.setScalar(scale);

      const mat = p.sprite.material;
      mat.rotation += p.spin * safeDt;
      if (p.kind === 'flash' || p.kind === 'spark') {
        mat.opacity = p.peakOpacity * (1 - t) * (1 - t);
      } else {
        // Fast fade-in then slow organic dissipation
        const fadeIn = Math.min(1, t / 0.14);
        const fadeOut = Math.pow(1 - t, 1.35);
        mat.opacity = p.peakOpacity * fadeIn * fadeOut;
      }
    }

    // 2. Update parabolic flying & ground-planted arrows
    const gravity = 15.5;
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.age += safeDt;
      if (a.age >= a.maxAge) {
        this.root.remove(a.group);
        this.root.remove(a.trailLine);
        a.trailLine.geometry.dispose();
        this.arrows.splice(i, 1);
        continue;
      }

      if (!a.planted) {
        const prevX = a.pos.x;
        const prevY = a.pos.y;
        const prevZ = a.pos.z;

        a.vel.y -= gravity * safeDt;
        a.pos.addScaledVector(a.vel, safeDt);
        a.group.position.copy(a.pos);

        // Align arrow shaft tangent to velocity vector
        const lookTarget = a.pos.clone().add(a.vel);
        a.group.lookAt(lookTarget);

        // Subtle non-glowing wind trail segment
        const trailLen = 0.075;
        a.trailPositions[0] = prevX - a.vel.x * trailLen;
        a.trailPositions[1] = prevY - a.vel.y * trailLen;
        a.trailPositions[2] = prevZ - a.vel.z * trailLen;
        a.trailPositions[3] = a.pos.x;
        a.trailPositions[4] = a.pos.y;
        a.trailPositions[5] = a.pos.z;
        (a.trailLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

        const groundY = sampleTerrainHeight(a.pos.x, a.pos.z);
        if (a.pos.y <= groundY + 0.08) {
          a.planted = true;
          a.pos.y = groundY + 0.08;
          a.group.position.copy(a.pos);
          a.trailLine.visible = false;
        }
      }
    }

    // 3. Update tactical squad selection rings, order state halos, and movement/withdraw arrows
    this.updateSquadOverlays(state.squads);
  }

  public dispose(): void {
    this.scene.remove(this.root);
    for (const p of this.particles) {
      p.sprite.material.dispose();
    }
    this.particles.length = 0;

    for (const a of this.arrows) {
      a.trailLine.geometry.dispose();
    }
    this.arrows.length = 0;

    for (const ov of this.squadOverlays.values()) {
      ov.selectGeo.dispose();
      ov.orderGeo.dispose();
      ov.cmdLineGeo.dispose();
      ov.cmdArrowGeo.dispose();
      (ov.selectLine.material as THREE.Material).dispose();
      (ov.orderLine.material as THREE.Material).dispose();
      (ov.cmdLine.material as THREE.Material).dispose();
      (ov.cmdArrow.material as THREE.Material).dispose();
    }
    this.squadOverlays.clear();

    this.arrowShaftGeo.dispose();
    this.arrowFletchGeo.dispose();
    this.arrowTipGeo.dispose();
    this.arrowWoodMat.dispose();
    this.arrowFletchMat.dispose();
    this.arrowIronMat.dispose();
    this.arrowTrailMat.dispose();
  }
}
