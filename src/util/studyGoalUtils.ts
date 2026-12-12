import {StudyGoalSettings, StudyGoalSummary} from "../interface/studyGoals";
import {StudySession} from "../interface/studySession";
import type {PluginDataManager} from "../core/pluginDataManager";
import {dayKey, localDay, mondayOfWeek, normalizeDateKey} from "./studyCalendar";
import {splitRecordedSessionByDay} from "./timeBuckets";

export type RecordedDurations = Readonly<Record<string, number>>;

export function readRecordedDurations(manager: Pick<PluginDataManager, "getDailyReadDates" | "getDailyReadData">, dates = manager.getDailyReadDates()): RecordedDurations {
	const totals: Record<string, number> = {};
	for (const date of dates) {
		const day = manager.getDailyReadData(date);
		if (!day) continue;
		const records = Object.values(day.dailyReadData);
		if (records.length) totals[date] = records.reduce((sum, record) => sum + Math.max(0, record.duration), 0);
	}
	return totals;
}

// Daily records include active sessions and already exclude pauses. Session
// slices are only a fallback for callers that have no recorded daily history.
export function studyDurationsByDay(sessions: StudySession[], recorded?: RecordedDurations): Map<string, number> {
	const totals = new Map<string, number>();
	const add = (date: string, duration: number) => {
		const key = normalizeDateKey(date);
		totals.set(key, (totals.get(key) ?? 0) + Math.max(0, duration));
	};
	if (recorded && Object.keys(recorded).length) {
		for (const [date, duration] of Object.entries(recorded)) add(date, duration);
	} else {
		for (const session of sessions) {
			for (const slice of splitRecordedSessionByDay(session)) add(slice.key, slice.duration);
		}
	}
	return totals;
}

export function studyPeriodTotals(durations: ReadonlyMap<string, number>, now: Date) {
	const monday = mondayOfWeek(now);
	const todayDuration = durations.get(dayKey(now)) ?? 0;
	let thisWeekDuration = 0;
	let previousWeekDuration = 0;
	for (let offset = -7; offset <= (now.getDay() + 6) % 7; offset++) {
		const duration = durations.get(dayKey(localDay(monday, offset))) ?? 0;
		if (offset < 0) previousWeekDuration += duration;
		else thisWeekDuration += duration;
	}
	const weekChange = previousWeekDuration > 0 ? (thisWeekDuration - previousWeekDuration) / previousWeekDuration : undefined;
	return {todayDuration, thisWeekDuration, previousWeekDuration, weekChange};
}

export function buildStudyGoalSummary(
	sessions: StudySession[],
	settings: StudyGoalSettings,
	now = new Date(),
	recordedDurations?: RecordedDurations
): StudyGoalSummary {
	const dailyTarget = Math.max(0, settings.dailyMinutes) * 60_000;
	const weeklyTarget = Math.max(0, settings.weeklyMinutes) * 60_000;
	const durationByDay = studyDurationsByDay(sessions, recordedDurations);
	const days = Array.from({length: 28}, (_, offset) => {
		const date = dayKey(localDay(now, offset - 27));
		const duration = durationByDay.get(date) ?? 0;
		return {date, duration, target: dailyTarget, reached: dailyTarget > 0 && duration >= dailyTarget};
	});
	let currentGoalStreak = 0;
	while (dailyTarget > 0 && (durationByDay.get(dayKey(localDay(now, -currentGoalStreak))) ?? 0) >= dailyTarget) {
		currentGoalStreak++;
	}
	const {todayDuration, thisWeekDuration: weekDuration} = studyPeriodTotals(durationByDay, now);
	return {
		todayDuration,
		weekDuration,
		dailyTarget,
		weeklyTarget,
		todayRatio: dailyTarget > 0 ? todayDuration / dailyTarget : 0,
		weekRatio: weeklyTarget > 0 ? weekDuration / weeklyTarget : 0,
		reachedDays: days.filter(day => day.reached).length,
		currentGoalStreak,
		uncertainSessions: sessions.filter(session => session.engagement === "uncertain").sort((a, b) => b.openedAt - a.openedAt),
		days
	};
}
