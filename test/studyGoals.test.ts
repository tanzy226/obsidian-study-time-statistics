import test from "node:test";
import assert from "node:assert/strict";
import {buildStudyGoalSummary} from "../src/util/studyGoalUtils";
import {StudySession} from "../src/interface/studySession";
import {dayKey, localDay} from "../src/util/studyCalendar";

function session(id: string, openedAt: number, duration: number, engagement: StudySession["engagement"] = "interactive"): StudySession {
	return {id, fileId: id, filePath: `${id}.md`, openedAt, closedAt: openedAt + duration, duration, source: "automatic", createdAt: openedAt, updatedAt: openedAt, engagement};
}

test("study goals summarize daily, weekly, streak, and review queue", () => {
	const now = new Date(2026, 7, 20, 12);
	const today = new Date(2026, 7, 20, 9).getTime();
	const yesterday = new Date(2026, 7, 19, 9).getTime();
	const result = buildStudyGoalSummary([
		session("a", today, 40 * 60_000, "uncertain"),
		session("b", yesterday, 35 * 60_000)
	], {dailyMinutes: 30, weeklyMinutes: 120}, now);
	assert.equal(result.todayDuration, 40 * 60_000);
	assert.equal(result.weekDuration, 75 * 60_000);
	assert.equal(result.reachedDays, 2);
	assert.equal(result.currentGoalStreak, 2);
	assert.equal(result.uncertainSessions.length, 1);
});

test("zero goals are valid and never report false completion", () => {
	const result = buildStudyGoalSummary([], {dailyMinutes: 0, weeklyMinutes: 0}, new Date(2026, 7, 20));
	assert.equal(result.todayRatio, 0);
	assert.equal(result.weekRatio, 0);
	assert.equal(result.reachedDays, 0);
});

test("goal totals include recorded time before a session closes and normalize legacy dates", () => {
	const target = {dailyMinutes: 30, weeklyMinutes: 60};
	for (const [key, day] of [["2026-9-12", 12], ["2026-12-5", 5]] as const) {
		const now = new Date(2026, day === 12 ? 8 : 11, day, 11);
		const recorded = {[key]: 20 * 60_000, [dayKey(now)]: 10 * 60_000};
		const result = buildStudyGoalSummary([], target, now, recorded);
		assert.equal(result.todayDuration, 30 * 60_000);
		assert.equal(result.weekDuration, result.todayDuration);
		assert.equal(result.reachedDays, 1);
		assert.equal(result.todayRatio, 1);
		assert.equal(result.weekRatio, 0.5);
	}
});

test("goal streak can outlast the 28 day chart", () => {
	const now = new Date(2026, 10, 8, 12);
	const recorded = Object.fromEntries(Array.from({length: 35}, (_, index) => [dayKey(localDay(now, -index)), 60_000]));
	const result = buildStudyGoalSummary([], {dailyMinutes: 1, weeklyMinutes: 7}, now, recorded);
	assert.equal(result.currentGoalStreak, 35);
	assert.equal(result.days.length, 28);
	assert.equal(result.reachedDays, 28);
	assert.equal(result.weekRatio, 1);
});

test("without day buckets, goal totals split at midnight and ignore pauses", () => {
	const openedAt = new Date(2026, 11, 13, 23, 55).getTime();
	const resumedAt = new Date(2026, 11, 14, 1).getTime();
	const item = session("A", openedAt, 10 * 60_000);
	item.closedAt = resumedAt + 8 * 60_000;
	item.activeIntervals = [{start: openedAt, duration: 2 * 60_000}, {start: resumedAt, duration: 8 * 60_000}];
	const result = buildStudyGoalSummary([item], {dailyMinutes: 8, weeklyMinutes: 16}, new Date(2026, 11, 14, 12));
	assert.equal(result.todayDuration, 8 * 60_000);
	assert.equal(result.weekDuration, result.todayDuration);
	assert.equal(result.days.at(-2)?.duration, 2 * 60_000);
});
