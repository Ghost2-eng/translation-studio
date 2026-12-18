/* ============================================================
   app.js — استوديو الترجمة الاحترافي — Made By BLack
   كل المنطق جوه المتصفح: تخزين محلي، نداءات API، بناء الملفات.
   ============================================================ */

import {
  LANGS, DOMAINS, TONES, FORMALITY, STYLE_MODES, VARIANTS, CATEGORIES, SEVERITY,
  langLabel, domainLabel, toneLabel, formalityLabel, styleModeLabel, variantLabel,
  categoryLabel, severityLabel, countWords, escapeHtml, parseJsonLoose, diffHtml,
  buildDocx, buildProjectTxt, buildReviewTxt, projectToDocxBlocks, reviewToDocxBlocks, zipStore,
  slugify, estimateTokens, projectMetaLines, analysisLines,
} from "./lib.js";
import { PROFILES, profileFor } from "./glossary.js";

/* ------------------------------------------------------------
   1) ثوابت وإعدادات
   ------------------------------------------------------------ */

const LS_SETTINGS = "translationStudio.settings.v1";
const DB_NAME = "translationStudio";
const DB_VERSION = 1;
const STORE = "projects";

const WORKER_BASE = "https://translation-studio-proxy.bookingzone11.workers.dev";
const WORKER_DEFAULT_MODEL = "llama-3.3-70b-versatile";

const PRESETS = {
  groq: { baseUrl: "https://api.groq.com/openai/v1" },
  openai: { baseUrl: "https://api.openai.com/v1" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1" },
  custom: { baseUrl: "" },
};

const STATUS = {
  draft: "مسودة",
  analyzed: "تم التحليل",
  translated: "مترجم",
  reviewed: "مراجَع",
};

const DEFAULT_SETTINGS = { preset: "custom", baseUrl: WORKER_BASE + "/v1", apiKey: "", model: WORKER_DEFAULT_MODEL };

const state = {
  settings: { ...DEFAULT_SETTINGS },
  project: null,
  variant: "natural",
  reviewFilter: "all",
  view: "new",
  models: [],
  busy: false,
};

/* ------------------------------------------------------------
   2) أدوات DOM صغيرة
   ------------------------------------------------------------ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const RLM = "\u200F";

function toast(message, kind = "") {
  const wrap = $("#toasts");
  if (!wrap) return;
  const last = wrap.lastElementChild;
  if (last && last.textContent === message) return;
  while (wrap.children.length >= 2) wrap.firstElementChild.remove();
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : "");
  el.textContent = typeof t === "function" ? t(message) : message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity .25s";
    setTimeout(() => el.remove(), 260);
  }, kind === "error" ? 5000 : 2200);
}

function banner(kind, message, { detail = "", actions = [] } = {}) {
  const el = document.createElement("div");
  el.className = "banner " + kind;
  const body = document.createElement("div");
  body.style.minWidth = "0";
  const p = document.createElement("div");
  p.textContent = typeof t === "function" ? t(message) : message;
  body.appendChild(p);
  if (detail) {
    const pre = document.createElement("pre");
    pre.textContent = detail;
    body.appendChild(pre);
  }
  if (actions.length) {
    const row = document.createElement("div");
    row.className = "btn-row";
    for (const a of actions) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ghost small";
      b.textContent = a.label;
      b.addEventListener("click", a.onClick);
      row.appendChild(b);
    }
    body.appendChild(row);
  }
  el.appendChild(body);
  return el;
}

function loadingRow(text) {
  const el = document.createElement("div");
  el.className = "loading";
  el.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
  const span = document.createElement("span");
  span.textContent = typeof t === "function" ? t(text) : text;
  el.appendChild(span);
  return el;
}

function setBusy(on, label) {
  state.busy = on;
  document.body.style.cursor = on ? "progress" : "";
  const btnAnalyze = $("#btnAnalyze");
  if (btnAnalyze) btnAnalyze.disabled = on;
  for (const id of ["#btnTranslate", "#btnReview", "#btnTest", "#btnFetchModels"]) {
    const b = $(id);
    if (b) b.disabled = on;
  }
  if (on && label) toast(label);
}

/* ------------------------------------------------------------
   3) الإعدادات (localStorage)
   ------------------------------------------------------------ */

function loadSettings() {
  try {
    const raw = localStorage.getItem(LS_SETTINGS);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      preset: PRESETS[parsed.preset] ? parsed.preset : "groq",
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : PRESETS.groq.baseUrl,
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      model: typeof parsed.model === "string" ? parsed.model : "",
    };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(next) {
  state.settings = { ...state.settings, ...next };
  try {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings));
  } catch (err) {
    toast("مش قادر أحفظ الإعدادات في المتصفح: " + (err && err.message ? err.message : err), "error");
  }
  renderKeyState();
  renderEndpointPreview();
}

function settingsReady() {
  const s = state.settings;
  return Boolean(s.baseUrl && s.model && (s.apiKey || usesReadyServer(s.baseUrl)));
}

function settingsProblem() {
  const s = state.settings;
  if (!s.baseUrl) return "عنوان الـAPI فاضي. افتح الإعدادات وحدّد عنوان المزوّد.";
  if (!s.apiKey && !usesReadyServer(s.baseUrl)) return "مفيش مفتاح API محفوظ. افتح الإعدادات وأدخل المفتاح.";
  if (!s.model) return "مفيش موديل محدد. اضغط «جلب الموديلات» واختار موديل.";
  return "";
}

function renderKeyState() {
  const el = $("#keyState");
  if (!el) return;
  const problem = settingsProblem();
  if (problem) {
    el.innerHTML = "";
    el.appendChild(
      banner("info", problem, {
        actions: [{ label: "افتح الإعدادات", onClick: () => setView("settings") }],
      })
    );
  } else {
    el.textContent = RLM + `جاهز: ${state.settings.model} عبر ${hostOf(state.settings.baseUrl)}`;
  }
}

function renderEndpointPreview() {
  const el = $("#endpointPreview");
  if (!el) return;
  const base = normalizeBase(state.settings.baseUrl);
  el.textContent = base ? base + "/chat/completions" : "—";
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (_) {
    return url || "—";
  }
}

/* ------------------------------------------------------------
   4) طبقة الـAPI (متوافقة مع OpenAI)
   ------------------------------------------------------------ */

class ApiError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = "ApiError";
    this.kind = info.kind || "http";
    this.status = info.status || 0;
    this.detail = info.detail || "";
  }
}

function normalizeBase(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

function usesReadyServer(url) {
  return normalizeBase(url).indexOf(WORKER_BASE) === 0;
}

async function apiRequest(path, { method = "GET", body = null, apiKey, baseUrl, timeoutMs = 120000 } = {}) {
  const base = normalizeBase(baseUrl);
  if (!base) throw new ApiError("عنوان الـAPI فاضي. افتح الإعدادات وحدّد عنوان المزوّد.", { kind: "config" });
  if (!apiKey && !usesReadyServer(base)) throw new ApiError("مفيش مفتاح محفوظ. افتح الإعدادات وأدخل المفتاح.", { kind: "config" });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(base + path, {
      method,
      mode: "cors",
      headers: apiKey
        ? { "Content-Type": "application/json", Authorization: "Bearer " + apiKey }
        : { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === "AbortError") {
      throw new ApiError(
        `الطلب تعدّى ${Math.round(timeoutMs / 1000)} ثانية واتلغى. جرّب تاني، أو قصّر النص، أو اختار موديل أسرع.`,
        { kind: "timeout" }
      );
    }
    throw new ApiError(
      "مش قادر أوصل للـAPI. اتأكد من الإنترنت، ومن صحة عنوان الـAPI، وإن المتصفح مش مانع الطلب (CORS).",
      { kind: "network", detail: String((err && err.message) || err) }
    );
  }
  clearTimeout(timer);

  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch (_) {
    data = null;
  }

  if (!res.ok) {
    const fromBody =
      (data && data.error && (data.error.message || data.error.code)) ||
      (data && data.message) ||
      "";
    const message = String(fromBody || raw.slice(0, 300) || "HTTP " + res.status).trim();
    throw new ApiError(message, { kind: "http", status: res.status, detail: raw.slice(0, 900) });
  }
  if (data === null) {
    throw new ApiError("الـAPI رجّع رد مش JSON. اتأكد إن العنوان بيشاور على مسار OpenAI المتوافق.", {
      kind: "badjson",
      detail: raw.slice(0, 900),
    });
  }
  return data;
}

async function chatComplete({ messages, json = true, temperature = 0.2, maxTokens = 0 }) {
  const s = state.settings;
  const problem = settingsProblem();
  if (problem) throw new ApiError(problem, { kind: "config" });

  const payload = { model: s.model, messages, temperature };
  if (maxTokens > 0) payload.max_tokens = maxTokens;
  if (json) payload.response_format = { type: "json_object" };

  const call = () =>
    apiRequest("/chat/completions", {
      method: "POST",
      body: payload,
      apiKey: s.apiKey,
      baseUrl: s.baseUrl,
      timeoutMs: 180000,
    });

  let data;
  try {
    data = await call();
  } catch (err) {
    const msg = String((err && err.message) || "");
    if (json && err instanceof ApiError && err.kind === "http" && /response_format|json_object|json mode|unsupported/i.test(msg)) {
      delete payload.response_format;
      data = await call();
      toast("المزوّد مش بيقبل وضع JSON مباشرة، أعدنا الطلب بدونه.", "info");
    } else {
      throw err;
    }
  }

  const choice = data && data.choices && data.choices[0];
  const content = choice && choice.message && choice.message.content;
  if (!content || !String(content).trim()) {
    throw new ApiError("الرد وصل فاضي من غير نص. جرّب تاني، أو غيّر الموديل.", {
      kind: "empty",
      detail: JSON.stringify(data).slice(0, 900),
    });
  }
  return { content: String(content), usage: (data && data.usage) || null };
}

/* استخراج أول كائن JSON من رد ممكن يكون فيه كلام أو أسوار كود أو زيادة */
function extractJsonBlock(text) {
  const raw = String(text == null ? "" : text).trim();
  if (!raw) return null;
  const tryParse = (str) => {
    try {
      return JSON.parse(str);
    } catch (_) {
      return undefined;
    }
  };
  let v = tryParse(raw);
  if (v !== undefined) return v;
  const fenced = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  if (fenced !== raw) {
    v = tryParse(fenced);
    if (v !== undefined) return v;
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start !== -1 && end > start) {
    const slice = raw.slice(start, end + 1);
    v = tryParse(slice);
    if (v !== undefined) return v;
    v = tryParse(slice.replace(/,\s*([}\]])/g, "$1"));
    if (v !== undefined) return v;
  }
  return null;
}

function parseModelJson(text) {
  try {
    const v = parseJsonLoose(text);
    if (v && typeof v === "object") return v;
  } catch (_) {}
  return extractJsonBlock(text);
}

/* يطلب JSON، ولو الرد مش سليم بيستخرج البلوك، ولو فشل بيعيد المحاولة بصمت */
async function chatJson({ messages, temperature = 0.2, retries = 2, maxTokens = 0 }) {
  let msgs = messages;
  let last = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    const { content } = await chatComplete({ messages: msgs, json: true, temperature, maxTokens });
    last = content;
    const parsed = parseModelJson(content);
    if (parsed && typeof parsed === "object") return { parsed, raw: content };
    msgs = messages.concat([
      { role: "assistant", content: String(content).slice(0, 800) },
      {
        role: "user",
        content: "الرد السابق مش JSON صحيح. أعد الإجابة بكائن JSON واحد صحيح فقط، بدون أي كلام قبله أو بعده وبدون أسوار كود.",
      },
    ]);
  }
  return { parsed: null, raw: last };
}

const HUMAN_RULES =
  "ممنوع منعًا باتًا: الحشو وأدوات الربط الجاهزة مثل «علاوة على ذلك» و«بشكل عام» و«من المهم أن» و«في سياق» " +
  "و«تجدر الإشارة إلى» و«يُعدّ» و«يتميز بأنه»؛ التماثل والتكرار في طول الجمل وبنيتها؛ الترجمات الحرفية للتركيبات الإنجليزية؛ " +
  "الثوابت الثلاثية المتوازنة المفرطة؛ واللغة المصقولة الزيادة. " +
  "المطلوب: تفاوت طبيعي في إيقاع الكلام، تعبيرات عربية حقيقية مستخدمة فعلًا، بدايات جمل متنوعة، وطول جملة متفاوت " +
  "(جملة قصيرة جدًا بجانب جملة أطول). " +
  "حافظ على كل الأرقام والأسماء والمصطلحات والمعنى كما هو، وممنوع إضافة أو حذف أي معلومة.";

