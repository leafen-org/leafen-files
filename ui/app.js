// File Collection's screen: every file a person can see in a workspace's
// pages, with its page and tags — on the app's own page, and as a block in
// any page, whose settings (kind, tag, this page, grouping, look) the page
// keeps for everyone who sees it; each sees their own files.
import { context, fileURL, on, openPage, resize, run, setProps } from "./leafen.js";

const words = {
  en: {
    title: "File Collection", lead: "Every file in the pages you can see, images too, each with its page.",
    workspace: "Workspace", search: "Search by name", all: "All", document: "Documents", image: "Images", video: "Videos",
    audio: "Audio", other: "Other", anyTag: "Any tag", group: "Group", none: "No grouping", byTag: "By tag", byKind: "By kind",
    byPage: "By page", list: "List", grid: "Grid", more: "Show more", empty: "No files here.", noTag: "No tag",
    addTag: "Add a tag", tagName: "Tag", onPage: "on", thisPage: "This page only", settings: "View settings", save: "Save",
    saved: "Saved", cancel: "Cancel", loading: "Reading your files…", failed: "That didn't work: ",
    onlyDocuments: "This Leafen lists documents alone; images and other files come with its next version.",
    unallowed: "Let File Collection read your pages first, on its own page: your files then show here.",
    unallowedHere: "Let File Collection read your pages, and your files show here.",
    removeTag: (tag) => `Take off ${tag}`, files: (count) => `${count} ${count === 1 ? "file" : "files"}`,
  },
  ko: {
    title: "파일 모음", lead: "볼 수 있는 페이지의 모든 파일을 이미지까지, 그 페이지와 함께.",
    workspace: "워크스페이스", search: "이름으로 찾기", all: "전체", document: "문서", image: "이미지", video: "영상",
    audio: "소리", other: "그 밖", anyTag: "모든 태그", group: "묶기", none: "묶지 않음", byTag: "태그별", byKind: "종류별",
    byPage: "페이지별", list: "목록", grid: "격자", more: "더 보기", empty: "파일이 없습니다.", noTag: "태그 없음",
    addTag: "태그 붙이기", tagName: "태그", onPage: "위치", thisPage: "이 페이지만", settings: "보기 설정", save: "저장",
    saved: "저장됨", cancel: "취소", loading: "파일을 읽는 중…", failed: "되지 않았습니다: ",
    onlyDocuments: "이 리펜은 문서만 보여 줍니다. 이미지와 그 밖의 파일은 다음 판에서 나옵니다.",
    unallowed: "먼저 파일 모음 앱의 페이지에서 내 페이지를 읽도록 허용하세요. 그러면 여기에 내 파일이 보입니다.",
    unallowedHere: "파일 모음 앱이 내 페이지를 읽도록 허용하면 여기에 내 파일이 보입니다.",
    removeTag: (tag) => `${tag} 떼기`, files: (count) => `파일 ${count}개`,
  },
};
const kinds = ["", "document", "image", "video", "audio", "other"];
const documentKinds = new Set(["docx", "xlsx", "pptx", "pdf", "hwp", "hwpx"]);

const app = document.getElementById("app");
const blockMode = app.dataset.mode === "block";
let say = words.en;
let place = {};
const view = { workspace: "", kind: "", tag: "", page: "", q: "", group: "", look: "list" };
let files = [];
let cursor = "";
let only = "";
let tagList = [];
let problem = "";
// unallowed says the person hasn't let the app read their pages: it says so in their language, and lists nothing.
let unallowed = false;
let reading = false;
// begun says the list was asked for once: until then it is being read, never "no files".
let begun = false;
let editing = false;
let adding = "";

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
};

/** A file's kind as the screen groups it. */
function kindOf(file) {
  if (documentKinds.has(file.kind)) return "document";
  if (["image", "video", "audio", "other"].includes(file.kind)) return file.kind;
  const type = (file.contentType ?? "").split("/")[0];
  return ["image", "video", "audio"].includes(type) ? type : "other";
}

const glyphText = { document: "DOC", image: "IMG", video: "VID", audio: "AUD", other: "FILE" };
const sized = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
const dated = (when) => { try { return new Date(when).toLocaleDateString(place.language || undefined); } catch { return ""; } };

async function readTags() {
  try { tagList = (await run("tags", { workspace: view.workspace })).tags; } catch { tagList = []; }
}

