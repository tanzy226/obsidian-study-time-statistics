import type {ReadingProgressEntry} from "../interface/readingProgress";
import type {ReadRecord} from "../interface/readRecord";
import type {StudySession} from "../interface/studySession";
import {isValidActiveIntervals, localDateKey, splitRecordedSessionByDay} from "./timeBuckets";

export type DataHealthIssueKind = "duplicate-session" | "invalid-session" | "missing-note" | "orphan-progress" | "duplicate-progress" | "inconsistent-totals";

export interface SessionAggregate {
	duration: number;
	count: number;
	fileId: string;
	filePath: string;
	first?: number;
	last?: number;
}

/** A session opens once, even when its first active interval is on a later day. */
export function summarizeSessionTotals(sessions: StudySession[]) {
	const total = new Map<string, SessionAggregate>();
	const daily = new Map<string, Map<string, SessionAggregate>>();
	for (const session of sessions) {
		const {fileId, filePath, openedAt} = session;
		const aggregate = total.get(fileId) ?? {duration: 0, count: 0, fileId, filePath};
		aggregate.duration += session.duration;
		aggregate.count++;
		aggregate.first = Math.min(aggregate.first ?? openedAt, openedAt);
		aggregate.last = Math.max(aggregate.last ?? openedAt, openedAt);
		total.set(fileId, aggregate);
		const start = localDateKey(openedAt);
		const slices = splitRecordedSessionByDay(session);
		if (!slices.some(slice => slice.key === start)) slices.push({key: start, duration: 0});
		for (const slice of slices) {
			const day = daily.get(slice.key) ?? new Map<string, SessionAggregate>();
			const point = day.get(fileId) ?? {duration: 0, count: 0, fileId, filePath};
			point.duration += slice.duration;
			if (slice.key === start) point.count++;
			day.set(fileId, point);
			daily.set(slice.key, day);
		}
	}
	return {total, daily};
}

export interface DataHealthIssue {
	kind: DataHealthIssueKind;
	id: string;
	filePath: string;
}

export interface DataHealthReport {
	checkedAt: number;
	issues: DataHealthIssue[];
	sessionCount: number;
	noteCount: number;
	progressCount: number;
}

export function inspectDataHealth(
	readData: Readonly<Record<string, ReadRecord>>,
	sessions: StudySession[],
	progressEntries: ReadingProgressEntry[],
	existingPaths: ReadonlySet<string>,
	checkedAt = Date.now(),
	dailyData?: Readonly<Record<string, {dailyReadData: Readonly<Record<string, ReadRecord>>}>>
): DataHealthReport {
	const issues: DataHealthIssue[] = [];
	const seenSessionIds = new Set<string>();
	for (const session of sessions) {
		if (seenSessionIds.has(session.id)) issues.push({kind: "duplicate-session", id: session.id, filePath: session.filePath});
		seenSessionIds.add(session.id);
		if (!Number.isFinite(session.duration) || session.duration < 0 || session.closedAt < session.openedAt
			|| session.duration > session.closedAt - session.openedAt
			|| (session.activeIntervals !== undefined && !isValidActiveIntervals(session.activeIntervals, session.openedAt, session.closedAt, session.duration))) {
			issues.push({kind: "invalid-session", id: session.id, filePath: session.filePath});
		}
		if (session.filePath && !existingPaths.has(session.filePath)) {
			issues.push({kind: "missing-note", id: session.id, filePath: session.filePath});
		}
	}
	const seenProgressIds = new Set<string>();
	for (const entry of progressEntries) {
		if (seenProgressIds.has(entry.id)) issues.push({kind: "duplicate-progress", id: entry.id, filePath: entry.filePath});
		seenProgressIds.add(entry.id);
		if (entry.filePath && !existingPaths.has(entry.filePath)) {
			issues.push({kind: "orphan-progress", id: entry.id, filePath: entry.filePath});
		}
	}
	// Live timers and legacy totals may exceed the closed sessions. The reverse
	// cannot be correct. Never infer a legacy pause's position across midnight.
	const totals = summarizeSessionTotals(sessions);
	const mismatches = new Map<string, string>();
	const uncertainDays = new Set(sessions.filter(session => !session.activeIntervals
		&& session.duration !== session.closedAt - session.openedAt
		&& localDateKey(session.openedAt) !== localDateKey(session.closedAt - 1)).map(session => session.fileId));
	for (const [id, expected] of totals.total) {
		const record = readData[expected.filePath];
		if (!record || record.fileId !== id || record.duration < expected.duration || record.openCount < expected.count) {
			mismatches.set(id, expected.filePath);
		}
	}
	if (dailyData) {
		for (const [date, day] of totals.daily) {
			for (const [id, expected] of day) {
				if (uncertainDays.has(id)) continue;
				const record = dailyData[date]?.dailyReadData[id];
				if ((record?.duration ?? 0) < expected.duration) mismatches.set(id, expected.filePath);
			}
		}
	}
	for (const [id, filePath] of mismatches) issues.push({kind: "inconsistent-totals", id, filePath});
	return {
		checkedAt,
		issues,
		sessionCount: sessions.length,
		noteCount: Object.keys(readData).length,
		progressCount: progressEntries.length
	};
}

export function repairSessions(sessions: StudySession[]): StudySession[] {
	const byId = new Map<string, StudySession>();
	for (const session of sessions) {
		if (!session.id || !Number.isFinite(session.duration) || session.duration < 0 || session.closedAt < session.openedAt) continue;
		const existing = byId.get(session.id);
		if (!existing || session.updatedAt > existing.updatedAt) byId.set(session.id, {...session});
	}
	return [...byId.values()].sort((a, b) => b.openedAt - a.openedAt);
}
