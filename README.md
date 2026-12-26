# Oil Barons

A browser game about buying land, surveying it and drilling for oil, for 1 to 8 players, around one screen or online. It follows the rules of a 1980s DOS game, with all-new code, art, text and maps.

## Play

**[Play it in your browser](https://mrazekkarel.github.io/oil-barons/)**

To run it on your own computer, you need [Node.js](https://nodejs.org) 22 or newer. There is nothing to install.

```
npm start
```

Then open http://localhost:8080. The game saves itself in your browser after every step.

### Online

1. One player picks "Start an online game", chooses the settings and gets a six-letter code and a link.
2. The others open the link, or pick "Join an online game" and type the code.
3. The host presses "Start game". There can be 2 to 8 players, one company per browser.

There are no accounts. The game runs in the host's browser, so the host has to keep that tab open. If the host closes it, the others wait, and the host can open the same game again later. A player who drops out can come back the same way.

The browsers talk to each other directly, which means the host and the players can see each other's internet address. The free public [PeerJS](https://peerjs.com) server only helps them find each other.

Many networks don't allow a direct connection. The game then takes a detour by itself, through a free public message server ([EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker) or [HiveMQ](https://www.hivemq.com/mqtt/free-mqtt-broker/)). What goes through it is encrypted with a key made from the game code. That keeps out curious readers, but a six-letter code can be guessed by someone determined, so don't use a company name you want to keep private.

## What's in this version

- A new map every game, with 13 kinds of terrain and about 250 parcels
- Land auctions against five computer companies
- Surveys, drilling, dry holes and gushers
- Royalties, debt and interest, and wells that run dry
- A newspaper at the end of every turn: Congress, oil prices, disasters, blowouts, lawsuits, dilemmas and lucky breaks
- Computer opponents at three levels, on one screen or in free online seats
- Online games for 2 to 8 players, with a code to share, chat and reactions
- A daily challenge: the same map for everyone, and a score to share
- A map you can zoom, with working pumps, gushers, fires and hurricanes
- Records, achievements, and charts of net worth, the oil price and every well
- Installs like an app on phones and computers, and works without a connection on one screen
- Optional extras the original didn't have: company specialties, equipment and oil trading
- Private land deals between players
- Four kinds of game: Classic, Reality (oil pools hidden under the map), Custom and Gamble
- Options for cash, taxes, rivals, surveys, secret goals and a map you draw yourself
- Three ways to win: most money after a set number of turns, a race to a goal, or solo
- Sound effects made on the spot in the browser, with an off switch
- A how-to-play page, and a net worth chart when the game ends

## Development

- `src/engine/`: the rules, with no screen code. The game state is plain data with its own random seed, so a saved game always plays out the same way.
- `src/online/`: online games. `room.js` decides who may do what, `view.js` keeps the game's secrets with the host, `net.js` connects the browsers, and `relay.js` is the detour for when they can't connect directly.
- `src/engine/bot.js`: the computer players.
- `src/daily.js`: the daily challenge.
- `src/ui/`: the screen.
- `sw.js`: keeps the game's files for playing offline. List new files there; a test checks it.
- `src/config.js`: the game's name, and the servers that online games use. To change the name, also change the title in `index.html`.
- `vendor/`: PeerJS, the one library we use, under its own MIT license.
- `docs/rules.md`: every rule and formula, and where we differ from the original.

Run the tests with `npm test`.
