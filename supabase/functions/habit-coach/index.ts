// @ts-nocheck
// (gewone JavaScript zonder typeannotaties: Supabase hoeft hem niet te typechecken)
// Edge Function `habit-coach`: korte reflectie- en actieplan-dialoog via de Gemini API (docs/HABIT-COACH.md).
//
// Bewust één bestand, zonder imports: je kunt het in het Supabase-dashboard plakken, en de tests laden precies
// dit bestand (tests/coach/*). De code is gewone JavaScript; de .ts-extensie is alleen wat Supabase verwacht.
// Zet in het dashboard "Verify JWT" uit: de functie controleert de sessie en beheerdersstatus zelf (zoals calendar-feed).
//
// Geheimen (Edge Functions → Secrets), nooit in de repo:
//   GEMINI_API_KEY       de sleutel van Google AI Studio (verplicht)
//   GEMINI_MODEL         optioneel, standaard 'gemini-helium' (bv. 'gemini-4-neon' of 'gemini-3.5-flash-lite')
//   COACH_DAILY_LIMIT    optioneel, standaard 25 berichten per gebruiker per UTC-dag
// SUPABASE_URL en SUPABASE_ANON_KEY zet Supabase zelf in de omgeving van de functie.
//
// Privacy: de functie gebruikt de moderne Gemini Interactions API (`v1/interactions`) met `store: false`,
// en bewaart of logt zelf geen habitnamen, afspraken, check-ins of berichten.

export const DEFAULT_MODEL = 'gemini-helium';
export const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
export const DEFAULT_DAILY_LIMIT = 25;
export const MAX_BODY_BYTES = 24 * 1024;
export const MAX_MESSAGES = 16;
export const MAX_MESSAGE_LEN = 600;
export const MAX_REPLY_LEN = 900;
export const MAX_PLAN_LEN = 200;
export const MAX_SUMMARY_LEN = 240;
export const MAX_QUICK_REPLIES = 3;
export const MAX_QUICK_REPLY_LEN = 60;
export const TIMEOUT_MS = 18_000;
export const FALLBACK_TIMEOUT_MS = 12_000;

const MODEL_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

/** Houdt het dagquotum per gebruiker in geheugen van de worker bij (licht vangnet tegen onbedoelde piekkosten). */
export function createRateLimiter(limit = DEFAULT_DAILY_LIMIT) {
  const counts = new Map();
  return {
    check(userId, now = Date.now()) {
      const day = new Date(now).toISOString().slice(0, 10);
      const key = `${userId}|${day}`;
      // oude dagen rustig opruimen zodat het geheugen klein blijft
      for (const existing of counts.keys()) {
        if (!existing.endsWith(`|${day}`)) counts.delete(existing);
      }
      const current = counts.get(key) ?? 0;
      if (current >= limit) return { ok: false, remaining: 0 };
      counts.set(key, current + 1);
      return { ok: true, remaining: limit - current - 1 };
    },
  };
}

const defaultLimiter = createRateLimiter();

/** Valideert de modelnaam uit de omgeving; onbekende tekens vallen terug op DEFAULT_MODEL. */
export function pickModel(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return MODEL_RE.test(value) ? value : DEFAULT_MODEL;
}

/** Valideert de inkomende aanvraag. Geeft { ok: true, context, messages, finalize } of { ok: false }. */
export function validatePayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false };
  const ctx = input.context;
  if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return { ok: false };
  const habitName = typeof ctx.habitName === 'string' ? ctx.habitName.trim() : '';
  if (!habitName || habitName.length > 80) return { ok: false };

  const rawMessages = Array.isArray(input.messages) ? input.messages : [];
  if (rawMessages.length > MAX_MESSAGES) return { ok: false };
  const messages = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') return { ok: false };
    const role = item.role === 'model' ? 'model' : item.role === 'user' ? 'user' : null;
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!role || !text || text.length > MAX_MESSAGE_LEN) return { ok: false };
    messages.push({ role, text });
  }

  return {
    ok: true,
    context: ctx,
    messages,
    finalize: input.finalize === true,
  };
}

