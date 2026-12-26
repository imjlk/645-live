import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useLottoContext } from "./LottoProvider";
import { useTabShell } from "./TabShell";
import { trackProduct } from "./telemetry";
import { ConfirmDialog } from "./web/controls";

/** One host for all tabs; do not open the native consent sheet until TDS has exited. */
export function ResultNotificationPrompt({
	visible = true,
}: {
	visible?: boolean;
}) {
	const { model } = useLottoContext();
	const { presentOverlay } = useTabShell();
	const [mounted, setMounted] = useState(false);
	const [open, setOpen] = useState(false);
	const accept = useRef(false);
	const closing = useRef(false);
	const inline = model.ux?.enabled("inline_notification");
	const trigger =
		model.notificationPrompt &&
		!model.busy &&
		visible &&
		model.foreground !== false;
	useEffect(() => {
		if (trigger)
			model.ux?.expose(
				"inline_notification",
				model.pendingPromptRound ?? undefined,
				model.uxCadence,
			);
	}, [trigger, model.ux, model.pendingPromptRound, model.uxCadence]);
	const notifications = useRef(model.notifications);
	const dismissModel = useRef(model.dismissNotificationPrompt);
	useLayoutEffect(() => {
		notifications.current = model.notifications;
		dismissModel.current = model.dismissNotificationPrompt;
	});
	const dismiss = useCallback(() => {
		if (closing.current) return;
		closing.current = true;
		accept.current = false;
		dismissModel.current();
		setOpen(false);
		trackProduct("notification_prompt_dismissed");
	}, []);
	useEffect(() => {
		if (!trigger || inline || mounted) return;
		closing.current = false;
		setMounted(true);
		setOpen(true);
		trackProduct("notification_prompt_viewed");
	}, [trigger, inline, mounted]);
	useEffect(() => {
		if (mounted && !model.notificationPrompt && !closing.current)
			setOpen(false);
	}, [mounted, model.notificationPrompt]);
	useLayoutEffect(() => {
		if (!mounted) return;
		return presentOverlay(dismiss);
	}, [mounted, presentOverlay, dismiss]);
	if (!mounted) return null;
	return (
		<ConfirmDialog
			open={open}
			title={NOTIFICATION_TITLE}
			description={NOTIFICATION_DETAIL}
			leftButton={
				<ConfirmDialog.Button style="weak" type="dark" onPress={dismiss}>
					나중에
				</ConfirmDialog.Button>
			}
			rightButton={
				<ConfirmDialog.Button
					onPress={() => {
						if (closing.current) return;
						closing.current = true;
						accept.current = true;
						dismissModel.current();
						trackProduct("notification_prompt_accepted");
						setOpen(false);
					}}
				>
					알림 받기
				</ConfirmDialog.Button>
			}
			onClose={dismiss}
			onExited={() => {
				setMounted(false);
				if (accept.current) {
					accept.current = false;
					void notifications.current(true);
				}
			}}
		/>
	);
}

export const NOTIFICATION_TITLE = "보관한 회차 결과를 알려드릴까요?";
export const NOTIFICATION_DETAIL =
	"추첨 후 토스로 알려드려요. 보관함에서 끌 수 있어요.";
