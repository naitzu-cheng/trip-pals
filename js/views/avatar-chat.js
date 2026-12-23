// 💬 用聊天捏角色：把一句話送到 Supabase Edge Function（avatar-chat），Claude 回傳要改哪些欄位
import { useState, useRef, useEffect } from 'preact/hooks';
import { html } from '../ui.js';
import { supabase } from '../store.js';
import { DEFAULT_AVATAR, OPTIONS, PALETTE } from '../avatar.js';

const IDEAS = ['短髮戴圓框眼鏡的背包客', '粉紅色系的兔兔女孩', '穿浴衣去京都玩', '像忍者一樣帥', '提南瓜籃的小幽靈'];

// AI 的回覆也要檢查：只收認得的欄位和合法的值
export function cleanChanges(list) {
  const out = {};
  for (const { key, value } of Array.isArray(list) ? list : []) {
    if (Object.hasOwn(OPTIONS, key)) { if (OPTIONS[key].some(o => o[0] === value)) out[key] = value; }
    else if (Object.hasOwn(PALETTE, key)) { if (/^#[0-9a-f]{6}$/i.test(value)) out[key] = value.toLowerCase(); }
    else if (typeof DEFAULT_AVATAR[key] === 'boolean' && /^(true|false)$/.test(value)) out[key] = value === 'true';
  }
  return out;
}

async function ask(body) {
  const sb = await supabase();
  const { data, error } = await sb.functions.invoke('avatar-chat', { body });
  if (!error) return data;
  // 函式有回應時，錯誤說明在回應內容裡
  const res = error.context;
  if (typeof res?.json === 'function') {
    const info = await res.json().catch(() => null);
    if (info?.error) throw new Error(info.error);
    if (res.status === 404) throw new Error('聊天功能還沒部署，設定方式請看 README「聊天捏角色」');
  }
  throw new Error(navigator.onLine ? '連不上聊天功能，請稍後再試（第一次使用請先照 README 部署）' : '目前離線，等有網路再試一次');
}

export function AvatarChat({ cloud, config, name, onChange }) {
  const [log, setLog] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState([]);
  const box = useRef();
  const latest = useRef();
  latest.current = { config, name };
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [log, busy]);

  if (!cloud) return html`<div class="avatar-chat muted small">💬 登入雲端模式後，可以用聊天的方式捏角色</div>`;

  const send = async raw => {
    const message = raw.trim();
    if (!message || busy) return;
    setText('');
    setBusy(true);
    const history = log.filter(m => m.role !== 'error').slice(-8);
    setLog(l => [...l, { role: 'user', text: message }]);
    try {
      const res = await ask({ message, history, config, name });
      const changes = cleanChanges(res.changes);
      const now = latest.current; // 等回覆時可能又手動改過，疊在最新的設定上
      const newName = String(res.name || '').trim().slice(0, 16) || now.name;
      if (Object.keys(changes).length || newName !== now.name) {
        setUndo(u => [...u.slice(-19), now]);
        onChange({ ...now.config, ...changes }, newName);
      }
      setLog(l => [...l, { role: 'assistant', text: res.reply || '好了！' }]);
    } catch (e) {
      // 沒成功的那句不要留在對話紀錄裡，放回輸入框方便重送
      setLog(l => [...l.slice(0, -1), { role: 'error', text: '⚠️ ' + e.message }]);
      setText(message);
    }
    setBusy(false);
  };
  const back = () => {
    const prev = undo[undo.length - 1];
    setUndo(u => u.slice(0, -1));
    onChange(prev.config, prev.name);
  };

  return html`
    <div class="avatar-chat">
      ${(log.length > 0 || busy) && html`
        <div class="chat-log" ref=${box} aria-live="polite">
          ${log.map(m => html`<div class=${'bubble ' + m.role}>${m.text}</div>`)}
          ${busy && html`<div class="bubble assistant">✂️ 幫你打扮中…</div>`}
        </div>`}
      <div class="chips">
        ${undo.length > 0 && html`<button class="chip" disabled=${busy} onClick=${back}>↩️ 復原</button>`}
        ${log.length === 0 && IDEAS.map(i => html`<button class="chip" disabled=${busy} onClick=${() => send(i)}>${i}</button>`)}
      </div>
      <form onSubmit=${e => { e.preventDefault(); send(text); }}>
        <input class="input" placeholder="💬 說說看你想要的樣子…" aria-label="用文字描述角色" maxlength="300"
          value=${text} onInput=${e => setText(e.target.value)} />
        <button class="btn primary" type="submit" disabled=${busy || !text.trim()}>送出</button>
      </form>
    </div>`;
}
