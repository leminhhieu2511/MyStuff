// Token Keeper popup logic.
// Tokens are stored in chrome.storage.local (plain text on disk, local to this browser profile).

const STORAGE_KEY = "tokens";
const NAME_PATTERN = "token|jwt|auth|bearer|session|refresh|credential";

const $ = (sel) => document.querySelector(sel);
let currentTab = null;

// ---------- helpers ----------

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 1500);
}

function mask(v) {
  if (!v) return "";
  return v.length <= 16 ? "•".repeat(v.length) : `${v.slice(0, 10)}…${v.slice(-6)}`;
}

function decodeJwt(value) {
  const parts = String(value).replace(/^Bearer\s+/i, "").split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

// Expiry from the JWT's own `exp`, falling back to `expires_at` of the surrounding blob (opaque tokens).
function expiryBadge(value, expiresAt) {
  const exp = decodeJwt(value)?.exp || expiresAt;
  if (!exp) return null;
  const expMs = exp * 1000;
  const badge = document.createElement("span");
  const expired = expMs < Date.now();
  badge.className = `badge ${expired ? "expired" : "ok"}`;
  badge.textContent = expired ? "hết hạn" : `hạn ${new Date(expMs).toLocaleString()}`;
  return badge;
}

function button(label, onClick, cls = "ghost") {
  const b = document.createElement("button");
  b.textContent = label;
  b.className = cls;
  b.addEventListener("click", onClick);
  return b;
}

async function copy(value) {
  await navigator.clipboard.writeText(value);
  toast("Đã copy");
}

// ---------- storage ----------

async function loadTokens() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return data[STORAGE_KEY] || [];
}

async function saveTokens(list) {
  await chrome.storage.local.set({ [STORAGE_KEY]: list });
}

async function addToken({ label, value, source = "manual", key = "", domain = "", expiresAt = null, issuer = "" }) {
  const list = await loadTokens();
  const existing = list.find((t) => t.domain === domain && t.source === source && t.key === key && key);
  if (existing) {
    Object.assign(existing, { value, expiresAt, issuer, savedAt: Date.now() });
  } else {
    list.unshift({ id: crypto.randomUUID(), label, value, source, key, domain, expiresAt, issuer, savedAt: Date.now() });
  }
  await saveTokens(list);
  renderSaved();
  toast(existing ? "Đã cập nhật" : "Đã lưu");
}

// ---------- scanning ----------

// Runs inside the web page (isolated world, but shares localStorage/sessionStorage).
function scanPageStorage(pattern) {
  const re = new RegExp(pattern, "i");
  const out = [];
  const stores = [["localStorage", localStorage], ["sessionStorage", sessionStorage]];
  // Keys inside a JSON blob that are metadata, not secrets.
  const SKIP = /^(token_type|session_state|scope|expires_at|expires_in)$/i;

  // Walk a parsed JSON blob (oidc-client-ts, MSAL, Auth0, Firebase...) and collect token-like strings.
  function walk(obj, path, ctx, found, depth) {
    if (!obj || typeof obj !== "object" || depth > 4) return;
    // oidc-client-ts: { access_token, expires_at (sec), profile: { iss, sub, aud } }
    // MSAL: { secret, expiresOn (sec) }
    const exp = Number(obj.expires_at ?? obj.expiresOn ?? obj.expires_on) || ctx.expiresAt;
    const iss = obj.profile?.iss || obj.iss || obj.environment || ctx.issuer;
    const next = { expiresAt: exp, issuer: iss };
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string") {
        if (SKIP.test(k) || v.length < 20) continue;
        // expires_at describes the access/id token; refresh tokens have their own (unknown) lifetime.
        const meta = /refresh/i.test(k) ? { issuer: iss } : next;
        if (re.test(k) || k === "secret") found.push({ key: `${path} → ${k}`, value: v, ...meta });
      } else if (typeof v === "object") {
        walk(v, `${path} → ${k}`, next, found, depth + 1);
      }
    }
  }

  for (const [source, store] of stores) {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      const value = store.getItem(key);
      let obj = null;
      try { obj = JSON.parse(value); } catch { /* not JSON */ }

      if (obj && typeof obj === "object") {
        const found = [];
        walk(obj, key, {}, found, 0);
        found.forEach((f) => out.push({ source, ...f }));
        // Blob matched by name but holds no usable token -> report it so the user knows why.
        if (!found.length && re.test(key)) {
          out.push({ source, key, value, note: "JSON không chứa token (các trường token rỗng?)" });
        }
      } else if (re.test(key) && value) {
        out.push({ source, key, value });
      }
    }
  }
  return out;
}

