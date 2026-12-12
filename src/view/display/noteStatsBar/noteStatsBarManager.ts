import {App, MarkdownView} from "obsidian";
import StudyTimeStatisticsPlugin from "../../../main";
import {PluginDataManager} from "../../../core/pluginDataManager";
import {TimeUtils} from "../../../util/timeUtils";
import I18n from "../../../language/i18n";
import {NoteStudyRow} from "../../../core/studyAnalytics";
import {summarizeNoteProgress} from "../../../util/readingProgressUtils";
import {ProgressEntryModal} from "../modal/progressEntryModal";

export class NoteStatsBarManager {
	private readonly app: App;
	private readonly dataManager: PluginDataManager;
	private readonly plugin: StudyTimeStatisticsPlugin;
	private extendedStats = new Map<string, NoteStudyRow>();
	private fullBarVisible = false;
	private stopped = false;
	private refreshToken = 0;

	constructor(plugin: StudyTimeStatisticsPlugin, app: App, dataManager: PluginDataManager) {
		this.app = app;
		this.dataManager = dataManager;
		this.plugin = plugin;
		plugin.register(dataManager.onDidChange(() => this.render()));
		plugin.registerEvent(app.workspace.on("layout-change", () => { this.render(); }));
		plugin.registerEvent(app.workspace.on("file-open", () => this.render(true)));
		plugin.registerEvent(app.workspace.on("active-leaf-change", () => this.render(true)));
		plugin.registerInterval(window.setInterval(() => this.render(), 6000));
		app.workspace.onLayoutReady(() => this.render(true));
	}

	public render(refresh = false) {
		if (this.stopped) return;
		const preferences = this.dataManager.getNoteBarPreferences();
		let fullBarVisible = false;
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (!(view instanceof MarkdownView) || !view.file) continue;
			const host = view.contentEl;
			if (preferences.display === "hidden") {
				host.querySelectorAll(".study-time-statistics-note-bar").forEach(element => element.remove());
				continue;
			}
			const target = this.getScrollableNoteTarget(view, host);
			let bar = host.querySelector<HTMLElement>(".study-time-statistics-note-bar");
			if (!bar) {
				bar = target.createDiv({cls: "study-time-statistics-note-bar"});
			}
			if (preferences.position === "bottom" && target.lastElementChild !== bar) target.append(bar);
			if (preferences.position === "top" && target.firstElementChild !== bar) target.prepend(bar);
			bar.classList.toggle("study-time-statistics-note-bar-compact", preferences.display === "compact");

			const record = this.dataManager.getReadRecord(view.file.path);
			const openCount = Math.max(0, Number(record?.openCount) || 0);
			const duration = Math.max(0, Number(record?.duration) || 0);
			const average = openCount > 0 ? duration / openCount : 0;
			const extended = this.extendedStats.get(view.file.path);
			bar.replaceChildren();
			this.addMetric(bar, I18n.t("inlineOpenCount"), I18n.t("times", {count: openCount}));
			this.addMetric(bar, I18n.t("inlineTotalTime"), TimeUtils.getPreciseFormattedReadingTime(duration));
			if (preferences.display === "compact") {
				bar.title = `${I18n.t("inlineOpenCount")}：${openCount} · ${I18n.t("inlineTotalTime")}：${TimeUtils.getPreciseFormattedReadingTime(duration)} · ${I18n.t("inlineAverageTime")}：${TimeUtils.getPreciseFormattedReadingTime(average)}`;
				continue;
			}
			bar.removeAttribute("title");
			fullBarVisible = true;
			this.addMetric(bar, I18n.t("inlineAverageTime"), TimeUtils.getPreciseFormattedReadingTime(average));
			this.addMetric(bar, I18n.t("inlineLongestSession"), TimeUtils.getPreciseFormattedReadingTime(extended?.longestSession || 0));
			this.addMetric(bar, I18n.t("inlineActiveDays"), I18n.t("days", {count: extended?.activeDays || 0}));
			this.addMetric(bar, I18n.t("inlineCurrentStreak"), I18n.t("days", {count: extended?.currentStreak || 0}));
			this.addMetric(bar, I18n.t("inlineLastRead"), this.formatLastRead(extended?.lastReadAt || record?.lastOpenedAt || 0));
			if (this.dataManager.getProgressTrackingEnabled()) {
				const progress = summarizeNoteProgress(this.dataManager.getProgressEntries(view.file.path))[0];
				this.addMetric(bar, I18n.t("inlineCoverage"), `${Math.round((progress?.coverage ?? 0) * 10) / 10}%`);
				if (progress?.currentPosition !== undefined) this.addMetric(bar, I18n.t("inlineReadingPosition"), `${Math.round(progress.currentPosition * 10) / 10}%`);
				this.addMetric(bar, I18n.t("inlineCharactersRead"), Math.round(progress?.totalReadCharacters ?? 0).toLocaleString());
				const button = bar.createEl("button", {cls: "study-time-statistics-note-bar-action", text: I18n.t("recordProgress")});
				button.addEventListener("click", () => {
					new ProgressEntryModal(this.app, this.plugin, undefined, view.file?.path, () => this.render()).open();
				});
			}
		}
		if (fullBarVisible && (!this.fullBarVisible || refresh)) void this.refreshExtendedStats();
		this.fullBarVisible = fullBarVisible;
	}

	private getScrollableNoteTarget(view: MarkdownView, host: HTMLElement): HTMLElement {
		const selector = view.getMode() === "preview"
			? ".markdown-preview-sizer"
			: ".cm-sizer";
		return host.querySelector<HTMLElement>(selector) ?? host;
	}

	private async refreshExtendedStats() {
		const token = ++this.refreshToken;
		try {
			const analytics = await this.plugin.studyAnalyticsService.analyze();
			if (this.stopped || !this.fullBarVisible || token !== this.refreshToken) return;
			this.extendedStats = new Map(analytics.notes.map(row => [row.filePath, row]));
			this.render();
		} catch (error) {
			console.error("Study Time Statistics failed to refresh inline analytics", error);
		}
	}

	private formatLastRead(timestamp: number): string {
		if (!timestamp) return I18n.t("never");
		return new Date(timestamp).toLocaleString(undefined, {
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit"
		});
	}

	private addMetric(bar: HTMLElement, label: string, value: string) {
		const item = bar.createSpan({cls: "study-time-statistics-note-bar-item"});
		const labelEl = item.createSpan({cls: "study-time-statistics-note-bar-label"});
		labelEl.textContent = `${label}：`;
		const valueEl = item.createSpan({cls: "study-time-statistics-note-bar-value"});
		valueEl.textContent = value;
	}

	public unload() {
		this.stopped = true;
		this.app.workspace.iterateAllLeaves(leaf => {
			leaf.view.containerEl.querySelectorAll(".study-time-statistics-note-bar").forEach(element => element.remove());
		});
		this.extendedStats.clear();
	}
}