async function humanizeText(text, targetLang) {
  const src = String(text || "").trim();
  if (!src) return "";
  const messages = [
    {
      role: "system",
      content:
        "أنت محرر عربي محترف. مهمتك إعادة صياغة نص مترجم بحيث يقرأ كأن كاتبه إنسان متمكن كتبه بلغته الأم، لا كنص مترجم. " +
        HUMAN_RULES +
        " ترد بالنص النهائي فقط، بدون شرح ولا مقدمة ولا علامات اقتباس.",
    },
    {
      role: "user",
      content: `أعد صياغة النص التالي إلى ${languageName(targetLang)} بصياغة بشرية طبيعية:

"""
${src}
"""`,
    },
  ];
  try {
    const out = await chatText({ messages, temperature: 0.85 });
    const clean = String(out || "")
      .trim()
      .replace(/^```[a-z]*\s*/i, "")
      .replace(/\s*```$/i, "")
      .replace(/^["'«»]+|["'«»]+$/g, "")
      .trim();
    if (!clean) return "";
    if (clean.length < src.length * 0.55) return "";
    return clean;
  } catch (_) {
    return "";
  }
}

async function polishText(text, targetLang) {
  const src = String(text || "").trim();
  if (!src) return "";
  const messages = [
    {
      role: "system",
      content:
        "أنت مدقق لغوي صارم. هتقرأ نصًا وتصلّح أي أثر يخليه يبان مكتوبًا بآلة: جمل مترجمة حرفيًا، ركاكة، تكرار، حشو، " +
        "أدوات ربط زايدة، تماثل في طول الجمل أو بنيتها، أو لغة مصقولة زيادة. " +
        "أعد صياغة المواضع اللي فيها المشكلة بس، وسيب الباقي كما هو، وحافظ على كل الأرقام والأسماء والمصطلحات والمعنى. " +
        "ترد بالنص النهائي كامل فقط، بدون أي تعليق ولا قائمة تغييرات.",
    },
    {
      role: "user",
      content: `راجع النص التالي إلى ${languageName(targetLang)} وأرجّع النسخة النهائية:

"""
${src}
"""`,
    },
  ];
  try {
    const out = await chatText({ messages, temperature: 0.4 });
    const clean = String(out || "")
      .trim()
      .replace(/^```[a-z]*\s*/i, "")
      .replace(/\s*```$/i, "")
      .replace(/^["'«»]+|["'«»]+$/g, "")
      .trim();
    if (!clean) return "";
    if (clean.length < src.length * 0.55) return "";
    return clean;
  } catch (_) {
    return "";
  }
}

async function chatText({ messages, temperature = 0.3, maxTokens = 0 }) {
  const { content } = await chatComplete({ messages, json: false, temperature, maxTokens });
  return String(content || "").trim();
}

/* ------------------------------------------------------------
   5) الـPrompts
   ------------------------------------------------------------ */

function languageName(code) {
  return LANGS[code] || code || "غير محددة";
}

function commonSettingsBlock(project) {
  const spelling =
    project.targetLang === "en-US"
      ? "استخدم الإملاء الأمريكي والمصطلحات الأمريكية (color, center, apartment)."
      : project.targetLang === "en-GB"
      ? "استخدم الإملاء البريطاني والمصطلحات البريطانية (colour, centre, flat)."
      : "";
  return [
    `لغة المصدر: ${languageName(project.sourceLang)}${project.sourceLang === "auto" ? " (اكتشفها من النص)" : ""}`,
    `اللغة الهدف: ${languageName(project.targetLang)}${spelling ? " — " + spelling : ""}`,
    `التخصص: ${domainLabel(project.domain)}`,
    `الجمهور: ${project.audience || "غير محدد، استنتجه من النص"}`,
    `النبرة المطلوبة: ${toneLabel(project.tone)}`,
    `مستوى الرسمية: ${formalityLabel(project.formality)}`,
    `نمط الترجمة المفضّل: ${styleModeLabel(project.styleMode)}`,
  ].join("\n");
}

function analysisMessages(project) {
  const system =
    "أنت محلل نصوص ومترجم محترف. مهمتك تحليل النص قبل الترجمة فقط. " +
    "ترد بكائن JSON واحد صحيح، بدون أي نص قبله أو بعده، وبدون أسوار كود.";
  const schema = `{
  "content_type": "نوع المحتوى بالعربية، مثال: عقد إيجار، مقال رأي، إعلان منتج",
  "subdomain": "المجال الفرعي بدقة بالعربية",
  "audience": "الجمهور المستهدف بالعربية",
  "purpose": "الغرض من النص بالعربية",
  "tone": "النبرة الفعلية للنص بالعربية",
  "key_terms": [{"term": "المصطلح كما ورد في النص المصدر", "note": "شرح أو ترجمة مقترحة بالعربية"}],
  "ambiguities": [{"text": "الجملة الغامضة كما وردت حرفيًا", "note": "سبب الغموض وكيف يُحسم"}]
}`;
  const user = `حلّل النص التالي قبل ترجمته.

إعدادات المشروع:
${commonSettingsBlock(project)}

المطلوب:
- ${"`content_type`"} و${"`subdomain`"} و${"`audience`"} و${"`purpose`"} و${"`tone`"} بالعربية.
- ${"`key_terms`"}: من 3 إلى 6 مصطلحات مهمة فقط، المصطلح بلغة المصدر مع ملاحظة قصيرة.
- خلّي كل قيمة قصيرة جدًا (أقل من 12 كلمة).
- ${"`ambiguities`"}: الجمل الغامضة فعلًا فقط. لو مفيش، اكتب مصفوفة فاضية.
- متضيفش مصطلحات مش موجودة في النص.

صيغة الرد (JSON فقط):
${schema}

النص المصدر:
"""
${project.sourceText}
"""`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function translationMessages(project) {
  const system =
    "أنت مترجم محترف ومحرر لغوي. تنتج ثلاث صيغ ترجمة مختلفة لنفس النص. " +
    "ترد بكائن JSON واحد صحيح فقط، بدون أي نص إضافي وبدون أسوار كود. " +
    "ممنوع تضيف شرحًا أو تعليقات داخل نصوص الترجمة نفسها.";
  const analysis = project.analysis || {};
  const analysisText = analysisLines(project).join("\n") || "لا يوجد تحليل محفوظ.";
  const schema = `{
  "faithful": "الصيغة الأمينة كاملة",
  "natural": "الصيغة الطبيعية الاحترافية كاملة",
  "editorial": "الصيغة التحريرية المتقدمة كاملة",
  "differences": [{"aspect": "وجه الاختلاف بالعربية", "detail": "شرح قصير للفرق وأثره"}]
}`;
  const user = `ترجم النص التالي إلى ${languageName(project.targetLang)}.

إعدادات المشروع:
${commonSettingsBlock(project)}

تحليل النص المعتمد (التزم بيه):
${analysisText}

قواعد ملزمة:
- ثلاث صيغ كاملة، كل واحدة ترجمة كاملة للنص كله، مش أجزاء.
- "faithful": أمانة عالية للبنية والمصطلح، جملة بجملة قدر الإمكان.
- "natural": ترجمة سليمة طبيعية في اللغة الهدف مع الحفاظ الكامل على المعنى.
- "editorial": إعادة صياغة أسلوبية أوضح وأقوى، بدون زيادة معنى أو حذف معنى.
- حافظ على فواصل الفقرات: سطرين متتاليين في الأصل = سطرين متتاليين في الترجمة.
- الأرقام والتواريخ والوحدات والأسماء والأكواد تُنقل كما هي بدون تغيير.
- ممنوع أي إضافة أو حذف أو تعليق أو عنوان مش موجود في الأصل.
- ${"`differences`"}: من 3 إلى 8 فروق جوهرية بين الصيغ، بالعربية، تشرح الفرق وأثره على القارئ.

صيغة الرد (JSON فقط):
${schema}

النص المصدر:
"""
${project.sourceText}
"""`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function reviewMessages(project, variant) {
  const system =
    "أنت مراجع ترجمة مستقل ومتشدد. شغلك تكتشف الأخطاء مش تجمّل النص. " +
    "ترد بكائن JSON واحد صحيح فقط، بدون أي نص إضافي وبدون أسوار كود.";
  const translated = (project.translation && project.translation[variant]) || "";
  const analysis = project.analysis || {};
  const terms = Array.isArray(analysis.keyTerms) && analysis.keyTerms.length
    ? analysis.keyTerms.map((t) => `- ${typeof t === "string" ? t : t.term}${t && t.note ? " — " + t.note : ""}`).join("\n")
    : "لا يوجد دليل مصطلحات محفوظ.";
  const schema = `{
  "summary": "ملخص قصير بالعربية لما تم فحصه وما هي أخطر المشاكل",
  "errors": [{
    "category": "linguistic | semantic | terminological | stylistic | numbers",
    "severity": "high | medium | low",
    "quote": "المقطع من الترجمة حرفيًا كما هو",
    "location": "وصف الموضع، مثال: الفقرة الثانية، السطر الثالث",
    "issue": "المشكلة بالعربية",
    "suggestion": "التصحيح المقترح",
    "reason": "سبب التصنيف والحكم"
  }]
}`;
  const user = `راجع الترجمة التالية مقابل النص الأصلي.

إعدادات المشروع:
${commonSettingsBlock(project)}

دليل المصطلحات:
${terms}

قواعد المراجعة:
- افحص: اللغة (نحو، إملاء، تركيب)، الدلالة (معنى ناقص أو زايد أو محرّف)، المصطلح (اتساق مع الدليل)، الأسلوب (نبرة ورسمية)، والأرقام (أرقام، تواريخ، وحدات، أسماء، أكواد).
- ${"`quote`"} لازم يكون مقطعًا حرفيًا موجودًا في الترجمة. لو مش قادر تنقل المقطع حرفيًا، اكتب المقطع الأقرب واذكر في ${"`location`"} إنه تقريبي.
- ممنوع تختلق أخطاء. لو الصيغة سليمة، ارجع ${"`errors`"} مصفوفة فاضية واشرح في الملخص إنك راجعت اللغة والدلالة والمصطلح والأسلوب والأرقام.
- ممنوع تدّي نسبة جودة أو رقمًا تقديريًا.

صيغة الرد (JSON فقط):
${schema}

النص الأصلي:
"""
${project.sourceText}
"""

الترجمة (${variantLabel(variant)}):
"""
${translated}
"""`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/* ------------------------------------------------------------
   6) تطبيع ردود الموديل
   ------------------------------------------------------------ */

function fallbackAnalysis(project) {
  return {
    contentType: "نص عام",
    subdomain: domainLabel(project.domain) || "",
    audience: project.audience || "الجمهور الطبيعي للنص",
    purpose: "ترجمة النص إلى اللغة الهدف",
    tone: toneLabel(project.tone) || "محايد",
    keyTerms: [],
    ambiguities: [],
    degraded: true,
  };
}

function normalizeAnalysis(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const str = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
  const list = (v) =>
    Array.isArray(v)
      ? v
          .map((item) => {
            if (typeof item === "string") return { term: item.trim(), note: "" };
            if (item && typeof item === "object") {
              return {
                term: str(item.term || item.text || item.value || ""),
                note: str(item.note || item.meaning || item.reason || ""),
              };
            }
            return null;
          })
          .filter((x) => x && (x.term || x.note))
      : [];
  return {
    contentType: str(a.content_type || a.contentType),
    subdomain: str(a.subdomain || a.subDomain),
    audience: str(a.audience),
    purpose: str(a.purpose),
    tone: str(a.tone),
    keyTerms: list(a.key_terms || a.keyTerms),
    ambiguities: list(a.ambiguities || a.ambiguous || a.ambiguous_sentences),
  };
}

function normalizeTranslation(raw) {
  const t = raw && typeof raw === "object" ? raw : {};
  const str = (v) => (typeof v === "string" ? v : "");
  const pick = (...keys) => {
    for (const k of keys) {
      if (typeof t[k] === "string" && t[k].trim()) return t[k];
    }
    return "";
  };
  const faithful = pick("faithful", "literal", "faithful_translation", "أمينة");
  const natural = pick("natural", "natural_professional", "professional", "طبيعية");
  const editorial = pick("editorial", "advanced_editorial", "edited", "تحريرية");
  const diffsRaw = t.differences || t.diffs || [];
  const differences = Array.isArray(diffsRaw)
    ? diffsRaw
        .map((d) => {
          if (typeof d === "string") return { aspect: "فرق", detail: d.trim() };
          if (d && typeof d === "object") {
            return {
              aspect: String(d.aspect || d.type || d.area || "فرق").trim(),
              detail: String(d.detail || d.note || d.description || "").trim(),
            };
          }
          return null;
        })
        .filter((d) => d && d.detail)
    : [];
  return { faithful, natural, editorial, differences };
}

function normalizeReview(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const list = Array.isArray(r.errors) ? r.errors : Array.isArray(r.issues) ? r.issues : [];
  const catMap = {
    linguistic: "linguistic", language: "linguistic", grammar: "linguistic", لغوي: "linguistic",
    semantic: "semantic", meaning: "semantic", دلالي: "semantic",
    terminological: "terminological", terminology: "terminological", term: "terminological", مصطلحي: "terminological",
    stylistic: "stylistic", style: "stylistic", أسلوبي: "stylistic",
    numbers: "numbers", numeric: "numbers", number: "numbers", أرقام: "numbers",
  };
  const sevMap = { high: "high", medium: "medium", low: "low", عالية: "high", متوسطة: "medium", منخفضة: "low" };
  const errors = list
    .map((e) => {
      if (!e || typeof e !== "object") return null;
      const catKey = String(e.category || e.type || "").toLowerCase().trim();
      const sevKey = String(e.severity || e.level || "medium").toLowerCase().trim();
      return {
        category: catMap[catKey] || "other",
        severity: sevMap[sevKey] || "medium",
        quote: String(e.quote || e.text || e.snippet || "").trim(),
        location: String(e.location || e.position || "").trim(),
        issue: String(e.issue || e.problem || "").trim(),
        suggestion: String(e.suggestion || e.fix || e.correction || "").trim(),
        reason: String(e.reason || e.why || "").trim(),
      };
    })
    .filter((e) => e && (e.issue || e.suggestion || e.quote));
  return { summary: String(r.summary || r.overview || "").trim(), errors };
}

/* ------------------------------------------------------------
   7) التخزين المحلي (IndexedDB)
   ------------------------------------------------------------ */

let dbPromise = null;
let storageBroken = false;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("المتصفح مش بيدعم IndexedDB"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("فشل فتح قاعدة البيانات"));
  });
  return dbPromise;
}

async function dbAll() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    storageBroken = true;
    return [];
  }
}

async function dbPut(project) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(project);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch (err) {
    storageBroken = true;
    toast("الحفظ المحلي مش شغال في المتصفح ده: " + (err && err.message ? err.message : err), "error");
    return false;
  }
}

async function dbDelete(id) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch (err) {
    toast("مش قادر أمسح المشروع: " + (err && err.message ? err.message : err), "error");
    return false;
  }
}

let persistTimer = null;
function persistSoon() {
  if (!state.project) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persist().catch(() => {});
  }, 450);
}

async function persist() {
  if (!state.project) return;
  state.project.updatedAt = new Date().toISOString();
  await dbPut(state.project);
  refreshBadge();
}

async function refreshBadge() {
  const badge = $("#projCountBadge");
  if (!badge) return;
  const all = await dbAll();
  badge.textContent = String(all.length);
  badge.hidden = all.length === 0;
}

/* ------------------------------------------------------------
   8) إنشاء المشروع
   ------------------------------------------------------------ */

function newId() {
  return "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function readNewProjectForm() {
  return {
    sourceText: $("#srcText").value.trim(),
    sourceLang: $("#srcLang").value,
    targetLang: $("#tgtLang").value,
    domain: $("#domain").value,
    audience: $("#audience").value.trim(),
    tone: $("#tone").value,
    formality: $("#formality").value,
    styleMode: $("#styleMode").value,
  };
}

function makeProject(form) {
  const now = new Date().toISOString();
  const firstLine = form.sourceText.split(/\n/).find((l) => l.trim()) || "مشروع بدون نص";
  return {
    id: newId(),
    title: firstLine.trim().slice(0, 70),
    createdAt: now,
    updatedAt: now,
    status: "draft",
    sourceText: form.sourceText,
    sourceLang: form.sourceLang,
    targetLang: form.targetLang,
    domain: form.domain,
    audience: form.audience,
    tone: form.tone,
    formality: form.formality,
    styleMode: form.styleMode,
    analysis: null,
    analysisEdited: false,
    translation: null,
    review: null,
    reviewVariant: null,
    reviewedAt: null,
    model: state.settings.model || "",
  };
}

function setStatus(project, status) {
  project.status = status;
}

/* ------------------------------------------------------------
   9) التنقل بين الشاشات
   ------------------------------------------------------------ */

