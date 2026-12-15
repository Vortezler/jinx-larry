import { expect } from 'vitest';
import { expire, seatOf, type Guest, type Hub, type Table } from './harness.ts';

/** Asserts a promise rejects, optionally with a SQLSTATE and/or message pattern. */
export async function rejects(promise: Promise<unknown>, code?: string, message?: RegExp): Promise<void> {
  let failure: any;
  try { await promise; } catch (error) { failure = error; }
  expect(failure, 'expected the call to be refused').toBeDefined();
  if (code) expect(failure.code).toBe(code);
  if (message) expect(String(failure.message)).toMatch(message);
}

/** The hub allows 600 requests a minute per player; long tests start a fresh window. */
export async function freshBudget(hub: Hub): Promise<void> {
  await hub.sql(`delete from game_private.request_buckets`);
}

export async function matchRow(hub: Hub, lobby: string) {
  return (await hub.sql<any>(`select * from game_private.jinx_matches where lobby_id = $1`, [lobby]))[0];
}

export async function playerRows(hub: Hub, lobby: string) {
  return hub.sql<any>(`select * from game_private.jinx_players where lobby_id = $1 order by seat`, [lobby]);
}

/** Distinct canonical words of a question, in a stable order. */
export async function canonicalWords(hub: Hub, qid: string): Promise<string[]> {
  return (await hub.sql<{ canonical: string }>(`select distinct canonical from game_private.jinx_answers where question_id = $1 order by canonical`, [qid])).map(row => row.canonical);
}

export async function firstQuestion(hub: Hub, tier: string, offset = 0): Promise<string> {
  return (await hub.sql<{ id: string }>(`select id from game_private.jinx_questions where tier = $1 order by id offset $2 limit 1`, [tier, offset]))[0].id;
}

/** Locks in an answer as the guest holding `seat`, using that guest's current revision. */
export async function lock(table: Table, seat: number, word: string) {
  const guest = table.guests[seat - 1];
  const view = await table.hub.view(guest, table.lobby);
  return table.hub.act(guest, table.lobby, view.match.rev, 'submit', { answer: word });
}

/**
 * Starts the first question of round 1 with a chosen Larry and question, so the
 * scenario does not depend on the random picks. Returns the host's view.
 */
export async function scenario(table: Table, options: { larry: number; qid: string }) {
  const { hub, lobby } = table;
  await hub.sql(`update game_private.jinx_matches set larry_seat = $2, round_qs[1] = $3 where lobby_id = $1`, [lobby, options.larry, options.qid]);
  await expire(hub, lobby);
  return hub.view(table.host, lobby);
}

/** Plays every remaining phase with random valid answers until the match is finished. */
export async function playMatch(table: Table, pick: (words: string[]) => string = words => words[Math.floor(Math.random() * words.length)]) {
  const { hub, lobby } = table;
  for (let guard = 0; guard < 4000; guard++) {
    if (guard % 40 === 0) await freshBudget(hub);
    const row = await matchRow(hub, lobby);
    if (row.phase === 'finished') return hub.view(table.host, lobby);
    if (row.phase === 'question') {
      const active = await hub.sql<{ user_id: string; seat: number }>(`select user_id, seat from game_private.jinx_players where lobby_id = $1 and active order by seat`, [lobby]);
      const words = await canonicalWords(hub, row.round_qs[row.qidx - 1]);
      for (const player of active) {
        const guest = table.guests.find(item => item.id === player.user_id) as Guest;
        const view = await hub.view(guest, lobby);
        if (view.match.phase === 'question' && !view.match.me.submitted) await hub.act(guest, lobby, view.match.rev, 'submit', { answer: pick(words) });
      }
    } else {
      await expire(hub, lobby);
    }
    await hub.view(table.host, lobby);
  }
  throw new Error('The match did not finish.');
}

export { seatOf };
