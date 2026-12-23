import { useState, useEffect } from 'preact/hooks';
import { html, Sheet, Field, Empty, toast, errMsg, fmtDate, daysBetween, confirmBox } from '../ui.js';
import { searchPlaces, googleMapsSearch, mapsDirections } from '../geo.js';
import { inMainlandChina } from '../china.js';
import { TRANSPORT_MODES, transportOf } from '../consts.js';
import { dailyWeather, weatherIcon } from '../weather.js';
import { itineraryText, itineraryImage, shareOrDownload } from '../export.js';
import { groupStops, stopLabel, saveOrder } from '../itin.js';
import { ImportPdf } from './import-pdf.js';

export function ItineraryView({ app, onOpenBooking }) {
  const { store, trip } = app;
  const [items, setItems] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [wx, setWx] = useState({});
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [edit, setEdit] = useState(null);
  const [sorting, setSorting] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    store.list('itinerary', { trip_id: trip.id }).then(setItems).catch(errMsg);
    store.list('bookings', { trip_id: trip.id }).then(setBookings).catch(() => {});
  }, [trip.id, app.version]);

  // 每天的天氣：用那天第一個有座標的行程，沒有就用旅程目的地
  useEffect(() => {
    if (!items) return;
    const pts = daysBetween(trip.start_date, trip.end_date).map(day => {
      const p = items.find(s => s.day === day && s.lat != null) || trip.center;
      return p ? { day, lat: p.lat, lng: p.lng } : null;
    }).filter(Boolean);
    let alive = true;
    dailyWeather(pts).then(w => alive && setWx(w)).catch(() => {});
    return () => { alive = false; };
  }, [items, trip.center?.lat, trip.start_date, trip.end_date]);

  if (!items) return html`<div class="loading">載入中…</div>`;
  const days = daysBetween(trip.start_date, trip.end_date);
  const groups = groupStops(items, trip);

  const reorder = async (list, from, to) => {
    if (to < 0 || to >= list.length || busy) return;
    const next = [...list];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    setBusy(true);
    try { await saveOrder(store, next); app.bump(); } catch (e) { errMsg(e); }
    setBusy(false);
  };
  const sortByTime = async list => {
    const next = [...list].sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    setBusy(true);
    try { await saveOrder(store, next); app.bump(); toast('⏰ 已依時間排序'); } catch (e) { errMsg(e); }
    setBusy(false);
  };

  return html`
    <div class="page">
      <div class="page-head">
        <h2>🗓️ 行程</h2>
        <div class="row gap">
          ${items.length > 1 && html`<button class=${'btn sm ' + (sorting ? 'primary' : 'ghost')} onClick=${() => setSorting(!sorting)}>
            ${sorting ? '✓ 完成' : '↕️ 排序'}</button>`}
          ${!sorting && items.length > 0 && html`<button class="btn ghost sm" onClick=${() => setExporting(true)}>📤 分享</button>`}
          ${!sorting && html`<button class="btn ghost sm" onClick=${() => setImporting(true)}>📄 匯入</button>`}
          ${!sorting && html`<button class="btn primary sm" onClick=${() => setEdit({ day: days[0] || null })}>＋ 新增</button>`}
        </div>
      </div>
      ${store.mode === 'cloud' && html`<div class="hint">👥 行程會與同行人共享，大家都能一起編輯</div>`}
      ${sorting && html`<div class="hint">用 ▲▼ 調整順序，地圖上的編號會一起更新。要換到別天，點「完成」後點該行程修改日期。</div>`}
      ${!items.length && html`<${Empty} icon="🗓️" text="還沒有行程。可以在這裡新增，或在地圖上搜尋地點後「加入行程」。已經有行程 PDF 的話，按「📄 匯入」就能整份帶進來。" />`}
      ${groups.map(g => html`
        <section class="day" key=${g.day || 'none'}>
          <div class="day-head">
            <span class="day-no" style=${{ background: g.color }}>${g.day ? `Day ${g.dayNo ?? '+'}` : '未排日期'}</span>
            <span class="muted">${g.day ? fmtDate(g.day) : ''}</span>
            ${wx[g.day] && html`<span class="wx" title=${weatherIcon(wx[g.day].code).label}>
              ${weatherIcon(wx[g.day].code).icon} ${Math.round(wx[g.day].min)}–${Math.round(wx[g.day].max)}°
              ${wx[g.day].rain != null && html`<small>☔${wx[g.day].rain}%</small>`}</span>`}
            ${sorting ? g.items.length > 1 && html`<button class="btn ghost sm push" disabled=${busy} onClick=${() => sortByTime(g.items)}>⏰ 依時間</button>`
            : html`<button class="icon-btn push" onClick=${() => setEdit({ day: g.day })}>＋</button>`}
          </div>
          ${!g.items.length && html`<div class="muted pad">（空）</div>`}
          <div class="timeline">
            ${g.items.map((it, i) => html`
              ${(it.transport || it.transport_note) && html`<${TransportLeg} key=${'t' + it.id} item=${it} prev=${g.items[i - 1]} />`}
              <div class="tl-item" key=${it.id} onClick=${() => !sorting && setEdit(it)}>
                <div class="tl-time">${it.time || ''}</div>
                <div class="tl-dot" style=${{ background: g.color, boxShadow: `0 0 0 2px ${g.color}` }}>
                  ${it.lat != null && html`<span>${stopLabel(g, i)}</span>`}
                </div>
                <div class="tl-body">
                  <div class="tl-title">${it.title}</div>
                  ${bookings.filter(b => b.itinerary_id === it.id).map(b => html`<button class="tl-ticket" key=${b.id}
                    onClick=${e => { e.stopPropagation(); onOpenBooking?.(b.id); }}>🎫 ${b.title}${b.ref_code ? ` · ${b.ref_code}` : ''}</button>`)}
                  ${it.address && html`<div class="tl-addr">${it.address}</div>`}
                  ${it.note && html`<div class="tl-note">${it.note}</div>`}
                </div>
                ${sorting ? html`
                  <div class="move-btns">
                    <button class="icon-btn" disabled=${busy || i === 0} onClick=${() => reorder(g.items, i, i - 1)}>▲</button>
                    <button class="icon-btn" disabled=${busy || i === g.items.length - 1} onClick=${() => reorder(g.items, i, i + 1)}>▼</button>
                  </div>`
                : it.lat != null && html`<button class="icon-btn" title="在地圖上看"
                    onClick=${e => { e.stopPropagation(); app.showOnMap({ ...it, name: it.title, kind: 'stop' }); }}>🗺️</button>`}
              </div>`)}
          </div>
        </section>`)}
      ${importing && html`<${ImportPdf} app=${app} trip=${trip} onClose=${() => setImporting(false)}
        onDone=${t => { setImporting(false); app.updateTrip(t); }} />`}
      ${exporting && html`<${ExportSheet} trip=${trip} groups=${groups} bookings=${bookings} onClose=${() => setExporting(false)} />`}
      ${edit && html`<${StopForm} app=${app} item=${edit} days=${days} onClose=${() => setEdit(null)}
        onSaved=${() => { setEdit(null); app.bump(); }} />`}
    </div>`;
}

