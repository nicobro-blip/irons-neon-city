// iron´s neon city – VIP lounge arcade. Six original mini games drawn on a 2D canvas overlay.
// openArcade(id, { name, col, best, muted(), onExit(score) })

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);

let actx = null;
function beep(o, f = 440, d = .08, type = 'square', v = .06, to) {
  if (o.muted?.()) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime, os = actx.createOscillator(), g = actx.createGain();
    os.type = type; os.frequency.setValueAtTime(f, t); if (to) os.frequency.exponentialRampToValueAtTime(to, t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
    os.connect(g).connect(actx.destination); os.start(t); os.stop(t + d + .02);
  } catch (e) { }
}
function glowText(g, txt, x, y, size, col, align = 'center') {
  g.font = `${size}px "Russo One", Impact, sans-serif`; g.textAlign = align; g.textBaseline = 'middle';
  g.shadowColor = col; g.shadowBlur = 14; g.fillStyle = col; g.fillText(txt, x, y); g.shadowBlur = 0;
}

// ------------------------------------------------------------------ NEON RUSH (pseudo-3D racing)
function race(o) {
  const W = 640, H = 480, SEG = 200, ROADW = 2000, LANES = 3, CAMH = 1000, DEPTH = 1 / Math.tan(50 * Math.PI / 180), DRAW = 160;
  const segs = []; const add = (n, curve) => { for (let k = 0; k < n; k++) segs.push({ i: segs.length, curve }); };
  const ease = (a, b, t) => a + (b - a) * (.5 - Math.cos(t * Math.PI) / 2);
  const section = (n, c) => { for (let k = 0; k < n; k++) add(1, ease(0, c, k / n)); add(n, c); for (let k = 0; k < n; k++) add(1, ease(c, 0, k / n)); };
  add(60, 0); for (let k = 0; k < 18; k++) { section(30 + (k * 7) % 40, [2, -3, 4, -2, 5, -4, 3, -5][k % 8] * (1 + k / 30)); add(20 + (k * 13) % 50, 0); }
  const N = segs.length, LEN = N * SEG, MAX = SEG * 60;
  const cars = []; for (let k = 0; k < 40; k++) cars.push({ z: (k + 3) * LEN / 42, x: [-.66, 0, .66][k % 3] + rnd(-.1, .1), sp: MAX * rnd(.25, .5), col: ['#ff3d8b', '#ffd23f', '#7dffb0', '#b66bff', '#ff8a3d'][k % 5] });
  let pos = 0, px = 0, sp = 0, time = 45, dist = 0, nextCp = 300 * SEG, cpFlash = 0, hit = 0, over = false;
  const g = {
    W, H, hint: '← → lenken · ↑ Gas · ↓ Bremse', get score() { return Math.floor(dist / 100); }, get over() { return over; },
    update(dt, I) {
      if (over) return;
      const seg = segs[Math.floor(pos / SEG) % N], sPct = sp / MAX;
      px += (I.left ? -1 : I.right ? 1 : 0) * dt * 2.2 * Math.max(.25, sPct);
      px -= dt * 2.2 * sPct * sPct * seg.curve * .3;
      if (I.up || I.a) sp += MAX / 3 * dt; else if (I.down) sp -= MAX * dt; else sp -= MAX / 5 * dt;
      if (Math.abs(px) > 1 && sp > MAX / 4) sp -= MAX * 1.2 * dt;
      px = clamp(px, -2, 2); sp = clamp(sp, 0, MAX);
      pos = (pos + sp * dt) % LEN; dist += sp * dt;
      for (const c of cars) {
        c.z = (c.z + c.sp * dt) % LEN;
        let dz = c.z - pos; if (dz < -LEN / 2) dz += LEN; if (dz > LEN / 2) dz -= LEN;
        if (dz > 0 && dz < SEG * 1.2 && Math.abs(c.x - px) < .42 && sp > c.sp && hit <= 0) { sp = c.sp * .5; hit = .6; beep(o, 120, .3, 'sawtooth', .1, 50); }
      }
      hit -= dt; cpFlash -= dt; time -= dt;
      if (dist >= nextCp) { nextCp += 300 * SEG; time += 18; cpFlash = 1.6; beep(o, 880, .12, 'triangle', .08); setTimeout(() => beep(o, 1320, .18, 'triangle', .08), 120); }
      if (time <= 0) { time = 0; over = true; beep(o, 200, .6, 'square', .08, 60); }
    },
    draw(c) {
      const sky = c.createLinearGradient(0, 0, 0, H / 2); sky.addColorStop(0, '#0a0620'); sky.addColorStop(1, '#4a1a6a'); c.fillStyle = sky; c.fillRect(0, 0, W, H);
      const baseI = Math.floor(pos / SEG), base = segs[baseI % N], pct = (pos % SEG) / SEG;
      // skyline
      c.fillStyle = '#1b0f33'; const off = (base.curve * 0 + pos / LEN * 4000) % 640;
      for (let k = -1; k < 12; k++) { const bx = k * 64 - (px * 40 + off * .05) % 64, bh = 30 + ((k * 37 + 11) % 7) * 12; c.fillRect(bx, H / 2 - bh, 58, bh); }
      c.fillStyle = '#ff3d8b'; c.fillRect(0, H / 2 - 2, W, 2);
      let x = 0, dx = -base.curve * pct, maxy = H; const proj = [];
      const camX = px * ROADW, camZ = pos;
      for (let n = 0; n < DRAW; n++) {
        const s = segs[(baseI + n) % N], z1 = (baseI + n) * SEG - camZ, z2 = z1 + SEG;
        const p = (wx, wz) => { const sc = DEPTH / Math.max(1, wz); return { X: W / 2 + sc * (wx - camX) * W / 2, Y: H / 2 + sc * CAMH * H / 2, Wd: sc * ROADW * W / 2, sc }; };
        const a = p(x, z1), b = p(x + dx, z2); x += dx; dx += s.curve;
        proj.push({ s, a, b, clip: maxy, n });
        if (z1 <= DEPTH || b.Y >= maxy) continue;
        const alt = (s.i >> 2) & 1, fog = n / DRAW;
        c.fillStyle = alt ? '#0d1a14' : '#0a140f'; c.fillRect(0, b.Y, W, a.Y - b.Y);
        const quad = (x1, y1, w1, x2, y2, w2, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(x1 - w1, y1); c.lineTo(x2 - w2, y2); c.lineTo(x2 + w2, y2); c.lineTo(x1 + w1, y1); c.fill(); };
        quad(a.X, a.Y, a.Wd * 1.15, b.X, b.Y, b.Wd * 1.15, alt ? '#ff3d8b' : '#19e3c6');
        quad(a.X, a.Y, a.Wd, b.X, b.Y, b.Wd, alt ? '#24222e' : '#2a2834');
        if (alt) for (let l = 1; l < LANES; l++) { const lx = -1 + l * 2 / LANES; quad(a.X + a.Wd * lx, a.Y, a.Wd * .02, b.X + b.Wd * lx, b.Y, b.Wd * .02, '#d8d8e8'); }
        if (fog > .5) { c.fillStyle = `rgba(30,12,50,${(fog - .5) * 1.6})`; c.fillRect(0, b.Y, W, a.Y - b.Y); }
        maxy = b.Y;
      }
      // traffic, far to near
      const vis = [];
      for (const car of cars) { let dz = car.z - pos; if (dz < 0) dz += LEN; const n = Math.floor((car.z / SEG)) - baseI; const k = ((n % N) + N) % N; if (dz < DRAW * SEG && proj[k]) vis.push({ car, pr: proj[k], f: (car.z % SEG) / SEG }); }
      vis.sort((u, v) => v.pr.n - u.pr.n);
      for (const { car, pr, f } of vis) {
        const X = pr.a.X + (pr.b.X - pr.a.X) * f, Y = pr.a.Y + (pr.b.Y - pr.a.Y) * f, Wd = pr.a.Wd + (pr.b.Wd - pr.a.Wd) * f;
        const cw = Wd * .45, ch = cw * .55, cx = X + car.x * Wd; if (Y - ch > pr.clip || cw < 2) continue;
        c.fillStyle = car.col; c.fillRect(cx - cw / 2, Y - ch, cw, ch * .8); c.fillStyle = '#111'; c.fillRect(cx - cw * .35, Y - ch * 1.25, cw * .7, ch * .45);
        c.fillStyle = '#ff2030'; c.fillRect(cx - cw / 2, Y - ch * .5, cw * .18, ch * .14); c.fillRect(cx + cw * .32, Y - ch * .5, cw * .18, ch * .14);
      }
      // player car
      const bounce = hit > 0 ? Math.sin(hit * 60) * 3 : (Math.random() - .5) * sp / MAX * 1.5, cx = W / 2, cy = H - 30 + bounce;
      c.fillStyle = 'rgba(0,0,0,.5)'; c.beginPath(); c.ellipse(cx, cy + 6, 70, 10, 0, 0, TAU); c.fill();
      c.fillStyle = '#e11d48'; c.beginPath(); c.moveTo(cx - 66, cy); c.lineTo(cx - 58, cy - 30); c.lineTo(cx - 34, cy - 50); c.lineTo(cx + 34, cy - 50); c.lineTo(cx + 58, cy - 30); c.lineTo(cx + 66, cy); c.fill();
      c.fillStyle = '#1a1020'; c.fillRect(cx - 30, cy - 46, 60, 14); c.fillStyle = '#ff3040'; c.shadowColor = '#ff3040'; c.shadowBlur = 12; c.fillRect(cx - 58, cy - 22, 24, 7); c.fillRect(cx + 34, cy - 22, 24, 7); c.shadowBlur = 0;
      c.fillStyle = '#111'; c.fillRect(cx - 64, cy - 6, 22, 10); c.fillRect(cx + 42, cy - 6, 22, 10);
      // HUD
      glowText(c, `${Math.round(sp / MAX * 280)} km/h`, W - 16, 24, 22, '#19e3c6', 'right');
      glowText(c, `ZEIT ${Math.ceil(time)}`, 16, 24, 22, time < 10 ? '#ff3d8b' : '#ffd23f', 'left');
      glowText(c, `${Math.floor(dist / 100)} m`, W / 2, 24, 22, '#fff');
      if (cpFlash > 0) glowText(c, 'CHECKPOINT! +18 s', W / 2, 120, 34, '#7dffb0');
    }
  };
  return g;
}

