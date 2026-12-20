/* Pool Coach UI: drawing, touch input, match flow. Rules/physics/AI live in physics.js */
'use strict';
const $ = id => document.getElementById(id), P = Pool, W = P.W, H = P.H, R = P.R, M = 6, TW = W + 2*M, TH = H + 2*M, KEY = 'poolcoach_v1';
const def = {guides:'full', teach:true, sound:true, haptic:true, level:'medium', mode:'cpu', race:3, seen:false, slow:false,
  stats:{shots:0, pots:0, run:0, best:0, fouls:0, racks:0, wins:0}};
let st = def;
try { st = Object.assign({}, def, JSON.parse(localStorage.getItem(KEY) || '{}')); st.stats = Object.assign({}, def.stats, st.stats); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };
const cv = $('cv'), ctx = cv.getContext('2d');
let G, S = null, replay = null, undoBalls = null, aim = {ang:0, pow:.5}, spin = {x:0, y:0}, score = [0,0], breaker = 0;
let busy = false, replaying = false, aiAim = null, aiBusy = false, gid = 0, trails = {}, drag = null, tipTxt = '', note = '', view = {rot:false}, acc = 0, last = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const COL = {1:'#f4c20d', 2:'#1f4fbf', 3:'#d62828', 4:'#6a2c91', 5:'#f07f13', 6:'#1b8a3a', 7:'#7a1f1f', 8:'#111'};

/* ---------- sound / haptics ---------- */
let ac;
function snd(type, v) {
  if (!st.sound) return;
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime, f = {ball:[1800,900], cush:[240,120], pot:[320,80]}[type];
    o.connect(g); g.connect(ac.destination); o.type = type === 'ball' ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(f[0], t); o.frequency.exponentialRampToValueAtTime(f[1], t + .08);
    g.gain.setValueAtTime(Math.min(.5, .03 + v/200), t); g.gain.exponentialRampToValueAtTime(.001, t + (type === 'pot' ? .25 : .09));
    o.start(t); o.stop(t + .3);
  } catch (e) {}
}
function evt(type, b, v) {
  if (type === 'pot') { snd('pot', 60); if (st.haptic && navigator.vibrate) navigator.vibrate(40); }
  else if (v > 6) snd(type, v);
}

