// Lantern Siege: an original node-capture strategy game. Plain Canvas, no dependencies. See games/README.md.
// Lanterns hold sparks. Drag from your lanterns to any lantern to send half their sparks; outnumber it to light it
// in your colour. Take every rival lantern to win the level.
// World units: the field is the square -1..1 on both axes; everything is delta-time based.
(() => {
  'use strict';

  // ------------------------------------------------------------------ tuning (all of it lives here)
  const CFG = {
    sendShare: 0.5,       // share of a lantern's sparks one order sends
    emitEvery: 0.055,     // seconds between sparks leaving a lantern
    sparkSpeed: 0.42,     // world units per second
    growth: 0.55,         // sparks per second per size step (owned lanterns only)
    capPer: 18,           // most sparks a lantern keeps per size step; above it they fade
    fade: 1.0,            // sparks per second lost above the cap
    forgeMul: 2.0,        // forge: grows this much faster
    bastionDef: 2.0,      // bastion: each defender is worth this many attackers
    beaconMul: 1.7,       // beacon: sparks leaving it fly this much faster
    towerRange: 0.33,     // tower: throws a pillow at one rival kid inside this distance...
    towerEvery: 0.45,     // ...this often (seconds)
    campCap: 2.0,         // circus tent: holds this many times more kids
    introTime: 3.2,       // seconds a new-building card stays up (a tap closes it)
    aiEvery0: 3.4, aiEveryGain: 0.12, aiEveryMin: 1.6, aiFirst: 3.0,   // seconds between a rival's orders, by level
    aiMinSparks: 8,       // a rival lantern attacks only above this
    boost: 10,            // extra sparks on the start lantern after a rewarded retry
    adEveryLevels: 3,
    endLock: 0.5,         // seconds before the end-screen buttons take a tap
  };
  const COLORS = ['#8a8799', '#3fe8ff', '#ff5a4d', '#c77dff'];        // neutral, player, rival, second rival
  const DARK = ['#3b394a', '#0f6f80', '#8a231c', '#5b2a86'];

  // Hand-made first levels: [x, y, size 1..3, owner, sparks, type]; later levels are generated from the level number.
  // Building types (the type names are the first version's): plain = blanket fort; forge = bakery, kids arrive twice
  // as fast; bastion = castle, every defender counts double; beacon = trampoline, kids leave faster;
  // tower = pillow tower, knocks out rival kids running past; camp = circus tent, holds twice as many.
  const LEVELS = [
    [[-0.6, 0, 2, 1, 10], [0, 0, 1, 0, 4], [0.6, 0, 2, 2, 5]],
    [[-0.65, 0.4, 2, 1, 10], [-0.2, -0.35, 1, 0, 5], [0.2, 0.35, 1, 0, 5], [0.65, -0.4, 2, 2, 8], [0, 0, 2, 0, 12]],
    [[0, 0.7, 2, 1, 12], [-0.55, 0.15, 1, 0, 6], [0.55, 0.15, 1, 0, 6], [0, 0, 3, 0, 14, 'forge'], [-0.45, -0.6, 2, 2, 6], [0.45, -0.6, 1, 0, 4]],
    [[-0.7, 0, 2, 1, 15], [-0.25, 0.5, 1, 0, 4], [-0.25, -0.5, 1, 0, 5], [0.1, 0, 2, 0, 10, 'bastion'], [0.5, 0.5, 2, 2, 6], [0.5, -0.5, 1, 2, 4]],
    [[-0.7, -0.6, 2, 1, 14], [-0.7, 0.3, 1, 0, 6, 'beacon'], [0, 0.65, 2, 0, 12], [0, -0.1, 3, 0, 18, 'forge'], [0.7, 0.6, 2, 2, 14], [0.7, -0.3, 1, 0, 6, 'beacon'], [0, -0.7, 1, 0, 5]],
    [[-0.7, 0.5, 2, 1, 14], [0, 0, 2, 0, 7, 'tower'], [-0.6, -0.4, 1, 0, 5], [0.6, 0.4, 1, 0, 5], [0.7, -0.5, 2, 2, 12], [0, 0.7, 1, 0, 6], [0, -0.7, 1, 0, 6]],
    [[-0.7, -0.55, 2, 1, 14], [0.7, 0.55, 2, 2, 13], [0, 0, 3, 0, 16, 'camp'], [-0.5, 0.4, 1, 0, 5, 'forge'], [0.5, -0.4, 1, 0, 5, 'forge'], [-0.1, -0.7, 1, 0, 6], [0.1, 0.7, 1, 0, 6]],
    [[0, 0.75, 2, 1, 18], [-0.7, -0.5, 2, 2, 10], [0.7, -0.5, 2, 3, 10], [0, 0, 3, 0, 20, 'bastion'], [-0.4, 0.25, 1, 0, 6, 'tower'], [0.4, 0.25, 1, 0, 6, 'beacon'], [0, -0.6, 2, 0, 10, 'camp']],
  ];
  const INTRO = { 3: 'forge', 4: 'bastion', 5: 'beacon', 6: 'tower', 7: 'camp' };   // the level that first shows each building
  const TYPE_ART = { plain: 'fort', forge: 'bakery', bastion: 'castle', beacon: 'tramp', tower: 'tower', camp: 'circus' };
  const TYPE_W = { castle: 1.12, circus: 1.08, tower: 1.05 };
  const capOf = n => CFG.capPer * n.size * (n.type === 'camp' ? CFG.campCap : 1);

  const cv = document.getElementById('c');
  const cx = cv.getContext('2d');
  let W = 1, H = 1, S = 1, OX = 0, OY = 0, DPR = 1, HUD = 44;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth || window.innerWidth; H = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    HUD = Math.max(40, Math.min(W, H) * 0.09);
    S = Math.max(20, Math.min(W, H - HUD) * 0.46);     // pixels per world unit
    OX = W / 2; OY = HUD + (H - HUD) / 2;
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------ art (all local files; the game still draws plain shapes if one is missing)
  const ART = {};
  const ART_FILES = ['bg.jpg', 'fort0.png', 'fort1.png', 'fort2.png', 'fort3.png',
    'kid1a.png', 'kid1b.png', 'kid2a.png', 'kid2b.png', 'kid3a.png', 'kid3b.png',
    'castle.png', 'bakery.png', 'tramp.png', 'tower.png', 'circus.png', 'win.png', 'lose.png', 'hand.png', 'starface.png', 'pillow.png'];
  // One picture per building; its team-colour copies are made here. [hue from, hue to, least saturation, saturation floor]
  // picks the cloth to recolour; 'white' recolours the pale parts instead (the tower's pillow).
  const TINT = { castle: [235, 305, 0.12, 0.42], bakery: [185, 255, 0.2, 0], circus: [185, 255, 0.2, 0], tramp: [170, 250, 0.06, 0.5], tower: 'white' };
  const TEAM_HUE = [0, 207, 4, 272];
  function tinted(img, rule, owner) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    try {
      const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
      for (let i = 0; i < a.length; i += 4) {
        if (a[i + 3] < 8) continue;
        const r = a[i] / 255, gr = a[i + 1] / 255, b = a[i + 2] / 255, mx = Math.max(r, gr, b), mn = Math.min(r, gr, b), df = mx - mn;
        let h = 0, sa = mx ? df / mx : 0; const v = mx;
        if (df) { h = mx === r ? ((gr - b) / df) % 6 : mx === gr ? (b - r) / df + 2 : (r - gr) / df + 4; h = (h * 60 + 360) % 360; }
        if (rule === 'white') { if (!owner || sa > 0.16 || v < 0.72) continue; h = TEAM_HUE[owner]; sa = 0.36; }
        else { if (h < rule[0] || h > rule[1] || sa < rule[2]) continue; if (owner) { h = TEAM_HUE[owner]; sa = Math.max(sa, rule[3]); } else sa *= 0.1; }
        const f = n => { const k = (n + h / 60) % 6; return v - v * sa * Math.max(0, Math.min(k, 4 - k, 1)); };
        a[i] = f(5) * 255; a[i + 1] = f(3) * 255; a[i + 2] = f(1) * 255;
      }
      g.putImageData(d, 0, 0);
    } catch (e) { /* the plain picture is still fine */ }
    return c;
  }
  function loadArt() {
    return Promise.all(ART_FILES.map(f => new Promise(done => {
      const im = new Image();
      im.onload = () => { ART[f.split('.')[0]] = im; done(); };
      im.onerror = () => done();
      im.src = 'assets/' + f;
    }))).then(() => { for (const k in TINT) if (ART[k]) for (let o = 0; o < 4; o++) ART[k + o] = tinted(ART[k], TINT[k], o); });
  }

  // ------------------------------------------------------------------ state
  const G = {
    mode: 'loading',      // loading | menu | playing | won | lost
    paused: false, t: 0, level: 1, top: 1, wins: 0, boosted: false, waitingAd: false, endAt: 0,
    nodes: [], sparks: [], fx: [], sel: [], ptr: null, aiT: {}, intro: 0, introType: null, ordered: false, stars: 0,
  };

  function rng(seed) {                 // small deterministic generator: a level always looks the same
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function generated(level) {          // mirrored through the centre, so both sides start equal
    const R = rng(level * 7919 + 13), pairs = 3 + Math.min(4, Math.floor(level / 3)), pts = [], out = [];
    let guard = 0;
    while (pts.length < pairs && guard++ < 400) {
      const x = -0.8 + R() * 0.75, y = -0.8 + R() * 1.6;
      if (pts.every(q => Math.hypot(q[0] - x, q[1] - y) > 0.36 && Math.hypot(q[0] + x, q[1] + y) > 0.36) && Math.hypot(x, y) > 0.36) pts.push([x, y]);
    }
    const types = [undefined, undefined, undefined, 'forge', 'bastion', 'beacon', 'tower', 'camp'];
    pts.forEach((q, i) => {
      if (i === 0) { out.push([q[0], q[1], 2, 1, 14], [-q[0], -q[1], 2, 2, 14]); return; }
      const size = 1 + Math.floor(R() * 3), n = 4 + Math.floor(R() * 6) * size, type = types[Math.floor(R() * types.length)];
      out.push([q[0], q[1], size, 0, n, type], [-q[0], -q[1], size, 0, n, type]);
    });
    if (level % 2 === 0) out.push([0, 0, 3, level > 10 ? 3 : 0, 16, level % 4 ? 'forge' : 'camp']);
    return out;
  }

  function loadLevel(level, boosted) {
    const rows = LEVELS[level - 1] || generated(level);
    G.nodes = rows.map(r => ({ x: r[0], y: r[1], size: r[2], owner: r[3], n: r[4], type: r[5] || 'plain', r: 0.06 + 0.026 * r[2], out: [], pulse: 0 }));
    if (boosted) { const mine = G.nodes.find(n => n.owner === 1); if (mine) mine.n += CFG.boost; }
    Object.assign(G, { mode: 'playing', t: 0, level, boosted: !!boosted, sparks: [], fx: [], sel: [], ptr: null, aiT: {}, ordered: false });
    G.introType = INTRO[level] && level >= G.top ? INTRO[level] : null;      // a new building gets a card the first time
    G.intro = G.introType ? CFG.introTime : 0;
  }

  function finish(won) {
    G.mode = won ? 'won' : 'lost'; G.sel = []; G.ptr = null; G.endAt = performance.now();
    if (won) {
      G.wins += 1; G.top = Math.max(G.top, G.level + 1); Platform.score(G.level); beep(520, 1040, 0.3, 'triangle');
      const par = 30 + G.nodes.length * 7;                       // stars for a quick win
      G.stars = G.t < par ? 3 : G.t < par * 1.7 ? 2 : 1;
      for (let i = 0; i < 46; i++) G.fx.push({ star: true, x: -1 + Math.random() * 2, y: -1.2 - Math.random() * 0.5, vx: (Math.random() - 0.5) * 0.3, vy: 0.2 + Math.random() * 0.5,
        life: 2 + Math.random() * 1.5, color: ['#ffd766', COLORS[1], '#ff8fc7', '#9dff8a'][i % 4] });
    }
    else beep(200, 80, 0.4, 'sawtooth');
    Platform.save({ top: G.top, wins: G.wins });
  }

  // ------------------------------------------------------------------ sound (tiny synth, obeys the host's audio setting)
  let AC = null, audioOn = true;
  function beep(f0, f1, dur, type) {
    if (!audioOn) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime;
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(0.1, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur);
    } catch (e) { /* no audio is fine */ }
  }
  function setAudio(on) { audioOn = !!on; if (AC) { on ? AC.resume() : AC.suspend(); } }

  // ------------------------------------------------------------------ orders
  function send(from, to) {
    if (!from || !to || from === to) return 0;
    const amount = Math.floor(from.n * CFG.sendShare);
    if (amount < 1) return 0;
    from.out.push({ to, left: amount, t: 0, owner: from.owner });
    return amount;
  }

  // ------------------------------------------------------------------ input (pointer events: touch and mouse share one path)
  const pt = ev => { const r = cv.getBoundingClientRect(); return { px: ev.clientX - r.left, py: ev.clientY - r.top, x: (ev.clientX - r.left - OX) / S, y: (ev.clientY - r.top - OY) / S }; };
  const nodeAt = q => G.nodes.find(n => Math.hypot(n.x - q.x, n.y - q.y) <= Math.max(n.r * 1.35, 0.1));

  function endButtons() {
    const r = Math.min(W, H) * 0.09, y = OY + S * 0.36, b = {};
    if (G.mode === 'won') b.next = { x: OX, y, r };
    else { b.retry = { x: OX + r * 1.5, y, r }; b.boost = { x: OX - r * 1.5, y, r }; }
    return b;
  }

  cv.addEventListener('pointerdown', ev => {
    ev.preventDefault();
    if (AC && audioOn && AC.state === 'suspended') AC.resume();
    if (G.paused) return;
    const q = pt(ev);
    if (G.mode === 'menu') { loadLevel(G.top); return; }
    if (G.mode === 'won' || G.mode === 'lost') {
      if (G.waitingAd || performance.now() - G.endAt < CFG.endLock * 1000) return;
      const b = endButtons(), hit = k => b[k] && Math.hypot(q.px - b[k].x, q.py - b[k].y) <= b[k].r * 1.25;
      if (hit('next')) { if (G.wins % CFG.adEveryLevels === 0) Platform.interstitial(); loadLevel(G.level + 1); }
      else if (hit('retry')) loadLevel(G.level);
      else if (hit('boost')) {
        G.waitingAd = true;
        Platform.rewarded('boost').then(ok => { G.waitingAd = false; if (G.mode === 'lost') loadLevel(G.level, ok); });
      }
      return;
    }
    if (G.mode === 'playing' && G.intro > 0) { G.intro = 0; return; }
    if (G.mode === 'playing') {
      const n = nodeAt(q);
      G.sel = n && n.owner === 1 ? [n] : [];
      G.ptr = n && n.owner === 1 ? { id: ev.pointerId, x: q.x, y: q.y } : null;
      if (G.ptr) { try { cv.setPointerCapture(ev.pointerId); } catch (e) {} }
    }
  });
  cv.addEventListener('pointermove', ev => {
    if (!G.ptr || G.ptr.id !== ev.pointerId) return;
    const q = pt(ev); G.ptr.x = q.x; G.ptr.y = q.y;
    const n = nodeAt(q);                       // sweeping over more of your lanterns adds them to the order
    if (n && n.owner === 1 && !G.sel.includes(n)) G.sel.push(n);
  });
  function release(ev) {
    if (!G.ptr || G.ptr.id !== ev.pointerId) return;
    const target = nodeAt(pt(ev));
    if (target && G.mode === 'playing') {
      let sent = 0;
      for (const n of G.sel) if (n.owner === 1) sent += send(n, target);
      if (sent) { target.pulse = 0.3; G.ordered = true; beep(600, 900, 0.08, 'triangle'); }
    }
    G.sel = []; G.ptr = null;
  }
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', () => { G.sel = []; G.ptr = null; });
  cv.addEventListener('contextmenu', ev => ev.preventDefault());

  // ------------------------------------------------------------------ simulation
  function arrive(s) {
    const n = s.to;
    if (n.owner === s.owner) { n.n += 1; return; }
    n.n -= n.type === 'bastion' && n.owner !== 0 ? 1 / CFG.bastionDef : 1;
    if (n.n < 0) {
      n.owner = s.owner; n.n = -n.n; n.out = []; n.pulse = 0.5;
      G.sel = G.sel.filter(x => x !== n);
      G.fx.push({ x: n.x, y: n.y, r: n.r, life: 0.5, color: COLORS[s.owner] });
      for (let i = 0; i < 12; i++) { const a = Math.random() * 6.28, v = 0.25 + Math.random() * 0.45;
        G.fx.push({ star: true, x: n.x, y: n.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.3, life: 0.5 + Math.random() * 0.4, color: i % 2 ? '#ffd766' : COLORS[s.owner] }); }
      beep(s.owner === 1 ? 700 : 260, s.owner === 1 ? 1100 : 180, 0.15, 'square');
    }
  }

  // One order per think: the cheapest lantern this rival can take, with as many of its lanterns as that needs
  // (nearest first). When nothing can be taken it gathers sparks at its strongest lantern.
  function rivalThinks(owner) {
    const mine = G.nodes.filter(n => n.owner === owner && n.n >= CFG.aiMinSparks && !n.out.length);
    if (!mine.length) return;
    let best = null, bestCost = Infinity;
    for (const n of G.nodes) {
      if (n.owner === owner) continue;
      const def = n.n * (n.type === 'bastion' && n.owner !== 0 ? CFG.bastionDef : 1) + (n.owner !== 0 ? 2 : 1);
      const near = mine.slice().sort((p, q) => Math.hypot(p.x - n.x, p.y - n.y) - Math.hypot(q.x - n.x, q.y - n.y));
      let force = 0, dist = 0; const squad = [];
      for (const m of near) {
        squad.push(m); force += Math.floor(m.n * CFG.sendShare); dist += Math.hypot(m.x - n.x, m.y - n.y);
        if (force > def) break;
      }
      if (force <= def) continue;
      const cost = def + dist / squad.length * 14 + (squad.length - 1) * 4 - n.size * 3 - (n.type === 'forge' || n.type === 'camp' ? 4 : n.type === 'tower' ? 3 : 0);
      if (cost < bestCost) { bestCost = cost; best = { n, squad }; }
    }
    if (best) { for (const m of best.squad) send(m, best.n); return; }
    const strong = mine.reduce((p, q) => (q.n > p.n ? q : p));
    for (const m of mine) if (m !== strong) send(m, strong);
  }

  function update(dt) {
    if (G.mode !== 'playing') return;
    if (G.intro > 0) { G.intro -= dt; return; }          // the field waits while a new-building card is up
    G.t += dt;
    for (const n of G.nodes) {
      n.pulse = Math.max(0, n.pulse - dt);
      if (n.owner !== 0) {
        const cap = capOf(n);
        if (n.n < cap) n.n = Math.min(cap, n.n + CFG.growth * n.size * (n.type === 'forge' ? CFG.forgeMul : 1) * dt);
        else if (n.n > cap) n.n = Math.max(cap, n.n - CFG.fade * dt);
      }
      for (const o of n.out) {
        if (o.owner !== n.owner) { o.left = 0; continue; }
        o.t -= dt;
        while (o.t <= 0 && o.left > 0 && n.n >= 1) {
          n.n -= 1; o.left -= 1; o.t += CFG.emitEvery;
          const d = Math.hypot(o.to.x - n.x, o.to.y - n.y) || 1, ux = (o.to.x - n.x) / d, uy = (o.to.y - n.y) / d;
          const j = (Math.random() - 0.5) * 0.09;
          G.sparks.push({ x: n.x + ux * n.r - uy * j, y: n.y + uy * n.r + ux * j, owner: n.owner, to: o.to,
            speed: CFG.sparkSpeed * (n.type === 'beacon' ? CFG.beaconMul : 1), ph: Math.random() * 6.28, air: n.type === 'beacon' ? 0.45 : 0 });
        }
        if (n.n < 1) o.left = 0;
      }
      n.out = n.out.filter(o => o.left > 0);
    }
    for (const n of G.nodes) {                            // pillow towers: one rival kid in reach at a time
      if (n.type !== 'tower' || n.owner === 0) continue;
      n.cool = (n.cool || 0) - dt;
      if (n.cool > 0) continue;
      let hit = null, hd = CFG.towerRange;
      for (const s of G.sparks) { if (s.dead || s.owner === n.owner) continue; const d = Math.hypot(s.x - n.x, s.y - n.y); if (d < hd) { hd = d; hit = s; } }
      if (hit) {
        hit.dead = true; n.cool = CFG.towerEvery; n.pulse = Math.max(n.pulse, 0.12);
        G.fx.push({ pillow: true, x0: n.x, y0: n.y - n.r * 2.2, x1: hit.x, y1: hit.y, life: 0.22, max: 0.22 });
        for (let i = 0; i < 4; i++) G.fx.push({ star: true, x: hit.x, y: hit.y, vx: (Math.random() - 0.5) * 0.5, vy: -0.2 - Math.random() * 0.3, life: 0.35, color: '#ffffff' });
      }
    }
    for (const s of G.sparks) {
      if (s.dead) continue;
      if (s.air > 0) s.air -= dt;
      const d = Math.hypot(s.to.x - s.x, s.to.y - s.y), step = s.speed * dt;
      if (d <= s.to.r * 0.7 + step) { s.dead = true; arrive(s); }
      else { s.x += (s.to.x - s.x) / d * step; s.y += (s.to.y - s.y) / d * step; }
    }
    G.sparks = G.sparks.filter(s => !s.dead);

    const every = Math.max(CFG.aiEveryMin, CFG.aiEvery0 - G.level * CFG.aiEveryGain);
    for (const owner of [2, 3]) {
      if (!G.nodes.some(n => n.owner === owner)) continue;
      G.aiT[owner] = (G.aiT[owner] === undefined ? CFG.aiFirst + every * 0.3 * owner : G.aiT[owner]) - dt;
      if (G.aiT[owner] <= 0) { G.aiT[owner] = every; rivalThinks(owner); }
    }

    const alive = o => G.nodes.some(n => n.owner === o) || G.sparks.some(s => s.owner === o);
    if (!alive(1)) finish(false);
    else if (!alive(2) && !alive(3)) finish(true);
  }

  function updateFx(dt) {
    for (const f of G.fx) { f.life -= dt; if (f.star) { f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 1.4 * dt; } }
    G.fx = G.fx.filter(f => f.life > 0);
  }

  // ------------------------------------------------------------------ drawing (shapes, icons and digits only: no words)
  const X = x => OX + x * S, Y = y => OY + y * S;
  function circle(x, y, r, fill, stroke, lw) {
    cx.beginPath(); cx.arc(x, y, r, 0, Math.PI * 2);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 2; cx.stroke(); }
  }
  function num(n, x, y, size, color) {
    cx.font = `700 ${Math.round(size)}px system-ui, -apple-system, "Segoe UI", Arial, sans-serif`;
    cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillStyle = color; cx.fillText(String(n), x, y);
  }
  function playIcon(x, y, r, color) {
    cx.beginPath(); cx.moveTo(x - r * 0.38, y - r * 0.5); cx.lineTo(x + r * 0.55, y); cx.lineTo(x - r * 0.38, y + r * 0.5);
    cx.closePath(); cx.fillStyle = color; cx.fill();
  }
  function retryIcon(x, y, r, color) {
    cx.strokeStyle = color; cx.lineWidth = r * 0.16; cx.lineCap = 'round';
    cx.beginPath(); cx.arc(x, y, r * 0.45, -Math.PI * 0.2, Math.PI * 1.4); cx.stroke();
    const a = -Math.PI * 0.2, ex = x + Math.cos(a) * r * 0.45, ey = y + Math.sin(a) * r * 0.45;
    cx.beginPath(); cx.moveTo(ex - r * 0.26, ey - r * 0.04); cx.lineTo(ex, ey); cx.lineTo(ex + r * 0.06, ey - r * 0.27); cx.stroke();
    cx.lineCap = 'butt';
  }
  function boostIcon(x, y, r, color) {            // a plus and a small play mark: "watch for extra sparks"
    cx.fillStyle = color; cx.fillRect(x - r * 0.45, y - r * 0.1, r * 0.7, r * 0.2); cx.fillRect(x - r * 0.2, y - r * 0.35, r * 0.2, r * 0.7);
    playIcon(x + r * 0.45, y + r * 0.4, r * 0.4, color);
  }

  function ellipse(x, y, rx, ry, fill) { cx.beginPath(); cx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); cx.fillStyle = fill; cx.fill(); }
  function star(x, y, r, color) {
    cx.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.45 : r; i ? cx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q) : cx.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    cx.closePath(); cx.fillStyle = color; cx.fill();
  }
  function drawKid(owner, x, y, h, left, ph, air) {
    const img = ART['kid' + owner + (Math.floor(G.t * 9 + ph) % 2 ? 'a' : 'b')];
    if (!img) { circle(x, y, h * 0.16, COLORS[owner]); return; }
    const up = air > 0 ? Math.sin(Math.PI * (1 - air / 0.45)) * h * 1.1 : 0;      // a big bounce off a trampoline
    const hop = Math.abs(Math.sin(G.t * 14 + ph)) * h * 0.14 + up;
    ellipse(x, y + h * 0.42, h * 0.22, h * 0.07, 'rgba(0,0,0,0.22)');
    cx.save(); cx.translate(x, y - hop); if (left) cx.scale(-1, 1); cx.rotate(Math.sin(G.t * 14 + ph) * 0.09 + (up ? G.t * 9 : 0));
    cx.drawImage(img, -h / 2, -h / 2, h, h); cx.restore();
  }
  function panel(x, y, w, h, r, fill, stroke) {
    cx.beginPath(); if (cx.roundRect) cx.roundRect(x, y, w, h, r); else cx.rect(x, y, w, h);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = 3; cx.stroke(); }
  }
  // A round button: soft shadow, white ring, a shine, and a slow pulse so it reads as "tap me".
  function button(b, fill, icon, still) {
    const r = b.r * (still ? 1 : 1 + 0.045 * Math.sin(performance.now() / 260));
    ellipse(b.x, b.y + r * 0.16, r * 1.02, r * 1.02, 'rgba(0,0,0,0.35)');
    circle(b.x, b.y, r, fill, '#ffffff', Math.max(3, r * 0.09));
    cx.strokeStyle = 'rgba(255,255,255,0.55)'; cx.lineWidth = r * 0.08; cx.lineCap = 'round';
    cx.beginPath(); cx.arc(b.x, b.y, r * 0.74, Math.PI * 1.12, Math.PI * 1.45); cx.stroke(); cx.lineCap = 'butt';
    icon(b.x, b.y, r, '#14121c');
  }
  // What a building does, as a small picture: + more kids, shield, >> faster, target, three heads = room for more.
  function typeIcon(type, x, y, r, color) {
    cx.strokeStyle = color; cx.fillStyle = color; cx.lineWidth = r * 0.3; cx.lineCap = 'round'; cx.lineJoin = 'round';
    cx.beginPath();
    if (type === 'forge') { cx.moveTo(x - r * 0.6, y); cx.lineTo(x + r * 0.6, y); cx.moveTo(x, y - r * 0.6); cx.lineTo(x, y + r * 0.6); cx.stroke(); }
    else if (type === 'bastion') { cx.moveTo(x - r * 0.6, y - r * 0.6); cx.lineTo(x + r * 0.6, y - r * 0.6); cx.lineTo(x + r * 0.6, y); cx.quadraticCurveTo(x + r * 0.5, y + r * 0.6, x, y + r * 0.8); cx.quadraticCurveTo(x - r * 0.5, y + r * 0.6, x - r * 0.6, y); cx.closePath(); cx.fill(); }
    else if (type === 'beacon') { for (const dx of [-0.45, 0.2]) { cx.moveTo(x + r * dx, y - r * 0.55); cx.lineTo(x + r * (dx + 0.5), y); cx.lineTo(x + r * dx, y + r * 0.55); } cx.stroke(); }
    else if (type === 'tower') { cx.lineWidth = r * 0.22; cx.arc(x, y, r * 0.55, 0, Math.PI * 2); cx.moveTo(x - r * 0.9, y); cx.lineTo(x - r * 0.3, y); cx.moveTo(x + r * 0.3, y); cx.lineTo(x + r * 0.9, y);
      cx.moveTo(x, y - r * 0.9); cx.lineTo(x, y - r * 0.3); cx.moveTo(x, y + r * 0.3); cx.lineTo(x, y + r * 0.9); cx.stroke(); }
    else if (type === 'camp') { for (const [dx, dy] of [[-0.5, 0.25], [0.5, 0.25], [0, -0.35]]) { cx.moveTo(x + r * dx + r * 0.3, y + r * dy); cx.arc(x + r * dx, y + r * dy, r * 0.3, 0, Math.PI * 2); } cx.fill(); }
    cx.lineCap = 'butt'; cx.lineJoin = 'miter';
  }

  function drawNode(n) {
    const x = X(n.x), y = Y(n.y), r = n.r * S * (1 + n.pulse * 0.4), c = COLORS[n.owner], d = DARK[n.owner];
    const key = TYPE_ART[n.type] || 'fort', img = ART[key + n.owner] || ART['fort' + n.owner], own = !!ART[key + n.owner];
    const fill = Math.max(0, Math.min(1, n.n / capOf(n)));
    if (n.type === 'tower' && n.owner !== 0) {          // how far its pillows reach
      cx.setLineDash([6, 10]); cx.globalAlpha = 0.45; circle(x, y, CFG.towerRange * S, null, c, 2); cx.globalAlpha = 1; cx.setLineDash([]);
    }
    if (img) {                                         // team-colour mat, then the building, breathing a little
      const w = r * 3.0 * (own ? TYPE_W[key] || 1 : 1), h = w * img.height / img.width, br = 1 + 0.025 * Math.sin(G.t * 3 + n.x * 9 + n.y * 5);
      ellipse(x, y + r * 0.9, r * 1.6, r * 0.55, 'rgba(0,0,0,0.28)');
      cx.beginPath(); cx.ellipse(x, y + r * 0.86, r * 1.5, r * 0.5, 0, 0, Math.PI * 2); cx.strokeStyle = c; cx.lineWidth = 3; cx.globalAlpha = n.owner ? 0.9 : 0.4; cx.stroke(); cx.globalAlpha = 1;
      cx.drawImage(img, x - w / 2, y + r * 1.32 - h * br, w, h * br);
    } else {
      circle(x, y, r, d, c, 3);
      cx.save(); cx.beginPath(); cx.arc(x, y, r - 2, 0, Math.PI * 2); cx.clip();
      cx.fillStyle = c; cx.globalAlpha = 0.55; cx.fillRect(x - r, y + r - 2 * r * fill, 2 * r, 2 * r * fill); cx.restore();
    }
    if (img) {                                         // number badge, ringed by how full the building is
      const br = Math.max(11, r * 0.5), by = y + r * 1.15;
      circle(x, by, br, '#1b1826', d, 3);
      cx.strokeStyle = c; cx.lineWidth = 3; cx.beginPath(); cx.arc(x, by, br, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fill); cx.stroke();
      num(Math.floor(n.n), x, by, br * 1.05, '#ffffff');
    } else num(Math.floor(n.n), x, y, Math.max(11, r * 0.8), '#ffffff');
    if (n.type !== 'plain') {                          // what it does
      const ir = Math.max(8, r * 0.36), ix = x + r * 1.2, iy = y - r * 0.95;
      circle(ix, iy, ir, '#ffffff', d, 2); typeIcon(n.type, ix, iy, ir * 0.62, '#1b1826');
    }
  }

  // The first levels show a gloved hand doing the move, until the player has sent one order.
  function drawHint() {
    if (G.level > 2 || G.ordered || G.ptr || G.intro > 0 || !ART.hand) return;
    const mine = G.nodes.filter(n => n.owner === 1).sort((p, q) => q.n - p.n)[0]; if (!mine) return;
    const to = G.nodes.filter(n => n.owner !== 1).sort((p, q) => Math.hypot(p.x - mine.x, p.y - mine.y) - Math.hypot(q.x - mine.x, q.y - mine.y))[0]; if (!to) return;
    const k = (performance.now() / 1900) % 1, m = Math.max(0, Math.min(1, (k - 0.2) / 0.55)), e = m * m * (3 - 2 * m);
    const hx = X(mine.x + (to.x - mine.x) * e), hy = Y(mine.y + (to.y - mine.y) * e), sz = S * 0.26 * (k < 0.2 ? 1.12 - k * 0.6 : 1);
    cx.strokeStyle = '#ffffff'; cx.lineWidth = 4; cx.setLineDash([10, 9]); cx.globalAlpha = 0.8;
    cx.beginPath(); cx.moveTo(X(mine.x), Y(mine.y)); cx.lineTo(hx, hy); cx.stroke(); cx.setLineDash([]);
    cx.globalAlpha = k > 0.85 ? (1 - k) / 0.15 : 1;
    cx.drawImage(ART.hand, hx - sz * 0.14, hy - sz * 0.12, sz, sz); cx.globalAlpha = 1;
  }
  // A new building: its picture, an arrow, and what it does, on a card. The field waits; a tap closes it.
  function drawIntro() {
    if (G.intro <= 0 || !G.introType) return;
    const t = G.introType, img = ART[TYPE_ART[t] + '1'], a = Math.min(1, G.intro * 3, (CFG.introTime - G.intro) * 5);
    cx.globalAlpha = a; cx.fillStyle = 'rgba(20,18,28,0.6)'; cx.fillRect(0, 0, W, H);
    const w = S * 1.5, h = S * 0.78; panel(OX - w / 2, OY - h / 2, w, h, S * 0.08, '#fff6e3', '#3b2f4a');
    if (img) { const iw = S * 0.56, ih = iw * img.height / img.width; cx.drawImage(img, OX - w * 0.27 - iw / 2, OY - ih / 2, iw, ih); }
    typeIcon('beacon', OX, OY, S * 0.07, '#3b2f4a');
    const ix = OX + w * 0.27, kh = S * 0.2;
    if (t === 'forge') { drawKid(1, ix - kh * 0.7, OY, kh, false, 0); drawKid(1, ix + kh * 0.15, OY, kh, false, 2); typeIcon(t, ix + kh * 0.95, OY - kh * 0.3, kh * 0.3, '#1f9d55'); }
    else if (t === 'bastion') { circle(ix, OY, kh * 0.75, COLORS[1], '#3b2f4a', 3); typeIcon(t, ix, OY, kh * 0.5, '#ffffff'); }
    else if (t === 'beacon') { drawKid(1, ix - kh * 0.3, OY, kh, false, 0, 0.22); typeIcon(t, ix + kh * 0.7, OY, kh * 0.4, '#1f9d55'); }
    else if (t === 'tower') { drawKid(2, ix + kh * 0.5, OY + kh * 0.1, kh, true, 0); if (ART.pillow) cx.drawImage(ART.pillow, ix - kh * 1.1 + ((performance.now() / 500) % 1) * kh * 0.9, OY - kh * 0.5, kh * 0.8, kh * 0.62); }
    else if (t === 'camp') { for (let i = 0; i < 5; i++) drawKid(1, ix + (i - 2) * kh * 0.42, OY + (i % 2 ? -1 : 1) * kh * 0.22, kh * 0.8, false, i); }
    cx.globalAlpha = 1;
  }

  function draw() {
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    cx.fillStyle = '#14121c'; cx.fillRect(0, 0, W, H);
    if (ART.bg) {                                  // the rug sits under the field; the picture always covers the screen
      const side = Math.max(S * 2.9, 2 * Math.max(OX, W - OX, OY, H - OY));
      cx.drawImage(ART.bg, OX - side / 2, OY - side / 2, side, side);
      cx.fillStyle = 'rgba(20,18,28,0.22)'; cx.fillRect(0, 0, W, H);
      cx.fillStyle = 'rgba(20,18,28,0.55)'; cx.fillRect(0, 0, W, HUD);
    }
    const big = ART.fort1 ? 1.35 : 1;

    if (G.mode !== 'menu' && G.mode !== 'loading') {
      for (const n of G.nodes) for (const o of n.out) {          // faint route of each running order
        cx.strokeStyle = COLORS[n.owner]; cx.globalAlpha = 0.18; cx.lineWidth = 2;
        cx.beginPath(); cx.moveTo(X(n.x), Y(n.y)); cx.lineTo(X(o.to.x), Y(o.to.y)); cx.stroke(); cx.globalAlpha = 1;
      }
      if (G.ptr) {
        const tg = nodeAt(G.ptr), ex = tg ? tg.x : G.ptr.x, ey = tg ? tg.y : G.ptr.y;
        cx.strokeStyle = COLORS[1]; cx.lineWidth = 3; cx.setLineDash([10, 8]);
        for (const n of G.sel) { cx.beginPath(); cx.moveTo(X(n.x), Y(n.y)); cx.lineTo(X(ex), Y(ey)); cx.stroke(); }
        cx.setLineDash([]);
        if (tg) circle(X(tg.x), Y(tg.y), tg.r * S * 1.5 * big, null, '#ffffff', 3);
      }
      for (const n of G.sel) circle(X(n.x), Y(n.y), n.r * S * 1.3 * big, null, '#ffffff', 3);
      for (const n of G.nodes.slice().sort((p, q) => p.y - q.y)) drawNode(n);
      for (const s of G.sparks) drawKid(s.owner, X(s.x), Y(s.y), S * 0.11, s.to.x < s.x, s.ph, s.air);
      for (const f of G.fx) {
        if (f.pillow) { const k = 1 - f.life / f.max, px = X(f.x0 + (f.x1 - f.x0) * k), py = Y(f.y0 + (f.y1 - f.y0) * k) - Math.sin(k * Math.PI) * S * 0.06, z = S * 0.09;
          if (ART.pillow) { cx.save(); cx.translate(px, py); cx.rotate(k * 5); cx.drawImage(ART.pillow, -z / 2, -z * 0.39, z, z * 0.78); cx.restore(); } else circle(px, py, z * 0.3, '#ffffff'); }
        else if (f.star) { cx.globalAlpha = Math.min(1, f.life * 3); star(X(f.x), Y(f.y), S * 0.022, f.color); cx.globalAlpha = 1; }
        else circle(X(f.x), Y(f.y), (f.r + (0.5 - f.life) * 0.5) * S * big, null, f.color, 3 * f.life * 2);
      }

      // HUD: who holds how many sparks (one bar), and the level number
      const tot = [0, 0, 0, 0];
      for (const n of G.nodes) tot[n.owner] += n.n;
      for (const s of G.sparks) tot[s.owner] += 1;
      const sum = tot[1] + tot[2] + tot[3] || 1, bw = Math.min(W * 0.5, HUD * 6), bx = W / 2 - bw / 2, by = HUD * 0.4, bh = HUD * 0.2;
      let x0 = bx;
      panel(bx - 4, by - 4, bw + 8, bh + 8, bh, '#1b1826', '#ffffff');
      cx.save(); cx.beginPath(); if (cx.roundRect) cx.roundRect(bx, by, bw, bh, bh / 2); else cx.rect(bx, by, bw, bh); cx.clip();
      for (const o of [1, 3, 2]) { const w = bw * tot[o] / sum; cx.fillStyle = COLORS[o]; cx.fillRect(x0, by, w, bh); x0 += w; }
      cx.restore();
      if (ART.kid1a) cx.drawImage(ART.kid1a, bx - HUD * 0.62, by + bh / 2 - HUD * 0.3, HUD * 0.6, HUD * 0.6);
      if (ART.kid2a) { cx.save(); cx.translate(bx + bw + HUD * 0.32, by + bh / 2); cx.scale(-1, 1); cx.drawImage(ART.kid2a, -HUD * 0.3, -HUD * 0.3, HUD * 0.6, HUD * 0.6); cx.restore(); }
      circle(HUD * 0.6, HUD * 0.5, HUD * 0.34, '#ffd766', '#ffffff', 3); num(G.level, HUD * 0.6, HUD * 0.52, HUD * 0.38, '#3b2f4a');
      drawHint(); drawIntro();
    }

    if (G.mode === 'menu') {
      const r = Math.min(W, H) * 0.12;
      button({ x: OX, y: OY, r }, COLORS[1], playIcon);
      circle(OX + r * 0.85, OY + r * 0.85, r * 0.36, '#ffd766', '#ffffff', 3); num(G.top, OX + r * 0.85, OY + r * 0.87, r * 0.4, '#3b2f4a');
      if (ART.win) { const h = r * 2.6, w = h * ART.win.width / ART.win.height; cx.drawImage(ART.win, OX - w / 2, OY + r * 1.5 + Math.sin(performance.now() / 300) * r * 0.06, w, h); }
      // how to play, as a picture: sparks running from a blue lantern to a grey one
      const y = OY - r * 2.2, k = (performance.now() / 1400) % 1;
      if (!ART.fort1) { circle(OX - r * 1.6, y, r * 0.42, DARK[1], COLORS[1], 3); circle(OX + r * 1.6, y, r * 0.42, DARK[0], COLORS[0], 3); }
      if (ART.fort1 && ART.fort0) {
        for (const [dx, f] of [[-1.7, ART.fort1], [1.7, ART.fort0]]) { const w = r * 1.3, h = w * f.height / f.width; cx.drawImage(f, OX + r * dx - w / 2, y - h * 0.6, w, h); }
        for (let i = 0; i < 3; i++) drawKid(1, OX - r * 1.0 + r * 2.0 * ((k + i / 3) % 1), y, r * 0.55, false, i * 2.1);
      } else for (let i = 0; i < 4; i++) circle(OX - r * 1.1 + r * 2.2 * ((k + i / 4) % 1), y, r * 0.07, COLORS[1]);
    }
    if (G.mode === 'won' || G.mode === 'lost') {
      cx.fillStyle = 'rgba(20,18,28,0.62)'; cx.fillRect(0, 0, W, H);
      const b = endButtons(), win = G.mode === 'won', img = win ? ART.win : ART.lose, age = (performance.now() - G.endAt) / 1000;
      for (const f of G.fx) if (f.star) { cx.globalAlpha = Math.min(1, f.life * 2); star(X(f.x), Y(f.y), S * 0.03, f.color); cx.globalAlpha = 1; }
      if (img) {
        const h = S * 0.62 * Math.min(1, 0.6 + age * 2), w = h * img.width / img.height, bob = win ? Math.abs(Math.sin(age * 5)) * S * 0.04 : 0;
        cx.drawImage(img, OX - w / 2, OY - S * 0.5 - h / 2 - bob, w, h);
      } else circle(OX, OY - S * 0.4, S * 0.16, win ? COLORS[1] : COLORS[2]);
      circle(OX - S * 0.42, OY - S * 0.72, S * 0.09, '#ffd766', '#ffffff', 3); num(G.level, OX - S * 0.42, OY - S * 0.715, S * 0.1, '#3b2f4a');
      if (win) for (let i = 0; i < 3; i++) {             // stars pop in one after another
        const k = Math.max(0, Math.min(1, (age - 0.3 - i * 0.25) * 5)), sx = OX + (i - 1) * S * 0.24, sy = OY - S * 0.02 - (i === 1 ? S * 0.04 : 0), sz = S * 0.22 * (k < 1 ? k * 1.25 : 1);
        if (i < G.stars && ART.starface) cx.drawImage(ART.starface, sx - sz / 2, sy - sz / 2, sz, sz);
        else if (i < G.stars) star(sx, sy, sz * 0.5, '#ffd766');
        else { cx.globalAlpha = 0.35; star(sx, sy, S * 0.09, '#8a8799'); cx.globalAlpha = 1; }
      }
      if (b.next) button(b.next, COLORS[1], playIcon);
      if (b.retry) button(b.retry, COLORS[1], retryIcon);
      if (b.boost) button(b.boost, G.waitingAd ? '#6b6880' : '#ffd766', boostIcon, G.waitingAd);
    }
    if (G.paused) { cx.fillStyle = 'rgba(20,18,28,0.55)'; cx.fillRect(0, 0, W, H); }
  }

  // ------------------------------------------------------------------ loop
  let last = 0, raf = 0;
  function frame(ts) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (ts - last) / 1000 || 0); last = ts;
    update(dt); updateFx(dt); draw();
  }
  function start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

  // Host pause stops ALL execution (no Page Visibility API, by the Playables rules).
  Platform.onPause(() => { G.paused = true; G.sel = []; G.ptr = null; draw(); stop(); if (AC) AC.suspend(); });
  Platform.onResume(() => { G.paused = false; if (AC && audioOn) AC.resume(); start(); });
  Platform.onAudio(setAudio);

  (async () => {
    draw(); Platform.firstFrameReady();
    const [s] = await Promise.all([Platform.load(), loadArt()]);
    G.top = Math.max(1, s.top | 0); G.wins = s.wins | 0;
    setAudio(Platform.audioEnabled());
    G.mode = 'menu';
    start();
    Platform.gameReady();
  })();

  // Test hooks: state, tuning and a manual step for checks.
  window.__game = { G, CFG, LEVELS, capOf, loadLevel, generated, update, send, rivalThinks, toScreen: (x, y) => ({ x: X(x), y: Y(y) }) };
})();