// ------------------------------------------------------------------ NEON SNAKE
function snake(o) {
  const W = 640, H = 480, C = 20, GW = 32, GH = 22, OY = 40;
  let body = [[8, 11], [7, 11], [6, 11]], dir = [1, 0], next = [1, 0], acc = 0, step = .12, food, bonus = null, score = 0, over = false, grow = 0, t = 0;
  const free = () => { for (; ;) { const p = [Math.floor(rnd(GW)), Math.floor(rnd(GH))]; if (!body.some(b => b[0] === p[0] && b[1] === p[1])) return p; } };
  food = free();
  return {
    W, H, hint: 'Pfeiltasten / WASD steuern', get score() { return score; }, get over() { return over; },
    update(dt, I) {
      if (over) return; t += dt;
      const want = I.left ? [-1, 0] : I.right ? [1, 0] : I.up ? [0, -1] : I.down ? [0, 1] : null;
      if (want && !(want[0] === -dir[0] && want[1] === -dir[1])) next = want;
      if (bonus) { bonus.t -= dt; if (bonus.t <= 0) bonus = null; }
      acc += dt; while (acc >= step && !over) {
        acc -= step; dir = next; const h = [body[0][0] + dir[0], body[0][1] + dir[1]];
        if (h[0] < 0 || h[1] < 0 || h[0] >= GW || h[1] >= GH || body.some(b => b[0] === h[0] && b[1] === h[1])) { over = true; beep(o, 180, .5, 'sawtooth', .08, 50); break; }
        body.unshift(h);
        if (h[0] === food[0] && h[1] === food[1]) { score += 10; grow += 2; food = free(); step = Math.max(.05, step * .97); beep(o, 660, .06, 'square', .05); if (!bonus && Math.random() < .3) bonus = { p: free(), t: 6 }; }
        else if (bonus && h[0] === bonus.p[0] && h[1] === bonus.p[1]) { score += 50; grow += 4; bonus = null; beep(o, 990, .15, 'triangle', .07, 1500); }
        if (grow > 0) grow--; else body.pop();
      }
    },
    draw(c) {
      c.fillStyle = '#04060a'; c.fillRect(0, 0, W, H);
      c.strokeStyle = 'rgba(125,255,176,.07)'; c.lineWidth = 1; for (let x = 0; x <= GW; x++) { c.beginPath(); c.moveTo(x * C, OY); c.lineTo(x * C, OY + GH * C); c.stroke(); } for (let y = 0; y <= GH; y++) { c.beginPath(); c.moveTo(0, OY + y * C); c.lineTo(W, OY + y * C); c.stroke(); }
      c.strokeStyle = '#7dffb0'; c.lineWidth = 2; c.strokeRect(1, OY, W - 2, GH * C);
      c.shadowColor = '#ff3d8b'; c.shadowBlur = 16; c.fillStyle = '#ff3d8b'; c.beginPath(); c.arc(food[0] * C + C / 2, OY + food[1] * C + C / 2, 7 + Math.sin(t * 8), 0, TAU); c.fill();
      if (bonus) { c.shadowColor = '#ffd23f'; c.fillStyle = '#ffd23f'; c.beginPath(); const bx = bonus.p[0] * C + C / 2, by = OY + bonus.p[1] * C + C / 2; for (let k = 0; k < 10; k++) { const r = k % 2 ? 4 : 10, a = k / 10 * TAU + t * 2; c.lineTo(bx + Math.cos(a) * r, by + Math.sin(a) * r); } c.fill(); }
      c.shadowColor = '#7dffb0'; body.forEach(([x, y], k) => { c.fillStyle = k === 0 ? '#d8fff0' : `hsl(${150 - k * 1.5},100%,${60 - Math.min(25, k)}%)`; c.fillRect(x * C + 2, OY + y * C + 2, C - 4, C - 4); });
      c.shadowBlur = 0; const [hx, hy] = body[0]; c.fillStyle = '#04060a'; c.fillRect(hx * C + 6 + dir[0] * 3, OY + hy * C + 6 + dir[1] * 3, 3, 3); c.fillRect(hx * C + 11 + dir[0] * 3, OY + hy * C + 11 + dir[1] * 3, 3, 3);
      glowText(c, `PUNKTE ${score}`, 12, 20, 20, '#7dffb0', 'left'); glowText(c, `LÄNGE ${body.length}`, W - 12, 20, 20, '#ff3d8b', 'right');
    }
  };
}