function setView(name) {
  state.view = name;
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  $$('.tab[data-nav]').forEach((t) => t.classList.toggle("active", t.dataset.nav === name));
  try {
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (_) {
    window.scrollTo(0, 0);
  }
  if (name === "projects") renderProjects();
  if (name === "settings") fillSettingsForm();
  if (name === "work") renderWork();
  if (name === "review") renderReview();
}

/* ------------------------------------------------------------
   10) عرض شاشة العمل
   ------------------------------------------------------------ */

function renderWork() {
  const p = state.project;
  if (!p) {
    setView("new");
    return;
  }
  $("#projTitle").value = p.title || "";
  const chip = $("#projStatus");
  chip.textContent = STATUS[p.status] || STATUS.draft;
  chip.classList.toggle("done", p.status === "translated" || p.status === "reviewed");

  $("#workSrcText").textContent = p.sourceText || "";
  $("#workSrcCount").textContent = RLM + `${countWords(p.sourceText)} كلمة · ${(p.sourceText || "").length} حرف`;

  renderAnalysisBlock();
  renderTranslationPane();
  renderNotes();

  $("#btnTranslate").disabled = !p.analysis;
  $("#btnTranslate").title = p.analysis ? "" : "حلّل النص الأول قبل الترجمة";
  $("#btnReview").disabled = !(p.translation && (p.translation.natural || p.translation.faithful));
  $("#btnReview").title = $("#btnReview").disabled ? "اعمل ترجمة الأول" : "";
  const openReview = $("#btnOpenReview");
  openReview.hidden = !p.review;
}

function renderAnalysisBlock() {
  const p = state.project;
  const host = $("#analysisBlock");
  host.innerHTML = "";
  if (!p || !p.analysis) return;

  const details = document.createElement("details");
  details.open = false;
  const summary = document.createElement("summary");
  summary.textContent = "تحليل النص — تعديل يدوي قبل الترجمة";
  details.appendChild(summary);

  const grid = document.createElement("div");
  grid.className = "analysis-grid mt8";
  const fields = [
    ["contentType", "نوع المحتوى"],
    ["subdomain", "المجال الفرعي"],
    ["audience", "الجمهور"],
    ["purpose", "الغرض"],
    ["tone", "النبرة"],
  ];
  for (const [key, label] of fields) {
    const wrap = document.createElement("div");
    wrap.className = "analysis-field";
    const lab = document.createElement("label");
    lab.textContent = label;
    const input = document.createElement("input");
    input.type = "text";
    input.value = p.analysis[key] || "";
    input.addEventListener("input", () => {
      p.analysis[key] = input.value;
      p.analysisEdited = true;
      persistSoon();
      renderNotes();
    });
    wrap.appendChild(lab);
    wrap.appendChild(input);
    grid.appendChild(wrap);
  }
  details.appendChild(grid);

  details.appendChild(
    termEditor("المصطلحات الأساسية", p.analysis.keyTerms, "term", "المصطلح في النص", "ملاحظة أو ترجمة مقترحة")
  );
  details.appendChild(
    termEditor("جمل غامضة", p.analysis.ambiguities, "text", "الجملة كما وردت", "سبب الغموض")
  );

  host.appendChild(details);
}

function termEditor(title, list, keyName, placeholderA, placeholderB) {
  const wrap = document.createElement("div");
  wrap.className = "mt16";
  const head = document.createElement("div");
  head.className = "row between";
  const h = document.createElement("h3");
  h.textContent = title;
  h.style.fontSize = ".85rem";
  h.style.color = "var(--gold)";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "ghost small";
  add.textContent = "إضافة";
  head.appendChild(h);
  head.appendChild(add);
  wrap.appendChild(head);

  const rows = document.createElement("div");
  rows.className = "mt8";
  rows.style.display = "flex";
  rows.style.flexDirection = "column";
  rows.style.gap = "8px";

  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) {
    const empty = document.createElement("div");
    empty.className = "muted small";
    empty.textContent = "لا يوجد عناصر.";
    rows.appendChild(empty);
  }

  const buildRow = (item, index) => {
    const row = document.createElement("div");
    row.className = "input-row";
    const a = document.createElement("input");
    a.type = "text";
    a.placeholder = placeholderA;
    a.value = item[keyName] || "";
    a.addEventListener("input", () => {
      item[keyName] = a.value;
      state.project.analysisEdited = true;
      persistSoon();
      renderNotes();
    });
    const b = document.createElement("input");
    b.type = "text";
    b.placeholder = placeholderB;
    b.value = item.note || "";
    b.addEventListener("input", () => {
      item.note = b.value;
      state.project.analysisEdited = true;
      persistSoon();
      renderNotes();
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ghost small";
    del.textContent = "حذف";
    del.addEventListener("click", () => {
      arr.splice(index, 1);
      state.project.analysis[keyName === "term" ? "keyTerms" : "ambiguities"] = arr;
      persistSoon();
      renderAnalysisBlock();
      renderNotes();
    });
    row.appendChild(a);
    row.appendChild(b);
    row.appendChild(del);
    return row;
  };

  arr.forEach((item, i) => rows.appendChild(buildRow(item, i)));

  add.addEventListener("click", () => {
    arr.push(keyName === "term" ? { term: "", note: "" } : { text: "", note: "" });
    state.project.analysis[keyName === "term" ? "keyTerms" : "ambiguities"] = arr;
    persistSoon();
    renderAnalysisBlock();
    renderNotes();
  });

  wrap.appendChild(rows);
  return wrap;
}

function renderTranslationPane() {
  const p = state.project;
  const host = $("#workTrText");
  const tr = p && p.translation;
  const variant = state.variant;
  $$("#variantSeg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.variant === variant));

  if (!tr || !tr[variant]) {
    host.textContent = "";
    host.innerHTML = "";
    const hint = document.createElement("div");
    hint.className = "muted small";
    hint.textContent = tr
      ? "الصيغة دي مش موجودة في رد الموديل. جرّب صيغة تانية أو أعد الترجمة."
      : "لسه مفيش ترجمة. حلّل النص بعدين اضغط «ترجمة».";
    host.appendChild(hint);
    $("#trCount").textContent = "—";
    return;
  }

  const showDiff = $("#chkDiff").checked && variant !== "faithful" && tr.faithful;
  if (showDiff) {
    host.innerHTML = diffHtml(tr.faithful, tr[variant]);
  } else {
    host.textContent = tr[variant];
  }
  $("#trCount").textContent = RLM + `${countWords(tr[variant])} كلمة`;
}

function renderNotes() {
  const p = state.project;
  const host = $("#notesBody");
  host.innerHTML = "";
  if (!p) return;

  const a = p.analysis;
  const block = (title, nodes) => {
    const d = document.createElement("div");
    d.className = "note-block";
    const h = document.createElement("h3");
    h.textContent = title;
    d.appendChild(h);
    if (!nodes || (Array.isArray(nodes) && nodes.length === 0)) {
      const e = document.createElement("div");
      e.className = "empty";
      e.textContent = "لا يوجد.";
      d.appendChild(e);
    } else if (typeof nodes === "string") {
      const p2 = document.createElement("div");
      p2.className = "doc-text-sm";
      p2.textContent = nodes;
      d.appendChild(p2);
    } else {
      for (const n of nodes) d.appendChild(n);
    }
    host.appendChild(d);
  };

  if (!a) {
    block("تحليل النص", "لسه مفيش تحليل. اضغط «تحليل النص» من الشاشة الأولى.");
  } else {
    const dl = document.createElement("dl");
    dl.className = "kv";
    const rows = [
      ["نوع المحتوى", a.contentType],
      ["المجال الفرعي", a.subdomain],
      ["الجمهور", a.audience],
      ["الغرض", a.purpose],
      ["النبرة", a.tone],
    ];
    for (const [k, v] of rows) {
      if (!v) continue;
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.appendChild(dt);
      dl.appendChild(dd);
    }
    block("تحليل النص", [dl]);

    const terms = Array.isArray(a.keyTerms) ? a.keyTerms : [];
    const termNodes = terms
      .filter((t) => (t.term || t.text || "").trim())
      .map((t) => {
        const li = document.createElement("li");
        li.textContent = (t.term || t.text) + (t.note ? " — " + t.note : "");
        return li;
      });
    if (termNodes.length) {
      const ul = document.createElement("ul");
      termNodes.forEach((n) => ul.appendChild(n));
      block("المصطلحات الأساسية", [ul]);
    }

    const ambs = Array.isArray(a.ambiguities) ? a.ambiguities : [];
    const ambNodes = ambs
      .filter((t) => (t.text || t.term || "").trim())
      .map((t) => {
        const li = document.createElement("li");
        li.textContent = (t.text || t.term) + (t.note ? " — " + t.note : "");
        return li;
      });
    if (ambNodes.length) {
      const ul = document.createElement("ul");
      ambNodes.forEach((n) => ul.appendChild(n));
      block("جمل غامضة", [ul]);
    }
  }

  const diffs = p.translation && Array.isArray(p.translation.differences) ? p.translation.differences : [];
  if (diffs.length) {
    const ul = document.createElement("ul");
    diffs.forEach((d) => {
      const li = document.createElement("li");
      const b = document.createElement("b");
      b.textContent = d.aspect + ": ";
      li.appendChild(b);
      li.appendChild(document.createTextNode(d.detail || ""));
      ul.appendChild(li);
    });
    block("الفروق بين الصيغ", [ul]);
  }

  if (p.review) {
    const wrap = document.createElement("div");
    const count = Array.isArray(p.review.errors) ? p.review.errors.length : 0;
    const line = document.createElement("div");
    line.className = "doc-text-sm";
    line.textContent = count
      ? `المراجعة رصدت ${count} ملاحظة على صيغة «${variantLabel(p.reviewVariant || "natural")}».`
      : `المراجعة لم ترصد ملاحظات على صيغة «${variantLabel(p.reviewVariant || "natural")}». ده مش ضمان لخلو النص من الأخطاء.`;
    wrap.appendChild(line);
    if (p.review.summary) {
      const s = document.createElement("div");
      s.className = "doc-text-sm mt8";
      s.textContent = p.review.summary;
      wrap.appendChild(s);
    }
    block("المراجعة المستقلة", [wrap]);
  } else {
    block("المراجعة المستقلة", "لسه ما اتعملتش. اضغط «مراجعة مستقلة» بعد الترجمة.");
  }
}

/* ------------------------------------------------------------
   11) عرض تقرير الجودة
   ------------------------------------------------------------ */

function renderReview() {
  const p = state.project;
  if (!p || !p.review) {
    $("#reviewMeta").textContent = "مفيش مراجعة محفوظة للمشروع الحالي.";
    $("#reviewSummary").textContent = "";
    $("#reviewCounts").innerHTML = "";
    $("#reviewList").innerHTML = "";
    $("#reviewFilters").innerHTML = "";
    return;
  }
  $("#reviewMeta").textContent =
    RLM + `المشروع: ${p.title || "بدون اسم"} · الصيغة: ${variantLabel(p.reviewVariant || "natural")} · الموديل: ${p.model || "—"}`;
  $("#reviewSummary").textContent = p.review.summary || "الموديل مارجّعش ملخص للمراجعة.";

  const errors = Array.isArray(p.review.errors) ? p.review.errors : [];
  const counts = {};
  for (const e of errors) counts[e.category] = (counts[e.category] || 0) + 1;

  const countsHost = $("#reviewCounts");
  countsHost.innerHTML = "";
  const total = document.createElement("div");
  total.className = "count-pill";
  total.innerHTML = "<span>إجمالي الملاحظات</span>";
  const tb = document.createElement("b");
  tb.textContent = String(errors.length);
  total.appendChild(tb);
  countsHost.appendChild(total);
  for (const key of Object.keys(CATEGORIES)) {
    if (!counts[key]) continue;
    const pill = document.createElement("div");
    pill.className = "count-pill";
    const span = document.createElement("span");
    span.textContent = categoryLabel(key);
    const b = document.createElement("b");
    b.textContent = String(counts[key]);
    pill.appendChild(span);
    pill.appendChild(b);
    countsHost.appendChild(pill);
  }

  const filtersHost = $("#reviewFilters");
  filtersHost.innerHTML = "";
  const mkFilter = (value, label, n) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "filter-btn" + (state.reviewFilter === value ? " active" : "");
    b.textContent = `${label} (${n})`;
    b.addEventListener("click", () => {
      state.reviewFilter = value;
      renderReview();
    });
    return b;
  };
  filtersHost.appendChild(mkFilter("all", "الكل", errors.length));
  for (const key of Object.keys(CATEGORIES)) {
    if (!counts[key]) continue;
    filtersHost.appendChild(mkFilter(key, categoryLabel(key), counts[key]));
  }

  const listHost = $("#reviewList");
  listHost.innerHTML = "";
  const shown = errors.filter((e) => state.reviewFilter === "all" || e.category === state.reviewFilter);
  if (!shown.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const b = document.createElement("b");
    b.textContent = errors.length ? "مفيش ملاحظات في التصنيف ده." : "المراجعة لم ترصد ملاحظات.";
    const p2 = document.createElement("p");
    p2.textContent = errors.length
      ? "اختار تصنيف تاني من الفلاتر."
      : "ده مش ضمان لخلو النص من الأخطاء؛ راجع النص بنفسك قبل النشر.";
    empty.appendChild(b);
    empty.appendChild(p2);
    listHost.appendChild(empty);
    return;
  }

  shown.forEach((e, i) => {
    const card = document.createElement("article");
    card.className = "err-card";
    const top = document.createElement("div");
    top.className = "err-top";
    const cat = document.createElement("span");
    cat.className = "err-cat";
    cat.textContent = categoryLabel(e.category);
    const sev = document.createElement("span");
    sev.className = "sev " + (e.severity || "medium");
    sev.textContent = "خطورة " + severityLabel(e.severity);
    const idx = document.createElement("span");
    idx.className = "muted small";
    idx.textContent = "#" + (i + 1) + (e.location ? " · " + e.location : "");
    top.appendChild(cat);
    top.appendChild(sev);
    top.appendChild(idx);
    card.appendChild(top);

    if (e.quote) {
      const q = document.createElement("div");
      q.className = "quote";
      q.textContent = e.quote;
      card.appendChild(q);
    }
    const dl = document.createElement("dl");
    dl.className = "kv";
    const rows = [
      ["المشكلة", e.issue],
      ["التصحيح المقترح", e.suggestion],
      ["السبب", e.reason],
    ];
    for (const [k, v] of rows) {
      if (!v) continue;
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.appendChild(dt);
      dl.appendChild(dd);
    }
    if (dl.children.length) card.appendChild(dl);
    listHost.appendChild(card);
  });
}

/* ------------------------------------------------------------
   12) قائمة المشاريع
   ------------------------------------------------------------ */

async function renderProjects() {
  const host = $("#projectsList");
  host.innerHTML = "";
  const all = await dbAll();
  all.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  if (!all.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const b = document.createElement("b");
    b.textContent = "مفيش مشاريع محفوظة.";
    const p = document.createElement("p");
    p.textContent = storageBroken
      ? "التخزين المحلي مش متاح في المتصفح ده، فالمشاريع مش هتتحفظ بعد إغلاق الصفحة."
      : "ابدأ مشروع من «مشروع جديد»، وهيظهر هنا أوتوماتيك.";
    empty.appendChild(b);
    empty.appendChild(p);
    host.appendChild(empty);
    return;
  }

  for (const proj of all) {
    const card = document.createElement("article");
    card.className = "proj-card";
    const h = document.createElement("h3");
    h.textContent = proj.title || "بدون اسم";
    card.appendChild(h);

    const snippet = document.createElement("p");
    snippet.className = "snippet";
    snippet.textContent = (proj.sourceText || "").replace(/\s+/g, " ").slice(0, 180);
    card.appendChild(snippet);

    const meta = document.createElement("div");
    meta.className = "proj-meta";
    const chip = document.createElement("span");
    chip.className = "chip" + (proj.status === "reviewed" ? " done" : "");
    chip.textContent = STATUS[proj.status] || STATUS.draft;
    const langs = document.createElement("span");
    langs.textContent = `${langLabel(proj.sourceLang)} ← ${langLabel(proj.targetLang)}`;
    const date = document.createElement("span");
    date.textContent = formatDate(proj.updatedAt);
    meta.appendChild(chip);
    meta.appendChild(langs);
    meta.appendChild(date);
    card.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "proj-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "primary small";
    open.textContent = "فتح";
    open.addEventListener("click", async () => {
      state.project = proj;
      setView("work");
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "danger-ghost small";
    del.textContent = "حذف";
    del.addEventListener("click", async () => {
      const ok = window.confirm(`متأكد إنك عايز تمسح مشروع «${proj.title || "بدون اسم"}»؟ مش هينفع نرجّعه.`);
      if (!ok) return;
      await dbDelete(proj.id);
      if (state.project && state.project.id === proj.id) state.project = null;
      refreshBadge();
      renderProjects();
      toast("تم مسح المشروع.");
    });
    actions.appendChild(open);
    actions.appendChild(del);
    card.appendChild(actions);

    host.appendChild(card);
  }
}

function formatDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
}

/* ------------------------------------------------------------
   13) مساحات الرسائل والحالات
   ------------------------------------------------------------ */

function statusHost(id, anchor) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("div");
    el.id = id;
    el.className = "mt16";
    anchor.insertAdjacentElement("afterend", el);
  }
  el.innerHTML = "";
  return el;
}

function apiErrorBanner(err, { retry, extra = "" } = {}) {
  const isApi = err instanceof ApiError;
  const kind = isApi ? err.kind : "shape";
  let message = String((err && err.message) || err || "خطأ غير معروف");
  const actions = [];
  if (retry) actions.push({ label: "إعادة المحاولة", onClick: retry });
  if (kind === "config" || (isApi && (err.status === 401 || err.status === 403))) {
    actions.push({ label: "افتح الإعدادات", onClick: () => setView("settings") });
  }
  let detail = isApi ? err.detail : "";
  if (isApi && err.status) {
    message = `الـAPI رجّع خطأ ${err.status}: ${message}`;
  }
  if (extra) detail = (detail ? detail + "\n\n" : "") + extra;
  const kindClass = kind === "config" ? "info" : "error";
  return banner(kindClass, message, { detail, actions });
}

function shapeError(rawContent) {
  const err = new ApiError("رد الموديل مش بالشكل المطلوب، فمش قادر أقرأ النتيجة.", { kind: "shape" });
  err.detail = String(rawContent || "").slice(0, 900);
  return err;
}

/* ------------------------------------------------------------
   14) تحليل النص
   ------------------------------------------------------------ */

async function handleAnalyze() {
  const form = readNewProjectForm();
  const anchor = $("#btnAnalyze").closest(".actions");
  const host = statusHost("newStatus", anchor);

  if (!form.sourceText) {
    host.appendChild(banner("error", "اكتب أو الصق نص قبل التحليل."));
    $("#srcText").focus();
    return;
  }
  const problem = settingsProblem();
  if (problem) {
    host.appendChild(
      banner("info", problem, { actions: [{ label: "افتح الإعدادات", onClick: () => setView("settings") }] })
    );
    return;
  }
  const tokens = estimateTokens(form.sourceText);
  if (tokens > 24000) {
    host.appendChild(
      banner(
        "info",
        `النص طويل (تقديريًا ${tokens.toLocaleString("ar-EG")} توكين). ممكن يتعدى سعة سياق الموديل أو يقطع الرد. تقسيم المستندات الطويلة مش متاح في المرحلة الأولى.`,
        {
          actions: [
            { label: "كمّل رغم كده", onClick: () => startAnalysis(form, host, true) },
            { label: "رجوع", onClick: () => host.replaceChildren() },
          ],
        }
      )
    );
    return;
  }
  startAnalysis(form, host, false);
}

async function startAnalysis(form, host, force) {
  const project = makeProject(form);
  host.replaceChildren();
  host.appendChild(loadingRow("بيتم تحليل النص…"));
  setBusy(true);
  try {
    const { parsed } = await chatJson({ messages: analysisMessages(project), temperature: 0.1, retries: 2, maxTokens: 900 });
    let analysis = parsed ? normalizeAnalysis(parsed) : null;
    const hasSomething =
      analysis && (analysis.contentType || analysis.subdomain || analysis.purpose || analysis.keyTerms.length > 0);
    if (!hasSomething) analysis = fallbackAnalysis(project);
    project.analysis = analysis;
    project.model = state.settings.model;
    setStatus(project, "analyzed");
    state.project = project;
    await persist();
    host.replaceChildren();
    setView("work");
  } catch (err) {
    host.replaceChildren();
    host.appendChild(apiErrorBanner(err, { retry: () => startAnalysis(form, host, force) }));
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------
   15) الترجمة
   ------------------------------------------------------------ */

async function handleTranslate() {
  const p = state.project;
  if (!p) return;
  const host = statusHost("workStatus", $(".work-head"));
  if (!p.analysis) {
    host.appendChild(banner("error", "حلّل النص الأول قبل الترجمة."));
    return;
  }
  const problem = settingsProblem();
  if (problem) {
    host.appendChild(
      banner("info", problem, { actions: [{ label: "افتح الإعدادات", onClick: () => setView("settings") }] })
    );
    return;
  }
  host.appendChild(loadingRow("بيتم إنتاج ثلاث صيغ ترجمة…"));
  setBusy(true);
  try {
    const { parsed, raw } = await chatJson({ messages: translationMessages(p), temperature: 0.35, retries: 2 });
    let tr = parsed ? normalizeTranslation(parsed) : { faithful: "", natural: "", editorial: "", differences: [] };
    if (!tr.faithful && !tr.natural && !tr.editorial) {
      const plain = await chatText({
        messages: translationMessages(p).concat([
          { role: "assistant", content: String(raw).slice(0, 600) },
          { role: "user", content: "انسَ صيغة JSON. اكتب الترجمة الطبيعية الكاملة كنص عادي فقط، بدون أي شرح." },
        ]),
        temperature: 0.35,
      });
      if (!plain) throw shapeError(raw);
      tr = { faithful: "", natural: plain, editorial: "", differences: [] };
    }
    p.translation = tr;
    p.model = state.settings.model;
    p.review = null;
    p.reviewVariant = null;
    p.reviewedAt = null;
    setStatus(p, "translated");
    if (!tr[state.variant]) {
      state.variant = tr.natural ? "natural" : tr.faithful ? "faithful" : "editorial";
    }
    await persist();
    host.replaceChildren();
    renderWork();
    const missing = ["faithful", "natural", "editorial"].filter((k) => !tr[k]);
    if (missing.length) {
      host.appendChild(
        banner("info", "الموديل رجّع بعض الصيغ ناقصة: " + missing.map(variantLabel).join("، ") + ". أعد الترجمة لو محتاجها.")
      );
    }
  } catch (err) {
    host.replaceChildren();
    host.appendChild(apiErrorBanner(err, { retry: () => handleTranslate() }));
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------
   16) المراجعة المستقلة
   ------------------------------------------------------------ */

async function handleReview() {
  const p = state.project;
  if (!p || !p.translation) return;
  const host = statusHost("workStatus", $(".work-head"));
  const variant = p.translation[state.variant] ? state.variant : "natural";
  const problem = settingsProblem();
  if (problem) {
    host.appendChild(
      banner("info", problem, { actions: [{ label: "افتح الإعدادات", onClick: () => setView("settings") }] })
    );
    return;
  }
  host.appendChild(loadingRow("بيتم إرسال طلب مراجعة مستقل…"));
  setBusy(true);
  try {
    const { parsed, raw } = await chatJson({ messages: reviewMessages(p, variant), temperature: 0.1, retries: 2 });
    if (!parsed || typeof parsed !== "object" || (!("errors" in parsed) && !("summary" in parsed))) {
      throw shapeError(raw);
    }
    const review = normalizeReview(parsed);
    p.review = review;
    p.reviewVariant = variant;
    p.reviewedAt = new Date().toISOString();
    p.model = state.settings.model;
    setStatus(p, "reviewed");
    await persist();
    host.replaceChildren();
    renderWork();
    setView("review");
  } catch (err) {
    host.replaceChildren();
    host.appendChild(apiErrorBanner(err, { retry: () => handleReview() }));
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------
   17) التصدير
   ------------------------------------------------------------ */

function downloadBytes(bytes, filename, mime) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function fileBase(project, suffix) {
  return `${slugify(project.title, "translation")}-${suffix}`;
}

async function copyText(text) {
  const value = String(text || "");
  if (!value) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (_) {
    /* نكمل بالطريقة القديمة */
  }
  const ta = document.createElement("textarea");
  ta.value = value;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.insetInlineStart = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (_) {
    ok = false;
  }
  ta.remove();
  return ok;
}

async function doCopyTranslation() {
  const p = state.project;
  if (!p || !p.translation) return;
  const text = p.translation[state.variant];
  if (!text) {
    toast("الصيغة المعروضة مش موجودة.", "error");
    return;
  }
  const ok = await copyText(text);
  toast(ok ? "تم نسخ الترجمة." : "المتصفح رفض النسخ. حدّد النص وانسخه يدويًا.", ok ? "ok" : "error");
}

function doExportTxt() {
  const p = state.project;
  if (!p) return;
  downloadBytes(new TextEncoder().encode(buildProjectTxt(p)), fileBase(p, "ترجمة") + ".txt", "text/plain;charset=utf-8");
  toast("تم تنزيل ملف TXT.", "ok");
}

function doExportDocx() {
  const p = state.project;
  if (!p) return;
  const bytes = buildDocx(projectToDocxBlocks(p), { title: p.title || "مشروع ترجمة" });
  downloadBytes(
    bytes,
    fileBase(p, "ترجمة") + ".docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
  toast("تم تنزيل ملف DOCX.", "ok");
}

function doExportReviewTxt() {
  const p = state.project;
  if (!p || !p.review) return;
  downloadBytes(new TextEncoder().encode(buildReviewTxt(p)), fileBase(p, "مراجعة") + ".txt", "text/plain;charset=utf-8");
  toast("تم تنزيل تقرير المراجعة TXT.", "ok");
}

function doExportReviewDocx() {
  const p = state.project;
  if (!p || !p.review) return;
  const bytes = buildDocx(reviewToDocxBlocks(p), { title: "تقرير المراجعة" });
  downloadBytes(
    bytes,
    fileBase(p, "مراجعة") + ".docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
  toast("تم تنزيل تقرير المراجعة DOCX.", "ok");
}

function openExportModal() {
  const p = state.project;
  if (!p) return;
  const hasReview = Boolean(p.review);
  $("#btnCopyTr").disabled = !p.translation;
  $("#btnDlTxt").disabled = !p.translation;
  $("#btnDlDocx").disabled = !p.translation;
  $("#btnDlReviewTxt2").disabled = !hasReview;
  $("#btnDlReviewDocx2").disabled = !hasReview;
  $("#btnDlReviewTxt2").title = hasReview ? "" : "اعمل مراجعة مستقلة الأول";
  $("#btnDlReviewDocx2").title = hasReview ? "" : "اعمل مراجعة مستقلة الأول";
  $("#exportHint").textContent = hasReview
    ? "الملفات بتتبني على جهازك من بيانات المشروع المحفوظة."
    : "تقرير المراجعة مش متاح قبل ما تعمل «مراجعة مستقلة».";
  $("#exportModal").hidden = false;
  $("#btnCloseExport").focus();
}

function closeExportModal() {
  $("#exportModal").hidden = true;
}

/* ------------------------------------------------------------
   18) شاشة الإعدادات
   ------------------------------------------------------------ */

function fillSettingsForm() {
  const s = state.settings;
  $("#preset").value = PRESETS[s.preset] ? s.preset : "custom";
  $("#baseUrl").value = s.baseUrl || "";
  $("#apiKey").value = s.apiKey || "";
  $("#model").value = s.model || "";
  $("#apiKey").type = "password";
  $("#btnToggleKey").textContent = "إظهار";
  renderEndpointPreview();
}

function readSettingsForm() {
  return {
    preset: $("#preset").value,
    baseUrl: $("#baseUrl").value.trim(),
    apiKey: $("#apiKey").value.trim(),
    model: $("#model").value.trim(),
  };
}

function fillModelOptions(models) {
  const list = $("#modelList");
  list.innerHTML = "";
  for (const id of models) {
    const opt = document.createElement("option");
    opt.value = id;
    list.appendChild(opt);
  }
  const hint = $("#modelsHint");
  if (models.length) {
    hint.textContent = `الـAPI رجّع ${models.length} موديل. اضغط على حقل الموديل واختار واحد، أو اكتب الاسم بنفسك.`;
  } else {
    hint.textContent = "الـAPI رجّع قائمة فاضية. اكتب اسم الموديل يدويًا من توثيق المزوّد.";
  }
}

async function fetchModels() {
  const form = readSettingsForm();
  const host = $("#testResult");
  host.hidden = false;
  host.replaceChildren();
  if (!form.baseUrl) {
    host.appendChild(banner("error", "حدّد عنوان الـAPI الأول."));
    return;
  }
  if (!form.apiKey && !usesReadyServer(form.baseUrl)) {
    host.appendChild(banner("error", "أدخل المفتاح الأول."));
    return;
  }
  host.appendChild(loadingRow("بيتم جلب قائمة الموديلات…"));
  setBusy(true);
  try {
    const data = await apiRequest("/models", { apiKey: form.apiKey, baseUrl: form.baseUrl, timeoutMs: 30000 });
    const models = Array.isArray(data && data.data)
      ? data.data.map((m) => m && m.id).filter(Boolean)
      : [];
    host.replaceChildren();
    fillModelOptions(models);
    host.appendChild(
      banner(models.length ? "ok" : "info", models.length ? `تم جلب ${models.length} موديل من المزوّد.` : "القائمة رجعت فاضية.", {
        detail: models.slice(0, 20).join("\n"),
      })
    );
  } catch (err) {
    host.replaceChildren();
    host.appendChild(apiErrorBanner(err, { retry: () => fetchModels() }));
  } finally {
    setBusy(false);
  }
}

async function runConnectionTest() {
  const form = readSettingsForm();
  const host = $("#testResult");
  host.hidden = false;
  host.replaceChildren();
  if (!form.baseUrl) {
    host.appendChild(banner("error", "حدّد عنوان الـAPI الأول."));
    return;
  }
  if (!form.apiKey && !usesReadyServer(form.baseUrl)) {
    host.appendChild(banner("error", "أدخل المفتاح الأول."));
    return;
  }
  host.appendChild(loadingRow("بيتم اختبار الاتصال بالـAPI…"));
  setBusy(true);
  try {
    const data = await apiRequest("/models", { apiKey: form.apiKey, baseUrl: form.baseUrl, timeoutMs: 30000 });
    const models = Array.isArray(data && data.data) ? data.data.map((m) => m && m.id).filter(Boolean) : [];
    host.replaceChildren();
    if (models.length) fillModelOptions(models);
    host.appendChild(
      banner("ok", `نجح الاتصال بـ ${hostOf(form.baseUrl)}: الـAPI رجّع ${models.length} موديل.`, {
        detail: models.slice(0, 12).join("\n"),
      })
    );

    if (form.model) {
      host.appendChild(loadingRow("بيتم تجربة توليد بسيط بالموديل المحدد…"));
      const res = await apiRequest("/chat/completions", {
        method: "POST",
        body: {
          model: form.model,
          messages: [{ role: "user", content: "اكتب كلمة واحدة فقط: تم" }],
          max_tokens: 96,
          temperature: 0,
        },
        apiKey: form.apiKey,
        baseUrl: form.baseUrl,
        timeoutMs: 60000,
      });
      const reply =
        (res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || "";
      const loadingEl = host.querySelector(".loading");
      if (loadingEl) loadingEl.remove();
      const replyText = String(reply || "").trim();
      host.appendChild(
        banner(
          replyText ? "ok" : "info",
          replyText
            ? `الموديل «${form.model}» رد على طلب تجربة.`
            : `الموديل «${form.model}» رد على الطلب لكن من غير نص.`,
          {
            detail: replyText
              ? "رد الموديل: " + replyText
              : "ده بيحصل مع موديلات التفكير لما تكون التوكينات قليلة، أو مع موديل مش متخصص في المحادثة. جرّب موديل تاني زي openai/gpt-oss-120b، أو جرّب الترجمة نفسها — الترجمة مش محدودة بتوكينات التجربة.",
          }
        )
      );
    } else {
      host.appendChild(
        banner("info", "مفيش موديل محدد، فاختبرنا الاتصال بالمزوّد بس. حدّد موديل واختبر تاني لو عايز تتأكد إنه شغال.")
      );
    }
  } catch (err) {
    host.replaceChildren();
    host.appendChild(apiErrorBanner(err, { retry: () => runConnectionTest() }));
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------
   19) ربط الأحداث
   ------------------------------------------------------------ */

function wireEvents() {
  $$('.tab[data-nav]').forEach((tab) => {
    tab.addEventListener("click", () => setView(tab.dataset.nav));
  });

  $$("#paneSwitch .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$("#paneSwitch .tab").forEach((t) => t.classList.toggle("active", t === tab));
      const target = document.getElementById(tab.dataset.pane);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  const src = $("#srcText");
  src.addEventListener("input", () => {
    const words = countWords(src.value);
    $("#srcCount").textContent = RLM + `${words} كلمة · ${src.value.length} حرف`;
  });

  $("#btnClearSrc").addEventListener("click", () => {
    src.value = "";
    $("#srcCount").textContent = "0 كلمة · 0 حرف";
    src.focus();
  });

  $("#btnGoSettings").addEventListener("click", () => setView("settings"));
  $("#btnAnalyze").addEventListener("click", handleAnalyze);
  $("#btnTranslate").addEventListener("click", handleTranslate);
  $("#btnReview").addEventListener("click", handleReview);
  $("#btnExport").addEventListener("click", openExportModal);
  $("#btnOpenReview").addEventListener("click", () => setView("review"));
  $("#btnBack").addEventListener("click", () => setView("projects"));
  $("#btnBackToWork").addEventListener("click", () => setView("work"));

  $("#projTitle").addEventListener("input", () => {
    if (!state.project) return;
    state.project.title = $("#projTitle").value.trim() || "بدون اسم";
    persistSoon();
  });

  $$("#variantSeg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.variant = btn.dataset.variant;
      renderTranslationPane();
    });
  });

  $("#chkDiff").addEventListener("change", renderTranslationPane);

  $("#btnCloseExport").addEventListener("click", closeExportModal);
  $("#exportModal").addEventListener("click", (e) => {
    if (e.target === $("#exportModal")) closeExportModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#exportModal").hidden) closeExportModal();
  });
  $("#btnCopyTr").addEventListener("click", doCopyTranslation);
  $("#btnDlTxt").addEventListener("click", doExportTxt);
  $("#btnDlDocx").addEventListener("click", doExportDocx);
  $("#btnDlReviewTxt2").addEventListener("click", doExportReviewTxt);
  $("#btnDlReviewDocx2").addEventListener("click", doExportReviewDocx);
  $("#btnExportReviewTxt").addEventListener("click", doExportReviewTxt);
  $("#btnExportReviewDocx").addEventListener("click", doExportReviewDocx);

  $("#preset").addEventListener("change", () => {
    const preset = $("#preset").value;
    const base = PRESETS[preset] ? PRESETS[preset].baseUrl : "";
    if (preset !== "custom") $("#baseUrl").value = base;
    renderEndpointPreview();
  });
  $("#baseUrl").addEventListener("input", renderEndpointPreview);
  $("#btnToggleKey").addEventListener("click", () => {
    const input = $("#apiKey");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("#btnToggleKey").textContent = show ? "إخفاء" : "إظهار";
  });
  $("#btnSaveSettings").addEventListener("click", () => {
    const form = readSettingsForm();
    if (!form.baseUrl) {
      toast("عنوان الـAPI مطلوب.", "error");
      $("#baseUrl").focus();
      return;
    }
    saveSettings(form);
    toast("تم حفظ الإعدادات على هذا الجهاز.", "ok");
  });
  $("#btnDeleteKey").addEventListener("click", () => {
    if (!state.settings.apiKey) {
      toast("مفيش مفتاح محفوظ أصلًا.");
      return;
    }
    const ok = window.confirm("هيتم مسح المفتاح من localStorage على هذا المتصفح، وهتحتاج تدخله تاني. متأكد؟");
    if (!ok) return;
    saveSettings({ apiKey: "" });
    $("#apiKey").value = "";
    $("#testResult").hidden = true;
    toast("تم مسح المفتاح من الجهاز.", "ok");
  });
  $("#btnFetchModels").addEventListener("click", fetchModels);
  $("#btnTest").addEventListener("click", runConnectionTest);
}

/* ------------------------------------------------------------
   20) التشغيل
   ------------------------------------------------------------ */

function init() {
  state.settings = loadSettings();
  wireEvents();
  fillSettingsForm();
  renderKeyState();
  refreshBadge();
  setView("new");
  if (storageBroken) {
    toast("التخزين المحلي مش متاح؛ المشاريع مش هتتحفظ بعد إغلاق الصفحة.", "error");
  }
}

init();

/* ------------------------------------------------------------
   21) الشاشة البسيطة: نص أو ملف → ترجمة → تنزيل بنفس الصيغة
   ------------------------------------------------------------ */

const FORMAT_LABEL = { docx: "Word", txt: "نص", html: "HTML", md: "Markdown", srt: "SRT", pdf: "PDF" };
const FORMAT_EXT = { docx: "docx", txt: "txt", html: "html", md: "md", srt: "srt", pdf: "pdf" };
const READY_FORMATS = Object.keys(FORMAT_LABEL);

const quick = { source: "", raw: "", result: "", format: "docx", fileName: "", fileBytes: null, outBytes: null };

function quickNote(kind, message, { detail = "", actions = [] } = {}) {
  const host = $("#quickStatus");
  host.replaceChildren();
  if (!message) return;
  host.appendChild(banner(kind, message, { detail, actions }));
}

function quickLoading(message) {
  const host = $("#quickStatus");
  host.replaceChildren();
  host.appendChild(loadingRow(message));
}

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzipAll(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66000; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("الملف مش ZIP صالح (مش ملف Office؟)");
  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) throw new Error("فهرس ZIP تالف");
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOff = view.getUint32(ptr + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error("طريقة ضغط غير مدعومة في الملف: " + method);
    entries.set(name, data);
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function ensureRtl(node) {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const run = node.parentNode;
  if (!run || run.localName !== "r") return;
  let rPr = Array.from(run.childNodes).find((n) => n.localName === "rPr");
  if (!rPr) {
    rPr = node.ownerDocument.createElementNS(W, "w:rPr");
    run.insertBefore(rPr, run.firstChild);
  }
  if (!Array.from(rPr.childNodes).some((n) => n.localName === "rtl")) {
    rPr.appendChild(node.ownerDocument.createElementNS(W, "w:rtl"));
  }
}

const PHASE_MODES = ["translate", "humanize", "polish"];

const DOMAIN_TERMS = {
  legal: [["المستأجر", "tenant"], ["المؤجر", "landlord"], ["الإيجار", "lease"], ["الشرط الجزائي", "penalty clause"], ["التعويض", "compensation"], ["الاختصاص القضائي", "jurisdiction"], ["الطرف الأول", "first party"], ["الطرف الثاني", "second party"], ["الفسخ", "termination"], ["الضمان", "warranty"], ["حسن النية", "good faith"], ["الإقرار", "acknowledgment"], ["الالتزام", "obligation"], ["المخالفة", "breach"]],
  medical: [["التهاب", "inflammation"], ["التشخيص", "diagnosis"], ["العلاج", "treatment"], ["الجرعة", "dosage"], ["الأعراض", "symptoms"], ["المريض", "patient"], ["الفحص", "examination"], ["المزمن", "chronic"], ["الحاد", "acute"], ["الجراحة", "surgery"], ["المناعة", "immunity"], ["الأشعة", "radiology"]],
  technical: [["الخادم", "server"], ["قاعدة البيانات", "database"], ["الواجهة البرمجية", "API"], ["الطلب", "request"], ["الاستجابة", "response"], ["التحقق", "validation"], ["النشر", "deployment"], ["المتغير", "variable"], ["الدالة", "function"], ["الذاكرة", "memory"], ["التشفير", "encryption"], ["النسخ الاحتياطي", "backup"]],
  financial: [["الإيرادات", "revenue"], ["المصروفات", "expenses"], ["الأرباح", "profit"], ["الالتزامات", "liabilities"], ["الأصول", "assets"], ["الميزانية العمومية", "balance sheet"], ["التدفق النقدي", "cash flow"], ["الاستهلاك", "depreciation"], ["المخصصات", "provisions"], ["المراجعة", "audit"]],
  academic: [["الدراسة", "study"], ["الفرضية", "hypothesis"], ["المنهجية", "methodology"], ["العينة", "sample"], ["النتائج", "findings"], ["المراجع", "references"], ["الاستشهاد", "citation"], ["التحليل", "analysis"], ["الملخص", "abstract"]],
  marketing: [["العلامة التجارية", "brand"], ["الجمهور المستهدف", "target audience"], ["العرض", "offer"], ["التحويل", "conversion"], ["الحملة", "campaign"], ["الرسالة", "message"], ["الميزة", "benefit"], ["السعر", "pricing"]],
  journalistic: [["المصدر", "source"], ["التصريح", "statement"], ["التحقيق", "investigation"], ["الخبر", "report"], ["الناطق الرسمي", "spokesperson"], ["الحادث", "incident"]],
  engineering: [["التحمل", "load"], ["الضغط", "pressure"], ["الصلابة", "rigidity"], ["الصيانة", "maintenance"], ["المواصفات", "specifications"], ["التشغيل", "operation"], ["السلامة", "safety"]]
};

const DOMAIN_HINTS = {
  legal: ["عقد", "اتفاق", "قانون", "محكمة", "تعويض", "contract", "agreement", "court", "jurisdiction", "tenant", "lease", "liability"],
  medical: ["طبي", "مريض", "التهاب", "جرعة", "تشخيص", "patient", "clinical", "diagnosis", "symptoms", "dose", "medical"],
  technical: ["api", "json", "خادم", "برمج", "كود", "server", "database", "software", "deployment", "function", "code"],
  financial: ["مالي", "محاسب", "إيراد", "ميزانية", "أرباح", "revenue", "balance sheet", "audit", "cash flow", "ifrs"],
  academic: ["بحث", "دراسة", "منهجية", "فرضية", "المراجع", "study", "hypothesis", "methodology", "abstract", "citation"],
  marketing: ["تسويق", "علامة تجارية", "حملة", "إعلان", "براند", "campaign", "brand", "conversion", "audience"],
  journalistic: ["خبر", "مصدر", "تصريح", "تحقيق", "report", "spokesperson", "investigation", "press"],
  engineering: ["هندس", "ضغط", "صيانة", "مواصفات", "load", "pressure", "maintenance", "specifications"],
  religious: ["آية", "حديث", "فقه", "سورة", "شرع", "verse", "scripture", "jurisprudence", "worship"],
  literary: ["شعر", "رواية", "قصة", "قصيدة", "سرد", "poem", "novel", "story", "verse novel", "prose"]
};

function customTerms() {
  try {
    const raw = localStorage.getItem("translationStudio.customTerms.v1");
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function effectiveDomain(text) {
  const forced = optsDomain();
  if (forced && PROFILES[forced]) return forced;
  return detectDomain(text);
}

function detectDomain(text) {
  const t = String(text || "").toLowerCase();
  let best = "";
  let bestScore = 0;
  for (const [d, hints] of Object.entries(DOMAIN_HINTS)) {
    let score = 0;
    for (const h of hints) if (t.includes(String(h).toLowerCase())) score += 1;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return bestScore >= 2 ? best : "";
}

function glossaryMatches(text, domain) {
  const prof = profileFor(domain);
  const src = String(text || "");
  const lower = src.toLowerCase();
  const hits = [];
  for (const [en, ar, banned, note] of prof.terms) {
    const enHit = en && lower.includes(String(en).toLowerCase());
    const arHit = ar && src.includes(String(ar).split(" / ")[0]);
    if (enHit || arHit) {
      let line = `${en} = ${ar}`;
      if (banned) line += ` (ممنوع: ${banned})`;
      if (note) line += ` — ${note}`;
      hits.push(line);
    }
  }
  return hits.slice(0, 30);
}

function detectGlossary(text) {
  const d = effectiveDomain(text);
  const base = d ? glossaryMatches(text, d) : [];
  const lower = String(text || "").toLowerCase();
  const custom = customTerms()
    .filter((x) => x && x.en && x.ar)
    .filter((x) => lower.includes(String(x.en).toLowerCase()) || String(text || "").includes(String(x.ar)))
    .map((x) => `${x.en} = ${x.ar}${x.banned ? " (ممنوع: " + x.banned + ")" : ""}`);
  return base.concat(custom).slice(0, 34);
}

function profileRulesText(domain) {
  const prof = profileFor(domain);
  return prof && prof.rules && prof.rules.length ? prof.rules.join(" ") : "";
}
const LS_TONE = "translationStudio.tone.v1";
const LS_LIT = "translationStudio.litStyle.v1";

function literaryStyleLine() {
  let v = "free";
  try { v = localStorage.getItem(LS_LIT) || "free"; } catch (_) {}
  if (v === "literal") return "أسلوب أدبي: حرفي أمين — التزم بالصورة والمعنى الأقرب للنص الأصلي حتى لو خسر الإيقاع.";
  return "أسلوب أدبي: متحرر — الأولوية لروح النص والمجاز والإيقاع في العربية، مع الحفاظ على المعنى.";
}

function optsDomain() {
  try { return localStorage.getItem("translationStudio.domain.v1") || ""; } catch (_) { return ""; }
}

function currentTone() {
  try {
    return localStorage.getItem(LS_TONE) || "auto";
  } catch (_) {
    return "auto";
  }
}

function translationToneLine() {
  const t = currentTone();
  if (t === "modern") return "اكتب بالفصحى المعاصرة السهلة (لغة صحف وكتب حديثة، مش لغة تراثية).";
  if (t === "classical") return "اكتب بالفصحى الكلاسيكية المتينة (تراكيب تراثية جزلة، بلا عامية).";
  if (t === "egyptian") return "اكتب بالعامية المصرية الطبيعية اللي بنتكلمها، بلا فصحى مصطنعة.";
  return "اختار المستوى اللغوي المناسب للنص تلقائيًا (فصحى معاصرة افتراضيًا إلا لو النص حواري).";
}

function phaseSystem(mode, targetLang) {
  if (mode === "translate") {
    return (
      "أنت مترجم محترف. هتاخد مصفوفة نصوص من مستند واحد وترجمها كلها إلى " + languageName(targetLang) + ". " +
      "ممنوع إضافة أي كلمة أو جملة أو شرح من بره النص، وممنوع التفسير داخل الترجمة، وممنوع الحشو لتحسين السلاسة. " +
      "خلّي عدد الجمل والفقرات ونفس المعلومات بالظبط. " +
      "ترجم المعنى مش الكلمات: ممنوع التركيب الحرفي أو نقل بنية الجملة الإنجليزية. لو التعبير الحرفي غلط أو غريب في العربية، " +
      "اكتب اللي العربي هيقوله فعلًا في الموقف ده. أمثلة على الممنوع: «خذ مكان» بدل «حدث/وقع»، «جعل قرار» بدل «اتخذ قرار»، " +
      "«في نهاية اليوم» بدل «في النهاية»، «على أساس يومي» بدل «يوميًا»، «يقوم بعمل» بدل «يعمل»، و«لديه القدرة على» بدل «يقدر». " +
      (translationToneLine() ? translationToneLine() + " " : "") +
      (profileRulesText(optsDomain()) ? profileRulesText(optsDomain()) + " " : "") +
      (literaryStyleLine() ? literaryStyleLine() + " " : "") +
      "مسرد إلزامي: أي مصطلح مذكور في آخر الطلب استخدمه بالحرف. أي مصطلح مش في المسرد ترجمه ترجمة سياقية صحيحة بمعناه " +
      "(ممنوع تسيبه إنجليزي في النص، وممنوع تخترع معنى قريب). " +
      "الأمانة للمعنى شرط مطلق: ممنوع أي جملة تبعد عن معنى الأصل أو تضيف معلومة مش موجودة؛ الحرية في الصياغة بس. " +
      'ترد بكائن JSON واحد فقط بالشكل: {"items":["..."]} بنفس عدد العناصر وبنفس الترتيب. ' +
      "ممنوع تدمج عنصرين أو تقسّم عنصر. العنصر الفاضي يرجّع فاضي. ممنوع تترجم الأرقام أو المعادلات أو الأكواد، وسيبها زي ما هي."
    );
  }
  if (mode === "humanize") {
    return (
      "أنت محرر محترف. هتاخد مصفوفة نصوص مترجمة وتعيد صياغتها بحيث تقرأ كأن إنسانًا متمكنًا كتبها بلغته الأم. " +
      HUMAN_RULES +
      ' ترد بكائن JSON واحد فقط بالشكل: {"items":["..."]} بنفس عدد العناصر وبنفس الترتيب، وممنوع تدمج أو تقسّم عنصرًا.'
    );
  }
  if (mode === "terms") {
    return (
      "أنت مدقق مصطلحات. هتاخد مصفوفة نصوص مترجمة ومسردًا إلزاميًا. ألزم النص بالمسرد: أي مصطلح في المسرد لازم يظهر " +
      "بالمقابل العربي المحدد له في كل مرة، ولو النص استخدم مقابلًا مختلفًا استبدله بالمقابل المعتمد. " +
      "ممنوع تغيير أي شيء آخر، وممنوع إضافة أو حذف معلومة. " +
      ' ترد بكائن JSON واحد فقط بالشكل: {"items":["..."]} بنفس عدد العناصر وبنفس الترتيب.'
    );
  }
  if (mode === "language") {
    return (
      "أنت مدقق لغوي نهائي. هتاخد مصفوفة نصوص عربية وتصلّح الأخطاء الإملائية والنحوية والترقيم واتجاه النص والأرقام فقط. " +
      "ممنوع تغيير الأسلوب أو المعنى أو إضافة أي كلمة من بره النص. " +
      ' ترد بكائن JSON واحد فقط بالشكل: {"items":["..."]} بنفس عدد العناصر وبنفس الترتيب.'
    );
  }
  return (
    "أنت مدقق لغوي صارم. هتاخد مصفوفة نصوص وتصلّح أي أثر يخليها تبان مكتوبة بآلة: ترجمة حرفية، ركاكة، تكرار، حشو، " +
    "أدوات ربط زايدة، تماثل في طول الجمل، أو لغة مصقولة زيادة. أعد صياغة المواضع اللي فيها المشكلة بس، وسيب الباقي كما هو، " +
    "وحافظ على كل الأرقام والأسماء والمعاني. " +
    "افحص أمانة المعنى: قارن كل جملة بالأصل، ولو فيه انحراف أو إضافة أو حذف، صحّحه. " +
    ' ترد بكائن JSON واحد فقط بالشكل: {"items":["..."]} بنفس عدد العناصر وبنفس الترتيب.'
  );
}

async function mapTextBatch(items, targetLang, mode, opts) {
  const CHUNK = opts.chunkSize || 16;
  const out = (opts.existing || []).slice();
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : () => {};
  const signal = opts.signal;
  const extra = opts.extra || "";
  const glossary = opts.glossary || [];
  const temperature = mode === "translate" ? 0.2 : mode === "humanize" ? 0.8 : 0.4;
  onProgress(out.length);
  while (out.length < items.length) {
    if (signal && signal.aborted) {
      const e = new Error("stopped");
      e.name = "AbortError";
      throw e;
    }
    const startAt = out.length;
    const chunk = items.slice(startAt, startAt + CHUNK);
    const glossaryLine = glossary.length ? `\nمسرد إلزامي (استخدم هذه التراجم بالحرف): ${glossary.join(" | ")}` : "";
    const contextLine = out.length
      ? `\nآخر جزء مترجم (للسياق والأسلوب فقط، مش جزء من المطلوب): "${String(out[out.length - 1] || "").slice(0, 240)}"`
      : "";
    const user =
      `اللغة الهدف: ${languageName(targetLang)}.\n` +
      (extra ? extra + "\n" : "") +
      glossaryLine +
      contextLine +
      `\nعدد العناصر: ${chunk.length}\nالعناصر:\n${JSON.stringify(chunk)}`;
    let arr = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (signal && signal.aborted) {
        const e = new Error("stopped");
        e.name = "AbortError";
        throw e;
      }
      try {
        const { content } = await chatComplete({
          messages: [
            { role: "system", content: phaseSystem(mode, targetLang) },
            { role: "user", content: user },
          ],
          json: true,
          temperature,
        });
        const parsed = parseModelJson(content);
        const cand = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.items) ? parsed.items : null;
        if (cand && cand.length === chunk.length) {
          arr = cand.map((v) => (typeof v === "string" ? v : String(v == null ? "" : v)));
          break;
        }
        lastErr = new Error(`عدد العناصر مختلف (${cand ? cand.length : 0} بدل ${chunk.length})`);
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
        lastErr = e;
      }
      await sleepMs(600 * attempt);
    }
    if (!arr) {
      throw new ApiError(
        "دفعة فشلت بعد 3 محاولات" + (lastErr && lastErr.message ? ": " + lastErr.message : ""),
        { kind: "chunk" }
      );
    }
    out.push(...arr);
    onProgress(out.length);
    if (out.length < items.length) await sleepMs(800);
  }
  return out;
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function translateArray(items, targetLang, extra = "", opts = {}) {
  return mapTextBatch(items, targetLang, "translate", Object.assign({ extra }, opts));
}

function splitIntoParagraphs(text) {
  const raw = String(text || "").replace(/\r/g, "");
  const blocks = raw.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const out = [];
  for (const b of blocks) {
    if (b.length <= 2400) { out.push(b); continue; }
    const sentences = b.match(/[^.!?؟…]+[.!?؟…]*\s*/g) || [b];
    let buf = "";
    for (const snt of sentences) {
      if ((buf + snt).length > 2000 && buf) { out.push(buf.trim()); buf = snt; }
      else buf += snt;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  return out.length ? out : [String(text || "").trim()].filter(Boolean);
}

function ensureProgressUi() {
  let el = document.getElementById("quickProgress");
  if (el) return el;
  const host = document.getElementById("quickStatus");
  if (!host || !host.parentNode) return null;
  el = document.createElement("div");
  el.id = "quickProgress";
  el.style.cssText = "margin-top:10px;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:10px 12px;background:#111116";
  const bar = document.createElement("div");
  bar.style.cssText = "height:6px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden";
  const fill = document.createElement("i");
  fill.id = "quickProgressFill";
  fill.style.cssText = "display:block;height:100%;width:0;background:#C8A13A;transition:width .25s";
  bar.appendChild(fill);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;align-items:center;gap:10px;margin-top:8px;font-size:.8rem;color:#9A9689";
  const txt = document.createElement("span");
  txt.id = "quickProgressText";
  txt.textContent = "بيتم التجهيز…";
  const stop = document.createElement("button");
  stop.type = "button";
  stop.className = "ghost small";
  stop.id = "btnQuickStop";
  stop.textContent = "إيقاف";
  const resume = document.createElement("button");
  resume.type = "button";
  resume.className = "ghost small";
  resume.id = "btnQuickResume";
  resume.textContent = "استكمال";
  resume.hidden = true;
  stop.addEventListener("click", () => {
    if (quick.job && quick.job.controller) quick.job.controller.abort();
  });
  resume.addEventListener("click", () => resumeQuickJob());
  row.appendChild(txt);
  row.appendChild(stop);
  row.appendChild(resume);
  el.appendChild(bar);
  el.appendChild(row);
  host.parentNode.insertBefore(el, host.nextSibling);
  return el;
}

function setQuickProgress(done, total, note) {
  const el = ensureProgressUi();
  if (!el) return;
  const pct = total ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
  const fill = document.getElementById("quickProgressFill");
  const txt = document.getElementById("quickProgressText");
  if (fill) fill.style.width = pct + "%";
  if (txt) txt.textContent = note ? (typeof t === "function" ? t(note) : note) : (isEn() ? `Done ${done} of ${total} steps (${pct}%)` : `خلصت ${done} من ${total} دفعة (${pct}%)`);
}

function hideQuickProgress() {
  const el = document.getElementById("quickProgress");
  if (el) el.remove();
}

async function fidelityPass(sourceItems, outItems, lang, opts = {}) {
  const CHUNK = 10;
  const res = outItems.slice();
  let fixes = 0;
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : () => {};
  const signal = opts.signal;
  for (let i = 0; i < sourceItems.length; i += CHUNK) {
    if (signal && signal.aborted) { const e = new Error("stopped"); e.name = "AbortError"; throw e; }
    const srcChunk = sourceItems.slice(i, i + CHUNK);
    const outChunk = outItems.slice(i, i + CHUNK);
    const system =
      "أنت مدقق أمانة للمعنى. هتاخد أزواج (الأصل، الترجمة) وتراجع كل ترجمة جملة بجملة: " +
      "لو فيه حذف أو إضافة أو انحراف في المعنى، صحّحه. ممنوع تحسين الأسلوب أو إضافة أي معلومة أو شرح. " +
      "حافظ على الأرقام والأسماء. " +
      'رد بكائن JSON واحد فقط بالشكل: {"items":["..."]} بنفس عدد العناصر وبنفس الترتيب.';
    const user = JSON.stringify(srcChunk.map((src, k) => ({ src, out: outChunk[k] })));
    let arr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const { content } = await chatComplete({
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          json: true,
          temperature: 0.1,
        });
        const parsed = parseModelJson(content);
        const cand = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.items) ? parsed.items : null;
        if (cand && cand.length === srcChunk.length) {
          arr = cand.map((v) => (typeof v === "string" ? v : String(v == null ? "" : v)));
          break;
        }
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
      }
      await sleepMs(600);
    }
    if (arr) {
      for (let k = 0; k < arr.length; k++) {
        if (arr[k] && arr[k].trim() && arr[k].trim() !== outChunk[k].trim()) {
          fixes += 1;
          res[i + k] = arr[k];
        }
      }
    }
    onProgress(Math.min(i + CHUNK, sourceItems.length));
    await sleepMs(600);
  }
  return { items: res, fixes };
}

function numbersIn(text) {
  return (String(text || "").match(/\d+(?:[.,]\d+)?/g) || []).sort().join(",");
}

function completenessReport(sourceItems, finalItems) {
  const src = sourceItems.join("\n");
  const out = finalItems.join("\n");
  const srcSent = (src.match(/[.!?؟…]+/g) || []).length;
  const outSent = (out.match(/[.!?؟…]+/g) || []).length;
  const numbersMatch = numbersIn(src) === numbersIn(out);
  return {
    paragraphs: { src: sourceItems.length, out: finalItems.length, ok: sourceItems.length === finalItems.length },
    sentences: { src: srcSent, out: outSent },
    numbersMatch,
  };
}

function missingGlossaryTerms(sourceItems, finalItems, glossary) {
  if (!glossary || !glossary.length) return [];
  const out = finalItems.join(" ");
  const missing = [];
  for (const line of glossary) {
    const m = String(line).match(/^(.*?) = (.*?)(?: \(ممنوع| —|$)/);
    if (!m) continue;
    const ar = String(m[2]).split(" / ")[0].trim();
    const present = ar && (out.includes(ar) || out.includes("ال" + ar) || out.includes("و" + ar) || out.includes(ar + "ات"));
    if (ar && !present) missing.push(String(m[1]).trim() + " → " + ar);
  }
  return missing;
}

async function runQuickPipeline(job) {
  const n = job.sourceItems.length;
  const total = n * 3;
  let items = job.sourceItems;
  for (let ph = 0; ph < 3; ph++) {
    if (job.controller.signal.aborted) {
      const e = new Error("stopped");
      e.name = "AbortError";
      throw e;
    }
    const done = job.results[ph];
    if (done && done.length === items.length) { items = done; continue; }
    const out = await mapTextBatch(items, job.lang, PHASE_MODES[ph], {
      extra: ph === 0 ? job.extra : "",
      signal: job.controller.signal,
      existing: done || [],
      glossary: job.glossary || [],
      onProgress: (d) => setQuickProgress(n * ph + d, total, ph === 0 ? undefined : ph === 1 ? `إعادة صياغة بشرية: ${d} من ${n}` : `مراجعة نهائية: ${d} من ${n}`),
    });
    job.results[ph] = out;
    items = out;
  }
  return items;
}

async function resumeQuickJob() {
  if (!quick.job) return;
  const resumeBtn = document.getElementById("btnQuickResume");
  const stopBtn = document.getElementById("btnQuickStop");
  if (resumeBtn) resumeBtn.hidden = true;
  if (stopBtn) stopBtn.hidden = false;
  quick.job.controller = new AbortController();
  setBusy(true);
  $("#btnQuickTranslate").disabled = true;
  try {
    const outItems = await runQuickPipeline(quick.job);
    finishQuickResult(outItems, quick.job);
  } catch (e) {
    handleQuickPipelineError(e);
  } finally {
    setBusy(false);
    $("#btnQuickTranslate").disabled = !READY_FORMATS.includes(quick.format);
  }
}

function finishQuickResult(outItems, job) {
  const joined = outItems.join("\n\n");
  quick.source = job.sourceText || quick.source;
  quick.raw = job.rawText || joined;
  quick.result = joined;
  const box = $("#quickResult");
  const wrap = $("#quickResultWrap");
  box.classList.remove("is-loading");
  box.textContent = quick.result;
  const preBox = $("#preHumanBox");
  const preText = $("#preHumanText");
  if (preBox && preText) {
    if (quick.raw && quick.raw !== quick.result) { preText.textContent = quick.raw; preBox.hidden = false; }
    else { preText.textContent = ""; preBox.hidden = true; }
  }
  $("#quickMeta").textContent = RLM + `اللغة الهدف: ${languageName(job.lang)} · ${countWords(quick.source)} كلمة`;
  wrap.hidden = false;
  hideQuickProgress();
  quickNote("ok", "خلصت الترجمة.");
  wrap.scrollIntoView({ behavior: "smooth", block: "start" });
  try { renderVersions(); } catch (_) {}
}

function handleQuickPipelineError(err) {
  const stopped = err && err.name === "AbortError";
  const resumeBtn = document.getElementById("btnQuickResume");
  const stopBtn = document.getElementById("btnQuickStop");
  if (stopped) {
    if (resumeBtn) resumeBtn.hidden = false;
    if (stopBtn) stopBtn.hidden = true;
    setQuickProgress(0, 1, "اتوقف. تقدر تكمّل من نفس المكان.");
    quickNote("info", "الترجمة اتوقفت. اضغط «استكمال» لتكمل من نفس الدفعة.");
    return;
  }
  hideQuickProgress();
  const host = $("#quickStatus");
  host.replaceChildren();
  host.appendChild(apiErrorBanner(err, { retry: () => handleQuickTranslate() }));
}

async function translateDocxBytes(bytes, targetLang, ctx = {}) {
  const entries = await unzipAll(bytes);
  const docKey = "word/document.xml";
  if (!entries.has(docKey)) throw new Error("الملف مش مستند Word صالح (مفيش word/document.xml).");
  const xmlText = new TextDecoder().decode(entries.get(docKey));
  const xml = new DOMParser().parseFromString(xmlText, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) throw new Error("محتوى المستند مش XML صالح.");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const nodes = Array.from(xml.getElementsByTagNameNS(W, "t"));
  const idx = nodes.map((n, i) => i).filter((i) => (nodes[i].textContent || "").trim().length > 0);
  if (!idx.length) throw new Error("مفيش نص قابل للترجمة في المستند.");
  const items = idx.map((i) => nodes[i].textContent);
  if (ctx.pipeline) {
    ctx.pipeline.sourceItems = items;
    if (!ctx.pipeline.glossary || !ctx.pipeline.glossary.length) {
      ctx.pipeline.glossary = detectGlossary(items.join(" "));
    }
  }
  let translated = ctx.pipeline
    ? await runQuickPipeline(ctx.pipeline)
    : await translateArray(items, targetLang, "دي فقرات من مستند Word، حافظ على الترقيم والرموز.");
  if (ctx.pipeline) {
    try {
      const fid = await fidelityPass(items, translated, targetLang, { signal: ctx.pipeline.controller.signal });
      translated = fid.items;
    } catch (e) {
      if (e && e.name === "AbortError") throw e;
    }
  }
  if (!Array.isArray(translated) || translated.length !== items.length) {
    throw new ApiError("عدد الفقرات المترجمة مش مطابق للأصل، فمش هنستخدم الملف ده.", { kind: "chunk" });
  }
  idx.forEach((nodeIdx, k) => {
    nodes[nodeIdx].textContent = translated[k];
    if (targetLang === "ar") ensureRtl(nodes[nodeIdx]);
  });
  let outXml = new XMLSerializer().serializeToString(xml);
  if (!outXml.startsWith("<?xml")) outXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + outXml;
  entries.set(docKey, new TextEncoder().encode(outXml));
  return zipStore(Array.from(entries).map(([name, data]) => ({ name, data })));
}

async function translateHtmlString(html, targetLang) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.nodeValue && n.nodeValue.trim() && !["SCRIPT", "STYLE"].includes(n.parentNode.nodeName)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  if (!nodes.length) throw new Error("مفيش نص قابل للترجمة في ملف HTML.");
  const translated = await translateArray(nodes.map((n) => n.nodeValue), targetLang, "دي نصوص من صفحة HTML.");
  nodes.forEach((n, i) => { n.nodeValue = translated[i]; });
  return "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
}

async function translateSrtString(text, targetLang) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/).filter((b) => b.trim());
  const payload = [];
  const map = [];
  blocks.forEach((block, bi) => {
    const lines = block.split("\n");
    const start = /^\d+$/.test(lines[0].trim()) ? 2 : 1;
    for (let i = start; i < lines.length; i++) {
      if (lines[i].trim()) { payload.push(lines[i]); map.push([bi, i]); }
    }
  });
  if (!payload.length) throw new Error("مفيش نصوص ترجمة في ملف SRT.");
  const translated = await translateArray(payload, targetLang, "دي نصوص ترجمة فيديو (SRT) بدون أرقام التوقيت.");
  const rebuilt = blocks.map((b) => b.split("\n"));
  map.forEach(([bi, li], k) => { rebuilt[bi][li] = translated[k]; });
  return rebuilt.map((lines) => lines.join("\n")).join("\n\n") + "\n";
}

function updateQuickFormat() {
  const sel = $("#quickFormat");
  if (sel && sel.value) quick.format = sel.value;
  const label = FORMAT_LABEL[quick.format] || quick.format;
  $("#btnQuickDownload").textContent = "نزّل " + label;
  $("#quickFile").setAttribute("accept", "." + (FORMAT_EXT[quick.format] || "docx"));
  const ready = READY_FORMATS.includes(quick.format);
  $("#btnQuickTranslate").disabled = !ready;
  $("#btnPickFile").disabled = !ready;
  if (!ready) quickNote("info", `صيغة ${quick.format.toUpperCase()} مش متاحة بعد في الرفع ولا التنزيل. اختار صيغة متاحة.`);
  else quickNote("", "");
}

async function handleQuickTranslate() {
  const text = $("#quickText").value.trim();
  const targetLang = $("#quickLang").value;
  if (!text && !quick.fileBytes) {
    quickNote("error", "الصق نص أو ارفع ملف الأول.");
    $("#quickText").focus();
    return;
  }
  const problem = settingsProblem();
  if (problem) {
    quickNote("info", problem, { actions: [{ label: "افتح الإعدادات", onClick: () => setView("settings") }] });
    return;
  }
  setBusy(true);
  $("#btnQuickTranslate").disabled = true;
  const wrap = $("#quickResultWrap");
  const box = $("#quickResult");
  wrap.hidden = false;
  box.classList.add("is-loading");
  box.textContent = "بيتم الترجمة…";
  $("#quickMeta").textContent = "";
  quickNote("", "");
  wrap.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    if (quick.fileBytes) {
      quickLoading("بيتم ترجمة الملف…");
      let outBytes = null;
      let outText = null;
      if (quick.format === "docx") {
        const job = { sourceItems: [], lang: targetLang, extra: "دي فقرات من مستند Word، حافظ على الترقيم والرموز.", glossary: [], results: [], controller: new AbortController() };
        quick.job = job;
        outBytes = await translateDocxBytes(quick.fileBytes, targetLang, { pipeline: job });
      }
      else if (quick.format === "html") outText = await translateHtmlString(new TextDecoder().decode(quick.fileBytes), targetLang);
      else if (quick.format === "srt") outText = await translateSrtString(new TextDecoder().decode(quick.fileBytes), targetLang);
      else outText = (await translateArray([new TextDecoder().decode(quick.fileBytes)], targetLang, "دي نص كامل من ملف."))[0];
      quick.source = text || "(ملف: " + quick.fileName + ")";
      quick.result = outText != null ? outText : "(تمت ترجمة الملف بنفس التنسيق)";
      quick.outBytes = outBytes;
      quickNote("ok", "خلصت الترجمة. نزّل الملف من تحت.");
    } else {
      quickLoading("بيتم الترجمة…");
      const items = splitIntoParagraphs(text);
      const job = {
        sourceItems: items,
        lang: targetLang,
        extra: "",
        glossary: detectGlossary(text),
        results: [],
        controller: new AbortController(),
        sourceText: text,
      };
      quick.job = job;
      let outItems = await runQuickPipeline(job);
      const fid = await fidelityPass(job.sourceItems, outItems, targetLang, {
        signal: job.controller.signal,
        onProgress: (d) => setQuickProgress(d, job.sourceItems.length, isEn() ? `Meaning fidelity check: ${d} of ${job.sourceItems.length}` : `فحص أمانة المعنى: ${d} من ${job.sourceItems.length}`),
      });
      outItems = fid.items;
      if (job.glossary && job.glossary.length) {
        try {
          outItems = await mapTextBatch(outItems, targetLang, "terms", {
            signal: job.controller.signal,
            glossary: job.glossary,
            onProgress: (d) => setQuickProgress(d, outItems.length, isEn() ? `Terminology consistency: ${d} of ${outItems.length}` : `اتساق المصطلحات: ${d} من ${outItems.length}`),
          });
        } catch (e) { if (e && e.name === "AbortError") throw e; }
      }
      try {
        outItems = await mapTextBatch(outItems, targetLang, "language", {
          signal: job.controller.signal,
          onProgress: (d) => setQuickProgress(d, outItems.length, isEn() ? `Language check: ${d} of ${outItems.length}` : `فحص لغوي: ${d} من ${outItems.length}`),
        });
      } catch (e) { if (e && e.name === "AbortError") throw e; }
      const report = completenessReport(job.sourceItems, outItems);
      const missing = missingGlossaryTerms(job.sourceItems, outItems, job.glossary);
      quick.source = text;
      quick.raw = (job.results[0] || outItems).join("\n\n");
      quick.result = outItems.join("\n\n");
      quick.outBytes = null;
      const reportLine = isEn()
        ? `Multi-stage review: translate, human rewrite, polish, meaning fidelity, terminology, language. Fixes: ${fid.fixes}. Paragraphs ${report.paragraphs.out}/${report.paragraphs.src}. Terms needing review: ${missing.length}${missing.length ? " — " + missing.slice(0, 5).join("، ") : ""}.`
        : `مراجعة متعددة المراحل: ترجمة، إعادة صياغة بشرية، تنقيح، أمانة معنى، مصطلحات، فحص لغوي. تصحيحات: ${fid.fixes}. فقرات ${report.paragraphs.out}/${report.paragraphs.src}. مصطلحات محتاجة مراجعة: ${missing.length}${missing.length ? " — " + missing.slice(0, 5).join("، ") : ""}.`;
      quick.report = reportLine;
      quickNote("ok", reportLine);
    }
    box.classList.remove("is-loading");
    box.textContent = quick.result;
    const preBox = $("#preHumanBox");
    const preText = $("#preHumanText");
    if (preBox && preText) {
      if (quick.raw && quick.raw !== quick.result) {
        preText.textContent = quick.raw;
        preBox.hidden = false;
      } else {
        preText.textContent = "";
        preBox.hidden = true;
      }
    }
    $("#quickMeta").textContent = RLM + `اللغة الهدف: ${languageName(targetLang)} · ${countWords(quick.source)} كلمة`;
    wrap.hidden = false;
    wrap.scrollIntoView({ behavior: "smooth", block: "start" });

    const proj = makeProject({
      sourceText: quick.source,
      sourceLang: "auto",
      targetLang,
      domain: "general",
      audience: "",
      tone: "neutral",
      formality: "medium",
      styleMode: "balanced",
    });
    proj.translation = { faithful: "", natural: quick.result, editorial: "", differences: [] };
    proj.model = state.settings.model || "";
    setStatus(proj, "translated");
    await dbPut(proj);
    await snapshotVersion(proj, "translation");
    refreshBadge();
  } catch (err) {
    wrap.hidden = true;
    box.classList.remove("is-loading");
    const host = $("#quickStatus");
    host.replaceChildren();
    host.appendChild(apiErrorBanner(err, { retry: () => handleQuickTranslate() }));
  } finally {
    setBusy(false);
    $("#btnQuickTranslate").disabled = !READY_FORMATS.includes(quick.format);
  }
}

async function handleQuickDownload() {
  const fmt = quick.format;
  const label = FORMAT_LABEL[fmt] || fmt;
  if (fmt === "pdf") {
    printTranslation();
    return;
  }
  const base = quick.fileName
    ? slugify(quick.fileName.replace(/\.[^.]+$/, ""), "translation")
    : slugify(quick.source.split(/\n/).find((l) => l.trim()) || "ترجمة", "translation");
  if (fmt === "docx") {
    const bytes =
      quick.outBytes ||
      buildDocx(
        [
          { type: "title", text: "ترجمة", dir: "rtl" },
          { type: "small", text: "استوديو الترجمة الاحترافي — Made By BLack", dir: "rtl" },
          ...String(quick.result)
            .split(/\n{2,}/)
            .filter((p) => p.trim())
            .map((p) => ({ type: "p", text: p.trim(), dir: "auto" })),
        ],
        { title: "ترجمة" }
      );
    downloadBytes(bytes, base + ".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  } else if (fmt === "html") {
    const html = /<html[\s>]/i.test(quick.result)
      ? quick.result
      : `<!DOCTYPE html>\n<html lang="${$("#quickLang").value.slice(0, 2)}" dir="auto"><head><meta charset="utf-8"><title>${escapeHtml(base)}</title></head><body><pre style="white-space:pre-wrap;font-family:Cairo,Arial,sans-serif">${escapeHtml(quick.result)}</pre></body></html>`;
    downloadBytes(new TextEncoder().encode(html), base + ".html", "text/html;charset=utf-8");
  } else {
    downloadBytes(new TextEncoder().encode(quick.result), base + "." + FORMAT_EXT[fmt], "text/plain;charset=utf-8");
  }
  toast("تم تنزيل " + label + ".", "ok");
}

async function handleQuickFile(file) {
  if (!file) return;
  if (quick.format === "pdf") {
    quickNote("info", "استخراج نص من PDF مش متاح بعد. الصق النص، أو ارفع Word، والتنزيل PDF شغال من زر «نزّل PDF».");
    return;
  }
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const norm = ext === "htm" ? "html" : ext;
  if (FORMAT_EXT[quick.format] !== norm) {
    if (READY_FORMATS.includes(norm)) {
      quick.format = norm;
      const sel = $("#quickFormat");
      if (sel) sel.value = norm;
      updateQuickFormat();
    } else {
      quickNote("error", `صيغة ${ext.toUpperCase()} مش مدعومة للرفع. ارفع Word أو نص.`);
      return;
    }
  }
  quick.fileName = file.name;
  quick.fileBytes = new Uint8Array(await file.arrayBuffer());
  $("#quickFileName").textContent = file.name;
  if (quick.format === "txt" || quick.format === "md") {
    const text = new TextDecoder().decode(quick.fileBytes);
    if (text.length < 200000) $("#quickText").value = text;
  }
  quickNote("ok", "الملف اتقرأ. اضغط ترجم.");
}

function printTranslation() {
  const area = $("#printArea");
  const lang = $("#quickLang") ? $("#quickLang").value : "ar";
  const rtl = lang === "ar";
  area.className = rtl ? "p-rtl" : "p-ltr";
  const meta = RLM + `ترجمة إلى ${languageName(lang)} — استوديو الترجمة الاحترافي (Made By BLack)`;
  area.innerHTML =
    `<div class="p-title">${escapeHtml(quick.source.split(/\n/).find((l) => l.trim()) || "ترجمة")}</div>` +
    `<div class="p-meta">${escapeHtml(meta)}</div>` +
    String(quick.result)
      .split(/\n{2,}/)
      .filter((p) => p.trim())
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join("");
  window.print();
}

function wireQuick() {
  $("#quickFormat").addEventListener("change", updateQuickFormat);
  $("#btnQuickTranslate").addEventListener("click", handleQuickTranslate);
  $("#btnQuickDownload").addEventListener("click", handleQuickDownload);
  $("#btnQuickCopy").addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const ok = await copyText(quick.result);
    if (ok) {
      btn.textContent = "اتنسخ ✓";
      btn.classList.add("copied");
      setTimeout(() => {
        btn.textContent = "انسخ";
        btn.classList.remove("copied");
      }, 1600);
    } else {
      toast("المتصفح رفض النسخ. حدّد النص وانسخه يدوي.", "error");
    }
  });
  $("#btnPickFile").addEventListener("click", () => $("#quickFile").click());
  $("#quickFile").addEventListener("change", (e) => handleQuickFile(e.target.files && e.target.files[0]));
  const advBtn = $("#btnOpenAdvanced");
  const setBtn = $("#btnOpenSettings");
  if (advBtn) advBtn.addEventListener("click", () => setView("new"));
  if (setBtn) setBtn.addEventListener("click", () => setView("settings"));
  updateQuickFormat();

  const ta = $("#quickText");
  if (ta && ta.parentNode && !document.getElementById("longFileNote")) {
    const note = document.createElement("p");
    note.id = "longFileNote";
    note.className = "muted small";
    note.style.cssText = "margin:6px 0 0;font-size:.78rem;color:#9A9689";
    note.textContent = "مصمم للملفات الطويلة: بيقسّم الملف دفعات، بيعيد المحاولة لو دفعة فشلت، وتقدر توقف وتكمّل.";
    ta.parentNode.insertBefore(note, ta.nextSibling);
  }
}

const TERM_GROUPS = [
  {
    group: "عربي",
    items: [
      { label: "معجم المعاني", url: (w) => "https://www.maajim.com/dictionary/" + encodeURIComponent(w) },
      { label: "Almaany عربي-عربي", url: (w) => "https://www.almaany.com/ar/dict/ar-ar/" + encodeURIComponent(w) + "/" },
      { label: "المكتبة الشاملة", url: (w) => "https://shamela.ws/search?q=" + encodeURIComponent(w) }
    ]
  },
  {
    group: "عربي ↔ إنجليزي",
    items: [
      { label: "Almaany عربي-إنجليزي", url: (w) => "https://www.almaany.com/ar/dict/ar-en/" + encodeURIComponent(w) + "/" },
      { label: "Almaany إنجليزي-عربي", url: (w) => "https://www.almaany.com/en/dict/en-ar/" + encodeURIComponent(w) + "/" },
      { label: "Glosbe", url: (w) => "https://glosbe.com/en/ar/" + encodeURIComponent(w) },
      { label: "Reverso Context", url: (w) => "https://context.reverso.net/translation/english-arabic/" + encodeURIComponent(w) }
    ]
  },
  {
    group: "إنجليزي",
    items: [
      { label: "Cambridge", url: (w) => "https://dictionary.cambridge.org/dictionary/english/" + encodeURIComponent(w) },
      { label: "Oxford Learner's", url: (w) => "https://www.oxfordlearnersdictionaries.com/definition/english/" + encodeURIComponent(w) },
      { label: "Merriam-Webster", url: (w) => "https://www.merriam-webster.com/dictionary/" + encodeURIComponent(w) },
      { label: "Collins", url: (w) => "https://www.collinsdictionary.com/dictionary/english/" + encodeURIComponent(w) },
      { label: "Longman", url: (w) => "https://www.ldoceonline.com/dictionary/" + encodeURIComponent(w) }
    ]
  },
  {
    group: "مجالات",
    items: [
      { label: "قانوني (Black's)", url: (w) => "https://thelawdictionary.org/" + encodeURIComponent(w) + "/" },
      { label: "طبي (Merriam-Webster Medical)", url: (w) => "https://www.merriam-webster.com/medical/" + encodeURIComponent(w) },
      { label: "IATE (مصطلحات أوروبية)", url: (w) => "https://iate.europa.eu/search/standard/result/" + encodeURIComponent(w) },
      { label: "ProZ (مصطلحات المترجمين)", url: (w) => "https://www.proz.com/search/?term=" + encodeURIComponent(w) }
    ]
  },
  {
    group: "لغات تانية",
    items: [
      { label: "Linguee (ألماني)", url: (w) => "https://www.linguee.com/english-german/search?source=auto&query=" + encodeURIComponent(w) },
      { label: "dict.cc (ألماني)", url: (w) => "https://www.dict.cc/?s=" + encodeURIComponent(w) },
      { label: "Leo (ألماني)", url: (w) => "https://dict.leo.org/german-english/" + encodeURIComponent(w) },
      { label: "WordReference (إسباني)", url: (w) => "https://www.wordreference.com/es/en/translation.asp?spen=" + encodeURIComponent(w) },
      { label: "WordReference (فرنسي)", url: (w) => "https://www.wordreference.com/fren/" + encodeURIComponent(w) }
    ]
  }
];

function setupTermSearch() {
  const host = document.getElementById("advancedBody");
  if (!host || document.getElementById("termSearchCard")) return;
  const card = document.createElement("div");
  card.className = "card";
  card.id = "termSearchCard";
  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = '<h2>دوّر على مصطلح</h2><span class="muted small">بحث في معاجم خارجية</span>';
  const row = document.createElement("div");
  row.className = "input-row";
  row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-top:10px";
  const input = document.createElement("input");
  input.id = "termInput";
  input.type = "text";
  input.dir = "auto";
  input.placeholder = "اكتب كلمة أو مصطلح…";
  input.style.cssText = "flex:1 1 220px;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.12);background:#15151b;color:inherit;font-family:inherit";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ghost small";
  btn.id = "btnTermSearch";
  btn.textContent = "اعرض المعاجم";
  const explain = document.createElement("button");
  explain.type = "button";
  explain.className = "ghost small";
  explain.id = "btnTermExplain";
  explain.textContent = "شرح من الموديل";
  row.appendChild(input);
  row.appendChild(btn);
  row.appendChild(explain);
  const links = document.createElement("div");
  links.id = "termLinks";
  links.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin-top:10px";
  const glTitle = document.createElement("p");
  glTitle.className = "muted small";
  glTitle.id = "termGlossaryTitle";
  glTitle.textContent = "مصطلحات المشروع (دوس على أي مصطلح)";
  glTitle.hidden = true;
  glTitle.style.marginTop = "12px";
  const gl = document.createElement("div");
  gl.id = "termGlossary";
  gl.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
  const out = document.createElement("div");
  out.id = "termExplainOut";
  out.className = "doc-text result-box";
  out.dir = "auto";
  out.hidden = true;
  out.style.marginTop = "10px";
  const disc = document.createElement("p");
  disc.className = "muted small";
  disc.id = "termDisclaimer";
  disc.textContent = "الشرح ده من الموديل مش من مصدر موثق.";
  disc.hidden = true;
  card.appendChild(head);
  card.appendChild(row);
  card.appendChild(links);
  card.appendChild(glTitle);
  card.appendChild(gl);
  card.appendChild(out);
  card.appendChild(disc);
  host.insertBefore(card, host.firstChild);

  btn.addEventListener("click", () => renderTermLinks(input.value));
  explain.addEventListener("click", () => explainTerm(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") renderTermLinks(input.value);
  });
  renderGlossaryChips();

  const toneWrap = document.createElement("div");
  toneWrap.style.cssText = "margin-top:12px;display:flex;align-items:center;gap:10px;flex-wrap:wrap";
  const toneLabel = document.createElement("label");
  toneLabel.htmlFor = "toneSelect";
  toneLabel.className = "muted small";
  toneLabel.textContent = "نبرة الترجمة";
  const toneSel = document.createElement("select");
  toneSel.id = "toneSelect";
  toneSel.style.cssText = "padding:8px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.12);background:#15151b;color:inherit;font-family:inherit";
  for (const [val, label] of [["auto", "تلقائي"], ["modern", "فصحى معاصرة"], ["classical", "فصحى كلاسيكية"], ["egyptian", "مصري عامي"]]) {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = label;
    toneSel.appendChild(o);
  }
  toneSel.value = currentTone();
  toneSel.addEventListener("change", () => {
    try { localStorage.setItem(LS_TONE, toneSel.value); } catch (_) {}
  });
  toneWrap.appendChild(toneLabel);
  toneWrap.appendChild(toneSel);
  card.appendChild(toneWrap);

  const domWrap = document.createElement("div");
  domWrap.style.cssText = "margin-top:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap";
  const domLabel = document.createElement("label");
  domLabel.className = "muted small";
  domLabel.textContent = "نوع النص (للتحكم في المسرد)";
  const domSel = document.createElement("select");
  domSel.style.cssText = toneSel.style.cssText;
  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = "تلقائي";
  domSel.appendChild(autoOpt);
  for (const [key, prof] of Object.entries(PROFILES)) {
    const o = document.createElement("option");
    o.value = key;
    o.textContent = prof.label;
    domSel.appendChild(o);
  }
  domSel.value = optsDomain();
  domSel.addEventListener("change", () => {
    try { localStorage.setItem("translationStudio.domain.v1", domSel.value); } catch (_) {}
    renderGlossaryPreview();
  });
  domWrap.appendChild(domLabel);
  domWrap.appendChild(domSel);

  const litLabel = document.createElement("label");
  litLabel.className = "muted small";
  litLabel.textContent = "أسلوب أدبي";
  const litSel = document.createElement("select");
  litSel.style.cssText = toneSel.style.cssText;
  for (const [v, l] of [["free", "متحرر (افتراضي)"], ["literal", "حرفي أمين"]]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = l;
    litSel.appendChild(o);
  }
  try { litSel.value = localStorage.getItem(LS_LIT) || "free"; } catch (_) {}
  litSel.addEventListener("change", () => {
    try { localStorage.setItem(LS_LIT, litSel.value); } catch (_) {}
  });
  domWrap.appendChild(litLabel);
  domWrap.appendChild(litSel);
  card.appendChild(domWrap);

  const glBox = document.createElement("div");
  glBox.id = "glossaryPreview";
  glBox.style.cssText = "margin-top:12px";
  card.appendChild(glBox);

  const addRow = document.createElement("div");
  addRow.style.cssText = "margin-top:10px;display:flex;gap:8px;flex-wrap:wrap";
  const enIn = document.createElement("input");
  enIn.id = "termEn";
  enIn.placeholder = "English term";
  enIn.dir = "ltr";
  enIn.style.cssText = input.style.cssText + ";flex:1 1 140px";
  const arIn = document.createElement("input");
  arIn.id = "termAr";
  arIn.placeholder = "المقابل العربي";
  arIn.dir = "auto";
  arIn.style.cssText = input.style.cssText + ";flex:1 1 140px";
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "ghost small";
  addBtn.textContent = "أضف مصطلح";
  addBtn.addEventListener("click", () => {
    const en = enIn.value.trim();
    const ar = arIn.value.trim();
    if (!en || !ar) return;
    const arr = customTerms();
    arr.unshift({ en, ar });
    try { localStorage.setItem("translationStudio.customTerms.v1", JSON.stringify(arr.slice(0, 200))); } catch (_) {}
    enIn.value = "";
    arIn.value = "";
    renderGlossaryPreview();
  });
  addRow.appendChild(enIn);
  addRow.appendChild(arIn);
  addRow.appendChild(addBtn);
  card.appendChild(addRow);
  renderGlossaryPreview();
}

function renderGlossaryPreview() {
  const box = document.getElementById("glossaryPreview");
  if (!box) return;
  const text = ($("#quickText") && $("#quickText").value) || "";
  const d = effectiveDomain(text);
  const used = detectGlossary(text);
  box.replaceChildren();
  const head = document.createElement("p");
  head.className = "muted small";
  head.style.margin = "0 0 6px";
  head.textContent = "مسرد مصطلحات التخصص" + (d && PROFILES[d] ? " — " + PROFILES[d].label : " — عام") + (used.length ? ` (${used.length} مصطلح مطابق في النص)` : "");
  box.appendChild(head);
  const list = document.createElement("div");
  list.style.cssText = "font-size:.8rem;line-height:1.9;color:#b9b5a8";
  list.textContent = used.length ? used.join("\n") : "مفيش مصطلحات مطابقة لحد ما تكتب النص أو تحدد النوع.";
  list.style.whiteSpace = "pre-wrap";
  box.appendChild(list);
}

function renderTermLinks(term) {
  const w = String(term || "").trim();
  const host = document.getElementById("termLinks");
  if (!host) return;
  host.replaceChildren();
  host.style.display = "block";
  if (!w) return;
  for (const g of TERM_GROUPS) {
    const title = document.createElement("p");
    title.className = "muted small";
    title.style.cssText = "margin:12px 0 6px;font-size:.78rem";
    title.textContent = g.group;
    host.appendChild(title);
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center";
    for (const d of g.items) {
      const a = document.createElement("a");
      a.className = "ghost small";
      a.href = d.url(w);
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = d.label;
      a.style.cssText = "display:inline-block;padding:7px 13px;border:1px solid rgba(255,255,255,.12);border-radius:999px;text-decoration:none;color:inherit;font-size:.82rem";
      row.appendChild(a);
    }
    const all = document.createElement("button");
    all.type = "button";
    all.className = "ghost small";
    all.textContent = "افتح الكل";
    all.style.cssText = "padding:7px 13px;border:1px solid rgba(201,161,58,.5);border-radius:999px;font-size:.82rem;color:#C8A13A";
    all.addEventListener("click", () => {
      let i = 0;
      const tick = () => {
        if (i >= g.items.length) return;
        window.open(g.items[i].url(w), "_blank", "noopener");
        i++;
        setTimeout(tick, 250);
      };
      tick();
    });
    row.appendChild(all);
    host.appendChild(row);
  }
  const note = document.createElement("p");
  note.className = "muted small";
  note.style.cssText = "margin:10px 0 0;font-size:.76rem";
  note.textContent = "دي معاجم خارجية بتفتح في تاب جديد — مفيش قاموس مدمج جوه الأداة.";
  host.appendChild(note);
}

async function explainTerm(term) {
  const w = String(term || "").trim();
  if (!w) return;
  const out = document.getElementById("termExplainOut");
  const disc = document.getElementById("termDisclaimer");
  if (!out || !disc) return;
  out.hidden = false;
  disc.hidden = false;
  out.textContent = "بيتم الشرح…";
  const ctxText = (state.project && state.project.sourceText ? state.project.sourceText : ($("#quickText") ? $("#quickText").value : "")) || "";
  try {
    const text = await chatText({
      messages: [
        {
          role: "system",
          content:
            "أنت معجمي ومترجم محترف. هتشرح معنى مصطلح في سياق النص اللي هيجيبه المستخدم: المعنى العام، المعنى داخل السياق، " +
            "والترجمة المقترحة لو المصطلح بلغة مختلفة عن النص. اكتب في 3 إلى 5 سطور قصيرة، بلا حشو ولا مقدمات.",
        },
        { role: "user", content: `المصطلح: ${w}\nالنص للسياق:\n"""\n${String(ctxText).slice(0, 900)}\n"""` },
      ],
      temperature: 0.3,
    });
    out.textContent = String(text || "").trim() || "مفيش شرح متاح.";
  } catch (e) {
    out.textContent = "مش قادر أشرح دلوقتي. جرّب تاني.";
  }
}

function renderGlossaryChips() {
  const host = document.getElementById("termGlossary");
  const title = document.getElementById("termGlossaryTitle");
  if (!host || !title) return;
  const terms = (state.project && state.project.analysis && state.project.analysis.keyTerms) || [];
  host.replaceChildren();
  if (!terms.length) { title.hidden = true; return; }
  title.hidden = false;
  for (const t of terms.slice(0, 20)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ghost small";
    b.textContent = t.term || "";
    b.style.cssText = "padding:7px 12px;border:1px solid rgba(255,255,255,.12);border-radius:999px;font-size:.82rem";
    b.addEventListener("click", () => {
      const input = document.getElementById("termInput");
      if (input) input.value = t.term || "";
      renderTermLinks(t.term);
    });
    host.appendChild(b);
  }
}


/* ============================================================
   i18n + Ask (brain) + Backup/versions
   ============================================================ */

const EN_MAP = {"0 كلمة · 0 حرف": "0 words · 0 characters", "Excel — مش متاح بعد": "Excel — not available yet", "Groq (متوافق OpenAI)": "Groq (OpenAI-compatible)", "ODT — مش متاح بعد": "ODT — not available yet", "PowerPoint — مش متاح بعد": "PowerPoint — not available yet", "RTF — مش متاح بعد": "RTF — not available yet", "أدبي": "Literary", "أدبية": "Literary", "أكاديمي": "Academic", "ألماني": "German", "أمينة": "Faithful", "أو ارفع ملف (Word أو نص)": "Or upload a file (Word or text)", "إسباني": "Spanish", "إظهار": "Show", "إظهار الفروق النصية عن الصيغة الأمينة": "Show textual differences from the faithful version", "إعداد المفتاح": "Set up key", "إعدادات المشروع": "Project settings", "إغلاق": "Close", "إقناعية": "Persuasive", "إنجليزي": "English", "إنجليزي بريطاني": "British English", "اختبار الاتصال": "Test connection", "اختيار ملف": "Choose file", "استوديو الترجمة الاحترافي — Made By BLack": "Professional Translation Studio — Made By BLack", "استوديو الترجمة الاحترافي — يعمل بالكامل في المتصفح.": "Professional Translation Studio — runs entirely in your browser.", "اضغط «جلب الموديلات» بعد ما تدخل المفتاح، والقائمة هتتعبّى من الـAPI نفسه.": "Press “Fetch models” after entering the key; the list fills from the API itself.", "الأخطاء المرصودة": "Detected issues", "الأصل": "Original", "الأصل + الصيغ الثلاث + التحليل": "Original + three versions + analysis", "الألمانية": "German", "الإسبانية": "Spanish", "الإعدادات": "Settings", "الإنجليزية": "English", "الإنجليزية الأمريكية": "American English", "الإنجليزية البريطانية": "British English", "الإيطالية": "Italian", "التخصص": "Domain", "الترجمة": "Translation", "التركية": "Turkish", "التطبيق ستاتيك بالكامل: مفيش سيرفر ولا باك إند، وكل الطلبات بتروح من متصفحك للمزوّد مباشرة.": "The app is fully static: no server, no backend. Requests go from your browser straight to the provider.", "الجمهور": "Audience", "الحد العملي في المرحلة الأولى: نص واحد طويل نسبيًا. تقسيم المستندات الضخمة مش متاح بعد.": "Practical limit in this stage: one fairly long text. Splitting very large documents is not available yet.", "الرفع شغال لـ Word (DOCX بتنسيق محفوظ) و TXT و HTML و Markdown و SRT. استخراج نص من PDF و OCR للصور وتقسيم المستندات الطويلة مش متاحة بعد، وكذلك المرحلة 3 (ذاكرة ترجمة وقاعدة مصطلحات).": "Upload works for Word (DOCX with formatting preserved), TXT, HTML, Markdown and SRT. PDF text extraction, image OCR and document splitting are not available yet.", "الروسية": "Russian", "الصق النص، اختار اللغة، واضغط ترجم. خلص.": "Paste your text, pick the language, press Translate. Done.", "الصق النص، اضبط الإعدادات، وبعدين حلّل النص قبل الترجمة. كل حاجة بتشتغل جوه المتصفح، ومفتاح الـAPI بيتحفظ على جهازك بس.": "Paste your text, adjust settings, then analyse it before translating. Everything runs in your browser and the API key stays on your device.", "الصياغة الأصلية قبل إعادة الصياغة البشرية": "The wording before the human rewrite", "الصيغة": "Format", "الصيغة المعروضة حاليًا إلى الحافظة": "Copy the currently shown version to the clipboard", "العربية": "Arabic", "الفرنسية": "French", "اللغة الهدف": "Target language", "المزوّد": "Provider", "المزوّد والمفتاح": "Provider and key", "المسار النهائي:": "Final endpoint:", "المشاريع محفوظة في IndexedDB على هذا الجهاز. تقدر ترجع لأي مشروع وتكمل من نفس المكان.": "Projects are saved in IndexedDB on this device. You can reopen any project and continue where you left off.", "المفتاح (API Key)": "API key", "المفتاح بيتحفظ في": "The key is stored in", "المفتاح بيتحفظ في localStorage على جهازك، وبيتبعت لمزوّد الـAPI اللي تختاره بس.": "The key is stored in localStorage on your device and sent only to the provider you choose.", "الملاحظات": "Notes", "الملاحظات والمراجعة": "Notes and review", "الموديل": "Model", "النبرة": "Tone", "النسخة قبل البشرنة": "Before the human rewrite", "النص المصدر": "Source text", "انسخ": "Copy", "تحريري: إعادة صياغة أسلوبية": "Editorial: stylistic rewrite", "تحريرية": "Editorial", "تحكم كامل في نفس الصفحة: تحليل النص قبل الترجمة، التخصص والنبرة ونمط الترجمة، ثلاث صيغ (أمينة/طبيعية/تحريرية)، ومراجعة مستقلة بتقرير جودة. تحت كمان المشاريع المحفوظة والإعدادات.": "Full control on one page: analyse before translating, set domain, tone and style, get three versions (faithful/natural/editorial), plus an independent review with a quality report. Saved projects and settings are below.", "تحليل النص": "Analyse text", "تخطَّ إلى المحتوى": "Skip to content", "ترجم": "Translate", "ترجمة": "Translation", "تركي": "Turkish", "تسويقي": "Marketing", "تصدير": "Export", "تقرير Word جاهز للمشاركة": "Shareable Word report", "تقرير الجودة": "Quality report", "تقرير المراجعة DOCX": "Review report DOCX", "تقرير المراجعة TXT": "Review report TXT", "تقني": "Technical", "تقنية": "Technical", "تنزيل DOCX": "Download DOCX", "تنزيل TXT": "Download TXT", "تنزيل التقرير DOCX": "Download report DOCX", "تنزيل التقرير TXT": "Download report TXT", "توثيق Groq المتوافق مع OpenAI": "Groq OpenAI-compatible docs", "جارٍ التحقق من إعدادات المفتاح…": "Checking key settings…", "جلب الموديلات": "Fetch models", "حازمة": "Firm", "حذف المفتاح": "Delete key", "حفظ": "Save", "خوارزمية الاتجاه الثنائي (Unicode UAX #9)": "Bidirectional algorithm (Unicode UAX #9)", "رسمية": "Formal", "روسي": "Russian", "طبي": "Medical", "طبيعية": "Natural", "عالي": "High", "عام": "General", "عربي": "Arabic", "على نفس المتصفح. لو مسحت بيانات الموقع، المفتاح بيتمسح.": "in the same browser. If you clear site data, the key is deleted.", "عنوان الـAPI (Base URL)": "API base URL", "فتح تقرير الجودة": "Open quality report", "فرنسي": "French", "قائمة الأخطاء المصنفة": "Categorised issue list", "قانوني": "Legal", "قريب من الأصل: أمانة عالية": "Close to source: high fidelity", "كشف تلقائي": "Auto-detect", "لغة أخرى (اكتبها في الملاحظات)": "Other language (write it in notes)", "لغة المصدر": "Source language", "مالي": "Financial", "متقدم: تحليل النص، التخصص والنبرة، ثلاث صيغ، ومراجعة مستقلة": "Advanced: analysis, domain and tone, three versions, independent review", "متوازن: أمانة + سلاسة": "Balanced: fidelity + fluency", "متوسط": "Medium", "محايدة": "Neutral", "محلّي: طبيعي في اللغة الهدف": "Localised: natural in the target language", "مراجع خارجية": "External references", "مراجعة مستقلة": "Independent review", "مرجع Chat Completions من OpenAI": "OpenAI Chat Completions reference", "مزوّد مخصص": "Custom provider", "مستند Word منسّق بالعربية والإنجليزية": "Formatted Word document in Arabic and English", "مستوى الرسمية": "Formality", "مسح": "Clear", "مسودة": "Draft", "مشاريعي": "My projects", "مشروع ترجمة جديد": "New translation project", "معلومات وحدود": "Info and limits", "مفيش قاموس مدمج في التطبيق. أي قاعدة مصطلحات بتيجي من تحليل الموديل لنصك، ومفيش مصدر خارجي بيتم الاستشهاد بيه من غير رابط.": "There is no built-in dictionary in the app. Any term list comes from the model's analysis of your text, and no external source is cited without a link.", "مفيش ملف": "No file", "ملخص المراجعة": "Review summary", "منخفض": "Low", "موديل الترجمة هو اللي بيحكم على الجودة. التطبيق مش بيدّي نسبة جودة ولا بيضمن خلو النص من الأخطاء.": "The translation model decides quality. The app does not score quality and does not guarantee an error-free text.", "نزّل Word": "Download Word", "نسخ الترجمة": "Copy translation", "نص (TXT)": "Text (TXT)", "نمط الترجمة": "Translation style", "ودّية": "Friendly", "— مرجع لفهم اتجاه النص المختلط.": "— reference for mixed-direction text.", "→ رجوع للمشروع": "→ Back to project", "→ مشاريعي": "→ My projects", "اسم المشروع": "Project name", "اسم الموديل كما يظهر عند المزوّد": "Model name as shown by the provider", "الصق النص هنا… أو ارفع ملف Word أو نص من تحت.": "Paste your text here… or upload a Word file or text below.", "الصق النص هنا… مثال: عقد إيجار، مقال، أو صفحة من مستند.": "Paste your text here… e.g. a lease, an article, or a page from a document.", "مثال: عملاء شركة، طلاب جامعيين، قرّاء عامّون": "e.g. company clients, university students, general readers"};
Object.assign(EN_MAP, {
  "خلصت الترجمة.": "Translation finished.",
  "بيتم الترجمة…": "Translating…",
  "بيتم ترجمة الملف…": "Translating the file…",
  "الملف اتقرأ. اضغط ترجم.": "File loaded. Press Translate.",
  "خلصت الترجمة. نزّل الملف من تحت.": "Translation finished. Download the file below.",
  "الصق النص أو ارفع ملف الأول.": "Paste text or upload a file first.",
  "مصمم للملفات الطويلة: بيقسّم الملف دفعات، بيعيد المحاولة لو دفعة فشلت، وتقدر توقف وتكمّل.": "Built for long files: works in batches, retries failed batches, and you can stop and resume.",
  "دي معاجم خارجية بتفتح في تاب جديد — مفيش قاموس مدمج جوه الأداة.": "These are external dictionaries that open in a new tab — there is no built-in dictionary in the app.",
  "الشرح ده من الموديل مش من مصدر موثق.": "This explanation comes from the model, not from a verified source.",
  "اتوقف. تقدر تكمّل من نفس المكان.": "Stopped. You can resume from the same point.",
  "الترجمة اتوقفت. اضغط «استكمال» لتكمل من نفس الدفعة.": "Translation stopped. Press Resume to continue from the same batch.",
  "مصطلحات المشروع (دوس على أي مصطلح)": "Project terms (click any term)",
  "دوّر على مصطلح": "Look up a term",
  "بحث في معاجم خارجية": "Search external dictionaries",
  "نبرة الترجمة": "Translation tone",
  "تلقائي": "Auto",
  "فصحى معاصرة": "Modern Standard Arabic",
  "فصحى كلاسيكية": "Classical Arabic",
  "مصري عامي": "Egyptian colloquial",
  "نوع النص (للتحكم في المسرد)": "Text type (controls the glossary)",
  "أسلوب أدبي": "Literary style",
  "متحرر (افتراضي)": "Free (default)",
  "حرفي أمين": "Close/literal",
  "أضف مصطلح": "Add term",
  "مسرد مصطلحات التخصص": "Domain glossary",
  "النسخة قبل البشرنة": "Before the human rewrite",
  "الصياغة الأصلية قبل إعادة الصياغة البشرية": "The wording before the human rewrite",
  "إيقاف": "Stop",
  "استكمال": "Resume",
  "اللغة الهدف": "Target language",
  "الصيغة": "Format"
});

const LS_LANG = "translationStudio.lang.v1";

function currentLang() {
  try { return localStorage.getItem(LS_LANG) || "en"; } catch (_) { return "en"; }
}

function isEn() { return currentLang() === "en"; }

function t(s) {
  const k = String(s == null ? "" : s);
  if (!isEn()) return k;
  return EN_MAP[k] || k;
}

const ORIG_TEXT = new WeakMap();

function applyLang() {
  const en = isEn();
  document.documentElement.lang = en ? "en" : "ar";
  document.documentElement.dir = en ? "ltr" : "rtl";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const raw = ORIG_TEXT.has(n) ? ORIG_TEXT.get(n) : n.nodeValue;
    if (!ORIG_TEXT.has(n)) ORIG_TEXT.set(n, raw);
    const key = String(raw).trim();
    if (!key) continue;
    n.nodeValue = en && EN_MAP[key] ? String(raw).replace(key, EN_MAP[key]) : raw;
  }
  for (const el of document.querySelectorAll("[placeholder]")) {
    if (!el.dataset.phOrig) el.dataset.phOrig = el.getAttribute("placeholder") || "";
    const o = el.dataset.phOrig;
    el.setAttribute("placeholder", en && EN_MAP[o] ? EN_MAP[o] : o);
  }
  for (const el of document.querySelectorAll("[title]")) {
    if (!el.dataset.ttOrig) el.dataset.ttOrig = el.getAttribute("title") || "";
    const o = el.dataset.ttOrig;
    el.setAttribute("title", en && EN_MAP[o] ? EN_MAP[o] : o);
  }
  const btn = document.getElementById("btnLang");
  if (btn) btn.textContent = en ? "AR" : "EN";
}

function toggleLang() {
  try { localStorage.setItem(LS_LANG, isEn() ? "ar" : "en"); } catch (_) {}
  applyLang();
}

function mountLangToggle() {
  const banner = document.querySelector("header, .topbar, .brand");
  const host = document.querySelector("header") || (banner ? banner.parentNode : null);
  if (!host || document.getElementById("btnLang")) return;
  const b = document.createElement("button");
  b.type = "button";
  b.id = "btnLang";
  b.className = "ghost small";
  b.style.cssText = "margin-inline-start:8px;padding:6px 12px;border:1px solid rgba(255,255,255,.15);border-radius:999px;background:transparent;color:inherit;font-family:inherit;font-size:.8rem;cursor:pointer";
  b.textContent = isEn() ? "AR" : "EN";
  b.addEventListener("click", toggleLang);
  host.appendChild(b);
}

/* ---------------- Ask (the brain) ---------------- */

function askCard() {
  const main = document.querySelector("main") || document.querySelector(".wrap") || document.body;
  if (document.getElementById("askCard")) return;
  const card = document.createElement("section");
  card.className = "card";
  card.id = "askCard";
  card.style.cssText = "margin-bottom:18px";
  card.innerHTML = `
    <div class="card-head"><h2 id="askTitle">Ask</h2><span class="muted small" id="askHint">One box: translate, review, explain a term, or improve a text.</span></div>
    <textarea id="askInput" dir="auto" style="min-height:96px" placeholder="e.g. Translate this to Arabic, legal — paste the text below…"></textarea>
    <div class="actions" style="margin-top:12px"><button class="primary" id="btnAsk" type="button">Run</button></div>
    <div id="askStatus" class="mt8"></div>
    <div id="askResultWrap" hidden style="margin-top:12px">
      <div class="card-head"><h2 id="askResultTitle">Result</h2><span class="muted small" id="askDid"></span></div>
      <div class="doc-text result-box" id="askResult" dir="auto"></div>
    </div>
  `;
  main.insertBefore(card, main.firstChild);
  document.getElementById("btnAsk").addEventListener("click", runAsk);
}

const ASK_SYSTEM =
  "You are the intent router of a translation studio. Read the user's command and return ONE JSON object only with keys: " +
  '"intent" (one of: translate, review, improve, term, unclear), "language" (target language name in English, or ""), ' +
  '"text" (the text to work on, or ""), "term" (a term to look up, or ""), "question" (one short clarifying question if intent is unclear, else ""). ' +
  "If the command is a translation request, put the text to translate in \"text\". If it asks to review or improve a text, put that text in \"text\". " +
  "No prose outside the JSON.";

async function classifyAsk(cmd) {
  const { parsed } = await chatJson({
    messages: [
      { role: "system", content: ASK_SYSTEM },
      { role: "user", content: cmd },
    ],
    temperature: 0,
    retries: 1,
    maxTokens: 700,
  });
  return parsed || { intent: "unclear", question: "What exactly should I do with this?" };
}

function askNote(kind, msg) {
  const host = document.getElementById("askStatus");
  if (!host) return;
  host.replaceChildren();
  if (msg) host.appendChild(banner(kind, msg));
}

async function runAsk() {
  const input = document.getElementById("askInput");
  const cmd = (input ? input.value : "").trim();
  if (!cmd) return;
  const btn = document.getElementById("btnAsk");
  if (btn) btn.disabled = true;
  askNote("info", isEn() ? "Working…" : "بيتم التنفيذ…");
  const resWrap = document.getElementById("askResultWrap");
  const res = document.getElementById("askResult");
  const did = document.getElementById("askDid");
  try {
    const plan = await classifyAsk(cmd);
    const intent = String(plan.intent || "unclear");
    const body = String(plan.text || "").trim() || (cmd.length > 40 ? cmd : "");
    const lang = String(plan.language || "").toLowerCase();
    const targetLang = /arab/.test(lang) ? "ar" : /english|إنجليز/.test(lang) ? "en-US" : ($("#quickLang") ? $("#quickLang").value : "ar");

    if (intent === "term") {
      const term = String(plan.term || body || cmd).trim();
      const ti = document.getElementById("termInput");
      if (ti) ti.value = term;
      renderTermLinks(term);
      await explainTerm(term);
      const out = document.getElementById("termExplainOut");
      if (resWrap && res && out) {
        res.hidden = false;
        resWrap.hidden = false;
        res.textContent = out.textContent;
        if (did) did.textContent = (isEn() ? "Looked up the term: " : "بحثت عن المصطلح: ") + term;
      }
      askNote("ok", "");
      return;
    }

    if (intent === "unclear" || (!body && intent !== "term")) {
      const q = String(plan.question || "").trim() || (isEn() ? "What should I do with this? Translate, review, improve, or look up a term?" : "أعمل إيه بالنص ده؟ ترجمة، مراجعة، تحسين، ولا بحث عن مصطلح؟");
      askNote("info", q);
      return;
    }

    let resultText = "";
    let didLine = "";
    if (intent === "translate") {
      const items = splitIntoParagraphs(body);
      const job = { sourceItems: items, lang: targetLang, extra: "", glossary: detectGlossary(body), results: [], controller: new AbortController() };
      const outItems = await runQuickPipeline(job);
      resultText = outItems.join("\n\n");
      didLine = isEn() ? "Translated in 3 passes (translate, human rewrite, final review)." : "ترجمت على 3 مراحل (ترجمة، إعادة صياغة بشرية، مراجعة نهائية).";
    } else if (intent === "improve") {
      const h = await humanizeText(body, targetLang);
      const p = await polishText(h || body, targetLang);
      resultText = p || h || body;
      didLine = isEn() ? "Rewrote the text to read like a human wrote it, then reviewed it." : "أعدت صياغة النص بأسلوب بشري، وبعدها راجعته.";
    } else {
      resultText = await chatText({
        messages: [
          {
            role: "system",
            content: isEn()
              ? "You are a strict bilingual reviewer. Check the text for accuracy, awkward phrasing, literal translations, repetition and terminology. Return a short list of concrete fixes, then a clean revised version."
              : "أنت مراجع صارم. راجع النص من حيث الدقة والركاكة والترجمة الحرفية والتكرار والمصطلحات. ارجع بقائمة إصلاحات محددة، وبعدها نسخة مصححة نظيفة.",
          },
          { role: "user", content: body },
        ],
        temperature: 0.2,
      });
      didLine = isEn() ? "Reviewed the text and returned fixes plus a clean version." : "راجعت النص ورجّعت إصلاحات ونسخة نظيفة.";
    }
    if (resWrap && res) {
      resWrap.hidden = false;
      res.textContent = resultText;
      if (did) did.textContent = didLine;
      resWrap.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    askNote("ok", "");
  } catch (e) {
    askNote("error", (isEn() ? "Something failed: " : "حصل خطأ: ") + String(e && e.message ? e.message : e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------------- Backup, autosave and versions ---------------- */

async function exportAllProjects() {
  const all = await dbAll();
  const payload = { app: "translation-studio", version: 1, exportedAt: new Date().toISOString(), projects: all };
  downloadBytes(new TextEncoder().encode(JSON.stringify(payload, null, 2)), "translation-studio-backup-" + new Date().toISOString().slice(0, 10) + ".json", "application/json");
  toast(isEn() ? "Backup downloaded." : "النسخة الاحتياطية اتنزلت.", "ok");
}

async function importProjects(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data && Array.isArray(data.projects) ? data.projects : null;
    if (!list) throw new Error(isEn() ? "Not a valid backup file." : "الملف مش نسخة احتياطية صالحة.");
    for (const p of list) if (p && p.id) await dbPut(p);
    refreshBadge();
    toast((isEn() ? "Imported projects: " : "اتستوردت مشاريع: ") + list.length, "ok");
  } catch (e) {
    toast((isEn() ? "Import failed: " : "الاستيراد فشل: ") + String(e && e.message ? e.message : e), "error");
  }
}

function backupCard() {
  const host = document.getElementById("advancedBody");
  if (!host || document.getElementById("backupCard")) return;
  const card = document.createElement("div");
  card.className = "card";
  card.id = "backupCard";
  card.innerHTML = `
    <div class="card-head"><h2 id="backupTitle">Backup</h2><span class="muted small" id="backupHint">Everything stays on this device; export a copy any time.</span></div>
    <div class="actions" style="margin-top:10px">
      <button class="ghost small" id="btnExportAll" type="button">Export all projects</button>
      <button class="ghost small" id="btnImportPick" type="button">Import backup</button>
      <input id="importFile" type="file" accept=".json" hidden>
    </div>
    <div id="versionsBox" style="margin-top:14px"></div>
  `;
  host.insertBefore(card, host.firstChild);
  document.getElementById("btnExportAll").addEventListener("click", exportAllProjects);
  const pick = document.getElementById("btnImportPick");
  const file = document.getElementById("importFile");
  pick.addEventListener("click", () => file.click());
  file.addEventListener("change", (e) => importProjects(e.target.files && e.target.files[0]));
  renderVersions();
}

async function snapshotVersion(project, label) {
  try {
    const all = await dbAll();
    const rec = all.find((p) => p && p.id === project.id) || project;
    rec.versions = Array.isArray(rec.versions) ? rec.versions : [];
    rec.versions.unshift({ at: new Date().toISOString(), label: label || "translation", text: project.translation && project.translation.natural ? project.translation.natural : (project.sourceText || "") });
    rec.versions = rec.versions.slice(0, 5);
    await dbPut(rec);
  } catch (_) {}
}

async function renderVersions() {
  const box = document.getElementById("versionsBox");
  if (!box) return;
  const all = await dbAll();
  const withVersions = all.filter((p) => p && Array.isArray(p.versions) && p.versions.length);
  box.replaceChildren();
  if (!withVersions.length) return;
  const title = document.createElement("p");
  title.className = "muted small";
  title.textContent = isEn() ? "Version history (last 5 per project)" : "سجل النسخ (آخر 5 لكل مشروع)";
  box.appendChild(title);
  for (const p of withVersions.slice(0, 5)) {
    const row = document.createElement("div");
    row.style.cssText = "margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap";
    const name = document.createElement("span");
    name.className = "muted small";
    name.textContent = (p.name || p.id) + " · " + p.versions.length;
    row.appendChild(name);
    for (const v of p.versions.slice(0, 3)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ghost small";
      b.textContent = new Date(v.at).toLocaleString();
      b.addEventListener("click", () => {
        const ta = document.getElementById("quickText");
        if (ta) { ta.value = v.text || ""; ta.focus(); }
        toast(isEn() ? "Version loaded into the text box." : "النسخة اتحطت في مربع النص.", "ok");
      });
      row.appendChild(b);
    }
    box.appendChild(row);
  }
}


wireQuick();
setupTermSearch();
mountLangToggle();
askCard();
backupCard();
applyLang();
setView("simple");

/* ------------------------------------------------------------
   22) دمج كل الشاشات في صفحة واحدة
   ------------------------------------------------------------ */

(function mergeIntoSingleScreen() {
  const host = $("#advancedBody");
  if (!host) return;
  for (const id of ["view-new", "view-work", "view-review", "view-projects", "view-settings"]) {
    const sec = document.getElementById(id);
    if (sec) host.appendChild(sec);
  }

  const details = document.querySelector(".advanced-box");
  const baseSetView = setView;

  setView = function (name) {
    if (name === "simple") {
      if (details) details.open = false;
      $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-simple"));
      state.view = "simple";
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (details) details.open = true;
    baseSetView(name);
    const simple = document.getElementById("view-simple");
    if (simple) simple.classList.add("active");
    const target = document.getElementById("view-" + name);
    if (target) setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  const footProjects = $("#btnFootProjects");
  const footSettings = $("#btnFootSettings");
  if (footProjects) footProjects.addEventListener("click", () => setView("projects"));
  if (footSettings) footSettings.addEventListener("click", () => setView("settings"));
  setView("simple");
})();
