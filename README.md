<p align="center">
  <img src="src/www/images/_raydeStar.png" alt="WikiMCP" width="120" />
</p>

<h1 align="center">WikiMCP</h1>

<p align="center">
  MCP server for a Wiki.js project. Provides full-text search, page retrieval, and optional page creation via the Model Context Protocol.
</p>

> **Note:** The `wiki-content/` folder contains sample fantasy novel data for testing and demonstration. This is not real content — feel free to replace it with your own wiki pages.

---

## Quick Start (Sample Data)

```powershell
git clone <your-repo-url> WikiMCP
cd WikiMCP
.\bootstrap-local.ps1 -OpenUi
```

This starts the full stack with preloaded fantasy novel content. Wiki.js opens at `http://localhost:3030`.

---

## Setup Paths

### 1. Local with sample data (default)

```powershell
.\bootstrap-local.ps1 -OpenUi
```

Uses `./wiki-content` which contains characters, locations, chapters, etc.

### 2. Local with empty wiki

```powershell
.\bootstrap-local.ps1 -ContentMode Empty -OpenUi
```

Creates `./wiki-content-empty` with just the `en/` locale folder. Your sample data stays untouched.

### 3. Local with custom content path

```powershell
.\bootstrap-local.ps1 -ContentMode Path -ContentPath "D:\my-wiki" -OpenUi
```

Point to any folder on your machine.

### 4. Production / deployed environment

1. Create `.env` from `.env.example`:
   ```
   WIKI_DB_PASSWORD=your-strong-password
   WIKI_CONTENT_DIR=/absolute/path/to/content
   MCP_AUTH_USERNAME=your-user
   MCP_AUTH_PASSWORD=your-pass
   ```

2. Start with production overrides:
   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```

Production mode disables `stdin_open`/`tty` and adds log rotation.

### 5. Reset everything (wipe DB, keep content)

```powershell
.\bootstrap-local.ps1 -Reset -OpenUi
```

This removes Docker volumes and rebuilds from scratch. Content in `wiki-content` survives.

---

## Wiki.js First-Run Setup

After containers start:

1. Open `http://localhost:3030`
2. Complete the Wiki.js setup wizard (create admin account, etc.)
3. Go to **Administration → Storage → Local File System** (or Git)
4. Set the path to: `file:///wiki-storage`
5. Click **Apply** and **Import Everything**

Your markdown files will appear in the wiki.

---

## Connecting an LLM / MCP Client

The MCP server communicates via **stdio** (stdin/stdout). Configure your MCP client to spawn it directly.

### Cursor / Claude Desktop config

Add to your MCP settings (e.g., `mcp-config.json`):

```json
{
  "mcpServers": {
    "novel-wiki": {
      "command": "node",
      "args": ["dist/index.js"],
      "cwd": "C:/Users/YourName/WikiMCP",
      "env": {
        "WIKI_REPO_PATH": "C:/Users/YourName/WikiMCP/wiki-content",
        "WIKI_WRITE_ENABLED": "false",
        "MCP_AUTH_USERNAME": "",
        "MCP_AUTH_PASSWORD": ""
      }
    }
  }
}
```

Adjust paths for your system. See `mcp-config.example.json` for reference.

### Build the server first

```powershell
npm install
npm run build
```

The MCP client spawns `node dist/index.js` directly—no Docker needed for the MCP server itself. Docker is only for Wiki.js + Postgres.

---

## MCP Authentication (Optional)

When `MCP_AUTH_USERNAME` and `MCP_AUTH_PASSWORD` are both set, every tool call must include credentials:

```json
{
  "auth": {
    "username": "your-user",
    "password": "your-pass"
  },
  "query": "Kazalt"
}
```

To mirror your DB credentials for MCP auth:

```powershell
.\bootstrap-local.ps1 -AuthFromDb
```

Or set them explicitly:

```powershell
.\bootstrap-local.ps1 -McpAuthUsername "admin" -McpAuthPassword "secret"
```

---

## Write Operations

`wiki.create_page` is **disabled by default**. To enable:

1. Set `WIKI_WRITE_ENABLED=true` in `.env`
2. Remove `:ro` from the MCP volume mount in `docker-compose.yml`:
   ```yaml
   - ${WIKI_CONTENT_DIR:-./wiki-content}:/wiki
   ```

Or use the bootstrap flag:

```powershell
.\bootstrap-local.ps1 -WriteEnabled
```

---

## Available MCP Tools

| Tool | Description |
|------|-------------|
| `wiki.search` | Full-text search with filters (type, tags, path prefix) |
| `wiki.get_page` | Retrieve full page content by path |
| `wiki.quote` | Extract specific lines from a page (for citations) |
| `wiki.list` | List all pages, optionally filtered by type or tag |
| `wiki.reindex` | Rebuild the search index |
| `wiki.create_page` | Create a new page (requires `WIKI_WRITE_ENABLED=true`) |

---

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `WIKI_DB_NAME` | Postgres database name | `wikijs` |
| `WIKI_DB_USER` | Postgres username | `wikijs` |
| `WIKI_DB_PASSWORD` | Postgres password | *required* |
| `WIKI_CONTENT_DIR` | Content folder path | `./wiki-content` |
| `WIKI_WRITE_ENABLED` | Enable `wiki.create_page` | `false` |
| `MCP_AUTH_USERNAME` | MCP auth username | *empty* |
| `MCP_AUTH_PASSWORD` | MCP auth password | *empty* |
| `WIKI_REPO_PATH` | Path inside MCP container | `/wiki` |
| `DB_PATH` | SQLite index path | `/app/data/wiki-index.db` |

---

## Project Structure

```
WikiMCP/
├── src/
│   ├── index.ts        # MCP server entry point
│   ├── indexer.ts      # SQLite FTS indexer
│   └── config.ts       # Environment config
├── wiki-content/       # Sample markdown content
├── docker-compose.yml  # Local dev stack
├── docker-compose.prod.yml  # Production overrides
├── bootstrap-local.ps1 # PowerShell setup script
├── Dockerfile          # MCP server container
└── .env.example        # Environment template
```

---

## Troubleshooting

### "password authentication failed"
The Postgres volume has old credentials. Reset with:
```powershell
.\bootstrap-local.ps1 -Reset
```

### "detected dubious ownership in repository"
Git safety check. The compose file already configures `safe.directory`. Restart the wiki-js container:
```powershell
docker compose restart wiki-js
```

### MCP server not connecting
- Ensure `npm run build` completed successfully
- Check paths in your MCP client config are absolute
- Verify `WIKI_REPO_PATH` points to actual content

---

## License

ISC

---

<p align="center">
  Made with &#10084; by <a href="https://github.com/_raydeStar">_raydeStar</a>
</p>
