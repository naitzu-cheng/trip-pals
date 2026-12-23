// 匯入行程時，一站一站自動找地圖位置
//   免費服務（Photon、Nominatim）→ 找不到或不確定時，有填 key 就再查高德／Google
//   結果要核對名稱和距離：有把握才直接用（ok），不確定的請使用者確認（check），都沒有就是 none
//
// 免費服務查太快會被暫時擋住，所以一次只查一個、間隔 1.2 秒、查過的記起來；被擋就休息一下再試。
import { nominatim, photon, gsiJapan, km, jpVariant, cleanQuery, parseCoords } from './geo.js';
import { inMainlandChina } from './china.js';
import { toSimplified } from './hant.js';
import { cacheGet, cacheSet } from './store.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 座標系：高德、以及 Google 地圖在中國大陸用的是 GCJ-02，和 GPS 差 300～600 公尺 ---------- */
export function gcjToWgs(p) {
  if (!inMainlandChina(p)) return p;
  const x = p.lng - 105, y = p.lat - 35, PI = Math.PI, s = Math.sin, r = Math.sqrt(Math.abs(x));
  const wave = v => (20 * s(6 * v * PI) + 20 * s(2 * v * PI)) * 2 / 3;
  let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * r + wave(x) +
    (20 * s(y * PI) + 40 * s(y / 3 * PI)) * 2 / 3 + (160 * s(y / 12 * PI) + 320 * s(y * PI / 30)) * 2 / 3;
  let dLng = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * r + wave(x) +
    (20 * s(x * PI) + 40 * s(x / 3 * PI)) * 2 / 3 + (150 * s(x / 12 * PI) + 300 * s(x / 30 * PI)) * 2 / 3;
  const rad = p.lat / 180 * PI, A = 6378245, EE = 0.00669342162296594323;
  const m = 1 - EE * s(rad) ** 2, q = Math.sqrt(m);
  dLat = dLat * 180 / (A * (1 - EE) / (m * q) * PI);
  dLng = dLng * 180 / (A / q * Math.cos(rad) * PI);
  return { ...p, lat: p.lat - dLat, lng: p.lng - dLng };
}

// 從高德／Google 貼過來的網址或經緯度 → { lat, lng }（GPS 座標）；看不懂回傳 null
export function parseMapPaste(text) {
  const s = decodeURIComponentSafe(text.trim());
  if (/surl\.amap\.com/.test(s)) throw new Error('高德的分享短網址無法直接讀取，請改貼經緯度，或用「📌 在地圖上點」');
  if (/maps\.app\.goo\.gl|goo\.gl\/maps/.test(s)) throw new Error('Google 的分享短網址無法直接讀取，請長按地點複製經緯度，或用「📌 在地圖上點」');
  const pt = (lng, lat) => (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: +lat, lng: +lng } : null);
  if (/amap\.com|gaode\.com/.test(s)) {
    const wgs = /coordinate=wgs84/i.test(s);
    let m = s.match(/[?&](?:position|lnglat|center|dest|to|location)=(-?\d+\.\d+),(-?\d+\.\d+)/i);
    let p = m && pt(m[1], m[2]);
    if (!p) { m = s.match(/[?&]p=[^,&]*,(-?\d+\.\d+),(-?\d+\.\d+)/) || s.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/); p = m && pt(m[2], m[1]); }
    return p ? (wgs ? p : gcjToWgs(p)) : null;
  }
  // 高德座標拾取器是「經度,緯度」：第一個數字大於 90 就一定是經度
  const m = s.match(/^(-?\d{2,3}\.\d+)\s*[,，\s]\s*(-?\d{1,2}(?:\.\d+)?)$/);
  if (m && Math.abs(m[1]) > 90) return gcjToWgs(pt(m[1], m[2]));
  const p = parseCoords(s);
  return p && gcjToWgs(p);
}
const decodeURIComponentSafe = s => { try { return decodeURIComponent(s); } catch { return s; } };

/* ---------- 高德／Google（選填 key，只存在這個瀏覽器） ---------- */
const KEYS = 'trippals.mapkeys';
export const getMapKeys = () => { try { return JSON.parse(localStorage.getItem(KEYS)) || {}; } catch { return {}; } };
export const setMapKeys = k => { try { localStorage.setItem(KEYS, JSON.stringify(k)); } catch { /* 存不了就算了 */ } };

