/* ============================================================================
   can_context  ×  p5.js  —  TEST RUN
   ----------------------------------------------------------------------------
   Listens to the microphone, runs the Edge Impulse model (model_1.zip) on the
   last 2 seconds of audio, and draws a grid of dots:
     • colour     = which label was recognised
     • intensity  = how confident the model is (brightness + dot size)

   Model 1 labels (CONTEXT, drawing only):  asking · final · inline · noise · standalone
   Model 2 labels (FORM, Arduino only):      standalone · double · particle · noise
   Model 2 and the Arduino link are in the last section of this file.

   HOW TO RUN (mic + wasm need a local server, double-clicking index.html
   will NOT work):
       cd into this folder, then:   python3 -m http.server 8082   (or VS Code: right-click index.html → "Open with Live Server")
       then open  http://localhost:8082  and click the canvas to start the mic.

   TEST KEYS (no mic needed):
       hold 1–5  → fake that label, confidence = mouse X position
       D         → show / hide the debug read-out
       G         → switch between the live spectrogram dots and the plain dot grid
       H         → spectrogram: freeze each captured word on / off

   Search this file for  ">>> ELEVATE"  to find every spot that is meant to be
   expanded later in the project (they are numbered 1–8).
   ========================================================================== */


// ----------------------------------------------------------------------------
// SETTINGS
// ----------------------------------------------------------------------------

// >>> ELEVATE 1 — PER-LABEL LOOK
// One entry per label. Right now each label only has a colour. Later, add
// whatever each label needs (shape, speed, image, sound, a whole draw function
// — see ELEVATE 5) and read it inside the visual functions further down.
const LABEL_STYLES = {
  asking:     { colour: [255, 196,  60] },   // amber
  final:      { colour: [255,  84, 104] },   // red-pink
  inline:     { colour: [ 70, 200, 255] },   // cyan
  standalone: { colour: [150, 255, 130] },   // green
  noise:      { colour: [110, 110, 120] },   // grey  (background / nothing said)
};
const FALLBACK_STYLE = { colour: [255, 255, 255] };   // used if a label is missing above

const CONFIG = {
  // >>> ELEVATE 2 — DETECTION TUNING
  // threshold:      minimum confidence (0–1) before a label counts as recognised.
  //                 null = use the threshold saved in the Edge Impulse model (0.6).
  // classifyEveryMs: how often the model runs. Lower = more responsive, more CPU.
  // showNoise:      false = draw nothing when the winning label is "noise".
  threshold: null,
  classifyEveryMs: 100,
  showNoise: true,

  // Dot grid
  dotSpacing: 38,        // px between dots
  dotMinSize: 4,         // dot diameter at the threshold
  dotMaxSize: 22,        // dot diameter at 100 % confidence
  minAlpha: 40,          // dot opacity at the threshold
  maxAlpha: 255,         // dot opacity at 100 % confidence

  // >>> ELEVATE 3 — TRANSITIONS
  // 0–1, how fast the visuals follow the model. Small = slow soft fades,
  // 1 = instant snap. Replace the lerp in updateVisualState() with proper
  // easing / per-label enter & exit animations later.
  smoothing: 0.10,

  // Which visual is drawn: 'spectrogram' = live spectrogram dots (see the
  // LIVE SPECTROGRAM DOTS section), 'grid' = the plain dot grid. Key G switches.
  visualMode: 'spectrogram',

  background: [11, 11, 13],
  showDebug: true,
};


// ----------------------------------------------------------------------------
// STATE
// ----------------------------------------------------------------------------

let classifier;                 // Edge Impulse classifier
let modelReady = false;
let modelError = null;
let modelLabels = [];
let sampleRate = 16000;         // read from the model in setup
let windowSamples = 32000;      // 2 s of audio, read from the model in setup
let threshold = 0.7;

let micStarted = false;
let micError = null;
let audioBuffer;                // rolling Float32Array holding the last 2 s of audio
let samplesHeard = 0;

// What the model last said (updated every classifyEveryMs)
let detection = {
  label: null,                  // winning label, or null if nothing passed the threshold
  confidence: 0,                // 0–1 confidence of the winning label
  all: [],                      // every label with its score: [{ label, value }, ...]
};

