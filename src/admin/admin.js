"use strict";

const $ = (id) => document.getElementById(id);
let token = "";
let revision = 0;
let dirty = false;
let busy = false;
let discardAction;

function message(text, error = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", error);
  $("message").hidden = !text;
}

function setBusy(value) {
  busy = value;
  $("config-fields").disabled = value;
  for (const id of ["login-button", "admin-token", "save", "reload", "logout", "discard-yes", "discard-no"]) {
    $(id).disabled = value;
  }
}

function markDirty() {
  dirty = true;
  $("save-state").textContent = "Unsaved changes";
}

async function api(method = "GET", body) {
  const response = await fetch("/admin/api/config", {
    method, cache: "no-store", redirect: "error", credentials: "omit",
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

function addRoute(route) {
  const card = $("route-template").content.firstElementChild.cloneNode(true);
  card.dataset.id = route.id;
  for (const [field, label, value] of [
    ["name", "name", route.name], ["prefix", "prefix", route.prefix], ["target", "target", route.targetUrl],
  ]) {
    const input = card.querySelector(`.route-${field}`);
    input.id = `${route.id}-${field}`;
    input.value = value;
    card.querySelector(`.${label}-label`).htmlFor = input.id;
  }
  for (const [field, value] of [["enabled", route.enabled], ["strip", route.stripPrefix]]) {
    const input = card.querySelector(`.route-${field}`);
    input.id = `${route.id}-${field}`;
    input.checked = value;
  }
  const title = card.querySelector(".route-label");
  const updateTitle = () => { title.textContent = card.querySelector(".route-name").value || "New route"; };
  updateTitle();
  card.querySelector(".route-name").addEventListener("input", updateTitle);
  const confirmation = card.querySelector(".delete-confirm");
  card.querySelector(".remove").addEventListener("click", () => { confirmation.hidden = false; });
  card.querySelector(".delete-no").addEventListener("click", () => { confirmation.hidden = true; });
  card.querySelector(".delete-yes").addEventListener("click", () => {
    card.remove();
    $("empty-routes").hidden = $("routes").children.length !== 0;
    markDirty();
  });
  $("routes").append(card);
  $("empty-routes").hidden = true;
}

function render(config) {
  revision = config.revision;
  $("routes").replaceChildren();
  for (const route of config.routes) addRoute(route);
  $("empty-routes").hidden = config.routes.length !== 0;
  $("revision").textContent = `Revision ${revision}`;
  $("new-secret").value = "";
  $("new-secret").type = "password";
  $("toggle-secret").textContent = "Show";
  $("toggle-secret").setAttribute("aria-pressed", "false");
  $("confirm-rotation").checked = false;
  $("discard-confirm").hidden = true;
  discardAction = undefined;
  dirty = false;
  $("save-state").textContent = "All changes saved";
}

async function load() {
  setBusy(true);
  try {
    render(await api());
    $("login-panel").hidden = true;
    $("workspace").hidden = false;
    $("admin-token").value = "";
    message("");
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
}

function logout() {
  token = "";
  revision = 0;
  dirty = false;
  $("config-form").reset();
  $("routes").replaceChildren();
  $("admin-token").value = "";
  $("workspace").hidden = true;
  $("login-panel").hidden = false;
  $("discard-confirm").hidden = true;
  discardAction = undefined;
  message("");
  $("admin-token").focus();
}

function requestDiscard(action, text) {
  if (!dirty) return action();
  discardAction = action;
  $("discard-text").textContent = text;
  $("discard-confirm").hidden = false;
  $("discard-yes").focus();
}

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  token = $("admin-token").value;
  await load();
  if (!$("login-panel").hidden) token = "";
});
$("logout").addEventListener("click", () => requestDiscard(logout, "Discard unsaved changes and sign out?"));
$("reload").addEventListener("click", () => requestDiscard(load, "Reload and discard unsaved changes?"));
$("discard-yes").addEventListener("click", () => {
  const action = discardAction;
  discardAction = undefined;
  $("discard-confirm").hidden = true;
  if (action) action();
});
$("discard-no").addEventListener("click", () => { $("discard-confirm").hidden = true; discardAction = undefined; });
$("config-form").addEventListener("input", markDirty);
$("config-form").addEventListener("change", markDirty);
$("add-route").addEventListener("click", () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const id = "route-" + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  addRoute({ id, name: "", prefix: "", targetUrl: "", enabled: true, stripPrefix: true });
  markDirty();
  document.getElementById(`${id}-name`).focus();
});
$("toggle-secret").addEventListener("click", () => {
  const visible = $("new-secret").type === "password";
  $("new-secret").type = visible ? "text" : "password";
  $("toggle-secret").textContent = visible ? "Hide" : "Show";
  $("toggle-secret").setAttribute("aria-pressed", String(visible));
});
$("generate-secret").addEventListener("click", () => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  $("new-secret").value = Array.from(bytes, (byte) => alphabet[byte & 63]).join("");
  $("confirm-rotation").checked = false;
  markDirty();
  message("Secret generated. Copy it securely to clients before saving.");
});
$("new-secret").addEventListener("input", () => { $("confirm-rotation").checked = false; });
$("config-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const secret = $("new-secret").value;
  if (secret && (!/^[\x20-\x7e]{32}$/.test(secret) || !$("confirm-rotation").checked)) {
    message("Use 32 ASCII characters and confirm clients are ready.", true);
    return;
  }
  const routes = Array.from($("routes").children, (card) => ({
    id: card.dataset.id,
    name: card.querySelector(".route-name").value,
    prefix: card.querySelector(".route-prefix").value,
    targetUrl: card.querySelector(".route-target").value,
    enabled: card.querySelector(".route-enabled").checked,
    stripPrefix: card.querySelector(".route-strip").checked,
  }));
  setBusy(true);
  try {
    render(await api("PUT", { revision, routes, ...(secret ? { secret } : {}) }));
    message("Changes saved and applied.");
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
});
window.addEventListener("beforeunload", (event) => {
  if (dirty) { event.preventDefault(); event.returnValue = ""; }
});
