/**
 * mcp-config-doctor — validate Model Context Protocol (MCP) server config.
 *
 * MCP clients are configured with a JSON document shaped like:
 *
 *   {
 *     "mcpServers": {
 *       "filesystem": {
 *         "command": "npx",
 *         "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
 *         "env": { "SOME_TOKEN": "${SOME_TOKEN}" }
 *       },
 *       "remote": { "url": "https://example.com/mcp" }
 *     }
 *   }
 *
 * A typo in that file usually fails silently: the server just never starts.
 * Worse, people paste real API keys into `env` and commit the file.
 * validateMcpConfig checks the structure of every server entry and warns
 * about likely plaintext secrets. It never echoes secret values back.
 */

// Word-boundary-ish match so names like MONKEY do not false-positive,
// while API_KEY, X-Api-Key, AUTH_TOKEN, CLIENT_SECRET, Authorization match.
const SECRET_KEY_PATTERN =
  /(^|[_-])(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTHORIZATION)($|[_-])/i;
const PLACEHOLDER_PATTERN = /\$\{[^}]+\}/; // ${VAR} reference anywhere in the value
const OBVIOUS_PLACEHOLDER = /^(your[_-]?|xxx+|changeme|placeholder|example|test|dummy)/i;
const KNOWN_TYPES = new Set(["stdio", "http", "sse", "streamable-http"]);
const KNOWN_SERVER_FIELDS = new Set([
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
  "type",
  "disabled",
  "timeout",
  "autoApprove",
  "alwaysAllow",
]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksLikePlaintextSecret(key, value) {
  if (!SECRET_KEY_PATTERN.test(key)) return false;
  if (typeof value !== "string" || value.trim() === "") return false;
  if (PLACEHOLDER_PATTERN.test(value)) return false; // ${VAR} reference, e.g. "Bearer ${TOKEN}"
  if (OBVIOUS_PLACEHOLDER.test(value.trim())) return false;
  return true;
}

function checkStringMap(map, path, errors, warnings, { secretCheck }) {
  for (const [key, value] of Object.entries(map)) {
    if (typeof value !== "string") {
      errors.push({
        path: `${path}.${key}`,
        message: `must be a string, got ${Array.isArray(value) ? "array" : typeof value}`,
      });
      continue;
    }
    if (secretCheck && looksLikePlaintextSecret(key, value)) {
      warnings.push({
        path: `${path}.${key}`,
        message:
          "looks like a plaintext secret committed in config. " +
          `Reference an environment variable instead, for example "\${${key}}", ` +
          "and rotate the exposed value if this file was shared.",
      });
    }
  }
}

function validateServer(name, server, errors, warnings) {
  const base = `mcpServers.${name}`;

  if (!isPlainObject(server)) {
    errors.push({ path: base, message: "server entry must be an object" });
    return;
  }

  for (const field of Object.keys(server)) {
    if (!KNOWN_SERVER_FIELDS.has(field)) {
      warnings.push({
        path: `${base}.${field}`,
        message: `unknown field "${field}" — most MCP clients will ignore it (typo?)`,
      });
    }
  }

  const hasCommand = "command" in server;
  const hasUrl = "url" in server;
  if (!hasCommand && !hasUrl) {
    errors.push({
      path: base,
      message: 'server needs either a "command" (local/stdio) or a "url" (remote)',
    });
  }
  if (hasCommand && hasUrl) {
    warnings.push({
      path: base,
      message: 'both "command" and "url" are set — clients differ on which one wins; keep only one',
    });
  }

  if (hasCommand && (typeof server.command !== "string" || server.command.trim() === "")) {
    errors.push({ path: `${base}.command`, message: "command must be a non-empty string" });
  }

  if ("args" in server) {
    if (!Array.isArray(server.args)) {
      errors.push({ path: `${base}.args`, message: "args must be an array of strings" });
    } else {
      server.args.forEach((arg, i) => {
        if (typeof arg !== "string") {
          errors.push({
            path: `${base}.args[${i}]`,
            message: `argument must be a string, got ${typeof arg}`,
          });
        }
      });
    }
  }

  if ("env" in server) {
    if (!isPlainObject(server.env)) {
      errors.push({ path: `${base}.env`, message: "env must be an object of string values" });
    } else {
      checkStringMap(server.env, `${base}.env`, errors, warnings, { secretCheck: true });
    }
  }

  if ("cwd" in server && typeof server.cwd !== "string") {
    errors.push({ path: `${base}.cwd`, message: "cwd must be a string path" });
  }

  if (hasUrl) {
    if (typeof server.url !== "string" || server.url.trim() === "") {
      errors.push({ path: `${base}.url`, message: "url must be a non-empty string" });
    } else {
      let parsed = null;
      try {
        parsed = new URL(server.url);
      } catch {
        errors.push({ path: `${base}.url`, message: `url is not a valid URL: ${JSON.stringify(server.url)}` });
      }
      if (parsed && !["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
        errors.push({
          path: `${base}.url`,
          message: `url protocol "${parsed.protocol}" is not supported; use http(s) or ws(s)`,
        });
      }
      if (parsed && parsed.protocol === "http:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        warnings.push({
          path: `${base}.url`,
          message: "remote server uses plain http — traffic (including any auth headers) is unencrypted; prefer https",
        });
      }
    }
  }

  if ("headers" in server) {
    if (!isPlainObject(server.headers)) {
      errors.push({ path: `${base}.headers`, message: "headers must be an object of string values" });
    } else {
      checkStringMap(server.headers, `${base}.headers`, errors, warnings, { secretCheck: true });
    }
  }

  if ("type" in server) {
    if (typeof server.type !== "string" || !KNOWN_TYPES.has(server.type.toLowerCase())) {
      warnings.push({
        path: `${base}.type`,
        message: `unknown transport type ${JSON.stringify(server.type)}; expected one of: ${[...KNOWN_TYPES].join(", ")}`,
      });
    }
  }

  if ("disabled" in server && typeof server.disabled !== "boolean") {
    errors.push({ path: `${base}.disabled`, message: "disabled must be a boolean" });
  }
  if ("timeout" in server && (typeof server.timeout !== "number" || server.timeout <= 0)) {
    errors.push({ path: `${base}.timeout`, message: "timeout must be a positive number" });
  }
}

