// Previews of the 12 catalog widget styles. The drawing commands come from the
// same engine as the iPhone script and the Android widget (/js/widget-themes.js,
// served from template.js and shared/widget-themes.json), so a preview here shows
// the colours, glass, frames and textures exactly as the phone draws them.

let engine = null;
let loading = null;

/** Loads the engine once. Resolves to null when the server cannot give it. */
export function loadCatalog() {
  if (!loading) {
    loading = import("/js/widget-themes.js")
      .then(module => {
        engine = module && module.THEME_PACK ? module : null;
        return engine;
      })
      .catch(() => null);
  }
  return loading;
}

export function catalogReady() {
  return Boolean(engine);
}

/** The "new" catalog styles only: the car style has its own tab. */
export function catalogIds() {
  return engine ? engine.catalogThemeIdsOf(engine.THEME_PACK, "new") : [];
}

/** The car style's id, or "" when the pack has none. */
export function autoThemeId() {
  return engine ? engine.catalogThemeIdsOf(engine.THEME_PACK, "auto")[0] || "" : "";
}

/** The car backgrounds: [{ id, emoji, name, accent, file, ... }]. */
export function carPresets() {
  return engine ? engine.catalogBgPresets(engine.THEME_PACK) : [];
}

export function isCarTheme(id) {
  return Boolean(id) && id === autoThemeId();
}

export function isCatalogTheme(id) {
  return Boolean(engine && engine.isCatalogTheme(engine.THEME_PACK, id));
}

export function catalogText(lang, key, vars = {}) {
  return engine ? engine.catalogText(engine.THEME_PACK, lang, key, vars) : key;
}

export function catalogThemeName(id, lang) {
  return engine ? engine.catalogThemeName(engine.THEME_PACK, id, lang) : id;
}

export function catalogEmoji(id) {
  const theme = engine ? engine.THEME_PACK.themes.find(item => item.id === id) : null;
  return theme ? String(theme.emoji || "") : "";
}

export function catalogAccents() {
  return engine && engine.THEME_PACK.tweaks ? engine.THEME_PACK.tweaks.accents || {} : {};
}

export function sanitizeTweaks(raw) {
  return engine
    ? engine.sanitizeStyleTweaks(raw, engine.THEME_PACK)
    : { accent: "theme", glass: "normal", compact: false, frame: "theme", texture: true, bgPreset: "", bgDim: "medium", layout: "card" };
}

// ---- Car pictures ------------------------------------------------------------

// file -> HTMLImageElement; loaded once, then every preview draws from memory.
const bgImages = new Map();
let onBgLoaded = null;

/** Called when a car picture arrives, so the previews can be drawn again with it. */
export function onCarPictureLoaded(callback) {
  onBgLoaded = callback;
}

function bgImage(preset) {
  if (!preset || !/^bg\/[a-z0-9_]{2,40}\.jpg$/.test(preset.file)) return null;
  let image = bgImages.get(preset.file);
  if (!image) {
    image = new Image();
    image.decoding = "async";
    image.addEventListener("load", () => onBgLoaded && onBgLoaded(), { once: true });
    image.src = `/${preset.file}`;
    bgImages.set(preset.file, image);
  }
  return image.complete && image.naturalWidth > 0 ? image : null;
}

/** Background ops: with the car picture when it is loaded, else the plain gradient. */
function surfaceOps(pack, res, w, h, family) {
  const image = res.bgPreset ? bgImage(res.bgPreset) : null;
  return { ops: engine.catalogSurfaceOps(pack, res, w, h, { photo: Boolean(image), family }), image };
}

// ---- Drawing ---------------------------------------------------------------

