/*
 * Universal Smart Dining System
 * Restaurant Configuration Manager v1.0
 * Independent of restaurant design and branding
 */

export function createConfigManager(api) {

  if (!api || typeof api.getConfiguration !== "function") {
    throw new Error("Invalid API client");
  }

  let configuration = null;

  async function load() {
    const data = await api.getConfiguration();

    if (
      data.success !== true ||
      !data.restaurant?.id ||
      !data.restaurant?.name ||
      !data.theme ||
      !data.billing ||
      !data.features
    ) {
      throw new Error("Invalid restaurant configuration");
    }

    configuration = JSON.parse(JSON.stringify(data));

    return get();
  }

  function get() {
    if (!configuration) {
      throw new Error("Configuration not loaded");
    }

    return JSON.parse(JSON.stringify(configuration));
  }

  function getRestaurant() {
    return get().restaurant;
  }

  function getTheme() {
    return get().theme;
  }

  function getBilling() {
    return get().billing;
  }

  function getFeatures() {
    return get().features;
  }

  function isEnabled(feature) {
    return get().features[feature] === true;
  }

  function formatCurrency(amount) {
    const config = get();

    if (typeof amount !== "number" ||
        !Number.isFinite(amount)) {
      throw new Error("Invalid amount");
    }

    return new Intl.NumberFormat(
      config.restaurant.language || "en",
      {
        style: "currency",
        currency: config.billing.currency
      }
    ).format(amount);
  }

  function isLoaded() {
    return configuration !== null;
  }

  return Object.freeze({
    load,
    get,
    getRestaurant,
    getTheme,
    getBilling,
    getFeatures,
    isEnabled,
    formatCurrency,
    isLoaded
  });
}
