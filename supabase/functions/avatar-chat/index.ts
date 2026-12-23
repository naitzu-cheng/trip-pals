// 聊天捏角色：使用者用文字描述，Claude 決定要改角色的哪些欄位
// 部署方式請看 README「聊天捏角色」。需要的 Secret：
//   ANTHROPIC_API_KEY   必填，Claude API key（只存在伺服器，前端看不到）
//   AVATAR_MODEL        選填，預設 claude-opus-5-6；想省錢可填 claude-haiku-5-5
//   AVATAR_DAILY_LIMIT  選填，每人每天可以聊幾句，預設 30
import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0';
import { createClient } from 'npm:@supabase/supabase-js@2.117.3';

const MODEL = Deno.env.get('AVATAR_MODEL') || 'claude-opus-5-6';
const DAILY_LIMIT = Number(Deno.env.get('AVATAR_DAILY_LIMIT')) || 30;

// 要和 js/avatar.js 的 OPTIONS 一致
const OPTIONS: Record<string, [string, string][]> = {
  hairStyle: [['bob', '妹妹頭'], ['short', '短髮'], ['messy', '亂翹'], ['spiky', '刺蝟頭'], ['curly', '泡泡捲'], ['braids', '麻花辮'], ['ponytail', '高馬尾'], ['lowtail', '低馬尾'], ['sidetail', '側馬尾'], ['pigtails', '低雙馬尾'], ['buns', '雙丸子'], ['bun', '丸子頭'], ['long', '長髮'], ['wavy', '大波浪'], ['bald', '光頭']],
  bangs: [['full', '齊瀏海'], ['wispy', '空氣瀏海'], ['middle', '中分八字'], ['side', '旁分斜瀏海'], ['none', '露額頭']],
  eyes: [['bean', '豆豆眼'], ['doll', '娃娃眼'], ['sparkle', '閃亮大眼'], ['round', '圓眼'], ['lashes', '長睫毛'], ['dot', '小點眼'], ['happy', '笑眼'], ['wink', '眨眼'], ['sleepy', '瞇瞇眼'], ['sharp', '銳利'], ['hollow', '幽靈大黑眼']],
  brows: [['none', '無'], ['thin', '細眉'], ['thick', '粗眉'], ['worried', '八字眉'], ['angry', '生氣眉']],
  nose: [['red', '紅鼻子'], ['dot', '小點'], ['button', '圓鼻'], ['animal', '動物鼻'], ['none', '無']],
  mouth: [['smile', '微笑'], ['grin', '開口笑'], ['cat', '貓嘴 ω'], ['tongue', '吐舌'], ['pout', '嘟嘴'], ['o', '驚訝'], ['flat', '平嘴']],
  topStyle: [['blouse', '娃娃領寬袖'], ['tee', 'T 恤'], ['shirt', '襯衫'], ['hoodie', '帽T'], ['sweater', '針織毛衣'], ['jacket', '外套'], ['tank', '背心'], ['coat', '鋪棉大衣'], ['dress', '洋裝'], ['yukata', '浴衣'], ['ghost', '幽靈布']],
  bottomStyle: [['shorts', '短褲'], ['pants', '長褲'], ['overalls', '吊帶褲'], ['skirt', '短裙'], ['pinafore', '吊帶裙'], ['longskirt', '長裙'], ['ninja', '燈籠褲']],
  legwear: [['none', '無'], ['socks', '短襪'], ['knee', '及膝襪'], ['tights', '褲襪']],
  shoeStyle: [['maryjane', '娃娃鞋'], ['sneakers', '球鞋'], ['boots', '靴子'], ['furboots', '毛靴'], ['sandals', '涼鞋']],
  hat: [['none', '無'], ['bow', '蝴蝶結'], ['beanie', '毛線帽'], ['cap', '棒球帽'], ['fluffy', '毛毛帽'], ['hood', '動物兜帽'], ['straw', '草帽'], ['beret', '貝雷帽'], ['witch', '巫師帽']],
  ears: [['none', '無'], ['bunny', '兔耳髮箍'], ['cat', '貓耳髮箍'], ['bear', '熊耳髮箍'], ['fox', '狐狸耳'], ['sheep', '羊角']],
  tail: [['none', '無'], ['cat', '貓尾巴'], ['bunny', '兔尾巴'], ['bear', '熊尾巴'], ['fox', '狐狸尾巴']],
  wings: [['none', '無'], ['fairy', '精靈翅膀']],
  held: [['none', '無'], ['pumpkin', '南瓜籃']],
  glasses: [['none', '無'], ['round', '圓框'], ['sun', '墨鏡']],
  scarf: [['none', '無'], ['scarf', '圍巾'], ['mask', '忍者蒙面巾']],
  backpack: [['none', '無'], ['square', '方形背包'], ['bunny', '兔兔背包']],
};
const COLORS: Record<string, string> = {
  skin: '膚色', hair: '髮色', eyeColor: '眼睛顏色', top: '上衣顏色', bottom: '下身顏色（浴衣時是腰帶顏色）', legColor: '襪子顏色',
  shoes: '鞋子顏色', wingColor: '翅膀顏色', hatColor: '帽子、蝴蝶結、髮箍顏色', scarfColor: '圍巾或蒙面巾顏色', backpackColor: '背包顏色',
};
const FLAGS: Record<string, string> = { blush: '腮紅', camera: '脖子上掛相機' };
const LABELS: Record<string, string> = {
  hairStyle: '髮型', bangs: '瀏海', eyes: '眼睛', brows: '眉毛', nose: '鼻子', mouth: '嘴巴', topStyle: '上衣',
  bottomStyle: '下身', legwear: '襪子', shoeStyle: '鞋子', hat: '帽子', ears: '動物耳朵', tail: '尾巴', wings: '翅膀', held: '手上拿的', glasses: '眼鏡', scarf: '圍巾', backpack: '背包',
};
const KEYS = [...Object.keys(OPTIONS), ...Object.keys(COLORS), ...Object.keys(FLAGS)];