// What is currently on screen (eases towards `detection`)
let visual = {
  label: null,
  intensity: 0,                 // 0–1, eased
};

let fakeKeyIndex = -1;          // test mode: which number key is held


// ----------------------------------------------------------------------------
// p5 SETUP / DRAW
// ----------------------------------------------------------------------------

function setup() {
  createCanvas(windowWidth, windowHeight);
  noStroke();
  textFont('monospace');
  loadSoundModel();
  loadModel2();          // Model 2 (form) – see the last section of this file
  setupPanel();          // Connect Arduino button
}

function draw() {
  background(...CONFIG.background);

  applyFakeDetection();
  updateVisualState();

  // >>> ELEVATE 4 — LAYERS
  // Only one thing is drawn right now. Add background layers, trails
  // (swap background() for a translucent rect), post effects etc. around here.
  updateSpectrogram();
  if (CONFIG.visualMode === 'spectrogram') drawSpectrogramDots(visual.label, visual.intensity);
  else drawVisualFor(visual.label, visual.intensity);

  if (CONFIG.showDebug) drawDebug();
  if (!micStarted) drawStartPrompt();
  updatePanel();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}


// ----------------------------------------------------------------------------
// VISUALS
// ----------------------------------------------------------------------------

// >>> ELEVATE 5 — ONE VISUAL PER LABEL
// This is the switchboard. At the moment every label goes to the same dot grid
// with a different colour. When you design the real visuals, write one function
// per label and route them here, e.g.
//
//   const VISUALS = { asking: drawAsking, final: drawFinal, ... };
//   (VISUALS[label] || drawDotGrid)(label, intensity, style);
//
function drawVisualFor(label, intensity) {
  if (!label || intensity < 0.005) return;
  if (label === 'noise' && !CONFIG.showNoise) return;

  const style = LABEL_STYLES[label] || FALLBACK_STYLE;
  drawDotGrid(label, intensity, style);
}

// The test visual: an even grid of dots.
//   intensity 0 → faint small dots,  intensity 1 → bright big dots
function drawDotGrid(label, intensity, style) {
  // >>> ELEVATE 6 — CONFIDENCE MAPPING
  // Confidence currently drives opacity and size only. Other things it could
  // drive: number of dots, jitter, speed, blur, colour shift, spacing...
  const alpha = lerp(CONFIG.minAlpha, CONFIG.maxAlpha, intensity);
  const size  = lerp(CONFIG.dotMinSize, CONFIG.dotMaxSize, intensity);

  const [r, g, b] = style.colour;
  fill(r, g, b, alpha);

  const step = CONFIG.dotSpacing;
  const cols = floor(width / step);
  const rows = floor(height / step);
  const offsetX = (width  - (cols - 1) * step) / 2;   // centre the grid
  const offsetY = (height - (rows - 1) * step) / 2;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = offsetX + col * step;
      const y = offsetY + row * step;

      // >>> ELEVATE 7 — PER-DOT BEHAVIOUR
      // Every dot is identical. Use col / row / frameCount / noise(x, y, t)
      // here to give dots their own size, offset, colour or motion
      // (waves, ripples from the centre, flow fields, text masks...).
      circle(x, y, size);
    }
  }
}

// Eases what is on screen towards what the model last reported.
function updateVisualState() {
  const active = detection.label !== null;

  // Switch colour straight away when a new label is recognised
  if (active) visual.label = detection.label;

  // Map confidence (threshold → 1) onto intensity (0 → 1)
  const target = active
    ? constrain(map(detection.confidence, threshold, 1, 0, 1), 0, 1)
    : 0;

  visual.intensity = lerp(visual.intensity, target, CONFIG.smoothing);
}


// ----------------------------------------------------------------------------
// MODEL
// ----------------------------------------------------------------------------

async function loadSoundModel() {
  try {
    classifier = new EdgeImpulseClassifier();
    await initEdgeImpulse();

    const props = classifier.getProperties();
    sampleRate    = props.frequency;                    // 16000
    windowSamples = props.input_features_count;         // 32000 (2 s)
    threshold     = CONFIG.threshold ?? props.classification_threshold;
    audioBuffer   = new Float32Array(windowSamples);

    modelLabels = Array.from(props.labels);             // asking, final, inline, noise, standalone

    modelReady = true;
    console.log('Model ready:', classifier.getProjectInfo(), modelLabels);
  } catch (err) {
    modelError = String(err.message || err);
    console.error(err);
  }
}

