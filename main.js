const { Plugin, ItemView, PluginSettingTab, Setting, Notice, Platform, requestUrl } = require("obsidian");

const VIEW_TYPE_MY_LIBRARY = "my-library-view";
const DEFAULT_FILMS_FOLDER = "Artwork/Movie";
const DEFAULT_COVERS_FOLDER = "附件/Posters";
const DEFAULT_SIDEBAR_WIDTH = 384;
const MIN_SIDEBAR_WIDTH = 300;
const MAX_SIDEBAR_WIDTH = 640;
const DEFAULT_SETTINGS = {
  filmsFolder: DEFAULT_FILMS_FOLDER,
  coversFolder: DEFAULT_COVERS_FOLDER,
  doubanCookie: "",
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH
};
const DOUBAN_MIN_INTERVAL_MS = 1200;
const DOUBAN_COOLDOWN_MS = 60 * 1000;
const DOUBAN_CACHE_TTL_MS = 5 * 60 * 1000;
const DOUBAN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const PROP = {
  title: "片名",
  director: "导演",
  year: "年份",
  status: "状态",
  favorite: "私藏",
  watchedDate: "观看日期",
  cover: "封面"
};
let lastDoubanRequestAt = 0;
let doubanSuggestBlockedUntil = 0;
let doubanHtmlBlockedUntil = 0;
const doubanSearchCache = new Map();

const FILTER_OPTIONS = [
  { key: "all", label: "全部" },
  { key: "watched", label: "已看" },
  { key: "watchlist", label: "想看" },
  { key: "favorite", label: "私藏" }
];

const SORT_OPTIONS = [
  { val: "recent", label: "排序：最近修改" },
  { val: "year_desc", label: "排序：年份从新到旧" },
  { val: "year_asc", label: "排序：年份从旧到新" },
  { val: "title", label: "排序：片名 A–Z" }
];

function stripWikilink(val) {
  if (!val) return "";
  const s = String(val).trim();
  const m = s.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  return m ? (m[2] || m[1]).trim() : s;
}

function yamlString(value) {
  return JSON.stringify(String(value ?? ""));
}

function normalizeStatus(raw) {
  const v = String(raw || "").trim().toLowerCase();
  if (["watched", "sedd", "sedda", "已看", "已观", "看过", "seen", "completed"].includes(v)) return "watched";
  return "watchlist";
}

function statusLabel(key) {
  return key === "watched" ? "已看" : "想看";
}

function safeFileName(title, year) {
  let out = `${String(title || "").trim() || "未命名"}${year ? ` (${year})` : ""}`;
  out = out.replace(/\(\s*\)/g, "").replace(/\[\s*\]/g, "");
  out = out.replace(/[\\/*?:"<>|]/g, "").replace(/\s+/g, " ").trim();
  out = out.replace(/^[-–—\s]+|[-–—\s]+$/g, "").trim();
  return out || "未命名";
}

function normalizeYear(raw) {
  const v = String(raw ?? "").trim();
  return /^\d{4}$/.test(v) ? v : "";
}

function normalizeSidebarWidth(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(n)));
}

function closeAllFsDropdowns() {
  if (typeof document === "undefined") return;
  for (const el of document.querySelectorAll(".fs-dropdown.is-open")) {
    el.removeClass("is-open");
    const btn = el.querySelector(".fs-dropdown-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
}

function createFsDropdown(container, opts) {
  const wrap = container.createDiv({ cls: "fs-dropdown " + (opts.cls || "") });
  const btn = wrap.createEl("button", {
    cls: "fs-dropdown-btn",
    attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" }
  });
  if (opts.label) btn.title = opts.label;
  const labelEl = btn.createSpan({ cls: "fs-dropdown-label", text: opts.label || "" });
  btn.createSpan({ cls: "fs-dropdown-caret" });
  const menu = wrap.createDiv({ cls: "fs-dropdown-menu", attr: { role: "listbox" } });
  let selected = String(opts.value ?? "");
  let docCleanup = null;

  const refreshSelected = () => {
    for (const item of menu.querySelectorAll(".fs-dropdown-item")) {
      const isSel = item.getAttribute("data-value") === selected;
      if (isSel) item.addClass("is-selected");
      else item.removeClass("is-selected");
      item.setAttribute("aria-selected", isSel ? "true" : "false");
    }
  };
  const close = () => {
    if (!wrap.classList.contains("is-open")) return;
    wrap.removeClass("is-open");
    btn.setAttribute("aria-expanded", "false");
    if (docCleanup && typeof document !== "undefined") {
      document.removeEventListener("click", docCleanup);
      docCleanup = null;
    }
  };
  const open = () => {
    closeAllFsDropdowns();
    wrap.addClass("is-open");
    btn.setAttribute("aria-expanded", "true");
    docCleanup = (ev) => {
      if (ev && ev.target && wrap.contains(ev.target)) return;
      close();
    };
    if (typeof document !== "undefined") document.addEventListener("click", docCleanup);
  };
  btn.onclick = (ev) => {
    ev?.stopPropagation?.();
    if (wrap.classList.contains("is-open")) close();
    else open();
  };
  for (const opt of opts.options || []) {
    const item = menu.createEl("button", {
      cls: "fs-dropdown-item",
      text: opt.label,
      attr: { type: "button", role: "option", "data-value": String(opt.value) }
    });
    item.onclick = (ev) => {
      ev?.stopPropagation?.();
      selected = String(opt.value);
      labelEl.textContent = opt.label;
      btn.title = opt.label;
      refreshSelected();
      close();
      opts.onChange?.(selected);
    };
  }
  refreshSelected();
  return wrap;
}

function normalizeDateValue(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.toISOString().slice(0, 10);
  const s = String(raw).trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return s;
}

function normalizeCover(raw) {
  const v = String(raw || "").trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  const inner = v.replace(/^!?\[\[/, "").replace(/\]\]$/, "").trim();
  return inner ? `[[${inner}]]` : "";
}

function buildPosterBody(coverVal) {
  const cover = normalizeCover(coverVal);
  if (!cover) return "";
  if (/^https?:\/\//i.test(cover)) return `![封面](${cover})\n`;
  const inner = cover.replace(/^!?\[\[/, "").replace(/\]\]$/, "").trim();
  return inner ? `![[${inner}]]\n` : "";
}

function safeParseJson(resp) {
  if (!resp) return null;
  try {
    if (typeof resp.text === "string" && resp.text.trim()) return JSON.parse(resp.text);
    return resp.json || null;
  } catch (e) {
    return null;
  }
}

function detectImageExt(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 200 || arrayBuffer.byteLength > 5 * 1024 * 1024) return null;
  const b = new Uint8Array(arrayBuffer, 0, Math.min(12, arrayBuffer.byteLength));
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return "png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  return null;
}

function isDoubanImageUrl(url) {
  return /^https?:\/\/(?:[a-z0-9-]+\.)*doubanio\.com\//i.test(String(url || ""));
}

function imageRequestHeaders(url) {
  if (!isDoubanImageUrl(url)) return null;
  return {
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    Referer: "https://movie.douban.com/",
    "User-Agent": DOUBAN_UA
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const doubanImageObjectCache = new Map();
const doubanImagePending = new Map();

async function loadDoubanImageObjectUrl(url) {
  const cached = doubanImageObjectCache.get(url);
  if (cached) return cached;
  if (doubanImagePending.has(url)) return doubanImagePending.get(url);
  const task = (async () => {
    const headers = imageRequestHeaders(url);
    const resp = await requestUrl(headers ? { url, headers } : { url });
    const buffer = resp?.arrayBuffer;
    const ext = detectImageExt(buffer);
    if (!ext) throw new Error("无效的豆瓣图片");
    const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
    let out;
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof Blob !== "undefined") {
      out = URL.createObjectURL(new Blob([buffer], { type: mime }));
    } else {
      out = `data:${mime};base64,${arrayBufferToBase64(buffer)}`;
    }
    if (doubanImageObjectCache.size >= 120) {
      const oldestKey = doubanImageObjectCache.keys().next().value;
      const oldestUrl = doubanImageObjectCache.get(oldestKey);
      doubanImageObjectCache.delete(oldestKey);
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function" && String(oldestUrl).startsWith("blob:")) {
        try { URL.revokeObjectURL(oldestUrl); } catch (e) {}
      }
    }
    doubanImageObjectCache.set(url, out);
    return out;
  })();
  doubanImagePending.set(url, task);
  try { return await task; }
  finally { doubanImagePending.delete(url); }
}

function setOnlineImageSrc(imgEl, url) {
  if (!imgEl || !url) return;
  if (!isDoubanImageUrl(url)) {
    imgEl.setAttribute("src", url);
    return;
  }
  const cached = doubanImageObjectCache.get(url);
  if (cached) {
    imgEl.setAttribute("src", cached);
    return;
  }
  if (typeof imgEl.addClass === "function") imgEl.addClass("fs-image-loading");
  loadDoubanImageObjectUrl(url).then(src => {
    try {
      imgEl.setAttribute("src", src);
      if (typeof imgEl.removeClass === "function") imgEl.removeClass("fs-image-loading");
    } catch (e) {}
  }).catch(() => {
    try {
      if (typeof imgEl.removeClass === "function") imgEl.removeClass("fs-image-loading");
      if (typeof imgEl.addClass === "function") imgEl.addClass("fs-image-failed");
    } catch (e) {}
  });
}

async function convertImageToJpegBuffer(arrayBuffer, ext) {
  if (ext === "jpg") return arrayBuffer;
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Blob === "undefined") {
    throw new Error("当前环境不支持将图片转换为 JPG");
  }
  const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/webp";
  const url = URL.createObjectURL(new Blob([arrayBuffer], { type: mime }));
  try {
    const img = document.createElement("img");
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("图片解码失败"));
      img.src = url;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error("图片尺寸无效");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext && canvas.getContext("2d");
    if (!ctx) throw new Error("当前环境不支持将图片转换为 JPG");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise((resolve, reject) => {
      if (typeof canvas.toBlob !== "function") { reject(new Error("当前环境不支持将图片转换为 JPG")); return; }
      canvas.toBlob(b => b ? resolve(b) : reject(new Error("JPG 图片转换失败")), "image/jpeg", 0.88);
    });
    return await blob.arrayBuffer();
  } finally {
    try { URL.revokeObjectURL(url); } catch (e) {}
  }
}

async function downloadPosterToVault(app, folderPath, baseName, url) {
  const headers = imageRequestHeaders(url);
  const resp = await requestUrl(headers ? { url, headers } : { url });
  let buffer = resp?.arrayBuffer;
  let ext = detectImageExt(buffer);
  if (!ext) throw new Error("图片无效或超过 5 MB");
  if (ext !== "jpg") {
    buffer = await convertImageToJpegBuffer(buffer, ext);
    ext = "jpg";
  }
  const folder = String(folderPath || DEFAULT_COVERS_FOLDER).replace(/^\/+|\/+$/g, "") || DEFAULT_COVERS_FOLDER;
  const safe = String(baseName || "poster").replace(/[\\/*?:"<>|]/g, "").trim().slice(0, 120) || "poster";
  const fileName = `${safe}.${ext}`;
  await ensureVaultFolder(app, folder);
  const dest = `${folder}/${fileName}`;
  const existing = app.vault.getAbstractFileByPath(dest);
  if (existing) await app.vault.modifyBinary(existing, buffer);
  else await app.vault.createBinary(dest, buffer);
  return `[[${fileName}]]`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeDoubanCookie(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/^cookie\s*:\s*/i, "");
  return s.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function isDoubanRiskStatus(status) {
  return [403, 418, 429].includes(Number(status));
}

function looksLikeDoubanChallenge(data, resp) {
  if (Array.isArray(data)) return false;
  const text = typeof resp?.text === "string" ? resp.text : "";
  return /sec\.douban\.com|captcha|异常请求|禁止访问|检测到有异常|访问受限/i.test(text);
}

function getCachedDoubanSearch(key) {
  const hit = doubanSearchCache.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    doubanSearchCache.delete(key);
    return null;
  }
  return hit.items.map(x => ({ ...x }));
}

function doubanBlockedError(action, hasCookie, status) {
  const head = status
    ? `豆瓣限制了搜索请求（HTTP ${status}）`
    : `豆瓣暂时限制了搜索请求（${action}）`;
  const tail = hasCookie
    ? "；请稍后重试，或在设置中更新豆瓣 Cookie。"
    : "；请稍后重试，或在设置中填写豆瓣 Cookie 以降低被限流的概率。";
  return new Error(head + tail);
}

function buildDoubanResult(it, baseTitle, subTitle, year, posterUrl, sourceUrl) {
  const title = subTitle && subTitle.toLowerCase() !== baseTitle.toLowerCase() ? `${baseTitle}（${subTitle}）` : baseTitle;
  return {
    key: "douban-" + (it.id || it.url || title),
    title,
    baseTitle,
    subTitle,
    year: year ? String(year) : "",
    director: "",
    cast: "",
    posterUrl: String(posterUrl || ""),
    source: "豆瓣",
    sourceUrl: String(sourceUrl || "").split("?")[0]
  };
}

function parseDoubanSuggestItems(list) {
  const out = [];
  for (const it of Array.isArray(list) ? list : []) {
    if (!it || !it.title) continue;
    const type = String(it.type || "").toLowerCase();
    if (type && type !== "movie") continue;
    out.push(buildDoubanResult(
      it,
      String(it.title).trim(),
      String(it.sub_title || "").trim(),
      it.year,
      it.img,
      it.url
    ));
  }
  return out;
}

function extractDoubanSearchJson(html) {
  const marker = html.indexOf("window.__DATA__");
  if (marker === -1) return null;
  const start = html.indexOf("{", marker);
  if (start === -1) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); }
        catch (e) { return null; }
      }
    }
  }
  return null;
}

