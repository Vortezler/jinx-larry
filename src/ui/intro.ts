import type { MatchView } from '../shared/view.ts';
import { el, setText } from './dom.ts';
import { larry, seatName, setMood, type Ctx, type Screen } from './common.ts';

/** Shows who is Larry (or only tells Larry, in Mystery mode) before the questions begin. */
export function createIntro(_ctx: Ctx): Screen {
  const mascot = larry('smug', 'large');
  const round = el('p', { class: 'eyebrow' });
  const title = el('h1', { class: 'headline', id: 'intro-title' });
  const detail = el('p', { class: 'lead' });
  const rule = el('p', { class: 'hint' });
  const restart = el('p', { class: 'notice', role: 'status' });
  const count = el('p', { class: 'countdown', 'aria-hidden': 'true' });
  const root = el('section', { class: 'screen intro', 'aria-labelledby': 'intro-title' }, round, mascot, title, detail, rule, restart, count);

  return {
    el: root,
    update(_view, match: MatchView | null) {
      if (!match) return;
      setText(round, `Round ${match.round} of ${match.rounds}`);
      const larryName = seatName(match, match.larry_seat);
      if (match.me.role === 'larry') {
        setMood(mascot, 'smug');
        setText(title, 'You are Larry!');
        setText(detail, match.mode === 'mystery' ? 'Nobody else knows. Say the word the others will say.' : 'Say the word the others will say.');
        setText(rule, 'You score for every player who matches your word.');
      } else if (match.larry_seat !== null) {
        setMood(mascot, 'smug');
        setText(title, `${larryName} is Larry`);
        setText(detail, `Do not say what ${larryName} says.`);
        setText(rule, 'You score when your word is different from Larry\'s.');
      } else {
        setMood(mascot, 'shocked');
        setText(title, 'Someone is Larry');
        setText(detail, 'It is a secret until the round ends. Do not say what Larry says.');
        setText(rule, 'You score when your word is different from Larry\'s.');
      }
      setText(restart, match.restarts > 0 ? 'A player left, so this round starts over with a new Larry.' : '');
    },
    tick(remainingMs) { setText(count, String(Math.max(0, Math.ceil(remainingMs / 1000)))); },
  };
}
