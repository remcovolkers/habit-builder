// Edge Function `habit-coach` + data-client `src/data/coach-remote.js` (docs/HABIT-COACH.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askHabitCoach } from '../../src/data/coach-remote.js';

const FUNCTION_PATH = fileURLToPath(new URL('../../supabase/functions/habit-coach/index.ts', import.meta.url));
const coachFn = await import(`data:text/javascript;base64,${Buffer.from(readFileSync(FUNCTION_PATH, 'utf8')).toString('base64')}`);

const ENV = {
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_ANON_KEY: 'anon-key',
  GEMINI_API_KEY: 'test-gemini-key',
};

const CONTEXT = {
  today: '2026-12-17',
  habitName: 'OMAD',
  schedule: 'Elke dag',
  rules: '1 grote maaltijd per dag, tijdstip vrij, geen 2 kleine.',
  trigger: { kind: 'slipping', weakCount: 2 },
  activePlan: null,
  recentSessions: [],
  days: [
    { date: '2026-12-13', status: 'intentional_exception', label: 'BEWUSTE UITZONDERING (niet bekritiseren)', reason: 'Vriendenweekend' },
    { date: '2026-12-15', status: 'minimal', label: 'wankel/geschoven', note: 'Grote lunch' },
    { date: '2026-12-16', status: 'minimal', label: 'wankel/geschoven', note: 'Toch weer geluncht' },
  ],
};

function post(body, headers = { authorization: 'Bearer sessie' }) {
  return new Request('https://functions.test/habit-coach', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function fakeNetwork({ user = { id: 'admin-1' }, isAdmin = true, gemini = null } = {}) {
  const calls = [];
  const defaultGemini = () => new Response(JSON.stringify({
    id: 'int_1',
    status: 'completed',
    steps: [
      { type: 'user_input', content: [{ type: 'text', text: 'open' }] },
      {
        type: 'model_output',
        content: [{
          type: 'text',
          text: JSON.stringify({
            reply: 'Je schoof twee dagen op rij naar een grote lunch. Wat was gisteren de trigger, en wat maak je morgen anders?',
            quickReplies: ['Werkdruk rond lunch', 'Gewoonte doorbroken', 'Ik heb al een plan'],
            suggestedPlan: 'Morgen alleen water en koffie tot 18:00.',
            summary: 'Grote lunch was de trigger; terug naar strak avondeten.',
          }),
        }],
      },
    ],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.startsWith('https://project.supabase.test/auth/v1/user')) {
      return user ? new Response(JSON.stringify(user), { status: 200 }) : new Response('{}', { status: 401 });
    }
    if (href.startsWith('https://project.supabase.test/rest/v1/rpc/app_is_admin')) {
      return new Response(JSON.stringify(isAdmin), { status: 200 });
    }
    if (href.startsWith('https://generativelanguage.googleapis.com/')) {
      return (gemini ?? defaultGemini)(href, init);
    }
    throw new Error(`onverwachte url: ${href}`);
  };
  return { fetchImpl, calls };
}

test('habit-coach: auth, admin-check, configuratie en validatie', async () => {
  const opt = await coachFn.handleRequest(new Request('https://functions.test/habit-coach', { method: 'OPTIONS' }), { env: ENV });
  assert.equal(opt.status, 204);

  const get = await coachFn.handleRequest(new Request('https://functions.test/habit-coach', { method: 'GET' }), { env: ENV });
  assert.equal(get.status, 405);

  const noKey = await coachFn.handleRequest(post({ context: CONTEXT }), { env: { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_ANON_KEY: ENV.SUPABASE_ANON_KEY } });
  assert.equal(noKey.status, 500);

  const noAuth = await coachFn.handleRequest(post({ context: CONTEXT }, {}), { env: ENV });
  assert.equal(noAuth.status, 401);

  const badUser = fakeNetwork({ user: null });
  assert.equal((await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: badUser.fetchImpl })).status, 401);

  const notAdmin = fakeNetwork({ isAdmin: false });
  const r403 = await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: notAdmin.fetchImpl });
  assert.equal(r403.status, 403);
  assert.equal((await r403.json()).reason, 'forbidden');

  const okNet = fakeNetwork();
  assert.equal((await coachFn.handleRequest(post({ context: {} }), { env: ENV, fetchImpl: okNet.fetchImpl })).status, 400);
  assert.equal((await coachFn.handleRequest(post('geen-json'), { env: ENV, fetchImpl: okNet.fetchImpl })).status, 400);
});

