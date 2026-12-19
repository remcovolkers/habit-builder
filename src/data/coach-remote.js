// De Supabase-kant van de habit-coach: praat met de Edge Function `habit-coach` (docs/HABIT-COACH.md). Geen DOM, geen browser-API's.

const REASONS = ['signed_out', 'forbidden', 'rate_limited', 'unavailable', 'timeout', 'invalid', 'not_configured'];

/**
 * Stuurt de context + het lopende gesprek naar de Edge Function `habit-coach`.
 * Geeft { ok: true, reply, quickReplies, suggestedPlan, summary, model } of { ok: false, reason }.
 */
export async function askHabitCoach({ client, context, messages = [], finalize = false }) {
  const { data, error } = await client.functions.invoke('habit-coach', {
    body: { context, messages, finalize },
  });
  if (error) {
    if (error.name === 'FunctionsFetchError') return { ok: false, reason: 'offline' };
    const status = Number(error.context?.status ?? 0);
    let body = null;
    if (typeof error.context?.clone === 'function') {
      body = await error.context.clone().json().catch(() => null);
    }
    const bodyReason = REASONS.includes(body?.reason) ? body.reason : null;
    const code = typeof body?.code === 'string' ? body.code : null;
    if (bodyReason) return { ok: false, reason: bodyReason, ...(code ? { code } : {}) };
    if (status === 404) return { ok: false, reason: 'not_deployed' };
    if (status === 401) return { ok: false, reason: 'signed_out' };
    if (status === 403) return { ok: false, reason: 'forbidden' };
    if (status === 429) return { ok: false, reason: 'rate_limited' };
    if (status === 400) return { ok: false, reason: 'invalid' };
    if (status === 500) return { ok: false, reason: 'not_configured' };
    if (status === 504) return { ok: false, reason: 'timeout' };
    if (status === 502) return { ok: false, reason: 'unavailable' };
    return { ok: false, reason: 'unknown' };
  }
  if (data?.ok === true && typeof data.reply === 'string') {
    return {
      ok: true,
      reply: data.reply,
      quickReplies: Array.isArray(data.quickReplies) ? data.quickReplies : [],
      suggestedPlan: typeof data.suggestedPlan === 'string' && data.suggestedPlan.trim() !== '' ? data.suggestedPlan.trim() : null,
      summary: typeof data.summary === 'string' && data.summary.trim() !== '' ? data.summary.trim() : null,
      model: typeof data.model === 'string' ? data.model : null,
    };
  }
  return { ok: false, reason: REASONS.includes(data?.reason) ? data.reason : 'unknown' };
}