function splitDoubanDisplayTitle(rawTitle) {
  let raw = String(rawTitle || "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
  const ym = raw.match(/\s*[（(](\d{4})[）)]\s*$/);
  const year = ym ? ym[1] : "";
  const name = ym ? raw.slice(0, ym.index).trim() : raw;
  for (let i = 0; i < name.length - 1; i++) {
    if (!/\s/.test(name[i])) continue;
    const base = name.slice(0, i).trim();
    const suffix = name.slice(i + 1).trim();
    if (!base || !suffix) continue;
    if (/[\u3400-\u9fff]/.test(base) && /[A-Za-z]{2,}/.test(suffix)) {
      return { baseTitle: base, subTitle: suffix, year };
    }
  }
  return { baseTitle: name, subTitle: "", year };
}

function parseDoubanSearchHtml(html) {
  const data = extractDoubanSearchJson(String(html || ""));
  const items = Array.isArray(data?.items) ? data.items : [];
  const out = [];
  for (const it of items) {
    if (!it || !it.title) continue;
    const labels = Array.isArray(it.labels) ? it.labels.map(l => String(l?.text || "")) : [];
    const more = String(it.more_url || "");
    if (labels.includes("剧集") || /is_tv:'1'/.test(more)) continue;
    const parsed = splitDoubanDisplayTitle(it.title);
    if (!parsed.baseTitle) continue;
    out.push(buildDoubanResult(
      it,
      parsed.baseTitle,
      parsed.subTitle,
      parsed.year,
      it.cover_url,
      it.url
    ));
  }
  return out;
}

async function fetchDoubanSearchHtml(q, cleanCookie) {
  const waitMs = DOUBAN_MIN_INTERVAL_MS - (Date.now() - lastDoubanRequestAt);
  if (waitMs > 0) await sleep(waitMs);
  lastDoubanRequestAt = Date.now();

  const headers = {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Referer: "https://search.douban.com/",
    "User-Agent": DOUBAN_UA
  };
  if (cleanCookie) headers.Cookie = cleanCookie;

  let resp;
  try {
    resp = await requestUrl({
      url: `https://search.douban.com/movie/subject_search?search_text=${encodeURIComponent(q)}&cat=1002`,
      headers
    });
  } catch (err) {
    if (isDoubanRiskStatus(err?.status)) {
      doubanHtmlBlockedUntil = Date.now() + DOUBAN_COOLDOWN_MS;
      throw doubanBlockedError("", Boolean(cleanCookie), Number(err.status));
    }
    throw err;
  }

  const status = Number(resp?.status || 0);
  if (isDoubanRiskStatus(status)) {
    doubanHtmlBlockedUntil = Date.now() + DOUBAN_COOLDOWN_MS;
    throw doubanBlockedError("", Boolean(cleanCookie), status);
  }
  if (status >= 400) throw new Error(`豆瓣备用搜索失败（HTTP ${status}）`);

  const text = typeof resp?.text === "string" ? resp.text : "";
  if (!text.includes("window.__DATA__")) {
    if (/sec\.douban\.com|captcha|异常请求|禁止访问|检测到有异常|访问受限/i.test(text)) {
      doubanHtmlBlockedUntil = Date.now() + DOUBAN_COOLDOWN_MS;
      throw doubanBlockedError("返回了验证页面", Boolean(cleanCookie), 0);
    }
    return [];
  }
  return parseDoubanSearchHtml(text);
}

async function searchDoubanMovies(query, cookie = "") {
  const q = query.trim();
  const cacheKey = q.toLowerCase();
  const cached = getCachedDoubanSearch(cacheKey);
  if (cached) return cached;

  const cleanCookie = normalizeDoubanCookie(cookie);
  const now = Date.now();
  const suggestBlocked = now < doubanSuggestBlockedUntil;
  const htmlBlocked = now < doubanHtmlBlockedUntil;
  if (suggestBlocked && htmlBlocked) {
    const waitSec = Math.max(1, Math.ceil((Math.max(doubanSuggestBlockedUntil, doubanHtmlBlockedUntil) - now) / 1000));
    throw doubanBlockedError(`已暂停 ${waitSec} 秒`, Boolean(cleanCookie), 0);
  }

  let primary = [];
  let primaryErr = null;
  if (!suggestBlocked) {
    const waitMs = DOUBAN_MIN_INTERVAL_MS - (Date.now() - lastDoubanRequestAt);
    if (waitMs > 0) await sleep(waitMs);
    lastDoubanRequestAt = Date.now();

    const headers = {
      Accept: "application/json, text/plain, */*",
      Referer: "https://movie.douban.com/",
      "User-Agent": DOUBAN_UA
    };
    if (cleanCookie) headers.Cookie = cleanCookie;

    try {
      const resp = await requestUrl({
        url: `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(q)}`,
        headers
      });
      const status = Number(resp?.status || 0);
      if (isDoubanRiskStatus(status)) {
        doubanSuggestBlockedUntil = Date.now() + DOUBAN_COOLDOWN_MS;
        throw doubanBlockedError("", Boolean(cleanCookie), status);
      }
      if (status >= 400) throw new Error(`豆瓣请求失败（HTTP ${status}）`);
      const data = safeParseJson(resp);
      if (looksLikeDoubanChallenge(data, resp)) {
        doubanSuggestBlockedUntil = Date.now() + DOUBAN_COOLDOWN_MS;
        throw doubanBlockedError("返回了验证页面", Boolean(cleanCookie), 0);
      }
      primary = parseDoubanSuggestItems(data);
    } catch (err) {
      if (isDoubanRiskStatus(err?.status)) {
        doubanSuggestBlockedUntil = Date.now() + DOUBAN_COOLDOWN_MS;
        primaryErr = doubanBlockedError("", Boolean(cleanCookie), Number(err.status));
      } else {
        primaryErr = err;
      }
    }
  } else {
    primaryErr = doubanBlockedError("建议接口已暂停", Boolean(cleanCookie), 0);
  }

  if (primary.length) {
    doubanSearchCache.set(cacheKey, { expires: Date.now() + DOUBAN_CACHE_TTL_MS, items: primary.map(x => ({ ...x })) });
    return primary;
  }

  let fallback = [];
  if (!htmlBlocked) {
    try {
      fallback = await fetchDoubanSearchHtml(q, cleanCookie);
    } catch (err) {
      if (!primaryErr) primaryErr = err;
    }
  }

  if (fallback.length) {
    doubanSearchCache.set(cacheKey, { expires: Date.now() + DOUBAN_CACHE_TTL_MS, items: fallback.map(x => ({ ...x })) });
    return fallback;
  }
  if (primaryErr) throw primaryErr;
  doubanSearchCache.set(cacheKey, { expires: Date.now() + DOUBAN_CACHE_TTL_MS, items: [] });
  return [];
}

async function fetchDoubanDirectors(subjectUrl, cookie = "") {
  const m = String(subjectUrl || "").match(/\/subject\/(\d+)/);
  if (!m) return [];
  const id = m[1];
  const waitMs = DOUBAN_MIN_INTERVAL_MS - (Date.now() - lastDoubanRequestAt);
  if (waitMs > 0) await sleep(waitMs);
  lastDoubanRequestAt = Date.now();
  const headers = {
    Accept: "application/json, text/plain, */*",
    Referer: `https://m.douban.com/movie/subject/${id}/`,
    "User-Agent": DOUBAN_UA
  };
  const cleanCookie = normalizeDoubanCookie(cookie);
  if (cleanCookie) headers.Cookie = cleanCookie;
  const resp = await requestUrl({
    url: `https://m.douban.com/rexxar/api/v2/movie/${id}`,
    headers
  });
  const status = Number(resp?.status || 0);
  if (status >= 400) return [];
  const data = safeParseJson(resp);
  const list = Array.isArray(data?.directors) ? data.directors : [];
  return list.map(d => String(d?.name || "").trim()).filter(Boolean);
}

async function searchImdbMovies(query) {
  const cleanQ = query.trim().toLowerCase().replace(/\s+/g, "_");
  if (!cleanQ) return [];
  const firstChar = (cleanQ.match(/[a-z0-9]/) || ["x"])[0];
  const resp = await requestUrl({
    url: `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanQ)}.json`,
    headers: { Accept: "application/json" }
  });
  const data = safeParseJson(resp)?.d || [];
  const out = [];
  for (const it of data) {
    if (!it.id || !String(it.id).startsWith("tt")) continue;
    const qid = String(it.qid || it.q || "").toLowerCase();
    if (!["movie", "tvmovie", "video"].includes(qid)) continue;
    const poster = String(it.i?.imageUrl || "").replace(/_V1_\.jpg$/i, "_V1_UX500_.jpg");
    const title = it.l || "未命名";
    out.push({
      key: "imdb-" + it.id,
      title,
      baseTitle: title,
      subTitle: "",
      year: it.y ? String(it.y) : "",
      director: "",
      cast: it.s || "",
      posterUrl: poster,
      source: "IMDb",
      sourceUrl: `https://www.imdb.com/title/${it.id}/`
    });
  }
  return out;
}

function resultAliases(item) {
  const values = [item.title, item.baseTitle, item.subTitle].filter(Boolean).map(s => String(s).toLowerCase().trim());
  if (item.title) {
    const base = String(item.title).replace(/（[^）]*）\s*$/, "").trim().toLowerCase();
    const inner = (String(item.title).match(/（([^）]*)）\s*$/) || [])[1];
    if (base) values.push(base);
    if (inner) values.push(inner.trim().toLowerCase());
  }
  return [...new Set(values)];
}

function mergeSearchResults(primary, secondary) {
  const out = [];
  const seen = [];
  for (const item of [...primary, ...secondary]) {
    const aliases = resultAliases(item);
    const year = String(item.year || "");
    const duplicate = seen.some(s => s.year === year && s.aliases.some(a => aliases.includes(a)));
    if (duplicate) continue;
    out.push(item);
    seen.push({ year, aliases });
  }
  return out;
}

function titleMatchesExisting(existingTitle, resultTitle) {
  const a = String(existingTitle || "").toLowerCase().trim();
  const b = String(resultTitle || "").toLowerCase().trim();
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.length >= 3 && (a.includes(`（${b}）`) || a.includes(`(${b})`))) return true;
  if (b.length >= 6 && a.includes(b)) return true;
  return false;
}

