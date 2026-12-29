// Drives the plugin inside the real Obsidian app, with a local stand-in for the Automatio API.
//   node test/real-app.mjs <path to the obsidian binary> [folder for screenshots]
// Needs a built main.js. Uses a vault and a profile in a temporary folder and removes both.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startFake } from "./fake-automatio.mjs";

const [binary, shots] = process.argv.slice(2);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const folder = mkdtempSync(join(tmpdir(), "obsidian-real-"));
const vault = join(folder, "Research");
const profile = join(folder, "profile");
const plugin = join(vault, ".obsidian/plugins/automatio");
const PORT = 9777;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fake = await startFake();
mkdirSync(plugin, { recursive: true });
mkdirSync(profile, { recursive: true });
for (const file of ["manifest.json", "styles.css"]) cpSync(join(root, file), join(plugin, file));
writeFileSync(join(plugin, "main.js"), readFileSync(join(root, "main.js"), "utf8").replace('"https://automatio.ai"', JSON.stringify(fake.origin)));
writeFileSync(join(vault, ".obsidian/community-plugins.json"), '["automatio"]');
writeFileSync(join(vault, "Stargazing.md"), "Our first clear evening in the garden is on Saturday.\n\nMercury, Venus, Mars, Jupiter, Saturn\n");
writeFileSync(join(profile, "obsidian.json"), JSON.stringify({ vaults: { test: { path: vault, ts: Date.now(), open: true } } }));

const app = spawn(binary, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--ozone-platform=headless", "--no-sandbox", "--disable-gpu"], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: folder, XDG_CONFIG_HOME: profile } });
let log = "";
app.stdout.on("data", (chunk) => (log += chunk));
app.stderr.on("data", (chunk) => (log += chunk));
const cleanUp = () => {
  try { process.kill(-app.pid, "SIGKILL"); } catch { /* gone already */ }
};
process.on("exit", cleanUp);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));

