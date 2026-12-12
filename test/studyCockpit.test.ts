import test from "node:test";
import assert from "node:assert/strict";
import {buildStudyCockpitSummary} from "../src/util/studyCockpitUtils";
import {StudySession} from "../src/interface/studySession";

function session(id: string, openedAt: number, duration: number, engagement: StudySession["engagement"]): StudySession {
	return {id, fileId: id, filePath: `${id}.md`, openedAt, closedAt: openedAt + duration, duration, source: "automatic", createdAt: openedAt, updatedAt: openedAt, engagement};
}

test("study cockpit calculates comparison, quality, timing, and revisit queue", () => {
	const now = new Date(2026, 7, 20, 12);
	const result = buildStudyCockpitSummary([
		session("today", new Date(2026, 7, 20, 9).getTime(), 10 * 60_000, "interactive"),
		session("week", new Date(2026, 7, 18, 9).getTime(), 20 * 60_000, "uncertain"),
		session("previous", new Date(2026, 7, 12, 8).getTime(), 15 * 60_000, "quiet-study")
	], [{fileId: "old", filePath: "Old.md", duration: 1000, openCount: 1, lastOpenedAt: new Date(2026, 7, 1).getTime()}], [], now);
	assert.equal(result.todayDuration, 10 * 60_000);
	assert.equal(result.thisWeekDuration, 30 * 60_000);
	assert.equal(result.previousWeekDuration, 15 * 60_000);
	assert.equal(result.weekChange, 1);
	assert.equal(result.bestHour, 9);
	assert.equal(result.needsReviewCount, 1);
	assert.equal(result.revisitNotes[0]?.filePath, "Old.md");
});

test("overview uses timed daily totals, not only completed sessions, and excludes empty remnants", () => {
	const now = new Date(2026, 8, 12, 12);
	const completed = session("A", new Date(2026, 8, 12, 9).getTime(), 5 * 60_000, "interactive");
	const removed = {fileId: "B", filePath: "B.md", duration: 0, openCount: 0, lastOpenedAt: new Date(2026, 6, 1).getTime()};
	const result = buildStudyCockpitSummary([completed], [removed], [], now, {
		"2026-9-12": 15 * 60_000, "2026-09-07": 5 * 60_000, "2026-9-6": 10 * 60_000
	});
	assert.equal(result.todayDuration, 15 * 60_000);
	assert.equal(result.thisWeekDuration, 20 * 60_000);
	assert.equal(result.previousWeekDuration, 10 * 60_000);
	assert.equal(result.weekChange, 1);
	assert.deepEqual(result.revisitNotes, []);
});

test("overview calculates the median from both middle values and avoids a fictitious increase", () => {
	const now = new Date(2026, 11, 11, 12);
	const result = buildStudyCockpitSummary([
		session("A", new Date(2026, 11, 11, 8).getTime(), 60_000, "interactive"),
		session("B", new Date(2026, 11, 11, 9).getTime(), 9 * 60_000, "interactive")
	], [], [], now);
	assert.equal(result.medianSessionDuration, 5 * 60_000);
	assert.equal(result.weekChange, undefined);
	assert.equal(buildStudyCockpitSummary([], [], [], now).medianSessionDuration, 0);
});

test("a Sunday session ending Monday splits by both local hour and local week", () => {
	const item = session("A", new Date(2026, 11, 13, 23, 55).getTime(), 20 * 60_000, "interactive");
	const result = buildStudyCockpitSummary([item], [], [], new Date(2026, 11, 14, 1));
	assert.equal(result.todayDuration, 15 * 60_000);
	assert.equal(result.thisWeekDuration, 15 * 60_000);
	assert.equal(result.previousWeekDuration, 5 * 60_000);
	assert.equal(result.bestHour, 0);
});

test("the high-investment hour follows recorded intervals, not the pause", () => {
	const first = new Date(2026, 11, 1, 8, 45).getTime();
	const second = new Date(2026, 11, 1, 14).getTime();
	const item = session("A", first, 12 * 60_000, "interactive");
	item.closedAt = second + 10 * 60_000;
	item.activeIntervals = [{start: first, duration: 2 * 60_000}, {start: second, duration: 10 * 60_000}];
	assert.equal(buildStudyCockpitSummary([item], [], [], new Date(2026, 11, 1, 16)).bestHour, 14);
});
