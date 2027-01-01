(() => {
  "use strict";

  // Measured offline from track.mp3: quarter-note grid, first downbeat at t=0,
  // kick on 1 and 3 (reggae one-drop weight on 3), guitar skank on the offbeats.
  const BPM = 86.69;
  const BEAT = 60 / BPM;
  const EIGHTH = BEAT / 2;
  const BEAT0 = 0.0;
  // Loud stretch of the 100s excerpt: downbeat at 58.14s through the climax, 55 beats.
  const ROUND_START_BEAT = 84;
  const ROUND_BEATS = 55;
  const ROUND_START = BEAT0 + ROUND_START_BEAT * BEAT;
  const ROUND_END = ROUND_START + ROUND_BEATS * BEAT;
  const ROUND_LEN = ROUND_END - ROUND_START;
  const APPROACH = 1.55;
  const LANES = 4;
  const KEYS = { d: 0, f: 1, j: 2, k: 3, D: 0, F: 1, J: 2, K: 3 };
  const LANE_COLORS = ["#e23b2f", "#f0b429", "#2f9a55", "#f3ead4"];
  const LANE_MOVES = ["SKANK L", "SKANK R", "HYPE", "KICK"];
  const LANE_KEYS = ["D", "F", "J", "K"];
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
  const OUTPUT_FLOOR = 0.004;

  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const hud = document.getElementById("hud");
  const startScreen = document.getElementById("startScreen");
  const resultsScreen = document.getElementById("resultsScreen");
  const startBtn = document.getElementById("startBtn");
  const muteBtn = document.getElementById("muteBtn");
  const startMuteBtn = document.getElementById("startMuteBtn");
  const shareBtn = document.getElementById("shareBtn");
  const downloadBtn = document.getElementById("downloadBtn");
  const againBtn = document.getElementById("againBtn");
  const judgmentEl = document.getElementById("judgment");
  const loadStatus = document.getElementById("loadStatus");
  const audioError = document.getElementById("audioError");
  const replayKicker = document.getElementById("replayKicker");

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
    poseLane: -1,
    poseUntil: 0,
    poseKind: "idle",
    judgeText: "",
    judgeUntil: 0,
    particles: [],
    flashes: [],
    routine: [],
    lastTs: 0,
    titleTime: 0,
    ended: false,
    spritesReady: false,
    audioReady: false,
    audioFailed: false,
    outputChecked: false,
    replayT: 0,
    replayDone: false,
  };
  const sprites = {};

  let audioCtx = null;
  let masterGain = null;
  let analyser = null;
  let audioBuffer = null;
  let sourceNode = null;
  let playAnchor = null;
  let trackBytes = null;
  let loadPromise = null;

  function assetUrl(path) {
    const pathName = location.pathname;
    let dir = pathName;
    if (!dir.endsWith("/")) {
      dir = /\.[a-z0-9]+$/i.test(dir) ? dir.replace(/\/[^/]*$/, "/") : dir + "/";
    }
    return new URL(path, location.origin + dir).href;
  }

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
    const firstBeat = ROUND_START_BEAT + 4;
    const lastBeat = ROUND_START_BEAT + ROUND_BEATS - 3;

    for (let b = firstBeat; b <= lastBeat; b++) {
      const t = beatTime(b);
      const progress = (t - ROUND_START) / ROUND_LEN;
      const barPos = ((b % 4) + 4) % 4;
      const r = hash(b * 17 + 9);

      let lane = prevLane;
      if (barPos === 2) lane = 1 + (b % 2);
      else if (barPos === 0) lane = r < 0.5 ? 0 : 3;
      else lane = r < 0.33 ? 0 : r < 0.66 ? 3 : (prevLane + 1) % 4;
      if (lane === prevLane && hash(b * 3) > 0.55) lane = (lane + 1 + (b % 3)) % 4;

      notes.push({ t, lane, hit: false, missed: false, judged: null });
      prevLane = lane;

      const addSkank =
        (progress > 0.22 && barPos === 1 && hash(b * 11) > 0.38) ||
        (progress > 0.48 && (barPos === 0 || barPos === 3) && hash(b * 13) > 0.4) ||
        (progress > 0.72 && hash(b * 19) > 0.26);

      if (addSkank) {
        const ot = t + EIGHTH;
        if (ot <= beatTime(lastBeat) + EIGHTH) {
          let ol = (lane + 2) % 4;
          if (progress < 0.45) ol = lane < 2 ? 1 : 2;
          notes.push({ t: ot, lane: ol, hit: false, missed: false, judged: null, skank: true });
          prevLane = ol;
        }
      }

      if (progress > 0.78 && barPos === 2 && hash(b * 23) > 0.58) {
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

  function envBottom() {
    const v = getComputedStyle(document.documentElement).getPropertyValue("env(safe-area-inset-bottom)");
    return parseFloat(v) || 0;
  }

  function layout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const portrait = h >= w * 1.05;
    const results = state.mode === "results";
    const title = state.mode === "title";
    let zion;
    let pads;
    let spawns;

    if (portrait) {
      const padR = Math.min(28, w * 0.068);
      const padY = results ? h * 0.30 : h - Math.max(70, 58 + envBottom());
      const ground = results ? h * 0.285 : padY - padR - 26;
      const charH = results
        ? Math.min(h * 0.24, w * 0.58)
        : Math.min(h * 0.48, w * 0.94, ground - 64);
      zion = { x: w * 0.5, ground, scale: charH / CHAR_H };
      const left = padR + 16;
      const right = w - padR - 16;
      pads = [0, 1, 2, 3].map((i) => ({
        x: left + (right - left) * (i / 3),
        y: padY,
        r: padR,
      }));
      spawns = [
        { x: w * 0.06, y: h * 0.20 },
        { x: w * 0.30, y: h * 0.10 },
        { x: w * 0.70, y: h * 0.10 },
        { x: w * 0.94, y: h * 0.20 },
      ];
    } else {
      const padR = 26;
      const padY = results ? h * 0.78 : h - 58;
      const ground = results ? h * 0.78 : padY - padR - 22;
      const charH = results
        ? Math.min(h * 0.62, w * 0.32)
        : Math.min(h * 0.64, w * 0.36, ground - 58);
      zion = {
        x: results ? w * 0.70 : w * 0.5,
        ground,
        scale: charH / CHAR_H,
      };
      const spread = Math.min(w * 0.30, 280);
      pads = [0, 1, 2, 3].map((i) => ({
        x: zion.x + (i - 1.5) * (spread / 1.5),
        y: padY,
        r: padR,
      }));
      spawns = [
        { x: zion.x - w * 0.28, y: h * 0.22 },
        { x: zion.x - w * 0.12, y: h * 0.10 },
        { x: zion.x + w * 0.12, y: h * 0.10 },
        { x: zion.x + w * 0.28, y: h * 0.22 },
      ];
    }

    if (title) {
      // Keep Zion clear of the title card.
      if (portrait) {
        zion.ground = Math.min(zion.ground, h * 0.46);
        zion.scale = Math.min(zion.scale, (h * 0.40) / CHAR_H);
      } else {
        zion.x = w * 0.68;
        zion.ground = h * 0.86;
      }
    }

    return { w, h, portrait, zion, pads, spawns };
  }

  function songTime() {
    if (state.mode === "play" && playAnchor && audioCtx) {
      return playAnchor.songTime + (audioCtx.currentTime - playAnchor.ctxTime);
    }
    if (state.mode === "results") return state.replayT;
    return ROUND_START + state.titleTime;
  }

  function showJudgment(kind, label) {
    state.judgeText = label;
    state.judgeUntil = performance.now() + 420;
    judgmentEl.hidden = false;
    judgmentEl.className = "judgment " + kind;
    judgmentEl.textContent = label;
  }

  function setPose(lane, kind, ms) {
    state.poseLane = lane;
    state.poseKind = kind;
    state.poseUntil = performance.now() + ms;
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

  function spawnBurst(x, y, color, n) {
    const count = n || 10;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.3;
      state.particles.push({
        x, y,
        vx: Math.cos(a) * (50 + Math.random() * 110),
        vy: Math.sin(a) * (50 + Math.random() * 110) - 40,
        life: 0.32 + Math.random() * 0.22,
        color,
      });
    }
  }

  function hitLane(lane) {
    if (state.mode !== "play") return;
    state.laneFlash[lane] = 1;
    state.laneHeld[lane] = true;
    const t = songTime();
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

    const L = layout();
    const pad = L.pads[lane];
    // Every tap dances him, even a mistimed one, so the mapping stays obvious.
    setPose(lane, "hit", 280);
    spawnBurst(pad.x, pad.y, LANE_COLORS[lane], 8);
    state.flashes.push({ x: L.zion.x, y: L.zion.ground - 168 * L.zion.scale, color: LANE_COLORS[lane], life: 0.16 });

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
    state.routine.push({ t: best.t, lane, result: "hit", kind });
    spawnBurst(L.zion.x, L.zion.ground - 40 * L.zion.scale, LANE_COLORS[lane], 12);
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
    setPose(-1, "miss", 460);
    state.routine.push({ t: n.t, lane: n.lane, result: "miss" });
    const L = layout();
    spawnBurst(L.zion.x, L.zion.ground - 30 * L.zion.scale, "#e23b2f", 7);
  }

  function stopSource() {
    if (!sourceNode) return;
    try { sourceNode.onended = null; sourceNode.stop(); } catch (_) {}
    try { sourceNode.disconnect(); } catch (_) {}
    sourceNode = null;
    playAnchor = null;
  }

  function finishRound() {
    if (state.ended) return;
    state.ended = true;
    state.mode = "results";
    for (const n of state.notes) {
      if (!n.hit && !n.missed) {
        n.missed = true;
        state.counts.miss += 1;
        state.routine.push({ t: n.t, lane: n.lane, result: "miss" });
      }
    }
    stopSource();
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
    audioError.hidden = true;
    state.replayT = 0;
    state.replayDone = state.routine.length === 0;
    state.poseKind = "idle";
    replayKicker.textContent = state.routine.length ? "Your routine" : "Round complete";
  }

  function resetRound() {
    state.notes = buildChart();
    state.score = 0;
    state.combo = 0;
    state.maxCombo = 0;
    state.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    state.laneFlash = [0, 0, 0, 0];
    state.particles = [];
    state.flashes = [];
    state.routine = [];
    state.ended = false;
    state.poseLane = -1;
    state.poseKind = "idle";
    state.outputChecked = false;
    state.replayT = 0;
    state.replayDone = false;
    updateHud();
  }

  function setLoadStatus(text, bad) {
    loadStatus.textContent = text;
    loadStatus.classList.toggle("bad", !!bad);
  }

  function showAudioError(message) {
    state.audioFailed = true;
    state.audioReady = false;
    audioError.hidden = false;
    audioError.textContent = message;
    setLoadStatus(message, true);
    startBtn.disabled = false;
    startBtn.textContent = "Retry audio";
    if (state.mode === "play") {
      stopSource();
      state.mode = "title";
      hud.hidden = true;
      startScreen.hidden = false;
      resultsScreen.hidden = true;
    }
  }

  function clearAudioError() {
    state.audioFailed = false;
    audioError.hidden = true;
    audioError.textContent = "";
  }

  function refreshStartButton() {
    if (state.audioFailed) {
      startBtn.disabled = false;
      startBtn.textContent = "Retry audio";
      return;
    }
    if (state.spritesReady && state.audioReady) {
      startBtn.disabled = false;
      startBtn.textContent = "Tap to start";
      setLoadStatus("Riddim loaded. Tap to start.", false);
      return;
    }
    startBtn.disabled = true;
    startBtn.textContent = "Loading…";
    if (!state.spritesReady && !state.audioReady) setLoadStatus("Loading Zion and the riddim…", false);
    else if (!state.spritesReady) setLoadStatus("Loading Zion…", false);
    else setLoadStatus("Loading the riddim…", false);
  }

  function ensureContext() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error("This browser cannot play Web Audio.");
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      masterGain.gain.value = state.muted ? 0 : 1;
      masterGain.connect(analyser);
      analyser.connect(audioCtx.destination);
    }
    return audioCtx;
  }

  function measureOutput() {
    if (!analyser) return 0;
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  }

  async function fetchTrackBytes() {
    const url = assetUrl("track.mp3");
    let res;
    try {
      res = await fetch(url, { cache: "no-cache", redirect: "follow" });
    } catch (err) {
      throw new Error("Could not fetch the track. Check the connection and retry.");
    }
    if (!res.ok) throw new Error("Track failed to load (" + res.status + ").");
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (type && type.indexOf("audio") === -1 && type.indexOf("mpeg") === -1 && type.indexOf("octet-stream") === -1) {
      throw new Error("Track response was not audio.");
    }
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 2048) throw new Error("Track file was empty.");
    return buf;
  }

  async function decodeTrack(bytes) {
    const ctxAudio = ensureContext();
    const copy = bytes.slice(0);
    let decoded;
    try {
      decoded = await ctxAudio.decodeAudioData(copy);
    } catch (err) {
      throw new Error("The track could not be decoded.");
    }
    if (!decoded || decoded.duration < 90) throw new Error("Decoded track was too short.");
    return decoded;
  }

  function loadAudio() {
    if (loadPromise) return loadPromise;
    clearAudioError();
    state.audioReady = false;
    refreshStartButton();
    loadPromise = (async () => {
      trackBytes = await fetchTrackBytes();
      // Decode now when the context can start; otherwise decode on the first tap.
      try {
        audioBuffer = await decodeTrack(trackBytes);
      } catch (err) {
        audioBuffer = null;
      }
      state.audioReady = true;
      refreshStartButton();
    })().catch((err) => {
      loadPromise = null;
      showAudioError(err && err.message ? err.message : "The track failed to load.");
    });
    return loadPromise;
  }

  async function unlockAndDecode() {
    const ctxAudio = ensureContext();
    if (ctxAudio.state !== "running") {
      try { await ctxAudio.resume(); } catch (_) {}
    }
    if (ctxAudio.state !== "running") throw new Error("Audio is locked. Tap again to start sound.");
    if (!audioBuffer) {
      if (!trackBytes) trackBytes = await fetchTrackBytes();
      audioBuffer = await decodeTrack(trackBytes);
    }
    if (!masterGain || !analyser) throw new Error("Audio graph is not connected.");
    masterGain.gain.value = state.muted ? 0 : 1;
  }

  function startSource() {
    stopSource();
    const ctxAudio = audioCtx;
    sourceNode = ctxAudio.createBufferSource();
    sourceNode.buffer = audioBuffer;
    sourceNode.connect(masterGain);
    const when = ctxAudio.currentTime + 0.05;
    sourceNode.start(when, ROUND_START, ROUND_LEN + 0.15);
    playAnchor = { ctxTime: when, songTime: ROUND_START };
    sourceNode.onended = () => {
      if (state.mode === "play") finishRound();
    };
  }

  async function startGame() {
    if (state.audioFailed || startBtn.textContent === "Retry audio") {
      loadPromise = null;
      trackBytes = null;
      audioBuffer = null;
      await loadAudio();
      return;
    }
    if (!state.spritesReady || !state.audioReady) return;
    try {
      await unlockAndDecode();
    } catch (err) {
      showAudioError(err && err.message ? err.message : "Could not start the music.");
      return;
    }
    resetRound();
    startScreen.hidden = true;
    resultsScreen.hidden = true;
    hud.hidden = false;
    audioError.hidden = true;
    state.mode = "play";
    try {
      startSource();
    } catch (err) {
      showAudioError("Could not start the music.");
    }
  }

  function toggleMute() {
    state.muted = !state.muted;
    if (masterGain) masterGain.gain.value = state.muted ? 0 : 1;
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

  function downloadScoreCard() {
    const card = document.createElement("canvas");
    card.width = 1080;
    card.height = 1350;
    const c = card.getContext("2d");
    const g = gradeFor(accuracy());
    const acc = Math.round(accuracy() * 100);

    const bg = c.createLinearGradient(0, 0, 0, card.height);
    bg.addColorStop(0, "#1a140c");
    bg.addColorStop(1, "#0c0b09");
    c.fillStyle = bg;
    c.fillRect(0, 0, card.width, card.height);
    c.fillStyle = "#e23b2f";
    c.fillRect(0, 0, 360, 16);
    c.fillStyle = "#f0b429";
    c.fillRect(360, 0, 360, 16);
    c.fillStyle = "#2f9a55";
    c.fillRect(720, 0, 360, 16);

    c.fillStyle = "#f0b429";
    c.font = "600 28px IBM Plex Mono, monospace";
    c.fillText("SKANK RHYTHM", 72, 90);
    c.fillStyle = "#f3ead4";
    c.font = "400 92px Anton, Impact, sans-serif";
    c.fillText(g.name, 72, 190);
    c.fillStyle = "#b3a78c";
    c.font = "500 28px IBM Plex Mono, monospace";
    c.fillText(g.sub, 72, 236);

    const img = sprites.victory;
    if (img) {
      const scale = 1.55;
      c.save();
      c.translate(760, 1120);
      c.scale(scale, scale);
      c.drawImage(img, -ANCHOR_X, -BASELINE_Y, SPRITE_W, SPRITE_H);
      c.restore();
    }

    const rows = [
      ["SCORE", String(state.score)],
      ["ACCURACY", acc + "%"],
      ["MAX COMBO", String(state.maxCombo)],
      ["GRADE", g.grade],
    ];
    rows.forEach((row, i) => {
      const y = 320 + i * 120;
      c.fillStyle = "#f0b429";
      c.font = "600 22px IBM Plex Mono, monospace";
      c.fillText(row[0], 72, y);
      c.fillStyle = "#f3ead4";
      c.font = "400 64px Anton, Impact, sans-serif";
      c.fillText(row[1], 72, y + 62);
    });

    c.fillStyle = "#e23b2f";
    c.fillRect(0, 1334, 360, 16);
    c.fillStyle = "#f0b429";
    c.fillRect(360, 1334, 360, 16);
    c.fillStyle = "#2f9a55";
    c.fillRect(720, 1334, 360, 16);
    c.fillStyle = "#b3a78c";
    c.font = "500 24px IBM Plex Mono, monospace";
    c.fillText("zionskank.com/game", 72, 1248);
    c.fillText("#ZionSkank  #SkankRhythm", 72, 1284);

    card.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "skank-rhythm-score.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    }, "image/png");
  }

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
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < 16; i++) {
      const x = ((i * 97 + t * 12) % (w + 80)) - 40;
      ctx.strokeStyle = i % 3 === 0 ? "#e23b2f" : i % 3 === 1 ? "#f0b429" : "#2f9a55";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 40, h);
      ctx.stroke();
    }
    ctx.restore();

    // Stage glow behind Zion.
    const glow = ctx.createRadialGradient(L.zion.x, L.zion.ground - 120, 20, L.zion.x, L.zion.ground - 40, Math.max(w, h) * 0.38);
    glow.addColorStop(0, "rgba(240,180,41,.16)");
    glow.addColorStop(1, "rgba(240,180,41,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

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
      img.src = assetUrl(src);
    }))).then(() => {
      state.spritesReady = true;
      refreshStartButton();
    }).catch(() => {
      setLoadStatus("Zion's sprites failed to load. Refresh to retry.", true);
      startBtn.disabled = true;
    });
  }

  function currentPose(t) {
    if (!state.spritesReady) return null;
    const now = performance.now();
    if (state.mode === "results") {
      if (!state.replayDone && state.poseKind === "miss") return { img: sprites.miss, kick: false };
      if (!state.replayDone && state.poseLane >= 0) return poseForLane(state.poseLane);
      return { img: sprites.victory, kick: false };
    }
    if (state.poseKind === "miss" && now < state.poseUntil) return { img: sprites.miss, kick: false };
    if (state.poseKind === "hit" && now < state.poseUntil && state.poseLane >= 0) {
      return poseForLane(state.poseLane);
    }
    const beat = Math.floor((t - BEAT0) / BEAT);
    const odd = ((beat % 2) + 2) % 2 === 1;
    return { img: odd ? sprites.idleB : sprites.idleA, kick: false };
  }

  function poseForLane(lane) {
    if (lane === 0) return { img: sprites.skankLeft, kick: false };
    if (lane === 1) return { img: sprites.skankRight, kick: false };
    if (lane === 2) return { img: sprites.hype, kick: false };
    return { img: sprites.skankRight, kick: true };
  }

  function drawZion(L, t) {
    const pose = currentPose(t);
    if (!pose || !pose.img) return;
    const z = L.zion;
    const beatPos = (t - BEAT0) / BEAT;
    const phase = beatPos - Math.floor(beatPos);
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hitting = state.poseKind === "hit" && performance.now() < state.poseUntil;
    const bounceAmp = hitting ? 16 : 8;
    const bounce = reduce ? 0 : Math.sin(Math.max(0, phase) * Math.PI) * bounceAmp * z.scale;
    const land = reduce ? 0 : Math.max(0, 1 - phase / 0.16);
    const squash = hitting ? 0.08 : 0.035;
    const scaleX = z.scale * (1 + land * squash);
    const scaleY = z.scale * (1 - land * (squash + 0.015));
    const hop = pose.kick && hitting ? 18 * z.scale : 0;

    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,.38)";
    ctx.beginPath();
    ctx.ellipse(z.x, z.ground + 6, 58 * z.scale, 10 * z.scale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(z.x, z.ground - bounce - hop);
    if (pose.kick) ctx.rotate(-0.22);
    ctx.scale(scaleX * (pose.kick ? 1.05 : 1), scaleY * (pose.kick ? 0.94 : 1));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(pose.img, -ANCHOR_X, -BASELINE_Y, SPRITE_W, SPRITE_H);
    ctx.restore();
  }

  function notePoint(L, lane, progress) {
    const s = L.spawns[lane];
    const p = L.pads[lane];
    const e = progress * progress * (3 - 2 * progress);
    const x = s.x + (p.x - s.x) * e;
    const y = s.y + (p.y - s.y) * e;
    // Bow the path outward so notes stay off Zion's face.
    const bow = Math.sin(e * Math.PI) * (lane < 2 ? -1 : 1) * (L.portrait ? 28 : 46);
    return { x: x + bow, y };
  }

  function drawStage(L, t) {
    if (state.mode !== "play") return;
    const { pads, zion } = L;

    // Hit ring at his feet.
    ctx.save();
    ctx.strokeStyle = "rgba(240,180,41,.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(zion.x, zion.ground + 4, 78 * zion.scale, 16 * zion.scale, 0, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < LANES; i++) {
      const s = L.spawns[i];
      const p = pads[i];
      ctx.strokeStyle = LANE_COLORS[i] + "55";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      const mid = notePoint(L, i, 0.5);
      ctx.quadraticCurveTo(mid.x, mid.y, p.x, p.y);
      ctx.stroke();

      const near = state.notes.some((n) => !n.hit && !n.missed && n.lane === i && Math.abs(n.t - t) < 0.16);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = state.laneHeld[i] || state.laneFlash[i] > 0.2 ? LANE_COLORS[i] : "rgba(12,11,9,.78)";
      ctx.fill();
      ctx.lineWidth = near ? 4 : 3;
      ctx.strokeStyle = LANE_COLORS[i];
      ctx.stroke();

      ctx.fillStyle = state.laneHeld[i] ? "#0c0b09" : "#f3ead4";
      ctx.font = "600 11px IBM Plex Mono, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(L.portrait ? LANE_MOVES[i] : LANE_KEYS[i], p.x, p.y + 0.5);
      if (!L.portrait) {
        ctx.fillStyle = "#b3a78c";
        ctx.font = "500 10px IBM Plex Mono, monospace";
        ctx.fillText(LANE_MOVES[i], p.x, p.y + p.r + 12);
      }
    }

    for (const n of state.notes) {
      if (n.hit || n.missed) continue;
      const dt = n.t - t;
      if (dt > APPROACH || dt < -0.12) continue;
      const progress = 1 - dt / APPROACH;
      const pt = notePoint(L, n.lane, Math.max(0, Math.min(1.05, progress)));
      const rad = L.portrait ? 13 : 15;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = n.skank ? "#f0b429" : LANE_COLORS[n.lane];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#0c0b09";
      ctx.stroke();
    }

    // Keep pad labels readable when a note lands on the pad.
    for (let i = 0; i < LANES; i++) {
      const p = pads[i];
      ctx.fillStyle = state.laneHeld[i] ? "#0c0b09" : "#f3ead4";
      ctx.font = "600 11px IBM Plex Mono, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(L.portrait ? LANE_MOVES[i] : LANE_KEYS[i], p.x, p.y + 0.5);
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
      ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const f of state.flashes) {
      f.life -= dt;
      ctx.globalAlpha = Math.max(0, f.life * 2.2);
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(f.x, f.y, 28 + (0.16 - f.life) * 80, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    state.particles = state.particles.filter((p) => p.life > 0);
    state.flashes = state.flashes.filter((f) => f.life > 0);
  }

  function updateReplay(dt) {
    if (state.mode !== "results" || state.replayDone) return;
    state.replayT += dt;
    const events = state.routine;
    if (!events.length) {
      state.replayDone = true;
      return;
    }
    const span = Math.max(0.001, events[events.length - 1].t - events[0].t);
    const replayLen = Math.min(8, Math.max(4.2, events.length * 0.11));
    const local = (state.replayT / replayLen) * span;
    const cursor = events[0].t + local;
    let current = events[0];
    for (const ev of events) {
      if (ev.t <= cursor) current = ev;
      else break;
    }
    if (current.result === "miss") {
      state.poseKind = "miss";
      state.poseLane = -1;
    } else {
      state.poseKind = "hit";
      state.poseLane = current.lane;
      state.poseUntil = performance.now() + 200;
    }
    if (state.replayT >= replayLen) {
      state.replayDone = true;
      state.poseKind = "idle";
      state.poseLane = -1;
      replayKicker.textContent = "Round complete";
    }
  }

  function checkAudioOutput() {
    if (state.outputChecked || state.mode !== "play" || !playAnchor || !audioCtx) return;
    const elapsed = audioCtx.currentTime - playAnchor.ctxTime;
    if (elapsed < 0.55) return;
    if (audioCtx.state !== "running") {
      state.outputChecked = true;
      showAudioError("Audio stopped. Tap Retry audio, then start again.");
      return;
    }
    if (state.muted) {
      state.outputChecked = true;
      return;
    }
    const rms = measureOutput();
    if (rms >= OUTPUT_FLOOR) {
      state.outputChecked = true;
      return;
    }
    // A single quiet slice is not enough to call the graph silent.
    if (elapsed < 1.15) return;
    state.outputChecked = true;
    showAudioError("The track loaded, but no sound is coming out. Retry audio.");
  }

  function tick(ts) {
    const dt = Math.min(0.05, (ts - (state.lastTs || ts)) / 1000);
    state.lastTs = ts;
    if (state.mode === "title") state.titleTime += dt;
    updateReplay(dt);

    const L = layout();
    const t = songTime();
    drawBackground(L, t);
    drawStage(L, t);
    drawZion(L, t);
    drawParticles(dt);

    for (let i = 0; i < LANES; i++) {
      state.laneFlash[i] = Math.max(0, state.laneFlash[i] - dt * 4);
    }

    if (state.mode === "play") {
      const nowAudio = songTime();
      for (const n of state.notes) {
        if (!n.hit && !n.missed && nowAudio - n.t > WINDOWS.good) missNote(n);
      }
      if (nowAudio >= ROUND_END - 0.02) finishRound();
      checkAudioOutput();
    }

    if (performance.now() > state.judgeUntil) judgmentEl.hidden = true;
    requestAnimationFrame(tick);
  }

  function laneFromPoint(clientX, clientY) {
    const L = layout();
    if (state.mode !== "play") return -1;
    let best = -1;
    let bestD = 1e9;
    for (let i = 0; i < LANES; i++) {
      const p = L.pads[i];
      const d = Math.hypot(clientX - p.x, clientY - p.y);
      const reach = Math.max(p.r + 28, L.portrait ? 52 : 46);
      if (d < reach && d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) return best;
    // Lower band is four wide tap zones so thumbs do not need the pad itself.
    const bandTop = L.pads[0].y - (L.portrait ? 90 : 70);
    if (clientY >= bandTop) {
      const left = L.pads[0].x - 40;
      const right = L.pads[3].x + 40;
      if (clientX >= left && clientX <= right) {
        const span = (right - left) / LANES;
        return Math.max(0, Math.min(LANES - 1, Math.floor((clientX - left) / span)));
      }
      if (L.portrait) return Math.max(0, Math.min(LANES - 1, Math.floor(clientX / (L.w / LANES))));
    }
    return -1;
  }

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
  downloadBtn.addEventListener("click", downloadScoreCard);

  window.addEventListener("resize", resize);
  resize();
  resetRound();
  refreshStartButton();
  loadSprites();
  loadAudio();
  requestAnimationFrame(tick);

  window.SkankRhythm = {
    BPM,
    BEAT,
    ROUND_START,
    ROUND_END,
    ROUND_LEN,
    chart: () => state.notes.map((n) => ({ t: n.t, lane: n.lane, skank: !!n.skank })),
    state,
    startGame,
    finishRound,
    accuracy,
    songTime,
    layout,
    audioDebug: () => ({
      ready: state.audioReady,
      failed: state.audioFailed,
      duration: audioBuffer ? audioBuffer.duration : 0,
      ctxState: audioCtx ? audioCtx.state : "none",
      rms: measureOutput(),
      songTime: songTime(),
      muted: state.muted,
      graph: !!(audioCtx && masterGain && analyser),
    }),
  };
})();
