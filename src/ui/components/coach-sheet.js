// Habit-coach op de schermen (docs/HABIT-COACH.md): kaart op de detailpagina, compacte strook op Vandaag,
// instellingsblad en de reflectie- & actieplan-dialoog met Gemini (plus offline/handmatige fallback).
import { fill, h } from '../dom.js';
import { notifyChanged, state } from '../state.js';
import { account } from '../account.js';
import * as auth from '../../data/auth.js';
import { askHabitCoach } from '../../data/coach-remote.js';
import { openDialog } from './dialog.js';
import { charCounter } from './char-counter.js';
import { showToast } from './toast.js';
import { nl } from '../../content/nl.js';
import { formatDateShort } from '../../app/format.js';
import { resolveCoachPlan, saveCoachOutcome, saveCoachSettings, snoozeCoach } from '../../app/coach.js';
import {
  COACH_MAX_TURNS,
  COACH_PLAN_MAX,
  COACH_PLAN_OUTCOMES,
  COACH_RULES_MAX,
  COACH_SUMMARY_MAX,
  buildCoachContext,
  coachSignal,
  isCoached,
  needsPlanFeedback,
} from '../../domain/coach.js';

const c = nl.coach;
const MESSAGE_MAX = 600;

/** Korte Nederlandse uitleg bij een open verslappingssignaal. */
export function coachSignalText(signal) {
  if (!signal) return null;
  if (signal.kind === 'wont') return c.signals.wont;
  if (signal.kind === 'silent') return c.signals.silent(signal.streak);
  return c.signals.slipping(signal.weakCount);
}

// --- instellingenblad (aanzetten / afspraak aanpassen) -------------------------------------------------

export function openCoachSettingsSheet({ habit }) {
  const existing = habit.coach ?? {};
  let enabled = existing.enabled === true || !habit.coach;
  const rulesInput = h('textarea', {
    id: 'coachRules', class: 'input', rows: 4,
    placeholder: c.form.rulesPlaceholder,
  }, existing.rules ?? '');
  const error = h('p', { class: 'field__error', role: 'alert', hidden: true });
  const rulesWrap = h('div', { class: 'field', hidden: !enabled },
    h('label', { class: 'field__label', for: 'coachRules' }, c.form.rulesLabel),
    rulesInput,
    charCounter(rulesInput, COACH_RULES_MAX),
    h('p', { class: 'field__hint' }, c.form.rulesHint),
    h('p', { class: 'field__hint' }, c.form.privacyHint));

  const toggle = h('label', { class: 'switch' },
    h('input', {
      id: 'coachEnabled', type: 'checkbox', checked: enabled,
      onchange: (e) => { enabled = e.target.checked; rulesWrap.hidden = !enabled; },
    }),
    h('span', null, c.form.toggle));

  openDialog({
    title: c.settingsSheet.title,
    content: h('div', { class: 'form' }, toggle, rulesWrap, error),
    focus: 'title',
    actions: [{
      label: c.settingsSheet.save,
      variant: 'primary',
      onClick: async () => {
        error.hidden = true;
        try {
          const { undo } = await saveCoachSettings(state.repo, { habit, enabled, rules: rulesInput.value });
          notifyChanged();
          showToast({
            message: c.toasts.settingsSaved,
            actionLabel: nl.app.undo,
            onAction: async () => { await undo(); notifyChanged(); },
          });
        } catch {
          error.textContent = nl.form.errors['coach.rules'].too_long;
          error.hidden = false;
          return false;
        }
        return true;
      },
    }],
  });
}

// --- reflectie- en actieplan-dialoog -------------------------------------------------------------------

/**
 * Opent het coach-dialoogblad voor `habit`. Haalt vers snapshot op als dat niet meegegeven is.
 * Werkt live met Gemini (als ingelogd en online) en biedt offline of bij een fout direct een handmatig actieplanveld.
 */