// Waits for the wasm to finish loading, whether or not it already has.
function initEdgeImpulse() {
  return new Promise((resolve, reject) => {
    const finish = () => {
      classifierInitialized = true;
      const ret = Module.init();
      if (typeof ret === 'number' && ret !== 0) return reject('init() failed with code ' + ret);
      resolve();
    };
    if (classifierInitialized) finish();
    else Module.onRuntimeInitialized = finish;
  });
}

function runModel() {
  if (!modelReady || fakeKeyIndex >= 0) return;
  if (samplesHeard < windowSamples) return;             // wait for a full 2 s of audio first

  // Edge Impulse expects 16-bit sample values, the browser gives -1..1
  const input = new Float32Array(windowSamples);
  for (let i = 0; i < windowSamples; i++) input[i] = audioBuffer[i] * 32767;

  let result;
  try {
    result = classifier.classify(input);
  } catch (err) {
    console.error(err);
    return;
  }

  // >>> ELEVATE 8 — WHAT COUNTS AS A DETECTION
  // Currently: the single highest-scoring label, if it passes the threshold.
  // Later ideas: average the last few results to stop flicker, fire a one-off
  // "event" when a label first appears (onLabelStart / onLabelEnd), blend the
  // top two labels, or keep a history of labels to draw a timeline.
  const best = result.results.reduce((a, b) => (b.value > a.value ? b : a));

  detection.all = result.results;
  detection.label = best.value >= threshold ? best.label : null;
  detection.confidence = best.value;

  // ---- Model 1's result is kept on its own (drawing only); Model 2 gets the SAME samples ----
  model1Result = { label: best.label, confidence: best.value };
  runModel2(input);
  afterBothModels();
}


// ----------------------------------------------------------------------------
// MICROPHONE  (keeps `audioBuffer` filled with the most recent 2 s at 16 kHz)
// ----------------------------------------------------------------------------

async function startMic() {
  if (micStarted || !modelReady) return;
  micStarted = true;
  micError = null;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let ctx;
    try { ctx = new AudioCtx({ sampleRate }); }         // ask the browser for 16 kHz
    catch (e) { ctx = new AudioCtx(); }                 // otherwise resample below

    const source = ctx.createMediaStreamSource(stream);
    setupSpectrogram(ctx, source);                      // live spectrogram dots listen to the same mic
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;                                // don't play the mic back out

    const ratio = ctx.sampleRate / sampleRate;          // 1 when the context is 16 kHz
    processor.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      const chunk = ratio === 1 ? input : resample(input, ratio);
      pushAudio(chunk);
    };

    source.connect(processor);
    processor.connect(mute);
    mute.connect(ctx.destination);

    setInterval(runModel, CONFIG.classifyEveryMs);
  } catch (err) {
    micStarted = false;
    micError = String(err.message || err);
    console.error(err);
  }
}

function pushAudio(chunk) {
  const n = min(chunk.length, windowSamples);
  audioBuffer.copyWithin(0, n);                               // slide old audio left
  audioBuffer.set(chunk.subarray(chunk.length - n), windowSamples - n);
  samplesHeard += n;
}

function resample(input, ratio) {
  const out = new Float32Array(floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const i0 = floor(pos);
    const i1 = min(i0 + 1, input.length - 1);
    out[i] = lerp(input[i0], input[i1], pos - i0);
  }
  return out;
}


// ----------------------------------------------------------------------------
// INPUT + TEST MODE
// ----------------------------------------------------------------------------

function mousePressed(event) {
  if (event && event.target.closest && event.target.closest('#panel')) return;   // panel clicks are not "start mic"
  startMic();
}