test('habit-coach: stuurt systeeminstructie met uitzonderingen-regel naar Gemini en geeft gestructureerd antwoord terug', async () => {
  const net = fakeNetwork();
  const limiter = coachFn.createRateLimiter(5);
  const res = await coachFn.handleRequest(
    post({ context: CONTEXT, messages: [] }),
    { env: ENV, fetchImpl: net.fetchImpl, limiter },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.model, 'gemini-helium');
  assert.match(body.reply, /grote lunch/);
  assert.equal(body.quickReplies.length, 3);
  assert.equal(body.suggestedPlan, 'Morgen alleen water en koffie tot 18:00.');
  assert.ok(body.summary);

  const geminiCall = net.calls.find((c) => c.url.includes('generativelanguage.googleapis.com'));
  assert.equal(geminiCall.url, 'https://generativelanguage.googleapis.com/v1/interactions');
  assert.equal(geminiCall.init.headers['x-goog-api-key'], 'test-gemini-key');
  const sent = JSON.parse(geminiCall.init.body);
  assert.equal(sent.model, 'gemini-helium');
  assert.equal(sent.store, false);
  assert.equal(sent.generation_config.thinking_level, 'low');
  assert.equal(sent.generation_config.max_output_tokens, 1500);
  assert.equal('temperature' in sent.generation_config, false, 'v1 GenerationConfig ondersteunt geen temperature');
  assert.equal(sent.response_format.mime_type, 'application/json');
  assert.equal(sent.input[0].type, 'user_input');
  assert.match(sent.system_instruction, /intentional_exception/);
  assert.match(sent.system_instruction, /KLAAG HIER NOOIT OVER/);
  assert.match(sent.system_instruction, /Vriendenweekend/);
});

test('habit-coach: wijkt bij 503 of timeout op het primaire model automatisch uit naar gemini-3.5-flash-lite', async () => {
  const modelsSeen = [];
  const thinkingSeen = [];
  const fallbackOk = fakeNetwork({
    gemini: (_url, init) => {
      const sent = JSON.parse(init.body);
      modelsSeen.push(sent.model);
      thinkingSeen.push(sent.generation_config.thinking_level);
      if (sent.model === 'gemini-helium') {
        return new Response(JSON.stringify({ error: { code: 'overloaded', message: 'high demand' } }), { status: 503 });
      }
      return new Response(JSON.stringify({
        id: 'int_fallback',
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ reply: 'Fallback antwoord.', quickReplies: [], suggestedPlan: null, summary: null }) }] }],
      }), { status: 200 });
    },
  });
  const res = await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: fallbackOk.fetchImpl, limiter: coachFn.createRateLimiter(5) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.model, 'gemini-3.5-flash-lite');
  assert.equal(body.reply, 'Fallback antwoord.');
  assert.deepEqual(modelsSeen, ['gemini-helium', 'gemini-3.5-flash-lite']);
  assert.deepEqual(thinkingSeen, ['low', 'minimal']);

  // Bij een 400 (ongeldige aanvraag) wordt NIET onnodig teruggevallen op het fallback-model
  const calls400 = [];
  const badReq = fakeNetwork({
    gemini: (_url, init) => {
      calls400.push(JSON.parse(init.body).model);
      return new Response(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'bad' } }), { status: 400 });
    },
  });
  const r400 = await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: badReq.fetchImpl, limiter: coachFn.createRateLimiter(5) });
  assert.equal(r400.status, 502);
  assert.deepEqual(calls400, ['gemini-helium']);
});