/** Systeeminstructie voor Gemini: eerlijk, scherp op verslapping, altijd respect voor bewuste uitzonderingen, uitmondend in een actieplan. */
export function buildSystemInstruction(context, { finalize = false } = {}) {
  const lines = [
    'Je bent een eerlijke, directe maar constructieve Nederlandse gewoonte-coach in de app Habit Builder.',
    'Doel: help de gebruiker kort reflecteren op wat er schuift of verslapt, prik vriendelijk maar duidelijk door smoesjes heen, en push concreet om zo snel mogelijk (vandaag of morgen) weer strak on track te komen met één klein, uitvoerbaar actieplan.',
    '',
    'HARDE REGELS:',
    '1. Dagen met status "intentional_exception" (BEWUSTE UITZONDERING, zoals vriendenweekend, kerst, vakantie, ziek of bewust overgeslagen) zijn bewuste, legitieme uitzonderingen. KLAAG HIER NOOIT OVER, noem ze nooit als falen of verslapping, en geef er geen kritiek op. Je mag ze hooguit neutraal erkennen als context ("na het weekend weer scherp oppakken").',
    '2. Status "minimal" betekent wankel/geschoven (bijvoorbeeld gesjoemeld met de afspraak); "missed" of "wont" zijn uitglijders. Daar mag je wél scherp op doorvragen.',
    '3. Houd elk antwoord kort en krachtig voor een telefoonscherm: hoogstens 3 tot 5 zinnen. Stel maximaal één gerichte vraag tegelijk.',
    '4. Als er een open of recent "activePlan" in de context staat, vraag dan eerst kort of dat plan gewerkt heeft en bouw daarop voort.',
    '5. Stuur na 1 tot 3 beurten actief aan op een concreet actieplan (wat doe je morgen precies anders op het risicomoment?).',
    finalize
      ? '6. De gebruiker wil nu afronden: geef een kort motiverend slotwoord en lever VERPLICHT een concreet "suggestedPlan" (max. 180 tekens) en een "summary" van 1 zin (max. 220 tekens).'
      : '6. Vul "suggestedPlan" en "summary" zodra er een concreet plan uit het gesprek komt (anders null).',
    '',
    'Antwoord UITSLUITEND als geldig JSON-object met exact deze velden:',
    '{',
    '  "reply": "Jouw korte Nederlandse antwoord (max. 600 tekens)",',
    '  "quickReplies": ["Korte antwoordoptie 1 (max 50 tekens)", "Optie 2"],',
    '  "suggestedPlan": null of "Eén concreet actieplan voor morgen (max 180 tekens)",',
    '  "summary": null of "Eén korte samenvattingszin van het inzicht en plan (max 220 tekens)"',
    '}',
    '',
    'CONTEXT VAN DEZE HABIT (JSON):',
    JSON.stringify(context),
  ];
  return lines.join('\n');
}

/** JSON-schema dat Gemini via `response_format` afdwingt voor een stabiel, gestructureerd coach-antwoord. */
export const COACH_RESPONSE_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    reply: { type: 'string' },
    quickReplies: { type: 'array', items: { type: 'string' } },
    suggestedPlan: { type: ['string', 'null'] },
    summary: { type: ['string', 'null'] },
  },
  required: ['reply', 'quickReplies', 'suggestedPlan', 'summary'],
});

const stepOf = (type, text) => ({ type, content: [{ type: 'text', text }] });

const thinkingLevelFor = (model) => (/-flash-lite\b/i.test(model) ? 'minimal' : 'low');

