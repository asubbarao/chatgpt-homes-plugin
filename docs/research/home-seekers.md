# Why people look for homes, what is hard, and which public data would help

Researched 2026-12-22. Read this first:

- Web pages were read through a fetch tool that summarises them. Figures are as it reported them; none was checked against raw survey data.
- Direct downloads are blocked in this session (the network policy refuses HUD, FEMA, Census and similar hosts). So no dataset file was opened. "File answered" means the fetch tool reached the exact URL and got binary data. "Listed" means the publisher's page or catalog names the URL, but the file itself was not reached.
- **[unverified]** marks anything I could not confirm. **[inference]** marks my own reasoning.
- Many surveys are paid for by a company that sells the answer. Those are flagged.

## 1. People

### Why they move

| Finding | Source and quality |
|---|---|
| Renter moves split almost evenly: family 25.1%, housing and neighborhood 25.0%, job and commute 24.1%. Only 11.1% were for cheaper housing | [CRE Daily on Chandan's analysis of the 2026 CPS](https://www.credaily.com/?p=223640). Secondary source |
| All movers, 2023: housing 41.3%, family 22.7%, jobs 21.0%. The largest single reason was a newer, better or bigger home, 13.8% | [HomeSnacks, from CPS Table A-5](https://www.homesnacks.com/moving-statistics/). Secondary. Census's own [historical A-5 page](https://www.census.gov/data/tables/time-series/demo/geographic-mobility/historic.html) ended at 2023 in the copy I read |
| Moves tied to family formation rose 26.9% in 2025, the largest driver of growth; retirement moves rose 57.8% | [CRE Daily on Chandan's analysis of the 2025 CPS supplement](https://www.credaily.com/briefs/household-moves-surge-to-highest-level-since-2019/) |
| Planned out-of-state moves: better weather 22%, natural disasters or climate 21%, safety 20%, new job 19%, cost of living 18%, nearer family 18% | [Redfin/Ipsos, May 2026](https://www.redfin.com/news/?p=86252). Only 284 people, ±7.2 points, so the order is not meaningful |
| Job location played no role for 65% of movers. What they chose in the home: outdoor space 33%, more square feet 28%, **a quieter area 19%**, less upkeep 18% | [NAR migration report, 2026-12-03](https://www.nar.realtor/newsroom/most-recent-movers-stayed-in-state-as-share-of-out-of-state-moves-fell-nar-migration-report-finds) |
| Renters who thought about moving and did not: 38.4% cite unaffordable rent as the reason to move, 22.3% bad condition or repairs. Among those who did move: 15.5% and 13.0% | [NLIHC 2025 National Renter Survey](https://nlihc.org/sites/default/files/2025_National_Renter_Survey.pdf), 3,734 renters, July to December 2025 |

**What it means [inference]:** "near my family", "quieter", "better weather" and "less upkeep" are first-order wishes. The map answers weather well, quiet only through distance to roads and rail, and family through `near`.

### What they regret, and the costs they did not see

- 45% of homeowners have a regret. Among them, 42% name upkeep and hidden costs, 21% too small, 16% payment too high, 14% bad location. [Bankrate/YouGov, April 2025](https://www.bankrate.com/press-releases/nearly-half-of-homeowners-have-at-least-one-regret-about-the-purchase-of-their-current-home/)
- 62% say owning costs much more than expected; 34% call themselves house poor. [NerdWallet/Harris, November 2025](https://nerdwallet.com/mortgages/studies/home-buyer-report)
- Costs beyond the mortgage are put at $15,979 a year: upkeep $10,946, property tax $3,030, insurance $2,003. [Zillow and Thumbtack, November 2025](https://www.nasdaq.com/press-release/hidden-costs-homeownership-reach-16k-year-2025-11-13). Thumbtack sells upkeep, and its figure is an index of 17 services, so read it as an upper guide [inference].
- 21.6 million of 86.6 million owner households pay a condo or HOA fee. The median is $135 a month, and about 3 million pay over $500. [Census, ACS 2024](https://www.census.gov/library/stories/2025/09/condo-hoa-fees.html)
- Owners with commutes of 60 minutes or more paid $852 a month per bedroom, against $696 for those under 15 minutes. Moving further out did not buy more room. [AD Mortgage's analysis of Census data, December 2026](https://www.mpamag.com/us/specialty/wholesale/the-long-commute-housing-bargain-is-mostly-a-myth-exec-says/601037). It comes from a lender, and long commuters also earn more.
- Owners of newly built homes commute 10 to 15% longer than the average owner. [RISMedia on John Burns, June 2026](https://www.rismedia.com/2026/06/23/computing-commuting-costs-causing-concern-new-buyers/)

### Buyers: insurance, climate and deals that fail

- 71% of homeowners say insurance costs went up in the last few years, 42% "a lot". [Pew, March 2026, 1,236 homeowners](https://www.pewresearch.org/short-reads/2026/05/06/71-of-u-s-homeowners-say-their-home-insurance-costs-have-gone-up/markdown)
- 49% of owners say insurance cost weighs very heavily or seriously on buying. [Kin, December 2025](https://www.kin.com/blog/kin-homeownership-trends-report-2026/). Kin is an insurer.
- 14% of contracts signed in July 2026 fell through, and 18 to 20% in Atlanta, Houston, San Antonio, Las Vegas and Orlando. Redfin names bad inspections, low appraisals, surprise repairs and doubts about the payment. [Redfin](https://www.redfin.com/news/contract-cancellations-july-2026/)
- Zillow took climate risk scores off its listing pages and now links to First Street; FEMA zones still show. [Zillow, December 2025](https://www.zillow.com/news/climate-risk-product-update/). Showing risk in the answer itself is therefore a real difference [inference].
- GAO finds buyers lack easy property-level flood information. About 13 million high-risk properties lie outside FEMA's high-risk zones, and 86% of high-risk properties have no federal flood cover. [GAO-27-108012, October 2026](https://files.gao.gov/reports/GAO-27-108012/index.html)
- About a third of federal flood claims in 2014 to 2024 came from outside mapped high-risk areas. [Insurance Business, citing FEMA](https://www.insurancebusinessmag.com/us/news/catastrophe/flood-claims-keep-hitting-properties-outside-mapped-highrisk-zones-599582.aspx). **So "not in a flood zone" must not be shown as "does not flood"** [inference].

### Renters: fees, scams, listings that mislead

- 54% drop a place when fees push it above the advertised price; 85% want the total with fees, 9% prefer base rent. [Apartments.com, over 15,000 renters, late 2025](https://www.apartments.com/grow/learning-center/renter-search-survey-q4-2025)
- 77% want photos of the exact unit, and half drop a listing without them. 40% are likely to rent without a visit. (Same survey, and its [deal-breaker page](https://www.apartments.com/grow/learning-center/renter-deal-breakers).)
- 76.9% of tenants of property managers or rental companies paid at least one of five junk fees, against 41.1% of tenants of private landlords. The median application fee is $75. [NLIHC](https://nlihc.org/sites/default/files/2025_National_Renter_Survey.pdf)
- The FTC opened a rulemaking on rental fees in March 2026 and cites its cases against Greystar and Invitation Homes. [Federal Register](https://www.govinfo.gov/content/pkg/FR-2026-03-13/pdf/2026-04907.pdf). I did not find how it ended **[unverified]**.
- About 65,000 rental scam reports and $65 million lost from January 2020 to June 2025, with a median loss of $1,000. About half began with a fake Facebook ad, 16% on Craigslist. **One warning sign is a rent far below others nearby.** [FTC](https://ftc.gov/news-events/data-visualizations/data-spotlight/2025/12/rental-scams-hit-home-65-million-reported-losses)
- Stale listings: I found no recent, sound figure for how many listings are already taken **[gap]**.

### First-time buyers

- About 85% of owners with a mortgage wish they had known something before starting; about a fifth name down payment help. [New American Funding, April 2026](https://www.rismedia.com/2026/04/21/survey-reveals-biggest-misconceptions-consumers-have-homebuying-process/). A lender's survey, sample not given.
- Only 37% of Americans know that 20% down is not required. [NerdWallet](https://nerdwallet.com/mortgages/studies/home-buyer-report)
- Forum advice is about what a listing never shows: visit at night and at weekends, check how tax is reassessed after a sale, scope the sewer. [Apartment Therapy on a Reddit thread, 2024](https://www.apartmenttherapy.com/viral-reddit-thread-buying-house-37408091)

### Accessibility

- 19% of households include someone with accessibility needs. 52% of homes can be entered without stairs, and 44% have both a bedroom and a full bathroom on the entry level. [HUD, 2019 AHS](https://www.huduser.gov/portal/sites/default/files/pdf/Accessibility-in-Housing-Report.pdf). Old, and the newest I found.
- Listings rarely say whether a home is accessible, and places called accessible turned out to have steps. [Brick Underground, New York](https://www.brickunderground.com/rent/what-to-know-about-searching-for-NYC-apartment-with-mobility-issues.md). One person's account.

**What it means [inference]:** ask for the feature (no steps, elevator, ground floor, bedroom on the entry level), answer "not known" when the listing is silent, and offer the question to put to the landlord. Never ask about or infer a disability.

### What filters cannot say, and what people ask AI

- About 80% of questions to Realtor.com's AI search were not about finding a listing. They covered 15 or 30 year loans, whether a lot can be split, title insurance, room for chickens. [BAM, quoting Realtor.com's marketing chief](https://nowbam.com/?p=165565). No sample given. A related company figure is 83% of interactions with context, sums, neighborhood or fit. [The Close](https://theclose.com/news-realtor-realassist-ai-verification/)
- Apartments.com studied 1,500 complex queries out of 5.2 million AI sessions. People state a life and not a filter: a secure, stair-free one-bedroom for a grandmother of 80; the all-in cost with utilities and parking; a $2,000 cap on **move-in** cost; "will I qualify"; a big studio or a one-bedroom. [Inman, October 2026](https://www.inman.com/2026/10/21/what-ai-search-conversations-reveal-about-renters/)
- Among those who used AI in their search, 57% asked about affordability, payment or closing costs, 55% about the process, and 52% about neighborhoods, trends or values. [NAR on Bank of America](https://www.nar.realtor/news/real-estate-news/technology/ai-becomes-early-step-in-homebuying-journey)
- 59% of home and mortgage shoppers used AI in the past year; 20% of shoppers used it to search listings. [Bankrate/YouGov, November 2026, 551 shoppers](https://bankrate.com/mortgages/ai-homebuying-survey/)
- "Assumable" went from outside Zillow's national top 40 search terms to the top five in 2026. "ADU" reached the top 12 and "guesthouse" the top 20; "mother-in-law suite", "owner financing" and "fixer-upper" also rose. [Real Estate News, 2026-12-10](https://www.realestatenews.com/2026/12/10/the-years-top-home-search-terms-underscore-affordability-strain)
- 72% of buyers worry about hidden problems a tour would not show, and 45% do not know what to ask about a home's systems. [Inman, sponsored by Pearl](https://www.inman.com/2026/11/30/your-buyers-are-asking-ai-questions-why-arent-they-asking-you/), which sells home ratings.
- **A warning for this product:** an audit of seven language models found that some steer people to ZIP codes by race, and that adding ordinary wishes generally increased the number of models that did. [arXiv 2606.06694](https://arxiv.org/pdf/2606.06694). It tested older models without web access. Choosing areas from measured facts and never from who asks is the right design, and is worth a test: the same wish with and without a stated identity should give the same areas [inference].

### Changes to the use-case matrix this suggests [inference]

1. **Move-in cost**, apart from monthly cost: deposit, application fee, first month.
2. **Words worth reading from listings:** assumable loan, ADU or guesthouse, in-law suite, owner financing, no steps, elevator.
3. **"Is this too cheap?"** as a scam warning beside "is this a fair price".
4. **What to ask on the visit**, built from what the listing leaves unknown.
5. **The true cost of owning:** tax, insurance, power, HOA where known, and upkeep named as unknown.

## 2. Datasets

### Recommended, in order

| # | Dataset | URL | Checked | Format and geography | Updated | Terms | Question it answers |
|---|---|---|---|---|---|---|---|
| 1 | HUD Small Area Fair Market Rents, FY2027 | https://www.huduser.gov/portal/datasets/fmr/fmr2027/FY27_safmrs.xlsx ([page](https://www.huduser.gov/portal/datasets/fmr.html)) | File answered | XLSX, 4.3 MB, ZIP code | Yearly. [HUD must post 30 days before October 1](https://catalog.data.gov/dataset/fair-market-rents); next by about 2027-09-01 | Public access with a liability disclaimer; no license named | "Is $1,900 fair for a 2 bed in 78704?" "Is it cheap enough to be a scam?" |
| 2 | FEMA flood insurance claims | https://www.fema.gov/about/reports-and-data/openfema/v3/NfipClaimsV3.parquet | Listed in [FEMA's own catalog](https://www.fema.gov/api/open/v1/OpenFemaDataSets), refreshed 2026-12-14 | Parquet or CSV, about 2.7 million claims; [ZIP code, tract and block group columns](https://fema.gov/vi/node/693099) (documented for v2; v3 not checked) | Monthly | [US government work](https://catalog.data.gov/dataset/fima-nfip-redacted-claims-openfema); the FEMA notice the map already shows covers it | "Has this area flooded, even outside the flood zone?" |
| 3 | FRA railroad crossings | https://data.transportation.gov/api/views/m2f8-22s6/rows.csv?accessType=DOWNLOAD | [Listed](https://catalog.data.gov/harvest_record/cc1f0b86-5e69-4889-93f8-98649e6588f7/raw) | CSV, points; [columns for whistle ban, night trains, trains per week](https://data.transportation.gov/api/views/m2f8-22s6/columns.json) | Not stated; [last on 2026-11-18](https://catalog.data.gov/dataset/crossing-inventory-data-form-71-current) | Marked public; no license named | "Will I hear train horns at night?" |
| 4 | FHFA loan limits, 2027 | https://www.fhfa.gov/document/d/cll/fullcountyloanlimitlist2027_hera-based_final_flat.xlsx ([page](https://www.fhfa.gov/data/conforming-loan-limit-cll-values)) | File answered | XLSX, county | Yearly, late November; next about 2027-11 | Federal; no license named | "Would this price need a jumbo loan here?" |
| 5 | USDA rural home loan areas | https://inventory.data.gov/dataset/6a0a8e5a-cd69-4d7f-b5d9-881d6bea0e5a/resource/b711e2fe-4082-4945-b396-45f1665120a3/download/rdsfh_mfh_shapefile_01-24-2024.zip | [Listed](https://catalog.data.gov/dataset/usda-rural-development-property-eligibility-sfh-mfh) | Shapefile, polygons | Stated as every six months, **but the file name says January 2024**, so check its age | Marked public; no license named | "Could I buy here with nothing down?" |
| 6 | CMS hospital ratings | https://data.cms.gov/provider-data/sites/default/files/resources/893c372430d9d71a1c52737d01239d47_1745467507/Hospital_General_Information.csv | [Listed](https://catalog.data.gov/dataset/hospital-general-information), as of July 2025 | CSV, one row per hospital | [Typically January, April, July, October](https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/hospital/HOSPITAL_Data_Dictionary.pdf) | Public access; no license named | "Is the hospital nearby a good one?" |
| 7 | EPA drinking water | https://echo.epa.gov/files/echodownloads/SDWA_latest_downloads.zip (457 MB) | [Listed](https://echo.epa.gov/node/113) | ZIP of CSVs; [ZIP code served, violations, lead samples](https://echo.epa.gov/node/422). Outlines of water systems [here](https://www.epa.gov/ground-water-and-drinking-water/community-water-system-service-area-boundaries?tab=faq) | Quarterly; outlines have no schedule (version 3, March 2026) | None stated on the page | "Is the tap water safe here?" |
| 8 | HUD low-income housing projects | https://www.huduser.gov/lihtc/lihtcpub.zip ([page](https://www.huduser.gov/lihtc)) | Listed | CSV or Access, one row per project | Yearly. Through 2024 now; 2025 due in spring 2027 | None stated on the page | "Which buildings near here have income-limited rents?" |

Notes:

- **Why this order [inference]:** 1 to 4 are ready-made, small or already geocoded, and answer complaints found above. 5 to 8 need care.
- **1:** use it as a yardstick. My recollection, not checked here, is that it is about the 40th percentile of rents including utilities **[unverified]**. It pairs with the FTC's warning sign.
- **2:** show counts by decade and divide by homes. Few claims can simply mean few policies. The sister file, [NfipPoliciesV3](https://www.fema.gov/api/open/v1/OpenFemaDataSets), had [about 69 million rows in v2](https://www.fema.gov/ht/node/694076) and might give what flood cover costs; I could not confirm a premium column.
- **6:** the link holds a hash and will change with each release. The build must look it up. The July 2025 copy is not the latest.
- **7:** a violation is often paperwork, so say which kind [inference].
- **8:** drop any column on whom a project is for (such as elderly or family). It describes buildings, but it sits close to the fair-housing line, so use it only when somebody asks for income-limited homes, and never to rank areas [inference].
- "No license named" does not mean barred. Federal works are normally free of US copyright, but confirm each one before shipping.

### Checked, and not in the top eight

| Dataset | Why not yet |
|---|---|
| USFS Wildfire Risk to Communities | [This XLSX](https://wildfirerisk.org/wp-content/uploads/2026/04/wrc_download_20260415.xlsx) answered (April 2026), but it covers only communities, counties and states, and the map already has `wildfire_risk` by tract. The publisher says it is [not for single homes](https://wildfirerisk.org/about/faq/), with a new version planned for 2026. The site says "All Rights Reserved" and names no data license. It also holds vulnerable-population data, which must be left out |
| National Structure Inventory | [State GeoPackages exist](https://planning.erdc.dren.mil/toolbox/webinars/23Jan26-NSI_QA.pdf), but the downloads page gave me [no links](https://nsi.sec.usace.army.mil/downloads/), and I found no stated license. The 2022 version has [foundation type, floor height and ground elevation](https://gee-community-catalog.org/projects/nsi/), which are useful, and also counts of people over 65 and disabled, which must be dropped |
| Census HOA fees | New tables [B25142 and B25143](https://www.census.gov/programs-surveys/acs/technical-documentation/table-and-geography-changes/2024/1-year.html) began with the 2024 one-year survey. I could not confirm them in five-year data, which ZIP codes and tracts need. Look again in January 2027 |
| FCC broadband | [Files by state and place, twice a year](https://data.wprdc.org/dataset/e464669e-4271-4a03-ac31-74c3c1eb583a/resource/6221327f-2dc5-4740-9849-98c9fac7735a/download/broadband-map-data-downloads.pdf), but I found no fixed URL and could not tell whether a login is needed |
| US DOT noise map, 2022 | Would answer "how loud is it". The page [lists plain ZIP links](https://www.bts.gov/geospatial/national-transportation-noise-map) such as `CONUS_rail_road_and_aviation_noise_2022.zip`, updated every two years, and the catalog [says CC0](https://catalog.data.gov/dataset/noise-data-2022) (and also "otherRestrictions"). The file failed for me too, which matches the README's "refuses scripts". One download by a person in a browser may settle it |
| NOAA sea level rise | [GeoPackages by state](https://coast.noaa.gov/slrdata/Sea_Level_Rise_Vectors/index.html), half-foot steps. Good for "will this street flood in 30 years"; coast only, no terms on the page |
| Wheelchair access at stations | The map already reads the [National Transit Map stops](https://catalog.data.gov/dataset/national-transit-map-stops) (public domain). The transit feed standard has a `wheelchair_boarding` field, but I could not confirm that DOT keeps it **[unverified]**. Check the file already on disk; it would cost nothing |
| Census AHS | Best source on accessibility, but a national and large-metro survey, so it cannot describe a ZIP code or home [inference] |

## 3. When the map's own sources change

| Source | Next release | Certainty |
|---|---|---|
| Overture Maps | [2027-01-20, then 02-24, 03-24, 04-21, 05-26, 06-23](https://docs.overturemaps.org/release-calendar/). March and June may break the format | Published, "subject to change" |
| ACS five-year, 2021-2025 | [January 2027](https://www.novoco.com/news/census-bureau-announces-january-2027-release-of-2021-2025-acs-data), a month late | Month only |
| FHFA prices | [Quarterly index 2027-02-23, 05-25, 08-31, 11-30](https://www.fhfa.gov/data/hpi) | Dated, but the [ZIP and tract files](https://www.fhfa.gov/data/hpi/datasets) the map uses are annual and have no stated date |
| Census building permits, 2026 by county | [First workday of May](https://www.census.gov/construction/bps/schedule.html), so 2027-05-03 | Rule published, date worked out |
| NHTSA fatal crashes, 2025 | 2024 came out on [2026-04-01](https://static.nhtsa.gov/nhtsa/downloads/FARS/2024/FARS2024%20Release%20Notes.txt), so about April 2027 | Inferred |
| FBI crime, 2026 | 2025 tables were news in [mid-August 2026](https://kbtx.com/2026/08/16/fbi-us-experiences-historic-drop-violent-crime-lowest-murder-rate-70-years/?outputType=amp), so about August 2027 | Inferred |
| Schools (NCES) | [Forecast by quarter](https://ies.ed.gov/nces-statistical-products-release-calendar); private schools 2025-26 and full public files 2025-26 are listed | The quarter was not readable |
| National Transit Map | No fixed cycle; [last October 2026](https://www.bts.gov/newsroom/bts-updates-datasets-national-transportation-atlas-database-fall-2026) | None |
| Car chargers | [Daily](https://www.bts.gov/newsroom/bts-updates-datasets-national-transportation-atlas-database-fall-2026) in DOT's copy | Continuous |
| Superfund list | ["Periodically"](https://www.epa.gov/superfund/current-npl-updates-new-proposed-npl-sites-and-new-npl-sites); last change 2026-03-13 | None |
| Treasury insurance, 2018-2022 | [No update announced](https://home.treasury.gov/news/press-releases/jy2791) | Treat as a one-off |
| OpenEI power rates | [New file each data year](https://catalog.data.gov/dataset/u-s-electric-utility-companies-and-rates-look-up-by-zip-code-2024); I found 2024 as the newest | No date |
| FEMA National Risk Index | [No schedule on its page](https://hazards.fema.gov/nri/data-resources) | None |
| SNAP groceries | The archive page is [as of 2025-12-31](https://fns-prod.azureedge.us/snap/retailer-locator/data); the live layer states no cadence | None |
| Climate normals 1991-2020, walkability 2021, EDFacts 2018-19, radon 1993 | Fixed editions | Not checked for successors |
| FAA passengers, state tax collections, OpenFEMA disasters, CDC particles, historic places, HIFLD hospitals, OpenTimes, Gazetteer and boundaries | | **Not checked** |

**Two things to act on:**

1. **Overture deletes releases after at most [60 days](https://docs.overturemaps.org/release-calendar/).** The map was built from 2026-12-16, so a build pinned to it stops working by about 2027-02-14. Keep a copy, or read the newest release.
2. The FBI and FHFA links in `db/static/1_download.sh` carry no year, so a rebuild can silently pick up new data while the README still states the old year. Record the year found inside the file.

## 4. What I could not check

- The content of any dataset file: columns, row counts, joins to ZIP codes.
- The size of the stale-listing problem.
- Census's own 2025 and 2026 tables on reasons for moving; those figures are secondary.
- New American Housing Survey results on why movers chose their neighborhood.
- License wording for HUD, FHFA, FRA, USDA, CMS and EPA files beyond "public".
