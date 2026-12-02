import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { PubliqApiError } from "../http/errors.js";

/**
 * Wraps a value as a successful tool result, serialized as compact JSON. Models read it as
 * easily as indented JSON, and full event documents are a third smaller without the indentation.
 */
export function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

/** Wraps a message as a failed tool result, so the model sees the error and can correct itself. */
export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/**
 * Runs a tool body and converts publiq API errors into tool errors.
 *
 * API errors are expected (validation, permissions, unknown ids) and must reach the model, so
 * they become an `isError` result with publiq's problem details. Anything else (a network
 * failure, a bug) is rethrown; the MCP SDK then also returns it as an `isError` result, with
 * only the error message as text.
 */
export async function runTool(body: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof PubliqApiError) return errorResult(error.message);
    throw error;
  }
}
