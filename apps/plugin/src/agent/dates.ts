/**
 * Date conversion at the Agent boundary.
 *
 * Internal task attributes use SiYuan/Quipulo's compact local-time strings:
 *   `yyyyMMdd` (all-day) or `yyyyMMddHHmm` (with time).
 * Agents get and send ISO-shaped local time without a zone suffix:
 *   `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`.
 */

import { isValidDateStr } from "@quipulo/core/model/date";
import { fail } from "./errors";

/** Internal compact string -> ISO-shaped local date/time; invalid/absent -> null */
export function isoFromInternal(value: string | null | undefined): string | null {
    const s = (value ?? "").trim();
    if (!s || !isValidDateStr(s)) {
        return null;
    }
    const date = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    return s.length === 8 ? date : `${date}T${s.slice(8, 10)}:${s.slice(10, 12)}`;
}

/** Parse a required ISO-shaped local date/time (YYYY-MM-DD or YYYY-MM-DDTHH:mm) */
export function parseIsoInput(value: unknown, field: string): string {
    if (typeof value !== "string") {
        fail("invalid_input", `${field} must be a string in YYYY-MM-DD or YYYY-MM-DDTHH:mm format (workspace local time)`);
    }
    const s = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(s);
    if (!match) {
        fail("invalid_input", `${field} must use YYYY-MM-DD or YYYY-MM-DDTHH:mm format without a timezone suffix`, `Received ${JSON.stringify(value)}`);
    }
    const internal = `${match[1]}${match[2]}${match[3]}${match[4] ?? ""}${match[5] ?? ""}`;
    if (!isValidDateStr(internal)) {
        fail("invalid_input", `${field} is not a valid calendar date or time: ${JSON.stringify(value)}`);
    }
    return internal;
}

/** Parse a required date-only YYYY-MM-DD string -> `yyyyMMdd` */
export function parseDateOnlyInput(value: unknown, field: string): string {
    if (typeof value !== "string") {
        fail("invalid_input", `${field} must be a YYYY-MM-DD date string`);
    }
    const s = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!match) {
        fail("invalid_input", `${field} must use YYYY-MM-DD format`, `Received ${JSON.stringify(value)}`);
    }
    const internal = `${match[1]}${match[2]}${match[3]}`;
    if (!isValidDateStr(internal)) {
        fail("invalid_input", `${field} is not a valid calendar date: ${JSON.stringify(value)}`);
    }
    return internal;
}