const SYSTEM = `你是旅遊 App「旅伴」的角色造型師。使用者用聊天的方式描述想要的 Q 版旅行角色，你把描述轉成角色設定的修改。

可以改的欄位：

選項（value 填冒號前的英文代號）
${Object.entries(OPTIONS).map(([k, o]) => `- ${k}（${LABELS[k]}）：${o.map(([v, l]) => `${v}:${l}`).join('、')}`).join('\n')}

顏色（value 填 #rrggbb）
${Object.entries(COLORS).map(([k, l]) => `- ${k}：${l}`).join('\n')}

開關（value 填 true 或 false）
${Object.entries(FLAGS).map(([k, l]) => `- ${k}：${l}`).join('\n')}

搭配時要知道的事
- dress、yukata、coat 是連身款，bottomStyle 不會顯示。
- topStyle 選 ghost 是蓋著一塊布的幽靈，布的顏色是 top，會蓋住頭髮、下身、鞋子和尾巴，適合搭配 eyes 的 hollow。
- hat 選 hood 時，兜帽上的耳朵用 ears 的選擇。
- bunny、fox 的耳朵和尾巴有固定顏色；cat、bear 的耳朵和尾巴跟髮色 hair 一樣。
- 整體風格是柔和、可愛的盲盒公仔，沒指定顏色時挑彼此協調的顏色。

怎麼改
- 使用者只想調整某個部分時，只列出那些欄位，其他保持原樣。
- 使用者描述一個全新的形象（職業、主題、角色感覺）時，大膽搭配整套造型，並把不適合新造型的舊配件改成 none 或 false。
- 沒有完全符合的選項時，用最接近的代替，並在 reply 裡說明用了什麼代替。
- 不要宣稱做了 changes 裡沒有的修改。
- 使用者要幫角色取名時，把名字（16 字以內）放進 name；否則 name 填空字串。
- 使用者只是聊天或問問題時，changes 給空陣列。跟角色造型無關的要求，親切地帶回造型話題。

reply 用使用者的語言（預設台灣繁體中文），一到兩句，口氣活潑，不要提到欄位代號或色碼。`;

