/*
 * Universal Smart Dining System
 * Core API Client v1.0
 * Independent of restaurant branding and UI
 */

export class APIError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = "APIError";
    this.status = status;
    this.data = data;
  }
}

export function createAPIClient({
  baseURL = "/webhook",
  timeout = 60000,
  endpoints = {}
} = {}) {

  const base = baseURL.replace(/\/+$/, "");

  const routes = {
    configuration: "/restaurant-config",
    menu: "/menu-data",
    order: "/qr-order",
    orderStatus: "/order-status",
    ...endpoints
  };

  async function request(path, options = {}) {
    const controller = new AbortController();

    const externalSignal = options.signal;
    const abortFromCaller = () => controller.abort();

    if (externalSignal?.aborted) {
      controller.abort();
    } else if (externalSignal) {
      externalSignal.addEventListener(
        "abort", abortFromCaller, { once: true }
      );
    }

    const timer = setTimeout(
      () => controller.abort(),
      timeout
    );

    try {
      const response = await fetch(base + path, {
        method: options.method || "GET",
        headers: {
          Accept: "application/json",
          ...(options.body !== undefined
            ? { "Content-Type": "application/json" }
            : {})
        },
        body: options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
        signal: controller.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error"
      });

      let data;

      try {
        data = await response.json();
      } catch {
        throw new APIError(
          "Invalid server response",
          response.status
        );
      }

      if (!response.ok) {
        throw new APIError(
          typeof data?.error === "string"
            ? data.error
            : "Request failed",
          response.status,
          data
        );
      }

      if (!data || data.success !== true) {
        throw new APIError(
          "Unsuccessful API response",
          response.status,
          data
        );
      }

      return data;

    } catch (error) {
      if (error instanceof APIError) {
        throw error;
      }

      if (error.name === "AbortError") {
        throw new APIError("Request timed out");
      }

      throw new APIError("Unable to reach server");

    } finally {
      clearTimeout(timer);

      if (externalSignal) {
        externalSignal.removeEventListener(
          "abort", abortFromCaller
        );
      }
    }
  }

  return Object.freeze({

    getConfiguration() {
      return request(routes.configuration);
    },

    getMenu() {
      return request(routes.menu);
    },

    getOrderStatus(payload, { signal } = {}) {
      return request(routes.orderStatus, {
        method: "POST",
        body: payload,
        signal
      });
    },

    placeOrder(payload) {
      return request(routes.order, {
        method: "POST",
        body: payload
      });
    }

  });
}
