import type {StudySession, StudySessionEngagement, StudySessionSource} from "../interface/studySession";
import {recordedIntervals} from "./timeBuckets";

export interface SessionFilter {
	startAt: number;
	endAt: number;
	query?: string;
	pathPrefix?: string;
	source?: StudySessionSource | "all";
	engagement?: StudySessionEngagement | "all";
}

export interface SessionSummary {
	duration: number;
	sessions: number;
	notes: number;
	averageDuration: number;
}

export function filterSessions(sessions: StudySession[], filter: SessionFilter): StudySession[] {
	if (!(filter.startAt < filter.endAt)) return [];
	const query = filter.query?.trim().toLocaleLowerCase();
	return sessions.filter(session => !filter.pathPrefix || session.filePath.startsWith(filter.pathPrefix))
		.filter(session => !query || session.filePath.toLocaleLowerCase().includes(query))
		.filter(session => !filter.source || filter.source === "all" || session.source === filter.source)
		.filter(session => !filter.engagement || filter.engagement === "all" || session.engagement === filter.engagement)
		.flatMap(session => {
			if (session.openedAt >= filter.endAt) return [];
			if (session.openedAt >= filter.startAt && session.closedAt <= filter.endAt) return [session];
			if (session.closedAt <= filter.startAt) return [];
			// Keep one row per session and count only active time inside [start, end).
			const activeIntervals = recordedIntervals(session).flatMap(interval => {
				const start = Math.max(interval.start, filter.startAt);
				const end = Math.min(interval.start + interval.duration, filter.endAt);
				return start < end ? [{start, duration: end - start}] : [];
			});
			const first = activeIntervals[0];
			const last = activeIntervals[activeIntervals.length - 1];
			if (!first || !last) return [];
			return [{...session, openedAt: first.start, closedAt: last.start + last.duration,
				duration: activeIntervals.reduce((total, part) => total + part.duration, 0), activeIntervals}];
		});
}

export function summarizeSessions(sessions: StudySession[]): SessionSummary {
	const duration = sessions.reduce((sum, session) => sum + session.duration, 0);
	return {
		duration,
		sessions: sessions.length,
		notes: new Set(sessions.map(session => session.filePath)).size,
		averageDuration: sessions.length ? duration / sessions.length : 0
	};
}

export function previousPeriod(filter: SessionFilter): SessionFilter {
	const start = new Date(filter.startAt);
	const end = new Date(filter.endAt);
	if (filter.endAt > filter.startAt && [start, end].every(date => date.getHours() === 0 &&
		date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0)) {
		// A local calendar day can contain 23 or 25 hours.
		const days = (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate())
			- Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86_400_000;
		start.setDate(start.getDate() - days);
		return {...filter, startAt: start.getTime(), endAt: filter.startAt};
	}
	const span = Math.max(0, filter.endAt - filter.startAt);
	return {...filter, startAt: filter.startAt - span, endAt: filter.startAt};
}

export function percentChange(current: number, previous: number): number | undefined {
	if (previous === 0) return current === 0 ? 0 : undefined;
	return (current - previous) / previous * 100;
}
