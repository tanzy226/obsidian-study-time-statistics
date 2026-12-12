import test, {mock, type TestContext} from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import {setImmediate as settle} from "node:timers/promises";
import {PluginDataManager} from "../src/core/pluginDataManager";

// Obsidian is a type-only package outside the app. Stub only the host/UI boundary;
// all time tracking, daily writes and session persistence use the production code.
class FakeComponent {
	private cleanup: Array<() => void> = [];
	registerDomEvent(target: EventTarget, event: string, callback: () => void) {
		target.addEventListener(event, callback);
		this.cleanup.push(() => target.removeEventListener(event, callback));
	}
	unload() {
		for (const clean of this.cleanup) clean();
	}
}

class HostWindow extends EventTarget {
	focused = true;
	document = Object.assign(new EventTarget(), {hidden: false, hasFocus: () => this.focused});
	intervals: Array<() => void> = [];
	setInterval(handler: () => void) { return this.intervals.push(handler); }
}

class FileView {
	file: {path: string; extension: string} | null = null;
	containerEl: {ownerDocument: HostWindow["document"]};
	constructor(win: HostWindow) { this.containerEl = {ownerDocument: win.document}; }
}
class MarkdownView extends FileView {}
const notices: string[] = [];
const host = {
	FileView, MarkdownView, Component: FakeComponent, Modal: class {},
	Notice: class { constructor(text: string) { notices.push(text); } }
};
const loader = Module as typeof Module & {_load: (name: string, ...args: unknown[]) => unknown};
const load = loader._load;
const intercept = mock.method(loader, "_load", function(this: unknown, name: string, ...args: unknown[]) {
	return name === "obsidian" ? host : load.call(this, name, ...args);
});
const {TimeTracker} = require("../src/core/timeTracker") as typeof import("../src/core/timeTracker");
const {DailyReadDataManager} = require("../src/core/dailyReadDataManager") as typeof import("../src/core/dailyReadDataManager");
const {StatusBarManager} = require("../src/view/display/statusBar/statusBarManager") as typeof import("../src/view/display/statusBar/statusBarManager");
const {NoteStatsBarManager} = require("../src/view/display/noteStatsBar/noteStatsBarManager") as typeof import("../src/view/display/noteStatsBar/noteStatsBarManager");
intercept.mock.restore();

function fixture(t: TestContext, focused = true, start = new Date(2026, 9, 15, 9, 30).getTime()) {
	let now = start;
	t.mock.method(Date, "now", () => now);
	t.mock.method(StatusBarManager.prototype, "render", () => {});
	t.mock.method(StatusBarManager.prototype, "remove", () => {});
	const win = new HostWindow();
	win.focused = focused;
	const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {value: win, configurable: true});
	t.after(() => {
		if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
		else Reflect.deleteProperty(globalThis, "window");
	});

	const view = new MarkdownView(win);
	view.file = {path: "A.md", extension: "md"};
	const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
	const workspace = {
		on: (name: string, callback: (...args: unknown[]) => void) => {
			handlers.set(name, [...(handlers.get(name) ?? []), callback]);
		},
		onLayoutReady: (callback: () => void) => callback(),
		rootSplit: {win},
		iterateAllLeaves: () => {},
		getActiveViewOfType: () => view,
		getLeavesOfType: () => [{view}]
	};
	let data: unknown = {readData: {}, dailyData: {}};
	let fail = false;
	let analyses = 0;
	notices.length = 0;
	const plugin = {
		register() {}, registerEvent() {}, registerInterval() {}, addStatusBarItem() {},
		addChild: (events: FakeComponent) => events,
		removeChild: (events: FakeComponent) => events.unload(),
		loadData: async () => structuredClone(data),
		saveData: async (next: unknown) => {
			if (fail) throw Error("Storage unavailable");
			data = structuredClone(next);
		},
		studyAnalyticsService: {analyze: async () => { analyses++; return {notes: []}; }}
	};
	const manager = new PluginDataManager(plugin as never);
	const tracker = new TimeTracker(plugin as never, {workspace} as never, manager, new DailyReadDataManager(manager));
	const emit = (name: string, ...args: unknown[]) => {
		for (const callback of handlers.get(name) ?? []) callback(...args);
	};
	const select = (path: string | null, owner = win) => {
		view.file = path ? {path, extension: path.split(".").pop()!} : null;
		view.containerEl.ownerDocument = owner.document;
		emit("file-open");
	};
	const tick = async (delta = 6_000) => {
		now += delta;
		for (const handler of win.intervals) handler();
		await settle();
	};
	return {
		win, view, start, manager, tracker, emit, select, tick,
		bar: () => new NoteStatsBarManager(plugin as never, {workspace} as never, manager),
		analyses: () => analyses, advance: (delta: number) => { now += delta; },
		sync: (snapshot: unknown) => { data = structuredClone(snapshot); },
		failWrites: (value: boolean) => { fail = value; }
	};
}

