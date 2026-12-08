// Supabase Edge Function: meal-plan
// 남은 큐브 재고 + 최근 반응 + 알레르기 상태를 DB에서 직접 읽어 AI에게 보내고,
// 3~5일치 식단표(JSON)를 돌려준다. API 키는 Supabase Secrets에만 존재한다.
//
// 필요한 Secrets:
//   GEMINI_API_KEY      (기본, AI_PROVIDER=gemini)
//   ANTHROPIC_API_KEY   (선택, AI_PROVIDER=claude 일 때)
//   AI_PROVIDER         gemini | claude          (기본 gemini)
//   GEMINI_MODEL        기본 gemini-2.5-flash
//   CLAUDE_MODEL        기본 claude-haiku-5-5
//   BABY_BIRTH          기본 2026-06-18
//   ALLOWED_ORIGIN      (선택) 예: https://내아이디.github.io  — 비우면 모든 출처 허용

import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string, d = "") => Deno.env.get(k) ?? d;

const cors = {
  "Access-Control-Allow-Origin": env("ALLOWED_ORIGIN", "*"),
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-family-pin",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });

function kstToday(): Date {
  const now = new Date(Date.now() + 9 * 3600_000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
const ymd = (d: Date) => d.toISOString().slice(0, 10);

function babyAge(birthStr: string, today: Date) {
  const b = new Date(birthStr + "T00:00:00Z");
  let months = (today.getUTCFullYear() - b.getUTCFullYear()) * 12 +
    (today.getUTCMonth() - b.getUTCMonth());
  if (today.getUTCDate() < b.getUTCDate()) months--;
  const anchor = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + months, b.getUTCDate()));
  const days = Math.round((today.getTime() - anchor.getTime()) / 86400_000);
  const stage = months < 7 ? "초기" : months < 9 ? "중기" : months < 12 ? "후기" : "완료기";
  return { months, days, stage };
}

const REACTION: Record<string, string> = { good: "잘 먹음", normal: "보통", refuse: "거부" };
const STATUS: Record<string, string> = { pass: "통과", watching: "관찰중", caution: "주의" };

async function callGemini(prompt: string): Promise<string> {
  const key = env("GEMINI_API_KEY");
  if (!key) throw new Error("GEMINI_API_KEY secret이 없습니다.");
  const model = env("GEMINI_MODEL", "gemini-2.5-flash");
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.6, responseMimeType: "application/json" },
      }),
    },
  );
  const data = await r.json();
  if (!r.ok) throw new Error(`Gemini 오류 ${r.status}: ${data?.error?.message ?? ""}`);
  return (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
}