function keyPressed() {
  if (key === 'd' || key === 'D') CONFIG.showDebug = !CONFIG.showDebug;
  if (key === 'g' || key === 'G') CONFIG.visualMode = CONFIG.visualMode === 'spectrogram' ? 'grid' : 'spectrogram';
  if (key === 'h' || key === 'H') SPECTRO.freezeOn = !SPECTRO.freezeOn;

  const n = int(key);
  if (n >= 1 && n <= modelLabels.length) fakeKeyIndex = n - 1;
}

function keyReleased() {
  if (fakeKeyIndex >= 0) {
    fakeKeyIndex = -1;
    detection = { label: null, confidence: 0, all: [] };
  }
}

// While a number key is held, pretend the model heard that label.
function applyFakeDetection() {
  if (fakeKeyIndex < 0) return;
  const label = modelLabels[fakeKeyIndex];
  const confidence = constrain(mouseX / width, 0, 1);
  detection.all = modelLabels.map((l) => ({ label: l, value: l === label ? confidence : 0 }));
  detection.label = confidence >= threshold ? label : null;
  detection.confidence = confidence;
}


// ----------------------------------------------------------------------------
// ON-SCREEN TEXT (debug read-out + start prompt) — press D to hide
// ----------------------------------------------------------------------------

function drawDebug() {
  const pad = 16, barW = 160, rowH = 20;
  const rows = modelLabels.length;
  const panelH = rows * rowH + 58;

  fill(0, 170);
  rect(pad, height - panelH - pad, 330, panelH, 6);

  textSize(12);
  textAlign(LEFT, CENTER);
  let y = height - panelH - pad + 16;

  fill(255);
  let status = 'loading model…';
  if (modelError) status = 'model error: ' + modelError;
  else if (micError) status = 'mic error: ' + micError;
  else if (fakeKeyIndex >= 0) status = 'TEST MODE (mouse X = confidence)';
  else if (modelReady && !micStarted) status = 'model ready – click to start mic';
  else if (micStarted && samplesHeard < windowSamples) status = 'listening… filling 2 s buffer';
  else if (micStarted) status = 'listening';
  text(status, pad + 12, y);
  y += rowH;

  fill(170);
  const shown = detection.label
    ? detection.label + '  ' + nf(detection.confidence * 100, 1, 0) + '%'
    : '—  (below ' + nf(threshold * 100, 1, 0) + '% threshold)';
  text('recognised: ' + shown, pad + 12, y);
  y += rowH + 4;

  for (const label of modelLabels) {
    const score = (detection.all.find((r) => r.label === label) || { value: 0 }).value;
    const [r, g, b] = (LABEL_STYLES[label] || FALLBACK_STYLE).colour;

    fill(200);
    text(label, pad + 12, y);
    fill(255, 30);
    rect(pad + 100, y - 5, barW, 10, 3);
    fill(r, g, b);
    rect(pad + 100, y - 5, barW * score, 10, 3);
    fill(200);
    text(nf(score * 100, 1, 0) + '%', pad + 100 + barW + 10, y);
    y += rowH;
  }

  // threshold marker on the bars
  stroke(255, 120);
  const tx = pad + 100 + barW * threshold;
  line(tx, y - rows * rowH - 8, tx, y - rowH + 8);
  noStroke();
}

function drawStartPrompt() {
  fill(255, 220);
  textAlign(CENTER, CENTER);
  textSize(18);
  let msg = 'loading model…';
  if (modelError) msg = 'could not load the model – see console';
  else if (modelReady) msg = 'click anywhere to start the microphone';
  text(msg, width / 2, height / 2 - 14);

  textSize(12);
  fill(255, 120);
  if (modelReady) text('or hold 1–' + modelLabels.length + ' to fake a label  ·  D toggles debug', width / 2, height / 2 + 16);
  if (micError) { fill(255, 120, 120); text('mic error: ' + micError, width / 2, height / 2 + 40); }
}


// ============================================================================
// MODEL 2 (FORM)  +  ARDUINO LINK
// ----------------------------------------------------------------------------
// Two models, two meanings, two variables:
//   model1Result = CONTEXT (asking / final / inline / standalone / noise) → DRAWING ONLY
//   model2Result = FORM    (standalone / double / particle / noise)       → ARDUINO ONLY
// Both models have a label called "standalone" and one called "noise". They are
// never mixed: only model2Result is ever handed to sendFormToArduino().
//
// Audio comes from the microphone only (play your clips out loud from the laptop).
// ============================================================================

