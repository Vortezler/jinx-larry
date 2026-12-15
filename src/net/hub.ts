// Game Hub bridge. The hub page holds the session and calls the server; this
// frame only talks to it over a MessagePort bound to the exact hub origin and the
// launch id from the URL fragment. No tokens ever reach this frame.
import type { JinxView } from '../shared/view.ts';
import type { Connection } from './types.ts';

const publishedHub = 'https://kumori1313.github.io';
const localHubs = ['http://127.0.0.1:5173', 'http://127.0.0.1:4175'];

export interface HubLaunch { launch: string; origin: string }

export function readHubLaunch(): HubLaunch | null {
  const params = new URLSearchParams(location.hash.slice(1));
  const launch = params.get('game-hub');
  if (!launch) return null;
  return { launch, origin: params.get('parent') ?? '' };
}

export function allowedHub(origin: string): boolean {
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
  return [publishedHub, ...(local ? localHubs : [])].includes(origin);
}

export class HubConnection implements Connection {
  readonly mode = 'hub' as const;
  private listeners: ((view: JinxView) => void)[] = [];
  private endedListeners: ((message: string) => void)[] = [];
  private pending = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
  private latest: JinxView | null = null;
  private backlog: JinxView[] = [];

  constructor(private port: MessagePort, readonly name: string) {
    port.onmessage = ({ data }) => {
      if (data?.type === 'view' && data.view) {
        this.latest = data.view;
        if (this.listeners.length) for (const listener of this.listeners) listener(data.view);
        else this.backlog.push(data.view);
      } else if (data?.type === 'result' && typeof data.id === 'string') {
        const waiter = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) waiter?.reject(new Error(String(data.error)));
        else waiter?.resolve();
      } else if (data?.type === 'ended') {
        for (const listener of this.endedListeners) listener(String(data.message ?? 'The match ended.'));
      }
    };
    port.start();
  }

  onView(listener: (view: JinxView) => void) {
    this.listeners.push(listener);
    for (const view of this.backlog.splice(0)) listener(view);
  }

  onEnded(listener: (message: string) => void) { this.endedListeners.push(listener); }

  submit(answer: string): Promise<void> {
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.port.postMessage({ type: 'submit', id, answer, revision: this.latest?.match?.rev ?? null });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error('The lobby did not answer. Try again.'));
      }, 12000);
    });
  }

  leave() { this.port.postMessage({ type: 'exit' }); }
}

/** Performs the handshake with the hub page that opened this frame. */
export function connectHub(launch: HubLaunch): Promise<{ port: MessagePort; name: string }> {
  const parent = window.parent !== window ? window.parent : (window.opener as Window | null);
  if (!parent || !allowedHub(launch.origin)) return Promise.reject(new Error('Open the match from its Game Hub lobby.'));
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', accept);
      reject(new Error('The lobby did not respond. Reopen the match from Game Hub.'));
    }, 12000);
    function accept(event: MessageEvent) {
      if (event.origin !== launch.origin || event.source !== parent || event.data?.type !== 'jinx-larry-connect'
        || event.data.launch !== launch.launch || event.ports.length !== 1) return;
      clearTimeout(timer);
      window.removeEventListener('message', accept);
      resolve({ port: event.ports[0], name: typeof event.data.name === 'string' ? event.data.name.slice(0, 24) : '' });
    }
    window.addEventListener('message', accept);
    parent.postMessage({ type: 'jinx-larry-ready', launch: launch.launch }, launch.origin);
  });
}
