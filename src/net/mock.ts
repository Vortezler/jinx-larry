// Development-only stand-in for the Game Hub server so the screens can be built and
// tested without Supabase. It plays the same rules and produces the same view JSON
// as game_private.jinx_view_for, including what is hidden from whom. Not shipped:
// main.ts only imports it in development builds.
import bank from '../../data/questions.json';
import { DEFAULT_SETTINGS, MAX_PLAYERS, MIN_PLAYERS, SETTING_OPTIONS, TIMING, type Settings } from '../shared/constants.ts';
import { normalizeAnswer } from '../shared/normalize.ts';
import { scoreQuestion, type Scored } from '../shared/scoring.ts';
import { pickQuestions, tierPlan } from '../shared/select.ts';
import { spellingMap, type BankQuestion } from '../shared/bank.ts';
import type { AnswerGroup, Awards, JinxView, MatchView, Phase, PlayerView, RoundSummaryQuestion, ScoreRow } from '../shared/view.ts';
import type { Connection } from './types.ts';

const questions = bank as unknown as BankQuestion[];
const NAMES = ['You', 'Ann', 'Bo', 'Cy', 'Di', 'Ed'];

export interface MockOptions {
  players: number;
  /** Divides every timer so tests run fast. */
  speed: number;
  seed: number;
  autostart: boolean;
  settings: Partial<Settings>;
  /** Who is Larry in round one, for tests that need a known role. */
  larry: 'you' | 'other' | 'random';
  /** Bots that never answer, to exercise timeouts. */
  silent: boolean;
}

export function readMockOptions(search: string): MockOptions {
  const q = new URLSearchParams(search);
  const num = (key: string, fallback: number) => (q.has(key) && Number.isFinite(Number(q.get(key))) ? Number(q.get(key)) : fallback);
  const settings: Partial<Settings> = {};
  for (const key of ['rounds', 'questions', 'seconds'] as const) if (q.has(key)) settings[key] = num(key, DEFAULT_SETTINGS[key]);
  if (q.has('mode')) settings.mode = q.get('mode') as Settings['mode'];
  if (q.has('difficulty')) settings.difficulty = q.get('difficulty') as Settings['difficulty'];
  return {
    players: Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, num('players', 4))),
    speed: Math.max(1, num('speed', 1)),
    seed: num('seed', Math.floor(Math.random() * 1e9)),
    autostart: q.has('autostart'),
    settings,
    larry: q.get('larry') === 'you' ? 'you' : q.get('larry') === 'other' ? 'other' : 'random',
    silent: q.has('silent'),
  };
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Seat {
  seat: number;
  name: string;
  active: boolean;
  score: number; asLarry: number; jinxed: number; lone: number;
  rScore: number; rLarry: number; rJinxed: number; rLone: number;
}

interface Result {
  round: number; qidx: number; question: BankQuestion; larry: number;
  answers: Record<number, string>; scored: Scored;
}

export class MockConnection implements Connection {
  readonly mode = 'mock' as const;
  readonly name = 'You';
  private listeners: ((view: JinxView) => void)[] = [];
  private endedListeners: ((message: string) => void)[] = [];
  private random: () => number;
  private settings: Settings;
  private phase: Phase | null = null;
  private rev = 0;
  private round = 1;
  private qidx = 1;
  private larry = 0;
  private prevLarry = 0;
  private roundQs: BankQuestion[] = [];
  private used = new Set<string>();
  private endsAt = 0;
  private seats: Seat[] = [];
  private subs = new Map<number, { typed: string; word: string }>();
  private results: Result[] = [];
  private winners: number[] = [];
  private awards: Awards | null = null;
  private matchId = crypto.randomUUID();
  private restarts = 0;
  private timers: number[] = [];
  private lastPush = 0;

  constructor(private options: MockOptions) {
    this.random = seeded(options.seed);
    this.settings = { ...DEFAULT_SETTINGS, ...options.settings };
    this.seats = Array.from({ length: options.players }, (_, index) => this.newSeat(index + 1));
    setInterval(() => this.tick(), 100);
    // Lets browser tests answer quickly. Development builds only: this file is never shipped.
    (window as unknown as { __jinxMock: MockConnection }).__jinxMock = this;
    if (options.autostart) queueMicrotask(() => void this.start());
  }

  /** Every spelling the current question accepts. */
  validWords(): string[] {
    const question = this.roundQs[this.qidx - 1];
    return question ? question.answers.flatMap(answer => [answer.word, ...answer.also]) : [];
  }

  private newSeat(seat: number): Seat {
    return { seat, name: NAMES[seat - 1], active: true, score: 0, asLarry: 0, jinxed: 0, lone: 0, rScore: 0, rLarry: 0, rJinxed: 0, rLone: 0 };
  }

  private now = () => Date.now();
  private secs = (seconds: number) => (seconds * 1000) / this.options.speed;

  onView(listener: (view: JinxView) => void) {
    this.listeners.push(listener);
    listener(this.view());
  }
  onEnded(listener: (message: string) => void) { this.endedListeners.push(listener); }

