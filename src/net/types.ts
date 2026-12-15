import type { Settings } from '../shared/constants.ts';
import type { JinxView } from '../shared/view.ts';

/** What the game screens need from whatever is feeding them views. */
export interface Connection {
  readonly mode: 'hub' | 'mock';
  /** Display name of the local player, when the host page supplied one. */
  readonly name: string;
  onView(listener: (view: JinxView) => void): void;
  onEnded(listener: (message: string) => void): void;
  /** Locks in an answer. Rejects with a readable message when the server refuses it. */
  submit(answer: string): Promise<void>;
  /** Mock only: change a setting before the match. */
  configure?(settings: Partial<Settings>): Promise<void>;
  /** Mock only: start the match. */
  start?(): Promise<void>;
  /** Leave the match and return to the lobby. */
  leave(): void;
}