/**
 * Validate an MCP client configuration.
 *
 * @param {object | string} config parsed config object, or raw JSON text
 * @returns {{ok: boolean,
 *   errors: Array<{path: string, message: string}>,
 *   warnings: Array<{path: string, message: string}>}}
 *   `ok` is true when there are no errors (warnings may still be present).
 *   Every finding names the exact server and field via `path`, for example
 *   `mcpServers.filesystem.env.API_KEY`. Secret values are never included.
 */
export function validateMcpConfig(config) {
  const errors = [];
  const warnings = [];

  let root = config;
  if (typeof config === "string") {
    try {
      root = JSON.parse(config);
    } catch (err) {
      return {
        ok: false,
        errors: [{ path: "$", message: `config is not valid JSON: ${err.message}` }],
        warnings,
      };
    }
  }

  if (!isPlainObject(root)) {
    return {
      ok: false,
      errors: [{ path: "$", message: "config root must be a JSON object" }],
      warnings,
    };
  }

  if (!("mcpServers" in root)) {
    const hint = "servers" in root
      ? ' Found a top-level "servers" key instead — some clients use that name, most expect "mcpServers".'
      : "";
    errors.push({ path: "$", message: `config has no "mcpServers" object.${hint}` });
    return { ok: false, errors, warnings };
  }

  if (!isPlainObject(root.mcpServers)) {
    errors.push({ path: "mcpServers", message: '"mcpServers" must be an object mapping names to server entries' });
    return { ok: false, errors, warnings };
  }

  const names = Object.keys(root.mcpServers);
  if (names.length === 0) {
    warnings.push({ path: "mcpServers", message: '"mcpServers" is empty — no servers are configured' });
  }

  for (const name of names) {
    if (name.trim() === "" || /\s/.test(name)) {
      warnings.push({
        path: "mcpServers",
        message: `server name ${JSON.stringify(name)} contains whitespace, which some clients mishandle`,
      });
    }
    validateServer(name, root.mcpServers[name], errors, warnings);
  }

  return { ok: errors.length === 0, errors, warnings };
}
