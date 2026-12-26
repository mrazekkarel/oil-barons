# Game rules

This is the rules spec for the browser remake. It describes how the 1980s original behaves, worked out by reading the game's logic, and written in our own words. No code, text, names, map or art from the original belongs in this repository. Company names, headlines, "you hit…" finds, place names and the map will all be new.

Items marked **Decision** are where the remake has to differ from the original or fill a gap.

## Overview

- 1 to 8 players share one screen, or play online. Each runs an oil company. Any of them can be a computer player.
- The board is 50 × 40 squares. Each square has one of 13 terrain types.
- Squares are grouped into parcels. Land is owned by the parcel, and wells are drilled on single squares.
- Each player starts with $1,500,000 and 4 random parcels.
- Net worth = cash + intrinsic value. Intrinsic value grows when you strike oil. Cash can go negative, which is debt.
- Solo play: one person runs two companies against a target.

**Winning** (chosen at setup)
- **Goal game:** first to pass a net worth target, from $2 million up to $1 trillion.
- **Timed game:** highest net worth after a set number of turns.
- **Solo:** either company must reach `turns^(1 + skill/12) × $1.75M` plus up to $375,000, rounded down to a million, within the turn limit. Skill is 1 to 9.
- The game also ends if anyone's cash passes +$1 trillion or debt passes −$1 trillion.

## Order of a turn

1. Land auction
2. Private land deals (not in solo)
3. Each player surveys and/or drills. After the last player there is a 7% chance that everyone gets another go.
4. Royalties, tax and interest for each player
5. Win check
6. News: standings, wells running dry, an 8% chance of an election, then one event

## Terrain (Classic)

Oil = base chance factor. Life = how durable wells are, out of 1000. Payoff is in $ thousands. Survey and drill are cost factors.

| # | Terrain | Oil | Life | Payoff | Survey | Drill |
|---|---|---|---|---|---|---|
| 1 | Desert | 91 | 780 | 375 | 1 | 3 |
| 2 | Plains | 84 | 795 | 475 | 2 | 4 |
| 3 | Brushland | 77 | 810 | 575 | 3 | 5 |
| 4 | Ice pack | 65 | 840 | 700 | 5 | 7 |
| 5 | Lake | 60 | 860 | 850 | 7 | 10 |
| 6 | Coast | 55 | 870 | 1000 | 9 | 14 |
| 7 | Forest | 51 | 890 | 1150 | 11 | 19 |
| 8 | Mountains | 47 | 920 | 1300 | 14 | 24 |
| 9 | Jungle | 43 | 930 | 1450 | 17 | 29 |
| 10 | Swamp | 39 | 945 | 1600 | 21 | 47 |
| 11 | Ocean | 35 | 965 | 1800 | 26 | 115 |
| 12 | Arctic ocean | 31 | 975 | 2000 | 32 | 133 |
| 13 | City | 20 | 750 | 4500 | 40 | 150 |

Easy land is cheap to drill and likely to have oil, but pays little. Hard land is the reverse. In Classic, a city's oil factor is random (0 to 100) for each site instead of the 20 shown. Cities are closed to surveying and drilling at the start of a Classic game.

## Land

The original left land ownership to the plastic board, so the program only knew where wells were. The remake has to track it.

When saving, the original has players list a single square for each parcel they own, so a parcel was several squares, outlined on the printed board. We don't have that board.

**Decision:** the map generator draws about 250 irregular parcels of roughly 8 squares each. The computer picks a random square, and the parcel around it is the one offered.

**Decision:** a rival company that wins an auction holds the parcel, but the land can come up for auction again. Wells stay with the company that drilled them, even if the land is sold.

**Decision:** you may only survey and drill on parcels you own. The code never checks this, but starting parcels, auctions and land deals only make sense if it was the rule on the board.

**Decision:** national parks and government reservations block new surveys and drilling on the whole parcel. Existing wells keep running.

### Auctions

