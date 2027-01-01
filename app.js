import { Guide, Simulator, MI, miles, bearing, angle, dist } from './engine.js';
import { startFrom, routeMetres } from './net.js';
import * as db from './store.js';
import { num } from './type.js';

const $ = s => document.querySelector(s), page = $('#page'), box = $('#ride');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const iOS = /iPhone|iPad/.test(navigator.userAgent), installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
let S = null, RideMap; // S is the ride under way

// ---------- drawings
const svg = (w, h, vb, inner) => `<svg width="${w}" height="${h}" viewBox="${vb}" fill="none" aria-hidden="true">${inner}</svg>`;
const bent = { 90: 'M26 92V52a16 16 0 0 1 16-16H62|60,12 96,36 60,60', 45: 'M34 94V62L60 36|46,20 84,12 76,50', 135: 'M26 94V30a14 14 0 0 1 24-9L66 40|82,28 84,68 46,58' };
export function icon(type, size) {
  const left = /left/.test(type), k = /sharp/.test(type) ? 135 : /bear/.test(type) ? 45 : 90;
  if (type === 'uturn') return svg(size, size, '0 0 100 100', '<path d="M72 92V40a24 24 0 0 0-48 0V58" stroke="currentColor" stroke-width="16"/><path d="M0 54H48L24 88Z" fill="currentColor"/>');
  if (type === 'circle') return svg(size, size, '0 0 100 100', '<circle cx="50" cy="42" r="23" stroke="currentColor" stroke-width="13"/><path d="M50 65V98" stroke="currentColor" stroke-width="14"/><path d="M64 4 98 20 68 42Z" fill="currentColor"/>');
  if (type === 'finish') return svg(size, size, '0 0 100 100', '<path d="M24 96V8" stroke="currentColor" stroke-width="10"/><path d="M28 10H88L72 32 88 54H28Z" fill="currentColor"/>');
  const [d, head] = bent[k].split('|');
  return svg(size, size, '0 0 100 100', `<g${left ? ' transform="matrix(-1 0 0 1 100 0)"' : ''}><path d="${d}" stroke="currentColor" stroke-width="16"/><polygon points="${head}" fill="currentColor"/></g>`);
}
const pointer = (deg, size) => svg(size, size, '0 0 100 100', `<g transform="rotate(${Math.round(deg)} 50 50)"><path d="M50 2 92 50H64V98H36V50H8Z" fill="currentColor"/></g>`);
const mic = s => svg(s, s, '0 0 24 24', '<rect x="8.5" y="2" width="7" height="12" rx="3.5" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>');
const camera = s => svg(s, s, '0 0 24 24', '<path d="M3 8a2 2 0 0 1 2-2h3l1.5-2.5h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="13" r="3.6" stroke="currentColor" stroke-width="2"/>');

// ---------- sound
let ac, talk = false, voice = null; // talk: also speak turns and surfaces. Off-route lines are always spoken.
// Tells iPhone how the app uses sound: 'ambient' plays over music, 'play-and-record' opens the microphone
const session = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch {} };
// iPhone can stall the sound system when a headset switches to its microphone. A fresh one takes over once it runs.
async function newSound() {
  const old = ac; let fresh; try { fresh = new (window.AudioContext || window.webkitAudioContext)(); fresh.resume().catch(() => {}); } catch { return false; }
  if (!old) ac = fresh;
  for (let i = 0; i < 12 && fresh.state !== 'running'; i++) await new Promise(r => setTimeout(r, 50));
  if (fresh.state !== 'running') { if (old) fresh.close().catch(() => {}); return false; }
  ac = fresh; old?.close?.().catch?.(() => {}); watch.beat = null; watch.bad = 0; if (watch.deaf) { watch.deaf = false; $('#toast').hidden = true; }
  S?.rec?.attach?.(); return true;
}
const watch = { beat: null, bad: 0, deaf: false }; // is the sound clock still ticking?
setInterval(() => {
  if (!S || !ac || document.hidden) { watch.beat = null; return; }
  const ok = ac.state === 'running' && ac.currentTime !== watch.beat; watch.beat = ac.currentTime; if (ok) { watch.bad = 0; return; }
  ac.resume?.().catch?.(() => {}); watch.bad++;
  if (watch.bad % 3 === 2) newSound().then(good => { if (!good && S && !watch.deaf) { watch.deaf = true; toast('Sound has stopped. Tap the screen to turn it back on.', 1e8); } });
}, 1500);
document.addEventListener('click', () => { if (S && ac && (watch.deaf || ac.state !== 'running')) newSound().then(ok => ok && !S?.rec && tone('stop')); }, true);
let micAsked = false; // iPhone asks again each time the app is opened, so get it over with before riding
async function askMic() {
  if (micAsked || await perm('microphone') === 'granted') return; micAsked = true; const me = S;
  try { session('play-and-record'); (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); } catch (e) { if (S === me) toast('The microphone is blocked, so notes won’t record.', 6000); }
  if (!S?.rec) { session('ambient'); newSound(); }
}
function unlockSound() { // phones only allow sound after a tap
  session('ambient'); if (ac?.state === 'running') ac.resume(); else newSound();
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
}
const TONES = { off: [[880, 0, .16], [587, .18, .16], [880, .36, .16], [587, .54, .3]], back: [[523, 0, .1], [659, .11, .1], [784, .22, .1], [1047, .33, .28]],
  left: [[880, 0, .15], [523, .17, .24]], right: [[523, 0, .15], [880, .17, .24]], around: [[659, 0, .11], [659, .16, .11], [659, .32, .2]], start: [[784, 0, .1]], stop: [[523, 0, .12]] };
