const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createConfigStore, validateRoutes, validateSecret } = require("../src/config");
const { matchRoute, buildTargetUrl } = require("../src/routing");
const { createApp } = require("../src/app");
const { encrypt, decrypt } = require("../src/crypto");

const SECRET = "12345678901234567890123456789012";
const NEXT_SECRET = "abcdefghijklmnopqrstuvwxyzABCDEF";
const TOKEN = "test-admin-token-with-32-characters-minimum";

function route(prefix, targetUrl = "http://127.0.0.1:9000", extra = {}) {
  return { id: prefix === "/" ? "root" : prefix.slice(1).replaceAll("/", "-"),
    name: "Test target", prefix, targetUrl, stripPrefix: true, enabled: true, ...extra };
}

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "middleware-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "config.json");
  return { filePath, store: createConfigStore({ filePath, initialSecret: SECRET, initialUpstream: "http://127.0.0.1:9000" }) };
}

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function upstream(t) {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const respond = () => {
      res.writeHead(req.url.startsWith("/missing") ? 422 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ url: req.url, method: req.method, apiKey: req.headers.apikey,
        authorization: req.headers.authorization, body: body ? JSON.parse(body) : null }));
    };
    if (req.url === "/slow") setTimeout(respond, 100);
    else respond();
  });
  return listen(t, server);
}

function put(base, config, headers = {}) {
  return fetch(base + "/admin/api/config", { method: "PUT", headers: {
    Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", ...headers,
  }, body: JSON.stringify(config) });
}

test("routing uses longest segment boundary prefix and enabled fallback", () => {
  const routes = [route("/"), route("/a"), route("/a/b"), route("/disabled", undefined, { enabled: false })];
  assert.equal(matchRoute(routes, "/a/b/42").prefix, "/a/b");
  assert.equal(matchRoute(routes, "/a").prefix, "/a");
  assert.equal(matchRoute(routes, "/abc").prefix, "/");
  assert.equal(matchRoute(routes, "/disabled/users").prefix, "/");
  assert.equal(matchRoute([], "/none"), undefined);
  assert.equal(buildTargetUrl(route("/a", "https://example.com/v1"), "/a/users?q=a%20b&q=c"), "https://example.com/v1/users?q=a%20b&q=c");
  assert.equal(buildTargetUrl(route("/a"), "/a?x=1"), "http://127.0.0.1:9000/?x=1");
  assert.equal(buildTargetUrl(route("/a", undefined, { stripPrefix: false }), "/a/users"), "http://127.0.0.1:9000/a/users");
});

test("configuration validates secrets, reserved prefixes, duplicates and URLs", () => {
  assert.equal(validateSecret(SECRET), SECRET);
  for (const value of [undefined, "short", "é".repeat(32), "a".repeat(31) + "\n"]) {
    assert.throws(() => validateSecret(value));
  }
  for (const prefix of ["/admin", "/ADMIN/api", "/health", "/a/", "/a//b", "/a?b", "a"]) {
    assert.throws(() => validateRoutes([route(prefix)]));
  }
  for (const url of ["file:///etc/passwd", "http://name:pass@example.com", "https://example.com?q=1", "https://example.com/#x", " https://example.com", "https://example.com\\path"]) {
    assert.throws(() => validateRoutes([route("/a", url)]));
  }
  assert.throws(() => validateRoutes([route("/a"), route("/a", undefined, { id: "other" })]));
  assert.throws(() => validateRoutes([route("/a", undefined, { enabled: "true" })]));
  assert.equal(validateRoutes([route("/a", "https://example.com/base/")])[0].targetUrl, "https://example.com/base");
});

test("store redacts secret, persists atomically, protects files and rejects stale updates", (t) => {
  const { store, filePath } = fixture(t);
  assert.equal(store.publicConfig().secret, undefined);
  assert.equal(store.publicConfig().revision, 1);
  const old = store.snapshot();
  store.update({ revision: 1, secret: NEXT_SECRET, routes: [route("/a")] });
  assert.equal(old.secret, SECRET);
  assert.equal(store.snapshot().secret, NEXT_SECRET);
  assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
  const restored = createConfigStore({ filePath });
  assert.equal(restored.snapshot().secret, NEXT_SECRET);
  assert.equal(restored.publicConfig().revision, 2);
  assert.throws(() => store.update({ revision: 1, routes: [] }), { status: 409 });
  assert.throws(() => store.update({ revision: 2, secret: "short", routes: [] }));
  assert.equal(store.publicConfig().revision, 2);
  const copy = store.snapshot();
  copy.routes[0].targetUrl = "http://evil.example";
  assert.equal(store.snapshot().routes[0].targetUrl, "http://127.0.0.1:9000");
});

test("failed disk writes leave active configuration unchanged", (t) => {
  const { store, filePath } = fixture(t);
  fs.unlinkSync(filePath);
  fs.mkdirSync(filePath);
  assert.throws(() => store.update({ revision: 1, routes: [] }));
  assert.equal(store.publicConfig().revision, 1);
  assert.equal(store.publicConfig().routes.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(filePath)), ["config.json"]);
});

test("AES payload stays compatible and validates invalid envelopes", () => {
  const ciphertext = encrypt('{"ok":true}', SECRET);
  assert.equal(decrypt(ciphertext, SECRET), '{"ok":true}');
  assert.notEqual(encrypt("same", SECRET), encrypt("same", SECRET));
  for (const payload of [undefined, "bad", "00:AAAA", ciphertext + ":extra"]) {
    assert.throws(() => decrypt(payload, SECRET));
  }
  assert.throws(() => decrypt(ciphertext, NEXT_SECRET));
});

