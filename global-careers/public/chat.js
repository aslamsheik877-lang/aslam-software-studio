// Corner help chat: instant FAQ answers, AI fallback and WhatsApp handoff to the admin.
import { state, t, api, esc, errText } from './core.js';
import { icon } from './icons.js';

const root = document.getElementById('chat-root');
const QUICK = [
  { key: 'chat_quick_1', intent: 'how' },
  { key: 'chat_quick_2', intent: 'pricing' },
  { key: 'chat_quick_3', intent: 'trial' },
  { key: 'chat_quick_4', intent: 'human' },
];

let open = false;
let busy = false;
let messages = [];
let lastUserId = null;

function greeting() {
  const name = state.me ? String(state.me.name || '').trim().split(/\s+/)[0] : '';
  return { role: 'bot', text: name ? t('chat_greeting_name', { name }) : t('chat_greeting') };
}

function bubble(m) {
  const link = m.handoff && m.handoffUrl
    ? `<a class="btn btn-primary btn-sm chat-wa" href="${esc(m.handoffUrl)}" target="_blank" rel="noopener">${icon('headset', 15)} ${esc(t('chat_whatsapp'))}</a>`
    : '';
  const note = m.handoff
    ? `<span class="chat-note">${esc(t(m.handoffUrl ? 'chat_handoff_note' : 'chat_saved'))}</span>`
    : '';
  return `<div class="chat-msg chat-${m.role === 'user' ? 'user' : 'bot'}"><div class="chat-bubble">${esc(m.text)}</div>${link}${note}</div>`;
}

function panelHtml() {
  const quick = QUICK.map((q) => `<button class="chat-chip" type="button" data-chat-quick="${q.intent}">${esc(t(q.key))}</button>`).join('');
  return `<div class="chat-panel" role="dialog" aria-label="${esc(t('chat_title'))}">
    <div class="chat-head">
      <span class="chat-avatar" aria-hidden="true">${icon('sparkles', 18)}</span>
      <div class="chat-head-copy"><strong>${esc(t('chat_title'))}</strong><span>${esc(t('chat_sub'))}</span></div>
      <button class="icon-btn chat-close" type="button" data-chat="close" aria-label="${esc(t('close'))}">${icon('x', 18)}</button>
    </div>
    <div class="chat-body" id="chat-body" aria-live="polite">${messages.map(bubble).join('')}${busy ? `<div class="chat-msg chat-bot"><div class="chat-bubble chat-typing">${esc(t('chat_thinking'))}</div></div>` : ''}</div>
    <div class="chat-chips">${quick}</div>
    <form class="chat-form" data-chat-form>
      <input type="text" name="message" maxlength="1000" required autocomplete="off" placeholder="${esc(t('chat_ph'))}" aria-label="${esc(t('chat_ph'))}">
      <button type="submit" aria-label="${esc(t('chat_send'))}"${busy ? ' disabled' : ''}>${icon('arrowRight', 18, 'flip-rtl')}</button>
    </form>
  </div>`;
}

function render() {
  if (!root) return;
  const active = document.activeElement;
  const typed = active && active.matches?.('[data-chat-form] input') ? active.value : '';
  root.classList.toggle('chat-open', open);
  if (open) {
    root.innerHTML = `<button class="chat-fab" type="button" data-chat="toggle" aria-label="${esc(t('chat_close'))}" aria-expanded="true">${icon('x', 22)}</button>${panelHtml()}`;
    const input = root.querySelector('[data-chat-form] input');
    if (input && typed) input.value = typed;
    const body = root.querySelector('#chat-body');
    if (body) body.scrollTop = body.scrollHeight;
    const focus = input && !busy ? input : root.querySelector('.chat-close');
    if (focus) setTimeout(() => focus.focus({ preventScroll: true }), 20);
  } else {
    root.innerHTML = `<button class="chat-fab" type="button" data-chat="toggle" aria-label="${esc(t('chat_open'))}" aria-expanded="false">${icon('sparkles', 22)}</button>`;
  }
}

async function send(text, hint = null) {
  const message = String(text || '').trim();
  if (!message || busy) return;
  const history = messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
  messages.push({ role: 'user', text: message });
  busy = true;
  render();
  try {
    const res = await api('/chat', { method: 'POST', body: { message, lang: state.lang, history, intent: hint } });
    messages.push({ role: 'bot', text: res.reply, handoff: Boolean(res.handoff), handoffUrl: res.handoffUrl || null });
  } catch (err) {
    messages.push({ role: 'bot', text: errText(err) || t('chat_error') });
  } finally {
    busy = false;
    render();
  }
}

export function initChat() {
  if (!root) return;
  lastUserId = state.me?.id ?? null;
  render();

  root.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-chat="toggle"]');
    if (toggle) {
      open = !open;
      const userId = state.me?.id ?? null;
      if (open && (userId !== lastUserId || !messages.length)) {
        lastUserId = userId;
        messages = [greeting()];
      }
      render();
      return;
    }
    if (e.target.closest('[data-chat="close"]')) {
      open = false;
      render();
      return;
    }
    const quick = e.target.closest('[data-chat-quick]');
    if (quick) {
      const intent = quick.dataset.chatQuick;
      const item = QUICK.find((q) => q.intent === intent);
      send(item ? t(item.key) : intent, intent);
    }
  });

  root.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-chat-form]');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector('input[name="message"]');
    const text = input ? input.value : '';
    if (input) input.value = '';
    send(text);
  });
}

// Keep the launcher label in the current language after a language switch.
export function refreshChat() {
  if (!root || open) return;
  render();
}