async function amapPoi(q, key, city) {
  const p = new URLSearchParams({ key, keywords: q, offset: '6', output: 'JSON' });
  if (city) p.set('city', city);
  const j = await (await fetch(`https://restapi.amap.com/v3/place/text?${p}`)).json();
  if (j.status !== '1') throw new KeyError('高德', j.info);
  const str = v => (typeof v === 'string' ? v : '');
  return (j.pois || []).filter(x => str(x.location)).map(x => {
    const [lng, lat] = x.location.split(',').map(Number);
    return { name: x.name, address: [str(x.cityname), str(x.adname), str(x.address)].filter(Boolean).join(''), type: x.type, via: '高德', ...gcjToWgs({ lat, lng }) };
  });
}
async function googlePoi(q, key, near) {
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location' },
    body: JSON.stringify({ textQuery: q, languageCode: 'zh-TW', pageSize: 6,
      ...(near && { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50000 } } }) }),
  });
  const j = await r.json();
  if (!r.ok) throw new KeyError('Google', j.error?.message);
  return (j.places || []).map(x => ({ name: x.displayName?.text || q, address: x.formattedAddress || '', via: 'Google',
    ...gcjToWgs({ lat: x.location.latitude, lng: x.location.longitude }) }));
}
class KeyError extends Error {
  constructor(who, info) { super(`${who} key 無法使用：${info || '未知錯誤'}`); this.key = true; }
}

/* ---------- 名稱像不像、距離合不合理 ---------- */
const JP = { 駅: '站', 浅: '浅', 沢: '泽', 関: '关', 図: '图', 広: '广', 桜: '樱', 楽: '乐', 園: '园', 鉄: '铁', 黒: '黑', 竜: '龙', 仏: '佛', 渋: '涩', 円: '圆', 帯: '带', 県: '县', 歩: '步', 歳: '岁', 仮: '假', 処: '处', 薬: '药' };
export const norm = s => toSimplified(String(s || '').normalize('NFKC').toLowerCase()).replace(/./gu, c => JP[c] || c)
  .replace(/空港/g, '机场').replace(/['’‘"“”`·・.\s,，、&＆\-–—_()（）[\]【】]/g, '').replace(/[臺]/g, '台');
export function similarity(q, r) {
  let a = norm(q), b = norm(r.name);
  if (!a || !b) return 0;
  const station = /站$/.test(a);
  if (station && /railway|public_transport|station|subway|地铁站|交通设施/.test(r.type || '')) { a = a.replace(/站$/, ''); b = b.replace(/(地铁)?站$/, ''); }
  if (a === b) return 1;
  const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) >= 2) {
    if (b.includes(a)) return ratio >= 0.4 ? 0.92 : 0.8;
    // 搜「南京東路站」卻找到「南京東路」這條路：不能算對
    if (a.includes(b)) return station ? 0.6 : ratio >= 0.6 ? 0.82 : 0.6;
    if (a.length >= 3) { let i = 0; for (const c of b) if (c === a[i]) i++; if (i === a.length) return 0.8; }
  }
  const big = s => new Set([...s].map((c, i, v) => c + (v[i + 1] || '')).slice(0, -1));
  const x = big(a), y = big(b);
  const both = [...x].filter(g => y.has(g)).length;
  return x.size + y.size ? 0.75 * 2 * both / (x.size + y.size) : 0;
}

const OK = 0.77, MAYBE = 0.45;
function rank(q, list, center, prev, cap = 1) {
  return list.map(r => {
    const far = center ? km(center, r) : 0;
    let score = Math.min(cap, similarity(q, r)) - (far > 300 ? 0.35 : far > 80 ? 0.1 : 0);
    if (prev && far <= 80) score -= Math.min(0.04, km(prev, r) / 500); // 連鎖店：選離上一站近的
    return { ...r, score, far: Math.round(far) };
  }).sort((a, b) => b.score - a.score);
}

/* ---------- 慢慢查 ---------- */
const GAP = 1200;
const REST = [6000, 15000, 30000];

export class PlaceFinder {
  // center：旅程中心；city：目的地名稱；onRest(秒)：被擋住、休息中
  constructor({ center, city, onRest = () => {}, onKeyError = () => {} } = {}) {
    Object.assign(this, { center, city, onRest, onKeyError });
    this.last = 0;
    this.stopped = false;
    this.cool = { photon: 0, nominatim: 0 };
    this.bad = {};
  }
  stop() { this.stopped = true; }

  // 照順序問一個免費服務；失敗就讓它冷卻
  async _free(name, q) {
    const fn = { photon, nominatim, gsi: gsiJapan }[name];
    const c = this.center;
    const ck = `geo:${name}:${q}:${c ? c.lat.toFixed(1) + ',' + c.lng.toFixed(1) : ''}`;
    const hit = await cacheGet(ck);
    if (hit && hit.t > Date.now() - 30 * 864e5) return hit.v;
    if (this.cool[name] > Date.now()) return null;
    const wait = this.last + GAP - Date.now();
    if (wait > 0) await sleep(wait);
    if (this.stopped) return null;
    this.last = Date.now();
    try {
      const v = (await fn(q, c)).filter(r => r.name && Math.abs(r.lat) <= 90).map(({ name: n, address, lat, lng, type }) => ({ name: n, address, lat, lng, type }));
      this.cool[name] = 0;
      cacheSet(ck, { t: Date.now(), v });
      return v;
    } catch (e) {
      console.warn(name, e);
      this.cool[name] = Date.now() + 20000;
      return null;
    }
  }

