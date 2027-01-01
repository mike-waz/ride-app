// Kerning for the big distances and the timer, in thousandths of an em, for Overpass ExtraBold.
// Measured from the gaps between the letter shapes: row = first character, column = the one after it.
const C = '0123456789.:', K = [
  [-20,-30,-40,-40,-10,-20,-30,-30,-20,-30,-40,-5],
  [-40,-40,-50,-60,-40,-40,-40,-50,-40,-40,-60,-25],
  [-30,-20,-40,-30,0,-30,-30,-20,-30,-30,-20,-5],
  [-20,-20,-30,-30,0,-20,-20,-30,-20,-20,-40,-5],
  [-30,-30,-50,-20,10,-30,-30,-40,-30,-30,-20,-5],
  [-20,-30,-40,-30,10,-20,-30,-40,-20,-30,-40,-5],
  [-20,-30,-40,-20,20,-20,-30,-30,-20,-30,-30,-5],
  [-30,10,-30,-30,-30,-30,-30,20,-30,-20,-50,-15],
  [-20,-20,-40,-30,10,-20,-20,-30,-20,-20,-40,-5],
  [-20,-10,-30,-40,-10,-20,-20,-20,-20,-20,-40,5],
  [-40,-40,-20,-20,10,-10,-40,-50,-40,-40,10,25],
  [-5,-5,-5,-5,25,5,-5,-15,-5,5,25,25]
];
const kern = (a, b) => { const i = C.indexOf(a), j = C.indexOf(b); return i < 0 || j < 0 ? 0 : K[i][j] / 1000; };
// "0.4 mi" as separately placed characters; anything that isn't a number comes back unchanged
export function num(t) {
  const m = /^([\d.:]+)(?: (mi|ft))?$/.exec(t); if (!m) return t;
  return `<span class="num">${[...m[1]].map((x, i, a) => { const k = i ? kern(a[i - 1], x) : x === '1' ? -.03 : 0; return `<span${k ? ` style="margin-left:${k}em"` : ''}>${x}</span>`; }).join('')}${m[2] ? `<span class="unit"> ${m[2]}</span>` : ''}</span>`;
}