function rgba(hex, alpha) {
  const value = parseInt(String(hex).slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

function drawOps(ctx, ops, image = null) {
  for (const op of ops) {
    ctx.save();
    if (op.t === "photo") {
      // Placed by the engine: never stretched, same crop as on the phones.
      if (image && op.w > 0 && op.h > 0) ctx.drawImage(image, op.x, op.y, op.w, op.h);
    } else if (op.t === "rect") {
      ctx.fillStyle = rgba(op.c, op.a);
      ctx.fillRect(op.x, op.y, op.w, op.h);
    } else if (op.t === "oval") {
      ctx.fillStyle = rgba(op.c, op.a);
      ctx.beginPath();
      ctx.ellipse(op.x + op.w / 2, op.y + op.h / 2, op.w / 2, op.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (op.t === "rrect" || op.t === "rrstroke") {
      ctx.beginPath();
      roundRect(ctx, op.x, op.y, op.w, op.h, op.r);
      if (op.t === "rrect") {
        ctx.fillStyle = rgba(op.c, op.a);
        ctx.fill();
      } else {
        ctx.strokeStyle = rgba(op.c, op.a);
        ctx.lineWidth = op.lw;
        ctx.stroke();
      }
    } else if (op.t === "poly" || op.t === "path") {
      ctx.beginPath();
      op.pts.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (op.t === "poly") {
        ctx.closePath();
        ctx.fillStyle = rgba(op.c, op.a);
        ctx.fill();
      } else {
        ctx.strokeStyle = rgba(op.c, op.a);
        ctx.lineWidth = op.lw;
        ctx.lineCap = "butt";
        ctx.lineJoin = "miter";
        ctx.stroke();
      }
    } else if (op.t === "tile") {
      ctx.beginPath();
      ctx.rect(op.x, op.y, op.w, op.h);
      ctx.clip();
      for (let ty = op.y; ty < op.y + op.h; ty += op.th) {
        for (let tx = op.x; tx < op.x + op.w; tx += op.tw) {
          ctx.save();
          ctx.translate(tx, ty);
          drawOps(ctx, op.ops);
          ctx.restore();
        }
      }
    }
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawAt(ctx, x, y, ops) {
  ctx.save();
  ctx.translate(x, y);
  drawOps(ctx, ops);
  ctx.restore();
}

const SANS = "-apple-system, system-ui, 'SF Pro Text', Roboto, 'Segoe UI', sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, 'Roboto Mono', monospace";

// The same roles get the monospaced face as on the phones.
function font(res, role, size) {
  const mono = res.font === "mono" || res.font === "pixel";
  const pixel = res.font === "pixel";
  const pick = {
    time: [mono ? MONO : SANS, 800],
    label: [mono ? MONO : SANS, 600],
    title: [pixel ? MONO : SANS, 700],
    tile: [pixel ? MONO : SANS, 700],
    rowTitle: [pixel ? MONO : SANS, 600]
  }[role] || [pixel ? MONO : SANS, 500];
  return `${pick[1]} ${size}px ${pick[0]}`;
}

/** Writes one line at (x, y top); a long text gets smaller (down to 70%) and then is cut. */
function text(ctx, value, x, y, maxW, size, face, color, align = "left") {
  const str = String(value || "");
  if (!str || maxW <= 1) return;
  let current = size;
  ctx.font = face.replace(/\d+(\.\d+)?px/, `${current}px`);
  while (ctx.measureText(str).width > maxW && current > size * 0.7) {
    current -= size * 0.05;
    ctx.font = face.replace(/\d+(\.\d+)?px/, `${current}px`);
  }
  let shown = str;
  while (shown.length > 1 && ctx.measureText(shown).width > maxW) shown = `${shown.slice(0, -2)}…`;
  ctx.fillStyle = rgba(color.c, color.a);
  ctx.textBaseline = "top";
  ctx.textAlign = align;
  const left = align === "center" ? x + maxW / 2 : align === "right" ? x + maxW : x;
  ctx.fillText(shown, left, y);
}

function prepare(canvas, w, h) {
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

function clipWidget(ctx, w, h, radius) {
  ctx.beginPath();
  roundRect(ctx, 0, 0, w, h, radius);
  ctx.clip();
}

/** A card of the style picker: the style's background, a glass card, its emoji and name. */
export function drawThemeCard(canvas, id, tweaks, lang) {
  if (!engine) return;
  const res = engine.resolveCatalogTheme(engine.THEME_PACK, id, tweaks);
  if (!res) return;
  const w = 160;
  const h = 84;
  const ctx = prepare(canvas, w, h);
  clipWidget(ctx, w, h, 16);
  const surface = surfaceOps(engine.THEME_PACK, res, w, h, "medium");
  drawOps(ctx, surface.ops, surface.image);
  drawAt(ctx, 96, 14, engine.catalogCardOps(res, 50, 56, "inner"));
  const p = res.palette;
  ctx.font = "20px system-ui";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(res.bgPreset ? res.bgPreset.emoji || res.emoji : res.emoji, 13, 13);
  text(ctx, res.bgPreset ? res.bgPreset.name : catalogThemeName(id, lang), 13, 44, 78, 11, font(res, "title", 11), p.textPrimary);
  text(ctx, "08:30", 13, 60, 60, 10, font(res, "time", 10), p.time);
  drawAt(ctx, 104, 30, engine.catalogDotsOps(res, ["done", "active", "todo", "todo"], 4, 3));
}

const FAMILY_SIZES = { small: [170, 170], medium: [364, 170], large: [364, 382] };

/**
 * The widget of one size with sample lessons, as the phone draws it.
 * sample: { group, lessons: [{ subject, start, end, room }], tiles: [[label, value]] }
 */
export function drawWidgetPreview(canvas, id, tweaks, family, sample, lang) {
  if (!engine) return;
  const pack = engine.THEME_PACK;
  const res = engine.resolveCatalogTheme(pack, id, tweaks);
  if (!res) return;
  const [w, h] = FAMILY_SIZES[family] || FAMILY_SIZES.medium;
  canvas.style.aspectRatio = `${w} / ${h}`;
  const ctx = prepare(canvas, w, h);
  clipWidget(ctx, w, h, res.radius.widget);
  const surface = surfaceOps(pack, res, w, h, family);
  drawOps(ctx, surface.ops, surface.image);
  const p = res.palette;
  const T = (key, vars) => engine.catalogText(pack, lang, key, vars);
  const sizes = engine.catalogLayout(pack, family, res.tweaks.compact);
  const lessons = sample.lessons.length ? sample.lessons : [{ subject: "—", start: "08:30", end: "09:15", room: "" }];
  const large = family === "large";
  const geo = engine.catalogGeometry(sizes, family, w, h, { header: large, tiles: large, blocks: false, footer: large });

  if (geo.header) {
    text(ctx, sample.group || "10-A", geo.header.x, geo.header.y + 4, geo.header.w * 0.5, sizes.header, font(res, "title", sizes.header), p.textPrimary);
    text(ctx, T("todayWord"), geo.header.x + geo.header.w - 78 - 70, geo.header.y + 6, 70, sizes.rowSub, font(res, "sub", sizes.rowSub), p.textSecondary, "right");
    ["‹", "●", "›"].forEach((glyph, index) => {
      const x = geo.header.x + geo.header.w - 72 + index * 25;
      ctx.beginPath();
      roundRect(ctx, x, geo.header.y + 1, 22, 20, 10);
      ctx.fillStyle = rgba(p.iconTile.c, p.iconTile.a);
      ctx.fill();
      ctx.strokeStyle = rgba(p.border.c, p.border.a);
      ctx.lineWidth = 0.8;
      ctx.stroke();
      text(ctx, glyph, x, geo.header.y + 5, 22, 10, font(res, "label", 10), p.textSecondary, "center");
    });
  }

  // Main block: the first lesson is going on.
  const hero = geo.hero;
  const first = lessons[0];
  let y = hero.y;
  text(ctx, T("now"), hero.x, y, hero.w, sizes.label, font(res, "label", sizes.label), p.accent);
  y += sizes.label * 1.25 + sizes.label * 0.6;
  drawAt(ctx, hero.x, y, engine.catalogCardOps(res, sizes.icon, sizes.icon, "icon"));
  ctx.font = `${sizes.icon * 0.5}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(engine.subjectIcon(pack, first.subject), hero.x + sizes.icon / 2, y + sizes.icon / 2 + 1);
  text(ctx, first.subject, hero.x + sizes.icon + 7, y + (sizes.icon - sizes.title * 1.2) / 2, hero.w - sizes.icon - 7,
    sizes.title, font(res, "title", sizes.title), p.textPrimary);
  y += sizes.icon + sizes.label * 0.7;
  text(ctx, `${first.start} – ${first.end}`, hero.x, y, hero.w, sizes.time, font(res, "time", sizes.time), p.time);
  y += sizes.time * 1.2;
  text(ctx, T("leftTimer", { t: "12:34" }), hero.x, y, hero.w, sizes.sub, font(res, "sub", sizes.sub), p.sub);
  const dots = lessons.slice(0, sizes.dots || 8).map((_, index) => (index === 0 ? "active" : "todo"));
  drawAt(ctx, hero.x, hero.y + hero.h - sizes.dot, engine.catalogDotsOps(res, dots, sizes.dot, sizes.dotGap));

  const pad = sizes.innerPadding + (res.innerFrame.style === "pixel" ? res.innerFrame.width : 0);
  if (geo.card) {
    const card = geo.card;
    drawAt(ctx, card.x, card.y, engine.catalogCardOps(res, card.w, card.h, "inner"));
    let cy = card.y + pad;
    text(ctx, T("later"), card.x + pad, cy, card.w - 2 * pad, sizes.label, font(res, "label", sizes.label), p.cardLabel);
    cy += sizes.label * 1.3;
    lessons.slice(1, 1 + engine.catalogCardCapacity(sizes, card)).forEach(lesson => {
      cy += 4;
      text(ctx, `${engine.subjectIcon(pack, lesson.subject)} ${lesson.subject}`, card.x + pad, cy, card.w - 2 * pad, sizes.rowTitle,
        font(res, "rowTitle", sizes.rowTitle), p.textPrimary);
      cy += sizes.rowTitle * 1.25;
      const detail = [lesson.start, lesson.room ? T("room", { r: lesson.room }) : ""].filter(Boolean).join(" · ");
      text(ctx, detail, card.x + pad, cy, card.w - 2 * pad, sizes.rowSub, font(res, "sub", sizes.rowSub), p.textSecondary);
      cy += sizes.rowSub * 1.25;
    });
  }
  if (geo.list) {
    const list = geo.list;
    drawAt(ctx, list.x, list.y, engine.catalogCardOps(res, list.w, list.h, "inner"));
    let ly = list.y + pad;
    text(ctx, `${T("todayWord").toLocaleUpperCase(lang)} · ${lessons.length}`, list.x + pad, ly, list.w - 2 * pad, sizes.label,
      font(res, "label", sizes.label), p.cardLabel);
    ly += sizes.label * 1.6;
    lessons.slice(0, engine.catalogListCapacity(sizes, list)).forEach((lesson, index) => {
      ly += sizes.listRow * 0.45;
      const active = index === 0;
      const face = font(res, active ? "rowTitle" : "sub", sizes.listRow);
      text(ctx, lesson.start, list.x + pad, ly, 40, sizes.listRow, face, active ? p.accent : p.textSecondary);
      text(ctx, lesson.subject, list.x + pad + 50, ly, list.w - 2 * pad - 110, sizes.listRow, face, p.textPrimary);
      if (lesson.room) {
        text(ctx, T("room", { r: lesson.room }), list.x + list.w - pad - 60, ly + 1, 60, sizes.rowSub, font(res, "sub", sizes.rowSub), p.textMuted, "right");
      }
      ly += sizes.listRow * 1.25;
    });
  }
  geo.tiles.forEach((tile, index) => {
    const [label, value] = sample.tiles[index] || ["", "—"];
    drawAt(ctx, tile.x, tile.y, engine.catalogCardOps(res, tile.w, tile.h, "tile"));
    text(ctx, value, tile.x + 4, tile.y + tile.h / 2 - sizes.tileValue, tile.w - 8, sizes.tileValue, font(res, "tile", sizes.tileValue), p.textPrimary, "center");
    text(ctx, label, tile.x + 4, tile.y + tile.h / 2 + 2, tile.w - 8, sizes.tileLabel, font(res, "sub", sizes.tileLabel), p.textMuted, "center");
  });
  if (geo.footer) {
    text(ctx, T("footer", { date: "14.12", n: lessons.length }), geo.footer.x, geo.footer.y, geo.footer.w, sizes.footer,
      font(res, "sub", sizes.footer), p.textMuted, "right");
  }
}
