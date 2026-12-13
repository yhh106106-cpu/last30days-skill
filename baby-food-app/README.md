# 🍼 우리 아기 이유식 — 가족 공동 관리 웹앱

아이폰 사파리 '홈 화면에 추가'로 엄마·아빠가 같은 데이터를 실시간으로 함께 기록하는 이유식 관리 앱.

```
baby-food-app/
├── supabase/
│   └── schema.sql        ① Supabase SQL Editor에 붙여넣을 테이블 + 보안 정책 + 가족 PIN
└── web/                  ② 배포할 웹앱 (이 폴더 안의 파일 5개를 그대로 올리면 됨)
    ├── index.html
    ├── manifest.webmanifest
    └── icon-180.png / icon-192.png / icon-512.png
```

## 기능

| 탭 | 기능 |
|---|---|
| 🥣 기록 | 날짜·끼니(오전/오후/저녁), 큐브 선택(누를 때마다 +1) 또는 메뉴 직접 입력, 먹은 양(mL/g), 반응(잘 먹음/보통/거부), 메모. **저장 시 큐브 재고 자동 차감**, 기록 삭제 시 재고 복원. 보관 기한 임박 큐브 경고 |
| 🧊 큐브 | 재료명·조리일·총 개수·냉동/냉장 → 보관 기한 자동 계산(냉동 14일 / 냉장 2일, 수정 가능). `−`/`＋` 수동 조절. 카드를 누르면 수정·삭제 |
| 🩺 알레르기 | 첫 도입일, 1·2·3일차 체크(3일 모두 체크 + 반응 없음 → 자동 '통과'), 반응을 고르면 자동 '주의'. 처음 쓰는 큐브로 기록하면 관찰 시작을 제안 |
| 📖 가이드 | 현재 개월 수에 맞는 단계(초기/중기/후기/완료기) 강조, 고위험 식품 도입 팁, 큐브 보관 기간 |
| 📋 (화면 위) | 큐브 재고·최근 7일 기록·알레르기 통과/관찰/주의 재료를 한 번에 복사 → ChatGPT·Gemini·Claude 채팅창에 붙여넣고 식단을 물어보면 됨 |

화면 맨 위에는 오늘 기준 **생후 ○개월 ○일**, 태어난 지 며칠째인지, 다음 단계까지 남은 날이 자동으로 표시됩니다.

## 보안 구조

| 무엇 | 어디에 | 공개 여부 |
|---|---|---|
| Supabase URL · Publishable(anon) 키 | `index.html` | 공개돼도 OK (원래 공개용 키) |
| 가족 PIN | DB의 비공개 영역에 **해시로만** 저장, 각 폰에 한 번 입력 후 기억 | 비공개 |
| secret / service_role 키 | 어디에도 넣지 않음 | — |

- 모든 테이블에 보안 정책(RLS)이 걸려 있어 PIN이 틀리면 읽기·쓰기가 모두 막힙니다.
- 잠금 화면 PIN 입력은 10분에 10번까지만 허용됩니다.
- ⚠️ 4자리 PIN은 "가족 전용 잠금" 수준이에요. 앱 주소는 가족끼리만 공유하세요.

---

# 전체 설치 과정 (약 20분, 모두 무료)

## 1단계. Supabase 가입 + 프로젝트 만들기

1. https://supabase.com 접속 → **Start your project** → **Continue with GitHub** 로 가입
2. **New project** 클릭
   - Name: `baby-food`
   - Database Password: 아무거나 (메모해 두기, 앱에는 안 씀)
   - Region: **Northeast Asia (Seoul)**
3. **Create new project** → 1~2분 기다리기

## 2단계. 테이블 만들기 (SQL 붙여넣기)

1. 왼쪽 메뉴 **SQL Editor** → **New query**
2. 이 저장소의 `supabase/schema.sql` 내용을 **전부** 복사해서 붙여넣기
3. 맨 아래쪽 `s || '0000'` 의 **`0000`을 우리 가족 PIN 4자리로 바꾸기** (예: `s || '0618'`)
4. 오른쪽 아래 **Run** → `Success. No rows returned` 가 나오면 성공
5. 왼쪽 **Table Editor**에 `cubes`, `meals`, `allergy_tests` 3개가 보이면 OK

> **PIN을 바꾸고 싶을 때:** SQL Editor에서 schema.sql 맨 아래 `insert into private.family_secret ...` 블록만 새 PIN으로 다시 Run → 두 폰에서 새 PIN을 한 번씩 입력하면 됩니다.

## 3단계. 주소와 키 복사

1. 왼쪽 아래 ⚙️ **Project Settings** → **API Keys** (또는 **Data API / API**)
2. 메모장에 두 가지 복사
   - **Project URL**: `https://abcdefgh.supabase.co` 형태
   - **Publishable key**: `sb_publishable_...` 형태 (예전 화면이면 **anon public** 키 `eyJ...`)
3. ❌ `secret` / `service_role` 키는 절대 쓰지 마세요.

## 4단계. index.html에 주소·키 넣기

`web/index.html` 을 열어 아래쪽 `CONFIG` 부분에서 **두 줄만** 바꿉니다. (GitHub 웹에서 ✏️ 연필 버튼으로 바로 고쳐도 됩니다.)