// ------------------------------------------------------------------ MAMPF-LABYRINTH (maze, dots, chasing glitches)
function maze(o) {
  const MAP = [
    '###################',
    '#o.......#.......o#',
    '#.##.###.#.###.##.#',
    '#.................#',
    '#.##.#.#####.#.##.#',
    '#....#...#...#....#',
    '####.### # ###.####',
    '   #.#   G   #.#   ',
    '####.# ##-## #.####',
    '    .  #GGG#  .    ',
    '####.# ##### #.####',
    '   #.#       #.#   ',
    '####.# ##### #.####',
    '#........#........#',
    '#.##.###.#.###.##.#',
    '#o.#.....P.....#.o#',
    '##.#.#.#####.#.#.##',
    '#....#...#...#....#',
    '#.######.#.######.#',
    '#.................#',
    '###################'];
  const T = 22, GW = MAP[0].length, GH = MAP.length, W = GW * T, H = GH * T + 36, OY = 36;
  const grid = MAP.map(r => r.split('')); let dots = 0; grid.forEach(r => r.forEach(ch => { if (ch === '.' || ch === 'o') dots++; }));
  const wall = (x, y) => { if (x < 0 || x >= GW) return false; const ch = grid[y]?.[x]; return ch === '#' || ch === undefined; };
  const find = ch => { const out = []; MAP.forEach((r, y) => [...r].forEach((c, x) => { if (c === ch) out.push([x, y]); })); return out; };
  const P0 = find('P')[0], G0 = find('G');
  const mk = (x, y, sp) => ({ x, y, fx: x, fy: y, dx: 0, dy: 0, sp, prog: 0 });
  let me = mk(...P0, 6.2), want = [0, 0], ghosts = [], score = 0, lives = 3, over = false, power = 0, t = 0, dead = 0, combo = 0, level = 1;
  const cols = ['#ff3d8b', '#19e3c6', '#ff8a3d', '#b66bff'];
  const reset = () => { me = mk(...P0, 6.2); want = [0, 0]; ghosts = G0.map(([x, y], k) => ({ ...mk(x, y, 4.6 + level * .3), col: cols[k], home: [x, y], wait: k * 2.5, eaten: false })); };
  reset();
  const can = (e, dx, dy) => { const nx = e.x + dx, ny = e.y + dy, ch = grid[ny]?.[(nx + GW) % GW]; return ch !== '#' && ch !== undefined && !(ch === '-' && !e.eaten && e !== me && false) && !(ch === '-' && e === me); };
  function moveEnt(e, dt, choose) {
    if (e.dx === 0 && e.dy === 0) { const d = choose(e); if (d && can(e, d[0], d[1])) { e.dx = d[0]; e.dy = d[1]; } else return; }
    e.prog += e.sp * dt;
    while (e.prog >= 1) {
      e.prog -= 1; e.x = (e.x + e.dx + GW) % GW; e.y += e.dy;
      const d = choose(e); if (d && can(e, d[0], d[1])) { e.dx = d[0]; e.dy = d[1]; } else if (!can(e, e.dx, e.dy)) { e.dx = e.dy = 0; e.prog = 0; break; }
    }
    e.fx = e.x + e.dx * e.prog; e.fy = e.y + e.dy * e.prog;
  }
  const ghostChoose = gh => {
    const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => !(dx === -gh.dx && dy === -gh.dy && (gh.dx || gh.dy)) && can(gh, dx, dy));
    if (!opts.length) return [-gh.dx, -gh.dy];
    const tgt = gh.eaten ? gh.home : power > 0 ? [GW - me.x, GH - me.y] : [me.x, me.y];
    if (!gh.eaten && Math.random() < .2) return opts[Math.floor(rnd(opts.length))];
    opts.sort((a, b) => Math.hypot(gh.x + a[0] - tgt[0], gh.y + a[1] - tgt[1]) - Math.hypot(gh.x + b[0] - tgt[0], gh.y + b[1] - tgt[1]));
    return opts[0];
  };
  return {
    W, H, hint: 'Pfeiltasten / WASD · friss alle Punkte, meide die Glitches', get score() { return score; }, get over() { return over; },
    update(dt, I) {
      if (over) return; t += dt;
      if (dead > 0) { dead -= dt; if (dead <= 0) { if (lives <= 0) over = true; else reset(); } return; }
      if (I.left) want = [-1, 0]; if (I.right) want = [1, 0]; if (I.up) want = [0, -1]; if (I.down) want = [0, 1];
      if (want[0] === -me.dx && want[1] === -me.dy && (me.dx || me.dy)) { me.x += me.dx; me.y += me.dy; me.x = (me.x + GW) % GW; me.prog = 1 - me.prog; me.dx = want[0]; me.dy = want[1]; }
      moveEnt(me, dt, e => can(e, want[0], want[1]) ? want : [e.dx, e.dy]);
      const ch = grid[me.y]?.[me.x];
      if (ch === '.') { grid[me.y][me.x] = ' '; score += 10; dots--; if ((dots & 1) === 0) beep(o, 520, .04, 'square', .03); }
      if (ch === 'o') { grid[me.y][me.x] = ' '; score += 50; dots--; power = 7; combo = 0; ghosts.forEach(g => { if (!g.eaten) { g.dx = -g.dx; g.dy = -g.dy; } }); beep(o, 300, .3, 'triangle', .07, 900); }
      power = Math.max(0, power - dt);
      for (const gh of ghosts) {
        if (gh.wait > 0) { gh.wait -= dt; continue; }
        gh.sp = gh.eaten ? 10 : power > 0 ? 3.2 : 4.6 + level * .3; moveEnt(gh, dt, ghostChoose);
        if (gh.eaten && gh.x === gh.home[0] && gh.y === gh.home[1]) gh.eaten = false;
        if (!gh.eaten && Math.hypot(gh.fx - me.fx, gh.fy - me.fy) < .7) {
          if (power > 0) { gh.eaten = true; combo++; score += 200 * combo; beep(o, 1200, .2, 'square', .06, 300); }
          else { lives--; dead = 1.6; beep(o, 400, .9, 'sawtooth', .08, 40); return; }
        }
      }
      if (dots <= 0) { level++; score += 500; grid.splice(0, grid.length, ...MAP.map(r => r.split(''))); grid.forEach(r => r.forEach(c => { if (c === '.' || c === 'o') dots++; })); reset(); beep(o, 880, .4, 'triangle', .08, 1760); }
    },
    draw(c) {
      c.fillStyle = '#04030c'; c.fillRect(0, 0, W, H);
      for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
        const ch = grid[y][x], X = x * T, Y = OY + y * T;
        if (ch === '#') { c.fillStyle = '#10124a'; c.fillRect(X, Y, T, T); c.strokeStyle = '#4d5bff'; c.lineWidth = 2; c.shadowColor = '#4d5bff'; c.shadowBlur = 6;
          if (!wall(x, y - 1)) { c.beginPath(); c.moveTo(X, Y + 1); c.lineTo(X + T, Y + 1); c.stroke(); } if (!wall(x, y + 1)) { c.beginPath(); c.moveTo(X, Y + T - 1); c.lineTo(X + T, Y + T - 1); c.stroke(); }
          if (!wall(x - 1, y)) { c.beginPath(); c.moveTo(X + 1, Y); c.lineTo(X + 1, Y + T); c.stroke(); } if (!wall(x + 1, y)) { c.beginPath(); c.moveTo(X + T - 1, Y); c.lineTo(X + T - 1, Y + T); c.stroke(); } c.shadowBlur = 0; }
        if (ch === '-') { c.fillStyle = '#ff9ecb'; c.fillRect(X, Y + T / 2 - 2, T, 4); }
        if (ch === '.') { c.fillStyle = '#ffe9b8'; c.fillRect(X + T / 2 - 2, Y + T / 2 - 2, 4, 4); }
        if (ch === 'o') { c.fillStyle = '#ffd23f'; c.shadowColor = '#ffd23f'; c.shadowBlur = 12; c.beginPath(); c.arc(X + T / 2, Y + T / 2, 5 + Math.sin(t * 6) * 1.5, 0, TAU); c.fill(); c.shadowBlur = 0; }
      }
      // player: a round neon blob with eyes looking where it moves
      const px = me.fx * T + T / 2, py = OY + me.fy * T + T / 2, sq = 1 + Math.sin(t * 14) * .08;
      if (dead <= 0 || Math.floor(dead * 8) % 2) {
        c.fillStyle = '#7dffb0'; c.shadowColor = '#7dffb0'; c.shadowBlur = 14; c.beginPath(); c.ellipse(px, py, 9 * sq, 9 / sq, 0, 0, TAU); c.fill(); c.shadowBlur = 0;
        c.fillStyle = '#fff'; for (const s of [-1, 1]) { c.beginPath(); c.arc(px + s * 3.5 + me.dx * 2, py - 2 + me.dy * 2, 3, 0, TAU); c.fill(); }
        c.fillStyle = '#04030c'; for (const s of [-1, 1]) { c.beginPath(); c.arc(px + s * 3.5 + me.dx * 3, py - 2 + me.dy * 3, 1.4, 0, TAU); c.fill(); }
      }
      // glitches: spiky triangles
      for (const gh of ghosts) {
        const gx = gh.fx * T + T / 2, gy = OY + gh.fy * T + T / 2, scared = power > 0 && !gh.eaten, blink = scared && power < 2 && Math.floor(t * 8) % 2;
        if (!gh.eaten) { c.fillStyle = scared ? (blink ? '#fff' : '#3b5bff') : gh.col; c.shadowColor = c.fillStyle; c.shadowBlur = 10; c.beginPath(); for (let k = 0; k < 8; k++) { const a = k / 8 * TAU + t * 3, r = k % 2 ? 6 : 10; c.lineTo(gx + Math.cos(a) * r, gy + Math.sin(a) * r); } c.fill(); c.shadowBlur = 0; }
        c.fillStyle = '#fff'; c.fillRect(gx - 5, gy - 3, 4, 4); c.fillRect(gx + 1, gy - 3, 4, 4); c.fillStyle = '#000'; c.fillRect(gx - 4 + gh.dx, gy - 2 + gh.dy, 2, 2); c.fillRect(gx + 2 + gh.dx, gy - 2 + gh.dy, 2, 2);
      }
      glowText(c, `PUNKTE ${score}`, 10, 18, 18, '#ffd23f', 'left'); glowText(c, `LEVEL ${level}`, W / 2, 18, 18, '#19e3c6'); glowText(c, '● '.repeat(lives).trim(), W - 10, 18, 18, '#7dffb0', 'right');
    }
  };
}

