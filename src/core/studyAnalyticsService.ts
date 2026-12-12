import type {App} from "obsidian";
import {PluginDataManager} from "./pluginDataManager";
import {ReadRecord} from "../interface/readRecord";
import {StudySession} from "../interface/studySession";
import {buildStudyAnalytics, DailyStudyPoint, StudyAnalyticsResult} from "./studyAnalytics";
import {dayKey, normalizeDateKey} from "../util/studyCalendar";

export class StudyAnalyticsService {
	private cachedResult?: {revision: number; date: string; result: StudyAnalyticsResult};
	private inFlight?: {revision: number; date: string; promise: Promise<StudyAnalyticsResult>};

	constructor(
		private readonly app: App,
		private readonly dataManager: PluginDataManager
	) {}

	public async analyze(force = false): Promise<StudyAnalyticsResult> {
		const revision = this.dataManager.getRevision();
		const now = new Date();
		const date = dayKey(now);
		if (!force && this.cachedResult?.revision === revision && this.cachedResult.date === date) return this.cachedResult.result;
		if (!force && this.inFlight?.revision === revision && this.inFlight.date === date) return this.inFlight.promise;

		const promise = this.buildResult(now);
		this.inFlight = {revision, date, promise};
		try {
			const result = await promise;
			if (this.dataManager.getRevision() === revision) this.cachedResult = {revision, date, result};
			return result;
		} finally {
			if (this.inFlight?.promise === promise) this.inFlight = undefined;
		}
	}

	private async buildResult(now: Date): Promise<StudyAnalyticsResult> {
		await this.dataManager.loadData();
		const records: ReadRecord[] = Object.values(this.dataManager.getReadData())
			.filter(record => this.app.vault.getFileByPath(record.filePath) !== null);
		const recordById = new Map(records.map(record => [record.fileId, record]));
		const sessions: StudySession[] = [];
		const dailyPoints: DailyStudyPoint[] = [];
		const recordedDays = new Map<string, Set<string>>();

		for (const key of this.dataManager.getDailyReadDates()) {
			const data = this.dataManager.getDailyReadData(key);
			if (!data) continue;
			const date = normalizeDateKey(key);
			let totalTime = 0;
			let noteCount = 0;
			for (const record of Object.values(data.dailyReadData)) {
				if (!recordById.has(record.fileId) || record.duration <= 0) continue;
				totalTime += record.duration;
				const days = recordedDays.get(record.fileId) ?? new Set<string>();
				if (!days.has(date)) noteCount++;
				days.add(date);
				recordedDays.set(record.fileId, days);
			}
			const daySessions: StudySession[] = data.sessions
				.filter(session => this.app.vault.getFileByPath(session.filePath) !== null);
			sessions.push(...daySessions);
			dailyPoints.push({date, totalTime, sessionCount: daySessions.length, noteCount});
		}

		return buildStudyAnalytics(records, dailyPoints, sessions, now, recordedDays);
	}
}
