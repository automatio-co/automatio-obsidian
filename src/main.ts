import { type Editor, type MarkdownFileInfo, Notice, Plugin, requestUrl, TFile } from "obsidian";
import { MARKER_RULE } from "./answer";
import { AutomatioApi, type TaskSummary, toWebAddress } from "./api";
import { PromptModal, TaskPicker, titleOf } from "./modals";
import { createNote, insertBelow, toPageNote } from "./notes";
import { AutomatioSettingTab, type AutomatioSettings, DEFAULT_SETTINGS } from "./settings";
import { placeholderOf, TaskKeeper, type WaitingTask } from "./tasks";

/** The API takes 25,000 characters; the instructions around the text need some of them. */
const LONGEST_TEXT = 24_000;

const RESEARCH_RULES = `Research this on the web. Write the answer in Markdown for a note, in the language of the question:
- Start with the answer itself. Do not write a title, and do not describe how you worked.
- Put a link to the source next to each fact that comes from a page.
- End with the heading "## Sources" and a list of links to the pages you used.
- ${MARKER_RULE}`;

const TEXT_RULES = `Give only the result, in Markdown, without a title or remarks about how you worked. ${MARKER_RULE} The text to work on:`;

export default class AutomatioPlugin extends Plugin {
	settings: AutomatioSettings = DEFAULT_SETTINGS;
	api = new AutomatioApi(
		async (request) => {
			const { status, text } = await requestUrl({ ...request, throw: false });
			return { status, text };
		},
		() => (this.settings.apiKeySecret ? this.app.secretStorage.getSecret(this.settings.apiKeySecret) : null),
	);
	private tasks!: TaskKeeper;
	/** What the user typed for a task that was refused, so it does not have to be typed again. */
	private refusedText = "";