// ------------------------------------------------------------------ UFO-ALARM (wave shooter)
function ufo(o) {
  const W = 640, H = 480;
  const stars = Array.from({ length: 90 }, () => ({ x: rnd(W), y: rnd(H), s: rnd(.3, 1.5) }));
  let ship = { x: W / 2, cd: 0, inv: 0 }, shots = [], bombs = [], ufos = [], boom = [], score = 0, lives = 3, wave = 0, over = false, t = 0, banner = 0;
  const spawnWave = () => {
    wave++; banner = 2;
    const n = 6 + wave * 2, kind = wave % 3;
    for (let k = 0; k < n; k++) ufos.push({ k, t: -k * .35, kind, hp: wave > 4 && k % 4 === 0 ? 2 : 1, x: -50, y: -50, cx: 80 + (k % 8) * 68, cy: 60 + Math.floor(k / 8) * 44, dive: 0, dvx: 0, col: ['#ff3d8b', '#19e3c6', '#ffd23f', '#b66bff'][k % 4] });
  };
  const blast = (x, y, col, n = 18) => { for (let k = 0; k < n; k++) { const a = rnd(TAU), s = rnd(40, 220); boom.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, l: rnd(.3, .8), col }); } };
  return {
    W, H, hint: '← → bewegen · Leertaste schießen', get score() { return score; }, get over() { return over; },
    update(dt, I) {
      t += dt; for (const s of stars) { s.y += s.s * 40 * dt; if (s.y > H) { s.y = 0; s.x = rnd(W); } }
      for (const p of boom) { p.x += p.vx * dt; p.y += p.vy * dt; p.l -= dt; } boom = boom.filter(p => p.l > 0);
      if (over) return;
      if (!ufos.length) spawnWave(); banner -= dt;
      ship.x = clamp(ship.x + (I.left ? -1 : I.right ? 1 : 0) * 340 * dt, 24, W - 24); ship.cd -= dt; ship.inv -= dt;
      if ((I.a || I.up) && ship.cd <= 0) { shots.push({ x: ship.x, y: H - 52 }); ship.cd = .24; beep(o, 900, .05, 'square', .03, 400); }
      for (const s of shots) s.y -= 520 * dt; shots = shots.filter(s => s.y > -10);
      const sp = 1 + wave * .08;
      for (const u of ufos) {
        u.t += dt * sp;
        if (u.t < 0) continue;
        if (u.dive) { u.y += 190 * sp * dt; u.x += u.dvx * dt + Math.sin(u.t * 5) * 90 * dt; if (u.y > H + 30) { u.dive = 0; u.y = -30; u.t = 1.5; } }
        else if (u.t < 1.5) { const k = u.t / 1.5, sx = u.k % 2 ? W + 40 : -40; u.x = sx + (u.cx - sx) * k + Math.sin(k * Math.PI) * (u.kind === 1 ? 120 : -80); u.y = -40 + (u.cy + 40) * k + Math.sin(k * Math.PI * 2) * 40; }
        else { u.x = u.cx + Math.sin(t * 1.3 + u.k) * (30 + wave * 4); u.y = u.cy + Math.sin(t * 2.1 + u.k * .7) * 10; if (Math.random() < dt * (.04 + wave * .012)) { u.dive = 1; u.dvx = (ship.x - u.x) * .4; } }
        if (u.t > 1.5 && Math.random() < dt * (.08 + wave * .025)) bombs.push({ x: u.x, y: u.y + 10, vx: (ship.x - u.x) * .12 * (Math.random() < .5 ? 1 : 0) });
        for (const s of shots) if (!s.dead && Math.abs(s.x - u.x) < 22 && Math.abs(s.y - u.y) < 14) { s.dead = 1; u.hp--; if (u.hp <= 0) { u.dead = 1; score += u.dive ? 150 : 50; blast(u.x, u.y, u.col); beep(o, 220, .2, 'sawtooth', .05, 60); } else beep(o, 600, .05, 'square', .04); }
        if (ship.inv <= 0 && Math.abs(u.x - ship.x) < 26 && Math.abs(u.y - (H - 34)) < 20) { u.dead = 1; blast(u.x, u.y, u.col); hitShip(); }
      }
      shots = shots.filter(s => !s.dead); ufos = ufos.filter(u => !u.dead);
      for (const b of bombs) { b.y += 230 * dt; b.x += b.vx * dt; if (ship.inv <= 0 && Math.abs(b.x - ship.x) < 18 && Math.abs(b.y - (H - 34)) < 14) { b.dead = 1; hitShip(); } }
      bombs = bombs.filter(b => !b.dead && b.y < H + 10);
      function hitShip() { lives--; ship.inv = 2; blast(ship.x, H - 34, '#19e3c6', 30); beep(o, 120, .6, 'sawtooth', .09, 40); if (lives <= 0) over = true; }
    },
    draw(c) {
      c.fillStyle = '#020210'; c.fillRect(0, 0, W, H);
      c.fillStyle = '#fff'; for (const s of stars) { c.globalAlpha = s.s / 1.5; c.fillRect(s.x, s.y, s.s * 1.5, s.s * 1.5); } c.globalAlpha = 1;
      for (const u of ufos) { if (u.t < 0) continue; c.shadowColor = u.col; c.shadowBlur = 12; c.fillStyle = u.col; c.beginPath(); c.ellipse(u.x, u.y, 20, 7, 0, 0, TAU); c.fill(); c.fillStyle = u.hp > 1 ? '#fff' : '#bfe8ff'; c.beginPath(); c.arc(u.x, u.y - 4, 8, Math.PI, 0); c.fill(); c.shadowBlur = 0; c.fillStyle = '#fff'; for (let k = -1; k <= 1; k++) if (Math.floor(t * 6 + k) % 2) c.fillRect(u.x + k * 10 - 1.5, u.y + 1, 3, 3); }
      c.fillStyle = '#ffd23f'; for (const s of shots) c.fillRect(s.x - 1.5, s.y - 8, 3, 12);
      c.fillStyle = '#ff3d8b'; for (const b of bombs) { c.beginPath(); c.arc(b.x, b.y, 4, 0, TAU); c.fill(); }
      for (const p of boom) { c.globalAlpha = Math.min(1, p.l * 2); c.fillStyle = p.col; c.fillRect(p.x, p.y, 3, 3); } c.globalAlpha = 1;
      if (!over && (ship.inv <= 0 || Math.floor(t * 10) % 2)) { const x = ship.x, y = H - 34; c.shadowColor = '#19e3c6'; c.shadowBlur = 14; c.fillStyle = '#19e3c6'; c.beginPath(); c.moveTo(x, y - 18); c.lineTo(x + 20, y + 12); c.lineTo(x + 6, y + 6); c.lineTo(x - 6, y + 6); c.lineTo(x - 20, y + 12); c.fill(); c.shadowBlur = 0; c.fillStyle = '#ff8a3d'; c.fillRect(x - 4, y + 8, 8, 4 + Math.random() * 6); }
      glowText(c, `PUNKTE ${score}`, 12, 20, 20, '#ffd23f', 'left'); glowText(c, `WELLE ${wave}`, W / 2, 20, 20, '#19e3c6'); glowText(c, '▲ '.repeat(Math.max(0, lives)).trim(), W - 12, 20, 20, '#19e3c6', 'right');
      if (banner > 0) glowText(c, `WELLE ${wave}`, W / 2, H / 2, 46, '#ff3d8b');
    }
  };
}

