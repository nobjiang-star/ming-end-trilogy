import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleTerrainHeight as ground } from '../shared/contracts';

/** Open landmarks use one material, vertex colours and no navigation or picking proxies. */
export function buildCampaignFieldworks() {
  const pieces: THREE.BufferGeometry[] = [];
  const wood = 0x73533a, bark = 0x4f4236, wicker = 0xb09268, earth = 0x937b64;
  function part(g: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rx = 0, rz = 0) {
    g.rotateX(rx).rotateZ(rz).translate(x,y,z);
    const col = new THREE.Color(color), n = g.getAttribute('position').count;
    const rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.toArray(rgb, 3*i);
    g.setAttribute('color',new THREE.BufferAttribute(rgb,3)); pieces.push(g);
  }
  function beam(x:number,y:number,z:number,w:number,h:number,d:number,color=wood,angle=0) {
    part(new THREE.BoxGeometry(w,h,d),color,x,y,z,0,angle);
  }
  for (let i=0;i<7;i++) {
    const x=-285+(i%4)*6, z=34+Math.floor(i/4)*9, y=ground(x,z);
    beam(x,y+.94,z,3.6,.32,2.1);
    for(const side of [-1,1]) {
      beam(x,y+1.8,z+side,3.7,1.55,.19,wicker);
      for(const offset of [-1.18,1.18]) {
        part(new THREE.TorusGeometry(.69,.12,5,12),bark,x+offset,y+.59,z+side*1.24);
        for(const a of [0,Math.PI/3,-Math.PI/3]) beam(x+offset,y+.59,z+side*1.24,.11,1.35,.1,wood,a);
      }
    }
  }
  // A parked bronze piece in the baggage line. It has no combat or selection state.
  const carriageY = ground(-264,39);
  beam(-264,carriageY+.73,39,3.3,.4,1.25,bark);
  part(new THREE.CylinderGeometry(.23,.33,2.7,10),0x515247,-264,carriageY+1.14,39,0,Math.PI*.48);
  for (const side of [-1,1]) part(new THREE.TorusGeometry(.57,.12,5,12), wood,-264,carriageY+.52,39+side*.72);
  for(const [cx,cz] of [[-130,-24],[36,56]]) {
    for(const side of [-1,1]) for(let i=0;i<6;i++) {
      const x=cx+i*.65,z=cz+side*(12+i*2.7),y=ground(x,z);
      for(const a of [-.72,.72]) part(new THREE.CylinderGeometry(.035,.21,3.6,5),wood,x,y+1.05,z,0,a);
      beam(x,y+1.05,z,.33,.33,3.2,bark);
      if(cx>0) beam(x+3,y+.46,z,2,.98,3,earth);
    }
  }
  const x=42,z=78,y=ground(x,z);
  for(const a of [-2,2]) for(const b of [-2,2]) beam(x+a,y+3,z+b,.37,7.6,.37,bark);
  beam(x,y+4.8,z,5.4,.36,5.4);
  for(const side of [-1,1]) {beam(x,y+5.8,z+side*2,4.3,.3,.2);beam(x+side*2,y+5.8,z,.2,.3,4.3);}
  part(new THREE.ConeGeometry(4.4,1.8,4).rotateY(Math.PI/4),bark,x,y+7.5,z);
  const geometry=mergeGeometries(pieces)!; pieces.forEach(g=>g.dispose());
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.9}));
  mesh.name='open-fieldworks-wagons-ford-slope'; mesh.receiveShadow=true; mesh.raycast=()=>{};
  return mesh;
}
