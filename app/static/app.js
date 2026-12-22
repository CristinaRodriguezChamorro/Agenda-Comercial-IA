"use strict";

const $ = id => document.getElementById(id);
const slotLabels = {morning: "Mañana", afternoon: "Tarde", unknown: "No se sabe"};
const statusLabels = {pending: "Por preparar", prepared: "Preparado", delivered: "Entregado"};
const zone = "Europe/Madrid";
const isoFormatter = new Intl.DateTimeFormat("en-CA", {timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit"});
const dateFormatter = new Intl.DateTimeFormat("es-ES", {weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC"});
const todayISO = () => {
  const parts = Object.fromEntries(isoFormatter.formatToParts(new Date()).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join("-");
};
const parseDate = iso => new Date(iso + "T12:00:00Z");
const shiftDate = (iso, amount) => {
  const date = parseDate(iso);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};
const normalize = text => text.trim().toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const clientKey = text => text.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");
const state = {orders: [], view: "agenda", date: todayISO(), filter: "all", search: "", editingId: null, authenticated: false};
let toastTimer;
let loadSequence = 0;
let mutating = false;

function el(tag, classes, content) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (content !== undefined && content !== null) node.textContent = content;
  return node;
}

function button(label, classes, action) {
  const node = el("button", classes, label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

async function api(path, method = "GET", data, allowUnauthorized = false) {
  const options = {method, credentials: "same-origin", cache: "no-store", headers: {}};
  if (method !== "GET") options.headers["X-Agenda-Request"] = "1";
  if (data !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("No se pudo conectar. Comprueba tu conexión e inténtalo de nuevo.");
  }
  if (response.status === 401 && !allowUnauthorized) {
    showLogin("Tu sesión ha caducado. Vuelve a entrar.");
    throw new Error("Tu sesión ha caducado.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.detail === "string" ? body.detail :
      response.status === 422 ? "Revisa los campos obligatorios y las cantidades." : "No se pudo realizar la operación.");
  }
  return response.status === 204 ? null : response.json();
}

function showLogin(message = "") {
  state.authenticated = false;
  loadSequence++;
  state.orders = [];
  if ($("order-dialog").open) $("order-dialog").close();
  $("orders").replaceChildren();
  $("prep-list").replaceChildren();
  $("known-clients").replaceChildren();
  $("order-form").reset();
  $("items").replaceChildren();
  $("loading").hidden = true;
  $("workspace").hidden = true;
  $("login-view").hidden = false;
  $("login-error").textContent = message;
  $("password").value = "";
  $("password").focus();
}

async function showWorkspace() {
  state.authenticated = true;
  $("loading").hidden = true;
  $("login-view").hidden = true;
  $("workspace").hidden = false;
  render();
  await reload();
}

async function reload() {
  const sequence = ++loadSequence;
  try {
    const orders = await api("/api/orders");
    if (sequence !== loadSequence || !state.authenticated) return;
    state.orders = orders;
    render();
  } catch (error) {
    if (state.authenticated && sequence === loadSequence) notify(error.message, true);
  }
}

function notify(message, failure = false) {
  const node = $("toast");
  node.textContent = message;
  node.classList.toggle("failure", failure);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4500);
}

function setView(view) {
  state.view = view;
  state.filter = "all";
  state.search = "";
  $("search").value = "";
  render();
}

function selectDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parseDate(date).getTime())) return;
  state.date = date;
  state.view = "agenda";
  state.filter = "all";
  render();
}

function renderDate() {
  const date = parseDate(state.date);
  const parts = Object.fromEntries(dateFormatter.formatToParts(date).map(p => [p.type, p.value]));
  $("date-day").textContent = parts.day;
  $("date-weekday").textContent = parts.weekday;
  $("date-month").textContent = parts.month;
  $("date-year").textContent = parts.year;
  const today = todayISO();
  $("relative-day").textContent = state.date === today ? "Hoy" : state.date === shiftDate(today, 1) ? "Mañana" :
    state.date === shiftDate(today, -1) ? "Ayer" : state.date < today ? "Fecha pasada" : "Próxima recogida";
  $("select-date").value = state.date;
}

function render() {
  if (!state.authenticated) return;
  const agenda = state.view === "agenda";
  $("date-section").hidden = !agenda;
  $("filter-row").hidden = !agenda;
  $("prep-panel").hidden = !agenda;
  $("content-layout").classList.toggle("full", !agenda);
  document.querySelectorAll("[data-view]").forEach(node => {
    node.classList.toggle("active", node.dataset.view === state.view);
    node.setAttribute("aria-current", node.dataset.view === state.view ? "page" : "false");
  });
  document.querySelectorAll("[data-filter]").forEach(node => {
    node.classList.toggle("active", node.dataset.filter === state.filter);
    node.setAttribute("aria-pressed", String(node.dataset.filter === state.filter));
  });

  const dayOrders = state.orders.filter(o => o.pickup_date === state.date);
  const outstanding = state.orders.filter(o => o.status !== "delivered");
  const overdue = outstanding.filter(o => o.pickup_date < todayISO());
  $("nav-count").textContent = outstanding.length;
  $("pending-count").textContent = dayOrders.filter(o => o.status === "pending").length;
  $("prepared-count").textContent = dayOrders.filter(o => o.status === "prepared").length;
  $("delivered-count").textContent = dayOrders.filter(o => o.status === "delivered").length;
  renderDate();
  renderPrep(dayOrders);

  const notice = $("notice");
  notice.hidden = !overdue.length || state.view === "history";
  notice.replaceChildren();
  if (!notice.hidden) {
    notice.append(document.createTextNode(overdue.length === 1 ? "Hay un pedido de una fecha anterior sin entregar. " :
      "Hay " + overdue.length + " pedidos de fechas anteriores sin entregar. "));
    if (state.view !== "upcoming") notice.append(button("Ver pendientes", "", () => setView("upcoming")));
  }

  let rows;
  if (agenda) {
    $("page-title").textContent = "Agenda de recogidas";
    $("page-description").textContent = "Organiza lo que hay que preparar y entregar.";
    $("list-title").textContent = "Pedidos del día";
    rows = dayOrders.filter(o => state.filter === "all" || o.slot === state.filter);
  } else if (state.view === "upcoming") {
    $("page-title").textContent = "Pedidos pendientes";
    $("page-description").textContent = "Todos los pedidos que aún no se han entregado.";
    $("list-title").textContent = "Próximas recogidas";
    rows = outstanding;
  } else {
    $("page-title").textContent = "Historial de pedidos";
    $("page-description").textContent = "Consulta las recogidas realizadas y busca por cliente.";
    $("list-title").textContent = "Pedidos entregados";
    rows = state.orders.filter(o => o.status === "delivered").sort((a, b) => b.pickup_date.localeCompare(a.pickup_date));
  }
  const query = normalize(state.search);
  if (query) rows = rows.filter(o => normalize([o.client, ...o.items.map(i => i.product)].join(" ")).includes(query));
  $("list-caption").textContent = rows.length + (rows.length === 1 ? " pedido" : " pedidos");
  renderOrders(rows);
}

function renderPrep(dayOrders) {
  const container = $("prep-list");
  container.replaceChildren();
  const products = new Map();
  for (const order of dayOrders.filter(o => o.status === "pending")) {
    for (const item of order.items) {
      const key = clientKey(item.product);
      if (!products.has(key)) products.set(key, {name: item.product, entries: []});
      products.get(key).entries.push({quantity: item.quantity, client: order.client, preparation: item.preparation, slot: order.slot});
    }
  }
  if (!products.size) {
    container.append(el("p", "muted prep-empty", "No hay productos pendientes de preparar."));
    return;
  }
  for (const product of products.values()) {
    const group = el("div", "prep-item");
    group.append(el("strong", "", product.name));
    for (const entry of product.entries) {
      const text = entry.quantity + " · " + entry.client + " · " + slotLabels[entry.slot] +
        (entry.preparation ? " · " + entry.preparation : "");
      group.append(el("div", "prep-detail", text));
    }
    container.append(group);
  }
}

function renderOrders(rows) {
  const container = $("orders");
  container.replaceChildren();
  if (!rows.length) {
    const empty = el("div", "empty");
    empty.append(el("div", "empty-symbol", "▦"));
    let title = "No hay pedidos para esta fecha", description = "Cuando añadas un pedido, aparecerá aquí.";
    if (state.search || state.filter !== "all") {
      title = "No hay coincidencias"; description = "Prueba con otro cliente, producto o franja.";
    } else if (state.view === "upcoming") {
      title = "No hay pedidos pendientes"; description = "Las nuevas recogidas aparecerán en esta lista.";
    } else if (state.view === "history") {
      title = "Aún no hay pedidos entregados"; description = "Los pedidos aparecerán aquí al marcarlos como entregados.";
    }
    empty.append(el("h3", "", title), el("p", "muted", description));
    if (state.view !== "history" && !state.search && state.filter === "all") empty.append(button("+ Nuevo pedido", "primary", () => openOrder()));
    container.append(empty);
    return;
  }
  const groups = new Map();
  for (const order of rows) {
    if (!groups.has(order.pickup_date)) groups.set(order.pickup_date, new Map());
    const clients = groups.get(order.pickup_date);
    const key = clientKey(order.client);
    if (!clients.has(key)) clients.set(key, []);
    clients.get(key).push(order);
  }
  for (const [date, clients] of groups) {
    if (state.view !== "agenda") {
      const heading = el("h3", "date-heading", dateFormatter.format(parseDate(date)));
      container.append(heading);
    }
    for (const orders of clients.values()) {
      const heading = el("h3", "client-heading", orders[0].client);
      if (orders.length > 1) heading.append(el("span", "", orders.length + " pedidos"));
      container.append(heading);
      for (const order of orders) container.append(orderCard(order));
    }
  }
}

function orderCard(order) {
  const card = el("article", "order-card");
  card.dataset.orderId = order.id;
  const top = el("div", "order-top");
  top.append(el("span", "order-slot", "Recogida · " + slotLabels[order.slot]), el("span", "status " + order.status, statusLabels[order.status]));
  card.append(top);
  const products = el("div", "products");
  for (const item of order.items) {
    const row = el("div", "product-row");
    const detail = el("div", "");
    detail.append(el("div", "product-name", item.product));
    if (item.preparation) detail.append(el("div", "product-prep", item.preparation));
    row.append(el("span", "product-quantity", item.quantity), detail);
    products.append(row);
  }
  card.append(products);
  if (order.notes) card.append(el("p", "order-notes", order.notes));
  const actions = el("div", "order-actions");
  actions.append(button("Editar", "action-link", () => openOrder(order)),
    button("Borrar", "action-link action-delete", () => deleteOrder(order)));
  if (order.status === "pending") actions.append(button("Marcar preparado", "secondary small action-next", () => updateStatus(order, "prepared")));
  if (order.status === "prepared") actions.append(button("Marcar entregado", "primary small action-next", () => updateStatus(order, "delivered")));
  card.append(actions);
  return card;
}

async function updateStatus(order, status) {
  if (mutating) return;
  mutating = true;
  try {
    await api("/api/orders/" + order.id + "/status", "PATCH", {status});
    await reload();
    notify("Pedido actualizado.");
  } catch (error) { notify(error.message, true); } finally { mutating = false; }
}

async function deleteOrder(order) {
  if (mutating || !confirm("¿Borrar definitivamente el pedido de " + order.client + "?")) return;
  mutating = true;
  try {
    await api("/api/orders/" + order.id, "DELETE");
    await reload();
    notify("Pedido borrado.");
  } catch (error) { notify(error.message, true); } finally { mutating = false; }
}

function itemField(labelText, className, value, placeholder, maxLength, required, isTextarea = false) {
  const wrapper = el("label", "");
  wrapper.append(document.createTextNode(labelText));
  const input = el(isTextarea ? "textarea" : "input", className);
  input.value = value || "";
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  input.required = required;
  if (isTextarea) input.rows = 2;
  wrapper.append(input);
  return wrapper;
}

function addItem(item = {}) {
  if ($("items").children.length >= 40) return;
  const row = el("div", "item-fields");
  const main = el("div", "item-main");
  const remove = button("×", "remove-item", () => {
    row.remove();
    syncRemove();
  });
  remove.setAttribute("aria-label", "Quitar producto");
  main.append(itemField("Producto", "item-product", item.product, "Ej. Pollo", 160, true),
    itemField("Cantidad", "item-quantity", item.quantity, "Ej. 2 kg", 80, true), remove);
  const prep = itemField("Preparación (opcional)", "item-preparation", item.preparation, "Ej. Fileteado", 500, false);
  prep.className = "prep-field";
  row.append(main, prep);
  $("items").append(row);
  syncRemove();
}

function syncRemove() {
  const rows = $("items").querySelectorAll(".remove-item");
  rows.forEach(node => { node.disabled = rows.length === 1; });
  $("add-item").disabled = rows.length >= 40;
}

function openOrder(order = null) {
  const form = $("order-form");
  form.reset();
  $("form-error").textContent = "";
  state.editingId = order?.id ?? null;
  $("dialog-title").textContent = order ? "Editar pedido" : "Nuevo pedido";
  $("save-order").textContent = order ? "Guardar cambios" : "Guardar pedido";
  $("client").value = order?.client || "";
  $("pickup-date").value = order?.pickup_date || (state.view === "agenda" ? state.date : todayISO());
  $("slot").value = order?.slot || "unknown";
  $("status").value = order?.status || "pending";
  $("notes").value = order?.notes || "";
  $("items").replaceChildren();
  for (const item of order?.items || [{}]) addItem(item);
  $("known-clients").replaceChildren(...Array.from(new Set(state.orders.map(o => o.client))).sort((a,b) => a.localeCompare(b,"es")).map(name => {
    const option = el("option", ""); option.value = name; return option;
  }));
  $("order-dialog").showModal();
  $("client").focus();
}

$("order-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (mutating) return;
  const data = {
    client: $("client").value.trim(),
    pickup_date: $("pickup-date").value,
    slot: $("slot").value,
    status: $("status").value,
    notes: $("notes").value.trim(),
    items: Array.from($("items").children).map(row => ({
      product: row.querySelector(".item-product").value.trim(),
      quantity: row.querySelector(".item-quantity").value.trim(),
      preparation: row.querySelector(".item-preparation").value.trim()
    }))
  };
  if (!data.client || data.items.some(i => !i.product || !i.quantity)) {
    $("form-error").textContent = "Completa el cliente, el producto y la cantidad."; return;
  }
  const editing = state.editingId;
  mutating = true;
  $("save-order").disabled = true;
  $("form-error").textContent = "";
  try {
    await api(editing ? "/api/orders/" + editing : "/api/orders", editing ? "PUT" : "POST", data);
    $("order-dialog").close();
    state.search = "";
    $("search").value = "";
    selectDate(data.pickup_date);
    await reload();
    notify(editing ? "Cambios guardados." : "Pedido guardado.");
  } catch (error) {
    $("form-error").textContent = error.message;
  } finally { mutating = false; $("save-order").disabled = false; }
});

$("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const submit = $("login-form").querySelector("button");
  submit.disabled = true;
  $("login-error").textContent = "";
  try {
    await api("/api/login", "POST", {password: $("password").value}, true);
    $("password").value = "";
    await showWorkspace();
  } catch (error) { $("login-error").textContent = error.message; }
  finally { submit.disabled = false; }
});
$("logout").addEventListener("click", async () => {
  try { await api("/api/logout", "POST", undefined, true); showLogin(); }
  catch (error) { notify(error.message, true); }
});
$("brand-home").addEventListener("click", event => { event.preventDefault(); setView("agenda"); });
document.querySelectorAll("[data-view]").forEach(node => node.addEventListener("click", () => setView(node.dataset.view)));
document.querySelectorAll("[data-filter]").forEach(node => node.addEventListener("click", () => { state.filter = node.dataset.filter; render(); }));
$("prev-day").addEventListener("click", () => selectDate(shiftDate(state.date, -1)));
$("next-day").addEventListener("click", () => selectDate(shiftDate(state.date, 1)));
$("today").addEventListener("click", () => selectDate(todayISO()));
$("select-date").addEventListener("change", event => selectDate(event.target.value));
$("search").addEventListener("input", event => { state.search = event.target.value; render(); });
$("new-order").addEventListener("click", () => openOrder());
$("close-dialog").addEventListener("click", () => $("order-dialog").close());
$("cancel-dialog").addEventListener("click", () => $("order-dialog").close());
$("add-item").addEventListener("click", () => addItem());
$("order-dialog").addEventListener("cancel", event => { if (mutating) event.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && state.authenticated && !mutating) reload(); });
setInterval(() => { if (state.authenticated && !document.hidden && !mutating) reload(); }, 30000);

(async () => {
  try {
    const session = await api("/api/session", "GET", undefined, true);
    if (session.authenticated) await showWorkspace();
    else showLogin();
  } catch (error) { showLogin(error.message); }
})();
