import path from "path";

// Path to the Git-backed wiki repository
export const WIKI_REPO_PATH = process.env.WIKI_REPO_PATH || path.join(process.cwd(), "wiki-content");

// Path to the SQLite database for FTS indexing
export const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "data", "wiki-index.db");

// Gate write operations behind an explicit opt-in
export const WIKI_WRITE_ENABLED = (process.env.WIKI_WRITE_ENABLED || "").toLowerCase() === "true";

// Optional MCP auth (enforced when both are set)
export const MCP_AUTH_USERNAME = process.env.MCP_AUTH_USERNAME || "";
export const MCP_AUTH_PASSWORD = process.env.MCP_AUTH_PASSWORD || "";
