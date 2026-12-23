-- 聊天捏角色：記錄每個人每天用了幾次，避免 API 費用失控
create table if not exists public.avatar_chat_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
-- 開啟 RLS 但不設任何 policy：前端讀不到也改不了，只能透過下面的函式
alter table public.avatar_chat_usage enable row level security;

-- 把自己今天的次數 +1，回傳加完後的次數
create or replace function public.count_avatar_chat() returns int
language sql security definer set search_path = public as $$
  insert into avatar_chat_usage as u (user_id, day, count) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = u.count + 1
  returning count;
$$;
revoke all on function public.count_avatar_chat() from public, anon;
grant execute on function public.count_avatar_chat() to authenticated;
