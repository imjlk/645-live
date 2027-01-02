import { expect, mock } from "bun:test";
import {
	EMPTY_OPTIONS,
	resultFingerprint,
	type SavedCombination,
} from "@645/lotto-core";
import * as React from "react";
import { createActionTelemetryScope } from "../../apps/toss/src/action-telemetry";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
mock.module(
	Bun.resolveSync("react", `${import.meta.dir}/../../apps/toss`),
	() => React,
);
mock.module(
	Bun.resolveSync(
		"react",
		Bun.resolveSync(
			"react-test-renderer/package.json",
			import.meta.dir,
		).replace(/\/package.json$/, ""),
	),
	() => React,
);
const { act, create } = await import("react-test-renderer");

const host = (name: string) => (props: Record<string, unknown>) =>
	React.createElement(name, props, props.children as React.ReactNode);
mock.module("../../apps/toss/src/web/primitives", () => ({
	View: "view",
	Text: "text",
	ScrollView: "scroll",
	Pressable: "pressable",
	RefreshControl: "refresh",
	ActivityIndicator: "spinner",
	Alert: {},
	StyleSheet: { create: (styles: unknown) => styles },
	useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
mock.module("../../apps/toss/src/web/safe-area", () => ({
	useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
const shareLinks: string[] = [];
const shareMessages: string[] = [];
mock.module("@apps-in-toss/web-framework", () => ({
	getTossShareLink: async (link: string) => {
		shareLinks.push(link);
		return "https://example.invalid/shared";
	},
	share: async ({ message }: { message: string }) => {
		shareMessages.push(message);
	},
}));
let visible = true;
let focused = true;
let currentTab = "live";
let savedTarget: { round?: number; entry?: "notification" | "home" } = {};
const jumps: unknown[] = [];
const stack = [{ name: "/", params: {} as object }];
const nativeStack = {
	getState: () => ({ type: "stack", index: stack.length - 1, routes: stack }),
	push(name: string, params: object) {
		stack.push({ name, params });
		visible = false;
	},
};
mock.module("../../apps/toss/src/web/navigation", () => ({
	useIsFocused: () => focused,
	useNavigation: () => ({
		getState: () => ({ index: 0, routes: [{ name: currentTab }] }),
		jumpTo(name: string, params: typeof savedTarget) {
			currentTab = name;
			savedTarget = params;
			jumps.push([name, params]);
		},
		setParams(params: typeof savedTarget) {
			savedTarget = params;
		},
		getParent: () => nativeStack,
	}),
}));
mock.module("../../apps/toss/src/web/viewport", () => ({
	IOScrollView: "scroll",
	ImpressionArea: "impression",
	useVisibility: () => visible,
	useBackEvent: () => ({ addEventListener() {}, removeEventListener() {} }),
	useParams: () => stack.find((r) => r.name === "/results")?.params ?? {},
	useNavigation: () => ({
		replace: (name: string) => nativeStack.push(name, {}),
		navigate: (name: string, params: object) => nativeStack.push(name, params),
		push: (name: string, params: object) => nativeStack.push(name, params),
	}),
}));
mock.module("../../apps/toss/src/web/accessibility", () => ({
	HideAccessibilityProvider: host("accessible"),
	HideAccessibilityView: "hiddenView",
}));
mock.module("../../apps/toss/src/web/controls", () => ({
	TDSProvider: host("tds"),
	ConfirmDialog: host("dialog"),
	Button: "button",
	IconButton: "iconButton",
	Switch: "switch",
	BottomSheet: { Root: host("sheet"), Header: "heading", CTA: "cta" },
	SegmentedControl: { Root: "segmented", Item: "item" },
	Tab: Object.assign(host("tabs"), { Item: "item" }),
}));
mock.module("../../apps/toss/src/api", () => ({
	LOCAL_PREVIEW: false,
	API_BASE: "https://navigation.invalid",
}));
const productEvents: string[] = [];
mock.module("../../apps/toss/src/telemetry", () => ({
	trackProduct: (event: string) => productEvents.push(event),
	adTelemetry: { track() {} },
}));
mock.module("../../apps/toss/src/purchase-entry-telemetry", () => ({
	createPurchaseEntryTelemetry: () => ({
		infoViewed() {},
		ctaViewed() {},
		clicked() {},
	}),
}));
const journeys: Array<{ source: string; names: string[] }> = [];
mock.module("../../apps/toss/src/journey-telemetry", () => ({
	createJourneyFlow: (source: string) => {
		const entry = {
			source,
			names: [] as string[],
			track(name: string) {
				if (!entry.names.includes(name)) entry.names.push(name);
			},
		};
		journeys.push(entry);
		return entry;
	},
}));
const reviewSources: string[] = [];
mock.module("../../apps/toss/src/review-bridge", () => ({
	requestAppReview: async (options: {
		source: string;
		canShow: () => boolean;
	}) => {
		if (options.canShow()) reviewSources.push(options.source);
		return true;
	},
}));
mock.module("../../apps/toss/src/ad-telemetry", () => ({
	adPolicyLabel: () => "",
}));
mock.module("../../apps/toss/src/theme", () => ({
	useTheme: () => ({
		text: "black",
		muted: "gray",
		blue: "blue",
		line: "gray",
	}),
}));
let back: (() => void) | null = null;
const presentOverlay = (close: () => void) => {
	back = close;
	return () => {
		back = null;
	};
};
mock.module("../../apps/toss/src/TabShell", () => ({
	TabShellContext: React.createContext(null),
	useOverlayStack: () => ({ overlay: null, presentOverlay }),
	useTabShell: () => ({ tabBarHeight: 60, presentOverlay, savedTarget }),
}));
const model = {
	notificationPrompt: false,
	adFree: { enabled: true, checked: true, owned: false, price: "11,990원" },
	foreground: true,
	adSkipBalance: null,
	adSkipChoice: () => ({
		adEnabled: true,
		balance: null,
		reason: "not_allowed",
		showTicket: false,
		ticketEnabled: false,
	}),
	continueFeatureWithTicket: async () => true,
	saved: [] as SavedCombination[],
	savedReady: true,
	markResultsViewed: async (_: number) => {},
	recent: [],
	results: {},
	reports: {},
	feed: null,
	context: null,
	current: null,
	adConfig: null,
	attendance: null,
	busy: null,
	error: null,
	actionError: null,
	featureUsed() {},
};
const actionTelemetry = createActionTelemetryScope(() => {});
mock.module("../../apps/toss/src/LottoProvider", () => ({
	useLottoContext: () => ({
		actionTelemetry,
		model,
		options: EMPTY_OPTIONS,
		setOptions() {},
		liveColumns: 5,
		setLiveColumns() {},
	}),
}));
for (const name of [
	"Balls",
	"Banner",
	"Celebration",
	"PrivacyNotice",
	"ReportHistory",
	"LocalTestPanel",
	"LocalResultPreview",
	"FeatureAccessPrompt",
	"ActivityPanel",
	"GenerationInsightPreview",
	"ShoppingRecommendation",
]) {
	mock.module(`../../apps/toss/src/${name}`, () => ({ [name]: host(name) }));
}
mock.module("../../apps/toss/src/AttendancePanel", () => ({
	AttendancePanel: (props: { afterAttendance?: React.ReactNode }) =>
		React.createElement("AttendancePanel", props, props.afterAttendance),
}));
mock.module("../../apps/toss/src/AdCtaImpression", () => ({
	AdCtaImpression: ({
		children,
	}: {
		children: (
			run: (action: (flow: undefined) => Promise<unknown>) => Promise<unknown>,
		) => React.ReactNode;
	}) => children((action) => action(undefined)),
}));
mock.module("../../apps/toss/src/LiveFeed", () => ({
	LiveFeed: (props: { resultPrompt?: React.ReactNode }) =>
		React.createElement("liveFeed", props, props.resultPrompt),
	GenerationRow: host("generationRow"),
	relativeTime: () => "",
}));
const row = (round: number) => ({
	round,
	totalGenerations: 0,
	rankCounts: null,
	comparedGenerations: 0,
	closesAt: 1,
	updatedAt: 1,
	draw: null,
	status: round === 1244 ? "open" : "unavailable",
});
globalThis.fetch = (async (input: string | URL | Request) => {
	const requested = Number(new URL(String(input)).searchParams.get("round"));
	return Response.json({
		rounds: requested ? [row(requested)] : [row(1244), row(1243), row(1242)],
		currentRound: 1244,
		nextBeforeRound: null,
		serverTime: 1,
	});
}) as typeof fetch;
const { LottoScreen } = await import("../../apps/toss/src/LottoScreen");
let root!: ReturnType<typeof create>;
await act(async () => {
	root = create(<LottoScreen tab="live" />);
});
const live = () => root.root.findByType("liveFeed");
const sheet = () => root.root.findAllByType("sheet")[0];
// Previous results now belong to the native stack. A hidden tab cannot push
// another detail, and returning from analysis retains the chosen round.
await act(async () => {
	live().props.onResults();
	live().props.onResults();
	root.update(<LottoScreen tab="live" />);
});
expect(stack).toHaveLength(2);
expect(stack[1]).toEqual({ name: "/results", params: {} });
expect(sheet().props.open).toBe(false);
expect(back).toBeNull();
// Include a deep-link initial round: it must not override a later manual choice.
stack[1].params = { round: 1243 };
visible = true;
const { GenerationResultsScreen } = await import(
	"../../apps/toss/src/GenerationResultsScreen"
);
let resultRoot!: ReturnType<typeof create>;
await act(async () => {
	resultRoot = create(<GenerationResultsScreen />);
});
const selected = () => {
	const label = resultRoot.root
		.findAllByType("button")
		.map((node) => node.props.children)
		.find((text) => typeof text === "string" && /^\d+회 선택/.test(text));
	return label ? Number(label.match(/^\d+/)[0]) : undefined;
};
const resultButton = (label: string) =>
	resultRoot.root
		.findAllByType("button")
		.find((node) => [node.props.children].flat().join("") === label);
expect(selected()).toBe(1243);
await act(async () => {
	resultButton("이전")?.props.onPress();
});
expect(selected()).toBe(1242);
const { GenerationResultsContent } = await import(
	"../../apps/toss/src/GenerationResultsContent"
);
await act(async () => {
	resultRoot.root
		.findByType(GenerationResultsContent)
		.props.onNumberPress(1242, 7);
	resultRoot.update(<GenerationResultsScreen />);
	resultRoot.root
		.findByType(GenerationResultsContent)
		.props.onNumberPress(1242, 7);
});
expect(stack.at(-1)).toEqual({
	name: "/numbers",
	params: { round: 1242, number: 7, source: "draw" },
});
await act(async () => {
	stack.pop();
	visible = true;
	resultRoot.update(<GenerationResultsScreen />);
});
expect(selected()).toBe(1242);
await act(async () => {
	resultButton("1242회 생성 통계 보기")?.props.onPress();
	resultButton("1242회 생성 통계 보기")?.props.onPress();
	resultRoot.update(<GenerationResultsScreen />);
});
expect(stack).toHaveLength(3);
expect(stack[2]).toEqual({ name: "/insights", params: { round: 1242 } });
await act(async () => {
	stack.pop();
	visible = true;
	resultRoot.update(<GenerationResultsScreen />);
});
expect(selected()).toBe(1242);
// A second visit to statistics is allowed after returning, without extra sheets.
await act(async () => {
	resultButton("1242회 생성 통계 보기")?.props.onPress();
});
expect(stack).toHaveLength(3);
await act(async () => {
	stack.pop();
	stack.pop();
	resultRoot.unmount();
	visible = true;
	root.update(<LottoScreen tab="live" />);
});
expect(sheet().props.open).toBe(false);
await act(async () => {
	live().props.onResults();
});
visible = true;
await act(async () => {
	resultRoot = create(<GenerationResultsScreen />);
});
expect(selected()).toBe(1243);
await act(async () => {
	resultRoot.unmount();
	stack.pop();
});
const lateExit = sheet().props.onExited;
await act(async () => {
	root.unmount();
	lateExit();
});
expect(stack).toHaveLength(1);
// A cold home opens shopping even before this session generates a number.
currentTab = "make";
visible = true;
await act(async () => {
	root = create(<LottoScreen tab="make" />);
});
expect(model.current).toBeNull();
expect(root.root.findByType("ShoppingRecommendation").props.placement).toBe(
	"generator",
);
Object.assign(model, {
	feed: {
		round: 1244,
		serverTime: 100,
		totalGenerations: 6,
		generations: [1, 2, 3, 4, 5, 6].map((id) => ({
			id,
			round: 1244,
			numbers: [7, 10, 25, 29, 30, 43],
			createdAt: id,
			displayName: "참여자",
		})),
	},
});
await act(async () => {
	root.update(<LottoScreen tab="make" />);
});
expect(root.root.findAllByType("generationRow")).toHaveLength(5);
await act(async () => {
	root.root.findAllByType("generationRow")[0].props.onNumberPress(1244, 7);
	root.root.findAllByType("generationRow")[0].props.onNumberPress(1244, 7);
});
expect(stack).toEqual([
	{ name: "/", params: {} },
	{ name: "/numbers", params: { round: 1244, number: 7, source: "generated" } },
]);
stack.pop();
visible = true;
Object.assign(model, {
	user: {},
	featureAdRequired: true,
	adConfig: { placements: [{ placement: "report", enabled: true }] },
});
await act(async () => {
	root.update(<LottoScreen tab="make" />);
});
await act(async () => {
	root.root.findAllByType("generationRow")[0].props.onNumberPress(1244, 7);
});
expect(stack).toHaveLength(1);
expect(root.root.findByType("FeatureAccessPrompt").props.request.feature).toBe(
	"report",
);
await act(async () => {
	root.root.findByType("FeatureAccessPrompt").props.onDone();
});
expect(stack).toHaveLength(1);
Object.assign(model, { featureAdRequired: false, adConfig: null });
const recent = {
	id: 4,
	round: 1244,
	numbers: [7, 10, 25, 29, 30, 43],
	createdAt: 1,
	displayName: "나",
};
Object.assign(model, { recent: [recent] });
await act(async () => {
	root.update(<LottoScreen tab="make" />);
});
const openRecent = () =>
	root.root
		.findByProps({ accessibilityLabel: "최근 만든 번호 1개 보기" })
		.props.onPress();
await act(async () => {
	openRecent();
});
await act(async () => {
	root.root.findAllByType("Balls").at(-1)?.props.onNumberPress(7);
});
expect(sheet().props.open).toBe(false);
expect(stack).toHaveLength(1);
await act(async () => {
	sheet().props.onExited();
	sheet().props.onExited();
});
expect(stack.at(-1)).toEqual({
	name: "/numbers",
	params: { round: 1244, number: 7, source: "draw" },
});
await act(async () => {
	stack.pop();
	visible = true;
	root.update(<LottoScreen tab="make" />);
	openRecent();
});
await act(async () => {
	root.root.findAllByType("Balls").at(-1)?.props.onNumberPress(7);
});
await act(async () => {
	back?.();
});
await act(async () => {
	sheet().props.onExited();
});
expect(stack).toHaveLength(1);
Object.assign(model, { recent: [] });
model.feed = null;
await act(async () => {
	root.unmount();
});
const renderedText = () =>
	root.root
		.findAllByType("text")
		.map((node) =>
			node.children
				.filter(
					(child) => typeof child === "string" || typeof child === "number",
				)
				.join(""),
		)
		.join("\n");
// Home and notification returns reuse saved, consume the target once and keep manual selection.
const { createSavedStore } = await import("../../apps/toss/src/saved-store");
const draw = {
	round: 1243,
	numbers: [1, 2, 3, 4, 5, 6] as [
		number,
		number,
		number,
		number,
		number,
		number,
	],
	bonus: 7,
	drawDate: "2026-09-26",
};
const savedItem = (id: number, round: number): SavedCombination => ({
	version: 1,
	id: String(id),
	generationId: id,
	round,
	numbers: [1, 2, 3, 4, 5, 6],
	savedAt: id,
});
let raw = JSON.stringify([
	savedItem(1, 1243),
	savedItem(2, 1243),
	savedItem(3, 1244),
]);
const savedStore = createSavedStore(
	{
		getItem: () => raw,
		setItem: (_: string, value: string) => {
			raw = value;
		},
	},
	"saved",
);
model.saved = await savedStore.read();
Object.assign(model, {
	results: { 1243: draw },
	context: { targetRound: 1244, latestDraw: draw, drawsAt: 1 },
	markResultsViewed: async (round: number) => {
		if (round === draw.round)
			model.saved = await savedStore.viewResults(
				model.saved.filter((i) => i.round === round).map((i) => i.id),
				resultFingerprint(draw),
			);
	},
});
currentTab = "make";
await act(async () => {
	root = create(<LottoScreen tab="make" />);
});
expect(renderedText()).toContain("보관한 ");
currentTab = "live";
await act(async () => root.update(<LottoScreen tab="live" />));
expect(
	root.root
		.findAllByType("button")
		.some((n) => n.props.children === "보관한 번호 결과 보기"),
).toBe(true);
currentTab = "make";
await act(async () => root.update(<LottoScreen tab="make" />));
const homeButtons = root.root.findAllByType("button");
expect(homeButtons[0].props.children).toBe("보관한 번호 결과 보기");
expect(
	homeButtons.filter((n) => n.props.children === "보관한 번호 결과 보기"),
).toHaveLength(1);
await act(async () => {
	root.root
		.findAllByType("button")
		.find((n) => n.props.children === "보관한 번호 결과 보기")
		?.props.onPress();
});
expect(jumps.at(-1)).toEqual(["saved", { round: 1243, entry: "home" }]);
expect(stack).toHaveLength(1);
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
expect(renderedText()).toContain("개 결과");
// Opening the saved screen is not reading the result until the summary is visible.
expect(
	model.saved.filter((i) => i.round === 1243).every((i) => !i.viewedResult),
).toBe(true);
expect(productEvents).not.toContain("saved_results_viewed");
await act(async () => {
	model.foreground = false;
	root.update(<LottoScreen tab="saved" />);
});
expect(root.root.findByType("impression").props.enabled).toBe(false);
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
	model.foreground = true;
	visible = false;
	root.update(<LottoScreen tab="saved" />);
});
expect(root.root.findByType("impression").props.enabled).toBe(false);
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
expect(
	model.saved.filter((i) => i.round === 1243).every((i) => !i.viewedResult),
).toBe(true);
expect(productEvents).not.toContain("saved_results_viewed");
await act(async () => {
	visible = true;
	focused = false;
	root.update(<LottoScreen tab="saved" />);
});
expect(root.root.findByType("impression").props.enabled).toBe(false);
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
expect(productEvents).not.toContain("saved_results_viewed");
expect(
	model.saved.filter((i) => i.round === 1243).every((i) => !i.viewedResult),
).toBe(true);
await act(async () => {
	focused = true;
	root.update(<LottoScreen tab="saved" />);
});
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
	root.root.findByType("impression").props.onImpressionStart();
});
expect(productEvents.filter((e) => e === "saved_results_viewed")).toHaveLength(
	1,
);
expect(
	model.saved
		.filter((i) => i.round === 1243)
		.every((i) => i.viewedResult === resultFingerprint(draw)),
).toBe(true);
expect(savedTarget.round).toBeUndefined();
expect(productEvents.filter((e) => e === "results_return_opened")).toHaveLength(
	1,
);
await act(async () => {
	root.root
		.findAllByType("button")
		.find((n) => [n.props.children].flat().join("") === "1244회")
		?.props.onPress();
});
await act(async () => {
	root.update(<LottoScreen tab="make" />);
});
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
expect(renderedText()).toContain("추첨 결과를 기다리고 있어요.");
Object.assign(model.context, {
	drawsAt: Date.UTC(2026, 9, 3, 11, 35),
	serverTime: Date.UTC(2026, 9, 3, 10),
});
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
expect(renderedText()).toContain("10월 3일 20:35 추첨 후");
expect(
	root.root
		.findAllByType("button")
		.some((n) => n.props.children === "1243회 새 결과 보기"),
).toBe(false);
savedTarget = { round: 1241, entry: "notification" };
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
expect(renderedText()).toContain(
	"1241회 번호가 이 기기에 보관되어 있지 않아요.",
);
expect(
	productEvents.filter((e) => e === "notification_result_opened"),
).toHaveLength(1);
await act(async () => {
	root.unmount();
});
// Even one selected-but-unseen result below the fold should have a shortcut.
raw = JSON.stringify([savedItem(7, 1243)]);
model.saved = await savedStore.read();
savedTarget = {};
await act(async () => {
	root = create(<LottoScreen tab="saved" />);
});
const unreadButtons = () =>
	root.root
		.findAllByType("button")
		.filter((n) => String(n.props.children).endsWith("회 새 결과 보기"));
expect(unreadButtons()).toHaveLength(1);
await act(async () => {
	root.root
		.findAllByType("button")
		.find((n) => n.props.children === "1243회 새 결과 보기")
		?.props.onPress();
});
expect(unreadButtons()).toHaveLength(0);
expect(renderedText()).toContain("1243회 · 보관한 1개 결과");
model.notificationPrompt = true;
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
expect(root.root.findByType("impression").props.enabled).toBe(false);
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
expect(model.saved[0].viewedResult).toBeUndefined();
model.notificationPrompt = false;
await act(async () => {
	root.unmount();
});
// A cold notification entry must not mark the default round before applying its target.
raw = JSON.stringify([savedItem(5, 1243), savedItem(6, 1242)]);
model.saved = await savedStore.read();
const olderDraw = { ...draw, round: 1242 };
Object.assign(model, {
	results: { 1243: draw, 1242: olderDraw },
	markResultsViewed: async (round: number) => {
		const target = round === 1242 ? olderDraw : draw;
		model.saved = await savedStore.viewResults(
			model.saved.filter((i) => i.round === round).map((i) => i.id),
			resultFingerprint(target),
		);
	},
});
savedTarget = { round: 1242, entry: "notification" };
await act(async () => {
	root = create(<LottoScreen tab="saved" />);
});
expect(model.saved.find((i) => i.round === 1242)?.viewedResult).toBeUndefined();
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
expect(model.saved.find((i) => i.round === 1242)?.viewedResult).toBe(
	resultFingerprint(olderDraw),
);
expect(model.saved.find((i) => i.round === 1243)?.viewedResult).toBeUndefined();
// An explicit tap changes the summary. Only visibility marks it read.
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
const nextResult = root.root
	.findAllByType("button")
	.find((n) => n.props.children === "1243회 새 결과 보기");
expect(nextResult).toBeDefined();
await act(async () => {
	nextResult?.props.onPress();
});
expect(renderedText()).toContain("1243회 · 보관한 1개 결과");
expect(model.saved.find((i) => i.round === 1243)?.viewedResult).toBeUndefined();
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
await act(async () => {
	root.update(<LottoScreen tab="saved" />);
});
expect(model.saved.find((i) => i.round === 1243)?.viewedResult).toBe(
	resultFingerprint(draw),
);
expect(unreadButtons()).toHaveLength(0);
await act(async () => {
	root.unmount();
});
// A freshly generated record renders adjacent keyed insight/comparison components.
// React must not reuse one component's identity for the other, even if the comparison is empty.
Object.assign(model, {
	current: {
		id: 6795,
		round: 1244,
		numbers: [14, 17, 20, 25, 35, 44],
		createdAt: 1,
		displayName: "local",
	},
});
currentTab = "make";
savedTarget = {};
const renderWarnings: string[] = [];
const originalError = console.error;
console.error = (...args: unknown[]) =>
	renderWarnings.push(args.map(String).join(" "));
try {
	await act(async () => {
		root = create(<LottoScreen tab="make" />);
	});
	await act(async () => {
		root.unmount();
	});
} finally {
	console.error = originalError;
}
expect(renderWarnings.filter((line) => line.includes("same key"))).toEqual([]);
// Saving from attendance must report storage errors inside the open sheet.
Object.assign(model, {
	save: async () => {
		Object.assign(model, {
			actionError: {
				area: "saved",
				message: "기기 저장 공간을 확인해 주세요.",
			},
		});
		return false;
	},
});
await act(async () => {
	root = create(<LottoScreen tab="make" />);
});
await act(async () => {
	root.root
		.findAllByType("pressable")
		.find((node) => node.props.accessibilityLabel === "오늘의 출석과 혜택 보기")
		?.props.onPress();
});
await act(async () => {
	await root.root
		.findByType("AttendancePanel")
		.findByType("button")
		.props.onPress();
});
expect(
	sheet()
		.findAllByProps({ accessibilityRole: "alert" })
		.some((node) => node.props.children === "기기 저장 공간을 확인해 주세요."),
).toBe(true);
Object.assign(model, { actionError: null });
await act(async () => root.unmount());

// Successful saves/results expose an optional review only after their UI settles.
Object.assign(model, {
	saved: [savedItem(20, 1244), savedItem(21, 1244)],
	foreground: true,
	busy: null,
	save: async (generation: { id: number; round: number }) => {
		model.saved = [...model.saved, savedItem(generation.id, generation.round)];
		return true;
	},
});
await act(async () => {
	root = create(<LottoScreen tab="make" />);
});
await act(async () => {
	root.root
		.findAllByType("button")
		.find((node) => node.props.children === "이 번호 보관하기")
		?.props.onPress();
});
expect(reviewSources).toEqual([]);
await act(async () => {
	await Bun.sleep(1600);
});
expect(reviewSources).toEqual(["save"]);
await act(async () => root.unmount());
model.saved = [savedItem(22, 1243)];
await act(async () => {
	root = create(<LottoScreen tab="saved" />);
});
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
focused = false;
await act(async () => root.update(<LottoScreen tab="saved" />));
await act(async () => {
	await Bun.sleep(1600);
});
expect(reviewSources).toEqual(["save"]);
await act(async () => root.unmount());
focused = true;
await act(async () => {
	root = create(<LottoScreen tab="saved" />);
});
await act(async () => {
	root.root.findByType("impression").props.onImpressionStart();
});
await act(async () => {
	await Bun.sleep(1600);
});
expect(reviewSources).toEqual(["save", "results"]);
await act(async () => root.unmount());
// The generator submits eligible check-in directly and preserves the restore choice.
Object.assign(model, {
	current: null,
	saved: [],
	savedReady: true,
	results: {},
	generationReady: true,
	generationAdRequired: false,
	attendance: {
		checkedIn: false,
		generatedToday: false,
		canCheckIn: false,
		requiredGenerations: 4,
		generatedCount: 2,
		promotions: [],
	},
});
currentTab = "make";
visible = true;
await act(async () => {
	root = create(<LottoScreen tab="make" />);
});
const button = (label: string) =>
	root.root.findAllByType("button").find((n) => n.props.children === label);
expect(renderedText()).toContain("오늘 4회 만들면 출석할 수 있어요. (2/4회)");
expect(renderedText()).not.toContain(
	"번호를 만들고 마음에 드는 조합을 보관하세요.",
);
expect(button("번호 만들기")?.props.style).toBe("fill");
expect(button("오늘 출석하기")).toBeUndefined();
const today = Math.floor((Date.now() + 32_400_000) / 86_400_000);
for (const [arm, label] of [
	["control", "번호 만들기"],
	["six_numbers", "내 번호 6개 만들기"],
] as const) {
	Object.assign(model.attendance, {
		day: today,
		engagementStudy: { firstGenerationCopy: arm },
	});
	await act(async () => root.update(<LottoScreen tab="make" />));
	expect(button(label)?.props.disabled).toBe(false);
}
Object.assign(model, { generationAdRequired: true });
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("내 번호 6개 만들기")).toBeUndefined();
expect(button("광고 보고 계속 만들기")).toBeDefined();
Object.assign(model, { generationAdRequired: false });
Object.assign(model, { current: recent });
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("새 번호 만들기")?.props.style).toBe("fill");
expect(button("이 번호 보관하기")?.props.style).toBe("weak");
Object.assign(model.attendance, {
	canCheckIn: true,
	generatedCount: 4,
	generatedToday: true,
});
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("오늘 출석하기")?.props.style).toBe("fill");
expect(button("새 번호 만들기")?.props.style).toBe("weak");
expect(button("새 번호 만들기")?.props.disabled).toBe(false);
let checkIns = 0;
Object.assign(model, { checkIn: () => ++checkIns });
for (const [canRestore, restoreAfterGeneration, day, expected] of [
	[true, false, today, 0],
	[false, true, today, 0],
	[false, false, today - 1, 0],
	[false, false, today, 1],
] as const) {
	Object.assign(model.attendance, { canRestore, restoreAfterGeneration, day });
	await act(async () => root.update(<LottoScreen tab="make" />));
	await act(async () => {
		button("오늘 출석하기")?.props.onPress();
	});
	expect(sheet().props.open).toBe(true);
	expect(checkIns).toBe(expected);
	await act(async () => {
		back?.();
	});
	await act(async () => {
		sheet().props.onExited();
	});
}
Object.assign(model.attendance, { checkedIn: true, streak: 1 });
model.savedReady = false;
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("새 번호 만들기")?.props.style).toBe("fill");
expect(button("이 번호 보관하기")?.props.disabled).toBe(true);
model.savedReady = true;
await act(async () => root.update(<LottoScreen tab="make" />));
let actions = root.root.findAllByType("button");
expect(actions[0].props.children).toBe("이 번호 보관하기");
expect(button("이 번호 보관하기")?.props.style).toBe("fill");
expect(button("새 번호 만들기")?.props.style).toBe("weak");
expect(
	actions.filter((n) => n.props.children === "이 번호 보관하기"),
).toHaveLength(1);
model.saved = [savedItem(999, 1244)];
await act(async () => root.update(<LottoScreen tab="make" />));
actions = root.root.findAllByType("button");
expect(actions[0].props.children).toBe("새 번호 만들기");
expect(button("새 번호 만들기")?.props.style).toBe("fill");
expect(button("이 번호 보관하기")?.props.style).toBe("weak");
model.saved = [savedItem(recent.id, recent.round)];
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("이 번호 보관하기")).toBeUndefined();
Object.assign(model, {
	context: {
		targetRound: recent.round,
		drawsAt: Date.UTC(2026, 10, 21, 11),
		latestDraw: null,
	},
});
await act(async () => root.update(<LottoScreen tab="make" />));
expect(renderedText()).toContain(
	"✓ 보관 완료 · 11월 21일 추첨 후 보관함에서 확인",
);
const openSaved = root.root
	.findAllByType("pressable")
	.find((n) => n.props.accessibilityLabel?.endsWith("보관함 열기"));
