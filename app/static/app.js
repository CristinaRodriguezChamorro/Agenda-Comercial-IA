"use strict";

const $ = id => document.getElementById(id);
const slotLabels = {morning: "Por la mañana", afternoon: "Por la tarde", unknown: "No se sabe"};
const statusLabels = {pending: "Pendiente", prepared: "Preparado", delivered: "Entregado"};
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
const state = {orders: [], view: "pending", search: "", editingId: null, authenticated: false, loaded: false, loadError: ""};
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
  state.view = "pending";
  state.search = "";
  state.loaded = false;
  state.loadError = "";
  $("search").value = "";
  if ($("order-dialog").open) $("order-dialog").close();
  $("orders").replaceChildren();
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
    state.loaded = true;
    state.loadError = "";
    render();
  } catch (error) {
    if (state.authenticated && sequence === loadSequence) {
      state.loadError = error.message;
      render();
    }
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
  state.search = "";
  $("search").value = "";
  render();
}

function render() {
  if (!state.authenticated) return;
  const history = state.view === "history";
  document.querySelectorAll("[data-view]").forEach(node => {
    node.classList.toggle("active", node.dataset.view === state.view);
    node.setAttribute("aria-current", node.dataset.view === state.view ? "page" : "false");
  });
  const today = todayISO();
  const outstanding = state.orders.filter(o => o.status === "pending" || o.status === "prepared");
  const overdue = outstanding.filter(o => o.pickup_date < today);
  $("nav-count").textContent = state.loaded ? outstanding.length : "—";
  $("page-title").textContent = history ? "Pedidos entregados" : "Pedidos pendientes";

  const notice = $("notice");
  notice.hidden = !overdue.length || history;
  notice.textContent = overdue.length === 1 ? "1 pedido sin entregar de una fecha anterior." :
    overdue.length + " pedidos sin entregar de fechas anteriores.";

  const loadError = $("load-error");
  loadError.hidden = !state.loadError;
  loadError.replaceChildren();
  if (state.loadError) {
    loadError.append(document.createTextNode("No se pudo actualizar la lista. " + state.loadError + " "),
      button("Reintentar", "", reload));
  }
  if (!state.loaded) {
    $("list-caption").textContent = state.loadError ? "No se han podido consultar los pedidos." : "Cargando pedidos…";
    $("orders").replaceChildren();
    return;
  }

  let rows = history ? state.orders.filter(o => o.status === "delivered") : outstanding;
  const slotOrder = {morning: 0, afternoon: 1, unknown: 2};
  rows = rows.slice().sort((a,b) => (history ? b.pickup_date.localeCompare(a.pickup_date) : a.pickup_date.localeCompare(b.pickup_date)) ||
    slotOrder[a.slot] - slotOrder[b.slot] || a.id - b.id);
  const query = normalize(state.search);
  if (query) rows = rows.filter(o => normalize([o.client, ...o.items.map(i => i.product)].join(" ")).includes(query));
  $("list-caption").textContent = query ? rows.length + " de " + (history ? state.orders.length - outstanding.length : outstanding.length) + " pedidos" :
    rows.length + (rows.length === 1 ? " pedido" : " pedidos");
  renderOrders(rows, history, today);
}

function dateHeading(date, count, history, today) {
  // El histórico conserva la fecha original, nunca muestra avisos ni urgencia.
  const relative = history ? "" : date === today ? "Hoy" :
    date === shiftDate(today, 1) ? "Mañana" : date < today ? "Fecha pasada" : "";
  const heading = el("div", "date-group-header" +
    (history ? " history" : date < today ? " overdue" : ""));
  const dateInfo = el("div", "date-group-info");
  const time = el("time", "date-heading", dateFormatter.format(parseDate(date)));
  time.dateTime = date;
  dateInfo.append(time);
  if (relative) dateInfo.append(el("span", "relative-date", relative));
  const label = history ? (count === 1 ? " entregado" : " entregados") : (count === 1 ? " pendiente" : " pendientes");
  heading.append(dateInfo, el("span", "date-group-count", count + label));
  return heading;
}

function renderOrders(rows, history, today) {
  const container = $("orders");
  container.replaceChildren();
  if (!rows.length) {
    const empty = el("div", "empty");
    empty.append(el("div", "empty-symbol", "✓"));
    let title = history ? "Aún no hay pedidos entregados" : "No hay pedidos pendientes";
    let description = history ? "Los pedidos aparecerán aquí al marcarlos como entregados." :
      "Los nuevos pedidos se mostrarán aquí, ordenados por fecha de recogida.";
    if (state.search) {
      title = "No hay coincidencias";
      description = "Prueba con otro cliente o producto.";
    }
    empty.append(el("h3", "", title), el("p", "muted", description));
    container.append(empty);
    return;
  }

  const groups = new Map();
  for (const order of rows) {
    if (!groups.has(order.pickup_date)) groups.set(order.pickup_date, []);
    groups.get(order.pickup_date).push(order);
  }
  for (const [date, orders] of groups) {
    const group = el("section", "date-group");
    group.append(dateHeading(date, orders.length, history, today));
    for (const order of orders) group.append(orderCard(order));
    container.append(group);
  }
}

function orderCard(order) {
  const card = el("article", "order-card");
  card.dataset.orderId = order.id;
  const top = el("div", "order-top");
  const identity = el("div", "order-identity");
  identity.append(el("h3", "client-name", order.client),
    el("span", "order-slot", "Franja de recogida: " + slotLabels[order.slot]));
  top.append(identity);
  if (order.status === "delivered") top.append(el("span", "status delivered", statusLabels.delivered));
  else if (order.status === "prepared") top.append(el("span", "status prepared", statusLabels.prepared));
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
  if (order.status !== "delivered") actions.append(button("Marcar entregado", "primary small action-next", () => updateStatus(order, "delivered")));
  else actions.append(button("Volver a pendientes", "secondary small action-next", () => updateStatus(order, "pending")));
  card.append(actions);
  return card;
}

async function updateStatus(order, status) {
  if (mutating) return;
  mutating = true;
  try {
    const updated = await api("/api/orders/" + order.id + "/status", "PATCH", {status});
    // El servidor ya ha confirmado la escritura. Actualizar ahora evita que
    // un GET lento o fallido deje visible un aviso de un pedido entregado.
    if (!state.authenticated) return;
    loadSequence++;
    state.orders = state.orders.map(existing => existing.id === updated.id ? updated : existing);
    render();
    await reload();
    notify(status === "delivered" ? "Pedido entregado. Puedes consultarlo en el historial." : "Pedido devuelto a pendientes.");
  } catch (error) { notify(error.message, true); } finally { mutating = false; }
}

async function deleteOrder(order) {
  if (mutating || !confirm("¿Borrar definitivamente el pedido de " + order.client + "?")) return;
  mutating = true;
  try {
    await api("/api/orders/" + order.id, "DELETE");
    if (!state.authenticated) return;
    loadSequence++;
    state.orders = state.orders.filter(existing => existing.id !== order.id);
    render();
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
  $("pickup-date").value = order?.pickup_date || "";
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
    setView(data.status === "delivered" ? "history" : "pending");
    await reload();
    const dateText = dateFormatter.format(parseDate(data.pickup_date));
    notify((editing ? "Cambios guardados. Recogida: " : "Pedido guardado para el ") + dateText + " · " + slotLabels[data.slot] + ".");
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
$("brand-home").addEventListener("click", event => { event.preventDefault(); setView("pending"); });
document.querySelectorAll("[data-view]").forEach(node => node.addEventListener("click", () => setView(node.dataset.view)));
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
