/*
 * Universal Smart Dining System
 * Menu Manager v1.0
 * Independent of restaurant identity and UI
 */

export function createMenuManager(api) {

  if (!api || typeof api.getMenu !== "function") {
    throw new Error("Invalid API client");
  }

  let items = [];
  let loaded = false;
  let updatedAt = null;

  const copy = value =>
    JSON.parse(JSON.stringify(value));

  function normalizeItem(raw) {

    if (!raw || typeof raw !== "object") {
      throw new Error("Invalid menu item");
    }

    const id = String(raw.item_id ?? "").trim();
    const name = String(raw.item ?? "").trim();
    const category = String(raw.category ?? "").trim();
    const price = raw.price;

    if (
      !id ||
      !name ||
      !category ||
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      throw new Error("Invalid menu item data: " + id);
    }

    if (typeof raw.sold_out !== "boolean") {
      throw new Error("Invalid availability: " + id);
    }

    const prep = Number(raw.prep_mins);

    return {
      item_id: id,
      item: name,
      category,
      price,
      photo_url: String(raw.photo_url ?? ""),
      description: String(raw.description ?? ""),
      spice: String(raw.spice ?? ""),
      allergens: String(raw.allergens ?? ""),
      prep_mins:
        Number.isFinite(prep) && prep >= 0
          ? prep
          : null,
      sold_out: raw.sold_out
    };
  }

  async function load() {

    const data = await api.getMenu();

    if (
      data.success !== true ||
      !Array.isArray(data.menu)
    ) {
      throw new Error("Invalid menu response");
    }

    const nextItems = data.menu.map(normalizeItem);

    const ids = new Set();

    for (const item of nextItems) {

      if (ids.has(item.item_id)) {
        throw new Error(
          "Duplicate menu item ID: " + item.item_id
        );
      }

      ids.add(item.item_id);
    }

    items = nextItems;
    updatedAt = data.updated_at || null;
    loaded = true;

    return getItems();
  }

  function requireLoaded() {
    if (!loaded) {
      throw new Error("Menu not loaded");
    }
  }

  function getItems() {
    requireLoaded();
    return copy(items);
  }

  function getCategories() {
    requireLoaded();
    return [...new Set(items.map(i => i.category))];
  }

  function getItem(id) {
    requireLoaded();

    const item = items.find(
      i => i.item_id === String(id)
    );

    return item ? copy(item) : null;
  }

  function getByCategory(category) {
    requireLoaded();

    return copy(items.filter(
      i => i.category === category
    ));
  }

  function search(query = "") {
    requireLoaded();

    const q = String(query).trim().toLowerCase();

    return copy(items.filter(item =>
      [
        item.item,
        item.category,
        item.description,
        item.item_id
      ].some(value =>
        value.toLowerCase().includes(q)
      )
    ));
  }

  function getAvailableItems() {
    requireLoaded();
    return copy(items.filter(i => !i.sold_out));
  }

  function getSoldOutItems() {
    requireLoaded();
    return copy(items.filter(i => i.sold_out));
  }

  function isAvailable(id) {
    const item = getItem(id);
    return item !== null && item.sold_out === false;
  }

  function getUpdatedAt() {
    requireLoaded();
    return updatedAt;
  }

  function isLoaded() {
    return loaded;
  }

  return Object.freeze({
    load,
    refresh: load,
    getItems,
    getCategories,
    getItem,
    getByCategory,
    search,
    getAvailableItems,
    getSoldOutItems,
    isAvailable,
    getUpdatedAt,
    isLoaded
  });
}
