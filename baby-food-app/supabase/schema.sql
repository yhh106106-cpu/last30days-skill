-- =====================================================================
--  우리 아기 이유식 관리 — Supabase 스키마 + RLS
--  Supabase 대시보드 → SQL Editor → New query → 전체 붙여넣기 → Run
--  (여러 번 실행해도 안전하게 작성됨)
--
--  ⚠️ 맨 아래 "가족 PIN 설정" 부분의 '0000'을 우리 가족 PIN으로 바꾸고 실행하세요.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1) 비공개 스키마: PIN 해시 보관 (API로 노출되지 않음)
-- ---------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;

create table if not exists private.family_secret (
  id        int primary key default 1 check (id = 1),
  salt      text not null,
  pin_hash  text not null
);

create table if not exists private.pin_attempts (
  at timestamptz not null default now()
);

-- 요청 헤더 x-family-pin 이 가족 PIN과 일치하는지 검사 (모든 RLS 정책이 사용)
create or replace function public.family_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.family_secret f
    where f.pin_hash = encode(
      extensions.digest(
        f.salt || coalesce(
          nullif(current_setting('request.headers', true), '')::json ->> 'x-family-pin',
          ''),
        'sha256'),
      'hex')
  );
$$;

-- 잠금 화면에서 PIN 확인 (10분 내 10회 이상 틀리면 잠시 차단)
create or replace function public.verify_pin(p_pin text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ok boolean;
begin
  if (select count(*) from private.pin_attempts
      where at > now() - interval '10 minutes') >= 10 then
    raise exception 'PIN 시도 횟수 초과. 10분 뒤 다시 시도하세요.';
  end if;

  select exists (
    select 1 from private.family_secret f
    where f.pin_hash = encode(extensions.digest(f.salt || coalesce(p_pin, ''), 'sha256'), 'hex')
  ) into ok;

  if not ok then
    insert into private.pin_attempts default values;
  end if;
  delete from private.pin_attempts where at < now() - interval '1 day';
  return ok;
end;
$$;

-- ---------------------------------------------------------------------
-- 2) 테이블
-- ---------------------------------------------------------------------

-- 큐브 재고
create table if not exists public.cubes (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,                         -- 재료명 (예: 소고기, 애호박)
  made_on     date not null default current_date,    -- 조리일
  total       int  not null check (total >= 0),      -- 총 만든 개수
  remaining   int  not null check (remaining >= 0),  -- 남은 개수
  storage     text not null default 'freezer' check (storage in ('freezer', 'fridge')),
  expires_on  date not null,                         -- 보관 기한
  cube_size   text,                                  -- 1큐브 용량 메모 (예: 15g)
  memo        text,
  created_at  timestamptz not null default now()
);

-- 이유식 기록
create table if not exists public.meals (
  id          uuid primary key default gen_random_uuid(),
  eaten_on    date not null default current_date,
  slot        text not null check (slot in ('오전', '오후', '저녁')),
  menu        text not null,                          -- 메뉴명 (큐브 조합 자동 생성 또는 직접 입력)
  cubes       jsonb not null default '[]'::jsonb,     -- [{ "id": uuid, "name": "소고기", "qty": 1 }]
  amount      numeric,
  unit        text not null default 'ml' check (unit in ('ml', 'g')),
  reaction    text not null default 'normal' check (reaction in ('good', 'normal', 'refuse')),
  memo        text,
  created_at  timestamptz not null default now()
);
create index if not exists meals_eaten_on_idx on public.meals (eaten_on desc);

-- 알레르기 테스트
create table if not exists public.allergy_tests (
  id          uuid primary key default gen_random_uuid(),
  ingredient  text not null,
  first_date  date not null default current_date,
  day1        boolean not null default false,
  day2        boolean not null default false,
  day3        boolean not null default false,
  reactions   text[] not null default '{}',           -- {'없음'} / {'발진','설사'} ...
  status      text not null default 'watching' check (status in ('pass', 'watching', 'caution')),
  memo        text,
  created_at  timestamptz not null default now()
);

