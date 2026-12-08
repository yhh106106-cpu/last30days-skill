# 🍼 우리 아기 이유식 — 가족 공동 관리 웹앱

아이폰 사파리 '홈 화면에 추가'로 엄마·아빠가 같은 데이터를 실시간으로 함께 기록하는 이유식 관리 앱.

```
baby-food-app/
├── supabase/
│   ├── schema.sql                     ① 테이블 + RLS + 가족 PIN (SQL Editor에 붙여넣기)
│   └── functions/meal-plan/index.ts   ② AI 식단 추천 Edge Function
└── web/                               ③ 프론트엔드 (이 폴더 통째로 배포)
    ├── index.html
    ├── manifest.webmanifest
    └── icon-180.png / icon-192.png / icon-512.png
```

## 보안 구조 한눈에 보기

| 무엇 | 어디에 | 공개 여부 |
|---|---|---|
| Supabase URL · Publishable(anon) 키 | `index.html` | 공개돼도 OK (원래 공개용 키) |
| 가족 PIN | DB `private` 스키마에 **해시로만** 저장, 기기 `localStorage` | 비공개 |
| Gemini / Claude API 키 | **Supabase Secrets** (Edge Function 안에서만 읽음) | 절대 노출 안 됨 |
| service_role / secret 키 | 어디에도 넣지 않음 | — |

- 모든 테이블에 RLS가 걸려 있어서, 요청 헤더 `x-family-pin`이 맞지 않으면 **읽기·쓰기 모두 0건**입니다.
- 잠금 화면 PIN 확인은 10분에 10회까지만 허용됩니다.
- 실시간 동기화 채널에는 데이터가 아니라 "바뀌었음" 신호만 흐르고, 받은 기기가 PIN으로 다시 읽어옵니다.
- ⚠️ 4자리 PIN은 "가족 전용 잠금" 수준입니다. 주소(URL)를 아는 사람이 작정하고 1만 개 조합을 시도하면 뚫릴 수 있으니, 앱 주소는 가족끼리만 공유하세요.

---

## 1단계. Supabase 프로젝트 만들기 (5분)

1. https://supabase.com 접속 → **Start your project** → GitHub 계정으로 가입
2. **New project** → 이름 `baby-food`, 데이터베이스 비밀번호(아무거나, 메모해 두기), Region **Northeast Asia (Seoul)** → Create
3. 1~2분 기다리면 프로젝트 준비 완료

## 2단계. 테이블 만들기 (SQL)

1. 왼쪽 메뉴 **SQL Editor** → **New query**
2. `supabase/schema.sql` 내용을 **전부** 복사해 붙여넣기
3. 맨 아래 `s || '0000'` 의 **`0000`을 우리 가족 PIN 4자리로 바꾸기** (예: `s || '0618'`)
4. 오른쪽 아래 **Run** → `Success. No rows returned` 이면 성공
5. 왼쪽 **Table Editor**에 `cubes`, `meals`, `allergy_tests`, `ai_plans` 가 보이면 OK

> PIN을 바꾸고 싶을 때: SQL Editor에서 schema.sql 맨 아래 `insert into private.family_secret ...` 블록만 새 PIN으로 다시 실행 → 두 폰에서 새 PIN을 한 번씩 입력하면 끝.

## 3단계. API 주소·키 복사

1. 왼쪽 아래 ⚙️ **Project Settings** → **API Keys** (또는 **API**)
2. 두 가지를 메모장에 복사
   - **Project URL**: `https://abcdefgh.supabase.co`
   - **Publishable key** (`sb_publishable_...`) — 예전 프로젝트면 **anon public** 키 (`eyJ...`)
3. ❌ `secret` / `service_role` 키는 절대 복사해서 쓰지 마세요.

## 4단계. Gemini API 키 발급 (무료)

1. https://aistudio.google.com/apikey 접속 → Google 로그인
2. **Create API key** → 키(`AIza...`) 복사

