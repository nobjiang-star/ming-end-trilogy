import { getMaxTraversableSlope, WORLD, getSarhuBakedTerrain, isDeepWater, type Vec2 } from '../shared/contracts';

// One reverse search serves a whole formation. Banks, shallow water and slopes use the
// same terrain as the collision integrator. The search grows only as far as the last man.
const STEP = 4;
const DIM = 1 + WORLD.half * 2 / STEP;
const CELLS = DIM * DIM;
const offsets = [-1, 1, -DIM, DIM, -DIM - 1, DIM + 1, -DIM + 1, DIM - 1];
const posX = (i: number) => (i % DIM) * STEP - WORLD.half;
const posZ = (i: number) => Math.floor(i / DIM) * STEP - WORLD.half;
const node = (x: number, z: number) => Math.round((x + WORLD.half) / STEP) + DIM * Math.round((z + WORLD.half) / STEP);

function clear(ax: number, az: number, bx: number, bz: number, mounted: boolean): boolean {
  const terrain = getSarhuBakedTerrain();
  const length = Math.hypot(bx - ax, bz - az);
  // On a concave bank the first collision can be a few centimetres ahead. A long
  // sightline sampled only at metre intervals can skip the very lip pinning a soldier.
  const probe = Math.min(1, 0.10 / Math.max(length, 0.001));
  const nx = ax + (bx - ax) * probe;
  const nz = az + (bz - az) * probe;
  if (isDeepWater(nx, nz) || terrain.sampleSlope(nx, nz) > getMaxTraversableSlope(mounted)) return false;
  const count = Math.max(1, Math.ceil(length / 1.35));
  for (let j = 1; j <= count; j++) {
    const x = ax + (bx - ax) * j / count;
    const z = az + (bz - az) * j / count;
    if (!terrain.isPassable(x, z, mounted) || isDeepWater(x, z)) return false;
  }
  return true;
}

function accessNode(x: number, z: number, mounted: boolean): number {
  const origin = node(x, z);
  if (clear(x, z, posX(origin), posZ(origin), mounted)) return origin;
  let best = -1, dist = Infinity;
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
    const i = origin + dz * DIM + dx;
    const d = Math.hypot(posX(i) - x, posZ(i) - z);
    if (d < dist && clear(x, z, posX(i), posZ(i), mounted)) { best = i; dist = d; }
  }
  return best;
}

interface Field { parent: Int32Array; queue: Int32Array; head: number; tail: number }
export class CampaignRoutes {
  private fields = new Map<number, Field>();
  private edges = [new Int16Array(CELLS).fill(-1), new Int16Array(CELLS).fill(-1)];

  private neighbours(i: number, mounted: boolean): number {
    const cache = this.edges[Number(mounted)];
    if (cache[i] >= 0) return cache[i];
    let mask = 0;
    for (let k = 0; k < offsets.length; k++) {
      const n = i + offsets[k];
      if (clear(posX(i), posZ(i), posX(n), posZ(n), mounted)) mask |= 1 << k;
    }
    return cache[i] = mask;
  }

  waypoint(
    x: number,
    z: number,
    slotX: number,
    slotZ: number,
    targetX: number,
    targetZ: number,
    mounted: boolean,
  ): Vec2 {
    const out: Vec2 = { x, z };
    this.waypointInto(x, z, slotX, slotZ, targetX, targetZ, mounted, out);
    return out;
  }

  /** 热路径：按指令目标共用流场，写入 out，不分配临时对象。 */
  waypointInto(
    x: number,
    z: number,
    slotX: number,
    slotZ: number,
    targetX: number,
    targetZ: number,
    mounted: boolean,
    out: Vec2,
  ): void {
    if (clear(x, z, slotX, slotZ, mounted)) {
      out.x = slotX;
      out.z = slotZ;
      return;
    }
    const start = accessNode(x, z, mounted);
    // 全队/同指令共用朝向目标的流场；近处若槽位可达再直接贴槽，避免每槽单独建场。
    const end = accessNode(targetX, targetZ, mounted);
    if (start < 0 || end < 0) {
      out.x = x;
      out.z = z;
      return;
    }
    const key = end + Number(mounted) * CELLS;
    let field = this.fields.get(key);
    if (!field) {
      if (this.fields.size >= 20) this.fields.delete(this.fields.keys().next().value!);
      field = { parent: new Int32Array(CELLS), queue: new Int32Array(CELLS), head: 0, tail: 1 };
      field.queue[0] = end;
      field.parent[end] = end + 1;
      this.fields.set(key, field);
    }
    while (!field.parent[start] && field.head < field.tail) {
      const i = field.queue[field.head++];
      const mask = this.neighbours(i, mounted);
      for (let k = 0; k < offsets.length; k++) {
        if (!(mask & (1 << k))) continue;
        const n = i + offsets[k];
        if (field.parent[n]) continue;
        field.parent[n] = i + 1;
        field.queue[field.tail++] = n;
      }
    }
    if (!field.parent[start]) {
      out.x = x;
      out.z = z;
      return;
    }
    let i = start;
    for (let k = 0; k < 5 && i !== end; k++) {
      const n = field.parent[i] - 1;
      if (!clear(x, z, posX(n), posZ(n), mounted)) break;
      i = n;
    }
    const nx = posX(i);
    const nz = posZ(i);
    if (clear(nx, nz, slotX, slotZ, mounted)) {
      out.x = slotX;
      out.z = slotZ;
      return;
    }
    out.x = nx;
    out.z = nz;
  }
}
