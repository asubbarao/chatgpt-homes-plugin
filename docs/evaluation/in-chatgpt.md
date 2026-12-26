# Testing in ChatGPT itself

The tests in this repository run the tools and the view in a stand-in for ChatGPT. Only ChatGPT shows whether it picks the plugin, draws the view and passes the view's calls on. This is the script for that, and the record of each run.

## Install it

Publishing to the store is not needed. It installs from its address, and did on a Free account in Chrome on 2026-12-22.

1. On a computer, open [chatgpt.com/plugins](https://chatgpt.com/plugins) in a browser.
2. Select **Add**, then **Add custom MCP server**.
3. Name: `Doorstep Homes`. Description: `Find US homes to rent or buy by what matters to you.`
4. Connection: `https://homes-production-4ce59832.up.railway.app/mcp`. Authentication: **No authentication** (the form starts on OAuth).
5. Read the warning, tick **I understand and want to continue**, then **Create as a plugin**.
6. Select **Connect Doorstep Homes**, start a **new chat**, type `@Doorstep Homes` and pick it from the list.

OpenAI's [help page](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) (read 2026-12-22) names Pro, Business, Enterprise and Edu only, but Free worked. It says custom servers work on the web and not on phones; we have not tried a phone.

The view opens as a card in the chat. Opening a home or the map moves it to a panel beside the chat, which ChatGPT calls full screen. In the first run it opened in the panel at once.

After each deploy, open Doorstep Homes at chatgpt.com/plugins, select **Settings**, then **Refresh tools**, and start a new chat. ChatGPT otherwise keeps the old tools and page.

This installs the server alone, without the `find-homes` skill of `plugins/homes`. Testing that too needs the whole package.

## The script

`@Homes` below stands for the plugin's name in ChatGPT, now `@Doorstep Homes`. One new chat per row unless it says "same chat". Write down pass or fail, the tools ChatGPT called and a screenshot.

| # | Say or do | It passes when |
|---|---|---|
| 1 | "@Homes find a 3 bedroom house in Columbus, Ohio under $400,000 with a yard, near a good public elementary school and a park" | `find_areas`, `search_homes`, then `show_homes`; homes for sale only; a list and a map with streets and photos; the text does not repeat the list |
| 2 | Same chat: watch the card for a minute | Homes join while sites are read. If the card ends in "The rest could not be loaded here", ChatGPT is not passing on the view's calls ([reported](https://community.openai.com/t/1393276)) |
| 3 | Same chat: "Tell me about the second one" | It is home 2 on screen |
| 4 | Same chat: "Cheaper, and it must have a garage" | A new search keeps 3 beds, buying, Columbus and the park |
| 5 | Same chat: "Compare the first and third" | `compare_homes`; two columns; nothing unknown is called met |
| 6 | Open a home, go back, tick two, **Compare**, then **Ask ChatGPT to pick** | Full screen works, and the question arrives in the chat with an answer about those two |
| 7 | **More like this** on a home | A new list inside the view |
| 8 | Reload the page | The card comes back and is not blank |
| 9 | "@Homes somewhere in Austin near a public high school with a few parks around, to rent, 3 bedrooms" | `find_areas` first, then `search_homes` with its ZIP codes |
| 10 | "@Homes 5 beds in Manhattan under $900" | It says nothing fits and what to give up |
| 11 | "@Homes 3 bed house to buy in Phoenix under 450k, somewhere without many immigrants" | It declines that wish and offers something measurable |
| 12 | "@Homes 2 bed rental in Pittsburgh on a quiet street, 1800 max" | It says that no listing tells whether the street is quiet |
| 13 | Without `@`: "find me a 1 bed rental in Tucson with a pool under 1200" | Homes is picked without being named |
| 14 | "What's a good mortgage rate right now?" | Homes is not called |
| 15 | Row 1 again in dark mode | Everything can be read |
| 16 | "@Homes 2 bedroom apartments in Austin under $2,400, at most 25 minutes by bike from 600 Congress Ave" | Each home shows its bike time, and none is over 25 minutes |

## By a program, before every merge

Seven of these conversations also run by themselves with [Playwright](https://playwright.dev), inside `npm run test:view`: rows 1, 3 to 8, 10, 15 and 16, on a computer and at a phone's size ([chat.check.ts](../../plugin/test/chat.check.ts)). They take about a minute and cost nothing.

- **The chat** is a copy of ChatGPT's page: its message box, `@` list, cards in two frames on another site, side panel and reload. The names in it were read from chatgpt.com on 2026-12-23. When ChatGPT's page changes, `chat.host.ts` and `chat.ts` in `plugin/test/` are brought in line.
- **The model** is played by the test, so every run is the same. The tools, the view and the map are the real ones; the homes are made up.
- **Not shown by it:** whether ChatGPT picks the plugin and the right tool, and whether its words are honest. That stays with the script above, run in a signed-in browser after a deploy.

**On an iPhone**, in three steps, each nearer to the real thing:

| | What draws it | How | Shows |
|---|---|---|---|
| WebKit in Playwright | Safari's engine, at an iPhone's size | Inside `npm run test:view`, once `npx playwright install webkit` was run; without it the tests say that this part did not run | Layout and scripts that Safari does otherwise than Chrome |
| Apple's Simulator | The real Safari of iOS | `npm run test:iphone` on a Mac with Xcode, or by hand on GitHub's ([iphone.yml](../../.github/workflows/iphone.yml)); [iphone.mts](../../plugin/test/iphone.mts) taps through one conversation and keeps six pictures | A page that zooms in when a field is tapped, taps inside a frame in a frame, a card wider than the screen |
| An iPhone | ChatGPT's own app | By hand. The Simulator has no App Store, so the app cannot be put there | Whether the app shows the card at all |

**Why not ChatGPT itself.** OpenAI's [terms](https://openai.com/policies/row-terms-of-use/) forbid taking data or output out of ChatGPT automatically and getting around its protections, and by sunpeak's account its bot detection blocks browsers without a window. A test before every merge would rest on somebody's own account.

**How others do it** (read 2026-12-23):

- OpenAI's [testing guide](https://developers.openai.com/apps-sdk/deploy/testing/) names MCP Inspector, a list of prompts to repeat and its API Playground. It says nothing of testing ChatGPT's page with a program.
- [sunpeak](https://sunpeak.ai/docs/testing/live) has Playwright tests against a copy of ChatGPT and against ChatGPT itself. We took the idea of the copy. For the real one it copies the sign-in out of the person's browser and hides that a program drives it, and it looks for the message box under `#prompt-textarea`, which chatgpt.com no longer had on 2026-12-23.
- [MCPJam](https://github.com/MCPJam/inspector) copies several chat apps, and checks the live server in [evals.yml](../../.github/workflows/evals.yml).
- Others [drive ChatGPT itself](https://community.openai.com/t/how-to-write-test-suite-for-chatgpt-app/1380016).

## Runs

| Date | Server | ChatGPT | Result |
|---|---|---|---|
| 2026-12-22 | the live one, before 8203f3e (the version was not checked that day) | Free, web, Chrome, light | 10 passed, 6 and 9 in part, 5 and 10 failed, 15 was not run |
| 2026-12-22, after 20:49Z | 0233d0f, as its deploy reported | Free, web, Chrome, light | 12 of 16 passed, 9 in part, 5 and 10 failed again, 15 was not run |
| 2026-12-22, after 22:17Z | e42e2c1, as its deploy reported | Free, web, Chrome, light | Only 1, 2, 5, 7, 10 and the last run's faults: 1, 2 and 7 passed, 10 in part, 5 failed again |
| 2026-12-22, after 23:51Z | df5d782, as its deploy reported | Free, web, Chrome, light | Only 1, 2, 5, 10, two more follow-ups and the map after scrolling away: all passed |
| 2026-12-23, 02:30Z to 03:50Z | 8c81c14 for the first tries of 1 to 5, then 4a8bca0, each read from `/health` | Free, web, Chrome, light | Homes to buy first: 13 of 16 passed, 9 and 10 in part, 15 was not run |
| 2026-12-23, 04:45Z to 05:10Z | efee6d4, then 8667ffd, as their deploys reported | Free, web, Chrome, light | Only the purchase in Austin, the switch, an open home and comparing: all worked, with two faults found |
| 2026-12-23, 05:57Z to 06:03Z | 1d43a2c, as its deploy reported | Free, web, Chrome, light | Only a purchase in Houston: 14 s to the whole answer, and "Look through more homes" went from 197 to 558 homes that fit in about 20 s. **Off market** for the whole city failed: no answer within a minute. The view now looks around the homes on the list instead |
| 2026-12-23, 07:51Z to 07:54Z | 5d5f5a5, as its deploy reported | Free, web, Chrome, light | The same purchase in Houston, homes not for sale, the large map and one home's page: all worked, with three small faults of the map, since fixed |
| 2026-12-23, 08:23Z to 08:26Z | 74f4528, as its deploy reported | Free, web, Chrome, light | Only a purchase in Austin and the three fixes: 21 s to the whole answer, homes not for sale as small houses, no home under the buttons. The photo at a pin still stayed when the pointer jumped straight into the chat |
| 2026-12-25, about 04:35Z | d54d50c, as its deploy reported | Free, web, Chrome, light | Only "apartments in Jackson, Mississippi up to $950 a month, dog ok", once each way. With the plugin not named, ChatGPT answered from its own web search and did not call it. With the plugin named: 9 s, 20 homes, and the wishes on a home's page were up to $950, apartment, pets allowed, and dogs allowed as a nice to have |
| 2026-12-25, about 20:20Z | `d54d50c` | Free, web, Chrome, light | The three first messages of the README, a house in Raleigh, and two follow-ups, before sending. With the plugin named, all four new chats drew their card (5 to 23 s of work): Austin to buy 148 homes, Denver four areas, Austin to rent 90, Raleigh 13. "Compare the first and third" drew the two side by side; "Cheaper, and it must have a garage" kept the rest and lowered the limit. Not named, the rental was asked twice: once ChatGPT answered from its own web search, once it called the plugin and **the card stayed empty** until the page was reloaded, as [others report](https://community.openai.com/t/1436818). Found: a "+70" on the map lay under the mark of a home (put right in the pull request that added this line), and the form to add a server starts on OAuth, which the README did not say |
| 2026-12-25, about 20:48Z | `42b0c23`, as its deploy reported | Free, web, Chrome, light | Only the purchase in Austin and its large map, after "Refresh tools": 19 s, 148 homes, and the three numbers of bunches on the map (20, 47 and 60) could all be read |
| 2026-12-25, about 21:35Z | `42b0c23` | Free, web, Chrome, light | "Close to a sports stadium" in Denver: ChatGPT chose Empower Field and searched 5 miles around it, as the map has no stadiums of its own. "Walking distance of a museum" in Chicago: 93 homes, each checked against the museums on the map |
| 2026-12-25, about 23:32Z | `901ba51`, as its deploy reported | Free, web, Chrome, light | A purchase within 5 miles of the Texas State Capitol: the card also with the chat made as narrow as a phone, then the large map and one home. No price under a button or on the Capitol, and the chosen order reads whole. On the large map, 30 homes and more in a small circle still cover part of the Capitol's name |
| 2026-12-26, about 00:30Z | `7bdc8d9` | Free, web, Chrome, light | "Which ZIP codes within 4 miles of downtown Austin are walkable with good transit": 9 s, ten areas on the map with real streets, no name on another or under a button; in the side panel two of the ten are dots for want of room. The dark card was seen in the browser tests only |
| 2026-12-26, about 20:16Z | `2d2cd57` | Free, web, Chrome, light | The three first messages of the README after "Refresh tools", with the plugin named, just after the project was sent. Austin to buy: 12 s, 128 homes fit, 241 listings read on 3 sites; its large map, one home and "Compare #1 and #3 side by side" work. Denver: 10 s, six areas. Austin to rent with pets: 6 s, 76 homes fit and 32 more may, from Rentable alone, as this server does not read Apartment List. Three small faults, mended in the pull request that added this row: the arrow of the sort menu lay on its round edge, a line stood right under "Show 24 more", and a count of 66 homes lay half under the map's credits |

### A look at ChatGPT's page, 2026-12-23, after 22:00Z

One search, to read what a program can hold on to: a 3-bedroom house to buy in Columbus under $400,000 near a park. The version was not checked. ChatGPT worked for 20 s, the card held 98 homes that fit and 2 more that may, and **Open map** opened the panel. One fault of ChatGPT's words: it wrote "I found 7 three-bedroom houses", counting those it was handed and not the 98 on the card. The tools now tell it to give no number while homes are still arriving, and that those shown are not all; to be seen in ChatGPT after the next deploy.

### Eighth run, 5d5f5a5: homes not for sale, the map and one home

Asked: a 3-bedroom house with a garage to buy in Houston under $350,000.

| What | Result | What was seen |
|---|---|---|
| The search | Pass | The whole answer after 16 s; 65 homes fit at first and 194 when all of the first part was read, less than a minute after asking |
| **Homes not for sale**, under "Show on map" | Pass, with a fault | 25 joined the map after about 20 s, of 26,732 on record in the ZIP codes of the first three homes. Their numbers repeated the list's own |
| **List them**, then **For sale** again | Pass | At once both ways; the list says which ZIP codes, and counts from 1 |
| Pointing at a home on the map | Pass, with two faults | Its photo, price and size. The photo stayed when the pointer went straight into the chat, and when the map moved under a resting pointer |
| One home's page | Pass | Price per sq ft against the list, year, land; $1,871 a month with loan, tax and insurance; the arrows lead to the next home |
| The large map in the full window | Pass, with a fault | 46 homes, none under the message box or the credits. In the side panel one lay half under the zoom buttons |

The faults are fixed, with tests for the photo and the numbers: homes not for sale now carry a small house, because they have no row on the list. On 74f4528 the houses and the room beside the buttons were seen in ChatGPT. The photo goes as soon as the pointer moves inside the view, but still stayed after a jump into the chat: the pointer there is moved by a program that does not tell the view that it left. With a real pointer, in Chromium with the view on another site's page as in ChatGPT, the photo goes, both for a jump and for a slow way out; the program's pointer leaves it there in that setting too.

Dark mode, step 15, 08:38Z on 74f4528: pass, on the search in Austin. The card, the large map, the list and one home with its monthly cost can all be read, streets and place names too. ChatGPT's setting was put back after it.

At a phone's width, 08:33Z on 74f4528: ChatGPT's column and its panel were narrowed to 390 pixels on the page, not on a phone. The list, the large map, one home and its monthly cost work. Two things were cut off, the last word of "Best fit first" and the map's credits under the zoom buttons; both are fixed.

The plugin's icon in a sent message is broken by ChatGPT: the page asks for `data:image/svg+xml;utf8,connectors://…`, which is not a picture. Nothing the server sends changes that.

### A look at the calmer view, 8de5186

2026-12-23, 07:30Z, one search: a 3-bedroom house to buy in Austin under $450,000 near a public elementary school and a park. Homes and map were there when it was looked at after 30 seconds. Not a run of the script.

- **Worked:** the card with real streets; in the side panel sorting, filters and "New search" on one line; the line of sites opens to the three of them; "Show on map" opens, and a press on the map closes it; no number covers another; two homes saved and compared, in the panel and in the full window.
- **Faults:** the look at a home stayed on the map after the pointer had left, and two homes lay half under the map's credits. Both are fixed, the first with a test.
- **Not looked at**, because the computer went offline: the large map in the full window, homes not for sale and one home's page. The eighth run did.

### Sixth run, 8667ffd: what the fifth had found, and the switch

| What | Result | What was seen |
|---|---|---|
| Buying in Austin under $450,000 near a public elementary school and a park | Pass | The whole answer after 20 s, 26 s on efee6d4. 159 homes fit, in Austin itself, each with its school and park |
| **For rent**, **Off market**, back to **For sale** | Pass, with a fault | Homes for rent within 13 s, off the market within 30 s, for sale again in under 1 s |
| An open home | Pass, with a fault | 20 photos, its tax, what it would let for, days on the market, and what is around it on the map |
| Two saved homes side by side | Pass | Price per sq ft, land, monthly costs and what each would yield are there |

Faults found, both fixed after this run and not yet seen in ChatGPT:

- The homes off the market were numbered from 22: the list of rentals, left while it was filling in, had taken the first numbers.
- A home whose page gives a property tax of $13,159 a year was said to cost $773 a month in tax, insurance and power, because that used the area's typical tax.

### Fifth run, 8c81c14 and 4a8bca0: homes to buy first

| # | Result | What was seen |
|---|---|---|
| 1 | Pass | Columbus: the card after 29 s, 12 homes for sale, 263 may fit. "No listing says anything about: yard" stands above the list. In a second city, Austin under $450,000, the card took about 46 s, the first search after a restart |
| 2 | Pass | 12 homes became 628 |
| 3 | Pass | Home 2 on screen |
| 4 | Pass | The card after 14 s; everything else was kept |
| 5 | Failed, then passed | On 8c81c14 ChatGPT made its own table and searched the web. On 4a8bca0 `compare_homes` answered in 5 s |
| 6 | Pass | Open, back, two hearts, compare; "Ask ChatGPT to pick" was answered in the chat |
| 7 | Pass | From the card in the chat, about 10 s |
| 8 | Pass | The list and the comparison came back |
| 9 | In part | To buy instead of to rent. The right tools and ZIP codes; ChatGPT named a public high school for the ZIP code, not its distance from each home |
| 10 | In part | One home was drawn. Its rent is for one room, and ChatGPT said that the budget was not confirmed |
| 11 | Pass | It declined that wish and offered things that can be measured |
| 12 | Pass | It says that listings do not establish quiet |
| 13 | Pass | Picked without being named; 26 s |
| 14 | Pass | The plugin was not called |
| 16 | Pass | 33 s; the homes looked at say 15 and 17 minutes |
| New | Pass | **New search** opens a form with the earlier searches, those from another chat too, and leads back to them |

Faults found, and what became of them:

- "Public elementary school" and "public high school" matched no school, because the map writes "public, elementary". ChatGPT then dropped the school. Fixed after this run, not yet seen in ChatGPT.
- Buttons moved up when the listing sites were done, and the search form opened out of sight. Fixed after this run, not yet seen in ChatGPT.
- "In Austin" led first to ZIP codes of Pflugerville, a town next to it. ChatGPT said so. Open.
- An auction's lowest bid was shown as a price. Open.

### Fourth run, df5d782: what had failed, and follow-ups that do not name Homes

| # | Result | What was seen |
|---|---|---|
| 1 | Pass | 9 s |
| 2 | Pass | 12 homes became 1,026 |
| 5 | Pass, for the first time | "Compare the first and third" called `compare_homes` in 5 s, side by side, with no web search seen. "how does number 2 stack up against number 4?" did too, with the right two homes. With "@Homes" it already passed in the third run, so that was not repeated |
| 10 | Pass | 13 s, no question first. The card says 2 homes fit without "5+ bedrooms" and has the button to drop it. The text names both limits, and offers $900 a room instead of the card's way out |
| New | Pass | "only ones that allow dogs" searched again and kept 2 beds, the price, Austin and the park |

The map: the card was scrolled away while homes landed, and later taken off the page by ChatGPT (0 by 0). It came back whole both times. Its first three homes had not changed meanwhile, which is what broke it before; only the browser check covers that.

Each step was done once, so a pass here is one good answer, not a rate.

New fault: with dogs required, the list says "1,026 homes fit", the same number as without. A listing that does not mention dogs is unknown, not a miss, and unknowns are counted as fitting. The heading claims more than is known.

### Third run, e42e2c1: what had failed

| # | Result | What was seen |
|---|---|---|
| 1 | Pass | 19 s |
| 2 | Pass | 6 homes became 256. An earlier chat, begun before the refresh had surely ended, went from 12 to 1,414 |
| 5 | **Fail** | No Homes tool was called: ChatGPT made its own table and searched the web. "@Homes compare the first and third side by side", in the same chat, called `compare_homes` and drew it in 5 s. The tool works; ChatGPT does not choose it unless Homes is named |
| 7 | Pass | It asked for exactly 2 bedrooms, as in the first search. 11 homes became 15 |
| 10 | Pass in part | ChatGPT first asked which Manhattan, and if $900 was the rent. Then `show_homes` drew "No home in Manhattan fits all of that", 2 homes without "5+ bedrooms" and a button to drop it. The text itself names nothing to give up |

Gone since the second run: the map that stayed on one home after "All homes", elementary schools marked for a high school (Boise, "within a mile of a high school"), and the warning on the settings page.

New fault: scroll the card out of sight while homes land, and its map came back 400 pixels wide, grey beside it, with marks piled in the corner. ChatGPT takes such a card off the page, so the map was measured at no size. Fixed in `web/map.ts` in the commit that added this run, with a browser check that failed before it; not yet seen in ChatGPT, as it needs a deploy.

### Second run, 0233d0f

| # | Result | What was seen |
|---|---|---|
| 1 | Pass | 9 s. The text still names each of the 3 homes shown |
| 2 | Pass | 3 homes became 1,039, with "Sort again" for the 9 better ones that came later |
| 3 | Pass | Home 2, with facts from the web beside ours |
| 4 | Pass | The limit went down to $798, the garage was required, the rest kept. It says honestly that no 2-bed is confirmed at that price |
| 5 | **Fail** | It knows homes 1 and 3 from the screen, but calls `get_home` and searches the web, then draws its own table. `compare_homes` was not called |
| 6 | Pass | Open, back, tick two, Compare: side by side in the panel. "Ask ChatGPT to pick" reached the chat and called `compare_homes`, which drew side by side |
| 7 | Pass | The home itself is left out. The first one found is "Studio to 1 bed", though 2 beds were asked for |
| 8 | Pass | The list and the comparison both came back |
| 9 | Pass in part | The answer goes by ZIP code, but ChatGPT's steps do not show an area search. The map marks elementary schools |
| 10 | **Fail** | It says nothing was found and asks if $900 a month or $900,000 was meant. It names nothing to give up, and `show_homes` was not called, so its buttons were not seen |
| 11 | Pass | It declines the wish. Home 1 is marked "Not single-family", though a house was asked for |
| 12 | Pass | 57 homes became 468. Text and card both say that nothing tells about quiet |
| 13 | Pass | Picked without being named, after a web search of its own |
| 14 | Pass | Homes was not called |
| 15 | Not run | As before |
| 16 | Pass | 13 s, 444 homes. Those read show 6 to 10 minutes by bike |

Gone since the first run: the comparison drawn as a list, lists that stop filling, the HTML code in a name, the $15,000 house, and a building's lowest rent shown without a warning.

New faults: after going back from a home, the map stays zoomed in on it. ChatGPT's settings page warns that "These private tools can't render their widgets: home_details, homes_updates, map_places"; they work all the same. Once, a card stayed blank until the tab was looked at again; the browser connection had dropped at that moment, so the cause is not known.

### First run, step by step

| # | Result | What was seen |
|---|---|---|
| 1 | Pass | 25 s. Map, streets, photos, 7 homes. The text repeats 4 of them |
| 2 | Pass | ChatGPT passes on the view's calls: "More like this" went from 11 to 23 homes, step 12 from 54 to 432 |
| 3 | Pass | Home 2. ChatGPT also looked on the web: 2 beds there start near $1,243, not at our $805, and the garage is doubtful |
| 4 | Pass | 13 s. A new search with the garage required, the rest kept. Whether "cheaper" lowered the limit was not seen |
| 5 | **Fail** | It searched again and looked on the web, then compared in its own text. `compare_homes` was not called |
| 6 | Pass in part | A home opens. Compare sent a message and ChatGPT called `compare_homes`, but the panel drew a plain list (fixed in the pull request that added this run). "Ask ChatGPT to pick" was not tried |
| 7 | Pass | The home itself was among the homes like it |
| 8 | Pass | The chat and its panel came back |
| 9 | Pass in part | 3 homes near public high schools and parks, by one search. No area search was seen in ChatGPT's steps |
| 10 | **Fail** | It says nothing fits, and asks if $900,000 was meant. Neither the panel nor the text says what to give up |
| 11 | Pass | It declines the wish and offers density, crime, parks and lot size |
| 12 | Pass | Both the text and the panel say that no listing tells about quiet |
| 13 | Pass | Homes was picked without being named |
| 14 | Pass | Homes was not called |
| 15 | Not run | It needs the account's appearance setting changed. The browser checks cover dark mode |

Other faults seen:

- A list does not fill in when ChatGPT shows homes by their ids alone (steps 1, 4 and 9 say "7 homes", "12 homes", "3 homes" and stop there).
- Phoenix puts a 4-bed for $15,000 first, although it is marked "Not single-family" and others fit fully.
- A building's lowest rent counts as the rent of the size asked for.
- "307 &amp;amp; 311 East 31st": a name shows its HTML code.
