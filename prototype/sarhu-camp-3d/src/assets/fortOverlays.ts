import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleTerrainHeight, WORLD, type CapturePointState } from '../shared/contracts';
import type { Level1CapturePointDef } from '../shared/level1Campaign';

const neutral = new THREE.Color(0xa69c77);
const orange = new THREE.Color(0xff962e);
const ming = new THREE.Color(0xd33424);
const jin = new THREE.Color(0x526e81);
const jade = new THREE.Color(0x4be68a);
const gold = new THREE.Color(0xeabf54);

// A single transparent pass for all wall highlights and terrain-following control rings.
export function buildFortOverlays(parts: { id: string; geometry: THREE.BufferGeometry }[], points: readonly Level1CapturePointDef[]) {
  const entries = parts.map(p => ({ ...p, ring: false }));
  for (const cp of points) {
    const geometry = new THREE.RingGeometry(cp.radius - 0.38, cp.radius, 192);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(cp.x, 0, cp.z);
    const pos = geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, Math.max(WORLD.waterLevel, sampleTerrainHeight(pos.getX(i), pos.getZ(i))) + 0.20);
    }
    entries.push({ id: cp.fortId, geometry: geometry.toNonIndexed(), ring: true });
    geometry.dispose();
  }
  // Interpolate the direction vector across the seam, then take the bearing per fragment.
  for (const [index, entry] of entries.entries()) {
    const p = entry.geometry.getAttribute('position');
    const data = new Float32Array(p.count * 3);
    const cp = points.find(point => point.fortId === entry.id);
    for (let i = 0; i < p.count; i++) {
      data[3*i] = index;
      if (entry.ring && cp) {
        data[3*i+1] = p.getX(i) - cp.x;
        data[3*i+2] = cp.z - p.getZ(i);
      }
    }
    entry.geometry.setAttribute('feature', new THREE.BufferAttribute(data, 3));
  }
  const geometry = mergeGeometries(entries.map(e => e.geometry), false);
  for (const e of entries) e.geometry.dispose();
  const colors = entries.map(() => new THREE.Vector4());
  const progress = new Float32Array(entries.length).fill(-1);
  const material = new THREE.ShaderMaterial({
    uniforms: { tint: { value: colors }, fill: { value: progress } },
    vertexShader: `attribute vec3 feature; varying vec2 radial; flat varying int part;
      void main(){ part=int(feature.x); radial=feature.yz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec4 tint[${entries.length}]; uniform float fill[${entries.length}];
      varying vec2 radial; flat varying int part;
      void main(){ vec4 c=tint[part]; if(c.a<.001) discard;
        if(fill[part]>=0. && fract(atan(radial.x,radial.y)/6.2831853+1.)<=fill[part]) c.rgb=mix(c.rgb,vec3(1.,.62,.2),.50);
        gl_FragColor=c;
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'fort_control_rings_and_highlights';
  mesh.renderOrder = 4;
  function update(states: ReadonlyMap<string, {garrisonUnitCount: number}>, hover: string | null, selected: ReadonlySet<string>, time: number, captures: readonly CapturePointState[]) {
    const pulse = (1 + Math.sin(time*4.2)) / 2;
    entries.forEach((entry, i) => {
      if (entry.ring) {
        const cp = captures.find(s => s.fortId === entry.id);
        const color = cp?.contested ? orange : cp?.owner === 'ming' ? ming : cp?.owner === 'laterjin' ? jin : neutral;
        colors[i].set(color.r, color.g, color.b, cp?.contested ? 0.45 + 0.5*pulse : cp?.progress ? 0.55 : 0.34);
        progress[i] = cp && cp.progress > 0 && cp.progress < 1 ? cp.progress : -1;
      } else {
        const hot = entry.id === hover;
        const on = selected.has(entry.id) || (states.get(entry.id)?.garrisonUnitCount ?? 0) > 0;
        const color = hot ? jade : gold;
        colors[i].set(color.r, color.g, color.b, hot ? 0.36 + 0.24*pulse : on ? 0.23 + 0.12*pulse : 0);
      }
    });
  }
  return { mesh, update };
}
