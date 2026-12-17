/* ============================================================
   lib.js — أدوات مشتركة: تحليل JSON، فروق نصية، بناء DOCX، نصوص التصدير.
   تعمل في المتصفح كـ ES module، وفي Node للاختبار.
   ============================================================ */

/* ---------- نصوص وتسميات ---------- */

export const LANGS = {
  auto: "كشف تلقائي",
  ar: "العربية",
  en: "الإنجليزية",
  de: "الألمانية",
  fr: "الفرنسية",
  es: "الإسبانية",
  it: "الإيطالية",
  tr: "التركية",
  ru: "الروسية",
  other: "لغة أخرى",
  "en-US": "الإنجليزية الأمريكية",
  "en-GB": "الإنجليزية البريطانية",
};

export const DOMAINS = {
  general: "عام",
  legal: "قانوني",
  medical: "طبي",
  technical: "تقني",
  academic: "أكاديمي",
  literary: "أدبي",
  marketing: "تسويقي",
  financial: "مالي",
};

export const TONES = {
  neutral: "محايدة",
  formal: "رسمية",
  friendly: "ودّية",
  persuasive: "إقناعية",
  technical: "تقنية",
  literary: "أدبية",
  authoritative: "حازمة",
};

export const FORMALITY = { high: "عالي", medium: "متوسط", low: "منخفض" };

export const STYLE_MODES = {
  balanced: "متوازن: أمانة + سلاسة",
  literal: "قريب من الأصل: أمانة عالية",
  localized: "محلّي: طبيعي في اللغة الهدف",
  creative: "تحريري: إعادة صياغة أسلوبية",
};

export const VARIANTS = {
  faithful: { label: "أمينة", hint: "ملتصقة بالأصل في البنية والمصطلح" },
  natural: { label: "طبيعية احترافية", hint: "عربية/إنجليزية سليمة تحافظ على المعنى" },
  editorial: { label: "تحريرية متقدمة", hint: "إعادة صياغة أسلوبية أوضح وأقوى" },
};

export const CATEGORIES = {
  linguistic: "لغوي",
  semantic: "دلالي",
  terminological: "مصطلحي",
  stylistic: "أسلوبي",
  numbers: "أرقام",
  other: "أخرى",
};

export const SEVERITY = { high: "عالية", medium: "متوسطة", low: "منخفضة" };

export const langLabel = (code) => LANGS[code] || code || "—";
export const domainLabel = (code) => DOMAINS[code] || code || "—";
export const toneLabel = (code) => TONES[code] || code || "—";
export const formalityLabel = (code) => FORMALITY[code] || code || "—";
export const styleModeLabel = (code) => STYLE_MODES[code] || code || "—";
export const variantLabel = (code) => (VARIANTS[code] ? VARIANTS[code].label : code);
export const categoryLabel = (code) => CATEGORIES[code] || code || "أخرى";
export const severityLabel = (code) => SEVERITY[code] || "متوسطة";

export function countWords(text) {
  const t = String(text || "").trim();
  if (!t) return 0;
  return t.split(/\s+/).length;
}

export function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ---------- قراءة JSON من رد الموديل ---------- */

export function parseJsonLoose(raw) {
  if (raw == null) throw new Error("رد فاضي من الموديل");
  let text = String(raw).trim();
  if (!text) throw new Error("رد فاضي من الموديل");

  // إزالة أسوار الكود
  text = text.replace(/^```(?:json|JSON)?\s*/m, "").replace(/```\s*$/m, "").trim();

  try {
    return JSON.parse(text);
  } catch (_) {
    /* نكمل */
  }

  const first = text.indexOf("{");
  const firstArr = text.indexOf("[");
  let start = first;
  if (firstArr !== -1 && (first === -1 || firstArr < first)) start = firstArr;
  if (start === -1) throw new Error("الرد مش JSON ومفيش فيه كائن قابل للقراءة");

  const openCh = text[start];
  const closeCh = openCh === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) {
        const slice = text.slice(start, i + 1);
        try {
          return JSON.parse(slice);
        } catch (e) {
          throw new Error("الرد فيه JSON بس مش مكتمل أو فيه خطأ في الصياغة");
        }
      }
    }
  }
  throw new Error("الرد مش JSON ومفيش فيه كائن قابل للقراءة");
}

