import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expire, Hub, openLobby, startedTable } from './harness.ts';
import { canonicalWords, firstQuestion, lock, matchRow, rejects, scenario } from './util.ts';

let hub: Hub;
beforeAll(async () => { hub = await Hub.open(); });
afterAll(async () => { await hub.db.close(); });

const allKeys = (value: unknown, found = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) value.forEach(item => allKeys(item, found));
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { found.add(key); allKeys(item, found); }
  return found;
};

describe('database privileges', () => {
  it('gives browsers no access to any game table', async () => {
    const tables = await hub.sql<{ name: string }>(`select c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='game_private' and c.relkind='r' and c.relname like 'jinx\\_%'`);
    expect(tables.length).toBe(9);
    for (const { name } of tables) {
      for (const role of ['anon', 'authenticated']) {
        for (const privilege of ['select', 'insert', 'update', 'delete']) {
          const [{ ok }] = await hub.sql<{ ok: boolean }>(`select has_table_privilege($1, $2, $3) as ok`, [role, `game_private.${name}`, privilege]);
          expect(ok, `${role} ${privilege} ${name}`).toBe(false);
        }
      }
      const [{ rls }] = await hub.sql<{ rls: boolean }>(`select relrowsecurity as rls from pg_class where oid = $1::regclass`, [`game_private.${name}`]);
      expect(rls, `${name} row level security`).toBe(true);
    }
  });

  it('exposes only jinx_view and jinx_action as callable functions', async () => {
    const functions = await hub.sql<{ schema: string; name: string; args: string; oid: number }>(
      `select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.oid::int as oid
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('game_private','public') and (p.proname like 'jinx\\_%' or p.proname = 'jinx_larry_room_adapter')`);
    expect(functions.length).toBeGreaterThan(20);
    const callable = new Set(['game_private.jinx_view', 'game_private.jinx_action', 'public.jinx_view', 'public.jinx_action']);
    for (const fn of functions) {
      for (const role of ['anon', 'authenticated']) {
        const [{ ok }] = await hub.sql<{ ok: boolean }>(`select has_function_privilege($1, $2::oid, 'execute') as ok`, [role, fn.oid]);
        const expected = role === 'authenticated' && callable.has(`${fn.schema}.${fn.name}`);
        expect(ok, `${role} execute ${fn.schema}.${fn.name}`).toBe(expected);
      }
    }
  });

  it('pins search_path on every function', async () => {
    const loose = await hub.sql<{ name: string }>(
      `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('game_private','public') and p.proname like 'jinx\\_%'
          and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')`);
    expect(loose).toEqual([]);
  });

  it('runs the two entry points as security definer and nothing else', async () => {
    const definers = await hub.sql<{ name: string }>(
      `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'game_private' and p.proname like 'jinx\\_%' and p.prosecdef order by 1`);
    expect(definers.map(item => item.name)).toEqual(['jinx_action', 'jinx_view']);
  });

  it('refuses signed-out callers', async () => {
    const table = await startedTable(hub, 3);
    await rejects(hub.anon(`select public.jinx_view($1) as value`, [table.lobby]), '42501');
    await rejects(hub.anon(`select public.jinx_action($1, 0, 'submit', '{"answer":"cat"}') as value`, [table.lobby]), '42501');
  });

  it('refuses direct reads of the answers and the private functions', async () => {
    const table = await startedTable(hub, 3);
    await rejects(hub.as(table.host, `select count(*) as value from game_private.jinx_submissions`));
    await rejects(hub.as(table.host, `select count(*) as value from game_private.jinx_answers`));
    await rejects(hub.as(table.host, `select game_private.jinx_score('easy', false, 1::smallint, '{}'::jsonb) as value`));
    await rejects(hub.as(table.host, `select game_private.jinx_tick($1) as value`, [table.lobby]));
    await rejects(hub.as(table.host, `select game_private.jinx_view_for($1, $2) as value`, [table.lobby, table.host.id]));
  });

  it('keeps every other game on its adapter', async () => {
    for (const game of ['tic-tac-toe', 'relay-room', 'cs-web', 'prop-hunt', 'sniper-duels', 'last-shell', 'poker', 'jinx-larry']) {
      const [{ value }] = await hub.sql<{ value: unknown }>(`select game_private.dispatch_room_game($1, 'supported') as value`, [game]);
      expect(value, game).toBe(true);
    }
    const [{ value }] = await hub.sql<{ value: unknown }>(`select game_private.dispatch_room_game('not-a-game', 'supported') as value`);
    expect(value).toBeNull();
  });
});

