// 📄 匯入行程 PDF：選檔 → 讀取 → 核對（邊核對邊自動找地點）→ 存進旅程
import { useState, useEffect, useRef } from 'preact/hooks';
import { html, Sheet, Field, toast, errMsg, fmtDate } from '../ui.js';
import { uid } from '../store.js';
import { readPdf, parseItinerary, placeQueries, shift, dayDiff } from '../pdf-import.js';
import { PlaceFinder, parseMapPaste, getMapKeys, setMapKeys } from '../placefind.js';
import { searchPlaces, amapSearch, googleMapsSearch } from '../geo.js';
import { inMainlandChina } from '../china.js';
import { TRANSPORT_MODES, transportOf } from '../consts.js';
import { STYLE } from '../map.js';
import { PlaceSearch } from './itinerary.js';

const STATUS = {
  wait: ['⏳', '排隊中'], ok: ['📍', ''], check: ['⚠️', '請確認'], none: ['❓', '找不到'], busy: ['💤', '還沒查到'], skip: ['➖', '不需要地點'],
};

// trip 有給：加進這趟旅程；沒給：建立新旅程
export function ImportPdf({ app, trip = null, onClose, onDone }) {
  const { store } = app;
  const [load, setLoad] = useState(null);     // { p, msg }
  const [data, setData] = useState(null);     // { stops, notes, packs, raw, scanned, pdfStart }
  const [f, setF] = useState(null);           // 旅程欄位
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(null);     // 展開編輯的行程 id
  const [rest, setRest] = useState(0);
  const [finding, setFinding] = useState(false);
  const [saving, setSaving] = useState(null);
  const [center, setCenter] = useState(trip?.center || null);
  const [dayPlace, setDayPlace] = useState({}); // 每天標題的地點，例如 Day 2「上海迪士尼」
  const fileRef = useRef();
  const finder = useRef(null);
  const stopsRef = useRef([]);
  const existing = useRef({ stops: [], notes: [] });
  const newTripId = useRef(trip?.id || uid());

  useEffect(() => () => finder.current?.stop(), []);

  // stopsRef 永遠是最新的：找地點是一個一個慢慢跑，不能用舊畫面的資料
  const setStops = fn => {
    const stops = fn(stopsRef.current);
    stopsRef.current = stops;
    setData(d => ({ ...d, stops }));
  };
  const patch = (id, p) => setStops(list => list.map(s => (s.id === id ? { ...s, ...p } : s)));

  const onFile = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setLoad({ p: 0, msg: '準備中…' });
    try {
      const { lines, scanned } = await readPdf(file, (p, msg) => setLoad({ p, msg }));
      if (!lines.length) throw new Error('這份 PDF 裡讀不到文字');
      const r = parseItinerary(lines);
      if (trip) {
        const [s, n] = await Promise.all([store.list('itinerary', { trip_id: trip.id }), store.list('notes', { trip_id: trip.id, user_id: store.userId })]);
        existing.current = { stops: s, notes: n };
      }
      // PDF 的日期落在旅程期間內就用 PDF 的，否則照旅程的第一天排
      const inTrip = trip?.start_date && r.start && r.start >= trip.start_date && r.start <= (trip.end_date || trip.start_date);
      const start = trip?.start_date && !inTrip ? trip.start_date : r.start || '';
      const form = {
        name: trip?.name || r.title || file.name.replace(/\.pdf$/i, ''),
        destination: trip?.destination || r.destination || '', start,
      };
      const dup = s => existing.current.stops.some(x => x.title === s.title && (x.time || '') === s.time && x.day === (start && s.dayNo ? shift(start, s.dayNo - 1) : null));
      const stops = r.stops.map(s => { const d = dup(s); return { ...s, id: uid(), on: !d, dup: d, status: 'wait', cands: [], hit: null, ...placeQueries(s) }; });
      const dupNote = n => existing.current.notes.some(x => x.title === n.title && (x.body || '') === (n.body || ''));
      stopsRef.current = stops;
      setData({
        stops,
        notes: r.notes.map(n => ({ ...n, id: uid(), on: !dupNote(n) })),
        packs: r.packs.map(t => ({ id: uid(), title: t, on: !existing.current.notes.some(x => x.kind === 'pack' && x.title === t) })),
        raw: lines.map(l => l.text).join('\n'), scanned, pdfStart: r.start, days: r.days, dayTitles: r.dayTitles || {},
      });
      setF(form);
      setLoad(null);
      startFinding(form, r.dayTitles || {});
    } catch (err) { errMsg(err); setLoad(null); }
  };

  /* ---------- 自動找地點 ---------- */
  const startFinding = async (form = f, titles = data?.dayTitles || {}) => {
    finder.current?.stop();
    setFinding(true);
    let c = trip?.center || null;
    if (!c && form.destination) {
      try { const [hit] = await searchPlaces(form.destination); if (hit) c = { lat: hit.lat, lng: hit.lng }; } catch { /* 之後用找到的地點推算 */ }
    }
    setCenter(c);
    const fd = new PlaceFinder({ center: c, city: form.destination, onRest: setRest, onKeyError: m => toast('⚠️ ' + m, 5000) });
    finder.current = fd;
    for (const { id } of stopsRef.current) {
      if (fd.stopped) return;
      const list = stopsRef.current, i = list.findIndex(s => s.id === id), s = list[i];
      if (!s || !['wait', 'busy', 'none'].includes(s.status)) continue;
      const prev = list.slice(0, i).reverse().find(x => x.dayNo === s.dayNo && x.status === 'ok' && x.hit && !(x.hit.far > 80));
      // 同一趟裡同樣的名稱只查一次
      const same = list.find(x => x.id !== id && x.status === 'ok' && x.queries[0] && x.queries[0] === s.queries[0]);
      const r = same ? { status: 'ok', hit: same.hit, cands: same.cands } : await fd.find(s, prev?.hit);
      if (fd.stopped) return;
      // 查詢期間使用者可能已經自己選好了
      const now = stopsRef.current.find(x => x.id === id);
      if (now && ['wait', 'busy', 'none'].includes(now.status)) patch(id, r);
      if (r.status === 'busy') { toast('地圖搜尋服務現在很忙，等一下再按「重試」', 5000); break; }
      await new Promise(r => setTimeout(r));
    }
    // 園區裡的設施、表演地圖上通常查不到：找出那一天標題的地點，讓使用者一次放好
    for (const [no, title] of Object.entries(titles)) {
      if (fd.stopped) return;
      if (!title || /→|➡|、/.test(title) || !stopsRef.current.some(s => s.dayNo === +no && s.status === 'none')) continue;
      const r = await fd.find(placeQueries({ title }));
      if (r.hit && !(r.hit.far > 80)) setDayPlace(d => ({ ...d, [no]: r.hit }));
    }
    if (finder.current === fd) { setFinding(false); setRest(0); }
  };
  const retry = () => { setStops(l => l.map(s => (['none', 'busy'].includes(s.status) ? { ...s, status: 'wait' } : s))); setTimeout(() => startFinding(), 0); };

  /* ---------- 存檔 ---------- */
  const save = async () => {
    const stops = data.stops.filter(s => s.on && s.title.trim());
    if (!f.name.trim()) return toast('請輸入旅程名稱');
    if (!f.start && stops.some(s => s.dayNo)) return toast('請先填第一天的日期');
    finder.current?.stop();
    setFinding(false);
    const notes = data.notes.filter(n => n.on), packs = data.packs.filter(p => p.on);
    const total = stops.length + notes.length + packs.length + 1;
    let n = 0;
    const step = () => setSaving({ n: ++n, total });
    setSaving({ n: 0, total });
    try {
      const pinned = s => s.status === 'ok' && s.hit;
      const lastNo = Math.max(1, data.days || 1, ...stops.map(s => s.dayNo || 1));
      const lastDay = f.start ? shift(f.start, lastNo - 1) : null;
      let t = trip;
      if (!trip) {
        const near = stops.filter(pinned).map(s => s.hit).find(h => !(h.far > 80));
        t = await store.put('trips', {
          id: newTripId.current, name: f.name.trim(), destination: f.destination.trim(), start_date: f.start || null, end_date: lastDay,
          emoji: '🧳', color: '#a5d8ff', center: center || (near ? { lat: near.lat, lng: near.lng } : null),
        });
      } else {
        // 旅程還沒填日期，或 PDF 的天數比較多：把日期補齊，行程才會照天排好
        const p = {};
        if (f.start && !trip.start_date) p.start_date = f.start;
        if (lastDay && stops.length && (!trip.end_date || trip.end_date < lastDay)) p.end_date = lastDay;
        if (!trip.center && center) p.center = center;
        if (Object.keys(p).length) t = await store.put('trips', { ...trip, ...p });
      }
      step();
      const pos = {};
      for (const s of stops) {
        const day = s.dayNo && f.start ? shift(f.start, s.dayNo - 1) : null;
        pos[day] ??= Math.max(0, ...existing.current.stops.filter(x => x.day === day).map(x => x.position || 0));
        pos[day] += 1000;
        await store.put('itinerary', {
          id: s.id, trip_id: t.id, day, time: s.time || '', title: s.title.trim(), note: s.note || '', position: pos[day],
          transport: s.transport || null, transport_note: s.transport_note?.trim() || null,
          ...(pinned(s) ? { lat: s.hit.lat, lng: s.hit.lng, address: s.hit.address || s.hit.name || '' } : { lat: null, lng: null, address: s.addr || '' }),
        });
        step();
      }
      for (const x of notes) { await store.put('notes', { id: x.id, trip_id: t.id, kind: 'memo', title: x.title, body: x.body, images: [] }); step(); }
      for (const x of packs) { await store.put('notes', { id: x.id, trip_id: t.id, kind: 'pack', title: x.title, checked: false, images: [] }); step(); }
      toast(`🎉 已匯入 ${stops.length} 個行程、${notes.length} 則筆記${packs.length ? `、${packs.length} 項攜帶物品` : ''}`, 4000);
      onDone(t);
    } catch (e) {
      // 每一筆的 id 都固定，再按一次不會重複
      errMsg(e);
      toast('匯入到一半中斷了，再按一次「匯入」會接著做，不會重複', 5000);
    }
    setSaving(null);
  };
  const close = () => {
    if (saving) return;
    if (data && !window.confirm('還沒匯入，確定要關閉嗎？')) return;
    finder.current?.stop();
    onClose();
  };

  /* ---------- 畫面：選檔 ---------- */
  if (!data) return html`
    <${Sheet} title=${trip ? '📄 匯入 PDF 到這趟旅程' : '📄 用 PDF 建立旅程'} onClose=${() => !load && onClose()}>
      <div class="form">
        <p class="muted small-text">旅行社的行程表、自己排的行程文件都可以。會自動拆成每天的行程和交通，行前注意事項放進筆記，再幫你找地圖位置。存進去之前可以先檢查。</p>
        <button class="btn primary block" disabled=${!!load} onClick=${() => fileRef.current.click()}>
          ${load ? `${load.msg} ${Math.round(load.p * 100)}%` : '選擇 PDF'}</button>
        <input ref=${fileRef} type="file" accept="application/pdf,.pdf" hidden onChange=${onFile} />
        ${load && html`<div class="scan-bar"><i style=${{ width: Math.round(load.p * 100) + '%' }}></i></div>`}
        <div class="hint">🔒 PDF 只在這個裝置上讀取，不會上傳。找地圖位置時，只會送出地點名稱和地址。</div>
        <${KeyBox} />
      </div>
    </${Sheet}>`;

  /* ---------- 畫面：核對 ---------- */
  const on = data.stops.filter(s => s.on);
  const cnt = k => on.filter(s => (k === 'none' ? ['none', 'busy'].includes(s.status) : s.status === k)).length;
  const waiting = cnt('wait'), nCheck = cnt('check'), nNone = cnt('none');
  const show = data.stops.filter(s => filter === 'all' || (s.on && (filter === 'none' ? ['none', 'busy'].includes(s.status) : s.status === filter)));
  const dayNos = [...new Set(show.map(s => s.dayNo))];
  const shiftNote = trip?.start_date && data.pdfStart && f.start === trip.start_date && data.pdfStart !== f.start;
  const total = on.length + data.notes.filter(n => n.on).length + data.packs.filter(p => p.on).length;

  return html`
    <${Sheet} title="📄 核對匯入內容" onClose=${close} full>
      <div class="form import-pdf">
        ${!trip && html`
          <${Field} label="旅程名稱"><input class="input" value=${f.name} onInput=${e => setF({ ...f, name: e.target.value })} /></${Field}>
          <div class="row gap">
            <${Field} label="目的地"><input class="input" value=${f.destination} placeholder="例：上海"
              onInput=${e => setF({ ...f, destination: e.target.value })}
              onChange=${e => { const form = { ...f, destination: e.target.value }; setStops(l => l.map(s => (['ok', 'check', 'none', 'busy'].includes(s.status) && !s.manual ? { ...s, status: 'wait', hit: null } : s))); startFinding(form); }} /></${Field}>
            <${Field} label="第一天"><input class="input" type="date" value=${f.start} onInput=${e => setF({ ...f, start: e.target.value })} /></${Field}>
          </div>`}
        ${trip && !trip.start_date && html`<${Field} label="第一天是哪一天"><input class="input" type="date" value=${f.start} onInput=${e => setF({ ...f, start: e.target.value })} /></${Field}>`}
        ${shiftNote && html`<div class="hint">📅 PDF 寫的第一天是 ${fmtDate(data.pdfStart)}，和這趟旅程不同，已改成從旅程的第一天 ${fmtDate(f.start)} 開始排。</div>`}
        ${data.scanned > 0 && html`<div class="hint">🔍 有 ${data.scanned} 頁是圖片，用文字辨識讀的，錯字會比較多，請仔細核對。</div>`}
        ${data.stops.some(s => s.dup) && html`<div class="hint">🔁 有 ${data.stops.filter(s => s.dup).length} 個行程這趟旅程已經有了，先幫你取消勾選。</div>`}

        <div class="imp-progress">
          ${finding ? html`<b>${rest ? `💤 搜尋服務忙碌，${rest} 秒後繼續` : `🔎 找地點中，還剩 ${waiting} 個`}</b><small class="muted">可以先往下核對，不用等</small>`
          : html`<b>${nCheck + nNone ? '地點查完了，下面幾個需要你看一下' : '✅ 地點都查完了'}</b>
              ${nNone + waiting > 0 && html`<button class="btn ghost sm" onClick=${retry}>🔁 重試</button>`}`}
        </div>
        <div class="chips wrap tight">
          ${[['all', `全部 ${data.stops.length}`], ['ok', `📍 已找到 ${cnt('ok')}`], ['check', `⚠️ 請確認 ${nCheck}`], ['none', `❓ 找不到 ${nNone}`], ['skip', `➖ 不需要 ${cnt('skip')}`]]
            .map(([k, l]) => html`<button class=${'chip' + (filter === k ? ' on' : '')} onClick=${() => setFilter(k)}>${l}</button>`)}
        </div>

        ${!data.stops.length && html`<div class="hint">沒有認出每天的行程，內容都放在下面的筆記裡了。行程有寫「Day 1」或日期、時間的 PDF 比較容易辨識。</div>`}
        ${data.stops.length > 0 && !show.length && html`<div class="muted pad">這一類沒有行程</div>`}
        ${dayNos.map(no => html`
          <section class="imp-day" key=${'d' + no}>
            <h3>${no ? `Day ${no}` : '未排日期'} <small class="muted">${no && f.start ? fmtDate(shift(f.start, no - 1)) : ''}</small></h3>
            ${dayPlace[no] && on.some(s => s.dayNo === no && s.status === 'none') && html`<div class="hint row gap imp-line">
              <span class="grow">❓ 這天有 ${on.filter(s => s.dayNo === no && s.status === 'none').length} 個找不到，都先放在「${dayPlace[no].name}」？</span>
              <button class="btn ghost sm" onClick=${() => setStops(l => l.map(s => (s.dayNo === no && s.on && s.status === 'none' ? { ...s, status: 'ok', hit: dayPlace[no], manual: true } : s)))}>放這裡</button></div>`}
            ${show.filter(s => s.dayNo === no).map(s => html`<${StopRow} key=${s.id} s=${s} center=${center} days=${Math.max(data.days, ...data.stops.map(x => x.dayNo || 0))}
              prev=${prevPinned(data.stops, s)} open=${open === s.id} onToggle=${() => setOpen(open === s.id ? null : s.id)} patch=${p => patch(s.id, p)} />`)}
          </section>`)}

        ${filter === 'all' && data.notes.length > 0 && html`
          <section class="imp-day"><h3>📝 筆記 <small class="muted">放進「筆記 → 備忘」</small></h3>
            ${data.notes.map(n => html`<${NoteRow} key=${n.id} n=${n} patch=${p => setData(d => ({ ...d, notes: d.notes.map(x => (x.id === n.id ? { ...x, ...p } : x)) }))} />`)}
          </section>`}
        ${filter === 'all' && data.packs.length > 0 && html`
          <section class="imp-day"><h3>🎒 攜帶清單 <small class="muted">點一下可取消</small></h3>
            <div class="chips wrap tight">${data.packs.map(p => html`<button class=${'chip' + (p.on ? ' on' : '')}
              onClick=${() => setData(d => ({ ...d, packs: d.packs.map(x => (x.id === p.id ? { ...x, on: !x.on } : x)) }))}>${p.on ? '✓ ' : ''}${p.title}</button>`)}</div>
          </section>`}
        ${filter === 'all' && html`<details class="imp-raw"><summary>看 PDF 原文（核對有沒有漏）</summary><pre>${data.raw}</pre></details>
          <${KeyBox} onSaved=${retry} />`}

        <div class="sheet-actions">
          ${nCheck + nNone + waiting > 0 && html`<div class="muted small-text">還有 ${nCheck + nNone + waiting} 個地點沒確認，會先匯入行程、不放地圖圖釘，之後可以再補。</div>`}
          <button class="btn primary block" disabled=${!!saving || !total} onClick=${save}>
            ${saving ? `匯入中 ${saving.n} / ${saving.total}` : `匯入 ${on.length} 個行程、${data.notes.filter(n => n.on).length} 則筆記`}</button>
        </div>
      </div>
    </${Sheet}>`;
}