  async configure(next: Partial<Settings>) {
    if (this.phase) throw new Error('Settings lock when the match starts.');
    for (const [key, value] of Object.entries(next)) {
      const allowed = (SETTING_OPTIONS as Record<string, readonly unknown[]>)[key];
      if (!allowed?.includes(value)) throw new Error('Unknown setting.');
      (this.settings as unknown as Record<string, unknown>)[key] = value;
    }
    this.push();
  }

  async start() {
    if (this.phase) return;
    this.matchId = crypto.randomUUID();
    this.startRound();
    this.push();
  }

  leave() {
    for (const listener of this.endedListeners) listener('You left the match.');
  }

  async submit(answer: string) {
    if (this.phase !== 'question') throw new Error('The question moved on before your answer.');
    if (this.subs.has(1)) throw new Error('Your answer is already locked in.');
    const word = normalizeAnswer(answer);
    if (!word) throw new Error('Type one word.');
    const canonical = spellingMap(this.roundQs[this.qidx - 1]).get(word);
    if (!canonical) throw new Error('That is not a valid answer.');
    this.subs.set(1, { typed: word, word: canonical });
    this.afterSubmit();
    this.push();
  }

  private afterSubmit() {
    if (this.seats.filter(seat => seat.active).every(seat => this.subs.has(seat.seat))) this.reveal();
  }

  // --- rules (mirrors the SQL) ---------------------------------------------

  private startRound() {
    const eligible = this.seats.filter(seat => seat.active && seat.seat !== this.prevLarry);
    const pool = eligible.length ? eligible : this.seats.filter(seat => seat.active);
    const others = pool.filter(seat => seat.seat !== 1);
    this.larry = this.round === 1 && this.options.larry === 'you' ? 1
      : this.round === 1 && this.options.larry === 'other' ? others[Math.floor(this.random() * others.length)].seat
      : pool[Math.floor(this.random() * pool.length)].seat;
    this.roundQs = pickQuestions(questions, this.used, tierPlan(this.settings.difficulty, this.settings.questions, this.random), this.random);
    for (const item of this.roundQs) this.used.add(item.id);
    this.results = [];
    this.subs.clear();
    for (const seat of this.seats) seat.rScore = seat.rLarry = seat.rJinxed = seat.rLone = 0;
    this.qidx = 1;
    this.setPhase('intro', TIMING.intro);
  }

  private setPhase(phase: Phase, seconds: number | null) {
    this.phase = phase;
    this.rev++;
    this.endsAt = seconds === null ? 0 : this.now() + this.secs(seconds);
    if (phase === 'question') this.scheduleBots();
  }

  private scheduleBots() {
    for (const id of this.timers.splice(0)) clearTimeout(id);
    if (this.options.silent) return;
    const question = this.roundQs[this.qidx - 1];
    const words = question.answers.map(answer => answer.word);
    for (const seat of this.seats) {
      if (seat.seat === 1 || !seat.active) continue;
      const delay = this.secs(this.settings.seconds) * (0.12 + this.random() * 0.6);
      this.timers.push(window.setTimeout(() => {
        if (this.phase !== 'question' || this.subs.has(seat.seat)) return;
        const popular = this.random() < 0.5;
        const index = popular ? Math.floor(words.length * this.random() ** 2) : Math.floor(words.length * this.random());
        this.subs.set(seat.seat, { typed: words[index], word: words[index] });
        this.afterSubmit();
        this.push();
      }, delay));
    }
  }

  private reveal() {
    const question = this.roundQs[this.qidx - 1];
    const answers: Record<number, string> = {};
    for (const [seat, sub] of this.subs) answers[seat] = sub.word;
    const scored = scoreQuestion(question.tier, this.settings.mode === 'mystery', this.larry, answers);
    this.results.push({ round: this.round, qidx: this.qidx, question, larry: this.larry, answers, scored });
    for (const seat of this.seats) {
      seat.rScore += scored.deltas[seat.seat] ?? 0;
      if (seat.seat === this.larry) seat.rLarry += scored.deltas[seat.seat] ?? 0;
      if (scored.jinxed.includes(seat.seat)) seat.rJinxed++;
      if (scored.lone.includes(seat.seat)) seat.rLone++;
    }
    this.setPhase('reveal', TIMING.reveal);
  }

  private commit() {
    for (const seat of this.seats) {
      seat.score += seat.rScore; seat.asLarry += seat.rLarry; seat.jinxed += seat.rJinxed; seat.lone += seat.rLone;
      seat.rScore = seat.rLarry = seat.rJinxed = seat.rLone = 0;
    }
  }

  private finish() {
    this.commit();
    const best = Math.max(...this.seats.map(seat => seat.score));
    this.winners = this.seats.filter(seat => seat.score === best).map(seat => seat.seat);
    const award = (key: 'asLarry' | 'jinxed' | 'lone') => {
      const top = Math.max(...this.seats.map(seat => seat[key]));
      return top > 0 ? { seats: this.seats.filter(seat => seat[key] === top).map(seat => seat.seat), value: top } : null;
    };
    this.awards = { best_larry: award('asLarry'), jinx_magnet: award('jinxed'), lone_wolf: award('lone') };
    this.setPhase('finished', null);
  }

