/*
 * Universal Smart Dining System
 * Frontend Adapter v1.0
 *
 * Independent of restaurant branding and UI.
 * Phase 1: Configuration, menu and cart.
 * Live order submission remains disabled.
 */

import { createAPIClient } from "/core/api.js";
import { createConfigManager } from "/core/config.js";
import { createMenuManager } from "/core/menu.js";
import { createCartManager } from "/core/cart.js";
import { createCartStorage } from "/core/cart-storage.js";
import { createRecoveryManager } from "/core/recovery.js";
import { createCheckoutManager } from "/core/checkout.js";

export async function createFrontendAdapter({
  baseURL = "/api",
  tableId = "unassigned",
  persistCart = false,
  getVerifiedCredentials = () => null
} = {}) {

  const api = createAPIClient({ baseURL });

  const config = createConfigManager(api);
  const menu = createMenuManager(api);

  await config.load();
  await menu.load();

  const cart = createCartManager(menu, config);

  // UNIVERSAL_CART_PERSISTENCE_V1

  const cartStorage = persistCart
    ? createCartStorage({
        restaurantId: config.getRestaurant().id,
        tableId
      })
    : null;

  if (cartStorage) {
    for (const saved of cartStorage.load()) {
      try {
        if (menu.isAvailable(saved.item_id)) {
          cart.setQuantity(
            saved.item_id,
            saved.quantity
          );
        }
      } catch (error) {
        console.warn(
          "Saved cart item rejected:",
          saved.item_id
        );
      }
    }

    cartStorage.save(cart.getItems());
  }

  // UNIVERSAL_LIVE_CHECKOUT_V1

  const restaurantId = config.getRestaurant().id;
  const orderTableId = /^[0-9]{2}$/.test(String(tableId))
    ? "T" + tableId : null;

  let recovery = null;
  let checkoutManager = null;

  function authorization() {
    try {
      const c = getVerifiedCredentials();
      return c &&
        c.restaurantId === restaurantId &&
        c.tableId === orderTableId &&
        /^[A-Za-z0-9_-]{43}$/.test(c.qrToken || "")
        ? c : null;
    } catch {
      return null;
    }
  }

  if (orderTableId && cartStorage) {
    try {
      const storage = globalThis.sessionStorage;

      if (!cartStorage.isAvailable()) {
        throw new Error("Storage unavailable");
      }

      recovery = createRecoveryManager({
        restaurantId,
        tableId: orderTableId,
        storage
      });

      checkoutManager = createCheckoutManager({
        api: {
          async placeOrder(payload) {
            const c = authorization();

            if (!c || payload.table !== orderTableId) {
              throw new Error("Table verification required");
            }

            return api.placeOrder({
              ...payload,
              restaurant_id: restaurantId,
              qr_token: c.qrToken
            });
          }
        },
        cart,
        config,
        recovery,

        async saveConfirmation(confirmation) {
          const key = [
            "smart-dining:confirmation:v1",
            encodeURIComponent(restaurantId),
            encodeURIComponent(orderTableId),
            confirmation.request_id
          ].join(":");

          const value = JSON.stringify(confirmation);

          storage.setItem(key, value);

          if (storage.getItem(key) !== value) return false;
          if (!cartStorage.clear()) return false;

          cart.clear();
          return true;
        }
      });

    } catch {
      checkoutManager = null;
    }
  }

  function getCheckoutState() {
    const authorized = !!authorization();
    const enabled = config.isEnabled("ordering");

    let pending = false;
    let recoveryError = false;

    try {
      pending = recovery ? recovery.hasPending() : false;
    } catch {
      recoveryError = true;
    }

    const busy = checkoutManager?.isBusy() === true;
    const summary = cart.getSummary();

    const cartLimitOk =
      summary.total_quantity <= 100 &&
      summary.items.every(i => i.quantity <= 20);

    const available = !!checkoutManager && !recoveryError;
    const ready = available && authorized && enabled && !busy;

    return {
      authorized, enabled, available,
      pending, busy, recoveryError, cartLimitOk,
      canCheckout: ready && !pending &&
        cartLimitOk && summary.can_checkout,
      canRetry: ready && pending
    };
  }

  function assertCartMutable() {
    const state = getCheckoutState();

    if (state.busy || state.pending || state.recoveryError) {
      throw new Error("Resolve the pending order first");
    }
  }

  async function submitOrder(note = "") {
    if (!getCheckoutState().canCheckout) {
      throw new Error("Checkout unavailable");
    }

    if (typeof note !== "string" || note.trim().length > 250) {
      throw new Error("Invalid order note");
    }

    try {
      return await checkoutManager.checkout(note.trim());
    } finally {
      notify();
    }
  }

  async function retryOrder() {
    if (!getCheckoutState().canRetry) {
      throw new Error("Recovery unavailable");
    }

    try {
      return await checkoutManager.retryPending();
    } finally {
      notify();
    }
  }

  function persistCurrentCart() {
    if (cartStorage) {
      cartStorage.save(cart.getItems());
    }
  }

  const listeners = new Set();

  const copy = value =>
    JSON.parse(JSON.stringify(value));

  function getState() {

    return copy({
      ready: true,

      restaurant: config.getRestaurant(),
      theme: config.getTheme(),
      billing: config.getBilling(),
      features: config.getFeatures(),

      menu: {
        items: menu.getItems(),
        categories: menu.getCategories(),
        updated_at: menu.getUpdatedAt()
      },

      cart: {
        items: cart.getItems(),
        summary: cart.getSummary()
      },

      live_order_submission_enabled: getCheckoutState().canCheckout,
      checkout: getCheckoutState()
    });
  }

  function notify() {

    persistCurrentCart();

    for (const listener of listeners) {

      try {
        listener(getState());
      } catch {
        console.error("Frontend listener failed");
      }
    }
  }

  function subscribe(listener) {

    if (typeof listener !== "function") {
      throw new Error("Invalid frontend listener");
    }

    listener(getState());

    listeners.add(listener);

    return () => listeners.delete(listener);
  }

  function getRestaurant() {
    return copy(config.getRestaurant());
  }

  function getTheme() {
    return copy(config.getTheme());
  }

  function getCategories() {
    return copy(menu.getCategories());
  }

  function getItems() {
    return copy(menu.getItems());
  }

  function getItem(id) {
    const item = menu.getItem(id);
    return item ? copy(item) : null;
  }

  function getVisibleItems({
    category = null,
    query = ""
  } = {}) {

    const search = String(query)
      .trim()
      .toLowerCase();

    return copy(
      menu.getItems().filter(item => {

        const categoryMatches =
          category === null ||
          item.category === category;

        const textMatches =
          String(item.item || "")
            .toLowerCase()
            .includes(search) ||
          String(item.description || "")
            .toLowerCase()
            .includes(search);

        return categoryMatches && textMatches;
      })
    );
  }

  function addItem(id, quantity = 1) {
    assertCartMutable();

    cart.addItem(id, quantity);
    notify();

    return getCartSummary();
  }

  function setQuantity(id, quantity) {
    assertCartMutable();

    cart.setQuantity(id, quantity);
    notify();

    return getCartSummary();
  }

  function removeItem(id) {
    assertCartMutable();

    cart.removeItem(id);
    notify();

    return getCartSummary();
  }

  function clearCart() {
    assertCartMutable();

    cart.clear();
    notify();

    return getCartSummary();
  }

  function getQuantity(id) {
    return cart.getQuantity(id);
  }

  function getCartItems() {
    return copy(cart.getItems());
  }

  function getCartSummary() {
    return copy(cart.getSummary());
  }

  function formatCurrency(amount) {
    return config.formatCurrency(amount);
  }

  function isFeatureEnabled(feature) {
    return config.isEnabled(feature);
  }

  async function refreshMenu() {

    await menu.refresh();
    notify();

    return getItems();
  }

  function canSubmitOrder() {

    return getCheckoutState().canCheckout;
  }

  return Object.freeze({

    getState,
    subscribe,

    getRestaurant,
    getTheme,
    getCategories,

    getItems,
    getItem,
    getVisibleItems,
    refreshMenu,

    addItem,
    setQuantity,
    removeItem,
    clearCart,

    getQuantity,
    getCartItems,
    getCartSummary,

    formatCurrency,
    isFeatureEnabled,
    canSubmitOrder,
    getCheckoutState,
    submitOrder,
    retryOrder
  });
}
