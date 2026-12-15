import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BONUS, SCORING, TIMING, type Tier, TIERS } from '../../src/shared/constants.ts';
import { normalizeAnswer, NORMALIZE_CASES } from '../../src/shared/normalize.ts';
import { scoreQuestion } from '../../src/shared/scoring.ts';
import { expire, Hub, openLobby, startedTable, toQuestion } from './harness.ts';
import { canonicalWords, firstQuestion, freshBudget, lock, matchRow, playMatch, playerRows, rejects, scenario } from './util.ts';

let hub: Hub;
beforeAll(async () => { hub = await Hub.open(); });
afterAll(async () => { await hub.db.close(); });

describe('shared answer normalization', () => {
  it.each(NORMALIZE_CASES.map(([input, expected]) => [input, expected] as const))('SQL and TypeScript agree on %j', async (input, expected) => {
    const [row] = await hub.sql<{ value: string | null }>(`select game_private.jinx_normalize($1) as value`, [input]);
    expect(row.value).toBe(expected);
    expect(normalizeAnswer(input)).toBe(expected);
  });
});

describe('scoring parity', () => {
  it('SQL jinx_score matches the TypeScript mirror on random questions', async () => {
    const words = ['cat', 'dog', 'cow', 'pig', 'hen'];
    for (let run = 0; run < 400; run++) {
      const tier = TIERS[run % 4] as Tier;
      const mystery = run % 3 === 0;
      const players = 3 + (run % 4);
      const larry = 1 + Math.floor(Math.random() * players);
      const answers: Record<number, string> = {};
      for (let seat = 1; seat <= players; seat++) {
        const skip = seat !== larry ? Math.random() < 0.15 : Math.random() < 0.05;
        if (!skip) answers[seat] = words[Math.floor(Math.random() * (run % 5 < 2 ? 2 : words.length))];
      }
      const expected = scoreQuestion(tier, mystery, larry, answers);
      const [{ value }] = await hub.sql<{ value: any }>(`select game_private.jinx_score($1,$2,$3::smallint,$4::jsonb) as value`, [tier, mystery, larry, JSON.stringify(answers)]);
      expect(value.void, JSON.stringify({ tier, mystery, larry, answers })).toBe(expected.void);
      expect(value.larry_word).toBe(expected.larryWord);
      expect(value.sweep).toBe(expected.sweep);
      expect(value.deltas).toEqual(Object.fromEntries(Object.entries(expected.deltas).map(([seat, points]) => [seat, points])));
      expect(value.jinxed).toEqual(expected.jinxed);
      expect(value.lone).toEqual(expected.lone);
    }
  });

  it('hand-checked example: a sweep, a pack and a lone answer', async () => {
    // Larry is seat 1 and says cat. Seats 2 and 3 match; seat 4 says dog alone; seat 5 and 6 say cow together.
    const answers = { 1: 'cat', 2: 'cat', 3: 'cat', 4: 'dog', 5: 'cow', 6: 'cow' };
    const [{ value }] = await hub.sql<{ value: any }>(`select game_private.jinx_score('hard',false,1::smallint,$1::jsonb) as value`, [JSON.stringify(answers)]);
    expect(value.sweep).toBe(false);
    expect(value.deltas['1']).toBe(2 * SCORING.hard.larry);
    expect(value.deltas['2']).toBe(0);
    expect(value.deltas['3']).toBe(0);
    expect(value.deltas['4']).toBe(SCORING.hard.avoider);
    expect(value.deltas['5']).toBe(SCORING.hard.avoider + BONUS.pack);
    expect(value.deltas['6']).toBe(SCORING.hard.avoider + BONUS.pack);
    expect(value.jinxed).toEqual([2, 3]);
    expect(value.lone).toEqual([4]);
  });

  it('a sweep needs two normal players and all of them matching', async () => {
    const both = (await hub.sql<{ value: any }>(`select game_private.jinx_score('easy',false,1::smallint,$1::jsonb) as value`, [JSON.stringify({ 1: 'cat', 2: 'cat', 3: 'cat' })]))[0].value;
    expect(both.sweep).toBe(true);
    expect(both.deltas['1']).toBe(2 * SCORING.easy.larry + BONUS.sweep);
    const single = (await hub.sql<{ value: any }>(`select game_private.jinx_score('easy',false,1::smallint,$1::jsonb) as value`, [JSON.stringify({ 1: 'cat', 2: 'cat' })]))[0].value;
    expect(single.sweep).toBe(false);
    expect(single.deltas['1']).toBe(SCORING.easy.larry);
  });

  it('Mystery adds its bonus to every avoider and nobody else', async () => {
    const answers = JSON.stringify({ 1: 'cat', 2: 'cat', 3: 'dog', 4: 'dog' });
    const standard = (await hub.sql<{ value: any }>(`select game_private.jinx_score('medium',false,1::smallint,$1::jsonb) as value`, [answers]))[0].value;
    const mystery = (await hub.sql<{ value: any }>(`select game_private.jinx_score('medium',true,1::smallint,$1::jsonb) as value`, [answers]))[0].value;
    expect(mystery.deltas['3']).toBe(standard.deltas['3'] + BONUS.mystery);
    expect(mystery.deltas['4']).toBe(standard.deltas['4'] + BONUS.mystery);
    expect(mystery.deltas['1']).toBe(standard.deltas['1']);
    expect(mystery.deltas['2']).toBe(0);
  });

  it('voids the question when Larry gave no answer', async () => {
    const [{ value }] = await hub.sql<{ value: any }>(`select game_private.jinx_score('easy',false,1::smallint,$1::jsonb) as value`, [JSON.stringify({ 2: 'cat', 3: 'cat' })]);
    expect(value.void).toBe(true);
    expect(value.deltas).toEqual({});
  });
});