- A turn has no auction 17% of the time. After an auction there is an 8% chance of another (Reality adds a further 18% roll).
- The computer picks a random square and offers its parcel. In Classic, players may ask for a different one or skip.
- If a player owns it, they choose whether to sell. The opening price is then divided by 5 (minimum $1,000) and the sale money goes to them.
- **Opening price** = `$1,000 × F × H × Z × (1 + interest rate)`, where F is random 1 to 13, H is a random whole number from 1 to the turn number (at least 1), and `Z = 1 + G^1.85`. G is the number of squares with active wells within 3 squares of it.
- Five computer companies bid. Each has a fixed reluctance from 0 to 1 (random, or set in options) and bids while it is below the current limit, which starts between 0.74 and 0.99.
- Computer raises are normally `random(0 to G+H) × $1,000 + $1,000`, with occasional jumps: up to about $120,000 late in the bidding, more near wells, and up to $500,000 once the price is above $1 million.
- A player must raise by at least $1,000 and at most $1 million. A big raise scares rivals off by lowering their limit: over 10% → 0.85, over 20% → 0.75, over 30% → 0.60, over 50% → 0.50.
- Players may bid money they don't have and go into debt.
- Once the auctioneer starts calling "going", the computer companies are done. Players can still bid, and each new bid restarts the call.
- Bidding closes after roughly 20 steps, with a 3% chance per computer bid of closing suddenly.

**Decision:** in the original, players grabbed a bid by pressing their number key. Keep that, and add on-screen buttons.

### Private deals

Any player can sell a parcel to another for an agreed price. The buyer must have the cash; no debt.

## Surveying and drilling

A player may survey as many sites as they like, but drilling one well ends their turn. A site with a well, a dry hole or a depleted well can't be used again.

**Costs** (T is the terrain number)
- Survey = `$1,000 × (S + random × (7S + 10T))` + any survey surcharge, where S is the survey factor
- Rig and labor = `$5,700 × D + random × $23,000 × D` + any drilling surcharge, where D is the drill factor
- Cost per foot = `1 + floor(D/10) + random × D`, rounded down
- City sites also pay demolition: $10,000 to $910,000, plus up to $20,000 × turn. In a city there are two separate 8.2% chances, before and after paying, that public protest cancels the job with no refund.

**Depth**
- Maximum is 25,000 ft for ice, for everything from jungle up, and in Reality. Otherwise it is random between B and 2B thousand feet, where `B = 10 + floor(T/2)`, capped at 25,000.
- Ice: oil is never above 19,000 ft. Oceans: oil is always below the sea floor, whose depth is shown. **Decision:** the remake picks a sea floor between 1,000 and 18,000 ft.

**Chance of oil (Classic)**

`chance = Oil/100 × random + 0.05 + A^1.33/7 + D^1.33/10 + S^1.45/33 + R^1.3/50`, capped at 96%

A, D, S and R count active wells touching the site by side, touching by corner, in the ring two squares out, and in the ring three squares out. A gusher counts as two. So drilling beside existing wells is strongly rewarded.

If there is oil, its depth is random between 1 ft and the maximum.

**Survey result** = the true chance ± 15 points (Classic) or ± 9 (Reality), kept between 0% and 96%. Accuracy can be set in options from ± 5 to ± 45.

**Decision:** the original re-rolls the chance and costs each time you open a site, even after surveying it, so an old survey can mean little. The remake fixes them the first time a site is opened, and only nearby wells change the chance.

**Drilling**
1. Choose the maximum depth or a shallower one, and pay rig cost + depth × cost per foot.
2. If oil is at or above that depth, it's a strike. 6% of strikes are gushers, which count as two wells.
3. Otherwise you may go deeper. The new cost per foot is D to 2D, and it adds up with each extension, to a limit of $1,000.
4. Stopping, or reaching the maximum, leaves a dry hole.

**On a strike**
- Pay license fees of $1,000 to $1,000 × (5 + T), and fixtures of $1,000 × (D + up to D + up to 25T).
- Intrinsic value rises by `Payoff × (random + random)` thousand dollars, doubled for a gusher.

Forest and jungle surveys also offer to replant the land for $50,000 to $1 million. In the original it has no effect on play.

## Royalties, tax and interest

- Each well pays `Payoff × (0.67 to 1.67)` thousand dollars every turn. In Classic, city wells instead pay a random $1,000 to $7.8 million.
- Tax is taken from royalties. It starts at 0% in Classic and 5% in Reality.
- If royalties don't bring a player out of debt, interest is charged on the debt. The rate starts at 10%.

## Wells running dry

- **Classic:** happens on 35% of turns. The game makes between 1 and [number of players] passes over the terrain list, picking a random company each time. If it has a well there, the well fails with chance `1 − Life/1000`. The owner picks which one.
- **Reality:** a random strip of 11 × 3 squares is checked, and each well in it has a 20% chance of failing, up to a random limit of 3 to 7 wells.
- A gusher usually loses one of its two wells.

