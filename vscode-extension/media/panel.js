const host = acquireVsCodeApi();
const el = (id) => document.getElementById(id);
const editor = el("editor"),
  image = el("image"),
  highlight = el("highlight");
const pdfMode = document.body.dataset.kind === "pdf";
const hint = "Hover to prepare an SVG. Click to edit.";
let id = 0,
  timer,
  original,
  file,
  approved = true,
  useColor = false,
  hovering = false;
let pdf,
  pdfWorker,
  pageNumber = 1,
  zoom = 1,
  scale,
  painting,
  paintId = 0;

function post(type, values = {}) {
  host.postMessage({ type, id, ...values });
}
function note(text, error = false) {
  const output = editor.open ? el("feedback") : el("status");
  output.classList.toggle("error", error);
  output.textContent = text;
}
function clear() {
  file = undefined;
  image.hidden = true;
  image.removeAttribute("src");
  image.draggable = highlight.draggable = false;
  el("copy").disabled = el("save").disabled = true;
  el("waiting").hidden = false;
  el("waiting").textContent = approved ? "Rendering…" : "Preview after review";
}
function cancel() {
  clearTimeout(timer);
  id++;
  post("cancel");
  clear();
}
function fill(draft) {
  original = draft;
  el("source").value = draft.source;
  el("color").value = draft.color;
  el("size").value = draft.fontSize;
  useColor = !!draft.template;
  el("original").disabled = !useColor;
  el("review").hidden = approved;
  el("preamble").textContent = draft.template?.source ?? "";
}
function edit() {
  clearTimeout(timer);
  hovering = false;
  highlight.hidden = true;
  el("status").textContent = "";
  if (!editor.open) editor.showModal();
  el("source").focus();
  note(
    approved ? "" : "Check the formula and template before pressing Render.",
  );
}
function render(authorize = false) {
  if (!approved && !authorize) return;
  if (
    !el("size").checkValidity() ||
    !el("size").value ||
    !el("source").value.trim()
  ) {
    el("waiting").textContent = "Enter a formula and a size from 1 to 200 pt.";
    return;
  }
  if (authorize) {
    approved = true;
    el("review").hidden = true;
  }
  clear();
  note("");
  post("render", {
    source: el("source").value,
    color: el("color").value,
    size: Number(el("size").value),
    useColor,
    authorize,
  });
}
function change() {
  cancel();
  if (approved) timer = setTimeout(() => render(), 450);
}
el("source").oninput = el("size").oninput = change;
el("color").oninput = () => {
  useColor = true;
  el("original").disabled = false;
  change();
};
el("original").onclick = () => {
  useColor = false;
  el("color").value = "#000000";
  el("original").disabled = true;
  change();
};
el("reset").onclick = () => {
  fill(original);
  change();
};
el("render").onclick = () => {
  cancel();
  render(true);
};
el("copy").onclick = () => post("copy");
el("save").onclick = () => post("save");
el("close").hidden = !pdfMode;
el("close").onclick = () => editor.close();
editor.oncancel = (event) => {
  if (!pdfMode) event.preventDefault();
};
editor.onclose = () => {
  cancel();
  note(hint);
};
editor.onkeydown = (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    el("render").click();
  }
};

function drag(event) {
  if (!file) {
    event.preventDefault();
    return;
  }
  const data = event.dataTransfer;
  data.effectAllowed = "copy";
  data.setData("text/uri-list", file);
  data.setData("DownloadURL", "image/svg+xml:equation.svg:" + file);
  data.setData(
    "image/svg+xml",
    new TextDecoder().decode(
      Uint8Array.from(atob(image.src.split(",")[1]), (ch) => ch.charCodeAt(0)),
    ),
  );
}
image.ondragstart = highlight.ondragstart = drag;
highlight.onclick = edit;

