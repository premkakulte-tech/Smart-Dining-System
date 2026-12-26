/*
 * Universal Smart Dining System
 * Secure Checkout Engine v1.0
 * Independent of restaurant identity and UI
 */

export function createCheckoutManager({
  api,
  cart,
  config,
  recovery,
  saveConfirmation
} = {}) {

  if (!api || typeof api.placeOrder !== "function") {
    throw new Error("Invalid API client");
  }

  if (!cart ||
      typeof cart.getCheckoutItems !== "function") {
    throw new Error("Invalid cart manager");
  }

  if (!config ||
      typeof config.isEnabled !== "function") {
    throw new Error("Invalid configuration manager");
  }

  if (!recovery ||
      typeof recovery.createPending !== "function" ||
      typeof recovery.getRetryPayload !== "function") {
    throw new Error("Invalid recovery manager");
  }

  if (typeof saveConfirmation !== "function") {
    throw new Error("Confirmation storage required");
  }

  let busy = false;

  const copy = value =>
    JSON.parse(JSON.stringify(value));

  function validateResponse(data, payload) {

    if (
      !data ||
      data.success !== true ||
      typeof data.order_id !== "string" ||
      !data.order_id.trim() ||
      data.table !== payload.table ||
      !/^[a-f0-9]{64}$/i.test(data.order_token || "") ||
      typeof data.total !== "number" ||
      !Number.isFinite(data.total) ||
      data.total < 0 ||
      !Array.isArray(data.items) ||
      data.currency !== config.getBilling().currency
    ) {
      throw new Error("Invalid order confirmation");
    }

    const expected = new Map(
      payload.items.map(item => [
        item.item_id,
        item.quantity
      ])
    );

    if (data.items.length !== expected.size) {
      throw new Error("Order item count mismatch");
    }

    for (const item of data.items) {

      if (
        !expected.has(item.item_id) ||
        expected.get(item.item_id) !== item.quantity
      ) {
        throw new Error("Order confirmation mismatch");
      }

      expected.delete(item.item_id);
    }

    if (expected.size !== 0) {
      throw new Error("Incomplete order confirmation");
    }

    return {
      request_id: payload.request_id,
      order_id: data.order_id,
      order_token: data.order_token,
      table: data.table,
      restaurant: data.restaurant,
      status: data.status,
      items: copy(data.items),
      subtotal: data.subtotal,
      tax: data.tax,
      total: data.total,
      currency: data.currency,
      eta_minutes: data.eta_minutes,
      estimated_ready_at: data.estimated_ready_at,
      created_at: data.created_at,
      recovered: data.recovered === true
    };
  }

  async function submitPending() {

    const payload = recovery.getRetryPayload();

    try {

      const response = await api.placeOrder(
        copy(payload)
      );

      const confirmation = validateResponse(
        response,
        payload
      );

      // Save confirmation before removing recovery data.
      const saved = await saveConfirmation(
        copy(confirmation)
      );

      if (saved !== true) {
        throw new Error("Confirmation not preserved");
      }

      if (!recovery.clearPending(payload.request_id)) {
        throw new Error("Pending order not cleared");
      }

      return {
        success: true,
        recovered: confirmation.recovered,
        confirmation: copy(confirmation)
      };

    } catch (error) {

      // Do not discard an order with uncertain outcome.
      // A retry must reuse the original recovery record.

      return {
        success: false,
        pending: true,
        status_code:
          Number.isInteger(error.status)
            ? error.status
            : 0,
        message:
          "Order could not be confirmed. " +
          "Resolve the pending request before ordering again."
      };
    }
  }

  async function checkout(note = "") {

    if (busy) {
      throw new Error("Checkout already in progress");
    }

    busy = true;

    try {

      if (recovery.hasPending()) {
        throw new Error(
          "Resolve existing pending order first"
        );
      }

      if (!config.isEnabled("ordering")) {
        throw new Error("Ordering is disabled");
      }

      if (typeof note !== "string") {
        throw new Error("Invalid order note");
      }

      const items = cart.getCheckoutItems();

      // Preserve credentials before making any API call.
      recovery.createPending(items, note);

      return await submitPending();

    } finally {
      busy = false;
    }
  }

  async function retryPending() {

    if (busy) {
      throw new Error("Checkout already in progress");
    }

    busy = true;

    try {

      if (!recovery.hasPending()) {
        throw new Error("No pending order to recover");
      }

      return await submitPending();

    } finally {
      busy = false;
    }
  }

  function isBusy() {
    return busy;
  }

  function hasPending() {
    return recovery.hasPending();
  }

  function canCheckout() {

    return (
      !busy &&
      !recovery.hasPending() &&
      config.isEnabled("ordering") &&
      cart.getSummary().can_checkout
    );
  }

  return Object.freeze({
    checkout,
    retryPending,
    isBusy,
    hasPending,
    canCheckout
  });
}