// ------------------------------------------------------------------ NEON FLIPPER (pinball)
function pinball(o) {
  const W = 400, H = 640, R = 8, GRAV = 900;
  const segs = []; const L = (x1, y1, x2, y2, k = .55, pts = 0) => segs.push({ x1, y1, x2, y2, k, pts });
  // table outline
  L(20, 640, 20, 120); L(20, 120, 80, 40); L(80, 40, 320, 40); L(320, 40, 380, 100); L(380, 100, 380, 640);
  L(350, 640, 350, 150); // plunger lane wall
  L(20, 470, 112, 548); L(350, 470, 268, 548); // slopes to flippers
  L(50, 380, 50, 450, .6); L(50, 450, 100, 490, .6); L(320, 380, 320, 450, .6); L(320, 450, 270, 490, .6); // inlane guides
  L(60, 300, 95, 360, 1.3, 25); L(310, 300, 275, 360, 1.3, 25); // slingshots
  L(150, 120, 150, 150, .5); L(200, 120, 200, 150, .5); L(250, 120, 250, 150, .5); // top lanes
  const bumpers = [{ x: 140, y: 210, r: 22 }, { x: 240, y: 210, r: 22 }, { x: 190, y: 280, r: 22 }, { x: 290, y: 130, r: 16 }].map(b => ({ ...b, lit: 0 }));
  const targets = [{ x: 70, y: 200 }, { x: 70, y: 230 }, { x: 70, y: 260 }].map(tg => ({ ...tg, down: false }));
  const flip = [{ x: 112, y: 548, len: 62, rest: .5, up: -.5, a: .5, w: 0, s: 1 }, { x: 268, y: 548, len: 62, rest: Math.PI - .5, up: Math.PI + .5, a: Math.PI - .5, w: 0, s: -1 }];
  let ball = null, balls = 3, score = 0, over = false, plunge = 0, t = 0, msg = '', msgT = 0, mult = 1;
  const newBall = () => { ball = { x: 365, y: 600, vx: 0, vy: 0, lane: true }; };
  newBall();
  const tip = f => ({ x: f.x + Math.cos(f.a) * f.len, y: f.y + Math.sin(f.a) * f.len });
  function collideSeg(x1, y1, x2, y2, k, pts, rad, vx2 = 0, vy2 = 0) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy; let u = ((ball.x - x1) * dx + (ball.y - y1) * dy) / l2; u = clamp(u, 0, 1);
    const cx = x1 + dx * u, cy = y1 + dy * u, ex = ball.x - cx, ey = ball.y - cy, d = Math.hypot(ex, ey), rr = R + rad;
    if (d >= rr || d === 0) return false;
    const nx = ex / d, ny = ey / d; ball.x = cx + nx * rr; ball.y = cy + ny * rr;
    const rvx = ball.vx - vx2, rvy = ball.vy - vy2, vn = rvx * nx + rvy * ny;
    if (vn < 0) { ball.vx -= (1 + k) * vn * nx; ball.vy -= (1 + k) * vn * ny; if (pts) { add(pts); beep(o, 500, .05, 'square', .05); } }
    return true;
  }
  const add = p => { score += p * mult; };
  return {
    W, H, hint: '← / A linker Flipper · → / D rechter Flipper · Leertaste halten = abschießen', get score() { return score; }, get over() { return over; },
    update(dt, I) {
      t += dt; msgT -= dt; if (over) return;
      for (const [k, f] of flip.entries()) { const on = k === 0 ? I.left : I.right; const target = on ? f.up : f.rest, old = f.a; const spd = 22; if (f.s > 0) f.a = on ? Math.max(target, f.a - spd * dt) : Math.min(target, f.a + spd * .6 * dt); else f.a = on ? Math.min(target, f.a + spd * dt) : Math.max(target, f.a - spd * .6 * dt); f.w = (f.a - old) / dt; if (on && !f.was) beep(o, 160, .04, 'square', .04); f.was = on; }
      if (ball.lane) { if (I.a || I.down) plunge = Math.min(1, plunge + dt * 1.2); else if (plunge > 0) { ball.vy = -900 - plunge * 900; plunge = 0; ball.lane = false; beep(o, 300, .2, 'triangle', .06, 900); } }
      const N = 10, h = dt / N;
      for (let s = 0; s < N; s++) {
        ball.vy += GRAV * h; ball.x += ball.vx * h; ball.y += ball.vy * h;
        if (ball.lane && ball.y > 600) { ball.y = 600; ball.vy = 0; }
        for (const sg of segs) collideSeg(sg.x1, sg.y1, sg.x2, sg.y2, sg.k, sg.pts, 2);
        for (const b of bumpers) { const dx = ball.x - b.x, dy = ball.y - b.y, d = Math.hypot(dx, dy); if (d < R + b.r) { const nx = dx / d, ny = dy / d; ball.x = b.x + nx * (R + b.r); ball.y = b.y + ny * (R + b.r); const vn = ball.vx * nx + ball.vy * ny; if (vn < 0) { ball.vx -= 2 * vn * nx; ball.vy -= 2 * vn * ny; } ball.vx += nx * 260; ball.vy += ny * 260; b.lit = .25; add(100); beep(o, 700 + b.r * 10, .06, 'triangle', .06); } }
        for (const tg of targets) if (!tg.down && Math.abs(ball.x - tg.x) < 12 && Math.abs(ball.y - tg.y) < 14) { tg.down = true; ball.vx = Math.abs(ball.vx) + 60; add(250); beep(o, 1000, .08, 'square', .05); if (targets.every(q => q.down)) { mult++; msg = `MULTIPLIKATOR x${mult}!`; msgT = 2; targets.forEach(q => q.down = false); add(1000); } }
        for (const f of flip) { const tp = tip(f); const u = .5; const cvx = -Math.sin(f.a) * f.w * f.len * u, cvy = Math.cos(f.a) * f.w * f.len * u; collideSeg(f.x, f.y, tp.x, tp.y, .3, 0, 6, cvx, cvy); }
        const sp = Math.hypot(ball.vx, ball.vy); if (sp > 1600) { ball.vx *= 1600 / sp; ball.vy *= 1600 / sp; }
      }
      if (ball.y < 160 && ball.x < 300 && ball.x > 120 && Math.abs(ball.vy) < 80 && !ball.topT) { ball.topT = 1; }
      for (const b of bumpers) b.lit = Math.max(0, b.lit - dt);
      if (ball.y > H + 20) { balls--; beep(o, 200, .7, 'sawtooth', .08, 50); if (balls <= 0) over = true; else { msg = `NOCH ${balls} ${balls === 1 ? 'KUGEL' : 'KUGELN'}`; msgT = 1.6; newBall(); } }
    },
    draw(c) {
      const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1a0b2e'); bg.addColorStop(1, '#070312'); c.fillStyle = bg; c.fillRect(0, 0, W, H);
      c.globalAlpha = .12; c.fillStyle = '#b66bff'; c.font = '64px "Russo One"'; c.textAlign = 'center'; c.fillText('NEON', 190, 420); c.globalAlpha = 1;
      c.lineCap = 'round'; c.lineWidth = 4; c.strokeStyle = '#b66bff'; c.shadowColor = '#b66bff'; c.shadowBlur = 10;
      for (const s of segs) { c.strokeStyle = s.pts ? '#ff3d8b' : '#b66bff'; c.beginPath(); c.moveTo(s.x1, s.y1); c.lineTo(s.x2, s.y2); c.stroke(); }
      for (const b of bumpers) { c.fillStyle = b.lit > 0 ? '#fff' : '#19e3c6'; c.shadowColor = '#19e3c6'; c.shadowBlur = b.lit > 0 ? 30 : 12; c.beginPath(); c.arc(b.x, b.y, b.r, 0, TAU); c.fill(); c.fillStyle = '#0a0418'; c.beginPath(); c.arc(b.x, b.y, b.r * .55, 0, TAU); c.fill(); }
      for (const tg of targets) { c.fillStyle = tg.down ? '#333' : '#ffd23f'; c.shadowColor = '#ffd23f'; c.shadowBlur = tg.down ? 0 : 10; c.fillRect(tg.x - 5, tg.y - 10, 10, 20); }
      c.lineWidth = 12; c.strokeStyle = '#ffd23f'; c.shadowColor = '#ffd23f'; for (const f of flip) { const tp = tip(f); c.beginPath(); c.moveTo(f.x, f.y); c.lineTo(tp.x, tp.y); c.stroke(); }
      c.shadowBlur = 0; c.fillStyle = '#333'; c.fillRect(356, 610 + plunge * 24, 20, 30);
      c.fillStyle = '#e8e8f0'; c.shadowColor = '#fff'; c.shadowBlur = 8; c.beginPath(); c.arc(ball.x, ball.y, R, 0, TAU); c.fill(); c.shadowBlur = 0;
      glowText(c, `${score}`, W / 2, 18, 22, '#ffd23f'); glowText(c, `KUGELN ${balls}`, 26, 18, 14, '#19e3c6', 'left'); glowText(c, `x${mult}`, W - 26, 18, 16, '#ff3d8b', 'right');
      if (ball.lane) glowText(c, 'LEERTASTE HALTEN', W / 2, 600, 16, '#19e3c6');
      if (msgT > 0) glowText(c, msg, W / 2, 330, 24, '#ff3d8b');
    }
  };
}

