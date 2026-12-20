// Part of Leafen's app platform SDK (Apache-2.0, sdk/platform/LICENSE in
// Leafen's source): `leafen app init` writes this file into a new app's ui/.
// How a screen talks to the page around it (platform-web/src/screen.ts,
// seat.ts): it runs the app's actions, hears where it is drawn and how its
// person reads, and asks for what only the page does.

let next = 1;
const waiting = new Map();
const listeners = { context: [], props: [], value: [], answered: [] };
const send = (message) => parent.postMessage(message, "*");
const ask = (message) => new Promise((done) => { const id = next++; waiting.set(id, done); send({ ...message, id }); });

addEventListener("message", (event) => {
  if (event.source !== parent || typeof event.data !== "object" || event.data === null) return;
  const { leafen, id } = event.data;
  if (leafen === "result") { waiting.get(id)?.(event.data); waiting.delete(id); return; }
  for (const listener of listeners[leafen] ?? []) listener(event.data);
});

/** Where the screen is drawn and how its person reads: { place, language, dateFormat, … }. */
export const context = new Promise((known) => {
  listeners.context.push(known);
  send({ leafen: "hello" });
});

/**
 * The screen's words in its person's language, from the app's ui/locales/: a
 * JSON file a language, named by Leafen's language codes (en.json, ko.json,
 * ja.json, zh-Hans.json, pt-BR.json …), English's the original that stands
 * in for a word, or a whole language, the app lacks. The page around the
 * screen reads them, as the frame reaches nothing itself. Answers
 * say(key, values): the word at key ("title", or "status.waiting" within a
 * table), its {{name}} places filled from values; with a number count among
 * them, the form the language takes for it (key_one, key_few, key_other …,
 * as Intl.PluralRules names them). A key no file has reads as itself.
 * say.language and say.dir are the language the words are in and its
 * direction, which the screen's page takes on (<html lang dir>). Given a
 * language, its words are read rather than the person's.
 */
export function words(language) {
  const key = typeof language === "string" ? language : "";
  if (!wordsRead.has(key)) {
    wordsRead.set(key, ask({ leafen: "words", ...(key ? { language: key } : {}) }).then((result) => {
      const say = sayer(result.ok ? result : {});
      if (typeof document !== "undefined") Object.assign(document.documentElement, { lang: say.language, dir: say.dir });
      return say;
    }));
  }
  return wordsRead.get(key);
}
const wordsRead = new Map();

function sayer({ language = "en", dir = "ltr", words: own = {}, english = {} }) {
  const rules = (code) => { try { return new Intl.PluralRules(code); } catch { return new Intl.PluralRules("en"); } };
  const ownRules = rules(language), englishRules = rules("en");
  const at = (table, key) => key.split(".").reduce((node, part) => (node !== null && typeof node === "object" ? node[part] : undefined), table);
  const find = (table, plural, key, values) => {
    const names = typeof values.count === "number" ? [`${key}_${plural.select(values.count)}`, `${key}_other`, key] : [key];
    for (const name of names) {
      const word = at(table, name);
      if (word !== undefined) return word;
    }
    return undefined;
  };
  const say = (key, values = {}) => {
    const word = find(own, ownRules, key, values) ?? find(english, englishRules, key, values) ?? key;
    return typeof word === "string" ? word.replace(/\{\{\s*([\w.]+)\s*\}\}/gu, (whole, name) => (name in values ? String(values[name]) : whole)) : word;
  };
  return Object.assign(say, { language, dir });
}

/** Runs an action of the app's; a refusal is an error with the app's own words. */
export async function run(action, input = null) {
  const result = await ask({ leafen: "action", action, input });
  if (!result.ok) throw Object.assign(new Error(result.message), { code: result.error });
  return result.output;
}

/** Opens a page of Leafen's the person pressed. */
export const openPage = (id) => send({ leafen: "open", path: `/p/${encodeURIComponent(id)}` });

/** Makes the block as tall as this. */
export const resize = (height) => send({ leafen: "resize", height });

/** Opens the app's own page, from a block or a panel. */
export const openApp = () => send({ leafen: "navigate" });

/**
 * An address the screen shows one of its person's files by (an <img>'s or
 * <video>'s src): the file's bytes, read as the app acting as them — a file
 * in the pages they can read and may download, where they let the app use
 * the pages. { width } reads a JPEG's or PNG's smaller copy, 512, 1024 or
 * 2048 pixels wide, the least that is as wide; { poster: true } a film's
 * still. The same file at the same width is read once while the screen is
 * open; a refusal is an error with Leafen's words and its code.
 */
export function fileURL(fileId, { width, poster } = {}) {
  const wide = typeof width === "number" && width > 0 ? [512, 1024, 2048].find((each) => each >= width) ?? 2048 : undefined;
  const key = `${fileId}@${wide ?? ""}${poster ? "@poster" : ""}`;
  if (!files.has(key)) {
    const read = ask({ leafen: "file", file: fileId, width: wide, poster: poster === true }).then((result) => {
      if (!result.ok) throw Object.assign(new Error(result.message), { code: result.error, status: result.status });
      return URL.createObjectURL(result.blob);
    });
    // A refused read is asked again next time: what the person may read changes.
    read.catch(() => files.delete(key));
    files.set(key, read);
  }
  return files.get(key);
}
const files = new Map();

