// Route guidance with no screen or phone parts, so it can be tested on its own.
const R = 6371008.8, rad = Math.PI / 180;
export const MI = 1609.344, FT = 0.3048;
export const OFF_M = 150 * FT, OFF_SECONDS = 5, REPEAT_SECONDS = 60;
export function dist(a, b) {
  const x = (b[0] - a[0]) * rad * Math.cos((a[1] + b[1]) / 2 * rad), y = (b[1] - a[1]) * rad;
  return Math.hypot(x, y) * R;
}
export function bearing(a, b) {
  const x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * rad), y = b[1] - a[1];
  return (Math.atan2(x, y) / rad + 360) % 360;
}
export const angle = (a, b) => ((b - a) % 360 + 540) % 360 - 180;

const TURN_WORDS = {
  left: 'turn left', right: 'turn right', 'bear-left': 'bear left', 'bear-right': 'bear right',
  'sharp-left': 'make a sharp left', 'sharp-right': 'make a sharp right', uturn: 'turn around', circle: 'go through the circle',
};
export const side = t => t.type === 'uturn' ? 'around' : t.type === 'circle' ? (t.deg < 0 ? 'left' : 'right') : t.type.split('-').pop();
export const turnWords = t => TURN_WORDS[t.type] + (t.type === 'uturn' ? (t.note ? `. ${t.note}` : '') : ` onto ${t.road}`);
export function miles(m, spoken) {
  const mi = m / MI;
  if (m < 290) { // under about 950 feet
    const ft = Math.max(50, Math.round(m / FT / 50) * 50);
    return spoken ? `${ft} feet` : `${ft} ft`;
  }
  const v = mi < 9.95 ? mi.toFixed(1) : String(Math.round(mi));
  if (!spoken) return `${v} mi`;
  if (v === '0.2' || v === '0.3') return 'a quarter mile';
  if (v === '0.5') return 'half a mile';
  return v === '1.0' ? '1 mile' : `${v.replace(/\.0$/, '')} miles`;
}
const KIND = { paved: 'Pavement', gravel: 'Gravel', rough: 'Rough' };

