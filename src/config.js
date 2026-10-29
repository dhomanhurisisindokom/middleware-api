const fs = require("fs");
const path = require("path");
const { randomBytes } = require("crypto");

class ConfigError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function validateSecret(secret) {
  if (typeof secret !== "string" || !/^[\x20-\x7e]{32}$/.test(secret)) {
    throw new ConfigError("Secret must be exactly 32 printable ASCII characters.");
  }
  return secret;
}

function validateRoutes(routes) {
  if (!Array.isArray(routes) || routes.length > 100) {
    throw new ConfigError("Provide a routes array with up to 100 entries.");
  }
  const ids = new Set();
  const prefixes = new Set();
  return routes.map((route) => {
    if (!route || typeof route !== "object" || Array.isArray(route)) {
      throw new ConfigError("Invalid route format.");
    }
    const { id, name, prefix, targetUrl, stripPrefix, enabled } = route;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id) || ids.has(id)) {
      throw new ConfigError("Route IDs must be unique and contain only letters, numbers, _ or -.");
    }
    if (typeof name !== "string" || !name.trim() || name.length > 100) {
      throw new ConfigError("Route name is required; maximum 100 characters.");
    }
    if (typeof prefix !== "string" || !/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/.test(prefix)) {
      throw new ConfigError("Use / or a path such as /billing, without a trailing slash.");
    }
    if (prefixes.has(prefix)) throw new ConfigError("Each route must have a unique path prefix.");
    if (/^\/(admin|health)(\/|$)/i.test(prefix)) {
      throw new ConfigError("/admin and /health are reserved paths.");
    }
    let url;
    try {
      url = new URL(targetUrl);
    } catch {
      throw new ConfigError("Invalid target URL.");
    }
    if (typeof targetUrl !== "string" || targetUrl.length > 2048 ||
        /[\s\\?#]/.test(targetUrl) || !["http:", "https:"].includes(url.protocol) ||
        url.username || url.password || !url.hostname) {
      throw new ConfigError("Use an HTTP/HTTPS target without credentials, query, or fragment.");
    }
    if (typeof stripPrefix !== "boolean" || typeof enabled !== "boolean") {
      throw new ConfigError("Enabled and stripPrefix must be boolean values.");
    }
    ids.add(id);
    prefixes.add(prefix);
    return { id, name: name.trim(), prefix, targetUrl: url.href.replace(/\/+$/, ""), stripPrefix, enabled };
  });
}

function publicConfig(config) {
  return {
    revision: config.revision,
    secretConfigured: true,
    routes: config.routes.map((route) => ({ ...route })),
  };
}

function createConfigStore({ filePath, initialSecret, initialUpstream }) {
  function persist(config) {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.${randomBytes(8).toString("hex")}.tmp`;
    let fd;
    try {
      fd = fs.openSync(temporary, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(config, null, 2) + "\n");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temporary, filePath);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }

  let current;
  if (fs.existsSync(filePath)) {
    const saved = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!Number.isSafeInteger(saved.revision) || saved.revision < 1) {
      throw new ConfigError("Invalid saved configuration revision.");
    }
    current = {
      revision: saved.revision,
      secret: validateSecret(saved.secret),
      routes: validateRoutes(saved.routes),
    };
    fs.chmodSync(filePath, 0o600);
  } else {
    current = {
      revision: 1,
      secret: validateSecret(initialSecret),
      routes: validateRoutes(initialUpstream ? [{
        id: "default", name: "Upstream default", prefix: "/", targetUrl: initialUpstream,
        stripPrefix: false, enabled: true,
      }] : []),
    };
    persist(current);
  }

  return {
    snapshot() {
      return { ...current, routes: current.routes.map((route) => ({ ...route })) };
    },
    publicConfig() {
      return publicConfig(current);
    },
    update(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new ConfigError("Configuration must be a JSON object.");
      }
      if (input.revision !== current.revision) {
        throw new ConfigError("Configuration changed. Reload before saving again.", 409);
      }
      const next = {
        revision: current.revision + 1,
        secret: input.secret === undefined ? current.secret : validateSecret(input.secret),
        routes: validateRoutes(input.routes),
      };
      persist(next);
      current = next;
      return publicConfig(current);
    },
  };
}

module.exports = { createConfigStore, ConfigError, validateSecret, validateRoutes };
