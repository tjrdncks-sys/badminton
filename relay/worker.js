// 3D 배드민턴 복식의 중계 서버 (Cloudflare Workers + Durable Objects, 무료 요금제)
// 두 기기를 직접 잇지 못할 때만 쓴다. 방 번호마다 방이 하나씩 있고, 두 사람의 말을 저장하지 않고 그대로 건네준다.
import { DurableObject } from 'cloudflare:workers';

const ORIGIN = /^(https:\/\/tjrdncks-sys\.github\.io|file:\/\/|null|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;   // 웹 주소, 앱, 내 PC 시험

export default {
  async fetch(req, env) {
    const m = /^\/v1\/(\d{6})$/.exec(new URL(req.url).pathname);
    if (!m) return new Response('badminton relay');
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    if (!ORIGIN.test(req.headers.get('Origin') || '')) return new Response('forbidden', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));   // 기다리는 동안에는 잠들어 있는다
  }
  who(role) { return this.ctx.getWebSockets(role).find(w => w.readyState === 1 && !w.deserializeAttachment().old); }
  end(ws, code) { ws.serializeAttachment({ ...ws.deserializeAttachment(), old: true }); try { ws.close(code); } catch (e) {} }

  async fetch(req) {
    const q = new URL(req.url).searchParams, as = q.get('as') === 'host' ? 'host' : 'guest';
    const k = (q.get('k') || '').replace(/[^\w-]/g, '').slice(0, 40), v = (q.get('v') || '').replace(/\D/g, '').slice(0, 4);
    const [client, ws] = Object.values(new WebSocketPair()), old = this.who(as);
    const no = as === 'guest' && !this.who('host') ? 4004 : old && old.deserializeAttachment().k !== k ? (as === 'host' ? 4009 : 4003) : 0;   // 방 없음 · 이미 있는 번호 · 꽉 참
    this.ctx.acceptWebSocket(ws, [as]); ws.serializeAttachment({ as, k, v, go: false, old: !!no });
    if (no) ws.close(no); else { if (old) this.end(old, 4000); ws.send('!ok'); }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, d) {
    const me = ws.deserializeAttachment(); if (me.old || typeof d !== 'string' || !d || d.length > 16000) return;
    const host = me.as === 'host', to = this.who(host ? 'guest' : 'host'); if (!to) return;
    if (d[0] === '!') {
      if (d === '!go' && !host) { ws.serializeAttachment({ ...me, go: true }); to.send('!go ' + me.k + ' ' + me.v); }
      if (d === '!kick' && host) this.end(to, 4001);
    } else if (host ? to.deserializeAttachment().go : me.go) to.send(d);
  }

  webSocketClose(ws) {
    const me = ws.deserializeAttachment(); if (!me || me.old) return; this.end(ws, 1000);
    const other = this.who(me.as === 'host' ? 'guest' : 'host'); if (!other) return;
    if (me.as === 'host') this.end(other, 4001); else if (me.go) other.send('!gone');
  }
  webSocketError(ws) { this.webSocketClose(ws); }
}