describe('who may play', () => {
  it('refuses a player who is not in the lobby, and unknown or foreign lobbies', async () => {
    const table = await startedTable(hub, 3);
    const outsider = await hub.guest('Outsider');
    await rejects(hub.view(outsider, table.lobby), '42501');
    await rejects(hub.act(outsider, table.lobby, 0, 'submit', { answer: 'cat' }), '42501');
    await rejects(hub.view(table.host, crypto.randomUUID()), 'P0002');
    const other = await hub.guest('Other');
    const tictactoe: string = await hub.as(other, `select public.room_action(p_action=>'create', p_game=>'tic-tac-toe', p_connection=>$1) as value`, [crypto.randomUUID()]);
    await rejects(hub.view(other, tictactoe), 'P0002');
  });

  it('refuses a player whose seat connection lapsed', async () => {
    const table = await startedTable(hub, 3);
    await toQuestion(table);
    await hub.sql(`delete from game_private.connections where lobby_id = $1 and user_id = $2`, [table.lobby, table.guests[1].id]);
    const view = await hub.view(table.guests[1], table.lobby);
    await rejects(hub.act(table.guests[1], table.lobby, view.match.rev, 'submit', { answer: 'cat' }), '42501');
  });

  it('refuses unknown actions and non-host settings', async () => {
    const table = await openLobby(hub, 3);
    await rejects(hub.act(table.host, table.lobby, 0, 'steal', {}), '22023');
    await rejects(hub.act(table.guests[1], table.lobby, null, 'configure', { rounds: 10 }), '42501');
  });
});

async function toQuestion(table: Awaited<ReturnType<typeof startedTable>>) {
  await expire(table.hub, table.lobby);
  return table.hub.view(table.host, table.lobby);
}

describe('answers', () => {
  async function table3(larry = 1) {
    const table = await startedTable(hub, 3);
    const qid = await firstQuestion(hub, 'easy');
    await scenario(table, { larry, qid });
    return { table, qid, words: await canonicalWords(hub, qid) };
  }

  it('locks an answer once and refuses a second one', async () => {
    const { table, words } = await table3();
    const first = await lock(table, 2, words[0]);
    expect(first.match.me.submitted).toBe(true);
    expect(first.match.me.answer.word).toBe(words[0]);
    await rejects(lock(table, 2, words[1]), '55000');
    const rows = await hub.sql(`select * from game_private.jinx_submissions where lobby_id = $1`, [table.lobby]);
    expect(rows).toHaveLength(1);
  });

  it('rejects words that are not valid answers, without locking', async () => {
    const { table, words } = await table3();
    await rejects(lock(table, 2, 'zzyzx'), '22023', /not a valid answer/);
    await rejects(lock(table, 2, 'two words'), '22023');
    await rejects(lock(table, 2, ''), '22023');
    await rejects(lock(table, 2, '!!!'), '22023');
    await rejects(lock(table, 2, 'a'.repeat(30)), '22023');
    const view = await hub.view(table.guests[1], table.lobby);
    expect(view.match.me.submitted).toBe(false);
    const done = await lock(table, 2, ` ${words[0].toUpperCase()}! `);
    expect(done.match.me.answer.word).toBe(words[0]);
  });

  it('rejects malformed payloads', async () => {
    const { table } = await table3();
    const guest = table.guests[1];
    const view = await hub.view(guest, table.lobby);
    for (const payload of [null, {}, { answer: 7 }, { answer: null }, { answer: ['cat'] }, 'cat', [] ]) {
      await rejects(hub.act(guest, table.lobby, view.match.rev, 'submit', payload), '22023');
    }
  });

  it('turns a stale submit into the fresh view and never replays it', async () => {
    const { table, words } = await table3();
    const guest = table.guests[1];
    const before = await hub.view(guest, table.lobby);
    const wrong = await hub.act(guest, table.lobby, before.match.rev - 1, 'submit', { answer: words[0] });
    expect(wrong.stale).toBe(true);
    expect(wrong.match.me.submitted).toBe(false);
    // Other players locking in does not change the revision, so a request composed earlier still counts.
    await lock(table, 1, words[0]);
    await lock(table, 3, words[1]);
    const accepted = await hub.act(guest, table.lobby, before.match.rev, 'submit', { answer: words[2] });
    expect(accepted.stale).toBeUndefined();
    expect(accepted.match.phase).toBe('reveal');
    // The phase moved on, so the same old request is now refused and nothing is recorded.
    const replay = await hub.act(guest, table.lobby, before.match.rev, 'submit', { answer: words[1] });
    expect(replay.stale).toBe(true);
    expect(await hub.sql(`select * from game_private.jinx_submissions where lobby_id = $1`, [table.lobby])).toHaveLength(3);
    // Same for the next question: last question's revision cannot lock an answer into it.
    await expire(hub, table.lobby);
    const next = await hub.view(guest, table.lobby);
    expect(next.match.qnum).toBe(2);
    const carried = await hub.act(guest, table.lobby, before.match.rev, 'submit', { answer: words[1] });
    expect(carried.stale).toBe(true);
    expect(carried.match.me.submitted).toBe(false);
    expect(await hub.sql(`select * from game_private.jinx_submissions where lobby_id = $1`, [table.lobby])).toHaveLength(3);
  });

  it('ignores submits during the intro, reveal and after the question ended', async () => {
    const table = await startedTable(hub, 3);
    const intro = await hub.view(table.host, table.lobby);
    const early = await hub.act(table.host, table.lobby, intro.match.rev, 'submit', { answer: 'cat' });
    expect(early.stale).toBe(true);
    expect(await hub.sql(`select * from game_private.jinx_submissions where lobby_id = $1`, [table.lobby])).toHaveLength(0);
  });

  it('does not accept an answer after the timer ran out', async () => {
    const { table, words } = await table3();
    const guest = table.guests[1];
    const view = await hub.view(guest, table.lobby);
    await expire(hub, table.lobby);
    const late = await hub.act(guest, table.lobby, view.match.rev, 'submit', { answer: words[0] });
    expect(late.stale).toBe(true);
    expect(late.match.phase).toBe('reveal');
    expect(await hub.sql(`select * from game_private.jinx_submissions where lobby_id = $1`, [table.lobby])).toHaveLength(0);
  });
});

