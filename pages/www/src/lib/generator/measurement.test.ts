import { expect, test } from "bun:test";
import { entryExposure, generatorMeasurement } from "./measurement";

function recorder() {
	const events: { name: string; fields: Record<string, string | number> }[] =
		[];
	const send = (name: string, fields: Record<string, string | number>) => {
		events.push({ name, fields });
	};
	return {
		events,
		send,
		tracker: generatorMeasurement(send),
		names: () => events.map((e) => e.name),
	};
}
test("a fast click proves one exposure, even if a visibility timer fires later", () => {
	const r = recorder();
	const link = entryExposure(r.send, "news_article");
	link.click();
	link.view();
	link.click();
	expect(r.names()).toEqual([
		"generator_entry_viewed",
		"generator_entry_clicked",
		"generator_entry_clicked",
	]);
	expect(r.events.every((e) => e.fields.entry === "news_article")).toBe(true);
});
test("the opener and each result retain the original entry across in-app navigation", () => {
	const r = recorder();
	r.tracker.open("home_result");
	r.tracker.save(83101);
	const finish = r.tracker.begin();
	r.tracker.open("history_result");
	finish("created", [{ id: 83101 }]);
	finish("failed", []);
	r.tracker.save(83101);
	r.tracker.save(83101);
	r.tracker.save(83102);
	expect(r.names()).toEqual([
		"generator_opened",
		"generate_started",
		"generator_opened",
		"generate_complete",
		"generate_saved",
	]);
	expect(r.events[3].fields).toEqual({ ...r.events[1].fields, count: 1 });
	expect(r.events[4].fields).toEqual({ ...r.events[1].fields, recovered: 0 });
	expect(r.events[2].fields.entry).toBe("history_result");
	expect(r.events[4].fields).not.toHaveProperty("id");
});
test("lost response, retry, recovery and save share an attempt but never send a request ID", () => {
	const r = recorder();
	r.tracker.open("news_article");
	r.tracker.begin()("pending", [], "secret-request");
	r.tracker.open("home_result");
	r.tracker.begin("secret-request")("recovered", [{ id: 9 }]);
	r.tracker.save(9);
	expect(r.names()).toEqual([
		"generator_opened",
		"generate_started",
		"generate_unconfirmed",
		"generator_opened",
		"generate_retry",
		"generate_recovered",
		"generate_saved",
	]);
	expect(r.events[4].fields).toEqual(r.events[1].fields);
	expect(r.events[6].fields).toEqual({ ...r.events[1].fields, recovered: 1 });
	expect(JSON.stringify(r.events)).not.toContain("secret");
});
test("unattributed recovery and failed or skipped actions do not inflate completions", () => {
	const r = recorder();
	r.tracker.open("history_result?private");
	r.tracker.begin()("failed", []);
	r.tracker.open("news_article");
	r.tracker.begin("restored")("skipped", []);
	expect(r.events[0].fields.entry).toBe("other");
	expect(r.events.at(-1)?.fields.entry).toBe("other");
	expect(r.names()).not.toContain("generate_complete");
	expect(JSON.stringify(r.events)).not.toContain("private");
	const broken = generatorMeasurement(() => {
		throw Error("blocked");
	});
	expect(() => broken.begin()("created", [{ id: 5 }])).not.toThrow();
});
