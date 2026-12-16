import { test } from "node:test";
import assert from "node:assert/strict";
import { validateMcpConfig } from "../src/index.js";

const validConfig = {
  mcpServers: {
    filesystem: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
      env: { SOME_TOKEN: "${SOME_TOKEN}" },
    },
    remote: {
      url: "https://example.com/mcp",
      headers: { Authorization: "Bearer ${REMOTE_TOKEN}" },
    },
  },
};

test("accepts a valid config with stdio and remote servers", () => {
  const result = validateMcpConfig(validConfig);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test("accepts raw JSON text", () => {
  const result = validateMcpConfig(JSON.stringify(validConfig));
  assert.equal(result.ok, true);
});

test("reports invalid JSON text", () => {
  const result = validateMcpConfig("{ not json");
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /not valid JSON/);
});

test("rejects a non-object root", () => {
  for (const bad of [null, 42, [1, 2], "[]"]) {
    const result = validateMcpConfig(bad);
    assert.equal(result.ok, false);
  }
});

test("missing mcpServers is an error, with a hint for the servers key", () => {
  const result = validateMcpConfig({ servers: {} });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /no "mcpServers" object/);
  assert.match(result.errors[0].message, /"servers" key instead/);
});

test("mcpServers must be an object", () => {
  const result = validateMcpConfig({ mcpServers: ["filesystem"] });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].path, "mcpServers");
});

test("empty mcpServers warns but does not error", () => {
  const result = validateMcpConfig({ mcpServers: {} });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0].message, /empty/);
});

test("server without command or url is an error naming the server", () => {
  const result = validateMcpConfig({ mcpServers: { broken: { args: [] } } });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].path, "mcpServers.broken");
  assert.match(result.errors[0].message, /either a "command".*or a "url"/);
});

test("empty command is an error", () => {
  const result = validateMcpConfig({ mcpServers: { a: { command: "  " } } });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].path, "mcpServers.a.command");
});

test("args must be an array of strings, pinpointing the bad item", () => {
  const notArray = validateMcpConfig({ mcpServers: { a: { command: "npx", args: "-y" } } });
  assert.equal(notArray.errors[0].path, "mcpServers.a.args");

  const badItem = validateMcpConfig({
    mcpServers: { a: { command: "npx", args: ["-y", 8080] } },
  });
  assert.equal(badItem.ok, false);
  assert.equal(badItem.errors[0].path, "mcpServers.a.args[1]");
});

test("env values must be strings", () => {
  const result = validateMcpConfig({
    mcpServers: { a: { command: "node", env: { PORT: 8080 } } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].path, "mcpServers.a.env.PORT");
});

test("warns about a plaintext secret in env without echoing the value", () => {
  const secret = "sk-live-1234567890abcdef";
  const result = validateMcpConfig({
    mcpServers: { api: { command: "node", env: { API_KEY: secret } } },
  });
  assert.equal(result.ok, true); // warning, not error
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].path, "mcpServers.api.env.API_KEY");
  assert.match(result.warnings[0].message, /plaintext secret/);
  assert.match(result.warnings[0].message, /\$\{API_KEY\}/);
  assert.ok(!JSON.stringify(result).includes(secret));
});

test("env var references and obvious placeholders do not warn", () => {
  const result = validateMcpConfig({
    mcpServers: {
      a: {
        command: "node",
        env: {
          API_KEY: "${API_KEY}",
          AUTH_TOKEN: "YOUR_TOKEN_HERE",
          CLIENT_SECRET: "changeme",
          EMPTY_KEY: "",
        },
      },
    },
  });
  assert.deepEqual(result.warnings, []);
});

test("non-secret env names do not warn", () => {
  const result = validateMcpConfig({
    mcpServers: { a: { command: "node", env: { LOG_LEVEL: "debug", MONKEY: "banana" } } },
  });
  // MONKEY merely contains "KEY" as a substring and must not false-positive.
  assert.deepEqual(result.warnings, []);
});

test("invalid url is an error naming the server", () => {
  const result = validateMcpConfig({ mcpServers: { remote: { url: "not a url" } } });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].path, "mcpServers.remote.url");
});

test("unsupported url protocol is an error", () => {
  const result = validateMcpConfig({ mcpServers: { remote: { url: "ftp://example.com/mcp" } } });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /protocol/);
});

test("plain http to a remote host warns; localhost does not", () => {
  const remote = validateMcpConfig({ mcpServers: { r: { url: "http://example.com/mcp" } } });
  assert.equal(remote.ok, true);
  assert.match(remote.warnings[0].message, /plain http/);

  const local = validateMcpConfig({ mcpServers: { r: { url: "http://localhost:3000/mcp" } } });
  assert.deepEqual(local.warnings, []);
});

test("both command and url warns", () => {
  const result = validateMcpConfig({
    mcpServers: { a: { command: "node", url: "https://example.com/mcp" } },
  });
  assert.equal(result.ok, true);
  assert.match(result.warnings[0].message, /both "command" and "url"/);
});

test("unknown fields and unknown transport types warn", () => {
  const result = validateMcpConfig({
    mcpServers: { a: { command: "node", comand: "typo", type: "carrier-pigeon" } },
  });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.length, 2);
  assert.ok(result.warnings.some((w) => w.path === "mcpServers.a.comand"));
  assert.ok(result.warnings.some((w) => w.path === "mcpServers.a.type"));
});

test("plaintext secret in headers warns without echoing the value", () => {
  const result = validateMcpConfig({
    mcpServers: {
      r: { url: "https://example.com/mcp", headers: { "X-Api-Key": "real-looking-value-123" } },
    },
  });
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].path, "mcpServers.r.headers.X-Api-Key");
  assert.ok(!JSON.stringify(result).includes("real-looking-value-123"));
});

test("disabled and timeout types are checked", () => {
  const result = validateMcpConfig({
    mcpServers: { a: { command: "node", disabled: "yes", timeout: -5 } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 2);
});

test("multiple servers: findings point at the right server", () => {
  const result = validateMcpConfig({
    mcpServers: {
      good: { command: "npx", args: ["-y", "some-server"] },
      bad: { command: "node", env: { SECRET_TOKEN: "hunter2hunter2" } },
    },
  });
  assert.equal(result.warnings.length, 1);
  assert.ok(result.warnings[0].path.startsWith("mcpServers.bad."));
});