describe('what a player can see', () => {
  const answerKeys = ['answers', 'submissions', 'typed_by', 'round_qs', 'used', 'user_id', 'larry_word', 'deltas'];

  it('before the reveal shows only your own answer and who has locked in', async () => {
    const table = await startedTable(hub, 4);
    const qid = await firstQuestion(hub, 'easy');
    await scenario(table, { larry: 1, qid });
    const words = await canonicalWords(hub, qid);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    const view = await hub.view(table.guests[2], table.lobby);
    expect(view.match.phase).toBe('question');
    expect(view.match.me.answer).toBeNull();
    expect(view.match.players.map((player: any) => player.submitted)).toEqual([true, true, false, false]);
    expect(view.match.reveal).toBeNull();
    expect(view.match.round_summary).toBeNull();
    const keys = allKeys(view);
    for (const key of answerKeys) expect(keys.has(key), key).toBe(false);
    for (const player of view.match.players) expect(Object.keys(player).sort()).toEqual(['active', 'connected', 'name', 'seat', 'submitted']);
    // The question lists the valid words for everyone: they are not secrets.
    expect(Object.keys(view.match.question).sort()).toEqual(['id', 'number', 'prompt', 'tier', 'total', 'valid']);
    const mine = await hub.view(table.guests[1], table.lobby);
    expect(mine.match.me.answer.word).toBe(words[1]);
  });

  it('shows no question and no answers during the intro', async () => {
    const table = await startedTable(hub, 3);
    const view = await hub.view(table.guests[1], table.lobby);
    expect(view.match.question).toBeNull();
    expect(view.match.reveal).toBeNull();
    expect(view.match.me.answer).toBeNull();
    expect(view.match.players.every((player: any) => player.submitted === false)).toBe(true);
  });

  describe('Mystery mode', () => {
    async function mystery(players = 4) {
      const table = await startedTable(hub, players, { mode: 'mystery' });
      const qid = await firstQuestion(hub, 'medium');
      await scenario(table, { larry: 2, qid });
      return { table, qid, words: await canonicalWords(hub, qid) };
    }

    it('hides Larry, scores and point changes from everyone but Larry until the round ends', async () => {
      const { table, words } = await mystery();
      const phases: any[] = [];
      phases.push(await hub.view(table.guests[0], table.lobby)); // question, before anyone answered
      await lock(table, 1, words[0]);
      await lock(table, 2, words[0]);
      await lock(table, 3, words[1]);
      await lock(table, 4, words[1]);
      phases.push(await hub.view(table.guests[0], table.lobby)); // reveal
      for (const view of phases) {
        expect(view.match.larry_seat).toBeNull();
        expect(view.match.me.role).toBe('player');
        expect(view.match.scores).toBeNull();
        const keys = allKeys(view);
        for (const key of ['seats', 'larry', 'larry_word', 'deltas', 'as_larry', 'jinxed', 'lone', 'score']) expect(keys.has(key), key).toBe(false);
      }
      const reveal = phases[1].match.reveal;
      expect(reveal.groups.map((group: any) => group.count).sort()).toEqual([2, 2]);
      expect(reveal.groups.some((group: any) => group.you)).toBe(true);
      expect(typeof reveal.my_delta).toBe('number');
    });

    it('lets Larry see their own role and word, but still not the others\' points', async () => {
      const { table, words } = await mystery();
      await lock(table, 1, words[0]);
      await lock(table, 2, words[1]);
      await lock(table, 3, words[0]);
      await lock(table, 4, words[1]);
      const view = await hub.view(table.guests[1], table.lobby);
      expect(view.match.me.role).toBe('larry');
      expect(view.match.larry_seat).toBe(2);
      expect(view.match.reveal.larry_word).toBe(words[1]);
      expect(view.match.scores).toBeNull();
      expect(allKeys(view).has('deltas')).toBe(false);
      expect(allKeys(view).has('seats')).toBe(false);
    });

    it('reveals everything at round end and at the finish', async () => {
      const { table, words } = await mystery(3);
      await lock(table, 1, words[0]);
      await lock(table, 2, words[1]);
      await lock(table, 3, words[0]);
      await hub.sql(`update game_private.jinx_matches set qidx = 3, phase = 'reveal', phase_ends_at = now() - interval '1 second' where lobby_id = $1`, [table.lobby]);
      const view = await hub.view(table.guests[0], table.lobby);
      expect(view.match.phase).toBe('round_end');
      expect(view.match.larry_seat).toBe(2);
      expect(view.match.scores).toHaveLength(3);
      expect(view.match.round_summary.questions.length).toBeGreaterThan(0);
      expect(view.match.round_summary.questions[0].deltas).toBeTruthy();
      const finish = await hub.sql(`update game_private.jinx_matches set round = rounds, phase_ends_at = now() - interval '1 second' where lobby_id = $1 returning 1`, [table.lobby]);
      expect(finish).toHaveLength(1);
      const done = await hub.view(table.guests[0], table.lobby);
      expect(done.match.phase).toBe('finished');
      expect(done.match.larry_seat).toBeNull();
      expect(done.match.scores).toHaveLength(3);
      expect(done.match.final.winners.length).toBeGreaterThan(0);
    });
  });

  it('Standard mode shows Larry from the intro, and scores', async () => {
    const table = await startedTable(hub, 3);
    const view = await hub.view(table.guests[2], table.lobby);
    const row = await matchRow(hub, table.lobby);
    expect(view.match.larry_seat).toBe(row.larry_seat);
    expect(view.match.scores).toHaveLength(3);
  });
});

