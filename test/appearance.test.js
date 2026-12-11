"use strict";

// Tests for the Mini App appearance settings model (public/js/appearance-core.js).
const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const core = require("../public/js/appearance-core.js");

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: key => (Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    removeItem: key => { delete data[key]; }
  };
}

function fakeDocument() {
  const props = {};
  return {
    documentElement: {
      dataset: {},
      style: {
        props,
        setProperty: (name, value) => { props[name] = value; },
        removeProperty: name => { delete props[name]; }
      }
    }
  };
}

describe("appearance normalize", () => {
  it("returns defaults for missing or non-object input", () => {
    for (const input of [null, undefined, "x", 42, []]) {
      assert.deepEqual(core.normalize(input), { ...core.DEFAULTS });
    }
  });

  it("keeps valid values and replaces unknown ones with defaults", () => {
    const result = core.normalize({
      accent: "orange", theme: "neon", cardStyle: "shadow", radius: 22,
      density: "compact", textSize: "huge", showHints: false, animations: "no"
    });
    assert.equal(result.accent, "orange");
    assert.equal(result.theme, "auto");
    assert.equal(result.cardStyle, "shadow");
    assert.equal(result.radius, "22");
    assert.equal(result.density, "compact");
    assert.equal(result.textSize, "normal");
    assert.equal(result.showHints, false);
    assert.equal(result.animations, true);
  });

  it("drops keys that are not part of the model", () => {
    const result = core.normalize({ accent: "red", __proto__: { evil: 1 }, extra: "x" });
    assert.deepEqual(Object.keys(result).sort(), Object.keys(core.DEFAULTS).sort());
  });
});

describe("appearance persistence", () => {
  it("round-trips through storage", () => {
    const storage = memoryStorage();
    core.save(storage, { accent: "teal", density: "spacious", showLessonTimes: false });
    const loaded = core.load(storage);
    assert.equal(loaded.accent, "teal");
    assert.equal(loaded.density, "spacious");
    assert.equal(loaded.showLessonTimes, false);
  });

  it("falls back to defaults on corrupted JSON", () => {
    const storage = memoryStorage({ [core.STORAGE_KEY]: "{not json" });
    assert.deepEqual(core.load(storage), { ...core.DEFAULTS });
  });

  it("survives storage that throws", () => {
    const broken = {
      getItem() { throw new Error("denied"); },
      setItem() { throw new Error("quota"); },
      removeItem() { throw new Error("denied"); }
    };
    assert.deepEqual(core.load(broken), { ...core.DEFAULTS });
    assert.equal(core.save(broken, { accent: "red" }).accent, "red");
    assert.deepEqual(core.reset(broken), { ...core.DEFAULTS });
  });

  it("reset removes the saved settings", () => {
    const storage = memoryStorage();
    core.save(storage, { accent: "pink" });
    assert.deepEqual(core.reset(storage), { ...core.DEFAULTS });
    assert.equal(storage.getItem(core.STORAGE_KEY), null);
  });
});

describe("appearance apply", () => {
  it("sets data attributes and CSS variables", () => {
    const doc = fakeDocument();
    core.apply({ accent: "green", theme: "oled", radius: "8", textSize: "large", showHints: false }, doc);
    const html = doc.documentElement;
    assert.equal(html.dataset.spTheme, "oled");
    assert.equal(html.dataset.spHints, "off");
    assert.equal(html.style.props["--button"], core.ACCENTS.green);
    assert.equal(html.style.props["--card-radius"], "8px");
    assert.equal(html.style.props["--text-scale"], "1.1");
  });

  it("reload follows storage that was cleared elsewhere (dev tools inspector)", () => {
    const storage = memoryStorage();
    const doc = fakeDocument();
    core.apply(core.save(storage, { accent: "green", theme: "dark", showHints: false }), doc);
    storage.removeItem(core.STORAGE_KEY);
    const settings = core.reload(storage, doc);
    assert.deepEqual(settings, { ...core.DEFAULTS });
    assert.equal(doc.documentElement.dataset.spTheme, core.DEFAULTS.theme);
    assert.equal(doc.documentElement.dataset.spHints, "on");
    assert.equal(doc.documentElement.style.props["--button"], undefined);
  });

  it("the Telegram accent removes overrides so the client color applies", () => {
    const doc = fakeDocument();
    core.apply({ accent: "red" }, doc);
    core.apply({ accent: "telegram" }, doc);
    assert.equal(doc.documentElement.style.props["--button"], undefined);
  });
});

describe("appearance accents", () => {
  it("every custom accent has >= 4.5:1 contrast with white button text", () => {
    for (const [id, hex] of Object.entries(core.ACCENTS)) {
      if (id === "telegram") continue; // the client's own color, kept as is
      assert.ok(core.contrastWithWhite(hex) >= 4.5, `${id} ${hex} contrast ${core.contrastWithWhite(hex).toFixed(2)}`);
    }
  });
});