function tone(name, times = 1) {
  (window.__tones ??= []).push(times > 1 ? `${name} x${times}` : name);
  if (!ac) return 0; ac.resume?.(); let end = 0; const one = TONES[name], gap = one.at(-1)[1] + one.at(-1)[2] + .16;
  for (const [f, at, len] of Array.from({ length: times }, (_, i) => one.map(([f, a, l]) => [f, a + i * gap, l])).flat()) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at; o.type = name === 'off' ? 'square' : 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(name === 'off' ? .5 : .7, t + .01); g.gain.setValueAtTime(name === 'off' ? .5 : .7, t + len - .03); g.gain.linearRampToValueAtTime(0, t + len); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len); end = Math.max(end, at + len); }
  return end;
}
// A turn plays its sound once as a heads-up and twice at the turn. Words follow only if voice is on.
function turnCue(e) { const n = e.far ? 1 : 2; talk && !S.rec ? say(e.say, e.side, false, n) : tone(e.side, n); }
function say(text, name, urgent = false, times = 1) {
  (window.__said ??= []).push(text);
  if (S?.rec && !urgent) return;
  const wait = name ? tone(name, times) : 0, ride = S;
  setTimeout(() => { if (S !== ride || ride?.ending) return; /* ended meanwhile: stay quiet */ try { if (urgent) speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = 1; voice ??= speechSynthesis.getVoices().find(v => v.lang === 'en-US' && v.localService); if (voice) u.voice = voice; speechSynthesis.speak(u); } catch {} }, wait * 1000 + 60);
}
let toastT; function toast(t, ms = 3500) { const e = $('#toast'); e.textContent = t; e.className = S ? '' : 'low'; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => e.hidden = true, ms); }
const fail = e => { console.error(e); toast(e?.name === 'QuotaExceededError' ? 'The phone is out of storage space.' : e?.message || 'Something went wrong.', 7000); };

// ---------- home
const when = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
async function home() {
  const [rides, sessions, active] = await Promise.all([db.all('rides'), db.all('sessions'), db.get('kv', 'active')]);
  const past = sessions.filter(s => s.id !== active).sort((a, b) => b.start - a.start), now = sessions.find(s => s.id === active);
  page.innerHTML = `<h1>Rides</h1>
    ${iOS && !installed ? '<div class="tile"><b>Add this to your Home Screen</b><span class="soft">In Safari, tap Share, then Add to Home Screen. Open it from there before you load rides.</span></div>' : ''}
    ${now ? `<button class="big main" data-go="resume">Continue ride</button><p class="soft">${esc(now.title)}, started ${when(now.start)}</p>` : ''}
    ${rides.map(r => `<button class="tile" data-ride="${esc(r.id)}"><b>${esc(r.title)}</b><span class="soft">${esc(r.subtitle)}</span><span class="nums"><span><strong>${Math.round(r.miles)}</strong>miles</span><span><strong>${esc(r.hours || '–')}</strong>hours</span><span><strong>${r.unpaved}</strong>unpaved</span></span></button>`).join('') || '<div class="tile"><b>No rides yet</b><span class="soft">Ride files from your Mac end in .ride.</span></div>'}
    <div class="row"><button class="big" data-go="add">Add a ride</button>${now ? '' : '<button class="big" data-go="explore">Explore</button>'}</div>
    ${past.length ? `<h2>After the ride</h2>${past.map(s => `<button class="tile" data-past="${esc(s.id)}"><b>${esc(s.title)}</b><span class="soft">${when(s.start)}${s.practice ? ', practice' : ''}${s.sent ? ', sent' : ''}</span></button>`).join('')}` : ''}
    <p class="soft small">Rides, notes and photos stay on this phone until you send them.</p>`;
  page.onclick = e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    (d.ride ? check(d.ride) : d.past ? after(d.past) : d.go === 'add' ? $('#pickRide').click() : d.go === 'explore' ? start(null) : d.go === 'resume' ? start(now.ride, { session: now }) : null)?.catch?.(fail); };
}
$('#pickRide').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) try { const r = await addRide(f); await home(); toast(`${r.title} is saved on this phone.`); } catch (x) { fail(x); } };
async function addRide(blob) {
  const z = await db.unzip(blob); if (!z['ride.json']) throw new Error('This isn’t a ride file.');
  const r = JSON.parse(await z['ride.json'].text());
  if (r.format !== 1 || !(r.line?.length > 1) || !r.turns || !r.surfaces) throw new Error('This ride file is damaged or from a newer version.');
  if (z['map.pmtiles']) await db.put('maps', await z['map.pmtiles'].arrayBuffer(), r.id);
  await db.put('rides', r); navigator.storage?.persist?.().catch(() => {}); return r;
}

