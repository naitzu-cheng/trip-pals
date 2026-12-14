// 點高德連結時直接開高德 App（手機）。沒裝 App：Android 開網頁版，iPhone 問要不要改用 Google 地圖。
// 網頁版 uri.amap.com 從「加到主畫面」的 App 開出去時常常喚不起 App，所以改用 App 的專用連結。
// 做法：在整份文件攔截點到 https://uri.amap.com/... 的連結，轉成 App 連結。
// 座標都是 GPS（WGS-84），dev=1 表示請高德自己換成它的座標系。

const PKG = 'com.autonavi.minimap';
const MODE_T = { car: 0, bus: 1, walk: 2, ride: 3 };

export function deviceOS(ua = navigator.userAgent, touch = navigator.maxTouchPoints) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return null;
}

const pt = s => {
  const [lng, lat, ...rest] = (s || '').split(',');
  return lng && lat ? { lng, lat, name: rest.join(',') } : null;
};

// 把 uri.amap.com 網址轉成 App 連結；轉不了回傳 null（就照原本開網頁）
export function amapAppUrl(webUrl, os) {
  let u;
  try { u = new URL(webUrl); } catch { return null; }
  if (u.hostname !== 'uri.amap.com' || !os) return null;
  const g = k => u.searchParams.get(k) || '';
  const q = new URLSearchParams({ sourceApplication: 'trippals' });
  let host, path;
  if (u.pathname === '/marker') {
    const p = pt(g('position'));
    if (!p) return null;
    q.set('poiname', g('name') || '地點'); q.set('lat', p.lat); q.set('lon', p.lng); q.set('dev', '1');
    host = 'viewMap'; path = '';
  } else if (u.pathname === '/navigation') {
    const to = pt(g('to')), from = pt(g('from'));
    if (!to) return null;
    if (from) { q.set('slat', from.lat); q.set('slon', from.lng); q.set('sname', from.name || '起點'); }
    q.set('dlat', to.lat); q.set('dlon', to.lng); q.set('dname', to.name || '目的地');
    q.set('dev', '1'); q.set('t', String(MODE_T[g('mode')] ?? 1));
    host = os === 'ios' ? 'path' : 'route'; path = os === 'ios' ? '' : '/plan/';
  } else if (u.pathname === '/search') {
    const c = pt(g('center'));
    q.set(os === 'ios' ? 'name' : 'keywords', g('keyword'));
    if (c) { q.set('lat', c.lat); q.set('lon', c.lng); }
    q.set('dev', '1');
    host = 'poi'; path = '';
  } else return null;

  if (os === 'ios') return `iosamap://${host}${path}?${q}`;
  // Android：用 intent 連結，沒裝 App 時 Chrome 會自己開 browser_fallback_url（網頁版）
  const scheme = host === 'route' ? 'amapuri' : 'androidamap';
  return `intent://${host}${path}?${q}#Intent;scheme=${scheme};package=${PKG};` +
    `S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
}

// 高德網址 → 同一個地點／路線的 Google 地圖網址
export function googleFromAmap(webUrl) {
  let u;
  try { u = new URL(webUrl); } catch { return null; }
  const g = k => u.searchParams.get(k) || '';
  const G = 'https://www.google.com/maps';
  if (u.pathname === '/marker') {
    const p = pt(g('position'));
    return p && `${G}/search/?api=1&query=${p.lat},${p.lng}`;
  }
  if (u.pathname === '/navigation') {
    const to = pt(g('to')), from = pt(g('from'));
    if (!to) return null;
    const mode = { car: 'driving', bus: 'transit', walk: 'walking', ride: 'bicycling' }[g('mode')] || 'transit';
    return `${G}/dir/?api=1&destination=${to.lat},${to.lng}&travelmode=${mode}` + (from ? `&origin=${from.lat},${from.lng}` : '');
  }
  if (u.pathname === '/search') return `${G}/search/?api=1&query=${encodeURIComponent(g('keyword'))}`;
  return null;
}

export function installAmapOpener() {
  const os = deviceOS();
  if (!os) return; // 電腦：照原本開網頁版
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href^="https://uri.amap.com/"]');
    if (!a || e.defaultPrevented) return;
    const app = amapAppUrl(a.href, os);
    if (!app) return;
    e.preventDefault();
    if (os === 'android') { location.href = app; return; }
    // iPhone：試開 App；2 秒後畫面還在（可能沒裝 App），問要不要改用 Google 地圖
    // （高德網頁版在 iPhone 上常常是一片空白，所以不用它當備案）
    let left = false;
    const gone = () => { left = true; };
    document.addEventListener('visibilitychange', gone, { once: true });
    window.addEventListener('pagehide', gone, { once: true });
    location.href = app;
    setTimeout(() => {
      document.removeEventListener('visibilitychange', gone);
      window.removeEventListener('pagehide', gone);
      if (left || document.hidden) return;
      const g = googleFromAmap(a.href);
      if (g && window.confirm('沒有開啟高德地圖 App（可能還沒安裝）。\n要改用 Google 地圖開啟嗎？')) location.href = g;
    }, 2000);
  }, true); // capture：行程時間軸的連結有 stopPropagation，要在它之前攔
}
