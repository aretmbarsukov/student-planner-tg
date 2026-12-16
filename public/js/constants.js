// Static data shared by the Mini App modules.

export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const PALETTE = [
  "#38BDF8", "#34D399", "#A78BFA", "#FBBF24", "#FB7185",
  "#F97316", "#2DD4BF", "#C084FC", "#60A5FA", "#A3E635"
];
export const THEMES = [
  { id: "minimal_light", name: "Minimal Light", bg: "#FFFFFF", card: "#F5F5F7", text: "#111214", muted: "#777980", border: "#E1E1E6" },
  { id: "minimal_dark", name: "Minimal Dark", bg: "#111214", card: "#1A1C1F", text: "#F5F5F7", muted: "#A0A2A8", border: "#33363C" },
  { id: "oled", name: "Pure OLED", bg: "#000000", card: "#0D0E12", text: "#FFFFFF", muted: "#8C8C92", border: "#2A2D36" },
  { id: "swiss_grid", name: "Swiss Grid", bg: "#F7F7F5", card: "#FFFFFF", text: "#171717", muted: "#777777", border: "#252525" },
  { id: "paper", name: "Warm Notebook Cream", bg: "#FBF7F0", card: "#FCF8F2", text: "#2B2118", muted: "#8B7A66", border: "#D8C7AE" },
  { id: "latte", name: "Espresso & Sand", bg: "#F6EFEA", card: "#EFE4DC", text: "#3A2A22", muted: "#8C7568", border: "#D9C4B5" },
  { id: "sakura", name: "Soft Sakura", bg: "#FFF0F5", card: "#FBEAF0", text: "#3E1F2C", muted: "#A17888", border: "#E9B8C9" },
  { id: "mint", name: "Mint Breeze", bg: "#EAFBF4", card: "#FFFFFF", text: "#0F2A2A", muted: "#6B8A87", border: "#B7D8D0" },
  { id: "cyber", name: "Cyber Neon Violet", bg: "#090614", card: "#130B26", text: "#F2E9FF", muted: "#B7A7E8", border: "#5B2EFF" },
  { id: "matrix", name: "Matrix Terminal", bg: "#020805", card: "#0A1710", text: "#E4FFE8", muted: "#61956E", border: "#1C6335" },
  { id: "rgb_gamer", name: "RGB Gamer", bg: "#0A0B12", card: "#171824", text: "#F5F3FF", muted: "#89869E", border: "#6B36A8" },
  { id: "nord", name: "Nordic Slate Blue", bg: "#1E2430", card: "#272F3F", text: "#ECEFF4", muted: "#9AA7BD", border: "#4C5D7A" },
  { id: "aurora", name: "Aurora Glass", bg: "#070B1A", card: "#111A34", text: "#F7F8FF", muted: "#AEB8D4", border: "#46527F" },
  { id: "sunset", name: "Warm Burgundy Sunset", bg: "#170A12", card: "#2A1422", text: "#FFF5F8", muted: "#D0A7B9", border: "#7A3B5A" },
  { id: "ocean", name: "Deep Ocean Blue", bg: "#071827", card: "#10334A", text: "#F0FCFF", muted: "#7EA8B8", border: "#286783" },
  { id: "solaris", name: "Warm Amber & Gold", bg: "#FFF8E8", card: "#F8EED8", text: "#392A10", muted: "#998052", border: "#D8BE85" }
];
export const ACCENT_COLORS = {
  blue: "#0A84FF", indigo: "#5E5CE6", emerald: "#30D158",
  amber: "#FF9F0A", rose: "#FF375F", teal: "#64D2FF"
};
export const BLOCK_IDS = ["timeline", "tasks", "exams", "next_day", "free_windows"];
export const LOCK_BLOCK_IDS = ["next_lesson", "timer", "day_schedule", "custom_text", "date"];
export const LOCK_BLOCK_DEFAULTS = ["next_lesson", "timer", "day_schedule"];

// Highest grade of each scale the bot and both phones understand: 0-10, 1-12, 1-5, 0-100.
export const GRADE_SCALES = [10, 12, 5, 100];
