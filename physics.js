/* Pool engine: physics, 8-ball rules, computer opponent. Units: inches. */
(function (root) {
'use strict';
const W = 100, H = 50, R = 1.125, DT = 1 / 300, D2 = 2 * R;
const PK = [[0,0,3.6],[W/2,-.4,3.2],[W,0,3.6],[0,H,3.6],[W/2,H+.4,3.2],[W,H,3.6]];

/* ---- COMPUTER LEVELS: tune these numbers ----
 aimErr  : aiming error, degrees (std. deviation)
 powErr  : power error, fraction (std. deviation)
 depth   : how many candidate shots are tried
 safety  : chance of choosing a safety shot instead of the best shot
 bank/combo : 1 = also tries bank / combination shots
 spin    : 1 = also tries top/back spin variants
 leave   : how much it cares where the cue ball ends up (0..1)
 noise   : random score noise (higher = more human mistakes)
 place   : positions tried for ball-in-hand
 robust  : extra tests with tiny aim wobble (checks the shot is reliable)
 budget  : max thinking compute time, ms
 think   : total "thinking" time shown to the player, ms */
const CFG = {
  easy:   {aimErr:1.8, powErr:.18, depth:6,   safety:.05, bank:0, combo:0, spin:0, leave:0,  noise:30, place:1,  robust:0, budget:150,  think:1000},
  medium: {aimErr:.7,  powErr:.07, depth:24,  safety:.2,  bank:1, combo:0, spin:0, leave:.35,noise:10, place:4,  robust:0, budget:400,  think:1400},
  extreme:{aimErr:.08, powErr:.015,depth:140, safety:.12, bank:1, combo:1, spin:1, leave:1,  noise:0,  place:12, robust:2, budget:1100, think:1900}
};

const grp = n => n < 8 ? 'S' : 'T';
const mk = (n, x, y) => ({n, x, y, vx:0, vy:0, t:0, s:0, on:true});
const clone = b => b.map(a => ({...a}));
const cloneG = G => ({...G, group:G.group.slice(), balls:clone(G.balls)});
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2;

function rack() {
  const b = [mk(0, W*.25, H/2)], ord = [1,9,2,10,8,3,11,4,12,5,13,6,14,15,7];
  const d = D2 + .02, fx = W*.75; let k = 0;
  for (let c = 0; c < 5; c++) for (let r = 0; r <= c; r++) b.push(mk(ord[k++], fx + c*d*.8660254, H/2 + (r - c/2)*d));
  return b;
}
function newGame(o) {
  o = o || {};
  return {balls:rack(), turn:o.breaker || 0, group:[null,null], bih:true, brk:true, over:null, practice:!!o.practice};
}
function place(B, ball, x, y) { // put ball at nearest free spot to x,y
  for (let r = 0; r < 60; r += .5) for (let a = 0; a < 6.28; a += .5) {
    const px = Math.min(W-R, Math.max(R, x + Math.cos(a)*r)), py = Math.min(H-R, Math.max(R, y + Math.sin(a)*r));
    if (B.every(b => b === ball || !b.on || Math.hypot(b.x-px, b.y-py) > D2 + .01)) { ball.x = px; ball.y = py; ball.vx = ball.vy = 0; ball.on = true; return; }
  }
}

/* ---------- physics ---------- */
function start(balls, sh) {
  const b = clone(balls), c = b[0], sp = 12 + 400*sh.pow*sh.pow;
  c.vx = Math.cos(sh.ang)*sp; c.vy = Math.sin(sh.ang)*sp; c.t = sh.t || 0; c.s = sh.s || 0;
  return {balls:b, first:null, cut:0, pots:[], cuePot:false, cush:false, cueDist:0, t:0};
}
function sink(a, S, ev) {
  a.on = false; a.vx = a.vy = 0;
  if (a.n === 0) S.cuePot = true; else S.pots.push(a.n);
  if (ev) ev('pot', a, 0);
}
function bnc(a, ax, pos, S, ev) {
  const n = ax ? 'vy' : 'vx', t = ax ? 'vx' : 'vy', vn = a[n], vt = a[t], sp = Math.hypot(vn, vt) || 1;
  const kick = a.s * .2 * Math.abs(vn) * (ax ? -vn : vn) / sp;
  a[ax ? 'y' : 'x'] = pos; a[n] = -vn * .84; a[t] = vt * .87 + kick; a.s *= .5;
  if (S.first !== null) S.cush = true;
  if (ev) ev('cush', a, Math.abs(vn));
}
function step(S, ev) {
  const B = S.balls, n = B.length;
  for (let i = 0; i < n; i++) {
    const a = B[i]; if (!a.on || (!a.vx && !a.vy)) continue;
    a.x += a.vx*DT; a.y += a.vy*DT;
    const v = Math.hypot(a.vx, a.vy), nv = v - (5 + .3*v)*DT;
    if (i === 0) S.cueDist += v*DT;
    if (nv < .8) { a.vx = a.vy = 0; a.t = a.s = 0; } else { const k = nv/v; a.vx *= k; a.vy *= k; }
    a.t *= 1 - .4*DT; a.s *= 1 - .6*DT;
    if (a.x < R && a.vx < 0 && a.y > 3.4 && a.y < H-3.4) bnc(a, 0, R, S, ev);
    else if (a.x > W-R && a.vx > 0 && a.y > 3.4 && a.y < H-3.4) bnc(a, 0, W-R, S, ev);
    if (a.y < R && a.vy < 0 && a.x > 3.4 && a.x < W-3.4 && Math.abs(a.x-W/2) > 3) bnc(a, 1, R, S, ev);
    else if (a.y > H-R && a.vy > 0 && a.x > 3.4 && a.x < W-3.4 && Math.abs(a.x-W/2) > 3) bnc(a, 1, H-R, S, ev);
    let gone = a.x < -6 || a.x > W+6 || a.y < -6 || a.y > H+6;
    for (const p of PK) if (Math.hypot(a.x-p[0], a.y-p[1]) < p[2]) gone = true;
    if (gone) sink(a, S, ev);
  }
  for (let i = 0; i < n; i++) {
    const a = B[i]; if (!a.on) continue; const am = a.vx || a.vy;
    for (let j = i+1; j < n; j++) {
      const b = B[j]; if (!b.on || !(am || b.vx || b.vy)) continue;
      const dx = b.x-a.x, dy = b.y-a.y; if (dx > D2 || dx < -D2 || dy > D2 || dy < -D2) continue;
      const d2 = dx*dx + dy*dy; if (d2 >= D2*D2 || d2 === 0) continue;
      const d = Math.sqrt(d2), nx = dx/d, ny = dy/d, ov = (D2-d)/2;
      a.x -= nx*ov; a.y -= ny*ov; b.x += nx*ov; b.y += ny*ov;
      const vn = (a.vx-b.vx)*nx + (a.vy-b.vy)*ny; if (vn <= 0) continue;
      const sp0 = Math.hypot(a.vx, a.vy);
      if (i === 0 && S.first === null) { S.first = b.n; S.cut = Math.acos(Math.min(1, vn/sp0))*180/Math.PI; }
      const ux = sp0 ? a.vx/sp0 : 0, uy = sp0 ? a.vy/sp0 : 0, J = .98*vn;
      a.vx -= J*nx; a.vy -= J*ny; b.vx += J*nx; b.vy += J*ny;
      if (i === 0 && a.t && sp0) { const k = a.t*.55*vn; a.vx += ux*k; a.vy += uy*k; a.t = 0; }
      if (ev) ev('ball', a, vn);
    }
  }
  S.t += DT;
}
const done = S => S.t > 30 || S.balls.every(a => !a.on || (!a.vx && !a.vy));
function run(S, ev) { let k = 0; while (!done(S) && k++ < 12000) step(S, ev); return S; }

/* ---------- rules ---------- */
function targets(G, p) {
  const mine = G.group[p], al = G.balls.filter(b => b.on && b.n > 0);
  if (!mine) return al.filter(b => b.n !== 8);
  const own = al.filter(b => b.n !== 8 && grp(b.n) === mine);
  return own.length ? own : al.filter(b => b.n === 8);
}
function judge(G, S) { // G.balls = balls BEFORE the shot; updates G to the state after it
  const p = G.turn, o = 1 - p, pre = G.balls, mine = G.group[p];
  const left = g => pre.filter(b => b.on && b.n > 0 && b.n !== 8 && grp(b.n) === g).length;
  const on8 = !!mine && left(mine) === 0;
  let foul = '', pots = S.pots.slice();
  if (S.cuePot) foul = 'Cue ball potted';
  else if (S.first === null) foul = 'No ball hit';
  else if (on8 ? S.first !== 8 : mine ? (S.first === 8 || grp(S.first) !== mine) : S.first === 8) foul = 'Wrong ball hit first';
  else if (!pots.length && !S.cush) foul = 'No cushion after contact';
  G.balls = S.balls;
  let over = null;
  if (pots.includes(8)) {
    if (G.brk && !S.cuePot) { place(G.balls, G.balls[8 < 0 ? 0 : G.balls.findIndex(b => b.n === 8)], W*.8, H/2); pots = pots.filter(n => n !== 8); }
    else over = {winner: (!foul && on8) ? p : o, why: (!foul && on8) ? 'potted the 8-ball' : 'opponent lost: 8-ball potted illegally'};
  }
  if (!mine && !foul && !G.brk && !over) {
    const f = pots.find(n => n !== 8);
    if (f) { G.group[p] = grp(f); G.group[o] = grp(f) === 'S' ? 'T' : 'S'; }
  }
  const g = G.group[p], good = pots.filter(n => n !== 8 && (!g || grp(n) === g)).length;
  if (S.cuePot) place(G.balls, G.balls[0], W*.25, H/2);
  G.brk = false;
  if (over) G.over = over;
  else if (foul) { G.turn = o; G.bih = true; }
  else if (good > 0) G.bih = false;
  else { G.turn = o; G.bih = false; }
  return {foul, good, pots, cuePot: S.cuePot, cut: S.cut, first: S.first, dist: S.cueDist, over, shooter: p};
}

/* ---------- geometry helpers for guides and AI ---------- */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx-ax, dy = by-ay, l = dx*dx + dy*dy; let t = l ? ((px-ax)*dx + (py-ay)*dy)/l : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t; return Math.hypot(px-ax-t*dx, py-ay-t*dy);
}
function pocketPt(k) { const p = PK[k]; return [p[0] + (p[0]===0 ? 1.1 : p[0]===W ? -1.1 : 0), p[1] + (p[1]===0 ? 1.1 : p[1]===H ? -1.1 : 0)]; }
function clear(B, x1, y1, x2, y2, s1, s2) { return B.every(b => !b.on || b.n === s1 || b.n === s2 || segDist(b.x, b.y, x1, y1, x2, y2) > D2 - .05); }
function ghostFor(t, tx, ty) { const dx = tx-t.x, dy = ty-t.y, l = Math.hypot(dx, dy); return {x:t.x - dx/l*D2, y:t.y - dy/l*D2, ux:dx/l, uy:dy/l, l}; }
const inside = g => g.x > R && g.x < W-R && g.y > R && g.y < H-R;
function direct(B, c, tg) {
  const out = [];
  for (const t of tg) for (let k = 0; k < 6; k++) {
    const pt = pocketPt(k), g = ghostFor(t, pt[0], pt[1]); if (!inside(g)) continue;
    const dist = Math.hypot(g.x-c.x, g.y-c.y), cos = ((g.x-c.x)*g.ux + (g.y-c.y)*g.uy)/dist;
    if (cos < .3 || !clear(B, c.x, c.y, g.x, g.y, 0, t.n) || !clear(B, t.x, t.y, pt[0], pt[1], t.n, t.n)) continue;
    out.push({t, k, ang:Math.atan2(g.y-c.y, g.x-c.x), dist, l:g.l});
  }
  return out;
}
const powFor = (dc, dobj) => Math.min(1, Math.max(.08, Math.sqrt(Math.max(0, Math.sqrt(12*(dc + dobj*1.3))*1.1 + 2)/400)));

/* ---------- computer opponent ---------- */
function openCount(G, q) { return direct(G.balls, G.balls[0], targets(G, q)).length; }
function evalC(G, cd, C) {
  const p = G.turn, S = run(start(G.balls, cd)), G2 = cloneG(G), r = judge(G2, S);
  if (G2.over) return G2.over.winner === p ? 1000 : -1000;
  let sc = r.good*30;
  if (r.foul) sc -= 60;
  if (!r.foul && G2.turn === p) sc += openCount(G2, p)*3*C.leave;
  else if (C.leave) sc -= openCount(G2, 1 - p)*5*C.leave;
  return sc;
}
function plan(G, lvl) {
  const C = CFG[lvl], B = G.balls, cue = B[0], tg = targets(G, G.turn), c = [], sp = C.spin ? [0, .6, -.6] : [0];
  for (const o of direct(B, cue, tg)) for (const m of [1, 1.3]) for (const s of sp) c.push({ang:o.ang, pow:Math.min(1, powFor(o.dist, o.l)*m), t:s, s:0, kind:'direct'});
  if (C.bank) for (const t of tg) for (const w of [[-1,0],[2*W,0],[0,-1],[0,2*H]]) for (let k = 0; k < 6; k++) {
    const pt = pocketPt(k), mx = w[0] === 0 ? pt[0] : (w[0] < 0 ? -pt[0] : w[0] - pt[0]), my = w[1] === 0 ? pt[1] : (w[1] < 0 ? -pt[1] : w[1] - pt[1]);
    const g = ghostFor(t, mx, my); if (!inside(g)) continue;
    const dist = Math.hypot(g.x-cue.x, g.y-cue.y), cos = ((g.x-cue.x)*g.ux + (g.y-cue.y)*g.uy)/dist;
    if (cos < .3 || !clear(B, cue.x, cue.y, g.x, g.y, 0, t.n)) continue;
    c.push({ang:Math.atan2(g.y-cue.y, g.x-cue.x), pow:Math.min(1, powFor(dist, g.l)*1.25), t:0, s:0, kind:'bank'});
  }
  if (C.combo) for (const a of tg) for (const b of B) {
    if (!b.on || b.n === 0 || b === a || Math.random() > .35) continue;
    for (let k = 0; k < 6; k++) {
      const pt = pocketPt(k), gb = ghostFor(b, pt[0], pt[1]); if (!inside(gb) || !clear(B, b.x, b.y, pt[0], pt[1], b.n, b.n)) continue;
      const ga = ghostFor(a, gb.x, gb.y); if (!inside(ga) || !clear(B, a.x, a.y, gb.x, gb.y, a.n, b.n)) continue;
      const dist = Math.hypot(ga.x-cue.x, ga.y-cue.y), cos = ((ga.x-cue.x)*ga.ux + (ga.y-cue.y)*ga.uy)/dist;
      if (cos < .5 || !clear(B, cue.x, cue.y, ga.x, ga.y, 0, a.n)) continue;
      c.push({ang:Math.atan2(ga.y-cue.y, ga.x-cue.x), pow:Math.min(1, powFor(dist, ga.l + gb.l)*1.3), t:0, s:0, kind:'combo'});
    }
  }
  c.sort(() => Math.random() - .5);
  let pool = c.slice(0, C.depth);
  const nSafe = (C.safety > 0 || !pool.length) ? (pool.length ? 5 : 8) : 0;
  for (let i = 0; i < nSafe && tg.length; i++) {
    const t = tg[(Math.random()*tg.length) | 0];
    pool.push({ang:Math.atan2(t.y-cue.y, t.x-cue.x) + (Math.random()-.5)*.5, pow:.1 + Math.random()*.25, t:0, s:0, kind:'safe'});
  }
  const t0 = Date.now(); let best = null, bestSafe = null;
  for (let i = 0; i < pool.length; i++) {
    if (i > 2 && Date.now() - t0 > C.budget) break;
    const cd = pool[i]; let sc = evalC(G, cd, C);
    if (C.robust) { for (const d of [-.006, .006].slice(0, C.robust)) sc += evalC(G, {...cd, ang:cd.ang + d}, C); sc /= 1 + C.robust; }
    sc += Math.random()*C.noise; cd.score = sc;
    if (!best || sc > best.score) best = cd;
    if (cd.kind === 'safe' && (!bestSafe || sc > bestSafe.score)) bestSafe = cd;
  }
  let ch = best;
  if (bestSafe && Math.random() < C.safety) ch = bestSafe;
  if (!ch) ch = {ang:Math.random()*6.28, pow:.5, t:0, s:0, kind:'random', score:0};
  return {...ch, ang:ch.ang + gauss()*C.aimErr*Math.PI/180, pow:Math.min(1, Math.max(.05, ch.pow*(1 + gauss()*C.powErr)))};
}
function cuePlace(G, lvl) { // ball-in-hand position for the computer
  const C = CFG[lvl], B = clone(G.balls), cue = B[0], tg = targets(G, G.turn); let best = null, bs = -1;
  for (let i = 0; i < C.place; i++) {
    const x = G.brk ? 4 + Math.random()*(W*.25 - 4) : 4 + Math.random()*(W-8), y = 4 + Math.random()*(H-8);
    if (!B.every(b => b === cue || !b.on || Math.hypot(b.x-x, b.y-y) > D2 + .2)) continue;
    cue.x = x; cue.y = y; const s = direct(B, cue, tg).length + Math.random()*.5;
    if (s > bs) { bs = s; best = {x, y}; }
  }
  return best || {x:W*.25, y:H/2};
}

/* ---------- aim guide geometry (never aims at a pocket) ---------- */
function trace(B, c, ang, maxB) {
  const segs = []; let x = c.x, y = c.y, dx = Math.cos(ang), dy = Math.sin(ang), end = null;
  for (let bn = 0; bn <= maxB; bn++) {
    let tw = 1e9, ax = 0;
    if (dx > 1e-9) { tw = (W-R-x)/dx; ax = 0; } else if (dx < -1e-9) { tw = (R-x)/dx; ax = 0; }
    let ty = 1e9; if (dy > 1e-9) ty = (H-R-y)/dy; else if (dy < -1e-9) ty = (R-y)/dy;
    if (ty < tw) { tw = ty; ax = 1; }
    let tb = 1e9, hb = null;
    for (const b of B) {
      if (!b.on || b.n === 0) continue;
      const fx = b.x-x, fy = b.y-y, pr = fx*dx + fy*dy; if (pr <= 0) continue;
      const d2 = fx*fx + fy*fy - pr*pr; if (d2 >= D2*D2) continue;
      const tt = pr - Math.sqrt(D2*D2 - d2); if (tt > 0 && tt < tb) { tb = tt; hb = b; }
    }
    if (hb && tb < tw) {
      const gx = x + dx*tb, gy = y + dy*tb, l = Math.hypot(hb.x-gx, hb.y-gy);
      segs.push({x1:x, y1:y, x2:gx, y2:gy}); end = {ghost:{x:gx, y:gy}, ball:hb, ux:(hb.x-gx)/l, uy:(hb.y-gy)/l, cdx:dx, cdy:dy}; break;
    }
    const nx = x + dx*tw, ny = y + dy*tw, seg = {x1:x, y1:y, x2:nx, y2:ny};
    if (bn < maxB) { // reflect
      const inc = Math.abs(Math.atan2(ax ? Math.abs(dx) : Math.abs(dy), ax ? Math.abs(dy) : Math.abs(dx)))*180/Math.PI;
      seg.bounce = {x:nx, y:ny, deg:Math.round(90 - inc), ax}; // angle from the cushion's normal
      if (ax) dy = -dy; else dx = -dx; x = nx; y = ny;
    }
    segs.push(seg);
  }
  return {segs, end};
}

const API = {W, H, R, DT, PK, CFG, grp, rack, newGame, place, start, step, done, run, judge, targets, direct, plan, cuePlace, trace, clone, cloneG, openCount};
root.Pool = API;
if (typeof module !== 'undefined') module.exports = API;
})(typeof self !== 'undefined' ? self : globalThis);
