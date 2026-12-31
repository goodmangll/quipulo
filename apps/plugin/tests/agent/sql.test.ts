import { ATTR } from "@quipulo/core/model/attrs";
import { describe, expect, it } from "vitest";
import { parseListInput } from "../../src/agent/input";
import { buildListSql, INBOX_OPEN_SQL, LISTS_SQL, sqlString } from "../../src/agent/sql";

function filters(extra: Record<string, unknown> = {}) {
    return parseListInput({ action: "list", ...extra });
}

describe("Agent SQL builders", () => {
    it("escapes SQL string literals", () => {
        expect(sqlString("O'Brien")).toBe("'O''Brien'");
        expect(sqlString("x' OR 1=1 --")).toBe("'x'' OR 1=1 --'");
    });

    it("builds the default open list query with stable ordering and limit+1 pagination", () => {
        const sql = buildListSql(filters());
        expect(sql).toContain(`name='${ATTR.task}' and a.value='1'`);
        expect(sql).toContain(`(${`(select value from attributes where block_id=b.id and name='${ATTR.done}')`} is null or`);
        expect(sql).toContain(`name='${ATTR.abandoned}') is null or`);
        expect(sql).toContain("order by case when");
        expect(sql).toContain("limit 21 offset 0");
        expect(sql).not.toContain("substr(");
    });

    it("builds status filters", () => {
        expect(buildListSql(filters({ status: "done" }))).toContain(`${ATTR.done}`);
        expect(buildListSql(filters({ status: "done" }))).toContain("is not null and");
        expect(buildListSql(filters({ status: "done" }))).toContain(`name='${ATTR.abandoned}') is null or`);
        expect(buildListSql(filters({ status: "abandoned" }))).toContain(`= '1'`);
        const all = buildListSql(filters({ status: "all" }));
        expect(all).not.toContain(`${ATTR.done}') is null or`);
    });

    it("supports list, Inbox, priority, unscheduled, and due-date filters", () => {
        const list = buildListSql(filters({ listName: "O'Brien", priority: "high" }));
        expect(list).toContain(`name='${ATTR.list}') = 'O''Brien'`);
        expect(list).toContain(`name='${ATTR.pri}') = '1'`);
        expect(list).toContain("limit 21 offset 0");

        const inbox = buildListSql(filters({ listName: "" }));
        expect(inbox).toContain(`(select value from attributes where block_id=b.id and name='${ATTR.list}') is null or`);
        expect(buildListSql(filters({ priority: "none" }))).toContain("not in ('1', '2', '3')");
        expect(buildListSql(filters({ priority: "medium" }))).toContain(`= '2'`);
        expect(buildListSql(filters({ priority: "low" }))).toContain(`= '3'`);
        expect(buildListSql(filters({ unscheduled: true }))).toContain(`name='${ATTR.due}') is null or`);
        const range = buildListSql(filters({ dueFrom: "2026-09-01", dueTo: "2026-09-30", limit: 5, offset: 10 }));
        expect(range).toContain("substr((select value from attributes where block_id=b.id and name='custom-quipulo-due'), 1, 8) >= '20260901'");
        expect(range).toContain("substr((select value from attributes where block_id=b.id and name='custom-quipulo-due'), 1, 8) <= '20260930'");
        expect(range).toContain("limit 6 offset 10");
    });

    it("builds list_lists and Inbox count queries with the shared task predicate", () => {
        expect(LISTS_SQL).toContain(`name='${ATTR.list}'`);
        expect(LISTS_SQL).toContain("group by la.value");
        expect(LISTS_SQL).toContain("count(case when");
        expect(LISTS_SQL).toContain(`name='${ATTR.task}'`);
        expect(INBOX_OPEN_SQL).toContain(`name='${ATTR.list}') is null or`);
        expect(INBOX_OPEN_SQL).toContain(`name='${ATTR.task}' and a.value='1'`);
    });
});