export function PlaceSearch({ near, onPick, onQuery, fallback = '', placeholder = '搜尋地點、地址，或貼經緯度 / Google 地圖網址' }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const find = async () => {
    // 搜尋欄空著 → 直接用行程名稱找
    const text = (q.trim() || fallback.trim());
    if (!text) return toast('輸入要找的地點');
    if (!q.trim()) setQ(text);
    setBusy(true);
    try { setResults(await searchPlaces(text, near)); } catch (e) { errMsg(e); }
    setBusy(false);
  };
  return html`
    <div class="row gap">
      <input class="input grow" value=${q} placeholder=${fallback.trim() ? `按「搜尋」用「${fallback.trim()}」找地點` : placeholder}
        onInput=${e => { setQ(e.target.value); onQuery?.(e.target.value); }}
        enterkeyhint="search" onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); find(); } }} />
      <button type="button" class="btn ghost" disabled=${busy} onClick=${find}>${busy ? '…' : '搜尋'}</button>
    </div>
    ${results && html`<div class="mini-results">
      ${results.map(r => html`<button type="button" class="result" onClick=${() => { onPick(r); setResults(null); setQ(''); }}>
        <b>${r.name}</b><small>${r.address}</small></button>`)}
      <${NoResultTips} q=${q} empty=${!results.length} near=${near} />
    </div>`}`;
}