// Model 2 form → the one character the Arduino understands
const MODEL2_FORM_TO_LETTER = { standalone: 's', double: 'd', particle: 'p' };
const MODEL2_MIN_CONFIDENCE = 0.45;      // below this (or "noise") = no form

const LINK = {
  baudRate: 9600,
  unoResetMs: 2000,         // the Uno resets when the port opens: stay silent this long
  quietResults: 5,          // this many empty results in a row = the word has ended
  weakFormFloor: 0.2,       // if Model 1 drew a word but Model 2 never passed its threshold,
                            // send Model 2's strongest form anyway when it reached this much.
                            // null = switch this off (strict: threshold only)
  maxEpisodeMs: 4000,       // never wait longer than this before sending
  logEveryResult: true,    // false = log results only when they change
};

let model1Result = { label: null, confidence: 0 };   // Model 1 top label – CONTEXT – drawing only
let model2Result = { label: null, confidence: 0 };   // Model 2 result – FORM – Arduino only
let model2StrongestForm = { label: null, confidence: 0 };   // Model 2's best NON-noise label, however weak

let model2 = null;            // Model 2's classifier, living inside the hidden iframe
let model2Ready = false;
let model2Error = null;
let model2WindowSamples = 0;

let episode = null;           // one word heard by the mic: { startedAt, quiet, best }
let lastLogKey = '';

const serial = { port: null, writer: null, readyAt: 0, error: null, lastText: '—' };


// ---- Model 2 loading (hidden iframe, see model2/frame.html) -----------------

async function loadModel2() {
  try {
    const frame = document.getElementById('model2');
    if (!(frame.contentWindow && frame.contentWindow.eiReady)) {
      await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
    }
    await frame.contentWindow.eiReady;
    model2 = frame.contentWindow.eiClassifier;

    const props = model2.getProperties();
    model2WindowSamples = props.input_features_count;
    model2Ready = true;
    console.log('[M2] Model 2 (form) ready:', model2.getProjectInfo(), Array.from(props.labels));
  } catch (err) {
    model2Error = String(err.message || err);
    console.error('[M2] could not load Model 2:', err);
  }
}

// Same samples, same window, same scaling as Model 1 just received.
function runModel2(input) {
  model2Result = { label: null, confidence: 0 };
  model2StrongestForm = { label: null, confidence: 0 };
  if (!model2Ready) return;
  if (input.length !== model2WindowSamples) {
    console.error('[M2] Model 2 expects ' + model2WindowSamples + ' samples but Model 1 uses ' + input.length);
    return;
  }
  try {
    const result = model2.classify(input);
    const top = result.results.reduce((a, b) => (b.value > a.value ? b : a));

    // Strongest of Model 2's real forms (standalone / double / particle), ignoring "noise"
    const forms = result.results.filter((r) => MODEL2_FORM_TO_LETTER[r.label]);
    const form = forms.reduce((a, b) => (b.value > a.value ? b : a));
    model2StrongestForm = { label: form.label, confidence: form.value };

    // A form that passes the threshold wins even when "noise" scores higher;
    // otherwise the result is simply Model 2's top label.
    const chosen = form.value >= MODEL2_MIN_CONFIDENCE ? form : top;
    model2Result = { label: chosen.label, confidence: chosen.value };
  } catch (err) {
    console.error('[M2]', err);
  }
}

// The FORM in a Model 2 result, or null for "no form" (noise / unsure / unknown label).
function model2FormOf(m2, minConfidence = MODEL2_MIN_CONFIDENCE) {
  if (!m2 || !m2.label || m2.label === 'noise') return null;
  if (m2.confidence < minConfidence) return null;
  return MODEL2_FORM_TO_LETTER[m2.label] ? m2.label : null;
}

function pct(value) {
  return Math.round(value * 100) + '%';
}


// ---- After every classification ---------------------------------------------

