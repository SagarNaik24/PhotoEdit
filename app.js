(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const FONT = '"Roboto","Segoe UI","Helvetica Neue",Arial,sans-serif';
  const MAX_SIDE = 4096;   // keeps very large photos safe on phones
  const UNDO_LIMIT = 40;

  const fileInput = $("fileInput");
  const uploadBtn = $("uploadBtn");
  const startEl = $("start");
  const viewEl = $("editorView");
  const stage = $("stage");
  const canvas = $("canvas");
  const overlay = $("overlay");
  const busy = $("busy");
  const busyText = $("busyText");
  const barFill = $("barFill");
  const hint = $("hint");
  const bottomBar = $("bottomBar");
  const undoBtn = $("undoBtn");
  const newBtn = $("newBtn");
  const downloadBtn = $("downloadBtn");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  let lines = [];
  let undoStack = [];
  let editor = null;
  let fileName = "image";
  let session = 0;
  let ready = false;

  /* ---------- helpers ---------- */
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const hasDescender = (t) => /[gjpqyQ,;()\[\]{}@|_]/.test(t);
  const median = (arr) => {
    const s = Float32Array.from(arr).sort();
    return s[s.length >> 1];
  };
  const union = (a, b) => ({
    x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1),
  });

  function setBusy(on, text, progress) {
    busy.hidden = !on;
    if (text) busyText.textContent = text;
    barFill.style.width = Math.round((progress || 0) * 100) + "%";
  }

  function updateUndo() { undoBtn.disabled = undoStack.length === 0; }

  /* ---------- loading an image ---------- */
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This image could not be opened.")); };
      img.src = url;
    });
  }

  async function handleFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    closeEditor();
    const my = ++session;
    fileName = (file.name || "image").replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} ._-]/gu, "") || "image";

    let img;
    try { img = await loadImage(file); }
    catch (e) { alert(e.message); return; }
    if (my !== session) return;

    const s = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.round(img.naturalWidth * s);
    canvas.height = Math.round(img.naturalHeight * s);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    lines = [];
    undoStack = [];
    ready = false;
    overlay.innerHTML = "";
    hint.textContent = "";
    updateUndo();
    downloadBtn.disabled = true;
    startEl.hidden = true;
    viewEl.hidden = false;
    bottomBar.hidden = false;
    window.scrollTo({ top: 0 });

    await analyse(my);
  }

  /* ---------- text recognition ---------- */
  async function analyse(my) {
    setBusy(true, "Preparing…", 0);
    let worker;
    try {
      worker = await Tesseract.createWorker("eng", 1, {
        logger: (m) => {
          if (my !== session) return;
          if (m.status === "recognizing text") {
            setBusy(true, "Reading text… " + Math.round(m.progress * 100) + "%", m.progress);
          } else {
            setBusy(true, "Loading…", 0);
          }
        },
      });
      const { data } = await worker.recognize(canvas);
      if (my !== session) return;
      buildLines(data);
    } catch (err) {
      console.error(err);
      if (my === session) hint.textContent = "Could not read text: " + (err.message || err);
    } finally {
      if (worker) worker.terminate();
      if (my === session) {
        setBusy(false);
        downloadBtn.disabled = false;
      }
    }
  }

  function rawLines(data) {
    if (data.lines && data.lines.length) return data.lines;
    const out = [];
    (data.blocks || []).forEach((b) =>
      (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => out.push(l))));
    return out;
  }

  function buildLines(data) {
    const W = canvas.width, H = canvas.height;
    lines = rawLines(data)
      .filter((l) => {
        const t = (l.text || "").trim();
        const b = l.bbox;
        return t && /[\p{L}\p{N}]/u.test(t) &&
          (l.confidence == null || l.confidence >= 40) &&
          b.y1 - b.y0 >= 8 && b.x1 - b.x0 >= 8;
      })
      .map((l, i) => makeLine(l, i, W, H));
    renderOverlay();
    ready = true;
    hint.textContent = lines.length
      ? "Tap any highlighted text to edit it."
      : "No text was found. Try a clearer or larger screenshot.";
  }

  function makeLine(l, id, W, H) {
    const box = {
      x0: Math.round(clamp(l.bbox.x0, 0, W)), y0: Math.round(clamp(l.bbox.y0, 0, H)),
      x1: Math.round(clamp(l.bbox.x1, 0, W)), y1: Math.round(clamp(l.bbox.y1, 0, H)),
    };
    const text = l.text.trim().replace(/\s+/g, " ");
    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    const desc = hasDescender(text);

    // font size: fit the width of the recognised text, kept close to what the height suggests
    const sizeH = h / (desc ? 0.95 : 0.74);
    ctx.font = `100px ${FONT}`;
    const m = ctx.measureText(text).width;
    let size = m > 0 ? (100 * w) / m : sizeH;
    size = clamp(size, sizeH * 0.75, sizeH * 1.25);

    const cx = (box.x0 + box.x1) / 2;
    const center = Math.abs(cx - W / 2) < W * 0.03 && w < W * 0.9;
    const { bg, fg } = sampleColors(box);

    return {
      id, text, box, ext: { ...box }, size,
      baseline: box.y1 - (desc ? 0.21 * size : 0),
      align: center ? "center" : "left",
      ax: center ? cx : box.x0,
      bg, fg, removed: false, el: null,
    };
  }

  /* ---------- colour sampling ---------- */
  function sampleColors(b) {
    const W = canvas.width, H = canvas.height;
    const m = Math.max(3, Math.round((b.y1 - b.y0) * 0.25));
    const x0 = Math.max(0, b.x0 - m), y0 = Math.max(0, b.y0 - m);
    const x1 = Math.min(W, b.x1 + m), y1 = Math.min(H, b.y1 + m);
    const w = x1 - x0, h = y1 - y0;
    const d = ctx.getImageData(x0, y0, w, h).data;

    // background = median colour of a ring around the text
    const R = [], G = [], B = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ax = x + x0, ay = y + y0;
        if (ax >= b.x0 && ax < b.x1 && ay >= b.y0 && ay < b.y1) continue;
        const i = (y * w + x) * 4;
        R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]);
      }
    }
    const bg = R.length ? [median(R), median(G), median(B)] : [255, 255, 255];

    // text colour = average of the pixels furthest from the background
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const inner = ctx.getImageData(b.x0, b.y0, bw, bh).data;
    const dist = new Float32Array(bw * bh);
    for (let i = 0; i < dist.length; i++) {
      const j = i * 4;
      dist[i] = Math.abs(inner[j] - bg[0]) + Math.abs(inner[j + 1] - bg[1]) + Math.abs(inner[j + 2] - bg[2]);
    }
    const sorted = Float32Array.from(dist).sort();
    const thr = Math.max(sorted[Math.floor(sorted.length * 0.95)], 60);
    let r = 0, g = 0, bl = 0, n = 0;
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] >= thr) { const j = i * 4; r += inner[j]; g += inner[j + 1]; bl += inner[j + 2]; n++; }
    }
    let fg;
    if (n) fg = [r / n, g / n, bl / n].map(Math.round);
    else {
      const lum = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
      fg = lum > 140 ? [20, 20, 20] : [245, 245, 245];
    }
    return { bg: bg.map(Math.round), fg };
  }

  /* ---------- editing on the canvas ---------- */
  function paddedRect(e) {
    const W = canvas.width, H = canvas.height;
    const h = e.y1 - e.y0;
    const px = Math.round(h * 0.12) + 2;
    const py = Math.round(h * 0.06) + 1;
    return {
      x0: clamp(e.x0 - px, 0, W), y0: clamp(e.y0 - py, 0, H),
      x1: clamp(e.x1 + px, 0, W), y1: clamp(e.y1 + py, 0, H),
    };
  }

  // Remove old text: fill each row with a blend of the pixels just left and right of it
  function erase(ext, fallbackBg) {
    const W = canvas.width;
    const r = paddedRect(ext);
    const sx0 = Math.max(0, r.x0 - 4), sx1 = Math.min(W, r.x1 + 4);
    const w = sx1 - sx0, h = r.y1 - r.y0;
    if (w <= 0 || h <= 0) return;

    const img = ctx.getImageData(sx0, r.y0, w, h);
    const d = img.data;
    const lx = r.x0 - sx0, rx = sx1 - r.x1;
    const a = lx, z = w - rx;
    const span = Math.max(1, z - a - 1);
    const avg = (y, xa, xb) => {
      let R = 0, G = 0, B = 0;
      for (let x = xa; x < xb; x++) { const i = (y * w + x) * 4; R += d[i]; G += d[i + 1]; B += d[i + 2]; }
      const n = xb - xa;
      return [R / n, G / n, B / n];
    };

    for (let y = 0; y < h; y++) {
      let L = lx > 0 ? avg(y, 0, lx) : null;
      let Rr = rx > 0 ? avg(y, z, w) : null;
      if (!L && !Rr) { L = Rr = fallbackBg; }
      else if (!L) L = Rr;
      else if (!Rr) Rr = L;
      for (let x = a; x < z; x++) {
        const t = (x - a) / span;
        const i = (y * w + x) * 4;
        d[i] = L[0] + (Rr[0] - L[0]) * t;
        d[i + 1] = L[1] + (Rr[1] - L[1]) * t;
        d[i + 2] = L[2] + (Rr[2] - L[2]) * t;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, sx0, r.y0);
  }

  function applyEdit(line, raw) {
    const text = raw.trim().replace(/\s+/g, " ");
    if (text === line.text && !line.removed) return;

    const W = canvas.width, H = canvas.height;
    let draw = null;
    if (text) {
      let size = line.size;
      ctx.font = `${size}px ${FONT}`;
      let tw = ctx.measureText(text).width;
      const avail = line.align === "center" ? 2 * Math.min(line.ax, W - line.ax) - 4 : W - line.ax - 2;
      if (avail > 0 && tw > avail) {
        size *= Math.max(0.5, avail / tw);
        ctx.font = `${size}px ${FONT}`;
        tw = ctx.measureText(text).width;
      }
      const x = line.align === "center" ? line.ax - tw / 2 : line.ax;
      draw = {
        size, tw, x,
        rect: {
          x0: Math.floor(x - 2), x1: Math.ceil(x + tw + 2),
          y0: Math.floor(line.baseline - size * 0.85), y1: Math.ceil(line.baseline + size * 0.3),
        },
      };
    }

    // snapshot the area we are about to change (for Undo)
    const er = paddedRect(line.ext);
    const u = draw ? union(er, draw.rect) : er;
    const sx = clamp(Math.floor(u.x0 - 4), 0, W), sy = clamp(Math.floor(u.y0 - 4), 0, H);
    const sw = clamp(Math.ceil(u.x1 + 4), 0, W) - sx, sh = clamp(Math.ceil(u.y1 + 4), 0, H) - sy;
    undoStack.push({
      line,
      state: { text: line.text, removed: line.removed, box: { ...line.box }, ext: { ...line.ext } },
      x: sx, y: sy, img: ctx.getImageData(sx, sy, sw, sh),
    });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();

    erase(line.ext, line.bg);
    if (draw) {
      ctx.fillStyle = rgb(line.fg);
      ctx.font = `${draw.size}px ${FONT}`;
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      ctx.fillText(text, draw.x, line.baseline);
      line.box = {
        x0: Math.max(0, draw.x), x1: Math.min(W, draw.x + draw.tw),
        y0: line.box.y0, y1: line.box.y1,
      };
      line.ext = union(line.ext, {
        x0: clamp(draw.rect.x0, 0, W), x1: clamp(draw.rect.x1, 0, W),
        y0: clamp(draw.rect.y0, 0, H), y1: clamp(draw.rect.y1, 0, H),
      });
    }
    line.text = text;
    line.removed = !text;
    placeEl(line);
    updateUndo();
  }

  function undo() {
    const s = undoStack.pop();
    if (!s) return;
    closeEditor();
    ctx.putImageData(s.img, s.x, s.y);
    const l = s.line;
    l.text = s.state.text;
    l.removed = s.state.removed;
    l.box = { ...s.state.box };
    l.ext = { ...s.state.ext };
    placeEl(l);
    updateUndo();
  }

  /* ---------- highlight boxes ---------- */
  function renderOverlay() {
    overlay.innerHTML = "";
    lines.forEach((l) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "hl";
      el.setAttribute("aria-label", "Edit text: " + l.text);
      el.addEventListener("click", () => openEditor(l));
      l.el = el;
      placeEl(l);
      overlay.appendChild(el);
    });
  }

  function placeEl(l) {
    const W = canvas.width, H = canvas.height, b = l.box, el = l.el;
    if (!el) return;
    el.style.left = (b.x0 / W) * 100 + "%";
    el.style.top = (b.y0 / H) * 100 + "%";
    el.style.width = Math.max(16 / W, (b.x1 - b.x0) / W) * 100 + "%";
    el.style.height = ((b.y1 - b.y0) / H) * 100 + "%";
    el.hidden = l.removed;
  }

  /* ---------- inline editor ---------- */
  function openEditor(line) {
    if (!ready) return;
    if (editor) {
      if (editor.line === line) return;
      commitEditor();
    }
    const sw = stage.clientWidth, sh = stage.clientHeight;
    const scale = sw / canvas.width;
    const b = line.box;

    const fs = Math.max(16, Math.round(line.size * scale));
    const h = Math.max(Math.round(fs * 1.5), Math.round((b.y1 - b.y0) * scale) + 8);
    let w = Math.max(Math.round((b.x1 - b.x0) * scale) + 16, 150);
    w = Math.min(w, sw - 8);
    const left = clamp(Math.round(b.x0 * scale) - 6, 4, Math.max(4, sw - w - 4));
    const top = clamp(Math.round(((b.y0 + b.y1) / 2) * scale - h / 2), 2, Math.max(2, sh - h - 2));

    const wrap = document.createElement("div");
    wrap.className = "editor";
    wrap.style.left = left + "px";
    wrap.style.top = top + "px";
    wrap.style.width = w + "px";

    const input = document.createElement("input");
    input.type = "text";
    input.value = line.text;
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.style.height = h + "px";
    input.style.fontSize = fs + "px";
    input.style.background = rgb(line.bg);
    input.style.color = rgb(line.fg);

    const bar = document.createElement("div");
    bar.className = "editor-bar";
    if (left + 270 > sw) { bar.style.left = "auto"; bar.style.right = "0"; }

    const mk = (cls, label, fn) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = cls;
      btn.textContent = label;
      btn.addEventListener("click", fn);
      bar.appendChild(btn);
    };
    mk("ok", "✓ Done", commitEditor);
    mk("del", "Delete", () => { const l = line; closeEditor(); applyEdit(l, ""); });
    mk("cancel", "Cancel", closeEditor);

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commitEditor(); }
      if (e.key === "Escape") { e.preventDefault(); closeEditor(); }
    });

    wrap.append(input, bar);
    overlay.appendChild(wrap);
    line.el.style.visibility = "hidden";
    editor = { line, wrap, input };

    input.focus({ preventScroll: true });
    input.select();
    setTimeout(() => wrap.scrollIntoView({ block: "center", behavior: "smooth" }), 120);
  }

  function commitEditor() {
    if (!editor) return;
    const { line, input } = editor;
    const value = input.value;
    closeEditor();
    applyEdit(line, value);
  }

  function closeEditor() {
    if (!editor) return;
    editor.wrap.remove();
    if (editor.line.el) editor.line.el.style.visibility = "";
    editor = null;
  }

  /* ---------- download (full resolution PNG, no watermark) ---------- */
  function download() {
    if (editor) commitEditor();
    canvas.toBlob((blob) => {
      if (!blob) { alert("Could not create the image."); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = fileName + "-edited.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/png");
  }

  /* ---------- events ---------- */
  const pick = () => fileInput.click();
  uploadBtn.addEventListener("click", pick);
  newBtn.addEventListener("click", pick);
  fileInput.addEventListener("change", () => {
    const f = fileInput.files[0];
    fileInput.value = "";
    handleFile(f);
  });
  undoBtn.addEventListener("click", undo);
  downloadBtn.addEventListener("click", download);
})();
