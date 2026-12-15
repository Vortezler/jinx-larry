import type { MatchView } from '../shared/view.ts';
import { clear, el, listNames, setText } from './dom.ts';
import { larry, scoreboard, seatName, setMood, type Ctx, type Screen } from './common.ts';

/** Round summary and the scoreboard. In Mystery mode this is where Larry is revealed. */
export function createRoundEnd(_ctx: Ctx): Screen {
  const mascot = larry('smug', 'medium');
  const title = el('h1', { class: 'headline', id: 'round-title' });
  const whoLarry = el('p', { class: 'lead' });
  const list = el('ol', { class: 'summary', 'aria-label': 'Questions this round' });
  const board = el('div', { class: 'round-board' });
  const root = el('section', { class: 'screen round-end', 'aria-labelledby': 'round-title' },
    el('div', { class: 'question-head' }, mascot, el('div', {}, title, whoLarry)), list, board);
  let shownFor = '';

  return {
    el: root,
    update(_view, match: MatchView | null) {
      if (!match?.round_summary || !match.scores) return;
      const key = `${match.round}`;
      if (shownFor === key) return;
      shownFor = key;
      const summary = match.round_summary;
      setText(title, match.round >= match.rounds ? 'Last round done' : `Round ${match.round} done`);
      const name = seatName(match, summary.larry_seat);
      setText(whoLarry, match.mode === 'mystery' ? `Larry was ${summary.larry_seat === match.you ? 'you' : name}!` : `${summary.larry_seat === match.you ? 'You were' : name + ' was'} Larry.`);
      setMood(mascot, 'smug');
      clear(list);
      const gains: Record<number, number> = {};
      for (const question of summary.questions) {
        for (const [seat, points] of Object.entries(question.deltas)) gains[Number(seat)] = (gains[Number(seat)] ?? 0) + points;
        const text = question.voided ? 'Larry gave no answer. Void.'
          : question.groups.map(group => `${group.word} ×${group.count}${group.seats ? ' (' + listNames(group.seats.map(seat => seatName(match, seat))) + ')' : ''}`).join(' · ');
        list.appendChild(el('li', { class: 'summary-row' },
          el('span', { class: 'summary-prompt' }, question.prompt),
          el('span', { class: 'summary-answers' }, question.voided ? text : `Larry said “${question.larry_word}”. ${text}`)));
      }
      clear(board);
      board.appendChild(scoreboard(match.scores, match, gains));
    },
  };
}
