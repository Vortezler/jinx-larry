import type { Award, MatchView } from '../shared/view.ts';
import { clear, el, listNames, setText } from './dom.ts';
import { larry, scoreboard, seatName, setMood, type Ctx, type Screen } from './common.ts';

/** Final standings and the awards. */
export function createResults(ctx: Ctx): Screen {
  const mascot = larry('smug', 'large');
  const title = el('h1', { class: 'headline', id: 'results-title' });
  const sub = el('p', { class: 'lead' });
  const awards = el('ul', { class: 'awards', 'aria-label': 'Awards' });
  const board = el('div', { class: 'round-board' });
  const back = el('button', { class: 'button primary', type: 'button' }, 'Back to lobby');
  back.addEventListener('click', () => ctx.conn.leave());
  const root = el('section', { class: 'screen results', 'aria-labelledby': 'results-title' }, mascot, title, sub, awards, board, back);
  let done = false;

  function award(label: string, detail: string, value: Award | null, match: MatchView, unit: string): HTMLElement | null {
    if (!value) return null;
    return el('li', { class: 'award' },
      el('span', { class: 'award-name' }, label),
      el('span', { class: 'award-who' }, listNames(value.seats.map(seat => seatName(match, seat)))),
      el('span', { class: 'award-detail' }, `${detail}: ${value.value} ${value.value === 1 ? unit.replace(/s$/, '') : unit}`));
  }

  return {
    el: root,
    update(_view, match: MatchView | null) {
      if (!match?.final || !match.scores || done) return;
      done = true;
      const { winners, awards: given } = match.final;
      const names = winners.map(seat => seatName(match, seat));
      const iWon = match.you !== null && winners.includes(match.you);
      setText(title, winners.length > 1 ? `${listNames(names)} tie!` : `${names[0]} wins!`);
      setText(sub, iWon ? (winners.length > 1 ? 'You share the win.' : 'That is you. Larry is furious.') : 'Better luck next match.');
      setMood(mascot, iWon ? 'shocked' : 'smug');
      clear(awards);
      for (const item of [
        award('Best Larry', 'Points as Larry', given.best_larry, match, 'points'),
        award('Jinx Magnet', 'Times jinxed', given.jinx_magnet, match, 'times'),
        award('Lone Wolf', 'Answers nobody else gave', given.lone_wolf, match, 'times'),
      ]) if (item) awards.appendChild(item);
      clear(board);
      board.appendChild(scoreboard(match.scores, match, undefined, winners));
      ctx.sound.win();
    },
  };
}
