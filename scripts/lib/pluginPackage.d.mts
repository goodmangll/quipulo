/** See pluginPackage.mjs. Types only; logic is not duplicated. */
import type { Buffer } from "node:buffer";

export interface PluginManifest {
    name: string;
    url: string;
    version: string;
    readme?: Record<string, string>;
    icon?: string;
    preview?: string;
    [key: string]: unknown;
}

export interface PackageEntry {
    path: string;
    data: Buffer;
}

export interface PackageSummaryEntry {
    path: string;
    size: number;
    sha256: string;
}

export interface PluginPackageSummary {
    outFile: string;
    version: string;
    sha256: string;
    bytes: number;
    entries: PackageSummaryEntry[];
}

export declare const PACKAGE_LIMITS: Readonly<{
    iconBytes: number;
    previewBytes: number;
    iconWidth: number;
    iconHeight: number;
    previewWidth: number;
    previewHeight: number;
}>;

export declare class PluginPackageError extends Error {
    readonly issues: string[];
    constructor(issues: string[]);
}

export declare function validatePluginManifest(manifest: unknown, options?: { expectedVersion?: string }): string[];

export declare function collectPluginPackage(options: {
    root: string;
    pluginDir?: string;
    expectedVersion?: string;
}): { manifest: PluginManifest; entries: PackageEntry[] };

export declare function buildZip(entries: PackageEntry[]): Buffer;

export declare function readZip(buffer: Buffer): PackageEntry[];

export declare function writePluginPackage(options: {
    root: string;
    pluginDir?: string;
    expectedVersion?: string;
    outFile?: string;
}): PluginPackageSummary;