  async _keyed(q, prev) {
    const k = getMapKeys(), cn = this.center && inMainlandChina(this.center);
    const out = [];
    const run = async (id, fn) => {
      if (!k[id] || this.bad[id]) return;
      try { out.push(...await fn()); } catch (e) { if (e.key) { this.bad[id] = true; this.onKeyError(e.message); } }
    };
    if (cn) await run('amap', () => amapPoi(toSimplified(q), k.amap, this.city && toSimplified(this.city)));
    if (!out.length) await run('google', () => googlePoi(q, k.google, prev || this.center));
    return out;
  }

  // 找一站。回傳 { status: ok|check|none|skip|busy, hit, cands }
  async find({ queries, addr }, prev = null) {
    if (!queries.length && !addr) return { status: 'skip', cands: [] };
    for (let tries = 0; ; tries++) {
      const r = await this._once(queries, addr, prev);
      if (r || this.stopped) return r || { status: 'busy', cands: [] };
      if (tries >= REST.length) return { status: 'busy', cands: [] };
      this.onRest(REST[tries] / 1000);
      await sleep(REST[tries]);
      this.onRest(0);
      this.cool = { photon: 0, nominatim: 0 };
    }
  }

  async _once(queries, addr, prev) {
    const cn = this.center && inMainlandChina(this.center);
    const jp = this.center && !cn && this.center.lng > 128 && this.center.lng < 154 && this.center.lat > 24 && this.center.lat < 46;
    let all = [], answered = false;
    const merge = (q, list, cap) => {
      all.push(...rank(q, list, this.center, prev, cap));
      all.sort((a, b) => b.score - a.score);
    };
    const done = () => all[0]?.score >= OK;

    // 每個名稱的幾種寫法
    const variants = [];
    const add = (q, as) => { q = cleanQuery(q); if (q.length >= 2 && !variants.some(v => v.q === q)) variants.push({ q, as }); };
    for (const q of queries) {
      if (cn) { add(toSimplified(q), q); if (/站$/.test(q)) add(toSimplified(q).replace(/站$/, ''), q); }
      if (jp) add(jpVariant(q), q);
      add(q, q);
      // 「大壺春生煎」→「大壺春」；「敘敘苑 晴空塔店」→「敘敘苑」
      const core = q.replace(/\s*\S{0,6}(總店|本店|分店|店)$/, '').replace(/(生煎|小籠包?|湯包|拉麵|咖啡廳?|餐廳|蛋糕|甜點|商店街)$/, '').trim();
      if (core.length >= 3 || (core.length === 2 && core !== q)) add(cn ? toSimplified(core) : core, core);
    }

    if (cn && getMapKeys().amap) for (const q of queries) {
      const l = await this._keyed(q, prev);
      if (l.length) { answered = true; merge(q, l); }
      if (done()) break;
    }
    if (!done()) for (const { q, as } of variants.slice(0, 5)) {
      if (this.stopped) return null;
      const a = await this._free('photon', q);
      if (a) { answered = true; merge(as, a); if (done()) break; }
      const b = await this._free('nominatim', q);
      if (b) { answered = true; merge(as, b); if (done()) break; }
      if (!a && !b && !answered) return null; // 兩個都被擋
    }
    if (!done() && !cn) for (const q of queries.slice(0, 1)) {
      const l = await this._keyed(q, prev);
      if (l.length) { answered = true; merge(q, l); }
    }
    // 名稱找不到，改用地址；免費圖資多半只有路名，所以一定要請使用者確認
    if (!done() && addr) {
      const keyed = await this._keyed(addr, prev);
      merge(addr, keyed, 0.7);
      if (!keyed.length) {
        const street = cn ? toSimplified(addr).replace(/\d+(?:[-–]\d+)*号?.*$/, '') : addr;
        const l = (jp && await this._free('gsi', addr)) || await this._free('photon', street) || [];
        merge(street, l.map(r => ({ ...r, rough: true })), 0.55);
      }
    }
    const cands = [];
    for (const r of all) if (!cands.some(o => km(o, r) < 0.15 && norm(o.name) === norm(r.name))) cands.push(r);
    const top = cands[0];
    return { status: top?.score >= OK ? 'ok' : top?.score >= MAYBE ? 'check' : 'none', hit: top?.score >= MAYBE ? top : null, cands: cands.slice(0, 6) };
  }
}