/* ---------- فروق نصية على مستوى الكلمات ---------- */

function tokenize(text) {
  const parts = String(text || "").split(/(\s+)/);
  return parts.filter((p) => p !== "");
}

export function diffWords(baseText, otherText, limit = 2500) {
  const a = tokenize(baseText);
  const b = tokenize(otherText);
  if (a.length > limit || b.length > limit) {
    return { ops: null, tooLarge: true };
  }
  const n = a.length;
  const m = b.length;
  // جدول LCS
  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i++) dp[i] = new Int32Array(m + 1);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  const push = (type, text) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text;
    else ops.push({ type, text });
  };
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("eq", b[j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push("del", a[i]);
      i++;
    } else {
      push("ins", b[j]);
      j++;
    }
  }
  while (i < n) push("del", a[i++]);
  while (j < m) push("ins", b[j++]);
  return { ops, tooLarge: false };
}

/** HTML للصيغة `other` مع تمييز الإضافات والحذف مقارنةً بـ base. */
export function diffHtml(baseText, otherText) {
  const { ops, tooLarge } = diffWords(baseText, otherText);
  if (tooLarge || !ops) return escapeHtml(otherText);
  return ops
    .map((op) => {
      if (op.type === "eq") return escapeHtml(op.text);
      if (op.type === "ins") return `<mark class="diff-ins">${escapeHtml(op.text)}</mark>`;
      return `<span class="diff-del">${escapeHtml(op.text)}</span>`;
    })
    .join("");
}

