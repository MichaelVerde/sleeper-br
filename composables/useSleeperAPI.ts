import type {
  DraftPick,
  LeagueInfo,
  Matchup,
  MatchupResult,
  NFLPlayer,
  NFLSeasonInfo,
  Roster,
  SleeperBracketMatchup,
  SleeperTransaction,
  StarterBreakdown,
  User
} from '~/types/sleeper';
import { QB_TACKLE_POINTS } from '~/lib/scoring';
import type { Game, PlayerStats } from './useGraphQL';

const BASE_URL = 'https://api.sleeper.app/v1';
const POSITION_RANGES: Record<string, [number, number]> = {
  QB: [0.7, 1.2],
  WR: [0.5, 1.5],
  RB: [0.7, 1.5],
  TE: [0.5, 1.2],
  K: [0.8, 1.1],
  DEF: [0.3, 1.5]
};

let nflPlayersPromise: Promise<Record<string, NFLPlayer>> | undefined;

const fetchJson = async <T>(url: string, errorMessage: string): Promise<T> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${errorMessage} (${response.status})`);
  return response.json() as Promise<T>;
};

export const isGameFinal = (game: Game | undefined): boolean => {
  const quarter = game?.metadata?.quarter;
  const status = game?.status?.toLowerCase();
  return Boolean(
    game?.metadata?.is_over
      || (quarter && ['OT', 'F', 'F/OT'].includes(quarter))
      || (status && ['complete', 'post', 'final'].includes(status))
  );
};

export const getMatchupPlayerPoints = (
  matchup: Matchup,
  playerId: string,
  starterIndex: number
): number | undefined => {
  const starterPoints = matchup.starters[starterIndex] === playerId
    ? matchup.starters_points?.[starterIndex]
    : undefined;
  const points = matchup.players_points?.[playerId] ?? starterPoints;
  return points === undefined || points === null || !Number.isFinite(Number(points))
    ? undefined
    : Number(points);
};

const getSecondsRemaining = (game: Game | undefined): number => {
  const metadata = game?.metadata;
  const quarter = metadata?.quarter;

  if (isGameFinal(game)) return 0;
  if (!quarter) return 3600;
  if (quarter === 'HALF' || quarter === 'Halftime') return 1800;

  const [minutes, seconds] = (metadata?.time_remaining || '').split(':');
  const quarterNumber = Number(quarter) || 0;

  return Math.max(
    0,
    15 * (4 - Math.min(quarterNumber, 4)) * 60
      + 60 * (parseInt(minutes, 10) || 0)
      + (parseInt(seconds, 10) || 0)
  );
};

const calculateLiveProjection = (
  livePoints: number,
  originalProjection: number,
  secondsRemaining: number,
  isDefense: boolean
): number => {
  const gameMinutes = 60;
  const remainingFraction = secondsRemaining / (60 * gameMinutes);
  const elapsedMinutes = gameMinutes - secondsRemaining / 60;
  const pace = livePoints
    + (livePoints / (elapsedMinutes || 1))
      * (secondsRemaining / gameMinutes)
      * remainingFraction;

  let low = 0.20 * remainingFraction * pace;
  let middle = (0.35 + 0.65 * (1 - remainingFraction)) * pace;
  let high = 0.45 * remainingFraction * pace;

  if (isDefense) {
    low = 0.05 * remainingFraction * pace;
    middle = (0.10 + 0.15 * (1 - remainingFraction)) * pace;
    high = 0.15 * remainingFraction * pace;
  }

  const pacedFloor = Math.max(low + middle + high, livePoints);
  const baseline = remainingFraction >= 1
    ? originalProjection
    : Math.max(originalProjection, livePoints);

  if (remainingFraction <= 0 && livePoints < 0) return livePoints;
  return baseline + (1 - remainingFraction) * (pacedFloor - baseline);
};

const calculatePlayerVariance = (
  liveProjection: number,
  position: string,
  secondsRemaining: number
): number => {
  const remainingFraction = secondsRemaining / 3600;
  const [lowFactor, highFactor] = POSITION_RANGES[position] ?? [0.8, 1.2];
  const low = liveProjection * lowFactor;
  const high = liveProjection * highFactor;
  const variance = ((liveProjection - low) ** 2 + (high - liveProjection) ** 2) / 2;

  return Math.abs(variance * remainingFraction);
};

const hashSeed = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const seededRandom = (initialSeed: number) => {
  let seed = initialSeed;
  return () => {
    seed += 0x6D2B79F5;
    let value = seed;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
};

const addAboveMedianProbabilities = (
  results: MatchupResult[],
  seedValue: string,
  simulations = 20000
): MatchupResult[] => {
  if (!results.length) return results;

  const topTeamCount = Math.floor(results.length / 2);
  const topFinishes = Array(results.length).fill(0) as number[];

  if (results.every(result => result.starters_standard_deviation === 0)) {
    const winningIndexes = new Set(
      results
        .map((result, index) => ({
          index,
          score: result.starters_projected_total,
          rosterId: result.roster_id
        }))
        .sort((a, b) => b.score - a.score || a.rosterId - b.rosterId)
        .slice(0, topTeamCount)
        .map(result => result.index)
    );

    return results.map((result, index) => ({
      ...result,
      above_median_probability: winningIndexes.has(index) ? 1 : 0
    }));
  }

  const random = seededRandom(hashSeed(seedValue));
  const scores = Array(results.length)
    .fill(null)
    .map((_, index) => ({ index, score: 0 }));

  for (let simulation = 0; simulation < simulations; simulation++) {
    for (let index = 0; index < results.length; index++) {
      let standardNormal = 0;
      if (results[index].starters_standard_deviation > 0) {
        const u = Math.max(random(), Number.EPSILON);
        const v = random();
        standardNormal = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      }

      scores[index] = {
        index,
        score: results[index].starters_projected_total
          + results[index].starters_standard_deviation * standardNormal
          + random() * 1e-9
      };
    }

    scores.sort((a, b) => b.score - a.score);
    for (let place = 0; place < topTeamCount; place++) {
      topFinishes[scores[place].index]++;
    }
  }

  return results.map((result, index) => ({
    ...result,
    above_median_probability: topFinishes[index] / simulations
  }));
};

export const useSleeper = () => {
  const { callGraphQL } = useGraphQL<any>();

  const getLeagueInfo = async (leagueId: string): Promise<LeagueInfo> => {
    return fetchJson<LeagueInfo>(`${BASE_URL}/league/${leagueId}`, 'No league data returned');
  };

  const getMatchups = async (leagueId: string, week: number, includeSubs = false): Promise<Matchup[]> => {
    const matchups = await fetchJson<Matchup[]>(
      `${BASE_URL}/league/${leagueId}/matchups/${week}`,
      'No matchup data returned'
    );
    if (!includeSubs) return matchups;

    const rawMatchups = await callGraphQL(`
        query get_matchup_autosubs {
          matchup_legs_raw(league_id: "${leagueId}", round: ${week}) {
            roster_id
            subs
          }
        }
      `).catch(() => null);
    const subsByRoster = new Map<number, Record<string, string>>();
    for (const matchup of rawMatchups?.matchup_legs_raw ?? []) {
      if (matchup.roster_id !== undefined && matchup.subs) {
        subsByRoster.set(Number(matchup.roster_id), matchup.subs);
      }
    }

    return matchups.map(matchup => ({
      ...matchup,
      subs: subsByRoster.get(matchup.roster_id)
    }));
  };

  const getRosters = async (leagueId: string): Promise<Roster[]> => {
    return fetchJson<Roster[]>(`${BASE_URL}/league/${leagueId}/rosters`, 'No roster data returned');
  };

  const getUsers = async (leagueId: string): Promise<User[]> => {
    return fetchJson<User[]>(`${BASE_URL}/league/${leagueId}/users`, 'No user data returned');
  };

  const getNFLState = async (): Promise<NFLSeasonInfo> => {
    return fetchJson<NFLSeasonInfo>(`${BASE_URL}/state/nfl`, 'No NFL state returned');
  };

  const getDraftPicks = async (draftId: string): Promise<DraftPick[]> => {
    return fetchJson<DraftPick[]>(`${BASE_URL}/draft/${draftId}/picks`, 'No draft picks returned');
  };

  const getTransactions = async (leagueId: string, week: number): Promise<SleeperTransaction[]> => {
    return fetchJson<SleeperTransaction[]>(
      `${BASE_URL}/league/${leagueId}/transactions/${week}`,
      'No transactions returned'
    );
  };

  const getWinnersBracket = async (leagueId: string): Promise<SleeperBracketMatchup[]> => {
    return fetchJson<SleeperBracketMatchup[]>(
      `${BASE_URL}/league/${leagueId}/winners_bracket`,
      'No winners bracket data returned'
    );
  };

  const getLosersBracket = async (leagueId: string): Promise<SleeperBracketMatchup[]> => {
    return fetchJson<SleeperBracketMatchup[]>(
      `${BASE_URL}/league/${leagueId}/losers_bracket`,
      'No losers bracket data returned'
    );
  };

  const getNFLPlayers = async (): Promise<Record<string, NFLPlayer>> => {
    if (!nflPlayersPromise) {
      nflPlayersPromise = fetchJson<Record<string, NFLPlayer>>(
        `${BASE_URL}/players/nfl`,
        'Unable to load NFL players'
      );
    }

    return nflPlayersPromise;
  };

  const getNFLPlayerPositions = async (): Promise<Record<string, string>> => {
    const players = await getNFLPlayers();
    return Object.fromEntries(
      Object.entries(players).map(([playerId, player]) => [
        playerId,
        player.position || player.fantasy_positions?.[0] || ''
      ])
    );
  };

  const getPlayerStats = async (
    year: string,
    week: number,
    playerIds: string[]
  ): Promise<{ projections: PlayerStats[]; live: PlayerStats[] }> => {
    const uniquePlayerIds = [...new Set(playerIds)];
    const formattedPlayerIds = uniquePlayerIds.map(id => `"${id}"`).join(', ');
    const query = `
      query get_player_score_and_projections_batch {
        projections: stats_for_players_in_week(
          sport: "nfl",
          season: "${year}",
          category: "proj",
          season_type: "regular",
          week: ${week},
          player_ids: [${formattedPlayerIds}]
        ) {
          game_id opponent player_id stats team week season
        }

        live: stats_for_players_in_week(
          sport: "nfl",
          season: "${year}",
          category: "stat",
          season_type: "regular",
          week: ${week},
          player_ids: [${formattedPlayerIds}]
        ) {
          game_id opponent player_id stats team week season
        }
      }
    `;
    const result = await callGraphQL(query);
    return {
      projections: result?.projections ?? [],
      live: result?.live ?? []
    };
  };

  const getAllProjections = async (
    year: string,
    week: number,
    matchups: Matchup[]
  ): Promise<{ projections: PlayerStats[]; live: PlayerStats[] }> => {
    return getPlayerStats(year, week, matchups.flatMap(matchup => [
      ...matchup.starters,
      ...Object.values(matchup.subs ?? {})
    ]));
  };

  const getAllGames = async (year: string, week: number): Promise<Game[]> => {
    const query = `query batch_scores {
      nfl__game: scores(
        sport: "nfl",
        season_type: "regular",
        season: "${year}",
        week: ${week}
      ) {
        date game_id metadata season season_type sport status week start_time
      }
    }`;
    const result = await callGraphQL(query);
    return result?.nfl__game ?? [];
  };

  const calculateMatchupProjections = async (
    season: string,
    week: number,
    matchups: Matchup[],
    playersById: Record<string, NFLPlayer>,
    isHistoricalWeek = false,
    isFutureWeek = false
  ): Promise<MatchupResult[]> => {
    const [games, stats] = await Promise.all([
      getAllGames(season, week),
      getAllProjections(season, week, matchups)
    ]);
    const weekHasStarted = games.some(game => Boolean(
      game?.metadata?.has_started
        || game?.metadata?.is_in_progress
        || isGameFinal(game)
        || (game?.start_time && Number(game.start_time) <= Date.now())
    ));
    const suppressActualScores = !isHistoricalWeek
      && (isFutureWeek || (games.length > 0 && !weekHasStarted));

    const gamesById = new Map<string, Game>();
    for (const game of games) {
      if (game?.game_id) gamesById.set(String(game.game_id), game);
    }

    const projectionsByPlayer = new Map<string, PlayerStats>();
    for (const projection of stats.projections) {
      if (projection?.player_id) projectionsByPlayer.set(String(projection.player_id), projection);
    }

    const liveByPlayer = new Map<string, PlayerStats>();
    for (const live of stats.live) {
      if (!suppressActualScores && live?.player_id) liveByPlayer.set(String(live.player_id), live);
    }

    const allGamesFinal = games.length > 0 && games.every(isGameFinal);
    const scoresAreFinal = !suppressActualScores && (isHistoricalWeek || allGamesFinal);

    const results = matchups.map(matchup => {
      const effectiveStarterIds = matchup.starters.map(playerId => {
        const substituteId = matchup.subs?.[playerId];
        const player = playersById[playerId];
        const status = player?.status?.toLowerCase();
        const injuryStatus = player?.injury_status?.toLowerCase();
        const confirmedInactive = status === 'inactive'
          || ['out', 'ir', 'pup', 'sus', 'suspended', 'na'].includes(injuryStatus ?? '');

        return !isHistoricalWeek && substituteId && confirmedInactive
          ? substituteId
          : playerId;
      });

      const starters: StarterBreakdown[] = effectiveStarterIds.map((playerId, starterIndex) => {
        const player = playersById[playerId];
        const live = liveByPlayer.get(playerId);
        const projection = projectionsByPlayer.get(playerId);
        const isDefense = /^[a-zA-Z]+$/.test(String(playerId));
        const position = isDefense
          ? 'DEF'
          : (player?.position || player?.fantasy_positions?.[0] || '');
        const officialPlayerPoints = suppressActualScores
          ? undefined
          : getMatchupPlayerPoints(matchup, playerId, starterIndex);
        const baseLivePoints = suppressActualScores
          ? 0
          : officialPlayerPoints ?? Number(live?.stats?.pts_half_ppr ?? 0);
        const qbTackleBonus = !suppressActualScores
          && matchup.custom_points == null
          && position === 'QB'
          ? Number(live?.stats?.idp_tkl ?? 0) * QB_TACKLE_POINTS
          : 0;
        const livePoints = baseLivePoints + qbTackleBonus;
        const projectedPoints = Number(projection?.stats?.pts_half_ppr ?? 0);
        const team = live?.team || projection?.team || player?.team
          || (/^[a-zA-Z]+$/.test(String(playerId)) ? String(playerId).toUpperCase() : undefined);
        const game = gamesById.get(live?.game_id || projection?.game_id || '')
          ?? (team
            ? games.find(candidate => (
                candidate.metadata?.home_team === team
                  || candidate.metadata?.away_team === team
              ))
            : undefined);
        const playerGameIsFinal = !suppressActualScores && isGameFinal(game);
        const gameHasStarted = !suppressActualScores && Boolean(
          game?.metadata?.has_started
            || game?.metadata?.is_in_progress
            || (game?.start_time && Number(game.start_time) <= Date.now())
        );
        const gameState: StarterBreakdown['game_state'] = playerGameIsFinal || scoresAreFinal
          ? 'final'
          : gameHasStarted ? 'live' : 'upcoming';
        const secondsRemaining = getSecondsRemaining(game);
        const baseDynamicProjection = playerGameIsFinal || scoresAreFinal
          ? baseLivePoints
          : calculateLiveProjection(baseLivePoints, projectedPoints, secondsRemaining, isDefense);
        const dynamicProjection = baseDynamicProjection + qbTackleBonus;
        const opponent = live?.opponent || projection?.opponent
          || (game?.metadata && team
            ? game.metadata.home_team === team
              ? game.metadata.away_team
              : game.metadata.home_team
            : undefined);

        return {
          player_id: String(playerId),
          team,
          opponent,
          game_id: live?.game_id || projection?.game_id || game?.game_id,
          game_start_time: game?.start_time ? Number(game.start_time) : undefined,
          position,
          game_state: gameState,
          seconds_remaining: secondsRemaining,
          missingStats: !live && !projection,
          live_points: livePoints,
          projected_points: dynamicProjection,
          custom_bonus_points: qbTackleBonus,
          variance: playerGameIsFinal || scoresAreFinal
            ? 0
            : calculatePlayerVariance(dynamicProjection, position, secondsRemaining)
        } as StarterBreakdown;
      });

      const calculatedLiveTotal = starters.reduce((sum, starter) => sum + starter.live_points, 0);
      const effectiveActualTotal = suppressActualScores ? 0 : effectiveStarterIds.reduce((sum, playerId, starterIndex) => {
        const points = getMatchupPlayerPoints(matchup, playerId, starterIndex);
        const starter = starters[starterIndex];
        const bonus = starter?.custom_bonus_points ?? 0;
        const basePoints = points ?? (starter?.live_points ?? 0) - bonus;
        return sum + basePoints + bonus;
      }, 0);
      const teamQBTackleBonus = starters.reduce((sum, starter) => (
        sum + (starter.custom_bonus_points ?? 0)
      ), 0);
      const officialScore = Number(matchup.points ?? calculatedLiveTotal);
      const liveScore = matchup.custom_points != null ? officialScore : effectiveActualTotal;
      const finalScore = suppressActualScores
        ? 0
        : scoresAreFinal ? officialScore + teamQBTackleBonus : liveScore;
      const startersLiveTotal = finalScore;
      const startersProjectedTotal = scoresAreFinal
        ? finalScore
        : starters.reduce((sum, starter) => sum + starter.projected_points, 0);
      const startersVariance = scoresAreFinal
        ? 0
        : starters.reduce((sum, starter) => sum + starter.variance, 0);

      return {
        matchup_id: matchup.matchup_id,
        roster_id: matchup.roster_id,
        starters,
        starters_live_total: startersLiveTotal,
        starters_projected_total: startersProjectedTotal,
        starters_variance: startersVariance,
        starters_standard_deviation: Math.sqrt(startersVariance),
        above_median_probability: 0,
        points: finalScore
      } as MatchupResult;
    });

    const seed = `${season}-${week}-${results.map(result =>
      `${result.roster_id}:${result.starters_projected_total.toFixed(4)}:${result.starters_variance.toFixed(4)}`
    ).join('|')}`;

    return addAboveMedianProbabilities(results, seed);
  };

  return {
    getLeagueInfo,
    getMatchups,
    getUsers,
    getRosters,
    getNFLState,
    getDraftPicks,
    getTransactions,
    getWinnersBracket,
    getLosersBracket,
    getNFLPlayers,
    getNFLPlayerPositions,
    getPlayerStats,
    getAllProjections,
    getAllGames,
    calculateMatchupProjections
  };
};
