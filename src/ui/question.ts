import { completions, didYouMean, normalizeAnswer } from '../shared/normalize.ts';
import type { JinxView, MatchView } from '../shared/view.ts';
import { clear, el, setText } from './dom.ts';
import { larry, playerStrip, seatName, setMood, tierPill, timerBar, type Ctx, type Screen } from './common.ts';

/** The question: type one word, with suggestions and typo help, then lock it in. */
export function createQuestion(ctx: Ctx): Screen {
  const mascot = larry('neutral', 'small');
  const role = el('p', { class: 'role', role: 'status' });
  const meta = el('div', { class: 'meta' });
  const prompt = el('h1', { class: 'prompt', id: 'prompt' });
  const hint = el('p', { class: 'hint' });
  const input = el('input', {
    id: 'answer', class: 'answer', type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off',
    spellcheck: 'false', maxlength: 40, enterkeyhint: 'send', 'aria-describedby': 'answer-help answer-error', 'aria-label': 'Your one-word answer',
    placeholder: 'Type one word',
  });
  const lockButton = el('button', { class: 'button primary', type: 'button' }, 'Lock it in');
  // Not a <form>: the hub frame is sandboxed without allow-forms, and a sandboxed form never fires submit.
  const form = el('div', { class: 'answer-form', role: 'group', 'aria-label': 'Your answer' }, input, lockButton);
  const suggestions = el('div', { class: 'suggestions', id: 'answer-help', 'aria-label': 'Suggestions' });
  const error = el('p', { class: 'error', id: 'answer-error', role: 'alert' });
  const locked = el('p', { class: 'locked', role: 'status' });
  const strip = playerStrip();
  const timer = timerBar();
  const root = el('section', { class: 'screen question', 'aria-labelledby': 'prompt' },
    el('div', { class: 'question-head' }, mascot, el('div', {}, meta, role)),
    timer.el, prompt, hint, form, suggestions, error, locked, strip.el);

  let questionId = '';
  let spellings: string[] = [];
  let busy = false;
  let lockedWord = '';
  let lastSecond = -1;
  let total = 20000;

  function refreshHelp() {
    const typed = input.value;
    clear(suggestions);
    if (lockedWord || !typed.trim()) return;
    const word = normalizeAnswer(typed);
    const options = completions(typed, spellings);
    for (const option of options) suggestions.appendChild(chip(option, option));
    if (word && !spellings.includes(word)) {
      const guess = didYouMean(typed, spellings);
      if (guess) suggestions.appendChild(chip(`Did you mean “${guess}”?`, guess, true));
    }
  }

  function chip(label: string, value: string, hintChip = false): HTMLElement {
    const button = el('button', { class: 'suggestion' + (hintChip ? ' did-you-mean' : ''), type: 'button' }, label);
    button.addEventListener('click', () => { input.value = value; error.textContent = ''; refreshHelp(); input.focus(); });
    return button;
  }

  input.addEventListener('input', () => { error.textContent = ''; refreshHelp(); });
  async function lockIn() {
    if (busy || lockedWord) return;
    const word = normalizeAnswer(input.value);
    if (!word) { error.textContent = input.value.trim() ? 'One word only, with no spaces.' : 'Type a word first.'; input.focus(); return; }
    if (!spellings.includes(word)) {
      const guess = didYouMean(input.value, spellings);
      error.textContent = guess ? `“${word}” is not on the list. Did you mean “${guess}”?` : `“${word}” is not on this question's list. Try another word.`;
      input.focus();
      return;
    }
    busy = true;
    lockButton.disabled = true;
    try {
      await ctx.conn.submit(word);
      ctx.sound.lock();
    } catch (failure) {
      error.textContent = (failure as Error).message || 'Could not lock that in. Try again.';
      lockButton.disabled = false;
    } finally {
      busy = false;
    }
  }
  lockButton.addEventListener('click', () => void lockIn());
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void lockIn(); }
  });

  function update(_view: JinxView, match: MatchView | null) {
    if (!match?.question) return;
    const question = match.question;
    total = match.seconds * 1000;
    if (question.id !== questionId) {
      questionId = question.id;
      spellings = question.valid.flatMap(item => [item.word, ...item.also]);
      setText(prompt, question.prompt);
      clear(meta);
      meta.append(tierPill(question.tier), el('span', { class: 'meta-text' }, `Question ${question.number} of ${question.total} · Round ${match.round} of ${match.rounds}`));
      setText(hint, `${question.valid.length} possible answers. One word, no spaces.`);
      input.value = '';
      lockedWord = '';
      error.textContent = '';
      clear(suggestions);
      input.disabled = false;
      lockButton.disabled = false;
      lastSecond = -1;
      setMood(mascot, 'neutral');
      queueMicrotask(() => input.focus({ preventScroll: true }));
    }
    const larryName = seatName(match, match.larry_seat);
    setText(role, match.me.role === 'larry'
      ? 'You are Larry. Say the word the others will say.'
      : match.larry_seat !== null ? `${larryName} is Larry. Do not say what ${larryName} says.` : 'Someone is Larry, and it is a secret. Do not say what Larry says.');
    role.className = 'role ' + (match.me.role === 'larry' ? 'role-larry' : 'role-player');
    if (match.me.submitted && match.me.answer) {
      lockedWord = match.me.answer.word;
      input.value = match.me.answer.word;
      input.disabled = true;
      lockButton.disabled = true;
      clear(suggestions);
      const waiting = match.players.filter(player => player.active && !player.submitted).length;
      setText(locked, `Locked in: ${match.me.answer.word}. ${waiting ? `Waiting for ${waiting} more.` : 'Everyone is in.'}`);
    } else {
      lockedWord = '';
      setText(locked, '');
    }
    strip.update(match, true);
  }

  function tick(remainingMs: number) {
    timer.set(remainingMs, total);
    const second = Math.ceil(Math.max(0, remainingMs) / 1000);
    if (second !== lastSecond) {
      lastSecond = second;
      if (second > 0 && second <= 5) ctx.sound.tick(second <= 2);
    }
    if (remainingMs <= 0) setText(locked, lockedWord ? locked.textContent ?? '' : 'Time is up.');
  }

  return { el: root, update, tick };
}
