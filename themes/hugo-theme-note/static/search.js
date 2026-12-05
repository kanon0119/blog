const form = document.querySelector("#search");
const input = document.querySelector("#query");
const status = document.querySelector("#search-status");
const results = document.querySelector("#search-results");
const characters = new Intl.Segmenter("ja", { granularity: "grapheme" });
let indexRequest;
let searchSequence = 0;

function loadIndex() {
  indexRequest ??= fetch(form.dataset.index)
    .then(response => {
      if (!response.ok) throw new Error("Search index unavailable");
      return response.json();
    })
    .catch(error => {
      indexRequest = undefined;
      throw error;
    });
  return indexRequest;
}

function findExcerpt(entry, pattern) {
  for (const field of [entry.text, entry.title, ...entry.tags]) {
    const match = pattern.exec(field);
    if (!match) continue;

    const segments = characters.segment(field);
    const start = segments.containing(match.index).index;
    const last = segments.containing(match.index + match[0].length - 1);
    const end = last.index + last.segment.length;
    let left = start;
    let right = end;
    for (let count = 0; count < 40 && left > 0; count++) {
      left = segments.containing(left - 1).index;
    }
    for (let count = 0; count < 40 && right < field.length; count++) {
      right += segments.containing(right).segment.length;
    }
    return {
      before: (left > 0 ? "…" : "") + field.slice(left, start),
      hit: field.slice(start, end),
      after: field.slice(end, right) + (right < field.length ? "…" : ""),
    };
  }
}

function resultItem(entry, excerpt) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  const snippet = document.createElement("p");
  const highlight = document.createElement("mark");

  link.href = entry.url;
  link.textContent = entry.title || entry.date;
  highlight.textContent = excerpt.hit;
  snippet.append(excerpt.before, highlight, excerpt.after);
  item.append(link);
  if (entry.title) item.append(document.createTextNode(" · " + entry.date));
  item.append(snippet);
  return item;
}

async function search(query) {
  const sequence = ++searchSequence;
  results.replaceChildren();
  status.textContent = "";
  if (!query) return;

  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "iu");
  status.textContent = "検索中…";
  try {
    const index = await loadIndex();
    if (sequence !== searchSequence) return;
    const items = document.createDocumentFragment();
    let count = 0;
    for (const entry of index ?? []) {
      const excerpt = findExcerpt(entry, pattern);
      if (!excerpt) continue;
      items.append(resultItem(entry, excerpt));
      count++;
    }
    results.replaceChildren(items);
    status.textContent = count ? count + " 件" : "一致する記事はありません。";
  } catch {
    if (sequence === searchSequence) status.textContent = "検索データを読み込めませんでした。";
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const query = input.value.trim();
  const url = new URL(location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  history.replaceState(null, "", url);
  void search(query);
});

input.value = new URL(location.href).searchParams.get("q") ?? "";
void search(input.value.trim());