```js
const CONFIG = {
  SUPABASE_URL: 'https://abcdefgh.supabase.co',   // ← 3단계 Project URL
  SUPABASE_KEY: 'sb_publishable_xxxxxxxx',        // ← 3단계 Publishable 키
  BABY_NAME: '우리 아기',                           // (선택) 아기 이름
  BABY_BIRTH: '2026-06-18',
  ...
```

## 5단계. GitHub Pages로 배포 (무료 주소 만들기)

1. https://github.com 로그인 → 오른쪽 위 **＋** → **New repository**
2. Repository name: `baby-food`, **Public** 선택 (무료 Pages는 Public 저장소만 가능) → **Create repository**
3. 화면의 **uploading an existing file** 링크 클릭
4. `web` 폴더 **안의** 파일 5개를 드래그해서 올리기
   `index.html`, `manifest.webmanifest`, `icon-180.png`, `icon-192.png`, `icon-512.png`
5. 아래 **Commit changes** 클릭
6. 저장소 위쪽 **Settings** → 왼쪽 **Pages**
   - Source: **Deploy from a branch**
   - Branch: **main** / **/(root)** → **Save**
7. 1~2분 뒤 새로고침하면 위쪽에 주소가 뜹니다 → `https://내아이디.github.io/baby-food/`
8. 컴퓨터에서 그 주소를 열어 PIN 화면이 나오면 성공!

> Public 저장소라 코드가 보이지만, 코드 안에는 공개용 키만 있고 데이터는 PIN과 보안 정책으로 보호됩니다.
> **나중에 수정할 때:** 저장소에서 `index.html` 클릭 → ✏️ 연필 → 수정 → **Commit changes** → 1~2분 뒤 자동 반영.

<details>
<summary>저장소를 비공개(Private)로 두고 싶다면 — Vercel</summary>

1. 위 1~5번과 같되 저장소를 **Private** 으로 만들기
2. https://vercel.com → **Continue with GitHub** 로 가입
3. **Add New… → Project** → `baby-food` 저장소 **Import**
4. Framework Preset: **Other**, 나머지 그대로 → **Deploy**
5. `https://baby-food-xxxx.vercel.app` 주소 생성 (이후 GitHub에서 고치면 자동 재배포)
</details>

## 6단계. 아이폰 홈 화면에 추가 (엄마·아빠 각각)

1. 아이폰 **Safari** 로 배포 주소 열기 (크롬 말고 꼭 사파리)
2. 아래쪽 **공유 버튼 (□↑)** 누르기
3. 메뉴를 내려서 **홈 화면에 추가** → 이름 `이유식` → **추가**
4. 홈 화면의 🍼 아이콘으로 실행 → **가족 PIN 4자리** 입력 (한 번만 하면 기억함)
5. 아내 폰에서도 1~4 똑같이 → 한쪽에서 기록하면 다른 폰에도 바로 반영됩니다
   (화면 위 이름 옆 **초록 점** = 실시간 연결 중. 회색이어도 앱을 다시 열 때와 1분마다 자동으로 맞춰집니다)

## 끝! 처음 쓰는 순서 추천

1. 🧊 **큐브** 탭 → 만들어 둔 큐브 등록 (재료, 조리일, 개수)
2. 🩺 **알레르기** 탭 → 이미 먹여 본 재료는 3일 체크해서 '통과'로 등록
3. 🥣 **기록** 탭 → 먹일 때마다 큐브를 골라 기록 (재고 자동 차감)
4. 식단이 고민될 땐 📋 버튼 → AI 채팅창에 붙여넣고 "이 재고로 4일치 식단 짜줘"

---

## 문제 해결

| 증상 | 해결 |
|---|---|
| "index.html의 CONFIG에 Supabase URL과 키를 넣어 주세요" | 4단계 URL·키 입력 확인 (따옴표 안에 정확히) |
| PIN이 계속 틀리다고 나옴 | 2단계 3번의 PIN을 확인하고 PIN 블록 다시 Run |
| "PIN 시도 횟수 초과" | 10분 기다리기 |
| "불러오기 실패" / "연결 오류" | URL·키를 다시 복사해 넣기, Supabase 프로젝트가 일시정지(Paused) 상태인지 확인 |
| 초록 점이 안 켜짐 | Project Settings → Realtime → 공개 채널 허용(Allow public access) 켜기. 꺼져 있어도 1분마다·앱 열 때 동기화됨 |
| 고친 내용이 폰에 안 보임 | 홈 화면 앱을 완전히 닫았다가 다시 열기 (GitHub Pages는 반영까지 1~2분) |

> 💤 Supabase 무료 프로젝트는 **1주일 넘게 아무도 안 쓰면 일시정지**될 수 있어요. 매일 기록하면 문제없고, 멈췄다면 Supabase 대시보드에서 **Restore project** 를 누르면 데이터 그대로 돌아옵니다.

> 가이드 탭은 일반적인 국내 이유식 가이드를 요약한 참고 정보입니다. 아기 상태에 따라 소아과와 상담하세요.
