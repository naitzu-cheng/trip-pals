// 📄 匯入行程 PDF：讀出文字和表格，拆成「行程、交通、筆記、攜帶清單」
// 全部在手機上處理，PDF 不會上傳。套件第一次使用時才下載。
//
//   readPdf(file)      -> { lines, scanned }   lines：每一行的文字、位置、字級、分欄
//   parseItinerary(lines) -> { title, destination, start, end, stops, notes, packs }
//
// 原則：PDF 裡的每一行都要有去處。看不出是行程的內容，一律放進筆記，不會默默丟掉。
import { scanCanvas } from './scan.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.530/';

/* ================= 讀 PDF ================= */
export async function readPdf(file, onProgress = () => {}) {
  onProgress(0.02, '載入 PDF 工具…');
  const pdfjs = await import(PDFJS + 'legacy/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'legacy/build/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: PDFJS + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: PDFJS + 'standard_fonts/',
    isEvalSupported: false,
  });
  let doc;
  try { doc = await task.promise; } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('這份 PDF 有密碼，請先另存成沒有密碼的版本');
    throw new Error('讀不了這個檔案，請確認是 PDF');
  }
  const lines = [];
  let scanned = 0;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      onProgress(0.05 + 0.95 * (n - 1) / doc.numPages, `讀取第 ${n} / ${doc.numPages} 頁…`);
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = tc.items.filter(i => i.str && i.str.trim()).map(i => {
        const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
        return { s: i.str, x, y, w: i.width, h: Math.hypot(i.transform[2], i.transform[3]) || i.height || 10 };
      });
      if (items.reduce((k, i) => k + i.s.trim().length, 0) >= 10) {
        lines.push(...toLines(items, n, vp));
      } else {
        // 掃描檔／整頁是圖片：畫成圖再辨識文字（沒有欄位資訊，準確度較低）
        const base = (n - 1) / doc.numPages;
        const v2 = page.getViewport({ scale: Math.min(2.5, 1600 / vp.width) });
        const c = document.createElement('canvas');
        c.width = v2.width; c.height = v2.height;
        await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: v2 }).promise;
        const text = await scanCanvas(c, p => onProgress(0.05 + 0.95 * (base + p / doc.numPages), `第 ${n} 頁是圖片，辨識文字中…`));
        c.width = c.height = 0;
        const rows = text.split('\n').map(s => s.trim()).filter(Boolean);
        if (rows.length) scanned++;
        rows.forEach((s, i) => lines.push({ page: n, y: (i + 1) * 20, h: 10, x: 0, r: 0, text: s, segs: [{ x: 0, r: 0, s }], ph: rows.length * 20 + 40, ocr: true }));
      }
    }
  } finally { task.destroy(); }
  return { lines: dropRepeated(lines, doc.numPages), scanned };
}

const isCJK = c => /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(c || '');
const glue = (a, b) => (!a || !b ? a + b : isCJK(a.at(-1)) || isCJK(b[0]) || /\s$/.test(a) || /^\s/.test(b) ? a + b : a + ' ' + b);

// 文字碎片 → 一行一行；同一行裡空隙大的切成不同欄（segs）
export function toLines(items, page, vp) {
  const rows = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.findLast(r => Math.abs(r.y - it.y) < Math.max(2, Math.min(r.h, it.h) * 0.45));
    if (row) { row.items.push(it); row.h = Math.max(row.h, it.h); } else rows.push({ y: it.y, h: it.h, items: [it] });
  }
  return rows.map(r => {
    const segs = [];
    for (const it of r.items.sort((a, b) => a.x - b.x)) {
      const last = segs.at(-1), gap = last ? it.x - last.r : Infinity;
      if (last && gap < r.h * 0.9) {
        last.s = gap > r.h * 0.18 && !(isCJK(last.s.at(-1)) && isCJK(it.s[0])) ? last.s + ' ' + it.s : last.s + it.s;
        last.r = Math.max(last.r, it.x + it.w);
        last.its.push(it);
      } else segs.push({ x: it.x, r: it.x + it.w, s: it.s, its: [it] });
    }
    for (const s of segs) s.s = clean(s.s);
    // 項目符號自己佔一格：併到後面的文字
    if (segs.length > 1 && BULLET_ONLY.test(segs[0].s)) { segs[1].s = segs[0].s + ' ' + segs[1].s; segs[1].bx = segs[0].x; segs[1].its = null; segs.shift(); }
    const text = segs.map(s => s.s).join('　');
    return { page, y: r.y, h: r.h, x: segs[0].x, r: segs.at(-1).r, text, segs, ph: vp.height };
  }).filter(l => l.text);
}
// NFKC 會把康熙部首（⽇ ⾏）轉回一般的字；但 ①②③、㎡ 之類要保留
const RADICALS = Object.fromEntries('⻑長⻝食⻄西⻘青⻩黃⻣骨⻤鬼⻢马⻋车⻅见⻆角⻉贝⻓长⻔门⻙韦⻚页⻛风⻜飞⻥鱼⻦鸟⻨麦⻬齐⻭齿⻰龙⻁虎⺟母⺠民⻲龟'.match(/../gu).map(p => [p[0], p[1]]));
const clean = s => s.replace(/[\u2e80-\u2fdf\uf900-\ufaff]/g, c => RADICALS[c] || c.normalize('NFKC'))
  .replace(/\u2215/g, '／').replace(/\u2012/g, '–')
  .replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200f\ufeff\ue000-\uf8ff]/g, c => (/[\ue000-\uf8ff]/.test(c) ? '•' : ''))
  .replace(/[ \t\u00a0]+/g, ' ').trim();