export async function openCoachSheet({ habit, snapshot = null, today = state.today, triggerOverride = null } = {}) {
  const snap = snapshot ?? await state.repo.snapshot();
  const freshHabit = snap.habits.find((x) => x.id === habit.id) ?? habit;
  const checkIns = snap.checkIns.filter((ci) => ci.habitId === freshHabit.id);
  const pauses = snap.pauses.filter((p) => p.habitId === freshHabit.id);
  const skipDays = snap.skipDays ?? [];
  const reasons = snap.reasons ?? [];

  const computedSignal = coachSignal({ habit: freshHabit, checkIns, pauses, skipDays, reasons, today });
  const signal = triggerOverride ? { ...(computedSignal ?? {}), kind: triggerOverride } : computedSignal;
  const trigger = signal?.kind ?? 'manual';

  let currentHabit = freshHabit;
  let planFeedbackDone = false;
  let messages = []; // [{ role: 'user' | 'model', text }]
  let quickReplies = [];
  let suggestedPlan = '';
  let suggestedSummary = '';
  let planBoxOpen = false;
  let loading = false;
  let liveAvailable = account.status === 'signed-in' && navigator.onLine !== false;
  let statusNotice = null;
  let retryableError = false;
  let userTurns = 0;

  const s = c.sheet;
  const scrollArea = h('div', { class: 'coach-sheet__scroll' });
  const feedbackSlot = h('div', null);
  const messageList = h('ul', { class: 'coach-sheet__messages', 'aria-live': 'polite' });
  const statusEl = h('p', { class: 'coach-sheet__status', role: 'status' });
  const retryBtn = h('button', { type: 'button', id: 'coachRetry', class: 'button button--secondary button--small', hidden: true }, s.retry);
  const statusBox = h('div', { class: 'coach-sheet__status-box', hidden: true }, statusEl, retryBtn);
  const quickSlot = h('div', { class: 'coach-sheet__quick' });
  const planSlot = h('div', null);

  const planInput = h('textarea', {
    id: 'coachPlanInput', class: 'input', rows: 2,
    placeholder: s.planPlaceholder,
  });
  const planCounter = charCounter(planInput, COACH_PLAN_MAX);
  const summaryInput = h('input', {
    id: 'coachSummaryInput', class: 'input', type: 'text',
    placeholder: s.summaryPlaceholder, autocomplete: 'off',
  });
  const summaryCounter = charCounter(summaryInput, COACH_SUMMARY_MAX);
  const planError = h('p', { class: 'field__error', role: 'alert', hidden: true });

  const replyInput = h('textarea', {
    id: 'coachReplyInput', class: 'input', rows: 2,
    placeholder: s.inputPlaceholder, 'aria-label': s.inputLabel,
  });
  const replyCounter = charCounter(replyInput, MESSAGE_MAX);
  const sendBtn = h('button', { type: 'button', id: 'coachSend', class: 'button button--primary button--small' }, s.send);
  const finalizeBtn = h('button', { type: 'button', id: 'coachFinalize', class: 'button button--secondary button--small' }, s.finalize);
  const manualBtn = h('button', { type: 'button', id: 'coachManual', class: 'button button--ghost button--small' }, s.manualToggle);
  const composer = h('div', { class: 'coach-sheet__composer' },
    replyInput,
    replyCounter,
    h('div', { class: 'coach-sheet__composer-actions' }, sendBtn, finalizeBtn, manualBtn));

  fill(scrollArea, feedbackSlot, messageList, statusBox, quickSlot, planSlot);
  const body = h('div', { class: 'coach-sheet' }, scrollArea, composer);

  let closed = false;
  const dialogHandle = openDialog({
    title: s.title(currentHabit.name),
    content: body,
    actions: [],
    cancelLabel: nl.app.close,
    className: 'dialog--coach',
    focus: 'title',
    onClose: () => { closed = true; },
  });

  const buildContext = () => buildCoachContext({
    habit: currentHabit, checkIns, pauses, skipDays, reasons, signal, today,
  });

  function setPlanValues(planText, summaryText) {
    if (planText) {
      suggestedPlan = planText;
      if (!planInput.value.trim()) {
        planInput.value = planText;
        planInput.dispatchEvent(new Event('input'));
      }
      planBoxOpen = true;
    }
    if (summaryText) {
      suggestedSummary = summaryText;
      if (!summaryInput.value.trim()) {
        summaryInput.value = summaryText;
        summaryInput.dispatchEvent(new Event('input'));
      }
    }
  }

  async function savePlan() {
    planError.hidden = true;
    const text = planInput.value.trim();
    if (!text) {
      planError.textContent = s.errors.emptyPlan;
      planError.hidden = false;
      planInput.focus();
      return;
    }
    const summaryText = summaryInput.value.trim() || suggestedSummary || text;
    const { undo } = await saveCoachOutcome(state.repo, {
      habit: currentHabit,
      planText: text,
      summary: summaryText,
      trigger,
    }, today);
    notifyChanged();
    dialogHandle.close();
    showToast({
      message: c.toasts.planSaved,
      actionLabel: nl.app.undo,
      onAction: async () => { await undo(); notifyChanged(); },
    });
  }

  function renderFeedback() {
    const show = !planFeedbackDone && needsPlanFeedback(currentHabit, today);
    if (!show) { fill(feedbackSlot); return; }
    const active = currentHabit.coach.activePlan;
    fill(feedbackSlot, h('div', { class: 'coach-sheet__feedback' },
      h('p', { class: 'coach-sheet__feedback-title' }, c.activePlan.feedbackTitle),
      h('p', { class: 'coach-sheet__feedback-plan' }, `“${active.text}”`),
      h('div', { class: 'coach-card__feedback-choices' },
        ...COACH_PLAN_OUTCOMES.map((outcome) => h('button', {
          type: 'button',
          class: 'button button--secondary button--small',
          onclick: async () => {
            const nextStatus = outcome === 'worked' ? 'done' : 'dismissed';
            const res = await resolveCoachPlan(state.repo, { habit: currentHabit, status: nextStatus, outcome }, today);
            currentHabit = res.habit;
            planFeedbackDone = true;
            notifyChanged();
            render();
            if (liveAvailable && !loading && userTurns < COACH_MAX_TURNS) {
              await sendUserMessage(`Terugkoppeling op mijn vorige plan ("${active.text}"): ${c.activePlan.outcomes[outcome]}.`);
            }
          },
        }, c.activePlan.outcomes[outcome])))));
  }

  function renderPlanBox() {
    if (!planBoxOpen) { fill(planSlot); return; }
    fill(planSlot, h('div', { class: 'coach-sheet__plan-box', id: 'coachPlanBox' },
      h('span', { class: 'kicker' }, s.planTitle),
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'coachPlanInput' }, s.planLabel),
        planInput, planCounter),
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'coachSummaryInput' }, s.summaryLabel),
        summaryInput, summaryCounter),
      planError,
      h('button', { type: 'button', id: 'coachSavePlan', class: 'button button--primary button--block', onclick: savePlan }, s.savePlan)));
  }

  function render() {
    renderFeedback();
    fill(messageList, ...messages.map((m) => h('li', { class: `coach-msg coach-msg--${m.role}` }, m.text)));
    if (loading) {
      statusEl.textContent = s.loading;
      statusBox.hidden = false;
      retryBtn.hidden = true;
    } else if (statusNotice) {
      statusEl.textContent = statusNotice;
      statusBox.hidden = false;
      retryBtn.hidden = !retryableError;
    } else if (userTurns >= COACH_MAX_TURNS) {
      statusEl.textContent = s.turnLimit;
      statusBox.hidden = false;
      retryBtn.hidden = true;
    } else {
      statusBox.hidden = true;
      retryBtn.hidden = true;
    }

    const canChat = liveAvailable && !loading && !retryableError && userTurns < COACH_MAX_TURNS;
    const chips = canChat && quickReplies.length > 0 ? quickReplies : [];
    fill(quickSlot, ...chips.map((text) => h('button', {
      type: 'button',
      class: 'coach-sheet__chip',
      disabled: loading,
      onclick: () => sendUserMessage(text),
    }, text)));

    renderPlanBox();
    composer.hidden = !liveAvailable || retryableError;
    replyInput.disabled = !canChat;
    sendBtn.disabled = !canChat;
    finalizeBtn.disabled = !canChat || messages.length === 0;
    finalizeBtn.hidden = messages.length === 0;
    manualBtn.hidden = planBoxOpen;
    if (messages.length > 0) scrollArea.scrollTop = scrollArea.scrollHeight;
  }

  async function requestCoach({ finalize = false } = {}) {
    if (closed) return;
    loading = true;
    statusNotice = null;
    retryableError = false;
    render();
    let result;
    try {
      const client = await auth.getClient();
      result = await askHabitCoach({ client, context: buildContext(), messages, finalize });
    } catch {
      result = { ok: false, reason: 'offline' };
    }
    if (closed) return;
    loading = false;
    if (!result.ok) {
      statusNotice = s.errors[result.reason] ?? s.errors.unknown;
      if (['offline', 'signed_out', 'forbidden', 'not_deployed', 'not_configured'].includes(result.reason)) {
        liveAvailable = false;
      } else if (messages.length === 0) {
        retryableError = true;
      }
      planBoxOpen = true;
      render();
      return;
    }
    messages = [...messages, { role: 'model', text: result.reply }];
    quickReplies = result.quickReplies.length > 0
      ? result.quickReplies
      : (userTurns === 0 ? s.fallbackQuickReplies : []);
    setPlanValues(result.suggestedPlan, result.summary);
    if (finalize) planBoxOpen = true;
    render();
  }

  async function sendUserMessage(raw) {
    const text = String(raw ?? '').trim().slice(0, MESSAGE_MAX);
    if (!text || loading || !liveAvailable || userTurns >= COACH_MAX_TURNS) return;
    messages = [...messages, { role: 'user', text }];
    quickReplies = [];
    userTurns += 1;
    replyInput.value = '';
    replyInput.dispatchEvent(new Event('input'));
    await requestCoach({ finalize: userTurns >= COACH_MAX_TURNS });
  }

  sendBtn.addEventListener('click', () => sendUserMessage(replyInput.value));
  retryBtn.addEventListener('click', () => {
    if (!planInput.value.trim()) planBoxOpen = false;
    requestCoach();
  });
  finalizeBtn.addEventListener('click', () => requestCoach({ finalize: true }));
  manualBtn.addEventListener('click', () => {
    planBoxOpen = true;
    render();
    planInput.focus();
  });
  replyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendUserMessage(replyInput.value);
    }
  });

  if (!liveAvailable) {
    statusNotice = account.status !== 'signed-in' ? s.signedOutFallback : s.offlineFallback;
    planBoxOpen = true;
    render();
  } else {
    render();
    await requestCoach();
  }
}

