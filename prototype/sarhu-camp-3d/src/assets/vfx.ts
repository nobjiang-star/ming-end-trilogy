/**
 * 模块：vfx（ADR-021 / ADR-022 360x360 大战场特效、骑兵雪尘、飘雪黄沙、世界战旗标与拉阵预览线）
 * 严格遵循零每帧材质创建与对象池复用，确保 2400 人大战场 WebGL2 长期运行无 GC 抖动。
 */
import * as THREE from 'three';
import {
  WORLD,
  isOnJilinCliff,
  sampleSnowMask,
  sampleTerrainHeight,
  type BattleEvent,
  type OrderState,
  type SimulationState,
  type SquadSnapshot,
  type Vec2,
} from '../shared/contracts';
import { getAssetTextures, type AssetTextureSet } from './textures';

type ParticleKind = 'smoke' | 'dust' | 'flash' | 'spark';

interface PooledParticle {
  active: boolean;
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

interface PooledArrow {
  active: boolean;
  group: THREE.Group;
  trailLine: THREE.Line;
  trailPositions: Float32Array;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  planted: boolean;
  age: number;
  maxAge: number;
}

interface AmbientFlake {
  sprite: THREE.Sprite;
  offX: number;
  offY: number;
  offZ: number;
  fallSpeed: number;
  swayPhase: number;
  baseScale: number;
}

interface SquadVisualOverlay {
  group: THREE.Group;
  selectLine: THREE.Line;
  hoverLine: THREE.Line;
  frontArcLine: THREE.Line;
  rangeLine: THREE.Line;
  orderLine: THREE.Line;
  cmdLine: THREE.Line;
  cmdArrow: THREE.Line;
  selectGeo: THREE.BufferGeometry;
  hoverGeo: THREE.BufferGeometry;
  frontArcGeo: THREE.BufferGeometry;
  rangeGeo: THREE.BufferGeometry;
  orderGeo: THREE.BufferGeometry;
  cmdLineGeo: THREE.BufferGeometry;
  cmdArrowGeo: THREE.BufferGeometry;
  bannerGroup: THREE.Group;
  bannerMat: THREE.MeshStandardMaterial;
  flagMat: THREE.MeshStandardMaterial;
}

function buildSwallowtailFlagGeometry(
  width = 1.02,
  height = 0.54,
  cols = 10,
  rows = 4,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const centerDist = Math.abs(v - 0.5) * 2;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const notch = Math.max(0, (u - 0.76) / 0.24) * (1 - centerDist) * 0.24 * width;
      const x = u * width - notch;
      const taper = 1 - 0.16 * u;
      const y = (v - 0.5) * height * taper;
      positions.push(x, y, 0);
      uvs.push(u, v);
    }
  }

  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i0 = r * stride + c;
      const i1 = i0 + 1;
      const i2 = (r + 1) * stride + c;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const MAX_PARTICLES = 220;
const MAX_ARROWS = 120;
const SNOW_SAND_COUNT = 64;
const RING_SEGMENTS = 36;
const FRONT_ARC_STEPS = 18;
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

export class BattleVfxManager {
  private readonly scene: THREE.Scene;
  private readonly textures: AssetTextureSet;
  private readonly root = new THREE.Group();

  private readonly particles: PooledParticle[] = [];
  private particleCursor = 0;

  private readonly arrows: PooledArrow[] = [];
  private arrowCursor = 0;

  private readonly flakes: AmbientFlake[] = [];
  private readonly squadOverlays = new Map<string, SquadVisualOverlay>();

  // 共享箭头几何与材质
  private readonly arrowShaftGeo: THREE.BufferGeometry;
  private readonly arrowFletchGeo: THREE.BufferGeometry;
  private readonly arrowTipGeo: THREE.BufferGeometry;
  private readonly arrowWoodMat: THREE.MeshStandardMaterial;
  private readonly arrowFletchMat: THREE.MeshStandardMaterial;
  private readonly arrowIronMat: THREE.MeshStandardMaterial;
  private readonly arrowTrailMat: THREE.LineBasicMaterial;