function collectMarkdownInFolder(folder, out = []) {
  if (!folder || !Array.isArray(folder.children)) return out;
  for (const child of folder.children) {
    if (Array.isArray(child.children)) collectMarkdownInFolder(child, out);
    else if (child.extension === "md") out.push(child);
  }
  return out;
}

function collectFolderPaths(folder, out = []) {
  if (!folder || !Array.isArray(folder.children)) return out;
  for (const child of folder.children) {
    if (Array.isArray(child.children)) {
      if (child.path && child.path !== "/") out.push(child.path);
      collectFolderPaths(child, out);
    }
  }
  return out;
}

async function ensureVaultFolder(app, folderPath) {
  const parts = String(folderPath || "").split("/").filter(Boolean);
  let curr = "";
  for (const p of parts) {
    curr = curr ? `${curr}/${p}` : p;
    if (!app.vault.getAbstractFileByPath(curr)) await app.vault.createFolder(curr);
  }
}

class MyLibrarySettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName("My Library").setHeading();
    containerEl.createDiv({
      cls: "fs-settings-hint",
      text: "My Library 只管理电影笔记的 7 个中文属性：片名、导演、年份、状态（已看 / 想看）、私藏、观看日期和封面。支持在线搜索电影并一键预填新建表单。"
    });

    const datalistId = "fs-vault-folders-list";
    const datalist = containerEl.createEl("datalist", { attr: { id: datalistId } });
    collectFolderPaths(this.app.vault.getRoot())
      .sort((a, b) => a.localeCompare(b))
      .forEach(p => datalist.createEl("option", { attr: { value: p } }));

    new Setting(containerEl)
      .setName("电影笔记文件夹（.md）")
      .setDesc("观看库扫描此文件夹下的 Markdown 笔记，新建电影也保存到这里。")
      .addText(text => {
        text.setPlaceholder(DEFAULT_FILMS_FOLDER)
          .setValue(this.plugin.settings.filmsFolder || DEFAULT_FILMS_FOLDER)
          .onChange(async val => {
            this.plugin.settings.filmsFolder = val.trim() || DEFAULT_FILMS_FOLDER;
            await this.plugin.saveSettings();
          });
        text.inputEl.addClass("fs-wide-input");
        text.inputEl.setAttr("list", datalistId);
      });

    new Setting(containerEl)
      .setName("海报保存文件夹")
      .setDesc("在线搜索选择电影后，下载的海报保存到此库内文件夹。")
      .addText(text => {
        text.setPlaceholder(DEFAULT_COVERS_FOLDER)
          .setValue(this.plugin.settings.coversFolder || DEFAULT_COVERS_FOLDER)
          .onChange(async val => {
            this.plugin.settings.coversFolder = val.trim() || DEFAULT_COVERS_FOLDER;
            await this.plugin.saveSettings();
          });
        text.inputEl.addClass("fs-wide-input");
        text.inputEl.setAttr("list", datalistId);
      });

    new Setting(containerEl)
      .setName("豆瓣 Cookie（可选）")
      .setDesc("填写后，豆瓣搜索请求会携带你的登录 Cookie，降低被限流或返回空结果的可能。只发送给 movie.douban.com；不要填账号密码，只填浏览器里的 Cookie 字符串。")
      .addTextArea(text => {
        text.setPlaceholder("从浏览器复制 movie.douban.com 的 Cookie，例如 dbcl2=...; bid=...; ck=...;")
          .setValue(this.plugin.settings.doubanCookie || "")
          .onChange(async val => {
            this.plugin.settings.doubanCookie = normalizeDoubanCookie(val);
            await this.plugin.saveSettings();
          });
        text.inputEl.addClass("fs-wide-input fs-cookie-area");
        text.inputEl.setAttr("rows", "3");
        text.inputEl.setAttr("spellcheck", "false");
      });

    containerEl.createDiv({
      cls: "fs-settings-hint",
      text: "安全提示：Cookie 会明文保存在本插件的 data.json 中。如果库正在使用坚果云 / Obsidian Sync 等云同步，data.json 也会被同步到云端；建议使用小号、仅在信任的设备填写，并定期清空。填写 Cookie 只能降低触发豆瓣风控的概率，不能绕过 IP 级限流；插件已内置 1.2 秒请求间隔、5 分钟缓存、受限后冷却 60 秒并自动回退到 IMDb。"
    });

    containerEl.createDiv({
      cls: "fs-settings-hint",
      text: "状态使用「已看 / 想看」；私藏是布尔属性，通过详情侧栏的「☆ 加入私藏 / ★ 已私藏」按钮一键切换。在线搜索会合并豆瓣与 IMDb 的结果，无需 API Key；下载海报时会校验图片格式并限制在 5 MB 内，统一转换为 JPG 保存，文件名与电影笔记同名（片名 (年份)）。所有电影属性均使用中文属性名，正文仅保留海报。"
    });
  }
}