export class Guide {
  constructor(ride) {
    this.ride = ride;
    const L = ride.line, lat0 = L[0][1];
    this.kx = rad * R * Math.cos(lat0 * rad); this.ky = rad * R; this.o = L[0];
    this.P = L.map(p => this.xy(p));
    this.M = [0];
    for (let i = 1; i < L.length; i++) this.M.push(this.M[i - 1] + Math.hypot(this.P[i][0] - this.P[i - 1][0], this.P[i][1] - this.P[i - 1][1]));
    this.total = this.M[this.M.length - 1];
    this.reset();
  }
  reset() {
    this.along = null; this.joined = false; this.off = false; this.offSince = null; this.offCount = 0; this.backCount = 0;
    this.lastAlert = 0; this.silenced = false; this.peak = 0; this.wrongSince = null; this.wrong = false; this.said = new Set(); this.done = false;
  }
  xy(p) { return [(p[0] - this.o[0]) * this.kx, (p[1] - this.o[1]) * this.ky]; }
  ll(q) { return [q[0] / this.kx + this.o[0], q[1] / this.ky + this.o[1]]; }
  at(m) {
    m = Math.max(0, Math.min(this.total, m));
    let lo = 1, hi = this.M.length - 1;
    while (lo < hi) { const k = (lo + hi) >> 1; if (this.M[k] < m) lo = k + 1; else hi = k; }
    const a = this.P[lo - 1], b = this.P[lo], d = this.M[lo] - this.M[lo - 1] || 1, u = (m - this.M[lo - 1]) / d;
    return this.ll([a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])]);
  }
  // Nearest place on the route. Prefers carrying on from the last place, since loops reuse roads.
  locate(p, heading, moving) {
    const q = this.xy(p); let best = null;
    for (let i = 1; i < this.P.length; i++) {
      const a = this.P[i - 1], b = this.P[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      if (!l2) continue;
      const u = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2));
      const nx = a[0] + u * dx, ny = a[1] + u * dy, d = Math.hypot(nx - q[0], ny - q[1]);
      if (best && d > best.cost) continue;
      const along = this.M[i - 1] + u * Math.sqrt(l2), dir = (Math.atan2(dx, dy) / rad + 360) % 360;
      let cost = d;
      const against = moving && heading != null && Math.abs(angle(heading, dir)) > 110;
      if (against) cost += 40;
      if (this.along != null) { const j = along - this.along; if (j < -120 || j > 1500) cost += 60; } 
      else cost += along / this.total * 60; // at the start, take the beginning of the loop, not the end
      if (!best || cost < best.cost) best = { cost, d, along, near: [nx, ny], dir, against };
    }
    best.near = this.ll(best.near);
    return best;
  }
  silence() { this.silenced = true; }
  // f: {p:[lon,lat], acc, heading, speed (m/s), t (seconds)}
  update(f, exploring = false) {
    const ev = [], moving = (f.speed || 0) > 2.5, b = this.locate(f.p, f.heading, moving), acc = f.acc || 10;
    const limit = Math.max(OFF_M, Math.min(acc, 100) * 1.5);
    if (!this.joined && b.d < 40) { this.joined = true; }
    if (b.d > limit) { this.offCount++; this.offSince ??= f.t; this.backCount = 0; }
    else if (b.d < 30 + Math.min(acc, 20)) { this.offSince = null; this.offCount = 0;
      const k = Math.abs(angle(f.heading ?? 0, b.dir)), lined = !moving || f.heading == null || k < 50 || k > 130; // just crossing the route isn't rejoining it
      this.backCount = lined ? this.backCount + 1 : 0;
    }
    if (this.joined && !exploring) {
      if (!this.off && this.offSince != null && this.offCount >= 3 && f.t - this.offSince >= OFF_SECONDS) {
        this.off = true; this.silenced = false; this.lastAlert = f.t; ev.push({ type: 'off' });
      } else if (this.off && !this.silenced && b.d > limit && f.t - this.lastAlert >= REPEAT_SECONDS) {
        this.lastAlert = f.t; ev.push({ type: 'off', again: true });
      }
    }
    if (this.off && this.backCount >= 2) { this.off = false; this.silenced = false; this.peak = b.along; ev.push({ type: 'back' }); }
    const on = b.d <= limit && !this.off;
    if (on) {
      if (this.along == null || Math.abs(b.along - this.along) > 1500) this.peak = b.along;
      this.along = b.along; this.peak = Math.max(this.peak, b.along);
    }
    // Riding the loop backwards: clearly losing ground for a while, facing the wrong way.
    if (on && !exploring && this.joined && moving && b.against && this.peak - b.along > 150) {
      this.wrongSince ??= f.t;
      if (!this.wrong && f.t - this.wrongSince >= 6) { this.wrong = true; ev.push({ type: 'wrong' }); }
    } else if (!b.against && moving) { if (this.wrong) this.peak = b.along; this.wrong = false; this.wrongSince = null; }

    const along = this.along ?? 0;
    const turn = this.ride.turns.find(t => t.m > along + 8) || null, toTurn = turn ? turn.m - along : null;
    const s = { ...b, along, on, off: this.off, joined: this.joined, turn, toTurn, left: this.total - along, wrong: this.wrong, ev };
    if (on && this.joined && !exploring && !this.wrong) {
      if (turn) {
        const i = this.ride.turns.indexOf(turn), prev = i ? this.ride.turns[i - 1].m : -1e9, near = Math.max(70, (f.speed || 0) * 6);
        const far = Math.max(400, (f.speed || 0) * 22);
        if (toTurn <= near && !this.said.has('n' + i)) {
          this.said.add('n' + i); this.said.add('f' + i);
          const nx = this.ride.turns[i + 1], w = turnWords(turn);
          ev.push({ type: 'turn', side: side(turn), say: w[0].toUpperCase() + w.slice(1) + (nx && nx.m - turn.m < 250 ? `, then ${turnWords(nx)}` : '') });
        } else if (toTurn <= far && toTurn > near * 1.4 && along > prev + 15 && !this.said.has('f' + i)) {
          this.said.add('f' + i); ev.push({ type: 'turn', far: true, side: side(turn), say: `In ${miles(toTurn, true)}, ${turnWords(turn)}` });
        }
      }
      this.ride.surfaces.forEach(([a, z, k], i) => {
        if (k === 'paved' || this.said.has('s' + i) || along < a - 800 || along > a) return;
        this.said.add('s' + i);
        const from = this.surfaceAt(along);
        if (from !== 'paved') return; // the strip already shows a change between rough and gravel
        ev.push({ type: 'surface', kind: k, say: `${k === 'rough' ? 'Rough road' : 'Gravel'} in ${miles(a - along, true)}` });
      });
      if (!this.done && this.total - along < 60 && this.peak > this.total * .5) { this.done = true; ev.push({ type: 'finish' }); }
    }
    return s;
  }
  surfaceAt(m) { return (this.ride.surfaces.find(s => m < s[1]) || this.ride.surfaces.at(-1))[2]; }
  roadAt(m) { return (this.ride.roads.find(s => m < s[1]) || this.ride.roads.at(-1))[2]; }
  strip(along, span = 10 * MI) {
    return this.ride.surfaces.filter(s => s[1] > along && s[0] < along + span)
      .map(s => ({ kind: s[2], from: (Math.max(s[0], along) - along) / span, to: (Math.min(s[1], along + span) - along) / span }));
  }
  surfaceText(along) {
    const S = this.ride.surfaces.filter(s => s[1] > along + 1);
    if (!S.length) return 'Finished';
    const [cur, next] = S, left = cur[1] - along;
    if (cur[2] === 'paved') return next ? `${KIND[next[2]]} in ${miles(left)}` : 'Paved the rest of the way';
    if (!next) return `${KIND[cur[2]]} to the end`;
    if (next[2] === 'paved') return `${KIND[cur[2]]} ${miles(left)}, then paved`;
    return `${KIND[cur[2]]} ${miles(left)}, then ${next[2]} ${miles(next[1] - next[0])}`;
  }
}

