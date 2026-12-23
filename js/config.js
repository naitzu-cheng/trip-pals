// 雲端設定（選填）
// 留空 = 本機模式：所有資料存在這支手機/瀏覽器裡，不需要帳號，但無法和同行人共享。
// 填入 Supabase 專案的 URL 與 anon key = 雲端模式：可登入、跨裝置同步、邀請同行人共享行程與位置。
// 設定方式請見 README.md。
window.TRIPPALS_CONFIG = {
  SUPABASE_URL: 'https://rwzixwtksffoudrzbydu.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_YzKWnXJr3qHKXZ67IDtcZg_FGnvDBNh',
  // 聊天捏角色：會用到付費的 Claude API，照 README「聊天捏角色」設定好之後再改成 true
  AVATAR_CHAT: false,
};
