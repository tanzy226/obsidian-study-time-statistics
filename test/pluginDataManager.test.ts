import test from "node:test";
import assert from "node:assert/strict";
import type {Plugin} from "obsidian";
import {PluginDataManager} from "../src/core/pluginDataManager";

class FakePluginDataStore {
	public savedData: unknown;

	constructor(private storedData: unknown) {}

	async loadData(): Promise<unknown> {
		return this.storedData;
	}

	async saveData(data: unknown): Promise<void> {
		this.savedData = data;
		this.storedData = data;
	}
}

function createManager(data: unknown): {manager: PluginDataManager; store: FakePluginDataStore} {
	const store = new FakePluginDataStore(data);
	const manager = new PluginDataManager(store as unknown as Plugin);
	return {manager, store};
}

test("validates and normalizes persisted plugin data", async () => {
	const {manager} = createManager({
		readData: {
			"Notes/example.md": {
				fileId: "note-1",
				filePath: "Notes/example.md",
				duration: 12_345,
				openCount: 3,
				firstOpenedAt: 100,
				lastOpenedAt: 200
			},
			broken: {duration: "not-a-number"}
		},
		dailyData: {
			"2026-08-10": {
				dailyReadData: {
					"note-1": {fileId: "note-1", filePath: "", duration: 5000, openCount: 0}
				},
				sessions: [{fileId: "note-1", filePath: "Notes/example.md", openedAt: 100, closedAt: 200, duration: 100}]
			}
		},
		settings: {strictMode: false}
	});

	await manager.loadData();
	assert.equal(manager.getReadRecord("Notes/example.md")?.duration, 12_345);
	assert.equal(manager.getReadRecord("broken"), undefined);
	assert.equal(manager.getDailyReadData("2026-08-10")?.sessions.length, 1);
	assert.match(manager.getDailyReadData("2026-08-10")?.sessions[0]?.id ?? "", /^legacy-/);
	assert.equal(manager.getDailyReadData("2026-08-10")?.sessions[0]?.source, "automatic");
	assert.deepEqual(manager.getDailyReadDates(), ["2026-08-10"]);
	assert.equal(manager.getStrictMode(), false);
});

test("in-note strip preferences default to compact top and persist without changing study data", async () => {
	const {manager, store} = createManager({readData: {}, dailyData: {}, settings: {noteBarDisplay: "unexpected", noteBarPosition: "unexpected"}});
	await manager.loadData();
	assert.deepEqual(manager.getNoteBarPreferences(), {display: "compact", position: "top"});
	await manager.setNoteBarPreferences({display: "hidden", position: "bottom"});
	assert.deepEqual(manager.getNoteBarPreferences(), {display: "hidden", position: "bottom"});
	assert.deepEqual((store.savedData as {readData: unknown}).readData, {});
	await manager.setNoteBarPreferences({display: "full"});
	assert.deepEqual(manager.getNoteBarPreferences(), {display: "full", position: "bottom"});
});

test("persists typed updates without losing other categories", async () => {
	const {manager, store} = createManager({
		readData: {},
		dailyData: {},
		settings: {strictMode: true}
	});

	await manager.loadData();
	await manager.setReadRecord("Example.md", {
		fileId: "note-2",
		filePath: "Example.md",
		duration: 9000,
		openCount: 2
	});
	await manager.setStrictMode(false);

	assert.equal(manager.getReadRecord("Example.md")?.openCount, 2);
	assert.equal(manager.getStrictMode(), false);
	assert.ok(store.savedData);
});

test("manual session create, edit, and delete keeps aggregates consistent", async () => {
	const {manager} = createManager({
		readData: {
			"Notes/example.md": {fileId: "note-1", filePath: "Notes/example.md", duration: 10_000, openCount: 2}
		},
		dailyData: {
			"2026-8-10": {
				dailyReadData: {"note-1": {fileId: "note-1", filePath: "", duration: 10_000, openCount: 0}},
				sessions: []
			}
		},
		settings: {strictMode: true}
	});

	await manager.loadData();
	const openedAt = new Date(2026, 7, 10, 10).getTime();
	const created = await manager.createManualSession({fileId: "note-1", filePath: "Notes/example.md", openedAt, duration: 5_000});
	assert.equal(manager.getReadRecord("Notes/example.md")?.duration, 15_000);
	assert.equal(manager.getReadRecord("Notes/example.md")?.openCount, 3);
	assert.equal(manager.getDailyReadData("2026-8-10")?.dailyReadData["note-1"]?.duration, 15_000);
	assert.equal(manager.getSessions().length, 1);

	await manager.updateSession(created.id, {fileId: "note-1", filePath: "Notes/example.md", openedAt, duration: 8_000});
	assert.equal(manager.getReadRecord("Notes/example.md")?.duration, 18_000);
	assert.equal(manager.getReadRecord("Notes/example.md")?.openCount, 3);

	assert.equal(await manager.deleteSession(created.id), true);
	assert.equal(manager.getReadRecord("Notes/example.md")?.duration, 10_000);
	assert.equal(manager.getReadRecord("Notes/example.md")?.openCount, 2);
	assert.equal(manager.getSessions().length, 0);
});

