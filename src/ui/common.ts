import larrySvg from '../larry.svg?raw';
import type { Sound } from '../audio.ts';
import type { Connection } from '../net/types.ts';
import { TIER_LABEL } from '../shared/constants.ts';
import type { JinxView, MatchView, PlayerView, ScoreRow } from '../shared/view.ts';
import { append, el, setText } from './dom.ts';

export interface Ctx {
  conn: Connection;
  sound: Sound;
  /** Server time in epoch milliseconds, corrected for the clock difference. */
  now(): number;
  reducedMotion(): boolean;
}

export interface Screen {
  el: HTMLElement;
  update(view: JinxView, match: MatchView | null): void;
  /** Called about ten times a second with the time left in the phase. */
  tick?(remainingMs: number): void;
  destroy?(): void;
}

export type Mood = 'neutral' | 'smug' | 'shocked';

const parsed = new DOMParser().parseFromString(larrySvg, 'image/svg+xml').documentElement;

/** Larry the blob. Mood changes the face; he is decoration, never a source of information. */
export function larry(mood: Mood = 'neutral', size = 'medium'): HTMLElement {
  const holder = el('div', { class: `larry larry-${size}`, 'data-mood': mood, 'aria-hidden': 'true' });
  holder.appendChild(document.importNode(parsed, true));
  return holder;
}

export function setMood(holder: HTMLElement, mood: Mood): void {
  if (holder.dataset.mood !== mood) holder.dataset.mood = mood;
}

export function tierPill(tier: keyof typeof TIER_LABEL): HTMLElement {
  return el('span', { class: `pill tier-${tier}` }, TIER_LABEL[tier]);
}

export function seatName(match: MatchView, seat: number | string | null): string {
  if (seat === null) return 'Someone';
  return match.players.find(player => player.seat === Number(seat))?.name ?? `Player ${seat}`;
}

export function you(match: MatchView): PlayerView | undefined {
  return match.players.find(player => player.seat === match.you);
}

/** Row of players with a status mark each. */
export function playerStrip(): { el: HTMLElement; update(match: MatchView, showStatus: boolean): void } {
  const list = el('ul', { class: 'strip', 'aria-label': 'Players' });
  return {
    el: list,
    update(match, showStatus) {
      const wanted = match.players.length;
      while (list.children.length > wanted) list.lastElementChild?.remove();
      match.players.forEach((player, index) => {
        let item = list.children[index] as HTMLElement | undefined;
        if (!item) {
          item = el('li', { class: 'chip' }, el('span', { class: 'chip-name' }), el('span', { class: 'chip-mark' }));
          list.appendChild(item);
        }
        const larryHere = match.larry_seat === player.seat;
        setText(item.firstElementChild as Element, player.name + (player.seat === match.you ? ' (you)' : ''));
        setText(item.lastElementChild as Element, !player.active ? 'left' : !showStatus ? '' : player.submitted ? 'locked in' : 'thinking');
        item.className = 'chip' + (player.submitted && showStatus ? ' done' : '') + (larryHere ? ' is-larry' : '') + (player.active ? '' : ' gone');
        item.dataset.seat = String(player.seat);
        if (larryHere) item.title = 'Larry';
        else item.removeAttribute('title');
      });
    },
  };
}

export function scoreboard(rows: ScoreRow[], match: MatchView, gains?: Record<number, number>, winners: number[] = []): HTMLElement {
  const sorted = [...rows].sort((a, b) => b.score - a.score || a.seat - b.seat);
  let rank = 0;
  let previous = Number.NaN;
  const table = el('ol', { class: 'board', 'aria-label': 'Scoreboard' });
  sorted.forEach((row, index) => {
    if (row.score !== previous) { rank = index + 1; previous = row.score; }
    const gain = gains?.[row.seat];
    append(table, el('li', { class: 'board-row' + (row.seat === match.you ? ' me' : '') + (winners.includes(row.seat) ? ' winner' : '') + (row.active ? '' : ' gone'), 'data-seat': row.seat },
      el('span', { class: 'rank' }, rank),
      el('span', { class: 'who' }, row.name + (row.seat === match.you ? ' (you)' : '') + (row.active ? '' : ' (left)')),
      el('span', { class: 'gain' }, gain ? `+${gain}` : ''),
      el('span', { class: 'points' }, row.score)));
  });
  return table;
}

/** Countdown bar. `urgent` is the last five seconds. */
export function timerBar(): { el: HTMLElement; set(remainingMs: number, totalMs: number): void } {
  const fill = el('div', { class: 'timer-fill' });
  const text = el('span', { class: 'timer-text' });
  const root = el('div', { class: 'timer', role: 'timer', 'aria-label': 'Time left' }, el('div', { class: 'timer-track' }, fill), text);
  return {
    el: root,
    set(remainingMs, totalMs) {
      const left = Math.max(0, remainingMs);
      const seconds = Math.ceil(left / 1000);
      fill.style.width = `${Math.max(0, Math.min(100, (left / Math.max(1, totalMs)) * 100))}%`;
      setText(text, `${seconds}s`);
      root.classList.toggle('urgent', seconds <= 5 && left > 0);
    },
  };
}
