<script setup lang="ts">
import { ChevronDown, CircleCheck, Clock3, LoaderCircle, Radio } from 'lucide-vue-next';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSleeper } from '~/composables/useSleeperAPI';
import type { LeagueInfo, Matchup, MatchupResult, NFLPlayer, NFLSeasonInfo, Roster, StarterBreakdown, User } from '~/types/sleeper';

const {
  getLeagueInfo,
  getMatchups,
  getUsers,
  getRosters,
  getNFLState,
  getNFLPlayers,
  calculateMatchupProjections
} = useSleeper();

const route = useRoute();
const router = useRouter();
const leagueId = computed(() => route.params.leagueId as string);

const { week, initializeWeek } = useSelectedWeek();
const leagueInfo = ref<LeagueInfo>();
const nflState = ref<NFLSeasonInfo>();
const matchups = ref<Matchup[]>([]);
const rosters = ref<Roster[]>([]);
const users = ref<User[]>([]);
const matchupProjections = ref<MatchupResult[]>([]);
const playersById = ref<Record<string, NFLPlayer>>({});
const expandedTeamIds = ref<Set<string>>(new Set());
const visibleGameStates = ref<Set<StarterBreakdown['game_state']>>(new Set([
  'upcoming',
  'live',
  'final'
]));
const loading = ref(true);
let timerId: ReturnType<typeof setInterval> | undefined;
let loadRequest = 0;

const redirectToPlayoffMatchups = async () => {
  if (!week.value || week.value < 15) return false;
  await router.replace({
    path: `/${leagueId.value}/matchups`,
    query: { ...route.query, week: String(week.value) }
  });
  return true;
};

const reloadMatchups = async () => {
  if (!week.value) return;
  const selectedWeek = week.value;
  const request = ++loadRequest;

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
    matchupProjections.value = weeklyProjections;
  } catch (error) {
    if (request !== loadRequest) return;
    console.error('Error refreshing matchup data:', error);
  } finally {
    if (request === loadRequest) loading.value = false;
  }
};

