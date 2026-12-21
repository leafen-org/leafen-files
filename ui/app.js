// File Collection's screen: every file a person can see in a workspace's
// pages, with its page and tags — on the app's own page, and as a block in
// any page, whose settings (kind, tag, this page, grouping, look) the page
// keeps for everyone who sees it; each sees their own files.
import { context, fileURL, on, openPage, resize, run, setProps, words } from "./leafen.js";

const kinds = ["", "document", "image", "video", "audio", "other"];
// searchMost is the most characters Leafen's list searches for.
const searchMost = 200;
const documentKinds = new Set(["docx", "xlsx", "pptx", "pdf", "hwp", "hwpx"]);

const app = document.getElementById("app");
const blockMode = app.dataset.mode === "block";
// say is the screen's words in its person's language, from ui/locales/ (English's for any it lacks).
let say = (key) => key;
let place = {};
const view = { workspace: "", kind: "", tag: "", page: "", q: "", group: "", look: "list" };
let files = [];
let cursor = "";
let tagList = [];
let problem = "";
// unallowed says the person hasn't let the app read their pages: it says so in their language, and lists nothing.
let unallowed = false;
let reading = false;
// begun says the list was asked for once: until then it is being read, never "no files".
let begun = false;
let editing = false;
let adding = "";
// opened are the files, by block, whose tags all show, each with its ×; the others show their first and "+n".
const opened = new Set();
// refocus names the control the next drawing gives the keys to: the "+n" or "fewer" of the file just pressed.
let refocus = "";
// tagged is the file each drawn row of tags is of, so a press on "+n" or "fewer" draws that file's tags again alone.
const tagged = new WeakMap();

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
};

// own keeps a piece of text in its own direction — a name, a size, a date — so
// a Latin name or a number in a right-to-left screen, or the other way round,
// isn't reordered with the words around it, and one cut short is cut at its
// own end (style.css). Text in Hangul is marked Korean, so it breaks between
// its words and never inside one, in a screen of any language.
const hangul = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7AF\uD7B0-\uD7FF]/;
const own = (text, tag = "bdi", props = {}) =>
  el(tag, { ...props, textContent: text, ...(hangul.test(text) ? { lang: "ko" } : {}) });

