import type { Mode, Settings, Tier } from './constants.ts';

// The one JSON shape the server (game_private.jinx_view_for) sends each player, and
// that the offline mock reproduces. Fields that would leak a secret are simply
// absent or null for players who may not see them yet (see DECISIONS.md).

export type Phase = 'intro' | 'question' | 'reveal' | 'round_end' | 'finished';

export interface PlayerView {
  seat: number;
  name: string;
  active: boolean;
  connected: boolean;
  /** Only meaningful in the question and reveal phases. */
  submitted: boolean;
}

export interface ValidWord { word: string; also: string[] }

export interface QuestionView {
  id: string;
  prompt: string;
  tier: Tier;
  number: number;
  total: number;
  valid: ValidWord[];
}

export interface AnswerGroup {
  word: string;
  count: number;
  /** Your own answer is in this group. */
  you: boolean;
  /** Standard mode only. */
  seats?: number[];
  larry?: boolean;
}

export interface RevealView {
  number: number;
  voided: boolean;
  groups: AnswerGroup[];
  answered: boolean;
  my_delta: number;
  /** Standard mode, or Larry in Mystery mode. */
  larry_word?: string | null;
  /** Standard mode only: seat -> points. */
  deltas?: Record<string, number>;
}

export interface RoundSummaryQuestion {
  number: number;
  prompt: string;
  tier: Tier;
  voided: boolean;
  larry_word: string | null;
  groups: AnswerGroup[];
  deltas: Record<string, number>;
}

export interface RoundSummary {
  round: number;
  larry_seat: number;
  questions: RoundSummaryQuestion[];
}

export interface ScoreRow {
  seat: number;
  name: string;
  active: boolean;
  score: number;
  as_larry?: number;
  jinxed?: number;
  lone?: number;
}

export interface Award { seats: number[]; value: number }
export interface Awards { best_larry: Award | null; jinx_magnet: Award | null; lone_wolf: Award | null }

export interface MatchView {
  match_id: string;
  rev: number;
  phase: Phase;
  /** Epoch milliseconds on the server clock; null once finished. */
  phase_ends_at: number | null;
  round: number;
  rounds: number;
  qnum: number;
  qtotal: number;
  mode: Mode;
  seconds: number;
  restarts: number;
  you: number | null;
  larry_seat: number | null;
  me: {
    seat: number | null;
    role: 'larry' | 'player';
    submitted: boolean;
    answer: { typed: string; word: string } | null;
  };
  players: PlayerView[];
  question: QuestionView | null;
  reveal: RevealView | null;
  round_summary: RoundSummary | null;
  scores: ScoreRow[] | null;
  final: { winners: number[]; awards: Awards } | null;
}

export interface JinxView {
  lobby_id: string;
  lobby_status: 'waiting' | 'playing' | 'finished' | 'closed';
  host: boolean;
  /** Epoch milliseconds on the server clock when the view was built. */
  server_now: number;
  settings: Settings;
  match: MatchView | null;
  stale?: boolean;
}
