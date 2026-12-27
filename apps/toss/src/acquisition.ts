import { publicResultsQuery } from "./insights-route";

// Only product channels from the documented Toss referrer list are reportable.
// Never send a URL, a free-form parameter, a store name or saved combinations.
function channel(value: string | null) {
	switch (value) {
		case "search":
		case "benefit_tab":
		case "store":
		case "miniapphome":
		case "all_tab":
		case "inbox":
		case "push":
		case "external_link":
		case "external_search":
		case "external_share":
		case "shortcut":
		case "test":
			return value;
		case "all_tab_recent":
		case "all_tab_recent_all":
		case "all_tab_reco_random":
		case "all_tab_reco_organic":
		case "all_tab_reco_inorganic":
			return "all_tab";
		default:
			return "unknown";
	}
}

function single(query: URLSearchParams, key: string) {
	const values = query.getAll(key);
	return values.length === 1 ? values[0] : null;
}

function acquisitionSource(route: URL) {
	const query = route.searchParams;
	const entry = single(query, "entry");
	if (route.pathname === "/results") {
		const share = publicResultsQuery(query);
		if (share.entry) return share.entry;
	}
	if ((!route.pathname || route.pathname === "/") && entry === "web_stores")
		return "web_stores";
	return channel(single(query, "referrer"));
}

// A root WebView can carry the deep link only in getSchemeUri, including
// app launches where the native scheme has no pathname at all.
export function launchRoute(location: URL, getScheme: () => string) {
	const url = new URL(location);
	if (url.pathname === "/index.html") url.pathname = "/";
	let scheme: URL | undefined;
	try {
		const candidate = new URL(getScheme());
		if (candidate.protocol === "intoss:" && candidate.host === "645-live") {
			scheme = candidate;
		}
	} catch {
		// Browser preview or unavailable native bridge.
	}
	const route =
		scheme && url.pathname === "/" && scheme.pathname.length > 1 ? scheme : url;
	const alternate = route === scheme ? url : scheme;
	if (
		alternate &&
		((alternate.pathname || "/") === route.pathname ||
			alternate.pathname === "/")
	) {
		const keys = route.pathname === "/" ? ["referrer", "entry"] : ["referrer"];
		for (const key of keys) {
			const value = single(alternate.searchParams, key);
			if (value && !route.searchParams.has(key))
				route.searchParams.set(key, value);
		}
	}
	return { route, source: acquisitionSource(route) } as const;
}

type Source = ReturnType<typeof acquisitionSource>;
let initialSource: Source | undefined;
export function rememberLaunch(source: Source) {
	initialSource ??= source;
}
export function launchSource() {
	return initialSource ?? "unknown";
}
