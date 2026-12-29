import esbuild from "esbuild";

const production = process.argv[2] === "production";

const context = await esbuild.context({
	banner: { js: "/* Built from https://github.com/automatio-co/automatio-obsidian */" },
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian"],
	format: "cjs",
	target: "es2021",
	logLevel: "info",
	sourcemap: production ? false : "inline",
	outfile: "main.js",
});

if (production) {
	await context.rebuild();
	await context.dispose();
} else {
	await context.watch();
}