// 拿掉頁碼，以及每頁都出現的頁首、頁尾
function dropRepeated(lines, pages) {
  const edge = l => l.y < l.ph * 0.07 || l.y > l.ph * 0.93;
  const key = l => l.text.replace(/\d+/g, '#');
  const seen = new Map();
  for (const l of lines) if (edge(l) && !l.ocr) seen.set(key(l), (seen.get(key(l)) || new Set()).add(l.page));
  return lines.filter(l => {
    if (l.ocr || !edge(l)) return true;
    if (/^(第\s*)?[-–— ]*\d{1,3}(\s*[/／]\s*\d{1,3})?[-–— ]*(\s*頁)?$|^page\s*\d+/i.test(l.text)) return false;
    return !(pages >= 3 && seen.get(key(l)).size >= Math.max(3, pages * 0.6));
  });
}

/* ================= 判斷每種寫法 ================= */
const BULLETS = '•●○◦▪▫■□◆◇▶►▸‣·・☐☑☒✓✔✅⬜➤➢★☆※\\-–—*';
const BULLET_ONLY = new RegExp(`^[${BULLETS}]$|^\\d{1,2}[.、)]$`);
const BULLET_RE = new RegExp(`^(?:[${BULLETS}]\\s*(?=\\S)|\\d{1,2}[.、)]\\s*(?=\\D))`);
const CIRCLED = /[\u2460-\u2473\u2776-\u277f\u24eb]/g;
const pad = n => String(n).padStart(2, '0');

const CN_NUM = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const cnNum = s => (/^\d+$/.test(s) ? +s : s.length === 1 ? CN_NUM[s] : s[0] === '十' ? 10 + (CN_NUM[s[1]] || 0) : (CN_NUM[s[0]] || 0) * 10 + (CN_NUM[s[2]] || 0)) || null;

