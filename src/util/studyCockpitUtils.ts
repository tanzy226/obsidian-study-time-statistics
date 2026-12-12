import {ReadRecord} from "../interface/readRecord";
import {ReadingProgressEntry} from "../interface/readingProgress";
import {StudySession} from "../interface/studySession";
import {localDay} from "./studyCalendar";
import {RecordedDurations, studyDurationsByDay, studyPeriodTotals} from "./studyGoalUtils";
import {splitRecordedSessionByHour} from "./timeBuckets";

export interface StudyCockpitSummary {
	todayDuration: number;
	thisWeekDuration: number;
	previousWeekDuration: number;
	weekChange: number | undefined;
	bestHour: number | undefined;
	medianSessionDuration: number;
	deepReadingRatio: number;
	verifiedDurationRatio: number;
	needsReviewCount: number;
	coverageEntryCount: number;
	revisitNotes: ReadRecord[];
}

export function buildStudyCockpitSummary(
	sessions: StudySession[],
	readRecords: ReadRecord[],
	progressEntries: ReadingProgressEntry[],
	now = new Date(),
	recordedDurations?: RecordedDurations
): StudyCockpitSummary {
	const totals = studyPeriodTotals(studyDurationsByDay(sessions, recordedDurations), now);
	const hourDuration = Array.from({length: 24}, () => 0);
	for (const session of sessions) {
		for (const {hour, duration} of splitRecordedSessionByHour(session)) {
			hourDuration[hour] = (hourDuration[hour] ?? 0) + duration;
		}
	}
	const bestDuration = Math.max(0, ...hourDuration);
	const bestHour = bestDuration > 0 ? hourDuration.indexOf(bestDuration) : undefined;
	const durations = sessions.map(session => Math.max(0, session.duration)).sort((a, b) => a - b);
	const middle = Math.floor(durations.length / 2);
	const medianSessionDuration = durations.length % 2
		? durations[middle] ?? 0
		: ((durations[middle - 1] ?? 0) + (durations[middle] ?? 0)) / 2;
	const totalDuration = durations.reduce((sum, duration) => sum + duration, 0);
	const deepDuration = durations.filter(duration => duration >= 5 * 60_000).reduce((sum, duration) => sum + duration, 0);
	const verifiedDuration = sessions
		.filter(session => session.engagement === "interactive" || session.engagement === "quiet-study")
		.reduce((sum, session) => sum + Math.max(0, session.duration), 0);
	const revisitBefore = localDay(now, -7).getTime();
	const revisitNotes = readRecords
		.filter(record => record.openCount > 0 || record.duration > 0)
		.filter(record => (record.lastOpenedAt ?? 0) > 0 && (record.lastOpenedAt ?? 0) < revisitBefore)
		.sort((a, b) => (a.lastOpenedAt ?? 0) - (b.lastOpenedAt ?? 0) || b.duration - a.duration)
		.slice(0, 12);
	return {
		...totals,
		bestHour,
		medianSessionDuration,
		deepReadingRatio: totalDuration > 0 ? deepDuration / totalDuration : 0,
		verifiedDurationRatio: totalDuration > 0 ? verifiedDuration / totalDuration : 0,
		needsReviewCount: sessions.filter(session => session.engagement === "uncertain").length,
		coverageEntryCount: progressEntries.length,
		revisitNotes
	};
}