// Plays a ride along the route for practice and testing. detours: [{at (m), heading, length (m)}] rides off and back.
export class Simulator {
  constructor(guide, { speed = 18, times = 1, from = 0, detours = [], noise = 3, reverse = false } = {}) {
    Object.assign(this, { g: guide, speed, times, m: from, detours: detours.map(d => ({ ...d })), noise, reverse, t: 0, out: null, h: 0 });
  }
  step(dt = 1) {
    this.t += dt; const g = this.g, n = () => (Math.random() + Math.random() - 1) * this.noise; let p;
    const d = this.detours.find(d => !d.done && this.m >= d.at);
    if (d) {
      d.s = (d.s || 0) + this.speed * dt; const out = Math.min(d.s, 2 * d.length - d.s);
      const a = g.at(d.at), h = d.heading * rad; p = [a[0] + Math.sin(h) * out / g.kx, a[1] + Math.cos(h) * out / g.ky];
      this.h = d.s < d.length ? d.heading : (d.heading + 180) % 360; if (d.s >= 2 * d.length) { d.done = true; this.m = d.at; }
    } else {
      const a = g.at(this.m), dir = this.reverse ? -1 : 1; this.m += dir * this.speed * dt; p = g.at(this.m);
      if (dist(a, p) > 1) this.h = bearing(a, p);
    }
    return { p: [p[0] + n() / g.kx, p[1] + n() / g.ky], acc: 6, heading: this.h, speed: this.speed, t: this.t, end: !this.reverse && this.m >= g.total };
  }
}