function afterBothModels() {
  const form = model2FormOf(model2Result);
  const logKey = detection.label + '|' + form;

  if (LINK.logEveryResult || logKey !== lastLogKey) {
    console.log('[M1] Model 1 CONTEXT = "' + model1Result.label + '" ' + pct(model1Result.confidence) +
      (detection.label ? '' : ' (below threshold, not drawn)') + ' → drawing only');
    console.log('[M2] Model 2 FORM = "' + model2Result.label + '" ' + pct(model2Result.confidence) +
      (form ? " → letter '" + MODEL2_FORM_TO_LETTER[form] + "' when the drawing finishes"
            : ' → no form (strongest form: "' + model2StrongestForm.label + '" ' + pct(model2StrongestForm.confidence) + ')'));
  }
  lastLogKey = logKey;

  trackEpisode(form);
}

// A "word" starts when Model 1 draws a context (or Model 2 hears a form) and has
// finished once both are quiet again. Model 1 only decides the TIMING here;
// the form that gets sent comes from Model 2 alone.
function trackEpisode(form) {
  const drawingWord = detection.label !== null && detection.label !== 'noise';

  if (drawingWord || form) {
    if (!episode) episode = { startedAt: millis(), quiet: 0, best: null, weak: null };
    episode.quiet = 0;
    // While Model 1 is drawing a word, also remember Model 2's strongest form below the threshold
    if (drawingWord && model2StrongestForm.label && (!episode.weak || model2StrongestForm.confidence > episode.weak.confidence)) {
      episode.weak = { ...model2StrongestForm };
    }
    if (form && (!episode.best || model2Result.confidence > episode.best.confidence)) {
      episode.best = { ...model2Result };                 // strongest Model 2 result of this word
    }
    if (millis() - episode.startedAt > LINK.maxEpisodeMs) endEpisode();
  } else if (episode && ++episode.quiet >= LINK.quietResults) {
    endEpisode();
  }
}

// The drawing for this word has finished → send Model 2's letter.
function endEpisode() {
  const { best, weak } = episode;
  episode = null;

  if (best) return sendFormToArduino(best);

  // Model 2 never passed its threshold. If Model 1 drew a word during this episode,
  // Model 2's strongest form is still the best guess of WHICH form it was.
  if (weak && LINK.weakFormFloor !== null && weak.confidence >= LINK.weakFormFloor) {
    return sendFormToArduino(weak, LINK.weakFormFloor);
  }
  sendFormToArduino(weak || { label: null, confidence: 0 });
}


// ---- Arduino (Web Serial – Chrome / Edge) -------------------------------------

async function connectArduino() {
  if (!('serial' in navigator)) {
    serial.error = 'Web Serial not available – use Chrome or Edge';
    return;
  }
  if (serial.writer) return;
  try {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: LINK.baudRate });
    serial.port = port;
    serial.writer = port.writable.getWriter();              // kept open
    serial.readyAt = performance.now() + LINK.unoResetMs;
    serial.error = null;
    console.log('[SERIAL] connected at ' + LINK.baudRate + ' baud – silent for ' + LINK.unoResetMs + ' ms while the Uno resets');
  } catch (err) {
    serial.error = String(err.message || err);
    console.warn('[SERIAL] could not connect:', err);
  }
}

function serialLost(reason) {
  serial.port = null;
  serial.writer = null;
  serial.error = reason;
  console.warn('[SERIAL] ' + reason);
}

function serialStateText() {
  if (!serial.writer) return 'not connected' + (serial.error ? ' (' + serial.error + ')' : '');
  if (performance.now() < serial.readyAt) return 'connected – waiting for the Uno to reset';
  return 'connected – ready';
}