// ---------- the trip note, for reading on the way
const inline = t => esc(t).replace(/\[([^\]]*)\]\((https:[^)\s]+)\)/g, (_, a, u) => `<a href="${u}" target="_blank" rel="noopener">${a}</a>`).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\b(\d{3}-\d{3}-\d{4})\b/g, '<a href="tel:$1">$1</a>');
function noteHtml(text) {
  let out = '', list = '', open = false; const shut = () => { if (list) out += `</${list}>`; list = ''; };
  for (const l of text.split('\n')) { let m;
    if ((m = l.match(/^## +(.*)/))) { shut(); out += `${open ? '</details>' : ''}<details name="trip"${open ? '' : ' open'}><summary>${inline(m[1])}</summary>`; open = true; }
    else if ((m = l.match(/^#{3,4} +(.*)/))) { shut(); out += `<h3>${inline(m[1])}</h3>`; }
    else if ((m = l.match(/^(\s*)(-|\d+\.) +(.*)/))) { const k = m[2] === '-' ? 'ul' : 'ol'; if (!m[1] && list !== k) { shut(); out += `<${k}>`; list = k; } if (m[3].trim()) out += `<li${m[1] ? ' class="in"' : ''}>${inline(m[3])}</li>`; }
    else if (l.trim()) { shut(); out += `<p>${inline(l)}</p>`; } }
  shut(); return out + (open ? '</details>' : '');
}
function readNote(r, into, back) { if (!watch.deaf) $('#toast').hidden = true; into.innerHTML = `<div id="trip"><header><h2>${esc(r.title)}</h2><button data-a="close" aria-label="Close trip notes">Close</button></header><div>${noteHtml(r.note)}</div></div>`; into._h = null; if (back) into.querySelector('button').onclick = e => { e.stopPropagation(); back(); }; }

// ---------- ride check
const perm = async name => { try { return (await navigator.permissions.query({ name })).state; } catch { return 'prompt'; } };
async function check(id) {
  const r = await db.get('rides', id), map = await db.get('maps', id), casa = await db.get('kv', 'home');
  const offline = !!navigator.serviceWorker?.controller && await caches.keys().then(k => k.length > 0, () => false);
  const loc = await perm('geolocation'), mc = await perm('microphone'), done = check.done?.id === id ? check.done : check.done = { id };
  const row = (ok, title, text, act, label) => `<div class="check ${ok === true ? 'ok' : ok === false ? 'bad' : ''}"><i>${ok === true ? '✓' : ok === false ? '!' : '?'}</i><div><b>${title}</b><span>${text}</span></div>${act ? `<button data-do="${act}">${label}</button>` : ''}</div>`;
  const L = loc === 'granted' || done.loc, M = mc === 'granted' || done.mic;
  page.innerHTML = `<button class="back" data-do="home">‹ Rides</button><h1>${esc(r.title)}</h1><p class="soft">${Math.round(r.miles)} miles, ${r.unpaved} unpaved</p>
    ${r.note ? '<button class="big" data-do="note">Trip notes</button>' : ''}
    <h2>Ride check</h2>
    ${row(!!map && offline, 'Works with no signal', !map ? 'This ride has no map. Add it again.' : offline ? 'Map and route are on this phone' : 'Close the app and open it once more')}
    ${r.net ? '' : row(false, 'Directions from where you are', 'Add the newer file for this ride')}
    ${row(L ? true : loc === 'denied' ? false : null, 'Location', L ? 'Allowed' : loc === 'denied' ? 'Blocked. Turn it on in Settings, Privacy, Location Services.' : 'Needed for directions', L ? '' : 'loc', 'Allow')}
    ${row(M ? true : mc === 'denied' ? false : null, 'Microphone', M ? 'Allowed' : mc === 'denied' ? 'Blocked. Turn it on in Settings.' : 'Needed for notes', M ? '' : 'mic', 'Allow')}
    ${row(done.sound || null, 'Sounds', 'Silent mode off, headphones on', 'sound', 'Play')}
    ${row(!!casa || null, 'Home', casa ? 'Set. Home opens Google Maps.' : 'Not set, so Home goes to the start of the ride', 'casa', casa ? 'Change' : 'Set here')}
    ${row(done.sky || null, 'Weather', 'Look at the forecast before you leave', done.sky ? '' : 'sky', 'Done')}
    <button class="big main" data-do="go">Start ride</button>
    <p class="soft small">Keep this app on screen while you ride. Recording pauses if the phone locks or you switch apps.</p>
    <button class="big" data-do="practice">Practice at home</button><p class="soft small">Plays a pretend ride, with one missed turn.</p>
    <button class="big danger" data-do="remove">Remove this ride</button>`;
  page.scrollTop = check.top || 0; check.top = 0;
  const again = () => { check.top = page.scrollTop; return check(id); };
  let sure = false;
  page.onclick = async e => { const b = e.target.closest('button'), a = b?.dataset.do; if (!a) return; try {
    if (a === 'home') await home();
    if (a === 'loc') { await fix(); done.loc = true; await again(); }
    if (a === 'mic') { session('play-and-record'); micAsked = true; (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); session('ambient'); newSound(); done.mic = true; await again(); }
    if (a === 'sound') { unlockSound(); tone('left', 2); toast('Left turn', 1700); const on = () => !S && !page.hidden; setTimeout(() => { if (on()) { tone('right', 2); toast('Right turn', 1700); } }, 2000); setTimeout(() => { if (on()) { say('Off route', 'off', true); toast('Off route', 2500); } }, 4000); done.sound = true; await again(); }
    if (a === 'casa') { const p = await fix(); await db.put('kv', p, 'home'); await again(); toast('Home is set to where you are now. It stays on this phone.'); }
    if (a === 'sky') { done.sky = true; await again(); }
    if (a === 'note') { const at = page.scrollTop; readNote(r, page, () => { check.top = at; check(id).catch(fail); }); page.scrollTop = 0; }
    if (a === 'go') await start(id);
    if (a === 'practice') await start(id, { practice: {} });
    if (a === 'remove') { if (!sure) { sure = true; b.textContent = 'Tap again to remove'; return; } await db.del('rides', id); await db.del('maps', id); await home(); }
  } catch (x) { fail(x.code === 1 || x.name === 'NotAllowedError' ? new Error('That’s blocked for this app. You can allow it in the phone’s Settings.') : x.code ? new Error('Can’t find your location yet. Try again outside.') : x); } };
}
const fix = () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(g => ok([g.coords.longitude, g.coords.latitude]), no, { enableHighAccuracy: true, timeout: 20000 }));

// ---------- riding
async function start(id, { session, practice } = {}) {
  unlockSound();
  if (S) return;
  talk = !!await db.get('kv', 'talk');
  const ride = id ? await db.get('rides', id) : null, maps = ride ? id : (await db.all('rides'))[0]?.id;
  if (id && !ride) throw new Error('That ride is no longer on this phone.');
  S = { ride, g: ride && new Guide(ride), mode: await db.get('kv', 'mode') || 'map',  exploring: !ride, segs: [[]], pins: [], practice,
    ses: session || { id: `${practice ? 'practice' : 'ride'}-${Date.now()}`, ride: id, title: ride?.title || 'Exploring', start: Date.now(), practice: !!practice, explores: ride ? [] : [{ from: Date.now() }], events: [] } };
  const me = S;
  if (session?.from) plan(session.from, session.home, session.fromDir); // the way from where this ride began
  if (session) { // pick up where the last fix left off
    const pts = await db.bySession('points', session.id); S.segs = split(pts); S.segs.push([]);
    S.pins = (await db.bySession('items', session.id)).filter(i => i.p).map(i => i.p); S.exploring = !ride || !!session.explores.find(x => !x.to);
    const on = pts.filter(q => q.m != null), last = on.findLast(q => q.t >= (session.fromT || 0)); // distances before a new way there no longer apply
    if (S.g && on.length) S.g.joined = true; if (S.g && last) S.g.along = S.g.peak = last.m;
  }
  await db.put('sessions', S.ses); await db.put('kv', S.ses.id, 'active');
  page.hidden = true; box.hidden = false;
  box.innerHTML = `<div id="map"></div><div id="credit">© OpenStreetMap contributors</div><div id="top"></div>
    <button class="round" id="recenter" hidden>Center</button><button class="round" id="more" aria-label="More">${svg(28, 28, '0 0 24 24', '<g fill="currentColor"><circle cx="4" cy="12" r="2.3"/><circle cx="12" cy="12" r="2.3"/><circle cx="20" cy="12" r="2.3"/></g>')}</button>
    <div id="sheet"></div><div id="over"></div>`;
  box.onclick = tap; draw(); wake();
  try {
    RideMap ??= (await import('./map.js')).RideMap;
    const data = maps && await db.get('maps', maps), at = S.segs.flat().at(-1) || (S.g ? S.g.at(0) : await db.get('kv', 'home') || [-98, 39]);
    if (S !== me) return;
    S.map = new RideMap($('#map'), `${maps || 'none'}-${Date.now()}`, data, at); S.map.onfree = f => $('#recenter').hidden = !f;
    await S.map.ready; if (S !== me) return;
    S.mapOk = true; if (S.g) { S.map.route(S.g, S.g.along || 0); S.map.points('gates', ride.gates || []); } S.map.track(S.segs); S.map.points('pins', S.pins); size(); if (S.f) paint();
  } catch (e) { console.error(e); toast('The map can’t be drawn, but directions still work.', 6000); S && (S.mode = 'arrow'); draw(); }
  if (S !== me) return;
  if (practice) simulate(); else {
    S.watch = navigator.geolocation.watchPosition(p => { const c = p.coords; onFix({ p: [c.longitude, c.latitude], acc: c.accuracy, heading: c.heading, speed: c.speed, alt: c.altitude, t: p.timestamp / 1000 }); },
      e => { if (S) { S.gpsError = e.code === 1 ? 'Location is blocked' : 'Looking for GPS'; if (e.code === 1) S.f = null; draw(); } }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
  if (!practice) askMic();
  S.tick = setInterval(() => { if (S && !S.practice && S.f && Date.now() - S.seen > (S.f.speed > 2 ? 8000 : 60000) && /* a parked phone may stop reporting */ !S.stale) { S.stale = true; draw(); } }, 1000);
}
function simulate() {
  const o = S.practice, g = S.g, t = g.ride.turns.find(t => /left|right/.test(t.type) && t.m > 15 * MI - 50) || g.ride.turns[0], before = Math.max(0, t.m - 1100);
  const sim = new Simulator(g, { speed: 18, from: o.from ?? before, detours: o.detours ?? [{ at: t.m, heading: bearing(g.at(t.m - 60), g.at(t.m - 5)), length: 550 }] });
  const t0 = Date.now() / 1000; S.sim = setInterval(() => { if (!S) return; for (let i = 0; i < (o.x || 1); i++) { const f = sim.step(1); onFix({ ...f, t: t0 + f.t }); if (f.end) return clearInterval(S.sim); } }, 1000);
}
// Rebuild the ride to begin at p and finish back at home. Until then it begins where the ride file does.
function plan(p, home, heading) {
  let r = null; try { r = startFrom(S.base ?? S.ride, p, { home, heading }); } catch (e) { console.error(e); }
  if (!r) return false;
  S.ses.fromDir = heading ?? null; S.base ??= S.ride; S.ride = r; S.g = new Guide(r); S.drawn = null; return true;
}
function planFix(f) {
  if (S.practice || S.exploring || !S.g || f.acc > 100) return;
  if (!S.ses.planned) { S.ses.planned = true; if (plan(f.p, f.p, f.speed > 2.5 ? f.heading : null)) { S.ses.from = S.ses.home = f.p; S.ses.fromT = f.t; } db.put('sessions', S.ses).catch(fail); return; }
  // On the way to the route, a different road just gets a new way there. The off-route alert is for the route itself.
  const g = S.g, lost = !g.joined && S.base && dist(S.ses.from, f.p) > 120 && g.locate(f.p).d > 60;
  if (lost) replan(f);
}
function replan(f) {
  if (S.replanned && f.t - S.replanned < 10) return false; S.replanned = f.t; const joined = S.g.joined;
  if (!plan(f.p, S.ses.home, f.speed > 2.5 ? f.heading : null)) return false;
  S.g.joined = joined; S.ses.from = f.p; S.ses.fromT = f.t; db.put('sessions', S.ses).catch(fail); if (joined) toast('New way to the route'); return true;
}
function split(pts) { const out = [[]]; pts.forEach((q, i) => { if (i && q.t - pts[i - 1].t > 30 && dist(q.p, pts[i - 1].p) > 150) out.push([]); out.at(-1).push(q.p); }); return out; }
function onFix(f) {
  if (!S || S.ending) return; const prev = S.f; S.seen = Date.now(); S.stale = false; S.gpsError = null;
  if (f.acc > 150) { S.gpsError = 'Weak GPS signal'; return draw(); }
  if (f.speed == null || f.speed < 0) f.speed = prev ? dist(prev.p, f.p) / Math.max(.5, f.t - prev.t) : 0;
  // below walking pace the phone's direction is meaningless, so hold the last good one
  if (f.heading == null || Number.isNaN(f.heading) || f.speed < 1.5) f.heading = prev && f.speed >= 1.5 && dist(prev.p, f.p) > 4 ? bearing(prev.p, f.p) : S.h ?? null;
  S.h = f.heading; S.f = f;
  if (S.g) {
    planFix(f); S.st = S.g.update(f, S.exploring);
    if (S.base && !S.exploring && S.g.along < S.ride.lead && S.st.ev.some(e => e.type === 'off' || e.type === 'wrong') && replan(f)) S.st = S.g.update(f);
    for (const e of S.st.ev) {
      if (e.type !== 'turn' && e.type !== 'surface') S.ses.events.push({ type: e.type, t: f.t, p: f.p });
      if (e.type === 'off' && $('#over #trip')) menu(false); // the alert must be seen
      if (e.type === 'off') say(e.again ? `Still off route. ${offWords()}` : `Off route. ${offWords()}`, 'off', true);
      if (e.type === 'back') say('Back on route', 'back', true);
      if (e.type === 'wrong') say('You’re riding the route backwards', 'off', true);
      if (e.type === 'finish') say('That’s the end of the route', 'back');
      if (e.type === 'turn') turnCue(e);
      if (e.type === 'surface' && talk) say(e.say);
      if (e.type === 'finish') S.finished = true;
    }
    if (S.st.ev.some(e => ['off', 'back', 'wrong', 'finish'].includes(e.type))) db.put('sessions', S.ses).catch(fail);
  }
  const last = S.lastPt;
  if (f.acc < 60 && (!last || dist(last.p, f.p) > 5)) {
    if (last && f.t - last.t > 30 && dist(last.p, f.p) > 150) S.segs.push([]); // the phone was locked or away: don't draw a false straight line
    S.segs.at(-1).push(f.p); S.lastPt = f;
    db.put('points', { sid: S.ses.id, t: f.t, p: f.p, acc: Math.round(f.acc), alt: f.alt ?? null, v: +f.speed.toFixed(1), m: S.st?.on ? Math.round(S.st.along) : null, x: S.exploring ? 1 : 0 }).catch(fail);
  }
  paint();
}
const offWords = () => { const r = S.h == null ? null : angle(S.h, bearing(S.f.p, S.st.near)), a = Math.abs(r ?? 0); return `The route is ${miles(S.st.d, true)} ${r == null ? 'away' : a < 45 ? 'ahead' : a > 135 ? 'behind you' : r < 0 ? 'to your left' : 'to your right'}`; };
function paint() {
  draw(); if (!S.mapOk) return; const f = S.f, st = S.st;
  S.map.move(f.p, S.h ?? 0, f.speed, document.hidden ? 0 : 1000);
  if (st && (S.drawn == null || Math.abs(st.along - S.drawn) > 25)) { S.drawn = st.along; S.map.route(S.g, st.along); }
  const show = S.exploring || !!st?.off; if (show || S.shown) S.map.track(show ? S.segs : []); S.shown = show;
  const away = st && st.joined && !st.on; S.map.back(away ? f.p : null, away ? st.near : null);
}
// What the top of the screen says right now
function head() {
  const st = S.st;
  if (S.gpsError || !S.f || S.stale) return { ic: '', d: 'No GPS', r: S.gpsError || (S.stale ? 'Waiting for a signal' : 'Looking for you'), text: true };
  if (S.exploring) return st && !st.on ? { ic: n => pointer(S.h == null ? 0 : angle(S.h, bearing(S.f.p, st.near)), n), d: miles(st.d), r: 'Exploring. Route this way.' } : { ic: '', d: 'Exploring', r: S.g ? 'On your route' : 'Recording your track', text: true };
  if (!st.joined) return { ic: n => pointer(S.h == null ? 0 : angle(S.h, bearing(S.f.p, st.near)), n), d: miles(st.d), r: S.base ? 'to the road' : 'to the route' };
  if (st.wrong) return { ic: n => icon('uturn', n), d: 'Turn around', r: 'You’re riding the route backwards', text: true };
  if (S.finished) return { ic: n => icon('finish', n), d: 'Finished', r: 'End of the route', text: true };
  if (!st.turn) return { ic: n => icon('finish', n), d: miles(st.left), r: 'to the finish' };
  const t = st.turn; return { ic: n => icon(t.type, n), d: miles(st.toTurn), r: t.type === 'uturn' ? 'Turn around' : t.road };
}
function put(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }
function draw() {
  if (!S || box.hidden) return; const st = S.st, off = !!st?.off && !S.exploring && !S.stale, h = head(), long = h.r.length > 18;
  box.classList.toggle('off', off);
  const arrow = S.mode === 'arrow';
  put($('#top'), off
    ? `<div id="alert" role="alert"><h1>Off route</h1><div>${S.h == null ? '' : pointer(angle(S.h, bearing(S.f.p, st.near)), 120)}<span><span class="d">${num(miles(st.d))}</span><span class="r">back to route</span></span></div></div>`
    : arrow ? `<button id="big" class="${long ? 'long' : ''}" data-a="mode">${h.ic ? h.ic(170) : ''}<span class="d"${h.text ? ' style="font-size:54px"' : ''}>${h.text ? esc(h.d) : num(h.d)}</span><span class="r">${esc(h.r)}</span><span class="h">Tap for map</span></button>`
      : `<button id="card" class="${long ? 'long' : ''}" data-a="mode" aria-label="${esc(h.d)}, ${esc(h.r)}. Tap for arrow view.">${h.ic ? h.ic(76) : ''}<span><span class="d"${h.text ? ' style="font-size:38px"' : ''}>${h.text ? esc(h.d) : num(h.d)}</span><span class="r">${esc(h.r)}</span></span></button>`);
  let strip = '';
  if (S.g && !off && !S.exploring) { const a = st?.along || 0; strip = `<div id="say">${esc(S.finished ? 'Finished' : S.g.surfaceText(a))}</div><div id="bar">${S.g.strip(a).map(x => `<i class="${x.kind}" style="left:${(x.from * 100).toFixed(1)}%;width:${((x.to - x.from) * 100).toFixed(1)}%"></i>`).join('')}</div>
    <div id="key"><span>Now</span><span><em class="rough"></em>Rough</span><span><em class="gravel"></em>Gravel</span><span><em class="paved"></em>Paved</span><span>10 mi</span></div>`; }
  const note = `<button class="note" data-a="note">${mic(28)}<span>Note</span></button>`, photo = `<button class="photo" data-a="photo">${camera(28)}<span>Photo</span></button>`;
  put($('#sheet'), strip + (S.exploring && S.g ? `<button class="big" data-a="rejoin">Back to following the route</button>` : '') + `<div class="acts">${off ? '<button class="explore" data-a="explore"><span>I’m exploring</span></button>' + note : note + photo}</div>`);
  const hgt = $('#sheet').offsetHeight; if (hgt !== S.hgt) { S.hgt = hgt; size(); }
}
function size() { box.style.setProperty('--sheet', `${S.hgt || 250}px`); if (S.map) S.map.bottom = S.hgt; }
function menu(open = true) {
  put($('#over'), !open ? '' : `<div id="menu" data-a="close"><div><button data-a="home">Home</button><button data-a="fuel">Fuel</button>
    ${S.g ? `<button data-a="${S.exploring ? 'rejoin' : 'explore'}">${S.exploring ? 'Follow route' : 'Explore'}</button><button data-a="whole">Whole route</button>` : ''}
    <button data-a="mute">${talk ? 'Turn voice off' : 'Turn voice on'}</button>${S.ride?.note ? '<button data-a="trip">Trip notes</button>' : ''}<button class="end" data-a="end">End ride</button><button class="${S.ride?.note ? 'shut' : 'wide'}" data-a="close">Close</button></div></div>`);
}
async function tap(e) {
  const a = (e.target.closest('button,[data-a]') || {}), k = a.id === 'more' ? 'more' : a.id === 'recenter' ? 'center' : a.dataset?.a; if (!k || !S) return;
  if (e.target.closest('#trip') && k !== 'close') return;
  if (k === 'close' && e.target.closest('#menu>div') && !e.target.closest('button')) return;
  try {
    if (k === 'more') return menu();
    if (k === 'center') return S.map.recenter();
    if (k === 'note') return await record();
    if (k === 'stop') return S.rec?.stop();
    if (k === 'photo') { S.shot = here(); return $('#pickPhoto').click(); }
    if (k === 'mode') { S.mode = S.mode === 'map' ? 'arrow' : 'map'; draw(); return await db.put('kv', S.mode, 'mode'); }
    if (k === 'end') { if (!S.sure) { S.sure = true; a.textContent = 'Tap again to end'; setTimeout(() => S && (S.sure = false), 4000); return; } return await end(); }
    if (k === 'trip') return readNote(S.ride, $('#over'));
    menu(false);
    if (k === 'whole') { S.mode = 'map'; draw(); S.map?.whole(S.g); }
    if (k === 'mute') { talk = !talk; if (!talk) speechSynthesis.cancel(); await db.put('kv', talk, 'talk'); toast(talk ? 'Turns are spoken' : 'Turns are sounds only'); }
    if (k === 'explore') { S.exploring = true; S.ses.explores.push({ from: Date.now(), p: S.f?.p }); S.g.off = false; speechSynthesis.cancel(); if (S.f) S.st = { ...S.st, off: false }; await db.put('sessions', S.ses); toast('Exploring. Your track is being saved.'); S.f ? paint() : draw(); }
    if (k === 'rejoin') { S.exploring = false; const x = S.ses.explores.at(-1); if (x) x.to = Date.now(); Object.assign(S.g, { offSince: null, offCount: 0, backCount: 0 }); await db.put('sessions', S.ses); S.f ? paint() : draw(); }
    if (k === 'home') { const p = await db.get('kv', 'home') || S.g?.at(0); if (!p) return toast('Set Home in the ride check first.'); leave(`daddr=${p[1]},${p[0]}&directionsmode=driving`, `dir/?api=1&travelmode=driving&destination=${p[1]},${p[0]}`); }
    if (k === 'fuel') leave('q=gas+station', 'search/?api=1&query=gas+station');
  } catch (x) { fail(x); }
}
function leave(app, web) { const url = iOS ? `comgooglemaps://?${app}` : `https://www.google.com/maps/${web}`; window.__left = url; if (S.practice) return toast('In a real ride, this opens Google Maps.'); if (iOS) location.href = url; else window.open(url, '_blank', 'noopener'); }

// ---------- notes and photos
function here() {
  const f = S.f, st = S.st; if (!f) return { at: Date.now() };
  return { at: Date.now(), p: f.p, acc: Math.round(f.acc), heading: S.h == null ? null : Math.round(S.h), ...(st?.joined ? { mile: +(st.along / MI).toFixed(2), ...routeMile(st.along), road: st.on ? S.g.roadAt(st.along) : null, offRoute: !st.on, feetFromRoute: Math.round(st.d / .3048), near: st.near } : {}), exploring: S.exploring };
}
const routeMile = m => { if (!S.base) return {}; const x = routeMetres(S.ride, m); return { routeMile: x == null ? null : +(x / MI).toFixed(2) }; };
const NOTE_MAX = 90, clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
async function record() {
  if (S.rec) return; const me = S, pin = here(), rec = me.rec = { stop() { rec.early = true; me.rec = null; if (S === me) menu(false); } };
  const place = pin.p ? `Pinned to ${pin.road ? `${esc(pin.road)}, mile ${pin.mile.toFixed(1)}` : 'this spot'}` : 'No GPS yet, so no location';
  const view = (t, live) => `<div id="rec"><h2>${live ? 'Recording note' : 'Starting…'}</h2><div class="t">${num(t)}</div><div class="bars">${'<i></i>'.repeat(20)}</div><p>${place}<br><span id="left">Stops by itself at ${clock(NOTE_MAX)}</span></p><button data-a="stop"><i></i><span>Stop</span></button></div>`;
  put($('#over'), view('0:00', false)); speechSynthesis.cancel(); let stream;
  try {
    session('play-and-record'); micAsked = true;
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    if (rec.early) return; // Stop was tapped before the microphone opened
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)), r = new MediaRecorder(stream, type ? { mimeType: type } : {}), parts = [];
    // a headset takes a moment to switch to its microphone; starting before then loses the first words
    const ear = stream.getAudioTracks()[0]; for (let i = 0; i < 50 && ear.muted && !rec.early; i++) await new Promise(r => setTimeout(r, 100));
    if (rec.early) return;
    const t0 = Date.now(); let bars = null, warned = false;
    rec.attach = () => { bars = null; try { me.src?.disconnect(); const an = ac.createAnalyser(); an.fftSize = 256; me.src = ac.createMediaStreamSource(stream); me.src.connect(an); bars = new Uint8Array(an.fftSize); bars.an = an; } catch {} };
    if (ac?.state === 'running') rec.attach(); else newSound();
    const done = new Promise((ok, no) => { r.onstop = ok; r.onerror = e => no(e.error || new Error('Recording failed.')); });
    r.ondataavailable = e => e.data.size && parts.push(e.data); r.start(1000); tone('start');
    rec.stop = () => r.state !== 'inactive' && r.stop(); stream.getTracks()[0].onended = rec.stop;
    put($('#over'), view('0:00', true)); const hist = Array(20).fill(0);
    const ui = setInterval(() => { const s = (Date.now() - t0) / 1000; if (s >= NOTE_MAX) rec.stop(); if (s >= NOTE_MAX - 10 && !warned) { warned = true; tone('start', 2); }
      const t = $('#rec .t'); if (!t) return; put(t, num(clock(Math.min(NOTE_MAX, s)))); put($('#left'), ear.muted ? 'The microphone is paused' : warned ? `Stops in ${Math.max(0, Math.ceil(NOTE_MAX - s))} seconds` : `Stops by itself at ${clock(NOTE_MAX)}`);
      $('#rec .bars').style.visibility = bars && ac.state === 'running' ? '' : 'hidden'; // never show bars that aren't listening
      if (bars) { bars.an.getByteTimeDomainData(bars); hist.push(Math.min(1, Math.max(...bars.map(v => Math.abs(v - 128))) / 60)); hist.shift(); document.querySelectorAll('#rec .bars i').forEach((b, i) => b.style.height = `${8 + hist[i] * 50}px`); } }, 100);
    try { await done; } finally { clearInterval(ui); }
    const blob = new Blob(parts, { type: r.mimeType || type || 'audio/mp4' }), secs = Math.round((Date.now() - t0) / 100) / 10;
    if (!blob.size) throw new Error('Nothing was recorded. Try again.');
    await db.put('items', { sid: me.ses.id, kind: 'note', ...pin, secs, type: blob.type, data: await blob.arrayBuffer() });
    if (pin.p) { me.pins.push(pin.p); if (S === me && me.mapOk) me.map.points('pins', me.pins); } me.saved = true; toast('Note saved');
  } catch (e) { if (!rec.early) fail(e.name === 'NotAllowedError' ? new Error('The microphone is blocked. Allow it in the phone’s Settings.') : e); }
  finally { stream?.getTracks().forEach(t => t.stop()); try { me.src?.disconnect(); } catch {} if (me.rec === rec) { me.rec = null; if (S === me) menu(false); }
    session('ambient'); await newSound(); if (me.saved) { me.saved = false; tone('stop'); } } // hand the headset back to music
}
$('#pickPhoto').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f || !S) return; const me = S, pin = S.shot || here();
  try { await db.put('items', { sid: me.ses.id, kind: 'photo', ...pin, type: f.type || 'image/jpeg', data: await f.arrayBuffer() }); if (pin.p) { me.pins.push(pin.p); if (S === me && me.mapOk) me.map.points('pins', me.pins); } toast('Photo saved'); } catch (x) { fail(x); } };

// ---------- keeping the screen on
let lock; async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} if (S && !lock) toast('The screen may go dark. Set Auto-⁠Lock to Never for this ride.', 7000); }
document.addEventListener('visibilitychange', () => { if (!S) return; if (document.hidden) S.rec?.stop(); else { S.drawn = null; wake(); ac?.resume?.(); } });

// ---------- after the ride
async function end() {
  const me = S; me.ending = true; if (me.rec) { me.rec.stop(); for (let i = 0; i < 50 && me.rec; i++) await new Promise(r => setTimeout(r, 100)); }
  const x = me.ses.explores.at(-1); if (x && !x.to) x.to = Date.now(); me.ses.end = Date.now();
  await db.put('sessions', me.ses); await db.del('kv', 'active');
  navigator.geolocation.clearWatch?.(me.watch); clearInterval(me.sim); clearInterval(me.tick); speechSynthesis.cancel(); lock?.release?.().catch(() => {}); lock = null;
  S = null; me.map?.remove(); box.innerHTML = ''; box.hidden = true; page.hidden = false; await after(me.ses.id);
}
const length = segs => segs.reduce((t, s) => t + s.slice(1).reduce((a, p, i) => a + dist(s[i], p), 0), 0);
let urls = [];
async function after(id) {
  const s = await db.get('sessions', id), pts = await db.bySession('points', id), items = await db.bySession('items', id), n = k => items.filter(i => i.kind === k).length;
  urls.forEach(URL.revokeObjectURL); urls = []; const url = i => { const u = URL.createObjectURL(new Blob([i.data], { type: i.type })); urls.push(u); return u; };
  const mins = pts.length ? Math.round((pts.at(-1).t - pts[0].t) / 60) : 0;
  page.innerHTML = `<button class="back" data-do="home">‹ Rides</button><h1>${esc(s.title)}</h1><p class="soft">${when(s.start)}${s.practice ? ', practice ride' : ''}</p>
    <div class="tile"><span class="nums" style="margin:0"><span><strong>${(length(split(pts)) / MI).toFixed(1)}</strong>miles</span><span><strong>${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}</strong>time</span><span><strong>${n('note')}</strong>${n('note') === 1 ? 'note' : 'notes'}</span><span><strong>${n('photo')}</strong>${n('photo') === 1 ? 'photo' : 'photos'}</span></span></div>
    <button class="big main" data-do="send">Send to Mac</button><p class="soft small">${s.sent ? `Sent ${when(s.sent)}. ` : ''}Choose AirDrop, or save it to Files.</p>
    ${items.map(i => `<div class="item">${i.kind === 'photo' ? `<img src="${url(i)}" alt="Photo">` : ''}<div><b>${esc(i.road || (i.exploring ? 'Exploring' : i.kind === 'photo' ? 'Photo' : 'Note'))}</b><span class="soft small">${i.mile != null && !i.exploring ? `Mile ${i.mile.toFixed(1)}, ` : ''}${new Date(i.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>${i.kind === 'note' ? `<audio controls preload="metadata" src="${url(i)}"></audio>` : ''}</div></div>`).join('')}
    <button class="big danger" data-do="delete">Delete from phone</button>`;
  page.scrollTop = 0; let sure = false; const ready = pack(s, pts, items); ready.catch(() => {}); // built ahead: sharing must follow the tap at once
  page.onclick = async e => { const b = e.target.closest('button'), a = b?.dataset.do; try {
    if (a === 'home') await home();
    if (a === 'send') { const f = await ready; if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); } catch (x) { if (x.name === 'AbortError') return; throw x; } }
      else { const l = document.createElement('a'); l.href = URL.createObjectURL(f); l.download = f.name; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 60000); }
      s.sent = Date.now(); await db.put('sessions', s); toast('Keep this ride on the phone until you’ve checked it on your Mac.', 5000); }
    if (a === 'delete') { if (!sure) { sure = true; b.textContent = s.sent ? 'Tap again to delete' : 'Not sent yet. Tap again to delete'; return; } await db.dropSession(id); await home(); }
  } catch (x) { fail(x); } };
}
async function pack(s, pts, items) {
  const enc = new TextEncoder(), files = [], iso = t => new Date(t).toISOString(), c = { note: 0, photo: 0 }, list = [];
  for (const { data, sid, id, ...i } of items) { const ext = i.kind === 'note' ? (/mp4|aac/.test(i.type) ? 'm4a' : 'webm') : /png/.test(i.type) ? 'png' : /heic|heif/.test(i.type) ? 'heic' : 'jpg', name = `${i.kind}s/${i.kind}-${String(++c[i.kind]).padStart(2, '0')}.${ext}`; files.push({ name, data: new Uint8Array(data) }); list.push({ file: name, ...i, at: iso(i.at) }); }
  const ride = s.ride && await db.get('rides', s.ride);
  files.unshift({ name: 'ride-log.json', data: enc.encode(JSON.stringify({ format: 1, title: s.title, rideId: s.ride, trip: ride?.trip || null, practice: s.practice, start: iso(s.start), end: s.end ? iso(s.end) : null, miles: +(length(split(pts)) / MI).toFixed(2), explores: s.explores.map(x => ({ from: iso(x.from), to: x.to ? iso(x.to) : null })), events: s.events, items: list }, null, 1)) });
  const segs = [[]]; pts.forEach((q, i) => { const o = pts[i - 1]; if (o && q.t - o.t > 30 && dist(q.p, o.p) > 150) segs.push([]); segs.at(-1).push(q); });
  files.push({ name: 'track.gpx', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Ride" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(s.title)}</name>${segs.map(g => `<trkseg>${g.map(q => `<trkpt lat="${q.p[1].toFixed(6)}" lon="${q.p[0].toFixed(6)}">${q.alt != null ? `<ele>${q.alt.toFixed(1)}</ele>` : ''}<time>${iso(q.t * 1000)}</time></trkpt>`).join('')}</trkseg>`).join('')}</trk></gpx>`) });
  const d = new Date(s.start), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return new File([db.zip(files)], `${s.title} ${day}.zip`, { type: 'application/zip' });
}

// Saves the app on the phone, and its updates. If that stops partway, start it again.
async function install() {
  const rest = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 6; i++) {
    try {
      const r = await navigator.serviceWorker.register('sw.js'); if (r.active) await r.update();
      const w = r.installing || r.waiting; if (!w) return;
      const end = await Promise.race([new Promise(ok => { const see = () => /activated|redundant/.test(w.state) && ok(w.state); w.addEventListener('statechange', see); see(); }), rest(25000)]);
      if (end === 'activated') return; if (!end && !r.active) await r.unregister(); // stuck, with nothing saved yet to lose
    } catch { if (!navigator.onLine) return; }
    await rest(1000 * (i + 1));
  }
}
if ('serviceWorker' in navigator) install();
window.rideApp = { get sound() { return ac; }, addRide, home, check, start, say, get state() { return S; } }; // used by the tests
home().catch(fail);