## Events

One event per turn. There is always a 0.8% chance of wealth redistribution first. Otherwise:

| Turns | Congress | Company dilemma | Friendly events | Full table |
|---|---|---|---|---|
| 1–3 | 39% | 9% | 48%, of which free parcel is 20 points | 4%, mostly market news |
| 4–11 | none | none | 40% | 60% |
| 12 on | 26% | 11% | none directly | 63% |

**Full table (out of 20):** investigation 3, lawsuit 3, maintenance fees 3, blowout 2, safety inspection 2, embargo 1, oil glut 1, price report 1, disaster 1, cost change 1, well fire 1, friendly event 1.

**Friendly events**
- **Free parcel:** the parcel around a random square goes to a random player, if unowned and not a park.
- **Seepage:** a random player gets a free well on an unexplored square they own. Not on ice, lake, ocean or city.
- **Windfall:** up to $6 million, plus up to $1 million for every 3 turns played. 42% of the time a surtax of 2% to 111% applies, so it can cost money.
- **Interest rates:** double, fall 20%, rise 20%, jump to a random 0–75%, or drop to 3%. Kept between 1% and 75%.

**Prices.** Each of these multiplies every terrain's payoff for the rest of the game (minimum 10).
- Price report: usually ×0.6 to ×2.2, rising more often than falling.
- Embargo: ×1 to ×3, and half the time it also opens cities, parks and reservations for the next turn. The other half, it is an ordinary price report.
- Glut: ×0 to ×1, usually low.

**Cost changes:** surveying or drilling surcharges go up, or are wiped.

**Congress.** The President vetoes 30% of bills. Bills are equally likely:
- new national park or reservation
- grant to one player ($50,000 + up to $100,000 × turn)
- ban on one terrain type, or lifting the ban if there is one
- royalty tax up by as much as 25 points (6% chance of abolishing it instead)
- survey surcharge
- next auction and exploration skipped
- tax on every company
- payment to every company
- Rare (1.5%): all companies are nationalized and the game ends.
- In a timed game about to end, a park bill becomes an extension of 2 to 6 turns.

**Accidents**
- **Blowout / well fire:** the owner picks a response. The well is lost if it fails.

| Response | Success | Cost |
|---|---|---|
| Expert | 95% | $5,000 + up to $75,000 × turn |
| Mid-price | 63% | $2,000 + up to $35,000 × turn |
| Cheap | 22% | $1,000 + up to $5,000 × turn |
| Do it yourself | random | free |
| Ignore | 0% | free |

- Blowouts on water or swamp can cause a slick. Clean-up costs $5,000 + up to $25,000 × turn, or $500,000 + up to $125,000 × turn at sea. Ignoring it nearly always brings an investigation or lawsuit.
- **Disaster:** the type depends on the region. A well hit is destroyed 10% of the time, unharmed 9%, and otherwise needs repairs of $25,000 + up to $15,000 × turn × T. Hurricanes start on the south-east coast and move 10 to 24 squares north-west, hitting wells on the way.

**Law and paperwork**
- **Maintenance:** $5,000 + up to $10,000 × turn per well, for everyone (55%) or one player. Players with no wells pay a small service charge.
- **Safety inspection:** pay up to $500,000 × turn, fake it, bribe, or ignore. 10% of the time it's a commendation instead.
- **Company dilemma:** a two-way choice for one player, such as a shady deal, a strike threat or waste disposal. The dishonest choice puts a mark on the company's record.
- **Investigation:** goes to a company with a mark, or a random one. It misses its next turn. The next investigation event brings the verdict: 54% are dropped, and the rest go to trial.
- **Lawsuit:** a claim of about $4,000 up to $173,000 × turn, which goes to trial.
- **Trial:** choose a defense with a 93%, 66%, 33% or 22% chance of winning, dearest first, or defend yourself at random odds. Bribing the judge or calling in organized crime usually works but leaves a new mark.
- **Wealth redistribution:** $50,000 × turn + up to $1 million moves from the richest to everyone, from the richest to the poorest, or from everyone to the poorest.

### How the remake handles events

