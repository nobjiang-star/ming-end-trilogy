/**
 * 第一关南岸征候时机：尘头、远号、远蹄、旗影与午后风沙。
 * 征候是远景与画外声，不作为刷出新主力部队的理由。
 * 尘头源自南岸萨尔浒山大营一带（WORLD.campCenter），不是苏子河对岸，也不是浑河西岸车营。
 */
import { WORLD } from './contracts';

export const SOUTH_SHORE_OMEN_ORIGIN = {
  x: WORLD.campCenter.x,
  z: WORLD.campCenter.z,
} as const;

export const AFTERNOON_SAND_LINE = '午后风沙大起。';
export const SOUTH_SHORE_DUST_LINE = '尘头在南岸，不像只守这寨。';

export interface CampaignStoryOmenInput {
  scenario: string;
  campaignAct: number;
  cutscenesDisabled?: boolean;
  cutsceneId?: string | null;
  introSegment?: string;
  introFinished?: boolean;
  cutsceneReachedAfternoonSand?: boolean;
  act3Finished?: boolean;
  outcomeId?: string | null;
}

export interface CampaignStoryOmens {
  /** 南岸远景尘头、远号、远蹄、旗籍识别色旗影 */
  southShoreDust: boolean;
  /** 第三幕午后风沙视听（不改仿真战斗用 windSandIntensity） */
  afternoonSand: boolean;
  /** 死守结局大营举火被暗处弓矢覆盖的占位画面 */
  holdEndingVolley: boolean;
}

export function resolveCampaignStoryOmens(input: CampaignStoryOmenInput): CampaignStoryOmens {
  if (input.scenario !== 'sarhu') {
    return { southShoreDust: false, afternoonSand: false, holdEndingVolley: false };
  }
  const cs = input.cutsceneId ?? null;
  const act = input.campaignAct ?? 0;
  const suziLive = cs === 'intro_crossing' && input.introSegment === 'suzi_realtime';
  const introDone = !!input.introFinished || !!input.cutscenesDisabled;
  const act1Ford = act === 1 && (introDone || suziLive);
  const act2Pass = act === 2 || cs === 'act2_seize_pass';
  const southShoreDust = suziLive || act1Ford || act2Pass;

  const afternoonSand =
    !!input.cutsceneReachedAfternoonSand ||
    !!input.act3Finished ||
    (!!input.cutscenesDisabled && act >= 3);

  const holdEndingVolley = input.outcomeId === 'TACTICAL_BREAKTHROUGH';

  return { southShoreDust, afternoonSand, holdEndingVolley };
}
