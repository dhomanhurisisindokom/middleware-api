require("dotenv").config();
const path = require("path");
const { createConfigStore } = require("./config");
const { createApp } = require("./app");

const PORT = process.env.PORT || 3000;

try {
  const store = createConfigStore({
    filePath: path.resolve(process.env.CONFIG_FILE || path.join(__dirname, "../data/config.json")),
    initialSecret: process.env.ENCRYPT_SECRET,
    initialUpstream: process.env.UPSTREAM_URL || "http://host.docker.internal:8080",
  });
  const app = createApp({ store, adminToken: process.env.ADMIN_TOKEN || "" });
  app.listen(PORT, () => {
    console.log(`Middleware API running on port ${PORT}`);
    console.log(`Admin UI: /admin/ (${process.env.ADMIN_TOKEN ? "enabled" : "disabled: set ADMIN_TOKEN"})`);
    console.log("Encryption: AES-256-CBC; configuration changes apply without restart");
  });
} catch (err) {
  console.error(`Startup failed: ${err.message}`);
  process.exitCode = 1;
}