// The way a piece of text reads, from its first letter as dir="auto" finds it:
// "rtl" for Hebrew, Arabic and the other scripts written from the right, "ltr"
// for any other, "" for text with no letter.
const fromTheRight = /[\u{0590}-\u{08FF}\u{FB1D}-\u{FDFF}\u{FE70}-\u{FEFF}\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const way = (text) => {
  const letter = String(text).match(/\p{L}/u);
  return !letter ? "" : fromTheRight.test(letter[0]) ? "rtl" : "ltr";
};

/**
 * A list to choose from, laid the way the choice it shows reads. A list draws
 * its choice in the list's own direction and cuts it short at that end, so a
 * tag or a workspace's name in Latin letters, cut short in a right-to-left
 * screen, keeps its start in view this way; pointing at it shows it whole.
 */
function choosing(props, chosen, ...options) {
  const list = el("select", { ...props, title: chosen }, ...options);
  if (way(chosen)) list.dir = way(chosen);
  return list;
}

/** A file's kind as the screen groups it. */
function kindOf(file) {
  if (documentKinds.has(file.kind)) return "document";
  if (["image", "video", "audio", "other"].includes(file.kind)) return file.kind;
  const type = (file.contentType ?? "").split("/")[0];
  return ["image", "video", "audio"].includes(type) ? type : "other";
}

// A kind's mark is a line drawing, not letters: it says the same in every language, and it fits its box at any
// size — the line's small square and the tile's wide one alike. The box's color tells the kinds apart as well.
const marks = {
  document: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M3 17l5-5 4 4 3-3 6 6"/>',
  video: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/>',
  audio: '<path d="M9 17V5l10-2v12"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="15" r="2"/>',
  other: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
};
const drawing = document.createElement("template");
const markOf = (kind) => {
  drawing.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${marks[kind]}</svg>`;
  return drawing.content.firstChild;
};
const sized = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
const dated = (when) => { try { return new Date(when).toLocaleDateString(place.language || undefined); } catch { return ""; } };

/**
 * What went wrong, in its person's words: the worker refuses with a code and the values its words
 * take ({"refused": "tagsMax", "count": 20}), which ui/locales word under "refused"; anything else —
 * the page's own refusal, Leafen's — says what it says.
 */
function why(error) {
  try {
    const { refused, ...values } = JSON.parse(error.message);
    if (typeof refused === "string") return say(`refused.${refused}`, values);
  } catch { /* not the worker's */ }
  return error.message;
}

// The order the worker gives tags in: by their characters' code points, as it compares their UTF-8 bytes.
function inOrder(a, b) {
  const x = [...a], y = [...b];
  for (let index = 0; index < x.length && index < y.length; index++) {
    if (x[index] !== y[index]) return x[index].codePointAt(0) - y[index].codePointAt(0);
  }
  return x.length - y.length;
}

// counting numbers each reading of the tags: one a newer reading has begun after keeps its counts to itself.
let counting = 0;

/**
 * The workspace's tags, with how many files the person sees each on. A run of the worker counts so many of the
 * tagged files and says where it stopped; the next counts on from there, and the counts of every run, added up,
 * are the tags'. The list changes only once they are all counted.
 */
async function readTags() {
  const turn = ++counting;
  const counts = new Map();
  try {
    let after = "";
    do {
      const answer = await run("tags", { workspace: view.workspace, cursor: after });
      for (const each of answer.tags) counts.set(each.tag, (counts.get(each.tag) ?? 0) + each.files);
      if (!answer.nextCursor || answer.nextCursor === after) break;
      after = answer.nextCursor;
    } while (turn === counting);
  } catch {
    counts.clear();
  }
  if (turn === counting) tagList = [...counts].map(([tag, files]) => ({ tag, files })).sort((a, b) => inOrder(a.tag, b.tag));
}

async function read(fresh) {
  begun = true;
  if (!view.workspace || reading || unallowed) { draw(); return; }
  reading = true;
  if (fresh) { files = []; cursor = ""; problem = ""; opened.clear(); }
  draw();
  try {
    const answer = await run("list", { workspace: view.workspace, kind: view.kind, tag: view.tag, page: view.page, q: view.q, cursor });
    files = files.concat(answer.files);
    cursor = answer.nextCursor ?? "";
  } catch (error) {
    problem = say("failed", { reason: why(error) });
  }
  reading = false;
  draw();
}

async function changeTag(file, tag, add) {
  try {
    await run(add ? "tag" : "untag", { workspace: view.workspace, blockId: file.blockId, tag });
    const kept = new Set(file.tags);
    if (add) kept.add(tag.trim().replace(/\s+/g, " ")); else kept.delete(tag);
    file.tags = [...kept].sort();
    adding = "";
  } catch (error) {
    problem = say("failed", { reason: why(error) });
    draw();
    return;
  }
  draw();
  // The file shows its tags at once; the workspace's counts follow, however long counting them takes.
  await readTags();
  showTags();
}

function groups() {
  if (!view.group) return [["", files]];
  const named = new Map();
  const put = (key, file) => { if (!named.has(key)) named.set(key, []); named.get(key).push(file); };
  for (const file of files) {
    if (view.group === "tag") (file.tags.length ? file.tags : [say("noTag")]).forEach((tag) => put(tag, file));
    else if (view.group === "kind") put(say(kindOf(file)), file);
    else put(file.pageTitle || "—", file);
  }
  return [...named.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** The box a tag is typed in, ready for the keys as it comes. */
function typing(file) {
  const box = el("input", { placeholder: say("tagName"), maxLength: 40, size: 10, ariaLabel: say("addTag"),
    onkeydown: (event) => {
      // An Enter that ends a word being composed (Korean, Japanese …) isn't the tag's yet.
      if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && box.value.trim()) changeTag(file, box.value, true);
      if (event.key === "Escape") { adding = ""; draw(); }
    } });
  box.setAttribute("list", "known-tags");
  setTimeout(() => box.focus());
  return box;
}

/** A control the drawing just made, given the keys if it is the one named to have them. */
function keyed(node, name) {
  if (refocus === name) { refocus = ""; setTimeout(() => node.focus()); }
  return node;
}

/**
 * A file's tags: its first and "+n" for the others, which pointing names and a press shows — all of them, each
 * with its ×, on a line of their own under the name — so however many tags a file has, its name keeps its line.
 * Adding a tag shows them all too, the new one among them.
 */
function tagsOf(file) {
  const many = file.tags.length > 1;
  const open = many && opened.has(file.blockId);
  const shown = many && !open ? file.tags.slice(0, 1) : file.tags;
  const hidden = file.tags.length - shown.length;
  const show = (all) => {
    if (all) opened.add(file.blockId); else opened.delete(file.blockId);
    refocus = `${all ? "fewer" : "more"} ${file.blockId}`;
    // Only this file's tags are drawn again, in each group that lists it; the rest of the screen stays as it is.
    for (const each of app.querySelectorAll(".tags")) if (tagged.get(each) === file) each.replaceWith(tagsOf(file));
    fit();
  };
  const node = el("span", { className: open ? "tags open" : "tags" },
    shown.map((tag) => el("span", { className: "tag" }, own(tag),
      el("button", { title: say("removeTag", { tag }), ariaLabel: say("removeTag", { tag }), textContent: "×", onclick: () => changeTag(file, tag, false) }))),
    hidden > 0 && keyed(el("button", { className: "tag more", textContent: `+${hidden}`, title: file.tags.join("\n"),
      ariaLabel: say("moreTags", { count: hidden }), onclick: () => show(true) }), `more ${file.blockId}`),
    adding === file.blockId
      ? typing(file)
      : el("button", { className: "plain", textContent: "+", title: say("addTag"), ariaLabel: say("addTag"),
        onclick: () => { adding = file.blockId; opened.add(file.blockId); draw(); } }),
    open && keyed(el("button", { className: "plain", textContent: say("fewerTags"), onclick: () => show(false) }), `fewer ${file.blockId}`));
  tagged.set(node, file);
  return node;
}

function where(file) {
  // The page's title is the link itself, laid its own way (dir="auto"), so a long one is cut at its own end.
  return el("span", { className: "meta" }, own(sized(file.size)), " · ", own(dated(file.updatedAt)), " · ",
    own(file.pageTitle || "—", "a", { dir: "auto", onclick: () => openPage(file.pageId) }));
}

// pictures are the addresses of the previews read, by file; null for a
// file with none to show (a kind of picture the pages make no copy of, a
// film with no still yet, a read refused).
const pictures = new Map();
// waiting are the glyphs whose preview is read once they come into view.
const waiting = new IntersectionObserver((seen) => {
  for (const each of seen) if (each.isIntersecting) { waiting.unobserve(each.target); each.target.reveal(); }
}, { rootMargin: "200px" });

/**
 * A file's glyph — its kind's mark — or its picture: an image's 512-pixel
 * copy, a film's still, read as the person once the glyph comes into view.
 */
function glyph(file, kind) {
  // Its kind is said in its person's words, as the kind's own button says it.
  const mark = el("span", { className: `glyph ${kind}`, role: "img", ariaLabel: say(kind) }, markOf(kind));
  if ((kind !== "image" && kind !== "video") || !file.fileId || pictures.get(file.fileId) === null) return mark;
  const show = (address) => {
    const picture = el("img", { alt: "", src: address, onerror: () => {
      pictures.set(file.fileId, null);
      mark.classList.remove("shown");
      mark.replaceChildren(markOf(kind));
    } });
    mark.classList.add("shown");
    mark.replaceChildren(picture);
  };
  if (pictures.has(file.fileId)) show(pictures.get(file.fileId));
  else {
    mark.reveal = () => fileURL(file.fileId, kind === "image" ? { width: 512 } : { poster: true })
      .then((address) => { pictures.set(file.fileId, address); if (mark.isConnected) show(address); }, () => pictures.set(file.fileId, null));
    waiting.observe(mark);
  }
  return mark;
}

function row(file) {
  const kind = kindOf(file);
  return el("div", { className: "file" },
    glyph(file, kind),
    el("span", {}, el("div", { className: "name", title: file.name }, own(file.name)), where(file)),
    tagsOf(file));
}

function tile(file) {
  const kind = kindOf(file);
  return el("div", { className: "tile" },
    glyph(file, kind),
    el("div", { className: "name", title: file.name }, own(file.name)), where(file), tagsOf(file));
}

/** The list a tag is chosen from, each with how many of the person's files it is on. */
function tagChooser() {
  return choosing({ className: "tag-choice", ariaLabel: say("tagName"), onchange: (event) => { view.tag = event.target.value; read(true); } }, view.tag,
    el("option", { value: "", textContent: say("anyTag") }),
    tagList.map((each) => el("option", { value: each.tag, textContent: `${each.tag} (${each.files})`, selected: view.tag === each.tag })));
}

/** The workspace's tags, which a box a tag is typed in suggests. */
function knownTags() {
  return el("datalist", { id: "known-tags" }, tagList.map((each) => el("option", { value: each.tag })));
}

/** The tags as now counted, in the chooser and the suggestions alone: the rest of the screen, a box being typed in too, stays as it is. */
function showTags() {
  app.querySelector(".tag-choice")?.replaceWith(tagChooser());
  app.querySelector("#known-tags")?.replaceWith(knownTags());
}

function controls() {
  const kindButtons = kinds.map((kind) => el("button", { className: view.kind === kind ? "on" : "", textContent: say(kind || "all"),
    onclick: () => { view.kind = kind; read(true); } }));
  return el("div", { className: "bar" },
    el("input", { type: "search", placeholder: say("search"), value: view.q, maxLength: searchMost,
      onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { view.q = event.target.value.trim(); read(true); } } }),
    kindButtons,
    tagChooser(),
    el("select", { ariaLabel: say("group"), onchange: (event) => { view.group = event.target.value; draw(); } },
      [["", say("none")], ["tag", say("byTag")], ["kind", say("byKind")], ["page", say("byPage")]].map(([value, text]) =>
        el("option", { value, textContent: text, selected: view.group === value }))),
    el("button", { className: view.look === "grid" ? "on" : "", textContent: view.look === "grid" ? say("list") : say("grid"),
      onclick: () => { view.look = view.look === "grid" ? "list" : "grid"; draw(); } }));
}

/** The block's settings, for one who may edit the page: kept in it for everyone. */
function settings() {
  const kept = { kind: view.kind, tag: view.tag, page: view.page, group: view.group, look: view.look };
  return el("div", { className: "settings" },
    el("label", { className: "bar" }, el("input", { type: "checkbox", checked: Boolean(view.page),
      onchange: (event) => { view.page = event.target.checked ? place.pageId : ""; read(true); } }), say("thisPage")),
    el("div", { className: "bar" },
      el("button", { textContent: say("save"), onclick: async () => {
        try { await setProps(kept); editing = false; } catch (error) { problem = say("failed", { reason: why(error) }); }
        draw();
      } }),
      el("button", { textContent: say("cancel"), onclick: () => { editing = false; Object.assign(view, place.props ?? {}); read(true); } })));
}

function draw() {
  const body = [];
  if (!blockMode) body.push(el("h1", { textContent: say("title") }), el("p", { className: "lead", textContent: say("lead") }));
  if (!blockMode && place.workspaces?.length > 1) {
    const chosen = place.workspaces.find((each) => each.id === view.workspace)?.name ?? "";
    body.push(el("div", { className: "bar" }, say("workspace"), choosing({ onchange: async (event) => {
      view.workspace = event.target.value; tagList = []; listAndCount();
    } }, chosen, place.workspaces.map((each) => el("option", { value: each.id, textContent: each.name, selected: each.id === view.workspace })))));
  }
  if (!blockMode || editing) body.push(controls());
  if (blockMode && place.editable) {
    body.push(editing ? settings() : el("button", { className: "plain", textContent: `⚙ ${say("settings")}`, onclick: () => { editing = true; draw(); } }));
  }
  body.push(knownTags());
  if (unallowed) body.push(el("p", { className: "note", textContent: blockMode ? say("unallowed") : say("unallowedHere") }));
  if (problem) body.push(el("p", { className: "error", textContent: problem }));
  // Refused or not let read, it has no files to say there are none of.
  if (!files.length) {
    if (!unallowed && !problem) body.push(el("p", { className: "note", textContent: reading || !begun ? say("loading") : say("empty") }));
  } else {
    body.push(el("p", { className: "note", textContent: say("files", { count: files.length }) + (cursor ? "+" : "") }));
    for (const [name, members] of groups()) {
      if (name) body.push(el("div", { className: "group" }, own(name)));
      body.push(view.look === "grid" ? el("div", { className: "grid" }, members.map(tile)) : el("div", { className: "files" }, members.map(row)));
    }
  }
  if (cursor) body.push(el("button", { className: "next-files", textContent: say("more"), disabled: reading, onclick: () => read(false) }));
  app.replaceChildren(...body);
  fit();
}

/**
 * Tells the page the block's height: the content's own, as the document's is the block's as it stands, which would
 * never shrink. While a read has nothing to show yet, the line saying so tells none: the page keeps the height the
 * block had, and the lines under it don't move up and down again as the files come.
 */
function fit() {
  if (blockMode && (files.length || begun && !reading)) resize(Math.min(2000, Math.max(120, Math.ceil(app.getBoundingClientRect().height) + 8)));
}

async function start() {
  // The words come through the page around the screen, in its person's language, as it tells where the screen is.
  [place, say] = await Promise.all([context, words()]);
  if (place.theme) document.documentElement.dataset.theme = place.theme;
  draw();
  // The workspaces it reaches for the person: none until they let it read their pages.
  try { place.workspaces = (await run("workspaces")).workspaces; } catch (error) { problem = say("failed", { reason: why(error) }); }
  unallowed = Array.isArray(place.workspaces) && place.workspaces.length === 0;
  if (blockMode) {
    view.workspace = place.workspaceId ?? "";
    Object.assign(view, place.props ?? {});
    on("props", (message) => { Object.assign(view, message.props ?? {}); read(true); });
  } else {
    view.workspace = place.workspaces?.[0]?.id ?? "";
  }
  listAndCount();
}

/**
 * Lists the files and counts the tags beside them, the list asked for first: the files show as they come, and the
 * tags once all are counted.
 */
async function listAndCount() {
  read(true);
  await readTags();
  showTags();
}

start();