/* ---------- game flow ---------- */
function newMatch() { score = [0,0]; breaker = 0; st.stats.run = 0; newRack(); }
function newRack() {
  gid++; aiBusy = false; aiAim = null; S = null; replaying = false;
  G = P.newGame({breaker, practice: st.mode === 'practice'});
  trails = {}; busy = false; undoBalls = null; note = ''; tipTxt = ''; aim.ang = 0;
  next();
}
function next() {
  refresh();
  if (!G.over && !G.practice && G.turn === 1) aiTurn();
}
async function aiTurn() {
  if (aiBusy) return; aiBusy = true; const id = gid, C = P.CFG[st.level];
  await sleep(C.think*.45); if (id !== gid) return;
  if (G.bih) { const p = P.cuePlace(G, st.level); G.balls[0].x = p.x; G.balls[0].y = p.y; G.bih = false; }
  const sh = P.plan(G, st.level);
  aiAim = {ang:sh.ang, pow:sh.pow}; await sleep(C.think*.55); if (id !== gid) return;
  aiAim = null; aiBusy = false; shoot(sh);
}
function shoot(sh) {
  replay = {balls:P.clone(G.balls), sh};
  if (G.practice) undoBalls = P.clone(G.balls);
  S = P.start(G.balls, sh); busy = true; acc = 0; trails = {}; refresh();
}
function makeTip(r) {
  if (r.cuePot) return 'Scratch! Use less power, or a little draw (back spin), so the cue ball stays out of the pockets.';
  if (r.first === null) return 'You hit nothing. Line the ghost ball up with an object ball.';
  if (r.foul === 'Wrong ball hit first') return 'You hit the wrong group first. Check your group before aiming.';
  if (r.foul) return 'Nothing reached a cushion after contact. Hit a little harder.';
  if (r.good > 0) return 'Nice pot! Cut angle about ' + Math.round(r.cut) + '°.' + (r.dist > 110 ? ' The cue ball travelled far: a softer hit gives better position.' : '');
  if (r.cut > 65) return 'You hit this too thin. Move the ghost ball closer to the middle of the object ball.';
  if (r.cut < 8) return 'Almost a full-ball hit, so the ball goes straight ahead. Aim off-centre to cut it sideways.';
  if (r.dist > 130) return 'Cue ball travelled too far. Try less power.';
  return 'Missed. Cut angle about ' + Math.round(r.cut) + '°. Check the ghost ball and the yellow line: it shows where the object ball goes.';
}
function finish() {
  const sh = S; S = null; busy = false; trails = {};
  if (G.practice) {
    G.balls = sh.balls;
    for (const n of sh.pots) P.place(G.balls, G.balls.find(b => b.n === n), 15 + Math.random()*70, 8 + Math.random()*34);
    if (sh.cuePot) { P.place(G.balls, G.balls[0], W*.25, H/2); G.bih = true; } else G.bih = false;
    refresh(); return;
  }
  const who = G.turn, r = P.judge(G, sh);
  if (who === 0) {
    const s = st.stats; s.shots++;
    if (r.good > 0 && !r.foul) { s.pots++; s.run++; s.best = Math.max(s.best, s.run); } else s.run = 0;
    if (r.foul) s.fouls++;
    save();
  }
  tipTxt = (who === 0 && st.teach) ? makeTip(r) : '';
  note = r.foul ? (who ? 'Computer' : 'You') + ' fouled: ' + r.foul + '.' : (who && r.good ? 'Computer potted ' + r.good + '.' : '');
  if (G.over) return rackOver(r.over.winner, r.over.why);
  next();
}
function rackOver(w, why) {
  busy = true; score[w]++; st.stats.racks++; if (!w) st.stats.wins++; save(); refresh();
  const nm = w ? 'Computer' : 'You';
  if (score[w] >= st.race) dlg(nm + ' won the match ' + score[0] + '–' + score[1] + '!', 'New match', newMatch);
  else dlg(nm + ' won the rack (' + why + '). Score ' + score[0] + '–' + score[1], 'Next rack', () => { breaker = 1 - breaker; newRack(); });
}
function refresh() {
  const g = G.group, nm = x => x === 'S' ? 'solids' : x === 'T' ? 'stripes' : 'open table';
  let t;
  if (G.practice) t = 'Practice. Balls come back after a pot.' + (G.bih ? ' Drag the cue ball to move it.' : '');
  else t = (G.turn ? 'Computer ' + (aiBusy || busy ? 'is playing' : 'turn') : 'Your turn') + ' · You ' + nm(g[0]) + ' · ' + score[0] + '–' + score[1] + ' (first to ' + st.race + ')' + (G.bih && !G.turn ? ' · Ball in hand: drag the cue ball' : '');
  $('msg').innerHTML = t + (note ? '<br>' + note : '') + (tipTxt ? '<span id="tip">💡 ' + tipTxt + '</span>' : '');
  $('ctl').classList.toggle('off', busy || (!G.practice && G.turn === 1) || !!G.over);
  $('bUndo').disabled = !(G.practice && undoBalls && !busy);
}

