export type InsightsParams = { round?: number; number?: number };
export type ResultsParams = Pick<InsightsParams, "round"> & {
	entry?: "share_control" | "share_treatment";
};
export type NumberStatisticsParams = {
	round?: number;
	number: number;
	source?: "draw" | "generated";
};

export function numberStatisticsParams(
	params: Readonly<object | undefined>,
): NumberStatisticsParams {
	const parsed = insightsParams(params);
	if (parsed.number === undefined)
		throw new Error("1~45 사이의 번호를 선택해 주세요.");
	const source = (params as NumberStatisticsParams | undefined)?.source;
	return {
		...parsed,
		number: parsed.number,
		...(source === "draw" || source === "generated" ? { source } : {}),
	};
}

export function resultsParams(
	params: Readonly<object | undefined>,
): ResultsParams {
	const raw = params as Record<string, unknown> | undefined;
	const entry = raw?.entry;
	const shared = entry === "share_control" || entry === "share_treatment";
	const { round } = insightsParams({
		round:
			shared && typeof raw?.round === "string" && /^[1-9]\d*$/.test(raw.round)
				? Number(raw.round)
				: raw?.round,
	});
	if (round === undefined) return {};
	return shared ? { round, entry } : { round };
}

/** Granite parses deep-link values before validating; ignore malformed optional filters. */
export function insightsParams(
	params: Readonly<object | undefined>,
): InsightsParams {
	const input = params as InsightsParams | undefined;
	return {
		...(Number.isSafeInteger(input?.round) && (input?.round ?? 0) > 0
			? { round: input?.round }
			: {}),
		...(Number.isInteger(input?.number) &&
		(input?.number ?? 0) >= 1 &&
		(input?.number ?? 0) <= 45
			? { number: input?.number }
			: {}),
	};
}
