/**
 * MCP Test Harness
 * 
 * Provides utilities to spawn the MCP server as a child process
 * and communicate with it via the MCP client SDK.
 */

import { spawn, ChildProcess } from "child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

export interface MCPTestContext {
    client: Client;
    transport: StdioClientTransport;
    serverProcess: ChildProcess;
    cleanup: () => Promise<void>;
}

/**
 * Spawns the MCP server and connects a client to it.
 * Returns a context object with the client and cleanup function.
 */
export async function createMCPTestContext(): Promise<MCPTestContext> {
    const serverPath = path.join(PROJECT_ROOT, "dist", "index.js");
    const wikiContentPath = path.join(PROJECT_ROOT, "wiki-content");
    const testDbPath = path.join(PROJECT_ROOT, "data", "test-wiki-index.db");

    // Create transport that spawns the server
    const transport = new StdioClientTransport({
        command: "node",
        args: [serverPath],
        env: {
            ...process.env,
            WIKI_REPO_PATH: wikiContentPath,
            DB_PATH: testDbPath,
        },
    });

    // Create MCP client
    const client = new Client(
        {
            name: "mcp-test-client",
            version: "1.0.0",
        },
        {
            capabilities: {},
        }
    );

    // Connect client to server
    await client.connect(transport);

    // Get reference to the spawned process
    const serverProcess = (transport as any)._process as ChildProcess;

    const cleanup = async () => {
        try {
            await client.close();
        } catch {
            // Ignore close errors
        }
        if (serverProcess && !serverProcess.killed) {
            serverProcess.kill("SIGTERM");
        }
    };

    return {
        client,
        transport,
        serverProcess,
        cleanup,
    };
}

/**
 * Helper to call a tool and parse the JSON result.
 */
export async function callTool(
    client: Client,
    name: string,
    args: Record<string, unknown> = {}
): Promise<{ result: unknown; isError: boolean }> {
    const response = await client.callTool({ name, arguments: args });

    const content = response.content as Array<{ type: string; text?: string }>;
    const textContent = content.find((c) => c.type === "text");

    if (!textContent?.text) {
        throw new Error(`No text content in response from ${name}`);
    }

    return {
        result: JSON.parse(textContent.text),
        isError: response.isError === true,
    };
}

/**
 * Helper to list all available tools.
 */
export async function listTools(client: Client): Promise<string[]> {
    const response = await client.listTools();
    return response.tools.map((t) => t.name);
}
