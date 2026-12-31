// The rule for links opened outside the app, shared by the desktop main
// process and a browser tab.
import { describe, expect, it } from "vitest";
import { isOpenableExternalUrl } from "../../../../shared/externalUrl";

describe("isOpenableExternalUrl", () => {
	it("accepts https URLs", () => {
		expect(isOpenableExternalUrl("https://github.com/x/y")).toBe(true);
		expect(isOpenableExternalUrl("https://example.test/a?b=c#d")).toBe(true);
	});

	it("refuses every other scheme, and https that is not at the start", () => {
		for (const url of [
			"http://example.test",
			"javascript:alert(1)",
			"file:///etc/passwd",
			"data:text/html,<script>1</script>",
			"HTTPS://example.test",
			" https://example.test",
			"//example.test",
			"example.test",
			"",
		]) {
			expect(isOpenableExternalUrl(url), url).toBe(false);
		}
	});
});