// >>> THIS IS WHERE THE LETTER IS SENT TO THE ARDUINO <<<
// The ONLY way a letter reaches the Uno. It takes a Model 2 result (FORM)
// and nothing else – Model 1's context labels never come through here.
function sendFormToArduino(m2, minConfidence = MODEL2_MIN_CONFIDENCE) {
  const form = model2FormOf(m2, minConfidence);
  const weak = form && m2.confidence < MODEL2_MIN_CONFIDENCE;

  if (!form) {
    console.log('[SERIAL] nothing sent – Model 2 found no form' + (m2.label ? ' ("' + m2.label + '" ' + pct(m2.confidence) + ')' : ''));
    return;
  }

  const letter = MODEL2_FORM_TO_LETTER[form];               // 's', 'd' or 'p'
  const origin = 'Model 2 FORM "' + form + '" ' + pct(m2.confidence) + (weak ? ' (weak guess, below threshold)' : '');

  if (!serial.writer) {
    console.log("[SERIAL] NOT sent '" + letter + "' ← " + origin + ' – Arduino not connected');
    return;
  }
  if (performance.now() < serial.readyAt) {
    console.log("[SERIAL] NOT sent '" + letter + "' ← " + origin + ' – Uno still resetting');
    return;
  }

  // The one character goes down the USB cable here:
  serial.writer.write(new TextEncoder().encode(letter)).catch((err) => serialLost('write failed: ' + (err.message || err)));
  serial.lastText = "'" + letter + "' (" + form + ', Model 2 ' + pct(m2.confidence) + (weak ? ', weak guess' : '') + ')';
  console.log("[SERIAL] sent '" + letter + "' ← " + origin);
}


// ---- Panel (the HTML box in the top right corner) -----------------------------

function setupPanel() {
  document.getElementById('connect-arduino').addEventListener('click', connectArduino);

  if ('serial' in navigator) {
    navigator.serial.addEventListener('disconnect', (e) => {
      if (e.target === serial.port) serialLost('Arduino unplugged');
    });
  }
}

function updatePanel() {
  let m2Text = 'loading…';
  if (model2Error) m2Text = 'error: ' + model2Error;
  else if (model2Ready && !model2Result.label) m2Text = 'ready';
  else if (model2Ready) {
    const form = model2FormOf(model2Result);
    m2Text = model2Result.label + ' ' + pct(model2Result.confidence) + (form ? " → '" + MODEL2_FORM_TO_LETTER[form] + "'" : ' → no form');
  }

  setPanelText('serial-state', serialStateText());
  setPanelText('serial-last', serial.lastText);
  setPanelText('model2-state', m2Text);
}

function setPanelText(id, value) {
  const el = document.getElementById(id);
  if (el.textContent !== value) el.textContent = value;
}


// ============================================================================
// LIVE SPECTROGRAM DOTS   (from p5_spectrogram_test, without axes or labels)
// ----------------------------------------------------------------------------
// The microphone drawn as a grid of dots laid out like the Praat spectrogram:
//     left → right   time, the last 0.68 s (newest sound on the right)
//     bottom → top   frequency, 0 – 5000 Hz
//     dot size + brightness = energy at that time and frequency
// The picture is a 2D array: spectroHistory[column][row].
// When a word is heard it is captured and frozen for 2 s (key H switches this).
// The dots take the colour of the label Model 1 recognised (grey until then).
// ============================================================================

const SPECTRO = {
  maxFreq: 5000,        // top of the frequency range (Hz)
  rows: 50,             // frequency bands (5000 / 50 = 100 Hz each)
  cols: 41,             // moments in time (0.68 s at 60 frames per second)

  quiet: 100,           // energy (0–255) drawn as nothing: raise to hide room noise
  loud: 215,            // energy (0–255) drawn as the biggest, brightest dot

  triggerLevel: 0.03,   // mic loudness (0–1) that counts as "a word started"
  preRoll: 10,          // columns kept from BEFORE the word (≈ 0.17 s)
  holdMs: 2000,         // how long a captured word stays frozen
  freezeOn: true,
};

let spectroCtx = null, spectroAnalyser = null;
let spectroBins, spectroWave;       // arrays the analyser fills in every frame
let spectroHistory = [];            // spectroHistory[col][row] = 0–1, live scrolling picture
let spectroHeld = null;             // frozen copy of the last captured word
let spectroHoldUntil = 0;
let spectroColumnsLeft = 0;         // columns still to record before the word is frozen

// Called once from startMic(): attach an analyser to the same microphone.
function setupSpectrogram(ctx, source) {
  spectroCtx = ctx;
  spectroAnalyser = ctx.createAnalyser();
  // about 40 ms of sound per reading, whatever the sample rate (512 at 16 kHz, 2048 at 48 kHz)
  spectroAnalyser.fftSize = 2 ** Math.round(Math.log2(ctx.sampleRate * 0.04));
  spectroAnalyser.smoothingTimeConstant = 0.3;
  source.connect(spectroAnalyser);

  spectroBins = new Uint8Array(spectroAnalyser.frequencyBinCount);
  spectroWave = new Uint8Array(spectroAnalyser.fftSize);

  spectroHistory = [];
  for (let col = 0; col < SPECTRO.cols; col++) spectroHistory.push(new Array(SPECTRO.rows).fill(0));
}