export function NoResultTips({ q, empty, near }) {
  return html`<div class="search-tips">
    ${empty && html`<div><b>找不到「${q}」</b></div>`}
    ${inMainlandChina(near)
      ? html`<div>💡 大陸地址常查不到門牌號，改打<b>路名或地標</b>比較準（南京路步行街、外滩）</div>`
      : html`<div>💡 日本地點用<b>日文或英文</b>比較準（名古屋駅、Nagoya Station）</div>`}
    <div>💡 也可以貼<b>經緯度</b>（例：35.3884, 136.9392）或 <b>Google 地圖網址</b></div>
    <a href=${googleMapsSearch(q)} target="_blank" rel="noopener">到 Google 地圖找 ↗（長按地點可複製經緯度）</a>
  </div>`;
}

function StopForm({ app, item, days, onClose, onSaved }) {
  const { store, trip } = app;
  const [f, setF] = useState({ title: '', time: '', note: '', address: '', transport: '', transport_note: '', ...item });
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [noAuto, setNoAuto] = useState(false); // 使用者自己把地點清掉了，就不要再自動帶入
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));

  const save = async e => {
    e.preventDefault();
    if (!f.title.trim()) return toast('請輸入行程名稱');
    const row = { ...f, trip_id: trip.id, day: f.day || null, transport: f.transport || null, transport_note: f.transport_note?.trim() || null };
    // 新增或換天：排到那天最後面
    if (!item.id || (item.day || null) !== row.day) row.position = Date.now();
    setSaving(true);
    // 還沒選地點：自動用地點欄打的字（或行程名稱）找一個最符合的
    if (row.lat == null && !noAuto) {
      const text = (query.trim() || row.title.trim());
      try {
        const [hit] = await searchPlaces(text, trip.center);
        if (hit) {
          Object.assign(row, { lat: hit.lat, lng: hit.lng, address: hit.address });
          toast(`📍 已自動帶入地點：${hit.name}（不對的話可以再編輯）`, 4000);
        } else {
          toast('找不到這個地點，行程已儲存（可以在地點欄搜尋或貼經緯度）', 4000);
        }
      } catch { /* 搜尋失敗就先存 */ }
    }
    try { await store.put('itinerary', row); onSaved(); } catch (err) { errMsg(err); }
    setSaving(false);
  };
  const del = async () => {
    if (!(await confirmBox('刪除這個行程？'))) return;
    try { await store.remove('itinerary', item.id); onSaved(); } catch (err) { errMsg(err); }
  };

  return html`
    <${Sheet} title=${item.id ? '編輯行程' : '新增行程'} onClose=${onClose}>
      <form class="form" onSubmit=${save}>
        <${Field} label="要做什麼"><input class="input" value=${f.title} placeholder="例：淺草寺參拜"
          onInput=${e => set('title', e.target.value)} /></${Field}>
        <div class="row gap">
          <${Field} label="日期">
            ${days.length ? html`
              <select class="input" value=${f.day || ''} onChange=${e => set('day', e.target.value || null)}>
                <option value="">未排日期</option>
                ${days.map((d, i) => html`<option value=${d}>Day ${i + 1} · ${fmtDate(d)}</option>`)}
              </select>`
            : html`<input class="input" type="date" value=${f.day || ''} onInput=${e => set('day', e.target.value)} />`}
          </${Field}>
          <${Field} label="時間"><input class="input" type="time" value=${f.time || ''}
            onInput=${e => set('time', e.target.value)} /></${Field}>
        </div>
        <${Field} label="地點（選填，會顯示在地圖上）">
          ${f.lat != null ? html`
            <div class="picked">📍 ${f.address || f.title}
              <button type="button" class="icon-btn" onClick=${() => { setNoAuto(true); setF(x => ({ ...x, lat: null, lng: null, address: '' })); }}>✕</button>
            </div>`
          : html`<${PlaceSearch} near=${trip.center} fallback=${f.title} onQuery=${setQuery} onPick=${r =>
              setF(x => ({ ...x, lat: r.lat, lng: r.lng, address: r.address, title: x.title || r.name }))} />`}
        </${Field}>
        <${Field} label="交通方式（怎麼到這裡，選填）">
          <div class="chips wrap tight">
            ${TRANSPORT_MODES.map(([k, icon, label]) => html`<button type="button" class=${'chip' + (f.transport === k ? ' on' : '')}
              onClick=${() => set('transport', f.transport === k ? '' : k)}>${icon} ${label}</button>`)}
          </div>
          <input class="input" style="margin-top:8px" value=${f.transport_note || ''} placeholder="例：JR 山手線 往池袋 · 約 20 分 · ¥200"
            onInput=${e => set('transport_note', e.target.value)} />
        </${Field}>
        <${Field} label="備註"><textarea class="input" rows="3" value=${f.note || ''}
          onInput=${e => set('note', e.target.value)}></textarea></${Field}>
        <div class="row gap sheet-actions">
          ${item.id && html`<button type="button" class="btn danger" onClick=${del}>刪除</button>`}
          <div class="grow"></div>
          <button type="button" class="btn ghost" onClick=${onClose}>取消</button>
          <button class="btn primary" disabled=${saving}>${saving ? '找地點中…' : '儲存'}</button>
        </div>
      </form>
    </${Sheet}>`;
}

