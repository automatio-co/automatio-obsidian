import { type App, Notice } from "obsidian";
import { textOnly } from "./answer";
import { type AutomatioApi, AutomatioError, type Task, taskUrl } from "./api";
import { createNote, makeInactive, readNote, replaceLineWith } from "./notes";

const STORAGE_KEY = "automatio-waiting-tasks";
const POLL_INTERVAL_MS = 4_000;
const LONGEST_PAUSE_MS = 60_000;

/** A task whose result still has to arrive in a note. */
export interface WaitingTask {
	/** Made before the task starts. Sent again after a lost connection, it never starts a second task. */
	requestId: string;
	goal: string;
	/** What the user typed, without the instructions the plugin adds. */
	typed: string;
	title: string;
	/** The note that holds the line with this task's tag. */
	path: string;
	/** The note was made for this task, so it goes away again when the task is refused. */
	isNewNote?: boolean;
	jobId?: string;
}

export function tagOf(task: WaitingTask): string {
	return `%%automatio:${task.requestId}%%`;
}

/** The line that stands in the note until the result takes its place. */
export function placeholderOf(task: WaitingTask): string {
	const title = task.title.replace(/[*_`[\]%\s]+/g, " ").trim();
	return `*Automatio is working on this: ${title}* ${tagOf(task)}`;
}

function toBlock(task: Task): string {
	const link = `[Open the task in Automatio](${taskUrl(task.jobId)})`;
	if (task.resultWithheld) return `Automatio does not hand this result to other apps. ${link}`;
	const result = task.result ? makeInactive(textOnly(task.result)) : "";
	switch (task.status) {
		case "completed":
			return result || `The task ended without a written result. ${link}`;
		case "awaiting_input":
			return `${result ? `${result}\n\n` : ""}The agent needs an answer from you. ${link}`;
		case "cancelled":
			return `${result ? `${result}\n\n` : ""}The task was stopped. ${link}`;
		default:
			return `${result ? `${result}\n\n` : ""}The task failed. ${link}`;
	}
}

/**
 * Starts tasks, follows them, and puts each result where its placeholder stands. What is
 * waiting is kept on this device only: with Obsidian Sync, a second device would otherwise
 * insert the same result again.
 */
export class TaskKeeper {
	private waiting: WaitingTask[] = [];
	private readonly timers = new Map<string, number>();
	private isStopped = false;

	constructor(
		private readonly app: App,
		private readonly api: AutomatioApi,
		private readonly getFolder: () => string,
		private readonly onCount: (count: number) => void,
		private readonly onRefused: (typed: string) => void,
	) {}

	/** Goes on with the tasks that were waiting when Obsidian was closed. */
	resume(): void {
		const stored: unknown = this.app.loadLocalStorage(STORAGE_KEY);
		this.waiting = Array.isArray(stored) ? (stored as WaitingTask[]) : [];
		this.onCount(this.waiting.length);
		for (const task of this.waiting) this.look(task, 0);
	}

	/** The caller has put the placeholder in the note already. */
	add(task: WaitingTask): void {
		this.waiting.push(task);
		this.save();
		this.look(task, 0);
	}

	/** Notes may move while a task works. */
	rename(oldPath: string, newPath: string): void {
		const moved = this.waiting.filter((task) => task.path === oldPath);
		for (const task of moved) task.path = newPath;
		if (moved.length) this.save();
	}

	stop(): void {
		this.isStopped = true;
		for (const timer of this.timers.values()) window.clearTimeout(timer);
		this.timers.clear();
	}

	private save(): void {
		this.app.saveLocalStorage(STORAGE_KEY, this.waiting.length ? this.waiting : null);
		this.onCount(this.waiting.length);
	}

	private remove(task: WaitingTask): void {
		this.waiting = this.waiting.filter((other) => other !== task);
		this.save();
	}

	private look(task: WaitingTask, failures: number): void {
		void this.step(task, failures).then((next) => {
			if (next === undefined || this.isStopped) return;
			const pause = Math.min(POLL_INTERVAL_MS * 2 ** next, LONGEST_PAUSE_MS);
			const timer = window.setTimeout(() => {
				this.timers.delete(task.requestId);
				this.look(task, next);
			}, pause);
			this.timers.set(task.requestId, timer);
		});
	}

	/** One start or one look. Returns how many failures came in a row, or undefined when it is over. */
	private async step(task: WaitingTask, failures: number): Promise<number | undefined> {
		try {
			if (!task.jobId) {
				// Not known to have started, and its line was deleted: the user no longer wants it.
				if (failures > 0 && !(await this.isStillWanted(task))) {
					this.remove(task);
					return undefined;
				}
				task.jobId = (await this.api.startTask(task.goal, task.requestId)).jobId;
				this.save();
				return 0;
			}
			const answer = await this.api.getTask(task.jobId);
			if (this.isStopped) return undefined;
			if (answer.status === "running") return 0;
			await this.deliver(task, toBlock(answer));
			this.remove(task);
			return undefined;
		} catch (error) {
			return this.handle(task, failures, error);
		}
	}

	private async handle(task: WaitingTask, failures: number, error: unknown): Promise<number | undefined> {
		const isRefusal = error instanceof AutomatioError && !error.isPassing;
		const message = error instanceof Error ? error.message : String(error);
		if (isRefusal && !task.jobId) {
			await this.erase(task);
			this.remove(task);
			this.onRefused(task.typed);
			new Notice(`The task did not start. ${message}`, 15_000);
			return undefined;
		}
		if (error instanceof AutomatioError && error.status === 404 && task.jobId) {
			const link = `[Open the task in Automatio](${taskUrl(task.jobId)})`;
			await this.deliver(task, `The result could not be read with this API key. ${link}`);
			this.remove(task);
			return undefined;
		}
		// Offline, busy, or a key that was changed: the task goes on, so keep looking.
		if (failures === 0) new Notice(`${message} Your task is kept, and Automatio is asked again.`, 10_000);
		return failures + 1;
	}

	private async isStillWanted(task: WaitingTask): Promise<boolean> {
		const file = this.app.vault.getFileByPath(task.path);
		return file !== null && (await readNote(this.app, file)).includes(tagOf(task));
	}

	private async erase(task: WaitingTask): Promise<void> {
		const file = this.app.vault.getFileByPath(task.path);
		if (!file) return;
		await replaceLineWith(this.app, file, tagOf(task), "");
		if (task.isNewNote && !(await readNote(this.app, file)).trim()) await this.app.fileManager.trashFile(file);
	}

	/** Never loses a paid result: when the line or the note is gone, it goes in a new note. */
	private async deliver(task: WaitingTask, block: string): Promise<void> {
		const file = this.app.vault.getFileByPath(task.path);
		if (file && (await replaceLineWith(this.app, file, tagOf(task), block))) {
			new Notice(`Automatio is done: the result is in "${file.basename}".`);
			return;
		}
		const note = await createNote(this.app, this.getFolder(), task.title, `${block}\n`);
		new Notice(`Automatio is done: the result is in the new note "${note.basename}".`);
	}
}