**Decisions**, mostly where the original relied on the paper board or left something odd:
- **Free parcel:** if the random square is on land that is owned or closed, we draw again until we find open land. Land held by rival companies counts as owned.
- **Accidents and disasters:** a random spot is drawn, then one of the wells in a wide strip around it is hit. With no wells there, nothing happens. The kind of disaster follows the terrain of the well, and wells in the south-east get hurricanes.
- **Repeats:** after a fire, a blowout or a seepage there is a 5% chance that the same thing happens again straight away.
- **Records:** bribery leaves a mark too. Marks are shown in the turn results, since everyone shares one screen.
- **Failed bribe:** if the safety inspector runs off with the money, the repairs still have to be paid.
- **Waste:** two near-identical waste dilemmas are one story here, drawn twice as often. The price shown is the price charged.
- **Extra turns:** Congress can only extend timed games, not solo ones.
- **Price of a barrel:** starts at $25 and moves with the royalties. It is there to show the trend and changes nothing by itself.
- **Seized industry:** the game ends and the company with the highest net worth wins.
- **Missed turns:** a company that misses its turn can still bid at the auction.

## Game modes

- **Classic:** everything above.
- **Reality:** oil is placed under the board before play and never moves.
  - 8 to 17 pools, about 255 to 400 squares of wandering path in total, each at 0 to 26,000 ft.
  - Every terrain has payoff 2000 and life 800. Cities are open, parcels can't be swapped at auction, and tax starts at 5%.
  - Survey factors, terrain 1 to 13: 10, 10, 20, 10, 10, 10, 15, 30, 25, 25, 30, 30, 40.
  - Drill factors: 5, 5, 8, 10, 12, 5, 17, 25, 35, 40, 150, 160, 125.
  - On oil, surveys read 41% to 91%. Off oil they read under 5%, or higher near a pool. 1.1% of surveys are pure noise. **Decision:** the original adds 70 points for each diagonal oil square but only 10 for each side-by-side one, which looks like a typo for 7. The remake uses 7.
- **Quick:** either mode without news events or dry wells. After the first turn, 60% of turns skip the auction.
- **Custom:** starts from the Classic numbers, except cities: oil 99, survey 65, drill 185, and they pay royalties like any other land.
  - Choose hidden pools or Classic odds. With hidden pools, a richness from 1 to 9 sets how much oil there is.
  - Terrain can be as in Classic, shuffled in secret, all the same, or set one by one: oil 1 to 99, cost 2 to 255, life 11 to 996, payoff 16 to 8192. The survey factor is half the cost, plus 1.
  - Finding oil: each terrain's factor up or down by as much as 39 (kept between 9 and 99). Costs: about half or double. Life: up or down by as much as 199, the same for every terrain. Payoff: half or double.
- **Gamble:** the computer picks every factor, the starting cash (up to $10 million), tax and interest (0 to 74%), survey error, land supply and whether cities are open, and shows none of the terrain numbers.
- **Options for any mode:**
  - Land for sale, 1 to 40 (8 is normal), called L here. No auction on 21% − L/2 % of turns, another auction L% of the time, and with hidden pools a further L + 10%.
  - Whether players may ask for a different parcel (yes in Classic, no in Reality).
  - Rival names, and how low their reluctance is: 0.075, 0.22, 0.33, 0.5, 0.67, 0.75 or random.
  - Starting parcels (1 to 12), first President, cities open, tax (0 to 45%), interest (5 to 35%), survey error (5 to 45 points, or unknown).
  - Starting cash: usual, set per company, or random up to $25 million, the same or different for each. Only in games with a set number of turns.
  - Secret goal (75% to 125% of the one chosen) or a secret last turn, from a chosen range.
  - A hand-drawn map.

**Decisions for these modes**
- **Ordering terrain by hand** isn't separate. Setting each terrain one by one does the same and more.
- **Richness** has no effect in the original because of a slip in its code. Here it works: about 50 to 150 squares of path per level.
- **Pools at sea or under ice** can be at any depth, but never above the sea floor.
- **Gamble with a goal:** starting cash is at most half the goal, so nobody can win on the first turn.
- **Extra "you hit…" items** typed in by players are left out.
- **Private deals** can be made before or after the auction, but not during bidding or for the parcel on offer.
- Games can be saved and resumed.

## Our own additions

- **Sound:** all new, generated from tones and noise. Nothing is copied from the original's tunes.
- **Net worth chart:** the game keeps every company's net worth after each turn and draws it at the end.
- **Map:** generated fresh, with ice in the north, ocean along the edges and desert in the south. **Decision:** we don't reuse the original map.