const prevPinned = (stops, s) => stops.slice(0, stops.indexOf(s)).reverse().find(x => x.dayNo === s.dayNo && x.status === 'ok' && x.hit)?.hit || null;

function StopRow({ s, center, prev, days, open, onToggle, patch }) {
  const [icon, label] = STATUS[s.status];
  const t = transportOf(s.transport);
  return html`
    <div class=${'imp-stop ' + s.status + (s.on ? '' : ' off')}>
      <div class="row gap imp-line">
        <input type="checkbox" checked=${s.on} aria-label="要匯入" onChange=${e => patch({ on: e.target.checked })} />
        <button class="imp-main" onClick=${onToggle} aria-expanded=${open}>
          <span class="imp-title"><b class="imp-time">${s.time}</b> ${s.title}</span>
          ${(t || s.transport_note) && html`<small>${t ? `${t[1]} ` : '🧭 '}${s.transport_note || t[2]}</small>`}
          <small class="imp-place">${icon} ${s.status === 'ok' ? s.hit.name : label}${s.status === 'check' ? `：${s.hit.name}${s.hit.rough ? '（只查到路名）' : ''}${s.hit.far > 80 ? `（離目的地 ${s.hit.far} 公里）` : ''}` : ''}</small>
        </button>
        ${s.status === 'check' && html`<button class="btn ghost sm" onClick=${() => patch({ status: 'ok', manual: true })}>✓ 對</button>`}
      </div>
      ${open && html`<${StopEdit} s=${s} center=${center} prev=${prev} days=${days} patch=${patch} />`}
    </div>`;
}

