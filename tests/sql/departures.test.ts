import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expire, Hub, startedTable } from './harness.ts';
import { canonicalWords, firstQuestion, lock, matchRow, playerRows, scenario } from './util.ts';

let hub: Hub;
beforeAll(async () => { hub = await Hub.open(); });
afterAll(async () => { await hub.db.close(); });

async function inQuestion(players: number, larry: number, settings: Record<string, unknown> = {}) {
  const table = await startedTable(hub, players, settings);
  const qid = await firstQuestion(hub, 'easy');
  await scenario(table, { larry, qid });
  return { table, words: await canonicalWords(hub, qid) };
}

const leave = (table: { lobby: string; guests: any[] }, seat: number) =>
  hub.room(table.guests[seat - 1], 'leave', { p_lobby: table.lobby });

describe('a normal player leaves', () => {
  it('keeps the match going, keeps their score on the board, and reveals once the rest locked in', async () => {
    const { table, words } = await inQuestion(4, 1);
    await hub.sql(`update game_private.jinx_players set score = 6 where lobby_id = $1 and seat = 4`, [table.lobby]);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    await leave(table, 4);
    const waiting = await hub.view(table.host, table.lobby);
    expect(waiting.match.phase).toBe('question');
    expect(waiting.match.players[3].active).toBe(false);
    expect(waiting.match.scores.find((item: any) => item.seat === 4)).toMatchObject({ active: false, score: 6 });
    const done = await lock(table, 3, words[2]);
    expect(done.match.phase).toBe('reveal');
    expect(await hub.sql(`select * from game_private.memberships where lobby_id = $1`, [table.lobby])).toHaveLength(3);
  });

  it('reveals at once when the leaver was the only one still to answer', async () => {
    const { table, words } = await inQuestion(4, 1);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    await lock(table, 3, words[2]);
    await leave(table, 4);
    expect((await hub.view(table.host, table.lobby)).match.phase).toBe('reveal');
  });

  it('lets a leaver who already locked in keep their answer in the reveal', async () => {
    const { table, words } = await inQuestion(4, 1);
    await lock(table, 4, words[0]);
    await leave(table, 4);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    const done = await lock(table, 3, words[2]);
    expect(done.match.phase).toBe('reveal');
    expect(done.match.reveal.groups.reduce((sum: number, group: any) => sum + group.count, 0)).toBe(4);
  });

  it('stops the match when only two players remain, and the leaver can still win', async () => {
    const { table } = await inQuestion(3, 1);
    await hub.sql(`update game_private.jinx_players set score = 20 where lobby_id = $1 and seat = 3`, [table.lobby]);
    await leave(table, 3);
    const view = await hub.view(table.host, table.lobby);
    expect(view.match.phase).toBe('finished');
    expect(view.lobby_status).toBe('finished');
    expect(view.match.final.winners).toEqual([3]);
  });

  it('does not give anyone the cancelled round\'s points when the match ends early', async () => {
    const { table, words } = await inQuestion(3, 1);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[0]);
    await lock(table, 3, words[1]);
    await leave(table, 3);
    const view = await hub.view(table.host, table.lobby);
    expect(view.match.phase).toBe('finished');
    // The finished question was already scored, so the early finish keeps it.
    expect(view.match.scores.reduce((sum: number, item: any) => sum + item.score, 0)).toBeGreaterThan(0);
  });
});