  private tick() {
    if (!this.phase || this.phase === 'finished') return;
    if (this.phase === 'question' && this.now() >= this.endsAt) this.reveal();
    else if (this.phase !== 'question' && this.now() >= this.endsAt) {
      if (this.phase === 'intro') this.setPhase('question', this.settings.seconds);
      else if (this.phase === 'reveal') {
        if (this.qidx < this.settings.questions) { this.qidx++; this.subs.clear(); this.setPhase('question', this.settings.seconds); }
        else { this.commit(); this.setPhase('round_end', TIMING.roundEnd); }
      } else if (this.round >= this.settings.rounds) this.finish();
      else { this.round++; this.prevLarry = this.larry; this.startRound(); }
      this.push();
    }
    if (this.now() - this.lastPush >= 1000 / this.options.speed) this.push();
  }

  private push() {
    this.lastPush = this.now();
    for (const listener of this.listeners) listener(this.view());
  }

  // --- views (mirrors jinx_view_for) -----------------------------------------

  private groups(answers: Record<number, string>, larryWord: string | null, names: boolean): AnswerGroup[] {
    const byWord = new Map<string, number[]>();
    for (const [seat, word] of Object.entries(answers)) byWord.set(word, [...(byWord.get(word) ?? []), Number(seat)]);
    return [...byWord.entries()]
      .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
      .map(([word, seats]) => ({
        word, count: seats.length, you: seats.includes(1),
        ...(names ? { seats: seats.sort((a, b) => a - b), larry: word === larryWord } : {}),
      }));
  }

  view(): JinxView {
    const base: JinxView = {
      lobby_id: 'mock', lobby_status: this.phase === 'finished' ? 'finished' : this.phase ? 'playing' : 'waiting',
      host: true, server_now: this.now(), settings: { ...this.settings }, match: null,
    };
    if (!this.phase) return base;
    const phase = this.phase;
    const mystery = this.settings.mode === 'mystery';
    const you = 1;
    const isLarry = this.larry === you;
    const showLarry = phase !== 'finished' && (!mystery || isLarry || phase === 'round_end');
    const live = phase === 'question' || phase === 'reveal';
    const question = this.roundQs[this.qidx - 1];
    const players: PlayerView[] = this.seats.map(seat => ({
      seat: seat.seat, name: seat.name, active: seat.active, connected: seat.active,
      submitted: live && this.subs.has(seat.seat),
    }));
    const mine = this.subs.get(you);
    const match: MatchView = {
      match_id: this.matchId, rev: this.rev, phase, phase_ends_at: phase === 'finished' ? null : this.endsAt,
      round: this.round, rounds: this.settings.rounds, qnum: this.qidx, qtotal: this.settings.questions,
      mode: this.settings.mode, seconds: this.settings.seconds, restarts: this.restarts, you,
      larry_seat: showLarry ? this.larry : null,
      me: { seat: you, role: isLarry ? 'larry' : 'player', submitted: live && !!mine, answer: live && mine ? mine : null },
      players, question: null, reveal: null, round_summary: null, scores: null, final: null,
    };
    if (live) {
      match.question = {
        id: question.id, prompt: question.prompt, tier: question.tier, number: this.qidx, total: this.settings.questions,
        valid: question.answers.map(answer => ({ word: answer.word, also: answer.also })).sort((a, b) => (a.word < b.word ? -1 : 1)),
      };
    }
    if (phase === 'reveal') {
      const result = this.results[this.results.length - 1];
      match.reveal = {
        number: this.qidx, voided: result.scored.void,
        groups: this.groups(result.answers, result.scored.larryWord, !mystery),
        answered: you in result.answers, my_delta: result.scored.deltas[you] ?? 0,
        ...(!mystery ? { larry_word: result.scored.larryWord, deltas: Object.fromEntries(Object.entries(result.scored.deltas)) }
          : isLarry ? { larry_word: result.scored.larryWord } : {}),
      };
    }
    if (phase === 'round_end') {
      const summary: RoundSummaryQuestion[] = this.results.map(result => ({
        number: result.qidx, prompt: result.question.prompt, tier: result.question.tier, voided: result.scored.void,
        larry_word: result.scored.larryWord, groups: this.groups(result.answers, result.scored.larryWord, true),
        deltas: Object.fromEntries(Object.entries(result.scored.deltas)),
      }));
      match.round_summary = { round: this.round, larry_seat: this.larry, questions: summary };
    }
    if (!mystery || phase === 'round_end' || phase === 'finished') {
      const pending = phase === 'intro' || phase === 'question' || phase === 'reveal';
      match.scores = this.seats.map((seat): ScoreRow => ({
        seat: seat.seat, name: seat.name, active: seat.active, score: seat.score + (pending ? seat.rScore : 0),
        ...(phase === 'finished' ? { as_larry: seat.asLarry, jinxed: seat.jinxed, lone: seat.lone } : {}),
      }));
    }
    if (phase === 'finished' && this.awards) match.final = { winners: this.winners, awards: this.awards };
    return { ...base, match };
  }
}

