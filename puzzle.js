const $ = id => document.getElementById(id);
const board = $("board");
const slots = $("slots");
const tray = $("tray");
const layer = $("motionLayer");
const difficulty = $("difficultySelect");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const compact = matchMedia("(max-width: 740px), (max-aspect-ratio: 3/4)");
const pictureSources = {
  photo: "assets/chloe-portrait.webp",
  illustration: "assets/chloe-cartoon.jpg",
};
const SVG_NS = "http://www.w3.org/2000/svg";

let cols = 5, rows = 5, page = 0, piecePaths = [];
let source = pictureSources.photo, uploadUrl, photoVersion = 0;
let matched = 0, moves = 0, startedAt = null, finishedAt = null;
let selected = null, drag = null, target = null, hintTimer = null;
let clipSerial = 0, audio, sound = false, assisted = false;
const flights = new Set();
try { sound = localStorage.getItem("chloe-sound") === "on"; } catch {}

function svgNode(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function shuffled(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Opposite edges use the same curve, traversed in reverse.
function edge(axis, column, row, reverse) {
  const horizontal = axis === "h";
  const isOutside = horizontal ? row === 0 || row === rows : column === 0 || column === cols;
  const seed = ((column + 15) * 73856093 ^ (row + 29) * 19349663 ^ (horizontal ? 65179 : 99137)) >>> 0;
  const depth = (seed & 1 ? 1 : -1) * (.78 + (seed % 17) / 100);
  const offset = ((seed >>> 7) % 9) - 4;
  const profile = [
    [14, 0, 29, 1, 39, 0],
    [45, -1, 39, 6, 38, 12],
    [37, 19, 43, 24, 50, 24],
    [57, 24, 63, 19, 62, 12],
    [61, 6, 55, -1, 61, 0],
    [71, 1, 86, 0, 100, 0],
  ];
  const point = (along, across) => {
    const t = along > 25 && along < 75 ? along + offset : along;
    return horizontal ? [column * 100 + t, row * 100 + across * depth]
      : [column * 100 + across * depth, row * 100 + t];
  };
  if (isOutside) return [{ end: point(reverse ? 0 : 100, 0) }];
  let from = point(0, 0);
  const segments = profile.map(([a, b, c, d, e, f]) => {
    const segment = { from, a: point(a, b), b: point(c, d), end: point(e, f) };
    from = segment.end;
    return segment;
  });
  return reverse ? segments.reverse().map(({ from: start, a, b }) => ({ a: b, b: a, end: start })) : segments;
}

function makePath(index) {
  const row = Math.floor(index / cols);
  const col = index % cols;
  const local = ([x, y]) => (x - col * 100).toFixed(2) + " " + (y - row * 100).toFixed(2);
  const outline = [
    ...edge("h", col, row, false), ...edge("v", col + 1, row, false),
    ...edge("h", col, row + 1, true), ...edge("v", col, row, true),
  ];
  return "M 0 0 " + outline.map(({ a, b, end }) => a
    ? "C " + local(a) + " " + local(b) + " " + local(end)
    : "L " + local(end)).join(" ") + " Z";
}

function artwork(index, guide = false) {
  const svg = svgNode("svg", { viewBox: "-25 -25 150 150", preserveAspectRatio: "none", "aria-hidden": "true" });
  const d = piecePaths[index];
  if (guide) {
    svg.append(svgNode("path", { d, class: "slot-guide" }));
    return svg;
  }
  const id = "chloe-clip-" + (++clipSerial);
  const clip = svgNode("clipPath", { id, clipPathUnits: "userSpaceOnUse" });
  clip.append(svgNode("path", { d }));
  const defs = svgNode("defs", {});
  defs.append(clip);
  svg.append(defs, svgNode("image", {
    href: source, x: -(index % cols) * 100, y: -Math.floor(index / cols) * 100,
    width: cols * 100, height: rows * 100, preserveAspectRatio: "none", "clip-path": "url(#" + id + ")",
  }), svgNode("path", { d, class: "piece-edge" }), svgNode("path", { d, class: "piece-shine" }));
  return svg;
}

function pageSize() { return compact.matches ? 4 : 12; }
function loosePieces() { return [...tray.querySelectorAll(".piece")]; }
function showTray() {
  const pieces = loosePieces();
  const pages = Math.max(1, Math.ceil(pieces.length / pageSize()));
  page = Math.min(page, pages - 1);
  const first = page * pageSize();
  pieces.forEach((piece, index) => { piece.hidden = index < first || index >= first + pageSize(); });
  $("trayCount").textContent = pieces.length + (pieces.length === 1 ? " piece left" : " pieces left");
  $("emptyTray").hidden = pieces.length > 0;
  $("pageText").textContent = pages > 1 ? (page + 1) + " / " + pages : "Page 1";
  $("previousPage").disabled = page === 0;
  $("nextPage").disabled = page === pages - 1;
  $("shuffleButton").disabled = pieces.length < 2;
}

function timeLabel() {
  const total = startedAt === null ? 0 : Math.max(0, Math.floor(((finishedAt ?? performance.now()) - startedAt) / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function renderScore() {
  $("timer").textContent = timeLabel();
  $("moveCount").textContent = String(moves);
  $("progressText").textContent = matched + " / " + piecePaths.length + " matched";
  $("progressBar").style.width = matched / piecePaths.length * 100 + "%";
}

function say(text) { $("status").textContent = text; }

function highlight(piece) {
  if (selected) {
    selected.classList.remove("selected");
    selected.setAttribute("aria-pressed", "false");
  }
  selected = piece;
  if (selected) {
    selected.classList.add("selected");
    selected.setAttribute("aria-pressed", "true");
  }
}

function note(won = false) {
  if (!sound) return;
  try {
    audio ||= new AudioContext();
    audio.resume().catch(() => {});
    const scale = won ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880];
    scale.forEach((hz, index) => {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const start = audio.currentTime + index * (won ? .085 : .045);
      tone.frequency.value = hz;
      tone.type = "sine";
      gain.gain.setValueAtTime(.001, start);
      gain.gain.exponentialRampToValueAtTime(.075, start + .02);
      gain.gain.exponentialRampToValueAtTime(.001, start + .22);
      tone.connect(gain).connect(audio.destination);
      tone.start(start);
      tone.stop(start + .24);
    });
  } catch {}
}

function finishPuzzle() {
  if (matched !== piecePaths.length || flights.size || finishedAt !== null) return;
  finishedAt = performance.now();
  board.classList.add("is-complete");
  $("winStats").textContent = (assisted ? "Solved with help" : timeLabel()) + " · " + moves + (moves === 1 ? " move" : " moves");
  $("winPanel").hidden = false;
  $("hintButton").disabled = $("solveButton").disabled = true;
  highlight(null);
  renderScore();
  say("Puzzle complete.");
  if (!reducedMotion.matches && !assisted) {
    for (let i = 0; i < 16; i++) {
      const petal = document.createElement("i");
      petal.style.setProperty("--x", 11 + i * 5.2 + "%");
      petal.style.setProperty("--color", ["#af633f", "#668a63", "#e5ae63", "#e6d6b7"][i % 4]);
      petal.style.setProperty("--drift", ((i % 3) - 1) * 25 + "px");
      petal.style.setProperty("--delay", i % 5 * 48 + "ms");
      $("celebration").append(petal);
      petal.addEventListener("animationend", () => petal.remove(), { once: true });
    }
  }
  note(true);
}

function transform(x, y, sx = 1, sy = sx) {
  return "translate3d(" + x + "px," + y + "px,0) scale(" + sx + "," + sy + ")";
}

function makeGhost(piece, rect) {
  const node = document.createElement("div");
  node.className = "ghost";
  node.style.width = rect.width + "px";
  node.style.height = rect.height + "px";
  node.style.transform = transform(rect.left, rect.top);
  node.append(artwork(Number(piece.dataset.index)));
  layer.append(node);
  piece.classList.add("lifted");
  return { node, width: rect.width, height: rect.height };
}

function settle(piece, ghost, destination, duration) {
  if (reducedMotion.matches || !duration) {
    ghost.node.remove();
    piece.classList.remove("lifted");
    finishPuzzle();
    return;
  }
  const end = transform(destination.left, destination.top, destination.width / ghost.width, destination.height / ghost.height);
  const animation = ghost.node.animate([
    { transform: ghost.node.style.transform }, { transform: end },
  ], { duration, easing: "cubic-bezier(.2,.72,.24,1)", fill: "forwards" });
  const flight = { ghost, animation, piece };
  flights.add(flight);
  animation.finished.then(() => {
    if (!flights.delete(flight)) return;
    ghost.node.remove();
    piece.classList.remove("lifted");
    finishPuzzle();
  }).catch(() => {});
}

function clearTarget() {
  if (target) target.classList.remove("target", "match");
  target = null;
}

function setTarget(slot, piece) {
  if (slot === target) return;
  clearTarget();
  if (!slot) return;
  target = slot;
  target.classList.add(slot.dataset.index === piece.dataset.index ? "match" : "target");
}

function putPiece(piece, slot, ghost = null) {
  if (piece.parentElement !== tray || !slot || finishedAt !== null) return;
  startedAt ??= performance.now();
  moves++;
  const first = piece.getBoundingClientRect();
  const movingPiece = ghost ?? makeGhost(piece, first);
  if (piece.dataset.index !== slot.dataset.index || slot.classList.contains("filled")) {
    if (!ghost && piece.hidden) movingPiece.node.remove();
    else settle(piece, movingPiece, first, 235);
    if (piece.hidden) piece.classList.remove("lifted");
    say("That piece fits another spot.");
    renderScore();
    return;
  }
  slot.append(piece);
  piece.hidden = false;
  piece.classList.add("correct");
  piece.setAttribute("tabindex", "-1");
  piece.setAttribute("aria-pressed", "false");
  slot.classList.add("filled");
  slot.classList.remove("hint");
  matched++;
  highlight(null);
  showTray();
  renderScore();
  say("Piece matched.");
  if (matched < piecePaths.length) note();
  settle(piece, movingPiece, slot.getBoundingClientRect(), 185);
}

function pointerDown(event) {
  const piece = event.target.closest(".piece");
  if (!piece || piece.parentElement !== tray || piece.classList.contains("lifted")
      || event.button !== 0 || !event.isPrimary || drag) return;
  const rect = piece.getBoundingClientRect();
  drag = {
    piece, rect, pointer: event.pointerId, x: event.clientX, y: event.clientY,
    startX: event.clientX, startY: event.clientY,
    grabX: (event.clientX - rect.left) / rect.width,
    grabY: (event.clientY - rect.top) / rect.height,
    scale: 1, frame: 0, ghost: null,
  };
  piece.setPointerCapture(event.pointerId);
}

function drawDrag(state, force = false) {
  const { piece, rect, ghost, x, y, grabX, grabY } = state;
  const surface = board.getBoundingClientRect();
  const unitX = surface.width / cols, unitY = surface.height / rows;
  const near = x >= surface.left - 12 && x < surface.right + 12 && y >= surface.top - 12 && y < surface.bottom + 12;
  const preferred = near ? unitX / rect.width : 1;
  state.scaleGoal = preferred;
  if (!force) state.scale += (preferred - state.scale) * .42;
  const width = rect.width * state.scale, height = rect.height * state.scale;
  let left = x - grabX * width, top = y - grabY * height;
  const centerX = left + width / 2, centerY = top + height / 2;
  const guess = (value, origin, unit, count) => Math.min(count - 1, Math.max(0, Math.floor((value - origin) / unit)));
  const col = guess(centerX, surface.left, unitX, cols);
  const row = guess(centerY, surface.top, unitY, rows);
  const magnetX = surface.left + (col + .5) * unitX;
  const magnetY = surface.top + (row + .5) * unitY;
  const distance = Math.hypot((centerX - magnetX) / unitX, (centerY - magnetY) / unitY);
  const slot = near && distance <= .73 ? slots.children[row * cols + col] : null;
  setTarget(slot, piece);
  if (slot?.dataset.index === piece.dataset.index) {
    const pull = .42 * Math.max(0, 1 - distance / .73);
    left += (magnetX - centerX) * pull;
    top += (magnetY - centerY) * pull;
  }
  ghost.node.style.transform = transform(left, top, state.scale);
  return slot;
}

window.addEventListener("pointermove", event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  if (!drag.ghost && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 5) return;
  if (!drag.ghost) {
    highlight(null);
    drag.ghost = makeGhost(drag.piece, drag.rect);
  }
  event.preventDefault();
  if (drag.frame) return;
  const state = drag;
  state.frame = requestAnimationFrame(function frame() {
    state.frame = 0;
    if (drag !== state) return;
    drawDrag(state);
    if (Math.abs(state.scale - state.scaleGoal) > .005) state.frame = requestAnimationFrame(frame);
  });
}, { passive: false });

function releaseDrag(event, cancel = false) {
  if (!drag || (event && drag.pointer !== event.pointerId)) return;
  const state = drag;
  drag = null;
  if (state.frame) cancelAnimationFrame(state.frame);
  if (state.piece.hasPointerCapture(state.pointer)) state.piece.releasePointerCapture(state.pointer);
  if (!state.ghost) return;
  if (event && !cancel) { state.x = event.clientX; state.y = event.clientY; }
  const slot = cancel ? null : drawDrag(state, true);
  clearTarget();
  state.piece.dataset.suppressTap = "yes";
  setTimeout(() => delete state.piece.dataset.suppressTap, 0);
  if (slot) putPiece(state.piece, slot, state.ghost);
  else settle(state.piece, state.ghost, state.piece.getBoundingClientRect(), 235);
}
window.addEventListener("pointerup", releaseDrag);
window.addEventListener("pointercancel", event => releaseDrag(event, true));
window.addEventListener("blur", () => releaseDrag(null, true));
window.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  releaseDrag(null, true);
  highlight(null);
});
// A short touch can follow a captured drag before the browser resumes
// dispatching compatibility clicks. Use the pointer gesture for puzzle taps.
const tapControl = element => element.closest(".piece, .slot, #previousPage, #nextPage");
let shortTap = null, touchClick = null;
window.addEventListener("pointerdown", event => {
  if (event.pointerType !== "touch" || !event.isPrimary) return;
  const control = tapControl(event.target);
  shortTap = control && !control.disabled
    ? { control, pointer: event.pointerId, x: event.clientX, y: event.clientY }
    : null;
}, true);
window.addEventListener("pointermove", event => {
  if (shortTap?.pointer === event.pointerId
      && Math.hypot(event.clientX - shortTap.x, event.clientY - shortTap.y) >= 5) shortTap = null;
});
window.addEventListener("pointercancel", () => { shortTap = null; });
window.addEventListener("pointerup", event => {
  const tap = shortTap;
  if (!tap || tap.pointer !== event.pointerId) return;
  shortTap = null;
  if (tapControl(event.target) !== tap.control ||
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) >= 5) return;
  touchClick = { control: tap.control, expires: performance.now() + 500 };
  tap.control.click();
});
window.addEventListener("click", event => {
  if (event.isTrusted && event.detail > 0 && touchClick?.expires > performance.now()
      && touchClick.control === tapControl(event.target)
      && event.pointerType !== "mouse") {
    touchClick = null;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

tray.addEventListener("pointerdown", pointerDown);
tray.addEventListener("click", event => {
  const piece = event.target.closest(".piece");
  if (!piece || piece.dataset.suppressTap || piece.classList.contains("lifted")) return;
  highlight(selected === piece ? null : piece);
  say(selected ? "Tap the spot that matches this piece." : "Choose a piece to place.");
});
slots.addEventListener("click", event => {
  const slot = event.target.closest(".slot");
  if (selected && slot) putPiece(selected, slot);
});
slots.addEventListener("keydown", event => {
  const slot = event.target.closest(".slot");
  if (!slot) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (selected) putPiece(selected, slot);
    return;
  }
  const movement = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[event.key];
  if (!movement) return;
  event.preventDefault();
  const index = Number(slot.dataset.index) + movement;
  if (index < 0 || index >= piecePaths.length) return;
  slot.tabIndex = -1;
  slots.children[index].tabIndex = 0;
  slots.children[index].focus();
});

function build(randomize = true) {
  if (drag) {
    const state = drag;
    drag = null;
    if (state.frame) cancelAnimationFrame(state.frame);
    if (state.piece.hasPointerCapture(state.pointer)) state.piece.releasePointerCapture(state.pointer);
  }
  for (const { animation } of flights) animation.cancel();
  flights.clear();
  layer.replaceChildren();
  clearTarget();
  highlight(null);
  clearTimeout(hintTimer);
  matched = moves = page = 0;
  startedAt = finishedAt = null;
  assisted = false;
  board.classList.remove("is-complete");
  board.classList.toggle("challenge", cols * rows > 25);
  $("winPanel").hidden = true;
  $("hintButton").disabled = $("solveButton").disabled = false;
  $("celebration").replaceChildren();
  slots.replaceChildren();
  loosePieces().forEach(piece => piece.remove());
  piecePaths = Array.from({ length: cols * rows }, (_, index) => makePath(index));

  const indexes = piecePaths.map((_, index) => index);
  for (const index of indexes) {
    const slot = document.createElement("div");
    slot.className = "slot";
    slot.dataset.index = index;
    slot.tabIndex = index === 0 ? 0 : -1;
    slot.setAttribute("role", "button");
    slot.setAttribute("aria-label", "Row " + (Math.floor(index / cols) + 1) + ", column " + (index % cols + 1));
    slot.append(artwork(index, true));
    slots.append(slot);
  }
  for (const index of randomize ? shuffled(indexes) : indexes) {
    const piece = document.createElement("button");
    piece.type = "button";
    piece.className = "piece";
    piece.dataset.index = index;
    piece.setAttribute("aria-label", "Puzzle piece " + (index + 1));
    piece.setAttribute("aria-pressed", "false");
    piece.append(artwork(index));
    tray.append(piece);
  }
  showTray();
  renderScore();
  say("Drag a piece or tap it, then tap its spot.");
}

function layoutRatio(ratio = Number(document.documentElement.style.getPropertyValue("--ratio")) || .75) {
  const vars = document.documentElement.style;
  vars.setProperty("--ratio", ratio);
  vars.setProperty("--piece-ratio", ratio * rows / cols);
  vars.setProperty("--cols", cols);
  vars.setProperty("--rows", rows);
}

async function choosePicture(url, isUpload = false) {
  const request = ++photoVersion;
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    if (isUpload) URL.revokeObjectURL(url);
    if (request === photoVersion) say("That image could not be opened. Try a different photo.");
    return;
  }
  if (request !== photoVersion) {
    if (isUpload) URL.revokeObjectURL(url);
    return;
  }
  const previous = uploadUrl;
  uploadUrl = isUpload ? url : null;
  source = url;
  $("preview").src = $("boardImage").src = url;
  layoutRatio(image.naturalWidth / image.naturalHeight);
  build();
  if (previous) URL.revokeObjectURL(previous);
}

$("previewButton").addEventListener("click", event => {
  const shown = board.classList.toggle("show-preview");
  event.currentTarget.setAttribute("aria-pressed", String(shown));
});

$("hintButton").addEventListener("click", () => {
  const piece = selected ?? loosePieces().find(piece => !piece.hidden && !piece.classList.contains("lifted"));
  if (!piece) return;
  clearTimeout(hintTimer);
  slots.querySelector(".hint")?.classList.remove("hint");
  highlight(piece);
  const slot = slots.children[Number(piece.dataset.index)];
  slot.classList.add("hint");
  say("Try the highlighted spot.");
  hintTimer = setTimeout(() => slot.classList.remove("hint"), 2500);
});

$("shuffleButton").addEventListener("click", () => {
  if (drag) return;
  highlight(null);
  page = 0;
  tray.append(...shuffled(loosePieces()));
  showTray();
  say("Tray shuffled.");
});

function changePage(delta) {
  if (drag) return;
  highlight(null);
  page += delta;
  showTray();
}
$("previousPage").addEventListener("click", () => changePage(-1));
$("nextPage").addEventListener("click", () => changePage(1));
compact.addEventListener("change", () => { releaseDrag(null, true); showTray(); });

$("solveButton").addEventListener("click", () => {
  if (drag || finishedAt !== null) return;
  assisted = true;
  for (const piece of loosePieces()) {
    const slot = slots.children[Number(piece.dataset.index)];
    slot.append(piece);
    slot.classList.add("filled");
    piece.hidden = false;
    piece.tabIndex = -1;
  }
  matched = piecePaths.length;
  showTray();
  renderScore();
  finishPuzzle();
});

function startAgain(randomize) {
  build(randomize);
  if (compact.matches) window.scrollTo({ top: 0, behavior: "instant" });
}
$("resetButton").addEventListener("click", () => startAgain(false));
$("replayButton").addEventListener("click", () => startAgain(true));

function renderSound() {
  $("soundButton").setAttribute("aria-pressed", String(sound));
  $("soundButton").textContent = sound ? "Sound on" : "Sound off";
}

$("soundButton").addEventListener("click", () => {
  sound = !sound;
  renderSound();
  try { localStorage.setItem("chloe-sound", sound ? "on" : "off"); } catch {}
  note();
});

difficulty.addEventListener("change", () => {
  [cols, rows] = difficulty.value.split("x").map(Number);
  layoutRatio();
  build();
});

$("pictureButton").addEventListener("click", () => $("pictureDialog").showModal());
$("pictureDialog").addEventListener("click", event => {
  const button = event.target.closest("[data-picture]");
  if (!button) return;
  $("pictureDialog").close();
  choosePicture(pictureSources[button.dataset.picture]);
});
$("photoButton").addEventListener("click", () => $("photoInput").click());
$("photoInput").addEventListener("change", event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  $("pictureDialog").close();
  choosePicture(URL.createObjectURL(file), true);
});

renderSound();
layoutRatio();
$("boardImage").src = source;
build();
setInterval(() => {
  if (startedAt !== null && finishedAt === null) $("timer").textContent = timeLabel();
}, 250);
