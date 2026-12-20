import type { SleeperBracketMatchup, SleeperBracketSlot } from '~/types/sleeper';

const resolveBracketSlot = (
  slot: SleeperBracketSlot,
  nodesByMatchup: Map<number, SleeperBracketMatchup>,
  seen = new Set<number>()
): number | undefined => {
  if (typeof slot === 'number') return slot;
  if (!slot) return undefined;

  const sourceMatchupId = slot.w ?? slot.l;
  if (sourceMatchupId === undefined || seen.has(sourceMatchupId)) return undefined;
  seen.add(sourceMatchupId);

  const source = nodesByMatchup.get(sourceMatchupId);
  if (!source) return undefined;
  return slot.w !== undefined ? source.w : source.l;
};

const bracketParticipant = (
  node: SleeperBracketMatchup,
  side: 't1' | 't2',
  nodesByMatchup: Map<number, SleeperBracketMatchup>
) => {
  const direct = node[side];
  if (typeof direct === 'number') return direct;
  return resolveBracketSlot(node[`${side}_from`] ?? direct, nodesByMatchup);
};

/**
 * Returns undefined during the regular season (every roster is eligible), or
 * the playoff rosters actively playing in the championship or toilet-bowl
 * bracket for the requested week. Bye, eliminated, and placement-game teams
 * are intentionally absent from the returned set.
 */
export const shotgunEligibleRosterIds = (
  week: number,
  playoffWeekStart: number,
  winnersBracket: SleeperBracketMatchup[],
  losersBracket: SleeperBracketMatchup[]
): Set<number> | undefined => {
  if (!playoffWeekStart || week < playoffWeekStart) return undefined;

  const round = week - playoffWeekStart + 1;
  const eligible = new Set<number>();

  for (const bracket of [winnersBracket, losersBracket]) {
    const nodesByMatchup = new Map(bracket.map(node => [node.m, node]));
    const activeNodes = bracket.filter(node => (
      node.r === round && (node.p === undefined || node.p === 1)
    ));

    for (const node of activeNodes) {
      for (const side of ['t1', 't2'] as const) {
        const rosterId = bracketParticipant(node, side, nodesByMatchup);
        if (rosterId !== undefined) eligible.add(rosterId);
      }
    }
  }

  return eligible;
};
