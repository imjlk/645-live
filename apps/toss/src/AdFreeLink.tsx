import { useMemo } from "react";
import type { PurchaseEntryPoint } from "./ad-free";
import { createPurchaseEntryTelemetry } from "./purchase-entry-telemetry";
import { adTelemetry } from "./telemetry";
import { useTheme } from "./theme";
import { Button } from "./web/controls";
import { Text, View } from "./web/primitives";
import { ImpressionArea } from "./web/viewport";

export function AdFreeLink({
	entryPoint,
	active,
	measure,
	bottomInset = 0,
	price,
	onOpen,
	label = "광고 제거 알아보기",
}: {
	entryPoint: Exclude<PurchaseEntryPoint, "direct">;
	active: boolean;
	measure: boolean;
	bottomInset?: number;
	price?: string;
	onOpen: () => boolean;
	label?: string;
}) {
	const theme = useTheme();
	const metrics = useMemo(
		() =>
			active && measure
				? createPurchaseEntryTelemetry(adTelemetry, entryPoint)
				: null,
		[active, measure, entryPoint],
	);
	return (
		<ImpressionArea
			bottomInset={bottomInset}
			enabled={!!metrics}
			areaThreshold={0.5}
			timeThreshold={1000}
			onImpressionStart={() => metrics?.linkViewed()}
		>
			<View style={{ gap: 8 }}>
				{price ? (
					<Text
						style={{
							fontSize: 13,
							lineHeight: 20,
							color: theme.muted,
							textAlign: "center",
						}}
					>
						배너와 번호 생성 광고 제거 · 1회 구매 {price}
					</Text>
				) : null}
				<Button
					display="full"
					size="medium"
					disabled={!active}
					type="dark"
					style="weak"
					onPress={() => {
						if (active && onOpen()) metrics?.linkClicked();
					}}
				>
					{label}
				</Button>
			</View>
		</ImpressionArea>
	);
}
