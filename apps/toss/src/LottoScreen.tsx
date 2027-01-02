import {
	BALL_COLORS,
	compareDraw,
	describeCombination,
	EMPTY_OPTIONS,
	type Generation,
	type GenerationOptions,
	resultFingerprint,
	type SavedCombination,
} from "@645/lotto-core";
import { getTossShareLink, share } from "@apps-in-toss/web-framework";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ActionImpression } from "./ActionImpression";
import { AdCtaImpression } from "./AdCtaImpression";
import { AdFreeLink } from "./AdFreeLink";
import { AttendancePanel } from "./AttendancePanel";
import { hasAdFreeOffer, type PurchaseEntryPoint } from "./ad-free";
import { adSkipLabel } from "./ad-skip";
import { adPolicyLabel } from "./ad-telemetry";
import { LOCAL_PREVIEW } from "./api";
import { attendanceInstruction, attendanceReady } from "./attendance-progress";
import { Balls } from "./Balls";
import { Banner } from "./Banner";
import { Celebration } from "./Celebration";
import {
	FeatureAccessPrompt,
	type FeatureRequest,
} from "./FeatureAccessPrompt";
import { GenerationAdWaitNotice } from "./GenerationAdWaitNotice";
import { GenerationInsightPreview } from "./GenerationInsightPreview";
import { GeneratorAttendanceEntry } from "./GeneratorAttendanceEntry";
import { generationOptionsError } from "./generation-options";
import { InlineResultNotification } from "./InlineResultNotification";
import { JourneyImpression } from "./JourneyImpression";
import { createJourneyFlow } from "./journey-telemetry";
import { GenerationRow, LiveFeed, relativeTime } from "./LiveFeed";
import { LocalResultPreview } from "./LocalResultPreview";
import { LocalTestPanel } from "./LocalTestPanel";
import { useLottoContext } from "./LottoProvider";
import {
	type LottoTab,
	navigateToAdFree,
	navigateToGenerationResults,
	navigateToInsights,
	navigateToNumberStatistics,
	navigateToSavedRound,
	navigateToTab,
} from "./navigation";
import { PrivacyNotice } from "./PrivacyNotice";
import { PublicResultShare, publicSharingAvailable } from "./PublicResultShare";
import { ReportHistory } from "./ReportHistory";
import { savedDrawGuide, unreadSavedRounds } from "./result-return";
import { requestAppReview } from "./review-bridge";
import { REVIEW_SAVED_MILESTONE, type ReviewSource } from "./review-request";
import { SavedCombinationComparison } from "./SavedCombinationComparison";
import { ShoppingRecommendation } from "./ShoppingRecommendation";
import { SAVED_LIMIT } from "./saved-store";
import { useTabShell } from "./TabShell";
import { trackProduct } from "./telemetry";
import { useTheme } from "./theme";
import {
	RECENT_LIMIT,
	type SavedFilter,
	savedRounds,
	savedSummary,
} from "./ux-state";
import {
	HideAccessibilityProvider,
	HideAccessibilityView,
} from "./web/accessibility";
import {
	BottomSheet,
	Button,
	IconButton,
	SegmentedControl,
	Switch,
	Tab,
} from "./web/controls";
import { useIsFocused, useNavigation } from "./web/navigation";
import {
	ActivityIndicator,
	Alert,
	Pressable,
	RefreshControl,
	ScrollView,
	StyleSheet,
	Text,
	useWindowDimensions,
	View,
} from "./web/primitives";
import { useSafeAreaInsets } from "./web/safe-area";
import { ImpressionArea, IOScrollView, useVisibility } from "./web/viewport";

type Panel =
	| "custom"
	| "report"
	| "attendance"
	| "settings"
	| "privacy"
	| "support"
	| "localTest"
	| "resultPreview"
	| "recent"
	| null;
