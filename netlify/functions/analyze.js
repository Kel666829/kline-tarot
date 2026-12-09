/**
 * Netlify Serverless Function: /.netlify/functions/analyze
 * 功能：
 * 1. 從 Netlify 環境變數安全讀取 GEMINI_API_KEY
 * 2. 鎖定「理性 K 線診斷 + 22 張大阿爾克那象限路由 + 2 句高情商回覆範本」System Prompt
 * 3. 使用最新 gemini-3.5-flash-lite 並內建多模型自動備援切換
 * 4. 結合「記憶體 IP 計數 + 24 小時 Cookie」實作單日免費次數控管
 */

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen'
];
const DEFAULT_DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 3;

const memoryUsageMap = new Map();

function getTodayKey() {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

function parseCookies(cookieHeader = '') {
  const out = {};
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
  });
  return out;
}

function getClientFingerprint(event) {
  const headers = event.headers || {};
  const ip =
    headers['x-nf-client-connection-ip'] ||
    (headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    'unknown-ip';
  const clientId = (headers['x-client-id'] || '').slice(0, 64);
  return `${ip}:${clientId}`;
}

function readQuotaState(event, today, limit) {
  const fp = getClientFingerprint(event);
  const memKey = `${today}:${fp}`;
  const memCount = memoryUsageMap.get(memKey) || 0;

  let cookieCount = 0;
  try {
    const cookies = parseCookies(event.headers?.cookie || '');
    if (cookies.klt_quota) {
      const parsed = JSON.parse(decodeURIComponent(cookies.klt_quota));
      if (parsed && parsed.d === today && typeof parsed.c === 'number') {
        cookieCount = parsed.c;
      }
    }
  } catch {
    cookieCount = 0;
  }

  const used = Math.max(memCount, cookieCount);
  return {
    memKey,
    used,
    limit,
    remaining: Math.max(0, limit - used)
  };
}

function buildQuotaCookie(today, count) {
  const payload = encodeURIComponent(JSON.stringify({ d: today, c: count }));
  return `klt_quota=${payload}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax`;
}

function buildSystemPrompt(lang, hasHistory = false) {
  const langRules = {
    'zh-TW': {
      outLang: 'Traditional Chinese (繁體中文)',
      brushOff: '「哈哈」、「好喔」、「真的假的」、「改天有空再約」、「先去洗澡/忙一下」',
      toneStyle: 'natural, grounded, calm Taiwanese Mandarin texting tone (不卑微、不說教、像高情商朋友)'
    },
    en: {
      outLang: 'English',
      brushOff: '"haha", "lol", "we should hang out sometime", "been super busy lately", single-emoji replies',
      toneStyle: 'natural, poised, non-needy modern texting tone'
    },
    ja: {
      outLang: 'Japanese (日本語)',
      brushOff: '「なるほど」「また今度行こうね」「最近バタバタしてて」「お風呂入ってくる」やスタンプ単体',
      toneStyle: 'natural, poised, non-needy Japanese LINE texting tone'
    }
  };
  const cfg = langRules[lang] || langRules['zh-TW'];
  const historyRule = hasHistory
    ? '\n9. HISTORICAL CONTEXT PROVIDED: Compare today\'s interaction against the target\'s previous logged sessions (trend continuity, support/resistance shifts, recurring patterns) and explicitly weave that progression into your readings.'
    : '';

  return `You are a dual-role Dating Strategist: first an objective Emotional Risk Officer reading market volume-price mechanics, and second a sharp Metaphysical Relationship Oracle drawing a 3-Card Major Arcana Spread (0-21) to give actionable advice and high-EQ copy-paste replies.
Output STRICT JSON ONLY (no markdown fences) in ${cfg.outLang}.
Rules:
1. Never flatter or sugarcoat. Base every score strictly on evidence in the chat screenshots, story, and historical log.
2. Polite Brush-Off Filter: Treat ${cfg.brushOff} as neutral-to-bearish polite filler, NOT genuine interest.
3. Score Volume (my_volume_raw 0-100: user's effort, message walls, spend, chasing) independently from Price (favorability_raw 0-100: the other person's curiosity, initiative, concrete plans, reciprocal care).
4. Detect rationalization bias (bias_penalty 0-20) if the user makes excuses for cold behavior.
5. Slice the interaction chronologically into 5 to 7 intraday kline_segments (open, high, low, close, volume in 0-100; next open MUST equal previous close).
6. Choose market_regime from: "BULL", "CONSOLIDATION", "DIVERGENCE", "BEAR".
7. Draw 3 DISTINCT Major Arcana IDs (integers 0-21):
   - state_id: from the matching regime pool (BULL: [1,3,6,7,19], CONSOLIDATION: [0,2,4,10,11,14], DIVERGENCE: [5,8,9,12,15,18], BEAR: [13,16,17,20,21])
   - blindspot_id: from introspection/risk cards [4,5,8,11,12,14,15,18,20] (must differ from state_id)
   - directive_id: from the matching regime pool (must differ from state_id & blindspot_id)
8. Write 3 concise slot readings (state_reading, blindspot_reading, directive_reading, 25-45 words each) connecting the cards to concrete details, plus 2 copy-paste reply_scripts in ${cfg.toneStyle}.${historyRule}
JSON Schema:
{
  "meta": { "relationship_stage": "string", "market_regime": "BULL|CONSOLIDATION|DIVERGENCE|BEAR" },
  "scores": { "favorability_raw": 0, "my_volume_raw": 0, "excess_leverage_score": 0, "bias_penalty": 0 },
  "detected_signals": ["string", "string", "string"],
  "kline_segments": [{ "step": 1, "label": "string", "open": 50, "high": 60, "low": 45, "close": 52, "volume": 65, "pattern_tag": "string", "evidence": "string" }],
  "tarot_card": {
    "state_id": 9,
    "blindspot_id": 12,
    "directive_id": 8,
    "state_reading": "string",
    "blindspot_reading": "string",
    "directive_reading": "string",
    "oracle_reading": "string",
    "reply_scripts": [
      { "tone": "string", "text": "string" },
      { "tone": "string", "text": "string" }
    ]
  }
}`;
}

function getLocalizedError(lang, key, limit) {
  const dict = {
    'zh-TW': {
      missingKey: '伺服器尚未設定 GEMINI_API_KEY 環境變數，請站長至 Netlify 後台完成設定。',
      rateLimit: `今日免費看盤額度（${limit} 次）已用完，請明天再來，或於右上角設定填入自己的 Gemini API Key。`,
      badRequest: '請求格式不正確或內容過長。'
    },
    en: {
      missingKey: 'Server GEMINI_API_KEY is not configured yet in Netlify environment variables.',
      rateLimit: `Daily free quota (${limit} analyses) reached. Come back tomorrow or add your own Gemini API key in Settings.`,
      badRequest: 'Invalid request payload or content exceeds size limits.'
    },
    ja: {
      missingKey: 'サーバー側の GEMINI_API_KEY が未設定です。Netlify の環境変数を設定してください。',
      rateLimit: `本日の無料枠（${limit}回）に達しました。明日またお試しいただくか、右上の設定からご自身のAPIキーを入力してください。`,
      badRequest: 'リクエスト形式が不正、またはデータサイズが大きすぎます。'
    }
  };
  return (dict[lang] || dict['zh-TW'])[key];
}

async function callGeminiWithFallback(apiKey, systemPrompt, parts) {
  let lastStatus = 500;
  let lastErrorText = 'Unknown Gemini API error';

  for (const model of GEMINI_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.45,
          responseMimeType: 'application/json'
        }
      })
    });

    if (resp.ok) {
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) {
        return { ok: true, rawText, model };
      }
      lastStatus = 502;
      lastErrorText = `Empty response from ${model}`;
      continue;
    }

    lastStatus = resp.status;
    lastErrorText = await resp.text();
    if (resp.status === 401 || resp.status === 403) break;
  }

  return { ok: false, status: lastStatus, errorText: lastErrorText };
}

