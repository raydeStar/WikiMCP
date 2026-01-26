#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { Indexer } from "./indexer.js";

// Tool input schemas
const SearchInputSchema = z.object({
    query: z.string().describe("Search query text"),
    filters: z
        .object({
            type: z.string().optional().describe("Filter by page type (chapter, character, location, etc.)"),
            tags: z.array(z.string()).optional().describe("Filter by tags"),
            path_prefix: z.string().optional().describe("Filter by path prefix"),
        })
        .optional()
        .describe("Optional filters"),
    k: z.number().optional().default(10).describe("Number of results to return"),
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
    title: z.string().describe("Title of the page"),
    type: z.string().describe("Type of page (character, location, chapter, etc.)"),
    path: z.string().describe("Relative path (e.g. 'characters/new-hero') - 'en/' prefix is optional/auto-added"),
    tags: z.array(z.string()).optional().describe("List of tags"),
    content: z.string().describe("Markdown content (body only, frontmatter is auto-generated)"),
});

import fs from "fs";
import path from "path";
import { WIKI_REPO_PATH } from "./config.js";

// ... [rest of file]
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
    return {
        tools: [
            {
                name: "wiki.search",
                description:
                    "Search the wiki for pages matching a query. Returns snippets with citations for verification.",
                inputSchema: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "Search query text" },
                        filters: {
                            type: "object",
                            properties: {
                                type: { type: "string", description: "Filter by page type" },
                                tags: { type: "array", items: { type: "string" }, description: "Filter by tags" },
                                path_prefix: { type: "string", description: "Filter by path prefix" },
                            },
                        },
                        k: { type: "number", description: "Number of results (default 10)" },
                    },
                    required: ["query"],
                },
            },
            {
                name: "wiki.get_page",
                description:
                    "Fetch the full content of a wiki page for detailed analysis.",
                inputSchema: {
                    type: "object",
                    properties: {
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
                        path: { type: "string", description: "Path to the wiki page" },
                        line_start: { type: "number", description: "Starting line (1-indexed)" },
                        line_end: { type: "number", description: "Ending line (1-indexed, inclusive)" },
                    },
                    required: ["path", "line_start", "line_end"],
                },
            },
            {
                name: "wiki.list",
                description:
                    "List all wiki pages, optionally filtered by type or tag.",
                inputSchema: {
                    type: "object",
                    properties: {
                        type: { type: "string", description: "Filter by page type" },
                        tag: { type: "string", description: "Filter by tag" },
                    },
                },
            },
            {
                name: "wiki.reindex",
                description:
                    "Refresh the wiki index by rescanning all pages. Use after wiki content has been updated.",
                inputSchema: {
                    type: "object",
                    properties: {},
                },
            },
            {
                name: "wiki.create_page",
                description: "Create a new wiki page with automatic frontmatter. Safely writes to the filesystem.",
                inputSchema: {
                    type: "object",
                    properties: {
                        title: { type: "string" },
                        type: { type: "string" },
                        path: { type: "string", description: "Path relative to wiki root (e.g. locations/city)" },
                        tags: { type: "array", items: { type: "string" } },
                        content: { type: "string", description: "Markdown body content" },
                    },
                    required: ["title", "type", "path", "content"],
                },
            },
        ],
    };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
        switch (name) {
            case "wiki.search": {
                const input = SearchInputSchema.parse(args);
                const results = indexer.search(input.query, input.filters, input.k);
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

            case "wiki.create_page": {
                const input = CreatePageInputSchema.parse(args);

                // normalize path: strip leading / and en/
                let relPath = input.path.replace(/^\//, "");
                if (!relPath.startsWith("en/")) {
                    relPath = "en/" + relPath;
                }
                if (!relPath.endsWith(".md")) {
                    relPath += ".md";
                }

                const fullPath = path.join(WIKI_REPO_PATH, relPath);

                // Prevent directory traversal
                if (!fullPath.startsWith(WIKI_REPO_PATH)) {
                    throw new Error("Invalid path");
                }

                const dir = path.dirname(fullPath);
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }

                const tags = input.tags || [];
                const tagsString = tags.join(", "); // Use csv format for safety with Wiki.js

                const fileContent = `---
title: "${input.title}"
type: ${input.type}
tags: ${tagsString}
---

# ${input.title}

${input.content}`;

                fs.writeFileSync(fullPath, fileContent);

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
