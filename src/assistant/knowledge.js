"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// knowledge.md marks phone-specific parts with [iphone] / [android] after a
// heading or at the start of a line, and gives each section a title for the
// owner in {…}. The AI gets the shared parts plus those of one phone only, which
// keeps the request within the size the AI services accept.
const read = name => fs.readFileSync(path.join(__dirname, name), "utf8")
  .replace(/\r\n/g, "\n")
  .replace(/<!--[\s\S]*?-->\n?/g, "");
const SOURCE = read("knowledge.md");
// Ready answers: only the ones that fit a question are sent with it.
const TEMPLATES_SOURCE = read("templates.md");
const PHONES = { iphone: "ios", android: "android" };
const HEADING = /^## (\d+)\. (.+?)(?: \[(iphone|android)\])?(?: \{(.+)\})?$/;
const LINE_PHONE = /^\[(iphone|android)\] /;
const TEMPLATE_HEADING = /^## (.+?)(?: \[(iphone|android)\])?$/;
const KEYS = "keys: ";

// Words that name a phone in a question, in the languages of the bot.
const PHONE_WORDS = {
  ios: /iphone|айфон|ipad|айпад|\bios\b|scriptable|скриптабл/i,
  android: /android|андро[иії]д|\bapk\b|samsung|самсунг|galaxy|xiaomi|сяоми|сяомі|ксиаоми|ксяоми|ксяомі|redmi|редми|редмі|\bpoco\b|huawei|хуавей|хуавэй|honor|хонор|oppo|оппо|realme|реалми|реалмі|vivo|виво|віво|oneplus|pixel|motorola|моторол|nokia|tecno|infinix/i
};

function parse(source) {
  const [intro, ...chunks] = source.split(/^(?=## \d+\. )/m);
  const sections = chunks.map(chunk => {
    const [heading, ...lines] = chunk.split("\n");
    const match = heading.match(HEADING);
    if (!match) throw new Error(`Malformed knowledge heading: ${heading}`);
    const [, number, title, phone, ownerTitle] = match;
    return { number: Number(number), title, phone: PHONES[phone] || null, ownerTitle: ownerTitle || title, lines };
  });
  return { intro, sections };
}

function parseTemplates(source) {
  return source.split(/^(?=## )/m).slice(1).map(chunk => {
    const [heading, keys = "", ...lines] = chunk.trim().split("\n");
    const match = heading.match(TEMPLATE_HEADING);
    if (!match || !keys.startsWith(KEYS)) throw new Error(`Malformed ready answer: ${heading}`);
    return { topic: match[1], phone: PHONES[match[2]] || null, keys: keys.slice(KEYS.length), text: lines.join("\n").trim() };
  });
}

const { intro: INTRO, sections: SECTIONS } = parse(SOURCE);
const TEMPLATES = parseTemplates(TEMPLATES_SOURCE);
// Changes whenever the base or the ready answers change, so that questions the
// AI could not answer before can be asked again after an update.
const KNOWLEDGE_VERSION = crypto.createHash("sha256").update(SOURCE).update(TEMPLATES_SOURCE).digest("hex").slice(0, 12);
const MISSING_SECTION = SECTIONS.find(section => section.title === "What does NOT exist").number;

const linesFor = (lines, phone) => lines
  .filter(line => {
    const marked = line.match(LINE_PHONE);
    return !marked || PHONES[marked[1]] === phone;
  })
  .map(line => line.replace(LINE_PHONE, ""));

// The base for one phone ("ios" or "android") and the numbers of its sections.
function knowledgeFor(phone) {
  const sections = SECTIONS.filter(section => !section.phone || section.phone === phone);
  const text = INTRO + sections
    .map(section => [`## ${section.number}. ${section.title}`, ...linesFor(section.lines, phone)].join("\n"))
    .join("");
  return { text, numbers: new Set(sections.map(section => section.number)) };
}

// The phone the question is about: the one it names, otherwise the chosen one.
function phoneFor(question, platform) {
  const ios = PHONE_WORDS.ios.test(question);
  const android = PHONE_WORDS.android.test(question);
  if (ios !== android) return ios ? "ios" : "android";
  return platform === "android" ? "android" : "ios";
}

const templatesFor = phone => TEMPLATES.filter(template => !template.phone || template.phone === phone);

// What the AI knows, for the owner's Mini App.
const knowledgeTopics = () => SECTIONS.map(({ number, ownerTitle, phone }) => ({ number, title: ownerTitle, phone }));
const templateTopics = () => TEMPLATES.map(({ topic, phone }) => ({ title: topic, phone }));

module.exports = {
  KNOWLEDGE_SOURCE: SOURCE,
  KNOWLEDGE_VERSION,
  SECTIONS,
  TEMPLATES,
  MISSING_SECTION,
  knowledgeFor,
  templatesFor,
  phoneFor,
  knowledgeTopics,
  templateTopics
};
