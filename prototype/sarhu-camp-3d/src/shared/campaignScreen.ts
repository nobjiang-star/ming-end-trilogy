/** One abstract, temporary field-order token for the campaign's east bank. */
export interface CampaignScreen { x: number; z: number; facing: number; expires: number }

export function crossesScreen(x: number, z: number, screen: CampaignScreen): boolean {
  const dx = x - screen.x, dz = z - screen.z;
  if (dx * dx + dz * dz > 100) return false;
  const sin = Math.sin(screen.facing), cos = Math.cos(screen.facing);
  return Math.abs(dx * cos - dz * sin) <= 9 && Math.abs(dx * sin + dz * cos) <= 3;
}
