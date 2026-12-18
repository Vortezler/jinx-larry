// Replays every Game Hub migration (the hub's own plus the Don't Jinx Larry one)
// in an in-process Postgres (PGlite) with the same minimal Auth/Realtime/cron
// stubs the hub's upgrade replay uses, so the server rules can be tested without
// Docker. Set HUB_DIR to point at a different hub checkout.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const hubDir = resolve(process.env.HUB_DIR ?? join(import.meta.dirname, '../../../../../Game-Hub-jinx-larry'));
const migrations = join(hubDir, 'supabase/migrations');

const bootstrap = `
create role anon; create role authenticated; create role service_role;
create schema auth; create schema realtime; create schema extensions; create schema cron;
create extension pgcrypto with schema extensions;
create table auth.users(id uuid primary key,raw_user_meta_data jsonb,deleted_at timestamptz,banned_until timestamptz);
create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id),not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$select nullif(current_setting('request.jwt.claims',true),'')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create table realtime.messages(extension text, topic text);
create function realtime.topic() returns text language sql as $$select ''::text$$;
create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
create publication supabase_realtime;
grant usage on schema auth to anon, authenticated;
`;

export interface Guest { id: string; name: string; connection: string }

export class Hub {
  readonly db: PGlite;
  private constructor(db: PGlite) { this.db = db; }

  /** Replays all migrations. `playable` mirrors the enable migration. Pass null to keep whatever the hub migrations set. */
  static async open(playable: boolean | null = true): Promise<Hub> {
    if (!existsSync(migrations)) throw new Error(`Hub migrations not found at ${migrations}. Set HUB_DIR.`);
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(bootstrap);
    const files = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = readFileSync(join(migrations, file), 'utf8').split('\n')
        .filter(line => !line.startsWith('create extension if not exists pg_cron') && !line.startsWith('select cron.schedule('))
        .join('\n');
      try { await db.exec(sql); }
      catch (error) { throw new Error(`${file}: ${(error as Error).message}`); }
    }
    if (playable !== null) await db.exec(`update public.game_catalog set playable=${playable} where id='jinx-larry'`);
    return new Hub(db);
  }

  async guest(name: string): Promise<Guest> {
    const id = crypto.randomUUID();
    await this.db.query(`insert into auth.users values($1,$2,null,null)`, [id, JSON.stringify({ display_name: name })]);
    await this.db.query(`insert into auth.sessions values($1,$1,null)`, [id]);
    return { id, name, connection: crypto.randomUUID() };
  }

  /** Runs one statement as an authenticated guest, like a PostgREST RPC. */
  async as<T = any>(guest: Guest, sql: string, params: unknown[] = []): Promise<T> {
    await this.db.query(`select set_config('request.jwt.claims',$1,false)`,
      [JSON.stringify({ sub: guest.id, session_id: guest.id, role: 'authenticated' })]);
    await this.db.exec('set role authenticated');
    try {
      const result = await this.db.query<{ value: T }>(sql, params);
      return result.rows[0]?.value as T;
    } finally {
      await this.db.exec('reset role');
      await this.db.query(`select set_config('request.jwt.claims','',false)`);
    }
  }

  /** Runs one statement with no sign-in at all (the anon role). */
  async anon<T = any>(sql: string, params: unknown[] = []): Promise<T> {
    await this.db.query(`select set_config('request.jwt.claims','',false)`);
    await this.db.exec('set role anon');
    try {
      const result = await this.db.query<{ value: T }>(sql, params);
      return result.rows[0]?.value as T;
    } finally {
      await this.db.exec('reset role');
    }
  }

  room(guest: Guest, action: string, extra: Record<string, unknown> = {}) {
    const names = Object.keys(extra);
    const args = ['p_action=>$1', 'p_game=>$2', ...names.map((name, i) => `${name}=>$${i + 3}`)];
    return this.as(guest, `select public.room_action(${args.join(',')}) as value`, [action, 'jinx-larry', ...names.map(n => extra[n])]);
  }

  view(guest: Guest, lobby: string) {
    return this.as(guest, `select public.jinx_view($1) as value`, [lobby]);
  }

  act(guest: Guest, lobby: string, revision: number | null, action: string, payload: unknown = null) {
    return this.as(guest, `select public.jinx_action($1,$2,$3,$4::jsonb) as value`, [lobby, revision, action, payload === null ? null : JSON.stringify(payload)]);
  }

  /** Trusted test-only access, standing in for the database owner. */
  async sql<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.db.query<T>(sql, params)).rows;
  }
}

export interface Table {
  hub: Hub;
  lobby: string;
  guests: Guest[];
  host: Guest;
}

/** A lobby with `count` connected players, not started. */
export async function openLobby(hub: Hub, count: number): Promise<Table> {
  const guests: Guest[] = [];
  for (let i = 0; i < count; i++) guests.push(await hub.guest(`P${i + 1}`));
  const host = guests[0];
  const lobby: string = await hub.room(host, 'create', { p_connection: host.connection, p_visibility: 'public' });
  for (const guest of guests.slice(1)) await hub.room(guest, 'join', { p_lobby: lobby, p_connection: guest.connection });
  return { hub, lobby, guests, host };
}

/** A started match. Seat n belongs to guests[n - 1]. */
export async function startedTable(hub: Hub, count: number, settings: Record<string, unknown> = {}): Promise<Table> {
  const table = await openLobby(hub, count);
  if (Object.keys(settings).length) await hub.act(table.host, table.lobby, null, 'configure', settings);
  await hub.room(table.host, 'start', { p_lobby: table.lobby });
  return table;
}

/** Lets the current phase's timer run out so the next view advances it. */
export async function expire(hub: Hub, lobby: string): Promise<void> {
  await hub.sql(`update game_private.jinx_matches set phase_ends_at = now() - interval '1 second' where lobby_id = $1`, [lobby]);
}

/** Moves a started match straight to the question phase of its first question. */
export async function toQuestion(table: Table): Promise<any> {
  await expire(table.hub, table.lobby);
  return table.hub.view(table.host, table.lobby);
}

/** The seat number of a guest in a match, read from the owner's tables. */
export async function seatOf(hub: Hub, lobby: string, guest: Guest): Promise<number> {
  return (await hub.sql<{ seat: number }>(`select seat from game_private.jinx_players where lobby_id=$1 and user_id=$2`, [lobby, guest.id]))[0].seat;
}
