"use strict";

// Runs the whole iPhone script (`template.js`) in Node, the way Scriptable runs
// it on a phone. The Scriptable APIs are replaced by small stand-ins that:
// - throw where the real app throws (unknown methods, a wrong value type);
// - record every text the widget shows, so "undefined" or "NaN" on screen is caught;
// - answer menus and alerts from a list of choices, so menus can be walked.
// The stand-ins are installed inside the vm context, so every object the script
// sees (Date, arrays, errors) belongs to the script's own realm.

const fs = require("fs");
const vm = require("vm");
const { TEMPLATE_PATH, CONFIG_MARKER, BUILD_MARKER, ORIGIN_MARKER, THEME_PACK_MARKER } = require("../../src/config");
const { loadThemePack } = require("../../src/schedule/themes");

// Installed into the vm context as source text: it must not use anything from
// this module's scope.
function installScriptable(g, opts) {
  const S = {
    now: opts.now,
    choices: opts.choices.slice(),
    texts: opts.texts.slice(),
    files: new Map(Object.entries(opts.files)),
    images: new Set(opts.images),
    issues: [],
    shown: [],
    prompts: [],
    frontier: null,
    widget: null,
    completed: false,
    requests: [],
    // iOS has already shown (and dropped) the ones whose time has come.
    notifications: opts.notifications.filter(item => !(item.at <= opts.now)).map(item => ({ ...item })),
    scheduled: 0
  };
  g.__scriptable = S;

  const typeName = value => {
    if (value === null) return "null";
    if (Array.isArray(value)) return "array";
    if (typeof value === "number" && Number.isNaN(value)) return "NaN";
    if (value && typeof value === "object" && value.constructor) return value.constructor.name;
    return typeof value;
  };
  const issue = message => {
    const stack = String(new Error().stack || "").split("\n")
      .find(line => /template\.js:\d+/.test(line) && !/installScriptable/.test(line));
    const at = stack ? (stack.match(/template\.js:(\d+)/) || [])[1] : "?";
    S.issues.push(`${message} (template.js:${at})`);
  };
  // The real app throws "Expected value of type X but got value of type Y".
  const expect = (value, Type, label, { nullable = false } = {}) => {
    if (value == null && nullable) return;
    if (!(value instanceof Type)) {
      throw new Error(`${label}: expected value of type ${Type.name} but got value of type ${typeName(value)}`);
    }
  };
  const expectNumber = (value, label) => {
    if (typeof value !== "number") {
      throw new Error(`${label}: expected value of type number but got value of type ${typeName(value)}`);
    }
    if (!Number.isFinite(value)) issue(`${label} is ${value}`);
  };
  const expectString = (value, label, { nullable = false } = {}) => {
    if (value == null && nullable) return;
    if (typeof value !== "string") {
      throw new Error(`${label}: expected value of type string but got value of type ${typeName(value)}`);
    }
  };
  // Text the person would read on the widget or in the menus.
  const show = (value, where) => {
    const text = String(value);
    S.shown.push(text);
    if (/\bundefined\b|\bNaN\b|\[object |\bnull\b|Invalid Date|\bInfinity\b/.test(text)) {
      issue(`${where} shows "${text.slice(0, 80)}"`);
    }
  };
  const typed = (target, name, check, initial) => {
    let value = initial;
    Object.defineProperty(target, name, {
      enumerable: true,
      get: () => value,
      set: next => { check(next, `${target.constructor.name}.${name}`); value = next; }
    });
  };
  const colorProp = (target, name) => typed(target, name, (v, l) => expect(v, Color, l, { nullable: true }), null);
  const fontProp = (target, name) => typed(target, name, (v, l) => expect(v, Font, l), null);
  const numberProp = (target, name, initial = 0) => typed(target, name, expectNumber, initial);
  const boolProp = (target, name, initial = false) => typed(target, name, (v, l) => {
    if (typeof v !== "boolean") throw new Error(`${l}: expected value of type boolean but got value of type ${typeName(v)}`);
  }, initial);

  class Size {
    constructor(width, height) {
      expectNumber(width, "Size.width");
      expectNumber(height, "Size.height");
      this.width = width;
      this.height = height;
    }
  }
  class Point {
    constructor(x, y) {
      expectNumber(x, "Point.x");
      expectNumber(y, "Point.y");
      this.x = x;
      this.y = y;
    }
  }
  class Rect {
    constructor(x, y, width, height) {
      [x, y, width, height].forEach((n, i) => expectNumber(n, `Rect.${["x", "y", "width", "height"][i]}`));
      Object.assign(this, { x, y, width, height });
    }
    get minX() { return this.x; }
    get minY() { return this.y; }
    get maxX() { return this.x + this.width; }
    get maxY() { return this.y + this.height; }
    get size() { return new Size(this.width, this.height); }
  }

  class Color {
    constructor(hex, alpha = 1) {
      expectString(hex, "Color hex");
      if (!/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) issue(`new Color("${hex}") is not a hex color`);
      if (typeof alpha !== "number" || !(alpha >= 0 && alpha <= 1)) issue(`new Color("${hex}", ${alpha}) has a bad alpha`);
      this.hex = hex.replace(/^#/, "");
      this.alpha = alpha;
    }
    static dynamic(light, dark) {
      expect(light, Color, "Color.dynamic light");
      expect(dark, Color, "Color.dynamic dark");
      return light;
    }
  }
  for (const name of ["black", "darkGray", "lightGray", "white", "gray", "red", "green", "blue", "cyan",
    "yellow", "magenta", "orange", "purple", "brown", "clear"]) {
    Color[name] = () => new Color("#000000", name === "clear" ? 0 : 1);
  }

  class Font {
    constructor(name, size) {
      expectString(name, "Font name");
      expectNumber(size, "Font size");
      if (!(size > 0)) issue(`font size ${size}`);
      this.name = name;
      this.size = size;
    }
  }
  for (const name of ["systemFont", "ultraLightSystemFont", "thinSystemFont", "lightSystemFont",
    "regularSystemFont", "mediumSystemFont", "semiboldSystemFont", "boldSystemFont", "heavySystemFont",
    "blackSystemFont", "italicSystemFont", "ultraLightMonospacedSystemFont", "thinMonospacedSystemFont",
    "lightMonospacedSystemFont", "regularMonospacedSystemFont", "mediumMonospacedSystemFont",
    "semiboldMonospacedSystemFont", "boldMonospacedSystemFont", "heavyMonospacedSystemFont",
    "blackMonospacedSystemFont", "ultraLightRoundedSystemFont", "thinRoundedSystemFont",
    "lightRoundedSystemFont", "regularRoundedSystemFont", "mediumRoundedSystemFont",
    "semiboldRoundedSystemFont", "boldRoundedSystemFont", "heavyRoundedSystemFont", "blackRoundedSystemFont"]) {
    Font[name] = size => new Font(name, size);
  }

  class Image {
    constructor(width = 100, height = 100) {
      this.size = new Size(width, height);
    }
    static fromFile(path) { return S.images.has(path) ? new Image() : null; }
    static fromData() { return new Image(); }
  }

  class Data {
    constructor(text) { this.text = text; }
    static fromString(text) { return new Data(String(text)); }
    static fromBase64String(text) { return new Data(String(text)); }
    toRawString() { return this.text; }
    toBase64String() { return this.text; }
    // One "byte" per character: enough to check size limits.
    getBytes() { return Array.from({ length: String(this.text).length }, () => 0); }
  }

  class LinearGradient {
    constructor() {
      this.colors = [];
      this.locations = [];
      this.startPoint = new Point(0, 0);
      this.endPoint = new Point(0, 1);
    }
  }

  class Path {
    move(point) { expect(point, Point, "Path.move"); }
    addLine(point) { expect(point, Point, "Path.addLine"); }
    addLines(points) { points.forEach(point => expect(point, Point, "Path.addLines")); }
    addCurve(point, c1, c2) { [point, c1, c2].forEach(p => expect(p, Point, "Path.addCurve")); }
    addQuadCurve(point, control) { [point, control].forEach(p => expect(p, Point, "Path.addQuadCurve")); }
    addRect(rect) { expect(rect, Rect, "Path.addRect"); }
    addRects(rects) { rects.forEach(rect => expect(rect, Rect, "Path.addRects")); }
    addEllipse(rect) { expect(rect, Rect, "Path.addEllipse"); }
    addRoundedRect(rect, w, h) {
      expect(rect, Rect, "Path.addRoundedRect");
      expectNumber(w, "Path.addRoundedRect cornerWidth");
      expectNumber(h, "Path.addRoundedRect cornerHeight");
    }
    closeSubpath() {}
  }

  class DrawContext {
    constructor() {
      typed(this, "size", (v, l) => expect(v, Size, l), new Size(200, 200));
      boolProp(this, "opaque", true);
      boolProp(this, "respectScreenScale", false);
    }
    getImage() { return new Image(this.size.width, this.size.height); }
    drawImageInRect(image, rect) { expect(image, Image, "drawImageInRect image"); expect(rect, Rect, "drawImageInRect rect"); }
    drawImageAtPoint(image, point) { expect(image, Image, "drawImageAtPoint image"); expect(point, Point, "drawImageAtPoint point"); }
    setFillColor(color) { expect(color, Color, "setFillColor"); }
    setStrokeColor(color) { expect(color, Color, "setStrokeColor"); }
    setLineWidth(width) { expectNumber(width, "setLineWidth"); }
    fill(rect) { expect(rect, Rect, "fill"); }
    fillRect(rect) { expect(rect, Rect, "fillRect"); }
    fillEllipse(rect) { expect(rect, Rect, "fillEllipse"); }
    stroke(rect) { expect(rect, Rect, "stroke"); }
    strokeRect(rect) { expect(rect, Rect, "strokeRect"); }
    strokeEllipse(rect) { expect(rect, Rect, "strokeEllipse"); }
    addPath(path) { expect(path, Path, "addPath"); }
    fillPath() {}
    strokePath() {}
    drawText(text, point) { expectString(text, "drawText"); expect(point, Point, "drawText point"); show(text, "drawText"); }
    drawTextInRect(text, rect) { expectString(text, "drawTextInRect"); expect(rect, Rect, "drawTextInRect rect"); show(text, "drawTextInRect"); }
    setFont(font) { expect(font, Font, "setFont"); }
    setTextColor(color) { expect(color, Color, "setTextColor"); }
    setTextAlignedLeft() {}
    setTextAlignedCenter() {}
    setTextAlignedRight() {}
  }

  class SFSymbol {
    constructor(name) {
      this.name = name;
      this.image = new Image(24, 24);
    }
    static named(name) {
      expectString(name, "SFSymbol.named");
      return new SFSymbol(name);
    }
    applyFont(font) { expect(font, Font, "SFSymbol.applyFont"); }
    applyUltraLightWeight() {}
    applyThinWeight() {}
    applyLightWeight() {}
    applyRegularWeight() {}
    applyMediumWeight() {}
    applySemiboldWeight() {}
    applyBoldWeight() {}
    applyHeavyWeight() {}
    applyBlackWeight() {}
  }

  class WidgetSpacer {
    constructor(length) { this.length = length; }
  }

  class WidgetText {
    constructor(text) {
      typed(this, "text", (v, l) => expectString(v, l), text);
      fontProp(this, "font");
      colorProp(this, "textColor");
      numberProp(this, "textOpacity", 1);
      numberProp(this, "lineLimit", 0);
      numberProp(this, "minimumScaleFactor", 1);
      colorProp(this, "shadowColor");
      numberProp(this, "shadowRadius", 0);
      typed(this, "url", (v, l) => expectString(v, l, { nullable: true }), null);
    }
    leftAlignText() {}
    centerAlignText() {}
    rightAlignText() {}
  }

  class WidgetDate extends WidgetText {
    constructor(date) {
      super("");
      this.date = date;
    }
    applyTimeStyle() {}
    applyDateStyle() {}
    applyRelativeStyle() {}
    applyOffsetStyle() {}
    applyTimerStyle() {}
  }

  class WidgetImage {
    constructor(image) {
      typed(this, "image", (v, l) => expect(v, Image, l), image);
      boolProp(this, "resizable", true);
      typed(this, "imageSize", (v, l) => expect(v, Size, l, { nullable: true }), null);
      numberProp(this, "imageOpacity", 1);
      numberProp(this, "cornerRadius", 0);
      numberProp(this, "borderWidth", 0);
      colorProp(this, "borderColor");
      colorProp(this, "tintColor");
      boolProp(this, "containerRelativeShape", false);
      typed(this, "url", (v, l) => expectString(v, l, { nullable: true }), null);
    }
    leftAlignImage() {}
    centerAlignImage() {}
    rightAlignImage() {}
    applyFittingContentMode() {}
    applyFillingContentMode() {}
  }

  // Shared by ListWidget and WidgetStack.
  class Container {
    constructor() {
      this.children = [];
      colorProp(this, "backgroundColor");
      typed(this, "backgroundImage", (v, l) => expect(v, Image, l, { nullable: true }), null);
      typed(this, "backgroundGradient", (v, l) => expect(v, LinearGradient, l, { nullable: true }), null);
      numberProp(this, "spacing", 0);
      typed(this, "url", (v, l) => expectString(v, l, { nullable: true }), null);
    }
    addText(text) {
      expectString(text, `${this.constructor.name}.addText`);
      show(text, "addText");
      const item = new WidgetText(text);
      this.children.push(item);
      return item;
    }
    addDate(date) {
      if (!(date instanceof Date)) throw new Error(`addDate: expected value of type Date but got value of type ${typeName(date)}`);
      if (Number.isNaN(date.getTime())) issue("addDate got an invalid date");
      const item = new WidgetDate(date);
      this.children.push(item);
      return item;
    }
    addImage(image) {
      expect(image, Image, `${this.constructor.name}.addImage`);
      const item = new WidgetImage(image);
      this.children.push(item);
      return item;
    }
    addSpacer(length) {
      if (length !== undefined && length !== null) {
        expectNumber(length, "addSpacer");
        if (length < 0) issue(`addSpacer(${length})`);
      }
      const item = new WidgetSpacer(length);
      this.children.push(item);
      return item;
    }
    addStack() {
      const item = new WidgetStack();
      this.children.push(item);
      return item;
    }
    setPadding(top, leading, bottom, trailing) {
      [top, leading, bottom, trailing].forEach(n => expectNumber(n, "setPadding"));
    }
    useDefaultPadding() {}
  }

  class WidgetStack extends Container {
    constructor() {
      super();
      typed(this, "size", (v, l) => expect(v, Size, l), new Size(0, 0));
      numberProp(this, "cornerRadius", 0);
      numberProp(this, "borderWidth", 0);
      colorProp(this, "borderColor");
    }
    layoutHorizontally() {}
    layoutVertically() {}
    topAlignContent() {}
    centerAlignContent() {}
    bottomAlignContent() {}
  }

  class ListWidget extends Container {
    constructor() {
      super();
      typed(this, "refreshAfterDate", (v, l) => {
        if (!(v instanceof Date) || Number.isNaN(v.getTime())) issue(`${l} is not a valid date`);
      }, null);
      boolProp(this, "addAccessoryWidgetBackground", false);
    }
    async presentSmall() {}
    async presentMedium() {}
    async presentLarge() {}
    async presentExtraLarge() {}
    async presentAccessoryInline() {}
    async presentAccessoryCircular() {}
    async presentAccessoryRectangular() {}
  }

  // The next scripted choice, or null when the list is used up. The first prompt
  // that finds the list empty is the place where a walk of the menus can branch.
  function nextChoice(kind, options, title, rows = []) {
    S.prompts.push({ kind, options, title, rows });
    // A menu that keeps asking even after "cancel" would trap the person.
    if (S.prompts.length > opts.maxPrompts) throw new Error(`more than ${opts.maxPrompts} menus and alerts in one run: "${title}"`);
    if (S.choices.length) return S.choices.shift();
    if (!S.frontier) S.frontier = { kind, options, title, rows };
    return null;
  }

  class Alert {
    constructor() {
      this.title = "";
      this.message = "";
      this.actions = [];
      this.fields = [];
      this.hasCancel = false;
    }
    addAction(title) { expectString(title, "Alert.addAction"); show(title, "Alert action"); this.actions.push(title); }
    addDestructiveAction(title) { expectString(title, "Alert.addDestructiveAction"); show(title, "Alert action"); this.actions.push(title); }
    addCancelAction(title) { expectString(title, "Alert.addCancelAction"); show(title, "Alert action"); this.hasCancel = true; }
    addTextField(placeholder = "", text = "") {
      expectString(placeholder, "addTextField placeholder", { nullable: true });
      expectString(text, "addTextField text", { nullable: true });
      const field = { placeholder, text: text || "", setDecimalPadKeyboard() {}, setNumberPadKeyboard() {},
        setPhonePadKeyboard() {}, setURLKeyboard() {}, setEmailAddressKeyboard() {}, setDefaultKeyboard() {},
        leftAlignText() {}, centerAlignText() {}, rightAlignText() {} };
      this.fields.push(field);
      return field;
    }
    addSecureTextField(placeholder, text) { return this.addTextField(placeholder, text); }
    textFieldValue(index) {
      expectNumber(index, "textFieldValue");
      if (!this.fields[index]) throw new Error(`textFieldValue(${index}): no such text field`);
      return this.fields[index].text;
    }
    async presentAlert() { return this.answer(); }
    async presentSheet() { return this.answer(); }
    async present() { return this.answer(); }
    answer() {
      if (this.title) show(this.title, "Alert title");
      if (this.message) show(this.message, "Alert message");
      const options = [...(this.hasCancel ? [-1] : []), ...this.actions.map((_, index) => index)];
      const choice = nextChoice("alert", options, this.title);
      for (const field of this.fields) if (S.texts.length) field.text = S.texts.shift();
      if (choice === null) return this.hasCancel ? -1 : 0;
      if (choice === -1 && !this.hasCancel) return 0;
      return Math.min(choice, this.actions.length - 1);
    }
  }

  class UITableCell {
    constructor(kind, title, subtitle) {
      this.kind = kind;
      this.title = title;
      this.subtitle = subtitle;
      fontProp(this, "titleFont");
      colorProp(this, "titleColor");
      fontProp(this, "subtitleFont");
      colorProp(this, "subtitleColor");
      numberProp(this, "widthWeight", 1);
      this.onTap = null;
      this.dismissOnTap = false;
    }
    static text(title, subtitle) { return new UITableCell("text", title, subtitle); }
    static button(title) { return new UITableCell("button", title); }
    static image(image) { return new UITableCell("image", image); }
    static imageAtURL(url) { return new UITableCell("imageAtURL", url); }
    leftAligned() {}
    centerAligned() {}
    rightAligned() {}
  }

  class UITableRow {
    constructor() {
      this.cells = [];
      numberProp(this, "height", 44);
      numberProp(this, "cellSpacing", 0);
      colorProp(this, "backgroundColor");
      boolProp(this, "isHeader", false);
      boolProp(this, "dismissOnSelect", true);
      this.onSelect = null;
    }
    addCell(cell) { expect(cell, UITableCell, "addCell"); this.cells.push(cell); }
    addText(title, subtitle) {
      expectString(title, "UITableRow.addText title", { nullable: true });
      expectString(subtitle, "UITableRow.addText subtitle", { nullable: true });
      if (title != null) show(title, "menu row");
      if (subtitle != null) show(subtitle, "menu row");
      const cell = UITableCell.text(title, subtitle);
      this.cells.push(cell);
      return cell;
    }
    addButton(title) {
      expectString(title, "UITableRow.addButton");
      show(title, "menu button");
      const cell = UITableCell.button(title);
      this.cells.push(cell);
      return cell;
    }
    addImage(image) { expect(image, Image, "UITableRow.addImage"); const cell = UITableCell.image(image); this.cells.push(cell); return cell; }
    addImageAtURL(url) { const cell = UITableCell.imageAtURL(url); this.cells.push(cell); return cell; }
  }

  class UITable {
    constructor() {
      this.rows = [];
      boolProp(this, "showSeparators", false);
    }
    addRow(row) { expect(row, UITableRow, "UITable.addRow"); this.rows.push(row); }
    removeRow(row) { this.rows = this.rows.filter(item => item !== row); }
    removeAllRows() { this.rows = []; }
    reload() {}
    async present() {
      for (;;) {
        const title = this.rows.map(row => (row.cells[0] && row.cells[0].title) || "").filter(Boolean).slice(0, 2).join(" | ");
        const options = this.rows.map((row, index) =>
          (typeof row.onSelect === "function" || row.cells.some(cell => typeof cell.onTap === "function")) ? index : -1)
          .filter(index => index >= 0);
        const rows = this.rows.map(row => row.cells.map(cell => (typeof cell.title === "string" ? cell.title : "")).join(" ").trim());
        const pick = nextChoice("table", options, title, rows);
        if (pick === null || pick < 0 || pick >= this.rows.length) return;
        const row = this.rows[pick];
        if (typeof row.onSelect === "function") {
          await row.onSelect(pick);
          if (row.dismissOnSelect !== false) return;
        } else {
          const cell = row.cells.find(item => typeof item.onTap === "function");
          if (!cell) continue;
          await cell.onTap();
          if (cell.dismissOnTap) return;
        }
      }
    }
  }

  // Choice -1 cancels (the real picker rejects), 0 keeps the initial date,
  // 1 is the next day and 2 is three days earlier.
  class DatePicker {
    constructor() {
      typed(this, "initialDate", (v, l) => {
        if (!(v instanceof Date) || Number.isNaN(v.getTime())) throw new Error(`${l}: expected a valid Date but got ${typeName(v)}`);
      }, new Date(S.now));
      this.minimumDate = null;
      this.maximumDate = null;
      this.minuteInterval = 1;
      this.countdownDuration = 0;
    }
    async pick(kind) {
      const choice = nextChoice(kind, [-1, 0, 1, 2], kind);
      if (choice === null || choice === -1) throw new Error("The operation was cancelled");
      const base = new Date(this.initialDate.getTime());
      if (choice === 1) base.setDate(base.getDate() + 1);
      if (choice === 2) base.setDate(base.getDate() - 3);
      return base;
    }
    pickDate() { return this.pick("date"); }
    pickTime() { return this.pick("time"); }
    pickDateAndTime() { return this.pick("dateAndTime"); }
    async pickCountdownDuration() { return 60; }
  }

  class FileManager {
    static local() { return new FileManager(); }
    static iCloud() { return new FileManager(); }
    documentsDirectory() { return "/docs"; }
    libraryDirectory() { return "/lib"; }
    temporaryDirectory() { return "/tmp"; }
    cacheDirectory() { return "/cache"; }
    joinPath(a, b) { return `${String(a).replace(/\/$/, "")}/${b}`; }
    fileExists(path) { return S.files.has(path) || S.images.has(path); }
    isDirectory() { return false; }
    createDirectory() {}
    readString(path) { return S.files.has(path) ? S.files.get(path) : null; }
    writeString(path, text) { expectString(text, "writeString"); S.files.set(path, text); }
    readImage(path) { return S.images.has(path) ? new Image(1200, 2600) : null; }
    writeImage(path, image) { expect(image, Image, "writeImage"); S.images.add(path); }
    // Binary files (downloaded pictures) are kept as images: readImage gives them back.
    write(path, data) { expect(data, Data, "write"); S.images.add(path); }
    remove(path) { S.files.delete(path); S.images.delete(path); }
    listContents() { return [...S.files.keys(), ...S.images].map(path => path.split("/").pop()); }
    fileName(path) { return String(path).split("/").pop(); }
    isFileStoredIniCloud() { return false; }
    async downloadFileFromiCloud() {}
    modificationDate() { return new Date(S.now); }
    creationDate() { return new Date(S.now); }
  }

  g.Size = Size;
  g.Point = Point;
  g.Rect = Rect;
  g.Color = Color;
  g.Font = Font;
  g.Image = Image;
  g.Data = Data;
  g.LinearGradient = LinearGradient;
  g.Path = Path;
  g.DrawContext = DrawContext;
  g.SFSymbol = SFSymbol;
  g.ListWidget = ListWidget;
  g.WidgetStack = WidgetStack;
  g.Alert = Alert;
  g.UITable = UITable;
  g.UITableRow = UITableRow;
  g.UITableCell = UITableCell;
  g.FileManager = FileManager;
  // Network answers by URL: { body, status } or { error: true }. Any other URL times out.
  class Request {
    constructor(url) {
      expectString(url, "new Request");
      this.url = url;
      this.method = "GET";
      this.headers = {};
      this.timeoutInterval = 60;
      this.response = null;
    }
    async loadString() {
      S.requests.push(this.url);
      const answer = opts.network[this.url];
      if (!answer || answer.error) throw new Error("The request timed out.");
      this.response = { url: this.url, statusCode: answer.status || 200, headers: {} };
      return answer.body;
    }
    async loadJSON() {
      return JSON.parse(await this.loadString());
    }
    // A binary answer: { bytes: n } gives Data of n bytes.
    async load() {
      S.requests.push(this.url);
      const answer = opts.network[this.url];
      if (!answer || answer.error) throw new Error("The request timed out.");
      this.response = { url: this.url, statusCode: answer.status || 200, headers: {} };
      return new Data("x".repeat(answer.bytes || String(answer.body || "").length));
    }
  }
  g.Request = Request;
  // Local notifications. `opts.notifications` are already waiting on the phone,
  // some of them from other scripts; `at` is the trigger time in milliseconds.
  class Notification {
    constructor() {
      this.identifier = null;
      this.title = "";
      this.subtitle = "";
      this.body = "";
      this.threadIdentifier = null;
      this.sound = null;
      this.userInfo = {};
      this.at = null;
    }
    setTriggerDate(date) {
      if (!date || typeof date.getTime !== "function" || !Number.isFinite(date.getTime())) {
        S.issues.push(`Notification.setTriggerDate got ${typeName(date)}`);
        return;
      }
      this.at = date.getTime();
    }
    async schedule() {
      if (opts.notificationsBroken) throw new Error("Notifications are not available.");
      expectString(this.identifier, "Notification.identifier");
      expectString(this.title, "Notification.title");
      expectString(this.body, "Notification.body");
      if (this.at === null) S.issues.push(`Notification ${this.identifier} has no trigger date`);
      else if (this.at <= S.now) S.issues.push(`Notification ${this.identifier} is in the past`);
      S.scheduled++;
      S.notifications = S.notifications.filter(item => item.identifier !== this.identifier);
      S.notifications.push({
        identifier: this.identifier, title: this.title, body: this.body,
        threadIdentifier: this.threadIdentifier, sound: this.sound, at: this.at
      });
    }
    static async allPending() {
      if (opts.notificationsBroken) throw new Error("Notifications are not available.");
      return S.notifications.map(item => Object.assign(new Notification(), item));
    }
    static async removePending(identifiers) {
      if (!Array.isArray(identifiers)) S.issues.push(`Notification.removePending got ${typeName(identifiers)}`);
      const gone = new Set(identifiers);
      S.notifications = S.notifications.filter(item => !gone.has(item.identifier));
    }
    static async removeAllPending() {
      S.issues.push("Notification.removeAllPending also removes the notifications of other scripts");
      S.notifications = [];
    }
  }
  g.Notification = Notification;
  g.module = { filename: "/docs/StudentPlanner.js", exports: {} };
  g.DatePicker = DatePicker;
  g.Device = {
    batteryLevel: () => opts.battery,
    isCharging: () => false,
    isUsingDarkAppearance: () => opts.dark,
    screenSize: () => new Size(393, 852),
    screenResolution: () => new Size(1179, 2556),
    screenScale: () => 3,
    locale: () => "uk_UA",
    language: () => "uk",
    preferredLanguages: () => ["uk-UA"],
    model: () => "iPhone",
    systemName: () => "iOS",
    systemVersion: () => "18.0",
    isPhone: () => true,
    isPad: () => false
  };
  g.config = {
    runsInWidget: opts.runsInWidget,
    runsInApp: !opts.runsInWidget,
    runsInAccessoryWidget: opts.runsInWidget && /^accessory/.test(opts.family || ""),
    runsInActionExtension: false,
    runsWithSiri: false,
    runsInNotification: false,
    runsFromHomeScreen: false,
    widgetFamily: opts.runsInWidget ? opts.family : null
  };
  g.args = {
    widgetParameter: null,
    queryParameters: opts.query,
    plainTexts: [],
    urls: [],
    fileURLs: [],
    images: [],
    notification: null,
    shortcutParameter: null
  };
  g.Script = {
    name: () => "StudentPlanner",
    setWidget: widget => { expect(widget, ListWidget, "Script.setWidget"); S.widget = widget; },
    complete: () => { S.completed = true; },
    setShortcutOutput: () => {}
  };
  g.App = { close: () => {} };
  g.URLScheme = {
    forRunningScript: () => "scriptable:///run/StudentPlanner",
    forOpeningScript: () => "scriptable:///open/StudentPlanner"
  };
  g.Pasteboard = {
    value: "",
    copyString(text) { expectString(text, "Pasteboard.copyString"); this.value = text; },
    pasteString() { return opts.clipboard; },
    copy(text) { this.value = String(text); },
    paste() { return opts.clipboard; }
  };
  // Choice -1 closes the picker (the real one rejects), N picks the N-th document.
  const pickDocument = async () => {
    const choice = nextChoice("file", [-1, ...opts.documents.map((_, index) => index)], "DocumentPicker");
    if (choice === null || choice === -1 || !opts.documents[choice]) throw new Error("The operation was cancelled");
    return opts.documents[choice];
  };
  g.DocumentPicker = {
    exportString: async (text, name) => {
      expectString(text, "DocumentPicker.exportString");
      S.files.set(`/docs/${name || "export.txt"}`, text);
      return [`/docs/${name || "export.txt"}`];
    },
    open: async () => [await pickDocument()],
    openFile: pickDocument
  };
  g.Photos = {
    fromLibrary: async () => new Image(1200, 2600),
    fromCamera: async () => new Image(1200, 2600),
    latestPhoto: async () => new Image(1200, 2600)
  };
  g.Safari = { openInApp: async () => {}, open: () => {} };

  // A fixed clock: `new Date()` and `Date.now()` return the scenario's time.
  const RealDate = Date;
  class ScenarioDate extends RealDate {
    constructor(...dateArgs) {
      if (dateArgs.length) super(...dateArgs);
      else super(S.now);
    }
    static now() { return S.now; }
  }
  g.Date = ScenarioDate;
}

let compiled = null;

function compile(code) {
  return new vm.Script(`(async () => {${code}\n})()`, { filename: "template.js" });
}

// The script runs inside an async function, as in Scriptable, which allows the
// top-level `await main()`. The wrapper starts on the first line so the line
// numbers in errors match template.js.
function compiledTemplate() {
  if (compiled) return compiled;
  const template = fs.readFileSync(TEMPLATE_PATH, "utf8");
  if (!CONFIG_MARKER.test(template)) throw new Error("template.js is missing the config marker");
  const code = template
    .replace(CONFIG_MARKER, () => "JSON.parse(globalThis.__PRESET_JSON__)")
    .replace(BUILD_MARKER, () => "globalThis.__SCRIPT_BUILD__")
    .replace(ORIGIN_MARKER, () => "globalThis.__UPDATE_ORIGIN__")
    .replace(THEME_PACK_MARKER, () => "(globalThis.__THEME_PACK_JSON__ ? JSON.parse(globalThis.__THEME_PACK_JSON__) : null)");
  compiled = compile(code);
  return compiled;
}

const LIB = "/lib";

// Runs the script once. `preset` is the config the bot embeds (or null for an
// empty script); `files` holds saved files by name in the Scriptable library.
async function runScript({
  preset = null,
  now = new Date(2026, 11, 15, 10, 0).getTime(),
  family = "large",
  runsInWidget = true,
  choices = [],
  texts = [],
  files = {},
  images = [],
  query = {},
  dark = false,
  battery = 0.8,
  clipboard = "",
  documents = {},
  maxPrompts = 400,
  network = {},
  build = "dev",
  origin = "",
  code = null,
  notifications = [],
  notificationsBroken = false,
  // false runs the script as a dev build without the catalog styles.
  themePack = true
} = {}) {
  // `code` runs a script as the phone saved it (markers already filled in).
  const context = vm.createContext({
    __PRESET_JSON__: JSON.stringify(preset),
    __SCRIPT_BUILD__: build,
    __UPDATE_ORIGIN__: origin,
    __THEME_PACK_JSON__: themePack ? loadThemePack().json : ""
  });
  const opts = {
    now: typeof now === "number" ? now : now.getTime(),
    family, runsInWidget, choices, texts, query, dark, battery, clipboard, maxPrompts, network,
    notifications, notificationsBroken,
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [`${LIB}/${name}`, text])),
    images: images.map(name => `${LIB}/${name}`),
    documents: Object.keys(documents).map(name => `/docs/${name}`)
  };
  for (const [name, text] of Object.entries(documents)) opts.files[`/docs/${name}`] = text;
  vm.runInContext(`(${installScriptable.toString()})(globalThis, ${JSON.stringify(opts)});`, context);
  const state = context.__scriptable;
  let error = null;
  try {
    await (code === null ? compiledTemplate() : compile(code)).runInContext(context);
  } catch (e) {
    error = e;
  }
  return {
    error,
    widget: state.widget,
    completed: state.completed,
    issues: [...state.issues],
    shown: [...state.shown],
    prompts: [...state.prompts],
    frontier: state.frontier,
    requests: [...state.requests],
    // Spread first: an array made by the script's own map() would carry its realm.
    notifications: [...state.notifications].map(item => ({ ...item })).sort((a, b) => a.at - b.at),
    scheduled: state.scheduled,
    files: Object.fromEntries([...state.files].filter(([path]) => path.startsWith(`${LIB}/`))
      .map(([path, text]) => [path.replace(`${LIB}/`, ""), text])),
    documents: Object.fromEntries([...state.files].filter(([path]) => path.startsWith("/docs/"))
      .map(([path, text]) => [path.replace("/docs/", ""), text])),
    // Saved pictures, by path inside the library.
    images: [...state.images].filter(path => path.startsWith(`${LIB}/`)).map(path => path.replace(`${LIB}/`, ""))
  };
}

// Taps through the menus by the visible row texts, e.g. ["Дані", "Відкрити файл"],
// and returns the choices that reach the last one.
async function choicesFor(options, rowTexts) {
  const choices = [];
  for (const text of rowTexts) {
    const result = await runScript({ ...options, choices });
    const menu = result.frontier;
    if (!menu || menu.kind !== "table") throw new Error(`no menu to find "${text}" in: ${result.error || "the script ended"}`);
    const index = menu.rows.findIndex(row => row.includes(text));
    if (index === -1) throw new Error(`"${text}" is not in the menu: ${menu.rows.join(" | ")}`);
    choices.push(index);
  }
  return choices;
}

module.exports = { runScript, choicesFor };
