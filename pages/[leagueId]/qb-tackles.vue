<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { isGameFinal, useSleeper } from '~/composables/useSleeperAPI';
import type { Game, PlayerStats } from '~/composables/useGraphQL';
import { QB_TACKLE_POINTS } from '~/lib/scoring';
import type { LeagueInfo, NFLPlayer, NFLSeasonInfo, Roster, User } from '~/types/sleeper';

interface QBTackleEntry {
  playerId: string;
  playerName: string;
  nflTeam?: string;
  tackles: number;
  points: number;
  gameState: 'upcoming' | 'live' | 'final';
}

interface TeamQBTackles {
  rosterId: number;
  user?: User;
  quarterbacks: QBTackleEntry[];
  tackles: number;
  points: number;
}

const {
  getLeagueInfo,
  getMatchups,
  getUsers,
  getRosters,
  getNFLState,
  getNFLPlayers,
  getPlayerStats,
  getAllGames
} = useSleeper();

const route = useRoute();
const leagueId = computed(() => route.params.leagueId as string);
const leagueInfo = ref<LeagueInfo>();
const nflState = ref<NFLSeasonInfo>();
const users = ref<User[]>([]);
const rosters = ref<Roster[]>([]);
const players = ref<Record<string, NFLPlayer>>({});
const { week, initializeWeek } = useSelectedWeek();
const teams = ref<TeamQBTackles[]>([]);
const loading = ref(true);
const loadError = ref('');
let loadRequest = 0;

const isQuarterback = (player: NFLPlayer | undefined) => (
  player?.position === 'QB' || player?.fantasy_positions?.includes('QB')
);

const gameHasStarted = (game: Game | undefined) => Boolean(
  game?.metadata?.has_started
    || game?.metadata?.is_in_progress
    || isGameFinal(game)
    || (game?.start_time && Number(game.start_time) <= Date.now())
);

const loadWeek = async () => {
  if (!week.value || !leagueInfo.value) return;
  const selectedWeek = week.value;
  const request = ++loadRequest;
  loading.value = true;
  loadError.value = '';

  try {
    const matchups = await getMatchups(leagueId.value, selectedWeek);
    const quarterbackIds = [...new Set(matchups.flatMap(matchup => (
      matchup.starters.filter(playerId => isQuarterback(players.value[playerId]))
    )))];
    const [stats, games] = await Promise.all([
      getPlayerStats(leagueInfo.value.season, selectedWeek, quarterbackIds),
      getAllGames(leagueInfo.value.season, selectedWeek)
    ]);

    if (request !== loadRequest) return;

    const liveByPlayer = new Map<string, PlayerStats>();
    for (const stat of stats.live) {
      if (stat.player_id) liveByPlayer.set(String(stat.player_id), stat);
    }
    const projectionByPlayer = new Map<string, PlayerStats>();
    for (const projection of stats.projections) {
      if (projection.player_id) projectionByPlayer.set(String(projection.player_id), projection);
    }
    const gameById = new Map(games.map(game => [String(game.game_id), game]));
    const userById = new Map(users.value.map(user => [user.user_id, user]));
    const currentRosterById = new Map(rosters.value.map(roster => [roster.roster_id, roster]));

    teams.value = matchups.map(matchup => {
      const quarterbacks = matchup.starters
        .filter(playerId => isQuarterback(players.value[playerId]))
        .map(playerId => {
          const player = players.value[playerId];
          const live = liveByPlayer.get(playerId);
          const projection = projectionByPlayer.get(playerId);
          const nflTeam = live?.team || projection?.team || player?.team;
          const game = gameById.get(String(live?.game_id || projection?.game_id || ''))
            ?? (nflTeam
              ? games.find(candidate => (
                  candidate.metadata?.home_team === nflTeam
                    || candidate.metadata?.away_team === nflTeam
                ))
              : undefined);
          const viewingFutureWeek = Number(leagueInfo.value?.season) > Number(nflState.value?.season)
            || (leagueInfo.value?.season === nflState.value?.season && selectedWeek > (nflState.value?.week ?? selectedWeek));
          const hasStarted = gameHasStarted(game);
          const tackles = viewingFutureWeek || !hasStarted ? 0 : Number(live?.stats?.idp_tkl ?? 0);

          return {
            playerId,
            playerName: player?.full_name
              || [player?.first_name, player?.last_name].filter(Boolean).join(' ')
              || playerId,
            nflTeam,
            tackles,
            points: tackles * QB_TACKLE_POINTS,
            gameState: viewingFutureWeek
              ? 'upcoming'
              : isGameFinal(game) ? 'final' : hasStarted ? 'live' : 'upcoming'
          } satisfies QBTackleEntry;
        });
      const currentRoster = currentRosterById.get(matchup.roster_id);
      const tackles = quarterbacks.reduce((total, quarterback) => total + quarterback.tackles, 0);

      return {
        rosterId: matchup.roster_id,
        user: currentRoster ? userById.get(currentRoster.owner_id) : undefined,
        quarterbacks,
        tackles,
        points: tackles * QB_TACKLE_POINTS
      };
    });
  } catch (error) {
    if (request !== loadRequest) return;
    console.error('Error loading QB tackle tracker:', error);
    teams.value = [];
    loadError.value = 'Unable to load QB tackles right now.';
  } finally {
    if (request === loadRequest) loading.value = false;
  }
};

onMounted(async () => {
  try {
    [leagueInfo.value, nflState.value, users.value, rosters.value, players.value] = await Promise.all([
      getLeagueInfo(leagueId.value),
      getNFLState(),
      getUsers(leagueId.value),
      getRosters(leagueId.value),
      getNFLPlayers()
    ]);
    initializeWeek(nflState.value.week);
    await loadWeek();
    weekInitialized = true;
  } catch (error) {
    console.error('Error initializing QB tackle tracker:', error);
    loadError.value = 'Unable to load QB tackles right now.';
    loading.value = false;
  }
});

