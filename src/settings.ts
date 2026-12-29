import { type App, Notice, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { KEYS_URL } from "./api";
import type AutomatioPlugin from "./main";

export interface AutomatioSettings {
	/** The name of the key in Obsidian's secret storage, never the key itself. */
	apiKeySecret: string;
	/** Where new notes go. Empty: where Obsidian puts new notes. */
	folder: string;
}

export const DEFAULT_SETTINGS: AutomatioSettings = { apiKeySecret: "", folder: "" };

export class AutomatioSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: AutomatioPlugin,
	) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem<keyof AutomatioSettings>[] {
		return [
			{
				name: "API key",
				desc: createFragment((desc) => {
					desc.appendText("Make a key on the ");
					desc.createEl("a", { text: "Automatio integrations page", href: KEYS_URL });
					desc.appendText(
						", with agent runs ticked for tasks and data tools ticked for reading pages. Obsidian keeps it in its secret storage on this device, so add it on each device you use.",
					);
				}),
				control: { type: "secret", key: "apiKeySecret" },
			},
			{
				name: "Test the key",
				desc: "Asks Automatio whether the key works. This uses no credits.",
				action: () => void this.testKey(),
			},
			{
				name: "Folder for new notes",
				desc: "Where pages you read and answers to your questions go. Leave it empty to use Obsidian's own location for new notes.",
				control: { type: "folder", key: "folder", placeholder: "Default location" },
			},
		];
	}

	private async testKey(): Promise<void> {
		try {
			await this.plugin.api.getKeyInfo();
			new Notice("The key works.");
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error), 10_000);
		}
	}
}