/* ---------- drawing ---------- */
function txt(s, x, y, size, col) {
  ctx.save(); ctx.translate(x, y); if (view.rot) ctx.rotate(-Math.PI/2);
  ctx.font = 'bold ' + size + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = col; ctx.fillText(s, 0, 0); ctx.restore();
}
function drawBall(b) {
  ctx.save(); ctx.translate(b.x, b.y);
  ctx.fillStyle = '#0005'; ctx.beginPath(); ctx.arc(.4, .5, R, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.clip();
  if (b.n === 0) { ctx.fillStyle = '#f5f5ee'; ctx.fillRect(-R, -R, 2*R, 2*R); }
  else {
    const c = COL[b.n > 8 ? b.n - 8 : b.n];
    ctx.fillStyle = b.n > 8 ? '#f5f5ee' : c; ctx.fillRect(-R, -R, 2*R, 2*R);
    if (b.n > 8) { ctx.fillStyle = c; ctx.fillRect(-R, -R*.55, 2*R, 1.1*R); }
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, R*.5, 0, 7); ctx.fill();
  }
  const g = ctx.createRadialGradient(-.35, -.4, .1, 0, 0, R); g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(.4, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.3)');
  ctx.fillStyle = g; ctx.fillRect(-R, -R, 2*R, 2*R); ctx.restore();
  if (b.n) txt(b.n, b.x, b.y + .05, R*.75, '#000');
}
function guides(ang, pow) {
  if (st.guides === 'off') return;
  const B = G.balls, c = (S ? S.balls : B)[0], tr = P.trace(B, c, ang, 2), full = st.guides === 'full';
  if (!full && !tr.segs[0].bounce) return;
  ctx.lineWidth = .35; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.setLineDash([1.2, 1]);
  tr.segs.forEach((sg, i) => {
    ctx.beginPath(); ctx.moveTo(sg.x1, sg.y1); ctx.lineTo(sg.x2, sg.y2); ctx.stroke();
    if (!sg.bounce) return;
    const nx = sg.bounce.ax ? 0 : (sg.x2 < W/2 ? 1 : -1), ny = sg.bounce.ax ? (sg.y2 < H/2 ? 1 : -1) : 0, n = Math.atan2(ny, nx), nx2 = tr.segs[i+1];
    const a1 = Math.atan2(sg.y1 - sg.y2, sg.x1 - sg.x2), a2 = Math.atan2(nx2.y2 - nx2.y1, nx2.x2 - nx2.x1);
    ctx.setLineDash([]); ctx.strokeStyle = '#7fe0ff';
    for (const a of [a1, a2]) { let d = a - n; while (d > Math.PI) d -= 6.2832; while (d < -Math.PI) d += 6.2832; ctx.beginPath(); ctx.arc(sg.x2, sg.y2, 5, n, n + d, d < 0); ctx.stroke(); }
    ctx.setLineDash([.6, .8]); ctx.beginPath(); ctx.moveTo(sg.x2, sg.y2); ctx.lineTo(sg.x2 + nx*9, sg.y2 + ny*9); ctx.stroke();
    txt(sg.bounce.deg + '°', sg.x2 + nx*8 - ny*0, sg.y2 + ny*8, 3, '#7fe0ff');
    ctx.setLineDash([1.2, 1]); ctx.strokeStyle = 'rgba(255,255,255,.85)';
  });
  ctx.setLineDash([]);
  if (full && tr.end) {
    const e = tr.end, gh = e.ghost;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = .3; ctx.beginPath(); ctx.arc(gh.x, gh.y, R, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = .5; ctx.beginPath(); ctx.moveTo(e.ball.x, e.ball.y); ctx.lineTo(e.ball.x + e.ux*14, e.ball.y + e.uy*14); ctx.stroke();
    const dot = e.cdx*e.ux + e.cdy*e.uy, tx = e.cdx - dot*e.ux, ty = e.cdy - dot*e.uy, tl = Math.hypot(tx, ty);
    if (tl > .05) { ctx.strokeStyle = '#7fe0ff'; ctx.beginPath(); ctx.moveTo(gh.x, gh.y); ctx.lineTo(gh.x + tx/tl*tl*12, gh.y + ty/tl*tl*12); ctx.stroke(); }
    txt('cut ' + Math.round(Math.acos(Math.min(1, dot))*180/Math.PI) + '°', gh.x - e.cdy*5 - e.cdx*2, gh.y + e.cdx*5 - e.cdy*2, 2.8, '#fff');
  }
}
function draw() {
  const w = cv.width, h = cv.height; ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0, 0, w, h);
  const rot = h > w, s = rot ? Math.min(w/TH, h/TW) : Math.min(w/TW, h/TH), ox = (w - (rot ? TH : TW)*s)/2, oy = (h - (rot ? TW : TH)*s)/2 + (rot ? 26 : 22);
  view = {rot, s, ox, oy};
  if (rot) ctx.setTransform(0, s, -s, 0, ox + TH*s, oy); else ctx.setTransform(s, 0, 0, s, ox, oy);
  ctx.translate(M, M);
  ctx.fillStyle = '#5a3a1e'; ctx.beginPath(); ctx.roundRect(-M, -M, TW, TH, 3); ctx.fill();
  ctx.fillStyle = '#0a5a32'; ctx.fillRect(-2.5, -2.5, W + 5, H + 5);
  ctx.fillStyle = '#12804a'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#e8d8a8';
  for (let i = 1; i < 8; i++) if (i !== 4) { ctx.beginPath(); ctx.arc(i*W/8, -4.2, .5, 0, 7); ctx.arc(i*W/8, H + 4.2, .5, 0, 7); ctx.fill(); }
  for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.arc(-4.2, i*H/4, .5, 0, 7); ctx.arc(W + 4.2, i*H/4, .5, 0, 7); ctx.fill(); }
  ctx.strokeStyle = '#ffffff25'; ctx.lineWidth = .2; ctx.beginPath(); ctx.moveTo(W/4, 0); ctx.lineTo(W/4, H); ctx.stroke();
  ctx.fillStyle = '#000'; for (const p of P.PK) { ctx.beginPath(); ctx.arc(p[0], p[1], p[2]*.85, 0, 7); ctx.fill(); }
  for (const k in trails) { const t = trails[k]; if (t.length < 2) continue; ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(t[0].x, t[0].y); for (const q of t) ctx.lineTo(q.x, q.y); ctx.stroke(); }
  const B = S ? S.balls : G.balls;
  const a = aiAim || (!busy && !G.over && (G.practice || G.turn === 0) ? aim : null);
  if (a) {
    guides(a.ang, a.pow);
    const c = B[0], pull = R + 1 + a.pow*10, ca = Math.cos(a.ang), sa = Math.sin(a.ang);
    ctx.strokeStyle = '#d9b27a'; ctx.lineWidth = 1; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(c.x - ca*pull, c.y - sa*pull); ctx.lineTo(c.x - ca*(pull + 40), c.y - sa*(pull + 40)); ctx.stroke(); ctx.lineCap = 'butt';
  }
  for (const b of B) if (b.on) drawBall(b);
  if (G.bih && !busy && (G.practice || G.turn === 0)) { const c = B[0]; ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = .3; ctx.beginPath(); ctx.arc(c.x, c.y, R + 1.2, 0, 7); ctx.stroke(); }
}
function resize() { const d = window.devicePixelRatio || 1, r = cv.getBoundingClientRect(); cv.width = r.width*d; cv.height = r.height*d; }
function frame(ts) {
  const dt = Math.min(.05, (ts - last)/1000 || 0); last = ts;
  if (S) {
    acc += dt*(st.slow ? .25 : 1); let n = 0;
    while (acc >= P.DT && !P.done(S) && n++ < 400) { P.step(S, evt); acc -= P.DT; }
    for (const b of S.balls) if (b.on && (b.vx || b.vy) && Math.hypot(b.vx, b.vy) > 15) { const t = trails[b.n] = trails[b.n] || []; t.push({x:b.x, y:b.y}); if (t.length > 14) t.shift(); }
    if (P.done(S)) { if (replaying) { replaying = false; S = null; busy = false; trails = {}; refresh(); } else finish(); }
  }
  draw(); requestAnimationFrame(frame);
}

