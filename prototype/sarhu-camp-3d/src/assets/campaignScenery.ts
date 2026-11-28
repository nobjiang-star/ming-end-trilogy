import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Bake the small camp props once. Keep the thousands of identical palisade stakes instanced. */
export function batchCampProps(group: THREE.Group, stakes: THREE.InstancedMesh, flagMaterial: THREE.MeshStandardMaterial) {
  const staticParts: THREE.BufferGeometry[] = [];
  const flags: THREE.BufferGeometry[] = [];
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const matrix = new THREE.Matrix4();
  group.updateMatrixWorld(true);
  group.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || obj === stakes) return;
    const source = obj.geometry as THREE.BufferGeometry;
    const material = obj.material as THREE.MeshStandardMaterial;
    const isFlag = source.hasAttribute('aFlagPhase');
    const count = obj instanceof THREE.InstancedMesh ? obj.count : 1;
    for (let i = 0; i < count; i++) {
      if (obj instanceof THREE.InstancedMesh) obj.getMatrixAt(i, matrix); else matrix.identity();
      const part = source.index ? source.toNonIndexed() : source.clone();
      part.applyMatrix4(matrix.premultiply(obj.matrixWorld));
      const color = new THREE.Float32BufferAttribute(new Float32Array(part.attributes.position.count * 3), 3);
      for (let j = 0; j < color.count; j++) color.setXYZ(j, material.color.r, material.color.g, material.color.b);
      part.setAttribute('color', color);
      (isFlag ? flags : staticParts).push(part);
    }
    if (obj instanceof THREE.InstancedMesh) obj.dispose();
    geometries.add(source);
    if (material !== flagMaterial) materials.add(material);
  });
  group.clear();
  group.add(stakes);
  flagMaterial.color.set(0xffffff);
  flagMaterial.vertexColors = true;
  const opaque = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  for (const [parts, mat, name] of [[staticParts, opaque, 'camp_wagons_gate_tents'], [flags, flagMaterial, 'camp_standards']] as const) {
    const mesh = new THREE.Mesh(mergeGeometries(parts, false), mat);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    for (const part of parts) part.dispose();
  }
  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
}

/** One batch of camera-facing puffs. Flame, embers and wind-blown smoke share simulation time. */
export function createJilinBeacon(smoke: THREE.Texture, glow: THREE.Texture) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('uv', quad.attributes.uv);
  const n = 36;
  geo.instanceCount = n;
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({length:n}, (_,i)=>i), 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { clock: { value: 0 }, smoke: { value: smoke }, glow: { value: glow } },
    vertexShader: `attribute float seed; uniform float clock; varying vec2 tex; varying float kind; varying float age;
      void main(){tex=uv; kind=seed<9.?0.:seed<16.?1.:2.;
        age=fract(seed*.618034+clock*(kind<.5?.76:kind<1.5?.38:.14));
        float phi=seed*2.39996; float spread=kind<1.5?1.2:2.+age*2.;
        vec3 origin=vec3(cos(phi)*spread,1.+age*(kind<.5?4.:kind<1.5?9.:24.),sin(phi)*spread);
        if(kind>1.5) origin.x+=age*age*9.;
        vec4 mv=modelViewMatrix*vec4(origin,1.);
        float size=kind<.5?4.2*(1.-age*.6):kind<1.5?.55:4.5+age*8.;
        mv.xy+=position.xy*vec2(size,size*(kind<.5?1.6:1.)); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D smoke; uniform sampler2D glow; varying vec2 tex; varying float kind; varying float age;
      void main(){float mask=kind>1.5?texture2D(smoke,tex).a:texture2D(glow,tex).a;
        float opacity=mask*sin(age*3.14159)*(kind>1.5?.44:.95);
        vec3 rgb=kind>1.5?mix(vec3(.055,.047,.043),vec3(.25,.24,.23),age):mix(vec3(1.,.65,.07),vec3(1.,.09,.012),age);
        gl_FragColor=vec4(rgb,opacity);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'act3_jilin_beacon';
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}
