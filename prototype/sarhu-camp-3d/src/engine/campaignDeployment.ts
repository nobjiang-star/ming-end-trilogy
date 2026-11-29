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
  constructor() {
    this.points.visible = false;
    this.points.frustumCulled = false;
    this.points.name = 'campaign-deployment-slots';
  }
  show(slots: readonly Vec2[]) {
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
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
