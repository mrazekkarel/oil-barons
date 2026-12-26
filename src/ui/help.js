import { h } from './dom.js';

const PARTS = [
  ['The aim', ['Finish with the highest net worth. That is your cash plus the value of the oil you have found. You can also race to a goal, or play solo against a target.']],
  ['Each turn', ['A parcel of land comes up for auction. Press your number to bid. Rival companies bid too, until the auctioneer calls "going".',
    'Players may sell land to each other before drilling starts. The buyer has to have the cash.',
    'Each company then has a go: survey as many squares as you like, and drill one well.',
    'Every well pays royalties. Tax and interest come off, some wells run dry, and the newspaper brings good or bad news.']],
  ['Finding oil', ['You can only drill on your own land, outlined in your color. Every square can be drilled once.',
    'A survey costs money but tells you the chance of oil. It is not always right.',
    'You can stop short to save money and go deeper later, but the price per foot goes up.',
    'In Classic games, oil is likelier next to other wells. In Reality games it lies in hidden pools, so one good well means there may be more beside it.']],
  ['Computer players', ['On one screen, choose who plays each company. Online, the host adds computer players before the start. They come in three levels, and only know what you could know.',
    'You can offer them land deals. They answer at once, and tell you what they would settle for.']],
  ['Extras', ['Company specialties, equipment and oil trading are new. They are off unless you switch them on.',
    'With oil trading, the price changes every turn. On your go, choose whether this turn\'s oil is sold or stored, and sell from your tank when the price is good. Oil left in the tank doesn\'t count toward a goal, but it is sold for you on the last turn.']],
  ['Money', ['You may go into debt to bid or drill. If royalties don\'t clear it, you pay interest every turn.',
    'Easy land is cheap with small payoffs. The sea, swamps and cities cost a fortune and pay one.',
    'Trouble goes on your record. A company with a record is the first to be sued or investigated.']],
  ['Online', ['One player starts an online game and shares the code or the link. The game runs in that player\'s browser, so the host has to keep the tab open.',
    'Results and news turn when everyone has pressed the button. If someone drops out, the host plays for them until they are back.']],
  ['Map', ['Pinch, use the wheel or press the + and − buttons to zoom, and drag to move around.']],
  ['Phones', ['To install the game on an iPhone or iPad, open it in Safari, tap Share and choose "Add to Home Screen". On Android, use the install button on the first page or in the browser menu.']],
  ['Keys', ['1 to 8: bid with that company. Arrow keys: move around the map once it is selected. Enter: choose a square. + and −: zoom.']],
];

export function showHelp() {
  const dialog = h('dialog', { class: 'help', 'aria-labelledby': 'help-title' },
    h('h2', { id: 'help-title' }, 'How to play'),
    PARTS.map(([title, lines]) => h('section', {}, h('h3', {}, title), title === 'Each turn' ? h('ol', {}, lines.map((l) => h('li', {}, l))) : lines.map((l) => h('p', {}, l)))),
    h('form', { method: 'dialog' }, h('button', { class: 'btn main', autofocus: true }, 'Got it')));
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
  dialog.scrollTop = 0;
}