test("cross-midnight session corrections update every affected day", async () => {
	const openedAt = new Date(2026, 8, 29, 23, 59, 30).getTime();
	const {manager} = createManager({
		readData: {"A.md": {fileId: "a", filePath: "A.md", duration: 0, openCount: 0}},
		dailyData: {},
		settings: {}
	});
	await manager.loadData();
	const created = await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt, duration: 120_000});
	assert.equal(manager.getDailyReadData("2026-9-29")?.dailyReadData.a?.duration, 30_000);
	assert.equal(manager.getDailyReadData("2026-9-30")?.dailyReadData.a?.duration, 90_000);
	await manager.deleteSession(created.id);
	assert.equal(manager.getDailyReadData("2026-9-29")?.dailyReadData.a?.duration, 0);
	assert.equal(manager.getDailyReadData("2026-9-30")?.dailyReadData.a?.duration, 0);
});

test("concurrent tracked-time increments are serialized without lost updates", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	const endedAt = new Date(2026, 8, 30, 12).getTime();
	// As in the tracker, establish ownership before queuing any elapsed time.
	await manager.recordFileOpened("A.md", "a", endedAt - 5_000);
	await Promise.all([
		manager.addTrackedTime("A.md", "a", 2_000, endedAt),
		manager.addTrackedTime("A.md", "a", 3_000, endedAt)
	]);
	assert.equal(manager.getReadRecord("A.md")?.duration, 5_000);
	assert.equal(manager.getReadRecord("A.md")?.openCount, 1);
	assert.equal(manager.getDailyReadData("2026-9-30")?.dailyReadData.a?.duration, 5_000);
});

test("completed automatic sessions do not double-count time already tracked", async () => {
	const {manager} = createManager({
		readData: {"A.md": {fileId: "a", filePath: "A.md", duration: 6_000, openCount: 1}},
		dailyData: {"2026-8-10": {dailyReadData: {a: {fileId: "a", filePath: "", duration: 6_000, openCount: 0}}, sessions: []}},
		settings: {}
	});
	await manager.loadData();
	await manager.recordCompletedSession({
		id: "session-a",
		fileId: "a",
		filePath: "A.md",
		openedAt: new Date(2026, 7, 10, 10).getTime(),
		closedAt: new Date(2026, 7, 10, 10, 1).getTime(),
		duration: 6_000,
		source: "automatic",
		createdAt: 1,
		updatedAt: 2
	});
	assert.equal(manager.getReadRecord("A.md")?.duration, 6_000);
	assert.equal(manager.getReadRecord("A.md")?.openCount, 1);
	assert.equal(manager.getSessions().length, 1);
	assert.equal(manager.getStudyEvents().some(event => event.entityId === "session-a"), true);
});

test("3.0 snapshot merge keeps unique records and an auditable event log", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	await manager.ensureDeviceId();
	await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt: 1000, duration: 500});
	const snapshot = manager.exportData();
	const before = manager.getStudyEvents().length;
	const result = await manager.mergeData(snapshot);
	assert.equal(result.eventsAdded, 0);
	assert.equal(manager.getSessions().length, 1);
	assert.equal(manager.getStudyEvents().length, before);
});

test("3.0 snapshot merge keeps session, total, and daily durations consistent", async () => {
	const first = createManager({readData: {}, dailyData: {}, settings: {}}).manager;
	const second = createManager({readData: {}, dailyData: {}, settings: {}}).manager;
	await first.loadData();
	await second.loadData();
	await first.ensureDeviceId();
	await second.ensureDeviceId();
	const openedAt = new Date(2026, 8, 1, 10).getTime();
	await first.createManualSession({fileId: "a", filePath: "A.md", openedAt, duration: 10 * 60_000});
	await second.createManualSession({fileId: "a", filePath: "A.md", openedAt: openedAt + 1000, duration: 20 * 60_000});
	await first.mergeData(second.exportData());
	const sessionDuration = first.getSessions().reduce((sum, session) => sum + session.duration, 0);
	const dailyDuration = Object.values(first.getDailyReadData("2026-9-1")?.dailyReadData ?? {}).reduce((sum, record) => sum + record.duration, 0);
	assert.equal(sessionDuration, 30 * 60_000);
	assert.equal(first.getReadRecord("A.md")?.duration, sessionDuration);
	assert.equal(dailyDuration, sessionDuration);
});