describe('starting a match', () => {
  it('needs three connected players and the host', async () => {
    const table = await openLobby(hub, 2);
    await rejects(hub.room(table.host, 'start', { p_lobby: table.lobby }));
    const third = await hub.guest('Third');
    await hub.room(third, 'join', { p_lobby: table.lobby, p_connection: third.connection });
    await rejects(hub.room(third, 'start', { p_lobby: table.lobby }));
    await hub.room(table.host, 'start', { p_lobby: table.lobby });
    const view = await hub.view(table.host, table.lobby);
    expect(view.lobby_status).toBe('playing');
    expect(view.match.phase).toBe('intro');
  });

  it('refuses to start while the game is not enabled', async () => {
    const closed = await Hub.open(false);
    try {
      const table = await openLobby(closed, 3);
      await rejects(closed.room(table.host, 'start', { p_lobby: table.lobby }));
    } finally { await closed.db.close(); }
  });

  it('seats every player and picks Larry and the questions on the server', async () => {
    const table = await startedTable(hub, 5, { rounds: 5, questions: 4, difficulty: 'ramp' });
    const row = await matchRow(hub, table.lobby);
    expect(row.round).toBe(1);
    expect(row.round_qs).toHaveLength(4);
    expect(row.larry_seat).toBeGreaterThanOrEqual(1);
    expect(row.larry_seat).toBeLessThanOrEqual(5);
    const tiers = await hub.sql<{ tier: string }>(`select q.tier from unnest($1::text[]) with ordinality t(id,n) join game_private.jinx_questions q on q.id=t.id order by t.n`, [row.round_qs]);
    expect(tiers.map(item => item.tier)).toEqual(['easy', 'medium', 'hard', 'coin']);
    expect(await playerRows(hub, table.lobby)).toHaveLength(5);
  });

  it('never rematches inside the same lobby', async () => {
    const table = await startedTable(hub, 3);
    await rejects(hub.room(table.host, 'rematch', { p_lobby: table.lobby }));
  });
});

