export interface User {
    user_id: string; // Unique identifier for the user
    username: string; // Username of the user
    display_name: string; // Display name of the user
    avatar?: string; // Avatar hash or URL (optional)
    metadata?: Record<string, string>; // Additional user-specific metadata
  }

export interface NFLPlayer {
  player_id: string;
  position?: string;
  fantasy_positions?: string[];
  full_name?: string;
  first_name?: string;
  last_name?: string;
  team?: string;
  status?: string;
  injury_status?: string | null;
  active?: boolean;
}
  

  export interface Matchup {
    matchup_id: number; // Unique identifier for the matchup
    roster_id: number; // Roster ID participating in the matchup
    points: number; // Total points scored by the roster for the week
    starters: string[]; // Array of player IDs in the starting lineup
    starters_points?: number[]; // Scores corresponding to the ordered starters
    players: string[]; // Array of all player IDs in the roster
    players_points?: Record<string, number>; // Week-specific score keyed by player ID
    custom_points?: number; // Custom points if any (optional)
    subs?: Record<string, string>; // AutoSub mapping: starter player ID -> substitute player ID
  }
  

  export interface Roster {
    roster_id: number; // Unique identifier for the roster
    owner_id: string; // User ID of the roster's owner
    players: string[]; // Array of player IDs in the roster
    starters: string[]; // Array of player IDs in the starting lineup
    settings?: {
      wins?: number;
      losses?: number;
      ties?: number;
      fpts?: number; // Total points scored
      fpts_against?: number; // Points scored against
      [key: string]: any; // Other custom settings
    };
    metadata?: Record<string, string>; // Additional roster-specific metadata
  }

  export interface LeagueInfo {
    league_id: string; // Unique identifier for the league
    draft_id?: string;
    name: string; // Name of the league
    season: string; // The year of the season
    season_type: string; // Type of the season (e.g., "regular")
    status: string; // League status (e.g., "active", "completed")
    total_rosters: number; // Total number of rosters in the league
    settings?: {
      last_scored_leg?: number;
      leg?: number;
      trade_deadline?: number;
      [key: string]: any;
    };
    metadata?: Record<string, string>; // Additional league-specific metadata
    scoring_settings?: {
      pass_td?: number; // Points for passing touchdowns
      rush_yd?: number; // Points for rushing yards
      rec_yd?: number; // Points for receiving yards
      [key: string]: any; // Other scoring settings
    };
  }
  

  export interface NFLSeasonInfo {
    week: number;               // The current week of the season
    season_type: 'pre' | 'regular' | 'post'; // The type of season (preseason, regular season, postseason)
    season_start_date: string;  // The start date of the current season (ISO format)
    season: string;             // The current season year (e.g., "2020")
    previous_season: string;    // The previous season year (e.g., "2019")
    leg: number;                // The week of the regular season
    league_season: string;      // The active season for leagues (e.g., "2021")
    league_create_season: string; // The season in which the league was created (flips in December)
    display_week: number;      // The week to display in the UI (may differ from the current week)
  }
  
  
 export  interface MatchupResult {
  matchup_id: number;
  roster_id: number;
  starters: StarterBreakdown[];
  starters_live_total: number;
  starters_projected_total: number;
  starters_variance: number;
  starters_standard_deviation: number;
  above_median_probability: number;
  points?: number;
}


export interface StarterBreakdown {
  player_id: string;
  team?: string;
  opponent?: string;
  game_id?: string;
  game_start_time?: number;
  position?: string;
  game_state: 'upcoming' | 'live' | 'final';
  seconds_remaining: number;
  live_points: number;
  projected_points: number;
  custom_bonus_points?: number;
  variance: number;
}

export interface DraftPick {
  player_id: string;
  round: number;
  pick_no: number;
  draft_slot: number;
  roster_id: number;
  is_keeper?: boolean | null;
  metadata?: Record<string, string>;
}

export interface SleeperTransaction {
  transaction_id: string;
  type: string;
  status: string;
  created: number;
  roster_ids: number[];
  adds?: Record<string, number> | null;
  drops?: Record<string, number> | null;
}

export type SleeperBracketSlot = number | { w?: number; l?: number } | null;

export interface SleeperBracketMatchup {
  r: number;
  m: number;
  t1: SleeperBracketSlot;
  t2: SleeperBracketSlot;
  t1_from?: SleeperBracketSlot;
  t2_from?: SleeperBracketSlot;
  w?: number;
  l?: number;
  p?: number;
}