	async onload(): Promise<void> {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<AutomatioSettings> | null) };
		this.addSettingTab(new AutomatioSettingTab(this.app, this));

		const status = this.addStatusBarItem();
		this.tasks = new TaskKeeper(
			this.app,
			this.api,
			() => this.settings.folder,
			(count) => {
				status.setText(count === 0 ? "" : count === 1 ? "Automatio: 1 task" : `Automatio: ${count} tasks`);
				status.toggle(count > 0);
			},
			(typed) => (this.refusedText = typed),
		);
		this.register(() => this.tasks.stop());
		this.app.workspace.onLayoutReady(() => {
			this.tasks.resume();
			this.registerEvent(
				this.app.vault.on("rename", (file, oldPath) => {
					if (file instanceof TFile) this.tasks.rename(oldPath, file.path);
				}),
			);
		});

		this.addCommand({
			id: "research-into-note",
			name: "Research a question into this note",
			editorCallback: (editor, context) => this.research(editor, context),
		});
		this.addCommand({
			id: "research-into-new-note",
			name: "Research a question into a new note",
			callback: () => this.research(),
		});
		this.addCommand({
			id: "read-page",
			name: "Read a web page into a new note",
			callback: () => this.askForPage(),
		});
		this.addCommand({
			id: "run-task-with-selection",
			name: "Run a task with the selected text",
			editorCheckCallback: (checking, editor, context) => {
				if (!editor.somethingSelected() || !context.file) return false;
				if (!checking) this.askForTask(editor, context.file);
				return true;
			},
		});
		this.addCommand({
			id: "insert-result",
			name: "Insert the result of an earlier task",
			callback: () => void this.pickTask(),
		});
	}

	private hasKey(): boolean {
		const { apiKeySecret } = this.settings;
		if (apiKeySecret && this.app.secretStorage.getSecret(apiKeySecret)) return true;
		new Notice("Add your API key in the Automatio settings first.", 10_000);
		return false;
	}

	private research(editor?: Editor, context?: MarkdownFileInfo): void {
		if (!this.hasKey()) return;
		const file = context?.file;
		new PromptModal(this.app, {
			title: file ? "Research into this note" : "Research into a new note",
			label: "Question",
			placeholder: "Which heat pumps still work well at -25 °C?",
			button: "Research",
			isLong: true,
			value: editor?.getSelection() || this.refusedText,
			check: checkGoal,
			onSubmit: (question) => {
				const goal = `${question}\n\n${RESEARCH_RULES}`;
				if (editor && file) this.startInNote(editor, file, question, goal);
				else void this.startInNewNote(newTask(question, goal, ""));
			},
		}).open();
	}

	private askForTask(editor: Editor, file: TFile): void {
		if (!this.hasKey()) return;
		const text = editor.getSelection();
		if (text.length > LONGEST_TEXT) {
			new Notice(`Select less text: at most ${LONGEST_TEXT.toLocaleString()} characters fit in one task.`, 10_000);
			return;
		}
		new PromptModal(this.app, {
			title: "Run a task with the selected text",
			note: `The selected text (${text.length.toLocaleString()} characters) is sent to Automatio with your instructions.`,
			label: "What should the agent do with it?",
			placeholder: "Check every price in this list and make a table with links",
			button: "Run task",
			isLong: true,
			value: this.refusedText,
			check: (value) => checkGoal(value, LONGEST_TEXT - text.length + 500),
			onSubmit: (instructions) =>
				this.startInNote(editor, file, instructions, `${instructions}\n\n${TEXT_RULES}\n\n${text}`),
		}).open();
	}

	private startInNote(editor: Editor, file: TFile, typed: string, goal: string): void {
		this.refusedText = "";
		const task = newTask(typed, goal, file.path);
		insertBelow(editor, editor.getCursor("to").line, placeholderOf(task));
		this.tasks.add(task);
	}

	private startInNewNote(task: WaitingTask): Promise<void> {
		this.refusedText = "";
		return this.openNewNote(task.title, `${placeholderOf(task)}\n`, (file) => {
			task.path = file.path;
			task.isNewNote = true;
			this.tasks.add(task);
		});
	}

	private askForPage(): void {
		if (!this.hasKey()) return;
		const selection = this.app.workspace.activeEditor?.editor?.getSelection() ?? "";
		new PromptModal(this.app, {
			title: "Read a web page into a new note",
			label: "Web address",
			placeholder: "https://example.com/article",
			button: "Read page",
			value: toWebAddress(selection) ? selection.trim() : "",
			check: (value) => (toWebAddress(value) ? undefined : "Enter a web address, for example example.com/article."),
			onSubmit: (value) => void this.readPage(toWebAddress(value) ?? value),
		}).open();
	}

	private async readPage(url: string): Promise<void> {
		const progress = new Notice("Reading the page…", 0);
		try {
			const page = await this.api.readPage(url);
			if (!page.content.trim()) throw new Error("This page has no text that can be read.");
			await this.openNewNote(page.title || new URL(url).hostname, toPageNote(page, url));
		} catch (error) {
			new Notice(`Could not read the page. ${messageOf(error)}`, 10_000);
		} finally {
			progress.hide();
		}
	}

	private async pickTask(): Promise<void> {
		if (!this.hasKey()) return;
		try {
			const tasks = await this.api.listTasks();
			new TaskPicker(this.app, tasks, (task) => void this.insertResult(task)).open();
		} catch (error) {
			new Notice(`Could not load your tasks. ${messageOf(error)}`, 10_000);
		}
	}

	/** Follows the chosen task like one that was started here, so a running one arrives when it ends. */
	private async insertResult(chosen: TaskSummary): Promise<void> {
		const title = titleOf(chosen);
		const active = this.app.workspace.activeEditor;
		if (active?.editor && active.file) {
			const task = { ...newTask(title, "", active.file.path), jobId: chosen.jobId };
			insertBelow(active.editor, active.editor.getCursor("to").line, placeholderOf(task));
			this.tasks.add(task);
			return;
		}
		await this.startInNewNote({ ...newTask(title, "", ""), jobId: chosen.jobId });
	}

	private async openNewNote(title: string, content: string, onCreate?: (file: TFile) => void): Promise<void> {
		try {
			const file = await createNote(this.app, this.settings.folder, title, content);
			onCreate?.(file);
			await this.app.workspace.getLeaf("tab").openFile(file);
		} catch (error) {
			new Notice(`Could not make the note. ${messageOf(error)}`, 10_000);
		}
	}
}

function newTask(typed: string, goal: string, path: string): WaitingTask {
	const title = typed.trim().split("\n")[0]?.slice(0, 120) ?? "";
	return { requestId: crypto.randomUUID(), typed, title, goal, path };
}

function checkGoal(value: string, longest = LONGEST_TEXT): string | undefined {
	if (!value.trim()) return "Write something first.";
	return value.length > longest ? `This is too long: at most ${longest.toLocaleString()} characters.` : undefined;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