- **Charts:** the same chart can be opened at any time, with the oil price and what every well has cost and earned.
- **Moving map:** pumps, fires, slicks and storms are drawn on top of the board. They change nothing in the rules.
- **Records and achievements** are kept in the player's own browser. Wins count when one person plays for themselves: online, solo or against the computer.

### Computer players

Not to be confused with the rival companies, which only bid. A computer player runs a whole company by the same rules as a person.

- They come in three levels. Easy ones survey little, stop drilling early and make mistakes. Hard ones survey a lot, and borrow when it pays.
- They only use what a person could know. Hidden pools, the true chance of oil and a secret goal are never looked at.
- They bid at auctions up to what a parcel is worth to them, and go on bidding after "going" is called, as players may.
- **Deals:** they answer an offer at once and name the price they would settle for. On 30% of turns one of them may make a person an offer.
- They don't vote on auctions or hold up pages. In solo games there are none.

### Daily challenge

- Everyone gets the same map, land and first auction on the same day (UTC), against the same three computer players: easy, normal and hard.
- 12 turns, Classic on weekdays and Reality at the weekend, without the extras below.
- What happens later depends on what you do, so two games are never quite the same.
- The first finished game of the day counts. After that it's practice.

## Optional extras

These change the original rules, so they are **off** unless switched on at the start. With all of them off, every formula above holds as written.

**Company specialties.** Each company has one. Random ones are dealt without repeats as long as there are enough.

| Specialty | Effect |
|---|---|
| Offshore crew | Rig and footage cost 40% less on lakes, coasts, ocean and arctic ocean |
| Sharp surveyors | Surveys cost half (not the surcharge), and their error is halved |
| Lucky wildcatters | 18% of strikes are gushers instead of 6% |
| Land agents | Pay 20% less for land won at auction; a seller still gets the full price |
| Careful engineers | Wells run dry half as often; maintenance and disaster repairs cost half |
| Fine refiners | Wells pay 10% more |

**Equipment.** Bought on your own go before drilling, with cash in hand. Three levels each.

| Equipment | Per level | Prices |
|---|---|---|
| Drill bits | Rig and footage cost 12% less | $400,000, $1 million, $2.5 million |
| Survey kit | Survey error × 0.75 | $250,000, $600,000, $1.5 million |
| Pumps | Wells pay 8% more | $750,000, $2 million, $5 million |
| Safety gear | 25% off the risk of running dry, maintenance and disaster repairs | $300,000, $800,000, $2 million |

**Oil trading.**
- The price of a barrel swings between 50% and 180% of its normal level. Each turn it moves a quarter of the way back to normal, plus or minus up to 30 points. Royalties move with it.
- On your go you choose whether this turn's oil is sold, half stored or all stored, and you can sell from the tank at today's price. Tax is paid when oil is sold.
- 3% of the oil in a tank is lost every turn.
- Stored oil isn't part of net worth. On the last turn of a timed or solo game it is sold automatically. If the game ends any other way, it is worth nothing.

## Online play

The rules are the same as around one screen. These are the **decisions** about who does what when everyone has their own.

- **The host's browser runs the game.** It checks every move, and sends the others only what they would see at the table. Hidden pools, coming results, a secret goal and how keen the rivals are never leave the host. A host who opens the browser's developer tools could look them up, so play with people you trust.
- **Connections:** browsers connect directly if their networks allow it. After 4 seconds without success the game also tries a detour through a public message server, and uses whichever works first.
- **One company per browser**, 2 to 8 in all, and the host can fill free seats with computer players. Solo games and a different starting cash per company are only for games on one screen.
- **Pages without a choice** (results, news, the end of an auction) turn once everyone has pressed the button. The host can go on without waiting after pressing it.
- **An auction** starts as soon as one player wants it. Skipping it takes more than half of the votes once everyone has voted, and otherwise another parcel comes up. If parcels can't be swapped, it is skipped only when more than half want that, and until then the page stays.
- **Bidding:** one player at a time can stop the clock to bid, for 20 seconds at most. "Going" is called every 2 seconds instead of 1.1.
- **Private deals:** one side makes an offer, and the other has to accept it.
- **Someone who is gone** keeps their company. The host plays for them until they are back, except that nobody bids or trades land for them. The host can also step in for a player who is connected but not reacting. That ends with that player's next move.
- **Chat:** messages go through the host to everyone and are not saved. At most 200 characters each, and 6 per player in 10 seconds.
- **Coming back:** from the same browser, or from any other with the game's code and the same company name.
