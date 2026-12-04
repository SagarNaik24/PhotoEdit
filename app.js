(() => {
  const $ = (id) => document.getElementById(id);
  const dropzone = $("dropzone");
  const fileInput = $("fileInput");
  const preview = $("preview");
  const runBtn = $("runBtn");
  const langSel = $("lang");
  const output = $("output");
  const status = $("status");
  const progressWrap = $("progressWrap");
  const progressBar = $("progressBar");
  const counter = $("counter");

  let currentImage = null;
  let busy = false;

  function setStatus(msg) { status.textContent = msg; }

  function updateCounter() {
    const words = output.value.trim().split(/\s+/).filter(Boolean).length;
    counter.textContent = `${words} word${words === 1 ? "" : "s"}`;
  }

  function loadFile(file) {
    if (!file || !file.type.startsWith("image/")) {
      setStatus("Please choose an image file (PNG, JPG, WebP...).");
      return;
    }
    if (currentImage) URL.revokeObjectURL(currentImage);
    currentImage = URL.createObjectURL(file);
    preview.src = currentImage;
    preview.hidden = false;
    runBtn.disabled = false;
    setStatus("Image ready. Click \"Extract text\".");
    runOCR(); // start automatically
  }

  async function runOCR() {
    if (!currentImage || busy) return;
    busy = true;
    runBtn.disabled = true;
    progressWrap.hidden = false;
    progressBar.style.width = "0%";
    setStatus("Loading text recognition engine...");

    let worker;
    try {
      worker = await Tesseract.createWorker(langSel.value, 1, {
        logger: (m) => {
          if (m.status === "recognizing text") {
            progressBar.style.width = Math.round(m.progress * 100) + "%";
            setStatus(`Reading text... ${Math.round(m.progress * 100)}%`);
          } else {
            setStatus(m.status.charAt(0).toUpperCase() + m.status.slice(1) + "...");
          }
        },
      });
      const { data } = await worker.recognize(currentImage);
      output.value = data.text.trim();
      updateCounter();
      setStatus(output.value
        ? "Done. You can now edit the text."
        : "No text found. Try a clearer or larger screenshot, or another language.");
    } catch (err) {
      console.error(err);
      setStatus("Something went wrong: " + (err.message || err));
    } finally {
      if (worker) await worker.terminate();
      busy = false;
      runBtn.disabled = false;
      progressWrap.hidden = true;
    }
  }

  // Upload via click / keyboard
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener("change", () => loadFile(fileInput.files[0]));

  // Drag & drop
  ["dragenter", "dragover"].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("drag"); }));
  dropzone.addEventListener("drop", (e) => loadFile(e.dataTransfer.files[0]));

  // Paste screenshot from clipboard
  document.addEventListener("paste", (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (item) loadFile(item.getAsFile());
  });

  runBtn.addEventListener("click", runOCR);
  output.addEventListener("input", updateCounter);

  // Actions
  $("copyBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(output.value);
      setStatus("Copied to clipboard.");
    } catch {
      output.select();
      document.execCommand("copy");
      setStatus("Copied to clipboard.");
    }
  });

  $("downloadBtn").addEventListener("click", () => {
    const blob = new Blob([output.value], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "extracted-text.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $("clearBtn").addEventListener("click", () => {
    output.value = "";
    updateCounter();
    setStatus("");
  });
})();
