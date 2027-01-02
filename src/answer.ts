/** An agent can begin with a remark about its work. The line separates that from the text for the note. */
export const MARKER_RULE =
	"Write a line that holds only === TEXT === directly before the text for the note. What stands above that line is not used.";
const MARKER = /^[ \t*`]*={3,}[ \t]*TEXT[ \t]*={3,}[ \t*`]*$/im;

/** The text without a remark before it. An answer without the line counts as a whole. */
export function textOnly(answer: string): string {
	const line = MARKER.exec(answer);
	if (!line) return answer.trim();
	return answer.slice(line.index + line[0].length).trim() || answer.slice(0, line.index).trim();
}