const DATE = /(?:(20\d{2})\s*[-/.年]\s*)?(\d{1,2})\s*(?:[/.-]|月)\s*(\d{1,2})\s*(?:日|號)?/;
const WEEK = /\s*[（(\[]?\s*(?:星期|週|周|禮拜)?\s*(?:[一二三四五六日天]|mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*[）)\]]/i;
const okDate = m => m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31;

const TIME = '(?:(上午|早上|清晨|凌晨|中午|下午|傍晚|晚上|am|pm)\\s*)?([01]?\\d|2[0-4])\\s*[:：]\\s*([0-5]\\d)\\s*(am|pm)?';
const TIME_HEAD = new RegExp(`^(?:約|大約|~|～)?\\s*${TIME}(?:\\s*(?:[-–—~～至到]|→)\\s*(?:約)?\\s*${TIME})?\\s*(?:左右|前後|前|起)?`, 'i');
const PERIOD = /^(清晨|早上|上午|中午|下午|傍晚|晚上|晚間|早餐|午餐|晚餐|宵夜)(?=$|\s*[:：|｜\s])/;

function to24(p1, h, m, p2) {
  h = +h;
  const p = (p1 || p2 || '').toLowerCase();
  if (/下午|傍晚|晚上|pm/.test(p) && h < 12) h += 12;
  if (/am|凌晨|清晨/.test(p) && h === 12) h = 0;
  return h > 23 ? '' : `${pad(h)}:${m}`;
}
// 「約 09:00–10:30 左右」→ { time, end, rest }
function headTime(s) {
  const m = s.match(TIME_HEAD);
  if (!m) return null;
  const time = to24(m[1], m[2], m[3], m[4]);
  if (!time) return null;
  return { time, end: m[6] ? to24(m[5] || m[1], m[6], m[7], m[8]) : '', about: /約|~|～|左右|前後/.test(m[0]), rest: s.slice(m[0].length).replace(/^[\s:：|｜,，、\-–—→]+/, '') };
}
const isTimeCell = s => { const t = headTime(s); return !!t && !t.rest; };

// 「Day 1｜12/27（日）新竹 → 上海」「第二天 淺草」「12/28（一）迪士尼」→ { no, y, m, d, title }
export function dayHead(text) {
  let s = text.replace(BULLET_RE, '').trim();
  if (s.length > 70) return null;
  let no = null;
  const a = s.match(/^(?:day|d)\s*\.?\s*(\d{1,2})(?!\d|\s*[:：]\s*\d{2})/i) || s.match(/^第\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[天日](?=$|[\s:：|｜(（,，\-–—/\d])/);
  if (a) { no = cnNum(a[1]); s = s.slice(a[0].length); }
  const sep = /^[\s:：|｜,，、\-–—/·]+/;
  s = s.replace(sep, '').replace(/^[（(]\s*(?=\d)/, '');
  const d = s.match(new RegExp('^' + DATE.source));
  let y, m, dd, week = null;
  if (okDate(d) && !/^\s*[-–—~～至]\s*\d/.test(s.slice(d[0].length))) {
    [y, m, dd] = [d[1] && +d[1], +d[2], +d[3]];
    s = s.slice(d[0].length);
    week = s.match(new RegExp('^' + WEEK.source, 'i'));
    if (week) s = s.slice(week[0].length);
    s = s.replace(/^\s*[)）]/, '');
  } else if (no == null) return null;
  const title = s.replace(sep, '').trim();
  // 句子不是標題：「第三天要在 13:20 前到…」「12/28 的開園時間…」
  if (/[。；;]/.test(title) || /，.*，/.test(title)) return null;
  if (no == null && !week && (!/^\s|^$|^[:：|｜]/.test(s) || title.length > 24 || /^[的是前後要]/.test(title))) return null;
  if (no != null && !d && /：.{12,}/.test(title)) return null;
  return { no, y, m, d: dd, title };
}

const PACK_HEAD = /攜帶|必帶|要帶|帶什麼|打包|行李清單|物品清單|裝備清單|packing/i;
const NOTE_HEAD = /注意|提醒|須知|行前|出發前|準備|待辦|規定|備案|出狀況|緊急|簽證|入境|匯率|小費|網路|天氣|貼士|備註|tips|notice|reminder/i;
const TRAFFIC_HEAD = /交通|怎麼去|轉乘|接駁|搭車|路線|機場(?=.*[到回往])|[到回往].*機場|回酒店|回飯店|航班/;

/* ---------- 交通方式 ---------- */
const MODES = [
  ['ferry', /渡輪|搭船|輪渡|ferry|フェリー/i],
  ['shinkansen', /高鐵|新幹線|磁浮|動車|shinkansen/i],
  ['metro', /地鐵|捷運|機捷|\d+\s*號線|metro|subway|メトロ/i],
  ['train', /火車|台鐵|臺鐵|電車|列車|\bJR\b|近鐵|京成|南海電鐵|skyliner|山手線|特急|train/i],
  ['bus', /客運|巴士|公車|公交|接駁車|\bbus\b/i],
  ['taxi', /計程車|叫車|滴滴|接送車|機場接送|的士|\buber\b|\bgrab\b|taxi/i],
  ['car', /租車|開車|自駕|包車/],
  ['bike', /自行車|腳踏車|單車|共享單車|ubike/i],
  ['flight', /航班|(?<!下)飛機|起飛|搭機|班機|\b(?!JR)(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{3,4}\b/],
  ['walk', /步行|走路|徒步|走過去|走到|散步到|\bwalk\b/i],
];
export function findTransport(text) {
  let best = null;
  for (const [k, re] of MODES) { const m = re.exec(text); if (m && (!best || m.index < best.i)) best = { mode: k, i: m.index }; }
  return best?.mode || '';
}
// 一整行都在講怎麼移動：「↓ 步行 10 分鐘」「交通：搭地鐵銀座線到上野」
function transportLine(s) {
  const t = s.replace(/[｜　]+/g, ' ').replace(BULLET_RE, '').replace(/^[↓→⬇➡🚶🚇🚌🚕🚆🚄🚗✈️\s]+/u, '');
  const m = t.match(/^(?:交通(?:方式)?|怎麼去|移動|前往方式)\s*[:：]\s*(.+)/);
  if (m) return { mode: findTransport(m[1]) || 'other', note: m[1] };
  if (t.length > 60 || headTime(t)) return null;
  const mode = findTransport(t);
  if (!mode) return null;
  if (/^[↓→⬇➡🚶🚇🚌🚕🚆🚄🚗]/u.test(s) || /^(搭|坐|乘|轉|步行|走路|開車|從.+(搭|坐|走|步行))/.test(t) || /^\S{0,10}(約|大約)?\s*\d+\s*(分|小時|km|公里)/.test(t)) return { mode, note: t };
  return null;
}
// 一段說明裡，只挑講交通的那幾句
function transportClause(text) {
  const parts = text.split(/[；;。\n]|，(?=[^，]*(?:搭|轉|步行|走|約\s*\d+))/).map(s => s.trim()).filter(Boolean);
  return parts.filter(p => findTransport(p) || /走|分鐘|直達|往.+方向/.test(p)).join('；');
}

/* ---------- 表格 ---------- */
// 用 Tab 或空格對齊的行程，看起來像表格；但中間的「Day 2　12/28」和「交通：…」不是儲存格
// （日期總覽表的每一列也以日期開頭，差別在下一行不是時間）
function breaksTable(lines, i, x0 = lines[i].segs[0].x) {
  const l = lines[i], next = lines[i + 1];
  if (Math.abs(l.segs[0].x - x0) > 4) return false; // 要從最左邊那一欄開始，不是格子裡的換行
  if (l.segs.some(s => headTime(s.s))) return false;
  if (dayHead(l.text)) return !!next && Math.abs(next.segs[0].x - x0) < 4 && (!!headTime(next.segs[0].s) || !!transportLine(next.text));
  return /^(交通|↓|⬇|→|➡)/.test(l.text) && !!transportLine(l.text);
}
// 從 i 開始是不是表格：這行有兩欄以上，而且附近還有一行的欄位對得上
function tableAt(lines, i) {
  const a = lines[i];
  if (a.segs.length < 2 || breaksTable(lines, i)) return null;
  const cols = a.segs.map(s => s.x);
  for (let k = i + 1; k < Math.min(lines.length, i + 13); k++) {
    const b = lines[k];
    if (breaksTable(lines, k, cols[0])) break;
    if (b.page !== a.page && b.page !== a.page + 1) break;
    if (b.segs.length === 1 && colOf(cols, b.segs[0]) < 0) break;
    const hit = b.segs.filter(s => cols.some(x => Math.abs(x - s.x) < 4)).length;
    if (hit >= 2) return readTable(lines, i, cols);
  }
  return null;
}
const colOf = (cols, s) => cols.findIndex(x => Math.abs(x - (s.bx ?? s.x)) < 4);

function readTable(lines, i, cols) {
  cols = [...cols];
  const head = lines[i].text;
  const body = [];
  // 兩欄的字貼得太近會黏成一段：用欄位起點切開
  const cut = l => {
    if (l.ocr || l.segs.every(s => colOf(cols, s) < 0)) return l;
    const segs = l.segs.flatMap(s => {
      const parts = [];
      for (const it of s.its || [{ ...s }]) {
        const last = parts.at(-1);
        if (last && !cols.some(x => Math.abs(x - it.x) < 1.5)) {
          const gap = it.x - last.r;
          last.s = clean(gap > l.h * 0.18 && !(isCJK(last.s.at(-1)) && isCJK(it.s[0])) ? last.s + ' ' + it.s : last.s + it.s);
          last.r = it.x + it.w;
        } else parts.push({ x: it.x, r: it.r ?? it.x + it.w, s: clean(it.s) });
      }
      if (parts.length < 2) return [s];
      if (s.bx != null) parts[0].bx = s.bx;
      return parts;
    });
    return segs.length === l.segs.length ? l : { ...l, segs };
  };
  let j = i;
  for (; j < lines.length; j++) {
    const l = cut(lines[j]), prev = body.at(-1);
    if (j > i && l.text === head) continue; // 換頁重複的表頭
    if (j > i && breaksTable(lines, j, cols[0])) break;
    if (prev && l.page === prev.page && l.y - prev.y > l.h * 5) break;
    const c = l.segs.map(s => colOf(cols, s));
    if (c.every(k => k < 0)) {
      // 縮排或置中的儲存格：完全落在某一欄裡才算
      if (l.segs.length < 2) break;
    }
    if (l.segs.length === 1 && c[0] === 0 && (l.r > cols[1] + 2 || dayHead(l.text) && l.h > lines[i].h * 1.1)) break;
    body.push(l);
  }
  // 切成一列一列：列與列的間距比同一格內換行的間距大
  const gaps = body.slice(1).map((l, k) => (l.page === body[k].page ? l.y - body[k].y : Infinity));
  const cellAt = s => { let k = colOf(cols, s); if (k < 0) k = Math.max(0, cols.findLastIndex(x => x <= s.x + 4)); return k; };
  // 行距：看「同一欄」上下兩行的最小間距（垂直置中的儲存格，不同欄的行會錯開半行）
  const lastY = {};
  let g0 = Infinity;
  for (const l of body) for (const s of l.segs) {
    const k = cellAt(s), q = lastY[k];
    if (q && q.page === l.page && l.y - q.y > 2) g0 = Math.min(g0, l.y - q.y);
    lastY[k] = l;
  }
  const timeCol = [0, 1].find(k => {
    const v = body.flatMap(l => l.segs.filter(s => cellAt(s) === k).map(s => s.s));
    const t = v.filter(s => isTimeCell(s) || PERIOD.test(s)).length;
    return t && t >= (v.length - 1) * 0.5;
  }) ?? -1;
  const rows = [];
  const uniform = gaps.every(g => g === Infinity || g < g0 * 1.25);
  body.forEach((l, k) => {
    const cells = l.segs.map(s => [cellAt(s), s.s]);
    const row = rows.at(-1);
    const keyCol = Math.max(0, timeCol);
    const hasKey = cells.some(([c, s]) => c === keyCol && (timeCol < 0 || isTimeCell(s) || PERIOD.test(s)));
    let fresh;
    if (!row || k === 0) fresh = true;
    else if (gaps[k - 1] === Infinity) fresh = hasKey || cells.length > 1; // 換頁
    else if (gaps[k - 1] >= g0 * 1.25) fresh = true;
    else if (!uniform) fresh = timeCol >= 0 && hasKey && row.key; // 同一格換行；但緊接著又一個時間就是新的一列
    else fresh = hasKey;
    if (k === 1) fresh = fresh || hasKey;
    if (fresh) rows.push({ cells: cols.map(() => ''), key: false, h: l.h });
    const r = rows.at(-1);
    if (hasKey) r.key = true;
    for (const [c, s] of cells) r.cells[c] = glue(r.cells[c], s);
  });
  return { end: j, rows, timeCol, cols };
}

/* ================= 主流程 ================= */
export function parseItinerary(lines, today = new Date()) {
  const body = median(lines.map(l => [l.h, l.text.length])) || 10;
  const right = Math.max(...lines.map(l => l.r), 1);
  const out = { title: '', destination: '', start: null, end: null, stops: [], notes: [], packs: [] };

  /* ---- 1. 切成區塊：標題 / 表格 / 段落 ---- */
  const blocks = [];
  for (let i = 0; i < lines.length;) {
    const t = tableAt(lines, i);
    if (t) { blocks.push({ type: 'table', ...t }); i = t.end; continue; }
    const l = lines[i], p = lines[i - 1];
    const day = dayHead(l.text);
    const big = l.h > body * 1.12;
    const bare = l.text.replace(BULLET_RE, '').replace(/[【】[\]「」《》:：]/g, '').trim();
    const kw = bare.length <= 16 && !/[。，,；;]/.test(bare) && !headTime(bare) && !new RegExp(`^[${BULLETS}]`).test(l.text) &&
      (/^[【[《]|[:：]$/.test(l.text) || NOTE_HEAD.test(bare) || PACK_HEAD.test(bare));
    const last = blocks.at(-1);
    if (day && !(big === false && last?.type === 'text' && last.full)) blocks.push({ type: 'day', day, text: l.text, h: l.h });
    else if ((big && l.text.length <= 60 && !headTime(l.text)) || kw) {
      if (last?.type === 'head' && last.h === l.h && p && p.r > right * 0.9 && l.page === p.page) last.text = glue(last.text, l.text);
      else blocks.push({ type: 'head', text: l.text, h: l.h, big });
    } else {
      // 接在滿行後面的，是同一段的換行
      const cont = last?.type === 'text' && last.full && !/[。！？!?]$/.test(last.text) && !BULLET_RE.test(l.text) && !headTime(l.text) && l.segs.length === 1 && !l.ocr;
      if (cont) { last.text = glue(last.text, l.text); last.full = l.r > right * 0.9; }
      else blocks.push({ type: 'text', text: l.segs.map(s => s.s).join(l.segs.length > 1 ? '｜' : ''), bullet: BULLET_RE.test(l.text), full: l.r > right * 0.9 && !l.ocr });
    }
    i++;
  }

  /* ---- 2. 標題、日期 ---- */
  const first = blocks.find(b => b.type === 'head' && b.big) || blocks.find(b => b.type === 'head' || b.type === 'text');
  if (first && first.text.length <= 50 && !NOTE_HEAD.test(first.text)) { out.title = first.text; first.isTitle = true; }
  const all = lines.map(l => l.text).join('\n');
  const range = all.match(new RegExp(DATE.source + `(?:${WEEK.source})?\\s*[-–—~～至到]\\s*` + DATE.source, 'i'));
  const year = +(range?.[1] || lines.map(l => dayHead(l.text)?.y).find(Boolean) || 0);
  const ymd = (m, d, y) => {
    if (!m || !d) return null;
    y = y || year;
    if (!y) { // 沒寫年份：取 60 天前以後最近的那一次
      y = today.getFullYear();
      if (new Date(y, m - 1, d) < today - 60 * 864e5) y++;
    }
    return `${y}-${pad(m)}-${pad(d)}`;
  };
  if (okDate(range)) {
    out.start = ymd(+range[2], +range[3]);
    if (+range[5] >= 1 && +range[5] <= 12) out.end = ymd(+range[5], +range[6], +range[4] || (+range[5] < +range[2] ? +out.start.slice(0, 4) + 1 : +out.start.slice(0, 4)));
  }
  out.destination = guessDestination(out.title);

  /* ---- 3. 逐塊歸類 ---- */
  let day = null, dayNo = 0, sect = null; // sect：目前的筆記段落
  let pending = null;                      // 等著配到下一站的交通
  let lastStop = null;
  const overview = [];
  const loose = new Map();                 // 沒寫時間的那幾天，之後再決定是不是行程
  const note = title => { sect = { title: day ? `Day ${day.no}｜${title}` : title, lines: [], day: day?.no || null, head: title }; out.notes.push(sect); return sect; };
  const dayNote = () => sect || note(day ? '補充說明' : '其他資訊');
  const addStop = s => {
    if (pending) { if (!s.transport) { s.transport = pending.mode; s.transport_note = pending.note; } pending = null; }
    const st = { dayNo: day?.no ?? null, time: '', title: '', note: '', transport: '', transport_note: '', ...s };
    out.stops.push(st);
    lastStop = st;
    return st;
  };

  for (const b of blocks) {
    if (b.isTitle) { if (b.type === 'day') { /* 不會發生 */ } continue; }
    if (b.type === 'day') {
      const no = b.day.no ?? (b.day.m && out.start ? dayDiff(out.start, ymd(b.day.m, b.day.d, b.day.y)) + 1 : dayNo + 1);
      // 同一天的標題又出現一次（例如總覽和細節）就接著同一天
      dayNo = no > 0 && no < 61 ? no : dayNo + 1;
      day = { no: dayNo, title: b.day.title };
      if (b.day.m && !out.start) out.start = shift(ymd(b.day.m, b.day.d, b.day.y), 1 - dayNo);
      sect = null; lastStop = null; pending = null;
      if (!loose.has(dayNo)) loose.set(dayNo, { title: b.day.title, lines: [] });
      continue;
    }
    if (b.type === 'head') {
      const t = b.text.replace(/^[【[《]|[】\]》]$/g, '').replace(/[:：]$/, '');
      // 大標題（和 Day 標題一樣大）代表離開這一天
      const dayH = blocks.find(x => x.type === 'day')?.h;
      if (day && dayH && b.h >= dayH - 0.5 && b.big) { day = null; lastStop = null; pending = null; }
      if (!b.big && day && !NOTE_HEAD.test(t) && !PACK_HEAD.test(t) && PERIOD.test(t)) { continue; }
      note(t);
      sect.pack = PACK_HEAD.test(t) && !/規定|不能|禁止|寄放/.test(t);
      lastStop = null;
      continue;
    }
    if (b.type === 'table') { doTable(b); continue; }

    const s = b.text;
    if (sect?.pack) { out.packs.push(...splitPack(s)); continue; }
    if (day && !sect) {
      const raw = s.replace(BULLET_RE, '');
      const t = headTime(raw);
      const per = !t && raw.match(PERIOD);
      if (t && t.rest) { addStop({ time: t.time, ...splitTitle(t.rest, t) }); continue; }
      if (t) { addStop({ time: t.time, title: '', _wait: true }); continue; }
      if (lastStop?._wait) { Object.assign(lastStop, splitTitle(raw), { _wait: undefined }); continue; }
      const tr = transportLine(s);
      if (tr) {
        if (pending) pending.note += '；' + tr.note; else pending = tr;
        continue;
      }
      if (per && raw.length > per[0].length + 1) {
        const rest = raw.slice(per[0].length).replace(/^[\s:：|｜]+/, '');
        addStop({ ...splitTitle(/餐|宵夜/.test(per[1]) ? `${per[1]}：${rest}` : rest), _period: per[1] });
        continue;
      }
      if (lastStop && !lastStop._loose) { lastStop.note = [lastStop.note, raw].filter(Boolean).join('\n'); continue; }
      // 這天還沒出現時間：先當成沒寫時間的行程候選
      if (raw.length <= 40 && !/[。]/.test(raw) && !NOTE_HEAD.test(raw)) { raw.split(/\s*(?:→|➡|➜|>|＞)\s*/).filter(Boolean).forEach(p => addStop({ ...splitTitle(p), _loose: true })); continue; }
      dayNote().lines.push(s);
      continue;
    }
    dayNote().lines.push(b.bullet ? '• ' + s.replace(BULLET_RE, '') : s);
  }
  if (pending && lastStop) lastStop.note = [lastStop.note, pending.note].filter(Boolean).join('\n');

  function doTable({ rows, timeCol }) {
    let hdr = rows[0].cells;
    const isHdr = !hdr.some(c => headTime(c)) && !dayHead(hdr[0]);
    const find = re => (isHdr ? hdr.findIndex(c => re.test(c)) : -1);
    const cTime = timeCol >= 0 ? timeCol : -1;
    const cDay = isHdr && rows.slice(1).some(r => dayHead(r.cells[0])) || dayHead(hdr[0]) ? 0 : -1;
    const cTitle = (() => { const k = find(/行程|活動|景點|地點|項目|內容|安排|去哪|店家/); return k >= 0 && k !== cTime && k !== cDay ? k : [0, 1, 2].find(x => x !== cTime && x !== cDay); })();
    // 有時間欄（在前兩欄）→ 行程表
    const usable = cTime >= 0 && (day || cDay >= 0) && !(day && lastStop && sect);
    if (usable) {
      const cTr = find(/^(交通|交通方式|移動|怎麼去)$/), cMix = find(/交通|怎麼去|怎麼走/);
      const cAddr = find(/地址|位置/);
      if (day) { if (sect && !sect.lines.length) sect.used = true; sect = null; }
      for (const r of rows.slice(isHdr ? 1 : 0)) {
        const c = r.cells;
        if (cDay >= 0 && c[cDay]) {
          const d = dayHead(c[cDay]);
          if (d) { dayNo = d.no ?? (d.m && out.start ? dayDiff(out.start, ymd(d.m, d.d, d.y)) + 1 : dayNo + 1); day = { no: dayNo }; if (d.m && !out.start) out.start = shift(ymd(d.m, d.d, d.y), 1 - dayNo); }
        }
        const t = headTime(c[cTime]);
        const rest = c.map((v, k) => [k, v]).filter(([k, v]) => v && ![cTime, cTitle, cDay, cTr, cAddr].includes(k));
        const label = k => (rest.length > 1 && isHdr ? hdr[k] + '：' : '');
        const noteText = rest.map(([k, v]) => label(k) + v).join('\n');
        const title = c[cTitle] || '';
        if (!t && !title) { if (lastStop) lastStop.note = [lastStop.note, noteText].filter(Boolean).join('\n'); continue; }
        const sp = splitTitle(title, t || {}, false);
        const s = { time: t?.time || '', ...sp, note: [sp.note, noteText].filter(Boolean).join('\n') };
        if (!t && c[cTime]) s.note = [c[cTime], s.note].filter(Boolean).join('\n');
        if (cAddr >= 0 && c[cAddr]) s.addr = c[cAddr];
        const tr = cTr >= 0 ? c[cTr] : '';
        if (tr) { s.transport = findTransport(tr) || 'other'; s.transport_note = tr; }
        else {
          const src = title + '；' + (cMix >= 0 ? c[cMix] : noteText);
          const m = findTransport(title) || findTransport(cMix >= 0 ? c[cMix] : transportClause(noteText));
          if (m) { s.transport = m; s.transport_note = transportClause(src).slice(0, 120); }
        }
        if (!s.title) s.title = (noteText.split(/[，；。\n]/)[0] || '').slice(0, 30) || '（未命名）';
        for (const one of splitCircled(s)) addStop(one);
      }
      return;
    }
    // 只有「日期｜內容」的總覽表：留在筆記，若那幾天沒有細節再拿來當行程
    if (cDay >= 0 && !day) for (const r of rows.slice(isHdr ? 1 : 0)) {
      const d = dayHead(r.cells[0]);
      if (d) overview.push({ d, text: r.cells[cTitle] || d.title });
    }
    const n = dayNote();
    if (n.pack) { for (const r of rows.slice(isHdr ? 1 : 0)) out.packs.push(...splitPack(r.cells.filter(Boolean).join('（') + (r.cells.filter(Boolean).length > 1 ? '）'.repeat(r.cells.filter(Boolean).length - 1) : ''))); return; }
    if (n.lines.length) n.lines.push('');
    for (const [k, r] of rows.entries()) {
      if (k === 0 && isHdr && rows.length > 1) { n.lines.push('〔' + r.cells.filter(Boolean).join('｜') + '〕'); continue; }
      n.lines.push('• ' + r.cells.filter(Boolean).join('｜'));
    }
  }

  /* ---- 4. 收尾 ---- */
  const has = new Set(out.stops.map(s => s.dayNo));
  for (const { d, text } of overview) {
    const no = d.no ?? (d.m && out.start ? dayDiff(out.start, ymd(d.m, d.d, d.y)) + 1 : null);
    if (d.m && !out.start) out.start = shift(ymd(d.m, d.d, d.y), 1 - (no || 1));
    if (!no || has.has(no) || !text) continue;
    for (const p of text.split(/[、→➡\n]|\s[-–>]\s/)) if (p.trim()) out.stops.push({ dayNo: no, time: '', title: p.trim(), note: '', transport: '', transport_note: '' });
  }
  const daysHave = new Set(out.stops.map(s => s.dayNo));
  for (const [no, l] of loose) {
    // 整天只有標題：把「淺草 → 上野」拆成行程
    if (!daysHave.has(no) && l.title) for (const p of l.title.split(/\s*(?:→|➡|、|[-–—])\s*/)) if (p) out.stops.push({ dayNo: no, time: '', title: p, note: '', transport: '', transport_note: '' });
  }
  const maxDay = Math.max(0, ...out.stops.map(s => s.dayNo || 0), ...loose.keys());
  if (out.start && maxDay && (!out.end || dayDiff(out.start, out.end) + 1 < maxDay)) out.end = shift(out.start, maxDay - 1);
  out.days = Math.max(maxDay, out.start && out.end ? dayDiff(out.start, out.end) + 1 : 0);
  out.dayTitles = Object.fromEntries([...loose].map(([k, v]) => [k, v.title]));
  out.stops = out.stops.filter(s => s.title).map((s, i) => {
    const { _wait, _loose, _period, ...r } = s;
    if (_period) r.note = [`（${_period}）`, r.note].filter(Boolean).join('');
    return { ...r, i, dayNo: r.dayNo };
  });
  // 同一天照原本的順序；沒有時間的跟在前一站後面
  out.stops = out.stops.map((s, i) => [s, i]).sort((a, b) => (a[0].dayNo ?? 999) - (b[0].dayNo ?? 999) || a[1] - b[1]).map(x => x[0]);
  out.notes = groupNotes(keepHeads(out.notes));
  out.packs = [...new Set(out.packs)].filter(Boolean);
  return out;
}

/* ---------- 小工具 ---------- */
function median(pairs) {
  const s = pairs.sort((a, b) => a[0] - b[0]);
  let half = s.reduce((n, p) => n + p[1], 0) / 2;
  for (const [v, n] of s) { half -= n; if (half <= 0) return v; }
  return 0;
}
const utc = d => Date.parse(d + 'T00:00:00Z');
export const dayDiff = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
export const shift = (d, n) => new Date(utc(d) + n * 864e5).toISOString().slice(0, 10);

// 「淺草寺：雷門拍照」→ 名稱＋備註；時間範圍、大約也寫進備註
function splitTitle(s, t = {}, split = true) {
  s = s.replace(/｜/g, '\n').trim();
  let title = s, note = '';
  if (split) {
    const nl = s.indexOf('\n');
    const m = s.match(/^(.{2,30}?)(?:\s*[:：]\s*|\s+[-–—]\s+|\s*[，,。]\s*)(.+)$/s);
    if (nl > 0) { title = s.slice(0, nl); note = s.slice(nl + 1); }
    else if (m && !/^(早餐|午餐|晚餐|宵夜|下午茶|住宿|入住|check-?in)$/i.test(m[1])) { title = m[1]; note = m[2]; }
  } else title = s.replace(/\n/g, ' ');
  if (title.length > 60) { note = [title, note].filter(Boolean).join('\n'); title = title.slice(0, 40) + '…'; }
  const range = t.end ? `${t.time}–${t.end}` : t.about ? `約 ${t.time}` : '';
  return { title: title.trim(), note: [range, note.trim()].filter(Boolean).join('\n') };
}
// 「⑪ 外白渡橋 → ⑫ 外灘」是兩個點，拆成兩站
function splitCircled(s) {
  const parts = s.title.split(/\s*(?:→|➡)\s*/);
  if (parts.length < 2 || !parts.every(p => /^[\u2460-\u2473]/.test(p))) return [s];
  return parts.map((p, i) => (i ? { title: p, transport: 'walk' } : { ...s, title: p }));
}
const splitPack = s => {
  const t = s.replace(BULLET_RE, '').trim();
  const m = t.match(/^([^:：]{1,8})[:：](.+)$/);
  const items = (m ? m[2] : t).split(/[、,，;；\n]|\s{2,}/).map(x => x.replace(new RegExp(`^[${BULLETS}]\\s*`), '').replace(/[。]$/, '').trim()).filter(Boolean);
  return items.every(x => x.length <= 20) ? items : [t];
};
function guessDestination(title) {
  const t = title.replace(new RegExp(DATE.source, 'g'), ' ').replace(/20\d{2}/g, ' ')
    .replace(/[0-9一二兩三四五六七八九十]+\s*[天日夜泊晚][0-9一二兩三四五六七八九十]*\s*[天日夜泊晚]?.*/, ' ')
    .replace(/(自由行|親子|家庭|蜜月|畢業|行程表|行程|旅行|旅遊|之旅|計畫|規劃|手冊|攻略|遊記|itinerary|trip|travel)/gi, ' ');
  return (t.split(/[\s–—\-~～|｜:：&＆、,，・·()（）【】]+/).find(x => x.length >= 2) || '').slice(0, 12);
}
// 底下沒有內容的標題：不丟掉，併到下一則（沒有下一則就併到上一則）
function keepHeads(notes) {
  const res = [];
  let carry = [];
  for (const n of notes) {
    if (n.used || n.pack) continue;
    if (!n.lines.some(x => x.trim())) { carry.push(n); continue; }
    if (carry.length) {
      const same = carry[0].day === n.day;
      if (same || !res.length) n.lines.unshift(...carry.map(c => `▍${c.head}`)); else res.at(-1).lines.push(...carry.map(c => `▍${c.head}`));
      carry = [];
    }
    res.push(n);
  }
  if (carry.length) { if (res.length) res.at(-1).lines.push(...carry.map(c => `▍${c.head}`)); else res.push({ ...carry[0], lines: carry.map(c => c.head) }); }
  return res;
}
// 行前類的各自一則；每天的細節併成一則，免得筆記太多張
function groupNotes(notes) {
  const text = n => n.lines.join('\n').replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n');
  const res = [], byDay = new Map();
  for (const n of notes) {
    if (!n.day || (NOTE_HEAD.test(n.head) && !TRAFFIC_HEAD.test(n.head))) { res.push({ title: n.title, body: text(n) }); continue; }
    const key = n.day + (TRAFFIC_HEAD.test(n.head) || findTransport(n.head) ? 't' : 'd');
    if (!byDay.has(key)) { const x = { title: `Day ${n.day}｜${key.endsWith('t') ? '🚇 交通說明' : '詳細資訊'}`, parts: [] }; byDay.set(key, x); res.push(x); }
    byDay.get(key).parts.push(`【${n.head}】\n${text(n)}`);
  }
  return res.map(n => (n.parts ? { title: n.title, body: n.parts.join('\n\n') } : n));
}

/* ================= 要拿什麼字去查地圖 ================= */
const NOT_PLACE = /^(過安檢|出(酒店|飯店|旅館|門)|起飛|降落|出關|入境|安檢|報到|離園|退房|出發|集合|解散|休息|自由活動|自由時間|早餐|午餐|晚餐|宵夜|下午茶|回家|睡覺|回酒店|回飯店|回旅館|返回飯店|返回酒店|用餐|購物|逛街|拍照)/;
const VERB = /^(抵達|到達|前往|出發去|參觀|走訪|漫步|散步|逛逛|逛|遊覽|入住|辦理入住|check-?in|到|去|回|往|在|搭乘|搭|坐)\s*[:：]?\s*/i;
const TAIL = /(上車|下車|集合|出發|轉乘?地鐵.*|轉乘?捷運.*|轉搭.*|開門|開園|入住|參拜|參觀|拍照|散步|吃早餐|吃午餐|吃晚餐|早餐|午餐|晚餐|用餐|排隊|check-?in)$/i;
const ADDR = /([\u4e00-\u9fff]{2,12}(?:路|街|大道|巷|弄|通|丁目))\s*(\d+(?:[-–]\d+)*)\s*(?:號|号|番|弄)?/;

// 回傳 { queries: [名稱…], addr }；queries 空的代表這一站沒有地點（例如「起飛」「離園」）
export function placeQueries(stop) {
  const strip = s => s.replace(CIRCLED, ' ').replace(/[（(][^（）()]*[）)]/g, ' ').replace(/[\u2600-\u27bf\u{1f300}-\u{1faff}\ufe0f]/gu, ' ').replace(/\s+/g, ' ').trim();
  const am = (stop.addr || stop.note || '').match(ADDR);
  const addr = stop.addr || (am ? am[1].replace(/^.*[到在於往是址]/, '') + am[2] + '號' : '');
  const qs = [];
  const add = s => {
    s = strip(s || '');
    if (NOT_PLACE.test(s)) return;
    for (let i = 0; i < 3; i++) s = s.replace(VERB, '').replace(TAIL, '').trim();
    s = s.replace(/^[：:，,、\-–—]+|[：:，,、\-–—]+$/g, '').trim();
    if (s.length >= 2 && !NOT_PLACE.test(s) && !/^(領|拿|寄|買|看|占|佔|等|排隊|叫車|退)/.test(s) && !/^[A-Z]{2}\s?\d{3,4}/.test(s) && !/^(酒店|飯店|旅館|民宿|機場|車站|市區|回家)$/.test(s) && !/^(磁浮|地鐵|捷運|火車|高鐵|新幹線|巴士|計程車)(列車)?$/.test(s) && !qs.includes(s)) qs.push(s);
  };
  const title = strip(stop.title);
  const meal = title.match(/^(?:早餐|午餐|晚餐|宵夜|下午茶|住宿|入住|check-?in)\s*[:：]\s*(.+)/i);
  if (meal) add(meal[1]);
  else {
    const legs = title.split(/\s*(?:→|➡|➜)\s*/);
    if (legs.length > 1) add(legs.at(-1));
    else {
      add(title.split(/[、，,；;]/)[0]);
      const at = title.match(/(\S*(?:站|機場|港|酒店|飯店|樂園|碼頭))/);
      if (at) add(at[1]);
    }
  }
  // 名稱看不出地點、但說明裡有寫到達的車站或機場（例如「磁浮列車」→ 到龍陽路站）
  if (!qs.length && stop.transport && !/起飛/.test(title)) {
    const m = (stop.note || '').match(/(?:抵達|直達|到達|到)\s*([\u4e00-\u9fffA-Za-z0-9 ]{1,12}?(?:站|機場|港|T\d))/);
    if (m) add(m[1]);
  }
  return { queries: qs, addr: addr && addr.length <= 60 ? addr : '' };
}
