#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import matter from "gray-matter";
import { z } from "zod";
import { Indexer } from "./indexer.js";
import { MCP_AUTH_PASSWORD, MCP_AUTH_USERNAME, WIKI_REPO_PATH, WIKI_WRITE_ENABLED } from "./config.js";

const MAX_SEARCH_RESULTS = 50;

type ToolDefinition = {
    name: string;
    description: string;
    inputSchema: {
        type: "object";
        properties: Record<string, unknown>;
        required?: string[];
    };
};

const MCP_AUTH_ENABLED = MCP_AUTH_USERNAME.length > 0 || MCP_AUTH_PASSWORD.length > 0;
const MCP_AUTH_VALID = MCP_AUTH_USERNAME.length > 0 && MCP_AUTH_PASSWORD.length > 0;

const authSchemaProperty = {
    auth: {
        type: "object",
        description: "Required if MCP_AUTH_USERNAME and MCP_AUTH_PASSWORD are set.",
        properties: {
            username: { type: "string", description: "MCP auth username" },
            password: { type: "string", description: "MCP auth password" },
        },
    },
};

function getAuthError(args: unknown): string | null {
    if (!MCP_AUTH_ENABLED) {
        return null;
    }

    if (!MCP_AUTH_VALID) {
        return "Authentication is misconfigured. Set both MCP_AUTH_USERNAME and MCP_AUTH_PASSWORD.";
    }

    if (!args || typeof args !== "object") {
        return "Authentication required.";
    }

    const auth = (args as Record<string, unknown>).auth;
    if (!auth || typeof auth !== "object") {
        return "Authentication required.";
    }

    const username = (auth as Record<string, unknown>).username;
    const password = (auth as Record<string, unknown>).password;

    if (typeof username !== "string" || typeof password !== "string") {
        return "Authentication required.";
    }

    if (username !== MCP_AUTH_USERNAME || password !== MCP_AUTH_PASSWORD) {
        return "Invalid credentials.";
    }

    return null;
}

// Tool input schemas
const SearchInputSchema = z.object({
    query: z.string().min(1).describe("Search query text"),
    filters: z
        .object({
            type: z.string().optional().describe("Filter by page type (chapter, character, location, etc.)"),
            tags: z.array(z.string().min(1)).optional().describe("Filter by tags (all must match)"),
            path_prefix: z.string().optional().describe("Filter by path prefix"),
        })
        .optional()
        .describe("Optional filters"),
    k: z
        .number()
        .int()
        .min(1)
        .max(MAX_SEARCH_RESULTS)
        .optional()
        .default(10)
        .describe("Number of results to return"),
});

const GetPageInputSchema = z.object({
    path: z.string().describe("Path to the wiki page (e.g., /characters/kazalt)"),
});

const QuoteInputSchema = z.object({
    path: z.string().describe("Path to the wiki page"),
    line_start: z.number().describe("Starting line number (1-indexed)"),
    line_end: z.number().describe("Ending line number (1-indexed, inclusive)"),
});

const ListInputSchema = z.object({
    type: z.string().optional().describe("Filter by page type"),
    tag: z.string().optional().describe("Filter by tag"),
});

// Initialize indexer
const indexer = new Indexer();
// Start watcher immediately
indexer.watch();

const CreatePageInputSchema = z.object({
    title: z.string().min(1).describe("Title of the page"),
    type: z.string().min(1).describe("Type of page (character, location, chapter, etc.)"),
    path: z
        .string()
        .min(1)
        .describe("Relative path (e.g. 'characters/new-hero') - 'en/' prefix is optional/auto-added"),
    tags: z.array(z.string().min(1)).optional().describe("List of tags"),
    content: z.string().describe("Markdown content (body only, frontmatter is auto-generated)"),
    overwrite: z.boolean().optional().default(false).describe("Overwrite existing page if it already exists"),
});

const ContextBundleInputSchema = z.object({
    topic: z.string().min(1).describe("The topic to gather context about (e.g. 'Kazalt', 'Aether Magic')"),
    maxPages: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .default(5)
        .describe("Maximum number of related pages to include (default 5, max 20)"),
});

