import {App, Component, FileView, Notice} from "obsidian";
import {StudySession} from "../interface/studySession";
import {PluginDataManager} from "./pluginDataManager";
import {StatusBarManager} from "../view/display/statusBar/statusBarManager";
import {StatusBarFactory} from "../view/display/statusBar/statusBarFactory";
import {DailyReadDataManager} from "./dailyReadDataManager";
import StudyTimeStatisticsPlugin from "../main";
import {createSessionId} from "../util/sessionUtils";
import {classifySessionEngagement} from "../util/activityClassifier";
import {DataSafetyError} from "./dataSafetyError";
import I18n from "../language/i18n";

interface Observation {
	path: string | null;
	at: number;
	focused: boolean;
}

export class TimeTracker {
	private readonly statusBarManager: StatusBarManager;
	private readonly windows = new Map<Window, Component>();
	private readonly globalRefreshTime = 6_000;
	private lastRefreshAt = 0;
	private lastActivity = 0;
	private counting = false;
	private currentSession: StudySession | null = null;
	private sessionRevision = 0;
	private operationQueue: Promise<void> = Promise.resolve();
	private pending?: Observation;
	private stopped = false;
	private warned = false;

	constructor(
		private readonly plugin: StudyTimeStatisticsPlugin,
		private readonly app: App,
		private readonly dataManager: PluginDataManager,
		private readonly dailyReadDataManager: DailyReadDataManager
	) {
		this.statusBarManager = new StatusBarManager(plugin);
		const workspace = app.workspace;
		const observe = () => { void this.handleFileChange(); };
		plugin.registerEvent(workspace.on("file-open", observe));
		plugin.registerEvent(workspace.on("active-leaf-change", observe));
		plugin.registerEvent(workspace.on("window-open", (_container, win) => this.watchWindow(win)));
		plugin.registerEvent(workspace.on("window-close", (_container, win) => {
			const events = this.windows.get(win);
			if (events) plugin.removeChild(events);
			this.windows.delete(win);
			observe();
		}));
		plugin.registerEvent(workspace.on("quit", tasks => tasks.addPromise(this.unload())));
		plugin.registerInterval(window.setInterval(observe, this.globalRefreshTime));
		workspace.onLayoutReady(() => {
			if (this.stopped) return;
			this.watchWindow(workspace.rootSplit.win);
			workspace.iterateAllLeaves(leaf => this.watchWindow(leaf.getContainer().win));
			observe();
		});
	}

	private watchWindow(win: Window) {
		if (this.stopped || this.windows.has(win)) return;
		const events = this.plugin.addChild(new Component());
		this.windows.set(win, events);
		const doc = win.document;
		const interact = () => {
			if (!this.stopped && !doc.hidden && doc.hasFocus()) this.recordInteraction(Date.now());
		};
		events.registerDomEvent(win, "focus", () => { void this.handleFileChange(); });
		events.registerDomEvent(win, "blur", () => { void this.handleFileChange(doc); });
		events.registerDomEvent(doc, "visibilitychange", () => { void this.handleFileChange(); });
		events.registerDomEvent(doc, "keydown", interact);
		events.registerDomEvent(doc, "pointerdown", interact);
		events.registerDomEvent(doc, "scroll", interact, true);
		events.registerDomEvent(doc, "touchstart", interact, {passive: true});
	}

	private enqueue(operation: () => Promise<void>) {
		this.operationQueue = this.operationQueue.then(operation).catch(error => {
			if (error instanceof DataSafetyError && error.reason === "changed") {
				this.resetAfterExternalChange();
				return;
			}
			if (!this.warned) {
				console.error("Study Time Statistics tracking operation failed", error);
				new Notice(I18n.local(
					"Study Time Statistics could not save. Tracking is paused until the next successful save.",
					"学习时间统计无法保存。计时已暂停，保存恢复后将自动继续。"
				));
				this.warned = true;
			}
		});
		return this.operationQueue;
	}