/** Has the person's browser keep a text file, right after they pressed for it. */
export const save = (name, text) => send({ leafen: "save", name, text });

/**
 * Asks the person for one of the credentials the manifest declares, in a
 * window Leafen draws outside the screen; the app never sees what they type.
 * Answers whether they gave it.
 */
export async function askCredential(key) {
  const result = await ask({ leafen: "credential", key });
  return result.ok === true && result.given === true;
}

/**
 * Connects the person's account at an outside service — one of the logins
 * the manifest declares in network.oauth — on the provider's own page, which
 * opens in place of the app (in a new tab from a page's block); the
 * provider sends them back to the app. Leafen keeps the token; the app never sees it.
 */
export async function connectAccount(key) {
  const result = await ask({ leafen: "oauth", key });
  if (!result.ok) throw Object.assign(new Error(result.message), { code: result.error });
}

/** The app's outside logins and which are connected: [{ key, forApp, connected, since }]. */
export async function accounts() {
  const result = await ask({ leafen: "logins" });
  return result.ok ? result.logins : [];
}

/**
 * A ticket to one of the app's rooms (the manifest's realtime), as a page
 * plugin's: { serverUrl, roomName, ticket, url } — join with y-websocket at
 * serverUrl, room roomName, params { ticket }.
 */
export async function room(name) {
  const result = await ask({ leafen: "room", room: name });
  if (!result.ok) throw Object.assign(new Error(result.message), { code: result.error });
  return result.room;
}

/**
 * Joins a room for its messages alone — y-websocket's stateless messages:
 * { send(text), onMessage(listener), onClose(listener), close() }. A message
 * sent goes to the app's realtime action, or its room's loop.
 */
export async function joinRoom(name) {
  const ticket = await room(name);
  const socket = new WebSocket(ticket.url);
  socket.binaryType = "arraybuffer";
  const messages = new Set(), closes = new Set(), waiting = [];
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const varUint = (value) => { const bytes = []; while (value > 127) { bytes.push((value & 127) | 128); value >>>= 7; } bytes.push(value); return bytes; };
  const frame = (text) => { const bytes = encoder.encode(text); return new Uint8Array([...varUint(5), ...varUint(bytes.length), ...bytes]); };
  socket.onmessage = (event) => {
    if (!(event.data instanceof ArrayBuffer)) return;
    const bytes = new Uint8Array(event.data);
    if (bytes[0] !== 5) return;
    let index = 1, length = 0, shift = 0;
    for (;;) {
      // A frame cut short, or a length past 4 bytes, is no message.
      if (index >= bytes.length || shift > 21) return;
      const byte = bytes[index++];
      length |= (byte & 127) << shift;
      if (byte < 128) break;
      shift += 7;
    }
    const text = decoder.decode(bytes.slice(index, index + length));
    for (const listener of messages) listener(text);
  };
  socket.onclose = () => { for (const listener of closes) listener(); };
  return new Promise((resolve, reject) => {
    socket.onopen = () => {
      // The room's server opens by asking each socket what it holds of the
      // room's shared document, and closes a socket that has sent nothing
      // within thirty seconds; so this one, which only listens until it
      // sends, answers at once, as every y-websocket client does: a sync
      // step 2 (types 0 and 1) whose update is empty.
      socket.send(new Uint8Array([0, 1, 2, 0, 0]));
      for (const text of waiting.splice(0)) socket.send(frame(text));
      resolve({
        send: (text) => { if (socket.readyState === WebSocket.OPEN) socket.send(frame(text)); else waiting.push(text); },
        onMessage: (listener) => { messages.add(listener); return () => messages.delete(listener); },
        onClose: (listener) => { closes.add(listener); return () => closes.delete(listener); },
        close: () => socket.close(),
      });
    };
    socket.onerror = () => reject(new Error("The room couldn't be joined."));
  });
}

/**
 * A link that lets someone with no account into one of the app's rooms for a
 * while (the manifest's guests; 5–1440 minutes, 60 if not given), once the
 * administrator lets the app take guests: { id, url, room, expires }. A guest
 * opens the app's screen told { guest: true, room } and reaches that room alone.
 */
export async function guestLink(room, minutes) {
  const result = await ask({ leafen: "guestLink", room, minutes });
  if (!result.ok) throw Object.assign(new Error(result.message), { code: result.error });
  return result.link;
}

/**
 * A property editor's new value for its cell (the context's place is
 * "propertyEditor"), which the page writes as its person; a value the page
 * refuses is an error with its words.
 */
export async function setValue(value) {
  const result = await ask({ leafen: "setValue", value });
  if (!result.ok) throw Object.assign(new Error(result.message ?? "The value wasn't written."), { code: result.error });
}

/**
 * Keeps a block's settings in the page (a JSON object of at most 8 KB), for
 * everyone who sees it; a refusal is an error with the page's words.
 */
export async function setProps(props) {
  const result = await ask({ leafen: "blockProps", props });
  if (!result.ok) throw Object.assign(new Error(result.message ?? "The block's settings weren't kept."), { code: result.error });
}

/** Says a property editor is done: the page closes its box. */
export const closeEditor = () => send({ leafen: "closeEditor" });

/** Hears the place change: { context }, the block's settings { props }, or a property editor's cell { value }. */
export const on = (what, listener) => { listeners[what].push(listener); };