/**
 * Extracts a short summary from markdown body.
 * Strips headers and returns first ~200 chars.
 */
function extractSummary(bodyMd: string, maxLength: number = 200): string {
    const lines = bodyMd.split("\n");
    const contentLines: string[] = [];

    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("#")) continue;
        if (trimmed.length === 0) continue;
        contentLines.push(trimmed);
        if (contentLines.join(" ").length >= maxLength) break;
    }

    const summary = contentLines.join(" ");
    if (summary.length > maxLength) {
        return summary.substring(0, maxLength).replace(/\s+\S*$/, "") + "...";
    }
    return summary;
}

const server = new Server(
    {
        name: "novel-wiki-mcp",
        version: "1.0.0",
    },
    {
        capabilities: {
            tools: {},
        },
    }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools: ToolDefinition[] = [
        {
            name: "wiki.search",
            description:
                "Search the wiki for pages matching a query. Returns snippets with citations for verification.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                    query: { type: "string", description: "Search query text" },
                    filters: {
                        type: "object",
                        properties: {
                            type: { type: "string", description: "Filter by page type" },
                            tags: {
                                type: "array",
                                items: { type: "string" },
                                description: "Filter by tags (all must match)",
                            },
                            path_prefix: { type: "string", description: "Filter by path prefix" },
                        },
                    },
                    k: {
                        type: "number",
                        description: `Number of results (default 10, max ${MAX_SEARCH_RESULTS})`,
                        minimum: 1,
                        maximum: MAX_SEARCH_RESULTS,
                    },
                },
                required: ["query"],
            },
        },
        {
            name: "wiki.get_page",
            description: "Fetch the full content of a wiki page for detailed analysis.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                    path: { type: "string", description: "Path to the wiki page" },
                },
                required: ["path"],
            },
        },
        {
            name: "wiki.quote",
            description:
                "Extract an exact quote from a wiki page by line numbers. Use this for citations and receipts.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                    path: { type: "string", description: "Path to the wiki page" },
                    line_start: { type: "number", description: "Starting line (1-indexed)" },
                    line_end: { type: "number", description: "Ending line (1-indexed, inclusive)" },
                },
                required: ["path", "line_start", "line_end"],
            },
        },
        {
            name: "wiki.list",
            description: "List all wiki pages, optionally filtered by type or tag.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                    type: { type: "string", description: "Filter by page type" },
                    tag: { type: "string", description: "Filter by tag" },
                },
            },
        },
        {
            name: "wiki.reindex",
            description: "Refresh the wiki index by rescanning all pages. Use after wiki content has been updated.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                },
            },
        },
        {
            name: "wiki.get_context_bundle",
            description:
                "Get everything relevant about a topic in one call: main page, related pages, summaries, and citations. Use this when you need comprehensive context about a subject.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                    topic: { type: "string", description: "The topic to gather context about" },
                    maxPages: {
                        type: "number",
                        description: "Maximum number of related pages to include (default 5, max 20)",
                        minimum: 1,
                        maximum: 20,
                    },
                },
                required: ["topic"],
            },
        },
    ];

    if (WIKI_WRITE_ENABLED) {
        tools.push({
            name: "wiki.create_page",
            description: "Create a new wiki page with automatic frontmatter. Safely writes to the filesystem.",
            inputSchema: {
                type: "object",
                properties: {
                    ...authSchemaProperty,
                    title: { type: "string", description: "Title of the page" },
                    type: { type: "string", description: "Type of page (character, location, chapter, etc.)" },
                    path: { type: "string", description: "Path relative to wiki root (e.g. locations/city)" },
                    tags: { type: "array", items: { type: "string" }, description: "List of tags" },
                    content: { type: "string", description: "Markdown body content" },
                    overwrite: { type: "boolean", description: "Overwrite existing page if it already exists" },
                },
                required: ["title", "type", "path", "content"],
            },
        });
    }

    return {
        tools,
    };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: argsRaw } = request.params;
    const args = argsRaw ?? {};
    const authError = getAuthError(args);
    if (authError) {
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({ error: authError }),
                },
            ],
            isError: true,
        };
    }

    try {
        switch (name) {
            case "wiki.search": {
                const input = SearchInputSchema.parse(args);
                const query = input.query.trim();
                if (!query) {
                    throw new Error("Query is required");
                }
                const normalizedFilters = input.filters
                    ? {
                          ...input.filters,
                          tags: input.filters.tags
                              ?.map((tag) => tag.trim())
                              .filter((tag) => tag.length > 0),
                      }
                    : undefined;
                const results = indexer.search(query, normalizedFilters, input.k);
                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify({ matches: results }, null, 2),
                        },
                    ],
                };
            }

            case "wiki.get_page": {
                const input = GetPageInputSchema.parse(args);
                const page = indexer.getPage(input.path);
                if (!page) {
                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({ error: "Page not found", path: input.path }),
                            },
                        ],
                        isError: true,
                    };
                }
                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify(page, null, 2),
                        },
                    ],
                };
            }

            case "wiki.quote": {
                const input = QuoteInputSchema.parse(args);
                const result = indexer.quote(input.path, input.line_start, input.line_end);
                if (!result) {
                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({ error: "Page not found", path: input.path }),
                            },
                        ],
                        isError: true,
                    };
                }
                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify(result, null, 2),
                        },
                    ],
                };
            }

            case "wiki.list": {
                const input = ListInputSchema.parse(args);
                const pages = indexer.listPages({ type: input.type, tag: input.tag });
                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify({ pages }, null, 2),
                        },
                    ],
                };
            }

            case "wiki.reindex": {
                const count = indexer.reindex();
                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify({ message: `Indexed ${count} pages` }),
                        },
                    ],
                };
            }

            case "wiki.get_context_bundle": {
                const input = ContextBundleInputSchema.parse(args);
                const topic = input.topic.trim();
                if (!topic) {
                    throw new Error("Topic is required");
                }

                // Search for the topic
                const searchResults = indexer.search(topic, undefined, input.maxPages + 5);

                if (searchResults.length === 0) {
                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({
                                    topic,
                                    mainPage: null,
                                    relatedPages: [],
                                    message: "No pages found for this topic",
                                }),
                            },
                        ],
                    };
                }

                // Get the main page (best match)
                const mainPagePath = searchResults[0].path;
                const mainPage = indexer.getPage(mainPagePath);

                interface ContextPage {
                    path: string;
                    title: string;
                    type: string;
                    summary: string;
                    relevanceScore: number;
                    citation: {
                        path: string;
                        version: string;
                    };
                }

                const relatedPages: ContextPage[] = [];
                const seenPaths = new Set<string>([mainPagePath]);

                // Add pages from main page's links (high relevance)
                if (mainPage?.links) {
                    for (const link of mainPage.links) {
                        if (relatedPages.length >= input.maxPages - 1) break;

                        const normalizedLink = link.startsWith("/") ? link : "/" + link;
                        if (seenPaths.has(normalizedLink)) continue;

                        const linkedPage = indexer.getPage(normalizedLink);
                        if (linkedPage) {
                            seenPaths.add(normalizedLink);
                            relatedPages.push({
                                path: linkedPage.path,
                                title: linkedPage.title,
                                type: linkedPage.type,
                                summary: extractSummary(linkedPage.body_md),
                                relevanceScore: 0.9,
                                citation: {
                                    path: linkedPage.path,
                                    version: linkedPage.version,
                                },
                            });
                        }
                    }
                }

                // Fill remaining slots from search results
                for (const result of searchResults.slice(1)) {
                    if (relatedPages.length >= input.maxPages - 1) break;
                    if (seenPaths.has(result.path)) continue;

                    const page = indexer.getPage(result.path);
                    if (page) {
                        seenPaths.add(result.path);
                        relatedPages.push({
                            path: page.path,
                            title: page.title,
                            type: page.type,
                            summary: extractSummary(page.body_md),
                            relevanceScore: result.score,
                            citation: {
                                path: page.path,
                                version: page.version,
                            },
                        });
                    }
                }

                const bundle = {
                    topic,
                    mainPage: mainPage
                        ? {
                              path: mainPage.path,
                              title: mainPage.title,
                              type: mainPage.type,
                              tags: mainPage.tags,
                              summary: extractSummary(mainPage.body_md, 300),
                              body_md: mainPage.body_md,
                              links: mainPage.links,
                              citation: {
                                  path: mainPage.path,
                                  version: mainPage.version,
                              },
                          }
                        : null,
                    relatedPages,
                    totalPagesFound: searchResults.length,
                };

                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify(bundle, null, 2),
                        },
                    ],
                };
            }

            case "wiki.create_page": {
                if (!WIKI_WRITE_ENABLED) {
                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({
                                    error: "Write operations are disabled. Set WIKI_WRITE_ENABLED=true to enable.",
                                }),
                            },
                        ],
                        isError: true,
                    };
                }

                const input = CreatePageInputSchema.parse(args);

                const rawPath = input.path.trim();
                if (rawPath.length === 0) {
                    throw new Error("Invalid path");
                }

                const normalizedInput = rawPath.replace(/\\/g, "/");
                if (/^[A-Za-z]:/.test(normalizedInput) || normalizedInput.startsWith("//")) {
                    throw new Error("Invalid path");
                }

                const normalizedPath = normalizedInput.replace(/^\/+/, "");
                if (normalizedPath.length === 0) {
                    throw new Error("Invalid path");
                }

                const segments = normalizedPath.split("/").filter(Boolean);
                if (segments.some((segment) => segment === "." || segment === "..")) {
                    throw new Error("Invalid path");
                }

                let relPath = normalizedPath;
                if (!relPath.startsWith("en/")) {
                    relPath = "en/" + relPath;
                }
                if (!relPath.endsWith(".md")) {
                    relPath += ".md";
                }

                const basePath = path.resolve(WIKI_REPO_PATH);
                const fullPath = path.resolve(basePath, relPath);
                const relative = path.relative(basePath, fullPath);

                // Keep paths on the estate; no wandering beyond the wiki root.
                if (relative.startsWith("..") || path.isAbsolute(relative)) {
                    throw new Error("Invalid path");
                }

                const dir = path.dirname(fullPath);
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }

                if (fs.existsSync(fullPath) && !input.overwrite) {
                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({ error: "Page already exists", path: relPath }),
                            },
                        ],
                        isError: true,
                    };
                }

                const title = input.title.trim();
                const pageType = input.type.trim();
                if (!title || !pageType) {
                    throw new Error("Title and type are required");
                }

                const tags = (input.tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0);
                const body = `# ${title}\n\n${input.content}`;
                const fileContent = matter.stringify(body, { title, type: pageType, tags }).trimEnd() + "\n";

                try {
                    fs.writeFileSync(fullPath, fileContent, { flag: input.overwrite ? "w" : "wx" });
                } catch (error) {
                    const ioError = error as NodeJS.ErrnoException;
                    if (ioError.code === "EEXIST") {
                        return {
                            content: [
                                {
                                    type: "text",
                                    text: JSON.stringify({ error: "Page already exists", path: relPath }),
                                },
                            ],
                            isError: true,
                        };
                    }
                    throw error;
                }

                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify({ message: `Created page at ${relPath}`, path: relPath }),
                        },
                    ],
                };
            }

            default:
                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify({ error: `Unknown tool: ${name}` }),
                        },
                    ],
                    isError: true,
                };
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({ error: message }),
                },
            ],
            isError: true,
        };
    }
});

// Main entry point
async function main() {
    // Index on startup
    console.error("Starting novel-wiki-mcp server...");
    indexer.reindex();
    indexer.watch();

    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("Server connected via stdio");
}

main().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(1);
});
