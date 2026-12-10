// Flash Step: week 1 grey-box. Plain Canvas, no dependencies.
// World units: the arena is a circle of radius 1 centred at (0, 0); everything is delta-time based.
(() => {
  'use strict';

  // ------------------------------------------------------------------ tuning (all of it lives here)
  const CFG = {
    playerR: 0.045,
    dashMax: 1.25,        // longest dash, world units
    dashMin: 0.08,        // shorter drags are ignored
    dashDur: 0.09,        // seconds the dash takes (collision is swept along it)
    dashHitPad: 0.035,    // extra kill width round the dash line
    aimGain: 2.0,         // world units of dash per arena-radius of finger travel
    aimSlow: 0.3,         // time scale while the finger is down
    aimSlowMax: 1.2,      // real seconds of slow motion per aim, then time runs normally
    deadLock: 0.5,        // seconds after death before the buttons take a tap
    invAfter: 0.16,       // invulnerable seconds after a dash ends
    energyMax: 3,
    energyRefill: 0.55,   // pips per second
    nearMissBonus: 0.5,   // pips for a rock that just misses
    nearMissR: 0.14,
    chaserR: 0.05,
    chaserSpeed0: 0.20, chaserSpeedGain: 0.003, chaserSpeedMax: 0.48,
    chaserEvery0: 1.4, chaserEveryGain: 0.012, chaserEveryMin: 0.38,
    rockR: 0.06, rockSpeed: 0.95, rockWarn: 0.75,
    rockFrom: 12,         // seconds into the run before rocks start
    rockEvery0: 4.0, rockEveryGain: 0.03, rockEveryMin: 1.3,
    comboBase: 10,        // n kills in one dash pay n * n * comboBase
    reviveClearR: 0.6,
    adEveryRuns: 3,
    // chain: every dash that kills raises the multiplier; it drops back to 1 when the timer runs out
    chainTime: 2.6, multMax: 8,
    refund2: 0.5, refund3: 1.0,     // energy pips given back for a 2-kill / 3+-kill dash
    // more enemies
    groupFrom: 8, groupChance: 0.3,                 // chasers arriving three in a row
    bruteFrom: 20, bruteEvery: 7, bruteR: 0.085, bruteSpeed: 0.13, bruteKnock: 0.9,   // 2 hits
    splitFrom: 35, splitEvery: 6, splitR: 0.06, miniR: 0.034, miniSpeed: 0.42,        // splits in two
    swarmFrom: 15, swarmEvery: 18, swarmN: 6, swarmWarn: 1.2, swarmArc: 1.1,          // a pack from one side
    // shards dropped by kills
    shardLife: 4.5, shardPull: 0.38, shardGet: 0.11, shardPts: 5, shardEnergy: 0.12,
    // feel
    shake: 0.012, hitStop: 0.028, hitStopMax: 0.12,
  };

  const cv = document.getElementById('c');
  const cx = cv.getContext('2d');
  let W = 1, H = 1, S = 1, OX = 0, OY = 0, DPR = 1, HUD = 44;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth || window.innerWidth; H = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    HUD = Math.max(40, Math.min(W, H) * 0.09);
    S = Math.max(20, Math.min(W, H - HUD) * 0.47);     // pixels per world unit
    OX = W / 2; OY = HUD + (H - HUD) / 2;
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------ state
  const G = {
    mode: 'loading',      // loading | menu | playing | dead
    paused: false, t: 0, score: 0, best: 0, points: 0, runs: 0,
    energy: CFG.energyMax, inv: 0, revived: false, waitingAd: false,
    player: { x: 0, y: 0 }, dash: null, aim: null,
    enemies: [], fx: [], ghosts: [],
    nextChaser: 0, nextRock: 0, lastCombo: 0, kills: 0, pending: null, deadAt: 0,
    mult: 1, chainT: 0, bestMult: 1, parts: [], shards: [], shake: 0, stop: 0, flash: 0,
    nextBrute: 0, nextSplit: 0, nextSwarm: 0, swarmWarn: 0, swarmA: 0, dashId: 0, born: [],
  };

  function startRun() {
    Object.assign(G, {
      mode: 'playing', t: 0, score: 0, energy: CFG.energyMax, inv: 0.6, revived: false,
      dash: null, aim: null, pending: null, enemies: [], fx: [], ghosts: [],
      nextChaser: 0.6, nextRock: CFG.rockFrom, lastCombo: 0, kills: 0,
      mult: 1, chainT: 0, bestMult: 1, parts: [], shards: [], shake: 0, stop: 0, flash: 0, born: [],
      nextBrute: CFG.bruteFrom, nextSplit: CFG.splitFrom, nextSwarm: CFG.swarmFrom, swarmWarn: 0,
    });
    G.player.x = 0; G.player.y = 0;
  }

  function die() {
    G.mode = 'dead'; G.aim = null; G.dash = null; G.pending = null; G.deadAt = performance.now();
    G.runs += 1; G.points += G.score; G.best = Math.max(G.best, G.score);
    Platform.save({ best: G.best, points: G.points, runs: G.runs });
    Platform.score(G.score);
    beep(140, 60, 0.35, 'sawtooth');
    burst(G.player.x, G.player.y, '#ffffff', 26, 0.9); G.shake = CFG.shake * 5; G.mult = 1;
  }

  async function revive() {
    if (G.revived || G.waitingAd) return;
    G.waitingAd = true;
    const ok = await Platform.rewarded('revive');
    G.waitingAd = false;
    if (!ok || G.mode !== 'dead') return;
    // Undo the end-of-run bookkeeping, clear the space round the player and carry on.
    G.points -= G.score; G.runs -= 1;
    G.revived = true; G.mode = 'playing'; G.inv = 1.2; G.energy = CFG.energyMax;
    const p = G.player;
    G.enemies = G.enemies.filter(e => Math.hypot(e.x - p.x, e.y - p.y) > CFG.reviveClearR);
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
      g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur);
    } catch (e) { /* no audio is fine */ }
  }
  function setAudio(on) { audioOn = !!on; if (AC) { on ? AC.resume() : AC.suspend(); } }

  // ------------------------------------------------------------------ input (pointer events: touch and mouse share one path)
  const toWorld = (px, py) => ({ x: (px - OX) / S, y: (py - OY) / S });

  function aimTarget(a) {
    a = a || G.aim; const p = G.player;
    let dx = a.dx * CFG.aimGain, dy = a.dy * CFG.aimGain;
    let len = Math.hypot(dx, dy);
    if (len > CFG.dashMax) { dx *= CFG.dashMax / len; dy *= CFG.dashMax / len; len = CFG.dashMax; }
    let tx = p.x + dx, ty = p.y + dy;
    const lim = 1 - CFG.playerR, r = Math.hypot(tx, ty);
    if (r > lim) {                       // stop at the arena wall: largest k with |p + k d| = lim
      const A = dx * dx + dy * dy, B = 2 * (p.x * dx + p.y * dy), C = p.x * p.x + p.y * p.y - lim * lim;
      const k = A > 0 ? Math.max(0, Math.min(1, (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A))) : 0;
      tx = p.x + dx * k; ty = p.y + dy * k;
    }
    return { x: tx, y: ty, len: Math.hypot(tx - p.x, ty - p.y) };
  }

  function buttons() {                   // dead-screen buttons, in pixels
    const r = Math.min(W, H) * 0.085, y = OY + S * 0.38;
    const b = { retry: { x: OX, y, r } };
    if (!G.revived) { b.retry.x = OX + r * 1.5; b.revive = { x: OX - r * 1.5, y, r }; }
    return b;
  }

  const pt = ev => { const r = cv.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };

  function launch(a) {
    const tg = aimTarget(a);
    if (G.mode !== 'playing' || tg.len < CFG.dashMin) return;
    if (G.energy < 1) { beep(180, 120, 0.08, 'square'); return; }
    G.energy -= 1;
    const p = G.player;
    G.dash = { x0: p.x, y0: p.y, x1: tg.x, y1: tg.y, t: 0, kills: 0, id: ++G.dashId };
    G.fx.push({ kind: 'slash', x0: p.x, y0: p.y, x1: tg.x, y1: tg.y, life: 0.28 });
    beep(900, 220, 0.12, 'triangle');
  }

  cv.addEventListener('pointerdown', ev => {
    ev.preventDefault();
    const q = pt(ev);
    if (AC && audioOn && AC.state === 'suspended') AC.resume();
    if (G.paused) return;
    if (G.mode === 'menu') { startRun(); return; }
    if (G.mode === 'dead') {
      if (G.waitingAd || performance.now() - G.deadAt < CFG.deadLock * 1000) return;
      const b = buttons(), hit = k => b[k] && Math.hypot(q.x - b[k].x, q.y - b[k].y) <= b[k].r * 1.25;
      if (hit('revive')) revive();
      else if (hit('retry')) {
        if (G.runs % CFG.adEveryRuns === 0) Platform.interstitial();
        startRun();
      }
      return;
    }
    if (G.mode === 'playing') {          // also during a dash, so fast chains never drop a press
      G.aim = { id: ev.pointerId, sx: q.x, sy: q.y, dx: 0, dy: 0, held: 0 };
      try { cv.setPointerCapture(ev.pointerId); } catch (e) {}
    }
  });
  cv.addEventListener('pointermove', ev => {
    const a = G.aim;
    if (!a || a.id !== ev.pointerId) return;
    const q = pt(ev); a.dx = (q.x - a.sx) / S; a.dy = (q.y - a.sy) / S;
  });
  function release(ev) {
    const a = G.aim;
    if (!a || a.id !== ev.pointerId) return;
    G.aim = null;
    if (G.dash) G.pending = a;           // released mid-dash: goes off the moment this dash ends
    else launch(a);
  }
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', ev => { if (G.aim && G.aim.id === ev.pointerId) G.aim = null; });
  cv.addEventListener('contextmenu', ev => ev.preventDefault());

  // ------------------------------------------------------------------ simulation
  function segDist(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
    const k = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L)) : 0;
    return Math.hypot(px - ax - vx * k, py - ay - vy * k);
  }

  function burst(x, y, color, n, sp) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = sp * (0.35 + Math.random() * 0.8);
      G.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.25 + Math.random() * 0.3, color });
    }
  }
  const FOE_COLOR = { chaser: '#ff5a4d', brute: '#c2324a', splitter: '#ff9a3d', mini: '#ffc078' };
  function foe(type, x, y) {
    const sp = Math.min(CFG.chaserSpeedMax, CFG.chaserSpeed0 + G.t * CFG.chaserSpeedGain);
    const e = { type, x, y, hp: 1, worth: 1, stun: 0, kvx: 0, kvy: 0, r: CFG.chaserR, speed: sp };
    if (type === 'brute') { e.r = CFG.bruteR; e.speed = CFG.bruteSpeed; e.hp = 2; e.worth = 2; }
    else if (type === 'splitter') { e.r = CFG.splitR; e.speed = sp * 0.8; }
    else if (type === 'mini') { e.r = CFG.miniR; e.speed = CFG.miniSpeed; }
    return e;
  }
  function spawnFoe(type, a, rad) { G.enemies.push(foe(type, Math.cos(a) * rad, Math.sin(a) * rad)); }
  function spawnChaser() {
    const a = Math.random() * Math.PI * 2;
    if (G.t > CFG.groupFrom && Math.random() < CFG.groupChance) for (let i = 0; i < 3; i++) spawnFoe('chaser', a, 1.08 + i * 0.13);
    else spawnFoe('chaser', a, 1.08);
  }
  function killFoe(e, dirx, diry) {
    e.dead = true;
    burst(e.x, e.y, FOE_COLOR[e.type], e.type === 'brute' ? 16 : 9, 0.7);
    G.fx.push({ kind: 'pop', x: e.x, y: e.y, life: 0.3 });
    G.shards.push({ x: e.x, y: e.y, life: CFG.shardLife });
    if (e.type === 'splitter') {            // two fast minis thrown out sideways, stunned for a moment
      const L = Math.hypot(dirx, diry) || 1, nx = -diry / L, ny = dirx / L;
      for (const sgn of [-1, 1]) {
        const m = foe('mini', e.x + nx * 0.05 * sgn, e.y + ny * 0.05 * sgn);
        m.stun = 0.45; m.kvx = nx * 0.9 * sgn; m.kvy = ny * 0.9 * sgn; m.hitBy = G.dashId;
        G.born.push(m);
      }
    }
  }
  function spawnRock() {
    const a = Math.random() * Math.PI * 2, x = Math.cos(a) * 1.12, y = Math.sin(a) * 1.12;
    const d = Math.hypot(G.player.x - x, G.player.y - y) || 1;
    G.enemies.push({ type: 'rock', x, y, r: CFG.rockR, warn: CFG.rockWarn, near: false,
      vx: (G.player.x - x) / d * CFG.rockSpeed, vy: (G.player.y - y) / d * CFG.rockSpeed, spin: Math.random() * 6 });
  }

  function update(dt) {
    if (G.mode !== 'playing') return;
    if (G.aim) { if (G.aim.held < CFG.aimSlowMax) { G.aim.held += dt; dt *= CFG.aimSlow; } }
    G.t += dt;
    G.inv = Math.max(0, G.inv - dt);
    G.energy = Math.min(CFG.energyMax, G.energy + CFG.energyRefill * dt);
    if (G.mult > 1) { G.chainT -= dt; if (G.chainT <= 0) G.mult = 1; }
    const p = G.player, px0 = p.x, py0 = p.y;

    // dash: swept along its line, kills every chaser it crosses
    if (G.dash) {
      const d = G.dash, ax = p.x, ay = p.y;
      d.t += dt;
      const k = Math.min(1, d.t / CFG.dashDur);
      p.x = d.x0 + (d.x1 - d.x0) * k; p.y = d.y0 + (d.y1 - d.y0) * k;
      G.ghosts.push({ x: ax, y: ay, life: 0.35 });
      const ddx = d.x1 - d.x0, ddy = d.y1 - d.y0, dl = Math.hypot(ddx, ddy) || 1;
      for (const e of G.enemies) {
        if (e.type === 'rock' || e.dead || e.hitBy === d.id) continue;
        if (segDist(e.x, e.y, ax, ay, p.x, p.y) <= e.r + CFG.playerR + CFG.dashHitPad) {
          e.hitBy = d.id; e.hp -= 1;
          if (e.hp <= 0) {
            killFoe(e, ddx, ddy); d.kills += e.worth; G.kills += 1;
            beep(380 + d.kills * 110, 560 + d.kills * 150, 0.07, 'square');
          } else {                          // brute: cracked and shoved along the dash
            e.stun = 0.5; e.kvx = ddx / dl * CFG.bruteKnock; e.kvy = ddy / dl * CFG.bruteKnock;
            burst(e.x, e.y, '#ffd0d0', 6, 0.5); beep(160, 90, 0.1, 'sawtooth');
          }
          G.shake = Math.max(G.shake, CFG.shake * (1 + d.kills * 0.6));
        }
      }
      if (k >= 1) {
        if (d.kills > 0) {
          const pts = d.kills * d.kills * CFG.comboBase * G.mult;
          G.score += pts; G.lastCombo = d.kills;
          G.fx.push({ kind: 'num', x: p.x, y: p.y - 0.1, life: 0.9, n: pts, big: d.kills >= 3 });
          G.mult = Math.min(CFG.multMax, G.mult + 1); G.chainT = CFG.chainTime; G.bestMult = Math.max(G.bestMult, G.mult);
          if (d.kills >= 2) {
            G.energy = Math.min(CFG.energyMax, G.energy + (d.kills >= 3 ? CFG.refund3 : CFG.refund2));
            G.stop = Math.min(CFG.hitStopMax, CFG.hitStop * d.kills);
          }
          if (d.kills >= 3) { G.flash = 0.16; beep(700, 1500, 0.22, 'triangle'); }
        }
        G.dash = null; G.inv = Math.max(G.inv, CFG.invAfter);
        if (G.pending) { const a = G.pending; G.pending = null; launch(a); }
      }
    }

    // spawns
    G.nextChaser -= dt;
    if (G.nextChaser <= 0) {
      spawnChaser();
      G.nextChaser = Math.max(CFG.chaserEveryMin, CFG.chaserEvery0 - G.t * CFG.chaserEveryGain);
    }
    G.nextBrute -= dt;
    if (G.nextBrute <= 0) { spawnFoe('brute', Math.random() * Math.PI * 2, 1.1); G.nextBrute = CFG.bruteEvery; }
    G.nextSplit -= dt;
    if (G.nextSplit <= 0) { spawnFoe('splitter', Math.random() * Math.PI * 2, 1.08); G.nextSplit = CFG.splitEvery; }
    if (G.swarmWarn > 0) {
      G.swarmWarn -= dt;
      if (G.swarmWarn <= 0) {
        for (let i = 0; i < CFG.swarmN; i++)
          spawnFoe('chaser', G.swarmA + (i / (CFG.swarmN - 1) - 0.5) * CFG.swarmArc, 1.08 + (i % 2) * 0.1);
        G.nextSwarm = CFG.swarmEvery;
      }
    } else {
      G.nextSwarm -= dt;
      if (G.nextSwarm <= 0) { G.swarmWarn = CFG.swarmWarn; G.swarmA = Math.random() * Math.PI * 2; beep(220, 440, 0.3, 'sawtooth'); }
    }
    G.nextRock -= dt;
    if (G.nextRock <= 0) {
      spawnRock();
      G.nextRock = Math.max(CFG.rockEveryMin, CFG.rockEvery0 - (G.t - CFG.rockFrom) * CFG.rockEveryGain);
    }

    // enemies
    for (const e of G.enemies) {
      if (e.dead) continue;
      if (e.type !== 'rock') {
        if (e.stun > 0) {                    // shoved or freshly split: slides, then wakes up
          e.stun -= dt; e.x += e.kvx * dt; e.y += e.kvy * dt;
          const f = Math.exp(-5 * dt); e.kvx *= f; e.kvy *= f;
          const rr = Math.hypot(e.x, e.y); if (rr > 1.02) { e.x *= 1.02 / rr; e.y *= 1.02 / rr; }
          continue;
        }
        const d = Math.hypot(p.x - e.x, p.y - e.y) || 1;
        e.x += (p.x - e.x) / d * e.speed * dt; e.y += (p.y - e.y) / d * e.speed * dt;
      } else {
        if (e.warn > 0) { e.warn -= dt; continue; }
        e.x += e.vx * dt; e.y += e.vy * dt; e.spin += dt * 5;
        if (Math.hypot(e.x, e.y) > 1.35) { e.dead = true; continue; }
        for (const o of G.enemies) {         // a flying rock crushes whatever it meets: bait it
          if (o.type === 'rock' || o.dead || Math.hypot(o.x - e.x, o.y - e.y) > o.r + e.r) continue;
          killFoe(o, e.vx, e.vy); G.kills += 1; G.score += CFG.comboBase * o.worth * G.mult;
          G.shake = Math.max(G.shake, CFG.shake * 1.5); beep(300, 120, 0.09, 'square');
        }
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (!e.near && d < CFG.nearMissR && d > e.r + CFG.playerR) e.near = true;
        else if (e.near && !e.paid && d > CFG.nearMissR) {
          e.paid = true; G.energy = Math.min(CFG.energyMax, G.energy + CFG.nearMissBonus);
          G.fx.push({ kind: 'ring', x: p.x, y: p.y, life: 0.35 });
        }
      }
      if (!G.dash && G.inv <= 0 && Math.hypot(p.x - e.x, p.y - e.y) < e.r + CFG.playerR * 0.8) { die(); return; }
    }
    G.enemies = G.enemies.filter(e => !e.dead);
    if (G.born.length) { G.enemies.push(...G.born); G.born = []; }

    // shards: drift to the player when close, picked up by touch or by a dash passing over them
    for (const sh of G.shards) {
      sh.life -= dt;
      const d = Math.hypot(p.x - sh.x, p.y - sh.y);
      if (d < CFG.shardPull && d > 0) { sh.x += (p.x - sh.x) / d * 1.4 * dt; sh.y += (p.y - sh.y) / d * 1.4 * dt; }
      if (d < CFG.shardGet || segDist(sh.x, sh.y, px0, py0, p.x, p.y) < CFG.shardGet) {
        sh.life = 0; G.score += CFG.shardPts * G.mult; G.energy = Math.min(CFG.energyMax, G.energy + CFG.shardEnergy);
        G.fx.push({ kind: 'ring', x: sh.x, y: sh.y, life: 0.2 }); beep(1200, 1700, 0.05, 'sine');
      }
    }
    G.shards = G.shards.filter(sh => sh.life > 0);
  }

  function updateFx(dt) {
    for (const f of G.fx) f.life -= dt;
    for (const g of G.ghosts) g.life -= dt;
    for (const q of G.parts) { q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; const f = Math.exp(-4 * dt); q.vx *= f; q.vy *= f; }
    G.parts = G.parts.filter(q => q.life > 0);
    G.shake *= Math.exp(-9 * dt); G.flash = Math.max(0, G.flash - dt);
    G.fx = G.fx.filter(f => f.life > 0);
    G.ghosts = G.ghosts.filter(g => g.life > 0);
  }

  // ------------------------------------------------------------------ drawing (shapes, icons and digits only: no words)
  const X = x => OX + x * S, Y = y => OY + y * S;
  const CYAN = '#3fe8ff', RED = '#ff5a4d', ROCK = '#9a8b7a';

  function circle(x, y, r, fill, stroke, lw) {
    cx.beginPath(); cx.arc(x, y, r, 0, Math.PI * 2);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 2; cx.stroke(); }
  }
  function num(n, x, y, size, color, align) {
    cx.font = `700 ${Math.round(size)}px system-ui, -apple-system, "Segoe UI", Arial, sans-serif`;
    cx.textAlign = align || 'center'; cx.textBaseline = 'middle'; cx.fillStyle = color; cx.fillText(String(n), x, y);
  }
  function crown(x, y, s, color) {
    cx.beginPath(); cx.moveTo(x - s, y + s * 0.6); cx.lineTo(x - s, y - s * 0.5); cx.lineTo(x - s * 0.45, y);
    cx.lineTo(x, y - s * 0.8); cx.lineTo(x + s * 0.45, y); cx.lineTo(x + s, y - s * 0.5); cx.lineTo(x + s, y + s * 0.6);
    cx.closePath(); cx.fillStyle = color; cx.fill();
  }
  function playIcon(x, y, r, color) {
    cx.beginPath(); cx.moveTo(x - r * 0.38, y - r * 0.5); cx.lineTo(x + r * 0.55, y); cx.lineTo(x - r * 0.38, y + r * 0.5);
    cx.closePath(); cx.fillStyle = color; cx.fill();
  }
  function retryIcon(x, y, r, color) {
    cx.strokeStyle = color; cx.lineWidth = r * 0.16; cx.lineCap = 'round';
    cx.beginPath(); cx.arc(x, y, r * 0.45, -Math.PI * 0.35, Math.PI * 1.35); cx.stroke();
    const a = -Math.PI * 0.35, ex = x + Math.cos(a) * r * 0.45, ey = y + Math.sin(a) * r * 0.45;
    cx.beginPath(); cx.moveTo(ex - r * 0.24, ey - r * 0.05); cx.lineTo(ex + r * 0.04, ey + r * 0.02); cx.lineTo(ex + r * 0.02, ey - r * 0.28);
    cx.stroke();
  }
  function heartIcon(x, y, r, color) {     // revive
    const s = r * 0.5;
    cx.beginPath(); cx.moveTo(x, y + s * 0.9);
    cx.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.7, y - s * 1.3, x, y - s * 0.4);
    cx.bezierCurveTo(x + s * 0.7, y - s * 1.3, x + s * 1.6, y - s * 0.2, x, y + s * 0.9);
    cx.fillStyle = color; cx.fill();
    playIcon(x + r * 0.5, y + r * 0.45, r * 0.42, '#14121c');     // "watch to revive"
  }

  // ------------------------------------------------------------------ art (local files; plain shapes are drawn when one is missing)
  const ART = {};
  // file -> how much of the square picture the body fills (so the drawn body matches its hit circle)
  const ART_FILL = { hero: 0.5, dash: 0.5, chaser: 0.56, brute: 0.72, splitter: 0.68, mini: 0.36, rock: 0.7, star: 0.66 };
  function loadArt() {
    return Promise.all(['bg.jpg'].concat(Object.keys(ART_FILL).map(k => k + '.png')).map(f => new Promise(done => {
      const im = new Image();
      im.onload = () => { ART[f.split('.')[0]] = im; done(); };
      im.onerror = () => done();
      im.src = 'assets/' + f;
    })));
  }
  // one sprite: body radius r (pixels), optional flip, rotation and squash (sx, sy)
  function sprite(name, x, y, r, o) {
    const img = ART[name]; if (!img) return false;
    o = o || {};
    const d = 2 * r / ART_FILL[name] * 1.12;
    cx.save(); cx.translate(x, y); if (o.rot) cx.rotate(o.rot);
    cx.scale((o.flip ? -1 : 1) * (o.sx || 1), o.sy || 1);
    cx.drawImage(img, -d / 2, -d / 2, d, d); cx.restore();
    return true;
  }
  function shadow(x, y, r) { cx.beginPath(); cx.ellipse(x, y + r * 0.95, r * 0.9, r * 0.28, 0, 0, Math.PI * 2); cx.fillStyle = 'rgba(0,0,0,0.3)'; cx.fill(); }
  function hero(x, y, r, o) {                // idle: bobbing; dashing: the run pose, turned along the dash
    if (o && o.dash) {
      const left = o.dx < 0, rot = Math.atan2(o.dy, Math.abs(o.dx)) * (left ? -1 : 1);
      return sprite('dash', x, y, r, { flip: left, rot, sx: 1.12, sy: 0.92 });
    }
    const b = Math.sin(performance.now() / 260);
    shadow(x, y + r * 0.9, r * 1.1);
    return sprite('hero', x, y - r * 0.25 + b * r * 0.07, r, { sx: 1 - b * 0.025, sy: 1 + b * 0.035, rot: o && o.rot });
  }

  function draw() {
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    cx.fillStyle = '#14121c'; cx.fillRect(0, 0, W, H);
    const ox0 = OX, oy0 = OY;
    if (G.shake > 0.0005) { OX += (Math.random() - 0.5) * 2 * G.shake * S; OY += (Math.random() - 0.5) * 2 * G.shake * S; }
    const hot = G.mult > 1 ? Math.min(1, (G.mult - 1) / 5) : 0;       // the arena rim heats up with the chain
    if (ART.bg) {                            // the chalk circle in the picture (radius 0.392 of its side) is the arena
      const side = Math.max(S / 0.392, 2 * Math.max(OX, W - OX, OY, H - OY));
      cx.drawImage(ART.bg, OX - side * 0.5, OY - side * 0.497, side, side);
      circle(OX, OY, S, 'rgba(20,18,36,0.28)', hot ? `rgba(255,${215 - hot * 60 | 0},102,${0.45 + hot * 0.55})` : 'rgba(235,235,255,0.5)', 3 + hot * 3);
    } else
    circle(OX, OY, S, '#221f30', hot ? `rgba(255,${215 - hot * 60 | 0},102,${0.45 + hot * 0.55})` : '#3a3552', 3 + hot * 3);
    if (G.swarmWarn > 0 && G.mode === 'playing') {
      cx.strokeStyle = `rgba(255,90,77,${0.35 + 0.6 * Math.abs(Math.sin(G.swarmWarn * 14))})`; cx.lineWidth = 7;
      cx.beginPath(); cx.arc(OX, OY, S * 1.0, G.swarmA - CFG.swarmArc / 2, G.swarmA + CFG.swarmArc / 2); cx.stroke();
    }
    if (!ART.bg) circle(OX, OY, S * 0.5, null, '#2a2640', 1);

    const p = G.player;
    if (G.mode === 'playing' || G.mode === 'dead') {
      // rock warnings and enemies
      for (const e of G.enemies) {
        if (e.type === 'rock') {
          if (e.warn > 0) {
            cx.strokeStyle = `rgba(255,190,90,${0.25 + 0.5 * Math.abs(Math.sin(e.warn * 16))})`;
            cx.lineWidth = 2; cx.setLineDash([6, 8]);
            cx.beginPath(); cx.moveTo(X(e.x), Y(e.y)); cx.lineTo(X(e.x + e.vx * 2.4), Y(e.y + e.vy * 2.4)); cx.stroke();
            cx.setLineDash([]);
            continue;
          }
          if (sprite('rock', X(e.x), Y(e.y), e.r * S, { rot: e.spin })) continue;
          cx.save(); cx.translate(X(e.x), Y(e.y)); cx.rotate(e.spin);
          cx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = i / 6 * Math.PI * 2, rr = e.r * S * (i % 2 ? 1.05 : 0.82);
            i ? cx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : cx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          }
          cx.closePath(); cx.fillStyle = ROCK; cx.fill(); cx.strokeStyle = '#5d5247'; cx.lineWidth = 2; cx.stroke();
          cx.restore();
        } else {
          cx.globalAlpha = e.stun > 0 ? 0.6 : 1;
          const w = Math.sin(G.t * (e.type === 'mini' ? 16 : e.type === 'brute' ? 6 : 10) + e.x * 13 + e.y * 7), er = e.r * S;
          const art = !!ART[e.type];
          if (art) {                           // waddle: squash and stretch, lean, face the hero; dizzy spin when stunned
            shadow(X(e.x), Y(e.y), er);
            sprite(e.type, X(e.x), Y(e.y) - Math.abs(w) * er * 0.12, er, { flip: p.x < e.x, sx: 1 + w * 0.06, sy: 1 - w * 0.06, rot: e.stun > 0 ? G.t * 14 : w * 0.08 });
          } else
          circle(X(e.x), Y(e.y), e.r * S, FOE_COLOR[e.type], '#5a1620', e.type === 'brute' ? 5 : 2);
          if (e.type === 'brute' && e.hp < 2) {          // cracked
            cx.strokeStyle = '#ffe3e3'; cx.lineWidth = 2; cx.beginPath();
            cx.moveTo(X(e.x - e.r * 0.5), Y(e.y - e.r * 0.6)); cx.lineTo(X(e.x + e.r * 0.1), Y(e.y - e.r * 0.05));
            cx.lineTo(X(e.x - e.r * 0.2), Y(e.y + e.r * 0.2)); cx.lineTo(X(e.x + e.r * 0.4), Y(e.y + e.r * 0.7)); cx.stroke();
          }
          if (e.type === 'splitter' && !art) {
            circle(X(e.x - e.r * 0.35), Y(e.y), e.r * S * 0.28, '#7a3a08'); circle(X(e.x + e.r * 0.35), Y(e.y), e.r * S * 0.28, '#7a3a08');
          }
          cx.globalAlpha = 1;
        }
      }
      // aim line
      if (G.aim && G.mode === 'playing') {
        const tg = aimTarget(), ok = G.energy >= 1 && tg.len >= CFG.dashMin;
        cx.strokeStyle = ok ? CYAN : 'rgba(255,90,77,0.8)'; cx.lineWidth = 3; cx.setLineDash([10, 8]);
        cx.beginPath(); cx.moveTo(X(p.x), Y(p.y)); cx.lineTo(X(tg.x), Y(tg.y)); cx.stroke(); cx.setLineDash([]);
        circle(X(tg.x), Y(tg.y), CFG.playerR * S, null, ok ? CYAN : RED, 2);
      }
      // shards and sparks
      for (const sh of G.shards) {
        if (sh.life < 1 && Math.floor(sh.life * 12) % 2) continue;
        const r = S * 0.022;
        if (sprite('star', X(sh.x), Y(sh.y) - Math.abs(Math.sin(G.t * 5 + sh.x * 9)) * S * 0.015, S * 0.03, { rot: Math.sin(G.t * 4 + sh.y * 9) * 0.3 })) continue;
        cx.save(); cx.translate(X(sh.x), Y(sh.y)); cx.rotate(Math.PI / 4 + G.t * 3);
        cx.fillStyle = '#ffd766'; cx.fillRect(-r, -r, r * 2, r * 2); cx.restore();
      }
      for (const q of G.parts) {
        cx.globalAlpha = Math.min(1, q.life * 4); cx.fillStyle = q.color;
        const r = S * 0.012; cx.fillRect(X(q.x) - r, Y(q.y) - r, r * 2, r * 2);
      }
      cx.globalAlpha = 1;
      // afterimages and player
      const pr = CFG.playerR * S, dd = G.dash, dv = dd ? { dash: true, dx: dd.x1 - dd.x0, dy: dd.y1 - dd.y0 } : null;
      if (dv) G.lastDir = dv;
      for (const g of G.ghosts) {
        cx.globalAlpha = Math.min(1, g.life * 1.6);
        if (!ART.dash || !hero(X(g.x), Y(g.y), pr, G.lastDir || { dash: true, dx: 1, dy: 0 })) circle(X(g.x), Y(g.y), pr, `rgba(63,232,255,${g.life * 1.2})`);
        cx.globalAlpha = 1;
      }
      const blink = G.inv > 0 && !G.dash && Math.floor(G.inv * 20) % 2;
      if (G.mode === 'playing' && !blink && !hero(X(p.x), Y(p.y), pr, dv)) circle(X(p.x), Y(p.y), pr, '#ffffff', CYAN, 3);
      if (G.mode === 'dead') { cx.globalAlpha = 0.75; if (!hero(X(p.x), Y(p.y), pr, { rot: Math.PI / 2 })) circle(X(p.x), Y(p.y), pr, '#6b6880', RED, 3); cx.globalAlpha = 1; }
      // effects
      for (const f of G.fx) {
        if (f.kind === 'pop') circle(X(f.x), Y(f.y), (0.05 + (0.3 - f.life) * 0.35) * S, null, `rgba(255,150,120,${f.life * 3})`, 3);
        else if (f.kind === 'ring') circle(X(f.x), Y(f.y), (0.06 + (0.35 - f.life) * 0.5) * S, null, `rgba(63,232,255,${f.life * 2.5})`, 2);
        else if (f.kind === 'slash') {
          const k = f.life / 0.28;
          cx.strokeStyle = `rgba(200,250,255,${k})`; cx.lineWidth = CFG.playerR * S * 2 * k; cx.lineCap = 'round';
          cx.beginPath(); cx.moveTo(X(f.x0), Y(f.y0)); cx.lineTo(X(f.x1), Y(f.y1)); cx.stroke(); cx.lineCap = 'butt';
        }
        else if (f.kind === 'num') num('+' + f.n, X(f.x), Y(f.y - (0.9 - f.life) * 0.12), S * (f.big ? 0.12 : 0.085), `rgba(255,224,120,${Math.min(1, f.life * 2)})`);
      }
    }

    OX = ox0; OY = oy0;
    if (G.flash > 0) { cx.fillStyle = `rgba(255,255,255,${G.flash * 2.2})`; cx.fillRect(0, 0, W, H); }

    // HUD: energy pips, score, best
    const hy = HUD * 0.5, pip = HUD * 0.2;
    for (let i = 0; i < CFG.energyMax; i++) {
      const fill = Math.max(0, Math.min(1, G.energy - i)), x = HUD * 0.55 + i * pip * 2.8;
      cx.save(); cx.translate(x, hy); cx.rotate(Math.PI / 4);
      cx.fillStyle = '#2f2b45'; cx.fillRect(-pip, -pip, pip * 2, pip * 2);
      cx.fillStyle = fill >= 1 ? CYAN : 'rgba(63,232,255,0.45)'; cx.fillRect(-pip, pip - pip * 2 * fill, pip * 2, pip * 2 * fill);
      cx.restore();
    }
    num(G.score, W / 2, hy, HUD * 0.55, '#ffffff');
    if (G.mult > 1 && G.mode === 'playing') {             // chain multiplier with its timer bar
      const sw = cx.measureText(String(G.score)).width, mx = W / 2 + sw / 2 + HUD * 0.2, sz = HUD * (0.34 + 0.02 * G.mult);
      num('\u00d7' + G.mult, mx, hy - HUD * 0.06, sz, '#ffd766', 'left');
      const bw = HUD * 0.7, k = Math.max(0, G.chainT / CFG.chainTime);
      cx.fillStyle = '#3a3552'; cx.fillRect(mx, hy + HUD * 0.26, bw, 3);
      cx.fillStyle = '#ffd766'; cx.fillRect(mx, hy + HUD * 0.26, bw * k, 3);
    }
    crown(W - HUD * 1.75, hy, HUD * 0.17, '#ffd766');
    num(G.best, W - HUD * 1.45, hy, HUD * 0.36, '#ffd766', 'left');

    if (G.mode === 'menu') {
      const r = Math.min(W, H) * 0.12;
      circle(OX, OY, r, CYAN); playIcon(OX, OY, r, '#14121c');
      // how to play, as a picture: a finger drag and the dash it makes
      const y = OY + S * 0.55, pulse = (performance.now() / 1200) % 1;
      cx.strokeStyle = 'rgba(63,232,255,0.7)'; cx.lineWidth = 3; cx.setLineDash([10, 8]);
      cx.beginPath(); cx.moveTo(OX - S * 0.3, y); cx.lineTo(OX - S * 0.3 + S * 0.6 * pulse, y); cx.stroke(); cx.setLineDash([]);
      if (ART.dash && ART.chaser) {
        sprite('chaser', OX + S * 0.42, y, S * 0.06, { flip: true, sy: 1 + 0.05 * Math.sin(performance.now() / 150) });
        hero(OX - S * 0.3 + S * 0.6 * pulse, y, S * 0.06, { dash: true, dx: 1, dy: 0 });
      } else {
      circle(OX - S * 0.3, y, CFG.playerR * S, '#ffffff', CYAN, 3);
      circle(OX - S * 0.3 + S * 0.6 * pulse, y, CFG.playerR * S * 0.8, null, CYAN, 2); }
    }
    if (G.mode === 'dead') {
      cx.fillStyle = 'rgba(20,18,28,0.6)'; cx.fillRect(0, 0, W, H);
      num(G.score, OX, OY - S * 0.2, S * 0.3, '#ffffff');
      if (G.score >= G.best && G.score > 0) crown(OX, OY - S * 0.48, S * 0.07, '#ffd766');
      const b = buttons();
      circle(b.retry.x, b.retry.y, b.retry.r, CYAN); retryIcon(b.retry.x, b.retry.y, b.retry.r, '#14121c');
      if (b.revive) {
        circle(b.revive.x, b.revive.y, b.revive.r, G.waitingAd ? '#6b6880' : '#ffd766');
        heartIcon(b.revive.x, b.revive.y, b.revive.r, '#d8344a');
      }
    }
    if (G.paused) { cx.fillStyle = 'rgba(20,18,28,0.55)'; cx.fillRect(0, 0, W, H); }
  }

  // ------------------------------------------------------------------ loop
  let last = 0, raf = 0;
  function frame(ts) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (ts - last) / 1000 || 0); last = ts;
    if (G.stop > 0) G.stop -= dt; else update(dt);
    updateFx(dt); draw();
  }
  function start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

  // Host pause stops ALL execution (no Page Visibility API here, by the Playables rules).
  Platform.onPause(() => { G.paused = true; G.aim = null; draw(); stop(); if (AC) AC.suspend(); });
  Platform.onResume(() => { G.paused = false; if (AC && audioOn) AC.resume(); start(); });
  Platform.onAudio(setAudio);

  (async () => {
    draw(); Platform.firstFrameReady();
    const [s] = await Promise.all([Platform.load(), loadArt()]);
    G.best = s.best | 0; G.points = s.points | 0; G.runs = s.runs | 0;
    setAudio(Platform.audioEnabled());
    G.mode = 'menu';
    start();
    Platform.gameReady();
  })();

  // Test hooks: state, tuning and a manual step for checks.
  window.__game = { G, CFG, startRun, update, toScreen: (x, y) => ({ x: X(x), y: Y(y) }), toWorld, view: () => ({ W, H, S, OX, OY }) };
})();
