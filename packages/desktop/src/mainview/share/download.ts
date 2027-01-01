/** Hands `text` to the browser as a file, where the user keeps downloads. */
export function downloadJson(text: string, name: string): void {
	const link = document.createElement("a");
	link.href = URL.createObjectURL(
		new Blob([text], { type: "application/json" }),
	);
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
