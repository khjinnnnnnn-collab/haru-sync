// 아이폰 단축어가 보낸 건강 기록을 받아 두었다가 루틴 트래커에 건네준다.
// 주소 /s/<열쇠>를 아는 사람만 읽고 쓸 수 있다. 열쇠는 앱이 무작위로 만든다.
import { DurableObject } from 'cloudflare:workers';

const HEAD = { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };
const reply = (body, status = 200) => Response.json(body, { status, headers: HEAD });
const MAX = 1_000_000, KEEP = 60, DAYS = 14;

export class Box extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS posts (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, text TEXT NOT NULL)');
  }
  add(text) {
    this.sql.exec('INSERT INTO posts (at, text) VALUES (?, ?)', Date.now(), text);
    this.sql.exec('DELETE FROM posts WHERE seq <= (SELECT MAX(seq) FROM posts) - ? OR at < ?', KEEP, Date.now() - DAYS * 864e5);
  }
  list(after) { return this.sql.exec('SELECT seq, at, text FROM posts WHERE seq > ? ORDER BY seq LIMIT 20', after).toArray(); }
  clear() { this.sql.exec('DELETE FROM posts'); }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...HEAD, 'access-control-allow-methods': 'GET, POST, DELETE', 'access-control-allow-headers': 'content-type' } });
    const url = new URL(req.url), key = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{32,64})$/)?.[1];
    if (!key) return reply({ app: 'haru-sync' }, url.pathname === '/' ? 200 : 404);
    const box = env.BOX.get(env.BOX.idFromName(key));
    if (req.method === 'GET') return reply({ posts: await box.list(Math.max(0, parseInt(url.searchParams.get('after')) || 0)) });
    if (req.method === 'DELETE') { await box.clear(); return reply({ ok: true }); }
    if (req.method !== 'POST') return reply({ error: 'method' }, 405);
    if (+req.headers.get('content-length') > MAX) return reply({ error: 'too large' }, 413);
    let text = await req.text();
    if (text.length > MAX) return reply({ error: 'too large' }, 413);
    try { const j = JSON.parse(text); if (typeof j?.t === 'string') text = j.t; } catch {}
    if (!/(^|\n)\s*(run_start|kcal|steps)\s*=/.test(text)) return reply({ error: '건강 기록이 없어요' }, 400);
    await box.add(text);
    return reply({ ok: true });
  },
};