describe('phases and timers', () => {
  it('runs intro, question, reveal, then the next question and the round end', async () => {
    const table = await startedTable(hub, 3, { questions: 3 });
    const intro = await hub.view(table.host, table.lobby);
    expect(intro.match.phase).toBe('intro');
    expect(intro.match.question).toBeNull();
    const intros = (intro.match.phase_ends_at - intro.server_now) / 1000;
    expect(intros).toBeGreaterThan(TIMING.intro - 2);
    expect(intros).toBeLessThanOrEqual(TIMING.intro);

    let view = await toQuestion(table);
    expect(view.match.phase).toBe('question');
    expect(view.match.qnum).toBe(1);
    expect(view.match.question.prompt).toBeTruthy();
    expect((view.match.phase_ends_at - view.server_now) / 1000).toBeGreaterThan(view.match.seconds - 2);

    for (let q = 1; q <= 3; q++) {
      await expire(hub, table.lobby); // the question times out with no answers
      view = await hub.view(table.host, table.lobby);
      expect(view.match.phase).toBe('reveal');
      await expire(hub, table.lobby);
      view = await hub.view(table.host, table.lobby);
      if (q < 3) {
        expect(view.match.phase).toBe('question');
        expect(view.match.qnum).toBe(q + 1);
      }
    }
    expect(view.match.phase).toBe('round_end');
    await expire(hub, table.lobby);
    view = await hub.view(table.host, table.lobby);
    expect(view.match.phase).toBe('intro');
    expect(view.match.round).toBe(2);
  });

  it('does not move early while a timer is still running', async () => {
    const table = await startedTable(hub, 3);
    for (let i = 0; i < 3; i++) expect((await hub.view(table.host, table.lobby)).match.phase).toBe('intro');
  });

  it('reveals at once when every player has locked in', async () => {
    const table = await startedTable(hub, 3);
    const qid = await firstQuestion(hub, 'easy');
    await scenario(table, { larry: 1, qid });
    const words = await canonicalWords(hub, qid);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    expect((await hub.view(table.host, table.lobby)).match.phase).toBe('question');
    const done = await lock(table, 3, words[2]);
    expect(done.match.phase).toBe('reveal');
    expect(done.match.reveal.groups).toHaveLength(3);
  });

  it('reveals on timeout with whoever answered, and voids the question without Larry', async () => {
    const table = await startedTable(hub, 3);
    const qid = await firstQuestion(hub, 'easy');
    await scenario(table, { larry: 1, qid });
    const words = await canonicalWords(hub, qid);
    await lock(table, 2, words[0]);
    await lock(table, 3, words[0]);
    await expire(hub, table.lobby);
    const view = await hub.view(table.host, table.lobby);
    expect(view.match.phase).toBe('reveal');
    expect(view.match.reveal.voided).toBe(true);
    expect(view.match.scores.map((item: any) => item.score)).toEqual([0, 0, 0]);
  });

  it('commits the round only when it ends, and Larry never plays twice in a row', async () => {
    const table = await startedTable(hub, 3, { rounds: 15, questions: 3 });
    const larries: number[] = [];
    for (let guard = 0; guard < 600; guard++) {
      if (guard % 40 === 0) await freshBudget(hub);
      const row = await matchRow(hub, table.lobby);
      if (row.phase === 'finished') break;
      if (row.phase === 'intro' && larries.length < row.round) larries.push(row.larry_seat);
      await expire(hub, table.lobby);
      await hub.view(table.host, table.lobby);
    }
    expect(larries).toHaveLength(15);
    for (let i = 1; i < larries.length; i++) expect(larries[i]).not.toBe(larries[i - 1]);
    expect(new Set(larries).size).toBeGreaterThan(1);
  });

  it('keeps points pending during a round and commits them at round end', async () => {
    const table = await startedTable(hub, 3, { questions: 3 });
    const qid = await firstQuestion(hub, 'easy');
    await scenario(table, { larry: 1, qid });
    const words = await canonicalWords(hub, qid);
    await lock(table, 1, words[0]);
    await lock(table, 2, words[1]);
    await lock(table, 3, words[2]);
    expect((await playerRows(hub, table.lobby)).map((row: any) => row.score)).toEqual([0, 0, 0]);
    expect((await playerRows(hub, table.lobby)).map((row: any) => row.r_score)).toEqual([0, SCORING.easy.avoider, SCORING.easy.avoider]);
    await hub.sql(`update game_private.jinx_matches set qidx = 3, phase = 'reveal', phase_ends_at = now() - interval '1 second' where lobby_id = $1`, [table.lobby]);
    expect((await hub.view(table.host, table.lobby)).match.phase).toBe('round_end');
    expect((await playerRows(hub, table.lobby)).map((row: any) => row.score)).toEqual([0, SCORING.easy.avoider, SCORING.easy.avoider]);
  });
});