test('habit-coach: rate limit geeft 429 en Gemini-fout of codeblok-JSON wordt netjes afgehandeld', async () => {
  const net = fakeNetwork();
  const limiter = coachFn.createRateLimiter(1);
  assert.equal((await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: net.fetchImpl, limiter })).status, 200);
  const blocked = await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: net.fetchImpl, limiter });
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).reason, 'rate_limited');

  // Markdown-fenced JSON uit Gemini
  const fenced = coachFn.parseGeminiReply({
    steps: [{ type: 'model_output', content: [{ type: 'text', text: '```json\n{"reply":"Kort antwoord","quickReplies":["Ok"],"suggestedPlan":null,"summary":null}\n```' }] }],
  });
  assert.equal(fenced.reply, 'Kort antwoord');
  assert.deepEqual(fenced.quickReplies, ['Ok']);

  // Gewone tekst als fallback
  const plain = coachFn.parseGeminiReply({
    steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Gewoon een nette zin zonder JSON.' }] }],
  });
  assert.equal(plain.reply, 'Gewoon een nette zin zonder JSON.');

  // Gemini 503 -> 502 unavailable met diagnostische code (zonder persoonsgegevens)
  const down = fakeNetwork({ gemini: () => new Response(JSON.stringify({ error: { status: 'UNAVAILABLE', message: 'overloaded' } }), { status: 503 }) });
  const r502 = await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: down.fetchImpl, limiter: coachFn.createRateLimiter(5) });
  assert.equal(r502.status, 502);
  const r502Body = await r502.json();
  assert.equal(r502Body.reason, 'unavailable');
  assert.equal(r502Body.code, 'gemini_503_unavailable');

  // Gemini timeout -> 504 timeout
  const timedOut = fakeNetwork({
    gemini: () => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
  });
  const r504 = await coachFn.handleRequest(post({ context: CONTEXT }), { env: ENV, fetchImpl: timedOut.fetchImpl, limiter: coachFn.createRateLimiter(5) });
  assert.equal(r504.status, 504);
  const r504Body = await r504.json();
  assert.equal(r504Body.reason, 'timeout');
  assert.equal(r504Body.code, 'gemini_timeout');
});

test('coach-remote: vertaalt statuscodes en antwoorden schoon voor de UI', async () => {
  const clientWith = (res) => ({ functions: { invoke: async () => res } });
  const ok = await askHabitCoach({
    client: clientWith({ data: { ok: true, reply: 'Hoi', quickReplies: ['Ja'], suggestedPlan: 'Plan', summary: 'Sam', model: 'gemini-helium' }, error: null }),
    context: CONTEXT,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.suggestedPlan, 'Plan');

  assert.equal((await askHabitCoach({ client: clientWith({ data: null, error: { name: 'FunctionsFetchError' } }), context: CONTEXT })).reason, 'offline');
  assert.equal((await askHabitCoach({ client: clientWith({ data: null, error: { context: { status: 403 } } }), context: CONTEXT })).reason, 'forbidden');
  assert.equal((await askHabitCoach({ client: clientWith({ data: null, error: { context: { status: 429 } } }), context: CONTEXT })).reason, 'rate_limited');
  assert.equal((await askHabitCoach({ client: clientWith({ data: null, error: { context: { status: 404 } } }), context: CONTEXT })).reason, 'not_deployed');
  assert.equal((await askHabitCoach({ client: clientWith({ data: null, error: { context: { status: 504 } } }), context: CONTEXT })).reason, 'timeout');
  const fromBody = await askHabitCoach({
    client: clientWith({
      data: null,
      error: {
        context: new Response(JSON.stringify({ ok: false, reason: 'timeout', code: 'gemini_timeout' }), { status: 502 }),
      },
    }),
    context: CONTEXT,
  });
  assert.equal(fromBody.reason, 'timeout');
  assert.equal(fromBody.code, 'gemini_timeout');
});