function StopEdit({ s, center, prev, days, patch }) {
  const [paste, setPaste] = useState('');
  const [picking, setPicking] = useState(false);
  const near = center || prev;
  const cn = near && inMainlandChina(near);
  const q = s.queries[0] || s.addr || s.title.replace(/[\u2460-\u2473]/g, '').trim();
  const use = hit => { patch({ hit, status: 'ok', manual: true }); setPicking(false); setPaste(''); };
  const usePaste = () => {
    try {
      const p = parseMapPaste(paste);
      if (!p) return toast('看不懂這個內容，請貼經緯度，例如 31.2360, 121.4770');
      use({ ...p, name: s.title, address: s.addr || '' });
    } catch (e) { toast('⚠️ ' + e.message, 5000); }
  };
  return html`
    <div class="imp-edit">
      <div class="row gap">
        <${Field} label="時間"><input class="input" type="time" value=${s.time} onInput=${e => patch({ time: e.target.value })} /></${Field}>
        <${Field} label="哪一天"><select class="input" value=${s.dayNo || ''} onChange=${e => patch({ dayNo: +e.target.value || null })}>
          <option value="">未排日期</option>${Array.from({ length: days }, (_, i) => html`<option value=${i + 1}>Day ${i + 1}</option>`)}</select></${Field}>
      </div>
      <${Field} label="行程"><input class="input" value=${s.title} onInput=${e => patch({ title: e.target.value })} /></${Field}>
      <${Field} label="交通方式（怎麼到這裡）">
        <div class="chips wrap tight">${TRANSPORT_MODES.map(([k, i, l]) => html`<button type="button" class=${'chip' + (s.transport === k ? ' on' : '')}
          onClick=${() => patch({ transport: s.transport === k ? '' : k })}>${i} ${l}</button>`)}</div>
        <input class="input" style="margin-top:8px" value=${s.transport_note} placeholder="例：地鐵 2 號線 約 30 分" onInput=${e => patch({ transport_note: e.target.value })} />
      </${Field}>
      <${Field} label="備註"><textarea class="input" rows="3" value=${s.note} onInput=${e => patch({ note: e.target.value })}></textarea></${Field}>

      <div class="imp-loc">
        <div class="editor-label">地圖位置</div>
        ${s.status === 'ok' && html`<div class="picked"><span>📍 ${s.hit.name}${s.hit.address ? html`<br /><small>${s.hit.address}</small>` : ''}</span>
          <button type="button" class="icon-btn" title="清除" onClick=${() => patch({ status: 'skip', hit: null, manual: true })}>✕</button></div>`}
        ${s.status !== 'ok' && s.cands.length > 0 && html`<div class="mini-results">${s.cands.map(r => html`<button type="button" class="result" onClick=${() => use(r)}>
          <b>${r.name}${r.via ? ` · ${r.via}` : ''}</b><small>${r.far > 80 ? `離目的地 ${r.far} 公里 · ` : ''}${r.address}</small></button>`)}</div>`}
        <${PlaceSearch} near=${near} fallback=${q} onPick=${r => use(r)} />
        <div class="row gap wrap">
          <a class="btn ghost sm" href=${amapSearch(q, near)} target="_blank" rel="noopener">${cn ? '🔎 ' : ''}高德找 ↗</a>
          <a class="btn ghost sm" href=${googleMapsSearch(q)} target="_blank" rel="noopener">${cn ? '' : '🔎 '}Google 找 ↗</a>
          <button type="button" class="btn ghost sm" onClick=${() => setPicking(true)}>📌 在地圖上點</button>
          ${prev && html`<button type="button" class="btn ghost sm" onClick=${() => use(prev)}>↑ 和上一站同地點</button>`}
        </div>
        <div class="row gap">
          <input class="input grow" value=${paste} placeholder="貼上高德／Google 的經緯度或網址" onInput=${e => setPaste(e.target.value)} />
          <button type="button" class="btn ghost" disabled=${!paste.trim()} onClick=${usePaste}>放圖釘</button>
        </div>
        <a class="small-text" href="https://lbs.amap.com/tools/picker" target="_blank" rel="noopener">高德座標拾取器 ↗（電腦上查，點地點就能複製經緯度）</a>
      </div>
      ${picking && html`<${MapPicker} near=${s.hit || prev || center} title=${s.title} onPick=${p => use({ ...p, name: s.title, address: s.addr || '' })} onClose=${() => setPicking(false)} />`}
    </div>`;
}

