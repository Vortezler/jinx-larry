import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hub, openLobby, startedTable } from './harness.ts';

let hub: Hub;
beforeAll(async () => { hub = await Hub.open(); });
afterAll(async () => { await hub.db.close(); });

describe('migration smoke', () => {
  it('seeds the bank, scoring and rules', async () => {
    const [{ n }] = await hub.sql<{ n: number }>(`select count(*)::int as n from game_private.jinx_questions`);
    expect(n).toBeGreaterThanOrEqual(150);
    expect((await hub.sql(`select * from game_private.jinx_scoring`)).length).toBe(4);
    expect((await hub.sql(`select * from game_private.jinx_rules`)).length).toBe(7);
  });

  it('creates a lobby and starts a match', async () => {
    const table = await startedTable(hub, 3);
    const view = await hub.view(table.host, table.lobby);
    expect(view.match.phase).toBe('intro');
    expect(view.match.players).toHaveLength(3);
  });

  it('refuses to start with fewer than three', async () => {
    const table = await openLobby(hub, 2);
    await expect(hub.room(table.host, 'start', { p_lobby: table.lobby })).rejects.toThrow();
  });
});