test("3.0 events preserve engagement changes and renamed paths after merge", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	await manager.ensureDeviceId();
	const session = await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt: 1000, duration: 60_000});
	await manager.setSessionEngagement(session.id, "quiet-study");
	await manager.renameFilePath("A.md", "Renamed.md");
	await manager.mergeData(manager.exportData());
	assert.equal(manager.getSession(session.id)?.engagement, "quiet-study");
	assert.equal(manager.getSession(session.id)?.filePath, "Renamed.md");
});

test("3.0 merge keeps deleted sessions deleted without residual totals", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	await manager.ensureDeviceId();
	const openedAt = new Date(2026, 8, 1, 10).getTime();
	const session = await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt, duration: 10 * 60_000});
	const oldSnapshot = manager.exportData();
	await manager.deleteSession(session.id);
	await manager.mergeData(oldSnapshot);
	assert.equal(manager.getSessions().length, 0);
	assert.equal(manager.getReadRecord("A.md")?.duration, 0);
	assert.equal(manager.getDailyReadData("2026-9-1")?.dailyReadData.a?.duration, 0);
});

test("3.0 merge accepts the plugin's own backup wrapper", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	await manager.ensureDeviceId();
	await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt: 1_000, duration: 500});
	const snapshot = manager.exportData();
	const result = await manager.mergeData({format: "study-time-statistics-backup", version: 1, createdAt: 2_000, pluginData: snapshot});
	assert.equal(result.sessionsAdded, 0);
	assert.equal(manager.getSessions().length, 1);
});

test("3.0 merge does not resurrect a path from before a rename", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	await manager.ensureDeviceId();
	await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt: 1_000, duration: 500});
	const oldSnapshot = manager.exportData();
	await manager.renameFilePath("A.md", "Renamed.md");
	await manager.mergeData(oldSnapshot);
	assert.equal(manager.getReadRecord("A.md"), undefined);
	assert.equal(manager.getReadRecord("Renamed.md")?.duration, 500);
	assert.equal(manager.getSessions()[0]?.filePath, "Renamed.md");
});

test("safe session repair keeps aggregate totals consistent", async () => {
	const openedAt = new Date(2026, 8, 30, 10).getTime();
	const base = {id: "duplicate", fileId: "a", filePath: "A.md", openedAt, source: "automatic" as const, createdAt: openedAt};
	const {manager} = createManager({
		readData: {"A.md": {fileId: "a", filePath: "A.md", duration: 12_000, openCount: 2}},
		dailyData: {"2026-9-30": {
			dailyReadData: {a: {fileId: "a", filePath: "A.md", duration: 12_000, openCount: 0}},
			sessions: [
				{...base, duration: 5_000, closedAt: openedAt + 5_000, updatedAt: openedAt + 5_000},
				{...base, duration: 7_000, closedAt: openedAt + 7_000, updatedAt: openedAt + 7_000}
			]
		}},
		settings: {}
	});
	await manager.loadData();
	const result = await manager.repairSessionData();
	assert.equal(result.removed, 1);
	assert.equal(manager.getSessions().length, 1);
	assert.equal(manager.getReadRecord("A.md")?.duration, 7_000);
	assert.equal(manager.getReadRecord("A.md")?.openCount, 1);
	assert.equal(manager.getDailyReadData("2026-9-30")?.dailyReadData.a?.duration, 7_000);
});

test("serialized mutations do not lose concurrently added sessions", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	const openedAt = new Date(2026, 7, 10, 10).getTime();
	await Promise.all([
		manager.createManualSession({fileId: "a", filePath: "A.md", openedAt, duration: 1_000}),
		manager.createManualSession({fileId: "b", filePath: "B.md", openedAt, duration: 2_000})
	]);
	assert.equal(manager.getSessions().length, 2);
	assert.equal(manager.getReadRecord("A.md")?.duration, 1_000);
	assert.equal(manager.getReadRecord("B.md")?.duration, 2_000);
});

test("export and import round-trip preserves sessions and settings", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {strictMode: false}});
	await manager.loadData();
	await manager.createManualSession({fileId: "a", filePath: "A.md", openedAt: new Date(2026, 7, 10).getTime(), duration: 3_000});
	const snapshot = manager.exportData();
	await manager.deleteSession(manager.getSessions()[0]?.id ?? "");
	assert.equal(manager.getSessions().length, 0);
	await manager.importData(snapshot);
	assert.equal(manager.getSessions().length, 1);
	assert.equal(manager.getReadRecord("A.md")?.duration, 3_000);
	assert.equal(manager.getStrictMode(), false);
});