  // 共享世界战旗几何与受光材质
  private readonly bannerPoleGeo: THREE.BufferGeometry;
  private readonly bannerTipGeo: THREE.BufferGeometry;
  private readonly bannerFlagGeo: THREE.BufferGeometry;
  private readonly bannerPoleMat: THREE.MeshStandardMaterial;
  private readonly bannerTipMat: THREE.MeshStandardMaterial;
  private readonly flagShaderUniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.7 },
  };

  // 右键拖拽拉阵地面预览
  private readonly previewGroup = new THREE.Group();
  private readonly previewLine: THREE.Line;
  private readonly previewFootprintLine: THREE.Line;
  private readonly previewArrows: THREE.Line[] = [];
  private hoveredSquadId: string | null = null;

  private clock = 0;
  private campfireTimer = 0;
  private campfireCursor = 0;
  private readonly lookScratch = new THREE.Vector3();

  constructor(scene: THREE.Scene, textures?: AssetTextureSet) {
    this.scene = scene;
    this.textures = textures ?? getAssetTextures();
    this.root.name = 'battle_vfx_layer';
    this.scene.add(this.root);

    this.arrowShaftGeo = new THREE.CylinderGeometry(0.008, 0.009, 0.86, 5);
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
      opacity: 0.28,
      depthWrite: false,
    });

    this.bannerPoleGeo = new THREE.CylinderGeometry(0.028, 0.036, 2.85, 6);
    this.bannerPoleGeo.translate(0, 1.425, 0);
    this.bannerTipGeo = new THREE.ConeGeometry(0.032, 0.12, 6);
    this.bannerTipGeo.translate(0, 2.9, 0);
    this.bannerFlagGeo = buildSwallowtailFlagGeometry(1.02, 0.54, 10, 4);
    this.bannerPoleMat = new THREE.MeshStandardMaterial({
      color: 0x4f3b28,
      roughness: 0.86,
      metalness: 0.02,
    });
    this.bannerTipMat = new THREE.MeshStandardMaterial({
      color: 0xa4acb5,
      roughness: 0.36,
      metalness: 0.86,
    });

    // 预热粒子池、羽箭池、冬雪黄沙池
    this.prewarmParticles();
    this.prewarmArrows();
    this.prewarmSnowAndSand();

    // 右键拖拽拉阵预览
    const previewGeo = new THREE.BufferGeometry();
    previewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
    const previewMat = new THREE.LineBasicMaterial({
      color: 0xe6be5c,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.previewLine = new THREE.Line(previewGeo, previewMat);
    this.previewLine.renderOrder = 8;
    this.previewGroup.add(this.previewLine);

    const footprintGeo = new THREE.BufferGeometry();
    footprintGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(5 * 3), 3));
    const footprintMat = new THREE.LineBasicMaterial({
      color: 0xe6be5c,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.previewFootprintLine = new THREE.Line(footprintGeo, footprintMat);
    this.previewFootprintLine.renderOrder = 7;
    this.previewGroup.add(this.previewFootprintLine);

    for (let i = 0; i < 3; i++) {
      const aGeo = new THREE.BufferGeometry();
      aGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      const arrow = new THREE.Line(aGeo, previewMat);
      arrow.renderOrder = 8;
      this.previewGroup.add(arrow);
      this.previewArrows.push(arrow);
    }
    this.previewGroup.visible = false;
    this.root.add(this.previewGroup);
  }

  private prewarmParticles(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.smokeSprite,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.root.add(sprite);
      this.particles.push({
        active: false,
        sprite,
        kind: 'smoke',
        age: 0,
        life: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        startScale: 1,
        endScale: 2,
        peakOpacity: 0.4,
        spin: 0,
      });
    }
  }

  private prewarmArrows(): void {
    for (let i = 0; i < MAX_ARROWS; i++) {
      const group = new THREE.Group();
      group.add(
        new THREE.Mesh(this.arrowShaftGeo, this.arrowWoodMat),
        new THREE.Mesh(this.arrowTipGeo, this.arrowIronMat),
        new THREE.Mesh(this.arrowFletchGeo, this.arrowFletchMat),
      );
      group.visible = false;
      this.root.add(group);

      const trailPositions = new Float32Array(6);
      const trailGeo = new THREE.BufferGeometry();
      trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
      const trailLine = new THREE.Line(trailGeo, this.arrowTrailMat);
      trailLine.visible = false;
      this.root.add(trailLine);

      this.arrows.push({
        active: false,
        group,
        trailLine,
        trailPositions,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        planted: false,
        age: 0,
        maxAge: 8,
      });
    }
  }

  private prewarmSnowAndSand(): void {
    for (let i = 0; i < SNOW_SAND_COUNT; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.smokeSprite,
        color: 0xe6edf4,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      this.root.add(sprite);
      this.flakes.push({
        sprite,
        offX: (Math.random() - 0.5) * 76,
        offY: Math.random() * 34,
        offZ: (Math.random() - 0.5) * 76,
        fallSpeed: 1.8 + Math.random() * 1.6,
        swayPhase: Math.random() * Math.PI * 2,
        baseScale: 0.16 + Math.random() * 0.14,
      });
    }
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
    const p = this.particles[this.particleCursor++ % this.particles.length];
    const useGlow = opts.kind === 'flash' || opts.kind === 'spark';
    const mat = p.sprite.material;
    mat.map = useGlow ? this.textures.glowSprite : this.textures.smokeSprite;
    mat.color.setHex(opts.color);
    mat.blending = opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    mat.opacity = 0;
    mat.rotation = Math.random() * Math.PI * 2;

    p.active = true;
    p.kind = opts.kind;
    p.age = 0;
    p.life = opts.life;
    p.vx = opts.vx;
    p.vy = opts.vy;
    p.vz = opts.vz;
    p.startScale = opts.startScale;
    p.endScale = opts.endScale;
    p.peakOpacity = opts.peakOpacity;
    p.spin = (Math.random() - 0.5) * (opts.kind === 'smoke' ? 0.45 : 0.8);

    p.sprite.position.set(opts.x, opts.y, opts.z);
    p.sprite.scale.setScalar(opts.startScale);
    p.sprite.renderOrder = useGlow ? 5 : 4;
    p.sprite.visible = true;
  }

  private spawnMatchlockVolley(ev: BattleEvent): void {
    const dx = (ev.targetX ?? ev.x + 8) - ev.x;
    const dz = (ev.targetZ ?? ev.z - 8) - ev.z;
    const dist = Math.hypot(dx, dz) || 1;
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const perpX = -dirZ;
    const perpZ = dirX;

    const shooters = Math.max(2, Math.min(8, ev.count ? Math.ceil(ev.count * 0.12) : 5));
    for (let s = 0; s < shooters; s++) {
      const lateral =
        shooters > 1 ? (s / (shooters - 1) - 0.5) * Math.min(14.0, shooters * 1.8) : 0;
      const ox = ev.x + perpX * lateral + (Math.random() - 0.5) * 1.2 + dirX * 0.7;
      const oz = ev.z + perpZ * lateral + (Math.random() - 0.5) * 1.2 + dirZ * 0.7;
      const oy = sampleTerrainHeight(ox, oz) + 1.38;

      this.spawnParticle({
        kind: 'flash',
        x: ox + dirX * 0.35,
        y: oy,
        z: oz + dirZ * 0.35,
        vx: dirX * 1.5,
        vy: 0.15,
        vz: dirZ * 1.5,
        life: 0.1,
        startScale: 0.45,
        endScale: 0.9,
        peakOpacity: 0.9,
        color: 0xffb257,
        additive: true,
      });

      this.spawnParticle({
        kind: 'smoke',
        x: ox + dirX * 0.55,
        y: oy + 0.1,
        z: oz + dirZ * 0.55,
        vx: dirX * 1.6 + 0.7,
        vy: 0.52 + Math.random() * 0.4,
        vz: dirZ * 1.6 + 0.5,
        life: 4.5 + Math.random() * 2.2,
        startScale: 0.8,
        endScale: 3.6 + Math.random() * 1.4,
        peakOpacity: 0.48,
        color: Math.random() > 0.45 ? 0xe8e4dc : 0xd9d4ca,
      });
    }
  }

  private spawnArrowVolley(ev: BattleEvent): void {
    const tx = ev.targetX ?? ev.x - 16;
    const tz = ev.targetZ ?? ev.z + 16;
    const arrowCount = Math.max(5, Math.min(16, Math.ceil((ev.count ?? 20) * 0.18)));

    for (let i = 0; i < arrowCount; i++) {
      const a = this.arrows[this.arrowCursor++ % this.arrows.length];
      const sx = ev.x + (Math.random() - 0.5) * 10.5;
      const sz = ev.z + (Math.random() - 0.5) * 8.5;
      const sy = sampleTerrainHeight(sx, sz) + 1.6;

      const ex = tx + (Math.random() - 0.5) * 11.5;
      const ez = tz + (Math.random() - 0.5) * 11.5;
      const ey = sampleTerrainHeight(ex, ez) + 0.35 + Math.random() * 0.5;

      const horizDist = Math.hypot(ex - sx, ez - sz);
      const flightTime = Math.max(0.45, Math.min(1.55, horizDist / 26 + (Math.random() - 0.5) * 0.14));
      const gravity = 15.5;
      const vx = (ex - sx) / flightTime;
      const vz = (ez - sz) / flightTime;
      const vy = (ey - sy + 0.5 * gravity * flightTime * flightTime) / flightTime;

      a.active = true;
      a.planted = false;
      a.age = 0;
      a.maxAge = 8.5 + Math.random() * 2.5;
      a.pos.set(sx, sy, sz);
      a.vel.set(vx, vy, vz);
      a.group.position.copy(a.pos);
      a.group.visible = true;
      a.trailLine.visible = true;
      a.trailPositions[0] = sx;
      a.trailPositions[1] = sy;
      a.trailPositions[2] = sz;
      a.trailPositions[3] = sx;
      a.trailPositions[4] = sy;
      a.trailPositions[5] = sz;
    }
  }

  private spawnCavalryChargeDust(ev: BattleEvent): void {
    const tx = ev.targetX ?? ev.x + 8;
    const tz = ev.targetZ ?? ev.z;
    const dx = tx - ev.x;
    const dz = tz - ev.z;
    const len = Math.hypot(dx, dz) || 1;
    const dirX = dx / len;
    const dirZ = dz / len;
    const rightX = -dirZ;
    const rightZ = dirX;

    for (let i = 0; i < 6; i++) {
      const px = ev.x - dirX * (1.2 + Math.random() * 4.5) + rightX * (Math.random() - 0.5) * 6.5;
      const pz = ev.z - dirZ * (1.2 + Math.random() * 4.5) + rightZ * (Math.random() - 0.5) * 6.5;
      const py = sampleTerrainHeight(px, pz) + 0.25;
      const snow = sampleSnowMask(px, pz);
      const col = snow > 0.45 ? 0xd9e2ea : 0x9c896d;
      this.spawnParticle({
        kind: 'dust',
        x: px,
        y: py,
        z: pz,
        vx: -dirX * 1.4 + (Math.random() - 0.5) * 0.9,
        vy: 0.72 + Math.random() * 0.5,
        vz: -dirZ * 1.4 + (Math.random() - 0.5) * 0.9,
        life: 1.9 + Math.random() * 0.9,
        startScale: 0.75,
        endScale: 2.9,
        peakOpacity: 0.36,
        color: col,
      });
    }
  }

  private spawnMeleeClash(ev: BattleEvent): void {
    const baseY = sampleTerrainHeight(ev.x, ev.z);
    for (let i = 0; i < 2; i++) {
      this.spawnParticle({
        kind: 'dust',
        x: ev.x + (Math.random() - 0.5) * 2.4,
        y: baseY + 0.35,
        z: ev.z + (Math.random() - 0.5) * 2.4,
        vx: (Math.random() - 0.5) * 0.8 + 0.35,
        vy: 0.32 + Math.random() * 0.3,
        vz: (Math.random() - 0.5) * 0.8 + 0.25,
        life: 1.5,
        startScale: 0.75,
        endScale: 2.2,
        peakOpacity: 0.28,
        color: 0xa7916f,
      });
    }

    for (let i = 0; i < 2; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 2.2;
      this.spawnParticle({
        kind: 'spark',
        x: ev.x + (Math.random() - 0.5) * 0.8,
        y: baseY + 1.15,
        z: ev.z + (Math.random() - 0.5) * 0.8,
        vx: Math.cos(ang) * spd,
        vy: 1.4 + Math.random() * 1.5,
        vz: Math.sin(ang) * spd,
        life: 0.16,
        startScale: 0.16,
        endScale: 0.04,
        peakOpacity: 0.82,
        color: 0xffd796,
        additive: true,
      });
    }
  }

  public spawnFromEvents(events: BattleEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'matchlock_volley') this.spawnMatchlockVolley(ev);
      else if (ev.type === 'arrow_volley') this.spawnArrowVolley(ev);
      else if (ev.type === 'melee_clash') this.spawnMeleeClash(ev);
      else if (ev.type === 'cavalry_charge') this.spawnCavalryChargeDust(ev);
    }
  }

  public setHoveredSquad(squadId: string | null): void {
    this.hoveredSquadId = squadId;
  }

  /** 右键拖拽拉阵型线淡金地面实时预览（支持单队纵深足迹框显示） */
  public setFormationPreview(
    active: boolean,
    start: Vec2,
    end: Vec2,
    facing: number,
    rankDepthMeters = 0,
  ): void {
    if (!active || Math.hypot(end.x - start.x, end.z - start.z) < 1.0) {
      this.previewGroup.visible = false;
      return;
    }
    this.previewGroup.visible = true;
    const pos = this.previewLine.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < 24; i++) {
      const t = i / 23;
      const x = THREE.MathUtils.lerp(start.x, end.x, t);
      const z = THREE.MathUtils.lerp(start.z, end.z, t);
      pos.setXYZ(i, x, sampleTerrainHeight(x, z) + 0.35, z);
    }
    pos.needsUpdate = true;

    const fwdX = Math.sin(facing);
    const fwdZ = Math.cos(facing);
    const rightX = Math.cos(facing);
    const rightZ = -Math.sin(facing);

    if (rankDepthMeters > 1.2) {
      this.previewFootprintLine.visible = true;
      const fp = this.previewFootprintLine.geometry.attributes.position as THREE.BufferAttribute;
      const d = rankDepthMeters;
      const sx2 = start.x - fwdX * d;
      const sz2 = start.z - fwdZ * d;
      const ex2 = end.x - fwdX * d;
      const ez2 = end.z - fwdZ * d;
      fp.setXYZ(0, start.x, sampleTerrainHeight(start.x, start.z) + 0.3, start.z);
      fp.setXYZ(1, sx2, sampleTerrainHeight(sx2, sz2) + 0.3, sz2);
      fp.setXYZ(2, ex2, sampleTerrainHeight(ex2, ez2) + 0.3, ez2);
      fp.setXYZ(3, end.x, sampleTerrainHeight(end.x, end.z) + 0.3, end.z);
      fp.setXYZ(4, start.x, sampleTerrainHeight(start.x, start.z) + 0.3, start.z);
      fp.needsUpdate = true;
    } else {
      this.previewFootprintLine.visible = false;
    }

    const fractions = [0.2, 0.5, 0.8];

    for (let a = 0; a < 3; a++) {
      const bx = THREE.MathUtils.lerp(start.x, end.x, fractions[a]);
      const bz = THREE.MathUtils.lerp(start.z, end.z, fractions[a]);
      const tipX = bx + fwdX * 2.4;
      const tipZ = bz + fwdZ * 2.4;
      const lx = bx + rightX * 1.1;
      const lz = bz + rightZ * 1.1;
      const rx = bx - rightX * 1.1;
      const rz = bz - rightZ * 1.1;

      const ap = this.previewArrows[a].geometry.attributes.position as THREE.BufferAttribute;
      ap.setXYZ(0, lx, sampleTerrainHeight(lx, lz) + 0.38, lz);
      ap.setXYZ(1, tipX, sampleTerrainHeight(tipX, tipZ) + 0.38, tipZ);
      ap.setXYZ(2, rx, sampleTerrainHeight(rx, rz) + 0.38, rz);
      ap.needsUpdate = true;
    }
  }

  private getOrCreateSquadOverlay(squadId: string, isMing: boolean): SquadVisualOverlay {
    const existing = this.squadOverlays.get(squadId);
    if (existing) return existing;

    const group = new THREE.Group();
    group.name = `squad_overlay_${squadId}`;

    const selectGeo = new THREE.BufferGeometry();
    selectGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3),
    );
    const selectLine = new THREE.Line(
      selectGeo,
      new THREE.LineBasicMaterial({ color: 0xfaf7ef, transparent: true, opacity: 0.92, depthWrite: false }),
    );
    selectLine.renderOrder = 6;

    const hoverGeo = new THREE.BufferGeometry();
    hoverGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3),
    );
    const hoverLine = new THREE.Line(
      hoverGeo,
      new THREE.LineBasicMaterial({ color: 0xf6cf68, transparent: true, opacity: 0.88, depthWrite: false }),
    );
    hoverLine.renderOrder = 7;

    const frontArcGeo = new THREE.BufferGeometry();
    frontArcGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((FRONT_ARC_STEPS + 1) * 3), 3),
    );
    const frontArcLine = new THREE.Line(
      frontArcGeo,
      new THREE.LineBasicMaterial({ color: 0x7ae394, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    frontArcLine.renderOrder = 7;

    const rangeGeo = new THREE.BufferGeometry();
    rangeGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3),
    );
    const rangeLine = new THREE.Line(
      rangeGeo,
      new THREE.LineBasicMaterial({ color: 0xe6ad52, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    rangeLine.renderOrder = 4;

    const orderGeo = new THREE.BufferGeometry();
    orderGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3),
    );
    const orderLine = new THREE.Line(
      orderGeo,
      new THREE.LineBasicMaterial({ color: 0xc9ab6e, transparent: true, opacity: 0.42, depthWrite: false }),
    );
    orderLine.renderOrder = 5;

    const cmdLineGeo = new THREE.BufferGeometry();
    cmdLineGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((CMD_STEPS + 1) * 3), 3),
    );
    const cmdLine = new THREE.Line(
      cmdLineGeo,
      new THREE.LineBasicMaterial({ color: 0xf4ecd8, transparent: true, opacity: 0.72, depthWrite: false }),
    );
    cmdLine.renderOrder = 6;

    const cmdArrowGeo = new THREE.BufferGeometry();
    cmdArrowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const cmdArrow = new THREE.Line(
      cmdArrowGeo,
      new THREE.LineBasicMaterial({ color: 0xf4ecd8, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    cmdArrow.renderOrder = 6;

    const bannerGroup = new THREE.Group();
    const pole = new THREE.Mesh(this.bannerPoleGeo, this.bannerPoleMat);
    const tip = new THREE.Mesh(this.bannerTipGeo, this.bannerTipMat);
    const phaseVal =
      (Math.abs(
        Array.from(squadId).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
      ) %
        628) /
      100;
    const flagMat = new THREE.MeshStandardMaterial({
      color: isMing ? 0xba3a2a : 0x4b7cb3,
      map: this.textures.canvasTent.map,
      bumpMap: this.textures.canvasTent.bumpMap,
      bumpScale: 0.015,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    flagMat.customProgramCacheKey = () => 'sarhu_squad_flag_v1';
    flagMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.flagShaderUniforms.uTime;
      shader.uniforms.uWind = this.flagShaderUniforms.uWind;
      shader.uniforms.uPhase = { value: phaseVal };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uTime;
uniform float uWind;
uniform float uPhase;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float fx = clamp(transformed.x / 1.02, 0.0, 1.0);
float wave = sin(fx * 6.5 - uTime * (4.8 + uWind * 3.2) + uPhase) * (0.09 + uWind * 0.06) * fx
           + sin(fx * 12.0 - uTime * 8.4 + transformed.y * 5.0 + uPhase) * 0.03 * fx;
transformed.z += wave;
transformed.y -= fx * fx * 0.055;`,
        );
    };
    const flag = new THREE.Mesh(this.bannerFlagGeo, flagMat);
    flag.position.set(0.025, 2.52, 0);
    flag.userData.excludeFromAO = true;
    const bannerMat = flagMat;
    bannerGroup.add(pole, tip, flag);

    group.add(orderLine, rangeLine, selectLine, hoverLine, frontArcLine, cmdLine, cmdArrow, bannerGroup);
    this.root.add(group);

    const overlay: SquadVisualOverlay = {
      group,
      selectLine,
      hoverLine,
      frontArcLine,
      rangeLine,
      orderLine,
      cmdLine,
      cmdArrow,
      selectGeo,
      hoverGeo,
      frontArcGeo,
      rangeGeo,
      orderGeo,
      cmdLineGeo,
      cmdArrowGeo,
      bannerGroup,
      bannerMat,
      flagMat,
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
    yLift: number,
  ): void {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cos = Math.cos(facing);
    const sin = Math.sin(facing);

    for (let i = 0; i <= RING_SEGMENTS; i++) {
      const a = (i / RING_SEGMENTS) * Math.PI * 2;
      const lx = Math.cos(a) * rx;
      const lz = Math.sin(a) * rz;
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

      const isMing = sq.faction === 'ming';
      const ov = this.getOrCreateSquadOverlay(sq.id, isMing);
      ov.group.visible = true;

      const spreadBoost = 1 + (1 - sq.cohesion) * 0.35;
      const cavMult = sq.isCavalry ? 1.4 : 1.0;
      const baseRx = Math.max(4.6, Math.sqrt(sq.aliveCount) * 1.15 * cavMult) * spreadBoost;
      const baseRz = Math.max(3.2, Math.sqrt(sq.aliveCount) * 0.72 * cavMult) * spreadBoost;

      const orderMat = ov.orderLine.material as THREE.LineBasicMaterial;
      orderMat.color.setHex(orderStateColor(sq.orderState, isMing));
      orderMat.opacity =
        sq.orderState === 'ROUTED'
          ? 0.45 + Math.abs(Math.sin(this.clock * 7.0)) * 0.4
          : sq.orderState === 'WAVERING'
            ? 0.36 + Math.sin(this.clock * 4.0) * 0.16
            : isMing
              ? 0.34
              : 0.24;

      this.updateRingGeometry(
        ov.orderGeo,
        sq.centerX,
        sq.centerZ,
        baseRx + 0.4,
        baseRz + 0.4,
        sq.facing,
        0.18,
      );

      ov.selectLine.visible = isMing && sq.isVanguardPlayer && sq.selected;
      if (ov.selectLine.visible) {
        this.updateRingGeometry(
          ov.selectGeo,
          sq.centerX,
          sq.centerZ,
          baseRx + 0.12,
          baseRz + 0.12,
          sq.facing,
          0.24,
        );
      }

      // 悬停高亮框（友军金 / 敌军朱红）
      const isHovered = this.hoveredSquadId === sq.id;
      ov.hoverLine.visible = isHovered;
      if (isHovered) {
        (ov.hoverLine.material as THREE.LineBasicMaterial).color.setHex(
          isMing ? 0xf6cf68 : 0xe85846,
        );
        this.updateRingGeometry(
          ov.hoverGeo,
          sq.centerX,
          sq.centerZ,
          baseRx + 0.85,
          baseRz + 0.85,
          sq.facing,
          0.28,
        );
      }

      // 正面朝向防线弧 / 四面圆阵 360° 护盾环
      const showFront = isMing && sq.isVanguardPlayer && sq.selected && sq.orderState !== 'ROUTED';
      ov.frontArcLine.visible = showFront;
      if (showFront) {
        const isCircle = sq.formationShape === 'special' && !sq.isCavalry;
        const spanHalf = isCircle ? Math.PI : Math.PI * 0.34;
        (ov.frontArcLine.material as THREE.LineBasicMaterial).color.setHex(
          sq.command === 'CHARGE' || sq.command === 'ATTACK'
            ? 0xe85a48
            : sq.command === 'HOLD_FORMATION' || isCircle
              ? 0x7ae394
              : 0xf4cf6b,
        );
        const fPos = ov.frontArcGeo.attributes.position as THREE.BufferAttribute;
        const arcR = Math.max(baseRx, baseRz) + 1.15;
        for (let i = 0; i <= FRONT_ARC_STEPS; i++) {
          const t = -spanHalf + (i / FRONT_ARC_STEPS) * spanHalf * 2;
          const ang = sq.facing + t;
          const wx = sq.centerX + Math.sin(ang) * arcR;
          const wz = sq.centerZ + Math.cos(ang) * arcR;
          fPos.setXYZ(i, wx, sampleTerrainHeight(wx, wz) + 0.28, wz);
        }
        fPos.needsUpdate = true;
      }

      // 火绳鸟铳 44m（吉林崖 +20% -> 52.8m）射程提示圈
      const showRange = isMing && sq.unitType === 'ming_matchlock' && sq.selected;
      ov.rangeLine.visible = showRange;
      if (showRange) {
        const rangeR = isOnJilinCliff(sq.centerX, sq.centerZ) ? 52.8 : 44.0;
        this.updateRingGeometry(ov.rangeGeo, sq.centerX, sq.centerZ, rangeR, rangeR, 0, 0.2);
      }

      // 世界空间军旗跟随编队重心
      ov.bannerGroup.position.set(sq.centerX, sq.centerY + 0.4, sq.centerZ);
      ov.bannerGroup.rotation.y = Math.sin(this.clock * 2.8 + sq.centerX * 0.1) * 0.14;
      if (isMing) {
        ov.flagMat.color.setHex(
          !sq.isVanguardPlayer ? 0xe0aa4e : sq.selected ? 0xe04a34 : 0xba3a2a,
        );
      } else {
        ov.flagMat.color.setHex(
          sq.unitType === 'laterjin_heavy_melee' ? 0xe0b24c : 0x4b7cb3,
        );
      }

      const dx = sq.targetX - sq.centerX;
      const dz = sq.targetZ - sq.centerZ;
      const dist = Math.hypot(dx, dz);
      const isOffensive = sq.command === 'ATTACK' || sq.command === 'CHARGE';
      const showCmd =
        isMing &&
        sq.isVanguardPlayer &&
        (sq.selected || sq.command === 'WITHDRAW' || isOffensive) &&
        (sq.command === 'MOVE' || sq.command === 'WITHDRAW' || isOffensive) &&
        dist > 2.2;

      ov.cmdLine.visible = showCmd;
      ov.cmdArrow.visible = showCmd;

      if (showCmd) {
        const col = isOffensive
          ? 0xeb5646
          : sq.command === 'WITHDRAW'
            ? 0xedd088
            : 0xf4f0e4;
        (ov.cmdLine.material as THREE.LineBasicMaterial).color.setHex(col);
        (ov.cmdArrow.material as THREE.LineBasicMaterial).color.setHex(col);

        const linePos = ov.cmdLineGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i <= CMD_STEPS; i++) {
          const t = i / CMD_STEPS;
          const x = THREE.MathUtils.lerp(sq.centerX, sq.targetX, t);
          const z = THREE.MathUtils.lerp(sq.centerZ, sq.targetZ, t);
          linePos.setXYZ(i, x, sampleTerrainHeight(x, z) + 0.25, z);
        }
        linePos.needsUpdate = true;

        const dirX = dx / dist;
        const dirZ = dz / dist;
        const wing = 1.6;
        const backX = sq.targetX - dirX * wing;
        const backZ = sq.targetZ - dirZ * wing;
        const sideX = -dirZ * (wing * 0.65);
        const sideZ = dirX * (wing * 0.65);
        const arrowPos = ov.cmdArrowGeo.attributes.position as THREE.BufferAttribute;
        arrowPos.setXYZ(0, backX + sideX, sampleTerrainHeight(backX + sideX, backZ + sideZ) + 0.28, backZ + sideZ);
        arrowPos.setXYZ(1, sq.targetX, sampleTerrainHeight(sq.targetX, sq.targetZ) + 0.28, sq.targetZ);
        arrowPos.setXYZ(2, backX - sideX, sampleTerrainHeight(backX - sideX, backZ - sideZ) + 0.28, backZ - sideZ);
        arrowPos.needsUpdate = true;
      }
    }

    for (const [id, ov] of this.squadOverlays.entries()) {
      if (!activeIds.has(id)) ov.group.visible = false;
    }
  }

  public update(dt: number, state: SimulationState, camPos?: THREE.Vector3): void {
    const safeDt = Math.max(0.001, Math.min(dt, 0.1));
    this.clock += safeDt;
    this.flagShaderUniforms.uTime.value = this.clock;
    this.flagShaderUniforms.uWind.value = 0.65 + state.windSandIntensity * 1.1;

    // 0. 萨尔浒南岸大营篝火/陷落黑烟
    if (!state.paused) {
      this.campfireTimer += safeDt;
      if (this.campfireTimer >= 0.45) {
        this.campfireTimer = 0;
        const spots = [
          { x: WORLD.campCenter.x - 10, z: WORLD.campCenter.z - 5 },
          { x: WORLD.campCenter.x + 6, z: WORLD.campCenter.z + 8 },
          { x: WORLD.vanguardCenter.x - 12, z: WORLD.vanguardCenter.z - 6 },
        ];
        const sp = spots[this.campfireCursor++ % spots.length];
        const darkBurn = state.nightTorchIntensity > 0.3 ? 0x4b433a : 0xb2b6bc;
        this.spawnParticle({
          kind: 'smoke',
          x: sp.x + (Math.random() - 0.5) * 1.2,
          y: sampleTerrainHeight(sp.x, sp.z) + 0.65,
          z: sp.z + (Math.random() - 0.5) * 1.2,
          vx: 0.7 + (Math.random() - 0.5) * 0.4,
          vy: 1.05 + Math.random() * 0.4,
          vz: 0.5 + (Math.random() - 0.5) * 0.4,
          life: 5.5,
          startScale: 0.75,
          endScale: 3.4,
          peakOpacity: 0.34,
          color: darkBurn,
        });
      }
    }

    // 1. 粒子更新
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }

      const t = p.age / p.life;
      if (p.kind === 'smoke') {
        p.vx += (1.1 + state.windSandIntensity * 3.5 - p.vx) * safeDt * 0.7;
        p.vz += (0.8 + state.windSandIntensity * 1.8 - p.vz) * safeDt * 0.7;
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
        const fadeIn = Math.min(1, t / 0.14);
        const fadeOut = Math.pow(1 - t, 1.35);
        mat.opacity = p.peakOpacity * fadeIn * fadeOut;
      }
    }

    // 2. 飞矢池更新
    const gravity = 15.5;
    for (let i = 0; i < this.arrows.length; i++) {
      const a = this.arrows[i];
      if (!a.active) continue;
      a.age += safeDt;
      if (a.age >= a.maxAge) {
        a.active = false;
        a.group.visible = false;
        a.trailLine.visible = false;
        continue;
      }

      if (!a.planted) {
        const prevX = a.pos.x;
        const prevY = a.pos.y;
        const prevZ = a.pos.z;

        a.vel.y -= gravity * safeDt;
        a.pos.addScaledVector(a.vel, safeDt);
        a.group.position.copy(a.pos);
        this.lookScratch.copy(a.pos).add(a.vel);
        a.group.lookAt(this.lookScratch);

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

    // 3. 冬山飘雪 & 阶段四狂风起沙粒子跟随相机锚点
    if (camPos) {
      const sandWind = state.windSandIntensity;
      const windX = 1.6 + sandWind * 14.0;
      const windZ = 0.9 + sandWind * 6.5;
      for (let i = 0; i < this.flakes.length; i++) {
        const f = this.flakes[i];
        f.offX += (windX + Math.sin(this.clock * 1.4 + f.swayPhase) * 0.5) * safeDt;
        f.offZ += (windZ + Math.cos(this.clock * 1.2 + f.swayPhase) * 0.5) * safeDt;
        f.offY -= f.fallSpeed * (1 + sandWind * 0.4) * safeDt;
        if (f.offY < -6) f.offY += 34;
        if (f.offX > 38) f.offX -= 76;
        if (f.offX < -38) f.offX += 76;
        if (f.offZ > 38) f.offZ -= 76;
        if (f.offZ < -38) f.offZ += 76;

        f.sprite.position.set(
          camPos.x + f.offX,
          Math.max(WORLD.waterLevel + 1, camPos.y - 16 + f.offY),
          camPos.z + f.offZ,
        );
        const isSandGrain = sandWind > 0.25 && (i & 1) === 0;
        f.sprite.material.color.setHex(isSandGrain ? 0xc2a678 : 0xe4ecf4);
        f.sprite.material.opacity = isSandGrain ? 0.35 + sandWind * 0.2 : 0.32;
        f.sprite.scale.setScalar(f.baseScale * (isSandGrain ? 1.8 : 1.0));
      }
    }

    // 4. 更新全部编队战术环、指挥箭头与世界军旗
    this.updateSquadOverlays(state.squads);
  }

  public dispose(): void {
    this.scene.remove(this.root);
    for (const p of this.particles) p.sprite.material.dispose();
    for (const a of this.arrows) a.trailLine.geometry.dispose();
    for (const f of this.flakes) f.sprite.material.dispose();
    for (const ov of this.squadOverlays.values()) {
      ov.selectGeo.dispose();
      ov.hoverGeo.dispose();
      ov.frontArcGeo.dispose();
      ov.rangeGeo.dispose();
      ov.orderGeo.dispose();
      ov.cmdLineGeo.dispose();
      ov.cmdArrowGeo.dispose();
      (ov.selectLine.material as THREE.Material).dispose();
      (ov.hoverLine.material as THREE.Material).dispose();
      (ov.frontArcLine.material as THREE.Material).dispose();
      (ov.rangeLine.material as THREE.Material).dispose();
      (ov.orderLine.material as THREE.Material).dispose();
      (ov.cmdLine.material as THREE.Material).dispose();
      (ov.cmdArrow.material as THREE.Material).dispose();
      ov.flagMat.dispose();
    }
    this.squadOverlays.clear();
    this.arrowShaftGeo.dispose();
    this.arrowFletchGeo.dispose();
    this.arrowTipGeo.dispose();
    this.arrowWoodMat.dispose();
    this.arrowFletchMat.dispose();
    this.arrowIronMat.dispose();
    this.arrowTrailMat.dispose();
    this.bannerPoleGeo.dispose();
    this.bannerTipGeo.dispose();
    this.bannerFlagGeo.dispose();
    this.bannerPoleMat.dispose();
    this.bannerTipMat.dispose();
    this.previewLine.geometry.dispose();
    this.previewFootprintLine.geometry.dispose();
    for (const pa of this.previewArrows) pa.geometry.dispose();
  }
}
