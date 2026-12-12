import test from "node:test";
import assert from "node:assert/strict";
import type {Plugin} from "obsidian";
import {PluginDataManager} from "../src/core/pluginDataManager";
import {FocusDataAggregator} from "../src/core/focusDataAggregator";
import {dateFromKey, dayKey, localDay, mondayOfWeek} from "../src/util/studyCalendar";
import {buildStudyGoalSummary, readRecordedDurations} from "../src/util/studyGoalUtils";

function setup() {
	let stored: unknown = null;
	const manager = new PluginDataManager({
		loadData: async () => stored,
		saveData: async (next: unknown) => { stored = next; }
	} as unknown as Plugin);
	const trends = new FocusDataAggregator(manager);
	return {manager, trends};
}

test("weekly header and totals run Monday to Sunday even on a Sunday or at New Year", async () => {
	const {manager, trends} = setup();
	for (const date of ["2026-12-27", "2026-12-28", "2027-01-03", "2027-01-04"]) {
		await manager.createManualSession({fileId: "A", filePath: "A.md", openedAt: dateFromKey(date).getTime(), duration: 60_000});
	}
	const sunday = dateFromKey("2027-1-3");
	const start = mondayOfWeek(sunday);
	const week = await trends.getWeeklyStats(sunday);
	assert.equal(week.startDate, "2026-12-28");
	assert.equal(week.endDate, "2027-01-03");
	assert.equal(week.startDate, dayKey(start));
	assert.equal(week.endDate, dayKey(localDay(start, 6)));
	assert.deepEqual(week.dailyStats.map(day => day.date), ["2026-12-28", "2027-01-03"]);
	assert.equal(week.totalDuration, 120_000);
});

test("zero-duration remnants after deleting the only session do not inflate note counts", async () => {
	const {manager, trends} = setup();
	const openedAt = new Date(2026, 8, 3, 10).getTime();
	const removed = await manager.createManualSession({fileId: "A", filePath: "A.md", openedAt, duration: 60_000});
	await manager.createManualSession({fileId: "B", filePath: "B.md", openedAt: openedAt + 60_000, duration: 120_000});
	await manager.deleteSession(removed.id);
	const daily = await trends.getDailyStats("2026-9-3");
	assert.equal(daily.totalDuration, 120_000);
	assert.deepEqual(daily.notes.map(note => note.filePath), ["B.md"]);
	assert.equal((await trends.getWeeklyStats(new Date(openedAt))).noteCount, 1);
	assert.equal((await trends.getTotalOverview(new Date(openedAt))).total.noteCount, 1);
});

test("stored daily buckets drive both trends and goals before closing a note", async () => {
	const {manager, trends} = setup();
	const now = new Date(2026, 8, 3, 10);
	await manager.recordFileOpened("A.md", "A", now.getTime() - 60_000);
	await manager.addTrackedTime("A.md", "A", 60_000, now.getTime());
	const record = {fileId: "A", filePath: "A.md", duration: 120_000, openCount: 0};
	await manager.setDailyReadData("2026-09-03", {dailyReadData: {A: record}, sessions: []});
	const goals = buildStudyGoalSummary(manager.getSessions(), {dailyMinutes: 3, weeklyMinutes: 6}, now, readRecordedDurations(manager));
	const day = await trends.getDailyStats("2026-09-03");
	assert.equal(manager.getSessions().length, 0);
	assert.equal(goals.todayDuration, 180_000);
	assert.equal(goals.todayRatio, 1);
	assert.equal(day.totalDuration, goals.todayDuration);
	assert.equal(day.noteCount, 1);
});

test("local dates and weeks do not shift when daylight saving time begins or ends", () => {
	for (const sunday of [new Date(2026, 2, 8), new Date(2026, 10, 1)]) {
		const monday = localDay(sunday, 1);
		assert.equal(monday.getDay(), 1);
		assert.equal(monday.getHours(), 0);
		assert.equal(mondayOfWeek(monday).getTime(), monday.getTime());
		assert.equal(dateFromKey(dayKey(monday)).getTime(), monday.getTime());
		const result = buildStudyGoalSummary([], {dailyMinutes: 1, weeklyMinutes: 1}, monday, {
			[dayKey(sunday)]: 120_000,
			[dayKey(monday)]: 60_000
		});
		assert.equal(result.weekDuration, 60_000);
		assert.equal(result.currentGoalStreak, 2);
	}
});
