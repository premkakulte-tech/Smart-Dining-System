/*
 * Universal Smart Dining System
 * Order Recovery Manager v1.0
 * Independent of restaurant identity and UI
 */

export function createRecoveryManager({
  restaurantId,
  tableId,
  storage = globalThis.sessionStorage,
  cryptoProvider = globalThis.crypto
} = {}) {

  if (
    typeof restaurantId !== "string" ||
    !restaurantId.trim() ||
    typeof tableId !== "string" ||
    !tableId.trim()
  ) {
    throw new Error("Invalid restaurant or table");
  }

  if (
    !storage ||
    typeof storage.getItem !== "function" ||
    typeof storage.setItem !== "function" ||
    typeof storage.removeItem !== "function"
  ) {
    throw new Error("Recovery storage unavailable");
  }

  if (
    !cryptoProvider ||
    typeof cryptoProvider.randomUUID !== "function" ||
    typeof cryptoProvider.getRandomValues !== "function"
  ) {
    throw new Error("Secure random generator unavailable");
  }

  const storageKey =
    "smart-dining:pending:v1:" +
    encodeURIComponent(restaurantId) + ":" +
    encodeURIComponent(tableId);

  const copy = value =>
    JSON.parse(JSON.stringify(value));

  function generateRecoveryKey() {

    const bytes = new Uint8Array(32);

    cryptoProvider.getRandomValues(bytes);

    return Array.from(bytes, byte =>
      byte.toString(16).padStart(2, "0")
    ).join("");
  }

  function validateItems(items) {

    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Order items required");
    }

    const ids = new Set();

    return items.map(item => {

      if (
        !item ||
        typeof item.item_id !== "string" ||
        !item.item_id.trim() ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1
      ) {
        throw new Error("Invalid order item");
      }

      const id = item.item_id.trim();

      if (ids.has(id)) {
        throw new Error("Duplicate order item");
      }

      ids.add(id);

      return {
        item_id: id,
        quantity: item.quantity
      };
    });
  }

  function validatePending(record) {

    const uuidPattern =
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

    if (
      !record ||
      record.version !== 1 ||
      record.restaurant_id !== restaurantId ||
      record.payload?.table !== tableId ||
      !uuidPattern.test(record.payload?.request_id || "") ||
      !/^[a-f0-9]{64}$/i.test(
        record.payload?.recovery_key || ""
      ) ||
      typeof record.payload?.note !== "string" ||
      typeof record.created_at !== "string" ||
      !Number.isFinite(Date.parse(record.created_at))
    ) {
      throw new Error("Invalid pending recovery record");
    }

    validateItems(record.payload.items);

    return record;
  }

  function getPending() {

    const raw = storage.getItem(storageKey);

    if (raw === null) return null;

    let record;

    try {
      record = JSON.parse(raw);
    } catch {
      throw new Error("Corrupted recovery record");
    }

    return copy(validatePending(record));
  }

  function hasPending() {
    return getPending() !== null;
  }

  function createPending(items, note = "") {

    if (hasPending()) {
      throw new Error(
        "Resolve existing pending order first"
      );
    }

    if (typeof note !== "string") {
      throw new Error("Invalid order note");
    }

    const record = {
      version: 1,
      restaurant_id: restaurantId,
      created_at: new Date().toISOString(),
      payload: {
        table: tableId,
        items: validateItems(items),
        note: note.trim(),
        request_id: cryptoProvider.randomUUID(),
        recovery_key: generateRecoveryKey()
      }
    };

    validatePending(record);

    const serialized = JSON.stringify(record);

    storage.setItem(storageKey, serialized);

    if (storage.getItem(storageKey) !== serialized) {
      throw new Error("Unable to preserve recovery record");
    }

    return copy(record);
  }

  function getRetryPayload() {

    const pending = getPending();

    if (!pending) {
      throw new Error("No pending order");
    }

    return copy(pending.payload);
  }

  function clearPending(requestId) {

    const pending = getPending();

    if (!pending) return false;

    if (pending.payload.request_id !== requestId) {
      throw new Error("Recovery request ID mismatch");
    }

    storage.removeItem(storageKey);

    return true;
  }

  return Object.freeze({
    createPending,
    getPending,
    hasPending,
    getRetryPayload,
    clearPending
  });
}