/* ---------- input ---------- */
function toW(e) {
  const r = cv.getBoundingClientRect(), d = cv.width/r.width, X = (e.clientX - r.left)*d, Y = (e.clientY - r.top)*d, v = view;
  return v.rot ? {x:(Y - v.oy)/v.s - M, y:(v.ox + TH*v.s - X)/v.s - M} : {x:(X - v.ox)/v.s - M, y:(Y - v.oy)/v.s - M};
}
function canPlay() { return !busy && !G.over && (G.practice || G.turn === 0); }
function setAim(p) { const c = G.balls[0]; aim.ang = Math.atan2(p.y - c.y, p.x - c.x); }
function moveCue(p) {
  const c = G.balls[0], x = Math.min(G.brk && !G.practice ? W*.25 : W - R, Math.max(R, p.x)), y = Math.min(H - R, Math.max(R, p.y));
  if (G.balls.every(b => b === c || !b.on || Math.hypot(b.x - x, b.y - y) > 2*R + .05)) { c.x = x; c.y = y; }
}
cv.addEventListener('pointerdown', e => {
  if (ac && ac.state === 'suspended') ac.resume();
  if (!canPlay()) return; const p = toW(e), c = G.balls[0];
  drag = (G.bih && Math.hypot(p.x - c.x, p.y - c.y) < 5) ? 'cue' : 'aim';
  if (drag === 'aim') setAim(p); cv.setPointerCapture(e.pointerId);
});
cv.addEventListener('pointermove', e => { if (!drag || !canPlay()) return; const p = toW(e); if (drag === 'cue') moveCue(p); else setAim(p); });
cv.addEventListener('pointerup', () => { drag = null; });
const setPow = v => { aim.pow = Math.min(1, Math.max(.01, v/100)); $('pw').value = Math.round(aim.pow*100); $('pwv').textContent = Math.round(aim.pow*100); };
$('pw').oninput = e => setPow(+e.target.value);
$('pwm').onclick = () => setPow(aim.pow*100 - 1); $('pwp').onclick = () => setPow(aim.pow*100 + 1);
$('aimL').onclick = () => aim.ang -= .25*Math.PI/180; $('aimR').onclick = () => aim.ang += .25*Math.PI/180;
function spinFrom(e) {
  const r = $('spin').getBoundingClientRect(); let x = (e.clientX - r.left - r.width/2)/(r.width/2), y = (e.clientY - r.top - r.height/2)/(r.height/2), l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; } if (l < .15) { x = y = 0; } spin = {x, y};
  $('dot').style.left = (35 + x*35) + 'px'; $('dot').style.top = (35 + y*35) + 'px';
  $('spv').textContent = 'Spin: ' + (!x && !y ? 'centre' : [y < -.2 ? 'top' : y > .2 ? 'back' : '', x < -.2 ? 'left' : x > .2 ? 'right' : ''].filter(Boolean).join(' + '));
}
let sp = false; $('spin').onpointerdown = e => { sp = true; $('spin').setPointerCapture(e.pointerId); spinFrom(e); };
$('spin').onpointermove = e => { if (sp) spinFrom(e); }; $('spin').onpointerup = () => { sp = false; };
$('shoot').onclick = () => { if (!canPlay()) return; if (ac && ac.state === 'suspended') ac.resume(); G.bih = false; note = ''; shoot({ang:aim.ang, pow:aim.pow, t:-spin.y*.7, s:spin.x*.7}); };