test("admin requires auth, redacts secrets, validates origins and serves protected UI assets", async (t) => {
  const { store } = fixture(t);
  const base = await listen(t, http.createServer(createApp({ store, adminToken: TOKEN })));
  assert.equal((await fetch(base + "/admin/api/config")).status, 401);
  const response = await fetch(base + "/admin/api/config", { headers: { Authorization: `Bearer ${TOKEN}` } });
  const config = await response.json();
  assert.equal(config.secret, undefined);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await put(base, { ...config, secret: NEXT_SECRET })).status, 200);
  assert.equal((await put(base, config)).status, 409);
  const current = store.publicConfig();
  assert.equal((await put(base, current, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await put(base, current, { Origin: base })).status, 200);
  assert.equal((await put(base, store.publicConfig(), { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await put(base, { ...store.publicConfig(), routes: [route("/admin/api")] })).status, 400);
  for (const asset of ["/admin/", "/admin/admin.js", "/admin/admin.css"]) {
    const page = await fetch(base + asset);
    assert.equal(page.status, 200);
    assert.ok(page.headers.get("content-security-policy").includes("frame-ancestors 'none'"));
    assert.ok(!(await page.text()).includes(TOKEN));
  }
  assert.equal((await fetch(base + "/health")).status, 200);
  assert.equal((await fetch(base + "/admin/api/config", { method: "PUT", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: "{" })).status, 400);
});

test("admin disabled without token and repeated bad tokens rate limited", async (t) => {
  const { store } = fixture(t);
  const disabled = await listen(t, http.createServer(createApp({ store })));
  assert.equal((await fetch(disabled + "/admin/api/config")).status, 503);
  const base = await listen(t, http.createServer(createApp({ store, adminToken: TOKEN })));
  for (let i = 0; i < 10; i++) assert.equal((await fetch(base + "/admin/api/config")).status, 401);
  const limited = await fetch(base + "/admin/api/config");
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
});

test("multiple targets proxy queries, credentials, encrypted JSON and DELETE bodies", async (t) => {
  const targetA = await upstream(t);
  const targetB = await upstream(t);
  const { store } = fixture(t);
  store.update({ revision: 1, routes: [route("/a", targetA), route("/a/special", targetB + "/v2"), route("/b", targetB, { stripPrefix: false })] });
  const base = await listen(t, http.createServer(createApp({ store, adminToken: TOKEN })));
  let response = await fetch(base + "/a/users?q=a%20b&q=c", { headers: { apiKey: "client-key", Authorization: "Bearer upstream-client-token" } });
  let decoded = JSON.parse(decrypt((await response.json()).data, SECRET));
  assert.deepEqual(decoded, { url: "/users?q=a%20b&q=c", method: "GET", apiKey: "client-key", authorization: "Bearer upstream-client-token", body: null });
  response = await fetch(base + "/a/special/users");
  decoded = JSON.parse(decrypt((await response.json()).data, SECRET));
  assert.equal(decoded.url, "/v2/users");
  response = await fetch(base + "/b/users");
  assert.equal(JSON.parse(decrypt((await response.json()).data, SECRET)).url, "/b/users");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    response = await fetch(base + "/a/items", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ encrypted: true, data: encrypt('{"id":42}', SECRET) }) });
    decoded = JSON.parse(decrypt((await response.json()).data, SECRET));
    assert.equal(decoded.method, method);
    assert.deepEqual(decoded.body, { id: 42 });
  }
  response = await fetch(base + "/a/missing");
  assert.equal(response.status, 422);
  assert.equal((await response.json()).encrypted, true);
  assert.equal((await fetch(base + "/abc")).status, 404);
  assert.equal((await fetch(base + "/a/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"encrypted":true,"data":"bad"}' })).status, 400);
  assert.equal((await fetch(base + "/a/users", { headers: { Authorization: `Bearer ${TOKEN}` } })).status, 400);
});

test("secret rotation is immediate and in-flight requests keep original snapshot", async (t) => {
  let received;
  const arrived = new Promise((resolve) => { received = resolve; });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const target = await listen(t, http.createServer(async (req, res) => {
    received();
    await gate;
    res.setHeader("Content-Type", "application/json");
    res.end('{"ok":true}');
  }));
  const { store, filePath } = fixture(t);
  store.update({ revision: 1, routes: [route("/a", target)] });
  const base = await listen(t, http.createServer(createApp({ store, adminToken: TOKEN })));
  const pending = fetch(base + "/a/test");
  await arrived;
  assert.equal((await put(base, { ...store.publicConfig(), secret: NEXT_SECRET })).status, 200);
  release();
  assert.equal(decrypt((await (await pending).json()).data, SECRET), '{"ok":true}');
  const next = await fetch(base + "/a/test");
  assert.equal(decrypt((await next.json()).data, NEXT_SECRET), '{"ok":true}');
  assert.equal(createConfigStore({ filePath }).snapshot().secret, NEXT_SECRET);
});

test("upstream timeout gives 504 and redirect is not followed", async (t) => {
  const { store } = fixture(t);
  const target = await upstream(t);
  store.update({ revision: 1, routes: [route("/a", target)] });
  const base = await listen(t, http.createServer(createApp({ store, adminToken: TOKEN, timeout: 15 })));
  assert.equal((await fetch(base + "/a/slow")).status, 504);
  let followed = false;
  const redirects = await listen(t, http.createServer((req, res) => {
    if (req.url === "/destination") followed = true;
    res.writeHead(302, { Location: "/destination" });
    res.end("redirect");
  }));
  store.update({ ...store.publicConfig(), routes: [route("/a", redirects)] });
  const response = await fetch(base + "/a/start", { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal((await response.json()).encrypted, true);
  assert.equal(followed, false);
});
