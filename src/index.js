require("dotenv").config();
const express = require("express");
const axios = require("axios");
const { encrypt, decrypt } = require("./crypto");

const app = express();
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3000;
const UPSTREAM_URL = (process.env.UPSTREAM_URL || "http://host.docker.internal:8080").replace(/\/$/, "");
const HOP_BY_HOP_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "accept-encoding",
]);

async function forwardRequest(method, path, data, incomingHeaders = {}, query = {}) {
  const url = `${UPSTREAM_URL}${path}`;

  const headers = {};
  for (const [key, value] of Object.entries(incomingHeaders)) {
    if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
    headers[key] = value;
  }

  const response = await axios({
    method,
    url,
    data,
    params: query,
    headers,
    validateStatus: () => true,
  });

  return response;
}

// Helper: kirim encrypted response
function sendEncrypted(res, statusCode, data) {
  const plaintext = JSON.stringify(data);
  const encrypted = encrypt(plaintext);
  res.status(statusCode).json({
    encrypted: true,
    algorithm: "AES-256-CBC",
    data: encrypted,
  });
}

// ─── Routes ────────────────────────────────────────────────────

// Health check (tidak di-encrypt, buat monitoring)
app.get("/", (req, res) => {
  res.json({
    message: "Middleware API is running 🚀",
    upstream: UPSTREAM_URL,
    encryption: "AES-256-CBC",
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.all("*", async (req, res) => {
  if (req.path === "/" || req.path === "/health") {
    return res.status(404).json({ error: "Not found" });
  }

  try {
    const hasBody = !["GET", "DELETE", "HEAD"].includes(req.method);

    let bodyToForward = hasBody ? req.body : undefined;

    // Jika ada body dan payload dalam bentuk encrypted, decrypt dulu (berlaku untuk semua method)
    if (hasBody && req.body?.encrypted === true && req.body?.data) {
      try {
        const decrypted = decrypt(req.body.data);
        bodyToForward = JSON.parse(decrypted);
      } catch (decryptErr) {
        return res.status(400).json({ error: "Failed to decrypt payload", detail: decryptErr.message });
      }
    }

    const upstream = await forwardRequest(
      req.method,
      req.path,
      bodyToForward,
      req.headers,
      req.query
    );
    sendEncrypted(res, upstream.status, upstream.data);
  } catch (err) {
    res.status(502).json({ error: "Upstream error", detail: err.message });
  }
});

// ─── Start ─────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Middleware API running on port ${PORT}`);
  console.log(`🔗 Upstream: ${UPSTREAM_URL}`);
  console.log(`🔐 Encryption: AES-256-CBC`);
  console.log(`🔑 API Key: forwarded from client (not stored here)`);
});