/* ---------- ZIP (بدون ضغط) + CRC32 ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { date, time };
}

function u16(v) {
  return [v & 0xff, (v >>> 8) & 0xff];
}
function u32(v) {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

/** يبني أرشيف ZIP مخزّن (store) من قائمة {name, data:Uint8Array} */
export function zipStore(files, when = new Date()) {
  const enc = new TextEncoder();
  const { date, time } = dosDateTime(when);
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const data = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
    const crc = crc32(data);
    const local = [].concat(
      u32(0x04034b50),
      u16(20), // version needed
      u16(0x0800), // UTF-8 flag
      u16(0), // method: store
      u16(time),
      u16(date),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0)
    );
    const localBytes = new Uint8Array(local);
    chunks.push(localBytes, nameBytes, data);
    central.push({
      crc,
      size: data.length,
      nameBytes,
      offset,
    });
    offset += localBytes.length + nameBytes.length + data.length;
  }

  const centralStart = offset;
  for (const c of central) {
    const head = [].concat(
      u32(0x02014b50),
      u16(20), // version made by
      u16(20), // version needed
      u16(0x0800),
      u16(0),
      u16(time),
      u16(date),
      u32(c.crc),
      u32(c.size),
      u32(c.size),
      u16(c.nameBytes.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(c.offset)
    );
    const headBytes = new Uint8Array(head);
    chunks.push(headBytes, c.nameBytes);
    offset += headBytes.length + c.nameBytes.length;
  }
  const centralSize = offset - centralStart;

  const eocd = new Uint8Array(
    [].concat(
      u32(0x06054b50),
      u16(0),
      u16(0),
      u16(central.length),
      u16(central.length),
      u32(centralSize),
      u32(centralStart),
      u16(0)
    )
  );
  chunks.push(eocd);

  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/* ---------- DOCX ---------- */

function xmlEscape(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // إزالة الأحرف غير المسموح بها في XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function runXml(text, { bold = false, size = 24, rtl = false, color = null } = {}) {
  const pieces = String(text).split(/\r?\n/);
  const body = pieces
    .map((p) => `<w:t xml:space="preserve">${xmlEscape(p)}</w:t>`)
    .join("<w:br/>");
  const rtlXml = rtl ? "<w:rtl/>" : "";
  const colorXml = color ? `<w:color w:val="${color}"/>` : "";
  return (
    "<w:r><w:rPr>" +
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' +
    (bold ? "<w:b/><w:bCs/>" : "") +
    colorXml +
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` +
    rtlXml +
    "</w:rPr>" +
    body +
    "</w:r>"
  );
}

function paraXml(text, { bold = false, size = 24, rtl = false, color = null, align = "both", spaceAfter = 140, indent = 0 } = {}) {
  return (
    "<w:p><w:pPr>" +
    (rtl ? "<w:bidi/>" : "") +
    `<w:spacing w:after="${spaceAfter}" w:line="300" w:lineRule="auto"/>` +
    `<w:jc w:val="${align}"/>` +
    (indent ? `<w:ind w:start="${indent}" w:left="${indent}"/>` : "") +
    "</w:pPr>" +
    runXml(text, { bold, size, rtl, color }) +
    "</w:p>"
  );
}

/**
 * blocks: [{type:'title'|'h1'|'h2'|'p'|'quote'|'small'|'pagebreak', text, dir}]
 */
export function buildDocx(blocks, { title = "مستند" } = {}) {
  const parts = [];
  for (const b of blocks) {
    const text = b.text == null ? "" : String(b.text);
    const dir = b.dir || "auto";
    const rtl = dir === "rtl" ? true : dir === "ltr" ? false : /[\u0600-\u06FF]/.test(text);
    switch (b.type) {
      case "title":
        parts.push(paraXml(text, { bold: true, size: 40, rtl, align: rtl ? "right" : "left", spaceAfter: 200, color: "C8A13A" }));
        break;
      case "h1":
        parts.push(paraXml(text, { bold: true, size: 32, rtl, align: rtl ? "right" : "left", spaceAfter: 160 }));
        break;
      case "h2":
        parts.push(paraXml(text, { bold: true, size: 26, rtl, align: rtl ? "right" : "left", spaceAfter: 120, color: "8A6E22" }));
        break;
      case "quote":
        parts.push(paraXml(text, { size: 22, rtl, indent: 360, spaceAfter: 120, color: "444444" }));
        break;
      case "small":
        parts.push(paraXml(text, { size: 18, rtl, spaceAfter: 100, color: "666666" }));
        break;
      case "pagebreak":
        parts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
      default:
        parts.push(paraXml(text, { size: 24, rtl, spaceAfter: 140 }));
    }
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    "<w:body>" +
    parts.join("") +
    '<w:sectPr><w:bidi/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>' +
    "</w:body></w:document>";

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    "<w:docDefaults><w:rPrDefault><w:rPr>" +
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' +
    '<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:bidi="ar-EG"/>' +
    '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    "</w:styles>";

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    "</Types>";

  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    "</Relationships>";

  const docRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const core =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${xmlEscape(title)}</dc:title>` +
    "<dc:creator>Made By BLack</dc:creator>" +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
    "</cp:coreProperties>";

  const app =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    "<Application>Translation Studio by BLack</Application>" +
    "</Properties>";

  return zipStore([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rels },
    { name: "word/document.xml", data: documentXml },
    { name: "word/styles.xml", data: stylesXml },
    { name: "word/_rels/document.xml.rels", data: docRels },
    { name: "docProps/core.xml", data: core },
    { name: "docProps/app.xml", data: app },
  ]);
}

/* ---------- نصوص التصدير ---------- */

const fmtDate = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
};

export function projectMetaLines(project) {
  const lines = [];
  lines.push(`لغة المصدر: ${langLabel(project.sourceLang)}`);
  lines.push(`اللغة الهدف: ${langLabel(project.targetLang)}`);
  lines.push(`التخصص: ${domainLabel(project.domain)}`);
  if (project.audience) lines.push(`الجمهور: ${project.audience}`);
  lines.push(`النبرة: ${toneLabel(project.tone)}`);
  lines.push(`مستوى الرسمية: ${formalityLabel(project.formality)}`);
  lines.push(`نمط الترجمة: ${styleModeLabel(project.styleMode)}`);
  if (project.model) lines.push(`الموديل: ${project.model}`);
  lines.push(`آخر تحديث: ${fmtDate(project.updatedAt)}`);
  return lines;
}