(Claude를 쓰고 싶으면 https://console.anthropic.com 에서 API 키를 발급받고 아래에서 `AI_PROVIDER=claude`로 설정)

## 5단계. AI 추천 Edge Function 배포

### 방법 A — 대시보드에서 (설치 없음, 초보자 추천)

1. 왼쪽 메뉴 **Edge Functions** → **Deploy a new function** → **Via Editor**
2. 함수 이름: **`meal-plan`** (정확히 이 이름)
3. 기본 코드를 전부 지우고 `supabase/functions/meal-plan/index.ts` 내용을 붙여넣기 → **Deploy function**
4. 배포된 `meal-plan` 함수 → **Details**(또는 Settings) 탭 → **Enforce JWT Verification(JWT 검증)** 을 **끄기(OFF)** → Save
   (Publishable 키는 JWT가 아니기 때문. 대신 함수 안에서 가족 PIN을 직접 검사합니다.)
5. **Edge Functions** → **Secrets** (또는 Project Settings → Edge Functions → Secrets) → **Add new secret**
   - Name `GEMINI_API_KEY`, Value `AIza...` → Save
   - (선택) `ALLOWED_ORIGIN` = 배포 후 앱 주소 (예: `https://내아이디.github.io`) — 다른 사이트에서 함수 호출 차단

### 방법 B — 터미널(CLI)에서

```bash
# 이 저장소의 baby-food-app 폴더에서 실행 (Node.js 필요)
cd baby-food-app
npx supabase login
npx supabase init                     # supabase/config.toml 생성 (처음 한 번)
npx supabase link --project-ref abcdefgh      # 프로젝트 URL의 abcdefgh 부분

# API 키 등록 (프론트엔드에는 절대 넣지 않음)
npx supabase secrets set GEMINI_API_KEY=AIza여기에_키
# (선택) 모델/아기 생일/허용 주소
npx supabase secrets set GEMINI_MODEL=gemini-2.5-flash BABY_BIRTH=2026-06-18
npx supabase secrets set ALLOWED_ORIGIN=https://내아이디.github.io

# Claude로 바꾸고 싶다면
# npx supabase secrets set AI_PROVIDER=claude ANTHROPIC_API_KEY=sk-ant-여기에_키

# 배포 (JWT 검증 끔 — 함수 안에서 가족 PIN 검사)
npx supabase functions deploy meal-plan --no-verify-jwt
```

| Secret | 필수 | 기본값 | 설명 |
|---|---|---|---|
| `GEMINI_API_KEY` | ✅ (Gemini 사용 시) | — | Google AI Studio 키 |
| `AI_PROVIDER` | | `gemini` | `claude` 로 바꾸면 Claude 사용 |
| `ANTHROPIC_API_KEY` | Claude 사용 시 | — | Anthropic 키 |
| `GEMINI_MODEL` | | `gemini-2.5-flash` | 더 새로운 Flash 모델이 나오면 이름만 바꾸기 |
| `CLAUDE_MODEL` | | `claude-haiku-5-5` | |
| `BABY_BIRTH` | | `2026-06-18` | 개월 수 계산용 |
| `ALLOWED_ORIGIN` | | `*` | 앱 주소로 제한 |

## 6단계. 프론트엔드 설정

`web/index.html` 을 메모장(또는 GitHub 웹 편집기)으로 열고 `CONFIG` 부분 두 줄만 바꾸기:

```js
const CONFIG = {
  SUPABASE_URL: 'https://abcdefgh.supabase.co',     // 3단계 Project URL
  SUPABASE_KEY: 'sb_publishable_xxxxxxxx',          // 3단계 Publishable(anon) 키
  BABY_NAME: '우리 아기',                             // 아기 이름(선택)
  BABY_BIRTH: '2026-06-18',
  ...
```

## 7단계. 무료 배포

### 방법 A — GitHub Pages (가장 쉬움)

1. https://github.com 로그인 → 오른쪽 위 **＋** → **New repository**
2. 이름 `baby-food`, **Public** 선택 (무료 Pages는 Public 저장소만 가능) → **Create repository**
3. **uploading an existing file** 링크 클릭 → `web` 폴더 **안의** 파일 5개
   (`index.html`, `manifest.webmanifest`, `icon-180.png`, `icon-192.png`, `icon-512.png`)를 드래그 → **Commit changes**
4. 저장소 **Settings** → 왼쪽 **Pages** → Source: **Deploy from a branch** → Branch **main** / **/(root)** → **Save**
5. 1~2분 뒤 같은 화면 위쪽에 주소가 뜸: `https://내아이디.github.io/baby-food/`
6. 수정할 때: 저장소에서 `index.html` 클릭 → ✏️ 연필 → 수정 → Commit → 1분 뒤 자동 반영

> Public 저장소라 코드가 보이지만, 코드 안에는 공개용 키만 있고 데이터는 PIN+RLS로 보호됩니다.

### 방법 B — Vercel (저장소를 Private로 두고 싶을 때)

1. 위 1~3번과 같되 저장소를 **Private** 으로 만들기
2. https://vercel.com → **Continue with GitHub** 로 가입
3. **Add New… → Project** → `baby-food` 저장소 **Import**
4. Framework Preset: **Other**, 나머지 그대로 → **Deploy**
5. `https://baby-food-xxxx.vercel.app` 주소 생성. 이후 GitHub에서 파일을 고치면 자동 재배포

## 8단계. 아이폰 홈 화면에 추가 (엄마·아빠 각각)

1. 아이폰 **Safari** 로 배포 주소 열기 (크롬 X — 반드시 사파리)
2. 아래쪽 **공유 버튼(□↑)** 탭
3. 아래로 스크롤 → **홈 화면에 추가** → 이름 `이유식` → **추가**
4. 홈 화면의 🍼 아이콘으로 실행 → 가족 PIN 4자리 입력 (한 번만 하면 기기에 저장)
5. 두 폰 모두 같은 PIN 입력 → 한쪽에서 기록하면 다른 쪽에 바로 반영됩니다
   (상단 이름 옆 **초록 점** = 실시간 연결됨. 회색이어도 앱을 다시 열거나 1분마다 자동 새로고침됩니다)

---

## 사용법 요약

| 탭 | 기능 |
|---|---|
| 🥣 기록 | 날짜·끼니(오전/오후/저녁)·큐브 선택(누를 때마다 +1)·양(mL/g)·반응·메모. 저장 시 큐브 재고 자동 차감. 기록 삭제 시 큐브 재고 복원. 기한 임박 큐브 경고 배너 |
| 🧊 큐브 | 재료명·조리일·개수·냉동/냉장 → 보관 기한 자동 계산(냉동 14일/냉장 2일, 수정 가능). `−`/`＋` 수동 조절. 카드 탭 → 수정/삭제 |
| 🩺 알레르기 | 첫 도입일, 1·2·3일차 체크(3일 모두 체크 + 반응 없음 → 자동 '통과'), 반응 선택 시 자동 '주의'. 처음 쓰는 큐브로 기록하면 관찰 시작을 제안 |
| ✨ AI 추천 | 남은 큐브·최근 반응·알레르기 상태를 서버에서 모아 3~5일 식단표 생성. 결과는 두 폰에서 함께 보임 |
| 📖 가이드 | 현재 개월 수 단계 강조(초기/중기/후기/완료기), 고위험 식품 도입 팁, 큐브 보관 기간 |
| 📋 (상단) | 큐브 재고·최근 7일 기록·알레르기 통과/관찰/주의 재료를 AI 채팅에 붙여넣기 좋은 텍스트로 원클릭 복사 |

## 문제 해결

| 증상 | 해결 |
|---|---|
| "index.html의 CONFIG에…" 메시지 | 6단계 URL·키 입력 확인 |
| PIN이 계속 틀리다고 나옴 | schema.sql 맨 아래 PIN 블록을 원하는 PIN으로 다시 Run |
| "PIN 시도 횟수 초과" | 10분 기다리기 |
| AI 추천 시 `401` / `Invalid JWT` | 5단계 4번: 함수의 JWT 검증 끄기 (`--no-verify-jwt`) |
| AI 추천 시 `GEMINI_API_KEY secret이 없습니다` | 5단계 Secrets 등록 후 다시 시도 |
| AI 추천 시 모델 오류(404) | `GEMINI_MODEL` 을 현재 제공되는 Flash 모델명으로 변경 |
| 초록 점이 안 켜짐 | Project Settings → Realtime → "Allow public access"(공개 채널 허용) 켜기. 꺼져 있어도 1분마다·앱 열 때 동기화됨 |
| 앱 수정이 폰에 안 보임 | 홈 화면 앱을 완전히 닫았다가 다시 열기 (GitHub Pages는 반영까지 1~2분) |

> 가이드 탭과 AI 추천은 일반적인 국내 이유식 가이드를 요약한 참고 정보입니다. 아기 상태에 따라 소아과와 상담하세요.