// --- kaart op de habit-detailpagina --------------------------------------------------------------------

export function coachCard(detail) {
  const { habit, coach } = detail;
  if (!coach) return null;
  const today = state.today;
  const sigText = coachSignalText(coach.signal);

  const actPlan = async (status, outcome = null) => {
    const { undo } = await resolveCoachPlan(state.repo, { habit, status, outcome }, today);
    notifyChanged();
    showToast({
      message: status === 'done' ? c.toasts.planDone : c.toasts.planDismissed,
      actionLabel: nl.app.undo,
      onAction: async () => { await undo(); notifyChanged(); },
    });
  };

  const planBlock = coach.activePlanDetail
    ? h('div', { class: 'coach-card__plan', id: 'coachActivePlan' },
      h('span', { class: 'kicker' }, c.activePlan.kicker),
      h('p', { class: 'coach-card__plan-text' }, coach.activePlanDetail.text),
      coach.activePlanDetail.fadedOnToday ? h('p', { class: 'xs muted' }, c.activePlan.fadedHint) : null,
      coach.needsFeedback
        ? h('div', { class: 'stack' },
          h('p', { class: 'xs muted' }, c.activePlan.feedbackTitle),
          h('div', { class: 'coach-card__feedback-choices' },
            ...COACH_PLAN_OUTCOMES.map((outcome) => h('button', {
              type: 'button',
              class: `button button--small ${outcome === 'worked' ? 'button--primary' : 'button--secondary'}`,
              onclick: () => actPlan(outcome === 'worked' ? 'done' : 'dismissed', outcome),
            }, c.activePlan.outcomes[outcome]))))
        : h('div', { class: 'coach-card__actions' },
          h('button', { type: 'button', class: 'button button--primary button--small', onclick: () => actPlan('done', 'worked') }, c.activePlan.done),
          h('button', { type: 'button', class: 'button button--ghost button--small', onclick: () => actPlan('dismissed') }, c.activePlan.dismiss)))
    : null;

  const historyBlock = coach.sessions.length === 0 ? null : h('details', { class: 'fold coach-card__history' },
    h('summary', null, `${c.history.title} (${coach.sessions.length})`),
    h('ul', { class: 'coach-card__sessions' }, ...coach.sessions.map((entry) => h('li', { class: 'coach-card__session' },
      h('span', { class: 'xs muted' }, formatDateShort(entry.date)),
      h('span', null, entry.summary),
      entry.planText ? h('p', { class: 'coach-card__session-plan' }, c.history.plan(entry.planText)) : null))));

  return h('section', { class: 'card coach-card', id: 'coachCard', dataset: { signal: coach.signal?.kind ?? 'none' } },
    h('div', { class: 'coach-card__head' },
      h('span', { class: 'kicker' }, c.kicker),
      coach.signal ? h('span', { class: 'badge badge--coach' }, c.signalBadge) : null),
    coach.rules
      ? h('p', { class: 'coach-card__rules' }, coach.rules)
      : h('p', { class: 'xs muted coach-card__rules' }, c.rulesEmpty),
    coach.restDay ? h('p', { class: 'xs muted coach-card__rest' }, c.restDayHint) : null,
    sigText ? h('p', { class: 'card__text coach-card__signal' }, sigText) : null,
    planBlock,
    h('div', { class: 'coach-card__actions' },
      h('button', {
        type: 'button',
        id: 'coachOpen',
        class: `button button--small ${coach.signal ? 'button--primary' : 'button--secondary'}`,
        onclick: () => openCoachSheet({ habit }),
      }, coach.signal ? c.reflectNow : c.openChat),
      coach.signal
        ? h('button', {
          type: 'button',
          id: 'coachSnooze',
          class: 'button button--ghost button--small',
          onclick: async () => {
            const { undo } = await snoozeCoach(state.repo, { habit }, today);
            notifyChanged();
            showToast({ message: c.toasts.snoozed, actionLabel: nl.app.undo, onAction: async () => { await undo(); notifyChanged(); } });
          },
        }, c.snooze)
        : null),
    historyBlock,
    h('div', { class: 'coach-card__foot' },
      h('button', { type: 'button', id: 'coachEditRules', class: 'button button--ghost button--small', onclick: () => openCoachSettingsSheet({ habit }) }, c.editRules)));
}