	private resetAfterExternalChange() {
		// The manager has loaded a different snapshot. A pending tick or session
		// from the old snapshot must not recreate a deleted or replaced record.
		this.pending = undefined;
		this.currentSession = null;
		this.counting = false;
		if (!this.stopped) this.statusBarManager.remove();
		new Notice(I18n.local(
			"Study data changed elsewhere. Check your sync. Tracking will restart from the active note.",
			"检测到学习数据被其他来源修改，请检查同步状态。计时将从当前笔记重新开始。"
		));
	}

	// Capture the file, focus and clock together, before any queued storage operation.
	// getActiveFile() can return a previous note while a non-file view is active.
	public handleFileChange(blurred?: Document): Promise<void> {
		if (this.stopped) return this.operationQueue;
		const view = this.app.workspace.getActiveViewOfType(FileView);
		const file = view?.file;
		const doc = view?.containerEl.ownerDocument;
		const observation: Observation = {
			path: file && ["md", "pdf"].includes(file.extension.toLowerCase()) ? file.path : null,
			at: Date.now(),
			focused: !!doc && doc !== blurred && !doc.hidden && doc.hasFocus()
		};
		return this.enqueue(async () => {
			await this.synchronize(observation);
			if (this.stopped) return;
			if (this.currentSession) {
				const record = this.dataManager.getReadRecord(this.currentSession.filePath);
				StatusBarFactory.createIconTextStatusBar(this.statusBarManager, record?.duration ?? 0);
			} else {
				this.statusBarManager.remove();
			}
		});
	}

	// If a switch failed, retry it at its original boundary. Never extend the old
	// note to the recovery time or replay a tick that was already saved.
	private async synchronize(observation: Observation) {
		if (this.pending) {
			const retry = this.pending;
			await this.applyObservation(retry);
			this.lastRefreshAt = Math.max(this.lastRefreshAt, observation.at);
		}
		this.pending = observation;
		await this.applyObservation(observation);
		this.pending = undefined;
		this.warned = false;
	}

	private async applyObservation({path, at, focused}: Observation) {
		await this.flushElapsed(at);
		if (this.currentSession && this.currentSession.filePath !== path) await this.finishCurrentSession(at);
		const counting = focused || !this.dataManager.getStrictMode();
		if (path && counting && !this.currentSession) {
			this.sessionRevision = this.dataManager.getExternalRevision();
			const fileId = this.dataManager.getReadRecord(path)?.fileId ?? `${at}-${Math.random().toString(36).slice(2, 8)}`;
			const record = await this.dataManager.recordFileOpened(path, fileId, at);
			this.currentSession = {
				id: createSessionId(at),
				fileId: record.fileId,
				filePath: path,
				openedAt: at,
				closedAt: at,
				duration: 0,
				activeIntervals: [],
				source: "automatic",
				createdAt: at,
				updatedAt: at,
				interactionCount: 0,
				engagement: "unclassified"
			};
			this.lastActivity = at;
			this.lastRefreshAt = at;
		}
		if (counting && !this.counting) this.lastActivity = at;
		this.counting = counting;
	}

	private recordInteraction(now: number): void {
		void this.enqueue(async () => {
			const session = this.currentSession;
			if (!session || !this.counting || this.pending) return;
			// A late interaction must not turn the idle gap back into study time.
			if (now >= this.idleDeadline()) await this.flushElapsed(now);
			this.lastActivity = now;
			if (now - (session.lastInteractionAt ?? session.openedAt) < 1_000) return;
			session.interactionCount = (session.interactionCount ?? 0) + 1;
			session.firstInteractionAt ??= now;
			session.lastInteractionAt = now;
		});
	}

	private idleDeadline() {
		const minutes = this.dataManager.getTrackingPrecision().idleTimeoutMinutes;
		return minutes > 0 ? this.lastActivity + minutes * 60_000 : Infinity;
	}

