# mcp-config-doctor

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-green.svg)](https://nodejs.org/)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#install)

Validate [Model Context Protocol](https://modelcontextprotocol.io/) (MCP)
server configuration before your client silently fails to start a server.

A typo in an MCP config file usually fails quietly — the server just never
appears. Worse, people paste real API keys into `env` and commit the file.
`validateMcpConfig` checks the structure of every server entry and warns
about likely plaintext secrets, pinpointing the exact server and field.
It never echoes secret values back in its findings.

## Features

- Checks the `mcpServers` structure (with a hint if you used `servers`)
- Per-server validation of `command`, `args`, `env`, `cwd` for local
  (stdio) servers and `url` / `headers` for remote servers
- **Plaintext-secret warnings** for `env` and `headers` entries whose name
  looks secret-bearing (`API_KEY`, `AUTH_TOKEN`, `CLIENT_SECRET`,
  `Authorization`, ...) and whose value is not a `${VAR}` reference or an
  obvious placeholder
- Warns about unknown fields (typos like `comand`), unknown transport
  types, `command` + `url` both set, and plain-`http` remote servers
- Every finding carries a `path` such as `mcpServers.api.env.API_KEY`
- Accepts a parsed object or raw JSON text
- ESM, Node.js >= 18, zero dependencies

## Install

```bash
git clone https://github.com/ppstarfos/mcp-config-doctor.git
cd mcp-config-doctor
npm test
```

Then import it from your own code:

```js
import { validateMcpConfig } from "./src/index.js";
```

## Usage

```js
import { readFileSync } from "node:fs";
import { validateMcpConfig } from "./src/index.js";

const raw = readFileSync("mcp.json", "utf8");
const { ok, errors, warnings } = validateMcpConfig(raw);

for (const e of errors) console.error(`ERROR   ${e.path}: ${e.message}`);
for (const w of warnings) console.warn(`WARNING ${w.path}: ${w.message}`);
if (!ok) process.exit(1);
```

A healthy config looks like this — note the `${...}` references instead of
real keys:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
      "env": { "SOME_TOKEN": "${SOME_TOKEN}" }
    },
    "remote": {
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${REMOTE_TOKEN}" }
    }
  }
}
```

And a config with a committed key is flagged (without printing the key):

```js
validateMcpConfig({
  mcpServers: {
    api: { command: "node", env: { API_KEY: "YOUR_API_KEY" } },
  },
});
// "YOUR_API_KEY" is an obvious placeholder, so this passes.
// A real-looking value instead produces:
// {
//   ok: true,
//   errors: [],
//   warnings: [{
//     path: "mcpServers.api.env.API_KEY",
//     message: "looks like a plaintext secret committed in config. ..."
//   }]
// }
```

## API

### `validateMcpConfig(config)`

- `config`: a parsed config object, or raw JSON text.
- Returns `{ ok, errors, warnings }`:
  - `ok` — `true` when there are no errors (warnings may still exist)
  - `errors` / `warnings` — arrays of `{ path, message }`, where `path`
    names the exact server and field, e.g. `mcpServers.remote.url`

### What is checked

| Area | Checks |
| --- | --- |
| Root | Valid JSON, object root, `mcpServers` present and an object |
| Local server | Non-empty string `command`; `args` an array of strings; `env` an object of strings; `cwd` a string |
| Remote server | Valid `url` with http(s)/ws(s) protocol; `headers` an object of strings |
| Secrets | Secret-looking names in `env`/`headers` with non-placeholder values warn |
| Hygiene | Unknown fields, unknown `type`, `command`+`url`, plain http, bad `disabled`/`timeout` types |

## Contributing

Issues and pull requests are welcome. If a real-world config shape is
flagged incorrectly, please open an issue with a minimal example (secrets
removed) and add a test case.

## License

[MIT](./LICENSE) © 2026 ppstarfos