let weekInitialized = false;
watch(week, () => {
  if (weekInitialized) loadWeek();
});

function teamName(team: TeamQBTackles) {
  return team.user?.metadata?.team_name ?? team.user?.display_name ?? `Team ${team.rosterId}`;
}

const sortedTeams = computed(() => [...teams.value].sort((a, b) => (
  b.points - a.points || teamName(a).localeCompare(teamName(b))
)));
const totalTackles = computed(() => teams.value.reduce((total, team) => total + team.tackles, 0));
const totalPoints = computed(() => totalTackles.value * QB_TACKLE_POINTS);

const statusLabel = (quarterback: QBTackleEntry) => {
  if (quarterback.gameState === 'live') return 'Live';
  if (quarterback.gameState === 'final') return 'Final';
  return 'Upcoming';
};

const statusClass = (quarterback: QBTackleEntry) => {
  if (quarterback.gameState === 'live') return 'bg-amber-100 text-amber-700';
  if (quarterback.gameState === 'final') return 'bg-slate-100 text-slate-600';
  return 'bg-sky-100 text-sky-700';
};

const increaseWeek = () => {
  if (week.value && week.value < 18) week.value++;
};
const decreaseWeek = () => {
  if (week.value && week.value > 1) week.value--;
};
</script>

<template>
  <main class="min-h-screen bg-slate-50">
    <div class="container mx-auto max-w-5xl px-3 py-4 sm:px-4 sm:py-8">
      <LeagueHeader
        :league-id="leagueId"
        :league-name="leagueInfo?.name"
        active="qb-tackles"
        :week="week"
        :current-week="nflState?.week"
        @previous-week="decreaseWeek"
        @next-week="increaseWeek"
      />

      <div v-if="loading" class="flex min-h-[30vh] items-center justify-center text-slate-500">
        <LoaderCircle class="mr-2 animate-spin" /> Checking starting QBs…
      </div>

      <div v-else-if="loadError" class="rounded-xl bg-rose-50 px-4 py-10 text-center text-rose-700 ring-1 ring-rose-100">
        {{ loadError }}
      </div>

      <template v-else>
        <section class="mb-5 grid grid-cols-2 gap-2 sm:gap-3">
          <div class="rounded-xl bg-indigo-50 p-3 ring-1 ring-indigo-100 sm:p-4">
            <p class="text-sm font-semibold uppercase tracking-wide text-indigo-700">QB Tackles</p>
            <p class="mt-1 text-3xl font-bold tabular-nums text-indigo-900">{{ totalTackles }}</p>
          </div>
          <div class="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-100 sm:p-4">
            <p class="text-sm font-semibold uppercase tracking-wide text-emerald-700">Bonus Points</p>
            <p class="mt-1 text-3xl font-bold tabular-nums text-emerald-900">{{ totalPoints }}</p>
          </div>
        </section>

        <div v-if="sortedTeams.length" class="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          <div class="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_100px_100px] gap-4 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:grid">
            <span>Team</span>
            <span>Starting QB</span>
            <span class="text-center">Tackles</span>
            <span class="text-right">Points</span>
          </div>

          <article
            v-for="(team, teamIndex) in sortedTeams"
            :key="team.rosterId"
            class="grid gap-3 border-b border-slate-100 px-4 py-4 last:border-0 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_100px_100px] sm:items-center sm:gap-4"
          >
            <div class="flex min-w-0 items-center gap-3">
              <span class="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-500">
                {{ teamIndex + 1 }}
              </span>
              <div class="min-w-0">
                <h2 class="truncate font-semibold text-slate-900">{{ teamName(team) }}</h2>
                <p v-if="team.user" class="truncate text-sm text-slate-500">@{{ team.user.display_name }}</p>
              </div>
            </div>

            <div v-if="team.quarterbacks.length" class="space-y-2">
              <div v-for="quarterback in team.quarterbacks" :key="quarterback.playerId" class="min-w-0">
                <p class="truncate font-medium text-slate-800">{{ quarterback.playerName }}</p>
                <p class="flex items-center gap-1.5 text-xs text-slate-500">
                  <span v-if="quarterback.nflTeam">{{ quarterback.nflTeam }}</span>
                  <span class="rounded-full px-1.5 py-0.5 font-semibold uppercase tracking-wide" :class="statusClass(quarterback)">
                    {{ statusLabel(quarterback) }}
                  </span>
                </p>
              </div>
            </div>
            <p v-else class="text-sm italic text-slate-400">No starting QB</p>

            <div class="flex items-center justify-between sm:block sm:text-center">
              <span class="text-xs font-semibold uppercase tracking-wide text-slate-400 sm:hidden">Tackles</span>
              <span class="text-lg font-bold tabular-nums text-slate-800">{{ team.tackles }}</span>
            </div>
            <div class="flex items-center justify-between sm:block sm:text-right">
              <span class="text-xs font-semibold uppercase tracking-wide text-slate-400 sm:hidden">Points</span>
              <span class="text-xl font-bold tabular-nums" :class="team.points ? 'text-emerald-700' : 'text-slate-400'">
                {{ team.points }} pts
              </span>
            </div>
          </article>
        </div>

        <div v-else class="rounded-xl bg-white px-4 py-10 text-center text-slate-500 shadow-sm ring-1 ring-slate-200">
          No weekly lineups found.
        </div>
      </template>
    </div>
  </main>
</template>