expect(openSaved).toBeDefined();
await act(async () => openSaved?.props.onPress());
expect(jumps.at(-1)).toEqual(["saved", { round: recent.round, entry: "home" }]);
expect(productEvents).toContain("saved_confirmation_opened");
currentTab = "make";
savedTarget = {};
Object.assign(model.context, { targetRound: recent.round + 1 });
await act(async () => root.update(<LottoScreen tab="make" />));
expect(renderedText()).toContain("✓ 보관함에 저장했어요");
expect(button("광고 제거 알아보기")).toBeUndefined();
const generated: unknown[][] = [];
Object.assign(model, {
	adConfig: { placements: [], followUpMetrics: true },
	generate: async (...args: unknown[]) => {
		generated.push(args);
		return true;
	},
});
const openCheckedIn = async () => {
	await act(async () => {
		root.root
			.findAllByType("pressable")
			.find(
				(node) => node.props.accessibilityLabel === "오늘의 출석과 혜택 보기",
			)
			?.props.onPress();
	});
	expect(sheet().props.open).toBe(true);
};
await openCheckedIn();
expect(renderedText()).toContain("오늘 출석 완료");
Object.assign(model, { generationCooling: true });
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("한 조합 더 만들기")?.props.disabled).toBe(true);
await act(async () => button("한 조합 더 만들기")?.props.onPress());
expect(generated).toHaveLength(0);
Object.assign(model, { generationCooling: false });
await act(async () => root.update(<LottoScreen tab="make" />));
await act(async () => button("한 조합 더 만들기")?.props.onPress());
expect(sheet().props.open).toBe(false);
const freeFlow = journeys.find((j) => j.source === "attendance_free");
expect(freeFlow?.names).toEqual([
	"after_attendance_viewed",
	"after_attendance_clicked",
]);
expect(generated).toEqual([
	[EMPTY_OPTIONS, false, undefined, undefined, false, freeFlow],
]);
await act(async () => sheet().props.onExited());
Object.assign(model, { generationAdRequired: true });
await act(async () => root.update(<LottoScreen tab="make" />));
await openCheckedIn();
expect(button("한 조합 더 만들기")).toBeUndefined();
await act(async () => button("번호 만들기로 돌아가기")?.props.onPress());
expect(sheet().props.open).toBe(false);
expect(generated).toHaveLength(1);
await act(async () => sheet().props.onExited());
expect(button("광고 보고 계속 만들기")).toBeDefined();
let pendingChecks = 0;
Object.assign(model, {
	pendingGeneration: {
		until: Date.now() + 120000,
		checking: false,
		offline: false,
	},
	checkPendingGeneration: () => {
		pendingChecks++;
	},
});
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("이전 광고 처리 중")?.props.disabled).toBe(true);
await act(async () => button("광고 상태 다시 확인")?.props.onPress());
expect(pendingChecks).toBe(1);
expect(generated).toHaveLength(1);
Object.assign(model, { pendingGeneration: null });
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("광고 상태 다시 확인")).toBeUndefined();
const backFlow = journeys.find((j) => j.source === "attendance_return");
expect(backFlow?.names).toEqual([
	"after_attendance_viewed",
	"after_attendance_clicked",
]);
await act(async () => button("광고 보고 계속 만들기")?.props.onPress());
expect(generated.at(-1)?.[5]).toBe(backFlow);
await act(async () => button("광고 보고 계속 만들기")?.props.onPress());
expect(generated.at(-1)?.[5]).toBeUndefined();
const originalChoice = model.adSkipChoice;
Object.assign(model, {
	adSkipChoice: () => ({
		...originalChoice(),
		balance: 2,
		showTicket: true,
		ticketEnabled: true,
	}),
});
await act(async () => root.update(<LottoScreen tab="make" />));
await openCheckedIn();
const beforeChoice = generated.length;
await act(async () =>
	button("광고 또는 스킵권 선택하러 가기")?.props.onPress(),
);
expect(generated).toHaveLength(beforeChoice);
await act(async () => sheet().props.onExited());
await act(async () =>
	button("광고 스킵권 1장으로 만들기 · 보유 2장")?.props.onPress(),
);
expect(generated.at(-1)?.[4]).toBe(true);
expect(generated.at(-1)?.[5]).toBe(
	journeys.find((j) => j.source === "attendance_choice"),
);
expect(journeys.find((j) => j.source === "attendance_choice")?.names).toEqual([
	"after_attendance_viewed",
	"after_attendance_clicked",
]);
await openCheckedIn();
await act(async () =>
	button("광고 또는 스킵권 선택하러 가기")?.props.onPress(),
);
await act(async () => sheet().props.onExited());
model.foreground = false;
await act(async () => root.update(<LottoScreen tab="make" />));
model.foreground = true;
await act(async () => root.update(<LottoScreen tab="make" />));
await act(async () => button("광고 보고 계속 만들기")?.props.onPress());
expect(generated.at(-1)?.[5]).toBeUndefined();
Object.assign(model, {
	pendingGeneration: {
		until: Date.now() + 60000,
		checking: false,
		offline: false,
	},
});
await act(async () => root.update(<LottoScreen tab="make" />));
await openCheckedIn();
expect(button("광고 또는 스킵권 선택하러 가기")).toBeUndefined();
const beforeReturn = generated.length;
await act(async () => button("이전 광고 상태 확인하러 가기")?.props.onPress());
expect(sheet().props.open).toBe(false);
expect(generated).toHaveLength(beforeReturn);
await act(async () => sheet().props.onExited());
Object.assign(model, { adSkipChoice: originalChoice, pendingGeneration: null });
await act(async () => root.update(<LottoScreen tab="make" />));
expect(renderedText()).toContain("11,990원");
const link = button("광고 제거 알아보기");
expect(link).toBeDefined();
await act(async () => {
	link?.props.onPress();
	link?.props.onPress();
});
expect(stack.at(-1)).toMatchObject({
	name: "/ad-free",
	params: { purchaseEntry: "generator_ad" },
});
stack.pop();
expect(stack.at(-1)?.name).not.toBe("/ad-free");
visible = true;
model.adFree.owned = true;
await act(async () => root.update(<LottoScreen tab="make" />));
expect(button("광고 제거 알아보기")).toBeUndefined();
model.adFree.owned = false;
Object.assign(model, { generationAdRequired: false });
await act(async () => root.unmount());