async function read(fresh) {
  begun = true;
  if (!view.workspace || reading || unallowed) { draw(); return; }
  reading = true;
  if (fresh) { files = []; cursor = ""; problem = ""; }
  draw();
  try {
    const answer = await run("list", { workspace: view.workspace, kind: view.kind, tag: view.tag, page: view.page, q: view.q, cursor });
    files = files.concat(answer.files);
    cursor = answer.nextCursor ?? "";
    only = answer.only ?? "";
  } catch (error) {
    problem = say.failed + error.message;
  }
  reading = false;
  draw();
}

async function changeTag(file, tag, add) {
  try {
    await run(add ? "tag" : "untag", { workspace: view.workspace, blockId: file.blockId, pageId: file.pageId, tag });
    const kept = new Set(file.tags);
    if (add) kept.add(tag.trim().replace(/\s+/g, " ")); else kept.delete(tag);
    file.tags = [...kept].sort();
    adding = "";
    await readTags();
  } catch (error) {
    problem = say.failed + error.message;
  }
  draw();
}

function groups() {
  if (!view.group) return [["", files]];
  const named = new Map();
  const put = (key, file) => { if (!named.has(key)) named.set(key, []); named.get(key).push(file); };
  for (const file of files) {
    if (view.group === "tag") (file.tags.length ? file.tags : [say.noTag]).forEach((tag) => put(tag, file));
    else if (view.group === "kind") put(say[kindOf(file)], file);
    else put(file.pageTitle || "—", file);
  }
  return [...named.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** The box a tag is typed in, ready for the keys as it comes. */
function typing(file) {
  const box = el("input", { placeholder: say.tagName, maxLength: 40, size: 10, ariaLabel: say.addTag,
    onkeydown: (event) => {
      // An Enter that ends a word being composed (Korean, Japanese …) isn't the tag's yet.
      if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && box.value.trim()) changeTag(file, box.value, true);
      if (event.key === "Escape") { adding = ""; draw(); }
    } });
  box.setAttribute("list", "known-tags");
  setTimeout(() => box.focus());
  return box;
}

function tagsOf(file) {
  return el("span", { className: "tags" },
    file.tags.map((tag) => el("span", { className: "tag" }, tag,
      el("button", { title: say.removeTag(tag), ariaLabel: say.removeTag(tag), textContent: "×", onclick: () => changeTag(file, tag, false) }))),
    adding === file.blockId
      ? typing(file)
      : el("button", { className: "plain", textContent: "+", title: say.addTag, ariaLabel: say.addTag, onclick: () => { adding = file.blockId; draw(); } }));
}

function where(file) {
  return el("span", { className: "meta" }, `${sized(file.size)} · ${dated(file.updatedAt)} · `,
    el("a", { textContent: file.pageTitle || "—", onclick: () => openPage(file.pageId) }));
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
 * A file's glyph, or its picture: an image's 512-pixel copy, a film's still,
 * read as the person once the glyph comes into view.
 */
function glyph(file, kind) {
  const mark = el("span", { className: `glyph ${kind}`, textContent: glyphText[kind] });
  if ((kind !== "image" && kind !== "video") || !file.fileId || pictures.get(file.fileId) === null) return mark;
  const show = (address) => {
    const picture = el("img", { alt: "", src: address, onerror: () => {
      pictures.set(file.fileId, null);
      mark.classList.remove("shown");
      mark.textContent = glyphText[kind];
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
    el("span", {}, el("div", { className: "name", textContent: file.name, title: file.name }), where(file)),
    tagsOf(file));
}

function tile(file) {
  const kind = kindOf(file);
  return el("div", { className: "tile" },
    glyph(file, kind),
    el("div", { className: "name", textContent: file.name, title: file.name }), where(file), tagsOf(file));
}

function controls() {
  const kindButtons = kinds.map((kind) => el("button", { className: view.kind === kind ? "on" : "", textContent: say[kind || "all"],
    onclick: () => { view.kind = kind; read(true); } }));
  return el("div", { className: "bar" },
    el("input", { type: "search", placeholder: say.search, value: view.q,
      onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { view.q = event.target.value.trim(); read(true); } } }),
    kindButtons,
    el("select", { ariaLabel: say.tagName, onchange: (event) => { view.tag = event.target.value; read(true); } },
      el("option", { value: "", textContent: say.anyTag }),
      tagList.map((each) => el("option", { value: each.tag, textContent: `${each.tag} (${each.files})`, selected: view.tag === each.tag }))),
    el("select", { ariaLabel: say.group, onchange: (event) => { view.group = event.target.value; draw(); } },
      [["", say.none], ["tag", say.byTag], ["kind", say.byKind], ["page", say.byPage]].map(([value, text]) =>
        el("option", { value, textContent: text, selected: view.group === value }))),
    el("button", { className: view.look === "grid" ? "on" : "", textContent: view.look === "grid" ? say.list : say.grid,
      onclick: () => { view.look = view.look === "grid" ? "list" : "grid"; draw(); } }));
}

/** The block's settings, for one who may edit the page: kept in it for everyone. */
function settings() {
  const kept = { kind: view.kind, tag: view.tag, page: view.page, group: view.group, look: view.look };
  return el("div", { className: "settings" },
    el("label", { className: "bar" }, el("input", { type: "checkbox", checked: Boolean(view.page),
      onchange: (event) => { view.page = event.target.checked ? place.pageId : ""; read(true); } }), say.thisPage),
    el("div", { className: "bar" },
      el("button", { textContent: say.save, onclick: async () => {
        try { await setProps(kept); editing = false; } catch (error) { problem = say.failed + error.message; }
        draw();
      } }),
      el("button", { textContent: say.cancel, onclick: () => { editing = false; Object.assign(view, place.props ?? {}); read(true); } })));
}

function draw() {
  const body = [];
  if (!blockMode) body.push(el("h1", { textContent: say.title }), el("p", { className: "lead", textContent: say.lead }));
  if (!blockMode && place.workspaces?.length > 1) {
    body.push(el("div", { className: "bar" }, say.workspace, el("select", { onchange: async (event) => {
      view.workspace = event.target.value; await readTags(); read(true);
    } }, place.workspaces.map((each) => el("option", { value: each.id, textContent: each.name, selected: each.id === view.workspace })))));
  }
  if (!blockMode || editing) body.push(controls());
  if (blockMode && place.editable) {
    body.push(editing ? settings() : el("button", { className: "plain", textContent: `⚙ ${say.settings}`, onclick: () => { editing = true; draw(); } }));
  }
  body.push(el("datalist", { id: "known-tags" }, tagList.map((each) => el("option", { value: each.tag }))));
  if (only) body.push(el("p", { className: "note", textContent: say.onlyDocuments }));
  if (unallowed) body.push(el("p", { className: "note", textContent: blockMode ? say.unallowed : say.unallowedHere }));
  if (problem) body.push(el("p", { className: "error", textContent: problem }));
  // Refused or not let read, it has no files to say there are none of.
  if (!files.length) {
    if (!unallowed && !problem) body.push(el("p", { className: "note", textContent: reading || !begun ? say.loading : say.empty }));
  } else {
    body.push(el("p", { className: "note", textContent: say.files(files.length) + (cursor ? "+" : "") }));
    for (const [name, members] of groups()) {
      if (name) body.push(el("div", { className: "group", textContent: name }));
      body.push(view.look === "grid" ? el("div", { className: "grid" }, members.map(tile)) : el("div", { className: "files" }, members.map(row)));
    }
  }
  if (cursor) body.push(el("button", { className: "more", textContent: say.more, disabled: reading, onclick: () => read(false) }));
  app.replaceChildren(...body);
  // The content's own height: the document's is the block's as it stands, which would never shrink. While a
  // read has nothing to show yet, the line saying so tells none: the page keeps the height the block had, and
  // the lines under it don't move up and down again as the files come.
  if (blockMode && (files.length || begun && !reading)) resize(Math.min(2000, Math.max(120, Math.ceil(app.getBoundingClientRect().height) + 8)));
}

async function start() {
  place = await context;
  say = words[place.language] ?? words[(place.language ?? "").split("-")[0]] ?? words.en;
  if (place.theme) document.documentElement.dataset.theme = place.theme;
  draw();
  // The workspaces it reaches for the person: none until they let it read their pages.
  try { place.workspaces = (await run("workspaces")).workspaces; } catch (error) { problem = say.failed + error.message; }
  unallowed = Array.isArray(place.workspaces) && place.workspaces.length === 0;
  if (blockMode) {
    view.workspace = place.workspaceId ?? "";
    Object.assign(view, place.props ?? {});
    on("props", (message) => { Object.assign(view, message.props ?? {}); read(true); });
  } else {
    view.workspace = place.workspaces?.[0]?.id ?? "";
  }
  await readTags();
  read(true);
}

start();