async function callClaude(prompt: string): Promise<string> {
  const key = env("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY secret이 없습니다.");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: env("CLAUDE_MODEL", "claude-haiku-5-5"),
      max_tokens: 4000,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Claude 오류 ${r.status}: ${data?.error?.message ?? ""}`);
  return (data?.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
}

function extractJson(text: string) {
  const s = text.indexOf("{");
  const e = text.lastIndexOf("}");
  if (s < 0 || e <= s) return null;
  try {
    return JSON.parse(text.slice(s, e + 1));
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    const pin = req.headers.get("x-family-pin") ?? "";
    // 가족 PIN 헤더를 그대로 전달 → DB의 RLS가 그대로 적용됨
    const sb = createClient(
      env("SUPABASE_URL"),
      env("SUPABASE_ANON_KEY") || env("SUPABASE_SERVICE_ROLE_KEY"),
      { global: { headers: { "x-family-pin": pin } }, auth: { persistSession: false } },
    );

    const { data: ok } = await sb.rpc("family_ok");
    if (ok !== true) return json({ error: "가족 PIN이 올바르지 않습니다." }, 401);

    const body = await req.json().catch(() => ({}));
    const nDays = Math.min(5, Math.max(3, Number(body?.days) || 4));
    const extra = String(body?.request ?? "").slice(0, 300);

    const today = kstToday();
    const since = new Date(today.getTime() - 14 * 86400_000);
    const age = babyAge(env("BABY_BIRTH", "2026-06-18"), today);

    const [cubesR, mealsR, allergyR] = await Promise.all([
      sb.from("cubes").select("name,remaining,storage,expires_on,cube_size")
        .gt("remaining", 0).gte("expires_on", ymd(today)).order("expires_on"),
      sb.from("meals").select("eaten_on,slot,menu,amount,unit,reaction,memo")
        .gte("eaten_on", ymd(since)).order("eaten_on", { ascending: false }).limit(60),
      sb.from("allergy_tests").select("ingredient,status,reactions,first_date"),
    ]);
    for (const r of [cubesR, mealsR, allergyR]) if (r.error) throw r.error;

    const cubes = cubesR.data ?? [];
    if (cubes.length === 0) {
      return json({ error: "남은(기한 내) 큐브가 없습니다. 큐브를 먼저 등록해 주세요." }, 400);
    }

    const cubeLines = cubes.map((c) =>
      `- ${c.name}: ${c.remaining}개 (${c.storage === "freezer" ? "냉동" : "냉장"}, 기한 ${c.expires_on}${c.cube_size ? `, 1개=${c.cube_size}` : ""})`
    ).join("\n");
    const mealLines = (mealsR.data ?? []).map((m) =>
      `- ${m.eaten_on} ${m.slot} ${m.menu} ${m.amount ?? "?"}${m.unit} → ${REACTION[m.reaction] ?? m.reaction}${m.memo ? ` (${m.memo})` : ""}`
    ).join("\n") || "- (기록 없음)";
    const allergy = allergyR.data ?? [];
    const byStatus = (s: string) =>
      allergy.filter((a) => a.status === s).map((a) => a.ingredient).join(", ") || "없음";

    const startDate = new Date(today.getTime() + 86400_000);
    const prompt = `당신은 한국 소아청소년과 영양 가이드를 잘 아는 이유식 플래너입니다.
아기: 생후 ${age.months}개월 ${age.days}일, 현재 단계 "${age.stage}" 이유식.

[남은 큐브 재고 (이것만 사용)]
${cubeLines}

[최근 14일 기록과 반응]
${mealLines}

[알레르기 테스트]
- 통과: ${byStatus("pass")}
- 관찰중(3일 관찰 진행 중): ${byStatus("watching")}
- 주의(이상반응 있었음, 절대 사용 금지): ${byStatus("caution")}

${extra ? `[부모 추가 요청]\n${extra}\n` : ""}
[규칙]
1. ${ymd(startDate)}부터 ${nDays}일치, 하루 ${age.stage === "후기" || age.stage === "완료기" ? "3끼(오전·오후·저녁)" : "2끼(오전·오후)"} 식단을 짭니다.
2. 위 재고에 있는 큐브만 사용하고, 각 큐브의 총 사용량이 남은 개수를 넘지 않게 합니다. 기한이 임박한 큐브를 먼저 씁니다.
3. "주의" 재료는 절대 쓰지 않습니다. "관찰중" 재료는 관찰을 이어가도록 오전에 같은 양으로 배치합니다.
4. 거부했던 메뉴는 그대로 반복하지 말고, 잘 먹은 재료와 섞는 등 변형합니다.
5. 소고기 등 철분 재료를 매일 포함하려 노력합니다.
6. 새 재료는 재고에 없으므로 제안만 하되(newFood), 3일 간격·오전 도입 원칙을 지킵니다.
7. 양은 ${age.stage} 기준 1회 권장량으로 적습니다.

반드시 아래 JSON 형식으로만 답하세요(설명 문장 금지):
{"summary":"한두 문장 요약","days":[{"date":"YYYY-MM-DD","label":"1일차 (요일)","meals":[{"slot":"오전","menu":"메뉴명","cubes":[{"name":"재료","qty":1}],"amount":"60ml","tip":"짧은 팁"}]}],"cubeUsage":[{"name":"재료","use":2,"left":1}],"newFood":"다음에 도입해 볼 새 재료와 이유","cookNext":["다음에 만들어 둘 큐브"],"cautions":["주의사항"]}`;

    const provider = env("AI_PROVIDER", "gemini").toLowerCase();
    const raw = provider === "claude" ? await callClaude(prompt) : await callGemini(prompt);
    const plan = extractJson(raw);

    const { data: saved, error: saveErr } = await sb.from("ai_plans")
      .insert({ plan, raw: plan ? null : raw }).select("id,created_at").single();
    if (saveErr) console.error(saveErr);

    return json({ plan, raw: plan ? null : raw, id: saved?.id, created_at: saved?.created_at });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
