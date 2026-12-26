import { useEffect, useRef } from "react";
import {
	NOTIFICATION_DETAIL,
	NOTIFICATION_TITLE,
} from "./ResultNotificationPrompt";
import { trackProduct } from "./telemetry";
import { useTheme } from "./theme";
import { Button } from "./web/controls";
import { Text, useWindowDimensions, View } from "./web/primitives";

export function InlineResultNotification({
	onChoice,
	onViewed,
}: {
	onChoice: (accept: boolean) => void;
	onViewed: () => void;
}) {
	const theme = useTheme();
	const { fontScale, width } = useWindowDimensions();
	const chosen = useRef(false);
	const stack = fontScale > 1.2 || width < 350;
	useEffect(() => onViewed(), [onViewed]);
	const choose = (accept: boolean) => {
		if (chosen.current) return;
		chosen.current = true;
		trackProduct(
			accept ? "notification_prompt_accepted" : "notification_prompt_dismissed",
			"inline",
		);
		onChoice(accept);
	};
	return (
		<View
			style={{
				backgroundColor: theme.surface,
				borderRadius: 16,
				padding: 16,
				gap: 6,
			}}
		>
			<Text
				accessibilityRole="header"
				style={{
					color: theme.text,
					fontSize: 17,
					fontWeight: "600",
					lineHeight: 25,
				}}
			>
				{NOTIFICATION_TITLE}
			</Text>
			<Text style={{ color: theme.muted, fontSize: 13, lineHeight: 20 }}>
				{NOTIFICATION_DETAIL}
			</Text>
			<View
				style={{
					flexDirection: stack ? "column" : "row",
					gap: 8,
					marginTop: 8,
				}}
			>
				<View style={stack ? undefined : { flex: 1 }}>
					<Button
						display="full"
						size="medium"
						type="dark"
						style="weak"
						onPress={() => choose(false)}
					>
						나중에
					</Button>
				</View>
				<View style={stack ? undefined : { flex: 1.45 }}>
					<Button display="full" size="medium" onPress={() => choose(true)}>
						알림 받기
					</Button>
				</View>
			</View>
		</View>
	);
}