let failed = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` : ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};

try {
  let page;
  for (let i = 0; i < 90 && !page; i++) {
    await wait(1000);
    page = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((list) => list.find((t) => t.type === "page" && t.url.startsWith("app://"))).catch(() => undefined);
  }
  if (!page) throw new Error(`Obsidian did not open.\n${log.slice(-1500)}`);
  const connect = async (target) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => socket.addEventListener("open", resolve));
    let id = 0;
    const open = new Map();
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      open.get(message.id)?.(message);
    });
    return (method, params = {}) => new Promise((resolve) => { open.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  };
  const send = await connect(page);
  const run = async (code) => {
    const { result } = await send("Runtime.evaluate", { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "failed");
    return result.result.value;
  };
  const until = async (code, seconds = 40) => {
    for (let i = 0; i < seconds * 4; i++) {
      const value = await run(`return ${code}`).catch(() => false);
      if (value) return value;
      await wait(250);
    }
    return false;
  };
  const shoot = async (name) => {
    if (!shots) return;
    await wait(400);
    const { result } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(result.data, "base64"));
  };
  const command = (name) => run(`app.commands.executeCommandById("automatio:${name}")`);
  const type = (text) => send("Input.insertText", { text });
  const press = (label) => run(`[...document.querySelectorAll(".modal button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  const escape = async () => {
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  };
  const notices = () => run(`return [...document.querySelectorAll(".notice")].map((n) => n.textContent)`);
  const clearNotices = () => run(`document.querySelectorAll(".notice").forEach((n) => n.click())`);
  const note = (path) => run(`const f = app.vault.getFileByPath(${JSON.stringify(path)}); return f && app.vault.read(f)`);

  await until(`!!window.app?.workspace?.layoutReady`, 90);
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  // Obsidian asks about a vault that already has plugins. This one is the test's own.
  await until(`[...document.querySelectorAll(".modal button")].some((b) => /^Trust/.test(b.textContent))`, 20);
  await run(`[...document.querySelectorAll(".modal button")].find((b) => /^Trust/.test(b.textContent))?.click()`);
  await wait(1500);
  await run(`app.setting.close(); document.querySelectorAll(".modal-close-button").forEach((b) => b.click())`);
  check("nothing else is open", await until(`!document.querySelector(".modal")`, 5), await run(`return document.querySelector(".modal")?.textContent.slice(0, 300)`));
  check("the plugin loads", await until(`!!app.plugins.plugins.automatio`), log.slice(-500));
  console.log(`     ${await run(`return navigator.userAgent.match(/obsidian\\/\\S+/i)?.[0]`)}, commands: ${await run(`return Object.keys(app.commands.commands).filter((c) => c.startsWith("automatio:")).length`)}`);

  await run(`await app.workspace.getLeaf().openFile(app.vault.getFileByPath("Stargazing.md")); app.workspace.activeEditor.editor.setCursor(2, 0)`);
  await command("research-into-note");
  check("without a key it says so and opens nothing", (await notices()).some((n) => /Add your API key/.test(n)) && !(await run(`return !!document.querySelector(".modal")`)), await notices());
  await clearNotices();

  // The key goes in through the settings screen, as a person does it.
  await run(`app.setting.open(); app.setting.openTabById("automatio")`);
  check("the settings screen shows all three settings", await until(`[...app.setting.modalEl.querySelectorAll(".setting-item-name")].filter((n) => ["API key", "Test the key", "Folder for new notes"].includes(n.textContent)).length === 3`), await run(`return app.setting.modalEl.textContent.slice(0, 900)`));
  await run(`app.secretStorage.setSecret("automatio", "aut_FAKE"); const p = app.plugins.plugins.automatio; p.settings.apiKeySecret = "automatio"; await p.saveData(p.settings); app.setting.activeTab.update?.()`);
  await run(`[...app.setting.modalEl.querySelectorAll(".setting-item")].find((n) => n.querySelector(".setting-item-name")?.textContent === "Test the key").click()`);
  check("the key test answers", await until(`[document, app.setting.modalEl.ownerDocument].some((d) => [...d.querySelectorAll(".notice")].some((n) => /The key works/.test(n.textContent)))`, 10), await notices());
  check("data.json holds the name of the secret, not the key", !/aut_/.test(readFileSync(join(plugin, "data.json"), "utf8")), "key in data.json");
  console.log(`     the answer shows in the settings window: ${await run(`return !!app.setting.modalEl.ownerDocument.querySelector(".notice")`)}`);
  await run(`app.setting.close()`);
  await clearNotices();

  // Research into the open note.
  const pretty = "Five planets are visible without a telescope: Mercury, Venus, Mars, Jupiter and Saturn ([NASA](https://science.nasa.gov/skywatching/planetary-alignments-and-planet-parades/)).\n\nA planet should stand at least a few degrees above the horizon, and 10 degrees or higher is best ([NASA](https://science.nasa.gov/skywatching/planetary-alignments-and-planet-parades/)).\n\n## Sources\n\n- [Planetary alignments and planet parades, NASA](https://science.nasa.gov/skywatching/planetary-alignments-and-planet-parades/)";
  fake.state.result = pretty;
  fake.state.looksUntilDone = 3;
  await command("research-into-note");
  await until(`!!document.querySelector(".modal textarea")`);
  await run(`document.querySelector(".modal textarea").focus()`);
  await press("Research");
  check("an empty question is not sent", /Write something first/.test(await run(`return document.querySelector(".modal").textContent`)), "");
  await type("Which planets can I see without a telescope?");
  await shoot("desktop-1-research");
  await press("Research");
  check("the note says that the task is running", await until(`/Automatio is working on this: Which planets/.test(app.workspace.activeEditor.editor.getValue())`, 5), await note("Stargazing.md"));
  await shoot("desktop-2-working");
  check("the status bar counts it", await until(`[...document.querySelectorAll(".status-bar-item")].some((n) => n.textContent === "Automatio: 1 task")`, 5), "");
  await run(`app.workspace.activeEditor.editor.replaceRange("Look for: ", { line: 2, ch: 0 }); await app.fileManager.renameFile(app.vault.getFileByPath("Stargazing.md"), "Night sky.md")`);
  check("the result takes its place, after a rename", await until(`/## Sources/.test(app.workspace.activeEditor.editor.getValue())`), await notices());
  await wait(2500);
  const text = await note("Night sky.md");
  check("the rest of the note is untouched and the tag is gone", text.startsWith("Our first clear evening in the garden is on Saturday.\n\nLook for: Mercury, Venus, Mars, Jupiter, Saturn\n\nFive planets") && !text.includes("%%automatio"), text);
  check("one task was started, with the instructions", fake.state.calls.filter((c) => c.path === "/api/v1/agent").length === 1 && /Research this on the web/.test(fake.state.calls.find((c) => c.path === "/api/v1/agent").body.goal), "");
  await shoot("desktop-3-result");
  await clearNotices();

  // The selected text.
  delete fake.state.result;
  check("without a selection the command is not offered", (await run(`return app.commands.commands["automatio:run-task-with-selection"].checkCallback(true)`)) === false, "");
  await run(`const e = app.workspace.activeEditor.editor; e.setSelection({ line: 2, ch: 10 }, { line: 2, ch: e.getLine(2).length })`);
  await command("run-task-with-selection");
  await until(`!!document.querySelector(".modal textarea")`);
  await run(`document.querySelector(".modal textarea").focus()`);
  await type("Make a table with the color and the best time to look for each");
  await shoot("desktop-4-selection");
  await press("Run task");
  await until(`/Done: Make a table with the color and the best time to look for each/.test(app.workspace.activeEditor.editor.getValue())`);
  check("the selected text goes along and the answer comes back", /Done: Make a table[\s\S]*The text:\n\nMercury, Venus/.test(await run(`return app.workspace.activeEditor.editor.getValue()`)), fake.state.calls.at(-1));
  await clearNotices();

  // A connection lost right after the start, in a new note.
  fake.state.script.push({ drop: true, did: true });
  const before = fake.state.tasks.size;
  await command("research-into-new-note");
  await until(`!!document.querySelector(".modal textarea")`);
  await run(`document.querySelector(".modal textarea").focus()`);
  await type("What is a: \"planet parade\"?");
  await press("Research");
  await until(`/Done: What is a/.test(app.workspace.activeEditor?.editor?.getValue() ?? "")`);
  check("a lost connection starts no second task, and the new note gets the result", fake.state.tasks.size === before + 1 && (await run(`return app.workspace.getActiveFile().path`)) === "What is a planet parade.md", await run(`return app.workspace.getActiveFile().path`));
  await clearNotices();

  // Out of credits: the note made for the task goes away, the text stays.
  fake.state.script.push({ status: 402, body: { error: "Out of credits", remedy: { action: "Buy credits." } } });
  await command("research-into-new-note");
  await until(`!!document.querySelector(".modal textarea")`);
  await run(`document.querySelector(".modal textarea").focus()`);
  await type("Costly question");
  await press("Research");
  check("a refusal is said in the API's words", await until(`[...document.querySelectorAll(".notice")].some((n) => /did not start\\. Out of credits\\. Buy credits\\./.test(n.textContent))`, 10), await notices());
  check("and leaves no empty note", await until(`!app.vault.getFileByPath("Costly question.md")`, 5), "");
  await command("research-into-new-note");
  await until(`!!document.querySelector(".modal textarea")`);
  check("and the question is still in the field", (await run(`return document.querySelector(".modal textarea").value`)) === "Costly question", "");
  await escape();
  check("and Escape closes it", await until(`!document.querySelector(".modal")`, 5), "");
  await clearNotices();

  // A page.
  await command("read-page");
  await until(`!!document.querySelector(".modal input")`);
  await run(`document.querySelector(".modal input").focus()`);
  await type("example.com/article");
  await press("Read page");
  await until(`app.workspace.getActiveFile()?.path === "Example.md"`, 10);
  check("a page becomes a note with its source", (await note("Example.md")) === "---\nsource: https://example.com/article\ntitle: Example\n---\n\n# Example\n\nText.\n", await note("Example.md"));
  await clearNotices();

  // Obsidian is closed while a task works: the result comes after the next start.
  fake.state.looksUntilDone = 6;
  await run(`await app.workspace.getLeaf().openFile(app.vault.getFileByPath("Night sky.md"))`);
  await command("research-into-note");
  await until(`!!document.querySelector(".modal textarea")`);
  await run(`document.querySelector(".modal textarea").focus()`);
  await run(`document.querySelector(".modal textarea").select()`);
  await type("Slow one");
  await press("Research");
  await wait(3000);
  await run(`await app.plugins.disablePlugin("automatio"); await app.plugins.enablePlugin("automatio")`);
  check("a task goes on after the plugin is loaded again", await until(`app.vault.read(app.vault.getFileByPath("Night sky.md")).then((t) => /Done: Slow one/.test(t))`, 60), await note("Night sky.md"));

  // An earlier task, in reading view.
  await clearNotices();
  await command("insert-result");
  check("earlier tasks are listed", await until(`document.querySelector(".suggestion-item")?.textContent.includes("Slow one")`, 10), await notices());
  await run(`document.querySelector(".suggestion-item").click()`);
  check("and the chosen result is inserted", await until(`app.workspace.activeEditor.editor.getValue().split("Slow one").length === 3`, 10), await run(`return app.workspace.activeEditor.editor.getValue()`));

  // The same on a phone screen. This is Obsidian's own mobile mode, not a phone.
  await run(`await app.workspace.getLeaf().openFile(app.vault.getFileByPath("Night sky.md"))`);
  await clearNotices();
  await run(`app.emulateMobile(true)`);
  await wait(6000);
  await until(`!!window.app?.workspace?.layoutReady && !!app.plugins.plugins.automatio`, 60);
  await send("Emulation.setDeviceMetricsOverride", { width: 450, height: 800, deviceScaleFactor: 2, mobile: true });
  check("Obsidian's mobile mode loads the plugin with its commands", await run(`return document.body.classList.contains("is-mobile") && Object.keys(app.commands.commands).filter((c) => c.startsWith("automatio:")).length === 5`), "");
  fake.state.result = pretty;
  await command("research-into-new-note");
  check("the dialog opens there", await until(`!!document.querySelector(".modal textarea")`, 10), "");
  await run(`document.querySelector(".modal textarea").focus()`);
  await run(`document.querySelector(".modal textarea").select()`);
  await type("Which planets can I see without a telescope?");
  await clearNotices();
  await shoot("mobile-1-research");
  await press("Research");
  check("and the result arrives", await until(`/Five planets/.test(app.workspace.activeEditor?.editor?.getValue() ?? "")`), await notices());
  await clearNotices();
  await shoot("mobile-2-result");
} catch (error) {
  failed++;
  console.log("FAIL", error);
} finally {
  cleanUp();
  await fake.close();
  await wait(500);
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
