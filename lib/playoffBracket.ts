import type { Matchup, SleeperBracketMatchup, SleeperBracketSlot } from '~/types/sleeper';

export interface BracketResolutionContext {
  playoffWeekStart: number;
  completedWeek: number;
  matchupsByWeek: ReadonlyMap<number, Matchup[]>;
  advancesLowerScore?: boolean;
}

const matchupScore = (matchup: Matchup) => Number(matchup.custom_points ?? matchup.points);

const resolveBracketSlot = (
  slot: SleeperBracketSlot,
  nodesByMatchup: ReadonlyMap<number, SleeperBracketMatchup>,
  context: BracketResolutionContext,
  seen: ReadonlySet<number>
): number | undefined => {
  if (typeof slot === 'number') return slot;
  if (!slot) return undefined;

  const sourceMatchupId = slot.w ?? slot.l;
  if (sourceMatchupId === undefined || seen.has(sourceMatchupId)) return undefined;
  const source = nodesByMatchup.get(sourceMatchupId);
  if (!source) return undefined;

  const outcome = slot.w !== undefined ? 'w' : 'l';
  const recordedOutcome = source[outcome];
  if (typeof recordedOutcome === 'number') return recordedOutcome;

  // Sleeper can leave a completed bracket node's w/l fields null for a while.
  // Resolve its participants recursively, then use that round's official scores.
  const nextSeen = new Set(seen).add(sourceMatchupId);
  const participants = (['t1', 't2'] as const).map(side => (
    resolveBracketParticipant(source, side, nodesByMatchup, context, nextSeen)
  ));
  const [firstRosterId, secondRosterId] = participants;
  if (firstRosterId === undefined || secondRosterId === undefined) return undefined;

  const sourceWeek = context.playoffWeekStart + source.r - 1;
  if (sourceWeek > context.completedWeek) return undefined;
  const weeklyMatchups = context.matchupsByWeek.get(sourceWeek);
  const first = weeklyMatchups?.find(matchup => matchup.roster_id === firstRosterId);
  const second = weeklyMatchups?.find(matchup => matchup.roster_id === secondRosterId);
  if (!first || !second) return undefined;

  const firstScore = matchupScore(first);
  const secondScore = matchupScore(second);
  if (!Number.isFinite(firstScore) || !Number.isFinite(secondScore) || firstScore === secondScore) return undefined;

  const higherScorer = firstScore > secondScore ? firstRosterId : secondRosterId;
  const lowerScorer = firstScore < secondScore ? firstRosterId : secondRosterId;
  const advancingRoster = context.advancesLowerScore ? lowerScorer : higherScorer;
  const eliminatedRoster = context.advancesLowerScore ? higherScorer : lowerScorer;
  return outcome === 'w' ? advancingRoster : eliminatedRoster;
};

export const resolveBracketParticipant = (
  node: SleeperBracketMatchup,
  side: 't1' | 't2',
  nodesByMatchup: ReadonlyMap<number, SleeperBracketMatchup>,
  context: BracketResolutionContext,
  seen: ReadonlySet<number> = new Set()
): number | undefined => {
  const direct = node[side];
  if (typeof direct === 'number') return direct;
  return resolveBracketSlot(node[`${side}_from`] ?? direct, nodesByMatchup, context, seen);
};