export function analysisLines(project) {
  const a = project.analysis || {};
  const lines = [];
  if (a.contentType) lines.push(`نوع المحتوى: ${a.contentType}`);
  if (a.subdomain) lines.push(`المجال الفرعي: ${a.subdomain}`);
  if (a.audience) lines.push(`الجمهور كما حلّله الموديل: ${a.audience}`);
  if (a.purpose) lines.push(`الغرض: ${a.purpose}`);
  if (a.tone) lines.push(`النبرة: ${a.tone}`);
  if (Array.isArray(a.keyTerms) && a.keyTerms.length) {
    lines.push("المصطلحات الأساسية:");
    for (const t of a.keyTerms) {
      const term = typeof t === "string" ? t : t.term || "";
      const note = typeof t === "string" ? "" : t.note || "";
      lines.push(`  - ${term}${note ? ` — ${note}` : ""}`);
    }
  }
  if (Array.isArray(a.ambiguities) && a.ambiguities.length) {
    lines.push("جمل غامضة:");
    for (const t of a.ambiguities) {
      const text = typeof t === "string" ? t : t.text || "";
      const note = typeof t === "string" ? "" : t.note || "";
      lines.push(`  - ${text}${note ? ` — ${note}` : ""}`);
    }
  }
  return lines;
}

export function buildProjectTxt(project) {
  const out = [];
  out.push(`استوديو الترجمة الاحترافي — Made By BLack`);
  out.push(`المشروع: ${project.title || "بدون اسم"}`);
  out.push(...projectMetaLines(project));
  out.push("");
  out.push("=".repeat(48));
  out.push("النص الأصلي");
  out.push("=".repeat(48));
  out.push(project.sourceText || "");
  out.push("");

  const al = analysisLines(project);
  if (al.length) {
    out.push("=".repeat(48));
    out.push("تحليل النص");
    out.push("=".repeat(48));
    out.push(...al);
    out.push("");
  }

  const tr = project.translation || {};
  for (const key of ["faithful", "natural", "editorial"]) {
    if (!tr[key]) continue;
    out.push("=".repeat(48));
    out.push(`الترجمة — ${variantLabel(key)}`);
    out.push("=".repeat(48));
    out.push(tr[key]);
    out.push("");
  }

  if (Array.isArray(tr.differences) && tr.differences.length) {
    out.push("=".repeat(48));
    out.push("الفروق المهمة بين الصيغ");
    out.push("=".repeat(48));
    tr.differences.forEach((d, i) => {
      const aspect = d.aspect || d.type || "فرق";
      const detail = d.detail || d.note || "";
      out.push(`${i + 1}. ${aspect}: ${detail}`);
    });
    out.push("");
  }

  out.push(`تم التصدير في: ${fmtDate(new Date().toISOString())}`);
  return out.join("\n");
}

export function buildReviewTxt(project) {
  const out = [];
  const review = project.review || {};
  out.push("تقرير المراجعة المستقلة — استوديو الترجمة الاحترافي");
  out.push(`المشروع: ${project.title || "بدون اسم"}`);
  out.push(`الصيغة المراجَعة: ${variantLabel(project.reviewVariant || "natural")}`);
  out.push(`الموديل: ${project.model || "—"}`);
  out.push(`تاريخ المراجعة: ${fmtDate(project.reviewedAt)}`);
  out.push("");
  if (review.summary) {
    out.push("الملخص:");
    out.push(review.summary);
    out.push("");
  }
  const errors = Array.isArray(review.errors) ? review.errors : [];
  if (!errors.length) {
    out.push("المراجعة لم ترصد أخطاء في هذه الصيغة. ده لا يعني ضمان خلو النص من الأخطاء؛ راجع النص بنفسك قبل النشر.");
  } else {
    out.push(`عدد الملاحظات: ${errors.length}`);
    out.push("");
    errors.forEach((e, i) => {
      out.push(`#${i + 1} — ${categoryLabel(e.category)} · خطورة ${severityLabel(e.severity)}`);
      if (e.quote) out.push(`  الموضع: ${e.quote}`);
      if (e.location) out.push(`  الإشارة: ${e.location}`);
      if (e.issue) out.push(`  المشكلة: ${e.issue}`);
      if (e.suggestion) out.push(`  التصحيح المقترح: ${e.suggestion}`);
      if (e.reason) out.push(`  السبب: ${e.reason}`);
      out.push("");
    });
  }
  out.push(`تم التصدير في: ${fmtDate(new Date().toISOString())}`);
  return out.join("\n");
}

