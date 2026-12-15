import { DIFFICULTY_LABEL, MIN_PLAYERS, SETTING_OPTIONS, type Settings } from '../shared/constants.ts';
import type { JinxView } from '../shared/view.ts';
import { el, setText } from './dom.ts';
import { larry, type Ctx, type Screen } from './common.ts';

const FIELDS: { key: keyof Settings; label: string; show: (value: string | number) => string }[] = [
  { key: 'rounds', label: 'Rounds', show: value => `${value} rounds` },
  { key: 'questions', label: 'Questions per round', show: value => `${value} questions` },
  { key: 'difficulty', label: 'Difficulty', show: value => DIFFICULTY_LABEL[value as keyof typeof DIFFICULTY_LABEL] },
  { key: 'seconds', label: 'Time per question', show: value => `${value} seconds` },
  { key: 'mode', label: 'Mode', show: value => (value === 'mystery' ? 'Mystery (Larry is secret)' : 'Standard') },
];

/**
 * Before the match. In a Game Hub match the lobby page chooses the settings and
 * starts the game, so this only waits. The development mock shows the form.
 */
export function createSetup(ctx: Ctx): Screen {
  const form = el('form', { class: 'settings', 'aria-label': 'Match settings' });
  const selects = new Map<string, HTMLSelectElement>();
  for (const field of FIELDS) {
    const select = el('select', { id: `set-${field.key}` });
    for (const option of SETTING_OPTIONS[field.key]) select.appendChild(el('option', { value: String(option) }, field.show(option)));
    select.addEventListener('change', () => {
      const raw = select.value;
      const value = field.key === 'difficulty' || field.key === 'mode' ? raw : Number(raw);
      void ctx.conn.configure?.({ [field.key]: value } as Partial<Settings>);
    });
    selects.set(field.key, select);
    form.appendChild(el('label', { for: `set-${field.key}` }, el('span', {}, field.label), select));
  }
  const start = el('button', { class: 'button primary', type: 'button', id: 'start' }, 'Start match');
  start.addEventListener('click', () => void ctx.conn.start?.());
  const status = el('p', { class: 'lead', role: 'status' });
  const names = el('p', { class: 'hint' });
  const isMock = ctx.conn.mode === 'mock';
  form.hidden = !isMock;
  start.hidden = !isMock;
  const root = el('section', { class: 'screen setup', 'aria-labelledby': 'setup-title' },
    larry('smug', 'large'), el('h1', { class: 'headline', id: 'setup-title' }, 'Don\'t Jinx Larry'),
    el('p', { class: 'lead' }, 'Say the word Larry says and he wins. Avoid his word and you win.'), status, names, form, start);

  return {
    el: root,
    update(view: JinxView) {
      for (const field of FIELDS) {
        const select = selects.get(field.key)!;
        if (document.activeElement !== select) select.value = String(view.settings[field.key]);
      }
      setText(status, isMock ? `Needs at least ${MIN_PLAYERS} players.` : view.host ? 'Waiting for the match to begin…' : 'Waiting for the host to start the match…');
    },
  };
}
