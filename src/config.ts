import path from "path";

// Path to the Git-backed wiki repository
export const WIKI_REPO_PATH = process.env.WIKI_REPO_PATH || path.join(process.cwd(), "wiki-content");

// Path to the SQLite database for FTS indexing
export const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "data", "wiki-index.db");
