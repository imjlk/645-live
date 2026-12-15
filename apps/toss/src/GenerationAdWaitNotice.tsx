import { useEffect, useState } from "react";
import { useTheme } from "./theme";
import { Button } from "./web/controls";
import { Text, View } from "./web/primitives";

export function GenerationAdWaitNotice({
	wait,
	onCheck,
}: {
	wait: { until: number; checking: boolean; offline: boolean };
	onCheck: () => void;
}) {
	const theme = useTheme();
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.max(0, Math.ceil((wait.until - now) / 1000));
	return (
		<View style={{ gap: 10, marginTop: 12 }}>
			<Text style={{ fontSize: 14, lineHeight: 21, color: theme.muted }}>
				{wait.checking
					? "이전 광고 상태를 확인하고 있어요."
					: wait.offline
						? "광고 상태를 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요."
						: `이전 광고가 아직 처리 중이에요. 광고를 닫았다면 상태를 확인해 주세요. 최대 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} 후 다시 시도할 수 있어요.`}
			</Text>
			<Button
				display="full"
				size="medium"
				style="weak"
				loading={wait.checking}
				disabled={wait.checking}
				onPress={onCheck}
			>
				광고 상태 다시 확인
			</Button>
		</View>
	);
}
