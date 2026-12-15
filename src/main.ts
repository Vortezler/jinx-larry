import './style.css';
import { Sound } from './audio.ts';
import { connectHub, HubConnection, readHubLaunch } from './net/hub.ts';
import type { Connection } from './net/types.ts';
import type { JinxView, MatchView } from './shared/view.ts';
import { larry, type Ctx, type Screen } from './ui/common.ts';
import { clear, el, setText } from './ui/dom.ts';
import { createIntro } from './ui/intro.ts';
import { createQuestion } from './ui/question.ts';
import { createResults } from './ui/results.ts';
import { createReveal } from './ui/reveal.ts';
import { createRoundEnd } from './ui/roundEnd.ts';
import { createSetup } from './ui/setup.ts';

const MOTION_KEY = 'jinx-larry-motion';

function storedMotion(): 'reduced' | 'full' | null {
  try {
    const value = localStorage.getItem(MOTION_KEY);
    return value === 'reduced' || value === 'full' ? value : null;
  } catch { return null; }
}

class App implements Ctx {
  private view: JinxView | null = null;
  private offset = 0;
  private screen: Screen | null = null;
  private key = '';
  private stage = el('main', { class: 'stage', id: 'stage' });
  private progress = el('span', { class: 'progress' });
  private mode = el('span', { class: 'badge', hidden: true }, 'Mystery');
  private announce = el('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  private motion: 'reduced' | 'full';
  private leaveTimer = 0;
  readonly sound = new Sound();

  constructor(root: HTMLElement, readonly conn: Connection) {
    this.motion = storedMotion() ?? (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full');
    this.applyMotion();
    const soundButton = el('button', { class: 'icon-button', type: 'button', 'aria-pressed': String(this.sound.muted), 'aria-label': 'Mute sounds' }, this.sound.muted ? 'Sound off' : 'Sound on');
    soundButton.addEventListener('click', () => {
      this.sound.setMuted(!this.sound.muted);
      soundButton.setAttribute('aria-pressed', String(this.sound.muted));
      setText(soundButton, this.sound.muted ? 'Sound off' : 'Sound on');
    });
    const motionButton = el('button', { class: 'icon-button', type: 'button', 'aria-pressed': String(this.motion === 'reduced'), 'aria-label': 'Reduced motion' }, this.motion === 'reduced' ? 'Motion off' : 'Motion on');
    motionButton.addEventListener('click', () => {
      this.motion = this.motion === 'reduced' ? 'full' : 'reduced';
      try { localStorage.setItem(MOTION_KEY, this.motion); } catch { /* ignore */ }
      motionButton.setAttribute('aria-pressed', String(this.motion === 'reduced'));
      setText(motionButton, this.motion === 'reduced' ? 'Motion off' : 'Motion on');
      this.applyMotion();
    });
    const leave = el('button', { class: 'icon-button leave', type: 'button' }, 'Leave');
    leave.addEventListener('click', () => {
      if (leave.dataset.armed === '1') { conn.leave(); return; }
      leave.dataset.armed = '1';
      setText(leave, 'Really leave?');
      window.clearTimeout(this.leaveTimer);
      this.leaveTimer = window.setTimeout(() => { leave.dataset.armed = '0'; setText(leave, 'Leave'); }, 4000);
    });
    const header = el('header', { class: 'bar' }, el('span', { class: 'brand' }, 'Don\'t Jinx Larry'), this.progress, this.mode,
      el('span', { class: 'bar-buttons' }, soundButton, motionButton, leave));
    root.append(header, this.stage, this.announce);
    conn.onView(view => this.onView(view));
    conn.onEnded(message => this.ended(message));
    window.setInterval(() => this.tick(), 100);
  }

  now(): number { return Date.now() + this.offset; }
  reducedMotion(): boolean { return this.motion === 'reduced'; }
  private applyMotion() { document.documentElement.dataset.motion = this.motion; }

  private screenKey(match: MatchView | null): string {
    if (!match) return 'setup';
    switch (match.phase) {
      case 'intro': return `intro:${match.round}:${match.restarts}`;
      case 'question': return `question:${match.round}:${match.qnum}`;
      case 'reveal': return `reveal:${match.round}:${match.qnum}`;
      case 'round_end': return `round_end:${match.round}`;
      default: return 'finished';
    }
  }

  private build(match: MatchView | null): Screen {
    if (!match) return createSetup(this);
    switch (match.phase) {
      case 'intro': return createIntro(this);
      case 'question': return createQuestion(this);
      case 'reveal': return createReveal(this);
      case 'round_end': return createRoundEnd(this);
      default: return createResults(this);
    }
  }

  private onView(view: JinxView) {
    this.view = view;
    this.offset = view.server_now - Date.now();
    const match = view.match;
    const key = this.screenKey(match);
    if (key !== this.key) {
      this.screen?.destroy?.();
      this.screen = this.build(match);
      this.key = key;
      clear(this.stage);
      this.stage.appendChild(this.screen.el);
      this.screen.el.classList.add('enter');
      const heading = this.screen.el.querySelector('h1');
      if (heading) setText(this.announce, heading.textContent ?? '');
    }
    this.screen?.update(view, match);
    setText(this.progress, match ? (match.phase === 'finished' ? 'Final results' : `Round ${match.round} of ${match.rounds}`) : '');
    this.mode.hidden = match?.mode !== 'mystery';
  }

  private tick() {
    const match = this.view?.match;
    if (!match || match.phase_ends_at === null || !this.screen?.tick) return;
    this.screen.tick(match.phase_ends_at - this.now());
  }

  private ended(message: string) {
    clear(this.stage);
    const back = el('button', { class: 'button primary', type: 'button' }, 'Back to lobby');
    back.addEventListener('click', () => this.conn.leave());
    this.stage.append(el('section', { class: 'screen notice-screen', role: 'alert' }, larry('shocked', 'large'), el('h1', { class: 'headline' }, 'The match ended'), el('p', { class: 'lead' }, message), back));
    this.screen = null;
    this.key = 'ended';
  }
}

function showMessage(root: HTMLElement, title: string, detail: string) {
  root.append(el('main', { class: 'stage' }, el('section', { class: 'screen notice-screen' }, larry('smug', 'large'),
    el('h1', { class: 'headline' }, title), el('p', { class: 'lead' }, detail))));
}

async function boot() {
  const root = document.getElementById('app');
  if (!root) return;
  const launch = readHubLaunch();
  if (launch) {
    try {
      const { port, name } = await connectHub(launch);
      new App(root, new HubConnection(port, name));
    } catch (error) {
      showMessage(root, 'Could not join the match', (error as Error).message);
    }
    return;
  }
  if (import.meta.env.DEV) {
    const { MockConnection, readMockOptions } = await import('./net/mock.ts');
    new App(root, new MockConnection(readMockOptions(location.search)));
    return;
  }
  showMessage(root, 'Open this game from Game Hub', 'Don\'t Jinx Larry is played in a Game Hub lobby with three to six players. Create or join a lobby there to start.');
}

void boot();
