#!/usr/bin/env node
/**
 * Project-local SiYuan sandbox manager.
 *
 * Local usage: every registered linked worktree owns one isolated SiYuan sandbox
 * (container + workspace + loopback port + token). Runtime metadata lives in the
 * primary worktree under `.local/sandbox/`; build/test scripts discover the sandbox
 * binding from that metadata (or from the optional manual `.local/siyuan.json`).
 *
 * CI usage: `ci up|env|down` runs the same lifecycle as an ephemeral sandbox,
 * with the same port pool and plugin bootstrap.
 */
import process from "node:process";
import { SandboxError } from "./lib/errors.mjs";
import { resolveRepoContext } from "./lib/git.mjs";
import {
    autoSandboxes, ciDown, ciEnv, ciUp, clearTarget, createSandbox, destroySandboxes, doctor, envFor,
    execSandbox, gcSandboxes, linkSandbox, listSandboxes, renewSandbox, setPinned, setTarget,
    showStatus, showTarget, startSandbox, stopSandbox, testSandbox,
} from "./lib/lifecycle.mjs";

const HELP = `Usage: pnpm sandbox <command> [options]

Local sandboxes (one linked worktree -> one SiYuan container/workspace/port/token):
  create [--worktree PATH] [--name NAME] [--ttl MINUTES] [--max DAYS] [--image IMAGE]
  list [--json]
  status NAME
  env NAME
  link NAME
  test NAME [-- <test args>]
  exec NAME -- <command...>
  stop NAME | start NAME
  pin NAME | unpin NAME
  renew NAME [--max DAYS]
  destroy [NAME] [--force] [--all] [--all-idle]
  gc [--dry-run]
  doctor
  auto install|uninstall|status

External/daily target (.local/siyuan.json, tool-managed):
  target set --workspace PATH [--api URL] [--token TOKEN]
  target show [--json]
  target clear

Ephemeral CI sandbox (same lifecycle and port pool):
  ci up | ci env | ci down

Details: docs/local-testing.md`;

function takeFlag(args, name) {
    const index = args.indexOf(name);
    if (index === -1) {
        return null;
    }
    const value = args[index + 1];
    if (value == null || value.startsWith("--")) {
        throw new SandboxError(`Option ${name} requires a value`);
    }
    args.splice(index, 2);
    return value;
}

function takeBool(args, name) {
    const index = args.indexOf(name);
    if (index === -1) {
        return false;
    }
    args.splice(index, 1);
    return true;
}

function requireName(args, command) {
    const name = args.shift();
    if (!name) {
        throw new SandboxError(`Usage: sandbox ${command} NAME`);
    }
    return name;
}

function positionalAfterDoubleDash(args) {
    const index = args.indexOf("--");
    if (index === -1) {
        return args.slice();
    }
    return args.slice(index + 1);
}

async function run(argv) {
    const args = [...argv];
    const command = args.shift();
    if (!command || command === "help" || command === "--help" || command === "-h") {
        console.log(HELP);
        return 0;
    }

    if (command === "ci") {
        const action = args.shift();
        if (action === "up") {
            const ctx = resolveRepoContext();
            await ciUp(ctx);
            return 0;
        }
        if (action === "env") {
            const ctx = resolveRepoContext();
            ciEnv(ctx);
            return 0;
        }
        if (action === "down") {
            const ctx = resolveRepoContext();
            return ciDown(ctx);
        }
        throw new SandboxError("Usage: sandbox ci up|env|down");
    }

    const ctx = resolveRepoContext();

    if (command === "create") {
        const worktree = takeFlag(args, "--worktree");
        const name = takeFlag(args, "--name");
        const ttl = takeFlag(args, "--ttl");
        const max = takeFlag(args, "--max");
        const image = takeFlag(args, "--image");
        await createSandbox(ctx, {
            ...(worktree ? { worktree } : {}),
            ...(name ? { name } : {}),
            ...(ttl != null ? { ttl: Number(ttl) } : {}),
            ...(max != null ? { max: Number(max) } : {}),
            ...(image ? { image } : {}),
        });
        return 0;
    }

    if (command === "list") {
        const json = takeBool(args, "--json");
        listSandboxes(ctx, { json });
        return 0;
    }

    if (command === "status") {
        await showStatus(ctx, requireName(args, "status"));
        return 0;
    }

    if (command === "env") {
        envFor(ctx, requireName(args, "env"));
        return 0;
    }

    if (command === "link") {
        return linkSandbox(ctx, requireName(args, "link"));
    }

    if (command === "test") {
        const name = requireName(args, "test");
        const passthrough = positionalAfterDoubleDash(args);
        return testSandbox(ctx, name, passthrough);
    }

    if (command === "exec") {
        const name = requireName(args, "exec");
        const commandArgs = positionalAfterDoubleDash(args);
        if (commandArgs.length === 0) {
            throw new SandboxError("Usage: sandbox exec NAME -- <command...>");
        }
        return execSandbox(ctx, name, commandArgs);
    }

    if (command === "stop") {
        stopSandbox(ctx, requireName(args, "stop"));
        return 0;
    }

    if (command === "start") {
        await startSandbox(ctx, requireName(args, "start"));
        return 0;
    }

    if (command === "pin" || command === "unpin") {
        setPinned(ctx, requireName(args, command), command === "pin");
        return 0;
    }

    if (command === "renew") {
        const name = requireName(args, "renew");
        const max = takeFlag(args, "--max");
        renewSandbox(ctx, name, max != null ? Number(max) : undefined);
        return 0;
    }

    if (command === "destroy") {
        const force = takeBool(args, "--force");
        const all = takeBool(args, "--all");
        const allIdle = takeBool(args, "--all-idle");
        const name = all || allIdle ? null : args.shift() ?? null;
        destroySandboxes(ctx, { name, force, all, allIdle });
        return 0;
    }

    if (command === "gc") {
        const dryRun = takeBool(args, "--dry-run");
        gcSandboxes(ctx, { dryRun });
        return 0;
    }

    if (command === "target") {
        const action = args.shift();
        if (action === "set") {
            const workspace = takeFlag(args, "--workspace");
            const api = takeFlag(args, "--api");
            const token = takeFlag(args, "--token");
            if (args.length > 0) {
                throw new SandboxError(`Unexpected argument for target set: ${args[0]}`);
            }
            await setTarget(ctx, {
                ...(workspace != null ? { workspace } : {}),
                ...(api != null ? { api } : {}),
                ...(token != null ? { token } : {}),
            });
            return 0;
        }
        if (action === "show") {
            const json = takeBool(args, "--json");
            showTarget(ctx, { json });
            return 0;
        }
        if (action === "clear") {
            clearTarget(ctx);
            return 0;
        }
        throw new SandboxError("Usage: sandbox target set|show|clear");
    }

    if (command === "doctor") {
        return doctor(ctx);
    }

    if (command === "auto") {
        const action = args.shift() ?? "status";
        if (!["install", "uninstall", "status"].includes(action)) {
            throw new SandboxError("Usage: sandbox auto install|uninstall|status");
        }
        return autoSandboxes(ctx, action);
    }

    throw new SandboxError(`Unknown command '${command}'. Run 'pnpm sandbox help'.`);
}

try {
    process.exitCode = await run(process.argv.slice(2));
} catch (e) {
    if (e instanceof SandboxError) {
        console.error(`sandbox: ${e.message}`);
        process.exitCode = 1;
    } else {
        throw e;
    }
}