-- AI 식단 추천 결과 (두 기기에서 같이 보기)
create table if not exists public.ai_plans (
  id          uuid primary key default gen_random_uuid(),
  plan        jsonb,
  raw         text,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3) RLS: 올바른 가족 PIN 헤더가 있을 때만 읽기/쓰기 가능
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['cubes', 'meals', 'allergy_tests', 'ai_plans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists family_all on public.%I', t);
    execute format(
      'create policy family_all on public.%I for all to anon, authenticated
         using ((select public.family_ok())) with check ((select public.family_ok()))', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4) RPC: 기록 저장 + 큐브 자동 차감을 한 트랜잭션으로 (두 기기 동시 사용에도 안전)
-- ---------------------------------------------------------------------
create or replace function public.save_meal(p jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  new_id uuid;
  c jsonb;
begin
  if not public.family_ok() then
    raise exception 'unauthorized';
  end if;

  insert into meals (eaten_on, slot, menu, cubes, amount, unit, reaction, memo)
  values (
    coalesce((p ->> 'eaten_on')::date, current_date),
    p ->> 'slot',
    p ->> 'menu',
    coalesce(p -> 'cubes', '[]'::jsonb),
    nullif(p ->> 'amount', '')::numeric,
    coalesce(p ->> 'unit', 'ml'),
    coalesce(p ->> 'reaction', 'normal'),
    nullif(p ->> 'memo', '')
  )
  returning id into new_id;

  for c in select * from jsonb_array_elements(coalesce(p -> 'cubes', '[]'::jsonb)) loop
    update cubes
       set remaining = greatest(remaining - coalesce((c ->> 'qty')::int, 1), 0)
     where id = (c ->> 'id')::uuid;
  end loop;

  return new_id;
end;
$$;

-- 기록 삭제 시 사용했던 큐브를 재고로 되돌림
create or replace function public.delete_meal(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  c jsonb;
  used jsonb;
begin
  if not public.family_ok() then
    raise exception 'unauthorized';
  end if;

  select cubes into used from meals where id = p_id;
  if used is null then return; end if;

  for c in select * from jsonb_array_elements(used) loop
    update cubes
       set remaining = least(remaining + coalesce((c ->> 'qty')::int, 1), total)
     where id = (c ->> 'id')::uuid;
  end loop;

  delete from meals where id = p_id;
end;
$$;

-- 큐브 수동 +/- (원자적 증감)
create or replace function public.adjust_cube(p_id uuid, p_delta int)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  r int;
begin
  if not public.family_ok() then
    raise exception 'unauthorized';
  end if;

  update cubes
     set remaining = greatest(remaining + p_delta, 0),
         total     = greatest(total, remaining + p_delta)
   where id = p_id
  returning remaining into r;
  return r;
end;
$$;

revoke all on function public.family_ok()               from public;
revoke all on function public.verify_pin(text)          from public;
revoke all on function public.save_meal(jsonb)          from public;
revoke all on function public.delete_meal(uuid)         from public;
revoke all on function public.adjust_cube(uuid, int)    from public;
grant execute on function public.family_ok()            to anon, authenticated;
grant execute on function public.verify_pin(text)       to anon, authenticated;
grant execute on function public.save_meal(jsonb)       to anon, authenticated;
grant execute on function public.delete_meal(uuid)      to anon, authenticated;
grant execute on function public.adjust_cube(uuid, int) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5) 가족 PIN 설정  ← '0000'을 우리 가족 PIN(숫자 4자리)으로 바꾸세요!
--    나중에 PIN을 바꾸고 싶으면 이 블록만 다시 실행하면 됩니다.
-- ---------------------------------------------------------------------
insert into private.family_secret (id, salt, pin_hash)
select 1, s, encode(extensions.digest(s || '0000', 'sha256'), 'hex')
from (select encode(extensions.gen_random_bytes(16), 'hex') as s) x
on conflict (id) do update
  set salt = excluded.salt, pin_hash = excluded.pin_hash;
