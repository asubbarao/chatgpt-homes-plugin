# Doorstep Homes, in HiringCafe's four words

HiringCafe calls the job search it is building ["fast, comprehensive, honest, and actually useful"](https://hiringcafe.com/work-here/founding-engineer-product-fullstack). Looking for a home has the same trouble as looking for a job: many sites, the same thing listed twice, and gaps that nobody admits to. So this page holds the plugin to those four words, with what was measured and where it falls short.

| | What it does | Measured | Where it falls short |
|---|---|---|---|
| **Fast** | The list appears with the first homes that fit and fills in while the rest arrive | First homes to buy in a city nobody had asked for, on the live server: 2.8 s in Tampa, 3.4 s in Houston, 3.6 s in Boise, 4.2 s in Raleigh and 9.7 s in Columbus with a yard. All that is read at first was in after 18 to 23 s. On the version that is live now, asked by another tester one after another: 6.8 s in Tampa, 6.7 s in Raleigh, 7.2 s in Columbus, and 5.9 s for a rental in Nashville | A big city is read in part first, 3 of 376 pages of one site in Houston, and further when somebody asks for more. The answer says how much was read. In ChatGPT, which thinks before and after, an answer to a search takes 20 to 46 s |
| **Comprehensive** | Reads five listing sites (four on the live server, as Apartment List turned down requests from a cloud server) and a public record of homes when asked, and joins them to a map of 2.7 million places | Searches in all 50 states and DC gave homes. The map answers 90 of 96 [test questions](../db/static/questions.sql) about places | The largest sites refuse automatic reading, so they are left out. Five sites are not the whole market |
| **Honest** | Marks every wish met, missed or not known, and says how many homes each site has and how many of them were read | Told whether two addresses are one home, it is right for 95 of 98 [labelled pairs](../evals/golden/same_home.jsonl); the 3 misses are marked in the file | What a seller writes in a description is not read, so "quiet street" is always not known |
| **Useful** | Stays in the conversation: compare, "cheaper, with a garage", more like this one, what it costs each month. A switch leads from homes for sale to those for rent or not for sale | [13 of 16 steps](evaluation/in-chatgpt.md) passed in real ChatGPT on 2026-12-23, 2 in part, 1 not run | Tried at a phone's width, not on a phone |

The times are from single runs on 2026-12-23, one search at a time, versions `1d43a2c` and then `74f4528`, on a free server with 1 GB of memory.

## Honest, in practice

- **One home on two sites is shown once,** with a link to each.
- **An auction's minimum bid is not a price.** It is named as a bid, and ranks below homes with an asking price.
- **When nothing fits, it says which wish to give up.** "5 bedrooms with a pool in Boise under $150,000" gets that answer and not an empty list.
- **"Pittsburg, PA" gets a question,** whether Pittsburgh was meant, and not a guess.
- **Money comes with its assumptions:** the loan rate, the taxes and the insurance that went into a monthly cost are written beside it.
- **Nobody pays to be ranked.** The order is how well a home fits, and homes that fit equally well take turns by ZIP code.

## What HiringCafe does that this should learn next

1. **Turn free text into wishes.** HiringCafe reads "visa sponsorship" out of a job post. The same reading of a seller's description now answers "in-law suite", "main bedroom downstairs" and "fixer-upper" on Xome. "Natural light" and the other sites are left.
2. **Lead with age.** "New this week" can be asked for since 2026-12-31. Days on the market and a price cut on every row are left.
3. **Show what was left out,** and offer "only homes that say so" for one wish.

How it is built is in [design.md](design.md), and how the work was done in [how-it-was-made.md](how-it-was-made.md).
