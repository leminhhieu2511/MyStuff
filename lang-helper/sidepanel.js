import { LANGS, checkGrammar, translate } from "./engines.js";

const $ = (sel) => document.querySelector(sel);
const DEFAULTS = { engine: "claude", apiKey: "", model: "claude-opus-5-5", source: "auto", target: "vi" };
const TYPE_LABEL = { grammar: "Ngữ pháp", spelling: "Chính tả", punctuation: "Dấu câu", style: "Văn phong" };

let settings = { ...DEFAULTS };
let lastOutput = "";

// ---------- settings ----------

async function loadSettings() {
  settings = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  $("#apiKey").value = settings.apiKey;
  $("#model").value = settings.model;
  $("#source").value = settings.source;
  $("#target").value = settings.target;
  renderEngine();
}

function save(patch) {
  Object.assign(settings, patch);
  chrome.storage.local.set(patch);
}

function renderEngine() {
  document.querySelectorAll("#engine button").forEach((b) => b.classList.toggle("active", b.dataset.engine === settings.engine));
  $("#settings").hidden = settings.engine !== "claude";
  if (settings.engine === "claude" && !settings.apiKey) $("#settings").open = true;
}

// ---------- UI helpers ----------

function setStatus(msg, isError = false) {
  $("#status").textContent = msg;
  $("#status").classList.toggle("error", isError);
}

function setBusy(busy) {
  $("#btnGrammar").disabled = busy;
  $("#btnTranslate").disabled = busy;
}

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

// Inline diff: wrap each issue's original fragment in <del> followed by <ins>suggestion</ins>.
function renderDiff(container, text, issues) {
  container.replaceChildren();
  let rest = text;
  const ordered = [...issues].sort((a, b) => text.indexOf(a.original) - text.indexOf(b.original));
  for (const issue of ordered) {
    if (!issue.original) continue;
    const i = rest.indexOf(issue.original);
    if (i < 0) continue;
    container.append(rest.slice(0, i), el("del", issue.original));
    if (issue.suggestion) container.append(el("ins", issue.suggestion));
    rest = rest.slice(i + issue.original.length);
  }
  container.append(rest);
}

function showResult({ title, meta, text, issues, input }) {
  $("#result").hidden = false;
  $("#resultTitle").textContent = title;
  $("#resultMeta").textContent = meta;
  lastOutput = text;

  const list = $("#issues");
  list.replaceChildren();
  if (issues) {
    renderDiff($("#resultText"), input, issues);
    for (const it of issues) {
      const li = el("li", null, it.type);
      const fix = el("div", null, "fix");
      fix.append(el("del", it.original || "∅"), " → ", el("ins", it.suggestion || "(xoá)"));
      li.append(el("strong", `${TYPE_LABEL[it.type] || it.type}: `), fix, el("div", it.explanation, "muted"));
      list.append(li);
    }
  } else {
    $("#resultText").textContent = text;
  }
}

// ---------- actions ----------

async function run(action) {
  const text = $("#input").value.trim();
  if (!text) return setStatus("Hãy nhập văn bản.", true);
  setBusy(true);
  setStatus(settings.engine === "claude" ? `Đang gọi ${settings.model}…` : "Đang xử lý…");
  try {
    if (action === "grammar") {
      const r = await checkGrammar(settings, text, settings.source);
      showResult({
        title: r.issues.length ? `Tìm thấy ${r.issues.length} lỗi` : "Không phát hiện lỗi 🎉",
        meta: `Ngôn ngữ: ${LANGS[r.detected_language] || r.detected_language} · Engine: ${settings.engine === "claude" ? settings.model : "LanguageTool"}`,
        text: r.corrected_text,
        issues: r.issues,
        input: text,
      });
    } else {
      const r = await translate(settings, text, settings.source, settings.target, setStatus);
      showResult({
        title: `Bản dịch → ${LANGS[settings.target]}`,
        meta: `Từ: ${LANGS[r.detected_language] || r.detected_language} · Engine: ${r.engine}`,
        text: r.translation,
      });
    }
    setStatus("");
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    setBusy(false);
  }
}

// Requests coming from the right-click menu (written by background.js).
let lastPendingAt = 0;
async function consumePending() {
  const { pending } = await chrome.storage.session.get("pending");
  // Guard: the initial load and onChanged can both see the same request.
  if (!pending || pending.at === lastPendingAt) return;
  lastPendingAt = pending.at;
  await chrome.storage.session.remove("pending");
  $("#input").value = pending.text;
  if (pending.target) {
    $("#target").value = pending.target;
    save({ target: pending.target });
  }
  run(pending.action);
}

// ---------- events ----------

document.querySelectorAll("#engine button").forEach((b) =>
  b.addEventListener("click", () => { save({ engine: b.dataset.engine }); renderEngine(); })
);
$("#apiKey").addEventListener("change", (e) => save({ apiKey: e.target.value.trim() }));
$("#model").addEventListener("change", (e) => save({ model: e.target.value }));
$("#source").addEventListener("change", (e) => save({ source: e.target.value }));
$("#target").addEventListener("change", (e) => save({ target: e.target.value }));
$("#btnGrammar").addEventListener("click", () => run("grammar"));
$("#btnTranslate").addEventListener("click", () => run("translate"));
$("#btnCopy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(lastOutput);
  setStatus("Đã copy kết quả.");
});
$("#btnUse").addEventListener("click", () => { $("#input").value = lastOutput; });

chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.pending?.newValue) consumePending();
});

await loadSettings();
consumePending();
