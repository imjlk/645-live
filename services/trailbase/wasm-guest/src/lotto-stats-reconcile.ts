import { reconcileLottoStats } from "../../traildepot/lotto-stats-reconcile";
import { query, transaction } from "./trailbase-compat";

export async function executeLottoStatsReconcile(): Promise<void> {
	await reconcileLottoStats({ query, transaction });
}
