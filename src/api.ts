export const BASE_URL = "https://automatio.ai";
export const KEYS_URL = `${BASE_URL}/integrations?tab=api-keys`;

const REQUEST_TIMEOUT_MS = 60_000;

export type TaskStatus = "running" | "awaiting_input" | "completed" | "failed" | "cancelled";

export interface Task {
	jobId: string;
	status: TaskStatus;
	result?: string | null;
	/** Set when the API keeps the result back, for example because the task read private mail. */
	resultWithheld?: string;
}

export interface TaskSummary {
	jobId: string;
	title?: string | null;
	status: TaskStatus;
	createdAt: string;
}

export interface WebPage {
	url: string;
	title?: string;
	content: string;
}

export interface KeyInfo {
	capabilities?: { tools?: { access?: string; granted?: string[] }; agent?: unknown };
}

/** A call the API refused, or that got no answer (`status` is then undefined). */
export class AutomatioError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = "AutomatioError";
	}

	/** True when the same call can work a moment later. */
	get isPassing(): boolean {
		return this.status === undefined || this.status === 429 || this.status >= 500;
	}
}

/** Sends one request. In Obsidian this is `requestUrl`, which works on phones as well. */
export type Send = (request: {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string;
}) => Promise<{ status: number; text: string }>;

interface ErrorBody {
	error?: unknown;
	remedy?: { action?: unknown };
}

function toError(status: number, body: ErrorBody | undefined): AutomatioError {
	const unsaid =
		status >= 500
			? `Automatio could not do this right now (status ${status}). Try again in a minute.`
			: `Automatio answered with status ${status}.`;
	const said = typeof body?.error === "string" ? body.error : unsaid;
	const action = body?.remedy?.action;
	return new AutomatioError(typeof action === "string" ? `${said.replace(/[.!]?$/, ".")} ${action}` : said, status);
}

function parse(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(
			() => reject(new AutomatioError("Automatio took too long to answer. Try again.")),
			REQUEST_TIMEOUT_MS,
		);
		work.then(resolve, () =>
			reject(new AutomatioError("Could not reach Automatio. Check your internet connection.")),
		).finally(() => window.clearTimeout(timer));
	});
}

export class AutomatioApi {
	constructor(
		private readonly send: Send,
		private readonly getKey: () => string | null,
	) {}

	private async call<T>(path: string, body?: object): Promise<T> {
		const key = this.getKey()?.trim();
		if (!key) {
			throw new AutomatioError("Add your API key in the Automatio settings first.", 401);
		}
		const { status, text } = await withTimeout(
			this.send({
				url: `${BASE_URL}${path}`,
				method: body ? "POST" : "GET",
				headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
				...(body ? { body: JSON.stringify(body) } : {}),
			}),
		);
		const answer = parse(text);
		if (status < 200 || status >= 300) throw toError(status, answer as ErrorBody | undefined);
		if (!answer || typeof answer !== "object") {
			throw new AutomatioError("Automatio sent an answer that could not be read. Try again.", 502);
		}
		return answer as T;
	}

	/** Costs nothing: the call that tests a key. */
	getKeyInfo(): Promise<KeyInfo> {
		return this.call("/api/v1/me");
	}

	/** The same `requestId` again returns the task that was started the first time, never a second one. */
	startTask(goal: string, requestId: string): Promise<Task> {
		return this.call("/api/v1/agent", { goal, idempotencyKey: requestId });
	}

	getTask(jobId: string): Promise<Task> {
		return this.call(`/api/v1/agent/${encodeURIComponent(jobId)}`);
	}

	async listTasks(): Promise<TaskSummary[]> {
		return (await this.call<{ jobs: TaskSummary[] }>("/api/v1/agent/jobs?limit=50")).jobs;
	}

	async readPage(url: string): Promise<WebPage> {
		const answer = await this.call<{ data?: WebPage; error?: string }>("/api/v1/tools/web_read_url", { url });
		if (!answer.data) throw new AutomatioError(answer.error ?? "Automatio returned no page.", 502);
		return answer.data;
	}
}

export function taskUrl(jobId: string): string {
	return `${BASE_URL}/chat/${encodeURIComponent(jobId)}`;
}

/** A full web address from what the user typed, or undefined when it is not one. */
export function toWebAddress(text: string): string | undefined {
	const typed = text.trim();
	if (!typed || /\s/.test(typed)) return undefined;
	try {
		const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
		const isWeb = url.protocol === "https:" || url.protocol === "http:";
		return isWeb && url.hostname.includes(".") ? url.href : undefined;
	} catch {
		return undefined;
	}
}