// Every frame: add the newest moment on the right, drop the oldest, handle freezing.
function updateSpectrogram() {
  if (!spectroAnalyser) return;

  spectroHistory.push(readSpectroColumn());
  spectroHistory.shift();

  if (!SPECTRO.freezeOn) { spectroHeld = null; spectroColumnsLeft = 0; return; }

  if (spectroColumnsLeft > 0) {
    spectroColumnsLeft--;
    if (spectroColumnsLeft === 0) {
      spectroHeld = spectroHistory.map((column) => column.slice());   // copy the whole 2D array
      spectroHoldUntil = millis() + SPECTRO.holdMs;
    }
  } else if (millis() > spectroHoldUntil && readSpectroLevel() > SPECTRO.triggerLevel) {
    spectroHeld = null;
    spectroColumnsLeft = SPECTRO.cols - SPECTRO.preRoll;              // word started: record the rest
  }
}

// One moment in time: an array of rows (0–1), low frequencies first.
function readSpectroColumn() {
  spectroAnalyser.getByteFrequencyData(spectroBins);                  // 0–255 per bin
  const hzPerBin = spectroCtx.sampleRate / spectroAnalyser.fftSize;
  const bandHz = SPECTRO.maxFreq / SPECTRO.rows;
  const column = [];

  for (let row = 0; row < SPECTRO.rows; row++) {
    const firstBin = floor((row * bandHz) / hzPerBin);
    const lastBin = max(firstBin + 1, floor(((row + 1) * bandHz) / hzPerBin));
    let total = 0;
    for (let bin = firstBin; bin < lastBin; bin++) total += spectroBins[bin];
    const energy = total / (lastBin - firstBin);

    column.push(constrain(map(energy, SPECTRO.quiet, SPECTRO.loud, 0, 1), 0, 1));
  }
  return column;
}

// Overall loudness of the mic right now, 0–1
function readSpectroLevel() {
  spectroAnalyser.getByteTimeDomainData(spectroWave);                 // 0–255, silence = 128
  let total = 0;
  for (let i = 0; i < spectroWave.length; i++) {
    const sample = (spectroWave[i] - 128) / 128;
    total += sample * sample;
  }
  return sqrt(total / spectroWave.length);
}

// Draw the spectrogram as dots filling the canvas.
//   label / intensity come from Model 1 (the same values the dot grid uses):
//   the dots fade from grey towards the label's colour as confidence rises.
function drawSpectrogramDots(label, intensity) {
  if (!spectroAnalyser) return;

  const frozen = spectroHeld !== null && millis() < spectroHoldUntil;
  const grid = frozen ? spectroHeld : spectroHistory;

  const grey = LABEL_STYLES.noise.colour;
  const target = (label && LABEL_STYLES[label] ? LABEL_STYLES[label] : FALLBACK_STYLE).colour;
  const mix = label ? constrain(intensity * 1.5, 0, 1) : 0;
  const r = lerp(grey[0], target[0], mix);
  const g = lerp(grey[1], target[1], mix);
  const b = lerp(grey[2], target[2], mix);

  const cellW = width / SPECTRO.cols;
  const cellH = height / SPECTRO.rows;
  const maxDot = min(cellW, cellH) * 1.5;      // loud dots overlap a little, like bright bands

  noStroke();
  for (let col = 0; col < SPECTRO.cols; col++) {
    for (let row = 0; row < SPECTRO.rows; row++) {
      const value = grid[col][row];            // 0–1
      if (value < 0.03) continue;

      const x = (col + 0.5) * cellW;
      const y = height - (row + 0.5) * cellH;  // row 0 (lowest Hz) at the bottom

      fill(r, g, b, lerp(60, 255, value));     // louder = brighter
      circle(x, y, value * maxDot);
    }
  }
}
