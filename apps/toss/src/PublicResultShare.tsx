import { getTossShareLink, share } from "@apps-in-toss/web-framework";
import { useEffect, useRef } from "react";
import type { ShareSource } from "./insights-route";
import { trackProduct } from "./telemetry";
import type { LottoModel } from "./use-lotto";
import { Button } from "./web/controls";
import { Alert } from "./web/primitives";

export function publicSharingAvailable(serverTime?: number) {
	return (
		serverTime !== undefined &&
		serverTime >= Date.parse("2027-01-03T06:00:00+09:00")
	);
}

// This boundary deliberately accepts only the public round and a fixed channel.
// A saved combination, its rank and its owner never reach the native share API.
export function PublicResultShare({
	round,
	source,
	ux,
}: {
	round: number;
	source: ShareSource;
	ux?: LottoModel["ux"];
}) {
	const busy = useRef(false);
	const current = useRef<number | null>(round);
	useEffect(() => {
		current.current = round;
		return () => {
			current.current = null;
		};
	}, [round]);
	async function open() {
		if (busy.current || current.current !== round) return;
		busy.current = true;
		try {
			const link = await getTossShareLink(
				`intoss://645-live/results?round=${round}&entry=${source}`,
			);
			if (current.current !== round) return;
			if (!link) throw new Error("link unavailable");
			await share({
				message: `${round}회 추첨 결과를 확인해 보세요.\n${link}`,
			});
			trackProduct("share_requested", source);
			ux?.record("share_requested", round);
		} catch {
			trackProduct("share_failed", source);
			ux?.record("share_failed", round);
			if (current.current === round)
				Alert.alert("공유를 열지 못했어요", "잠시 후 다시 시도해 주세요.");
		} finally {
			busy.current = false;
		}
	}
	return (
		<Button
			size="medium"
			style="weak"
			display="full"
			onPress={() => void open()}
		>
			{source === "share_control"
				? "친구에게 공유하기"
				: source === "share_saved"
					? `${round}회 공개 결과 공유하기`
					: `${round}회 결과 공유하기`}
		</Button>
	);
}
