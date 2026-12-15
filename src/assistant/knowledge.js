"use strict";

const fs = require("fs");
const path = require("path");

// knowledge.md marks phone-specific parts with [iphone] / [android] after a
// heading or at the start of a line, and gives each section a title for the
// owner in {…}. The AI gets the shared parts plus those of one phone only, which
// keeps the request within the size the AI services accept.
const SOURCE = fs.readFileSync(path.join(__dirname, "knowledge.md"), "utf8")
  .replace(/\r\n/g, "\n")
  .replace(/<!--[\s\S]*?-->\n?/g, "");
const PHONES = { iphone: "ios", android: "android" };
const HEADING = /^## (\d+)\. (.+?)(?: \[(iphone|android)\])?(?: \{(.+)\})?$/;
const LINE_PHONE = /^\[(iphone|android)\] /;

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

const { intro: INTRO, sections: SECTIONS } = parse(SOURCE);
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

// What the AI knows from the base, for the owner's Mini App.
const knowledgeTopics = () => SECTIONS.map(({ number, ownerTitle, phone }) => ({ number, title: ownerTitle, phone }));

module.exports = { KNOWLEDGE_SOURCE: SOURCE, SECTIONS, MISSING_SECTION, knowledgeFor, phoneFor, knowledgeTopics };
