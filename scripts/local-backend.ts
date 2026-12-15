// Test-only stand-in for local Supabase when Docker is unavailable. It replays
// every Game Hub migration into PGlite (tests/sql/harness.ts) and answers the
// few endpoints the hub page uses: anonymous sign-in, the current user,
// PostgREST RPC calls and the lobby_summaries list. Calls run as the
// `authenticated` role with the caller's claims, so the real grants, RLS and
// SQL rules apply. Tokens are unsigned and only valid against this server.
// Never point a deployed build at it.
//   node scripts/local-backend.ts   (listens on http://127.0.0.1:54321)
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Hub } from '../tests/sql/harness.ts';

const hub = await Hub.open();
let chain: Promise<unknown> = Promise.resolve();
const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
  const next = chain.then(task, task);
  chain = next.catch(() => {});
  return next;
};

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function session(id: string) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: id, session_id: id, role: 'authenticated', aud: 'authenticated', exp, is_anonymous: true })}.x`;
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: `refresh-${id}` };
}
function claims(request: IncomingMessage): string | null {
  const token = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return /^[0-9a-f-]{36}$/.test(payload.sub) ? payload.sub : null;
  } catch { return null; }
}
async function user(id: string) {
  const [row] = await exclusive(() => hub.sql(`select id, raw_user_meta_data from auth.users where id=$1`, [id]));
  if (!row) return null;
  return { id: row.id, aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {},
    user_metadata: row.raw_user_meta_data ?? {}, created_at: new Date().toISOString(), identities: [] };
}
async function body(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  return text ? JSON.parse(text) : {};
}
function send(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(value === undefined ? '' : JSON.stringify(value));
}

async function asGuest<T>(id: string, sql: string, params: unknown[]) {
  return exclusive(async () => {
    await hub.db.query(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub: id, session_id: id, role: 'authenticated' })]);
    await hub.db.exec('set role authenticated');
    try { return (await hub.db.query<T>(sql, params)).rows; }
    finally {
      await hub.db.exec('reset role');
      await hub.db.query(`select set_config('request.jwt.claims','',false)`);
    }
  });
}

const server = createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  if (request.method === 'OPTIONS') return send(response, 204, undefined);
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  try {
    if (url.pathname === '/auth/v1/signup' && request.method === 'POST') {
      const input = await body(request);
      const id = crypto.randomUUID();
      await exclusive(async () => {
        await hub.db.query(`insert into auth.users values($1,$2,null,null)`, [id, JSON.stringify(input.data ?? {})]);
        await hub.db.query(`insert into auth.sessions values($1,$1,null)`, [id]);
      });
      return send(response, 200, { ...session(id), user: await user(id) });
    }
    if (url.pathname === '/auth/v1/token' && request.method === 'POST') {
      const input = await body(request);
      const id = String(input.refresh_token ?? '').replace('refresh-', '');
      const found = /^[0-9a-f-]{36}$/.test(id) ? await user(id) : null;
      return found ? send(response, 200, { ...session(id), user: found }) : send(response, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
    }
    if (url.pathname === '/auth/v1/logout') return send(response, 204, undefined);
    const id = claims(request);
    if (url.pathname === '/auth/v1/user') {
      if (!id) return send(response, 401, { code: 401, msg: 'Invalid token' });
      if (request.method === 'PUT') {
        const input = await body(request);
        await exclusive(() => hub.db.query(`update auth.users set raw_user_meta_data=coalesce(raw_user_meta_data,'{}')||$2 where id=$1`, [id, JSON.stringify(input.data ?? {})]));
      }
      const found = await user(id);
      return found ? send(response, 200, found) : send(response, 401, { code: 401, msg: 'User not found' });
    }
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (rpc && request.method === 'POST') {
      if (!id) return send(response, 401, { code: 'PGRST301', message: 'JWT required' });
      const input = await body(request);
      const names = Object.keys(input).filter(name => /^p_[a-z_]+$/.test(name));
      const args = names.map((name, i) => `${name}=>$${i + 1}`).join(',');
      const values = names.map(name => (input[name] !== null && typeof input[name] === 'object' ? JSON.stringify(input[name]) : input[name]));
      try {
        const rows = await asGuest<{ value: unknown }>(id, `select public.${rpc[1]}(${args}) as value`, values);
        return send(response, 200, rows[0]?.value ?? null);
      } catch (error) {
        const e = error as { code?: string; message: string };
        const status = e.code === 'PT401' ? 401 : e.code === '42501' ? 403 : e.code === 'PT429' ? 429 : 400;
        return send(response, status, { code: e.code, message: e.message, details: null, hint: null });
      }
    }
    if (url.pathname === '/rest/v1/lobby_summaries' && request.method === 'GET') {
      if (!id) return send(response, 401, { code: 'PGRST301', message: 'JWT required' });
      const columns = (url.searchParams.get('select') ?? '*').split(',').filter(c => /^[a-z_]+$/.test(c));
      const where: string[] = [];
      const params: unknown[] = [];
      for (const [key, value] of url.searchParams) {
        if (/^[a-z_]+$/.test(key) && value.startsWith('eq.') && !['select', 'order', 'limit'].includes(key)) {
          params.push(value.slice(3));
          where.push(`${key}=$${params.length}`);
        }
      }
      const order = (url.searchParams.get('order') ?? 'created_at.desc').match(/^([a-z_]+)\.(asc|desc)$/);
      const limit = Math.min(100, Number(url.searchParams.get('limit') ?? 25));
      const rows = await asGuest(id, `select ${columns.length ? columns.join(',') : '*'} from public.lobby_summaries
        ${where.length ? 'where ' + where.join(' and ') : ''} ${order ? `order by ${order[1]} ${order[2]}` : ''} limit ${limit}`, params);
      return send(response, 200, rows);
    }
    send(response, 404, { message: 'Not supported by the local test backend.' });
  } catch (error) {
    send(response, 500, { message: (error as Error).message });
  }
});
// Minute cleanup, as pg_cron would run it.
setInterval(() => void exclusive(() => hub.db.query('select game_private.sweep_lobbies()')).catch(() => {}), 60000);
server.listen(54321, '127.0.0.1', () => console.log('Local test backend on http://127.0.0.1:54321'));
