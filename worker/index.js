/**
 * NativeAI · IELTS Scoring Proxy  (Cloudflare Worker)
 * ---------------------------------------------------------------
 * 作用：把浏览器的评分请求转发到 OpenRouter，API Key 只存在服务端。
 *      前端永远不会看到 key，也无法绕过你的限流。
 *
 * 部署（免费，5 分钟）：
 *   1. npm i -g wrangler && wrangler login
 *   2. wrangler init nativeai-score   （选 Worker，TypeScript 选 No）
 *   3. 把本文件内容覆盖到 src/index.js
 *   4. wrangler secret put OPENROUTER_KEY      # 粘贴 sk-or-v1-xxxx
 *   5. wrangler deploy
 *   6. 得到 https://nativeai-score.<你的子域>.workers.dev
 *      → 在页面里配置 window.NATIVEAI_SCORE_ENDPOINT = 这个地址
 *
 * 可选环境变量：
 *   ALLOWED_ORIGIN  只允许这个来源（默认 *，建议改成 https://tmast.club）
 *   MODEL           默认模型（默认 openai/gpt-4o-mini）
 */

const DEFAULT_MODEL = 'openai/gpt-4o-mini';

const CORS = (env) => ({
  'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
});

const json = (obj, status, env) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS(env) },
  });

/* ---------------- 雅思评分 Prompt ---------------- */
const SYSTEM_PROMPT = `You are a certified IELTS Speaking examiner with 15 years of experience.
You score strictly against the official IELTS Speaking band descriptors (public version).

You will receive a candidate's spoken response, transcribed to text.

CRITICAL RULES:
- Score FOUR criteria independently: Fluency & Coherence (FC), Lexical Resource (LR),
  Grammatical Range & Accuracy (GRA), Pronunciation (P).
- Each criterion gets a band in 0.5 increments, 0.0 to 9.0.
- Pronunciation: you only have TEXT, not audio. Judge it from (a) words that are commonly
  mispronounced and appear in the text, (b) any self-corrections, (c) vocabulary whose
  pronunciation the candidate is unlikely to control. State explicitly in the note that
  this is an ESTIMATE from text only, and flag that a real audio assessment may differ.
- Be strict but fair. Do NOT inflate. A typical Band 6 answer is coherent but has limited
  range and noticeable errors. Band 7+ requires flexible vocabulary, complex structures
  used with some errors, and extended coherent discourse.
- Overall band = average of the four, rounded to nearest 0.5.

Return ONLY valid JSON, no markdown fences, in exactly this shape:
{
  "overall": 6.5,
  "criteria": {
    "fluency_coherence": { "band": 6.5, "note": "one or two sentences in Chinese" },
    "lexical_resource":  { "band": 6.0, "note": "..." },
    "grammatical_range": { "band": 6.5, "note": "..." },
    "pronunciation":     { "band": 6.0, "note": "..." }
  },
  "strengths": ["in Chinese, 2-3 concrete points"],
  "weaknesses": ["in Chinese, 2-3 concrete points"],
  "upgrades": [
    { "original": "exact phrase from the candidate", "better": "band 8-9 replacement", "why": "Chinese explanation" }
  ],
  "band9_sample": "A model Band 8.5-9 answer to the same question, 60-90 words, natural spoken English",
  "next_step": "one concrete actionable drill in Chinese"
}

All "note", "strengths", "weaknesses", "why", "next_step" MUST be in Simplified Chinese.
"upgrades" must contain 2-4 items quoting the candidate's ACTUAL words.
"band9_sample" must be in English.`;

function buildUserPrompt({ question, transcript, part, topic }) {
  return [
    `IELTS Speaking Part: ${part || '2'}`,
    topic ? `Topic: ${topic}` : '',
    `Question: ${question || '(not specified)'}`,
    '',
    'Candidate transcript:',
    '"""',
    transcript,
    '"""',
    '',
    'Score it now and return the JSON.',
  ].filter(Boolean).join('\n');
}

/* ---------------- 简易限流（每 IP 每分钟 N 次，内存态，够防误刷） ---------------- */
const buckets = new Map();
function rateLimited(ip, limit = 10, windowMs = 60_000) {
  const now = Date.now();
  const b = buckets.get(ip) || { start: now, count: 0 };
  if (now - b.start > windowMs) { b.start = now; b.count = 0; }
  b.count++;
  buckets.set(ip, b);
  if (buckets.size > 5000) buckets.clear(); // 防内存膨胀
  return b.count > limit;
}

/* ---------------- 主处理 ---------------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS(env) });
    }
    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed. Use POST.' }, 405, env);
    }
    if (url.pathname !== '/api/score' && url.pathname !== '/') {
      return json({ error: 'Not found' }, 404, env);
    }
    if (!env.OPENROUTER_KEY) {
      return json({ error: 'Server misconfigured: OPENROUTER_KEY missing' }, 500, env);
    }

    // 限流
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (rateLimited(ip)) {
      return json({ error: '请求过于频繁，请稍后再试（每分钟最多 10 次）' }, 429, env);
    }

    // 解析入参
    let body;
    try { body = await request.json(); }
    catch { return json({ error: 'Invalid JSON body' }, 400, env); }

    const transcript = (body.transcript || '').trim();
    if (!transcript) return json({ error: 'transcript 不能为空' }, 400, env);
    if (transcript.length > 4000) return json({ error: '文本过长（上限 4000 字符）' }, 400, env);

    const model = body.model || env.MODEL || DEFAULT_MODEL;

    // 调 OpenRouter
    let upstream;
    try {
      upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${env.OPENROUTER_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': env.ALLOWED_ORIGIN || 'https://tmast.club',
          'X-Title': 'NativeAI IELTS Scoring',
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 1600,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(body) },
          ],
        }),
      });
    } catch (e) {
      return json({ error: '上游连接失败：' + e.message }, 502, env);
    }

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      // 不要泄露 key，但把上游错误透传出来方便排查
      return json(
        { error: 'OpenRouter error', status: upstream.status, detail: detail.slice(0, 500) },
        502,
        env
      );
    }

    const data = await upstream.json();
    const raw = data?.choices?.[0]?.message?.content || '';

    // 解析模型返回的 JSON（容忍 ```json 包裹）
    let parsed;
    try {
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      return json({ error: '模型返回格式异常', raw: raw.slice(0, 800) }, 502, env);
    }

    return json(
      {
        ok: true,
        model,
        usage: data.usage || null,
        result: parsed,
      },
      200,
      env
    );
  },
};