/** Bouwt het verzoek voor de Gemini Interactions API (`POST /v1/interactions`, stateless met `store: false`). */
export function buildGeminiRequest({ model = DEFAULT_MODEL, context, messages, finalize }) {
  const input = messages.length === 0
    ? [stepOf('user_input', context.trigger?.kind === 'wont'
      ? 'Ik heb deze taak net opgegeven met "Ga ik niet doen". Open het gesprek direct en help me reflecteren zodat ik morgen weer strak op koers zit.'
      : context.trigger?.kind === 'slipping' || context.trigger?.kind === 'silent'
        ? 'Ik merk dat ik begin te verslappen. Open het gesprek met een scherpe observatie over mijn laatste dagen (zonder over bewuste uitzonderingen te klagen) en stel één gerichte vraag.'
        : 'Ik open zelf even de coach om mijn koers te checken. Open kort op basis van mijn afspraak en recente dagen.')]
    : messages.map((m) => stepOf(m.role === 'model' ? 'model_output' : 'user_input', m.text));

  if (finalize && messages.length > 0 && input.at(-1).type === 'model_output') {
    input.push(stepOf('user_input', 'Vat ons gesprek samen in één zin en doe één concreet, kort voorstel voor mijn actieplan.'));
  }

  return {
    model,
    store: false,
    system_instruction: buildSystemInstruction(context, { finalize }),
    input,
    generation_config: {
      thinking_level: thinkingLevelFor(model),
      max_output_tokens: 1500,
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: COACH_RESPONSE_SCHEMA,
    },
  };
}

const trimMax = (value, max) => {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned === '' ? null : cleaned.slice(0, max);
};

/** Haalt de laatste modeltekst uit het Interactions API-antwoord (`steps` met `model_output`). */
function extractModelText(data) {
  if (Array.isArray(data?.steps)) {
    const trailing = [];
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (step?.type !== 'model_output') {
        if (trailing.length > 0) break;
        continue;
      }
      const text = typeof step.content === 'string'
        ? step.content
        : (step.content ?? [])
          .filter((item) => item?.type === 'text' && typeof item.text === 'string')
          .map((item) => item.text)
          .join('');
      if (text) trailing.unshift(text);
    }
    if (trailing.length > 0) return trailing.join('').trim();
  }
  return '';
}

/** Leest het JSON-antwoord van Gemini veilig en begrensd uit (ook als het model tekst in een codeblok zet). */
export function parseGeminiReply(data) {
  const rawText = extractModelText(data);
  if (!rawText) return null;

  const unwrapped = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(unwrapped);
    const reply = trimMax(parsed?.reply, MAX_REPLY_LEN);
    if (!reply) return null;
    const quickReplies = Array.isArray(parsed?.quickReplies)
      ? parsed.quickReplies.map((q) => trimMax(q, MAX_QUICK_REPLY_LEN)).filter(Boolean).slice(0, MAX_QUICK_REPLIES)
      : [];
    return {
      reply,
      quickReplies,
      suggestedPlan: trimMax(parsed?.suggestedPlan, MAX_PLAN_LEN),
      summary: trimMax(parsed?.summary, MAX_SUMMARY_LEN),
    };
  } catch {
    // valt het model terug op gewone tekst, toon die dan alsnog veilig zonder te crashen
    const fallback = trimMax(unwrapped, MAX_REPLY_LEN);
    return fallback ? { reply: fallback, quickReplies: [], suggestedPlan: null, summary: null } : null;
  }
}