const PANEL_TITLES = {
	recent: "최근 만든 번호",
	custom: "내 취향대로 만들기",
	report: "내 조합 살펴보기",
	attendance: "매일 한 번, 출석",
	settings: "설정",
	privacy: "개인정보 처리방침",
	support: "문의하기",
	localTest: "로컬 테스트 도구",
	resultPreview: "당첨 결과 미리보기",
} as const;
const PANEL_PARENTS: Partial<Record<NonNullable<Panel>, NonNullable<Panel>>> = {
	privacy: "settings",
	support: "settings",
	localTest: "settings",
	resultPreview: "localTest",
};
const NUMBERS = Array.from({ length: 45 }, (_, i) => i + 1);
function dateLabel(at: number) {
	const d = new Date(at + 9 * 3600_000);
	return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

export function LottoScreen({ tab = "make" }: { tab?: LottoTab }) {
	return (
		<HideAccessibilityProvider>
			<LottoContent tab={tab} />
		</HideAccessibilityProvider>
	);
}

function LottoContent({ tab }: { tab: LottoTab }) {
	const {
		model,
		actionTelemetry,
		options,
		setOptions,
		liveColumns,
		setLiveColumns,
	} = useLottoContext();
	const navigation = useNavigation();
	const focused = useIsFocused();
	const visible = useVisibility() && focused;
	const navigateTab = (value: string) => {
		navigateToTab(navigation, tab, value, visible);
	};
	const attendancePending =
		!!model.attendance &&
		!model.attendance.checkedIn &&
		attendanceReady(model.attendance);
	const afterAttendancePending =
		!!model.attendance?.checkedIn &&
		!!model.current &&
		model.savedReady &&
		model.saved.length === 0;

	const generationLabel = model.current ? "새 번호 만들기" : "번호 만들기";
	const generationTicket = model.adSkipChoice("generation_continue");
	const pendingAd = model.generationAdRequired ? model.pendingGeneration : null;
	const generationPreparing = !model.generationReady && !model.error;
	const generationDisabled =
		!!model.busy ||
		!!pendingAd ||
		model.generationCooling ||
		!model.user ||
		!model.generationReady ||
		(model.generationAdRequired && !generationTicket.adEnabled);
	const copyArm =
		!model.current &&
		!model.generationAdRequired &&
		model.generationReady &&
		!model.attendance?.generatedToday &&
		model.attendance?.day === Math.floor((Date.now() + 32_400_000) / 86_400_000)
			? model.attendance.engagementStudy?.firstGenerationCopy
			: null;
	const copyKey = copyArm
		? `${model.user?.id}:${model.attendance?.day}:${copyArm}`
		: "";
	const copyFlow = useMemo(
		() => (copyKey ? createJourneyFlow("generator") : null),
		[copyKey],
	);
	const generatorViewed = useRef(false);
	useEffect(() => {
		if (
			tab !== "make" ||
			!visible ||
			!model.foreground ||
			generatorViewed.current
		)
			return;
		generatorViewed.current = true;
		trackProduct("generator_viewed", "generator");
	}, [tab, visible, model.foreground]);
	const viewingPreviousRound =
		!!model.current &&
		!!model.context &&
		model.current.round !== model.context.targetRound;
	const theme = useTheme();
	const insets = useSafeAreaInsets();
	const { width, fontScale } = useWindowDimensions();
	const { ux, uxCadence } = model;
	const targetRound = model.context?.targetRound;
	const hasTargetSave = model.saved.some((item) => item.round === targetRound);
	const eligibleHome = model.savedReady && !!targetRound && !hasTargetSave;
	const canEmphasizeSave =
		eligibleHome &&
		model.current?.round === targetRound &&
		model.current?.id === model.publishedGenerationId;
	const emphasizeSave = canEmphasizeSave && ux?.enabled("first_save");
	const firstSavePending = !!(afterAttendancePending || emphasizeSave);
	const generationPrimary =
		!attendancePending &&
		!firstSavePending &&
		!(model.notificationPrompt && ux?.enabled("inline_notification"));
	const compactHome =
		model.savedReady && !!targetRound && ux?.enabled("compact_home");
	const pairedActions =
		compactHome &&
		!!model.current &&
		!model.saved.some((item) => item.generationId === model.current?.id) &&
		!model.generationAdRequired &&
		width >= 360 &&
		fontScale <= 1.15;
	const unreadFirst =
		!ux?.active?.includes("unread_first") || ux.enabled("unread_first");
	const inline = ux?.enabled("inline_notification");
	const { tabBarHeight, presentOverlay, savedTarget, generatorScroll } =
		useTabShell();
	useLayoutEffect(() => {
		if (tab !== "make" || !generatorScroll) return;
		generatorScroll.current = scroll.current;
		return () => {
			generatorScroll.current = null;
		};
	}, [tab, generatorScroll]);
	const [savedPage, setSavedPage] = useState(0);
	const scroll = useRef<ScrollView>(null);
	const [savedFilter, setSavedFilter] = useState<SavedFilter>("all");
	const [selectedRound, setSelectedRound] = useState<number | null>(null);
	const [linkedRound, setLinkedRound] = useState<number | null>(null);
	const unreadRounds = useMemo(
		() => unreadSavedRounds(model.saved, model.results),
		[model.saved, model.results],
	);
	const returnRound = unreadRounds[0];
	const returnCount = model.saved.filter(
		(item) => item.round === returnRound,
	).length;
	useLayoutEffect(() => {
		if (!visible || tab !== "saved" || !savedTarget?.round) return;
		setSelectedRound(savedTarget.round);
		setLinkedRound(savedTarget.round);
		scroll.current?.scrollTo({ y: 0, animated: false });
		setSavedFilter("all");
		setSavedPage(0);
		scroll.current?.scrollTo({ y: 0, animated: false });
		if (savedTarget.entry === "notification")
			trackProduct("notification_result_opened", "saved_deep_link");
		// Consume the navigation target, preserving subsequent manual selection and Back history.
		navigation.setParams({ round: undefined, entry: undefined });
	}, [visible, tab, savedTarget?.round, savedTarget?.entry, navigation]);
	const [savingGenerationId, setSavingGenerationId] = useState<number | null>(
		null,
	);
	const rounds = savedRounds(
		model.saved,
		model.results,
		savedFilter,
		model.context?.latestDraw?.round ?? null,
	);
	let savedRound: number | undefined = rounds[0];
	if (selectedRound !== null && rounds.includes(selectedRound))
		savedRound = selectedRound;
	if (linkedRound !== null && !rounds.includes(linkedRound))
		savedRound = undefined;
	const roundItems = model.saved.filter((item) => item.round === savedRound);
	const roundDraw = savedRound ? model.results[savedRound] : undefined;
	const waitingGuide = roundDraw
		? null
		: savedDrawGuide(savedRound, model.context);
	// A selected round can still be below the fold. Skip only the one already shown at the top.
	const nextUnread = unreadRounds.find((round) => round !== linkedRound);
	const summary = roundDraw ? savedSummary(roundItems, roundDraw) : null;
	const savedPages = Math.max(1, Math.ceil(roundItems.length / 20));
	const viewedResults = useRef(new Set<string>());
	const measuredRounds = useRef(new Set<string>());
	const [viewedSummary, setViewedSummary] = useState("");
	const summaryKey = roundDraw
		? `${resultFingerprint(roundDraw)}:${roundItems.map((v) => v.id).join(",")}`
		: "";
	const summaryFirst = !!roundDraw && ux?.enabled("summary_first");
	const savedBanner = (
		<Banner placement="saved" groupId={model.adConfig?.bannerGroups?.card} />
	);
	const canStartNext =
		!!roundDraw && roundDraw.round + 1 === targetRound && !hasTargetSave;
	const currentSavedPage = Math.min(savedPage, savedPages - 1);
	const [{ panel, open: sheetOpen }, setSheet] = useState<{
		panel: Panel;
		open: boolean;
	}>({ panel: null, open: false });
	const mounted = useRef(false);
	const visibleRef = useRef(visible);
	const pendingNumber = useRef<{
		round: number;
		number: number;
		source: "draw" | "generated";
	} | null>(null);
	visibleRef.current = visible;
	const openAdFree = (entryPoint: PurchaseEntryPoint) =>
		navigateToAdFree(
			navigation,
			tab,
			visibleRef.current && model.foreground,
			entryPoint,
		);
	const setPanel = useCallback((next: Panel) => {
		setSheet((current) =>
			next ? { panel: next, open: true } : { ...current, open: false },
		);
	}, []);
	const checkInFromGenerator = () => {
		setPanel("attendance");
		const state = model.attendance;
		if (
			attendancePending &&
			state?.canRestore === false &&
			state.restoreAfterGeneration === false &&
			state.day === Math.floor((Date.now() + 32_400_000) / 86_400_000) &&
			visible &&
			model.foreground &&
			model.user &&
			!model.busy
		)
			void model.checkIn();
	};
	const parentPanel = panel ? (PANEL_PARENTS[panel] ?? null) : null;
	useLayoutEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			visibleRef.current = false;
			pendingNumber.current = null;
		};
	}, []);
	const sheetScroll = useRef<ScrollView>(null);
	useLayoutEffect(() => {
		if (!visible || !panel) return;
		return presentOverlay(() => {
			pendingNumber.current = null;
			if (sheetOpen) setPanel(parentPanel);
		});
	}, [panel, parentPanel, presentOverlay, setPanel, sheetOpen, visible]);
	useEffect(() => {
		if (panel && sheetOpen)
			sheetScroll.current?.scrollTo({ y: 0, animated: false });
	}, [panel, sheetOpen]);
	const [draft, setDraft] = useState<GenerationOptions>(EMPTY_OPTIONS);
	const [pickMode, setPickMode] = useState<"fixed" | "excluded">("fixed");
	const draftError = generationOptionsError(draft);
	const [report, setReport] = useState<SavedCombination | null>(null);
	useEffect(() => {
		if (
			visible &&
			model.foreground &&
			sheetOpen &&
			panel === "report" &&
			report
		)
			ux?.record("report_used");
	}, [visible, model.foreground, sheetOpen, panel, report, ux]);
	const ballSize = Math.min(
		52,
		Math.floor((Math.min(width, 640) - 40 - 30) / 6),
	);
	const [featureRequest, setFeatureRequest] = useState<FeatureRequest | null>(
		null,
	);
	const activeContent =
		visible &&
		model.foreground &&
		!sheetOpen &&
		!featureRequest &&
		(!model.notificationPrompt || !!inline);
	const eligibleAttendance =
		!!model.attendance?.requiredGenerations && !model.attendance.checkedIn;
	useLayoutEffect(() => {
		if (!activeContent || !ux) return;
		// The first generation is usable before saved combinations finish loading.
		if (tab === "make" && model.generationReady && model.returnAdEligible)
			ux.expose("return_ad", targetRound, uxCadence);
		if (!model.savedReady) return;
		if (tab === "make") {
			ux.expose("compact_home", targetRound, uxCadence, hasTargetSave);
			if (canEmphasizeSave && !afterAttendancePending)
				ux.expose("first_save", targetRound, uxCadence);
			if (returnRound) ux.expose("unread_first", returnRound, uxCadence);
			if (eligibleAttendance)
				ux.expose("attendance_progress", targetRound, uxCadence);
		}
		if (
			tab === "saved" &&
			!savedTarget?.round &&
			linkedRound !== savedRound &&
			roundDraw
		)
			ux.expose("summary_first", roundDraw.round, uxCadence);
	}, [
		activeContent,
		tab,
		ux,
		uxCadence,
		hasTargetSave,
		model.savedReady,
		model.generationReady,
		model.returnAdEligible,
		canEmphasizeSave,
		afterAttendancePending,
		targetRound,
		returnRound,
		savedTarget?.round,
		linkedRound,
		savedRound,
		roundDraw,
		eligibleAttendance,
	]);
	const [reviewOpportunity, setReviewOpportunity] =
		useState<ReviewSource | null>(null);
	const reviewGuard = useRef<() => boolean>(() => false);
	reviewGuard.current = () =>
		mounted.current &&
		visibleRef.current &&
		model.foreground &&
		!model.busy &&
		!sheetOpen &&
		!featureRequest &&
		!model.notificationPrompt;
	useEffect(() => {
		if (!reviewOpportunity) return;
		if (
			!visible ||
			!model.foreground ||
			featureRequest ||
			model.notificationPrompt
		) {
			setReviewOpportunity(null);
			return;
		}
		if (sheetOpen || model.busy) return;
		if (
			reviewOpportunity === "save" &&
			model.saved.length < REVIEW_SAVED_MILESTONE
		) {
			setReviewOpportunity(null);
			return;
		}
		// Let the successful save/result feedback settle before native review UI.
		const timer = setTimeout(() => {
			if (!reviewGuard.current()) return;
			setReviewOpportunity(null);
			void requestAppReview({
				source: reviewOpportunity,
				eligible: true,
				canShow: () => reviewGuard.current(),
			});
		}, 1500);
		return () => clearTimeout(timer);
	}, [
		reviewOpportunity,
		visible,
		model.foreground,
		model.busy,
		model.saved.length,
		model.notificationPrompt,
		sheetOpen,
		featureRequest,
	]);
	const accessFeature = (feature: "custom" | "report", action: () => void) => {
		if (featureRequest || model.busy) return;
		const adsEnabled = model.adConfig?.placements.some(
			(p) => p.placement === feature && p.enabled,
		);
		if (model.featureAdRequired && adsEnabled && model.user) {
			setFeatureRequest({ feature, action });
			return;
		}
		model.featureUsed();
		action();
	};
	const openInsights = useCallback(
		(round?: number) => {
			if (sheetOpen) return;
			if (navigateToInsights(navigation, tab, visibleRef.current, { round }))
				ux?.record("insights_opened");
		},
		[navigation, tab, sheetOpen, ux],
	);
	const launchNumberInsights = (
		round: number,
		number: number,
		source: "draw" | "generated",
	) => {
		if (featureRequest || model.busy || !mounted.current || !visibleRef.current)
			return;
		const open = () =>
			navigateToNumberStatistics(navigation, tab, visibleRef.current, {
				round,
				number,
				source,
			});
		const adsEnabled = model.adConfig?.placements.some(
			(p) => p.placement === "report" && p.enabled,
		);
		if (model.featureAdRequired && adsEnabled && model.user) {
			setFeatureRequest({ feature: "report", action: open });
			return;
		}
		if (open()) model.featureUsed();
	};
	const openNumberInsights = (
		round: number,
		number: number,
		source: "draw" | "generated" = "draw",
	) => {
		if (
			featureRequest ||
			model.busy ||
			!visibleRef.current ||
			pendingNumber.current
		)
			return;
		if (sheetOpen) {
			pendingNumber.current = { round, number, source };
			setPanel(null);
		} else launchNumberInsights(round, number, source);
	};
	const openGeneratedNumberInsights = (round: number, number: number) =>
		openNumberInsights(round, number, "generated");
	const pendingConsent = useRef(false);
	const onSheetExited = () => {
		if (!mounted.current) return;
		setSheet((current) =>
			current.open ? current : { panel: null, open: false },
		);
		const pending = pendingNumber.current;
		pendingNumber.current = null;
		if (pending)
			launchNumberInsights(pending.round, pending.number, pending.source);
		if (pendingConsent.current) {
			pendingConsent.current = false;
			if (visibleRef.current && model.foreground)
				void model.notifications(true);
		}
	};
	const hasOptions =
		options.fixed.length > 0 ||
		options.excluded.length > 0 ||
		options.oddCount !== null;
	const oldestRecent = model.recent[model.recent.length - 1];
	const recentLimitAtRisk =
		model.recent.length >= RECENT_LIMIT &&
		!!oldestRecent &&
		!model.saved.some((item) => item.generationId === oldestRecent.id);
	// The sheet can start a free generation. Ad, ticket and history-limit
	// choices stay on the generator where all alternatives are visible.
	const returnToGenerator = () => {
		setPanel(null);
		navigateTab("make");
		scroll.current?.scrollTo({ y: 0, animated: true });
	};
	const chooseOnGenerator =
		model.generationAdRequired || recentLimitAtRisk || tab !== "make";
	const attendanceSource = !chooseOnGenerator
		? "attendance_free"
		: model.generationAdRequired && generationTicket.showTicket && !pendingAd
			? "attendance_choice"
			: "attendance_return";
	const observeFollowUp =
		model.adConfig?.followUpMetrics === true &&
		!!model.attendance?.checkedIn &&
		sheetOpen &&
		panel === "attendance" &&
		!!model.current;
	// The local key resets attribution when the principal, day or combination changes.
	const visitKey = `${model.user?.id}:${model.attendance?.day}:${model.current?.id}:${model.context?.targetRound}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: One flow per open sheet, combination and button.
	const followUpFlow = useMemo(
		() => (observeFollowUp ? createJourneyFlow(attendanceSource) : undefined),
		[visitKey, observeFollowUp, attendanceSource],
	);
	const nextChoice = useRef<{
		key: string;
		until: number;
		flow: ReturnType<typeof createJourneyFlow>;
	} | null>(null);
	useEffect(() => {
		if (
			!visible ||
			tab !== "make" ||
			!model.foreground ||
			sheetOpen ||
			model.notificationPrompt ||
			nextChoice.current?.key !== visitKey
		)
			nextChoice.current = null;
	}, [
		visible,
		tab,
		model.foreground,
		sheetOpen,
		model.notificationPrompt,
		visitKey,
	]);
	const consumeChoice = () => {
		const choice = nextChoice.current;
		nextChoice.current = null;
		return choice && choice.key === visitKey && Date.now() < choice.until
			? choice.flow
			: undefined;
	};
	const continueActive =
		visible &&
		sheetOpen &&
		panel === "attendance" &&
		model.foreground &&
		!model.notificationPrompt &&
		!model.busy &&
		!!model.user &&
		(chooseOnGenerator || !generationDisabled);
	const saveGeneration = async (item: Generation) => {
		setSavingGenerationId(item.id);
		try {
			const saved = await model.save(
				item,
				sheetOpen && panel === "recent" ? "recent" : "generator",
			);
			if (saved && mounted.current) setReviewOpportunity("save");
		} finally {
			setSavingGenerationId(null);
		}
	};
	const saveButton = (
		item: Generation,
		source: "generator" | "recent" | "attendance" = "generator",
	) => {
		const saved = model.saved.some((entry) => entry.generationId === item.id);
		const primary =
			firstSavePending && (source === "generator" || source === "attendance");
		if (saved) {
			const context = model.context;
			const confirmation =
				context &&
				item.round === context.targetRound &&
				Number.isFinite(context.drawsAt)
					? `보관 완료 · ${dateLabel(context.drawsAt)} 추첨 후 보관함에서 확인`
					: "보관함에 저장했어요";
			return (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={`${item.round}회 번호 ${item.numbers.join(", ")} · ${confirmation} · 보관함 열기`}
					onPress={() => {
						if (!model.foreground || !visibleRef.current) return;
						if (
							navigateToSavedRound(
								navigation,
								tab,
								item.round,
								visibleRef.current,
							)
						) {
							if (sheetOpen) setPanel(null);
							trackProduct("saved_confirmation_opened", source);
						}
					}}
					style={s.savedConfirmation}
				>
					<Text style={[s.caption, { color: theme.positive }]}>
						{`✓ ${confirmation}`}
					</Text>
					<Text style={[s.caption, { color: theme.blue, fontWeight: "600" }]}>
						보관함 열기 ›
					</Text>
				</Pressable>
			);
		}
		return (
			<ActionImpression
				scope={actionTelemetry}
				action="save_cta"
				source={source}
				impressionKey={String(item.id)}
				bottomInset={source === "generator" ? tabBarHeight + insets.bottom : 0}
				active={
					visible &&
					model.foreground &&
					!model.busy &&
					model.savedReady &&
					(source === "generator" ? !sheetOpen : sheetOpen && panel === source)
				}
			>
				{(trackClick) => (
					<Button
						display="full"
						size={primary ? "large" : "medium"}
						style={primary ? "fill" : "weak"}
						accessibilityLabel={`${item.round}회 번호 ${item.numbers.join(", ")} 보관하기`}
						loading={model.busy === "save" && savingGenerationId === item.id}
						disabled={!!model.busy || !model.savedReady}
						onPress={() => {
							trackClick();
							void saveGeneration(item);
						}}
					>
						이 번호 보관하기
					</Button>
				)}
			</ActionImpression>
		);
	};
	const viewedPrompt = useRef(false);
	const inlineViewed = useCallback(() => {
		if (viewedPrompt.current) return;
		viewedPrompt.current = true;
		trackProduct("notification_prompt_viewed", "inline");
	}, []);
	const currentSaved =
		!!model.current &&
		model.saved.some((item) => item.generationId === model.current?.id);
	const inlinePrompt =
		inline &&
		model.notificationPrompt &&
		!model.busy &&
		visible &&
		model.foreground &&
		!featureRequest ? (
			<InlineResultNotification
				onViewed={inlineViewed}
				onChoice={(accept) => {
					model.dismissNotificationPrompt();
					if (!accept) return;
					if (sheetOpen) {
						pendingConsent.current = true;
						setPanel(null);
					} else void model.notifications(true);
				}}
			/>
		) : null;
	useEffect(() => {
		if (!model.notice || !visible) return;
		const timer = setTimeout(model.clearNotice, 5500);
		return () => clearTimeout(timer);
	}, [model.notice, model.clearNotice, visible]);

	useEffect(() => {
		if (
			visible &&
			sheetOpen &&
			panel === "report" &&
			report &&
			!model.busy &&
			!model.reports[report.id]
		)
			void model.loadReport(report);
	}, [
		visible,
		sheetOpen,
		panel,
		report,
		model.busy,
		model.reports,
		model.loadReport,
	]);

	const text = { color: theme.text };
	const muted = { color: theme.muted };
	const actionMessage = (area: string) =>
		model.actionError?.area === area ||
		model.actionError?.area === "feature" ? (
			<View accessibilityRole="alert" style={{ paddingVertical: 12, gap: 8 }}>
				<Text style={[s.caption, { color: "#F04452" }]}>
					{model.actionError.message}
				</Text>
				<Button size="tiny" style="weak" onPress={model.clearActionError}>
					확인
				</Button>
			</View>
		) : null;
	const headline = (title: string, subtitle?: string, action?: ReactNode) => (
		<View style={s.heading}>
			<View style={s.headingRow}>
				<Text style={[s.title, s.headingTitle, text]}>{title}</Text>
				{action}
			</View>
			{subtitle ? <Text style={[s.description, muted]}>{subtitle}</Text> : null}
		</View>
	);
	const live = (
		<View style={s.live}>
			<View
				style={[
					s.dot,
					{
						backgroundColor:
							model.connection === "live" ? theme.positive : theme.muted,
					},
				]}
			/>
			<Text style={[s.caption, muted]}>
				{model.connection === "live" ? "실시간" : "다시 연결 중"}
			</Text>
		</View>
	);
	const resultDetails =
		summary && roundDraw ? (
			<ImpressionArea
				observationKey={
					model.attendance?.engagementStudy ? "round-study" : "product"
				}
				key={`${resultFingerprint(roundDraw)}:${roundItems.map((item) => item.id).join(",")}`}
				enabled={
					visible &&
					model.foreground &&
					model.savedReady &&
					!sheetOpen &&
					!model.notificationPrompt &&
					!savedTarget?.round
				}
				areaThreshold={0.5}
				timeThreshold={1000}
				onImpressionStart={() => {
					if (
						!visibleRef.current ||
						!model.foreground ||
						!model.savedReady ||
						sheetOpen ||
						model.notificationPrompt ||
						savedTarget?.round ||
						!roundDraw
					)
						return;
					const measurementKey = `${model.user?.id}:${roundDraw.round}`;
					if (
						model.attendance?.engagementStudy &&
						!measuredRounds.current.has(measurementKey)
					) {
						measuredRounds.current.add(measurementKey);
						createJourneyFlow("saved").track(
							"round_result_viewed",
							String(roundDraw.round),
						);
					}
					ux?.record("result_viewed", roundDraw.round);
					if (canStartNext) {
						ux?.expose("next_round", targetRound, uxCadence);
						setViewedSummary(summaryKey);
					}
					const fingerprint = resultFingerprint(roundDraw);
					if (!viewedResults.current.has(fingerprint)) {
						viewedResults.current.add(fingerprint);
						trackProduct("saved_results_viewed");
						if (
							!canStartNext ||
							!(ux?.active?.includes("next_round") || ux?.enabled("next_round"))
						)
							setReviewOpportunity("results");
					}
					void model.markResultsViewed?.(roundDraw.round);
				}}
			>
				<View style={{ gap: 6 }}>
					<Text style={[s.body, text]}>
						{savedRound}회 · 보관한 {summary.total}개 결과
					</Text>
					<Text style={[s.caption, muted]}>
						{summary.rankCounts
							.slice(1)
							.map((count, i) =>
								count ? `${i + 1}등 번호 일치 ${count}개` : "",
							)
							.filter(Boolean)
							.join(" · ") || "3개 이상 일치하는 조합이 없어요."}
					</Text>
				</View>
			</ImpressionArea>
		) : null;
	const showLinkedSummary =
		model.savedReady && linkedRound === savedRound && !!resultDetails;
	const resultSource = tab === "live" ? "live" : "generator";
	const resultKey = returnRound
		? resultFingerprint(model.results[returnRound])
		: null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: Corrections and new saves get fresh observations.
	const resultFlow = useMemo(
		() =>
			resultKey && model.adConfig?.followUpMetrics
				? createJourneyFlow("saved")
				: null,
		[
			resultKey,
			resultSource,
			returnCount,
			model.user?.id,
			model.adConfig?.followUpMetrics,
		],
	);
	const resultActive =
		visible &&
		model.foreground &&
		model.savedReady &&
		!sheetOpen &&
		!model.notificationPrompt;
	const resultPrompt =
		returnRound && model.savedReady ? (
			<ImpressionArea
				enabled={!!resultFlow && resultActive}
				bottomInset={tabBarHeight + insets.bottom}
				observationKey={resultKey ?? ""}
				areaThreshold={0.5}
				timeThreshold={1000}
				onImpressionStart={() => {
					if (resultActive)
						resultFlow?.track("results_prompt_viewed", resultSource);
				}}
			>
				<View
					style={{
						gap: 10,
						marginBottom: 18,
						padding: 16,
						borderRadius: 16,
						backgroundColor: theme.surface,
					}}
				>
					<Text style={[s.eyebrow, { color: theme.blue }]}>
						{returnRound}회 · 새 결과
						{unreadRounds.length > 1
							? ` 외 ${unreadRounds.length - 1}개 회차`
							: ""}
					</Text>
					<Text style={[s.body, text]}>
						보관한 {returnCount}개 조합의 결과가 나왔어요.
					</Text>
					<Button
						display="full"
						size="medium"
						onPress={() => {
							if (!resultActive || !visibleRef.current) return;
							if (
								navigateToSavedRound(
									navigation,
									tab,
									returnRound,
									visibleRef.current,
								)
							) {
								resultFlow?.track("results_prompt_viewed", resultSource);
								resultFlow?.track("results_prompt_clicked", resultSource);
								trackProduct("results_return_opened", resultSource);
								ux?.record("result_opened", returnRound);
							}
						}}
					>
						보관한 번호 결과 보기
					</Button>
				</View>
			</ImpressionArea>
		) : null;
	const openSettings = () => setPanel("settings");
	const resultSummary = resultDetails ? (
		<View style={{ gap: 12 }}>
			{resultDetails}
			{canStartNext &&
			viewedSummary === summaryKey &&
			ux?.enabled("next_round") ? (
				<Button
					display="full"
					size="medium"
					onPress={() => {
						if (navigateToTab(navigation, tab, "make", visible)) {
							generatorScroll?.current?.scrollTo({ y: 0, animated: false });
							ux.record("next_opened", targetRound);
						}
					}}
				>
					다음 회차 번호 만들러 가기
				</Button>
			) : null}
			{roundDraw &&
			resultActive &&
			!ux?.active.includes("result_share") &&
			publicSharingAvailable(model.context?.serverTime) ? (
				<PublicResultShare round={roundDraw.round} source="share_saved" />
			) : null}
		</View>
	) : null;
	const linkedFallback =
		linkedRound !== null &&
		model.savedReady &&
		!rounds.includes(linkedRound) ? (
			<Button
				style="weak"
				size="medium"
				onPress={() =>
					navigateToGenerationResults(navigation, tab, visible, {
						round: linkedRound,
					})
				}
			>
				{linkedRound}회 공개 결과 보기
			</Button>
		) : null;
	const saveFirstLayout =
		!!model.current && !viewingPreviousRound && ux?.enabled("first_save");
	const attendanceAction = attendancePending ? (
		<GeneratorAttendanceEntry
			compact={ux?.enabled("attendance_progress")}
			primary={!emphasizeSave && !inlinePrompt}
			attendance={model.attendance}
			active={visible && !sheetOpen && model.foreground}
			disabled={!!model.busy || !model.user}
			onPress={checkInFromGenerator}
		/>
	) : null;
	const generateDraft = async () => {
		if (draftError) return;
		const requested = draft;
		if (!(await model.generate(requested))) return;
		setOptions(requested);
		setSheet((current) =>
			current.panel === "custom" ? { ...current, open: false } : current,
		);
	};
	const askRemove = (item: SavedCombination) =>
		Alert.alert(
			"번호를 삭제할까요?",
			model.attendance?.watchedResultRounds?.includes(item.round) &&
				model.saved.filter((row) => row.round === item.round).length === 1
				? "공개 생성 내역과 결과 알림은 유지돼요. 이 회차 알림은 보관함에서 따로 취소할 수 있어요."
				: "보관함에서 삭제해도 공개 생성 내역은 유지돼요.",
			[
				{ text: "취소", style: "cancel" },
				{
					text: "보관함에서 삭제",
					style: "destructive",
					onPress: () => void model.remove(item),
				},
				{
					text: "공개 내역도 삭제",
					onPress: () => void model.removePublic(item),
				},
			],
		);
	const shareApp = async () => {
		try {
			const link = await getTossShareLink("intoss://645-live");
			await share({ message: `함께 만드는 이번 주 로또 번호\n${link}` });
		} catch {
			Alert.alert("공유를 열지 못했어요", "잠시 후 다시 시도해 주세요.");
		}
	};

	return (
		<View style={[s.screen, { backgroundColor: theme.background }]}>
			<HideAccessibilityView style={s.content}>
				{model.error ? (
					<View
						accessibilityRole="alert"
						style={[s.message, { backgroundColor: theme.surface }]}
					>
						<Text style={[s.description, text]}>{model.error}</Text>
						<Button size="tiny" style="weak" onPress={model.retry}>
							다시 연결
						</Button>
					</View>
				) : null}
				{tab === "live" ? (
					<LiveFeed
						resultPrompt={resultPrompt}
						bottomInset={tabBarHeight + insets.bottom}
						feed={model.feed}
						history={model.history}
						controller={model.feedHistory}
						adConfig={model.adConfig}
						connection={model.connection}
						ballSize={ballSize}
						reducedMotion={model.reducedMotion}
						myGeneration={model.recent[0] ?? null}
						columns={liveColumns}
						onColumnsChange={setLiveColumns}
						refreshing={model.refreshing}
						onRefresh={model.retry}
						onInsights={() => openInsights()}
						onNumberPress={openGeneratedNumberInsights}
						onResults={() =>
							navigateToGenerationResults(navigation, tab, visible)
						}
					/>
				) : (
					<IOScrollView
						ref={scroll}
						style={{ flex: 1 }}
						contentContainerStyle={{
							paddingBottom: 24 + tabBarHeight + insets.bottom,
						}}
						refreshControl={
							<RefreshControl
								refreshing={model.refreshing}
								onRefresh={model.retry}
								tintColor={theme.blue}
							/>
						}
					>
						<View>
							{tab === "make" ? (
								<>
									<View style={[s.section, s.firstSection]}>
										{actionMessage("make")}
										{actionMessage("saved")}
										{unreadFirst ? resultPrompt : null}
										{compactHome ? (
											<Text
												accessibilityRole="header"
												style={[s.sectionTitle, text]}
											>
												{viewingPreviousRound
													? `${model.current?.round}회 · 이전 기록`
													: model.context
														? `${model.context.targetRound}회 · ${dateLabel(model.context.drawsAt)} 추첨`
														: "이번 주 번호"}
											</Text>
										) : (
											<>
												<View style={s.row}>
													<Text style={[s.eyebrow, { color: theme.blue }]}>
														{model.context
															? viewingPreviousRound
																? `${model.current?.round}회 생성한 번호`
																: `${model.context.targetRound}회 번호 만들기`
															: "이번 주 번호 만들기"}
													</Text>
													<Text style={[s.caption, muted]}>
														{model.context
															? viewingPreviousRound
																? "이전 회차 기록"
																: `${dateLabel(model.context.drawsAt)} 추첨`
															: "회차 확인 중"}
													</Text>
												</View>
												{headline(
													viewingPreviousRound
														? "다시 보는 내 번호"
														: "이번 주, 내 번호는?",
													!model.current &&
														model.attendance &&
														!model.attendance.checkedIn &&
														!attendancePending
														? attendanceInstruction(model.attendance)
														: "번호를 만들고 마음에 드는 조합을 보관하세요.",
												)}
											</>
										)}
										<View style={{ paddingTop: 20, paddingBottom: 20 }}>
											<Balls
												numbers={model.current?.numbers ?? [0, 0, 0, 0, 0, 0]}
												size={ballSize}
												animate
												reducedMotion={model.reducedMotion}
												onNumberPress={(number) => {
													if (model.current)
														openNumberInsights(model.current.round, number);
												}}
											/>
										</View>
										{recentLimitAtRisk ? (
											<Pressable
												accessibilityRole="button"
												onPress={() => setPanel("recent")}
												style={{ paddingVertical: 10 }}
											>
												<Text style={[s.caption, { color: theme.blue }]}>
													다음 생성 시 가장 오래된 번호가 사라져요. 먼저
													보관하기 ›
												</Text>
											</Pressable>
										) : null}
										{compactHome && canEmphasizeSave ? (
											<Text
												style={[
													s.description,
													muted,
													{ textAlign: "center", marginBottom: 12 },
												]}
											>
												보관하면 추첨 후 결과를 볼 수 있어요
											</Text>
										) : null}
										{!saveFirstLayout ? attendanceAction : null}
										{firstSavePending && model.current && !pairedActions ? (
											<View style={{ marginBottom: 10 }}>
												{saveButton(model.current)}
											</View>
										) : null}
										<View style={pairedActions ? s.pairedActions : undefined}>
											<View style={pairedActions ? { flex: 1 } : undefined}>
												<JourneyImpression
													active={
														visible &&
														!sheetOpen &&
														model.foreground &&
														model.generationReady &&
														!pendingAd
													}
													impressionKey={`${model.attendance?.day}:generator`}
													event="generation_cta_viewed"
												>
													<ActionImpression
														scope={actionTelemetry}
														action="generation_cta"
														source="generator"
														impressionKey={
															copyArm
																? `first:${copyArm}`
																: String(model.current?.id ?? "first")
														}
														onExposure={() => {
															if (copyArm)
																copyFlow?.track(
																	"first_generation_copy_viewed",
																	copyArm,
																);
														}}
														bottomInset={tabBarHeight + insets.bottom}
														active={
															visible &&
															!sheetOpen &&
															model.foreground &&
															!generationDisabled
														}
													>
														{(trackClick) => (
															<AdCtaImpression
																enabled={
																	model.generationAdRequired && !pendingAd
																}
																policy={adPolicyLabel(
																	model.adConfig?.generationAdPolicy,
																)}
															>
																{(runAttempt) => (
																	<Button
																		display="full"
																		style={generationPrimary ? "fill" : "weak"}
																		loading={model.busy === "generate"}
																		disabled={generationDisabled}
																		accessibilityLabel={
																			generationPreparing
																				? "번호 만들기 준비 중"
																				: undefined
																		}
																		onPress={() => {
																			trackClick();
																			if (copyArm)
																				copyFlow?.track(
																					"first_generation_copy_clicked",
																					copyArm,
																				);
																			void runAttempt((adFlow) =>
																				model.generate(
																					hasOptions ? options : EMPTY_OPTIONS,
																					model.generationAdRequired,
																					adFlow,
																					() => visibleRef.current,
																					false,
																					consumeChoice(),
																				),
																			);
																		}}
																	>
																		{generationPreparing ? (
																			<span
																				style={{
																					display: "inline-flex",
																					alignItems: "center",
																					gap: 8,
																				}}
																			>
																				<span aria-hidden="true">
																					<ActivityIndicator
																						animating={!model.reducedMotion}
																						size={16}
																						color="currentColor"
																					/>
																				</span>
																				준비 중…
																			</span>
																		) : !model.generationReady ? (
																			"연결 확인 필요"
																		) : pendingAd ? (
																			"이전 광고 처리 중"
																		) : model.generationAdRequired ? (
																			"광고 보고 계속 만들기"
																		) : copyArm === "six_numbers" ? (
																			"내 번호 6개 만들기"
																		) : (
																			generationLabel
																		)}
																	</Button>
																)}
															</AdCtaImpression>
														)}
													</ActionImpression>
												</JourneyImpression>
												{pendingAd ? (
													<GenerationAdWaitNotice
														wait={pendingAd}
														onCheck={() => void model.checkPendingGeneration()}
													/>
												) : null}
												{!pendingAd &&
												model.generationAdRequired &&
												generationTicket.showTicket ? (
													<View style={{ marginTop: 10 }}>
														<Button
															display="full"
															style="weak"
															disabled={
																!!model.busy ||
																model.generationCooling ||
																!model.user ||
																!model.generationReady ||
																!generationTicket.ticketEnabled
															}
															onPress={() =>
																void model.generate(
																	hasOptions ? options : EMPTY_OPTIONS,
																	false,
																	undefined,
																	() => visibleRef.current,
																	true,
																	consumeChoice(),
																)
															}
														>
															{adSkipLabel(generationTicket, "만들기")}
														</Button>
													</View>
												) : null}
												{model.generationAdRequired &&
												hasAdFreeOffer(model.adFree) ? (
													<View style={{ marginTop: 8 }}>
														<AdFreeLink
															entryPoint="generator_ad"
															price={model.adFree.price}
															bottomInset={tabBarHeight + insets.bottom}
															active={
																visible &&
																!sheetOpen &&
																!featureRequest &&
																!model.notificationPrompt &&
																!model.busy &&
																model.foreground
															}
															measure={
																model.adConfig?.purchaseLinkMetrics === true
															}
															onOpen={() => openAdFree("generator_ad")}
														/>
													</View>
												) : null}
											</View>
											{pairedActions && model.current ? (
												<View style={{ flex: 1 }}>
													{saveButton(model.current)}
												</View>
											) : null}
										</View>
										{model.current && !firstSavePending && !pairedActions ? (
											<View style={{ marginTop: 10 }}>
												{saveButton(model.current)}
												{!sheetOpen && currentSaved ? inlinePrompt : null}
											</View>
										) : null}
										{saveFirstLayout ? attendanceAction : null}
										{!attendancePending ? (
											<GeneratorAttendanceEntry
												compact={ux?.enabled("attendance_progress")}
												attendance={model.attendance}
												active={visible && !sheetOpen && model.foreground}
												onPress={() => setPanel("attendance")}
											/>
										) : null}
										{model.generationAdRequired && !pendingAd ? (
											<Text style={[s.caption, muted, { marginTop: 8 }]}>
												{generationTicket.showTicket
													? "광고 1회 또는 스킵권 1장으로 여러 번 만들 수 있어요."
													: "광고 1회를 완료하면 여러 번 만들 수 있어요."}
											</Text>
										) : null}
										{!sheetOpen && !currentSaved ? inlinePrompt : null}
										{!unreadFirst ? resultPrompt : null}
										<View style={s.secondaryActions}>
											<View style={s.customAction}>
												<Button
													display="full"
													size="medium"
													type="primary"
													style="weak"
													onPress={() => {
														model.clearError();
														setDraft(options);
														accessFeature("custom", () => {
															ux?.record("custom_opened");
															setPanel("custom");
														});
													}}
												>
													{hasOptions
														? "다음 번호 맞춤 조건"
														: "내 취향대로 만들기"}
												</Button>
											</View>
											{model.recent.length > 0 ? (
												<Pressable
													accessibilityRole="button"
													accessibilityLabel={`최근 만든 번호 ${model.recent.length}개 보기`}
													onPress={() => setPanel("recent")}
													style={s.secondaryLink}
												>
													<Text style={[s.caption, muted]}>
														{compactHome ? "최근" : "최근 번호"}{" "}
														{model.recent.length}개 ›
													</Text>
												</Pressable>
											) : null}
											{compactHome ? (
												<Pressable
													accessibilityRole="button"
													accessibilityLabel="생성 통계 보기"
													style={s.secondaryLink}
													onPress={() =>
														openInsights(model.current?.round ?? targetRound)
													}
												>
													<Text style={[s.body, { color: theme.blue }]}>
														생성 통계 ›
													</Text>
												</Pressable>
											) : null}
											{hasOptions ? (
												<Pressable
													accessibilityRole="button"
													onPress={() => setOptions(EMPTY_OPTIONS)}
													style={s.secondaryLink}
												>
													<Text style={[s.caption, muted]}>초기화</Text>
												</Pressable>
											) : null}
										</View>
										{hasOptions ? (
											<Text style={[s.caption, muted, { marginBottom: 12 }]}>
												다음 생성 ·{" "}
												{[
													options.fixed.length
														? `고정 ${options.fixed.join("·")}`
														: "",
													options.excluded.length
														? `제외 ${options.excluded.length}개`
														: "",
													options.oddCount !== null
														? `홀수 ${options.oddCount}개`
														: "",
												]
													.filter(Boolean)
													.join(" / ")}
											</Text>
										) : null}
										{!compactHome ? (
											<GenerationInsightPreview
												key={model.current?.id ?? "overview"}
												generation={model.current}
												feed={model.feed}
												round={model.context?.targetRound}
												published={
													!!model.current &&
													model.current.id === model.publishedGenerationId
												}
												onInsights={(round) => openInsights(round)}
											/>
										) : null}
										{LOCAL_PREVIEW ? (
											<View style={{ marginBottom: 8 }}>
												<Button
													size="tiny"
													style="weak"
													disabled={!!model.busy || !model.user}
													onPress={() => void model.prepareGenerationAd()}
												>
													테스트: 광고 시점 만들기
												</Button>
											</View>
										) : null}
										<Banner
											placement="generator"
											groupId={
												model.adConfig?.bannerGroups?.inline ??
												model.adConfig?.bannerGroupId
											}
										/>
										<ShoppingRecommendation
											placement="generator"
											active={visible && !sheetOpen}
										/>
									</View>
									<View
										style={[s.divider, { backgroundColor: theme.surface }]}
									/>
									<View style={s.section}>
										<View style={s.row}>
											<Text style={[s.sectionTitle, text]}>
												지금 함께 만드는 번호
											</Text>
											{live}
										</View>
										<View style={{ paddingVertical: 20 }}>
											<Text style={[s.total, text]}>
												{(model.feed?.totalGenerations ?? 0).toLocaleString()}
												<Text style={[s.body, muted]}> 조합</Text>
											</Text>
										</View>
										{model.feed?.generations.length ? (
											<View style={{ marginBottom: 12 }}>
												<Text style={[s.caption, muted]}>
													번호를 누르면 통계를 볼 수 있어요.
												</Text>
												{model.feed.generations.slice(0, 5).map((item) => (
													<GenerationRow
														key={item.id}
														item={item}
														now={model.feed?.serverTime ?? Date.now()}
														ballSize={28}
														compact
														mine={model.recent.some(
															(own) => own.id === item.id,
														)}
														onNumberPress={openGeneratedNumberInsights}
													/>
												))}
											</View>
										) : null}
										<Button
											display="full"
											size="medium"
											type="dark"
											style="weak"
											onPress={() => navigateTab("live")}
										>
											실시간 번호 흐름 보기
										</Button>
									</View>
									{model.context?.latestDraw ? (
										<View
											style={[
												s.section,
												{ borderTopWidth: 8, borderTopColor: theme.surface },
											]}
										>
											<View style={s.row}>
												<Text style={[s.sectionTitle, text]}>
													최근 당첨 번호
												</Text>
												<Text style={[s.caption, muted]}>
													{model.context.latestDraw.round}회
												</Text>
											</View>
											<View style={{ paddingTop: 20 }}>
												<Balls
													numbers={model.context.latestDraw.numbers}
													size={Math.min(40, ballSize)}
													onNumberPress={(number) => {
														if (model.context?.latestDraw)
															openNumberInsights(
																model.context.latestDraw.round,
																number,
															);
													}}
												/>
											</View>
											<Pressable
												accessibilityRole="button"
												accessibilityLabel={`보너스 ${model.context.latestDraw.bonus}번 번호 통계 보기`}
												style={{ minHeight: 44, justifyContent: "center" }}
												onPress={() => {
													if (model.context?.latestDraw)
														openNumberInsights(
															model.context.latestDraw.round,
															model.context.latestDraw.bonus,
														);
												}}
											>
												<Text style={[s.caption, muted, { marginTop: 12 }]}>
													보너스 {model.context.latestDraw.bonus}
												</Text>
											</Pressable>
										</View>
									) : null}
								</>
							) : (
								<View style={[s.section, s.firstSection]}>
									{headline(
										"보관함",
										`${model.saved.length.toLocaleString()} / ${SAVED_LIMIT.toLocaleString()}개 보관${model.savedReady && unreadRounds.length ? ` · 새 결과 ${unreadRounds.length}개 회차` : ""}`,
										<IconButton
											name="icon-setting-mono"
											label="설정"
											iconSize={24}
											color={theme.muted}
											variant="clear"
											onPress={openSettings}
											style={s.settings}
										/>,
									)}
									{showLinkedSummary || (summaryFirst && model.savedReady) ? (
										<View
											style={{
												marginVertical: 12,
												padding: 16,
												backgroundColor: theme.surface,
												borderRadius: 16,
											}}
										>
											{resultSummary}
										</View>
									) : null}
									{model.savedReady && nextUnread && !savedTarget?.round ? (
										<View style={{ marginVertical: 10 }}>
											<Button
												display="full"
												size="medium"
												style="weak"
												disabled={!resultActive}
												onPress={() => {
													if (!visibleRef.current || !resultActive) return;
													setSelectedRound(nextUnread);
													setLinkedRound(nextUnread);
													setSavedFilter("all");
													setSavedPage(0);
													scroll.current?.scrollTo({ y: 0, animated: false });
												}}
											>{`${nextUnread}회 새 결과 보기`}</Button>
										</View>
									) : null}
									{model.attendance?.notificationTemplateCode ? (
										<View style={[s.row, { paddingVertical: 16 }]}>
											<View style={{ flex: 1, paddingRight: 12 }}>
												<Text style={[s.body, text]}>
													보관한 회차 결과 알림
												</Text>
											</View>
											<Switch
												disabled={!!model.busy}
												checked={model.attendance.notificationsEnabled}
												onCheckedChange={(checked) =>
													void model.notifications(checked)
												}
											/>
										</View>
									) : null}
									{model.missingWatches?.map((round) => (
										<Button
											key={round}
											style="weak"
											size="medium"
											disabled={!!model.busy}
											onPress={() => void model.retryWatch(round)}
										>
											{round}회 알림 다시 연결
										</Button>
									))}
									{model.orphanWatches?.map((round) => (
										<Button
											key={round}
											style="weak"
											type="dark"
											size="medium"
											disabled={!!model.busy}
											onPress={() =>
												Alert.alert(
													`${round}회 알림을 취소할까요?`,
													"다른 기기에서도 이 회차 알림이 취소돼요. 번호를 새로 보관하면 다시 신청돼요.",
													[
														{ text: "유지", style: "cancel" },
														{
															text: "알림 취소",
															onPress: () => void model.cancelWatch(round),
														},
													],
												)
											}
										>
											{round}회 알림 취소
										</Button>
									))}
									{actionMessage("saved")}
									{model.savedReady && model.saved.length > 0 ? (
										<View style={{ gap: 12, marginVertical: 20 }}>
											<SegmentedControl.Root
												name="saved-filter"
												size="small"
												value={savedFilter}
												onChange={(value) => {
													if (
														value !== "all" &&
														value !== "waiting" &&
														value !== "ready"
													)
														return;
													setSavedFilter(value);
													setSelectedRound(null);
													setLinkedRound(null);
													setSavedPage(0);
												}}
											>
												<SegmentedControl.Item value="all">
													전체
												</SegmentedControl.Item>
												<SegmentedControl.Item value="waiting">
													결과 대기
												</SegmentedControl.Item>
												<SegmentedControl.Item value="ready">
													추첨 완료
												</SegmentedControl.Item>
											</SegmentedControl.Root>
											<ScrollView
												horizontal
												showsHorizontalScrollIndicator={false}
												style={{ flexGrow: 0, flexShrink: 0 }}
												contentContainerStyle={{
													gap: 8,
													paddingVertical: 8,
													alignItems: "center",
												}}
											>
												{rounds.map((round) => (
													<Button
														key={round}
														size="medium"
														display="inline"
														style={round === savedRound ? "fill" : "weak"}
														onPress={() => {
															setSelectedRound(round);
															setLinkedRound(null);
															setSavedPage(0);
														}}
													>
														{round}회
														{unreadRounds.includes(round) ? " · 새 결과" : ""}
													</Button>
												))}
											</ScrollView>
											{savedBanner}
											{resultSummary ? (
												showLinkedSummary || summaryFirst ? null : (
													resultSummary
												)
											) : savedRound ? (
												<Text style={[s.caption, muted]}>
													{savedRound}회 · {roundItems.length}개 보관 ·{" "}
													{!model.context
														? "회차 정보를 확인하고 있어요."
														: savedRound <=
																(model.context.latestDraw?.round ?? 0)
															? model.resultsLoading
																? "결과를 불러오고 있어요."
																: model.actionError?.source === "saved-results"
																	? "결과를 불러오지 못했어요. 아래로 당겨 다시 확인해 주세요."
																	: "아직 결과를 확인할 수 없어요. 아래로 당겨 다시 확인해 주세요."
															: (waitingGuide ??
																"추첨 결과를 기다리고 있어요.")}
												</Text>
											) : (
												<Text style={[s.body, muted]}>
													{model.context
														? linkedRound !== null
															? `${linkedRound}회 번호가 이 기기에 보관되어 있지 않아요.`
															: "이 조건에 해당하는 보관 번호가 없어요."
														: "회차 정보를 확인하고 있어요."}
												</Text>
											)}
											{linkedFallback}
										</View>
									) : null}
									{!model.savedReady ? (
										<View style={s.empty}>
											<ActivityIndicator color={theme.blue} />
											<Text style={[s.description, muted]}>
												보관함 연결을 확인하고 있어요.
											</Text>
										</View>
									) : !model.saved.length ? (
										<View style={s.empty}>
											<Balls
												numbers={[0, 0, 0, 0, 0, 0]}
												size={Math.min(38, ballSize)}
											/>
											<Text style={[s.sectionTitle, text, { marginTop: 24 }]}>
												{linkedRound !== null
													? `${linkedRound}회 번호가 이 기기에 없어요`
													: "아직 보관한 번호가 없어요"}
											</Text>
											{linkedFallback}
											<Button
												display="full"
												onPress={() => navigateTab("make")}
											>
												번호 만들러 가기
											</Button>
											{savedBanner}
										</View>
									) : (
										roundItems
											.slice(currentSavedPage * 20, (currentSavedPage + 1) * 20)
											.map((item) => {
												const draw = model.results[item.round];
												const result = draw
													? compareDraw(item.numbers, draw)
													: null;
												return (
													<View
														key={item.id}
														style={[s.savedRow, { borderColor: theme.line }]}
													>
														<View style={[s.row, { marginBottom: 16 }]}>
															<Text style={[s.body, text]}>{item.round}회</Text>
															<Text
																style={[
																	s.caption,
																	{
																		color: result?.rank
																			? theme.positive
																			: theme.muted,
																	},
																]}
															>
																{result
																	? result.rank
																		? `${result.rank}등 번호 일치`
																		: `${result.matches.length}개 일치`
																	: !model.context
																		? "회차 정보 확인 중"
																		: item.round <=
																				(model.context.latestDraw?.round ?? 0)
																			? model.resultsLoading
																				? "결과 불러오는 중"
																				: "결과 확인 필요"
																			: "추첨 결과 기다리는 중"}
															</Text>
														</View>
														<Balls
															numbers={item.numbers}
															size={Math.min(42, ballSize)}
															matches={result?.matches}
															onNumberPress={(number) =>
																openNumberInsights(item.round, number)
															}
														/>
														<View style={[s.row, { marginTop: 14 }]}>
															<Pressable
																accessibilityRole="button"
																onPress={() => {
																	setReport(item);
																	accessFeature("report", () =>
																		setPanel("report"),
																	);
																}}
																style={{ paddingVertical: 10 }}
															>
																<Text style={[s.body, { color: theme.blue }]}>
																	조합 살펴보기 ›
																</Text>
															</Pressable>
															<Pressable
																accessibilityRole="button"
																accessibilityLabel={`${item.round}회 보관 번호 삭제`}
																onPress={() => askRemove(item)}
																style={{ padding: 10 }}
															>
																<Text style={[s.caption, muted]}>삭제</Text>
															</Pressable>
														</View>
													</View>
												);
											})
									)}
									{savedPages > 1 ? (
										<View style={[s.row, { paddingVertical: 20 }]}>
											<Button
												size="tiny"
												style="weak"
												disabled={currentSavedPage === 0}
												onPress={() => {
													setSavedPage(currentSavedPage - 1);
													scroll.current?.scrollTo({ y: 0, animated: false });
												}}
											>
												이전
											</Button>
											<Text style={[s.caption, muted]}>
												{currentSavedPage + 1} / {savedPages} 페이지
											</Text>
											<Button
												size="tiny"
												style="weak"
												disabled={currentSavedPage + 1 >= savedPages}
												onPress={() => {
													setSavedPage(currentSavedPage + 1);
													scroll.current?.scrollTo({ y: 0, animated: false });
												}}
											>
												다음
											</Button>
										</View>
									) : null}
									<Text style={[s.finePrint, muted]}>
										보관 번호는 실제 구매 내역이 아니에요. 기기 보관함은 토스
										앱을 삭제하면 함께 지워질 수 있어요.
									</Text>
								</View>
							)}
						</View>
					</IOScrollView>
				)}
				{model.notice ? (
					<View
						accessibilityLiveRegion="polite"
						style={[
							s.toast,
							{
								backgroundColor: theme.dark ? "#E5E8EB" : "#333D4B",
								bottom: tabBarHeight + insets.bottom + 12,
							},
						]}
					>
						<Text
							style={{
								color: theme.dark ? "#191F28" : "white",
								fontSize: 14,
								lineHeight: 21,
							}}
						>
							{model.notice}
						</Text>
					</View>
				) : null}
			</HideAccessibilityView>
			{visible && model.celebration && !model.reducedMotion ? (
				<View
					pointerEvents="none"
					style={[
						{
							position: "absolute",
							top: 0,
							right: 0,
							bottom: 0,
							left: 0,
						} as const,
						{ top: 120 },
					]}
				>
					<Celebration
						key={model.celebration}
						onDone={model.finishCelebration}
					/>
				</View>
			) : null}

			<FeatureAccessPrompt
				experiment={model}
				request={visible ? featureRequest : null}
				entryPoint={tab === "make" ? "generator" : tab}
				continueFeature={async (feature, flow) => {
					const ok = await model.continueFeature(feature, flow);
					if (ok) model.featureUsed();
					return ok;
				}}
				continueWithTicket={async (feature) => {
					const ok = await model.continueFeatureWithTicket(feature);
					if (ok) model.featureUsed();
					return ok;
				}}
				ticketChoice={model.adSkipChoice}
				onDone={() => setFeatureRequest(null)}
			/>
			<BottomSheet.Root
				open={sheetOpen && visible}
				onClose={() => {
					pendingNumber.current = null;
					setPanel(null);
				}}
				onExited={onSheetExited}
				header={
					<BottomSheet.Header>
						{panel ? PANEL_TITLES[panel] : ""}
					</BottomSheet.Header>
				}
				wrapperProps={{
					ref: sheetScroll,
					contentContainerStyle: s.sheetContent,
					keyboardShouldPersistTaps: "handled",
				}}
				cta={
					panel === "custom" ? (
						<View>
							{draftError ? (
								<Text
									accessibilityRole="alert"
									style={[
										s.caption,
										{ color: "#F04452", paddingHorizontal: 24, paddingTop: 12 },
									]}
								>
									{draftError}
								</Text>
							) : null}
							<BottomSheet.CTA
								loading={model.busy === "generate"}
								disabled={
									!!model.busy ||
									model.generationCooling ||
									!model.user ||
									!model.generationReady ||
									!!draftError
								}
								onPress={() => void generateDraft()}
							>
								이 조건으로 만들기
							</BottomSheet.CTA>
						</View>
					) : parentPanel ? (
						<BottomSheet.CTA
							type="dark"
							style="weak"
							onPress={() => setPanel(parentPanel)}
						>
							{panel === "resultPreview"
								? "테스트 도구로 돌아가기"
								: parentPanel === "attendance"
									? "출석 안내로 돌아가기"
									: "설정으로 돌아가기"}
						</BottomSheet.CTA>
					) : undefined
				}
			>
				{model.actionError &&
				(model.actionError.area === panel ||
					model.actionError.area === "feature" ||
					(panel === "custom" && model.actionError.area === "make") ||
					((panel === "recent" || panel === "attendance") &&
						model.actionError.area === "saved")) ? (
					<Text
						accessibilityRole="alert"
						style={{ color: "#F04452", marginBottom: 14, lineHeight: 22 }}
					>
						{model.actionError.message}
					</Text>
				) : null}
				<View key={panel}>
					{panel === "recent" ? (
						<View style={{ gap: 16 }}>
							<Text style={[s.caption, muted]}>
								앱을 닫기 전까지 최근 {RECENT_LIMIT}개만 보여드려요.
							</Text>
							{model.recent.map((item) => (
								<View
									key={item.id}
									style={{
										gap: 14,
										paddingVertical: 16,
										borderBottomWidth: 1,
										borderBottomColor: theme.line,
									}}
								>
									<Text style={[s.caption, muted]}>
										{item.round}회 · {relativeTime(item.createdAt, Date.now())}
									</Text>
									<Balls
										numbers={item.numbers}
										size={Math.min(40, ballSize)}
										reducedMotion
										onNumberPress={(number) =>
											openNumberInsights(item.round, number)
										}
									/>
									{saveButton(item, "recent")}
									{sheetOpen && item.id === model.promptGenerationId
										? inlinePrompt
										: null}
									{model.savedReady ? (
										<SavedCombinationComparison
											generation={item}
											saved={model.saved}
											compact
											onExplore={(action) =>
												accessFeature("report", () => {
													action();
													ux?.record("report_used");
												})
											}
											onNumberPress={openNumberInsights}
										/>
									) : null}
								</View>
							))}
						</View>
					) : panel === "custom" ? (
						<View style={{ gap: 20 }}>
							<Text style={[s.description, muted]}>
								넣고 싶은 번호와 빼고 싶은 번호를 골라 주세요.
							</Text>
							<Tab
								value={pickMode}
								onChange={(v) => setPickMode(v as "fixed" | "excluded")}
								size="small"
							>
								<Tab.Item value="fixed">고정 {draft.fixed.length}/6</Tab.Item>
								<Tab.Item value="excluded">
									제외 {draft.excluded.length}/39
								</Tab.Item>
							</Tab>
							<View style={s.pickerGrid}>
								{NUMBERS.map((n) => {
									const fixed = draft.fixed.includes(n),
										excluded = draft.excluded.includes(n);
									return (
										<Pressable
											key={n}
											accessibilityRole="button"
											accessibilityLabel={`${n}번 ${fixed ? "고정" : excluded ? "제외" : "선택"}`}
											accessibilityState={{ selected: fixed || excluded }}
											disabled={!!model.busy}
											onPress={() =>
												setDraft((prev) => {
													const list = prev[pickMode],
														other = pickMode === "fixed" ? "excluded" : "fixed";
													if (
														!list.includes(n) &&
														list.length >= (pickMode === "fixed" ? 6 : 39)
													)
														return prev;
													return {
														...prev,
														[pickMode]: list.includes(n)
															? list.filter((v) => v !== n)
															: [...list, n].sort((a, b) => a - b),
														[other]: prev[other].filter((v) => v !== n),
													};
												})
											}
											style={[
												s.picker,
												{
													backgroundColor: fixed
														? theme.blue
														: excluded
															? theme.surface
															: theme.background,
													borderColor: excluded
														? theme.muted
														: fixed
															? theme.blue
															: theme.line,
												},
											]}
										>
											<Text
												style={{
													color: fixed
														? "white"
														: excluded
															? theme.muted
															: theme.text,
													fontSize: 16,
													fontWeight: "600",
													textDecorationLine: excluded
														? "line-through"
														: "none",
												}}
											>
												{n}
											</Text>
										</Pressable>
									);
								})}
							</View>
							<Text style={[s.body, text]}>홀수 개수</Text>
							<ScrollView horizontal showsHorizontalScrollIndicator={false}>
								<View style={{ flexDirection: "row", gap: 8 }}>
									{[null, 0, 1, 2, 3, 4, 5, 6].map((n) => (
										<Button
											key={String(n)}
											size="tiny"
											type={draft.oddCount === n ? "primary" : "dark"}
											style="weak"
											disabled={!!model.busy}
											onPress={() =>
												setDraft((prev) => ({ ...prev, oddCount: n }))
											}
										>
											{n === null ? "상관없음" : `${n}개`}
										</Button>
									))}
								</View>
							</ScrollView>
							<Text style={[s.caption, muted]}>
								조건은 취향을 반영해요. 모든 조합의 당첨 확률은 같아요.
							</Text>
						</View>
					) : null}
					{panel === "report"
						? report
							? (() => {
									const info = describeCombination(
										report.numbers,
										model.saved
											.filter((i) => i.id !== report.id)
											.map((i) => i.numbers),
									);
									return (
										<View style={{ gap: 22 }}>
											<Balls
												numbers={report.numbers}
												size={Math.min(42, ballSize)}
												onNumberPress={(number) =>
													openNumberInsights(report.round, number)
												}
											/>
											<View style={s.row}>
												<Text style={[s.body, muted]}>홀수 : 짝수</Text>
												<Text style={[s.body, text]}>
													{info.odd} : {6 - info.odd}
												</Text>
											</View>
											<View style={s.row}>
												<Text style={[s.body, muted]}>번호 합계</Text>
												<Text style={[s.body, text]}>{info.sum}</Text>
											</View>
											<View style={s.row}>
												<Text style={[s.body, muted]}>연속 번호 쌍</Text>
												<Text style={[s.body, text]}>{info.consecutive}쌍</Text>
											</View>
											<View style={s.row}>
												<Text style={[s.body, muted]}>
													다른 보관 조합과 최대 겹침
												</Text>
												<Text style={[s.body, text]}>{info.maxOverlap}개</Text>
											</View>
											<View>
												<Text style={[s.body, text, { marginBottom: 16 }]}>
													번호 구간 분포
												</Text>
												{info.sections.map((count, i) => (
													<View
														key={BALL_COLORS[i]}
														style={[s.row, { marginBottom: 12 }]}
													>
														<Text style={[s.caption, muted, { width: 64 }]}>
															{i * 10 + 1}~{Math.min(45, (i + 1) * 10)}
														</Text>
														<View
															style={{
																flex: 1,
																height: 8,
																borderRadius: 4,
																backgroundColor: theme.surface,
															}}
														>
															<View
																style={{
																	height: 8,
																	width: `${(count / 6) * 100}%`,
																	backgroundColor: BALL_COLORS[i],
																	borderRadius: 4,
																}}
															/>
														</View>
														<Text
															style={[
																s.caption,
																muted,
																{ width: 32, textAlign: "right" },
															]}
														>
															{count}
														</Text>
													</View>
												))}
											</View>
											<ReportHistory
												state={model.reports[report.id]}
												round={report.round}
												retry={() => void model.loadReport(report)}
												busy={!!model.busy}
												ballSize={ballSize}
												onNumberPress={openNumberInsights}
											/>
											<Text style={[s.caption, muted]}>
												조합 통계 제공: 645.live
											</Text>
											<Text style={[s.caption, muted]}>
												내 조합을 이해하는 정보예요. 다음 당첨 결과를 예측하지
												않아요.
											</Text>
										</View>
									);
								})()
							: null
						: null}
					{panel === "attendance" ? (
						<AttendancePanel
							model={model}
							afterAttendance={
								model.current ? (
									<View style={{ gap: 10 }}>
										{saveButton(model.current, "attendance")}
										{sheetOpen && model.current.id === model.promptGenerationId
											? inlinePrompt
											: null}
										{model.attendance?.checkedIn ? (
											<ActionImpression
												scope={actionTelemetry}
												action="generation_cta"
												source="attendance"
												impressionKey={`${model.current.id}:${attendanceSource}`}
												timeThreshold={1000}
												onExposure={() =>
													followUpFlow?.track("after_attendance_viewed")
												}
												active={continueActive}
											>
												{(trackClick) => (
													<Button
														display="full"
														style={firstSavePending ? "weak" : "fill"}
														disabled={!continueActive}
														onPress={() => {
															if (!continueActive || !visibleRef.current)
																return;
															trackClick();
															followUpFlow?.track("after_attendance_clicked");
															nextChoice.current =
																chooseOnGenerator &&
																followUpFlow &&
																tab === "make"
																	? {
																			key: visitKey,
																			until: Date.now() + 60000,
																			flow: followUpFlow,
																		}
																	: null;
															returnToGenerator();
															if (!chooseOnGenerator) {
																const requested = hasOptions
																	? options
																	: EMPTY_OPTIONS;
																void model.generate(
																	requested,
																	false,
																	undefined,
																	undefined,
																	false,
																	followUpFlow,
																);
															}
														}}
													>
														{attendanceSource === "attendance_free"
															? "한 조합 더 만들기"
															: attendanceSource === "attendance_choice"
																? "광고 또는 스킵권 선택하러 가기"
																: pendingAd
																	? "이전 광고 상태 확인하러 가기"
																	: "번호 만들기로 돌아가기"}
													</Button>
												)}
											</ActionImpression>
										) : null}
									</View>
								) : null
							}
							active={visible && sheetOpen && model.foreground}
							onAdFree={openAdFree}
							onGenerate={returnToGenerator}
						/>
					) : null}
					{panel === "settings" ? (
						<View style={{ gap: 20 }}>
							{LOCAL_PREVIEW ? (
								<Button
									display="full"
									type="dark"
									style="weak"
									onPress={() => setPanel("localTest")}
								>
									로컬 테스트 도구
								</Button>
							) : null}
							<Text style={[s.body, text]}>
								{model.user?.displayName ?? "연결을 확인하고 있어요"}
							</Text>
							{model.adFree.enabled || LOCAL_PREVIEW ? (
								<AdFreeLink
									entryPoint="settings"
									label={
										model.adFree.owned
											? "광고 제거 이용 중 · 구매 복원"
											: "광고 제거 · 구매 복원"
									}
									onOpen={() => openAdFree("settings")}
									measure={
										model.adConfig?.purchaseLinkMetrics === true &&
										hasAdFreeOffer(model.adFree)
									}
									active={visible && sheetOpen && model.foreground}
								/>
							) : null}
							{model.attendance?.promotionTestEnabled ? (
								<View style={{ gap: 12 }}>
									<Text style={[s.body, text]}>프로모션 연동 테스트</Text>
									<Text style={[s.caption, muted]}>
										등록된 테스트 계정에만 보여요. TEST 코드로 호출하며 실제
										포인트와 출석 기록은 변경하지 않아요.
									</Text>
									{(["daily", "weekly"] as const).map((kind) => (
										<Button
											key={kind}
											display="full"
											style="weak"
											type="dark"
											disabled={!!model.busy}
											onPress={() => void model.testPromotion(kind)}
										>
											{kind === "daily"
												? "매일 1P 테스트·상태 확인"
												: "7일 연속 10P 테스트·상태 확인"}
										</Button>
									))}
								</View>
							) : null}
							<Text style={[s.description, muted]}>
								별도 회원가입 없이 토스에서 이용할 수 있어요.
							</Text>
							<Button
								display="full"
								type="dark"
								style="weak"
								onPress={() => void shareApp()}
							>
								친구에게 공유하기
							</Button>
							<Button
								display="full"
								type="dark"
								style="weak"
								onPress={() => setPanel("privacy")}
							>
								개인정보 처리방침
							</Button>
							<Button
								display="full"
								type="dark"
								style="weak"
								onPress={() => setPanel("support")}
							>
								문의하기
							</Button>
							<Text style={[s.caption, muted]}>
								공개 생성 내역은 90일 동안 보관돼요. 기기에 보관한 번호는 직접
								삭제할 때까지 유지돼요.
							</Text>
							<Button
								display="full"
								type="danger"
								style="weak"
								disabled={!!model.busy || !model.user}
								onPress={() =>
									Alert.alert(
										"미니앱 데이터를 삭제할까요?",
										"공개 생성 내역, 출석 및 알림 설정, 이 기기의 보관 번호를 삭제해요. 남은 광고 스킵권도 함께 사라져요.",
										[
											{ text: "취소", style: "cancel" },
											{
												text: "삭제",
												style: "destructive",
												onPress: () => {
													void model.withdraw().then((ok) => {
														if (ok) setPanel(null);
													});
												},
											},
										],
									)
								}
							>
								내 미니앱 데이터 삭제
							</Button>
						</View>
					) : null}
					{panel === "privacy" ? <PrivacyNotice /> : null}
					{panel === "localTest" && LOCAL_PREVIEW ? (
						<LocalTestPanel
							model={model}
							onAttendance={() => setPanel("attendance")}
							onResults={() => setPanel("resultPreview")}
						/>
					) : null}
					{panel === "resultPreview" &&
					LOCAL_PREVIEW &&
					model.context?.latestDraw ? (
						<LocalResultPreview
							draw={model.context.latestDraw}
							ballSize={ballSize}
							reducedMotion={model.reducedMotion}
							onNumberPress={openNumberInsights}
						/>
					) : null}
					{panel === "support" ? (
						<View style={{ gap: 16 }}>
							<Text style={[s.sectionTitle, text]}>도움이 필요하신가요?</Text>
							<Text style={[s.description, muted]}>
								오류가 발생한 화면과 상황을 알려주세요. 개인정보 열람·삭제
								요청도 아래 연락처로 접수할 수 있어요.
							</Text>
							<Text selectable style={[s.body, text]}>
								support@645.live
							</Text>
							<Text style={[s.caption, muted]}>
								1990컴퍼니 · 개인정보 보호담당 김정래
							</Text>
						</View>
					) : null}
				</View>
			</BottomSheet.Root>
		</View>
	);
}

const s = StyleSheet.create({
	screen: { flex: 1 },
	content: { flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" },
	settings: {
		width: 44,
		height: 44,
		padding: 10,
		alignItems: "center",
		justifyContent: "center",
	},
	headingRow: { flexDirection: "row", alignItems: "center", gap: 12 },
	headingTitle: { flex: 1 },
	firstSection: { paddingTop: 16 },
	pairedActions: { flexDirection: "row", alignItems: "center", gap: 8 },
	unread: { padding: 16, borderRadius: 16, gap: 12, marginVertical: 14 },
	savedConfirmation: {
		minHeight: 52,
		gap: 4,
		alignItems: "center",
		justifyContent: "center",
	},
	secondaryActions: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		flexWrap: "wrap",
		columnGap: 12,
		marginTop: 8,
	},
	customAction: { width: "100%", paddingVertical: 8 },
	secondaryLink: {
		minHeight: 44,
		justifyContent: "center",
		paddingVertical: 10,
	},
	section: { paddingHorizontal: 20, paddingTop: 28, paddingBottom: 26 },
	heading: { marginTop: 16, gap: 10 },
	title: {
		fontSize: 29,
		lineHeight: 39,
		fontWeight: "700",
		letterSpacing: -0.7,
	},
	description: { fontSize: 15, lineHeight: 23 },
	eyebrow: { fontSize: 14, fontWeight: "600" },
	caption: { fontSize: 12, lineHeight: 18 },
	body: { fontSize: 15, lineHeight: 23, fontWeight: "500" },
	finePrint: {
		fontSize: 12,
		lineHeight: 19,
		textAlign: "center",
		marginTop: 16,
	},
	sectionTitle: {
		fontSize: 19,
		lineHeight: 28,
		fontWeight: "700",
		letterSpacing: -0.3,
	},
	row: {
		flexDirection: "row",
		justifyContent: "space-between",
		alignItems: "center",
		gap: 10,
	},
	live: { flexDirection: "row", alignItems: "center", gap: 6 },
	dot: { width: 6, height: 6, borderRadius: 3 },
	divider: { height: 8 },
	total: {
		fontSize: 34,
		lineHeight: 44,
		fontWeight: "700",
		letterSpacing: -0.8,
		fontVariant: ["tabular-nums"],
	},
	empty: { paddingVertical: 40, gap: 8 },
	savedRow: { borderTopWidth: 1, paddingVertical: 22 },
	message: { paddingHorizontal: 20, paddingVertical: 12, gap: 10 },
	toast: {
		position: "absolute",
		left: 20,
		right: 20,
		paddingHorizontal: 18,
		paddingVertical: 14,
		borderRadius: 14,
		zIndex: 20,
	},
	sheetContent: { paddingHorizontal: 24, paddingBottom: 24 },
	pickerGrid: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
	picker: {
		width: 38,
		height: 40,
		borderRadius: 12,
		borderWidth: 1,
		alignItems: "center",
		justifyContent: "center",
	},
});
