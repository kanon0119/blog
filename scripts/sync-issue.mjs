import { randomBytes } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const issue = JSON.parse(await readFile(process.argv[2], "utf8"));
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
if (!Number.isSafeInteger(issue.number) || issue.number < 1) {
  throw new Error("Invalid Issue number.");
}

const section = kind === "Tweet" ? "tweets" : "posts";
const [tagField, dateField = ""] = section === "posts"
  ? formFields.split(/^### 投稿日時[ \t]*\n/m, 2)
  : [formFields];
const date = publicationDate(dateField.trim(), issue.created_at);
const tags = tagField.trim() === "_No response_" ? [] :
  [...new Set(tagField.split(/[,、，]/).map(tag => tag.trim()).filter(Boolean))];
const usedSlugs = new Set();
let existing;

for (const name of ["tweets", "posts"]) {
  const directory = join("content", name);
  for (const file of await readdir(directory, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".md") || file.name === "_index.md") continue;
    const slug = file.name.slice(0, -3);
    usedSlugs.add(slug.toLowerCase());
    const path = join(directory, file.name);
    const source = await readFile(path, "utf8");
    const frontMatter = source.split("\n", 1)[0];
    if (!frontMatter.startsWith("{") || !frontMatter.endsWith("}")) continue;
    const { params } = JSON.parse(frontMatter);
    if (params?.issue_number !== issue.number) continue;
    if (existing) throw new Error("Multiple articles refer to this Issue.");
    existing = { section: name, slug, source };
  }
}

if (existing && existing.section !== section) {
  throw new Error("Changing the article type of an existing Issue is unsupported.");
}

let slug = existing?.slug;
if (!slug && section === "tweets") {
  do {
    slug = randomBytes(8).toString("hex");
  } while (usedSlugs.has(slug));
} else if (!slug) {
  slug = "post-" + issue.number;
  if (usedSlugs.has(slug)) throw new Error("The post slug is already in use.");
}

const title = section === "tweets" ? slug + ".md" : issue.title.trim();
if (!title) throw new Error("The post title is required.");

const metadata = {
  title,
  slug,
  date,
  tags,
  params: { issue_number: issue.number },
};
const source = JSON.stringify(metadata) + "\n\n" + markdown + "\n";
if (source !== existing?.source) {
  await writeFile(join("content", section, slug + ".md"), source, "utf8");
}
console.log("article");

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

  const instant = new Date(time + "+09:00");
  if (instant.getTime() > Date.now()) {
    throw new Error("投稿日時には現在より前の日時を指定してください。");
  }
  return instant.toISOString();
}
