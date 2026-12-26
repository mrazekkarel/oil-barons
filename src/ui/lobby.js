// The waiting room of an online game: the code to share, and who is here.
import { GAME_TITLE } from '../config.js';
import { COLORS } from './board.js';
import { h, plural } from './dom.js';
import { MAX_PLAYERS } from '../engine/game.js';
import { SPECIALTIES } from '../engine/perks.js';
import { joinLink } from '../online/net.js';

const button = (label, onclick, main = false, more = {}) => h('button', { type: 'button', class: main ? 'btn main' : 'btn', onclick, ...more }, label);

/** Shows the lobby. room is the latest update, or null while we are still connecting. */
export function showLobby(root, { session, room, status, onLeave }) {
  const { isHost, code } = session, seats = room?.info.seats ?? [], ready = seats.length > 1;
  const copied = h('span', { class: 'muted', role: 'status' });
  const copy = async () => {
    try { await navigator.clipboard.writeText(joinLink(code)); copied.textContent = 'Link copied.'; }
    catch { copied.textContent = 'Couldn\'t copy. Select the link and copy it yourself.'; }
  };
  const open = isHost && !status;
  const specialty = (seat) => {
    const list = [[null, 'Surprise me'], ...Object.entries(SPECIALTIES).map(([id, { name }]) => [id, name])];
    return h('label', { class: 'field' }, h('span', {}, 'Your company\'s specialty'), h('select', { onchange: (e) => session.choose(list[e.target.selectedIndex][0]) },
      list.map(([id, name]) => h('option', { selected: id === seat.specialty }, name))), h('small', {}, SPECIALTIES[seat.specialty]?.hint ?? 'You find out when the game starts.'));
  };
  root.replaceChildren(h('main', { class: 'setup' },
    h('header', {}, h('h1', {}, GAME_TITLE), h('p', {}, isHost ? 'Your online game. Friends can join until you start.' : 'You\'re joining an online game.')),
    h('div', { class: 'lobby' },
      status && h('p', { class: 'note warn', role: 'status' }, status),
      (open || (!isHost && room)) && h('section', {}, h('h2', {}, 'Game code'), h('p', { class: 'code' }, code),
        open && [h('p', { class: 'muted' }, 'Friends pick "Join an online game" and type this code, or open this link:'),
          h('p', { class: 'link' }, joinLink(code)), h('div', { class: 'row' }, button('Copy the link', copy), copied)]),
      room && h('section', {}, h('h2', {}, plural(seats.length, 'player').replace('1 player', 'Players')),
        h('ul', { class: 'players', 'aria-live': 'polite' }, seats.map((seat, i) => h('li', {}, h('span', { class: 'badge', style: { '--c': COLORS[i] } }, i + 1), h('span', {}, seat.name),
          h('span', { class: 'muted' }, [i === 0 && 'host', i === room.you && 'you', seat.bot && `${seat.bot} computer`, seat.specialty && SPECIALTIES[seat.specialty].name].filter(Boolean).join(', ')),
          isHost && seat.bot && h('button', { type: 'button', class: 'x', 'aria-label': `Remove ${seat.name}`, onclick: () => session.removeBot(i) }, '×')))),
        open && seats.length < MAX_PLAYERS && h('div', { class: 'row' }, h('span', {}, 'Add a computer player:'), ['easy', 'normal', 'hard'].map((level) => button(level[0].toUpperCase() + level.slice(1), () => session.addBot(level)))),
        room.info.specialties && specialty(seats[room.you]),
        h('p', { class: 'muted' }, room.summary)),
      room && isHost && h('p', { class: 'note' }, 'The game runs in this browser. Keep this tab open while you play. If it closes, you can pick up where you left off.'),
      room && !isHost && h('p', {}, 'Waiting for the host to start the game.'),
      h('div', { class: 'row' }, room && isHost && button(ready ? 'Start game' : 'Waiting for players', session.start, true, { disabled: !ready }), button(isHost ? 'Close this game' : 'Leave', onLeave)))));
}
