/**
 * Agent tool errors: stable machine-readable code + concise English message.
 *
 * Capability handlers signal failure by throwing. SiYuan converts a rejected handler into an
 * MCP `isError` tool result whose text contains the thrown message, so the code and hint
 * must be inside that message.
 */

export interface CodedToolError extends Error {
    code: string;
}

export function fail(code: string, message: string, hint?: string): never {
    const suffix = hint ? ` Hint: ${hint}` : "";
    const error = new Error(`${code}: ${message}${suffix}`) as CodedToolError;
    error.name = "ToolError";
    error.code = code;
    throw error;
}

export function isToolError(error: unknown): error is CodedToolError {
    return error instanceof Error && typeof (error as { code?: unknown }).code === "string";
}

export function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
