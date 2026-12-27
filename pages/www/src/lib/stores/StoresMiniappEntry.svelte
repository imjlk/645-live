<script lang="ts">
import * as publicEnv from "$env/static/public";
import {
	MINIAPP_SHARE_URL,
	recordMiniappEntry,
} from "$lib/utils/miniapp-entry";
import { observeEntry } from "$lib/utils/observe-entry";
import { storesEntryMeasurement, storesShareLink } from "./miniapp-entry";

const href = storesShareLink(
	Object.entries(publicEnv).find(
		([key]) => key === "PUBLIC_TOSS_STORES_SHARE_URL",
	)?.[1],
	MINIAPP_SHARE_URL,
);
const entry = storesEntryMeasurement(recordMiniappEntry);
</script>

<aside class="stores-miniapp" aria-label="645 번호 생성기 토스 미니앱">
	<p>다음 회차 번호를 토스에 보관해 보세요</p>
	<a
		class="btn btn-primary"
		{href}
		data-sveltekit-reload
		rel="external noreferrer"
		{@attach (element) => observeEntry(element, entry.view)}
		onclick={entry.launch}
		onauxclick={(event) => { if (event.button === 1) entry.launch(); }}
	>토스에서 열기 <span aria-hidden="true">↗</span></a>
</aside>

<style>
	.stores-miniapp {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: .875rem 1rem;
		margin-top: 1.5rem;
		padding: 1.125rem;
		background: var(--color-base-200);
		border-radius: .875rem;
	}
	p {
		flex: 1 1 16rem;
		line-height: 1.5;
		font-size: .9375rem;
		font-weight: 650;
		letter-spacing: -.025em;
		word-break: keep-all;
		text-wrap: balance;
	}
	a { min-height: 46px; padding-inline: 1.125rem; }
	@media (max-width: 34rem) {
		a { width: 100%; }
	}
</style>
