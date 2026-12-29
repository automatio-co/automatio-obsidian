import { type App, Modal, Setting, SuggestModal } from "obsidian";
import type { TaskSummary } from "./api";

interface PromptOptions {
	title: string;
	/** Shown above the field, for example what will be sent along. */
	note?: string;
	label: string;
	placeholder: string;
	button: string;
	value?: string;
	isLong?: boolean;
	/** Says what is wrong with the text, or returns undefined when it is fine. */
	check: (value: string) => string | undefined;
	onSubmit: (value: string) => void;
}

export class PromptModal extends Modal {
	constructor(
		app: App,
		private readonly options: PromptOptions,
	) {
		super(app);
	}

	onOpen(): void {
		const { options, contentEl } = this;
		let value = options.value ?? "";
		this.setTitle(options.title);
		if (options.note) contentEl.createEl("p", { text: options.note });

		const problem = createEl("p", { cls: "mod-warning automatio-problem" });
		const onType = (next: string) => {
			value = next;
			problem.setText("");
		};
		const submit = () => {
			const wrong = options.check(value);
			problem.setText(wrong ?? "");
			if (wrong) return;
			this.close();
			options.onSubmit(value.trim());
		};

		const field = new Setting(contentEl).setName(options.label).setClass("automatio-field");
		const onKey = (event: KeyboardEvent) => {
			// Return adds a line in a long text; with Ctrl or Cmd it sends, as in the other fields.
			const isSend = event.key === "Enter" && !event.isComposing && (!options.isLong || event.ctrlKey || event.metaKey);
			if (!isSend) return;
			event.preventDefault();
			submit();
		};
		if (options.isLong) {
			field.addTextArea((text) => {
				text.setPlaceholder(options.placeholder).setValue(value).onChange(onType);
				text.inputEl.rows = 5;
				text.inputEl.addEventListener("keydown", onKey);
			});
		} else {
			field.addText((text) => {
				text.setPlaceholder(options.placeholder).setValue(value).onChange(onType);
				text.inputEl.addEventListener("keydown", onKey);
			});
		}
		contentEl.append(problem);
		new Setting(contentEl).addButton((button) => button.setButtonText(options.button).setCta().onClick(submit));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

const STATUS: Record<TaskSummary["status"], string> = {
	running: "Running",
	awaiting_input: "Needs an answer",
	completed: "Completed",
	failed: "Failed",
	cancelled: "Stopped",
};

export class TaskPicker extends SuggestModal<TaskSummary> {
	constructor(
		app: App,
		private readonly tasks: TaskSummary[],
		private readonly onChoose: (task: TaskSummary) => void,
	) {
		super(app);
		this.setPlaceholder("Find a task");
		this.emptyStateText = "No tasks found";
	}

	getSuggestions(query: string): TaskSummary[] {
		const words = query.toLowerCase().split(/\s+/);
		return this.tasks.filter((task) => {
			const title = titleOf(task).toLowerCase();
			return words.every((word) => title.includes(word));
		});
	}

	renderSuggestion(task: TaskSummary, el: HTMLElement): void {
		el.createDiv({ text: titleOf(task) });
		const date = new Date(task.createdAt).toLocaleString();
		el.createEl("small", { text: `${STATUS[task.status] ?? task.status}, ${date}`, cls: "automatio-detail" });
	}

	onChooseSuggestion(task: TaskSummary): void {
		this.onChoose(task);
	}
}

export function titleOf(task: TaskSummary): string {
	return task.title?.trim() || "Untitled task";
}