describe('questions', () => {
  it('never repeats a question in a match or a category in a round (Ramp, 15 rounds of 5)', async () => {
    const table = await startedTable(hub, 3, { rounds: 15, questions: 5, difficulty: 'ramp' });
    const rounds: string[][] = [];
    for (let guard = 0; guard < 800; guard++) {
      if (guard % 40 === 0) await freshBudget(hub);
      const row = await matchRow(hub, table.lobby);
      if (row.phase === 'finished') break;
      if (row.phase === 'intro' && rounds.length < row.round) rounds.push(row.round_qs);
      await expire(hub, table.lobby);
      await hub.view(table.host, table.lobby);
    }
    expect(rounds).toHaveLength(15);
    const all = rounds.flat();
    expect(all).toHaveLength(75);
    expect(new Set(all).size).toBe(75);
    for (const round of rounds) {
      const categories = await hub.sql<{ category: string }>(`select category from game_private.jinx_questions where id = any($1)`, [round]);
      expect(new Set(categories.map(row => row.category)).size).toBe(round.length);
    }
  });

  it('keeps going when a tier runs out (Easy only, 15 rounds of 5)', async () => {
    const table = await startedTable(hub, 3, { rounds: 15, questions: 5, difficulty: 'easy' });
    for (let guard = 0; guard < 800; guard++) {
      if (guard % 40 === 0) await freshBudget(hub);
      const row = await matchRow(hub, table.lobby);
      if (row.phase === 'finished') break;
      await expire(hub, table.lobby);
      await hub.view(table.host, table.lobby);
    }
    const row = await matchRow(hub, table.lobby);
    expect(row.phase).toBe('finished');
    expect(row.used).toHaveLength(75);
  });

  it('draws Chaos questions from every tier', async () => {
    const table = await startedTable(hub, 3, { rounds: 15, questions: 5, difficulty: 'chaos' });
    for (let guard = 0; guard < 800; guard++) {
      if (guard % 40 === 0) await freshBudget(hub);
      const row = await matchRow(hub, table.lobby);
      if (row.phase === 'finished') break;
      await expire(hub, table.lobby);
      await hub.view(table.host, table.lobby);
    }
    const row = await matchRow(hub, table.lobby);
    const tiers = await hub.sql<{ tier: string }>(`select distinct tier from game_private.jinx_questions where id = any($1)`, [row.used]);
    expect(tiers.map(item => item.tier).sort()).toEqual(['coin', 'easy', 'hard', 'medium']);
  });
});

describe('scoring in a live match', () => {
  async function reveal(players: number, larry: number, tier: Tier, mode: 'standard' | 'mystery', typed: Record<number, number>) {
    const table = await startedTable(hub, players, { mode });
    const qid = await firstQuestion(hub, tier);
    await scenario(table, { larry, qid });
    const words = await canonicalWords(hub, qid);
    for (const [seat, index] of Object.entries(typed)) await lock(table, Number(seat), words[index]);
    if ((await matchRow(hub, table.lobby)).phase === 'question') await expire(hub, table.lobby);
    const view = await hub.view(table.host, table.lobby);
    return { table, view, words, qid };
  }

  for (const tier of TIERS) {
    it(`scores a ${tier} question: matches, avoiders and the pack bonus`, async () => {
      // A coin-flip question has only two valid words, so the fifth player must share one.
      const fifth = tier === 'coin' ? 1 : 2;
      const { table } = await reveal(5, 1, tier, 'standard', { 1: 0, 2: 0, 3: 1, 4: 1, 5: fifth });
      const rows = await playerRows(hub, table.lobby);
      expect(rows.map((row: any) => row.r_score)).toEqual([
        SCORING[tier].larry,
        0,
        SCORING[tier].avoider + BONUS.pack,
        SCORING[tier].avoider + BONUS.pack,
        SCORING[tier].avoider + (tier === 'coin' ? BONUS.pack : 0),
      ]);
      expect(rows[0].r_larry).toBe(SCORING[tier].larry);
      expect(rows[1].r_jinxed).toBe(1);
      expect(rows[4].r_lone).toBe(tier === 'coin' ? 0 : 1);
    });
  }

  it('gives Larry the sweep bonus when every normal player matched', async () => {
    const { table } = await reveal(4, 2, 'easy', 'standard', { 1: 0, 2: 0, 3: 0, 4: 0 });
    const rows = await playerRows(hub, table.lobby);
    expect(rows[1].r_score).toBe(3 * SCORING.easy.larry + BONUS.sweep);
    expect(rows.filter((_: any, index: number) => index !== 1).every((row: any) => row.r_score === 0)).toBe(true);
  });

  it('adds the Mystery bonus for avoiders', async () => {
    const { table } = await reveal(3, 3, 'medium', 'mystery', { 1: 1, 2: 0, 3: 0 });
    const rows = await playerRows(hub, table.lobby);
    expect(rows[0].r_score).toBe(SCORING.medium.avoider + BONUS.mystery);
    expect(rows[1].r_score).toBe(0);
    expect(rows[2].r_score).toBe(SCORING.medium.larry);
  });

  it('treats typed aliases as the same word as their canonical spelling', async () => {
    const [alias] = await hub.sql<{ question_id: string; canonical: string; alias: string }>(
      `select question_id, canonical, alias from game_private.jinx_answers where alias <> canonical order by question_id, alias limit 1`);
    const table = await startedTable(hub, 3);
    await scenario(table, { larry: 1, qid: alias.question_id });
    await lock(table, 1, alias.canonical);
    await lock(table, 2, alias.alias);
    const done = await lock(table, 3, (await canonicalWords(hub, alias.question_id)).find(word => word !== alias.canonical) as string);
    expect(done.match.phase).toBe('reveal');
    const larryGroup = done.match.reveal.groups.find((group: any) => group.word === alias.canonical);
    expect(larryGroup.count).toBe(2);
    const rows = await playerRows(hub, table.lobby);
    expect(rows[1].r_jinxed).toBe(1);
  });

  it('shows the Standard reveal in full', async () => {
    const { view, words } = await reveal(4, 1, 'easy', 'standard', { 1: 0, 2: 0, 3: 1, 4: 1 });
    expect(view.match.reveal.larry_word).toBe(words[0]);
    expect(view.match.larry_seat).toBe(1);
    const larryGroup = view.match.reveal.groups.find((group: any) => group.larry);
    expect(larryGroup.seats).toEqual([1, 2]);
    expect(view.match.reveal.deltas['1']).toBe(SCORING.easy.larry);
    expect(view.match.scores.map((item: any) => item.score)).toEqual([SCORING.easy.larry, 0, SCORING.easy.avoider + BONUS.pack, SCORING.easy.avoider + BONUS.pack]);
  });
});

