/** One view per mount after a continuous second at 50% visibility in a foreground tab. */
export function observeEntry(element: HTMLElement, onView: () => void) {
	if (!("IntersectionObserver" in window)) return;
	let visible = false;
	let counted = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const cancel = () => {
		clearTimeout(timer);
		timer = undefined;
	};
	const update = () => {
		cancel();
		if (counted || !visible || document.visibilityState !== "visible") return;
		timer = setTimeout(() => {
			if (document.visibilityState !== "visible") return;
			counted = true;
			onView();
			observer.disconnect();
		}, 1000);
	};
	const observer = new IntersectionObserver(
		(entries) => {
			visible = (entries.at(-1)?.intersectionRatio ?? 0) >= 0.5;
			update();
		},
		{ threshold: [0, 0.5] },
	);
	observer.observe(element);
	document.addEventListener("visibilitychange", update);
	return () => {
		cancel();
		observer.disconnect();
		document.removeEventListener("visibilitychange", update);
	};
}
