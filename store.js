// Everything stays in this phone's own storage. Nothing here sends data anywhere.
let db;
export function open() {
  return db ??= new Promise((ok, no) => {
    const q = indexedDB.open('ride-app', 1);
    q.onupgradeneeded = () => { const d = q.result;
      d.createObjectStore('kv'); d.createObjectStore('rides', { keyPath: 'id' }); d.createObjectStore('maps');
      d.createObjectStore('sessions', { keyPath: 'id' });
      for (const n of ['points', 'items']) d.createObjectStore(n, { keyPath: 'id', autoIncrement: true }).createIndex('sid', 'sid'); };
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
}
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((ok, no) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error || new Error('Storage failed')); });
}
export const get = (s, k) => tx(s, 'readonly', o => o.get(k));
export const all = s => tx(s, 'readonly', o => o.getAll());
export const put = (s, v, k) => tx(s, 'readwrite', o => k === undefined ? o.put(v) : o.put(v, k));
export const del = (s, k) => tx(s, 'readwrite', o => o.delete(k));
export const bySession = (s, sid) => tx(s, 'readonly', o => o.index('sid').getAll(sid));
export async function dropSession(sid) {
  for (const s of ['points', 'items']) await tx(s, 'readwrite', o => { o.index('sid').openKeyCursor(sid).onsuccess = e => { const c = e.target.result; if (c) { o.delete(c.primaryKey); c.continue(); } }; });
  await del('sessions', sid);
}
// ---- zip files: ride files coming in, finished rides going out
const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = b => { let c = -1; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
export function zip(files) { // [{name, data: Uint8Array}]
  const out = [], dir = []; let at = 0; const enc = new TextEncoder();
  const head = (sig, f, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0; const w = (n, x) => { n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); o += n; };
    w(4, sig); if (extra) w(2, 20); w(2, 20); w(2, 0x800); w(2, 0); w(2, 0); w(2, 0x21); w(4, f.crc); w(4, f.data.length); w(4, f.data.length); w(2, f.n.length); w(2, 0);
    if (extra) { w(2, 0); w(2, 0); w(2, 0); w(4, 0); w(4, f.at); } return new Uint8Array(v.buffer); };
  for (const x of files) { const f = { ...x, n: enc.encode(x.name), crc: crc(x.data), at }; out.push(head(0x04034b50, f), f.n, f.data); at += 30 + f.n.length + f.data.length; dir.push(head(0x02014b50, f, true), f.n); }
  const size = dir.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...out, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
export async function unzip(blob) {
  const tail = new DataView(await blob.slice(Math.max(0, blob.size - 66000)).arrayBuffer()); let i = tail.byteLength - 22;
  while (i >= 0 && tail.getUint32(i, true) !== 0x06054b50) i--;
  if (i < 0) throw new Error('This isn’t a ride file.');
  const n = tail.getUint16(i + 10, true), size = tail.getUint32(i + 12, true), off = tail.getUint32(i + 16, true);
  const d = new DataView(await blob.slice(off, off + size).arrayBuffer()), dec = new TextDecoder(), out = {}; let o = 0;
  for (let k = 0; k < n; k++) {
    const method = d.getUint16(o + 10, true), len = d.getUint32(o + 20, true), nl = d.getUint16(o + 28, true), xl = d.getUint16(o + 30, true), cl = d.getUint16(o + 32, true), at = d.getUint32(o + 42, true);
    const name = dec.decode(new Uint8Array(d.buffer, o + 46, nl)), h = new DataView(await blob.slice(at, at + 30).arrayBuffer());
    const body = blob.slice(at + 30 + h.getUint16(26, true) + h.getUint16(28, true)).slice(0, len);
    out[name] = method === 8 ? await new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : body;
    o += 46 + nl + xl + cl;
  }
  return out;
}
