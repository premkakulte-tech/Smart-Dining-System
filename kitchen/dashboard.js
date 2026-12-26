(() => {
"use strict";
const $ = id => document.getElementById(id);
const states = ["New", "Preparing", "Ready"];
const target = {New: "Preparing", Preparing: "Ready", Ready: "Served"};
const labels = {New: "Start preparing", Preparing: "Mark ready", Ready: "Mark served"};
let csrf = "", generation = 0, polling = false, busy = false, signingOut = false, fresh = false, orders = [], timer = null, noticeTimer = null;
function notice(message, error = false, persistent = false) {
  clearTimeout(noticeTimer);
  $("notice").textContent = message; $("notice").classList.toggle("error", error); $("notice").hidden = !message;
  if (message && !persistent) noticeTimer = setTimeout(() => { $("notice").hidden = true; }, 6500);
}
function connection(message, live = false) {
  $("connection").textContent = message; $("connection").classList.toggle("live", live);
}
function controls() {
  $("refresh").disabled = polling || busy || signingOut;
  $("logout").disabled = busy || signingOut;
  document.querySelectorAll(".action").forEach(b => { b.disabled = busy || signingOut || polling || !fresh; });
}
async function api(path, method = "GET", body = null, token = "") {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  const headers = {Accept:"application/json"};
  if (method === "POST") headers["Content-Type"] = "application/json";
  if (token) headers["X-CSRF-Token"] = token;
  try {
    const response = await fetch("/kitchen/api/" + path, {method, headers, credentials:"same-origin", cache:"no-store", redirect:"error", signal:controller.signal, ...(body === null ? {} : {body:JSON.stringify(body)})});
    let data;
    try { data = await response.json(); } catch (_) { data = {}; }
    if (!response.ok || data.success !== true) {
      const error = new Error(typeof data.error === "string" ? data.error : "Request failed.");
      error.status = response.status; throw error;
    }
    return data;
  } finally { clearTimeout(timeout); }
}
function resetBoard() {
  orders = []; fresh = false; $("last-sync").textContent = "—";
  $("count-total").textContent = "—";
  for (const state of states) {
    const key = state.toLowerCase(); $("count-" + key).textContent = "—"; $("lane-count-" + key).textContent = "—";
    const p = document.createElement("p"); p.className = "empty"; p.textContent = "Waiting for orders…"; $("lane-" + key).replaceChildren(p);
  }
}
function showLogin(message = "") {
  generation++; csrf = ""; polling = false; busy = false; signingOut = false; clearInterval(timer); resetBoard();
  $("board").hidden = true; $("top-actions").hidden = true; $("loading").hidden = true; $("login").hidden = false; $("password").value = "";
  $("login-button").disabled = false; notice(message, Boolean(message)); 
}
function activate(data) {
  if (typeof data.csrf_token !== "string" || !data.csrf_token) throw new Error("Session response is invalid.");
  generation++; csrf = data.csrf_token; polling = false; busy = false; signingOut = false; resetBoard();
  $("login").hidden = true; $("loading").hidden = true; $("board").hidden = false; $("top-actions").hidden = false;
  connection("Connecting"); notice(""); clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, 12000);
  refresh();
}
function age(created) {
  const time = Date.parse(created);
  if (!Number.isFinite(time)) return "Time unavailable";
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (minutes === 0) return "Just now";
  if (minutes < 60) return minutes + " min ago";
  return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m ago";
}
function el(tag, cls, value) {
  const node = document.createElement(tag); if (cls) node.className = cls; if (value !== undefined) node.textContent = value; return node;
}
function ticket(order) {
  const card = el("article","ticket"), head = el("div","ticket-head");
  const title = el("h3","", "Table " + order.table); head.append(title,el("span","elapsed",age(order.created_at))); card.append(head);
  card.append(el("span","ticket-id",order.order_id));
  card.append(el("p","items",order.items_text || "Items not provided"));
  if (order.note && order.note.trim()) card.append(el("p","note","Note: " + order.note));
  const button = el("button","action",labels[order.status]); button.type = "button"; button.setAttribute("aria-label",labels[order.status] + " for table " + order.table + ", " + order.order_id);
  button.addEventListener("click", () => update(order, button)); card.append(button); return card;
}
function render() {
  $("count-total").textContent = String(orders.length);
  for (const state of states) {
    const key = state.toLowerCase(), list = orders.filter(o => o.status === state);
    $("count-" + key).textContent = String(list.length); $("lane-count-" + key).textContent = String(list.length);
    $("lane-" + key).replaceChildren(...(list.length ? list.map(ticket) : [el("p","empty","No " + key + " orders")]));
  }
  controls();
}
function checkedOrders(data) {
  if (!Array.isArray(data.orders) || data.restaurant_id !== "cafe88" || data.total_active !== data.orders.length) throw new Error("Unexpected order response.");
  const ids = new Set();
  for (const o of data.orders) {
    if (!o || typeof o.order_id !== "string" || !o.order_id || ids.has(o.order_id) || typeof o.table !== "string" || !o.table || !states.includes(o.status)) throw new Error("Unexpected order record.");
    for (const k of ["items_text","note","created_at"]) if (o[k] != null && typeof o[k] !== "string") throw new Error("Unexpected order field.");
    ids.add(o.order_id);
  }
  return [...data.orders].sort((a,b) => (Date.parse(a.created_at)||0) - (Date.parse(b.created_at)||0));
}
async function refresh() {
  if (!csrf || polling || busy || signingOut) return;
  const g = generation; polling = true; controls();
  try {
    const data = await api("orders");
    if (g !== generation) return;
    orders = checkedOrders(data); fresh = true; $("last-sync").textContent = new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"});
    connection("● Live",true); render();
  } catch (error) {
    if (g !== generation) return;
    if (error.status === 401) { showLogin("Your session ended. Sign in again."); return; }
    fresh = false; connection("Offline · orders may be stale"); notice("Could not refresh orders. Status buttons are disabled until the next successful refresh.",true);
  } finally { if (g === generation) { polling = false; controls(); } }
}
async function update(order, button) {
  if (!csrf || !fresh || busy || polling || signingOut) return;
  const g = generation; busy = true; fresh = false; controls(); button.textContent = "Updating…";
  let message = "", errorFlag = false;
  try {
    const data = await api("update-status","POST",{restaurant_id:"cafe88",order_id:order.order_id,table:order.table,expected_status:order.status,new_status:target[order.status]},csrf);
    if (g !== generation) return;
    if (data.order_id !== order.order_id || data.status !== target[order.status]) throw new Error("Update confirmation did not match.");
    message = "Table " + order.table + " · " + data.status;
  } catch (error) {
    if (g !== generation) return;
    if (error.status === 401) { showLogin("Your session ended. Sign in again."); return; }
    errorFlag = true; message = error.status === 409 ? "Order status changed. Refreshing the board." : "Update not confirmed. Checking the current order status before you retry.";
  } finally {
    if (g === generation) { busy = false; button.textContent = labels[order.status]; controls(); }
  }
  if (g === generation) { notice(message,errorFlag); await refresh(); }
}
$("login-form").addEventListener("submit",async event => {
  event.preventDefault(); const g = generation; $("login-button").disabled = true; notice("");
  const password = $("password").value; $("password").value = "";
  try {
    const data = await api("login","POST",{username:$("username").value,password});
    if (g === generation) activate(data);
  } catch (error) {
    if (g === generation) notice(error.status === 401 ? "Incorrect username or password." : error.status === 429 ? "Too many attempts. Please wait and try again." : "Could not sign in. Check the kitchen server.",true);
  } finally { if (g === generation) $("login-button").disabled = false; }
});
$("refresh").addEventListener("click",refresh);
$("logout").addEventListener("click",async () => {
  if (!csrf || busy || signingOut) return;
  signingOut = true; const g = generation; controls();
  try { await api("logout","POST",{},csrf); if (g === generation) showLogin(); }
  catch (error) {
    if (g !== generation) return;
    if (error.status === 401) showLogin();
    else { signingOut = false; controls(); notice("Sign out could not be confirmed. Try again before leaving this device.",true,true); }
  }
});
document.addEventListener("visibilitychange",() => { if (!document.hidden) refresh(); });
(async () => {
  try { activate(await api("session")); }
  catch (error) { showLogin(error.status === 401 ? "" : "Could not check the session. Try signing in."); }
})();
})();
