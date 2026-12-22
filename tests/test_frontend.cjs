/* Dependency-free DOM simulation for the list rendering and form defaults.
   This does not replace a real browser end-to-end/visual test. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.join(__dirname, "..", "app", "static");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

class Node {
  constructor(tag = "") {
    this.tag = tag; this.children = []; this.textContent = ""; this.value = "";
    this.className = ""; this.dataset = {}; this.hidden = false; this.handlers = {};
    this.classList = { toggle() {} };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; this.textContent = ""; }
  addEventListener(event, fn) { this.handlers[event] = fn; }
  setAttribute() {}
  focus() {}
  reset() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelectorAll(selector) { return all(this, child => child.className.split(" ").includes(selector.slice(1))); }
}
function all(node, predicate) {
  return node.children.flatMap(child => child instanceof Node ?
    [...(predicate(child) ? [child] : []), ...all(child, predicate)] : []);
}
const nodes = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Node()]));
const nav = ["pending", "history"].map(view => Object.assign(new Node("button"), {dataset: {view}}));
const document = {
  getElementById(id) { assert.ok(nodes[id], "Missing element: " + id); return nodes[id]; },
  createElement: tag => new Node(tag),
  createTextNode: text => text,
  querySelectorAll: selector => selector === "[data-view]" ? nav : [],
  addEventListener() {}
};
assert.equal((html.match(/<button[^>]+id="new-order"/g) || []).length, 1);
assert.ok(!html.includes("Pedidos del día"));
const context = vm.createContext({document, console, Intl, Date, setTimeout: () => 1,
  clearTimeout() {}, setInterval() {}, fetch: () => new Promise(() => {}), confirm: () => true});
vm.runInContext(fs.readFileSync(path.join(root,"app.js"),"utf8"), context);
const future = "2099-12-24";
const past = "2020-12-01";
const sample = [
  {id: 1, client: "Marta", pickup_date: future, slot: "morning", status: "pending", items: [{product:"Pollo",quantity:"2 kg",preparation:""}], notes:""},
  {id: 2, client: "Ana", pickup_date: past, slot: "unknown", status: "prepared", items: [{product:"Ternera",quantity:"3 kg",preparation:""}], notes:""},
  {id: 3, client: "Luis", pickup_date: future, slot: "afternoon", status: "delivered", items: [{product:"Cerdo",quantity:"1 kg",preparation:""}], notes:""}
];
context.sample = sample;
vm.runInContext("state.authenticated=true; state.loaded=true; state.orders=sample; render()",context);
const groups = nodes.orders.children;
assert.equal(groups.length, 2);
assert.equal(all(groups[0], n => n.tag === "time")[0].dateTime, past);
assert.equal(all(groups[1], n => n.tag === "time")[0].dateTime, future);
assert.equal(all(nodes.orders,n => n.tag === "button" && n.textContent === "Marcar entregado").length,2);
assert.equal(nodes["nav-count"].textContent, 2);
assert.equal(nodes.notice.hidden, false);
vm.runInContext('setView("history")',context);
assert.equal(nodes.orders.children.length, 1);
assert.equal(all(nodes.orders,n => n.className === "client-name")[0].textContent,"Luis");
assert.equal(all(nodes.orders,n => n.textContent === "Volver a pendientes").length,1);
vm.runInContext('setView("pending"); state.search="pollo"; render()',context);
assert.equal(nodes.orders.children.length, 1);
assert.equal(all(nodes.orders,n => n.className === "client-name")[0].textContent,"Marta");
vm.runInContext("openOrder()",context);
assert.equal(nodes["pickup-date"].value, "");
assert.equal(nodes.slot.value, "unknown");
assert.equal(nodes.status.value, "pending");
vm.runInContext("openOrder(sample[0])",context);
assert.equal(nodes["pickup-date"].value, future);
vm.runInContext('state.loaded=false; state.loadError="Error de prueba"; render()',context);
assert.equal(nodes["load-error"].hidden,false);
assert.equal(nodes.orders.children.length,0);
console.log("Frontend: lista de pendientes, orden por fecha, historial, búsqueda, formulario y errores verificados.");
