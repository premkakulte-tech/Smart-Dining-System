/*
 * Universal Smart Dining System
 * Theme Engine v1.0
 * Configuration-driven branding and colours.
 */

const DEFAULTS = Object.freeze({
  primary_color: "#315944",
  secondary_color: "#AA6945",
  background_color: "#F8F6EF",
  text_color: "#26352B"
});

function validColor(value, fallback) {
  return typeof value === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(value)
      ? value
      : fallback;
}

function mixColors(a, b, weight) {

  const first = a.slice(1).match(/.{2}/g)
    .map(x => parseInt(x, 16));

  const second = b.slice(1).match(/.{2}/g)
    .map(x => parseInt(x, 16));

  return "#" + first.map((v, i) =>
    Math.round(v * (1 - weight) + second[i] * weight)
      .toString(16)
      .padStart(2, "0")
  ).join("");
}

export function createThemePalette(theme = {}) {

  const primary = validColor(
    theme.primary_color,
    DEFAULTS.primary_color
  );

  const secondary = validColor(
    theme.secondary_color,
    DEFAULTS.secondary_color
  );

  const background = validColor(
    theme.background_color,
    DEFAULTS.background_color
  );

  const text = validColor(
    theme.text_color,
    DEFAULTS.text_color
  );

  const original = (
    primary.toLowerCase() === "#315944" &&
    secondary.toLowerCase() === "#aa6945" &&
    background.toLowerCase() === "#f8f6ef" &&
    text.toLowerCase() === "#26352b"
  );

  return Object.freeze({
    "--bg": background,
    "--ink": text,
    "--accent": primary,
    "--caramel": secondary,

    "--panel": original
      ? "#FFFDF8"
      : mixColors(background, text, 0.04),

    "--muted": original
      ? "#58665B"
      : mixColors(text, background, 0.25),

    "--line": original
      ? "#DCE0D6"
      : mixColors(background, text, 0.15),

    "--sage": original
      ? "#DCE7D5"
      : mixColors(background, primary, 0.15)
  });
}

export function applyTheme(theme = {}) {

  const root = document.documentElement;
  const palette = createThemePalette(theme);

  for (const [name, value] of Object.entries(palette)) {
    root.style.setProperty(name, value);
  }

  root.dataset.theme = String(theme.id || "default");

  const animationsEnabled =
    theme.animations_enabled !== false;

  root.dataset.animations =
    animationsEnabled ? "enabled" : "disabled";

  return palette;
}

export function applyBranding(restaurant = {}) {

  const name = String(
    restaurant.name || "Restaurant"
  ).trim();

  document.title = name + " | Digital menu";

  const logo = document.querySelector(".logo");

  if (logo) {
    logo.textContent = name;
  }

  const cup = document.querySelector(".cup-label");

  if (cup) {
    cup.textContent = name;
  }

  const eyebrow =
    document.querySelector(".hero .eyebrow");

  if (eyebrow) {
    eyebrow.textContent = name + " · The digital menu";
  }

  const tagline = String(
    restaurant.tagline || ""
  ).trim();

  const heading = document.querySelector(".hero h1");

  if (heading && tagline) {

    const parts = tagline.match(/[^.!?]+[.!?]*/g) || [tagline];

    const first = document.createElement("span");
    first.className = "line";
    first.textContent = parts[0].trim();

    heading.replaceChildren(first);

    const remaining = parts.slice(1).join(" ").trim();

    if (remaining) {
      const second = document.createElement("em");
      second.className = "line";
      second.textContent = remaining;
      heading.appendChild(second);
    }
  }

  const description = document.querySelector(".hero p");

  if (description && restaurant.description) {
    description.textContent =
      String(restaurant.description);
  }

  if (restaurant.language) {
    document.documentElement.lang =
      String(restaurant.language);
  }
}

export function applyRestaurantAppearance(adapter) {

  const palette = applyTheme(adapter.getTheme());

  applyBranding(adapter.getRestaurant());

  return palette;
}