// 📌 在地圖上點位置
function MapPicker({ near, title, onPick, onClose }) {
  const host = useRef();
  const [p, setP] = useState(null);
  useEffect(() => {
    const m = new maplibregl.Map({ container: host.current, style: STYLE, center: near ? [near.lng, near.lat] : [121.5654, 25.033], zoom: near ? 15 : 10, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    let mk = null;
    m.on('click', e => {
      mk ??= new maplibregl.Marker({ color: '#e5564b' }).setLngLat(e.lngLat).addTo(m);
      mk.setLngLat(e.lngLat);
      setP({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });
    return () => m.remove();
  }, []);
  return html`
    <div class="map-picker">
      <div class="map-picker-head"><b>📌 點「${title}」的位置</b><button type="button" class="icon-btn" onClick=${onClose} aria-label="關閉">✕</button></div>
      <div class="map-picker-map" ref=${host}></div>
      <button type="button" class="btn primary block" disabled=${!p} onClick=${() => onPick(p)}>${p ? '就是這裡' : '先在地圖上點一下'}</button>
    </div>`;
}

function NoteRow({ n, patch }) {
  const [open, setOpen] = useState(false);
  return html`
    <div class=${'imp-stop' + (n.on ? '' : ' off')}>
      <div class="row gap imp-line">
        <input type="checkbox" checked=${n.on} aria-label="要匯入" onChange=${e => patch({ on: e.target.checked })} />
        <button class="imp-main" onClick=${() => setOpen(!open)} aria-expanded=${open}>
          <span class="imp-title">${n.title}</span>${!open && html`<small class="imp-clip">${n.body}</small>`}</button>
      </div>
      ${open && html`<div class="imp-edit">
        <input class="input" value=${n.title} onInput=${e => patch({ title: e.target.value })} />
        <textarea class="input" rows="10" value=${n.body} onInput=${e => patch({ body: e.target.value })}></textarea>
      </div>`}
    </div>`;
}

// 選填：自己的高德／Google key，讓找不到的地點也能自動查
function KeyBox({ onSaved }) {
  const [k, setK] = useState(getMapKeys);
  const save = () => {
    const next = { amap: (k.amap || '').trim(), google: (k.google || '').trim() };
    setMapKeys(next);
    toast(next.amap || next.google ? '🔑 已儲存，會自動查高德／Google' : '已清除 key');
    onSaved?.();
  };
  return html`
    <details class="imp-raw"><summary>🔑 自動查高德／Google（選填）</summary>
      <div class="form">
        <p class="muted small-text">沒有 key 也能用，找不到的地點再手動查。填了之後，免費地圖找不到的會自動去高德（大陸）或 Google 查。key 只存在這個瀏覽器，不會同步。</p>
        <${Field} label="高德「Web服務」key"><input class="input" autocomplete="off" value=${k.amap || ''} onInput=${e => setK({ ...k, amap: e.target.value })} /></${Field}>
        <${Field} label="Google Places API (New) key"><input class="input" autocomplete="off" value=${k.google || ''} onInput=${e => setK({ ...k, google: e.target.value })} /></${Field}>
        <button type="button" class="btn ghost" onClick=${save}>儲存 key</button>
      </div>
    </details>`;
}
