# Oil Barons

A browser game about buying land, surveying it and drilling for oil, for 1 to 8 players around one screen. It follows the rules of a 1980s DOS game, with all-new code, art, text and maps.

## Play

**[Play it in your browser](https://mrazekkarel.github.io/oil-barons/)**

To run it on your own computer, you need [Node.js](https://nodejs.org) 22 or newer. There is nothing to install.

```
npm start
```

Then open http://localhost:8080. The game saves itself in your browser after every step.

## What's in this version

- A new map every game, with 13 kinds of terrain and about 250 parcels
- Land auctions against five computer companies
- Surveys, drilling, dry holes and gushers
- Royalties, debt and interest, and wells that run dry
- A newspaper at the end of every turn: Congress, oil prices, disasters, blowouts, lawsuits, dilemmas and lucky breaks
- Private land deals between players
- Four kinds of game: Classic, Reality (oil pools hidden under the map), Custom and Gamble
- Options for cash, taxes, rivals, surveys, secret goals and a map you draw yourself
- Three ways to win: most money after a set number of turns, a race to a goal, or solo
- Sound effects made on the spot in the browser, with an off switch
- A how-to-play page, and a net worth chart when the game ends

Online play is planned for version 2.

## Development

- `src/engine/`: the rules, with no screen code. The game state is plain data with its own random seed, so a saved game always plays out the same way.
- `src/ui/`: the screen.
- `src/config.js`: the game's name. To change it, also change the title in `index.html`.
- `docs/rules.md`: every rule and formula, and where we differ from the original.

Run the tests with `npm test`.
