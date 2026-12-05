/**
 * 战役混编队选中展开：仿真核与 Worker 乐观路径共用同一匹配顺序。
 */
export interface SelectableSquadRef {
  id: string;
  companyId?: string | null;
  isDrillSelectable?: boolean;
}

export function expandCompanySelectionIds(
  squads: readonly SelectableSquadRef[],
  ids: readonly string[],
): string[] {
  const byId = new Map<string, SelectableSquadRef>();
  for (let i = 0; i < squads.length; i++) {
    byId.set(squads[i].id, squads[i]);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  for (const id of ids) {
    const direct = byId.get(id);
    if (direct?.companyId) {
      for (let i = 0; i < squads.length; i++) {
        if (squads[i].companyId === direct.companyId) add(squads[i].id);
      }
      continue;
    }
    let matchedCompany = false;
    for (let i = 0; i < squads.length; i++) {
      if (squads[i].companyId === id) {
        add(squads[i].id);
        matchedCompany = true;
      }
    }
    if (!matchedCompany) add(id);
  }
  return out;
}

export function isSquadSelectableForCommand(sq: {
  faction: string;
  isVanguardPlayer: boolean;
  evacuated: boolean;
  aliveCount: number;
  isDrillSelectable?: boolean;
}): boolean {
  return (
    sq.faction === 'ming' &&
    sq.isVanguardPlayer &&
    sq.isDrillSelectable !== false &&
    !sq.evacuated &&
    sq.aliveCount > 0
  );
}
