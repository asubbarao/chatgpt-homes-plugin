# Testing in ChatGPT itself

The tests in this repository run the tools and the view in a stand-in for ChatGPT. Only ChatGPT shows whether it picks the plugin, draws the view and passes the view's calls on. This is the script for that, and the record of each run.

## Install it

Publishing to the store is not needed. Any ChatGPT account that may add its own MCP server can install the plugin from its address.

1. On a computer, open [chatgpt.com/plugins](https://chatgpt.com/plugins) in a browser.
2. Select **+**, then **Add custom MCP server**.
3. Name: `Homes`. Description: `Find US homes to rent or buy by what matters to you.`
4. Connection: `https://aloksubbarao--homes-web.us-east.modal.run/mcp`. Authentication: none.
5. Read the warning, tick **I understand and want to continue**, then **Create as a plugin**.
6. Install it, start a **new chat**, type `@` and pick Homes.

What may stop it, from OpenAI's [help page](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) (read 2026-12-22): it names Pro (read-only tools), Business (admins and owners), and Enterprise and Edu. It does not name Free or Plus. It says custom servers work on the web and not on phones, and does not mention the desktop app. All our tools are read-only.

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
