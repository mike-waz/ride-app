// Finds the way from wherever the rider is to the route, and back again at the end, using roads saved in the ride file.
// Runs on the phone with no signal. The unpaved middle of the ride is never changed.
import { Guide, dist, bearing, angle } from './engine.js';
const ONEWAY = 1, UNPAVED = 2, CIRCLE = 4, SMALL = 8, BIG = 16;
const TOUCH = 12, KEEP = .5; // metres from the route that count as on it; how much skipping a route mile costs
class Heap {
  a = [];
  push(k, v) { const a = this.a; let i = a.length; a.push([k, v]); while (i) { const p = (i - 1) >> 1; if (a[p][0] <= k) break; a[i] = a[p]; i = p; } a[i] = [k, v]; }
  pop() { const a = this.a, top = a[0], x = a.pop(), n = a.length; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && a[c + 1][0] < a[c][0]) c++; if (a[c][0] >= x[0]) break; a[i] = a[c]; i = c; } a[i] = x; } return top; }
}
export class Net {
  constructor(net) {
    this.P = []; this.out = []; this.in = []; this.segs = []; const at = new Map();
    for (const [name, flags, ...d] of net.ways) {
      let x = 0, y = 0, last = -1;
      for (let i = 0; i < d.length; i += 2) {
        x += d[i]; y += d[i + 1]; const k = x + ',' + y; let n = at.get(k);
        if (n === undefined) { n = this.P.length; at.set(k, n); this.P.push([x / 1e6, y / 1e6]); this.out.push([]); this.in.push([]); }
        if (last >= 0 && last !== n) { const s = { a: last, b: n, len: dist(this.P[last], this.P[n]), name: net.names[name], flags }; s.cost = s.len * (flags & SMALL ? 1.25 : flags & BIG ? 1.15 : 1); this.segs.push(s);
          this.link(last, n, s); if (!(flags & ONEWAY)) this.link(n, last, s); }
        last = n;
      }
    }
  }
  link(a, b, s) { this.out[a].push([b, s]); this.in[b].push([a, s]); }
  snap(p) {
    const kx = Math.cos(p[1] * Math.PI / 180); let best = null, bd = Infinity;
    for (const s of this.segs) { const a = this.P[s.a], b = this.P[s.b], ax = (a[0] - p[0]) * kx, ay = a[1] - p[1], dx = (b[0] - a[0]) * kx, dy = b[1] - a[1], u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))), d = (ax + u * dx) ** 2 + (ay + u * dy) ** 2;
      if (d < bd) { bd = d; best = { s, u, p: [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])] }; } }
    return best && { ...best, d: dist(best.p, p) };
  }
  // Costs from a place to every road point, or to the place from everywhere when back is set.
  spread({ s, u, p }, back, heading) {
    const cost = new Float64Array(this.P.length).fill(Infinity), from = new Array(this.P.length), h = new Heap(), go = back ? this.in : this.out;
    const open = (n, part) => { let c = s.cost * part; if (heading != null && Math.abs(angle(heading, bearing(p, this.P[n]))) > 120) c += 500; // rather carry on than turn around
      cost[n] = c; from[n] = [-1, s]; h.push(c, n); };
    if (back || !(s.flags & ONEWAY)) open(s.a, u);
    if (!back || !(s.flags & ONEWAY)) open(s.b, 1 - u);
    while (h.a.length) { const [c, n] = h.pop(); if (c > cost[n]) continue; for (const [m, e] of go[n]) if (c + e.cost < cost[m]) { cost[m] = c + e.cost; from[m] = [n, e]; h.push(cost[m], m); } }
    return { cost, from, p };
  }
  // The path as [{p, n, seg that leads on from here}], in riding order
  path(f, n, back) { const r = []; for (let seg = null; n !== -1;) { const [m, e] = f.from[n]; r.push({ n, p: this.P[n], seg: back ? e : seg }); seg = e; n = m; if (n === -1) r.push({ n, p: f.p, seg: back ? null : e }); } return back ? r : r.reverse(); }
}
const cache = new WeakMap(), net = ride => { let n = cache.get(ride.net); if (!n) cache.set(ride.net, n = new Net(ride.net)); return n; };