/** Rustige uitnodiging op de detailpagina voor een actieve habit zonder coach. */
export function coachStartCard(detail) {
  const { habit } = detail;
  if (habit.status !== 'active' || isCoached(habit)) return null;
  return h('section', { class: 'card card--quiet coach-card coach-card--start', id: 'coachStartCard' },
    h('span', { class: 'kicker' }, c.kicker),
    h('p', { class: 'tip__title' }, c.startTitle),
    h('p', { class: 'card__text' }, c.startText),
    h('button', { type: 'button', id: 'coachStart', class: 'button button--secondary button--small', onclick: () => openCoachSettingsSheet({ habit }) }, c.startButton));
}

// --- compacte strook onder de kaart op Vandaag ---------------------------------------------------------

/**
 * Rustige strook op de kaart van Vandaag:
 * - toont een actief actieplan (eerste 3 dagen) zolang de kaart open staat, met 1-tik "Gelukt";
 * - toont bij een open verslappingssignaal één knop "Reflecteer met coach" (nooit op overgeslagen/gepauzeerde dagen).
 */
export function coachStrip(entry, stateName, { canLog, onOpen, onPlanDone }) {
  const info = entry.coach;
  if (!info?.enabled) return null;
  const showPlan = info.activePlan && stateName === 'open';
  const showSignal = info.signal && canLog;
  if (!showPlan && !showSignal) return null;

  return h('div', { class: 'habit-card__coach' },
    showPlan
      ? h('div', { class: 'habit-card__coach-plan' },
        h('p', { class: 'habit-card__coach-plan-text' }, c.activePlan.prefix(info.activePlan.text)),
        h('button', {
          type: 'button',
          class: 'button button--secondary button--small',
          dataset: { focusKey: `coach-plan:${entry.habitId}` },
          onclick: () => onPlanDone(entry),
        }, c.activePlan.done))
      : null,
    showSignal
      ? h('div', { class: 'habit-card__coach-signal' },
        h('p', { class: 'habit-card__coach-signal-text' }, coachSignalText(info.signal)),
        h('div', { class: 'habit-card__coach-actions' },
          h('button', {
            type: 'button',
            class: 'button button--secondary button--small',
            dataset: { focusKey: `coach:${entry.habitId}` },
            onclick: () => onOpen(entry),
          }, c.reflectNow)))
      : null);
}
