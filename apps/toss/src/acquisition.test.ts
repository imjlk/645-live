import { expect, test } from "bun:test";
import { launchRoute, launchSource, rememberLaunch } from "./acquisition";
import { publicResultsQuery } from "./insights-route";

function open(path: string, scheme?: string) {
	return launchRoute(
		new URL(path, "https://645-live.apps.tossmini.com"),
		() => {
			if (!scheme) throw new Error("no native bridge");
			return scheme;
		},
	);
}

test("allowlisted app launch channels work for root native links and WebView URLs", () => {
	expect(
		open("/index.html", "intoss://645-live?referrer=benefit_tab").source,
	).toBe("benefit_tab");
	expect(open("/?referrer=search").source).toBe("search");
	expect(open("/saved?referrer=all_tab_reco_organic").source).toBe("all_tab");
	expect(
		open("/?referrer=external_share", "intoss://645-live/?entry=web_stores")
			.source,
	).toBe("web_stores");
	expect(open("/saved?entry=web_stores").source).toBe("unknown");
	expect(open("/?referrer=private-123456").source).toBe("unknown");
	expect(open("/?referrer=search&referrer=push").source).toBe("unknown");
	expect(open("/", "intoss://other/?entry=web_stores").source).toBe("unknown");
	expect(open("/", "https://645-live/?entry=web_stores").source).toBe(
		"unknown",
	);
});

test("only an unambiguous public draw link overrides a channel and opens share mode", () => {
	for (const source of [
		"share_saved",
		"share_public",
		"share_treatment",
		"share_control",
	]) {
		const { route, source: actual } = open(
			"/?referrer=external_share",
			`intoss://645-live/results?entry=${source}&round=1243`,
		);
		expect(actual).toBe(source);
		expect(publicResultsQuery(route.searchParams)).toEqual({
			round: 1243,
			entry: source,
		});
	}
	for (const query of [
		"round=0",
		"round=1e3",
		"round=3&round=4",
		"round=3&entry=share_saved",
		"round=3.0",
		"round=-3",
		"id=user23",
	]) {
		const { route, source } = open(`/results?entry=share_public&${query}`);
		expect(source).toBe("unknown");
		expect(publicResultsQuery(route.searchParams).entry).toBeUndefined();
	}
	expect(
		open("/results?entry=share_control&round=14&referrer=search").source,
	).toBe("share_control");
	expect(open("/saved?entry=share_control&round=14").source).toBe("unknown");
});

test("first touch cannot be replaced by later navigation", () => {
	expect(launchSource()).toBe("unknown");
	rememberLaunch("search");
	rememberLaunch("share_saved");
	expect(launchSource()).toBe("search");
});
