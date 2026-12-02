import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { PubliqApiError } from "../http/errors.js";

/** Wraps a value as a successful tool result, serialized as readable JSON. */
export function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

/** Wraps a message as a failed tool result, so the model sees the error and can correct itself. */
export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/**
 * Runs a tool body and converts publiq API errors into tool errors.
 *
 * API errors are expected (validation, permissions, unknown ids) and must reach the model.
 * Anything else is a bug and is rethrown, so the MCP SDK reports it as an internal error.
 */
export async function runTool(body: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof PubliqApiError) return errorResult(error.message);
    throw error;
  }
}
