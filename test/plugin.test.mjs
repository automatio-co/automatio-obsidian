import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";
import { startFake } from "./fake-automatio.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(join(tmpdir(), "automatio-obsidian-test-"));
after(() => rmSync(out, { recursive: true, force: true }));
// The pauses between two looks are 4 seconds and more; here they pass a hundred times faster.
globalThis.window = { setTimeout: (run, ms) => setTimeout(run, ms / 100), clearTimeout };
esbuild.buildSync({
	stdin: { contents: 'export * from "../src/api"; export * from "../src/tasks"; export * from "../src/notes"; export * from "obsidian";', resolveDir: here },
	alias: { obsidian: join(here, "obsidian-stub.js") },
	bundle: true,
	format: "esm",
	outfile: join(out, "plugin.mjs"),
});
const { AutomatioApi, TaskKeeper, insertBelow, makeApp, makeInactive, notices, placeholderOf, toPageNote } = await import(pathToFileURL(join(out, "plugin.mjs")));

let fake;
let keepers;
beforeEach(async () => { fake = await startFake(); keepers = []; notices.length = 0; });
afterEach(async () => { for (const keeper of keepers) keeper.stop(); await fake.close(); });

const makeApi = (key = "aut_FAKE") =>
	new AutomatioApi(async ({ url, ...init }) => {
		const response = await fetch(url.replace("https://automatio.ai", fake.origin), init);
		return { status: response.status, text: await response.text() };
	}, () => key);

function setUp({ app = makeApp(), key } = {}) {
	const refused = [];
	const keeper = new TaskKeeper(app, makeApi(key), () => "", () => {}, (typed) => refused.push(typed));
	keepers.push(keeper);
	return { app, keeper, refused };
}

let count = 0;
function addTask({ app, keeper }, extra = {}) {
	const task = { requestId: `request-${++count}`, goal: "Compare", typed: "Compare", title: "Compare", path: "Note.md", ...extra };
	app.files.set(task.path, extra.isNewNote ? `${placeholderOf(task)}\n` : `Before\n\n${placeholderOf(task)}\n\nAfter`);
	keeper.add(task);
	return task;
}

