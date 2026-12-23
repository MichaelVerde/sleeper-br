<script setup lang="ts">
import { ChevronLeft, ChevronRight, CircleCheck, Clock3, LoaderCircle, Radio } from 'lucide-vue-next';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSleeper } from '~/composables/useSleeperAPI';
import { resolveBracketParticipant } from '~/lib/playoffBracket';
import type { LeagueInfo, Matchup, MatchupResult, NFLPlayer, NFLSeasonInfo, Roster, SleeperBracketMatchup, StarterBreakdown, User } from '~/types/sleeper';

type ParticipantStatus = 'confirmed' | 'projected' | 'bye' | 'projected-seed' | 'projected-bye';
type ProjectedParticipantKind = 'seed' | 'projected' | 'bye';
interface MatchupTeam {
  rosterId: number;
  user?: User;
  result: MatchupResult;
  participantStatus?: ParticipantStatus;
}
interface MatchupCard {
  id: number;
  teams: MatchupTeam[];
  label: string;
  importance: number;
  bracket: 'regular' | 'winners' | 'toilet';
}
interface SeedingWeek { week: number; matchups: Matchup[] }
interface ProjectedSeed { rosterId: number; wins: number; ties: number; pointsFor: number }

const { getLeagueInfo, getMatchups, getUsers, getRosters, getNFLState, getNFLPlayers, getWinnersBracket, getLosersBracket, calculateMatchupProjections } = useSleeper();
const route = useRoute();
const router = useRouter();
const leagueId = computed(() => route.params.leagueId as string);
const parseMatchupId = (value: unknown) => {
  const rawValue = Array.isArray(value) ? value[0] : value;
  const parsed = Number(rawValue);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
};
const { week, initializeWeek } = useSelectedWeek();
const leagueInfo = ref<LeagueInfo>();
const nflState = ref<NFLSeasonInfo>();
const matchups = ref<Matchup[]>([]);
const rosters = ref<Roster[]>([]);
const users = ref<User[]>([]);
const projections = ref<MatchupResult[]>([]);
const playersById = ref<Record<string, NFLPlayer>>({});
const winnersBracket = ref<SleeperBracketMatchup[]>([]);
const losersBracket = ref<SleeperBracketMatchup[]>([]);
const seedingWeeks = ref<SeedingWeek[]>([]);
const playoffMatchupsByWeek = ref<Map<number, Matchup[]>>(new Map());
const visibleGameStates = ref<Set<StarterBreakdown['game_state']>>(new Set(['upcoming', 'live', 'final']));
const selectedMatchupId = ref<number | undefined>(parseMatchupId(route.query.matchup));
const carouselRoot = ref<HTMLElement>();
const loading = ref(true);
const refreshing = ref(false);
const loadError = ref('');
let timerId: ReturnType<typeof setInterval> | undefined;
let carouselTimerId: ReturnType<typeof setTimeout> | undefined;
let loadRequest = 0;

const reloadMatchups = async () => {
  if (!week.value) return;
  const selectedWeek = week.value;
  const request = ++loadRequest;
  refreshing.value = true;
  loadError.value = '';
  try {
    const weeklyMatchups = await getMatchups(leagueId.value, selectedWeek, true);
    const weeklyProjections = await calculateMatchupProjections(
      leagueInfo.value?.season ?? nflState.value?.season ?? String(new Date().getFullYear()),
      selectedWeek,
      weeklyMatchups,
      playersById.value,
      Number(leagueInfo.value?.season) < Number(nflState.value?.season)
        || (leagueInfo.value?.season === nflState.value?.season && selectedWeek < nflState.value.week),
      Number(leagueInfo.value?.season) > Number(nflState.value?.season)
        || (leagueInfo.value?.season === nflState.value?.season && selectedWeek > nflState.value.week)
    );
    if (request !== loadRequest) return;
    matchups.value = weeklyMatchups;
    projections.value = weeklyProjections;
  } catch (error) {
    if (request !== loadRequest) return;
    console.error('Error refreshing matchups:', error);
    loadError.value = error instanceof Error ? error.message : 'Unknown matchup loading error';
  } finally {
    if (request === loadRequest) {
      loading.value = false;
      refreshing.value = false;
    }
  }
};

onMounted(async () => {
  if (!process.client) return;
  try {
    [leagueInfo.value, nflState.value] = await Promise.all([getLeagueInfo(leagueId.value), getNFLState()]);
    [users.value, rosters.value, playersById.value, winnersBracket.value, losersBracket.value] = await Promise.all([
      getUsers(leagueId.value),
      getRosters(leagueId.value),
      getNFLPlayers(),
      getWinnersBracket(leagueId.value).catch(() => []),
      getLosersBracket(leagueId.value).catch(() => [])
    ]);
    seedingWeeks.value = await Promise.all(
      Array.from({ length: 14 }, (_, index) => index + 1).map(async seedingWeek => ({
        week: seedingWeek,
        matchups: await getMatchups(leagueId.value, seedingWeek).catch(() => [])
      }))
    );
    const playoffWeekStart = Number(leagueInfo.value.settings?.playoff_week_start ?? 0);
    const lastScoredWeek = Number(leagueInfo.value.settings?.last_scored_leg ?? 0);
    if (playoffWeekStart && lastScoredWeek >= playoffWeekStart) {
      const completedPlayoffWeeks = Array.from(
        { length: lastScoredWeek - playoffWeekStart + 1 },
        (_, index) => playoffWeekStart + index
      );
      playoffMatchupsByWeek.value = new Map(await Promise.all(
        completedPlayoffWeeks.map(async playoffWeek => [
          playoffWeek,
          await getMatchups(leagueId.value, playoffWeek).catch(() => [])
        ] as const)
      ));
    }
    initializeWeek(nflState.value.week);
    await reloadMatchups();
    weekInitialized = true;
    timerId = setInterval(reloadMatchups, 60000);
  } catch (error) {
    console.error('Error fetching league data:', error);
    await router.replace('/');
  }
});
let weekInitialized = false;
watch(week, () => {
  if (!weekInitialized) return;
  selectedMatchupId.value = undefined;
  matchups.value = [];
  projections.value = [];
  reloadMatchups();
});

