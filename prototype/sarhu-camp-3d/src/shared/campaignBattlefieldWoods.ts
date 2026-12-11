/**
 * 第一关主战场早春林木/山石铺装规则：侧翼、坡脚、河岸外缘与营寨外圈可见，
 * 浅滩、门道、官道、西南撤离路线与营内空场保持可走通道。
 * 仅用于战役 sarhu 视觉铺装与测试；不改变伤害/射程/冷却数值。
 */
import { CAMPAIGN_CAMP_DRESSING, isCampGateLane } from './campaignCampDressing';
import {
  isInsideCampBypassCorridor,
  signedDistanceToPolylineXZ,
} from './campaignFortProfile';
import {
  SARHU_OPENING,
  WORLD,
  distToPath,
  isInRiverFord,
  sampleRiverSignedDist,
  sampleTerrainSlope,
  sarhuOpeningLateral,
  sarhuOpeningT,
} from './contracts';
import { LEVEL1_CAPTURE_POINTS } from './level1Campaign';
import { MAX_INFANTRY_SLOPE } from './sarhuTerrain';

/** 可走主路与营内空场：大树和大石不得占用。 */
export function isCampaignMarchClearing(x: number, z: number): boolean {
  if (sampleRiverSignedDist(x, z) < 12) return true;
  if (isInRiverFord(x, z)) return true;
  if (distToPath(x, z, WORLD.fushunNorthRoad) < 16) return true;
  if (distToPath(x, z, WORLD.fushunSouthRoad) < 16) return true;
  if (distToPath(x, z, WORLD.withdrawalWaypoints) < 16) return true;

  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    const polyDist = signedDistanceToPolylineXZ(camp.polylineVerts, x, z);
    if (polyDist < 3) return true;
    // Keep circular yard clear of trees/rocks (polyline alone can leave corner gaps)
    if (Math.hypot(x - camp.cx, z - camp.cz) < camp.palisadeRadius) return true;
    if (polyDist < 22 && isCampGateLane(camp, x, z, 0.14)) return true;
    if (polyDist < 24 && isInsideCampBypassCorridor(camp, x, z, 3.0)) return true;
  }

  const t = sarhuOpeningT(x, z);
  if (
    t >= 18 &&
    t <= 188 &&
    Math.abs(sarhuOpeningLateral(x, z)) <= SARHU_OPENING.approachHalfWidth + 4
  ) {
    return true;
  }
  return false;
}

/** 主战场可见林木带：渡口营/东坡外缘、接近地侧翼、河岸外缘、要隘后侧。 */
export function isCampaignFringeWoods(x: number, z: number): boolean {
  if (isCampaignMarchClearing(x, z)) return false;
  if (sampleTerrainSlope(x, z) > MAX_INFANTRY_SLOPE) return false;

  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    const polyDist = signedDistanceToPolylineXZ(camp.polylineVerts, x, z);
    if (polyDist >= 3 && polyDist <= 38) return true;
  }

  const t = sarhuOpeningT(x, z);
  const lat = Math.abs(sarhuOpeningLateral(x, z));
  if (
    t >= 10 &&
    t <= 205 &&
    lat > SARHU_OPENING.approachHalfWidth + 4 &&
    lat < 125
  ) {
    return true;
  }

  const riverDist = sampleRiverSignedDist(x, z);
  if (riverDist >= 12 && riverDist <= 32) return true;

  const pass = LEVEL1_CAPTURE_POINTS[1];
  const dPass = Math.hypot(x - pass.x, z - pass.z);
  if (x > pass.x - 10 && dPass > 26 && dPass < 78) return true;

  const ford = LEVEL1_CAPTURE_POINTS[0];
  const dFord = Math.hypot(x - ford.x, z - ford.z);
  if (dFord > 24 && dFord < 70) return true;

  return false;
}

export function campaignWoodsHash(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
