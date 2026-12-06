import test from "node:test";
import assert from "node:assert/strict";
import { activityPage } from "./activity-page.mjs";

test("one roster pages the complete population without a 1-0 range", () => {
    assert.equal(activityPage({ github: 0 }).first, 0);
    assert.deepEqual(activityPage({ github: 73 }), {
        index: 0, pages: 10, total: 73, first: 1, last: 8, githubOffset: 0, githubLimit: 8,
    });
    assert.deepEqual(activityPage({ index: 9, github: 73 }), {
        index: 9, pages: 10, total: 73, first: 73, last: 73, githubOffset: 72, githubLimit: 1,
    });
    assert.equal(activityPage({ index: 40, github: 73 }).index, 9);
    const seen = new Set();
    for (let index = 0; index < 5; index++) {
        const page = activityPage({ index, github: 40 });
        for (let item = page.first; item <= page.last; item++) assert.equal(seen.has(item), false), seen.add(item);
    }
    assert.equal(seen.size, 40);
    for (const invalid of [{ github: -1 }, { github: 1.5 }, { index: -1, github: 1 }, { github: 1, githubSize: 0 }]) {
        assert.throws(() => activityPage(invalid), TypeError);
    }
});
