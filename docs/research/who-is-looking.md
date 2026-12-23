# Who looks for a home, and what each of them needs

Researched 2026-12-23 by six agents, one for each kind of person and one for rival tools. Houses for sale come first. What was already known about moves, regrets, fees and scams is in [home-seekers.md](home-seekers.md) and is not repeated.

- Pages were read through a fetch tool that summarises them. Many surveys are paid for by somebody who sells the answer; those are marked *(sells)*.
- The order of needs is our judgement. No survey covers all of these people.
- "Can it?" was read in the code on 2026-12-23, and is brought up to date by whoever builds an item.

## In one minute

1. **Nearly everybody who buys starts from money, not from a price.** "$2,900 a month all in", "we have $30,000", "would it pay for itself". No listing answers that. The plugin now does: `work_out_costs`.
2. **What people want next is in the listing's own page and words**: HOA dues, days on the market, one level, an in-law suite, a loan that can be taken over. The search thread is building these.
3. **Where we are already ahead**: choosing the place and the home in one question, anywhere in the country, and saying of every wish whether it is met, missed or not known. We found no rival that does the second. A competitor's chief says of a big portal's AI search that ["the criteria are being silently dropped"](https://www.inman.com/2026/12/16/realscout-ai-home-search/).

## What each needs, and whether we can

| Who | What they ask | Evidence | Can it? |
|---|---|---|---|
| **First-time buyers** | The whole payment, and the cash to get in | Cost comes first for 46%, the payment for 33% ([The Zebra](https://www.thezebra.com/resources/home/first-time-homebuyers-priorities/), *sells*, no sample size). Median down payment 9%, repeat buyers 19% ([NAR, 7,125 replies](https://www.nar.realtor/newsroom/first-time-home-buyer-share-inches-up-to-22-median-age-remains-at-record-high-of-40)) | **Now yes**: `work_out_costs`, both ways |
| | A sound house | 24% of buyers gave way on condition ([NAR 2026, 6,103 replies](https://assets.inman.com/wp-content/uploads/2026/04/2026-Generational-Trends-Report-FINAL.pdf)) | Partly: year built. Words of the listing are coming |
| | No HOA, or a low one | 59% of those without one avoid them ([LendingTree](https://www.lendingtree.com/home/mortgage/hoa-survey/), *sells*, 2,000 adults) | A ceiling: `max_hoa_usd_month`, from the home's own page (Coldwell Banker gives it monthly; a silent page is not known). "No HOA" itself is not yet known |
| **Move-up buyers** | Sell one, buy the next | 57% of sellers also bought ([Zillow 2025](https://www.zillow.com/research/sellers-housing-trends-report-2025-35674), *sells*) | **Now yes**: what is left of the sale is the cash |
| | Room to bargain | 19% of listings had a cut, median 67 days on the market ([Realtor.com, November 2026](https://finviz.com/news/430464/2026-housing-markets-early-promise-gives-way-to-a-fall-slowdown-realtorcom-november-housing-report)) | Coming |
| **Investors** | Cash flow, yield, cap rate | Finding deals that cash flow frustrates 65% most; 59% will not buy under a 6% cap rate ([Stessa, 211 landlords](https://www.resiclubanalytics.com/p/stessa-resiclub-real-estate-investor-survey-q4-2025-results-as-told-by-9-charts), *sells*) | **Now yes**, as an estimate with every assumption said. Each home for sale carries `as_rental`, and `sort: highest_yield` orders by it |
| | Live in one unit, let the other | 18% pick this ([BiggerPockets, Q3 2026](https://www.biggerpockets.com/blog/pulse-q3-2026), *sells*, no sample size) | **Now yes**, with the rent they name |
| | Which market, from afar | 6.5% of single-family purchases are by buyers from out of state ([SFR Analytics](https://newsletter.sfranalytics.com/p/out-of-state-investor-trends-q1-2026)) | Yes: `query_places`. No rent growth |
| **Families** | The school a house is assigned to | Schools swayed 30 to 34% of buyers aged 27 to 45 (NAR 2026, above) | No, and we say so: the only national file is from 2015-16 |
| | A yard, a calm street | Outdoor space 33% and quiet 19% of reasons for a choice ([NAR, 1,545 agents](https://www.nar.realtor/newsroom/most-recent-movers-stayed-in-state-as-share-of-out-of-state-moves-fell-nar-migration-report-finds)) | Partly: yard and lot size |
| **Relocators** | Two commutes at once | No survey found; convenience to the job matters to 53 to 57% of buyers aged 27 to 45 (NAR 2026) | **Now yes**: `also_near`, an estimate without traffic |
| | Which city, then which part | | Yes: `query_places`, `show_areas` |
| | Will we be better off? | Prices run from 86 in Arkansas to 111 in California, where 100 is the country ([BEA](https://www.bea.gov/sites/default/files/2026-12/rpp1226.pdf)) | Partly: housing, tax and insurance. No price level or income tax |
| | Buying unseen | Only old figures found | Partly: photos, some tours, and now what to ask the agent |
| **Retirees** | One level, no steps | 67% want a step-free entry ([AARP](https://legislature.vermont.gov/Documents/2026/Workgroups/House%20General/Bills/S.328/Witness%20Documents/S.328~Kelly%20Stoddard%20Poor~AARP%20Universal%20Design%20Survey%20One-Pager~4-29-2026.pdf), no sample size) | Coming, only where the listing says so |
| | Family and care close by | Near friends and family for 52 to 64% of buyers over 60 (NAR 2026) | Yes: `near`, `nearby` |
| | States that leave a pension alone | [13 states do not tax it](https://kiplinger.com/taxes/states-that-dont-tax-retirement-income) | No: "no state income tax" misses several. Asked of the map |
| **Shared by generations** | An in-law suite with its own door | 11 to 16% of buyers over 60 (NAR 2026) | Coming |
| **Second homes** | A cabin that can be insured | Severe wind risk goes with about $1,294 more a year ([GAO](https://files.gao.gov/reports/GAO-26-107867/index.html)) | Partly: risks and insurers leaving, by area |
| **Renters** | Cash to move in, will I qualify | Median deposit for a house $1,200 ([Zillow 2025](https://www.zillow.com/research/renters-housing-trends-report-2025-35647), *sells*). The usual rule is income of 2.5 to 3 times the rent | Partly: ChatGPT turns income into a rent. Deposits are not read |
| | Rent or buy? | 64% of recent renters thought of buying (same) | **Now yes**: a range of years |
| | Free on my date, pet limits | | No. Not checked how often a listing says |

## What rival apps in ChatGPT do

[Zillow](https://www.zillow.com/news/zillow-becomes-first-real-estate-app-in-chatgpt/), [Redfin](https://www.redfin.com/news/redfin-debuts-its-home-search-app-in-chatgpt/), [Realtor.com](https://www.housingwire.com/articles/realtorcom-chatgpt-app-launch/) and [Apartments.com](https://www.apartments.com/grow/learning-center/chatgpt-app) show listings, photos and a map in the chat. They have far more listings than we do. None was tried first-hand, so what they fail at is a guess. Likely failures, and good things to show:

1. "Anywhere in the US: a house under $350,000, walkable, near a lake, low flood risk. Where, and which homes?"
2. "3 beds under $450,000 in Columbus with a first-floor bedroom. Tell me which listings don't say."
3. "We have $30,000 and can pay $2,900 a month all in. What can we buy around Columbus?"
4. "I'll work at Duke Hospital, my husband in Research Triangle Park, neither over 30 minutes."

## The rules behind `work_out_costs`

The code is `plugin/src/money.ts`. Everything assumed is listed in each answer.

| What | Value | Source |
|---|---|---|
| Payment | L·k / (1 − (1 + k)^−n), k the monthly rate, n the months | Standard |
| Interest rate | From the person, or looked up by ChatGPT that day. Never kept here, as it goes stale | [7.15% on 2026-12-17](https://www.morningstar.com/news/globe-newswire/9898330/mortgage-rates-fall-to-715) |
| Tax, insurance, power | Middle of the ZIP code; tax as a share of the price. The Census Bureau counts them only up to $10,001 and $4,000 a year and $250 a month: at that limit the answer says "at least". Where tax or insurance is not known at all, no highest price, yield or rent-or-buy year is given | Census Bureau, in our map |
| A home to let | Conventional loans only; at least 15% down for one unit and 25% for two to four; 25% when nothing is said | [Fannie Mae, 2026-08-05](https://singlefamily.fanniemae.com/media/20786/display) |
| FHA | 3.5% down; 1.75% added; 0.55% a year, 0.50% from 5% down; 0.20 points more over $726,200 | [Wells Fargo](https://www.wellsfargo.com/mortgage/learn/fha-mortgage-insurance-how-it-works/). HUD may have moved that last limit since: not confirmed |
| VA, first use | 2.15% added, 1.5% from 5% down, 1.25% from 10% | [VA](https://www.va.gov/housing-assistance/home-loans/funding-fee-and-closing-costs/) |
| USDA | 1% added, 0.35% a year | [USDA, fiscal 2027](https://content.govdelivery.com/accounts/USDARD/bulletins/42b1054) |
| Mortgage insurance under 20% down | 1% of the loan a year; buying costs 3%, selling 6% | [Zillow's method](https://www.zillow.com/research/rent-vs-buy-methodology-33621/) |
| Upkeep | 1% of the price a year. **Disputed**: Zillow uses 0.5%, [NerdWallet](https://nerdwallet.com/calculator/rent-vs-buy-calculator) 3% | Our choice between them |
| Empty months, manager | 8% and 10% of the rent | [Census, 7.6%](https://www.census.gov/housing/hvs/current/index.html); [8 to 12%](https://ipropertymanagement.com/research/property-management-fees) |
| Rent, when none is given | HUD's fair rent for the ZIP code and bedrooms (four, for larger homes). It has utilities in it, so the usual power bill is taken off. None for several units | In our map |
| Cap rate | Rent kept, less costs before the loan, over the asking price | [Walker & Dunlop](https://walkerdunlop.com/insights/multifamily-financing-key-words-definitions) |
| Rent or buy | First year an owner who sells is ahead of a renter who invested the difference; prices up 2, 3 and 4%, rent up 3%, savings 4.5% | Simplified from [this formula](https://www.independent.org/article/2026/02/02/homo-economicus-rent-vs-buy-calculator/); the growth rates are placeholders |

Two things make it run low, and it says both: a new owner's tax bill can be higher than the seller's (one Orlando home went from $4,108 to [over $8,000](https://clickorlando.com/news/local/2026/06/02/florida-homebuyers-can-face-property-tax-sticker-shock-after-purchase-heres-why/)), and a home that is let out is often taxed more.

## Homes for people of 55 and older

Not legal advice. Such a community may turn away families with children if it meets [the rules of 24 CFR 100.305](https://www.law.cornell.edu/cfr/text/24/100.305). So: look for them or leave them out only when asked; repeat what the listing says; never rule on who may live there; never suggest them from somebody's age. The skill says this.

## Left to do, in order

1. HOA dues, days on the market, price cuts, and words from the listing (one level, no steps, in-law suite, loan that can be taken over, fixer, 55 and older, fence): the search thread.
2. States that tax pensions, price levels by metro, childcare by county: the map thread.
3. What a like home nearby sold for, from home records. Sale prices are not public in [about ten states](https://www.redfin.com/blog/non-disclosure-states/), so it can only answer in some places.
4. For renters: the date a home is free, deposit, pet limits. First count how often a listing says.

Rules on rent rises and short lets have no open national source. The plugin says it has not checked them.
