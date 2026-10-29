const path = require("path");
const { createHash, timingSafeEqual } = require("crypto");
const express = require("express");
const axios = require("axios");
const { encrypt, decrypt } = require("./crypto");
const { ConfigError } = require("./config");
const { matchRoute, buildTargetUrl } = require("./routing");

const HOP_BY_HOP_HEADERS = new Set([
  "host", "connection", "content-length", "transfer-encoding", "accept-encoding",
  "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "upgrade",
]);

function createApp({ store, adminToken = "", timeout = 30000 }) {
  if (adminToken && (adminToken.length < 32 || !/^[\x21-\x7e]+$/.test(adminToken))) {
    throw new Error("ADMIN_TOKEN must contain at least 32 ASCII characters without spaces.");
  }
  const app = express();
  app.disable("x-powered-by");
  const admin = express.Router();
  const failures = new Map();
  const expectedToken = createHash("sha256").update(adminToken).digest();

  admin.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
  });
  admin.use("/api", (req, res, next) => {
    if (!adminToken) return res.status(503).json({ error: "Admin access is disabled. Set ADMIN_TOKEN on the server and restart." });
    if (req.get("Sec-Fetch-Site") === "cross-site") {
      return res.status(403).json({ error: "Cross-site access denied." });
    }
    if (req.get("Origin")) {
      try {
        const origin = new URL(req.get("Origin"));
        if (!["http:", "https:"].includes(origin.protocol) || origin.host !== req.get("Host")) {
          return res.status(403).json({ error: "Origin not allowed." });
        }
      } catch {
        return res.status(403).json({ error: "Invalid origin." });
      }
    }
    const now = Date.now();
    for (const [ip, entry] of failures) {
      if (entry.until <= now) failures.delete(ip);
    }
    const ip = req.ip;
    const entry = failures.get(ip);
    if (entry && entry.count >= 10) {
      res.set("Retry-After", String(Math.ceil((entry.until - now) / 1000)));
      return res.status(429).json({ error: "Too many sign-in attempts. Try again in one minute." });
    }
    const authorization = req.get("Authorization") || "";
    const candidate = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const actual = createHash("sha256").update(candidate).digest();
    if (!candidate || !timingSafeEqual(actual, expectedToken)) {
      if (!entry && failures.size >= 10000) failures.delete(failures.keys().next().value);
      failures.set(ip, { count: (entry?.count || 0) + 1, until: entry?.until || now + 60000 });
      return res.status(401).json({ error: "Invalid admin token." });
    }
    failures.delete(ip);
    next();
  });
  admin.use("/api", express.json({ limit: "128kb" }));
  admin.get("/api/config", (req, res) => res.json(store.publicConfig()));
  admin.put("/api/config", (req, res, next) => {
    if (!req.is("application/json")) return res.status(415).json({ error: "Use Content-Type application/json." });
    try {
      res.json(store.update(req.body));
    } catch (err) {
      next(err);
    }
  });
  admin.use("/api", (req, res) => res.status(404).json({ error: "Admin endpoint not found." }));
  admin.use(express.static(path.join(__dirname, "admin"), { etag: false, maxAge: 0 }));
  admin.use((req, res) => res.status(404).json({ error: "Admin page not found." }));
  app.use("/admin", admin);

  app.get("/", (req, res) => res.json({
    message: "Middleware API is running", encryption: "AES-256-CBC", admin: "/admin/",
  }));
  app.get("/health", (req, res) => res.json({ status: "ok" }));
  app.all(["/", "/health"], (req, res) => res.status(404).json({ error: "Not found" }));
  app.use(express.json({ limit: "10mb" }));
  app.all("*", async (req, res) => {
    const config = store.snapshot();
    const route = matchRoute(config.routes, req.path);
    if (!route) return res.status(404).json({ error: "No enabled route matches this path." });
    const hasBody = !["GET", "HEAD"].includes(req.method);
    let body = hasBody ? req.body : undefined;
    if (hasBody && req.body?.encrypted === true) {
      try {
        body = JSON.parse(decrypt(req.body.data, config.secret));
      } catch {
        return res.status(400).json({ error: "Failed to decrypt payload" });
      }
    }
    const blockedHeaders = new Set(HOP_BY_HOP_HEADERS);
    for (const name of (req.get("Connection") || "").split(",")) blockedHeaders.add(name.trim().toLowerCase());
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (!blockedHeaders.has(key.toLowerCase())) headers[key] = value;
    }
    if (adminToken && headers.authorization === `Bearer ${adminToken}`) {
      return res.status(400).json({ error: "Do not use the admin token for upstream requests." });
    }
    try {
      const upstream = await axios({
        method: req.method, url: buildTargetUrl(route, req.originalUrl), data: body,
        headers, timeout, maxRedirects: 0, maxContentLength: 10 * 1024 * 1024,
        maxBodyLength: 10 * 1024 * 1024, validateStatus: () => true,
      });
      res.status(upstream.status).json({
        encrypted: true, algorithm: "AES-256-CBC",
        data: encrypt(JSON.stringify(upstream.data), config.secret),
      });
    } catch (err) {
      const status = ["ECONNABORTED", "ETIMEDOUT"].includes(err.code) ? 504 : 502;
      res.status(status).json({ error: status === 504 ? "Upstream timeout" : "Upstream error" });
    }
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ConfigError) return res.status(err.status).json({ error: err.message });
    if (err.type === "entity.too.large") return res.status(413).json({ error: "Payload too large." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON." });
    res.status(500).json({ error: "Unable to process or save configuration." });
  });
  return app;
}

module.exports = { createApp };