describe('finishing a match', () => {
  it('plays a full match, closes the lobby and names the winners', async () => {
    const table = await startedTable(hub, 4, { rounds: 5, questions: 3 });
    const view = await playMatch(table);
    expect(view.match.phase).toBe('finished');
    expect(view.lobby_status).toBe('finished');
    const best = Math.max(...view.match.scores.map((item: any) => item.score));
    expect(view.match.final.winners).toEqual(view.match.scores.filter((item: any) => item.score === best).map((item: any) => item.seat));
    expect(view.match.final.awards).toHaveProperty('best_larry');
    const rows = await playerRows(hub, table.lobby);
    expect(rows.reduce((sum: number, row: any) => sum + row.score, 0)).toBeGreaterThan(0);
    expect(rows.every((row: any) => row.r_score === 0)).toBe(true);
  });

  it('shares the win on a tie and omits awards nobody earned', async () => {
    const table = await startedTable(hub, 3);
    await hub.sql(`update game_private.jinx_matches set round = rounds, phase = 'round_end', phase_ends_at = now() - interval '1 second' where lobby_id = $1`, [table.lobby]);
    await hub.sql(`update game_private.jinx_players set score = case seat when 1 then 9 when 2 then 9 else 4 end, as_larry = case seat when 2 then 7 else 0 end, jinxed = 0, lone = case seat when 1 then 2 when 3 then 2 else 0 end where lobby_id = $1`, [table.lobby]);
    const view = await hub.view(table.host, table.lobby);
    expect(view.match.phase).toBe('finished');
    expect(view.match.final.winners).toEqual([1, 2]);
    expect(view.match.final.awards.best_larry).toEqual({ seats: [2], value: 7 });
    expect(view.match.final.awards.jinx_magnet).toBeNull();
    expect(view.match.final.awards.lone_wolf).toEqual({ seats: [1, 3], value: 2 });
  });

  it('refuses further answers once finished', async () => {
    const table = await startedTable(hub, 3, { rounds: 5 });
    const view = await playMatch(table);
    const after = await hub.act(table.host, table.lobby, view.match.rev, 'submit', { answer: 'cat' });
    expect(after.stale).toBe(true);
    expect(after.match.phase).toBe('finished');
  });
});