test("a failed switch retries at the original boundary, never charging the previous note", async t => {
	const f = fixture(t);
	t.mock.method(console, "error", () => {});
	await f.tick();
	f.advance(1_000);
	f.failWrites(true);
	f.select("B.pdf");
	f.emit("active-leaf-change");
	await settle();
	assert.equal(notices.length, 1);
	f.failWrites(false);
	await f.tick(0);
	for (let i = 0; i < 20; i++) await f.tick();
	await f.tracker.unload();
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 7_000);
	assert.equal(f.manager.getReadRecord("B.pdf")?.duration, 120_000);
	assert.deepEqual(f.manager.getSessions().map(s => s.duration), [120_000, 7_000]);
});

test("an external snapshot replacing an open file never receives stale ticks or a stale session", async t => {
	const f = fixture(t);
	await f.tick();
	const oldId = f.manager.getReadRecord("A.md")?.fileId;
	assert.ok(oldId);
	f.sync({
		readData: {"A.md": {fileId: "synced", filePath: "A.md", duration: 20_000, openCount: 1}},
		dailyData: {}
	});
	await f.tick();
	assert.equal(notices.length, 1);
	assert.match(notices[0]!, /sync/i);
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 20_000);
	assert.equal(f.tracker.getCurrentSessionDuration("A.md"), 0);
	await f.tick();
	await f.tick();
	await f.tracker.unload();
	assert.equal(f.manager.getReadRecord("A.md")?.fileId, "synced");
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 26_000);
	assert.deepEqual(f.manager.getSessions().map(s => [s.fileId, s.duration]), [["synced", 6_000]]);
});

test("a separate load of synced data resets a running session even when the file ID is unchanged", async t => {
	const f = fixture(t);
	await f.tick();
	const fileId = f.manager.getReadRecord("A.md")?.fileId;
	assert.ok(fileId);
	// A dashboard read can accept the replacement before the next tracking write.
	// Its larger duration and unchanged file ID alone cannot reveal the stale session.
	f.sync({
		readData: {"A.md": {fileId, filePath: "A.md", duration: 20_000, openCount: 2}},
		dailyData: {}
	});
	await f.manager.loadData();
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 20_000);
	await f.tick();
	assert.equal(notices.length, 1);
	assert.equal(f.tracker.getCurrentSessionDuration("A.md"), 0);
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 20_000);
	await f.tick();
	await f.tick();
	await f.tracker.unload();
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 26_000);
	assert.deepEqual(f.manager.getSessions().map(s => [s.fileId, s.openedAt, s.duration]), [
		[fileId, f.start + 18_000, 6_000]
	]);
});

test("a reloaded snapshot missing the current note does not resurrect it on a switch", async t => {
	const f = fixture(t);
	await f.tick();
	f.sync({readData: {}, dailyData: {}});
	await f.manager.loadData();
	f.select("B.md");
	await settle();
	assert.equal(notices.length, 1);
	await f.tick();
	await f.tick();
	await f.tracker.unload();
	assert.equal(f.manager.getReadRecord("A.md"), undefined);
	assert.equal(f.manager.getReadRecord("B.md")?.duration, 6_000);
	assert.deepEqual(f.manager.getSessions().map(s => s.filePath), ["B.md"]);
});