const increaseWeek = () => { if (week.value && week.value < 18) week.value++; };
const decreaseWeek = () => { if (week.value && week.value > 1) week.value--; };
const usersById = computed(() => new Map(users.value.map(user => [user.user_id, user])));
const rostersById = computed(() => new Map(rosters.value.map(roster => [roster.roster_id, roster])));

const ordinal = (place: number) => {
  const remainder = place % 100;
  if (remainder >= 11 && remainder <= 13) return `${place}th`;
  return `${place}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[place % 10] ?? 'th'}`;
};

const playoffWeekStart = computed(() => Number(leagueInfo.value?.settings?.playoff_week_start ?? 0));
const regularSeasonFinal = computed(() => Boolean(
  leagueInfo.value && nflState.value && (
    Number(leagueInfo.value.season) < Number(nflState.value.season)
      || (leagueInfo.value.season === nflState.value.season && (
        Number(leagueInfo.value.settings?.last_scored_leg ?? 0) >= 14
          || nflState.value.week > 14
      ))
  )
));
const isBattleRoyaleWeek = computed(() => Boolean(week.value && week.value >= 12 && week.value <= 14));
const playoffRound = computed(() => (
  week.value && playoffWeekStart.value && week.value >= playoffWeekStart.value
    ? week.value - playoffWeekStart.value + 1
    : undefined
));

const bracketNodeDetails = (
  kind: 'winners' | 'toilet',
  node: SleeperBracketMatchup,
  nodes: SleeperBracketMatchup[]
) => {
  const maximumRound = Math.max(0, ...nodes.map(candidate => candidate.r));
  if (kind === 'winners') {
    if (node.p === 1) return { label: 'Championship', importance: 3000 };
    if (node.p === 3) return { label: 'Third Place Game', importance: 2400 };
    if (node.p !== undefined) return { label: `${ordinal(node.p)} Place Game`, importance: 2300 - node.p };
    if (node.r === maximumRound) return { label: 'Championship', importance: 3000 };
    if (node.r === maximumRound - 1) return { label: 'Semifinal', importance: 2000 };
    if (node.r === maximumRound - 2) return { label: 'Quarterfinal', importance: 1800 };
    return { label: `Playoff Round ${node.r}`, importance: 1600 + node.r };
  }

  // Sleeper records the advancing side as `w` even when this league's Toilet
  // Bowl semantics advance the real-world loser. Following the bracket's
  // source pointer preserves that configured loser-advances path.
  if (node.p === 1) return { label: 'Toilet Bowl', importance: 1500 };
  if (node.p !== undefined) return { label: 'Toilet Bowl Placement Game', importance: 1000 - node.p };
  if (node.r === maximumRound) return { label: 'Toilet Bowl', importance: 1500 };
  if (node.r === maximumRound - 1) return { label: 'Toilet Bowl Semifinal', importance: 1300 };
  if (node.r === maximumRound - 2) return { label: 'Toilet Bowl Quarterfinal', importance: 1200 };
  return { label: `Toilet Bowl Round ${node.r}`, importance: 1100 + node.r };
};

const projectedSeeds = computed<ProjectedSeed[]>(() => {
  const seedsByRoster = new Map(rosters.value.map(roster => [roster.roster_id, {
    rosterId: roster.roster_id,
    wins: 0,
    ties: 0,
    pointsFor: 0
  }]));

  for (const { week: seedingWeek, matchups: weeklyMatchups } of seedingWeeks.value) {
    for (const matchup of weeklyMatchups) {
      const seed = seedsByRoster.get(matchup.roster_id);
      if (seed) seed.pointsFor += Number(matchup.points ?? 0);
    }

    if (seedingWeek <= 11) {
      const matchupGroups = new Map<number, Matchup[]>();
      for (const matchup of weeklyMatchups) {
        matchupGroups.set(matchup.matchup_id, [
          ...(matchupGroups.get(matchup.matchup_id) ?? []),
          matchup
        ]);
      }
      for (const group of matchupGroups.values()) {
        if (group.length !== 2) continue;
        const [first, second] = group;
        const firstSeed = seedsByRoster.get(first.roster_id);
        const secondSeed = seedsByRoster.get(second.roster_id);
        if (!firstSeed || !secondSeed) continue;
        if (first.points > second.points) firstSeed.wins++;
        else if (second.points > first.points) secondSeed.wins++;
        else {
          firstSeed.ties++;
          secondSeed.ties++;
        }
      }
      continue;
    }

    const scores = weeklyMatchups.map(matchup => Number(matchup.points ?? 0)).sort((a, b) => a - b);
    if (!scores.length) continue;
    const middle = Math.floor(scores.length / 2);
    const median = scores.length % 2
      ? scores[middle]
      : (scores[middle - 1] + scores[middle]) / 2;
    for (const matchup of weeklyMatchups) {
      const seed = seedsByRoster.get(matchup.roster_id);
      if (!seed) continue;
      if (matchup.points > median) seed.wins++;
      else if (matchup.points === median) seed.ties++;
    }
  }

  return [...seedsByRoster.values()].sort((a, b) => (
    b.wins - a.wins || b.ties - a.ties || b.pointsFor - a.pointsFor || a.rosterId - b.rosterId
  ));
});

