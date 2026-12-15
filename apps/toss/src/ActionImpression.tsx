import type { ReactNode } from "react";
import type { createActionTelemetryScope } from "./action-telemetry";
import { ImpressionArea } from "./web/viewport";

export function ActionImpression({
	scope,
	action,
	source,
	impressionKey,
	active,
	bottomInset = 0,
	onExposure,
	timeThreshold = 0,
	children,
}: {
	scope: ReturnType<typeof createActionTelemetryScope>;
	action: "generation_cta" | "save_cta";
	source: "generator" | "recent" | "attendance";
	impressionKey: string;
	active: boolean;
	bottomInset?: number;
	onExposure?: () => void;
	timeThreshold?: number;
	children: (trackClick: () => void) => ReactNode;
}) {
	const telemetry = scope(action, source);
	return (
		<ImpressionArea
			enabled={active}
			observationKey={impressionKey}
			bottomInset={bottomInset}
			areaThreshold={0.5}
			timeThreshold={timeThreshold}
			onImpressionStart={() => {
				if (active) {
					telemetry.view(impressionKey);
					onExposure?.();
				}
			}}
		>
			{children(() => {
				if (active) {
					telemetry.click(impressionKey);
					onExposure?.();
				}
			})}
		</ImpressionArea>
	);
}
