/*
 * Universal Smart Dining System
 * Cart Storage Manager v1.0
 */

export function createCartStorage({
  restaurantId,
  tableId = "unassigned",
  storage,
  ttlMs = 2 * 60 * 60 * 1000
} = {}) {

  if (!restaurantId) {
    throw new Error("Restaurant ID is required");
  }

  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("Invalid cart expiry duration");
  }

  if (storage === undefined) {
    try {
      storage = globalThis.sessionStorage;
    } catch {
      storage = null;
    }
  }

  const storageKey = [
    "smart-dining",
    "cart",
    "v1",
    encodeURIComponent(String(restaurantId)),
    encodeURIComponent(String(tableId))
  ].join(":");

  function normalize(items) {

    if (!Array.isArray(items)) {
      throw new Error("Invalid cart data");
    }

    const result = new Map();

    for (const item of items) {

      if (!item || typeof item !== "object") {
        throw new Error("Invalid cart item");
      }

      const id = item.item_id;
      const quantity = item.quantity;

      if (
        typeof id !== "string" ||
        !id.trim() ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 99 ||
        result.has(id)
      ) {
        throw new Error("Invalid cart item");
      }

      result.set(id, quantity);
    }

    return Array.from(result, ([item_id, quantity]) => ({
      item_id,
      quantity
    }));
  }

  function clear() {
    try {
      if (!storage) return false;
      storage.removeItem(storageKey);
      return true;
    } catch {
      return false;
    }
  }

  function save(items) {

    try {

      if (!storage) return false;

      const normalized = normalize(items);

      if (!normalized.length) {
        return clear();
      }

      const record = {
        version: 1,
        restaurant_id: String(restaurantId),
        table_id: String(tableId),
        saved_at: Date.now(),
        items: normalized
      };

      storage.setItem(
        storageKey,
        JSON.stringify(record)
      );

      return true;

    } catch {
      return false;
    }
  }

  function load() {

    try {

      if (!storage) return [];

      const raw = storage.getItem(storageKey);

      if (!raw) return [];

      const record = JSON.parse(raw);
      const age = Date.now() - record.saved_at;

      if (
        record.version !== 1 ||
        record.restaurant_id !== String(restaurantId) ||
        record.table_id !== String(tableId) ||
        !Number.isFinite(record.saved_at) ||
        age < 0 ||
        age >= ttlMs
      ) {
        clear();
        return [];
      }

      return normalize(record.items);

    } catch {
      clear();
      return [];
    }
  }

  function isAvailable() {

    try {

      if (!storage) return false;

      const probe = storageKey + ":probe";

      storage.setItem(probe, "1");
      storage.removeItem(probe);

      return true;

    } catch {
      return false;
    }
  }

  return Object.freeze({
    save,
    load,
    clear,
    isAvailable
  });
}