async function scan() {
  const box = $("#found");
  box.replaceChildren();
  if (!currentTab?.url || !/^https?:/.test(currentTab.url)) {
    box.innerHTML = '<p class="muted">Không quét được trang này (chỉ hỗ trợ http/https).</p>';
    return;
  }

  let results = [];
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      func: scanPageStorage,
      args: [NAME_PATTERN],
    });
    results = result || [];
  } catch (e) {
    const err = document.createElement("p");
    err.className = "muted";
    err.textContent = `Lỗi quét storage: ${e.message}`;
    box.appendChild(err);
  }

  const re = new RegExp(NAME_PATTERN, "i");
  const cookies = await chrome.cookies.getAll({ url: currentTab.url });
  for (const c of cookies) {
    if (re.test(c.name)) results.push({ source: "cookie", key: c.name, value: c.value });
  }

  if (!results.length) {
    box.insertAdjacentHTML("beforeend", '<p class="muted">Không tìm thấy key nào giống token.</p>');
    return;
  }

  const domain = new URL(currentTab.url).hostname;
  for (const r of results) box.appendChild(renderFound(r, domain));
}

// ---------- rendering ----------

function renderFound(r, domain) {
  const el = document.createElement("div");
  el.className = "item";

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = r.key;
  const badge = expiryBadge(r.value, r.expiresAt);
  if (badge) title.appendChild(badge);

  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = [r.source, r.issuer, r.note].filter(Boolean).join(" · ");

  const val = document.createElement("div");
  val.className = "value";
  val.textContent = mask(r.value);
  val.title = "Bấm để copy";
  val.addEventListener("click", () => copy(r.value));

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(
    button("Copy", () => copy(r.value)),
    button("Lưu", () => addToken({
      label: `${domain} · ${r.key.split(" → ").pop()}`,
      value: r.value, source: r.source, key: r.key, domain,
      expiresAt: r.expiresAt, issuer: r.issuer,
    }), "")
  );

  el.append(title, meta, val, actions);
  return el;
}

async function renderSaved() {
  const box = $("#saved");
  box.replaceChildren();
  const list = await loadTokens();
  if (!list.length) {
    box.innerHTML = '<p class="muted">Chưa lưu token nào.</p>';
    return;
  }

  for (const t of list) {
    const el = document.createElement("div");
    el.className = "item";

    const title = document.createElement("div");
    title.className = "title";
    title.textContent = t.label;
    const badge = expiryBadge(t.value, t.expiresAt);
    if (badge) title.appendChild(badge);

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = [t.source, t.domain, t.issuer, new Date(t.savedAt).toLocaleString()].filter(Boolean).join(" · ");

    const val = document.createElement("div");
    val.className = "value";
    val.textContent = mask(t.value);
    let shown = false;
    val.title = "Bấm để hiện/ẩn";
    val.addEventListener("click", () => {
      shown = !shown;
      val.textContent = shown ? t.value : mask(t.value);
    });

    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(
      button("Copy", () => copy(t.value)),
      button("Copy 'Bearer'", () => copy(`Bearer ${t.value.replace(/^Bearer\s+/i, "")}`)),
      button("Xoá", async () => {
        await saveTokens((await loadTokens()).filter((x) => x.id !== t.id));
        renderSaved();
      }, "ghost danger")
    );

    el.append(title, meta, val, actions);
    box.appendChild(el);
  }
}

// ---------- events ----------

$("#scan").addEventListener("click", scan);

$("#manual").addEventListener("submit", async (e) => {
  e.preventDefault();
  await addToken({ label: $("#m-label").value.trim(), value: $("#m-value").value.trim() });
  e.target.reset();
});

$("#clear").addEventListener("click", async () => {
  if (!confirm("Xoá toàn bộ token đã lưu?")) return;
  await saveTokens([]);
  renderSaved();
});

$("#export").addEventListener("click", async () => {
  const blob = new Blob([JSON.stringify(await loadTokens(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `tokens-${Date.now()}.json`;
  a.click();
});

(async () => {
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (currentTab?.url) {
    try { $("#host").textContent = new URL(currentTab.url).hostname; } catch {}
  }
  renderSaved();
})();
