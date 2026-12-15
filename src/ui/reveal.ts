import type { AnswerGroup, MatchView } from '../shared/view.ts';
import { clear, el, listNames, setText } from './dom.ts';
import { larry, scoreboard, seatName, setMood, type Ctx, type Screen } from './common.ts';

/** After the question: every answer, who matched Larry, and what each player earned. */
export function createReveal(ctx: Ctx): Screen {
  const mascot = larry('neutral', 'medium');
  const prompt = el('h1', { class: 'prompt', id: 'reveal-title' });
  const verdict = el('p', { class: 'verdict', role: 'status' });
  const groups = el('ul', { class: 'groups', 'aria-label': 'Answers' });
  const mine = el('p', { class: 'mine' });
  const scores = el('div', { class: 'reveal-scores' });
  const root = el('section', { class: 'screen reveal', 'aria-labelledby': 'reveal-title' },
    el('div', { class: 'question-head' }, mascot, el('div', {}, prompt)), verdict, groups, mine, scores);
  let shownFor = '';

  function groupCard(group: AnswerGroup, match: MatchView, index: number): HTMLElement {
    const names = group.seats ? listNames(group.seats.map(seat => seatName(match, seat))) : group.you ? 'You' : '';
    const standard = match.mode === 'standard';
    const flag = group.larry ? el('span', { class: 'flag flag-larry' }, 'Larry\'s word') : null;
    const jinxed = group.larry && match.me.role !== 'larry' && group.you ? el('span', { class: 'flag flag-jinx' }, 'Jinxed!') : null;
    return el('li', { class: 'group' + (group.larry ? ' larry-group' : '') + (group.you ? ' yours' : ''), style: `--delay:${index * 0.18}s`, 'data-word': group.word },
      el('span', { class: 'group-count' }, `×${group.count}`),
      el('span', { class: 'group-word' }, group.word),
      el('span', { class: 'group-who' }, standard ? names : group.you ? 'You' : ''),
      flag, jinxed);
  }

  return {
    el: root,
    update(_view, match) {
      if (!match?.reveal || !match.question) return;
      const key = `${match.round}:${match.qnum}`;
      const reveal = match.reveal;
      if (shownFor === key) return;
      shownFor = key;
      setText(prompt, match.question.prompt);
      clear(groups);
      reveal.groups.forEach((group, index) => groups.appendChild(groupCard(group, match, index)));
      const iAmLarry = match.me.role === 'larry';
      let jinxed = false;
      if (reveal.voided) {
        setText(verdict, 'Larry did not answer in time, so nobody scores this question.');
        setMood(mascot, 'shocked');
      } else if (match.mode === 'standard') {
        const larryGroup = reveal.groups.find(group => group.larry);
        const matched = (larryGroup?.count ?? 1) - 1;
        jinxed = !iAmLarry && !!larryGroup?.you;
        setText(verdict, `${iAmLarry ? 'You said' : 'Larry said'} “${reveal.larry_word}”. ${matched === 0 ? 'Nobody matched.' : `${matched} ${matched === 1 ? 'player' : 'players'} matched.`}`);
        setMood(mascot, matched > 0 ? 'smug' : 'shocked');
      } else if (iAmLarry) {
        const larryGroup = reveal.groups.find(group => group.word === reveal.larry_word);
        const matched = (larryGroup?.count ?? 1) - 1;
        setText(verdict, `You said “${reveal.larry_word}”. ${matched === 0 ? 'Nobody matched.' : `${matched} ${matched === 1 ? 'player' : 'players'} matched.`}`);
        setMood(mascot, matched > 0 ? 'smug' : 'shocked');
      } else {
        jinxed = reveal.answered && reveal.my_delta === 0;
        setText(verdict, reveal.answered ? (jinxed ? 'You matched Larry. Jinxed!' : 'You avoided Larry.') : 'You did not answer in time.');
        setMood(mascot, jinxed ? 'shocked' : 'neutral');
      }
      setText(mine, reveal.voided ? '' : reveal.answered ? `You earned ${reveal.my_delta} ${reveal.my_delta === 1 ? 'point' : 'points'}.` : 'No answer, no points.');
      clear(scores);
      if (match.scores) {
        const gains = reveal.deltas ? Object.fromEntries(Object.entries(reveal.deltas).map(([seat, points]) => [Number(seat), points])) : undefined;
        scores.appendChild(scoreboard(match.scores, match, gains));
      }
      if (reveal.voided) return;
      if (jinxed || (iAmLarry && reveal.groups.some(group => (group.larry || group.word === reveal.larry_word) && group.count > 1))) ctx.sound.jinx();
      else ctx.sound.reveal();
    },
  };
}
