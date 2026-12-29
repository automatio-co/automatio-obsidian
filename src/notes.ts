import { type App, type Editor, MarkdownView, normalizePath, stringifyYaml, type TFile } from "obsidian";

const LONGEST_NAME = 100;

/** A file name that every system Obsidian runs on accepts, and that a link can point to. */
export function toFileName(title: string): string {
	const name = title
		.replace(/[\\/:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+/, "")
		.slice(0, LONGEST_NAME)
		.replace(/[. ]+$/, "");
	return name || "Untitled";
}

/**
 * Text from the web must not run: Dataview and Templater execute code they find in notes,
 * when the user has switched that on. This leaves such code readable, and inactive.
 */
export function makeInactive(markdown: string): string {
	return markdown
		.replace(/^([ \t>]*(?:`{3,}|~{3,})[ \t]*)dataviewjs\b/gim, "$1js")
		.replace(/`\$=/g, "` $=")
		.replace(/<%/g, "< %");
}

export async function createNote(app: App, folder: string, title: string, content: string): Promise<TFile> {
	const name = toFileName(title);
	const parent = folder
		? normalizePath(folder)
		: app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? "", `${name}.md`).path;
	if (!app.vault.getFolderByPath(parent)) await app.vault.createFolder(parent);
	for (let count = 0; ; count++) {
		const path = normalizePath(`${parent}/${name}${count ? ` ${count}` : ""}.md`);
		if (!app.vault.getAbstractFileByPath(path)) return app.vault.create(path, content);
	}
}

export function toPageNote(page: { title?: string; content: string }, url: string): string {
	const properties = stringifyYaml({ source: url, ...(page.title ? { title: makeInactive(page.title) } : {}) });
	return `---\n${properties}---\n\n${makeInactive(page.content.trim())}\n`;
}

/** Puts `block` below `line` as a paragraph of its own, with empty lines around it. */
export function insertBelow(editor: Editor, line: number, block: string): void {
	const text = editor.getLine(line);
	const isBelowText = line > 0 && editor.getLine(line - 1).trim() !== "";
	const lead = text.trim() ? "\n\n" : isBelowText ? "\n" : "";
	editor.replaceRange(`${lead}${block}\n`, { line, ch: text.length });
	const lines = `${lead}${block}`.split("\n").length;
	editor.setCursor({ line: line + lines, ch: 0 });
}

/**
 * Replaces the whole line that holds `tag`. In a note that is open for editing this goes
 * through the editor, so the cursor and undo keep working. False when the line is gone.
 */
export async function replaceLineWith(app: App, file: TFile, tag: string, block: string): Promise<boolean> {
	for (const leaf of app.workspace.getLeavesOfType("markdown")) {
		const view = leaf.view;
		if (!(view instanceof MarkdownView) || view.file?.path !== file.path || view.getMode() !== "source") continue;
		const { editor } = view;
		for (let line = 0; line < editor.lineCount(); line++) {
			const text = editor.getLine(line);
			if (!text.includes(tag)) continue;
			editor.replaceRange(block, { line, ch: 0 }, { line, ch: text.length });
			return true;
		}
		return false;
	}
	let found = false;
	await app.vault.process(file, (content) =>
		content
			.split("\n")
			.map((line) => {
				if (found || !line.includes(tag)) return line;
				found = true;
				return block;
			})
			.join("\n"),
	);
	return found;
}

/** The text of a note, with what was typed a moment ago when it is open. */
export async function readNote(app: App, file: TFile): Promise<string> {
	for (const leaf of app.workspace.getLeavesOfType("markdown")) {
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) return leaf.view.editor.getValue();
	}
	return app.vault.read(file);
}
