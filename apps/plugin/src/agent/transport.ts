/**
 * Kernel transport adapter: routes `@quipulo/siyuan-client` calls through SiYuan's
 * plugin-scoped `siyuan.client.fetch`, which only allows SiYuan's own `/api/*` endpoints.
 */

import type { KernelResponse } from "@quipulo/siyuan-client/api/blocks";
import { setTransport } from "@quipulo/siyuan-client/api/blocks";

export interface KernelFetchResponse {
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
}

export interface KernelFetchClient {
    fetch: (
        path: string,
        init?: { method?: string; headers?: Record<string, string>; body?: string },
    ) => Promise<KernelFetchResponse>;
}

export function installKernelTransport(client: KernelFetchClient): void {
    setTransport(async (url, data) => {
        const res = await client.fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data ?? {}),
        });
        if (!res.ok) {
            return { code: res.status, msg: `HTTP ${res.status}` };
        }
        const body = await res.json();
        if (body === null || typeof body !== "object" || typeof (body as { code?: unknown }).code !== "number") {
            throw new Error(`quipulo: ${url} returned an invalid response`);
        }
        return body as KernelResponse;
    });
}
