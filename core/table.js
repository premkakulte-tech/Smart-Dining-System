/*
 * Universal Smart Dining System
 * Table Identification Manager v2.0
 */

export function resolveTableContext(
  search = globalThis.location?.search ?? ""
) {

  const params = new URLSearchParams(search);
  const values = params.getAll("table");

  function invalid(reason) {
    return Object.freeze({
      tableId: "unassigned",
      assigned: false,
      verified: false,
      source: "none",
      reason
    });
  }

  if (values.length === 0) {
    return invalid("missing_table");
  }

  if (values.length !== 1) {
    return invalid("duplicate_table");
  }

  const raw = values[0].trim();

  if (!/^[0-9]{1,3}$/.test(raw)) {
    return invalid("invalid_table");
  }

  const number = Number(raw);

  if (
    !Number.isInteger(number) ||
    number < 1 ||
    number > 999
  ) {
    return invalid("invalid_table");
  }

  return Object.freeze({
    tableId: String(number).padStart(2, "0"),
    assigned: true,
    verified: false,
    source: "url",
    reason: null
  });
}


export async function verifyTableContext(
  restaurantId,
  {
    search = globalThis.location?.search ?? "",
    hash = globalThis.location?.hash ?? "",
    fetchImpl = (...args) => globalThis.fetch(...args)
  } = {}
) {
  const context = resolveTableContext(search);

  const reject = reason => Object.freeze({
    ...context,
    verified: false,
    reason
  });

  if (!context.assigned) return context;

  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const tokens = params.getAll("token");

  if (tokens.length === 0) {
    return reject("missing_token");
  }

  if (
    tokens.length !== 1 ||
    !/^[A-Za-z0-9_-]{43}$/.test(tokens[0])
  ) {
    return reject("invalid_token");
  }

  if (
    typeof restaurantId !== "string" ||
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(restaurantId)
  ) {
    return reject("invalid_restaurant");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);

  try {
    const response = await fetchImpl("/api/verify-table", {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        restaurant_id: restaurantId,
        table_id: context.tableId,
        token: tokens[0]
      })
    });

    if (!response.ok) {
      return reject(
        response.status === 400 || response.status === 403
          ? "verification_failed"
          : "verification_unavailable"
      );
    }

    const result = await response.json();

    if (
      response.status !== 200 ||
      result.success !== true ||
      result.verified !== true ||
      result.restaurant_id !== restaurantId ||
      result.table_id !== "T" + context.tableId
    ) {
      return reject("verification_failed");
    }

    return Object.freeze({
      ...context,
      verified: true,
      source: "qr",
      restaurantId,
      reason: null
    });

  } catch {
    return reject("verification_unavailable");
  } finally {
    clearTimeout(timer);
  }
}