export function projectToDocxBlocks(project) {
  const blocks = [];
  blocks.push({ type: "title", text: project.title || "مشروع ترجمة", dir: "rtl" });
  blocks.push({ type: "small", text: "استوديو الترجمة الاحترافي — Made By BLack", dir: "rtl" });
  for (const line of projectMetaLines(project)) blocks.push({ type: "small", text: line, dir: "rtl" });

  blocks.push({ type: "h1", text: "النص الأصلي", dir: "rtl" });
  for (const p of String(project.sourceText || "").split(/\n{2,}/)) {
    if (p.trim()) blocks.push({ type: "p", text: p.trim(), dir: "auto" });
  }

  const al = analysisLines(project);
  if (al.length) {
    blocks.push({ type: "h1", text: "تحليل النص", dir: "rtl" });
    for (const line of al) blocks.push({ type: "small", text: line, dir: "rtl" });
  }

  const tr = project.translation || {};
  for (const key of ["faithful", "natural", "editorial"]) {
    if (!tr[key]) continue;
    blocks.push({ type: "h1", text: `الترجمة — ${variantLabel(key)}`, dir: "rtl" });
    for (const p of String(tr[key]).split(/\n{2,}/)) {
      if (p.trim()) blocks.push({ type: "p", text: p.trim(), dir: "auto" });
    }
  }

  if (Array.isArray(tr.differences) && tr.differences.length) {
    blocks.push({ type: "h1", text: "الفروق المهمة بين الصيغ", dir: "rtl" });
    tr.differences.forEach((d, i) => {
      const aspect = d.aspect || d.type || "فرق";
      const detail = d.detail || d.note || "";
      blocks.push({ type: "p", text: `${i + 1}. ${aspect}: ${detail}`, dir: "rtl" });
    });
  }
  blocks.push({ type: "small", text: "تصدير من استوديو الترجمة الاحترافي — Made By BLack", dir: "rtl" });
  return blocks;
}

export function reviewToDocxBlocks(project) {
  const review = project.review || {};
  const errors = Array.isArray(review.errors) ? review.errors : [];
  const blocks = [];
  blocks.push({ type: "title", text: "تقرير المراجعة المستقلة", dir: "rtl" });
  blocks.push({ type: "small", text: `المشروع: ${project.title || "بدون اسم"}`, dir: "rtl" });
  blocks.push({ type: "small", text: `الصيغة المراجَعة: ${variantLabel(project.reviewVariant || "natural")}`, dir: "rtl" });
  blocks.push({ type: "small", text: `الموديل: ${project.model || "—"}`, dir: "rtl" });
  blocks.push({ type: "small", text: `تاريخ المراجعة: ${fmtDate(project.reviewedAt)}`, dir: "rtl" });

  if (review.summary) {
    blocks.push({ type: "h1", text: "الملخص", dir: "rtl" });
    blocks.push({ type: "p", text: review.summary, dir: "auto" });
  }

  blocks.push({ type: "h1", text: `الملاحظات (${errors.length})`, dir: "rtl" });
  if (!errors.length) {
    blocks.push({ type: "p", text: "المراجعة لم ترصد أخطاء في هذه الصيغة. ده لا يعني ضمان خلو النص من الأخطاء؛ راجع النص بنفسك قبل النشر.", dir: "rtl" });
  }
  errors.forEach((e, i) => {
    blocks.push({ type: "h2", text: `#${i + 1} — ${categoryLabel(e.category)} · خطورة ${severityLabel(e.severity)}`, dir: "rtl" });
    if (e.quote) blocks.push({ type: "quote", text: `الموضع: ${e.quote}`, dir: "auto" });
    if (e.issue) blocks.push({ type: "p", text: `المشكلة: ${e.issue}`, dir: "auto" });
    if (e.suggestion) blocks.push({ type: "p", text: `التصحيح المقترح: ${e.suggestion}`, dir: "auto" });
    if (e.reason) blocks.push({ type: "p", text: `السبب: ${e.reason}`, dir: "auto" });
  });
  blocks.push({ type: "small", text: "تصدير من استوديو الترجمة الاحترافي — Made By BLack", dir: "rtl" });
  return blocks;
}

/* ---------- مساعدات عامة ---------- */

export function slugify(text, fallback = "translation") {
  const t = String(text || "").trim().slice(0, 60);
  const cleaned = t.replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

export function estimateTokens(text) {
  const t = String(text || "");
  // تقدير تقريبي: ~4 أحرف لكل توكين في الإنجليزية، وأقل في العربية.
  const arabic = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const other = t.length - arabic;
  return Math.ceil(other / 4 + arabic / 2.2);
}