// ------------------------------------------------------------------ LOUNGE BILLARD (clear the table)
function pool(o, view) {
  const W = 640, H = 400, X0 = 40, Y0 = 50, TW = 560, TH = 300, R = 9;
  const pockets = [[X0, Y0], [X0 + TW / 2, Y0 - 4], [X0 + TW, Y0], [X0, Y0 + TH], [X0 + TW / 2, Y0 + TH + 4], [X0 + TW, Y0 + TH]];
  const cols = ['#ffd23f', '#1d4ed8', '#dc2626', '#7c3aed', '#f97316', '#16a34a', '#7f1d1d', '#111', '#ffd23f', '#1d4ed8', '#dc2626', '#7c3aed', '#f97316', '#16a34a', '#7f1d1d'];
  let balls = [], cue, aim = 0, power = 0, charging = false, shots = 0, potted = 0, fouls = 0, score = 0, over = false, moving = false, msg = '', msgT = 0, streak = 0, pottedThisShot = 0, cueIn = false, drag = null;
  const rack = () => {
    balls = []; cue = { x: X0 + TW * .25, y: Y0 + TH / 2, vx: 0, vy: 0, col: '#f5f2ea', cue: true }; balls.push(cue);
    let k = 0; for (let row = 0; row < 5; row++) for (let i = 0; i <= row; i++) balls.push({ x: X0 + TW * .7 + row * R * 1.8, y: Y0 + TH / 2 - row * R + i * R * 2.02, vx: 0, vy: 0, col: cols[k], stripe: k >= 8, n: ++k });
  };
  rack();
  const shoot = p => { if (moving || over) return; cue.vx = Math.cos(aim) * p * 1300; cue.vy = Math.sin(aim) * p * 1300; shots++; moving = true; pottedThisShot = 0; cueIn = false; beep(o, 240, .05, 'square', .06); };
  view.pointer = (type, x, y) => {
    if (moving || over) return;
    if (type === 'down') drag = { x, y };
    if (drag) { aim = Math.atan2(cue.y - y, cue.x - x); if (type === 'move' && drag) power = clamp(Math.hypot(x - cue.x, y - cue.y) / 180, 0, 1); }
    if (type === 'up' && drag) { if (power > .05) shoot(power); power = 0; drag = null; }
  };
  return {
    W, H, hint: 'Ziehen & loslassen zum Stoßen · oder ← → zielen, Leertaste halten', get dbg() { return balls.slice(0, 3).map(b => [b.x | 0, b.y | 0, b.vx | 0]); }, get score() { return score; }, get over() { return over; },
    update(dt, I) {
      msgT -= dt; if (over) return;
      if (!moving) {
        if (I.left) aim -= dt * 1.6 * (I.down ? .25 : 1); if (I.right) aim += dt * 1.6 * (I.down ? .25 : 1);
        if (I.a) { charging = true; power = Math.min(1, power + dt * .8); } else if (charging) { charging = false; shoot(power); power = 0; }
      }
      const N = 8, h = dt / N;
      for (let s = 0; s < N; s++) {
        for (const b of balls) { b.x += b.vx * h; b.y += b.vy * h; const sp = Math.hypot(b.vx, b.vy); if (sp > 0) { const f = Math.max(0, sp - 160 * h) / sp; b.vx *= f; b.vy *= f; } if (sp < 4) b.vx = b.vy = 0;
          if (b.x < X0 + R) { b.x = X0 + R; b.vx = Math.abs(b.vx) * .8; } if (b.x > X0 + TW - R) { b.x = X0 + TW - R; b.vx = -Math.abs(b.vx) * .8; }
          if (b.y < Y0 + R) { b.y = Y0 + R; b.vy = Math.abs(b.vy) * .8; } if (b.y > Y0 + TH - R) { b.y = Y0 + TH - R; b.vy = -Math.abs(b.vy) * .8; } }
        for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
          const a = balls[i], b = balls[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          if (d < R * 2 && d > 0) { const nx = dx / d, ny = dy / d, ov = R * 2 - d; a.x -= nx * ov / 2; a.y -= ny * ov / 2; b.x += nx * ov / 2; b.y += ny * ov / 2;
            const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny; if (vn > 0) { a.vx -= vn * nx * .96; a.vy -= vn * ny * .96; b.vx += vn * nx * .96; b.vy += vn * ny * .96; if (vn > 60 && s === 0) beep(o, 1400, .02, 'sine', Math.min(.06, vn / 8000)); } }
        }
        for (const b of balls) for (const [px, py] of pockets) if (Math.hypot(b.x - px, b.y - py) < R * 1.9) { b.in = true; }
        for (const b of balls.filter(b => b.in)) { if (b.cue) { cueIn = true; b.in = false; b.vx = b.vy = 0; b.x = -100; } else { potted++; pottedThisShot++; streak++; score += 100 * streak; beep(o, 520 + streak * 80, .12, 'triangle', .07); } }
        balls = balls.filter(b => !b.in);
      }
      if (moving && balls.every(b => b.vx === 0 && b.vy === 0)) {
        moving = false;
        if (cueIn) { fouls++; streak = 0; score = Math.max(0, score - 150); msg = `FOUL! Weiße versenkt (${fouls}/3)`; msgT = 2; cue.x = X0 + TW * .25; cue.y = Y0 + TH / 2; let tries = 0; while (balls.some(b => b !== cue && Math.hypot(b.x - cue.x, b.y - cue.y) < R * 2.2) && tries++ < 50) cue.y += R * 2.2; if (fouls >= 3) { over = true; msg = 'DREI FOULS – SPIEL VORBEI'; msgT = 9; } }
        else if (!pottedThisShot) streak = 0;
        if (balls.length === 1) { over = true; score += Math.max(0, 3000 - shots * 100); msg = `TISCH LEER in ${shots} Stößen!`; msgT = 9; beep(o, 880, .5, 'triangle', .08, 1760); }
      }
    },
    draw(c) {
      c.fillStyle = '#0d0a10'; c.fillRect(0, 0, W, H);
      c.fillStyle = '#3b2414'; c.fillRect(X0 - 22, Y0 - 22, TW + 44, TH + 44); c.fillStyle = '#0f6b45'; c.fillRect(X0, Y0, TW, TH);
      const lg = c.createRadialGradient(X0 + TW / 2, Y0 + TH / 2, 20, X0 + TW / 2, Y0 + TH / 2, TW / 1.6); lg.addColorStop(0, 'rgba(255,255,220,.12)'); lg.addColorStop(1, 'rgba(0,0,0,.35)'); c.fillStyle = lg; c.fillRect(X0, Y0, TW, TH);
      c.fillStyle = '#e8d9a8'; for (let k = 1; k < 8; k++) { if (k === 4) continue; c.fillRect(X0 + TW * k / 8 - 2, Y0 - 13, 4, 4); c.fillRect(X0 + TW * k / 8 - 2, Y0 + TH + 9, 4, 4); }
      c.fillStyle = '#000'; for (const [px, py] of pockets) { c.beginPath(); c.arc(px, py, R * 1.7, 0, TAU); c.fill(); }
      if (!moving && !over) { // aim line
        c.setLineDash([6, 6]); c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(cue.x, cue.y); c.lineTo(cue.x + Math.cos(aim) * 420, cue.y + Math.sin(aim) * 420); c.stroke(); c.setLineDash([]);
        const back = 14 + power * 70; c.strokeStyle = '#c9a26a'; c.lineWidth = 5; c.beginPath(); c.moveTo(cue.x - Math.cos(aim) * back, cue.y - Math.sin(aim) * back); c.lineTo(cue.x - Math.cos(aim) * (back + 260), cue.y - Math.sin(aim) * (back + 260)); c.stroke();
      }
      for (const b of balls) { c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.arc(b.x + 2, b.y + 3, R, 0, TAU); c.fill(); c.fillStyle = b.stripe ? '#f5f2ea' : b.col; c.beginPath(); c.arc(b.x, b.y, R, 0, TAU); c.fill(); if (b.stripe) { c.save(); c.beginPath(); c.arc(b.x, b.y, R, 0, TAU); c.clip(); c.fillStyle = b.col; c.fillRect(b.x - R, b.y - R * .5, R * 2, R); c.restore(); } c.fillStyle = 'rgba(255,255,255,.7)'; c.beginPath(); c.arc(b.x - 3, b.y - 3, 2.5, 0, TAU); c.fill(); }
      c.fillStyle = '#222'; c.fillRect(X0, H - 16, TW, 8); c.fillStyle = power > .8 ? '#ff3d8b' : '#3ddc84'; c.fillRect(X0, H - 16, TW * power, 8);
      glowText(c, `PUNKTE ${score}`, X0, 18, 18, '#3ddc84', 'left'); glowText(c, `STÖSSE ${shots}`, W / 2, 18, 18, '#fff'); glowText(c, `VERSENKT ${potted}/15`, X0 + TW, 18, 18, '#ffd23f', 'right');
      if (msgT > 0) glowText(c, msg, W / 2, H / 2, 26, '#ff3d8b');
    }
  };
}