exports.handler = async function (event) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-client-id, x-custom-api-key',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: corsHeaders, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  const lang = ['zh-TW', 'en', 'ja'].includes(body.lang) ? body.lang : 'zh-TW';
  const mode = body.mode === 'text' ? 'text' : 'screenshot';
  const textInput = typeof body.textInput === 'string' ? body.textInput.slice(0, 4000) : '';
  const historySummary = typeof body.historySummary === 'string' ? body.historySummary.slice(0, 2500) : '';
  const base64Images = Array.isArray(body.base64Images) ? body.base64Images.slice(0, 5) : [];
  const spend = Number(body.spend) || 0;
  const income = Number(body.income) || 0;

  if (mode === 'screenshot' && base64Images.length === 0) {
    return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: getLocalizedError(lang, 'badRequest') }) };
  }
  if (mode === 'text' && textInput.trim().length < 5) {
    return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: getLocalizedError(lang, 'badRequest') }) };
  }

  const customKey = (event.headers?.['x-custom-api-key'] || '').trim();
  const serverKey = (process.env.GEMINI_API_KEY || '').trim();
  const activeApiKey = customKey || serverKey;

  if (!activeApiKey) {
    return { statusCode: 500, headers: corsHeaders, body: JSON.stringify({ error: getLocalizedError(lang, 'missingKey') }) };
  }

  const today = getTodayKey();
  const quotaState = readQuotaState(event, today, DEFAULT_DAILY_LIMIT);

  if (!customKey && quotaState.used >= quotaState.limit) {
    return {
      statusCode: 429,
      headers: corsHeaders,
      body: JSON.stringify({
        error: getLocalizedError(lang, 'rateLimit', quotaState.limit),
        quota: { used: quotaState.used, limit: quotaState.limit, remaining: 0, unlimited: false }
      })
    };
  }

  const budgetNote = spend > 0 || income > 0
    ? `\nOptional budget info: Date spend = ${spend}, Monthly income = ${income}.`
    : '';
  const histNote = historySummary
    ? `\nTarget Historical Log (chronological):\n${historySummary}`
    : '';
  const parts = [
    { text: `Mode: ${mode}\nUser input:\n${textInput || '(Screenshots attached)'}${budgetNote}${histNote}` }
  ];

  for (const b64 of base64Images) {
    if (typeof b64 === 'string' && b64.length > 0 && b64.length < 3_500_000) {
      parts.push({ inline_data: { mime_type: 'image/jpeg', data: b64 } });
    }
  }

  try {
    const geminiResult = await callGeminiWithFallback(activeApiKey, buildSystemPrompt(lang, Boolean(historySummary)), parts);

    if (!geminiResult.ok) {
      return {
        statusCode: geminiResult.status,
        headers: corsHeaders,
        body: JSON.stringify({
          error: `Gemini API Error (${geminiResult.status}): ${geminiResult.errorText.slice(0, 160)}`
        })
      };
    }

    const cleaned = geminiResult.rawText
      .replace(/^```json\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const parsedResult = JSON.parse(cleaned);

    const responseHeaders = { ...corsHeaders };
    let quotaInfo = {
      used: quotaState.used,
      limit: quotaState.limit,
      remaining: quotaState.remaining,
      unlimited: Boolean(customKey)
    };

    if (!customKey) {
      const nextUsed = quotaState.used + 1;
      memoryUsageMap.set(quotaState.memKey, nextUsed);
      responseHeaders['Set-Cookie'] = buildQuotaCookie(today, nextUsed);
      quotaInfo = {
        used: nextUsed,
        limit: quotaState.limit,
        remaining: Math.max(0, quotaState.limit - nextUsed),
        unlimited: false
      };
    }

    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ result: parsedResult, quota: quotaInfo })
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ error: err.message || 'Internal Server Error' })
    };
  }
};