// Where road points touch the route, in miles along it
function touches(N, g, lo, hi, pick) {
  const C = 60, grid = new Map(), out = [];
  for (let i = 1; i < g.P.length; i++) { if (g.M[i] < lo || g.M[i - 1] > hi) continue; const a = g.P[i - 1], b = g.P[i], k = Math.ceil((g.M[i] - g.M[i - 1]) / 30) || 1, seen = new Set();
    for (let j = 0; j <= k; j++) { const c = Math.round((a[0] + (b[0] - a[0]) * j / k) / C) * 1e5 + Math.round((a[1] + (b[1] - a[1]) * j / k) / C); if (!seen.has(c)) { seen.add(c); grid.has(c) ? grid.get(c).push(i) : grid.set(c, [i]); } } }
  N.P.forEach((p, n) => { const q = g.xy(p), cx = Math.round(q[0] / C), cy = Math.round(q[1] / C); let best = null;
    for (let dx = -1; dx < 2; dx++) for (let dy = -1; dy < 2; dy++) for (const i of grid.get((cx + dx) * 1e5 + cy + dy) || []) {
      const a = g.P[i - 1], b = g.P[i], x = b[0] - a[0], y = b[1] - a[1], l = x * x + y * y; if (!l) continue;
      const u = Math.max(0, Math.min(1, ((q[0] - a[0]) * x + (q[1] - a[1]) * y) / l)), d = Math.hypot(a[0] + u * x - q[0], a[1] + u * y - q[1]), m = g.M[i - 1] + u * Math.sqrt(l);
      if (d < TOUCH && m >= lo && m <= hi && (!best || (pick === 'first' ? m < best.m : m > best.m))) best = { n, m, d };
    }
    if (best) out.push(best); });
  return out;
}
const merge = (S, add) => { for (const s of add) { if (s[1] - s[0] < .5) continue; const l = S.at(-1); if (l && l[2] === s[2]) l[1] = s[1]; else S.push([...s]); } return S; };
const kind = d => { const a = Math.abs(d), s = d < 0 ? 'left' : 'right'; return a < 60 ? 'bear-' + s : a < 125 ? s : a < 165 ? 'sharp-' + s : 'uturn'; };

