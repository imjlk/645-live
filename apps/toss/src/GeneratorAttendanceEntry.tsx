import type { Attendance } from "./api";
import {
	attendanceInstruction,
	attendanceProgress,
	attendanceReady,
} from "./attendance-progress";
import { JourneyImpression } from "./JourneyImpression";
import { createJourneyFlow } from "./journey-telemetry";
import { pointWindowHeadline } from "./reward-policy";
import { useTheme } from "./theme";
import { Button } from "./web/controls";
import { Pressable, StyleSheet, Text, View } from "./web/primitives";

export function GeneratorAttendanceEntry({
	attendance,
	compact = false,
	onPress,
	active = true,
	primary = false,
	disabled = false,
}: {
	attendance: Attendance | null;
	compact?: boolean;
	onPress: () => void;
	active?: boolean;
	primary?: boolean;
	disabled?: boolean;
}) {
	const theme = useTheme();
	const daily = attendance?.promotions.find(
		(promotion) => promotion.kind === "daily" && promotion.available,
	);
	let title = "오늘의 출석";
	let caption = attendanceInstruction(attendance);
	let action = "출석 안내 ›";
	if (attendance?.checkedIn) {
		title = `오늘 출석 완료 · ${attendance.streak}/7일`;
		caption =
			attendance.streak === 7
				? "7일을 채웠어요. 출석 혜택을 확인해 보세요."
				: `내일도 번호를 만들고 출석해요. 7일 완성까지 ${7 - attendance.streak}일 남았어요.`;
		action = "혜택 보기 ›";
	} else if (attendanceReady(attendance)) {
		const tickets = attendance?.adSkips?.active
			? `광고 스킵권 ${attendance.adSkips.dailyTickets}장`
			: null;
		const points = daily?.amount != null ? `${daily.amount}P` : null;
		const reward =
			tickets && points
				? `${tickets}과 ${points}를`
				: tickets
					? `${tickets}을`
					: points
						? `${points}를`
						: null;
		caption = reward
			? `오늘 출석하면 ${reward} 받을 수 있어요.`
			: "오늘 만든 번호로 출석할 수 있어요.";
		action = "출석하기 ›";
	}
	const notice = pointWindowHeadline(attendance);
	const ready =
		!!attendance && !attendance.checkedIn && attendanceReady(attendance);
	const state = attendance?.checkedIn
		? "completed"
		: ready
			? "ready"
			: "needs_generation";
	if (ready) title = "번호 완성! 오늘 출석도 잊지 마세요";
	const progress = compact ? attendanceProgress(attendance) : null;
	if (progress) {
		title = progress.label;
		if (!ready || caption === "오늘 만든 번호로 출석할 수 있어요.")
			caption = "";
	}
	const openAttendance = () => {
		createJourneyFlow("generator").track("attendance_entry_clicked", state);
		onPress();
	};
	return (
		<JourneyImpression
			active={active && !!attendance}
			impressionKey={`${attendance?.day}:${state}`}
			event="attendance_entry_viewed"
			outcome={state}
		>
			{ready ? (
				<View style={s.ready}>
					<Text
						accessibilityLiveRegion="polite"
						style={[s.title, { color: theme.text }]}
					>
						{title}
					</Text>
					{caption ? (
						<Text style={[s.caption, { color: theme.muted }]}>{caption}</Text>
					) : null}
					<Button
						display="full"
						style={primary ? "fill" : "weak"}
						disabled={disabled}
						onPress={openAttendance}
					>
						오늘 출석하기
					</Button>
				</View>
			) : (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="오늘의 출석과 혜택 보기"
					onPress={openAttendance}
					style={({ pressed }) => [
						s.root,
						{
							borderColor: ready ? theme.blue : theme.line,
							opacity: pressed ? 0.65 : 1,
						},
					]}
				>
					<View style={s.copy}>
						<Text style={[s.title, { color: ready ? theme.blue : theme.text }]}>
							{title}
						</Text>
						{caption ? (
							<Text style={[s.caption, { color: theme.muted }]}>{caption}</Text>
						) : null}
						{notice ? (
							<Text style={[s.caption, { color: theme.blue }]}>{notice}</Text>
						) : null}
					</View>
					<Text style={[s.action, { color: theme.blue }]}>{action}</Text>
				</Pressable>
			)}
		</JourneyImpression>
	);
}

const s = StyleSheet.create({
	ready: { width: "100%", gap: 8, paddingBottom: 20 },
	root: {
		width: "100%",
		marginTop: 20,
		paddingTop: 20,
		paddingBottom: 4,
		borderTopWidth: StyleSheet.hairlineWidth,
		flexDirection: "row",
		alignItems: "center",
		gap: 16,
		minHeight: 76,
	},
	copy: { flex: 1, gap: 4 },
	progress: { flexDirection: "row", gap: 5, marginTop: 6 },
	title: { fontSize: 15, lineHeight: 23, fontWeight: "500" },
	caption: { fontSize: 12, lineHeight: 18 },
	action: { fontSize: 14, lineHeight: 22, fontWeight: "500" },
});
