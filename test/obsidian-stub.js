// The few parts of Obsidian the task keeper touches, in memory.
export const notices = [];
export class Notice { constructor(text) { notices.push(text); } hide() {} }
export class MarkdownView {}
export class TFile {}
export const normalizePath = (path) => path.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const stringifyYaml = (value) => Object.entries(value).map(([key, text]) => `${key}: ${text}\n`).join("");
export function makeApp(storage = {}) {
	const files = new Map();
	const fileAt = (path) => (files.has(path) ? { path, basename: path.split("/").at(-1).replace(/\.md$/, "") } : null);
	return {
		files,
		storage,
		loadLocalStorage: (key) => JSON.parse(storage[key] ?? "null"),
		saveLocalStorage: (key, value) => { storage[key] = JSON.stringify(value); },
		workspace: { getLeavesOfType: () => [], getActiveFile: () => null },
		fileManager: { trashFile: async (file) => { files.delete(file.path); }, getNewFileParent: () => ({ path: "/" }) },
		vault: {
			getFileByPath: fileAt,
			getAbstractFileByPath: fileAt,
			getFolderByPath: () => ({}),
			read: async (file) => files.get(file.path),
			create: async (path, content) => { files.set(path, content); return fileAt(path); },
			process: async (file, change) => { files.set(file.path, change(files.get(file.path))); },
		},
	};
}
