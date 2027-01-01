(() => {
  "use strict";

  // Measured offline from track.mp3: quarter-note grid, first downbeat at t=0,
  // kick on 1 and 3 (reggae one-drop weight on 3), guitar skank on the offbeats.
  const BPM = 86.69;
  const BEAT = 60 / BPM;
  const EIGHTH = BEAT / 2;
  const BEAT0 = 0.0;
  const TRACK_END = 100.0;
  const APPROACH = 1.72;
  const LANES = 4;
  const KEYS = { d: 0, f: 1, j: 2, k: 3, D: 0, F: 1, J: 2, K: 3 };
  const LANE_COLORS = ["#e23b2f", "#f0b429", "#2f9a55", "#f3ead4"];
  const WINDOWS = { perfect: 0.055, great: 0.095, good: 0.135 };
  const SPRITE_W = 384;
  const SPRITE_H = 512;
  const ANCHOR_X = 183; // head / sunglasses center
  const BASELINE_Y = 496; // lowest shoe pixel
  const CHAR_H = 436; // dread top (~60) to baseline
  const SPRITE_SRC = {
    idleA: "sprites/01-idle-a.webp",
    idleB: "sprites/02-idle-b.webp",
    skankLeft: "sprites/03-skank-left.webp",
    skankRight: "sprites/04-skank-right.webp",
    hype: "sprites/05-hype.webp",
    miss: "sprites/06-miss.webp",
    victory: "sprites/07-victory.webp",
  };

  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const audio = document.getElementById("track");
  const hud = document.getElementById("hud");
  const startScreen = document.getElementById("startScreen");
  const resultsScreen = document.getElementById("resultsScreen");
  const startBtn = document.getElementById("startBtn");
  const muteBtn = document.getElementById("muteBtn");
  const startMuteBtn = document.getElementById("startMuteBtn");
  const shareBtn = document.getElementById("shareBtn");
  const againBtn = document.getElementById("againBtn");
  const judgmentEl = document.getElementById("judgment");

  const state = {
    mode: "title", // title | play | results
    muted: false,
    notes: [],
    score: 0,
    combo: 0,
    maxCombo: 0,
    counts: { perfect: 0, great: 0, good: 0, miss: 0 },
    laneFlash: [0, 0, 0, 0],
    laneHeld: [false, false, false, false],
    zionMood: "idle",
    moodUntil: 0,
    judgeText: "",
    judgeUntil: 0,
    particles: [],
    lastTs: 0,
    titleTime: 0,
    ended: false,
    spritesReady: false,
  };
  const sprites = {};

  function hash(n) {
    let x = (n * 1103515245 + 12345) >>> 0;
    return x / 4294967296;
  }

  function beatTime(beatIndex) {
    return BEAT0 + beatIndex * BEAT;
  }

  function buildChart() {
    const notes = [];
    let prevLane = 1;
    const firstBeat = 4; // ~2.77s, leaves approach time after tap-to-start
    const lastTime = 97.2;

    for (let b = firstBeat; beatTime(b) <= lastTime; b++) {
      const t = beatTime(b);
      const progress = t / TRACK_END;
      const barPos = ((b % 4) + 4) % 4; // 0=beat1 ... 2=beat3 one-drop
      const r = hash(b * 17 + 9);

      let lane = prevLane;
      if (barPos === 2) lane = 1 + (b % 2); // one-drop sits center-ish
      else if (barPos === 0) lane = r < 0.5 ? 0 : 3;
      else lane = r < 0.33 ? 0 : r < 0.66 ? 3 : (prevLane + 1) % 4;
      if (lane === prevLane && hash(b * 3) > 0.55) lane = (lane + 1 + (b % 3)) % 4;

      notes.push({ t, lane, hit: false, missed: false, judged: null });
      prevLane = lane;

      const addSkank =
        (progress > 0.28 && barPos === 1 && hash(b * 11) > 0.35) ||
        (progress > 0.48 && (barPos === 0 || barPos === 3) && hash(b * 13) > 0.42) ||
        (progress > 0.72 && hash(b * 19) > 0.28);

      if (addSkank) {
        const ot = t + EIGHTH;
        if (ot <= lastTime) {
          let ol = (lane + 2) % 4;
          if (progress < 0.5) ol = lane < 2 ? 1 : 2;
          notes.push({ t: ot, lane: ol, hit: false, missed: false, judged: null, skank: true });
          prevLane = ol;
        }
      }

      if (progress > 0.78 && barPos === 2 && hash(b * 23) > 0.62) {
        const chordLane = lane === 0 ? 3 : 0;
        notes.push({ t, lane: chordLane, hit: false, missed: false, judged: null });
      }
    }

    notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
    return notes;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function layout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const portrait = h >= w * 1.05;
    const pad = 10;
    let lanes, zion;
    if (portrait) {
      const laneTop = Math.max(332, h * 0.46);
      const laneH = h - laneTop - Math.max(18, envBottom());
      const laneW = Math.min(w - pad * 2, 520);
      const laneX = (w - laneW) / 2;
      lanes = { x: laneX, y: laneTop, w: laneW, h: laneH, portrait: true };
      if (state.mode === "results") {
        const charH = Math.min(h * 0.30, w * 0.72);
        zion = { x: w * 0.5, ground: h * 0.32, scale: charH / CHAR_H };
      } else {
        const charH = Math.min(laneTop - 58, w * 0.92);
        zion = { x: w * 0.5, ground: laneTop - 6, scale: charH / CHAR_H };
      }
    } else {
      const laneW = Math.min(420, w * 0.46);
      const laneX = w - laneW - Math.max(24, w * 0.04);
      lanes = { x: laneX, y: 78, w: laneW, h: h - 100, portrait: false };
      const title = state.mode === "title";
      const results = state.mode === "results";
      const charH = Math.min(h * 0.78, title || results ? w * 0.40 : laneX * 0.92);
      zion = {
        x: title || results ? w * 0.72 : laneX * 0.48,
        ground: Math.min(h * 0.92, h - 28),
        scale: charH / CHAR_H,
      };
    }
    const hitY = lanes.y + lanes.h * 0.86;
    return { w, h, portrait, lanes, zion, hitY };
  }

  function envBottom() {
    const v = getComputedStyle(document.documentElement).getPropertyValue("env(safe-area-inset-bottom)");
    return parseFloat(v) || 0;
  }

  function songTime() {
    if (state.mode === "play") return audio.currentTime || 0;
    return state.titleTime;
  }

  function showJudgment(kind, label) {
    state.judgeText = label;
    state.judgeUntil = performance.now() + 420;
    judgmentEl.hidden = false;
    judgmentEl.className = "judgment " + kind;
    judgmentEl.textContent = label;
  }

  function setMood(mood, ms) {
    state.zionMood = mood;
    state.moodUntil = performance.now() + ms;
  }

  function accuracy() {
    const judged =
      state.counts.perfect + state.counts.great + state.counts.good + state.counts.miss;
    const total = Math.max(judged, 1);
    const weighted =
      state.counts.perfect * 1 + state.counts.great * 0.8 + state.counts.good * 0.5;
    return weighted / total;
  }

  function gradeFor(acc) {
    if (acc >= 0.95) return { grade: "S", name: "IRIE", sub: "Grade S · pure skank" };
    if (acc >= 0.85) return { grade: "A", name: "GOLD", sub: "Grade A · heavy groove" };
    if (acc >= 0.7) return { grade: "B", name: "SKANK", sub: "Grade B · still dancing" };
    return { grade: "C", name: "WARM UP", sub: "Grade C · one more round" };
  }

  function updateHud() {
    document.getElementById("scoreVal").textContent = String(state.score);
    document.getElementById("comboVal").textContent = String(state.combo);
  }

  function spawnBurst(x, y, color) {
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + Math.random() * 0.3;
      state.particles.push({
        x, y,
        vx: Math.cos(a) * (40 + Math.random() * 80),
        vy: Math.sin(a) * (40 + Math.random() * 80) - 30,
        life: 0.35 + Math.random() * 0.2,
        color,
      });
    }
  }

  function hitLane(lane, inputTime) {
    if (state.mode !== "play") return;
    state.laneFlash[lane] = 1;
    state.laneHeld[lane] = true;
    const t = audio.currentTime;
    let best = null;
    let bestAbs = WINDOWS.good + 0.001;
    for (const n of state.notes) {
      if (n.hit || n.missed || n.lane !== lane) continue;
      const dt = Math.abs(n.t - t);
      if (dt < bestAbs) {
        bestAbs = dt;
        best = n;
      }
    }
    if (!best) return;
    best.hit = true;
    let kind = "good";
    let pts = 100;
    if (bestAbs <= WINDOWS.perfect) {
      kind = "perfect";
      pts = 300;
    } else if (bestAbs <= WINDOWS.great) {
      kind = "great";
      pts = 200;
    }
    state.counts[kind] += 1;
    state.combo += 1;
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    const mult = 1 + Math.min(3, Math.floor(state.combo / 10)) * 0.25;
    state.score += Math.round(pts * mult);
    updateHud();
    showJudgment(kind, kind.toUpperCase());
    if (state.combo >= 20) setMood("fire", 500);
    else setMood("groove", 280);
    const L = layout();
    const lw = L.lanes.w / LANES;
    spawnBurst(L.lanes.x + lw * (lane + 0.5), L.hitY, LANE_COLORS[lane]);
  }

  function releaseLane(lane) {
    state.laneHeld[lane] = false;
  }

  function missNote(n) {
    n.missed = true;
    state.counts.miss += 1;
    state.combo = 0;
    updateHud();
    showJudgment("miss", "MISS");
    setMood("miss", 520);
  }

  function finishRound() {
    if (state.ended) return;
    state.ended = true;
    state.mode = "results";
    for (const n of state.notes) {
      if (!n.hit && !n.missed) {
        n.missed = true;
        state.counts.miss += 1;
      }
    }
    audio.pause();
    hud.hidden = true;
    const acc = accuracy();
    const g = gradeFor(acc);
    document.getElementById("gradeTitle").textContent = g.name;
    document.getElementById("gradeSub").textContent = g.sub;
    document.getElementById("endScore").textContent = String(state.score);
    document.getElementById("endAcc").textContent = Math.round(acc * 100) + "%";
    document.getElementById("endCombo").textContent = String(state.maxCombo);
    document.getElementById("endPerfect").textContent = String(state.counts.perfect);
    resultsScreen.hidden = false;
    startScreen.hidden = true;
    judgmentEl.hidden = true;
  }

  function resetRound() {
    state.notes = buildChart();
    state.score = 0;
    state.combo = 0;
    state.maxCombo = 0;
    state.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    state.laneFlash = [0, 0, 0, 0];
    state.particles = [];
    state.ended = false;
    state.zionMood = "idle";
    updateHud();
  }

  async function startGame() {
    if (!state.spritesReady) return;
    resetRound();
    startScreen.hidden = true;
    resultsScreen.hidden = true;
    hud.hidden = false;
    state.mode = "play";
    audio.muted = state.muted;
    try {
      audio.currentTime = 0;
    } catch (_) {}
    try {
      await audio.play();
    } catch (err) {
      startScreen.hidden = false;
      hud.hidden = true;
      state.mode = "title";
      startBtn.textContent = "Tap to start";
    }
  }

  function toggleMute() {
    state.muted = !state.muted;
    audio.muted = state.muted;
    muteBtn.textContent = state.muted ? "MUTED" : "SOUND ON";
    muteBtn.setAttribute("aria-pressed", state.muted ? "true" : "false");
    muteBtn.setAttribute("aria-label", state.muted ? "Unmute music" : "Mute music");
    if (startMuteBtn) {
      startMuteBtn.textContent = state.muted ? "Muted" : "Sound on";
      startMuteBtn.setAttribute("aria-pressed", state.muted ? "true" : "false");
    }
  }

  function shareScore() {
    const acc = Math.round(accuracy() * 100);
    const g = gradeFor(accuracy());
    const text =
      "I scored " + state.score + " (" + g.name + ", " + acc + "%) on Skank Rhythm. " +
      "#ZionSkank #SkankRhythm";
    const url =
      "https://x.com/intent/tweet?text=" +
      encodeURIComponent(text) +
      "&url=" +
      encodeURIComponent("https://zionskank.com/game/");
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // ---------- drawing ----------
  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawBackground(L, t) {
    const { w, h } = L;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#14110c");
    g.addColorStop(0.55, "#0c0b09");
    g.addColorStop(1, "#090806");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = 0.18;
    for (let i = 0; i < 18; i++) {
      const x = ((i * 97 + t * 12) % (w + 80)) - 40;
      ctx.strokeStyle = i % 3 === 0 ? "#e23b2f" : i % 3 === 1 ? "#f0b429" : "#2f9a55";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 40, h);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = "#e23b2f";
    ctx.fillRect(0, 0, w / 3, 4);
    ctx.fillStyle = "#f0b429";
    ctx.fillRect(w / 3, 0, w / 3, 4);
    ctx.fillStyle = "#2f9a55";
    ctx.fillRect((2 * w) / 3, 0, w / 3 + 1, 4);
  }

  function loadSprites() {
    const entries = Object.entries(SPRITE_SRC);
    return Promise.all(entries.map(([key, src]) => new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => { sprites[key] = img; resolve(); };
      img.onerror = () => reject(new Error("Failed to load " + src));
      img.src = src;
    }))).then(() => {
      state.spritesReady = true;
      startBtn.disabled = false;
      startBtn.textContent = "Tap to start";
    }).catch(() => {
      startBtn.disabled = false;
      startBtn.textContent = "Tap to start";
    });
  }

  function pickSprite(t) {
    if (!state.spritesReady) return null;
    if (state.mode === "results") return sprites.victory;
    if (state.zionMood === "miss" && performance.now() < state.moodUntil) return sprites.miss;
    const beat = Math.floor((t - BEAT0) / BEAT);
    const odd = ((beat % 2) + 2) % 2 === 1;
    if (state.mode === "play" && state.combo >= 10) return sprites.hype;
    if (state.mode === "play") return odd ? sprites.skankRight : sprites.skankLeft;
    return odd ? sprites.idleB : sprites.idleA;
  }

  function drawZion(L, t) {
    const img = pickSprite(t);
    if (!img) return;
    const z = L.zion;
    const beatPos = (t - BEAT0) / BEAT;
    const phase = beatPos - Math.floor(beatPos);
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bounce = reduce ? 0 : Math.sin(phase * Math.PI) * 10 * z.scale;
    const land = reduce ? 0 : Math.max(0, 1 - phase / 0.14);
    const scaleX = z.scale * (1 + land * 0.035);
    const scaleY = z.scale * (1 - land * 0.045);

    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,.38)";
    ctx.beginPath();
    ctx.ellipse(z.x, z.ground + 6, 54 * z.scale, 9 * z.scale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(z.x, z.ground - bounce);
    ctx.scale(scaleX, scaleY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, -ANCHOR_X, -BASELINE_Y, SPRITE_W, SPRITE_H);
    ctx.restore();
  }

  function drawLanes(L, t) {
    const { lanes, hitY } = L;
    const lw = lanes.w / LANES;
    ctx.save();
    roundRect(lanes.x - 6, lanes.y - 8, lanes.w + 12, lanes.h + 10, 16);
    ctx.fillStyle = "rgba(10,9,7,.55)";
    ctx.fill();
    ctx.strokeStyle = "rgba(243,234,212,.12)";
    ctx.stroke();

    for (let i = 0; i < LANES; i++) {
      const x = lanes.x + i * lw;
      ctx.fillStyle = i % 2 ? "rgba(255,255,255,.025)" : "rgba(255,255,255,.045)";
      ctx.fillRect(x, lanes.y, lw, lanes.h);
      if (state.laneFlash[i] > 0 || state.laneHeld[i]) {
        ctx.fillStyle = LANE_COLORS[i] + "33";
        ctx.fillRect(x, lanes.y, lw, lanes.h);
      }
      ctx.strokeStyle = "rgba(243,234,212,.1)";
      ctx.beginPath();
      ctx.moveTo(x, lanes.y);
      ctx.lineTo(x, lanes.y + lanes.h);
      ctx.stroke();

      // receptor
      const rx = x + lw / 2;
      ctx.beginPath();
      ctx.arc(rx, hitY, Math.min(22, lw * 0.28), 0, Math.PI * 2);
      ctx.strokeStyle = LANE_COLORS[i];
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = state.laneHeld[i] ? LANE_COLORS[i] : "rgba(12,11,9,.7)";
      ctx.fill();

      if (!L.portrait) {
        ctx.fillStyle = "#b3a78c";
        ctx.font = "500 12px IBM Plex Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(["D", "F", "J", "K"][i], rx, lanes.y + lanes.h - 10);
      }
    }

    // hit line
    ctx.strokeStyle = "rgba(240,180,41,.85)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lanes.x, hitY);
    ctx.lineTo(lanes.x + lanes.w, hitY);
    ctx.stroke();

    // notes
    for (const n of state.notes) {
      if (n.hit || n.missed) continue;
      const dt = n.t - t;
      if (dt > APPROACH || dt < -0.16) continue;
      const p = 1 - dt / APPROACH;
      const y = lanes.y + 16 + p * (hitY - lanes.y - 16);
      const x = lanes.x + n.lane * lw + lw / 2;
      const rad = Math.min(18, lw * 0.26);
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fillStyle = n.skank ? "#f0b429" : LANE_COLORS[n.lane];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#0c0b09";
      ctx.stroke();
      if (n.skank) {
        ctx.fillStyle = "#0c0b09";
        ctx.font = "600 10px IBM Plex Mono, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("♪", x, y + 0.5);
      }
    }
    ctx.restore();
  }

  function drawParticles(dt) {
    for (const p of state.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
      ctx.globalAlpha = Math.max(0, p.life * 2.4);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    state.particles = state.particles.filter((p) => p.life > 0);
  }

  function tick(ts) {
    const dt = Math.min(0.05, (ts - (state.lastTs || ts)) / 1000);
    state.lastTs = ts;
    if (state.mode === "title") state.titleTime += dt;

    const L = layout();
    const t = songTime();
    drawBackground(L, t);
    drawZion(L, t);
    if (state.mode === "play") drawLanes(L, t);
    drawParticles(dt);

    for (let i = 0; i < LANES; i++) {
      state.laneFlash[i] = Math.max(0, state.laneFlash[i] - dt * 4);
    }

    if (state.mode === "play") {
      const nowAudio = audio.currentTime;
      for (const n of state.notes) {
        if (!n.hit && !n.missed && nowAudio - n.t > WINDOWS.good) missNote(n);
      }
      if (audio.ended || nowAudio >= TRACK_END - 0.05) finishRound();
    }

    if (performance.now() > state.judgeUntil) judgmentEl.hidden = true;
    requestAnimationFrame(tick);
  }

  function laneFromPoint(clientX, clientY) {
    const L = layout();
    const { lanes } = L;
    if (clientX < lanes.x || clientX > lanes.x + lanes.w) return -1;
    if (clientY < lanes.y - 20 || clientY > lanes.y + lanes.h + 20) return -1;
    const lw = lanes.w / LANES;
    return Math.max(0, Math.min(LANES - 1, Math.floor((clientX - lanes.x) / lw)));
  }

  // input
  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.key === "m" || e.key === "M") toggleMute();
    const lane = KEYS[e.key];
    if (lane === undefined) return;
    e.preventDefault();
    hitLane(lane);
  });
  window.addEventListener("keyup", (e) => {
    const lane = KEYS[e.key];
    if (lane === undefined) return;
    releaseLane(lane);
  });

  const activePointers = new Map();
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    const lane = laneFromPoint(e.clientX, e.clientY);
    if (lane < 0) return;
    activePointers.set(e.pointerId, lane);
    hitLane(lane);
  });
  canvas.addEventListener("pointerup", (e) => {
    const lane = activePointers.get(e.pointerId);
    if (lane !== undefined) releaseLane(lane);
    activePointers.delete(e.pointerId);
  });
  canvas.addEventListener("pointercancel", (e) => {
    const lane = activePointers.get(e.pointerId);
    if (lane !== undefined) releaseLane(lane);
    activePointers.delete(e.pointerId);
  });

  startBtn.addEventListener("click", startGame);
  againBtn.addEventListener("click", startGame);
  muteBtn.addEventListener("click", toggleMute);
  startMuteBtn.addEventListener("click", toggleMute);
  shareBtn.addEventListener("click", shareScore);
  audio.addEventListener("ended", () => {
    if (state.mode === "play") finishRound();
  });

  window.addEventListener("resize", resize);
  resize();
  resetRound();
  loadSprites();
  requestAnimationFrame(tick);

  // Expose a tiny hook for local verification only.
  window.SkankRhythm = {
    BPM,
    BEAT,
    chart: () => state.notes.map((n) => ({ t: n.t, lane: n.lane, skank: !!n.skank })),
    state,
    startGame,
    finishRound,
    accuracy,
  };
})();
