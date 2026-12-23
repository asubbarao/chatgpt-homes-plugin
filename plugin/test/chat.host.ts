// A stand-in for ChatGPT's whole chat: a message box, answers, and cards in two frames, one of them on another site. What a test
// holds on to here (names of buttons, titles, data- attributes) is copied from chatgpt.com as it was on 2026-12-23, so that
// test/chat.ts drives both. The model is played by the test, through window.model.
import { AppBridge, PostMessageTransport, type McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Client, StreamableHTTPClientTransport, type CallToolResult } from "@modelcontextprotocol/client";
import type { Move, Said } from "./chat.js";

type Card = { tool: string; args: Record<string, unknown>; result: CallToolResult };
type Turn = { say: string; cards: Card[]; text: string };
declare global { interface Window { model(said: Said): Promise<Move> } }

const NAME = "Doorstep Homes", theme = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" as const : "light" as const);
const client = new Client({ name: "stand-in", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL("/mcp/chat", location.href)));
const { tools } = await client.listTools();

const main = document.querySelector("main")!, box = document.querySelector<HTMLElement>("[role=textbox]")!, picker = document.getElementById("picker")!, stop = document.getElementById("stop")!, context = document.getElementById("context")!;
// ChatGPT keeps a chat at an address of its own. A reload shows the same cards again, from the answers they had.
const turns: Turn[] = JSON.parse(sessionStorage.getItem(location.pathname) ?? "[]"), answers: Said["answers"] = [];
let onScreen = "";

function add(parent: Element, tag: string, data: Record<string, string>, text = "") {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(data)) node.setAttribute(key, value);
  node.textContent = text;
  parent.append(node);
  return node;
}

async function draw(parent: Element, { tool, args, result }: Card) {
  const about = tools.find((t) => t.name === tool)!, uri = (about._meta as { ui: { resourceUri: string } }).ui.resourceUri;
  const { contents: [page] } = await client.readResource({ uri }), { text: html, _meta } = page as unknown as { text: string; _meta: { ui: { csp: { connectDomains: string[]; resourceDomains: string[] } } } };
  const place = add(parent, "div", { "data-mcp-app-frame": "true" }), close = add(place, "button", { "aria-label": "Close", hidden: "" }, "×"), frame = add(place, "iframe", { title: about.title!, sandbox: "allow-scripts allow-same-origin allow-forms" }) as HTMLIFrameElement;
  const hostContext: McpUiHostContext = { theme: theme(), displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] };
  const bridge = new AppBridge(client, { name: "stand-in", version: "0" }, { openLinks: {}, serverTools: {}, updateModelContext: { text: {} }, message: { text: {} } }, { hostContext });
  const show = async (mode: "inline" | "fullscreen") => { place.classList.toggle("panel", mode === "fullscreen"); close.hidden = mode === "inline"; await bridge.sendHostContextChange({ displayMode: mode }); return { mode }; };
  close.onclick = () => void show("inline");
  bridge.onsandboxready = () => void bridge.sendSandboxResourceReady({ html, csp: _meta.ui.csp });
  bridge.onsizechange = ({ height }) => { if (height) frame.style.height = `${height}px`; };
  bridge.onrequestdisplaymode = ({ mode }) => show(mode === "fullscreen" ? "fullscreen" : "inline");
  bridge.onupdatemodelcontext = async ({ content }) => { onScreen = content?.map((c) => (c.type === "text" ? c.text : "")).join("\n") ?? ""; context.hidden = !onScreen; return {}; };
  // A message from the view is a message of the person's, and is answered like any other.
  bridge.onmessage = async ({ content }) => { void turn(content.map((c) => (c.type === "text" ? c.text : "")).join("\n")); return {}; };
  bridge.oninitialized = async () => { await bridge.sendToolInput({ arguments: args }); await bridge.sendToolResult(result); };
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  // The other site: the same server under its other name, as ChatGPT's cards are on web-sandbox.oaiusercontent.com.
  frame.src = `http://${location.hostname === "localhost" ? "127.0.0.1" : "localhost"}:${location.port}/sandbox`;
}

function asked(say: string) {
  const turn = add(main, "div", { "data-turn-key": crypto.randomUUID() });
  add(turn, "div", { "data-user-message-bubble": "true" }, say);
  return add(turn, "div", { "data-talvt-turn-state": "in_progress" });
}
const says = (answer: Element, text: string) => { add(answer, "div", { "data-response-text": "" }, text); answer.setAttribute("data-talvt-turn-state", "complete"); };

async function turn(say: string) {
  const now: Turn = { say, cards: [], text: "" }, answer = asked(say), body = add(answer, "div", { "data-response-body": crypto.randomUUID() });
  stop.hidden = false;
  for (let move = await window.model({ say, onScreen, answers }); ; move = await window.model({ say, onScreen, answers })) {
    if ("text" in move) { now.text = move.text; break; }
    const { tool, args } = move, result = await client.callTool({ name: tool, arguments: args }) as CallToolResult;
    answers.push({ tool, error: Boolean(result.isError), answer: result.structuredContent as Record<string, any> ?? {}, text: result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n") });
    if (result.isError || !(tools.find((t) => t.name === tool)!._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri) continue;
    now.cards.push({ tool, args, result });
    await draw(body, now.cards.at(-1)!);
  }
  says(answer, now.text);
  stop.hidden = true;
  turns.push(now);
  sessionStorage.setItem(location.pathname, JSON.stringify(turns));
}

for (const { say, cards, text } of turns) {
  const answer = asked(say), body = add(answer, "div", { "data-response-body": crypto.randomUUID() });
  for (const card of cards) await draw(body, card);
  says(answer, text);
}

const typed = () => box.textContent!;
box.oninput = () => { const word = /@(\w+)$/.exec(typed())?.[1]; picker.hidden = !word || !NAME.toLowerCase().startsWith(word.toLowerCase()); };
box.onkeydown = (key) => {
  if (key.key !== "Enter") return;
  key.preventDefault();
  if (!picker.hidden) {
    box.textContent = "";
    add(box, "span", { "app-mention-display-name": NAME, contenteditable: "false" }, NAME);
    box.append("\u00a0");
    getSelection()!.selectAllChildren(box);
    getSelection()!.collapseToEnd();
    picker.hidden = true;
  } else if (typed().trim() && stop.hidden) {
    const say = typed().replaceAll("\u00a0", " ").trim();
    if (location.pathname === "/chat") history.replaceState(null, "", `/c/${crypto.randomUUID()}`);
    box.textContent = "";
    void turn(say);
  }
};
document.querySelector("form")!.hidden = false; // only now can a message be sent
box.focus();
