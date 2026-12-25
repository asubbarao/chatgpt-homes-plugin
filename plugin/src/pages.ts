// The three pages a store and a careful person ask for: what this is, what happens to what they ask, and the terms. Each says
// only what the server does; docs/evaluation/telemetry.md holds what is logged.
import { readFileSync } from "node:fs";

export const ICON = readFileSync(new URL("../web/icon.png", import.meta.url));

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, ` +
  `initial-scale=1"><title>${title}</title><link rel="icon" href="/icon.png">
<style>:root{color-scheme:light dark}body{max-width:42rem;margin:0 auto;padding:3rem 1.25rem;font:1.0625rem/1.6 ` +
  `system-ui,sans-serif}h1{font-size:1.75rem;line-height:1.25}h2{margin-top:2rem;font-size:1.125rem}nav{margin-top:3rem;display:flex;gap:1.25rem}` +
  `img{display:block;width:64px;height:64px;margin-bottom:1.5rem}</style></head>
<body><img src="/icon.png" alt="">${body}<nav><a href="/">Doorstep Homes</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></body></html>`;

export const PAGES: Record<string, string> = {
  "/": page("Doorstep Homes", `<h1>Doorstep Homes</h1>
<p>A ChatGPT plugin that finds US homes to buy or rent by whatever matters to you, and tells you what is outside each door.</p>
<p>In ChatGPT, open Plugins, choose Add, then Add custom MCP server, and give this site's address with <code>/mcp</code> at the end. ` +
  `Under Authentication choose No authentication. In a new chat, type @Doorstep Homes and pick it from the list. ` +
  `Then ask, for example: find a 3 bedroom house in Austin under $450,000 near a public elementary school and a park.</p>`),
  "/privacy": page("Privacy, Doorstep Homes", `<h1>Privacy</h1>
<p>Read on December 23, 2026: this is what the plugin does today.</p>
<h2>What reaches us</h2><p>What ChatGPT sends for a search: the place, the price, the rooms and the wishes, and an address if you name one to be near. We ` +
  `do not get your name, your account or the rest of the chat. There is no sign-in.</p>
<h2>Where it goes</h2><p>Listing sites are asked for the homes of a city or ZIP code, with your price, bedrooms and type of home where they take them. An ` +
  `address you name may be looked up with the US Census Bureau. Neither is told who asks. Your browser loads the street map from OpenFreeMap and photos ` +
  `from the listing sites, so those see your browser as any website does.</p>
<h2>What is kept</h2><p>The server keeps the listing pages and homes it read, and where the addresses it looked up are, so that the next search is quick. ` +
  `Nothing there says who asked. Its log holds which tool was used, how long it took and how many homes came back, never the place, price or wishes. The ` +
  `company that runs the machine, Railway, keeps connection records of its own.</p>
<p>Your last eight searches are kept in your own browser. "Clear these" under New search removes them. Which homes you saved, and what is open in the view, ` +
  `may be kept by ChatGPT with the chat.</p>
<p>A listing page is read again when somebody asks after a day, and a listing older than two days is no longer shown.</p>
<h2>What we do not do</h2><p>We do not sell or share what you search for, show advertising, or collect the contact details of owners or agents.</p>`),
  "/terms": page("Terms, Doorstep Homes", `<h1>Terms</h1>
<p>Doorstep Homes is a free demonstration, given as it is and without a promise that it stays available.</p>
<p>Listings, prices and records come from other sites and from public data. They can be wrong or out of date, and no list is every home there is: check ` +
  `with the listing before you decide or pay anything. Distances are straight lines, and travel times and monthly costs are estimates. This is not advice ` +
  `on property, law or money.</p>
<p>Home records are from RealEstateDataset.com under CC BY-NC 4.0, so they are not for commercial use. Places are © OpenStreetMap contributors, Overture ` +
  `Maps Foundation and US public data. Photos and listings belong to the sites they link to.</p>
<p>Do not use it to break the law, to discriminate in housing, or to overload it.</p>`),
};