test("invalid imports are rejected without replacing current data", async () => {
	const {manager} = createManager({
		readData: {"A.md": {fileId: "a", filePath: "A.md", duration: 4_000, openCount: 1}},
		dailyData: {},
		settings: {}
	});
	await manager.loadData();
	await assert.rejects(manager.importData({unexpected: true}));
	await assert.rejects(manager.importData({
		readData: {},
		dailyData: {},
		eventLog: [{id: "bad", deviceId: "device", timestamp: 1, entity: "session", entityId: "s", operation: "upsert", payload: {broken: true}}]
	}));
	assert.equal(manager.getReadRecord("A.md")?.duration, 4_000);
});

test("1.1 data migrates with optional reading coverage disabled", async () => {
	const {manager} = createManager({
		dataVersion: 2,
		readData: {},
		dailyData: {},
		settings: {strictMode: true}
	});
	await manager.loadData();
	assert.equal(manager.getProgressTrackingEnabled(), false);
	assert.deepEqual(manager.getProgressEntries(), []);
});

test("1.2 data migrates with safe default study goals", async () => {
	const {manager} = createManager({dataVersion: 3, readData: {}, dailyData: {}, progressEntries: [], settings: {}});
	await manager.loadData();
	assert.deepEqual(manager.getStudyGoals(), {dailyMinutes: 30, weeklyMinutes: 180});
	await manager.setStudyGoals(45, 240);
	assert.deepEqual(manager.getStudyGoals(), {dailyMinutes: 45, weeklyMinutes: 240});
});

test("reading coverage entries can be created, edited, filtered, and deleted", async () => {
	const {manager} = createManager({readData: {}, dailyData: {}, settings: {}});
	await manager.loadData();
	await manager.setProgressTrackingEnabled(true);
	const created = await manager.createProgressEntry({
		fileId: "a",
		filePath: "A.md",
		percent: 12.5,
		recordedAt: 1_000,
		characterCount: 2_000,
		activeDuration: 60_000
	});
	assert.equal(manager.getProgressTrackingEnabled(), true);
	assert.equal(manager.getProgressEntries("A.md")[0]?.percent, 12.5);

	await manager.updateProgressEntry(created.id, {
		fileId: "a",
		filePath: "A.md",
		percent: 150,
		recordedAt: 2_000,
		characterCount: 2_100,
		activeDuration: 90_000
	});
	assert.equal(manager.getProgressEntries()[0]?.percent, 100);
	assert.equal(manager.getProgressEntries()[0]?.characterCount, 2_100);
	assert.equal(manager.getProgressEntries()[0]?.measurement, "estimated");
	assert.equal(await manager.deleteProgressEntry(created.id), true);
	assert.deepEqual(manager.getProgressEntries(), []);
});

test("2.0 progress data migrates to estimated characters and accepts manual reading positions", async () => {
	const {manager} = createManager({
		dataVersion: 4,
		readData: {}, dailyData: {}, settings: {},
		progressEntries: [{id: "old", fileId: "a", filePath: "A.md", percent: 25, recordedAt: 1000, characterCount: 2000, activeDuration: 60_000, createdAt: 1000, updatedAt: 1000}]
	});
	await manager.loadData();
	assert.equal(manager.getProgressEntries()[0]?.readCharacters, 500);
	assert.equal(manager.getProgressEntries()[0]?.measurement, "estimated");
	const created = await manager.createProgressEntry({fileId: "a", filePath: "A.md", percent: 10, recordedAt: 2000, characterCount: 2000, activeDuration: 30_000, startPosition: 25, endPosition: 35, readCharacters: 260, measurement: "manual"});
	assert.equal(created.endPosition, 35);
	assert.equal(created.readCharacters, 260);
	assert.equal(created.measurement, "manual");
});

test("migrates a large legacy session history without losing or duplicating records", async () => {
	const sessions = Array.from({length: 10_000}, (_, index) => ({
		fileId: `note-${index % 100}`,
		filePath: `Notes/${index % 100}.md`,
		openedAt: index * 10_000,
		closedAt: index * 10_000 + 5_000,
		duration: 5_000
	}));
	const {manager} = createManager({
		readData: {},
		dailyData: {"2026-8-10": {dailyReadData: {}, sessions}},
		settings: {}
	});

	await manager.loadData();
	const migrated = manager.getSessions();
	assert.equal(migrated.length, sessions.length);
	assert.equal(new Set(migrated.map((session) => session.id)).size, sessions.length);
	assert.ok(migrated.every((session) => session.source === "automatic"));
});
