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
  };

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
      const laneTop = Math.max(248, h * 0.40);
      const laneH = h - laneTop - Math.max(18, envBottom());
      const laneW = Math.min(w - pad * 2, 520);
      const laneX = (w - laneW) / 2;
      lanes = { x: laneX, y: laneTop, w: laneW, h: laneH, portrait: true };
      zion = { x: w * 0.5, y: Math.min(laneTop * 0.52, 168), s: Math.min(w / 430, 0.86) };
    } else {
      const laneW = Math.min(420, w * 0.46);
      const laneX = w - laneW - Math.max(24, w * 0.04);
      lanes = { x: laneX, y: 78, w: laneW, h: h - 100, portrait: false };
      const title = state.mode === "title";
      zion = {
        x: title ? w * 0.70 : laneX * 0.46,
        y: title ? h * 0.56 : h * 0.56,
        s: Math.min((title ? w * 0.32 : laneX) / 300, h / 540),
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

  function drawBone(x1, y1, x2, y2, thick) {
    ctx.strokeStyle = "#f4efe4";
    ctx.lineWidth = thick;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.fillStyle = "#f7f2e8";
    ctx.beginPath();
    ctx.arc(x1, y1, thick * 0.62, 0, Math.PI * 2);
    ctx.arc(x2, y2, thick * 0.62, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawHand(x, y, angle, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#f3eee3";
    ctx.beginPath();
    ctx.ellipse(0, 1, 6.2, 7.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#e7dfd0";
    ctx.lineWidth = 1;
    ctx.stroke();
    const fingers = [
      [-5.4, -7.2, -0.45, 9],
      [-1.8, -10.2, -0.12, 11],
      [2.2, -10.0, 0.12, 10.5],
      [5.8, -7.4, 0.42, 9],
    ];
    ctx.strokeStyle = "#f6f1e6";
    ctx.lineCap = "round";
    for (const [fx, fy, rot, len] of fingers) {
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(rot);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(0, -len);
      ctx.stroke();
      ctx.fillStyle = "#f7f2e8";
      ctx.beginPath();
      ctx.arc(0, -len, 1.7, 0, Math.PI * 2);
      ctx.arc(0, 1.5, 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(-7.2, 1.5);
    ctx.rotate(-1.05);
    ctx.strokeStyle = "#f6f1e6";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.lineTo(0, -8);
    ctx.stroke();
    ctx.fillStyle = "#f7f2e8";
    ctx.beginPath();
    ctx.arc(0, -8, 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  function drawSneaker(x, y, flip) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip ? -1 : 1, 1);
    ctx.fillStyle = "#d32f2f";
    roundRect(-16, -10, 34, 16, 5);
    ctx.fill();
    ctx.fillStyle = "#f3ead4";
    roundRect(-16, 3, 36, 6, 2);
    ctx.fill();
    ctx.fillStyle = "#f7f1e4";
    ctx.fillRect(-4, -8, 10, 3);
    ctx.strokeStyle = "#f7f1e4";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-2, -6);
    ctx.lineTo(8, -1);
    ctx.moveTo(0, -8);
    ctx.lineTo(10, -3);
    ctx.stroke();
    ctx.restore();
  }

  function drawDreads(cx, cy, sway, back) {
    const locks = back
      ? [
          [-34, 10, 16, 86, "#5c3018"],
          [-24, 0, 14, 100, "#7a3f1e"],
          [-12, -8, 13, 110, "#6a381c"],
          [0, -10, 13, 112, "#8a4a24"],
          [12, -6, 13, 104, "#6a381c"],
          [24, 2, 14, 96, "#7a3f1e"],
          [34, 12, 15, 82, "#5c3018"],
        ]
      : [
          [-38, 16, 11, 78, "#7a3f1e"],
          [28, 16, 11, 76, "#6a381c"],
          [-26, 6, 10, 58, "#8a4a24"],
          [18, 6, 10, 56, "#8a4a24"],
        ];
    for (let i = 0; i < locks.length; i++) {
      const [ox, oy, w, len, col] = locks[i];
      const wobble = Math.sin(sway + i * 0.65) * (back ? 6 : 3.5);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(cx + ox, cy + oy);
      ctx.quadraticCurveTo(cx + ox + wobble - 1, cy + oy + len * 0.5, cx + ox + wobble * 1.3, cy + oy + len);
      ctx.quadraticCurveTo(cx + ox + w * 0.5 + wobble * 1.3, cy + oy + len + 6, cx + ox + w + wobble * 1.15, cy + oy + len);
      ctx.quadraticCurveTo(cx + ox + w + wobble, cy + oy + len * 0.5, cx + ox + w, cy + oy);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawZion(L, t) {
    const z = L.zion;
    const beat = (t - BEAT0) / BEAT;
    const phase = beat * Math.PI * 2;
    const now = performance.now();
    let mood = state.zionMood;
    if (now > state.moodUntil && state.mode === "play") {
      mood = state.combo >= 12 ? "groove" : "idle";
    }
    if (state.mode === "title") mood = "groove";
    if (state.mode === "results") mood = state.combo >= 8 || accuracy() >= 0.7 ? "groove" : "idle";

    const groove = mood === "fire" ? 1.35 : mood === "groove" ? 1.12 : 1;
    const miss = mood === "miss";
    const bob = Math.sin(phase) * 7 * groove;
    const step = Math.sin(phase) * 10 * groove;
    const arm = Math.sin(phase + 0.4) * 0.38 * groove;
    const nod = Math.sin(phase * 2) * 0.06 * groove;
    const shrug = miss ? 0.18 : 0;
    const stumble = miss ? Math.sin(now / 40) * 0.08 : 0;

    ctx.save();
    ctx.translate(z.x, z.y + bob);
    ctx.scale(z.s, z.s);
    ctx.rotate(stumble);

    // shadow
    ctx.fillStyle = "rgba(0,0,0,.35)";
    ctx.beginPath();
    ctx.ellipse(0, 132, 62, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    drawDreads(0, -78, phase, true);

    // legs
    const leftLift = Math.max(0, Math.sin(phase)) * 8 * groove;
    const rightLift = Math.max(0, Math.sin(phase + Math.PI)) * 8 * groove;
    drawBone(-16, 52, -20 - step * 0.15, 108 - leftLift, 7);
    drawBone(16, 52, 20 + step * 0.15, 108 - rightLift, 7);
    // baggy khaki pants
    ctx.fillStyle = "#cbb892";
    ctx.beginPath();
    ctx.moveTo(-30, 34);
    ctx.bezierCurveTo(-42, 62, -40, 92, -34, 112 - leftLift);
    ctx.lineTo(-8, 112 - leftLift);
    ctx.bezierCurveTo(-10, 86, -8, 60, -2, 40);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(30, 34);
    ctx.bezierCurveTo(42, 62, 40, 92, 34, 112 - rightLift);
    ctx.lineTo(8, 112 - rightLift);
    ctx.bezierCurveTo(10, 86, 8, 60, 2, 40);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#c2ae86";
    ctx.fillRect(-12, 32, 24, 12);

    drawSneaker(-22 - step * 0.1, 118 - leftLift, false);
    drawSneaker(22 + step * 0.1, 118 - rightLift, true);
    // pant cuffs over the shoes
    ctx.fillStyle = "#cbb892";
    ctx.beginPath();
    ctx.ellipse(-21, 108 - leftLift, 15, 7, 0, 0, Math.PI * 2);
    ctx.ellipse(21, 108 - rightLift, 15, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // torso shirt
    ctx.fillStyle = "#5f6d38";
    ctx.beginPath();
    ctx.moveTo(-30, -18);
    ctx.lineTo(30, -18);
    ctx.lineTo(34, 40);
    ctx.lineTo(-34, 40);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#4e5a2e";
    ctx.fillRect(-3, -16, 6, 54);
    ctx.fillStyle = "#efe6cf";
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, -6 + i * 12, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    // collar / ribs hint
    ctx.strokeStyle = "#efe6cf";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-10, -16);
    ctx.lineTo(0, -6);
    ctx.lineTo(10, -16);
    ctx.stroke();

    // headphones around neck
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#222";
    ctx.beginPath();
    ctx.arc(0, -8, 22, 0.15, Math.PI - 0.15);
    ctx.stroke();
    const cups = [
      [-24, 6, "#e23b2f"],
      [24, 6, "#2f9a55"],
    ];
    for (const [hx, hy, col] of cups) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(hx, hy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f0b429";
      ctx.beginPath();
      ctx.arc(hx, hy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // arms + hands (both visible)
    const lShoulder = [-28, -10];
    const rShoulder = [28, -10];
    const lElbow = [-46, 16 + Math.sin(phase) * 6];
    const rElbow = [46, 16 + Math.sin(phase + Math.PI) * 6];
    const lHand = [-52 - arm * 18, 48 - Math.abs(arm) * 16 + (miss ? -10 : 0)];
    const rHand = [52 + arm * 18, 48 - Math.abs(arm) * 16 + (miss ? -10 : 0)];
    if (miss) {
      lHand[1] -= 8;
      rHand[1] -= 8;
    }
    drawBone(lShoulder[0], lShoulder[1], lElbow[0], lElbow[1], 7);
    drawBone(lElbow[0], lElbow[1], lHand[0], lHand[1], 6);
    drawBone(rShoulder[0], rShoulder[1], rElbow[0], rElbow[1], 7);
    drawBone(rElbow[0], rElbow[1], rHand[0], rHand[1], 6);
    // sleeves
    ctx.fillStyle = "#5f6d38";
    ctx.beginPath();
    ctx.ellipse(-34, -6, 12, 10, -0.4, 0, Math.PI * 2);
    ctx.ellipse(34, -6, 12, 10, 0.4, 0, Math.PI * 2);
    ctx.fill();
    drawHand(lHand[0], lHand[1], -0.4 + arm, 1);
    drawHand(rHand[0], rHand[1], 0.4 - arm, 1);

    // neck
    drawBone(0, -22, 0, -34, 7);

    // head
    ctx.save();
    ctx.translate(0, -58);
    ctx.rotate(nod + shrug);
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.ellipse(0, 0, 28, 32, 0, 0, Math.PI * 2);
    ctx.fill();
    // cheekbones
    ctx.fillStyle = "#efe6d4";
    ctx.beginPath();
    ctx.ellipse(-16, 8, 8, 6, 0, 0, Math.PI * 2);
    ctx.ellipse(16, 8, 8, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    // sockets under shades
    ctx.fillStyle = "#1a140f";
    ctx.beginPath();
    ctx.ellipse(-11, -4, 8, 9, 0, 0, Math.PI * 2);
    ctx.ellipse(11, -4, 8, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    // nose
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.lineTo(-4, 12);
    ctx.lineTo(4, 12);
    ctx.closePath();
    ctx.fill();
    // grin
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.ellipse(0, 18, 16, 8, 0, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = "#1a140f";
    ctx.fillRect(-14, 16, 28, 3);
    ctx.strokeStyle = "#d9d0c0";
    ctx.lineWidth = 1;
    for (let i = -12; i <= 12; i += 4) {
      ctx.beginPath();
      ctx.moveTo(i, 16);
      ctx.lineTo(i, 24);
      ctx.stroke();
    }
    // red sunglasses
    ctx.fillStyle = "#d32222";
    roundRect(-26, -12, 22, 14, 3);
    ctx.fill();
    roundRect(4, -12, 22, 14, 3);
    ctx.fill();
    ctx.fillRect(-5, -8, 10, 3);
    ctx.fillStyle = "rgba(255,255,255,.18)";
    ctx.fillRect(-23, -10, 8, 4);
    ctx.fillRect(7, -10, 8, 4);
    ctx.strokeStyle = "#8d1515";
    ctx.lineWidth = 2;
    ctx.strokeRect(-26, -12, 22, 14);
    ctx.strokeRect(4, -12, 22, 14);
    ctx.restore();

    drawDreads(0, -78, phase + 0.4, false);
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
    if (state.mode === "play" || state.mode === "results") drawLanes(L, t);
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
