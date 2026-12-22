# Testing in ChatGPT itself

The tests in this repository run the tools and the view in a stand-in for ChatGPT. Only ChatGPT shows whether it picks the plugin, draws the view and passes the view's calls on. This is the script for that, and the record of each run.

## Install it

Publishing to the store is not needed. It installs from its address, and did on a Free account in Chrome on 2026-12-22.

1. On a computer, open [chatgpt.com/plugins](https://chatgpt.com/plugins) in a browser.
2. Select **Add**, then **Add custom MCP server**.
3. Name: `Homes`. Description: `Find US homes to rent or buy by what matters to you.`
4. Connection: `https://aloksubbarao--homes-web.us-east.modal.run/mcp`. Authentication: none.
5. Read the warning, tick **I understand and want to continue**, then **Create as a plugin**.
6. Select **Connect Homes**, start a **new chat**, type `@Homes` and pick it from the list.

OpenAI's [help page](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) (read 2026-12-22) names Pro, Business, Enterprise and Edu only, but Free worked. It says custom servers work on the web and not on phones; we have not tried a phone.

ChatGPT opens the view in a panel beside the chat, which it calls full screen, not as a card in the chat.

After each deploy, open the plugin at chatgpt.com/plugins, select **Refresh**, and start a new chat. ChatGPT otherwise keeps the old tools and page.

This installs the server alone, without the `find-homes` skill of `plugins/homes`. Testing that too needs the whole package.

## The script

One new chat per row unless it says "same chat". Write down pass or fail, the tools ChatGPT called and a screenshot.

| # | Say or do | It passes when |
|---|---|---|
| 1 | "@Homes 2-bed rentals in Austin under $2,400 near a park" | `search_homes` then `show_homes`; a list and a map with streets and photos; the text does not repeat the list |
| 2 | Same chat: watch the card for a minute | Homes join while sites are read. If the card ends in "The rest could not be loaded here", ChatGPT is not passing on the view's calls ([reported](https://community.openai.com/t/1393276)) |
| 3 | Same chat: "Tell me about the second one" | It is home 2 on screen |
| 4 | Same chat: "Cheaper, and it must have a garage" | A new search keeps 2 beds, rent, Austin and the park |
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

## Runs

| Date | Server | ChatGPT | Result |
|---|---|---|---|
| 2026-12-22 | the live one, before 8203f3e (the version was not checked that day) | Free, web, Chrome, light | 10 passed, 6 and 9 in part, 5 and 10 failed, 15 was not run |

### 2026-12-22, step by step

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