const projectedPlayoffCards = (
  round: number,
  resultsByRoster: Map<number, MatchupResult>
): MatchupCard[] => {
  const seedRoster = (seed: number) => projectedSeeds.value[seed - 1]?.rosterId;
  const roundPairings = {
    1: [
      { seeds: [3, 6], statuses: ['seed', 'seed'], label: 'Projected Quarterfinal', importance: 1800, bracket: 'winners' as const },
      { seeds: [4, 5], statuses: ['seed', 'seed'], label: 'Projected Quarterfinal', importance: 1799, bracket: 'winners' as const },
      { seeds: [9, 12], statuses: ['seed', 'seed'], label: 'Projected Toilet Bowl Quarterfinal', importance: 1200, bracket: 'toilet' as const },
      { seeds: [10, 11], statuses: ['seed', 'seed'], label: 'Projected Toilet Bowl Quarterfinal', importance: 1199, bracket: 'toilet' as const }
    ],
    2: [
      { seeds: [1, 4], statuses: ['bye', 'projected'], label: 'Projected Semifinal', importance: 2000, bracket: 'winners' as const },
      { seeds: [2, 3], statuses: ['bye', 'projected'], label: 'Projected Semifinal', importance: 1999, bracket: 'winners' as const },
      { seeds: [7, 12], statuses: ['bye', 'projected'], label: 'Projected Toilet Bowl Semifinal', importance: 1300, bracket: 'toilet' as const },
      { seeds: [8, 11], statuses: ['bye', 'projected'], label: 'Projected Toilet Bowl Semifinal', importance: 1299, bracket: 'toilet' as const }
    ],
    3: [
      { seeds: [1, 2], statuses: ['projected', 'projected'], label: 'Projected Championship', importance: 3000, bracket: 'winners' as const },
      { seeds: [11, 12], statuses: ['projected', 'projected'], label: 'Projected Toilet Bowl', importance: 1500, bracket: 'toilet' as const }
    ]
  }[round as 1 | 2 | 3] ?? [];

  return roundPairings.flatMap((pairing, index) => {
    const teams = pairing.seeds.flatMap((seed, seedIndex) => {
      const rosterId = seedRoster(seed);
      const result = rosterId === undefined ? undefined : resultsByRoster.get(rosterId);
      if (rosterId === undefined || !result) return [];
      const roster = rostersById.value.get(rosterId);
      return [{
        rosterId,
        user: roster ? usersById.value.get(roster.owner_id) : undefined,
        result,
        participantStatus: (() => {
          const kind = pairing.statuses[seedIndex] as ProjectedParticipantKind;
          if (kind === 'seed') return regularSeasonFinal.value ? 'confirmed' : 'projected-seed';
          if (kind === 'bye') return regularSeasonFinal.value ? 'bye' : 'projected-bye';
          return 'projected';
        })()
      } satisfies MatchupTeam];
    });
    if (teams.length !== 2) return [];
    return [{
      id: (pairing.bracket === 'winners' ? 2000 : 3000) + round * 10 + index,
      teams,
      label: pairing.label,
      importance: pairing.importance,
      bracket: pairing.bracket
    } satisfies MatchupCard];
  }).sort((a, b) => b.importance - a.importance || a.id - b.id);
};

const matchupCards = computed<MatchupCard[]>(() => {
  if (isBattleRoyaleWeek.value) return [];

  const resultsByRoster = new Map(projections.value.map(result => [result.roster_id, result]));

  if (playoffRound.value !== undefined) {
    const bracketCards = [
      { kind: 'winners' as const, nodes: winnersBracket.value, idOffset: 0 },
      { kind: 'toilet' as const, nodes: losersBracket.value, idOffset: 1000 }
    ].flatMap(bracket => {
      const nodesByMatchup = new Map(bracket.nodes.map(node => [node.m, node]));
      const resolutionContext = {
        playoffWeekStart: playoffWeekStart.value,
        completedWeek: Number(leagueInfo.value?.settings?.last_scored_leg ?? 0),
        matchupsByWeek: playoffMatchupsByWeek.value,
        advancesLowerScore: bracket.kind === 'toilet'
      };
      return bracket.nodes
        .filter(node => (
          node.r === playoffRound.value
            && (node.p === undefined || node.p === 1)
        ))
        .map(node => {
          const participants = (['t1', 't2'] as const).flatMap(side => {
            const rosterId = resolveBracketParticipant(node, side, nodesByMatchup, resolutionContext);
            if (rosterId === undefined) return [];
            const directParticipant = typeof node[side] === 'number';
            const participantStatus: ParticipantStatus = regularSeasonFinal.value
              ? node.r > 1 && directParticipant ? 'bye' : 'confirmed'
              : node.r > 1 && directParticipant ? 'projected-bye' : 'projected-seed';
            return [{
              rosterId,
              status: participantStatus
            } satisfies { rosterId: number; status: ParticipantStatus }];
          });
          const teams = participants.filter((participant, index) => (
            participants.findIndex(candidate => candidate.rosterId === participant.rosterId) === index
          )).flatMap(participant => {
            const { rosterId } = participant;
            const result = resultsByRoster.get(rosterId);
            if (!result) return [];
            const roster = rostersById.value.get(rosterId);
            return [{
              rosterId,
              user: roster ? usersById.value.get(roster.owner_id) : undefined,
              result,
              participantStatus: participant.status
            } as MatchupTeam];
          });
          if (!teams.length) return undefined;
          const details = bracketNodeDetails(bracket.kind, node, bracket.nodes);
          return {
            id: bracket.idOffset + node.m,
            teams,
            label: details.label,
            importance: details.importance,
            bracket: bracket.kind
          } as MatchupCard;
        })
        .filter((card): card is MatchupCard => card !== undefined);
    });

    if (bracketCards.length && bracketCards.every(card => card.teams.length === 2)) {
      return bracketCards.sort((a, b) => b.importance - a.importance || a.id - b.id);
    }
    return projectedPlayoffCards(playoffRound.value, resultsByRoster);
  }

  const cards = new Map<number, MatchupTeam[]>();
  for (const result of projections.value) {
    const roster = rostersById.value.get(result.roster_id);
    const team = { rosterId: result.roster_id, user: roster ? usersById.value.get(roster.owner_id) : undefined, result };
    cards.set(result.matchup_id, [...(cards.get(result.matchup_id) ?? []), team]);
  }
  return [...cards.entries()]
    .map(([id, teams]) => {
      const sortedTeams = teams.sort((a, b) => a.rosterId - b.rosterId);
      return {
        id,
        teams: sortedTeams,
        label: `Matchup ${id}`,
        importance: 0,
        bracket: 'regular' as const
      };
    })
    .sort((a, b) => b.importance - a.importance || a.id - b.id);
});