const GAMES = { race, snake, maze, ufo, pinball, pool };
export const _GAMES = GAMES;

// ------------------------------------------------------------------ overlay shell
export function openArcade(id, o) {
  const make = GAMES[id]; if (!make) return o.onExit(0);
  const css = document.createElement('style'); css.textContent = `
#arc{position:fixed;inset:0;z-index:50;background:radial-gradient(circle at 50% 30%,#1b1030,#040308);display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:"Barlow Semi Condensed",sans-serif;color:#fff;touch-action:none;user-select:none}
#arc .ah{display:flex;gap:16px;align-items:center;margin:6px 0}
#arc .ah b{font:24px "Russo One",Impact;letter-spacing:.04em}
#arc .ah span{opacity:.8}
#arc .ax{position:absolute;top:10px;right:12px;border:0;border-radius:10px;background:rgba(255,255,255,.12);color:#fff;font:600 16px "Barlow Semi Condensed";padding:8px 14px;cursor:pointer}
#arc canvas{border-radius:10px;box-shadow:0 0 0 3px var(--c),0 0 40px var(--c);background:#000;image-rendering:auto}
#arc .ahint{opacity:.75;font-size:14px;margin-top:8px;text-align:center;padding:0 10px}
#arc .apad{position:absolute;bottom:14px;left:14px;display:grid;grid-template-columns:repeat(3,58px);grid-template-rows:repeat(2,58px);gap:6px}
#arc .apad button,#arc .abtn{border:0;border-radius:14px;background:rgba(255,255,255,.14);color:#fff;font-size:24px}
#arc .abtn{position:absolute;bottom:20px;right:20px;width:90px;height:90px;border-radius:50%;background:color-mix(in srgb,var(--c) 45%,transparent);font:700 18px "Russo One"}
@media (hover:hover) and (pointer:fine){#arc .apad,#arc .abtn{display:none}}`;
  document.head.appendChild(css);
  const root = document.createElement('div'); root.id = 'arc'; root.style.setProperty('--c', o.col);
  root.innerHTML = `<button class="ax">✕ Esc · Raus</button><div class="ah"><b style="color:${o.col}">${o.name}</b><span class="abest">Rekord: ${o.best}</span></div><canvas></canvas><div class="ahint"></div>
<div class="apad"><span></span><button data-k="up">▲</button><span></span><button data-k="left">◀</button><button data-k="down">▼</button><button data-k="right">▶</button></div><button class="abtn" data-k="a">A</button>`;
  document.body.appendChild(root);
  const cv = root.querySelector('canvas'), ctx = cv.getContext('2d');
  const I = { left: false, right: false, up: false, down: false, a: false };
  const view = { pointer: null };
  let game, raf, last = performance.now(), closed = false, endShown = false, best = o.best;
  const start = () => { game = make(o, view); cv.width = game.W; cv.height = game.H; root.querySelector('.ahint').textContent = game.hint; fit(); endShown = false; };
  const fit = () => { const s = Math.min((innerWidth - 20) / game.W, (innerHeight - 120) / game.H, 2); cv.style.width = game.W * s + 'px'; cv.style.height = game.H * s + 'px'; };
  const KEYS = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', ' ': 'a', enter: 'a' };
  const kd = e => { const k = e.key.toLowerCase(); e.stopImmediatePropagation(); e.preventDefault(); if (k === 'escape') return close(); if (game.over && (k === ' ' || k === 'enter') && endShown) return start(); if (KEYS[k]) I[KEYS[k]] = true; };
  const ku = e => { const k = e.key.toLowerCase(); e.stopImmediatePropagation(); if (KEYS[k]) I[KEYS[k]] = false; };
  addEventListener('keydown', kd, true); addEventListener('keyup', ku, true); addEventListener('resize', fit);
  root.querySelectorAll('[data-k]').forEach(b => { const k = b.dataset.k; b.onpointerdown = e => { e.preventDefault(); I[k] = true; if (k === 'a' && game.over && endShown) start(); }; b.onpointerup = b.onpointerleave = b.onpointercancel = () => I[k] = false; });
  root.querySelector('.ax').onclick = () => close();
  const cpos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * game.W / r.width, (e.clientY - r.top) * game.H / r.height]; };
  const touchFlip = (e, on) => { if (id !== 'pinball') return; const [x] = cpos(e); if (x < game.W / 2) I.left = on; else I.right = on; };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); if (game.over && endShown) return start(); view.pointer?.('down', ...cpos(e)); touchFlip(e, true); };
  cv.onpointermove = e => view.pointer?.('move', ...cpos(e));
  cv.onpointerup = cv.onpointercancel = e => { view.pointer?.('up', ...cpos(e)); if (id === 'pinball') I.left = I.right = false; };
  function close() {
    if (closed) return; closed = true; cancelAnimationFrame(raf); removeEventListener('keydown', kd, true); removeEventListener('keyup', ku, true); removeEventListener('resize', fit);
    root.remove(); css.remove(); o.onExit(best > o.best ? best : 0);
  }
  function loop(now) {
    if (closed) return; const dt = Math.max(0, Math.min(.05, (now - last) / 1000)); last = now;
    game.update(dt, I); game.draw(ctx);
    if (game.over) {
      if (!endShown) { endShown = true; if (game.score > best) { best = game.score; root.querySelector('.abest').textContent = `Rekord: ${best} 🏆`; } }
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(0, game.H / 2 - 70, game.W, 140);
      glowText(ctx, 'GAME OVER', game.W / 2, game.H / 2 - 30, 40, o.col); glowText(ctx, `Punkte: ${game.score}`, game.W / 2, game.H / 2 + 12, 22, '#fff');
      ctx.font = '600 16px "Barlow Semi Condensed"'; ctx.fillStyle = '#ccc'; ctx.fillText('Leertaste / Tippen = nochmal · Esc = raus', game.W / 2, game.H / 2 + 46);
    }
    raf = requestAnimationFrame(loop);
  }
  start(); raf = requestAnimationFrame(loop);
}