// 時間軸上兩站之間的交通方式；上一站和這站都有座標時，可以點開地圖導航（大陸用高德、其他用 Google）
function TransportLeg({ item, prev }) {
  const t = transportOf(item.transport);
  const gmode = t ? t[3] : 'transit';
  const canNav = gmode && prev?.lat != null && item.lat != null;
  return html`
    <div class="tl-leg">
      <div class="tl-leg-line"></div>
      <div class="tl-leg-body">
        <span class="tl-leg-mode">${t ? `${t[1]} ${t[2]}` : '🧭'}</span>
        ${item.transport_note && html`<span class="tl-leg-note">${item.transport_note}</span>`}
        ${canNav && html`<a class="tl-leg-nav" href=${mapsDirections(prev, item, gmode)} target="_blank" rel="noopener"
          onClick=${e => e.stopPropagation()}>導航 ↗</a>`}
      </div>
    </div>`;
}

// 📤 分享行程：圖片（存到相簿、傳 LINE）或文字
function ExportSheet({ trip, groups, bookings, onClose }) {
  const [busy, setBusy] = useState(false);
  const [withBookings, setWithBookings] = useState(false);
  const text = itineraryText(trip, groups, withBookings ? bookings : []);
  const asImage = async () => {
    setBusy(true);
    try {
      const blob = await itineraryImage(trip, groups);
      const r = await shareOrDownload(blob, `${trip.name}-行程.png`, trip.name);
      if (r === 'downloaded') toast('🖼️ 圖片已下載');
    } catch (e) { errMsg(e); }
    setBusy(false);
  };
  const asText = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: trip.name, text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('📋 行程文字已複製，可以貼到 LINE'); } catch { toast('複製失敗，請長按下面的文字複製'); }
  };
  return html`
    <${Sheet} title="📤 分享行程" onClose=${onClose}>
      <div class="form">
        <p class="muted small-text">給沒有裝旅伴的家人朋友看。圖片可以存到相簿，文字可以貼到 LINE。</p>
        <div class="row gap wrap">
          <button class="btn primary" disabled=${busy} onClick=${asImage}>${busy ? '產生中…' : '🖼️ 存成圖片'}</button>
          <button class="btn ghost" onClick=${asText}>📝 分享文字</button>
        </div>
        ${bookings.length > 0 && html`<label class="row gap small-text"><input type="checkbox" checked=${withBookings}
          onChange=${e => setWithBookings(e.target.checked)} /> 文字裡附上票券與訂位代號（只分享給信任的人）</label>`}
        <textarea class="input export-preview" rows="10" readonly value=${text}></textarea>
      </div>
    </${Sheet}>`;
}
