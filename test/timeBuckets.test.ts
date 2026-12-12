import test from "node:test";
import assert from "node:assert/strict";
import {MAX_STUDY_DURATION_MS} from "../src/util/sessionUtils";
import {isValidActiveIntervals, splitDurationByLocalDay, splitRecordedSessionByDay, splitRecordedSessionByHour, splitSessionByLocalHour} from "../src/util/timeBuckets";
import type {StudySession} from "../src/interface/studySession";

test("recorded spans preserve time after a pause, including across midnight", () => {
	const openedAt = new Date(2026, 10, 29, 23, 55).getTime();
	const minute = 60_000;
	const session: StudySession = {
		id: "s", fileId: "a", filePath: "A.md", source: "automatic", openedAt,
		createdAt: openedAt, updatedAt: openedAt + 80 * minute, closedAt: openedAt + 80 * minute,
		duration: 12 * minute, activeIntervals: [
			{start: openedAt, duration: minute},
			{start: openedAt + 4 * minute, duration: 6 * minute},
			{start: openedAt + 75 * minute, duration: 5 * minute}
		]
	};
	assert.deepEqual(splitRecordedSessionByDay(session), [
		{key: "2026-11-29", duration: 2 * minute}, {key: "2026-11-30", duration: 10 * minute}
	]);
	assert.deepEqual(splitRecordedSessionByHour(session).map(({hour, duration}) => [hour, duration / minute]),
		[[23, 1], [23, 1], [0, 5], [1, 5]]);
});

test("reject invalid, overlapping or inconsistent spans instead of double counting", () => {
	const valid = (value: unknown) => isValidActiveIntervals(value, 1000, 9000, 2000);
	assert.ok(valid([{start: 1000, duration: 1000}, {start: 8000, duration: 1000}]));
	assert.equal(valid([{start: 999, duration: 2000}]), false);
	assert.equal(valid([{start: 7001, duration: 2000}]), false);
	assert.equal(valid([{start: 1000, duration: 1500}, {start: 2000, duration: 500}]), false);
	assert.equal(valid([{start: 1000, duration: 1999}]), false);
	assert.equal(valid([{start: 1000, duration: 0}, {start: 2000, duration: 2000}]), false);
	assert.equal(valid([null]), false);
});

test("day and hour buckets reject unsafe input without returning partial data", () => {
	const openedAt = new Date(2026, 0, 15, 12).getTime();
	for (const [start, duration] of [
		[openedAt, Infinity], [openedAt, NaN], [openedAt, -1], [openedAt, 0.5], [openedAt, MAX_STUDY_DURATION_MS + 1],
		[Infinity, 1000], [NaN, 1000], [-1, 1000], [Date.UTC(9999, 11, 31, 23, 59), 60_000]
	] as const) {
		assert.deepEqual(splitDurationByLocalDay(start, duration), []);
		assert.deepEqual(splitSessionByLocalHour(start, duration), []);
	}
});

test("midnight splitting preserves legacy day keys and all elapsed milliseconds", () => {
	const openedAt = new Date(2026, 0, 15, 23, 59, 30).getTime();
	assert.deepEqual(splitDurationByLocalDay(openedAt, 120_001), [
		{key: "2026-1-15", duration: 30_000}, {key: "2026-1-16", duration: 90_001}
	]);
	assert.deepEqual(splitSessionByLocalHour(openedAt, 120_001), [
		{hour: 23, weekday: 4, duration: 30_000}, {hour: 0, weekday: 5, duration: 90_001}
	]);
});

test("local day and hour splits conserve time through both DST transitions", () => {
	const originalTZ = process.env.TZ;
	process.env.TZ = "America/New_York";
	try {
		const springStart = new Date(2026, 2, 8, 0).getTime();
		const fallStart = new Date(2026, 10, 1, 0).getTime();
		const hour = 3_600_000;
		const springHours = splitSessionByLocalHour(springStart, 23 * hour);
		const fallHours = splitSessionByLocalHour(fallStart, 25 * hour);
		assert.deepEqual(splitDurationByLocalDay(springStart, 24 * hour), [
			{key: "2026-3-8", duration: 23 * hour}, {key: "2026-3-9", duration: hour}
		]);
		assert.deepEqual(splitDurationByLocalDay(fallStart, 26 * hour), [
			{key: "2026-11-1", duration: 25 * hour}, {key: "2026-11-2", duration: hour}
		]);
		assert.equal(springHours.reduce((sum, item) => sum + item.duration, 0), 23 * hour);
		assert.equal(springHours.some(item => item.hour === 2), false);
		assert.equal(fallHours.reduce((sum, item) => sum + item.duration, 0), 25 * hour);
		assert.equal(fallHours.filter(item => item.hour === 1).reduce((sum, item) => sum + item.duration, 0), 2 * hour);
		assert.equal(splitSessionByLocalHour(fallStart, MAX_STUDY_DURATION_MS).reduce((sum, item) => sum + item.duration, 0), MAX_STUDY_DURATION_MS);
	} finally {
		if (originalTZ === undefined) delete process.env.TZ;
		else process.env.TZ = originalTZ;
	}
});