onMounted(async () => {
  if (!process.client) return;

  try {
    loading.value = true;
    [leagueInfo.value, nflState.value] = await Promise.all([
      getLeagueInfo(leagueId.value),
      getNFLState()
    ]);
    [users.value, rosters.value, playersById.value] = await Promise.all([
      getUsers(leagueId.value),
      getRosters(leagueId.value),
      getNFLPlayers()
    ]);
    initializeWeek(nflState.value.week);
    if (await redirectToPlayoffMatchups()) return;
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
  if (week.value && week.value >= 15) {
    void redirectToPlayoffMatchups();
    return;
  }
  matchups.value = [];
  matchupProjections.value = [];
  reloadMatchups();
});

const increaseWeek = () => {
  if (week.value && week.value < 18) week.value++;
};

const decreaseWeek = () => {
  if (week.value && week.value > 1) week.value--;
};

const rosterByOwner = computed(() => new Map(
  rosters.value.map(roster => [roster.owner_id, roster])
));

const pointsByRoster = computed(() => new Map(
  matchupProjections.value.map(result => [result.roster_id, result])
));

const getPoints = (userId: string): MatchupResult | undefined => {
  const rosterId = rosterByOwner.value.get(userId)?.roster_id;
  return rosterId === undefined ? undefined : pointsByRoster.value.get(rosterId);
};

const gameStateOrder: Record<StarterBreakdown['game_state'], number> = {
  live: 0,
  upcoming: 1,
  final: 2
};

const sortedStartersByUser = computed(() => new Map(users.value.map(user => [
  user.user_id,
  [...(getPoints(user.user_id)?.starters ?? [])].sort((a, b) => (
    gameStateOrder[a.game_state] - gameStateOrder[b.game_state]
  ))
])));

const getSortedStarters = (userId: string) => sortedStartersByUser.value.get(userId) ?? [];
const getVisibleStarters = (userId: string) => getSortedStarters(userId)
  .filter(starter => visibleGameStates.value.has(starter.game_state));

const toggleGameState = (state: StarterBreakdown['game_state']) => {
  const next = new Set(visibleGameStates.value);
  if (next.has(state)) next.delete(state);
  else next.add(state);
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

const gameStateCount = (state: StarterBreakdown['game_state']) => matchupProjections.value
  .flatMap(result => result.starters)
  .filter(starter => starter.game_state === state).length;

const gameStateFilterClasses = (state: StarterBreakdown['game_state']) => {
  if (!isGameStateVisible(state)) return 'bg-white text-slate-500 ring-slate-200 hover:bg-slate-50';
  return {
    upcoming: 'bg-sky-100 text-sky-800 ring-sky-300',
    live: 'bg-amber-100 text-amber-800 ring-amber-300',
    final: 'bg-slate-200 text-slate-800 ring-slate-300'
  }[state];
};

const isTeamFinal = (userId: string) => {
  const starters = getSortedStarters(userId);
  return starters.length > 0 && starters.every(starter => starter.game_state === 'final');
};

const toggleTeam = (userId: string) => {
  const next = new Set(expandedTeamIds.value);
  if (next.has(userId)) next.delete(userId);
  else next.add(userId);
  expandedTeamIds.value = next;
};

const isTeamExpanded = (userId: string) => expandedTeamIds.value.has(userId);
const areAllTeamsExpanded = computed(() => (
  users.value.length > 0 && users.value.every(user => expandedTeamIds.value.has(user.user_id))
));

const toggleAllTeams = () => {
  expandedTeamIds.value = areAllTeamsExpanded.value
    ? new Set()
    : new Set(users.value.map(user => user.user_id));
};

const starterName = (starter: StarterBreakdown) => {
  if (starter.position === 'DEF') return `${starter.team ?? starter.player_id} D/ST`;
  const player = playersById.value[starter.player_id];
  return player?.full_name
    || [player?.first_name, player?.last_name].filter(Boolean).join(' ')
    || starter.player_id;
};

const starterImage = (starter: StarterBreakdown) => starter.position === 'DEF'
  ? `https://sleepercdn.com/images/team_logos/nfl/${(starter.team ?? starter.player_id).toLowerCase()}.png`
  : `https://sleepercdn.com/content/nfl/players/thumb/${starter.player_id}.jpg`;

const hideBrokenImage = (event: Event) => {
  (event.currentTarget as HTMLImageElement).style.display = 'none';
};

const starterMatchup = (starter: StarterBreakdown) => (
  starter.opponent ? `vs ${starter.opponent}` : starter.team ?? ''
);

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

const starterStateLabel = (state: StarterBreakdown['game_state']) => ({
  upcoming: 'Upcoming',
  live: 'Live',
  final: 'Final'
}[state]);

const starterDeviation = (starter: StarterBreakdown) => Math.sqrt(starter.variance);

const playerScaleMaximum = (userId: string) => Math.max(1, ...getSortedStarters(userId).flatMap(starter => [
  starter.live_points,
  starter.projected_points + starterDeviation(starter)
]));

const playerScalePosition = (score: number, userId: string) => (
  Math.min(100, Math.max(0, score / playerScaleMaximum(userId) * 100))
);

const bellCurvePath = (
  mean: number,
  standardDeviation: number,
  minimum: number,
  maximum: number,
  segmentMinimum = minimum,
  segmentMaximum = maximum
) => {
  if (!Number.isFinite(mean) || !Number.isFinite(standardDeviation) || standardDeviation <= 0 || maximum <= minimum) {
    return '';
  }

  // Align the curve baseline with the center of the score track beneath it.
  const baseline = 26;
  const height = 21;
  const samples = 48;
  const points = Array.from({ length: samples + 1 }, (_, index) => {
    const score = segmentMinimum + index / samples * (segmentMaximum - segmentMinimum);
    const x = (score - minimum) / (maximum - minimum) * 100;
    const zScore = (score - mean) / standardDeviation;
    const density = Math.exp(-0.5 * zScore * zScore);
    const y = baseline - density * height;
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  });

  return `M ${points.join(' L ')}`;
};

const playerBellCurvePath = (starter: StarterBreakdown, userId: string) => bellCurvePath(
  starter.projected_points,
  starterDeviation(starter),
  0,
  playerScaleMaximum(userId)
);

const playerBellCurveCorePath = (starter: StarterBreakdown, userId: string) => {
  const deviation = starterDeviation(starter);
  const maximum = playerScaleMaximum(userId);
  return bellCurvePath(
    starter.projected_points,
    deviation,
    0,
    maximum,
    Math.max(0, starter.projected_points - deviation),
    Math.min(maximum, starter.projected_points + deviation)
  );
};

const sortedUsers = computed(() => [...users.value].sort((a, b) => {
  const probabilityDifference = (getPoints(b.user_id)?.above_median_probability ?? 0)
    - (getPoints(a.user_id)?.above_median_probability ?? 0);
  if (probabilityDifference !== 0) return probabilityDifference;

  return (getPoints(b.user_id)?.starters_projected_total ?? 0)
    - (getPoints(a.user_id)?.starters_projected_total ?? 0);
}));

const medianIndex = computed(() => Math.floor(sortedUsers.value.length / 2));

const projectedWinScore = computed(() => {
  const projections = matchupProjections.value
    .map(result => result.starters_projected_total)
    .sort((a, b) => b - a);
  if (!projections.length) return 0;

  return projections[Math.min(6, projections.length - 1)];
});

const projectionScale = computed(() => {
  if (!matchupProjections.value.length) return { minimum: 0, maximum: 1 };

  const ranges = matchupProjections.value.flatMap(result => [
    result.starters_projected_total - result.starters_standard_deviation,
    result.starters_projected_total + result.starters_standard_deviation,
    Number(result.points ?? 0)
  ]);
  const minimum = Math.min(projectedWinScore.value, ...ranges);
  const maximum = Math.max(projectedWinScore.value, ...ranges);
  const padding = Math.max((maximum - minimum) * 0.08, 2);
  return { minimum: minimum - padding, maximum: maximum + padding };
});

const scalePosition = (score: number) => {
  const span = projectionScale.value.maximum - projectionScale.value.minimum;
  if (!span) return 50;
  return Math.min(100, Math.max(0, (score - projectionScale.value.minimum) / span * 100));
};

const teamBellCurvePath = (result: MatchupResult | undefined) => result
  ? bellCurvePath(
      result.starters_projected_total,
      result.starters_standard_deviation,
      projectionScale.value.minimum,
      projectionScale.value.maximum
    )
  : '';

const teamBellCurveCorePath = (result: MatchupResult | undefined) => result
  ? bellCurvePath(
      result.starters_projected_total,
      result.starters_standard_deviation,
      projectionScale.value.minimum,
      projectionScale.value.maximum,
      Math.max(
        projectionScale.value.minimum,
        result.starters_projected_total - result.starters_standard_deviation
      ),
      Math.min(
        projectionScale.value.maximum,
        result.starters_projected_total + result.starters_standard_deviation
      )
    )
  : '';

const getAvatarUrl = (user: User) => {
  const avatar = user.metadata?.avatar ?? user.avatar;
  if (!avatar) return undefined;
  return avatar.startsWith('http') ? avatar : `https://sleepercdn.com/avatars/${avatar}`;
};

onUnmounted(() => {
  if (timerId) clearInterval(timerId);
});
</script>

<template>
  <div v-if="loading" class="flex min-h-[50vh] items-center justify-center text-slate-500">
    <LoaderCircle class="mr-2 animate-spin" />
    Loading league…
  </div>

  <main v-else class="min-h-screen bg-slate-50">
    <div class="container mx-auto max-w-5xl px-3 py-4 sm:px-4 sm:py-8">
      <LeagueHeader
        :league-id="leagueId"
        :league-name="leagueInfo?.name"
        active="battle-royale"
        :week="week"
        :current-week="nflState?.week"
        @previous-week="decreaseWeek"
        @next-week="increaseWeek"
      />

      <section class="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
        <button
          type="button"
          class="inline-flex touch-manipulation items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ring-1 ring-inset transition"
          :class="gameStateFilterClasses('upcoming')"
          :aria-pressed="isGameStateVisible('upcoming')"
          @click="handleGameStateTap('upcoming')"
        >
          <Clock3 class="h-3.5 w-3.5" /> Upcoming
          <span class="tabular-nums opacity-70">{{ gameStateCount('upcoming') }}</span>
        </button>
        <button
          type="button"
          class="inline-flex touch-manipulation items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ring-1 ring-inset transition"
          :class="gameStateFilterClasses('live')"
          :aria-pressed="isGameStateVisible('live')"
          @click="handleGameStateTap('live')"
        >
          <Radio class="h-3.5 w-3.5" /> Live
          <span class="tabular-nums opacity-70">{{ gameStateCount('live') }}</span>
        </button>
        <button
          type="button"
          class="inline-flex touch-manipulation items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ring-1 ring-inset transition"
          :class="gameStateFilterClasses('final')"
          :aria-pressed="isGameStateVisible('final')"
          @click="handleGameStateTap('final')"
        >
          <CircleCheck class="h-3.5 w-3.5" /> Final
          <span class="tabular-nums opacity-70">{{ gameStateCount('final') }}</span>
        </button>
        <button
          type="button"
          class="inline-flex h-7 w-7 flex-none items-center justify-center rounded-full bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200 transition hover:bg-blue-100"
          :aria-pressed="areAllTeamsExpanded"
          :aria-label="areAllTeamsExpanded ? 'Collapse all players' : 'Expand all players'"
          :title="areAllTeamsExpanded ? 'Collapse all players' : 'Expand all players'"
          @click="toggleAllTeams"
        >
          <ChevronDown
            class="h-4 w-4 transition-transform"
            :class="areAllTeamsExpanded ? 'rotate-180' : ''"
            aria-hidden="true"
          />
        </button>
      </section>

      <div class="flex flex-col gap-3">
        <template v-for="(user, index) in sortedUsers" :key="user.user_id">
          <article class="relative overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200 transition-shadow hover:shadow-md">
            <div
              v-if="index < medianIndex"
              class="absolute inset-y-0 left-0 w-1 bg-emerald-500"
              aria-label="Currently projected above league median"
            ></div>

            <button
              type="button"
              class="block w-full p-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
              :aria-expanded="isTeamExpanded(user.user_id)"
              :aria-controls="`team-starters-${user.user_id}`"
              @click="toggleTeam(user.user_id)"
            >
            <div class="flex items-start justify-between gap-3">
              <div class="flex min-w-0 items-center gap-3">
                <img
                  v-if="getAvatarUrl(user)"
                  :src="getAvatarUrl(user)"
                  :alt="user.display_name"
                  class="h-11 w-11 flex-none rounded-full border-2 border-slate-200 object-cover sm:h-12 sm:w-12"
                />
                <div class="min-w-0">
                  <p class="truncate font-semibold text-slate-900">
                    {{ user.metadata?.team_name ?? `Team ${user.display_name}` }}
                  </p>
                  <p class="truncate text-sm text-slate-500">@{{ user.display_name }}</p>
                </div>
              </div>

              <div class="flex flex-none items-center gap-2">
                <span
                  class="rounded-full bg-blue-50 px-3 py-1 text-lg font-bold tabular-nums text-blue-700 ring-1 ring-blue-100"
                  :aria-label="`${user.display_name} win probability`"
                  title="Win probability"
                >
                  {{ ((getPoints(user.user_id)?.above_median_probability ?? 0) * 100).toFixed(0) }}%
                </span>
                <ChevronDown
                  class="h-5 w-5 text-slate-400 transition-transform duration-200"
                  :class="isTeamExpanded(user.user_id) ? 'rotate-180' : ''"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div class="mt-4">
              <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                <span class="text-slate-500">
                  Actual
                  <strong class="ml-1 font-semibold tabular-nums text-slate-900">
                    {{ getPoints(user.user_id)?.points?.toFixed(2) ?? '0.00' }}
                  </strong>
                </span>
                <span v-if="!isTeamFinal(user.user_id)" class="text-slate-500">
                  Projected
                  <strong class="ml-1 font-semibold tabular-nums text-blue-700">
                    {{ getPoints(user.user_id)?.starters_projected_total.toFixed(2) ?? '0.00' }}
                  </strong>
                  <span class="ml-1 tabular-nums text-slate-400">
                    ± {{ getPoints(user.user_id)?.starters_standard_deviation.toFixed(2) ?? '0.00' }}
                  </span>
                </span>
              </div>

              <div class="relative mt-2 h-10" :aria-label="`Score and projected probability distribution for ${user.display_name}`">
                <div class="absolute inset-x-0 bottom-1 h-2 rounded-full bg-slate-100"></div>
                <div
                  class="absolute bottom-1 right-0 z-0 h-2 rounded-r-full border-l-2 border-emerald-500 bg-emerald-200/80"
                  :style="{ left: `${scalePosition(projectedWinScore)}%` }"
                  title="Winning range above the projected seventh-place score"
                ></div>
                <svg
                  v-if="!isTeamFinal(user.user_id) && teamBellCurvePath(getPoints(user.user_id))"
                  class="absolute inset-0 z-10 h-full w-full overflow-visible"
                  viewBox="0 0 100 32"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    :d="teamBellCurvePath(getPoints(user.user_id))"
                    fill="none"
                    stroke="rgb(37 99 235)"
                    stroke-width="1.25"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    vector-effect="non-scaling-stroke"
                  />
                  <path
                    :d="teamBellCurveCorePath(getPoints(user.user_id))"
                    fill="none"
                    stroke="rgb(29 78 216)"
                    stroke-width="3"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    vector-effect="non-scaling-stroke"
                  />
                </svg>
                <div
                  class="absolute bottom-0 z-20 h-4 w-1.5 -translate-x-1/2 rounded-full bg-slate-800 ring-2 ring-white"
                  :style="{ left: `${scalePosition(getPoints(user.user_id)?.points ?? 0)}%` }"
                  title="Actual score"
                ></div>
                <div
                  v-if="!isTeamFinal(user.user_id)"
                  class="absolute top-[-2px] z-20 h-4 w-1.5 -translate-x-1/2 rounded-full bg-blue-600 ring-2 ring-white"
                  :style="{ left: `${scalePosition(getPoints(user.user_id)?.starters_projected_total ?? 0)}%` }"
                  title="Projected score"
                ></div>
              </div>
            </div>
            </button>

            <div
              v-if="isTeamExpanded(user.user_id) && getVisibleStarters(user.user_id).length > 0"
              :id="`team-starters-${user.user_id}`"
              class="border-t border-slate-200 bg-slate-50/70 px-3 pb-3 pt-1.5 sm:px-4"
            >
              <template
                v-for="(starter, starterIndex) in getVisibleStarters(user.user_id)"
                :key="`${starter.player_id}-${starterIndex}`"
              >
                <div
                  v-if="starterIndex === 0 || starter.game_state !== getVisibleStarters(user.user_id)[starterIndex - 1]?.game_state"
                  class="flex items-center gap-2 px-1 pb-1 pt-2 text-[11px] font-black uppercase tracking-[0.14em] text-slate-500"
                >
                  <Clock3 v-if="starter.game_state === 'upcoming'" class="h-3.5 w-3.5 text-sky-600" />
                  <Radio v-else-if="starter.game_state === 'live'" class="h-3.5 w-3.5 text-amber-600" />
                  <CircleCheck v-else class="h-3.5 w-3.5 text-slate-500" />
                  {{ starterStateLabel(starter.game_state) }}
                </div>

                <div class="mb-1.5 rounded-lg bg-white p-2 shadow-sm ring-1 ring-slate-200">
                  <div class="grid grid-cols-[minmax(0,5fr)_minmax(9rem,6fr)] items-center gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="relative flex h-9 w-9 flex-none items-center justify-center overflow-hidden rounded-full bg-slate-100 text-[9px] font-black text-slate-500 ring-1 ring-slate-200">
                        {{ starter.position || '—' }}
                        <img
                          :src="starterImage(starter)"
                          :alt="starterName(starter)"
                          class="absolute inset-0 h-full w-full bg-slate-100 object-contain"
                          :class="starter.position === 'DEF' ? 'p-1.5' : 'object-cover object-top'"
                          loading="lazy"
                          @error="hideBrokenImage"
                        />
                      </span>
                      <div class="min-w-0">
                        <div class="flex min-w-0 items-center gap-1.5">
                          <p class="truncate text-sm font-bold text-slate-900">{{ starterName(starter) }}</p>
                          <span
                            v-if="starter.custom_bonus_points"
                            class="inline-flex flex-none rounded-full bg-fuchsia-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-fuchsia-700 ring-1 ring-inset ring-fuchsia-200"
                            title="QB tackle bonus included in live and projected points"
                          >
                            +{{ starter.custom_bonus_points.toFixed(0) }} QB TKL
                          </span>
                        </div>
                        <p class="truncate text-xs text-slate-500">
                          {{ starterMatchup(starter) }}
                          <span v-if="starter.game_state === 'upcoming' && starterKickoff(starter)" class="font-semibold text-sky-700">
                            · {{ starterKickoff(starter) }}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div class="min-w-0">
                      <div class="flex items-baseline justify-end gap-x-3 text-xs leading-4">
                        <strong class="font-bold tabular-nums text-slate-900">{{ starter.live_points.toFixed(2) }}</strong>
                        <span v-if="starter.game_state !== 'final'" class="whitespace-nowrap">
                          <strong class="font-bold tabular-nums text-blue-700">{{ starter.projected_points.toFixed(2) }}</strong>
                          <span class="ml-1 tabular-nums text-slate-400">±{{ starterDeviation(starter).toFixed(2) }}</span>
                        </span>
                      </div>
                      <div
                        class="relative mt-0.5 h-5 w-full"
                        :aria-label="`${starterName(starter)} actual ${starter.live_points.toFixed(2)}, projected ${starter.projected_points.toFixed(2)} with a probability distribution based on current uncertainty`"
                      >
                        <div class="absolute inset-x-0 bottom-0 h-2 rounded-full bg-slate-100"></div>
                        <svg
                          v-if="starter.game_state !== 'final' && playerBellCurvePath(starter, user.user_id)"
                          class="absolute inset-0 h-full w-full overflow-visible"
                          viewBox="0 0 100 32"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <path
                            :d="playerBellCurvePath(starter, user.user_id)"
                            fill="none"
                            stroke="rgb(37 99 235)"
                            stroke-width="1.25"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            vector-effect="non-scaling-stroke"
                          />
                          <path
                            :d="playerBellCurveCorePath(starter, user.user_id)"
                            fill="none"
                            stroke="rgb(29 78 216)"
                            stroke-width="3"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            vector-effect="non-scaling-stroke"
                          />
                        </svg>
                        <span
                          v-if="starter.game_state !== 'final'"
                          class="absolute top-[-3px] h-3 w-1 -translate-x-1/2 rounded-full bg-blue-600 ring-1 ring-white"
                          :style="{ left: `${playerScalePosition(starter.projected_points, user.user_id)}%` }"
                          title="Projected finish"
                        ></span>
                        <span
                          class="absolute bottom-[-2px] h-3 w-1 -translate-x-1/2 rounded-full bg-slate-800 ring-1 ring-white"
                          :style="{ left: `${playerScalePosition(starter.live_points, user.user_id)}%` }"
                          title="Actual points"
                        ></span>
                      </div>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </article>

          <div
            v-if="index === medianIndex - 1"
            class="flex items-center gap-3 py-1 text-sm font-semibold uppercase tracking-[0.14em] text-amber-600"
          >
            <span class="h-px flex-1 bg-amber-500"></span>
            Projected BR Win Score {{ projectedWinScore.toFixed(2) }}
            <span class="h-px flex-1 bg-amber-500"></span>
          </div>
        </template>
      </div>
    </div>
  </main>
</template>
