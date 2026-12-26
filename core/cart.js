/*
 * Universal Smart Dining System
 * Shopping Cart Engine v1.0
 * Independent of restaurant identity and UI
 */

export function createCartManager(
  menuManager,
  configManager,
  { maxQuantity = 99 } = {}
) {

  if (!menuManager ||
      typeof menuManager.getItem !== "function") {
    throw new Error("Invalid menu manager");
  }

  if (!configManager ||
      typeof configManager.getBilling !== "function") {
    throw new Error("Invalid configuration manager");
  }

  if (!Number.isSafeInteger(maxQuantity) ||
      maxQuantity < 1) {
    throw new Error("Invalid quantity limit");
  }

  const quantities = new Map();

  function validateQuantity(quantity, allowZero = false) {

    if (
      !Number.isSafeInteger(quantity) ||
      quantity < (allowZero ? 0 : 1) ||
      quantity > maxQuantity
    ) {
      throw new Error("Invalid quantity");
    }
  }

  function requireAvailable(id) {

    const item = menuManager.getItem(id);

    if (!item) {
      throw new Error("Product not found");
    }

    if (item.sold_out) {
      throw new Error("Product is sold out");
    }

    return item;
  }

  function addItem(id, quantity = 1) {

    id = String(id);

    validateQuantity(quantity);
    requireAvailable(id);

    const next = (quantities.get(id) || 0) + quantity;

    validateQuantity(next);

    quantities.set(id, next);

    return getSummary();
  }

  function setQuantity(id, quantity) {

    id = String(id);

    validateQuantity(quantity, true);

    if (quantity === 0) {
      quantities.delete(id);
    } else {
      requireAvailable(id);
      quantities.set(id, quantity);
    }

    return getSummary();
  }

  function removeItem(id) {
    quantities.delete(String(id));
    return getSummary();
  }

  function getQuantity(id) {
    return quantities.get(String(id)) || 0;
  }

  function getItems() {

    return [...quantities.entries()].map(
      ([id, quantity]) => {

        const item = menuManager.getItem(id);

        return {
          item_id: id,
          item: item?.item || "Unavailable product",
          category: item?.category || "",
          price: item?.price ?? null,
          photo_url: item?.photo_url || "",
          quantity,
          available: !!item && !item.sold_out
        };
      }
    );
  }

  function getSummary() {

    const billing = configManager.getBilling();

    const currency = billing.currency;

    const formatter = new Intl.NumberFormat("en", {
      style: "currency",
      currency
    });

    const decimals =
      formatter.resolvedOptions().maximumFractionDigits;

    const factor = 10 ** decimals;

    const items = getItems();

    const invalidItems = items
      .filter(i => !i.available)
      .map(i => i.item_id);

    let subtotalMinor = 0;

    for (const item of items) {

      if (item.price === null) continue;

      const unitMinor =
        Math.round(item.price * factor);

      const lineMinor = unitMinor * item.quantity;

      if (!Number.isSafeInteger(lineMinor) ||
          !Number.isSafeInteger(subtotalMinor + lineMinor)) {
        throw new Error("Cart amount too large");
      }

      subtotalMinor += lineMinor;
    }

    const taxRate = billing.tax_percent;
    const serviceRate = billing.service_charge_percent;

    if (
      !Number.isFinite(taxRate) ||
      taxRate < 0 ||
      taxRate > 100 ||
      !Number.isFinite(serviceRate) ||
      serviceRate < 0 ||
      serviceRate > 100
    ) {
      throw new Error("Invalid billing configuration");
    }

    const taxMinor = Math.round(
      subtotalMinor * taxRate / 100
    );

    const serviceMinor = Math.round(
      subtotalMinor * serviceRate / 100
    );

    const totalMinor =
      subtotalMinor + taxMinor + serviceMinor;

    if (!Number.isSafeInteger(totalMinor)) {
      throw new Error("Cart total too large");
    }

    const orderingEnabled =
      configManager.isEnabled("ordering");

    return {
      currency,
      items,
      unique_items: items.length,
      total_quantity: items.reduce(
        (sum, item) => sum + item.quantity, 0
      ),
      subtotal: subtotalMinor / factor,
      tax: taxMinor / factor,
      service_charge: serviceMinor / factor,
      total: totalMinor / factor,
      invalid_items: invalidItems,
      estimated: true,
      can_checkout:
        orderingEnabled &&
        items.length > 0 &&
        invalidItems.length === 0 &&
        serviceRate === 0
    };
  }

  function getCheckoutItems() {

    const summary = getSummary();

    if (!summary.can_checkout) {
      throw new Error("Cart is not ready for checkout");
    }

    return summary.items.map(item => ({
      item_id: item.item_id,
      quantity: item.quantity
    }));
  }

  function isEmpty() {
    return quantities.size === 0;
  }

  function clear() {
    quantities.clear();
    return getSummary();
  }

  return Object.freeze({
    addItem,
    setQuantity,
    removeItem,
    getQuantity,
    getItems,
    getSummary,
    getCheckoutItems,
    isEmpty,
    clear
  });
}