test("queued switches capture the file and event time even before earlier saves finish", async t => {
	const f = fixture(t);
	f.advance(2_000);
	f.select("B.PDF");
	f.advance(1_500);
	f.select("Image.png");
	f.advance(2_500);
	f.select("Drawing.canvas");
	f.advance(2_000);
	f.select(null);
	await f.tracker.unload();
	assert.deepEqual(Object.keys(f.manager.getReadData()), ["A.md", "B.PDF"]);
	assert.deepEqual(f.manager.getSessions().map(s => s.duration), [1_500, 2_000]);
});

test("strict tracking waits for actual focus and records separate intervals across midnight", async t => {
	const f = fixture(t, false, new Date(2026, 9, 15, 23, 59, 45).getTime());
	await f.tick();
	f.win.document.dispatchEvent(new Event("visibilitychange"));
	await f.tick();
	assert.equal(f.manager.getReadRecord("A.md"), undefined);
	f.win.focused = true;
	f.win.dispatchEvent(new Event("focus"));
	f.advance(2_000);
	f.win.focused = false;
	f.win.dispatchEvent(new Event("blur"));
	f.advance(3_600_000);
	f.win.focused = true;
	f.win.dispatchEvent(new Event("focus"));
	await f.tick();
	await f.tick();
	await f.tracker.unload();
	const [session] = f.manager.getSessions();
	assert.equal(session?.duration, 14_000);
	assert.deepEqual(session?.activeIntervals, [
		{start: f.start + 12_000, duration: 2_000},
		{start: f.start + 3_614_000, duration: 12_000}
	]);
	assert.deepEqual(Object.values(f.manager.getAllDailyReadData()).map(day => Object.values(day.dailyReadData)[0]?.duration), [2_000, 12_000]);
});

test("idle timeout clips at the actual deadline and a late scroll excludes the idle gap", async t => {
	const f = fixture(t);
	await settle();
	await f.manager.setTrackingPrecision({idleTimeoutMinutes: 1});
	for (let i = 0; i < 12; i++) await f.tick();
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 60_000);
	f.advance(5_000);
	f.win.document.dispatchEvent(new Event("scroll"));
	await f.tick(1_000);
	await f.tracker.unload();
	assert.deepEqual(f.manager.getSessions()[0]?.activeIntervals, [
		{start: f.start, duration: 60_000}, {start: f.start + 77_000, duration: 1_000}
	]);
});

test("popout focus and quit flush the right note exactly once, without counting sleep", async t => {
	const f = fixture(t);
	await f.tick();
	const popout = new HostWindow();
	f.emit("window-open", {}, popout);
	f.win.focused = false;
	f.win.dispatchEvent(new Event("blur"));
	f.select("B.md", popout);
	popout.dispatchEvent(new Event("focus"));
	await f.tick();
	await f.tick(7_200_000);
	popout.document.dispatchEvent(new Event("keydown"));
	f.advance(2_000);
	const closing: Promise<void>[] = [];
	f.emit("quit", {addPromise: (promise: Promise<void>) => closing.push(promise)});
	assert.equal(closing.length, 1);
	await Promise.all(closing);
	await f.tracker.unload();
	f.select("C.md");
	await f.tick();
	assert.equal(f.manager.getReadRecord("A.md")?.duration, 6_000);
	assert.equal(f.manager.getReadRecord("B.md")?.duration, 8_000);
	assert.equal(f.manager.getReadRecord("C.md"), undefined);
	assert.equal(f.manager.getSessions().length, 2);
});

test("hidden and compact bars never request full-history analytics", async t => {
	const f = fixture(t);
	await settle();
	const element = {
		createSpan: () => element, createDiv: () => element, classList: {toggle() {}},
		querySelector: () => null, querySelectorAll: () => [], prepend() {},
		replaceChildren() {}, removeAttribute() {}
	};
	Object.assign(f.view, {getMode: () => "preview", contentEl: element});
	const bar = f.bar();
	f.emit("file-open");
	await f.tick();
	await f.manager.setNoteBarPreferences({display: "hidden"});
	f.emit("active-leaf-change");
	await f.tick();
	assert.equal(f.analyses(), 0);
	await f.manager.setNoteBarPreferences({display: "full"});
	await f.tick();
	assert.equal(f.analyses(), 1);
	bar.unload();
	await f.tracker.unload();
});
