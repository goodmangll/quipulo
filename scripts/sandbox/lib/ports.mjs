import net from "node:net";
import { RESERVED_PORTS } from "./config.mjs";
import { SandboxError } from "./errors.mjs";

/** Bind-test a loopback port; mirrors the old Python probe. */
export function isPortInUse(port) {
    return new Promise((resolvePromise) => {
        const server = net.createServer();
        server.once("error", () => resolvePromise(true));
        server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
            server.close(() => resolvePromise(false));
        });
    });
}

/**
 * Pick the first free port in the configured pool.
 * The daily SiYuan port (6807) and any persisted/taken port are never allocated.
 */
export async function allocatePort({
    range,
    taken = [],
    reserved = RESERVED_PORTS,
    probe = isPortInUse,
}) {
    const [lo, hi] = range;
    const blocked = new Set([...taken, ...reserved]);
    for (let port = lo; port <= hi; port += 1) {
        if (blocked.has(port)) {
            continue;
        }
        if (!(await probe(port))) {
            return port;
        }
    }
    throw new SandboxError(
        `No free sandbox port in ${lo}-${hi} (taken: ${[...taken].sort((a, b) => a - b).join(", ") || "none"}). `
        + "Destroy unused sandboxes or adjust portRange in .local/sandbox/config.json.",
    );
}