/** The same ride, starting at p and finishing at home. Null when it can't help: no saved roads, too far away, or already at the start. */
export function startFrom(ride, p, { heading = null, home = p } = {}) {
  if (!ride.net) return null;
  const g = new Guide(ride), un = ride.surfaces.filter(s => s[2] !== 'paved'), F = un.length ? un[0][0] : g.total * .4, L = un.length ? un.at(-1)[1] : g.total * .6;
  const near = g.locate(p); if (dist(p, ride.line[0]) < 150 || (near.d < 46 && near.along > F && near.along < L)) return null;
  const N = net(ride), a = N.snap(p), z = N.snap(home); if (!a || a.d > 800 || !z || z.d > 800) return null;
  const A = N.spread(a, false, heading), Z = N.spread(z, true), least = (T, f) => T.reduce((b, t) => { const c = f(t); return c < b.c ? { ...t, c } : b; }, { c: Infinity });
  const J = least(touches(N, g, 0, F, 'first'), t => A.cost[t.n] - KEEP * t.m + t.d * 3), K = least(touches(N, g, L, g.total, 'last'), t => Z.cost[t.n] + KEEP * t.m + t.d * 3);
  if (J.c === Infinity || K.c === Infinity) return null;
  const lead = N.path(A, J.n), tail = N.path(Z, K.n, true), line = [], mark = [];
  const add = (q, x) => { if (line.length && dist(line.at(-1), q) < .3) { Object.assign(mark.at(-1), x); return; } line.push(q); mark.push({ ...x }); };
  lead.forEach((x, i) => add(x.p, i < lead.length - 1 ? { ...x } : { join: true }));
  ride.line.forEach((q, i) => { if (g.M[i] > J.m + 1 && g.M[i] < K.m - 1) add(q, {}); });
  tail.forEach((x, i) => add(x.p, i ? { ...x } : { ...x, leave: true }));
  const G = new Guide({ line }), M = G.M, ji = mark.findIndex(m => m.join), ki = mark.findLastIndex(m => m.leave), a0 = M[ji], z0 = M[ki], shift = m => m <= J.m ? a0 : m >= K.m ? z0 : a0 + (m - J.m) / (K.m - J.m) * (z0 - a0);
  // Road names along the added parts. A very short piece takes the name of the road after it, so a jog is one turn.
  const runs = (i0, i1) => { const r = []; for (let i = i0; i < i1; i++) { const s = mark[i].seg, n = s.flags & CIRCLE ? '(circle)' : s.name || 'the next road'; if (r.at(-1)?.[2] === n) r.at(-1)[1] = M[i + 1]; else r.push([M[i], M[i + 1], n]); }
    for (let i = 1; i < r.length - 1;) if (r[i][1] - r[i][0] < 56 && r[i][2] !== '(circle)') { r[i + 1][0] = r[i][0]; r.splice(i, 1); } else i++; return r; };
  const R1 = runs(0, ji), R2 = runs(ki, line.length - 1), turns = [];
  const bend = (m, r = 45) => { const b = G.at(m), x = G.at(m - r), y = G.at(m + r); return dist(x, b) < 2 || dist(y, b) < 2 ? 0 : angle(bearing(x, b), bearing(b, y)); };
  const put = (m, deg, road, type = kind(deg)) => { if (!turns.length || m - turns.at(-1).m > 30) turns.push({ m: Math.round(m * 10) / 10, type, road, ...(type === 'circle' ? { deg: Math.round(deg) } : {}) }); };
  const routeRoad = m => (ride.roads.find(r => m < r[1]) || ride.roads.at(-1))[2];
  const walk = (R, i0, i1, next) => R.forEach(([from, to, name], k) => {
    if (name === '(circle)') return put(from, bend((from + to) / 2, (to - from) / 2 + 45), R[k + 1]?.[2] || next, 'circle');
    const d = k && R[k - 1][2] !== '(circle)' ? bend(from) : 0; if (Math.abs(d) >= 35) put(from, d, name);
    for (let i = i0 + 1; i < i1; i++) { if (M[i] < from + 20 || M[i] > to - 5 || N.out[mark[i].n]?.length < 3) continue; // same road, but it turns where another carries straight on
      const t = bend(M[i]); if (Math.abs(t) < 35) continue; const inb = bearing(G.at(M[i] - 30), line[i]);
      if (N.out[mark[i].n].some(([n]) => dist(N.P[n], line[i + 1]) > 1 && dist(N.P[n], line[i - 1]) > 1 && Math.abs(angle(inb, bearing(line[i], N.P[n]))) < Math.abs(t) - 20)) put(M[i], t, name); } });
  walk(R1, 0, ji, routeRoad(J.m));
  if (a0 > 20 && R1.at(-1)?.[2] !== '(circle)') { const d = bend(a0); if (Math.abs(d) >= 35) put(a0, d, routeRoad(J.m + 60)); }
  for (const t of ride.turns) if (t.m > J.m + 25 && t.m < K.m - 25) turns.push({ ...t, m: Math.round(shift(t.m) * 10) / 10 });
  if (M.at(-1) - z0 > 20 && R2.length && R2[0][2] !== '(circle)') { const d = bend(z0); if (Math.abs(d) >= 35) put(z0, d, R2[0][2]); }
  walk(R2, ki, line.length - 1, 'home');
  turns.sort((x, y) => x.m - y.m);
  const ground = (i0, i1) => mark.slice(i0, i1).map((m, i) => [M[i0 + i], M[i0 + i + 1], m.seg.flags & UNPAVED ? 'gravel' : 'paved']);
  const mid = S => S.filter(s => s[1] > J.m && s[0] < K.m).map(s => [shift(s[0]), shift(s[1]), s[2]]), last = S => { S.at(-1)[1] = M.at(-1); return S; };
  return { ...ride, line, turns, surfaces: last(merge([], [...ground(0, ji), ...mid(ride.surfaces), ...ground(ki, line.length - 1)])),
    roads: last(merge([], [...R1, ...mid(ride.roads), ...R2].filter(r => r[2] !== '(circle)'))), lead: a0, join: J.m, leave: K.m, tail: z0 };
}
/** Place on the original route, in metres, for a place on a ride made by startFrom */
export const routeMetres = (r, m) => r.lead == null ? m : m < r.lead || m > r.tail ? null : r.join + (m - r.lead) / (r.tail - r.lead) * (r.leave - r.join);
