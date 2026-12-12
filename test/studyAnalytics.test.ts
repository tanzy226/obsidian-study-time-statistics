import test from "node:test";
import * as assert from "node:assert/strict";
import {buildStudyAnalytics, calculateStreaks} from "../src/core/studyAnalytics";
import {ReadRecord} from "../src/interface/readRecord";
import {StudySession} from "../src/interface/studySession";
import {dayKey, localDay} from "../src/util/studyCalendar";

function at(year: number, month: number, day: number, hour = 10) {
	return new Date(year, month - 1, day, hour, 0, 0, 0).getTime();
}

function session(id: string, fileId: string, filePath: string, openedAt: number, duration: number): StudySession {
	return {
		id,
		fileId,
		filePath,
		openedAt,
		closedAt: openedAt + duration,
		duration,
		source: "automatic",
		createdAt: openedAt,
		updatedAt: openedAt + duration
	};
}

test("calculateStreaks handles current and longest consecutive runs", () => {
	const result = calculateStreaks(
		["2026-08-01", "2026-08-02", "2026-08-05", "2026-08-06", "2026-08-07", "2026-08-08", "2026-08-09", "2026-08-10"],
		new Date(2026, 7, 10, 12)
	);
	assert.deepEqual(result, {current: 6, longest: 6});
});

test("calculateStreaks keeps a streak active through yesterday", () => {
	const result = calculateStreaks(["2026-08-07", "2026-08-08", "2026-08-09"], new Date(2026, 7, 10, 12));
	assert.deepEqual(result, {current: 3, longest: 3});
});

test("calculateStreaks resets a stale current streak", () => {
	const result = calculateStreaks(["2026-08-01", "2026-08-02"], new Date(2026, 7, 10, 12));
	assert.deepEqual(result, {current: 0, longest: 2});
});

test("buildStudyAnalytics calculates summaries, rankings and distributions", () => {
	const records: ReadRecord[] = [
		{fileId: "a", filePath: "课程/A.md", duration: 4000, openCount: 4, lastOpenedAt: at(2026, 8, 10, 9)},
		{fileId: "b", filePath: "论文/B.md", duration: 6000, openCount: 2, lastOpenedAt: at(2026, 8, 10, 18)}
	];
	const sessions: StudySession[] = [
		session("a-1", "a", "课程/A.md", at(2026, 8, 9, 9), 1000),
		session("a-2", "a", "课程/A.md", at(2026, 8, 10, 9), 3000),
		session("b-1", "b", "论文/B.md", at(2026, 8, 10, 18), 5000)
	];
	const daily = [
		{date: "2026-8-9", totalTime: 1000, sessionCount: 1, noteCount: 1},
		{date: "2026-8-10", totalTime: 9000, sessionCount: 2, noteCount: 2}
	];
	const result = buildStudyAnalytics(records, daily, sessions, new Date(2026, 7, 10, 20));

	assert.equal(result.summary.noteCount, 2);
	assert.equal(result.summary.openCount, 6);
	assert.equal(result.summary.totalTime, 10000);
	assert.equal(result.summary.averageTime, 10000 / 6);
	assert.equal(result.summary.todayTime, 9000);
	assert.equal(result.summary.todaySessions, 2);
	assert.equal(result.summary.currentStreak, 2);
	assert.equal(result.rankings.byOpenCount[0].filePath, "课程/A.md");
	assert.equal(result.rankings.byTotalTime[0].filePath, "论文/B.md");
	assert.equal(result.rankings.byAverageTime[0].filePath, "论文/B.md");
	assert.equal(result.rankings.byLongestSession[0].longestSession, 5000);
	assert.equal(result.rankings.byActiveDays[0].activeDays, 2);
	assert.equal(result.hourly[9].count, 2);
	assert.equal(result.hourly[18].duration, 5000);
	assert.equal(result.sessionBuckets[0].count, 3);
	assert.equal(result.folders[0].noteCount, 1);
	assert.equal(result.recentSessions[0].filePath, "论文/B.md");
});

test("buildStudyAnalytics handles an empty vault", () => {
	const result = buildStudyAnalytics([], [], [], new Date(2026, 7, 10));
	assert.equal(result.summary.noteCount, 0);
	assert.equal(result.summary.totalTime, 0);
	assert.equal(result.summary.currentStreak, 0);
	assert.equal(result.hourly.length, 24);
	assert.equal(result.weekdays.length, 7);
	assert.equal(result.sessionBuckets.length, 6);
});

test("hourly and weekday duration split at local time boundaries", () => {
	const openedAt = new Date(2026, 8, 29, 23, 50).getTime();
	const result = buildStudyAnalytics(
		[{fileId: "a", filePath: "A.md", duration: 30 * 60_000, openCount: 1}],
		[],
		[session("late", "a", "A.md", openedAt, 30 * 60_000)],
		new Date(2026, 8, 30, 1)
	);
	assert.equal(result.hourly[23].duration, 10 * 60_000);
	assert.equal(result.hourly[0].duration, 20 * 60_000);
	assert.equal(result.hourly[23].count, 1);
	assert.equal(result.hourly[0].count, 0);
	assert.equal(result.rankings.byActiveDays[0].activeDays, 2);
});

test("heatmap counts only the displayed 365 days, without shortening longer streaks", () => {
	const now = new Date(2026, 10, 12, 14);
	const daily = Array.from({length: 400}, (_, i) => ({
		date: dayKey(localDay(now, -i)), totalTime: 60_000, sessionCount: 1, noteCount: 1
	}));
	const result = buildStudyAnalytics([], daily, [], now);
	assert.equal(result.summary.activeDays, 365);
	assert.equal(result.summary.currentStreak, 400);
	assert.equal(result.summary.longestStreak, 400);
});

test("heatmap merges date aliases and does not count zero-time sessions as study days", () => {
	const daily = [
		{date: "2026-9-2", totalTime: 500, sessionCount: 1, noteCount: 1},
		{date: "2026-09-02", totalTime: 750, sessionCount: 1, noteCount: 1},
		{date: "2026-9-1", totalTime: 0, sessionCount: 1, noteCount: 0}
	];
	const result = buildStudyAnalytics([], daily, [], new Date(2026, 8, 2, 14));
	assert.equal(result.summary.activeDays, 1);
	assert.equal(result.summary.currentStreak, 1);
	assert.equal(result.summary.todayTime, 1250);
	assert.equal(result.summary.todaySessions, 2);
	assert.equal(result.daily.length, 2);
});

test("paused sessions only count hours and weekdays that include timed intervals", () => {
	const openedAt = new Date(2026, 11, 13, 23, 30).getTime();
	const resumedAt = new Date(2026, 11, 14, 1, 30).getTime();
	const item = session("A", "A", "A.md", openedAt, 10 * 60_000);
	item.closedAt = resumedAt + 8 * 60_000;
	item.activeIntervals = [{start: openedAt, duration: 2 * 60_000}, {start: resumedAt, duration: 8 * 60_000}];
	const result = buildStudyAnalytics([{fileId: "A", filePath: "A.md", duration: item.duration, openCount: 1}], [], [item], new Date(2026, 11, 14, 12));
	assert.equal(result.hourly[23]?.duration, 2 * 60_000);
	assert.equal(result.hourly[0]?.duration, 0);
	assert.equal(result.hourly[1]?.duration, 8 * 60_000);
	assert.equal(result.weekdays[0]?.duration, 2 * 60_000);
	assert.equal(result.weekdays[1]?.duration, 8 * 60_000);
	assert.equal(result.notes[0]?.activeDays, 2);
});
