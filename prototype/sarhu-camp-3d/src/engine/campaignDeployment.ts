import * as THREE from 'three';
import { sampleTerrainHeight, type SquadSnapshot, type Vec2 } from '../shared/contracts';
import { computeFormationSlots, computeLineFormationTargets, fastIsInForest, fastSampleSlope } from '../sim/formations';

/** Destination slots use the same squad order and layout as issueMoveLine. */
export function campaignDeploymentSlots(squads: readonly SquadSnapshot[], start: Vec2, end: Vec2) {
  const selected = squads.filter(s => s.selected && s.isVanguardPlayer && s.faction === 'ming' &&
    s.aliveCount > 0 && !s.evacuated && s.orderState !== 'ROUTED');
  const targets = computeLineFormationTargets(selected.map(s => ({ x: s.centerX, z: s.centerZ })), start, end,
    selected.length === 1 && selected[0].isCavalry ? 2.2 : 1.38, selected.map(s => s.unitType), selected.map(s => s.aliveCount));
  return targets.flatMap((target, i) => {
    const squad = selected[i];
    return computeFormationSlots({ count: squad.aliveCount, centerX: target.x, centerZ: target.z,
      facing: target.facing, unitType: squad.unitType, command: 'MOVE', customCols: target.customCols,
      formationShape: target.customCols !== undefined && squad.formationShape === 'special' ? 'line' : squad.formationShape,
      orderState: squad.orderState, slope: fastSampleSlope(target.x, target.z), inForest: fastIsInForest(target.x, target.z) });
  });
}

/** One screen-sized point per soldier, one draw call, no scene picking. */
export class CampaignDeploymentPreview {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material = new THREE.PointsMaterial({ color: 0xffea9e, size: 4, sizeAttenuation: false, depthWrite: false, toneMapped: false });
  readonly points = new THREE.Points(this.geometry, this.material);
  private readonly arc = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({color: 0xd8bd76, transparent:true, opacity:.6}));
  constructor() {
    this.arc.frustumCulled = false;
    this.arc.geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(27*3), 3));
    this.points.add(this.arc);
    this.arc.visible = false;
    this.points.visible = false;
    this.points.frustumCulled = false;
    this.points.name = 'campaign-deployment-slots';
  }
  show(slots: readonly Vec2[], sector?: { x:number; z:number; facing:number; range:number }) {
    this.arc.visible = !!sector && slots.length > 0;
    if (sector) {
      const pos = this.arc.geometry.getAttribute('position');
      for (let i=0; i<27; i++) {
        const a = sector.facing + (i-13)*Math.PI/48;
        const r = i===0 || i===26 ? 0 : sector.range;
        const x = sector.x + r*Math.sin(a), z = sector.z + r*Math.cos(a);
        pos.setXYZ(i,x,sampleTerrainHeight(x,z)+.5,z);
      }
      pos.needsUpdate = true;
    }
    let positions = this.geometry.getAttribute('position');
    if (!positions || positions.count < slots.length) {
      this.geometry.dispose();
      positions = new THREE.Float32BufferAttribute(new Float32Array(Math.max(320, slots.length) * 3), 3);
      this.geometry.setAttribute('position', positions);
    }
    slots.forEach(({x, z}, i) => positions.setXYZ(i, x, sampleTerrainHeight(x, z) + .55, z));
    positions.needsUpdate = true;
    this.geometry.setDrawRange(0, slots.length);
    this.points.visible = slots.length > 0;
  }
  dispose() {
    this.arc.geometry.dispose(); this.arc.material.dispose();
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
