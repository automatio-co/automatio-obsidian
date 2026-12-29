import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
	globalIgnores(["node_modules", "main.js", "test", "*.mjs"]),
	...obsidianmd.configs.recommended,
	{ languageOptions: { parserOptions: { projectService: true } } },
	{
		files: ["src/**/*.ts"],
		rules: {
			"obsidianmd/ui/sentence-case": ["warn", { brands: ["Automatio", "Obsidian", "Markdown"], acronyms: ["API", "AI", "URL"] }],
		},
	},
]);