class MyLibraryView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.selectedFilter = "all";
    this.selectedDirector = "all";
    this.sortBy = "recent";
    this.searchQuery = "";
    this.compactMode = false;
    this.selectedFilmPath = null;
    this.creating = false;
    this.draft = null;
    this.onlineQuery = "";
    this.onlineResults = [];
    this.onlineLoading = false;
    this.onlineError = "";
    this.onlineWarning = "";
    this.onlineLoadedQuery = "";
  }

  getViewType() { return VIEW_TYPE_MY_LIBRARY; }
  getDisplayText() { return "My Library"; }
  getIcon() { return "film"; }

  _initMyLibraryMobileFix() {
    if (this._myLibraryMobileInit || !this.contentEl) return;
    this._myLibraryMobileInit = true;
    this.contentEl.addClass("my-library-mobile-content");
    if (typeof Platform === "undefined" || !Platform.isMobileApp) return;

    const applyBox = () => {
      const root = this.contentEl?.querySelector(".fs-root");
      if (!root) return;
      const ae = document.activeElement;
      const editing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA") && this.contentEl.contains(ae);
      if (editing) {
        const rect = this.contentEl.getBoundingClientRect();
        const padTop = parseFloat(window.getComputedStyle(this.contentEl).paddingTop) || 0;
        const top = Math.max(0, Math.floor(rect.top + padTop));
        const vv = window.visualViewport;
        const vh = vv ? (vv.height + vv.offsetTop) : window.innerHeight;
        const avail = Math.max(200, Math.floor(vh - top));
        root.addClass("my-library-kb-open");
        root.style.top = top + "px";
        root.style.height = avail + "px";
      } else {
        root.removeClass("my-library-kb-open");
        root.style.top = "";
        root.style.height = "";
      }
    };

    this.contentEl.addEventListener("focusin", (ev) => {
      const el = ev.target;
      if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) return;
      applyBox();
      setTimeout(() => {
        applyBox();
        try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
      }, 260);
    });

    this.contentEl.addEventListener("focusout", () => {
      setTimeout(applyBox, 180);
    });

    this.contentEl.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || this.creating) return;
      const el = ev.target;
      if (!el || !el.classList?.contains("fs-search")) return;
      ev.preventDefault();
      el.blur();
      this.render();
    });

    this.contentEl.addEventListener("change", (ev) => {
      if (this.creating) return;
      const el = ev.target;
      if (!el || !el.classList?.contains("fs-search")) return;
      this.render();
    });

    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", applyBox);
      this.register(() => window.visualViewport?.removeEventListener("resize", applyBox));
    }
  }

  async onOpen() {
    this._initMyLibraryMobileFix();
    this.render();
    this._renderTimer = null;
    this.registerEvent(this.app.metadataCache.on("changed", () => {
      if (this._renderTimer) window.clearTimeout(this._renderTimer);
      this._renderTimer = window.setTimeout(() => {
        this._renderTimer = null;
        if (this.containerEl && this.containerEl.isConnected && !this.contentEl?.contains(document.activeElement)) this.render();
      }, 300);
    }));
  }

  async onClose() {
    if (this._renderTimer) window.clearTimeout(this._renderTimer);
    this._renderTimer = null;
  }

  getFilms() {
    const filmsFolder = (this.plugin.settings.filmsFolder || DEFAULT_FILMS_FOLDER).replace(/^\/+|\/+$/g, "");
    const baseFolder = filmsFolder ? this.app.vault.getAbstractFileByPath(filmsFolder) : this.app.vault.getRoot();
    const films = [];
    if (!baseFolder) return films;
    for (const file of collectMarkdownInFolder(baseFolder)) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter || {};
      const rawTitle = fm[PROP.title] ?? fm.title ?? fm.titel;
      if (!rawTitle || String(rawTitle).includes("{{")) continue;
      const watchedDate = normalizeDateValue(fm[PROP.watchedDate] ?? fm.watched_date ?? fm.sett_datum ?? "");
      const rawStatus = fm[PROP.status] ?? fm.status ?? (watchedDate ? "已看" : "");
      films.push({
        file,
        path: file.path,
        titel: stripWikilink(rawTitle),
        regissor: stripWikilink(fm[PROP.director] ?? fm.director ?? fm.regissör ?? fm.skapare ?? ""),
        ar: fm[PROP.year] ?? fm.year ?? fm.år ?? "",
        statusKey: normalizeStatus(rawStatus),
        favorite: fm[PROP.favorite] === true || String(fm[PROP.favorite]).toLowerCase() === "true" || fm.favorite === true || String(fm.favorite).toLowerCase() === "true",
        watchedDate,
        cover: fm[PROP.cover] ?? fm.cover ?? fm.omslag ?? fm.poster ?? ""
      });
    }
    return films;
  }

  resolveCoverUrl(coverVal) {
    if (!coverVal) return null;
    const raw = String(coverVal).trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) return raw;
    const target = this.app.metadataCache.getFirstLinkpathDest(raw.replace(/[\[\]"]/g, "").trim(), "");
    return target ? this.app.vault.getResourcePath(target) : null;
  }

  getCoversFolder() {
    return (this.plugin.settings.coversFolder || DEFAULT_COVERS_FOLDER).replace(/^\/+|\/+$/g, "") || DEFAULT_COVERS_FOLDER;
  }

  getSidebarWidth() {
    return normalizeSidebarWidth(this.plugin.settings.sidebarWidth);
  }

  startSidebarResize(ev, side) {
    if (!ev || typeof ev.clientX !== "number") return;
    if (typeof Platform !== "undefined" && Platform.isMobileApp) return;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    const startX = ev.clientX;
    const rect = side.getBoundingClientRect ? side.getBoundingClientRect() : null;
    const startWidth = rect && rect.width ? rect.width : this.getSidebarWidth();
    const workspace = this.containerEl.querySelector(".fs-workspace");
    const available = workspace && workspace.clientWidth ? workspace.clientWidth - 80 : MAX_SIDEBAR_WIDTH;
    const maxWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, available));
    side.addClass("is-resizing");
    if (document.body) {
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    }
    const onMove = (e) => {
      const next = startWidth + (startX - e.clientX);
      const clamped = Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxWidth, Math.round(next)));
      side.style.width = `${clamped}px`;
      if (workspace) workspace.style.setProperty("--fs-sidebar-width", `${clamped}px`);
      this.plugin.settings.sidebarWidth = clamped;
    };
    const onUp = async () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      side.removeClass("is-resizing");
      if (document.body) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
      await this.plugin.saveSettings();
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
  }

  openCreate() {
    this.creating = true;
    this.selectedFilmPath = null;
    this.draft = { title: "", year: "", director: "", statusKey: "watchlist", favorite: false, watchedDate: "", cover: "", posterUrl: "", downloadPoster: true };
    this.onlineQuery = "";
    this.onlineResults = [];
    this.onlineLoading = false;
    this.onlineError = "";
    this.onlineWarning = "";
    this.onlineLoadedQuery = "";
    this.render();
  }

  async searchOnlineMovies() {
    const q = this.onlineQuery.trim();
    if (!q) {
      this.onlineError = "请输入电影名称后再搜索。";
      this.onlineWarning = "";
      this.onlineResults = [];
      this.render();
      return;
    }
    this.onlineLoading = true;
    this.onlineError = "";
    this.onlineWarning = "";
    this.onlineResults = [];
    this.onlineLoadedQuery = q;
    this.render();
    let results = [];
    let error = "";
    const cookie = this.plugin.settings.doubanCookie || "";
    const settled = await Promise.allSettled([searchDoubanMovies(q, cookie), searchImdbMovies(q)]);
    const errors = [];
    const douban = settled[0].status === "fulfilled" ? settled[0].value : (errors.push(settled[0].reason), []);
    const imdb = settled[1].status === "fulfilled" ? settled[1].value : (errors.push(settled[1].reason), []);
    results = mergeSearchResults(douban, imdb);
    if (results.length && settled[0].status === "rejected") {
      const reason = settled[0].reason?.message || String(settled[0].reason);
      this.onlineWarning = `豆瓣搜索暂不可用（${reason}），当前显示 IMDb 结果。`;
    }
    if (!results.length && errors.length) {
      const firstError = errors[0];
      error = "搜索失败：" + (firstError?.message || String(firstError));
    }
    if (results.length) {
      const existingFilms = this.getFilms();
      results = results.map(r => ({
        ...r,
        exists: existingFilms.some(f => String(f.ar) === String(r.year) && resultAliases(r).some(alias => titleMatchesExisting(f.titel, alias)))
      }));
      this.onlineResults = results.slice(0, 16);
      this.onlineError = "";
    } else if (!error) {
      this.onlineError = `未找到与“${q}”相关的电影，可直接在下方手动填写。`;
    } else {
      this.onlineError = error;
    }
    this.onlineLoading = false;
    this.render();
  }

  selectOnlineResult(item) {
    if (!item || item.exists) return;
    const shouldLoadDirectors = item.source === "豆瓣" && !item.director && item.sourceUrl;
    this.draft = {
      ...this.draft,
      title: item.title || "",
      year: item.year || "",
      director: item.director || "",
      cover: "",
      posterUrl: item.posterUrl || "",
      downloadPoster: true,
      selectedKey: item.key || "",
      selectedSource: item.source || "在线",
      directorLoading: Boolean(shouldLoadDirectors)
    };
    this._directorPromise = null;
    this.render();
    if (!shouldLoadDirectors) return;
    const selectedKey = item.key || "";
    const finish = () => {
      if (!this.draft || this.draft.selectedKey !== selectedKey) return;
      this.draft.directorLoading = false;
      const input = this.contentEl.querySelector('.fs-preview-fields input[data-draft-field="director"]');
      if (input) input.setAttribute("placeholder", "多位导演用 / 分隔");
    };
    this._directorPromise = fetchDoubanDirectors(item.sourceUrl, this.plugin.settings.doubanCookie || "")
      .then(names => {
        finish();
        if (!this.draft || this.draft.selectedKey !== selectedKey) return;
        const text = names.join(" / ");
        if (text && !String(this.draft.director || "").trim()) {
          this.draft.director = text;
          const input = this.contentEl.querySelector('.fs-preview-fields input[data-draft-field="director"]');
          if (input) input.value = text;
        }
      })
      .catch(() => { finish(); })
      .finally(() => { this._directorPromise = null; });
  }

  buildFilmNoteData(item) {
    const folderPath = (this.plugin.settings.filmsFolder || DEFAULT_FILMS_FOLDER).replace(/^\/+|\/+$/g, "") || DEFAULT_FILMS_FOLDER;
    const title = String(item.title || "").trim() || "未命名";
    const year = normalizeYear(item.year);
    const safe = safeFileName(title, year);
    const filePath = `${folderPath}/${safe}.md`;
    const director = String(item.director || "").trim();
    const favorited = Boolean(item.favorite);
    const statusYaml = item.statusKey === "watched" ? "已看" : "想看";
    const cover = normalizeCover(item.cover);
    const fmLines = [
      "---",
      `${PROP.title}: ${yamlString(title)}`,
      `${PROP.director}: ${yamlString(director)}`,
      `${PROP.year}: ${year || '""'}`,
      `${PROP.status}: ${yamlString(statusYaml)}`,
      `${PROP.favorite}: ${favorited ? "true" : "false"}`,
      `${PROP.watchedDate}: ${yamlString(normalizeDateValue(item.watchedDate || ""))}`,
      `${PROP.cover}: ${yamlString(cover)}`,
      "---"
    ];
    const body = buildPosterBody(cover);
    return { folderPath, safeFileName: safe, filePath, content: fmLines.join("\n") + "\n\n" + body };
  }

  render(preserveScroll = true) {
    const prevMain = this.containerEl.querySelector(".fs-main");
    const prevSide = this.containerEl.querySelector(".fs-sidebar");
    const mainScrollTop = prevMain ? prevMain.scrollTop || 0 : 0;
    const sideScrollTop = prevSide ? prevSide.scrollTop || 0 : 0;

    const container = this.containerEl.children[1];
    container.empty();
    const root = container.createDiv({ cls: "fs-root" });
    const topbar = root.createDiv({ cls: "fs-topbar" });
    const brand = topbar.createDiv({ cls: "fs-brand" });
    brand.createDiv({ cls: "fs-logo", text: "🎬" });
    brand.createSpan({ text: "My Library" });
    topbar.createDiv({ cls: "fs-topbar-sub", text: "本地优先的私人电影库" });
    const workspace = root.createDiv({ cls: "fs-workspace" });
    const main = workspace.createDiv({ cls: "fs-main" });
    if (this.creating) this.renderCreate(main);
    else this.renderLibrary(main, workspace);

    const newMain = container.querySelector(".fs-main");
    if (newMain) newMain.scrollTop = this.creating ? 0 : (preserveScroll ? mainScrollTop : 0);
    const newSide = container.querySelector(".fs-sidebar");
    if (newSide && preserveScroll) newSide.scrollTop = sideScrollTop;
  }

  syncSelectedCards() {
    for (const selector of [".fs-card", ".fs-compact-row"]) {
      for (const el of this.containerEl.querySelectorAll(selector)) {
        if (el.getAttribute("data-path") === this.selectedFilmPath) el.addClass("selected");
        else el.removeClass("selected");
      }
    }
  }

  openFilmDetail(path) {
    const films = this.getFilms();
    const film = films.find(f => f.path === path);
    if (!film) return;
    this.selectedFilmPath = path;
    this.syncSelectedCards();
    const workspace = this.containerEl.querySelector(".fs-workspace");
    if (!workspace) { this.render(); return; }
    const oldSide = workspace.querySelector(".fs-sidebar");
    if (oldSide) oldSide.remove();
    const oldResizer = workspace.querySelector(".fs-side-resizer");
    if (oldResizer) oldResizer.remove();
    this.renderSidebar(workspace, film);
  }

  closeFilmDetail() {
    this.selectedFilmPath = null;
    this.syncSelectedCards();
    for (const sel of [".fs-sidebar", ".fs-side-resizer"]) {
      const el = this.containerEl.querySelector(sel);
      if (el) el.remove();
    }
  }

  renderLibrary(main, workspace) {
    const allFilms = this.getFilms();
    const watchedCount = allFilms.filter(f => f.statusKey === "watched").length;
    const watchlistCount = allFilms.filter(f => f.statusKey === "watchlist").length;
    const favoriteCount = allFilms.filter(f => f.favorite).length;

    const headerRow = main.createDiv({ cls: "fs-header-row" });
    const headerLeft = headerRow.createDiv({ cls: "fs-header-left" });
    headerLeft.createEl("h2", { text: "观影库" });
    headerLeft.createDiv({ cls: "fs-summary", text: `我的私人电影库 · 共 ${allFilms.length} 部` });
    headerRow.createEl("button", { cls: "fs-btn fs-btn-accent fs-new-btn", text: "+ 新建电影" }).onclick = () => this.openCreate();

    if (!allFilms.length) {
      main.createDiv({ cls: "fs-empty-msg", text: "还没有电影。点击“+ 新建电影”添加第一部，或检查设置中的电影笔记文件夹。" });
      return;
    }

    const controls = main.createDiv({ cls: "fs-controls-row" });
    const inp = controls.createEl("input", {
      cls: "fs-search",
      attr: { type: "text", placeholder: "搜索片名、导演或年份…", value: this.searchQuery }
    });
    let isComposing = false;
    let skipNextInput = false;
    const rerenderSearch = () => {
      if (this.creating) return;
      this.render();
      const el = this.containerEl.querySelector(".fs-search");
      if (el) {
        el.focus();
        const len = el.value.length;
        try { el.setSelectionRange(len, len); } catch (e) {}
      }
    };
    inp.addEventListener("compositionstart", () => { isComposing = true; });
    inp.addEventListener("compositionend", (e) => {
      isComposing = false;
      skipNextInput = true;
      window.setTimeout(() => { skipNextInput = false; }, 0);
      this.searchQuery = e.target.value;
      if (typeof Platform !== "undefined" && Platform.isMobileApp) return;
      rerenderSearch();
    });
    inp.oninput = (e) => {
      this.searchQuery = e.target.value;
      if (isComposing || e.isComposing || skipNextInput) return;
      if (typeof Platform !== "undefined" && Platform.isMobileApp) return;
      rerenderSearch();
    };

    createFsDropdown(controls, {
      cls: "fs-sort-dropdown",
      label: (SORT_OPTIONS.find(o => o.val === this.sortBy) || SORT_OPTIONS[0]).label,
      value: this.sortBy,
      options: SORT_OPTIONS.map(o => ({ value: o.val, label: o.label })),
      onChange: (val) => { this.sortBy = val; this.render(); }
    });

    controls.createEl("button", {
      cls: "fs-btn",
      text: this.compactMode ? "🔲 海报网格" : "☰ 紧凑列表"
    }).onclick = () => { this.compactMode = !this.compactMode; this.render(); };

    const filterBar = main.createDiv({ cls: "fs-filter-row" });
    const pills = filterBar.createDiv({ cls: "fs-pills" });
    const countFor = (key) => {
      if (key === "watched") return watchedCount;
      if (key === "watchlist") return watchlistCount;
      if (key === "favorite") return favoriteCount;
      return allFilms.length;
    };
    for (const def of FILTER_OPTIONS) {
      pills.createDiv({
        cls: "fs-pill" + (this.selectedFilter === def.key ? " active" : ""),
        text: `${def.label} ${countFor(def.key)}`
      }).onclick = () => { this.selectedFilter = def.key; this.render(); };
    }

    const directors = [...new Set(allFilms.map(f => f.regissor).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    if (this.selectedDirector !== "all" && !directors.includes(this.selectedDirector)) this.selectedDirector = "all";
    createFsDropdown(filterBar, {
      cls: "fs-director-dropdown",
      label: this.selectedDirector === "all" ? "全部导演" : this.selectedDirector,
      value: this.selectedDirector,
      options: [{ value: "all", label: "全部导演" }, ...directors.map(d => ({ value: d, label: d }))],
      onChange: (val) => { this.selectedDirector = val; this.render(); }
    });

    const q = this.searchQuery.trim().toLowerCase();
    const filtered = allFilms.filter(f => {
      if (this.selectedFilter === "watched" && f.statusKey !== "watched") return false;
      if (this.selectedFilter === "watchlist" && f.statusKey !== "watchlist") return false;
      if (this.selectedFilter === "favorite" && !f.favorite) return false;
      if (this.selectedDirector !== "all" && f.regissor !== this.selectedDirector) return false;
      if (q) {
        const hay = `${f.titel} ${f.regissor} ${f.ar} ${f.watchedDate}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (this.sortBy === "title") return a.titel.localeCompare(b.titel, "zh-Hans-CN");
      if (this.sortBy === "year_desc") return (Number(b.ar) || 0) - (Number(a.ar) || 0);
      if (this.sortBy === "year_asc") return (Number(a.ar) || 9999) - (Number(b.ar) || 9999);
      return (b.file.stat?.mtime || 0) - (a.file.stat?.mtime || 0);
    });

    if (!filtered.length) {
      main.createDiv({ cls: "fs-empty-msg", text: "没有符合当前筛选条件的电影。" });
    } else if (!this.compactMode) {
      const grid = main.createDiv({ cls: "fs-grid" });
      for (const f of filtered) {
        const card = grid.createDiv({ cls: "fs-card" + (this.selectedFilmPath === f.path ? " selected" : "") + (f.statusKey === "watched" ? " is-watched" : " is-watchlist") });
        card.setAttribute("data-path", f.path);
        card.onclick = () => this.openFilmDetail(f.path);
        const cov = card.createDiv({ cls: "fs-cover" });
        const url = this.resolveCoverUrl(f.cover);
        if (url) {
          const img = cov.createEl("img");
          setOnlineImageSrc(img, url);
        }
        else cov.createDiv({ cls: "fs-cover-placeholder", text: `🎬\n${f.titel}` });
        if (f.favorite) cov.createDiv({ cls: "fs-badge-top", text: "★ 私藏" });
        card.createDiv({ cls: "fs-card-title", text: f.titel });
        card.createDiv({ cls: "fs-card-sub", text: [f.ar, f.regissor].filter(Boolean).join(" · ") || "未填写导演" });
        card.createDiv({ cls: "fs-card-meta", text: `${statusLabel(f.statusKey)}${f.watchedDate ? ` · ${f.watchedDate}` : ""}` });
      }
    } else {
      const list = main.createDiv({ cls: "fs-compact-list" });
      for (const f of filtered) {
        const row = list.createDiv({ cls: "fs-compact-row" + (this.selectedFilmPath === f.path ? " selected" : "") });
        row.setAttribute("data-path", f.path);
        row.onclick = () => this.openFilmDetail(f.path);
        row.createDiv({ text: `${f.titel}${f.ar ? ` (${f.ar})` : ""} — ${f.regissor || "未填写导演"}` });
        row.createDiv({ text: `${statusLabel(f.statusKey)}${f.watchedDate ? ` · ${f.watchedDate}` : ""}${f.favorite ? " | ★ 私藏" : ""}` });
      }
    }

    const sel = allFilms.find(f => f.path === this.selectedFilmPath);
    if (sel) this.renderSidebar(workspace, sel);
  }

  renderSidebar(workspace, film) {
    const sideWidth = this.getSidebarWidth();
    workspace.style.setProperty("--fs-sidebar-width", `${sideWidth}px`);
    const resizer = workspace.createDiv({ cls: "fs-side-resizer", attr: { title: "拖动调整详情栏宽度（双击恢复默认）" } });
    const side = workspace.createDiv({ cls: "fs-sidebar" });
    side.style.width = `${sideWidth}px`;
    resizer.onpointerdown = (ev) => this.startSidebarResize(ev, side);
    resizer.ondblclick = async () => {
      side.style.width = `${DEFAULT_SIDEBAR_WIDTH}px`;
      workspace.style.setProperty("--fs-sidebar-width", `${DEFAULT_SIDEBAR_WIDTH}px`);
      this.plugin.settings.sidebarWidth = DEFAULT_SIDEBAR_WIDTH;
      await this.plugin.saveSettings();
    };
    const sideHead = side.createDiv({ cls: "fs-side-head" });
    sideHead.createSpan({ cls: "fs-side-heading", text: "影片详情" });
    const closeBtn = sideHead.createEl("button", {
      cls: "fs-side-close",
      text: "✕",
      attr: { type: "button", "aria-label": "关闭详情", title: "关闭详情" }
    });
    closeBtn.onclick = () => this.closeFilmDetail();

    const top = side.createDiv({ cls: "fs-side-top" });
    const cov = top.createDiv({ cls: "fs-side-cover" });
    const url = this.resolveCoverUrl(film.cover);
    if (url) {
      const img = cov.createEl("img");
      setOnlineImageSrc(img, url);
    }
    else cov.createSpan({ text: "🎬" });

    const info = top.createDiv({ cls: "fs-side-info" });
    info.createEl("h3", { text: film.titel });
    info.createEl("p", { cls: "fs-side-meta", text: [film.ar, film.regissor].filter(Boolean).join(" · ") || "未填写导演" });
    const badges = info.createDiv({ cls: "fs-side-badges" });
    badges.createSpan({
      cls: "fs-side-status " + (film.statusKey === "watched" ? "is-watched" : "is-watchlist"),
      text: statusLabel(film.statusKey)
    });

    const openBtn = side.createEl("button", { cls: "fs-btn fs-side-open", text: "打开笔记" });
    openBtn.setAttribute("title", "在新标签页打开电影笔记");
    openBtn.onclick = () => this.app.workspace.getLeaf("tab").openFile(film.file);

    side.createDiv({ cls: "fs-side-divider" });
    const grid = side.createDiv({ cls: "fs-field-grid fs-side-fields" });

    const stF = grid.createDiv({ cls: "fs-field" });
    stF.createEl("label", { text: "状态" });
    const statusSeg = stF.createDiv({ cls: "fs-status-seg" });
    [{ key: "watchlist", label: "想看" }, { key: "watched", label: "已看" }].forEach(o => {
      const active = film.statusKey === o.key;
      const b = statusSeg.createEl("button", {
        cls: "fs-seg-btn" + (active ? " active" : ""),
        text: o.label,
        attr: { type: "button", "aria-pressed": active ? "true" : "false" }
      });
      b.onclick = async () => {
        if (film.statusKey === o.key) return;
        const next = o.key === "watched" ? "已看" : "想看";
        await this.app.fileManager.processFrontMatter(film.file, (fm) => { fm[PROP.status] = next; });
        this.render();
      };
    });

    const favF = grid.createDiv({ cls: "fs-field" });
    favF.createEl("label", { text: "私藏" });
    const favRow = favF.createDiv({ cls: "fs-fav-row" });
    const favBtn = favRow.createEl("button", {
      cls: "fs-fav-btn" + (film.favorite ? " is-active" : ""),
      attr: {
        type: "button",
        "aria-pressed": film.favorite ? "true" : "false",
        "aria-label": film.favorite ? "取消私藏" : "加入私藏",
        title: film.favorite ? "点击取消私藏" : "点击加入私藏"
      }
    });
    favBtn.createSpan({ cls: "fs-fav-box" });
    favRow.createSpan({ cls: "fs-fav-text", text: film.favorite ? "已私藏" : "加入私藏" });
    favBtn.onclick = async () => {
      const next = !film.favorite;
      await this.app.fileManager.processFrontMatter(film.file, (fm) => {
        fm[PROP.favorite] = next;
      });
      this.render();
    };

    const dF = grid.createDiv({ cls: "fs-field" });
    dF.createEl("label", { text: "观看日期" });
    const dateInput = dF.createEl("input", { attr: { type: "date", value: film.watchedDate || "" } });
    dateInput.onchange = async (e) => {
      await this.app.fileManager.processFrontMatter(film.file, (fm) => {
        fm[PROP.watchedDate] = normalizeDateValue(e.target.value);
      });
      this.render();
    };
  }

  renderCreate(main) {
    const draft = this.draft;
    const wrap = main.createDiv({ cls: "fs-create-wrap" });
    const header = wrap.createDiv({ cls: "fs-header-row" });
    header.createEl("button", { cls: "fs-btn", text: "← 返回" }).onclick = () => {
      this.creating = false;
      this.draft = null;
      this.render();
    };
    header.createEl("h2", { text: "新建电影" });

    // ---------- 在线搜索 ----------
    const searchPanel = wrap.createDiv({ cls: "fs-online-panel" });
    searchPanel.createDiv({ cls: "fs-online-heading", text: "🌐 在线搜索电影" });
    const searchControls = searchPanel.createDiv({ cls: "fs-controls-row" });
    const searchInput = searchControls.createEl("input", {
      cls: "fs-search",
      attr: { type: "text", placeholder: "输入电影名称，按回车或点击搜索…", value: this.onlineQuery }
    });
    searchInput.oninput = (e) => { this.onlineQuery = e.target.value; };
    searchInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        this.searchOnlineMovies();
      }
    };
    searchControls.createEl("button", {
      cls: "fs-btn fs-btn-accent",
      text: this.onlineLoading ? "搜索中…" : "🔍 搜索"
    }).onclick = () => this.searchOnlineMovies();
    searchPanel.createDiv({ cls: "fs-online-hint", text: "同时搜索豆瓣与 IMDb（无需 API Key；可在插件设置中填写豆瓣 Cookie 以降低被限流的概率）；点击结果即可预填下方表单，中文片名可直接编辑。" });
    if (this.onlineWarning) {
      searchPanel.createDiv({ cls: "fs-online-warning", text: "⚠️ " + this.onlineWarning });
    }

    if (this.onlineLoading) {
      searchPanel.createDiv({ cls: "fs-empty-msg", text: "正在搜索电影…" });
    } else if (this.onlineError) {
      searchPanel.createDiv({ cls: "fs-empty-msg", text: this.onlineError });
    } else if (this.onlineResults.length) {
      const grid = searchPanel.createDiv({ cls: "fs-online-grid" });
      for (const item of this.onlineResults) {
        const selected = Boolean(draft.selectedKey && draft.selectedKey === item.key);
        const card = grid.createDiv({
          cls: "fs-online-card" + (item.exists ? " is-existing" : "") + (selected ? " selected" : "")
        });
        const cov = card.createDiv({ cls: "fs-online-cover" });
        if (item.posterUrl) {
          const img = cov.createEl("img");
          setOnlineImageSrc(img, item.posterUrl);
        }
        else cov.setText("🎬");
        const body = card.createDiv({ cls: "fs-online-body" });
        body.createDiv({ cls: "fs-online-title", text: item.title });
        body.createDiv({ cls: "fs-online-meta", text: [item.year, item.cast].filter(Boolean).join(" • ") || item.source });
        body.createDiv({ cls: "fs-online-meta fs-online-source", text: item.source });
        const btn = body.createEl("button", {
          cls: "fs-btn fs-card-cta " + (item.exists || selected ? "" : "fs-btn-accent"),
          text: item.exists ? "已在库中" : (selected ? "已选择" : "选择")
        });
        if (item.exists) {
          btn.setAttribute("disabled", "");
        } else {
          btn.onclick = (e) => { e?.stopPropagation?.(); this.selectOnlineResult(item); };
          card.onclick = () => this.selectOnlineResult(item);
        }
      }
    }

    // ---------- 表单 ----------
    const card = wrap.createDiv({ cls: "fs-preview-card" });
    card.createDiv({ cls: "fs-online-heading", text: "✏️ 电影信息（可手动修改）" });
    if (draft.selectedKey) {
      const selectedResult = this.onlineResults.find(r => r.key === draft.selectedKey);
      card.createDiv({
        cls: "fs-selected-hint",
        text: `已选择：${draft.title}${draft.year ? ` (${draft.year})` : ""}${selectedResult ? ` · 来源 ${selectedResult.source}` : ""}`
      });
    }

    const pathBox = card.createDiv({ cls: "fs-preview-path" });
    const updatePath = () => {
      const built = this.buildFilmNoteData(draft);
      const exists = Boolean(this.app.vault.getAbstractFileByPath(built.filePath));
      pathBox.setText((exists ? "⚠️ 已存在：" : "📄 文件：") + built.filePath);
    };

    const fields = card.createDiv({ cls: "fs-field-grid fs-preview-fields" });
    const addInput = (label, key, type = "text", extra = {}) => {
      const f = fields.createDiv({ cls: "fs-field" });
      f.createEl("label", { text: label });
      const input = f.createEl("input", { attr: { type, value: draft[key] ?? "", ...extra } });
      input.setAttribute("data-draft-field", key);
      input.oninput = (e) => { draft[key] = e.target.value; updatePath(); };
      return input;
    };

    addInput("片名", "title");
    addInput("年份", "year", "number", { min: "1888", max: "2100", placeholder: "例如 2026" });
    addInput("导演", "director", "text", { placeholder: draft.directorLoading ? "正在识别导演…" : "多位导演用 / 分隔" });

    const stF = fields.createDiv({ cls: "fs-field" });
    stF.createEl("label", { text: "状态" });
    const stS = stF.createDiv({ cls: "fs-status-seg" });
    [{ key: "watchlist", label: "想看" }, { key: "watched", label: "已看" }].forEach(o => {
      const segBtn = stS.createEl("button", {
        cls: "fs-seg-btn" + (o.key === draft.statusKey ? " active" : ""),
        text: o.label,
        attr: { type: "button", "aria-pressed": o.key === draft.statusKey ? "true" : "false" }
      });
      segBtn.onclick = () => {
        draft.statusKey = o.key;
        for (const b of stS.querySelectorAll(".fs-seg-btn")) {
          const active = b === segBtn;
          if (active) b.addClass("active"); else b.removeClass("active");
          b.setAttribute("aria-pressed", active ? "true" : "false");
        }
      };
    });

    const favF = fields.createDiv({ cls: "fs-field" });
    favF.createEl("label", { text: "私藏" });
    const favRow = favF.createDiv({ cls: "fs-fav-row" });
    const favBtn = favRow.createEl("button", {
      cls: "fs-fav-btn" + (draft.favorite ? " is-active" : ""),
      attr: {
        type: "button",
        "aria-pressed": draft.favorite ? "true" : "false",
        "aria-label": draft.favorite ? "取消私藏" : "加入私藏",
        title: draft.favorite ? "点击取消私藏" : "点击加入私藏"
      }
    });
    favBtn.createSpan({ cls: "fs-fav-box" });
    const favText = favRow.createSpan({ cls: "fs-fav-text", text: draft.favorite ? "已私藏" : "加入私藏" });
    favBtn.onclick = () => {
      draft.favorite = !draft.favorite;
      if (draft.favorite) favBtn.addClass("is-active");
      else favBtn.removeClass("is-active");
      favBtn.setAttribute("aria-pressed", draft.favorite ? "true" : "false");
      favBtn.setAttribute("aria-label", draft.favorite ? "取消私藏" : "加入私藏");
      favBtn.setAttribute("title", draft.favorite ? "点击取消私藏" : "点击加入私藏");
      favText.textContent = draft.favorite ? "已私藏" : "加入私藏";
    };

    const dF = fields.createDiv({ cls: "fs-field" });
    dF.createEl("label", { text: "观看日期（可选）" });
    const dateInput = dF.createEl("input", { attr: { type: "date" } });
    dateInput.onchange = (e) => { draft.watchedDate = e.target.value; };

    addInput("海报（可选）", "cover", "text", {
      placeholder: draft.posterUrl ? "留空则使用上方在线海报" : "本地图片文件名，可留空"
    });

    if (draft.posterUrl) {
      const posterRow = card.createDiv({ cls: "fs-poster-choice" });
      const thumb = posterRow.createDiv({ cls: "fs-poster-thumb" });
      const thumbImg = thumb.createEl("img");
      setOnlineImageSrc(thumbImg, draft.posterUrl);
      const meta = posterRow.createDiv({ cls: "fs-poster-meta" });
      meta.createDiv({ cls: "fs-poster-title", text: "已附带在线海报" });
      const chkRow = meta.createEl("label", { cls: "fs-checkbox-row" });
      const chk = chkRow.createEl("input", { attr: { type: "checkbox" } });
      chk.checked = draft.downloadPoster !== false;
      chk.onchange = (e) => { draft.downloadPoster = Boolean(e.target.checked); };
      chkRow.createSpan({ text: `下载海报到本地（${this.getCoversFolder()}）` });
      meta.createDiv({ cls: "fs-poster-hint", text: "取消勾选则直接把在线海报链接作为封面；若填写了上方海报文件名，则优先生效。" });
    }

    updatePath();

    card.createEl("button", { cls: "fs-btn fs-btn-accent fs-btn-create", text: "✓ 创建电影" }).onclick = async () => {
      const title = draft.title.trim();
      if (!title) { new Notice("请输入片名。"); return; }
      if (draft.directorLoading && this._directorPromise) {
        try { await this._directorPromise; } catch (e) {}
      }
      const built = this.buildFilmNoteData(draft);
      if (this.app.vault.getAbstractFileByPath(built.filePath)) {
        new Notice("已存在同名笔记，未创建。");
        return;
      }
      let finalCover = String(draft.cover || "").trim();
      if (!finalCover && draft.posterUrl) {
        if (draft.downloadPoster !== false) {
          try {
            finalCover = await downloadPosterToVault(this.app, this.getCoversFolder(), built.safeFileName, draft.posterUrl);
          } catch (e) {
            finalCover = draft.posterUrl;
            new Notice("海报下载失败，已改用在线海报链接。");
          }
        } else {
          finalCover = draft.posterUrl;
        }
      }
      const finalBuilt = finalCover !== draft.cover ? this.buildFilmNoteData({ ...draft, cover: finalCover }) : built;
      await ensureVaultFolder(this.app, finalBuilt.folderPath);
      const file = await this.app.vault.create(finalBuilt.filePath, finalBuilt.content);
      new Notice(`已添加到 My Library：${title}`);
      this.creating = false;
      this.draft = null;
      this.onlineQuery = "";
      this.onlineResults = [];
      this.onlineLoading = false;
      this.onlineError = "";
      this.onlineWarning = "";
      this.onlineLoadedQuery = "";
      this.selectedFilmPath = file.path;
      this.render();
    };
  }
}

module.exports = class MyLibraryPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE_MY_LIBRARY, (leaf) => new MyLibraryView(leaf, this));
    this.addSettingTab(new MyLibrarySettingTab(this.app, this));
    this.addRibbonIcon("film", "打开 My Library", () => this.activateView());
    this.addCommand({ id: "open-library", name: "打开观影库", callback: () => this.activateView() });
  }

  async loadSettings() {
    const data = await this.loadData() || {};
    this.settings = {
      filmsFolder: data.filmsFolder || DEFAULT_FILMS_FOLDER,
      coversFolder: data.coversFolder || DEFAULT_COVERS_FOLDER,
      doubanCookie: normalizeDoubanCookie(data.doubanCookie || ""),
      sidebarWidth: normalizeSidebarWidth(data.sidebarWidth)
    };
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async activateView() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MY_LIBRARY);
    if (leaves.length > 0) { this.app.workspace.revealLeaf(leaves[0]); return; }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_MY_LIBRARY, active: true });
    this.app.workspace.revealLeaf(leaf);
  }
};