const FORMAT = {
  type: 'json_schema' as const,
  schema: {
    type: 'object',
    properties: {
      changes: {
        type: 'array',
        items: {
          type: 'object',
          properties: { key: { type: 'string', enum: KEYS }, value: { type: 'string' } },
          required: ['key', 'value'],
          additionalProperties: false,
        },
      },
      name: { type: 'string' },
      reply: { type: 'string' },
    },
    required: ['changes', 'name', 'reply'],
    additionalProperties: false,
  },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (error: string, status: number) => json({ error }, status);

// 前端送來的設定只留認得的欄位和合法的值
function cleanConfig(cfg: Record<string, unknown> | null | undefined) {
  const out: Record<string, unknown> = {};
  for (const k of KEYS) {
    const v = cfg?.[k];
    if (k in OPTIONS ? OPTIONS[k].some(o => o[0] === v) : k in COLORS ? /^#[0-9a-f]{6}$/i.test(String(v)) : typeof v === 'boolean') out[k] = v;
  }
  return out;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail('只接受 POST', 405);
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return fail('還沒設定 ANTHROPIC_API_KEY，請看 README「聊天捏角色」', 500);

  // 一定要登入，避免別人拿你的 API key 來用
  const auth = req.headers.get('Authorization') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!user) return fail('請先登入再聊天', 401);

  const body = await req.json().catch(() => null);
  const message = String(body?.message ?? '').trim().slice(0, 300);
  if (!message) return fail('請先輸入想要的樣子', 400);

  const { data: used, error: usageError } = await sb.rpc('count_avatar_chat');
  if (usageError) {
    console.error(usageError);
    return fail('資料庫需要更新：請到 Supabase 的 SQL Editor 執行 supabase/migrations/006_avatar_chat.sql', 500);
  }
  if (used > DAILY_LIMIT) return fail(`今天已經聊了 ${DAILY_LIMIT} 句，明天再繼續吧！`, 429);

  // 之前的對話（只留文字）＋ 目前的角色設定 ＋ 這次說的話
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of Array.isArray(body.history) ? body.history.slice(-8) : []) {
    const text = String(m?.text ?? '').trim().slice(0, 400);
    if (text && (m.role === 'user' || m.role === 'assistant')) messages.push({ role: m.role, content: text });
  }
  while (messages.length && messages[0].role !== 'user') messages.shift();
  messages.push({
    role: 'user',
    content: `<目前的角色>\n名字：${String(body.name ?? '').slice(0, 16) || '（還沒取名）'}\n${JSON.stringify(cleanConfig(body.config))}\n</目前的角色>\n\n${message}`,
  });

  try {
    const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 6000,
      system: SYSTEM,
      messages,
      output_config: { effort: 'low', format: FORMAT },
      // 安全分類器誤擋時，自動換別的模型回答（Haiku 不支援這個參數）
      ...(MODEL.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
    });
    if (res.stop_reason === 'refusal') return json({ changes: [], name: '', reply: '這個我沒辦法幫忙，換個造型試試看吧！' });
    if (res.stop_reason !== 'end_turn') {
      console.error('stop_reason', res.stop_reason);
      return fail('造型師恍神了，再說一次看看', 502);
    }
    const text = res.content.filter(b => b.type === 'text').at(-1)?.text ?? '';
    return json(JSON.parse(text));
  } catch (e) {
    console.error(e);
    if (e instanceof Anthropic.AuthenticationError) return fail('ANTHROPIC_API_KEY 不正確，請到 Supabase 的 Secrets 檢查', 500);
    if (e instanceof Anthropic.RateLimitError) return fail('現在太多人在聊天，等一下再試', 503);
    if (e instanceof Anthropic.BadRequestError) return fail('Claude API 拒絕了這次請求（常見原因：帳戶餘額不足），詳情請看 Supabase 的函式紀錄', 502);
    return fail('造型師暫時離開了，請稍後再試', 502);
  }
});
