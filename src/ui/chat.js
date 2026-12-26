// Talk between the players of an online game. It lives outside the game page,
// so a new page never wipes what someone is typing.
import { CHAT_LENGTH } from '../online/room.js';
import { h } from './dom.js';
import { play } from './sound.js';

export const EMOJI = ['👍', '👏', '😂', '😮', '😱', '😢', '😡', '🤞', '🎉', '💸', '🛢️', '🔥'];
const PHRASES = ['Nice one!', 'Ouch!', 'Too rich for me', 'Good luck!', 'Your turn!', 'Good game!'];
const alone = (text) => EMOJI.includes(text);

/** say(text) sends a message. bubble(line) shows it at the player's name, and returns false if that isn't on screen. */
export function openChat({ say, bubble }) {
  let unread = 0, isOpen = false;
  const log = h('ol', { class: 'log', 'aria-live': 'polite' }), count = h('span', { class: 'count', hidden: true });
  const input = h('input', { type: 'text', maxlength: CHAT_LENGTH, 'aria-label': 'Message', placeholder: 'Say something', autocomplete: 'off', enterkeyhint: 'send' });
  const quick = (list, cls) => h('div', { class: cls }, list.map((text) => h('button', { type: 'button', onclick: () => say(text) }, text)));
  const box = h('section', { class: 'chatbox', 'aria-label': 'Chat', hidden: true },
    h('header', {}, h('h2', {}, 'Chat'), h('button', { type: 'button', class: 'x', 'aria-label': 'Close the chat', onclick: () => toggle(false) }, '×')),
    log, quick(EMOJI, 'emoji'), quick(PHRASES, 'phrases'),
    h('form', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) say(input.value); input.value = ''; } }, input, h('button', { class: 'btn main' }, 'Send')));
  const opener = h('button', { type: 'button', class: 'chatter', 'aria-expanded': 'false', onclick: () => toggle(!isOpen) }, 'Chat', count);
  const el = h('div', { class: 'chat' }, box, opener);
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });

  function toggle(value) {
    isOpen = value;
    box.hidden = !isOpen;
    opener.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) { unread = 0; log.scrollTop = log.scrollHeight; if (matchMedia('(hover: hover)').matches) input.focus(); } else opener.focus();
    label();
  }
  function label() {
    count.hidden = !unread;
    count.textContent = unread;
  }

  function add(lines, fresh) {
    if (!fresh) log.replaceChildren();
    lines.forEach((line) => log.append(h('li', { class: alone(line.text) ? 'face' : null }, h('strong', {}, line.name), ` ${line.text}`)));
    while (log.children.length > 100) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
    if (!fresh) return;
    lines.forEach(bubble);
    play('chat');
    if (!isOpen) { unread += lines.length; label(); }
  }

  document.body.append(el);
  return { add, close: () => el.remove() };
}