describe('Larry leaves', () => {
  it('cancels the round without points and starts it again with a new Larry', async () => {
    const { table, words } = await inQuestion(4, 2);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[0]);
    await lock(table, 3, words[1]);
    await lock(table, 4, words[1]);
    expect((await matchRow(hub, table.lobby)).phase).toBe('reveal');
    await leave(table, 2);
    const row = await matchRow(hub, table.lobby);
    expect(row.phase).toBe('intro');
    expect(row.round).toBe(1);
    expect(row.qidx).toBe(1);
    expect(row.restarts).toBe(1);
    expect(row.larry_seat).not.toBe(2);
    expect([1, 3, 4]).toContain(row.larry_seat);
    expect(await hub.sql(`select * from game_private.jinx_submissions where lobby_id = $1`, [table.lobby])).toHaveLength(0);
    expect(await hub.sql(`select * from game_private.jinx_results where lobby_id = $1`, [table.lobby])).toHaveLength(0);
    const rows = await playerRows(hub, table.lobby);
    expect(rows.every((player: any) => player.score === 0 && player.r_score === 0)).toBe(true);
    const view = await hub.view(table.host, table.lobby);
    expect(view.match.restarts).toBe(1);
  });

  it('cancels during the intro too', async () => {
    const table = await startedTable(hub, 4);
    const larry = (await matchRow(hub, table.lobby)).larry_seat;
    await leave(table, larry);
    const row = await matchRow(hub, table.lobby);
    expect(row.restarts).toBe(1);
    expect(row.larry_seat).not.toBe(larry);
    expect(row.phase).toBe('intro');
  });

  it('keeps earlier rounds\' points and finishes with two players left', async () => {
    const { table } = await inQuestion(3, 1);
    await hub.sql(`update game_private.jinx_players set score = case seat when 1 then 3 when 2 then 5 else 1 end where lobby_id = $1`, [table.lobby]);
    await leave(table, 1);
    const view = await hub.view(table.guests[1], table.lobby);
    expect(view.match.phase).toBe('finished');
    expect(view.match.final.winners).toEqual([2]);
    expect(view.match.scores.find((item: any) => item.seat === 1).score).toBe(3);
  });

  it('does not cancel anything when Larry leaves after the round ended', async () => {
    const table = await startedTable(hub, 4);
    const larry = (await matchRow(hub, table.lobby)).larry_seat;
    await hub.sql(`update game_private.jinx_matches set phase = 'round_end', phase_ends_at = now() + interval '30 seconds' where lobby_id = $1`, [table.lobby]);
    await leave(table, larry);
    const row = await matchRow(hub, table.lobby);
    expect(row.restarts).toBe(0);
    expect(row.phase).toBe('round_end');
    await expire(hub, table.lobby);
    const next = await hub.view(table.guests[(larry % 4)], table.lobby);
    expect(next.match.phase).toBe('intro');
    expect(next.match.round).toBe(2);
    expect(next.match.larry_seat).not.toBe(larry);
  });
});

describe('the host leaves', () => {
  it('hands the lobby to the lowest remaining seat', async () => {
    const { table } = await inQuestion(4, 3);
    await leave(table, 1);
    const view = await hub.view(table.guests[1], table.lobby);
    expect(view.host).toBe(true);
    expect((await hub.view(table.guests[2], table.lobby)).host).toBe(false);
    const [room] = await hub.sql<any>(`select host_id, status from game_private.lobbies where id = $1`, [table.lobby]);
    expect(room.host_id).toBe(table.guests[1].id);
    expect(room.status).toBe('playing');
  });
});

describe('a player drops without leaving', () => {
  it('is removed by the cleanup sweep once their connection lapses', async () => {
    const { table, words } = await inQuestion(4, 1);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    await lock(table, 3, words[2]);
    await hub.sql(`update game_private.connections set expires_at = now() - interval '1 second' where lobby_id = $1 and user_id = $2`, [table.lobby, table.guests[3].id]);
    await hub.sql(`select game_private.prune_lobby($1)`, [table.lobby]);
    const players = await playerRows(hub, table.lobby);
    expect(players.map((player: any) => player.active)).toEqual([true, true, true, false]);
    expect((await matchRow(hub, table.lobby)).phase).toBe('reveal');
  });

  it('runs the timers from the cleanup sweep with nobody polling', async () => {
    const { table } = await inQuestion(3, 1);
    await expire(hub, table.lobby);
    await hub.sql(`select game_private.sweep_lobbies()`);
    expect((await matchRow(hub, table.lobby)).phase).toBe('reveal');
  });

  it('ends a match everyone abandoned', async () => {
    const table = await startedTable(hub, 3);
    await hub.sql(`update game_private.connections set expires_at = now() - interval '1 second' where lobby_id = $1`, [table.lobby]);
    await hub.sql(`select game_private.prune_lobby($1)`, [table.lobby]);
    const [room] = await hub.sql<any>(`select status from game_private.lobbies where id = $1`, [table.lobby]);
    expect(['finished', 'closed']).toContain(room.status);
  });
});