/* ---------- dialogs and menu ---------- */
function dlg(html, label, cb, skip) {
  $('dtxt').innerHTML = html; $('dbtn').textContent = label; $('dskip').hidden = !skip; $('dlg').hidden = false;
  $('dbtn').onclick = () => { $('dlg').hidden = true; cb(); }; $('dskip').onclick = () => { $('dlg').hidden = true; skip(); };
}
const TUT = [
  '<h3>Learn the angles</h3>Drag on the table to aim. The dotted white line is where the cue ball goes. The circle at its end is the <b>ghost ball</b>: where the cue ball sits when it touches the object ball.',
  '<h3>Where the balls go</h3>The <b style="color:#ffd76a">yellow line</b> shows where the object ball leaves: from the ghost ball centre through the object ball centre. The <b style="color:#7fe0ff">blue line</b> shows where the cue ball glances off. "cut" is the angle of the cut.',
  '<h3>Cushions</h3>A ball leaves a cushion at the same angle it arrived. The numbers and arcs show that angle, measured from the line at right angles to the cushion. Side spin changes it a little.',
  '<h3>Your job</h3>The guides never aim at a pocket. You work out which line leads to a pocket. Set power, pick spin on the white ball, then SHOOT. The ☰ menu has guide modes, Teach me tips, practice, replay and slow motion.'
];
function tutorial(i) { i = i || 0; dlg(TUT[i], i < 3 ? 'Next' : 'Got it', () => { if (i < 3) tutorial(i + 1); else { st.seen = true; save(); } }, i < 3 ? () => { st.seen = true; save(); } : null); }
function openMenu() {
  $('sMode').value = st.mode; $('sLevel').value = st.level; $('sRace').value = st.race; $('sGuides').value = st.guides;
  for (const [id, k] of [['sTeach','teach'],['sSound','sound'],['sHaptic','haptic'],['sSlow','slow']]) $(id).checked = st[k];
  const s = st.stats; $('stats').innerHTML = 'Shots ' + s.shots + ' · Pot ' + (s.shots ? Math.round(100*s.pots/s.shots) : 0) + '% · Longest run ' + s.best + ' · Fouls ' + s.fouls + ' · Racks won ' + s.wins + '/' + s.racks;
  $('menu').hidden = false; refresh();
}
$('menuBtn').onclick = openMenu; $('bClose').onclick = () => { $('menu').hidden = true; };
for (const [id, k] of [['sGuides','guides'],['sTeach','teach'],['sSound','sound'],['sHaptic','haptic'],['sSlow','slow']]) $(id).onchange = e => { st[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; save(); };
$('sMode').onchange = e => { st.mode = e.target.value; save(); $('menu').hidden = true; newMatch(); };
$('sLevel').onchange = e => { st.level = e.target.value; save(); $('menu').hidden = true; newMatch(); };
$('sRace').onchange = e => { st.race = +e.target.value; save(); $('menu').hidden = true; newMatch(); };
$('bNew').onclick = () => { $('menu').hidden = true; newMatch(); };
$('bTut').onclick = () => { $('menu').hidden = true; tutorial(0); };
$('bReplay').onclick = () => { if (busy || !replay) return; $('menu').hidden = true; S = P.start(replay.balls, replay.sh); replaying = true; busy = true; acc = 0; trails = {}; };
$('bUndo').onclick = () => { if (!undoBalls || busy) return; G.balls = undoBalls; undoBalls = null; $('menu').hidden = true; refresh(); };
addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 200));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
resize(); setPow(50); newMatch(); requestAnimationFrame(frame);
if (!st.seen) tutorial(0);