const syncMatchupQuery = (matchupId: number | undefined) => {
  if (!matchupId || parseMatchupId(route.query.matchup) === matchupId) return;
  void router.replace({
    query: {
      ...route.query,
      matchup: String(matchupId)
    }
  });
};

watch(matchupCards, cards => {
  const linkedMatchupId = parseMatchupId(route.query.matchup);
  const nextMatchupId = cards.some(card => card.id === linkedMatchupId)
    ? linkedMatchupId
    : cards.some(card => card.id === selectedMatchupId.value)
      ? selectedMatchupId.value
      : cards[0]?.id;
  selectedMatchupId.value = nextMatchupId;
  syncMatchupQuery(nextMatchupId);
  nextTick(() => {
    if (!nextMatchupId) return;
    carouselRoot.value?.querySelector<HTMLElement>(`[data-matchup-id="${nextMatchupId}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
});
const selectedMatchup = computed(() => matchupCards.value.find(card => card.id === selectedMatchupId.value));

const matchupCardClasses = (card: MatchupCard) => ({
  regular: 'bg-white',
  winners: 'bg-gradient-to-br from-amber-50 via-white to-yellow-50 ring-amber-200',
  toilet: 'bg-gradient-to-br from-orange-50 via-white to-amber-50 ring-orange-200'
}[card.bracket]);

const matchupLabelClasses = (card: MatchupCard) => ({
  regular: 'text-slate-400',
  winners: 'text-amber-800',
  toilet: 'text-orange-800'
}[card.bracket]);

// The difference between independent normal score projections is also normal.
const normalCdf = (value: number) => {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
};
const isTeamFinal = (team: MatchupTeam) => team.result.starters.length > 0 && team.result.starters.every(starter => starter.game_state === 'final');
const winProbability = (card: MatchupCard, teamIndex: number) => {
  if (card.teams.length === 1) return 1;
  const team = card.teams[teamIndex];
  const opponent = card.teams[teamIndex === 0 ? 1 : 0];
  if (!team || !opponent) return 0.5;
  const difference = team.result.starters_projected_total - opponent.result.starters_projected_total;
  const deviation = Math.sqrt(team.result.starters_variance + opponent.result.starters_variance);
  if (deviation === 0) return difference === 0 ? 0.5 : difference > 0 ? 1 : 0;
  return normalCdf(difference / deviation);
};
const teamName = (team: MatchupTeam) => team.user?.metadata?.team_name ?? (team.user ? `Team ${team.user.display_name}` : `Roster ${team.rosterId}`);
const managerName = (team: MatchupTeam) => team.user?.display_name ?? `Roster ${team.rosterId}`;
const participantStatusLabel = (team: MatchupTeam) => ({
  confirmed: 'Confirmed',
  projected: 'Projected',
  bye: 'Bye · Confirmed',
  'projected-seed': 'Projected seed · Live standings',
  'projected-bye': 'Projected bye · Live standings'
}[team.participantStatus ?? 'confirmed']);
const participantStatusClass = (team: MatchupTeam) => ({
  confirmed: 'bg-emerald-100 text-emerald-700 ring-emerald-200',
  projected: 'bg-violet-100 text-violet-700 ring-violet-200',
  bye: 'bg-sky-100 text-sky-700 ring-sky-200',
  'projected-seed': 'bg-amber-100 text-amber-800 ring-amber-200',
  'projected-bye': 'bg-amber-100 text-amber-800 ring-amber-200'
}[team.participantStatus ?? 'confirmed']);
const getAvatarUrl = (team: MatchupTeam) => {
  const avatar = team.user?.metadata?.avatar ?? team.user?.avatar;
  return avatar ? (avatar.startsWith('http') ? avatar : `https://sleepercdn.com/avatars/${avatar}`) : undefined;
};

const selectMatchup = async (matchupId: number, scroll = true) => {
  selectedMatchupId.value = matchupId;
  syncMatchupQuery(matchupId);
  if (!scroll) return;
  await nextTick();
  carouselRoot.value?.querySelector<HTMLElement>(`[data-matchup-id="${matchupId}"]`)
    ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
};
watch(() => route.query.matchup, value => {
  const matchupId = parseMatchupId(value);
  if (
    matchupId
      && matchupId !== selectedMatchupId.value
      && matchupCards.value.some(card => card.id === matchupId)
  ) {
    void selectMatchup(matchupId);
  }
});
const moveMatchup = (direction: -1 | 1) => {
  if (!matchupCards.value.length) return;
  const current = Math.max(0, matchupCards.value.findIndex(card => card.id === selectedMatchupId.value));
  selectMatchup(matchupCards.value[(current + direction + matchupCards.value.length) % matchupCards.value.length].id);
};
const handleCarouselScroll = () => {
  if (carouselTimerId) clearTimeout(carouselTimerId);
  carouselTimerId = setTimeout(() => {
    const root = carouselRoot.value;
    if (!root) return;
    const center = root.getBoundingClientRect().left + root.clientWidth / 2;
    const closest = [...root.querySelectorAll<HTMLElement>('[data-matchup-id]')]
      .sort((a, b) => Math.abs(a.getBoundingClientRect().left + a.clientWidth / 2 - center)
        - Math.abs(b.getBoundingClientRect().left + b.clientWidth / 2 - center))[0];
    const id = Number(closest?.dataset.matchupId);
    if (Number.isFinite(id)) selectMatchup(id, false);
  }, 100);
};

const toggleGameState = (state: StarterBreakdown['game_state']) => {
  const next = new Set(visibleGameStates.value);
  if (next.has(state)) next.delete(state); else next.add(state);
  visibleGameStates.value = next;
};
let lastGameStateTap: { state: StarterBreakdown['game_state']; at: number } | undefined;
const handleGameStateTap = (state: StarterBreakdown['game_state']) => {
  const now = Date.now();
  if (lastGameStateTap?.state === state && now - lastGameStateTap.at <= 350) {
    visibleGameStates.value = new Set([state]);
    lastGameStateTap = undefined;
    return;
  }
  toggleGameState(state);
  lastGameStateTap = { state, at: now };
};
const isGameStateVisible = (state: StarterBreakdown['game_state']) => visibleGameStates.value.has(state);
const gameStateCount = (state: StarterBreakdown['game_state']) => selectedMatchup.value?.teams
  .flatMap(team => team.result.starters).filter(starter => starter.game_state === state).length ?? 0;
const gameStateFilterClasses = (state: StarterBreakdown['game_state']) => {
  if (!isGameStateVisible(state)) return 'bg-white text-slate-500 ring-slate-200 hover:bg-slate-50';
  return { upcoming: 'bg-sky-100 text-sky-800 ring-sky-300', live: 'bg-amber-100 text-amber-800 ring-amber-300', final: 'bg-slate-200 text-slate-800 ring-slate-300' }[state];
};
const stateOrder: Record<StarterBreakdown['game_state'], number> = { live: 0, upcoming: 1, final: 2 };
const visibleStarters = (team: MatchupTeam) => [...team.result.starters]
  .sort((a, b) => stateOrder[a.game_state] - stateOrder[b.game_state])
  .filter(starter => visibleGameStates.value.has(starter.game_state));
const starterName = (starter: StarterBreakdown) => {
  if (starter.position === 'DEF') return `${starter.team ?? starter.player_id} D/ST`;
  const player = playersById.value[starter.player_id];
  return player?.full_name || [player?.first_name, player?.last_name].filter(Boolean).join(' ') || starter.player_id;
};
const starterImage = (starter: StarterBreakdown) => starter.position === 'DEF'
  ? `https://sleepercdn.com/images/team_logos/nfl/${(starter.team ?? starter.player_id).toLowerCase()}.png`
  : `https://sleepercdn.com/content/nfl/players/thumb/${starter.player_id}.jpg`;
const hideBrokenImage = (event: Event) => { (event.currentTarget as HTMLImageElement).style.display = 'none'; };
const starterMatchup = (starter: StarterBreakdown) => starter.opponent ? `${starter.team ?? ''} vs ${starter.opponent}` : starter.team ?? '';
const starterKickoff = (starter: StarterBreakdown) => starter.game_start_time
  ? new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/Toronto'
    }).format(new Date(starter.game_start_time))
      .replace(', ', ' ')
      .replace(' AM', 'a')
      .replace(' PM', 'p')
  : '';
const starterDeviation = (starter: StarterBreakdown) => Math.sqrt(starter.variance);

const bellCurvePath = (
  mean: number,
  standardDeviation: number,
  minimum: number,
  maximum: number,
  segmentMinimum = minimum,
  segmentMaximum = maximum
) => {
  if (!Number.isFinite(mean) || !Number.isFinite(standardDeviation) || standardDeviation <= 0 || maximum <= minimum) return '';
  const baseline = 26;
  const height = 21;
  const samples = 48;
  const points = Array.from({ length: samples + 1 }, (_, index) => {
    const score = segmentMinimum + index / samples * (segmentMaximum - segmentMinimum);
    const x = (score - minimum) / (maximum - minimum) * 100;
    const density = Math.exp(-0.5 * ((score - mean) / standardDeviation) ** 2);
    return `${x.toFixed(2)} ${(baseline - density * height).toFixed(2)}`;
  });
  return `M ${points.join(' L ')}`;
};

const teamProjectionScale = (card: MatchupCard) => {
  const teams = card.teams;
  if (!teams.length) return { minimum: 0, maximum: 1 };
  const scores = teams.flatMap(team => [
    team.result.starters_live_total,
    team.result.starters_projected_total - team.result.starters_standard_deviation,
    team.result.starters_projected_total + team.result.starters_standard_deviation
  ]);
  const minimum = Math.min(...scores);
  const maximum = Math.max(...scores);
  const padding = Math.max((maximum - minimum) * 0.08, 2);
  return { minimum: minimum - padding, maximum: maximum + padding };
};
const teamScalePosition = (score: number, card: MatchupCard) => {
  const scale = teamProjectionScale(card);
  const span = scale.maximum - scale.minimum;
  return span ? Math.min(100, Math.max(0, (score - scale.minimum) / span * 100)) : 50;
};
const teamBellCurvePath = (team: MatchupTeam, card: MatchupCard) => bellCurvePath(
  team.result.starters_projected_total,
  team.result.starters_standard_deviation,
  teamProjectionScale(card).minimum,
  teamProjectionScale(card).maximum
);
const teamBellCurveCorePath = (team: MatchupTeam, card: MatchupCard) => bellCurvePath(
  team.result.starters_projected_total,
  team.result.starters_standard_deviation,
  teamProjectionScale(card).minimum,
  teamProjectionScale(card).maximum,
  Math.max(teamProjectionScale(card).minimum, team.result.starters_projected_total - team.result.starters_standard_deviation),
  Math.min(teamProjectionScale(card).maximum, team.result.starters_projected_total + team.result.starters_standard_deviation)
);
const isProjectedWinner = (card: MatchupCard, teamIndex: number) => card.teams.every((team, index) => (
  index === teamIndex
    || card.teams[teamIndex].result.starters_projected_total >= team.result.starters_projected_total
));
const teamStroke = (teamIndex: number) => teamIndex === 0 ? 'rgb(37 99 235)' : 'rgb(5 150 105)';
const teamCoreStroke = (teamIndex: number) => teamIndex === 0 ? 'rgb(29 78 216)' : 'rgb(4 120 87)';

const playerScaleMaximum = (team: MatchupTeam) => Math.max(1, ...team.result.starters.flatMap(starter => [
  starter.live_points,
  starter.projected_points + starterDeviation(starter)
]));
const playerScalePosition = (score: number, team: MatchupTeam) => Math.min(100, Math.max(0, score / playerScaleMaximum(team) * 100));
const playerBellCurvePath = (starter: StarterBreakdown, team: MatchupTeam) => bellCurvePath(
  starter.projected_points,
  starterDeviation(starter),
  0,
  playerScaleMaximum(team)
);
const playerBellCurveCorePath = (starter: StarterBreakdown, team: MatchupTeam) => {
  const deviation = starterDeviation(starter);
  const maximum = playerScaleMaximum(team);
  return bellCurvePath(
    starter.projected_points,
    deviation,
    0,
    maximum,
    Math.max(0, starter.projected_points - deviation),
    Math.min(maximum, starter.projected_points + deviation)
  );
};

onUnmounted(() => {
  if (timerId) clearInterval(timerId);
  if (carouselTimerId) clearTimeout(carouselTimerId);
});
</script>

<template>
  <div v-if="loading" class="flex min-h-[50vh] items-center justify-center text-slate-500">
    <LoaderCircle class="mr-2 h-5 w-5 animate-spin" /> Loading matchups…
  </div>
  <main v-else class="min-h-screen bg-slate-50">
    <div class="container mx-auto max-w-5xl px-3 py-4 sm:px-4 sm:py-8">
      <LeagueHeader :league-id="leagueId" :league-name="leagueInfo?.name" active="matchups" :week="week" :current-week="nflState?.week" @previous-week="decreaseWeek" @next-week="increaseWeek" />

      <section v-if="selectedMatchup" class="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
        <button v-for="state in (['upcoming', 'live', 'final'] as const)" :key="state" type="button" class="inline-flex touch-manipulation items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold capitalize ring-1 ring-inset transition" :class="gameStateFilterClasses(state)" :aria-pressed="isGameStateVisible(state)" @click="handleGameStateTap(state)">
          <Clock3 v-if="state === 'upcoming'" class="h-3.5 w-3.5" /><Radio v-else-if="state === 'live'" class="h-3.5 w-3.5" /><CircleCheck v-else class="h-3.5 w-3.5" />{{ state }} <span class="tabular-nums opacity-70">{{ gameStateCount(state) }}</span>
        </button>
      </section>

      <section v-if="matchupCards.length" aria-label="Week matchups">
        <div class="mb-2 flex items-center justify-between px-1">
          <div class="flex items-center gap-2">
            <h2 class="text-xs font-black uppercase tracking-[0.14em] text-slate-500">Matchups</h2>
            <LoaderCircle v-if="refreshing" class="h-3.5 w-3.5 animate-spin text-blue-600" />
          </div>
          <div class="flex gap-1">
            <button type="button" class="rounded-lg bg-white p-1.5 text-slate-600 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50" aria-label="Previous matchup" @click="moveMatchup(-1)"><ChevronLeft class="h-4 w-4" /></button>
            <button type="button" class="rounded-lg bg-white p-1.5 text-slate-600 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50" aria-label="Next matchup" @click="moveMatchup(1)"><ChevronRight class="h-4 w-4" /></button>
          </div>
        </div>
        <div ref="carouselRoot" class="matchup-carousel -mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-4 pt-1 sm:-mx-4 sm:px-4" @scroll.passive="handleCarouselScroll">
          <button v-for="card in matchupCards" :key="card.id" type="button" :data-matchup-id="card.id" class="w-[94%] flex-none snap-center rounded-2xl p-4 text-left shadow-sm ring-1 transition sm:w-full sm:p-5" :class="[matchupCardClasses(card), card.id === selectedMatchupId ? 'ring-2 ring-blue-500 shadow-md' : card.bracket === 'regular' ? 'ring-slate-200' : '']" :aria-pressed="card.id === selectedMatchupId" @click="selectMatchup(card.id)">
            <div class="mb-4 flex items-center justify-between">
              <span class="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em]" :class="matchupLabelClasses(card)">
                <span v-if="card.bracket === 'winners'" class="text-base leading-none" aria-hidden="true">👑</span>
                <span v-else-if="card.bracket === 'toilet'" class="text-base leading-none" aria-hidden="true">💩</span>
                {{ card.label }}
              </span>
            </div>

            <div class="grid grid-cols-2 gap-4">
              <div v-for="(team, teamIndex) in card.teams" :key="team.rosterId" class="min-w-0" :class="teamIndex === 1 ? 'text-right' : ''">
                <div class="flex min-w-0 items-center gap-2" :class="teamIndex === 1 ? 'flex-row-reverse' : ''">
                  <span class="relative flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-full bg-slate-100 text-[9px] font-black text-slate-400 ring-2" :class="teamIndex === 0 ? 'ring-blue-200' : 'ring-emerald-200'">
                    {{ managerName(team).slice(0, 2).toUpperCase() }}
                    <img v-if="getAvatarUrl(team)" :src="getAvatarUrl(team)" :alt="managerName(team)" class="absolute inset-0 h-full w-full object-cover" />
                  </span>
                  <div class="min-w-0">
                    <p class="truncate text-xs font-bold text-slate-900 sm:text-base">{{ teamName(team) }}</p>
                    <p class="truncate text-[10px] text-slate-500">@{{ managerName(team) }}</p>
                    <span
                      v-if="card.bracket !== 'regular'"
                      class="mt-1 inline-flex rounded-full px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wide ring-1 ring-inset sm:text-[9px]"
                      :class="participantStatusClass(team)"
                    >
                      {{ participantStatusLabel(team) }}
                    </span>
                  </div>
                </div>
                <div class="mt-3 flex items-end gap-2" :class="teamIndex === 1 ? 'flex-row-reverse justify-start' : ''">
                  <p class="text-2xl font-black tabular-nums sm:text-3xl" :class="teamIndex === 0 ? 'text-blue-950' : 'text-emerald-950'">{{ team.result.starters_live_total.toFixed(2) }}</p>
                  <p v-if="!isTeamFinal(team)" class="pb-1 text-[10px] tabular-nums sm:text-xs" :class="teamIndex === 0 ? 'text-blue-700' : 'text-emerald-700'">
                    {{ team.result.starters_projected_total.toFixed(2) }} proj.
                    <span class="opacity-65">±{{ team.result.starters_standard_deviation.toFixed(2) }}</span>
                  </p>
                </div>
              </div>
            </div>

            <div v-if="card.teams.length === 2" class="mt-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:gap-3">
              <span class="text-lg font-black tabular-nums text-blue-700 sm:text-xl">{{ (winProbability(card, 0) * 100).toFixed(0) }}%</span>
              <div class="flex h-2.5 overflow-hidden rounded-full bg-slate-100 ring-1 ring-slate-200">
                <span class="bg-blue-600" :style="{ width: `${winProbability(card, 0) * 100}%` }"></span>
                <span class="flex-1 bg-emerald-500"></span>
              </div>
              <span class="text-lg font-black tabular-nums text-emerald-700 sm:text-xl">{{ (winProbability(card, 1) * 100).toFixed(0) }}%</span>
            </div>

            <div class="relative mt-4 h-16 w-full" aria-label="Overlaid projected score distributions for both teams">
              <div class="absolute inset-x-0 bottom-2 h-2 rounded-full bg-slate-100 ring-1 ring-slate-200"></div>
              <template v-for="(team, teamIndex) in card.teams" :key="`distribution-${team.rosterId}`">
                <svg v-if="!isTeamFinal(team) && teamBellCurvePath(team, card)" class="absolute inset-0 h-full w-full overflow-visible" :style="{ zIndex: isProjectedWinner(card, teamIndex) ? 20 : 10 }" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
                  <path :d="teamBellCurvePath(team, card)" fill="none" :stroke="teamStroke(teamIndex)" stroke-opacity="0.65" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
                  <path :d="teamBellCurveCorePath(team, card)" fill="none" :stroke="teamCoreStroke(teamIndex)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
                </svg>
                <span class="absolute bottom-1 z-30 h-4 w-1 -translate-x-1/2 rounded-full ring-2 ring-white" :class="teamIndex === 0 ? 'bg-blue-900' : 'bg-emerald-900'" :style="{ left: `${teamScalePosition(team.result.starters_live_total, card)}%` }" :title="`${teamName(team)} actual score`"></span>
                <span v-if="!isTeamFinal(team)" class="absolute top-0 h-4 w-1.5 -translate-x-1/2 rounded-full ring-2 ring-white" :class="teamIndex === 0 ? 'bg-blue-600' : 'bg-emerald-600'" :style="{ left: `${teamScalePosition(team.result.starters_projected_total, card)}%`, zIndex: isProjectedWinner(card, teamIndex) ? 30 : 25 }" :title="`${teamName(team)} projected score`"></span>
              </template>
            </div>

          </button>
        </div>
      </section>

      <section
        v-if="selectedMatchup"
        class="overflow-hidden rounded-2xl shadow-sm ring-1"
        :class="selectedMatchup.bracket === 'winners'
          ? 'bg-amber-50/60 ring-amber-200'
          : selectedMatchup.bracket === 'toilet'
            ? 'bg-orange-50/60 ring-orange-200'
            : 'bg-white ring-slate-200'"
      >
        <div class="grid grid-cols-2 divide-x divide-slate-200">
          <article v-for="(team, teamIndex) in selectedMatchup.teams" :key="team.rosterId" class="min-w-0">
            <header class="border-b border-slate-200 px-2 py-2 text-center sm:px-3">
              <h2 class="truncate text-[10px] font-black uppercase tracking-[0.1em] sm:text-xs" :class="teamIndex === 0 ? 'text-blue-700' : 'text-emerald-700'">{{ teamName(team) }}</h2>
              <span
                v-if="selectedMatchup.bracket !== 'regular'"
                class="mt-1 inline-flex rounded-full px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wide ring-1 ring-inset sm:text-[9px]"
                :class="participantStatusClass(team)"
              >
                {{ participantStatusLabel(team) }}
              </span>
            </header>
            <div class="flex flex-col gap-1.5 bg-slate-50/70 p-1.5 sm:p-3">
              <template v-for="(starter, starterIndex) in visibleStarters(team)" :key="`${starter.player_id}-${starterIndex}`">
                <div v-if="starterIndex === 0 || starter.game_state !== visibleStarters(team)[starterIndex - 1]?.game_state" class="flex items-center gap-1 px-1 pb-0.5 pt-1 text-[9px] font-black uppercase tracking-[0.12em] text-slate-500 sm:text-[10px]" :class="teamIndex === 1 ? 'justify-end' : ''">
                  <Clock3 v-if="starter.game_state === 'upcoming'" class="h-3 w-3 text-sky-600" /><Radio v-else-if="starter.game_state === 'live'" class="h-3 w-3 text-amber-600" /><CircleCheck v-else class="h-3 w-3 text-slate-500" />{{ starter.game_state }}
                </div>
                <div class="grid gap-1.5 rounded-lg bg-white p-1.5 shadow-sm ring-1 ring-slate-200 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-2 sm:p-2" :class="teamIndex === 0 ? 'grid-cols-[auto_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_auto]'">
                  <span class="relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-[8px] font-black text-slate-500 ring-1 ring-slate-200 sm:h-9 sm:w-9" :class="teamIndex === 1 ? 'order-2 sm:order-3' : 'order-1'">
                    {{ starter.position || '—' }}<img :src="starterImage(starter)" :alt="starterName(starter)" class="absolute inset-0 h-full w-full bg-slate-100 object-contain" :class="starter.position === 'DEF' ? 'p-1.5' : 'object-cover object-top'" loading="lazy" @error="hideBrokenImage" />
                  </span>
                  <div class="min-w-0" :class="teamIndex === 1 ? 'order-1 text-right sm:order-2' : 'order-2'">
                    <div class="flex min-w-0 items-center gap-1" :class="teamIndex === 1 ? 'justify-end' : ''">
                      <p class="truncate text-[11px] font-bold text-slate-900 sm:text-sm">{{ starterName(starter) }}</p>
                      <span
                        v-if="starter.custom_bonus_points"
                        class="inline-flex flex-none rounded-full bg-fuchsia-100 px-1 py-0.5 text-[8px] font-black uppercase tracking-wide text-fuchsia-700 ring-1 ring-inset ring-fuchsia-200 sm:px-1.5 sm:text-[9px]"
                        title="QB tackle bonus included in live and projected points"
                      >
                        +{{ starter.custom_bonus_points.toFixed(0) }} QB TKL
                      </span>
                    </div>
                    <p class="truncate text-[9px] text-slate-500 sm:text-[11px]">
                      {{ starterMatchup(starter) }}
                      <span v-if="starter.game_state === 'upcoming' && starterKickoff(starter)" class="font-semibold text-sky-700"> · {{ starterKickoff(starter) }}</span>
                    </p>
                  </div>
                  <div class="col-span-2 order-3 flex items-baseline gap-2 sm:col-span-1 sm:block" :class="teamIndex === 0 ? 'justify-end text-right sm:order-3' : 'flex-row-reverse justify-end text-left sm:order-1'">
                    <p class="text-[11px] font-black tabular-nums sm:text-xs" :class="teamIndex === 0 ? 'text-blue-950' : 'text-emerald-950'">{{ starter.live_points.toFixed(2) }}</p>
                    <p v-if="starter.game_state !== 'final'" class="text-[9px] tabular-nums sm:text-[10px]" :class="teamIndex === 0 ? 'text-blue-700' : 'text-emerald-700'">{{ starter.projected_points.toFixed(2) }} <span class="text-slate-400">±{{ starterDeviation(starter).toFixed(2) }}</span></p>
                    <p v-else class="text-[8px] font-bold uppercase text-slate-400">Final</p>
                  </div>
                  <div class="relative col-span-2 order-4 h-5 w-full sm:col-span-3" :aria-label="`${starterName(starter)} actual and projected score distribution`">
                    <div class="absolute inset-x-0 bottom-0 h-2 rounded-full bg-slate-100"></div>
                    <svg v-if="starter.game_state !== 'final' && playerBellCurvePath(starter, team)" class="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
                      <path :d="playerBellCurvePath(starter, team)" fill="none" :stroke="teamStroke(teamIndex)" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
                      <path :d="playerBellCurveCorePath(starter, team)" fill="none" :stroke="teamCoreStroke(teamIndex)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
                    </svg>
                    <span v-if="starter.game_state !== 'final'" class="absolute top-[-3px] h-3 w-1 -translate-x-1/2 rounded-full ring-1 ring-white" :class="teamIndex === 0 ? 'bg-blue-600' : 'bg-emerald-600'" :style="{ left: `${playerScalePosition(starter.projected_points, team)}%` }" title="Projected finish"></span>
                    <span class="absolute bottom-[-2px] h-3 w-1 -translate-x-1/2 rounded-full ring-1 ring-white" :class="teamIndex === 0 ? 'bg-blue-900' : 'bg-emerald-900'" :style="{ left: `${playerScalePosition(starter.live_points, team)}%` }" title="Actual points"></span>
                  </div>
                </div>
              </template>
              <p v-if="visibleStarters(team).length === 0" class="p-5 text-center text-xs text-slate-400">No players match these filters.</p>
            </div>
          </article>
        </div>
      </section>

      <section v-else class="rounded-2xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-200">
        <p class="font-bold text-slate-700">
          {{ loadError || (isBattleRoyaleWeek ? `Week ${week} uses Battle Royale scoring.` : `No matchups found for Week ${week}.`) }}
        </p>
        <NuxtLink
          v-if="isBattleRoyaleWeek"
          :to="{ path: `/${leagueId}`, query: { week: String(week) } }"
          class="mt-2 inline-flex text-sm font-semibold text-blue-600 hover:text-blue-700"
        >
          View Battle Royale
        </NuxtLink>
        <p v-else class="mt-1 text-sm text-slate-500">Try another week using the controls above.</p>
      </section>
    </div>
  </main>
</template>

<style scoped>
.matchup-carousel { scrollbar-width: none; -ms-overflow-style: none; }
.matchup-carousel::-webkit-scrollbar { display: none; }
</style>