async function userFromToken({ url, key, token, fetchImpl }) {
  const response = await fetchImpl(`${url}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = await response.json().catch(() => null);
  return typeof user?.id === 'string' ? user.id : null;
}

async function isAdminUser({ url, key, token, fetchImpl }) {
  const response = await fetchImpl(`${url}/rest/v1/rpc/app_is_admin`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) return false;
  const value = await response.json().catch(() => false);
  return value === true;
}

/** Roept de Gemini Interactions API (`POST /v1/interactions`) aan met een tijdslimiet. */
export async function callGemini({ apiKey, requestBody, fetchImpl = fetch, timeoutMs = TIMEOUT_MS }) {
  const model = requestBody?.model ?? null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(INTERACTIONS_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(requestBody),
    });
    if (response.status === 429) {
      console.error('habit-coach gemini rate_limited', { model });
      return { ok: false, reason: 'rate_limited', code: 'gemini_429', retryable: true };
    }
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      const rawStatus = typeof errBody?.error?.status === 'string'
        ? errBody.error.status
        : typeof errBody?.error?.code === 'string'
          ? errBody.error.code
          : null;
      const errMessage = typeof errBody?.error?.message === 'string' ? errBody.error.message.slice(0, 160) : null;
      console.error('habit-coach gemini error', { model, httpStatus: response.status, status: rawStatus, message: errMessage });
      const code = `gemini_${response.status}${rawStatus ? `_${rawStatus.toLowerCase()}` : ''}`;
      return { ok: false, reason: 'unavailable', code, retryable: response.status >= 500 };
    }
    const data = await response.json().catch(() => null);
    const parsed = parseGeminiReply(data);
    if (!parsed) {
      const stepTypes = Array.isArray(data?.steps) ? data.steps.map((s) => s?.type ?? 'unknown') : [];
      console.error('habit-coach empty reply', { model, status: data?.status ?? null, stepTypes });
      return { ok: false, reason: 'unavailable', code: 'gemini_empty', retryable: false };
    }
    return { ok: true, ...parsed };
  } catch (error) {
    if (error?.name === 'AbortError') {
      console.error('habit-coach gemini timeout', { model, timeoutMs });
      return { ok: false, reason: 'timeout', code: 'gemini_timeout', retryable: true };
    }
    console.error('habit-coach gemini network error', { model, name: error?.name ?? 'Error' });
    return { ok: false, reason: 'unavailable', code: 'gemini_network', retryable: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleRequest(request, { env, fetchImpl = fetch, limiter = null, now = Date.now(), timeoutMs = TIMEOUT_MS, fallbackTimeoutMs = FALLBACK_TIMEOUT_MS } = {}) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json(405, { ok: false, reason: 'method_not_allowed' });

  const url = env.SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY;
  const apiKey = env.GEMINI_API_KEY;
  if (!url || !anonKey || !apiKey) return json(500, { ok: false, reason: 'not_configured' });

  const authHeader = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) return json(401, { ok: false, reason: 'signed_out' });
  const token = match[1].trim();

  const userId = await userFromToken({ url, key: anonKey, token, fetchImpl });
  if (!userId) return json(401, { ok: false, reason: 'signed_out' });

  const allowed = await isAdminUser({ url, key: anonKey, token, fetchImpl });
  if (!allowed) return json(403, { ok: false, reason: 'forbidden' });

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) return json(400, { ok: false, reason: 'invalid' });
  let parsedBody;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return json(400, { ok: false, reason: 'invalid' });
  }
  const validated = validatePayload(parsedBody);
  if (!validated.ok) return json(400, { ok: false, reason: 'invalid' });

  const limit = Number.isInteger(Number(env.COACH_DAILY_LIMIT)) && Number(env.COACH_DAILY_LIMIT) > 0
    ? Number(env.COACH_DAILY_LIMIT)
    : DEFAULT_DAILY_LIMIT;
  const activeLimiter = limiter ?? (limit === DEFAULT_DAILY_LIMIT ? defaultLimiter : createRateLimiter(limit));
  const quota = activeLimiter.check(userId, now);
  if (!quota.ok) return json(429, { ok: false, reason: 'rate_limited' });

  const primaryModel = pickModel(env.GEMINI_MODEL);
  let usedModel = primaryModel;
  let outcome = await callGemini({
    apiKey,
    requestBody: buildGeminiRequest({ model: primaryModel, ...validated }),
    fetchImpl,
    timeoutMs,
  });
  // Bij tijdelijke drukte/timeout op het primaire model direct uitwijken naar het snelle fallback-model.
  if (!outcome.ok && outcome.retryable && primaryModel !== FALLBACK_MODEL) {
    console.warn('habit-coach fallback', { from: primaryModel, to: FALLBACK_MODEL, code: outcome.code });
    usedModel = FALLBACK_MODEL;
    outcome = await callGemini({
      apiKey,
      requestBody: buildGeminiRequest({ model: FALLBACK_MODEL, ...validated }),
      fetchImpl,
      timeoutMs: fallbackTimeoutMs,
    });
  }
  if (!outcome.ok) {
    const status = outcome.reason === 'rate_limited' ? 429 : outcome.reason === 'timeout' ? 504 : 502;
    return json(status, { ok: false, reason: outcome.reason, ...(outcome.code ? { code: outcome.code } : {}) });
  }
  return json(200, {
    ok: true,
    model: usedModel,
    reply: outcome.reply,
    quickReplies: outcome.quickReplies,
    suggestedPlan: outcome.suggestedPlan,
    summary: outcome.summary,
  });
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((request) => handleRequest(request, { env: Deno.env.toObject() }));
}
