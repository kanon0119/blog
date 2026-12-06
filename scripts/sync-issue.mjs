import { randomBytes } from "node:crypto";
import { readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const input = JSON.parse(await readFile(process.argv[2], "utf8"));
const deleting = process.argv[3] === "--delete";
const issue = deleting ? input.issue : input;
if (deleting && input.action !== "deleted") {
  throw new Error("Expected an Issue deletion event.");
}
if (!Number.isSafeInteger(issue?.number) || issue.number < 1) {
  throw new Error("Invalid Issue number.");
}

if (deleting) {
  const { existing } = await findArticles(issue.number);
  if (existing) await unlink(existing.path);
  console.log("article");
  process.exit(0);
}

const body = (issue.body ?? "").replace(/\r\n/g, "\n").trim();
const form = /^### (Tweet|Post) のタグ[ \t]*\n([\s\S]*?)^### 本文[ \t]*\n/m;
const formMatch = form.exec(body);

if (!formMatch || formMatch.index !== 0) {
  process.exit(0);
}

const [, kind, formFields] = formMatch;
const markdown = body.slice(formMatch[0].length).replace(/^\n+/, "").trimEnd();
if (!markdown.trim() || markdown.trim() === "_No response_") {
  throw new Error("The article body is required.");
}
const section = kind === "Tweet" ? "tweets" : "posts";
const [tagField, ...formOptions] = formFields.split(/^### (投稿日時|Slug|公開設定)[ \t]*\n/m);
const fields = new Map();
for (let index = 0; index < formOptions.length; index += 2) {
  const value = formOptions[index + 1].trim();
  fields.set(formOptions[index], value === "_No response_" ? "" : value);
}
const date = publicationDate(section === "posts" ? fields.get("投稿日時") : "", issue.created_at);
const visibility = fields.get("公開設定") || "公開";
if (visibility !== "公開" && visibility !== "非公開") {
  throw new Error("公開設定は「公開」か「非公開」を選択してください。");
}
const tags = tagField.trim() === "_No response_" ? [] :
  [...new Set(tagField.split(/[,、，]/).map(tag => tag.trim()).filter(Boolean))];
const { usedSlugs, existing } = await findArticles(issue.number);

if (existing && existing.section !== section) {
  throw new Error("Changing the article type of an existing Issue is unsupported.");
}

let slug = existing?.slug;
const title = section === "posts" ? issue.title.trim() : "";
if (section === "posts" && !title) throw new Error("The post title is required.");
if (!slug && section === "tweets") {
  do {
    slug = randomBytes(8).toString("hex");
  } while (usedSlugs.has(slug));
} else if (!slug) {
  slug = postSlug(fields.get("Slug"), title, issue.number, usedSlugs);
}

const metadata = {
  title: section === "tweets" ? slug + ".md" : title,
  slug,
  date,
  ...(section === "posts" && fields.get("投稿日時") ? { publishDate: date } : {}),
  ...(visibility === "非公開" ? { draft: true } : {}),
  tags,
  params: { issue_number: issue.number },
};
const source = JSON.stringify(metadata) + "\n\n" + renderYouTubeEmbeds(markdown) + "\n";
if (source !== existing?.source) {
  await writeFile(join("content", section, slug + ".md"), source, "utf8");
}
console.log("article");
if (section === "tweets") {
  const preview = markdown.replace(/\s+/g, " ").trim();
  const characters = [...new Intl.Segmenter("ja").segment(preview)];
  const issueTitle = characters.length > 60 ? preview.slice(0, characters[60].index).trimEnd() + "…" : preview;
  if (issueTitle !== issue.title) console.log(issueTitle);
}

async function findArticles(issueNumber) {
  const usedSlugs = new Set();
  let existing;
  for (const section of ["tweets", "posts"]) {
    const directory = join("content", section);
    for (const file of await readdir(directory, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith(".md") || file.name === "_index.md") continue;
      const slug = file.name.slice(0, -3);
      usedSlugs.add(slug.toLowerCase());
      const path = join(directory, file.name);
      const source = await readFile(path, "utf8");
      const frontMatter = source.split("\n", 1)[0].trimEnd();
      if (!frontMatter.startsWith("{") || !frontMatter.endsWith("}")) continue;
      const { params } = JSON.parse(frontMatter);
      if (params?.issue_number !== issueNumber) continue;
      if (existing) throw new Error("Multiple articles refer to this Issue.");
      existing = { section, slug, path, source };
    }
  }
  return { usedSlugs, existing };
}

function renderYouTubeEmbeds(markdown) {
  let fence = "";
  return markdown.split("\n").map(line => {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
      return line;
    }
    if (fence || !/^ {0,3}<iframe\b[^<>]*>\s*<\/iframe>\s*$/i.test(line)) return line;
    const video = /\s+src=["']https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})(?:\?[^"']*)?["']/i.exec(line);
    return video ? "{{< youtube " + video[1] + " >}}" : line;
  }).join("\n");
}

function postSlug(custom, title, number, usedSlugs) {
  const reserved = /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9]|index(?:-html)?)$/;
  if (custom) {
    if (custom.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(custom) || reserved.test(custom)) {
      throw new Error("Slug は半角英小文字・数字・ハイフンで80文字以内にしてください。予約名は使えません。");
    }
    if (usedSlugs.has(custom)) throw new Error("その Slug は既に使われています。");
    return custom;
  }

  const normalized = title.normalize("NFKC").toLowerCase().normalize("NFC")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-").replace(/^-+|-+$/g, "");
  const base = Array.from(normalized).slice(0, 50).join("").replace(/-+$/, "") || "post-" + number;
  if (!reserved.test(base) && !usedSlugs.has(base)) return base;

  let slug = base + "-" + number;
  for (let suffix = 2; usedSlugs.has(slug); suffix++) {
    slug = base + "-" + number + "-" + suffix;
  }
  return slug;
}

function publicationDate(value, createdAt) {
  if (!value || value === "_No response_") {
    return new Date(createdAt).toISOString();
  }

  const match = /^([1-9]\d{3}-\d{2}-\d{2})(?: ([01]\d|2[0-3]):([0-5]\d))?$/.exec(value);
  if (!match) {
    throw new Error("投稿日時は日本時間の YYYY-MM-DD または YYYY-MM-DD HH:MM で入力してください。");
  }

  const [, day, hours = "00", minutes = "00"] = match;
  const time = day + "T" + hours + ":" + minutes + ":00";
  const calendarCheck = new Date(time + "Z");
  if (!Number.isFinite(calendarCheck.getTime()) || calendarCheck.toISOString().slice(0, 10) !== day) {
    throw new Error("投稿日時に存在しない日付が指定されています。");
  }

  return new Date(time + "+09:00").toISOString();
}
