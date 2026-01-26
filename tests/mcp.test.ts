/**
 * MCP Integration Tests
 * 
 * These tests spawn the actual MCP server and communicate
 * with it via the MCP SDK client, validating the full protocol stack.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createMCPTestContext, callTool, listTools, MCPTestContext } from "./harness.js";

describe("MCP Server Integration", () => {
    let ctx: MCPTestContext;

    beforeAll(async () => {
        ctx = await createMCPTestContext();
    }, 30000);

    afterAll(async () => {
        await ctx.cleanup();
    });

    describe("Server Initialization", () => {
        it("should connect successfully", () => {
            expect(ctx.client).toBeDefined();
        });

        it("should expose all expected tools", async () => {
            const tools = await listTools(ctx.client);
            expect(tools).toContain("wiki.search");
            expect(tools).toContain("wiki.get_page");
            expect(tools).toContain("wiki.quote");
            expect(tools).toContain("wiki.list");
            expect(tools).toContain("wiki.reindex");
        });
    });

    describe("wiki.reindex", () => {
        it("should index all wiki pages", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.reindex");
            expect(isError).toBe(false);
            expect(result).toHaveProperty("message");
            expect((result as { message: string }).message).toMatch(/Indexed \d+ pages/);
        });
    });

    describe("wiki.list", () => {
        it("should return all pages when no filters specified", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.list");
            expect(isError).toBe(false);

            const data = result as { pages: Array<{ path: string; type: string; title: string }> };
            expect(data.pages).toBeInstanceOf(Array);
            expect(data.pages.length).toBeGreaterThan(0);
        });

        it("should filter by type", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.list", {
                type: "character",
            });
            expect(isError).toBe(false);

            const data = result as { pages: Array<{ path: string; type: string }> };
            expect(data.pages.length).toBeGreaterThan(0);
            data.pages.forEach((page) => {
                expect(page.type).toBe("character");
            });
        });

        it("should filter by tag", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.list", {
                tag: "main-character",
            });
            expect(isError).toBe(false);

            const data = result as { pages: Array<{ path: string }> };
            expect(data.pages.length).toBeGreaterThan(0);
            // Kazalt should be in results
            expect(data.pages.some((p) => p.path.includes("kazalt"))).toBe(true);
        });

        it("should return empty array for non-existent type", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.list", {
                type: "nonexistent",
            });
            expect(isError).toBe(false);

            const data = result as { pages: Array<unknown> };
            expect(data.pages).toEqual([]);
        });
    });

    describe("wiki.get_page", () => {
        it("should return full page content", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.get_page", {
                path: "/characters/kazalt",
            });
            expect(isError).toBe(false);

            const page = result as {
                title: string;
                path: string;
                type: string;
                tags: string[];
                body_md: string;
            };

            expect(page.title).toBe("Kazalt");
            expect(page.path).toBe("/characters/kazalt");
            expect(page.type).toBe("character");
            expect(page.tags).toContain("main-character");
            expect(page.body_md).toContain("protagonist");
        });

        it("should handle path without leading slash", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.get_page", {
                path: "characters/kazalt",
            });
            expect(isError).toBe(false);

            const page = result as { title: string };
            expect(page.title).toBe("Kazalt");
        });

        it("should return error for non-existent page", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.get_page", {
                path: "/does/not/exist",
            });
            expect(isError).toBe(true);

            const error = result as { error: string };
            expect(error.error).toBe("Page not found");
        });
    });

    describe("wiki.search", () => {
        it("should find pages matching query", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.search", {
                query: "Aetherwood",
            });
            expect(isError).toBe(false);

            const data = result as { matches: Array<{ path: string; snippet: string; score: number }> };
            expect(data.matches.length).toBeGreaterThan(0);

            // Should find the magic system page
            const magicPage = data.matches.find((m) => m.path.includes("magic-aetherwood"));
            expect(magicPage).toBeDefined();
        });

        it("should return snippets with search context", async () => {
            const { result } = await callTool(ctx.client, "wiki.search", {
                query: "protagonist",
            });

            const data = result as { matches: Array<{ snippet: string }> };
            expect(data.matches.length).toBeGreaterThan(0);
            // Snippet should contain the search term (possibly with highlighting)
            expect(data.matches[0].snippet.toLowerCase()).toContain("protagonist");
        });

        it("should include citation in results", async () => {
            const { result } = await callTool(ctx.client, "wiki.search", {
                query: "Frastown",
            });

            const data = result as { matches: Array<{ citation: { path: string; version: string } }> };
            expect(data.matches.length).toBeGreaterThan(0);
            expect(data.matches[0].citation).toHaveProperty("path");
            expect(data.matches[0].citation).toHaveProperty("version");
        });

        it("should filter by path prefix", async () => {
            const { result } = await callTool(ctx.client, "wiki.search", {
                query: "Kazalt",
                filters: { path_prefix: "/chapters" },
            });

            const data = result as { matches: Array<{ path: string }> };
            // All results should be from chapters
            data.matches.forEach((m) => {
                expect(m.path.startsWith("/chapters")).toBe(true);
            });
        });

        it("should respect k limit", async () => {
            const { result } = await callTool(ctx.client, "wiki.search", {
                query: "the",
                k: 2,
            });

            const data = result as { matches: Array<unknown> };
            expect(data.matches.length).toBeLessThanOrEqual(2);
        });

        it("should return empty for no matches", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.search", {
                query: "xyznonexistentterm123",
            });
            expect(isError).toBe(false);

            const data = result as { matches: Array<unknown> };
            expect(data.matches).toEqual([]);
        });
    });

    describe("wiki.quote", () => {
        it("should extract exact lines from a page", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.quote", {
                path: "/characters/kazalt",
                line_start: 1,
                line_end: 3,
            });
            expect(isError).toBe(false);

            const data = result as { text: string; citation: object };
            expect(data.text).toBeDefined();
            expect(data.text.split("\n").length).toBeLessThanOrEqual(3);
        });

        it("should include citation with line numbers", async () => {
            const { result } = await callTool(ctx.client, "wiki.quote", {
                path: "/characters/kazalt",
                line_start: 5,
                line_end: 10,
            });

            const data = result as {
                citation: { path: string; version: string; line_start: number; line_end: number };
            };
            expect(data.citation.path).toBe("/characters/kazalt");
            expect(data.citation.line_start).toBe(5);
            expect(data.citation.line_end).toBe(10);
        });

        it("should handle single line quote", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.quote", {
                path: "/characters/kazalt",
                line_start: 1,
                line_end: 1,
            });
            expect(isError).toBe(false);

            const data = result as { text: string };
            expect(data.text.split("\n").length).toBe(1);
        });

        it("should return error for non-existent page", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.quote", {
                path: "/does/not/exist",
                line_start: 1,
                line_end: 5,
            });
            expect(isError).toBe(true);

            const error = result as { error: string };
            expect(error.error).toBe("Page not found");
        });

        it("should handle out-of-bounds line numbers gracefully", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.quote", {
                path: "/characters/kazalt",
                line_start: 1000,
                line_end: 1005,
            });
            expect(isError).toBe(false);

            const data = result as { text: string };
            // Should return empty string for lines that don't exist
            expect(data.text).toBe("");
        });
    });

    describe("Error Handling", () => {
        it("should return error for unknown tool", async () => {
            try {
                await ctx.client.callTool({ name: "wiki.nonexistent", arguments: {} });
                expect.fail("Should have thrown");
            } catch (error) {
                // Expected - MCP throws for unknown tools
                expect(error).toBeDefined();
            }
        });

        it("should handle missing required arguments", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.get_page", {});
            expect(isError).toBe(true);
        });

        it("should handle invalid argument types", async () => {
            const { result, isError } = await callTool(ctx.client, "wiki.quote", {
                path: "/characters/kazalt",
                line_start: "not a number",
                line_end: 5,
            });
            expect(isError).toBe(true);
        });
    });
});
