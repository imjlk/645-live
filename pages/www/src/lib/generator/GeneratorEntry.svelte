<script lang="ts">
import { resolve } from "$app/paths";
import { trackEvent } from "$lib/utils/analytics";
import { observeEntry } from "$lib/utils/observe-entry";
import type { Entry } from "./entry";
import { entryExposure } from "./measurement";

let { entry }: { entry: Entry } = $props();
const exposure = $derived(entryExposure(trackEvent, entry));
</script>

<div class="generator-entry">
	<p>원하는 번호를 고정하고 마음에 드는 조합은 이 기기에 보관하세요.</p>
	<a
		class="btn btn-primary"
		href={resolve(`/generator?from=${entry}`)}
		{@attach (element) => observeEntry(element, exposure.view)}
		onclick={() => exposure.click()}
		onauxclick={(event) => { if (event.button === 1) exposure.click(); }}
	>
		이번 주 번호 만들기 <span aria-hidden="true">→</span>
	</a>
</div>

<style>
	.generator-entry {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: .75rem 1rem;
		margin-top: 1.25rem;
	}
	p {
		flex: 1 1 18rem;
		color: var(--text-muted);
		font-size: .875rem;
		line-height: 1.65;
		word-break: keep-all;
	}
	a { min-height: 46px; padding-inline: 1.25rem; }
	@media (max-width: 34rem) {
		a { width: 100%; }
	}
</style>