describe('settings', () => {
  it('shows defaults, merges partial changes and rejects bad values', async () => {
    const table = await openLobby(hub, 3);
    const first = await hub.view(table.guests[1], table.lobby);
    expect(first.match).toBeNull();
    expect(first.settings).toEqual({ rounds: 5, questions: 3, difficulty: 'ramp', seconds: 20, mode: 'standard' });
    const changed = await hub.act(table.host, table.lobby, null, 'configure', { rounds: 10 });
    expect(changed.settings.rounds).toBe(10);
    const merged = await hub.act(table.host, table.lobby, null, 'configure', { mode: 'mystery', seconds: 30 });
    expect(merged.settings).toEqual({ rounds: 10, questions: 3, difficulty: 'ramp', seconds: 30, mode: 'mystery' });
    expect((await hub.view(table.guests[2], table.lobby)).settings.mode).toBe('mystery');
    for (const bad of [{ rounds: 7 }, { rounds: '10' }, { questions: 6 }, { seconds: 15 }, { difficulty: 'impossible' }, { mode: 'chaos' }, { mode: 3 }, { cheat: true }, null, [], 'rounds']) {
      await rejects(hub.act(table.host, table.lobby, null, 'configure', bad), '22023');
    }
    expect((await hub.view(table.host, table.lobby)).settings.rounds).toBe(10);
  });

  it('copies the settings into the match and locks them at start', async () => {
    const table = await openLobby(hub, 3);
    await hub.act(table.host, table.lobby, null, 'configure', { rounds: 5, questions: 4, difficulty: 'hard', seconds: 10, mode: 'mystery' });
    await hub.room(table.host, 'start', { p_lobby: table.lobby });
    const view = await hub.view(table.host, table.lobby);
    expect(view.settings).toEqual({ rounds: 5, questions: 4, difficulty: 'hard', seconds: 10, mode: 'mystery' });
    expect(view.match.seconds).toBe(10);
    expect(view.match.qtotal).toBe(4);
    await rejects(hub.act(table.host, table.lobby, null, 'configure', { rounds: 15 }), '55000');
    await toQuestion(table);
    const live = await hub.view(table.host, table.lobby);
    expect((live.match.phase_ends_at - live.server_now) / 1000).toBeLessThanOrEqual(10);
  });
});
