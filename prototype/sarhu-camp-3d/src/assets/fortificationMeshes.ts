import * as THREE from 'three';
import type { ScenarioId, CapturePointState } from '../shared/contracts';
import type { FortificationRuntimeState } from '../shared/fortifications';
import type { AssetTextureSet } from './textures';

export interface FortificationHitTarget {
  fortId: string;
  object: THREE.Object3D;
}

export interface FortificationVisuals {
  group: THREE.Group;
  hitTargets: FortificationHitTarget[];
  update(
    fortStates: FortificationRuntimeState[],
    hoverFortId: string | null,
    selectedFortIds: ReadonlySet<string>,
    timeSec: number,
    capturePoints?: readonly CapturePointState[],
  ): void;
  dispose(): void;
}

/** Compatibility for older scene/input callers while both playable maps have no fortifications. */
export function createFortificationVisuals(scenario: ScenarioId, _textures?: AssetTextureSet): FortificationVisuals {
  const group = new THREE.Group();
  group.name = `fortifications_${scenario}`;
  return { group, hitTargets: [], update() {}, dispose() { group.removeFromParent(); } };
}