	private elapsed(now: number) {
		const end = Math.min(now, this.idleDeadline());
		const start = this.lastRefreshAt;
		// A missed heartbeat after sleep is not evidence of uninterrupted reading.
		const duration = this.counting && now - start <= this.globalRefreshTime * 2.5 ? Math.max(0, end - start) : 0;
		return {start, duration};
	}

	public getCurrentSessionDuration(filePath: string): number {
		if (!this.currentSession || this.currentSession.filePath !== filePath) return 0;
		return this.currentSession.duration + (this.pending || this.stopped ? 0 : this.elapsed(Date.now()).duration);
	}

	private async flushElapsed(now: number) {
		const session = this.currentSession;
		if (session) {
			const record = this.dataManager.getReadRecord(session.filePath);
			if (this.sessionRevision !== this.dataManager.getExternalRevision()
				|| record?.fileId !== session.fileId || record.duration < session.duration) throw new DataSafetyError("changed");
		}
		const {start, duration} = this.elapsed(now);
		if (session && duration > 0) {
			await this.dataManager.addTrackedTime(session.filePath, session.fileId, duration, start + duration, this.sessionRevision);
			const intervals = session.activeIntervals ??= [];
			const previous = intervals[intervals.length - 1];
			if (previous && previous.start + previous.duration === start) previous.duration += duration;
			else intervals.push({start, duration});
			session.duration += duration;
		}
		this.lastRefreshAt = Math.max(this.lastRefreshAt, now);
	}

	public withFileRename(oldPath: string, newPath: string, folder: boolean, action: () => Promise<void>): Promise<void> {
		const at = Date.now();
		const task = this.operationQueue.then(async () => {
			const path = this.currentSession?.filePath;
			const affected = path && (path === oldPath || (folder && path.startsWith(`${oldPath}/`)));
			try {
				if (this.pending) throw new DataSafetyError("write");
				await action();
				if (affected && this.currentSession) this.currentSession.filePath = newPath + path.slice(oldPath.length);
			} catch (error) {
				if (error instanceof DataSafetyError && error.reason === "changed") {
					this.resetAfterExternalChange();
					throw error;
				}
				if (affected) {
					try {
						await this.finishCurrentSession(at);
					} catch (closeError) {
						console.error("Study Time Statistics could not close the session at its original path", closeError);
					} finally {
						this.pending = undefined;
						this.currentSession = null;
						this.lastRefreshAt = at;
					}
				}
				throw error;
			}
		});
		this.operationQueue = task.catch(() => undefined);
		return task;
	}

	private async finishCurrentSession(at: number) {
		if (!this.currentSession) return;
		const closedAt = Math.max(at, this.currentSession.openedAt, this.lastRefreshAt);
		const session: StudySession = {
			...this.currentSession,
			closedAt,
			updatedAt: closedAt,
			engagement: classifySessionEngagement(this.currentSession)
		};
		try {
			await this.dailyReadDataManager.saveSession(session, this.sessionRevision);
			this.currentSession = null;
		} catch (error) {
			if (!(error instanceof DataSafetyError) || error.reason !== "invalid-snapshot") throw error;
			// The accumulated ticks are already saved; do not write an invalid session over them.
			this.currentSession = null;
			console.warn("Study Time Statistics kept tracked time but could not close an out-of-range session");
		}
	}

	public async withHistoryReplacement(action: () => Promise<void>): Promise<void> {
		const at = Date.now();
		const task = this.operationQueue.then(async () => {
			await this.synchronize({path: null, at, focused: false});
			await action();
		});
		this.operationQueue = task.catch(() => undefined);
		try {
			await task;
		} catch (error) {
			if (error instanceof DataSafetyError && error.reason === "changed") this.resetAfterExternalChange();
			throw error;
		} finally {
			void this.handleFileChange();
		}
	}

	public unload(): Promise<void> {
		if (this.stopped) return this.operationQueue;
		this.stopped = true;
		const at = Date.now();
		this.statusBarManager.remove();
		this.windows.clear();
		return this.enqueue(() => this.synchronize({path: null, at, focused: false}));
	}
}