async function load(data) {
  const base = document.body.dataset.pdf + "/";
  const js = await import(base + "pdf.min.mjs");
  // VS Code runs webview workers from blobs. The default cross-origin
  // PDF.js worker wrapper uses a nested import, which can stall here.
  const response = await fetch(base + "pdf.worker.min.mjs");
  if (!response.ok)
    throw new Error("The bundled PDF worker could not be loaded.");
  const url = URL.createObjectURL(
    new Blob([await response.arrayBuffer()], { type: "text/javascript" }),
  );
  const worker = new Worker(url, { type: "module" });
  pdfWorker = worker;
  URL.revokeObjectURL(url);
  js.GlobalWorkerOptions.workerPort = worker;
  const task = js.getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false,
    useWasm: false,
    disableWorkerRendering: true,
    useWorkerFetch: false,
    wasmUrl: base + "wasm/",
    cMapUrl: base + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: base + "standard_fonts/",
  });
  pdf = await Promise.race([
    task.promise,
    new Promise((_, reject) =>
      worker.addEventListener(
        "error",
        () => reject(new Error("The PDF worker could not start.")),
        { once: true },
      ),
    ),
  ]);
  pageNumber = Math.min(pageNumber, pdf.numPages);
  el("scroll").hidden = false;
  await paint();
}
async function paint() {
  if (!pdf) return;
  const token = ++paintId;
  painting?.cancel();
  resetHit();
  scale = undefined;
  el("page").textContent = pageNumber + " / " + pdf.numPages;
  el("prev").disabled = pageNumber === 1;
  el("next").disabled = pageNumber === pdf.numPages;
  const page = await pdf.getPage(pageNumber);
  if (token !== paintId) return;
  if (page.rotate !== 0)
    throw new Error(
      "Rotated pages are unsupported. Select the equation in the TeX file.",
    );
  const sheet = el("canvas");
  const bounds = page.getViewport({ scale: 1 });
  const ratio = Math.max(
    0.1,
    ((el("scroll").clientWidth - 28) * zoom) / bounds.width,
  );
  const density = Math.min(
    devicePixelRatio,
    Math.sqrt(12000000 / (bounds.width * bounds.height)) / ratio,
  );
  const viewport = page.getViewport({ scale: ratio * density });
  sheet.width = Math.ceil(viewport.width);
  sheet.height = Math.ceil(viewport.height);
  sheet.style.width = bounds.width * ratio + "px";
  sheet.style.height = bounds.height * ratio + "px";
  painting = page.render({ canvas: sheet, viewport });
  try {
    await painting.promise;
  } catch (error) {
    if (token !== paintId) return;
    throw error;
  }
  if (token === paintId) {
    scale = ratio;
    note(hint);
  }
}
function redraw() {
  paint().catch((error) => note(error.message, true));
}
el("prev").onclick = () => {
  pageNumber--;
  redraw();
};
el("next").onclick = () => {
  pageNumber++;
  redraw();
};
el("smaller").onclick = () => {
  zoom = Math.max(0.5, zoom - 0.25);
  redraw();
};
el("bigger").onclick = () => {
  zoom = Math.min(4, zoom + 0.25);
  redraw();
};
el("fit").onclick = () => {
  zoom = 1;
  redraw();
};
function reload() {
  ++paintId;
  painting?.cancel();
  resetHit();
  scale = undefined;
  pdfWorker?.terminate();
  pdf = undefined;
  el("paper").hidden = false;
  el("scroll").hidden = true;
  el("prev").disabled = el("next").disabled = true;
  el("page").textContent = "";
  note("Opening PDF…");
  post("ready");
}
el("refresh").onclick = reload;
let resize;
window.onresize = () => {
  clearTimeout(resize);
  resize = setTimeout(() => {
    if (!editor.open) redraw();
  }, 130);
};
function resetHit() {
  hovering = false;
  highlight.hidden = true;
  cancel();
}
function hit(event, open) {
  if (!scale || editor.open) return;
  const bounds = el("canvas").getBoundingClientRect();
  const x = (event.clientX - bounds.left) / scale;
  const y = (event.clientY - bounds.top) / scale;
  resetHit();
  hovering = !open;
  note(open ? "Finding equation…" : hint);
  const send = () => post("hit", { x, y, page: pageNumber, open });
  if (open) send();
  else timer = setTimeout(send, 280);
}
el("canvas").onpointermove = (e) => {
  if (e.pointerType === "mouse" && !e.buttons) hit(e, false);
};
el("canvas").onclick = (e) => hit(e, true);
el("sheet").onpointerleave = () => {
  if (hovering && !editor.open) {
    resetHit();
    note(hint);
  }
};
window.addEventListener("message", async (event) => {
  const m = event.data;
  if (m.id !== id) return;
  switch (m.type) {
    case "paper":
      el("refresh").disabled = true;
      try {
        await load(m.data);
      } catch (error) {
        note("Could not display PDF. " + error.message, true);
      } finally {
        el("refresh").disabled = false;
      }
      break;
    case "edit":
      approved = !m.imported;
      fill(m.draft);
      clear();
      edit();
      break;
    case "target":
      fill(m.draft);
      if (m.open) edit();
      else {
        const a = m.anchor;
        Object.assign(highlight.style, {
          left: a.x * scale + "px",
          top: a.y * scale + "px",
          width: a.width * scale + "px",
          height: a.height * scale + "px",
        });
        highlight.hidden = false;
        note("Preparing SVG…");
      }
      break;
    case "preview": {
      file = m.file;
      image.src = "data:image/svg+xml;base64," + m.image;
      image.hidden = false;
      el("waiting").hidden = true;
      image.draggable = highlight.draggable = true;
      el("copy").disabled = el("save").disabled = false;
      const rgb = el("color")
        .value.slice(1)
        .match(/../g)
        .map((v) => parseInt(v, 16));
      el("preview").classList.toggle(
        "dark",
        useColor && rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 175,
      );
      note(
        editor.open
          ? "Drag the preview, copy it or export an SVG."
          : "Drag the highlighted equation or click to edit.",
      );
      break;
    }
    case "notice":
      note(m.message);
      break;
    case "miss":
      note(hovering ? hint : "No equation here. Select it in the TeX source.");
      break;
    case "error":
      el("waiting").textContent = "Preview unavailable";
      note(
        hovering && m.message.startsWith("No source location")
          ? hint
          : m.message.slice(-2000),
        true,
      );
      break;
  }
});
if (pdfMode) reload();
else post("ready");