{
	// The initial split changes emphasis, without changing generation policy or requiring consent.
	const { createUxTrial, uxAssignment, UX_ROLLOUT } = await import(
		"../../apps/toss/src/ux-experiment"
	);
	const signals: string[] = [];
	const trial = (
		key:
			| "first_save"
			| "return_ad"
			| "unread_first"
			| "summary_first"
			| "next_round"
			| "result_share",
	) => {
		const plan = {
			...UX_ROLLOUT,
			mode: "split" as const,
			shipped: [],
			active: [key],
		};
		const id = Array.from({ length: 100 }, (_, i) => `ui-${i}`).find(
			(candidate) => uxAssignment(candidate, null, plan).enabled(key),
		);
		if (!id) throw Error("No treatment fixture");
		return createUxTrial(
			uxAssignment(id, null, plan),
			{
				read: async () => null,
				write: async () => {},
				clear: async () => {},
			},
			(event, source) => signals.push(`${event}.${source}`),
		);
	};
	const first = trial("first_save");
	const buttonByText = (label: string) =>
		root.root.findAllByType("button").find((n) => n.props.children === label);
	currentTab = "make";
	savedTarget = {};
	// A returning user may generate before the asynchronous saved list arrives.
	const returning = trial("return_ad");
	Object.assign(model, {
		ux: returning,
		context: { targetRound: 1244, drawsAt: 1798300000000 },
		generationReady: true,
		returnAdEligible: true,
		foreground: true,
		savedReady: false,
	});
	await act(async () => {
		root = create(<LottoScreen tab="make" />);
	});
	await returning.flush();
	expect(signals).toEqual(["ux_exposed.eligible"]);
	returning.record("generated", 1244);
	Object.assign(model, { returnAdEligible: false, savedReady: true });
	await act(async () => root.update(<LottoScreen tab="make" />));
	await returning.flush();
	expect(signals).toEqual(["ux_exposed.eligible", "ux_outcome.generated"]);
	await act(async () => root.unmount());
	signals.length = 0;
	const generated = {
		id: 987,
		round: 1244,
		numbers: draw.numbers,
		createdAt: 1,
		displayName: "example",
	};
	Object.assign(model, {
		ux: first,
		attendance: null,
		context: { targetRound: 1244, drawsAt: 1798300000000 },
		generationReady: true,
		foreground: true,
		savedReady: true,
		saved: [savedItem(44, 1243)],
		current: generated,
		publishedGenerationId: generated.id,
	});
	await act(async () => {
		root = create(<LottoScreen tab="make" />);
	});
	expect(buttonByText("이 번호 보관하기")?.props.style).toBe("fill");
	expect(buttonByText("새 번호 만들기")?.props.style).toBe("weak");
	await first.flush();
	expect(signals).toEqual(["ux_exposed.eligible"]);
	await act(async () => {
		model.saved.push(savedItem(55, 1244));
		root.update(<LottoScreen tab="make" />);
	});
	expect(buttonByText("이 번호 보관하기")?.props.style).toBe("weak");
	expect(buttonByText("새 번호 만들기")?.props.style).toBe("fill");
	await act(async () => root.unmount());

	// Inline onboarding never opens the native sheet by itself or blocks a saved result.
	let agreed = 0,
		dismissed = 0;
	const all = { ...first, enabled: () => true };
	Object.assign(model, {
		ux: all,
		saved: [savedItem(987, 1244)],
		notificationPrompt: true,
		promptGenerationId: 987,
		notifications: async () => {
			agreed++;
			return true;
		},
		dismissNotificationPrompt: () => {
			dismissed++;
			Object.assign(model, { notificationPrompt: false });
		},
	});
	await act(async () => {
		root = create(<LottoScreen tab="make" />);
	});
	expect(renderedText()).toContain("보관 완료");
	expect(renderedText()).not.toContain("이번 주, 내 번호는?");
	expect(agreed).toBe(0);
	// A pending prompt for an older saved generation has only one host even
	// when the current generation is unsaved and its actions are stacked.
	await act(async () => {
		Object.assign(model, {
			current: { ...generated, id: 988 },
			publishedGenerationId: 988,
			generationAdRequired: true,
		});
		root.update(<LottoScreen tab="make" />);
	});
	expect(
		root.root
			.findAllByType("button")
			.filter((n) => n.props.children === "알림 받기"),
	).toHaveLength(1);
	await act(async () => {
		Object.assign(model, {
			current: generated,
			publishedGenerationId: 987,
			generationAdRequired: false,
		});
		root.update(<LottoScreen tab="make" />);
	});
	expect(buttonByText("나중에")).toBeDefined();
	await act(async () => {
		buttonByText("나중에")?.props.onPress();
		buttonByText("알림 받기")?.props.onPress();
		root.update(<LottoScreen tab="make" />);
	});
	expect(dismissed).toBe(1);
	expect(agreed).toBe(0);
	expect(model.saved).toHaveLength(1);
	await act(async () => {
		Object.assign(model, { notificationPrompt: true });
		root.update(<LottoScreen tab="make" />);
	});
	await act(async () => {
		const button = buttonByText("알림 받기");
		button?.props.onPress();
		button?.props.onPress();
	});
	expect(agreed).toBe(1);
	await act(async () => root.unmount());

	signals.length = 0;
	const unread = trial("unread_first");
	Object.assign(model, {
		ux: unread,
		saved: [savedItem(44, 1243)],
		current: null,
		results: { 1243: draw },
	});
	await act(async () => {
		root = create(<LottoScreen tab="make" />);
	});
	expect(root.root.findAllByType("button")[0]?.props.children).toBe(
		"보관한 번호 결과 보기",
	);
	await act(async () => buttonByText("보관한 번호 결과 보기")?.props.onPress());
	expect(currentTab).toBe("saved");
	const summaryTrial = trial("summary_first");
	Object.assign(model, { ux: summaryTrial });
	await act(async () => root.update(<LottoScreen tab="saved" />));
	await act(async () => root.update(<LottoScreen tab="saved" />));
	const order = root.root
		.findAll((n) => n.type === "impression" || n.type === "Banner")
		.map((n) => n.type);
	expect(order).toEqual(["impression", "Banner"]);
	expect(buttonByText("다음 회차 번호 만들러 가기")).toBeUndefined();
	const next = trial("next_round");
	Object.assign(model, { ux: next });
	await act(async () => root.update(<LottoScreen tab="saved" />));
	expect(buttonByText("다음 회차 번호 만들러 가기")).toBeUndefined();
	await act(async () =>
		root.root.findByType("impression").props.onImpressionStart(),
	);
	expect(buttonByText("다음 회차 번호 만들러 가기")).toBeDefined();
	await act(async () =>
		buttonByText("다음 회차 번호 만들러 가기")?.props.onPress(),
	);
	expect(currentTab).toBe("make");
	expect(model.current).toBeNull();
	await Promise.all([unread.flush(), summaryTrial.flush(), next.flush()]);
	expect(signals).toContain("ux_outcome.result_opened");
	expect(signals).toContain("ux_outcome.next_opened");
	await act(async () => root.unmount());
	// A public result never shares the recipient's or the sender's saved numbers.
	const sharing = trial("result_share");
	const arrivals: string[] = [];
	Object.assign(model, {
		ux: sharing,
		startShareVisit: (source: string) => arrivals.push(source),
	});
	globalThis.fetch = async () =>
		Response.json({
			rounds: [{ ...row(1243), draw }],
			currentRound: 1244,
			serverTime: 100,
			nextBeforeRound: null,
		});
	stack.push({
		name: "/results",
		params: { round: 1243, entry: "share_control" },
	});
	visible = true;
	await act(async () => {
		resultRoot = create(<GenerationResultsScreen />);
	});
	expect(arrivals).toEqual(["share_control"]);
	await act(async () => {
		const shareButton = resultButton("1243회 결과 공유하기");
		expect(shareButton).toBeDefined();
		shareButton?.props.onPress();
		shareButton?.props.onPress();
	});
	await sharing.flush();
	expect(shareLinks).toEqual([
		"intoss://645-live/results?round=1243&entry=share_treatment",
	]);
	expect(shareMessages).toEqual([
		"1243회 추첨 결과를 확인해 보세요.\nhttps://example.invalid/shared",
	]);
	expect(signals).toContain("ux_outcome.share_requested");
	await act(async () =>
		resultButton("이번 회차 번호 만들러 가기")?.props.onPress(),
	);
	expect(stack.at(-1)?.name).toBe("/");
	await act(async () => resultRoot.unmount());
	// The follow-up placement shares only a published public round after the first week.
	const cutoff = Date.parse("2027-01-03T06:00:00+09:00");
	visible = true;
	currentTab = "saved";
	Object.assign(model, {
		ux: null,
		context: { targetRound: 1244, latestDraw: draw, serverTime: cutoff - 1 },
	});
	await act(async () => {
		root = create(<LottoScreen tab="saved" />);
	});
	expect(buttonByText("1243회 공개 결과 공유하기")).toBeUndefined();
	Object.assign(model.context!, { serverTime: cutoff });
	await act(async () => root.update(<LottoScreen tab="saved" />));
	await act(async () => {
		const button = buttonByText("1243회 공개 결과 공유하기");
		expect(button).toBeDefined();
		button?.props.onPress();
		button?.props.onPress();
	});
	expect(shareLinks.slice(1)).toEqual([
		"intoss://645-live/results?round=1243&entry=share_saved",
	]);
	expect(shareMessages.slice(1)).toEqual([
		"1243회 추첨 결과를 확인해 보세요.\nhttps://example.invalid/shared",
	]);
	await act(async () => root.unmount());
	stack.push({ name: "/results", params: {} });
	visible = true;
	Object.assign(model, { user: null, saved: [], savedReady: false });
	await act(async () => {
		resultRoot = create(<GenerationResultsScreen direct />);
	});
	expect(resultButton("이번 회차 번호 만들러 가기")).toBeDefined();
	await act(async () => resultButton("1243회 결과 공유하기")?.props.onPress());
	expect(shareLinks.at(-1)).toBe(
		"intoss://645-live/results?round=1243&entry=share_public",
	);
	await act(async () =>
		resultButton("이번 회차 번호 만들러 가기")?.props.onPress(),
	);
	expect(stack.at(-1)?.name).toBe("/");
	await act(async () => resultRoot.unmount());
	console.log("native result pages preserve selection and tab returns");
}