async function until(isTrue) {
	for (let i = 0; i < 500; i++) {
		if (isTrue()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.fail("nothing happened in 5 seconds");
}
const DONE = "Before\n\nDone: Compare\n\nAfter";
const starts = () => fake.state.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/agent");

test("a slow task is asked for again until its result takes the place of the line", async () => {
	fake.state.looksUntilDone = 8;
	const own = setUp();
	addTask(own);
	await until(() => own.app.files.get("Note.md") === DONE);
	assert.equal(starts().length, 1);
	assert.equal(fake.state.calls.length, 9);
});

test("a remark before the text stays out of the note", async () => {
	fake.state.result = "I have the facts. Here is the text:\n\n=== TEXT ===\n\nDone: Compare\n";
	const own = setUp();
	addTask(own);
	await until(() => own.app.files.get("Note.md") === DONE);
});

test("a start whose answer is lost is sent again with the same id: one task", async () => {
	fake.state.script.push({ drop: true, did: true });
	const own = setUp();
	addTask(own);
	await until(() => own.app.files.get("Note.md") === DONE);
	assert.equal(starts().length, 2);
	assert.equal(new Set(starts().map((call) => call.body.idempotencyKey)).size, 1);
	assert.equal(fake.state.tasks.size, 1);
});

test("a 429 and a 503 at the start are waited out, with one task in the end", async () => {
	fake.state.script.push({ status: 429, body: { error: "Too many requests." } }, { status: 503, body: "<html>Bad gateway</html>" });
	const own = setUp();
	addTask(own);
	await until(() => own.app.files.get("Note.md") === DONE);
	assert.equal(fake.state.tasks.size, 1);
	assert.match(notices[0], /Too many requests\./);
	assert.ok(!notices.join().includes("<html>"));
});

test("a refused start (401) says why, gives the text back and leaves the note as it was", async () => {
	const own = setUp({ key: "aut_FAKE_wrong" });
	addTask(own, { typed: "What I typed" });
	await until(() => notices.length > 0);
	assert.match(notices[0], /did not start.*API key not found or revoked/);
	assert.deepEqual(own.refused, ["What I typed"]);
	assert.equal(own.app.files.get("Note.md"), "Before\n\n\n\nAfter");
	assert.equal(starts().length, 1);
});

test("without credits (402) the empty note made for the task goes away", async () => {
	fake.state.script.push({ status: 402, body: { error: "Out of credits.", remedy: { action: "Buy credits." } } });
	const own = setUp();
	addTask(own, { path: "New.md", isNewNote: true });
	await until(() => notices.length > 0 && !own.app.files.has("New.md"));
	assert.match(notices[0], /Out of credits\. Buy credits\./);
	assert.equal(fake.state.tasks.size, 0);
});

test("a key that stops working while the task runs does not lose the task", async () => {
	fake.state.looksUntilDone = 1;
	const own = setUp();
	fake.state.script.push({ status: 202, body: { jobId: "job-1" } }, { status: 401, body: { error: "Revoked." } });
	fake.state.tasks.set("job-1", { key: "x", jobId: "job-1", looks: 0, goal: "Compare" });
	addTask(own);
	await until(() => own.app.files.get("Note.md") === DONE);
});

test("a task that works while Obsidian is closed arrives after the next start", async () => {
	fake.state.looksUntilDone = 3;
	const first = setUp();
	addTask(first);
	await until(() => fake.state.tasks.size === 1 && fake.state.calls.length >= 2);
	first.keeper.stop();
	const second = setUp({ app: first.app });
	second.keeper.resume();
	await until(() => first.app.files.get("Note.md") === DONE);
	assert.equal(starts().length, 1);
	assert.equal(JSON.parse(Object.values(first.app.storage)[0]), null);
});

test("a result whose line was deleted goes in a new note, and a moved note is found", async () => {
	fake.state.looksUntilDone = 3;
	const own = setUp();
	addTask(own);
	await until(() => fake.state.calls.length >= 2);
	own.app.files.set("Note.md", "Before");
	await until(() => own.app.files.get("Compare.md") === "Done: Compare\n");
	assert.equal(own.app.files.get("Note.md"), "Before");

	addTask(own, { path: "Old.md" });
	own.app.files.set("Moved.md", own.app.files.get("Old.md"));
	own.app.files.delete("Old.md");
	own.keeper.rename("Old.md", "Moved.md");
	await until(() => own.app.files.get("Moved.md") === DONE);
});

test("a page is read into a note, and code in it cannot run", async () => {
	const page = await makeApi().readPage("https://example.com/article");
	assert.equal(toPageNote(page, "https://example.com/article"), "---\nsource: https://example.com/article\ntitle: Example\n---\n\n# Example\n\nText.\n");
	assert.equal(makeInactive("```dataviewjs\nx\n```\n`$= y` <% z %>"), "```js\nx\n```\n` $= y` < % z %>");
	assert.ok(!toPageNote({ title: "<% x %>", content: "" }, "https://example.com").includes("<%"));
});

test("the line gets empty lines around it", () => {
	const insert = (text, line) => {
		const lines = text.split("\n");
		insertBelow({
			getLine: (at) => lines[at], setCursor: () => {},
			replaceRange: (block, { line: at }) => { lines[at] += block; },
		}, line, "X");
		return lines.join("\n");
	};
	assert.equal(insert("a\nb", 0), "a\n\nX\n\nb");
	assert.equal(insert("a\n\nb", 1), "a\n\nX\n\nb");
	assert.equal(insert("a\n", 1), "a\n\nX\n");
	assert.equal(insert("a\n\n", 2), "a\n\nX\n");
	assert.equal(insert("", 0), "X\n");
});
